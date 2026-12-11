import { describe, expect, it } from 'vitest';
import type { Trade } from '../types';
import {
  behaviorImpact, breakdown, checkDayAgainstRules, isOffPlan, cleanStreak, collapseCopies, computeTraderScore, dailySeries, detectInsights, excursionAnalysis, executedTrades, flaggedTradeKinds, groupMetrics, periodComparison, personalRules, resultDistribution, riskDaysMap,
  sessionGuard, stopRuleAnalysis, summarizeInsights, timeHeatmap, underwater, yearGrid, TRADER_SCORE_MIN_SAMPLE,
} from '../lib/edgeInsights';

let seq = 0;
/** Obchod se vstupem v místním čase daného dne (h:m), délkou v minutách. */
const trade = (day: string, h: number, m: number, pnl: number, extra: Partial<Trade> = {}): Trade => {
  const [y, mo, d] = day.split('-').map(Number);
  const at = new Date(y, mo - 1, d, h, m).getTime();
  return {
    id: `t${++seq}`, accountId: 'a', signal: 'Setup A', pnl, runUp: 0, drawdown: 0, date: day, direction: 'Long', timestamp: at, entryTime: at,
    duration: '5m', durationMinutes: 5, positionSize: 2, riskAmount: 100, ...extra,
  } as Trade;
};

describe('groupMetrics', () => {
  it('počítá WR bez BE, PF, průměry a R', () => {
    const m = groupMetrics([trade('2026-12-01', 15, 0, 200), trade('2026-12-01', 15, 30, -100), trade('2026-12-01', 16, 0, 0)]);
    expect(m.trades).toBe(3);
    expect(m.breakEven).toBe(1);
    expect(m.winRate).toBe(50);
    expect(m.profitFactor).toBe(2);
    expect(m.net).toBe(100);
    expect(m.avgR).toBeCloseTo(1 / 3);
    expect(m.rCoverage).toBe(3);
  });
  it('PF je Infinity bez ztrát a null bez obchodů', () => {
    expect(groupMetrics([trade('2026-12-01', 15, 0, 50)]).profitFactor).toBe(Infinity);
    expect(groupMetrics([]).profitFactor).toBeNull();
  });
});

describe('executedTrades', () => {
  it('vynechá nevzaté obchody a řadí podle vstupu', () => {
    const late = trade('2026-12-02', 10, 0, 10);
    const early = trade('2026-12-01', 10, 0, 10);
    const missed = trade('2026-12-01', 9, 0, 500, { executionStatus: 'Missed' });
    expect(executedTrades([late, missed, early]).map(t => t.id)).toEqual([early.id, late.id]);
  });
});

