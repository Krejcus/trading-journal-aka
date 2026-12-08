/**
 * Ukazatel týdenního rozpočtu dotazů RMS u Rithmicu (5. 12. 2026) — JEN ZOBRAZENÍ (INV-UI-01): nic neautorizuje,
 * o čtení limitů, přihlášení i zapnutí kopírky rozhoduje služba. Starší služba ho neposílá → null (ukazatel se skryje).
 */
export interface RithmicRmsBudget {
  level: 'ok' | 'warn' | 'low' | 'exhausted' | 'unreadable';
  count: number | null;
  cap: number;
  resetAt: number;
  week: { login: number; limits: number; accounts: number } | null;
  lastWeek: number | null;
  otherAccountsStopAt: number | null;
}

const LEVELS = new Set(['ok', 'warn', 'low', 'exhausted', 'unreadable']);
const count = (value: unknown): number | null => (Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : null);

export function parseRithmicRmsBudget(value: unknown): RithmicRmsBudget | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.level !== 'string' || !LEVELS.has(raw.level)) return null;
  const cap = count(raw.cap);
  const resetAt = typeof raw.resetAt === 'number' && Number.isFinite(raw.resetAt) ? raw.resetAt : null;
  if (!cap || resetAt === null) return null;
  const week = typeof raw.week === 'object' && raw.week !== null ? raw.week as Record<string, unknown> : null;
  const parts = week ? [count(week.login), count(week.limits), count(week.accounts)] : null;
  return {
    level: raw.level as RithmicRmsBudget['level'],
    count: count(raw.count),
    cap,
    resetAt,
    week: parts && parts.every((item) => item !== null) ? { login: parts[0]!, limits: parts[1]!, accounts: parts[2]! } : null,
    lastWeek: count(raw.lastWeek),
    otherAccountsStopAt: count(raw.otherAccountsStopAt),
  };
}

/** Text a tón ukazatele. Časy v místním čase zařízení. */
export function rithmicRmsBudgetLabel(budget: RithmicRmsBudget, now: number, locale = 'cs-CZ'): { text: string; detail: string; tone: 'ok' | 'warn' | 'red' } {
  const reset = new Date(budget.resetAt).toLocaleString(locale, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const days = Math.max(0, Math.ceil((budget.resetAt - now) / 86_400_000));
  const parts = budget.week ? `Tento týden: přihlášení ${budget.week.login}, čtení limitů ${budget.week.limits}, načtení účtů ${budget.week.accounts}.` : '';
  const last = budget.lastWeek !== null ? ` Minulý týden ${budget.lastWeek}.` : '';
  const why = 'Každé přihlášení a čtení limitů účtu stojí dotaz z tvrdého limitu Rithmicu; služba si drží týdenní strop hluboko pod ním.';
  if (budget.level === 'unreadable' || budget.count === null) {
    return { text: 'Dotazy RMS: záznam nejde přečíst', detail: `Služba limity nečte, dokud se záznam rozpočtu neopraví. ${why}`, tone: 'red' };
  }
  const text = `Dotazy RMS ${budget.count}/${budget.cap}`;
  const stop = budget.otherAccountsStopAt !== null ? ` Od ${budget.otherAccountsStopAt} se limity ostatních účtů (followerů) už nečtou.` : '';
  const tail = `Nový týden ${reset}${days > 0 ? ` (za ${days} d)` : ''}. ${parts}${last}${stop} ${why}`.trim();
  if (budget.level === 'exhausted') return { text, detail: `Týdenní strop je vyčerpaný: limity účtů se nečtou, účet bez čerstvých limitů nové vstupy odmítne a kopírku s ním nejde zapnout. ${tail}`, tone: 'red' };
  if (budget.level === 'low') return { text, detail: `Rozpočet dochází — vyhni se restartům služby a opakovanému „Načíst účty“. ${tail}`, tone: 'red' };
  if (budget.level === 'warn') return { text, detail: `Víc než polovina rozpočtu. ${tail}`, tone: 'warn' };
  return { text, detail: tail, tone: 'ok' };
}
