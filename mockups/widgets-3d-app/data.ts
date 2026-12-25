// Vymyšlený rok obchodování. Generátor má pevné semínko, takže ukázka vypadá pokaždé stejně.
export type Trade = {
  id: number; day: number; key: string; y: number; m: number; d: number; wd: number; min: number;
  side: 'long' | 'short'; setup: string; r: number; usd: number; account: string; off: boolean; note: string;
  entry: number; risk: number; hold: number;
};
export type Account = { id: string; name: string; unit: number; room: number; max: number; goal: number | null; done: number };
export const ACCOUNTS: Account[] = [
  { id: 'f50', name: 'Funded 50K', unit: 250, room: 1630, max: 2000, goal: null, done: 0 },
  { id: 'f150', name: 'Funded 150K', unit: 450, room: 2890, max: 4500, goal: null, done: 0 },
  { id: 'e50', name: 'Zkouška 50K', unit: 200, room: 560, max: 2000, goal: 3000, done: 1840 },
];
export const SETUPS = ['Deviace', 'FVG 5m', 'FVG 15m', 'Inverze FVG', 'Bez setupu'];
export const SLOTS = [540, 570, 600, 630, 930, 960, 990];

let seed = 20261223;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T,>(a: T[], w: number[]): T => {
  let x = rnd() * w.reduce((s, v) => s + v, 0);
  for (let i = 0; i < a.length; i++) { x -= w[i]; if (x <= 0) return a[i]; }
  return a[a.length - 1];
};
const GOOD = ['Počkal jsem na návrat do mezery.', 'Čistá deviace, vstup až po změně struktury.', 'Cíl na opačné straně range, nesahal jsem na to.', 'Trh to došel na první pokus.'];
const BAD = ['Struktura se nezměnila, vstoupil jsem o svíčku dřív.', 'Setup byl v pořádku, trh šel jinam.', 'Stop těsně za knotem, vzalo mě to a jelo.', 'Zpráva za pět minut, měl jsem počkat.'];
const OFF = ['Chtěl jsem ztrátu vrátit hned.', 'Žádný setup, jen jsem honil pohyb.', 'Po ztrátě jsem měl zavřít graf.'];

export const TRADES: Trade[] = [];
{
  const end = Date.UTC(2026, 11, 22);
  let price = 25180, id = 0;
  for (let t = Date.UTC(2026, 0, 5); t <= end; t += 864e5) {
    const date = new Date(t), wd = (date.getUTCDay() + 6) % 7;
    if (wd > 4) continue;
    price += (rnd() - 0.485) * 260;
    if (rnd() > 0.62) continue;
    const m = date.getUTCMonth(), d = date.getUTCDate();
    if (m === 6 && d < 13) continue; // dovolená
    const n = pick([1, 2, 3], [5, 4, 1]);
    const account = pick(ACCOUNTS, [5, 3, 2]);
    let lost = false, last = 0;
    for (let k = 0; k < n; k++) {
      const off = lost && rnd() < 0.5;
      let min = pick(SLOTS, off ? [0, 1, 1, 2, 1, 3, 5] : [5, 6, 4, 2, 6, 4, 2]) + Math.floor(rnd() * 6) * 5;
      if (min <= last) min = last + 5 + Math.floor(rnd() * 5) * 5;
      if (min >= 660 && min < 930) min = 930 + Math.floor(rnd() * 5) * 5;
      if (min >= 1020) continue;
      last = min;
      const pWin = off ? 0.2 : 0.43 + (min < 700 ? 0.09 : -0.04) - (min >= 990 ? 0.15 : 0);
      const x = rnd();
      let r = x < pWin ? 1 + Math.pow(rnd(), 1.5) * 2.9 : x < pWin + 0.06 ? 0 : rnd() < 0.7 ? -1 : -(0.35 + rnd() * 0.5);
      if (off && r < 0) r = -(1 + rnd() * 0.5);
      r = Math.round(r * 100) / 100;
      const setup = off ? 'Bez setupu' : pick(SETUPS.slice(0, 4), [6, 4, 3, 1]);
      const words = off ? OFF : r > 0 ? GOOD : r < 0 ? BAD : ['Posunul jsem stop na vstup a trh si pro něj došel.'];
      TRADES.push({
        id: id++, day: t, key: `${m}-${d}`, y: 2026, m, d, wd, min, side: rnd() < 0.56 ? 'short' : 'long', setup, r,
        usd: Math.round(r * account.unit), account: account.id, off, note: words[Math.floor(rnd() * words.length)],
        entry: Math.round((price + (rnd() - 0.5) * 120) * 4) / 4, risk: Math.round((8 + rnd() * 18) * 4) / 4, hold: 6 + Math.floor(rnd() * 70),
      });
      lost = r < 0;
    }
  }
}

