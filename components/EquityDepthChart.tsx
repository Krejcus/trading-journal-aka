import { useEffect, useRef } from 'react';
import type { EquityPoint } from '../types';
import { pointAt, slopes, swings, valueAt } from '../lib/equityDepth';
import type { EquityLook } from '../services/widgets3dLook';
import { LOOKS, MOTION_MS } from './equityLooks';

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
const LEFT = 48, RIGHT = 16;
/** Vytvarování: každé místo křivky dojede za BEND_MS, pravý konec začne o SWEEP_MS později. */
const BEND_MS = 850, SWEEP_MS = 550, SHAPE_MS = BEND_MS + SWEEP_MS;
/** Obrat menší než tenhle podíl rozsahu grafu barvu nemění, jinak by dlouhé období blikalo po obchodech. */
const TURN = 0.04;

interface Shape { x: number[]; y: number[]; /** 0 = roste, 1 = klesá, vždy pro úsek končící v bodě */ fall: number[] }

/** Dojezd s nepatrným překmitem. */
const settle = (t: number) => 1 + 1.7 * Math.pow(t - 1, 3) + 0.7 * Math.pow(t - 1, 2);

/**
 * Equity křivka, pohled zepředu; prochází každým obchodem, zelená, když roste, červená, když klesá.
 * Vytvaruje se z rovné čáry a při změně dat se přelije z předchozího tvaru. Podobu kreslí `equityLooks.ts`.
 * Obyčejné 2D plátno bez WebGL; kreslí se jen při pohybu, v klidu nic.
 */
