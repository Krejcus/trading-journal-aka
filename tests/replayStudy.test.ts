import { describe, expect, it } from 'vitest';
import {
  backtestNoteSessionAt,
  type BacktestPlanNote,
  type BacktestEntryNote,
} from '../services/backtestSessionNotes';
import type { MentorBar } from '../services/replayMentor';
import {
  studySetup,
  observedInk,
  recentObservation,
  studyIdea,
  parseStudyIdea,
  studyRequest,
  patternFor,
  studyInk,
  visibleStudies,
  similarReasons,
  recalledReason,
  studyExamples,
  type StudyInput,
  type StudyNote,
  type StudySetup,
} from '../services/replayStudy';

const start = Date.parse('2026-12-17T14:30:00Z') / 1000;
const time = (i: number) => start + i * 60;
const minute = (i: number, price = 100): MentorBar => ({
  time: time(i),
  open: price,
  high: price + 2,
  low: price - 2,
  close: price,
});
const minutes = (n: number) => Array.from({ length: n }, (_, i) => minute(i));
const bars = minutes(6);
bars[2].high = 105;
bars[5] = { ...bars[5], high: 108, close: 106 };
const current = time(5);
const base: StudyInput = {
  cursor: current,
  side: 'buy',
  created: 500,
  symbol: 'MNQ',
  frame: '1m',
  notes: [],
  bars,
};
const investigate = (input: Partial<StudyInput> = {}) => studySetup({ ...base, ...input })!;
const scene = investigate();
const plan: BacktestPlanNote = {
  id: 'hidden-plan',
  kind: 'plan',
  marketTime: start,
  recordedAt: 100,
  dayType: 'unknown',
  ...backtestNoteSessionAt(start),
  bias: 'long',
  expectation: 'Čekám na close',
  invalidation: 'Pod low',
};
const saved = (extra: Partial<StudyNote> = {}): StudyNote => ({
  ...studyInk(scene, ['break'], 'Moje pravidlo'),
  id: 'private-mentor-id',
  anchor: { ...scene.anchor, time: start },
  recorded: 400,
  visibleFrom: start,
  pattern: patternFor(scene),
  reusable: true,
  ...extra,
});
const cue = (s: StudySetup) => s.marks.find((m) => m.key === 'fvg');

