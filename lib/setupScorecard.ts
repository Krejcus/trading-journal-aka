import type { Trade } from '../types';
import { collapseCopies, groupMetrics, type GroupMetrics } from './edgeInsights';
import { tradeRMultiple } from '../utils/tradeRisk';
import { nTrades } from './czPlural';

/**
 * Playbook — rozhodovací tabulka po setupech (inspirace: Edgewonk / TradeZella
 * playbooky). Setup = `signal` obchodu (stejně jako „Rozpad výkonu“), ale tady
 * nejde o rozpad, nýbrž o verdikt: přidat velikost / držet / sledovat / vyřadit.
 * Čistě zobrazovací analytika deníku: nic neobchoduje a nic nemění.
 * Nevzaté obchody se vynechají, kopie na více účtech se sloučí do jednoho rozhodnutí.
 */

export const SCORECARD_SAMPLE_OK = 10;
export const SCORECARD_SAMPLE_SOLID = 30;
export const SCORECARD_TREND_WINDOW = 20;
/** Nejméně dřívějších obchodů, aby trend „posledních 20 vs dřív“ něco znamenal. */
export const SCORECARD_TREND_MIN_EARLIER = 10;
/** Pro „Přidat velikost“ nestačí kladná expectancy, musí být i slušný profit factor. */
export const SCORECARD_SCALE_MIN_PF = 1.3;

export type SampleLevel = 'low' | 'ok' | 'solid';
export type TrendDirection = 'up' | 'down' | 'flat';
export type SetupVerdict = 'scale' | 'keep' | 'watch' | 'drop';

export interface SetupTrend {
  direction: TrendDirection;
  /** Měřítko srovnání: R když je riziko známé u obou oken, jinak $ na obchod. */
  unit: 'R' | 'USD';
  recent: number;
  earlier: number;
  recentTrades: number;
  earlierTrades: number;
}

export interface SetupScoreRow extends GroupMetrics {
  setup: string;
  /** Průměrný výsledek na obchod v $ (= net / počet). */
  expectancy: number;
  /** t-statistika průměru v $: kolik směrodatných chyb je expectancy od nuly. */
  tStat: number | null;
  sample: SampleLevel;
  trend: SetupTrend | null;
  verdict: SetupVerdict;
  /** Konkrétní zdůvodnění verdiktu (do `title`). */
  reason: string;
  tradeIds: Array<string | number>;
}

export const VERDICT_LABEL: Record<SetupVerdict, string> = {
  scale: 'Přidat velikost',
  keep: 'Držet',
  watch: 'Sledovat',
  drop: 'Vyřadit',
};

export const SAMPLE_LABEL: Record<SampleLevel, string> = { low: 'málo', ok: 'ok', solid: 'dost' };

export const SCORECARD_RULES =
  `Pravidla verdiktu (konzervativní): ` +
  `„Přidat velikost“ = aspoň ${SCORECARD_SAMPLE_SOLID} obchodů, expectancy kladná o víc než 1 směrodatnou chybu, PF ≥ ${String(SCORECARD_SCALE_MIN_PF).replace('.', ',')} a posledních ${SCORECARD_TREND_WINDOW} obchodů se nezhoršuje. ` +
  `„Vyřadit“ = aspoň ${SCORECARD_SAMPLE_SOLID} obchodů a expectancy záporná o víc než 1 směrodatnou chybu (zřetelně, ne náhodou). ` +
  `„Držet“ = aspoň ${SCORECARD_SAMPLE_OK} obchodů a kladná expectancy. ` +
  `Vše ostatní (málo obchodů, výsledek kolem nuly, zhoršující se trend) = „Sledovat“. ` +
  `Vzorek: pod ${SCORECARD_SAMPLE_OK} málo, ${SCORECARD_SAMPLE_OK}–${SCORECARD_SAMPLE_SOLID - 1} ok, od ${SCORECARD_SAMPLE_SOLID} dost.`;

const mean = (v: readonly number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);

export function sampleLevel(n: number): SampleLevel {
  return n >= SCORECARD_SAMPLE_SOLID ? 'solid' : n >= SCORECARD_SAMPLE_OK ? 'ok' : 'low';
}

/** t = průměr / (sd / √n); null pro méně než 2 obchody. Nulový rozptyl → ±Infinity / 0. */
export function meanTStat(values: readonly number[]): number | null {
  const n = values.length;
  if (n < 2) return null;
  const m = mean(values);
  const variance = values.reduce((a, v) => a + (v - m) ** 2, 0) / (n - 1);
  const se = Math.sqrt(variance / n);
  if (se === 0) return m === 0 ? 0 : m > 0 ? Infinity : -Infinity;
  return m / se;
}

/**
 * Posledních `window` obchodů setupu proti dřívějším (chronologicky). Bez
 * dostatku dřívějších obchodů null. Měří v R, pokud je riziko známé u všech
 * obchodů obou oken, jinak v $ na obchod. „Beze změny“ = rozdíl pod 0,15 R
 * (resp. pod 15 % průměrné absolutní velikosti výsledku).
 */
