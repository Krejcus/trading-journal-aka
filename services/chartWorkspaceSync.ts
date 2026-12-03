import type { ChartViewApi } from '@getcandlekit/charts/react';
import type { IChartApi, Time, UTCTimestamp } from 'lightweight-charts';
import { timeframeMinutes, type MarketCandle, type MarketTimeframe } from './marketData';
import { roundNqMnqPriceToTick } from './chartPriceTick';
import { dispatchExactCrosshairSync, mouseOverChart } from './chartCrosshairPrecision';

export interface ChartWorkspaceSyncSettings {
  symbol: boolean;
  interval: boolean;
  crosshair: boolean;
  time: boolean;
  dateRange: boolean;
  drawings: boolean;
}

export interface WorkspaceChartSyncControl {
  chartApi: ChartViewApi | null;
  candles?: MarketCandle[];
  getCandles?: () => MarketCandle[];
  /** Timeframe panelu — mřížka osy budoucnosti za poslední svíčkou. */
  config?: { timeframe?: MarketTimeframe };
}

const currentCandles = (control: WorkspaceChartSyncControl): MarketCandle[] =>
  control.getCandles?.() ?? control.candles ?? [];

const nearestCandle = (candles: MarketCandle[], time: number) => {
  if (!candles.length) return null;
  let low = 0;
  let high = candles.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (candles[middle].time < time) low = middle + 1;
    else high = middle - 1;
  }
  if (low <= 0) return candles[0];
  if (low >= candles.length) return candles[candles.length - 1];
  return Math.abs(candles[low].time - time) < Math.abs(candles[low - 1].time - time)
    ? candles[low]
    : candles[low - 1];
};

/** Časový rozsah, který má panel právě na obrazovce (v sekundách). */
const visibleTimeRange = (chart: IChartApi): { from: number; to: number } | null => {
  try {
    const range = chart.timeScale().getVisibleRange();
    if (!range) return null;
    const from = Number(range.from);
    const to = Number(range.to);
    return Number.isFinite(from) && Number.isFinite(to) ? { from, to } : null;
  } catch {
    // Rozebraný graf při přeskládání layoutu — synchronizace ho jen přeskočí.
    return null;
  }
};

/**
 * Svíčka, na kterou se má přenést kurzor z druhého panelu — nebo `null`, když
 * tam pro daný čas není co ukázat.
 *
 * Nejbližší svíčka sama o sobě nestačí: hledání se na okrajích zarazí o krajní
 * prvek pole, takže čas mimo data skončil vždycky na první nebo poslední
 * svíčce. Panel odscrollovaný do jiného období pak dostal kurzor přilepený na
 * kraj grafu — a protože ho tam vracela každá další událost, sám nezmizel.
 */
export const syncedCrosshairCandle = (params: {
  candles: MarketCandle[];
  time: number;
  visibleRange: { from: number; to: number } | null;
}): MarketCandle | null => {
  const { candles, time, visibleRange } = params;
  if (!Number.isFinite(time)) return null;
  const candle = nearestCandle(candles, time);
  if (!candle || !visibleRange) return null;
  // Porovnáváme čas kurzoru, ne nalezené svíčky: na vyšším timeframe leží
  // začátek svíčky klidně hodiny před pozicí kurzoru, ale ukázat ji chceme.
  const withinView = time >= visibleRange.from && time <= visibleRange.to;
  const withinData = time >= candles[0].time && time <= candles[candles.length - 1].time;
  return withinView && withinData ? candle : null;
};

/**
 * Čas, na který se má kurzor přenést do druhého panelu. Uvnitř dat je to
 * svíčka (viz `syncedCrosshairCandle`). Za poslední svíčkou (budoucnost,
 * v replayi i neodkrytá část) má každý panel osu budoucnosti po krocích
 * svého timeframe — čas se zarovná na začátek baru téhle mřížky, do kterého
 * padne, ať kurzor na ostatních panelech nezmizí.
 */
export const syncedCrosshairTime = (params: {
  candles: MarketCandle[];
  time: number;
  visibleRange: { from: number; to: number } | null;
  intervalSeconds?: number;
}): number | null => {
  const { candles, time, visibleRange, intervalSeconds } = params;
  const candle = syncedCrosshairCandle(params);
  if (candle) return candle.time;
  const last = candles.at(-1);
  if (!last || !visibleRange || !Number.isFinite(time) || !intervalSeconds || intervalSeconds <= 0) return null;
  if (time <= last.time || time < visibleRange.from || time > visibleRange.to) return null;
  return last.time + Math.floor((time - last.time) / intervalSeconds) * intervalSeconds;
};

const intervalSecondsOf = (control: WorkspaceChartSyncControl): number | undefined => {
  const minutes = control.config?.timeframe ? timeframeMinutes(control.config.timeframe) : undefined;
  return minutes ? minutes * 60 : undefined;
};

