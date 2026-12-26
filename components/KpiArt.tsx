import React, { useEffect, useId, useRef, useState } from 'react';
import CountUpText from './CountUpText';
import { shortDate, type Column, type DatedValue, type Dip } from '../lib/kpiSeries';
import { ease, PAINT, poly, toneOf, useMotion, useSize, type Point, type Tone } from './spatialKit';

/** Malý prostorový graf v KPI kartě. Pohled je vždy zepředu, hloubka jde jen dozadu. */
export type KpiShape =
  | { kind: 'columns'; columns: (Column & { tone?: Tone; hint?: string })[] }
  | { kind: 'arch'; parts: { value: number; tone: Tone; hint: string }[] }
  | { kind: 'beams' | 'pillars'; parts: { value: number; tone: Tone; hint: string }[] }
  | { kind: 'days'; days: DatedValue[] }
  /** Kostky ve více barvách; `cell` je největší strana jedné kostky. */
  | { kind: 'cells'; cells: { tone: Tone; hint: string }[]; cell?: number }
  /** Naplněný trám v rýze: `value` 0–1, `marks` jsou předěly na stupnici. */
  | { kind: 'track'; value: number; tone: Tone; hint: string; marks?: number[] }
  | { kind: 'dips'; dips: Dip[] };
const dayGrid = (n: number, w: number, h: number, most = 16) => {
  const high = h - 4; let cols = 1; while (cols * Math.floor(high / Math.min(most, w / cols)) < n) cols++;
  const cell = Math.min(most, w / cols); return { cols, cell, left: (w - cols * cell) / 2, topY: 4 + (high - Math.ceil(n / cols) * cell) / 2 };
};
/** Díl grafu pod prstem nebo myší. Bere celý pruh, ne jen tenký tvar, aby šel na telefonu trefit. */
const pick = (shape: KpiShape, n: number, x: number, y: number, w: number, h: number): number | null => {
  const inside = (i: number) => (i >= 0 && i < n ? i : null);
  if (shape.kind === 'columns') { const slot = w / Math.max(n, 5); return inside(Math.floor((x - (w - slot * n) / 2) / slot)); }
  if (shape.kind === 'dips') return Math.max(0, Math.min(n - 1, Math.round((x / w) * (n - 1))));
  if (shape.kind === 'pillars') return x < w / 2 ? 0 : 1;
  if (shape.kind === 'beams') return y < h * 0.6 ? 0 : 1;
  if (shape.kind === 'track') return 0;
  if (shape.kind === 'days' || shape.kind === 'cells') { const { cols, cell, left, topY } = dayGrid(n, w, h, shape.kind === 'cells' ? shape.cell : undefined), column = Math.floor((x - left) / cell); return column < 0 || column >= cols ? null : inside(Math.floor((y - topY) / cell) * cols + column); }
  const sum = shape.parts.reduce((total, part) => total + part.value, 0) || 1; let left = Math.max(0, Math.min(1, Math.atan2(h - y, w / 2 - x) / Math.PI)) * sum;
  for (let i = 0; i < n; i++) { left -= shape.parts[i].value; if (left <= 0 && shape.parts[i].value > 0) return i; }
  return null;
};

const targetsOf = (shape: KpiShape): number[] => {
  if (shape.kind === 'columns') { const top = Math.max(1e-9, ...shape.columns.map(c => Math.abs(c.value))); return shape.columns.map(c => c.value / top); }
  if (shape.kind === 'days') return shape.days.map(d => Math.sign(d.value));
  if (shape.kind === 'cells') return shape.cells.map(() => 1);
  if (shape.kind === 'track') return [Math.max(0, Math.min(1, shape.value))];
  if (shape.kind === 'dips') { const top = Math.max(1e-9, ...shape.dips.map(d => d.depth)); return shape.dips.map(d => d.depth / top); }
  const all = shape.kind === 'arch' ? shape.parts.reduce((sum, p) => sum + p.value, 0) : Math.max(...shape.parts.map(p => p.value));
  return shape.parts.map(p => p.value / (all || 1));
};

