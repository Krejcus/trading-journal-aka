import { describe, expect, it } from 'vitest';
import { aftermath, aftermathText, hindsightData, hindsightsOf, markedPlace, pickPlace, placeRows } from '../services/mentorHindsight';
import { readHtf } from '../services/mentorHtf';
import { knownStrategies, learningSources, mentorHistory, sameStrategy, strategyOf, trimMentorRecords, type MentorRecord } from '../services/mentorTraining';
import { readMemories, visibleMemories } from '../services/mentorMemory';
import { agentIntro, agentMessage } from '../services/mentorAgentChat';
import { readChatReply } from '../services/mentorChat';
import { readMentorFacts, type MentorBar } from '../services/mentorFacts';
import { mentorClock } from '../services/mentorTalk';
import { generateDay } from '../mockups/replay-glass/data';

const strategy = (name: string, base = true): MentorRecord => ({ id: 'strategy', kind: 'strategy', time: 1, at: 1, name, text: 'popis', base });
const rule = (id: string): MentorRecord => ({ id, kind: 'rule', time: 1, at: 1, text: id });
const hindsight = (time: number, take = true): MentorRecord => ({ id: `hindsight:${time}`, kind: 'hindsight', time, at: time, take, text: 'odraz od 4H FVG', market: 'Londýn', place: { tool: 'Arrow', side: 'long', from: time - 3_600, entry: 100 } });

describe('strategie backtestu', () => {
  const old = { id: 'a', mentor: [rule('stará')] }, htf = { id: 'b', mentor: [strategy('HTF kontext'), rule('htf')] }, alone = { id: 'c', mentor: [strategy('Jen NY', false), rule('ny')] };
  const rules = (sources: { id: string; mentor: MentorRecord[] }[], current: MentorRecord[]) => mentorHistory(sameStrategy(sources, strategyOf(current))).rules.map(item => item.id);
  it('pravidla se mezi strategiemi neplete', () => {
    expect(rules([old, htf, alone], [])).toEqual(['stará']);
    expect(rules([old, htf, alone], [strategy(' htf KONTEXT ')])).toEqual(['stará', 'htf']);
    expect(rules([old, htf, alone], [strategy('Jen NY', false)])).toEqual(['ny']);
  });
  it('původní pravidla platí, ale původní výsledky se do nové strategie nepočítají', () => {
    const traded = (id: string, mentor: MentorRecord[]) => ({ id, mentor: [...mentor,
      { id: `${id}:v`, kind: 'verdict', time: 1, at: 1, orderId: id, verdict: 'take' } as unknown as MentorRecord, { ...hindsight(9_000), id: `${id}:h` }],
      closedTrades: [{ positionId: id, pnl: 200, riskAmount: 100, entryTime: 1 }] });
    const sources = [traded('a', [rule('stará')]), traded('b', [strategy('HTF kontext'), rule('htf')])];
    const read = (current: MentorRecord[]) => { const history = mentorHistory(learningSources(sources, strategyOf(current))); return [history.rules.map(item => item.id), history.verdicts, history.hindsights.map(item => item.id)]; };
    const own = mentorHistory([sources[1]]).verdicts;
    expect(own).not.toEqual(mentorHistory([]).verdicts);
    expect(read([strategy('HTF kontext')])).toEqual([['stará', 'htf'], own, ['b:h']]);
    expect(read([strategy('Nová')])).toEqual([['stará'], mentorHistory([]).verdicts, []]);
    expect(read([])).toEqual([['stará'], own, ['a:h']]);
  });
  it('prázdný název vrací původní a přetočení strategii ani zpětné názory nesmaže', () => {
    expect(strategyOf([strategy('')])).toBeNull();
    expect(knownStrategies([old, htf, { mentor: htf.mentor }]).map(item => item.name)).toEqual(['HTF kontext']);
    expect(trimMentorRecords([{ ...strategy('X'), time: 900 }, hindsight(900)], 100, new Set())).toHaveLength(2);
  });
});

