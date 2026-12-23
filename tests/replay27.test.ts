import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  emptyPlaybook,
  putExample,
  playbookView,
  playbookContext,
  playbookKey,
  validPlaybook,
  saveRule,
  setPlaybookSharing,
  localPlaybookReply,
  type PlaybookExample,
} from '../services/replayPlaybook';
import { setMethod, methodText, mentions, candidates, principleKeys } from '../services/replayStrategy';
import { marketEvidence, closedTape, currentClues } from '../services/replayEvidence';
import { localNudge, watchMinute } from '../services/replayCoach';
import { mentorContext } from '../services/replayMentor';
import { replaySight, paneMatchesTape, type ReadMentorChart } from '../services/replaySight';
import { recordChange, checkedShot, type ReplayShot } from '../services/replayRecord';
import {
  exampleReflection,
  closedEntries,
  reflectionInput,
  decisionPlan,
} from '../services/replayReflection';
import { discussable, discussionInput } from '../services/replayDiscussion';
import { practiceReport, continuedAfterExit, skipCategory } from '../services/replayPractice';
import { backtestNoteSessionAt } from '../services/backtestSessionNotes';
import type { BacktestRun } from '../services/backtestTypes';
import { studyRequest } from '../services/replayStudy';

const t = Date.parse('2026-12-15T14:30:00Z') / 1000;
const bar = (time: number, close = 100) => ({
  time,
  open: 100,
  low: Math.min(99, close),
  high: Math.max(101, close),
  close,
  volume: 12,
});
const rows = (n: number, first = t) => Array.from({ length: n }, (_, i) => bar(first + i * 60));
const suffix = Array.from({ length: 1000 }, (_, i) => ({
  time: t + 60 * (i + 1),
  open: 6000,
  low: 6000,
  get high(): number {
    throw Error('Future high read');
  },
  close: 999999,
  volume: 6,
}));
const sample: PlaybookExample = {
  origin: 'order',
  run: 'private-run',
  note: 'private-note',
  source: 'private-sample',
  side: 'buy',
  time: t,
  available: t,
  written: 50,
  frame: '1m',
  reason: 'Budoucí vstup 812345, změna struktury, FVG',
  review: { reason: 'OPRAVA 99999 FVG', at: t + 300, written: 100, kind: 'corrected', standalone: false },
};
const pb = setMethod(
  saveRule(putExample(emptyPlaybook(), sample), 'general', 'Pouze od dneška 987654', t, 80),
  ['bias5', 'fvg'],
  true,
);
const view = (at: number) => playbookView(pb, at, 200, 'other', []);
const brief = (at: number) => JSON.stringify(playbookContext(view(at)));
const immutable = () => JSON.parse(JSON.stringify(pb));
afterEach(() => vi.unstubAllGlobals());

