/**
 * Rozložení náhledu: panely (timeframe, indikátory, vzhled), layout a kresby v jednom objektu.
 * Stejný objekt slouží uložení, exportu i krokům zpět a dopředu.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { DrawingEngine } from '@getcandlekit/charts';
import { defaultChartSettings, mergeChartSettings, type ChartSettings } from '../../services/chartSettings';
import type { ChartWorkspaceSyncSettings } from '../../services/chartWorkspaceSync';
import { getChartWorkspaceLayout, type ChartWorkspaceLayoutCell, type ChartWorkspaceLayoutId } from '../../services/chartWorkspaceLayouts';
import { getFibSettings, installFibDrawingDefaults } from '../../services/chartFibDrawing';
import { installDrawingStyleDefaults } from '../../services/chartDrawingStyleDefaults';
import { installPositionDrawingDefaults, isPositionDrawing, isPositionTool, normalizePositionSettings, type PositionDrawing } from '../../services/chartPositionDrawing';
import type { ActiveInd, Overlays } from './Chart';

export type PanelState = { tf: string; symbol: 'MNQ' | 'NQ'; ind: ActiveInd[]; ov: Overlays; look: { dark: ChartSettings; light: ChartSettings } };
export type Workspace = {
  layout: ChartWorkspaceLayoutId; cuts: Record<string, number>; sync: ChartWorkspaceSyncSettings; panels: PanelState[];
  /** Kresby každého panelu (export z knihovny grafu). */
  drawings: string[];
};
export const MAX_PANELS = 4;

/** Podklad grafu, kterým prosvítá pozadí stránky; jiná barva už se kreslí naplno. */
export const CLEAR_BG = { dark: '#0a0f20', light: '#fbfcff' };

export function previewLook(light: boolean): ChartSettings {
  const d = defaultChartSettings(!light);
  const up = light ? '#059669' : '#2dd4bf', down = light ? '#e11d48' : '#fb7185', grid = light ? '#eceef4' : '#121829';
  return {
    ...d,
    symbol: { ...d.symbol, bodyUpColor: up, bodyDownColor: down, bordersVisible: false, borderUpColor: up, borderDownColor: down, wickUpColor: up, wickDownColor: down },
    scales: { ...d.scales, scaleModeButtons: 'never', symbolLabel: { ...d.scales.symbolLabel, line: true, appearance: { color: '#94a3b8', width: 1, style: 'dashed' } } },
    canvas: {
      ...d.canvas, backgroundColor: light ? CLEAR_BG.light : CLEAR_BG.dark, gridLines: 'both', gridVertColor: grid, gridHorzColor: grid,
      crosshair: { color: light ? '#a5a9b4' : '#5a6172', width: 1, style: 'large-dashed' },
      scalesTextSize: 11, scalesTextColor: light ? '#475569' : '#94a3b8', marginBottom: 14, marginRight: 14,
      // Vzorník barev v okně nastavení umí jen hex, průhledné barvy by ukázal modře.
      watermarkColor: light ? '#e6eaf3' : '#1a2135', scalesLineColor: light ? CLEAR_BG.light : CLEAR_BG.dark,
      sessionBreak: { color: light ? '#94a3b8' : '#64748b', width: 1, style: 'dashed' },
    },
  };
}

export function defaultWorkspace(tf = '5', ind: ActiveInd[] = []): Workspace {
  const panel = (t: string): PanelState => ({
    tf: t, symbol: 'MNQ', ind: structuredClone(ind), ov: { volume: true, sessions: true, asia: true, pdhl: true, fvg: true },
    look: { dark: previewLook(false), light: previewLook(true) },
  });
  return {
    layout: '1', cuts: {}, panels: [tf, '1', '15', '60'].map(panel), drawings: Array(MAX_PANELS).fill('[]'),
    sync: { symbol: true, interval: false, crosshair: true, time: true, dateRange: false, drawings: true },
  };
}

