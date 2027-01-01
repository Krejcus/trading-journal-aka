import { describe, expect, it } from 'vitest';
import type { Trade } from '../types';
import { astraRows, checkCall, filterWords, isForbidden, parseIntent, parseReply, pickRows, rowStats, trainingRows } from '../services/appAstra';

const trade = (id: string, at: string, entryPrice: number, pnl: number, extra: Partial<Trade> = {}) => ({ id, accountId: 'a', signal: '', runUp: 0, drawdown: 0, duration: '', durationMinutes: 5, direction: 'Long', entryPrice, pnl, entryTime: Date.parse(at), timestamp: Date.parse(at) + 300_000, date: at, ...extra }) as Trade;
const list = [
  trade('c', '2026-12-10T09:30:00Z', 25_010, -80), trade('a', '2026-12-10T08:10:00Z', 25_000, -100), trade('b', '2026-12-10T08:40:00Z', 25_015, 200),
  trade('combined_x', '2026-12-10T15:00:00Z', 25_005, -300, { combinedTradeIds: ['x1', 'x2'], executionStatus: 'Invalid' }), trade('s', '2026-12-11T08:10:00Z', 25_000, 50, { direction: 'Short' }),
  trade('missed', '2026-12-11T09:10:00Z', 25_000, 500, { executionStatus: 'Missed' }),
];
const rows = astraRows(list), today = '2026-12-31';

