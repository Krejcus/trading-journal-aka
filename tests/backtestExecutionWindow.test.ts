import { describe, expect, it } from 'vitest';
import { executionTimeline, executionWindow } from '../services/backtestExecutionWindow';
import { timeframeBucketStart, type MarketTimeframe } from '../services/marketDataCalculations';

describe('execution markers on the chart time scale', () => {
  it('excludes other runs, symbols and unrevealed fills without changing identity every tick', () => {
    const row = { runId: 'active', instrument: 'MNQ', t: 60 };
    const timeline = executionTimeline([row, { ...row, runId: 'other' }, { ...row, instrument: 'NQ' },
      { ...row, t: 120 }, { ...row, t: NaN }], 'active', 'MNQ', x => x.t);
    expect(timeline(59)).toEqual([]);
    expect(timeline(60)).toEqual([row]);
    expect(timeline(120)).toEqual([row, { ...row, t: 120 }]);
    expect(timeline(180)).toBe(timeline(120));
  });

  const cursor = Date.parse('2026-08-21T14:00:00Z') / 1000;
  it('projects both ends to the chart bucket and preserves the actual fill times', () => {
    const t = { start: cursor - 2400, end: cursor - 2220 };
    const screen = executionWindow([t], '15m', row => row.start, row => row.end);
    const matches: unknown[] = [];
    screen(cursor - 2700, cursor - 2700, (...args) => matches.push(args));
    expect(matches).toEqual([[t, cursor - 2700, cursor - 2700]]);
    expect(t.end).toBe(cursor - 2220);
  });

  it('retains a line that crosses both edges and discards unrelated history', () => {
    const spans = [[0, 1000], [300, 360], [420, 540], [2400, 3600], [600, 600], [NaN, NaN], [600, 500]];
    const each = executionWindow(spans, '1m', x => x[0], x => x[1]);
    const hits: number[][] = [];
    each(600, 660, row => hits.push(row));
    expect(hits).toEqual([spans[0], spans[4]]);
  });

  it.each<MarketTimeframe>(['1m', '5m', '15m', '45m', '4h', '1d', 'W', 'M'])(
    'matches a full scan for unordered executions, repeated buckets and gaps on %s', timeframe => {
      const trades = Array.from({ length: 230 }, (_, k) => ({
        id: k, start: cursor - (k * 6737 % 65031) * 60, length: (k % 17) * 240,
      }));
      const each = executionWindow(trades, timeframe, t => t.start, t => t.start + t.length);
      const points = trades.map(t => [timeframeBucketStart(t.start, timeframe), timeframeBucketStart(t.start + t.length, timeframe)]);
      for (let i = 0; i < 80; i++) {
        const a = cursor - i * 57000, b = a + 45 * 60;
        const hits: number[] = [];
        each(a, b, t => hits.push(t.id));
        const full = trades.filter((_, n) => points[n][0] <= b && points[n][1] >= a);
        expect(hits.sort((x, y) => x - y)).toEqual(full.map(t => t.id));
      }
    });
});
