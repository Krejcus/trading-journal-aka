/**
 * Týdenní review (inspirace: týdenní rekap TradeZella/Edgewonk). Čistě zobrazovací:
 * přepínač týdne, souhrn, nejlepší/nejhorší den a setup, rizikové vzorce,
 * srovnání s předchozími 4 týdny a body „Na příští týden“.
 */
import React, { useMemo, useState } from 'react';
import { CalendarCheck, ChevronLeft, ChevronRight, Ban, OctagonX, Target, ThumbsUp } from 'lucide-react';
import type { Trade } from '../../types';
import { shiftWeek, tradedWeeks, weeklyRecap, type WeekTip } from '../../lib/weeklyRecap';
import { InfoHint, fmtMoney } from './EdgeWidgets';

type Theme = 'dark' | 'light' | 'oled';

const shortDay = (day: string) => { const [, m, d] = day.split('-').map(Number); return `${d}. ${m}.`; };
const fmtR = (v: number | null) => v === null ? '–' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2).replace('.', ',')}R`;
const fmtPct = (v: number | null) => v === null ? '–' : `${Math.round(v)} %`;

// Světlý motiv: -400 → -600 (třídy musí být v textu): text-rose-600 text-amber-600 text-emerald-600 text-sky-600
const TIP_STYLE: Record<WeekTip['tone'], { icon: React.ReactNode; cls: string }> = {
  avoid: { icon: <Ban size={13} />, cls: 'text-amber-400 bg-amber-500/10 border-amber-500/25' },
  stop: { icon: <OctagonX size={13} />, cls: 'text-rose-400 bg-rose-500/10 border-rose-500/25' },
  focus: { icon: <Target size={13} />, cls: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25' },
  keep: { icon: <ThumbsUp size={13} />, cls: 'text-sky-400 bg-sky-500/10 border-sky-500/25' },
};

const Delta: React.FC<{ cur: number | null; base: number | null; better?: 1 | 0; light: boolean }> = ({ cur, base, better = 1, light }) => {
  if (cur === null || base === null) return null;
  const d = cur - base;
  if (Math.abs(d) < 1e-9) return <span className="text-[10px] text-[var(--text-secondary)]">=</span>;
  const good = better === 0 ? null : d > 0;
  const cls = good === null ? 'text-[var(--text-secondary)]' : good ? (light ? 'text-emerald-600' : 'text-emerald-400') : (light ? 'text-rose-600' : 'text-rose-400');
  return <span className={`text-[10px] font-bold ${cls}`}>{d > 0 ? '▲' : '▼'}</span>;
};

export const WeeklyReviewWidget: React.FC<{ trades: Trade[]; theme: Theme }> = ({ trades, theme }) => {
  const light = theme === 'light';
  const weeks = useMemo(() => tradedWeeks(trades), [trades]);
  const [picked, setPicked] = useState<string | null>(null);
  const week = picked ?? weeks[weeks.length - 1] ?? null;
  const r = useMemo(() => (week ? weeklyRecap(trades, week) : null), [trades, week]);
  const first = weeks[0], last = weeks[weeks.length - 1];
  const pos = (n: number) => n >= 0 ? (light ? 'text-emerald-600' : 'text-emerald-400') : (light ? 'text-rose-600' : 'text-rose-400');
  const maxAbs = r ? Math.max(1, ...r.days.map(d => Math.abs(d.net))) : 1;

  const nav = week && (
    <div className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] p-0.5 text-[11px] font-bold">
      <button aria-label="Předchozí týden" disabled={!first || week <= first} onClick={() => setPicked(shiftWeek(week, -1))}
        className="grid h-6 w-6 place-items-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30"><ChevronLeft size={14} /></button>
      <span className="px-1 tabular-nums text-[var(--text-primary)] whitespace-nowrap">{shortDay(week)} – {shortDay(r?.sunday ?? week)}</span>
      <button aria-label="Další týden" disabled={!last || week >= last} onClick={() => setPicked(shiftWeek(week, 1))}
        className="grid h-6 w-6 place-items-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30"><ChevronRight size={14} /></button>
    </div>
  );

  const stat = (label: string, value: React.ReactNode, delta?: React.ReactNode, cls = 'text-[var(--text-primary)]') => (
    <div className="rounded-2xl border border-[var(--border-subtle)] bg-white/[0.02] px-2.5 py-1.5 min-w-0">
      <div className="text-[9.5px] uppercase tracking-wider font-bold text-[var(--text-secondary)] truncate">{label}</div>
      <div className={`text-[14px] font-black tabular-nums flex items-baseline gap-1 ${cls}`}>{value}{delta}</div>
    </div>
  );

  return (
    <div className="p-5 md:p-6 rounded-[32px] flex flex-col h-full min-h-0 overflow-hidden glass-panel">
      <div className="flex items-center justify-between gap-x-3 gap-y-2 mb-3 shrink-0 flex-wrap">
        <h3 className="text-[13px] font-bold flex items-center gap-2 text-[var(--text-primary)] min-w-0">
          <CalendarCheck size={16} className={light ? 'text-indigo-600' : 'text-indigo-400'} /><span className="truncate">Týdenní review</span>
          <InfoHint text="Rekap týdne (po–ne): výsledek, nejlepší a nejhorší den i setup, rizikové vzorce a srovnání s průměrem předchozích 4 týdnů, ve kterých jsi obchodoval (▲▼). Kopie obchodu na více účtech = jedno rozhodnutí. Body „Na příští týden“ jsou jen doporučení." />
        </h3>
        {nav}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto pr-1 @container">
        {!r ? <div className="h-full grid place-items-center text-[12px] text-[var(--text-secondary)]">Zatím žádné obchody.</div>
          : !r.metrics.trades ? <div className="h-full grid place-items-center text-[12px] text-[var(--text-secondary)]">V tomto týdnu jsi neobchodoval.</div> : (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 @md:grid-cols-4 gap-1.5">
              {stat('Čistý P&L', fmtMoney(r.metrics.net), <Delta cur={r.metrics.net} base={r.baseline?.net ?? null} light={light} />, pos(r.metrics.net))}
              {stat('Obchody / dny', `${r.metrics.trades} / ${r.tradingDays}`, <Delta cur={r.metrics.trades} base={r.baseline?.trades ?? null} better={0} light={light} />)}
              {stat('Win rate', fmtPct(r.metrics.winRate), <Delta cur={r.metrics.winRate} base={r.baseline?.winRate ?? null} light={light} />)}
              {stat('Ø R', fmtR(r.metrics.avgR), <Delta cur={r.metrics.avgR} base={r.baseline?.avgR ?? null} light={light} />)}
            </div>
            <div className="text-[10.5px] text-[var(--text-secondary)] -mt-1.5">
              {r.baseline ? <>Ø předchozích {r.baseline.weeks} týdnů: {fmtMoney(r.baseline.net)} · {Math.round(r.baseline.trades)} obch. · WR {fmtPct(r.baseline.winRate)} · {fmtR(r.baseline.avgR)}</> : 'Bez předchozích týdnů ke srovnání.'}
            </div>

            <div className="grid grid-cols-1 @md:grid-cols-2 gap-3">
              <div className="flex items-stretch gap-1.5 min-h-[110px] rounded-2xl border border-[var(--border-subtle)] bg-white/[0.02] px-2 pt-2 pb-1">
                {r.days.map(d => {
                  const pct = d.trades ? Math.max(3, (Math.abs(d.net) / maxAbs) * 46) : 0;
                  return (
                    <div key={d.day} className="flex-1 flex flex-col items-center min-w-0" title={`${d.label} ${shortDay(d.day)}: ${d.trades ? `${fmtMoney(d.net)} · ${d.trades} obch.` : 'bez obchodů'}`}>
                      <div className="relative w-full flex-1 min-h-[64px]">
                        <div className="absolute left-0 right-0 top-1/2 h-px bg-white/10" />
                        {d.trades > 0 && <div className="absolute left-1/2 -translate-x-1/2 w-[70%] max-w-[22px] rounded-md" style={{ height: `${pct}%`, top: d.net >= 0 ? `${50 - pct}%` : '50%', background: d.net >= 0 ? '#10b981' : '#f43f5e' }} />}
                      </div>
                      <span className={`text-[10px] font-bold ${d.trades ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)] opacity-50'}`}>{d.label}</span>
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
                  <div key={label} className="rounded-2xl border border-[var(--border-subtle)] bg-white/[0.02] px-2.5 py-1.5 min-w-0">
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
                    <span key={p.kind} className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${light ? 'border-rose-500/30 bg-rose-500/10 text-rose-600' : 'border-rose-500/25 bg-rose-500/10 text-rose-300'}`}>
                      {p.title} {p.count}× <span className="tabular-nums opacity-80">{fmtMoney(p.impact)}</span>
                    </span>
                  ))}
                </div>
              ) : <div className={`text-[11.5px] ${light ? 'text-emerald-600' : 'text-emerald-400'}`}>Žádný revenge, tilt ani overtrading.</div>}
            </div>

            <div>
              <div className="text-[10px] uppercase tracking-wider font-bold text-[var(--text-secondary)] mb-1">Na příští týden</div>
              <ul className="space-y-1.5">
                {r.tips.map(tip => {
                  const st = TIP_STYLE[tip.tone];
                  return (
                    <li key={tip.text} className="flex items-start gap-2 text-[12px] leading-snug text-[var(--text-primary)]">
                      <span className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${light ? st.cls.replace(/-400/g, '-600') : st.cls}`}>{st.icon}</span>
                      <span>{tip.text}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
