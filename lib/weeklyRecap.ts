import type { Trade } from '../types';
import {
  collapseCopies, dailySeries, detectInsights, entryMs, groupMetrics, isLossTrade, summarizeInsights, tradeDay,
  type GroupMetrics, type InsightSummary,
} from './edgeInsights';

/**
 * Týdenní recap pro dashboard widget „Týdenní review“ (samostatné od lib/weeklyReview.ts,
 * které slouží stránce týdenního review v Historii) — čistě zobrazovací rekap týdne (po–ne) z obchodů deníku.
 * Kopie téhož obchodu na více účtech se počítají jako jedno rozhodnutí
 * (`collapseCopies`). Nic nečte brokera ani neřídí obchodování.
 */

export const WEEK_DAY_LABELS = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'] as const;

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseDay = (day: string) => { const [y, m, d] = day.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };

export function shiftDay(day: string, delta: number): string {
  const d = parseDay(day);
  return isoDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta));
}

/** Pondělí týdne, do kterého den patří (YYYY-MM-DD). */
export function weekStart(day: string): string {
  const d = parseDay(day);
  return shiftDay(isoDay(d), -((d.getDay() + 6) % 7));
}

export const shiftWeek = (monday: string, weeks: number) => shiftDay(monday, weeks * 7);

/** Klíč setupu: `signal`, jinak štítky (`tags`), jinak „Bez setupu“. */
export function setupKeys(t: Trade): string[] {
  const signal = typeof t.signal === 'string' ? t.signal.trim() : '';
  if (signal) return [signal];
  // Štítky z DB mohou obsahovat null / ne-řetězce — ty se přeskočí.
  const tags = (Array.isArray(t.tags) ? t.tags : []).map(s => (typeof s === 'string' ? s.trim() : '')).filter(Boolean);
  return tags.length ? [...new Set(tags)] : [NO_SETUP];
}
export const NO_SETUP = 'Bez setupu';

export interface WeekDayBar { day: string; label: string; net: number; trades: number }
export interface SetupResult { key: string; net: number; trades: number }
export interface WeekTip { tone: 'avoid' | 'stop' | 'focus' | 'keep'; text: string }

export interface WeekSnapshot {
  monday: string;
  sunday: string;
  metrics: GroupMetrics;
  tradingDays: number;
}

export interface WeeklyRecap extends WeekSnapshot {
  days: WeekDayBar[];
  bestDay: WeekDayBar | null;
  worstDay: WeekDayBar | null;
  bestSetup: SetupResult | null;
  worstSetup: SetupResult | null;
  setups: SetupResult[];
  patterns: InsightSummary[];
  /** Průměr předchozích 4 kalendářních týdnů, ve kterých se obchodovalo (null = žádný). */
  baseline: { weeks: number; net: number; trades: number; winRate: number | null; avgR: number | null } | null;
  /** Kolikrát se po 2+ ztrátách v řadě (týž den) obchodovalo dál a s jakým výsledkem. */
  afterLossStreak: { count: number; net: number };
  tips: WeekTip[];
}

/** Pondělky týdnů, ve kterých je aspoň jeden vzatý obchod, vzestupně. */
export function tradedWeeks(trades: readonly Trade[]): string[] {
  // Pondělí se počítá jednou za den (ne za každý obchod) — výsledek stejný.
  const days = new Set(collapseCopies(trades).map(tradeDay));
  return [...new Set([...days].map(weekStart))].sort();
}

const inWeek = (monday: string) => {
  const sunday = shiftDay(monday, 6);
  return (t: Trade) => { const d = tradeDay(t); return d >= monday && d <= sunday; };
};

function snapshot(collapsed: readonly Trade[], monday: string): WeekSnapshot & { list: Trade[] } {
  const list = collapsed.filter(inWeek(monday));
  return { monday, sunday: shiftDay(monday, 6), metrics: groupMetrics(list), tradingDays: new Set(list.map(tradeDay)).size, list };
}

/** Pokračování po 2+ ztrátách v řadě v rámci jednoho dne (rozhodnutí, ne kopie). */
export function continuationsAfterLosses(list: readonly Trade[], streak = 2): { count: number; net: number } {
  let count = 0, net = 0;
  const byDay = new Map<string, Trade[]>();
  for (const t of list) { const d = tradeDay(t); const g = byDay.get(d); if (g) g.push(t); else byDay.set(d, [t]); }
  for (const dayTrades of byDay.values()) {
    const ordered = [...dayTrades].sort((a, b) => entryMs(a) - entryMs(b));
    let losses = 0;
    for (const t of ordered) {
      if (losses >= streak) { count += 1; net += t.pnl || 0; }
      losses = isLossTrade(t) ? losses + 1 : 0;
    }
  }
  return { count, net };
}

