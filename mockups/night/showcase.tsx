/** Náhled nočních změn na ukázkových datech (nic se neukládá, žádné spojení na Supabase ani brokera). */
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../index.css';
import Dashboard from '../../components/Dashboard';
import CommandPalette from '../../components/CommandPalette';
import WhatsNewDialog from '../../components/WhatsNewDialog';
import TradeHistory from '../../components/TradeHistory';
import { calculateStats } from '../../services/analysis';
import { DEMO_ACCOUNT, buildDemoTrades, buildDemoPreps, buildDemoReviews } from './mockJournal';
import type { Account, DashboardLayouts, DashboardWidgetConfig, Trade } from '../../types';

/** Ukázka více účtů: kopie části obchodů na dalších dvou prop účtech (deterministicky, bez rng).
 *  Analytika kopie slučuje (collapseCopies), takže ostatní widgety počítají rozhodnutí jednou. */
const COPY_ACCOUNTS: Account[] = [
  { ...DEMO_ACCOUNT, id: 'demo-acc-2', name: 'APEX 50K #7' },
  { ...DEMO_ACCOUNT, id: 'demo-acc-3', name: 'TOPSTEP 25K', initialBalance: 25000 },
];
/** `?accounts=3` = kopie na třech účtech (Srovnání účtů); výchozí ukázka má jeden účet. */
const MULTI = new URLSearchParams(location.search).get('accounts') === '3';
const DEMO_ACCOUNTS: Account[] = MULTI ? [DEMO_ACCOUNT, ...COPY_ACCOUNTS] : [DEMO_ACCOUNT];
function withCopies(base: Trade[]): Trade[] {
  const out: Trade[] = [...base];
  base.forEach((t, i) => {
    // APEX: stejná velikost, každý 2. obchod, slippage 1 tick MNQ/MES na kontrakt (občas 3 ticky).
    if (i % 2 === 0) {
      const slip = (t.positionSize || 1) * (t.instrument === 'MES' ? 1.25 : 0.5) * (i % 14 === 0 ? 3 : 1);
      out.push({ ...t, id: `${t.id}-apex`, accountId: 'demo-acc-2', pnl: Math.round(t.pnl - slip) });
    }
    // TOPSTEP: poloviční velikost (zaokrouhleno), P&L úměrně velikosti, každý 3. obchod, slippage 1 tick na kontrakt.
    if (i % 3 === 0) {
      const size = Math.max(1, Math.round((t.positionSize || 2) / 2));
      const slip = size * (t.instrument === 'MES' ? 1.25 : 0.5);
      out.push({ ...t, id: `${t.id}-top`, accountId: 'demo-acc-3', positionSize: size, riskAmount: t.riskAmount ? t.riskAmount * (size / (t.positionSize || 2)) : t.riskAmount, pnl: Math.round(t.pnl * (size / (t.positionSize || 2)) - slip) });
    }
  });
  return out;
}

const W = (id: string, x: number, y: number, w: number, h: number, extra: Partial<DashboardWidgetConfig> = {}): DashboardWidgetConfig =>
  ({ id, label: id, visible: true, x, y, w, h, minW: 2, minH: 2, maxW: 12, maxH: 10, ...extra });