describe('detectInsights', () => {
  it('najde revenge vstup a navýšení po ztrátě', () => {
    const loss = trade('2026-12-01', 15, 0, -200, { durationMinutes: 5 });
    const revenge = trade('2026-12-01', 15, 7, -300, { positionSize: 4 });
    const insights = detectInsights([loss, revenge]);
    const kinds = insights.map(i => i.kind).sort();
    expect(kinds).toEqual(['revenge', 'size_up_after_loss']);
    expect(insights.find(i => i.kind === 'revenge')!.impact).toBe(-300);
  });
  it('vstup dlouho po ztrátě není revenge', () => {
    const insights = detectInsights([trade('2026-12-01', 15, 0, -200), trade('2026-12-01', 16, 0, 100)]);
    expect(insights.some(i => i.kind === 'revenge')).toBe(false);
  });
  it('najde tilt (3 ztráty a obchoduje dál) a green-to-red', () => {
    const day = [
      trade('2026-12-03', 15, 0, 400),
      trade('2026-12-03', 15, 30, -150), trade('2026-12-03', 16, 0, -150), trade('2026-12-03', 16, 30, -150),
      trade('2026-12-03', 17, 0, -100),
    ];
    const insights = detectInsights(day);
    const tilt = insights.find(i => i.kind === 'tilt_session')!;
    expect(tilt.tradeIds).toEqual([day[4].id]);
    expect(tilt.impact).toBe(-100);
    const g2r = insights.find(i => i.kind === 'green_to_red')!;
    expect(g2r.impact).toBe(-(400 - -150));
  });
  it('overtrading proti průměru předchozích dnů', () => {
    const trades: Trade[] = [];
    for (let d = 1; d <= 6; d++) trades.push(trade(`2026-11-0${d}`, 15, 0, 50), trade(`2026-11-0${d}`, 16, 0, 50));
    for (let k = 0; k < 6; k++) trades.push(trade('2026-11-09', 14 + k, 0, -20));
    const o = detectInsights(trades).filter(i => i.kind === 'overtrading_day');
    expect(o).toHaveLength(1);
    expect(o[0].day).toBe('2026-11-09');
  });
  it('kopie na dvou účtech nejsou série: tilt se nehledá napříč účty a stejný postřeh se sloučí', () => {
    const a = [trade('2026-12-04', 15, 0, -100, { accountId: 'A' }), trade('2026-12-04', 15, 7, -120, { accountId: 'A', positionSize: 2 })];
    const b = [trade('2026-12-04', 15, 0, -200, { accountId: 'B' }), trade('2026-12-04', 15, 7, -240, { accountId: 'B', positionSize: 2 })];
    const insights = detectInsights([...a, ...b]);
    expect(insights.some(i => i.kind === 'tilt_session')).toBe(false);
    const revenge = insights.filter(i => i.kind === 'revenge');
    expect(revenge).toHaveLength(1);
    expect(revenge[0].impact).toBe(-360);
    expect(revenge[0].tradeIds).toEqual([a[1].id, b[1].id]);
    expect(revenge[0].detail).toContain('Na 2 účtech');
    expect(behaviorImpact(insights, [...a, ...b])).toEqual({ net: -360, trades: 2 });
  });
  it('souhrn řadí podle dopadu', () => {
    const s = summarizeInsights([
      { id: 'a', kind: 'revenge', severity: 'high', day: 'x', tradeIds: [], title: '', detail: '', impact: -50 },
      { id: 'b', kind: 'tilt_session', severity: 'high', day: 'x', tradeIds: [], title: '', detail: '', impact: -500 },
      { id: 'c', kind: 'revenge', severity: 'high', day: 'x', tradeIds: [], title: '', detail: '', impact: -60 },
    ]);
    expect(s.map(x => x.kind)).toEqual(['tilt_session', 'revenge']);
    expect(s[1].count).toBe(2);
    expect(s[1].impact).toBe(-110);
  });
});

describe('computeTraderScore', () => {
  it('pod minimálním vzorkem vrací total null', () => {
    const s = computeTraderScore([trade('2026-12-01', 15, 0, 100)]);
    expect(s.total).toBeNull();
    expect(s.axes).toHaveLength(6);
  });
  it('lepší obchodník má vyšší skóre', () => {
    const good: Trade[] = [];
    const bad: Trade[] = [];
    for (let i = 0; i < 30; i++) {
      const day = `2026-10-${String(1 + i).padStart(2, '0')}`;
      good.push(trade(day, 15, 0, i % 3 === 0 ? -100 : 220, { planAdherence: 'Yes' }));
      bad.push(trade(day, 15, 0, i % 3 === 0 ? 120 : -100, { planAdherence: i % 2 ? 'No' : 'Yes' }));
    }
    expect(good.length).toBeGreaterThanOrEqual(TRADER_SCORE_MIN_SAMPLE);
    const g = computeTraderScore(good).total!;
    const b = computeTraderScore(bad).total!;
    expect(g).toBeGreaterThan(70);
    expect(b).toBeLessThan(30);
    for (const axis of computeTraderScore(good).axes) {
      expect(axis.score).toBeGreaterThanOrEqual(0);
      expect(axis.score).toBeLessThanOrEqual(100);
    }
  });
});

