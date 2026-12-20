import { describe, it, expect } from 'vitest';
import {
  emptyPlaybook,
  explainWithPlaybook,
  fromStudy,
  fromSkipped,
  localPlaybookReply,
  lookupSetup,
  parseSuggestion,
  playbookContext,
  playbookGroupKey,
  playbookKey,
  playbookView,
  putExample,
  removeExample,
  saveRule,
  setPlaybookSharing,
  synthesisInput,
  synthesisEvidence,
  validPlaybook,
  type PlaybookData,
} from '../services/replayPlaybook';
import {
  type StudyNote,
  type StudySetup,
  studySetup,
  patternFor,
  studyInk,
  studyRequest,
  visibleStudies,
} from '../services/replayStudy';
import { mentorContext, mentorPrompt } from '../services/replayMentor';
import type { BacktestEntryNote } from '../services/backtestSessionNotes';

const start = Date.parse('2026-12-17T14:33:00Z') / 1000;
const clock = (i: number) => start + 60 * i;
function situation(i = 0) {
  const t = clock(i);
  const bars = Array.from({ length: 6 }, (_, j) => ({
    time: t - (5 - j) * 60,
    open: 100,
    high: j === 2 ? 105 : j === 5 ? 108 : 102,
    low: 98,
    close: j === 5 ? 106 : 100,
  }));
  return studySetup({ cursor: t, created: 900, symbol: 'MNQ', frame: '1m', side: 'buy', notes: [], bars })!;
}
const first = situation();
const key = playbookGroupKey(patternFor(first)!, start);
const reason = 'Čekám na zavření nad úrovní.';
function note(i = 0, patch: Partial<StudyNote> = {}): StudyNote {
  const study = situation(i);
  return {
    ...studyInk(study, ['break'], reason),
    id: 'note-private-' + i,
    recorded: 100,
    visibleFrom: clock(i),
    pattern: patternFor(study),
    ...patch,
  };
}
const sample = (run = 'one', i = 0, n: Partial<StudyNote> = {}) =>
  fromStudy(run, note(i, n), clock(i), 200 + i)!;
const single = putExample(emptyPlaybook(), sample());
const see = (data: PlaybookData, at = clock(50)) => playbookView(data, at, 900, 'fresh', []);
const match = (data: PlaybookData, scene: StudySetup = situation(13)) =>
  explainWithPlaybook(scene, [], see(data, scene.anchor.time), 'fresh');

