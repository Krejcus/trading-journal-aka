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

export interface Beam { from: number; to: number; tone: Tone }
/** Ležící trám. Souřadnice jsou podíly šířky, roste od `zero`. */
export const SpatialBeam: React.FC<{ beams: Beam[]; zero?: number; mark?: number; groove?: boolean; high?: number }> = ({ beams, zero = 0, mark, groove = false, high = 8 }) => {
  const id = useId().replace(/\W/g, ''), [box, w] = useSize<HTMLDivElement>(), lid = 4, h = high + lid + 1, motion = useMotion(beams.flatMap(beam => [beam.from, beam.to])), k = ease(motion.grow);
  const back = ([x, y]: Point): Point => [x + (w / 2 - x) * Math.min(0.03, 12 / Math.max(w, 1)), y - lid], at = (v: number) => w * (zero + (v - zero) * k);
  return <div ref={box} className="relative w-full" style={{ height: h }} aria-hidden="true">
    {w > 0 && motion.values.length === beams.length * 2 && <svg width={w} height={h} className="absolute inset-0 block overflow-visible">
      <defs>{[...new Set(beams.map(beam => beam.tone))].map(tone => <linearGradient key={tone} id={`${id}-${tone}`} x1={0} x2={0} y1={0} y2={1}><stop stopColor={PAINT[tone][0]} /><stop offset={1} stopColor={PAINT[tone][1]} /></linearGradient>)}</defs>
      {groove && <><rect y={lid} width={w} height={high} fill="var(--text-muted)" opacity={0.14} /><rect y={lid} width={w} height={2} fill="#000" opacity={0.14} /></>}
      {mark !== undefined && <rect x={w * mark - 0.5} y={0} width={1} height={h} fill="var(--text-muted)" opacity={0.7} />}
      {beams.map((beam, i) => {
        const x0 = at(motion.values[i * 2]), x1 = Math.max(x0 + 1, at(motion.values[i * 2 + 1])), top = lid, base = lid + high, side = x0 > w / 2 ? x0 : x1 < w / 2 ? x1 : null;
        if (Math.abs(beam.to - beam.from) < 1e-4) return null;
        return <g key={i}>
          {side !== null && <polygon points={poly([[side, top], back([side, top]), back([side, base]), [side, base]])} fill={PAINT[beam.tone][3]} />}
          <polygon points={poly([[x0, top], back([x0, top]), back([x1, top]), [x1, top]])} fill={PAINT[beam.tone][2]} />
          <rect x={x0} y={top} width={x1 - x0} height={high} fill={`url(#${id}-${beam.tone})`} />
        </g>;
      })}
      {zero > 0 && <rect x={w * zero - 0.5} y={0} width={1} height={h} fill="var(--text-secondary)" opacity={0.8} />}
    </svg>}
  </div>;
};

/** Trámy zisku a ztráty kolem společné nuly. `span` = [největší ztráta, největší zisk] přes všechny řádky. */
export const aroundZero = (loss: number, win: number, [mostLoss, mostWin]: readonly [number, number]): { beams: Beam[]; zero: number } => {
  const all = mostLoss + mostWin || 1, zero = mostLoss / all;
  return { zero, beams: [{ from: zero - Math.abs(loss) / all, to: zero, tone: 'loss' }, { from: zero, to: zero + Math.abs(win) / all, tone: 'win' }] };
};

export interface Row { key: string; label: React.ReactNode; note?: React.ReactNode; value: React.ReactNode; beams: Beam[]; zero?: number; mark?: number; groove?: boolean; onSelect?: () => void; about?: string }
/** Řádky „název · hodnota“ s trámem pod nimi. Řádek s `onSelect` je tlačítko. */
export const SpatialRows: React.FC<{ rows: Row[]; className?: string }> = ({ rows, className = '' }) => (
  <div className={`flex min-h-0 flex-1 flex-col justify-around gap-2.5 ${className}`}>
    {rows.map(row => {
      const inner = <>
        <span className="mb-1 flex items-baseline justify-between gap-3">
          <span className="flex min-w-0 items-baseline gap-2"><span className="truncate text-[12px] font-semibold text-[var(--text-primary)]">{row.label}</span>{row.note && <span className="shrink-0 text-[11px] font-medium tabular-nums text-[var(--text-secondary)]">{row.note}</span>}</span>
          <span className="shrink-0 text-[13px] font-bold tabular-nums">{row.value}</span>
        </span>
        <SpatialBeam beams={row.beams} zero={row.zero} mark={row.mark} groove={row.groove} />
      </>;
      return row.onSelect
        ? <button key={row.key} type="button" onClick={row.onSelect} aria-label={row.about} className="-mx-2 rounded-md px-2 py-1 text-left transition-colors hover:bg-[var(--text-primary)]/5">{inner}</button>
        : <div key={row.key}>{inner}</div>;
    })}
  </div>
);

