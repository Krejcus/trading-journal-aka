/**
 * Konfigurace stále připraveného obchodu na SKUTEČNÉM účtu (fáze 2 v3.1, část A) — nahrazuje souhlas s platností.
 *
 * Rozhodnutí Filipa 29. 11. 2026: účty jsou pořád připravené, příkaz odejde jen kliknutím v appce. Souhlas ale dělal
 * víc než „zapnuto“: vázal službu na konkrétní systém, uživatele a ÚČET, nesl strop kusů a povinný SL. To všechno nese
 * tahle konfigurace. Zapisuje ji JEN instalátor (soubor `trading-<instanceKey>.json` v Application Support); volby
 * z příkazové řádky se pro skutečný účet ignorují (agent nesmí spustit instanci s jinými volbami).
 *
 * Fail-closed: chybějící nebo neplatná konfigurace = nové vstupy stojí (služba běží dál — čte, zavírá, spravuje ochranu;
 * žádný pád a restart ve smyčce). `"rms"` (strop jen podle limitů propky) jen výslovně zapsaný. Funkce neověřené proti
 * brokerovi jsou ve výchozím stavu VYPNUTÉ. Návrh: docs/reviews/rithmic-service-no-terminal-design-20261128.md.
 */

export interface TradingFeatures {
  /** Čekající přikoupení Limitem/Stopem do pozice. */
  pendingAdd: boolean;
  /** Výměna více párů SL/TP najednou. */
  multiPairSwap: boolean;
  /** Rozdělení vstupu na části. */
  entrySplit: boolean;
  /** Víc čekajících vstupů a vstupy s libovolnými SL/TP. */
  multiEntry: boolean;
  /** Přikoupení bez SL/TP do pozice bez ochrany (jen když SL není povinný). */
  bareAdd: boolean;
  /**
   * Přikoupení Marketem bez SL/TP do pozice se samostatným SL; služba pak SL zvětší na celou pozici (jen když SL není
   * povinný — přikoupené kusy jsou krátce bez ochrany). Filip 7. 12. 2026.
   */
  stopAdd: boolean;
}

export interface TradingConfig {
  version: 1;
  system: string;
  user: string;
  /** Přesné jméno účtu u Rithmicu, na který se smí obchodovat (účet grafu = leader kopírky). */
  account: string;
  /**
   * Followeři kopírky na STEJNÉM přihlášení (1. 12. 2026). Prázdné = bez kopírky. Na jiný účet relace se nic nezapíše.
   */
  followers: string[];
  /**
   * Všechny účty přihlášení (1. 12. 2026, §26): obchodovat smí každý účet, který přihlášení `user` vidí (i nově koupený),
   * se stejným stropem, SL a funkcemi. `account` je pak jen výchozí účet (graf po startu, staré klienty). S `followers`
   * se nekombinuje (skupiny kopírky si skládá appka z účtů přihlášení).
   */
  allAccounts: boolean;
  /** Strop kusů na příkaz i na pozici; `"rms"` = jen limity propky. */
  maxQuantity: number | 'rms';
  requireStop: boolean;
  features: TradingFeatures;
  /** Commit, který instalátor nainstaloval (služba ho ověří — část E). */
  installedCommit: string;
}

export const NO_FEATURES: TradingFeatures = { pendingAdd: false, multiPairSwap: false, entrySplit: false, multiEntry: false, bareAdd: false, stopAdd: false };

export type TradingConfigResult = { ok: true; config: TradingConfig } | { ok: false; problem: string };

const text = (value: unknown, max = 120): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

/** Nejvýš tolik followerů (stejný strop jako souhlas verze 3). */
export const MAX_FOLLOWERS = 20;
/** Jméno účtu u Rithmicu: bez mezer a čárek (oddělovače seznamu) a bez řídicích znaků. */
const ACCOUNT_NAME = /^[A-Za-z0-9@._+\-/]{1,120}$/;

