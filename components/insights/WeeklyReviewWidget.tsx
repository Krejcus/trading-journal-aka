/**
 * Týdenní review (inspirace: týdenní rekap TradeZella/Edgewonk). Čistě zobrazovací:
 * přepínač týdne, souhrn, nejlepší/nejhorší den a setup, rizikové vzorce,
 * srovnání s předchozími 4 týdny a body „Na příští týden“.
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toPng } from 'html-to-image';
import { CalendarCheck, ChevronLeft, ChevronRight, Ban, Download, OctagonX, Target, ThumbsUp } from 'lucide-react';
import type { Trade } from '../../types';
import { shiftWeek, tradedWeeks, weeklyRecap, type WeekTip } from '../../lib/weeklyRecap';
import { weeklyShareFileName } from '../../lib/weeklyShareCard';
import { Shell, fmtMoney } from './EdgeWidgets';
import { WEEKLY_CARD_H, WEEKLY_CARD_W, WeeklyShareCard } from './WeeklyShareCard';

type Theme = 'dark' | 'light' | 'oled';

const shortDay = (day: string) => { const [, m, d] = day.split('-').map(Number); return `${d}. ${m}.`; };
const fmtR = (v: number | null) => v === null ? '–' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2).replace('.', ',')}R`;
const fmtPct = (v: number | null) => v === null ? '–' : `${Math.round(v)} %`;

// Světlý motiv: tmavší odstín kvůli kontrastu (WCAG AA), tmavý motiv přes dark:.
const TIP_STYLE: Record<WeekTip['tone'], { icon: React.ReactNode; cls: string; hint: string }> = {
  avoid: { icon: <Ban size={13} />, cls: 'text-amber-700 dark:text-amber-400 bg-amber-500/10 border-amber-500/30 dark:border-amber-500/25', hint: 'Vynechat nebo omezit' },
  stop: { icon: <OctagonX size={13} />, cls: 'text-rose-700 dark:text-rose-400 bg-rose-500/10 border-rose-500/30 dark:border-rose-500/25', hint: 'Zastavit' },
  focus: { icon: <Target size={13} />, cls: 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/30 dark:border-emerald-500/25', hint: 'Dát přednost' },
  keep: { icon: <ThumbsUp size={13} />, cls: 'text-sky-700 dark:text-sky-400 bg-sky-500/10 border-sky-500/30 dark:border-sky-500/25', hint: 'Udržet' },
};
const POS = 'text-emerald-700 dark:text-emerald-400';
const NEG = 'text-rose-600 dark:text-rose-400';
const weeksWord = (n: number) => n === 1 ? 'předchozího týdne' : `předchozích ${n} týdnů`;

const Delta: React.FC<{ cur: number | null; base: number | null; better?: 1 | 0 }> = ({ cur, base, better = 1 }) => {
  if (cur === null || base === null) return null;
  const d = cur - base;
  if (Math.abs(d) < 1e-9) return <span className="text-[10px] text-[var(--text-secondary)]" title="Stejně jako Ø předchozích týdnů">=</span>;
  const good = better === 0 ? null : d > 0;
  const cls = good === null ? 'text-[var(--text-secondary)]' : good ? POS : NEG;
  return <span className={`text-[10px] font-bold ${cls}`} title={`${d > 0 ? 'Víc' : 'Míň'} než Ø předchozích týdnů`}>{d > 0 ? '▲' : '▼'}</span>;
};

const WeeklyReviewWidgetView: React.FC<{ trades: Trade[]; theme: Theme }> = ({ trades }) => {
  const weeks = useMemo(() => tradedWeeks(trades), [trades]);
  const [picked, setPicked] = useState<string | null>(null);
  const week = picked ?? weeks[weeks.length - 1] ?? null;
  const r = useMemo(() => (week ? weeklyRecap(trades, week) : null), [trades, week]);
  const first = weeks[0], last = weeks[weeks.length - 1];
  const pos = (n: number) => n >= 0 ? POS : NEG;
  const maxAbs = r ? Math.max(1, ...r.days.map(d => Math.abs(d.net))) : 1;
  // Export PNG karty: jen lokální stažení, nic se neodesílá. Výchozí stav = částky v $ skryté.
  const cardRef = useRef<HTMLDivElement>(null);
  const [hideMoney, setHideMoney] = useState(true);
  const [busy, setBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const downloadCard = useCallback(async () => {
    const node = cardRef.current;
    if (!node || !r || busy) return;
    setBusy(true);
    setExportError(null);
    try {
      await document.fonts?.ready;
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      // Stejně jako TradeShareModal / LiveDayCard: pevné plátno 1200×630, html-to-image hází i holý Event.
      const dataUrl = await toPng(node, { width: WEEKLY_CARD_W, height: WEEKLY_CARD_H, pixelRatio: 2, cacheBust: true, skipFonts: true, backgroundColor: '#020617' })
        .catch((error: unknown) => { if (error instanceof Error) throw error; throw new Error('Obrázek se nepodařilo vykreslit.'); });
      const blob = await fetch(dataUrl).then(res => res.blob());
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = weeklyShareFileName(r.monday);
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('[WeeklyShare]', error);
      setExportError(error instanceof Error ? error.message : 'Obrázek se nepodařilo stáhnout.');
    } finally {
      setBusy(false);
    }
  }, [busy, r]);

  const nav = week && (
    <div className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] p-0.5 text-[11px] font-bold">
      <button type="button" aria-label="Předchozí týden" disabled={!first || week <= first} onClick={() => setPicked(shiftWeek(week, -1))}
        className="grid h-6 w-6 place-items-center rounded-lg text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] hover:bg-slate-500/10 disabled:opacity-30 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/50"><ChevronLeft size={14} aria-hidden /></button>
      <span className="px-1 tabular-nums text-[var(--text-primary)] whitespace-nowrap">{shortDay(week)} – {shortDay(r?.sunday ?? week)}</span>
      <button type="button" aria-label="Další týden" disabled={!last || week >= last} onClick={() => setPicked(shiftWeek(week, 1))}
        className="grid h-6 w-6 place-items-center rounded-lg text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] hover:bg-slate-500/10 disabled:opacity-30 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/50"><ChevronRight size={14} aria-hidden /></button>
    </div>
  );

  const stat = (label: string, value: React.ReactNode, delta?: React.ReactNode, cls = 'text-[var(--text-primary)]', hint?: string) => (
    <div className="rounded-2xl border border-[var(--border-subtle)] bg-white/[0.02] px-2.5 py-1.5 min-w-0 transition-colors hover:border-slate-400/40" title={hint}>
      <div className="text-[9.5px] uppercase tracking-wider font-bold text-[var(--text-secondary)] truncate">{label}</div>
      <div className={`text-[14px] font-black tabular-nums flex items-baseline gap-1 ${cls}`}>{value}{delta}</div>
    </div>
  );

  return (
    <Shell title="Týdenní review" icon={<CalendarCheck size={16} className="text-indigo-600 dark:text-indigo-400" />} right={nav || undefined}
      info="Rekap týdne (po–ne): výsledek, nejlepší a nejhorší den i setup, rizikové vzorce a srovnání s průměrem předchozích 4 týdnů, ve kterých jsi obchodoval (▲▼). Kopie obchodu na více účtech = jedno rozhodnutí. Body „Na příští týden“ jsou jen doporučení.">
      <div className="flex-1 min-h-0 overflow-y-auto pr-1">
        {!r ? <div className="h-full grid place-items-center text-[12px] text-[var(--text-secondary)]">Zatím žádné obchody.</div>
          : !r.metrics.trades ? <div className="h-full grid place-items-center text-[12px] text-[var(--text-secondary)]">V tomto týdnu jsi neobchodoval.</div> : (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 @md:grid-cols-4 gap-1.5">
              {stat('Čistý P&L', fmtMoney(r.metrics.net), <Delta cur={r.metrics.net} base={r.baseline?.net ?? null} />, pos(r.metrics.net), 'Čistý výsledek týdne v USD (po poplatcích)')}
              {stat('Obchody / dny', `${r.metrics.trades} / ${r.tradingDays}`, <Delta cur={r.metrics.trades} base={r.baseline?.trades ?? null} better={0} />, undefined, 'Počet obchodů / počet obchodních dní v týdnu. Víc obchodů není lepší ani horší, proto šedá šipka.')}
              {stat('Win rate', fmtPct(r.metrics.winRate), <Delta cur={r.metrics.winRate} base={r.baseline?.winRate ?? null} />, undefined, 'Podíl ziskových obchodů')}
              {stat('Ø R', fmtR(r.metrics.avgR), <Delta cur={r.metrics.avgR} base={r.baseline?.avgR ?? null} />, undefined, 'Průměrný výsledek na obchod v R (násobcích rizika do stopky). +1R = vydělal jsi tolik, kolik jsi riskoval.')}
            </div>
            <div className="text-[10.5px] text-[var(--text-secondary)] -mt-1.5" title="Ø = průměr týdnů, ve kterých jsi obchodoval">
              {r.baseline ? <>Ø {weeksWord(r.baseline.weeks)}: {fmtMoney(r.baseline.net)} · {Math.round(r.baseline.trades)} obch. · WR {fmtPct(r.baseline.winRate)} · {fmtR(r.baseline.avgR)}</> : 'Bez předchozích týdnů ke srovnání.'}
            </div>

            <div className="grid grid-cols-1 @md:grid-cols-2 gap-3">
              <div className="flex items-stretch gap-1.5 min-h-[110px] rounded-2xl border border-[var(--border-subtle)] bg-white/[0.02] px-2 pt-2 pb-1">
                {r.days.map(d => {
                  const pct = d.trades ? Math.max(3, (Math.abs(d.net) / maxAbs) * 46) : 0;
                  return (
                    <div key={d.day} className="group/day flex-1 flex flex-col items-center min-w-0 rounded-lg transition-colors hover:bg-slate-500/[0.06]" title={`${d.label} ${shortDay(d.day)}: ${d.trades ? `${fmtMoney(d.net)} · ${d.trades} obch.` : 'bez obchodů'}`}>
                      <div className="relative w-full flex-1 min-h-[64px]">
                        <div className="absolute left-0 right-0 top-1/2 h-px bg-slate-500/25 dark:bg-white/10" />
                        {d.trades > 0 && <div className="absolute left-1/2 -translate-x-1/2 w-[70%] max-w-[22px] rounded-md transition-opacity group-hover/day:opacity-80" style={{ height: `${pct}%`, top: d.net >= 0 ? `${50 - pct}%` : '50%', background: d.net >= 0 ? '#10b981' : '#f43f5e' }} />}
                      </div>
                      <span className={`text-[10px] ${d.trades ? 'font-bold text-[var(--text-primary)]' : 'font-medium text-[var(--text-secondary)]'}`}>{d.label}</span>
                    </div>
                  );
                })}
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[11.5px]">
                {([
                  ['Nejlepší den', r.bestDay ? `${r.bestDay.label} ${shortDay(r.bestDay.day)}` : '–', r.bestDay?.net],
                  ['Nejhorší den', r.worstDay ? `${r.worstDay.label} ${shortDay(r.worstDay.day)}` : '–', r.worstDay?.net],
                  ['Nejlepší setup', r.bestSetup?.key ?? '–', r.bestSetup?.net],
                  ['Nejhorší setup', r.worstSetup?.key ?? '–', r.worstSetup?.net],
                ] as const).map(([label, name, net]) => (
                  <div key={label} className="rounded-2xl border border-[var(--border-subtle)] bg-white/[0.02] px-2.5 py-1.5 min-w-0 transition-colors hover:border-slate-400/40">
                    <div className="text-[9.5px] uppercase tracking-wider font-bold text-[var(--text-secondary)] truncate">{label}</div>
                    <div className="font-bold text-[var(--text-primary)] truncate" title={name}>{name}</div>
                    {net !== undefined && <div className={`tabular-nums font-bold text-[11px] ${pos(net)}`}>{fmtMoney(net)}</div>}
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[10px] uppercase tracking-wider font-bold text-[var(--text-secondary)] mb-1">Rizikové vzorce týdne</div>
              {r.patterns.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {r.patterns.map(p => (
                    <span key={p.kind} title={`${p.count}× za týden · čistý výsledek označených obchodů ${fmtMoney(p.impact)}`} className="inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold border-rose-500/30 bg-rose-500/10 text-rose-700 dark:border-rose-500/25 dark:text-rose-300">
                      {p.title} {p.count}× <span className="tabular-nums dark:opacity-80">{fmtMoney(p.impact)}</span>
                    </span>
                  ))}
                </div>
              ) : <div className={`text-[11.5px] ${POS}`}>Žádný revenge, tilt ani overtrading.</div>}
            </div>

            <div>
              <div className="text-[10px] uppercase tracking-wider font-bold text-[var(--text-secondary)] mb-1">Na příští týden</div>
              <ul className="space-y-1.5">
                {r.tips.map(tip => {
                  const st = TIP_STYLE[tip.tone];
                  return (
                    <li key={tip.text} className="flex items-start gap-2 text-[12px] leading-snug text-[var(--text-primary)]">
                      <span className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${st.cls}`} title={st.hint}>{st.icon}</span>
                      <span>{tip.text}</span>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-2">
              {exportError && <span className={`mr-auto text-[11px] ${NEG}`}>{exportError}</span>}
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-[var(--text-secondary)] select-none transition-colors hover:text-[var(--text-primary)]" title="Na obrázku budou jen R a %, bez dolarových částek">
                <input type="checkbox" checked={hideMoney} onChange={e => setHideMoney(e.target.checked)} className="h-3.5 w-3.5 accent-violet-600 cursor-pointer" />
                Skrýt částky v $
              </label>
              <button type="button" onClick={() => void downloadCard()} disabled={busy} aria-busy={busy}
                title="Stáhne PNG kartu týdne (1200×630) do počítače, nic se neodesílá"
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] font-bold text-[var(--text-primary)] transition-colors hover:bg-slate-500/10 hover:border-slate-400/50 disabled:opacity-50 disabled:cursor-wait focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/50">
                <Download size={13} aria-hidden /> {busy ? 'Připravuji…' : 'Stáhnout obrázek'}
              </button>
            </div>
          </div>
        )}
      </div>
      {r && r.metrics.trades > 0 && typeof document !== 'undefined' && createPortal(
        // Neviditelná kopie pro export: pevné plátno mimo obrazovku, vždy tmavá. Portál do body,
        // aby ji transformace mřížky dashboardu neposunula do widgetu.
        <div aria-hidden="true" style={{ position: 'fixed', left: -20_000, top: 0, width: WEEKLY_CARD_W, height: WEEKLY_CARD_H, pointerEvents: 'none' }}>
          <div ref={cardRef}><WeeklyShareCard recap={r} hideMoney={hideMoney} /></div>
        </div>,
        document.body,
      )}
    </Shell>
  );
};

// React.memo: widget se znovu nevykreslí, když se Dashboard překreslí se stejnými props (stejné `stats.trades`).
export const WeeklyReviewWidget = React.memo(WeeklyReviewWidgetView);
