import { useEffect, useRef } from 'react';
import type { EquityPoint } from '../types';
import { equityDepthView, pointAt, splitAtBaseline, stepTone } from '../lib/equityDepth';

export type EquityDepthPoint = Pick<EquityPoint, 'equity' | 'date'> & Partial<EquityPoint> & { name: string | number; initial: number };

interface EquityDepthChartProps {
  data: EquityDepthPoint[];
  baseline: number;
  ticks: number[];
  formatTick: (value: number) => string;
  dark: boolean;
  showDisciplined: boolean;
  showFloor: boolean;
  /** Nájezd začne, až je dashboard usazený. */
  ready: boolean;
  onHover: (point: EquityDepthPoint | null, event?: React.PointerEvent) => void;
  onSelect: (point: EquityDepthPoint) => void;
}

const COLORS = {
  dark: { up: [16, 185, 129], down: [244, 63, 94], flat: [100, 116, 139], label: '#94a3b8', line: '148,163,184', ink: '#ffffff', card: [10, 15, 29] },
  light: { up: [15, 166, 116], down: [232, 57, 90], flat: [148, 163, 184], label: '#64748b', line: '100,116,139', ink: '#0f172a', card: [255, 255, 255] },
} as const;
const LEFT = 48, RIGHT = 16, TOP = 26, BOTTOM = 10, REVEAL_MS = 1100;

