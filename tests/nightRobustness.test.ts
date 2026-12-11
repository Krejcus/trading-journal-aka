import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Trade } from '../types';
import {
  behaviorImpact, breakdown, BREAKDOWN_DIMENSIONS, checkDayAgainstRules, cleanStreak, collapseCopies, computeTraderScore, dailySeries,
  detectInsights, excursionAnalysis, executedTrades, flaggedTradeKinds, groupMetrics, periodComparison, personalRules, resultDistribution,
  riskDaysMap, sessionGuard, stopRuleAnalysis, summarizeInsights, timeHeatmap, underwater, yearGrid, type DataRule,
} from '../lib/edgeInsights';
import { continuationsAfterLosses, tradedWeeks, weeklyRecap } from '../lib/weeklyRecap';
import { mistakeCost } from '../lib/mistakeCost';
import { buildReviewQueue } from '../lib/reviewQueue';
import { setupScorecard } from '../lib/setupScorecard';
import { fmtHoldMinutes, holdTimeAnalysis } from '../lib/holdTime';
import { findSimilarTrades, similarMatchLabel } from '../lib/similarTrades';
import {
  BreakdownWidget, DistributionWidget, InsightsFeedWidget, TimeHeatmapWidget, TraderScoreWidget, UnderwaterWidget,
} from '../components/insights/EdgeWidgets';
import {
  DataRulesWidget, ExcursionWidget, PeriodCompareWidget, StopRulesWidget, YearHeatmapWidget,
} from '../components/insights/EdgeWidgets2';
import { WeeklyReviewWidget } from '../components/insights/WeeklyReviewWidget';
import { ReviewQueueWidget } from '../components/insights/ReviewQueueWidget';
import { MistakeCostWidget } from '../components/insights/MistakeCostWidget';
import { SetupScorecardWidget } from '../components/insights/SetupScorecardWidget';
import { HoldTimeWidget } from '../components/insights/HoldTimeWidget';
import SimilarTrades from '../components/insights/SimilarTrades';
import TradeInsightChips from '../components/insights/TradeInsightChips';
import SessionGuardHud from '../components/insights/SessionGuardHud';

/**
 * Odolnost nočních analytik a widgetů na datech, která se liší od ukázky:
 * prázdno, 1–3 obchody, jen výhry/ztráty/BE, chybějící R, čas a štítky,
 * NaN/Infinity, extrémní data, jen nevzaté, kopie na 3 účtech, backtest.
 * Spouští se i s TZ=America/New_York.
 */

const NOW = new Date(2026, 11, 11, 12, 0).getTime();
let seq = 0;
const at = (day: string, h: number, m: number) => { const [y, mo, d] = day.split('-').map(Number); return new Date(y, mo - 1, d, h, m).getTime(); };
const mk = (day: string, h: number, m: number, pnl: number, extra: Partial<Trade> = {}): Trade => {
  const ts = at(day, h, m);
  return {
    id: `r${++seq}`, accountId: 'a', signal: 'Setup A', pnl, runUp: 0, drawdown: 0, date: day, direction: 'Long', instrument: 'MNQ',
    timestamp: ts, entryTime: ts, duration: '5m', durationMinutes: 5, positionSize: 1, riskAmount: 100, ...extra,
  } as Trade;
};
const days = (n: number, from = '2026-12-01') => Array.from({ length: n }, (_, i) => {
  const [y, mo, d] = from.split('-').map(Number);
  const dt = new Date(y, mo - 1, d + i);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
});

const bare = (pnl: number, i: number): Trade => ({ id: `bare${i}`, pnl, date: '2026-12-08', direction: 'Short' } as Trade);

