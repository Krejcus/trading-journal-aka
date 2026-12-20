import { describe, expect, it } from 'vitest';
import type { BacktestEntryNote, BacktestSkipNote } from '../services/backtestSessionNotes';
import type { BacktestOrderEvent } from '../services/backtestTypes';
import { localView, mentorContext, mentorPrompt, type Turn } from '../services/replayMentor';
import { candleEvidence } from '../services/replayCandleEvidence';

const t = Date.parse('2026-12-17T14:30Z') / 1000;
const bars = [100, 101, 102, 103, 999].map((close, i) =>
  ({ time: t + i * 60, open: close, high: close, low: close, close }));
const entry: BacktestEntryNote = { id: 'e', kind: 'entry', side: 'buy', orderId: 'o',
  marketTime: t + 60, recordedAt: 90, text: 'Dodatečný zápis' };
const event: BacktestOrderEvent = { id: 'c', kind: 'created', instrument: 'MNQ', orderId: 'o',
  marketTime: t + 60, recordedAt: 40, runId: 'r' };
const skip: BacktestSkipNote = { id: 's', kind: 'skip', marketTime: t + 60,
  recordedAt: 60, side: 'sell', reasons: [], price: 101, text: 'Nevzal' };
const zone: Turn = { id: 'z', symbol: 'MNQ', source: 'graf', time: t, created: 10,
  text: 'Posun', reply: '', sketch: { market: 'MNQ', frame: '1m', panel: 'x', drawingId: 'line',
    action: 'edit', change: 'moved', tool: 'Rectangle', before: [{ time: t, price: 97 }],
    after: [{ time: t, price: 98 }] } };
const note: Turn = { id: 'n', symbol: 'MNQ', source: 'pravidla', time: t + 60,
  created: 20, text: 'Retest', aboutSketch: 'z', reference: t, reply: 'Odpověď' };
const anchor = { price: 105, frame: '5m', time: t, symbol: 'MNQ' };
const mark: Turn = { id: 'm', symbol: 'MNQ', source: 'pravidla', time: t + 60, created: 30,
  anchor, reference: t, text: 'Čekám na close', reply: 'Nezahrnovat',
  evidence: candleEvidence(anchor, t + 60, { MNQ: bars }) };
const ctx = (rows: Turn[], at = t + 240, events = [event], data = bars) =>
  mentorContext(at, 'MNQ', data, [entry, skip], rows, events);
const query = 'Co jsem si označil před posledním vstupem?';

