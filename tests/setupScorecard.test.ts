import { describe, expect, it } from 'vitest';
import type { Trade } from '../types';
import { decideVerdict, meanTStat, sampleLevel, setupScorecard, setupTrend } from '../lib/setupScorecard';

let seq = 0;
const trade = (i: number, pnl: number, extra: Partial<Trade> = {}): Trade => {
  const at = new Date(2026, 10, 1, 9, 0).getTime() + i * 3_600_000;
  return {
    id: `t${++seq}`, accountId: 'a', signal: 'A', pnl, runUp: 0, drawdown: 0, date: '2026-11-01', direction: 'Long', timestamp: at, entryTime: at,
    duration: '5m', durationMinutes: 5, positionSize: 1, riskAmount: 100, instrument: 'MNQ', ...extra,
  } as Trade;
};
/** n obchodů střídavě win/loss s danými hodnotami. */
const series = (n: number, win: number, loss: number, extra: Partial<Trade> = {}, start = 0) =>
  Array.from({ length: n }, (_, i) => trade(start + i, i % 2 ? loss : win, extra));

describe('sampleLevel / meanTStat', () => {
  it('prahy vzorku', () => {
    expect(sampleLevel(9)).toBe('low');
    expect(sampleLevel(10)).toBe('ok');
    expect(sampleLevel(29)).toBe('ok');
    expect(sampleLevel(30)).toBe('solid');
  });
  it('t-statistika', () => {
    expect(meanTStat([5])).toBeNull();
    expect(meanTStat([1, 1, 1])).toBe(Infinity);
    expect(meanTStat([1, -1])).toBe(0);
    expect(meanTStat([2, 4])).toBeCloseTo(3, 5);
  });
});

describe('setupTrend', () => {
  it('bez dost dřívějších obchodů není trend', () => {
    expect(setupTrend(series(25, 100, -50))).toBeNull();
  });
  it('posledních 20 horších než dřív = down (v R)', () => {
    const list = [...series(15, 200, -50), ...series(20, 50, -100, {}, 15)];
    const t = setupTrend(list)!;
    expect(t.unit).toBe('R');
    expect(t.direction).toBe('down');
    expect(t.earlierTrades).toBe(15);
    expect(t.recentTrades).toBe(20);
  });
  it('bez rizika měří v $ a malý rozdíl je flat', () => {
    const list = series(40, 100, -60, { riskAmount: undefined });
    const t = setupTrend(list)!;
    expect(t.unit).toBe('USD');
    expect(t.direction).toBe('flat');
  });
});

describe('decideVerdict', () => {
  it('Vyřadit jen s dost obchody a zřetelnou ztrátou', () => {
    expect(decideVerdict({ trades: 30, expectancy: -50, tStat: -2, profitFactor: 0.5, trend: null }).verdict).toBe('drop');
    expect(decideVerdict({ trades: 29, expectancy: -50, tStat: -3, profitFactor: 0.5, trend: null }).verdict).toBe('watch');
    expect(decideVerdict({ trades: 40, expectancy: -5, tStat: -0.4, profitFactor: 0.9, trend: null }).verdict).toBe('watch');
  });
  it('Přidat velikost jen s dost obchody, zřetelným ziskem, PF a bez zhoršení', () => {
    const base = { trades: 40, expectancy: 80, tStat: 2, profitFactor: 1.8, trend: null };
    expect(decideVerdict(base).verdict).toBe('scale');
    expect(decideVerdict({ ...base, profitFactor: 1.2 }).verdict).toBe('keep');
    expect(decideVerdict({ ...base, tStat: 0.8 }).verdict).toBe('keep');
    const down = { direction: 'down' as const, unit: 'R' as const, recent: 0.1, earlier: 0.8, recentTrades: 20, earlierTrades: 20 };
    expect(decideVerdict({ ...base, trend: down }).verdict).toBe('keep');
    expect(decideVerdict({ ...base, trades: 20, trend: down }).verdict).toBe('watch');
  });
  it('Malý vzorek je vždy Sledovat', () => {
    const r = decideVerdict({ trades: 5, expectancy: 300, tStat: 5, profitFactor: 9, trend: null });
    expect(r.verdict).toBe('watch');
    expect(r.reason).toContain('5 obchodů');
  });
  it('Držet: kladná expectancy a aspoň 10 obchodů', () => {
    expect(decideVerdict({ trades: 12, expectancy: 30, tStat: 0.5, profitFactor: 1.2, trend: null }).verdict).toBe('keep');
  });
});

describe('setupScorecard', () => {
  it('slučuje kopie, vynechává nevzaté, řadí podle expectancy', () => {
    const rows = setupScorecard([
      trade(0, 100, { signal: 'A' }),
      trade(0, 100, { signal: 'A', accountId: 'b' }),
      trade(1, -40, { signal: 'A' }),
      trade(2, 500, { signal: 'A', executionStatus: 'Missed' }),
      trade(3, 20, { signal: 'B' }),
      trade(4, 10, { signal: '  ' }),
    ]);
    expect(rows.map(r => r.setup)).toEqual(['A', 'B', 'Bez setupu']);
    const a = rows[0];
    expect(a.trades).toBe(2);
    expect(a.net).toBe(160);
    expect(a.expectancy).toBe(80);
    expect(a.winRate).toBe(50);
    expect(a.sample).toBe('low');
    expect(a.verdict).toBe('watch');
  });
  it('dlouhodobě ztrátový setup dostane Vyřadit, ziskový Přidat velikost', () => {
    const rows = setupScorecard([
      ...series(40, 200, -100, { signal: 'Dobrý' }),
      ...series(40, 60, -120, { signal: 'Špatný' }, 100),
    ]);
    expect(rows[0].setup).toBe('Dobrý');
    expect(rows[0].verdict).toBe('scale');
    expect(rows[0].avgR).toBeCloseTo(0.5, 5);
    expect(rows[1].verdict).toBe('drop');
    expect(rows[1].trend?.direction).toBe('flat');
  });
});
