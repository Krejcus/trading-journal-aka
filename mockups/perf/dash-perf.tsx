// Měření skutečného dashboardu (13. 12. 2026): jak dlouho trvá překreslení při
// změně filtru / účtu pro 150 až 10 000 obchodů. Jen měření, nic neukládá.
// Použití: ?n=1000  → window.__perf() vrátí časy (ms).
import '../../index.css';
import React, { Profiler, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import Dashboard from '../../components/Dashboard';
import { calculateStats } from '../../services/analysis';
import { GlassUiProvider } from '../../lib/glassUi';
import type { Trade, Account, DashboardLayouts, User, TradeStats } from '../../types';

const params = new URLSearchParams(location.search);
const N = Number(params.get('n') || 150);
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const ACCS = ['a1', 'a2', 'a3'].map((id, i) => ({ id, name: `Účet ${i + 1}`, initialBalance: 50000, type: 'Funded', status: 'Active', currency: 'USD', createdAt: Date.now() - 900 * 864e5, phase: 'Funded' } as Account));
const TRADES: Trade[] = [];
const days = Math.max(60, Math.ceil(N / 6));
for (let i = 0; i < N; i++) {
  const d = days - Math.floor((i / N) * days);
  const ts = Date.now() - d * 864e5 + (i % 6) * 3600e3;
  const win = rnd() < 0.55, risk = 250;
  const pnl = Math.round(win ? risk * (0.8 + rnd() * 1.7) : -risk * (0.5 + rnd() * 0.5));
  const iso = new Date(ts).toISOString();
  TRADES.push({ id: `t${i}`, accountId: ACCS[i % 3].id, signal: ['Sweep', 'ORB', 'Pullback'][i % 3], pnl, riskAmount: risk, runUp: Math.abs(pnl) * 1.2, drawdown: -risk * 0.4, date: iso.slice(0, 10), entryDate: iso, exitDate: iso, timestamp: ts, direction: i % 2 ? 'Long' : 'Short', instrument: 'MNQ', entryPrice: 100, exitPrice: 101, quantity: 1, duration: '12m', durationMinutes: 12 } as unknown as Trade);
}
const W = (id: string, x: number, y: number, w: number, h: number) => ({ id, label: id, visible: true, x, y, w, h, minW: 2, minH: 2, maxW: 12, maxH: 10 });
const LAYOUTS: DashboardLayouts = { lg: [W('kpi_pnl', 0, 0, 2, 2), W('kpi_winrate', 2, 0, 2, 2), W('kpi_profit_factor', 4, 0, 2, 2), W('prop_drawdown_room', 6, 0, 3, 2), W('discipline', 0, 2, 12, 4), W('equity', 0, 6, 6, 4), W('calendar', 6, 6, 6, 6), W('bt_monte_carlo', 0, 10, 6, 5)] };
const ONLY = (params.get('only') || '').split(',').filter(Boolean);
if (ONLY.length) LAYOUTS.lg = LAYOUTS.lg.filter(w => ONLY.includes(w.id));
const USER = { id: 'demo', email: '', name: 'Test' } as User;
const VIEWS: { trades: Trade[]; stats: TradeStats }[] = [TRADES, TRADES.filter(t => t.accountId === 'a1')].map(t => ({ trades: t, stats: calculateStats(t, 50000) }));

let commit = 0;
let setView: (i: number) => void = () => {};
function App() {
  const [i, set] = useState(0);
  setView = set;
  const v = VIEWS[i];
  return (
    <Profiler id="dash" onRender={(_id, _phase, actual) => { commit += actual; }}>
      <div className="min-h-screen bg-[var(--bg-page)] p-6 text-[var(--text-primary)]">
        <Dashboard stats={v.stats} theme="dark" preps={[]} reviews={[]} layouts={LAYOUTS} sessions={[]} ironRules={[]} onUpdateLayouts={() => {}} isEditing={false}
          accounts={ACCS} emotions={[]} viewMode="combined" dashboardMode="combined" user={USER} pnlDisplayMode="usd" exchangeRates={null} allTrades={v.trades} payouts={[]} drawdownSummaries={[]} />
      </div>
    </Profiler>
  );
}
createRoot(document.getElementById('root')!).render(<GlassUiProvider><App /></GlassUiProvider>);

const frame = () => new Promise<number>(r => requestAnimationFrame(() => setTimeout(() => r(performance.now()), 0)));
(window as any).__perf = async (rounds = 10) => {
  const sync: number[] = [], react: number[] = [], paint: number[] = [];
  for (let r = 0; r < rounds; r++) {
    commit = 0;
    const t0 = performance.now();
    flushSync(() => setView((r + 1) % 2));
    sync.push(performance.now() - t0);
    paint.push((await frame()) - t0);
    react.push(commit);
    await new Promise(res => setTimeout(res, 1300));
  }
  const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
  return { n: N, sync: +med(sync).toFixed(1), react: +med(react).toFixed(1), paint: +med(paint).toFixed(1), max: +Math.max(...paint).toFixed(1) };
};
