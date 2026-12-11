/** Náhled nočních změn na ukázkových datech (nic se neukládá, žádné spojení na Supabase ani brokera). */
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../index.css';
import Dashboard from '../../components/Dashboard';
import CommandPalette from '../../components/CommandPalette';
import TradeHistory from '../../components/TradeHistory';
import { calculateStats } from '../../services/analysis';
import { DEMO_ACCOUNT, buildDemoTrades, buildDemoPreps, buildDemoReviews } from './mockJournal';
import type { DashboardLayouts, DashboardWidgetConfig } from '../../types';

const W = (id: string, x: number, y: number, w: number, h: number, extra: Partial<DashboardWidgetConfig> = {}): DashboardWidgetConfig =>
  ({ id, label: id, visible: true, x, y, w, h, minW: 2, minH: 2, maxW: 12, maxH: 10, ...extra });

const params = new URLSearchParams(location.search);
/** Ukázková data končí 10. 12. 2026: briefing „teď“ = ten den večer (dnes zatím = 10. 12., včera = 9. 12.). */
const BRIEFING_NOW = new Date(2026, 11, 10, 22, 0).getTime();
if (params.get('theme') === 'light') { document.documentElement.classList.add('light-theme'); document.body.style.background = '#f1f5f9'; }
const BASE_LG: DashboardWidgetConfig[] = [
  W('kpi_pnl', 0, 0, 2, 2), W('kpi_winrate', 2, 0, 2, 2), W('kpi_profit_factor', 4, 0, 2, 2), W('kpi_day_winrate', 6, 0, 2, 2), W('avg_win_loss', 8, 0, 4, 2),
  W('equity', 0, 2, 6, 4), W('calendar', 6, 2, 6, 6),
  W('hourly_edge', 0, 6, 6, 4),
];
const EDGE_LG: DashboardWidgetConfig[] = [
  W('trader_score', 0, 10, 5, 4), W('auto_insights', 5, 10, 7, 5),
  W('breakdown_explorer', 0, 14, 5, 5), W('time_heatmap', 5, 15, 7, 4),
  W('underwater', 0, 19, 6, 4), W('result_distribution', 6, 19, 6, 4),
  W('stop_rules', 0, 23, 6, 4), W('position_calc', 6, 23, 6, 4), W('year_heatmap', 0, 27, 12, 3), W('excursion_analysis', 0, 30, 8, 5), W('period_compare', 8, 30, 4, 5), W('data_rules', 0, 35, 6, 5), W('review_queue', 6, 35, 6, 5), W('weekly_review', 0, 40, 6, 5), W('mistake_cost', 6, 40, 6, 5), W('setup_scorecard', 0, 45, 8, 5), W('hold_time', 8, 45, 4, 5), W('monthly_goals', 0, 50, 6, 5), W('today_briefing', 6, 50, 6, 5),
];

function App() {
  const trades = useMemo(() => buildDemoTrades(), []);
  const stats = useMemo(() => calculateStats(trades, DEMO_ACCOUNT.initialBalance), [trades]);
  const initial = params.get('view') === 'banner' ? BASE_LG : [...BASE_LG, ...EDGE_LG];
  const [layouts, setLayouts] = useState<DashboardLayouts>({ lg: initial, xxl: initial });
  const [palette, setPalette] = useState(params.get('view') === 'palette');
  const demoUser = { id: 'demo', email: 'demo@example.com', name: 'Demo', currency: 'USD', language: 'cs' } as never;
  if (params.get('view') === 'history') {
    return (
      <div className={`min-h-screen p-4 md:p-6 ${params.get('theme') === 'light' ? 'text-slate-900' : 'text-slate-100'}`}>
        <TradeHistory trades={trades} allTrades={trades} accounts={[DEMO_ACCOUNT]} onDelete={() => {}} onClear={() => {}}
          theme={(params.get('theme') as 'dark' | 'light') || 'dark'} emotions={[]} viewMode="grid" user={demoUser} exchangeRates={null as never} />
      </div>
    );
  }
  return (
    <div className={`min-h-screen p-4 md:p-6 ${params.get('theme') === 'light' ? 'text-slate-900' : 'text-slate-100'}`}>
      <CommandPalette open={palette} onClose={() => setPalette(false)} trades={trades} onNavigate={() => {}} onOpenTrade={() => {}}
        pages={[{ id: 'dashboard', label: 'Dashboard' }, { id: 'history', label: 'Historie obchodů' }, { id: 'journal', label: 'Deník' }, { id: 'lab', label: 'Lab' }, { id: 'ai', label: 'AI Coach' }, { id: 'live', label: 'LIVE' }, { id: 'settings', label: 'Nastavení' }]}
        actions={[{ id: 'review', label: 'Projít obchody k doplnění', run: () => {} }, { id: 'sidebar', label: 'Skrýt boční menu', shortcut: '⌘B', run: () => {} }, { id: 'theme', label: 'Přepnout na světlý motiv', run: () => {} }]} />
      <Dashboard
        stats={stats} theme={(params.get('theme') as 'dark' | 'light') || 'dark'} preps={buildDemoPreps(trades)} reviews={buildDemoReviews(trades)}
        layouts={layouts} sessions={[]} ironRules={[]} onUpdateLayouts={setLayouts} isEditing={false} accounts={[DEMO_ACCOUNT]} emotions={[]}
        viewMode="individual" exchangeRates={null} briefingNow={BRIEFING_NOW} allTrades={trades} user={{ id: 'demo', email: 'demo@example.com', name: 'Demo', currency: 'USD', language: 'cs' } as never}
      />
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
