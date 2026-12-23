import { replayCandleCountAt } from './chartReplay';
import { newYorkSessionHour } from './sessionCalendar';
import { calculateMarketStructure, type MarketCandle, type MarketStructureEvent } from './marketDataCalculations';

/**
 * Fakta trhu pro mentora v replayi: co se s Filipovým setupem stalo DO KURZORU.
 *
 * Setup (Filip 15. 12.): v okně Londýna nebo NY cena sebere extrém předchozí session
 * (deviace), closem se vrátí zpět, na 1m se změní struktura a cena se vrátí do FVG 5m/15m.
 *
 * Čistý výpočet bez modelu a bez stavu. Nikdy nečte svíčku za `cut`, takže stejný kurzor
 * dává vždy stejnou odpověď a mentor nemůže znát budoucnost.
 */
export type MentorSide = 'long' | 'short';
export type MentorWindow = 'london' | 'ny';
export type MentorBar = Pick<MarketCandle, 'time' | 'open' | 'high' | 'low' | 'close'>;

export interface MentorLevel {
  key: 'asia-high' | 'asia-low' | 'london-high' | 'london-low' | 'pdh' | 'pdl' | 'day-high' | 'day-low';
  name: string;
  price: number;
}

export interface MentorGap { minutes: 5 | 15; from: number; middle: number; closedAt: number; top: number; bottom: number }

export interface MentorSetup {
  window: MentorWindow;
  side: MentorSide;
  level: MentorLevel;
  /** Kolikátá deviace téhož levelu v okně (nový extrém po návratu = další pokus). */
  attempt: number;
  sweep: { time: number };
  extreme: { time: number; price: number; depth: number };
  back?: { time: number };
  shift?: { time: number; level: number };
  gap?: MentorGap;
  touch?: { time: number };
}

export interface MentorFacts {
  time: number;
  price: number;
  /** Průměrný rozsah posledních 20 minut v bodech. */
  pace: number;
  window: MentorWindow | null;
  windowStart: number | null;
  windowEnd: number | null;
  levels: MentorLevel[];
  setups: MentorSetup[];
  /** Setup, o kterém má smysl teď mluvit. */
  focus: MentorSetup | null;
  /** Nejbližší dosud nesebraný level v otevřeném okně. */
  next: { level: MentorLevel; side: MentorSide; distance: number } | null;
}

const MINUTE = 60;
const LONDON = 'Europe/Prague';
const NEW_YORK = 'America/New_York';
const TICK = 0.25;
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

const indexFrom = (bars: readonly MentorBar[], time: number) => replayCandleCountAt(bars as MarketCandle[], time - 1);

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

/** Uzavřené svíčky vyššího rámce. Rozpracovaná svíčka se nevrací. */
const closedFrames = (bars: readonly MentorBar[], from: number, count: number, minutes: number): MentorBar[] => {
  const size = minutes * MINUTE;
  const frames: MentorBar[] = [];
  for (let i = from; i < count; i += 1) {
    const bar = bars[i], time = Math.floor(bar.time / size) * size, last = frames[frames.length - 1];
    if (last?.time === time) {
      last.high = Math.max(last.high, bar.high); last.low = Math.min(last.low, bar.low); last.close = bar.close;
    } else frames.push({ time, open: bar.open, high: bar.high, low: bar.low, close: bar.close });
  }
  const last = frames[frames.length - 1];
  if (last && bars[count - 1].time + MINUTE < last.time + size) frames.pop();
  return frames;
};

const findGap = (
  bars: readonly MentorBar[], sweep: number, count: number, long: boolean,
): { gap: MentorGap; touch?: { time: number } } | null => {
  let best: { gap: MentorGap; touch?: { time: number } } | null = null;
  for (const minutes of [5, 15] as const) {
    const size = minutes * MINUTE;
    const start = indexFrom(bars, Math.floor(bars[sweep].time / size) * size - 2 * size);
    const frames = closedFrames(bars, start, count, minutes);
    for (let i = 2; i < frames.length; i += 1) {
      const a = frames[i - 2], b = frames[i - 1], c = frames[i];
      if (b.time + size <= bars[sweep].time || c.time - a.time !== 2 * size) continue;
      const top = long ? c.low : a.low, bottom = long ? a.high : c.high;
      if (top - bottom < 4 * TICK) continue;
      const closedAt = c.time + size;
      // Close za vzdálenější hranou FVG ruší.
      if (frames.some(f => f.time >= closedAt && (long ? f.close < bottom : f.close > top))) continue;
      let touch: { time: number } | undefined;
      for (let j = indexFrom(bars, closedAt); j < count; j += 1) {
        if (long ? bars[j].low <= top : bars[j].high >= bottom) { touch = { time: bars[j].time }; break; }
      }
      const gap: MentorGap = { minutes, from: a.time, middle: b.time, closedAt, top, bottom };
      // Přednost má FVG, do které se cena už vrátila, jinak ta novější.
      if (!best || (!!touch && !best.touch) || (!!touch === !!best.touch && closedAt > best.gap.closedAt)) best = { gap, touch };
    }
  }
  return best;
};

