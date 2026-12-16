/**
 * Setup lab: karta setupu z obchodů backtestu (i live).
 *
 * Z automatických konfluencí, které replay ukládá ke každému obchodu (HTF/LTF kapsle), dělá
 * „faktory“ srovnatelné mezi obchody: struktura se převádí na směr vůči obchodu (bullish CHoCH
 * u longu = „ve směru“), VWAP σ se skládá do pásem, varianty „(N barů zpět)“ se slučují.
 * Nad vybranou kombinací faktorů (recept setupu) počítá statistiky v R: win rate s 95% intervalem,
 * expectancy, nejdelší sérii ztrát, propad a co je „normální“ série ztrát při daném win rate.
 *
 * Čistě výpočet, žádná síť ani AI. Obchody bez risku (1R) se do R statistik nepočítají.
 */
import type { Trade } from '../types';

export type SetupFactorGroup = 'struktura' | 'levely' | 'kontext' | 'cas' | 'smer' | 'stitky';

export interface SetupFactor { id: string; label: string; group: SetupFactorGroup }

export interface SetupLabTrade {
  id: string;
  /** Unix ms vstupu (řazení série). */
  ts: number;
  r: number;
  mfeR: number | null;
  maeR: number | null;
  session: string | null;
  /** Hodina vstupu v Praze (0–23), null když nejde určit. */
  hourPrague: number | null;
  factors: string[];
}

export interface SetupStats {
  n: number;
  wins: number;
  losses: number;
  winRate: number | null;
  /** 95% Wilsonův interval win rate (0–1). */
  winRateLow: number | null;
  winRateHigh: number | null;
  expectancyR: number | null;
  sumR: number;
  avgWinR: number | null;
  avgLossR: number | null;
  profitFactorR: number | null;
  maxLossStreak: number;
  maxDrawdownR: number;
  /** Nejdelší série ztrát, kterou lze při tomto win rate čekat ve 100 obchodech. */
  typicalLossStreak100: number | null;
  medianMfeR: number | null;
  medianMaeR: number | null;
}

const GROUP_ORDER: SetupFactorGroup[] = ['struktura', 'levely', 'kontext', 'cas', 'smer', 'stitky'];
export const SETUP_GROUP_LABEL: Record<SetupFactorGroup, string> = {
  struktura: 'Struktura', levely: 'Levely a FVG', kontext: 'VWAP a Open', cas: 'Session a čas', smer: 'Směr', stitky: 'Tvoje štítky',
};

const pragueHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Prague', hour: '2-digit', hourCycle: 'h23' });

/** Převede jednu kapsli konfluence na srovnatelný faktor; null = kapsli ignorovat. */
export function normalizeConfluence(tag: string, direction: 'Long' | 'Short'): SetupFactor | null {
  const raw = String(tag || '').trim();
  if (!raw) return null;
  const long = direction === 'Long';
  const structure = raw.match(/^(1m|5m|15m|1h)\s+(CHoCH|BoS)(?:\s+(bullish|bearish))?(?:\s*\(.*\))?$/i);
  if (structure) {
    const [, tf, kind, dir] = structure;
    if (!dir) return { id: `${tf} ${kind}`, label: `${tf} ${kind}`, group: 'struktura' };
    const aligned = (dir.toLowerCase() === 'bullish') === long;
    return { id: `${tf} ${kind} ${aligned ? 've směru' : 'proti'}`, label: `${tf} ${kind} ${aligned ? 've směru' : 'proti směru'}`, group: 'struktura' };
  }
  const vwapSigma = raw.match(/^VWAP\s*([+-]?)([0-9.]+)σ$/);
  if (vwapSigma) {
    const value = Number(vwapSigma[2]);
    if (!Number.isFinite(value)) return null;
    const band = value < 1 ? 'do 1σ' : value < 2 ? '1–2σ' : 'nad 2σ';
    return { id: `VWAP ${band}`, label: `VWAP vzdálenost ${band}`, group: 'kontext' };
  }
  const side = raw.match(/^(nad|pod)\s+(VWAP|Day Open|Week Open)$/);
  if (side) {
    // „Výhodně“ = long pod úrovní / short nad úrovní (nákup levně, prodej draze).
    const good = (side[1] === 'pod') === long;
    return { id: `${side[2]} ${good ? 'výhodně' : 'nevýhodně'}`, label: `${side[2]}: ${good ? 'výhodná strana' : 'nevýhodná strana'}`, group: 'kontext' };
  }
  if (/^odraz od /i.test(raw)) return { id: 'odraz od levelu', label: 'Odraz od levelu', group: 'levely' };
  if (/^u\s+/i.test(raw)) return { id: 'u HTF levelu', label: 'U HTF levelu (PDH/PDL…)', group: 'levely' };
  if (/FVG/i.test(raw)) {
    if (/15m/.test(raw)) return { id: 'v 15m FVG', label: 'V 15m FVG', group: 'levely' };
    if (/1h/.test(raw)) return { id: 'v 1h FVG', label: 'V 1h FVG', group: 'levely' };
    if (/5m/.test(raw)) return { id: 'v 5m FVG', label: 'V 5m FVG', group: 'levely' };
    return { id: 'vstup ve FVG', label: 'Vstup ve FVG (1m)', group: 'levely' };
  }
  if (/^vstup:/i.test(raw)) return { id: raw, label: raw.replace(/^vstup:\s*/i, 'Vstup: '), group: 'levely' };
  return null;
}

