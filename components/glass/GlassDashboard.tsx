// Skleněný dashboard (pokus z 12. 12. 2026): stejná kostra a stejné widgety jako
// současný dashboard (Net P&L, Trade win %, Profit factor, Day win %, DD prostor,
// Avg win/loss, Equity křivka, Kalendář), jen nově nakreslené v Liquid Glass.
// Interaktivní uvnitř (detaily, tooltipy, $ / % / R), ale čistě zobrazení ze stats:
// nic neukládá ani neposílá (INV-UI).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { TradeStats } from '../../types';
import { GlassCard } from '../liquid-glass/glass-card';
import { GlassCounter } from '../liquid-glass/glass-counter';
import { GlassTabs } from '../liquid-glass/glass-tabs';
import { GlassButton } from '../liquid-glass/glass-button';
import { GlassDialog, GlassDialogContent, GlassDialogTitle, GlassDialogDescription, GlassDialogFooter, GlassDialogClose } from '../liquid-glass/glass-dialog';
import { GlassToaster, toast } from '../liquid-glass/glass-toast';
import { Switch } from '../liquid-glass/controls/Switch';
import type { Trade } from '../../types';
import type { GlassOptics } from '../liquid-glass/glass-layer';
import './glass.css';

// Kompromis pro malé KPI karty: světlý okraj a statický odlesk, lom jen nepatrný
// u samé hrany, bez světla za kurzorem (to nutí sklo překreslovat při každém pohybu).
const RIM: GlassOptics = {
  bendMode: 'radial', refraction: 0.6, bendDepth: 0.35, bendCurve: 14, dispersion: 0, saturation: 1.5,
  light: 0.45, rim: 0.9, fresnel: 0.6, reflection: 0.35, cursorLight: false,
  borderAlpha: 0.32, borderColor: '#ffffff', dark: { borderAlpha: 0.5 },
};
// Matné karty s méně matným okrajem: u hrany skoro bez zamlžení (pozadí se tam ostře láme)
// a se světlou linkou, střed zůstává matný kvůli čitelnosti čísel. Statické, nic se nepřekresluje při pohybu.
export const EDGE_OPTICS: GlassOptics = {
  borderColor: '#ffffff', borderAlpha: 0.75, borderWidth: 1.2, outlineColor: '#000000', outlineAlpha: 0.12, frostEdge: 0.15, refraction: 1.3,
  dark: { borderAlpha: 0, outlineAlpha: 0.35 },
};
// OLED: černé sklo na černém pozadí, okraj nese tvar karty.
const OLED_OPTICS: GlassOptics = { ...EDGE_OPTICS, dark: { tintColor: '#000000', tint: 0.9, borderColor: '#ffffff', borderAlpha: 0.3, outlineAlpha: 0 } };
const OledCtx = React.createContext(false);
export type GlassLook = 'soft' | 'rim';
const LookCtx = React.createContext<GlassLook>('soft');

