import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ease, PAINT, poly, useMotion, useSize, type Point, type Tone } from './spatialKit';

/** Velké widgety v prostorovém stylu (Nastavení → Vzhled → 3D widgety). Jen kreslí, čísla dostávají spočítaná. */

export const toneText = (value: number) => (value > 0 ? 'text-emerald-500' : value < 0 ? 'text-rose-500' : 'text-[var(--text-secondary)]');

export const SpatialPanel: React.FC<{ title: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode }> = ({ title, aside, children }) => (
  <div className="@container p-4 lg:p-5 rounded-lg glass-panel h-full flex flex-col min-h-0 overflow-hidden">
    <div className="mb-3 flex min-h-7 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <h3 className="flex items-center gap-2 text-[13px] font-bold text-[var(--text-primary)]">{title}</h3>
      {aside}
    </div>
    {children}
  </div>
);

export const SpatialSwitch = <T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: NoInfer<T>) => void }) => (
  <div role="group" aria-label={label} className="flex gap-0.5 rounded-md border border-[var(--border-subtle)] p-0.5">
    {options.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}
      className={`h-8 rounded px-2.5 text-[11px] font-semibold lg:h-6 ${value === id ? 'bg-[var(--text-primary)]/10 text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>{text}</button>)}
  </div>
);

export interface Tip { title: string; lines: { label: string; value: string; tone?: number }[] }
interface Spot { x: number; top: number; bottom: number }
/** Popisek nad dílem grafu. Je připnutý k obrazovce, proto ho posun stránky zavře (`onClose`). */
const TipBox: React.FC<{ spot: Spot; onClose: () => void; children: React.ReactNode }> = ({ spot, onClose, children }) => {
  const box = useRef<HTMLDivElement>(null), close = useRef(onClose); close.current = onClose;
  useLayoutEffect(() => {
    const el = box.current; if (!el) return; const above = spot.top - el.offsetHeight - 10;
    el.style.left = `${Math.max(8, Math.min(spot.x - el.offsetWidth / 2, window.innerWidth - el.offsetWidth - 8))}px`; el.style.top = `${above > 8 ? above : spot.bottom + 10}px`;
  });
  useEffect(() => { const end = () => close.current(); window.addEventListener('scroll', end, { capture: true, passive: true }); return () => window.removeEventListener('scroll', end, { capture: true }); }, []);
  return createPortal(<div ref={box} role="tooltip" className="pointer-events-none fixed left-0 top-0 z-[9999] max-w-[calc(100vw-16px)] rounded-md bg-[#232d42] px-2.5 py-1.5 text-[12px] font-semibold text-white shadow-lg">{children}</div>, document.body);
};
const TipLines: React.FC<{ tip: Tip }> = ({ tip }) => <div className="min-w-[150px] py-0.5">
  <p className="mb-1 font-bold">{tip.title}</p>
  {tip.lines.map(line => <p key={line.label} className="flex justify-between gap-5 leading-5"><span className="font-medium text-slate-300">{line.label}</span><span className={`tabular-nums ${line.tone ? (line.tone > 0 ? 'text-emerald-400' : 'text-rose-400') : ''}`}>{line.value}</span></p>)}
</div>;

export interface Beam { from: number; to: number; tone: Tone; tip?: Tip }
/** Ležící trám. Souřadnice jsou podíly šířky, roste od `zero`. */
export const SpatialBeam: React.FC<{ beams: Beam[]; zero?: number; mark?: number; groove?: boolean; thick?: boolean }> = ({ beams, zero = 0, mark, groove = false, thick = false }) => {
  const id = useId().replace(/\W/g, ''), [box, w] = useSize<HTMLDivElement>(), high = thick ? 14 : 8, lid = thick ? 6 : 4, h = high + lid + 1, base = h - 1, motion = useMotion(beams.flatMap(beam => [beam.from, beam.to])), k = ease(motion.grow);
  const back = ([x, y]: Point): Point => [x + (w / 2 - x) * Math.min(0.05, (thick ? 20 : 12) / Math.max(w, 1)), y - lid], at = (v: number) => w * (zero + (v - zero) * k), some = (beam: Beam) => Math.abs(beam.to - beam.from) >= 1e-4;
  const [on, setOn] = useState<{ i: number; spot: Spot } | null>(null), timer = useRef(0); useEffect(() => () => window.clearTimeout(timer.current), []);
  // Díl pod kurzorem, jinak nejbližší: krátký trám jde trefit z celého řádku.
  const point = (event: React.PointerEvent) => {
    const r = event.currentTarget.getBoundingClientRect(), x = (event.clientX - r.left) / r.width, far = (beam: Beam) => Math.max(beam.from - x, x - beam.to, 0);
    const i = beams.reduce((best, beam, j) => (some(beam) && beam.tip && (best < 0 || far(beam) < far(beams[best])) ? j : best), -1);
    window.clearTimeout(timer.current); setOn(i < 0 ? null : { i, spot: { x: r.left + ((beams[i].from + beams[i].to) / 2) * r.width, top: r.top, bottom: r.bottom } });
  };
  const leave = (event: React.PointerEvent) => { if (event.pointerType === 'mouse') setOn(null); else timer.current = window.setTimeout(() => setOn(null), 2500); };
  const live = beams.some(beam => beam.tip), tip = on ? beams[on.i]?.tip : undefined;
  return <div ref={box} className="relative w-full" style={{ height: h }} aria-hidden="true" {...(live ? { onPointerDown: point, onPointerMove: point, onPointerLeave: leave, onPointerCancel: leave } : {})}>
    {w > 0 && motion.values.length === beams.length * 2 && <svg width={w} height={h} className="absolute inset-0 block overflow-visible">
      <defs>{[...new Set(beams.map(beam => beam.tone))].map(tone => <linearGradient key={tone} id={`${id}-${tone}`} x1={0} x2={0} y1={0} y2={1}><stop stopColor={PAINT[tone][0]} /><stop offset={1} stopColor={PAINT[tone][1]} /></linearGradient>)}</defs>
      {thick && <polygon points={poly([[0, base], back([0, base]), back([w, base]), [w, base]])} fill="var(--text-muted)" opacity={0.2} />}
      {groove && <><rect y={base - high} width={w} height={high} fill="var(--text-muted)" opacity={0.14} /><rect y={base - high} width={w} height={2} fill="#000" opacity={0.14} /></>}
      {mark !== undefined && <rect x={w * mark - 0.5} y={0} width={1} height={h} fill="var(--text-muted)" opacity={0.7} />}
      {beams.map((beam, i) => {
        if (!some(beam)) return null;
        const x0 = at(motion.values[i * 2]), x1 = Math.max(x0 + 1, at(motion.values[i * 2 + 1])), top = base - high, side = x0 > w / 2 ? x0 : x1 < w / 2 ? x1 : null;
        return <g key={i} style={{ transformOrigin: `0 ${base}px`, transform: on?.i === i ? 'scaleY(1.16)' : 'none', opacity: on && on.i !== i ? 0.4 : 1, transition: 'transform 180ms ease-out, opacity 150ms ease-out' }}>
          {side !== null && <polygon points={poly([[side, top], back([side, top]), back([side, base]), [side, base]])} fill={PAINT[beam.tone][3]} />}
          <polygon points={poly([[x0, top], back([x0, top]), back([x1, top]), [x1, top]])} fill={PAINT[beam.tone][2]} />
          <rect x={x0} y={top} width={x1 - x0} height={high} fill={`url(#${id}-${beam.tone})`} />
        </g>;
      })}
      {zero > 0 && <rect x={w * zero - 0.5} y={0} width={1} height={h} fill="var(--text-secondary)" opacity={0.8} />}
    </svg>}
    {on && tip && <TipBox spot={on.spot} onClose={() => setOn(null)}><TipLines tip={tip} /></TipBox>}
  </div>;
};

