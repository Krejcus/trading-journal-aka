// Ukázka nového dashboardu: každý obchod je jedna kostka, zobrazení je jen jiné rozestavení kostek.
// Samostatná stránka s vymyšlenými daty, appka ji nepoužívá.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, ArrowRight, Box, Bot, Check, ChevronDown, ChevronLeft, ChevronRight, History, LayoutDashboard, Microscope, Moon, NotebookPen, RadioTower, Sun, X } from 'lucide-react';
import { GlassTabs } from '../../components/liquid-glass/glass-tabs';
import { GlassButton } from '../../components/liquid-glass/glass-button';
import { GlassMenu, GlassMenuContent, GlassMenuRadioGroup, GlassMenuRadioItem, GlassMenuTrigger } from '../../components/liquid-glass/glass-menu';
import { Switch } from '../../components/liquid-glass/controls/Switch';
import { turnTheme, warmThemeTurn } from '../../components/at-glass/themeTurn';
import { ACCOUNTS, DAYS, MONTHS, SETUPS, SLOTS, TRADES, candles, clock, fmt, nTrades, stats, val, type Stats, type Trade, type Unit } from './data';
import { CubeScene, type View } from './scene';
import './dash.css';

type Period = 'w' | 'm' | 'q' | 'y';
/** Co je právě rozsvícené: kterékoli číslo, setup, hodina nebo den. */
type Focus = { id: string; label: string; ts: (all: Trade[], s: Stats) => Trade[] };
const PERIODS: Record<Period, { from: number; label: string; name: string }> = {
  w: { from: Date.UTC(2026, 11, 21), label: 'Týden', name: 'Tento týden' }, m: { from: Date.UTC(2026, 11, 1), label: 'Měsíc', name: 'Prosinec 2026' },
  q: { from: Date.UTC(2026, 9, 1), label: '3 měsíce', name: 'Říjen až prosinec 2026' }, y: { from: 0, label: 'Rok', name: 'Rok 2026' },
};
const NONE = new Set<number>();
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const pct = (v: number) => `${Math.round(v * 100)} %`;
const dec = (v: number) => v.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const upper = (s: string) => s[0].toUpperCase() + s.slice(1);
const tone = (v: number) => (v > 0 ? 'up' : v < 0 ? 'down' : '');