/**
 * Seznam followerů (pole konfigurace, nebo text z lucid.env oddělený čárkami/mezerami). Neplatný = problém (fail-closed):
 * neplatné jméno, opakování, leader mezi followery, víc než `MAX_FOLLOWERS`.
 */
export function parseFollowers(raw: unknown, leader: string | null): { ok: true; followers: string[] } | { ok: false; problem: string } {
  if (raw === undefined || raw === null) return { ok: true, followers: [] };
  const list = typeof raw === 'string' ? raw.split(/[,\s]+/).filter(Boolean) : raw;
  if (!Array.isArray(list)) return { ok: false, problem: 'followeři musí být seznam jmen účtů' };
  if (list.length > MAX_FOLLOWERS) return { ok: false, problem: `followerů je víc než ${MAX_FOLLOWERS}` };
  const seen = new Set<string>();
  for (const name of list) {
    if (typeof name !== 'string' || !ACCOUNT_NAME.test(name)) return { ok: false, problem: 'follower má neplatné jméno účtu' };
    if (seen.has(name)) return { ok: false, problem: `follower ${name} je uvedený víckrát` };
    if (leader !== null && name === leader) return { ok: false, problem: `účet ${name} nemůže být zároveň leader i follower` };
    seen.add(name);
  }
  return { ok: true, followers: [...seen] };
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((name) => b.includes(name));

/** Ověří konfiguraci; cokoli nejasného = problém (nové vstupy stojí). */
export function parseTradingConfig(raw: unknown, expected: { system: string; user: string }): TradingConfigResult {
  if (!raw || typeof raw !== 'object') return { ok: false, problem: 'konfigurace obchodu chybí — spusť instalátor služby' };
  const c = raw as Record<string, unknown>;
  if (c.version !== 1) return { ok: false, problem: 'konfigurace obchodu má neznámou verzi' };
  if (!text(c.system) || !text(c.user) || !text(c.account)) return { ok: false, problem: 'konfigurace obchodu je neúplná (systém, uživatel, účet)' };
  if (c.system !== expected.system) return { ok: false, problem: `konfigurace obchodu je pro systém „${c.system}“, běží „${expected.system}“` };
  if (c.user !== expected.user) return { ok: false, problem: 'konfigurace obchodu je pro jiného uživatele Rithmicu' };
  const max = c.maxQuantity;
  if (!(max === 'rms' || (typeof max === 'number' && Number.isSafeInteger(max) && max >= 1 && max <= 1_000))) {
    return { ok: false, problem: 'konfigurace obchodu má neplatný strop kusů (číslo 1–1000, nebo výslovně "rms")' };
  }
  // Povinný SL: chybějící = ano (bezpečná strana); jen výslovné false ho vypne.
  if (c.requireStop !== undefined && typeof c.requireStop !== 'boolean') return { ok: false, problem: 'konfigurace obchodu: requireStop musí být true/false' };
  const requireStop = c.requireStop !== false;
  const rawFeatures = c.features === undefined ? {} : c.features;
  if (!rawFeatures || typeof rawFeatures !== 'object' || Array.isArray(rawFeatures)) return { ok: false, problem: 'konfigurace obchodu: features musí být objekt' };
  const features: TradingFeatures = { ...NO_FEATURES };
  for (const [key, value] of Object.entries(rawFeatures as Record<string, unknown>)) {
    if (!Object.prototype.hasOwnProperty.call(NO_FEATURES, key)) return { ok: false, problem: `konfigurace obchodu: neznámá funkce „${key}“` };
    if (typeof value !== 'boolean') return { ok: false, problem: `konfigurace obchodu: funkce „${key}“ musí být true/false` };
    features[key as keyof TradingFeatures] = value;
  }
  // Přikoupení bez SL/TP jen když SL není povinný (jinak by obcházelo povinný SL).
  if (features.bareAdd && requireStop) features.bareAdd = false;
  // Totéž pro přikoupení se zvětšením SL: přikoupený kus je do zvětšení SL bez ochrany.
  if (features.stopAdd && requireStop) features.stopAdd = false;
  // Plný identifikátor commitu (40 nebo 64 znaků) — prefix by připustil jiný commit se stejným začátkem.
  if (!text(c.installedCommit, 64) || !/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(c.installedCommit)) return { ok: false, problem: 'konfigurace obchodu nemá platný nainstalovaný commit — spusť instalátor služby' };
  // Followeři jen jako pole (text z lucid.env se do konfigurace převádí v instalátoru). Neplatné = celá konfigurace neplatná.
  if (c.followers !== undefined && !Array.isArray(c.followers)) return { ok: false, problem: 'konfigurace obchodu: followers musí být seznam' };
  const followers = parseFollowers(c.followers, c.account);
  if (followers.ok === false) return { ok: false, problem: `konfigurace obchodu: ${followers.problem}` };
  if (c.allAccounts !== undefined && typeof c.allAccounts !== 'boolean') return { ok: false, problem: 'konfigurace obchodu: allAccounts musí být true/false' };
  const allAccounts = c.allAccounts === true;
  if (allAccounts && followers.followers.length) return { ok: false, problem: 'konfigurace obchodu: všechny účty přihlášení a seznam followerů najednou nejdou' };
  return { ok: true, config: { version: 1, system: c.system, user: c.user, account: c.account, followers: followers.followers, allAccounts, maxQuantity: max, requireStop, features, installedCommit: c.installedCommit } };
}

/**
 * Proč teď nepustit nový vstup (null = smí). Účet se kontroluje proti AKTUÁLNÍ relaci (po startu i po každém obnovení
 * spojení): cílový účet (výchozí leader) v relaci chybí nebo je tam víckrát = vstupy stojí (služba nekončí). Další účty
 * relace (třeba nově koupený) nevadí — každá instance je vázaná jménem účtu a na jiný účet nic nezapíše (1. 12. 2026).
 */
export function tradingProblem(input: { config: TradingConfigResult; halt: string | null; accounts: readonly string[]; target?: string }): string | null {
  if (input.halt !== null) return input.halt;
  const parsed = input.config;
  if (parsed.ok === false) return parsed.problem;
  if (input.accounts.length === 0) return 'služba nevidí žádný účet — nové vstupy stojí';
  const target = input.target ?? parsed.config.account;
  if (target !== parsed.config.account && !parsed.config.allAccounts && !parsed.config.followers.includes(target)) return `účet ${target} není v instalaci služby — nic se na něj neodesílá`;
  const count = input.accounts.filter((name) => name === target).length;
  if (count === 0) return `přihlášení nevidí účet ${target}, pro který je služba nainstalovaná — nové vstupy stojí`;
  if (count > 1) return `přihlášení vidí účet ${target} víckrát — nové vstupy stojí`;
  return null;
}

/**
 * Jen nainstalovaná verze (fáze 2 v3.1, E): launchd by po pádu nebo restartu Macu spustil cokoli, co je zrovna
 * v kanonickém checkoutu (git pull, rozdělaná úprava). Obchod jen s commitem, který zapsal instalátor, a s čistým
 * stromem (sledované soubory vč. package-lock). Jinak nové vstupy stojí — bez pádu a restartu ve smyčce.
 */
export function installedCodeProblem(input: { head: string | null; dirty: string | null; installedCommit: string | null }): string | null {
  if (!input.installedCommit) return null; // bez platné konfigurace hlásí problém už konfigurace
  if (input.head === null) return 'nejde ověřit verzi kódu služby (git) — nové vstupy stojí';
  if (input.head !== input.installedCommit) {
    return `kód služby se změnil bez instalace (běží ${input.head.slice(0, 8)}, nainstalováno ${input.installedCommit.slice(0, 8)}) — spusť instalátor`;
  }
  if (input.dirty === null) return 'nejde ověřit, že kód služby je beze změn (git) — nové vstupy stojí';
  if (input.dirty.trim() !== '') return `kód služby má neuložené změny (${input.dirty.trim().split('\n').length} souborů) — obchod jen s nainstalovanou verzí`;
  return null;
}

/**
 * Identita nainstalovaného účtu NEZÁVISLE na platnosti celé konfigurace (Codex 29. 11., 3. kolo, P1-1): poškozená
 * konfigurace (třeba jen `installedCommit`) nesmí vypnout kontrolu cílového účtu — `Flatten` a automatika by jinak
 * zasáhly první účet relace. Zdroje: pole `account` konfigurace a `LUCID_ACCOUNT` z lucid.env. Žádný, nebo dva
 * různé = žádný zápis k brokerovi (kromě potvrzení incidentu).
 */
export type InstalledAccounts = { account: string; followers: string[]; followersProblem?: string; /** §26: každý účet přihlášení. */ allAccounts?: boolean } | { problem: string };

/**
 * Identita účtů. Leader (účet) jako dřív: pole `account` konfigurace × `LUCID_ACCOUNT`; rozpor = žádný zápis nikam.
 * Followeři (1. 12. 2026, critic nález 4): ve stálé službě (`configAuthoritative`) rozhoduje JEN konfigurace (instalátor
 * ji píše z lucid.env), `LUCID_FOLLOWERS` ji smí jen potvrdit, nebo chybět. Rozpor nebo neplatný seznam = žádní
 * followeři (`followersProblem`) — leader dál zavírá a spravuje SL/TP, nové kopie nejdou. Režim se souhlasem
 * (lucid.sh, bez konfigurace) bere followery z lucid.env.
 */
export function installedAccountOf(raw: unknown, envAccount: string | null | { ambiguous: true }, envFollowers: string | null = null, configAuthoritative = false): InstalledAccounts {
  // Dvojí přiřazení účtu v lucid.env = nikdy „jako by nebylo“ — blokuje každý zápis (Codex 29. 11., 6. kolo, P1-2).
  if (envAccount && typeof envAccount === 'object') return { problem: 'lucid.env je neplatný nebo dvojznačný (viz instalátor) — identitu účtu nejde určit' };
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).account : undefined;
  const fromConfig = text(value) ? value : null;
  const fromEnv = typeof envAccount === 'string' && envAccount.length <= 120 ? envAccount : null;
  if (!fromConfig && !fromEnv) return { problem: 'nainstalovaný účet nejde zjistit (konfigurace ani lucid.env)' };
  if (fromConfig && fromEnv && fromConfig !== fromEnv) return { problem: `konfigurace služby (${fromConfig}) a lucid.env (${fromEnv}) uvádějí jiný účet — spusť instalátor` };
  const account = (fromConfig ?? fromEnv) as string;
  const envList = envFollowers === null ? null : parseFollowers(envFollowers, account);
  if (!configAuthoritative) {
    if (envList && envList.ok === false) return { account, followers: [], followersProblem: `lucid.env LUCID_FOLLOWERS: ${envList.problem}` };
    return { account, followers: envList?.ok ? envList.followers : [] };
  }
  const rawAll = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).allAccounts : undefined;
  if (rawAll === true) {
    // Všechny účty přihlášení (§26): followery v lucid.env už nic neurčuje (rozhoduje konfigurace z instalátoru, který
    // je s „všemi účty“ odmítne). Starý řádek nesmí zablokovat zavírání na ostatních účtech (critic P3-7) — služba ho
    // jen ohlásí v logu.
    return { account, followers: [], allAccounts: true };
  }
  if (rawAll !== undefined && rawAll !== false) return { account, followers: [], followersProblem: 'konfigurace služby: allAccounts není true/false — další účty stojí, spusť instalátor' };
  const rawFollowers = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).followers : undefined;
  const configList = rawFollowers === undefined ? { ok: true as const, followers: [] as string[] } : Array.isArray(rawFollowers) ? parseFollowers(rawFollowers, account) : { ok: false as const, problem: 'followers v konfiguraci nejsou seznam' };
  if (configList.ok === false) return { account, followers: [], followersProblem: `konfigurace služby: ${configList.problem} — kopírka neběží, spusť instalátor` };
  if (envList && envList.ok === false) return { account, followers: [], followersProblem: `lucid.env LUCID_FOLLOWERS: ${envList.problem} — kopírka neběží, oprav lucid.env a spusť instalátor` };
  if (envList?.ok && !sameSet(envList.followers, configList.followers)) {
    return { account, followers: [], followersProblem: `lucid.env (${envList.followers.join(', ') || 'žádní'}) a nainstalovaná konfigurace (${configList.followers.join(', ') || 'žádní'}) uvádějí jiné followery — kopírka neběží, spusť instalátor` };
  }
  return { account, followers: configList.followers };
}

