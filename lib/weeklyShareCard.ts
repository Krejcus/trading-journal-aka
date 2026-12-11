/**
 * Čisté pomocné funkce pro PNG kartu týdenního rekapu (components/insights/WeeklyShareCard.tsx).
 * Karta se jen stáhne lokálně — nic se neodesílá.
 */

/** Název staženého souboru podle pondělí týdne: `alphatrade-tyden-YYYY-MM-DD.png`. */
export function weeklyShareFileName(monday: string): string {
  const day = /^\d{4}-\d{2}-\d{2}/.test(monday) ? monday.slice(0, 10) : 'neznamy';
  return `alphatrade-tyden-${day}.png`;
}

/** Odstraní částky v $ z textu (např. tipů „Na příští týden“), když trader nechce sdílet peníze.
 *  „(−$300 za 3 obch.)“ → „(3 obch.)“, „2× (−$300) – …“ → „2× – …“. */
export function stripMoney(text: string): string {
  return text
    .replace(/[+−-]?\$\d[\d,]*(?:\.\d+)?(?:\s+za\s+)?/g, '')
    .replace(/\s*\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Součet R přes obchody se známým R (Ø R × počet obchodů s R); null bez R. */
export function totalR(avgR: number | null, rCoverage: number): number | null {
  return avgR === null || rCoverage <= 0 ? null : avgR * rCoverage;
}

/** R s českou desetinnou čárkou a znaménkem: +1,25R / −0,50R / –. */
export function fmtRShare(v: number | null, digits = 2): string {
  if (v === null || !Number.isFinite(v)) return '–';
  return `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(digits).replace('.', ',')}R`;
}
