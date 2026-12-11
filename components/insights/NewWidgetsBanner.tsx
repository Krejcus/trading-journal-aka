import React, { useState } from 'react';
import { Sparkles, X, Plus } from 'lucide-react';
import { plural } from '../../lib/czPlural';

/** Nové analytické widgety (noční vydání). Banner je nabídne jednou; nic se nepřidá samo. */
export const EDGE_WIDGET_IDS = ['trader_score', 'data_rules', 'mistake_cost', 'setup_scorecard', 'auto_insights', 'stop_rules', 'breakdown_explorer', 'time_heatmap', 'year_heatmap', 'underwater', 'result_distribution', 'excursion_analysis', 'period_compare', 'weekly_review', 'review_queue', 'hold_time', 'position_calc', 'monthly_goals', 'today_briefing', 'account_compare'] as const;
const dismissKey = (scope: string) => `alphatrade:edge-widgets-banner:v1:${scope}`;

export function edgeBannerDismissed(scope: string): boolean {
  try { return localStorage.getItem(dismissKey(scope)) === '1'; } catch { return false; }
}

/** Banner se pamatuje zvlášť pro každý svět dashboardu (live / backtest / mód účtů). */
export const NewWidgetsBanner: React.FC<{ scope: string; missing: string[]; onAddAll: () => void; onBrowse?: () => void }> = ({ scope, missing, onAddAll, onBrowse }) => {
  const [dismissedScope, setDismissedScope] = useState<string | null>(null);
  if (dismissedScope === scope || edgeBannerDismissed(scope) || !missing.length) return null;
  const dismiss = () => { try { localStorage.setItem(dismissKey(scope), '1'); } catch { /* soukromý režim */ } setDismissedScope(scope); };
  return (
    <div className="mx-2 md:mx-0 relative overflow-hidden rounded-[28px] border border-violet-500/25 bg-gradient-to-r from-violet-600/15 via-indigo-600/10 to-sky-500/10 px-5 py-4 flex flex-col md:flex-row md:items-center gap-3">
      <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-violet-500/20 blur-3xl pointer-events-none" />
      <div className="flex items-start gap-3 flex-1 min-w-0">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-violet-500/20 text-violet-700 dark:text-violet-300"><Sparkles size={18} /></span>
        <div className="min-w-0">
          <div className="text-[13.5px] font-bold text-[var(--text-primary)]">Nové: {missing.length} {plural(missing.length, 'widget', 'widgety', 'widgetů')} pro analýzu a disciplínu</div>
          <div className="text-[12px] text-[var(--text-secondary)] leading-snug" title="R = výsledek jako násobek rizika · MFE/MAE = jak daleko šla cena během obchodu do zisku / proti tobě">Skóre tradera, pravidla z tvých dat, automatické postřehy (revenge, tilt, overtrading), kdy přestat obchodovat, rozpad výkonu, heatmapy, podvodní křivka, rozložení výsledků v R, výstupy a stop (MFE/MAE), srovnání období, týdenní review, cena chyb, fronta obchodů k rozboru, playbook setupů, délka obchodu, cíle měsíce, dnešní briefing, srovnání účtů a kalkulačka pozice.</div>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0 relative">
        <button onClick={() => { onAddAll(); dismiss(); }} className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 active:scale-[0.97] text-white text-[12px] font-bold px-3.5 py-2 shadow-lg shadow-violet-500/20 transition-all">
          <Plus size={14} /> Přidat na dashboard
        </button>
        {onBrowse && <button onClick={onBrowse} className="rounded-xl border border-[var(--border-subtle)] hover:border-slate-400/40 hover:bg-slate-500/10 text-[12px] font-semibold text-[var(--text-primary)] px-3 py-2 transition-colors">Vybrat</button>}
        <button onClick={dismiss} aria-label="Skrýt" className="grid h-8 w-8 place-items-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-slate-500/10 transition-colors"><X size={15} /></button>
      </div>
    </div>
  );
};
