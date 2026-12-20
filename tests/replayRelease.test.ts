import { describe, expect, it, vi } from 'vitest';
import { personalReplayKey, shotKey, strategyAccount, isMacCopy } from '../services/replayPersonal';
import { emptyPlaybook, playbookKey } from '../services/replayPlaybook';
import { mentorMemoryKey } from '../services/replayMentor';
import { acceptsMacRequest, handshake, greeting } from '../services/replayMac';
import { mergeBooks, planReplayTransfer, copyLoader, type ArchiveTape } from '../services/replayTransfer';
import { createBacktestRuntime } from '../services/backtestEngine';
import { DEFAULT_BACKTEST_CONFIG, type BacktestRun } from '../services/backtestTypes';
import { selectionInput } from '../services/replayInkSession';
import { drawingTestCase, verifyAstraDrawings } from '../services/replayDrawingCheck';
import { askChatGPT, mentorStatus } from '../services/replayCloud';

vi.mock('../services/replayCloud', () => ({
  askChatGPT: vi.fn(),
  mentorStatus: vi.fn(),
  MentorFailure: class extends Error {},
}));
const owner = 'profile-01';
const { d, groups, bars } = drawingTestCase();
const tape: ArchiveTape = { id: 'july', market: 'MNQ', contract: 'MNQ', bars };
const oldRun = {
  id: 'legacy-01',
  accountId: 'sim',
  name: 'MNQ test',
  persistence: { userId: 'preview', cloudRevision: null },
  config: { ...DEFAULT_BACKTEST_CONFIG, instruments: ['MNQ'] },
  executionSymbol: 'MNQ',
  runtimeState: {
    ...createBacktestRuntime(50000),
    replay: { phase: 'active', cursorTime: d.time, playing: true },
  },
  revision: 7,
  workspaceState: { layoutId: '2h' },
  startAt: bars[0].time * 1000,
  endAt: (d.time + 60) * 1000,
};
function packet() {
  return {
    version: 28,
    tapes: [tape],
    rows: [
      ['alphatrade:backtest-runs:preview:index:v2', []],
      ['alphatrade:backtest-run:preview:legacy-01:v2', oldRun],
      [mentorMemoryKey('preview', 'sim', 'legacy-01'), [{ id: 't' }]],
      [mentorMemoryKey('preview', 'sim', 'legacy-01') + ':study-v1', [{ id: 'n' }]],
      [playbookKey('preview', 'sim', 'MNQ'), emptyPlaybook()],
      [shotKey('preview', 'legacy-01', 'decision'), { id: 'decision', run: 'legacy-01', time: d.time }],
    ] as [string, unknown][],
  };
}
describe('Replay v28 in a signed-in workspace', () => {
  it('uses the owner and market across disposable accounts and keeps research separate', () => {
    const a = oldRun as unknown as BacktestRun;
    const b = { ...a, accountId: 'different' };
    const key = (r: BacktestRun, user = owner, strategy = 'Test ') =>
      playbookKey(user, strategyAccount(r), r.executionSymbol, strategy);
    expect(key(a)).toBe(key(b, owner, 'test'));
    expect(key(b)).not.toBe(key(b, 'other'));
    expect(key(b)).not.toBe(key(b, owner, 'other strategy'));
    expect(key(b)).not.toBe(key({ ...b, executionSymbol: 'NQ' }));
    expect(key({ ...b, config: { ...b.config, researchBinding: {} as never } })).not.toBe(key(a));
    expect(personalReplayKey(owner, owner, b)).toBeTruthy();
    expect(personalReplayKey('other', owner, b)).toBe('');
    expect(personalReplayKey(null, null, b)).toBe('');
    expect(shotKey(owner, b.id, 'x')).not.toBe(shotKey('other', b.id, 'x'));
    expect(shotKey('preview', b.id, 'x')).toBe('replay25:shot:legacy-01:x');
  });
  it('copies all sessions, including an unindexed run, without modifying original owner or cursor', () => {
    const { entries, runs } = planReplayTransfer(owner, packet());
    expect(runs).toEqual(['legacy-01']);
    const copy = entries.find((e) => e.kind === 'run')!.value as BacktestRun;
    expect(isMacCopy(copy)).toBe(true);
    expect(isMacCopy(oldRun as unknown as BacktestRun)).toBe(false);
    expect(copy.runtimeState.replay).toMatchObject({ playing: false, cursorTime: d.time });
    expect(oldRun.runtimeState.replay.playing).toBe(true);
    expect(oldRun.persistence.userId).toBe('preview');
    expect(entries.map((e) => e.key)).toEqual(
      expect.arrayContaining([
        mentorMemoryKey(owner, 'sim', oldRun.id),
        mentorMemoryKey(owner, 'sim', oldRun.id) + ':study-v1',
        playbookKey(owner, 'sim', 'MNQ'),
        shotKey(owner, oldRun.id, 'decision'),
      ]),
    );
    expect(
      entries.some((e) => e.key.includes('preview') || e.key.startsWith('alphatrade:backtest-run:')),
    ).toBe(false);
  });
  it('rejects mixed owners, injected keys, fabricated shots, mismatched tapes and incomplete backups', () => {
    const changes: ((p: ReturnType<typeof packet>) => void)[] = [
      (p) => p.rows.push(['extra', true]),
      (p) => p.rows.push(p.rows[1]),
      (p) => {
        p.rows[2][0] = mentorMemoryKey('other', 'sim', 'legacy-01')!;
      },
      (p) => {
        p.rows[3][0] = mentorMemoryKey('preview', 'sim', 'elsewhere')!;
      },
      (p) => {
        p.rows[4][1] = { version: 2 };
      },
      (p) => {
        p.rows[5][1] = { run: oldRun.id, id: 'decision', image: 'https://example.invalid/x' };
      },
      (p) => {
        p.tapes[0].market = 'NQ';
      },
      (p) => {
        p.tapes = [];
      },
      (p) => {
        p.tapes[0].bars.pop();
      },
    ];
    for (const mutate of changes) {
      const p = structuredClone(packet());
      mutate(p);
      expect(() => planReplayTransfer(owner, p)).toThrow();
    }
    expect(() => planReplayTransfer('preview', packet())).toThrow();
  });
  it('preserves local sharing settings, remains idempotent and prefers an edited rule', () => {
    const local = {
      ...emptyPlaybook(),
      useWithAstra: false,
      drawings: { rules: { gap: { rank: 0 as const, meaning: 'half' } }, records: [] },
    };
    const incoming = {
      ...emptyPlaybook(),
      useInChat: true,
      drawings: { rules: { gap: { rank: 1 as const, meaning: 'edge' } }, records: [] },
    };
    const merged = mergeBooks(local, incoming);
    expect(merged.useWithAstra).toBe(false);
    expect(merged.useInChat).not.toBe(true);
    expect(merged.drawings!.rules.gap).toEqual(local.drawings.rules.gap);
    expect(mergeBooks(merged, incoming)).toEqual(merged);
  });
  it('serves the imported tape using the original range without purchasing data', async () => {
    const load = copyLoader(tape, oldRun.startAt);
    const range = {
      symbol: 'MNQ.v.0',
      start: new Date(bars[2].time * 1000),
      end: new Date(bars[6].time * 1000),
    };
    const reply = await load(range);
    expect(reply.candles).toEqual(bars.slice(2, 6));
    expect(reply.provider).toBe('archive');
    await expect(load({ ...range, symbol: 'NQ.v.0' })).rejects.toThrow();
  });
});
describe('Astra on this Mac', () => {
  it('does not expose local auth, tools, billing or the vault on an analysis channel', () => {
    expect(handshake(greeting('archive'), 'mentor')).toBe(false);
    expect(handshake(greeting('mentor'), 'mentor')).toBe(true);
    expect(acceptsMacRequest({ mode: 'status' })).toBe(true);
    const input = { mode: 'chat', question: 'test', context: '{}' };
    expect(acceptsMacRequest(input)).toBe(true);
    for (const mode of ['logout', 'login', 'vault', 'save', 'voice', 'fetch', 'status'])
      expect(acceptsMacRequest({ ...input, mode })).toBe(false);
    for (const key of ['url', 'headers', 'access_token', 'tools', 'sdp'])
      expect(acceptsMacRequest({ ...input, [key]: {} })).toBe(false);
  });
  it('needs a plan and a confirmed model response before reporting a drawing check', async () => {
    const signal = new AbortController().signal;
    vi.mocked(mentorStatus).mockResolvedValueOnce({ configured: true, plan: false, astra: true });
    await expect(verifyAstraDrawings(owner, signal)).rejects.toThrow();
    expect(askChatGPT).not.toHaveBeenCalled();
    vi.mocked(mentorStatus).mockResolvedValue({ configured: true, plan: true, astra: true, model: 'test' });
    for (const reply of ['{"choices":[]}', '{"choices":["unknown"]}', '{"price":99}']) {
      vi.mocked(askChatGPT).mockResolvedValueOnce(reply);
      await expect(verifyAstraDrawings(owner, signal)).rejects.toThrow();
    }
    const ids = groups.map((g) => g.choices.at(-1)!.id);
    vi.mocked(askChatGPT).mockResolvedValueOnce(JSON.stringify({ choices: ids }));
    const result = await verifyAstraDrawings(owner, signal);
    expect(result.marks.map((m) => m.mark.id)).toEqual(ids);
    expect(result.marks).toHaveLength(3);
    const input = selectionInput(d, groups, [...bars, { ...bars[0], time: d.time + 60 }], {})!;
    const context = JSON.parse(input.context);
    expect(context.m1).toHaveLength(12);
    expect(context.m1.at(-1).time).toBe(d.time);
    expect(context).not.toHaveProperty('outcome');
    expect(context).not.toHaveProperty('owner');
  });
});