const SETS: Record<string, () => Trade[]> = {
  empty: () => [],
  one: () => [mk('2026-12-08', 15, 30, 120)],
  three: () => [mk('2026-12-08', 15, 30, 120), mk('2026-12-08', 15, 40, -80), mk('2026-12-09', 16, 0, 0, { isBE: true })],
  onlyWins: () => days(12).map((d, i) => mk(d, 15, 30 + i, 50 + i * 10)),
  onlyLosses: () => days(12).flatMap((d, i) => [mk(d, 15, 30, -60 - i), mk(d, 15, 37, -40), mk(d, 15, 44, -30), mk(d, 15, 50, -20)]),
  onlyBE: () => days(12).map(d => mk(d, 15, 30, 0, { isBE: true, outcome: 'BE' } as Partial<Trade>)),
  noRisk: () => days(12).map((d, i) => mk(d, 15, 30, i % 2 ? 80 : -50, { riskAmount: undefined })),
  noTime: () => days(6).map((d, i) => ({ ...mk(d, 15, 30, i % 2 ? 80 : -50), entryTime: undefined, timestamp: undefined, entryDate: undefined } as Trade)),
  bare: () => [bare(100, 1), bare(-50, 2), bare(0, 3)],
  noTags: () => days(10).map((d, i) => mk(d, 15, 30, i % 3 ? 70 : -90, { signal: undefined, tags: undefined, mistakes: undefined, emotions: undefined })),
  nullTags: () => days(10).map((d, i) => mk(d, 15, 30, i % 3 ? 70 : -90, { signal: null, tags: null, mistakes: null, emotions: null, invalidReasons: null } as unknown as Partial<Trade>)),
  dirtyTags: () => days(10).map((d, i) => mk(d, 15, 30, i % 3 ? 70 : -90, { signal: '  ', tags: [null, '', ' ORB '], mistakes: [null, 'FOMO', 'FOMO'], emotions: [7, ''], invalidReasons: [undefined] } as unknown as Partial<Trade>)),
  zeroDuration: () => days(10).map((d, i) => mk(d, 15, 30, i % 2 ? 70 : -90, { durationMinutes: i % 2 ? 0 : (undefined as unknown as number) })),
  nanInf: () => [
    mk('2026-12-08', 15, 0, NaN), mk('2026-12-08', 15, 10, Infinity), mk('2026-12-08', 15, 20, -Infinity),
    mk('2026-12-08', 15, 30, 100, { riskAmount: NaN }), mk('2026-12-08', 15, 40, -100, { riskAmount: Infinity }),
    mk('2026-12-08', 15, 50, 50, { riskAmount: 0 }), mk('2026-12-08', 16, 0, 40, { durationMinutes: NaN, mfeR: NaN, maeR: Infinity } as Partial<Trade>),
  ],
  extremeDates: () => [mk('1970-01-02', 15, 0, 100), mk('1999-12-31', 15, 0, -50), mk('2099-06-15', 15, 0, 80), mk('2026-12-08', 15, 0, -20)],
  onlyMissed: () => days(8).map((d, i) => mk(d, 15, 30, i % 2 ? 100 : -100, { executionStatus: 'Missed' })),
  copies3: () => days(10).flatMap((d, i) => ['a', 'b', 'c'].map(acc => mk(d, 15, 30, i % 3 ? 90 : -60, { accountId: acc, positionSize: 1 }))),
  backtest: () => days(10).map((d, i) => mk(d, 15, 30 + i, i % 2 ? 120 : -70, { backtestRunId: 'run1', mfeR: 2, maeR: 0.5 } as Partial<Trade>)),
  richMixed: () => days(14).flatMap((d, i) => [
    mk(d, 15, 30, -100, { mistakes: ['FOMO'], emotions: ['Strach'], mfeR: 0.5, maeR: 1 } as Partial<Trade>),
    mk(d, 15, 37, i % 2 ? 150 : -120, { positionSize: 3, mfeR: 3, maeR: 0.3, planAdherence: 'No' } as Partial<Trade>),
    mk(d, 15, 45, -80), mk(d, 15, 52, -60), mk(d, 16, 0, 400),
  ]),
};

/** Najde nekonečná/NaN čísla ve výsledku. Dokumentované sentinely (PF ∞, t-stat ±∞, okraje košů) jsou povolené. */
const ALLOWED = new Set(['profitFactor', 'tStat', 'max', 'from', 'to']);
function badNumbers(value: unknown, path = '$', out: string[] = [], seen = new Set<unknown>()): string[] {
  if (typeof value === 'number') { if (!Number.isFinite(value)) out.push(`${path}=${value}`); return out; }
  if (!value || typeof value !== 'object' || seen.has(value)) return out;
  seen.add(value);
  if (value instanceof Map) { for (const [k, v] of value) badNumbers(v, `${path}[${String(k)}]`, out, seen); return out; }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === 'trade' || k === 'trades' && Array.isArray(v)) continue; // vstupní obchody (mohou nést NaN z dat)
    if (ALLOWED.has(k)) continue;
    badNumbers(v, `${path}.${k}`, out, seen);
  }
  return out;
}

