import { describe, expect, it } from 'vitest';
import type { Trade } from '../types';
import { collapseCopies, detectInsights, entryMs, executedTrades, personalRules, periodComparison } from '../lib/edgeInsights';
import { getTradeEntryDate } from '../services/tradeTime';
import { continuationsAfterLosses, tradedWeeks, weeklyRecap, weekStart } from '../lib/weeklyRecap';
import { mistakeCost, tradeMistakeTags } from '../lib/mistakeCost';
import { buildDemoTrades } from '../mockups/night/mockJournal';

/** Ukázková historie na 2 účtech (kopie) — stejná data jako v ukázce. */
const demo = (): Trade[] => {
  const base = buildDemoTrades();
  return [...base, ...base.filter((_, i) => i % 2 === 0).map(t => ({ ...t, id: `${t.id}-B`, accountId: 'acc-B' }) as Trade)];
};

describe('výkon: sdílená cache nemění výsledky', () => {
  it('collapseCopies a detectInsights vrátí totéž pro stejné i nové pole', () => {
    const trades = demo();
    const a = collapseCopies(trades);
    const b = collapseCopies(trades);
    expect(b).toEqual(a);
    expect(collapseCopies(trades.slice())).toEqual(a);
    expect(detectInsights(trades)).toEqual(detectInsights(trades.slice()));
    expect(personalRules(trades)).toEqual(personalRules(trades.slice()));
  });

  it('volající dostane vlastní kopii pole (řazení ji nerozbije pro další widget)', () => {
    const trades = demo();
    const first = collapseCopies(trades);
    first.reverse();
    expect(collapseCopies(trades)[0]).toBe(first[first.length - 1]);
    const ins = detectInsights(trades);
    const len = ins.length;
    ins.length = 0;
    expect(detectInsights(trades)).toHaveLength(len);
    executedTrades(trades).length = 0;
    expect(executedTrades(trades).length).toBeGreaterThan(0);
  });

  it('přidání obchodu do téhož pole (jiná délka) cache obejde', () => {
    const trades = demo();
    const before = collapseCopies(trades).length;
    trades.push({ ...trades[0], id: 'extra', entryTime: (trades[0].entryTime as number) + 3_600_000, timestamp: trades[0].timestamp + 3_600_000 } as Trade);
    expect(collapseCopies(trades)).toHaveLength(before + 1);
  });

  it('vlastní volby postřehů se počítají mimo cache', () => {
    const trades = demo();
    const def = detectInsights(trades);
    const strict = detectInsights(trades, { revengeGapMin: 0 });
    expect(strict.filter(i => i.kind === 'revenge').length).toBeLessThanOrEqual(def.filter(i => i.kind === 'revenge').length);
    expect(detectInsights(trades)).toEqual(def);
  });

  it('rychlé entryMs = getTradeEntryDate pro čísla, řetězce i chybějící čas', () => {
    const cases = [
      { entryTime: 1_765_000_000_000 }, { entryTime: 1_765_000_000_000.7 }, { entryTime: '1765000000000' }, { entryTime: 0, entryDate: '2026-12-01T15:30:00Z' },
      { entryTime: -5, timestamp: 1_700_000_000_000 }, { entryDate: 'nesmysl', timestamp: 1_700_000_000_000 },
    ];
    for (const c of cases) expect(entryMs(c as unknown as Trade)).toBe(getTradeEntryDate(c).getTime());
  });

  it('weekly/mistake helpery: stejné výsledky jako přímý výpočet', () => {
    const trades = demo();
    const collapsed = collapseCopies(trades);
    expect(tradedWeeks(trades)).toEqual([...new Set(collapsed.map(t => weekStart(t.date as string)))].sort());
    const cont = continuationsAfterLosses(collapsed);
    expect(cont.count).toBeGreaterThan(0);
    const s = mistakeCost(trades);
    expect(s.mistakeTrades).toBe(collapsed.filter(t => tradeMistakeTags(t).length > 0).length);
    expect(weeklyRecap(trades)).toEqual(weeklyRecap(trades.slice()));
    expect(periodComparison(trades, 30, Date.UTC(2026, 11, 10, 22))).toEqual(periodComparison(trades.slice(), 30, Date.UTC(2026, 11, 10, 22)));
  });
});