describe('breakdown', () => {
  it('rozpadne podle setupu a řadí podle výsledku', () => {
    const rows = breakdown([
      trade('2026-12-01', 15, 0, 100, { signal: 'A' }), trade('2026-12-01', 16, 0, -300, { signal: 'B' }), trade('2026-12-02', 15, 0, 50, { signal: 'A' }),
    ], 'setup');
    expect(rows.map(r => r.key)).toEqual(['A', 'B']);
    expect(rows[0].net).toBe(150);
  });
  it('emoce: obchod s víc emocemi patří do každé', () => {
    const rows = breakdown([trade('2026-12-01', 15, 0, 100, { emotions: ['Klid', 'FOMO'] })], 'emotion');
    expect(rows.map(r => r.key).sort()).toEqual(['FOMO', 'Klid']);
  });
  it('den v týdnu začíná pondělím', () => {
    const rows = breakdown([trade('2026-12-06', 15, 0, 1), trade('2026-12-07', 15, 0, 1)], 'weekday'); // ne, po
    expect(rows.map(r => r.key)).toEqual(['Pondělí', 'Neděle']);
  });
});

describe('timeHeatmap', () => {
  it('seskupí podle dne a hodiny', () => {
    const h = timeHeatmap([trade('2026-12-07', 15, 10, 100), trade('2026-12-07', 15, 40, -40), trade('2026-12-08', 16, 0, -10)]);
    expect(h.hours).toEqual([15, 16]);
    const monday15 = h.cells.find(c => c.weekday === 0 && c.hour === 15)!;
    expect(monday15.net).toBe(60);
    expect(monday15.trades).toBe(2);
    expect(h.maxAbs).toBe(60);
  });
});

describe('underwater', () => {
  it('max propad, aktuální propad a doba pod vrcholem', () => {
    const u = underwater([
      trade('2026-12-01', 15, 0, 500), trade('2026-12-02', 15, 0, -300), trade('2026-12-04', 15, 0, -100), trade('2026-12-07', 15, 0, 600),
      trade('2026-12-08', 15, 0, -50),
    ], 10_000);
    expect(u.maxDrawdown).toBe(-400);
    expect(u.maxDrawdownPct).toBeCloseTo((-400 / 10_500) * 100);
    expect(u.currentDrawdown).toBe(-50);
    expect(u.longestDays).toBe(3);
    expect(u.avgRecoveryDays).toBe(6);
    expect(u.currentDays).toBe(1);
  });
});

describe('resultDistribution', () => {
  it('používá R, když ho má většina obchodů', () => {
    const d = resultDistribution([trade('2026-12-01', 15, 0, 200), trade('2026-12-01', 16, 0, -100), trade('2026-12-02', 15, 0, 50)]);
    expect(d.unit).toBe('R');
    expect(d.sample).toBe(3);
    expect(d.buckets.reduce((a, b) => a + b.count, 0)).toBe(3);
  });
  it('bez rizika spadne na dolary', () => {
    const d = resultDistribution([trade('2026-12-01', 15, 0, 200, { riskAmount: undefined }), trade('2026-12-01', 16, 0, -100, { riskAmount: undefined })]);
    expect(d.unit).toBe('USD');
    expect(d.buckets.reduce((a, b) => a + b.count, 0)).toBe(2);
  });
});

describe('dailySeries', () => {
  it('sečte den', () => {
    expect(dailySeries([trade('2026-12-01', 15, 0, 100), trade('2026-12-01', 16, 0, -30)])).toEqual([
      expect.objectContaining({ day: '2026-12-01', net: 70 }),
    ]);
  });
});

