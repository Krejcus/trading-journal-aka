import type { Trade } from '../types';
import { tradeRMultiple } from '../utils/tradeRisk';
import { collapseCopies, detectInsights, insightKindTitle, isLossTrade, isWinTrade, tradeDay, type InsightKind } from './edgeInsights';

/**
 * Fronta „K rozboru“ — obchody s nejvyšší hodnotou pro učení (velké ztráty,
 * rizikové vzorce, výhry s velkým zbytkem na stole, obchody mimo plán).
 * Doplňuje frontu „K doplnění“ (copier drafty s `needsReview`), neduplikuje ji:
 * ta hlídá chybějící údaje, tahle vybírá, co stojí za rozbor.
 * Čistě zobrazovací analytika deníku; kopie na víc účtech = jedno rozhodnutí,
 * nevzaté obchody (`executionStatus: 'Missed'`) se vynechají.
 */

export type ReviewReason = 'big_loss' | 'risk_pattern' | 'left_on_table' | 'off_plan' | 'undocumented';
export type ReviewPeriod = 'week' | '30d';

export interface ReviewReasonHit { reason: ReviewReason; score: number; label: string; detail: string }

export interface ReviewItem {
  id: Trade['id'];
  trade: Trade;
  /** Součet bodů všech důvodů (vyšší = dřív na řadě). */
  score: number;
  /** Důvody seřazené od nejsilnějšího; první je hlavní štítek. */
  reasons: ReviewReasonHit[];
  r: number | null;
  pnl: number;
  /** Odhad minut na rozbor obchodu. */
  minutes: number;
}

export interface ReviewQueue {
  items: ReviewItem[];
  /** Kolik obchodů v období má nějaký důvod k rozboru (před ořezem na limit). */
  candidates: number;
  /** Odhad minut na projití zobrazených položek. */
  minutes: number;
  from: string;
  to: string;
}

export interface ReviewQueueOptions { period?: ReviewPeriod; now?: number; limit?: number }

export const REVIEW_QUEUE_LIMIT = 8;
/** Výhra nechala na stole aspoň tolik R (MFE − výsledek), aby šla do fronty. */
export const LEFT_ON_TABLE_MIN_R = 1;

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Období v místních dnech: tento týden (od pondělí) nebo posledních 30 dní včetně dneška. */
export function reviewPeriodRange(period: ReviewPeriod, now = Date.now()): { from: string; to: string } {
  const today = new Date(now);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (period === 'week') start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  else start.setDate(start.getDate() - 29);
  return { from: isoDay(start), to: isoDay(today) };
}

const fmtR = (v: number) => `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(1).replace('.', ',')}R`;
const PATTERN_TRIGGER_KINDS: ReadonlySet<InsightKind> = new Set(['revenge', 'size_up_after_loss']);

const isOffPlan = (t: Trade) => t.planAdherence === 'No' || (t.planAdherence == null && (t.executionStatus === 'Invalid' || t.isValid === false));
const hasNote = (t: Trade) => Boolean(t.notes?.trim() || t.invalidNote?.trim());
const hasScreenshot = (t: Trade) => Boolean(t.screenshot || t.screenshots?.some(Boolean) || t.copierSnapshots?.length);

