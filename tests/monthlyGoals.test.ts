import { describe, expect, it } from 'vitest';
import type { Trade } from '../types';
import { DEFAULT_MONTHLY_GOALS, computeMonthlyGoals, followedPlan, monthlyGoalsKey, parseMonthlyGoals, weekdaysOfMonth, type MonthlyGoalSettings } from '../lib/monthlyGoals';

let seq = 0;
const trade = (day: string, h: number, m: number, pnl: number, extra: Partial<Trade> = {}): Trade => {
  const [y, mo, d] = day.split('-').map(Number);
  const at = new Date(y, mo - 1, d, h, m).getTime();
  return {
    id: `g${++seq}`, accountId: 'a', signal: 'Setup A', pnl, runUp: 0, drawdown: 0, date: day, direction: 'Long', timestamp: at, entryTime: at,
    duration: '5m', durationMinutes: 5, positionSize: 1, riskAmount: 100, ...extra,
  } as Trade;
};

const only = (patch: Partial<MonthlyGoalSettings>): MonthlyGoalSettings => ({ pnlTarget: null, dailyLossLimit: null, maxTradesPerDay: null, planPct: null, cleanDays: false, ...patch });

describe('nastavení', () => {
  it('klíč s verzí a scope', () => {
    expect(monthlyGoalsKey('live')).toBe('alphatrade:monthly-goals:v1:live');
  });
  it('neplatné hodnoty spadnou na výchozí, null vypíná cíl', () => {
    expect(parseMonthlyGoals(null)).toEqual(DEFAULT_MONTHLY_GOALS);
    const s = parseMonthlyGoals({ pnlTarget: null, dailyLossLimit: -5, maxTradesPerDay: 3.6, planPct: 150, cleanDays: false });
    expect(s.pnlTarget).toBeNull();
    expect(s.dailyLossLimit).toBe(DEFAULT_MONTHLY_GOALS.dailyLossLimit);
    expect(s.maxTradesPerDay).toBe(4);
    expect(s.planPct).toBe(100);
    expect(s.cleanDays).toBe(false);
  });
});

describe('weekdaysOfMonth', () => {
  it('prosinec 2026 má 23 obchodních dní (po–pá)', () => {
    const days = weekdaysOfMonth('2026-12');
    expect(days.length).toBe(23);
    expect(days[0]).toBe('2026-12-01');
    expect(days).not.toContain('2026-12-05'); // sobota
  });
});

describe('P&L cíl a tempo', () => {
  it('pod tempem: potřebná částka na zbývající obchodní den', () => {
    const trades = [trade('2026-12-01', 10, 0, 300), trade('2026-12-02', 10, 0, 100)];
    // 2026-12-03 čtvrtek, dnes ještě bez obchodu → uplynuly 2 dny, zbývá 21
    const r = computeMonthlyGoals(trades, only({ pnlTarget: 2300 }), '2026-12', new Date(2026, 11, 3, 9));
    expect(r.pnl!.elapsedDays).toBe(2);
    expect(r.pnl!.remainingDays).toBe(21);
    expect(r.pnl!.expected).toBeCloseTo(200);
    expect(r.pnl!.onPace).toBe(true);
    expect(r.pnl!.neededPerDay).toBeCloseTo(1900 / 21);
    const slow = computeMonthlyGoals([trade('2026-12-01', 10, 0, 50)], only({ pnlTarget: 2300 }), '2026-12', new Date(2026, 11, 3, 9));
    expect(slow.pnl!.onPace).toBe(false);
  });
  it('vypnutý P&L cíl = null; splněný = 0 na den', () => {
    expect(computeMonthlyGoals([], only({}), '2026-12').pnl).toBeNull();
    const r = computeMonthlyGoals([trade('2026-12-01', 10, 0, 900)], only({ pnlTarget: 500 }), '2026-12', new Date(2026, 11, 2));
    expect(r.pnl!.reached).toBe(true);
    expect(r.pnl!.neededPerDay).toBe(0);
    expect(r.pnl!.progress).toBe(1);
  });
});

describe('procesní cíle', () => {
  it('kopie na víc účtech = jeden obchod, Missed se vynechá, jiný měsíc se nepočítá', () => {
    const trades = [
      trade('2026-12-01', 10, 0, -300, { accountId: 'a' }),
      trade('2026-12-01', 10, 0, -300, { accountId: 'b' }), // kopie → den −600
      trade('2026-12-02', 10, 0, -800, { executionStatus: 'Missed' }),
      trade('2026-12-02', 11, 0, 100),
      trade('2026-11-28', 10, 0, -900),
    ];
    const r = computeMonthlyGoals(trades, only({ dailyLossLimit: 500, maxTradesPerDay: 1 }), '2026-12');
    expect(r.trades).toBe(2);
    expect(r.tradingDays).toBe(2);
    const loss = r.process.find(g => g.id === 'daily_loss')!;
    expect(loss.kept).toBe(1);
    expect(loss.total).toBe(2);
    expect(loss.missed).toEqual(['2026-12-01']);
    expect(loss.met).toBe(false);
    expect(r.process.find(g => g.id === 'max_trades')!.met).toBe(true);
  });
  it('max obchodů za den', () => {
    const trades = [0, 1, 2, 3].map(i => trade('2026-12-01', 10 + i, 0, 10)).concat([trade('2026-12-02', 10, 0, 10)]);
    const g = computeMonthlyGoals(trades, only({ maxTradesPerDay: 3 }), '2026-12').process[0];
    expect(g.kept).toBe(1);
    expect(g.missed).toEqual(['2026-12-01']);
  });
  it('podíl obchodů podle plánu (bez údaje se nepočítá)', () => {
    const trades = [
      trade('2026-12-01', 10, 0, 10, { planAdherence: 'Yes' }),
      trade('2026-12-01', 11, 0, 10, { planAdherence: 'Partial' }),
      trade('2026-12-01', 12, 0, 10, { executionStatus: 'Valid' }),
      trade('2026-12-01', 13, 0, 10),
    ];
    const g = computeMonthlyGoals(trades, only({ planPct: 60 }), '2026-12').process[0];
    expect(g.total).toBe(3);
    expect(g.kept).toBe(2);
    expect(g.met).toBe(true);
    expect(followedPlan(trades[3])).toBeNull();
    // Sdílená definice isOffPlan: isValid === true samo o sobě plán nehodnotí, isValid false je mimo plán.
    expect(followedPlan({ ...trades[3], isValid: true })).toBeNull();
    expect(followedPlan({ ...trades[3], executionStatus: 'Valid', isValid: false })).toBe(false);
  });
  it('dny bez rizikového vzorce: revenge den se nepočítá jako čistý', () => {
    const trades = [
      trade('2026-12-01', 10, 0, -200), trade('2026-12-01', 10, 7, -150), // vstup 2 min po ztrátě → revenge
      trade('2026-12-02', 10, 0, 100),
    ];
    const g = computeMonthlyGoals(trades, only({ cleanDays: true }), '2026-12').process[0];
    expect(g.id).toBe('clean_days');
    expect(g.total).toBe(2);
    expect(g.kept).toBe(1);
    expect(g.missed).toEqual(['2026-12-01']);
  });
});
