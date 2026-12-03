/**
 * Peníze účtu Rithmicu pro zobrazení (lišta LIVE i záložka Kopírka, 3. 12. 2026) — JEN ZOBRAZENÍ (INV-UI-01/03):
 * nic z toho nepovoluje příkaz, nevstupuje do bran vstupu, kopírky ani day locku.
 *
 * Služba posílá u každého účtu přihlášení: uzavřený P&L dne (`closed_position_pnl`, BEZ poplatků), poplatky dne
 * (sazba RMS × vyplněné kusy), hotovost bez pozice (`cash_on_hand`), hranici likvidace (`min_account_balance`)
 * a denní limit (`loss_limit`). Lucid ukazuje P&L po poplatcích (2. 12.: −1220 proti −1184 bez nich).
 */

/** Účet, jak ho posílá služba (strukturálně shodné s `RithmicServiceAccount` / `RithmicServiceAccountInfo`). */
export interface RithmicMoneySource {
  closedPnl: number | null;
  fees?: number | null;
  cash?: number | null;
  minBalance?: number | null;
  lossLimit?: number | null;
}

/**
 * Obsahuje `cash_on_hand` od Lucidu už poplatky dne? Neověřeno (Rithmic `rms_account_commission` neposílá,
 * poplatky dopočítáváme ze sazby). Do ověření se odečítají — rezerva MLL i zůstatek vyjdou spíš menší než větší.
 */
export const RITHMIC_CASH_INCLUDES_FEES = false;

export interface RithmicMoney {
  /** Realizovaný P&L dne PO poplatcích; bez známých poplatků = bez nich; null = neznámý. */
  realizedToday: number | null;
  /** Poplatky dne odečtené v `realizedToday`; null = neznámé (pak odečtené nejsou). */
  feesToday: number | null;
  /** Denní limit ztráty (DLL); null = neznámý. */
  dailyLossLimit: number | null;
  /** Rezerva do hranice likvidace (MLL) BEZ otevřené pozice; null = neznámá. */
  maxLossLeft: number | null;
  /** Zůstatek bez otevřené pozice (hotovost, po poplatcích); null = neznámý. */
  balance: number | null;
}

const num = (value: number | null | undefined): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const cents = (value: number) => Math.round(value * 100) / 100;

/** Neznámá hodnota zůstane null — nikdy se nenahrazuje nulou. */
export function rithmicMoneyOf(item: RithmicMoneySource): RithmicMoney {
  const closed = num(item.closedPnl);
  const fees = num(item.fees);
  const cash = num(item.cash);
  const floor = num(item.minBalance);
  const loss = num(item.lossLimit);
  const feesOut = RITHMIC_CASH_INCLUDES_FEES ? 0 : fees;
  return {
    realizedToday: closed === null ? null : fees === null ? closed : cents(closed - fees),
    feesToday: closed !== null && fees !== null ? fees : null,
    dailyLossLimit: loss !== null && loss > 0 ? loss : null,
    maxLossLeft: cash !== null && floor !== null && floor > 0 && feesOut !== null ? cents(cash - floor - feesOut) : null,
    balance: cash !== null && feesOut !== null ? cents(cash - feesOut) : null,
  };
}
