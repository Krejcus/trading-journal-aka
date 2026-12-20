import { DrawingEngine, type Drawing } from '@getcandlekit/charts';
import { describe, it, expect } from 'vitest';
import { ChartWorkspaceHistory, type WorkspaceHistoryPanel } from '../services/chartWorkspaceHistory';
import { sketchChanges, type Sketch } from '../services/replaySketches';
import { localView, mergeMentorRows, mentorContext, mentorPrompt, type Turn } from '../services/replayMentor';

const line = (id: string): Drawing => ({
  id,
  tool: 'TrendLine',
  points: [
    { price: 100, time: 1 },
    { price: 102, time: 2 },
  ],
  style: { color: 'red', width: 1, dashed: false, fill: null },
});
const setup = () => {
  const history = new ChartWorkspaceHistory();
  const a = new DrawingEngine(),
    b = new DrawingEngine();
  const panel = (drawingEngine: DrawingEngine): WorkspaceHistoryPanel => ({ drawingEngine, chartApi: null });
  history.updatePanels(
    new Map([
      ['a', panel(a)],
      ['b', panel(b)],
    ]),
  );
  const events: Sketch[] = [];
  const unsubscribe = history.observeChanges((old, next, action) =>
    events.push(
      ...sketchChanges(old, next, 'b', (id) => ({ market: 'MNQ', frame: id === 'a' ? '1m' : '5m' }), action),
    ),
  );
  return { a, b, events, history, unsubscribe, flush: () => history.exportSnapshot() };
};
describe('Replay drawing checkpoints', () => {
  it('ignores automatic lines, style, selection and remounts', () => {
    const { a, events, history, flush } = setup();
    a.commit(line('auto-level'));
    flush();
    expect(events).toHaveLength(0);
    a.commit(line('manual'));
    const baseline = flush();
    a.setStyle('manual', { color: 'purple' });
    a.select(null);
    flush();
    history.importSnapshot({ ...baseline, a: { ...baseline.a, drawings: [line('restored')] } });
    flush();
    expect(events.map((e) => e.drawingId)).toEqual(['manual']);
  });
  it('coalesces drag points and mirrored panels, retains before/after, undo and redo', () => {
    const { a, b, events, history, flush, unsubscribe } = setup();
    for (const engine of [a, b]) engine.commit(line('t'));
    flush();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ panel: 'b', frame: '5m', change: 'created' });
    for (let price = 103; price <= 111; price++)
      for (const engine of [a, b])
        engine.setPoints('t', [
          { price: 100, time: 1 },
          { price, time: 2 },
        ]);
    flush();
    expect(events[1].before[1].price).toBe(102);
    expect(events[1].after[1].price).toBe(111);
    history.undo();
    history.redo();
    for (const engine of [a, b]) engine.remove('t');
    flush();
    expect(events.map((e) => [e.action, e.change])).toEqual([
      ['edit', 'created'],
      ['edit', 'moved'],
      ['undo', 'moved'],
      ['redo', 'moved'],
      ['edit', 'removed'],
    ]);
    unsubscribe();
    history.undo();
    expect(events).toHaveLength(5);
  });
  it('does not feed future changes or drawing labels into user conversation', () => {
    const { a, events, flush } = setup();
    a.commit(line('t'));
    flush();
    const note: Turn = {
      id: 'a',
      time: 100,
      created: 1,
      source: 'graf',
      symbol: 'MNQ',
      text: 'line',
      reply: '',
      sketch: events[0],
    };
    const ctx = mentorContext(
      100,
      'MNQ',
      [],
      [],
      [note, { ...note, time: 101, sketch: { ...events[0], drawingId: 'FUTURE' } }],
    );
    expect(ctx.sketches).toHaveLength(1);
    expect(ctx.turns).toHaveLength(0);
    expect(mentorPrompt(ctx, 'test')).not.toContain('FUTURE');
  });
});