const draw = (shape: KpiShape, values: number[], grow: number, w: number, h: number, paint: (tone: Tone) => string, on: number | null): React.ReactNode => {
  const eye: Point = [w / 2, -h * 0.75], back = (p: Point, depth: number): Point => [p[0] + (eye[0] - p[0]) * Math.min(depth, 14 / w), p[1] + (eye[1] - p[1]) * depth];
  const turn = (i: number, n: number, spread = 0.5) => ease(grow * (1 + spread) - (n > 1 ? i / (n - 1) : 0) * spread);
  const block = (key: number, x0: number, x1: number, y0: number, y1: number, tone: Tone, depth: number, lid = true) => {
    const [, , top, side] = PAINT[tone], a = back([x0, y0], depth), b = back([x1, y0], depth), left = x0 > eye[0], right = x1 < eye[0], edge = left ? x0 : x1, far = left ? a : b;
    return <g key={key} opacity={on === null || on === key ? 1 : 0.45} className="transition-opacity duration-150">
      {(left || right) && <polygon points={poly([[edge, y0], far, back([edge, y1], depth), [edge, y1]])} fill={side} />}
      {lid && <polygon points={poly([[x0, y0], a, b, [x1, y0]])} fill={top} />}
      <rect x={x0} y={y0} width={Math.max(0, x1 - x0)} height={Math.max(0, y1 - y0)} fill={paint(tone)} />
    </g>;
  };
  /** Od krajů ke středu, aby bližší hrana vždy zakryla vzdálenější. */
  const inward = (n: number) => Array.from({ length: n }, (_, i) => i).sort((a, b) => Math.abs(b - (n - 1) / 2) - Math.abs(a - (n - 1) / 2));
  const floor = (y: number, depth: number, x0 = 0, x1 = w) => <polygon points={poly([[x0, y], back([x0, y], depth), back([x1, y], depth), [x1, y]])} fill="var(--text-muted)" opacity={0.28} />;

  if (shape.kind === 'columns') {
    const n = values.length, up = Math.max(0, ...values), down = Math.max(0, ...values.map(v => -v)), depth = 0.05, head = h * 0.08, room = h - head - 1, zero = head + (room * up) / (up + down || 1), unit = room / (up + down || 1);
    const slot = w / Math.max(n, 5), wide = Math.max(3, Math.min(slot * 0.42, 12)), start = (w - slot * n) / 2, one = (i: number) => { const x = start + slot * (i + 0.5), size = Math.max(1, Math.abs(values[i]) * unit * turn(i, n)); return block(i, x - wide / 2, x + wide / 2, values[i] < 0 ? zero : zero - size, values[i] < 0 ? zero + size : zero, shape.columns[i].tone ?? toneOf(values[i]), depth, values[i] >= 0); };
    return <>{inward(n).filter(i => values[i] < 0).map(one)}{floor(zero, depth)}{inward(n).filter(i => values[i] >= 0).map(one)}</>;
  }
  if (shape.kind === 'pillars') {
    const depth = 0.07, head = h * 0.13, base = h - 1, wide = Math.min(w * 0.14, 24);
    return <>{floor(base, depth)}{values.map((v, i) => { const x = w * (i ? 0.75 : 0.25); return block(i, x - wide / 2, x + wide / 2, base - Math.max(1.5, (base - head) * v * turn(i, 2, 0.3)), base, shape.parts[i].tone, depth); })}</>;
  }
  if (shape.kind === 'beams') {
    const depth = 0.045, high = Math.min(10, h * 0.16), gap = h * 0.24, base = h * 0.94;
    return <>{values.map((v, i) => { const y = base - (values.length - 1 - i) * (high + gap); return block(i, 0, Math.max(1.5, w * v * turn(i, 2, 0.3)), y - high, y, shape.parts[i].tone, depth); })}</>;
  }
  if (shape.kind === 'arch') {
    const depth = 0.045, base = h - 1, outer = Math.min((h - 2) / 1.08, w / 2 - 2), inner = outer * 0.78, sum = values.reduce((a, b) => a + b, 0) || 1, end = Math.PI * ease(grow), pause = values.filter(v => v > 0).length > 1 ? 0.028 : 0;
    const at = (angle: number, r: number): Point => [w / 2 - Math.cos(angle) * r, base - Math.sin(angle) * r]; let from = 0;
    const parts = values.map((v, i) => { const a0 = from, a1 = from + (v / sum) * Math.PI; from = a1; return { i, a0: a0 + (a0 > 0 ? pause : 0), a1: Math.min(a1 - (a1 < Math.PI - 1e-6 ? pause : 0), end), tone: shape.parts[i].tone }; }).filter(p => p.a1 > p.a0);
    return <>{parts.map(({ i, a0, a1, tone }) => {
      const [, , top, side] = PAINT[tone], steps = Math.max(2, Math.ceil((a1 - a0) / 0.09)), ring = Array.from({ length: steps + 1 }, (_, k) => a0 + ((a1 - a0) * k) / steps), out = ring.map(a => at(a, outer)), ins = ring.map(a => at(a, inner)), cap = (angle: number) => [at(angle, inner), at(angle, outer), back(at(angle, outer), depth), back(at(angle, inner), depth)];
      return <g key={i} opacity={on === null || on === i ? 1 : 0.45} className="transition-opacity duration-150">
        <polygon points={poly([...ins, ...ins.map(p => back(p, depth)).reverse()])} fill={side} />
        <polygon points={poly(cap(a0))} fill={side} /><polygon points={poly(cap(a1))} fill={side} />
        <polygon points={poly([...out, ...out.map(p => back(p, depth)).reverse()])} fill={top} />
        <polygon points={poly([...out, ...[...ins].reverse()])} fill={paint(tone)} />
      </g>;
    })}</>;
  }
  if (shape.kind === 'track') {
    const high = Math.min(10, h * 0.2), base = h * 0.62, x = w * values[0] * ease(grow);
    return <>
      <rect x={0} y={base - high} width={w} height={high} fill="var(--text-muted)" opacity={0.16} /><rect x={0} y={base - high} width={w} height={2} fill="#000" opacity={0.14} />
      {(shape.marks ?? []).map(mark => <rect key={mark} x={w * mark - 0.5} y={base - high - 5} width={1} height={high + 10} fill="var(--text-muted)" opacity={0.6} />)}
      {x > 0.5 && block(0, 0, x, base - high, base, shape.tone, 0.05)}
    </>;
  }
  if (shape.kind === 'days' || shape.kind === 'cells') {
    const n = values.length, { cols, cell, left, topY } = dayGrid(n, w, h, shape.kind === 'cells' ? shape.cell : undefined), size = cell * 0.72, lift = Math.min(0.05, ((cell - size) * 1.15) / (h * 1.75));
    return <>{values.map((v, i) => {
      const x = left + (i % cols) * cell + (cell - size) / 2, y = topY + Math.floor(i / cols) * cell + (cell - size), tone = shape.kind === 'cells' ? shape.cells[i].tone : toneOf(Math.round(v)), rise = turn(i, n, 1.6);
      if (tone !== 'loss') return <g key={i} opacity={rise}>{block(i, x, x + size, y, y + size, tone, lift * rise)}</g>;
      const edge = size * 0.22;
      return <g key={i} opacity={rise * (on === null || on === i ? 1 : 0.45)}><rect className="kpi-pit" x={x} y={y} width={size} height={size} fill={PAINT.loss[1]} /><rect className="kpi-pit-edge" x={x} y={y} width={size} height={edge} fill={PAINT.loss[3]} /></g>;
    })}</>;
  }
  const n = values.length, depth = 0.05, top = h * 0.1, room = h - top - 5, x = (i: number) => (n > 1 ? (i / (n - 1)) * w : w / 2), line = values.map((v, i): Point => [x(i), top + 1.5 + v * room * turn(i, n, 0.8)]), worst = values.indexOf(Math.max(...values));
  return <>
    {floor(top, depth)}
    <polygon points={poly([[0, top], ...line, [w, top]])} fill={paint('loss')} opacity={0.3} />
    <polyline points={poly(line)} fill="none" stroke={paint('loss')} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
    {n > 1 && values[worst] > 0 && <circle cx={line[on ?? worst][0]} cy={line[on ?? worst][1]} r={3.2} fill="var(--text-primary)" stroke="var(--bg-card)" strokeWidth={1.5} opacity={ease(grow * 3 - 2)} />}
  </>;
};