const money = (n: number) => `${n >= 0 ? '+' : '−'}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
const times = (n: number) => `${n}×`;

/**
 * Review zvoleného týdne. `monday` = pondělí týdne; bez něj poslední týden s obchody.
 * Rizikové vzorce se hledají na celé historii (kvůli průměrům), do týdne se počítají podle dne.
 */
export function weeklyRecap(trades: readonly Trade[], monday?: string): WeeklyRecap | null {
  const collapsed = collapseCopies(trades);
  const weeks = tradedWeeks(trades);
  const week = monday ? weekStart(monday) : weeks[weeks.length - 1];
  if (!week) return null;
  const cur = snapshot(collapsed, week);

  const series = dailySeries(cur.list);
  const days: WeekDayBar[] = WEEK_DAY_LABELS.map((label, i) => {
    const day = shiftDay(week, i);
    const s = series.find(x => x.day === day);
    return { day, label, net: s?.net ?? 0, trades: s?.trades.length ?? 0 };
  });
  const traded = days.filter(d => d.trades > 0);
  const bestDay = traded.length ? traded.reduce((a, b) => (b.net > a.net ? b : a)) : null;
  const worstDay = traded.length > 1 ? traded.reduce((a, b) => (b.net < a.net ? b : a)) : null;

  const setupMap = new Map<string, SetupResult>();
  for (const t of cur.list) {
    for (const key of setupKeys(t)) {
      const s = setupMap.get(key) ?? { key, net: 0, trades: 0 };
      s.net += t.pnl || 0; s.trades += 1;
      setupMap.set(key, s);
    }
  }
  const setups = [...setupMap.values()].sort((a, b) => b.net - a.net);
  const named = setups.filter(s => s.key !== NO_SETUP);
  const bestSetup = named.find(s => s.net > 0) ?? null;
  const worstCandidate = named.length ? named[named.length - 1] : null;
  const worstSetup = worstCandidate && worstCandidate.net < 0 ? worstCandidate : null;

  const weekInsights = detectInsights(trades).filter(i => i.day >= week && i.day <= cur.sunday);
  const patterns = summarizeInsights(weekInsights);

  const prev = [1, 2, 3, 4].map(n => snapshot(collapsed, shiftWeek(week, -n))).filter(s => s.metrics.trades > 0);
  const avgOf = (vals: Array<number | null>) => { const v = vals.filter((x): x is number => x !== null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const baseline = prev.length ? {
    weeks: prev.length,
    net: prev.reduce((a, s) => a + s.metrics.net, 0) / prev.length,
    trades: prev.reduce((a, s) => a + s.metrics.trades, 0) / prev.length,
    winRate: avgOf(prev.map(s => s.metrics.winRate)),
    avgR: avgOf(prev.map(s => s.metrics.avgR)),
  } : null;

  const afterLossStreak = continuationsAfterLosses(cur.list);

  const tips: WeekTip[] = [];
  if (worstSetup) tips.push({ tone: 'avoid', text: `Nejvíc ti bral setup ${worstSetup.key} (${money(worstSetup.net)} za ${worstSetup.trades} obch.) – zvaž ho vynechat nebo zmenšit.` });
  if (afterLossStreak.count > 0 && afterLossStreak.net <= 0) tips.push({ tone: 'stop', text: `Po 2 ztrátách v řadě jsi pokračoval ${times(afterLossStreak.count)} (${money(afterLossStreak.net)}) – po druhé ztrátě dne skonči.` });
  const costly = patterns.find(p => p.impact < 0);
  if (costly) tips.push({ tone: 'stop', text: `Nejdražší vzorec: ${costly.title} ${times(costly.count)} (${money(costly.impact)}) – hlídej ho jako první.` });
  if (baseline && cur.metrics.trades > baseline.trades * 1.5 && cur.metrics.net < baseline.net) tips.push({ tone: 'stop', text: `Obchodů bylo ${cur.metrics.trades} proti průměru ${Math.round(baseline.trades)} a výsledek horší – zkus méně, ale vybraněji.` });
  if (bestSetup && tips.length < 3) tips.push({ tone: 'focus', text: `Nejlíp ti šel ${bestSetup.key} (${money(bestSetup.net)}) – dej mu přednost.` });
  if (!tips.length) tips.push({ tone: 'keep', text: 'Čistý týden bez výrazných chyb – drž stejný proces.' });

  const { list: _list, ...snap } = cur;
  return { ...snap, days, bestDay, worstDay, bestSetup, worstSetup, setups, patterns, baseline, afterLossStreak, tips: tips.slice(0, 3) };
}
