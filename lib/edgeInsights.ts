import type { Trade } from '../types';
import { getTradeEntryDate } from '../services/tradeTime';
import { tradeRMultiple } from '../utils/tradeRisk';
import { nTrades } from './czPlural';

/**
 * Edge Insights — čistě zobrazovací analytika deníku (skóre tradera, automatické
 * postřehy, rozpad výkonu, heatmapa, podvodní křivka, rozložení výsledků).
 * Nic tu nečte brokera ani neřídí obchodování: vstupem jsou jen obchody deníku.
 * Nevzaté obchody (`executionStatus: 'Missed'`) se nikde nepočítají.
 */

// ── Základ ───────────────────────────────────────────────────────────────────

export const isBreakEvenTrade = (t: Trade) => t.isBE === true || t.outcome === 'BE' || (t.pnl || 0) === 0;
export const isWinTrade = (t: Trade) => !isBreakEvenTrade(t) && (t.pnl || 0) > 0;
export const isLossTrade = (t: Trade) => !isBreakEvenTrade(t) && (t.pnl || 0) < 0;

/**
 * Jediná definice „mimo plán“ pro celou analytiku (Cena chyb, Fronta review, Rozpad výkonu,
 * Disciplína ve skóre, Cíle měsíce). true = mimo plán, false = podle plánu, null = nehodnoceno.
 * Priorita: `planAdherence` (No i Partial = mimo, Yes = podle plánu), pak `executionStatus`
 * 'Invalid' nebo `isValid === false` = mimo, `executionStatus` 'Valid' = podle plánu.
 */
export function isOffPlan(t: Pick<Trade, 'planAdherence' | 'executionStatus' | 'isValid'>): boolean | null {
  if (t.planAdherence === 'No' || t.planAdherence === 'Partial') return true;
  if (t.planAdherence === 'Yes') return false;
  if (t.executionStatus === 'Invalid' || t.isValid === false) return true;
  if (t.executionStatus === 'Valid') return false;
  return null;
}

/** Vzaté obchody seřazené podle vstupu (nevzaté se vynechají). */
export function executedTrades(trades: readonly Trade[]): Trade[] {
  return sortedExecuted(trades).slice();
}

/**
 * Sdílená cache výpočtů nad jedním polem obchodů (klíč = identita pole + délka).
 * Widgety Dashboardu dostávají stejné `stats.trades`, takže sloučení kopií
 * a postřehy se spočítají jednou pro všechny. Pole obchodů se v aplikaci
 * nemění na místě (nový stav = nové pole); kontrola délky je pojistka.
 * Volající dostávají vlastní kopii výsledného pole, takže ho mohou řadit.
 */
function memoByArray<T>(fn: (trades: readonly Trade[]) => T): (trades: readonly Trade[]) => T {
  const cache = new WeakMap<readonly Trade[], { length: number; value: T }>();
  return trades => {
    const hit = cache.get(trades);
    if (hit && hit.length === trades.length) return hit.value;
    const value = fn(trades);
    cache.set(trades, { length: trades.length, value });
    return value;
  };
}

const sortedExecuted = memoByArray(trades => trades
    .filter(t => t.executionStatus !== 'Missed' && Number.isFinite(t.pnl))
    .map(t => ({ t, at: entryMs(t) }))
    .filter(x => Number.isFinite(x.at))
    .sort((a, b) => a.at - b.at)
    .map(x => x.t));

/**
 * Sloučí kopie téhož obchodu na víc účtech (stejná minuta vstupu i výstupu,
 * směr a instrument, ale RŮZNÉ účty) do jednoho rozhodnutí: P&L, riziko
 * a velikost se sečtou, takže peníze sedí a R zůstává. Dva obchody téhož
 * účtu (třeba přikoupení) se nikdy nesloučí. Výsledek je seřazený podle vstupu.
 */
export function collapseCopies(trades: readonly Trade[]): Trade[] {
  return collapseCopiesCached(trades).slice();
}

export interface CopyGroup { trade: Trade; members: Trade[] }

/** Skupiny kopií (sloučený obchod + původní obchody jednotlivých účtů), seřazené podle vstupu.
 *  Nevzaté obchody se vynechají. Pole skupin je sdílené z cache — neměnit. */
export function copyGroups(trades: readonly Trade[]): readonly CopyGroup[] {
  return copyGroupsCached(trades);
}

const copyGroupsCached = memoByArray(copyGroupsRaw);
const collapseCopiesCached = memoByArray(trades => copyGroupsCached(trades).map(g => g.trade));

/** Skupiny kopií: sloučený obchod + jeho členové (původní obchody jednotlivých účtů, seřazené). */
function copyGroupsRaw(trades: readonly Trade[]): CopyGroup[] {
  const list = sortedExecuted(trades);
  const groups = new Map<string, Array<{ accounts: Set<string>; members: Trade[] }>>();
  const order: Array<{ accounts: Set<string>; members: Trade[] }> = [];
  for (const t of list) {
    // Bez známého času vstupu nejde kopii prokázat — takový obchod se neslučuje.
    const key = hasEntryTime(t)
      ? `${Math.floor(entryMs(t) / 60_000)}:${Math.floor(exitMs(t) / 60_000)}:${t.direction}:${(t.instrument || t.symbol || '').toUpperCase()}`
      : `untimed:${String(t.id)}:${order.length}`;
    const account = String(t.accountId ?? '');
    const bucket = groups.get(key) ?? [];
    let group = bucket.find(g => !g.accounts.has(account));
    if (!group) { group = { accounts: new Set(), members: [] }; bucket.push(group); order.push(group); groups.set(key, bucket); }
    group.accounts.add(account);
    group.members.push(t);
  }
  return order.map(({ members }) => ({ trade: mergeCopies(members), members }));
}

function mergeCopies(members: Trade[]): Trade {
  if (members.length === 1) return members[0];
  const [first] = members;
  const total = (pick: (t: Trade) => number | undefined) => {
    const values = members.map(pick);
    return values.every(v => Number.isFinite(v)) ? sum(values as number[]) : undefined;
  };
  const isBE = members.every(isBreakEvenTrade);
  return {
    ...first,
    pnl: sum(members.map(t => t.pnl || 0)),
    riskAmount: total(t => t.riskAmount),
    positionSize: total(t => t.positionSize),
    isBE: isBE || undefined,
    // BE jen když jsou BE všichni členové; jinak zůstává outcome prvního člena.
    outcome: isBE ? 'BE' : first.outcome === 'BE' ? undefined : first.outcome,
    combinedTradeIds: members.map(t => t.id),
  } as Trade;
}

/** Má obchod známý čas vstupu (`entryTime` / `entryDate` / `timestamp`)? Bez něj by
 *  getTradeEntryDate vrátil „teď“ — hodina, den v týdnu i pořadí by pak byly vymyšlené. */
export function hasEntryTime(t: Trade): boolean {
  const n = Number(t.entryTime);
  if (t.entryTime != null && Number.isFinite(n) && n > 0) return true;
  if (t.entryDate && Number.isFinite(new Date(t.entryDate).getTime())) return true;
  return Number.isFinite(t.timestamp);
}

/** Poledne obchodního dne (místní čas) — stabilní náhrada vstupu u obchodu bez času. */
function dayNoonMs(t: Trade): number | null {
  if (typeof t.date !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(t.date)) return null;
  const [y, m, d] = t.date.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d, 12).getTime();
}

export function entryMs(t: Trade): number {
  // Rychlá cesta bez vytváření Date: celé kladné ms v `entryTime` (stejný výsledek jako getTradeEntryDate).
  const raw = t.entryTime as unknown;
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0 && raw <= 8.64e15) return raw;
  if (!hasEntryTime(t)) { const noon = dayNoonMs(t); if (noon !== null) return noon; }
  return getTradeEntryDate(t).getTime();
}

/** Odhad výstupu: vstup + délka držení (minuty). Bez délky = vstup. */
export function exitMs(t: Trade): number {
  const minutes = Number.isFinite(t.durationMinutes) && t.durationMinutes > 0 ? t.durationMinutes : 0;
  return entryMs(t) + minutes * 60_000;
}

