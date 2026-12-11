/**
 * „Srovnání účtů“ — jak si vedou jednotlivé (prop) účty proti sobě a kde se
 * kopie téhož obchodu rozcházejí (slippage, jiná velikost).
 * Čistě zobrazovací; nic neřídí kopírku ani obchodování.
 */
import React, { useMemo } from 'react';
import { Users, GitCompareArrows } from 'lucide-react';
import type { Account, Trade } from '../../types';
import { compareAccounts } from '../../lib/accountCompare';
import { Shell, fmtMoney } from './EdgeWidgets';

type Theme = 'dark' | 'light' | 'oled';

const fmtR = (v: number | null) => (v === null ? '–' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2).replace('.', ',')}R`);
const fmtPct = (v: number | null) => (v === null ? '–' : `${Math.round(v)} %`);
const fmtDay = (day: string) => { const [, m, d] = day.split('-'); return d && m ? `${Number(d)}. ${Number(m)}.` : day; };
const fmtTime = (ms: number | undefined) => {
  if (ms === undefined) return '';
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const AccountCompareWidgetView: React.FC<{ trades: Trade[]; accounts: Account[]; theme: Theme }> = ({ trades, accounts, theme }) => {
  const s = useMemo(() => compareAccounts(trades, accounts), [trades, accounts]);
  const light = theme === 'light';
  const pos = light ? 'text-emerald-600' : 'text-emerald-400';
  const neg = light ? 'text-rose-600' : 'text-rose-400';
  const warn = light ? 'text-amber-700' : 'text-amber-400';
  const tone = (v: number) => (v > 0 ? pos : v < 0 ? neg : 'text-[var(--text-primary)]');
  const bestNet = s.rows.length ? Math.max(...s.rows.map(r => r.net)) : 0;
  const th = 'px-2 py-1.5 text-right font-semibold whitespace-nowrap';
  const td = 'px-2 py-1.5 text-right whitespace-nowrap';
  const L = s.largest;

  return (
    <Shell
      title="Srovnání účtů"
      icon={<Users size={16} className="text-indigo-600 dark:text-indigo-400" />}
      info="Každý účet zvlášť: počet obchodů, čistý P&L, win rate (bez BE), Ø R, největší propad kumulativního P&L a nejhorší den. „Kopie“ = podíl obchodů, které jsou i na jiném účtu (stejná minuta vstupu a výstupu, směr a instrument). Rozdíly kopií: skupiny, kde se P&L mezi účty liší o víc než 20 % nebo má jiné znaménko — obvykle slippage nebo jiná velikost pozice. Nevzaté obchody se nepočítají."
    >
      {s.rows.length < 2 ? (
        <div className="flex-1 flex items-center justify-center text-center text-[12px] text-[var(--text-secondary)] px-4">
          Srovnání dává smysl od dvou účtů.
        </div>
      ) : (
        <>
          <div className="flex-1 min-h-0 overflow-auto -mx-2">
            <table className="w-full text-[11.5px] tabular-nums">
              <thead className="sticky top-0 bg-[var(--bg-card,transparent)] backdrop-blur-sm text-[10px] uppercase tracking-wide text-[var(--text-secondary)]">
                <tr className="border-b border-[var(--border-subtle)]">
                  <th className="px-2 py-1.5 text-left font-semibold">Účet</th>
                  <th className={`${th} @max-sm:hidden`}>Obch.</th>
                  <th className={th}>P&amp;L</th>
                  <th className={th}>WR</th>
                  <th className={`${th} @max-md:hidden`}>Ø R</th>
                  <th className={`${th} @max-md:hidden`}>Max propad</th>
                  <th className={`${th} @max-lg:hidden`}>Nejhorší den</th>
                  <th className={th}>Kopie</th>
                </tr>
              </thead>
              <tbody>
                {s.rows.map(r => (
                  <tr key={r.accountId || '_'} className="border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-slate-500/[0.06] transition-colors">
                    <td className="px-2 py-1.5 text-left max-w-[180px]">
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span className="truncate font-semibold text-[var(--text-primary)]" title={r.accountId || 'Bez účtu'}>{r.label}</span>
                        {r.net === bestNet && r.net > 0 && <span className={`shrink-0 text-[9px] font-bold uppercase ${pos}`}>nejlepší</span>}
                      </span>
                    </td>
                    <td className={`${td} @max-sm:hidden text-[var(--text-secondary)]`}>{r.trades}</td>
                    <td className={`${td} font-bold ${tone(r.net)}`}>{fmtMoney(r.net)}</td>
                    <td className={`${td} text-[var(--text-primary)]`}>{fmtPct(r.winRate)}</td>
                    <td className={`${td} @max-md:hidden ${r.avgR === null ? 'text-[var(--text-secondary)]' : tone(r.avgR)}`}>{fmtR(r.avgR)}</td>
                    <td className={`${td} @max-md:hidden ${r.maxDrawdown < 0 ? neg : 'text-[var(--text-secondary)]'}`}>{r.maxDrawdown < 0 ? fmtMoney(r.maxDrawdown) : '–'}</td>
                    <td className={`${td} @max-lg:hidden text-[var(--text-secondary)]`}>
                      {r.worstDay ? <><b className={tone(r.worstDay.net)}>{fmtMoney(r.worstDay.net)}</b> · {fmtDay(r.worstDay.day)}</> : '–'}
                    </td>
                    <td className={td}>
                      <span className="inline-flex items-center gap-1.5 justify-end">
                        <span aria-hidden className="@max-sm:hidden w-10 h-1.5 rounded-full bg-slate-500/15 overflow-hidden">
                          <span className="block h-full rounded-full bg-indigo-500/70" style={{ width: `${Math.round(r.copyPct)}%` }} />
                        </span>
                        <span className="text-[var(--text-primary)]" title={`${r.copies} z ${r.trades} obchodů je i na jiném účtu`}>{fmtPct(r.copyPct)}</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="shrink-0 mt-2 rounded-2xl border border-[var(--border-subtle)] bg-slate-500/[0.04] px-3 py-2">
            <p className="text-[11px] font-bold leading-snug text-[var(--text-primary)]">
              <GitCompareArrows size={13} className={`inline -mt-0.5 mr-1.5 ${s.divergent ? warn : 'text-[var(--text-secondary)]'}`} aria-hidden />
              Rozdíly kopií{' '}
              <span className="font-semibold text-[var(--text-secondary)] tabular-nums">
                {s.copyGroups ? <>· <b className={s.divergent ? warn : pos}>{s.divergent}</b> z {s.copyGroups} kopírovaných obchodů</> : '· žádné kopírované obchody'}
              </span>
            </p>
            {L ? (
              <p className="mt-0.5 text-[10.5px] leading-snug tabular-nums text-[var(--text-secondary)]">
                Největší: <b className="text-[var(--text-primary)]">{L.instrument} {L.direction === 'Long' ? 'long' : L.direction === 'Short' ? 'short' : L.direction}</b> {fmtDay(L.day)}{L.entryTime !== undefined ? ` ${fmtTime(L.entryTime)}` : ''} — rozdíl <b className={warn}>${Math.round(L.gap).toLocaleString('en-US')}</b>
                {L.signFlip && <span className={warn}> (jiné znaménko)</span>}:{' '}
                {L.members.map((m, i) => (
                  <span key={`${m.accountId}-${i}`}>{i > 0 && ' · '}{m.label} <b className={tone(m.pnl)}>{fmtMoney(m.pnl)}</b></span>
                ))}
                . Bývá to slippage nebo jiná velikost pozice.
              </p>
            ) : s.copyGroups > 0 ? (
              <p className={`mt-0.5 text-[10.5px] ${pos}`}>Kopie mají napříč účty stejný výsledek (rozdíl do 20 %).</p>
            ) : null}
          </div>
        </>
      )}
    </Shell>
  );
};

// React.memo: widget se znovu nevykreslí, když se Dashboard překreslí se stejnými props.
export const AccountCompareWidget = React.memo(AccountCompareWidgetView);

export default AccountCompareWidget;
