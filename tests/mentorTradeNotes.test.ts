import { describe, expect, it, vi } from 'vitest';
import { createBacktestRuntime } from '../services/backtestEngine';
import type { BacktestRuntimeState } from '../services/backtestTypes';

vi.mock('../services/supabase', () => ({ supabase: {} }));
const { CHAT_HEAD, chatStamp, tradeChat, withTradeChat } = await import('../services/mentorTradeNotes');

const T = 1_784_016_000, REAL = 1_798_600_000_000, min = (n: number) => T + n * 60;
const clock = (time: number) => `${(time - T) / 60}'`;
const order = (id: string, from: number, more: object = {}) => ({ id, status: 'filled', createdAt: min(from), updatedAt: min(from), ...more });
const made = (orderId: string, at: number, kind = 'created') => ({ orderId, kind, recordedAt: REAL + at });
const said = (minute: number, at: number, text: string, me = true) => ({ id: `said:${at}`, time: min(minute), at: REAL + at, me, text });
/** Zrušený příkaz 10–20, obchod A 30–40 (plnění 31), obchod B 60–70. */
const state = (talk: ReturnType<typeof said>[], more: object = {}, records: object[] = []): BacktestRuntimeState => ({
  ...createBacktestRuntime(50_000),
  orders: [order('x', 10, { status: 'cancelled', cancelledAt: min(20) }), order('a', 30), order('exit', 40, { reduceOnly: true }), order('b', 60)],
  fills: [{ orderId: 'a', positionId: 'a', filledAt: min(31) }, { orderId: 'exit', filledAt: min(40) }, { orderId: 'b', positionId: 'b', filledAt: min(60) }],
  closedTrades: [{ id: 'ta', positionId: 'a', exitTime: min(40) }, { id: 'tb', positionId: 'b', exitTime: min(70) }],
  orderEvents: [made('x', 1_000), made('x', 2_000, 'cancelled'), made('a', 3_000), made('b', 6_000)],
  mentor: [{ id: 'chat', kind: 'chat', time: T, at: REAL, talk }, ...records], ...more,
}) as unknown as BacktestRuntimeState;
const lines = (id: string, ...args: Parameters<typeof state>) => tradeChat(state(...args), clock).get(id)?.split('\n').slice(1) ?? [];

