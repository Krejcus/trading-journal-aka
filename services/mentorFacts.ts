import { replayCandleCountAt } from './chartReplay';
import { newYorkSessionHour } from './sessionCalendar';
import { backtestNoteSessionAt } from './backtestSessionNotes';
import { calculateSessionVwap } from './liquidityLevels';
import { calculateMarketStructure, type MarketCandle, type MarketStructureEvent } from './marketDataCalculations';

/**
 * Fakta trhu pro mentora v replayi: co se s Filipovým setupem stalo DO KURZORU.
 *
 * Setup (Filip 15. 12.): v okně Londýna nebo NY cena sebere extrém předchozí session
 * (sebrání levelu), closem se vrátí zpět, na 1m se změní struktura a cena se vrátí do 1m FVG z pohybu,
 * který strukturu zlomil (limit na bližší hraně). Vyšší rámce Filip 24. 12. vyřadil: všechno na 1m.
 *
 * Druhý model (Filip 23. a 24. 12.): odraz od deviace nebo levelu, zlom struktury na 1m a limit na hraně
 * 1m FVG. Po odrazu stačí první zlom, bez odrazu dva stejným směrem. SL je za posledním swingem. „Deviace“ jsou pro Filipa pásma VWAP (±1σ, ±2σ),
 * vybrání levelu se proto v textech jmenuje sebrání.
 *
 * Čistý výpočet bez modelu a bez stavu. Nikdy nečte svíčku za `cut`, takže stejný kurzor
 * dává vždy stejnou odpověď a mentor nemůže znát budoucnost.
 */
export type MentorSide = 'long' | 'short';
export type MentorWindow = 'london' | 'ny';
export type MentorBar = Pick<MarketCandle, 'time' | 'open' | 'high' | 'low' | 'close'> & Partial<Pick<MarketCandle, 'volume'>>;

export interface MentorLevel {
  key: 'asia-high' | 'asia-low' | 'london-high' | 'london-low' | 'pdh' | 'pdl' | 'day-high' | 'day-low' | `mine:${string}`;
  name: string;
  price: number;
  /** Jen vlastní hladina: odkud ji cena sebere. U ostatních to říká `key`. */
  side?: MentorSide;
  /** Od kdy hladina platí. Dřívější cena ji sebrat nemohla. */
  since?: number;
  /** Filip ho označil v přípravě session. */
  mine?: { id: string; why: string };
}

/** Level, na který Filip na začátku session ukázal. */
export interface MentorWatch {
  id: string; name: string; price: number; side: MentorSide; tags: string[]; why: string;
  /** Nakreslená hladina, ne pojmenovaný level. */
  own?: boolean;
  /** Pásmo VWAP. Hýbe se, takže `price` je jen hodnota při přípravě. */
  band?: boolean;
  /** Od kdy platí (čas přípravy). */
  since: number;
  window: MentorWindow;
}

/** Situace na trhu při přípravě, aby se z volby dalo učit i zpětně. */
export interface MentorContext {
  price: number; pace: number;
  levels: { name: string; price: number }[];
  /** Směr posledního zlomu struktury. */
  structure: { m1: MentorSide | null; m5: MentorSide | null; m15: MentorSide | null };
}

export interface MentorGap {
  minutes: 1 | 5 | 15; from: number; middle: number; closedAt: number; top: number; bottom: number;
  /** Třetí svíčka ještě běží: bližší hrana se může posunout. */
  forming?: boolean;
}

export interface MentorSetup {
  window: MentorWindow;
  side: MentorSide;
  level: MentorLevel;
  /** Kolikátá deviace téhož levelu v okně (nový extrém po návratu = další pokus). */
  attempt: number;
  sweep: { time: number };
  extreme: { time: number; price: number; depth: number };
  back?: { time: number };
  /** Zlom struktury: swing z času `from` na ceně `level` prorazila svíčka v `time`. */
  shift?: { time: number; level: number; from: number; type: 'CHoCH' | 'BoS' };
  gap?: MentorGap;
  touch?: { time: number };
  /** Cena se za levelem usadila: je to průraz, obrat už mentor nečeká. */
  broken?: { time: number };
}

