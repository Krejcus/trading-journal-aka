import { useEffect, useRef, type RefObject } from 'react';
import type { ChartViewApi } from '@getcandlekit/charts/react';
import { subscribeChartPaint } from '../../lib/chartPaintSync';

/**
 * Polohování DOM vrstvy nad grafem ve snímku, kdy graf kreslí (tick, posun, zoom) — bez smyčky snímků a bez stavu
 * Reactu. `place` smí jen číst souřadnice a psát styl. Vrací funkci pro přepočet po vykreslení Reactem.
 */
export function useChartOverlayPlacement(api: ChartViewApi | null, active: boolean, root: RefObject<HTMLDivElement | null>, place: (box: { width: number; height: number }) => void) {
  const placeRef = useRef(place);
  placeRef.current = place;
  const replace = useRef<() => void>(() => {});
  useEffect(() => {
    if (!api || !active) return undefined;
    let box = { width: 0, height: 0 };
    const run = () => { try { placeRef.current(box); } catch { /* graf se přepíná */ } };
    const measure = () => {
      try {
        const chart = api.controller.getChart(), element = chart.chartElement();
        box = { width: Math.max(0, element.clientWidth - chart.priceScale('right').width()), height: Math.max(0, element.clientHeight - chart.timeScale().height()) };
        if (root.current) { root.current.style.width = `${box.width}px`; root.current.style.height = `${box.height}px`; }
      } catch { /* graf se přepíná */ }
      run();
    };
    replace.current = measure;
    measure();
    const stopPaint = subscribeChartPaint(api, run);
    let stopRange: (() => void) | null = null, observer: ResizeObserver | null = null;
    try {
      const chart = api.controller.getChart(), timeScale = chart.timeScale();
      timeScale.subscribeVisibleLogicalRangeChange(run);
      stopRange = () => timeScale.unsubscribeVisibleLogicalRangeChange(run);
      observer = new ResizeObserver(measure);
      observer.observe(chart.chartElement());
    } catch { /* graf se přepíná */ }
    return () => { replace.current = () => {}; observer?.disconnect(); stopPaint(); try { stopRange?.(); } catch { /* graf už není */ } };
  }, [api, active, root]);
  return replace;
}

/** Zápis stylu jen při změně; `null` = schovat. */
export function writeStyle(node: HTMLElement | null | undefined, style: { transform?: string; width?: string; height?: string } | null): void {
  if (!node) return;
  const key = style ? JSON.stringify(style) : 'off';
  if (node.dataset.at === key) return;
  node.dataset.at = key;
  if (style) Object.assign(node.style, style);
  node.style.visibility = style ? 'visible' : 'hidden';
}