describe('v27 • timeless principles, dated examples', () => {
  it('proposes individual principles from the actual writing style without promoting them', () => {
    const why =
      'na 5m jsme bearish,odrzal od 1 deviace a zmena struktury,entry na fvg sl nad strukturu a tp na vwap';
    expect(mentions(why)).toEqual(['bias5', 'dev1', 'choch', 'fvg', 'stopSwing', 'tpVwap']);
    const d = putExample(emptyPlaybook(), { ...sample, reason: why, review: undefined });
    expect(
      candidates(playbookView(d, t, 200, 'other', [])).filter((c) => c.status === 'Hypotéza'),
    ).toHaveLength(6);
    expect(playbookContext(playbookView(d, t - 60, 200, 'other', []))).toBeUndefined();
  });
  it('retains the two explicit choices after serialization and rewinding several years', () => {
    const past = playbookView(immutable(), t - 600 * 86400, 500, 'earlier', []);
    expect(past.groups).toHaveLength(0);
    expect(past.method).toEqual(['bias5', 'fvg']);
    expect(playbookContext(past)).toEqual({
      confirmedPrinciples: methodText(['bias5', 'fvg']),
      patterns: [],
    });
    expect(localPlaybookReply(past, 'Moje pravidla')).toContain('FVG');
    expect(brief(t - 60)).not.toMatch(/Budoucí|99999|812345|987654|private/);
    expect(brief(t)).toContain('812345');
    expect(brief(t)).not.toContain('OPRAVA');
    expect(brief(t + 300)).toContain('OPRAVA');
    expect(brief(t + 300)).not.toContain('812345');
  });
  it('keeps negative examples separate and does not count a repeated candle twice', () => {
    let data = putExample(emptyPlaybook(), sample);
    data = putExample(data, { ...sample, run: 'repeat', source: 'repeat' });
    data = putExample(data, { ...sample, origin: 'skip', run: 'skip', source: 'skip', review: undefined });
    const v = playbookView(data, t, 200, 'another', []);
    expect(candidates(v).find((x) => x.key === 'fvg')).toMatchObject({
      status: 'Upřesnit',
      taken: 1,
      skipped: 1,
    });
  });
  it('revokes a principle without altering other choices or private samples', () => {
    const d = setMethod(immutable(), ['bias5'], false);
    expect(d.method).toEqual(['fvg']);
    expect(d.samples).toEqual(pb.samples);
    expect(
      setPlaybookSharing({ ...pb, useInChat: true, afterTrade: true, reviewImage: true }, 'astra', false),
    ).toMatchObject({ useInChat: false, afterTrade: false, reviewImage: false });
  });
  it.each([['FVG at 812345'], ['__proto__'], ['constructor'], ['bias5', 'bias5'], [{}]])(
    'rejects invalid codes',
    (...invalid) => {
      expect(validPlaybook({ ...pb, method: invalid })).toBe(false);
      expect(methodText(invalid as never)).toBeUndefined();
    },
  );
  it('scopes matching to owner, strategy, account and symbol', () => {
    const ref = playbookKey('a', '1', 'MNQ', '  NY foO ');
    expect(playbookKey('a', '1', 'MNQ', 'ny foo')).toBe(ref);
    for (const args of [
      ['b', '1', 'MNQ', 'NY foo'],
      ['a', '2', 'MNQ', 'NY foo'],
      ['a', '1', 'NQ', 'NY foo'],
      ['a', '1', 'MNQ', 'NY'],
    ] as const)
      expect(playbookKey(args[0], args[1], args[2], args[3])).not.toBe(ref);
  });
});