export interface MentorBand { name: string; price: number }
export interface MentorBreak { time: number; level: number; from: number; type: 'CHoCH' | 'BoS' }
/** Pohyb po trendu: zlomy struktury stejným směrem za sebou, naposledy v tomhle směru. */
export interface MentorTrend {
  side: MentorSide;
  breaks: MentorBreak[];
  /** Nejnovější 1m FVG z posledního zlomu. */
  gap?: MentorGap;
  touch?: { time: number };
  /** Poslední odraz od VWAP, deviace nebo levelu. Dělá validní už první zlom. */
  bounce?: { band: string; time: number };
}

export interface MentorFacts {
  time: number;
  price: number;
  /** Průměrný rozsah posledních 20 minut v bodech. */
  pace: number;
  window: MentorWindow | null;
  windowStart: number | null;
  windowEnd: number | null;
  /** Session, na kterou se teď dá připravit: od poslední svíčky před oknem do jeho konce. */
  session: { window: MentorWindow; day: string; start: number; end: number } | null;
  levels: MentorLevel[];
  /** VWAP a jeho deviace. Prázdné, když datům chybí začátek dne nebo objem. */
  bands: MentorBand[];
  trend: MentorTrend | null;
  setups: MentorSetup[];
  /** Setup, o kterém má smysl teď mluvit. */
  focus: MentorSetup | null;
  /** Nejbližší dosud nesebraný level v otevřeném okně. */
  next: { level: MentorLevel; side: MentorSide; distance: number } | null;
}

/** Sebrané low hledá long, sebrané high short. */
export const levelSide = (level: Pick<MentorLevel, 'key' | 'side'>): MentorSide =>
  level.side ?? (level.key === 'pdl' || level.key.endsWith('low') ? 'long' : 'short');

const MINUTE = 60;
const LONDON = 'Europe/Prague';
const NEW_YORK = 'America/New_York';
const TICK = 0.25;
/** Kolik 1m close za sebou za levelem znamená průraz. */
const BROKEN_CLOSES = 10;
/** Kolik zlomů stejným směrem dělá trend i bez odrazu. */
export const TREND_BREAKS = 2;
/** Jak dlouho po konci okna se ještě sleduje rozjetý setup. */
const AFTER_WINDOW = 60 * MINUTE;

const formatters = new Map<string, Intl.DateTimeFormat>();
const wallClock = (time: number, timeZone: string): number => {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    formatters.set(timeZone, formatter);
  }
  const part = Object.fromEntries(formatter.formatToParts(time * 1000).map(p => [p.type, Number(p.value)]));
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute) / 1000;
};

/** Místní čas dne → unix. `day` je půlnoc místního dne zapsaná jako UTC. */
const localTime = (day: number, minutes: number, timeZone: string): number => {
  const wanted = day + minutes * MINUTE;
  let time = wanted;
  for (let pass = 0; pass < 2; pass += 1) time += wanted - wallClock(time, timeZone);
  return time;
};

export const indexFrom = (bars: readonly MentorBar[], time: number) => replayCandleCountAt(bars as MarketCandle[], time - 1);

const extremes = (bars: readonly MentorBar[], from: number, to: number) => {
  let high = -Infinity, low = Infinity;
  for (let i = from; i < to; i += 1) { high = Math.max(high, bars[i].high); low = Math.min(low, bars[i].low); }
  return high >= low ? { high, low } : null;
};

/** Rozsah session, jen když ji data pokrývají od začátku. Neúplný rozsah by dal falešný level. */
const sessionRange = (bars: readonly MentorBar[], start: number, end: number, count: number) => {
  if (count === 0 || bars[count - 1].time < end - MINUTE) return null;
  const from = indexFrom(bars, start), to = Math.min(count, indexFrom(bars, end));
  if (from >= to || bars[from].time > start + 30 * MINUTE) return null;
  return extremes(bars, from, to);
};

