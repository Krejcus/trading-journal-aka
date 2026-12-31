import { createBacktestOrder, createBacktestRuntime, enqueueBacktestOrder } from '../services/backtestEngine';
import { planTrail } from '../services/replayPlanReview';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BacktestEntryNote, BacktestPlanNote, BacktestSkipNote } from '../services/backtestSessionNotes';
import type { BacktestOrderEvent } from '../services/backtestTypes';
import { localView, mentorContext, mentorPrompt, type Turn } from '../services/replayMentor';

const t = Date.parse('2026-12-17T14:30:00Z') / 1000;
const plan: BacktestPlanNote = {
  kind: 'plan',
  id: 'a',
  marketTime: t - 120,
  recordedAt: 10,
  bias: 'long',
  session: 'ny',
  day: '2026-12-17',
  expectation: 'VWAP',
  invalidation: 'Close pod',
  dayType: 'trend',
};
const flip: BacktestPlanNote = {
  ...plan,
  id: 'b',
  bias: 'short',
  marketTime: t,
  recordedAt: 30,
  expectation: 'Sweep',
  changeReason: 'Impuls',
  invalidation: 'Close nad',
};
const entry: BacktestEntryNote = {
  kind: 'entry',
  id: 'e',
  orderId: 'o',
  marketTime: t,
  recordedAt: 50,
  side: 'buy',
  text: 'Test',
};
const event: BacktestOrderEvent = {
  instrument: 'MNQ',
  kind: 'created',
  orderId: 'o',
  id: 'ev',
  runId: 'r',
  marketTime: t,
  recordedAt: 20,
};
const skip: BacktestSkipNote = {
  kind: 'skip',
  id: 's',
  marketTime: t,
  recordedAt: 40,
  price: 100,
  stopLoss: 98,
  side: 'buy',
  text: 'Chybí potvrzení',
  reasons: ['Pozdě'],
};
const chat: Turn = {
  id: 'c',
  time: t - 60,
  created: 15,
  symbol: 'MNQ',
  text: '',
  reply: '',
  source: 'pravidla',
  plan: { watch: 'FVG', why: 'Návrat', invalid: 'Nové high' },
};

describe('Plán před rozhodnutím', () => {
  it('uses the click, not the later note, across both sources and unsorted journal rows', () => {
    const ctx = mentorContext(t, 'MNQ', [], [flip, entry, plan], [chat], [event]);
    expect(ctx.plan?.watch).toBe('Sweep');
    expect(ctx.comparisons[0]).toMatchObject({ originalTime: t - 120, planTime: t - 60 });
    const result = localView(ctx, 'chat', 'Dodržel jsem plán?');
    expect(result.reference).toBe(t);
    expect(result.reply).toContain('„VWAP“ → „FVG“');
    expect(result.reply).not.toMatch(/Sweep|proti plánu|ve směru/);
  });
  it('compares the explicit bias and labels a skip separately, with no duplicate invalidation', () => {
    const ctx = mentorContext(t, 'MNQ', [], [entry, flip, skip, plan], [], [event]);
    const [skipped, taken] = ctx.comparisons;
    expect(skipped.summary).toContain('Vynechaný obchod šel proti plánu (Short)');
    expect(skipped.summary.match(/Close nad/g)).toHaveLength(1);
    expect(taken.summary).toContain('ve směru plánu (Long)');
    expect(localView(ctx, 'recap', '').reply).toContain('Chybí potvrzení');
  });
  it('does not assign a revision when click order is ambiguous or the event belongs elsewhere', () => {
    for (const e of [
      undefined,
      { ...event, recordedAt: 30 },
      { ...event, instrument: 'NQ' as const },
      { ...event, marketTime: t + 60 },
      { ...event, orderId: 'other' },
    ]) {
      const row = mentorContext(t, 'MNQ', [], [flip, entry], [], e ? [e] : []).comparisons[0];
      expect(row.summary).toContain('nelze');
      expect(row.planTime).toBeUndefined();
    }
  });
  it('does not silently backfill a missing plan after the click', () => {
    expect(mentorContext(t, 'MNQ', [], [flip, entry], [], [event]).comparisons[0].summary).toContain('nemám');
  });
  it('is invariant to unrevealed data, including notes written on a later bar and targeted NY plans', () => {
    const baseline = mentorContext(t, 'MNQ', [], [plan], []);
    const more = mentorContext(
      t,
      'MNQ',
      [],
      [
        plan,
        { ...entry, notedAtCursor: t + 60 },
        { ...flip, marketTime: t + 60 },
        { ...skip, late: true },
        { ...flip, day: '2026-12-16' },
      ],
      [
        { ...chat, time: t + 60 },
        { ...chat, symbol: 'NQ' },
      ],
      [{ ...event, marketTime: t + 60 }],
    );
    expect(mentorPrompt(more, 'Co vidíš?')).toBe(mentorPrompt(baseline, 'Co vidíš?'));
    expect(mentorContext(t + 60, 'MNQ', [], [{ ...entry, notedAtCursor: t + 60 }], []).counts.entries).toBe(
      1,
    );
  });
  it('keeps NY preparation written during London but filters actual London decisions', () => {
    const before = t - 7200;
    const ctx = mentorContext(
      t,
      'MNQ',
      [],
      [{ ...plan, marketTime: before }, { ...entry, marketTime: before }, skip],
      [],
    );
    expect(ctx.comparisons).toHaveLength(1);
    expect(ctx.comparisons[0].planTime).toBe(before);
  });
  it('excludes second passes from initial plan provenance and first-pass reach statistics', () => {
    const ctx = mentorContext(
      t,
      'MNQ',
      [],
      [plan, entry, { ...skip, replayed: true }],
      [{ ...chat, revisits: true }],
      [event],
    );
    expect(ctx.comparisons.find((c) => c.id === 'e')?.planTime).toBe(plan.marketTime);
    expect(ctx.comparisons.find((c) => c.id === 's')?.summary).toContain('Opakovaný');
    expect(ctx.replayedSkips).toBe(1);
    expect(ctx.counts.skips).toBe(0);
  });
  it('recognises a moved stop and never infers direction from free text', () => {
    const ctx = mentorContext(
      t,
      'MNQ',
      [],
      [
        plan,
        flip,
        {
          kind: 'move',
          field: 'stop',
          eventId: 'ev',
          id: 'm',
          orderId: 'o',
          marketTime: t,
          recordedAt: 90,
          text: 'long',
          from: 100,
          to: 103,
          reason: 'fear',
        },
      ],
      [],
      [{ ...event, kind: 'position-stop-moved' }],
    );
    expect(ctx.comparisons[0]).toMatchObject({ action: 'Posun SL 100 → 103', planTime: t - 120 });
    expect(ctx.comparisons[0].summary).not.toMatch(/proti plánu|ve směru/);
  });
});