export function setupTrend(chronological: readonly Trade[], window = SCORECARD_TREND_WINDOW): SetupTrend | null {
  const earlierList = chronological.slice(0, Math.max(0, chronological.length - window));
  const recentList = chronological.slice(-window);
  if (earlierList.length < SCORECARD_TREND_MIN_EARLIER || !recentList.length) return null;
  const rs = chronological.map(t => tradeRMultiple(t));
  const useR = rs.every(v => v !== null);
  let recent: number, earlier: number, threshold: number;
  if (useR) {
    const r = rs as number[];
    earlier = mean(r.slice(0, earlierList.length));
    recent = mean(r.slice(earlierList.length));
    threshold = 0.15;
  } else {
    earlier = mean(earlierList.map(t => t.pnl || 0));
    recent = mean(recentList.map(t => t.pnl || 0));
    threshold = 0.15 * mean(chronological.map(t => Math.abs(t.pnl || 0)));
  }
  const diff = recent - earlier;
  const direction: TrendDirection = Math.abs(diff) < threshold || diff === 0 ? 'flat' : diff > 0 ? 'up' : 'down';
  return { direction, unit: useR ? 'R' : 'USD', recent, earlier, recentTrades: recentList.length, earlierTrades: earlierList.length };
}

const fmtUsd = (n: number) => `${n >= 0 ? '+' : '−'}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
const fmtT = (t: number | null) => (t === null ? '–' : !Number.isFinite(t) ? (t > 0 ? '+∞' : '−∞') : t.toFixed(1).replace('.', ','));

export function decideVerdict(input: {
  trades: number; expectancy: number; tStat: number | null; profitFactor: number | null; trend: SetupTrend | null;
}): { verdict: SetupVerdict; reason: string } {
  const { trades, expectancy, tStat, profitFactor, trend } = input;
  const t = tStat ?? 0;
  const pf = profitFactor ?? 0;
  const exp = `expectancy ${fmtUsd(expectancy)}/obchod, t ${fmtT(tStat)}`;
  if (trades >= SCORECARD_SAMPLE_SOLID && t < -1) {
    return { verdict: 'drop', reason: `${nTrades(trades)} a ${exp}: ztráta je zřetelná, ne náhoda. Zvaž vyřazení z playbooku.` };
  }
  if (trades >= SCORECARD_SAMPLE_SOLID && t > 1 && pf >= SCORECARD_SCALE_MIN_PF && trend?.direction !== 'down') {
    return { verdict: 'scale', reason: `${nTrades(trades)}, ${exp}, PF ${Number.isFinite(pf) ? pf.toFixed(2).replace('.', ',') : '∞'} a forma se nezhoršuje: setup si zaslouží větší pozici (postupně, v rámci risk limitů).` };
  }
  if (trades < SCORECARD_SAMPLE_OK) {
    return { verdict: 'watch', reason: `Jen ${nTrades(trades)}: na závěr je to málo, sbírej další.` };
  }
  if (expectancy > 0 && trend?.direction === 'down' && trades < SCORECARD_SAMPLE_SOLID) {
    return { verdict: 'watch', reason: `Kladná ${exp}, ale posledních ${trend.recentTrades} obchodů je slabších než dřív a vzorek je menší než ${SCORECARD_SAMPLE_SOLID}.` };
  }
  if (expectancy > 0) {
    const why = trades < SCORECARD_SAMPLE_SOLID ? `pro větší pozici chybí aspoň ${SCORECARD_SAMPLE_SOLID} obchodů`
      : t <= 1 ? 'zisk zatím není zřetelně nad nulou'
      : pf < SCORECARD_SCALE_MIN_PF ? `PF pod ${String(SCORECARD_SCALE_MIN_PF).replace('.', ',')}`
      : 'výsledek posledních obchodů se zhoršuje';
    return { verdict: 'keep', reason: `${nTrades(trades)}, ${exp}. Drž stávající velikost (${why}).` };
  }
  const why = trades < SCORECARD_SAMPLE_SOLID ? `na vyřazení je potřeba aspoň ${SCORECARD_SAMPLE_SOLID} obchodů` : 'ztráta zatím není zřetelná';
  return { verdict: 'watch', reason: `${nTrades(trades)}, ${exp}. Sleduj (${why}).` };
}

export function setupScorecard(trades: readonly Trade[]): SetupScoreRow[] {
  const groups = new Map<string, Trade[]>();
  for (const t of collapseCopies(trades)) {
    const key = (typeof t.signal === 'string' && t.signal.trim()) || 'Bez setupu';
    const list = groups.get(key);
    if (list) list.push(t); else groups.set(key, [t]);
  }
  const rows: SetupScoreRow[] = [...groups.entries()].map(([setup, list]) => {
    const m = groupMetrics(list);
    const tStat = meanTStat(list.map(t => t.pnl || 0));
    const trend = setupTrend(list);
    const { verdict, reason } = decideVerdict({ trades: m.trades, expectancy: m.avg, tStat, profitFactor: m.profitFactor, trend });
    return { ...m, setup, expectancy: m.avg, tStat, sample: sampleLevel(m.trades), trend, verdict, reason, tradeIds: list.map(t => t.id) };
  });
  return rows.sort((a, b) => b.expectancy - a.expectancy || b.trades - a.trades || a.setup.localeCompare(b.setup));
}