/** High a low předchozího obchodního dne (18:00 New York). */
const previousDay = (bars: readonly MentorBar[], count: number) => {
  const today = newYorkSessionHour(bars[count - 1].time).day;
  let end = count;
  while (end > 0 && newYorkSessionHour(bars[end - 1].time).day === today) end -= 1;
  if (end === 0) return null;
  const day = newYorkSessionHour(bars[end - 1].time).day;
  let start = end;
  while (start > 0 && newYorkSessionHour(bars[start - 1].time).day === day) start -= 1;
  // Data začínají uprostřed předchozího dne: extrém by nemusel být skutečný.
  if (newYorkSessionHour(bars[start].time).hour !== 18) return null;
  return extremes(bars, start, end);
};

/** Svíčky vyššího rámce: uzavřené a zvlášť rozpracovaná, jak vypadá do kurzoru. */
const framesOf = (bars: readonly MentorBar[], from: number, count: number, minutes: number): { closed: MentorBar[]; open?: MentorBar } => {
  const size = minutes * MINUTE;
  const frames: MentorBar[] = [];
  for (let i = from; i < count; i += 1) {
    const bar = bars[i], time = Math.floor(bar.time / size) * size, last = frames[frames.length - 1];
    if (last?.time === time) {
      last.high = Math.max(last.high, bar.high); last.low = Math.min(last.low, bar.low); last.close = bar.close;
    } else frames.push({ time, open: bar.open, high: bar.high, low: bar.low, close: bar.close });
  }
  const last = frames[frames.length - 1];
  const open = last && bars[count - 1].time + MINUTE < last.time + size ? frames.pop() : undefined;
  return { closed: frames, open };
};

type FoundGap = { gap: MentorGap; touch?: { time: number } };
/** Neporušené FVG ve směru obchodu, jejichž prostřední svíčka nekončí před `since`. */
export const gapsSince = (bars: readonly MentorBar[], since: number, count: number, long: boolean, sizes: readonly MentorGap['minutes'][]): FoundGap[] => {
  const found: FoundGap[] = [];
  for (const minutes of sizes) {
    const size = minutes * MINUTE;
    const { closed: frames, open } = framesOf(bars, indexFrom(bars, Math.floor(since / size) * size - 2 * size), count, minutes);
    for (let i = 2; i < frames.length; i += 1) {
      const a = frames[i - 2], b = frames[i - 1], c = frames[i];
      if (b.time + size <= since || c.time - a.time !== 2 * size) continue;
      const top = long ? c.low : a.low, bottom = long ? a.high : c.high;
      if (top - bottom < 4 * TICK) continue;
      const closedAt = c.time + size;
      // Close za vzdálenější hranou FVG ruší.
      if (frames.some(f => f.time >= closedAt && (long ? f.close < bottom : f.close > top))) continue;
      let touch: { time: number } | undefined;
      for (let j = indexFrom(bars, closedAt); j < count; j += 1) {
        if (long ? bars[j].low <= top : bars[j].high >= bottom) { touch = { time: bars[j].time }; break; }
      }
      found.push({ gap: { minutes, from: a.time, middle: b.time, closedAt, top, bottom }, touch });
    }
    // Třetí svíčka teprve běží. Bližší hrana je zatím její dosavadní extrém, před první minutou close prostřední svíčky.
    const a = frames[frames.length - 2], b = frames[frames.length - 1];
    if (!a || !b || b.time - a.time !== size || b.time + size <= since || (open && open.time !== b.time + size)) continue;
    const top = long ? Math.min(b.close, open?.low ?? b.close) : a.low, bottom = long ? a.high : Math.max(b.close, open?.high ?? b.close);
    if (top - bottom >= 8 * TICK) found.push({ gap: { minutes, from: a.time, middle: b.time, closedAt: b.time + 2 * size, top, bottom, forming: true } });
  }
  return found;
};

