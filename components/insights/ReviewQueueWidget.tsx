/**
 * „K rozboru“ — fronta obchodů, které stojí za rozbor (velké ztráty, rizikové
 * vzorce, výhry s velkým zbytkem na stole, obchody mimo plán). Neduplikuje
 * frontu „K doplnění“ v historii. Čistě zobrazovací; klik jen otevře obchod.
 */
import React, { useMemo, useState } from 'react';
import { ClipboardList, Clock } from 'lucide-react';
import type { Trade } from '../../types';
import { buildReviewQueue, type ReviewPeriod, type ReviewReason } from '../../lib/reviewQueue';
import { getTradeEntryDate } from '../../services/tradeTime';
import { InfoHint, fmtMoney } from './EdgeWidgets';

type Theme = 'dark' | 'light' | 'oled';

// Světlý motiv mění -400 na -600 (Tailwind třídy musí být v textu): text-rose-600 text-amber-600 text-fuchsia-600 text-sky-600 text-slate-600
const REASON_STYLE: Record<ReviewReason, string> = {
  big_loss: 'text-rose-400 bg-rose-500/10 border-rose-500/25',
  risk_pattern: 'text-amber-400 bg-amber-500/10 border-amber-500/25',
  left_on_table: 'text-fuchsia-400 bg-fuchsia-500/10 border-fuchsia-500/25',
  off_plan: 'text-sky-400 bg-sky-500/10 border-sky-500/25',
  undocumented: 'text-slate-400 bg-slate-500/10 border-slate-500/25',
};

const PERIODS: Array<{ id: ReviewPeriod; label: string }> = [
  { id: 'week', label: 'Tento týden' },
  { id: '30d', label: '30 dní' },
];

const fmtR = (v: number | null) => v === null ? '–' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1).replace('.', ',')}R`;
const fmtWhen = (t: Trade) => {
  const d = getTradeEntryDate(t);
  return `${d.getDate()}. ${d.getMonth() + 1}. ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const plural = (n: number) => n === 1 ? 'obchod' : n >= 2 && n <= 4 ? 'obchody' : 'obchodů';

export const ReviewQueueWidget: React.FC<{ trades: Trade[]; theme: Theme; onOpenTrade?: (id: string | number) => void }> = ({ trades, theme, onOpenTrade }) => {
  const [period, setPeriod] = useState<ReviewPeriod>('week');
  const q = useMemo(() => buildReviewQueue(trades, { period }), [trades, period]);
  const light = theme === 'light';
  const tone = (cls: string) => light ? cls.replace(/-400/g, '-600') : cls;

  return (
    <div className="p-5 md:p-6 rounded-[32px] flex flex-col h-full min-h-0 overflow-hidden glass-panel">
      <div className="flex items-center justify-between gap-x-3 gap-y-2 mb-3 shrink-0 flex-wrap">
        <h3 className="text-[13px] font-bold flex items-center gap-2 text-[var(--text-primary)] min-w-0">
          <ClipboardList size={16} className={light ? 'text-sky-600' : 'text-sky-400'} /><span className="truncate">K rozboru</span>
          <InfoHint text="Obchody, ze kterých se nejvíc naučíš: ztráty větší než 1R, rizikové vzorce (revenge, tilt…) a ztráty, které je spustily, výhry s velkým zbytkem na stole (MFE) a obchody mimo plán. Chybějící poznámka nebo screenshot jen přidá body. Kopie na víc účtech = jeden obchod. Klik otevře obchod." />
        </h3>
        <div className="flex rounded-xl border border-[var(--border-subtle)] p-0.5 text-[10.5px] font-bold">
          {PERIODS.map(p => (
            <button key={p.id} type="button" onClick={() => setPeriod(p.id)} aria-pressed={period === p.id}
              className={`px-2 py-0.5 rounded-lg transition-colors ${period === p.id ? 'bg-[var(--text-primary)]/10 text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}>
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex-1 min-h-0 flex flex-col @container">
        {!q.items.length ? (
          <div className="flex-1 flex items-center justify-center text-center text-[12px] text-[var(--text-secondary)] px-4">
            {period === 'week' ? 'Tento týden nic k rozboru. Zkus 30 dní.' : 'Za posledních 30 dní nic k rozboru.'}
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)] mb-2 shrink-0">
              <span className="font-bold text-[var(--text-primary)] tabular-nums">{q.items.length} {plural(q.items.length)}</span>
              {q.candidates > q.items.length && <span className="tabular-nums">z {q.candidates}</span>}
              <span className="inline-flex items-center gap-1 tabular-nums"><Clock size={11} />~{q.minutes} min</span>
            </div>
            <ul className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-1.5">
              {q.items.map(item => {
                const t = item.trade;
                const main = item.reasons[0];
                const second = item.reasons[1];
                const extra = item.reasons.length - 2;
                const pnlCls = item.pnl > 0 ? (light ? 'text-emerald-600' : 'text-emerald-400') : item.pnl < 0 ? (light ? 'text-rose-600' : 'text-rose-400') : 'text-[var(--text-secondary)]';
                return (
                  <li key={String(item.id)}>
                    <button type="button" onClick={() => onOpenTrade?.(item.id)} title={item.reasons.map(r => r.detail).join(' ')}
                      className="w-full text-left flex items-center gap-2.5 rounded-2xl border border-[var(--border-subtle)] bg-white/[0.02] hover:bg-white/[0.05] px-3 py-1.5 transition-colors">
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-[12px] font-bold text-[var(--text-primary)] min-w-0">
                          <span className="tabular-nums whitespace-nowrap">{fmtWhen(t)}</span>
                          <span className="truncate">{t.instrument || t.symbol || '–'}</span>
                          <span className={`text-[10px] font-black uppercase ${t.direction === 'Long' ? (light ? 'text-emerald-600' : 'text-emerald-400') : (light ? 'text-rose-600' : 'text-rose-400')}`}>{t.direction === 'Long' ? 'L' : 'S'}</span>
                        </span>
                        <span className="flex items-center gap-1 mt-0.5 min-w-0">
                          <span className={`truncate rounded-md border px-1.5 py-px text-[10px] font-bold ${tone(REASON_STYLE[main.reason])}`}>{main.label}</span>
                          {second && <span className={`@max-sm:hidden truncate rounded-md border px-1.5 py-px text-[10px] font-bold ${tone(REASON_STYLE[second.reason])}`}>{second.label}</span>}
                          {extra > 0 && <span className="@max-sm:hidden text-[10px] font-bold text-[var(--text-secondary)] whitespace-nowrap" title={item.reasons.slice(2).map(r => r.label).join(', ')}>+{extra}</span>}
                          {item.reasons.length > 1 && <span className="@sm:hidden text-[10px] font-bold text-[var(--text-secondary)] whitespace-nowrap" title={item.reasons.slice(1).map(r => r.label).join(', ')}>+{item.reasons.length - 1}</span>}
                        </span>
                      </span>
                      <span className="shrink-0 text-right tabular-nums">
                        <span className={`block text-[12.5px] font-black ${pnlCls}`}>{fmtMoney(item.pnl)}</span>
                        <span className="block text-[10.5px] text-[var(--text-secondary)]">{fmtR(item.r)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </div>
  );
};

export default ReviewQueueWidget;
