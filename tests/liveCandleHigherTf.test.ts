import { describe, expect, it } from 'vitest';
import { applyLiveCandle, type LiveCandleDrawn } from '../hooks/useLiveCandleBinding';
import type { MarketCandle } from '../services/marketData';

const T0 = 1_765_000_200; // začátek 5m baru (dělitelné 300)
const B = 21_000;
const m = (i: number, o: number, h: number, l: number, c: number): MarketCandle => ({ time: T0 + i * 60, open: B + o, high: B + h, low: B + l, close: B + c, volume: 10 });
const px = (bar: Record<string, number>) => Object.fromEntries(Object.entries(bar).map(([k, v]) => [k, k === 'ts' || k === 'volume' ? v : v + B]));

function chart(bars: any[]) {
  const state = { bars: bars.map(b => ({ ...b })) };
  const controller = {
    getBars: () => state.bars,
    updateBar: (bar: any) => {
      const i = state.bars.findIndex(b => b.ts === bar.ts);
      if (i >= 0) state.bars[i] = bar; else state.bars.push(bar);
    },
    bus: { on: () => () => undefined },
    getChart: () => ({ timeScale: () => ({ getVisibleLogicalRange: () => null }) }),
  };
  return { api: { controller } as any, state };
}

describe('živá svíčka na vyšším timeframu', () => {
  it('drží rozsah a open baru z dat i u dalších ticků, když 1m data cíle zaostávají', () => {
    // Graf (5m) už má minuty 0–2: open 100, high 112, low 95.
    const { api, state } = chart([px({ ts: T0 * 1000, open: 100, high: 112, low: 95, close: 104, volume: 30 })]);
    // 1m data cíle znají jen minutu 0 (o commit pozadu).
    const raw = [m(0, 100, 103, 99, 101)];
    let live = m(3, 104, 105, 103, 104.5);
    const feed = { subscribe: () => () => undefined, current: () => live, lastPrice: () => live.close, contractMatchesData: () => true };
    const drawn = new Map<any, LiveCandleDrawn>();
    const target = { api, root: 'MNQ', timeframe: '5m' as const, rawCandles: raw };
    applyLiveCandle(feed as any, target, drawn, 0);
    expect(state.bars[0]).toMatchObject(px({ open: 100, high: 112, low: 95, close: 104.5 }));
    live = m(3, 104, 106, 103, 105.75);
    applyLiveCandle(feed as any, target, drawn, 0);
    expect(state.bars[0]).toMatchObject(px({ open: 100, high: 112, low: 95, close: 105.75 }));
  });
});
