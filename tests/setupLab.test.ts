import { describe, expect, it } from 'vitest';
import { buildSetupLabDataset, matchRecipe, normalizeConfluence, rankFactors, setupStats, typicalLossStreak, wilson } from '../services/setupLab';
import type { Trade } from '../types';

const trade = (i: number, r: number, extra: Partial<Trade> = {}): Trade => ({
  id: `t${i}`, accountId: 'a', signal: 'Bar Replay', pnl: r * 100, riskAmount: 100, runUp: 0, drawdown: 0,
  date: new Date(Date.UTC(2025, 0, 6, 8 + (i % 2) * 6, 30) + i * 86_400_000).toISOString(),
  timestamp: Date.UTC(2025, 0, 6, 9) + i * 86_400_000, entryTime: Date.UTC(2025, 0, 6, 8 + (i % 2) * 6, 30) + i * 86_400_000,
  direction: 'Long', duration: '5m', durationMinutes: 5, ...extra,
} as Trade);

describe('setupLab', () => {
  it('normalizuje strukturu vůči směru a slučuje varianty', () => {
    expect(normalizeConfluence('15m CHoCH bullish', 'Long')?.id).toBe('15m CHoCH ve směru');
    expect(normalizeConfluence('15m CHoCH bullish', 'Short')?.id).toBe('15m CHoCH proti');
    expect(normalizeConfluence('1m CHoCH (4 barů zpět)', 'Long')?.id).toBe('1m CHoCH');
    expect(normalizeConfluence('1m CHoCH (4 bary zpět)', 'Long')?.id).toBe('1m CHoCH');
    expect(normalizeConfluence('VWAP -1.4σ', 'Long')?.id).toBe('VWAP 1–2σ');
    expect(normalizeConfluence('VWAP +0.3σ', 'Short')?.id).toBe('VWAP do 1σ');
    expect(normalizeConfluence('pod Day Open', 'Long')?.id).toBe('Day Open výhodně');
    expect(normalizeConfluence('pod Day Open', 'Short')?.id).toBe('Day Open nevýhodně');
    expect(normalizeConfluence('odraz od PDL', 'Long')?.id).toBe('odraz od levelu');
    expect(normalizeConfluence('v 15m FVG', 'Long')?.id).toBe('v 15m FVG');
    expect(normalizeConfluence('něco jiného', 'Long')).toBeNull();
  });

  it('počítá win rate, expectancy, sérii ztrát a propad v R', () => {
    const rs = [2, -1, -1, -1, 3, -1, 0, 2];
    const ds = buildSetupLabDataset(rs.map((r, i) => trade(i, r)));
    const s = setupStats(ds.trades);
    expect(s.n).toBe(8);
    expect(s.wins).toBe(3);
    expect(s.losses).toBe(4);
    expect(s.winRate).toBeCloseTo(3 / 7);
    expect(s.expectancyR).toBeCloseTo(3 / 8);
    expect(s.maxLossStreak).toBe(3);
    expect(s.maxDrawdownR).toBeCloseTo(3);
    expect(s.profitFactorR).toBeCloseTo(7 / 4);
  });

  it('BE série ztrát nepřerušuje ani neprodlužuje', () => {
    const s = setupStats(buildSetupLabDataset([-1, 0, -1, 1].map((r, i) => trade(i, r))).trades);
    expect(s.maxLossStreak).toBe(2);
  });

  it('obchody bez 1R přeskočí a vrátí jejich počet', () => {
    const ds = buildSetupLabDataset([trade(0, 1), trade(1, 1, { riskAmount: undefined })]);
    expect(ds.trades).toHaveLength(1);
    expect(ds.skippedWithoutRisk).toBe(1);
  });

  it('recept vybírá obchody se všemi faktory a session/hodinu bere z času vstupu', () => {
    const ds = buildSetupLabDataset([
      trade(0, 1, { session: 'London', ltfConfluence: ['odraz od PDL', '1m CHoCH bullish'] }),
      trade(1, -1, { session: 'NY', ltfConfluence: ['odraz od PDL'] }),
    ]);
    expect(matchRecipe(ds.trades, ['odraz od levelu']).length).toBe(2);
    expect(matchRecipe(ds.trades, ['odraz od levelu', '1m CHoCH ve směru']).map(t => t.id)).toEqual(['t0']);
    expect(ds.trades[0].factors).toContain('session Londýn');
    expect(ds.trades[0].factors).toContain('hodina 9');
    expect(ds.trades[1].factors).toContain('session New York');
  });

  it('řadí faktory podle expectancy s minimálním vzorkem', () => {
    const list = Array.from({ length: 30 }, (_, i) => trade(i, i % 3 === 0 ? 2 : -1, { ltfConfluence: i % 2 ? ['nad VWAP'] : ['pod VWAP'] }));
    const ds = buildSetupLabDataset(list);
    const rows = rankFactors(ds, ds.trades, 10);
    expect(rows.every(row => row.stats.n >= 10)).toBe(true);
    expect(rows.map(row => row.stats.expectancyR ?? 0)).toEqual([...rows.map(row => row.stats.expectancyR ?? 0)].sort((a, b) => b - a));
  });

  it('Wilsonův interval a typická série ztrát', () => {
    const [lo, hi] = wilson(40, 100)!;
    expect(lo).toBeGreaterThan(0.3); expect(hi).toBeLessThan(0.5);
    expect(typicalLossStreak(0.6, 100)).toBe(8);
    expect(typicalLossStreak(0, 100)).toBeNull();
  });
});

