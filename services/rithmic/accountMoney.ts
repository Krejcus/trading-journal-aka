/**
 * Peníze účtu z Rithmicu pro LIVE lištu (3. 12. 2026) — JEN ZOBRAZENÍ (INV-UI-01/03): nic z toho neautorizuje příkaz,
 * nevstupuje do brány vstupu, kopírky ani day locku.
 *
 * Co posílá Lucid (diagnostika 3. 12., `[rithmic-diag]`):
 * - poplatky: sazba je v RMS po produktu (306 `commission_fill_rate`, MNQ 0,50 · NQ 1,75 USD za vyplněný kus);
 *   vyplněné kusy dne posílá 450 po instrumentu (`fill_buy_qty`, `fill_sell_qty`, `product_code`) → poplatky =
 *   Σ kusy × sazba produktu. Ověřeno z logu 3. 12. (5. 12. 2026): TEST012 92 kusů × 0,50 = 46,00 = Lucidem posílané
 *   `rms_account_commission` (451) a `closed_position_pnl` 434,50 − 46 = `day_closed_pnl` 388,50. Pole
 *   `rms_account_commission` se plní průběžně, jen v prvním snímku po startu chybí — proto výpočet ze sazeb.
 * - hotovost: `cash_on_hand` je ranní hotovost; při přechodu dne (~22:45 UTC) do ní Lucid připíše čistý výsledek
 *   (uzavřený − poplatky), ověřeno 3.→4. 12. na 4 účtech. Ve 23:05 UTC posune `min_account_balance` (trailing MLL).
 *   Zůstatek bez pozice = hotovost + uzavřený − poplatky tedy platí celý den (`lib/rithmicAccountMoney.ts`);
 * - MLL: `min_account_balance` (451) = hranice likvidace, `cash_on_hand` = hotovost bez otevřené pozice;
 * - DLL: `loss_limit` (seznam účtů 302 / RMS 304).
 */

export interface SymbolFills {
  /** Kód produktu z Rithmicu (MNQ, NQ…); prázdný = dopočet ze symbolu. */
  product: string;
  /** Vyplněné kusy dne (nákup + prodej). */
  filled: number;
}

/** Kód produktu ze symbolu kontraktu („MNQZ6“ → „MNQ“, „NQH27“ → „NQ“); neznámý tvar = celý symbol. */
export function productOfSymbol(symbol: string): string {
  const match = /^([A-Z0-9]+?)[FGHJKMNQUVXZ]\d{1,2}$/.exec(symbol.trim().toUpperCase());
  return match ? match[1] : symbol.trim().toUpperCase();
}

/**
 * Poplatky dne v USD. `null` = nejde spočítat poctivě (u produktu s vyplněním chybí sazba) — lišta pak ukáže P&L
 * bez poplatků a řekne to, nikdy netipuje nulu. Bez vyplnění = 0.
 * `rates` = sazby účtu (306); `fallbackRates` = sazby jiného účtu téhož přihlášení (stejná propka), když tenhle
 * účet RMS ještě nečetl (rozpočet dotazů — ostatní účty se čtou jen výjimečně).
 */
export function accountFees(
  fills: readonly SymbolFills[],
  rates: ReadonlyMap<string, number> | null | undefined,
  fallbackRates?: ReadonlyMap<string, number> | null,
): number | null {
  let total = 0;
  for (const item of fills) {
    if (!(item.filled > 0)) continue;
    const product = item.product || '';
    const rate = rates?.get(product) ?? fallbackRates?.get(product);
    if (rate === undefined || !Number.isFinite(rate) || rate < 0) return null;
    total += item.filled * rate;
  }
  return Math.round(total * 100) / 100;
}

/** Sazby poplatků z řádků RMS 306 (`product_code` → `commission_fill_rate`); neplatné řádky se přeskočí. */
export function commissionRates(rows: ReadonlyArray<Record<string, unknown>>): Map<string, number> {
  const out = new Map<string, number>();
  for (const row of rows) {
    const product = typeof row.product_code === 'string' ? row.product_code.trim().toUpperCase() : '';
    const raw = row.commission_fill_rate;
    const rate = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
    if (product && Number.isFinite(rate) && rate >= 0) out.set(product, rate);
  }
  return out;
}

/** Kladné číslo z pole Rithmicu (text nebo číslo); jinak null. */
export function positiveAmount(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
