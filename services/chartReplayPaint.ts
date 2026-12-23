import { nearestCandleIndex } from './candleSearch';
import type { MarketCandle, MarketStructureEvent } from './marketDataCalculations';

// Panels sharing one source and cursor can share its immutable revealed prefix.
// Keep only the latest prefix; old replay views must not accumulate in a cache.
const revealedPrefixes = new WeakMap<MarketCandle[], { count: number; candles: MarketCandle[] }>();
export const sharedRevealedCandles = (source: MarketCandle[], count: number): MarketCandle[] => {
  const safeCount = Math.max(0, Math.min(source.length, count));
  if (safeCount === source.length) return source;
  const previous = revealedPrefixes.get(source);
  if (previous?.count === safeCount) return previous.candles;
  const candles = source.slice(0, safeCount);
  revealedPrefixes.set(source, { count: safeCount, candles });
  return candles;
};

/**
 * Panel má v grafu zapsanou právě tuhle řadu svíček. Záměrně mimo komponentu: funkce vytvořená
 * v panelu by držela celé jeho vykreslení, přes kontext workspace i předchozí ovládání panelu
 * a s ním svíčky všech minulých kroků replaye (paměť rostla o desítky MB za minutu).
 */
export const seriesReady = (committed: { readonly current: MarketCandle[] }, candles: MarketCandle[]) =>
  (): boolean => committed.current === candles;

/** Same first-wins key and order as the overlay's former quadratic findIndex. */
export const uniqueStructureEvents = (events: MarketStructureEvent[]): MarketStructureEvent[] => {
  const seen = new Set<string>();
  return events.filter(event => {
    const key = JSON.stringify([event.pivotTime, event.breakTime, event.price, event.type]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export const retainEqualNumbers = (previous: number[], next: number[]): number[] =>
  previous.length === next.length && previous.every((value, index) => value === next[index]) ? previous : next;

/** Exact OHLC lookup. Never substitute a nearby candle in a gap or future space. */
export function replayLegendLookup(candles: readonly MarketCandle[]) {
  return {
    get(time: number) {
      const index = nearestCandleIndex(candles, time);
      const candle = candles[index];
      if (!candle || candle.time !== time) return undefined;
      return { candle, previousClose: candles[index - 1]?.close };
    },
  };
}

// A controller receives millisecond timestamps. Do not send an unchanged
// matching bar before each append — each update invalidates every series.
export const matchesReplayBar = (
  shown: { ts: number; open: number; high: number; low: number; close: number; volume?: number } | undefined,
  next: MarketCandle,
): boolean => !!shown && shown.ts === next.time * 1000 && shown.open === next.open && shown.high === next.high
  && shown.low === next.low && shown.close === next.close && shown.volume === next.volume;

export interface ReplayAxisBuffer {
  last: number;
  interval: number;
  end: number;
}

// A contiguous advance replaces whitespace with actual candles on exactly
// the same timestamps. Reseed after a gap, rewind or timeframe change so there
// are no leftover whitespace slots between real bars.
export function replayAxisBuffer(
  previous: ReplayAxisBuffer | null, last: number, interval: number, minimum: number,
): ReplayAxisBuffer {
  if (previous && previous.interval === interval && (last === previous.last || last === previous.last + interval)
    && last + interval * minimum <= previous.end) return { ...previous, last };
  return { last, interval, end: last + interval * (minimum + 32) };
}