/** Cizí nebo starší soubor: co chybí, doplní výchozí stav. Vrací null, když to rozložení není. */
export function readWorkspace(raw: string): Workspace | null {
  try {
    const v = JSON.parse(raw) as Partial<Workspace>;
    if (!v || !Array.isArray(v.panels) || !v.panels.length || typeof v.layout !== 'string') return null;
    const base = defaultWorkspace();
    return {
      layout: getChartWorkspaceLayout(v.layout).id, cuts: v.cuts ?? {}, sync: { ...base.sync, ...v.sync },
      panels: base.panels.map((b, i) => {
        const p = v.panels![i];
        if (!p) return b;
        const look = (light: boolean) => {
          const own = p.look?.[light ? 'light' : 'dark'], d = b.look[light ? 'light' : 'dark'];
          if (!own) return d;
          // mergeChartSettings hlídá typy, barvy podle motivu ale vrací na výchozí appky: vezmou se z uložených.
          const m = mergeChartSettings(own, !light);
          return { ...m, symbol: { ...m.symbol, ...own.symbol }, canvas: { ...m.canvas, ...own.canvas } };
        };
        return { tf: /^\d+$/.test(String(p.tf)) ? String(p.tf) : b.tf, symbol: p.symbol === 'NQ' ? 'NQ' : 'MNQ', ind: Array.isArray(p.ind) ? p.ind : b.ind, ov: { ...b.ov, ...p.ov }, look: { dark: look(false), light: look(true) } };
      }),
      drawings: base.drawings.map((d, i) => (typeof v.drawings?.[i] === 'string' ? v.drawings[i] : d)),
    };
  } catch { return null; }
}

export const load = <T,>(key: string, fallback: T): T => { try { return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? fallback; } catch { return fallback; } };
export const keep = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* jen pohodlí */ } };

/** Kresby panelů s výchozími styly appky (Fibonacci, position box, pamatované barvy). */
export function createEngines(tf: () => string, prices: () => { from: number; to: number } | null): DrawingEngine[] {
  return Array.from({ length: MAX_PANELS }, () => {
    const e = new DrawingEngine();
    e.setDefaultStyle({ color: '#8b5cf6' });
    installFibDrawingDefaults(e, () => `${tf()}m` as never);
    installDrawingStyleDefaults(e);
    installPositionDrawingDefaults(e, 'MNQ', 60, prices);
    // Nový box je široký podle timeframu aktivního grafu, ne podle minutového.
    const start = e.startTool.bind(e);
    e.startTool = tool => {
      start(tool);
      const style = e.getDefaultStyle() as PositionDrawing['style'];
      if (isPositionTool(tool)) e.setDefaultStyle({ ...style, position: { ...style.position, intervalSeconds: Number(tf()) * 60 } } as never);
    };
    return e;
  });
}

/** Výchozí černé úrovně Fibonacci z appky by na tmavém grafu nebyly vidět. */
const NEAR_BLACK = /^#[0-2][0-9a-f][0-2][0-9a-f][0-3][0-9a-f]$|^#000$|^rgba?\(0, ?0, ?0/i;

/**
 * Pohled panelu na sdílené kresby: position box a Fibonacci si v kresbě nesou timeframe, a ten má
 * každý panel jiný. Zavření panelu navíc nesmí zničit kresby ostatních.
 */
