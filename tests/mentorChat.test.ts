import { describe, expect, it } from 'vitest';
import { MAX_MESSAGE, chatContext, chatExample, chatQuestion, lastSim, partialSay, readChatReply } from '../services/mentorChat';
import { readMentorFacts, type MentorBar } from '../services/mentorFacts';
import { mentorClock } from '../services/mentorTalk';
import { mentorHistory, trimMentorRecords, type MentorRecord } from '../services/mentorTraining';
import { generateDay } from '../mockups/replay-glass/data';

const bars: MentorBar[] = generateDay().bars.map(bar => ({ ...bar, time: bar.time - 3600 }));
const cut = Date.UTC(2025, 10, 12, 8, 40) / 1000, clock = mentorClock('Europe/Prague');
const facts = readMentorFacts(bars, cut)!;
const input = { symbol: 'MNQ', bars, facts, clock, steps: [], rules: [{ id: 'r1', text: 'Jen v okně.', at: 1 }], orders: [] };

describe('rozhovor s mentorem', () => {
  it('model nedostane nic po kurzoru, ani když volající pošle celý den', () => {
    const context = JSON.parse(chatContext(input));
    expect(context.m1.at(-1)[0]).toBe('09:40');
    expect(context.m5.at(-1)[2]).toBe(Math.max(...bars.filter(b => b.time >= cut && b.time <= cut).map(b => b.high)));
    expect(chatContext(input)).toBe(chatContext({ ...input, bars: bars.filter(b => b.time <= cut) }));
  });
  it('vejde se do přenosu i s nejdelší zprávou a spoustou pravidel', () => {
    for (const trigger of ['message', 'entry', 'market', 'view'] as const) expect(chatQuestion(trigger, 'x'.repeat(5_000)).length).toBeLessThanOrEqual(3_000);
    expect(chatQuestion('message', 'x'.repeat(MAX_MESSAGE))).toContain('x'.repeat(MAX_MESSAGE));
    const rules = Array.from({ length: 200 }, (_, i) => ({ id: `r${i}`, text: 'p'.repeat(280), at: i }));
    expect(chatContext({ ...input, rules }).length).toBeLessThanOrEqual(46_000);
  });
  it('nakreslí jen to, co leží mezi odkrytými svíčkami', () => {
    const at = '09:35', price = facts.price;
    const reply = readChatReply('```json\n' + JSON.stringify({ say: 'Koukej sem', draw: [
      { kind: 'zone', from: at, to: '09:40', top: price + 2, bottom: price - 2, label: 'FVG' },
      { kind: 'line', from: at, to: '09:50', top: price }, { kind: 'line', from: at, to: '09:40', top: price * 2 }, { kind: 'html', from: at, to: at, top: price },
    ] }) + '\n```', input);
    expect(reply.say).toBe('Koukej sem');
    expect(reply.story!.marks).toHaveLength(1);
  });
  it('pravidlo je jen návrh a nahradit smí jen existující', () => {
    expect(readChatReply('{"say":"a","rule":"Nové","replaces":"r1"}', input).rule).toEqual({ text: 'Nové', replaces: 'r1' });
    expect(readChatReply('{"say":"a","rule":"Nové","replaces":"cizí"}', input).rule).toEqual({ text: 'Nové' });
  });
  it('mlčení, prostý text a rozbitý JSON', () => {
    expect(readChatReply('{"say":null}', input).say).toBeNull();
    expect(readChatReply('Prostě ahoj', input).say).toBe('Prostě ahoj');
    expect(readChatReply('{"say":"useknut', input).say).toBeNull();
  });
});

