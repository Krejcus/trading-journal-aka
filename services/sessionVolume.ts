// A zero-size bar has a known weight. A price-only bar invalidates the
// cumulative VWAP from that bar to the session reset, including its bands.
// Keeping a point for every timestamp prevents stale lookups and index drift.
export type VolumeTotals = { volume: number | null; pv: number; pv2: number };

export function sessionVolume(): VolumeTotals {
  return { volume: 0, pv: 0, pv2: 0 };
}

export function sumMarketVolume(left?: number, right?: number): number | undefined {
  if (left == null || right == null || !Number.isFinite(left) || !Number.isFinite(right) || left < 0 || right < 0) return undefined;
  return left + right;
}

export function accumulateVwap(totals: VolumeTotals, candle: {
  high: number; low: number; close: number; volume?: number;
}): { mean: number; deviation: number } | null {
  const size = candle.volume;
  if (totals.volume === null || size == null || !Number.isFinite(size) || size < 0) {
    totals.volume = null;
    return null;
  }
  const typical = (candle.high + candle.low + candle.close) / 3;
  totals.volume += size;
  totals.pv += typical * size;
  totals.pv2 += typical * typical * size;
  if (totals.volume === 0) return null;
  const mean = totals.pv / totals.volume;
  return { mean, deviation: Math.sqrt(Math.max(0, totals.pv2 / totals.volume - mean * mean)) };
}
