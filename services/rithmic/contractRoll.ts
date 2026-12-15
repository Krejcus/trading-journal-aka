/**
 * Výběr hlavního (likvidního) čtvrtletního kontraktu podle kalendáře rolování CME.
 *
 * Rithmic na dotaz „front month“ vrací kontrakt až do jeho expirace (14. 12. 2026 ještě MNQZ6, i když se objem
 * přesunul na MNQH7 už 10. 12.). Graf a obchod pak stály na dožívajícím kontraktu o stovky bodů vedle TradingView.
 * CME u akciových indexů roluje 8 dní před expirací (čtvrtek před 3. pátkem čtvrtletního měsíce).
 *
 * Čistá funkce: nic nečte ani nezapisuje. O tom, jestli kontrakt existuje, rozhoduje volající (reference data).
 */
const QUARTER_CODES: Record<number, string> = { 3: 'H', 6: 'M', 9: 'U', 12: 'Z' };
const CODE_MONTH: Record<string, number> = { H: 3, M: 6, U: 9, Z: 12 };
const DAY_MS = 86_400_000;
export const ROLL_DAYS_BEFORE_EXPIRY = 8;

const thirdFridayMs = (year: number, month: number): number => {
  const first = new Date(Date.UTC(year, month - 1, 1));
  return Date.UTC(year, month - 1, 1 + ((5 - first.getUTCDay() + 7) % 7) + 14);
};

/** Začátek dne rolování (00:00 UTC čtvrtka 8 dní před 3. pátkem). */
export function rollStartMs(year: number, month: number): number {
  return thirdFridayMs(year, month) - ROLL_DAYS_BEFORE_EXPIRY * DAY_MS;
}

/** Hlavní čtvrtletní kontrakt kořene `root` v čase `nowMs` podle kalendáře rolování. */
export function calendarFrontContract(root: string, nowMs: number): string {
  const d = new Date(nowMs);
  for (let k = 0; k < 6; k += 1) {
    const total = d.getUTCFullYear() * 12 + d.getUTCMonth() + k;
    const year = Math.floor(total / 12);
    const month = (total % 12) + 1;
    if (!QUARTER_CODES[month]) continue;
    if (nowMs < rollStartMs(year, month)) return `${root}${QUARTER_CODES[month]}${year % 10}`;
  }
  throw new Error(`kontrakt ${root} pro ${new Date(nowMs).toISOString()} nenalezen`);
}

/** Expirace (3. pátek) kontraktu `ROOT+kód+číslice roku`; rok se doplní k nejbližšímu ne dřív než loni. */
function expiryOf(contract: string, root: string, nowMs: number): number | null {
  const m = new RegExp(`^${root}([HMUZ])(\\d)$`).exec(contract);
  if (!m) return null;
  const nowYear = new Date(nowMs).getUTCFullYear();
  let year = nowYear - (nowYear % 10) + Number(m[2]);
  if (year < nowYear - 1) year += 10;
  return thirdFridayMs(year, CODE_MONTH[m[1]]);
}

export interface ContractChoice {
  contract: string;
  /** Kalendář rolování posunul kontrakt dál než Rithmic. */
  rolled: boolean;
}

/**
 * Kontrakt pro službu: kontrakt Rithmicu, jen když je po dni rolování, tak následující čtvrtletní.
 * Nikdy nejde zpět na dřívější kontrakt, než vrátil Rithmic, a neznámý tvar nechá beze změny.
 */
export function chooseFrontContract(root: string, rithmicFront: string, nowMs: number): ContractChoice {
  const calendar = calendarFrontContract(root, nowMs);
  if (calendar === rithmicFront) return { contract: rithmicFront, rolled: false };
  const rithmicExpiry = expiryOf(rithmicFront, root, nowMs);
  // Jen bezprostředně následující čtvrtletí (chybné hodiny o rok napřed nesmí skočit na nelikvidní kontrakt).
  if (rithmicExpiry === null || calendar !== nextQuarter(root, rithmicFront, nowMs)) return { contract: rithmicFront, rolled: false };
  return { contract: calendar, rolled: true };
}

