import type { Trade } from '../types';
import { getTradeEntryDate } from '../services/tradeTime';
import { tradeRMultiple } from '../utils/tradeRisk';
import { collapseCopies, entryMs, groupMetrics, type GroupMetrics } from './edgeInsights';

/**
 * Podobné obchody (inspirace TradeZella) — čistě zobrazovací analytika deníku.
 * K vybranému obchodu najde v historii obchody za podobných podmínek:
 * stejný setup (`signal`), směr, instrument a denní dobu vstupu (±60 min).
 * Každé kritérium má váhu; když hodnota u vybraného obchodu chybí, kritérium
 * se nepočítá (ani do maxima). Kopie téhož obchodu na víc účtech se slučují
 * přes `collapseCopies`, obchod sám (i jeho kopie) a nevzaté obchody se vynechají.
 */

export type SimilarCriterion = 'setup' | 'direction' | 'time' | 'instrument';

export const SIMILAR_WEIGHTS: Record<SimilarCriterion, number> = { setup: 3, direction: 2, time: 2, instrument: 1 };
export const SIMILAR_CRITERION_LABEL: Record<SimilarCriterion, string> = { setup: 'Setup', direction: 'Směr', time: 'Čas ±60\u00a0min', instrument: 'Instrument' };
const ORDER: SimilarCriterion[] = ['setup', 'direction', 'time', 'instrument'];

/** Okno denní doby vstupu (minuty na obě strany). */
export const SIMILAR_TIME_WINDOW_MIN = 60;
/** Minimální podíl váhy dostupných kritérií, aby obchod byl „podobný“. */
export const SIMILAR_MIN_SCORE = 0.6;
/** Pod tímto počtem je vzorek malý. */
export const SIMILAR_MIN_SAMPLE = 5;

export interface SimilarMatch {
  trade: Trade;
  /** Podíl splněné váhy 0–1 (vůči kritériím dostupným u vybraného obchodu). */
  score: number;
  matched: SimilarCriterion[];
  /** Rozdíl denní doby vstupu v minutách; null když čas chybí. */
  minutesApart: number | null;
  r: number | null;
}

export interface SimilarTradesResult {
  /** Kritéria, která šlo u vybraného obchodu posoudit. */
  criteria: SimilarCriterion[];
  matches: SimilarMatch[];
  top: SimilarMatch[];
  metrics: GroupMetrics;
  lowSample: boolean;
}

const norm = (v: unknown) => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return s && s !== '—' && s !== '-' && s !== 'none' ? s : null;
};

/** Kořen kontraktu: MNQZ5 → MNQ, MES → MES. */
export function instrumentRoot(t: Pick<Trade, 'instrument' | 'symbol'>): string | null {
  const raw = (t.instrument || t.symbol || '').trim().toUpperCase();
  if (!raw) return null;
  return raw.replace(/[FGHJKMNQUVXZ]\d{1,2}$/, '') || raw;
}

/** Minuty od půlnoci (místní čas) při vstupu; null bez známého vstupu. */
export function entryMinuteOfDay(t: Trade): number | null {
  if (t.entryTime == null && !t.entryDate && !Number.isFinite(t.timestamp)) return null;
  const d = getTradeEntryDate(t);
  if (!Number.isFinite(d.getTime())) return null;
  return d.getHours() * 60 + d.getMinutes();
}

const minuteGap = (a: number, b: number) => {
  const diff = Math.abs(a - b) % 1440;
  return Math.min(diff, 1440 - diff);
};

const directionOf = (t: Trade) => (t.direction === 'Long' || t.direction === 'Short' ? t.direction : null);

export function findSimilarTrades(trade: Trade, allTrades: readonly Trade[], limit = 5): SimilarTradesResult {
  const ref = {
    setup: norm(trade.signal),
    direction: directionOf(trade),
    time: entryMinuteOfDay(trade),
    instrument: instrumentRoot(trade),
  };
  const criteria = ORDER.filter(c => ref[c] !== null);
  const maxWeight = criteria.reduce((s, c) => s + SIMILAR_WEIGHTS[c], 0);
  // Aspoň dvě shody (nebo všechna dostupná kritérium, když jich je méně).
  const minMatched = Math.min(2, criteria.length);

  const selfIds = new Set<string>([String(trade.id), ...(trade.combinedTradeIds ?? []).map(String)]);
  const selfAt = entryMs(trade);
  const selfKey = `${Math.floor(selfAt / 60_000)}:${directionOf(trade)}:${ref.instrument}`;

  const matches: SimilarMatch[] = [];
  if (maxWeight > 0) {
    for (const t of collapseCopies(allTrades)) {
      const ids = [String(t.id), ...(t.combinedTradeIds ?? []).map(String)];
      if (ids.some(id => selfIds.has(id))) continue;
      // Kopie vybraného obchodu na jiném účtu (stejná minuta vstupu, směr, instrument).
      if (ref.time !== null && Number.isFinite(selfAt) && `${Math.floor(entryMs(t) / 60_000)}:${directionOf(t)}:${instrumentRoot(t)}` === selfKey) continue;

      const minute = entryMinuteOfDay(t);
      const minutesApart = ref.time !== null && minute !== null ? minuteGap(ref.time, minute) : null;
      const hit: Record<SimilarCriterion, boolean> = {
        setup: ref.setup !== null && norm(t.signal) === ref.setup,
        direction: ref.direction !== null && directionOf(t) === ref.direction,
        time: minutesApart !== null && minutesApart <= SIMILAR_TIME_WINDOW_MIN,
        instrument: ref.instrument !== null && instrumentRoot(t) === ref.instrument,
      };
      const matched = criteria.filter(c => hit[c]);
      const score = matched.reduce((s, c) => s + SIMILAR_WEIGHTS[c], 0) / maxWeight;
      if (matched.length < minMatched || score < SIMILAR_MIN_SCORE) continue;
      matches.push({ trade: t, score, matched, minutesApart, r: tradeRMultiple(t) });
    }
  }

  matches.sort((a, b) =>
    b.score - a.score
    || (a.minutesApart ?? Infinity) - (b.minutesApart ?? Infinity)
    || entryMs(b.trade) - entryMs(a.trade));

  const metrics = groupMetrics(matches.map(m => m.trade));
  return { criteria, matches, top: matches.slice(0, limit), metrics, lowSample: matches.length < SIMILAR_MIN_SAMPLE };
}

/** Štítek shody pro řádek: „Plná shoda“, nebo výčet splněných kritérií. */
export function similarMatchLabel(match: SimilarMatch, criteria: readonly SimilarCriterion[]): string {
  if (match.matched.length === criteria.length) return 'Plná shoda';
  return match.matched.map(c => (c === 'time' ? 'Čas' : SIMILAR_CRITERION_LABEL[c])).join(' · ');
}
