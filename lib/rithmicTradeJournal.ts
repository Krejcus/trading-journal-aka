/**
 * Záznam zavřeného obchodu z místní služby Rithmicu a jeho převod na obchod deníku (7. 12. 2026).
 *
 * Služba na Macu obchod jen POZORUJE (plnění, příkazy SL/TP a jejich posuny) a hotový záznam si drží na disku.
 * Přihlášená appka si záznamy vyzvedne a uloží do historie obchodů (`trades` + soukromá `trade_execution_history`)
 * přes funkci `save_rithmic_trade`. Nic z toho neautorizuje příkaz ani nevstupuje do bran služby (INV-UI-01/03).
 *
 * Soubor je sdílený službou i appkou: jen typy a čisté funkce, žádné čtení disku ani sítě.
 */
import type { TradeExecutionHistory } from './tradeExecutionHistory.js';
import type { TradeEntryOrder } from './journalEntryOrders.js';
import type { JournalProtectionEvent } from './tradovateJournalEvidence.js';
import { pointValueUsd } from '../services/futuresContractSpecs.js';

export interface RithmicTradeFill {
  id: string;
  orderId: string;
  at: number;
  side: 'Buy' | 'Sell';
  /** Kusy tohoto plnění, které patří k tomuto obchodu (při obratu pozice jen část plnění). */
  quantity: number;
  price: number;
  role: 'entry' | 'exit';
  /** Poplatek za tuto část plnění v USD; null = sazbu služba neznala. */
  fee: number | null;
}

export interface RithmicTradeProtection {
  orderId: string;
  at: number;
  kind: 'sl' | 'tp';
  operation: 'new' | 'modify' | 'cancel';
  price: number | null;
  quantity: number | null;
  /** Samostatně přidaná ochrana (ne noha vstupu s SL/TP). */
  standalone?: true;
  /** Druh (SL/TP) je jen odhad podle strany a typu příkazu zadaného jinde — neurčuje původní plán obchodu. */
  inferred?: true;
}

