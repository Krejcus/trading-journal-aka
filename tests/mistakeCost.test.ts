import { describe, expect, it } from 'vitest';
import type { Trade } from '../types';
import { OFF_PLAN_TAG, mistakeCost, tradeMistakeTags } from '../lib/mistakeCost';

let seq = 0;
const trade = (h: number, m: number, pnl: number, extra: Partial<Trade> = {}): Trade => {
  const at = new Date(2026, 11, 1, h, m).getTime();
  return {
    id: `t${++seq}`, accountId: 'a', signal: 'Setup A', pnl, runUp: 0, drawdown: 0, date: '2026-12-01', direction: 'Long', timestamp: at, entryTime: at,
    duration: '5m', durationMinutes: 5, positionSize: 1, riskAmount: 100, instrument: 'MNQ', ...extra,
  } as Trade;
};

describe('tradeMistakeTags', () => {
  it('slučuje mistakes a invalidReasons bez duplicit', () => {
    expect(tradeMistakeTags(trade(9, 0, 0, { mistakes: ['FOMO vstup', ' Posunutý SL '], invalidReasons: ['Posunutý SL'] }))).toEqual(['FOMO vstup', 'Posunutý SL']);
  });
  it('obchod mimo plán bez udané chyby dostane štítek Mimo plán', () => {
    expect(tradeMistakeTags(trade(9, 0, 0, { executionStatus: 'Invalid' }))).toEqual([OFF_PLAN_TAG]);
    expect(tradeMistakeTags(trade(9, 0, 0, { planAdherence: 'No' }))).toEqual([OFF_PLAN_TAG]);
    expect(tradeMistakeTags(trade(9, 0, 0, { planAdherence: 'No', mistakes: ['Velká pozice'] }))).toEqual(['Velká pozice']);
    // Sdílená definice isOffPlan: částečně dodržený plán i isValid === false = mimo plán.
    expect(tradeMistakeTags(trade(9, 0, 0, { planAdherence: 'Partial' }))).toEqual([OFF_PLAN_TAG]);
    expect(tradeMistakeTags(trade(9, 0, 0, { isValid: false }))).toEqual([OFF_PLAN_TAG]);
    expect(tradeMistakeTags(trade(9, 0, 0, { planAdherence: 'Yes', executionStatus: 'Invalid' }))).toEqual([]);
  });
});

describe('mistakeCost', () => {
  it('spočítá cenu chyb, řadí od nejdražší a obchod s více chybami počítá v souhrnu jednou', () => {
    const s = mistakeCost([
      trade(9, 0, 300),
      trade(9, 10, 200),
      trade(9, 20, -400, { mistakes: ['Posunutý SL', 'Velká pozice'] }),
      trade(9, 30, -100, { mistakes: ['Velká pozice'] }),
      trade(9, 40, 50, { executionStatus: 'Invalid' }),
    ]);
    expect(s.totalTrades).toBe(5);
    expect(s.actualNet).toBe(50);
    expect(s.mistakeTrades).toBe(3);
    expect(s.mistakeNet).toBe(-450);
    expect(s.cleanNet).toBe(500);
    expect(s.cleanWinRate).toBe(100);
    expect(s.mistakeWinRate).toBeCloseTo(100 / 3);
    expect(s.mistakes.map(r => r.tag)).toEqual(['Velká pozice', 'Posunutý SL', OFF_PLAN_TAG]);
    const big = s.mistakes[0];
    expect(big.trades).toBe(2);
    expect(big.net).toBe(-500);
    expect(big.avgR).toBe(-2.5);
    expect(big.winRate).toBe(0);
  });

  it('vynechá nevzaté obchody a sloučí kopie na víc účtech', () => {
    const s = mistakeCost([
      trade(10, 0, -200, { accountId: 'a', mistakes: ['Pozdní vstup'], emotions: ['FOMO'] }),
      trade(10, 0, -200, { accountId: 'b', mistakes: ['Pozdní vstup'], emotions: ['FOMO'] }),
      trade(11, 0, -999, { executionStatus: 'Missed', mistakes: ['Pozdní vstup'] }),
    ]);
    expect(s.totalTrades).toBe(1);
    expect(s.mistakes).toHaveLength(1);
    expect(s.mistakes[0]).toMatchObject({ tag: 'Pozdní vstup', trades: 1, net: -400 });
    expect(s.emotions[0]).toMatchObject({ tag: 'FOMO', trades: 1, net: -400 });
  });

  it('emoce řadí od nejdražší a počítá win rate', () => {
    const s = mistakeCost([
      trade(9, 0, 200, { emotions: ['Klid'] }),
      trade(9, 10, -100, { emotions: ['Klid'] }),
      trade(9, 20, -300, { emotions: ['FOMO'] }),
      trade(9, 30, 100),
    ]);
    expect(s.emotions.map(r => r.tag)).toEqual(['FOMO', 'Klid']);
    expect(s.emotions[1].winRate).toBe(50);
    expect(s.emotionTrades).toBe(3);
    expect(s.overallWinRate).toBe(50);
  });

  it('bez tagů vrací prázdné řádky', () => {
    const s = mistakeCost([trade(9, 0, 100), trade(9, 5, -50)]);
    expect(s.mistakeTrades).toBe(0);
    expect(s.mistakes).toEqual([]);
    expect(s.emotions).toEqual([]);
    expect(s.cleanNet).toBe(50);
  });
});
