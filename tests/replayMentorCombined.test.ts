import { describe, expect, it, vi } from 'vitest';
import {
  backtestNoteSessionAt,
  backtestSessionPlan,
  type BacktestNote,
  type BacktestPlanNote,
  type BacktestSkipNote,
} from '../services/backtestSessionNotes';
import type { BacktestOrderEvent } from '../services/backtestTypes';
import { candleEvidence } from '../services/replayCandleEvidence';
import { localView, mentorContext, mentorPrompt, type Turn } from '../services/replayMentor';
import { emptyPlaybook, fromSkipped, playbookView, putExample } from '../services/replayPlaybook';
import { replaySight } from '../services/replaySight';
import { studySetup } from '../services/replayStudy';

const at = Date.parse('2026-12-17T14:30:00Z') / 1000;
const bars = Array.from({ length: 32 }, (_, i) => ({
  time: at + (i - 29) * 60,
  open: 100,
  high: 103,
  low: 99,
  close: 101,
}));
const plan: BacktestPlanNote = {
  kind: 'plan',
  id: 'private-plan',
  ...backtestNoteSessionAt(at),
  marketTime: at - 120,
  recordedAt: 10,
  bias: 'long',
  dayType: 'trend',
  expectation: 'Průraz',
  rationale: 'Vidím vyšší low',
  invalidation: 'Nové low',
  rule: { minutes: 1, relation: 'above', price: '100.25' },
};
const revision: BacktestPlanNote = {
  ...plan,
  id: 'private-revision',
  marketTime: at,
  recordedAt: 21,
  bias: 'short',
  previousBias: 'long',
  expectation: 'Obrat',
  changeReason: 'Selhal průraz',
  rationale: 'Slabá reakce',
  rule: { minutes: 2, relation: 'below', price: '100.75' },
};
const submitted: BacktestOrderEvent = {
  runId: 'private-run',
  id: 'private-event',
  kind: 'created',
  instrument: 'MNQ',
  side: 'buy',
  marketTime: at,
  recordedAt: 20,
  orderId: 'private-order',
  price: 101.25,
};
const entry: BacktestNote = {
  kind: 'entry',
  id: 'private-entry',
  orderId: submitted.orderId,
  marketTime: at,
  recordedAt: 30,
  side: 'buy',
  price: 9999,
  text: 'Test vstupu',
};
const skip: BacktestSkipNote = {
  kind: 'skip',
  id: 'private-skip',
  marketTime: at,
  recordedAt: 40,
  side: 'sell',
  price: 101,
  stopLoss: 104,
  reasons: ['Proti biasu'],
  text: 'Počkám na návrat do zóny',
};
const privateTurn: Turn = {
  id: 'private-turn',
  time: at,
  symbol: 'MNQ',
  created: 35,
  source: 'ChatGPT',
  sharedChart: true,
  privateMemory: true,
  text: 'SOUKROMÁ OTÁZKA',
  reply: 'SOUKROMÁ PAMĚŤ',
};
const review = () =>
  mentorContext(at, 'MNQ', bars, [revision, entry, plan, skip], [privateTurn], [submitted]);
const sight = (ctx: ReturnType<typeof review>) => ({
  ctx,
  bars,
  zone: 'Europe/Prague',
  runId: submitted.runId,
  events: [submitted],
  shareImage: false,
  horizon: at,
});
const study = (notes: BacktestNote[]) =>
  studySetup({ cursor: at, created: 50, symbol: 'MNQ', side: 'sell', notes, bars })!;