/** Následující čtvrtletní kontrakt (MNQZ6 → MNQH7), nebo null pro neznámý tvar. */
export function nextQuarter(root: string, contract: string, nowMs: number): string | null {
  const expiry = expiryOf(contract, root, nowMs);
  if (expiry === null) return null;
  const d = new Date(expiry);
  const total = d.getUTCFullYear() * 12 + d.getUTCMonth() + 3;
  const year = Math.floor(total / 12);
  return `${root}${QUARTER_CODES[(total % 12) + 1]}${year % 10}`;
}

export const isContractOf = (root: string, contract: unknown): contract is string =>
  typeof contract === 'string' && new RegExp(`^${root}[HMUZ]\\d$`).test(contract);

/**
 * Kontrakt pro start služby (pořadí kandidátů; volající bere první, který Rithmic zná, jinak `fallback`).
 * Po nečistém konci minulého běhu platí kontrakt minulého běhu — na něm může zůstat pozice, kterou by služba
 * na jiném kontraktu neviděla ani nezavřela (critic 15. 12.). Neznámý minulý kontrakt = žádné rolování.
 */
export function startContractCandidates(input: { root: string; rithmicFront: string; nowMs: number; previousUnclean: boolean; lastContract: unknown }): { candidates: string[]; fallback: string; reason: string; pinned: boolean } {
  const { root, rithmicFront, nowMs } = input;
  if (input.previousUnclean) {
    // Jen front od Rithmicu nebo jeho následující čtvrtletí (starý zapomenutý záznam nesmí připnout vypršený kontrakt).
    if (isContractOf(root, input.lastContract) && input.lastContract !== rithmicFront && input.lastContract === nextQuarter(root, rithmicFront, nowMs)) {
      return { candidates: [input.lastContract], fallback: rithmicFront, reason: `minulý běh neskončil čistě — zůstávám na kontraktu minulého běhu ${input.lastContract}`, pinned: true };
    }
    return { candidates: [], fallback: rithmicFront, reason: 'minulý běh neskončil čistě — bez rolování', pinned: false };
  }
  const choice = chooseFrontContract(root, rithmicFront, nowMs);
  return choice.rolled
    ? { candidates: [choice.contract], fallback: rithmicFront, reason: `Rithmic vrátil ${rithmicFront}, po dni rolování beru ${choice.contract}`, pinned: false }
    : { candidates: [], fallback: rithmicFront, reason: '', pinned: false };
}

/** Pokus o restart kvůli rolování se opakuje nejdřív po této době (start nový kontrakt nevzal → žádná smyčka). */
export const ROLL_RETRY_MS = 6 * 3_600_000;

/** Americká hlavní seance (s rezervou na letní čas): tehdy se služba kvůli rolování sama nerestartuje. */
export function inUsCashSession(nowMs: number): boolean {
  const d = new Date(nowMs);
  const day = d.getUTCDay();
  if (day === 0 || day === 6) return false;
  const minutes = d.getUTCHours() * 60 + d.getUTCMinutes();
  return minutes >= 13 * 60 && minutes < 21 * 60 + 15;
}

/**
 * Má se běžící služba restartovat na další kontrakt? Vrací cílový kontrakt, nebo null.
 * Klid účtů posuzuje volající (těsně před restartem znovu).
 */
export function rollRestartTarget(input: { root: string; current: string; nowMs: number; previousUnclean: boolean; lastAttempt: { to?: unknown; at?: unknown } | null }): string | null {
  if (input.previousUnclean) return null; // start by nerolovat → restart by se točil dokola
  if (inUsCashSession(input.nowMs)) return null;
  const choice = chooseFrontContract(input.root, input.current, input.nowMs);
  if (!choice.rolled) return null;
  const at = typeof input.lastAttempt?.at === 'number' ? input.lastAttempt.at : null;
  if (input.lastAttempt?.to === choice.contract && at !== null && input.nowMs - at >= 0 && input.nowMs - at < ROLL_RETRY_MS) return null;
  return choice.contract;
}
