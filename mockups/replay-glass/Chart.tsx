/**
 * Graf replaye: lightweight-charts (stejná knihovna jako appka) + vlastní vrstva (primitive)
 * pro okna session, rozsah Asie, FVG zóny a zónu rizika/zisku otevřené pozice.
 * Nad grafem leží skleněné štítky SL/TP/čekajícího příkazu (tažením se posouvají) a lupa.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, LineStyle, createChart, createSeriesMarkers,
  type IChartApi, type IPrimitivePaneRenderer, type IPrimitivePaneView, type ISeriesApi, type ISeriesMarkersPluginApi,
  type ISeriesPrimitive, type SeriesAttachedParameter, type Time, type UTCTimestamp, type IPriceLine, type SeriesMarker,
} from 'lightweight-charts';
import { GlassLayer } from '../../components/liquid-glass/glass-layer';
import { fmtPrice, fmtR, fmtUsd, minuteOfDay, POINT_VALUE, type Bar } from './data';
import type { Replay } from './engine';

export type Overlays = { volume: boolean; ema: boolean; vwap: boolean; sessions: boolean; asia: boolean; fvg: boolean };
export type Hover = { bar: Bar; prev?: Bar } | null;

type Zone = { from: number; to: number; top: number; bottom: number; bull: boolean };
type Band = { from: number; to: number; color: string; label: string };
type HLine = { from: number; to: number; price: number; color: string; label: string };
type Risk = { from: number; to: number; entry: number; sl: number; tp: number | null };
type Scene = { zones: Zone[]; bands: Band[]; lines: HLine[]; risk: Risk | null; light: boolean };

// ── Vrstva pod svíčkami ─────────────────────────────────────────────────────
class SceneLayer implements ISeriesPrimitive<Time> {
  scene: Scene = { zones: [], bands: [], lines: [], risk: null, light: false };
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
        c.fillText(b.label.toUpperCase(), lx * hr + 8 * hr, (bitmapSize.height / vr - 92) * vr);
      }
      for (const z of zones) {
        const x0 = this.x(z.from - 0.5), x1 = this.x(z.to + 0.5), y0 = this.y(z.top), y1 = this.y(z.bottom);
        if (x0 === null || x1 === null || y0 === null || y1 === null) continue;
        c.fillStyle = z.bull ? (light ? 'rgba(16,185,129,.11)' : 'rgba(45,212,191,.085)') : (light ? 'rgba(244,63,94,.09)' : 'rgba(251,113,133,.08)');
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
        c.fillText(l.label, x0 * hr + 4 * hr, y * vr - 5 * vr);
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

// ── Indikátory ──────────────────────────────────────────────────────────────
const EMA_LEN = 20;
function emaOf(bars: Bar[]) {
  const k = 2 / (EMA_LEN + 1);
  const out: number[] = [];
  bars.forEach((b, i) => out.push(i === 0 ? b.close : b.close * k + out[i - 1] * (1 - k)));
  return out;
}
function vwapOf(bars: Bar[]) {
  const out: number[] = [];
  let pv = 0, v = 0, day = -1;
  for (const b of bars) {
    const d = Math.floor(b.time / 86400);
    if (d !== day) { day = d; pv = 0; v = 0; }
    const tp = (b.high + b.low + b.close) / 3;
    pv += tp * b.volume; v += b.volume;
    out.push(pv / Math.max(1, v));
  }
  return out;
}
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
  return out.slice(-24);
}
function scene(bars: Bar[], replay: Replay, ov: Overlays, light: boolean, tf: number): Scene {
  const bands: Band[] = [];
  const lines: HLine[] = [];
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
  if (ov.asia) {
    const dayStartTime = replay.day.bars[replay.day.dayStart].time;
    let hi = -Infinity, lo = Infinity, first = -1, last = -1;
    bars.forEach((b, i) => {
      const m = minuteOfDay(b.time);
      if (b.time >= dayStartTime && m >= 60 && m < 9 * 60) { hi = Math.max(hi, b.high); lo = Math.min(lo, b.low); if (first < 0) first = i; last = i; }
    });
    if (first >= 0) {
      const to = bars.length - 1 + 8;
      lines.push({ from: first, to, price: hi, color: light ? 'rgba(180,83,9,.85)' : 'rgba(251,191,36,.8)', label: 'Asie high' });
      lines.push({ from: first, to, price: lo, color: light ? 'rgba(180,83,9,.85)' : 'rgba(251,191,36,.8)', label: 'Asie low' });
      void last;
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
  return { zones, bands, lines, risk, light };
}

// ── Komponenta ──────────────────────────────────────────────────────────────
type Chip = { key: string; kind: 'sl' | 'tp' | 'entry' | 'pending'; price: number; label: ReactNode; onMove?: (p: number) => void; onRemove?: () => void };

export function ReplayChart({ replay, tf, overlays, light, lens, pickPrice, onPick, onHover, children }: {
  replay: Replay; tf: number; overlays: Overlays; light: boolean; lens: boolean;
  pickPrice: boolean; onPick: (price: number) => void; onHover: (h: Hover) => void; children?: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{
    chart: IChartApi; candles: ISeriesApi<'Candlestick'>; vol: ISeriesApi<'Histogram'>; ema: ISeriesApi<'Line'>; vwap: ISeriesApi<'Line'>;
    layer: SceneLayer; markers: ISeriesMarkersPluginApi<Time>; lines: IPriceLine[]; bars: Bar[]; lastIdx: number; lastTrades: number;
  } | null>(null);
  const [chips, setChips] = useState<Chip[]>([]);
  const chipEls = useRef(new Map<string, HTMLDivElement>());
  const lensEl = useRef<HTMLDivElement>(null);
  const props = useRef({ overlays, light, tf, onHover, onPick, pickPrice });
  props.current = { overlays, light, tf, onHover, onPick, pickPrice };

  // Vytvoření grafu (a znovu při změně motivu, ať sedí barvy).
  useEffect(() => {
    const el = host.current!;
    const text = light ? '#475569' : '#94a3b8';
    const grid = light ? 'rgba(15,23,42,.06)' : 'rgba(148,163,184,.07)';
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: text, fontFamily: 'Inter, system-ui, sans-serif', fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: grid }, horzLines: { color: grid } },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: light ? 'rgba(15,23,42,.35)' : 'rgba(226,232,240,.35)', labelBackgroundColor: light ? '#334155' : '#1e293b' }, horzLine: { color: light ? 'rgba(15,23,42,.35)' : 'rgba(226,232,240,.35)', labelBackgroundColor: light ? '#334155' : '#1e293b' } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: 0.2 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 14, barSpacing: 9, minBarSpacing: 2 },
      localization: { locale: 'cs-CZ', priceFormatter: (p: number) => fmtPrice(p) },
    });
    const up = light ? '#059669' : '#2dd4bf', down = light ? '#e11d48' : '#fb7185';
    const candles = chart.addSeries(CandlestickSeries, { upColor: up, downColor: down, borderVisible: false, wickUpColor: up, wickDownColor: down, priceFormat: { type: 'price', precision: 2, minMove: 0.25 } });
    const vol = chart.addSeries(HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    const ema = chart.addSeries(LineSeries, { color: light ? '#6366f1' : '#a5b4fc', lineWidth: 2, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
    const vwap = chart.addSeries(LineSeries, { color: light ? '#d97706' : '#fbbf24', lineWidth: 1, lineStyle: LineStyle.Dashed, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
    const layer = new SceneLayer();
    candles.attachPrimitive(layer);
    const markers = createSeriesMarkers(candles, []);
    api.current = { chart, candles, vol, ema, vwap, layer, markers, lines: [], bars: [], lastIdx: -1, lastTrades: -1 };

    chart.subscribeCrosshairMove(param => {
      const a = api.current;
      if (!a) return;
      if (param.time === undefined || !param.point) { props.current.onHover(null); return; }
      const i = a.bars.findIndex(b => b.time === param.time);
      props.current.onHover(i >= 0 ? { bar: a.bars[i], prev: a.bars[i - 1] } : null);
    });
    chart.subscribeClick(param => {
      const a = api.current;
      if (!a || !param.point || !props.current.pickPrice) return;
      const price = a.candles.coordinateToPrice(param.point.y);
      if (price !== null) props.current.onPick(price);
    });
    return () => { api.current = null; chart.remove(); };
  }, [light]);

  // Data: plné načtení při změně rámce, zpětném kroku nebo skoku; jinak jen poslední svíčka.
  useEffect(() => {
    const full = () => {
      const a = api.current;
      if (!a) return;
      const { tf: f } = props.current;
      a.bars = replay.barsFor(f);
      a.lastIdx = replay.idx;
      paintAll();
    };
    const paintAll = () => {
      const a = api.current!;
      const { overlays: ov, light: lt } = props.current;
      const t = (b: Bar) => b.time as UTCTimestamp;
      a.candles.setData(a.bars.map(b => ({ time: t(b), open: b.open, high: b.high, low: b.low, close: b.close })));
      a.vol.setData(ov.volume ? a.bars.map(b => ({ time: t(b), value: b.volume, color: b.close >= b.open ? (lt ? 'rgba(5,150,105,.25)' : 'rgba(45,212,191,.22)') : (lt ? 'rgba(225,29,72,.22)' : 'rgba(251,113,133,.2)') })) : []);
      const e = emaOf(a.bars), v = vwapOf(a.bars);
      a.ema.setData(ov.ema ? a.bars.map((b, i) => ({ time: t(b), value: e[i] })) : []);
      a.vwap.setData(ov.vwap ? a.bars.map((b, i) => ({ time: t(b), value: v[i] })) : []);
      decorate();
    };
    const tick = () => {
      const a = api.current;
      if (!a) return;
      const { tf: f, overlays: ov, light: lt } = props.current;
      if (replay.idx < a.lastIdx || replay.idx - a.lastIdx > 60) { full(); return; }
      a.lastIdx = replay.idx;
      const bar = replay.lastBarFor(f);
      const last = a.bars[a.bars.length - 1];
      // Mezera (skok o víc svíček): celé znovu, jinak by v grafu chyběly svíčky.
      if (last && bar.time > last.time + f * 60) { full(); return; }
      const isNew = !last || bar.time > last.time;
      if (isNew) a.bars.push(bar); else a.bars[a.bars.length - 1] = bar;
      const t = bar.time as UTCTimestamp;
      a.candles.update({ time: t, open: bar.open, high: bar.high, low: bar.low, close: bar.close });
      if (ov.volume) a.vol.update({ time: t, value: bar.volume, color: bar.close >= bar.open ? (lt ? 'rgba(5,150,105,.25)' : 'rgba(45,212,191,.22)') : (lt ? 'rgba(225,29,72,.22)' : 'rgba(251,113,133,.2)') });
      const n = a.bars.length;
      if (ov.ema) {
        const tail = emaOf(a.bars.slice(Math.max(0, n - 120)));
        a.ema.update({ time: t, value: tail[tail.length - 1] });
      }
      if (ov.vwap) {
        const day = Math.floor(bar.time / 86400);
        let s = n - 1; while (s > 0 && Math.floor(a.bars[s - 1].time / 86400) === day) s--;
        const w = vwapOf(a.bars.slice(s));
        a.vwap.update({ time: t, value: w[w.length - 1] });
      }
      decorate(isNew);
    };
    let lastSceneLen = -1;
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
      // Cenové čáry otevřené pozice a čekajících příkazů.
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
    const off = replay.subscribe(tick);
    return off;
  }, [replay, tf, overlays, light]);

  // Štítky nad čarami (React jen obsah, polohu píše smyčka níže).
  useEffect(() => {
    const build = () => {
      const p = replay.position;
      const out: Chip[] = [];
      if (p) {
        const d = p.side === 'long' ? 1 : -1;
        const perPt = p.qty * POINT_VALUE;
        const slUsd = (p.sl - p.entry) * d * perPt;
        out.push({ key: 'entry', kind: 'entry', price: p.entry, label: <>{p.side === 'long' ? 'Long' : 'Short'} {p.qty}× · {fmtPrice(p.entry)}</> });
        out.push({ key: 'sl', kind: 'sl', price: p.sl, label: <>SL · {fmtUsd(slUsd)} · {fmtR(slUsd / p.riskUsd)}</>, onMove: v => replay.moveSL(v) });
        if (p.tp !== null) {
          const tpUsd = (p.tp - p.entry) * d * perPt;
          out.push({ key: 'tp', kind: 'tp', price: p.tp, label: <>TP · {fmtUsd(tpUsd)} · {fmtR(tpUsd / p.riskUsd)}</>, onMove: v => replay.moveTP(v) });
        }
      }
      for (const o of replay.pending) out.push({ key: `o${o.id}`, kind: 'pending', price: o.price, label: <>{o.type === 'limit' ? 'Limit' : 'Stop'} {o.side === 'long' ? 'buy' : 'sell'} {o.qty}× · {fmtPrice(o.price)}</>, onMove: v => replay.movePending(o.id, v), onRemove: () => replay.cancel(o.id) });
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
          const next = `translate3d(0, ${(y ?? -100) - 14}px, 0)`;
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

  const chipTone: Record<Chip['kind'], string> = {
    sl: 'bg-rose-500 text-white',
    tp: 'bg-emerald-500 text-white',
    entry: light ? 'bg-slate-700 text-white' : 'bg-slate-200 text-slate-900',
    pending: 'bg-sky-500 text-white',
  };

  return (
    <div className={`replay-chart relative h-full w-full ${pickPrice ? 'cursor-crosshair' : ''}`} onPointerMove={onLensMove}>
      <div ref={host} id="replay-chart-canvas" className="absolute inset-0" />
      <div className="pointer-events-none absolute inset-y-0 right-[78px] w-0">
        {chips.map(c => (
          <div key={c.key} ref={el => { if (el) chipEls.current.set(c.key, el); else chipEls.current.delete(c.key); }}
            className="pointer-events-auto absolute right-0 top-0 will-change-transform" style={{ transform: 'translate3d(0,-100px,0)' }}>
            <div data-glass-host="" onPointerDown={e => startDrag(c, e)} onPointerMove={onDragMove} onPointerUp={endDrag} onPointerCancel={endDrag}
              className={`replay-chip relative inline-flex h-7 select-none items-center gap-2 whitespace-nowrap rounded-full px-3 text-[11px] font-bold tabular-nums shadow-lg ${chipTone[c.kind]} ${c.onMove ? 'cursor-ns-resize' : ''}`}>
              <GlassLayer material="tinted" swell={!!c.onMove} pull={false} />
              <span className="relative z-10">{c.label}</span>
              {c.onRemove && (
                <button type="button" aria-label="Zrušit příkaz" onPointerDown={e => e.stopPropagation()} onClick={c.onRemove}
                  className="relative z-10 -mr-1 grid size-5 place-items-center rounded-full bg-white/25 text-[13px] leading-none hover:bg-white/40">×</button>
              )}
            </div>
          </div>
        ))}
      </div>
      {lens && (
        <div ref={lensEl} className="pointer-events-none absolute left-0 top-0 z-20" style={{ transform: 'translate3d(calc(50cqw - 80px), 30%, 0)' }}>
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
