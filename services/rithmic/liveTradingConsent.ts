/**
 * Souhlas s obchodováním na SKUTEČNÉM systému Rithmicu (ne Rithmic Test).
 *
 * Výchozí stav je VYPNUTO: bez platného souhlasu jde jiný systém spustit jen pro čtení. Souhlas je soubor,
 * který vytvoří člověk u klávesnice (scripts/rithmic/grantLiveTrading.ts — chce terminál a opsání věty
 * s číslem účtu), platí jen pro jeden systém + uživatele + účet a jen omezenou dobu. Smazání souboru
 * = okamžité vypnutí nových vstupů. Vypršení ani smazání NIKDY nebrání zavření, rušení a správě ochrany.
 */
export interface LiveTradingConsent {
  version: 1 | 2 | 3;
  system: string;
  user: string;
  /** Účet, který služba obchoduje z grafu (u verze 3 leader kopírky; musí být i v `accounts`). */
  account: string;
  /**
   * Jen verze 3 (kopírka, 29. 11. 2026): VŠECHNY účty přihlášení, na kterých smí služba obchodovat
   * (graf + followeři kopírky). Věta pak obsahuje všechny účty. Účet přihlášení mimo seznam se neobchoduje.
   */
  accounts?: string[];
  grantedAt: number;
  expiresAt: number;
  /** Strop kusů na příkaz i na pozici (nejvýš LIVE_CONSENT_MAX_QUANTITY). */
  maxQuantity: number | 'rms';
  /** Každý vstup musí nést SL (serverová ochrana). */
  requireStop: boolean;
  /** Věta, kterou člověk opsal — musí odpovídat `liveConsentPhrase(account)`. */
  phrase: string;
}

export const LIVE_CONSENT_MAX_HOURS = 24;
export const LIVE_CONSENT_MAX_QUANTITY = 2;
export const liveConsentPhrase = (account: string | readonly string[]): string => `OBCHODOVAT ${typeof account === 'string' ? account : account.join(' ')}`;
export const LIVE_CONSENT_MAX_ACCOUNTS = 20;

export interface LiveConsentContext {
  system: string;
  user: string;
  /** Všechny účty přihlášení. */
  accounts: readonly string[];
  now: number;
  /**
   * Účet, pro který se souhlas ověřuje (kopírka: follower). Bez něj = účet grafu (`consent.account`) a
   * u verze 1/2 musí mít přihlášení právě jeden účet.
   */
  account?: string;
}

/** Účty, na kterých souhlas dovoluje obchodovat (verze 1/2 jeden, verze 3 seznam). Neplatný souhlas = []. */
export function liveConsentAccounts(value: unknown): string[] {
  if (!value || typeof value !== 'object') return [];
  const consent = value as Partial<LiveTradingConsent>;
  if (consent.version === 3) return Array.isArray(consent.accounts) ? consent.accounts.filter((item): item is string => typeof item === 'string') : [];
  return typeof consent.account === 'string' ? [consent.account] : [];
}

/** `null` = souhlas platí pro tento systém, uživatele a účet. Jinak důvod, proč ne (česky, pro obsluhu). */
export function liveTradingConsentProblem(value: unknown, context: LiveConsentContext): string | null {
  if (context.system === 'Rithmic Test') return 'souhlas se týká jen skutečných systémů — Rithmic Test ho nepotřebuje';
  if (!value || typeof value !== 'object') return 'souhlas s obchodováním na skutečném účtu chybí';
  const consent = value as Partial<LiveTradingConsent>;
  if (consent.version !== 1 && consent.version !== 2 && consent.version !== 3) return 'souhlas má neznámou verzi';
  const text = (item: unknown): item is string => typeof item === 'string' && item.length > 0 && item.length <= 120;
  if (!text(consent.system) || !text(consent.user) || !text(consent.account) || !text(consent.phrase)) return 'souhlas je neúplný';
  if (consent.system !== context.system) return `souhlas je pro systém „${consent.system}", běží „${context.system}"`;
  if (consent.user !== context.user) return 'souhlas je pro jiného uživatele Rithmicu';
  if (consent.version === 3) {
    // Víc účtů (kopírka): seznam bez duplicit, účet grafu v něm, každý účet seznamu v přihlášení, věta se všemi.
    const list = consent.accounts;
    if (!Array.isArray(list) || list.length < 1 || list.length > LIVE_CONSENT_MAX_ACCOUNTS || !list.every(text) || new Set(list).size !== list.length) return 'souhlas má neplatný seznam účtů';
    if (!list.includes(consent.account)) return 'účet grafu není v seznamu účtů souhlasu';
    const missing = list.filter((item) => !context.accounts.includes(item));
    if (missing.length > 0) return `přihlášení nevidí účet ${missing.join(', ')} ze souhlasu`;
    const target = context.account ?? consent.account;
    if (!list.includes(target)) return `souhlas neplatí pro účet ${target}`;
    if (!context.accounts.includes(target)) return 'souhlas je pro jiný účet';
    if (consent.phrase !== liveConsentPhrase(list)) return 'souhlas nemá opsanou větu se všemi účty';
  } else {
    // Jeden účet na přihlášení: služba obchoduje vždy první účet, víc účtů by znamenalo nejistotu, který to je.
    if (context.accounts.length !== 1) return `přihlášení má ${context.accounts.length} účtů — obchodování na skutečném systému jde jen s jedním (víc účtů = souhlas verze 3)`;
    if (context.accounts[0] !== consent.account) return 'souhlas je pro jiný účet';
    if (context.account !== undefined && context.account !== consent.account) return `souhlas neplatí pro účet ${context.account}`;
    if (consent.phrase !== liveConsentPhrase(consent.account)) return 'souhlas nemá opsanou větu s číslem účtu';
  }
  const finite = (item: unknown): item is number => typeof item === 'number' && Number.isFinite(item);
  if (!finite(consent.grantedAt) || !finite(consent.expiresAt)) return 'souhlas nemá platnost';
  if (consent.grantedAt > context.now + 60_000) return 'souhlas je vydaný v budoucnosti (hodiny?)';
  if (consent.expiresAt - consent.grantedAt > LIVE_CONSENT_MAX_HOURS * 3_600_000 || consent.expiresAt <= consent.grantedAt) return `souhlas smí platit nejvýš ${LIVE_CONSENT_MAX_HOURS} hodin`;
  if (context.now >= consent.expiresAt) return 'souhlas vypršel — vydej nový (scripts/rithmic/grantLiveTrading.ts)';
  if (!((consent.version === 2 || consent.version === 3) && consent.maxQuantity === 'rms')) {
    const max = consent.maxQuantity;
    if (typeof max !== 'number' || !Number.isSafeInteger(max) || max < 1 || max > (consent.version === 1 ? LIVE_CONSENT_MAX_QUANTITY : 2_147_483_647)) return 'souhlas má neplatný strop kusů';
  }
  if (typeof consent.requireStop !== 'boolean') return 'souhlas neříká, jestli je SL povinný';
  return null;
}
