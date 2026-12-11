import type { Account, Trade } from '../types';
import { futuresSymbolRoot, pointValueUsd } from '../services/futuresContractSpecs';
import { copyGroups, dailySeries, entryMs, executedTrades, groupMetrics, hasEntryTime, tradeDay } from './edgeInsights';

/**
 * Srovnání účtů — jak si vedou jednotlivé (prop) účty proti sobě a kde se
 * kopie téhož obchodu rozcházejí (slippage na 1 kontrakt). Čistě zobrazovací analytika deníku:
 * nic nečte brokera a nic neřídí kopírku ani obchodování.
 * Nevzaté obchody (`executionStatus: 'Missed'`) se nepočítají.
 */

/** Výsledek kopie na kontrakt se liší „výrazně“ při rozdílu nad tolik ticků. */
export const SLIPPAGE_ALERT_TICKS = 2;

/** Velikost ticku (v bodech ceny) běžných futures; neznámý kontrakt = ticky se nepočítají. */
const TICK_SIZE: Record<string, number> = {
  ES: 0.25, MES: 0.25, NQ: 0.25, MNQ: 0.25, RTY: 0.1, M2K: 0.1, YM: 1, MYM: 1,
  CL: 0.01, MCL: 0.01, GC: 0.1, MGC: 0.1, SI: 0.005, SIL: 0.005,
};

/** USD za jeden tick kontraktu (`MNQ` → 0,5 $), nebo null, když kontrakt neznáme. */
export function tickValueUsd(instrument: string): number | null {
  const pv = pointValueUsd(instrument);
  const tick = TICK_SIZE[futuresSymbolRoot(instrument)];
  return pv && tick ? pv * tick : null;
}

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

export interface CopySlippage {
  day: string;
  instrument: string;
  direction: string;
  entryTime: number | undefined;
  /** Rozdíl mezi nejlepším a nejhorším výsledkem na 1 kontrakt ($, ≥ 0). */
  gapPerContract: number;
  /** Totéž v tickách; null u neznámého kontraktu. */
  gapTicks: number | null;
  members: Array<{ accountId: string; label: string; size: number; perContract: number }>;
}

export interface WorstSlippageAccount {
  accountId: string;
  label: string;
  /** Ø ztráta na kontrakt proti nejlepší kopii téhož obchodu ($, ≥ 0). */
  avgPerContract: number;
  avgTicks: number | null;
  copies: number;
}

export interface AccountCompareSummary {
  rows: AccountCompareRow[];
  /** Skupiny kopií (obchod na ≥ 2 účtech). */
  copyGroups: number;
  /** Skupiny kopií, u kterých šla zjistit velikost pozice všech členů (porovnatelné na kontrakt). */
  comparable: number;
  /** Ø rozdíl nejlepší − nejhorší kopie na 1 kontrakt ($); null bez porovnatelných kopií. */
  avgSlipPerContract: number | null;
  /** Ø rozdíl v tickách (jen kontrakty se známým tickem); null, když žádný. */
  avgSlipTicks: number | null;
  /** Účet, který proti nejlepší kopii ztrácí na kontrakt nejvíc (null, když žádný neztrácí). */
  worstAccount: WorstSlippageAccount | null;
  /** Kopie, kde se výsledek na kontrakt liší o víc než SLIPPAGE_ALERT_TICKS ticků. */
  overAlert: number;
  largest: CopySlippage | null;
  /** Kopie s jinou velikostí pozice mezi účty. */
  sizeMismatch: number;
}

/** Popisek účtu: název z `accounts`, jinak zkrácené id. */
export function accountLabel(accountId: string, names: ReadonlyMap<string, string>): string {
  if (!accountId) return 'Bez účtu';
  const name = names.get(accountId)?.trim();
  if (name) return name;
  return accountId.length > 8 ? `…${accountId.slice(-6)}` : accountId;
}

/**
 * Velikost pozice (kontrakty) člena kopie: `positionSize`, jinak dopočet přes
 * `copyMultiplier` účtu proti jinému členovi se známou velikostí. Neznámá = null.
 */
