/** Vymyšlený rok obchodování. Nejsou to skutečné obchody. */
export interface Trade { i: number; date: Date; pnl: number; r: number; setup: string; side: 'Long' | 'Short'; plan: boolean; equity: number; ghost: number; month: number }
export const START = 50000;
let seed = 20261;
const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const SETUPS = ['VWAP odraz', 'FVG retest', 'Proražení levelu', 'Deviace'];
export const trades: Trade[] = [];
{
  let equity = START, ghost = START; const day = new Date(2026, 0, 5);
  while (day < new Date(2026, 11, 24)) {
    const weekday = day.getDay();
    if (weekday > 0 && weekday < 6 && rand() < 0.66) {
      const month = day.getMonth(), rough = month === 2 || month === 7, plan = rand() > (rough ? 0.38 : 0.14), risk = 250 + Math.round(rand() * 5) * 50;
      const win = rand() < (plan ? (rough ? 0.44 : 0.56) : 0.24), r = win ? 0.8 + rand() * 1.9 : rand() < 0.1 ? 0 : -(plan ? 0.6 + rand() * 0.4 : 1 + rand() * 0.8), pnl = Math.round((risk * r) / 5) * 5;
      equity += pnl; if (plan) ghost += pnl;
      trades.push({ i: trades.length, date: new Date(day), pnl, r: pnl / risk, setup: SETUPS[Math.floor(rand() * 4)], side: rand() < 0.55 ? 'Long' : 'Short', plan, equity, ghost, month });
    }
    day.setDate(day.getDate() + 1);
  }
}
export const MONTHS = ['Leden', 'Únor', 'Březen', 'Duben', 'Květen', 'Červen', 'Červenec', 'Srpen', 'Září', 'Říjen', 'Listopad', 'Prosinec'];
export const count = trades.length;
export const money = (v: number) => `$${Math.round(Math.abs(v)).toLocaleString('en-US')}`;
export const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + money(v);
export const day = (d: Date) => `${d.getDate()}. ${d.getMonth() + 1}.`;
/** Hodnota řady v neceločíselném místě. */
export const at = (values: number[], p: number) => { const c = Math.max(0, Math.min(values.length - 1, p)), i = Math.min(values.length - 2, Math.floor(c)); return values[i] + (values[i + 1] - values[i]) * (c - i); };
/** Obchody, které stojí za zastavení: největší zisky a ztráty. */
export const big = [...trades].sort((a, b) => Math.abs(b.pnl) - Math.abs(a.pnl)).slice(0, 20).map(t => t.i).sort((a, b) => a - b);
