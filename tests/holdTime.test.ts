import { describe, expect, it } from 'vitest';
import type { Trade } from '../types';
import { fmtHoldMinutes, holdTimeAnalysis } from '../lib/holdTime';

let seq = 0;
const trade = (pnl: number, durationMinutes: number | undefined, extra: Partial<Trade> = {}): Trade => {
  const n = ++seq;
  const at = new Date(2026, 11, 1, 8, 0).getTime() + n * 3 * 3600_000;
  return {
    id: `t${n}`, accountId: 'a', signal: 'Setup A', pnl, runUp: 0, drawdown: 0, date: '2026-12-01', direction: 'Long', timestamp: at, entryTime: at,
    duration: '', durationMinutes, positionSize: 1, riskAmount: 100, instrument: 'MNQ', ...extra,
  } as Trade;
};

describe('fmtHoldMinutes', () => {
  it('formátuje vteřiny, minuty a hodiny', () => {
    expect(fmtHoldMinutes(0.5)).toBe('30 s');
    expect(fmtHoldMinutes(3.25)).toBe('3,3 min');
    expect(fmtHoldMinutes(12.4)).toBe('12 min');
    expect(fmtHoldMinutes(65)).toBe('1 h 05 min');
    expect(fmtHoldMinutes(null)).toBe('–');
  });
});

describe('holdTimeAnalysis', () => {
  it('porovná délku výher a ztrát a řekne, co držíš déle', () => {
    const s = holdTimeAnalysis([
      trade(100, 4), trade(100, 5), trade(100, 6),
      trade(-100, 9), trade(-100, 10), trade(-100, 11),
    ]);
    expect(s.wins).toEqual({ trades: 3, avgMin: 5, medianMin: 5 });
    expect(s.losses.medianMin).toBe(10);
    expect(s.lossToWinRatio).toBe(2);
    expect(s.verdict).toBe('Ztráty držíš 2,0× déle než výhry');
  });

  it('bez dost výher nebo ztrát nedá verdikt', () => {
    const s = holdTimeAnalysis([trade(100, 4), trade(100, 5), trade(-100, 9)]);
    expect(s.verdict).toBeNull();
    expect(s.lossToWinRatio).toBeNull();
  });

  it('vynechá nevzaté obchody, obchody bez délky a sloučí kopie', () => {
    const at = new Date(2026, 11, 2, 10, 0).getTime();
    const copy = { timestamp: at + 7 * 60_000, entryTime: at, durationMinutes: 7 };
    const s = holdTimeAnalysis([
      trade(100, 3, { executionStatus: 'Missed' }),
      trade(50, undefined),
      trade(50, 0),
      trade(-80, 7, { ...copy, accountId: 'a' }),
      trade(-80, 7, { ...copy, accountId: 'b' }),
    ]);
    expect(s.sample).toBe(1);
    expect(s.skipped).toBe(2);
    const b = s.buckets.find(x => x.id === '5-15')!;
    expect(b.trades).toBe(1);
    expect(b.net).toBe(-160);
    expect(b.avgR).toBe(-0.8);
  });

  it('najde nejlepší a nejhorší koš a dá tipy jen při dostatečném vzorku', () => {
    const list: Trade[] = [];
    for (let i = 0; i < 6; i++) list.push(trade(-50, 1));          // <2 min: −300
    for (let i = 0; i < 8; i++) list.push(trade(150, 10));         // 5–15: +1200
    for (let i = 0; i < 6; i++) list.push(trade(i < 2 ? 100 : -100, 40)); // 30–60: −200
    const s = holdTimeAnalysis(list);
    expect(s.unit).toBe('R');
    expect(s.best?.id).toBe('5-15');
    expect(s.worst?.id).toBe('lt2');
    expect(s.tips).toHaveLength(2);
    expect(s.tips[0].text).toContain('kratší než 2\u00a0min');
    expect(s.tips[0].text).toContain('−$300');
    expect(s.tips[1].text).toContain('delší než 30\u00a0min');

    const small = holdTimeAnalysis(list.slice(0, 10));
    expect(small.tips).toEqual([]);
  });

  it('bez rizika hodnotí koše v dolarech', () => {
    const s = holdTimeAnalysis([
      ...Array.from({ length: 5 }, () => trade(40, 3, { riskAmount: undefined })),
      ...Array.from({ length: 5 }, () => trade(-40, 20, { riskAmount: undefined })),
    ]);
    expect(s.unit).toBe('USD');
    expect(s.best?.id).toBe('2-5');
    expect(s.worst?.id).toBe('15-30');
  });
});
