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
/**
 * Rozestup čtení po oznámení změny účtu (5. 12. 2026, dřív minuta): Rithmic oznamuje i obchody (viz
 * `rmsSignalAffectsLimits`) a limity propky se mění řídce — RMS je u brokera vynutí i bez našeho čtení.
 */
export const RMS_LIMITS_SIGNAL_MIN_MS = 10 * 60_000;

/**
 * Může oznámení změny účtu (šablona 358) změnit limity? Log 30. 11. – 5. 12. 2026: všechna oznámení s typem nesla
 * `update_type=enter_bracket_order` nebo `update_exit_position_status` (vstup se SL/TP, výstup) — každé = nové čtení
 * výchozího účtu. Tyto dva typy limity nemění; cokoli jiného (i noční `om_process_set_acct_code_rms_settings`) se čte.
 */
const RMS_ORDER_SIGNALS: ReadonlySet<string> = new Set(['enter_bracket_order', 'update_exit_position_status']);
export function rmsSignalAffectsLimits(updateType: string | null | undefined): boolean {
  // Jen přesné, změřené typy o příkazech (oponentura 5. 12.: podřetězce by spolkly např. změnu limitu pozice).
  return !RMS_ORDER_SIGNALS.has((updateType ?? '').trim().toLowerCase());
}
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
  // Rithmic oznámil změnu účtu po posledním čtení: číst znovu, ale série oznámení nejvýš jedno čtení za 10 minut.
  if (input.signalAt != null && input.signalAt > input.lastAttemptAt && since >= RMS_LIMITS_SIGNAL_MIN_MS) return true;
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

/**
 * Historie rozpočtu po týdnech a po druzích dotazu (5. 12. 2026) — JEN ZOBRAZENÍ a log: ukazatel v appce a rozpad,
 * na co se rozpočet utrácí. Nic z toho nerozhoduje o čtení ani přihlášení (o tom dál `spendRmsQuery`). Vlastní soubor
 * vedle rozpočtu: nečitelná historie se jen začne znovu, rozpočet se jí nikdy nenuluje.
 */
export type RmsSpendKind = 'login' | 'limits' | 'accounts';
export interface RmsWeekHistory { week: string; total: number; login: number; limits: number; accounts: number }
export const RMS_HISTORY_WEEKS = 8;

const historyRow = (value: unknown): value is RmsWeekHistory => {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row.week === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.week)
    && ['total', 'login', 'limits', 'accounts'].every((key) => Number.isSafeInteger(row[key]) && (row[key] as number) >= 0);
};

/** Přečte historii; cokoli nečitelného = prázdná historie (jen zobrazení). */
export function parseRmsHistory(stored: unknown): RmsWeekHistory[] {
  return Array.isArray(stored) ? stored.filter(historyRow).slice(-RMS_HISTORY_WEEKS) : [];
}

/** Zapíše jeden utracený dotaz do historie (nejnovější týden poslední, nejvýš `RMS_HISTORY_WEEKS` týdnů). */
export function recordRmsSpend(stored: unknown, now: number, kind: RmsSpendKind): RmsWeekHistory[] {
  const week = rmsBudgetWeek(now);
  const rows = parseRmsHistory(stored).filter((row) => row.week <= week);
  const last = rows[rows.length - 1];
  const current: RmsWeekHistory = last?.week === week ? { ...last } : { week, total: 0, login: 0, limits: 0, accounts: 0 };
  current.total += 1;
  current[kind] += 1;
  const kept = last?.week === week ? rows.slice(0, -1) : rows;
  return [...kept, current].slice(-RMS_HISTORY_WEEKS);
}

/** Ukazatel rozpočtu pro appku — jen zobrazení (INV-UI-01): nic neautorizuje, brány rozhoduje služba. */
export interface RmsBudgetView {
  /** ok < 60 %, warn < 85 %, low do stropu, exhausted = strop služby vyčerpaný, unreadable = záznam nejde přečíst. */
  level: 'ok' | 'warn' | 'low' | 'exhausted' | 'unreadable';
  count: number | null;
  cap: number;
  /** Pondělí 00:00 UTC dalšího týdne (nulování NAŠEHO čítače; čítač Rithmicu nuluje jeho plánovaný restart). */
  resetAt: number;
  /** Rozpad tohoto týdne po druzích (od zavedení historie; starší dotazy v něm nejsou). */
  week: { login: number; limits: number; accounts: number } | null;
  /** Celkem za minulý týden; null = neznámé. */
  lastWeek: number | null;
  /** Od kolika se už nečtou limity jiných než výchozího účtu (rezerva pro přihlášení a výchozí účet). */
  otherAccountsStopAt?: number;
}

