/**
 * „Cena chyb“ — kolik stály označené chyby a obchody mimo plán a které emoce
 * předcházejí ztrátám (inspirace: TradeZella Mistakes, Edgewonk Tiltmeter).
 * Čistě zobrazovací; klik na řádek jen volá volitelný `onFilter`.
 */
import React, { useMemo, useState } from 'react';
import { BadgeDollarSign } from 'lucide-react';
import type { Trade } from '../../types';
import { mistakeCost, type TagCostRow } from '../../lib/mistakeCost';
import { InfoHint, fmtMoney } from './EdgeWidgets';

type Theme = 'dark' | 'light' | 'oled';
type View = 'mistakes' | 'emotions';

const fmtR = (v: number | null) => (v === null ? '–' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2).replace('.', ',')}R`);
const fmtPct = (v: number | null) => (v === null ? '–' : `${Math.round(v)} %`);

const TagBars: React.FC<{
  rows: TagCostRow[]; label: string; light: boolean; baselineWinRate?: number | null; onClick?: (tag: string) => void;
}> = ({ rows, label, light, baselineWinRate, onClick }) => {
  const maxAbs = Math.max(1, ...rows.map(r => Math.abs(r.net)));
  const pos = light ? 'text-emerald-600' : 'text-emerald-400';
  const neg = light ? 'text-rose-600' : 'text-rose-400';
  return (
    <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-1">
      <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1.3fr)_4.5rem_3.5rem_3rem] @max-sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_4.5rem] gap-2 px-1.5 text-[10px] font-bold uppercase tracking-wide text-[var(--text-secondary)] opacity-70">
        <span className="truncate">{label} · počet</span><span /><span className="text-right">P&amp;L</span>
        <span className="text-right @max-sm:hidden">Ø R</span><span className="text-right @max-sm:hidden">WR</span>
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
            title={onClick ? `Zobrazit obchody: ${r.tag}` : undefined}
            className={`w-full grid grid-cols-[minmax(0,1.2fr)_minmax(0,1.3fr)_4.5rem_3.5rem_3rem] @max-sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_4.5rem] items-center gap-2 rounded-xl px-1.5 py-1 text-left text-[11.5px] transition-colors ${onClick ? 'cursor-pointer hover:bg-slate-500/10' : 'cursor-default'}`}
          >
            <span className="truncate font-semibold text-[var(--text-primary)]">{r.tag} <span className="font-normal text-[var(--text-secondary)] opacity-70">· {r.trades}</span></span>
            <span className="h-2.5 rounded-full bg-slate-500/10 overflow-hidden">
              <span className={`block h-full rounded-full ${r.net < 0 ? 'bg-rose-500' : 'bg-emerald-500'}`} style={{ width: `${Math.max(width, 2)}%` }} />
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

export const MistakeCostWidget: React.FC<{
  trades: Trade[]; theme: Theme; onFilter?: (tag: string, kind: 'mistake' | 'emotion') => void;
}> = ({ trades, theme, onFilter }) => {
  const s = useMemo(() => mistakeCost(trades), [trades]);
  const [view, setView] = useState<View>('mistakes');
  const light = theme === 'light';
  const pos = light ? 'text-emerald-600' : 'text-emerald-400';
  const neg = light ? 'text-rose-600' : 'text-rose-400';
  const worstEmotion = s.emotions.find(r => r.net < 0) ?? null;

  return (
    <div className="p-5 md:p-6 rounded-[32px] flex flex-col h-full min-h-0 overflow-hidden glass-panel">
      <div className="flex items-center justify-between gap-x-3 gap-y-2 mb-3 shrink-0 flex-wrap">
        <h3 className="text-[13px] font-bold flex items-center gap-2 text-[var(--text-primary)] min-w-0">
          <BadgeDollarSign size={16} className={neg} /><span className="truncate">Cena chyb</span>
          <InfoHint text="Kolik tě stály označené chyby a obchody mimo plán (neplatné / nedodržený plán) a které emoce předcházejí ztrátám. Nevzaté obchody se nepočítají, kopie na více účtech se slučují do jednoho obchodu. Obchod s více chybami je v každém řádku, v souhrnu ale jen jednou." />
        </h3>
        <div className="flex rounded-xl border border-[var(--border-subtle)] overflow-hidden text-[11px] font-semibold">
          {([['mistakes', 'Chyby'], ['emotions', 'Emoce']] as const).map(([id, label]) => (
            <button key={id} type="button" onClick={() => setView(id)} className={`px-2.5 py-0.5 ${view === id ? 'bg-slate-500/20 text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>{label}</button>
          ))}
        </div>
      </div>
      <div className="flex-1 min-h-0 flex flex-col @container">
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
                  {s.mistakeTrades} z {s.totalTrades} obchodů s chybou · {s.mistakeNet < 0 ? 'stály' : 'vynesly'} <span className={`font-bold ${s.mistakeNet < 0 ? neg : pos}`}>{fmtMoney(s.mistakeNet)}</span> · WR s chybou {fmtPct(s.mistakeWinRate)} vs. bez {fmtPct(s.cleanWinRate)}
                </p>
              </div>
              <TagBars rows={s.mistakes} label="Chyba" light={light} onClick={onFilter ? tag => onFilter(tag, 'mistake') : undefined} />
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
                  {worstEmotion ? `${worstEmotion.trades} obchodů · WR ${fmtPct(worstEmotion.winRate)} vs. ${fmtPct(s.overallWinRate)} celkově · ` : ''}emoce u {s.emotionTrades} z {s.totalTrades} obchodů
                </p>
              </div>
              <TagBars rows={s.emotions} label="Emoce" light={light} baselineWinRate={s.overallWinRate} onClick={onFilter ? tag => onFilter(tag, 'emotion') : undefined} />
            </>
          )
        )}
      </div>
    </div>
  );
};

export default MistakeCostWidget;
