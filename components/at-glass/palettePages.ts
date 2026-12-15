import type { DashboardMode, UserRole } from '../../types';
import { canAccess } from '../../utils/featureGating';

const PAGES = [
  ['dashboard', 'Dashboard'], ['history', 'Historie'], ['journal', 'Deník'], ['live', 'LIVE'], ['accounts', 'Účty'],
  ['lab', 'Lab'], ['ai', 'AI Coach'], ['business', 'Byznys'], ['network', 'Síť'], ['settings', 'Nastavení'],
] as const;
/** Stejně jako v bočním menu: k backtestu tyhle stránky nepatří. */
const NOT_IN_BACKTEST = ['live', 'business', 'network'];

/** Stránky pro rychlé hledání: jen ty, které role smí otevřít (stejné pravidlo jako menu) a které patří k režimu. */
export function palettePages(role: UserRole | undefined, mode: DashboardMode) {
  const backtest = mode === 'backtesting';
  return PAGES
    .filter(([id]) => canAccess(id, role) && !(backtest && NOT_IN_BACKTEST.includes(id)))
    .map(([value, label]) => ({ value, label: backtest && value === 'accounts' ? 'Session' : label }));
}
