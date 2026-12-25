// Equity křivka ve stylu vznášejícího se kalendáře: stejné dlaždice, stíny a naklápění, každý obchod zůstává na svém místě.
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Trade } from '../dash-3d/data';
import { START, usd } from './equity';

export type FloatView = 'line' | 'tiles' | 'panes';
const SHORT = ['led', 'úno', 'bře', 'dub', 'kvě', 'čvn', 'čvc', 'srp', 'zář', 'říj', 'lis', 'pro'];
const LEVELS = [50000, 60000, 70000];
type Month = { m: number; a: number; b: number; sum: number };

export function FloatEquity({ ts, eq, view, onTip, onPick }: { ts: Trade[]; eq: number[]; view: FloatView; onTip: (i: number | null, x: number, y: number) => void; onPick: (i: number) => void }) {
  const ref = useRef<HTMLDivElement>(null), [{ w, h }, setSize] = useState({ w: 0, h: 0 }), [hot, setHot] = useState<number | null>(null);
  useLayoutEffect(() => { const el = ref.current!, f = () => setSize({ w: el.clientWidth, h: el.clientHeight }); f(); const o = new ResizeObserver(f); o.observe(el); return () => o.disconnect(); }, []);
  const months = useMemo(() => { const out: Month[] = []; ts.forEach((t, i) => { const l = out[out.length - 1]; if (l?.m === t.m) { l.b = i + 1; l.sum += t.usd; } else out.push({ m: t.m, a: i, b: i + 1, sum: t.usd }); }); return out; }, [ts]);
  const lo = Math.min(...eq) - 2600, hi = Math.max(...eq) + 1300, X = (i: number) => 8 + (i / ts.length) * (w - 16), Y = (v: number) => ((hi - v) / (hi - lo)) * h, zero = Y(START);
  const pts = (a: number, b: number, l = 0, r = 0) => eq.slice(a, b + 1).map((v, j, s) => `${(X(a + j) + (j === 0 ? l : j === s.length - 1 ? -r : 0)).toFixed(1)},${Y(v).toFixed(1)}`).join('L');
  const at = (e: React.PointerEvent | React.MouseEvent) => { const b = ref.current!.getBoundingClientRect(); return Math.max(0, Math.min(ts.length - 1, Math.round((((e.clientX - b.left) / b.width) * w - 8) / ((w - 16) / ts.length)) - 1)); };
  const move = (e: React.PointerEvent) => {
    const el = ref.current!, b = el.getBoundingClientRect(), o = el.offsetParent!.getBoundingClientRect(), i = at(e); el.style.setProperty('--ry', `${((e.clientX - b.left) / b.width - 0.5) * 5}deg`); el.style.setProperty('--rx', `${-((e.clientY - b.top) / b.height - 0.5) * 6}deg`);
    setHot(i); onTip(i, b.left - o.left + (X(i + 1) / w) * b.width, b.top - o.top + (Y(eq[i + 1]) / h) * b.height);
  };
  const leave = () => { const el = ref.current; el?.style.removeProperty('--ry'); el?.style.removeProperty('--rx'); setHot(null); onTip(null, 0, 0); };
  const max = Math.max(...months.map(m => Math.abs(m.sum))), z = (s: number) => Math.sign(s) * (6 + 16 * (Math.abs(s) / max)), skip = w < 420 ? 2 : 1, n = ts.length;
  const box = { viewBox: `0 0 ${w} ${h}`, width: w, height: h, 'aria-hidden': true } as const, st = (d: number, i = 0) => ({ '--z': `${d.toFixed(1)}px`, '--i': i }) as CSSProperties;
  return <div className={`feq ${view}`} ref={ref} onPointerMove={move} onPointerLeave={leave} onPointerCancel={leave} onClick={e => onPick(hot ?? at(e))}>
    <div className="fspace">{w > 0 && <>
      <div className="plate" />
      <svg {...box} className="fl" style={st(-25)}><defs>
        <linearGradient id="fq-ln" x1="0" y1="0" x2="0" y2={h} gradientUnits="userSpaceOnUse"><stop offset={zero / h} className="lu" /><stop offset={zero / h} className="ld" /></linearGradient>
        <linearGradient id="fq-ar" x1="0" y1="0" x2="0" y2={h} gradientUnits="userSpaceOnUse"><stop offset="0" className="au" /><stop offset="1" className="av" /></linearGradient>
        <linearGradient id="fq-up" x1="0" y1="0" x2=".5" y2="1"><stop offset="0" className="tu1" /><stop offset="1" className="tu2" /></linearGradient><linearGradient id="fq-dn" x1="0" y1="0" x2=".5" y2="1"><stop offset="0" className="td1" /><stop offset="1" className="td2" /></linearGradient></defs>
        {LEVELS.map(v => <line key={v} x1="0" x2={w} y1={Y(v)} y2={Y(v)} className={v === START ? 'gz' : 'gl'} />)}</svg>
      {LEVELS.map(v => <span key={v} className="fy" style={{ top: Y(v) }}>${v / 1000}k</span>)}
      {months.map((m, i) => i % skip === 0 && X(m.b) - X(m.a) >= (skip > 1 ? 9 : 24) && <span key={m.m} className="fm" style={{ left: view === 'line' ? X(m.a) + 10 : (X(m.a) + X(m.b)) / 2 }}>{SHORT[m.m]}</span>)}

      {view === 'line' && <>
        <svg {...box} className="fl fpane up" style={st(18)}><path d={`M${X(0)},${h - 20}L${pts(0, n)}L${X(n)},${h - 20}Q${X(n)},${h - 12} ${X(n) - 8},${h - 12}L${X(0) + 8},${h - 12}Q${X(0)},${h - 12} ${X(0)},${h - 20}Z`} fill="url(#fq-ar)" /></svg></>}
      {view === 'tiles' && months.map((m, i) => { const v = eq.slice(m.a, m.b + 1), t = Y(Math.max(...v)) - 9, b = Y(Math.min(...v)) + 9, H = Math.max(34, b - t), L = X(m.a) + 2, W = X(m.b) - X(m.a) - 4;
        return <div key={m.m} className={`ftile ${m.sum >= 0 ? 'up' : 'down'}`} style={{ ...st(z(m.sum), i), left: L, width: W, top: (t + b) / 2 - H / 2, height: H }} />; })}
      {view === 'panes' && months.map((m, i) => { const L = X(m.a), W = X(m.b) - L, f = h - 6, r = Math.min(7, W / 3);
        return <svg key={m.m} viewBox={`${L} 0 ${W} ${h}`} width={W} height={h} className={`fl fpane ${m.sum >= 0 ? 'up' : 'down'}`} style={{ ...st(z(m.sum), i), left: L }} aria-hidden><path d={`M${L + 2},${f - r}L${pts(m.a, m.b, 2, 2)}L${L + W - 2},${f - r}Q${L + W - 2},${f} ${L + W - 2 - r},${f}L${L + 2 + r},${f}Q${L + 2},${f} ${L + 2},${f - r}Z`} fill={`url(#fq-${m.sum >= 0 ? 'up' : 'dn'})`} /></svg>; })}
      {view !== 'panes' && <svg {...box} className={`fl fline ${view}`} style={st(28)}><path d={`M${pts(0, n)}`} pathLength={1} /></svg>}
      {view !== 'line' && w > 420 && months.map((m, i) => { if (X(m.b) - X(m.a) < 34) return null; const v = eq.slice(m.a, m.b + 1); return <b key={m.m} className={`fsum ${m.sum >= 0 ? 'up' : 'down'}`} style={{ ...st(30, i), left: (X(m.a) + X(m.b)) / 2, top: view === 'tiles' ? Math.max(-12, Y(Math.max(...v)) - 22) : h - 20 }}>{m.sum < 0 ? '-' : '+'}{(Math.abs(m.sum) / 1000).toFixed(1)}k</b>; })}
      {(view === 'line' || hot !== null) && <i className="fdot" style={{ ...st(34), left: X(hot === null ? n : hot + 1), top: Y(eq[hot === null ? n : hot + 1]) }} />}
      <b className="fend" style={{ ...st(34), top: Y(eq[n]) }}>{usd(eq[n], false)}</b></>}
    </div></div>;
}