it('keeps the journal and mentor denominators consistent after a rewind', async () => {
  const { reviewDecisions } = await import('../services/replayDecisions');
  const outcome = { horizonTime: t + 60, complete: true, result: 'tp' as const, mfeR: 3, tpR: 3, top: null };
  const rows = [
    { ...skip, outcome },
    { ...skip, id: 'again', outcome, replayed: true },
    { ...skip, id: 'hidden', outcome, notedAtCursor: t + 120 },
  ];
  const journal = reviewDecisions(rows, t + 60, {}, '', '');
  expect(journal.cases).toHaveLength(2);
  expect(journal.targets[0]).toMatchObject({ hits: 1, known: 1 });
  expect(mentorContext(t + 60, 'MNQ', [], rows, []).targets).toEqual(journal.targets);
});

describe('Porovnání původního a tehdejšího směru', () => {
  const turn: Turn = { ...chat, plan: { ...chat.plan!, bias: 'short' } };
  it('counts orders and skips separately and reports both directions of a reversal', () => {
    const ctx = mentorContext(t, 'MNQ', [], [plan, entry, { ...skip, side: 'sell' }], [turn], [event]);
    expect(ctx.directions.entries).toEqual({
      total: 1,
      known: 1,
      original: 1,
      active: 0,
      gained: 0,
      lost: 1,
    });
    expect(ctx.directions.skips).toEqual({ total: 1, known: 1, original: 0, active: 1, gained: 1, lost: 0 });
    expect(ctx.comparisons[0].summary).toContain('Shoda nastala až po změně');
    expect(ctx.comparisons[1].summary).toContain('Po změně už ne');
    const reply = localView(ctx, 'chat', 'Kolikrát jsem šel proti původnímu plánu?').reply;
    expect(reply).toContain('Zadané příkazy · Proti původnímu směru 0 z 1, proti směru při rozhodnutí 1 z 1');
    expect(reply).toContain(
      'Vynechané obchody · Proti původnímu směru 1 z 1, proti směru při rozhodnutí 0 z 1',
    );
    expect(localView(ctx, 'recap', '').reply).toContain('Po změně proti směru 1×');
    expect(JSON.parse(mentorPrompt(ctx, '?')).facts.directions).toEqual(ctx.directions);
  });
  it('does not score old text, neutral plans or second attempts', () => {
    for (const version of [chat, { ...turn, plan: { ...turn.plan!, bias: 'neutral' as const } }]) {
      const ctx = mentorContext(t, 'MNQ', [], [plan, entry, { ...skip, replayed: true }], [version], [event]);
      expect(ctx.directions.entries.known).toBe(0);
      expect(ctx.directions.skips.known).toBe(0);
      expect(localView(ctx, 'chat', 'jak často jsem šel proti plánu').reply).not.toContain('0/0');
    }
  });
  it('includes the entire session, with both reversals even when totals cancel out', () => {
    const rows = Array.from({ length: 26 }, (_, i) => ({
      ...skip,
      id: String(i),
      side: i % 2 ? ('sell' as const) : ('buy' as const),
    }));
    const ctx = mentorContext(t, 'MNQ', [], [plan, ...rows], [turn]);
    expect(ctx.comparisons).toHaveLength(20);
    expect(ctx.directions.skips).toEqual({
      total: 26,
      known: 26,
      original: 13,
      active: 13,
      gained: 13,
      lost: 13,
    });
  });
  it('keeps decisions unchanged by same-minute revisions after a click or future outcomes', () => {
    const before = mentorContext(t, 'MNQ', [], [plan, entry], [], [event]);
    const after = mentorContext(
      t + 60,
      'MNQ',
      [],
      [plan, entry, flip, { ...flip, marketTime: t - 60, notedAtCursor: t + 60, recordedAt: 16 }],
      [{ ...turn, time: t, created: 21 }],
      [event],
    );
    expect(after.directions).toEqual(before.directions);
    expect(after.comparisons).toEqual(before.comparisons);
  });
  it('does not treat a late backdated plan as evidence before the order', () => {
    const ctx = mentorContext(t + 60, 'MNQ', [], [{ ...plan, notedAtCursor: t + 60 }, entry], [], [event]);
    expect(ctx.directions.entries.known).toBe(0);
    expect(ctx.comparisons[0].originalTime).toBeUndefined();
  });
  it('does not score contradictory, missing or duplicated records', () => {
    for (const events of [
      [],
      [event, event],
      [{ ...event, recordedAt: 51 }],
      [{ ...event, side: 'sell' as const }],
      [{ ...event, recordedAt: NaN }],
      [{ ...event, recordedAt: 10 }],
    ]) {
      expect(mentorContext(t, 'MNQ', [], [plan, entry], [], events).directions.entries.known).toBe(0);
    }
    const ctx = mentorContext(t, 'MNQ', [], [plan, entry, { ...entry, id: 'copy' }], [], [event]);
    expect(ctx.directions.entries.known).toBe(0);
  });
});