export const MONTHS = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];
export const DAYS = ['pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek'];
export const clock = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
export type Unit = 'usd' | 'r';
const whole = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 0 });
const tenth = new Intl.NumberFormat('cs-CZ', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const fmt = (v: number, u: Unit, sign = true) => {
  const a = u === 'usd' ? Math.round(Math.abs(v)) : Math.round(Math.abs(v) * 10) / 10;
  const s = a === 0 ? '' : v < 0 ? '−' : sign ? '+' : '';
  return u === 'usd' ? `${s}$${whole.format(a)}` : `${s}${tenth.format(a)} R`;
};
export const val = (t: Trade, u: Unit) => (u === 'usd' ? t.usd : t.r);
/** 1 obchod, 2–4 obchody, 5 a víc obchodů */
export const nTrades = (n: number) => `${n} ${n === 1 ? 'obchod' : n > 1 && n < 5 ? 'obchody' : 'obchodů'}`;

export function stats(ts: Trade[], u: Unit) {
  const v = (t: Trade) => val(t, u), sum = (a: Trade[]) => a.reduce((s, t) => s + v(t), 0);
  const wins = ts.filter(t => t.r > 0), losses = ts.filter(t => t.r < 0), off = ts.filter(t => t.off);
  let c = 0, peak = 0, peakAt = 0, dd = 0, a = 0, b = 0, run: Trade[] = [], streak: Trade[] = [];
  ts.forEach((t, i) => {
    c += v(t);
    if (c > peak) { peak = c; peakAt = i + 1; }
    if (peak - c > dd) { dd = peak - c; a = peakAt; b = i + 1; }
    if (t.r < 0) { run.push(t); if (run.length > streak.length) streak = [...run]; } else run = [];
  });
  const gw = sum(wins), gl = -sum(losses);
  return {
    n: ts.length, days: new Set(ts.map(t => t.key)).size, sum: sum(ts), wins, losses, off, offSum: sum(off),
    rate: ts.length ? wins.length / ts.length : 0, avgW: wins.length ? gw / wins.length : 0, avgL: losses.length ? -gl / losses.length : 0,
    pf: gl ? gw / gl : 0, dd, ddT: ts.slice(a, b), streak,
  };
}
export type Stats = ReturnType<typeof stats>;

/** Minutové svíčky kolem obchodu, vymyšlené tak, aby seděly na jeho výsledek. */
export function candles(t: Trade) {
  let s = t.id * 7919 + 17;
  const rn = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const dir = t.side === 'long' ? 1 : -1, before = 16, held = Math.max(12, Math.min(34, t.hold));
  const out = t.entry + dir * t.r * t.risk, c: number[] = [];
  for (let i = 0; i < before; i++) {
    const k = i / before;
    c.push(t.entry + dir * t.risk * (Math.sin(k * 5 + t.id) * 1.1 * (1 - k) - 0.5 * (1 - k)) + (rn() - 0.5) * t.risk * 0.3);
  }
  c.push(t.entry);
  for (let i = 1; i < held; i++) {
    const k = i / held;
    let r = t.r * k * k + (rn() - 0.5) * 0.8 * (1 - k * k);
    r = Math.max(Math.min(t.r, 0) - 0.02 > -0.8 ? -0.72 : t.r * 0.94, Math.min(Math.max(t.r, 0.9), r));
    c.push(t.entry + dir * r * t.risk);
  }
  c.push(out);
  for (let i = 0; i < 5; i++) c.push(c[c.length - 1] + (rn() - 0.42) * t.risk * 0.35 * Math.sign(out - t.entry || 1));
  const w = t.risk * 0.16;
  const bars = c.slice(1).map((q, i) => ({ o: c[i], c: q, h: Math.max(c[i], q) + rn() * w, l: Math.min(c[i], q) - rn() * w }));
  return { entryAt: before - 1, exitAt: before + held - 1, out, bars };
}
