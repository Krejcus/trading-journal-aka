import { describe, expect, it } from 'vitest';
import {
  inkGroups,
  inkTape,
  explainMark,
  drawingCommand,
  inkDecision,
  type InkDecision,
  type InkGroup,
} from '../services/replayAstraInk';
import {
  inkFeedback,
  inkCounts,
  inkPrinciples,
  removeInkRule,
  resolveMark,
  validInk,
  noInk,
} from '../services/replayInkMemory';
import { inkEntries, selectionInput, parseSelection } from '../services/replayInkSession';
import {
  emptyPlaybook,
  playbookView,
  playbookContext,
  playbookKey,
  validPlaybook,
} from '../services/replayPlaybook';
import type { BacktestRun } from '../services/backtestTypes';
import type { MarketCandle } from '../services/marketDataCalculations';
import type { ReplayShot } from '../services/replayRecord';

const start = Date.parse('2026-12-15T23:00:00Z') / 1000;
const t = (i: number) => start + i * 60;
const b = (i: number, low: number, high: number, close = (low + high) / 2, open = close): MarketCandle => ({
  time: t(i),
  low,
  high,
  open,
  close,
  volume: 100 + i,
});
const bars = [
  b(0, 115, 119),
  b(1, 111, 114),
  b(2, 106, 108),
  b(3, 104, 108),
  b(4, 110, 120),
  b(5, 105, 110),
  b(6, 101, 103),
  b(7, 102, 105),
  b(8, 101, 109),
  b(9, 98, 103),
  b(10, 95, 96),
  b(11, 95, 99),
  b(12, 95, 108),
];
const d: InkDecision = {
  source: 'private-id',
  run: 'private-run',
  time: t(11),
  symbol: 'MNQ',
  side: 'sell',
  price: 98,
  stop: 119,
  target: 91,
};
const setup = (tape = bars, dec = d) => inkGroups(inkTape(tape, dec.time), dec, 'setup');
const gap = setup().find((g) => g.kind === 'gap')!;
const last = gap.choices[0],
  prior = gap.choices[1];
const choose = (rank: 0 | 1 = 1, scope: 'local' | 'strategy' | 'dismiss' = 'strategy', mem = noInk) =>
  inkFeedback(mem, d, gap, t(12), last, gap.choices[rank], 'half', 'tajná poznámka 26 348', scope, 4321);