it('keeps the original skip when a replayed copy uses the same id', () => {
  const ctx = mentorContext(t, 'MNQ', [], [plan, skip, { ...skip, replayed: true, recordedAt: 90 }], []);
  expect(ctx.directions.skips).toMatchObject({ known: 1, original: 1, active: 1 });
  expect(localView(ctx, 'chat', 'Kolikrát jsem šel proti plánu?').reply).toContain(
    'Nemám žádný popsaný příkaz',
  );
});

it('does not attach a plan to an order without a timestamp even on an earlier bar', () => {
  const ctx = mentorContext(t, 'MNQ', [], [plan, entry], []);
  expect(ctx.comparisons[0].planTime).toBeUndefined();
  expect(ctx.comparisons[0].summary).toContain('Chybí čas kliknutí');
});

it('keeps a direct comparison linked to the last decision and counts both plans on request', () => {
  const ctx = mentorContext(t, 'MNQ', [], [plan, entry, flip], [], [event]);
  expect(localView(ctx, 'chat', 'Porovnej můj plán s posledním vstupem').reference).toBe(t);
  expect(localView(ctx, 'chat', 'Jak často jsem dodržel plán?').reply).toContain('Původně 1/1');
});

describe('Důvod Proti biasu', () => {
  const tagged = { ...skip, reasons: ['Proti biasu'] };
  const ask = 'Nesedí někde důvod Proti biasu?';
  it('distinguishes a tag matching the initial direction from a possible mismatch', () => {
    const ctx = mentorContext(t, 'MNQ', [], [plan, flip, { ...tagged, side: 'sell' }], []);
    expect(ctx.biasConflicts.count).toBe(1);
    expect(localView(ctx, 'chat', ask).reply).toContain('sedí na původní plán');
    expect(localView(ctx, 'chat', ask).reference).toBe(t);
    const same = mentorContext(t, 'MNQ', [], [plan, tagged], []);
    expect(same.lastSkip?.summary).toContain('jiným časovým rámcem');
    expect(same.lastSkip?.reason).toContain('Proti biasu');
    expect(mentorContext(t, 'MNQ', [], [plan, flip, tagged], []).biasConflicts.count).toBe(0);
  });

  it('never infers a mismatch from free text, unknown direction, replay or a later plan', () => {
    for (const row of [
      { ...skip, text: 'Proti biasu' }, { ...tagged, replayed: true },
      { ...tagged, notedAtCursor: t + 60 }, { ...tagged, recordedAt: plan.recordedAt },
    ]) expect(mentorContext(t, 'MNQ', [], [plan, row], []).biasConflicts.count).toBe(0);
    expect(mentorContext(t, 'MNQ', [], [{ ...plan, bias: 'neutral' }, tagged], []).biasConflicts.count).toBe(0);
    const later = { ...plan, recordedAt: 60, marketTime: t };
    expect(mentorContext(t, 'MNQ', [], [later, tagged], []).biasConflicts.count).toBe(0);
  });
});

