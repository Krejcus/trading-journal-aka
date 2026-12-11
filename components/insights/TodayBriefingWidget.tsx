/**
 * Dnešní briefing (inspirace: ranní příprava v TradeZella, pre-market routine v Edgewonk).
 * Automatická čísla z deníku na začátek dne — doplněk ruční přípravy v deníku, ne její náhrada.
 * Čistě zobrazovací: nic neblokuje, nesahá na LIVE ani neautorizuje obchod.
 */
import React, { useMemo } from 'react';
import { useDayTick } from './useDayTick';
import { Sunrise, OctagonX, Ban, Target, Eye, CircleCheck, CircleAlert, Rocket } from 'lucide-react';
import type { Trade } from '../../types';
import type { DataRuleTone } from '../../lib/edgeInsights';
import { BRIEFING_WINDOW_DAYS, computeTodayBriefing } from '../../lib/todayBriefing';
import { Shell, fmtMoney } from './EdgeWidgets';

type Theme = 'dark' | 'light' | 'oled';

const POS = 'text-emerald-700 dark:text-emerald-400';
const NEG = 'text-rose-600 dark:text-rose-400';
const WARN = 'text-amber-700 dark:text-amber-400';
const MUTED = 'text-[var(--text-secondary)]';
const WEEKDAYS_SHORT = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'];

const RULE_ICON: Record<DataRuleTone, { icon: React.ReactNode }> = {
  stop: { icon: <OctagonX size={13} className="text-rose-600 dark:text-rose-400" /> },
  avoid: { icon: <Ban size={13} className="text-amber-600 dark:text-amber-400" /> },
  focus: { icon: <Target size={13} className="text-emerald-600 dark:text-emerald-400" /> },
  watch: { icon: <Eye size={13} className="text-sky-600 dark:text-sky-400" /> },
};

const dayLabel = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return `${WEEKDAYS_SHORT[new Date(y, m - 1, d, 12).getDay()]} ${d}. ${m}.`;
};
const plural = (n: number, one: string, few: string, many: string) => n === 1 ? one : n >= 2 && n <= 4 ? few : many;
const tradesWord = (n: number) => plural(n, 'obchod', 'obchody', 'obchodů');
const moneyTone = (n: number) => n > 0 ? POS : n < 0 ? NEG : MUTED;

const Section: React.FC<{ title: string; children: React.ReactNode; className?: string }> = ({ title, children, className }) => (
  <section className={`rounded-2xl border border-[var(--border-subtle)] bg-slate-500/[0.04] dark:bg-white/[0.025] px-3 py-2 @max-sm:py-1.5 min-w-0 ${className ?? ''}`}>
    <h4 className={`text-[10.5px] font-bold uppercase tracking-wide mb-1 ${MUTED}`}>{title}</h4>
    {children}
  </section>
);