describe('Replay evidence as it was known at the decision', () => {
  it('only confirms strict n=2 after two closed right candles and never invents a reason for a pivot', () => {
    expect(investigate({ cursor: time(3) }).marks).toEqual([]);
    const plain = investigate({ cursor: time(4) });
    expect(plain.marks).toMatchObject([{ key: 'pivot', from: { time: time(2), price: 105 } }]);
    expect(studyIdea(plain, [])).toMatchObject({ highlight: ['pivot'] });
    expect(studyIdea(plain, []).reason).toBeUndefined();
    expect(patternFor(plain)).toBeUndefined();
    const equal = bars.map((b, i) => (i === 1 ? { ...b, high: 105 } : b));
    expect(investigate({ bars: equal }).marks).toEqual([]);
  });
  it('keeps a breakout separate from a sweep, including mirrored sides', () => {
    expect(scene.marks).toMatchObject([{ key: 'break', to: { time: current, price: 105 } }]);
    expect(studyIdea(scene, []).reason).toContain('nad fraktálním high');
    expect(investigate({ side: 'sell' }).marks).toEqual([]);
    const back = bars.map((b, i) => (i === 5 ? { ...b, close: 104 } : b));
    expect(investigate({ bars: back, side: 'sell' }).marks[0].key).toBe('sweep');
    expect(investigate({ bars: back }).marks).toEqual([]);
    const mirror = (bs: MentorBar[]) =>
      bs.map((b) => ({
        ...b,
        open: 200 - b.open,
        high: 200 - b.low,
        low: 200 - b.high,
        close: 200 - b.close,
      }));
    expect(investigate({ bars: mirror(bars), side: 'sell' }).marks[0].key).toBe('break');
    expect(investigate({ bars: mirror(back) }).marks[0].key).toBe('sweep');
    const again = [...back, minute(6, 106)];
    expect(investigate({ bars: again, cursor: time(6) }).marks.some((m) => m.key === 'break')).toBe(false);
  });
  it('starts fresh after gaps and refuses a future, wrong-market, missing or malformed decision candle', () => {
    expect(investigate({ bars: bars.filter((b) => b.time !== time(3)) }).marks).toEqual([]);
    expect(investigate({ bars: bars.slice(0, -1) })).toBeUndefined();
    expect(investigate({ bars: [...bars.slice(0, -1), { ...bars[5], low: 110 }] })).toBeUndefined();
    expect(investigate({ point: { ...scene.anchor, symbol: 'NQ' } })).toBeUndefined();
    expect(investigate({ decision: time(6) })).toBeUndefined();
    expect(investigate({ decision: time(-100) })).toBeUndefined();
    expect(investigate({ cursor: Number.MAX_SAFE_INTEGER })).toBeUndefined();
    expect(investigate({ price: Infinity })).toBeUndefined();
  });
  it('rejects future notes, later revisions, different sessions and retrospective entries', () => {
    const setup = investigate({
      notes: [
        plan,
        { ...plan, recordedAt: 501, expectation: 'later' },
        { ...plan, marketTime: time(6), expectation: 'future' },
        { ...plan, session: 'london', expectation: 'other' },
        { ...plan, recordedAt: 410, late: true, expectation: 'late' },
      ],
    });
    expect(setup.plan?.watch).toBe(plan.expectation);
    expect(patternFor(setup)).not.toBe(patternFor(scene));
  });
  it('does not use a future fill price, later drawings, or later candles to justify placing a limit', () => {
    const point = { time: time(4), price: 97 };
    const later = investigate({
      cursor: time(7),
      decision: current,
      orderId: 'secret-order',
      orderType: 'limit',
      price: 99,
      bars: [...bars, minute(6, 97), minute(7, 30258)],
      shapes: [{ tool: 'HorizontalLine', points: [point] }],
    });
    expect(later.anchor).toMatchObject({ time: current, price: 99 });
    expect(later.candles).toEqual(bars);
    expect(later.shapes).toEqual([]);
    expect(studyInk(later, []).caption).toBe('Zadání limitu');
    const payload = studyRequest(later, []);
    expect(payload.context).not.toMatch(/secret-order|30258|HorizontalLine/);
    expect(JSON.parse(payload.context)).toMatchObject({
      source: 'replay_order',
      orderType: 'limit',
      price: 99,
      cursor: current,
    });
  });
  it('projects a 1m trendline across contiguous bars, with a matching direction and already placed points', () => {
    const line = {
      tool: 'TrendLine',
      points: [
        { time: time(2), price: 104 },
        { time: time(4), price: 102 },
      ],
    };
    const future = {
      tool: 'Rectangle',
      points: [
        { time: start, price: 95 },
        { time: time(6), price: 109 },
      ],
    };
    const box = {
      tool: 'Rectangle',
      points: [
        { time: start, price: 98 },
        { time: time(3), price: 107 },
      ],
    };
    const setup = investigate({ shapes: [line, future, box] });
    expect(setup.marks.map((m) => m.key)).toEqual(['trend', 'break', 'box']);
    expect(setup.marks[0].to).toEqual({ time: current, price: 101 });
    expect(setup.shapes).toEqual([line, box]);
    expect(studyIdea(setup, []).highlight).toEqual(['trend', 'break']);
    expect(investigate({ shapes: [line], frame: '5m' }).marks[0].key).toBe('break');
    expect(investigate({ shapes: [line], side: 'sell' }).marks).toEqual([]);
    const historical = investigate({ point: { ...scene.anchor, time: time(3) }, shapes: [line, box] });
    expect(historical.shapes).toEqual([]);
    expect(historical.candles.at(-1)?.time).toBe(time(3));
  });
  it('distinguishes an open 5m move from a completed close and rejects missing minutes or a future endpoint', () => {
    const line = {
      tool: 'TrendLine',
      points: [
        { time:time(0), price:98 },
        { time:time(5), price:99 },
      ],
    };
    const series = minutes(15);
    for(let i=10;i<15;i++) series[i]=minute(i,96);
    const at = (i:number, extra:Partial<StudyInput>={})=>investigate({
      bars:series, cursor:time(i), side:'sell', frame:'5m', shapes:[line], ...extra,
    });
    const forming=at(11);
    expect(forming.marks[0]).toMatchObject({
      key:'formingTrend',
      label:'Trendovka · 5m běží',
      to:{time:time(10),price:100},
      finding:expect.stringContaining('ještě není uzavřená'),
    });
    expect(patternFor(forming)).toBe('sell|5m|-|formingTrend');
    expect(at(14).marks[0]).toMatchObject({key:'trend',finding:expect.stringContaining('5m svíčka zavřela pod')});
    expect(patternFor(at(14))).toBe('sell|5m|-|trend');
    const changed = [...series.slice(0,12),minute(12,101),minute(13,102),minute(14,101)];
    expect(at(11,{bars:changed})).toEqual(forming);
    const has=(s:StudySetup)=>s.marks.some(m=>m.key==='trend'||m.key==='formingTrend');
    expect(has(at(14,{bars:changed}))).toBe(false);
    expect(has(at(11,{side:'buy'}))).toBe(false);
    expect(has(at(11,{frame:'15m'}))).toBe(false);
    expect(has(at(11,{bars:series.filter((_,i)=>i!==9)}))).toBe(false);
    expect(has(at(11,{shapes:[{...line,points:[line.points[0],{time:time(15),price:101}]}]}))).toBe(false);
    expect(has(at(11,{shapes:[{...line,points:[line.points[0],{time:time(7),price:99}]}]}))).toBe(false);
    expect(has(at(11,{shapes:[{...line,tool:'Ray',points:[...line.points].reverse()}]}))).toBe(false);
    expect(at(11,{shapes:[{...line,points:[line.points[0],{time:time(10),price:100}]}]}).marks[0].finding).toContain('zakreslenou');
  });
  it('requires 15 aligned minutes and a real touch of an unfilled 5m FVG', () => {
    const gap = minutes(15).map((_, i) => minute(i, i < 5 ? 100 : i < 10 ? 104 : 110));
    expect(cue(investigate({ bars: gap, cursor: time(13), price: 105 }))).toBeUndefined();
    expect(cue(investigate({ bars: gap, cursor: time(14) }))).toBeUndefined();
    expect(cue(investigate({ bars: gap, cursor: time(14), price: 105 }))).toMatchObject({
      shape: 'area',
      from: { price: 102 },
      to: { price: 108 },
    });
    const retest = [...gap, minute(15, 109)];
    const s = investigate({ bars: retest, cursor: time(15) });
    expect(cue(s)?.finding).toContain('dotkla');
    expect(cue(investigate({ bars: retest.slice(1), cursor: time(15) }))).toBeUndefined();
    expect(
      cue(investigate({ bars: retest.filter((b) => b.time !== time(7)), cursor: time(15) })),
    ).toBeUndefined();
    expect(cue(investigate({ bars: retest, cursor: time(15), side: 'sell' }))).toBeUndefined();
    expect(
      cue(investigate({ bars: [...retest, minute(16, 104), minute(17, 107)], cursor: time(17) })),
    ).toBeUndefined();
  });
});

