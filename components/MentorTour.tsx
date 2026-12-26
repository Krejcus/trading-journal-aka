import React, { useEffect, useState } from 'react';
import type { MentorApi } from '../hooks/useMentor';
import { TOUR_HOP, TOUR_LANES, type MentorTour, type TourLane, type TourStep } from '../services/mentorTour';

type P = { x: number; y: number };
type Project = (time: number, price: number) => P | null;
const LANES = Object.keys(TOUR_LANES) as TourLane[];
const f = (n: number) => n.toFixed(1);
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const ease = (n: number) => (n < 0.5 ? 2 * n * n : 1 - (-2 * n + 2) ** 2 / 2);
const mix = (a: P, b: P, k: number): P => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });

/** Část lomené čáry od začátku a bod, kde právě končí. */
const partOf = (points: P[], part: number): { d: string; end: P; before: P } => {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
  let left = lengths.reduce((sum, n) => sum + n, 0) * part, d = `M${f(points[0].x)} ${f(points[0].y)}`, end = points[0], before = points[0];
  for (let i = 0; i < lengths.length && left > 0; i += 1) {
    before = points[i]; end = left >= lengths[i] ? points[i + 1] : mix(points[i], points[i + 1], left / lengths[i]);
    d += `L${f(end.x)} ${f(end.y)}`; left -= lengths[i];
  }
  return { d, end, before };
};
const arrow = (end: P, before: P) => { const angle = Math.atan2(end.y - before.y, end.x - before.x); return [-0.5, 0.5].map(o => `M${f(end.x)} ${f(end.y)}L${f(end.x - Math.cos(angle + o) * 12)} ${f(end.y - Math.sin(angle + o) * 12)}`).join(''); };

/** Kresba jednoho kroku do dané části (0 až 1) a místo, kde je hrot kurzoru. */
function drawStep(step: TourStep, part: number, project: Project, W: number, left: number, room: number, last: number): { node: React.ReactNode; tip: P } | null {
  const { draw } = step, line = { fill: 'none', stroke: 'currentColor' };
  if (draw.kind === 'path' || draw.kind === 'band') {
    const points = draw.points.flatMap(point => project(point.time, point.price) ?? []);
    if (points.length < 2) return null;
    const { d, end, before } = partOf(points, part);
    if (draw.kind === 'band') return { tip: end, node: <><path d={d} {...line} strokeWidth={8} opacity={0.16} /><path d={d} {...line} strokeWidth={2} />{part === 1 && <text x={Math.min(end.x + 8, room - 90)} y={end.y - 9} className="ink-word">{draw.name}</text>}</> };
    return { tip: end, node: <><path d={d} {...line} strokeWidth={2.4} strokeLinejoin="miter" />{part > 0.03 && <path d={arrow(end, before)} {...line} strokeWidth={2.4} />}</> };
  }
  if (draw.kind === 'breaks') {
    let tip: P | null = null;
    const nodes = draw.lines.map((row, i) => {
      const k = clamp(part * draw.lines.length - i), a = project(row.from, row.price), b = project(row.to, row.price);
      if (!a || !b || !k) return null;
      const end = mix(a, b, k); tip = end;
      return <g key={`${row.to}`}><path d={`M${f(a.x)} ${f(a.y)}H${f(end.x)}`} {...line} strokeWidth={2} />{k === 1 && <text x={(a.x + b.x) / 2} y={a.y - 7} textAnchor="middle" className="ink-word">{row.label}</text>}</g>;
    });
    const first = project(draw.lines[0].from, draw.lines[0].price);
    return tip ?? first ? { tip: tip ?? first!, node: nodes } : null;
  }
  if (draw.kind === 'level') {
    const a = project(draw.from, draw.price), b = project(draw.taken !== undefined && draw.taken > draw.from ? draw.taken : last, draw.price);
    if (!a || !b) return null;
    const from = { x: Math.max(left + 12, a.x), y: a.y }, to = { x: Math.min(W - 8, draw.taken === undefined || draw.taken <= draw.from ? room - 14 : b.x), y: a.y }, end = mix(from, to, part);
    return { tip: end, node: <>
      <path d={`M${f(from.x)} ${f(from.y)}H${f(end.x)}`} {...line} strokeWidth={2} strokeDasharray={draw.taken === undefined ? '6 5' : undefined} />
      <text x={from.x + 2} y={from.y - 7} className="ink-word">{draw.name}</text>
      {part === 1 && draw.taken !== undefined && draw.taken > draw.from && <circle cx={to.x} cy={to.y} r={7} {...line} strokeWidth={2} />}
    </> };
  }
  const a = project(draw.from, draw.top), b = project(last, draw.bottom);
  if (!a || !b) return null;
  const w = Math.max(26, b.x - a.x + 26) * part, h = Math.max(3, b.y - a.y);
  return { tip: { x: a.x + w, y: a.y + h }, node: <><rect x={a.x} y={a.y} width={w} height={h} fill="currentColor" fillOpacity={0.2} stroke="currentColor" strokeWidth={1.4} />{part === 1 && <text x={a.x + w + 72 > room ? a.x - 6 : a.x + w + 6} y={a.y + h / 2 + 5} textAnchor={a.x + w + 72 > room ? 'end' : 'start'} className="ink-word">1m FVG</text>}</> };
}

