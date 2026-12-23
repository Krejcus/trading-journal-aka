import { describe, expect, it } from 'vitest';
import type { BacktestClosedTrade } from '../services/backtestTypes';
import type { Trade } from '../types';
import { matchingReplayJournal, reviewExits, visibleReplayExits } from '../services/backtestJournalScope';

const scope = { id: 'run', accountId: 'account', executionSymbol: 'MNQ' as const };
const exit = {
  id: 'second', positionId: 'pos', instrument: 'MNQ', runId: 'run', entryTime: 60, entryPrice: 100.5,
  exitTime: 120, exitPrice: 100.75, quantity: 1, direction: 'Long', pnl: -.24,
} as BacktestClosedTrade;
const row = {
  id: 'second', backtestRunId: 'run', accountId: 'account', entryTime: 60000,
  entryPrice: 100.5, timestamp: 120000, exitPrice: 100.75, direction: 'Long',
  pnl: -.24, instrument: 'MNQ', positionSize: 1,
} as Trade;

describe('replay journal scope', () => {
  it('reveals only closed events in the active session and retains references across ticks', () => {
    const through = matchingReplayJournal(scope, [exit], [row]);
    expect(through(119)).toEqual([]);
    expect(through(120)).toEqual([row]);
    expect(through(125)).toBe(through(120));
    expect(through(100)).toEqual([]);
    expect(matchingReplayJournal(scope, [], [row])(120)).toEqual([]);
  });

  it.each([
    { backtestRunId: 'other' }, { accountId: 'other' }, { timestamp: 180000 }, { entryTime: 120000 },
    { instrument: 'NQ' }, { direction: 'Short' }, { entryPrice: 99 }, { exitPrice: 100 }, { pnl: NaN },
    { pnl: .24 }, { positionSize: 2 },
  ] as Partial<Trade>[])('rejects a contradicting receipt %o', patch => {
    expect(matchingReplayJournal(scope, [exit], [{ ...row, ...patch }])(200)).toEqual([]);
  });

  it('does not guess between duplicate rows or duplicate closures', () => {
    expect(matchingReplayJournal(scope, [exit], [row, { ...row }])(120)).toEqual([]);
    expect(matchingReplayJournal(scope, [exit, { ...exit }], [row])(120)).toEqual([]);
    expect(matchingReplayJournal(scope, [exit], [{ ...row, accountId: 'other' }, row])(120)).toEqual([row]);
  });

  it('supports an otherwise matching old record without optional metadata', () => {
    const older = { ...row, backtestRunId: undefined, entryPrice: undefined, exitPrice: undefined,
      entryTime: undefined, positionSize: undefined, instrument: undefined, pnl: -0.240001 };
    expect(matchingReplayJournal(scope, [exit], [older])(120)).toEqual([older]);
  });

  it('keeps unconfirmed, conflicting or future closes out of the replay outbox', () => {
    expect(visibleReplayExits(scope, [exit], 119)).toEqual([]);
    for (const patch of [{ runId: 'other' }, { instrument: 'NQ' as const }, { entryTime: 121 },
      { pnl: NaN }, { exitPrice: Infinity }, { quantity: -1 }, { id: '' }]) {
      expect(visibleReplayExits(scope, [{ ...exit, ...patch }], 120)).toEqual([]);
    }
    expect(visibleReplayExits(scope, [exit, { ...exit }], 120)).toEqual([]);
    expect(visibleReplayExits(scope, [exit], 120)).toEqual([exit]);
  });

  it('navigates only validated partial exits in execution order, even at the same time and price', () => {
    const first = { ...exit, id: 'first' };
    const separate = { ...exit, id: 'separate', positionId: 'another' };
    const rows = [row, { ...row, id: 'separate' }, { ...row, id: 'first' }];
    const group = reviewExits('second', [first, separate, exit], rows);
    expect(group?.index).toBe(1);
    expect(group?.items.map(t => t.id)).toEqual(['first', 'second']);
    expect(group?.pnl).toBeCloseTo(-.48);
    expect(reviewExits('second', [first, exit], [row])).toBeNull();
    expect(reviewExits('missing', [first, exit], rows)).toBeNull();
    expect(reviewExits('separate', [first, separate, exit], rows)).toBeNull();
  });
});