describe('Doplnění k rozhodnutí', () => {
  const tagged = { ...skip, reasons: ['Proti biasu'] };
  const ctx = mentorContext(t, 'MNQ', [], [plan, tagged], []);
  const key = ctx.lastSkip!.decisionKey!;
  const explain: Turn = {
    symbol: 'MNQ', source: 'pravidla', id: 'answer', time: t + 60, created: 100, reference: t,
    aboutDecision: key, text: 'Podle hodinovky', reply: 'Doplněno',
  };
  const query = 'Nesedí někde důvod Proti biasu?';

  it('distinguishes simultaneous decisions and keeps the original evidence intact', () => {
    const other = { ...tagged, id: 'second', recordedAt: 39 };
    const pair = mentorContext(t + 60, 'MNQ', [], [plan, tagged, other], [explain]);
    expect(localView(ctx, 'chat', query)).toMatchObject({ asksDecision: key });
    expect(pair.explanations.get(key)).toEqual([explain]);
    expect(pair.biasConflicts).toMatchObject({ count: 2, pending: 1 });
    expect(pair.biasConflicts.latest?.decisionKey).toBe(pair.firstComparisons[1].decisionKey);
    expect(pair.firstComparisons[0]).toEqual(ctx.lastSkip);
    expect(pair.firstComparisons[1].decisionKey).not.toBe(key);
    expect(pair.directions.skips.known).toBe(2);
  });

  it('keeps both clocks and hides the entire explanation before its own horizon', () => {
    const before = mentorContext(t, 'MNQ', [], [plan, tagged], [explain]);
    expect(mentorPrompt(before, '?')).toEqual(mentorPrompt(ctx, '?'));
    const after = mentorContext(t + 60, 'MNQ', [], [plan, tagged], [explain]);
    expect(after.biasConflicts.pending).toBe(0);
    expect(localView(after, 'chat', query).reply).toContain('Ke všem už mám tvoje vysvětlení');
    expect(localView(ctx, 'chat', query).reply).toContain('Zbývá vysvětlit 1 z 1');
    for (const kind of ['chat', 'recap'] as const) {
      const answer = localView(after, kind, 'Porovnej rozhodnutí').reply;
      expect(answer).toContain('Dodatečné vysvětlení · „Podle hodinovky“');
      expect(answer).not.toContain('jiným časovým rámcem');
    }
    expect(localView(after, 'chat', query).reply).toContain(explain.text);
    expect(localView(after, 'chat', 'Co jsem doplnil?').reference).toBe(t);
    expect(after.lastExplanation).toMatchObject({ decisionTime: t, recordedTime: t + 60 });
    expect(JSON.parse(mentorPrompt(after, '?')).history[0]).toMatchObject({ decisionTime: t, time: t + 60 });
    expect(after.directions).toEqual(ctx.directions);
    expect(after.changesByRule).toEqual(ctx.changesByRule);
    expect(after.counts).toEqual(ctx.counts);
  });

  it('archives a retrospective explanation without resolving the first pass', () => {
    const repeat = { ...explain, revisits: true };
    const after = mentorContext(t + 60, 'MNQ', [], [plan, tagged], [repeat]);
    const baseline = mentorContext(t + 60, 'MNQ', [], [plan, tagged], []);
    expect(after.archive.turns).toEqual([repeat]);
    expect(after.biasConflicts.pending).toBe(1);
    expect(mentorPrompt(after, '?')).toEqual(mentorPrompt(baseline, '?'));
  });

  it('rejects duplicate or changed targets, cross-symbol and impossible references', () => {
    for (const notes of [
      [], [tagged, tagged], [{ ...tagged, price: 99 }], [{ ...tagged, recordedAt: 41 }],
      [{ ...tagged, replayed: true }], [{ ...tagged, notedAtCursor: t + 120 }],
    ]) {
      const after = mentorContext(t + 120, 'MNQ', [], [plan, ...notes], [explain]);
      expect(after.lastExplanation).toBeUndefined();
      expect(mentorPrompt(after, '?')).not.toContain(explain.text);
    }
    for (const invalid of [
      { ...explain, plan: chat.plan }, { ...explain, symbol: 'NQ' }, { ...explain, created: 40 }, { ...explain, reference: t + 60 },
      { ...explain, time: t - 60 }, { ...explain, aboutDecision: 'other' },
    ]) expect(mentorContext(t + 120, 'MNQ', [], [plan, tagged], [invalid]).explanations.size).toBe(0);
  });

  it('preserves multiple answers beyond the twenty-row panel in chronological order', () => {
    const extra = Array.from({ length: 22 }, (_, i) => ({ ...skip, id: 'extra' + i, recordedAt: 41 + i }));
    const later = { ...explain, id: 'added', created: 110, text: 'A také 15m' };
    const after = mentorContext(t + 60, 'MNQ', [], [plan, tagged, ...extra], [later, explain]);
    expect(after.explanations.get(key)).toEqual([explain, later]);
    expect(after.firstComparisons.some((row) => row.decisionKey === key)).toBe(false);
    expect(localView(after, 'chat', query).reply).toContain(later.text);
  });

  it('links an entry to the actual order event and refuses a missing or changed click', () => {
    const before = mentorContext(t, 'MNQ', [], [plan, entry], [], [event]);
    const decisionKey = before.lastEntry?.decisionKey;
    expect(decisionKey).toBeTruthy();
    const item = { ...explain, aboutDecision: decisionKey };
    expect(mentorContext(t + 60, 'MNQ', [], [plan, entry], [item], [event]).lastExplanation?.text).toBe(item.text);
    for (const events of [[], [event, event], [{ ...event, recordedAt: 19 }]])
      expect(mentorContext(t + 60, 'MNQ', [], [plan, entry], [item], events).explanations.size).toBe(0);
  });
});