describe('v27 • market as it was known', () => {
  it('produces identical data if the rest of the day is poisoned or removed', () => {
    const prefix = rows(700, t - 699 * 60);
    const e = marketEvidence([...prefix, ...suffix], t)!;
    expect(e).toEqual(marketEvidence(prefix, t));
    for (const f of [e.m1, e.m5, e.m15, e.h1, e.h4]) {
      expect(f.candles.length).toBeGreaterThan(0);
      expect(f.candles.every((c) => c[0] + (f.minutes - 1) * 60 <= t)).toBe(true);
      expect(f.structure.every((b) => b.breakTime <= t)).toBe(true);
    }
    expect(e.m5.candles.at(-1)?.[0]).toBe(t - 300);
    expect(e.m15.candles.at(-1)?.[0]).toBe(t - 900);
  });
  it('waits for the last minute and rejects incomplete, duplicated or invalid buckets', () => {
    const five = rows(5);
    expect(marketEvidence(five, t + 180)?.m5.candles).toHaveLength(0);
    expect(marketEvidence(five, t + 240)?.m5.candles).toHaveLength(1);
    expect(
      marketEvidence(
        five.filter((_, i) => i !== 2),
        t + 240,
      )?.m5.candles,
    ).toHaveLength(0);
    expect(marketEvidence([...five, five[4]], t + 240)?.m5.candles).toHaveLength(0);
    expect(closedTape([{ ...bar(t), high: 10 }], t)).toEqual([]);
  });
  it('does not manufacture a VWAP or a structural gap on incomplete inputs', () => {
    const first = Date.parse('2026-12-14T23:00:00Z') / 1000;
    const tape = rows(6, first);
    expect(marketEvidence(tape, first + 300)?.vwap).toMatchObject({
      partialSession: false,
      mean: 100,
      upper1: 100,
      lower1: 100,
    });
    expect(marketEvidence(tape.slice(1), first + 300)?.vwap?.partialSession).toBe(true);
    expect(
      marketEvidence(
        tape.map((b) => ({ ...b, volume: 0 })),
        first + 300,
      )?.vwap,
    ).toBeUndefined();
    const jumped = [bar(t), bar(t + 60), { ...bar(t + 180), open: 400, low: 300, close: 400, high: 450 }];
    expect(marketEvidence(jumped, t + 180)?.m1.openFVG).toEqual([]);
  });
  it('waits for both right neighbours before showing a fractal n=2', () => {
    const tape = rows(5);
    tape[2].high = 200;
    expect(marketEvidence(tape, t + 180)?.m1.fractalHigh).toBeUndefined();
    expect(marketEvidence(tape, t + 240)?.m1.fractalHigh?.time).toBe(t + 120);
  });
  it('guards the full chat and study against future price reads and stale plans', () => {
    const bars = [bar(t), ...suffix];
    const ctx = mentorContext(t, 'MNQ', bars, [], []);
    const a = replaySight({
      ctx,
      bars,
      zone: 'Europe/Prague',
      runId: 'sim',
      shareImage: false,
      review: { question: 'Co zlepšit?' },
      includePlaybook: true,
      playbookFor: (at) => playbookContext(view(at - 60)),
    });
    expect(a.context).not.toMatch(/812345|99999|private-/);
    expect(JSON.parse(a.context).playbook.confirmedPrinciples).toHaveLength(2);
    const b = studyRequest(
      {
        anchor: { time: t, price: 100, frame: '1m', symbol: 'MNQ' },
        side: 'buy',
        marks: [],
        shapes: [],
        candles: bars,
        at: t,
        created: 9,
      },
      [],
      undefined,
      undefined,
      bars,
    );
    expect(JSON.parse(b.context).minutes).toHaveLength(1);
    expect(JSON.parse(b.context).market.lastMinute).toBe(t);
  });
});
const localRun = () => {
  const scope = backtestNoteSessionAt(t);
  return {
    id: 'private-run',
    executionSymbol: 'MNQ',
    accountId: 'sim',
    config: { strategy: 'Můj test', timezone: 'Europe/Prague' },
    runtimeState: {
      replay: { cursorTime: t + 300, phase: 'active' },
      maxRevealedTime: t + 300,
      orders: [],
      positions: [],
      fills: [{ orderId: 'private-order', positionId: 'p', filledAt: t + 60, price: 98.75 }],
      closedTrades: [
        {
          runId: 'private-run',
          instrument: 'MNQ',
          direction: 'Long',
          id: 'closed',
          positionId: 'p',
          entryTime: t + 60,
          entryPrice: 98.75,
          initialStopLoss: 97.75,
          initialTakeProfit: 111.25,
          stopLoss: 97.75,
          takeProfit: 111.25,
          exitTime: t + 120,
          exitPrice: 102,
          reason: 'manual',
          pnl: 789012,
          riskAmount: 5,
          mfeR: 2,
          maeR: 0.3,
        },
      ],
      orderEvents: [
        {
          id: 'placed',
          orderId: 'private-order',
          instrument: 'MNQ',
          kind: 'created',
          runId: 'private-run',
          marketTime: t,
          price: 99,
          recordedAt: 15,
          quantity: 1,
          submitted: { type: 'limit', stopLoss: 96.25, takeProfit: 104.5 },
        },
      ],
      notes: [
        {
          kind: 'plan',
          id: 'a',
          ...scope,
          recordedAt: 10,
          marketTime: t,
          bias: 'short',
          expectation: 'Před rozhodnutím',
          invalidation: 'pod low',
          rule: { minutes: 1, relation: 'above', price: '101' },
        },
        {
          kind: 'plan',
          id: 'b',
          ...scope,
          recordedAt: 15,
          marketTime: t,
          bias: 'long',
          expectation: 'POZDĚJI',
          invalidation: 'nad low',
        },
        {
          kind: 'plan',
          id: 'c',
          ...scope,
          recordedAt: 11,
          marketTime: t - 60,
          replayed: true,
          bias: 'short',
          expectation: 'POZDĚJI',
          invalidation: '',
        },
        {
          kind: 'skip',
          id: 'skip',
          boxId: 'private-box',
          side: 'buy',
          price: 100,
          stopLoss: 98,
          takeProfit: 105,
          reasons: ['Choppy'],
          marketTime: t,
          recordedAt: 15,
          text: 'Chybí potvrzení',
          outcome: { result: 'SKRYTÝ VÝSLEDEK' },
        },
      ],
    },
  } as unknown as BacktestRun;
};
const jpeg = 'data:image/jpeg;base64,/9j/2Q==';
const shot: ReplayShot = {
  run: 'private-run',
  time: t,
  frame: '1m',
  kind: 'Před zadáním',
  id: 'placed',
  image: jpeg,
  decision: {
    version: 27,
    market: 'MNQ',
    time: t,
    order: 'private-order',
    drawings: [
      {
        tool: 'TrendLine',
        selected: true,
        points: [
          [t - 60, 99],
          [t, 101],
          [t + 60, 888888],
        ],
      },
    ],
  },
};
const panel = () => ({
  market: 'MNQ',
  bucket: t,
  frame: '1m',
  painted: { ...bar(t), ts: t * 1000 },
  last: bar(t),
  drawings: [],
  screenshot: vi.fn(() => ({ width: 600, height: 400 }) as HTMLCanvasElement),
});
describe('v27 • evidence at placement', () => {
  it('distinguishes delayed fills and later edits from the submitted limit and bracket', () => {
    const r = localRun(),
      entry = closedEntries(r)[0];
    const input = reflectionInput(entry, undefined, view(t - 60), [bar(t), ...suffix], [], {
      run: r,
      shot,
      withImage: true,
    });
    const c = JSON.parse(input.context);
    expect(input.image).toBe(jpeg);
    expect(input.context).not.toMatch(/98\.75|97\.75|111\.25|789012|POZDĚJI|888888|private-|SKRYTÝ/);
    expect(c.entry).toMatchObject({
      kind: 'order',
      plannedPrice: 99,
      orderType: 'limit',
      initialStop: 96.25,
      initialTarget: 104.5,
      riskPoints: 2.75,
    });
    expect(c.market.through).toBe(t);
    expect(c.chart.drawings[0]).toMatchObject({
      origin: 'manual',
      points: [
        [t - 60, 99],
        [t, 101],
      ],
    });
    expect(c.confirmedPrinciples).toHaveLength(2);
    expect(decisionPlan(r, entry)?.expectation).toBe('Před rozhodnutím');
  });
  it('will not attach yesterday’s shot, the wrong order or an unverified legacy image', () => {
    const key = closedEntries(localRun())[0];
    expect(checkedShot(key, shot, false)?.image).toBeUndefined();
    expect(checkedShot(key, shot, false)?.drawings).toHaveLength(1);
    expect(checkedShot(key, { ...shot, decision: undefined }, true)).toBeUndefined();
    for (const delta of [
      { event: 'other' },
      { run: 'other' },
      { order: 'different' },
      { symbol: 'NQ' },
      { time: t - 60 },
    ]) {
      expect(checkedShot({ ...key, ...delta }, shot, true)).toBeUndefined();
    }
  });
  it('refuses a correctly timestamped HTF canvas with a future high', () => {
    const high = { ...bar(t), high: 700 };
    const p = { ...panel(), frame: '5m', last: high, painted: { ...high, ts: t * 1000 } };
    expect(paneMatchesTape(p, [bar(t), ...suffix], t, 'MNQ')).toBe(false);
    const ctx = mentorContext(t, 'MNQ', [bar(t)], [], []);
    const a = replaySight({
      bars: [bar(t), ...suffix],
      ctx,
      runId: 'sim',
      zone: 'Europe/Prague',
      horizon: t,
      shareImage: true,
      read: () => p,
    });
    expect(a.image).toBeUndefined();
    expect(p.screenshot).not.toHaveBeenCalled();
    expect(paneMatchesTape({ ...panel(), frame: '5m' }, [bar(t), ...suffix], t, 'MNQ')).toBe(true);
  });
  it('captures only the first render, never a post-fill retry or a rewound drawing', () => {
    vi.stubGlobal('document', {
      createElement: () => ({ getContext: () => ({ drawImage: () => {} }), toDataURL: () => jpeg }),
    });
    vi.stubGlobal('requestAnimationFrame', (fn: () => void) => fn());
    const before = localRun(),
      next = localRun();
    before.runtimeState.orderEvents = [];
    before.runtimeState.replay.cursorTime = next.runtimeState.replay.cursorTime = t;
    before.runtimeState.maxRevealedTime = t;
    const saved: ReplayShot[] = [];
    const p = panel();
    const run = (read: ReadMentorChart) =>
      recordChange(
        before,
        next,
        read,
        (s) => saved.push(s),
        () => [bar(t)],
      );
    run(() => p);
    expect(saved[0].decision?.order).toBe('private-order');
    let called = false;
    run(() => {
      if (called) return p;
      called = true;
      return;
    });
    expect(saved[1].decision).toBeUndefined();
    before.runtimeState.maxRevealedTime = t + 60;
    run(() => p);
    expect(saved[2].decision).toBeUndefined();
  });
  it('keeps skip discussions distinct, follows up without today’s chart, and clips the conversation', () => {
    const r = localRun(),
      entry = discussable(r).find((e) => e.skip)!;
    const image = { ...shot, id: 'skip', decision: { ...shot.decision!, order: undefined, skip: 'skip' } };
    const input = discussionInput(
      r,
      entry,
      view(t - 60),
      [bar(t), ...suffix],
      Array.from({ length: 10 }, (_, i) => ({ question: 'a' + i, reply: 'b' })),
      [],
      image,
      true,
    )!;
    expect(input.image).toBe(jpeg);
    const data = JSON.parse(input.context);
    expect(data.entry.kind).toBe('skipped');
    expect(data.entry.reason).toContain('Chybí potvrzení');
    expect(data.entry.firstFill).toBeUndefined();
    expect(data.discussion).toHaveLength(6);
    expect(input.context).not.toMatch(/SKRYTÝ|POZDĚJI|789012/);
    r.runtimeState.replay.cursorTime = t - 60;
    expect(discussable(r)).toEqual([]);
    expect(discussionInput(r, entry, view(t), [], [], [], image, true)).toBeUndefined();
  });
});

