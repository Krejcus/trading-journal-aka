import { describe, expect, it } from 'vitest';
import { aggregateCandles, type MarketCandle } from '../services/marketData';
import {
  replayCandleCountBefore,
  rewindReplayTimeByInterval,
  replayViewportAfterStepBack,
  advanceReplayTime,
  advanceReplayTimeByInterval,
  chartReplayDelayMs,
  chartReplayShortcut,
  chartReplaySpeedDescription,
  futureAxisTimes,
  isReplayAtLatestCandle,
  nearestReplayCandleTime,
  retainReplayChartDataSeed,
  replayLatestTime,
  replayLogicalRangeAfterPrepend,
  replayStartPresetTime,
  replayViewportAfterBarsUpdate,
  pendingReplayViewport,
  revealReplayCandles,
} from '../services/chartReplay';

const candle = (time: number): MarketCandle => ({
  time,
  open: time,
  high: time + 1,
  low: time - 1,
  close: time + 0.25,
  volume: 1,
});

const candles = [candle(60), candle(120), candle(180), candle(600)];

describe('chart replay timeline', () => {
  it('never reveals a candle after the replay cursor', () => {
    expect(revealReplayCandles(candles, 179).map(row => row.time)).toEqual([60, 120]);
    expect(revealReplayCandles(candles, 180).map(row => row.time)).toEqual([60, 120, 180]);
  });

  it('builds higher timeframes only from already revealed minute bars', () => {
    const minuteBars = [candle(0), candle(60), candle(120), candle(180), candle(240), candle(300)];
    const fiveMinuteBars = aggregateCandles(revealReplayCandles(minuteBars, 120), '5m');

    expect(fiveMinuteBars).toHaveLength(1);
    expect(fiveMinuteBars[0].time).toBe(0);
    expect(fiveMinuteBars[0].close).toBe(120.25);
    expect(fiveMinuteBars[0].high).toBe(121);
  });

  it('snaps selection to the closest available candle', () => {
    expect(nearestReplayCandleTime(candles, 151)).toBe(180);
    expect(nearestReplayCandleTime(candles, 149)).toBe(120);
    expect(nearestReplayCandleTime(candles, -100)).toBe(60);
    expect(nearestReplayCandleTime(candles, 900)).toBe(600);
  });

  it('advances by available candles instead of leaking through data gaps', () => {
    expect(advanceReplayTime(candles, 120)).toBe(180);
    expect(advanceReplayTime(candles, 180)).toBe(600);
    expect(advanceReplayTime(candles, 600)).toBeNull();
  });

  it('catches up delayed playback steps without leaking intermediate bars', () => {
    expect(advanceReplayTime(candles, 60, 2)).toBe(180);
    expect(advanceReplayTime(candles, 120, 2)).toBe(600);
    expect(advanceReplayTime(candles, 180, 2)).toBeNull();
  });

  it('advances higher replay timeframes by elapsed time and lands on available data', () => {
    const minuteBars = [60, 120, 180, 240, 300, 360, 900].map(candle);

    expect(advanceReplayTimeByInterval(minuteBars, 60, 5)).toBe(360);
    expect(advanceReplayTimeByInterval(minuteBars, 360, 5)).toBe(900);
    expect(advanceReplayTimeByInterval(minuteBars, 900, 5)).toBeNull();
  });

  it('applies delayed playback catch-up to the selected replay timeframe', () => {
    const minuteBars = Array.from({ length: 20 }, (_, index) => candle(index * 60));

    expect(advanceReplayTimeByInterval(minuteBars, 0, 5, 2)).toBe(600);
  });

  it('uses TradingView-style updates per second speeds', () => {
    expect(chartReplayDelayMs(10)).toBe(100);
    expect(chartReplayDelayMs(0.5)).toBe(2_000);
    expect(chartReplayDelayMs(0.1)).toBe(10_000);
  });

  it('detects the end of available data', () => {
    expect(isReplayAtLatestCandle(candles, 599)).toBe(false);
    expect(isReplayAtLatestCandle(candles, 600)).toBe(true);
  });

  it('retires the native append target before the next gesture, including floating point noise', () => {
    const target = replayViewportAfterBarsUpdate({ from: 16499, to: 16565 }, 16561, 16562);
    expect(pendingReplayViewport(target, { from: 16500, to: 16566 })).toBeNull();
    expect(pendingReplayViewport(target, { from: 16500.000001, to: 16565.999999 })).toBeNull();
    expect(pendingReplayViewport(null, target)).toBeNull();
    expect(pendingReplayViewport(target, null)).toBe(target);
    expect(pendingReplayViewport(target, { from: 16499.75, to: 16565.75 })).toBe(target);
    expect(pendingReplayViewport(target, { from: 16500, to: 16565.5 })).toBe(target);
  });

  it('keeps a visible newest replay bar at the same screen position', () => {
    expect(replayViewportAfterBarsUpdate({ from: -10, to: 20 }, 11, 12)).toEqual({
      from: -9,
      to: 21,
    });
  });

  it('moves by every appended bar during fast replay catch-up', () => {
    expect(replayViewportAfterBarsUpdate({ from: 0, to: 10 }, 11, 14)).toEqual({
      from: 3,
      to: 13,
    });
  });

  it('does not move a viewport intentionally scrolled into history', () => {
    expect(replayViewportAfterBarsUpdate({ from: 0, to: 8 }, 11, 12)).toEqual({
      from: 0,
      to: 8,
    });
  });

  it('does not move an HTF pane while only its current candle is updating', () => {
    expect(replayViewportAfterBarsUpdate({ from: -10, to: 20 }, 11, 11)).toEqual({
      from: -10,
      to: 20,
    });
  });

  it('keeps the same bars in view after older history is prepended', () => {
    const current = Array.from({ length: 500 }, (_, index) => candle(100_000 + index * 60));
    const prepended = [
      ...Array.from({ length: 1_500 }, (_, index) => candle(index * 60)),
      ...current,
    ];
    // Uživatel se dívá na bary 100–200 dosavadní série.
    const before = { from: 100, to: 200 };
    const after = replayLogicalRangeAfterPrepend(before, 1_500);

    expect(after).toEqual({ from: 1_600, to: 1_700 });
    expect(prepended[after.from].time).toBe(current[before.from].time);
    expect(prepended[after.to].time).toBe(current[before.to].time);
  });

  it('leaves the viewport untouched when nothing was prepended', () => {
    expect(replayLogicalRangeAfterPrepend({ from: -10, to: 120 }, 0)).toEqual({ from: -10, to: 120 });
  });

  it('retains the exact ChartView seed identity when older source data is prepended', () => {
    const seed = retainReplayChartDataSeed<number>(null, 'trade:1m', () => [100, 200]);
    let rebuilt = false;
    const retained = retainReplayChartDataSeed(seed, 'trade:1m', () => {
      rebuilt = true;
      return [0, 100, 200];
    });

    expect(retained).toBe(seed);
    expect(retained.bars).toBe(seed.bars);
    expect(rebuilt).toBe(false);
  });

  it('creates a fresh ChartView seed only for a different replay pane', () => {
    const seed = retainReplayChartDataSeed<number>(null, 'trade:1m', () => [100, 200]);
    const next = retainReplayChartDataSeed(seed, 'trade:5m', () => [100]);

    expect(next).not.toBe(seed);
    expect(next.bars).toEqual([100]);
  });

});