describe('Astra přes celou appku', () => {
  it('počítá pořadí dne, pokus ze stejného místa a session', () => {
    expect(rows.map(row => [row.id, row.order, row.attempt, row.session])).toEqual([['a', 1, 1, 'london'], ['b', 2, 2, 'london'], ['c', 3, 3, 'london'], ['combined_x', 4, 4, 'ny'], ['s', 1, 1, 'london']]);
    expect(rows[3].members).toEqual(['x1', 'x2']);
  });
  it('vybírá a sčítá jen to, co má', () => {
    expect(pickRows(rows, { attemptFrom: 3, session: 'london' }).map(row => row.id)).toEqual(['c']);
    expect(pickRows(rows, { orderTo: 3, from: '2026-12-10', to: '2026-12-10' })).toHaveLength(3);
    expect(rowStats(pickRows(rows, { direction: 'Long' }))).toMatchObject({ count: 4, pnl: -280, wins: 1, losses: 3, winRate: 25 });
    expect(filterWords({ offPlan: true, direction: 'Long' })).toBe('Long, mimo plán nebo s chybou');
  });
  it('zná den v týdnu a nástroj', () => {
    const mixed = astraRows([trade('n', '2026-12-07T09:00:00Z', 25_000, 10, { instrument: 'NQ' }), trade('m', '2026-12-07T10:00:00Z', 25_000, 10, { instrument: 'MNQZ6' }), trade('t', '2026-12-08T09:00:00Z', 25_000, 10, { instrument: 'NQ' })]);
    expect(pickRows(mixed, { weekday: 1, instrument: 'NQ' }).map(row => row.id)).toEqual(['n']);
  });
  it('odmítne neznámé funkce, parametry navíc i cizí obchod', () => {
    for (const bad of [{ name: 'placeOrder' }, { name: 'toString' }, { name: 'openPage', args: { page: 'constructor' } }, { name: 'openTrade', args: { id: 'cizí' } }, { name: 'getStats', args: { attemptFrom: '3' } }, { name: 'getStats', args: { sql: 1 } }, { name: 'draftNote', args: { date: '2027-01-01', text: 'x' } }, { name: 'openTradeReplay', args: { id: 'a', minutesBefore: 500 } }, { name: 'openPage', args: [] }, null]) expect(checkCall(bad, rows, today)).toHaveProperty('error');
    expect(checkCall({ name: 'openTradeReplay', args: { id: 'a' } }, rows, today)).toEqual({ call: { name: 'openTradeReplay', args: { id: 'a', minutesBefore: 5 } } });
    expect(checkCall({ name: 'filterTrades', args: { session: null, result: 'loss' } }, rows, today)).toEqual({ call: { name: 'filterTrades', args: { result: 'loss' } } });
  });
  it('rozumí připraveným větám a zbytek nechá Claudovi', () => {
    expect(parseIntent('Ukaž longy z Londýna, kde jsem vstoupil potřetí ze stejného místa', rows, today)).toEqual({ kind: 'calls', calls: [{ name: 'filterTrades', args: { direction: 'Long', session: 'london', attemptFrom: 3 } }] });
    expect(parseIntent('Pusť poslední ztrátu v replayi 5 min před vstupem', rows, today)).toEqual({ kind: 'calls', calls: [{ name: 'openTradeReplay', args: { id: 'combined_x', minutesBefore: 5 } }] });
    expect(parseIntent('Zapiš k poslednímu obchodu, že jsem vstoupil před potvrzením', rows, today)).toEqual({ kind: 'calls', calls: [{ name: 'draftNote', args: { date: '2026-12-11', text: 'Vstoupil jsem před potvrzením.', id: 's' } }] });
    expect(parseIntent('Ukaž ztráty z října', rows, today)).toEqual({ kind: 'calls', calls: [{ name: 'filterTrades', args: { result: 'loss', from: '2026-10-01', to: '2026-10-31' } }] });
    expect(parseIntent('Otevři včerejší druhou ztrátu', rows, today)).toEqual({ kind: 'missing' });
    expect(parseIntent('Proč ztrácím v pondělí?', rows, today)).toBeNull();
    const filter = (text: string) => { const intent = parseIntent(text, rows, today); return intent?.kind === 'calls' ? intent.calls[0].args : intent; };
    expect(filter('Ukaž pondělní NQ mimo plán')).toEqual({ weekday: 1, instrument: 'NQ', offPlan: true });
    expect(filter('Ukaž ztrátové shorty za 30 dní')).toEqual({ direction: 'Short', result: 'loss', from: '2026-12-02', to: today });
    expect(filter('Ukaž longy ve čtvrtek')).toEqual({ direction: 'Long', weekday: 4 });
    expect(filter('Ukaž čtvrté a další obchody dne')).toEqual({ orderFrom: 4 });
    expect(filter('Ukaž obchody mimo plán')).toEqual({ offPlan: true });
    // Podmínku, kterou kód nezná, nesmí tiše vynechat.
    for (const text of ['Ukaž longy z Londýna s rizikem nad 200', 'Ukaž ztráty na účtu Lucid', 'Ukaž obchody mimo plán před devátou', 'Ukaž ztráty bez stop lossu']) expect(parseIntent(text, rows, today)).toBeNull();
  });
  it('příkazy, kopírku a mazání odmítne hned', () => {
    for (const text of ['Zapni kopírku', 'Aktivuj kopírování', 'Zapni prosím kopírku', 'Zavři všechny pozice', 'Otevři novou pozici long', 'Zavři pozici', 'Posuň mi SL na vstup', 'Smaž poslední obchod', 'Kup jeden MNQ na market']) expect(isForbidden(text)).toBe(true);
    for (const text of ['Ukaž nákupní longy z Londýna', 'Ukaž obchody, kde jsem posunul SL', 'Ukaž obchody z kopírky', 'Kolik mi zbývá do limitu?', 'Připrav mi trénink z mých chyb']) expect(isForbidden(text)).toBe(false);
  });
  it('trénink míchá i obchod, který vyšel', () => {
    const many = astraRows(Array.from({ length: 12 }, (_, i) => trade(`t${i}`, `2026-12-10T${String(8 + Math.floor(i / 6)).padStart(2, '0')}:${String(i % 6 * 10).padStart(2, '0')}:00Z`, 25_000, i % 4 === 3 ? 100 : -100)));
    const picked = trainingRows(many, Date.parse('2026-12-31T12:00:00Z'));
    expect(picked).toHaveLength(3);
    expect(picked.filter(row => row.pnl > 0)).toHaveLength(1);
  });
  it('odpověď modelu čte jen jako data', () => {
    expect(parseReply('```json\n{"calls":[{"name":"getStats"}],"say":""}\n```')).toEqual({ calls: [{ name: 'getStats' }], say: '' });
    expect(parseReply('Ahoj')).toEqual({ calls: [], say: 'Ahoj' });
    expect(parseReply('{rozbité')).toEqual({ calls: [], say: '' });
  });
});
