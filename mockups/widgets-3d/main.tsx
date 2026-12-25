// Návrhy 3D podoby equity křivky a kalendáře v dnešním rozložení dashboardu. Samostatná stránka s vymyšlenými daty.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, ChevronLeft, ChevronRight, LayoutGrid, Moon, Sun, X } from 'lucide-react';
import { GlassTabs } from '../../components/liquid-glass/glass-tabs';
import { GlassButton } from '../../components/liquid-glass/glass-button';
import { turnTheme, warmThemeTurn } from '../../components/at-glass/themeTurn';
import { MONTHS, TRADES, clock, stats, type Trade } from '../dash-3d/data';
import { EquityStage, START, usd, type EquityView } from './equity';
import { CalendarStage, monthWeeks, short, type CalendarView, type Day, type Week } from './calendar';
import { FloatEquity, type FloatView } from './float-equity';
import type { Stage } from './stage';
import './widgets.css';

type E = 'today' | 'blocks' | 'ribbon' | FloatView; type C = 'today' | CalendarView | 'float';
const EQ: [E, string, string][] = [
  ['today', 'Dnes', 'Tak to máš v appce teď.'],
  ['blocks', 'Reliéf', 'Každý obchod je dílek. Zelený křivku zvedne, červený ji srazí.'],
  ['ribbon', 'Stuha', 'Nejblíž dnešku: stejná čára, jen má hloubku a hmotu.'],
  ['line', 'Vznášení', 'Tvoje křivka se vznáší nad kartou a vrhá na ni stín.'],
  ['tiles', 'Dlaždice', 'Každý měsíc je dlaždice jako v kalendáři. Ziskový vystupuje, ztrátový ustupuje.'],
  ['panes', 'Panely', 'Plocha pod křivkou rozřezaná na měsíce, které se vznášejí podle výsledku.'],
];
const CAL: [C, string, string][] = [
  ['today', 'Dnes', 'Tak to máš v appce teď.'],
  ['wells', 'Hory a doly', 'Zisk se zvedá nad mřížku, ztráta je propadlá pod ni.'],
  ['float', 'Vznášení', 'Pohled zepředu jako dnes. Zisk vystupuje k tobě, ztráta ustupuje.'],
];
const date = (t: Trade) => `${t.d}. ${t.m + 1}. ${clock(t.min)}`;
const tone = (v: number) => (v > 0 ? 'up' : v < 0 ? 'down' : '');

function useStage<T extends Stage>(make: (h: HTMLElement, c: HTMLCanvasElement, l: HTMLElement) => T, on: boolean) {
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), labels = useRef<HTMLDivElement>(null), [stage, setStage] = useState<T | null>(null), [broken, setBroken] = useState(false);
  useEffect(() => { if (!on) return; let s: T; try { s = make(host.current!, canvas.current!, labels.current!); } catch { setBroken(true); return; } setStage(s); return () => { s.dispose(); setStage(null); }; }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
  return { stage, el: <><canvas ref={canvas} /><div ref={labels} className="labels" aria-hidden />{broken && <p className="broken">Tenhle prohlížeč neumí zobrazit 3D.</p>}</>, host };
}
const Tip = ({ t, x, y, w, eq }: { t: Trade; x: number; y: number; w: number; eq: number }) => <div className="tip" style={{ left: Math.min(Math.max(x, 86), w - 86), top: Math.max(y, 92) }}><small>{date(t)}</small><span>Zůstatek <b>{usd(eq, false)}</b></span><span>Obchod <b className={tone(t.usd)}>{usd(t.usd)}</b></span></div>;

