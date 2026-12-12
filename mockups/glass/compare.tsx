// Ukázka (12. 12.): skutečný dashboard appky s ukázkovými daty, dvakrát:
// současný vzhled (sidebar vlevo) a skleněný (stejná kostra, menu dole).
// Jen zobrazení, nic se neukládá ani neposílá.
import '../../index.css';
import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Dashboard from '../../components/Dashboard';
import GlassDashboard from '../../components/glass/GlassDashboard';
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
    <header className={`floating-glass-header header-clear absolute left-4 right-4 top-4 z-40 flex items-center justify-between rounded-lg px-6 py-3 lg:top-6 lg:right-6 ${glass ? 'lg:left-6' : 'lg:left-[264px]'} ${glass ? '!rounded-[22px]' : ''}`}>
      {controls && <GlassUnderlay className="rounded-[22px]" />}
      <div className="relative z-10 text-lg font-semibold">Dashboard</div>
      <div className="relative z-10 flex items-center gap-2 text-sm text-[var(--text-secondary)]">Funded 50K · Tento měsíc</div>
    </header>
  );
}

function Dock() {
  const [tab, setTab] = useState('dashboard');
  return (
    <nav className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-3 pb-[max(16px,env(safe-area-inset-bottom))]">
      <GlassCard tint={0.8} blur={14} className="pointer-events-auto max-w-full !rounded-full !p-1 shadow-[0_18px_50px_rgba(0,0,0,0.35)]">
        <GlassTabs aria-label="Navigace" size="lg" value={tab} onValueChange={setTab}
          className="!bg-transparent !p-0 [&_button]:!h-[56px] [&_button]:!px-3 sm:[&_button]:!px-4"
          options={NAV.map(([id, label, d]) => ({ value: id, 'aria-label': label, label: <span className="flex flex-col items-center gap-1 text-[10px] font-semibold leading-none [&_svg]:!size-[21px]">{svg(d)}<span className="hidden min-[400px]:block">{label}</span></span> }))} />
      </GlassCard>
    </nav>
  );
}

function Shell({ glass, theme }: { glass: boolean; theme: 'dark' | 'light' }) {
  const stats = useMemo(() => calculateStats(TRADES, 50000), []);
  return (
    <>
      <AppBackground settings={DEFAULT_APPEARANCE} dark={theme !== 'light'} />
      <div className="flex h-screen overflow-hidden bg-[var(--bg-page)] font-sans text-[var(--text-primary)]">
        {!glass && <OldSidebar />}
        <main className={`relative flex h-screen flex-1 flex-col overflow-hidden ${glass ? '' : 'lg:pl-[240px]'}`}>
          <Header glass={glass} />
          <div className={`flex-1 overflow-y-auto px-4 pt-24 lg:px-6 lg:pt-28 ${glass ? 'pb-32' : 'pb-24 lg:pb-8'}`}>
            {glass ? <GlassDashboard stats={stats} /> : <Dashboard stats={stats} theme={theme} preps={[]} reviews={[]} layouts={LAYOUTS} sessions={[]} ironRules={[]}
              onUpdateLayouts={() => {}} isEditing={false} accounts={[ACC]} emotions={[]} viewMode="combined" dashboardMode="combined"
              user={USER} pnlDisplayMode="usd" exchangeRates={null} allTrades={TRADES} payouts={[]} drawdownSummaries={[]} />}
          </div>
        </main>
        {glass && <Dock />}
      </div>
    </>
  );
}

function Root() {
  const [glass, setGlass] = useState(params.get('v') !== 'old');
  const [theme, setTheme] = useState<'dark' | 'light'>(params.get('theme') === 'light' ? 'light' : 'dark');
  const { setLevel } = useGlassUi();
  useEffect(() => { setLevel(glass ? 'controls' : 'off'); }, [glass, setLevel]);
  useEffect(() => { document.documentElement.classList.toggle('light-theme', theme === 'light'); }, [theme]);
  return (
    <>
      <Shell key={`${glass}-${theme}`} glass={glass} theme={theme} />
      <div className="fixed left-1/2 bottom-[96px] lg:bottom-auto lg:top-2 z-[60] flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/70 p-1 text-[12px] font-semibold text-white shadow-lg backdrop-blur">
        {(['old', 'glass'] as const).map(v => (
          <button key={v} type="button" onClick={() => setGlass(v === 'glass')} className={`rounded-full px-3 py-1.5 ${glass === (v === 'glass') ? 'bg-white text-black' : 'opacity-80'}`}>{v === 'old' ? 'Současný' : 'Skleněný'}</button>
        ))}
        <button type="button" onClick={() => setTheme(t => (t === 'light' ? 'dark' : 'light'))} className="rounded-full px-3 py-1.5 opacity-80">{theme === 'light' ? 'Tmavý' : 'Světlý'}</button>
      </div>
    </>
  );
}

localStorage.setItem('alphatrade.glassUi', params.get('v') === 'old' ? 'off' : 'controls');
createRoot(document.getElementById('root')!).render(<GlassUiProvider><Root /></GlassUiProvider>);
