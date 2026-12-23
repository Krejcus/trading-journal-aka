// Ukázka nového dashboardu: každý obchod je jedna kostka, zobrazení je jen jiné rozestavení kostek.
// Samostatná stránka s vymyšlenými daty, appka ji nepoužívá.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, ArrowRight, Bot, Check, ChevronDown, ChevronLeft, ChevronRight, History, LayoutDashboard, Microscope, Moon, NotebookPen, RadioTower, Sun, X } from 'lucide-react';
import { GlassTabs } from '../../components/liquid-glass/glass-tabs';
import { GlassButton } from '../../components/liquid-glass/glass-button';
import { GlassMenu, GlassMenuContent, GlassMenuRadioGroup, GlassMenuRadioItem, GlassMenuTrigger } from '../../components/liquid-glass/glass-menu';
import { turnTheme, warmThemeTurn } from '../../components/at-glass/themeTurn';
import { ACCOUNTS, DAYS, MONTHS, SETUPS, SLOTS, TRADES, candles, clock, fmt, nTrades, stats, val, type Stats, type Trade, type Unit } from './data';
import { CubeScene, type View } from './scene';
import './dash.css';

type Period = 'w' | 'm' | 'q' | 'y';
type Metric = 'rate' | 'pf' | 'win' | 'loss' | 'dd' | 'streak' | 'off';
const PERIODS: Record<Period, { from: number; label: string; name: string }> = {
  w: { from: Date.UTC(2026, 11, 21), label: 'Týden', name: 'Tento týden' }, m: { from: Date.UTC(2026, 11, 1), label: 'Měsíc', name: 'Prosinec 2026' },
  q: { from: Date.UTC(2026, 9, 1), label: '3 měsíce', name: 'Říjen až prosinec 2026' }, y: { from: 0, label: 'Rok', name: 'Rok 2026' },
};
const NAMES: Record<Metric, string> = { rate: 'Ziskové obchody', pf: 'Ziskové obchody', win: 'Ziskové obchody', loss: 'Ztrátové obchody', dd: 'Nejhorší propad', streak: 'Nejdelší série ztrát', off: 'Mimo plán' };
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

