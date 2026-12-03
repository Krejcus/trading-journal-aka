import { describe, expect, it, vi } from 'vitest';
import { filterNews, groupNews, nextNewsWarning, type NewsEvent } from '../lib/liveNews';
import { loadNewsCalendar, parseForexFactoryWeek, shortNewsName } from '../server/newsCalendar';
import { parseNewsCache, parseNewsEvents } from '../services/liveNewsFeed';

const HOUR = 3_600_000;
const event = (id: string, at: number, impact: NewsEvent['impact'], short = id): NewsEvent => ({ id, at, impact, short, currency: 'USD', title: id, forecast: '', previous: '' });

describe('kalendář Forex Factory', () => {
  const week = [
    { title: 'Non-Farm Employment Change', country: 'USD', date: '2026-12-04T08:30:00-05:00', impact: 'High', forecast: '92K', previous: '165K' },
    { title: 'Unemployment Rate', country: 'USD', date: '2026-12-04T08:30:00-05:00', impact: 'High', forecast: '4.1%', previous: '4.1%' },
    { title: 'ISM Services PMI', country: 'USD', date: '2026-12-03T10:00:00-05:00', impact: 'Medium', forecast: '54.6', previous: '54.5' },
    { title: 'BOJ Gov Ueda Speaks', country: 'JPY', date: '2026-11-29T20:05:00-05:00', impact: 'High', forecast: '', previous: '' },
    { title: 'Bank Holiday', country: 'USD', date: '2026-12-04T00:00:00-05:00', impact: 'Holiday', forecast: '', previous: '' },
    { title: '', country: 'USD', date: 'nesmysl', impact: 'High' },
    null,
  ];

  it('vybere jen USD, seřadí podle času a doplní krátká jména', () => {
    const events = parseForexFactoryWeek(week);
    expect(events.map(item => item.short)).toEqual(['ISM služby', 'Svátek', 'NFP', 'Nezaměstnanost']);
    expect(events[2]).toMatchObject({ at: Date.parse('2026-12-04T13:30:00Z'), impact: 'high', forecast: '92K', previous: '165K', currency: 'USD' });
    expect(events[1]!.impact).toBe('low');
  });

  it('odmítne odpověď, která není seznam', () => {
    expect(() => parseForexFactoryWeek({ error: 'rate limited' })).toThrow();
  });

  it('krátká jména: řečníci, známé zprávy a zkrácení neznámých', () => {
    expect(shortNewsName('Fed Chair Powell Speaks')).toBe('Powell');
    expect(shortNewsName('FOMC Member Waller Speaks')).toBe('Waller');
    expect(shortNewsName('Core CPI m/m')).toBe('Core CPI');
    expect(shortNewsName('ADP Non-Farm Employment Change')).toBe('ADP');
    expect(shortNewsName('Prelim Wholesale Inventories m/m')).toBe('Wholesale Invento…');
  });

  it('chyba zdroje se nepolyká', async () => {
    const failing = vi.fn(async () => new Response('', { status: 429 })) as unknown as typeof fetch;
    await expect(loadNewsCalendar(failing)).rejects.toThrow('429');
  });
});

describe('zprávy v grafu', () => {
  const now = Date.parse('2026-12-04T13:18:00Z');
  const events = [event('adp', now - 38 * 60_000, 'medium'), event('nfp', now + 12 * 60_000, 'high', 'NFP'), event('mzdy', now + 12 * 60_000, 'high'), event('plyn', now + 20 * 60_000, 'low')];

  it('zprávy ve stejnou minutu tvoří jednu značku s nejvyšším dopadem', () => {
    const groups = groupNews(events);
    expect(groups.map(group => group.events.length)).toEqual([1, 2, 1]);
    expect(groups[1]).toMatchObject({ impact: 'high', short: 'NFP' });
  });

  it('filtr podle důležitosti', () => {
    expect(filterNews(events, 'high').map(item => item.id)).toEqual(['nfp', 'mzdy']);
    expect(filterNews(events, 'medium')).toHaveLength(3);
    expect(filterNews(events, 'all')).toHaveLength(4);
  });

  it('odpočet bere nejbližší střední nebo vysokou zprávu do 30 minut', () => {
    expect(nextNewsWarning(groupNews(events), now)).toMatchObject({ minutes: 12, label: 'NFP za 12 min' });
    expect(nextNewsWarning(groupNews(events), now - 60 * 60_000)?.group.short).toBe('adp');
    expect(nextNewsWarning(groupNews(events), now + 12 * 60_000 + 30_000)?.label).toBe('NFP právě teď');
    expect(nextNewsWarning(groupNews([event('plyn', now + 5 * 60_000, 'low')]), now)).toBeNull();
  });
});

describe('poslední známý týden v zařízení', () => {
  const now = Date.parse('2026-12-04T12:00:00Z');
  it('čte uložený stav a zahodí nečitelné řádky', () => {
    const raw = JSON.stringify({ fetchedAt: now - HOUR, events: [event('nfp', now, 'high'), { id: 1 }, { id: 'x', at: now, title: 't', impact: 'obří' }] });
    expect(parseNewsCache(raw, now)).toMatchObject({ fetchedAt: now - HOUR, events: [{ id: 'nfp' }] });
  });
  it('starší než 8 dní a rozbitý zápis = prázdno', () => {
    expect(parseNewsCache(JSON.stringify({ fetchedAt: now - 9 * 24 * HOUR, events: [event('nfp', now, 'high')] }), now).events).toEqual([]);
    expect(parseNewsCache('{', now)).toEqual({ events: [], fetchedAt: null });
    expect(parseNewsEvents('nic')).toEqual([]);
  });
});
