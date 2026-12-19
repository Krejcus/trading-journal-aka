/**
 * Vzorová data replaye: dva dny MNQ v 1m svíčkách, vygenerované deterministicky (stejné semínko =
 * stejný den). Každá svíčka nese i svou cestu uvnitř minuty (12 kroků), takže replay může svíčku
 * „dorůstat“ jako skutečný přenos a plnění SL/TP ví, co přišlo dřív.
 *
 * Do Londýna (9:00 Praha) a NY (15:30) je vložený Filipův typický setup: sběr likvidity za
 * extrémem předchozí session (deviace) a návrat s posunem, který nechá FVG. Ostatní je náhoda
 * s denním profilem volatility (Asie klidná, otevření Londýna a NY rychlé).
 */

export const TICK = 0.25;
export const POINT_VALUE = 2; // MNQ: 2 $ za bod
export const FEE_PER_SIDE = 0.62; // $ za kontrakt a stranu
export const SUB = 12; // kroků uvnitř 1m svíčky

/** Časy jsou „pražské“ sekundy: lightweight-charts kreslí UTC, tak se k UTC přičte +1 h (listopad). */
export const PRAGUE_OFFSET = 3600;

export type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number };

export type Day = {
  bars: Bar[];
  /** Cesta uvnitř svíčky: bars.length × SUB cen. Poslední krok = close. */
  path: Float64Array;
  /** Index první svíčky obchodního dne (00:00 Praha druhého dne). */
  dayStart: number;
  /** Kde replay začíná (8:50 Praha, chvíli před Londýnem). */
  replayStart: number;
  label: string;
};

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const snap = (p: number) => Math.round(p / TICK) * TICK;

/** σ na minutu podle pražského času (minuta dne). */
function sigmaAt(minute: number) {
  const h = minute / 60;
  if (h < 1) return 2.2;
  if (h < 8) return 2.4;
  if (h < 9) return 3.2;
  if (h < 9.5) return 6.5; // otevření Londýna
  if (h < 11) return 5.0;
  if (h < 14.5) return 3.6;
  if (h < 15.5) return 5.2; // data 14:30
  if (h < 16.25) return 9.5; // otevření NY
  if (h < 17.5) return 7.0;
  if (h < 20) return 5.0;
  if (h < 22) return 5.8;
  return 3.0;
}

type Plan = { until: number; target: number }[];

export function generateDay(seed = 20251112): Day {
  const rnd = mulberry32(seed);
  const gauss = () => {
    let u = 0, v = 0;
    while (u === 0) u = rnd();
    while (v === 0) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };

  // 11. 11. 2025 00:00 Praha → 12. 11. 2025 22:59 Praha, bez denní pauzy 23:00–00:00.
  const day0 = Date.UTC(2025, 10, 11, 0, 0, 0) / 1000; // „pražská“ půlnoc (graf ukazuje UTC = Praha)
  const minutes: number[] = [];
  for (let d = 0; d < 2; d++) for (let m = 0; m < 23 * 60; m++) minutes.push(d * 1440 + m);

  const bars: Bar[] = [];
  const path = new Float64Array(minutes.length * SUB);
  let price = 25_184.5;
  let vol = 1; // shlukování volatility
  let drift = 0; // pomalé trendy
  let plan: Plan | null = null;

  const rangeOf = (fromMin: number, toMin: number) => {
    let hi = -Infinity, lo = Infinity;
    for (let i = 0; i < bars.length; i++) {
      const m = minutes[i] % 1440, d = Math.floor(minutes[i] / 1440);
      if (d !== 1) continue;
      if (m >= fromMin && m < toMin) { hi = Math.max(hi, bars[i].high); lo = Math.min(lo, bars[i].low); }
    }
    return { hi, lo };
  };

  for (let i = 0; i < minutes.length; i++) {
    const abs = minutes[i];
    const minute = abs % 1440;
    const second = abs >= 1440;
    // Plán setupu druhého dne: Londýn sebere spodek Asie a vrátí se nahoru, NY sebere vrchol Londýna a padá.
    if (second && minute === 9 * 60 + 2) {
      const asia = rangeOf(60, 9 * 60);
      plan = [
        { until: 9 * 60 + 11, target: asia.lo - 14 },
        { until: 9 * 60 + 14, target: asia.lo - 6 },
        { until: 9 * 60 + 27, target: asia.lo + 58 },
        { until: 9 * 60 + 40, target: asia.lo + 44 },
        { until: 10 * 60 + 25, target: asia.lo + 92 },
      ];
    }
    if (second && minute === 15 * 60 + 31) {
      const london = rangeOf(9 * 60, 15 * 60 + 30);
      plan = [
        { until: 15 * 60 + 40, target: london.hi + 18 },
        { until: 15 * 60 + 43, target: london.hi + 9 },
        { until: 15 * 60 + 58, target: london.hi - 75 },
        { until: 16 * 60 + 12, target: london.hi - 52 },
        { until: 17 * 60 + 5, target: london.hi - 128 },
      ];
    }
    let pull = 0;
    if (plan && second) {
      const leg = plan.find(l => minute < l.until);
      if (!leg) plan = null;
      else pull = (leg.target - price) / Math.max(1, leg.until - minute);
    }

    vol = Math.min(2.4, Math.max(0.55, vol * 0.94 + 0.06 + gauss() * 0.06));
    drift = drift * 0.985 + gauss() * 0.045;
    const sigma = sigmaAt(minute) * vol;
    const open = snap(price);
    let p = open, hi = open, lo = open;
    for (let s = 0; s < SUB; s++) {
      p += (pull + drift) / SUB + gauss() * sigma / Math.sqrt(SUB) * 0.9;
      const q = snap(p);
      path[i * SUB + s] = q;
      hi = Math.max(hi, q); lo = Math.min(lo, q);
    }
    const close = path[i * SUB + SUB - 1];
    price = p;
    const volume = Math.round((sigma * 38 + Math.abs(close - open) * 22) * (0.6 + rnd() * 0.8));
    bars.push({ time: day0 + abs * 60, open, high: hi, low: lo, close, volume });
  }

  const dayStart = minutes.findIndex(m => m >= 1440);
  const replayStart = minutes.findIndex(m => m >= 1440 + 8 * 60 + 50);
  return { bars, path, dayStart, replayStart, label: 'MNQ · St 12. 11. 2025' };
}

/** Pražské hodiny a minuty z času svíčky. */
export const clock = (time: number) => {
  const d = new Date(time * 1000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
};
export const minuteOfDay = (time: number) => Math.floor((time % 86400) / 60);

export const fmtPrice = (p: number) =>
  p.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtUsd = (v: number, sign = true) =>
  `${sign && v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toLocaleString('cs-CZ', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} $`;
export const fmtR = (r: number) => `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(2).replace('.', ',')} R`;