/**
 * Smí služba na účet `target` (výchozí leader) cokoli zapsat (i zavřít)? Identita platí, účet je v instalaci a relace
 * ho vidí podle jména právě jednou. Další účty relace NEBLOKUJÍ (1. 12. 2026: druhý účet pod stejným přihlášením dřív
 * zastavil i zavírání) — každá instance zapisuje jen na svůj účet vázaný jménem.
 */
export function accountWriteProblem(installed: InstalledAccounts, sessionAccounts: readonly string[], target?: string): string | null {
  if ('problem' in installed) return installed.problem;
  const name = target ?? installed.account;
  if (name !== installed.account && installed.followersProblem) return installed.followersProblem;
  if (name !== installed.account && !installed.allAccounts && !installed.followers.includes(name)) return `účet ${name} není v instalaci služby`;
  // Všechny účty přihlášení (§27 bod 4): bez kotvy výchozím účtem — zavřít jde i účet B, když propka zruší výchozí.
  const count = sessionAccounts.filter((item) => item === name).length;
  if (count === 0) return `přihlášení nevidí účet ${name}, pro který je služba nainstalovaná${sessionAccounts.length ? ` (vidí ${sessionAccounts.join(', ')})` : ''}`;
  if (count > 1) return `přihlášení vidí účet ${name} víckrát`;
  return null;
}