describe('Replay v24 + Astra a Playbook', () => {
  it('distinguishes the plan at submission, the journal at annotation and the plan at the last skip', () => {
    const ctx = review();
    expect(ctx.versions).toHaveLength(2);
    expect(ctx.journalComparisons[0].then).toBe('proti směru plánu');
    expect(ctx.lastEntry?.alignment?.active).toBe(true);
    expect(ctx.lastEntry?.submittedPrice).toBe(101.25);
    expect(ctx.lastEntry?.confirmation?.current?.status).toBe('met');
    expect(ctx.lastSkip?.alignment).toEqual({ original: false, active: true });
    expect(ctx.lastSkip?.biasQuestion).toContain('původní');
    expect(ctx.lastSkip?.confirmation?.current?.price).toBe(100.75);
    expect(ctx.plan).toMatchObject({
      why: revision.rationale,
      changeReason: revision.changeReason,
      rule: revision.rule,
    });
    expect(ctx.nyPrep?.text).toContain('100.25');
    const recap = localView(ctx, 'recap', '');
    expect(recap.links?.map((l) => l.time)).toEqual([at - 120, at, at]);
    expect(recap.reply).toContain(revision.changeReason);
    expect(recap.reply).toContain(revision.rationale);
    expect(study([plan, revision]).plan?.rule).toEqual(revision.rule);
  });
  it('keeps chat-only scenarios and shared plans together without counting a transcript as a new version', () => {
    const old: Turn = {
      ...privateTurn,
      privateMemory: false,
      id: 'legacy',
      time: at - 180,
      created: 1,
      source: 'pravidla',
      text: 'Historický plán',
      reply: 'ok',
      plan: { watch: 'Starší scénář', why: 'Ranní low', invalid: 'Nad high' },
    };
    const ctx = mentorContext(
      at,
      'MNQ',
      bars,
      [plan],
      [old, { ...old, id: 'memo', time: at - 120, created: 10, plan: undefined }],
    );
    expect(ctx.versions.map((v) => v.source)).toEqual(['chat', 'deník']);
    const data = JSON.parse(replaySight(sight(ctx)).context);
    expect(data.initialPlan.watch).toBe('Starší scénář');
    expect(data.currentPlan.rule).toEqual(plan.rule);
    expect(data.versions).toBe(2);
  });
  it('projects only reviewed evidence to Astra, without internal ids, later order prices or private Playbook replies', () => {
    const ctx = review();
    for (const voice of [false, true]) {
      const raw = replaySight({ ...sight(ctx), voice }).context;
      expect(raw).not.toMatch(/SOUKROMÁ|private-|9999/);
      const data = JSON.parse(raw);
      expect(data.comparisons).toHaveLength(2);
      expect(data.comparisons[1].submittedPrice).toBe(101.25);
      expect(data.currentPlan.change).toBe(revision.changeReason);
      expect(data.replayReview.preparationNY).toContain('Průraz');
    }
    expect(mentorPrompt(ctx, 'Co mám ověřit?')).not.toMatch(/SOUKROMÁ|9999/);
  });
  it.each([
    ['Jakou cenu jsem zadal u posledního příkazu?', 'submittedOrder'],
    ['Jak se měnil plán před posledním vstupem?', 'decisionHistory'],
    ['Co jsem si označil před posledním vstupem?', 'marksBeforeDecision'],
    ['Porovnej poslední dva vstupy', 'decisionPair'],
  ])('freezes historical model evidence for %s', (question, field) => {
    const ctx = review();
    const read = vi.fn();
    const playbookFor = vi.fn();
    const out = replaySight({
      ...sight(ctx),
      shareImage: true,
      read,
      includePlaybook: true,
      playbookFor,
      review: { question, localAnswer: 'POZDĚJI' },
    });
    expect(read).not.toHaveBeenCalled();
    expect(playbookFor).not.toHaveBeenCalled();
    expect(out.image).toBeUndefined();
    expect(out.context).not.toMatch(/SOUKROMÁ|POZDĚJI|private-|9999|Obrat|Slabá reakce|Selhal průraz/);
    const data = JSON.parse(out.context);
    expect(data).toEqual({ ...JSON.parse(mentorPrompt(ctx, question)), cursor: at });
    expect(data[field]).toBeTruthy();
    if (field === 'submittedOrder') expect(data[field]).toContain('101.25');
  });
  it('uses the marked candle and pre-open plan without the newer chart or later revision', () => {
    const anchor = { symbol: 'MNQ', time: at - 60, price: 100.5, frame: '1m' };
    const ctx = review(),
      read = vi.fn();
    const selected = candleEvidence(anchor, at, { MNQ: bars });
    const out = replaySight({
      ...sight(ctx),
      anchor,
      read,
      shareImage: true,
      review: { selected, question: 'Co je tady?' },
    });
    const data = JSON.parse(out.context);
    expect(read).not.toHaveBeenCalled();
    expect(data.selected.bar.close).toBe(101);
    expect(data.userMarkerPrice).toBe(100.5);
    expect(data.priorPlan.watch).toBe('Průraz');
    expect(out.context).not.toMatch(/private-|Obrat|Selhal průraz|SOUKROMÁ/);
  });
  it('isolates retrospective and backdated journal edits from all first-pass consumers', () => {
    const replayed = { ...revision, replayed: true };
    const later = { ...revision, id: 'not-due', notedAtCursor: at + 60 };
    const notes = [plan, replayed, later, { ...skip, replayed: true }];
    const ctx = mentorContext(at, 'MNQ', bars, notes, []);
    expect(ctx.counts.skips).toBe(0);
    expect(ctx.archive.decisions).toHaveLength(1);
    expect(ctx.archive.versions).toHaveLength(1);
    expect(ctx.plan?.watch).toBe(plan.expectation);
    expect(backtestSessionPlan(notes, plan.day, plan.session, at)).toBe(plan);
    expect(study(notes).plan?.watch).toBe(plan.expectation);
    expect(replaySight(sight(ctx)).context).not.toMatch(/Obrat|Slabá reakce|návrat do zóny/);
    expect(mentorPrompt(ctx, 'shrnutí')).not.toMatch(/Obrat|Slabá reakce|návrat do zóny/);
  });
  it('shares an explicit first pass skip across replays while keeping rewound reasons out of the strategy', () => {
    const setup = study([plan]);
    expect(fromSkipped('a', { ...skip, replayed: true }, setup, 60)).toBeUndefined();
    expect(fromSkipped('a', { ...skip, notedAtCursor: at + 60 }, setup, 60)).toBeUndefined();
    const example = fromSkipped('a', skip, setup, 60)!;
    expect(example.reason).toContain(skip.text);
    const book = putExample(emptyPlaybook(), example);
    expect(playbookView(book, at, 65, 'a', [], false, [{ ...skip, replayed: true }]).total).toBe(0);
    expect(playbookView(book, at, 65, 'b', []).total).toBe(1);
    expect(playbookView(book, at - 60, 65, 'b', []).total).toBe(0);
  });
  it('does not accept an AI answer as a chart edit', () => {
    const edit: Turn = {
      ...privateTurn,
      sketch: {
        drawingId: 'd',
        panel: 'p',
        tool: 'TrendLine',
        frame: '1m',
        market: 'MNQ',
        action: 'edit',
        change: 'created',
        before: [],
        after: [{ time: at, price: 100 }],
      },
    };
    const ctx = mentorContext(at, 'MNQ', bars, [], [edit]);
    expect(ctx.sketches).toHaveLength(0);
    expect(JSON.parse(replaySight({ ...sight(ctx), linked: edit }).context).linked).toBeUndefined();
  });
});