describe('Poslední příprava před 9.30 NY', () => {
  const prior: Turn = {
    ...chat, id: 'prior', created: 12, time: t - 60,
    plan: { watch: 'Selhání průrazu', bias: 'short', why: 'Rezistence', invalid: 'Nové high',
      rule: { minutes: 1, relation: 'below', price: '101' } },
  };
  const atOpen: Turn = {
    ...chat, id: 'open', created: 16, time: t,
    plan: { watch: 'Návrat k VWAP', bias: 'long', why: 'Reakce', invalid: 'Nové low' },
  };
  const candles = [100, 999].map((close, i) => ({
    time: t + i * 60, open: close, high: close + 1, low: close - 1, close,
  }));
  const ctx = mentorContext(t, 'MNQ', candles, [plan, entry, skip], [prior, atOpen], [event]);

  it('distinguishes the first plan, last pre-open plan and click-time revision', () => {
    expect(localView(ctx, 'chat', 'Jaký byl původní plán?').reference).toBe(plan.marketTime);
    expect(localView(ctx, 'chat', 'Jaký byl plán před open?').reference).toBe(t - 60);
    expect(ctx.lastEntry?.planTime).toBe(t);
    expect(ctx.lastEntry?.preparation).toMatchObject({
      time: t - 60, changed: true, aligned: false, close: { status: 'met', close: 100 },
    });
    expect(ctx.lastEntry?.alignment).toEqual({ original: true, active: true });
    const answer = localView(ctx, 'chat', 'Porovnej přípravu s posledním vstupem');
    expect(answer.reply).toContain('Short → Long');
    expect(answer.reply).toContain('Selhání průrazu');
    expect(answer.reference).toBe(t);
    expect(answer.asksDecision).toBe(ctx.lastEntry?.decisionKey);
    expect(answer.reply).not.toContain('999');
    expect(localView(ctx, 'chat', 'Kolikrát jsem vynechal obchod proti přípravě?').reply)
      .not.toContain('Příkazy');
    expect(ctx.nyPrep?.entries).toContain('proti směru přípravy 1/1');
  });

  it('separates preparation edits from later decisions and appended reasons', () => {
    const prep = localView(ctx, 'chat', 'Porovnej první plán s přípravou před 09:30');
    expect(prep.reply).toContain('Long → Short');
    expect(prep.reply).not.toContain('Návrat k VWAP');
    const reason: Turn = {
      id: 'later', symbol: 'MNQ', created: 55, time: t + 60, text: 'Čekal jsem na retest',
      reply: 'OK', aboutDecision: ctx.lastSkip?.decisionKey, reference: t, source: 'pravidla',
    };
    const get = (at: number) => localView(mentorContext(at, 'MNQ', candles, [plan, skip],
      [prior, atOpen, reason]), 'chat', 'Srovnej vynechání s přípravou').reply;
    expect(get(t)).not.toContain(reason.text);
    expect(get(t + 60)).toContain(reason.text);
    expect(get(t + 60)).toContain(skip.text);
    expect(get(t + 60)).not.toContain('999');
  });

  it('uses New York local time in winter, summer and the US/EU DST gap', () => {
    for (const iso of ['2026-03-16T13:30Z', '2026-07-14T13:30Z', '2026-10-28T13:30Z', '2026-12-17T14:30Z']) {
      const open = Date.parse(iso) / 1000;
      const items = [{ ...prior, time: open - 60 }, { ...atOpen, time: open }];
      expect(mentorContext(open - 60, 'MNQ', [], [], items).nyPrep?.pending).toBe(true);
      expect(mentorContext(open, 'MNQ', [], [], items).nyPrep).toMatchObject({ pending: false, time: open - 60 });
      expect(mentorContext(open + 3600, 'MNQ', [], [], items).nyPrep?.time).toBe(open - 60);
    }
  });

  it('excludes future prices and later notes on rewind, preserving click evidence', () => {
    const earlier = mentorContext(t - 60, 'MNQ', candles, [plan, entry, skip], [prior, atOpen], [event]);
    const baseline = mentorContext(t - 60, 'MNQ', [], [plan], [prior]);
    expect(mentorPrompt(earlier, '?')).toEqual(mentorPrompt(baseline, '?'));
    expect(earlier.nyPrep?.entries).toBe('');
    const later = mentorContext(t + 60, 'MNQ', candles, [plan, entry, skip],
      [prior, atOpen, { ...atOpen, time: t + 60, created: 80, id: 'next' }], [event]);
    expect(later.lastEntry?.preparation).toEqual(ctx.lastEntry?.preparation);
    expect(mentorPrompt(ctx, '?')).not.toContain('999');
  });

  it('does not backdate an edit or treat a retrospective version as preparation', () => {
    const delayed = { ...plan, notedAtCursor: t };
    const after = mentorContext(t, 'MNQ', [], [delayed, skip], [{ ...prior, revisits: true }, atOpen]);
    expect(after.nyPrep?.time).toBeUndefined();
    expect(after.lastSkip?.preparation).toBeUndefined();
    expect(after.nyPrep?.skips).toContain('bez porovnání plánu');
    expect(localView(after, 'chat', 'Jaký byl plán před 9:30?').reply).toContain('nemám doložený plán');
    const beforeClick = mentorContext(t, 'MNQ', [], [plan, entry], [{ ...prior, created: 25 }], [event]);
    expect(beforeClick.lastEntry?.preparation?.time).toBe(plan.marketTime);
    expect(beforeClick.lastEntry?.preparation?.text).not.toContain('Selhání průrazu');
  });

  it('accepts NY journal preparation during London, without leaking London chat or earlier days', () => {
    const early = t - 7200;
    const notes = [{ ...plan, marketTime: early }];
    const items = [{ ...prior, time: early }, { ...prior, time: t - 86460 }];
    expect(mentorContext(early, 'MNQ', [], notes, items).nyPrep).toBeUndefined();
    const now = mentorContext(t, 'MNQ', [], notes, items);
    expect(now.nyPrep?.time).toBe(early);
    expect(now.nyPrep?.text).toContain('VWAP');
    expect(mentorPrompt(now, '?')).not.toContain('Selhání průrazu');
  });

  it('refuses tied snapshots, missing clicks and duplicate decisions', () => {
    const tied = mentorContext(t, 'MNQ', [], [skip], [prior, { ...prior, id: 'tie' }]);
    expect(tied.nyPrep?.text).toContain('nelze určit');
    expect(tied.lastSkip?.preparation).toBeUndefined();
    const noClick = mentorContext(t, 'MNQ', [], [entry, skip, skip], [prior]);
    expect(noClick.lastEntry?.preparation).toBeUndefined();
    expect(noClick.lastSkip?.preparation).toBeUndefined();
  });

  it('counts the entire first pass after the cutoff, keeping unknown direction separate', () => {
    const rows = Array.from({ length: 22 }, (_, i) => ({ ...skip, id: 's' + i }));
    const all = mentorContext(t, 'MNQ', [], [
      ...rows, { ...skip, marketTime: t - 60 }, { ...skip, replayed: true },
    ], [{ ...prior, plan: { ...prior.plan!, bias: 'neutral' } }]);
    expect(all.nyPrep?.skips).toContain('0/22');
    expect(all.nyPrep?.skips).toContain('neurčený směr 22×');
    expect(all.nyPrep?.skips).not.toContain('proti směru');
    expect(all.lastSkip?.preparation?.close?.status).toBe('unknown');
    expect(localView(all, 'recap', '').reply).toContain('0/22');
  });
});