export const installChartWorkspaceSync = (
  sourceControls: Iterable<[string, WorkspaceChartSyncControl]>,
  settings: Pick<ChartWorkspaceSyncSettings, 'crosshair' | 'time' | 'dateRange'>,
) => {
  const controls = [...sourceControls].filter(([, control]) => Boolean(control.chartApi));
  if (controls.length < 2) return () => undefined;
  const cleanups: Array<() => void> = [];
  let crosshairSyncing = false;
  let rangeSyncing = false;

  controls.forEach(([sourceId, source]) => {
    const sourceApi = source.chartApi;
    if (!sourceApi) return;
    const sourceChart = sourceApi.controller.getChart();

    if (settings.crosshair) {
      const handleCrosshair: Parameters<IChartApi['subscribeCrosshairMove']>[0] = param => {
        if (crosshairSyncing) return;
        crosshairSyncing = true;
        controls.forEach(([targetId, target]) => {
          if (targetId === sourceId || !target.chartApi) return;
          const targetChart = target.chartApi.controller.getChart();
          // Graf s myší má vlastní kříž; přepsaný by se s ní přetahoval a jeho
          // ozvěna by se vrátila sem (viz `mouseOverChart`).
          if (mouseOverChart(targetChart.chartElement())) return;
          if (typeof param.time !== 'number' || !param.point) {
            targetChart.clearCrosshairPosition();
            dispatchExactCrosshairSync(targetChart.chartElement(), null);
            return;
          }
          const targetTime = syncedCrosshairTime({
            candles: currentCandles(target),
            time: Number(param.time),
            visibleRange: visibleTimeRange(targetChart),
            intervalSeconds: intervalSecondsOf(target),
          });
          // Panel odscrollovaný jinam nemá co ukazovat. Bez tohohle se mu
          // kurzor přilepil na kraj grafu a zůstal tam, dokud uživatel nehýbal
          // myší přímo nad ním.
          if (targetTime === null) {
            targetChart.clearCrosshairPosition();
            dispatchExactCrosshairSync(targetChart.chartElement(), null);
            return;
          }
          const cursorPrice = sourceApi.controller.getSeries().coordinateToPrice(param.point.y);
          if (cursorPrice === null || !Number.isFinite(cursorPrice)) return;
          try {
            targetChart.setCrosshairPosition(
              roundNqMnqPriceToTick(cursorPrice),
              targetTime as UTCTimestamp,
              target.chartApi.controller.getSeries(),
            );
            dispatchExactCrosshairSync(targetChart.chartElement(), targetTime, roundNqMnqPriceToTick(cursorPrice));
          } catch {
            // Čas za koncem osy budoucnosti cílového panelu — kurzor tam nemá kde stát.
            targetChart.clearCrosshairPosition();
            dispatchExactCrosshairSync(targetChart.chartElement(), null);
          }
        });
        queueMicrotask(() => { crosshairSyncing = false; });
      };
      sourceChart.subscribeCrosshairMove(handleCrosshair);
      cleanups.push(() => sourceChart.unsubscribeCrosshairMove(handleCrosshair));
    }

    if (settings.time) {
      const handleClick: Parameters<IChartApi['subscribeClick']>[0] = param => {
        if (typeof param.time !== 'number') return;
        const clickedTime = Number(param.time);
        controls.forEach(([targetId, target]) => {
          if (targetId === sourceId || !target.chartApi) return;
          const timeScale = target.chartApi.controller.getChart().timeScale();
          const current = timeScale.getVisibleRange();
          const targetCandles = currentCandles(target);
          const fallbackSpan = Math.max(60, targetCandles.length > 1
            ? targetCandles[targetCandles.length - 1].time - targetCandles[0].time
            : 3600);
          const span = current && typeof current.from === 'number' && typeof current.to === 'number'
            ? Number(current.to) - Number(current.from)
            : fallbackSpan;
          timeScale.setVisibleRange({
            from: (clickedTime - span / 2) as UTCTimestamp,
            to: (clickedTime + span / 2) as UTCTimestamp,
          });
        });
      };
      sourceChart.subscribeClick(handleClick);
      cleanups.push(() => sourceChart.unsubscribeClick(handleClick));
    }

    if (settings.dateRange) {
      const sourceTimeScale = sourceChart.timeScale();
      const handleRange = (range: { from: Time; to: Time } | null) => {
        if (rangeSyncing || !range || typeof range.from !== 'number' || typeof range.to !== 'number') return;
        rangeSyncing = true;
        controls.forEach(([targetId, target]) => {
          if (targetId === sourceId || !target.chartApi) return;
          target.chartApi.controller.getChart().timeScale().setVisibleRange({
            from: Number(range.from) as UTCTimestamp,
            to: Number(range.to) as UTCTimestamp,
          });
        });
        if (typeof window !== 'undefined') window.requestAnimationFrame(() => { rangeSyncing = false; });
        else setTimeout(() => { rangeSyncing = false; }, 0);
      };
      sourceTimeScale.subscribeVisibleTimeRangeChange(handleRange);
      cleanups.push(() => sourceTimeScale.unsubscribeVisibleTimeRangeChange(handleRange));
    }
  });

  return () => cleanups.forEach(cleanup => {
    try { cleanup(); } catch { /* chart already destroyed */ }
  });
};