describe('Značky v okamžiku rozhodnutí', () => {
  it('uses the click without requiring a plan and isolates a later skip on the same candle', () => {
    const after = { ...note, id: 'later', created: 50, text: 'Po vstupu' };
    const c = ctx([after, note, zone, mark]);
    const a = localView(c, 'chat', query);
    expect(a.reference).toBe(entry.marketTime);
    expect(a.asksDecision).toBe(c.lastEntry?.decisionKey);
    expect(a.reply).toContain('Retest');
    expect(a.reply).toContain('97 → 98');
    expect(a.reply).toContain('Čekám na close');
    expect(a.reply).not.toMatch(/Po vstupu|Dodatečný|Nezahrnovat|Odpověď/);
    const skipped = localView(c, 'chat', 'Proč jsem posunul zónu před vynecháním?');
    expect(skipped.asksDecision).toBe(c.lastSkip?.decisionKey);
    expect(skipped.reply).toContain('Po vstupu');
    expect(skipped.reply).not.toContain('Čekám na close');
    expect(c.marksBefore(c.lastEntry!)?.map(m => m.target.price)).toEqual([98, 105]);
  });

  it('keeps the original candle prefix, never the final close or pointer price', () => {
    const ask = 'Co jsem si napsal ke svíčce před vstupem?';
    const short = ctx([mark], t + 60, [event], bars.slice(0, 2));
    const whole = ctx([zone, mark, note]);
    const prompt = mentorPrompt(whole, ask);
    expect(prompt).toBe(mentorPrompt(short, ask));
    expect(prompt).toContain('2 z 5 min');
    expect(prompt).toContain('průběžná cena 101');
    expect(prompt).not.toMatch(/999|105|Retest|Nezahrnovat/);
    expect(JSON.parse(prompt).marksBeforeDecision).toBe(localView(whole, 'chat', ask).reply);
    const closed = { ...anchor, frame: '1m' };
    const c = ctx([{ ...mark, anchor: closed, evidence: candleEvidence(closed, mark.time, { MNQ: bars }) }]);
    expect(localView(c, 'chat', ask).reply).toContain('close 100');
  });

  it('filters both clocks before resolving IDs, including on rewind', () => {
    const rows = [zone, note, mark];
    const before = mentorPrompt(ctx(rows), query);
    for (const later of [{ ...zone, created: 41 }, { ...note, created: 40 },
      { ...mark, time: t + 120 }, { ...note, revisits: true }, { ...zone, symbol: 'NQ' },
      { ...note, id: 'new', time: t + 120, text: 'Future' }]) {
      expect(mentorPrompt(ctx([...rows, later]), query)).toBe(before);
    }
    expect(localView(ctx(rows,t),'chat',query).reference).toBeUndefined();
    expect(mentorPrompt(ctx(rows,t),query)).not.toContain('Retest');
  });

  it('rejects broken click identity, duplicate edits, wrong markets, undo and stale OHLC', () => {
    for (const events of [[], [event, event], [{ ...event, recordedAt: 100 }]]) {
      const result = localView(ctx([zone, note], t + 240, events), 'chat', query);
      expect(result.reply).not.toContain('Retest');
      expect(result.reference).toBeUndefined();
    }
    for (const rows of [[zone, note, { ...zone, created: 11 }], [mark, { ...mark, created: 25 }],
      [{ ...zone, sketch: { ...zone.sketch!, market: 'NQ' } }],
      [{ ...zone, sketch: { ...zone.sketch!, action: 'undo' as const } }],
      [{ ...mark, reference: t + 60 }], [{ ...mark, anchor: { ...anchor, symbol: 'NQ' } }],
      [{ ...mark, evidence: candleEvidence(anchor, t + 240, { MNQ: bars }) }]]) {
      const c = ctx(rows);
      expect(c.marksBefore(c.lastEntry!)).toEqual([]);
    }
    const revised = ctx([mark], t + 240, [event], [{ ...bars[0], low: 98 }, ...bars.slice(1)]);
    expect(revised.marksBefore(revised.lastEntry!)).toEqual([]);
  });

  it('does not expose projected points or substitute an old point for a projected move', () => {
    const projected = { time: t + 60, price: 888 };
    const partial = { ...zone, sketch: { ...zone.sketch!, after: [...zone.sketch!.after, projected] } };
    expect(mentorPrompt(ctx([partial]), query)).not.toContain('888');
    const only = ctx([{ ...zone, sketch: { ...zone.sketch!, after: [projected] } }]);
    expect(only.marksBefore(only.lastEntry!)).toEqual([]);
  });
});

it('resolves first and last outside the 20-row display and refuses same-clock ties', () => {
  const skips = Array.from({ length: 25 }, (_, i) => ({ ...skip, recordedAt: i + 15, id: 's' + i }));
  const c = mentorContext(t + 60, 'MNQ', bars, skips, [zone, note, mark]);
  const first = localView(c, 'chat', 'Co jsem kreslil před prvním vynecháním?');
  const last = localView(c, 'chat', 'Co jsem kreslil před posledním vynecháním?');
  expect(first.reply).toContain('Bez poznámky');
  expect(first.reply).not.toContain('Retest');
  expect(last.reply).toContain('Retest');
  expect(first.asksDecision).not.toBe(last.asksDecision);
  const tie = mentorContext(t + 60, 'MNQ', bars, [skip, { ...skip, id: 'other' }], [zone]);
  expect(localView(tie,'chat','Co jsem kreslil před vynecháním?').reply).toContain('Pořadí rozhodnutí');
});