describe('stopRuleAnalysis', () => {
  it('pořadí obchodu, ztráty v řadě a stav dne', () => {
    const day = [trade('2026-12-01', 15, 0, -100), trade('2026-12-01', 15, 30, -100), trade('2026-12-01', 16, 0, 300), trade('2026-12-01', 16, 30, 50)];
    const a = stopRuleAnalysis(day);
    expect(a.byTradeNumber.map(r => [r.key, r.metrics.net])).toEqual([['1', -100], ['2', -100], ['3', 300], ['4', 50]]);
    expect(a.byLossStreak.map(r => [r.key, r.metrics.trades])).toEqual([['0', 2], ['1', 1], ['2', 1]]);
    expect(a.byDayState.map(r => [r.key, r.metrics.net])).toEqual([['start', -100], ['up', 50], ['down', -100 + 300]]);
  });
  it('navrhne pravidlo, když obchody po ztrátách prodělávají', () => {
    const trades: Trade[] = [];
    for (let d = 1; d <= 9; d++) {
      const day = `2026-10-${String(d).padStart(2, '0')}`;
      trades.push(trade(day, 15, 0, -100), trade(day, 15, 30, -80), trade(day, 16, 0, 200));
    }
    const a = stopRuleAnalysis(trades);
    expect(a.suggestion).toContain('Po první ztrátě končit');
  });
  it('kopie na dvou účtech nejsou série a počítají se jednou', () => {
    const a = stopRuleAnalysis([trade('2026-12-01', 15, 0, -100, { accountId: 'A' }), trade('2026-12-01', 15, 0, -100, { accountId: 'B' })]);
    expect(a.byTradeNumber).toHaveLength(1);
    expect(a.byTradeNumber[0].metrics.trades).toBe(1);
    expect(a.byTradeNumber[0].metrics.net).toBe(-200);
  });
  it('kopie na 3 účtech nenafouknou vzorek: pravidlo vznikne až z 8 rozhodnutí, ne z 8 / 3 dnů', () => {
    const build = (days: number) => {
      const out: Trade[] = [];
      for (let d = 1; d <= days; d++) {
        const day = `2026-10-${String(d).padStart(2, '0')}`;
        for (const acc of ['A', 'B', 'C']) out.push(trade(day, 15, 0, -100, { accountId: acc }), trade(day, 15, 30, -80, { accountId: acc }));
      }
      return out;
    };
    const three = stopRuleAnalysis(build(3));
    expect(three.byLossStreak.find(r => r.key === '1')!.metrics.trades).toBe(3);
    expect(three.suggestion).toBeNull();
    expect(personalRules(build(3)).map(r => r.id)).not.toContain('stop-streak');
    expect(stopRuleAnalysis(build(8)).suggestion).toContain('Po první ztrátě končit');
  });
  it('po účtech: obchod jen na jednom účtu má pořadí ze svého účtu, kopie jednou', () => {
    // A: kopie, x · B: kopie, y → kopie 1×, x i y jsou 2. obchod (ne y jako 1. obchod B).
    const copyA = trade('2026-12-01', 15, 0, -100, { accountId: 'A' });
    const copyB = trade('2026-12-01', 15, 0, -100, { accountId: 'B' });
    const x = trade('2026-12-01', 15, 30, 50, { accountId: 'A' });
    const y = trade('2026-12-01', 16, 0, 70, { accountId: 'B' });
    const a = stopRuleAnalysis([copyA, copyB, x, y]);
    expect(a.byTradeNumber.map(r => [r.key, r.metrics.trades, r.metrics.net])).toEqual([['1', 1, -200], ['2', 2, 120]]);
    expect(a.byLossStreak.map(r => [r.key, r.metrics.trades])).toEqual([['0', 1], ['1', 2]]);
  });
  it('BE sérii ztrát nepřeruší', () => {
    const a = stopRuleAnalysis([trade('2026-12-01', 15, 0, -100), trade('2026-12-01', 15, 30, 0), trade('2026-12-01', 16, 0, -50)]);
    expect(a.byLossStreak.map(r => [r.key, r.metrics.trades])).toEqual([['0', 1], ['1', 2]]);
  });
});

