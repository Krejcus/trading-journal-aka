/**
 * Skener setupu „odraz od levelu“ nad minutovými svíčkami (MNQ/NQ).
 *
 * Najde KAŽDÝ výskyt podle pevných pravidel, aby backtest nebyl výběrový:
 *   1. časové okno (Londýn 9:00–11:00 Praha, New York 9:30–11:00 newyorského času),
 *   2. level z předchozích dat (PDH/PDL, Asie, Londýn, minulý týden),
 *   3. deviace na 5m nebo 15m: knot přes level aspoň o 1 tick a zavření zpět,
 *   4. FVG na 5m nebo 15m ve směru obchodu, vzniklé po deviaci,
 *   5. návrat ceny do FVG a pak změna struktury na 1m (zavření za posledním 1m swingem),
 *   6. vstup na zavření spouštěcí 1m svíčky, SL za extrém deviace + 1 tick, TP v pevném R.
 * Výsledek počítá z 1m svíček: R, MFE/MAE, kdy cena došla na 1R/2R/3R, a značky nejistoty.
 *
 * Samostatný nástroj mimo appku. Nic neposílá, jen čte CSV a píše CSV.
 */

export interface Bar { t: number; o: number; h: number; l: number; c: number; v: number }

export interface ScannerConfig {
  tick: number;
  /** TP v násobcích R. */
  tpR: number;
  /** Kolik HTF svíček po deviaci smí vzniknout FVG. */
  fvgWithinBars: number;
  /** Swing = high/low vyšší/nižší než `swingStrength` svíček vlevo i vpravo. */
  swingStrength: number;
  /** Obchody s větším rizikem (v bodech) se přeskočí a označí. */
  maxRiskPoints: number;
  minRiskPoints: number;
  /** Do kolika hodin (Praha) se obchod nejdéle drží. */
  flatHourPrague: number;
  /** Rozdíl open proti předchozímu close (body), od kterého den označíme jako rolování / gap. */
  rollGapPoints: number;
  timeframes: Array<5 | 15>;
  maxTradesPerWindow: number;
}

export const DEFAULT_CONFIG: ScannerConfig = {
  tick: 0.25, tpR: 2, fvgWithinBars: 6, swingStrength: 2, maxRiskPoints: 80, minRiskPoints: 2,
  flatHourPrague: 21, rollGapPoints: 150, timeframes: [5, 15], maxTradesPerWindow: 2,
};

export interface Occurrence {
  id: string;
  /** Unix s vstupu. */
  entryT: number;
  windowName: 'Londýn' | 'New York';
  pragueTime: string;
  nyTime: string;
  direction: 'Long' | 'Short';
  level: string;
  levelPrice: number;
  deviationTf: number;
  /** Začátek svíčky deviace (unix s). */
  deviationT: number;
  deviationTicks: number;
  fvgTf: number;
  fvgLow: number;
  fvgHigh: number;
  trigger: 'zmena struktury 1m';
  entry: number;
  stop: number;
  target: number;
  riskPoints: number;
  resultR: number;
  exit: 'TP' | 'SL' | 'konec dne';
  minutesInTrade: number;
  mfeR: number;
  maeR: number;
  reached1R: boolean;
  reached2R: boolean;
  reached3R: boolean;
  flags: string[];
}

// ── čas ─────────────────────────────────────────────────────────────────────
const fmtCache = new Map<string, Intl.DateTimeFormat>();
const partsIn = (tz: string, ms: number) => {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    fmtCache.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
};
/** Místní čas po hodinách se v rámci hodiny nemění: stačí spočítat jednou za hodinu. */
const hourCache = new Map<string, { date: string; minutes: number }>();
export function localTime(tz: string, sec: number) {
  const hourStart = Math.floor(sec / 3600) * 3600;
  const key = `${tz}|${hourStart}`;
  let base = hourCache.get(key);
  if (!base) { base = partsIn(tz, hourStart * 1000); hourCache.set(key, base); if (hourCache.size > 200_000) hourCache.clear(); }
  return { date: base.date, minutes: base.minutes + Math.floor((sec - hourStart) / 60) };
}
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** Obchodní den CME: začíná v 18:00 New York. */
const tradingDay = (sec: number) => localTime('America/New_York', sec + 6 * 3600).date;

