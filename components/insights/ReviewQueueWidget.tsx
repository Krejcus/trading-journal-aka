/**
 * „K rozboru“ — fronta obchodů, které stojí za rozbor (velké ztráty, rizikové
 * vzorce, výhry s velkým zbytkem na stole, obchody mimo plán). Neduplikuje
 * frontu „K doplnění“ v historii. Čistě zobrazovací; klik jen otevře obchod.
 */
import React, { useMemo } from 'react';
import { ClipboardList, Clock } from 'lucide-react';
import type { Trade } from '../../types';
import { buildReviewQueue, type ReviewPeriod, type ReviewReason } from '../../lib/reviewQueue';
import { getTradeEntryDate } from '../../services/tradeTime';
import { Shell, fmtMoney } from './EdgeWidgets';
import { usePersistentChoice } from './usePersistentChoice';

type Theme = 'dark' | 'light' | 'oled';

// Světlý motiv: -700 kvůli kontrastu na tónovaném pozadí (WCAG AA), tmavý motiv přes dark:.
const REASON_STYLE: Record<ReviewReason, string> = {
  big_loss: 'text-rose-700 dark:text-rose-400 bg-rose-500/10 border-rose-500/30 dark:border-rose-500/25',
  risk_pattern: 'text-amber-700 dark:text-amber-400 bg-amber-500/10 border-amber-500/30 dark:border-amber-500/25',
  left_on_table: 'text-fuchsia-700 dark:text-fuchsia-400 bg-fuchsia-500/10 border-fuchsia-500/30 dark:border-fuchsia-500/25',
  off_plan: 'text-sky-700 dark:text-sky-400 bg-sky-500/10 border-sky-500/30 dark:border-sky-500/25',
  undocumented: 'text-slate-600 dark:text-slate-400 bg-slate-500/10 border-slate-500/30 dark:border-slate-500/25',
};
const POS = 'text-emerald-700 dark:text-emerald-400';
const NEG = 'text-rose-600 dark:text-rose-400';

const PERIODS: Array<{ id: ReviewPeriod; label: string; hint: string }> = [
  { id: 'week', label: 'Tento týden', hint: 'Obchody od pondělí tohoto týdne' },
  { id: '30d', label: '30 dní', hint: 'Obchody za posledních 30 dní' },
];

const PERIOD_IDS = PERIODS.map(p => p.id);
const fmtR = (v: number | null) => v === null ? '–' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1).replace('.', ',')}R`;
const fmtWhen = (t: Trade) => {
  const d = getTradeEntryDate(t);
  return `${d.getDate()}. ${d.getMonth() + 1}. ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const plural = (n: number) => n === 1 ? 'obchod' : n >= 2 && n <= 4 ? 'obchody' : 'obchodů';

