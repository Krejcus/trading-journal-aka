// Náhled: skutečný Dashboard z appky s vymyšlenými obchody a vypínačem 3D widgetů. Nic neukládá ani nenačítá.
import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Dashboard from '../../components/Dashboard';
import { calculateStats } from '../../services/analysis';
import { setEquityLook, setWidgets3d, useEquityLook, useWidgets3d, type EquityLook } from '../../services/widgets3dLook';
import type { Account, DashboardWidgetConfig, PnLDisplayMode, Trade } from '../../types';
import { TRADES } from './data';
import '../../index.css';

const query = new URLSearchParams(location.search);
const START = 50000;
const pad = (value: number) => String(value).padStart(2, '0');
const trades: Trade[] = TRADES.map(t => {
  const date = `2026-${pad(t.m + 1)}-${pad(t.d)}`, time = `${pad(Math.floor(t.min / 60))}:${pad(t.min % 60)}`, timestamp = new Date(`${date}T${time}:00`).getTime();
  return {
    id: `demo-${t.id}`, accountId: 'demo', instrument: 'NQ', symbol: 'NQ', signal: t.setup, pnl: t.usd, riskAmount: Math.abs(t.r) > 0.01 ? Math.abs(t.usd / t.r) : 250, runUp: Math.max(0, t.usd), drawdown: Math.min(0, t.usd),
    date, time, entryDate: date, entryTime: timestamp, timestamp, direction: t.side === 'long' ? 'Long' : 'Short', duration: `${t.hold}m`, durationMinutes: t.hold, entryPrice: t.entry,
    executionStatus: t.off ? 'Invalid' : 'Valid', isValid: !t.off, notes: t.note, emotions: [], mistakes: [],
  } as Trade;
});
const account = { id: 'demo', name: 'Ukázkový účet', initialBalance: START, type: 'Funded', phase: 'Funded', status: 'Active', currency: 'USD', createdAt: new Date('2026-01-01').getTime() } as Account;
const widget = (id: string, label: string, x: number, y: number, w: number, h: number): DashboardWidgetConfig => ({ id, label, visible: true, x, y, w, h, showDisciplinedCurve: query.has('plan') } as DashboardWidgetConfig);
const layout = [
  widget('kpi_pnl', 'Net P&L', 0, 0, 2, 2), widget('kpi_winrate', 'Win Rate', 2, 0, 2, 2), widget('kpi_profit_factor', 'Profit Factor', 4, 0, 2, 2),
  widget('kpi_day_winrate', 'Day win %', 6, 0, 2, 2), widget('kpi_max_drawdown', 'Max Drawdown', 8, 0, 2, 2), widget('avg_win_loss', 'Avg Win/Loss', 10, 0, 2, 2),
  widget('equity', 'Equity křivka', 0, 2, 6, 6), widget('calendar', 'Kalendář', 6, 2, 6, 6),
];
const layouts = { lg: layout, xxl: layout.map(w => ({ ...w, x: w.x * 2, w: w.w * 2 })) };
const PERIODS = [['year', 'Rok', '2026-01-01'], ['month', 'Prosinec', '2026-12-01'], ['week', 'Týden', '2026-12-14']] as const;
type Period = (typeof PERIODS)[number][0];

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [NoInfer<T>, string])[]; onChange: (value: NoInfer<T>) => void }) {
  return <div role="group" aria-label={label} className="inline-flex flex-wrap gap-0.5 p-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)]">
    {options.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)} className={`h-10 px-3 rounded-md text-[13px] font-semibold ${value === id ? 'bg-[var(--bg-page)] text-[var(--text-primary)] ring-1 ring-[var(--border-subtle)]' : 'text-[var(--text-secondary)]'}`}>{text}</button>)}
  </div>;
}

function App() {
  const look = useWidgets3d(), equityLook = useEquityLook();
  const [theme, setTheme] = useState<'dark' | 'light'>(query.get('theme') === 'light' ? 'light' : 'dark');
  const [period, setPeriod] = useState<Period>((query.get('p') as Period) || 'year');
  const [unit, setUnit] = useState<PnLDisplayMode>((query.get('u') as PnLDisplayMode) || 'usd');
  useEffect(() => { document.documentElement.classList.toggle('light-theme', theme === 'light'); }, [theme]);
  const stats = useMemo(() => calculateStats(trades.filter(t => t.date >= PERIODS.find(p => p[0] === period)![2]), START), [period]);
  const user = useMemo(() => ({ id: 'demo', email: '', name: 'Ukázka', currency: 'USD' as const }), []);
  return <div className="min-h-dvh bg-[var(--bg-page)] text-[var(--text-primary)]">
    <div className="flex flex-wrap items-center gap-2 px-4 pt-4">
      <Choice label="3D widgety" value={look ? 'on' : 'off'} options={[['off', 'Dnes'], ['on', '3D widgety']]} onChange={v => setWidgets3d(v === 'on')} />
      <Choice<EquityLook> label="Equity křivka" value={equityLook} options={[['filament', '1 Světlo'], ['mirror', '2 Odraz'], ['veil', '3 Závoj'], ['groove', '4 Rytina'], ['float', '5 Hloubka'], ['dust', '6 Prach']]} onChange={setEquityLook} />
      <Choice label="Období" value={period} options={PERIODS.map(([id, text]) => [id, text] as const)} onChange={setPeriod} />
      <Choice label="Jednotky" value={unit} options={[['usd', '$'], ['percent', '%'], ['rr', 'R']]} onChange={setUnit} />
      <Choice label="Vzhled" value={theme} options={[['dark', 'Tmavý'], ['light', 'Světlý']]} onChange={setTheme} />
      <span className="text-[13px] text-[var(--text-secondary)]">Ukázková data</span>
    </div>
    <div className="p-4">
      <Dashboard stats={stats} theme={theme} preps={[]} reviews={[]} layouts={layouts} sessions={[]} ironRules={[]} onUpdateLayouts={() => {}} isEditing={false} accounts={[account]} emotions={[]} viewMode="individual" user={user} pnlDisplayMode={unit} exchangeRates={null} allTrades={trades} />
    </div>
  </div>;
}
setWidgets3d(query.get('look') !== 'off');
if (query.has('e')) setEquityLook(query.get('e') as EquityLook);
createRoot(document.getElementById('root')!).render(<App />);