export interface InstallOptions {
  maxQuantity?: string; sl?: string; features?: string;
  /** „A,B“, `none` = žádní; bez volby = převzít předchozí. */ followers?: string;
  /** `all` = všechny účty přihlášení, `installed` = jen účet (+ followeři); bez volby = převzít předchozí (§26). */ accounts?: string;
}
export type InstallPlan = { ok: true; config: TradingConfig; changes: string[]; riskChanged: boolean } | { ok: false; problem: string };

/**
 * Cílová konfigurace instalace: převezme OVĚŘENOU předchozí konfiguraci a změní jen výslovně zadané volby (Codex
 * 29. 11., 3. kolo, P2: opětovné spuštění bez parametrů dřív přepsalo strop 1 na výchozí 3). Celá cílová konfigurace
 * se ověří stejným validátorem jako ve službě — ještě PŘED předáním běžící služby. `riskChanged` = první instalace,
 * neplatná předchozí, nebo změna účtu, stropu, SL či funkcí (instalátor pak chce potvrzení člověkem).
 */
export function planInstallConfig(input: { previousRaw: unknown; system: string; user: string; account: string; commit: string; options: InstallOptions }): InstallPlan {
  const previous = input.previousRaw === null || input.previousRaw === undefined ? null : parseTradingConfig(input.previousRaw, { system: input.system, user: input.user });
  const base = previous?.ok ? previous.config : null;
  let maxQuantity: number | 'rms' = base?.maxQuantity ?? 3;
  if (input.options.maxQuantity !== undefined) {
    const value = input.options.maxQuantity;
    if (value === 'rms') maxQuantity = 'rms';
    else if (/^\d{1,4}$/.test(value) && Number(value) >= 1 && Number(value) <= 1_000) maxQuantity = Number(value);
    else return { ok: false, problem: '--max-quantity: číslo 1–1000 nebo rms' };
  }
  let requireStop = base?.requireStop ?? true;
  if (input.options.sl !== undefined) {
    if (input.options.sl !== 'povinny' && input.options.sl !== 'nepovinny') return { ok: false, problem: '--sl: povinny nebo nepovinny' };
    requireStop = input.options.sl === 'povinny';
  }
  let features: Record<string, boolean> = { ...(base?.features ?? NO_FEATURES) };
  if (input.options.features !== undefined) {
    // Výslovný seznam nahradí celý stav funkcí; `none` = všechny vypnout.
    features = { ...NO_FEATURES };
    for (const name of input.options.features === 'none' ? [] : input.options.features.split(',').filter(Boolean)) {
      if (!Object.prototype.hasOwnProperty.call(NO_FEATURES, name)) return { ok: false, problem: `neznámá funkce „${name}“ (známé: ${Object.keys(NO_FEATURES).join(', ')}, nebo none)` };
      features[name] = true;
    }
  }
  let followers: string[] = base && base.account === input.account ? base.followers : [];
  if (input.options.followers !== undefined) {
    const parsedFollowers = input.options.followers === 'none' ? { ok: true as const, followers: [] } : parseFollowers(input.options.followers, input.account);
    if (parsedFollowers.ok === false) return { ok: false, problem: `--followers: ${parsedFollowers.problem}` };
    followers = parsedFollowers.followers;
  }
  let allAccounts = base?.allAccounts ?? false;
  if (input.options.accounts !== undefined) {
    if (input.options.accounts !== 'all' && input.options.accounts !== 'installed') return { ok: false, problem: '--accounts: all nebo installed' };
    allAccounts = input.options.accounts === 'all';
  }
  if (allAccounts && input.options.followers !== undefined && input.options.followers !== 'none') return { ok: false, problem: 'všechny účty přihlášení a seznam followerů najednou nejdou (LUCID_FOLLOWERS z lucid.env odeber)' };
  if (allAccounts) followers = [];
  const raw = { version: 1, system: input.system, user: input.user, account: input.account, followers, allAccounts, maxQuantity, requireStop, features, installedCommit: input.commit };
  const parsed = parseTradingConfig(raw, { system: input.system, user: input.user });
  if (parsed.ok === false) return { ok: false, problem: parsed.problem };
  const config = parsed.config;
  if (features.bareAdd && !config.features.bareAdd) return { ok: false, problem: 'bareAdd jde jen s --sl nepovinny' };
  if (features.stopAdd && !config.features.stopAdd) return { ok: false, problem: 'stopAdd jde jen s --sl nepovinny' };
  const changes: string[] = [];
  if (!previous) changes.push('první instalace');
  else if (!base) changes.push('předchozí konfigurace je neplatná — počítám od výchozích hodnot');
  const fmtMax = (value: number | 'rms') => (value === 'rms' ? 'podle RMS' : `${value} ks`);
  const fmtFeatures = (value: TradingFeatures) => Object.entries(value).filter(([, on]) => on).map(([name]) => name).join(', ') || 'žádné';
  if (base && base.account !== config.account) changes.push(`účet ${base.account} → ${config.account}`);
  if (base && base.maxQuantity !== config.maxQuantity) changes.push(`strop ${fmtMax(base.maxQuantity)} → ${fmtMax(config.maxQuantity)}`);
  if (base && base.requireStop !== config.requireStop) changes.push(`SL ${base.requireStop ? 'povinný' : 'nepovinný'} → ${config.requireStop ? 'povinný' : 'nepovinný'}`);
  if (base && fmtFeatures(base.features) !== fmtFeatures(config.features)) changes.push(`funkce ${fmtFeatures(base.features)} → ${fmtFeatures(config.features)}`);
  if (base && base.allAccounts !== config.allAccounts) changes.push(config.allAccounts ? 'obchod na všech účtech přihlášení (i nově koupených)' : 'obchod jen na nainstalovaném účtu');
  if (base && !sameSet(base.followers, config.followers)) changes.push(`followeři ${base.followers.join(', ') || 'žádní'} → ${config.followers.join(', ') || 'žádní'}`);
  const riskChanged = changes.length > 0;
  if (base && base.installedCommit !== config.installedCommit) changes.push(`kód ${base.installedCommit.slice(0, 8)} → ${config.installedCommit.slice(0, 8)}`);
  return { ok: true, config, changes, riskChanged };
}