it('points to a known time even when the end of the trendline is a projection', async () => {
  const { sketchAnchor } = await import('../services/replayPointer');
  const { a, events, flush } = setup();
  a.commit(line('test'));
  flush();
  expect(sketchAnchor(events[0], 0)).toBeUndefined();
  expect(sketchAnchor(events[0], 1)).toEqual({ time: 1, price: 100, frame: '1m', symbol: 'MNQ' });
  expect(sketchAnchor(events[0], 2)?.price).toBe(102);
  a.remove('test');
  flush();
  expect(sketchAnchor(events[1], 2)?.price).toBe(102);
});

it('prompts once per repeated drawing movement, excluding undo, mixed tools and rewound observations', async () => {
  const { movementQuestion } = await import('../services/replaySketches');
  const ask = movementQuestion();
  const { a, events, flush } = setup();
  a.commit(line('one'));
  flush();
  const move = { ...events[0], change: 'moved' as const };
  expect(ask(move, 100, 0, 'ny')).toBe(false);
  expect(ask(move, 100, 500, 'ny')).toBe(false);
  expect(ask({ ...move, action: 'undo' }, 100, 600, 'ny')).toBe(false);
  expect(ask({ ...move, drawingId: 'two' }, 100, 700, 'ny')).toBe(false);
  expect(ask(move, 99, 800, 'ny')).toBe(false);
  expect(ask(move, 100, 900, 'ny')).toBe(false);
  expect(ask(move, 100, 1000, 'ny')).toBe(true);
  expect(ask(move, 100, 1100, 'ny')).toBe(false);
  expect(ask(move, 100, 1200, 'ny')).toBe(false);
  expect(ask(move, 100, 1300, 'ny')).toBe(false);
  expect(ask(move, 100, 62000, 'ny')).toBe(false);
  expect(ask(move, 100, 83000, 'ny')).toBe(false);
  expect(ask(move, 100, 84000, 'ny')).toBe(false);
});

it('merges a drawing committed during hydration exactly once for either database ordering', async () => {
  const { mergeMentorRows } = await import('../services/replayMentor');
  const { a, events, flush } = setup();
  a.commit(line('first'));
  flush();
  const row: Turn = {
    id: 'one',
    created: 1000,
    time: 100,
    symbol: 'MNQ',
    text: 'trend',
    reply: '',
    source: 'graf',
    sketch: events[0],
  };
  const old = { ...row, id: 'older' };
  expect(mergeMentorRows([old], [row])).toEqual([old, row]);
  expect(mergeMentorRows([old, row], [row])).toEqual([old, row]);
});

it('does not merge separate instruments or expose projections as observed prices', () => {
  const { a, b, flush } = setup();
  const prev = flush();
  for (const engine of [a, b]) engine.commit(line('same'));
  const next = flush();
  const changes = sketchChanges(
    prev,
    next,
    'b',
    (id) => ({ market: id === 'b' ? 'MNQ' : 'NQ', frame: '1m' }),
    'edit',
  );
  expect(changes.map((r) => r.market)).toEqual(['MNQ', 'NQ']);
  const row: Turn = {
    id: 'one',
    time: 1,
    created: 1,
    source: 'graf',
    symbol: 'MNQ',
    text: 'line',
    reply: '',
    sketch: changes[0],
  };
  const ctx = mentorContext(1, 'MNQ', [], [], [row]);
  const payload = JSON.parse(mentorPrompt(ctx, 'test'));
  expect(payload.sketches[0].geometry.after).toEqual([{ time: 1, price: 100 }]);
  expect(row.sketch?.after).toHaveLength(2);
});

