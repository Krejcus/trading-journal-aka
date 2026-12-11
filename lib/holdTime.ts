import type { Trade } from '../types';
import { collapseCopies, isLossTrade, isWinTrade } from './edgeInsights';
import { tradeRMultiple } from '../utils/tradeRisk';

/**
 * Délka obchodu (holding time) — drží trader ztráty déle než výhry a ve
 * kterém časovém koši vydělává / ztrácí (inspirace: TraderSync, Tradervue).
 * Čistě zobrazovací analytika deníku: vstupem jsou jen obchody, nic nečte
 * brokera ani neřídí obchodování.
 *
 * - Nevzaté obchody (`executionStatus: 'Missed'`) se vynechají.
 * - Kopie téhož obchodu na víc účtech se sloučí přes `collapseCopies`.
 * - Obchody bez délky se vynechají. Délka 0 se bere jako „neznámá“
 *   (úložiště i backtest dávají 0 místo chybějící hodnoty).
 */

export interface HoldBucketDef { id: string; label: string; min: number; max: number }

/** Časové koše v minutách: [min, max). */
export const HOLD_BUCKETS: readonly HoldBucketDef[] = [
  { id: 'lt2', label: '<2 min', min: 0, max: 2 },
  { id: '2-5', label: '2–5', min: 2, max: 5 },
  { id: '5-15', label: '5–15', min: 5, max: 15 },
  { id: '15-30', label: '15–30', min: 15, max: 30 },
  { id: '30-60', label: '30–60', min: 30, max: 60 },
  { id: 'gt60', label: '>60 min', min: 60, max: Infinity },
];

/** Minimum obchodů v koši, aby se koš hodnotil jako nejlepší/nejhorší nebo dostal tip. */
export const MIN_BUCKET_TRADES = 5;
/** Minimum výher i ztrát pro srovnání délky držení. */
export const MIN_SIDE_TRADES = 3;
/** Minimum obchodů celkem pro tipy. */
export const MIN_TIP_TRADES = 20;

export interface HoldSide { trades: number; avgMin: number | null; medianMin: number | null }

export interface HoldBucket extends HoldBucketDef {
  trades: number;
  wins: number;
  losses: number;
  net: number;
  avgPnl: number | null;
  /** Ø R tam, kde je známé riziko; null když R chybí. */
  avgR: number | null;
  /** Win rate bez BE, 0–100; null bez rozhodnutých obchodů. */
  winRate: number | null;
}

export interface HoldTip { tone: 'warn' | 'good'; text: string }