/** Jednořádkový souhrn pro instalátor. */
export function describeConfig(config: TradingConfig): string {
  const features = Object.entries(config.features).filter(([, on]) => on).map(([name]) => name).join(', ') || 'žádné';
  return `${config.allAccounts ? `všechny účty přihlášení (výchozí ${config.account})` : `účet ${config.account}`}${config.followers.length ? ` · followeři kopírky ${config.followers.join(', ')}` : ''} · strop ${config.maxQuantity === 'rms' ? 'podle RMS' : `${config.maxQuantity} ks`} · SL ${config.requireStop ? 'povinný' : 'nepovinný'} · neověřené funkce: ${features} · kód ${config.installedCommit.slice(0, 8)}`;
}

/**
 * Přísná čtečka lucid.env (Codex 29. 11., 4.–7. kolo): povolený je JEN tvar, u kterého zsh `source` a tahle čtečka dají
 * stejný výsledek — prázdný řádek, komentář `#…`, nebo `[export ]JMÉNO=hodnota` s hodnotou z bezpečných znaků (volitelně
 * v uvozovkách). Cokoli jiného (víc přiřazení, `&&`, `;`, `$`, zpětné uvozovky, opakované jméno) = celý soubor neplatný
 * → identita nejde určit → žádný zápis k brokerovi; instalátor odmítne pokračovat.
 */