const mix = (color: readonly number[], to: readonly number[], amount: number) => color.map((c, i) => Math.round(c + (to[i] - c) * amount));
const rgba = (color: readonly number[], alpha = 1) => `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
/** Světlo shora zleva: kladné posouvá barvu k bílé, záporné k černé. */
const lit = (color: readonly number[], light: number) => rgba(light >= 0 ? mix(color, [255, 255, 255], light) : mix(color, [0, 0, 0], -light));

/**
 * Equity křivka s hloubkou, pohled zepředu: osa a hodnoty sedí na přední hraně, dozadu vede jen horní plocha.
 * Obyčejné 2D plátno bez WebGL; kreslí se při změně dat, nájezdu a pohybu myší, v klidu nic.
 */
export default function EquityDepthChart(props: EquityDepthChartProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const state = useRef({ w: 0, h: 0, raf: 0, start: 0, tilt: 0, tiltTo: 0, hover: null as number | null, press: null as { x: number; y: number } | null });
  const engine = useRef<{ wake: () => void; reveal: () => void } | null>(null);

  useEffect(() => {
    const host = hostRef.current!, canvas = canvasRef.current!, s = state.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const draw = (now: number): boolean => {
      const { data, baseline, ticks, formatTick, dark, showDisciplined, showFloor, ready } = latest.current;
      const { w, h } = s, C = dark ? COLORS.dark : COLORS.light, dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (w < 60 || h < 40 || ticks.length < 2) return false;
      const progress = still ? 1 : !ready ? 0 : Math.min(1, (now - s.start) / REVEAL_MS), eased = 1 - Math.pow(1 - progress, 3);
      const lo = ticks[0], hi = ticks[ticks.length - 1], n = data.length, view = equityDepthView(n);
      const width = w - LEFT - RIGHT, height = h - TOP - BOTTOM, floor = h - BOTTOM, step = width / Math.max(1, n - 1);
      const X = (i: number) => LEFT + i * step, Y = (v: number) => TOP + ((hi - v) / (hi - lo)) * height;
      const depth = Math.max(8, Math.min(18, height * (view === 'relief' ? 0.034 : 0.045))), dx = s.tilt * depth * 0.55;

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

      const quad = (x0: number, y0: number, x1: number, y1: number, fill: string) => {
        ctx.fillStyle = fill; ctx.strokeStyle = fill; ctx.lineWidth = 0.7;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.lineTo(x1 + dx, y1 - depth); ctx.lineTo(x0 + dx, y0 - depth); ctx.closePath(); ctx.fill(); ctx.stroke();
      };

      if (view === 'relief') {
        const tile = Math.min(step * 0.86, 64);
        for (let i = 1; i < n; i++) {
          const e = Math.min(1, Math.max(0, (progress - ((i - 1) / n) * 0.55) / 0.45)), grow = 1 - Math.pow(1 - e, 3);
          if (grow <= 0) continue;
          const a = Y(data[i - 1].equity), b = Y(data[i].equity), size = Math.max(5, Math.abs(a - b)), middle = (a + b) / 2 + (1 - grow) * 26;
          const top = middle - size / 2, x = X(i - 1) + (step - tile) / 2, color = C[stepTone(data[i - 1].equity, data[i].equity, data[i].event?.kind)], hot = s.hover === i;
          ctx.globalAlpha = grow;
          const pillar = ctx.createLinearGradient(0, top + size, 0, floor), body = mix(C.flat, color, 0.35);
          pillar.addColorStop(0, rgba(body, dark ? 0.3 : 0.26)); pillar.addColorStop(1, rgba(body, 0));
          ctx.fillStyle = pillar; ctx.fillRect(x, top + size, tile, Math.max(0, floor - top - size));
          quad(x, top, x + tile, top, lit(color, dark ? 0.24 : 0.18));
          if (Math.abs(dx) > 0.4) {
            const side = dx > 0 ? x + tile : x;
            ctx.fillStyle = lit(color, -0.35); ctx.beginPath(); ctx.moveTo(side, top); ctx.lineTo(side + dx, top - depth); ctx.lineTo(side + dx, top + size - depth); ctx.lineTo(side, top + size); ctx.closePath(); ctx.fill();
          }
          const face = ctx.createLinearGradient(0, top, 0, top + size);
          face.addColorStop(0, lit(color, hot ? 0.25 : 0)); face.addColorStop(1, lit(color, hot ? 0.1 : -0.2));
          ctx.fillStyle = face; ctx.fillRect(x, top, tile, size);
        }
        ctx.globalAlpha = 1;
      } else {
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, LEFT + width * eased + (eased === 1 ? 40 : 0), h); ctx.clip();
        const zero = Y(baseline), { x: px, y: py } = splitAtBaseline(data.map((_, i) => X(i)), data.map(point => Y(point.equity)), zero), m = px.length;
        const tone = (i: number) => (py[i] + py[i + 1] > zero * 2 ? C.down : C.up);
        for (let i = 0; i < m - 1; i++) {
          const slope = Math.atan2(py[i] - py[i + 1], px[i + 1] - px[i]);
          quad(px[i], py[i], px[i + 1], py[i + 1], lit(tone(i), 0.1 + 0.2 * Math.sin(-slope) + (dark ? 0.06 : 0)));
        }
        // čelní plocha pod křivkou, dolů se rozplývá
        for (const [color, y0, y1] of [[C.up, 0, zero], [C.down, zero, h]] as const) {
          if (y1 <= y0) continue;
          ctx.save(); ctx.beginPath(); ctx.moveTo(px[0], floor); for (let i = 0; i < m; i++) ctx.lineTo(px[i], py[i]); ctx.lineTo(px[m - 1], floor); ctx.closePath(); ctx.clip();
          const above = color === C.up, highest = Math.min(...py), veil = ctx.createLinearGradient(0, above ? highest : zero, 0, floor);
          veil.addColorStop(0, rgba(mix(C.card, color, dark ? 0.42 : 0.36))); veil.addColorStop(1, rgba(mix(C.card, color, 0.04), 0));
          // Sloupce nad výchozí hodnotou mají zelené čelo až dolů, pod ní červené.
          ctx.fillStyle = veil; ctx.beginPath();
          for (let i = 0; i < m - 1; i++) if (tone(i) === color) ctx.rect(px[i], Math.min(py[i], py[i + 1]) - 1, px[i + 1] - px[i] + 0.4, floor);
          ctx.fill(); ctx.restore();
        }
        ctx.lineWidth = 2.2; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        for (let i = 0; i < m - 1;) {
          const color = tone(i); ctx.strokeStyle = lit(color, dark ? 0.12 : -0.08); ctx.beginPath(); ctx.moveTo(px[i], py[i]);
          while (i < m - 1 && tone(i) === color) { i++; ctx.lineTo(px[i], py[i]); }
          ctx.stroke();
        }
        ctx.restore();
      }

      // schodové čáry přes graf: disciplinovaná křivka a drawdown limit
      const stairs = (value: (point: EquityDepthPoint) => number | undefined, color: string, line: number, dash: number[]) => {
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, LEFT + width * eased + RIGHT, h); ctx.clip();
        ctx.strokeStyle = color; ctx.lineWidth = line; ctx.setLineDash(dash); ctx.beginPath(); let last: number | null = null;
        data.forEach((point, i) => { const v = value(point); if (v === undefined || !Number.isFinite(v)) return; const y = Y(v); if (last === null) ctx.moveTo(X(i), y); else { ctx.lineTo(X(i), last); ctx.lineTo(X(i), y); } last = y; });
        ctx.stroke(); ctx.restore();
      };
      if (showDisciplined) stairs(point => point.validEquity, '#fbbf24', 2.2, [6, 4]);
      if (showFloor) stairs(point => point.propDrawdownFloor, 'rgba(244,63,94,.7)', 1, [4, 4]);

      const at = s.hover;
      if (at !== null && data[at]) {
        const x = view === 'relief' ? X(at) - step / 2 : X(at), y = Y(data[at].equity);
        ctx.strokeStyle = C.ink; ctx.globalAlpha = 0.4; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, floor); ctx.stroke();
        ctx.globalAlpha = 1; ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.fill();
      }
      return ready && progress < 1;
    };

    const loop = (now: number) => {
      s.raf = 0;
      let busy = draw(now);
      if (Math.abs(s.tiltTo - s.tilt) > 0.01) { s.tilt += (s.tiltTo - s.tilt) * 0.16; busy = true; } else s.tilt = s.tiltTo;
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

  const { data, dark, ready, baseline, ticks, showDisciplined, showFloor } = props;
  const signature = `${data.length}|${data[1]?.date ?? ''}|${data[data.length - 1]?.date ?? ''}|${baseline}`;
  useEffect(() => { state.current.hover = null; latest.current.onHover(null); engine.current?.reveal(); }, [signature, ready]);
  useEffect(() => { engine.current?.wake(); }, [data, dark, ticks, showDisciplined, showFloor]);

  const locate = (event: React.PointerEvent) => {
    const box = hostRef.current!.getBoundingClientRect(), s = state.current, scale = box.width / (s.w || 1) || 1;
    return pointAt((event.clientX - box.left) / scale, LEFT, s.w - LEFT - RIGHT, data.length, equityDepthView(data.length));
  };
  const move = (event: React.PointerEvent) => {
    const s = state.current, box = hostRef.current!.getBoundingClientRect(), next = locate(event);
    if (event.pointerType === 'mouse') s.tiltTo = -((event.clientX - box.left) / box.width - 0.5) * 2;
    s.hover = next; props.onHover(next === null ? null : data[next], event); engine.current?.wake();
  };
  const leave = () => { const s = state.current; s.hover = null; s.press = null; s.tiltTo = 0; props.onHover(null); engine.current?.wake(); };

  return (
    <div
      ref={hostRef}
      className="relative w-full h-full cursor-pointer select-none"
      style={{ touchAction: 'pan-y' }}
      onPointerMove={move}
      onPointerLeave={leave}
      onPointerCancel={leave}
      onPointerDown={event => { state.current.press = { x: event.clientX, y: event.clientY }; move(event); }}
      onPointerUp={event => {
        const { press, hover } = state.current; state.current.press = null;
        if (press && hover !== null && event.button === 0 && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 9) { const point = data[hover]; leave(); if (point) props.onSelect(point); }
      }}
    >
      <canvas ref={canvasRef} role="img" aria-label={`Equity křivka, ${Math.max(0, data.length - 1)} bodů`} className="absolute inset-0 w-full h-full" />
    </div>
  );
}
