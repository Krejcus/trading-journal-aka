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
const LEFT = 48, RIGHT = 16, BOTTOM = 18, REVEAL_MS = 1100, GLINT_MS = 900;
/** `side` = odkud na křivku svítí světlo. */
const HOME = { side: 0 };

const mix = (color: readonly number[], to: readonly number[], amount: number) => color.map((c, i) => Math.round(c + (to[i] - c) * amount));
const rgba = (color: readonly number[], alpha = 1) => `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
/** Světlo shora zleva: kladné posouvá barvu k bílé, záporné k černé. */
const lit = (color: readonly number[], light: number) => rgba(light >= 0 ? mix(color, [255, 255, 255], light) : mix(color, [0, 0, 0], -light));

/**
 * Equity křivka jako hmotný předmět, pohled zepředu. Tvar jde vždy po jednotlivých obchodech, tažení otáčí světlo.
 * Obyčejné 2D plátno bez WebGL; kreslí se při změně dat, nájezdu a pohybu myší, v klidu nic.
 */
export default function EquityDepthChart(props: EquityDepthChartProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const [start] = useState(() => readView('equity', HOME));
  const [turned, setTurned] = useState(() => start.side !== HOME.side);
  const state = useRef({ w: 0, h: 0, raf: 0, start: 0, view: { ...start }, to: { ...start }, hover: null as number | null, press: null as { x: number; y: number; side: number; moved: boolean } | null });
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
      const { side } = s.view, top = 24, left = LEFT, width = w - LEFT - RIGHT, height = h - top - BOTTOM, floor = h - BOTTOM, step = width / Math.max(1, n - 1);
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
      // Odkud svítí světlo; natáčí se tažením.
      const sun = side * 0.24, lx = Math.sin(sun), ly = -Math.cos(sun);
      type Path = { x: number[]; y: number[]; bend?: number };
      const curve: Path = { x: px, y: py };
      /** Tah po celé křivce v barvě zisku a ztráty; `off` ho posune ke světlu, `bend` zaoblí kolena. */
      const trace = (color: (tone: readonly number[]) => string, line: number, off = 0, path = curve) => {
        const { x: xs, y: ys, bend = 0 } = path, count = xs.length, ox = lx * off, oy = ly * off, of = (i: number) => (ys[i] + ys[i + 1] > zero * 2 + 0.01 ? C.down : C.up);
        ctx.lineWidth = line; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        for (let i = 0; i < count - 1;) {
          const current = of(i); ctx.strokeStyle = color(current); ctx.beginPath(); ctx.moveTo(xs[i] + ox, ys[i] + oy);
          while (i < count - 1 && of(i) === current) {
            i++;
            const radius = bend && i < count - 1 && of(i) === current ? Math.min(bend, Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]) / 2, Math.hypot(xs[i + 1] - xs[i], ys[i + 1] - ys[i]) / 2) : 0;
            if (radius > 0.5) ctx.arcTo(xs[i] + ox, ys[i] + oy, xs[i + 1] + ox, ys[i + 1] + oy, radius); else ctx.lineTo(xs[i] + ox, ys[i] + oy);
          }
          ctx.stroke();
        }
      };
      const ball = (x: number, y: number, radius: number, color: readonly number[]) => {
        const fill = ctx.createRadialGradient(x + lx * radius * 0.45, y + ly * radius * 0.45, radius * 0.08, x, y, radius);
        fill.addColorStop(0, lit(color, 0.85)); fill.addColorStop(0.3, lit(color, 0.25)); fill.addColorStop(0.75, lit(color, -0.15)); fill.addColorStop(1, lit(color, -0.55));
        ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill();
      };
      const polished = (line: number, path = curve) => {
        trace(color => lit(color, -0.5), line, 0, path); trace(color => lit(color, -0.14), line * 0.8, line * 0.07, path);
        trace(color => lit(color, 0.22), line * 0.46, line * 0.16, path); trace(color => lit(color, 0.75), line * 0.15, line * 0.26, path);
      };
      /** Jeden odlesk proběhne po křivce, když se dokreslí. */
      const glint = (line: number, off: number, path = curve) => {
        if (still || !ready) return;
        const t = (now - s.start - REVEAL_MS) / GLINT_MS; if (t <= 0 || t >= 1) return;
        const x = left + width * (t * 1.2 - 0.1), reach = 46;
        for (const [half, alpha] of [[1, 0.35], [0.6, 0.4], [0.25, 0.5]]) { ctx.save(); ctx.beginPath(); ctx.rect(x - reach * half, 0, reach * half * 2, h); ctx.clip(); trace(() => `rgba(255,255,255,${alpha})`, line, off, path); ctx.restore(); }
      };
      const under = new Path2D(); under.moveTo(px[0], zero); for (let i = 0; i < m; i++) under.lineTo(px[i], py[i]); under.lineTo(px[m - 1], zero); under.closePath();
      /** Plocha mezi křivkou a výchozí hodnotou: nad ní zelená, pod ní červená. */
      const body = (edge: number, base: number) => {
        for (const [color, from, y0, y1] of [[C.up, Math.min(...py), 0, zero], [C.down, Math.max(...py), zero, h]] as const) {
          if (Math.abs(from - zero) < 0.5) continue;
          const fill = ctx.createLinearGradient(0, from, 0, zero); fill.addColorStop(0, rgba(color, edge)); fill.addColorStop(1, rgba(color, base));
          ctx.save(); ctx.clip(under); ctx.fillStyle = fill; ctx.fillRect(px[0] - 1, y0, px[m - 1] - px[0] + 2, y1 - y0); ctx.restore();
        }
      };
      const endX = px[m - 1], endY = py[m - 1], endTone = tone(m - 2), thick = (dense: number, sparse: number) => Math.max(dense, Math.min(sparse, dense + (step - 3) * 0.35));

      if (look === 'liquid') {
        // Dutá skleněná trubice se svítící náplní.
        const line = thick(11, 17);
        body(dark ? 0.16 : 0.14, 0);
        trace(color => rgba(mix(color, [255, 255, 255], dark ? 0.55 : 0.1), dark ? 0.5 : 0.6), line);
        trace(color => rgba(mix(C.card, color, dark ? 0.2 : 0.12)), line - 2);
        trace(color => rgba(mix(C.card, color, dark ? 0.42 : 0.3)), line * 0.62, -line * 0.08);
        trace(color => lit(color, dark ? 0.05 : 0), line * 0.36, -line * 0.06); trace(color => lit(color, 0.55), line * 0.14, -line * 0.02);
        trace(() => `rgba(255,255,255,${dark ? 0.5 : 0.9})`, line * 0.09, line * 0.36);
        glint(line * 0.4, 0); ball(endX, endY, line * 0.62, endTone);
      } else if (look === 'chrome') {
        // Tekutý kov: ostré pruhy odrazu, tmavý obzor uprostřed.
        const line = thick(7, 14), metal = (light: number, tint: number) => (color: readonly number[]) => lit(mix([120, 130, 142], color, tint), light);
        body(dark ? 0.2 : 0.16, 0);
        trace(metal(-0.72, 0.6), line); trace(metal(-0.1, 0.75), line * 0.84, line * 0.04); trace(metal(0.22, 0.8), line * 0.58, line * 0.14);
        trace(metal(-0.7, 0.75), line * 0.34, -line * 0.02); trace(metal(0.3, 0.8), line * 0.12, -line * 0.24); trace(metal(0.9, 0.3), line * 0.12, line * 0.26);
        glint(line * 0.5, line * 0.15); ball(endX, endY, line * 0.8, mix([150, 160, 172], endTone, 0.65));
      } else if (look === 'pearls') {
        // Každý obchod je koule: velikost podle výsledku, barva podle zisku a ztráty.
        body(dark ? 0.2 : 0.16, 0); trace(color => lit(color, dark ? -0.25 : -0.05), 1.6);
        const change = data.map((point, i) => (i ? point.equity - data[i - 1].equity : 0)), most = Math.max(...change.map(Math.abs), 1), big = Math.max(5.5, Math.min(15, step * 0.42)), small = Math.min(2, big * 0.3);
        data.map((_, i) => i).slice(1).sort((a, b) => Math.abs(change[a]) - Math.abs(change[b])).forEach(i => ball(X(i), Y(data[i].equity), small + (big - small) * Math.sqrt(Math.abs(change[i]) / most), change[i] > 0 ? C.up : change[i] < 0 ? C.down : [100, 116, 139]));
      } else if (look === 'pipes') {
        // Potrubí: každý obchod je jeden schod se zaobleným kolenem.
        const x: number[] = [X(0)], y: number[] = [Y(data[0].equity)];
        for (let i = 1; i < n; i++) { const at = X(i) - step / 2, next = Y(data[i].equity); x.push(at, at); y.push(y[y.length - 1], next); }
        x.push(X(n - 1)); y.push(y[y.length - 1]);
        const split = splitAtBaseline(x, y, zero), path = { ...split, bend: Math.min(16, step * 0.5) }, line = Math.max(3.6, Math.min(13, step * 0.4));
        body(dark ? 0.14 : 0.12, 0); polished(line, path); glint(line * 0.5, line * 0.12, path); ball(endX, endY, line * 0.8, endTone);
      } else {
        // Krystal: broušené plošky pod křivkou, nahoře lesklá hrana.
        const size = Math.max(26, Math.min(54, width / 15)), columns = Math.ceil(width / size) + 1, rowsUp = Math.ceil(height / size) + 2;
        const jitter = (a: number, b: number) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
        const node = (c: number, r: number) => [left + (c + (jitter(c, r) - 0.5) * 0.7) * size, top - size + (r + (jitter(r + 40, c) - 0.5) * 0.7) * size] as const;
        for (const [color, y0, y1] of [[C.up, 0, zero], [C.down, zero, h]] as const) {
          ctx.save(); ctx.clip(under); ctx.beginPath(); ctx.rect(0, y0, w, y1 - y0); ctx.clip();
          for (let c = -1; c <= columns; c++) for (let r = 0; r <= rowsUp; r++) for (const half of [0, 1]) {
            const [p, q, t] = half ? [node(c + 1, r), node(c + 1, r + 1), node(c, r + 1)] : [node(c, r), node(c + 1, r), node(c, r + 1)];
            const facing = jitter(c * 2 + half, r + 9) * 2 - 1, glow = 0.5 + 0.5 * Math.sin(facing * 2.6 + sun * 2), fall = 1 - Math.min(1, Math.abs((p[1] + q[1] + t[1]) / 3 - zero) / Math.max(60, height));
            ctx.fillStyle = rgba(mix(mix(C.card, color, 0.3 + glow * 0.34), [255, 255, 255], glow > 0.93 ? (dark ? 0.12 : 0.3) : 0), 1 - fall * 0.35);
            ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.lineTo(t[0], t[1]); ctx.closePath(); ctx.fill();
            ctx.strokeStyle = rgba(mix(color, [255, 255, 255], 0.5), 0.16); ctx.lineWidth = 0.7; ctx.stroke();
          }
          ctx.restore();
        }
        const line = thick(4.4, 7); polished(line); glint(line * 0.6, line * 0.1); ball(endX, endY, line, endTone);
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
      return ready && (progress < 1 || (!still && now - s.start < REVEAL_MS + GLINT_MS));
    };

    const loop = (now: number) => {
      s.raf = 0;
      let busy = draw(now);
      for (const axis of ['side'] as const) {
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
    return pointAt((event.clientX - box.left) / scale, LEFT, s.w - LEFT - RIGHT, data.length);
  };
  const aim = (next: typeof HOME) => {
    state.current.to = next; saveView('equity', next); setTurned(Math.abs(next.side - HOME.side) > 0.01); engine.current?.wake();
  };
  const show = (next: number | null, event?: React.PointerEvent) => { state.current.hover = next; props.onHover(next === null ? null : data[next], event); engine.current?.wake(); };
  const move = (event: React.PointerEvent) => {
    const { press } = state.current;
    // Myší se otáčí světlo tažením, na dotyku tažení dál projíždí obchody.
    if (press && event.pointerType === 'mouse') {
      const dx = event.clientX - press.x, dy = event.clientY - press.y;
      if (!press.moved && Math.hypot(dx, dy) < 6) return;
      if (!press.moved) { press.moved = true; event.currentTarget.setPointerCapture(event.pointerId); show(null); }
      aim({ side: Math.max(-6, Math.min(6, press.side + dx * 0.025)) });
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
      onPointerDown={event => { const { side } = state.current.to; show(locate(event), event); state.current.press = { x: event.clientX, y: event.clientY, side, moved: false }; }}
      onPointerUp={event => {
        const { press, hover } = state.current; state.current.press = null;
        if (press && !press.moved && hover !== null && event.button === 0 && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 9) { const point = data[hover]; leave(); if (point) props.onSelect(point); }
      }}
    >
      {turned && <ViewReset className="right-0 -top-10" onReset={() => aim(HOME)} />}
      <canvas ref={canvasRef} role="img" aria-label={`Equity křivka, ${Math.max(0, data.length - 1)} bodů`} className="absolute inset-0 w-full h-full" />
    </div>
  );
}
