/**
 * Cíle měsíce (inspirace: cíle v TradeZella, procesní cíle v Edgewonk).
 * Čistě analytické a zobrazovací — nic tady neblokuje ani neautorizuje příkaz.
 * Kopie téhož obchodu na více účtech = jedno rozhodnutí (`collapseCopies`),
 * nevzaté obchody (`executionStatus: 'Missed'`) se nepočítají.
 */
import type { Trade } from '../types';
import { collapseCopies, detectInsights, isOffPlan, riskDaysMap, tradeDay } from './edgeInsights';

export interface MonthlyGoalSettings {
  /** P&L cíl měsíce v $; null = vypnuto. */
  pnlTarget: number | null;
  /** Max. denní ztráta v $ (kladné číslo); null = cíl vypnutý. */
  dailyLossLimit: number | null;
  /** Nejvýš tolik obchodů za den; null = cíl vypnutý. */
  maxTradesPerDay: number | null;
  /** Cílový podíl obchodů podle plánu v %; null = cíl vypnutý. */
  planPct: number | null;
  /** Dny bez rizikového vzorce (revenge, tilt, overtrading…). */
  cleanDays: boolean;
}

/** Bez nastavení jen cíl z dat (dny bez rizikového vzorce). Částky a limity si trader zadá sám:
 *  vymyšlené výchozí hodnoty by ukazovaly „pod tempem“ proti číslům, která nikdy nezadal. */
export const DEFAULT_MONTHLY_GOALS: MonthlyGoalSettings = {
  pnlTarget: null,
  dailyLossLimit: null,
  maxTradesPerDay: null,
  planPct: null,
  cleanDays: true,
};

/** Předvyplněné hodnoty, když trader cíl ve formuláři zapne. */
export const GOAL_FALLBACKS = { pnlTarget: 2000, dailyLossLimit: 500, maxTradesPerDay: 5, planPct: 80 } as const;

export const monthlyGoalsKey = (scope: string) => `alphatrade:monthly-goals:v1:${scope}`;

const posNum = (v: unknown, max: number): number | null | undefined => {
  if (v === null) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return undefined;
  return Math.min(max, v);
};

/** Bezpečné načtení uložených hodnot; cokoli neplatného spadne na výchozí hodnotu. */
export function parseMonthlyGoals(raw: unknown): MonthlyGoalSettings {
  const out = { ...DEFAULT_MONTHLY_GOALS };
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  const pick = <K extends 'pnlTarget' | 'dailyLossLimit' | 'maxTradesPerDay' | 'planPct'>(k: K, max: number) => {
    const v = posNum(r[k], max);
    if (v !== undefined) out[k] = v;
  };
  pick('pnlTarget', 1e9);
  pick('dailyLossLimit', 1e9);
  pick('maxTradesPerDay', 1000);
  pick('planPct', 100);
  if (out.maxTradesPerDay !== null) out.maxTradesPerDay = Math.max(1, Math.round(out.maxTradesPerDay));
  if (typeof r.cleanDays === 'boolean') out.cleanDays = r.cleanDays;
  return out;
}

export function loadMonthlyGoals(scope: string): MonthlyGoalSettings {
  try { return parseMonthlyGoals(JSON.parse(localStorage.getItem(monthlyGoalsKey(scope)) ?? 'null')); }
  catch { return { ...DEFAULT_MONTHLY_GOALS }; }
}

export function saveMonthlyGoals(scope: string, settings: MonthlyGoalSettings): void {
  try { localStorage.setItem(monthlyGoalsKey(scope), JSON.stringify(settings)); } catch { /* soukromý režim / kvóta */ }
}

// ── Kalendář ────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0');
export const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Obchodní dny (po–pá) měsíce `month` (YYYY-MM). */
export function weekdaysOfMonth(month: string): string[] {
  const [y, m] = month.split('-').map(Number);
  const out: string[] = [];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  for (let d = 1; d <= last; d++) {
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(`${month}-${pad(d)}`);
  }
  return out;
}

// ── Výpočet ─────────────────────────────────────────────────────────────────

export interface PnlGoal {
  target: number;
  net: number;
  /** 0–1 (záporný výsledek = 0). */
  progress: number;
  /** Kolik by mělo být podle uplynulých obchodních dní. */
  expected: number;
  onPace: boolean;
  reached: boolean;
  /** Obchodní dny (po–pá) do konce měsíce včetně dneška. */
  remainingDays: number;
  /** Kolik je potřeba průměrně za zbývající obchodní den (0 = splněno). */
  neededPerDay: number;
  totalDays: number;
  elapsedDays: number;
}

export type ProcessGoalId = 'daily_loss' | 'clean_days' | 'max_trades' | 'plan';

export interface ProcessGoal {
  id: ProcessGoalId;
  label: string;
  /** Krátký popis cíle s nastavenou hodnotou. */
  rule: string;
  /** Splněno (dny nebo obchody). */
  kept: number;
  /** Ze kolika (dny nebo obchody). */
  total: number;
  /** 0–1. */
  progress: number;
  /** Cílový podíl 0–1 (u denních cílů 1 = každý den). */
  goal: number;
  met: boolean;
  unit: 'dny' | 'obchody';
  /** Dny / obchody, které cíl porušily (pro tooltip). */
  missed: string[];
}