const sessionFactor = (session: string | null | undefined): SetupFactor | null => {
  const s = String(session || '').trim();
  if (!s) return null;
  const label = /^ny$|new york/i.test(s) ? 'New York' : /london|londýn/i.test(s) ? 'Londýn' : /asi/i.test(s) ? 'Asie' : s;
  return { id: `session ${label}`, label: `Session ${label}`, group: 'cas' };
};

const hourFactor = (hour: number | null): SetupFactor | null =>
  hour === null ? null : { id: `hodina ${hour}`, label: `${hour}:00–${hour + 1}:00 (Praha)`, group: 'cas' };

const tradeEntryMs = (trade: Trade): number => {
  const candidates = [trade.entryTime, trade.entryDate ? Date.parse(trade.entryDate) : NaN, trade.timestamp, Date.parse(trade.date)];
  return candidates.find(value => typeof value === 'number' && Number.isFinite(value)) as number ?? 0;
};

export interface SetupLabDataset { trades: SetupLabTrade[]; factors: SetupFactor[]; skippedWithoutRisk: number }

/** Obchody → položky setup labu. Bez 1R (riskAmount) se obchod přeskočí a započítá do skippedWithoutRisk. */
export function buildSetupLabDataset(trades: readonly Trade[]): SetupLabDataset {
  const factorById = new Map<string, SetupFactor>();
  const items: SetupLabTrade[] = [];
  let skipped = 0;
  for (const trade of trades) {
    const risk = Number(trade.riskAmount);
    const pnl = Number(trade.pnl);
    if (!(risk > 0) || !Number.isFinite(pnl)) { skipped++; continue; }
    const ts = tradeEntryMs(trade);
    const hourPrague = ts > 0 ? Number(pragueHour.format(new Date(ts))) : null;
    const found: SetupFactor[] = [];
    for (const tag of [...(trade.htfConfluence ?? []), ...(trade.ltfConfluence ?? [])]) {
      const factor = normalizeConfluence(tag, trade.direction);
      if (factor) found.push(factor);
    }
    const sess = sessionFactor(trade.session);
    if (sess) found.push(sess);
    const hour = hourFactor(hourPrague);
    if (hour) found.push(hour);
    found.push({ id: `směr ${trade.direction}`, label: trade.direction, group: 'smer' });
    for (const tag of trade.tags ?? []) {
      const clean = String(tag).trim();
      if (clean) found.push({ id: `štítek ${clean}`, label: clean, group: 'stitky' });
    }
    const unique = new Map(found.map(f => [f.id, f]));
    unique.forEach((f, id) => { if (!factorById.has(id)) factorById.set(id, f); });
    items.push({
      id: String(trade.id), ts, r: pnl / risk,
      mfeR: Number.isFinite(Number(trade.mfeR)) ? Number(trade.mfeR) : null,
      maeR: Number.isFinite(Number(trade.maeR)) ? Number(trade.maeR) : null,
      session: trade.session ?? null, hourPrague, factors: [...unique.keys()],
    });
  }
  items.sort((a, b) => a.ts - b.ts);
  const factors = [...factorById.values()].sort((a, b) =>
    GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) || a.label.localeCompare(b.label, 'cs', { numeric: true }));
  return { trades: items, factors, skippedWithoutRisk: skipped };
}

const median = (values: number[]): number | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** 95% Wilsonův interval pro podíl úspěchů. */
export function wilson(successes: number, n: number, z = 1.96): [number, number] | null {
  if (n <= 0) return null;
  const p = successes / n;
  const denom = 1 + (z * z) / n;
  const centre = p + (z * z) / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (centre - margin) / denom), Math.min(1, (centre + margin) / denom)];
}

