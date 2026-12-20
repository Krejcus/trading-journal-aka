import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createVault } from '../server/replayVault';
import { boxResult, boxDraft, validBox } from '../services/replayBox';
import { recap, sameStrategy } from '../services/replayRecap';
import { mentorContext, localView } from '../services/replayMentor';
import type { BacktestSkipNote } from '../services/backtestSessionNotes';
import type { BacktestRun } from '../services/backtestTypes';
import { createBacktestRuntime } from '../services/backtestEngine';
const at = Date.parse('2026-07-09T14:00Z') / 1000;
const note: BacktestSkipNote = {
  boxId: 'x',
  id: 'n',
  recordedAt: 100,
  marketTime: at,
  kind: 'skip',
  price: 100,
  side: 'buy',
  stopLoss: 98,
  takeProfit: 104,
  reasons: [],
  text: '',
};
const bar = (n: number, lo: number, hi: number, c = 100, o = c) => ({
  time: at + n * 60,
  open: o,
  high: hi,
  low: lo,
  close: c,
});
const bars = [bar(0, 90, 110), bar(1, 99, 102), bar(2, 99, 105), bar(3, 95, 101)];
describe('Position box', () => {
  it('ignores the wick before the click and future bars after the cursor', () => {
    expect(boxResult(note, bars, at).status).toBe('open');
    expect(boxResult(note, bars, at + 60).status).toBe('open');
    expect(boxResult(note, bars, at + 180)).toMatchObject({ status: 'tp', r: 2, at: at + 120 });
    expect(boxResult(note, bars, at + 60).status).toBe('open');
  });
  it('reverses SL and TP for shorts', () => {
    const s = { ...note, side: 'sell' as const, stopLoss: 103, takeProfit: 94 };
    expect(boxResult(s, bars, at + 180).status).toBe('sl');
    expect(boxResult(s, [bars[0], bar(1, 92, 101)], at + 60)).toMatchObject({ status: 'tp', r: 2 });
  });
  it('never counts a target before entry', () => {
    expect(boxResult(note, [bar(0, 104, 108, 105), bar(1, 102, 109, 104)], at + 60).status).toBe('waiting');
  });
  it('does not guess SL/TP order within a minute', () => {
    expect(boxResult(note, [bars[0], bar(1, 95, 109)], at + 60).status).toBe('ambiguous');
  });
  it('does not guess a fill before a reversal', () => {
    expect(boxResult(note, [bar(0, 105, 107, 106), bar(1, 99, 106, 101, 106)], at + 60).status).toBe(
      'ambiguous',
    );
  });
  it('stops at missing minutes', () => {
    expect(boxResult(note, [bars[0], bars[2]], at + 120).status).toBe('gap');
  });
  it('marks previous left-edge evaluation as retrospective', () => {
    const n = { ...note, marketTime: at + 180, boxStart: at, late: true };
    expect(boxResult(n, [bar(0, 99, 101), ...bars.slice(1)], at + 180).status).toBe('tp');
    expect(mentorContext(at + 180, 'MNQ', bars, [n], []).boxOutcomes).toEqual([]);
  });
  it('answers about hypothetical outcomes without treating them as fills', () => {
    const ctx = mentorContext(at + 180, 'MNQ', bars, [note], []);
    expect(localView(ctx, 'chat', 'Jak dopadl nevzatý box?').reply).toContain('TP · +2.00 R');
    expect(ctx.counts.entries).toBe(0);
  });
  it('copies and snaps the original plan', () => {
    const d = {
      id: 'a',
      points: [{ price: 100.01, time: at }, { price: 104.05 }, { price: 98 }],
      tool: 'LongPosition',
      style: {},
    };
    const copy = boxDraft(d as any);
    d.points[0].price = 102;
    expect(copy).toMatchObject({ price: 100, takeProfit: 104, stopLoss: 98 });
    expect(boxDraft({ ...d, style: { executionState: 'active' } } as any)).toBeUndefined();
    expect(validBox('sell', 100, 98, 104)).toBe(false);
    expect(validBox('buy', 100.11, 99, 103)).toBe(false);
  });
});
function make(): BacktestRun {
  const runtimeState = createBacktestRuntime(50000);
  runtimeState.replay.cursorTime = at + 120;
  runtimeState.closedTrades = [
    { positionId: 'p', direction: 'Long', entryPrice: 100, entryTime: at, exitTime: at + 60, pnl: 18 },
    { positionId: 'p', direction: 'Long', entryPrice: 100, entryTime: at, exitTime: at + 120, pnl: -3 },
  ] as any;
  runtimeState.fills = [{ positionId: 'p', orderId: 'e' }] as any;
  runtimeState.notes = [
    {
      kind: 'entry',
      orderId: 'e',
      reaction: 'bounce',
      side: 'buy',
      level: 'VWAP',
      text: 'test',
      id: '1',
      marketTime: at,
      recordedAt: 100,
    },
  ];
  return {
    id: '1',
    executionSymbol: 'MNQ',
    accountId: 'sim',
    config: { strategy: '  Test  ' },
    runtimeState,
  } as BacktestRun;
}
describe('Replay recap', () => {
  it('counts one flat-to-flat opportunity across partial exits and repeat attempts', () => {
    const r = make();
    expect(recap([r, r]).rows.find((g) => g.label === 'Odraz VWAP')).toMatchObject({
      pnl: 15,
      n: 1,
      wins: 1,
    });
  });
  it('separates scopes and unrevealed data', () => {
    const r = make();
    expect(sameStrategy(r, { ...r, executionSymbol: 'NQ' })).toBe(false);
    expect(sameStrategy(r, { ...r, config: { ...r.config, strategy: 'test' } })).toBe(true);
    expect(recap([r], at + 60).rows).toEqual([]);
  });
  it('excludes ambiguous outcomes and rewound decisions', () => {
    const r = make();
    r.runtimeState.closedTrades[0].outcomeAmbiguous = true;
    expect(recap([r]).rows).toEqual([]);
    r.runtimeState.closedTrades[0].outcomeAmbiguous = false;
    r.runtimeState.notes![0].replayed = true;
    expect(recap([r]).rows).toEqual([]);
  });
});
it('restores a playbook from disk after restart and rolls back an invalid batch', () => {
  const dir = mkdtempSync(join(tmpdir(), 'replay-vault-'));
  try {
    const key = 'at:replay-playbook:v1:["preview","sim","MNQ","test"]';
    const db = createVault(dir);
    db.save([[key, '{"rules":["a"]}']]);
    expect(() =>
      db.save([
        [key, '{"rules":["b"]}'],
        ['unrelated', '{}'],
      ]),
    ).toThrow();
    db.close();
    const again = createVault(dir);
    expect(again.load()).toEqual({ version: 25, rows: [[key, { rules: ['a'] }]] });
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