/** 1m FVG platí jen z pohybu od extrému po zlom struktury, jinak by ji mentor viděl skoro pořád. */
const findGap = (bars: readonly MentorBar[], extreme: number, count: number, long: boolean, shift?: number): FoundGap | null => {
  const minute = shift === undefined ? [] : gapsSince(bars, bars[extreme].time, count, long, [1]).filter(({ gap }) => gap.middle <= shift + MINUTE);
  return minute.filter(({ gap }) => !gap.forming)
    // Přednost má FVG, do které se cena už vrátila, jinak ta novější.
    .reduce<FoundGap | null>((best, next) => (!best || (!!next.touch && !best.touch)
      || (!!next.touch === !!best.touch && next.gap.closedAt > best.gap.closedAt) ? next : best), null);
};

/**
 * FVG, na kterou míří vstup: cena vstupu je na hraně nebo uvnitř. Rozdělanou FVG uzná jen
 * čekajícímu limitu, vstup za trh do běžícího pohybu je honění ceny.
 */
export function entryGap(bars: readonly MentorBar[], cut: number, order: { side: MentorSide; entry: number; limit?: boolean }, setup?: MentorSetup, trend?: MentorTrend): FoundGap | null {
  const count = replayCandleCountAt(bars as MarketCandle[], cut), long = order.side === 'long', near = 4 * TICK;
  if (count === 0) return null;
  // Po trendu platí jen 1m FVG z pohybu, který strukturu zlomil, ne libovolná starší.
  const since = trend ? trend.breaks.at(-TREND_BREAKS)?.from ?? trend.breaks[0].from : setup ? setup.extreme.time : bars[count - 1].time - 60 * MINUTE;
  // Limit tick pod trhem není čekání na hranu, ale skoro vstup za trh.
  const waits = !!order.limit && (bars[count - 1].close - order.entry) * (long ? 1 : -1) >= near;
  const edge = ({ gap }: FoundGap) => Math.abs(order.entry - (long ? gap.top : gap.bottom));
  return gapsSince(bars, since, count, long, [1])
    .filter(({ gap }) => order.entry >= gap.bottom - near && order.entry <= gap.top + near && (!gap.forming || waits))
    .sort((a, b) => Number(!!a.gap.forming) - Number(!!b.gap.forming) || edge(a) - edge(b))[0] ?? null;
}

/** Nejbližší 1m swing za cenou vstupu (a za vzdálenější hranou FVG): za něj Filip dává SL. */
export function swingBehind(bars: readonly MentorBar[], cut: number, side: MentorSide, from: number): { time: number; price: number } | null {
  const count = replayCandleCountAt(bars as MarketCandle[], cut), sign = side === 'long' ? 1 : -1;
  const edge = (i: number) => (side === 'long' ? bars[i].low : bars[i].high);
  let best: { time: number; price: number } | null = null;
  for (let i = Math.max(1, count - 90); i < count; i += 1) {
    const price = edge(i);
    if ((price - from) * sign > 0 || (price - edge(i - 1)) * sign > 0 || (i + 1 < count && (price - edge(i + 1)) * sign > 0)) continue;
    if (!best || (price - best.price) * sign >= 0) best = { time: bars[i].time, price };
  }
  return best;
}

