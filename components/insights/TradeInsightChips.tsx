import React, { useMemo } from 'react';
import type { Trade } from '../../types';
import { detectInsights, entryMs, stopRuleAnalysis } from '../../lib/edgeInsights';
import { fmtMoney } from './EdgeWidgets';
import { nTrades } from '../../lib/czPlural';

/**
 * Detail obchodu: automatické postřehy, kterých se obchod týká (revenge, tilt…),
 * a kolikátý byl v dni na svém účtu. Postřehy se počítají nad celou historií (stejně jako
 * v Historii — outsized_loss a overtrading závisí na okně) a filtrují se podle id obchodu.
 * `allTrades` je stabilní pole, takže výpočet jde přes sdílenou cache edgeInsights. Jen čtení.
 */
const TradeInsightChips: React.FC<{ trade: Trade; allTrades: readonly Trade[]; isDark?: boolean; labelCls: string }> = ({ trade, allTrades, isDark = true, labelCls }) => {
  const data = useMemo(() => {
    if (!allTrades.length || trade.executionStatus === 'Missed') return null;
    const at = entryMs(trade);
    if (!Number.isFinite(at)) return null;
    if (!allTrades.some(t => t.id === trade.id)) return null;
    const insights = detectInsights(allTrades).filter(i => i.tradeIds.some(id => String(id) === String(trade.id)));
    const sameDay = allTrades.filter(t => t.accountId === trade.accountId && t.date === trade.date && t.executionStatus !== 'Missed').sort((a, b) => entryMs(a) - entryMs(b));
    const index = sameDay.findIndex(t => t.id === trade.id);
    const analysis = stopRuleAnalysis(allTrades);
    const numberRow = analysis.byTradeNumber.find(r => r.key === String(Math.min(4, index + 1)));
    return { insights, index, count: sameDay.length, numberRow };
  }, [trade, allTrades]);
  if (!data || (data.index < 0 && !data.insights.length)) return null;
  const chip = 'h-[26px] px-2 rounded inline-flex items-center text-[11px] font-semibold border cursor-default transition-colors';
  return (
    <div>
      <p className={`${labelCls} mb-2`}>Postřehy</p>
      <div className="flex flex-wrap gap-1.5">
        {data.index >= 0 && (
          <span className={`${chip} ${isDark ? 'bg-white/[0.03] border-white/10 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-600'}`}
            title={data.numberRow ? `${data.numberRow.label}: průměrně ${fmtMoney(data.numberRow.metrics.avg)} na obchod (${nTrades(data.numberRow.metrics.trades)}, kopie na víc účtech jednou)` : undefined}>
            {data.index + 1}. obchod dne z {data.count}
          </span>
        )}
        {data.insights.map(i => (
          <span key={i.id} title={i.detail} className={`${chip} ${i.severity === 'high' ? (isDark ? 'bg-rose-500/10 border-rose-500/25 text-rose-400' : 'bg-rose-50 border-rose-200 text-rose-700') : i.severity === 'medium' ? (isDark ? 'bg-amber-500/10 border-amber-500/25 text-amber-400' : 'bg-amber-50 border-amber-200 text-amber-800') : (isDark ? 'bg-sky-500/10 border-sky-500/25 text-sky-400' : 'bg-sky-50 border-sky-200 text-sky-800')}`}>{i.title}</span>
        ))}
        {!data.insights.length && <span className={`${chip} ${isDark ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' : 'bg-emerald-50 border-emerald-200 text-emerald-800'}`} title="Obchod nespadá do žádného automatického postřehu (revenge, tilt, overtrading…)">Bez rizikového vzorce</span>}
      </div>
    </div>
  );
};

export default TradeInsightChips;