// ── svíčky ──────────────────────────────────────────────────────────────────
export function aggregate(bars: readonly Bar[], minutes: number): Bar[] {
  const out: Bar[] = [];
  const size = minutes * 60;
  for (const b of bars) {
    const t = Math.floor(b.t / size) * size;
    const last = out[out.length - 1];
    if (!last || last.t !== t) out.push({ ...b, t });
    else { last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c; last.v += b.v; }
  }
  return out;
}

interface Level { name: string; price: number; kind: 'high' | 'low' }

/** Levely pro okna jednoho pražského dne, spočítané jen z dat PŘED oknem. */
function levelsFor(byDay: Map<string, { h: number; l: number }>, dayOrder: string[], pragueBars: Map<string, Bar[]>, pragueDate: string, tdKey: string, weekly: Map<string, { h: number; l: number }>, weekOf: (d: string) => string): { london: Level[]; ny: Level[] } {
  const idx = dayOrder.indexOf(tdKey);
  const prev = idx > 0 ? byDay.get(dayOrder[idx - 1]) : undefined;
  const base: Level[] = [];
  if (prev) base.push({ name: 'PDH', price: prev.h, kind: 'high' }, { name: 'PDL', price: prev.l, kind: 'low' });
  const wk = weekOf(tdKey);
  const prevWeekKey = [...weekly.keys()].filter(k => k < wk).pop();
  const pw = prevWeekKey ? weekly.get(prevWeekKey) : undefined;
  if (pw) base.push({ name: 'PWH', price: pw.h, kind: 'high' }, { name: 'PWL', price: pw.l, kind: 'low' });
  const day = pragueBars.get(pragueDate) ?? [];
  const range = (from: number, to: number) => {
    const sel = day.filter(b => { const m = localTime('Europe/Prague', b.t).minutes; return m >= from && m < to; });
    return sel.length ? { h: Math.max(...sel.map(b => b.h)), l: Math.min(...sel.map(b => b.l)) } : null;
  };
  const asia = range(60, 7 * 60);
  const london = range(9 * 60, 14 * 60 + 30);
  const londonLevels = [...base, ...(asia ? [{ name: 'Asie H', price: asia.h, kind: 'high' as const }, { name: 'Asie L', price: asia.l, kind: 'low' as const }] : [])];
  const nyLevels = [...londonLevels, ...(london ? [{ name: 'Londýn H', price: london.h, kind: 'high' as const }, { name: 'Londýn L', price: london.l, kind: 'low' as const }] : [])];
  return { london: londonLevels, ny: nyLevels };
}

const swingHighs = (bars: readonly Bar[], k: number, upTo: number) => {
  const out: number[] = [];
  for (let i = k; i < upTo - k; i++) {
    let ok = true;
    for (let j = 1; j <= k && ok; j++) ok = bars[i].h > bars[i - j].h && bars[i].h >= bars[i + j].h;
    if (ok) out.push(i);
  }
  return out;
};
const swingLows = (bars: readonly Bar[], k: number, upTo: number) => {
  const out: number[] = [];
  for (let i = k; i < upTo - k; i++) {
    let ok = true;
    for (let j = 1; j <= k && ok; j++) ok = bars[i].l < bars[i - j].l && bars[i].l <= bars[i + j].l;
    if (ok) out.push(i);
  }
  return out;
};