describe('Změny potvrzení oproti poslední přípravě NY', () => {
  function version(time: number, created: number, price: string, minutes: 1 | 2 = 1): Turn {
    return { ...chat, id: 'v' + created, time, created, plan: {
      ...chat.plan!, bias: created === 12 ? 'short' : 'long',
      rule: { minutes, relation: 'above', price },
    } };
  }
  const prep = version(t - 60, 12, '99');
  const revision = version(t, 16, '101');
  const plans = [version(t - 120, 10, '101'), prep, revision];
  const bars = [102, 100, 999].map((close, i) => ({
    time: t + i * 60, open: close, close, high: close + 1, low: close - 1,
  }));
  const skipped = { ...skip, marketTime: t + 60, reasons: ['Proti biasu'] };
  const order = { ...entry, marketTime: t + 60 };
  const click = { ...event, marketTime: t + 60 };
  const ask = 'Kolikrát se po změně podmínky oproti přípravě potvrdil vynechaný obchod?';

  it('distinguishes a return to the first rule from the last pre-open rule', () => {
    const ctx = mentorContext(t + 60, 'MNQ', bars, [skipped, order], plans, [click]);
    expect(ctx.changesByRule.skip.known).toBe(0);
    expect(ctx.nyPrep?.rules.skip).toMatchObject({ known: 1, lost: 1 });
    expect(ctx.nyPrep?.rules.entry).toMatchObject({ known: 1, lost: 1 });
    const answer = localView(ctx, 'chat', ask);
    expect(answer.reply).toContain('Podle přípravy splněno 1/1, po změně 0/1');
    expect(answer.reply).not.toContain('Zadané příkazy');
    expect(localView(ctx, 'chat', 'Porovnej potvrzení vstupů s přípravou').reply).not.toContain('Vynechané');
    expect(localView(ctx, 'recap', '').reply).toContain('Jen podle přípravy 1×');
    expect(mentorPrompt(ctx, ask)).not.toContain('999');
  });

  it('asks which bias applied and links the concrete decision, without assuming motive', () => {
    const ctx = mentorContext(t + 60, 'MNQ', bars, [skipped], plans);
    const reply = localView(ctx, 'chat', 'Porovnej potvrzení posledního vynechaného obchodu s přípravou');
    expect(reply.reference).toBe(t + 60);
    expect(reply.reply).toContain('Potvrzení jen podle přípravy');
    expect(reply.reply).toContain('Řídil ses ještě přípravou?');
    expect(reply.reply).not.toContain('jiným časovým rámcem');
    expect(reply.reply).toContain('1m close nad 101');
    expect(reply.asksDecision).toBe(ctx.lastSkip?.decisionKey);
    const untagged = mentorContext(t + 60, 'MNQ', bars, [{ ...skipped, reasons: [], text: 'Proti biasu' }], plans);
    expect(untagged.lastSkip?.biasQuestion).toBeUndefined();
  });

  it('excludes a change on the decision candle and never backfills with a later close', () => {
    for (const cursor of [t, t + 120]) {
      const ctx = mentorContext(cursor, 'MNQ', bars, [skip], plans);
      expect(ctx.nyPrep?.rules.skip).toMatchObject({ known: 0, visible: 1 });
      expect(ctx.lastSkip?.preparation?.text).toContain('Mimo srovnání');
      expect(ctx.lastSkip?.preparation?.text).not.toContain('999');
    }
    const before = mentorContext(t, 'MNQ', bars, [skipped], plans);
    expect(before.nyPrep?.rules.skip.visible).toBe(0);
    expect(before.nyPrep?.ruleSummary).toBe('');
  });

  it('does not use a later revision, duplicate decision, replay or missing minute', () => {
    const late = mentorContext(t + 60, 'MNQ', bars, [order], [prep, { ...revision, created: 21 }], [click]);
    expect(late.nyPrep?.ruleSummary).toBe('');
    expect(late.lastEntry?.preparation?.text).not.toContain('101');
    const invalid = mentorContext(t + 60, 'MNQ', bars, [order, order, { ...skipped, replayed: true }], plans, [click]);
    expect(invalid.nyPrep?.ruleSummary).toBe('');
    for (const data of [[bars[0], bars[2]], [bars[0], bars[1], bars[1], bars[2]]]) {
      const ctx = mentorContext(t + 60, 'MNQ', data, [skipped], plans);
      expect(ctx.nyPrep?.rules.skip).toMatchObject({ known: 0, unknown: 1 });
      expect(localView(ctx, 'chat', ask).reply).toContain('Neúplné údaje');
    }
  });

  it('compares mixed frames, excludes formatting-only edits and separates absent rules', () => {
    const review = (a: Turn, b: Turn) => mentorContext(t + 60, 'MNQ', bars, [skipped], [a, b]);
    const ctx = review(version(t - 60, 12, '101', 2), version(t, 16, '99'));
    expect(ctx.nyPrep?.rules.skip.gained).toBe(1);
    expect(ctx.lastSkip?.preparation?.close?.time).toBe(t);
    expect(ctx.lastSkip?.preparation?.confirmation?.current?.time).toBe(t + 60);
    expect(review(prep, version(t, 16, '99,00')).nyPrep?.ruleSummary).toBe('');
    expect(review(prep, { ...revision, plan: chat.plan }).nyPrep?.rules.skip.removed).toBe(1);
    const added = review({ ...prep, plan: chat.plan }, revision);
    expect(added.nyPrep?.rules.skip.added).toBe(1);
    expect(added.lastSkip?.preparation?.close).toBeUndefined();
  });
});