const fmt = (v: number, digits = 0) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: digits, minimumFractionDigits: digits }).format(v);
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt(Math.abs(v))}`;
const tone = (v: number) => (v > 0 ? 'text-emerald-500 dark:text-emerald-300' : v < 0 ? 'text-rose-500 dark:text-rose-300' : '');
const MONTHS = ['Leden', 'Únor', 'Březen', 'Duben', 'Květen', 'Červen', 'Červenec', 'Srpen', 'Září', 'Říjen', 'Listopad', 'Prosinec'];

// Dopočítávání čísel: plynule z předchozí hodnoty na novou (při prvním zobrazení od nuly).
function useTween(target: number, ms = 900) {
  const [v, setV] = useState(0);
  const cur = useRef(0);
  useEffect(() => {
    const from = cur.current, t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 3);
      cur.current = from + (target - from) * e;
      setV(cur.current);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}
function Count({ value, format, ms }: { value: number; format: (v: number) => string; ms?: number }) {
  const v = useTween(Number.isFinite(value) ? value : 0, ms);
  return <span className="tabular-nums">{format(v)}</span>;
}
const int = (v: number) => String(Math.round(v));
const pct1 = (v: number) => `${v.toFixed(1)} %`;
const dec2 = (v: number) => v.toFixed(2);

type Unit = 'usd' | 'pct' | 'r';
type Fmt = (v: number) => string;
function makeFmt(stats: TradeStats, unit: Unit): Fmt {
  const risk = stats.avgRisk > 0 ? stats.avgRisk : Math.abs(stats.avgLoss) || 1;
  const base = stats.initialBalance || 1;
  const sign = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '');
  if (unit === 'pct') return v => `${sign(v)}${(Math.abs(v) / base * 100).toFixed(2)} %`;
  if (unit === 'r') return v => `${sign(v)}${(Math.abs(v) / risk).toFixed(1)}R`;
  return signed;
}

type Detail = { title: string; description?: string; rows?: [string, React.ReactNode][]; trades?: Trade[]; actions?: boolean } | null;

// Karty jsou lehké CSS sklo (rozmazání pozadí + jemný okraj), ne WebGL: osm velkých WebGL
// ploch naráz se při scrollu a animacích sekalo. WebGL zůstává jen na malých ovládacích prvcích.
export const CSS_GLASS = 'css-glass';
// Safari (a WebKit na iPhonu) přepočítává rozmazání i WebGL sklo při scrollu draze.
export const IS_SAFARI = typeof navigator !== 'undefined' && /^((?!chrome|android|crios|fxios).)*safari/i.test(navigator.userAgent);
if (IS_SAFARI && typeof document !== 'undefined') document.documentElement.classList.add('is-safari');
/** V Safari lehký CSS přepínač s klouzající pilulkou, jinde tekuté sklo knihovny. */
export function LightTabs(props: React.ComponentProps<typeof GlassTabs>) {
  const { value, onValueChange, options, className = "" } = props as unknown as { value: string; onValueChange: (v: string) => void; options: { value: string; label: React.ReactNode; 'aria-label'?: string }[]; className?: string };
  if (!IS_SAFARI) return <GlassTabs {...props} />;
  const i = Math.max(0, options.findIndex(o => o.value === value));
  return (
    <div role="tablist" aria-label={props['aria-label']} className={`relative grid rounded-full bg-current/[0.08] p-1 ${className}`} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, auto))` }}>
      <span aria-hidden className="absolute inset-y-1 rounded-full bg-white/80 shadow dark:bg-white/15" style={{ left: `calc(4px + ${i} * (100% - 8px) / ${options.length})`, width: `calc((100% - 8px) / ${options.length})`, transition: 'left .45s cubic-bezier(.3,1.4,.5,1)' }} />
      {options.map(o => <button key={o.value} type="button" role="tab" aria-selected={o.value === value} aria-label={o['aria-label']} onClick={() => onValueChange(o.value)} className={`relative z-10 rounded-full px-3 py-1.5 text-[13px] font-semibold transition-opacity ${o.value === value ? '' : 'opacity-60'}`}>{o.label}</button>)}
    </div>
  );
}
function Card({ className = '', children, onOpen }: { className?: string; children: React.ReactNode; onOpen?: () => void; kpi?: boolean }) {
  const oled = React.useContext(OledCtx);
  return (
    <div className={`${CSS_GLASS} ${oled ? "css-glass-oled" : ""} relative rounded-lg p-5 hover:z-20 focus-within:z-20 ${onOpen ? 'cursor-pointer transition-transform duration-300 hover:-translate-y-0.5 active:scale-[0.985]' : ''} ${className}`}
      onClick={onOpen} role={onOpen ? 'button' : undefined} tabIndex={onOpen ? 0 : undefined} onKeyDown={onOpen ? e => { if (e.key === 'Enter') onOpen(); } : undefined}>
      {children}
    </div>
  );
}
// Vysvětlivka je lehké CSS okénko (ne WebGL popover): osm WebGL prvků navíc Safari brzdilo.
function Info({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex normal-case tracking-normal" onClick={e => { e.stopPropagation(); setOpen(o => !o); }} onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-label={`Vysvětlivka: ${title}`} className="grid size-5 place-items-center rounded-full bg-current/[0.1] text-[11px] font-bold transition hover:bg-current/[0.2]">i</button>
      {open && (
        <span className="css-glass css-glass-bar absolute left-0 top-7 z-30 block w-[240px] rounded-lg p-3 text-left text-[12px] font-normal leading-snug shadow-xl" style={{ animation: 'gd-pop .22s cubic-bezier(.3,1.4,.5,1)' }}>
          <span className="mb-1 block text-[13px] font-semibold">{title}</span>
          <span className="block opacity-75">{children}</span>
        </span>
      )}
    </span>
  );
}
function Title({ children, right, info }: { children: React.ReactNode; right?: React.ReactNode; info?: [string, string] }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.08em]"><span className="opacity-55">{children}</span>{info && <Info title={info[0]}>{info[1]}</Info>}</div>
      {right}
    </div>
  );
}
const tradeDay = (t: Trade) => (t.exitDate || t.date).slice(0, 10);
const mins = (v: number) => (v >= 60 ? `${Math.floor(v / 60)} h ${Math.round(v % 60)} min` : `${Math.round(v)} min`);

function useSweep(value: number) {
  // Oblouk se při zobrazení „natočí“ od nuly.
  const [shown, setShown] = useState(0);
  useEffect(() => { const id = requestAnimationFrame(() => setShown(value)); return () => cancelAnimationFrame(id); }, [value]);
  return shown;
}
const segStyle = (on: boolean | null, color: string): React.CSSProperties => ({
  transition: 'stroke-dasharray 1s cubic-bezier(.2,.8,.2,1), stroke-width .35s cubic-bezier(.3,1.6,.5,1), opacity .3s, filter .3s',
  opacity: on === false ? 0.35 : 1,
  filter: on ? `drop-shadow(0 0 7px ${color})` : 'none',
  cursor: 'pointer',
});