/** Hlavní průchod: 1m svíčky seřazené podle času → seznam výskytů. */
export function scan(input: readonly Bar[], cfg: ScannerConfig = DEFAULT_CONFIG): Occurrence[] {
  const bars = [...input].sort((a, b) => a.t - b.t);
  if (!bars.length) return [];
  // Obchodní dny, týdny a pražské dny.
  const byDay = new Map<string, { h: number; l: number }>();
  const weekly = new Map<string, { h: number; l: number }>();
  const pragueBars = new Map<string, Bar[]>();
  const weekOf = (d: string) => { const dt = new Date(`${d}T12:00:00Z`); const dow = (dt.getUTCDay() + 6) % 7; return new Date(dt.getTime() - dow * 86_400_000).toISOString().slice(0, 10); };
  const rollDays = new Set<string>();
  let prev: Bar | null = null;
  for (const b of bars) {
    const td = tradingDay(b.t);
    const d = byDay.get(td); if (d) { d.h = Math.max(d.h, b.h); d.l = Math.min(d.l, b.l); } else byDay.set(td, { h: b.h, l: b.l });
    const wk = weekOf(td);
    const w = weekly.get(wk); if (w) { w.h = Math.max(w.h, b.h); w.l = Math.min(w.l, b.l); } else weekly.set(wk, { h: b.h, l: b.l });
    const pd = localTime('Europe/Prague', b.t).date;
    const list = pragueBars.get(pd); if (list) list.push(b); else pragueBars.set(pd, [b]);
    if (prev && Math.abs(b.o - prev.c) >= cfg.rollGapPoints) rollDays.add(td);
    prev = b;
  }
  const dayOrder = [...byDay.keys()].sort();
  const htf = new Map(cfg.timeframes.map(tf => [tf, aggregate(bars, tf)]));
  const htfIndex = new Map(cfg.timeframes.map(tf => [tf, new Map(htf.get(tf)!.map((b, i) => [b.t, i]))]));
  const minuteIndex = new Map(bars.map((b, i) => [b.t, i]));

  const out: Occurrence[] = [];
  for (const [pragueDate, dayBars] of pragueBars) {
    const windows = [
      { name: 'Londýn' as const, inWindow: (b: Bar) => { const m = localTime('Europe/Prague', b.t).minutes; return m >= 9 * 60 && m < 11 * 60; } },
      { name: 'New York' as const, inWindow: (b: Bar) => { const m = localTime('America/New_York', b.t).minutes; return m >= 9 * 60 + 30 && m < 11 * 60; } },
    ];
    for (const win of windows) {
      const wBars = dayBars.filter(win.inWindow);
      if (wBars.length < 10) continue;
      const td = tradingDay(wBars[0].t);
      const lv = levelsFor(byDay, dayOrder, pragueBars, pragueDate, td, weekly, weekOf);
      const levels = win.name === 'Londýn' ? lv.london : lv.ny;
      const winStart = wBars[0].t, winEnd = wBars[wBars.length - 1].t + 60;
      const candidates: Occurrence[] = [];
      for (const tf of cfg.timeframes) {
        const series = htf.get(tf)!;
        const startIdx = htfIndex.get(tf)!.get(Math.floor(winStart / (tf * 60)) * tf * 60);
        if (startIdx === undefined) continue;
        for (let i = startIdx; i < series.length && series[i].t + tf * 60 <= winEnd; i++) {
          const dev = series[i];
          for (const level of levels) {
            const short = level.kind === 'high';
            const swept = short ? dev.h >= level.price + cfg.tick && dev.c < level.price : dev.l <= level.price - cfg.tick && dev.c > level.price;
            if (!swept) continue;
            const extreme = short ? dev.h : dev.l;
            for (const ftf of cfg.timeframes) {
              const fser = htf.get(ftf)!;
              const fStart = htfIndex.get(ftf)!.get(Math.floor(dev.t / (ftf * 60)) * ftf * 60);
              if (fStart === undefined) continue;
              // FVG: prostřední svíčka začíná nejdřív se svíčkou deviace.
              for (let j = Math.max(fStart + 1, 2); j <= fStart + cfg.fvgWithinBars + 1 && j < fser.length; j++) {
                const a = fser[j - 2], c = fser[j];
                const gap = short ? (a.l > c.h ? { low: c.h, high: a.l } : null) : (a.h < c.l ? { low: a.h, high: c.l } : null);
                if (!gap || fser[j - 1].t < dev.t) continue;
                // Bez pohledu dopředu: vstup až po uzavření deviace i FVG; zneplatnění (průchod
                // za extrém) se hlídá už od uzavření deviace.
                const devClose = dev.t + tf * 60;
                const armT = Math.max(c.t + ftf * 60, devClose);
                const occ = trigger(bars, minuteIndex, devClose, armT, winEnd, gap, extreme, short, cfg);
                if (!occ) continue;
                const flags = [...occ.flags];
                if (rollDays.has(td)) flags.push('den rolu/gap');
                candidates.push({
                  ...occ, flags, windowName: win.name, level: level.name, levelPrice: level.price, deviationTf: tf, deviationT: dev.t,
                  deviationTicks: Math.round(Math.abs(extreme - level.price) / cfg.tick), fvgTf: ftf, fvgLow: gap.low, fvgHigh: gap.high,
                  id: '', pragueTime: '', nyTime: '',
                });
                break; // první FVG k této deviaci stačí
              }
            }
          }
        }
      }
      // Jeden obchod najednou: podle času vstupu, další až po výstupu předchozího.
      candidates.sort((a, b) => a.entryT - b.entryT);
      let busyUntil = 0, count = 0;
      for (const occ of candidates) {
        if (count >= cfg.maxTradesPerWindow) break;
        if (occ.entryT < busyUntil) continue;
        if (out.some(o => o.entryT === occ.entryT)) continue;
        busyUntil = occ.entryT + occ.minutesInTrade * 60;
        count++;
        const p = localTime('Europe/Prague', occ.entryT), n = localTime('America/New_York', occ.entryT);
        out.push({ ...occ, id: `${p.date}-${hhmm(p.minutes).replace(':', '')}-${occ.direction[0]}`, pragueTime: `${p.date} ${hhmm(p.minutes)}`, nyTime: `${n.date} ${hhmm(n.minutes)}` });
      }
    }
  }
  return out.sort((a, b) => a.entryT - b.entryT);
}

