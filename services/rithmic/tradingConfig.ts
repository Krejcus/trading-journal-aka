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
}

export interface TradingConfig {
  version: 1;
  system: string;
  user: string;
  /** Přesné jméno účtu u Rithmicu, na který se smí obchodovat. */
  account: string;
  /** Strop kusů na příkaz i na pozici; `"rms"` = jen limity propky. */
  maxQuantity: number | 'rms';
  requireStop: boolean;
  features: TradingFeatures;
  /** Commit, který instalátor nainstaloval (služba ho ověří — část E). */
  installedCommit: string;
}

export const NO_FEATURES: TradingFeatures = { pendingAdd: false, multiPairSwap: false, entrySplit: false, multiEntry: false, bareAdd: false };

export type TradingConfigResult = { ok: true; config: TradingConfig } | { ok: false; problem: string };

const text = (value: unknown, max = 120): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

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
  // Plný identifikátor commitu (40 nebo 64 znaků) — prefix by připustil jiný commit se stejným začátkem.
  if (!text(c.installedCommit, 64) || !/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(c.installedCommit)) return { ok: false, problem: 'konfigurace obchodu nemá platný nainstalovaný commit — spusť instalátor služby' };
  return { ok: true, config: { version: 1, system: c.system, user: c.user, account: c.account, maxQuantity: max, requireStop, features, installedCommit: c.installedCommit } };
}

/**
 * Proč teď nepustit nový vstup (null = smí). Účet se kontroluje proti AKTUÁLNÍ relaci (po startu i po každém obnovení
 * spojení): jiný jediný účet, žádný, nebo víc účtů = vstupy stojí (služba nekončí).
 */
export function tradingProblem(input: { config: TradingConfigResult; halt: string | null; accounts: readonly string[] }): string | null {
  if (input.halt !== null) return input.halt;
  const parsed = input.config;
  if (parsed.ok === false) return parsed.problem;
  if (input.accounts.length === 0) return 'služba nevidí žádný účet — nové vstupy stojí';
  if (input.accounts.length > 1) return `přihlášení má ${input.accounts.length} účtů — služba zatím obchoduje jen s jedním`;
  if (input.accounts[0] !== parsed.config.account) return `přihlášení vidí účet ${input.accounts[0]}, služba je nainstalovaná pro ${parsed.config.account} — nové vstupy stojí`;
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
export function installedAccountOf(raw: unknown, envAccount: string | null | { ambiguous: true }): { account: string } | { problem: string } {
  // Dvojí přiřazení účtu v lucid.env = nikdy „jako by nebylo“ — blokuje každý zápis (Codex 29. 11., 6. kolo, P1-2).
  if (envAccount && typeof envAccount === 'object') return { problem: 'lucid.env je neplatný nebo dvojznačný (viz instalátor) — identitu účtu nejde určit' };
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).account : undefined;
  const fromConfig = text(value) ? value : null;
  const fromEnv = typeof envAccount === 'string' && envAccount.length <= 120 ? envAccount : null;
  if (!fromConfig && !fromEnv) return { problem: 'nainstalovaný účet nejde zjistit (konfigurace ani lucid.env)' };
  if (fromConfig && fromEnv && fromConfig !== fromEnv) return { problem: `konfigurace služby (${fromConfig}) a lucid.env (${fromEnv}) uvádějí jiný účet — spusť instalátor` };
  return { account: (fromConfig ?? fromEnv) as string };
}

/** Smí služba na tento účet relace cokoli zapsat (i zavřít)? Jen přesně jeden účet relace = nainstalovaný. */
export function accountWriteProblem(installed: { account: string } | { problem: string }, sessionAccounts: readonly string[]): string | null {
  if ('problem' in installed) return installed.problem;
  if (sessionAccounts.length !== 1) return `přihlášení má ${sessionAccounts.length} účtů, služba je nainstalovaná pro ${installed.account}`;
  return sessionAccounts[0] === installed.account ? null : `přihlášení vidí účet ${sessionAccounts[0]}, služba je nainstalovaná pro ${installed.account}`;
}

export interface InstallOptions { maxQuantity?: string; sl?: string; features?: string }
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
  const raw = { version: 1, system: input.system, user: input.user, account: input.account, maxQuantity, requireStop, features, installedCommit: input.commit };
  const parsed = parseTradingConfig(raw, { system: input.system, user: input.user });
  if (parsed.ok === false) return { ok: false, problem: parsed.problem };
  const config = parsed.config;
  if (features.bareAdd && !config.features.bareAdd) return { ok: false, problem: 'bareAdd jde jen s --sl nepovinny' };
  const changes: string[] = [];
  if (!previous) changes.push('první instalace');
  else if (!base) changes.push('předchozí konfigurace je neplatná — počítám od výchozích hodnot');
  const fmtMax = (value: number | 'rms') => (value === 'rms' ? 'podle RMS' : `${value} ks`);
  const fmtFeatures = (value: TradingFeatures) => Object.entries(value).filter(([, on]) => on).map(([name]) => name).join(', ') || 'žádné';
  if (base && base.account !== config.account) changes.push(`účet ${base.account} → ${config.account}`);
  if (base && base.maxQuantity !== config.maxQuantity) changes.push(`strop ${fmtMax(base.maxQuantity)} → ${fmtMax(config.maxQuantity)}`);
  if (base && base.requireStop !== config.requireStop) changes.push(`SL ${base.requireStop ? 'povinný' : 'nepovinný'} → ${config.requireStop ? 'povinný' : 'nepovinný'}`);
  if (base && fmtFeatures(base.features) !== fmtFeatures(config.features)) changes.push(`funkce ${fmtFeatures(base.features)} → ${fmtFeatures(config.features)}`);
  const riskChanged = changes.length > 0;
  if (base && base.installedCommit !== config.installedCommit) changes.push(`kód ${base.installedCommit.slice(0, 8)} → ${config.installedCommit.slice(0, 8)}`);
  return { ok: true, config, changes, riskChanged };
}

/** Jednořádkový souhrn pro instalátor. */
export function describeConfig(config: TradingConfig): string {
  const features = Object.entries(config.features).filter(([, on]) => on).map(([name]) => name).join(', ') || 'žádné';
  return `účet ${config.account} · strop ${config.maxQuantity === 'rms' ? 'podle RMS' : `${config.maxQuantity} ks`} · SL ${config.requireStop ? 'povinný' : 'nepovinný'} · neověřené funkce: ${features} · kód ${config.installedCommit.slice(0, 8)}`;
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
    const match = /^(?:export[ \t]+)?([A-Z_][A-Z0-9_]*)=(?:"([A-Za-z0-9@._+\-/ ]*)"|'([A-Za-z0-9@._+\-/ ]*)'|([A-Za-z0-9@._+\-/]*))(?:[ \t]+#.*)?$/.exec(line);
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
