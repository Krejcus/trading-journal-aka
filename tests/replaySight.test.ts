import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Drawing } from '@getcandlekit/charts';
import type { BacktestOrderEvent } from '../services/backtestTypes';
import type { BacktestPlanNote } from '../services/backtestSessionNotes';
import { mentorContext, type Turn } from '../services/replayMentor';
import { exportChart, replaySight, type CaptureReplay } from '../services/replaySight';
import type { StudyNote } from '../services/replayStudy';

const time = Date.parse('2026-07-09T13:31:00Z') / 1000;
const bar = { time, open: 100, close: 102, low: 99, high: 103 };
const bars = [{ ...bar, time: time - 60 }, bar, { ...bar, time: time + 60, high: 92689 }];
const note: BacktestPlanNote = {
  id: 'hidden-plan',
  kind: 'plan',
  day: '2026-07-09',
  session: 'ny',
  bias: 'long',
  marketTime: time,
  recordedAt: 200,
  dayType: 'trend',
  expectation: 'Sleduji zónu',
  invalidation: 'pod low',
};
const order: BacktestOrderEvent = {
  id: 'hidden-fill',
  runId: 'private-run',
  orderId: 'private-order',
  kind: 'filled',
  instrument: 'MNQ',
  side: 'buy',
  marketTime: time,
  price: 102,
  quantity: 1,
};
const row: Turn = {
  id: 'hidden-turn',
  time,
  created: 3,
  symbol: 'MNQ',
  text: 'proč',
  reply: 'hypotéza',
  source: 'ChatGPT',
};
const point = { price: 101, time };
it('shares permitted examples only in opted-in chat, never voice or the future of a selected candle', () => {
  const { opts } = scene();
  const example: StudyNote = {
    id: 'private-internal',
    anchor: { ...point, frame: '1m', symbol: 'MNQ' },
    recorded: 200,
    visibleFrom: time,
    confirmed: true,
    caption: 'Můj příklad',
    marks: [],
    side: 'buy',
    reusable: true,
  };
  const examples = [
    example,
    { ...example, reusable: false, caption: 'soukromé' },
    { ...example, visibleFrom: time + 60, caption: 'později' },
  ];
  expect(replaySight(opts).context).not.toContain('Můj příklad');
  const out = replaySight({ ...opts, examples });
  expect(JSON.parse(out.context).confirmed).toMatchObject([{ reason: 'Můj příklad' }]);
  expect(out.context).not.toMatch(/soukromé|private-internal|později/);
  expect(replaySight({ ...opts, examples, voice: true }).context).not.toContain('Můj příklad');
  expect(
    replaySight({ ...opts, examples, anchor: { ...example.anchor, time: time - 60 } }).context,
  ).not.toContain('Můj příklad');
});
it('never leaks remembered reasons via history and restricts opted-in Playbook to the selected time', () => {
  const { opts } = scene();
  const ctx = { ...opts.ctx, turns: [row, { ...row, reply: 'Neveřejný obsah', privateMemory: true }] };
  const playbookFor = vi.fn((at: number) => ({ strategy: 'Zvoleno ' + at, patterns: [] }));
  const original = replaySight({ ...opts, ctx, playbookFor });
  expect(original.context).toContain('hypotéza');
  expect(original.context).not.toMatch(/Neveřejný|Zvoleno/);
  const examplesOnly = replaySight({ ...opts, ctx, playbookFor, examples: [] });
  expect(examplesOnly.context).not.toMatch(/Neveřejný|Zvoleno/);
  const asVoice = replaySight({
    ...opts,
    ctx,
    playbookFor,
    includePlaybook: true,
    voice: true,
    examples: [],
  });
  expect(asVoice.context).not.toMatch(/Neveřejný|Zvoleno/);
  expect(playbookFor).not.toHaveBeenCalled();
  const at = time - 60;
  const selected = replaySight({
    ...opts,
    ctx,
    playbookFor,
    includePlaybook: true,
    anchor: { symbol: 'MNQ', frame: '1m', time: at, price: 100 },
  });
  expect(playbookFor).toHaveBeenCalledWith(at);
  expect(JSON.parse(selected.context).playbook).toEqual({ strategy: 'Zvoleno ' + at, patterns: [] });
  expect(JSON.parse(selected.context).confirmed).toBeUndefined();
  expect(selected.context).not.toContain('Neveřejný');
});
const later = { price: 91536, time: time + 60 };
const drawing = { id: 'hidden-drawing', tool: 'TrendLine', points: [point, later] } as Drawing;
const edit: Turn = {
  ...row,
  id: 'hidden-edit',
  source: 'graf',
  sketch: {
    drawingId: drawing.id,
    market: 'MNQ',
    panel: 'private-panel',
    frame: '1m',
    tool: 'TrendLine',
    action: 'edit',
    change: 'created',
    before: [],
    after: drawing.points,
  },
};

