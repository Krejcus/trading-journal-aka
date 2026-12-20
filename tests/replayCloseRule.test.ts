import { jointCases, jointLabels, jointRequest, type JointGroup } from '../services/replayJointReview';
import { describe, it, expect } from 'vitest';
import { rulePrice, checkClose, compareClose, type CloseRule } from '../services/replayCloseRule';
import { mentorContext, mentorPrompt, localView, type Turn } from '../services/replayMentor';
import type { BacktestEntryNote, BacktestSkipNote } from '../services/backtestSessionNotes';
import type { BacktestOrderEvent } from '../services/backtestTypes';

const t = Date.parse('2026-12-17T14:30:00Z') / 1000;
const bars = [99, 100, 101, 103, 101, 99, 97, 96].map((close, i) => ({
  time: t + i * 60,
  open: 100,
  high: Math.max(close, 104),
  low: Math.min(96, close),
  close,
}));
const rule: CloseRule = { minutes: 2, price: '100.25', relation: 'above' };
const plan: Turn = {
  id: 'a',
  text: '',
  reply: '',
  source: 'pravidla',
  time: t,
  created: 1,
  symbol: 'MNQ',
  plan: { watch: 'test', why: 'test', invalid: '', rule },
};
const revision: Turn = {
  ...plan,
  id: 'b',
  created: 4,
  time: t + 120,
  plan: { ...plan.plan!, rule: { ...rule, relation: 'below' } },
};
const entry: BacktestEntryNote = {
  id: 'e',
  kind: 'entry',
  marketTime: t + 120,
  recordedAt: 7,
  orderId: 'x',
  side: 'buy',
  text: '',
};
const event: BacktestOrderEvent = {
  id: 'ev',
  kind: 'created',
  instrument: 'MNQ',
  marketTime: t + 120,
  recordedAt: 3,
  orderId: 'x',
  runId: 'test',
};
const skipped: BacktestSkipNote = {
  id: 's',
  kind: 'skip',
  price: 99,
  side: 'buy',
  marketTime: t + 120,
  recordedAt: 6,
  reasons: [],
  text: '',
};
describe('Podmínka pro close v Replayi', () => {
  it('accepts Czech decimal prices and refuses to round', () => {
    expect(rulePrice(' 25400,25 ')).toBe(25400.25);
    for (const bad of ['', 'Infinity', 'NaN', '0', '-1', '1e4', '1.2', '10,26', '2.2501', '1,2.0'])
      expect(rulePrice(bad)).toBeUndefined();
  });
  it('uses the last complete bucket even when an unfinished one crosses the threshold', () => {
    expect(checkClose(rule, bars, t + 120)).toMatchObject({ status: 'missed', time: t, close: 100 });
    expect(checkClose(rule, bars, t + 120).text).toContain('nepotvrdil');
    expect(checkClose(rule, bars, t + 180)).toMatchObject({ status: 'met', time: t + 120, close: 103 });
    expect(checkClose({ ...rule, minutes: 5 }, bars, t + 180).status).toBe('unknown');
    expect(checkClose({ ...rule, minutes: 5 }, bars, t + 240).status).toBe('met');
  });
  it('does not count equality, missing minutes, duplicates or invalid OHLC', () => {
    for (const relation of ['above', 'below'] as const)
      expect(checkClose({ ...rule, relation, price: '100' }, bars, t + 60).status).toBe('missed');
    for (const data of [bars.slice(1), [bars[0], ...bars], [bars[0], { ...bars[1], low: 105 }]])
      expect(checkClose(rule, data, t + 120).status).toBe('unknown');
    expect(checkClose(rule, bars, t + 121).status).toBe('unknown');
  });
  it('uses the plan before the click even if a revision preceded the note on the same minute', () => {
    const ctx = mentorContext(t + 180, 'MNQ', bars, [entry, skipped], [plan, revision], [event]);
    expect(ctx.comparisons[0].confirmation).toMatchObject({
      original: { status: 'missed' },
      current: { status: 'met' },
    });
    expect(ctx.comparisons[1].confirmation).toMatchObject({
      original: undefined,
      current: { status: 'missed' },
    });
    expect(ctx.closeCounts).toEqual([
      { kind: 'entry', met: 0, missed: 1, unknown: 0, visible: 0 },
      { kind: 'skip', met: 0, missed: 0, unknown: 0, visible: 1 },
    ]);
    expect(localView(ctx, 'chat', 'Kolikrát jsem čekal na potvrzení?').reply).toContain('bez potvrzení 1×');
    expect(localView(ctx, 'chat', 'Je teď splněná podmínka?').reply).toContain('103');
    expect(localView(ctx, 'chat', 'Byla podmínka splněná?').reply).not.toContain('103');
    expect(localView(ctx, 'chat', 'Byla podmínka splněná?').reference).toBe(t);
  });
  it('does not expose prefetched minutes after rewind and preserves past evidence as time advances', () => {
    const get = (time: number, data: typeof bars) =>
      mentorContext(time, 'MNQ', data, [entry], [plan], [event]);
    const now = get(t + 120, bars.slice(0, 3));
    expect(mentorPrompt(now, '?')).toBe(mentorPrompt(get(t + 120, bars), '?'));
    expect(now.comparisons).toEqual(get(t + 420, bars).comparisons);
    expect(mentorPrompt(get(t + 60, bars), '?')).not.toContain('Zadaný long');
  });
  it('refuses to infer a rule for a repeated decision or missing click', () => {
    const ctx = mentorContext(t + 120, 'MNQ', bars, [entry, { ...skipped, replayed: true }], [plan]);
    expect(ctx.comparisons.every((c) => !c.confirmation)).toBe(true);
    expect(ctx.closeCounts.every((c) => c.met + c.missed + c.unknown === 0)).toBe(true);
  });
  it('does not carry an old rule into a plan without one', () => {
    expect(compareClose(rule, undefined, bars, t + 60).current).toBeUndefined();
    expect(compareClose(rule, undefined, bars, t + 60).text).toContain('neobsahoval');
    expect(compareClose(rule, { ...rule, price: '100,25' }, bars, t + 60).original).toBeUndefined();
  });
});

