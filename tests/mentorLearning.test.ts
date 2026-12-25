import { describe, expect, it } from 'vitest';
import { generateDay } from '../mockups/replay-glass/data';
import { chatContext, readChatReply } from '../services/mentorChat';
import { readMentorFacts, swingBehind, type MentorBar } from '../services/mentorFacts';
import { MIN_ENTRIES, brokenText, checkEntry, checkText, readRuleCheck, ruleFit, whyNot, type EntryMeasure, type MeasuredEntry, type RuleCheck } from '../services/mentorLearning';
import { entryNote, mentorClock } from '../services/mentorTalk';
import { mentorHistory, trimMentorRecords, type MentorRecord, type MentorRule } from '../services/mentorTraining';

const base: EntryMeasure = { side: 'long', window: 'ny', start: 1, minute: 20, breaks: 1, bounce: 'band', fvg: 'edge', stop: 1, risk: 8, rr: 2, target: 'band', loss: null, objection: null };
const entry = (part: Partial<EntryMeasure> = {}, r: number | null = null, id = Math.random().toString()): MeasuredEntry => ({ id, time: 1, measure: { ...base, ...part }, r });
const tight: RuleCheck = { when: [], must: [{ f: 'stop', op: '<=', v: 2 }] };

describe('měřitelná pravidla', () => {
  it('spočítá shodu i výsledky a co nejde změřit, nepočítá', () => {
    const fit = ruleFit(tight, [entry({}, 2), entry({ stop: 5 }, -1), entry({ stop: null }, 3), entry()]);
    expect(fit).toEqual({ n: 3, ok: 2, kept: { n: 1, r: 2 }, broken: { n: 1, r: -1 } });
  });
  it('platí jen pro vstupy, kterých se týká', () => {
    const check: RuleCheck = { when: [{ f: 'side', op: '=', v: 'short' }], must: tight.must };
    expect(checkEntry(check, base)).toBeNull();
    expect(checkEntry(check, { ...base, side: 'short', stop: 5 })).toBe(false);
    // Bez dřívější ztráty nejde odstup od ní porušit.
    expect(checkEntry({ when: [], must: [{ f: 'loss', op: '>=', v: 3 }] }, base)).toBeNull();
  });
  it('sám smí mentor přijít až s většinovým zvykem z dost vstupů', () => {
    expect(whyNot(ruleFit(tight, Array.from({ length: MIN_ENTRIES - 1 }, () => entry())))).toContain('málo vstupech');
    expect(whyNot(ruleFit(tight, Array.from({ length: MIN_ENTRIES }, () => entry())))).toBeNull();
    expect(whyNot(ruleFit(tight, Array.from({ length: 10 }, (_, i) => entry({ stop: i < 5 ? 1 : 9 }))))).toContain('5 z 10');
    // Většinový zvyk, který prodělává víc než opak, za pravidlo nestojí.
    expect(whyNot(ruleFit(tight, Array.from({ length: 14 }, (_, i) => (i < 9 ? entry({}, -1) : entry({ stop: 9 }, 1)))))).toContain('mimo něj');
  });
  it('nesrozumitelná podmínka zahodí celé měření', () => {
    expect(readRuleCheck({ when: [['side', '=', 'long']], must: [['stop', '<=', 2]] })).toEqual({ when: [{ f: 'side', op: '=', v: 'long' }], must: [{ f: 'stop', op: '<=', v: 2 }] });
    for (const bad of [
      { must: [['stop', '<=', 2], ['nálada', '=', 1]] }, { must: [['stop', '<=', '2']] }, { must: [['side', '>=', 'long']] }, { must: [['constructor', '=', 1]] },
      { must: [] }, { must: [['stop', '<=', NaN]] }, { quiet: 'revenge' }, { quiet: 'sl-none' }, 'stop', null,
    ]) expect(readRuleCheck(bad)).toBeUndefined();
  });
  it('řekne česky, co měří a co nesedí', () => {
    expect(checkText({ when: [{ f: 'window', op: '=', v: 'ny' }], must: tight.must })).toBe('Když New York: SL nejvýš 2 b. za swingem');
    expect(brokenText(tight, { ...base, stop: 5.25 })).toBe('má být SL nejvýš 2 b. za swingem, teď SL 5,25 b. za swingem');
  });
});

describe('historie pro učení', () => {
  const record = (id: string, part = {}): MentorRecord => ({ id: `e${id}`, kind: 'entry', time: 5, at: 1, orderId: id, side: 'long', level: null, watch: null, tags: [], plan: true, measure: base, ...part });
  const trade = { positionId: 'a', pnl: 200, riskAmount: 100, entryTime: 5 };
  it('kopie backtestu vstup nezdvojí a známý den nemá výsledek', () => {
    const history = mentorHistory([{ id: '1', mentor: [record('a')], closedTrades: [trade] }, { id: '2', mentor: [record('a'), record('b', { replayed: true })], closedTrades: [trade, { ...trade, positionId: 'b' }] }]);
    expect(history.entries.map(e => [e.id, e.r])).toEqual([['a', 2], ['b', null]]);
  });
  it('částečně zavřený obchod ještě nemá výsledek', () => {
    const source = { id: '1', mentor: [record('a')], closedTrades: [trade] };
    expect(mentorHistory([{ ...source, positions: [{ positionId: 'a' }] }]).entries[0].r).toBeNull();
    expect(mentorHistory([{ ...source, positions: [] }]).entries[0].r).toBe(2);
  });
  it('pravidlo si nese měření a odmítnutý návrh přežije přetočení', () => {
    const list: MentorRecord[] = [{ id: 'r', kind: 'rule', time: 9, at: 1, text: 'SL těsně', check: tight }, { id: 'n', kind: 'refuse', time: 9, at: 1, text: 'Jen ráno' }];
    const history = mentorHistory([{ id: '1', mentor: trimMentorRecords(list, 0, new Set()) }]);
    expect(history.rules[0].check).toEqual(tight);
    expect(history.refused).toEqual(['Jen ráno']);
  });
});