describe('chartReplayShortcut — klávesy pro Bar Replay', () => {
  const key = (overrides: Partial<Parameters<typeof chartReplayShortcut>[0]>) => chartReplayShortcut({
    code: 'Space', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false,
    ...overrides,
  });

  it('mezerník přepíná přehrávání', () => {
    expect(key({})).toBe('toggle-play');
  });

  it('šipka doprava krokuje o svíčku', () => {
    expect(key({ code: 'ArrowRight' })).toBe('step-forward');
  });

  it('podržený mezerník nepřepíná dokola, podržená šipka krokuje dál', () => {
    expect(key({ repeat: true })).toBeNull();
    expect(key({ code: 'ArrowRight', repeat: true })).toBe('step-forward');
  });

  it('kombinace s modifikátorem patří jiným zkratkám', () => {
    expect(key({ metaKey: true })).toBeNull();
    expect(key({ ctrlKey: true })).toBeNull();
    expect(key({ altKey: true })).toBeNull();
    expect(key({ shiftKey: true })).toBeNull();
    expect(key({ code: 'ArrowRight', altKey: true })).toBeNull();
  });

  it('šipka doleva krokuje zpět, i podržená', () => {
    expect(key({ code: 'ArrowLeft' })).toBe('step-back');
    expect(key({ code: 'ArrowLeft', repeat: true })).toBe('step-back');
    expect(key({ code: 'ArrowLeft', altKey: true })).toBeNull();
  });

  it('ostatní klávesy ignoruje', () => {
    expect(key({ code: 'KeyR' })).toBeNull();
  });
});