function memberSizes(members: readonly Trade[], multipliers: ReadonlyMap<string, number>): Array<number | null> {
  const known = (t: Trade) => (Number.isFinite(t.positionSize) && (t.positionSize as number) > 0 ? (t.positionSize as number) : null);
  const mult = (t: Trade) => {
    const m = multipliers.get(String(t.accountId ?? ''));
    return m && m > 0 ? m : null;
  };
  const ref = members.find(t => known(t) !== null && mult(t) !== null);
  return members.map(t => {
    const own = known(t);
    if (own !== null) return own;
    const m = mult(t);
    return ref && m !== null ? (known(ref) as number) * (m / (mult(ref) as number)) : null;
  });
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

export function compareAccounts(
  trades: readonly Trade[],
  accounts: readonly (Pick<Account, 'id' | 'name'> & { copyMultiplier?: number })[] = [],
): AccountCompareSummary {
  const names = new Map(accounts.map(a => [String(a.id), a.name]));
  const multipliers = new Map(accounts.filter(a => Number.isFinite(a.copyMultiplier)).map(a => [String(a.id), a.copyMultiplier as number]));
  const list = executedTrades(trades);
  const groups = copyGroups(trades);
  const copied = new Set<Trade>();
  let copyGroupCount = 0;
  let comparable = 0;
  let gapSum = 0;
  let tickSum = 0;
  let tickGroups = 0;
  let overAlert = 0;
  let sizeMismatch = 0;
  let largest: CopySlippage | null = null;
  const shortfall = new Map<string, { sum: number; ticks: number; tickN: number; n: number }>();
  for (const g of groups) {
    if (g.members.length < 2) continue;
    copyGroupCount++;
    for (const m of g.members) copied.add(m);
    const sizes = memberSizes(g.members, multipliers);
    const usable = g.members
      .map((t, i) => ({ t, size: sizes[i] }))
      .filter((m): m is { t: Trade; size: number } => m.size !== null);
    const knownSizes = usable.map(m => m.size);
    if (knownSizes.length >= 2 && Math.max(...knownSizes) - Math.min(...knownSizes) > 1e-9) sizeMismatch++;
    if (usable.length < 2) continue;
    comparable++;
    const first = g.members[0];
    const instrument = (first.instrument || first.symbol || '').toUpperCase();
    const tick = tickValueUsd(instrument);
    const per = usable.map(m => ({ accountId: String(m.t.accountId ?? ''), size: m.size, perContract: (m.t.pnl || 0) / m.size }));
    const best = Math.max(...per.map(m => m.perContract));
    const gap = best - Math.min(...per.map(m => m.perContract));
    gapSum += gap;
    const gapTicks = tick ? gap / tick : null;
    if (gapTicks !== null) { tickSum += gapTicks; tickGroups++; if (gapTicks > SLIPPAGE_ALERT_TICKS + 1e-9) overAlert++; }
    for (const m of per) {
      const acc = shortfall.get(m.accountId) ?? { sum: 0, ticks: 0, tickN: 0, n: 0 };
      acc.sum += best - m.perContract;
      acc.n++;
      if (tick) { acc.ticks += (best - m.perContract) / tick; acc.tickN++; }
      shortfall.set(m.accountId, acc);
    }
    if (!largest || gap > largest.gapPerContract) {
      largest = {
        day: tradeDay(first),
        instrument,
        direction: first.direction,
        entryTime: hasEntryTime(first) ? entryMs(first) : undefined,
        gapPerContract: gap,
        gapTicks,
        members: per.map(m => ({ ...m, label: accountLabel(m.accountId, names) })).sort((a, b) => b.perContract - a.perContract),
      };
    }
  }

  let worstAccount: WorstSlippageAccount | null = null;
  for (const [accountId, acc] of shortfall) {
    const avg = acc.sum / acc.n;
    if (avg > 1e-9 && (!worstAccount || avg > worstAccount.avgPerContract)) {
      worstAccount = { accountId, label: accountLabel(accountId, names), avgPerContract: avg, avgTicks: acc.tickN ? acc.ticks / acc.tickN : null, copies: acc.n };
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

  return {
    rows,
    copyGroups: copyGroupCount,
    comparable,
    avgSlipPerContract: comparable ? gapSum / comparable : null,
    avgSlipTicks: tickGroups ? tickSum / tickGroups : null,
    worstAccount,
    overAlert,
    largest,
    sizeMismatch,
  };
}