const readSetup = (
  bars: readonly MentorBar[], window: MentorWindow, level: MentorLevel, side: MentorSide, start: number, end: number, count: number,
  structure: readonly MarketStructureEvent[],
): MentorSetup | null => {
  const long = side === 'long';
  const beyond = (i: number) => (long ? bars[i].low < level.price : bars[i].high > level.price);
  const depth = (i: number) => (long ? level.price - bars[i].low : bars[i].high - level.price);
  const past = (i: number) => (long ? bars[i].close < level.price : bars[i].close > level.price);
  let sweep = -1, extreme = -1, back = -1, attempt = 0, closes = 0, broken = -1;
  for (let i = start; i < count; i += 1) {
    const opened = bars[i].time < end;
    if (sweep < 0 ? opened && beyond(i) : back >= 0 && depth(i) > depth(extreme)) {
      // Nový extrém po návratu ruší předchozí pokus i jeho strukturu a FVG.
      if (!opened) return null;
      sweep = i; extreme = i; back = -1; attempt += 1; closes = 0;
    } else if (sweep >= 0 && depth(i) > depth(extreme)) extreme = i;
    if (sweep >= 0 && back < 0 && (long ? bars[i].close > level.price : bars[i].close < level.price)) back = i;
    closes = sweep >= 0 && past(i) ? closes + 1 : 0;
    if (back < 0 && closes >= BROKEN_CLOSES) { broken = i; break; }
  }
  if (sweep < 0) return null;
  const setup: MentorSetup = {
    window, side, level, attempt,
    sweep: { time: bars[sweep].time },
    extreme: { time: bars[extreme].time, price: long ? bars[extreme].low : bars[extreme].high, depth: depth(extreme) },
  };
  if (broken >= 0) setup.broken = { time: bars[broken].time };
  if (back < 0) return setup;
  setup.back = { time: bars[back].time };
  // Stejná struktura, jakou kreslí graf (CHoCH/BoS na 1m): první zlom ve směru setupu po extrému.
  const wanted = long ? 'bullish' : 'bearish', until = bars[count - 1].time;
  const shift = structure.find(event => event.direction === wanted && event.breakTime > bars[extreme].time && event.breakTime <= until);
  if (shift) setup.shift = { time: shift.breakTime, level: shift.price, from: shift.pivotTime, type: shift.type === 'CHoCH' ? 'CHoCH' : 'BoS' };
  const found = findGap(bars, extreme, count, long, shift?.breakTime);
  if (found) { setup.gap = found.gap; setup.touch = found.touch; }
  return setup;
};

/** Je z pohybu Filipův vstup? Po odrazu stačí první zlom, jinak musí být dva. */
export const trendReady = (trend: MentorTrend | null | undefined): trend is MentorTrend => !!trend && (trend.breaks.length >= TREND_BREAKS || !!trend.bounce);

/** Splněné kroky v pořadí: deviace, návrat, struktura, FVG, návrat do FVG. */
export const mentorSteps = (setup: MentorSetup): boolean[] => [true, !!setup.back, !!setup.shift, !!setup.gap, !!setup.touch];
export const mentorDone = (setup: MentorSetup): number => mentorSteps(setup).filter(Boolean).length;
export const mentorSetupKey = (setup: MentorSetup): string => `${setup.window}:${setup.level.key}:${setup.sweep.time}`;

/** Jak dlouho po zlomu má ještě smysl čekat na jeho 1m FVG. */
export const AFTER_BREAK = 15 * 60;
export const BANDS = [['vwap', 'VWAP'], ['upper1', '+1. deviace'], ['lower1', '−1. deviace'], ['upper2', '+2. deviace'], ['lower2', '−2. deviace']] as const;

/** VWAP od otevření obchodního dne (18:00 New York), stejný výpočet jako čáry v grafu. */
export const readBands = (bars: readonly MentorBar[], count: number) => {
  const today = newYorkSessionHour(bars[count - 1].time).day;
  let start = count;
  while (start > 0 && newYorkSessionHour(bars[start - 1].time).day === today) start -= 1;
  if (newYorkSessionHour(bars[start].time).hour !== 18) return null;
  return { start, series: calculateSessionVwap(bars.slice(start, count) as MarketCandle[], { dev1Multiplier: 1, dev2Multiplier: 2 }) };
};