/**
 * Nejdelší série ztrát, kterou lze čekat v `n` obchodech při pravděpodobnosti ztráty `q`
 * (přibližně log(n·p) / log(1/q), Schilling 1990). Zaokrouhleno nahoru.
 */
export function typicalLossStreak(q: number, n = 100): number | null {
  if (!(q > 0) || q >= 1 || n <= 0) return null;
  const p = 1 - q;
  return Math.max(1, Math.ceil(Math.log(n * p) / Math.log(1 / q)));
}

/** Statistiky v R nad obchody v časovém pořadí. BE (|R| < 0,05) je mimo výhry i ztráty. */
export function setupStats(trades: readonly SetupLabTrade[]): SetupStats {
  const rs = trades.map(t => t.r);
  const wins = rs.filter(r => r >= 0.05);
  const losses = rs.filter(r => r <= -0.05);
  const decided = wins.length + losses.length;
  const ci = wilson(wins.length, decided);
  let streak = 0, maxStreak = 0, cum = 0, peak = 0, maxDd = 0;
  for (const r of rs) {
    if (r <= -0.05) { streak++; maxStreak = Math.max(maxStreak, streak); } else if (r >= 0.05) streak = 0;
    cum += r; peak = Math.max(peak, cum); maxDd = Math.max(maxDd, peak - cum);
  }
  const grossWin = wins.reduce((s, r) => s + r, 0);
  const grossLoss = -losses.reduce((s, r) => s + r, 0);
  const winRate = decided ? wins.length / decided : null;
  return {
    n: rs.length, wins: wins.length, losses: losses.length, winRate,
    winRateLow: ci?.[0] ?? null, winRateHigh: ci?.[1] ?? null,
    expectancyR: rs.length ? rs.reduce((s, r) => s + r, 0) / rs.length : null,
    sumR: rs.reduce((s, r) => s + r, 0),
    avgWinR: wins.length ? grossWin / wins.length : null,
    avgLossR: losses.length ? -grossLoss / losses.length : null,
    profitFactorR: grossLoss > 0 ? grossWin / grossLoss : null,
    maxLossStreak: maxStreak, maxDrawdownR: maxDd,
    typicalLossStreak100: winRate === null ? null : typicalLossStreak(1 - winRate, 100),
    medianMfeR: median(trades.map(t => t.mfeR).filter((v): v is number => v !== null)),
    medianMaeR: median(trades.map(t => t.maeR).filter((v): v is number => v !== null)),
  };
}

/** Obchody, které mají všechny vybrané faktory (prázdný recept = všechny obchody). */
export function matchRecipe(trades: readonly SetupLabTrade[], recipe: readonly string[]): SetupLabTrade[] {
  if (!recipe.length) return [...trades];
  return trades.filter(t => recipe.every(id => t.factors.includes(id)));
}

export interface FactorRow {
  factor: SetupFactor; stats: SetupStats;
  /** Rozdíl expectancy proti obchodům bez faktoru. */ edgeR: number | null;
  /** Expectancy v první a druhé polovině obchodů (časově). Když se znaménko nebo velikost hodně liší, je to spíš náhoda. */
  halves: [number | null, number | null];
}

/** Drží faktor v obou polovinách? 'ano' = obě kladné a ani jedna pod třetinou celku, 'ne' = znaménko se otočilo. */
export function factorHolds(row: FactorRow): 'ano' | 'ne' | 'nejisté' {
  const [a, b] = row.halves;
  if (a === null || b === null) return 'nejisté';
  if (Math.sign(a) !== Math.sign(b)) return 'ne';
  const total = Math.abs(row.stats.expectancyR ?? 0);
  return Math.min(Math.abs(a), Math.abs(b)) >= total / 3 ? 'ano' : 'nejisté';
}