export function rmsBudgetView(stored: unknown, history: unknown, now: number, cap: number): RmsBudgetView {
  const week = rmsBudgetWeek(now);
  const resetAt = Date.parse(`${week}T00:00:00Z`) + 7 * 86_400_000;
  const rows = parseRmsHistory(history);
  const current = rows.find((row) => row.week === week) ?? null;
  const previousWeek = new Date(Date.parse(`${week}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
  const previous = rows.find((row) => row.week === previousWeek) ?? null;
  const breakdown = current ? { login: current.login, limits: current.limits, accounts: current.accounts } : null;
  const peek = peekRmsBudget(stored, now, cap);
  if (peek.kind === 'unreadable') return { level: 'unreadable', count: null, cap, resetAt, week: breakdown, lastWeek: previous?.total ?? null };
  const count = peek.count;
  const level = peek.kind !== 'ok' ? 'exhausted' : count >= cap * 0.85 ? 'low' : count >= cap * 0.6 ? 'warn' : 'ok';
  return { level, count, cap, resetAt, week: breakdown, lastWeek: previous?.total ?? null };
}

/** Kolik minut před otevřením trhu se limity zase čtou samy (zavřený trh je jinak nečte, 5. 12. 2026). */
export const RMS_LIMITS_BEFORE_OPEN_MIN = 30;
/** Zapnutí kopírky chce limity s aspoň touto zbývající platností (5. 12. 2026, jen přísnější). */
export const RMS_LIMITS_ARM_MIN_LEFT_MS = 60 * 60_000;

/**
 * Které účty teď číst (rozestupy a rozpočet hlídá volající). Otevřený trh: výchozí účet, členové rozesílané skupiny
 * a účty, které si o limity řekly. Zavřený trh (víc než `RMS_LIMITS_BEFORE_OPEN_MIN` před otevřením): jen ty, které
 * si řekly — vstup tam stejně neprojde a limity se stihnou načíst před otevřením.
 */
export function rmsLimitsReadNames(input: { names: readonly string[]; first: string | null; groupMembers: ReadonlySet<string>; wanted: (name: string) => boolean; marketClosed: boolean }): string[] {
  return input.names.filter((name) => (input.marketClosed ? input.wanted(name) : name === input.first || input.groupMembers.has(name) || input.wanted(name)));
}

/** Mají načtené limity méně než hodinu platnosti? (Brána zapnutí kopírky; chybějící = ano.) */
export function rmsLimitsExpiringSoon(rmsAt: number | null, now: number): boolean {
  return rmsAt === null || now - rmsAt >= RMS_LIMITS_MAX_AGE_MS - RMS_LIMITS_ARM_MIN_LEFT_MS;
}

/**
 * Odklad obnovy spojení k příkazům po výpadku (6. 12. 2026): každé přihlášení stojí dotaz z týdenního rozpočtu a přes
 * víkend (údržba Rithmicu, uspávání Macu) jich výpadky spálily desítky. Vrací ms, kolik ještě počkat, nebo null =
 * přihlásit hned. Čeká se JEN v klidu (`quiet`: služba byla před výpadkem flat bez příkazů, nic nejistého, kopírka
 * v klidu) — jinak se přihlašuje jako dřív (a s vyčerpaným rozpočtem se adaptér zastaví s incidentem jako dřív).
 * - otevřený trh → hned, i s vyčerpaným stropem (pak zastavení s incidentem jako dřív — žádné tiché slepé okno;
 *   critic 6. 12., 1. kolo nález 3, 2. kolo P1);
 * - zavřený trh → do `marketReopenAt` (30 min před otevřením — shora omezené); otevřená appka odklad ukončí, jen když
 *   strop není vyčerpaný (s vyčerpaným by přihlášení stejně neprošlo).
 * Nic neautorizuje: jen oddaluje přihlášení, o kterém dál rozhoduje `loginAllowed`.
 */
export function rmsReconnectHoldMs(input: { now: number; quiet: boolean; clients: number; marketReopenAt: number | null; budgetExhausted: boolean }): number | null {
  if (!input.quiet) return null;
  if (input.marketReopenAt === null || input.marketReopenAt <= input.now) return null;
  if (input.clients > 0 && !input.budgetExhausted) return null;
  return input.marketReopenAt - input.now;
}