const bars: MentorBar[] = generateDay().bars.map(bar => ({ ...bar, time: bar.time - 3600 }));
const clock = mentorClock('Europe/Prague'), day = (hour: number, minute = 0) => Date.UTC(2025, 10, 12, hour - 1, minute) / 1000;
/** První chvíle dne, kdy je vstup po trendu na hraně FVG v pořádku. */
const found = (() => {
  for (let time = day(9); time < day(17); time += 60) {
    const facts = readMentorFacts(bars, time), gap = facts?.trend?.gap;
    if (!facts?.window || !gap) continue;
    const side = facts.trend!.side, dir = side === 'long' ? 1 : -1, at = dir > 0 ? gap.top : gap.bottom, edge = dir > 0 ? gap.bottom : gap.top;
    const pivot = swingBehind(bars, time, side, at)?.price ?? edge, stop = (dir > 0 ? Math.min(edge, pivot) : Math.max(edge, pivot)) - dir;
    const target = facts.bands.filter(b => (b.price - at) * dir > 5).sort((a, b) => (a.price - b.price) * dir)[0]?.price;
    const order = { id: 'o', side, entry: at, stop, target, limit: true };
    if (target !== undefined && entryNote({ facts, bars, clock, answers: [], order }).topic === 'valid') return { facts, order, dir };
  }
  throw new Error('Vzorový den nemá platný vstup.');
})();
const judge = (check?: RuleCheck, order = found.order) => entryNote({ facts: found.facts, bars, clock, answers: [], order, rules: check ? [{ id: 'r', text: 'Moje pravidlo', at: 1, check } satisfies MentorRule] : [{ id: 'r', text: 'Jen slovy', at: 1 }] });

describe('hlídač a potvrzená pravidla', () => {
  it('změří platný vstup', () => {
    expect(judge()).toMatchObject({ topic: 'valid', plan: true, measure: { side: found.order.side, fvg: 'edge', stop: 1, target: 'band', window: found.facts.window, objection: null } });
  });
  it('dodržené pravidlo nic nemění, porušené zruší „validní“ a zeptá se', () => {
    expect(judge(tight).topic).toBe('valid');
    const note = judge({ when: [], must: [{ f: 'stop', op: '>=', v: 3 }] });
    expect(note).toMatchObject({ topic: 'rule', plan: false, asks: true });
    expect(note.lead).toContain('má být SL aspoň 3 b. za swingem, teď SL 1 b. za swingem');
    expect(note.steps!.at(-1)).toMatchObject({ label: 'Tvoje pravidlo: Moje pravidlo', ok: false });
  });
  it('vypnutá námitka zmizí, ale v číslech zůstane, aby šlo pravidlo dál ověřovat', () => {
    const near = { ...found.order, stop: found.order.stop + found.dir * 1.5 };
    expect(judge(undefined, near)).toMatchObject({ topic: 'sl', plan: false, measure: { objection: 'sl' } });
    const note = judge({ when: [], must: [], quiet: 'sl' }, near);
    expect(note).toMatchObject({ topic: 'valid', plan: true, measure: { objection: 'sl' } });
    expect(note.marks.some(mark => mark.id === 'stop')).toBe(false);
  });
  it('chybějící SL žádné pravidlo neomluví', () => {
    expect(judge({ when: [], must: [], quiet: 'sl' }, { ...found.order, stop: undefined as unknown as number })).toMatchObject({ topic: 'sl-none', plan: false });
  });
});

describe('rozbor okna', () => {
  const entries = Array.from({ length: 6 }, (_, i) => entry({}, 1, String(i)));
  const input = { symbol: 'MNQ', bars, facts: found.facts, clock, steps: [], rules: [{ id: 'r1', text: 'SL těsně', at: 1, check: tight }], orders: [], trigger: 'review' as const, entries, refused: ['Jen ráno'], review: { window: 'ny' as const, entries: [], signals: [] } };
  const reply = (check: unknown, more = {}) => readChatReply(JSON.stringify({ say: 'Rozbor', rule: 'Nové', check }), { ...input, ...more });
  it('pošle vstupy, shodu pravidel i odmítnuté návrhy', () => {
    const context = JSON.parse(chatContext(input));
    expect(context.all).toHaveLength(6);
    expect(context.rules[0].fit).toMatchObject({ n: 6, ok: 6 });
    expect(context.refused).toEqual(['Jen ráno']);
    expect(chatContext({ ...input, entries: Array.from({ length: 200 }, () => entry()) }).length).toBeLessThanOrEqual(46_000);
    expect(JSON.parse(chatContext({ ...input, trigger: 'message' as never })).all).toBeUndefined();
  });
  it('vlastní návrh mentora projde, jen když na datech sedí', () => {
    expect(reply({ must: [['stop', '<=', 2]] }).rule).toMatchObject({ text: 'Nové', check: tight });
    expect(reply({ must: [['stop', '>=', 9]] })).toMatchObject({ held: expect.stringContaining('0 z 6') });
    expect(reply({ must: [['stop', '>=', 9]] }).rule).toBeUndefined();
    expect(reply(undefined).rule).toBeUndefined();
  });
  it('co vysvětlil Filip, se nabídne i bez dat', () => {
    expect(reply({ must: [['stop', '>=', 9]] }, { trigger: 'message' }).rule?.check).toBeDefined();
    expect(reply(undefined, { trigger: 'message' }).rule).toEqual({ text: 'Nové' });
  });
});