/** Jednotlivé faktory seřazené podle expectancy (jen s alespoň `minN` obchody). */
export function rankFactors(dataset: SetupLabDataset, base: readonly SetupLabTrade[], minN = 10): FactorRow[] {
  const rows: FactorRow[] = [];
  const sorted = [...base].sort((a, b) => a.ts - b.ts);
  const cut = Math.floor(sorted.length / 2);
  const firstHalf = new Set(sorted.slice(0, cut).map(t => t.id));
  for (const factor of dataset.factors) {
    const withF = base.filter(t => t.factors.includes(factor.id));
    if (withF.length < minN) continue;
    const without = base.filter(t => !t.factors.includes(factor.id));
    const stats = setupStats(withF);
    const other = without.length ? setupStats(without).expectancyR : null;
    const a = withF.filter(t => firstHalf.has(t.id)), b = withF.filter(t => !firstHalf.has(t.id));
    const exp = (list: SetupLabTrade[]) => list.length >= 5 ? list.reduce((sum, t) => sum + t.r, 0) / list.length : null;
    rows.push({ factor, stats, edgeR: stats.expectancyR !== null && other !== null ? stats.expectancyR - other : null, halves: [exp(a), exp(b)] });
  }
  return rows.sort((a, b) => (b.stats.expectancyR ?? -Infinity) - (a.stats.expectancyR ?? -Infinity));
}

const pragueMonth = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit' });

/** Rozpad podle session, hodiny vstupu (Praha) nebo měsíce trhu (Praha, chronologicky). */
export function breakdown(trades: readonly SetupLabTrade[], by: 'session' | 'hour' | 'month'): Array<{ key: string; stats: SetupStats }> {
  const groups = new Map<string, SetupLabTrade[]>();
  for (const t of trades) {
    const key = by === 'session' ? (sessionFactor(t.session)?.label.replace(/^Session /, '') ?? 'Bez session')
      : by === 'month' ? (t.ts > 0 ? pragueMonth.format(new Date(t.ts)).slice(0, 7) : '?')
      : t.hourPrague === null ? '?' : `${t.hourPrague}:00`;
    const list = groups.get(key) ?? [];
    list.push(t); groups.set(key, list);
  }
  const rows = [...groups.entries()].map(([key, list]) => ({ key, stats: setupStats(list) }));
  if (by === 'month') return rows.sort((a, b) => a.key.localeCompare(b.key)).map(r => ({ ...r, key: r.key === '?' ? '?' : `${Number(r.key.slice(5, 7))}/${r.key.slice(0, 4)}` }));
  return rows.sort((a, b) => by === 'hour' ? Number.parseInt(a.key, 10) - Number.parseInt(b.key, 10) : b.stats.n - a.stats.n);
}

export interface SetupOutlook {
  horizon: number; runs: number;
  /** Medián a 95. percentil max. propadu v R za `horizon` obchodů. */
  drawdownP50: number; drawdownP95: number;
  /** Medián a 95. percentil nejdelší série ztrát. */
  streakP50: number; streakP95: number;
  /** 5., 50. a 95. percentil součtu R po `horizon` obchodech. */
  sumP5: number; sumP50: number; sumP95: number;
  /** Podíl běhů, které po `horizon` obchodech skončí pod nulou. */
  probNegative: number;
}

const percentile = (sorted: readonly number[], p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];

/**
 * „Co čekat v dalších N obchodech“: náhodné losování s vracením z vlastních výsledků v R
 * (bootstrap). Deterministické (pevné semínko), aby se čísla při překreslení neměnila.
 * Předpoklad: budoucí obchody vypadají jako dosavadní vzorek — u malého vzorku je to odhad.
 */
export function setupOutlook(rs: readonly number[], horizon = 100, runs = 2000, seed = 12345): SetupOutlook | null {
  if (rs.length < 2 || horizon < 1 || runs < 1) return null;
  let s = seed >>> 0 || 1;
  const rand = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const dds: number[] = [], streaks: number[] = [], sums: number[] = [];
  let negative = 0;
  for (let run = 0; run < runs; run++) {
    let cum = 0, peak = 0, dd = 0, streak = 0, maxStreak = 0;
    for (let i = 0; i < horizon; i++) {
      const r = rs[Math.floor(rand() * rs.length)];
      if (r <= -0.05) { streak++; if (streak > maxStreak) maxStreak = streak; } else if (r >= 0.05) streak = 0;
      cum += r; if (cum > peak) peak = cum; if (peak - cum > dd) dd = peak - cum;
    }
    dds.push(dd); streaks.push(maxStreak); sums.push(cum);
    if (cum < 0) negative++;
  }
  const asc = (a: number, b: number) => a - b;
  dds.sort(asc); streaks.sort(asc); sums.sort(asc);
  return {
    horizon, runs,
    drawdownP50: percentile(dds, 0.5), drawdownP95: percentile(dds, 0.95),
    streakP50: percentile(streaks, 0.5), streakP95: percentile(streaks, 0.95),
    sumP5: percentile(sums, 0.05), sumP50: percentile(sums, 0.5), sumP95: percentile(sums, 0.95),
    probNegative: negative / runs,
  };
}