const RULES: DataRule[] = [
  { id: 'stop-streak', tone: 'stop', text: 'Po 2 ztrátách konec.', evidence: '', limit: 2 },
  { id: 'stop-count', tone: 'stop', text: 'Nejvýš 3 obchody.', evidence: '', limit: 3 },
];

function runAll(trades: Trade[]) {
  const insights = detectInsights(trades);
  const stop = stopRuleAnalysis(trades);
  const out: Record<string, unknown> = {
    executed: executedTrades(trades).length,
    collapsed: collapseCopies(trades).length,
    metrics: groupMetrics(collapseCopies(trades)),
    daily: dailySeries(trades).map(d => ({ day: d.day, net: d.net })),
    score: computeTraderScore(trades),
    insights,
    clean: cleanStreak(trades, insights),
    flagged: flaggedTradeKinds(insights),
    riskDays: riskDaysMap(trades, insights),
    summary: summarizeInsights(insights),
    impact: behaviorImpact(insights, trades),
    breakdowns: BREAKDOWN_DIMENSIONS.map(d => breakdown(trades, d.id)),
    heat: timeHeatmap(trades),
    under: underwater(trades, 50_000),
    dist: [resultDistribution(trades), resultDistribution(trades, 'R'), resultDistribution(trades, 'USD')],
    stop,
    year: yearGrid(trades, '2026-12-11'),
    guard: sessionGuard(trades, stop, { dailyLoss: 500, dailyTarget: 300 }),
    excursion: excursionAnalysis(trades),
    period: periodComparison(trades, 7, NOW),
    rules: personalRules(trades),
    dayCheck: checkDayAgainstRules(trades, RULES),
    dayCheckOwn: checkDayAgainstRules(trades, personalRules(trades)),
    weeks: tradedWeeks(trades),
    recap: weeklyRecap(trades),
    recapFixed: weeklyRecap(trades, '2026-12-07'),
    cont: continuationsAfterLosses(collapseCopies(trades)),
    mistakes: mistakeCost(trades),
    queueWeek: buildReviewQueue(trades, { period: 'week', now: NOW }),
    queueMonth: buildReviewQueue(trades, { period: '30d', now: NOW }),
    scorecard: setupScorecard(trades),
    hold: holdTimeAnalysis(trades),
    similar: trades.slice(0, 3).map(t => {
      const r = findSimilarTrades(t, trades);
      return { ...r, labels: r.top.map(m => similarMatchLabel(m, r.criteria)) };
    }),
  };
  return out;
}

const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

