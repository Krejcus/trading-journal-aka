import { describe, expect, it } from 'vitest';
import type { BacktestClosedTrade } from '../services/backtestTypes';
import { replaySessionStats } from '../services/replaySessionStats';

const trade = (id: string, exitTime: number, pnl: number, riskAmount?: number, positionId?: string) =>
  ({ id, exitTime, pnl, riskAmount, positionId }) as BacktestClosedTrade;

describe('souhrn session v pravém panelu replaye', () => {
  it('prázdná session nic nepočítá', () => {
    expect(replaySessionStats([])).toEqual({ count: 0, net: 0, winRate: null, totalR: null, averageR: null, maxDrawdownR: null, curve: [0] });
  });

  it('řadí podle výstupu a drawdown měří od maxima', () => {
    const stats = replaySessionStats([trade('c', 3, -50, 50), trade('a', 1, 100, 50), trade('b', 2, -50, 50)]);
    expect(stats).toMatchObject({ count: 3, net: 0, totalR: 0, averageR: 0, maxDrawdownR: -2, curve: [0, 2, 1, 0] });
    expect(stats.winRate).toBeCloseTo(1 / 3);
  });

  it('částečné výstupy jedné pozice jsou jeden obchod', () => {
    const stats = replaySessionStats([trade('a', 1, 60, 20, 'p'), trade('b', 2, -20, 20, 'p')]);
    expect(stats).toMatchObject({ count: 1, net: 40, winRate: 1, totalR: 1 });
  });

  it('obchod bez rizika nevstupuje do R, ale do peněz ano', () => {
    expect(replaySessionStats([trade('a', 1, 30), trade('b', 2, 50, 50)])).toMatchObject({ count: 2, net: 80, totalR: 1, averageR: 1 });
    expect(replaySessionStats([trade('a', 1, 30)])).toMatchObject({ totalR: null, curve: [0, 30] });
  });
});