describe('Změny plánu před kliknutím', () => {
  const first: Turn = { ...chat, id: 'a', time: t - 120, created: 9, plan: {
    ...chat.plan!, bias: 'long', rule: { minutes: 1, relation: 'above', price: '100.25' },
  } };
  const reverse: Turn = { ...chat, id: 'b', time: t - 60, created: 12, plan: {
    ...first.plan!, bias: 'short', why: 'Odmítnutí', rule: { minutes: 5, relation: 'below', price: '99,5' },
  } };
  const restored: Turn = { ...first, id: 'z', time: t, created: 18 };
  const question = 'Jak se měnil plán před posledním vstupem?';
  const context = (turns: Turn[], cursor = t) =>
    mentorContext(cursor, 'MNQ', [], [entry, skip], turns, [event]);

  it('distinguishes a full return from a return in direction alone', () => {
    const ctx = context([restored, first, reverse]);
    const trail = planTrail(ctx.versions, ctx.lastEntry!)!;
    expect(trail.steps.map(step => [step.time, step.price, step.frame])).toEqual([
      [t - 120, 100.25, '1m'], [t - 60, 99.5, '5m'], [t, 100.25, '1m'],
    ]);
    const result = localView(ctx, 'chat', 'Vrátil jsem se před vstupem k původnímu plánu?');
    expect(result.reference).toBe(t);
    expect(result.asksDecision).toBe(ctx.lastEntry!.decisionKey);
    expect(result.reply).toContain('Long → Short → Long');
    expect(result.reply).toContain('celý plán vrátil');
    expect(result.reply).toContain('Odmítnutí');
    const changed = context([first, reverse, { ...restored, plan: { ...first.plan!, rule: undefined } }]);
    const answer = localView(changed, 'chat', question);
    expect(answer.reply).toContain('ale plán se lišil');
    expect(answer.reply).toContain('5m close pod 99,5 → bez podmínky');
    expect(answer.reply).not.toContain('celý plán');
  });

  it('freezes the answer and model evidence at the click even on the same candle', () => {
    const baseline = context([first, reverse, restored]);
    const after: Turn = { ...reverse, id: 'next', time: t, created: 22,
      plan: { ...reverse.plan!, watch: 'Až po vstupu' } };
    const later = context([first, reverse, restored, after,
      { ...after, id: 'b', created: 25, time: t + 60 },
      { ...after, id: 'review', created: 17, revisits: true }], t + 60);
    expect(localView(later, 'chat', question)).toEqual(localView(baseline, 'chat', question));
    expect(mentorPrompt(later, question)).toBe(mentorPrompt(baseline, question));
    expect(JSON.parse(mentorPrompt(later, question)).decisionHistory).toContain('Long → Short → Long');
    const skipped = localView(later, 'chat', 'Jak se menil plan pred poslednim vynechanym obchodem?');
    expect(skipped.reply).toContain('Až po vstupu');
    expect(skipped.asksDecision).toBe(later.lastSkip!.decisionKey);
    const rewind = context([first, reverse, restored, after], t - 60);
    expect(localView(rewind, 'chat', question).reference).toBeUndefined();
    expect(mentorPrompt(rewind, question)).not.toContain('Až po vstupu');
  });

  it('keeps within-candle order, merges equivalent thresholds and skips unchanged saves', () => {
    const copy = { ...first, id: 'copy', time: t, created: 10, plan: {
      ...first.plan!, rule: { ...first.plan!.rule!, price: '100,25' },
    } };
    const ctx = context([restored, copy, { ...reverse, time: t }, first]);
    expect(planTrail(ctx.versions, ctx.lastEntry!)!.steps.map(s => s.time)).toEqual([t - 120, t, t]);
    expect(localView(context([first, copy]), 'chat', question).reply).toContain('nezměnil');
  });

  it('does not score contradictory saves, but accepts matching IDs from different sources', () => {
    for (const extra of [{ ...reverse, id: 'a' }, { ...reverse, created: 8 },
      { ...reverse, created: 20 }, { ...reverse, time: t, created: 18 }]) {
      const ctx = context([first, extra, restored]);
      expect(ctx.directions.entries.known).toBe(0);
      expect(planTrail(ctx.versions, ctx.lastEntry!)).toBeUndefined();
      expect(localView(ctx, 'chat', question).reply).not.toContain('Odmítnutí');
    }
    const mixed = mentorContext(t, 'MNQ', [], [plan, entry],
      [{ ...reverse, id: plan.id }], [event]);
    expect(mixed.lastEntry?.alignment).toEqual({ original: true, active: false });
    expect(planTrail(mixed.versions, mixed.lastEntry!)!.steps.map(s => s.source)).toEqual(['deník', 'chat']);
  });

  it('retains the complete path in the panel but bounds long chat histories', () => {
    const changes = Array.from({ length: 10 }, (_, i) => ({
      ...(i % 2 ? first : reverse), id: 'edit' + i, time: t, created: 10 + i,
    }));
    const ctx = context([first, ...changes]);
    expect(planTrail(ctx.versions, ctx.lastEntry!)!.steps).toHaveLength(11);
    const answer = localView(ctx, 'chat', question).reply;
    expect(answer).toContain('Změna 10');
    expect(answer).toContain('Další změny');
    expect(answer).not.toContain('Změna 8');
  });
});

it('separates changes to the setup from reversals and never infers a missing direction', () => {
  const count = (bias: 'neutral' | 'short') => localView(mentorContext(t, 'MNQ', [], [plan, entry],
    [{ ...chat, id: 'scenario', created: 12, plan: { ...chat.plan!, bias: 'long' } },
      { ...chat, id: 'direction', created: 14, plan: { ...chat.plan!, bias } }], [event]),
    'chat', 'Kolikrát jsem před vstupem otočil směr?').reply;
  expect(count('short')).toContain('Obraty mezi long a short · 1');
  expect(count('short')).toContain('Změny plánu před rozhodnutím · 2');
  expect(count('neutral')).toContain('Počet obratů nelze ověřit');
});

