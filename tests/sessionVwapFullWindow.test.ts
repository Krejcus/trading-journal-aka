import { describe, expect, it } from 'vitest';
import { calculateLiquidityLevels, calculateSessionVwap } from '../services/liquidityLevels';
import { DEFAULT_INDICATOR_SETTINGS } from '../services/chartIndicatorSettings';

const candles = (() => {
  const out = []; let p = 20_000; let seed = 7;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 6_000; i += 1) {
    const o = p; p += (r() - 0.5) * 20;
    out.push({ time: 1_796_000_000 + i * 60, open: o, high: Math.max(o, p) + r() * 5, low: Math.min(o, p) - r() * 5, close: p, volume: Math.round(r() * 300) });
  }
  return out;
})();

describe('VWAP přes všechna načtená data', () => {
  it('je bod po bodu stejné jako VWAP z levelů (i přes několik obchodních dnů)', () => {
    const settings = DEFAULT_INDICATOR_SETTINGS.levels;
    const full = calculateLiquidityLevels(candles, settings);
    const vwap = calculateSessionVwap(candles, settings);
    for (const key of ['vwap', 'upper1', 'lower1', 'upper2', 'lower2'] as const) expect(vwap[key]).toEqual(full[key]);
  });
});

describe('VWAP navazuje na předchozí výpočet', () => {
  const settings = DEFAULT_INDICATOR_SETTINGS.levels;
  it('nová svíčka i změna posledního baru dají totéž co plný výpočet', async () => {
    const { updateSessionVwap } = await import('../services/liquidityLevels');
    const first = updateSessionVwap(null, candles.slice(0, 5_000), settings);
    const grown = updateSessionVwap(first, candles.slice(0, 5_500), settings);
    expect(grown.bands).toEqual(calculateSessionVwap(candles.slice(0, 5_500), settings));
    expect(grown.lastDayStart).toBeGreaterThan(0);
    const changedLast = candles.slice(0, 5_500).map((bar, index) => (index === 5_499 ? { ...bar, close: bar.close + 3, high: bar.high + 3 } : bar));
    expect(updateSessionVwap(grown, changedLast, settings).bands).toEqual(calculateSessionVwap(changedLast, settings));
  });

  it('změna staršího baru nebo nastavení přepočítá vše', async () => {
    const { updateSessionVwap } = await import('../services/liquidityLevels');
    const first = updateSessionVwap(null, candles, settings);
    const edited = candles.map((bar, index) => (index === 10 ? { ...bar, volume: bar.volume + 500 } : bar));
    expect(updateSessionVwap(first, edited, settings).bands).toEqual(calculateSessionVwap(edited, settings));
    const other = { ...settings, dev1Multiplier: settings.dev1Multiplier + 0.5 };
    expect(updateSessionVwap(first, candles, other).bands).toEqual(calculateSessionVwap(candles, other));
    const prepended = [{ ...candles[0], time: candles[0].time - 60 }, ...candles];
    expect(updateSessionVwap(first, prepended, settings).bands).toEqual(calculateSessionVwap(prepended, settings));
  });
});

describe('VWAP: oprava baru na místě', () => {
  it('změněný starší bar ve stejném objektu přepočítá vše', async () => {
    const { updateSessionVwap } = await import('../services/liquidityLevels');
    const settings = DEFAULT_INDICATOR_SETTINGS.levels;
    const bars = candles.map(bar => ({ ...bar }));
    const first = updateSessionVwap(null, bars, settings);
    bars[10]!.volume += 500;
    bars[10]!.close += 4;
    expect(updateSessionVwap(first, bars, settings).bands).toEqual(calculateSessionVwap(bars, settings));
  });
});
