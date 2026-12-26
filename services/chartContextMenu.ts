import type { ChartViewApi } from '@getcandlekit/charts/react';

export interface ChartDrawingCollection {
  getDrawings: () => readonly { id: string }[];
  remove: (id: string) => void;
}

export const isManualChartDrawing = (drawing: { id: string }) => !drawing.id.startsWith('auto-');

export const countManualChartDrawings = (engine: ChartDrawingCollection | null | undefined): number => (
  engine?.getDrawings().filter(isManualChartDrawing).length ?? 0
);

export const removeManualChartDrawings = (engine: ChartDrawingCollection | null | undefined): number => {
  if (!engine) return 0;
  const drawings = engine.getDrawings().filter(isManualChartDrawing);
  drawings.forEach(drawing => engine.remove(drawing.id));
  return drawings.length;
};

export const countChartIndicators = (
  customIndicators: readonly boolean[],
  libraryIndicators: readonly string[],
): number => customIndicators.filter(Boolean).length + new Set(libraryIndicators).size;

type Chart = ReturnType<ChartViewApi['controller']['getChart']>;
/** Kdo leží přes kraj grafu (rozhovor s mentorem), dostane vědět o návratu na poslední svíčku a graf vedle sebe srovná. */
const homes = new WeakMap<Chart, (kind: 'reset' | 'latest') => boolean>();
export const onChartHome = (chart: Chart, place: (kind: 'reset' | 'latest') => boolean): (() => void) => {
  homes.set(chart, place);
  return () => { if (homes.get(chart) === place) homes.delete(chart); };
};

/** Plynule na poslední svíčku. */
export const showLatestCandle = (api: ChartViewApi | null | undefined): void => {
  const chart = api?.controller.getChart();
  if (chart && !homes.get(chart)?.('latest')) chart.timeScale().scrollToRealTime();
};

export const resetChartView = (api: ChartViewApi | null | undefined): boolean => {
  if (!api) return false;
  const chart = api.controller.getChart();
  // Osa může být podle nastavení vlevo i vpravo; reset se má chytit vždy.
  (['right', 'left'] as const).forEach(scaleId => {
    try { chart.priceScale(scaleId).setAutoScale(true); } catch { /* osa není v grafu */ }
  });
  chart.timeScale().resetTimeScale();
  homes.get(chart)?.('reset');
  return true;
};

export const isResetChartViewShortcut = (event: Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'code'>): boolean => (
  event.altKey
  && !event.ctrlKey
  && !event.metaKey
  && !event.shiftKey
  && event.code === 'KeyR'
);