export interface MonthlyGoalsResult {
  month: string;
  trades: number;
  tradingDays: number;
  net: number;
  pnl: PnlGoal | null;
  process: ProcessGoal[];
}

const daysWord = (n: number) => n === 1 ? 'den' : n >= 2 && n <= 4 ? 'dny' : 'dní';
export { daysWord };

/**
 * Spočítá cíle měsíce `month` (YYYY-MM) k okamžiku `now`.
 * Rizikové vzorce se hledají nad celou historií (potřebují průměry), do cíle se
 * počítají jen dny daného měsíce.
 */
export function computeMonthlyGoals(trades: readonly Trade[], settings: MonthlyGoalSettings, month: string, now: Date = new Date()): MonthlyGoalsResult {
  const list = collapseCopies(trades).filter(t => tradeDay(t).slice(0, 7) === month);
  const byDay = new Map<string, Trade[]>();
  for (const t of list) {
    const d = tradeDay(t);
    const arr = byDay.get(d);
    if (arr) arr.push(t); else byDay.set(d, [t]);
  }
  const days = [...byDay.keys()].sort();
  const dayNet = (d: string) => (byDay.get(d) ?? []).reduce((s, t) => s + (t.pnl || 0), 0);
  const net = list.reduce((s, t) => s + (t.pnl || 0), 0);

  // P&L cíl a tempo
  let pnl: PnlGoal | null = null;
  if (settings.pnlTarget && settings.pnlTarget > 0) {
    const target = settings.pnlTarget;
    const weekdays = weekdaysOfMonth(month);
    const today = localDay(now);
    const todayTraded = byDay.has(today);
    // Dnešek se počítá jako uplynulý, jen když se dnes už obchodovalo.
    const elapsed = weekdays.filter(d => d < today || (d === today && todayTraded)).length;
    const remaining = weekdays.filter(d => d > today || (d === today && !todayTraded)).length;
    const expected = weekdays.length ? target * (elapsed / weekdays.length) : target;
    const reached = net >= target;
    pnl = {
      target, net,
      progress: Math.max(0, Math.min(1, net / target)),
      expected,
      onPace: reached || net >= expected,
      reached,
      remainingDays: remaining,
      neededPerDay: reached ? 0 : remaining > 0 ? (target - net) / remaining : target - net,
      totalDays: weekdays.length,
      elapsedDays: elapsed,
    };
  }

  const process: ProcessGoal[] = [];
  const dayGoal = (id: ProcessGoalId, label: string, rule: string, broken: (d: string) => boolean): ProcessGoal => {
    const missed = days.filter(broken);
    const kept = days.length - missed.length;
    return { id, label, rule, kept, total: days.length, progress: days.length ? kept / days.length : 0, goal: 1, met: missed.length === 0, unit: 'dny', missed };
  };

  if (settings.dailyLossLimit && settings.dailyLossLimit > 0) {
    const limit = settings.dailyLossLimit;
    process.push(dayGoal('daily_loss', 'Denní ztráta v limitu', `ztráta za den max. $${Math.round(limit).toLocaleString('en-US')}`, d => dayNet(d) < -limit));
  }
  if (settings.cleanDays) {
    const risk = riskDaysMap(trades, detectInsights(trades));
    process.push(dayGoal('clean_days', 'Dny bez rizikového vzorce', 'bez revenge, tiltu a overtradingu', d => (risk.get(d)?.length ?? 0) > 0));
  }
  if (settings.maxTradesPerDay && settings.maxTradesPerDay > 0) {
    const max = settings.maxTradesPerDay;
    process.push(dayGoal('max_trades', 'Počet obchodů za den', `nejvýš ${max} ${max === 1 ? 'obchod' : max <= 4 ? 'obchody' : 'obchodů'} za den`, d => (byDay.get(d)?.length ?? 0) > max));
  }
  if (settings.planPct && settings.planPct > 0) {
    const goal = Math.min(1, settings.planPct / 100);
    let kept = 0, total = 0;
    const missed: string[] = [];
    for (const t of list) {
      const verdict = followedPlan(t);
      if (verdict === null) continue;
      total++;
      if (verdict) kept++; else missed.push(String(t.id));
    }
    const progress = total ? kept / total : 0;
    process.push({ id: 'plan', label: 'Obchody podle plánu', rule: `aspoň ${Math.round(goal * 100)} % obchodů`, kept, total, progress, goal, met: total > 0 && progress >= goal, unit: 'obchody', missed });
  }

  return { month, trades: list.length, tradingDays: days.length, net, pnl, process };
}

/** Obchod podle plánu podle sdílené definice `isOffPlan` (edgeInsights): true / false, bez údaje null. */
export function followedPlan(t: Trade): boolean | null {
  const off = isOffPlan(t);
  return off === null ? null : !off;
}