function FlatEquity({ ts, eq, onTip, onPick }: { ts: Trade[]; eq: number[]; onTip: (i: number | null, x: number, y: number) => void; onPick: (i: number) => void }) {
  const ref = useRef<HTMLDivElement>(null), lo = Math.min(...eq) - 2000, hi = Math.max(...eq), X = (i: number) => (i / (eq.length - 1)) * 100, Y = (v: number) => ((hi - v) / (hi - lo)) * 100, zero = Y(START), d = eq.map((v, i) => `${X(i).toFixed(2)},${Y(v).toFixed(2)}`).join('L');
  const at = (e: React.PointerEvent) => { const b = ref.current!.getBoundingClientRect(), i = Math.max(0, Math.min(ts.length - 1, Math.round(((e.clientX - b.left) / b.width) * ts.length) - 1)); onTip(i, b.left - ref.current!.parentElement!.getBoundingClientRect().left + (X(i + 1) / 100) * b.width, 10 + (Y(eq[i + 1]) / 100) * b.height); return i; };
  return <div className="flat"><div className="ax">{[50000, 60000, 70000].map(v => <span key={v} style={{ top: `${Y(v)}%` }}>${v / 1000}k</span>)}</div><div className="plot" ref={ref} onPointerMove={at} onPointerLeave={() => onTip(null, 0, 0)} onClick={e => onPick(at(e as unknown as React.PointerEvent))}>
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden><defs><linearGradient id="fl" x1="0" y1="0" x2="0" y2={100} gradientUnits="userSpaceOnUse"><stop offset={`${zero}%`} className="su" /><stop offset={`${zero}%`} className="sd" /></linearGradient><linearGradient id="fa" x1="0" y1="0" x2="0" y2={100} gradientUnits="userSpaceOnUse"><stop offset="0" className="su" stopOpacity=".28" /><stop offset={`${zero}%`} className="su" stopOpacity=".03" /><stop offset={`${zero}%`} className="sd" stopOpacity=".1" /><stop offset="1" className="sd" stopOpacity=".25" /></linearGradient></defs><path d={`M0,${zero}L${d}L100,${zero}Z`} fill="url(#fa)" /><line x1="0" x2="100" y1={zero} y2={zero} className="zero" /><path d={`M${d}`} className="ln" stroke="url(#fl)" /></svg></div></div>;
}

function FlatCalendar({ weeks, float, onPick }: { weeks: Week[]; float: boolean; onPick: (d: Day) => void }) {
  const ref = useRef<HTMLDivElement>(null), max = Math.max(1, ...weeks.flatMap(w => w.days.map(d => Math.abs(d?.sum ?? 0)))), small = innerWidth < 640;
  const tilt = (e: React.PointerEvent) => { const el = ref.current; if (!el || !float) return; const b = el.getBoundingClientRect(); el.style.setProperty('--ry', `${((e.clientX - b.left) / b.width - 0.5) * 5}deg`); el.style.setProperty('--rx', `${-((e.clientY - b.top) / b.height - 0.5) * 6}deg`); };
  const rest = () => { ref.current?.style.removeProperty('--ry'); ref.current?.style.removeProperty('--rx'); };
  return <div className={`cal ${float ? 'float' : ''}`} ref={ref} onPointerMove={tilt} onPointerLeave={rest} onPointerCancel={rest}><div className="dows">{['Po', 'Út', 'St', 'Čt', 'Pá', 'Týden'].map(d => <span key={d}>{d}</span>)}</div>
    <div className="space">{weeks.map((w, r) => <div className="wk" key={r}>{w.days.map((d, i) => d ? <button type="button" key={i} disabled={!d.ts.length} onClick={() => onPick(d)} className={`cell ${d.ts.length ? tone(d.sum) : ''}`} style={{ '--z': d.ts.length ? `${Math.sign(d.sum) * (6 + 16 * (Math.abs(d.sum) / max))}px` : '0px', '--i': i + r } as CSSProperties}><i>{d.d}</i>{d.ts.length > 0 && <b>{!d.sum ? '$0' : small ? short(d.sum) : usd(d.sum)}</b>}</button> : <span key={i} />)}<div className={`cell sum ${tone(w.sum)}`}><em>T{r + 1}</em><b>{w.n ? short(w.sum) : '$0'}</b></div></div>)}</div></div>;
}