function Arc({ value, a, b, labels = ['Výhry', 'Prohry'] }: { value: number; a: number; b: number; labels?: [string, string] }) {
  // Půlkruh: zelená = výhry, červená = prohry. Najetím se segment zvýrazní.
  const r = 34, c = Math.PI * r, win = Math.max(0, Math.min(1, value));
  const shown = useSweep(win);
  const [hov, setHov] = useState<0 | 1 | null>(null);
  const total = a + b || 1;
  return (
    <div className="flex flex-col items-center" onPointerLeave={() => setHov(null)}>
      <svg viewBox="0 0 88 50" className="h-[52px] w-[92px] overflow-visible transition-transform duration-500" style={{ transform: hov != null ? 'scale(1.08)' : 'none', transitionTimingFunction: 'cubic-bezier(.3,1.6,.5,1)' }}>
        <path d="M10 44 A34 34 0 0 1 78 44" fill="none" stroke="#fb7185" strokeWidth={hov === 1 ? 13 : 9} strokeLinecap="round" style={segStyle(hov == null ? null : hov === 1, '#fb7185')} onPointerEnter={() => setHov(1)} />
        <path d="M10 44 A34 34 0 0 1 78 44" fill="none" stroke="#34d399" strokeWidth={hov === 0 ? 13 : 9} strokeLinecap="round" strokeDasharray={`${c * shown} ${c}`} style={segStyle(hov == null ? null : hov === 0, '#34d399')} onPointerEnter={() => setHov(0)} />
      </svg>
      <div className="relative mt-1 h-[16px] w-full text-center text-[12px] font-semibold tabular-nums">
        <div className={`absolute inset-0 flex justify-center gap-4 transition-all duration-300 ${hov != null ? '-translate-y-1 opacity-0' : ''}`}><span className="text-emerald-500 dark:text-emerald-300"><Count value={a} format={int} /></span><span className="text-rose-500 dark:text-rose-300"><Count value={b} format={int} /></span></div>
        <div className={`absolute inset-0 transition-all duration-300 ${hov == null ? 'translate-y-1 opacity-0' : ''} ${hov === 1 ? 'text-rose-500 dark:text-rose-300' : 'text-emerald-500 dark:text-emerald-300'}`}>{hov != null && `${labels[hov]} ${hov === 0 ? a : b} · ${Math.round(((hov === 0 ? a : b) / total) * 100)} %`}</div>
      </div>
    </div>
  );
}

function Ring({ value, label, segs }: { value: number; label: React.ReactNode; segs: [[string, React.ReactNode], [string, React.ReactNode]] }) {
  const r = 30, c = 2 * Math.PI * r;
  const shown = useSweep(value);
  const [hov, setHov] = useState<0 | 1 | null>(null);
  return (
    <div className="relative grid size-[78px] place-items-center transition-transform duration-500" style={{ transform: hov != null ? 'scale(1.1)' : 'none', transitionTimingFunction: 'cubic-bezier(.3,1.6,.5,1)' }} onPointerLeave={() => setHov(null)}>
      <svg viewBox="0 0 80 80" className="absolute inset-0 -rotate-90 overflow-visible">
        <circle cx="40" cy="40" r={r} fill="none" stroke="#fb7185" strokeWidth={hov === 1 ? 12 : 8} style={segStyle(hov == null ? null : hov === 1, '#fb7185')} onPointerEnter={() => setHov(1)} />
        <circle cx="40" cy="40" r={r} fill="none" stroke="#34d399" strokeWidth={hov === 0 ? 12 : 8} strokeLinecap="round" strokeDasharray={`${c * shown} ${c}`} style={segStyle(hov == null ? null : hov === 0, '#34d399')} onPointerEnter={() => setHov(0)} />
      </svg>
      <div className="pointer-events-none flex flex-col items-center leading-tight">
        {hov == null ? <span className="text-[15px] font-semibold tabular-nums">{label}</span> : <>
          <span className="text-[8px] font-semibold uppercase tracking-wide opacity-60">{segs[hov][0]}</span>
          <span className={`text-[11px] font-semibold tabular-nums ${hov === 0 ? 'text-emerald-500 dark:text-emerald-300' : 'text-rose-500 dark:text-rose-300'}`}>{segs[hov][1]}</span>
        </>}
      </div>
    </div>
  );
}

