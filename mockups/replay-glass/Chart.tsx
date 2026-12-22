/**
 * Graf replaye: lightweight-charts (stejná knihovna jako appka) + vlastní vrstva (primitive)
 * pro okna session, rozsah Asie, FVG zóny a zónu rizika/zisku otevřené pozice.
 * Nad grafem leží skleněné štítky SL/TP/čekajícího příkazu (tažením se posouvají) a lupa.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineStyle, createChart, createSeriesMarkers,
  type IChartApi, type IPrimitivePaneRenderer, type IPrimitivePaneView, type ISeriesApi, type ISeriesMarkersPluginApi,
  type ISeriesPrimitive, type SeriesAttachedParameter, type Time, type UTCTimestamp, type IPriceLine, type SeriesMarker, type AutoscaleInfo } from 'lightweight-charts';
import {
  BUILTIN_INDICATORS, DrawingController, EventBus, IndicatorController, createBuiltinRegistry, darkTheme, lightTheme,
  type Bar as CkBar, type ChartPlugin, type DrawingEngine, type PluginContext,
} from '@getcandlekit/charts';
import { GlassLayer } from '../../components/liquid-glass/glass-layer';
import { fmtPrice, fmtR, fmtUsd, minuteOfDay, POINT_VALUE, type Bar } from './data';
import type { Replay } from './engine';

export type Overlays = { volume: boolean; sessions: boolean; asia: boolean; pdhl: boolean; fvg: boolean };
/** Zapnutý indikátor z knihovny grafu (stejná sada jako v appce). */
export type ActiveInd = { name: string; params: Record<string, unknown>; hidden?: boolean };
export type LegendRow = { name: string; label: string; pane: number; values: { color: string; text: string }[]; hidden?: boolean };
export const INDICATOR_DEFS = BUILTIN_INDICATORS;
export type Hover = { bar: Bar; prev?: Bar } | null;

type Zone = { from: number; to: number; top: number; bottom: number; bull: boolean };
type Band = { from: number; to: number; color: string; label: string };
type HLine = { from: number; to: number; price: number; color: string; label: string };
type Risk = { from: number; to: number; entry: number; sl: number; tp: number | null };
/** Pruh vpravo v ploše grafu, kde bydlí štítky pozice; svíčky ani popisky levelů do něj nezasahují. */
const GUTTER = 128;
type Scene = { gutter: number; zones: Zone[]; bands: Band[]; lines: HLine[]; risk: Risk | null; light: boolean };