describe('yearGrid', () => {
  it('mřížka končí zadaným dnem, týdny od pondělí', () => {
    const g = yearGrid([trade('2026-12-08', 15, 0, 120), trade('2026-12-08', 16, 0, -20)], '2026-12-10', 2);
    const last = g.cells[g.cells.length - 1];
    expect(last.day).toBe('2026-12-10');
    expect(g.cells[0].weekday).toBe(0);
    expect(g.cells[0].day).toBe('2026-11-30');
    expect(g.cells.find(c => c.day === '2026-12-08')).toMatchObject({ net: 100, trades: 2 });
    expect(g.cells.find(c => c.day === '2026-12-09')!.net).toBeNull();
    expect(g.maxAbs).toBe(100);
  });
});

describe('sessionGuard', () => {
  const history = () => {
    const trades: Trade[] = [];
    for (let d = 1; d <= 9; d++) {
      const day = `2026-10-${String(d).padStart(2, '0')}`;
      trades.push(trade(day, 15, 0, -100), trade(day, 15, 30, -80), trade(day, 16, 0, 200));
    }
    return stopRuleAnalysis(trades);
  };
  it('bez obchodů je v normě', () => {
    expect(sessionGuard([], history())).toMatchObject({ level: 'ok', trades: 0, net: 0, reasons: [] });
  });
  it('po ztrátě, která v historii vede k dalším ztrátám, řekne stop', () => {
    const g = sessionGuard([trade('2026-12-10', 15, 0, -100)], history());
    expect(g.level).toBe('stop');
    expect(g.lossStreak).toBe(1);
    expect(g.reasons[0]).toContain('1 ztráta v řadě');
  });
  it('denní limit ztráty', () => {
    const empty = stopRuleAnalysis([]);
    expect(sessionGuard([trade('2026-12-10', 15, 0, -300)], empty, { dailyLoss: 400 }).level).toBe('caution');
    const g = sessionGuard([trade('2026-12-10', 15, 0, -450)], empty, { dailyLoss: 400 });
    expect(g.level).toBe('stop');
    expect(g.reasons[0]).toContain('vyčerpaný');
  });
  it('splněný denní cíl', () => {
    expect(sessionGuard([trade('2026-12-10', 15, 0, 500)], stopRuleAnalysis([]), { dailyTarget: 400 }).level).toBe('caution');
  });
});

describe('collapseCopies', () => {
  it('kopie na různých účtech = jedno rozhodnutí se sečtenými penězi; stejný účet se neslučuje', () => {
    const a = trade('2026-12-01', 15, 0, 100, { accountId: 'A', riskAmount: 50, positionSize: 2 });
    const b = trade('2026-12-01', 15, 0, 200, { accountId: 'B', riskAmount: 100, positionSize: 4 });
    const scaleIn = trade('2026-12-01', 15, 0, 30, { accountId: 'A', riskAmount: 50, positionSize: 1 });
    const out = collapseCopies([a, b, scaleIn]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ pnl: 300, riskAmount: 150, positionSize: 6 });
    expect(out[1].pnl).toBe(30);
  });
  it('outcome prvního člena zůstane, BE jen když jsou BE všichni', () => {
    const win = collapseCopies([trade('2026-12-01', 15, 0, 100, { accountId: 'A', outcome: 'Win' } as Partial<Trade>), trade('2026-12-01', 15, 0, 80, { accountId: 'B' })]);
    expect(win[0].outcome).toBe('Win');
    expect(win[0].isBE).toBeUndefined();
    const be = collapseCopies([trade('2026-12-01', 15, 0, 0, { accountId: 'A' }), trade('2026-12-01', 15, 0, 0, { accountId: 'B' })]);
    expect(be[0].outcome).toBe('BE');
    const mixed = collapseCopies([trade('2026-12-01', 15, 0, 0, { accountId: 'A', outcome: 'BE' } as Partial<Trade>), trade('2026-12-01', 15, 0, 50, { accountId: 'B' })]);
    expect(mixed[0].outcome).toBeUndefined();
  });
  it('skóre a rozpad nepočítají kopie jako víc obchodů', () => {
    const rows = breakdown([trade('2026-12-01', 15, 0, 100, { accountId: 'A' }), trade('2026-12-01', 15, 0, 100, { accountId: 'B' })], 'setup');
    expect(rows[0].trades).toBe(1);
    expect(rows[0].net).toBe(200);
  });
  it('přikoupení ve stejné minutě na jednom účtu není „na 2 účtech“', () => {
    const insights = detectInsights([
      trade('2026-12-04', 15, 0, -100, { accountId: 'A', durationMinutes: 1 }),
      trade('2026-12-04', 15, 2, -50, { accountId: 'A', durationMinutes: 1, direction: 'Short' }),
      trade('2026-12-04', 15, 2, -50, { accountId: 'A', durationMinutes: 1, direction: 'Short' }),
    ]);
    expect(insights.every(i => !i.detail.includes('účtech'))).toBe(true);
  });
});