export default function EquityDepthChart(props: EquityDepthChartProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const state = useRef({ w: 0, h: 0, raf: 0, start: 0, hover: null as number | null, press: null as { x: number; y: number } | null, revealed: false, shown: null as Shape | null, from: null as Shape | null, mouse: { x: 0, y: 0 }, aim: { x: 0, y: 0 } });
  const engine = useRef<{ wake: () => void; reveal: (fresh?: boolean) => void } | null>(null);

  useEffect(() => {
    const host = hostRef.current!, canvas = canvasRef.current!, s = state.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const soft = document.createElement('canvas'), softCtx = soft.getContext('2d');
    if (!softCtx) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const draw = (now: number): boolean => {
      const { data, baseline, ticks, formatTick, dark, look, showDisciplined, showFloor, ready } = latest.current;
      const { w, h } = s, C = dark ? COLORS.dark : COLORS.light, dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (w < 60 || h < 40 || ticks.length < 2) return false;
      const time = still ? Infinity : ready ? Math.max(0, now - s.start) : 0, progress = Math.min(1, time / SHAPE_MS);
      const n = data.length;
      // Popisky osy nemusí obejmout celá data, křivka se ale nesmí uříznout.
      let lo = ticks[0], hi = ticks[ticks.length - 1];
      for (const point of data) for (const v of [point.equity, showDisciplined ? point.validEquity : undefined, showFloor ? point.propDrawdownFloor : undefined]) if (v !== undefined && Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
      const BOTTOM = Math.min(LOOKS[look].bottom, h * 0.27), top = 24, left = LEFT, width = w - LEFT - RIGHT, height = h - top - BOTTOM, floor = h - BOTTOM, step = width / Math.max(1, n - 1);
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

      const zero = Y(baseline), xs = data.map((_, i) => X(i)), { from } = s;
      const falls = swings(data.map(point => point.equity), (hi - lo) * TURN);
      const arrived = xs.map(x => Math.min(1, Math.max(0, (time - ((x - left) / width) * SWEEP_MS) / BEND_MS)));
      const ys = data.map((point, i) => {
        const to = Y(point.equity), t = arrived[i]; if (t >= 1) return to;
        const was = from ? valueAt(from.x, from.y, xs[i]) : zero;
        return was + (to - was) * settle(t);
      });
      const fall = falls.map((to, i) => { if (!from || arrived[i] >= 1) return to; const was = valueAt(from.x, from.fall, xs[i]); return was + (to - was) * arrived[i]; });
      s.shown = { x: xs, y: ys, fall };

      const slope = slopes(xs, ys), last = n - 1;
      const yAt = (x: number) => {
        const at = Math.max(0, Math.min(last, (x - left) / step)), i = Math.min(last - 1, Math.floor(at)), t = at - i, u = 1 - t;
        return u * u * (1 + 2 * t) * ys[i] + t * t * (3 - 2 * t) * ys[i + 1] + t * u * step * (u * slope[i] - t * slope[i + 1]);
      };
      const fallAt = (x: number) => fall[Math.max(1, Math.min(last, Math.ceil((x - left) / step)))];
      LOOKS[look].draw({ ctx, soft: softCtx, w, h, left, width, top, floor, zero, xs, ys, fall, dark, up: C.up, down: C.down, card: C.card, time, first: !from, mouse: s.mouse, yAt, fallAt });

      // schodové čáry přes graf: disciplinovaná křivka a drawdown limit
      const stairs = (value: (point: EquityDepthPoint) => number | undefined, color: string, line: number, dash: number[]) => {
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip(); ctx.globalAlpha = progress;
        ctx.strokeStyle = color; ctx.lineWidth = line; ctx.setLineDash(dash); ctx.beginPath(); let last: number | null = null;
        data.forEach((point, i) => { const v = value(point); if (v === undefined || !Number.isFinite(v)) return; const y = Y(v); if (last === null) ctx.moveTo(X(i), y); else { ctx.lineTo(X(i), last); ctx.lineTo(X(i), y); } last = y; });
        ctx.stroke(); ctx.restore();
      };
      if (showDisciplined) stairs(point => point.validEquity, '#fbbf24', 2.2, [6, 4]);
      if (showFloor) stairs(point => point.propDrawdownFloor, 'rgba(244,63,94,.7)', 1, [4, 4]);

      const at = s.hover;
      if (at !== null && data[at]) {
        const x = xs[at], y = ys[at];
        ctx.strokeStyle = C.ink; ctx.globalAlpha = 0.22; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, floor); ctx.stroke();
        ctx.globalAlpha = 1; ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
      }
      return ready && time < MOTION_MS;
    };

    const loop = (now: number) => {
      s.raf = 0;
      let busy = false;
      for (const axis of ['x', 'y'] as const) { const gap = s.aim[axis] - s.mouse[axis]; if (Math.abs(gap) > 0.004) { s.mouse[axis] += gap * 0.14; busy = true; } else s.mouse[axis] = s.aim[axis]; }
      if (draw(now) || busy) wake();
    };
    const wake = () => { if (!s.raf) s.raf = requestAnimationFrame(loop); };
    engine.current = { wake, reveal: fresh => { if (fresh) s.revealed = false; if (latest.current.ready && s.start) s.from = s.revealed ? s.shown : null; s.revealed ||= latest.current.ready; s.start = performance.now(); wake(); } };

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
  useEffect(() => { engine.current?.wake(); }, [data, dark, ticks, showDisciplined, showFloor]);

  const shownLook = useRef(look);
  useEffect(() => { if (shownLook.current !== look) { shownLook.current = look; engine.current?.reveal(true); } }, [look]);

  const locate = (event: React.PointerEvent) => {
    const box = hostRef.current!.getBoundingClientRect(), s = state.current, scale = box.width / (s.w || 1) || 1;
    return pointAt((event.clientX - box.left) / scale, LEFT, s.w - LEFT - RIGHT, data.length);
  };
  const show = (next: number | null, event?: React.PointerEvent) => { state.current.hover = next; props.onHover(next === null ? null : data[next], event); engine.current?.wake(); };
  const follow = (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse' || look !== 'float') return;
    const box = hostRef.current!.getBoundingClientRect(); state.current.aim = { x: ((event.clientX - box.left) / box.width) * 2 - 1, y: ((event.clientY - box.top) / box.height) * 2 - 1 };
  };
  const leave = () => { state.current.press = null; state.current.aim = { x: 0, y: 0 }; show(null); };

  return (
    <div
      ref={hostRef}
      className="relative w-full h-full cursor-pointer select-none"
      style={{ touchAction: 'pan-y' }}
      onPointerMove={event => { follow(event); show(locate(event), event); }}
      onPointerLeave={leave}
      onPointerCancel={leave}
      onPointerDown={event => { show(locate(event), event); state.current.press = { x: event.clientX, y: event.clientY }; }}
      onPointerUp={event => {
        const { press, hover } = state.current; state.current.press = null;
        if (press && hover !== null && event.button === 0 && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 9) { const point = data[hover]; leave(); if (point) props.onSelect(point); }
      }}
    >
      <canvas ref={canvasRef} role="img" aria-label={`Equity křivka, ${Math.max(0, data.length - 1)} bodů`} className="absolute inset-0 w-full h-full" />
    </div>
  );
}
