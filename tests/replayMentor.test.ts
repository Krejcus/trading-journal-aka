import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  closedBar,
  mentorContext,
  mentorMemoryKey,
  mentorPrompt,
  localView,
  visibleTurns,
  type Turn,
} from '../services/replayMentor';
import { askLocal, installedModels } from '../services/replayLocalChat';
const t = Date.parse('2026-12-17T14:59:00Z') / 1000;
const bars = Array.from({ length: 61 }, (_, i) => ({
  time: t + (i - 59) * 60,
  open: 100,
  close: 101,
  high: i === 60 ? 9999 : 102 + i,
  low: 98,
}));
const thesis = { watch: 'VWAP', why: 'Návrat k průměru', invalid: 'Nové high' };
const turn: Turn = {
  id: 'a',
  time: t,
  created: 1,
  plan: thesis,
  text: 'příprava',
  reply: 'ok',
  symbol: 'MNQ',
  source: 'pravidla',
};
describe('Mentor Replaye', () => {
  it('only reads completed consecutive OHLC', () => {
    expect(closedBar(bars, t, 15)).toEqual({ time: t - 840, open: 100, high: 161, low: 98, close: 101 });
    expect(closedBar(bars, t + 59, 1)?.high).toBe(161);
    expect(closedBar(bars.slice(1), t, 60)).toBeUndefined();
    expect(
      closedBar(
        bars.filter((b) => b.time !== t - 300),
        t,
        15,
      ),
    ).toBeUndefined();
    expect(closedBar([{ ...bars[59], high: 90 }], t, 1)).toBeUndefined();
  });
  it('matches the last revealed chart close without including the following minute', async () => {
    const { revealReplayCandles } = await import('../services/chartReplay');
    const data = [
      { ...bars[58], close: 25414, open: 25400, low: 25390, high: 25416 },
      { ...bars[59], close: 25423, open: 25414, low: 25411.75, high: 25424.25 },
      bars[60],
    ].map((b) => ({ ...b, volume: 1 }));
    const shown = revealReplayCandles(data, t).at(-1)!;
    expect(closedBar(data, t, 1)?.close).toBe(shown.close);
    expect(shown.close).toBe(25423);
    expect(closedBar(data, t - 60, 1)?.close).toBe(25414);
    expect(closedBar(data, t - 60, 2)).toBeUndefined();
  });
  it('isolates markets, sessions, cursor time and prior versions', () => {
    const items = [
      turn,
      { ...turn, time: t - 4 * 3600 },
      { ...turn, symbol: 'NQ' },
      { ...turn, time: t + 60, text: 'budoucnost', plan: { ...thesis, why: 'nový důvod' } },
    ];
    expect(visibleTurns(items, t, 'MNQ')).toEqual([turn]);
    const ctx = mentorContext(t, 'MNQ', bars, [], items);
    expect(ctx.plan).toEqual(thesis);
    expect(mentorContext(t + 60, 'MNQ', bars, [], items).plan?.why).toBe('nový důvod');
    expect(mentorPrompt(ctx, 'proč')).not.toMatch(/budoucnost|nový důvod|9999/);
    expect(localView(ctx, 'chat', 'Proč?').reply).toContain(thesis.why);
    expect(localView(ctx, 'view', '').reference).toBe(t - 840);
    expect(localView(ctx, 'chat', 'Jaká je 2m svíčka?').reference).toBe(t - 60);
  });
  it('keeps observations separate from simulated results', () => {
    const ctx = mentorContext(
      t,
      'MNQ',
      bars,
      [
        {
          kind: 'skip',
          id: 's',
          recordedAt: 2,
          marketTime: t,
          side: 'sell',
          price: 100,
          stopLoss: 110,
          reasons: ['Pozdě'],
          text: 'test',
          outcome: { horizonTime: t + 60, complete: true, result: 'tp', mfeR: 1234, tpR: 2, top: null },
        },
      ],
      [],
    );
    expect(ctx.counts.skips).toBe(1);
    expect(ctx.targets.every((x) => x.known === 0)).toBe(true);
    expect(mentorPrompt(ctx, 'shrnutí')).not.toContain('1234');
    expect(localView(ctx, 'recap', '').reference).toBe(t);
  });
});
describe('Volitelná místní inference', () => {
  afterEach(() => vi.unstubAllGlobals());
  const signal = new AbortController().signal;
  it('filters remote models and prevents sending the question to a cloud alias', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ models: [{ name: 'a:cloud' }, { name: 'b', remote_host: 'cloud' }, { name: 'local' }] }),
      )
      .mockResolvedValueOnce(Response.json({ model_info: {}, remote_model: 'cloud' }));
    vi.stubGlobal('fetch', fetch);
    expect(await installedModels(signal)).toEqual(['local']);
    await expect(askLocal('alias', 'private', signal)).rejects.toThrow();
    expect(JSON.stringify(fetch.mock.calls)).not.toContain('private');
  });
  it('asks only the loopback model, no credentials or redirects', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ model_info: {} }))
      .mockResolvedValueOnce(Response.json({ message: { content: 'odpověď' } }));
    vi.stubGlobal('fetch', fetch);
    expect(await askLocal('test', 'dotaz', signal)).toBe('odpověď');
    expect(fetch).toHaveBeenLastCalledWith(
      'http://127.0.0.1:11434/api/chat',
      expect.objectContaining({ credentials: 'omit', redirect: 'error' }),
    );
  });
});

