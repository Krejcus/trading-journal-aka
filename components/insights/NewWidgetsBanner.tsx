import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Sparkles, X, Plus, Check } from 'lucide-react';
import { plural } from '../../lib/czPlural';
import { groupWidgetsByCategory, initialWidgetSelection, orderedSelection, toggleWidgetSelection } from '../../lib/widgetPicker';

/** Nové analytické widgety (noční vydání). Banner je nabídne jednou; nic se nepřidá samo. */
export const EDGE_WIDGET_IDS = ['trader_score', 'data_rules', 'mistake_cost', 'setup_scorecard', 'auto_insights', 'stop_rules', 'breakdown_explorer', 'time_heatmap', 'year_heatmap', 'underwater', 'result_distribution', 'excursion_analysis', 'period_compare', 'weekly_review', 'review_queue', 'hold_time', 'position_calc', 'monthly_goals', 'today_briefing', 'account_compare'] as const;
const dismissKey = (scope: string) => `alphatrade:edge-widgets-banner:v1:${scope}`;

export function edgeBannerDismissed(scope: string): boolean {
  try { return localStorage.getItem(dismissKey(scope)) === '1'; } catch { return false; }
}

/** Popis chybějícího widgetu pro výběr (z MASTER_WIDGET_LIST v Dashboardu). */
export interface BannerWidgetOption { id: string; label: string; category: string; description?: string; icon?: React.ReactNode }

