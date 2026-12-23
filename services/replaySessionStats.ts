import type { BacktestClosedTrade } from './backtestTypes';

export interface ReplaySessionStats {
  count: number;
  net: number;
  winRate: number | null;
  /** R jen z obchodů se známým rizikem; `null` = žádný takový není. */
  totalR: number | null;
  averageR: number | null;
  /** Největší pokles v R od předchozího maxima (0 nebo záporný). */
  maxDrawdownR: number | null;
  /** Průběžný součet R (bez rizika v dolarech), začíná nulou. */
  curve: number[];
}

/** Souhrn uzavřených obchodů session pro pravý panel. Částečné výstupy jedné pozice se počítají jako jeden obchod. */
export const replaySessionStats = (closed: readonly BacktestClosedTrade[]): ReplaySessionStats => {
  const positions = new Map<string, { exit: number; pnl: number; risk: number }>();
  for (const trade of closed) {
    const key = trade.positionId ?? trade.id;
    const current = positions.get(key) ?? { exit: 0, pnl: 0, risk: 0 };
    positions.set(key, {
      exit: Math.max(current.exit, trade.exitTime),
      pnl: current.pnl + trade.pnl,
      // Riziko částečného výstupu je riziko jeho kontraktů, celek je tedy součet.
      risk: trade.riskAmount && trade.riskAmount > 0 && Number.isFinite(current.risk) ? current.risk + trade.riskAmount : NaN,
    });
  }
  const trades = [...positions.values()].sort((a, b) => a.exit - b.exit);
  const net = trades.reduce((sum, trade) => sum + trade.pnl, 0);
  const inR = trades.filter(trade => trade.risk > 0).map(trade => trade.pnl / trade.risk);
  const steps = inR.length ? inR : trades.map(trade => trade.pnl);
  const curve = steps.reduce<number[]>((all, step) => [...all, all[all.length - 1] + step], [0]);
  let peak = 0, drawdown = 0;
  for (const value of curve) { peak = Math.max(peak, value); drawdown = Math.min(drawdown, value - peak); }
  return {
    count: trades.length,
    net,
    winRate: trades.length ? trades.filter(trade => trade.pnl > 0).length / trades.length : null,
    totalR: inR.length ? inR.reduce((sum, value) => sum + value, 0) : null,
    averageR: inR.length ? inR.reduce((sum, value) => sum + value, 0) / inR.length : null,
    maxDrawdownR: inR.length ? drawdown : null,
    curve,
  };
};
