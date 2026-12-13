import { aggregateCandles, type MarketCandle, type MarketTimeframe } from './marketDataCalculations';

interface Entry { input: Float64Array; results: Map<MarketTimeframe, MarketCandle[]> }
const cache = new WeakMap<MarketCandle, Entry>();
function sameInput(rows: MarketCandle[], input: Float64Array): boolean {
  if (input.length !== rows.length * 6) return false;
  for (let i = 0; i < rows.length; i++) {
    const c = rows[i], j = i * 6;
    if (c.time !== input[j] || c.open !== input[j + 1] || c.high !== input[j + 2]
      || c.low !== input[j + 3] || c.close !== input[j + 4] || c.volume !== input[j + 5]) return false;
  }
  return true;
}
function snapshot(rows: MarketCandle[]): Float64Array {
  const input = new Float64Array(rows.length * 6);
  rows.forEach((c, i) => { const j = i * 6; input[j] = c.time; input[j + 1] = c.open; input[j + 2] = c.high; input[j + 3] = c.low; input[j + 4] = c.close; input[j + 5] = c.volume; });
  return input;
}
const copy = (rows: MarketCandle[]) => rows.map(c => ({ ...c }));

// Shared row identities survive appends and partial repairs. Verify each block
// by value too, so in-place corrections cannot reuse an obsolete result.
const BLOCK = 1024;
export function aggregateVerifiedCandles(rows: MarketCandle[], timeframe: MarketTimeframe): MarketCandle[] {
  if (timeframe === '1m' || rows.length < 64) return aggregateCandles(rows, timeframe);
  const result: MarketCandle[] = [];
  for (let offset = 0; offset < rows.length; offset += BLOCK) {
    const slice = rows.slice(offset, offset + BLOCK);
    const key = slice[0];
    let entry = cache.get(key);
    if (!entry || !sameInput(slice, entry.input)) {
      entry = { input: snapshot(slice), results: new Map() };
      cache.set(key, entry);
    }
    let bars = entry.results.get(timeframe);
    if (!bars) {
      bars = aggregateCandles(slice, timeframe);
      if (entry.results.size >= 12) entry.results.delete(entry.results.keys().next().value!);
      entry.results.set(timeframe, bars);
    }
    const last = result.at(-1);
    const head = bars[0];
    if (last && head && last.time === head.time) {
      last.high = Math.max(last.high, head.high);
      last.low = Math.min(last.low, head.low);
      last.close = head.close;
      last.volume += head.volume;
      result.push(...copy(bars.slice(1)));
    } else result.push(...copy(bars));
  }
  return result;
}