const readTrend = (
  bars: readonly MentorBar[], count: number, structure: readonly MarketStructureEvent[], vwap: ReturnType<typeof readBands>, pace: number, levels: readonly { name: string; price: number; from: number }[],
): MentorTrend | null => {
  const events = [...structure].sort((a, b) => a.breakTime - b.breakTime), direction = events.at(-1)?.direction;
  if (!direction) return null;
  const turn = events.findLastIndex(event => event.direction !== direction), long = direction === 'bullish';
  // Jedna svíčka může prorazit dva swingy. Je to pořád jeden zlom.
  const breaks = events.slice(turn + 1).filter((event, i, all) => event.breakTime !== all[i - 1]?.breakTime)
    .map((event): MentorBreak => ({ time: event.breakTime, level: event.price, from: event.pivotTime, type: event.type === 'CHoCH' ? 'CHoCH' : 'BoS' }));
  const trend: MentorTrend = { side: long ? 'long' : 'short', breaks }, last = breaks.at(-1)!;
  const found = gapsSince(bars, last.from, count, long, [1]).filter(({ gap }) => !gap.forming && gap.middle <= last.time + MINUTE).at(-1);
  if (found) { trend.gap = found.gap; if (found.touch) trend.touch = found.touch; }
  {
    const near = Math.max(4 * TICK, pace * 0.15), sign = long ? 1 : -1;
    const lines: { band: string; from: number; at: (i: number) => number | null }[] = [
      ...levels.map(l => ({ band: l.name, from: l.from, at: () => l.price })),
      ...(vwap ? BANDS.map(([key, band]) => ({ band: band as string, from: vwap.start, at: (i: number) => vwap.series[key][i - vwap.start].value })) : []),
    ];
    for (const { band, from, at } of lines) {
      let touched = -1;
      for (let i = Math.max(from, count - 30); i < count; i += 1) {
        const line = at(i);
        if (line === null) continue;
        // Close za pásmem odraz ruší.
        if ((bars[i].close - line) * sign < 0) touched = -1;
        // Odraz musí přijít před zlomem, jinak s ním nesouvisí. Pozdější návrat k levelu ho nemaže.
        else if (bars[i].time <= last.time && ((long ? bars[i].low : bars[i].high) - line) * sign <= near) touched = i;
      }
      // Při shodě má přednost pásmo.
      if (touched >= 0 && (!trend.bounce || bars[touched].time >= trend.bounce.time)) trend.bounce = { band, time: bars[touched].time };
    }
  }
  return trend;
};

/** Okno, do kterého čas patří. */
export function windowAt(time: number): MentorWindow | null {
  const day = Math.floor(wallClock(time, LONDON) / 86_400) * 86_400, inside = (from: number, to: number) => time >= from && time < to;
  return inside(localTime(day, 9 * 60 + 30, NEW_YORK), localTime(day, 11 * 60, NEW_YORK)) ? 'ny' : inside(localTime(day, 9 * 60, LONDON), localTime(day, 11 * 60, LONDON)) ? 'london' : null;
}

/** Okno, které začne nejvýš za `ahead` sekund. */
export function windowSoon(time: number, ahead: number): { window: MentorWindow; start: number } | null {
  const day = Math.floor(wallClock(time, LONDON) / 86_400) * 86_400;
  const starts = [{ window: 'london' as const, start: localTime(day, 9 * 60, LONDON) }, { window: 'ny' as const, start: localTime(day, 9 * 60 + 30, NEW_YORK) }];
  return starts.find(({ start }) => time < start - MINUTE && time >= start - ahead) ?? null;
}

