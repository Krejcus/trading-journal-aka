// Ukázka (12. 12.): skutečný dashboard appky s ukázkovými daty, dvakrát:
// současný vzhled (sidebar vlevo) a skleněný (stejná kostra, menu dole).
// Jen zobrazení, nic se neukládá ani neposílá.
import '../../index.css';
import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Dashboard from '../../components/Dashboard';
import GlassDashboard, { type GlassUnit, type GlassLook } from '../../components/glass/GlassDashboard';
import { GlassPopover, GlassPopoverTrigger, GlassPopoverContent, GlassPopoverTitle } from '../../components/liquid-glass/glass-popover';
import { GlassButton } from '../../components/liquid-glass/glass-button';
import { Checkbox } from '../../components/liquid-glass/controls/Checkbox';
import AppBackground from '../../components/AppBackground';
import { DEFAULT_APPEARANCE } from '../../lib/appearance';
import { calculateStats } from '../../services/analysis';
import { GlassUiProvider, useGlassUi } from '../../lib/glassUi';
import { GlassUnderlay } from '../../components/liquid-glass/GlassUnderlay';
import { GlassCard } from '../../components/liquid-glass/glass-card';
import { GlassTabs } from '../../components/liquid-glass/glass-tabs';
import type { Trade, Account, DashboardLayouts, User } from '../../types';

const params = new URLSearchParams(location.search);
let seed = 11;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const ACC: Account = { id: 'acc1', name: 'Funded 50K', initialBalance: 50000, type: 'Funded', status: 'Active', currency: 'USD', createdAt: Date.now() - 200 * 864e5, phase: 'Funded' } as Account;
const TRADES: Trade[] = [];
for (let d = 150; d >= 0; d--) {
  const day = new Date(Date.now() - d * 864e5);
  if (day.getDay() === 0 || day.getDay() === 6) continue;
  const n = Math.floor(rnd() * 3);
  for (let i = 0; i < n; i++) {
    const win = rnd() < 0.55;
    const risk = 250;
    const pnl = Math.round(win ? risk * (0.8 + rnd() * 1.7) : -risk * (0.5 + rnd() * 0.5));
    const ts = new Date(day).setHours(15 + i, Math.floor(rnd() * 59));
    const iso = new Date(ts).toISOString().slice(0, 10);
    TRADES.push({ id: `t${d}-${i}`, accountId: 'acc1', signal: ['Sweep', 'ORB', 'Pullback'][Math.floor(rnd() * 3)], pnl, riskAmount: risk, runUp: Math.abs(pnl) * 1.2, drawdown: -risk * 0.4, date: iso, entryDate: iso, exitDate: iso, direction: rnd() < 0.6 ? 'Long' : 'Short', outcome: pnl > 0 ? 'Win' : pnl < 0 ? 'Loss' : 'BE', timestamp: ts, entryTime: ts, duration: '12m', durationMinutes: 12, instrument: 'MNQ', symbol: 'MNQ' } as Trade);
  }
}
const ACC2: Account = { ...ACC, id: 'acc2', name: 'Challenge 100K', initialBalance: 100000, type: 'Challenge', phase: 'Challenge' } as unknown as Account;
const CH_TRADES: Trade[] = [];
for (let d = 90; d >= 0; d--) {
  const day = new Date(Date.now() - d * 864e5);
  if (day.getDay() === 0 || day.getDay() === 6 || rnd() < 0.45) continue;
  const win = rnd() < 0.5;
  const pnl = Math.round(win ? 500 * (0.8 + rnd() * 1.6) : -500 * (0.5 + rnd() * 0.5));
  const ts = new Date(day).setHours(16, Math.floor(rnd() * 59));
  const iso = new Date(ts).toISOString().slice(0, 10);
  const base = TRADES[0];
  CH_TRADES.push({ ...base, id: `c${d}`, accountId: 'acc2', pnl, riskAmount: 500, date: iso, entryDate: iso, exitDate: new Date(ts).toISOString(), direction: rnd() < 0.5 ? 'Long' : 'Short', signal: ['Sweep', 'ORB', 'Pullback'][Math.floor(rnd() * 3)] } as Trade);
}
const W = (id: string, label: string, x: number, y: number, w: number, h: number) => ({ id, label, visible: true, x, y, w, h, minW: 2, minH: 2, maxW: 12, maxH: 10 });
const LAYOUTS: DashboardLayouts = {
  lg: [
    W('kpi_pnl', 'Net P&L', 0, 0, 2, 2), W('kpi_winrate', 'Win Rate', 2, 0, 2, 2), W('kpi_profit_factor', 'Profit Factor', 4, 0, 2, 2),
    W('kpi_day_winrate', 'Day win %', 6, 0, 2, 2), W('prop_drawdown_room', 'DD prostor', 8, 0, 2, 2), W('avg_win_loss', 'Avg Win/Loss', 10, 0, 2, 2),
    W('equity', 'Equity Curve', 0, 2, 6, 5), W('calendar', 'Kalendář', 6, 2, 6, 6),
  ],
};
const USER = { id: 'demo', email: '', name: 'Filip' } as User;