it('excludes a close already revealed at revision, but evaluates a subsequently completed bar', () => {
  const ctx = mentorContext(t + 180, 'MNQ', bars, [entry, skipped], [plan, revision], [event]);
  expect(ctx.lastSkip?.confirmation?.alreadyVisible).toBe(true);
  expect(localView(ctx, 'chat', 'Byl vstup potvrzený?').reply).toContain('Zadaný long');
  expect(localView(ctx, 'chat', 'Byl vynechaný obchod potvrzený?').reply).toContain('známý už při zápisu');
  expect(localView(ctx, 'chat', 'Kolik potvrzení?').reply).toContain('Mimo srovnání');
  const later = mentorContext(t + 180, 'MNQ', bars, [{ ...skipped, marketTime: t + 180 }], [plan, revision]);
  expect(later.closeCounts[1]).toMatchObject({ visible: 0, missed: 1 });
  expect(localView(later, 'chat', 'Byl vstup potvrzený?').reply).toContain('žádný popsaný příkaz');
});

it('does not silently treat missing bars as a failed confirmation', () => {
  const ctx = mentorContext(t + 120, 'MNQ', [], [entry], [plan], [event]);
  expect(ctx.closeCounts[0]).toMatchObject({ missed: 0, unknown: 1 });
  expect(localView(ctx, 'chat', 'Byla podmínka splněná?').reply).toContain('Chybí souvislá');
});

