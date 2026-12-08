import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ChartViewApi } from '@getcandlekit/charts/react';
import type { ISeriesPrimitive, SeriesAttachedParameter, Time, UTCTimestamp } from 'lightweight-charts';
import { containingBarTime } from './ChartNotesLayer';
import {
  BIAS_LABEL, analysisId, biasAt, drawingExistsAt, emptyAnalysis, isAnalysisShown, newAnalysisDrawingId, phaseAt, sessionWindow,
  type AnalysisDrawing, type AnalysisTool, type SessionAnalysisRecord,
} from '../lib/sessionAnalysis';
import {
  setAnalysisEditor, upsertSessionAnalysis, useAnalysisAutoHide, useAnalysisEditor, useSessionAnalyses, useTradingSessions,
} from '../lib/sessionAnalysisStore';
import { useNowSeconds } from './SessionAnalysisPanel';

/**
 * Vrstva pre-session analýz v jednom grafu (náhled). Kresby mají absolutní
 * čas a cenu, takže je vidí každý graf trhu na jakémkoli timeframu.
 * Polohy se počítají při každém překreslení grafu (prázdný primitiv v sérii)
 * a zapisují rovnou do SVG — bez React renderu, stejně jako poznámky v grafu.
 */

interface Props {
  chartApi: ChartViewApi | null;
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** Časy svíček grafu (unix s, vzestupně). */
  barTimes: readonly number[];
  day: string;
  replayCursor: number | null;
  isDark: boolean;
}

interface Geo {
  timeScale: ReturnType<ReturnType<ChartViewApi['controller']['getChart']>['timeScale']>;
  series: ReturnType<ChartViewApi['controller']['getSeries']>;
  offsetX: number; offsetY: number; paneWidth: number; paneHeight: number;
}
type Draft = { kind: AnalysisTool; t1: number; p1: number; t2: number; p2: number };

const esc = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const fmtPrice = (price: number) => price.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clock = (unix: number) => new Intl.DateTimeFormat('cs-CZ', { timeZone: 'Europe/Prague', hour: '2-digit', minute: '2-digit' }).format(unix * 1000);
const tick = (price: number) => Math.round(price * 4) / 4;