function Kpis({ stats, f, open }: { stats: TradeStats; f: Fmt; open: (d: Detail) => void }) {
  const pf = Number.isFinite(stats.profitFactor) ? stats.profitFactor : 0;
  const ratio = stats.avgLoss ? Math.abs(stats.avgWin / stats.avgLoss) : 0;
  const winShare = stats.avgWin + Math.abs(stats.avgLoss) > 0 ? stats.avgWin / (stats.avgWin + Math.abs(stats.avgLoss)) : 0.5;
  const C = (v: number, fm: Fmt = f) => <Count value={v} format={fm} />;
  const sorted = [...stats.trades].sort((x, y) => y.pnl - x.pnl);
  return (
    <>
      <Card kpi className="col-span-2 flex min-h-[170px] flex-col justify-between lg:col-span-2" onOpen={() => open({
        title: 'Net P&L', description: 'Z čeho se výsledek skládá',
        rows: [['Obchody', C(stats.tradePnL)], ['Korekce', C(stats.financialAdjustments)], ['Výplaty', C(stats.payouts)], ['Hrubý zisk', C(stats.grossProfit)], ['Hrubá ztráta', C(-Math.abs(stats.grossLoss))], ['Nejlepší obchod', C(stats.maxWin)], ['Nejhorší obchod', C(stats.maxLoss)]],
        trades: [...sorted.slice(0, 3), ...sorted.slice(-2)],
      })}>
        <Title info={['Net P&L', 'Skutečná změna účtu: obchody + korekce + výplaty. Klepni na kartu pro rozpad.']}>Net P&amp;L</Title>
        <div className={`flex items-baseline text-[30px] font-semibold leading-none tracking-tight tabular-nums ${tone(stats.totalPnL)}`}>
          {f === signed ? <><span>{stats.totalPnL >= 0 ? '+' : '−'}</span><GlassCounter value={Math.round(Math.abs(stats.totalPnL))} locales="en-US" format={{ style: 'currency', currency: 'USD', maximumFractionDigits: 0 }} /></> : <Count value={stats.totalPnL} format={f} />}
        </div>
        <div className="text-[12px] opacity-55"><Count value={stats.totalTrades} format={int} /> obchodů</div>
      </Card>
      <Card kpi className="flex min-h-[170px] flex-col items-center justify-between lg:col-span-2" onOpen={() => open({
        title: 'Trade win %', description: 'Výhry, prohry a série',
        rows: [['Výhry', C(stats.winningTrades, int)], ['Prohry', C(stats.losingTrades, int)], ['Break-even', C(stats.breakEvenTrades, int)], ['Nejdelší série výher', C(stats.maxConsecutiveWins, int)], ['Nejdelší série proher', C(stats.maxConsecutiveLosses, int)], ['Long win %', C(stats.longStats.winRate, pct1)], ['Short win %', C(stats.shortStats.winRate, pct1)]],
      })}>
        <div className="self-stretch"><Title info={['Trade win %', 'Podíl ziskových obchodů. Break-even se nepočítá.']}>Trade win %</Title></div>
        <div className="text-[26px] font-semibold tabular-nums"><Count value={stats.winRate} format={pct1} /></div>
        <Arc value={stats.winRate / 100} a={stats.winningTrades} b={stats.losingTrades} />
      </Card>
      <Card kpi className="flex min-h-[170px] flex-col items-center justify-between lg:col-span-2" onOpen={() => open({
        title: 'Profit factor', description: 'Hrubý zisk děleno hrubou ztrátou',
        rows: [['Hrubý zisk', C(stats.grossProfit)], ['Hrubá ztráta', C(-Math.abs(stats.grossLoss))], ['Long P&L', C(stats.longStats.pnl)], ['Short P&L', C(stats.shortStats.pnl)], ['SQN', C(stats.sqn, dec2)], ['Sharpe', C(stats.sharpeRatio, dec2)]],
      })}>
        <div className="self-stretch"><Title info={['Profit factor', 'Nad 1 = vyděláváš. 1,5 a víc je solidní, nad 2 výborné.']}>Profit factor</Title></div>
        <Ring value={pf / (pf + 1)} label={<Count value={pf} format={dec2} />} segs={[['Hrubý zisk', C(stats.grossProfit)], ['Hrubá ztráta', C(-Math.abs(stats.grossLoss))]]} />
        <div className="text-[12px] opacity-55">{C(stats.grossProfit)} / {C(-Math.abs(stats.grossLoss))}</div>
      </Card>
      <Card kpi className="flex min-h-[170px] flex-col items-center justify-between lg:col-span-2" onOpen={() => open({
        title: 'Day win %', description: 'Zelené a červené dny',
        rows: [['Zelené dny', C(stats.winningDays, int)], ['Červené dny', C(stats.losingDays, int)], ['Nulové dny', C(stats.breakEvenDays, int)], ['Aktuální série dnů', C(stats.currentDayStreak, int)], ['Nejdelší zelená série', C(stats.maxWinningDayStreak, int)], ['Nejdelší červená série', C(stats.maxLosingDayStreak, int)]],
      })}>
        <div className="self-stretch"><Title info={['Day win %', 'Podíl dnů, které skončily v zisku.']}>Day win %</Title></div>
        <div className="text-[26px] font-semibold tabular-nums"><Count value={stats.dayWinRate} format={pct1} /></div>
        <Arc value={stats.dayWinRate / 100} a={stats.winningDays} b={stats.losingDays} labels={['Zelené dny', 'Červené dny']} />
      </Card>
      <Card kpi className="flex min-h-[170px] flex-col justify-between lg:col-span-2" onOpen={() => toast('DD prostor', { description: 'Nastav drawdown limit u účtu v Nastavení, pak tu uvidíš rezervu.' })}>
        <Title info={['DD prostor', 'Kolik ti zbývá do drawdown limitu prop firmy.']}>DD prostor</Title>
        <div className="text-[26px] font-semibold tabular-nums">—</div>
        <div className="text-[12px] opacity-55">Nastav drawdown u účtu</div>
      </Card>
      <Card kpi className="flex min-h-[170px] flex-col justify-between lg:col-span-2" onOpen={() => open({
        title: 'Avg win / loss', description: 'Průměrná výhra proti průměrné ztrátě',
        rows: [['Průměrná výhra', C(stats.avgWin)], ['Průměrná ztráta', C(stats.avgLoss)], ['Poměr', C(ratio, dec2)], ['Průměrné RR', C(stats.avgRR, dec2)], ['Délka výher', mins(stats.avgDurationWin)], ['Délka proher', mins(stats.avgDurationLoss)]],
      })}>
        <Title info={['Avg win / loss', 'Kolikrát je průměrná výhra větší než průměrná ztráta.']}>Avg win / loss</Title>
        <div className="text-center text-[30px] font-semibold tabular-nums"><Count value={ratio} format={dec2} /></div>
        <div>
          <div className="flex h-2.5 overflow-hidden rounded-full">
            <div style={{ width: `${winShare * 100}%`, background: 'linear-gradient(90deg,#10b981,#6ee7b7)', transition: 'width .6s' }} />
            <div className="flex-1" style={{ background: 'linear-gradient(90deg,#fda4af,#f43f5e)' }} />
          </div>
          <div className="mt-1.5 flex justify-between text-[12px] font-semibold tabular-nums"><span className="text-emerald-500 dark:text-emerald-300">{C(stats.avgWin)}</span><span className="text-rose-500 dark:text-rose-300">{C(-Math.abs(stats.avgLoss))}</span></div>
        </div>
      </Card>
    </>
  );
}

