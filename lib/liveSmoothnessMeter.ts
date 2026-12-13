import { feedHealth, consumeTiming } from '../lib/liveFeedHealth';
// Měření plynulosti LIVE grafu — JEN MĚŘENÍ. Nic tu nemění data grafu, ceny ani příkazy.
//
// Po minutách zapisuje: snímky za sekundu, počet zaseknutí (mezera mezi snímky nad 50 / 100 ms), nejdelší snímek,
// dlouhé úlohy hlavního vlákna (Chromium), dobu od ceny po vykreslení svíčky a počet živých aktualizací grafu
// (zátěž trhu — srovnávají se jen minuty s podobným provozem). Skrytá stránka se nepočítá.
// Řádky se drží v zařízení (localStorage) a posílají do `live_perf_samples` (jen vlastní řádky uživatele, RLS),
// aby šly porovnat buildy „před“ a „po“. Selhání odeslání nic nezastaví.
import { supabase, isSupabaseConfigured } from '../services/supabase';

/** Označení buildu pro porovnání před/po — při každé změně výkonu grafu se zvýší. */
export const LIVE_PERF_BUILD = 'panels-20261212';

const STORAGE_KEY = 'at:live:mereni:v1';
const MAX_ROWS = 1500;
const WINDOW_MS = 60_000;

export type LiveSmoothnessRow = {
  at: string;
  build: string;
  device: 'pc' | 'phone';
  visibleMs: number;
  fps: number;
  frames: number;
  jank50: number;
  jank100: number;
  worstFrameMs: number;
  longTasks: number;
  longTaskMs: number;
  tickPaintP50: number | null;
  tickPaintP95: number | null;
  chartUpdates: number;
  heapMb: number | null;
  context: Record<string, number | string | boolean>;
};

type Window = {
  startedAt: number;
  visibleMs: number;
  frames: number;
  jank50: number;
  jank100: number;
  worst: number;
  longTasks: number;
  longTaskMs: number;
  tickPaint: number[];
  chartUpdates: number;
  /** Výsledky živé svíčky podle timeframe panelu (`5m:drawn`, `5m:gap`, …) — jen měření. */
  panels: Record<string, number>;
  /** Nejstarší „poslední bar grafu“ vůči živé ceně za minutu, v sekundách, podle timeframe. */
  panelLag: Record<string, number>;
  panelError: string | null;
};

const emptyWindow = (now: number): Window => ({ startedAt: now, visibleMs: 0, frames: 0, jank50: 0, jank100: 0, worst: 0, longTasks: 0, longTaskMs: 0, tickPaint: [], chartUpdates: 0, panels: {}, panelLag: {}, panelError: null });

let current: Window | null = null;
let users = 0;
let stopLoop: (() => void) | null = null;
const contexts = new Set<() => Record<string, number | string | boolean>>();

/** Živá aktualizace svíčky v grafu (počítá zátěž trhu). Volá se jen při skutečné změně baru. */
export function noteLiveChartUpdate(): void {
  if (current) current.chartUpdates += 1;
}

/**
 * Výsledek živé svíčky v jednom panelu (jen měření): `drawn`, `same`, `nolive`, důvod plánu (`gap`, `jump`, …)
 * nebo `error` se zprávou. `lagSec` = o kolik je živá cena dál než poslední bar grafu.
 */
export function noteLivePanel(timeframe: string, outcome: string, lagSec?: number, error?: string): void {
  if (!current) return;
  const key = `${timeframe}:${outcome}`;
  current.panels[key] = (current.panels[key] ?? 0) + 1;
  if (lagSec != null && Number.isFinite(lagSec)) current.panelLag[timeframe] = Math.max(current.panelLag[timeframe] ?? -Infinity, Math.round(lagSec));
  if (error && !current.panelError) current.panelError = error.slice(0, 160);
}

/** Doba od příchodu ceny po vykreslení svíčky (vzorek nejvýš 2× za sekundu). */
export function noteTickToPaint(ms: number): void {
  if (!current || !Number.isFinite(ms) || ms < 0) return;
  if (current.tickPaint.length < 400) current.tickPaint.push(ms);
}

const quantile = (values: number[], q: number): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]! * 10) / 10;
};

export function readLiveSmoothnessRows(): LiveSmoothnessRow[] {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as LiveSmoothnessRow[]; } catch { return []; }
}

const UPLOADED_KEY = 'at:live:mereni:odeslano';

/**
 * Odeslání řádků, které ještě nejsou v `live_perf_samples` (podle času posledního odeslaného). Pokrývá i minuty
 * změřené dřív, než tabulka existovala, a minuty, kdy odeslání selhalo. Jen měření — selhání nic nezastaví.
 */
let uploading = false;
function uploadPending(): void {
  if (!isSupabaseConfigured || uploading) return;
  uploading = true;
  void (async () => {
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return;
      let marker = '';
      try { marker = localStorage.getItem(UPLOADED_KEY) ?? ''; } catch { /* bez úložiště */ }
      const pending = readLiveSmoothnessRows().filter((row) => row.at > marker).slice(-500);
      if (pending.length === 0) return;
      const { error } = await supabase.from('live_perf_samples').insert(pending.map((row) => ({ at: row.at, build: row.build, device: row.device, data: row })));
      if (!error) { try { localStorage.setItem(UPLOADED_KEY, pending[pending.length - 1]!.at); } catch { /* bez úložiště */ } }
    } catch { /* jen měření */ } finally { uploading = false; }
  })();
}

