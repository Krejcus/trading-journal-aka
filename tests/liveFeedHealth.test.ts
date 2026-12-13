import { it,expect } from 'vitest';
import { missingTradingMinutes, feedHealth, appliedTiming, receiveTiming, resetTiming } from '../lib/liveFeedHealth';
it('skips the weekend and regular CME maintenance',()=>{
  const bars = (...dates:string[])=>dates.map(iso=>({time:Date.parse(iso)/1000}));
  expect(missingTradingMinutes(bars('2026-12-11T21:59Z','2026-12-13T23:00Z'))).toBe(0);
  expect(missingTradingMinutes(bars('2026-12-10T21:59Z','2026-12-10T23:02Z'))).toBe(2);
});
it('keeps signed clock differences separate from local durations',()=>{
  resetTiming();
  receiveTiming({seq:1},0,0);
  receiveTiming({source:101,received:100,at:106,seq:3},108,20);
  appliedTiming(28);
  expect(feedHealth(30)).toEqual({sourceDelta:-1,queue:6,transport:2,browser:8,skipped:1,age:10});
  resetTiming();
  expect(feedHealth().age).toBeUndefined();
});
