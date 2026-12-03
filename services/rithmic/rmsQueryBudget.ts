/**
 * Rozpočet dotazů na účty a limity (RMS) u Rithmicu.
 *
 * Proč: Rithmic počítá dotazy typu „Get Accounts" do TVRDÉHO limitu 2000 na uživatele od posledního
 * plánovaného restartu jejich systému. Po vyčerpání uživatele automaticky vypne a odhlásí všechna spojení;
 * zapnutí zpět jde jen přes podporu. Stalo se 18. 11. 2026 v 1:40: služba četla limity každých 5 s
 * (2000 × 5 s ≈ 2 h 47 min od spuštění).
 *
 * Pravidla:
 *  - limity se čtou po (znovu)připojení a pak, když Rithmic sám oznámí změnu účtu (šablona 358 — odběr změn místo
 *    dotazování, doporučení podpory Rithmicu 18. 11. 2026); pojistné čtení bez signálu jen jednou za `RMS_LIMITS_REFRESH_MS`;
 *  - neúspěšné čtení se opakuje nejdřív za `retryMs` (žádná rychlá smyčka);
 *  - počítadlo je TRVALÉ (přežije restart služby) a drží se po kalendářních týdnech UTC — Rithmic svůj čítač
 *    nuluje jen při plánovaném restartu, jehož čas neznáme, proto je týdenní strop hluboko pod 2000;
 *  - do téhož počítadla jde i každé PŘIHLÁŠENÍ k příkazům (posílá dotaz na seznam účtů); navíc má hodinový strop;
 *  - po vyčerpání stropu se už nečte ani nepřihlašuje: limity zestárnou a služba nové vstupy odmítne
 *    (zavření a ochrana otevřené pozice na limitech nezávisí), adaptér se po dalším výpadku sám nepřipojí.
 *
 * Co NENÍ ověřeno: které šablony (302 / 304 / 306) Rithmic do čítače počítá a kdy ho nuluje. Jedno čtení limitů
 * posílá 304 i 306 a počítá se tu jako JEDEN dotaz (odpovídá časování incidentu: 2000 × 5 s); strop má proto
 * rezervu i pro případ, že se počítají oba.
 *
 * Čistá logika bez souborů a času — úložiště a hodiny dodává volající.
 */
export interface RmsQueryBudgetState { week: string; count: number }

/**
 * Ruční režim (`lucid.sh`, i nouzové `zavirani` po zastavení stálé služby): celkový týdenní strop. Musí zůstat NAD
 * stropem stálé služby — rozdíl je rezerva pro ruční zavírání, kterou automatika nesmí vyjíst (3. 12. 2026).
 */
export const RMS_QUERY_WEEKLY_CAP = 450;
/** Nejvýš tolik přihlášení k příkazům za hodinu (kmitající spojení); pak se adaptér zastaví. */
export const RMS_LOGINS_PER_HOUR_CAP = 20;
/**
 * Režim jen pro čtení (běží pořád, launchd) si nesmí vzít rezervu obchodu: nejvýš tolik dotazů týdně
 * a přihlášení za hodinu. Zbytek zůstává pro obchod a zavírání (28. 11. 2026, oponentura).
 */
export const RMS_READ_ONLY_WEEKLY_CAP = 300;
/**
 * Stálá obchodní služba (launchd): obsluhuje všechny účty přihlášení a kopírku, takže strop čtení (300, nastavený
 * pro jeden účet) nestačil — 3. 12. 2026 došel ve středu a kopírka nešla zapnout (limity účtů skupin se nenačetly).
 * Pořád pod ručním stropem: zbytek patří ručnímu zavírání.
 */
export const RMS_SERVICE_WEEKLY_CAP = 400;
/** Čtení limitů výchozího účtu nechá spodek stropu pro přihlášení (opakované neúspěšné čtení nesmí vyjíst vše). */
export const RMS_DEFAULT_ACCOUNT_RESERVE = 20;
export const RMS_READ_ONLY_LOGINS_PER_HOUR_CAP = 12;
export const RMS_LIMITS_REFRESH_MS = 6 * 60 * 60_000;
export const RMS_LIMITS_RETRY_MS = 5 * 60_000;
export const RMS_LIMITS_RECONNECT_MIN_MS = 60_000;
/** Jak dlouho smí služba pracovat s naposledy přečtenými limity (pak vstupy odmítá, dokud je nepřečte znovu). */
export const RMS_LIMITS_MAX_AGE_MS = 7 * 60 * 60_000;

/** Týden UTC začínající pondělím, jako `YYYY-MM-DD` jeho pondělí. */
export function rmsBudgetWeek(now: number): string {
  const date = new Date(now);
  const monday = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return new Date(monday).toISOString().slice(0, 10);
}

const valid = (state: unknown): state is RmsQueryBudgetState =>
  typeof state === 'object' && state !== null
  && typeof (state as RmsQueryBudgetState).week === 'string' && /^\d{4}-\d{2}-\d{2}$/.test((state as RmsQueryBudgetState).week)
  && Number.isSafeInteger((state as RmsQueryBudgetState).count) && (state as RmsQueryBudgetState).count >= 0;

