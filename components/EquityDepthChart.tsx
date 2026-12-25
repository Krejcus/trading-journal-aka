import { useEffect, useRef, useState } from 'react';
import type { EquityPoint } from '../types';
import { pointAt, splitAtBaseline } from '../lib/equityDepth';
import { readView, saveView, type EquityLook } from '../services/widgets3dLook';
import ViewReset from './ViewReset';

export type EquityDepthPoint = Pick<EquityPoint, 'equity' | 'date'> & Partial<EquityPoint> & { name: string | number; initial: number };

interface EquityDepthChartProps {
  data: EquityDepthPoint[];
  baseline: number;
  ticks: number[];
  formatTick: (value: number) => string;
  dark: boolean;
  look: EquityLook;
  showDisciplined: boolean;
  showFloor: boolean;
  /** Nájezd začne, až je dashboard usazený. */
  ready: boolean;
  onHover: (point: EquityDepthPoint | null, event?: React.PointerEvent) => void;
  onSelect: (point: EquityDepthPoint) => void;
}

const COLORS = {
  dark: { up: [16, 185, 129], down: [244, 63, 94], label: '#94a3b8', line: '148,163,184', ink: '#ffffff', card: [10, 15, 29] },
  light: { up: [15, 166, 116], down: [232, 57, 90], label: '#64748b', line: '100,116,139', ink: '#0f172a', card: [255, 255, 255] },
} as const;
const LEFT = 48, RIGHT = 16, BOTTOM = 10, REVEAL_MS = 1100, SHRINK = 0.05;
/** `side` = odkud se na stuhu díváš, `lean` = jak moc je nakloněná k tobě. */
const HOME = { side: 0, lean: 1 };
const DEPTH: Record<EquityLook, number> = { block: 0.05, tube: 0, layers: 0.15 };