/** Panel výběru: desktop = modal uprostřed, mobil = bottom sheet přes celou šířku. */
const WidgetPickerDialog: React.FC<{ options: BannerWidgetOption[]; onClose: () => void; onConfirm: (ids: string[]) => void }> = ({ options, onClose, onConfirm }) => {
  const ids = useMemo(() => options.map(o => o.id), [options]);
  const [selected, setSelected] = useState<string[]>(() => initialWidgetSelection(ids));
  const groups = useMemo(() => groupWidgetsByCategory(options), [options]);
  const panelRef = useRef<HTMLDivElement>(null);
  const count = orderedSelection(ids, selected).length;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
      if (e.key !== 'Tab' || !panelRef.current) return;
      // Fokus zůstává v panelu (aria-modal).
      const f = panelRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])');
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-end md:items-center justify-center bg-slate-950/50 backdrop-blur-[2px]" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="widget-picker-title" tabIndex={-1} data-testid="widget-picker"
        className="glass-panel bg-[var(--bg-card)] w-full md:max-w-[640px] max-h-[85vh] md:max-h-[80vh] flex flex-col rounded-t-[24px] md:rounded-[24px] outline-none text-[var(--text-primary)]">
        <div className="flex items-start gap-3 px-5 pt-4 pb-3 border-b border-[var(--border-subtle)]">
          <div className="flex-1 min-w-0">
            <h2 id="widget-picker-title" className="text-[15px] font-bold">Vybrat nové widgety</h2>
            <p className="text-[12px] text-[var(--text-secondary)]">Předvybrané jsou doporučené. Přidají se dolů na dashboard, později je můžeš přesunout nebo odebrat.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Zavřít" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-slate-500/10"><X size={16} /></button>
        </div>
        <div className="flex items-center gap-2 px-5 py-2 text-[12px]">
          <button type="button" onClick={() => setSelected(ids)} className="font-semibold text-violet-700 dark:text-violet-300 hover:underline">Vybrat vše</button>
          <span className="text-[var(--text-secondary)]">·</span>
          <button type="button" onClick={() => setSelected([])} className="font-semibold text-violet-700 dark:text-violet-300 hover:underline">Zrušit výběr</button>
          <span className="ml-auto text-[var(--text-secondary)]">Vybráno {count} z {ids.length}</span>
        </div>
        <div className="flex-1 overflow-y-auto px-3 pb-2">
          {groups.map(g => (
            <fieldset key={g.category} className="mb-2">
              <legend className="px-2 pt-2 pb-1 text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">{g.category}</legend>
              {g.items.map(o => {
                const on = selected.includes(o.id);
                return (
                  <label key={o.id} className={`relative flex items-start gap-3 rounded-xl px-2 py-2 cursor-pointer transition-colors ${on ? 'bg-violet-500/10' : 'hover:bg-slate-500/10'}`}>
                    <input type="checkbox" checked={on} onChange={() => setSelected(s => toggleWidgetSelection(s, o.id))} className="sr-only peer" data-widget-id={o.id} />
                    <span aria-hidden className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-violet-500 ${on ? 'bg-violet-600 border-violet-600 text-white' : 'border-slate-400/50'}`}>{on && <Check size={13} strokeWidth={3} />}</span>
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-violet-500/15 text-violet-700 dark:text-violet-300 [&_svg]:h-4 [&_svg]:w-4">{o.icon}</span>
                    <span className="min-w-0">
                      <span className="block text-[13px] font-semibold">{o.label}</span>
                      {o.description && <span className="block text-[11.5px] leading-snug text-[var(--text-secondary)]">{o.description}</span>}
                    </span>
                  </label>
                );
              })}
            </fieldset>
          ))}
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--border-subtle)] pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button type="button" onClick={onClose} className="rounded-xl border border-[var(--border-subtle)] hover:bg-slate-500/10 text-[12px] font-semibold px-3 py-2">Zrušit</button>
          <button type="button" disabled={!count} onClick={() => onConfirm(orderedSelection(ids, selected))}
            className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-[12px] font-bold px-3.5 py-2 shadow-lg shadow-violet-500/20">
            <Plus size={14} /> Přidat {count} {plural(count, 'widget', 'widgety', 'widgetů')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

/** Banner se pamatuje zvlášť pro každý svět dashboardu (live / backtest / mód účtů). */
export const NewWidgetsBanner: React.FC<{ scope: string; missing: string[]; onAddAll: () => void; onBrowse?: () => void; options?: BannerWidgetOption[]; onAddSelected?: (ids: string[]) => void }> = ({ scope, missing, onAddAll, onBrowse, options, onAddSelected }) => {
  const [dismissedScope, setDismissedScope] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  if (dismissedScope === scope || edgeBannerDismissed(scope) || !missing.length) return null;
  const dismiss = () => { try { localStorage.setItem(dismissKey(scope), '1'); } catch { /* soukromý režim */ } setDismissedScope(scope); };
  const canPick = !!(options?.length && onAddSelected);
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
        {canPick ? (
          <>
            <button type="button" onClick={() => setPicking(true)} aria-haspopup="dialog" className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 active:scale-[0.97] text-white text-[12px] font-bold px-3.5 py-2 shadow-lg shadow-violet-500/20 transition-all">
              <Plus size={14} /> Vybrat widgety
            </button>
            <button type="button" onClick={() => { onAddAll(); dismiss(); }} className="text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 px-1.5 py-2">Přidat všechny</button>
          </>
        ) : (
          <button type="button" onClick={() => { onAddAll(); dismiss(); }} className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 active:scale-[0.97] text-white text-[12px] font-bold px-3.5 py-2 shadow-lg shadow-violet-500/20 transition-all">
            <Plus size={14} /> Přidat na dashboard
          </button>
        )}
        {onBrowse && <button type="button" onClick={onBrowse} className="rounded-xl border border-[var(--border-subtle)] hover:border-slate-400/40 hover:bg-slate-500/10 text-[12px] font-semibold text-[var(--text-primary)] px-3 py-2 transition-colors">Vybrat</button>}
        <button type="button" onClick={dismiss} aria-label="Skrýt" className="grid h-8 w-8 place-items-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-slate-500/10 transition-colors"><X size={15} /></button>
      </div>
      {picking && canPick && (
        <WidgetPickerDialog options={options!} onClose={() => setPicking(false)}
          onConfirm={ids => { setPicking(false); onAddSelected!(ids); dismiss(); }} />
      )}
    </div>
  );
};
