import type { BacktestClosedTrade, BacktestRun } from './backtestTypes';

type Ledger = Pick<BacktestRun, 'id' | 'runtimeState'> &
  Partial<Pick<BacktestRun, 'executionSymbol' | 'cursorAt' | 'initialCapital' | 'startAt' | 'endAt'>>;

export const isReplayTime = (time: unknown): time is number =>
  typeof time === 'number' && Number.isFinite(time) && time >= 0 && time <= 8.64e12;

export function replayCutoff(run: Ledger) {
  const cursor = run.runtimeState.replay?.cursorTime;
  const stored = run.cursorAt;
  if (cursor == null && stored == null) return -Infinity;
  if (stored != null && (typeof stored !== 'number' || !isReplayTime(stored / 1000))) return -Infinity;
  if (cursor != null && !isReplayTime(cursor)) return -Infinity;
  const through = Math.min(cursor ?? Infinity, stored == null ? Infinity : stored / 1000);
  if (run.startAt !== undefined && !(through * 1000 >= run.startAt)) return -Infinity;
  if (run.endAt !== undefined && !(through * 1000 <= run.endAt)) return -Infinity;
  return through;
}

export function duplicateIds(items: readonly { id?: string }[]) {
  const ids = new Set<string>(), repeated = new Set<string>();
  for (const { id } of items) {
    if (!id) continue;
    if (ids.has(id)) repeated.add(id);
    ids.add(id);
  }
  return repeated;
}
