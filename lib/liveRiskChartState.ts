// Stav pravidel dne a pozice pro vrstvu v LIVE grafu — JEN ZOBRAZENÍ (INV-UI-01/03). Vstupy pouští jen služba.
import type { RiskStatus } from '../services/rithmic/riskRules';

export interface RiskChartShade { kind: 'cooldown' | 'pause' | 'lock'; from: number; to: number }
export interface RiskChartZones { entry: number; stop: number | null; target: number | null; limit: { price: number; amount: number } | null }
export interface RiskChartState {
  shade: RiskChartShade | null;
  zones: RiskChartZones | null;
  /** Služba teď nový vstup nepustí a účet je bez pozice: tlačítka Buy/Sell zešednou (klepnutí dál řekne proč). */
  entryBlocked: boolean;
  /** O kolik jdou hodiny služby napřed proti hodinám zařízení (odpočet). */
  clockOffset: number;
}

const EMPTY: RiskChartState = { shade: null, zones: null, entryBlocked: false, clockOffset: 0 };
let current = EMPTY;
const listeners = new Set<() => void>();
export const getRiskChartState = () => current;
export function subscribeRiskChartState(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function publishRiskChartState(next: RiskChartState | null): void {
  const value = next ?? EMPTY;
  // Zpoždění zpráv kolísá o zlomky sekundy — kvůli tomu se vrstva nepřekresluje.
  const clockOffset = next && Math.abs(value.clockOffset - current.clockOffset) < 1_000 ? current.clockOffset : value.clockOffset;
  const merged = { ...value, clockOffset };
  if (JSON.stringify(merged) === JSON.stringify(current)) return;
  current = merged;
  [...listeners].forEach(listener => listener());
}

/** Co právě stojí vstupy na účtu: zámek dne > pauza > cooldown. Začátek pauzy a cooldownu se dopočítá z pravidel. */
export function riskShade(status: RiskStatus, account: string | null): RiskChartShade | null {
  const now = status.now;
  if (status.locked) return { kind: 'lock', from: status.locked.at, to: status.sessionEnd };
  const rules = status.rules;
  if (!rules.enabled) return null;
  if (status.pause && status.pause.until > now) {
    const minutes = rules.losingStreakAction.kind === 'pause' ? rules.losingStreakAction.minutes : 0;
    return { kind: 'pause', from: Math.min(now, status.pause.until - minutes * 60_000), to: status.pause.until };
  }
  const acc = status.accounts.find(item => item.account === account);
  if (!acc?.cooldownUntil || acc.cooldownUntil <= now) return null;
  const minutes = rules.cooldown.minutes * (rules.cooldown.doubleAfterSecondLoss && acc.streak >= 2 ? 2 : 1);
  return { kind: 'cooldown', from: Math.min(now, acc.cooldownUntil - minutes * 60_000), to: acc.cooldownUntil };
}

/** Text štítku; null = úsek už skončil. `now` = hodiny služby. */
export function riskShadeLabel(shade: RiskChartShade, now: number): string | null {
  const left = shade.to - now;
  if (left <= 0) return null;
  if (shade.kind === 'lock') return 'Den zamčený';
  if (shade.kind === 'pause') return `Pauza do ${new Intl.DateTimeFormat('cs-CZ', { timeZone: 'Europe/Prague', hour: '2-digit', minute: '2-digit' }).format(new Date(shade.to))}`;
  const s = Math.ceil(left / 1_000);
  return `Cooldown ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