const ReviewQueueWidgetView: React.FC<{ trades: Trade[]; theme: Theme; onOpenTrade?: (id: string | number) => void }> = ({ trades, onOpenTrade }) => {
  const [period, setPeriod] = usePersistentChoice<ReviewPeriod>('review-queue', PERIOD_IDS, 'week');
  const q = useMemo(() => buildReviewQueue(trades, { period }), [trades, period]);

  return (
    <Shell title="K rozboru" icon={<ClipboardList size={16} className="text-sky-600 dark:text-sky-400" />}
      info="Obchody, ze kterých se nejvíc naučíš: ztráty větší než 1R (R = riziko do stopky), rizikové vzorce (revenge, tilt…) a ztráty, které je spustily, výhry s velkým zbytkem na stole (MFE = nejlepší nerealizovaný zisk během obchodu) a obchody mimo plán. Chybějící poznámka nebo screenshot jen přidá body. Kopie na víc účtech = jeden obchod. Klik otevře obchod."
      right={
        <div className="flex rounded-xl border border-[var(--border-subtle)] p-0.5 text-[11px] font-semibold">
          {PERIODS.map(p => (
            <button key={p.id} type="button" onClick={() => setPeriod(p.id)} aria-pressed={period === p.id} title={p.hint}
              className={`px-2 py-0.5 rounded-lg whitespace-nowrap transition-colors ${period === p.id ? 'bg-slate-500/20 text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-slate-500/10'}`}>
              {p.label}
            </button>
          ))}
        </div>
      }>
        {!q.items.length ? (
          <div className="flex-1 flex items-center justify-center text-center text-[12px] text-[var(--text-secondary)] px-4">
            {period === 'week' ? 'Tento týden nic k rozboru. Zkus 30 dní.' : 'Za posledních 30 dní nic k rozboru.'}
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)] mb-2 shrink-0">
              <span className="font-bold text-[var(--text-primary)] tabular-nums">{q.items.length} {plural(q.items.length)}</span>
              {q.candidates > q.items.length && <span className="tabular-nums" title="Zobrazené jsou ty s nejvyšší prioritou">z {q.candidates}</span>}
              <span className="inline-flex items-center gap-1 tabular-nums" title="Odhad času na rozbor"><Clock size={11} />~{q.minutes} min</span>
            </div>
            <ul className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-1.5">
              {q.items.map(item => {
                const t = item.trade;
                const main = item.reasons[0];
                const second = item.reasons[1];
                const extra = item.reasons.length - 2;
                const pnlCls = item.pnl > 0 ? POS : item.pnl < 0 ? NEG : 'text-[var(--text-secondary)]';
                return (
                  <li key={String(item.id)}>
                    <button type="button" onClick={() => onOpenTrade?.(item.id)} title={item.reasons.map(r => r.detail).join(' ')}
                      className="group w-full text-left flex items-center gap-2.5 rounded-2xl border border-[var(--border-subtle)] bg-white/[0.02] hover:bg-slate-500/[0.06] hover:border-slate-400/40 px-3 py-1.5 transition-colors">
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-[12px] font-bold text-[var(--text-primary)] min-w-0">
                          <span className="tabular-nums whitespace-nowrap">{fmtWhen(t)}</span>
                          <span className="truncate">{t.instrument || t.symbol || '–'}</span>
                          <span className={`text-[10px] font-black uppercase ${t.direction === 'Long' ? POS : NEG}`} title={t.direction === 'Long' ? 'Long' : 'Short'}>{t.direction === 'Long' ? 'L' : 'S'}</span>
                        </span>
                        <span className="flex items-center gap-1 mt-0.5 min-w-0">
                          <span className={`truncate rounded-md border px-1.5 py-px text-[10px] font-bold ${REASON_STYLE[main.reason]}`}>{main.label}</span>
                          {second && <span className={`@max-sm:hidden truncate rounded-md border px-1.5 py-px text-[10px] font-bold ${REASON_STYLE[second.reason]}`}>{second.label}</span>}
                          {extra > 0 && <span className="@max-sm:hidden text-[10px] font-bold text-[var(--text-secondary)] whitespace-nowrap" title={item.reasons.slice(2).map(r => r.label).join(', ')}>+{extra}</span>}
                          {item.reasons.length > 1 && <span className="@sm:hidden text-[10px] font-bold text-[var(--text-secondary)] whitespace-nowrap" title={item.reasons.slice(1).map(r => r.label).join(', ')}>+{item.reasons.length - 1}</span>}
                        </span>
                      </span>
                      <span className="shrink-0 text-right tabular-nums">
                        <span className={`block text-[12.5px] font-black ${pnlCls}`}>{fmtMoney(item.pnl)}</span>
                        <span className="block text-[10.5px] text-[var(--text-secondary)]" title="Výsledek v R (násobcích rizika do stopky)">{fmtR(item.r)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
    </Shell>
  );
};

// React.memo: widget se znovu nevykreslí, když se Dashboard překreslí se stejnými props (stejné `stats.trades`).
export const ReviewQueueWidget = React.memo(ReviewQueueWidgetView);

export default ReviewQueueWidget;