describe('Srovnání původní a změněné podmínky', () => {
  const change = (price: string, minutes: CloseRule['minutes'] = 2): Turn => ({
    ...revision,
    time: t + 60,
    plan: { ...revision.plan!, rule: { ...rule, minutes, price } },
  });
  const skipAt = (minute: number, id = String(minute)) => ({
    ...skipped, marketTime: t + minute * 60, id,
  });
  const at = (turn: Turn, minute: number, data = bars) =>
    mentorContext(t + minute * 60, 'MNQ', data, [skipAt(minute)], [plan, turn]);

  it('distinguishes all four outcomes and ignores equivalent decimal formats', () => {
    expect(at(change('102'), 3).changesByRule.skip).toMatchObject({ both: 1, known: 1 });
    expect(at(change('103'), 3).changesByRule.skip).toMatchObject({ lost: 1, known: 1 });
    expect(at(change('98'), 5).changesByRule.skip).toMatchObject({ gained: 1, known: 1 });
    expect(at(change('99'), 5).changesByRule.skip).toMatchObject({ neither: 1, known: 1 });
    expect(at(change('100,25'), 3).changesByRule.skip.known).toBe(0);
  });

  it('excludes a known old close even if the new timeframe just closed', () => {
    const ctx = at(change('100', 1), 2);
    expect(ctx.changesByRule.skip).toMatchObject({ known: 0, visible: 1 });
    expect(ctx.closeCounts[1].met).toBe(1);
    expect(ctx.lastSkip?.summary).toContain('Mimo srovnání');
    expect(at(change('100', 1), 3).changesByRule.skip.known).toBe(1);
    expect(at(revision, 2).changesByRule.skip.visible).toBe(1);
  });

  it('separates missing evidence, removed and added rules from failures', () => {
    const noRule = { ...plan, plan: { ...plan.plan!, rule: undefined } };
    expect(at(change('102'), 3, bars.slice(3)).changesByRule.skip).toMatchObject({ unknown: 1, known: 0 });
    expect(at({ ...change('102'), plan: noRule.plan }, 3).changesByRule.skip.removed).toBe(1);
    const ctx = mentorContext(t + 180, 'MNQ', bars, [skipAt(3)], [noRule, change('102')]);
    expect(ctx.changesByRule.skip).toMatchObject({ added: 1, known: 0 });
  });

  it('keeps the click and the skip separate and describes only requested cases', () => {
    const ctx = mentorContext(t + 300, 'MNQ', bars,
      [{ ...entry, marketTime: t + 180 }, skipAt(5)], [plan, change('98')],
      [{ ...event, recordedAt: 5, marketTime: t + 180 }]);
    expect(ctx.changesByRule.entry.both).toBe(1);
    expect(ctx.changesByRule.skip.gained).toBe(1);
    const reply = localView(ctx, 'chat', 'Kolikrát prošly vynechané obchody až po změně podmínky?').reply;
    expect(reply).toContain('Původně splněno 0/1, po změně 1/1');
    expect(reply).not.toContain('Zadané příkazy');
    expect(localView(ctx, 'chat', 'Porovnej původní a nové potvrzení u příkazů').reply).toContain('1/1');
    expect(localView(ctx, 'recap', '').reply).toContain('Jen po změně 1×');
    expect(JSON.parse(mentorPrompt(ctx, '?')).facts.changesByRule).toEqual(ctx.changesByRule);
  });

  it('does not use a later revision, replayed decision or prefetched candle', () => {
    const revised = change('98');
    const before = at(revised, 5, bars.slice(0, 6));
    const after = mentorContext(t + 300, 'MNQ', bars,
      [skipAt(5), { ...skipAt(4), replayed: true }, skipAt(7)],
      [plan, revised, { ...change('105'), id: 'later', created: 8, time: t + 300 }]);
    expect(after.changesByRule).toEqual(before.changesByRule);
    expect(after.changesByRule.skip.known).toBe(1);
    expect(mentorPrompt(before, '?')).toEqual(mentorPrompt(at(revised, 5), '?'));
    expect(mentorContext(t + 240, 'MNQ', bars, [skipAt(5)], [plan, revised]).changesByRule.skip.known).toBe(0);
  });

  it('counts decisions beyond the list and excludes duplicate ids and ambiguous clocks', () => {
    const rows = Array.from({ length: 22 }, (_, i) => skipAt(5, 'row' + i));
    const ctx = mentorContext(t + 300, 'MNQ', bars, [...rows, rows[0], { ...skipAt(5), recordedAt: 4 }],
      [plan, change('98')]);
    expect(ctx.firstComparisons).toHaveLength(20);
    expect(ctx.changesByRule.skip).toMatchObject({ known: 21, gained: 21 });
  });
});

