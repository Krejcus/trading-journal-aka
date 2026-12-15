// Šrafování času mimo obchodní okna a značky začátku oken v LIVE grafu (dnešek, pražský čas) — JEN ZOBRAZENÍ.
// Poloha se píše přímo do stylu ve snímku, kdy graf kreslí (stejně jako zprávy v LiveNewsLayer); žádná smyčka snímků.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ChartViewApi } from '@getcandlekit/charts/react';
import { barStep, timeX } from '../LiveNewsLayer';
import { subscribeChartPaint } from '../../lib/chartPaintSync';
import { getChartRiskWindows, pragueTimeOnDay, riskChartDay, subscribeChartRiskWindows } from '../../lib/liveRiskWindows';
import { getLiveChartAutomation, subscribeLiveChartAutomation } from '../../services/liveChartAutomation';
import { windowColor } from './riskView';

/** Od 4h svíček je okno užší než svíčka — šrafa by jen mátla. */
const MAX_STEP_MS = 4 * 60 * 60_000;

export default function RiskWindowsLayer({ api, isDark }: { api: ChartViewApi | null; isDark: boolean }) {
  const windows = useSyncExternalStore(subscribeChartRiskWindows, getChartRiskWindows, getChartRiskWindows);
  const shown = useSyncExternalStore(subscribeLiveChartAutomation, getLiveChartAutomation, getLiveChartAutomation).riskWindows;
  const active = shown && windows.length > 0;
  const [dayStart, setDayStart] = useState(() => pragueTimeOnDay(Date.now(), 0));
  useEffect(() => {
    if (!active) return undefined;
    const update = () => setDayStart(pragueTimeOnDay(Date.now(), 0));
    update();
    const timer = window.setInterval(update, 30_000);
    return () => window.clearInterval(timer);
  }, [active]);
  const day = useMemo(() => riskChartDay(windows, dayStart), [windows, dayStart]);
  const root = useRef<HTMLDivElement>(null);
  const nodes = useRef(new Map<string, HTMLDivElement>());
  const dayRef = useRef(day);
  dayRef.current = day;
  const placeRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!api || !active) return undefined;
    let box = { width: 0, height: 0 };
    const measure = () => {
      try {
        const chart = api.controller.getChart();
        const element = chart.chartElement();
        box = { width: element.clientWidth - chart.priceScale('right').width(), height: element.clientHeight - chart.timeScale().height() };
        if (root.current) { root.current.style.width = `${Math.max(0, box.width)}px`; root.current.style.height = `${Math.max(0, box.height)}px`; }
      } catch { /* graf se přepíná */ }
    };
    const set = (key: string, from: number | null, width: number | null) => {
      const node = nodes.current.get(key);
      if (!node) return;
      const next = from === null ? 'off' : `${from}|${width}`;
      if (node.dataset.at === next) return;
      node.dataset.at = next;
      if (from === null) { node.style.visibility = 'hidden'; return; }
      node.style.transform = `translate3d(${from}px,0,0)`;
      if (width !== null) node.style.width = `${width}px`;
      node.style.visibility = 'visible';
    };
    const place = () => {
      try {
        const bars = api.controller.getBars();
        const step = barStep(bars);
        const usable = bars.length > 1 && step !== null && step < MAX_STEP_MS;
        for (const part of dayRef.current.closed) {
          // Úsek začínající před načtenou historií se kreslí od levého okraje.
          const a = !usable ? null : part.from < bars[0]!.ts ? 0 : timeX(api, part.from);
          const b = !usable ? null : timeX(api, part.to);
          const from = a === null ? null : Math.max(0, a), to = b === null ? null : Math.min(box.width, b);
          set(`c:${part.key}`, from !== null && to !== null && to > from ? from : null, from !== null && to !== null ? to - from : null);
        }
        for (const start of dayRef.current.starts) {
          const x = usable ? timeX(api, start.at) : null;
          set(`s:${start.key}`, x !== null && x >= 0 && x <= box.width ? x : null, null);
        }
      } catch { /* graf se přepíná */ }
    };
    placeRef.current = () => { measure(); place(); };
    placeRef.current();
    const stopPaint = subscribeChartPaint(api, place);
    let stopRange: (() => void) | null = null;
    let observer: ResizeObserver | null = null;
    try {
      const chart = api.controller.getChart(), timeScale = chart.timeScale();
      timeScale.subscribeVisibleLogicalRangeChange(place);
      stopRange = () => timeScale.unsubscribeVisibleLogicalRangeChange(place);
      observer = new ResizeObserver(() => placeRef.current());
      observer.observe(chart.chartElement());
    } catch { /* graf se přepíná */ }
    return () => { placeRef.current = () => {}; observer?.disconnect(); stopPaint(); try { stopRange?.(); } catch { /* graf už není */ } };
  }, [api, active]);
  useLayoutEffect(() => { placeRef.current(); }, [day]);

  if (!api || !active) return null;
  const hold = (key: string) => (node: HTMLDivElement | null) => { if (node) nodes.current.set(key, node); else nodes.current.delete(key); };
  const ink = isDark ? '255,255,255' : '15,23,42';
  return (
    <div ref={root} data-live-risk-windows aria-hidden style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none', overflow: 'hidden', zIndex: 2 }}>
      {day.closed.map(part => (
        <div key={part.key} ref={hold(`c:${part.key}`)} data-risk-closed={part.key}
          style={{ position: 'absolute', left: 0, top: 0, height: '100%', visibility: 'hidden', background: `repeating-linear-gradient(135deg, rgba(${ink},${isDark ? 0.07 : 0.08}) 0 1.5px, transparent 1.5px 8px)` }} />
      ))}
      {day.starts.map(start => {
        const color = windowColor(windows as never, start.key);
        return (
          <div key={start.key} ref={hold(`s:${start.key}`)} data-risk-start={start.key} style={{ position: 'absolute', left: 0, top: 0, height: '100%', width: 0, visibility: 'hidden' }}>
            <div style={{ position: 'absolute', left: 0, top: 0, height: '100%', borderLeft: `1px dashed ${color}`, opacity: 0.75 }} />
            <span style={{ position: 'absolute', left: 5, bottom: 34, whiteSpace: 'nowrap', borderRadius: 9, padding: '2px 7px', fontSize: 10.5, fontWeight: 800, color, background: isDark ? 'rgba(15,22,34,.9)' : 'rgba(255,255,255,.94)', border: `1px solid ${color}80` }}>{start.label}</span>
          </div>
        );
      })}
    </div>
  );
}
