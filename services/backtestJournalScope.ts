import type { Trade } from '../types';
import type { BacktestClosedTrade, BacktestRun } from './backtestTypes';
import { duplicateIds, isReplayTime } from './backtestRealizations';

type Scope = Pick<BacktestRun, 'id' | 'accountId' | 'executionSymbol'>;

/** A recovered archive is not evidence that every stored exit is visible. */
export function visibleReplayExits(
  run: Scope, exits: readonly BacktestClosedTrade[], horizon: number,
): BacktestClosedTrade[] {
  const ambiguous = duplicateIds(exits);
  return exits.filter(part => part.id && !ambiguous.has(part.id)
    && part.runId === run.id && part.instrument === run.executionSymbol
    && (part.direction === 'Long' || part.direction === 'Short')
    && isReplayTime(part.entryTime) && isReplayTime(part.exitTime)
    && part.entryTime <= part.exitTime && part.exitTime <= horizon
    && Number.isFinite(part.pnl) && Number.isFinite(part.entryPrice) && Number.isFinite(part.exitPrice)
    && Number.isFinite(part.quantity) && part.quantity > 0);
}

/** Optional fields may be absent on older records. Explicit disagreement
 * means that the row cannot safely be used for a chart edit. */
export function journalMatchesExit(row: Trade, exit: BacktestClosedTrade): boolean {
  return String(row.id) === exit.id
    && (row.backtestRunId == null || row.backtestRunId === exit.runId)
    && row.timestamp === exit.exitTime * 1_000
    && Number.isFinite(row.pnl) && Math.abs(row.pnl - exit.pnl) < .005
    && (row.instrument == null || row.instrument === exit.instrument)
    && (row.direction == null || row.direction === exit.direction)
    && (row.entryTime == null || row.entryTime === exit.entryTime * 1_000)
    && (row.entryPrice == null || row.entryPrice === exit.entryPrice)
    && (row.exitPrice == null || row.exitPrice === exit.exitPrice)
    && (row.positionSize == null || row.positionSize === exit.quantity);
}

/** Join once per immutable input change, then reveal only up to the cursor. */
export function matchingReplayJournal(
  run: Scope, exits: readonly BacktestClosedTrade[], journal: readonly Trade[],
) {
  const accepted = visibleReplayExits(run, exits, Infinity);
  const ledger = new Map(accepted.map(exit => [exit.id, exit]));
  const matches = new Map<string, Trade | null>();
  let last = -Infinity;
  for (const trade of journal) {
    if (trade.accountId !== run.accountId) continue;
    const id = String(trade.id);
    const exit = ledger.get(id);
    if (!exit) continue;
    if (matches.has(id) || !journalMatchesExit(trade, exit)) {
      matches.set(id, null);
      continue;
    }
    matches.set(id, trade);
    last = Math.max(last, exit.exitTime);
  }
  const rows = [...matches.values()].filter((row): row is Trade => row !== null);
  return (through: number) => through >= last ? rows : rows.filter(row => row.timestamp <= through * 1_000);
}

/** Preserve fill order on timestamp ties. Suppress incomplete subtotals. */
export function reviewExits(
  tradeId: string, closed: readonly BacktestClosedTrade[], journal: readonly Trade[],
) {
  const selected = closed.find(part => part.id === tradeId);
  if (!selected?.positionId) return null;
  const items = closed.filter(part => part.positionId === selected.positionId
    && part.runId === selected.runId && part.instrument === selected.instrument);
  if (items.length < 2) return null;
  const available = new Set(journal.map(trade => String(trade.id)));
  if (items.some(part => !available.has(part.id))) return null;
  items.sort((a, b) => a.exitTime - b.exitTime);
  return { items, index: items.indexOf(selected), pnl: items.reduce((sum, part) => sum + part.pnl, 0) };
}
