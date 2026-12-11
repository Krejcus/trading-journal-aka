import { describe, expect, it } from 'vitest';
import type { Trade } from '../types';
import { accountLabel, compareAccounts, tickValueUsd } from '../lib/accountCompare';

const T0 = Date.UTC(2026, 10, 2, 14, 30);
let n = 0;
const tr = (p: Partial<Trade> & { pnl: number }): Trade => ({
  id: `t${n++}`, accountId: 'A', instrument: 'MNQ', direction: 'Long', date: '2026-11-02', entryTime: T0,
  durationMinutes: 5, riskAmount: 100, executionStatus: 'Valid', ...p,
} as Trade);

describe('tickValueUsd', () => {
  it('hodnota ticku známých kontraktů, jinak null', () => {
    expect(tickValueUsd('MNQ')).toBe(0.5);
    expect(tickValueUsd('MESZ6')).toBe(1.25);
    expect(tickValueUsd('NQ')).toBe(5);
    expect(tickValueUsd('XYZ')).toBeNull();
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
  it('statistiky po účtech, podíl kopií a slippage na kontrakt', () => {
    const trades = [
      // obchod 1: kopie na A i B, B poloviční velikost, na kontrakt stejně
      tr({ pnl: 200, accountId: 'A', positionSize: 4 }),
      tr({ pnl: 100, accountId: 'B', riskAmount: 50, positionSize: 2 }),
      // obchod 2: kopie A/B, stejná velikost, B o 2,5 $ na kontrakt (5 ticků MNQ) lépe
      tr({ pnl: -100, accountId: 'A', entryTime: T0 + 3_600_000, positionSize: 2 }),
      tr({ pnl: -95, accountId: 'B', entryTime: T0 + 3_600_000, riskAmount: 100, positionSize: 2 }),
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
    expect(s.comparable).toBe(2);
    // obchod 1: 0 $ rozdíl; obchod 2: 2,5 $ = 5 ticků → Ø 1,25 $ / 2,5 ticku
    expect(s.avgSlipPerContract).toBeCloseTo(1.25);
    expect(s.avgSlipTicks).toBeCloseTo(2.5);
    expect(s.overAlert).toBe(1);
    expect(s.sizeMismatch).toBe(1);
    expect(s.worstAccount).toMatchObject({ accountId: 'A', label: 'Hlavní', copies: 2 });
    expect(s.worstAccount?.avgPerContract).toBeCloseTo(1.25);
    expect(s.largest).toMatchObject({ gapPerContract: 2.5, gapTicks: 5, day: '2026-11-02', instrument: 'MNQ' });
    expect(s.largest?.members.map(m => [m.label, m.perContract])).toEqual([['B', -47.5], ['Hlavní', -50]]);
  });

  it('poloviční velikost bez slippage není rozdíl; 1 tick není nad limitem', () => {
    const trades = [
      tr({ pnl: 100, accountId: 'A', positionSize: 4 }),
      tr({ pnl: 50, accountId: 'B', positionSize: 2 }),
      tr({ pnl: 40, accountId: 'A', positionSize: 2, entryTime: T0 + 600_000 }),
      tr({ pnl: 39, accountId: 'C', positionSize: 2, entryTime: T0 + 600_000 }),
    ];
    const s = compareAccounts(trades, [{ id: 'C', name: 'APEX' }]);
    expect(s.overAlert).toBe(0);
    expect(s.sizeMismatch).toBe(1);
    expect(s.avgSlipPerContract).toBeCloseTo(0.25);
    expect(s.avgSlipTicks).toBeCloseTo(0.5);
    expect(s.worstAccount).toMatchObject({ label: 'APEX', avgPerContract: 0.5, avgTicks: 1, copies: 1 });
  });

  it('chybějící velikost: dopočet přes copyMultiplier účtu, jinak se kopie vynechá', () => {
    const trades = [
      // B nemá velikost, ale má násobek 0,5 proti A (1) → 2 kontrakty
      tr({ pnl: 100, accountId: 'A', positionSize: 4 }),
      tr({ pnl: 49, accountId: 'B' }),
      // bez velikosti i násobku → vynechá se
      tr({ pnl: 10, accountId: 'A', entryTime: T0 + 600_000 }),
      tr({ pnl: 3, accountId: 'C', entryTime: T0 + 600_000 }),
    ];
    const s = compareAccounts(trades, [{ id: 'A', name: 'A', copyMultiplier: 1 }, { id: 'B', name: 'B', copyMultiplier: 0.5 }]);
    expect(s.copyGroups).toBe(2);
    expect(s.comparable).toBe(1);
    expect(s.largest?.members).toEqual([
      { accountId: 'A', label: 'A', size: 4, perContract: 25 },
      { accountId: 'B', label: 'B', size: 2, perContract: 24.5 },
    ]);
    expect(s.sizeMismatch).toBe(1);
  });

  it('neznámý kontrakt: $ na kontrakt ano, ticky ne', () => {
    const s = compareAccounts([
      tr({ pnl: 30, accountId: 'A', positionSize: 1, instrument: 'XYZ' }),
      tr({ pnl: 20, accountId: 'B', positionSize: 1, instrument: 'XYZ' }),
    ]);
    expect(s.avgSlipPerContract).toBe(10);
    expect(s.avgSlipTicks).toBeNull();
    expect(s.overAlert).toBe(0);
    expect(s.largest?.gapTicks).toBeNull();
  });

  it('dva obchody téhož účtu nejsou kopie', () => {
    const trades = [
      tr({ pnl: 10, accountId: 'A', positionSize: 1 }), tr({ pnl: -4, accountId: 'B', positionSize: 1 }),
      tr({ pnl: 50, accountId: 'A', entryTime: T0 + 600_000 }), tr({ pnl: 60, accountId: 'A', entryTime: T0 + 600_000 }),
    ];
    const s = compareAccounts(trades);
    expect(s.copyGroups).toBe(1);
    expect(s.overAlert).toBe(1);
    expect(s.largest?.gapTicks).toBe(28);
    expect(s.rows.find(r => r.accountId === 'A')).toMatchObject({ trades: 3, copies: 1 });
  });

  it('jeden účet: jeden řádek, žádné kopie', () => {
    const s = compareAccounts([tr({ pnl: 10 }), tr({ pnl: -5, entryTime: T0 + 60_000 })]);
    expect(s.rows).toHaveLength(1);
    expect(s.copyGroups).toBe(0);
    expect(s.largest).toBeNull();
    expect(s.avgSlipPerContract).toBeNull();
    expect(s.worstAccount).toBeNull();
  });
});