describe('v27 • coaching only on corroborated, settled evidence', () => {
  function confirmed() {
    const e = marketEvidence(rows(15, t - 14 * 60), t)!;
    e.m5.structure = [
      { type: 'BOS', direction: 'bullish', breakTime: t - 300, pivotTime: t - 600, price: 98 },
    ];
    e.m1.openFVG = [
      {
        direction: 'bullish',
        top: 100,
        bottom: 99,
        beforeLastTop: 100,
        beforeLastBottom: 99,
        remainingTop: 100,
        remainingBottom: 99,
        from: t - 120,
        touched: true,
        retestOnLast: true,
        distance: 0,
      },
    ];
    return e;
  }
  it('requires an event, a second independent principle and a single direction', () => {
    const e = confirmed();
    expect(currentClues(e, 'buy').has('fvg')).toBe(true);
    expect(currentClues(e, 'sell').has('fvg')).toBe(false);
    expect(localNudge(e, ['fvg'])).toBeUndefined();
    expect(localNudge(e, ['bias5', 'fvg', 'choch'])).toMatchObject({
      facts: 'Long · 5m struktura + dotyk FVG',
      question: 'Co by pro tebe potvrdilo změnu struktury?',
    });
    e.m1.openFVG = [];
    expect(localNudge(e, ['bias5', 'fvg'])).toBeUndefined();
  });
  it('suppresses repeat prompts, stale bars and empty strategies', () => {
    const e = confirmed(),
      med = localNudge(e, ['bias5', 'fvg'])!;
    expect(localNudge(e, ['bias5', 'fvg'], med)).toBeUndefined();
    expect(localNudge(e, ['bias5', 'fvg'], { ...med, time: t - 1200 })).toBeUndefined();
    expect(localNudge({ ...e, lastMinute: t - 60 }, principleKeys)).toBeUndefined();
    expect(watchMinute([...rows(1), ...suffix], t, [])).toBeUndefined();
  });
});

