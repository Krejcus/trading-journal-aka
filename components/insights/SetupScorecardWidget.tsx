/**
 * „Playbook: které setupy držet“ — rozhodovací tabulka po setupech
 * (inspirace: Edgewonk / TradeZella playbook). Na rozdíl od „Rozpadu výkonu“
 * dává ke každému setupu konzervativní verdikt. Čistě zobrazovací; klik na
 * řádek jen volá volitelný `onFilter`.
 */
import React, { useMemo } from 'react';
import { BookOpenCheck } from 'lucide-react';
import type { Trade } from '../../types';
import {
  SAMPLE_LABEL, SCORECARD_RULES, SCORECARD_SAMPLE_OK, SCORECARD_SAMPLE_SOLID, SCORECARD_TREND_MIN_EARLIER, SCORECARD_TREND_WINDOW, VERDICT_LABEL,
  setupScorecard, type SampleLevel, type SetupScoreRow, type SetupVerdict,
} from '../../lib/setupScorecard';
import { InfoHint, fmtMoney } from './EdgeWidgets';
import { nTrades } from '../../lib/czPlural';

type Theme = 'dark' | 'light' | 'oled';

const fmtR = (v: number | null) => (v === null ? '–' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2).replace('.', ',')}R`);
const fmtPct = (v: number | null) => (v === null ? '–' : `${Math.round(v)} %`);

const VERDICT_CLASS: Record<SetupVerdict, { dark: string; light: string }> = {
  scale: { dark: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30', light: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  keep: { dark: 'bg-sky-500/15 text-sky-300 border-sky-500/30', light: 'bg-sky-50 text-sky-700 border-sky-200' },
  watch: { dark: 'bg-amber-500/15 text-amber-300 border-amber-500/30', light: 'bg-amber-50 text-amber-700 border-amber-200' },
  drop: { dark: 'bg-rose-500/15 text-rose-300 border-rose-500/30', light: 'bg-rose-50 text-rose-700 border-rose-200' },
};

/** Tři čárky jako signál síly: málo = 1, ok = 2, dost = 3. */
const SampleBars: React.FC<{ level: SampleLevel }> = ({ level }) => {
  const filled = level === 'solid' ? 3 : level === 'ok' ? 2 : 1;
  const color = level === 'solid' ? 'bg-emerald-500' : level === 'ok' ? 'bg-sky-500' : 'bg-amber-500';
  return (
    <span className="inline-flex items-end gap-[2px] h-2.5" aria-hidden>
      {[0, 1, 2].map(i => (
        <span key={i} className={`w-[3px] rounded-sm ${i === 0 ? 'h-1' : i === 1 ? 'h-[7px]' : 'h-2.5'} ${i < filled ? color : 'bg-slate-500/25'}`} />
      ))}
    </span>
  );
};

const trendTitle = (r: SetupScoreRow) => {
  const t = r.trend;
  if (!t) return `Trend: potřeba aspoň ${SCORECARD_TREND_WINDOW + SCORECARD_TREND_MIN_EARLIER} obchodů (posledních ${SCORECARD_TREND_WINDOW} vs. aspoň ${SCORECARD_TREND_MIN_EARLIER} dřívějších).`;
  const f = (v: number) => (t.unit === 'R' ? fmtR(v) : `${fmtMoney(v)}/obchod`);
  const word = t.direction === 'up' ? 'zlepšení' : t.direction === 'down' ? 'zhoršení' : 'beze změny';
  return `Posledních ${t.recentTrades} obchodů ${f(t.recent)} vs. dřívějších ${t.earlierTrades} ${f(t.earlier)} — ${word}.`;
};

const SetupScorecardWidgetView: React.FC<{
  trades: Trade[]; theme: Theme; onFilter?: (setup: string) => void;
}> = ({ trades, theme, onFilter }) => {
  const rows = useMemo(() => setupScorecard(trades), [trades]);
  const light = theme === 'light';
  const pos = light ? 'text-emerald-600' : 'text-emerald-400';
  const neg = light ? 'text-rose-600' : 'text-rose-400';
  const tone = (v: number | null) => (v === null || v === 0 ? 'text-[var(--text-secondary)]' : v < 0 ? neg : pos);
  const counts = rows.reduce((acc, r) => { acc[r.verdict] += 1; return acc; }, { scale: 0, keep: 0, watch: 0, drop: 0 } as Record<SetupVerdict, number>);
  const cols = 'grid-cols-[minmax(0,1.4fr)_2.6rem_3rem_3.6rem_4.6rem_4.8rem_1.4rem_6.6rem] @max-lg:grid-cols-[minmax(0,1.4fr)_2.6rem_3rem_4.6rem_1.4rem_6.6rem] @max-sm:grid-cols-[minmax(0,1fr)_3.3rem_5.9rem] @max-sm:gap-1.5';

  return (
    <div className="p-5 md:p-6 rounded-[32px] flex flex-col h-full min-h-0 overflow-hidden glass-panel edge-shell">
      <div className="flex items-center justify-between gap-x-3 gap-y-2 mb-4 shrink-0 flex-wrap">
        <h3 className="text-[13px] font-bold flex items-center gap-2 text-[var(--text-primary)] min-w-0">
          <BookOpenCheck size={16} aria-hidden className={`shrink-0 ${light ? 'text-indigo-600' : 'text-indigo-400'}`} /><span className="truncate">Playbook: které setupy držet</span>
          <InfoHint text={`Setup = signál obchodu. Expectancy = průměrný výsledek na obchod v $. Nevzaté obchody se nepočítají, kopie na více účtech se slučují. ${SCORECARD_RULES} Verdikt je jen vodítko k review, nic se nemění samo.`} />
        </h3>
        {rows.length > 0 && (
          <div className="flex items-center gap-1.5 text-[10.5px] font-semibold tabular-nums text-[var(--text-secondary)]">
            {(['scale', 'keep', 'watch', 'drop'] as const).filter(v => counts[v]).map(v => (
              <span key={v} className={`rounded-full border px-1.5 py-px ${VERDICT_CLASS[v][light ? 'light' : 'dark']}`}>{counts[v]}× {VERDICT_LABEL[v]}</span>
            ))}
          </div>
        )}
      </div>
      <div className="flex-1 min-h-0 flex flex-col @container">
        {!rows.length ? (
          <div className="flex-1 min-h-0 flex items-center justify-center text-center px-4">
            <p className="text-[12px] text-[var(--text-secondary)] max-w-xs leading-snug">Zapisuj u obchodů setup (signál) a uvidíš, které setupy držet a které vyřadit.</p>
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-0.5">
            <div className={`grid ${cols} gap-2 px-1.5 pb-1 text-[10px] font-bold uppercase tracking-wide text-[var(--text-secondary)]`}>
              <span className="truncate">Setup · vzorek</span>
              <span className="text-right @max-sm:hidden">Obch.</span>
              <span className="text-right @max-sm:hidden">WR</span>
              <span className="text-right @max-lg:hidden">Ø R</span>
              <span className="text-right" title="Průměrný výsledek na obchod v $">Exp./obch.</span>
              <span className="text-right @max-lg:hidden">P&amp;L</span>
              <span className="text-center @max-sm:hidden" title="Posledních 20 obchodů setupu vs. dřívější">Tr.</span>
              <span className="text-right">Verdikt</span>
            </div>
            {rows.map(r => (
              <button
                key={r.setup}
                type="button"
                onClick={onFilter ? () => onFilter(r.setup) : undefined}
                disabled={!onFilter}
                className={`w-full grid ${cols} items-center gap-2 rounded-xl px-1.5 py-1.5 text-left text-[11.5px] transition-colors ${onFilter ? 'cursor-pointer hover:bg-slate-500/10' : 'cursor-default'}`}
              >
                <span className="min-w-0 flex items-center gap-1.5" title={`Vzorek: ${SAMPLE_LABEL[r.sample]} (${nTrades(r.trades)}; pod ${SCORECARD_SAMPLE_OK} málo, od ${SCORECARD_SAMPLE_SOLID} dost)`}>
                  <SampleBars level={r.sample} />
                  <span className="truncate font-semibold text-[var(--text-primary)]">{r.setup}</span>
                  <span className="hidden @max-sm:inline shrink-0 text-[10px] text-[var(--text-secondary)] tabular-nums">· {r.trades}</span>
                </span>
                <span className="tabular-nums text-right text-[var(--text-secondary)] @max-sm:hidden">{r.trades}</span>
                <span className="tabular-nums text-right text-[var(--text-secondary)] @max-sm:hidden">{fmtPct(r.winRate)}</span>
                <span className={`tabular-nums text-right @max-lg:hidden ${tone(r.avgR)}`}>{fmtR(r.avgR)}</span>
                <span className={`tabular-nums text-right font-bold ${tone(r.expectancy)}`}>{fmtMoney(r.expectancy)}</span>
                <span className={`tabular-nums text-right @max-lg:hidden ${tone(r.net)}`}>{fmtMoney(r.net)}</span>
                <span className={`text-center text-[11px] font-bold @max-sm:hidden ${r.trend?.direction === 'up' ? pos : r.trend?.direction === 'down' ? neg : 'text-[var(--text-secondary)] opacity-60'}`} title={trendTitle(r)}>
                  {r.trend?.direction === 'up' ? '▲' : r.trend?.direction === 'down' ? '▼' : r.trend ? '■' : '·'}
                </span>
                <span className="flex justify-end">
                  <span title={`${VERDICT_LABEL[r.verdict]}: ${r.reason}\n\n${SCORECARD_RULES}`} className={`whitespace-nowrap rounded-full border px-2 @max-sm:px-1.5 py-0.5 text-[10.5px] @max-sm:text-[10px] font-bold ${VERDICT_CLASS[r.verdict][light ? 'light' : 'dark']}`}>
                    {VERDICT_LABEL[r.verdict]}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

// React.memo: widget se znovu nevykreslí, když se Dashboard překreslí se stejnými props (stejné `stats.trades`).
export const SetupScorecardWidget = React.memo(SetupScorecardWidgetView);

export default SetupScorecardWidget;