const TodayBriefingWidgetView: React.FC<{ trades: Trade[]; theme: Theme; now?: number }> = ({ trades, now }) => {
  const tick = useDayTick();
  const at = now ?? Date.now();
  // Přepočet stačí jednou za den nebo při změně obchodů (ne na každý render).
  const dayKey = new Date(at).toDateString();
  const b = useMemo(() => computeTodayBriefing(trades, at), [trades, dayKey, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = b.todaySoFar;
  const streakLimit = b.rules.find(r => r.id === 'stop-streak')?.limit;
  const countLimit = b.rules.find(r => r.id === 'stop-count')?.limit;
  const brokenToday = t.ruleChecks.filter(c => !c.kept);

  return (
    <Shell title="Dnešní briefing" icon={<Sunrise size={16} className="text-amber-500" />}
      info="Automatická čísla z deníku na začátek dne: tvoje pravidla z dat, jak dopadl poslední obchodní den, na co si dát pozor podle posledních 10 obchodních dní a jak jsi na tom dnes. Kopie obchodu na víc účtech = jedno rozhodnutí, nevzaté obchody se nepočítají. Doplňuje ruční přípravu v deníku, nic neblokuje."
      right={<span className={`text-[11px] font-bold ${MUTED}`}>{dayLabel(b.today)}</span>}>
      <div className="flex-1 min-h-0 overflow-y-auto pr-0.5 grid grid-cols-1 @lg:grid-cols-2 gap-2 content-start">
        <Section title="Dnes zatím" className="@lg:col-span-2">
          {t.trades === 0 ? (
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
              <Rocket size={15} className="text-violet-500 shrink-0" /> Připraven na první obchod
              {(streakLimit !== undefined || countLimit !== undefined) && (
                <span className={`text-[11.5px] font-normal ${MUTED}`}>
                  · {[countLimit !== undefined ? `max ${countLimit} ${tradesWord(countLimit)}` : null, streakLimit !== undefined ? `konec po ${streakLimit} ${streakLimit === 1 ? 'ztrátě' : 'ztrátách'} v řadě` : null].filter(Boolean).join(', ')}
                </span>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <span className={`text-[20px] font-black tabular-nums ${moneyTone(t.net)}`}>{fmtMoney(t.net)}</span>
              <span className="text-[12px] text-[var(--text-primary)] tabular-nums">
                {t.trades}{countLimit !== undefined ? `/${countLimit}` : ''} {tradesWord(t.trades)} · {t.wins} {plural(t.wins, 'výhra', 'výhry', 'výher')} · {t.losses} {plural(t.losses, 'ztráta', 'ztráty', 'ztrát')}
              </span>
              <span className={`text-[12px] font-semibold tabular-nums ${t.lossStreak === 0 ? MUTED : streakLimit !== undefined && t.lossStreak >= streakLimit ? NEG : WARN}`}>
                Ztráty v řadě: {t.lossStreak}{streakLimit !== undefined ? ` z ${streakLimit}` : ''}
              </span>
              {brokenToday.length > 0 && (
                <span className={`basis-full text-[11.5px] font-semibold flex items-center gap-1 ${NEG}`}><CircleAlert size={13} className="shrink-0" /> Pravidlo dnes porušeno: {brokenToday.map(c => c.text).join(' ')}</span>
              )}
            </div>
          )}
        </Section>

        <Section title="Tvoje pravidla na dnes">
          {b.rules.length === 0 ? (
            <p className={`text-[11.5px] ${MUTED}`}>Pravidla z dat se ukážou, až bude v deníku víc obchodů.</p>
          ) : (
            <ul className="space-y-1.5">
              {b.rules.map(r => (
                <li key={r.id} className="flex gap-2 items-start text-[12px] leading-snug text-[var(--text-primary)]" title={r.evidence}>
                  <span className="mt-0.5 shrink-0">{RULE_ICON[r.tone].icon}</span><span className="min-w-0">{r.text}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title={b.lastDay?.isYesterday ? 'Včera' : 'Poslední obchodní den'}>
          {!b.lastDay ? (
            <p className={`text-[11.5px] ${MUTED}`}>Zatím žádný obchodní den.</p>
          ) : (
            <div className="space-y-1">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <span className={`text-[16px] font-black tabular-nums ${moneyTone(b.lastDay.net)}`}>{fmtMoney(b.lastDay.net)}</span>
                <span className={`text-[11.5px] tabular-nums ${MUTED}`}>{dayLabel(b.lastDay.day)} · {b.lastDay.trades} {tradesWord(b.lastDay.trades)} · {b.lastDay.wins}V / {b.lastDay.losses}Z</span>
              </div>
              {b.lastDay.ruleChecks.length === 0 ? (
                <p className={`text-[11.5px] ${MUTED}`}>Pravidla „kdy skončit“ tehdy ještě nebyla.</p>
              ) : b.lastDay.broken === 0 ? (
                <p className={`text-[11.5px] font-semibold flex items-center gap-1 ${POS}`}><CircleCheck size={13} className="shrink-0" /> Pravidla dodržena</p>
              ) : (
                b.lastDay.ruleChecks.filter(c => !c.kept).map(c => (
                  <p key={c.ruleId} className={`text-[11.5px] leading-snug flex gap-1 ${NEG}`}><CircleAlert size={13} className="shrink-0 mt-0.5" /><span><span className="font-semibold">{c.text}</span> {c.detail}</span></p>
                ))
              )}
            </div>
          )}
        </Section>

        <Section title={`Pozor na (posledních ${Math.min(BRIEFING_WINDOW_DAYS, b.watch.windowDays) || BRIEFING_WINDOW_DAYS} dní)`} className="@lg:col-span-2">
          {!b.watch.pattern && !b.watch.weakSpot ? (
            <p className={`text-[11.5px] ${POS}`}>Žádný rizikový vzorec ani slabé místo. Drž to tak.</p>
          ) : (
            <ul className="space-y-1.5">
              {b.watch.pattern && (
                <li className="text-[12px] leading-snug text-[var(--text-primary)] flex gap-2 items-start">
                  <CircleAlert size={13} className={`mt-0.5 shrink-0 ${WARN}`} />
                  <span><span className="font-semibold">{b.watch.pattern.title}</span>{' '}
                    <span className={MUTED}>{b.watch.pattern.count}× ve {b.watch.pattern.days} {b.watch.pattern.days === 1 ? 'dni' : 'dnech'} · </span>
                    <span className={`tabular-nums font-semibold ${moneyTone(b.watch.pattern.impact)}`}>{fmtMoney(b.watch.pattern.impact)}</span>
                  </span>
                </li>
              )}
              {b.watch.weakSpot && (
                <li className="text-[12px] leading-snug text-[var(--text-primary)] flex gap-2 items-start">
                  <Ban size={13} className={`mt-0.5 shrink-0 ${WARN}`} />
                  <span>Nejslabší {b.watch.weakSpot.kind === 'hour' ? 'hodina' : 'setup'}:{' '}
                    <span className="font-semibold">{b.watch.weakSpot.kind === 'hour' ? `${b.watch.weakSpot.label}–${String(Number(b.watch.weakSpot.label.slice(0, 2)) + 1).padStart(2, '0')}:00` : `„${b.watch.weakSpot.label}“`}</span>{' '}
                    <span className={MUTED}>{b.watch.weakSpot.trades} {tradesWord(b.watch.weakSpot.trades)} · </span>
                    <span className={`tabular-nums font-semibold ${NEG}`}>{fmtMoney(b.watch.weakSpot.net)}</span>
                  </span>
                </li>
              )}
            </ul>
          )}
        </Section>
      </div>
    </Shell>
  );
};

export const TodayBriefingWidget = React.memo(TodayBriefingWidgetView);
