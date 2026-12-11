import type { Account, Trade } from '../types';
import { copyGroups, dailySeries, entryMs, executedTrades, groupMetrics, hasEntryTime, tradeDay } from './edgeInsights';

/**
 * Srovnání účtů — jak si vedou jednotlivé (prop) účty proti sobě a kde se
 * kopie téhož obchodu rozcházejí. Čistě zobrazovací analytika deníku:
 * nic nečte brokera a nic neřídí kopírku ani obchodování.
 * Nevzaté obchody (`executionStatus: 'Missed'`) se nepočítají.
 */

/** Rozdíl P&L v rámci skupiny kopií, od kterého je to „rozdíl kopií“ (podíl z většího |P&L|). */
export const COPY_DIVERGENCE_RATIO = 0.2;

export interface AccountCompareRow {
  /** Klíč účtu (`accountId` jako text; '' = obchod bez účtu). */
  accountId: string;
  label: string;
  trades: number;
  net: number;
  /** Win rate bez BE, 0–100; null bez rozhodnutých obchodů. */
  winRate: number | null;
  avgR: number | null;
  /** Největší propad kumulativního P&L od vrcholu (≤ 0; start = 0). */
  maxDrawdown: number;
  worstDay: { day: string; net: number } | null;
  /** Kolik obchodů účtu má kopii na jiném účtu. */
  copies: number;
  /** Podíl kopií z obchodů účtu, 0–100. */
  copyPct: number;
}

export interface CopyDivergence {
  day: string;
  instrument: string;
  direction: string;
  entryTime: number | undefined;
  /** Rozdíl mezi nejvyšším a nejnižším P&L ve skupině ($, ≥ 0). */
  gap: number;
  signFlip: boolean;
  members: Array<{ accountId: string; label: string; pnl: number }>;
}

export interface AccountCompareSummary {
  rows: AccountCompareRow[];
  /** Skupiny kopií (obchod na ≥ 2 účtech). */
  copyGroups: number;
  /** Skupiny, kde se P&L liší o víc než 20 % nebo má jiné znaménko. */
  divergent: number;
  largest: CopyDivergence | null;
}

/** Popisek účtu: název z `accounts`, jinak zkrácené id. */
export function accountLabel(accountId: string, names: ReadonlyMap<string, string>): string {
  if (!accountId) return 'Bez účtu';
  const name = names.get(accountId)?.trim();
  if (name) return name;
  return accountId.length > 8 ? `…${accountId.slice(-6)}` : accountId;
}

/** Rozcházejí se P&L kopií? Jiné znaménko, nebo rozdíl > 20 % většího |P&L|. */
export function isDivergent(pnls: readonly number[]): { divergent: boolean; gap: number; signFlip: boolean } {
  if (pnls.length < 2) return { divergent: false, gap: 0, signFlip: false };
  const max = Math.max(...pnls);
  const min = Math.min(...pnls);
  const gap = max - min;
  const signFlip = max > 0 && min < 0;
  const scale = Math.max(Math.abs(max), Math.abs(min));
  const divergent = signFlip || (scale > 0 && gap / scale > COPY_DIVERGENCE_RATIO);
  return { divergent, gap, signFlip };
}

function maxDrawdownOf(list: readonly Trade[]): number {
  let cum = 0;
  let peak = 0;
  let dd = 0;
  for (const t of list) {
    cum += t.pnl || 0;
    if (cum > peak) peak = cum;
    if (cum - peak < dd) dd = cum - peak;
  }
  return dd;
}

export function compareAccounts(trades: readonly Trade[], accounts: readonly Pick<Account, 'id' | 'name'>[] = []): AccountCompareSummary {
  const names = new Map(accounts.map(a => [String(a.id), a.name]));
  const list = executedTrades(trades);
  const groups = copyGroups(trades);
  const copied = new Set<Trade>();
  let copyGroupCount = 0;
  let divergent = 0;
  let largest: CopyDivergence | null = null;
  for (const g of groups) {
    if (g.members.length < 2) continue;
    copyGroupCount++;
    for (const m of g.members) copied.add(m);
    const d = isDivergent(g.members.map(m => m.pnl || 0));
    if (!d.divergent) continue;
    divergent++;
    if (!largest || d.gap > largest.gap) {
      const first = g.members[0];
      largest = {
        day: tradeDay(first),
        instrument: (first.instrument || first.symbol || '').toUpperCase(),
        direction: first.direction,
        entryTime: hasEntryTime(first) ? entryMs(first) : undefined,
        gap: d.gap,
        signFlip: d.signFlip,
        members: g.members
          .map(m => ({ accountId: String(m.accountId ?? ''), label: accountLabel(String(m.accountId ?? ''), names), pnl: m.pnl || 0 }))
          .sort((a, b) => b.pnl - a.pnl),
      };
    }
  }

  const byAccount = new Map<string, Trade[]>();
  for (const t of list) {
    const key = String(t.accountId ?? '');
    const bucket = byAccount.get(key);
    if (bucket) bucket.push(t); else byAccount.set(key, [t]);
  }

  const rows: AccountCompareRow[] = [...byAccount.entries()].map(([accountId, own]) => {
    const m = groupMetrics(own);
    const days = dailySeries(own);
    const worst = days.reduce<{ day: string; net: number } | null>((acc, d) => (!acc || d.net < acc.net ? { day: d.day, net: d.net } : acc), null);
    const copies = own.filter(t => copied.has(t)).length;
    return {
      accountId,
      label: accountLabel(accountId, names),
      trades: own.length,
      net: m.net,
      winRate: m.winRate,
      avgR: m.avgR,
      maxDrawdown: maxDrawdownOf(own),
      worstDay: worst,
      copies,
      copyPct: own.length ? (copies / own.length) * 100 : 0,
    };
  }).sort((a, b) => b.trades - a.trades || b.net - a.net || a.label.localeCompare(b.label));

  return { rows, copyGroups: copyGroupCount, divergent, largest };
}
