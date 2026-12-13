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

it('keeps a Rithmic volume-only update and lets legacy feeds retain their original volume', () => {
  for (const carriesVolume of [true,false]) {
    const live=m(0,0,1,-1,0);
    const {api,state}=chart([px({ts:T0*1000,open:0,high:1,low:-1,close:0,volume:5})]);
    const drawn=new Map();
    for (const volume of [17,26]) {
      applyLiveCandle({subscribe:()=>()=>{}, current:()=>({...live,volume}),lastPrice:()=>live.close,carriesVolume},
        {api,root:'MNQ',timeframe:'1m',rawCandles:[live]},drawn);
      expect(state.bars[0].volume).toBe(carriesVolume?volume:5);
    }
  }
});

it('repairs only the stale 15m panel and rejects a genuinely older tick', () => {
  const start=Date.UTC(2026,11,11,14,30)/1000;
  const rows=Array.from({length:5},(_,i)=>({...m(i,0,1,-1,0),time:start+i*60}));
  const live=rows.at(-1)!;
  const wrong=px({ts:live.time*1000,open:0,high:1,low:-1,close:0,volume:10});
  const right=chart([wrong]), left=chart([wrong]);
  right.api.controller.setData=(bars:any[])=>{right.state.bars=bars;};
  const feed={subscribe:()=>()=>{},current:()=>live,lastPrice:()=>live.close,carriesVolume:true};
  const target={api:right.api,root:'MNQ',timeframe:'15m' as const,rawCandles:rows,series:()=>[rows[0]]};
  expect(applyLiveCandle(feed,target,new Map())).toBe(true);
  expect(right.state.bars[0]).toMatchObject({ts:start*1000,volume:50});
  expect(left.state.bars[0].ts).toBe(live.time*1000);
  right.state.bars=[{...wrong,ts:(live.time+900)*1000}];
  expect(applyLiveCandle(feed,target,new Map())).toBe(false);
  expect(right.state.bars[0].ts).toBe((live.time+900)*1000);
});