function Detail({ title, ts, onClose }: { title: string; ts: Trade[]; onClose: () => void }) {
  return <aside className="detail" aria-label={title}><header><h3>{title}</h3><b className={tone(ts.reduce((s, t) => s + t.usd, 0))}>{usd(ts.reduce((s, t) => s + t.usd, 0))}</b><button type="button" onClick={onClose} aria-label="Zavřít"><X /></button></header>{ts.map(t => <p key={t.id}><span>{clock(t.min)}</span><span>{t.side === 'long' ? 'Long' : 'Short'}, {t.setup}{t.off && <em>Mimo plán</em>}</span><b className={tone(t.usd)}>{usd(t.usd)}</b></p>)}</aside>;
}
const Gauge = ({ a }: { a: number }) => <svg viewBox="0 0 60 32" className="gauge" aria-hidden><path d="M6 30A24 24 0 0 1 54 30" className="g2" pathLength={100} /><path d="M6 30A24 24 0 0 1 54 30" className="g1" pathLength={100} strokeDasharray={`${a * 100} 100`} /></svg>;

function App() {
  const q = useMemo(() => new URLSearchParams(location.search), []), [ev, setEv] = useState<E>((q.get('e') as E) || 'line'), [cv, setCv] = useState<C>((q.get('c') as C) || 'float'), [month, setMonth] = useState(11);
  const [theme, setTheme] = useState<'dark' | 'light'>(document.documentElement.classList.contains('light-theme') ? 'light' : 'dark'), light = theme === 'light', [tip, setTip] = useState<{ i: number; x: number; y: number } | null>(null), [trade, setTrade] = useState<Trade | null>(null), [day, setDay] = useState<Day | null>(null);
  const s = useMemo(() => stats(TRADES, 'usd'), []), eq = useMemo(() => { const e = [START]; for (const t of TRADES) e.push(e[e.length - 1] + t.usd); return e; }, []), weeks = useMemo(() => monthWeeks(TRADES, month), [month]), sum = weeks.reduce((a, w) => a + w.sum, 0), greens = useMemo(() => { const m = new Map<string, number>(); for (const t of TRADES) m.set(t.key, (m.get(t.key) ?? 0) + t.usd); const v = [...m.values()]; return [v.filter(x => x > 0).length, v.filter(x => x < 0).length]; }, []);
  const e3 = ev === 'blocks' || ev === 'ribbon', f3 = ev === 'line' || ev === 'tiles' || ev === 'panes', c3 = cv !== 'today' && cv !== 'float', es = useStage((h, c, l) => new EquityStage(h, c, l), e3), cs = useStage((h, c, l) => new CalendarStage(h, c, l), c3);
  const bodyRef = useRef<HTMLDivElement>(null);
  const onTip = (i: number | null, x: number, y: number) => setTip(i === null ? null : { i, x, y });
  useEffect(() => { if (!es.stage || !e3) return; es.stage.onHover = onTip; es.stage.onPick = i => { setTip(null); setTrade(TRADES[i]); }; es.stage.set(TRADES, ev as EquityView, light); }, [es.stage, ev, light, e3]);
  useEffect(() => { if (!cs.stage || !c3) return; cs.stage.onPick = d => setDay(d); cs.stage.set(weeks, cv as CalendarView, light); }, [cs.stage, cv, weeks, light, c3]);
  (window as unknown as { st: unknown }).st = { e: es.stage, c: cs.stage };
  const apply = (t: string) => { document.documentElement.classList.toggle('light-theme', t === 'light'); setTheme(t === 'light' ? 'light' : 'dark'); }, lens = light ? 'hl-light' : 'hl-dark';
  const tabs = <T extends string>(label: string, list: [T, string, string][], v: T, set: (v: T) => void) => <div className="pickrow"><div className="scroll"><GlassTabs aria-label={label} size="md" value={v} onValueChange={x => set(x as T)} highlightClassName={lens} options={list.map(([value, l]) => ({ value, label: l }))} /></div><p>{list.find(x => x[0] === v)![2]}</p></div>;
  const kpi = (name: string, value: string, extra?: ReactNode, cls = '') => <div className="kpi"><span>{name}</span><strong className={cls}>{value}</strong>{extra}</div>;
  return <div className="page">
    <header className="head"><h1>Dashboard</h1><span>Ukázková data</span><GlassButton key={theme} aria-label={light ? 'Tmavý vzhled' : 'Světlý vzhled'} className="theme-btn" icon={light ? <Moon /> : <Sun />} onPointerEnter={warmThemeTurn} onClick={e => turnTheme(light ? 'dark' : 'light', e.currentTarget, apply)} /></header>
    <div className="kpis">
      {kpi('Net P&L', usd(s.sum), <small>{s.n} obchodů</small>)}{kpi('Trade win %', `${(s.rate * 100).toFixed(1)}%`, <><Gauge a={s.wins.length / (s.wins.length + s.losses.length)} /><small><b className="up">{s.wins.length}</b> <b className="down">{s.losses.length}</b></small></>)}
      {kpi('Profit Factor', s.pf.toFixed(2), <span className="bar"><i style={{ flexGrow: s.pf }} /><u style={{ flexGrow: 1 }} /></span>)}{kpi('Day win %', `${((greens[0] / (greens[0] + greens[1])) * 100).toFixed(1)}%`, <><Gauge a={greens[0] / (greens[0] + greens[1])} /><small><b className="up">{greens[0]}</b> <b className="down">{greens[1]}</b></small></>)}
      {kpi('Max Drawdown', usd(-s.dd))}{kpi('Avg win/loss', (s.avgW / -s.avgL).toFixed(2), <><span className="bar"><i style={{ flexGrow: s.avgW }} /><u style={{ flexGrow: -s.avgL }} /></span><small><b className="up">{usd(s.avgW)}</b> <b className="down">{usd(s.avgL)}</b></small></>)}
    </div>
    <main className="two">
      <section>{tabs('Podoba equity křivky', EQ, ev, v => { setTip(null); setTrade(null); setEv(v); })}
        <div className="card"><div className="ch"><h2><Activity />Equity křivka</h2></div>
          <div className="body" ref={bodyRef}>{e3 ? <div className="view" ref={es.host} key="3d">{es.el}</div> : f3 ? <FloatEquity key={ev} ts={TRADES} eq={eq} view={ev} onTip={onTip} onPick={i => { setTip(null); setTrade(TRADES[i]); }} /> : <FlatEquity ts={TRADES} eq={eq} onTip={onTip} onPick={i => { setTip(null); setTrade(TRADES[i]); }} />}{tip && <Tip t={TRADES[tip.i]} eq={eq[tip.i + 1]} x={tip.x} y={tip.y} w={bodyRef.current?.clientWidth || 340} />}</div>
          {trade && <Detail title={`Obchod ${date(trade)}`} ts={[trade]} onClose={() => setTrade(null)} />}</div></section>
      <section>{tabs('Podoba kalendáře', CAL, cv, v => { setDay(null); setCv(v); })}
        <div className="card"><div className="ch cal-h"><div><h2><LayoutGrid />Obchodní kalendář</h2><div className="mon"><button type="button" aria-label="Předchozí měsíc" disabled={month === 0} onClick={() => { setDay(null); setMonth(m => m - 1); }}><ChevronLeft /></button><strong>{MONTHS[month]} 2026</strong><button type="button" aria-label="Další měsíc" disabled={month === 11} onClick={() => { setDay(null); setMonth(m => m + 1); }}><ChevronRight /></button></div></div><div className="mp"><span>Měsíční P&amp;L</span><b className={tone(sum)}>{usd(sum)}</b></div></div>
          <div className="body">{c3 ? <div className="view" ref={cs.host} key="3d">{cs.el}</div> : <FlatCalendar key={cv + month} weeks={weeks} float={cv === 'float'} onPick={setDay} />}</div>
          {day && <Detail title={`${day.d}. ${month + 1}. 2026`} ts={day.ts} onClose={() => setDay(null)} />}</div></section>
    </main>
  </div>;
}
const saved = new URLSearchParams(location.search).get('theme') ?? document.documentElement.dataset.theme;
document.documentElement.classList.toggle('light-theme', saved === 'light');
createRoot(document.getElementById('root')!).render(<App />);
