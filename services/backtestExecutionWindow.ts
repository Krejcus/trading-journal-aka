import type { BacktestClosedTrade, BacktestFill } from './backtestTypes';
import type { BacktestExecutionMarker } from './backtestExecutionMarkers';
import { isReplayTime } from './backtestRealizations';
import { timeframeBucketStart, type MarketTimeframe } from './marketDataCalculations';

interface TimedPoint<T> {
  from: number;
  to: number;
  furthest: number;
  item: T;
}

/**
 * Coordinate conversion is expensive during a pan. Index the source times
 * once per fill or timeframe change. Keep the actual trade times for review.
 * The cumulative maximum retains connectors spanning the entire viewport,
 * even when a shorter trade ended later in the input array.
 */
export function executionWindow<T>(
  items: readonly T[], timeframe: MarketTimeframe,
  start: (item: T) => number, end?: (item: T) => number,
) {
  const points: TimedPoint<T>[] = [];
  for (const item of items) {
    const first = start(item);
    const last = end ? end(item) : first;
    if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) continue;
    const from = timeframeBucketStart(first, timeframe);
    const to = last === first ? from : timeframeBucketStart(last, timeframe);
    points.push({ from, to, item, furthest: to });
  }
  points.sort((a, b) => a.from - b.from);
  for (let i = 1; i < points.length; i++) points[i].furthest = Math.max(points[i - 1].furthest, points[i].to);
  return (left: number, right: number, visit: (item: T, from: number, to: number) => void) => {
    let low = 0, high = points.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (points[mid].furthest < left) low = mid + 1;
      else high = mid;
    }
    for (let i = low; i < points.length && points[i].from <= right; i++) {
      const point = points[i];
      if (point.to >= left) visit(point.item, point.from, point.to);
    }
  };
}

/** A reversal marks both sides. Prefer the receipt of the actual closing order. */
export function closedTradeForExecution(
  marker: BacktestExecutionMarker, trades: readonly BacktestClosedTrade[], fill?: BacktestFill,
): BacktestClosedTrade | undefined {
  const entrySide = marker.side === 'buy' ? 'Long' : 'Short';
  const matches = (trade: BacktestClosedTrade) =>
    trade.instrument === marker.instrument && (!fill?.runId || trade.runId === fill.runId);
  const exit = (trade: BacktestClosedTrade) => matches(trade) && trade.direction !== entrySide
    && trade.exitTime === marker.time && trade.exitPrice === marker.price;
  if (fill?.orderId && fill.reason !== 'entry') {
    const exact = trades.find(t => t.exitOrderId === fill.orderId && exit(t)
      && (!fill.closedPositionId || !t.positionId || t.positionId === fill.closedPositionId));
    if (exact) return exact;
  }
  if (fill?.closedPositionId) {
    return trades.find(t => t.positionId === fill.closedPositionId && exit(t)
      && (!fill.orderId || !t.exitOrderId || t.exitOrderId === fill.orderId));
  }
  if (fill?.positionId) {
    return trades.find(t => t.positionId === fill.positionId && matches(t) && t.direction === entrySide
      && t.entryTime <= marker.time && t.exitTime >= marker.time);
  }
  // Old sessions can lack order/position ids. Never use a time by itself.
  return trades.find(t => {
    if (!matches(t)) return false;
    if (t.direction === entrySide) {
      return (!fill || fill.reason === 'entry' || fill.reason === 'order')
        && t.entryTime === marker.time && t.entryPrice === marker.price;
    }
    return fill?.reason !== 'entry' && exit(t) && (!fill?.orderId || !t.exitOrderId || t.exitOrderId === fill.orderId);
  });
}


/** Only expose events from the current run that have actually been revealed.
 * Most ticks change only the cursor. Return the same array in that case. */
export function executionTimeline<T extends { runId?: string; instrument: string }>(
  rows: T[], runId: string, instrument: string, time: (item: T) => number,
) {
  let latest = -Infinity;
  const scoped = rows.filter(row => {
    if (row.instrument !== instrument || (row.runId && row.runId !== runId)) return false;
    const at = time(row);
    if (!isReplayTime(at)) return false;
    if (latest < at) latest = at;
    return true;
  });
  return (through: number) => through >= latest ? scoped : scoped.filter(row => time(row) <= through);
}