describe('Kresby · tehdejší plán a pozdější vysvětlení', () => {
  const t = Date.parse('2026-12-17T14:30Z') / 1000;
  const edit: Turn = { id: 'm', time: t, created: 30, source: 'graf', symbol: 'MNQ', text: 'Zóna', reply: '',
    sketch: { tool: 'Rectangle', action: 'edit', change: 'moved', drawingId: 'z', frame: '1m',
      market: 'MNQ', panel: 'a', before: [], after: [{ time: t, price: 99 }] } };
  const msg: Turn = { id: 'c', time: t + 60, created: 50, source: 'pravidla', symbol: 'MNQ',
    text: 'Retest zóny', reply: 'Uloženo', aboutSketch: 'm', reference: t };
  const plan = (time: number, created: number, watch: string): Turn => ({
    ...msg, time, created, id: watch, aboutSketch: undefined, reference: undefined, text: watch,
    plan: { watch, why: 'test', invalid: '', bias: created === 10 ? 'long' : 'short' },
  });
  const plans = [plan(t-60,10,'Příprava'),plan(t,20,'Průraz'),plan(t,40,'Pozdější plán')];
  const ctx = (rows: Turn[], at = t+60) => mentorContext(at,'MNQ',[],[],rows);
  const ask = (rows: Turn[], at?: number) => localView(ctx(rows,at),'chat','Proč jsem posunul poslední zónu?');
  it('uses the plan before the edit on the same candle, separately from the later reason', () => {
    const rows = [...plans,edit,msg];
    const answer = ask(rows);
    expect(answer.reference).toBe(t);
    expect(answer.reply).toContain('Long → Short · „Průraz“');
    expect(answer.reply).not.toContain('Pozdější plán');
    expect(answer.reply).toContain('Dopsáno později · „Retest zóny“');
    const data = JSON.parse(mentorPrompt(ctx(rows),'?')).sketches[0];
    expect(data.planAtEdit.text).toContain('Průraz');
    expect(data.explanations).toEqual([{time:t+60,text:msg.text}]);
    expect(ask(rows,t).reply).toContain('Důvod nemám');
    expect(mentorPrompt(ctx(rows,t),'?')).toBe(mentorPrompt(ctx([...plans,edit],t),'?'));
  });
  it('does not let invalid comments enter history, plans or the model', () => {
    const before = mentorPrompt(ctx([edit]),'?');
    for (const patch of [{created:29},{created:30},{reference:t+60},{reference:undefined},
      {aboutSketch:'missing'},{time:t-60},{plan:plans[0].plan},{revisits:true},{symbol:'NQ'},
      {aboutDecision:'other'},{text:'  '},{id:'m2',anchor:{time:t,price:98,frame:'1m',symbol:'MNQ'}}]) {
      expect(mentorPrompt(ctx([edit,{...msg,...patch}]),'?')).toBe(before);
    }
    expect(mentorPrompt(ctx([msg]),'?')).toBe(mentorPrompt(ctx([]),'?'));
  });
  it('does not take a reason from another edit of the same object or from undo', () => {
    const next = {...edit,id:'n',time:t+60,created:60};
    const undo: Turn = {...edit,id:'undo',time:t+60,created:70,sketch:{...edit.sketch!,action:'undo'}};
    expect(ask([edit,msg,next,undo]).reply).toContain('Důvod nemám');
    expect(ask([edit,msg,undo]).reply).toContain(msg.text);
    expect(ask([edit,msg,{...edit,id:'b'}]).reply).toContain('současně');
  });
  it('does not resolve ambiguous plan timestamps by array order', () => {
    for (const created of [20,30]) {
      expect(ask([...plans,edit,plan(t,created,'Jiný')]).reply).toContain('nelze určit');
    }
  });
  it('preserves conflicting edits on reload but never links across time or to duplicate IDs', () => {
    const future = {...edit,time:t+120,created:70,text:'FUTURE'};
    const rows = mergeMentorRows([edit,msg,future],[structuredClone(edit)]);
    expect(rows).toHaveLength(3);
    expect(mentorPrompt(ctx(rows),'?')).toEqual(mentorPrompt(ctx([edit,msg]),'?'));
    expect(ctx(rows,t+120).sketchNotes.size).toBe(0);
    expect(ctx(rows,t+120).sketches).toHaveLength(0);
    expect(mentorPrompt(ctx(rows,t+120),'?')).not.toContain(msg.text);
  });
});
