import type { Account, DashboardMode } from '../types';

// Jediná definice hranice mezi live a backtest světem. Když přibude další
// backtest-like typ účtu (např. 'Replay'), upraví se jen tady.
export const isBacktestAccount = (a?: { type?: string } | null): boolean => a?.type === 'Backtest';

/** Účty, které patří do daného režimu dashboardu. Používá je dashboard, Filtry i rychlé hledání. */
export function accountsForDashboardMode(accounts: Account[], archived: Account[], mode: DashboardMode): Account[] {
  const withArchived = (list: Account[]) => {
    const seen = new Set(list.map(a => a.id));
    return [...list, ...archived.filter(a => !seen.has(a.id))].filter(a => !isBacktestAccount(a));
  };
  switch (mode) {
    // "Vše": i archivované (spálené) účty, aby se jejich obchody počítaly. Backtest nikdy.
    case 'combined': return withArchived(accounts);
    case 'funded': return accounts.filter(a => a.status === 'Active' && ((a.type === 'Funded' && a.phase === 'Funded') || a.type === 'Live'));
    case 'challenge': return accounts.filter(a => a.status === 'Active' && a.type === 'Funded' && a.phase === 'Challenge');
    case 'backtesting': return accounts.filter(a => a.status === 'Active' && isBacktestAccount(a));
    // Archiv: deaktivované účty z hlavního pole a k nim lazy načtené isArchived slupky.
    case 'archive': return withArchived(accounts.filter(a => a.status === 'Inactive'));
    default: return accounts;
  }
}