describe('setupOutlook', () => {
  it('je deterministický a dává smysluplná pásma', async () => {
    const { setupOutlook } = await import('../services/setupLab');
    const rs = [...Array(42).fill(2), ...Array(58).fill(-1)];
    const a = setupOutlook(rs, 100, 1000)!;
    const b = setupOutlook(rs, 100, 1000)!;
    expect(a).toEqual(b);
    expect(a.sumP50).toBeGreaterThan(10);
    expect(a.sumP5).toBeLessThan(a.sumP50);
    expect(a.streakP95).toBeGreaterThanOrEqual(a.streakP50);
    expect(a.streakP50).toBeGreaterThanOrEqual(5);
    expect(a.drawdownP95).toBeGreaterThan(a.drawdownP50);
    expect(a.probNegative).toBeLessThan(0.2);
  });
  it('vrátí null pro malý vzorek', async () => {
    const { setupOutlook } = await import('../services/setupLab');
    expect(setupOutlook([1])).toBeNull();
  });
});

describe('factorHolds', () => {
  it('pozná faktor, který se v druhé polovině otočil', async () => {
    const { factorHolds } = await import('../services/setupLab');
    const base = { factor: { id: 'x', label: 'x', group: 'kontext' as const }, edgeR: null };
    expect(factorHolds({ ...base, stats: { expectancyR: 1 } as never, halves: [1.2, 0.8] })).toBe('ano');
    expect(factorHolds({ ...base, stats: { expectancyR: 0.2 } as never, halves: [0.6, -0.2] })).toBe('ne');
    expect(factorHolds({ ...base, stats: { expectancyR: 1 } as never, halves: [1.9, 0.1] })).toBe('nejisté');
    expect(factorHolds({ ...base, stats: { expectancyR: 1 } as never, halves: [null, 1] })).toBe('nejisté');
  });
});

describe('breakdown podle měsíce', () => {
  it('řadí chronologicky a popisuje měsíc/rok', async () => {
    const { breakdown } = await import('../services/setupLab');
    const mk = (id: string, iso: string, r: number) => ({ id, ts: Date.parse(iso), r, mfeR: null, maeR: null, session: null, hourPrague: 9, factors: [] });
    const rows = breakdown([mk('a', '2026-10-05T08:00:00Z', 1), mk('b', '2025-12-01T08:00:00Z', -1), mk('c', '2026-10-06T08:00:00Z', 2)], 'month');
    expect(rows.map(r => r.key)).toEqual(['12/2025', '10/2026']);
    expect(rows[1].stats.n).toBe(2);
  });
});