/** Prohlídka v grafu. `start` = běží, `only` = jedna hotová kresba k větě v rozhovoru. */
export function TourInk({ tour, start, only, project, W, H, left, room, still }: { tour: MentorTour; start: number | null; only: string | null; project: Project; W: number; H: number; left: number; room: number; still: boolean }) {
  const [at, setAt] = useState(start === null || still ? Infinity : 0);
  useEffect(() => {
    if (start === null || still) return;
    let frame = 0;
    const step = (now: number) => { setAt((now - start) / 1000); if ((now - start) / 1000 < tour.lasts + 1) frame = window.requestAnimationFrame(step); };
    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [start, still, tour]);
  const partOfStep = (step: TourStep) => clamp((at - step.at) / step.lasts), home = { x: Math.min(room - 40, W - 60), y: H - 90 };
  return <>
    <svg className="mentor-tour absolute inset-0 h-full w-full" aria-hidden>
      {tour.steps.filter(step => (only ? step.id === only : at > step.at)).map(step => <g key={step.id} data-lane={step.lane}>{drawStep(step, only ? 1 : ease(partOfStep(step)), project, W, left, room, tour.time)?.node}</g>)}
    </svg>
    {!only && !still && at >= 0 && LANES.map((lane, i) => {
      const steps = tour.steps.filter(step => step.lane === lane).sort((a, b) => a.at - b.at), now = steps.findLast(step => step.at <= at), next = steps.find(step => step.at > at);
      if (!now) return null;
      const here = drawStep(now, ease(partOfStep(now)), project, W, left, room, tour.time)?.tip ?? home, over = at - now.at - now.lasts;
      const target = next && over > 0 ? drawStep(next, 0, project, W, left, room, tour.time)?.tip : null, tip = target ? mix(here, target, ease(clamp(over / TOUR_HOP))) : here;
      return <div key={lane} className="tour-cursor" data-lane={lane} style={{ transform: `translate(${f(tip.x)}px, ${f(tip.y)}px)`, opacity: next || over < 0.35 ? 1 : 0 }}>
        <svg width="22" height="24" viewBox="0 0 22 24"><path d="M2 1.5l4.6 19 4-6.8 7.9-.9z" fill="currentColor" stroke="var(--ink-edge)" strokeWidth="1.6" strokeLinejoin="round" /></svg>
        <b data-left={tip.x > room - 130 || undefined} style={{ marginTop: i * 3 }}><span>{TOUR_LANES[lane]}</span></b>
      </div>;
    })}
  </>;
}

/** Věty prohlídky v rozhovoru. Najetí nebo klepnutí ukáže v grafu, o čem věta mluví. */
export function TourList({ mentor, id, tour }: { mentor: MentorApi; id: string; tour: MentorTour }) {
  const running = mentor.tour?.id === id ? mentor.tour : null, steps = running ? tour.steps.slice(0, running.said) : tour.steps, { setTourFocus } = mentor;
  useEffect(() => () => setTourFocus(old => (old?.id === id ? null : old)), [id, setTourFocus]);
  return <div className="tour-list">
    {steps.map(step => { const on = mentor.tourFocus?.id === id && mentor.tourFocus.step === step.id; return (
      <button key={step.id} type="button" data-lane={step.lane} data-new={running ? true : undefined} aria-pressed={on} disabled={!!running}
        onPointerEnter={event => { if (event.pointerType === 'mouse') setTourFocus({ id, step: step.id }); }} onPointerLeave={event => { if (event.pointerType === 'mouse') setTourFocus(null); }}
        onClick={() => setTourFocus(old => (old?.id === id && old.step === step.id ? old : { id, step: step.id }))}><i /><span><b>{step.title}.</b> {step.text}</span></button>); })}
    {running ? steps.length < tour.steps.length && <p className="mentor-dim mentor-dots" role="status"><i /><i /><i /><span className="sr-only">Procházím graf</span></p>
      : <button type="button" className="ink-link" onClick={() => mentor.playTour(id, tour)}>Projít znovu</button>}
  </div>;
}