describe('flaggedTradeKinds', () => {
  it('vrátí označené obchody s druhy postřehů bez duplicit', () => {
    const loss = trade('2026-12-01', 15, 0, -200, { durationMinutes: 5 });
    const revenge = trade('2026-12-01', 15, 7, -300, { positionSize: 4 });
    const flagged = flaggedTradeKinds(detectInsights([loss, revenge]));
    expect(flagged.has(String(loss.id))).toBe(false);
    expect([...(flagged.get(String(revenge.id)) ?? [])].sort()).toEqual(['revenge', 'size_up_after_loss']);
  });
});

describe('cleanStreak', () => {
  it('počítá obchodní dny bez vzorce od posledního dne a rekord', () => {
    const t = [
      trade('2026-11-02', 10, 0, 100), trade('2026-11-03', 10, 0, 100),
      trade('2026-11-04', 15, 0, -200), trade('2026-11-04', 15, 7, -300, { positionSize: 4 }),
      trade('2026-11-05', 10, 0, 50), trade('2026-11-09', 10, 0, -20),
    ];
    const s = cleanStreak(t, detectInsights(t));
    expect(s).toEqual({ current: 2, best: 2, tradingDays: 5 });
  });
});

describe('excursionAnalysis', () => {
  it('spočítá zachycení pohybu, ztráty z +1R a MAE výher; bez dat obchod vynechá', () => {
    const t = [
      trade('2026-11-02', 10, 0, 200, { mfeR: 4, maeR: -0.2 }),  // 2R z 4R = 50 %
      trade('2026-11-02', 11, 0, 100, { mfeR: 1, maeR: -0.4 }),  // 1R z 1R = 100 %
      trade('2026-11-03', 10, 0, -100, { mfeR: 1.2, maeR: -1 }), // ztráta, předtím +1,2R
      trade('2026-11-03', 11, 0, -100, { mfeR: 0.3, maeR: -1 }),
      trade('2026-11-04', 10, 0, 50, { excursionAvailable: false, mfeR: 0, maeR: 0 }),
    ];
    const a = excursionAnalysis(t);
    expect(a.points).toHaveLength(4);
    expect(a.coverage).toBeCloseTo(0.8);
    expect(a.captureRatio).toBeCloseTo(0.75);
    expect(a.leftOnTableR).toBeCloseTo(1);
    expect(a.losersUp1R).toEqual({ count: 1, share: 0.5 });
    expect(a.winnersMaeP80).toBeCloseTo(0.36);
  });
});

describe('periodComparison', () => {
  it('rozdělí obchody na posledních N dní a stejně dlouhé období před nimi', () => {
    const now = new Date(2026, 11, 10, 12).getTime();
    const t = [
      trade('2026-12-10', 10, 0, 100), trade('2026-12-04', 10, 0, -50),   // aktuální 7 dní (4.–10. 12.)
      trade('2026-12-03', 10, 0, 300), trade('2026-11-27', 10, 0, 20),    // předchozích 7 dní (27. 11.–3. 12.)
      trade('2026-11-26', 10, 0, 999),                                    // mimo obě
    ];
    const c = periodComparison(t, 7, now);
    expect([c.current.from, c.current.to, c.previous.from, c.previous.to]).toEqual(['2026-12-04', '2026-12-10', '2026-11-27', '2026-12-03']);
    expect(c.current.metrics.net).toBe(50);
    expect(c.previous.metrics.net).toBe(320);
    expect(c.current.worstDay).toBe(-50);
    expect(c.current.tradesPerDay).toBe(1);
  });
});

