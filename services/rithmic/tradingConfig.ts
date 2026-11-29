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