describe('Cena při zadání příkazu', () => {
  // Pevná ID: náhodné UUID občas samo obsahuje „8888“ nebo „9999“ a kontrola cen níž pak spadla bez chyby v kódu.
  let ids = 0;
  beforeEach(() => { ids = 0; vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}` as ReturnType<typeof crypto.randomUUID>); });
  afterEach(() => { vi.restoreAllMocks(); });

  const question = 'Jakou cenu jsem zadal u posledního příkazu?';
  const submitted: BacktestOrderEvent = { ...event, side: 'buy', price: 101.25 };
  const saved = { ...entry, price: 9999 };
  const context = (events: BacktestOrderEvent[], notes = [saved], history: Turn[] = []) =>
    mentorContext(t + 60, 'MNQ', [], [plan, ...notes], history, events);

  it.each(['market', 'limit', 'stop'] as const)('uses the immutable %s event from Replay', type => {
    const order = createBacktestOrder({ runId: 'r', side: 'buy', instrument: 'MNQ', now: t, quantity: 1,
      type, limitPrice: 98.25, stopPrice: 102.5 });
    const journal = enqueueBacktestOrder(createBacktestRuntime(50000), order, 20).orderEvents!;
    const changed: BacktestOrderEvent = { ...journal[0], id: 'm', kind: 'entry-moved', price: 8888, recordedAt: 27 };
    const filled: BacktestOrderEvent = { ...changed, id: 'f', price: 9999, kind: 'filled', recordedAt: undefined };
    const n = { ...saved, orderId: order.id };
    const c = context([...journal, changed, filled], [n]);
    const expected = type === 'market' ? undefined : type === 'limit' ? 98.25 : 102.5;
    expect(c.lastEntry?.submittedPrice).toBe(expected);
    const answer = localView(c, 'chat', question);
    expect(answer.reply).toContain(expected == null ? 'nemám spolehlivě' : String(expected));
    expect(JSON.parse(mentorPrompt(c, question))).toEqual({
      symbol: 'MNQ', question, decisionTime: t, submittedOrder: answer.reply,
    });
    for (const q of [question, 'Shrnutí', 'Porovnej můj plán a vstup', 'Co jsem kreslil před vstupem?']) {
      expect(mentorPrompt(c, q)).not.toMatch(/9999|8888/);
      expect(mentorPrompt(c, q)).toBe(mentorPrompt(context(journal, [{ ...n, price: 7777 }]), q));
      expect(localView(c, 'chat', q).reply).not.toMatch(/9999|8888/);
    }
  });

  it('refuses incomplete, mismatched and ambiguous evidence', () => {
    const invalid: Partial<BacktestOrderEvent>[] = [
      { recordedAt: undefined }, { recordedAt: 51 }, { side: undefined }, { side: 'sell' },
      { instrument: 'NQ' }, { orderId: 'other' }, { marketTime: t + 60 }, { kind: 'filled' },
      { id: '' }, { price: NaN }, { price: -1 }, { price: 100.1 }, { price: Infinity },
    ];
    for (const events of [[], [submitted, submitted], ...invalid.map(change => [{ ...submitted, ...change }])]) {
      const c = context(events);
      expect(c.lastEntry?.submittedPrice).toBeUndefined();
      expect(localView(c, 'chat', question).reply).toContain('nemám spolehlivě');
      expect(mentorPrompt(c, '?')).not.toMatch(/101\.25|9999/);
    }
    expect(context([submitted], [saved, saved]).lastEntry?.submittedPrice).toBeUndefined();
  });

  it('binds exact legacy explanations and invitations privately without rewriting history', () => {
    const old = JSON.stringify(['MNQ', 'entry:o', 'e', t, 50, 20, ['buy', 9999]]);
    const why: Turn = { ...chat, plan: undefined, id: 'why', time: t, created: 70, aboutDecision: old,
      reference: t, text: 'Návrat k průrazu' };
    const ask: Turn = { ...chat, plan: undefined, id: 'ask', time: t, created: 65, asksDecision: old };
    const c = context([submitted], [saved], [ask, why]);
    expect(c.lastExplanation?.text).toBe(why.text);
    expect(c.turns[0].asksDecision).toBe(c.lastEntry?.decisionKey);
    expect(c.lastEntry?.decisionKey).not.toContain('9999');
    expect(mentorPrompt(c, '?')).not.toContain('9999');
    expect(why.aboutDecision).toBe(old);
    expect(context([submitted], [{ ...saved, price: 9998 }], [why]).lastExplanation).toBeUndefined();
    const updated = { ...why, aboutDecision: c.lastEntry!.decisionKey };
    expect(context([{ ...submitted, id: 'different' }], [saved], [updated]).lastExplanation).toBeUndefined();
  });

  it('separates clicks within a minute, rejects ties, and respects rewind and second passes', () => {
    const other = { ...saved, id: 'b', orderId: 'b', recordedAt: 60 };
    const next = { ...submitted, orderId: 'b', id: 'b', price: 102.5, recordedAt: 30 };
    const c = context([next, submitted], [other, saved]);
    expect(localView(c, 'chat', 'Za kolik jsem zadal první vstup?').reply).toContain('101.25');
    expect(localView(c, 'chat', question).reply).toContain('102.5');
    const tie = context([{ ...next, recordedAt: 20 }, submitted], [other, saved]);
    expect(localView(tie, 'chat', question).reply).toContain('Pořadí příkazů');
    expect(mentorPrompt(tie, question)).not.toMatch(/101\.25|102\.5/);
    const rewind = mentorContext(t, 'MNQ', [], [{ ...saved, notedAtCursor: t + 60 }], [], [submitted]);
    const repeated = mentorContext(t, 'MNQ', [], [{ ...saved, replayed: true }], [], [submitted]);
    for (const early of [rewind, repeated]) {
      expect(mentorPrompt(early, '?')).not.toMatch(/9999|101\.25/);
      expect(localView(early, 'chat', question).reference).toBeUndefined();
    }
  });
});