describe('personalRules', () => {
  it('navrhne konec po ztrátě, nejlepší a nejslabší setup jen se vzorkem ≥ 8', () => {
    const t: Trade[] = [];
    for (let i = 0; i < 10; i++) {
      const day = `2026-10-${String(i + 1).padStart(2, '0')}`;
      t.push(trade(day, 10, 0, -100, { signal: 'Slabý' }));          // 1. obchod: ztráta
      t.push(trade(day, 11, 0, -50, { signal: 'Slabý' }));           // po 1 ztrátě: ztráta
      t.push(trade(day, 12, 0, 200, { signal: 'Silný' }));
    }
    const ids = personalRules(t).map(r => r.id);
    expect(ids).toContain('stop-streak');
    expect(ids).toContain('avoid-setup');
    expect(ids).toContain('focus-setup');
    expect(personalRules(t.slice(0, 6))).toEqual([]);
  });
});

describe('checkDayAgainstRules', () => {
  it('pozná obchod po limitu ztrát a nad max počtem; kopie na jiném účtu počítá jednou', () => {
    const rules = [
      { id: 'stop-streak', tone: 'stop' as const, text: 'Po první ztrátě dnes konec.', evidence: '', limit: 1 },
      { id: 'stop-count', tone: 'stop' as const, text: 'Nejvýš 2 obchody denně.', evidence: '', limit: 2 },
    ];
    const a = trade('2026-12-01', 10, 0, -100);
    const b = trade('2026-12-01', 11, 0, 50);
    const c = trade('2026-12-01', 12, 0, -40);
    const copy = { ...b, id: 'copy-b', accountId: 'b' } as Trade;
    const checks = checkDayAgainstRules([a, b, copy, c], rules);
    expect(checks.map(x => [x.ruleId, x.kept, x.tradeIds])).toEqual([
      ['stop-streak', false, [b.id]],
      ['stop-count', false, [c.id]],
    ]);
    expect(checkDayAgainstRules([b], rules).every(x => x.kept)).toBe(true);
  });
  it('porušení kopiemi na dvou účtech je jedno rozhodnutí; sekvence účtů se neslévají', () => {
    const rules = [{ id: 'stop-count', tone: 'stop' as const, text: 'Nejvýš 1 obchod denně.', evidence: '', limit: 1 }];
    // A: x, kopie · B: kopie, y. Kopie je 2. obchod na A (porušení), y 2. na B.
    const x = trade('2026-12-01', 9, 0, 40, { accountId: 'A' });
    const copyA = trade('2026-12-01', 10, 0, -30, { accountId: 'A' });
    const copyB = trade('2026-12-01', 10, 0, -30, { accountId: 'B' });
    const y = trade('2026-12-01', 11, 0, -20, { accountId: 'B' });
    const [check] = checkDayAgainstRules([x, copyA, copyB, y], rules);
    expect(check.kept).toBe(false);
    expect(check.tradeIds).toEqual([copyA.id, y.id]);
    expect(check.detail).toContain('Porušeno 2×');
    // Kopie jako 2. obchod na obou účtech → porušení 1×, P&L sečtené.
    const z = trade('2026-12-01', 9, 0, 40, { accountId: 'B' });
    const both = checkDayAgainstRules([x, z, copyA, copyB], rules)[0];
    expect(both.tradeIds).toEqual([copyA.id]);
    expect(both.detail).toContain('Porušeno 1×');
  });
  it('stop-streak: BE sérii nepřeruší', () => {
    const rules = [{ id: 'stop-streak', tone: 'stop' as const, text: 'Po 2 ztrátách dnes konec.', evidence: '', limit: 2 }];
    const l1 = trade('2026-12-02', 9, 0, -40), be = trade('2026-12-02', 9, 30, 0), l2 = trade('2026-12-02', 10, 0, -40), next = trade('2026-12-02', 10, 30, 10);
    expect(checkDayAgainstRules([l1, be, l2, next], rules)[0].tradeIds).toEqual([next.id]);
  });
});