export interface Bar { key: string; label: string; up: number; down: number; note: string; noteTone: number; hint: string }
/** Velký sloupcový graf: zisk nad nulou, ztráta pod ní. Popisek sloupce je tlačítko, když jde rozkliknout. */
export const SpatialBars: React.FC<{ bars: Bar[]; rest: React.ReactNode; onSelect?: (index: number) => void }> = ({ bars, rest, onSelect }) => {
  const id = useId().replace(/\W/g, ''), [box, w, h] = useSize<HTMLDivElement>(), [on, setOn] = useState<number | null>(null), n = bars.length;
  const up = Math.max(0, ...bars.map(bar => bar.up)), down = Math.max(0, ...bars.map(bar => Math.abs(bar.down))), all = up + down || 1;
  const motion = useMotion(bars.flatMap(bar => [bar.up / all, Math.abs(bar.down) / all])), slot = w / Math.max(n, 1), wide = Math.max(4, Math.min(slot * 0.4, 22));
  const head = 10, room = Math.max(1, h - head - 2), zero = head + room * (up / all), eye: Point = [w / 2, -h * 0.6], depth = 0.045, back = (p: Point): Point => [p[0] + (eye[0] - p[0]) * Math.min(depth, 14 / Math.max(w, 1)), p[1] + (eye[1] - p[1]) * depth];
  const timer = useRef(0); useEffect(() => () => window.clearTimeout(timer.current), []);
  const at = (event: React.PointerEvent | React.MouseEvent) => { const r = event.currentTarget.getBoundingClientRect(), i = Math.floor(((event.clientX - r.left) / r.width) * n); return i >= 0 && i < n ? i : null; };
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
  const side = (which: 0 | 1) => order.map(i => { const size = motion.values[i * 2 + which] * room * turn(i), x = slot * (i + 0.5); return size < 0.5 ? null : <g key={i} opacity={on === null || on === i ? 1 : 0.4} className="transition-opacity duration-150">{which ? block('d', x, zero, zero + size, 'loss', false) : block('u', x, zero - size, zero, 'win', true)}</g>; });
  const notes = slot >= 50;
  return <div className="flex min-h-0 flex-1 flex-col">
    <div ref={box} className="relative min-h-[90px] flex-1">
      {w > 0 && h > 0 && motion.values.length === n * 2 && <svg role="img" aria-label={bars.map(bar => bar.hint).join('; ')} width={w} height={h} className={`absolute inset-0 block overflow-visible ${onSelect ? 'cursor-pointer' : ''}`} style={{ touchAction: 'pan-y' }}
        onPointerDown={event => { window.clearTimeout(timer.current); setOn(at(event)); }} onPointerMove={event => { window.clearTimeout(timer.current); setOn(at(event)); }} onPointerLeave={leave} onPointerCancel={leave} onClick={event => { const i = at(event); if (i !== null && onSelect) { setOn(null); onSelect(i); } }}>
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
    <p className="mt-1.5 h-4 shrink-0 truncate text-center text-[11px] font-semibold leading-4 tabular-nums text-[var(--text-secondary)]">{on !== null && on < n ? bars[on].hint : rest}</p>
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
  const [open, setOpen] = useState(false), part = useRef<HTMLButtonElement>(null), tip = useRef<HTMLDivElement>(null), timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useLayoutEffect(() => {
    if (!open || !part.current || !tip.current) return;
    const near = part.current.getBoundingClientRect(), el = tip.current, wide = el.offsetWidth, high = el.offsetHeight, above = near.top - high - 10;
    el.style.left = `${Math.max(8, Math.min(near.left + near.width / 2 - wide / 2, window.innerWidth - wide - 8))}px`; el.style.top = `${above > 8 ? above : near.bottom + 10}px`;
    // Popisek je připnutý k obrazovce, při posunu stránky by zůstal viset.
    const close = () => setOpen(false); window.addEventListener('scroll', close, { capture: true, passive: true }); return () => window.removeEventListener('scroll', close, { capture: true });
  }, [open]);
  const enter = (event: React.PointerEvent) => { if (event.pointerType === 'mouse') setOpen(true); };
  const leave = (event: React.PointerEvent) => { if (event.pointerType === 'mouse') setOpen(false); };
  const tap = () => { window.clearTimeout(timer.current); setOpen(true); if (window.matchMedia?.('(hover: none)').matches) timer.current = window.setTimeout(() => setOpen(false), 2500); };
  return <>
    <button ref={part} type="button" aria-label={text} onPointerEnter={enter} onPointerLeave={leave} onClick={tap} onBlur={() => setOpen(false)}
      onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setOpen(true); }} className={`relative block shrink-0 cursor-help transition-transform duration-200 ease-out ${open ? 'z-10 scale-[1.18]' : ''}`}>{children}</button>
    {open && createPortal(<div ref={tip} role="tooltip" className="pointer-events-none fixed z-[9999] max-w-[calc(100vw-16px)] rounded-md bg-[#232d42] px-2.5 py-1.5 text-[12px] font-semibold text-white shadow-lg">{text}</div>, document.body)}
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