/** Obchodní den obchodu (YYYY-MM-DD) — `date` z deníku, jinak den vstupu v místním čase. */
export function tradeDay(t: Trade): string {
  if (typeof t.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(t.date)) return t.date.slice(0, 10);
  const d = getTradeEntryDate(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);
const mean = (values: readonly number[]) => values.length ? sum(values) / values.length : 0;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Lineární převod hodnoty na 0–100 mezi `bad` a `good`. */
const scale = (v: number, bad: number, good: number) => clamp(((v - bad) / (good - bad)) * 100, 0, 100);

function groupBy<K>(trades: readonly Trade[], key: (t: Trade) => K): Map<K, Trade[]> {
  const map = new Map<K, Trade[]>();
  for (const t of trades) {
    const k = key(t);
    const list = map.get(k);
    if (list) list.push(t); else map.set(k, [t]);
  }
  return map;
}

// ── Souhrnné metriky skupiny ─────────────────────────────────────────────────

export interface GroupMetrics {
  trades: number;
  wins: number;
  losses: number;
  breakEven: number;
  /** Win rate bez BE obchodů, 0–100; null bez rozhodnutých obchodů. */
  winRate: number | null;
  net: number;
  avg: number;
  avgWin: number;
  avgLoss: number;
  /** Hrubý zisk / hrubá ztráta; Infinity bez ztrát, null bez obchodů. */
  profitFactor: number | null;
  /** Průměrné R tam, kde je známé riziko; null když R chybí. */
  avgR: number | null;
  /** Kolik obchodů má známé R. */
  rCoverage: number;
  avgDurationMin: number | null;
}

export function groupMetrics(trades: readonly Trade[]): GroupMetrics {
  const wins = trades.filter(isWinTrade);
  const losses = trades.filter(isLossTrade);
  const breakEven = trades.length - wins.length - losses.length;
  const gp = sum(wins.map(t => t.pnl));
  const gl = Math.abs(sum(losses.map(t => t.pnl)));
  const decided = wins.length + losses.length;
  const rs = trades.map(t => tradeRMultiple(t)).filter((v): v is number => v !== null);
  const durations = trades.map(t => t.durationMinutes).filter(v => Number.isFinite(v) && v > 0);
  const net = sum(trades.map(t => t.pnl || 0));
  return {
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    breakEven,
    winRate: decided ? (wins.length / decided) * 100 : null,
    net,
    avg: trades.length ? net / trades.length : 0,
    avgWin: wins.length ? gp / wins.length : 0,
    avgLoss: losses.length ? -gl / losses.length : 0,
    profitFactor: !trades.length ? null : gl > 0 ? gp / gl : gp > 0 ? Infinity : null,
    avgR: rs.length ? mean(rs) : null,
    rCoverage: rs.length,
    avgDurationMin: durations.length ? mean(durations) : null,
  };
}

// ── Denní řada ───────────────────────────────────────────────────────────────

export interface DaySummary { day: string; net: number; trades: Trade[] }

export function dailySeries(trades: readonly Trade[]): DaySummary[] {
  return dailySeriesOfSorted(sortedExecuted(trades));
}

/** Denní řada z už vybraných a seřazených obchodů (výstup `executedTrades`/`collapseCopies`). */
function dailySeriesOfSorted(list: readonly Trade[]): DaySummary[] {
  const byDay = groupBy(list, tradeDay);
  return [...byDay.entries()]
    .map(([day, list]) => ({ day, net: sum(list.map(t => t.pnl || 0)), trades: list }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

// ── Skóre tradera ────────────────────────────────────────────────────────────

export type ScoreAxisId = 'winRate' | 'profitFactor' | 'payoff' | 'recovery' | 'consistency' | 'discipline';

export interface ScoreAxis {
  id: ScoreAxisId;
  label: string;
  /** 0–100 */
  score: number;
  /** Lidsky čitelná hodnota (např. „1,62“, „54 %“). */
  value: string;
  hint: string;
}

export interface TraderScore {
  /** Celkové skóre 0–100, null pod minimálním vzorkem. */
  total: number | null;
  axes: ScoreAxis[];
  sample: number;
  minSample: number;
  /** Rozdíl proti předchozímu stejně dlouhému období (posledních N vs. předchozích N obchodů). */
  delta: number | null;
}

export const TRADER_SCORE_MIN_SAMPLE = 10;

const SCORE_WEIGHTS: Record<ScoreAxisId, number> = {
  winRate: 0.15, profitFactor: 0.25, payoff: 0.15, recovery: 0.15, consistency: 0.15, discipline: 0.15,
};

const fmtNum = (v: number, digits = 2) => v.toLocaleString('cs-CZ', { maximumFractionDigits: digits, minimumFractionDigits: digits });

function scoreAxes(trades: readonly Trade[]): ScoreAxis[] {
  const m = groupMetrics(trades);
  const wr = m.winRate ?? 0;
  const pf = m.profitFactor === null ? 0 : m.profitFactor === Infinity ? 3 : m.profitFactor;
  const payoff = m.avgLoss < 0 ? m.avgWin / Math.abs(m.avgLoss) : m.avgWin > 0 ? 3 : 0;
  const maxDd = Math.abs(underwater(trades).maxDrawdown);
  const recovery = maxDd > 0 ? m.net / maxDd : m.net > 0 ? 5 : 0;
  const days = dailySeries(trades);
  const greenDays = days.filter(d => d.net > 0);
  const greenShare = days.length ? greenDays.length / days.length : 0;
  const totalGreen = sum(greenDays.map(d => d.net));
  // Konzistence po vzoru prop firem: nejlepší den by neměl tvořit většinu zisku.
  const bestDayShare = totalGreen > 0 ? Math.max(...greenDays.map(d => d.net)) / totalGreen : 1;
  const consistency = 0.5 * scale(greenShare, 0.3, 0.7) + 0.5 * scale(1 - bestDayShare, 0.5, 0.85);
  const plan = trades.map(isOffPlan).filter((v): v is boolean => v !== null);
  const disciplineRatio = plan.length ? plan.filter(off => !off).length / plan.length : null;
  return [
    { id: 'winRate', label: 'Win rate', score: scale(wr, 30, 65), value: `${fmtNum(wr, 0)} %`, hint: 'Podíl výher bez BE. 30 % = 0 bodů, 65 % = 100 bodů.' },
    { id: 'profitFactor', label: 'Profit factor', score: scale(pf, 0.8, 2.5), value: m.profitFactor === Infinity ? '∞' : fmtNum(pf), hint: 'Hrubý zisk / hrubá ztráta. 0,8 = 0 bodů, 2,5 = 100 bodů.' },
    { id: 'payoff', label: 'Výhra / ztráta', score: scale(payoff, 0.6, 2.5), value: fmtNum(payoff), hint: 'Průměrná výhra / průměrná ztráta. 0,6 = 0 bodů, 2,5 = 100 bodů.' },
    { id: 'recovery', label: 'Zotavení', score: scale(recovery, 0, 4), value: fmtNum(recovery), hint: 'Čistý zisk / největší propad. Jak rychle vyděláš zpět svůj nejhorší propad. 4 a víc = 100 bodů.' },
    { id: 'consistency', label: 'Konzistence', score: consistency, value: `${fmtNum(greenShare * 100, 0)} % dnů`, hint: 'Podíl ziskových dnů a jak moc stojí výsledek na jednom dni (pravidlo konzistence prop firem).' },
    { id: 'discipline', label: 'Disciplína', score: disciplineRatio === null ? 50 : scale(disciplineRatio, 0.6, 0.98), value: disciplineRatio === null ? 'bez hodnocení' : `${fmtNum(disciplineRatio * 100, 0)} %`, hint: 'Podíl obchodů podle plánu (validní / dodržený plán; částečně dodržený se počítá jako mimo plán). Bez hodnocení = neutrálních 50 bodů.' },
  ];
}

const weighted = (axes: ScoreAxis[]) => Math.round(sum(axes.map(a => a.score * SCORE_WEIGHTS[a.id])));

export function computeTraderScore(trades: readonly Trade[], window = 50): TraderScore {
  const list = collapseCopies(trades);
  const axes = scoreAxes(list);
  if (list.length < TRADER_SCORE_MIN_SAMPLE) return { total: null, axes, sample: list.length, minSample: TRADER_SCORE_MIN_SAMPLE, delta: null };
  let delta: number | null = null;
  if (list.length >= window * 2) {
    const recent = weighted(scoreAxes(list.slice(-window)));
    const previous = weighted(scoreAxes(list.slice(-window * 2, -window)));
    delta = recent - previous;
  }
  return { total: weighted(axes), axes, sample: list.length, minSample: TRADER_SCORE_MIN_SAMPLE, delta };
}

// ── Automatické postřehy ─────────────────────────────────────────────────────

export type InsightKind = 'revenge' | 'size_up_after_loss' | 'overtrading_day' | 'tilt_session' | 'green_to_red' | 'outsized_loss';

export interface Insight {
  id: string;
  kind: InsightKind;
  severity: 'high' | 'medium' | 'low';
  day: string;
  /** Obchody, ze kterých je spočtený dopad (ty, které „za to můžou“). */
  tradeIds: Array<string | number>;
  /** Souvislost bez dopadu (např. ztráta, po které přišel revenge vstup). */
  contextTradeIds?: Array<string | number>;
  title: string;
  detail: string;
  /** P&L dotčených obchodů (u green-to-red: co se z vrcholu dne vrátilo, záporně). */
  impact: number;
}

export interface InsightOptions {
  /** Vstup do tolika minut po ztrátovém výstupu = revenge. */
  revengeGapMin: number;
  /** Velikost ≥ tolikanásobek předchozí ztrátové pozice = navýšení po ztrátě. */
  sizeUpFactor: number;
  /** Den s víc obchody než tolikanásobek průměru = overtrading. */
  overtradingFactor: number;
  overtradingMinTrades: number;
  /** Kolik ztrát v řadě = tilt, pokud obchoduješ dál. */
  tiltLosses: number;
  /** Vrchol dne alespoň takový (v $), aby šlo o green-to-red. */
  greenToRedMinPeak: number;
  /** Ztráta větší než tolikanásobek průměrné ztráty. */
  outsizedLossFactor: number;
}

export const DEFAULT_INSIGHT_OPTIONS: InsightOptions = {
  revengeGapMin: 5,
  sizeUpFactor: 1.5,
  overtradingFactor: 1.6,
  overtradingMinTrades: 5,
  tiltLosses: 3,
  greenToRedMinPeak: 150,
  outsizedLossFactor: 2,
};

const KIND_TITLES: Record<InsightKind, string> = {
  revenge: 'Revenge vstup',
  size_up_after_loss: 'Navýšení po ztrátě',
  overtrading_day: 'Overtrading',
  tilt_session: 'Tilt',
  green_to_red: 'Ze zisku do ztráty',
  outsized_loss: 'Nadměrná ztráta',
};

export const insightKindTitle = (kind: InsightKind) => KIND_TITLES[kind];
export const INSIGHT_KINDS = Object.keys(KIND_TITLES) as InsightKind[];

const money = (n: number) => `${n >= 0 ? '+' : '−'}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;

/**
 * Postřehy se hledají zvlášť na každém účtu (pořadí obchodů dává smysl jen
 * v rámci jednoho účtu — kopie na víc účtech by jinak vypadaly jako série).
 * Stejný postřeh na víc účtech (kopírované obchody) se sloučí do jednoho:
 * dopad se sečte, obchody se spojí.
 */
export function detectInsights(trades: readonly Trade[], options: Partial<InsightOptions> = {}): Insight[] {
  // Výchozí volby (všechny widgety) jdou přes sdílenou cache; vlastní volby se počítají znovu.
  if (Object.keys(options).length === 0) return detectInsightsCached(trades).slice();
  return detectInsightsRaw(trades, options);
}

const detectInsightsCached = memoByArray(trades => detectInsightsRaw(trades, {}));

function detectInsightsRaw(trades: readonly Trade[], options: Partial<InsightOptions>): Insight[] {
  const byAccount = groupBy(sortedExecuted(trades), t => t.accountId ?? '');
  const merged = new Map<string, Insight & { accounts: number }>();
  for (const [account, list] of byAccount.entries()) {
    const seen = new Map<string, number>();
    for (const raw of detectAccountInsights(list, options)) {
      // Dva stejné postřehy na jednom účtu (např. přikoupení ve stejné minutě) zůstanou oddělené.
      const n = seen.get(raw.id) ?? 0;
      seen.set(raw.id, n + 1);
      const insight = n ? { ...raw, id: `${raw.id}#${account}#${n}` } : raw;
      const existing = merged.get(insight.id);
      if (!existing) { merged.set(insight.id, { ...insight, accounts: 1 }); continue; }
      existing.accounts += 1;
      existing.impact += insight.impact;
      existing.tradeIds = [...existing.tradeIds, ...insight.tradeIds];
      existing.contextTradeIds = [...(existing.contextTradeIds ?? []), ...(insight.contextTradeIds ?? [])];
      if (severityRank(insight.severity) < severityRank(existing.severity)) existing.severity = insight.severity;
    }
  }
  const out: Insight[] = [...merged.values()].map(({ accounts, ...insight }) => accounts > 1
    ? { ...insight, detail: `${insight.detail} Na ${accounts} účtech, dohromady ${money(insight.impact)}.` }
    : insight);
  return out.sort((a, b) => b.day.localeCompare(a.day) || severityRank(a.severity) - severityRank(b.severity));
}

function detectAccountInsights(accountTrades: readonly Trade[], options: Partial<InsightOptions>): Insight[] {
  const o = { ...DEFAULT_INSIGHT_OPTIONS, ...options };
  // Vstup je už vybraný a seřazený (skupina z `sortedExecuted`), znovu se neřadí.
  const list = accountTrades;
  const out: Insight[] = [];
  const losses = list.filter(isLossTrade);
  const avgLoss = losses.length ? Math.abs(mean(losses.map(t => t.pnl))) : 0;
  const days = dailySeriesOfSorted(list);

  days.forEach((d, dayIndex) => {
    const dayTrades = d.trades;
    // Revenge a navýšení po ztrátě: vstup krátce po ztrátovém výstupu téhož dne.
    for (let i = 1; i < dayTrades.length; i++) {
      const prev = dayTrades[i - 1];
      const cur = dayTrades[i];
      if (!isLossTrade(prev)) continue;
      const gapMin = (entryMs(cur) - exitMs(prev)) / 60_000;
      if (gapMin >= 0 && gapMin <= o.revengeGapMin) {
        out.push({
          id: `revenge:${minuteKey(cur)}`, kind: 'revenge', severity: cur.pnl < 0 ? 'high' : 'low', day: d.day, tradeIds: [cur.id], contextTradeIds: [prev.id],
          title: KIND_TITLES.revenge,
          detail: `Vstup ${Math.max(0, Math.round(gapMin))}\u00a0min po ztrátě ${money(prev.pnl)}. Výsledek ${money(cur.pnl)}.`,
          impact: cur.pnl,
        });
      }
      const prevSize = prev.positionSize ?? 0, curSize = cur.positionSize ?? 0;
      if (prevSize > 0 && curSize >= prevSize * o.sizeUpFactor) {
        out.push({
          id: `sizeup:${minuteKey(cur)}`, kind: 'size_up_after_loss', severity: cur.pnl < 0 ? 'high' : 'medium', day: d.day, tradeIds: [cur.id], contextTradeIds: [prev.id],
          title: KIND_TITLES.size_up_after_loss,
          detail: `Po ztrátě ${money(prev.pnl)} velikost ${prevSize} → ${curSize} kontraktů. Výsledek ${money(cur.pnl)}.`,
          impact: cur.pnl,
        });
      }
    }

    // Overtrading: víc obchodů než obvykle (průměr předchozích až 60 obchodních dnů).
    const history = days.slice(Math.max(0, dayIndex - 60), dayIndex);
    if (history.length >= 5) {
      const usual = mean(history.map(h => h.trades.length));
      const limit = Math.max(o.overtradingMinTrades, Math.ceil(usual * o.overtradingFactor));
      if (dayTrades.length >= limit) {
        const extra = dayTrades.slice(Math.ceil(usual));
        out.push({
          id: `overtrading:${d.day}`, kind: 'overtrading_day', severity: d.net < 0 ? 'high' : 'low', day: d.day, tradeIds: extra.map(t => t.id), contextTradeIds: dayTrades.slice(0, Math.ceil(usual)).map(t => t.id),
          title: KIND_TITLES.overtrading_day,
          detail: `${nTrades(dayTrades.length)}, obvykle ${fmtNum(usual, 1)}. Obchody nad průměr daly ${money(sum(extra.map(t => t.pnl)))}.`,
          impact: sum(extra.map(t => t.pnl)),
        });
      }
    }

    // Tilt: N ztrát v řadě a obchodování pokračuje.
    let streak = 0;
    for (let i = 0; i < dayTrades.length; i++) {
      streak = isLossTrade(dayTrades[i]) ? streak + 1 : 0;
      if (streak === o.tiltLosses && i < dayTrades.length - 1) {
        const after = dayTrades.slice(i + 1);
        out.push({
          id: `tilt:${d.day}`, kind: 'tilt_session', severity: sum(after.map(t => t.pnl)) < 0 ? 'high' : 'medium', day: d.day, tradeIds: after.map(t => t.id),
          title: KIND_TITLES.tilt_session,
          detail: `Po ${o.tiltLosses} ztrátách v řadě ještě ${after.length} ${after.length === 1 ? 'obchod' : after.length < 5 ? 'obchody' : 'obchodů'} za ${money(sum(after.map(t => t.pnl)))}.`,
          impact: sum(after.map(t => t.pnl)),
        });
        break;
      }
    }

    // Green-to-red: den byl v zisku a skončil ve ztrátě.
    let equity = 0, peak = 0, peakIndex = -1;
    dayTrades.forEach((t, i) => { equity += t.pnl || 0; if (equity > peak) { peak = equity; peakIndex = i; } });
    if (peak >= o.greenToRedMinPeak && d.net < 0) {
      out.push({
        id: `g2r:${d.day}`, kind: 'green_to_red', severity: 'high', day: d.day, tradeIds: dayTrades.slice(peakIndex + 1).map(t => t.id), contextTradeIds: dayTrades.slice(0, peakIndex + 1).map(t => t.id),
        title: KIND_TITLES.green_to_red,
        detail: `Den byl na ${money(peak)}, skončil na ${money(d.net)}. Vrátil jsi ${money(-(peak - d.net)).replace('−', '')}.`,
        impact: -(peak - d.net),
      });
    }

    // Nadměrná ztráta.
    if (avgLoss > 0 && losses.length >= 5) {
      for (const t of dayTrades) {
        if (isLossTrade(t) && Math.abs(t.pnl) >= avgLoss * o.outsizedLossFactor) {
          out.push({
            id: `outsized:${minuteKey(t)}`, kind: 'outsized_loss', severity: 'medium', day: d.day, tradeIds: [t.id],
            title: KIND_TITLES.outsized_loss,
            detail: `Ztráta ${money(t.pnl)} je ${fmtNum(Math.abs(t.pnl) / avgLoss, 1)}× tvoje průměrná ztráta.`,
            impact: t.pnl,
          });
        }
      }
    }
  });

  return out;
}

/** Klíč obchodu nezávislý na účtu (minuta vstupu + směr + instrument) — kopie mají stejný. */
const minuteKey = (t: Trade) => `${Math.floor(entryMs(t) / 60_000)}:${t.direction}:${(t.instrument || t.symbol || '').toUpperCase()}`;

const severityRank = (s: Insight['severity']) => (s === 'high' ? 0 : s === 'medium' ? 1 : 2);

export interface InsightSummary { kind: InsightKind; title: string; count: number; impact: number }

export interface CleanStreak { current: number; best: number; tradingDays: number }

/** Série obchodních dní bez rizikového vzorce (od posledního obchodního dne zpět) a rekord.
 *  Dny bez obchodu sérii nepřerušují ani neprodlužují. */
export function cleanStreak(trades: readonly Trade[], insights: readonly Insight[]): CleanStreak {
  const flagged = new Set(insights.map(i => i.day));
  const days = [...new Set(executedTrades(trades).map(tradeDay))].sort();
  let run = 0, best = 0;
  for (const day of days) {
    run = flagged.has(day) ? 0 : run + 1;
    if (run > best) best = run;
  }
  return { current: run, best, tradingDays: days.length };
}

/** Obchody, kterých se týká nějaký postřeh (dopad), s druhy postřehů. Jen pro zobrazení a filtr. */
export function flaggedTradeKinds(insights: readonly Insight[]): Map<string, InsightKind[]> {
  const out = new Map<string, InsightKind[]>();
  for (const insight of insights) {
    for (const id of insight.tradeIds) {
      const key = String(id);
      const kinds = out.get(key) ?? [];
      if (!kinds.includes(insight.kind)) kinds.push(insight.kind);
      out.set(key, kinds);
    }
  }
  return out;
}

/**
 * Rizikové dny pro kalendář: den (YYYY-MM-DD) → druhy postřehů toho dne.
 * Den se bere z obchodu (`tradeDay`), kterého se postřeh týká (přes `flaggedTradeKinds`),
 * takže sedí s tím, jak kalendář řadí obchody do dní. Postřeh bez dohledatelného
 * obchodu spadne na svůj `insight.day`. Jen pro zobrazení.
 */
export function riskDaysMap(trades: readonly Trade[], insights: readonly Insight[]): Map<string, InsightKind[]> {
  const out = new Map<string, InsightKind[]>();
  const add = (day: string, kind: InsightKind) => {
    const kinds = out.get(day) ?? [];
    if (!kinds.includes(kind)) kinds.push(kind);
    out.set(day, kinds);
  };
  const byTrade = flaggedTradeKinds(insights);
  const found = new Set<string>();
  for (const t of trades) {
    const key = String(t.id);
    const kinds = byTrade.get(key);
    if (!kinds) continue;
    found.add(key);
    const day = tradeDay(t);
    kinds.forEach(kind => add(day, kind));
  }
  for (const insight of insights) {
    if (!insight.tradeIds.some(id => found.has(String(id)))) add(insight.day, insight.kind);
  }
  return out;
}

/** Souhrn podle druhu: kolik výskytů a kolik stály (součet P&L dotčených obchodů). */
export function summarizeInsights(insights: readonly Insight[]): InsightSummary[] {
  const byKind = new Map<InsightKind, InsightSummary>();
  for (const i of insights) {
    const s = byKind.get(i.kind) ?? { kind: i.kind, title: KIND_TITLES[i.kind], count: 0, impact: 0 };
    s.count += 1;
    s.impact += i.impact;
    byKind.set(i.kind, s);
  }
  return [...byKind.values()].sort((a, b) => a.impact - b.impact);
}

/**
 * Kolik stálo rizikové chování celkem: součet P&L unikátních obchodů, které
 * postřehy označily (bez dvojího počítání, když jeden obchod spadá pod víc
 * vzorců). Green-to-red se počítá přes své obchody po vrcholu dne.
 * Kladné obchody se započítají také — výsledek je čistý dopad, ne jen ztráty.
 */
export function behaviorImpact(insights: readonly Insight[], trades: readonly Trade[]): { net: number; trades: number } {
  const ids = new Set<string | number>();
  for (const i of insights) for (const id of i.tradeIds) ids.add(id);
  let net = 0;
  for (const t of trades) if (ids.has(t.id) && t.executionStatus !== 'Missed') net += t.pnl || 0;
  return { net, trades: ids.size };
}

// ── Rozpad výkonu ────────────────────────────────────────────────────────────

export type BreakdownDimension = 'instrument' | 'setup' | 'weekday' | 'hour' | 'direction' | 'duration' | 'size' | 'emotion' | 'mistake' | 'plan';

export const BREAKDOWN_DIMENSIONS: Array<{ id: BreakdownDimension; label: string }> = [
  { id: 'setup', label: 'Setup' },
  { id: 'instrument', label: 'Instrument' },
  { id: 'weekday', label: 'Den v týdnu' },
  { id: 'hour', label: 'Hodina vstupu' },
  { id: 'direction', label: 'Směr' },
  { id: 'duration', label: 'Délka držení' },
  { id: 'size', label: 'Velikost pozice' },
  { id: 'emotion', label: 'Emoce' },
  { id: 'mistake', label: 'Chyba' },
  { id: 'plan', label: 'Podle plánu' },
];

const WEEKDAYS = ['Neděle', 'Pondělí', 'Úterý', 'Středa', 'Čtvrtek', 'Pátek', 'Sobota'];

const DURATION_BUCKETS: Array<{ max: number; label: string }> = [
  { max: 2, label: 'do 2\u00a0min' }, { max: 5, label: '2–5\u00a0min' }, { max: 15, label: '5–15\u00a0min' }, { max: 60, label: '15–60\u00a0min' }, { max: Infinity, label: 'nad 1\u00a0h' },
];

/** Štítky bez prázdných, ne-řetězcových a zdvojených hodnot (obchod se do skupiny počítá jednou). */
const labelList = (list: unknown): string[] =>
  Array.isArray(list) ? [...new Set(list.map(v => (typeof v === 'string' ? v.trim() : '')).filter(Boolean))] : [];

function dimensionKeys(t: Trade, dim: BreakdownDimension): Array<{ key: string; order: number }> {
  switch (dim) {
    case 'instrument': return [{ key: (t.instrument || t.symbol || 'Neznámý').toUpperCase(), order: 0 }];
    case 'setup': return [{ key: (typeof t.signal === 'string' && t.signal.trim()) || 'Bez setupu', order: 0 }];
    case 'weekday': { const d = new Date(entryMs(t)).getDay(); return Number.isFinite(d) ? [{ key: WEEKDAYS[d], order: (d + 6) % 7 }] : [{ key: 'Neznámý', order: 99 }]; }
    case 'hour': {
      if (!hasEntryTime(t)) return [{ key: 'Neznámá', order: 99 }];
      const h = getTradeEntryDate(t).getHours();
      return [{ key: `${String(h).padStart(2, '0')}:00`, order: h }];
    }
    case 'direction': return [{ key: t.direction === 'Short' ? 'Short' : 'Long', order: t.direction === 'Short' ? 1 : 0 }];
    case 'duration': {
      const m = t.durationMinutes;
      if (!Number.isFinite(m) || m <= 0) return [{ key: 'Neznámá', order: 99 }];
      const i = DURATION_BUCKETS.findIndex(b => m <= b.max);
      return [{ key: DURATION_BUCKETS[i].label, order: i }];
    }
    case 'size': { const s = t.positionSize; return s && s > 0 ? [{ key: `${s} ks`, order: s }] : [{ key: 'Neznámá', order: 9999 }]; }
    case 'emotion': { const keys = labelList(t.emotions); return keys.length ? keys.map(key => ({ key, order: 0 })) : [{ key: 'Bez emoce', order: 999 }]; }
    case 'mistake': { const keys = labelList(t.mistakes); return keys.length ? keys.map(key => ({ key, order: 0 })) : [{ key: 'Bez chyby', order: 999 }]; }
    case 'plan': {
      const off = isOffPlan(t);
      return [off === false ? { key: 'Podle plánu', order: 0 } : off ? { key: 'Mimo plán', order: 1 } : { key: 'Nehodnoceno', order: 2 }];
    }
  }
}

export interface BreakdownRow extends GroupMetrics { key: string; order: number; tradeIds: Array<string | number> }

export function breakdown(trades: readonly Trade[], dim: BreakdownDimension): BreakdownRow[] {
  const groups = new Map<string, { order: number; list: Trade[] }>();
  for (const t of collapseCopies(trades)) {
    for (const { key, order } of dimensionKeys(t, dim)) {
      const g = groups.get(key) ?? { order, list: [] };
      g.list.push(t);
      groups.set(key, g);
    }
  }
  const rows = [...groups.entries()].map(([key, g]) => ({ key, order: g.order, tradeIds: g.list.map(t => t.id), ...groupMetrics(g.list) }));
  const ordered = dim === 'weekday' || dim === 'hour' || dim === 'duration' || dim === 'size' || dim === 'plan' || dim === 'direction';
  return rows.sort((a, b) => ordered ? a.order - b.order || a.key.localeCompare(b.key) : b.net - a.net);
}

// ── Heatmapa den × hodina ────────────────────────────────────────────────────

export interface HeatCell { weekday: number; hour: number; net: number; trades: number; winRate: number | null }

/** Buňky pro Po–Pá (0 = pondělí) × hodiny, kde se obchodovalo. */
export function timeHeatmap(trades: readonly Trade[]): { cells: HeatCell[]; hours: number[]; maxAbs: number } {
  const map = new Map<string, Trade[]>();
  const hourSet = new Set<number>();
  for (const t of collapseCopies(trades)) {
    if (!hasEntryTime(t)) continue; // bez času vstupu nemá v heatmapě hodinu
    const d = getTradeEntryDate(t);
    const weekday = (d.getDay() + 6) % 7;
    const hour = d.getHours();
    hourSet.add(hour);
    const k = `${weekday}:${hour}`;
    const list = map.get(k);
    if (list) list.push(t); else map.set(k, [t]);
  }
  const cells: HeatCell[] = [...map.entries()].map(([k, list]) => {
    const [weekday, hour] = k.split(':').map(Number);
    const m = groupMetrics(list);
    return { weekday, hour, net: m.net, trades: m.trades, winRate: m.winRate };
  });
  const hours = [...hourSet].sort((a, b) => a - b);
  return { cells, hours, maxAbs: Math.max(0, ...cells.map(c => Math.abs(c.net))) };
}

// ── Podvodní křivka ──────────────────────────────────────────────────────────

export interface UnderwaterPoint { at: number; label: string; equity: number; drawdown: number; drawdownPct: number | null }

export interface UnderwaterSummary {
  points: UnderwaterPoint[];
  maxDrawdown: number;
  maxDrawdownPct: number | null;
  currentDrawdown: number;
  /** Nejdelší období pod vrcholem ve dnech (kalendářních). */
  longestDays: number;
  /** Jak dlouho jsi aktuálně pod vrcholem (dny), 0 = na vrcholu. */
  currentDays: number;
  /** Průměrná doba zotavení z dokončených propadů (dny), null bez nich. */
  avgRecoveryDays: number | null;
}

const DAY_MS = 86_400_000;

export function underwater(trades: readonly Trade[], initialBalance = 0): UnderwaterSummary {
  const days = dailySeries(trades);
  let equity = 0, peak = 0, peakAt = 0, maxDd = 0, maxDdPct: number | null = null, longest = 0;
  const recoveries: number[] = [];
  let inDrawdown = false;
  const points: UnderwaterPoint[] = [];
  for (const d of days) {
    const at = Date.parse(`${d.day}T12:00:00Z`);
    if (!points.length) peakAt = at - DAY_MS;
    equity += d.net;
    if (equity >= peak) {
      if (inDrawdown) recoveries.push(Math.round((at - peakAt) / DAY_MS));
      inDrawdown = false;
      peak = equity;
      peakAt = at;
    } else {
      inDrawdown = true;
      longest = Math.max(longest, Math.round((at - peakAt) / DAY_MS));
    }
    const dd = equity - peak;
    const base = initialBalance + peak;
    const pct = initialBalance > 0 && base > 0 ? (dd / base) * 100 : null;
    maxDd = Math.min(maxDd, dd);
    if (pct !== null) maxDdPct = Math.min(maxDdPct ?? 0, pct);
    points.push({ at, label: d.day, equity, drawdown: dd, drawdownPct: pct });
  }
  const last = points[points.length - 1];
  const currentDays = last && last.drawdown < 0 ? Math.round((last.at - peakAt) / DAY_MS) : 0;
  return {
    points,
    maxDrawdown: maxDd,
    maxDrawdownPct: maxDdPct,
    currentDrawdown: last?.drawdown ?? 0,
    longestDays: longest,
    currentDays,
    avgRecoveryDays: recoveries.length ? mean(recoveries) : null,
  };
}

// ── Rozložení výsledků ───────────────────────────────────────────────────────

export interface DistributionBucket { from: number; to: number; label: string; count: number; positive: boolean }

export interface Distribution {
  unit: 'R' | 'USD';
  buckets: DistributionBucket[];
  mean: number;
  median: number;
  sample: number;
  /** Obchodů v R vs. celkem — R se použije, když má R aspoň 70 % obchodů. */
  coverage: number;
  /** Součet nejlepších 10 % obchodů jako podíl čistého výsledku (závislost na pár obchodech). */
  topDecileShare: number | null;
}

export function resultDistribution(trades: readonly Trade[], prefer: 'auto' | 'R' | 'USD' = 'auto'): Distribution {
  const list = collapseCopies(trades);
  const rs = list.map(t => tradeRMultiple(t)).filter((v): v is number => v !== null);
  const useR = prefer === 'R' ? rs.length > 0 : prefer === 'USD' ? false : list.length > 0 && rs.length / list.length >= 0.7;
  const values = useR ? rs : list.map(t => t.pnl || 0);
  const sorted = [...values].sort((a, b) => a - b);
  const median = sorted.length ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : 0;
  let buckets: DistributionBucket[] = [];
  if (values.length) {
    if (useR) {
      const edges = [-Infinity, -2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 3, 4, Infinity];
      buckets = edges.slice(0, -1).map((from, i) => {
        const to = edges[i + 1];
        const n = (v: number) => `${v < 0 ? '−' : v > 0 ? '+' : ''}${String(Math.abs(v)).replace('.', ',')}`;
        const label = from === -Infinity ? `< ${n(to)}R` : to === Infinity ? `> ${n(from)}R` : `${n(from)}…${n(to)}R`;
        return { from, to, label, count: values.filter(v => v >= from && v < to).length, positive: from >= 0 };
      });
    } else {
      const maxAbs = Math.max(...values.map(Math.abs)) || 1;
      const step = niceStep(maxAbs / 5);
      const lo = Math.floor(sorted[0] / step) * step;
      const hi = Math.ceil((sorted[sorted.length - 1] + 1e-9) / step) * step;
      for (let from = lo; from < hi; from += step) {
        const to = from + step;
        const label = Math.abs(step) >= 1 ? `${Math.round(from)}` : from.toFixed(2);
        buckets.push({ from, to, label, count: values.filter(v => v >= from && v < to).length, positive: from >= 0 });
      }
    }
    // Ořízni prázdné okraje.
    while (buckets.length && buckets[0].count === 0) buckets.shift();
    while (buckets.length && buckets[buckets.length - 1].count === 0) buckets.pop();
  }
  const pnls = list.map(t => t.pnl || 0).sort((a, b) => b - a);
  const net = sum(pnls);
  const top = pnls.slice(0, Math.max(1, Math.round(pnls.length / 10)));
  return {
    unit: useR ? 'R' : 'USD',
    buckets,
    mean: mean(values),
    median,
    sample: values.length,
    coverage: list.length ? rs.length / list.length : 0,
    topDecileShare: net > 0 && pnls.length >= 10 ? sum(top) / net : null,
  };
}

function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

// ── Kdy přestat: výsledek podle pořadí obchodu a stavu dne ───────────────────

export interface StopRuleRow { key: string; label: string; metrics: GroupMetrics }

export interface StopRuleAnalysis {
  /** 1., 2., 3. a 4.+ obchod dne (na účtu). */
  byTradeNumber: StopRuleRow[];
  /** Obchod po 0, 1, 2 a 3+ ztrátách v řadě téhož dne. */
  byLossStreak: StopRuleRow[];
  /** Obchod otevřený, když byl den v zisku / na nule / ve ztrátě. */
  byDayState: StopRuleRow[];
  /** Návrh pravidla z dat, nebo null bez jasného signálu. */
  suggestion: string | null;
}

interface SequenceContext { index: number; streak: number; dayPnl: number }

/**
 * Kontext každého obchodu v jeho dni NA JEHO ÚČTU: pořadí, počet ztrát v řadě před ním
 * (BE sérii nepřeruší) a P&L dne před vstupem. Klíč = původní obchod (člen skupiny kopií).
 */
function accountSequenceContext(trades: readonly Trade[]): Map<Trade, SequenceContext> {
  const out = new Map<Trade, SequenceContext>();
  for (const accountTrades of groupBy(executedTrades(trades), t => t.accountId ?? '').values()) {
    for (const day of dailySeries(accountTrades)) {
      let streak = 0, dayPnl = 0;
      day.trades.forEach((t, index) => {
        out.set(t, { index, streak, dayPnl });
        streak = isLossTrade(t) ? streak + 1 : isWinTrade(t) ? 0 : streak;
        dayPnl += t.pnl || 0;
      });
    }
  }
  return out;
}

/**
 * Pro každé rozhodnutí zjistí jeho pořadí v dni, kolik ztrát mu předcházelo v řadě
 * a v jakém stavu byl den. Sekvence se počítají zvlášť na každém účtu (kopie nejsou série),
 * ale kopie téhož obchodu na víc účtech se do statistiky počítají jen jednou (`collapseCopies`,
 * kontext z účtu prvního člena) — jinak by se `n` i prahy MIN nafoukly počtem účtů.
 */
export function stopRuleAnalysis(trades: readonly Trade[]): StopRuleAnalysis {
  return stopRuleAnalysisCached(trades);
}

const stopRuleAnalysisCached = memoByArray(stopRuleAnalysisRaw);

function stopRuleAnalysisRaw(trades: readonly Trade[]): StopRuleAnalysis {
  const byNumber = new Map<string, Trade[]>();
  const byStreak = new Map<string, Trade[]>();
  const byState = new Map<string, Trade[]>();
  const push = (map: Map<string, Trade[]>, key: string, t: Trade) => { const l = map.get(key); if (l) l.push(t); else map.set(key, [t]); };
  const context = accountSequenceContext(trades);
  for (const { trade: t, members } of copyGroupsCached(trades)) {
    const ctx = context.get(members[0]);
    if (!ctx) continue;
    const { index: i, streak, dayPnl } = ctx;
    push(byNumber, i >= 3 ? '4' : String(i + 1), t);
    push(byStreak, streak >= 3 ? '3' : String(streak), t);
    push(byState, i === 0 ? 'start' : dayPnl > 0 ? 'up' : dayPnl < 0 ? 'down' : 'flat', t);
  }
  const rows = (map: Map<string, Trade[]>, defs: Array<[string, string]>) => defs
    .filter(([key]) => map.has(key))
    .map(([key, label]) => ({ key, label, metrics: groupMetrics(map.get(key)!) }));
  const byTradeNumber = rows(byNumber, [['1', '1. obchod dne'], ['2', '2. obchod'], ['3', '3. obchod'], ['4', '4. a další']]);
  const byLossStreak = rows(byStreak, [['0', 'Bez ztráty před'], ['1', 'Po 1 ztrátě'], ['2', 'Po 2 ztrátách v řadě'], ['3', 'Po 3+ ztrátách']]);
  const byDayState = rows(byState, [['start', 'První obchod'], ['up', 'Den v zisku'], ['flat', 'Den na nule'], ['down', 'Den ve ztrátě']]);

  let suggestion: string | null = null;
  const MIN = 8;
  const badStreak = byLossStreak.find(r => r.key !== '0' && r.metrics.trades >= MIN && r.metrics.avg < 0);
  const badNumber = byTradeNumber.find(r => r.key !== '1' && r.metrics.trades >= MIN && r.metrics.avg < 0);
  if (badStreak) {
    const losses = Number(badStreak.key);
    suggestion = `Po ${losses === 1 ? 'první ztrátě' : `${losses}${losses >= 3 ? '+' : ''} ztrátách v řadě`} končit: další obchod ti průměrně dává ${money(badStreak.metrics.avg)} (${nTrades(badStreak.metrics.trades)}).`;
  } else if (badNumber) {
    const n = Number(badNumber.key);
    suggestion = `Nejvýš ${nTrades(n - 1)} denně: ${badNumber.label.toLowerCase()} ti průměrně dává ${money(badNumber.metrics.avg)} (${nTrades(badNumber.metrics.trades)}).`;
  }
  return { byTradeNumber, byLossStreak, byDayState, suggestion };
}

// ── Rok v obchodech (heatmapa dnů) ───────────────────────────────────────────

export interface YearCell { day: string; net: number | null; trades: number; weekday: number; week: number }

/**
 * Mřížka posledních `weeks` týdnů (sloupce = týdny od pondělí, řádky Po–Ne).
 * Dny bez obchodu mají `net: null`. `endDay` = poslední den (YYYY-MM-DD).
 */
export function yearGrid(trades: readonly Trade[], endDay: string, weeks = 53): { cells: YearCell[]; maxAbs: number; months: Array<{ week: number; label: string }> } {
  const byDay = new Map(dailySeries(trades).map(d => [d.day, d]));
  const end = new Date(`${endDay}T12:00:00Z`);
  const endWeekday = (end.getUTCDay() + 6) % 7;
  const start = new Date(end.getTime() - ((weeks - 1) * 7 + endWeekday) * DAY_MS);
  const cells: YearCell[] = [];
  const months: Array<{ week: number; label: string }> = [];
  const MONTHS = ['led', 'úno', 'bře', 'dub', 'kvě', 'čvn', 'čvc', 'srp', 'zář', 'říj', 'lis', 'pro'];
  let lastMonth = -1;
  for (let i = 0; ; i++) {
    const d = new Date(start.getTime() + i * DAY_MS);
    if (d > end) break;
    const key = d.toISOString().slice(0, 10);
    const week = Math.floor(i / 7);
    const weekday = i % 7;
    if (weekday === 0 && d.getUTCMonth() !== lastMonth) { lastMonth = d.getUTCMonth(); months.push({ week, label: MONTHS[lastMonth] }); }
    const s = byDay.get(key);
    cells.push({ day: key, net: s ? s.net : null, trades: s ? s.trades.length : 0, weekday, week });
  }
  return { cells, maxAbs: Math.max(0, ...cells.map(c => Math.abs(c.net ?? 0))), months };
}

// ── Strážce session (jen zobrazení, nic neblokuje) ───────────────────────────

export type GuardLevel = 'ok' | 'caution' | 'stop';

export interface SessionGuard {
  level: GuardLevel;
  net: number;
  trades: number;
  lossStreak: number;
  /** Krátká hlavní zpráva. */
  headline: string;
  /** Důvody z osobních dat (prázdné = vše v normě). */
  reasons: string[];
}

export interface SessionGuardLimits {
  /** Denní limit ztráty v $ (kladné číslo), volitelně. */
  dailyLoss?: number;
  /** Denní cíl v $, po jehož dosažení stačí skončit, volitelně. */
  dailyTarget?: number;
}

/**
 * Stav dnešní session vůči tvým vlastním datům (z `stopRuleAnalysis` nad historií)
 * a volitelným limitům. Čistě informativní ukazatel — nikdy neblokuje příkaz
 * a nesmí se použít jako riziková brána (ta je jen u brokera).
 */
export function sessionGuard(todayTrades: readonly Trade[], history: StopRuleAnalysis, limits: SessionGuardLimits = {}): SessionGuard {
  const list = collapseCopies(todayTrades);
  const net = sum(list.map(t => t.pnl || 0));
  let lossStreak = 0;
  for (const t of list) lossStreak = isLossTrade(t) ? lossStreak + 1 : isWinTrade(t) ? 0 : lossStreak;
  const reasons: string[] = [];
  let level = 'ok' as GuardLevel;
  const raise = (l: GuardLevel) => { if (l === 'stop' || (l === 'caution' && level === 'ok')) level = l; };
  const MIN = 8;

  const streakRow = history.byLossStreak.find(r => r.key === String(Math.min(3, lossStreak)));
  if (lossStreak > 0 && streakRow && streakRow.metrics.trades >= MIN && streakRow.metrics.avg < 0) {
    raise('stop');
    reasons.push(`${lossStreak} ${lossStreak === 1 ? 'ztráta' : lossStreak < 5 ? 'ztráty' : 'ztrát'} v řadě: další obchod ti v té situaci průměrně dává ${money(streakRow.metrics.avg)} (${nTrades(streakRow.metrics.trades)}).`);
  }
  const nextNumber = Math.min(4, list.length + 1);
  const numberRow = history.byTradeNumber.find(r => r.key === String(nextNumber));
  if (list.length > 0 && numberRow && numberRow.metrics.trades >= MIN && numberRow.metrics.avg < 0) {
    raise('caution');
    reasons.push(`${numberRow.label} ti průměrně dává ${money(numberRow.metrics.avg)} (${nTrades(numberRow.metrics.trades)}).`);
  }
  const state = net > 0 ? 'up' : net < 0 ? 'down' : 'flat';
  const stateRow = history.byDayState.find(r => r.key === state);
  if (list.length > 0 && stateRow && stateRow.metrics.trades >= MIN && stateRow.metrics.avg < 0) {
    raise('caution');
    reasons.push(`Když je den ${state === 'up' ? 'v zisku' : state === 'down' ? 've ztrátě' : 'na nule'}, další obchod ti průměrně dává ${money(stateRow.metrics.avg)}.`);
  }
  if (limits.dailyLoss && limits.dailyLoss > 0) {
    if (net <= -limits.dailyLoss) { raise('stop'); reasons.unshift(`Denní limit ztráty ${money(-limits.dailyLoss)} je vyčerpaný.`); }
    else if (net <= -limits.dailyLoss * 0.7) { raise('caution'); reasons.push(`Do denního limitu ztráty zbývá ${money(limits.dailyLoss + net).replace('+', '')}.`); }
  }
  if (limits.dailyTarget && limits.dailyTarget > 0 && net >= limits.dailyTarget) {
    raise('caution');
    reasons.push(`Denní cíl ${money(limits.dailyTarget)} je splněný — zisk se chrání nejlépe koncem dne.`);
  }
  const headline = level === 'stop' ? 'Podle tvých dat je čas skončit' : level === 'caution' ? 'Pozor, slabší situace' : list.length ? 'V normě' : 'Připraven na první obchod';
  return { level, net, trades: list.length, lossStreak, headline, reasons };
}

// ── Výstupy a stop (MFE / MAE) ───────────────────────────────────────────────

export interface ExcursionPoint { id: Trade['id']; mfeR: number; maeR: number; r: number; win: boolean }

export interface ExcursionAnalysis {
  points: ExcursionPoint[];
  /** Podíl provedených obchodů (po sloučení kopií), které mají MFE/MAE. */
  coverage: number;
  /** Medián podílu z maximálního pohybu, který si výherní obchody odnesly (0–1). */
  captureRatio: number | null;
  /** Průměr R, které výherní obchody nechaly na stole (MFE − výsledek). */
  leftOnTableR: number | null;
  /** Ztráty, které byly předtím aspoň 1R v zisku. */
  losersUp1R: { count: number; share: number | null };
  /** 80 % výherních obchodů nešlo proti pozici víc než tolik R. */
  winnersMaeP80: number | null;
  winners: number;
  losers: number;
}

export const EXCURSION_MIN_SAMPLE = 10;

const quantile = (sorted: readonly number[], q: number): number | null => {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};

/** MFE/MAE z grafu (AlphaBridge) proti skutečnému výsledku v R. Jen zobrazení. */
export function excursionAnalysis(trades: readonly Trade[]): ExcursionAnalysis {
  const list = collapseCopies(trades);
  const points: ExcursionPoint[] = [];
  for (const t of list) {
    if (t.excursionAvailable === false) continue;
    const r = tradeRMultiple(t);
    if (r === null || !Number.isFinite(t.mfeR) || !Number.isFinite(t.maeR)) continue;
    points.push({ id: t.id, mfeR: Math.max(0, t.mfeR as number), maeR: Math.abs(t.maeR as number), r, win: isWinTrade(t) });
  }
  const winners = points.filter(p => p.win);
  const losers = points.filter(p => !p.win && p.r < 0);
  const captures = winners.filter(p => p.mfeR > 0).map(p => Math.min(1, Math.max(0, p.r / p.mfeR))).sort((a, b) => a - b);
  const left = winners.map(p => Math.max(0, p.mfeR - p.r));
  const up1 = losers.filter(p => p.mfeR >= 1).length;
  return {
    points,
    coverage: list.length ? points.length / list.length : 0,
    captureRatio: quantile(captures, 0.5),
    leftOnTableR: left.length ? sum(left) / left.length : null,
    losersUp1R: { count: up1, share: losers.length ? up1 / losers.length : null },
    winnersMaeP80: quantile(winners.map(p => p.maeR).sort((a, b) => a - b), 0.8),
    winners: winners.length,
    losers: losers.length,
  };
}

// ── Srovnání období ──────────────────────────────────────────────────────────

export interface PeriodStats {
  from: string;
  to: string;
  metrics: GroupMetrics;
  tradingDays: number;
  tradesPerDay: number | null;
  /** Počet rizikových vzorců (automatické postřehy) ve dnech období. */
  riskPatterns: number;
  worstDay: number | null;
}

export interface PeriodComparison { current: PeriodStats; previous: PeriodStats }

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const shiftDay = (day: string, delta: number) => {
  const [y, m, d] = day.split('-').map(Number);
  return isoDay(new Date(y, m - 1, d + delta));
};

/** Posledních `days` kalendářních dní (včetně dneška) proti stejně dlouhému období před nimi.
 *  Kopie na více účtech se počítají jako jedno rozhodnutí. Jen zobrazení. */
export function periodComparison(trades: readonly Trade[], days: number, now = Date.now()): PeriodComparison {
  const today = isoDay(new Date(now));
  const curFrom = shiftDay(today, -(days - 1));
  const prevTo = shiftDay(curFrom, -1);
  const prevFrom = shiftDay(prevTo, -(days - 1));
  const collapsed = collapseCopies(trades);
  const insightDays = detectInsights(trades).map(i => i.day);
  const build = (from: string, to: string): PeriodStats => {
    const list = collapsed.filter(t => { const d = tradeDay(t); return d >= from && d <= to; });
    const series = dailySeries(list);
    return {
      from, to,
      metrics: groupMetrics(list),
      tradingDays: series.length,
      tradesPerDay: series.length ? list.length / series.length : null,
      riskPatterns: insightDays.filter(d => d >= from && d <= to).length,
      worstDay: series.length ? Math.min(...series.map(s => s.net)) : null,
    };
  };
  return { current: build(curFrom, today), previous: build(prevFrom, prevTo) };
}

// ── Pravidla z tvých dat ─────────────────────────────────────────────────────

export type DataRuleTone = 'stop' | 'avoid' | 'focus' | 'watch';

export interface DataRule { id: string; tone: DataRuleTone; text: string; evidence: string; /** Číselný limit pravidla (počet ztrát / max obchodů), kde dává smysl. */ limit?: number }

export const DATA_RULE_MIN_TRADES = 8;

const pfText = (pf: number | null) => pf === null ? '–' : pf === Infinity ? '∞' : pf.toFixed(2).replace('.', ',');

/**
 * Osobní pravidla odvozená z deníku: kdy skončit, čemu se vyhnout, na co se soustředit
 * a co hlídat. Jen návrhy k zobrazení; nic se nevynucuje ani neodesílá.
 */
export function personalRules(trades: readonly Trade[]): DataRule[] {
  const MIN = DATA_RULE_MIN_TRADES;
  const rules: DataRule[] = [];
  const evidence = (m: GroupMetrics) => `${nTrades(m.trades)} · Ø ${money(m.avg)} · PF ${pfText(m.profitFactor)}`;

  const stop = stopRuleAnalysis(trades);
  const badStreak = stop.byLossStreak.find(r => r.key !== '0' && r.metrics.trades >= MIN && r.metrics.avg < 0);
  if (badStreak) {
    const n = Number(badStreak.key);
    rules.push({ id: 'stop-streak', tone: 'stop', text: `Po ${n === 1 ? 'první ztrátě' : `${n}${n >= 3 ? '+' : ''} ztrátách v řadě`} dnes konec.`, evidence: `${badStreak.label}: ${evidence(badStreak.metrics)}`, limit: n });
  }
  const badNumber = stop.byTradeNumber.find(r => r.key !== '1' && r.metrics.trades >= MIN && r.metrics.avg < 0);
  if (badNumber) {
    const n = Number(badNumber.key) - 1;
    rules.push({ id: 'stop-count', tone: 'stop', text: `Nejvýš ${nTrades(n)} denně.`, evidence: `${badNumber.label}: ${evidence(badNumber.metrics)}`, limit: n });
  }
  const up = stop.byDayState.find(r => r.key === 'up');
  if (up && up.metrics.trades >= MIN && up.metrics.avg < 0)
    rules.push({ id: 'protect-green', tone: 'stop', text: 'Když je den v zisku, chraň ho: další obchod jen A+ setup, nebo konec.', evidence: `Obchody v zeleném dni: ${evidence(up.metrics)}` });

  const pick = (dim: BreakdownDimension) => breakdown(trades, dim).filter(r => r.trades >= MIN);
  const worstOf = (rows: BreakdownRow[]) => rows.filter(r => r.avg < 0).sort((a, b) => a.avg - b.avg)[0];
  const bestOf = (rows: BreakdownRow[]) => rows.filter(r => r.avg > 0).sort((a, b) => b.avg - a.avg)[0];

  const hours = pick('hour').filter(r => r.order < 24); // bez „Neznámá“ (obchody bez času)
  const worstHour = worstOf(hours);
  if (worstHour) {
    const h = Number(worstHour.key.slice(0, 2));
    rules.push({ id: 'avoid-hour', tone: 'avoid', text: `Mezi ${h}:00 a ${h + 1}:00 neobchoduj (nebo jen s polovičním rizikem).`, evidence: evidence(worstHour) });
  }
  const worstDay = worstOf(pick('weekday').filter(r => r.order < 7));
  if (worstDay) rules.push({ id: 'avoid-weekday', tone: 'avoid', text: `${worstDay.key}: tvůj nejslabší den, zvaž menší riziko.`, evidence: evidence(worstDay) });
  const setups = pick('setup');
  const worstSetup = setups.length > 1 ? worstOf(setups) : undefined;
  if (worstSetup) rules.push({ id: 'avoid-setup', tone: 'avoid', text: `Setup „${worstSetup.key}“ zatím prodělává. Pozastav ho, nebo ho uprav.`, evidence: evidence(worstSetup) });

  const bestSetup = bestOf(setups);
  if (bestSetup) rules.push({ id: 'focus-setup', tone: 'focus', text: `Tvoje nejlepší hra: „${bestSetup.key}“.`, evidence: evidence(bestSetup) });
  const bestHour = bestOf(hours);
  if (bestHour) {
    const h = Number(bestHour.key.slice(0, 2));
    rules.push({ id: 'focus-hour', tone: 'focus', text: `Nejlepší okno: ${h}:00–${h + 1}:00. Tady buď nejvíc soustředěný.`, evidence: evidence(bestHour) });
  }

  const costly = summarizeInsights(detectInsights(trades)).filter(s => s.impact < 0).sort((a, b) => a.impact - b.impact)[0];
  if (costly) rules.push({ id: 'watch-pattern', tone: 'watch', text: `Hlídej si: ${costly.title.toLowerCase()}.`, evidence: `${costly.count}× · dohromady ${money(costly.impact)}` });

  return rules;
}

export interface DayRuleCheck { ruleId: string; text: string; kept: boolean; detail: string; tradeIds: Array<string | number> }

/**
 * Kontrola jednoho dne proti pravidlům „kdy skončit“ (z `personalRules` spočítaných z historie PŘED dnem).
 * Po účtech; kopie na více účtech jako jedno rozhodnutí. Jen zobrazení.
 */
export function checkDayAgainstRules(dayTrades: readonly Trade[], rules: readonly DataRule[]): DayRuleCheck[] {
  // Sekvence po účtech (pravidlo platí pro každý účet), porušení se pak hlásí za rozhodnutí:
  // kopie téhož obchodu na víc účtech = jedno porušení, i když ho porušily všechny kopie.
  const context = accountSequenceContext(dayTrades);
  const groups = copyGroupsCached(dayTrades);
  const out: DayRuleCheck[] = [];
  for (const rule of rules) {
    if (rule.limit === undefined || (rule.id !== 'stop-streak' && rule.id !== 'stop-count')) continue;
    const isOver = (t: Trade) => {
      const ctx = context.get(t);
      return ctx !== undefined && (rule.id === 'stop-streak' ? ctx.streak >= rule.limit! : ctx.index >= rule.limit!);
    };
    const over = groups.filter(g => g.members.some(isOver)).map(g => g.trade);
    const net = sum(over.map(t => t.pnl || 0));
    out.push({
      ruleId: rule.id, text: rule.text, kept: over.length === 0,
      detail: over.length ? `Porušeno ${over.length}× · ty obchody ${money(net)}` : 'Dodrženo',
      tradeIds: over.map(t => t.id),
    });
  }
  return out;
}