describe('Směr a close na stejném rozhodnutí', () => {
  const first: Turn = { ...plan, plan: { ...plan.plan!, bias: 'long' } };
  const changed: Turn = { ...revision, plan: { ...revision.plan!, bias: 'short' } };
  const at = t + 180;
  const buy = { ...skipped, marketTime: at };
  const sell = { ...buy, side: 'sell' as const, id: 'sell', recordedAt: 8 };
  const question = 'Kolikrát u nevzatých seděl směr i close?';
  it('does not combine matches from different decisions or plans', () => {
    const ctx = mentorContext(at, 'MNQ', bars, [buy, sell], [first, changed]);
    expect(ctx.joint.skip).toMatchObject({ total: 2, known: 2, lost: 1, gained: 0, neither: 1, both: 0 });
    const answer = localView(ctx, 'chat', question).reply;
    expect(answer).toContain('První plán 1/2, při rozhodnutí 0/2');
    expect(answer).not.toContain('Příkazy');
    const last = localView(ctx, 'chat', 'Měl poslední vynechaný obchod směr i potvrzení?');
    expect(last.reference).toBe(at);
    expect(last.reply).toContain('První plán · jen close\nPři rozhodnutí · jen směr');
    expect(last.asksDecision).toBe(ctx.lastSkip?.decisionKey);
    expect(localView(ctx, 'recap', '').reply).toContain('Směr i close současně');
    expect(JSON.parse(mentorPrompt(ctx, question)).facts.joint).toEqual(ctx.joint);
  });
  it('counts gained and lost separately even with identical totals and unchanged rules', () => {
    const flip = { ...changed, plan: { ...changed.plan!, rule } };
    const ctx = mentorContext(at, 'MNQ', bars, [buy, sell], [first, flip]);
    expect(ctx.joint.skip).toMatchObject({ gained: 1, lost: 1, known: 2, neither: 0, both: 0 });
    expect(localView(ctx, 'chat', question).reply).toContain('Jen po změně 1×. Jen původně 1×.');
  });
  it('separates entry, skip and repeat, using the order click before its later note', () => {
    const order = { ...entry, marketTime: at };
    const ctx = mentorContext(at, 'MNQ', bars, [order, sell, { ...buy, replayed: true }],
      [first, changed], [{ ...event, marketTime: at }]);
    expect(ctx.joint.entry).toMatchObject({ known: 1, total: 1, both: 1 });
    expect(ctx.joint.skip).toMatchObject({ known: 1, total: 1, neither: 1 });
    expect(localView(ctx, 'chat', 'Kolik příkazů mělo směr a close?').reply).not.toContain('Vynechané');
  });
  it('excludes known closes even after a direction-only change, gaps and unclear plans', () => {
    const visible = { ...changed, time: at, plan: { ...changed.plan!, rule } };
    expect(mentorContext(at, 'MNQ', bars, [sell], [first, visible]).joint.skip)
      .toMatchObject({ known: 0, visible: 1 });
    expect(mentorContext(at, 'MNQ', bars.slice(0, 3), [buy], [first, changed]).joint.skip)
      .toMatchObject({ known: 0, missing: 1 });
    for (const updates of [[plan], [first, { ...changed, plan: { ...changed.plan!, rule: undefined } }],
      [first, { ...changed, created: buy.recordedAt }], [first, { ...changed, plan: { ...changed.plan!, bias: 'neutral' as const } }]]) {
      expect(mentorContext(at, 'MNQ', bars, [buy], updates).joint.skip).toMatchObject({ known: 0, incomplete: 1 });
    }
  });
  it('is invariant to hidden minutes and delayed annotations on rewind', () => {
    for (let cursor = t; cursor <= t + 420; cursor += 60) {
      const notes = [buy, { ...sell, notedAtCursor: at + 120 }];
      const full = mentorContext(cursor, 'MNQ', bars, notes, [first, changed]);
      const cut = mentorContext(cursor, 'MNQ', bars.filter(b => b.time <= cursor), notes, [first, changed]);
      expect(full.joint).toEqual(cut.joint);
      expect(full.joint.skip.total).toBe(cursor < at ? 0 : cursor < at + 120 ? 1 : 2);
      expect(localView(full, 'chat', question)).toEqual(localView(cut, 'chat', question));
    }
  });
  it('counts beyond the latest twenty and quarantines duplicate decisions', () => {
    const notes = Array.from({ length: 25 }, (_, i) => ({ ...buy, id: String(i) }));
    const ctx = mentorContext(at, 'MNQ', bars, [...notes, notes[0]], [first]);
    expect(ctx.firstComparisons).toHaveLength(20);
    expect(ctx.joint.skip).toMatchObject({ known: 24, both: 24, incomplete: 2 });
  });
});