function scene() {
  const events = [
    order,
    { ...order, marketTime: time + 60, price: 95433 },
    { ...order, runId: 'other', price: 97321 },
    { ...order, marketTime: time - 86400 },
    { ...order, instrument: 'NQ' as const },
  ];
  const ctx = mentorContext(
    time,
    'MNQ',
    bars,
    [
      note,
      { ...note, marketTime: time + 60, expectation: 'budoucnost' },
      { ...note, late: true, expectation: 'pozdě' },
      { ...note, session: 'london', expectation: 'cizí' },
      {
        id: 'private-entry',
        orderId: 'hidden-entry',
        marketTime: time,
        recordedAt: 220,
        kind: 'entry',
        text: 'test vstupu',
        side: 'buy',
        price: 102,
      },
    ],
    [
      row,
      edit,
      { ...row, time: time + 60, reply: 'budoucnost' },
      { ...row, symbol: 'NQ', reply: 'cizí' },
      { ...row, time: time - 86400, reply: 'včerejšek' },
    ],
  );
  const screenshot = vi.fn(() => ({ width: 1400, height: 800 }) as HTMLCanvasElement);
  const pane = {
    market: 'MNQ',
    frame: '1m',
    drawings: [drawing, { ...drawing, id: 'auto-market' }],
    selected: drawing.id,
    last: bar,
    painted: { ...bar, ts: time * 1000 },
    bucket: time,
    screenshot,
  };
  const read = vi.fn(() => pane);
  return {
    pane,
    opts: {
      ctx,
      bars,
      read,
      horizon: time,
      voice: false,
      runId: 'private-run',
      zone: 'Europe/Prague',
      shareImage: false,
      events,
    },
  };
}
afterEach(() => vi.unstubAllGlobals());

describe('Ruční přenos do hlasového chatu', () => {
  function localChart() {
    const { opts, pane } = scene();
    opts.shareImage = true;
    const write = vi.fn(async (items: { data: Record<string, Promise<Blob>> }[]) => {
      await items[0].data['image/png'];
    });
    const blob = new Blob(['sample'], { type: 'image/png' });
    const toBlob = vi.fn((cb: (b: Blob) => void) => cb(blob));
    const link = { href: '', download: '', click: vi.fn() };
    const source = {
      width: 2400,
      height: 1400,
      toBlob,
      toDataURL: () => 'data:image/png;base64,AAAA',
    } as unknown as HTMLCanvasElement;
    pane.screenshot.mockReturnValue(source);
    vi.stubGlobal('navigator', { clipboard: { write } });
    vi.stubGlobal(
      'ClipboardItem',
      class {
        constructor(public data: object) {}
      },
    );
    vi.stubGlobal('document', {
      createElement: (tag: string) =>
        tag === 'a'
          ? link
          : {
              getContext: () => ({ drawImage: vi.fn() }),
              toDataURL: () => 'data:image/jpeg;base64,/9j/2Q==',
            },
    });
    const capture: CaptureReplay = (receive) => replaySight({ ...opts, receive });
    return { capture, opts, pane, blob, toBlob, write, link };
  }
  it('uses the original canvas once and puts only a PNG on the clipboard', async () => {
    const { capture, pane, write, toBlob, blob } = localChart();
    const preview = vi.fn();
    const result = exportChart(capture, false, preview);
    expect(write).toHaveBeenCalledOnce();
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/png');
    expect(pane.screenshot).toHaveBeenCalledOnce();
    const [item] = write.mock.calls[0][0];
    expect(Object.keys(item.data)).toEqual(['image/png']);
    expect(await item.data['image/png']).toBe(blob);
    expect(await result).toEqual(preview.mock.calls[0][0]);
  });
  it('does not reuse a prior screenshot on rewind or with sharing off', async () => {
    const { capture, opts, pane, write, link } = localChart();
    expect(capture()?.image).toBeTruthy();
    opts.horizon = time + 60;
    expect(await exportChart(capture, false, vi.fn())).toBeUndefined();
    opts.horizon = time;
    opts.shareImage = false;
    expect(await exportChart(capture, true, vi.fn())).toBeUndefined();
    expect(pane.screenshot).toHaveBeenCalledOnce();
    expect(write).not.toHaveBeenCalled();
    expect(link.click).not.toHaveBeenCalled();
  });
  it('offers saving only on a separate action after clipboard denial', async () => {
    const { capture, write, link, pane } = localChart();
    write.mockRejectedValueOnce(Error('denied'));
    await expect(exportChart(capture, false, vi.fn())).rejects.toThrow('denied');
    expect(link.click).not.toHaveBeenCalled();
    await exportChart(capture, true, vi.fn());
    expect(link.href).toMatch(/^data:image\/png/);
    expect(link.download).toBe('Replay-' + time + '.png');
    expect(link.click).toHaveBeenCalledOnce();
    expect(pane.screenshot).toHaveBeenCalledTimes(2);
  });
});