const mix = (color: readonly number[], to: readonly number[], amount: number) => color.map((c, i) => Math.round(c + (to[i] - c) * amount));
const rgba = (color: readonly number[], alpha = 1) => `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
/** Světlo shora zleva: kladné posouvá barvu k bílé, záporné k černé. */
const lit = (color: readonly number[], light: number) => rgba(light >= 0 ? mix(color, [255, 255, 255], light) : mix(color, [0, 0, 0], -light));

/**
 * Equity křivka s hloubkou, pohled zepředu: osa a hodnoty sedí na přední hraně stuhy, její plocha se naklání k divákovi.
 * Obyčejné 2D plátno bez WebGL; kreslí se při změně dat, nájezdu a pohybu myší, v klidu nic.
 */
export default function EquityDepthChart(props: EquityDepthChartProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const [start] = useState(() => readView('equity', HOME));
  const [turned, setTurned] = useState(() => start.side !== HOME.side || start.lean !== HOME.lean);
  const state = useRef({ w: 0, h: 0, left: LEFT, width: 0, raf: 0, start: 0, view: { ...start }, to: { ...start }, hover: null as number | null, press: null as { x: number; y: number; side: number; lean: number; moved: boolean } | null });
  const engine = useRef<{ wake: () => void; reveal: () => void } | null>(null);

  useEffect(() => {
    const host = hostRef.current!, canvas = canvasRef.current!, s = state.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const draw = (now: number): boolean => {
      const { data, baseline, ticks, formatTick, dark, look, showDisciplined, showFloor, ready } = latest.current;
      const { w, h } = s, C = dark ? COLORS.dark : COLORS.light, dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (w < 60 || h < 40 || ticks.length < 2) return false;
      const progress = still ? 1 : !ready ? 0 : Math.min(1, (now - s.start) / REVEAL_MS), eased = 1 - Math.pow(1 - progress, 3);
      const n = data.length;
      // Popisky osy nemusí obejmout celá data, křivka se ale nesmí uříznout.
      let lo = ticks[0], hi = ticks[ticks.length - 1];
      for (const point of data) for (const v of [point.equity, showDisciplined ? point.validEquity : undefined, showFloor ? point.propDrawdownFloor : undefined]) if (v !== undefined && Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
      const { side, lean } = look === 'tube' ? HOME : s.view, depth = Math.min(h * 0.36, Math.max(12, Math.min(72, h * DEPTH[look])) * lean), top = depth + 8, pull = SHRINK * lean;
      // Při pohledu ze strany stuha přečnívá, graf jí uvolní místo.
      const span = w - LEFT - RIGHT, overLeft = Math.max(0, -(0.5 + 0.4 * side) * span * pull), overRight = Math.max(0, (0.4 * side - 0.5) * span * pull - 8);
      const left = LEFT + overLeft, width = span - overLeft - overRight, height = h - top - BOTTOM, floor = h - BOTTOM, step = width / Math.max(1, n - 1);
      s.left = left; s.width = width;
      const X = (i: number) => left + i * step, Y = (v: number) => top + ((hi - v) / (hi - lo)) * height;

      // osa
      ctx.font = '500 11px Inter, system-ui, sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.lineWidth = 1;
      const every = Math.ceil(ticks.length / Math.max(2, Math.floor(height / 30)));
      const anchor = Math.max(0, ticks.indexOf(baseline));
      ticks.forEach((tick, i) => {
        if (Math.abs(i - anchor) % every !== 0) return;
        const y = Math.round(Y(tick)) + 0.5, base = tick === baseline;
        ctx.fillStyle = C.label; ctx.fillText(formatTick(tick), LEFT - 9, y);
        ctx.strokeStyle = `rgba(${C.line},${base ? 0.45 : 0.13})`; ctx.setLineDash(base ? [4, 4] : []);
        ctx.beginPath(); ctx.moveTo(LEFT, y); ctx.lineTo(w - RIGHT, y); ctx.stroke();
      });
      ctx.setLineDash([]);
      if (n < 2) return false;

      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, eased === 1 ? w : left + width * eased, h); ctx.clip();
      const zero = Y(baseline), { x: px, y: py } = splitAtBaseline(data.map((_, i) => X(i)), data.map(point => Y(point.equity)), zero), m = px.length;
      const tone = (i: number) => (py[i] + py[i + 1] > zero * 2 ? C.down : C.up);
      // Zadní hrana se sbíhá k úběžníku nad grafem; tažení ho posouvá do stran.
      const eyeX = left + width * (0.5 + 0.4 * side), bx = px.map(x => x + (eyeX - x) * pull), by = py.map(y => y - depth);
      // Světlo podle okolního sklonu, aby se při stovkách obchodů nerozpadlo na proužky. Tvar zůstává po obchodech.
      const reach = Math.ceil(n / 45), light = (i: number) => { const a = Math.max(0, i - reach), b = Math.min(m - 1, i + 1 + reach); return Math.sin(Math.atan2(py[b] - py[a], px[b] - px[a])); };
      const strip = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, fill: string) => {
        ctx.fillStyle = fill; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = fill; ctx.lineWidth = 0.7; ctx.stroke();
      };
      /** Od krajů k úběžníku: bližší část překrývá vzdálenější. */
      const eachStrip = (paint: (i: number) => void) => { let from = 0, to = m - 2; while (from <= to) { if (eyeX - px[from] > px[to + 1] - eyeX) paint(from++); else paint(to--); } };
      /** Souvislé čáry jedné barvy; `dy` je posune nahoru. */
      const trace = (color: (tone: readonly number[]) => string, line: number, dy = 0, xs = px, ys = py) => {
        ctx.lineWidth = line; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        for (let i = 0; i < m - 1;) {
          const current = tone(i); ctx.strokeStyle = color(current); ctx.beginPath(); ctx.moveTo(xs[i], ys[i] - dy);
          while (i < m - 1 && tone(i) === current) { i++; ctx.lineTo(xs[i], ys[i] - dy); }
          ctx.stroke();
        }
      };
      /** Plocha mezi křivkou a výchozí hodnotou: nad ní zelená, pod ní červená. */
      const body = (edge: number, base: number) => {
        const shape = new Path2D(); shape.moveTo(px[0], zero); for (let i = 0; i < m; i++) shape.lineTo(px[i], py[i]); shape.lineTo(px[m - 1], zero); shape.closePath();
        for (const [color, from, y0, y1] of [[C.up, Math.min(...py), 0, zero], [C.down, Math.max(...py), zero, h]] as const) {
          if (Math.abs(from - zero) < 0.5) continue;
          const fill = ctx.createLinearGradient(0, from, 0, zero); fill.addColorStop(0, rgba(color, edge)); fill.addColorStop(1, rgba(color, base));
          ctx.save(); ctx.clip(shape); ctx.fillStyle = fill; ctx.fillRect(px[0] - 1, y0, px[m - 1] - px[0] + 2, y1 - y0); ctx.restore();
        }
      };
      const endX = px[m - 1], endY = py[m - 1], endTone = tone(m - 2);
      const bead = (radius: number) => {
        const ball = ctx.createRadialGradient(endX - radius * 0.35, endY - radius * 0.4, radius * 0.1, endX, endY, radius);
        ball.addColorStop(0, lit(endTone, 0.75)); ball.addColorStop(0.5, lit(endTone, 0.1)); ball.addColorStop(1, lit(endTone, -0.3));
        ctx.fillStyle = ball; ctx.beginPath(); ctx.arc(endX, endY, radius, 0, Math.PI * 2); ctx.fill();
      };

      if (look === 'block') {
        // Plný blok jako dny v kalendáři: zisk stojí na výchozí hodnotě, ztráta pod ní visí.
        const slope = (i: number) => (dark ? 0.42 : 0.3) + light(i) * 0.16;
        eachStrip(i => { if (tone(i) === C.up) strip(px[i], py[i], px[i + 1], py[i + 1], bx[i + 1], by[i + 1], bx[i], by[i], lit(C.up, slope(i))); });
        ctx.fillStyle = rgba(C.card, 1); ctx.beginPath(); ctx.moveTo(px[0], zero); for (let i = 0; i < m; i++) ctx.lineTo(px[i], py[i]); ctx.lineTo(endX, zero); ctx.closePath(); ctx.fill();
        body(dark ? 0.92 : 0.9, dark ? 0.3 : 0.35);
        trace(color => lit(color, dark ? 0.6 : 0.5), 1.2);
      } else if (look === 'tube') {
        // Leštěná trubka: vrstvené tahy od stínu po odlesk, žádná plocha za ní.
        const line = Math.max(4.4, Math.min(10, step * 0.5 + 2.6));
        body(dark ? 0.24 : 0.2, 0);
        trace(color => lit(color, -0.45), line); trace(color => lit(color, -0.12), line * 0.8, line * 0.07); trace(color => lit(color, 0.22), line * 0.46, line * 0.16); trace(color => lit(color, 0.72), line * 0.16, line * 0.24);
        bead(line * 0.95);
      } else {
        // Vrstvy: stejná křivka v několika linkách za sebou, čím dál tím slabší.
        body(dark ? 0.16 : 0.14, 0);
        for (let k = 7; k >= 1; k--) { const t = k / 7; trace(color => rgba(mix(color, C.card, t * 0.35), (1 - t * 0.86) * 0.75), 1.2, 0, px.map((x, i) => x + (bx[i] - x) * t), py.map(y => y - depth * t)); }
        trace(color => lit(color, dark ? 0.35 : -0.05), 2.6); bead(5);
      }
      ctx.restore();

      // schodové čáry přes graf: disciplinovaná křivka a drawdown limit
      const stairs = (value: (point: EquityDepthPoint) => number | undefined, color: string, line: number, dash: number[]) => {
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, left + width * eased + RIGHT, h); ctx.clip();
        ctx.strokeStyle = color; ctx.lineWidth = line; ctx.setLineDash(dash); ctx.beginPath(); let last: number | null = null;
        data.forEach((point, i) => { const v = value(point); if (v === undefined || !Number.isFinite(v)) return; const y = Y(v); if (last === null) ctx.moveTo(X(i), y); else { ctx.lineTo(X(i), last); ctx.lineTo(X(i), y); } last = y; });
        ctx.stroke(); ctx.restore();
      };
      if (showDisciplined) stairs(point => point.validEquity, '#fbbf24', 2.2, [6, 4]);
      if (showFloor) stairs(point => point.propDrawdownFloor, 'rgba(244,63,94,.7)', 1, [4, 4]);

      const at = s.hover;
      if (at !== null && data[at]) {
        const x = X(at), y = Y(data[at].equity);
        ctx.strokeStyle = C.ink; ctx.globalAlpha = 0.4; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, floor); ctx.stroke();
        ctx.globalAlpha = 1; ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.fill();
      }
      return ready && progress < 1;
    };

    const loop = (now: number) => {
      s.raf = 0;
      let busy = draw(now);
      for (const axis of ['side', 'lean'] as const) {
        const gap = s.to[axis] - s.view[axis]; if (Math.abs(gap) > 0.004) { s.view[axis] += gap * 0.24; busy = true; } else s.view[axis] = s.to[axis];
      }
      if (busy) wake();
    };
    const wake = () => { if (!s.raf) s.raf = requestAnimationFrame(loop); };
    engine.current = { wake, reveal: () => { s.start = performance.now(); wake(); } };

    const resize = () => {
      s.w = host.clientWidth; s.h = host.clientHeight; const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(s.w * dpr); canvas.height = Math.round(s.h * dpr); draw(performance.now()); wake();
    };
    s.start = performance.now(); resize();
    const observer = new ResizeObserver(resize); observer.observe(host);
    return () => { cancelAnimationFrame(s.raf); s.raf = 0; observer.disconnect(); engine.current = null; };
  }, []);

  const { data, dark, look, ready, baseline, ticks, showDisciplined, showFloor } = props;
  const signature = `${data.length}|${data[1]?.date ?? ''}|${data[data.length - 1]?.date ?? ''}|${baseline}`;
  useEffect(() => { state.current.hover = null; latest.current.onHover(null); engine.current?.reveal(); }, [signature, ready]);
  useEffect(() => { engine.current?.wake(); }, [data, dark, look, ticks, showDisciplined, showFloor]);

  const locate = (event: React.PointerEvent) => {
    const box = hostRef.current!.getBoundingClientRect(), s = state.current, scale = box.width / (s.w || 1) || 1;
    return pointAt((event.clientX - box.left) / scale, s.left, s.width, data.length);
  };
  const aim = (next: typeof HOME) => {
    state.current.to = next; saveView('equity', next); setTurned(Math.abs(next.side - HOME.side) > 0.01 || Math.abs(next.lean - HOME.lean) > 0.01); engine.current?.wake();
  };
  const show = (next: number | null, event?: React.PointerEvent) => { state.current.hover = next; props.onHover(next === null ? null : data[next], event); engine.current?.wake(); };
  const move = (event: React.PointerEvent) => {
    const { press } = state.current;
    // Myší se stuha natáčí tažením, na dotyku tažení dál projíždí obchody.
    if (press && event.pointerType === 'mouse' && look !== 'tube') {
      const dx = event.clientX - press.x, dy = event.clientY - press.y;
      if (!press.moved && Math.hypot(dx, dy) < 6) return;
      if (!press.moved) { press.moved = true; event.currentTarget.setPointerCapture(event.pointerId); show(null); }
      aim({ side: Math.max(-5, Math.min(5, press.side + dx * 0.018)), lean: Math.max(0.3, Math.min(2.4, press.lean + dy * 0.008)) });
      return;
    }
    show(locate(event), event);
  };
  const leave = () => { state.current.press = null; show(null); };

  return (
    <div
      ref={hostRef}
      className="relative w-full h-full cursor-pointer select-none"
      style={{ touchAction: 'pan-y' }}
      onPointerMove={move}
      onPointerLeave={() => { if (!state.current.press?.moved) leave(); }}
      onPointerCancel={leave}
      onPointerDown={event => { const { side, lean } = state.current.to; show(locate(event), event); state.current.press = { x: event.clientX, y: event.clientY, side, lean, moved: false }; }}
      onPointerUp={event => {
        const { press, hover } = state.current; state.current.press = null;
        if (press && !press.moved && hover !== null && event.button === 0 && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 9) { const point = data[hover]; leave(); if (point) props.onSelect(point); }
      }}
    >
      {turned && look !== 'tube' && <ViewReset className="right-0 -top-10" onReset={() => aim(HOME)} />}
      <canvas ref={canvasRef} role="img" aria-label={`Equity křivka, ${Math.max(0, data.length - 1)} bodů`} className="absolute inset-0 w-full h-full" />
    </div>
  );
}
