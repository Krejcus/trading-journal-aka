import { describe, expect, it } from 'vitest';
import type { Trade } from '../types';
import { accountLabel, compareAccounts, isDivergent } from '../lib/accountCompare';

const T0 = Date.UTC(2026, 10, 2, 14, 30);
let n = 0;
const tr = (p: Partial<Trade> & { pnl: number }): Trade => ({
  id: `t${n++}`, accountId: 'A', instrument: 'MNQ', direction: 'Long', date: '2026-11-02', entryTime: T0,
  durationMinutes: 5, riskAmount: 100, executionStatus: 'Valid', ...p,
} as Trade);

describe('isDivergent', () => {
  it('pozná jiné znaménko a rozdíl nad 20 %', () => {
    expect(isDivergent([100, 95]).divergent).toBe(false);
    expect(isDivergent([100, 70])).toEqual({ divergent: true, gap: 30, signFlip: false });
    expect(isDivergent([10, -5]).signFlip).toBe(true);
    expect(isDivergent([0, 0]).divergent).toBe(false);
    expect(isDivergent([50]).divergent).toBe(false);
  });
});

describe('accountLabel', () => {
  it('název, jinak zkrácené id', () => {
    const names = new Map([['acc-1', 'LUCID 50K']]);
    expect(accountLabel('acc-1', names)).toBe('LUCID 50K');
    expect(accountLabel('0123456789abcdef', names)).toBe('…abcdef');
    expect(accountLabel('', names)).toBe('Bez účtu');
  });
});

describe('compareAccounts', () => {
  it('statistiky po účtech, podíl kopií a rozdíly kopií', () => {
    const trades = [
      // obchod 1: kopie na A i B, B menší (rozdíl > 20 %)
      tr({ pnl: 200, accountId: 'A' }),
      tr({ pnl: 100, accountId: 'B', riskAmount: 50 }),
      // obchod 2: kopie A/B, téměř stejná (slippage)
      tr({ pnl: -100, accountId: 'A', entryTime: T0 + 3_600_000 }),
      tr({ pnl: -95, accountId: 'B', entryTime: T0 + 3_600_000, riskAmount: 100 }),
      // obchod 3: jen na A, další den
      tr({ pnl: -150, accountId: 'A', date: '2026-11-03', entryTime: T0 + 86_400_000 }),
      // nevzatý obchod se nepočítá
      tr({ pnl: 999, accountId: 'B', executionStatus: 'Missed', entryTime: T0 + 7_200_000 }),
    ];
    const s = compareAccounts(trades, [{ id: 'A', name: 'Hlavní' }]);
    expect(s.rows.map(r => r.accountId)).toEqual(['A', 'B']);
    const [a, b] = s.rows;
    expect(a).toMatchObject({ label: 'Hlavní', trades: 3, net: -50, copies: 2 });
    expect(a.winRate).toBeCloseTo(100 / 3);
    expect(a.maxDrawdown).toBe(-250);
    expect(a.worstDay).toEqual({ day: '2026-11-03', net: -150 });
    expect(a.copyPct).toBeCloseTo(200 / 3);
    expect(b).toMatchObject({ label: 'B', trades: 2, net: 5, copies: 2, copyPct: 100, maxDrawdown: -95 });
    expect(b.avgR).toBeCloseTo((2 - 0.95) / 2);
    expect(s.copyGroups).toBe(2);
    expect(s.divergent).toBe(1);
    expect(s.largest).toMatchObject({ gap: 100, signFlip: false, day: '2026-11-02', instrument: 'MNQ' });
    expect(s.largest?.members.map(m => m.label)).toEqual(['Hlavní', 'B']);
  });

  it('jiné znaménko je rozdíl i při malé částce; dva obchody téhož účtu nejsou kopie', () => {
    const trades = [
      tr({ pnl: 10, accountId: 'A' }), tr({ pnl: -4, accountId: 'B' }),
      tr({ pnl: 50, accountId: 'A', entryTime: T0 + 600_000 }), tr({ pnl: 60, accountId: 'A', entryTime: T0 + 600_000 }),
    ];
    const s = compareAccounts(trades);
    expect(s.copyGroups).toBe(1);
    expect(s.divergent).toBe(1);
    expect(s.largest?.signFlip).toBe(true);
    expect(s.rows.find(r => r.accountId === 'A')).toMatchObject({ trades: 3, copies: 1 });
  });

  it('jeden účet: jeden řádek, žádné kopie', () => {
    const s = compareAccounts([tr({ pnl: 10 }), tr({ pnl: -5, entryTime: T0 + 60_000 })]);
    expect(s.rows).toHaveLength(1);
    expect(s.copyGroups).toBe(0);
    expect(s.largest).toBeNull();
  });
});
