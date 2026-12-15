import { describe, expect, it } from 'vitest';
import type { Account, BusinessPayout, Trade } from '../types';
import { calculateAccountDrawdown } from '../services/propDrawdown';
import { allDashboardDrawdowns, selectDashboardDrawdowns } from '../lib/dashboardDrawdowns';

const account = (id: string, overrides: Partial<Account> = {}): Account => ({
  id, name: `Tradeify ${id}`, initialBalance: 50000, type: 'Funded', phase: 'Funded',
  status: 'Active', currency: 'USD', createdAt: 1, ...overrides,
});
const trade = (accountId: string, date: string, pnl: number): Trade => ({
  id: `${accountId}-${date}-${pnl}`, accountId, signal: '', pnl, runUp: 0, drawdown: 0, date,
  direction: 'Long', timestamp: new Date(`${date}T15:00:00Z`).getTime(), duration: '1m', durationMinutes: 1,
  executionStatus: 'Valid',
});

// Dřívější výpočet v App: pro vybrané účty znovu přes všechny obchody.
const previous = (accounts: Account[], trades: Trade[], payouts: BusinessPayout[], selected: string[]) => {
  const sel = new Set(selected);
  return accounts.filter(a => a.status === 'Active' && a.type !== 'Backtest' && (sel.size === 0 || sel.has(a.id)))
    .map(a => calculateAccountDrawdown(a, trades, payouts, [])).filter(s => s != null);
};

describe('dashboard prop drawdown (jen zobrazení)', () => {
  const accounts = [account('a'), account('b', { phase: 'Challenge' }), account('c', { status: 'Inactive' }), account('bt', { type: 'Backtest' })];
  const trades = [trade('a', '2026-07-01', 1500), trade('a', '2026-07-02', -800), trade('b', '2026-07-01', 2100), trade('c', '2026-07-01', 300)];

  it('výběr z jednou spočtených dává totéž co dřívější výpočet pro každý výběr účtů', () => {
    const all = allDashboardDrawdowns(accounts, trades, [], []);
    for (const selected of [[], ['a'], ['b'], ['a', 'b'], ['c'], ['bt'], ['x']]) {
      expect(selectDashboardDrawdowns(all, selected)).toEqual(previous(accounts, trades, [], selected));
    }
  });

  it('nový obchod, výplata nebo změna účtu dají nový výsledek (žádná stará hodnota)', () => {
    const before = allDashboardDrawdowns(accounts, trades, [], []);
    const moreTrades = [...trades, trade('a', '2026-07-03', -1900)];
    expect(allDashboardDrawdowns(accounts, moreTrades, [], [])).not.toEqual(before);
    const payout = { id: 'p1', accountId: 'a', amount: 1000, date: '2026-07-03', status: 'Received' } as BusinessPayout;
    expect(allDashboardDrawdowns(accounts, trades, [payout], [])).toEqual(accounts.filter(a => a.status === 'Active' && a.type !== 'Backtest').map(a => calculateAccountDrawdown(a, trades, [payout], [])).filter(s => s != null));
    const changed = accounts.map(a => (a.id === 'a' ? { ...a, initialBalance: 100000 } : a));
    expect(allDashboardDrawdowns(changed, trades, [], [])).not.toEqual(before);
  });
});