describe('rychlost a vlastní čísla', () => {
  it('z rozepsané odpovědi ukáže jen hotový text', () => {
    const raw = JSON.stringify({ say: 'Nech ho, „spodní“ FVG\nje \\ riziko.', draw: [{ label: 'x' }] }), whole = JSON.parse(raw).say as string;
    for (let i = 0; i <= raw.length; i += 1) expect(whole.startsWith(partialSay(raw.slice(0, i)))).toBe(true);
    expect(partialSay(raw)).toBe(whole);
    expect(partialSay('{"say": "půl \\u01')).toBe('půl ');
    expect(partialSay('{"say":null}')).toBe('');
    expect(partialSay('Prostě ahoj')).toBe('');
  });
  it('ke zprávě a vstupu přidá, jak Filipovi vycházely podobné vstupy, bez neuzavřených', () => {
    const measure = { side: 'long', window: 'london', start: 1, minute: 5, breaks: 1, bounce: 'band', fvg: 'edge', stop: 1, risk: 10, rr: 3, target: 'band', loss: null, objection: null } as const;
    const entries = [{ id: 'a', time: 1, measure, r: 3 }, { id: 'b', time: 2, measure: { ...measure, side: 'short' as const }, r: -1 }, { id: 'c', time: 3, measure, r: null }];
    const { mine } = JSON.parse(chatContext({ ...input, trigger: 'message', entries }));
    expect(mine.all).toEqual({ n: 2, won: 1, avgR: 1 });
    expect(mine['side=long']).toEqual({ n: 1, won: 1, avgR: 3 });
    expect(JSON.parse(chatContext({ ...input, trigger: 'market', entries })).mine).toBeUndefined();
    expect(JSON.parse(chatContext({ ...input, trigger: 'message' })).mine).toBeUndefined();
  });
});

describe('příklady a vlastní pohled', () => {
  it('příklad nese Filipovy kresby a vrátí se modelu u pravidla', () => {
    const example = chatExample(input, [{ tool: 'Rectangle', points: [[cut, 25_000.123], [cut, 24_990]] }]);
    expect(example).toMatchObject({ at: '2025-11-12 09:40', drawings: ['Rectangle 09:40 25000.12, 09:40 24990'] });
    const history = mentorHistory([{ id: 'a', mentor: [{ id: 'r', kind: 'rule', time: 1, at: 1, text: 'x', example }] }]);
    expect(JSON.parse(chatContext({ ...input, rules: history.rules })).rules[0].example).toEqual(example);
  });
  it('počítá, jak často pohled seděl, a přetočení verdikt nesmaže', () => {
    const view = (id: string, ok: boolean): MentorRecord => ({ id, kind: 'view', time: 50, at: 1, ok });
    expect(mentorHistory([{ id: 'a', mentor: [view('1', true), view('2', false)] }]).views).toEqual({ n: 2, ok: 1 });
    expect(trimMentorRecords([view('1', true)], 10, new Set())).toHaveLength(1);
  });
});

