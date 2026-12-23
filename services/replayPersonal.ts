import { get, set } from 'idb-keyval';
import type { ReplayShot } from './replayRecord';
import type { BacktestRun } from './backtestTypes';

// Each AlphaTrade backtest creates a disposable account. Playbooks belong to
// the signed-in user and their market + strategy, just like local v27 ("sim").
// The account-specific key remains in use for the decision log and research.
export const isMacCopy = (run: BacktestRun) =>
  run.accountId === 'sim' &&
  (run as BacktestRun & { persistence?: { personal?: boolean } }).persistence?.personal === true;

export function strategyAccount(run: Pick<BacktestRun, 'accountId' | 'config'>) {
  return run.config.researchBinding ? run.accountId : 'sim';
}

export function personalReplayKey(owner: string | null, actual: string | null, run: BacktestRun) {
  return owner?.trim() && owner === actual && run.id && run.accountId
    ? JSON.stringify([owner, run.accountId, run.id, run.executionSymbol, run.config.strategy ?? ''])
    : '';
}

export function shotKey(owner: string, run: string, event: string) {
  return owner === 'preview'
    ? 'replay25:shot:' + run + ':' + event
    : 'at:replay-shot:v1:' + JSON.stringify([owner, run, event]);
}
export async function savedShot(owner: string | null, run: string, event?: string) {
  if (!owner || !event || !run) return;
  const shot = await get<ReplayShot>(shotKey(owner, run, event)).catch(() => undefined);
  return shot?.id === event && shot.run === run ? shot : undefined;
}
export async function storeShot(owner: string, shot: ReplayShot) {
  if (!owner || owner === 'preview' || !shot.run || !shot.id) return;
  const key = shotKey(owner, shot.run, shot.id);
  try {
    await set(key, shot);
  } catch (error) {
    // At low disk space, keep the geometry and provenance even without the JPEG.
    if (shot.image && shot.decision) await set(key, { ...shot, image: undefined });
    throw error;
  }
}