type Triggered = Omit<Occurrence, 'id' | 'entryT' | 'windowName' | 'pragueTime' | 'nyTime' | 'level' | 'levelPrice' | 'deviationTf' | 'deviationT' | 'deviationTicks' | 'fvgTf' | 'fvgLow' | 'fvgHigh'> & { entryT: number };

/** Návrat do FVG → změna struktury na 1m → vstup a vyhodnocení. */
function trigger(bars: readonly Bar[], minuteIndex: Map<number, number>, fromT: number, armT: number, winEnd: number, gap: { low: number; high: number }, extreme: number, short: boolean, cfg: ScannerConfig): (Triggered & { entryT: number }) | null {
  let i = minuteIndex.get(fromT);
  if (i === undefined) { i = bars.findIndex(b => b.t >= fromT); if (i < 0) return null; }
  let tapped = -1;
  let stop = extreme;
  for (; i < bars.length && bars[i].t < winEnd; i++) {
    const b = bars[i];
    // Deviace zneplatněná: cena prošla za extrém dřív, než přišel vstup.
    if (short ? b.h > extreme : b.l < extreme) return null;
    if (b.t < armT) continue;
    if (tapped < 0) {
      if (short ? b.h >= gap.low : b.l <= gap.high) tapped = i;
      continue;
    }
    // Swing pro změnu struktury: poslední potvrzený 1m swing od chvíle návratu do FVG (s rezervou k).
    const from = Math.max(0, tapped - 10);
    const swings = short ? swingLows(bars.slice(from, i + 1), cfg.swingStrength, i + 1 - from) : swingHighs(bars.slice(from, i + 1), cfg.swingStrength, i + 1 - from);
    if (!swings.length) continue;
    const ref = bars[from + swings[swings.length - 1]];
    const level = short ? ref.l : ref.h;
    if (short ? b.c < level : b.c > level) {
      const entry = b.c;
      stop = short ? extreme + cfg.tick : extreme - cfg.tick;
      const risk = Math.abs(stop - entry);
      const flags: string[] = [];
      if (risk < cfg.minRiskPoints) return null;
      if (risk > cfg.maxRiskPoints) flags.push('velké riziko');
      return { ...evaluate(bars, i, entry, stop, short, cfg), entryT: b.t, direction: short ? 'Short' : 'Long', trigger: 'zmena struktury 1m', entry, stop, riskPoints: risk, flags: [...flags] };
    }
  }
  return null;
}

