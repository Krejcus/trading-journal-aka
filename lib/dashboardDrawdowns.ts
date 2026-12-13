// Prop drawdown pro widget a equity křivku dashboardu (jen zobrazení). Drawdown jednoho účtu
// nezávisí na filtrech dashboardu, takže se spočítá jednou pro všechny aktivní živé účty
// a výběr účtů ve Filtrech z nich jen vybírá. Samotný výpočet (calculateAccountDrawdown)
// se nemění; kopírka ani rizikové brány tenhle modul nepoužívají.
import type { Account, BusinessPayout, Trade } from '../types';
import { calculateAccountDrawdown, type AccountDrawdownSummary } from '../services/propDrawdown';
import type { FinancialAdjustment } from '../services/tradingIncidents';

export function allDashboardDrawdowns(accounts: readonly Account[], trades: Trade[], payouts: BusinessPayout[], adjustments: FinancialAdjustment[]): AccountDrawdownSummary[] {
  return accounts
    .filter(account => account.status === 'Active' && account.type !== 'Backtest')
    .map(account => calculateAccountDrawdown(account, trades, payouts, adjustments))
    .filter((summary): summary is AccountDrawdownSummary => summary != null);
}

export function selectDashboardDrawdowns(all: readonly AccountDrawdownSummary[], selectedAccountIds: readonly string[]): AccountDrawdownSummary[] {
  const selected = new Set(selectedAccountIds);
  return all.filter(summary => selected.size === 0 || selected.has(summary.accountId));
}