export function buildReviewQueue(trades: readonly Trade[], options: ReviewQueueOptions = {}): ReviewQueue {
  const { period = 'week', now = Date.now(), limit = REVIEW_QUEUE_LIMIT } = options;
  const { from, to } = reviewPeriodRange(period, now);

  // Postřehy se hledají na celé historii (overtrading a nadměrná ztráta potřebují kontext),
  // do fronty jdou jen obchody z období.
  const insights = detectInsights(trades);
  const patternKinds = new Map<string, InsightKind[]>();
  const triggered = new Map<string, InsightKind[]>();
  const push = (map: Map<string, InsightKind[]>, id: Trade['id'], kind: InsightKind) => {
    const list = map.get(String(id)) ?? [];
    if (!list.includes(kind)) list.push(kind);
    map.set(String(id), list);
  };
  for (const i of insights) {
    for (const id of i.tradeIds) push(patternKinds, id, i.kind);
    if (PATTERN_TRIGGER_KINDS.has(i.kind)) for (const id of i.contextTradeIds ?? []) push(triggered, id, i.kind);
  }
  const kindsOf = (map: Map<string, InsightKind[]>, t: Trade) => {
    const out: InsightKind[] = [];
    for (const id of t.combinedTradeIds ?? [t.id]) for (const k of map.get(String(id)) ?? []) if (!out.includes(k)) out.push(k);
    return out;
  };

  const scored: ReviewItem[] = [];
  for (const t of collapseCopies(trades)) {
    const day = tradeDay(t);
    if (day < from || day > to) continue;
    const r = tradeRMultiple(t);
    const hits: ReviewReasonHit[] = [];

    if (r !== null && r < -1 && isLossTrade(t)) {
      hits.push({ reason: 'big_loss', score: Math.min(100, 45 + (Math.abs(r) - 1) * 20), label: `Ztráta ${fmtR(r)}`, detail: `Ztráta větší než plánované riziko (${fmtR(r)}).` });
    }

    const kinds = kindsOf(patternKinds, t);
    const triggers = isLossTrade(t) ? kindsOf(triggered, t) : [];
    if (kinds.length || triggers.length) {
      const score = (kinds.length ? 35 : 0) + (triggers.length ? 30 : 0) + (isLossTrade(t) ? 10 : 0) + Math.max(0, kinds.length + triggers.length - 1) * 5;
      const label = kinds.length ? insightKindTitle(kinds[0]) : `Spustila ${insightKindTitle(triggers[0]).toLowerCase()}`;
      const parts = [
        kinds.length ? `Rizikový vzorec: ${kinds.map(insightKindTitle).join(', ').toLowerCase()}.` : '',
        triggers.length ? `Po této ztrátě přišel ${triggers.map(insightKindTitle).join(', ').toLowerCase()}.` : '',
      ].filter(Boolean);
      hits.push({ reason: 'risk_pattern', score, label, detail: parts.join(' ') });
    }

    if (isWinTrade(t) && r !== null && t.excursionAvailable !== false && Number.isFinite(t.mfeR)) {
      const mfe = Math.max(0, t.mfeR as number);
      const left = mfe - r;
      if (left >= LEFT_ON_TABLE_MIN_R) {
        const capture = mfe > 0 ? Math.max(0, r / mfe) : 1;
        hits.push({ reason: 'left_on_table', score: Math.min(70, 20 + left * 12 + (capture < 0.4 ? 10 : 0)), label: `Na stole ${fmtR(left)}`, detail: `Cena došla na ${fmtR(mfe)}, vybral sis ${fmtR(r)} (${Math.round(Math.min(1, capture) * 100)} % pohybu).` });
      }
    }

    if (isOffPlan(t)) {
      hits.push({ reason: 'off_plan', score: isLossTrade(t) ? 40 : 30, label: 'Mimo plán', detail: t.invalidReasons?.length ? `Mimo plán: ${t.invalidReasons.join(', ')}.` : 'Obchod označený jako mimo plán.' });
    } else if (t.planAdherence === 'Partial') {
      hits.push({ reason: 'off_plan', score: 15, label: 'Částečně podle plánu', detail: 'Plán dodržený jen částečně.' });
    }

    const note = hasNote(t), shot = hasScreenshot(t);
    if (!note || !shot) {
      const label = !note && !shot ? 'Bez poznámky a screenshotu' : !note ? 'Bez poznámky' : 'Bez screenshotu';
      hits.push({ reason: 'undocumented', score: !note && !shot ? 10 : 5, label, detail: `${label}.` });
    }

    // Samotná chybějící dokumentace u obyčejného obchodu nestačí — to hlídá fronta „K doplnění“.
    const substantive = hits.some(h => h.reason !== 'undocumented');
    if (!substantive && !isLossTrade(t)) continue;
    if (!hits.length) continue;

    hits.sort((a, b) => b.score - a.score);
    const score = Math.round(hits.reduce((s, h) => s + h.score, 0));
    const minutes = 2 + hits.filter(h => h.reason !== 'undocumented').length + (hits.some(h => h.reason === 'undocumented') ? 1 : 0);
    scored.push({ id: t.id, trade: t, score, reasons: hits, r, pnl: t.pnl || 0, minutes });
  }

  scored.sort((a, b) => b.score - a.score || Math.abs(b.pnl) - Math.abs(a.pnl) || String(b.trade.date).localeCompare(String(a.trade.date)));
  const items = scored.slice(0, Math.max(0, limit));
  return { items, candidates: scored.length, minutes: items.reduce((s, i) => s + i.minutes, 0), from, to };
}