describe('zprávy z chatu u obchodu', () => {
  it('pozná důvod před vstupem, vedení i zhodnocení po zavření', () => {
    const talk = [said(28, 2_500, 'čekám odraz od VWAP'), said(30, 3_100, 'limit dávám na FVG'), said(35, 3_500, 'posouvám na break even'), said(40, 4_000, 'měl jsem vydržet déle')];
    expect(lines('a', talk)).toEqual(["28' před vstupem: čekám odraz od VWAP", "30' před vstupem: limit dávám na FVG", "35' v obchodu: posouvám na break even", "40' po zavření: měl jsem vydržet déle"]);
    expect(lines('b', talk)).toEqual([]);
  });
  it('zpráva mezi dvěma obchody patří tomu bližšímu, vzdálená žádnému', () => {
    const talk = [said(43, 4_100, 'tohle nebyl můj setup'), said(56, 5_000, 'teď beru short dolů'), said(100, 9_000, 'jak hodnotíš celou session')];
    expect(lines('a', talk)).toEqual(["43' po zavření: tohle nebyl můj setup"]);
    expect(lines('b', talk)).toEqual(["56' před vstupem: teď beru short dolů"]);
  });
  it('další bližší obchod si zprávu převezme', () => {
    const talk = [said(50, 4_500, 'teď čekám na druhou stranu')], base = state(talk), first = { ...base, orders: base.orders.slice(0, 3), closedTrades: base.closedTrades.slice(0, 1) };
    expect(tradeChat(first, clock).get('a')).toContain('teď čekám');
    const both = { ...base, orders: base.orders.map(row => (row.id === 'b' ? { ...row, createdAt: min(55) } : row)) };
    expect(tradeChat(both, clock).get('a')).toBe('');
    expect(tradeChat(both, clock).get('b')).toContain('teď čekám');
  });
  it('plný rozhovor nemaže poznámky obchodů, ke kterým už zprávy vypadly', () => {
    const talk = Array.from({ length: 2_000 }, (_, i) => said(50, 4_500 + i, 'jo'));
    expect([...tradeChat(state(talk), clock).keys()]).toEqual([]);
    expect(tradeChat(state(talk.slice(1)), clock).get('a')).toBe('');
  });
  it('zpráva ke zrušenému příkazu se nepřipíše dalšímu obchodu', () => {
    expect(lines('a', [said(20, 1_900, 'škoda že jsem neposunul limit')])).toEqual([]);
  });
  it('vynechá mentora, krátké přitakání a zpětné označování míst', () => {
    const talk = [said(35, 3_200, 'mentor radí držet obchod', false), said(35, 3_300, 'jo dobře'), said(35, 3_400, 'Long 08:34: nevzal bych. Proti 4H')];
    expect(lines('a', talk, {}, [{ id: 'hindsight:1', kind: 'hindsight', time: min(35), at: REAL + 3_400 }])).toEqual([]);
  });
  it('zahozený průběh po přetočení se nepočítá a otevřený obchod počká', () => {
    const talk = [said(35, 2_900, 'zpráva ze zahozeného pokusu'), said(36, 3_600, 'nechávám to běžet dál')];
    expect(lines('a', talk, {}, [{ id: 'rewind:1', kind: 'rewind', time: min(25), at: REAL + 2_950, from: min(50) }])).toEqual(["36' v obchodu: nechávám to běžet dál"]);
    expect(lines('a', talk, { closedTrades: [], positions: [{ positionId: 'a' }] })).toEqual([]);
  });
});

describe('zápis do poznámky', () => {
  const one = `${CHAT_HEAD}\n28' před vstupem: čekám odraz`, two = `${one}\n40' po zavření: měl jsem držet`, three = `${two}\n45' po zavření: příště líp`;
  it('nahradí jen výchozí text a ručně psaný nechá nahoře', () => {
    expect(withTradeChat('Backtest session · stop-loss', one)).toBe(one);
    expect(withTradeChat(undefined, one)).toBe(one);
    expect(withTradeChat('Můj popis', one)).toBe(`Můj popis\n\n${one}`);
  });
  it('další zprávu jen doplní, stejný stav nezapisuje', () => {
    expect(withTradeChat(`Můj popis\n\n${one}`, two, chatStamp(one))).toBe(`Můj popis\n\n${two}`);
    expect(withTradeChat(one, two)).toBe(two);
    expect(withTradeChat(two, two, chatStamp(two))).toBeNull();
  });
  it('co Filip upravil nebo smazal, nevrátí', () => {
    expect(withTradeChat(one.replace('odraz', 'zlom'), two, chatStamp(one))).toBeNull();
    expect(withTradeChat(one, three, chatStamp(two))).toBeNull();
    expect(withTradeChat('Můj popis', two, chatStamp(one))).toBeNull();
    expect(withTradeChat('', two, chatStamp(one))).toBeNull();
  });
  it('zpráva, která přešla k jinému obchodu, z nedotčené poznámky zmizí', () => {
    expect(withTradeChat(`Můj popis\n\n${two}`, one, chatStamp(two))).toBe(`Můj popis\n\n${one}`);
    expect(withTradeChat(`Můj popis\n\n${one}`, '', chatStamp(one))).toBe('Můj popis');
    expect(withTradeChat('Můj popis', one, chatStamp(''))).toBe(`Můj popis\n\n${one}`);
    expect(withTradeChat('Můj popis', '', chatStamp(''))).toBeNull();
  });
});
