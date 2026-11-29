/**
 * Politika obnovy stálé obchodní služby pod launchd (fáze 2 v3.1, F — přepracováno po oponentuře 29. 11.).
 *
 * Dřív: 3 nepovedené STARTY v řadě = trvalá blokace a úspěšný start počítadlo vynuloval. To mělo dvě díry
 * (critic P2-1/P2-2, Codex 3. kolo P2):
 *   - pád za běhu (minuty po startu) se nepočítal → smyčka pád → restart → přihlášení až do vyčerpání rezervy;
 *   - výpadek sítě nebo plné okno přihlášení při startu (k Rithmicu se ani nepřipojí, nic nestojí) skončil po třech
 *     pokusech trvalou blokací, i když se síť za minutu vrátila.
 *
 * Teď se počítají jen DRAHÉ neúspěchy s časem: start, který už spotřeboval přihlášení k účtu, a pád procesu
 * (záznam běhu zůstal `starting`/`running`). Blokace při 3 za hodinu nebo 5 za den. Levné neúspěchy (síť, plné
 * okno) se nepočítají — launchd zkouší dál, strop drží trvalá okna přihlášení. Odmítnuté přihlášení = blokace hned.
 */

export const COSTLY_PER_HOUR = 3;
export const COSTLY_PER_DAY = 5;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export type StartFailure = 'login-rejected' | 'costly' | 'cheap';

/** Druh nepovedeného startu: odmítnutí identity > už spotřebované přihlášení k účtu > zbytek (síť, okno). */
export function classifyStartFailure(input: { loginRejected: boolean; accountLoginSpent: boolean }): StartFailure {
  if (input.loginRejected) return 'login-rejected';
  return input.accountLoginSpent ? 'costly' : 'cheap';
}

/** Uložené drahé neúspěchy; nečitelný záznam = jako by byl práh překročen (bezpečná strana). */
export function parseCostly(raw: unknown, now: number): number[] | 'unreadable' {
  if (raw === null || raw === undefined) return [];
  if (typeof raw !== 'object' || (raw as { version?: unknown }).version !== 2) return 'unreadable';
  const times = (raw as { costly?: unknown }).costly;
  if (!Array.isArray(times) || !times.every((at) => Number.isFinite(at))) return 'unreadable';
  // Značky z budoucnosti (posun hodin) se zahodí — jinak by blokovaly navždy.
  return (times as number[]).filter((at) => at <= now && now - at < DAY);
}

/** Zapíše jeden drahý neúspěch. `hold` = důvod trvalé blokace, nebo null (launchd smí zkusit znovu). */
export function recordCostly(stored: number[] | 'unreadable', now: number): { state: { version: 2; costly: number[] }; hold: string | null } {
  if (stored === 'unreadable') return { state: { version: 2, costly: [now] }, hold: 'záznam neúspěšných startů nejde přečíst' };
  const costly = [...stored.filter((at) => now - at < DAY), now];
  const lastHour = costly.filter((at) => now - at < HOUR).length;
  if (lastHour >= COSTLY_PER_HOUR) return { state: { version: 2, costly }, hold: `${lastHour} pády nebo nepovedené starty s přihlášením za hodinu` };
  if (costly.length >= COSTLY_PER_DAY) return { state: { version: 2, costly }, hold: `${costly.length} pádů nebo nepovedených startů s přihlášením za 24 h` };
  return { state: { version: 2, costly }, hold: null };
}

/** Předchozí běh skončil pádem procesu (bez zapsaného konce)? Pak je to drahý neúspěch (mohl se přihlásit). */
export function previousRunCrashed(lastRunState: string | null | undefined): boolean {
  return lastRunState === 'starting' || lastRunState === 'running';
}

/**
 * Stav ruční blokace: ENOENT = žádná; jinak blokace (i nečitelný soubor — EACCES nesmí znamenat „spustit se“;
 * Codex 29. 11., 3. kolo, P2).
 */
export function holdState(read: () => string): string | null {
  try { return read().trim() || 'blokace bez důvodu'; }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' ? null : `stav blokace nejde přečíst (${code ?? 'chyba'})`;
  }
}

/**
 * Zastavený adaptér za běhu: vyčerpané okno přihlášení se do hodiny samo uvolní → konec kódem 1 (launchd zkusí znovu,
 * start se k Rithmicu nepřipojí, dokud okno nepustí). Vynucené odhlášení, nejistý stav a odmítnutí = blokace.
 */
export function haltedAdapterAction(budgetRefused: boolean): 'retry-later' | 'hold' {
  return budgetRefused ? 'retry-later' : 'hold';
}

/**
 * Rezerva pro nástupce při řízeném předání — PŘESNĚ podle politiky nástupce (Codex 3. kolo P1-5, critic P2-3):
 * jedno přihlášení k účtu v jeho hodinovém stropu, dva dotazy v jeho týdenním stropu (seznam účtů + první čtení
 * limitů) a dvě přihlášení pro ceny a historii v jejich okně.
 */
export function successorBudgetOk(input: {
  now: number;
  weeklyAllowedTwice: boolean;
  recentAccountLogins: readonly number[];
  accountLoginCap: number;
  recentPlantLogins: readonly number[];
  plantLoginCap: number;
}): boolean {
  const inHour = (times: readonly number[]) => times.filter((at) => at <= input.now && input.now - at < HOUR).length;
  return input.weeklyAllowedTwice
    && inHour(input.recentAccountLogins) + 1 <= input.accountLoginCap
    && inHour(input.recentPlantLogins) + 2 <= input.plantLoginCap;
}