function evaluate(bars: readonly Bar[], entryIdx: number, entry: number, stop: number, short: boolean, cfg: ScannerConfig) {
  const risk = Math.abs(stop - entry);
  const target = short ? entry - cfg.tpR * risk : entry + cfg.tpR * risk;
  const sign = short ? -1 : 1;
  let mfe = 0, mae = 0, reached = 0;
  const flags: string[] = [];
  const startT = bars[entryIdx].t;
  for (let i = entryIdx + 1; i < bars.length; i++) {
    const b = bars[i];
    const pm = localTime('Europe/Prague', b.t);
    const startDay = localTime('Europe/Prague', startT).date;
    if (pm.date !== startDay || pm.minutes >= cfg.flatHourPrague * 60) {
      const last = bars[i - 1];
      const r = (sign * (last.c - entry)) / risk;
      return { target, resultR: round(r), exit: 'konec dne' as const, minutesInTrade: Math.round((last.t - startT) / 60), mfeR: round(mfe), maeR: round(mae), ...hits(reached), flags };
    }
    const fav = (sign * ((short ? b.l : b.h) - entry)) / risk;
    const adv = (sign * ((short ? b.h : b.l) - entry)) / risk;
    const hitStop = short ? b.h >= stop : b.l <= stop;
    const hitTarget = short ? b.l <= target : b.h >= target;
    if (hitStop && hitTarget) {
      flags.push('SL i TP v 1 minutě');
      return { target, resultR: -1, exit: 'SL' as const, minutesInTrade: Math.round((b.t - startT) / 60) + 1, mfeR: round(Math.max(mfe, fav)), maeR: -1, ...hits(reached), flags };
    }
    if (hitStop) return { target, resultR: -1, exit: 'SL' as const, minutesInTrade: Math.round((b.t - startT) / 60) + 1, mfeR: round(Math.max(mfe, Math.min(fav, cfg.tpR))), maeR: -1, ...hits(Math.max(reached, Math.floor(Math.max(mfe, 0)))), flags };
    mfe = Math.max(mfe, fav); mae = Math.min(mae, adv); reached = Math.max(reached, Math.floor(mfe));
    if (hitTarget) return { target, resultR: cfg.tpR, exit: 'TP' as const, minutesInTrade: Math.round((b.t - startT) / 60) + 1, mfeR: round(mfe), maeR: round(mae), ...hits(Math.max(reached, cfg.tpR)), flags };
  }
  return { target, resultR: 0, exit: 'konec dne' as const, minutesInTrade: 0, mfeR: round(mfe), maeR: round(mae), ...hits(reached), flags: ['chybí data po vstupu'] };
}

const hits = (r: number) => ({ reached1R: r >= 1, reached2R: r >= 2, reached3R: r >= 3 });
const round = (v: number) => Math.round(v * 100) / 100;