describe(`noční analytiky — okrajová data (TZ ${TZ})`, () => {
  for (const [name, make] of Object.entries(SETS)) {
    it(`${name}: nespadne a nevrací NaN/Infinity`, () => {
      const trades = make();
      const res = runAll(trades);
      expect(badNumbers(res)).toEqual([]);
      // Pole obchodů se nemění na místě.
      expect(trades).toEqual(make().map((t, i) => ({ ...t, id: trades[i].id })));
    });
  }

  it('prázdná data vrací prázdný / neutrální stav', () => {
    const r = runAll([]) as Record<string, any>;
    expect(r.executed).toBe(0);
    expect(r.insights).toEqual([]);
    expect(r.score.total).toBeNull();
    expect(r.metrics.winRate).toBeNull();
    expect(r.metrics.profitFactor).toBeNull();
    expect(r.riskDays.size).toBe(0);
    expect(r.recap).toBeNull();
    expect(r.mistakes.totalTrades).toBe(0);
    expect(r.queueWeek.items).toEqual([]);
    expect(r.scorecard).toEqual([]);
    expect(r.hold.sample).toBe(0);
    expect(r.hold.verdict).toBeNull();
    expect(r.rules).toEqual([]);
    expect(r.dayCheck.every((c: any) => c.kept)).toBe(true);
    expect(r.under.points).toEqual([]);
    expect(r.dist.every((d: any) => d.buckets.length === 0)).toBe(true);
    expect(r.guard.level).toBe('ok');
    expect(r.period.current.metrics.trades).toBe(0);
  });

  it('jen nevzaté obchody = jako prázdno', () => {
    const r = runAll(SETS.onlyMissed()) as Record<string, any>;
    expect(r.executed).toBe(0);
    expect(r.recap).toBeNull();
    expect(r.mistakes.totalTrades).toBe(0);
    expect(r.scorecard).toEqual([]);
    expect(r.hold.sample).toBe(0);
    expect(r.queueMonth.items).toEqual([]);
  });

  it('samé BE: žádné výhry/ztráty, WR null, žádný postřeh', () => {
    const r = runAll(SETS.onlyBE()) as Record<string, any>;
    expect(r.metrics.wins + r.metrics.losses).toBe(0);
    expect(r.metrics.winRate).toBeNull();
    expect(r.insights).toEqual([]);
    expect(r.hold.verdict).toBeNull();
  });

  it('NaN/Infinity v P&L se do statistik nedostane', () => {
    const r = runAll(SETS.nanInf()) as Record<string, any>;
    expect(Number.isFinite(r.metrics.net)).toBe(true);
    expect(r.metrics.rCoverage).toBe(1); // jen platné riskAmount (obchod +40)
    expect(r.mistakes.totalTrades).toBe(r.collapsed);
  });

  it('kopie na 3 účtech = jedno rozhodnutí', () => {
    const r = runAll(SETS.copies3()) as Record<string, any>;
    expect(r.collapsed).toBe(10);
    expect(r.mistakes.totalTrades).toBe(10);
    expect(r.scorecard[0].trades).toBe(10);
  });

  it('obchod bez času má podobné obchody bez časového kritéria', () => {
    const list = SETS.noTime();
    const res = findSimilarTrades(list[0], list);
    expect(res.criteria).not.toContain('time');
  });

  it('obchody bez času: neslučují se mezi účty a nemají vymyšlenou hodinu ani den', () => {
    const untimed = ['2026-12-01', '2026-12-02', '2026-12-03'].flatMap((d, i) => [
      { id: `u${i}`, accountId: 'a', pnl: 50, date: d, direction: 'Long', instrument: 'MNQ' },
      { id: `v${i}`, accountId: 'b', pnl: -30, date: d, direction: 'Long', instrument: 'MNQ' },
    ] as Trade[]);
    expect(collapseCopies(untimed)).toHaveLength(6);
    expect(breakdown(untimed, 'hour').map(r => r.key)).toEqual(['Neznámá']);
    expect(breakdown(untimed, 'weekday').map(r => r.key)).toEqual(['Úterý', 'Středa', 'Čtvrtek']);
    expect(timeHeatmap(untimed).cells).toEqual([]);
    expect(dailySeries(untimed).map(d => d.day)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    // Pravidla z dat nenabídnou „Mezi NaN:00…“.
    const many = days(12).flatMap((d, i) => [{ id: `m${i}`, accountId: 'a', pnl: -40, date: d, direction: 'Long' } as Trade]);
    expect(personalRules(many).map(r => r.text).join(' ')).not.toMatch(/NaN|Neznám/);
  });

  it('štítky s null a duplicitami: obchod se ve skupině počítá jednou', () => {
    const r = runAll(SETS.dirtyTags()) as Record<string, any>;
    const mistakeRows = r.breakdowns[BREAKDOWN_DIMENSIONS.findIndex(d => d.id === 'mistake')];
    expect(mistakeRows.map((x: any) => [x.key, x.trades])).toEqual([['FOMO', 10]]);
    // Setup je všude jen `signal` (štítky nejsou setup) — recap i scorecard se shodnou.
    expect(r.recap.setups.map((x: any) => x.key)).toEqual(['Bez setupu']);
    expect(r.scorecard.map((x: any) => x.setup)).toEqual(['Bez setupu']);
  });

  it('podobné obchody: obchod bez času nevyřadí jiné obchody téhož dne jako „kopie“', () => {
    const a = { id: 'p1', accountId: 'a', pnl: 50, date: '2026-12-01', direction: 'Long', instrument: 'MNQ', signal: 'ORB' } as Trade;
    const others = [1, 2, 3].map(i => ({ ...a, id: `p${i + 1}`, accountId: `x${i}` }));
    expect(findSimilarTrades(a, [a, ...others]).matches).toHaveLength(3);
  });

  it('fmtHoldMinutes zvládne okraje', () => {
    expect(fmtHoldMinutes(null)).toBe('–');
    expect(fmtHoldMinutes(NaN)).toBe('–');
    expect(fmtHoldMinutes(Infinity)).toBe('–');
    expect(fmtHoldMinutes(0)).toBe('1 s');
  });
});

// ── Render widgetů ───────────────────────────────────────────────────────────

const h = React.createElement;
const noop = () => {};
type W = { name: string; render: (trades: Trade[]) => React.ReactElement };
const WIDGETS: W[] = [
  { name: 'TraderScore', render: t => h(TraderScoreWidget, { trades: t, theme: 'dark' }) },
  { name: 'InsightsFeed', render: t => h(InsightsFeedWidget, { trades: t, theme: 'dark', onOpenTrade: noop }) },
  { name: 'Breakdown', render: t => h(BreakdownWidget, { trades: t, theme: 'light' }) },
  { name: 'TimeHeatmap', render: t => h(TimeHeatmapWidget, { trades: t, theme: 'dark' }) },
  { name: 'Underwater', render: t => h(UnderwaterWidget, { trades: t, theme: 'dark', initialBalance: 50_000 }) },
  { name: 'Distribution', render: t => h(DistributionWidget, { trades: t, theme: 'dark' }) },
  { name: 'StopRules', render: t => h(StopRulesWidget, { trades: t, theme: 'dark' }) },
  { name: 'YearHeatmap', render: t => h(YearHeatmapWidget, { trades: t, theme: 'dark', endDay: '2026-12-11' }) },
  { name: 'Excursion', render: t => h(ExcursionWidget, { trades: t, theme: 'dark', onOpenTrade: noop }) },
  { name: 'PeriodCompare', render: t => h(PeriodCompareWidget, { trades: t, theme: 'dark' }) },
  { name: 'DataRules', render: t => h(DataRulesWidget, { trades: t, theme: 'light' }) },
  { name: 'WeeklyReview', render: t => h(WeeklyReviewWidget, { trades: t, theme: 'dark' }) },
  { name: 'ReviewQueue', render: t => h(ReviewQueueWidget, { trades: t, theme: 'dark', onOpenTrade: noop }) },
  { name: 'MistakeCost', render: t => h(MistakeCostWidget, { trades: t, theme: 'dark', onFilter: noop }) },
  { name: 'SetupScorecard', render: t => h(SetupScorecardWidget, { trades: t, theme: 'light', onFilter: noop }) },
  { name: 'HoldTime', render: t => h(HoldTimeWidget, { trades: t, theme: 'dark' }) },
  { name: 'SessionGuardHud', render: t => h(SessionGuardHud, { todayTrades: t, historyTrades: t }) },
];
const TRADE_WIDGETS = [
  { name: 'SimilarTrades', render: (trade: Trade, all: Trade[]) => h(SimilarTrades, { trade, allTrades: all, labelCls: 'x' }) },
  { name: 'TradeInsightChips', render: (trade: Trade, all: Trade[]) => h(TradeInsightChips, { trade, allTrades: all, labelCls: 'x' }) },
];

const CZECH = /[áčďéěíňóřšťúůýž]/i;
const BAD_TEXT = /NaN|Infinity|undefined|\[object/;

describe(`noční widgety — render (TZ ${TZ})`, () => {
  for (const w of WIDGETS) {
    it(`${w.name}: prázdný stav má český text`, () => {
      const html = renderToStaticMarkup(w.render([]));
      const text = html.replace(/<[^>]+>/g, ' ');
      expect(text).not.toMatch(BAD_TEXT);
      expect(text).toMatch(CZECH);
    });
    for (const name of Object.keys(SETS)) {
      it(`${w.name}: ${name} se vyrenderuje bez NaN`, () => {
        const html = renderToStaticMarkup(w.render(SETS[name]()));
        expect(html.replace(/<[^>]+>/g, ' ')).not.toMatch(BAD_TEXT);
      });
    }
  }
  for (const w of TRADE_WIDGETS) {
    for (const name of Object.keys(SETS)) {
      it(`${w.name}: ${name}`, () => {
        const all = SETS[name]();
        const trade = all[0] ?? mk('2026-12-08', 15, 0, 10);
        const html = renderToStaticMarkup(w.render(trade, all));
        expect(html.replace(/<[^>]+>/g, ' ')).not.toMatch(BAD_TEXT);
      });
    }
  }
});
