import React, { useLayoutEffect, useRef, useState } from 'react';
import { type ChartViewApi } from '@getcandlekit/charts/react';
import type { ISeriesApi, ISeriesPrimitive, Time } from 'lightweight-charts';
import { timeframeBucketStart, type MarketTimeframe } from '../services/marketDataCalculations';
import type { InkPoint } from '../services/replayAstraInk';
import { AstraInkLayer, type DrawingController } from './ReplayAstraChart';
import './replayAstraDesk.css';

type Panel = {
  w: number;
  h: number;
  left: number;
  top: number;
  unit: number;
  map: Record<string, { x: number; y: number }>;
};
const key = (p: InkPoint) => p.time + '/' + p.price;

// This is a separate SVG overlay. CandleKit still owns every manual object,
// including the original position box. Project from the chart on each paint.
export function ReplayAstraOverlay({
  api,
  frame,
  tools,
  dark,
}: {
  api: ChartViewApi;
  frame: MarketTimeframe;
  tools: DrawingController;
  dark: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<Panel>();
  useLayoutEffect(() => {
    const chart = api.controller.getChart(),
      series = api.controller.getSeries() as ISeriesApi<'Candlestick'>;
    const scale = chart.timeScale();
    let disposed = false,
      id = 0,
      previous = '';
    const draw = () => {
      id = 0;
      if (!root.current || disposed) return;
      try {
        const bounds = chart.chartElement().getBoundingClientRect(),
          host = root.current.getBoundingClientRect();
        const w = scale.width(),
          h = chart.panes()[0]?.getHeight() ?? bounds.height - scale.height();
        const map: Panel['map'] = {};
        const add = (p?: InkPoint) => {
          if (!p || map[key(p)]) return;
          const time = timeframeBucketStart(p.time, frame);
          const x = scale.timeToCoordinate(time as Parameters<typeof scale.timeToCoordinate>[0]),
            y = series.priceToCoordinate(p.price);
          if (x != null && y != null && Number.isFinite(x) && Number.isFinite(y)) map[key(p)] = { x, y };
        };
        for (const { choice: c } of tools.marks) {
          add(c.from);
          add(c.to);
          add(c.focus);
          add(c.touch);
          add(c.reference);
          c.sources.forEach((time) => add({ time, price: c.focus.price }));
          if (c.area)
            for (const price of [c.area.bottom, c.area.top, ...(c.area.remaining ?? [])])
              add({ ...c.from, price });
        }
        const scene = {
          w,
          h,
          left: bounds.left - host.left,
          top: bounds.top - host.top,
          unit: scale.options().barSpacing,
          map,
        };
        const signature = JSON.stringify(scene);
        if (signature !== previous) {
          previous = signature;
          setView(scene);
        }
      } catch {
        previous = '';
        if (!disposed) setView(undefined);
      }
    };
    const refresh = () => {
      if (!id && !disposed) id = window.requestAnimationFrame(draw);
    };
    const primitive: ISeriesPrimitive<Time> = { updateAllViews: refresh };
    series.attachPrimitive(primitive);
    const observer = new ResizeObserver(refresh);
    observer.observe(chart.chartElement());
    refresh();
    return () => {
      disposed = true;
      observer.disconnect();
      cancelAnimationFrame(id);
      try {
        series.detachPrimitive(primitive);
      } catch {
        /* Chart already removed. */
      }
    };
  }, [api, frame, tools.marks]);
  return (
    <div
      ref={root}
      className={'rm-study-ink ai28-colors ' + (dark ? '' : 'ai28-light')}
      data-snapshot-hide=""
    >
      {view && (
        <svg
          width={view.w}
          height={view.h}
          style={{ position: 'absolute', top: view.top, left: view.left }}
          overflow="hidden"
          aria-label="Kresby Astry v replayi"
        >
          <AstraInkLayer
            geo={{ width: view.w, height: view.h, unit: view.unit, pos: (p) => view.map[key(p)] }}
            tools={tools}
          />
        </svg>
      )}
    </div>
  );
}