/** @param cut Čas poslední UZAVŘENÉ 1m svíčky, kterou smí mentor vidět. */
export function readMentorFacts(bars: readonly MentorBar[], cut: number, watch: readonly MentorWatch[] = []): MentorFacts | null {
  const count = replayCandleCountAt(bars as MarketCandle[], cut);
  if (count === 0) return null;
  const last = bars[count - 1];
  const day = Math.floor(wallClock(last.time, LONDON) / 86_400) * 86_400;
  const at = (minutes: number, zone: string) => localTime(day, minutes, zone);
  const asia = { start: at(60, LONDON), end: at(9 * 60, LONDON) };
  const windows = {
    london: { start: at(9 * 60, LONDON), end: at(11 * 60, LONDON) },
    ny: { start: at(9 * 60 + 30, NEW_YORK), end: at(11 * 60, NEW_YORK) },
  };
  // Svíčka patří do okna podle svého začátku.
  const window = (Object.keys(windows) as MentorWindow[]).find(key => last.time >= windows[key].start && last.time < windows[key].end) ?? null;

  const level = (key: MentorLevel['key'], name: string, price: number): MentorLevel => ({ key, name, price });
  const asiaRange = sessionRange(bars, asia.start, asia.end, count);
  const londonRange = sessionRange(bars, windows.london.start, windows.ny.start, count);
  const before = previousDay(bars, count);
  const asiaLevels = asiaRange ? [level('asia-low', 'Asie low', asiaRange.low), level('asia-high', 'Asie high', asiaRange.high)] : [];
  const londonLevels = londonRange ? [level('london-low', 'low Londýna', londonRange.low), level('london-high', 'high Londýna', londonRange.high)] : [];
  const dayLevels = before ? [level('pdl', 'PDL', before.low), level('pdh', 'PDH', before.high)] : [];
  const isLow = (l: MentorLevel) => levelSide(l) === 'long';

  const setups: MentorSetup[] = [];
  const structure = last.time < windows.london.start ? []
    : calculateMarketStructure(bars.slice(indexFrom(bars, asia.start), count) as MarketCandle[]);
  const own: MentorLevel[] = [];
  let next: MentorFacts['next'] = null;
  for (const key of Object.keys(windows) as MentorWindow[]) {
    const { start, end } = windows[key];
    if (last.time < start) continue;
    const from = indexFrom(bars, start);
    // Hodinu po okně se setup zmrazí, ať se k němu nepřipíše FVG z jiné session.
    const until = Math.min(count, indexFrom(bars, end + AFTER_WINDOW));
    const known = key === 'london' ? asia.end : windows.london.start;
    const used: MentorLevel[] = [];
    const mine = watch.filter(w => !w.band && w.window === key && w.since >= asia.start && w.since < end && w.since <= last.time);
    const named = [...(key === 'ny' ? londonLevels : []), ...asiaLevels, ...dayLevels].map(l => {
      const own = mine.find(w => (w.side === 'long') === isLow(l) && Math.abs(w.price - l.price) < 1);
      return own ? { ...l, mine: { id: own.id, why: own.why } } : l;
    });
    const drawn = mine.filter(w => !named.some(l => l.mine?.id === w.id))
      .map((w): MentorLevel => ({ key: `mine:${w.id}`, name: w.name, price: w.price, side: w.side, mine: { id: w.id, why: w.why } }));
    own.push(...drawn);
    for (const candidate of [...drawn, ...named]) {
      const low = isLow(candidate), side: MentorSide = low ? 'long' : 'short';
      if (used.some(l => isLow(l) === low && Math.abs(l.price - candidate.price) < 1)) continue;
      // Level, který cena sebrala už před oknem, svou likviditu ztratil.
      // Vlastní hladina platí od chvíle, kdy ji Filip označil.
      const marked = candidate.side ? indexFrom(bars, mine.find(w => w.id === candidate.mine?.id)!.since + MINUTE) : 0;
      const first = Math.max(from, marked);
      const since = candidate.side ? Math.min(marked, first) : candidate.key.startsWith('pd') ? indexFrom(bars, asia.start) : indexFrom(bars, candidate.key.startsWith('asia') ? asia.end : known);
      const gone = candidate.key.startsWith('london') ? null : extremes(bars, since, first);
      if (gone && (low ? gone.low < candidate.price : gone.high > candidate.price)) continue;
      used.push(candidate);
      const setup = readSetup(bars, key, candidate, side, first, end, until, structure);
      if (setup) {
        // Jeden pohyb přes dva levely je jedna deviace. Platí ten, který cena sebrala první.
        const twin = setups.findIndex(s => s.window === key && s.side === side && s.extreme.time === setup.extreme.time);
        if (twin < 0) setups.push(setup);
        else if (setup.sweep.time < setups[twin].sweep.time) setups[twin] = setup;
        continue;
      }
      const taken = extremes(bars, first, count);
      if (window !== key || (taken && (low ? taken.low < candidate.price : taken.high > candidate.price))) continue;
      const distance = Math.abs(last.close - candidate.price);
      if (!next || distance < next.distance) next = { level: candidate, side, distance };
    }
  }

  const current = extremes(bars, indexFrom(bars, Math.min(asia.start, last.time)), count);
  const levels: MentorLevel[] = [];
  for (const l of [...londonLevels, ...asiaLevels, ...dayLevels, ...own,
    ...(current ? [level('day-high', 'dHigh', current.high), level('day-low', 'dLow', current.low)] : [])]) {
    if (levels.some(known => Math.abs(known.price - l.price) < 1)) continue;
    const marked = l.side && watch.find(w => w.id === l.mine?.id);
    levels.push({ ...l, since: marked ? marked.since + MINUTE : l.key.startsWith('london') ? windows.london.end : l.key.startsWith('asia') ? asia.end : asia.start });
  }
  const live = setups.filter(s => !s.broken && last.time < windows[s.window].end + AFTER_WINDOW && (!window || s.window === window));
  const focus = live.reduce<MentorSetup | null>((best, s) => (!best || s.sweep.time > best.sweep.time
    || (s.sweep.time === best.sweep.time && s.extreme.depth < best.extreme.depth) ? s : best), null);
  const recent = bars.slice(Math.max(0, count - 20), count);
  const near = (Object.keys(windows) as MentorWindow[]).find(key => last.time >= windows[key].start - MINUTE && last.time < windows[key].end);
  const pace = recent.reduce((sum, bar) => sum + bar.high - bar.low, 0) / recent.length;
  const vwap = readBands(bars, count);
  return {
    time: last.time, price: last.close, pace,
    bands: vwap ? BANDS.flatMap(([key, name]) => { const price = vwap.series[key].at(-1)?.value; return price == null ? [] : [{ name, price }]; }) : [],
    trend: readTrend(bars, count, structure, vwap, pace, [
      ...[...londonLevels, ...asiaLevels, ...dayLevels].map(l => ({ ...l, from: 0 })),
      // Vlastní hladina platí až od chvíle, kdy ji Filip označil.
      ...own.map(l => ({ ...l, from: indexFrom(bars, watch.find(w => w.id === l.mine?.id)!.since + MINUTE) })),
    ]),
    window, windowStart: window && windows[window].start, windowEnd: window && windows[window].end,
    session: near ? { window: near, day: backtestNoteSessionAt(windows[near].start).day, start: windows[near].start, end: windows[near].end } : null,
    levels, setups, focus, next,
  };
}

/** Situace, ve které Filip levely vybíral. Čte jen uzavřené svíčky do `cut`. */
export function readMentorContext(bars: readonly MentorBar[], cut: number, facts: MentorFacts): MentorContext {
  const count = replayCandleCountAt(bars as MarketCandle[], cut), from = indexFrom(bars, cut - 3 * 86_400);
  const direction = (minutes: number): MentorSide | null => {
    const event = calculateMarketStructure(framesOf(bars, from, count, minutes).closed as MarketCandle[])
      .reduce<MarketStructureEvent | null>((last, e) => (!last || e.breakTime >= last.breakTime ? e : last), null);
    return event ? event.direction === 'bullish' ? 'long' : 'short' : null;
  };
  return {
    price: facts.price, pace: Math.round(facts.pace * 100) / 100,
    levels: facts.levels.filter(l => !l.side).map(({ name, price }) => ({ name, price })),
    structure: { m1: direction(1), m5: direction(5), m15: direction(15) },
  };
}