function App() {
  const q = useMemo(() => new URLSearchParams(location.search), []);
  const [view, setView] = useState<View>((q.get('view') as View) || 'curve'), [period, setPeriod] = useState<Period>((q.get('period') as Period) || 'y'), [unit, setUnit] = useState<Unit>(q.get('unit') === 'r' ? 'r' : 'usd');
  const [account, setAccount] = useState('all'), [metric, setMetric] = useState<Metric | null>((q.get('metric') as Metric) || null), [without, setWithout] = useState(q.has('without')), [month, setMonth] = useState(11);
  const [open, setOpen] = useState<{ day?: string; trade?: number } | null>(q.has('trade') ? { trade: Number(q.get('trade')) } : null), [theme, setTheme] = useState<'dark' | 'light'>(document.documentElement.classList.contains('light-theme') ? 'light' : 'dark');
  const [rules, setRules] = useState([true, false, false]), [page, setPage] = useState('dash'), [tip, setTip] = useState<{ t: Trade; x: number; y: number } | null>(null), [wide, setWide] = useState(innerWidth >= 1000);
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), labels = useRef<HTMLDivElement>(null), scene = useRef<CubeScene | null>(null), [broken, setBroken] = useState(false);
  const light = theme === 'light';
  useEffect(() => { const f = () => setWide(innerWidth >= 1000); addEventListener('resize', f); return () => removeEventListener('resize', f); }, []);

  const shown = useMemo(() => TRADES.filter(t => t.day >= PERIODS[period].from && (account === 'all' || t.account === account)), [period, account]);
  const all = useMemo(() => stats(shown, unit), [shown, unit]);
  const removed = useMemo(() => (without ? new Set(all.off.map(t => t.id)) : NONE), [without, shown]); // eslint-disable-line react-hooks/exhaustive-deps
  const kept = useMemo(() => shown.filter(t => !removed.has(t.id)), [shown, removed]), s = useMemo(() => stats(kept, unit), [kept, unit]);
  const lit = useMemo(() => {
    if (!metric) return null;
    const m: Record<Metric, Trade[]> = { rate: s.wins, pf: s.wins, win: s.wins, loss: s.losses, dd: s.ddT, streak: s.streak, off: s.off };
    return new Set(m[metric].map(t => t.id));
  }, [metric, s]);
  const months = useMemo(() => [...new Set(shown.map(t => t.m))], [shown]), selected = open?.trade ?? null, trade = selected === null ? null : TRADES[selected];
  useEffect(() => { if (months.length && !months.includes(month)) setMonth(months[months.length - 1]); }, [months, month]);
  useEffect(() => { if (trade && !kept.includes(trade)) setOpen(null); }, [kept, trade]);
  useEffect(() => { if (trade && view === 'calendar') setMonth(trade.m); }, [trade, view]);

  const choose = (m: Metric) => { setOpen(null); setMetric(x => (x === m ? null : m)); };
  const openTrade = (t: Trade) => { setTip(null); setOpen({ trade: t.id }); };
  const go = (d: number) => { const i = trade ? kept.indexOf(trade) + d : d > 0 ? 0 : kept.length - 1; if (kept[i]) openTrade(kept[i]); };
  const live = useRef({ go, openTrade }); live.current = { go, openTrade };

  useEffect(() => {
    let c: CubeScene;
    try { c = new CubeScene(host.current!, canvas.current!, labels.current!); } catch { setBroken(true); return; }
    c.onHover = (t, x, y) => setTip(t ? { t, x, y } : null); c.onPick = t => live.current.openTrade(t); c.onDay = day => { setTip(null); setOpen({ day }); };
    scene.current = c; (window as unknown as { cubes: CubeScene }).cubes = c;
    return () => { c.dispose(); scene.current = null; };
  }, []);
  const lightRef = useRef(light);
  useEffect(() => {
    scene.current?.set({ view, unit, shown, removed, lit, month, selected, light, padRight: open && wide ? 372 : 0 });
    if (lightRef.current !== light) { lightRef.current = light; scene.current?.now(); }
  }, [view, unit, shown, removed, lit, month, selected, light, open, wide]);
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(null); setMetric(null); } };
    addEventListener('keydown', f); return () => removeEventListener('keydown', f);
  }, []);

  const apply = (t: string) => { document.documentElement.classList.toggle('light-theme', t === 'light'); setTheme(t === 'light' ? 'light' : 'dark'); };
  const lens = light ? 'hl-light' : 'hl-dark', per = PERIODS[period], money = useMemo(() => (v: number) => fmt(v, unit), [unit]);
  const row = (id: Metric, name: string, value: ReactNode, n: number) => (
    <button key={id} type="button" className="metric" aria-pressed={metric === id} onClick={() => choose(id)} disabled={!n}><span>{name}</span><b>{value}</b></button>
  );
  const dayTrades = open?.day ? kept.filter(t => t.key === open.day) : [], first = dayTrades[0], daySum = dayTrades.reduce((a, t) => a + val(t, unit), 0);
  const offLine = !all.off.length ? 'V tomhle období jsi neudělal jediný obchod mimo plán. Přesně takhle.' : without ? `Tohle je ten samý účet bez ${all.off.length === 1 ? 'jednoho obchodu' : `${all.off.length} obchodů`} mimo plán.` : all.offSum < 0 ? `Mimo plán: ${nTrades(all.off.length)}, dohromady ${fmt(all.offSum, unit)}. Odeber je a koukni, co by zbylo.` : `Mimo plán ti to tentokrát vyšlo ${fmt(all.offSum, unit)}. Štěstí, ne systém.`;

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
        <div className="period"><GlassTabs aria-label="Období" size="lg" value={period} onValueChange={v => { setOpen(null); setPeriod(v as Period); }} highlightClassName={lens} options={(Object.keys(PERIODS) as Period[]).map(k => ({ value: k, label: PERIODS[k].label }))} /></div>
        <div className="unit"><GlassTabs aria-label="Jednotka" size="lg" value={unit} onValueChange={v => setUnit(v as Unit)} highlightClassName={lens} options={[{ value: 'usd', label: '$', 'aria-label': 'Dolary' }, { value: 'r', label: 'R', 'aria-label': 'Násobky rizika' }]} /></div>
        <GlassButton key={theme} aria-label={light ? 'Tmavý vzhled' : 'Světlý vzhled'} className="theme-btn" icon={light ? <Moon /> : <Sun />} onPointerEnter={warmThemeTurn} onClick={e => turnTheme(light ? 'dark' : 'light', e.currentTarget, apply)} />
      </header>

      <main className="grid">
        <section className="sum" aria-label="Souhrn">
          <h1>{per.name}{without ? ', jen podle plánu' : ''}</h1>
          <p className={`big ${tone(s.sum)}`}><Count value={s.sum} format={money} /></p>
          <p className="under">{s.days} {s.days === 1 ? 'den' : s.days > 1 && s.days < 5 ? 'dny' : 'dní'}, {nTrades(s.n)}</p>
        </section>

        <section className="metrics" aria-label="Čísla, kliknutím rozsvítíš jejich obchody">
          {row('rate', 'Úspěšnost', pct(s.rate), s.wins.length)}
          {row('pf', 'Profit factor', s.pf ? dec(s.pf) : 'nejde spočítat', s.wins.length)}
          {row('win', 'Průměrná výhra', fmt(s.avgW, unit), s.wins.length)}
          {row('loss', 'Průměrná ztráta', fmt(s.avgL, unit), s.losses.length)}
          {row('dd', 'Nejhorší propad', fmt(-s.dd, unit), s.ddT.length)}
          {row('streak', 'Nejdelší série ztrát', s.streak.length, s.streak.length)}
          <div className="offrow">
            <button type="button" className="metric" aria-pressed={metric === 'off'} disabled={without || !all.off.length} onClick={() => choose('off')}><span>Mimo plán</span><b>{fmt(all.offSum, unit)}</b></button>
            <GlassButton size="sm" className="off-btn" disabled={!all.off.length} onClick={() => { setOpen(null); if (metric === 'off') setMetric(null); setWithout(w => !w); }}>{without ? 'Vrátit' : 'Odebrat'}</GlassButton>
          </div>
        </section>

        <section className="stage" aria-label="Obchody">
          <div className="stage-top">
            <div className="tabs-scroll"><GlassTabs aria-label="Zobrazení" size="lg" value={view} onValueChange={v => { setView(v as View); setTip(null); setOpen(o => (o?.day ? null : o)); }} highlightClassName={lens}
              options={[{ value: 'curve', label: 'Křivka' }, { value: 'calendar', label: 'Kalendář' }, { value: 'hours', label: 'Hodiny' }, { value: 'setups', label: 'Setupy' }, { value: 'r', label: 'Výsledky' }]} /></div>
            <p className="insight">{metric && lit ? <>{NAMES[metric]}: svítí {nTrades(lit.size)}. <button type="button" onClick={() => setMetric(null)}>Zrušit</button></> : insight(view, kept, s, unit, month)}</p>
          </div>
          <div className="scene" ref={host} tabIndex={0} role="application" aria-label="Kostky obchodů. Šipkami procházíš obchody." onKeyDown={e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); go(e.key === 'ArrowRight' ? 1 : -1); } }}>
            <canvas ref={canvas} /><div className="labels" ref={labels} aria-hidden />
            {broken && <p className="broken">Tenhle prohlížeč neumí zobrazit 3D. Čísla vlevo platí dál.</p>}
            {tip && <div className="tip" style={{ left: Math.min(Math.max(tip.x, 90), (host.current?.clientWidth ?? 0) - 90), top: tip.y }}><b className={tone(tip.t.r)}>{fmt(val(tip.t, unit), unit)}</b><span>{tip.t.d}. {tip.t.m + 1}. v {clock(tip.t.min)}</span><span>{tip.t.setup}</span></div>}
          </div>
          {view === 'calendar' && (
            <div className="months"><GlassButton aria-label="Předchozí měsíc" className="ico" icon={<ChevronLeft />} disabled={months.indexOf(month) <= 0} onClick={() => { setOpen(null); setMonth(months[months.indexOf(month) - 1]); }} /><span>{upper(MONTHS[month])}</span><GlassButton aria-label="Další měsíc" className="ico" icon={<ChevronRight />} disabled={months.indexOf(month) >= months.length - 1} onClick={() => { setOpen(null); setMonth(months[months.indexOf(month) + 1]); }} /></div>
          )}
          {open && (trade || first) && (
            <aside className="card" key={open.day ?? 'trade'} aria-label={trade ? 'Detail obchodu' : 'Obchody dne'}>
              <div className="card-top">
                <h2>{upper(DAYS[(trade ?? first).wd])} {(trade ?? first).d}. {(trade ?? first).m + 1}.{trade ? ` v ${clock(trade.min)}` : ''}</h2>
                <button type="button" className="x" aria-label="Zavřít" onClick={() => setOpen(null)}><X /></button>
              </div>
              {trade ? <>
                <p className={`res ${tone(trade.r)}`}>{fmt(trade.usd, 'usd')}<small>{fmt(trade.r, 'r')}</small></p>
                <MiniChart t={trade} />
                <p className="facts">{trade.side === 'long' ? 'Long' : 'Short'}, {trade.setup}, {trade.hold} min, {ACCOUNTS.find(a => a.id === trade.account)!.name}{trade.off && <em>Mimo plán</em>}</p>
                <p className="note">{trade.note}</p>
                <div className="nav"><button type="button" onClick={() => go(-1)} disabled={kept.indexOf(trade) <= 0}><ArrowLeft />Předchozí</button><button type="button" onClick={() => go(1)} disabled={kept.indexOf(trade) >= kept.length - 1}>Další<ArrowRight /></button></div>
              </> : <>
                <p className={`res ${tone(daySum)}`}>{fmt(daySum, unit)}</p>
                <ul className="list">{dayTrades.map(t => <li key={t.id}><button type="button" onClick={() => openTrade(t)}><i>{clock(t.min)}</i><span>{t.setup}{t.off && <em>Mimo plán</em>}</span><b className={tone(t.r)}>{fmt(val(t, unit), unit)}</b></button></li>)}</ul>
              </>}
            </aside>
          )}
        </section>

        <section className="strip" aria-label="Dnes">
          <div className="cell accs">
            <h2>Kolik ještě můžeš ztratit</h2>
            {ACCOUNTS.map(a => <button type="button" key={a.id} className="acc" aria-pressed={account === a.id} onClick={() => setAccount(x => (x === a.id ? 'all' : a.id))}><span>{a.name}</span><b>{fmt(a.room, 'usd', false)}</b><i className={a.room / a.max < 0.35 ? 'low' : ''}><u style={{ width: `${(a.room / a.max) * 100}%` }} /></i></button>)}
          </div>
          <div className="cell">
            <h2>Dnešní pravidla</h2>
            {['Nejvýš dva obchody', 'Po ztrátě 15 minut bez grafu', 'Bez změny struktury nevstupuju'].map((r, i) => <button type="button" role="checkbox" aria-checked={rules[i]} key={r} className="rule" onClick={() => setRules(x => x.map((v, j) => (j === i ? !v : v)))}><span className="tick"><Check /></span>{r}</button>)}
          </div>
          <div className="cell astra"><h2>Astra</h2><p key={offLine}>{offLine}</p></div>
        </section>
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
