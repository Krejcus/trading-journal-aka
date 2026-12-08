/**
 * Nevzatý obchod („co by kdyby“, 8. 12. 2026): position box z grafu, který Filip nevzal. Appka ho vyhodnotí ze
 * svíček grafu — co přišlo dřív, SL, nebo TP. Filip ho zakládá až po zásahu jedné z úrovní, takže obchod, kde
 * cena ještě na nic nedošla, se neuloží.
 *
 * Jen deník a statistiky: výsledek je smyšlený, nikdy se nepočítá do skutečného P&L, limitů ani rizika.
 */
import type { Trade } from '../types';

export interface MissedTradeCandle { time: number; open: number; high: number; low: number; close: number }

export interface MissedTradeSetup {
  direction: 'Long' | 'Short';
  entry: number;
  stop: number;
  target: number;
  /** Čas začátku boxu (unix s). */
  entryTime: number;
}

export type MissedTradeEvaluation =
  | { kind: 'invalid'; reason: string }
  /** Cena na vstup za boxem nedošla. */
  | { kind: 'unfilled' }
  /** Vstup proběhl, ale cena ještě nedošla na SL ani TP. */
  | { kind: 'open'; filledAt: number; mfePoints: number; maePoints: number }
  | {
    kind: 'tp' | 'sl';
    filledAt: number;
    exitAt: number;
    exitPrice: number;
    /** Body v náš prospěch (záporné = ztráta). */
    points: number;
    r: number;
    /** Nejvíc v plusu / v minusu před výstupem (body, MAE záporné). */
    mfePoints: number;
    maePoints: number;
    /** SL i TP mohly padnout v jedné svíčce (nebo ve svíčce vstupu) — počítá se opatrně. */
    ambiguous: boolean;
  };

export function evaluateMissedTrade(setup: MissedTradeSetup, candles: readonly MissedTradeCandle[]): MissedTradeEvaluation {
  const { direction, entry, stop, target, entryTime } = setup;
  if (![entry, stop, target, entryTime].every(Number.isFinite)) return { kind: 'invalid', reason: 'Box nemá platné ceny.' };
  const long = direction === 'Long';
  if (long ? !(stop < entry && entry < target) : !(target < entry && entry < stop)) {
    return { kind: 'invalid', reason: long ? 'U longu musí být SL pod vstupem a TP nad ním.' : 'U shortu musí být SL nad vstupem a TP pod ním.' };
  }
  const risk = Math.abs(entry - stop);
  const sorted = [...candles].filter(c => [c.time, c.high, c.low].every(Number.isFinite)).sort((a, b) => a.time - b.time);
  // Svíčka, ve které box začíná, se počítá (box se kreslí od ní) — poslední svíčka s časem ≤ začátku boxu.
  let start = -1;
  for (let index = 0; index < sorted.length && sorted[index].time <= entryTime; index += 1) start = index;
  if (start < 0) start = sorted.length && sorted[0].time > entryTime ? 0 : -1;
  if (start < 0) return { kind: 'unfilled' };
  const fill = sorted.findIndex((c, index) => index >= start && c.low <= entry && entry <= c.high);
  if (fill < 0) return { kind: 'unfilled' };

  const favour = (price: number) => (long ? price - entry : entry - price);
  let mfe = 0;
  let mae = 0;
  for (let index = fill; index < sorted.length; index += 1) {
    const c = sorted[index];
    const hitsStop = long ? c.low <= stop : c.high >= stop;
    const hitsTarget = long ? c.high >= target : c.low <= target;
    if (hitsStop || hitsTarget) {
      // Uvnitř svíčky nevíme pořadí: obě úrovně, nebo zásah už ve svíčce vstupu = nejistota. Obě → SL.
      const ambiguous = (hitsStop && hitsTarget) || index === fill;
      const kind = hitsStop ? 'sl' : 'tp';
      const exitPrice = kind === 'sl' ? stop : target;
      const points = favour(exitPrice);
      return {
        kind, filledAt: sorted[fill].time, exitAt: c.time, exitPrice, points, r: points / risk,
        mfePoints: kind === 'tp' ? points : Math.max(mfe, Math.max(0, favour(long ? c.high : c.low))),
        maePoints: kind === 'sl' ? -risk : Math.min(mae, Math.min(0, favour(long ? c.low : c.high))),
        ambiguous,
      };
    }
    mfe = Math.max(mfe, favour(long ? c.high : c.low));
    mae = Math.min(mae, favour(long ? c.low : c.high));
  }
  return { kind: 'open', filledAt: sorted[fill].time, mfePoints: mfe, maePoints: mae };
}