export interface RithmicTradeRecord {
  v: 1;
  /** Stálá identita obchodu: systém, účet, kontrakt a první plnění. */
  id: string;
  /** Pořadí v záznamu služby (kurzor appky). */
  seq: number;
  system: string;
  environment: 'demo' | 'live';
  /** Jméno účtu u Rithmicu (např. `LFE050-…-TEST012`). */
  account: string;
  /** Číslo účtu v trvalé tabulce služby (jen dohledání). */
  accountNumber: number;
  symbol: string;
  direction: 'Long' | 'Short';
  openedAt: number;
  closedAt: number;
  /** Vstoupené kusy celkem (včetně přikoupení) a největší současně držená pozice. */
  quantity: number;
  peakQuantity: number;
  entryPrice: number;
  exitPrice: number;
  /** Důvod zavření jen když je jistý (noha ochrany / vlastní zavření). */
  exitReason?: 'sl' | 'tp' | 'manual';
  /** Obchod kopírky: společný klíč leadera a kopií; `leader` = účet leadera. */
  group?: { id: string; leader: boolean };
  /** Ranní hotovost účtu v den obchodu (jen pro založení účtu v deníku). */
  cash?: number | null;
  fills: RithmicTradeFill[];
  protection: RithmicTradeProtection[];
  entryOrders: TradeEntryOrder[];
  gaps: Array<{ from: number; to: number | null }>;
  issues: string[];
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

/** Tvar záznamu ze služby (appka mu nevěří naslepo: starší nebo poškozený záznam se přeskočí). */
export function isRithmicTradeRecord(value: unknown): value is RithmicTradeRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  if (row.v !== 1 || !text(row.id, 300) || !Number.isSafeInteger(row.seq) || !text(row.system, 80) || !text(row.account, 120) || !text(row.symbol, 24)) return false;
  if (row.environment !== 'demo' && row.environment !== 'live') return false;
  if (row.direction !== 'Long' && row.direction !== 'Short') return false;
  if (![row.openedAt, row.closedAt, row.quantity, row.peakQuantity, row.entryPrice, row.exitPrice].every(finite)) return false;
  if ((row.closedAt as number) < (row.openedAt as number) || !((row.quantity as number) > 0)) return false;
  if (!Array.isArray(row.fills) || row.fills.length < 2 || row.fills.length > 400) return false;
  if (!Array.isArray(row.protection) || row.protection.length > 2000 || !Array.isArray(row.entryOrders) || !Array.isArray(row.gaps) || !Array.isArray(row.issues)) return false;
  for (const fill of row.fills as Array<Record<string, unknown>>) {
    if (!fill || !text(fill.id, 120) || !text(fill.orderId, 120) || !finite(fill.at) || !finite(fill.price) || !finite(fill.quantity) || !(fill.quantity > 0)) return false;
    if ((fill.side !== 'Buy' && fill.side !== 'Sell') || (fill.role !== 'entry' && fill.role !== 'exit')) return false;
    if (fill.fee !== null && !finite(fill.fee)) return false;
  }
  for (const event of row.protection as Array<Record<string, unknown>>) {
    if (!event || !text(event.orderId, 120) || !finite(event.at) || (event.kind !== 'sl' && event.kind !== 'tp')) return false;
    if (!['new', 'modify', 'cancel'].includes(event.operation as string)) return false;
    if (event.price !== null && !finite(event.price)) return false;
  }
  return true;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** SL/TP, který vznikl se vstupem (do 5 s od otevření), se bere jako původní plán obchodu. */
const ORIGINAL_PROTECTION_MS = 5_000;

export interface RithmicJournalTrade {
  recordId: string;
  system: string;
  account: string;
  environment: 'demo' | 'live';
  cash: number | null;
  instrument: string;
  direction: 'Long' | 'Short';
  /** Výsledek po poplatcích; když poplatky nejsou známé, hrubý výsledek (a `feesKnown: false`). */
  pnl: number;
  feesKnown: boolean;
  date: string;
  timestamp: number;
  /** Fakta obchodu do `trades.data` (bez soukromé historie plnění). */
  data: Record<string, unknown>;
  history: TradeExecutionHistory;
}

/**
 * Obchod deníku ze záznamu služby. `null` = kontrakt bez známé hodnoty bodu (výsledek v USD nejde spočítat) —
 * takový obchod se neukládá vůbec, nikdy s odhadem.
 */
export function rithmicJournalTrade(record: RithmicTradeRecord): RithmicJournalTrade | null {
  const pointValue = pointValueUsd(record.symbol);
  if (pointValue == null) return null;
  const sign = record.direction === 'Long' ? 1 : -1;
  const entries = record.fills.filter(fill => fill.role === 'entry');
  const exits = record.fills.filter(fill => fill.role === 'exit');
  const sum = (rows: readonly RithmicTradeFill[], pick: (fill: RithmicTradeFill) => number) => rows.reduce((total, fill) => total + pick(fill), 0);
  const inQty = sum(entries, fill => fill.quantity);
  const outQty = sum(exits, fill => fill.quantity);
  if (!(inQty > 0) || inQty !== outQty) return null;
  const grossPnl = round2((sum(exits, fill => fill.quantity * fill.price) - sum(entries, fill => fill.quantity * fill.price)) * sign * pointValue);
  const feesKnown = record.fills.every(fill => fill.fee !== null);
  const fees = feesKnown ? round2(sum(record.fills, fill => fill.fee ?? 0)) : null;
  const netPnl = fees === null ? null : round2(grossPnl - fees);
  const issues = [...new Set([...record.issues, ...(feesKnown ? [] : ['fees-unknown']), ...(record.gaps.length ? ['connection-gap'] : []),
    ...(record.protection.length ? [] : ['protection-history-unavailable'])])];
  const protection: JournalProtectionEvent[] = record.protection.map((event, index) => ({
    id: `${event.orderId}:${index}`, orderId: event.orderId, commandId: null, accountId: record.accountNumber, at: event.at, timeSource: 'broker',
    kind: event.kind, price: event.price, quantity: event.quantity,
    status: event.operation === 'cancel' ? 'cancelled' : 'confirmed', operation: event.operation,
    ...(event.standalone ? { source: 'standalone' as const } : {}),
  }));
  const original = record.protection.filter(event => event.operation === 'new' && event.price !== null && event.inferred !== true
    && event.at >= record.openedAt - ORIGINAL_PROTECTION_MS && event.at <= record.openedAt + ORIGINAL_PROTECTION_MS);
  const stopLoss = original.find(event => event.kind === 'sl')?.price ?? undefined;
  const takeProfit = original.find(event => event.kind === 'tp')?.price ?? undefined;
  const history: TradeExecutionHistory = {
    connectionId: `rithmic:${record.system}`,
    environment: record.environment,
    accountId: record.accountNumber,
    fills: record.fills.map(fill => ({
      id: fill.id, orderId: fill.orderId, accountId: record.accountNumber, contractId: 0, at: fill.at, timeSource: 'broker' as const,
      side: fill.side, quantity: fill.quantity, price: fill.price, fees: fill.fee, feeCurrencyId: null,
      role: fill.role, allocatedQuantity: fill.quantity,
    })),
    protection,
    ...(record.entryOrders.length ? { entryOrders: record.entryOrders } : {}),
    gaps: record.gaps,
    grossPnl, fees, netPnl,
    complete: issues.length === 0,
    issues,
    position: {
      id: record.id, status: 'closed', openedAt: record.openedAt, closedAt: record.closedAt,
      openQuantity: 0, peakQuantity: record.peakQuantity, observedThrough: record.closedAt,
    },
  };
  const durationMinutes = (record.closedAt - record.openedAt) / 60_000;
  const date = new Date(record.closedAt).toISOString();
  const entryDate = new Date(record.openedAt).toISOString();
  const pnl = netPnl ?? grossPnl;
  const instrument = record.symbol.replace(/[FGHJKMNQUVXZ]\d{1,2}$/, '');
  const data: Record<string, unknown> = {
    instrument, direction: record.direction, pnl,
    entryPrice: record.entryPrice, exitPrice: record.exitPrice,
    entryTime: record.openedAt, entryDate, timestamp: record.closedAt, date, exitDate: date,
    positionSize: record.quantity, durationMinutes, duration: `${Math.round(durationMinutes)}m`,
    groupId: record.group ? `rithmic:${record.system}:${record.group.id}` : null, isMaster: record.group?.leader === true,
    ...(stopLoss !== undefined ? { stopLoss } : {}), ...(takeProfit !== undefined ? { takeProfit } : {}),
    ...(record.exitReason ? { exitReason: record.exitReason } : {}),
    pnlEstimated: false, runUp: 0, drawdown: 0,
  };
  return {
    recordId: record.id, system: record.system, account: record.account, environment: record.environment,
    cash: finite(record.cash) && record.cash > 0 ? record.cash : null,
    instrument, direction: record.direction, pnl, feesKnown, date, timestamp: record.closedAt, data, history,
  };
}
