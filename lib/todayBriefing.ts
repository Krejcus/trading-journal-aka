import type { Trade } from '../types';
import {
  breakdown, checkDayAgainstRules, collapseCopies, detectInsights, isLossTrade, isWinTrade, personalRules,
  summarizeInsights, tradeDay, type DataRule, type DayRuleCheck, type InsightSummary,
} from './edgeInsights';

/**
 * Dnešní briefing (inspirace: ranní příprava v TradeZella, pre-market routine v Edgewonk).
 * Automatická čísla z deníku na začátek obchodního dne: pravidla z dat, poslední obchodní den,
 * rizikový vzorec posledních dní a stav dneška. Ruční přípravu (DailyPrep / analýza session)
 * nenahrazuje, jen doplňuje. Čistě zobrazovací — nic neblokuje ani neautorizuje obchod.
 * Nevzaté obchody (`executionStatus: 'Missed'`) se nepočítají, kopie na víc účtech = jedno rozhodnutí.
 */

/** Kolik posledních obchodních dní se bere pro „Pozor na“. */
export const BRIEFING_WINDOW_DAYS = 10;
/** Minimální počet obchodů v hodině / setupu, aby šlo o „nejslabší místo“. */
export const BRIEFING_WEAK_MIN_TRADES = 3;

const WEEKDAYS = ['Neděle', 'Pondělí', 'Úterý', 'Středa', 'Čtvrtek', 'Pátek', 'Sobota'];

export interface BriefingDay {
  day: string;
  /** Den hned před dneškem (kalendářně). Jinak „poslední obchodní den“. */
  isYesterday: boolean;
  net: number;
  trades: number;
  wins: number;
  losses: number;
  /** Kontrola dne proti pravidlům „kdy skončit“ z historie před tím dnem. */
  ruleChecks: DayRuleCheck[];
  broken: number;
}

export interface BriefingWeakSpot { kind: 'hour' | 'setup'; label: string; net: number; trades: number }

export interface BriefingWatch {
  /** Nejčastější rizikový vzorec v okně (při shodě ten dražší). */
  pattern: (InsightSummary & { days: number }) | null;
  /** Nejslabší hodina nebo setup v okně (nejhorší čistý výsledek, ≥ BRIEFING_WEAK_MIN_TRADES obchodů). */
  weakSpot: BriefingWeakSpot | null;
  /** Kolik obchodních dní okno skutečně má (≤ BRIEFING_WINDOW_DAYS). */
  windowDays: number;
}

export interface BriefingToday {
  trades: number;
  net: number;
  wins: number;
  losses: number;
  /** Ztráty v řadě na konci dneška (BE řadu nepřeruší, jen výhra). */
  lossStreak: number;
  ruleChecks: DayRuleCheck[];
}

export interface TodayBriefing {
  today: string;
  rules: DataRule[];
  lastDay: BriefingDay | null;
  watch: BriefingWatch;
  todaySoFar: BriefingToday;
}

/** Místní den (YYYY-MM-DD) pro čas v ms. */
export function localDayOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function previousDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return localDayOf(new Date(y, m - 1, d - 1, 12).getTime());
}

/** Až 3 pravidla na dnes: „kdy skončit“ první, den v týdnu jen když je dnes ten den. */
export function rulesForToday(rules: readonly DataRule[], today: string): DataRule[] {
  const [y, m, d] = today.split('-').map(Number);
  const weekday = WEEKDAYS[new Date(y, m - 1, d, 12).getDay()];
  return rules.filter(r => r.id !== 'avoid-weekday' || r.text.startsWith(`${weekday}:`)).slice(0, 3);
}

function lossStreakAtEnd(list: readonly Trade[]): number {
  // Stejně jako „Kdy přestat“: BE sérii nepřeruší, jen výhra.
  let n = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    if (isWinTrade(list[i])) break;
    if (isLossTrade(list[i])) n++;
  }
  return n;
}

export function computeTodayBriefing(trades: readonly Trade[], now: number): TodayBriefing {
  const today = localDayOf(now);
  // Jen vzaté obchody s výsledkem, nic z budoucnosti (dny po dnešku se ignorují).
  const taken = trades.filter(t => t.executionStatus !== 'Missed' && Number.isFinite(t.pnl) && tradeDay(t) <= today);
  const before = taken.filter(t => tradeDay(t) < today);
  const todayRaw = taken.filter(t => tradeDay(t) === today);

  const allRules = personalRules(before);
  const rules = rulesForToday(allRules, today);

  // Poslední obchodní den před dneškem.
  const decisionsBefore = collapseCopies(before);
  const days = [...new Set(decisionsBefore.map(tradeDay))].sort();
  let lastDay: BriefingDay | null = null;
  const last = days[days.length - 1];
  if (last) {
    const dayRaw = before.filter(t => tradeDay(t) === last);
    const decisions = decisionsBefore.filter(t => tradeDay(t) === last);
    const ruleChecks = checkDayAgainstRules(dayRaw, personalRules(before.filter(t => tradeDay(t) < last)));
    lastDay = {
      day: last,
      isYesterday: last === previousDay(today),
      net: decisions.reduce((s, t) => s + (t.pnl || 0), 0),
      trades: decisions.length,
      wins: decisions.filter(isWinTrade).length,
      losses: decisions.filter(isLossTrade).length,
      ruleChecks,
      broken: ruleChecks.filter(c => !c.kept).length,
    };
  }

  // Pozor na: posledních N obchodních dní (včetně dneška, pokud už se obchodovalo).
  const allDays = [...new Set(collapseCopies(taken).map(tradeDay))].sort();
  const windowSet = new Set(allDays.slice(-BRIEFING_WINDOW_DAYS));
  // Postřehy se hledají na celé historii (overtrading a nadměrná ztráta potřebují průměr), pak se ořízne okno.
  const recent = detectInsights(taken).filter(i => windowSet.has(i.day));
  const kindDays = new Map<string, Set<string>>();
  for (const i of recent) { const s = kindDays.get(i.kind) ?? new Set(); s.add(i.day); kindDays.set(i.kind, s); }
  const top = summarizeInsights(recent).sort((a, b) => b.count - a.count || a.impact - b.impact)[0];
  const windowTrades = taken.filter(t => windowSet.has(tradeDay(t)));
  const weakRows = [
    ...breakdown(windowTrades, 'hour').filter(r => r.order < 24).map(r => ({ kind: 'hour' as const, label: r.key, net: r.net, trades: r.trades })),
    ...breakdown(windowTrades, 'setup').filter(r => r.key !== 'Bez setupu').map(r => ({ kind: 'setup' as const, label: r.key, net: r.net, trades: r.trades })),
  ].filter(r => r.trades >= BRIEFING_WEAK_MIN_TRADES && r.net < 0).sort((a, b) => a.net - b.net);

  // Dnes zatím.
  const todayDecisions = collapseCopies(todayRaw);
  return {
    today,
    rules,
    lastDay,
    watch: {
      pattern: top ? { ...top, days: kindDays.get(top.kind)?.size ?? 0 } : null,
      weakSpot: weakRows[0] ?? null,
      windowDays: windowSet.size,
    },
    todaySoFar: {
      trades: todayDecisions.length,
      net: todayDecisions.reduce((s, t) => s + (t.pnl || 0), 0),
      wins: todayDecisions.filter(isWinTrade).length,
      losses: todayDecisions.filter(isLossTrade).length,
      lossStreak: lossStreakAtEnd(todayDecisions),
      ruleChecks: todayRaw.length ? checkDayAgainstRules(todayRaw, allRules) : [],
    },
  };
}