describe('Astra drawing geometry', () => {
  it('excludes the post-decision candle even on a tape containing future bars', () => {
    const guarded = [
      ...bars.slice(0, 12),
      {
        ...bars[12],
        get high(): number {
          throw Error('future OHLC');
        },
      },
    ];
    expect(setup(guarded)).toEqual(setup(bars.slice(0, 12)));
    expect(inkTape(guarded, t(11)).bars).toHaveLength(12);
    expect(last.area).toEqual({ bottom: 96, top: 101, remaining: [99, 101] });
    expect(last.touch).toEqual({ time: t(11), price: 96 });
    expect(last.halfTouch).toEqual({ time: t(11), price: 98.5 });
    expect(explainMark(last, 'half').focus).toEqual({ time: t(11), price: 98.5 });
    expect(
      setup(bars, { ...d, time: t(12) }).find((g) => g.kind === 'gap')?.choices[0].area?.remaining,
    ).toBeUndefined();
  });
  it('never draws the FVG before its third bar, or a return on creation', () => {
    for (const i of [8, 9, 10]) {
      const rows = setup(bars, { ...d, time: t(i) });
      const z = rows.find((g) => g.kind === 'gap')?.choices.find((c) => c.from.time === t(10));
      if (i === 10) {
        expect(z).toBeTruthy();
        expect(z?.touch).toBeUndefined();
        expect(z?.sources).toEqual([t(8), t(9), t(10)]);
      } else expect(z).toBeUndefined();
    }
  });
  it('derives a bullish gap and shrinks the residual from above', () => {
    const reversed = bars.map((a) => ({
      ...a,
      high: 200 - a.low,
      low: 200 - a.high,
      open: 200 - a.open,
      close: 200 - a.close,
    }));
    const item = setup(reversed, { ...d, side: 'buy' }).find((g) => g.kind === 'gap')!.choices[0];
    expect(item.area).toEqual({ top: 104, bottom: 99, remaining: [99, 101] });
    expect(item.touch?.price).toBe(104);
  });
  it('separates the first wick from the confirming close', () => {
    const pivot = [b(0, 100, 103), b(1, 95, 99), b(2, 100, 106), b(3, 94, 105, 96), b(4, 90, 97, 92)];
    const row = setup(pivot, { ...d, time: t(4) }).find((g) => g.kind === 'structure')!.choices[0];
    expect(row.focus.time).toBe(t(4));
    expect(explainMark(row, 'wick').focus.time).toBe(t(3));
    expect(setup(pivot, { ...d, time: t(3) }).some((g) => g.kind === 'structure')).toBe(false);
  });
  it('requires a completed 5m context, volume and session continuity', () => {
    const tape = Array.from({ length: 15 }, (_, i) => b(i, 98, 112, 99, 107));
    tape[0] = b(0, 100, 101);
    expect(inkTape(tape, t(9)).bands).toBeTruthy();
    const good = setup(tape, { ...d, time: t(9) }).find((g) => g.kind === 'band');
    expect(good?.choices[0].known).toBe(t(9));
    expect(good?.choices[0].sources).toEqual([5, 6, 7, 8, 9].map(t));
    expect(setup(tape, { ...d, time: t(8) }).find((g) => g.kind === 'band')?.choices[0].known).toBe(t(4));
    expect(inkTape(tape.slice(1), t(10)).bands).toBeUndefined();
    expect(
      inkTape(
        tape.filter((_, i) => i !== 2),
        t(10),
      ).bands,
    ).toBeUndefined();
    expect(
      inkTape(
        tape.map((a) => ({ ...a, volume: 0 })),
        t(10),
      ).bands,
    ).toBeUndefined();
    expect(
      inkTape(
        tape.map((a) => ({ ...a, volume: NaN })),
        t(10),
      ).bands,
    ).toBeUndefined();
  });
  it('does not bridge a missing minute or a duplicate with a false price gap', () => {
    const a = bars.filter((x) => x.time !== t(9));
    expect(setup(a)).toHaveLength(0);
    expect(setup([...bars.slice(0, 9), bars[9], ...bars.slice(9)])).toHaveLength(0);
    expect(setup(bars.slice(0, 9))).toEqual([]);
    expect(inkTape(bars, NaN).bars).toEqual([]);
  });
  it('uses the original targets and only confirmed n=2 extrema', () => {
    const risk = inkGroups(inkTape(bars, d.time), d, 'risk');
    expect(risk.map((r) => r.kind)).toEqual(['stop', 'target', 'variant']);
    expect(risk[0].choices[0].focus.price).toBe(119);
    expect(risk[1].choices[0].focus.price).toBe(91);
    expect(risk[1].choices[0].reference?.time).toBe(d.time);
    expect(risk[2].choices[0]).toMatchObject({ title: 'Varianta pro test', dashed: true });
    const before = inkGroups(inkTape(bars, t(5)), { ...d, time: t(5) }, 'risk');
    expect(before.some((g) => g.kind === 'variant')).toBe(false);
    expect(before[0].choices[0].reference).toBeUndefined();
    expect(inkGroups(inkTape(bars, t(6)), { ...d, time: t(6) }, 'risk')[0].choices[0].reference?.price).toBe(
      120,
    );
    expect(inkGroups(inkTape(bars, d.time), { ...d, stop: undefined, target: undefined }, 'risk')).toEqual(
      [],
    );
  });
  it('asks before marking a skip and draws just one stated unmet condition', () => {
    const seq = [
      b(0, 100, 110),
      b(1, 99, 112),
      b(2, 94, 99),
      b(3, 98, 103),
      b(4, 100, 108),
      b(5, 93, 105, 96),
      b(6, 91, 96, 92),
    ];
    const skip = (reason: string, i = 5) =>
      inkGroups(inkTape(seq, t(i)), { ...d, skipped: true, time: t(i), reason }, 'skip');
    for (const reason of ['TP by vyšel', 'Není čistý spouštěč', 'Chyběl close nad maximem.', 'Nevím'])
      expect(skip(reason)).toEqual([]);
    expect(skip('Chyběl close pod minimem.')).toHaveLength(1);
    expect(skip('Čekal jsem na uzavření pod minimem.')[0].choices[0]).toMatchObject({
      kind: 'missing',
      dashed: true,
      focus: { time: t(2), price: 94 },
    });
    expect(skip('Chyběl close pod minimem.', 6)).toEqual([]);
    expect(setup(seq, { ...d, skipped: true, time: t(5) })).toEqual([]);
  });
});