describe('Replay Mentor · omezení podkladů', () => {
  it('shows managed box levels without projecting a fill or a future timestamp', () => {
    const { opts, pane } = scene();
    pane.drawings.push({
      ...drawing,
      id: 'auto-managed-position-private',
      tool: 'ShortPosition',
      points: [point, { time: time + 600, price: 95 }, { time: time + 600, price: 104 }],
    } as Drawing);
    const sight = replaySight(opts);
    expect(sight.drawings).toBe(2);
    expect(JSON.parse(sight.context).chart.drawings[0]).toEqual({
      tool: 'ShortPosition',
      selected: false,
      points: [[time, 101]],
      boxLevels: { source: 'managed', entry: 101, takeProfit: 95, stopLoss: 104 },
    });
    expect(replaySight({ ...opts, horizon: time + 60 }).drawings).toBe(0);
  });
  it('scopes decisions, account data, projections, sketches and past messages', () => {
    const { opts, pane } = scene();
    const sight = replaySight({ ...opts, linked: edit, anchor: { ...later, symbol: 'MNQ', frame: '1m' } });
    const c = JSON.parse(sight.context);
    expect(c.currentPlan.watch).toBe('Sleduji zónu');
    expect(c.decisions).toEqual([expect.objectContaining({ text: 'test vstupu' })]);
    expect(c.orders).toEqual([expect.objectContaining({ kind: 'filled', price: 102 })]);
    expect(c.history).toEqual([expect.objectContaining({ reply: 'hypotéza' })]);
    expect(c.selected).toBeUndefined();
    expect(c.linked.after).toEqual([[time, 101]]);
    expect(c.chart.drawings).toEqual([{ tool: 'TrendLine', selected: true, points: [[time, 101]] }]);
    expect(c.last1m_T_O_H_L_C.map((r) => r[0])).toEqual([time - 60, time]);
    expect(sight.context).not.toMatch(
      /hidden-|private-|budoucnost|včerejšek|pozdě|cizí|92689|91536|95433|97321/,
    );
    expect(pane.screenshot).not.toHaveBeenCalled();
    expect(sight.image).toBeUndefined();
  });
  it.each([undefined, time + 60, NaN])(
    'never reads the live canvas or drawings after rewind / unknown horizon %s',
    (horizon) => {
      const { opts } = scene();
      const view = replaySight({ ...opts, horizon, shareImage: true });
      expect(opts.read).not.toHaveBeenCalled();
      expect(view.image).toBeUndefined();
      expect(JSON.parse(view.context).chart.drawings).toBeUndefined();
      expect(JSON.parse(view.context).edits).toHaveLength(1);
    },
  );
  it('ignores a stale timeframe, a mismatched last price and an unmounted panel', () => {
    const { opts, pane } = scene();
    pane.painted.ts += 60000;
    expect(replaySight({ ...opts, shareImage: true }).image).toBeUndefined();
    pane.painted.ts -= 60000;
    pane.painted.close = 101;
    expect(replaySight({ ...opts, shareImage: true }).image).toBeUndefined();
    expect(pane.screenshot).not.toHaveBeenCalled();
    opts.read.mockImplementation(() => {
      throw Error('removed');
    });
    expect(replaySight({ ...opts, shareImage: true }).lastClose).toBe(102);
  });
  it('downsamples only the active chart and omits oversized pictures', () => {
    const { opts, pane } = scene();
    const small = 'data:image/jpeg;base64,/9j/2Q==';
    const big = 'data:image/jpeg;base64,' + '0'.repeat(65000);
    const toDataURL = vi.fn().mockReturnValueOnce(big).mockReturnValueOnce(small).mockReturnValue(big);
    vi.stubGlobal('document', {
      createElement: () => ({ getContext: () => ({ drawImage: vi.fn() }), toDataURL }),
    });
    const first = replaySight({ ...opts, shareImage: true, imageLimit: 60000 });
    expect(first.image).toBe(small);
    expect(opts.read).toHaveBeenCalledWith(time);
    expect(pane.screenshot).toHaveBeenCalledOnce();
    expect(first.context).not.toContain('base64');
    expect(replaySight({ ...opts, shareImage: true, imageLimit: 60000 }).image).toBeUndefined();
  });
  it('only shows prices already painted during a smooth replay step', () => {
    const { opts, pane } = scene();
    const forming = {
      ...pane,
      animating: true,
      painted: { ...pane.painted, high: 101, low: 100, close: 101 },
    };
    const c = JSON.parse(replaySight({ ...opts, read: () => forming }).context);
    expect(c.chart.forming).toEqual({ time, open: 100, high: 101, low: 100, close: 101 });
    expect(c.last1m_T_O_H_L_C.map((r) => r[0])).toEqual([time - 60]);
    expect(c.closed[0].bar.time).toBe(time - 60);
    expect(c.closed[1].bar).toBeUndefined();
    for (const change of [
      { high: 104 },
      { low: 98 },
      { open: 101 },
      { close: 107 },
      { ts: time * 1000 - 1 },
    ]) {
      const read = () => ({ ...forming, painted: { ...forming.painted, ...change } });
      expect(
        JSON.parse(replaySight({ ...opts, read, shareImage: true }).context).chart.market,
      ).toBeUndefined();
    }
    expect(pane.screenshot).not.toHaveBeenCalled();
  });
  it('locates the last visible minute without reading future prices', () => {
    const { opts } = scene();
    const future = Array.from({ length: 20000 }, (_, i) => ({
      ...bar,
      time: time + (i + 1) * 60,
      get high(): number {
        throw Error('unrevealed');
      },
    }));
    const input = [bar, ...future];
    let reads = 0;
    const bars = new Proxy(input, {
      get(target, key) {
        reads++;
        return Reflect.get(target, key);
      },
    });
    const c = JSON.parse(replaySight({ ...opts, bars }).context);
    expect(c.last1m_T_O_H_L_C).toHaveLength(1);
    expect(reads).toBeLessThan(30);
  });
  it('includes the newest closed data even when the source holds many unrevealed bars', () => {
    const { opts } = scene();
    const source = Array.from({ length: 400 }, (_, i) => ({ ...bar, time: time + (i - 300) * 60 }));
    const ctx = mentorContext(
      time,
      'MNQ',
      source,
      [],
      Array.from({ length: 20 }, (_, i) => ({ ...row, created: i })),
    );
    const voice = JSON.parse(replaySight({ ...opts, ctx, bars: source, voice: true }).context);
    expect(voice.last1m_T_O_H_L_C).toHaveLength(24);
    expect(voice.last1m_T_O_H_L_C.at(-1)[0]).toBe(time);
    expect(voice.history).toHaveLength(3);
  });
});