/** Trámy zisku a ztráty od nuly uprostřed řádku. `span` = [největší ztráta, největší zisk] přes všechny řádky, obě strany mají stejné měřítko. */
export const aroundZero = (loss: number, win: number, span: readonly [number, number], tips: { loss?: Tip; win?: Tip } = {}): { beams: Beam[]; zero: number } => {
  const zero = 0.5, all = 2 * Math.max(...span) || 1;
  return { zero, beams: [{ from: zero - Math.abs(loss) / all, to: zero, tone: 'loss', tip: tips.loss }, { from: zero, to: zero + Math.abs(win) / all, tone: 'win', tip: tips.win }] };
};

export interface Row { key: string; label: React.ReactNode; note?: React.ReactNode; value: React.ReactNode; beams: Beam[]; zero?: number; mark?: number; groove?: boolean; onSelect?: () => void; about?: string }
/** Řádky „název · hodnota“ s trámem pod nimi. Řádek s `onSelect` je tlačítko. */
export const SpatialRows: React.FC<{ rows: Row[]; className?: string; thick?: boolean }> = ({ rows, className = '', thick }) => (
  <div className={`flex min-h-0 flex-1 flex-col justify-around gap-2.5 ${className}`}>
    {rows.map(row => {
      const inner = <>
        <span className="mb-1 flex items-baseline justify-between gap-3">
          <span className="flex min-w-0 items-baseline gap-2"><span className="truncate text-[12px] font-semibold text-[var(--text-primary)]">{row.label}</span>{row.note && <span className="shrink-0 text-[11px] font-medium tabular-nums text-[var(--text-secondary)]">{row.note}</span>}</span>
          <span className="shrink-0 text-[13px] font-bold tabular-nums">{row.value}</span>
        </span>
        <SpatialBeam beams={row.beams} zero={row.zero} mark={row.mark} groove={row.groove} thick={thick} />
      </>;
      return row.onSelect
        ? <button key={row.key} type="button" onClick={row.onSelect} aria-label={row.about} className="-mx-2 rounded-md px-2 py-0.5 text-left transition-colors hover:bg-[var(--text-primary)]/5">{inner}</button>
        : <div key={row.key}>{inner}</div>;
    })}
  </div>
);