it('separates recorded facts from later commentary and makes plan changes traceable', () => {
  const ctx = mentorContext(
    t,
    'MNQ',
    bars,
    [
      { kind: 'entry', marketTime: t, id: 'e', recordedAt: 2, side: 'buy', orderId: '1', text: 'viditelný vstup' },
      {
        kind: 'move',
        marketTime: t,
        id: 'm',
        recordedAt: 3,
        orderId: '1',
        eventId: 'm',
        field: 'stop',
        text: 'zpětně po výsledku',
        late: true,
      },
    ],
    [turn, { ...turn, id: 'new', created: 2, plan: { ...thesis, why: 'druhý důvod' } }],
  );
  const prompt = mentorPrompt(ctx, 'Proč?', { time: t + 60, symbol: 'MNQ', frame: '1m', price: 9999 });
  expect(prompt).not.toMatch(/zpětně po výsledku|9999/);
  expect(prompt).toContain('viditelný vstup');
  expect(localView(ctx, 'chat', 'Co sleduju a proč?').reply).toContain('druhý důvod');
  expect(localView(ctx, 'recap', '').reply).toContain('Verze plánu v chatu 2');
});

describe('Shared session plan', () => {
  const plan = { kind: 'plan', id: 'p', day: '2026-12-17', session: 'ny', bias: 'long', dayType: 'trend',
    marketTime: t-120, recordedAt: 1, expectation: 'FVG 5m', rationale: 'likvidita', invalidation: 'pod low' } as const;
  const entry = { kind: 'entry', id: 'e', side: 'sell', orderId: 'o', marketTime: t, recordedAt: 4, text: 'break' } as const;
  it('compares original and then-current direction, even for revisions within a minute', () => {
    const ctx = mentorContext(t, 'MNQ', bars, [entry, {...plan, bias:'short', id:'v2', recordedAt:3, marketTime:t},
      plan, {...plan, id:'later', marketTime:t+60, expectation:'tajné'}, {...plan, session:'london', expectation:'cizí'}], []);
    expect(ctx.versions).toHaveLength(2);
    expect(ctx.plan?.why).toBe('likvidita');
    expect(ctx.journalComparisons[0]).toMatchObject({original:'proti směru plánu', then:'ve směru plánu'});
    expect(localView(ctx,'recap','').links?.map(l=>l.time)).toEqual([t-120,t]);
    expect(mentorPrompt(ctx,'')).not.toMatch(/tajné|cizí/);
  });
  it('does not backdate the explanation after rewind', () => {
    const ctx = mentorContext(t,'MNQ',bars,[entry,{...plan,recordedAt:5}],[]);
    expect(ctx.journalComparisons[0].original).toBe('bez předchozího plánu');
    expect(ctx.journalComparisons[0].then).toBe('bez předchozího plánu');
    expect(mentorContext(t-180,'MNQ',bars,[entry,plan],[]).plan).toBeUndefined();
  });
});

it('isolates mentor storage by owner, account and run, including separators', () => {
  const keys = [
    mentorMemoryKey('a:b', 'c', 'run'),
    mentorMemoryKey('a', 'b:c', 'run'),
    mentorMemoryKey('a', 'c', 'run'),
    mentorMemoryKey('a', 'c', 'other'),
  ];
  expect(new Set(keys).size).toBe(4);
  expect(mentorMemoryKey(null, 'c', 'run')).toBeNull();
});