const params = new URLSearchParams(location.search);
/** Ukázková data končí 10. 12. 2026: briefing „teď“ = ten den večer (dnes zatím = 10. 12., včera = 9. 12.). */
const BRIEFING_NOW = new Date(2026, 11, 10, 22, 0).getTime();
// Ukázka: vyplněné cíle měsíce (ve skutečné appce si je trader nastaví sám, výchozí jsou vypnuté).
try { if (!localStorage.getItem('alphatrade:monthly-goals:v1:live')) localStorage.setItem('alphatrade:monthly-goals:v1:live', JSON.stringify({ pnlTarget: 2000, dailyLossLimit: 500, maxTradesPerDay: 5, planPct: 80, cleanDays: true })); } catch { /* ukázka */ }
if (params.get('theme') === 'light') { document.documentElement.classList.add('light-theme'); document.body.style.background = '#f1f5f9'; }
const BASE_LG: DashboardWidgetConfig[] = [
  W('kpi_pnl', 0, 0, 2, 2), W('kpi_winrate', 2, 0, 2, 2), W('kpi_profit_factor', 4, 0, 2, 2), W('kpi_day_winrate', 6, 0, 2, 2), W('avg_win_loss', 8, 0, 4, 2),
  W('equity', 0, 2, 6, 3), W('calendar', 6, 2, 6, 6),
  W('hourly_edge', 0, 5, 6, 3),
];
// Nové widgety po řádcích se stejnou výškou (výška podle obsahu): konce řádků lícují, mřížka nemá díry.
const EDGE_LG: DashboardWidgetConfig[] = [
  W('trader_score', 0, 8, 5, 4), W('time_heatmap', 5, 8, 7, 4),
  W('auto_insights', 0, 12, 7, 4), W('breakdown_explorer', 7, 12, 5, 4),
  W('underwater', 0, 16, 6, 4), W('result_distribution', 6, 16, 6, 4),
  W('year_heatmap', 0, 20, 12, 3),
  W('excursion_analysis', 0, 23, 7, 5), W('period_compare', 7, 23, 5, 5),
  W('today_briefing', 0, 28, 4, 5), W('stop_rules', 4, 28, 4, 5), W('position_calc', 8, 28, 4, 5),
  W('data_rules', 0, 32, 6, 5), W('review_queue', 6, 32, 6, 5),
  W('setup_scorecard', 0, 37, 7, 4), W('mistake_cost', 7, 37, 5, 4),
  W('weekly_review', 0, 41, 4, 6), W('monthly_goals', 4, 41, 4, 6), W('hold_time', 8, 41, 4, 6),
  W('account_compare', 0, 47, 12, 4),
];
/** xxl (24 sloupců, ≥1920 px): stejné rozvržení, jen dvojnásobné šířky — jinak by vše sedělo v levé polovině. */
const toXxl = (items: DashboardWidgetConfig[]) => items.map(i => ({ ...i, x: i.x * 2, w: i.w * 2, maxW: 24 }));

function App() {
  const trades = useMemo(() => (MULTI ? withCopies(buildDemoTrades()) : buildDemoTrades()), []);
  const stats = useMemo(() => calculateStats(trades, DEMO_ACCOUNT.initialBalance), [trades]);
  const initial = params.get('view') === 'banner' ? BASE_LG : [...BASE_LG, ...EDGE_LG];
  const [layouts, setLayouts] = useState<DashboardLayouts>({ lg: initial, xxl: toXxl(initial) });
  const [palette, setPalette] = useState(params.get('view') === 'palette');
  const [news, setNews] = useState(params.get('view') === 'news');
  const demoUser = { id: 'demo', email: 'demo@example.com', name: 'Demo', currency: 'USD', language: 'cs' } as never;
  if (params.get('view') === 'history') {
    return (
      <div className={`min-h-screen p-4 md:p-6 ${params.get('theme') === 'light' ? 'text-slate-900' : 'text-slate-100'}`}>
        <TradeHistory trades={trades} allTrades={trades} accounts={DEMO_ACCOUNTS} onDelete={() => {}} onClear={() => {}}
          theme={(params.get('theme') as 'dark' | 'light') || 'dark'} emotions={[]} viewMode="grid" user={demoUser} exchangeRates={null as never} />
      </div>
    );
  }
  return (
    <div className={`min-h-screen p-4 md:p-6 ${params.get('theme') === 'light' ? 'text-slate-900' : 'text-slate-100'}`}>
      <CommandPalette open={palette} onClose={() => setPalette(false)} trades={trades} onNavigate={() => {}} onOpenTrade={() => {}}
        pages={[{ id: 'dashboard', label: 'Dashboard' }, { id: 'history', label: 'Historie obchodů' }, { id: 'journal', label: 'Deník' }, { id: 'lab', label: 'Lab' }, { id: 'ai', label: 'AI Coach' }, { id: 'live', label: 'LIVE' }, { id: 'settings', label: 'Nastavení' }]}
        actions={[{ id: 'whats-new', label: 'Co je nového', badge: 'Nové', run: () => setNews(true) }, { id: 'review', label: 'Projít obchody k doplnění', run: () => {} }, { id: 'sidebar', label: 'Skrýt boční menu', shortcut: '⌘B', run: () => {} }, { id: 'theme', label: 'Přepnout na světlý motiv', run: () => {} }]} />
      <WhatsNewDialog open={news} onClose={() => setNews(false)} />
      <Dashboard
        stats={stats} theme={(params.get('theme') as 'dark' | 'light') || 'dark'} preps={buildDemoPreps(trades)} reviews={buildDemoReviews(trades)}
        layouts={layouts} sessions={[]} ironRules={[]} onUpdateLayouts={setLayouts} isEditing={false} accounts={DEMO_ACCOUNTS} emotions={[]}
        viewMode="individual" exchangeRates={null} briefingNow={BRIEFING_NOW} allTrades={trades} user={{ id: 'demo', email: 'demo@example.com', name: 'Demo', currency: 'USD', language: 'cs' } as never}
      />
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
