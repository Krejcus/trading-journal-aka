import React, { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { ChartViewApi } from '@getcandlekit/charts/react';
import type { ISeriesPrimitive, SeriesAttachedParameter, Time, UTCTimestamp } from 'lightweight-charts';
import { containingBarTime } from './ChartNotesLayer';
import { externalDrawingApplyActive } from '../lib/drawingApplyGuard';
import { BIAS_LABEL, analysisId, analysisTagOf, biasAt, isAnalysisShown, phaseAt, sessionWindow } from '../lib/sessionAnalysis';
import {
  upsertSessionAnalysis, useAnalysisAutoHide, useAnalysisDrawings, useAnalysisEditor, useSessionAnalyses, useTradingSessions,
} from '../lib/sessionAnalysisStore';
import { useNowSeconds } from './SessionAnalysisPanel';

/**
 * Pre-session analýza v jednom grafu (náhled).
 *
 * 1. Značkování: kresba, kterou uživatel nakreslí běžným nástrojem při
 *    otevřeném panelu analýzy, dostane do stylu `analysis` (den:session
 *    a během session i čas přidání). Kresby přišlé z jiného panelu, vrstvy
 *    nebo zařízení se neznačkují (běží pod `runExternalDrawingApply`).
 * 2. Vrstva nad grafem: barevný pruh session nahoře, pruh biasu dole
 *    (tečka = změna biasu během session) a štítek s časem u kreseb
 *    přidaných během session. Kresby samotné kreslí graf.
 */

interface Props {
  chartApi: ChartViewApi | null;
  containerRef: React.RefObject<HTMLDivElement | null>;
  barTimes: readonly number[];
  day: string;
  replayCursor: number | null;
  isDark: boolean;
}

const esc = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const clock = (unix: number) => new Intl.DateTimeFormat('cs-CZ', { timeZone: 'Europe/Prague', hour: '2-digit', minute: '2-digit' }).format(unix * 1000);
const SESSION_NAMES: Record<string, string> = { Asia: 'Asie', London: 'Londýn', 'New York': 'New York' };
const BIAS_COLOUR = { L: '#10b981', S: '#f43f5e', N: '#94a3b8' } as const;

export default function SessionAnalysisLayer({ chartApi, containerRef, barTimes, day, replayCursor, isDark }: Props) {
  const records = useSessionAnalyses();
  const sessions = useTradingSessions();
  const autoHide = useAnalysisAutoHide();
  const editor = useAnalysisEditor();
  const drawingsById = useAnalysisDrawings();
  const now = useNowSeconds();
  const at = replayCursor ?? now;
  const svgRef = useRef<SVGSVGElement>(null);
  const barTimesRef = useRef(barTimes);
  barTimesRef.current = barTimes;

  // ── 1. Značkování nových kreseb ─────────────────────────────────────────
  const tagRef = useRef({ editor, sessions, day, replayCursor });
  tagRef.current = { editor, sessions, day, replayCursor };
  useEffect(() => {
    const engine = chartApi?.drawing?.engine;
    if (!engine) return;
    let known = new Set(engine.getDrawings().map(drawing => drawing.id));
    return engine.onChange(() => {
      const list = engine.getDrawings();
      const { editor: ed, sessions: list2, day: d, replayCursor: cursor } = tagRef.current;
      // Rozkreslená kresba (víc bodů): počkat na dokončení, ať se neoznačí jako „známá“ bez značky.
      if (engine.getDraft()) return;
      if (!externalDrawingApplyActive() && ed.open && ed.sessionId && ed.day === d && cursor == null) {
        const session = list2.find(item => item.id === ed.sessionId);
        const nowSeconds = Math.floor(Date.now() / 1000);
        const phase = session ? phaseAt(sessionWindow(d, session), nowSeconds) : 'after';
        if (session && phase !== 'after') {
          for (const drawing of list) {
            if (known.has(drawing.id) || drawing.id.startsWith('auto-') || analysisTagOf(drawing as never)) continue;
            known.add(drawing.id);
            engine.setStyle(drawing.id, { analysis: { id: analysisId(d, session.id), ...(phase === 'during' ? { addedAt: nowSeconds } : {}) } } as never);
            // Kreslení do schované analýzy ji zase ukáže (jinak by nová kresba hned zmizela).
            const record = stateRef.current.records[analysisId(d, session.id)];
            if (record?.visibility === 'hidden') upsertSessionAnalysis({ ...record, visibility: 'shown', updatedAt: Date.now() });
          }
        }
      }
      known = new Set(engine.getDrawings().map(drawing => drawing.id));
    });
  }, [chartApi]);

  // ── 2. Vrstva nad grafem ────────────────────────────────────────────────
  const geometry = useCallback(() => {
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

  const stateRef = useRef({ records, sessions, autoHide, editor, drawingsById, at, day, isDark });
  stateRef.current = { records, sessions, autoHide, editor, drawingsById, at, day, isDark };

  const sync = useCallback(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const geo = geometry();
    const times = barTimesRef.current;
    if (!geo || times.length === 0) { if (svg.innerHTML) svg.innerHTML = ''; return; }
    svg.style.left = `${geo.offsetX}px`; svg.style.top = `${geo.offsetY}px`;
    svg.style.width = `${geo.paneWidth}px`; svg.style.height = `${geo.paneHeight}px`;
    const coord = (time: number) => geo.timeScale.timeToCoordinate(time as UTCTimestamp as Time);
    const n = times.length, first = times[0], last = times[n - 1];
    const step = n > 1 ? Math.max(1, last - times[n - 2]) : 60;
    const lastX = coord(last), prevX = n > 1 ? coord(times[n - 2]) : null, firstX = coord(first);
    if (lastX == null) { svg.innerHTML = ''; return; }
    const spacing = prevX != null && lastX - prevX > 0 ? lastX - prevX : 6;
    const xOf = (t: number): number | null => {
      if (t >= last) return lastX + (t - last) / step * spacing;
      if (t < first) return firstX == null ? null : firstX - (first - t) / step * spacing;
      const bar = containingBarTime(times, t);
      const x = bar == null ? null : coord(bar);
      return x == null || bar == null ? null : x + Math.min(1, (t - bar) / step) * spacing;
    };
    const { records: recs, sessions: list, autoHide: hideAfter, editor: ed, drawingsById: drawings, at: cursor, day: d, isDark: dark } = stateRef.current;
    const card = dark ? '#0b1018' : '#ffffff';
    const parts: string[] = [];
    const pill = (text: string, x: number, y: number, color: string) => {
      const width = text.length * 6.2 + 12;
      const lx = Math.max(2, Math.min(x, geo.paneWidth - width - 2));
      parts.push(`<g><rect x="${lx}" y="${y - 9}" width="${width}" height="18" rx="9" fill="${card}" fill-opacity="0.92" stroke="${color}" stroke-opacity="0.6"/><text x="${lx + 6}" y="${y + 4}" fill="${color}" font-size="10.5" font-weight="700">${esc(text)}</text></g>`);
    };
    for (const session of list) {
      const id = analysisId(d, session.id);
      const record = recs[id];
      const own = drawings.get(id) ?? [];
      const editing = ed.open && ed.sessionId === session.id && ed.day === d;
      if (!record && own.length === 0 && !editing) continue;
      const win = sessionWindow(d, session);
      if (!editing && !isAnalysisShown(record ?? { visibility: 'auto' }, win, cursor, hideAfter)) continue;
      const x1 = xOf(win.start), x2 = xOf(win.end);
      // Barevný pruh session nahoře (při kreslení výraznější).
      if (x1 != null && x2 != null && x2 > 0 && x1 < geo.paneWidth) {
        parts.push(`<rect x="${x1}" y="0" width="${Math.max(1, x2 - x1)}" height="${editing ? 4 : 2}" fill="${session.color}" opacity="${editing ? 0.95 : 0.6}"/>`);
        if (editing) parts.push(`<rect x="${x1}" y="0" width="${Math.max(1, x2 - x1)}" height="${geo.paneHeight}" fill="${session.color}" opacity="0.05"/>`);
        const name = SESSION_NAMES[session.name] ?? session.name;
        const biasNow = record ? biasAt(record, Math.min(cursor, win.end)) : null;
        pill(`${name}${biasNow ? ` · ${BIAS_LABEL[biasNow]}` : ''}${editing ? ' · kreslíš' : ''}`, Math.max(4, x1 + 4), 16, session.color);
      }
      // Štítky s časem u kreseb přidaných během session.
      for (const drawing of own) {
        const tag = analysisTagOf(drawing);
        if (tag?.addedAt === undefined || tag.addedAt > cursor || !drawing.points[0]) continue;
        const x = xOf(drawing.points[0].time), y = geo.series.priceToCoordinate(drawing.points[0].price);
        if (x == null || y == null) continue;
        pill(`+ ${clock(tag.addedAt)}`, x + 6, Number(y) + 14, session.color);
      }
      // Pruh biasu dole: od startu session do teď, tečka = změna biasu.
      if (record?.bias && cursor >= win.start) {
        const end = Math.min(cursor, win.end);
        const changes = record.biasChanges.filter(change => change.at <= end).sort((a, b) => a.at - b.at);
        const points = [win.start, ...changes.map(change => change.at), end];
        const y = geo.paneHeight - 9;
        for (let i = 0; i < points.length - 1; i += 1) {
          const a = xOf(points[i]), b = xOf(points[i + 1]);
          const bias = biasAt(record, points[i]);
          if (a == null || b == null || !bias) continue;
          parts.push(`<rect x="${a}" y="${y}" width="${Math.max(1, b - a)}" height="5" rx="2.5" fill="${BIAS_COLOUR[bias]}" opacity="0.9"/>`);
        }
        for (const change of changes) {
          const x = xOf(change.at);
          if (x == null) continue;
          parts.push(`<circle cx="${x}" cy="${y + 2.5}" r="5.5" fill="${card}" stroke="${BIAS_COLOUR[change.bias]}" stroke-width="2.5"><title>${esc(`${clock(change.at)} → ${BIAS_LABEL[change.bias]}: ${change.why}`)}</title></circle>`);
          pill(`${clock(change.at)} → ${BIAS_LABEL[change.bias]}`, x + 8, y - 12, BIAS_COLOUR[change.bias]);
        }
      }
    }
    const html = parts.join('');
    if (svg.innerHTML !== html) svg.innerHTML = html;
  }, [geometry]);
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

  return (
    <svg
      ref={svgRef}
      data-session-analysis-layer
      className="session-analysis-layer pointer-events-none absolute z-[30] overflow-hidden"
      style={{ fontFamily: 'Inter, system-ui, sans-serif' }}
      aria-hidden
    />
  );
}