export default function SessionAnalysisLayer({ chartApi, containerRef, barTimes, day, replayCursor, isDark }: Props) {
  const records = useSessionAnalyses();
  const sessions = useTradingSessions();
  const autoHide = useAnalysisAutoHide();
  const editor = useAnalysisEditor();
  const now = useNowSeconds();
  const at = replayCursor ?? now;
  const svgRef = useRef<SVGSVGElement>(null);
  const hitRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef<Draft | null>(null);
  const [textAt, setTextAt] = useState<{ x: number; y: number; t: number; p: number } | null>(null);
  const barTimesRef = useRef(barTimes);
  barTimesRef.current = barTimes;
  const geoRef = useRef<Geo | null>(null);

  const geometry = useCallback((): Geo | null => {
    const container = containerRef.current;
    if (!chartApi || !container) return null;
    try {
      const chart = chartApi.controller.getChart();
      const origin = chart.chartElement().getBoundingClientRect();
      const box = container.getBoundingClientRect();
      const timeScale = chart.timeScale();
      return { timeScale, series: chartApi.controller.getSeries(), offsetX: origin.left - box.left, offsetY: origin.top - box.top, paneWidth: timeScale.width(), paneHeight: chart.paneSize(0).height };
    } catch { return null; }
  }, [chartApi, containerRef]);

  // Čas → x (i mezi svíčkami a za poslední svíčkou, kam se kreslí do budoucna).
  const scale = useCallback((geo: Geo) => {
    const times = barTimesRef.current;
    const n = times.length;
    if (n === 0) return null;
    const first = times[0], last = times[n - 1];
    const step = n > 1 ? Math.max(1, last - times[n - 2]) : 60;
    const coord = (time: number) => geo.timeScale.timeToCoordinate(time as UTCTimestamp as Time);
    const lastX = coord(last);
    if (lastX == null) return null;
    const prevX = n > 1 ? coord(times[n - 2]) : null;
    const spacing = prevX != null && lastX - prevX > 0 ? lastX - prevX : 6;
    const firstX = coord(first);
    const xOf = (t: number): number | null => {
      if (t >= last) return lastX + (t - last) / step * spacing;
      if (t < first) return firstX == null ? null : firstX - (first - t) / step * spacing;
      const bar = containingBarTime(times, t);
      if (bar == null) return null;
      const x = coord(bar);
      return x == null ? null : x + Math.min(1, (t - bar) / step) * spacing;
    };
    const tOf = (x: number): number | null => {
      if (x >= lastX) return Math.round(last + (x - lastX) / spacing * step);
      const raw = geo.timeScale.coordinateToTime(x);
      if (raw == null) return null;
      const bar = Number(raw);
      const bx = coord(bar);
      return Math.round(bar + (bx == null ? 0 : Math.max(0, (x - bx) / spacing) * step));
    };
    return { xOf, tOf };
  }, []);

  const sessionById = useCallback((id: string) => sessions.find(session => session.id === id) ?? null, [sessions]);

  const stateRef = useRef({ records, sessions, autoHide, editor, at, now, day, isDark });
  stateRef.current = { records, sessions, autoHide, editor, at, now, day, isDark };

  const sync = useCallback(() => {
    const svg = svgRef.current, hit = hitRef.current;
    if (!svg) return;
    const geo = geometry();
    geoRef.current = geo;
    if (!geo) { svg.innerHTML = ''; return; }
    for (const element of [svg as unknown as HTMLElement, hit]) {
      if (!element) continue;
      element.style.left = `${geo.offsetX}px`; element.style.top = `${geo.offsetY}px`;
      element.style.width = `${geo.paneWidth}px`; element.style.height = `${geo.paneHeight}px`;
    }
    const sc = scale(geo);
    if (!sc) { svg.innerHTML = ''; return; }
    const { records: recs, sessions: list, autoHide: hideAfter, editor: ed, at: cursor, day: d, isDark: dark } = stateRef.current;
    const yOf = (p: number) => geo.series.priceToCoordinate(p);
    const card = dark ? '#0d121a' : '#ffffff';
    const parts: string[] = [];
    const label = (text: string, x: number, y: number, color: string) => {
      const width = Math.min(260, text.length * 6.6 + 12);
      const lx = Math.max(2, Math.min(x, geo.paneWidth - width - 2));
      parts.push(`<rect x="${lx}" y="${y - 9}" width="${width}" height="18" rx="4" fill="${card}" fill-opacity="0.9"/><text x="${lx + 6}" y="${y + 4}" fill="${color}" font-size="11" font-weight="700">${esc(text)}</text>`);
    };
    const drawOne = (drawing: AnalysisDrawing | (Draft & { id?: string; addedAt?: number; text?: string }), color: string, draft: boolean, winStart: number, winEnd: number) => {
      const dash = draft ? '6 4' : drawing.addedAt !== undefined ? '2 3' : '';
      const tag = drawing.addedAt !== undefined ? ` · ${clock(drawing.addedAt)}` : '';
      const stroke = `stroke="${color}" stroke-width="1.6"${dash ? ` stroke-dasharray="${dash}"` : ''}`;
      if (drawing.kind === 'level') {
        const x1 = sc.xOf(drawing.addedAt ?? Math.min(drawing.t1, winStart - 1800)), x2 = sc.xOf(winEnd), y = yOf(drawing.p1);
        if (x1 == null || x2 == null || y == null) return;
        parts.push(`<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" ${stroke}/>`);
        label(`${drawing.text ? `${drawing.text}  ` : ''}${fmtPrice(drawing.p1)}${tag}`, x1 + 4, y - 11, color);
      } else if (drawing.kind === 'zone' && drawing.t2 != null && drawing.p2 != null) {
        const x1 = sc.xOf(Math.min(drawing.t1, drawing.t2)), x2 = sc.xOf(Math.max(drawing.t1, drawing.t2));
        const y1 = yOf(Math.max(drawing.p1, drawing.p2)), y2 = yOf(Math.min(drawing.p1, drawing.p2));
        if (x1 == null || x2 == null || y1 == null || y2 == null) return;
        parts.push(`<rect x="${x1}" y="${y1}" width="${Math.max(1, x2 - x1)}" height="${Math.max(1, y2 - y1)}" fill="${color}" fill-opacity="0.16" ${stroke}/>`);
        if (drawing.text || tag) label(`${drawing.text || 'Zóna'}${tag}`, x1 + 4, y1 + 11, color);
      } else if (drawing.kind === 'line' && drawing.t2 != null && drawing.p2 != null) {
        const x1 = sc.xOf(drawing.t1), x2 = sc.xOf(drawing.t2), y1 = yOf(drawing.p1), y2 = yOf(drawing.p2);
        if (x1 == null || x2 == null || y1 == null || y2 == null) return;
        parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" ${stroke}/>`);
      } else if (drawing.kind === 'text' && drawing.text) {
        const x = sc.xOf(drawing.t1), y = yOf(drawing.p1);
        if (x == null || y == null) return;
        label(`${drawing.text}${tag}`, x, y, color);
      }
    };
    for (const session of list) {
      const record = recs[analysisId(d, session.id)];
      const editing = ed.open && ed.sessionId === session.id;
      if (!record && !editing) continue;
      const win = sessionWindow(d, session);
      const shown = record ? isAnalysisShown(record, win, cursor, hideAfter) : true;
      if (!shown && !editing) continue;
      parts.push(`<g opacity="${shown ? 1 : 0.35}">`);
      for (const drawing of record?.drawings ?? []) if (drawingExistsAt(drawing, cursor)) drawOne(drawing, session.color, record?.savedAt == null, win.start, win.end);
      // Pruh biasu dole: od startu session do teď, barva podle biasu, tečka = změna (čas + nový bias).
      if (record && record.bias && cursor >= win.start) {
        const end = Math.min(cursor, win.end);
        const points = [win.start, ...record.biasChanges.filter(change => change.at <= end).map(change => change.at).sort((a, b) => a - b), end];
        const y = geo.paneHeight - 9;
        const colour = { L: '#10b981', S: '#f43f5e', N: '#64748b' } as const;
        for (let i = 0; i < points.length - 1; i += 1) {
          const x1 = sc.xOf(points[i]), x2 = sc.xOf(points[i + 1]);
          const bias = biasAt(record, points[i]);
          if (x1 == null || x2 == null || !bias) continue;
          parts.push(`<rect x="${x1}" y="${y}" width="${Math.max(1, x2 - x1)}" height="5" rx="2" fill="${colour[bias]}"/>`);
        }
        for (const change of record.biasChanges.filter(item => item.at <= end)) {
          const x = sc.xOf(change.at);
          if (x == null) continue;
          parts.push(`<circle cx="${x}" cy="${y + 2.5}" r="5" fill="${card}" stroke="${colour[change.bias]}" stroke-width="2"><title>${esc(`${clock(change.at)} → ${BIAS_LABEL[change.bias]}: ${change.why}`)}</title></circle>`);
          label(`${clock(change.at)} → ${BIAS_LABEL[change.bias]}`, x + 8, y - 10, session.color);
        }
      }
      parts.push('</g>');
    }
    const draft = draftRef.current;
    const editSession = ed.sessionId ? sessionById(ed.sessionId) : null;
    if (draft && editSession) {
      const win = sessionWindow(d, editSession);
      drawOne({ ...draft, addedAt: phaseAt(win, stateRef.current.now) === 'during' ? stateRef.current.now : undefined }, editSession.color, true, win.start, win.end);
    }
    const html = parts.join('');
    if (svg.innerHTML !== html) svg.innerHTML = html;
  }, [geometry, scale, sessionById]);
  const syncRef = useRef(sync);
  syncRef.current = sync;

  useEffect(() => {
    if (!chartApi) return;
    let frame = 0;
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(() => { frame = 0; syncRef.current(); }); };
    const primitive: ISeriesPrimitive<Time> = {
      attached: (_param: SeriesAttachedParameter<Time>) => schedule(),
      updateAllViews: schedule,
      paneViews: () => [{ renderer: () => ({ draw: () => { schedule(); } }) }] as never,
    };
    let series: ReturnType<ChartViewApi['controller']['getSeries']> | null = null;
    try { series = chartApi.controller.getSeries(); series.attachPrimitive(primitive); } catch { series = null; }
    const observer = new ResizeObserver(schedule);
    if (containerRef.current) observer.observe(containerRef.current);
    schedule();
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      try { series?.detachPrimitive(primitive); } catch { /* graf už je pryč */ }
    };
  }, [chartApi, containerRef]);
  useLayoutEffect(() => { sync(); });

  // ── Kreslení ────────────────────────────────────────────────────────────
  const editSession = editor.sessionId ? sessionById(editor.sessionId) : null;
  const drawing = Boolean(editor.open && editor.tool && editSession && replayCursor == null);
  const canDraw = drawing && editSession != null && phaseAt(sessionWindow(day, editSession), now) !== 'after';

  const pointAt = (event: React.PointerEvent | { clientX: number; clientY: number }) => {
    const hit = hitRef.current, geo = geoRef.current;
    if (!hit || !geo) return null;
    const sc = scale(geo);
    const box = hit.getBoundingClientRect();
    const x = event.clientX - box.left, y = event.clientY - box.top;
    const t = sc?.tOf(x);
    const p = geo.series.coordinateToPrice(y);
    if (t == null || p == null) return null;
    return { x, y, t, p: tick(Number(p)) };
  };

  const commit = useCallback((partial: Omit<AnalysisDrawing, 'id' | 'addedAt'>) => {
    if (!editSession) return;
    const id = analysisId(day, editSession.id);
    const current = stateRef.current.records[id] ?? emptyAnalysis(day, editSession.id, now);
    const win = sessionWindow(day, editSession);
    const phase = phaseAt(win, now);
    if (phase === 'after') return;
    const next: SessionAnalysisRecord = {
      ...current,
      drawings: [...current.drawings, { ...partial, id: newAnalysisDrawingId(), ...(phase === 'during' ? { addedAt: now } : {}) }],
      updatedAt: Date.now(),
    };
    upsertSessionAnalysis(next);
  }, [day, editSession, now]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!canDraw || !editor.tool || event.button !== 0) return;
    const point = pointAt(event);
    if (!point) return;
    event.preventDefault();
    event.stopPropagation();
    if (editor.tool === 'level') { commit({ kind: 'level', t1: point.t, p1: point.p }); return; }
    if (editor.tool === 'text') { setTextAt(point); return; }
    draftRef.current = { kind: editor.tool, t1: point.t, p1: point.p, t2: point.t, p2: point.p };
    event.currentTarget.setPointerCapture(event.pointerId);
    sync();
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const draft = draftRef.current;
    if (!draft) return;
    const point = pointAt(event);
    if (!point) return;
    draft.t2 = point.t; draft.p2 = point.p;
    sync();
  };
  const onPointerUp = () => {
    const draft = draftRef.current;
    draftRef.current = null;
    if (draft && (Math.abs(draft.p2 - draft.p1) >= 1 || Math.abs(draft.t2 - draft.t1) >= 120)) {
      commit({ kind: draft.kind, t1: draft.t1, p1: draft.p1, t2: draft.t2, p2: draft.p2 });
    }
    sync();
  };

  useEffect(() => {
    if (!drawing) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { draftRef.current = null; setTextAt(null); setAnalysisEditor({ tool: null }); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawing]);

  return (
    <>
      <svg
        ref={svgRef}
        data-session-analysis-layer
        className="pointer-events-none absolute z-[30] overflow-hidden"
        style={{ fontFamily: 'Inter, system-ui, sans-serif' }}
        aria-hidden
      />
      <div
        ref={hitRef}
        className="absolute z-[31]"
        style={{ pointerEvents: canDraw ? 'auto' : 'none', cursor: canDraw ? 'crosshair' : undefined }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { draftRef.current = null; sync(); }}
      >
        {textAt && (
          <input
            autoFocus
            maxLength={60}
            placeholder="Text, Enter uloží"
            className={`absolute w-[180px] rounded-md border px-2 py-1 text-[12px] outline-none ${isDark ? 'border-indigo-400 bg-[#0d121a] text-white' : 'border-indigo-500 bg-white text-slate-900'}`}
            style={{ left: Math.max(0, textAt.x - 4), top: textAt.y - 14 }}
            onPointerDown={event => event.stopPropagation()}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                const value = event.currentTarget.value.trim();
                if (value) commit({ kind: 'text', t1: textAt.t, p1: textAt.p, text: value });
                setTextAt(null);
              } else if (event.key === 'Escape') setTextAt(null);
              event.stopPropagation();
            }}
            onBlur={event => {
              const value = event.currentTarget.value.trim();
              if (value) commit({ kind: 'text', t1: textAt.t, p1: textAt.p, text: value });
              setTextAt(null);
            }}
          />
        )}
      </div>
    </>
  );
}