describe('isOffPlan (sdílená definice mimo plán)', () => {
  it('priorita planAdherence, pak Invalid / isValid false, pak Valid; jinak null', () => {
    expect(isOffPlan({ planAdherence: 'No' })).toBe(true);
    expect(isOffPlan({ planAdherence: 'Partial', executionStatus: 'Valid' })).toBe(true);
    expect(isOffPlan({ planAdherence: 'Yes', executionStatus: 'Invalid', isValid: false })).toBe(false);
    expect(isOffPlan({ executionStatus: 'Invalid' })).toBe(true);
    expect(isOffPlan({ executionStatus: 'Valid', isValid: false })).toBe(true);
    expect(isOffPlan({ executionStatus: 'Valid' })).toBe(false);
    expect(isOffPlan({ isValid: true })).toBeNull();
    expect(isOffPlan({})).toBeNull();
  });
  it('rozpad „Podle plánu“ a disciplína ve skóre používají stejnou definici', () => {
    const list = [
      trade('2026-12-01', 9, 0, 10, { planAdherence: 'Yes' }),
      trade('2026-12-01', 10, 0, 10, { planAdherence: 'Partial' }),
      trade('2026-12-01', 11, 0, 10, { isValid: false }),
      trade('2026-12-01', 12, 0, 10, { executionStatus: 'Valid' }),
      trade('2026-12-01', 13, 0, 10, { isValid: true }),
    ];
    expect(breakdown(list, 'plan').map(r => [r.key, r.trades])).toEqual([['Podle plánu', 2], ['Mimo plán', 2], ['Nehodnoceno', 1]]);
    expect(computeTraderScore(list).axes.find(a => a.id === 'discipline')!.value).toBe('50 %');
  });
});

describe('riskDaysMap', () => {
  it('označí dny s rizikovým vzorcem a čisté dny vynechá', () => {
    const loss = trade('2026-12-01', 15, 0, -200, { durationMinutes: 5 });
    const revenge = trade('2026-12-01', 15, 7, -300, { positionSize: 4 });
    const clean = trade('2026-12-02', 15, 0, 150);
    const all = [loss, revenge, clean];
    const map = riskDaysMap(all, detectInsights(all));
    expect([...map.keys()]).toEqual(['2026-12-01']);
    expect([...map.get('2026-12-01')!].sort()).toEqual(['revenge', 'size_up_after_loss']);
  });
  it('kopie na více účtech dají jeden den bez duplicitních druhů', () => {
    const a = [trade('2026-12-01', 15, 0, -200), trade('2026-12-01', 15, 7, -300)];
    const b = a.map(t => ({ ...t, id: `${t.id}-b`, accountId: 'b' }));
    const all = [...a, ...b];
    const map = riskDaysMap(all, detectInsights(all));
    expect(map.get('2026-12-01')).toEqual(['revenge']);
  });
  it('postřeh bez dohledatelného obchodu spadne na svůj den', () => {
    const map = riskDaysMap([], [{ id: 'x', kind: 'tilt_session', severity: 'high', day: '2026-12-05', tradeIds: ['zz'], title: 'Tilt', detail: '', impact: -1 }]);
    expect(map.get('2026-12-05')).toEqual(['tilt_session']);
  });
  it('bez postřehů je mapa prázdná', () => {
    expect(riskDaysMap([trade('2026-12-01', 15, 0, 100)], []).size).toBe(0);
  });
});