describe('Confirmed examples and memory boundaries', () => {
  it('lets a recent observation be reviewed for five minutes without crossing scope, time or market boundaries', () => {
    expect(recentObservation(scene, current + 300, 'MNQ')).toBe(true);
    expect(recentObservation(scene, current + 301, 'MNQ')).toBe(false);
    expect(recentObservation(scene, current - 60, 'MNQ')).toBe(false);
    expect(recentObservation(scene, current, 'NQ')).toBe(false);
    expect(recentObservation({ ...scene, orderId: 'order' }, current, 'MNQ')).toBe(false);
  });
  it('only shows a temporary observation for an actual interaction, never for a plain level', () => {
    expect(observedInk(scene)).toMatchObject({
      confirmed: false,
      caption: 'Pozorování',
      observation: true,
      marks: [{ key: 'break' }],
    });
    expect(observedInk(investigate({ cursor: time(4) }))).toBeUndefined();
    expect(observedInk(investigate({ side: 'sell' }))).toBeUndefined();
  });
  it('only recalls explicitly reusable earlier examples, matching symbol, direction, frame, plan and scope', () => {
    const earlier = saved();
    const others: StudyNote[] = [
      saved({ confirmed: false }),
      saved({ reusable: false }),
      saved({ side: 'sell' }),
      saved({ recorded: 501 }),
      saved({ anchor: { ...earlier.anchor, symbol: 'NQ' } }),
      saved({ anchor: { ...earlier.anchor, time: time(-100) }, visibleFrom: time(-100) }),
      saved({ visibleFrom: current }),
      saved({ visibleFrom: time(6) }),
    ];
    expect(similarReasons(scene, [...others, earlier])).toEqual([earlier]);
    expect(similarReasons(investigate({ frame: '5m' }), [earlier])).toEqual([]);
    expect(similarReasons(investigate({ notes: [plan] }), [earlier])).toEqual([]);
    expect(studyIdea(scene, [earlier]).reason).toBe(earlier.caption);
    const conflict = studyIdea(scene, [earlier, saved({ caption: 'Jiný důvod' })]);
    expect(conflict.reason).toBeUndefined();
    expect(conflict.question).toContain('různé');
  });
  it('hides future notes when rewinding and requires a matching live journal entry for an order', () => {
    const earlier = saved({ orderId: 'local' });
    const manual = saved({ id: 'manual', visibleFrom: current });
    const journal: BacktestEntryNote = {
      id: 'n',
      text: earlier.caption,
      kind: 'entry',
      marketTime: start,
      recordedAt: 301,
      side: 'buy',
      orderId: 'local',
    };
    const rows = [manual, earlier, saved({ confirmed: false })];
    expect(visibleStudies(rows, 'MNQ', current, [journal])).toEqual([earlier, manual]);
    expect(visibleStudies(rows, 'MNQ', current - 60, [journal])).toEqual([earlier]);
    expect(visibleStudies(rows, 'MNQ', current - 60, [])).toEqual([]);
    expect(visibleStudies(rows, 'MNQ', current - 60, [{ ...journal, late: true }])).toEqual([]);
    expect(visibleStudies(rows, 'MNQ', current - 60, [{ ...journal, text: 'revised' }])).toEqual([]);
    expect(visibleStudies(rows, 'MNQ', current + 86400, [journal])).toEqual([]);
    expect(visibleStudies(rows, 'NQ', current, [journal])).toEqual([]);
  });
  it('reports the exact note on request and asks about an unmarked candle instead of guessing', () => {
    const note = saved({ reusable: false });
    const clock = () => '15:30';
    const ask = (q: string, at: number) => recalledReason(q, [note], at, 'MNQ', clock);
    expect(ask('Proč jsem vstoupil?', start)?.reply).toContain('Moje pravidlo');
    expect(ask('Proč jsem tady vstoupil?', current)?.reply).toContain('Co rozhodlo?');
    expect(ask('Jaký je důvod posledního vstupu?', current)?.reference).toBe(start);
    expect(ask('proč short?', start)?.reply).not.toContain('Moje pravidlo');
    expect(ask('Jaký je plán?', current)).toBeUndefined();
    expect(recalledReason('Proč vstupuju?', [note], current, 'MNQ', clock, note.anchor)?.reply).toContain(
      'Cvičný bod',
    );
    expect(
      recalledReason('Proč vstupuju?', [note], current, 'MNQ', clock, { ...note.anchor, time: current + 60 }),
    ).toBeUndefined();
  });
  it('projects up to five earlier examples with user consent and no private identifiers', () => {
    const ok = Array.from({ length: 7 }, (_, i) =>
      saved({ caption: 'Příklad ' + i, orderId: 'secret-order' }),
    );
    const notes = [
      ...ok,
      saved({ reusable: false, caption: 'do not send' }),
      saved({ recorded: 800, caption: 'later' }),
      saved({ visibleFrom: current, caption: 'same time' }),
      saved({ anchor: { ...scene.anchor, symbol: 'NQ' }, caption: 'another market' }),
    ];
    const payload = studyRequest(scene, notes);
    expect(payload.image).toBeUndefined();
    expect(payload.context).not.toMatch(
      /secret-order|private-mentor-id|do not send|same time|another market|later/,
    );
    const request = JSON.parse(payload.context);
    expect(request.confirmed).toHaveLength(5);
    expect(request.confirmed[0]).toMatchObject({
      reason: 'Příklad 2',
      matched: true,
      source: 'replay_order',
    });
    expect(request.minutes.at(-1)).toEqual(bars.at(-1));
    expect(studyExamples(notes, 'MNQ', start, 500)).toEqual([]);
  });
  it('projects only the last 45 minutes through the decision', () => {
    const long = minutes(200);
    const result = investigate({ bars: long, cursor: time(150) });
    expect(result.candles).toEqual(long.slice(106, 151));
  });
});
describe('Astra cannot execute actions or supply chart geometry', () => {
  const question = 'Sedí to?';
  const value = { reason: 'Průraz', question, highlight: ['break'] };
  const parse = (data: unknown) => parseStudyIdea(JSON.stringify(data), scene);
  it('accepts a bounded suggestion or a question, and only draws supplied evidence', () => {
    expect(parse(value)).toEqual(value);
    expect(parseStudyIdea('```json\n' + JSON.stringify(value) + '\n```', scene)).toEqual(value);
    expect(parse({ reason: null, question, highlight: [] })).toEqual({
      reason: undefined,
      question,
      highlight: [],
    });
    const ink = studyInk(scene, ['break']);
    expect(ink.confirmed).toBe(false);
    expect(ink.marks).toEqual(scene.marks);
    expect(studyInk(scene, [], 'Můj důvod')).toMatchObject({ confirmed: true, marks: [] });
  });
  it.each([
    { price: 32 },
    { action: 'buy' },
    { highlight: ['other'] },
    { highlight: ['break', 'break'] },
    { highlight: [] },
    { reason: 'x'.repeat(161) },
    { reason: 'https://example.com' },
    { question: 'bez otázky' },
    { question: '<button>?' },
    { question: '?'.repeat(181) },
    { reason: { side: 'sell' } },
    { highlight: null },
  ])('rejects invalid suggestion %j', (patch) => {
    expect(parse({ ...value, ...patch })).toBeUndefined();
  });
  it('rejects a partial response and hypotheses without a usable signal', () => {
    expect(parseStudyIdea('not json', scene)).toBeUndefined();
    expect(
      parseStudyIdea(JSON.stringify({ ...value, highlight: ['pivot'] }), investigate({ cursor: time(4) })),
    ).toBeUndefined();
  });
});
