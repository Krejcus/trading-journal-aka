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
 * Ověřeno z `[rithmic-diag] pnl` 3. 12. 2026 (Lucid): `cash_on_hand` je RANNÍ hotovost — během dne se nemění;
 * `account_balance` = ranní hotovost + uzavřený P&L − poplatky + otevřený P&L (TEST015: 50 005,50 + 1 102,50 − 5 =
 * 51 103); `day_pnl` = uzavřený − poplatky + otevřený; `min_account_balance` (MLL) se během dne nemění.
 * Zůstatek bez pozice = ranní hotovost + realizované po poplatcích; rezerva MLL = zůstatek − hranice.
 */

export interface RithmicMoney {
  /** Realizovaný P&L dne PO poplatcích; bez známých poplatků = bez nich; null = neznámý. */
  realizedToday: number | null;
  /** Poplatky dne odečtené v `realizedToday`; null = neznámé (pak odečtené nejsou). */
  feesToday: number | null;
  /** Denní limit ztráty (DLL); null = neznámý. */
  dailyLossLimit: number | null;
  /** Rezerva do hranice likvidace (MLL) BEZ otevřené pozice; null = neznámá. */
  maxLossLeft: number | null;
  /** Zůstatek bez otevřené pozice (ranní hotovost + realizované dne po poplatcích); null = neznámý. */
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
  const realizedToday = closed === null ? null : fees === null ? closed : cents(closed - fees);
  // Bez známých poplatků by zůstatek i rezerva vyšly větší, než jsou — pak se neukazují (nikdy optimisticky).
  const balance = cash !== null && closed !== null && fees !== null ? cents(cash + closed - fees) : null;
  return {
    realizedToday,
    feesToday: closed !== null && fees !== null ? fees : null,
    dailyLossLimit: loss !== null && loss > 0 ? loss : null,
    maxLossLeft: balance !== null && floor !== null && floor > 0 ? cents(balance - floor) : null,
    balance,
  };
}

/**
 * Spálený účet (8. 12. 2026, Filip: „spálený účet mi v appce pořád svítí“): zůstatek bez pozice je na hranici likvidace
 * (MLL) nebo pod ní. JEN ZOBRAZENÍ — nic neblokuje ani nepovoluje; neznámá rezerva (chybí hotovost, hranice nebo
 * poplatky) = nespálený, nikdy se nehádá.
 */
export function rithmicAccountBlown(money: Pick<RithmicMoney, 'maxLossLeft'>): boolean {
  return money.maxLossLeft !== null && money.maxLossLeft <= 0;
}