const svg = (d: string) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
const NAV = [
  ['dashboard', 'Přehled', 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z'],
  ['journal', 'Deník', 'M4 19.5V5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2zM8 7h8M8 11h6'],
  ['history', 'Historie', 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01'],
  ['live', 'LIVE', 'M3 12h4l3 8 4-16 3 8h4'],
  ['lab', 'Lab', 'M9 3h6M10 3v6L4 20h16L14 9V3'],
  ['settings', 'Nastavení', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z'],
] as const;

function OldSidebar() {
  return (
    <div className="fixed left-6 top-6 bottom-6 z-40 hidden w-[216px] lg:block">
      <div className="sidebar-glass floating-glass-header relative flex h-full flex-col gap-1 overflow-hidden rounded-lg p-4">
        <div className="mb-5 px-2 text-lg font-bold tracking-tight">AlphaTrade</div>
        {NAV.map(([id, label, d]) => (
          <div key={id} className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium [&_svg]:size-[18px] ${id === 'dashboard' ? 'bg-[var(--bg-hover,rgba(255,255,255,0.08))] text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>{svg(d)}{label}</div>
        ))}
      </div>
    </div>
  );
}

function Header({ glass }: { glass: boolean }) {
  const { controls } = useGlassUi();
  return (
    <header className={`floating-glass-header header-clear absolute left-4 right-4 top-4 z-40 flex items-center justify-between rounded-lg px-6 py-3 lg:top-6 lg:right-6 ${glass ? 'lg:left-6' : 'lg:left-[264px]'}`}>
      {controls && <GlassUnderlay className="rounded-lg" />}
      <div className="relative z-10 text-lg font-semibold">Dashboard</div>
      <div className="relative z-10 flex items-center gap-2 text-sm text-[var(--text-secondary)]">Funded 50K · Tento měsíc</div>
    </header>
  );
}

import { EDGE_OPTICS } from '../../components/glass/GlassDashboard';
type Mode = 'all' | 'funded' | 'challenge';
type Period = 'week' | 'month' | '3m' | 'all';
type Dir = 'all' | 'Long' | 'Short';
const MODES: [Mode, string, string][] = [['all', 'Vše', '#fb923c'], ['funded', 'Funded', '#34d399'], ['challenge', 'Challenge', '#60a5fa']];
const SETUPS = ['Sweep', 'ORB', 'Pullback'];
type Theme = 'dark' | 'light' | 'oled';
const nextTheme = (t: Theme): Theme => (t === 'dark' ? 'light' : t === 'light' ? 'oled' : 'dark');
type Filters = { mode: Mode; period: Period; dir: Dir; setups: string[]; unit: GlassUnit; look: GlassLook };

function TopBar({ f, set, theme, onTheme, hidden, count }: { f: Filters; set: (p: Partial<Filters>) => void; theme: string; onTheme: () => void; hidden: boolean; count: number }) {
  const mode = MODES.find(m => m[0] === f.mode)!;
  const active = (f.dir !== 'all' ? 1 : 0) + (f.setups.length < SETUPS.length ? 1 : 0);
  const sub = `${f.mode === 'all' ? '2 účty' : mode[1]} · ${{ week: 'tento týden', month: 'posledních 30 dní', '3m': '3 měsíce', all: 'vše' }[f.period]} · ${count} obchodů`;
  return (
    <div className={`fixed inset-x-4 top-4 z-40 transition-all duration-500 lg:inset-x-6 lg:top-6 ${hidden ? '-translate-y-[140%] opacity-0' : ''}`} style={{ transitionTimingFunction: 'cubic-bezier(.3,1.3,.5,1)' }}>
      <GlassCard tint={0.8} blur={14} optics={EDGE_OPTICS} className="!rounded-lg px-3 py-2 shadow-[0_18px_50px_rgba(0,0,0,0.3)] sm:px-4">
        <div className="flex items-center gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-cyan-400 to-violet-500 text-lg font-black text-white shadow-[0_0_16px_rgba(34,211,238,.45)]">α</div>
          <div className="min-w-0 flex-1 lg:flex-none">
            <div className="text-[17px] font-extrabold leading-tight tracking-tight">Dashboard</div>
            <div className="flex items-center gap-1.5 truncate text-[11px] opacity-60"><span className="relative flex size-1.5"><span className="absolute inline-flex size-full animate-ping rounded-full opacity-75" style={{ background: mode[2] }} /><span className="relative inline-flex size-1.5 rounded-full" style={{ background: mode[2] }} /></span>{sub}</div>
          </div>
          <div className="hidden flex-1 justify-center lg:flex">
            <GlassTabs aria-label="Režim" size="sm" value={f.mode} onValueChange={v => set({ mode: v as Mode })}
              options={MODES.map(([v, l, c]) => ({ value: v, label: <span className="flex items-center gap-1.5"><span className="size-1.5 rounded-full" style={{ background: c }} />{l}</span> }))} />
          </div>
          <div className="hidden md:block">
            <GlassTabs aria-label="Období" size="sm" value={f.period} onValueChange={v => set({ period: v as Period })} options={[{ value: 'week', label: 'T' }, { value: 'month', label: '30D' }, { value: '3m', label: '3M' }, { value: 'all', label: 'Vše' }]} />
          </div>
          <div className="hidden xl:block">
            <GlassTabs aria-label="Jednotky" size="sm" value={f.unit} onValueChange={v => set({ unit: v as GlassUnit })} options={[{ value: 'usd', label: '$' }, { value: 'pct', label: '%' }, { value: 'r', label: 'R' }]} />
          </div>
          <GlassPopover>
            <GlassPopoverTrigger className="relative" aria-label="Filtry">
              <span className="flex items-center gap-1.5"><svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M4 6h16M7 12h10M10 18h4" /></svg><span className="hidden sm:inline">Filtry</span></span>
              {active > 0 && <span className="absolute -right-1 -top-1 grid size-4 place-items-center rounded-full bg-sky-500 text-[10px] font-bold text-white">{active}</span>}
            </GlassPopoverTrigger>
            <GlassPopoverContent align="end" className="w-[290px]">
              <GlassPopoverTitle>Co zobrazit</GlassPopoverTitle>
              <div className="mt-2 flex flex-col gap-3 text-sm">
                <div className="lg:hidden"><div className="mb-1 text-[11px] font-semibold uppercase opacity-55">Režim</div>
                  <GlassTabs aria-label="Režim" size="sm" value={f.mode} onValueChange={v => set({ mode: v as Mode })} options={MODES.map(([v, l]) => ({ value: v, label: l }))} /></div>
                <div className="md:hidden"><div className="mb-1 text-[11px] font-semibold uppercase opacity-55">Období</div>
                  <GlassTabs aria-label="Období" size="sm" value={f.period} onValueChange={v => set({ period: v as Period })} options={[{ value: 'week', label: 'T' }, { value: 'month', label: '30D' }, { value: '3m', label: '3M' }, { value: 'all', label: 'Vše' }]} /></div>
                <div className="xl:hidden"><div className="mb-1 text-[11px] font-semibold uppercase opacity-55">Jednotky</div>
                  <GlassTabs aria-label="Jednotky" size="sm" value={f.unit} onValueChange={v => set({ unit: v as GlassUnit })} options={[{ value: 'usd', label: '$' }, { value: 'pct', label: '%' }, { value: 'r', label: 'R' }]} /></div>
                <div><div className="mb-1 text-[11px] font-semibold uppercase opacity-55">Směr</div>
                  <GlassTabs aria-label="Směr" size="sm" value={f.dir} onValueChange={v => set({ dir: v as Dir })} options={[{ value: 'all', label: 'Oba' }, { value: 'Long', label: 'Long' }, { value: 'Short', label: 'Short' }]} /></div>
                <div><div className="mb-1 text-[11px] font-semibold uppercase opacity-55">Setupy</div>
                  <div className="flex flex-col gap-1.5">{SETUPS.map(x => <Checkbox key={x} label={x} checked={f.setups.includes(x)} color="#0ea5e9" onChange={on => set({ setups: on ? [...f.setups, x] : f.setups.filter(y => y !== x) })} />)}</div></div>
                <div><div className="mb-1 text-[11px] font-semibold uppercase opacity-55">Sklo karet</div>
                  <GlassTabs aria-label="Sklo" size="sm" value={f.look} onValueChange={v => set({ look: v as GlassLook })} options={[{ value: 'soft', label: 'Matné' }, { value: 'rim', label: 'Okraj' }]} /></div>
                {active > 0 && <GlassButton size="sm" onClick={() => set({ dir: 'all', setups: SETUPS })}>Zrušit filtry</GlassButton>}
              </div>
            </GlassPopoverContent>
          </GlassPopover>
          <GlassButton size="sm" aria-label="Motiv" onClick={onTheme} className="!w-10 !px-0">{theme === 'light' ? '☀︎' : theme === 'oled' ? '●' : '☾'}</GlassButton>
        </div>
      </GlassCard>
    </div>
  );
}

function Dock() {
  const [tab, setTab] = useState('dashboard');
  return (
    <nav className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-3 pb-[max(16px,env(safe-area-inset-bottom))]">
      <GlassCard tint={0.8} blur={14} optics={EDGE_OPTICS} className="pointer-events-auto max-w-full !rounded-full !p-1 shadow-[0_18px_50px_rgba(0,0,0,0.35)]">
        <GlassTabs aria-label="Navigace" size="lg" value={tab} onValueChange={setTab}
          className="!bg-transparent !p-0 [&_button]:!h-[56px] [&_button]:!px-3 sm:[&_button]:!px-4"
          options={NAV.map(([id, label, d]) => ({ value: id, 'aria-label': label, label: <span className="flex flex-col items-center gap-1 text-[10px] font-semibold leading-none [&_svg]:!size-[21px]">{svg(d)}<span className="hidden min-[400px]:block">{label}</span></span> }))} />
      </GlassCard>
    </nav>
  );
}

function GlassShell({ theme, onTheme }: { theme: Theme; onTheme: () => void }) {
  const [f, setF] = useState<Filters>({ mode: 'all', period: 'all', dir: 'all', setups: SETUPS, unit: 'usd', look: 'soft' });
  const set = (p: Partial<Filters>) => setF(x => ({ ...x, ...p }));
  const [hidden, setHidden] = useState(false);
  const lastY = React.useRef(0);
  // Scrolluje celá stránka, ne vnitřní box: sklo pak při scrollu nemusí znovu „fotit“
  // obsah pod sebou (u scrollujícího boxu to knihovna dělá při každém posunu = sekání).
  useEffect(() => {
    const on = () => { const y = window.scrollY; setHidden(y > 80 && y > lastY.current); lastY.current = y; };
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  const { trades, stats } = useMemo(() => {
    const now = Date.now();
    const from = { week: now - 7 * 864e5, month: now - 31 * 864e5, '3m': now - 92 * 864e5, all: 0 }[f.period];
    const pool = f.mode === 'funded' ? TRADES : f.mode === 'challenge' ? CH_TRADES : [...TRADES, ...CH_TRADES].sort((x, y) => (x.exitDate || x.date).localeCompare(y.exitDate || y.date));
    const t = pool.filter(x => new Date(x.exitDate || x.date).getTime() >= from && (f.dir === 'all' || x.direction === f.dir) && f.setups.includes(x.signal || ''));
    const init = f.mode === 'funded' ? 50000 : f.mode === 'challenge' ? 100000 : 150000;
    return { trades: t, stats: calculateStats(t, init) };
  }, [f.mode, f.period, f.dir, f.setups]);
  return (
    <>
      {theme !== 'oled' && <AppBackground settings={DEFAULT_APPEARANCE} dark={theme !== 'light'} />}
      <div className="min-h-screen font-sans text-[var(--text-primary)]">
        <main className="relative">
          <TopBar f={f} set={set} theme={theme} onTheme={onTheme} hidden={hidden} count={trades.length} />
          <div className="px-4 pb-32 pt-24 lg:px-6 lg:pt-28">
            <GlassDashboard stats={stats} unit={f.unit} look={f.look} oled={theme === 'oled'} />
          </div>
        </main>
        <Dock />
      </div>
    </>
  );
}

function Shell({ glass, theme, onTheme }: { glass: boolean; theme: Theme; onTheme: () => void }) {
  const stats = useMemo(() => calculateStats(TRADES, 50000), []);
  if (glass) return <GlassShell theme={theme} onTheme={onTheme} />;
  return (
    <>
      {theme !== 'oled' && <AppBackground settings={DEFAULT_APPEARANCE} dark={theme !== 'light'} />}
      <div className="flex h-screen overflow-hidden bg-[var(--bg-page)] font-sans text-[var(--text-primary)]">
        <OldSidebar />
        <main className="relative flex h-screen flex-1 flex-col overflow-hidden lg:pl-[240px]">
          <Header glass={false} />
          <div className="flex-1 overflow-y-auto px-4 pt-24 lg:px-6 lg:pt-28 pb-24 lg:pb-8">
            <Dashboard stats={stats} theme={theme} preps={[]} reviews={[]} layouts={LAYOUTS} sessions={[]} ironRules={[]}
              onUpdateLayouts={() => {}} isEditing={false} accounts={[ACC]} emotions={[]} viewMode="combined" dashboardMode="combined"
              user={USER} pnlDisplayMode="usd" exchangeRates={null} allTrades={TRADES} payouts={[]} drawdownSummaries={[]} />
          </div>
        </main>
      </div>
    </>
  );
}

function Root() {
  const [glass, setGlass] = useState(params.get('v') !== 'old');
  const [theme, setTheme] = useState<Theme>((['light', 'oled'].includes(params.get('theme') || '') ? params.get('theme') : 'dark') as Theme);
  const { setLevel } = useGlassUi();
  useEffect(() => { setLevel(glass ? 'controls' : 'off'); }, [glass, setLevel]);
  useEffect(() => { document.documentElement.classList.toggle('light-theme', theme === 'light'); document.documentElement.classList.toggle('oled-theme', theme === 'oled'); }, [theme]);
  return (
    <>
      <Shell key={`${glass}-${theme}`} glass={glass} theme={theme} onTheme={() => setTheme(nextTheme)} />
      <div className="fixed left-1/2 bottom-[96px] lg:bottom-6 lg:left-6 lg:translate-x-0 z-[60] flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/70 p-1 text-[12px] font-semibold text-white shadow-lg backdrop-blur">
        {(['old', 'glass'] as const).map(v => (
          <button key={v} type="button" onClick={() => setGlass(v === 'glass')} className={`rounded-full px-3 py-1.5 ${glass === (v === 'glass') ? 'bg-white text-black' : 'opacity-80'}`}>{v === 'old' ? 'Současný' : 'Skleněný'}</button>
        ))}
        <button type="button" onClick={() => setTheme(nextTheme)} className="rounded-full px-3 py-1.5 opacity-80">{theme === 'dark' ? 'Světlý' : theme === 'light' ? 'OLED' : 'Tmavý'}</button>
      </div>
    </>
  );
}

localStorage.setItem('alphatrade.glassUi', params.get('v') === 'old' ? 'off' : 'controls');
createRoot(document.getElementById('root')!).render(<GlassUiProvider><Root /></GlassUiProvider>);