describe('v27 • cross-session practice report', () => {
  it('counts simulated trades, separates hypothetical results and recognises the pre-order plan', () => {
    const r = localRun(),
      tape = rows(6);
    tape[3].high = 112;
    const report = practiceReport(r, t + 300, []);
    report.add(r, tape);
    report.add({ ...r, id: 'another-strategy', config: { ...r.config, strategy: 'different' } }, tape);
    report.add(
      {
        ...r,
        id: 'later',
        runtimeState: { ...r.runtimeState, replay: { ...r.runtimeState.replay, cursorTime: t + 360 } },
      },
      tape,
    );
    report.add(r, tape);
    const result = report.summary();
    expect(result.count).toBe(1);
    expect(result.rows[0]).toMatchObject({
      n: 1,
      skips: 1,
      tp: 1,
      sl: 0,
      net: 789012,
      manual: 1,
      wouldTp: 1,
      wouldSl: 0,
      meanMfeR: 2,
      meanMaeR: 0.3,
      plan: 1,
      againstPlan: 1,
      missedClose: 1,
      unknownClose: 0,
    });
    expect(result.rows.find((row) => row.label === 'Nevzal · Zmíněný filtr')?.tp).toBe(1);
    expect(JSON.stringify(result)).not.toContain('private');
  });
  it('counts loosening and clearing a stop, never guessing an unchanged early exit', () => {
    const r = localRun(),
      tape = rows(6);
    tape[3].high = 112;
    const e = r.runtimeState.orderEvents![0];
    r.runtimeState.orderEvents!.push(
      {
        ...e,
        id: 'move',
        positionId: 'p',
        kind: 'position-stop-moved',
        previousPrice: 97,
        price: 96,
        marketTime: t + 60,
      },
      {
        ...e,
        id: 'clear',
        positionId: 'p',
        kind: 'position-stop-cleared',
        previousPrice: 96,
        price: undefined,
        marketTime: t + 60,
      },
    );
    const p = practiceReport(r, t + 300, []);
    p.add(r, tape);
    expect(p.summary().rows[0]).toMatchObject({
      widened: 1,
      changed: 1,
      removed: 1,
      unexplainedMoves: 2,
      wouldTp: 0,
    });
  });
  it('rejects late and repeated skipped trades, excludes partial exit extrema', () => {
    const r = localRun();
    r.runtimeState.closedTrades.push({ ...r.runtimeState.closedTrades[0], id: 'part2', pnl: 7 });
    const n = r.runtimeState.notes!.find((n) => n.kind === 'skip')!;
    r.runtimeState.notes!.push(
      { ...n, id: 'late', late: true },
      { ...n, id: 'repeat' },
      { ...n, id: 'other', replayed: true },
    );
    const p = practiceReport(r, t + 300, []);
    p.add(r, rows(6));
    expect(p.summary().rows[0]).toMatchObject({
      n: 1,
      meanMfeR: undefined,
      skips: 1,
      net: 789019,
      manual: 0,
    });
    expect(p.summary().ignored).toBe(3);
  });
  it('does not resolve an unrevealed barrier, missing minute or a simultaneous hit', () => {
    const tape = [bar(t + 60), { ...bar(t + 120), high: 108, low: 90 }];
    expect(continuedAfterExit(tape, t + 60, t, 'buy', 100, 98, 105)).toBe('open');
    expect(continuedAfterExit(tape, t + 120, t, 'buy', 100, 98, 105)).toBe('ambiguous');
    expect(continuedAfterExit(tape.slice(1), t + 120, t, 'buy', 100, 98, 105)).toBe('gap');
    expect(continuedAfterExit([{ ...tape[1], open: 107 }], t + 120, t + 60, 'sell', 100, 105, 98)).toBe('sl');
  });
  it('never infers hesitation from profit or a generic skip', () => {
    expect(skipCategory({ text: 'Váhal jsem', reasons: [] })).toBe('Zmíněné váhání');
    expect(skipCategory({ text: 'Nevím', reasons: [] })).toBe('Jiný / neurčený');
    expect(skipCategory({ text: 'Neměl jsem strach', reasons: [] })).toBe('Jiný / neurčený');
  });
});