describe('Z výsledku porovnání na konkrétní rozhodnutí', () => {
  const first: Turn = { ...plan, plan: { ...plan.plan!, bias: 'long' } };
  const flip: Turn = { ...revision, plan: { ...revision.plan!, bias: 'short', rule } };
  const at = t + 180;
  const buy = { ...skipped, marketTime: at, text: 'Čekal jsem na retest.' };
  const sell = { ...buy, side: 'sell' as const, id: 'sell', recordedAt: 8, text: 'Druhý případ' };
  const ask = 'Ukaž nevzatý obchod, kde seděl směr i close jen podle původního plánu.';
  const after = 'Kde seděl směr i close až po změně?';
  it('finds an older matching decision behind the last 20 and supplies it to the local model', () => {
    const more = Array.from({ length: 24 }, (_, i) => ({ ...sell, recordedAt: 10 + i, id: String(i) }));
    const ctx = mentorContext(at, 'MNQ', bars, [buy, ...more], [first, flip]);
    expect(ctx.firstComparisons.some(r => r.id === buy.id)).toBe(false);
    expect(jointCases(ctx.decisionIndex, 'gained')).toHaveLength(24);
    const answer = localView(ctx, 'chat', ask);
    expect(answer.reference).toBe(at);
    expect(answer.reply).toContain(buy.text);
    expect(answer.reply).not.toContain(sell.text);
    expect(ctx.decisionIndex.get(answer.asksDecision!)?.id).toBe(buy.id);
    expect(JSON.parse(mentorPrompt(ctx, ask)).jointSelection).toMatchObject({
      kind: 'skip', count: 1, latest: { id: buy.id, time: at },
    });
    const reverse = localView(ctx, 'chat', after);
    expect(reverse.reply).toContain('Jen po změně · 24×');
    expect(ctx.decisionIndex.get(reverse.asksDecision!)?.id).toBe('23');
  });
  it('does not link a near miss, another kind, a duplicate or a replay', () => {
    const ctx = mentorContext(at, 'MNQ', bars, [buy, buy, sell, { ...buy, id: 'repeat', replayed: true }], [first, flip]);
    for (const q of [ask, 'U kterého příkazu seděl bias a potvrzení jen po změně?']) {
      const answer = localView(ctx, 'chat', q);
      expect(answer.reply).toContain('0×');
      expect(answer.reference).toBeUndefined();
      expect(answer.asksDecision).toBeUndefined();
      expect(JSON.parse(mentorPrompt(ctx, q)).jointSelection).toMatchObject({ count: 0 });
    }
  });
  it('keeps counts and drill-down in sync including visible closes and gaps', () => {
    for (const ctx of [
      mentorContext(at, 'MNQ', bars, [buy, sell], [first, flip]),
      mentorContext(at, 'MNQ', bars, [buy, sell], [first]),
      mentorContext(at, 'MNQ', bars.slice(0, 3), [buy, sell], [first, flip]),
      mentorContext(at, 'MNQ', bars, [buy, sell], [first, { ...flip, time: at }]),
    ]) {
      for (const group of Object.keys(jointLabels) as JointGroup[]) {
        expect(jointCases(ctx.decisionIndex, group)).toHaveLength(ctx.joint.skip[group]);
      }
    }
  });
  it('reveals only the correct explanation at its own cursor and forgets it on rewind', () => {
    const notes = [{ ...buy, notedAtCursor: at + 60 }, sell];
    const read = (cursor: number, extra: Turn[], tape = bars) =>
      mentorContext(cursor, 'MNQ', tape, notes, [first, flip, ...extra]);
    const key = localView(read(at + 60, []), 'chat', ask).asksDecision;
    expect(key).toBeTruthy();
    const later: Turn = { id: 'late', time: at + 120, created: 55, text: 'Později doplněno',
      symbol: 'MNQ', source: 'pravidla', reply: '', reference: at, aboutDecision: key };
    for (const cursor of [at - 60, at, at + 60, at + 120, at + 60, at]) {
      const ctx = read(cursor, [later]);
      const cut = read(cursor, cursor >= later.time ? [later] : [], bars.filter(b => b.time <= cursor));
      const answer = localView(ctx, 'chat', ask);
      expect(answer).toEqual(localView(cut, 'chat', ask));
      expect(answer.reply.includes(later.text)).toBe(cursor >= later.time);
      expect(answer.reply.includes(buy.text)).toBe(cursor >= at + 60);
      expect(mentorPrompt(ctx, ask)).toEqual(mentorPrompt(cut, ask));
    }
  });
  it('never applies the first-plan filter to NY preparation or dual comparisons', () => {
    for (const text of ['smer i close jen podle pripravy', 'smer i close nejen puvodne',
      'smer i close jen puvodne a jen po zmene', 'smer i close ted jen po zmene'])
      expect(jointRequest(text)).toBeUndefined();
  });
});