// ── Vrstva pod svíčkami ─────────────────────────────────────────────────────
class SceneLayer implements ISeriesPrimitive<Time> {
  scene: Scene = { gutter: 0, zones: [], bands: [], lines: [], risk: null, light: false };
  private chart: IChartApi | null = null;
  private series: ISeriesApi<'Candlestick'> | null = null;
  private request: (() => void) | null = null;
  attached(p: SeriesAttachedParameter<Time>) { this.chart = p.chart as IChartApi; this.series = p.series as ISeriesApi<'Candlestick'>; this.request = p.requestUpdate; }
  detached() { this.chart = null; this.series = null; }
  set(scene: Scene) { this.scene = scene; this.request?.(); }
  paneViews(): IPrimitivePaneView[] {
    const self = this;
    const back: IPrimitivePaneRenderer = { draw() {}, drawBackground: target => self.drawBack(target as never) };
    const front: IPrimitivePaneRenderer = { draw: target => self.drawFront(target as never) };
    return [{ zOrder: () => 'bottom', renderer: () => back }, { zOrder: () => 'normal', renderer: () => front }];
  }
  /** x svíčky; logicalToCoordinate bere jen celé indexy, půlky se dopočítají z rozestupu. */
  private x(l: number) {
    const ts = this.chart?.timeScale();
    if (!ts) return null;
    const i = Math.floor(l), f = l - i;
    const a = ts.logicalToCoordinate(i as never);
    if (a === null || f === 0) return a;
    const b = ts.logicalToCoordinate((i + 1) as never);
    return b === null ? a : a + (b - a) * f;
  }
  private y(p: number) { return this.series?.priceToCoordinate(p) ?? null; }
  private drawBack(target: { useBitmapCoordinateSpace: (f: (s: { context: CanvasRenderingContext2D; horizontalPixelRatio: number; verticalPixelRatio: number; bitmapSize: { width: number; height: number } }) => void) => void }) {
    target.useBitmapCoordinateSpace(({ context: c, horizontalPixelRatio: hr, verticalPixelRatio: vr, bitmapSize }) => {
      const { bands, zones, lines, light } = this.scene;
      for (const b of bands) {
        const x0 = this.x(b.from - 0.5), x1 = this.x(b.to + 0.5);
        if (x0 === null || x1 === null) continue;
        c.fillStyle = b.color;
        c.fillRect(x0 * hr, 0, (x1 - x0) * hr, bitmapSize.height);
        const lx = Math.max(x0, 0);
        if (x1 - lx < 70) continue;
        c.font = `${700} ${10 * vr}px Inter, system-ui, sans-serif`;
        c.fillStyle = light ? 'rgba(15,23,42,.45)' : 'rgba(226,232,240,.42)';
        c.fillText(b.label.toUpperCase(), lx * hr + 8 * hr, bitmapSize.height - 8 * vr);
      }
      for (const z of zones) {
        const x0 = this.x(z.from - 0.5), x1 = this.x(z.to + 0.5), y0 = this.y(z.top), y1 = this.y(z.bottom);
        if (x0 === null || x1 === null || y0 === null || y1 === null) continue;
        c.fillStyle = z.bull ? (light ? 'rgba(16,185,129,.1)' : 'rgba(45,212,191,.075)') : (light ? 'rgba(244,63,94,.09)' : 'rgba(251,113,133,.08)');
        c.fillRect(x0 * hr, y0 * vr, (x1 - x0) * hr, (y1 - y0) * vr);
        c.fillStyle = z.bull ? 'rgba(45,212,191,.55)' : 'rgba(251,113,133,.5)';
        c.fillRect(x0 * hr, y0 * vr, 2 * hr, (y1 - y0) * vr);
      }
      for (const l of lines) {
        const x0 = this.x(l.from), x1 = this.x(l.to), y = this.y(l.price);
        if (x0 === null || x1 === null || y === null) continue;
        c.strokeStyle = l.color; c.lineWidth = 1 * hr; c.setLineDash([4 * hr, 4 * hr]);
        c.beginPath(); c.moveTo(x0 * hr, Math.round(y * vr) + 0.5); c.lineTo(x1 * hr, Math.round(y * vr) + 0.5); c.stroke();
        c.setLineDash([]);
        c.font = `${600} ${10 * vr}px Inter, system-ui, sans-serif`; c.fillStyle = l.color;
        // Popisek drží u pravého konce čáry v obraze, takže se posunem neuřízne.
        const right = Math.min(x1, bitmapSize.width / hr - this.scene.gutter);
        const tw = c.measureText(l.label).width / hr;
        if (right - Math.max(x0, 0) > tw + 8) c.fillText(l.label, (right - tw - 4) * hr, y * vr - 5 * vr);
      }
    });
  }
  private drawFront(target: Parameters<SceneLayer['drawBack']>[0]) {
    const r = this.scene.risk;
    if (!r) return;
    target.useBitmapCoordinateSpace(({ context: c, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      const x0 = this.x(r.from - 0.5), x1 = this.x(r.to + 3);
      const ye = this.y(r.entry), ys = this.y(r.sl), yt = r.tp === null ? null : this.y(r.tp);
      if (x0 === null || x1 === null || ye === null || ys === null) return;
      const grad = (a: number, b: number, col: string) => {
        const g = c.createLinearGradient(0, a * vr, 0, b * vr);
        g.addColorStop(0, col.replace('A', '.05')); g.addColorStop(1, col.replace('A', '.22'));
        return g;
      };
      c.fillStyle = grad(ye, ys, 'rgba(244,63,94,A)');
      c.fillRect(x0 * hr, Math.min(ye, ys) * vr, (x1 - x0) * hr, Math.abs(ys - ye) * vr);
      if (yt !== null) {
        c.fillStyle = grad(ye, yt, 'rgba(16,185,129,A)');
        c.fillRect(x0 * hr, Math.min(ye, yt) * vr, (x1 - x0) * hr, Math.abs(yt - ye) * vr);
      }
    });
  }
}

// ── Vrstvy setupu ───────────────────────────────────────────────────────────
function fvgsOf(bars: Bar[], minSize: number): Zone[] {
  const out: Zone[] = [];
  const from = Math.max(2, bars.length - 400);
  for (let i = from; i < bars.length; i++) {
    const a = bars[i - 2], c = bars[i];
    let z: Zone | null = null;
    if (c.low - a.high >= minSize) z = { from: i - 1, to: bars.length - 1, top: c.low, bottom: a.high, bull: true };
    else if (a.low - c.high >= minSize) z = { from: i - 1, to: bars.length - 1, top: a.low, bottom: c.high, bull: false };
    if (!z) continue;
    for (let j = i + 1; j < bars.length; j++) {
      const filled = z.bull ? bars[j].low <= z.bottom : bars[j].high >= z.top;
      if (filled) { z.to = j; break; }
    }
    out.push(z);
  }
  // Jen nevyplněné zóny, nejvýš čtyři nejblíž ceně: vyplněné se vrstvily přes sebe a nic neříkaly.
  const px = bars[bars.length - 1]?.close ?? 0;
  const dist = (z: Zone) => (px > z.top ? px - z.top : px < z.bottom ? z.bottom - px : 0);
  return out.filter(z => z.to === bars.length - 1).sort((a, b) => dist(a) - dist(b)).slice(0, 4);
}
function scene(bars: Bar[], replay: Replay, ov: Overlays, light: boolean, tf: number): Scene {
  const bands: Band[] = [];
  const lines: HLine[] = [];
  const dayStartTime = replay.day.bars[replay.day.dayStart].time;
  if (ov.sessions) {
    const windows = [
      { a: 9 * 60, b: 11 * 60, label: 'Londýn', color: light ? 'rgba(59,130,246,.07)' : 'rgba(96,165,250,.06)' },
      { a: 15 * 60 + 30, b: 17 * 60, label: 'New York', color: light ? 'rgba(168,85,247,.07)' : 'rgba(192,132,252,.065)' },
    ];
    for (const w of windows) {
      let s = -1;
      bars.forEach((b, i) => {
        const m = minuteOfDay(b.time);
        const inside = m >= w.a && m < w.b;
        if (inside && s < 0) s = i;
        const end = !inside || i === bars.length - 1;
        if (s >= 0 && end) { bands.push({ from: s, to: inside ? i : i - 1, color: w.color, label: w.label }); s = -1; }
      });
    }
  }
  const lineAcross = (from: (b: Bar) => boolean, label: [string, string], color: string) => {
    let hi = -Infinity, lo = Infinity, first = -1;
    bars.forEach((b, i) => { if (from(b)) { hi = Math.max(hi, b.high); lo = Math.min(lo, b.low); if (first < 0) first = i; } });
    if (first < 0) return;
    const to = bars.length - 1 + 8;
    lines.push({ from: first, to, price: hi, color, label: label[0] });
    lines.push({ from: first, to, price: lo, color, label: label[1] });
  };
  if (ov.asia) lineAcross(b => b.time >= dayStartTime && minuteOfDay(b.time) >= 60 && minuteOfDay(b.time) < 9 * 60, ['Asie high', 'Asie low'], light ? 'rgba(180,83,9,.85)' : 'rgba(251,191,36,.8)');
  if (ov.pdhl) {
    let hi = -Infinity, lo = Infinity;
    for (const b of replay.day.bars) if (b.time < dayStartTime) { hi = Math.max(hi, b.high); lo = Math.min(lo, b.low); }
    const first = bars.findIndex(b => b.time >= dayStartTime);
    if (first >= 0) {
      const c = light ? 'rgba(2,132,199,.85)' : 'rgba(125,211,252,.75)';
      lines.push({ from: first, to: bars.length - 1 + 8, price: hi, color: c, label: 'PDH' });
      lines.push({ from: first, to: bars.length - 1 + 8, price: lo, color: c, label: 'PDL' });
    }
  }
  const zones = ov.fvg ? fvgsOf(bars, tf === 1 ? 3 : tf === 5 ? 5 : 8) : [];
  const p = replay.position;
  let risk: Risk | null = null;
  if (p) {
    const span = tf * 60;
    const open = Math.floor(p.openTime / span) * span;
    const from = bars.findIndex(b => b.time >= open);
    risk = { from: Math.max(0, from), to: bars.length - 1, entry: p.entry, sl: p.sl, tp: p.tp };
  }
  return { gutter: p || replay.pending.length ? GUTTER : 0, zones, bands, lines, risk, light };
}

const fmtInd = (v: number) => (Math.abs(v) >= 1000 ? fmtPrice(v) : v.toLocaleString('cs-CZ', { maximumFractionDigits: 2, minimumFractionDigits: 2 }));
const toCk = (b: Bar): CkBar => ({ ts: b.time * 1000, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume });
const volColor = (b: Bar, lt: boolean) => (b.close >= b.open ? (lt ? 'rgba(5,150,105,.22)' : 'rgba(45,212,191,.2)') : (lt ? 'rgba(225,29,72,.2)' : 'rgba(251,113,133,.18)'));

// ── Komponenta ──────────────────────────────────────────────────────────────
type Chip = { key: string; kind: 'sl' | 'tp' | 'entry' | 'pending'; price: number; label: ReactNode; onMove?: (p: number) => void; onRemove?: () => void };
export type ChartHandle = {
  drawing: DrawingController; fit: () => void; snapshot: () => string | null;
  /** Pro mentora: čas + cena → pixely v ploše grafu (null mimo obraz). */
  toXY: (time: number, price: number) => { x: number; y: number } | null;
  /** Pro mentora: přiblížit časový úsek (čas v sekundách, svíčky aktuálního rámce). */
  zoom: (from: number, to: number, prices?: number[], card?: boolean) => void;
  /** Ceny, které musí zůstat v obraze (TP, scénář). Prázdné pole = zase jen data. */
  keep: (prices: number[]) => void;
  /** Změna výřezu (posun, zoom, nová data) → mentor přepočítá své značky. */
  onView: (cb: () => void) => () => void;
};

export function ReplayChart({ replay, tf, overlays, indicators, light, lens, pickPrice, onPick, onHover, onLegend, drawEngine, onReady, topInset = 0, children }: {
  /** Kolik px nahoře zakrývá plovoucí lišta: cena se pod ni neroztahuje. */
  topInset?: number;
  replay: Replay; tf: number; overlays: Overlays; indicators: ActiveInd[]; light: boolean; lens: boolean;
  pickPrice: boolean; onPick: (price: number) => void; onHover: (h: Hover) => void; onLegend: (rows: LegendRow[], paneTops: number[]) => void;
  drawEngine: DrawingEngine; onReady?: (h: ChartHandle) => void; children?: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{
    chart: IChartApi; candles: ISeriesApi<'Candlestick'>; vol: ISeriesApi<'Histogram'>;
    layer: SceneLayer; markers: ISeriesMarkersPluginApi<Time>; lines: IPriceLine[]; bars: Bar[]; ck: CkBar[]; lastIdx: number; lastTrades: number;
    ind: IndicatorController; draw: DrawingController; hoverTime: number | null;
  } | null>(null);
  const [chips, setChips] = useState<Chip[]>([]);
  const chipEls = useRef(new Map<string, HTMLDivElement>());
  const lensEl = useRef<HTMLDivElement>(null);
  const props = useRef({ overlays, light, tf, onHover, onPick, pickPrice, indicators, onLegend });
  props.current = { overlays, light, tf, onHover, onPick, pickPrice, indicators, onLegend };

  // Graf vzniká jednou; motiv, data i indikátory se do něj jen propisují.
  useEffect(() => {
    const el = host.current!;
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, fontFamily: 'Inter, system-ui, sans-serif', fontSize: 11, attributionLogo: false, panes: { separatorColor: 'rgba(148,163,184,.14)', separatorHoverColor: 'rgba(139,92,246,.35)', enableResize: true } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: 0.14 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 14, barSpacing: 9, minBarSpacing: 2 },
      localization: { locale: 'cs-CZ', priceFormatter: (p: number) => fmtPrice(p) },
    });
    const candles = chart.addSeries(CandlestickSeries, { borderVisible: false, priceFormat: { type: 'price', precision: 2, minMove: 0.25 } });
    let extra: number[] = [];
    candles.applyOptions({ autoscaleInfoProvider: (base: () => AutoscaleInfo | null) => {
      const r = base();
      if (!r?.priceRange || !extra.length) return r;
      return { ...r, priceRange: { minValue: Math.min(r.priceRange.minValue, ...extra), maxValue: Math.max(r.priceRange.maxValue, ...extra) } };
    } });
    const vol = chart.addSeries(HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.86, bottom: 0 } });
    const layer = new SceneLayer();
    candles.attachPrimitive(layer);
    const markers = createSeriesMarkers(candles, []);
    const a = { chart, candles, vol, layer, markers, lines: [] as IPriceLine[], bars: [] as Bar[], ck: [] as CkBar[], lastIdx: -1, lastTrades: -1, hoverTime: null as number | null } as NonNullable<typeof api.current>;
    // Kreslení a indikátory: stejné ovladače @getcandlekit/charts jako graf v appce.
    const ctx: PluginContext = { chart, series: candles, bus: new EventBus(), theme: props.current.light ? lightTheme : darkTheme, getBars: () => a.ck };
    a.draw = new DrawingController({ engine: drawEngine, storageKey: null });
    a.draw.init(ctx);
    a.ind = new IndicatorController(createBuiltinRegistry());
    a.ind.init(ctx);
    api.current = a;

    chart.subscribeCrosshairMove(param => {
      const cur = api.current;
      if (!cur) return;
      if (param.time === undefined || !param.point) { cur.hoverTime = null; props.current.onHover(null); return; }
      cur.hoverTime = param.time as number;
      const i = cur.bars.findIndex(b => b.time === param.time);
      props.current.onHover(i >= 0 ? { bar: cur.bars[i], prev: cur.bars[i - 1] } : null);
    });
    chart.subscribeClick(param => {
      const cur = api.current;
      if (!cur || !param.point || !props.current.pickPrice || drawEngine.getActiveTool()) return;
      const price = cur.candles.coordinateToPrice(param.point.y);
      if (price !== null) props.current.onPick(price);
    });
    onReady?.({
      drawing: a.draw,
      fit: () => { chart.timeScale().scrollToRealTime(); chart.priceScale('right').applyOptions({ autoScale: true }); },
      snapshot: () => { try { return chart.takeScreenshot().toDataURL('image/png'); } catch { return null; } },
      toXY: (time, price) => {
        const step = props.current.tf * 60;
        const t = Math.floor(time / step) * step;
        let x = chart.timeScale().timeToCoordinate(t as UTCTimestamp);
        const bars = a.bars;
        if (x === null && bars.length && t > bars[bars.length - 1].time) {
          const lx = chart.timeScale().timeToCoordinate(bars[bars.length - 1].time as UTCTimestamp);
          if (lx !== null) x = (lx + ((t - bars[bars.length - 1].time) / step) * chart.timeScale().options().barSpacing) as never;
        }
        const y = candles.priceToCoordinate(price);
        return x === null || y === null ? null : { x, y };
      },
      zoom: (from, to, prices = [], card = false) => {
        const step = props.current.tf * 60;
        const bars = a.bars;
        if (!bars.length) return;
        extra = prices;
        chart.priceScale('right').applyOptions({ autoScale: true });
        // Logický rozsah smí i za poslední svíčku (místo pro scénář). Vlevo nechá místo pro kartu mentora.
        const at = (t: number) => { const i = bars.findIndex(b => b.time >= t); return i < 0 ? bars.length - 1 + (t - bars[bars.length - 1].time) / step : i; };
        const l = at(from), r = Math.max(at(to), l + 8), w = chart.timeScale().width();
        const left = card && w > 620 ? Math.min(0.5, 390 / w) : 0;
        const from0 = l - ((r - l) * left) / (1 - left);
        // S otevřenou pozicí nebo příkazem zůstane vpravo volný pruh pro štítky.
        const gut = (replay.position || replay.pending.length) && w > GUTTER * 3 ? GUTTER : 0;
        chart.timeScale().setVisibleLogicalRange({ from: from0, to: r + ((r - from0) * gut) / (w - gut) });
      },
      keep: prices => { extra = prices; chart.priceScale('right').applyOptions({ autoScale: true }); },
      onView: cb => {
        chart.timeScale().subscribeVisibleLogicalRangeChange(cb);
        return () => chart.timeScale().unsubscribeVisibleLogicalRangeChange(cb);
      },
    });
    return () => { api.current = null; a.ind.destroy(); a.draw.destroy(); chart.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Motiv.
  useEffect(() => {
    const a = api.current;
    if (!a) return;
    const text = light ? '#475569' : '#94a3b8';
    const grid = light ? 'rgba(15,23,42,.06)' : 'rgba(148,163,184,.06)';
    const cross = light ? 'rgba(15,23,42,.35)' : 'rgba(226,232,240,.35)';
    a.chart.applyOptions({
      layout: { textColor: text, panes: { separatorColor: light ? 'rgba(15,23,42,.1)' : 'rgba(148,163,184,.14)' } },
      grid: { vertLines: { color: grid }, horzLines: { color: grid } },
      crosshair: { vertLine: { color: cross, labelBackgroundColor: light ? '#334155' : '#1e293b' }, horzLine: { color: cross, labelBackgroundColor: light ? '#334155' : '#1e293b' } },
    });
    const up = light ? '#059669' : '#2dd4bf', down = light ? '#e11d48' : '#fb7185';
    a.candles.applyOptions({ upColor: up, downColor: down, wickUpColor: up, wickDownColor: down });
    for (const plugin of [a.ind, a.draw] as ChartPlugin[]) plugin.onThemeChange?.(light ? lightTheme : darkTheme);
    drawEngine.setDefaultStyle({ color: light ? '#4f46e5' : '#a78bfa' });
  }, [light, drawEngine]);

  // Indikátory: zapnout, přenastavit, vypnout.
  useEffect(() => {
    const a = api.current;
    if (!a) return;
    const want = new Map(indicators.filter(i => !i.hidden).map(i => [i.name, i.params]));
    for (const name of a.ind.activeNames()) if (!want.has(name)) a.ind.remove(name);
    for (const [name, params] of want) {
      const cur = a.ind.getActive(name);
      if (!cur || JSON.stringify(cur.params) !== JSON.stringify({ ...cur.params, ...params })) a.ind.add(name, params);
    }
    // Oscilátory dole: hlavní graf drží většinu výšky.
    const panes = a.chart.panes();
    panes.forEach((p, i) => p.setStretchFactor(i === 0 ? 4 : 1));
  }, [indicators]);

  useEffect(() => {
    const el = host.current!;
    const fit = () => api.current?.chart.priceScale('right').applyOptions({ scaleMargins: { top: Math.min(0.4, 0.08 + topInset / Math.max(1, el.clientHeight)), bottom: 0.14 } });
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [topInset]);

  // Data: plné načtení při změně rámce, zpětném kroku nebo skoku; jinak jen poslední svíčka.
  useEffect(() => {
    const full = () => {
      const a = api.current;
      if (!a) return;
      a.bars = replay.barsFor(props.current.tf);
      a.ck = a.bars.map(toCk);
      a.lastIdx = replay.idx;
      const t = (b: Bar) => b.time as UTCTimestamp;
      const lt = props.current.light;
      a.candles.setData(a.bars.map(b => ({ time: t(b), open: b.open, high: b.high, low: b.low, close: b.close })));
      a.vol.setData(props.current.overlays.volume ? a.bars.map(b => ({ time: t(b), value: b.volume, color: volColor(b, lt) })) : []);
      a.ind.onData();
      decorate();
    };
    const tick = () => {
      const a = api.current;
      if (!a) return;
      const f = props.current.tf;
      if (replay.idx < a.lastIdx || replay.idx - a.lastIdx > 60) {
        const jumped = Math.abs(replay.idx - a.lastIdx) > 60;
        full();
        // Po skoku (Go to) graf dojede na nové místo, krok zpět výřezem nehýbe.
        if (jumped) a.chart.timeScale().scrollToRealTime();
        return;
      }
      a.lastIdx = replay.idx;
      const bar = replay.lastBarFor(f);
      const last = a.bars[a.bars.length - 1];
      if (last && bar.time > last.time + f * 60) { full(); return; }
      const isNew = !last || bar.time > last.time;
      if (isNew) { a.bars.push(bar); a.ck.push(toCk(bar)); } else { a.bars[a.bars.length - 1] = bar; a.ck[a.ck.length - 1] = toCk(bar); }
      const t = bar.time as UTCTimestamp;
      a.candles.update({ time: t, open: bar.open, high: bar.high, low: bar.low, close: bar.close });
      if (props.current.overlays.volume) a.vol.update({ time: t, value: bar.volume, color: volColor(bar, props.current.light) });
      a.ind.onBar();
      decorate(isNew);
    };
    let lastSceneLen = -1;
    // Nová pozice nebo příkaz: jednou odsunout svíčky ze štítků. Dál už se s výřezem uživatele nehýbe.
    let gutterFor = '';
    const makeRoom = () => {
      const a = api.current!;
      const p = replay.position;
      const key = `${p?.openTime ?? ''}|${replay.pending.map(o => o.id).join()}`;
      if (key === gutterFor) return;
      gutterFor = key;
      if (!p && !replay.pending.length) return;
      requestAnimationFrame(() => {
        const ts = api.current?.chart.timeScale();
        const range = ts?.getVisibleLogicalRange();
        if (!ts || !range) return;
        const x = ts.logicalToCoordinate((a.bars.length - 1) as never), w = ts.width();
        if (x === null || w <= GUTTER * 3 || x <= w - GUTTER) return;
        const shift = ((x - (w - GUTTER)) / w) * (range.to - range.from);
        ts.setVisibleLogicalRange({ from: range.from + shift, to: range.to + shift });
      });
    };
    const decorate = (rebuild = true) => {
      const a = api.current!;
      const { overlays: ov, light: lt, tf: f } = props.current;
      if (rebuild || lastSceneLen !== a.bars.length || replay.position) {
        a.layer.set(scene(a.bars, replay, ov, lt, f));
        lastSceneLen = a.bars.length;
      }
      if (a.lastTrades !== replay.trades.length || rebuild) {
        a.lastTrades = replay.trades.length;
        const span = f * 60;
        const ms: SeriesMarker<Time>[] = [];
        for (const tr of replay.trades) {
          const long = tr.side === 'long';
          ms.push({ time: (Math.floor(tr.openTime / span) * span) as UTCTimestamp, position: long ? 'belowBar' : 'aboveBar', shape: long ? 'arrowUp' : 'arrowDown', color: long ? (lt ? '#059669' : '#5eead4') : (lt ? '#e11d48' : '#fda4af'), text: `#${tr.id}` });
          ms.push({ time: (Math.floor(tr.closeTime / span) * span) as UTCTimestamp, position: long ? 'aboveBar' : 'belowBar', shape: 'circle', color: tr.pnl >= 0 ? (lt ? '#059669' : '#34d399') : (lt ? '#e11d48' : '#fb7185'), text: fmtR(tr.r).replace(' R', 'R') });
        }
        ms.sort((x, y) => (x.time as number) - (y.time as number));
        a.markers.setMarkers(ms);
      }
      makeRoom();
      for (const l of a.lines) a.candles.removePriceLine(l);
      a.lines = [];
      const p = replay.position;
      if (p) {
        a.lines.push(a.candles.createPriceLine({ price: p.entry, color: lt ? '#475569' : '#cbd5e1', lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: '' }));
        a.lines.push(a.candles.createPriceLine({ price: p.sl, color: '#f43f5e', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '' }));
        if (p.tp !== null) a.lines.push(a.candles.createPriceLine({ price: p.tp, color: '#10b981', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '' }));
      }
      for (const o of replay.pending) a.lines.push(a.candles.createPriceLine({ price: o.price, color: '#60a5fa', lineWidth: 1, lineStyle: LineStyle.LargeDashed, axisLabelVisible: true, title: '' }));
    };
    full();
    return replay.subscribe(tick);
  }, [replay, tf, overlays, light]);

  // Legenda indikátorů (hodnoty pod kurzorem nebo poslední), 8× za sekundu.
  useEffect(() => {
    const t = setInterval(() => {
      const a = api.current;
      if (!a || !a.ck.length) return;
      const rows: LegendRow[] = [];
      const panes = a.chart.panes();
      const tops: number[] = [];
      let y = 0;
      for (const p of panes) { tops.push(y); y += p.getHeight() + 1; }
      const ib = a.ck.slice(-600).map(b => ({ time: b.ts / 1000, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume ?? 0 }));
      let osc = 0;
      for (const it of props.current.indicators) {
        const def = INDICATOR_DEFS.find(d => d.name === it.name);
        if (!def) continue;
        const params = { ...def.defaultInputs, ...it.params };
        const pane = def.category === 'oscillator' && !it.hidden ? ++osc : 0;
        const label = `${def.shortTitle} ${Object.values(params).join(' ')}`.trim();
        if (it.hidden) { rows.push({ name: it.name, label, pane: 0, values: [], hidden: true }); continue; }
        const res = def.calculate(ib, params);
        const at = a.hoverTime ?? ib[ib.length - 1].time;
        const values = def.plotConfig.map(pc => {
          const pts = res.plots[pc.id] ?? [];
          let v = pts.length ? pts[pts.length - 1] : undefined;
          for (let k = pts.length - 1; k >= 0; k--) if (pts[k].time <= at) { v = pts[k]; break; }
          return { color: pc.color ?? '#94a3b8', text: v && Number.isFinite(v.value) ? fmtInd(v.value) : '—' };
        });
        rows.push({ name: it.name, label, pane, values });
      }
      props.current.onLegend(rows, tops);
    }, 125);
    return () => clearInterval(t);
  }, []);

  // Štítky nad čarami (React jen obsah, polohu píše smyčka níže).
  useEffect(() => {
    const build = () => {
      const p = replay.position;
      const out: Chip[] = [];
      if (p) {
        const d = p.side === 'long' ? 1 : -1;
        const perPt = p.qty * POINT_VALUE;
        const slUsd = (p.sl - p.entry) * d * perPt;
        out.push({ key: 'entry', kind: 'entry', price: p.entry, label: <>{p.side === 'long' ? 'Long' : 'Short'} {p.qty}×</> });
        out.push({ key: 'sl', kind: 'sl', price: p.sl, label: <>SL {fmtR(slUsd / p.riskUsd)} <span className="font-medium opacity-60">{fmtUsd(slUsd)}</span></>, onMove: v => replay.moveSL(v) });
        if (p.tp !== null) {
          const tpUsd = (p.tp - p.entry) * d * perPt;
          out.push({ key: 'tp', kind: 'tp', price: p.tp, label: <>TP {fmtR(tpUsd / p.riskUsd)} <span className="font-medium opacity-60">{fmtUsd(tpUsd)}</span></>, onMove: v => replay.moveTP(v) });
        }
      }
      for (const o of replay.pending) out.push({ key: `o${o.id}`, kind: 'pending', price: o.price, label: <>{o.type === 'limit' ? 'Limit' : 'Stop'} {o.side === 'long' ? 'buy' : 'sell'} {o.qty}×</>, onMove: v => replay.movePending(o.id, v), onRemove: () => replay.cancel(o.id) });
      setChips(prev => (JSON.stringify(prev.map(c => [c.key, c.price])) === JSON.stringify(out.map(c => [c.key, c.price])) && prev.length === out.length ? prev.map((c, i) => ({ ...c, label: out[i].label })) : out));
    };
    build();
    return replay.subscribe(build);
  }, [replay]);

  // Smyčka poloh: štítky drží svou cenu při posunu a zoomu grafu.
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const a = api.current;
      if (a) {
        for (const c of chips) {
          const el = chipEls.current.get(c.key);
          if (!el) continue;
          const price = dragging.current?.key === c.key ? dragging.current.price : c.price;
          const y = a.candles.priceToCoordinate(price);
          const next = `translate3d(0, ${(y ?? -100) - 13}px, 0)`;
          if (el.style.transform !== next) { el.style.transform = next; el.querySelector('[data-glass-host]')?.dispatchEvent(new Event('glass-measure')); }
          el.style.opacity = y === null ? '0' : '1';
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [chips]);

  // Tažení štítku: graf se mezitím nehýbe.
  const dragging = useRef<{ key: string; price: number; move: (p: number) => void } | null>(null);
  const startDrag = (c: Chip, e: React.PointerEvent) => {
    const a = api.current;
    if (!a || !c.onMove) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    a.chart.applyOptions({ handleScroll: false, handleScale: false });
    dragging.current = { key: c.key, price: c.price, move: c.onMove };
  };
  const onDragMove = (e: React.PointerEvent) => {
    const a = api.current, d = dragging.current;
    if (!a || !d) return;
    const rect = host.current!.getBoundingClientRect();
    const price = a.candles.coordinateToPrice(e.clientY - rect.top);
    if (price !== null) d.price = Math.round(price * 4) / 4;
  };
  const endDrag = () => {
    const a = api.current, d = dragging.current;
    dragging.current = null;
    a?.chart.applyOptions({ handleScroll: true, handleScale: true });
    if (d) d.move(d.price);
  };

  // Lupa: skleněná čočka jede za kurzorem a zvětšuje svíčky pod sebou.
  const onLensMove = (e: React.PointerEvent) => {
    if (!lens || !lensEl.current) return;
    const r = host.current!.getBoundingClientRect();
    lensEl.current.style.transform = `translate3d(${e.clientX - r.left - 80}px, ${e.clientY - r.top - 80}px, 0)`;
    // Sklo samo nepozná, že ho CSS posunulo: řekne se mu to (návod v glass-layer.tsx).
    lensEl.current.querySelector('[data-glass-host]')?.dispatchEvent(new Event('glass-measure'));
  };

  // Štítek je matný (data), barva jen v obrysu a textu: neprosvítá linka a nepřekřičí svíčky.
  const chipTone: Record<Chip['kind'], string> = light
    ? { sl: 'bg-white text-rose-700 ring-rose-500', tp: 'bg-white text-emerald-700 ring-emerald-500', entry: 'bg-white text-slate-800 ring-slate-500', pending: 'bg-white text-sky-700 ring-sky-500' }
    : { sl: 'bg-[#0b1022] text-rose-300 ring-rose-500', tp: 'bg-[#0b1022] text-emerald-300 ring-emerald-500', entry: 'bg-[#0b1022] text-slate-100 ring-slate-400', pending: 'bg-[#0b1022] text-sky-300 ring-sky-500' };

  return (
    <div className={`replay-chart relative h-full w-full ${pickPrice ? 'cursor-crosshair' : ''}`} onPointerMove={onLensMove}>
      <div ref={host} id="replay-chart-canvas" className="absolute inset-0" />
      <div className="pointer-events-none absolute inset-y-0 right-[78px] z-10 w-0">
        {chips.map(c => (
          <div key={c.key} ref={el => { if (el) chipEls.current.set(c.key, el); else chipEls.current.delete(c.key); }}
            className="pointer-events-auto absolute right-0 top-0 will-change-transform" style={{ transform: 'translate3d(0,-100px,0)' }}>
            <div data-glass-host="" onPointerDown={e => startDrag(c, e)} onPointerMove={onDragMove} onPointerUp={endDrag} onPointerCancel={endDrag}
              className={`replay-chip relative inline-flex h-[26px] select-none items-center gap-2 whitespace-nowrap rounded-[8px] px-2 text-[11px] font-bold tabular-nums ring-1 ${chipTone[c.kind]} ${c.onMove ? 'cursor-ns-resize' : ''}`}>
              <span className="relative z-10">{c.label}</span>
              {c.onRemove && (
                <button type="button" aria-label="Zrušit příkaz" onPointerDown={e => e.stopPropagation()} onClick={c.onRemove}
                  className="relative z-10 -mr-1 grid size-5 place-items-center rounded-full bg-current/15 text-[13px] leading-none hover:bg-current/30">×</button>
              )}
            </div>
          </div>
        ))}
      </div>
      {lens && (
        <div ref={lensEl} className="pointer-events-none absolute left-0 top-0 z-20" style={{ transform: 'translate3d(40%, 30%, 0)' }}>
          <div data-glass-host="" className="relative size-40 rounded-full">
            <GlassLayer live swell={false} pull={false}
              optics={{ bendMode: 'bezel', bendDepth: 0.55, refraction: 1.6, zoom: 1.5, dispersion: 0.5, light: 0.5, shadow: 0.6 }} />
          </div>
        </div>
      )}
      {children}
    </div>
  );
}