describe('potvrzená pravidla', () => {
  const rule = (id: string, at: number, replaces?: string): MentorRecord => ({ id, kind: 'rule', time: 50, at, text: id, replaces, replayed: true });
  it('platí napříč backtesty, nové nahradí staré a zapomenuté zmizí', () => {
    const history = mentorHistory([{ id: 'a', mentor: [rule('r1', 1), rule('r3', 3)] }, { id: 'b', mentor: [rule('r2', 2, 'r1'), { id: 'f', kind: 'forget', time: 1, at: 4, answer: 'r3' }] }]);
    expect(history.rules.map(r => r.id)).toEqual(['r2']);
  });
  it('přetočení pravidlo nesmaže', () => {
    expect(trimMentorRecords([rule('r1', 1)], 10, new Set())).toHaveLength(1);
  });
  it('předvede vlastní svíčky za kurzorem a příště na ně naváže', () => {
    const p = facts.price, bars = [[p, p + 3, p - 1, p + 2, null], [p + 2, p + 12, p + 1, p + 11, 'silný průraz'], [p + 11, p + 13, p + 9, p + 12, null]];
    const story = readChatReply(JSON.stringify({ say: 'Takhle?', sim: { level: p + 5, name: 'Asie high', bars } }), input).story!;
    const sim = story.marks.find(m => m.id === 'sim')!;
    expect(sim).toMatchObject({ kind: 'ghost', from: facts.time, up: true });
    expect(sim.ghosts![1]).toMatchObject({ slot: 2, close: p + 11, label: 'silný průraz' });
    expect(story.marks.find(m => m.id === 'level')).toMatchObject({ top: p + 5, label: 'Asie high' });
    const steps = [{ id: 'a', kind: 'astra' as const, time: facts.time, at: 1, text: 'Takhle?', story }];
    expect(JSON.parse(chatContext({ ...input, steps })).lastSim[1]).toEqual([...bars[1]]);
    expect(chatExample(input, [], [], lastSim(steps)).drawings[0]).toContain('silný průraz');
  });
  it.each(['long', 'short'] as const)('ukázkový vstup (%s): box, FVG i zlom sedí na nakreslené svíčky', side => {
    const p = facts.price, dir = side === 'long' ? 1 : -1;
    const row = (o: number, ahead: number, against: number, c: number) => [p + dir * o, p + dir * (dir > 0 ? ahead : against), p + dir * (dir > 0 ? against : ahead), p + dir * c, null];
    const bars = [row(0, 9, -0.5, 8), row(8, 8.5, 4, 5), row(5, 6, 3.5, 5.5), row(5.5, 5.8, 2, 3), row(3, 3.6, 2.4, 3.4), row(3.4, 9, 3.2, 8.5), row(8.5, 10, 6.5, 9), row(9, 9.2, 6.2, 7), row(7, 14, 6.8, 13.5)];
    const trade = { side, entry: p + dir * 6.5, stop: p + dir * 1.8, target: p + dir * 13, swing: 3, break: 6 };
    const read = (change = {}) => readChatReply(JSON.stringify({ say: 'a', sim: { bars, trade: { ...trade, ...change } } }), input).story!;
    const sim = read().marks.find(m => m.id === 'sim')!;
    expect(sim.ghostTrade).toMatchObject({ from: 8, to: 12, side, entry: trade.entry });
    expect(sim.ghostBreak).toMatchObject({ from: 3, to: 6, price: p + dir * 6 });
    expect(sim.ghostGap).toEqual({ slot: 5, top: p + dir * (dir > 0 ? 6.5 : 3.6), bottom: p + dir * (dir > 0 ? 3.6 : 6.5) });
    const steps = [{ id: 'a', kind: 'astra' as const, time: facts.time, at: 1, text: 'a', story: read() }];
    expect(JSON.parse(chatContext({ ...input, steps })).lastTrade).toMatchObject({ side, stop: trade.stop });
    // Obrácený SL, chybějící cena a limit, který nikdo nevzal: svíčky zůstanou, box ne.
    for (const bad of [{ stop: p + dir * 8 }, { target: null }, { entry: p + dir * 2.2 }]) {
      const mark = read(bad).marks.find(m => m.id === 'sim')!;
      expect(mark.ghosts).toHaveLength(9);
      expect(mark.ghostTrade).toBeUndefined();
    }
    expect(read({ swing: 6, break: 3 }).marks.find(m => m.id === 'sim')!.ghostBreak).toBeUndefined();
  });
  it('rozbitou ukázku zahodí celou', () => {
    const p = facts.price, row = [p, p + 1, p - 1, p];
    for (const bars of [[row, row], [row, row, [p, null, p, p]], [row, row, [p, p * 2, p, p]], 'svíčky']) expect(readChatReply(JSON.stringify({ say: 'a', sim: { bars } }), input).story).toBeUndefined();
  });
});

describe('ukázka svíčkami', () => {
  it('level poslaný v draw i v sim se nakreslí jednou', () => {
    const p = facts.price, bars = [[p, p + 2, p - 1, p + 1, null], [p + 1, p + 6, p, p + 5, 'průraz'], [p + 5, p + 7, p + 4, p + 6, null]];
    const read = (draw: unknown[]) => readChatReply(JSON.stringify({ say: 'a', draw, sim: { level: p + 2, name: 'Asie high', bars } }), input).story!.marks.filter(m => m.kind === 'line');
    expect(read([])).toHaveLength(1);
    expect(read([{ kind: 'line', from: '09:35', to: '09:40', top: p + 2, label: 'Asie high' }])).toHaveLength(1);
  });
});