describe('projít zpětně', () => {
  it('přečte místo ze šipky, pozice i obdélníku', () => {
    const p = (time: number, price: number) => ({ time, price });
    expect(markedPlace({ id: '1', tool: 'Arrow', points: [p(60, 100), p(600, 90)] }, 900)).toMatchObject({ sure: true, place: { side: 'short', from: 60, entry: 100 } });
    expect(markedPlace({ id: '2', tool: 'LongPosition', points: [p(60, 100), p(600, 120), p(600, 90)] }, 900)?.place).toMatchObject({ side: 'long', stop: 90, target: 120 });
    expect(markedPlace({ id: '3', tool: 'Rectangle', points: [p(600, 100), p(60, 90)] }, 900)).toMatchObject({ sure: false, place: { from: 60, entry: 95 } });
    expect(markedPlace({ id: '4', tool: 'Arrow', points: [p(1_000, 100), p(1_600, 90)] }, 900)).toBeNull();
    const list = [{ id: 'x', tool: 'Arrow', points: [p(60, 1), p(120, 2)] }, { id: 'y', tool: 'Arrow', points: [p(60, 1), p(120, 2)] }];
    expect(pickPlace(list, 900, new Set(['y']))?.id).toBe('x');
    expect(pickPlace(list, 900, new Set(['y']), 'y')?.id).toBe('y');
  });
  it('výsledek počítá jen z odkrytých svíček a při sporu platí SL', () => {
    const bar = (i: number, high: number, low: number): MentorBar => ({ time: i * 60, open: low, high, low, close: high });
    const place = { tool: 'LongPosition', side: 'long' as const, from: 60, entry: 100, stop: 95, target: 110 };
    expect(aftermath(place, [bar(1, 101, 99), bar(2, 111, 100)], 60)).toMatchObject({ result: 'neskončilo' });
    expect(aftermath(place, [bar(1, 101, 99), bar(2, 111, 100)], 120)).toMatchObject({ result: 'TP', r: 2 });
    expect(aftermath(place, [bar(1, 101, 99), bar(2, 111, 94)], 120)).toMatchObject({ result: 'SL', r: -1 });
    expect(aftermath(place, [bar(1, 120, 105)], 120)).toMatchObject({ result: 'nevyplnilo se' });
  });
  it('přehled je od nejnovějšího, neprozradí pozdější dny a výsledek drží i bez svíček', () => {
    const at = (time: number, more = {}) => ({ ...hindsight(time), ...more }) as Extract<MentorRecord, { kind: 'hindsight' }>;
    const bars: MentorBar[] = [{ time: 6_400, open: 100, high: 104, low: 99, close: 103 }], saved = { best: 20, worst: 3, result: 'TP' as const, r: 2 };
    const { list, later } = placeRows([at(5_000, { after: saved }), at(10_000), at(4_000), at(20_000)], bars, 10_000, String);
    expect([list.map(row => row.item.time), later]).toEqual([[10_000, 5_000, 4_000], 1]);
    expect(list.map(row => [row.here, row.after])).toEqual([[true, { best: 4, worst: 1 }], [false, saved], [false, null]]);
    expect(aftermathText(saved)).toMatch(/^TP, \+2,0 R, do hodiny 20 .* pro a 3 .* proti$/);
  });
  it('nejde do obchodů a před koncem session neprozradí, co přišlo', () => {
    const history = mentorHistory([{ id: 'a', mentor: [hindsight(10_000), hindsight(20_000, false)] }]);
    expect([history.hindsights.length, history.entries.length, history.levels.size, history.seenTrades]).toEqual([2, 0, 0, 0]);
    expect(hindsightData(history.hindsights, 10_000, String)).toHaveLength(1);
    expect(hindsightData(history.hindsights, 9_999, String)).toBeUndefined();
    const memories = readMemories([{ id: 'a', mentor: [hindsight(10_000)] }]);
    expect(memories[0].text).toContain('když už věděl');
    expect(visibleMemories(memories, 9_000)).toEqual([]);
  });
});

/** Rovný trh 100, nad kterým jde zahrát potřebný tvar. */
const HOUR = 3_600, START = Date.UTC(2026, 0, 4, 23) / 1000; // neděle 18:00 New York
const hour = (i: number, low: number, high: number, close = (low + high) / 2): MentorBar => ({ time: START + i * HOUR, open: (low + high) / 2, high, low, close });

