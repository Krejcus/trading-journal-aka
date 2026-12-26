import { describe, expect, it } from 'vitest';
import { generateDay } from '../mockups/replay-glass/data';
import { alikeText, alikeTrades, checkEntryIdea, pastTrades, type PastTrade, type Probe, seenBars } from '../services/mentorCheck';
import { readMentorFacts, type MentorBar } from '../services/mentorFacts';
import { gapOrder, orderWaits, readOrder } from '../services/mentorOrder';
import type { MentorSource } from '../services/mentorTraining';

const bars: MentorBar[] = generateDay().bars.map(bar => ({ ...bar, time: bar.time - 3600 }));
const DAY = 86_400, cursor = Date.UTC(2025, 10, 12, 8, 34) / 1000;
const past = (id: string, days: number, r: number, side: 'long' | 'short' = 'long'): PastTrade => ({ id, root: 'MNQ', side, window: 'london', time: cursor + days * DAY, exit: cursor + days * DAY + 600, entry: 100, exitPrice: 100 + r, r });
const closed = (id: string, positionId: string, pnl: number, riskAmount: number, extra = {}) => ({ id, positionId, instrument: 'MNQ', direction: 'Long', entryTime: cursor - DAY, exitTime: cursor - DAY + 300, entryPrice: 100, exitPrice: 110, pnl, riskAmount, ...extra });

describe('minulé obchody', () => {
  it('sečte částečné výstupy, kopii backtestu a bez rizika nepočítá', () => {
    const source = { closedTrades: [closed('a', 'p1', 20, 10), closed('b', 'p1', -5, 10), closed('c', 'p2', 50, 0, { entryPrice: 200 })] } as unknown as MentorSource;
    const trades = pastTrades([source, source]);
    expect(trades.map(trade => [trade.id, trade.r])).toEqual([['p1', 0.75]]);
  });
  it('otevřenou pozici ani opakovaně přehraný vstup nebere', () => {
    const source = { closedTrades: [closed('a', 'p1', 20, 10), closed('b', 'p2', 20, 10, { entryPrice: 120 })], positions: [{ positionId: 'p1' }], mentor: [{ kind: 'entry', orderId: 'p2', replayed: true }] } as unknown as MentorSource;
    expect(pastTrades([source])).toEqual([]);
  });
  it('neprozradí dny těsně před kurzorem, vzdálené období ano', () => {
    const found = alikeTrades([past('pred', -3, 2), past('zitra', 1, 5), past('za-mesic', 40, -1), past('short', -2, 1, 'short')], [], { side: 'long' }, { window: 'london', fvg: 'none' }, cursor);
    expect(found).toMatchObject({ n: 2, won: 1, r: 0.5 });
    expect(found.examples.map(trade => trade.id)).toEqual(['pred', 'za-mesic']);
    expect(alikeText(found)).toContain('1 z 2 v zisku');
    expect(alikeText(found)).toContain('Malý vzorek');
  });
});

describe('kontrola vstupu a připravený příkaz', () => {
  // První minuta vymyšleného rána, kdy jde limit na čerstvou FVG připravit.
  const from = Date.UTC(2025, 10, 12, 8) / 1000;
  const { facts, order } = bars.filter(bar => bar.time >= from).flatMap(bar => {
    const now = readMentorFacts(bars, bar.time), trend = now?.trend;
    const offer = now && trend?.gap && gapOrder(now, bars, trend.side, trend.gap, { name: 'cíl', price: now.price + (trend.side === 'long' ? 60 : -60) });
    return offer ? [{ facts: now, order: offer }] : [];
  })[0], side = order.side, dir = side === 'long' ? 1 : -1;
  const check = (probe: Partial<Probe>) => checkEntryIdea({ facts, bars, clock: () => '9:34', answers: [], now: facts.time, trades: [], entries: [], probe: { side, entry: order.entry, stop: order.stop, target: order.target, limit: true, from: 'draft', ...probe } });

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

describe('obrázek starého obchodu', () => {
  const bars = Array.from({ length: 30 }, (_, i) => ({ time: i * 60 }));
  it('neukáže svíčky, které jsou v replayi teprve před kurzorem', () => {
    expect(seenBars(bars, { time: 300 }, 600).map(b => b.time)).toEqual(bars.slice(0, 10).map(b => b.time));
  });
  it('obchod z jiného období ukáže celý', () => {
    expect(seenBars(bars, { time: 90 * 86400 }, 600)).toHaveLength(30);
  });
});
