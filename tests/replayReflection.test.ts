import { describe, it, expect } from 'vitest';
import {
  acceptReflection,
  closedEntries,
  parseReflection,
  reflectionInput,
} from '../services/replayReflection';
import {
  emptyPlaybook,
  playbookView,
  validPlaybook,
  putExample,
  setPlaybookSharing,
  type PlaybookExample,
  type PlaybookData,
} from '../services/replayPlaybook';
import type { BacktestRun } from '../services/backtestTypes';
const at = 1797434700;
const trade = {
  runId: 'r',
  instrument: 'MNQ',
  direction: 'Short',
  positionId: 'p',
  entryTime: at + 60,
  exitTime: at + 120,
  initialStopLoss: 110,
  initialTakeProfit: 80,
  stopLoss: 104,
  pnl: 820,
};
function fixture() {
  return {
    id: 'r',
    executionSymbol: 'MNQ',
    runtimeState: {
      replay: { phase: 'active', cursorTime: at + 180 },
      positions: [],
      closedTrades: [trade, { ...trade, exitTime: at + 180 }],
      orderEvents: [{ kind: 'created', orderId: 'e', marketTime: at }],
      fills: [
        { positionId: 'p', orderId: 'e', filledAt: at + 60, price: 100 },
        { positionId: 'p', orderId: 'scale', filledAt: at + 90, price: 99 },
      ],
    },
  } as unknown as BacktestRun;
}
const entry = closedEntries(fixture())[0];
const sample: PlaybookExample = {
  origin: 'order',
  note: 'n',
  run: 'r',
  side: 'sell',
  time: at,
  frame: '1m',
  source: JSON.stringify(['r', 'order', 'e']),
  reason: 'FVG',
  available: at,
  written: 5,
};
const initial = putExample(emptyPlaybook(), sample);
const visible = (d: PlaybookData, t = at + 300) => playbookView(d, t, 100, 'later', []);
describe('Astra after a flat-to-flat trade', () => {
  it('ignores open positions and waits for the entire exit', () => {
    const r = fixture();
    r.runtimeState.positions = [{ positionId: 'p' } as any];
    expect(closedEntries(r)).toEqual([]);
    r.runtimeState.positions = [];
    r.runtimeState.replay.cursorTime = at + 120;
    expect(closedEntries(r)).toEqual([]);
    expect(closedEntries(fixture())).toEqual([
      expect.objectContaining({ price: 100, stop: 110, target: 80, time: at, exit: at + 180, order: 'e' }),
    ]);
  });
  it('never sends later bars, outcomes or internal ids', () => {
    const c = reflectionInput(
      entry,
      sample,
      visible(initial),
      [at, at + 60].map((time, i) => ({ time, open: 100, high: 101, low: 80, close: i ? 9999 : 95 })),
    );
    expect(JSON.parse(c.context).entry.reason).toBe('FVG');
    expect(c.context).not.toMatch(/9999|820|pnl|exit|orderId|source|scale/);
  });
  it('keeps the original and uses a single corrected example only after confirmation', () => {
    const d = acceptReflection(initial, entry, sample, 'Odraz, pak FVG', at + 180, 30, 'corrected');
    expect(validPlaybook(d)).toBe(true);
    expect(d.samples).toHaveLength(1);
    expect(d.samples[0].reason).toBe('FVG');
    expect(visible(d, at + 120).groups[0].examples[0].review).toBeUndefined();
    expect(visible(d).groups[0].examples[0].reason).toBe('Odraz, pak FVG');
    expect(acceptReflection(d, entry, sample, 'jiné', at + 200, 40, 'manual')).toBe(d);
    const next = reflectionInput({ ...entry, source: 'later', time: at + 300 }, undefined, visible(d), []);
    expect(JSON.parse(next.context).previousExamples).toEqual(['Odraz, pak FVG']);
  });
  it('does not silently overwrite an edited or withdrawn entry', () => {
    expect(acceptReflection(initial, entry, { ...sample, written: 3 }, 'x', at + 200, 30, 'confirmed')).toBe(
      initial,
    );
    const empty = emptyPlaybook();
    expect(acceptReflection(empty, entry, sample, 'x', at + 200, 30, 'confirmed')).toBe(empty);
  });
  it('can confirm a previously unexplained entry locally without leaking it on rewind', () => {
    const d = acceptReflection(emptyPlaybook(), entry, undefined, 'rozhodl retest', at + 180, 30, 'manual');
    expect(validPlaybook(d)).toBe(true);
    expect(visible(d, at + 120).total).toBe(0);
    expect(playbookView(d, at + 200, 100, 'r', []).total).toBe(1);
    expect(visible(d).total).toBe(1);
    expect(setPlaybookSharing({ ...d, afterTrade: true }, 'astra', false).afterTrade).toBe(false);
  });
  it('allows a question without a hypothesis and rejects incomplete replies', () => {
    expect(parseReflection('{"summary":null,"question":"Co rozhodlo?"}')?.summary).toBeNull();
    expect(parseReflection('{"summary":"Vstoupil jsi po retestu.","question":"Sedí?"}')?.summary).toMatch(
      /retest/,
    );
    expect(parseReflection('{"summary":"Tip"}')).toBeUndefined();
    expect(parseReflection('invalid')).toBeUndefined();
  });
});