export const MISSED_TRADE_REASONS = ['Neobchodní den', 'Nevšiml jsem si', 'Nebyl jsem u grafu', 'Váhal jsem', 'Mimo můj čas'] as const;

export interface MissedTradeInput {
  id: string;
  accountId: string;
  instrument: string;
  setup: MissedTradeSetup;
  result: Extract<MissedTradeEvaluation, { kind: 'tp' | 'sl' }>;
  /** Kontrakty, které by Filip dal. */
  quantity: number;
  /** $ za bod jednoho kontraktu. */
  pointValue: number;
  signal: string;
  reason: string;
  notes: string;
  screenshot?: string;
}

const pragueDate = (ms: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);

/** Záznam do deníku: `executionStatus: 'Missed'`, výsledek hrubý (bez poplatků), R podle SL. */
export function missedTradeRecord(input: MissedTradeInput): Trade {
  const { setup, result, quantity, pointValue } = input;
  const usdPerPoint = quantity * pointValue;
  const entryMs = result.filledAt * 1000;
  const exitMs = result.exitAt * 1000 + 59_000;
  const durationMinutes = Math.max(1, Math.round((exitMs - entryMs) / 60_000));
  const risk = Math.abs(setup.entry - setup.stop);
  const pnl = Math.round(result.points * usdPerPoint * 100) / 100;
  return {
    id: input.id,
    accountId: input.accountId,
    instrument: input.instrument,
    signal: input.signal,
    pnl,
    riskAmount: Math.round(risk * usdPerPoint * 100) / 100,
    targetAmount: Math.round(Math.abs(setup.target - setup.entry) * usdPerPoint * 100) / 100,
    runUp: Math.round(result.mfePoints * usdPerPoint * 100) / 100,
    drawdown: Math.round(result.maePoints * usdPerPoint * 100) / 100,
    mfeR: result.mfePoints / risk,
    maeR: result.maePoints / risk,
    outcomeAmbiguous: result.ambiguous,
    date: pragueDate(exitMs),
    entryDate: pragueDate(entryMs),
    exitDate: pragueDate(exitMs),
    timestamp: exitMs,
    entryTime: entryMs,
    duration: `${durationMinutes} min`,
    durationMinutes,
    direction: setup.direction,
    outcome: result.kind === 'tp' ? 'Win' : 'Loss',
    entryPrice: setup.entry,
    exitPrice: result.exitPrice,
    stopLoss: setup.stop,
    takeProfit: setup.target,
    positionSize: quantity,
    executionStatus: 'Missed',
    isValid: true,
    exitReason: result.kind,
    missedReason: input.reason,
    notes: input.notes,
    ...(input.screenshot ? { screenshot: input.screenshot, screenshots: [input.screenshot] } : {}),
  } as Trade;
}

export interface WhatIfGroup { count: number; pnl: number; winRate: number; avgR: number | null }
export interface WhatIfStats { real: WhatIfGroup; missed: WhatIfGroup; total: number; byReason: Array<{ reason: string; pnl: number; count: number }> }

const group = (trades: ReadonlyArray<Pick<Trade, 'pnl' | 'riskAmount'>>): WhatIfGroup => {
  const withRisk = trades.filter(t => (t.riskAmount ?? 0) > 0);
  return {
    count: trades.length,
    pnl: trades.reduce((sum, t) => sum + (Number(t.pnl) || 0), 0),
    winRate: trades.length ? trades.filter(t => (t.pnl || 0) > 0).length / trades.length : 0,
    avgR: withRisk.length ? withRisk.reduce((sum, t) => sum + (t.pnl || 0) / t.riskAmount!, 0) / withRisk.length : null,
  };
};

/** „Co by kdyby“: skutečné obchody vedle nevzatých. Nevzaté se do skutečných nikdy nemíchají. */
export function whatIfStats(trades: ReadonlyArray<Pick<Trade, 'pnl' | 'riskAmount' | 'executionStatus' | 'missedReason'>>): WhatIfStats {
  const missed = trades.filter(t => t.executionStatus === 'Missed');
  const real = trades.filter(t => t.executionStatus !== 'Missed');
  const reasons = new Map<string, { pnl: number; count: number }>();
  for (const t of missed) {
    const key = t.missedReason?.trim() || 'Bez důvodu';
    const row = reasons.get(key) ?? { pnl: 0, count: 0 };
    row.pnl += Number(t.pnl) || 0;
    row.count += 1;
    reasons.set(key, row);
  }
  const realGroup = group(real);
  const missedGroup = group(missed);
  return {
    real: realGroup, missed: missedGroup, total: realGroup.pnl + missedGroup.pnl,
    byReason: [...reasons].map(([reason, row]) => ({ reason, ...row })).sort((a, b) => b.pnl - a.pnl),
  };
}
