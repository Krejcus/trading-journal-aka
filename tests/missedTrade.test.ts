import { describe, expect, it } from 'vitest';
import { evaluateMissedTrade, missedTradeRecord, whatIfStats, type MissedTradeCandle } from '../lib/missedTrade';
import type { Trade } from '../types';

const T = 1_800_000_000; // unix s, minutové svíčky
const c = (i: number, low: number, high: number): MissedTradeCandle => ({ time: T + i * 60, open: (low + high) / 2, high, low, close: (low + high) / 2 });
const long = { direction: 'Long' as const, entry: 100, stop: 90, target: 125, entryTime: T + 60 };

describe('vyhodnocení nevzatého obchodu', () => {
  it('long do TP: R, čas, MFE/MAE', () => {
    const result = evaluateMissedTrade(long, [c(0, 101, 104), c(1, 99, 103), c(2, 95, 110), c(3, 105, 126), c(4, 80, 90)]);
    expect(result).toMatchObject({ kind: 'tp', filledAt: T + 60, exitAt: T + 180, exitPrice: 125, points: 25, r: 2.5, mfePoints: 25, maePoints: -5, ambiguous: false });
  });

  it('short do SL', () => {
    const short = { direction: 'Short' as const, entry: 100, stop: 110, target: 80, entryTime: T };
    const result = evaluateMissedTrade(short, [c(0, 98, 101), c(1, 95, 105), c(2, 100, 111)]);
    expect(result).toMatchObject({ kind: 'sl', exitPrice: 110, points: -10, r: -1, maePoints: -10, ambiguous: false });
  });

  it('SL i TP v jedné svíčce = SL a nejisté', () => {
    expect(evaluateMissedTrade(long, [c(1, 99, 101), c(2, 85, 130)])).toMatchObject({ kind: 'sl', ambiguous: true });
  });

  it('zásah ve svíčce vstupu je nejistý', () => {
    expect(evaluateMissedTrade(long, [c(1, 98, 126)])).toMatchObject({ kind: 'tp', ambiguous: true });
  });

  it('cena na vstup nedošla / ještě nic nezasaženo / špatně nakreslený box', () => {
    expect(evaluateMissedTrade(long, [c(1, 102, 110), c(2, 105, 120)])).toEqual({ kind: 'unfilled' });
    expect(evaluateMissedTrade(long, [c(1, 99, 101), c(2, 95, 115)])).toEqual({ kind: 'open', filledAt: T + 60, mfePoints: 15, maePoints: -5 });
    expect(evaluateMissedTrade({ ...long, stop: 105 }, [c(1, 99, 101)]).kind).toBe('invalid');
  });

  it('svíčky před začátkem boxu se nepočítají', () => {
    const result = evaluateMissedTrade({ ...long, entryTime: T + 120 }, [c(0, 80, 130), c(1, 80, 130), c(2, 99, 101), c(3, 100, 126)]);
    expect(result).toMatchObject({ kind: 'tp', filledAt: T + 120, exitAt: T + 180 });
  });
});

describe('záznam do deníku a co by kdyby', () => {
  it('nevzatý obchod: Missed, $ podle kontraktů, R podle SL, důvod', () => {
    const result = evaluateMissedTrade(long, [c(1, 99, 101), c(2, 100, 126)]);
    if (result.kind !== 'tp') throw new Error('čekám TP');
    const trade = missedTradeRecord({ id: 'x', accountId: 'a', instrument: 'MNQ', setup: long, result, quantity: 5, pointValue: 2, signal: 'ORB', reason: 'Neobchodní den', notes: 'n', screenshot: 'u' });
    expect(trade).toMatchObject({ executionStatus: 'Missed', pnl: 250, riskAmount: 100, exitReason: 'tp', missedReason: 'Neobchodní den', direction: 'Long', entryPrice: 100, stopLoss: 90, takeProfit: 125, positionSize: 5, screenshots: ['u'] });
    expect(trade.pnl / trade.riskAmount!).toBe(2.5);
  });

  it('skutečné a nevzaté zvlášť, součet a důvody od nejdražšího', () => {
    const rows = [
      { pnl: 100, riskAmount: 50 }, { pnl: -50, riskAmount: 50 },
      { pnl: 300, riskAmount: 100, executionStatus: 'Missed', missedReason: 'Neobchodní den' },
      { pnl: -100, riskAmount: 100, executionStatus: 'Missed', missedReason: 'Váhal jsem' },
      { pnl: 200, riskAmount: 100, executionStatus: 'Missed' },
    ] as Array<Pick<Trade, 'pnl' | 'riskAmount' | 'executionStatus' | 'missedReason'>>;
    const stats = whatIfStats(rows);
    expect(stats.real).toEqual({ count: 2, pnl: 50, winRate: 0.5, avgR: 0.5 });
    expect(stats.missed.pnl).toBe(400);
    expect(stats.total).toBe(450);
    expect(stats.byReason.map(row => row.reason)).toEqual(['Neobchodní den', 'Bez důvodu', 'Váhal jsem']);
  });
});