export function engineView(engine: DrawingEngine, minutes: () => number, dark: () => boolean): DrawingEngine {
  const fit = <T,>(d: T): T => {
    const x = d as never as Parameters<typeof isPositionDrawing>[0];
    if (!x) return d;
    if (isPositionDrawing(x)) return { ...x, style: { ...x.style, position: { ...normalizePositionSettings(x.style.position), intervalSeconds: minutes() * 60 } } } as T;
    if (x.tool === 'FibRetracement') return { ...x, style: { ...x.style, fib: { ...getFibSettings(x), levels: getFibSettings(x).levels.map(l => (dark() && NEAR_BLACK.test(l.color) ? { ...l, color: '#cbd5e1' } : l)), runtimeTimeframeMinutes: minutes() } } } as T;
    return d;
  };
  return new Proxy(engine, {
    get(target, key) {
      if (key === 'destroy') return () => {};
      if (key === 'getDrawings') return () => target.getDrawings().map(fit);
      if (key === 'getDraft') return () => fit(target.getDraft());
      const v = Reflect.get(target, key, target) as unknown;
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}

// ── Dělicí čáry mezi grafy ──────────────────────────────────────────────────
const cutKey = (axis: 'x' | 'y', v: number) => `${axis}${v.toFixed(3)}`;
export type Splitter = { key: string; axis: 'x' | 'y'; at: number; from: number; to: number; min: number; max: number };

/** Buňky layoutu po ručním posunu čar + čáry, za které se dá chytit. */
export function arrange(id: ChartWorkspaceLayoutId, cuts: Record<string, number>): { cells: ChartWorkspaceLayoutCell[]; splitters: Splitter[] } {
  const raw = getChartWorkspaceLayout(id).cells;
  const at = (axis: 'x' | 'y', v: number) => (v < 0.001 ? 0 : v > 0.999 ? 1 : cuts[cutKey(axis, v)] ?? v);
  const cells = raw.map(c => {
    const x = at('x', c.x), y = at('y', c.y);
    return { panel: c.panel, x, y, width: at('x', c.x + c.width) - x, height: at('y', c.y + c.height) - y };
  });
  const map = new Map<string, Splitter>();
  raw.forEach((r, i) => (['x', 'y'] as const).forEach(axis => {
    const end = axis === 'x' ? r.x + r.width : r.y + r.height;
    const start = axis === 'x' ? r.x : r.y;
    const c = cells[i], cs = axis === 'x' ? c.x : c.y, ce = cs + (axis === 'x' ? c.width : c.height);
    const a = axis === 'x' ? c.y : c.x, b = a + (axis === 'x' ? c.height : c.width);
    const touch = (v: number, pos: number, lo: number, hi: number) => {
      if (v < 0.001 || v > 0.999) return;
      const key = cutKey(axis, v), s = map.get(key) ?? { key, axis, at: pos, from: 1, to: 0, min: 0, max: 1 };
      map.set(key, { ...s, from: Math.min(s.from, a), to: Math.max(s.to, b), min: Math.max(s.min, lo), max: Math.min(s.max, hi) });
    };
    touch(end, ce, cs + 0.12, 1);
    touch(start, cs, 0, ce - 0.12);
  }));
  return { cells, splitters: [...map.values()] };
}

// ── Zpět a dopředu ──────────────────────────────────────────────────────────
const LABELS: Record<keyof Workspace, string> = { layout: 'layout', cuts: 'velikost grafů', sync: 'synchronizace', panels: 'nastavení grafu', drawings: 'kresby' };
const diffLabel = (a: string, b: string) => {
  const x = JSON.parse(a) as Workspace, y = JSON.parse(b) as Workspace;
  return (Object.keys(LABELS) as (keyof Workspace)[]).filter(k => JSON.stringify(x[k]) !== JSON.stringify(y[k])).map(k => LABELS[k]).join(', ') || 'změna';
};

/** Historie nad celým rozložením. Rychlé změny (tažení kresby) se slijí do jednoho kroku. */
export function useHistory(current: () => string, apply: (w: Workspace) => void, onStep: (json: string) => void) {
  const past = useRef<{ json: string; label: string }[]>([]), future = useRef<{ json: string; label: string }[]>([]);
  const last = useRef<string | null>(null);
  const timer = useRef(0);
  const [, render] = useState(0);
  const fns = useRef({ current, apply, onStep });
  fns.current = { current, apply, onStep };
  const commit = useCallback(() => {
    clearTimeout(timer.current);
    const next = fns.current.current();
    if (last.current === null) { last.current = next; return; }
    if (next === last.current) return;
    past.current = [...past.current.slice(-39), { json: last.current, label: diffLabel(last.current, next) }];
    future.current = [];
    last.current = next;
    fns.current.onStep(next);
    render(n => n + 1);
  }, []);
  const touch = useCallback(() => { clearTimeout(timer.current); timer.current = window.setTimeout(commit, 350); }, [commit]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const go = (from: typeof past, to: typeof past) => {
    commit();
    const step = from.current.pop();
    if (!step) return null;
    to.current.push({ json: last.current!, label: step.label });
    last.current = step.json;
    fns.current.apply(JSON.parse(step.json) as Workspace);
    fns.current.onStep(step.json);
    render(n => n + 1);
    return step.label;
  };
  return { touch, undo: () => go(past, future), redo: () => go(future, past), undoLabel: past.current.at(-1)?.label, redoLabel: future.current.at(-1)?.label };
}