it('bounds large multi-version chat requests without mutating the local history', () => {
  const turns = Array.from({ length: 10 }, (_, i) => ({
    ...privateTurn,
    id: String(i),
    privateMemory: false,
    text: '\n'.repeat(650),
    // Each escaped control character occupies six characters in serialized JSON.
    reply: '\u0001'.repeat(850),
  }));
  const large = Array.from({ length: 18 }, (_, i) => ({
    ...skip,
    id: String(i),
    recordedAt: i + 65,
    text: '\n'.repeat(700),
  }));
  const ctx = mentorContext(at, 'MNQ', bars, [plan, revision, ...large], turns);
  const out = replaySight({ ...sight(ctx), review: { question: 'Shrnutí', localAnswer: '\n'.repeat(3500) } });
  expect(out.context.length).toBeLessThanOrEqual(48000);
  expect(JSON.parse(out.context)).toMatchObject({
    symbol: 'MNQ',
    cursor: at,
    shortened: true,
    currentPlan: { rule: revision.rule },
  });
  expect(ctx.turns).toHaveLength(10);
  expect(ctx.counts.skips).toBe(18);
});

it('keeps the plain plan trail free of boolean placeholders in chat and in the Astra prompt', () => {
  const ctx = review();
  const question = 'Jak se měnil plán před posledním vynecháním?';
  const reply = localView(ctx, 'chat', question).reply;
  expect(reply).toContain('Long → Short');
  expect(reply).not.toMatch(/\b(false|true|undefined|null)\b/);
  expect(JSON.parse(replaySight({ ...sight(ctx), review: { question } }).context).decisionHistory).toBe(
    reply,
  );
});
