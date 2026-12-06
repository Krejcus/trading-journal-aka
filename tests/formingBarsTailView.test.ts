import { describe, expect, it } from 'vitest';
import {
  fairValueGapsWithFormingBars,
  marketStructureWithFormingBars,
  updateFairValueGapAccumulator,
  updateMarketStructureAccumulator,
} from '../services/marketDataCalculations';
import type { MarketCandle } from '../services/marketData';

/** Deterministická náhodná procházka — ať jsou v datech FVG i zlomy struktury. */
const series = (count: number, seed = 7): MarketCandle[] => {
  let state = seed;
  const random = () => { state = (state * 1_103_515_245 + 12_345) % 2_147_483_648; return state / 2_147_483_648; };
  const out: MarketCandle[] = [];
  let price = 20_000;
  for (let index = 0; index < count; index += 1) {
    const open = price;
    const close = open + (random() - 0.5) * 40;
    const high = Math.max(open, close) + random() * 15;
    const low = Math.min(open, close) - random() * 15;
    out.push({ time: 1_700_000_000 + index * 60, open, high, low, close, volume: 10 });
    price = close + (random() - 0.5) * 30;
  }
  return out;
};

const tick = (base: MarketCandle, close: number): MarketCandle => ({
  ...base, close, high: Math.max(base.high, close), low: Math.min(base.low, close),
});

describe('výpočet s tvořící se svíčkou bez kopie historie dává stejné výsledky', () => {
  it('FVG i BOS/CHoCH: přepsaný poslední bar i připsané bary, opakovaně nad týmž vstupem', () => {
    const all = series(800);
    const input = all.slice(0, 700);
    const fvgBase = updateFairValueGapAccumulator(null, input);
    const structureBase = updateMarketStructureAccumulator(null, input);
    const last = input.at(-1)!;
    for (let step = 0; step < 60; step += 1) {
      const close = last.close + (step - 30) * 4;
      const replaced = tick(last, close);
      const extra = all.slice(700, 700 + (step % 4)).map(bar => ({ ...bar, volume: 0 }));
      const tail = [replaced, ...extra];
      const full = [...input.slice(0, -1), { ...replaced, volume: last.volume }, ...extra];
      expect(fairValueGapsWithFormingBars(fvgBase, input, tail)).toEqual(updateFairValueGapAccumulator(null, full).gaps);
      expect(marketStructureWithFormingBars(structureBase, input, tail)).toEqual(updateMarketStructureAccumulator(null, full).events);
      // Jen připsané bary (poslední bar dat beze změny).
      const appended = all.slice(700, 701 + (step % 3)).map(bar => ({ ...bar, volume: 0 }));
      const fullAppended = [...input, ...appended];
      expect(fairValueGapsWithFormingBars(fvgBase, input, appended)).toEqual(updateFairValueGapAccumulator(null, fullAppended).gaps);
      expect(marketStructureWithFormingBars(structureBase, input, appended)).toEqual(updateMarketStructureAccumulator(null, fullAppended).events);
    }
    // Vstup ani akumulátor se výpočty nezměnily.
    expect(input).toEqual(all.slice(0, 700));
    expect(fairValueGapsWithFormingBars(fvgBase, input, [])).toEqual(updateFairValueGapAccumulator(null, input).gaps);
  });
});
