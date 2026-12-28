import { describe, expect, it } from 'vitest';
import { generateDay } from '../mockups/replay-glass/data';
import { checkEntryIdea, type Probe } from '../services/mentorCheck';
import { readMentorFacts, type MentorBar } from '../services/mentorFacts';
import { gapOrder, orderWaits, readOrder } from '../services/mentorOrder';

const bars: MentorBar[] = generateDay().bars.map(bar => ({ ...bar, time: bar.time - 3600 }));

describe('kontrola vstupu a připravený příkaz', () => {
  // První minuta vymyšleného rána, kdy jde limit na čerstvou FVG připravit.
  const from = Date.UTC(2025, 10, 12, 8) / 1000;
  const { facts, order } = bars.filter(bar => bar.time >= from).flatMap(bar => {
    const now = readMentorFacts(bars, bar.time), trend = now?.trend;
    const offer = now && trend?.gap && gapOrder(now, bars, trend.side, trend.gap, { name: 'cíl', price: now.price + (trend.side === 'long' ? 60 : -60) });
    return offer ? [{ facts: now, order: offer }] : [];
  })[0], side = order.side, dir = side === 'long' ? 1 : -1;
  const check = (probe: Partial<Probe>) => checkEntryIdea({ facts, bars, clock: () => '9:34', answers: [], probe: { side, entry: order.entry, stop: order.stop, target: order.target, limit: true, from: 'draft', ...probe } });

  it('připraví čekající limit se SL za swingem a cílem ve směru', () => {
    expect((facts.price - order.entry) * dir).toBeGreaterThan(0);
    expect((order.entry - order.stop) * dir).toBeGreaterThanOrEqual(1);
    expect((order.target! - order.entry) * dir).toBeGreaterThan(0);
    expect(gapOrder({ ...facts, price: order.entry }, bars, side, facts.trend!.gap!)).toBeUndefined();
  });
  it('řekne, co chybí, a oprava dá zase platný příkaz', () => {
    expect(check({}).rows.slice(0, 2).every(row => row.ok)).toBe(true);
    const bare = check({ stop: undefined, target: undefined });
    expect(bare.verdict).not.toBe('good');
    expect(bare.rows.map(row => row.ok)).toEqual([true, false, false]);
    const fixed = bare.fix!.order;
    expect((fixed.entry - fixed.stop) * dir).toBeGreaterThan(0);
    expect(check({ stop: fixed.stop }).rows[1].ok).toBe(true);
    expect(check({ side: side === 'long' ? 'short' : 'long', stop: undefined, target: undefined }).verdict).toBe('bad');
  });
  it('od modelu vezme jen limit, který dává smysl k ceně', () => {
    const at = { price: 100, levels: [], bands: [{ name: '+1. deviace', price: 110 }] }, range = { high: 200, low: 50 };
    expect(readOrder({ side: 'long', entry: 95.1, stop: 92, target: 110 }, at, range)).toEqual({ side: 'long', entry: 95, stop: 92, target: 110, aim: '+1. deviace' });
    for (const raw of [null, { side: 'long', entry: 101, stop: 92 }, { side: 'long', entry: 95, stop: 97 }, { side: 'long', entry: 95, stop: 92, target: 90 }, { side: 'long', entry: 95, stop: 10 }, { side: 'long', entry: '95', stop: 92 }]) expect(readOrder(raw, at, range)).toBeUndefined();
  });
  it('po dotyku ceny už příkaz nenabízí', () => {
    const offer = { side: 'long' as const, entry: 95, stop: 92 }, bar = (time: number, low: number) => ({ time, low, high: 110, open: 100, close: 100, volume: 1 }) as MentorBar;
    expect(orderWaits(offer, 60, [bar(60, 90), bar(120, 96)], 120)).toBe(true);
    expect(orderWaits(offer, 60, [bar(120, 95)], 120)).toBe(false);
    expect(orderWaits(offer, 60, [bar(180, 90)], 120)).toBe(true);
  });
});