const countOf = (shape: KpiShape) => (shape.kind === 'columns' ? shape.columns.length : shape.kind === 'days' ? shape.days.length : shape.kind === 'dips' ? shape.dips.length : shape.kind === 'cells' ? shape.cells.length : shape.kind === 'track' ? 1 : shape.parts.length);
const hintOf = (shape: KpiShape, i: number, format: (value: number) => string): string => (shape.kind === 'columns' ? shape.columns[i].hint ?? `${shape.columns[i].label} ${format(shape.columns[i].value)}`
  : shape.kind === 'days' ? `${shortDate(shape.days[i].date)} ${format(shape.days[i].value)}`
    : shape.kind === 'dips' ? `${shortDate(shape.dips[i].date)} ${format(-shape.dips[i].depth)}`
      : shape.kind === 'cells' ? shape.cells[i].hint : shape.kind === 'track' ? shape.hint : shape.parts[i].hint);

/** Samotný prostorový graf s řádkem pod ním. Najetím nebo klepnutím na díl se v řádku ukáže, co znamená. */
export const SpatialGraph: React.FC<{ shape: KpiShape; foot: React.ReactNode; format: (value: number) => string; summary: string; className?: string }> = ({ shape, foot, format, summary, className = 'mt-2 max-w-[280px] flex-1 min-h-[44px]' }) => {
  const id = useId().replace(/\W/g, ''), [box, w, h] = useSize<HTMLDivElement>(), [on, setOn] = useState<number | null>(null), motion = useMotion(targetsOf(shape));
  const count = countOf(shape), active = on !== null && on < count ? on : null, hint = active === null ? null : hintOf(shape, active, format);
  // Po klepnutí popisek chvíli zůstane a pak se vrátí původní řádek.
  const rest = useRef(0); useEffect(() => () => window.clearTimeout(rest.current), []);
  const point = (event: React.PointerEvent<SVGSVGElement>) => { const r = event.currentTarget.getBoundingClientRect(); window.clearTimeout(rest.current); setOn(pick(shape, count, ((event.clientX - r.left) / r.width) * w, ((event.clientY - r.top) / r.height) * h, w, h)); };
  const leave = (event: React.PointerEvent) => { window.clearTimeout(rest.current); if (event.pointerType === 'mouse') setOn(null); else rest.current = window.setTimeout(() => setOn(null), 2500); };
  return <>
    <div ref={box} className={`relative w-full ${className}`}>
      {w > 0 && h > 0 && motion.values.length === count && count > 0 && <svg role="img" aria-label={summary} width={w} height={h} className="absolute inset-0 block overflow-visible" style={{ touchAction: 'pan-y' }} onPointerDown={point} onPointerMove={point} onPointerLeave={leave} onPointerCancel={leave}>
        <rect width={w} height={h} fill="transparent" />
        <defs>{(Object.keys(PAINT) as Tone[]).map(tone => <linearGradient key={tone} id={`${id}-${tone}`} gradientUnits="userSpaceOnUse" x1={0} x2={0} y1={0} y2={h}><stop stopColor={PAINT[tone][0]} /><stop offset={1} stopColor={PAINT[tone][1]} /></linearGradient>)}</defs>
        {draw(shape, motion.values, motion.grow, w, h, tone => `url(#${id}-${tone})`, active)}
      </svg>}
    </div>
    <div className="mt-1.5 h-4 w-full text-center text-[11px] leading-4 font-semibold tabular-nums text-[var(--text-secondary)] whitespace-nowrap overflow-hidden text-ellipsis">{hint ?? foot}</div>
  </>;
};

/** Obsah KPI karty: číslo, prostorový graf a řádek pod ním. */
const KpiArt: React.FC<{ value: string; shape: KpiShape; foot: React.ReactNode; format: (value: number) => string; summary: string }> = ({ value, ...graph }) => (
  <div className="flex w-full flex-1 min-h-0 flex-col items-center">
    <p className="text-2xl lg:text-[28px] font-bold tracking-tight tabular-nums leading-none"><CountUpText text={value} /></p>
    <SpatialGraph {...graph} />
  </div>
);
export default KpiArt;
