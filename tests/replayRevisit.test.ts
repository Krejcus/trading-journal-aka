import { describe, it, expect } from 'vitest';
import { mentorContext, mentorPrompt, localView, type Turn } from '../services/replayMentor';
import { versionContrast } from '../services/replayPlanReview';
import { planBeforeOpen } from '../services/replayCandleEvidence';
import type { BacktestNote, BacktestPlanNote, BacktestSkipNote } from '../services/backtestSessionNotes';

const t = Date.parse('2026-12-17T14:30:00Z') / 1000;
const plan: BacktestPlanNote = {
  id: 'a',
  kind: 'plan',
  marketTime: t - 600,
  recordedAt: 100,
  day: '2026-12-17',
  session: 'ny',
  bias: 'long',
  expectation: 'Odraz od VWAP',
  dayType: 'range',
  invalidation: 'Pod VWAP',
};
const skip: BacktestSkipNote = {
  id: 'b',
  kind: 'skip',
  price: 99,
  side: 'buy',
  marketTime: t,
  recordedAt: 300,
  reasons: [],
  text: 'První pokus',
};
const revision: Turn = {
  id: 'v2',
  symbol: 'MNQ',
  time: t - 180,
  created: 200,
  text: 'Short',
  reply: 'ok',
  source: 'pravidla',
  plan: {
    watch: 'Návrat pod high',
    why: 'Výběr likvidity',
    invalid: 'Nad high',
    bias: 'short',
    rule: { minutes: 2, relation: 'below', price: '100' },
  },
};
const again: Turn = {
  ...revision,
  id: 'r',
  time: t,
  created: 401,
  text: 'HIDDEN',
  reply: 'HIDDEN',
  revisits: true,
  plan: {
    watch: 'HIDDEN',
    why: 'HIDDEN',
    invalid: 'HIDDEN',
    bias: 'long',
    rule: { minutes: 1, relation: 'above', price: '9999' },
  },
};
const notes: BacktestNote[] = [
  plan,
  skip,
  { ...plan, marketTime: t, recordedAt: 402, id: 'r2', expectation: 'HIDDEN', replayed: true },
  { ...skip, id: 'r3', recordedAt: 403, text: 'HIDDEN', replayed: true },
  {
    kind: 'entry',
    marketTime: t,
    recordedAt: 404,
    id: 'r4',
    orderId: 'x',
    side: 'buy',
    text: 'HIDDEN',
    replayed: true,
  },
  {
    kind: 'move',
    marketTime: t,
    recordedAt: 405,
    id: 'r5',
    field: 'stop',
    eventId: 'x',
    orderId: 'x',
    text: 'HIDDEN',
    replayed: true,
  },
];
const before = mentorContext(t, 'MNQ', [], [plan, skip], [revision]);
const after = mentorContext(t, 'MNQ', [], notes, [revision, again]);
describe('Oddělení opakovaného průchodu', () => {
  it('keeps chat and journal revisions available without changing the active rule', () => {
    expect(after.plan).toEqual(revision.plan);
    expect(after.closeNow).toEqual(before.closeNow);
    expect(after.archive.versions).toHaveLength(2);
    expect(after.archive.decisions).toHaveLength(3);
    expect(after.counts).toEqual(before.counts);
    expect(after.directions).toEqual(before.directions);
    expect(after.lastSetup).toEqual(before.lastSetup);
    expect(after.lastEntry).toBeUndefined();
    expect(mentorPrompt(after, 'test')).toEqual(mentorPrompt(before, 'test'));
    expect(localView(after, 'recap', '').reply).not.toContain('HIDDEN');
    expect(localView(after, 'chat', 'Dodržel jsem plán?')).toEqual(
      localView(before, 'chat', 'Dodržel jsem plán?'),
    );
  });
  it('separates the first plan, plan at decision and review plan', () => {
    const initial = localView(after, 'chat', 'Jaký byl původní plán?');
    expect(initial.reference).toBe(plan.marketTime);
    expect(initial.reply).toContain('Odraz od VWAP');
    expect(localView(after, 'chat', 'Jaký je plán?').reply).toContain('Návrat pod high');
    const diff = versionContrast(after.versions, after.archive.versions[0]);
    expect(diff).toContain('Směr Short → Long');
    expect(diff).toContain('2m close pod 100 → 1m close nad 9999');
    expect(diff).not.toContain('Odraz od VWAP');
    expect(
      planBeforeOpen(
        { time: t + 60, symbol: 'MNQ', price: 1, frame: '1m' },
        mentorContext(t + 60, 'MNQ', [], notes, [revision, again]),
      )?.watch,
    ).toBe(revision.plan!.watch);
  });
  it('does not use a later first-pass version to explain an earlier retrospective edit', () => {
    const ctx = mentorContext(t, 'MNQ', [], [plan], [again, { ...revision, time: t, created: 410 }]);
    expect(versionContrast(ctx.versions, ctx.archive.versions[0])).toContain('Odraz od VWAP');
    expect(versionContrast(ctx.versions, ctx.archive.versions[0])).not.toContain('Návrat pod high');
  });
  it('hides the archive before its own time and on another instrument', () => {
    for (const ctx of [
      mentorContext(t - 60, 'MNQ', [], notes, [again]),
      mentorContext(t, 'NQ', [], [], [again]),
    ]) {
      expect(ctx.archive.turns).toHaveLength(0);
      expect(ctx.archive.versions).toHaveLength(0);
      expect(ctx.archive.decisions).toHaveLength(0);
    }
  });
  it('does not backfill a plan if only a retrospective version exists', () => {
    const ctx = mentorContext(t, 'MNQ', [], [skip], [again]);
    expect(ctx.plan).toBeUndefined();
    expect(ctx.closeNow).toBeUndefined();
    expect(ctx.firstComparisons[0].planTime).toBeUndefined();
    expect(localView(ctx, 'chat', 'Jaký byl první plán?').reply).toContain('nemám');
  });
  it('keeps sketch geometry, attached comments, answers and OHLC from replays out of model history', () => {
    const sketch: Turn = {
      ...again,
      id: 's',
      plan: undefined,
      sketch: {
        drawingId: 'HIDDEN',
        panel: 'x',
        frame: '1m',
        market: 'MNQ',
        tool: 'Line',
        action: 'edit',
        change: 'created',
        before: [],
        after: [{ time: t, price: 9999 }],
      },
    };
    const linked: Turn = { ...again, id: 'why', plan: undefined, revisits: false, aboutSketch: 's' };
    const ctx = mentorContext(
      t,
      'MNQ',
      [],
      [],
      [
        sketch,
        linked,
        { ...again, plan: undefined, anchor: { time: t, frame: '1m', symbol: 'MNQ', price: 9999 } },
      ],
    );
    expect(ctx.archive.sketches).toHaveLength(1);
    expect(ctx.archive.turns).toHaveLength(2);
    expect(mentorPrompt(ctx, '?')).toEqual(mentorPrompt(mentorContext(t, 'MNQ', [], [], []), '?'));
  });
  it('filters before limiting the latest comparisons and model history', () => {
    const ctx = mentorContext(
      t,
      'MNQ',
      [],
      [
        plan,
        skip,
        ...Array.from({ length: 25 }, (_, i) => ({
          ...skip,
          id: String(i),
          text: 'HIDDEN',
          replayed: true,
          recordedAt: 500 + i,
        })),
      ],
      [revision, ...Array.from({ length: 15 }, (_, i) => ({ ...again, id: String(i) }))],
    );
    expect(ctx.firstComparisons[0].reason).toBe('První pokus');
    expect(mentorPrompt(ctx, '?')).toEqual(mentorPrompt(before, '?'));
  });
  it('does not choose between tied plans based on input array order', () => {
    const ctx = mentorContext(t, 'MNQ', [], [plan, { ...plan, id: 'z', expectation: 'X' }], []);
    expect(ctx.plan).toBeUndefined();
    expect(localView(ctx, 'chat', 'Jaký byl původní plán?').reply).toContain('nelze');
  });
});

it('retains the first plan in the local model prompt after many valid revisions', () => {
  const versions = Array.from({ length: 10 }, (_, i) => ({ ...revision, id: String(i), created: 201 + i }));
  const ctx = mentorContext(t, 'MNQ', [], [plan], [...versions, again]);
  const data = JSON.parse(mentorPrompt(ctx, 'Jaký byl původní plán?'));
  expect(data.versions).toHaveLength(5);
  expect(data.originalPlan.reply).toContain('Odraz od VWAP');
  expect(data.originalPlan.reference).toBe(plan.marketTime);
  expect(JSON.stringify(data)).not.toContain('HIDDEN');
});