/**
 * Zapíše jeden dotaz do rozpočtu. `undefined` = záznam ještě neexistuje (začíná se od nuly). Cokoli jiného
 * nečitelného (včetně `null` a prázdného souboru) se bere jako VYČERPANÉ — neznámý počet = nečíst; jinak by
 * poškozený soubor rozpočet tiše vynuloval. Záznam z budoucího týdne (posunuté hodiny) se také nenuluje.
 */
export function spendRmsQuery(stored: unknown, now: number, cap: number = RMS_QUERY_WEEKLY_CAP): { allowed: boolean; state: RmsQueryBudgetState } {
  const week = rmsBudgetWeek(now);
  if (stored !== undefined && !valid(stored)) return { allowed: false, state: { week, count: cap } };
  const current = valid(stored) && stored.week >= week ? stored.count : 0;
  if (current >= cap) return { allowed: false, state: { week, count: current } };
  return { allowed: true, state: { week, count: current + 1 } };
}

/** Je čas číst limity? `lastAttemptAt` = poslední pokus (úspěšný i ne), `lastOk` = jak dopadl. */
export function rmsLimitsReadDue(input: { now: number; lastAttemptAt: number | null; lastOk: boolean; epochChanged: boolean; signalAt?: number | null }): boolean {
  if (input.lastAttemptAt === null) return true;
  const since = input.now - input.lastAttemptAt;
  // Rithmic oznámil změnu účtu po posledním čtení: číst znovu, ale série oznámení nejvýš jedno čtení za minutu.
  if (input.signalAt != null && input.signalAt > input.lastAttemptAt && since >= RMS_LIMITS_RECONNECT_MIN_MS) return true;
  // Nové přihlášení čte brzy (jinak by po krátkém výpadku stály vstupy), ale kmitající spojení nejvýš jednou za minutu;
  // čtení i samotná přihlášení pak zastaví týdenní strop.
  if (input.epochChanged) return since >= RMS_LIMITS_RECONNECT_MIN_MS;
  return since >= (input.lastOk ? RMS_LIMITS_REFRESH_MS : RMS_LIMITS_RETRY_MS);
}

/** Hodinový strop přihlášení: vrátí nový seznam časů a zda je další přihlášení dovolené. */
export function rmsLoginAllowed(recent: readonly number[], now: number, cap: number = RMS_LOGINS_PER_HOUR_CAP): { allowed: boolean; recent: number[] } {
  const kept = recent.filter((at) => now - at < 3_600_000);
  return kept.length >= cap ? { allowed: false, recent: kept } : { allowed: true, recent: [...kept, now] };
}

/** Nahlédnutí do rozpočtu BEZ utracení — jen pro text důvodu (nic neautorizuje; rozhoduje dál `spendRmsQuery`). */
export type RmsBudgetPeek =
  | { kind: 'ok'; count: number; cap: number }
  /** Strop tohoto týdne je vyčerpaný; uvolní se v `resetAt` (pondělí 00:00 UTC). */
  | { kind: 'exhausted'; count: number; cap: number; resetAt: number }
  /** Záznam nejde přečíst = neznámý počet = nečte se; sám se neuvolní (ani novým týdnem). */
  | { kind: 'unreadable' }
  /** Vyčerpaný záznam z budoucího týdne (posunuté hodiny): nový týden ho nevynuluje. */
  | { kind: 'future-week'; week: string; count: number; cap: number };

export function peekRmsBudget(stored: unknown, now: number, cap: number): RmsBudgetPeek {
  const week = rmsBudgetWeek(now);
  if (stored !== undefined && !valid(stored)) return { kind: 'unreadable' };
  const current = valid(stored) && stored.week >= week ? stored.count : 0;
  if (current < cap) return { kind: 'ok', count: current, cap };
  if (valid(stored) && stored.week > week) return { kind: 'future-week', week: stored.week, count: current, cap };
  return { kind: 'exhausted', count: current, cap, resetAt: Date.parse(`${week}T00:00:00Z`) + 7 * 86_400_000 };
}

/** Proč teď limity účtu NEJDOU načíst kvůli rozpočtu (text pro bránu zapnutí a log); null = rozpočet čtení dovolí. */
export function rmsBudgetBlockText(peek: RmsBudgetPeek): string | null {
  if (peek.kind === 'ok') return null;
  if (peek.kind === 'unreadable') return 'záznam rozpočtu dotazů u Rithmicu nejde přečíst — limity účtu se nečtou, dokud se soubor neopraví (sám se neuvolní)';
  if (peek.kind === 'future-week') return `záznam rozpočtu dotazů u Rithmicu je z budoucího týdne (${peek.week}, posunuté hodiny?) a je vyčerpaný (stav ${peek.count}, čtení limitů tohoto účtu jen do ${peek.cap}) — limity účtu se nečtou, dokud se soubor neopraví`;
  return `týdenní rozpočet dotazů na limity u Rithmicu je vyčerpaný (stav ${peek.count}, čtení limitů tohoto účtu jen do ${peek.cap}) — limity účtu nejde načíst; uvolní se s novým týdnem (pondělí 00:00 UTC)`;
}