export type LucidEnv = { ok: true; values: Record<string, string> } | { ok: false; problem: string };
export function parseLucidEnv(content: string): LucidEnv {
  const values: Record<string, string> = {};
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line === '' || line.startsWith('#')) continue;
    // Koncový komentář po mezeře (`JMÉNO=hodnota # pozn.`) zsh bere stejně — povolený (Codex 8. kolo).
    const match = /^(?:export[ \t]+)?([A-Z_][A-Z0-9_]*)=(?:"([A-Za-z0-9@._+\-/, ]*)"|'([A-Za-z0-9@._+\-/, ]*)'|([A-Za-z0-9@._+\-/,]*))(?:[ \t]+#.*)?$/.exec(line);
    if (!match) return { ok: false, problem: `lucid.env: řádek ${i + 1} má nepodporovaný tvar (jen JMÉNO=hodnota, bez víc příkazů na řádku)` };
    if (Object.prototype.hasOwnProperty.call(values, match[1])) return { ok: false, problem: `lucid.env: ${match[1]} je přiřazený víckrát` };
    values[match[1]] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return { ok: true, values };
}

/** Hodnota z lucid.env (přísně); neplatný soubor nebo prázdná hodnota = null. */
export function envValue(content: string, name: string): string | null {
  const parsed = parseLucidEnv(content);
  return parsed.ok && parsed.values[name] ? parsed.values[name] : null;
}