describe('v27 • separate debrief', () => {
  it('only adds exit details in the explicit review and refuses them behind the cursor', () => {
    const r = localRun(),
      e = closedEntries(r)[0];
    const review = (include: boolean) =>
      discussionInput(r, e, view(t - 60), [bar(t), ...suffix], [], [], shot, false, include);
    expect(review(false)?.context).not.toContain('789012');
    const data = JSON.parse(review(true)!.context);
    expect(data.market.lastMinute).toBe(t);
    expect(data.cursor).toBe(t + 120);
    expect(data.review.net).toBe(789012);
    r.runtimeState.closedTrades[0].outcomeAmbiguous = true;
    expect(review(true)?.context).not.toContain('789012');
    r.runtimeState.replay.cursorTime = t;
    expect(review(true)).toBeUndefined();
  });
  it('recomputes a hypothetical box only to the last revealed minute, with no future outcome from storage', () => {
    const r = localRun(),
      e = discussable(r).find((x) => x.skip)!;
    const tape = rows(4);
    tape[3].high = 110;
    const review = () =>
      JSON.parse(discussionInput(r, e, view(t - 60), tape, [], [], undefined, false, true)!.context);
    r.runtimeState.replay.cursorTime = t + 120;
    expect(review().review.simulated.status).toBe('open');
    expect(JSON.stringify(review())).not.toMatch(/SKRYTÝ|789012/);
    r.runtimeState.replay.cursorTime = t + 180;
    expect(review().review.simulated.status).toBe('tp');
  });
});

it('checks the production reflection path using a standalone synthetic setup without any personal data', () => {
  const ex = exampleReflection();
  const data = JSON.parse(ex.context);
  expect(ex.image).toBeUndefined();
  expect(data.entry.reason).toContain('Fiktivní příklad');
  expect(data.candles1m).toHaveLength(6);
  expect(data.confirmedPrinciples).toHaveLength(2);
  expect(ex.context).not.toMatch(/private-|OPRAVA|812345|789012/);
});

it('keeps the original FVG, the remaining gap and the actual market entry distinct', () => {
  const data = JSON.parse(exampleReflection().context);
  expect(data.entry.firstFill).toBe(20000);
  expect(data.market.m1.openFVG).toContainEqual(
    expect.objectContaining({
      top: 20001,
      bottom: 19997,
      beforeLastTop: 20001,
      remainingTop: 19999,
      retestOnLast: true,
    }),
  );
});