describe('Astra drawing learning and isolation', () => {
  it('retains the local correction and reason only for the exact decision, with revision time', () => {
    const memory = choose(1, 'local');
    expect(memory.rules).toEqual({});
    expect(resolveMark(gap, memory, d, t(11)).mark).toBe(last);
    expect(resolveMark(gap, memory, d, t(12)).mark).toBe(prior);
    expect(resolveMark(gap, memory, { ...d, run: 'next' }, t(12)).mark).toBe(last);
    expect(resolveMark(gap, memory, d, t(12)).record?.reason).toMatch(/tajná poznámka/);
    expect(inkCounts(memory, t(11)).corrected).toBe(0);
  });
  it('transfers an approved interpretation to an earlier market date but never a price, note, time or side', () => {
    const memory = choose();
    const old = { ...d, run: 'other', time: d.time - 86400 };
    const earlier = setup(
      bars.map((x) => ({
        ...x,
        time: x.time - 86400,
        high: x.high + 10,
        low: x.low + 10,
        open: x.open + 10,
        close: x.close + 10,
      })),
      old,
    ).find((g) => g.kind === 'gap')!;
    const selected = resolveMark(earlier, memory, old, old.time);
    expect(selected.mark).toBe(earlier.choices[1]);
    expect(selected.mark.from.price).toBe(prior.from.price + 10);
    expect(selected.meaning).toBe('half');
    expect(selected.applied).toBe(true);
    expect(selected.record).toBeUndefined();
    const book = { ...emptyPlaybook(), drawings: memory };
    const view = playbookView(book, old.time, 9999, old.run, []);
    const context = JSON.stringify(playbookContext(view));
    expect(context).toMatch(/poloviny/);
    expect(context).toMatch(/předchozí/);
    expect(context).not.toMatch(/tajná|26 348|private|sell|\d{6}/);
    expect(
      playbookContext(playbookView({ ...book, useWithAstra: false }, old.time, 9999, old.run, [])),
    ).toBeUndefined();
    expect(inkPrinciples(removeInkRule(memory, 'gap').rules)).toEqual([]);
  });
  it('counts each drawing once and a dismissal creates no strategy', () => {
    const local = choose(0, 'local');
    const edited = choose(1, 'local', local);
    expect(inkCounts(edited, t(12))).toEqual({ accepted: 0, corrected: 1, dismissed: 0 });
    const decline = choose(0, 'dismiss', edited);
    expect(inkCounts(decline, t(12))).toEqual({ accepted: 0, corrected: 0, dismissed: 1 });
    expect(decline.rules).toEqual({});
    expect(decline.records[0].reason).toBe('');
    expect(inkFeedback(noInk, d, gap, t(11), last, last, 'edge', '', 'local', 2222).records[0].status).toBe(
      'accepted',
    );
  });
  it('rejects stale candidates and time travel', () => {
    expect(inkFeedback(noInk, d, gap, t(10), last, last, 'edge', '', 'strategy', 99)).toBe(noInk);
    expect(inkFeedback(noInk, d, gap, t(11), last, { ...last }, 'edge', '', 'strategy', 99)).toBe(noInk);
    const future = choose();
    expect(inkFeedback(future, d, gap, t(11), last, last, 'edge', '', 'strategy', 99)).toBe(future);
  });
  it('keeps v27 compatible, validates vocabulary and namespaces storage', () => {
    expect(validPlaybook(emptyPlaybook())).toBe(true);
    expect(validPlaybook({ ...emptyPlaybook(), drawings: choose() })).toBe(true);
    for (const rules of [
      { fake: { meaning: 'edge', rank: 0 } },
      { gap: { meaning: 'leak', rank: 0 } },
      { gap: { meaning: 'half', rank: 2 } },
      { gap: { meaning: 'half', rank: 0, price: 98 } },
    ])
      expect(validInk({ rules, records: [] } as any)).toBe(false);
    const base = playbookKey('alice', 'account', 'MNQ', 'NY');
    for (const key of [
      playbookKey('bob', 'account', 'MNQ', 'NY'),
      playbookKey('alice', 'other', 'MNQ', 'NY'),
      playbookKey('alice', 'account', 'NQ', 'NY'),
      playbookKey('alice', 'account', 'MNQ', 'London'),
    ])
      expect(key).not.toBe(base);
  });
});
describe('Astra reference-only ChatGPT protocol', () => {
  it('accepts a bounded list of existing ids only', () => {
    expect(parseSelection(JSON.stringify({ choices: [prior.id] }), [gap])).toEqual({ gap: prior.id });
    expect(parseSelection('{"choices":[]}', [gap])).toEqual({});
    for (const reply of [
      'wrong',
      'null',
      '{"choices":["gap-imagined"]}',
      '{"choices":[{"price":17}]}',
      JSON.stringify({ choices: [prior.id], action: 'submit' }),
      JSON.stringify({ choices: [prior.id, prior.id] }),
    ])
      expect(parseSelection(reply, [gap])).toBeUndefined();
    expect(resolveMark(gap, noInk, d, d.time, prior.id).mark).toBe(prior);
    expect(resolveMark(gap, choose(1), { ...d, run: 'next' }, d.time, last.id).mark).toBe(prior);
  });
  it('limits model evidence to the decision and the matching verified manual drawing', () => {
    const shot = {
      id: 'id',
      time: d.time,
      kind: 'order',
      run: d.run,
      frame: '1m',
      image: 'DO_NOT_SEND',
      decision: {
        time: d.time,
        version: 27,
        market: 'MNQ',
        order: 'order',
        drawings: [
          {
            tool: 'TrendLine',
            points: [
              [t(6), 109],
              [t(12), 81001],
            ],
          },
        ],
      },
    } as unknown as ReplayShot;
    const body = selectionInput({ ...d, event: 'id', order: 'order' }, [gap], bars, choose().rules, shot)!;
    const model = JSON.parse(body.context);
    expect(model.m1.at(-1).time).toBe(d.time);
    expect(model.chartAtDecision.drawings[0].points).toEqual([[t(6), 109]]);
    expect(body.context).not.toMatch(/private|81001|tajná|DO_NOT_SEND|positionId|exit|filledAt/);
    expect(JSON.parse(selectionInput(d, [gap], bars, {}, shot)!.context).chartAtDecision).toBeUndefined();
    const dangerous = { ...gap, choices: [{ ...last, known: t(12) }] } as InkGroup;
    expect(selectionInput(d, [dangerous], bars, {})).toBeUndefined();
    expect(selectionInput(d, [gap], bars.slice(0, 2), {})).toBeUndefined();
  });
  it('does not infer price and brackets from a subsequent execution', () => {
    const e = inkDecision({
      order: 'x',
      symbol: 'MNQ',
      time: t(5),
      filledAt: t(8),
      source: 'x',
      run: 'r',
      side: 'sell',
      exit: t(9),
      price: 2123,
      stop: 4000,
      target: 1000,
    });
    expect([e.price, e.stop, e.target]).toEqual([undefined, undefined, undefined]);
  });
  it('selects original same-market intent, independently of fills, later annotations or outcome', () => {
    const made = {
      id: '1',
      runId: 'r',
      side: 'sell',
      instrument: 'MNQ',
      orderId: 'x',
      price: 117,
      kind: 'created',
      marketTime: t(3),
      submitted: { type: 'limit', stopLoss: 120, takeProfit: 99 },
    };
    const skip = {
      id: 's',
      kind: 'skip',
      side: 'buy',
      marketTime: t(5),
      price: 101,
      reasons: ['Nevím'],
      text: 'no',
      outcome: { result: 'TP' },
    };
    const run = {
      id: 'r',
      executionSymbol: 'MNQ',
      runtimeState: {
        replay: { phase: 'active', cursorTime: t(6) },
        positions: [],
        closedTrades: [],
        fills: [],
        orderEvents: [
          made,
          { ...made, marketTime: t(4), kind: 'stop-moved', price: 300 },
          { ...made, orderId: 'future', marketTime: t(7) },
          { ...made, orderId: 'other', instrument: 'NQ' },
        ],
        notes: [
          skip,
          { ...skip, id: 'late', late: true },
          { ...skip, id: 'after', notedAtCursor: t(7) },
          { ...skip, id: 'repeat', replayed: true },
          {
            kind: 'entry',
            marketTime: t(3),
            notedAtCursor: t(4),
            side: 'sell',
            orderId: 'x',
            text: 'FUTURE',
          },
        ],
      },
    } as unknown as BacktestRun;
    const entries = inkEntries(run);
    expect(entries).toHaveLength(2);
    expect(entries[0].skipped).toBe(true);
    expect(entries[1]).toMatchObject({ time: t(3), price: 117, stop: 120, target: 99 });
    expect(JSON.stringify(entries)).not.toMatch(/outcome|TP|FUTURE|future|300,/);
    run.runtimeState.replay.cursorTime = t(2);
    expect(inkEntries(run)).toEqual([]);
  });
  it('routes explicit chart commands and leaves ordinary conversation alone', () => {
    expect(drawingCommand('Ukaž mi, jak jsi pochopila můj vstup.')).toBe('setup');
    expect(drawingCommand('Astro, ukaž, proč právě tady SL a TP.')).toBe('risk');
    expect(drawingCommand('Jak bys zakreslila vstup?')).toBeUndefined();
  });
});
describe('Nevzal clarification', () => {
  const example = { ...d, skipped: true, time: t(10) };
  it('does not turn a negation, a vague reason or a conflicting condition into a drawing', () => {
    for (const reason of [
      'Nečekal jsem na close pod minimem.',
      'Čekal jsem na něco jiného.',
      'Chyběl close pod VWAP.',
      'Čekal jsem na close a návrat do FVG.',
      'Chtěl jsem jiný obchod.',
    ]) {
      expect(inkGroups(inkTape(bars, t(10)), { ...example, reason }, 'skip')).toEqual([]);
    }
  });
  it('can show an untouched gap on explicit explanation, then remembers the confirmed clarification', () => {
    const source = inkTape(bars, t(10));
    const direct = inkGroups(source, { ...example, reason: 'Chyběl návrat do FVG.' }, 'skip');
    expect(direct).toHaveLength(1);
    expect(direct[0].kind).toBe('missedGap');
    const g = inkGroups(source, example, 'skip', 'missedGap')[0];
    const c = g.choices[0];
    expect(c.touch).toBeUndefined();
    expect(c.from.time).toBe(t(10));
    const after = inkFeedback(noInk, example, g, t(10), c, c, 'retest', 'Jen upřesnění', 'local', 2234);
    expect(after.records[0].clarified).toBe(true);
    expect(after.rules).toEqual({});
    expect(resolveMark(g, after, example, t(10)).record?.status).toBe('accepted');
    expect(
      inkGroups(inkTape(bars, t(11)), { ...example, time: t(11) }, 'skip', 'missedGap')
        .flatMap((row) => row.choices)
        .some((x) => x.from.time === t(10)),
    ).toBe(false);
  });
  it('never applies an unmet-condition explanation to a taken trade', () => {
    expect(inkGroups(inkTape(bars, d.time), d, 'skip', 'missedGap')).toEqual([]);
  });
});
it('sends drawing selection only via an Astra-capable plan and rejects future bars before transport', async () => {
  const { createMentorProvider } = await import('../server/replayMentorProvider');
  const input = selectionInput(d, [gap], bars, {})!;
  const payload = { mode: 'chat', question: 'Vyber jednu zónu', context: input.context };
  const sent: { model: string; instructions: string }[] = [];
  const deps = {
    key: () => 'example',
    now: Date.now,
    fetch: async (_: unknown, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response(
        'data: {"type":"response.output_text.delta","delta":"OK"}\ndata: {"type":"response.completed"}\n',
        { headers: { 'Content-Type': 'text/event-stream' } },
      );
    },
  };
  const signal = new AbortController().signal;
  for (const config of [{}, { planModel: 'vision', planAstra: false }, { planAstra: true }]) {
    const res = await createMentorProvider({ ...deps, ...config })('viewer', payload, signal);
    expect(res.status).toBe(403);
  }
  const route = createMentorProvider({ ...deps, planModel: 'vision', planAstra: true });
  for (const partial of [{ m1: bars }, { m1: [] }, { groups: [] }, { groups: [1, 2, 3, 4] }]) {
    const res = await route(
      'viewer',
      { ...payload, context: JSON.stringify({ ...JSON.parse(input.context), ...partial }) },
      signal,
    );
    expect(res.status).toBe(400);
  }
  expect(sent).toHaveLength(0);
  const ok = await route('viewer', payload, signal);
  expect(ok.status).toBe(200);
  expect(sent[0].model).toBe('gpt-6.3-astra');
  expect(sent[0].instructions).toMatch(/choices/);
  expect(await ok.text()).toContain('OK');
});