export interface Bar { key: string; label: string; up: number; down: number; note: string; noteTone: number; hint: string; tip?: Tip }
/** Velký sloupcový graf: zisk nad nulou, ztráta pod ní. Popisek sloupce je tlačítko, když jde rozkliknout. */
export const SpatialBars: React.FC<{ bars: Bar[]; rest: React.ReactNode; onSelect?: (index: number) => void }> = ({ bars, rest, onSelect }) => {
  const id = useId().replace(/\W/g, ''), [box, w, h] = useSize<HTMLDivElement>(), [on, setOn] = useState<number | null>(null), n = bars.length;
  const up = Math.max(0, ...bars.map(bar => bar.up)), down = Math.max(0, ...bars.map(bar => Math.abs(bar.down))), all = up + down || 1;
  const motion = useMotion(bars.flatMap(bar => [bar.up / all, Math.abs(bar.down) / all])), slot = w / Math.max(n, 1), wide = Math.max(4, Math.min(slot * 0.46, 36));
  const head = 18, room = Math.max(1, h - head - 2), zero = head + room * (up / all), eye: Point = [w / 2, -h * 0.6], depth = 0.07, back = (p: Point): Point => [p[0] + (eye[0] - p[0]) * Math.min(depth, 24 / Math.max(w, 1)), p[1] + (eye[1] - p[1]) * depth];
  const timer = useRef(0); useEffect(() => () => window.clearTimeout(timer.current), []);
  const at = (event: React.PointerEvent | React.MouseEvent) => { const r = event.currentTarget.getBoundingClientRect(), i = Math.floor(((event.clientX - r.left) / r.width) * n); return i >= 0 && i < n ? i : null; };
  const [spot, setSpot] = useState<Spot | null>(null), tip = on !== null && spot ? bars[on]?.tip : undefined;
  const point = (event: React.PointerEvent) => {
    const i = at(event), r = event.currentTarget.getBoundingClientRect(), y = i === null ? 0 : zero - (bars[i].up / all) * room; window.clearTimeout(timer.current); setOn(i);
    setSpot(i === null ? null : { x: r.left + slot * (i + 0.5), top: r.top + y - 12, bottom: r.bottom });
  };
  const leave = (event: React.PointerEvent) => { window.clearTimeout(timer.current); if (event.pointerType === 'mouse') setOn(null); else timer.current = window.setTimeout(() => setOn(null), 2500); };
  const block = (key: string, x: number, y0: number, y1: number, tone: Tone, lid: boolean) => {
    const x0 = x - wide / 2, x1 = x + wide / 2, edge = x0 > eye[0] ? x0 : x1 < eye[0] ? x1 : null;
    return <g key={key}>
      {edge !== null && <polygon points={poly([[edge, y0], back([edge, y0]), back([edge, y1]), [edge, y1]])} fill={PAINT[tone][3]} />}
      {lid && <polygon points={poly([[x0, y0], back([x0, y0]), back([x1, y0]), [x1, y0]])} fill={PAINT[tone][2]} />}
      <rect x={x0} y={y0} width={wide} height={Math.max(0, y1 - y0)} fill={`url(#${id}-${tone})`} />
    </g>;
  };
  // Od krajů ke středu, aby bližší hrana vždy zakryla vzdálenější.
  const order = bars.map((_, i) => i).sort((a, b) => Math.abs(b - (n - 1) / 2) - Math.abs(a - (n - 1) / 2)), turn = (i: number) => ease(motion.grow * 1.5 - (n > 1 ? i / (n - 1) : 0) * 0.5);
  const side = (which: 0 | 1) => order.map(i => { const size = motion.values[i * 2 + which] * room * turn(i), x = slot * (i + 0.5); return size < 0.5 ? null : <g key={i} style={{ transformOrigin: `${x}px ${zero}px`, transform: on === i ? 'scale(1.1, 1.04)' : 'none', opacity: on === null || on === i ? 1 : 0.4, transition: 'transform 180ms ease-out, opacity 150ms ease-out' }}>{which ? block('d', x, zero, zero + size, 'loss', false) : block('u', x, zero - size, zero, 'win', true)}</g>; });
  const notes = slot >= 50;
  return <div className="flex min-h-0 flex-1 flex-col">
    <div ref={box} className="relative min-h-[90px] flex-1">
      {w > 0 && h > 0 && motion.values.length === n * 2 && <svg role="img" aria-label={bars.map(bar => bar.hint).join('; ')} width={w} height={h} className={`absolute inset-0 block overflow-visible ${onSelect ? 'cursor-pointer' : ''}`} style={{ touchAction: 'pan-y' }}
        onPointerDown={point} onPointerMove={point} onPointerLeave={leave} onPointerCancel={leave} onClick={event => { const i = at(event); if (i !== null && onSelect) { setOn(null); onSelect(i); } }}>
        <rect width={w} height={h} fill="transparent" />
        <defs>{(['win', 'loss'] as const).map(tone => <linearGradient key={tone} id={`${id}-${tone}`} gradientUnits="userSpaceOnUse" x1={0} x2={0} y1={0} y2={h}><stop stopColor={PAINT[tone][0]} /><stop offset={1} stopColor={PAINT[tone][1]} /></linearGradient>)}</defs>
        {side(1)}
        <polygon points={poly([[0, zero], back([0, zero]), back([w, zero]), [w, zero]])} fill="var(--text-muted)" opacity={0.28} />
        {side(0)}
      </svg>}
    </div>
    <div className="mt-2 grid shrink-0" style={{ gridTemplateColumns: `repeat(${Math.max(n, 1)}, minmax(0, 1fr))` }}>
      {bars.map((bar, i) => {
        const inner = <><span className={`block text-[11px] font-semibold ${on === i ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>{bar.label}</span>{notes && <span className={`block text-[11px] font-bold tabular-nums ${toneText(bar.noteTone)}`}>{bar.note}</span>}</>;
        return onSelect ? <button key={bar.key} type="button" aria-label={bar.hint} onClick={() => onSelect(i)} className="min-w-0 rounded py-0.5 text-center leading-4">{inner}</button> : <div key={bar.key} className="min-w-0 py-0.5 text-center leading-4">{inner}</div>;
      })}
    </div>
    <p className="mt-1.5 h-4 shrink-0 truncate text-center text-[11px] font-semibold leading-4 tabular-nums text-[var(--text-secondary)]">{on !== null && on < n && !bars[on].tip ? bars[on].hint : rest}</p>
    {tip && spot && <TipBox spot={spot} onClose={() => setOn(null)}><TipLines tip={tip} /></TipBox>}
  </div>;
};

/** Tenký prostorový kroužek s číslem: díl kruhu ukazuje, kolik chybí do rekordu. */
export const SpatialRing: React.FC<{ value: number; share: number; tone: Tone }> = ({ value, share, tone }) => {
  const id = useId().replace(/\W/g, ''), motion = useMotion([Math.max(0, Math.min(1, share))]), r = 25, long = 2 * Math.PI * r, part = long * motion.values[0] * ease(motion.grow);
  const arc = (stroke: string, width: number, dash?: number) => <circle cx={31} cy={33} r={r} fill="none" stroke={stroke} strokeWidth={width} strokeDasharray={dash === undefined ? undefined : `${dash} ${long}`} transform="rotate(-90 31 33)" />;
  return <div className="relative h-[62px] w-[62px] shrink-0">
    <svg width={62} height={62} className="absolute inset-0 overflow-visible" aria-hidden="true">
      <defs><linearGradient id={id} x1={0} x2={1} y1={0} y2={0}><stop stopColor={PAINT[tone][1]} /><stop offset={1} stopColor={PAINT[tone][0]} /></linearGradient></defs>
      <g opacity={0.16}>{arc('var(--text-muted)', 6)}</g>
      {part > 0.2 && <><g transform="translate(0 -3)">{arc(PAINT[tone][3], 6, part)}</g><g transform="translate(0 -1.2)">{arc(PAINT[tone][2], 6, part)}</g>{arc(`url(#${id})`, 6, part)}</>}
    </svg>
    <span className="absolute inset-0 flex items-center justify-center pt-1 text-xl font-bold tabular-nums">{value}</span>
  </div>;
};

/** Díl, který se po najetí, klepnutí nebo zaostření zvětší a nad sebou ukáže, co znamená. */
export const SpatialTip: React.FC<{ text: string; children: React.ReactNode }> = ({ text, children }) => {
  const [open, setOpen] = useState<Spot | null>(null), part = useRef<HTMLButtonElement>(null), timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const show = () => { const near = part.current?.getBoundingClientRect(); if (near) setOpen({ x: near.left + near.width / 2, top: near.top, bottom: near.bottom }); };
  const enter = (event: React.PointerEvent) => { if (event.pointerType === 'mouse') show(); };
  const leave = (event: React.PointerEvent) => { if (event.pointerType === 'mouse') setOpen(null); };
  const tap = () => { window.clearTimeout(timer.current); show(); if (window.matchMedia?.('(hover: none)').matches) timer.current = window.setTimeout(() => setOpen(null), 2500); };
  return <>
    <button ref={part} type="button" aria-label={text} onPointerEnter={enter} onPointerLeave={leave} onClick={tap} onBlur={() => setOpen(null)}
      onFocus={event => { if (event.currentTarget.matches(':focus-visible')) show(); }} className={`relative block shrink-0 cursor-help transition-transform duration-200 ease-out ${open ? 'z-10 scale-[1.18]' : ''}`}>{children}</button>
    {open && <TipBox spot={open} onClose={() => setOpen(null)}>{text}</TipBox>}
  </>;
};

/** Malá kostka s číslem. */
export const SpatialChip: React.FC<{ value: number; tone: 'win' | 'loss' }> = ({ value, tone }) => (
  <span className="relative block h-6 w-7">
    <svg width={28} height={24} className="absolute inset-0" aria-hidden="true">
      <polygon points="0,4 3,0 25,0 28,4" fill={PAINT[tone][2]} /><rect y={4} width={28} height={20} fill={tone === 'win' ? '#0b7f59' : PAINT.loss[1]} />
    </svg>
    <span className="absolute inset-x-0 bottom-0 flex h-5 items-center justify-center text-[12px] font-bold tabular-nums text-white">{value}</span>
  </span>
);

/** Zaškrtávací kostka: prázdná je důlek, hotová vystoupí. */
export const SpatialTick: React.FC<{ done: boolean }> = ({ done }) => (
  <svg width={18} height={20} viewBox="0 0 18 20" className="shrink-0 overflow-visible" aria-hidden="true">
    <rect x={1} y={4} width={15} height={15} fill="var(--text-muted)" opacity={0.18} /><rect x={1} y={4} width={15} height={2.5} fill="#000" opacity={0.16} /><rect x={1.5} y={4.5} width={14} height={14} fill="none" stroke="var(--text-muted)" opacity={0.75} />
    <g style={{ transform: done ? 'none' : 'translateY(3px)', opacity: done ? 1 : 0, transition: 'transform 180ms ease-out, opacity 120ms ease-out' }}>
      <polygon points="1,4 2.5,1 14.5,1 16,4" fill={PAINT.win[2]} /><rect x={1} y={4} width={15} height={15} fill={PAINT.win[1]} />
      <path d="M4.8 11.8l2.7 2.7 5-5.6" fill="none" stroke="#fff" strokeWidth={2} />
    </g>
  </svg>
);