export interface HoldTimeSummary {
  /** Vzaté obchody se známou délkou (po sloučení kopií). */
  sample: number;
  /** Vzaté obchody bez délky (vynechané). */
  skipped: number;
  wins: HoldSide;
  losses: HoldSide;
  /** Medián délky ztrát / medián délky výher; null bez dost dat. */
  lossToWinRatio: number | null;
  /** Hlavní věta, null bez dost dat. */
  verdict: string | null;
  buckets: HoldBucket[];
  /** Jednotka pro hodnocení košů: R, pokud ho má aspoň 80 % obchodů. */
  unit: 'R' | 'USD';
  best: HoldBucket | null;
  worst: HoldBucket | null;
  tips: HoldTip[];
}

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: readonly number[]) => (xs.length ? sum(xs) / xs.length : null);
function median(xs: readonly number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const holdMinutes = (t: Trade): number | null => {
  const v = Number(t.durationMinutes);
  return Number.isFinite(v) && v > 0 ? v : null;
};

const fmtMoneyPlain = (n: number) => `${n >= 0 ? '+' : '−'}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
const fmtX = (v: number) => v.toFixed(1).replace('.', ',');

/** Délka v minutách pro UI: „40 s“, „12 min“, „1 h 05 min“. */
export function fmtHoldMinutes(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '–';
  if (v < 1) return `${Math.max(1, Math.round(v * 60))} s`;
  if (v < 10) return `${(Math.round(v * 10) / 10).toString().replace('.', ',')} min`;
  if (v < 60) return `${Math.round(v)} min`;
  const total = Math.round(v);
  return `${Math.floor(total / 60)} h ${String(total % 60).padStart(2, '0')} min`;
}

function side(list: readonly number[]): HoldSide {
  return { trades: list.length, avgMin: mean(list), medianMin: median(list) };
}

export function holdTimeAnalysis(trades: readonly Trade[]): HoldTimeSummary {
  const all = collapseCopies(trades);
  const timed = all.map(t => ({ t, min: holdMinutes(t) })).filter((x): x is { t: Trade; min: number } => x.min !== null);

  const wins = side(timed.filter(x => isWinTrade(x.t)).map(x => x.min));
  const losses = side(timed.filter(x => isLossTrade(x.t)).map(x => x.min));
  const enough = wins.trades >= MIN_SIDE_TRADES && losses.trades >= MIN_SIDE_TRADES && wins.medianMin! > 0;
  const ratio = enough ? losses.medianMin! / wins.medianMin! : null;
  let verdict: string | null = null;
  if (ratio !== null) {
    if (ratio >= 1.2) verdict = `Ztráty držíš ${fmtX(ratio)}× déle než výhry`;
    else if (ratio <= 1 / 1.2) verdict = `Výhry držíš ${fmtX(1 / ratio)}× déle než ztráty`;
    else verdict = 'Výhry i ztráty držíš zhruba stejně dlouho';
  }

  const rCount = timed.filter(x => tradeRMultiple(x.t) !== null).length;
  const unit: 'R' | 'USD' = timed.length && rCount / timed.length >= 0.8 ? 'R' : 'USD';

  const buckets: HoldBucket[] = HOLD_BUCKETS.map(def => {
    const list = timed.filter(x => x.min >= def.min && x.min < def.max).map(x => x.t);
    const w = list.filter(isWinTrade).length;
    const l = list.filter(isLossTrade).length;
    const rs = list.map(t => tradeRMultiple(t)).filter((v): v is number => v !== null);
    const net = sum(list.map(t => t.pnl || 0));
    return {
      ...def, trades: list.length, wins: w, losses: l, net,
      avgPnl: list.length ? net / list.length : null,
      avgR: mean(rs),
      winRate: w + l ? (w / (w + l)) * 100 : null,
    };
  });

  const metric = (b: HoldBucket) => (unit === 'R' ? b.avgR : b.avgPnl);
  const ranked = buckets
    .filter(b => b.trades >= MIN_BUCKET_TRADES && metric(b) !== null)
    .sort((a, b) => metric(b)! - metric(a)!);
  const best = ranked.length >= 2 && metric(ranked[0])! > 0 ? ranked[0] : null;
  const worstCand = ranked.length >= 2 ? ranked[ranked.length - 1] : null;
  const worst = worstCand && metric(worstCand)! < 0 ? worstCand : null;

  const tips: HoldTip[] = [];
  if (timed.length >= MIN_TIP_TRADES) {
    const short = buckets[0];
    if (short.trades >= MIN_BUCKET_TRADES && short.net < 0) {
      tips.push({ tone: 'warn', text: `Obchody kratší než 2 min ti berou ${fmtMoneyPlain(short.net)} (${short.trades} obch.) – většinou panické výstupy?` });
    }
    const long = buckets.filter(b => b.min >= 30);
    const longTrades = sum(long.map(b => b.trades));
    const longNet = sum(long.map(b => b.net));
    if (longTrades >= MIN_BUCKET_TRADES && longNet < 0) {
      tips.push({ tone: 'warn', text: `Obchody delší než 30 min ti berou ${fmtMoneyPlain(longNet)} (${longTrades} obch.) – zvaž časový stop.` });
    }
    if (tips.length < 2 && ratio !== null && ratio >= 1.5) {
      tips.push({ tone: 'warn', text: 'Ztráty necháváš běžet déle než výhry – čekáš, až se otočí? Drž se stopu.' });
    }
    if (tips.length < 2 && best && best.net > 0) {
      tips.push({ tone: 'good', text: `Nejvíc ti sedí obchody ${best.label}${best.max === Infinity || best.min === 0 ? '' : '\u00a0min'} – tam máš edge.` });
    }
  }

  return {
    sample: timed.length, skipped: all.length - timed.length,
    wins, losses, lossToWinRatio: ratio, verdict,
    buckets, unit, best, worst, tips: tips.slice(0, 2),
  };
}