/** Jak dlouho platí uložený seznam účtů přihlášení pro volbu výchozího účtu před přihlášením. */
export const KNOWN_ACCOUNTS_MAX_AGE_MS = 14 * 24 * 3_600_000;

export type DefaultAccountReason = 'chosen' | 'leader' | 'only' | 'last-traded';
export const DEFAULT_ACCOUNT_REASON: Record<DefaultAccountReason, string> = {
  chosen: 'vybraný v appce', leader: 'leader skupiny kopírky', only: 'jediný účet přihlášení', 'last-traded': 'poslední obchodovaný účet',
};

/**
 * Výchozí účet služby se všemi účty přihlášení (8. 12. 2026, rozhodnutí Filipa: účty se točí, služba má fungovat sama).
 * Nainstalovaný účet platí, dokud ho poslední přihlášení vidělo. Když ho propka z přihlášení odebrala (spálený / zrušený
 * účet), výchozím se stane první, co jde (rozšířeno 1. 1. 2027, rozhodnutí Filipa): účet vybraný v appce, leader skupiny
 * kopírky (v pořadí skupin), jediný účet přihlášení, poslední obchodovaný účet. Nikdy „první z víc účtů“ — ten může být
 * nově koupený (critic 1. 12., nález 1): pak zůstává nainstalovaný účet, `ask` = účty, ze kterých má vybrat člověk.
 * Bez čerstvého seznamu účtů beze změny. Jen kotva pohledu: žádný obchod, skupinu kopírky ani riziko nemění.
 */
