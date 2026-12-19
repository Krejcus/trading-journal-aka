import { describe, expect, it } from 'vitest';
import { localView, mentorContext, mentorPrompt, type Turn } from '../services/replayMentor';
import { candleEvidence } from '../services/replayCandleEvidence';
import type { BacktestSkipNote, BacktestEntryNote } from '../services/backtestSessionNotes';
import type { BacktestOrderEvent } from '../services/backtestTypes';

const t = Date.parse('2026-12-17T14:30Z') / 1000;
const bars = [100, 101, 102, 103, 9876].map((close, i) =>
  ({ time: t + i * 60, open: close, close, high: close, low: close }));
const a: BacktestSkipNote = { id: 'one', kind: 'skip', side: 'sell', price: 100,
  marketTime: t, recordedAt: 20, reasons: [], text: 'První' };
const b: BacktestSkipNote = { ...a, id: 'two', marketTime: t + 60, recordedAt: 50, side: 'buy', price: 101 };
const plan: Turn = { id: 'initial', symbol: 'MNQ', source: 'pravidla', time: t - 60,
  created: 5, text: '', reply: '', plan: { bias: 'short', watch: 'Rezistence', why: 'Test',
    invalid: '', rule: { minutes: 1, relation: 'below', price: '102' } } };
const change: Turn = { ...plan, id: 'rev', time: t, created: 25, plan: { ...plan.plan!,
  bias: 'long', watch: 'Průraz', rule: { minutes: 1, relation: 'above', price: '100' } } };
const edit: Turn = { id: 'zone', time: t, created: 10, symbol: 'MNQ', source: 'graf', text: '', reply: '',
  sketch: { tool: 'Rectangle', market: 'MNQ', frame: '1m', panel: 'x', action: 'edit', change: 'created',
    drawingId: 'z', before: [], after: [{ time: t, price: 97 }] } };
const note: Turn = { id: 'why', time: t, created: 30, symbol: 'MNQ', text: 'Retest',
  source: 'pravidla', aboutSketch: 'zone', reference: t, reply: 'Skrytá odpověď' };
const anchor = { price: 105, symbol: 'MNQ', frame: '5m', time: t };
const mark: Turn = { id: 'bar', time: t + 60, created: 40, symbol: 'MNQ', source: 'pravidla',
  anchor, reference: t, text: 'Čekám na close', reply: '', evidence: candleEvidence(anchor, t + 60, { MNQ: bars }) };
const turns = [note, mark, edit, change, plan];
const ask = 'Co se změnilo mezi posledními dvěma rozhodnutími?';
const ctx = (items = turns, skips = [b, a], at = t + 240) => mentorContext(at, 'MNQ', bars, skips, items);

describe('Srovnání rozhodnutí', () => {
  it('distinguishes a new comment on a shared drawing from a newly marked candle', () => {
    const pair = ctx().comparePair('all', false);
    expect(pair).toMatchObject({ shared: 1, fresh: 1, comments: 1, before: t, after: t + 60 });
    expect(pair.additions?.map(x => x.target.price)).toEqual([97, 105]);
    expect(pair.reply).toContain('Short → Long');
    expect(pair.reply).toContain('1m close pod 102 → 1m close nad 100');
    expect(pair.reply).toContain('Původně proti směru, při kliknutí ve směru');
    expect(pair.reply).toContain('2 z 5 min');
    expect(pair.reply).toContain('Retest');
    expect(localView(ctx(), 'chat', ask)).toEqual({ reply: pair.reply, reference: t + 60 });
    expect(JSON.parse(mentorPrompt(ctx(), ask)).decisionPair).toBe(pair.reply);
    expect(mentorPrompt(ctx(), ask)).not.toMatch(/9876|Skrytá odpověď/);
  });

  it('freezes both snapshots before resolving duplicate ids and comments', () => {
    const additions = [
      { ...note, created: 50, text: 'AT CLICK' }, { ...plan, created: 52, time: t + 60 },
      { ...mark, time: t + 120 }, { ...edit, revisits: true },
      { ...change, time: t + 120, created: 70 }, { ...edit, symbol: 'NQ' },
    ];
    const later = ctx([...turns, ...additions]);
    expect(mentorPrompt(later, ask)).toBe(mentorPrompt(ctx(turns, [a, b], t + 60), ask));
    const rewind = ctx(turns, [a, b], t);
    expect(localView(rewind, 'chat', ask).reference).toBeUndefined();
    expect(mentorPrompt(rewind, ask)).not.toContain('Čekám na close');
  });

  it('orders clicks in one minute, ignores boundary writes and detects a restored plan', () => {
    const rows = [plan, edit, change, { ...plan, id: 'restored', time: t, created: 44 },
      { ...note, id: 'tie', created: 20, text: 'BOUNDARY' }, note,
      { ...note, id: 'old', created: 12, text: 'BEFORE' }];
    const pair = ctx(rows, [a, { ...b, marketTime: t }]).comparePair('skip', false);
    expect(pair.reply).toContain('stejné minutě');
    expect(pair.reply).toContain('Počet změn plánu · 2');
    expect(pair.reply).toContain('zpět');
    expect(pair.reply).not.toMatch(/BOUNDARY|BEFORE/);
    expect(pair.comments).toBe(1);
  });

  it('never pairs a replay, a tied click, a conflicting clock or a duplicate decision', () => {
    for (const skips of [[a, { ...b, replayed: true }], [a, { ...b, recordedAt: 19 }],
      [a, { ...b, marketTime: t, recordedAt: 20 }], [a, b, { ...a }]]) {
      expect(ctx(turns, skips).comparePair('all', false).error).toBeTruthy();
      expect(localView(ctx(turns, skips), 'chat', ask).reference).toBeUndefined();
    }
  });

  it('selects endpoints across the entire session and does not fall back to another group', () => {
    const skips = Array.from({ length: 28 }, (_, i) =>
      ({ ...a, id: 'd' + i, price: 100 + i, recordedAt: 21 + i }));
    const c = ctx([], skips);
    expect(localView(c, 'chat', 'Porovnej první a poslední vynechání').reply).toContain('short · 100');
    expect(localView(c, 'chat', 'Porovnej poslední dvě vynechání').reply).toContain('short · 126');
    expect(localView(c, 'chat', 'Porovnej poslední dva vstupy').reference).toBeUndefined();
  });

  it('does not turn a later order fill or journal submission into a fact at the click', () => {
    const n: BacktestEntryNote = { kind: 'entry', side: 'sell', orderId: 'o', id: 'e', price: 9999,
      marketTime: t, recordedAt: 75, text: 'LATER' };
    const e: BacktestOrderEvent = { id: 'c', orderId: 'o', kind: 'created', runId: 'r',
      instrument: 'MNQ', marketTime: t, recordedAt: 20 };
    const c = mentorContext(t + 240, 'MNQ', bars, [b, n], turns, [e]);
    const prompt = mentorPrompt(c, ask);
    expect(prompt).not.toMatch(/9999|LATER/);
    expect(prompt).toContain('Zadaný short');
    expect(prompt).toContain('Retest');
    expect(mentorPrompt(c, 'Co jsem kreslil před vstupem?')).not.toContain('9999');
    expect(mentorPrompt(c, 'Jak se měnil plán před vstupem?')).not.toContain('9999');
  });
});