describe('Replay Playbook — ownership and storage', () => {
  it('partitions by user, replay account, symbol and strategy, independent of the run', () => {
    const base = playbookKey('a', 'acc', 'MNQ', '  Průraz   NY ');
    expect(base).toBe(playbookKey('a', 'acc', 'MNQ', 'průraz ny'.normalize('NFD')));
    for (const other of [
      playbookKey('b', 'acc', 'MNQ', 'Průraz NY'),
      playbookKey('a', 'other', 'MNQ', 'Průraz NY'),
      playbookKey('a', 'acc', 'NQ', 'Průraz NY'),
      playbookKey('a', 'acc', 'MNQ', 'Jiná'),
      playbookKey('a', 'acc', 'MNQ'),
    ])
      expect(other).not.toBe(base);
    expect(playbookKey('a', 'acc', 'MNQ', '   ')).toBe(playbookKey('a', 'acc', 'MNQ'));
    expect(playbookKey('a|b', 'c', 'MNQ')).not.toBe(playbookKey('a', 'b|c', 'MNQ'));
    for (const id of [null, '', '   ']) expect(playbookKey(id, 'acc', 'MNQ')).toBeNull();
    expect(playbookKey('a', '', 'MNQ')).toBeNull();
    expect(playbookKey('a', 'acc', '')).toBeNull();
  });
  it('creates a compact example only after user confirmation and never copies geometry', () => {
    const eg = sample('old', 0, { orderId: 'local-only-order' });
    expect(eg).toMatchObject({
      reason,
      origin: 'order',
      pattern: 'buy|1m|-|break',
      time: start,
      available: start,
    });
    expect(JSON.stringify(eg)).not.toMatch(/anchor|price|marks|candles|image/);
    expect(sample().origin).toBe('practice');
    for (const patch of [
      { confirmed: false },
      { caption: '  ' },
      { recorded: 201 },
      { visibleFrom: clock(1) },
      { visibleFrom: NaN },
      { visibleFrom: clock(-1) },
      { id: '' },
    ])
      expect(fromStudy('a', note(0, patch), start, 200)).toBeUndefined();
    expect(fromStudy('a', note(), NaN, 200)).toBeUndefined();
    expect(sample('a', 0, { pattern: 'sell|1m|-|break' }).pattern).toBeUndefined();
  });
  it('leaves incompatible local formats untouched by refusing them', () => {
    expect(validPlaybook(structuredClone(single))).toBe(true);
    for (const value of [
      null,
      {},
      [],
      { ...single, version: 2 },
      { ...single, useWithAstra: 1 },
      { ...single, useInChat: 'yes' },
      { ...single, rules: [null] },
      { ...single, samples: [{ ...sample(), frame: 'bad' }] },
      { ...single, samples: [{ ...sample(), pattern: 'buy|1m|-|constructor' }] },
      { ...single, samples: [{ ...sample(), pattern: 'buy|1m|-|break|break' }] },
      { ...single, samples: [{ ...sample(), time: NaN }] },
    ])
      expect(validPlaybook(value)).toBe(false);
  });
  it('keeps chat opt-in separate across reloads and never restores it by re-enabling study sharing', () => {
    expect(single.useInChat).toBeFalsy();
    const enabled = setPlaybookSharing(single, 'chat', true);
    const after = JSON.parse(JSON.stringify(putExample(enabled, sample('second', 3))));
    expect(validPlaybook(after)).toBe(true);
    expect(after.useInChat).toBe(true);
    const disabled = setPlaybookSharing(after, 'astra', false);
    expect(disabled).toMatchObject({ useWithAstra: false, useInChat: false });
    expect(setPlaybookSharing(disabled, 'chat', true).useInChat).toBe(false);
    expect(setPlaybookSharing(disabled, 'astra', true).useInChat).toBe(false);
    expect(setPlaybookSharing(after, 'chat', false)).toMatchObject({ useWithAstra: true, useInChat: false });
    expect(after.samples).toHaveLength(2);
    expect(single.samples).toHaveLength(1);
  });
  it('updates rather than duplicates an edited note or retried order and can withdraw just one example', () => {
    const edit = { caption: 'Oprava', recorded: 160 };
    expect(putExample(single, sample()).samples).toHaveLength(1);
    const updated = putExample(single, sample('one', 0, edit));
    expect(see(updated).groups[0].variants).toEqual(['Oprava']);
    const orderId = 'local-order';
    const order = putExample(updated, sample('one', 0, { orderId, id: 'other' }));
    const amended = putExample(order, sample('one', 0, { orderId, id: 'replacement', caption: 'Změna' }));
    expect(amended.samples.map((s) => s.note)).toEqual([note().id, 'replacement']);
    const other = putExample(amended, sample('else'));
    const removed = removeExample(other, 'one', note().id);
    expect(removed.samples.map((s) => s.run)).toEqual(['one', 'else']);
    expect(removed.samples[0].reason).toBe('Změna');
    expect(note().caption).toBe(reason);
  });
});