export function resolveDefaultAccount(input: {
  installed: string;
  known: { accounts: readonly string[]; at: number } | null;
  leaders: readonly string[];
  /** Účet, který člověk vybral v appce (platí jen, když nainstalovaný chybí). */
  chosen?: string | null;
  /** Obchodované účty od posledního. */
  traded?: readonly string[];
  now: number;
}): { account: string; replaced: boolean; reason?: DefaultAccountReason; ask?: string[] } {
  const known = input.known;
  const keep = { account: input.installed, replaced: false };
  if (!known || !Number.isFinite(known.at) || input.now - known.at > KNOWN_ACCOUNTS_MAX_AGE_MS || known.accounts.length === 0) return keep;
  if (known.accounts.includes(input.installed)) return keep;
  const visible = known.accounts.filter((name, _index, all) => all.filter((item) => item === name).length === 1);
  const pick = (names: readonly string[]): string | undefined => names.find((name) => visible.includes(name));
  const options: Array<[DefaultAccountReason, string | undefined]> = [
    ['chosen', input.chosen ? pick([input.chosen]) : undefined],
    ['leader', pick(input.leaders)],
    ['only', known.accounts.length === 1 ? visible[0] : undefined],
    ['last-traded', pick(input.traded ?? [])],
  ];
  for (const [reason, account] of options) if (account) return { account, replaced: true, reason };
  return visible.length > 1 ? { ...keep, ask: visible } : keep;
}

/** Účty ze záznamu obchodů (jeden JSON na řádek) od posledního zavřeného obchodu; vadné řádky se přeskočí. */
export function tradedAccounts(jsonl: string, system: string): string[] {
  const last = new Map<string, number>();
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as { system?: unknown; account?: unknown; closedAt?: unknown } | null;
      if (!row || row.system !== system || typeof row.account !== 'string' || typeof row.closedAt !== 'number' || !Number.isFinite(row.closedAt)) continue;
      last.set(row.account, Math.max(last.get(row.account) ?? 0, row.closedAt));
    } catch { /* nedopsaný řádek */ }
  }
  return [...last].sort((a, b) => b[1] - a[1]).map(([account]) => account);
}

/** Seznam účtů přihlášení uložený službou (null = chybí nebo je neplatný). */
export function parseKnownAccounts(raw: unknown): { accounts: string[]; at: number } | null {
  const value = raw as { accounts?: unknown; at?: unknown } | null;
  if (!value || !Array.isArray(value.accounts) || !value.accounts.every((item) => typeof item === 'string') || typeof value.at !== 'number') return null;
  return { accounts: value.accounts as string[], at: value.at };
}

/** Leadeři skupin kopírky z jejího trvalého stavu, v pořadí skupin (neplatný stav = žádní). */
export function copierLeaders(raw: unknown): string[] {
  const groups = (raw as { groups?: unknown } | null)?.groups;
  if (!Array.isArray(groups)) return [];
  return groups.map((group) => (group as { leader?: unknown } | null)?.leader).filter((name): name is string => typeof name === 'string' && name.length > 0);
}