/** Číslo, které k nové hodnotě dojede. */
function Count({ value, format }: { value: number; format: (v: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null), at = useRef(value);
  // Jiná jednotka: číslo nejede od dolarů k R, naskočí rovnou.
  const unit = useRef(format); if (unit.current !== format) { unit.current = format; at.current = value; }
  useEffect(() => {
    const from = at.current, t0 = performance.now(); let raf = 0;
    const step = (now: number) => { const k = REDUCED ? 1 : Math.min(1, Math.max(0, now - t0) / 900), e = 1 - Math.pow(1 - k, 4); at.current = from + (value - from) * e; if (ref.current) ref.current.textContent = format(at.current); if (k < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf);
  }, [value, format]);
  return <span ref={ref}>{format(at.current)}</span>;
}

/** Jedna věta k zobrazení: odpověď, kterou by člověk jinak hledal v grafu. */
function insight(view: View, ts: Trade[], s: Stats, u: Unit, month: number): ReactNode {
  if (!ts.length) return 'V tomhle období není žádný obchod.';
  const sum = (a: Trade[]) => a.reduce((q, t) => q + val(t, u), 0);
  const by = <T,>(keys: T[], f: (k: T) => Trade[]) => keys.map(k => ({ k, ts: f(k), v: sum(f(k)) })).filter(x => x.ts.length).sort((a, b) => b.v - a.v);
  const V = ({ v }: { v: number }) => <b className={tone(v)}>{fmt(v, u)}</b>;
  if (view === 'curve') {
    const ms = by([...new Set(ts.map(t => t.m))], m => ts.filter(t => t.m === m));
    if (ms.length > 2) return <>Nejlepší měsíc byl {MONTHS[ms[0].k]} <V v={ms[0].v} />, nejslabší {MONTHS[ms[ms.length - 1].k]} <V v={ms[ms.length - 1].v} />.</>;
    const ds = by([...new Set(ts.map(t => t.key))], k => ts.filter(t => t.key === k)), d = ds[0].ts[0];
    return <>Nejlepší den byl {DAYS[d.wd]} {d.d}. {d.m + 1}. <V v={ds[0].v} />.</>;
  }
  if (view === 'calendar') {
    const ds = by([...new Set(ts.filter(t => t.m === month).map(t => t.key))], k => ts.filter(t => t.key === k)), g = ds.filter(d => d.v > 0).length, r = ds.filter(d => d.v < 0).length;
    return ds.length ? <>{upper(MONTHS[month])}: v zisku <b className="up">{g}</b>, ve ztrátě <b className="down">{r}</b> {r === 1 ? 'den' : r > 1 && r < 5 ? 'dny' : 'dní'}, celkem <V v={ds.reduce((q, d) => q + d.v, 0)} />.</> : <>{upper(MONTHS[month])} je bez obchodů.</>;
  }
  if (view === 'hours') {
    const hs = by(SLOTS, x => ts.filter(t => t.min >= x && t.min < x + 30)), a = hs[0], b = hs[hs.length - 1];
    return <>Nejvíc ti nese půlhodina od {clock(a.k)} <V v={a.v} />{b.v < 0 ? <>, od {clock(b.k)} to vracíš <V v={b.v} /></> : null}.</>;
  }
  if (view === 'setups') {
    const best = SETUPS.map(k => ({ k, ts: ts.filter(t => t.setup === k) })).filter(x => x.ts.length >= Math.min(5, ts.length / 5)).map(x => ({ ...x, v: x.ts.reduce((q, t) => q + t.r, 0) / x.ts.length })).sort((a, b) => b.v - a.v)[0];
    return best ? <>Nejvíc na jeden obchod dává {best.k}: průměrně <b className={tone(best.v)}>{best.v < 0 ? '−' : '+'}{dec(Math.abs(best.v))} R</b> z {best.ts.length}.</> : 'Na srovnání setupů je tu málo obchodů.';
  }
  if (!s.avgL || !s.avgW) return 'Na rozdělení výsledků je tu málo obchodů.';
  const ratio = s.avgW / -s.avgL;
  return <>Průměrná výhra je <b>{ratio.toLocaleString('cs-CZ', { maximumFractionDigits: 1 })}×</b> větší než průměrná ztráta. Na nulu stačí úspěšnost {pct(1 / (1 + ratio))}.</>;
}

function MiniChart({ t }: { t: Trade }) {
  const { bars, entryAt, exitAt, out } = useMemo(() => candles(t), [t]), W = 320, H = 168, dir = t.side === 'long' ? 1 : -1, sl = t.entry - dir * t.risk, tp = t.entry + dir * t.risk * Math.max(2, Math.ceil(t.r));
  const hi = Math.max(...bars.map(b => b.h), sl, tp), lo = Math.min(...bars.map(b => b.l), sl, tp), y = (p: number) => 8 + ((hi - p) / (hi - lo)) * (H - 16), step = W / bars.length, x0 = (entryAt + 0.5) * step, x1 = (exitAt + 0.5) * step;
  const R = ({ p, cls }: { p: number; cls: string }) => <rect className={cls} x={x0} width={x1 - x0} y={Math.min(y(p), y(t.entry))} height={Math.abs(y(p) - y(t.entry))} />;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mini" role="img" aria-label={`Průběh obchodu, výsledek ${fmt(t.r, 'r')}`}>
      <R p={tp} cls="box-tp" /><R p={sl} cls="box-sl" />
      {bars.map((b, i) => <g key={i} className={b.c >= b.o ? 'c-up' : 'c-down'}><line x1={(i + 0.5) * step} x2={(i + 0.5) * step} y1={y(b.h)} y2={y(b.l)} /><rect x={(i + 0.18) * step} width={step * 0.64} y={y(Math.max(b.o, b.c))} height={Math.max(1, Math.abs(y(b.o) - y(b.c)))} /></g>)}
      <line className="entry" x1={x0} x2={x1} y1={y(t.entry)} y2={y(t.entry)} /><circle className="exit" cx={x1} cy={y(out)} r="3.5" />
    </svg>
  );
}


/** Křivka nebo propad jako malá výplň v kartě. */
function Spark({ values, kind }: { values: number[]; kind: 'up' | 'down' }) {
  const hi = Math.max(0, ...values), lo = Math.min(0, ...values), span = hi - lo || 1, n = Math.max(1, values.length - 1);
  const p = values.map((v, i) => `${((i / n) * 100).toFixed(2)},${(2 + ((hi - v) / span) * 36).toFixed(2)}`), zero = 2 + (hi / span) * 36;
  return <svg className={`spark ${kind}`} viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden><path className="fill" d={`M0,${zero}L${p.join('L')}L100,${zero}Z`} /><path className="line" d={`M${p.join('L')}`} /></svg>;
}
/** Dvě hodnoty proti sobě v jednom pruhu. */
const Split = ({ a, b }: { a: number; b: number }) => !a && !b ? null : <span className="split" aria-hidden><i className="a" style={{ flexGrow: a || 0.001 }} /><i className="b" style={{ flexGrow: b || 0.001 }} /></span>;

const EMPTY = <p className="empty">Žádný obchod v tomhle období.</p>;
function Widget({ title, onOpen, children, className = '', extra }: { title: string; onOpen?: () => void; children: ReactNode; className?: string; extra?: ReactNode }) {
  return <section className={`card ${className}`} aria-label={title}><header><h2>{title}</h2>{extra}{onOpen && <button type="button" className="to3d" onClick={onOpen} aria-label={`${title}: ukázat v kostkách`} title="Ukázat v kostkách"><Box /></button>}</header>{children}</section>;
}

function App() {
  const q = useMemo(() => new URLSearchParams(location.search), []);
  const [view, setView] = useState<View>((q.get('view') as View) || 'curve'), [period, setPeriod] = useState<Period>((q.get('period') as Period) || 'y'), [unit, setUnit] = useState<Unit>(q.get('unit') === 'r' ? 'r' : 'usd');
  const [account, setAccount] = useState('all'), [focus, setFocus] = useState<Focus | null>(null), [without, setWithout] = useState(q.has('without')), [month, setMonth] = useState(11);
  const [open, setOpen] = useState<{ day?: string; trade?: number } | null>(q.has('trade') ? { trade: Number(q.get('trade')) } : null), [theme, setTheme] = useState<'dark' | 'light'>(document.documentElement.classList.contains('light-theme') ? 'light' : 'dark');
  const [rules, setRules] = useState([true, false, false]), [page, setPage] = useState('dash'), [tip, setTip] = useState<{ t: Trade; x: number; y: number } | null>(null), [broken, setBroken] = useState(false);
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), labels = useRef<HTMLDivElement>(null), stage = useRef<HTMLElement>(null), scene = useRef<CubeScene | null>(null);
  const light = theme === 'light';

  const shown = useMemo(() => TRADES.filter(t => t.day >= PERIODS[period].from && (account === 'all' || t.account === account)), [period, account]);
  const all = useMemo(() => stats(shown, unit), [shown, unit]);
  const removed = useMemo(() => (without ? new Set(shown.filter(t => t.off).map(t => t.id)) : NONE), [without, shown]);
  const kept = useMemo(() => shown.filter(t => !removed.has(t.id)), [shown, removed]), s = useMemo(() => stats(kept, unit), [kept, unit]), sr = useMemo(() => stats(kept, 'r'), [kept]);
  const lit = useMemo(() => (open?.day ? new Set(kept.filter(t => t.key === open.day).map(t => t.id)) : focus ? new Set(focus.ts(kept, s).map(t => t.id)) : null), [focus, open, kept, s]);
  const months = useMemo(() => [...new Set(shown.map(t => t.m))], [shown]), selected = open?.trade ?? null, trade = selected === null ? null : TRADES[selected];
  useEffect(() => { if (!months.includes(month)) setMonth(months[months.length - 1] ?? 11); }, [months, month]);
  useEffect(() => { if (trade && !kept.includes(trade)) setOpen(null); }, [kept, trade]);
  useEffect(() => { if (trade) setMonth(trade.m); }, [trade]);

  const light1 = (f: Focus) => { setOpen(null); setFocus(x => (x?.id === f.id ? null : f)); };
  const show = (v: View) => { setView(v); setTip(null); if (innerWidth < 1100) stage.current?.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'start' }); };
  const openTrade = (t: Trade) => { setTip(null); setFocus(null); setOpen({ trade: t.id }); };
  const openDay = (day: string) => { setTip(null); setFocus(null); setOpen(o => (o?.day === day ? null : { day })); };
  const go = (d: number) => { const i = trade ? kept.indexOf(trade) + d : d > 0 ? 0 : kept.length - 1; if (kept[i]) openTrade(kept[i]); };
  const live = useRef({ openTrade, openDay }); live.current = { openTrade, openDay };

  useEffect(() => {
    let c: CubeScene;
    try { c = new CubeScene(host.current!, canvas.current!, labels.current!); } catch { setBroken(true); return; }
    c.onHover = (t, x, y) => setTip(t ? { t, x, y } : null); c.onPick = t => live.current.openTrade(t); c.onDay = day => live.current.openDay(day);
    scene.current = c; (window as unknown as { cubes: CubeScene }).cubes = c;
    return () => { c.dispose(); scene.current = null; };
  }, []);
  const lightRef = useRef(light);
  useEffect(() => {
    scene.current?.set({ view, unit, shown, removed, lit, month, selected, light, padRight: 0 });
    if (lightRef.current !== light) { lightRef.current = light; scene.current?.now(); }
  }, [view, unit, shown, removed, lit, month, selected, light]);
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(null); setFocus(null); } };
    addEventListener('keydown', f); return () => removeEventListener('keydown', f);
  }, []);

  const apply = (t: string) => { document.documentElement.classList.toggle('light-theme', t === 'light'); setTheme(t === 'light' ? 'light' : 'dark'); };
  const lens = light ? 'hl-light' : 'hl-dark', money = useMemo(() => (v: number) => fmt(v, unit), [unit]);
  const curve = useMemo(() => { let c = 0; return [0, ...kept.map(t => (c += val(t, unit)))]; }, [kept, unit]);
  const under = useMemo(() => { let c = 0, p = 0; return [0, ...kept.map(t => { c += val(t, unit); p = Math.max(p, c); return c - p; })]; }, [kept, unit]);
  const sumOf = (a: Trade[]) => a.reduce((x, t) => x + val(t, unit), 0), date = (t: Trade) => `${t.d}. ${t.m + 1}.`;
  const kpi = (f: Focus | null, name: string, value: number, format: (v: number) => string, sub: ReactNode, viz: ReactNode, cls = '') => (
    <button type="button" className={`card kpi ${cls}`} aria-pressed={!!f && focus?.id === f.id} onClick={() => (f ? light1(f) : (setOpen(null), setFocus(null)))}><span className="name">{name}</span><strong>{s.n ? <Count value={value} format={format} /> : <span className="none">bez dat</span>}</strong>{s.n > 0 && <><span className="subline">{sub}</span>{viz}</>}</button>
  );

  const setups = useMemo(() => SETUPS.map(k => { const ts = kept.filter(t => t.setup === k); return { k, ts, v: ts.reduce((x, t) => x + val(t, unit), 0), rate: ts.length ? ts.filter(t => t.r > 0).length / ts.length : 0 }; }).filter(x => x.ts.length).sort((a, b) => b.v - a.v), [kept, unit]);
  const hours = useMemo(() => SLOTS.map(k => { const ts = kept.filter(t => t.min >= k && t.min < k + 30); return { k, ts, v: ts.reduce((x, t) => x + val(t, unit), 0) }; }), [kept, unit]);
  const sMax = Math.max(1e-6, ...setups.map(x => Math.abs(x.v))), hMax = Math.max(1e-6, ...hours.map(x => Math.abs(x.v)));
  const days = useMemo(() => {
    const lead = (new Date(Date.UTC(2026, month, 1)).getUTCDay() + 6) % 7, n = new Date(Date.UTC(2026, month + 1, 0)).getUTCDate(), out: ({ d: number; ts: Trade[]; v: number } | null)[] = [];
    if (lead < 5) for (let i = 0; i < lead; i++) out.push(null);
    for (let d = 1; d <= n; d++) if ((lead + d - 1) % 7 < 5) { const ts = kept.filter(t => t.m === month && t.d === d); out.push({ d, ts, v: ts.reduce((x, t) => x + val(t, unit), 0) }); }
    return out;
  }, [kept, month, unit]);
  const dMax = Math.max(1e-6, ...days.map(d => Math.abs(d?.v ?? 0)));
  const monthNav = (
    <div className="months"><button type="button" aria-label="Předchozí měsíc" disabled={months.indexOf(month) <= 0} onClick={() => { setOpen(null); setMonth(months[months.indexOf(month) - 1]); }}><ChevronLeft /></button><span>{upper(MONTHS[month])}</span><button type="button" aria-label="Další měsíc" disabled={months.indexOf(month) >= months.length - 1} onClick={() => { setOpen(null); setMonth(months[months.indexOf(month) + 1]); }}><ChevronRight /></button></div>
  );
  const dayTrades = open?.day ? kept.filter(t => t.key === open.day) : [], first = dayTrades[0], shownDay = trade ?? first;
  const astra = !all.off.length ? 'Ani jeden obchod mimo plán. Přesně takhle.' : without ? 'Ten samý účet, jen bez obchodů mimo plán.' : all.offSum < 0 ? `Obchody mimo plán tě stály ${fmt(-all.offSum, unit, false)}.` : 'Mimo plán to tentokrát vyšlo. Štěstí, ne systém.';

  return (
    <div className="dash">
      <header className="top">
        <GlassMenu>
          <GlassMenuTrigger aria-label="Vybrat účet" className="acc-btn">{account === 'all' ? 'Všechny účty' : ACCOUNTS.find(a => a.id === account)!.name}<ChevronDown /></GlassMenuTrigger>
          <GlassMenuContent align="start" className="min-w-52">
            <GlassMenuRadioGroup value={account} onValueChange={v => setAccount(String(v))}>
              <GlassMenuRadioItem value="all">Všechny účty</GlassMenuRadioItem>
              {ACCOUNTS.map(a => <GlassMenuRadioItem key={a.id} value={a.id}>{a.name}</GlassMenuRadioItem>)}
            </GlassMenuRadioGroup>
          </GlassMenuContent>
        </GlassMenu>
        <span className="sample">Ukázková data</span>
        <div className="period"><GlassTabs aria-label="Období" size="md" value={period} onValueChange={v => { setOpen(null); setPeriod(v as Period); }} highlightClassName={lens} options={(Object.keys(PERIODS) as Period[]).map(k => ({ value: k, label: PERIODS[k].label }))} /></div>
        <div className="unit"><GlassTabs aria-label="Jednotka" size="md" value={unit} onValueChange={v => setUnit(v as Unit)} highlightClassName={lens} options={[{ value: 'usd', label: '$', 'aria-label': 'Dolary' }, { value: 'r', label: 'R', 'aria-label': 'Násobky rizika' }]} /></div>
        <GlassButton key={theme} aria-label={light ? 'Tmavý vzhled' : 'Světlý vzhled'} className="theme-btn" icon={light ? <Moon /> : <Sun />} onPointerEnter={warmThemeTurn} onClick={e => turnTheme(light ? 'dark' : 'light', e.currentTarget, apply)} />
      </header>

      <main className="grid">
        <h1 className="sr-only">Dashboard, {PERIODS[period].name}</h1>
        <div className="kpis">
          {kpi(null, `Čistý zisk, ${PERIODS[period].name.toLowerCase()}`, s.sum, money, `${nTrades(s.n)}, ${s.days} ${s.days === 1 ? 'den' : s.days > 1 && s.days < 5 ? 'dny' : 'dní'}`, <Spark values={curve} kind={s.sum < 0 ? 'down' : 'up'} />, `net ${tone(s.sum)}`)}
          {kpi({ id: 'rate', label: 'Ziskové obchody', ts: (_, x) => x.wins }, 'Úspěšnost', s.rate * 100, v => `${Math.round(v)} %`, `${s.wins.length} zisk, ${s.losses.length} ztráta`, <Split a={s.wins.length} b={s.losses.length} />)}
          {kpi({ id: 'pf', label: 'Ztrátové obchody', ts: (_, x) => x.losses }, 'Profit factor', s.pf, dec, `${fmt(s.avgW * s.wins.length, unit, false)} proti ${fmt(-s.avgL * s.losses.length, unit, false)}`, <Split a={s.avgW * s.wins.length} b={-s.avgL * s.losses.length} />)}
          {kpi({ id: 'big', label: 'Obchody nad 2 R', ts: a => a.filter(t => t.r >= 2) }, 'Průměr na obchod', s.n ? sr.sum / s.n : 0, v => `${v < 0 ? '−' : '+'}${dec(Math.abs(v))} R`, `výhra ${dec(sr.avgW)}, ztráta ${dec(-sr.avgL)}`, <Split a={sr.avgW} b={-sr.avgL} />)}
          {kpi({ id: 'dd', label: 'Nejhorší propad', ts: (_, x) => x.ddT }, 'Nejhorší propad', -s.dd, money, s.ddT.length ? `${date(s.ddT[0])} až ${date(s.ddT[s.ddT.length - 1])}` : 'žádný', <Spark values={under} kind="down" />)}
          <div className="card kpi off" data-on={focus?.id === 'off' || undefined}>
            <button type="button" className="hit" aria-label="Rozsvítit obchody mimo plán" aria-pressed={focus?.id === 'off'} disabled={without || !all.off.length} onClick={() => light1({ id: 'off', label: 'Mimo plán', ts: a => a.filter(t => t.off) })} />
            <span className="name">Mimo plán, {nTrades(all.off.length)}</span><strong><Count value={all.offSum} format={money} /></strong>
            <span className="sw"><Switch size="sm" theme={theme} checked={without} color={light ? '#0a7d56' : '#1f9e76'} disabled={!all.off.length} label="Bez nich" onChange={v => { setOpen(null); setFocus(null); setWithout(v); }} /></span>
          </div>
        </div>

        <section className="card stage" aria-label="Obchody v kostkách" ref={stage}>
          <div className="stage-top">
            <div className="tabs-scroll"><GlassTabs aria-label="Zobrazení" size="md" value={view} onValueChange={v => { setView(v as View); setTip(null); }} highlightClassName={lens}
              options={[{ value: 'curve', label: 'Křivka' }, { value: 'calendar', label: 'Kalendář' }, { value: 'hours', label: 'Hodiny' }, { value: 'setups', label: 'Setupy' }, { value: 'r', label: 'Výsledky' }]} /></div>
            {view === 'calendar' ? monthNav : null}
            <p className="insight">{focus && lit ? <><b>{focus.label}</b>, {nTrades(lit.size)} <button type="button" onClick={() => setFocus(null)}>Zrušit</button></> : insight(view, kept, s, unit, month)}</p>
          </div>
          <div className="scene" ref={host} tabIndex={0} role="application" aria-label="Kostky obchodů. Šipkami procházíš obchody." onKeyDown={e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); go(e.key === 'ArrowRight' ? 1 : -1); } }}>
            <canvas ref={canvas} /><div className="labels" ref={labels} aria-hidden />
            {broken && <p className="broken">Tenhle prohlížeč neumí zobrazit 3D. Ostatní widgety fungují dál.</p>}
            {tip && <div className="tip" style={{ left: Math.min(Math.max(tip.x, 100), (host.current?.clientWidth ?? 0) - 100), top: Math.max(tip.y, 56) }}><b className={tone(tip.t.r)}>{fmt(val(tip.t, unit), unit)}</b><span>{date(tip.t)} v {clock(tip.t.min)}</span><span>{tip.t.setup}</span></div>}
          </div>
        </section>

        <div className="side">
          {open && shownDay ? (
            <aside className="card detail" key={open.day ?? 'trade'} aria-label={trade ? 'Detail obchodu' : 'Obchody dne'}>
              <header><h2>{upper(DAYS[shownDay.wd])} {date(shownDay)}{trade ? ` v ${clock(trade.min)}` : ''}</h2><button type="button" className="to3d" aria-label="Zavřít" onClick={() => setOpen(null)}><X /></button></header>
              {trade ? <>
                <p className="res"><b className={tone(trade.r)}>{fmt(trade.usd, 'usd')}</b><span>{fmt(trade.r, 'r')}</span>{trade.off && <em>Mimo plán</em>}</p>
                <MiniChart t={trade} />
                <dl><div><dt>Směr</dt><dd>{trade.side === 'long' ? 'Long' : 'Short'}</dd></div><div><dt>Setup</dt><dd>{trade.setup}</dd></div><div><dt>Trvání</dt><dd>{trade.hold} min</dd></div><div><dt>Účet</dt><dd>{ACCOUNTS.find(a => a.id === trade.account)!.name}</dd></div></dl>
                <p className="note">{trade.note}</p>
                <div className="nav"><button type="button" onClick={() => go(-1)} disabled={kept.indexOf(trade) <= 0}><ArrowLeft />Předchozí</button><button type="button" onClick={() => go(1)} disabled={kept.indexOf(trade) >= kept.length - 1}>Další<ArrowRight /></button></div>
              </> : <>
                <p className="res"><b className={tone(sumOf(dayTrades))}>{fmt(sumOf(dayTrades), unit)}</b><span>{nTrades(dayTrades.length)}</span></p>
                <ul className="rows">{dayTrades.map(t => <li key={t.id}><button type="button" onClick={() => openTrade(t)}><span className="when">{clock(t.min)}</span><span>{t.setup}{t.off && <em>Mimo plán</em>}</span><b className={tone(t.r)}>{fmt(val(t, unit), unit)}</b></button></li>)}</ul>
              </>}
            </aside>
          ) : <>
            <Widget title="Rezerva do limitu ztráty">
              {ACCOUNTS.map(a => <button type="button" key={a.id} className="acc" aria-pressed={account === a.id} onClick={() => setAccount(x => (x === a.id ? 'all' : a.id))}><span>{a.name}</span><b>{fmt(a.room, 'usd', false)}</b><i className={a.room / a.max < 0.35 ? 'low' : ''}><u style={{ width: `${(a.room / a.max) * 100}%` }} /></i></button>)}
            </Widget>
            <Widget title="Dnešní pravidla" className="grow" extra={<span className="count">{rules.filter(Boolean).length} ze 3</span>}>
              {['Nejvýš dva obchody', 'Po ztrátě 15 minut bez grafu', 'Bez změny struktury nevstupuju'].map((r, i) => <button type="button" role="checkbox" aria-checked={rules[i]} key={r} className="rule" onClick={() => setRules(x => x.map((v, j) => (j === i ? !v : v)))}><span className="tick"><Check /></span>{r}</button>)}
              <p className="note astra" key={astra}>{astra}</p>
            </Widget>
          </>}
        </div>

        <Widget title="Kalendář" className="w-cal" extra={monthNav} onOpen={() => show('calendar')}>
          <div className="cal">{['po', 'út', 'st', 'čt', 'pá'].map(d => <span key={d} className="dow">{d}</span>)}
            {days.map((d, i) => d ? <button type="button" key={i} disabled={!d.ts.length} aria-pressed={open?.day === `${month}-${d.d}`} className={`cell ${d.ts.length ? tone(d.v) : ''}`} style={{ '--a': d.ts.length ? 0.14 + 0.5 * (Math.abs(d.v) / dMax) : 0 } as React.CSSProperties} onClick={() => openDay(`${month}-${d.d}`)} aria-label={`${d.d}. ${month + 1}.${d.ts.length ? ` ${fmt(d.v, unit)}` : ''}`}>{d.d}</button> : <span key={i} />)}
          </div>
        </Widget>
        <Widget title="Setupy" onOpen={() => show('setups')}>
          <div className="setups">{!setups.length && EMPTY}{setups.map(x => <button type="button" key={x.k} aria-pressed={focus?.id === `s-${x.k}`} onClick={() => light1({ id: `s-${x.k}`, label: x.k, ts: a => a.filter(t => t.setup === x.k) })}><span>{x.k}</span><small>{x.ts.length}×, {pct(x.rate)}</small><b className={tone(x.v)}>{fmt(x.v, unit)}</b><i><u className={tone(x.v)} style={{ transform: `scaleX(${Math.abs(x.v) / sMax})` }} /></i></button>)}</div>
        </Widget>
        <Widget title="Hodiny" onOpen={() => show('hours')}>
          <div className="hours">{hours.map(x => <button type="button" key={x.k} disabled={!x.ts.length} aria-label={`Od ${clock(x.k)}: ${fmt(x.v, unit)}`} title={fmt(x.v, unit)} aria-pressed={focus?.id === `h-${x.k}`} onClick={() => light1({ id: `h-${x.k}`, label: `Od ${clock(x.k)} do ${clock(x.k + 30)}`, ts: a => a.filter(t => t.min >= x.k && t.min < x.k + 30) })}><span className="half"><i className="up" style={{ transform: `scaleY(${Math.max(0, x.v) / hMax})` }} /></span><span className="half low"><i className="down" style={{ transform: `scaleY(${Math.max(0, -x.v) / hMax})` }} /></span><span className="hr">{clock(x.k)}</span></button>)}</div>
        </Widget>
        <Widget title="Poslední obchody">
          {!kept.length && EMPTY}<ul className="rows">{kept.slice(-6).reverse().map(t => <li key={t.id}><button type="button" aria-pressed={selected === t.id} onClick={() => openTrade(t)}><span className="when">{date(t)}</span><span>{t.setup}</span><b className={tone(t.r)}>{fmt(val(t, unit), unit)}</b></button></li>)}</ul>
        </Widget>
      </main>

      <nav className="dock" aria-label="Hlavní navigace">
        {page !== 'dash' && <p role="status">V ukázce je hotový jen dashboard.</p>}
        <span className="dock-in"><GlassTabs aria-label="Navigace" size="lg" value={page} onValueChange={v => { setPage(v); if (v !== 'dash') setTimeout(() => setPage('dash'), 1500); }} className="!bg-transparent" highlightClassName={lens}
          options={([['dash', 'Dashboard', <LayoutDashboard />], ['hist', 'Historie', <History />], ['diary', 'Deník', <NotebookPen />], ['live', 'LIVE', <RadioTower />], ['lab', 'Lab', <Microscope />], ['ai', 'AI Coach', <Bot />]] as [string, string, ReactNode][]).map(([value, l, icon]) => ({ value, icon, 'aria-label': l, label: value === page ? l : '' }))} /></span>
      </nav>
    </div>
  );
}

const saved = new URLSearchParams(location.search).get('theme') ?? document.documentElement.dataset.theme;
document.documentElement.classList.toggle('light-theme', saved === 'light' || (!saved && matchMedia('(prefers-color-scheme: light)').matches));
createRoot(document.getElementById('root')!).render(<App />);