describe('Replay Playbook — no lookahead and no invented intent', () => {
  it('remembers a confirmed motive from another replay at the same bar but never suggests an answer to itself', () => {
    expect(playbookView(single, start, 500, 'one', [note()], true).total).toBe(0);
    expect(playbookView(single, start, 500, 'one', [note()]).total).toBe(1);
    expect(playbookView(single, start, 500, 'new', [], true).total).toBe(1);
    expect(match(single, first).idea).toMatchObject({
      reason,
      question: expect.stringMatching(/stejnou svíčku/),
    });
    expect(match(single).idea).toMatchObject({ reason, question: expect.stringMatching(/jiném replayi/) });
    const older = playbookView(single, clock(13), 500, 'one', [note()], true);
    expect(explainWithPlaybook(situation(13), [note()], older, 'one').idea.question).toContain(
      'tomto replayi',
    );
  });
  it('applies market time and recording time before matching, counting or sending', () => {
    const delayed = fromStudy('old', note(), clock(8), 450)!;
    const data = saveRule(putExample(emptyPlaybook(), delayed), 'general', 'Pozdější plán', clock(10), 550);
    for (const cut of [null, NaN, clock(-1), clock(7)]) {
      const view = playbookView(data, cut, 900, 'fresh', []);
      expect(view.total).toBe(0);
      expect(playbookContext(view)).toBeUndefined();
    }
    expect(playbookView(data, clock(12), 449, 'fresh', []).total).toBe(0);
    expect(playbookView(data, clock(12), 549, 'fresh', []).general).toBeUndefined();
    expect(see(data, clock(8)).general).toBeUndefined();
    expect(see(data, clock(8)).total).toBe(1);
    expect(see(data, clock(10)).general?.text).toBe('Pozdější plán');
    expect(saveRule(data, 'general', 'Nové', start, 650)).toBe(data);
  });
  it('filters a stale or late order in the active run while retaining valid earlier sessions', () => {
    const entry: BacktestEntryNote = {
      id: 'entry',
      orderId: 'order',
      kind: 'entry',
      side: 'buy',
      text: reason,
      marketTime: start,
      recordedAt: 100,
    };
    const item = note(0, { orderId: 'order' });
    const data = putExample(emptyPlaybook(), sample('one', 0, { orderId: 'order' }));
    const next = clock(1440);
    expect(visibleStudies([item], 'MNQ', next, [entry])).toEqual([]);
    const count = (entries: BacktestEntryNote[]) =>
      playbookView(data, next, 500, 'one', visibleStudies([item], 'MNQ', next, entries, false)).total;
    expect(count([entry])).toBe(1);
    expect(count([])).toBe(0);
    expect(count([{ ...entry, late: true }])).toBe(0);
    expect(count([{ ...entry, text: 'Jiný důvod' }])).toBe(0);
    expect(playbookView(data, next, 500, 'one', [{ ...item, caption: 'Změna' }]).total).toBe(0);
  });
  it('counts attempts, independent bars and distinct reasons separately', () => {
    const replayed = putExample(single, sample('two', 0, { caption: '  ČEKÁM  na zavření nad úrovní. ' }));
    expect(see(replayed)).toMatchObject({
      total: 2,
      attempts: 2,
      situations: 1,
      groups: [{ unique: 1, attempts: 2 }],
    });
    expect(see(replayed).groups[0].variants).toHaveLength(1);
    expect(match(replayed).group?.rule).toBeUndefined();
    const another = putExample(replayed, sample('two', 5));
    expect(see(another)).toMatchObject({ total: 3, attempts: 2, situations: 2, groups: [{ unique: 2 }] });
    expect(match(another).origin).toBe('Z Playbooku');
    expect(match(another).group?.rule).toBeUndefined();
  });

  it('prefers a question for conflicting reasons, uses a confirmed rule and removes it independently', () => {
    const mixed = putExample(single, sample('second', 6, { caption: 'Počkal jsem na návrat do zóny.' }));
    expect(match(mixed).conflict).toBe(true);
    expect(match(mixed).idea.reason).toBeUndefined();
    expect(match(mixed).idea.question).toContain('různé');
    const ruled = saveRule(mixed, key, 'Jen po návratu', clock(10), 300);
    expect(validPlaybook(ruled)).toBe(true);
    expect(match(ruled).idea.reason).toBe('Jen po návratu');
    expect(match(ruled, situation(8)).conflict).toBe(true);
    const cleared = saveRule(ruled, key, '', clock(14), 400);
    expect(match(cleared).conflict).toBe(true);
    expect(cleared.samples).toHaveLength(2);
    expect(match({ ...ruled, samples: [] }).idea.reason).toBe('Jen po návratu');
  });
  it('never applies the same rule to a different session, direction, timeframe, plan bias or evidence', () => {
    const view = see(single);
    expect(lookupSetup(first, view)).toBeDefined();
    const london = { ...first.anchor, time: clock(-200) };
    for (const scene of [
      { ...first, anchor: london },
      { ...first, side: 'sell' as const },
      { ...first, anchor: { ...first.anchor, frame: '5m' } },
      { ...first, plan: { bias: 'short', watch: 'X', invalid: '' } },
      { ...first, marks: [] },
      { ...first, marks: first.marks.map((m) => ({ ...m, key: 'sweep' as const })) },
    ])
      expect(lookupSetup(scene, view)).toBeUndefined();
  });
  it('reminds the user of a precise earlier 5m decision as a question only, even without the old drawing', () => {
    const missing: StudySetup = {
      ...first,
      side: 'sell',
      anchor: { ...first.anchor, frame: '5m' },
      marks: [],
    };
    const item = (run: string, i: number, why: string, pattern?: string) =>
      sample(run, i, { anchor: { ...missing.anchor, time: clock(i) }, side: 'sell', caption: why, pattern });
    const old = 'Reakce na moji trendovku.';
    const previous = putExample(emptyPlaybook(), item('one', 0, old, 'sell|5m|-|formingTrend'));
    expect(validPlaybook(previous)).toBe(true);
    const another = putExample(previous, item('other', -2, 'Jiná minuta', 'sell|5m|-|formingTrend'));
    const withRule = saveRule(
      another,
      playbookGroupKey('sell|5m|-|formingTrend', start),
      'Cizí pravidlo',
      start,
      500,
    );
    const view = see(withRule);
    expect(lookupSetup(missing, view)).toBeUndefined();
    const remembered = match(withRule, missing);
    expect(remembered.idea.reason).toBeUndefined();
    expect(remembered.idea.question).toContain(old);
    expect(remembered.group?.unique).toBe(1);
    expect(remembered.group?.rule).toBeUndefined();
    const context = playbookContext(view, missing);
    expect(context?.patterns).toMatchObject([
      { sameCandleOnly: true, appliesToThisSetup: false, examples: [old] },
    ]);
    expect(JSON.stringify(context)).not.toMatch(/Cizí pravidlo|Jiná minuta/);
    const free = putExample(emptyPlaybook(), item('one', 0, old));
    expect(match(free, missing).idea.question).toContain(old);
    for (const scene of [
      { ...missing, anchor: { ...missing.anchor, time: clock(1) } },
      { ...missing, anchor: { ...missing.anchor, frame: '1m' } },
      { ...missing, created: 199 },
      { ...missing, side: 'buy' as const },
      { ...missing, plan: { bias: 'long', watch: 'X', invalid: '' } },
    ])
      expect(playbookContext(view, scene)).toBeUndefined();
    const mixed = putExample(free, item('another', 0, 'Jiný důvod'));
    expect(match(mixed, missing).idea.question).toContain('lišila');
    expect(match(mixed, missing).idea.reason).toBeUndefined();
    const wrong = putExample(emptyPlaybook(), { ...item('one', 0, old), bias: 'long' });
    expect(playbookContext(see(wrong), missing)).toBeUndefined();
    const skipped = putExample(emptyPlaybook(), { ...item('one', 0, old), origin: 'skip' });
    expect(match(skipped, missing).idea.question).toContain('nevzal');
    expect(playbookContext(see(skipped), missing)?.patterns[0]).toMatchObject({
      examples: [],
      skipped: [old],
    });
  });
  it('keeps the developing 5m crossing separate from a confirmed 5m close', () => {
    const scene: StudySetup = {
      ...first,
      anchor: { ...first.anchor, frame: '5m' },
      marks: [{ ...first.marks[0], key: 'formingTrend' }],
    };
    const active = putExample(
      emptyPlaybook(),
      sample('old', 0, { anchor: scene.anchor, pattern: patternFor(scene) }),
    );
    expect(lookupSetup(scene, see(active))?.title).toContain('před uzavřením');
    const closed: StudySetup = { ...scene, marks: [{ ...scene.marks[0], key: 'trend' }] };
    expect(lookupSetup(closed, see(active))).toBeUndefined();
    expect(playbookContext(see(active), closed)).toBeUndefined();
    expect(validPlaybook({ ...single, samples: [{ ...sample(), pattern: 'buy|1m|-|formingTrend' }] })).toBe(
      false,
    );
  });
  it('counts the same forming 5m bar once but still hides the explanation from a later minute', () => {
    const example = (i: number) =>
      sample('attempt-' + i, i, {
        anchor: { ...first.anchor, frame: '5m', time: clock(i) },
        pattern: 'buy|5m|-|formingTrend',
      });
    const early = putExample(emptyPlaybook(), example(-1));
    const later = putExample(early, example(0));
    expect(see(later, clock(-1))).toMatchObject({ total: 1, attempts: 1, situations: 1 });
    expect(see(later, clock(0))).toMatchObject({
      total: 2,
      attempts: 2,
      situations: 1,
      groups: [{ unique: 1 }],
    });
    expect(see(putExample(later, example(3)))).toMatchObject({
      total: 3,
      situations: 2,
      groups: [{ unique: 2 }],
    });
  });
  it('keeps free observations in the list without assigning a trigger', () => {
    const data = putExample(emptyPlaybook(), sample('a', 0, { pattern: undefined }));
    const view = see(data);
    expect(view.groups[0].title).toBe('Vlastní pozorování');
    const evidence = synthesisEvidence(view, 'general');
    expect(evidence?.patterns[0].evidence).toBe(false);
    expect(JSON.parse(synthesisInput(view, 'MNQ', start, 'general')!.context).playbook).toEqual(evidence);
    expect(synthesisEvidence(view, view.groups[0].key)).toBeUndefined();
    expect(lookupSetup({ ...first, marks: [] }, view)).toBeUndefined();
    expect(saveRule(data, view.groups[0].key, 'Pokus', start, 300)).toBe(data);
    expect(playbookContext(view, first)).toBeUndefined();
  });
});
describe('Skipped decisions in the Playbook', () => {
  const skip = {
    kind: 'skip' as const,
    id: 'no-trade',
    marketTime: start,
    recordedAt: 100,
    price: 105,
    side: 'buy' as const,
    reasons: ['Proti biasu'],
    text: 'Čekám na potvrzení.',
  };
  const e = fromSkipped('one', skip, first, 200)!;
  const declined = putExample(emptyPlaybook(), e);
  it('only accepts a deliberate, contemporaneous skip with an explanation and no later outcome', () => {
    expect(e).toMatchObject({
      origin: 'skip',
      reason: 'Proti biasu · Čekám na potvrzení.',
      pattern: patternFor(first),
    });
    expect(validPlaybook(declined)).toBe(true);
    const withResult = {
      ...skip,
      takeProfit: 9000,
      outcome: { complete: true, horizonTime: clock(4), result: 'tp' as const, mfeR: 5, tpR: 5, top: null },
    };
    expect(fromSkipped('one', withResult, first, 200)).toEqual(e);
    for (const patch of [
      { late: true },
      { reasons: [], text: ' ' },
      { side: 'sell' as const },
      { marketTime: clock(1) },
    ])
      expect(fromSkipped('one', { ...skip, ...patch }, first, 200)).toBeUndefined();
    expect(playbookView(declined, start, 500, 'one', [], false, [skip]).total).toBe(1);
    expect(playbookView(declined, start, 500, 'one', [], false, []).total).toBe(0);
    expect(playbookView(declined, start, 500, 'one', [], false, [{ ...skip, text: 'Změna' }]).total).toBe(0);
  });
  it('never promotes a reason to abstain into an entry suggestion', () => {
    const review = match(declined);
    expect(review.conflict).toBe(true);
    expect(review.idea.reason).toBeUndefined();
    expect(review.idea.question).toContain('nevzal');
    expect(review.idea.question).toContain('Proti biasu');
    expect(playbookContext(see(declined), situation(13))?.patterns[0]).toMatchObject({
      examples: [],
      skipped: [e.reason],
    });
    const mixed = putExample(declined, sample('again', 0, { caption: e.reason }));
    expect(match(mixed).origin).toBe('Rozdílná rozhodnutí');
    const pattern = JSON.parse(synthesisInput(see(mixed), 'MNQ', start, 'general')!.context).playbook
      .patterns[0];
    expect(pattern).toMatchObject({
      differentReasons: true,
      skipped: [e.reason],
      examples: [e.reason],
      examplesFrom: ['practice'],
      distinctBars: 1,
    });
  });
});
describe('Astra input and output boundaries', () => {
  const general = 'Mám plán a čekám na uzavření.';
  const book = saveRule(
    putExample(
      single,
      sample('sensitive-run', 6, {
        orderId: 'sensitive-order',
        pattern: 'buy|1m|-|box',
        caption: 'Jiný vzor',
      }),
    ),
    'general',
    general,
    start,
    120,
  );
  it('sends only the matching situation to entry analysis with separate consent', () => {
    const view = see(book);
    const shared = playbookContext(view, situation(13));
    expect(shared).toMatchObject({
      strategy: general,
      patterns: [
        { direction: 'buy', distinctBars: 1, replays: 1, examples: [reason], appliesToThisSetup: true },
      ],
    });
    expect(studyRequest(situation(13), []).context).not.toContain('playbook');
    const input = JSON.parse(studyRequest(situation(13), [], undefined, shared).context);
    expect(input.playbook).toEqual(shared);
    expect(JSON.stringify(shared)).not.toMatch(
      /sensitive|note-private|Jiný vzor|price|time|recorded|written|orderId|source/,
    );
    expect(playbookContext(view, { ...first, marks: [] })).toEqual({ strategy: general, patterns: [] });
  });
  it('caps chat memory and synthesis and omits unrelated text, prices, order ids, images, chart and history', () => {
    let varied = book;
    for (let i = 1; i <= 9; i++)
      varied = putExample(
        varied,
        sample('different', i, {
          anchor: { ...first.anchor, frame: i + 'h', time: clock(i) },
          pattern: 'buy|' + i + 'h|-|break',
          caption: 'Případ ' + i,
        }),
      );
    expect(playbookContext(see(varied))?.patterns).toHaveLength(4);
    const batch = synthesisInput(see(varied), 'MNQ', clock(15), 'general')!;
    expect(JSON.parse(batch.context).playbook.patterns).toHaveLength(6);
    expect(Object.keys(batch)).toEqual(['context']);
    const one = synthesisInput(see(book), 'MNQ', clock(15), key)!;
    expect(JSON.parse(one.context).playbook.patterns).toHaveLength(1);
    expect(one.context).toContain(reason);
    expect(one.context).not.toMatch(/sensitive|Jiný vzor|note-private|price|history|chart|image/);
    expect(synthesisInput(see(emptyPlaybook()), 'MNQ', clock(15), 'general')).toBeUndefined();
    expect(synthesisInput(see(book), 'MNQ', clock(15), 'missing')).toBeUndefined();
  });
  it('accepts a question alone and rejects invalid model drafts, actions and markup', () => {
    expect(parseSuggestion('{"draft":null,"question":"Co rozhodlo?"}')).toEqual({
      draft: null,
      question: 'Co rozhodlo?',
    });
    const valid = { draft: 'Čekám na návrat.', question: 'Platí to vždy?' };
    expect(parseSuggestion(JSON.stringify(valid))).toEqual(valid);
    for (const bad of [
      { ...valid, question: 'Vím to.' },
      { ...valid, draft: '<script>' },
      { ...valid, order: 1 },
      { ...valid, draft: 1 },
      { ...valid, draft: 'x'.repeat(481) },
      { ...valid, question: 'https://example.com?' },
    ])
      expect(parseSuggestion(JSON.stringify(bad))).toBeUndefined();
    expect(parseSuggestion('plain')).toBeUndefined();
  });
  it('supports local Czech recall and excludes the recalled answer from future exports', () => {
    expect(localPlaybookReply(see(book), 'Co už si pamatuješ o mojí strategii?')).toContain(general);
    expect(localPlaybookReply(see(book), 'Proč jsem vstoupil?')).toBeUndefined();
    expect(localPlaybookReply(see(emptyPlaybook()), 'Můj playbook')).toContain('zatím');
    const ctx = mentorContext(
      start,
      'MNQ',
      [],
      [],
      [
        {
          id: 'secret',
          created: 120,
          time: start,
          symbol: 'MNQ',
          text: 'Playbook',
          reply: general,
          source: 'pravidla',
          privateMemory: true,
        },
      ],
    );
    expect(ctx.turns[0].reply).toBe(general);
    expect(mentorPrompt(ctx, 'Shrnutí')).not.toContain(general);
  });
});
