import React, { useMemo } from 'react';
import type { Trade } from '../../types';
import { findSimilarTrades, similarMatchLabel, SIMILAR_CRITERION_LABEL, SIMILAR_MIN_SAMPLE } from '../../lib/similarTrades';
import { getTradeEntryDate } from '../../services/tradeTime';
import { fmtMoney } from './EdgeWidgets';

const pad = (n: number) => String(n).padStart(2, '0');
const fmtWhen = (t: Trade, withYear: boolean) => {
  const d = getTradeEntryDate(t);
  return `${d.getDate()}. ${d.getMonth() + 1}.${withYear ? ` ${d.getFullYear()}` : ''} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fmtR = (r: number, unit = 'R') => {
  const v = Math.abs(r) < 0.05 ? 0 : r;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}${unit}`;
};

/**
 * Detail obchodu: obchody za podobných podmínek (setup, směr, denní doba ±60 min,
 * instrument) a jak dopadly. Jen čtení z deníku; řádky jsou informativní.
 */
const SimilarTrades: React.FC<{ trade: Trade; allTrades: readonly Trade[]; isDark?: boolean; labelCls: string }> = ({ trade, allTrades, isDark = true, labelCls }) => {
  const data = useMemo(() => (allTrades.length ? findSimilarTrades(trade, allTrades) : null), [trade, allTrades]);
  if (!data || !data.criteria.length) return null;
  const { metrics, top, matches, lowSample, criteria } = data;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const strong = isDark ? 'text-slate-100' : 'text-slate-900';
  // Světlý motiv: -700/-600 kvůli kontrastu WCAG AA na bílé (-500 nestačí).
  const tone = (n: number, eps = 0.5) => (n >= eps ? (isDark ? 'text-emerald-400' : 'text-emerald-700') : n <= -eps ? (isDark ? 'text-rose-400' : 'text-rose-600') : muted);
  const criteriaText = criteria.map(c => SIMILAR_CRITERION_LABEL[c]).join(', ');
  return (
    <div className="@container">
      <p className={`${labelCls} mb-2`} title={`Porovnává: ${criteriaText}. Kopie na víc účtech se počítají jednou, nevzaté obchody se vynechávají.`}>Podobné obchody</p>
      <div className={`td-card rounded-lg border overflow-hidden ${isDark ? '' : 'bg-white'}`}>
        <div className={`px-3 py-2 text-[11.5px] leading-snug ${muted}`}>
          {matches.length === 0 ? (
            <span>Za podobných podmínek zatím žádný jiný obchod.</span>
          ) : (
            <>
              <span>Za podobných podmínek: </span>
              <b className={strong}>{metrics.trades} {metrics.trades === 1 ? 'obchod' : metrics.trades < 5 ? 'obchody' : 'obchodů'}</b>
              {metrics.winRate !== null && <>, <span className="whitespace-nowrap">WR <b className={strong}>{Math.round(metrics.winRate)}&nbsp;%</b></span></>}
              {metrics.avgR !== null && <>, <span className="whitespace-nowrap">Ø R <b className={`tabular-nums ${tone(metrics.avgR, 0.05)}`}>{fmtR(metrics.avgR, '')}</b></span></>}
              , <span className="whitespace-nowrap">P&amp;L <b className={`tabular-nums ${tone(metrics.net)}`}>{fmtMoney(metrics.net)}</b></span>
            </>
          )}
          {lowSample && matches.length > 0 && (
            <span className={`block mt-0.5 text-[10.5px] font-semibold ${isDark ? 'text-amber-400' : 'text-amber-700'}`}>Málo podobných obchodů (méně než {SIMILAR_MIN_SAMPLE}) — ber jen orientačně.</span>
          )}
        </div>
        {top.map(m => (
          <div key={String(m.trade.id)} className={`px-3 py-1.5 flex items-center gap-2 border-t text-[11px] ${isDark ? 'border-white/[0.06]' : 'border-slate-100'}`}>
            <span className={`tabular-nums shrink-0 ${muted}`} title={fmtWhen(m.trade, true)}>{fmtWhen(m.trade, false)}</span>
            <span className={`truncate min-w-0 hidden @sm:inline ${muted}`}>{m.trade.direction} · {m.trade.signal || '—'}</span>
            <span className="ml-auto flex items-center gap-2 min-w-0">
              <span title={`Shoda ${Math.round(m.score * 100)} %: ${m.matched.map(c => SIMILAR_CRITERION_LABEL[c]).join(', ')}`}
                className={`h-[20px] leading-[18px] px-1.5 rounded block min-w-0 truncate text-[10px] font-semibold border ${m.matched.length === criteria.length ? (isDark ? 'bg-sky-500/10 border-sky-500/25 text-sky-400' : 'bg-sky-50 border-sky-200 text-sky-800') : (isDark ? 'bg-white/[0.03] border-white/10 text-slate-400' : 'bg-slate-50 border-slate-200 text-slate-600')}`}>
                {similarMatchLabel(m, criteria)}
              </span>
              {m.r !== null && <span className={`min-w-[42px] shrink-0 whitespace-nowrap text-right font-mono font-bold tabular-nums ${tone(m.r, 0.05)}`}>{fmtR(m.r)}</span>}
              <span className={`min-w-[52px] shrink-0 whitespace-nowrap text-right font-mono font-bold tabular-nums ${tone(m.trade.pnl || 0)}`}>{fmtMoney(m.trade.pnl || 0)}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

export default SimilarTrades;
