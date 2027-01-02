import { describe, expect, it } from 'vitest';
import { alikeCases, alikeness, caseData, casesOf, knowScore, knowText, losing, prepLessons, readGuess, readLesson, readStand, settled, stopsAllowed, visibleCases, type MentorCase } from '../services/mentorCases';
import { placeTitle, recapPlaces } from '../services/mentorRecap';
import { agentSay, readAgentReply } from '../services/mentorAgentChat';
import { readMemories, visibleMemories } from '../services/mentorMemory';
import { trimMentorRecords, type MentorRecord, type MentorSource } from '../services/mentorTraining';
import { readMentorFacts } from '../services/mentorFacts';
import { mentorClock } from '../services/mentorTalk';
import { generateDay } from '../mockups/replay-glass/data';
import type { EntryMeasure } from '../services/mentorLearning';

const T = 1_700_000_000, DAY = 86_400;
const shape = (over: Partial<EntryMeasure> = {}): EntryMeasure => ({ side: 'long', window: 'ny', start: T, minute: 20, breaks: 2, bounce: 'band', fvg: 'edge', stop: 1, risk: 10, rr: 2, target: 'band', loss: null, objections: [], ...over } as EntryMeasure);
const spot = (id: string, time: number, over: object = {}): MentorRecord => ({ id: `case:${id}`, kind: 'case', time, at: time * 1000, about: id, side: 'long', shape: shape(), mine: true, ...over }) as MentorRecord;
const entry = (id: string, time: number, over: object = {}): MentorRecord => ({ id: `entry:${id}`, kind: 'entry', time, at: time * 1000, orderId: id, side: 'long', plan: true, level: null, watch: null, tags: [], measure: shape(), ...over }) as MentorRecord;
const trade = (id: string, exitTime: number, pnl: number) => ({ positionId: id, pnl, riskAmount: 100, exitTime });
const source = (mentor: MentorRecord[], closedTrades: object[] = []) => ({ id: 'a', mentor, closedTrades }) as unknown as MentorSource;

describe('případy', () => {
  it('vstup krátce po mentorově nápadu je jeden případ a drží tip i důvod', () => {
    const [only, ...rest] = casesOf([source([spot('x', T, { guess: true }), entry('o', T + 300)], [trade('o', T + 900, 200)])]);
    expect(rest).toHaveLength(0);
    expect(only).toMatchObject({ take: true, sure: true, mine: true, guess: true, r: 2 });
  });
  it('nevyužitý nápad je slabší „nevzal“, s důvodem jistý', () => {
    const list = casesOf([source([spot('x', T), spot('y', T + 3600, { take: false, why: 'bez odrazu to neberu' })])]);
    expect(list.map(item => [item.take, item.sure, item.why])).toEqual([[false, false, ''], [false, true, 'bez odrazu to neberu']]);
  });
  it('dokud může Filip ještě vstoupit, rozhodnuto není', () => expect(casesOf([source([spot('x', T)])], T + 60)).toHaveLength(0));
  it('výsledek ani názor z budoucnosti se neukážou', () => {
    const all = casesOf([source([entry('o', T), { id: 'again:entry:o', kind: 'again', time: T + 7200, at: 9, about: 'entry:o', take: false, text: 'pozdě' } as MentorRecord], [trade('o', T + 3600, -100)])]);
    expect(visibleCases(all, T - 1)).toHaveLength(0);
    expect(visibleCases(all, T + 60)[0]).toMatchObject({ r: undefined, again: undefined });
    expect(visibleCases(all, T + 7300)[0]).toMatchObject({ r: -1, again: { take: false } });
  });
  it('vzdálená budoucnost jen bez cen', () => {
    const [far] = visibleCases(casesOf([source([spot('x', T + 60 * DAY, { take: false, why: 'pod 25120 ne' })])]), T);
    expect(far).toMatchObject({ later: true, why: 'pod … ne' });
    expect(JSON.stringify(caseData(alikeCases([far], shape()), () => '1. 1.'))).toContain('z jiného období');
  });
  it('podobnost rozliší směr i strukturu', () => {
    expect(alikeness(shape(), shape())).toBe(1);
    expect(alikeness(shape(), shape({ side: 'short', breaks: 0, bounce: 'none', fvg: 'none' as never }))).toBeLessThan(0.6);
  });
  it('tři stejná rozhodnutí stačí, jedno opačné ne', () => {
    const row = (i: number, take: boolean) => spot(String(i), T + i * 3600, { take, why: 'bez odrazu to nechci' });
    const like = (rows: MentorRecord[]) => alikeCases(visibleCases(casesOf([source(rows)]), T + DAY), shape());
    expect(settled(like([row(1, false), row(2, false), row(3, false)]))).toBe(false);
    expect(settled(like([row(1, false), row(2, false), row(3, true)]))).toBeNull();
    expect(settled(like([row(1, false), row(2, false)]))).toBeNull();
  });
  it('opačné rozhodnutí je vidět i mezi mnoha stejnými', () => {
    const rows = Array.from({ length: 8 }, (_, i) => spot(String(i), T + i * 3600, { take: i === 0 ? false : true, why: 'něco k tomu řekl' }));
    expect(alikeCases(visibleCases(casesOf([source(rows)]), T + DAY), shape()).rows.some(row => !row.item.take)).toBe(true);
  });
  it('ztrátový zvyk hlásí až od dvaceti obchodů a jen když to není smůla', () => {
    const mixed = (n: number, wins: number, win: number) => Array.from({ length: n }, (_, i) => (i < wins ? win : -1));
    expect(losing(mixed(19, 0, 0))).toBe(false); expect(losing(mixed(20, 1, 2))).toBe(true);
    // Součet je záporný, ale jedna další výhra by ho otočila.
    expect(losing(mixed(20, 4, 3))).toBe(false);
  });
});

