import { describe, expect, it } from 'vitest';
import { calculateLiquidityLevels, calculateSessionVwap, updateSessionVwap } from '../services/liquidityLevels';
import { aggregateCandles, calculateIndicators, type MarketCandle } from '../services/marketDataCalculations';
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

describe('replay volume quality', () => {
  const settings = { ...DEFAULT_INDICATOR_SETTINGS.levels, showBiasTable: true, showPrevVwap: true };
  const time = Date.UTC(2026, 6, 27, 22) / 1000;
  const bar = (minute: number, price: number, volume: number | undefined): MarketCandle =>
    ({ time: time + minute * 60, open: price, high: price, low: price, close: price, volume });

  it('distinguishes no volume field from zero trades and resets at the next session', () => {
    const source = [
      bar(0, 100, 0), bar(1, 200, 1), bar(2, 300, 3), bar(3, 500, 0),
      bar(4, 400, undefined), bar(5, 800, 1), bar(1440, 150, 2),
    ];
    const expected = [null, 200, 275, 275, null, null, 150];
    const full = calculateLiquidityLevels(source, settings);
    const partial = calculateSessionVwap(source, settings);
    expect(full.vwap.map(x => x.value)).toEqual(expected);
    expect(calculateIndicators(source).vwap.map(x => x.value)).toEqual(expected);
    for (const key of ['vwap', 'upper1', 'lower1', 'upper2', 'lower2'] as const) {
      expect(partial[key]).toEqual(full[key]);
      expect(partial[key][5]).toEqual({ time: source[5].time, value: null });
    }
    expect(full.levels.some(level => level.name === 'pdVWAP')).toBe(false);
    expect(calculateLiquidityLevels(source.slice(0, -1), settings).biasRows.find(row => row.label === 'VWAP'))
      .toMatchObject({ value: '—', tone: 'muted' });
  });

  it('never promotes a missing observation to a measured zero or a partial volume in a 5m bar', () => {
    const series = [bar(0, 100, 3), bar(1, 101, undefined), bar(2, 99, 5), bar(5, 100, 0)];
    const five = aggregateCandles(series, '5m');
    expect(five[0]).toMatchObject({ high: 101, low: 99, close: 99 });
    expect(five[0].volume).toBeUndefined();
    expect(five[1].volume).toBe(0);
    expect(calculateSessionVwap(five, settings).vwap.map(p => p.value)).toEqual([null, null]);
  });

  it('repairs all later points after an in-place volume correction, including the cached prefix', () => {
    const source = [bar(0, 100, undefined), bar(1, 104, 1), bar(1440, 115, 2)];
    const first = updateSessionVwap(null, source, settings);
    expect(first.bands.vwap[1].value).toBeNull();
    source[0].volume = 3;
    const second = updateSessionVwap(first, source, settings);
    expect(second.bands.vwap[1].value).toBe(101);
    expect(second.bands).toEqual(calculateSessionVwap(source, settings));
  });
});