describe('vyšší rámce', () => {
  it('otevřená 1H FVG zmizí vyplněním a běžící hodina se jako zavřená netváří', () => {
    const hours = [hour(0, 95, 100), hour(1, 99, 110, 109), hour(2, 106, 112), hour(3, 107, 113)], minute = (i: number, low: number): MentorBar => ({ time: START + 4 * HOUR + i * 60, open: 110, high: 111, low, close: 110 });
    const read = (bars: MentorBar[]) => readHtf(bars, hours, bars.at(-1)!.time).frames.find(row => row.frame === '1H')!.gaps;
    expect(read([minute(0, 109)])).toMatchObject([{ side: 'long', bottom: 100, top: 106, touched: false }]);
    expect(read([minute(0, 109), minute(1, 104)])).toMatchObject([{ touched: true }]);
    expect(read([minute(0, 109), minute(1, 99)])).toEqual([]);
  });
  it('týden začíná v neděli a minulý je jen z celých dat', () => {
    const week = 7 * 24, rows = [-2, -1, 0].flatMap(w => [hour(w * week + 1, 90 + w, 110 + w), hour(w * week + 30, 95, 105)]);
    const now = START + 40 * HOUR, bars: MentorBar[] = [{ time: now, open: 100, high: 100, low: 100, close: 100 }];
    expect(readHtf(bars, rows, now).week).toEqual({ high: 110, low: 90, previous: { high: 109, low: 89 } });
    expect(readHtf(bars, rows.slice(2), now).week).toMatchObject({ previous: null });
    expect(readHtf(bars, rows.slice(4), now).week).toBeNull();
  });
  it('nic po kurzoru výsledek nezmění', () => {
    const bars = generateDay().bars, cut = bars[600].time;
    expect(readHtf(bars, [], cut)).toEqual(readHtf(bars.slice(0, 601), [], cut));
  });
});

describe('podklady pro model', () => {
  const bars = generateDay().bars, clock = mentorClock('Europe/Prague'), facts = readMentorFacts(bars, bars[620].time)!, then = readMentorFacts(bars, bars[500].time)!;
  const input = { symbol: 'MNQ', bars, facts, steps: [], rules: [], clock, orders: [], strategy: { name: 'HTF kontext', text: '4H směr' }, hindsights: [['den', 'long', 'vzal by', 'proč', 'trh']] as never };
  const state = (text: string) => JSON.parse(/^Stav: (.*)$/m.exec(text)![1]);
  it('strategie jde na začátku a znovu jen po změně', () => {
    expect(JSON.parse(agentIntro(input).slice('Začátek: '.length))).toMatchObject({ strategie: { nazev: 'HTF kontext' }, zpetne: [['den', 'long', 'vzal by', 'proč', 'trh']] });
    const first = agentMessage(input, 'message', 'x', null);
    expect([state(first.text).strategie, state(first.text).zpetne]).toEqual([undefined, undefined]);
    expect(state(agentMessage({ ...input, strategy: null }, 'message', 'x', first.known).text).strategie).toBe('původní');
  });
  it('místo se posuzuje podle chvíle před ním a příkaz se k němu nenabízí', () => {
    const { text } = agentMessage({ ...input, trigger: 'hindsight', spot: { misto: { side: 'long' }, facts: then, potom: { best: 12, worst: 3 } } }, 'hindsight', 'Long', null), sent = state(text);
    expect(sent.tehdy.m1.at(-1)[0]).toBe(clock(then.time));
    expect(sent).toMatchObject({ misto: { side: 'long' }, potom: { best: 12 } });
    const old = bars[400], raw = JSON.stringify({ say: 'Vzal.', draw: [{ kind: 'line', from: clock(old.time), to: clock(old.time + 300), top: old.close, label: 'tady' }], order: { side: 'long', entry: facts.price - 5, stop: facts.price - 15, target: facts.price + 20 } });
    const answer = readChatReply(raw, { ...input, trigger: 'hindsight' });
    expect(answer.order).toBeUndefined();
    expect(answer.story?.marks[0].from).toBe(old.time);
  });
  it('nový backtest bez záznamů má prázdný seznam', () => {
    expect(hindsightsOf(undefined)).toEqual([]);
    expect(hindsightsOf(null)).toEqual([]);
  });
});