type Range = '1m' | '3m' | 'all';
function Equity({ stats, f }: { stats: TradeStats; f: Fmt }) {
  const [range, setRange] = useState<Range>('all');
  const [showDd, setShowDd] = useState(true);
  const [hover, setHover] = useState<number | null>(null);
  const pts = useMemo(() => {
    const all = stats.equityCurve;
    if (range === 'all' || all.length === 0) return all;
    const last = new Date(all[all.length - 1].date).getTime();
    const from = last - (range === '1m' ? 31 : 92) * 864e5;
    return all.filter(p => new Date(p.date).getTime() >= from);
  }, [stats.equityCurve, range]);
  // Limit: skutečný floor z účtu, jinak ukázkový trailing (peak − 2 500, zastaví se na startu + 100).
  const floors = useMemo(() => {
    let peak = -Infinity;
    return pts.map(p => {
      if (p.propDrawdownFloor != null) return p.propDrawdownFloor;
      peak = Math.max(peak, p.equity);
      return Math.min(peak - 2500, stats.initialBalance + 100);
    });
  }, [pts, stats.initialBalance]);
  const w = 640, h = 250;
  const vals = pts.map(p => p.equity);
  const all = showDd ? [...vals, ...floors] : vals;
  const min = Math.min(...all), max = Math.max(...all), span = max - min || 1;
  const X = (i: number) => (i / Math.max(1, pts.length - 1)) * w;
  const Y = (v: number) => 14 + (1 - (v - min) / span) * (h - 28);
  const line = vals.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
  const ddLine = floors.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
  const change = vals.length ? vals[vals.length - 1] - vals[0] : 0;
  const ticks = [max, min + span / 2, min];
  const hi = hover ?? vals.length - 1;
  const shown = vals[hi] ?? 0;
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left) / r.width) * (pts.length - 1));
    setHover(Math.max(0, Math.min(pts.length - 1, i)));
  };
  const left = pts.length > 1 ? (hi / (pts.length - 1)) * 100 : 0;
  return (
    <Card className="col-span-2 flex flex-col gap-4 lg:col-span-6">
      <Title info={['Equity křivka', 'Přejeď po grafu pro stav účtu v daný den. Čárkovaná čára je drawdown limit.']} right={<GlassTabs aria-label="Období" size="sm" value={range} onValueChange={v => { setRange(v as Range); setHover(null); }} options={[{ value: '1m', label: '1M' }, { value: '3m', label: '3M' }, { value: 'all', label: 'Vše' }]} />}>Equity křivka</Title>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-baseline gap-3">
            <GlassCounter className="text-[28px] font-semibold tabular-nums" value={Math.round(shown)} locales="en-US" format={{ style: 'currency', currency: 'USD', maximumFractionDigits: 0 }} />
            <div className={`text-sm font-semibold ${tone(hover == null ? change : shown - vals[0])}`}><Count value={hover == null ? change : shown - vals[0]} format={f} ms={hover == null ? 900 : 250} /></div>
          </div>
          <div className="text-[12px] opacity-55">{hover == null ? 'Aktuální stav' : new Date(pts[hi].date).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'long', year: 'numeric' })}</div>
        </div>
        <Switch size="sm" label="DD limit" checked={showDd} onChange={setShowDd} color="#fb7185" />
      </div>
      <div className="relative">
        <div className="pointer-events-none absolute inset-y-0 left-0 flex flex-col justify-between py-2 text-[11px] tabular-nums opacity-40">{ticks.map((t, i) => <span key={i}>${(t / 1000).toFixed(1)}k</span>)}</div>
        <div className="relative ml-10">
          <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-[250px] w-full touch-none overflow-visible" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
            <defs>
              <linearGradient id="gd-eq" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#34d399" stopOpacity=".45" /><stop offset="1" stopColor="#34d399" stopOpacity="0" /></linearGradient>
            </defs>
            {[0.25, 0.5, 0.75].map(fr => <line key={fr} x1="0" x2={w} y1={h * fr} y2={h * fr} stroke="currentColor" strokeOpacity=".08" vectorEffect="non-scaling-stroke" />)}
            {vals.length > 1 && <>
              <path d={`${line} L${w},${h} L0,${h} Z`} fill="url(#gd-eq)" />
              {showDd && <path d={ddLine} fill="none" stroke="#fb7185" strokeWidth="1.6" strokeDasharray="6 5" vectorEffect="non-scaling-stroke" />}
              <path d={line} fill="none" stroke="#34d399" strokeWidth="9" strokeOpacity=".14" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              <path d={line} fill="none" stroke="#34d399" strokeWidth="5" strokeOpacity=".22" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              <path d={line} fill="none" stroke="#34d399" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              {hover != null && <line x1={X(hi)} x2={X(hi)} y1="0" y2={h} stroke="currentColor" strokeOpacity=".35" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />}
            </>}
          </svg>
          {hover != null && vals.length > 1 && <>
            <span className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-emerald-400 shadow-[0_0_12px_#34d399]" style={{ left: `${left}%`, top: `${(Y(shown) / h) * 100}%` }} />
            <div className="pointer-events-none absolute top-1 z-10 min-w-[150px] rounded-lg border border-white/30 bg-white/55 px-3 py-2 text-[12px] shadow-xl backdrop-blur-xl dark:border-white/15 dark:bg-neutral-900/55" style={{ left: `${left}%`, transform: `translateX(${left > 60 ? 'calc(-100% - 12px)' : '12px'})` }}>
              <div className="font-semibold">{new Date(pts[hi].date).toLocaleDateString('cs-CZ')}</div>
              <div className="mt-1 flex justify-between gap-3 tabular-nums"><span className="opacity-60">Equity</span><span className="font-semibold">{fmt(shown)}</span></div>
              {showDd && <div className="flex justify-between gap-3 tabular-nums"><span className="opacity-60">Limit</span><span className="font-semibold text-rose-500 dark:text-rose-300">{fmt(floors[hi])}</span></div>}
              {showDd && <div className="flex justify-between gap-3 tabular-nums"><span className="opacity-60">Rezerva</span><span className="font-semibold">{fmt(shown - floors[hi])}</span></div>}
            </div>
          </>}
        </div>
      </div>
    </Card>
  );
}

