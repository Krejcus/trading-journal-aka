import { useEffect, useRef } from 'react';
import type { EquityPoint } from '../types';
import { pointAt, slopes, valueAt } from '../lib/equityDepth';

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
  dark: { up: [16, 185, 129], down: [244, 63, 94], label: '#94a3b8', line: '148,163,184', ink: '#ffffff' },
  light: { up: [15, 166, 116], down: [232, 57, 90], label: '#64748b', line: '100,116,139', ink: '#0f172a' },
} as const;
const LEFT = 48, RIGHT = 16, BOTTOM = 34;
/** Vytvarování: každé místo křivky dojede za BEND_MS, pravý konec začne o SWEEP_MS později. Pak po ní jednou přejede světlo. */
const BEND_MS = 850, SWEEP_MS = 550, SHAPE_MS = BEND_MS + SWEEP_MS, GLINT_MS = 1000;
/** Kolik tahů skládá oblý povrch linky. */
const SHADES = 6;
/** Kolik tahů skládá měkký stín. */
const SHADOW = 10, SHADOW_SCALE = 0.4;

const mix = (color: readonly number[], to: readonly number[], amount: number) => color.map((c, i) => Math.round(c + (to[i] - c) * amount));
const rgba = (color: readonly number[], alpha = 1) => `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
/** Světlo shora zleva: kladné posouvá barvu k bílé, záporné k černé. */
const lit = (color: readonly number[], light: number) => rgba(light >= 0 ? mix(color, [255, 255, 255], light) : mix(color, [0, 0, 0], -light));

interface Shape { x: number[]; y: number[]; /** 0 = roste, 1 = klesá, vždy pro úsek končící v bodě */ fall: number[] }

/** Dojezd s nepatrným překmitem. */
const settle = (t: number) => 1 + 1.7 * Math.pow(t - 1, 3) + 0.7 * Math.pow(t - 1, 2);

/**
 * Equity křivka jako jedna hladká 3D linka, pohled zepředu, pod ní jen měkký stín. Prochází každým obchodem;
 * zelená, když roste, červená, když klesá.
 * Vytvaruje se z rovné čáry a při změně dat se přelije z předchozího tvaru.
 * Obyčejné 2D plátno bez WebGL; kreslí se jen při pohybu, v klidu nic.
 */
export default function EquityDepthChart(props: EquityDepthChartProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const state = useRef({ w: 0, h: 0, raf: 0, start: 0, hover: null as number | null, press: null as { x: number; y: number } | null, revealed: false, shown: null as Shape | null, from: null as Shape | null });
  const engine = useRef<{ wake: () => void; reveal: () => void } | null>(null);

  useEffect(() => {
    const host = hostRef.current!, canvas = canvasRef.current!, s = state.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const soft = document.createElement('canvas'), softCtx = soft.getContext('2d');
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const draw = (now: number): boolean => {
      const { data, baseline, ticks, formatTick, dark, showDisciplined, showFloor, ready } = latest.current;
      const { w, h } = s, C = dark ? COLORS.dark : COLORS.light, dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (w < 60 || h < 40 || ticks.length < 2) return false;
      const time = still ? Infinity : ready ? Math.max(0, now - s.start) : 0, progress = Math.min(1, time / SHAPE_MS);
      const n = data.length;
      // Popisky osy nemusí obejmout celá data, křivka se ale nesmí uříznout.
      let lo = ticks[0], hi = ticks[ticks.length - 1];
      for (const point of data) for (const v of [point.equity, showDisciplined ? point.validEquity : undefined, showFloor ? point.propDrawdownFloor : undefined]) if (v !== undefined && Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
      const top = 24, left = LEFT, width = w - LEFT - RIGHT, height = h - top - BOTTOM, floor = h - BOTTOM, step = width / Math.max(1, n - 1);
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
      const falls = data.map((point, i) => Number(i > 0 && point.equity < data[i - 1].equity)); falls[0] = falls[1];
      const arrived = xs.map(x => Math.min(1, Math.max(0, (time - ((x - left) / width) * SWEEP_MS) / BEND_MS)));
      const ys = data.map((point, i) => {
        const to = Y(point.equity), t = arrived[i]; if (t >= 1) return to;
        const was = from ? valueAt(from.x, from.y, xs[i]) : zero;
        return was + (to - was) * settle(t);
      });
      const fall = falls.map((to, i) => { if (!from || arrived[i] >= 1) return to; const was = valueAt(from.x, from.fall, xs[i]); return was + (to - was) * arrived[i]; });
      s.shown = { x: xs, y: ys, fall };

      const path = new Path2D(), slope = slopes(xs, ys); path.moveTo(xs[0], ys[0]);
      for (let i = 1; i < n; i++) { const third = (xs[i] - xs[i - 1]) / 3; path.bezierCurveTo(xs[i - 1] + third, ys[i - 1] + slope[i - 1] * third, xs[i] - third, ys[i] - slope[i] * third, xs[i], ys[i]); }

      // Poprvé se linka z tenké čáry nafoukne do plné tloušťky.
      const full = Math.max(2.6, Math.min(5, 2.6 + (step - 3) * 0.1)), line = from ? full : 1.2 + (full - 1.2) * Math.min(1, progress * 1.3);
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      const stroke = (style: string | CanvasGradient, size: number, up: number) => { ctx.save(); ctx.translate(0, -up); ctx.strokeStyle = style; ctx.lineWidth = size; ctx.stroke(path); ctx.restore(); };
      /** Barva podle směru, na vrcholech a dnech s krátkým přechodem. */
      const blend = Math.min(5, step * 0.3) / width;
      const tint = (paint: (color: number[]) => string) => {
        const g = ctx.createLinearGradient(left, 0, left + width, 0), color = (i: number) => paint(mix(C.up, C.down, fall[i]));
        g.addColorStop(0, color(1));
        for (let i = 1; i < n - 1; i++) if (fall[i] !== fall[i + 1]) { const at = i / (n - 1); g.addColorStop(Math.max(0, at - blend), color(i)); g.addColorStop(Math.min(1, at + blend), color(i + 1)); }
        g.addColorStop(1, color(n - 1)); return g;
      };
      // Měkký stín na kartě pod linkou. Skládá se z průhledných tahů: `filter: blur` Safari na plátně neumí.
      // Jeho barva se průměruje přes okolí, jinak by byl při stovkách obchodů pruhovaný.
      // Kreslí se v menším rozlišení a zvětší: je měkký, takže to není vidět, a pohyb zůstane plynulý.
      const cast = ctx.createLinearGradient(left, 0, left + width, 0), spots = Math.ceil(width / 12), near = Math.max(1, Math.round(14 / step));
      for (let k = 0; k <= spots; k++) {
        const middle = Math.round((k / spots) * (n - 1) + 0.5), around = fall.slice(Math.max(1, middle - near + 1), middle + near), share = around.length ? around.reduce((sum, v) => sum + v, 0) / around.length : fall[n - 1];
        const color = mix(C.up, C.down, share); cast.addColorStop(k / spots, dark ? rgba(mix(color, [0, 0, 0], 0.35), 0.09) : rgba(mix(color, [30, 41, 59], 0.6), 0.09));
      }
      const sw = Math.ceil(w * SHADOW_SCALE), sh = Math.ceil(h * SHADOW_SCALE); if (soft.width !== sw || soft.height !== sh) { soft.width = sw; soft.height = sh; }
      if (softCtx) {
        // Hustou křivku stačí pro stín vzít po pár bodech, široké tahy přes stovky kolen jsou drahé.
        let shape = path; const skip = Math.ceil(7 / step);
        if (skip > 1) { shape = new Path2D(); for (let i = 0; i < n - 1; i += skip) shape.lineTo(xs[i], ys[i]); shape.lineTo(xs[n - 1], ys[n - 1]); }
        softCtx.setTransform(SHADOW_SCALE, 0, 0, SHADOW_SCALE, 0, 0); softCtx.clearRect(0, 0, w + 2, h + 2); softCtx.translate(0, line + 8);
        softCtx.lineJoin = 'round'; softCtx.lineCap = 'round'; softCtx.strokeStyle = cast;
        for (let k = 1; k <= SHADOW; k++) { softCtx.lineWidth = line + k * 2.4; softCtx.stroke(shape); }
        // Sytější tahy a slabší vložení: slabé tahy se zaokrouhlují a stín by byl zrnitý.
        ctx.globalAlpha = dark ? 0.5 : 0.38; ctx.drawImage(soft, 0, 0, sw / SHADOW_SCALE, sh / SHADOW_SCALE); ctx.globalAlpha = 1;
      }
      // Oblý povrch: tenčí a světlejší tahy posunuté ke světlu nahoře.
      const shades = full < 3.5 ? 3 : SHADES;
      for (let k = 0; k <= shades; k++) { const t = k / shades; stroke(tint(color => lit(color, (dark ? -0.45 : -0.3) + 0.88 * Math.pow(t, 1.25))), line * (1 - 0.84 * t), line * 0.25 * t); }
      const shine = (x: number, reach: number, alpha: number) => {
        const g = ctx.createLinearGradient(x - reach, 0, x + reach, 0); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, `rgba(255,255,255,${alpha})`); g.addColorStop(1, 'rgba(255,255,255,0)');
        stroke(g, line * 0.62, line * 0.1);
      };
      const pass = (time - SHAPE_MS * 0.8) / GLINT_MS;
      if (pass > 0 && pass < 1) shine(left + width * (pass * 1.3 - 0.15), 70, 0.9);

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
        shine(x, 46, 0.75);
        ctx.strokeStyle = C.ink; ctx.globalAlpha = 0.22; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, floor); ctx.stroke();
        ctx.globalAlpha = 1; ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(x, y, full * 0.7 + 1.4, 0, Math.PI * 2); ctx.fill();
      }
      return ready && time < SHAPE_MS * 0.8 + GLINT_MS;
    };

    const loop = (now: number) => {
      s.raf = 0;
      if (draw(now)) wake();
    };
    const wake = () => { if (!s.raf) s.raf = requestAnimationFrame(loop); };
    engine.current = { wake, reveal: () => { if (latest.current.ready && s.start) s.from = s.revealed ? s.shown : null; s.revealed ||= latest.current.ready; s.start = performance.now(); wake(); } };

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
    return pointAt((event.clientX - box.left) / scale, LEFT, s.w - LEFT - RIGHT, data.length);
  };
  const show = (next: number | null, event?: React.PointerEvent) => { state.current.hover = next; props.onHover(next === null ? null : data[next], event); engine.current?.wake(); };
  const leave = () => { state.current.press = null; show(null); };

  return (
    <div
      ref={hostRef}
      className="relative w-full h-full cursor-pointer select-none"
      style={{ touchAction: 'pan-y' }}
      onPointerMove={event => show(locate(event), event)}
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