describe('rewindReplayTimeByInterval — krok zpět', () => {
  const minutes = [0, 60, 120, 180, 300].map(time => ({ time, open: 1, high: 1, low: 1, close: 1, volume: 0 }));
  it('vrátí předchozí svíčku o interval dřív, i přes mezeru v datech', () => {
    expect(rewindReplayTimeByInterval(minutes, 180, 1)).toBe(120);
    expect(rewindReplayTimeByInterval(minutes, 300, 1)).toBe(180);
    expect(rewindReplayTimeByInterval(minutes, 300, 1, 3)).toBe(120);
  });
  it('na začátku dat dál nejde', () => {
    expect(rewindReplayTimeByInterval(minutes, 0, 1)).toBeNull();
    expect(rewindReplayTimeByInterval(minutes, null, 1)).toBeNull();
  });
});

describe('futureAxisTimes — protažení časové osy za poslední svíčku', () => {
  it('navazuje pravidelnými kroky za poslední svíčkou', () => {
    expect(futureAxisTimes(1_000, 60, 3)).toEqual([1_060, 1_120, 1_180]);
  });

  it('krok odpovídá timeframu panelu', () => {
    expect(futureAxisTimes(1_000, 300, 2)).toEqual([1_300, 1_600]);
  });

  it('bez svíček nebo s nesmyslným krokem nevrací nic', () => {
    expect(futureAxisTimes(null, 60, 5)).toEqual([]);
    expect(futureAxisTimes(undefined, 60, 5)).toEqual([]);
    expect(futureAxisTimes(1_000, 0, 5)).toEqual([]);
    expect(futureAxisTimes(1_000, 60, 0)).toEqual([]);
  });

  it('nikdy nevrátí čas poslední svíčky — ten už v datech je', () => {
    expect(futureAxisTimes(1_000, 60, 4)).not.toContain(1_000);
  });
});

describe('Bar Replay — start a popisky jako v TradingView', () => {
  const series = (count: number): MarketCandle[] => Array.from({ length: count }, (_, index) => ({
    time: 1_700_000_000 + index * 60, open: 1, high: 1, low: 1, close: 1, volume: 0,
  }));

  it('popisuje rychlost počtem kroků za sekundu', () => {
    expect(chartReplaySpeedDescription(10)).toBe('10 kroků za 1 s');
    expect(chartReplaySpeedDescription(3)).toBe('3 kroky za 1 s');
    expect(chartReplaySpeedDescription(1)).toBe('1 krok za 1 s');
    expect(chartReplaySpeedDescription(0.5)).toBe('1 krok za 2 s');
    expect(chartReplaySpeedDescription(0.3)).toBe('1 krok za 3 s');
    expect(chartReplaySpeedDescription(0.1)).toBe('1 krok za 10 s');
  });

  it('první dostupná svíčka je začátek řady', () => {
    const candles = series(100);
    expect(replayStartPresetTime(candles, 'first')).toBe(candles[0].time);
  });

  it('náhodná svíčka nechá rezervu na začátku i na konci', () => {
    const candles = series(2_000);
    expect(replayStartPresetTime(candles, 'random', () => 0)).toBe(candles[200].time);
    expect(replayStartPresetTime(candles, 'random', () => 0.999999)).toBe(candles[2_000 - 1 - 480].time);
  });

  it('náhodná svíčka funguje i na krátké řadě a nikdy nepřeteče', () => {
    for (const count of [1, 2, 3, 10, 50]) {
      const candles = series(count);
      for (const value of [0, 0.5, 0.999999]) {
        const time = replayStartPresetTime(candles, 'random', () => value);
        expect(candles.some(candle => candle.time === time)).toBe(true);
      }
    }
    expect(replayStartPresetTime([], 'random')).toBeNull();
    expect(replayStartPresetTime([], 'first')).toBeNull();
  });

  it('konec dat je poslední svíčka', () => {
    const candles = series(5);
    expect(replayLatestTime(candles)).toBe(candles[4].time);
    expect(replayLatestTime([])).toBeNull();
  });
});

describe('replayViewportAfterStepBack — krok zpět posune graf', () => {
  it('sledující graf se posune o odebrané bary doleva', () => {
    expect(replayViewportAfterStepBack({ from: 50, to: 106 }, 100, 99)).toEqual({ from: 49, to: 105 });
  });
  it('odscrollovaný do historie zůstane', () => {
    expect(replayViewportAfterStepBack({ from: 10, to: 60 }, 100, 99)).toEqual({ from: 10, to: 60 });
  });
});

describe('replayCandleCountBefore', () => {
  it('excludes the entry and every duplicate without rounding a fractional time', () => {
    const bars = [0, 60, 120, 120, 120.5, 720].map(time => ({ time }));
    for (const cursor of [-1, 0, 1, 60, 100, 120, 120.01, 120.5, 121, 720, 721]) {
      expect(replayCandleCountBefore(bars, cursor)).toBe(bars.filter(b => b.time < cursor).length);
    }
    expect(replayCandleCountBefore([], 0)).toBe(0);
  });
});