function store(row: LiveSmoothnessRow): void {
  try {
    const rows = readLiveSmoothnessRows();
    rows.push(row);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rows.slice(-MAX_ROWS)));
  } catch { /* úložiště plné nebo blokované — měření je nepovinné */ }
  uploadPending();
}

function flush(now: number): void {
  const window = current;
  if (!window) return;
  current = emptyWindow(now);
  // Minuta, kdy byla stránka skoro celá skrytá, nic neříká.
  const segments = consumeTiming();
  if (window.visibleMs < 20_000 || window.frames === 0) return;
  let context: Record<string, number | string | boolean> = {};
  for (const read of contexts) { try { context = { ...context, ...read() }; } catch { /* jen měření */ } }
  for (const [key, count] of Object.entries(window.panels)) context[`p:${key}`] = count;
  for (const [timeframe, lag] of Object.entries(window.panelLag)) context[`lag:${timeframe}`] = lag;
  const timing = feedHealth();
  if (timing.age != null) {
    Object.assign(context,segments);
    for (const [k,v] of Object.entries(timing)) if (typeof v === 'number' && Number.isFinite(v)) context['last:'+k] = Math.round(v*10)/10;
  }
  if (window.panelError) context.panelError = window.panelError;
  const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  store({
    at: new Date(Date.now() - (now - window.startedAt)).toISOString(),
    build: LIVE_PERF_BUILD,
    device: typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 'phone' : 'pc',
    visibleMs: Math.round(window.visibleMs),
    fps: Math.round((window.frames / (window.visibleMs / 1_000)) * 10) / 10,
    frames: window.frames,
    jank50: window.jank50,
    jank100: window.jank100,
    worstFrameMs: Math.round(window.worst),
    longTasks: window.longTasks,
    longTaskMs: Math.round(window.longTaskMs),
    tickPaintP50: quantile(window.tickPaint, 0.5),
    tickPaintP95: quantile(window.tickPaint, 0.95),
    chartUpdates: window.chartUpdates,
    heapMb: memory ? Math.round(memory.usedJSHeapSize / 1e6) : null,
    context,
  });
}

function start(): () => void {
  // Začátek okna = čas prvního snímku (stejná časová osa jako snímky).
  current = emptyWindow(-1);
  let frame = 0;
  let last = 0;
  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    const window = current;
    if (!window) return;
    if (window.startedAt < 0) window.startedAt = now;
    if (document.visibilityState === 'visible' && last > 0) {
      const gap = now - last;
      // Mezera přes 1 s = stránka byla mezitím skrytá nebo uspaná, ne zaseknutí grafu.
      if (gap < 1_000) {
        window.visibleMs += gap;
        window.frames += 1;
        if (gap > 50) window.jank50 += 1;
        if (gap > 100) window.jank100 += 1;
        if (gap > window.worst) window.worst = gap;
      }
    }
    last = now;
    if (now - window.startedAt >= WINDOW_MS) flush(now);
  };
  frame = requestAnimationFrame(loop);
  let observer: PerformanceObserver | null = null;
  try {
    if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
      observer = new PerformanceObserver((list) => {
        if (document.visibilityState !== 'visible' || !current) return;
        for (const entry of list.getEntries()) { current.longTasks += 1; current.longTaskMs += entry.duration; }
      });
      observer.observe({ type: 'longtask', buffered: false });
    }
  } catch { observer = null; }
  const onHide = () => { if (document.visibilityState === 'hidden') last = 0; };
  document.addEventListener('visibilitychange', onHide);
  return () => {
    cancelAnimationFrame(frame);
    observer?.disconnect();
    document.removeEventListener('visibilitychange', onHide);
    if (current && current.startedAt >= 0) flush(current.startedAt + current.visibleMs);
    current = null;
  };
}

/**
 * Zapne měření, dokud je LIVE obrazovka otevřená (víc obrazovek sdílí jedno měření). `context` dodá k minutě popis
 * situace (počet zpráv, poznámek, alertů…), aby šly porovnávat podobné minuty. Vrací vypnutí.
 * Vypnout úplně: `localStorage['at:live:mereni'] = '0'`.
 */
export function startLiveSmoothnessMeter(context?: () => Record<string, number | string | boolean>): () => void {
  try { if (localStorage.getItem('at:live:mereni') === '0') return () => {}; } catch { /* bez úložiště měřit jde */ }
  if (typeof requestAnimationFrame !== 'function' || typeof document === 'undefined') return () => {};
  if (context) contexts.add(context);
  users += 1;
  if (users === 1) { stopLoop = start(); uploadPending(); }
  if (typeof globalThis !== 'undefined') (globalThis as unknown as { __alphaLiveMeter?: unknown }).__alphaLiveMeter = { rows: readLiveSmoothnessRows, build: LIVE_PERF_BUILD };
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    users -= 1;
    if (users === 0) { stopLoop?.(); stopLoop = null; }
    if (context) contexts.delete(context);
  };
}

/** Popis LIVE obrazovky pro minutu měření (jen počty prvků, bez obsahu). */
export function liveScreenContext(): Record<string, number> {
  const count = (selector: string) => document.querySelectorAll(selector).length;
  return {
    news: count('[data-live-news-group]'),
    notes: count('[data-note-bubble]') + count('[data-day-bubble]'),
    alerts: count('[data-alert-line]'),
    canvases: count('canvas'),
  };
}