// ── CSV ─────────────────────────────────────────────────────────────────────
/** CSV se sloupci time (ISO nebo unix s/ms), open, high, low, close, volume. */
export function parseCsv(text: string): Bar[] {
  const lines = text.split(/\r?\n/).filter(Boolean);
  const head = lines[0].toLowerCase().split(/[,;]/).map(s => s.trim());
  const col = (names: string[]) => head.findIndex(h => names.includes(h));
  const ti = col(['time', 'timestamp', 'ts_event', 'datetime', 'date']), oi = col(['open', 'o']), hi = col(['high', 'h']), li = col(['low', 'l']), ci = col(['close', 'c']), vi = col(['volume', 'v']);
  if ([ti, oi, hi, li, ci].some(i => i < 0)) throw new Error('CSV potřebuje sloupce time, open, high, low, close.');
  const bars: Bar[] = [];
  for (const line of lines.slice(1)) {
    const f = line.split(/[,;]/);
    const raw = f[ti].trim();
    const num = Number(raw);
    const ms = Number.isFinite(num) ? (num > 1e14 ? num / 1e6 : num > 1e11 ? num : num * 1000) : Date.parse(raw);
    if (!Number.isFinite(ms)) continue;
    bars.push({ t: Math.floor(ms / 1000), o: +f[oi], h: +f[hi], l: +f[li], c: +f[ci], v: vi >= 0 ? +f[vi] || 0 : 0 });
  }
  return bars;
}

export const OCCURRENCE_COLUMNS: Array<[keyof Occurrence | 'flagsText', string]> = [
  ['id', 'ID'], ['pragueTime', 'Čas Praha'], ['nyTime', 'Čas NY'], ['windowName', 'Session'], ['direction', 'Směr'],
  ['level', 'Level'], ['levelPrice', 'Cena levelu'], ['deviationTf', 'Deviace TF (min)'], ['deviationTicks', 'Přesah (ticky)'],
  ['fvgTf', 'FVG TF (min)'], ['fvgLow', 'FVG dolní'], ['fvgHigh', 'FVG horní'], ['trigger', 'Spouštěč'],
  ['entry', 'Vstup'], ['stop', 'SL'], ['target', 'TP'], ['riskPoints', 'Riziko (body)'], ['resultR', 'Výsledek R'], ['exit', 'Výstup'],
  ['minutesInTrade', 'Minut v obchodu'], ['mfeR', 'MFE R'], ['maeR', 'MAE R'], ['reached1R', 'Došlo na 1R'], ['reached2R', 'Došlo na 2R'],
  ['reached3R', 'Došlo na 3R'], ['flagsText', 'Značky'],
];

export function toCsv(rows: readonly Occurrence[]): string {
  const esc = (v: unknown) => { const s = String(v ?? ''); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = [...OCCURRENCE_COLUMNS.map(([, label]) => label), 'Vzal bych? (A+/B/ne)', 'Proč ne / poznámka', 'Absorpce (ano/ne)'];
  const body = rows.map(r => [...OCCURRENCE_COLUMNS.map(([key]) => key === 'flagsText' ? r.flags.join(' | ') : typeof r[key] === 'boolean' ? (r[key] ? 'ano' : 'ne') : r[key]), '', '', ''].map(esc).join(','));
  return [head.map(esc).join(','), ...body].join('\n') + '\n';
}

export function summarize(rows: readonly Occurrence[]) {
  const n = rows.length;
  const wins = rows.filter(r => r.resultR > 0.05).length;
  const sum = rows.reduce((s, r) => s + r.resultR, 0);
  let streak = 0, maxStreak = 0;
  for (const r of rows) { if (r.resultR < -0.05) { streak++; maxStreak = Math.max(maxStreak, streak); } else if (r.resultR > 0.05) streak = 0; }
  return { n, wins, winRate: n ? wins / n : 0, expectancyR: n ? sum / n : 0, sumR: sum, maxLossStreak: maxStreak, flagged: rows.filter(r => r.flags.length).length };
}