describe('jak Filipa zná', () => {
  const judged = (n: number, hit: (i: number) => boolean) => Array.from({ length: n }, (_, i) => ({ id: String(i), at: i, take: i % 2 === 0, guess: hit(i) ? i % 2 === 0 : i % 2 !== 0 }) as unknown as MentorCase);
  it('bez tipů nic netvrdí a zastavuje', () => { const score = knowScore([]); expect(score.n).toBe(0); expect(stopsAllowed(score)).toBe(3); expect(knowText(score)).toContain('Zatím'); });
  it('čím líp zná, tím míň zastavuje, nakonec vůbec', () => expect([0.5, 0.7, 0.8, 1].map(share => stopsAllowed(knowScore(judged(20, i => i < share * 20))))).toEqual([3, 2, 1, 0]));
  it('vstup, který nečekal, je chyba', () => {
    const cases = [...judged(10, () => true), { id: 'z', at: 99, take: true } as unknown as MentorCase];
    expect(knowScore(cases)).toMatchObject({ n: 11, hit: 10 });
  });
  it('nerozhodnutá situace se do znalosti nepočítá, dokud na ni může vstoupit', () => {
    const open = [source([spot('x', T, { guess: true })])];
    expect(knowScore(casesOf(open, T + 60)).n).toBe(0); expect(knowScore(casesOf(open, T + 1000)).n).toBe(1);
  });
  it('výsledky z už známého dne ztrátový zvyk netvoří, důvod zůstane', () => {
    const rows = (over: object) => alikeCases(visibleCases(casesOf([source(Array.from({ length: 20 }, (_, i) => entry(String(i), T + i * 3600, over)), Array.from({ length: 20 }, (_, i) => trade(String(i), T + i * 3600 + 60, -100)))]), T + 2 * DAY), shape());
    expect(rows({})).toMatchObject({ n: 20, done: 20, bad: true });
    expect(rows({ replayed: true })).toMatchObject({ n: 20, done: 0, bad: false });
  });
  it('pořád stejný tip není znalost', () => {
    const lazy = Array.from({ length: 30 }, (_, i) => ({ id: String(i), at: i, take: false, guess: false }) as unknown as MentorCase);
    expect(stopsAllowed(knowScore(lazy))).toBe(3); expect(knowText(knowScore(lazy))).toContain('zatím neznám');
  });
});

