/**
 * „Cena chyb“ — kolik stály označené chyby a obchody mimo plán a které emoce
 * předcházejí ztrátám (inspirace: TradeZella Mistakes, Edgewonk Tiltmeter).
 * Čistě zobrazovací; klik na řádek jen volá volitelný `onFilter`.
 */
import React, { useMemo } from 'react';
import { BadgeDollarSign } from 'lucide-react';
import type { Trade } from '../../types';
import { mistakeCost, type TagCostRow } from '../../lib/mistakeCost';
import { Shell, fmtMoney } from './EdgeWidgets';
import { usePersistentChoice } from './usePersistentChoice';

type Theme = 'dark' | 'light' | 'oled';
type View = 'mistakes' | 'emotions';
const VIEWS: readonly View[] = ['mistakes', 'emotions'];

const fmtR = (v: number | null) => (v === null ? '–' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2).replace('.', ',')}R`);
const fmtPct = (v: number | null) => (v === null ? '–' : `${Math.round(v)} %`);
// Světlý motiv: tmavší odstín kvůli kontrastu (WCAG AA), tmavý motiv přes dark:.
const POS = 'text-emerald-700 dark:text-emerald-400';
const NEG = 'text-rose-600 dark:text-rose-400';
const tradesWord = (n: number) => n === 1 ? 'obchod' : n >= 2 && n <= 4 ? 'obchody' : 'obchodů';
const GRID = 'grid-cols-[minmax(0,1.2fr)_minmax(0,1.3fr)_4.5rem_3.5rem_3rem] @max-sm:grid-cols-[minmax(0,1.5fr)_minmax(0,0.7fr)_4.5rem]';

const TagBars: React.FC<{
  rows: TagCostRow[]; label: string; baselineWinRate?: number | null; onClick?: (tag: string) => void;
}> = ({ rows, label, baselineWinRate, onClick }) => {
  const maxAbs = Math.max(1, ...rows.map(r => Math.abs(r.net)));
  const pos = POS;
  const neg = NEG;
  return (
    <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-1">
      <div className={`grid ${GRID} gap-2 px-1.5 text-[10px] font-bold uppercase tracking-wide text-[var(--text-secondary)]`}>
        <span className="truncate">{label} · počet</span><span /><span className="text-right" title="Čistý výsledek obchodů s tímto štítkem v USD">P&amp;L</span>
        <span className="text-right @max-sm:hidden cursor-help" title="Průměrný výsledek na obchod v R (násobcích rizika do stopky)">Ø R</span><span className="text-right @max-sm:hidden cursor-help" title="Win rate: podíl ziskových obchodů">WR</span>
      </div>
      {rows.map(r => {
        const width = (Math.abs(r.net) / maxAbs) * 100;
        const lowWr = baselineWinRate != null && r.winRate !== null && r.winRate < baselineWinRate - 5;
        return (
          <button
            key={r.tag}
            type="button"
            onClick={onClick ? () => onClick(r.tag) : undefined}
            disabled={!onClick}
            title={onClick ? `Zobrazit obchody: ${r.tag}` : `${r.tag} · ${r.trades} ${tradesWord(r.trades)} · ${fmtMoney(r.net)} · Ø ${fmtR(r.avgR)} · WR ${fmtPct(r.winRate)}`}
            className={`w-full grid ${GRID} items-center gap-2 rounded-xl px-1.5 py-1 text-left text-[11.5px] transition-colors ${onClick ? 'cursor-pointer hover:bg-slate-500/10' : 'cursor-default hover:bg-slate-500/[0.06]'}`}
          >
            <span className="truncate font-semibold text-[var(--text-primary)]">{r.tag} <span className="font-normal text-[var(--text-secondary)]">· {r.trades}</span></span>
            <span className="h-2.5 rounded-full bg-slate-500/10 overflow-hidden">
              <span className={`block h-full rounded-full transition-[width] duration-300 ${r.net < 0 ? 'bg-rose-500' : 'bg-emerald-500'}`} style={{ width: `${Math.max(width, 2)}%` }} />
            </span>
            <span className={`tabular-nums font-bold text-right ${r.net < 0 ? neg : pos}`}>{fmtMoney(r.net)}</span>
            <span className={`tabular-nums text-right @max-sm:hidden ${r.avgR === null ? 'text-[var(--text-secondary)]' : r.avgR < 0 ? neg : pos}`}>{fmtR(r.avgR)}</span>
            <span className={`tabular-nums text-right @max-sm:hidden ${lowWr ? `${neg} font-bold` : 'text-[var(--text-secondary)]'}`}>{fmtPct(r.winRate)}</span>
          </button>
        );
      })}
    </div>
  );
};

const EmptyNote: React.FC<{ text: string }> = ({ text }) => (
  <div className="flex-1 min-h-0 flex items-center justify-center text-center px-4">
    <p className="text-[12px] text-[var(--text-secondary)] max-w-xs leading-snug">{text}</p>
  </div>
);

const MistakeCostWidgetView: React.FC<{
  trades: Trade[]; theme: Theme; onFilter?: (tag: string, kind: 'mistake' | 'emotion') => void;
}> = ({ trades, onFilter }) => {
  const s = useMemo(() => mistakeCost(trades), [trades]);
  const [view, setView] = usePersistentChoice<View>('mistake-cost', VIEWS, 'mistakes');
  const pos = POS;
  const neg = NEG;
  const worstEmotion = s.emotions.find(r => r.net < 0) ?? null;

  return (
    <Shell title="Cena chyb" icon={<BadgeDollarSign size={16} className={neg} />}
      info="Kolik tě stály označené chyby a obchody mimo plán (neplatné / nedodržený plán) a které emoce předcházejí ztrátám. Nevzaté obchody se nepočítají, kopie na více účtech se slučují do jednoho obchodu. Obchod s více chybami je v každém řádku, v souhrnu ale jen jednou."
      right={
        <div className="flex rounded-xl border border-[var(--border-subtle)] p-0.5 text-[11px] font-semibold">
          {([['mistakes', 'Chyby', 'Označené chyby a obchody mimo plán'], ['emotions', 'Emoce', 'Emoce zapsané u obchodů']] as const).map(([id, label, hint]) => (
            <button key={id} type="button" onClick={() => setView(id)} aria-pressed={view === id} title={hint}
              className={`px-2 py-0.5 rounded-lg whitespace-nowrap transition-colors ${view === id ? 'bg-slate-500/20 text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-slate-500/10'}`}>{label}</button>
          ))}
        </div>
      }>
        {view === 'mistakes' ? (
          !s.mistakes.length ? <EmptyNote text="Označuj chyby u obchodů a uvidíš, kolik tě stojí." /> : (
            <>
              <div className="shrink-0 mb-3 rounded-2xl border border-[var(--border-subtle)] bg-slate-500/[0.04] px-3.5 py-2.5">
                {s.mistakeNet < 0 ? (
                  <p className="text-[12px] text-[var(--text-secondary)] leading-snug">
                    Bez chyb bys měl{' '}
                    <span className={`text-[20px] font-black tabular-nums ${s.cleanNet >= 0 ? pos : neg}`}>{fmtMoney(s.cleanNet)}</span>{' '}
                    místo <span className={`font-bold tabular-nums ${s.actualNet >= 0 ? pos : neg}`}>{fmtMoney(s.actualNet)}</span>
                  </p>
                ) : (
                  <p className="text-[12px] text-[var(--text-secondary)] leading-snug">
                    Obchody s chybou tě zatím nic nestály: <span className={`text-[18px] font-black tabular-nums ${pos}`}>{fmtMoney(s.mistakeNet)}</span>
                  </p>
                )}
                <p className="mt-0.5 text-[10.5px] tabular-nums text-[var(--text-secondary)]">
                  {s.mistakeTrades} z {s.totalTrades} {s.totalTrades === 1 ? 'obchodu' : 'obchodů'} s chybou · {s.mistakeNet < 0 ? 'stály' : 'vynesly'} <span className={`font-bold ${s.mistakeNet < 0 ? neg : pos}`}>{fmtMoney(s.mistakeNet)}</span> · <span title="Win rate: podíl ziskových obchodů">WR</span> s chybou {fmtPct(s.mistakeWinRate)} vs. bez {fmtPct(s.cleanWinRate)}
                </p>
              </div>
              <TagBars rows={s.mistakes} label="Chyba" onClick={onFilter ? tag => onFilter(tag, 'mistake') : undefined} />
            </>
          )
        ) : (
          !s.emotions.length ? <EmptyNote text="Zapisuj emoce u obchodů a uvidíš, které předcházejí ztrátám." /> : (
            <>
              <div className="shrink-0 mb-3 rounded-2xl border border-[var(--border-subtle)] bg-slate-500/[0.04] px-3.5 py-2.5">
                {worstEmotion ? (
                  <p className="text-[12px] text-[var(--text-secondary)] leading-snug">
                    Nejdražší emoce: <span className="font-bold text-[var(--text-primary)]">{worstEmotion.tag}</span>{' '}
                    <span className={`text-[18px] font-black tabular-nums ${neg}`}>{fmtMoney(worstEmotion.net)}</span>
                  </p>
                ) : (
                  <p className="text-[12px] text-[var(--text-secondary)] leading-snug">Žádná emoce zatím nevede ke ztrátě.</p>
                )}
                <p className="mt-0.5 text-[10.5px] tabular-nums text-[var(--text-secondary)]">
                  {worstEmotion ? `${worstEmotion.trades} ${tradesWord(worstEmotion.trades)} · WR ${fmtPct(worstEmotion.winRate)} vs. ${fmtPct(s.overallWinRate)} celkově · ` : ''}emoce u {s.emotionTrades} z {s.totalTrades} {s.totalTrades === 1 ? 'obchodu' : 'obchodů'}
                </p>
              </div>
              <TagBars rows={s.emotions} label="Emoce" baselineWinRate={s.overallWinRate} onClick={onFilter ? tag => onFilter(tag, 'emotion') : undefined} />
            </>
          )
        )}
    </Shell>
  );
};

// React.memo: widget se znovu nevykreslí, když se Dashboard překreslí se stejnými props (stejné `stats.trades`).
export const MistakeCostWidget = React.memo(MistakeCostWidgetView);

export default MistakeCostWidget;