const readSetup = (
  bars: readonly MentorBar[], window: MentorWindow, level: MentorLevel, side: MentorSide, start: number, end: number, count: number,
  structure: readonly MarketStructureEvent[],
): MentorSetup | null => {
  const long = side === 'long';
  const beyond = (i: number) => (long ? bars[i].low < level.price : bars[i].high > level.price);
  const depth = (i: number) => (long ? level.price - bars[i].low : bars[i].high - level.price);
  let sweep = -1, extreme = -1, back = -1, attempt = 0;
  for (let i = start; i < count; i += 1) {
    const opened = bars[i].time < end;
    if (sweep < 0 ? opened && beyond(i) : back >= 0 && depth(i) > depth(extreme)) {
      // Nový extrém po návratu ruší předchozí pokus i jeho strukturu a FVG.
      if (!opened) return null;
      sweep = i; extreme = i; back = -1; attempt += 1;
    } else if (sweep >= 0 && depth(i) > depth(extreme)) extreme = i;
    if (sweep >= 0 && back < 0 && (long ? bars[i].close > level.price : bars[i].close < level.price)) back = i;
  }
  if (sweep < 0) return null;
  const setup: MentorSetup = {
    window, side, level, attempt,
    sweep: { time: bars[sweep].time },
    extreme: { time: bars[extreme].time, price: long ? bars[extreme].low : bars[extreme].high, depth: depth(extreme) },
  };
  if (back < 0) return setup;
  setup.back = { time: bars[back].time };
  // Stejná struktura, jakou kreslí graf (CHoCH/BoS na 1m): první zlom ve směru setupu po extrému.
  const wanted = long ? 'bullish' : 'bearish', until = bars[count - 1].time;
  const shift = structure.find(event => event.direction === wanted && event.breakTime > bars[extreme].time && event.breakTime <= until);
  if (shift) setup.shift = { time: shift.breakTime, level: shift.price };
  const found = findGap(bars, sweep, count, long);
  if (found) { setup.gap = found.gap; setup.touch = found.touch; }
  return setup;
};

/** Splněné kroky v pořadí: deviace, návrat, struktura, FVG, návrat do FVG. */
export const mentorSteps = (setup: MentorSetup): boolean[] => [true, !!setup.back, !!setup.shift, !!setup.gap, !!setup.touch];
export const mentorDone = (setup: MentorSetup): number => mentorSteps(setup).filter(Boolean).length;
export const mentorSetupKey = (setup: MentorSetup): string => `${setup.window}:${setup.level.key}:${setup.sweep.time}`;

/** @param cut Čas poslední UZAVŘENÉ 1m svíčky, kterou smí mentor vidět. */
export function readMentorFacts(bars: readonly MentorBar[], cut: number): MentorFacts | null {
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
  const isLow = (l: MentorLevel) => l.key === 'pdl' || l.key.endsWith('low');

  const setups: MentorSetup[] = [];
  const structure = last.time < windows.london.start ? []
    : calculateMarketStructure(bars.slice(indexFrom(bars, asia.start), count) as MarketCandle[]);
  let next: MentorFacts['next'] = null;
  for (const key of Object.keys(windows) as MentorWindow[]) {
    const { start, end } = windows[key];
    if (last.time < start) continue;
    const from = indexFrom(bars, start);
    // Hodinu po okně se setup zmrazí, ať se k němu nepřipíše FVG z jiné session.
    const until = Math.min(count, indexFrom(bars, end + AFTER_WINDOW));
    const known = key === 'london' ? asia.end : windows.london.start;
    const used: MentorLevel[] = [];
    for (const candidate of [...(key === 'ny' ? londonLevels : []), ...asiaLevels, ...dayLevels]) {
      const low = isLow(candidate), side: MentorSide = low ? 'long' : 'short';
      if (used.some(l => isLow(l) === low && Math.abs(l.price - candidate.price) < 1)) continue;
      // Level, který cena sebrala už před oknem, svou likviditu ztratil.
      const since = candidate.key.startsWith('pd') ? indexFrom(bars, asia.start) : indexFrom(bars, candidate.key.startsWith('asia') ? asia.end : known);
      const gone = candidate.key.startsWith('london') ? null : extremes(bars, since, from);
      if (gone && (low ? gone.low < candidate.price : gone.high > candidate.price)) continue;
      used.push(candidate);
      const setup = readSetup(bars, key, candidate, side, from, end, until, structure);
      if (setup) {
        // Jeden pohyb přes dva levely je jedna deviace. Platí ten, který cena sebrala první.
        const twin = setups.findIndex(s => s.window === key && s.side === side && s.extreme.time === setup.extreme.time);
        if (twin < 0) setups.push(setup);
        else if (setup.sweep.time < setups[twin].sweep.time) setups[twin] = setup;
        continue;
      }
      const taken = extremes(bars, from, count);
      if (window !== key || (taken && (low ? taken.low < candidate.price : taken.high > candidate.price))) continue;
      const distance = Math.abs(last.close - candidate.price);
      if (!next || distance < next.distance) next = { level: candidate, side, distance };
    }
  }

  const current = extremes(bars, indexFrom(bars, Math.min(asia.start, last.time)), count);
  const levels: MentorLevel[] = [];
  for (const l of [...londonLevels, ...asiaLevels, ...dayLevels,
    ...(current ? [level('day-high', 'dHigh', current.high), level('day-low', 'dLow', current.low)] : [])]) {
    if (!levels.some(known => Math.abs(known.price - l.price) < 1)) levels.push(l);
  }
  const live = setups.filter(s => last.time < windows[s.window].end + AFTER_WINDOW && (!window || s.window === window));
  const focus = live.reduce<MentorSetup | null>((best, s) => (!best || s.sweep.time > best.sweep.time
    || (s.sweep.time === best.sweep.time && s.extreme.depth < best.extreme.depth) ? s : best), null);
  const recent = bars.slice(Math.max(0, count - 20), count);
  return {
    time: last.time, price: last.close,
    pace: recent.reduce((sum, bar) => sum + bar.high - bar.low, 0) / recent.length,
    window, windowStart: window && windows[window].start, windowEnd: window && windows[window].end,
    levels, setups, focus, next,
  };
}