describe('čtení odpovědi', () => {
  const tape = generateDay().bars, facts = readMentorFacts(tape, tape[500].time)!;
  const input = { bars: tape, facts, clock: mentorClock('Europe/Prague'), rules: [] } as unknown as Parameters<typeof readAgentReply>[1];
  it('tip se neukáže ani během psaní', () => {
    const full = 'Filip: nevezme\nBeru. Hezký odraz.';
    for (let i = 1; i <= 'Filip: nevezme'.length; i += 1) expect(agentSay(full.slice(0, i))).toBe('');
    expect(agentSay(full)).toBe('Beru. Hezký odraz.'); expect(agentSay('Fib je nahoře.')).toBe('Fib je nahoře.'); expect(agentSay('Filipe, počkej.')).toBe('Filipe, počkej.');
    expect(readGuess('Filip: vezme\n-')).toEqual({ guess: true, rest: '-' });
  });
  it('stejná věta před kresbou a po ní se ukáže jednou', () => {
    const first = 'Dnes long: Asie low je sebrané, takže od VWAP beru první 1m FVG. Zruší to close pod −1. deviací, pak long nechám být.', second = 'Dnes long: Asie low je sebrané, takže od VWAP beru první 1m FVG. Zruší to close pod −1. deviací.';
    for (let i = 1; i <= second.length; i += 1) expect(agentSay(`${first}\n${second.slice(0, i)}`)).toBe(first);
    expect(agentSay('Beru.\nTP dej na VWAP.')).toBe('Beru.\nTP dej na VWAP.');
  });
  it('mlčení si tip nechá', () => expect(readAgentReply({ text: 'Filip: nevezme\n-', tools: [] }, input)).toMatchObject({ guess: false, say: null }));
  it('poučení', () => {
    expect(readLesson('Příště: bez odrazu počkám.')).toEqual({ lesson: 'bez odrazu počkám.', rest: '' });
    expect(readAgentReply({ text: '-', tools: [] }, input).lesson).toBeUndefined();
  });
  it('odpověď napsaná do chatu', () => {
    expect(['ne, nemá odraz', 'Neberu to', 'nebral bych'].map(readStand)).toEqual([false, false, false]);
    expect(['jo', 'beru taky', 'Přesně'].map(readStand)).toEqual([true, true, true]);
    expect(['nevím', 'kde vidíš SL?', 'jojo ale', 'nejdřív zlom', 'neutrálně', 'okolo VWAP'].map(readStand)).toEqual([null, null, true, null, null, null]);
  });
});

describe('ráno a rozbor dne', () => {
  const morning = (time: number, over: object) => ({ id: `myprep:${time}`, kind: 'myprep', time, at: time, day: 'd', session: 'ny', text: 'Long od 25120.', ...over }) as MentorRecord;
  it('z ranních rozborů jdou jen ty s odpovědí a nic z blízké budoucnosti', () => {
    expect(prepLessons([source([morning(T, { diff: 'čekám short' }), morning(T + 10, {}), morning(T + DAY, { agree: true }), morning(T + 90 * DAY, { agree: true })])], T + 60))
      .toEqual([{ jak: 'Long od ….', filip: 'viděl to stejně', pouceni: undefined }, { jak: 'Long od 25120.', filip: 'čekám short', pouceni: undefined }]);
  });
  it('nejvýš pět míst, neshody a ztráty napřed, už probraná ne', () => {
    const rows = Array.from({ length: 9 }, (_, i) => entry(`o${i}`, T + i * 600)), trades = rows.map((_, i) => trade(`o${i}`, T + i * 600 + 60, i < 7 ? -100 : 200));
    const places = recapPlaces(casesOf([source(rows, trades)]), T, T + 7200, new Set(['entry:o0']));
    expect(places).toHaveLength(5); expect(places.every(place => place.r === -1 && place.about !== 'entry:o0')).toBe(true);
    expect(placeTitle({ take: true, mine: false, r: -1 })).toBe('Vzal jsi to, já ne, -1 R');
  });
  it('do vzpomínek jde neshoda s důvodem jako jeho odpověď', () => {
    const memories = readMemories([source([spot('x', T, { take: false, why: 'nemá odraz', lesson: 'čekat na odraz' }), spot('y', T)])]);
    expect(visibleMemories(memories, T + 60)).toMatchObject([{ kind: 'answer' }]); expect(memories[0].text).toContain('čekat na odraz');
  });
  it('po přetočení zůstane, co Filip napsal, holý tip ne', () => expect(trimMentorRecords([spot('x', T, { why: 'nemá odraz' }), spot('y', T)], T - 60, new Set())).toHaveLength(1));
});