type CalView = 'pnl' | 'count' | 'heat';
function Calendar({ stats, f, open }: { stats: TradeStats; f: Fmt; open: (d: Detail) => void }) {
  const last = stats.calendarData.length ? new Date(stats.calendarData[stats.calendarData.length - 1].date) : new Date();
  const [cursor, setCursor] = useState(() => new Date(last.getFullYear(), last.getMonth(), 1));
  const [view, setView] = useState<CalView>('pnl');
  const byDay = useMemo(() => new Map(stats.calendarData.map(d => [d.date.slice(0, 10), d])), [stats.calendarData]);
  const tradesByDay = useMemo(() => {
    const map = new Map<string, Trade[]>();
    for (const t of stats.trades) { const k = tradeDay(t); map.set(k, [...(map.get(k) ?? []), t]); }
    return map;
  }, [stats.trades]);
  const y = cursor.getFullYear(), m = cursor.getMonth();
  const lead = (new Date(y, m, 1).getDay() + 6) % 7;
  const days = new Date(y, m + 1, 0).getDate();
  const key = (d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const weeks: (number | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  const monthPnl = Array.from({ length: days }, (_, i) => byDay.get(key(i + 1))?.pnl ?? 0).reduce((a, b) => a + b, 0);
  const maxAbs = Math.max(1, ...stats.calendarData.map(d => Math.abs(d.pnl)));
  const maxCount = Math.max(1, ...[...tradesByDay.values()].map(t => t.length));
  const C = (v: number, fm: Fmt = f) => <Count value={v} format={fm} />;
  const openDay = (d: number) => {
    const ts = tradesByDay.get(key(d)) ?? [];
    const pnl = byDay.get(key(d))?.pnl ?? ts.reduce((a, t) => a + t.pnl, 0);
    const wins = ts.filter(t => t.pnl > 0).length;
    open({
      title: new Date(y, m, d).toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long' }),
      description: ts.length ? `${ts.length} ${ts.length === 1 ? 'obchod' : ts.length < 5 ? 'obchody' : 'obchodů'}` : 'Žádné obchody',
      rows: ts.length ? [['Výsledek dne', <span className={tone(pnl)}>{C(pnl)}</span>], ['Úspěšnost', `${Math.round((wins / ts.length) * 100)} %`], ['Nejlepší', C(Math.max(...ts.map(t => t.pnl)))], ['Nejhorší', C(Math.min(...ts.map(t => t.pnl)))]] : [],
      trades: ts, actions: ts.length > 0,
    });
  };
  const openWeek = (wk: (number | null)[], wi: number) => {
    const ds = wk.slice(0, 5).filter((d): d is number => d != null);
    const ts = ds.flatMap(d => tradesByDay.get(key(d)) ?? []);
    const pnl = ds.reduce((s, d) => s + (byDay.get(key(d))?.pnl ?? 0), 0);
    const traded = ds.filter(d => byDay.has(key(d)));
    open({
      title: `Týden ${wi + 1}`, description: ds.length ? `${ds[0]}. – ${ds[ds.length - 1]}. ${MONTHS[m].toLowerCase()}` : '',
      rows: [['Výsledek', <span className={tone(pnl)}>{C(pnl)}</span>], ['Obchodní dny', C(traded.length, int)], ['Zelené dny', C(traded.filter(d => (byDay.get(key(d))?.pnl ?? 0) > 0).length, int)], ['Obchody', C(ts.length, int)]],
      trades: [...ts].sort((a, b) => b.pnl - a.pnl).slice(0, 6),
    });
  };
  return (
    <Card className="col-span-2 flex flex-col gap-4 lg:col-span-6">
      <Title info={['Obchodní kalendář', 'Klepni na den pro jeho obchody, na týden pro souhrn. Přepínačem změníš, co buňky ukazují.']} right={<span className={`rounded-full bg-current/[0.06] px-3 py-1 text-sm font-semibold tabular-nums ${tone(monthPnl)}`}>{C(monthPnl)}</span>}>Obchodní kalendář</Title>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GlassButton size="sm" aria-label="Předchozí měsíc" onClick={() => setCursor(new Date(y, m - 1, 1))}>‹</GlassButton>
          <div className="min-w-[140px] text-center text-lg font-semibold">{MONTHS[m]} {y}</div>
          <GlassButton size="sm" aria-label="Další měsíc" onClick={() => setCursor(new Date(y, m + 1, 1))}>›</GlassButton>
        </div>
        <GlassTabs aria-label="Zobrazení" size="sm" value={view} onValueChange={v => setView(v as CalView)} options={[{ value: 'pnl', label: 'P&L' }, { value: 'count', label: 'Obchody' }, { value: 'heat', label: 'Teplo' }]} />
      </div>
      <div className="grid grid-cols-6 gap-1.5 text-center text-[11px] font-semibold opacity-45">
        {['Po', 'Út', 'St', 'Čt', 'Pá', 'Týden'].map(d => <div key={d}>{d}</div>)}
      </div>
      <div className="flex flex-col gap-1.5">
        {weeks.map((wk, wi) => {
          const weekPnl = wk.slice(0, 5).reduce<number>((s, d) => s + (d ? byDay.get(key(d))?.pnl ?? 0 : 0), 0);
          return (
            <div key={wi} className="grid grid-cols-6 gap-1.5">
              {wk.slice(0, 5).map((d, di) => {
                const v = d ? byDay.get(key(d)) : undefined;
                const n = d ? tradesByDay.get(key(d))?.length ?? 0 : 0;
                const a = v ? 0.35 + 0.55 * Math.min(1, Math.abs(v.pnl) / maxAbs) : 0;
                const bg = !v ? undefined : view === 'count' ? `rgba(99,102,241,${0.25 + 0.6 * (n / maxCount)})` : view === 'heat' ? (v.pnl >= 0 ? `rgba(16,185,129,${a * 0.9})` : `rgba(244,63,94,${a * 0.9})`) : (v.pnl >= 0 ? `rgba(16,185,129,${a})` : `rgba(244,63,94,${a})`);
                if (!d) return <div key={di} />;
                return (
                  <button key={di} type="button" onClick={() => openDay(d)} aria-label={`Den ${d}`}
                    className={`flex h-[54px] flex-col justify-between rounded-md p-1.5 text-right transition duration-200 hover:scale-[1.04] hover:ring-2 hover:ring-white/40 active:scale-95 ${v ? '' : 'bg-current/[0.04]'}`}
                    style={bg ? { background: bg } : undefined}>
                    <span className="text-[10px] tabular-nums opacity-60">{d}</span>
                    {v && view === 'pnl' && <span className="text-center text-[12px] font-semibold tabular-nums text-white">{C(v.pnl)}</span>}
                    {v && view === 'count' && <span className="text-center text-[12px] font-semibold tabular-nums text-white">{C(n, int)}×</span>}
                    {v && view === 'heat' && <span />}
                  </button>
                );
              })}
              <button type="button" onClick={() => openWeek(wk, wi)} className="flex h-[54px] flex-col items-center justify-center rounded-md bg-current/[0.06] transition hover:bg-current/[0.12] active:scale-95">
                <span className="text-[10px] opacity-50">T{wi + 1}</span>
                <span className={`text-[12px] font-semibold tabular-nums ${tone(weekPnl)}`}>{C(weekPnl)}</span>
              </button>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function TradeList({ trades, f }: { trades: Trade[]; f: Fmt }) {
  if (!trades.length) return null;
  return (
    <div className="flex max-h-[240px] flex-col gap-1 overflow-y-auto">
      {trades.map((t, i) => (
        <div key={t.id ?? i} className="flex items-center justify-between rounded-md bg-current/[0.05] px-3 py-2 text-sm">
          <div className="flex items-center gap-2">
            <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${t.direction === 'Long' ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300' : 'bg-rose-500/20 text-rose-600 dark:text-rose-300'}`}>{t.direction === 'Long' ? 'L' : 'S'}</span>
            <span className="font-semibold">{t.instrument || t.symbol || 'Obchod'}</span>
            <span className="text-[11px] opacity-50">{new Date(t.exitDate || t.date).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
          </div>
          <span className={`font-semibold tabular-nums ${tone(t.pnl)}`}>{f(t.pnl)}</span>
        </div>
      ))}
    </div>
  );
}

export type GlassUnit = Unit;
export default function GlassDashboard({ stats, unit: unitProp, look = 'soft', oled = false }: { stats: TradeStats; unit?: Unit; look?: GlassLook; oled?: boolean }) {
  const [unitOwn, setUnit] = useState<Unit>('usd');
  const unit = unitProp ?? unitOwn;
  const [detail, setDetail] = useState<Detail>(null);
  const f = useMemo(() => makeFmt(stats, unit), [stats, unit]);
  return (
    <OledCtx.Provider value={oled}><LookCtx.Provider value={look}>
    <div className="flex flex-col gap-4 text-neutral-900 dark:text-white">
      {!unitProp && <div className="flex items-center justify-end">
        <GlassTabs aria-label="Jednotky" size="sm" value={unit} onValueChange={v => setUnit(v as Unit)} options={[{ value: 'usd', label: '$' }, { value: 'pct', label: '%' }, { value: 'r', label: 'R' }]} />
      </div>}
      {stats.totalTrades === 0 ? (
        <div className={`${CSS_GLASS} rounded-lg p-10 text-center`}>
          <div className="text-lg font-semibold">Žádné obchody</div>
          <div className="mt-1 text-sm opacity-60">Pro zvolený režim a filtry tu nic není. Zkus jiné období nebo zruš filtry.</div>
        </div>
      ) : <div className="grid grid-cols-2 gap-4 lg:grid-cols-12">
        <Kpis stats={stats} f={f} open={setDetail} />
        <Equity stats={stats} f={f} />
        <Calendar stats={stats} f={f} open={setDetail} />
      </div>}
      <GlassDialog open={detail != null} onOpenChange={o => { if (!o) setDetail(null); }}>
        <GlassDialogContent>
          {detail && <>
            <GlassDialogTitle className="capitalize">{detail.title}</GlassDialogTitle>
            {detail.description && <GlassDialogDescription>{detail.description}</GlassDialogDescription>}
            {!!detail.rows?.length && (
              <div className="grid grid-cols-2 gap-x-6 gap-y-2 py-2 text-sm">
                {detail.rows.map(([k, v]) => <div key={k} className="flex justify-between gap-3"><span className="opacity-60">{k}</span><span className="font-semibold tabular-nums">{v}</span></div>)}
              </div>
            )}
            {detail.trades && <TradeList trades={detail.trades} f={f} />}
            <GlassDialogFooter>
              {detail.actions && <GlassButton onClick={() => toast('Ukázka', { description: 'V appce by se tu otevřel deník tohoto dne.' })}>Otevřít deník</GlassButton>}
              {detail.actions && <GlassButton onClick={() => toast('Ukázka', { description: 'V appce by AI rozebrala tento den.' })}>Analyzovat s AI</GlassButton>}
              <GlassDialogClose variant="solid">Zavřít</GlassDialogClose>
            </GlassDialogFooter>
          </>}
        </GlassDialogContent>
      </GlassDialog>
      <GlassToaster />
    </div>
    </LookCtx.Provider></OledCtx.Provider>
  );
}
