import type { RiskStatus } from '../services/rithmic/riskRules';
import { missingTradingMinutes, receiveTiming, resetTiming } from '../lib/liveFeedHealth';
// Obchodování přes místní proces Rithmicu (scripts/rithmic/devTradeServer.ts) pro obrazovku
// LiveTradingScreen: spojení, stav, cena a svíčky, karty obchodů a příkazy.
// Stav v prohlížeči slouží JEN k zobrazení — každý příkaz ověřuje místní proces (LocalExec).
// Žádné opakování: příkaz bez odpovědi končí „unknown" a nikdy se neposílá znovu.
import { mergeSeedCandles, patchSeedCandles } from '../lib/rithmicCandleSeed';
import { parseRithmicAlertFired, parseRithmicAlertWatchStatus, type RithmicAlertFired, type RithmicAlertWatchStatus } from '../lib/rithmicAlertWatch';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LiveTradingCopyEvent, LiveTradingMarketData } from '../components/LiveTradingScreen';
import type { LiveCandleFeed } from '../lib/liveCandleFeed';
import type { LiveChartPosition, LiveChartPositionSummary } from '../lib/liveChartPosition';
import { STOP_THROUGH_CLOSE_TICKS } from '../lib/liveChartPosition';
import type { LiveEntryPreviewDraft } from '../lib/leaderEntryPreview';
import type { LeaderEntryPlaceResult } from '../lib/leaderEntryPlace';
import type { LeaderOrderManageAction, LeaderOrderManageResult } from '../lib/leaderOrderManage';
import type { MarketCandle } from '../services/marketDataCalculations';
import type { LocalExecClose, LocalExecCommand, LocalExecOrderView, LocalExecState } from '../services/rithmic/localExec';
import type { CopierStatus } from '../services/rithmic/copier/rithmicCopier';
import type { BareLeaderTrade } from '../lib/manualBareClose';
import type { LiveBareLegIntent } from '../lib/liveBareLeg';
import type { LiveTicketScaleIn } from '../lib/liveScaleIn';
import { liveWorkingOrderView } from '../lib/liveWorkingOrderLines';
import { liveExtraOrdersKey, type LiveExtraOrders } from '../lib/liveExtraOrderLines';
import { RithmicPendingJournal, type PendingRithmicCommand } from '../lib/rithmicPendingJournal';
import { RithmicLocalConnection } from '../lib/rithmicLocalConnection';
import { createRithmicJournalSync, type RithmicJournalRunner } from '../services/rithmicTradeJournalSync';
import { parseRithmicRmsBudget, type RithmicRmsBudget } from '../lib/rithmicRmsBudget';
import { orderFlowLink, type OrderFlowSession } from '../lib/orderFlowLink';
import { liveChartFills, type LiveChartWorkingOrders } from './useLiveChartData';

/** Obrazovka chce číslo účtu „leadera"; u jednoho účtu jen formální. */
export const RITHMIC_SOLO_ACCOUNT = 1;
const RECONNECT_MS = 2_000;
const REPLY_TIMEOUT_MS = 15_000;
/** Bez zprávy od procesu déle než tohle = data jsou stará (tep chodí každou sekundu). */
const BEAT_TIMEOUT_MS = 4_000;
/** Měření příkazu: po tak dlouhé době bez čáry se pošle i neúplné (čára = null). */
const COMMAND_MEASURE_MAX_MS = 30_000;
interface PendingCommandMeasure {
  label: string;
  done: (state: LocalExecState) => boolean;
  startedAt: number;
  claimed?: boolean;
  replied?: boolean;
  ok?: boolean;
  replyMs?: number;
  serverMs?: number;
  lineMs?: number;
}

interface Bar { time: number; open: number; high: number; low: number; close: number; volume?: number }
type Limits = import('../services/rithmic/rithmicQuantityLimits').RithmicQuantityLimits;
/** Nouzové zastavení stálého obchodu, jak ho hlásí služba (jen zobrazení — rozhoduje vždy služba). */
export interface RithmicTradingHalt { halted: boolean; generation: number; reason: string | null }
const parseHalt = (raw: unknown): RithmicTradingHalt | null => {
  const value = raw as Partial<RithmicTradingHalt> | null;
  return value && typeof value.halted === 'boolean' && typeof value.generation === 'number' ? { halted: value.halted, generation: value.generation, reason: typeof value.reason === 'string' ? value.reason : null } : null;
};
/** Účet přihlášení, jak ho posílá služba (§26/§27, jen zobrazení v liště). */
/**
 * Účet přihlášení, jak ho posílá služba. Peníze (3. 12. 2026) jsou JEN zobrazení (INV-UI-01/03): poplatky dne,
 * hotovost bez pozice, hranice likvidace (MLL) a denní limit (DLL) z Rithmicu; chybí = starší služba nebo neznámé.
 */
export interface RithmicServiceAccountInfo {
  name: string; closedPnl: number | null; problem: string | null;
  fees?: number | null; cash?: number | null; minBalance?: number | null; lossLimit?: number | null;
  /** Stav účtu u RMS z posledního čtení limitů (jen zobrazení); chybí = služba ho nečetla. */
  rmsStatus?: string | null;
}
const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const parseNames = (raw: unknown): string[] => (Array.isArray(raw) ? raw : []).filter((item): item is string => typeof item === 'string');
const parseAccounts = (raw: unknown): RithmicServiceAccountInfo[] => (Array.isArray(raw) ? raw : [])
  .filter((item): item is Record<string, unknown> & { name: string } => !!item && typeof (item as { name?: unknown }).name === 'string')
  .map((item) => ({
    name: item.name, closedPnl: finite(item.closedPnl), problem: typeof item.problem === 'string' ? item.problem : null,
    ...('fees' in item ? { fees: finite(item.fees) } : {}),
    ...('cash' in item ? { cash: finite(item.cash) } : {}),
    ...('minBalance' in item ? { minBalance: finite(item.minBalance) } : {}),
    ...('lossLimit' in item ? { lossLimit: finite(item.lossLimit) } : {}),
    ...(typeof item.rmsStatus === 'string' && item.rmsStatus.trim() ? { rmsStatus: item.rmsStatus.trim().slice(0, 40) } : {}),
  }));
/** Účet, který si obsluha vybrala v liště (po zařízení a systému) — jen zobrazení; služba pohled ověří a příkaz znovu. */
const viewStorageKey = (system: string) => `at:rithmic:view:${system}`;
const readStoredView = (system: string): string | null => { try { return window.localStorage.getItem(viewStorageKey(system)); } catch { return null; } };
const storeView = (system: string, account: string | null): void => { try { if (account) window.localStorage.setItem(viewStorageKey(system), account); else window.localStorage.removeItem(viewStorageKey(system)); } catch { /* jen pohodlí */ } };
interface Hello { rmsBudget?: unknown; /** Služba umí pohled na jiný účet (všechny účty přihlášení). */ views?: boolean; accounts?: unknown; defaultAccount?: string | null; defaultChoices?: unknown; maintenancePid?: number; alwaysTrading?: boolean; tradingHalt?: unknown; tradingBlocked?: string | null; closeBlocked?: string | null; account?: string; closeOnly?: boolean; limits?: Limits | null; readOnly?: boolean; /** Služba posílá příkazy na SKUTEČNÝ účet (souhlas vydaný člověkem). */ live?: boolean; feed?: boolean; system: string; symbol: string; tickSize: number; pointValue: number | null; price: number | null; bars: Bar[] }
export interface Reply { ok: boolean; sent?: boolean | 'unknown'; error?: string; result?: unknown; /** Broker zápis doloženě odmítl (stav beze změny). */ brokerRejected?: true; /** Čas příkazu ve službě (jen měření). */ serverMs?: number }
export type RithmicLocalLinkState = 'off' | 'connecting' | 'open' | 'closed';

export interface RithmicLocalTradingOptions {
  /** Adresa místního procesu včetně tokenu; null = cesta vypnutá (žádné spojení). */
  url: string | null;
  /** Spojení se drží jen dokud je true (otevřená záložka Graf). */
  enabled: boolean;
  /** Spárované zařízení (telefon): odkud vzít klíč zařízení pro přihlášení ke službě. Na PC se nepoužívá. */
  auth?: (() => Promise<string | null> | string | null) | null;
  /** Jen pro měření klik → čára na zkušební stránce. */
  onMeasure?: (label: string, done: (state: LocalExecState) => boolean) => void;
}

const candle = (bar: Bar): MarketCandle => ({ time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume ?? 0 });
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** Zdroj živé svíčky a ceny pro graf: drží poslední data z místního procesu. Jen zobrazení. */
function createFeed() {
  const listeners = new Set<() => void>();
  let forming: MarketCandle | null = null;
  let last: number | null = null;
  const feed: LiveCandleFeed = {
    carriesVolume: true,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    current: () => forming,
    lastPrice: () => last,
    contractMatchesData: () => true,
  };
  return {
    feed,
    reset() { resetTiming(); forming = null; last = null; for (const listener of [...listeners]) listener(); },
    push(price: number | null, bar: MarketCandle | null) {
      last = price;
      if (bar) forming = bar;
      for (const listener of [...listeners]) listener();
    },
  };
}

/**
 * Poslední příkaz s NEZNÁMÝM výsledkem (spojení spadlo nebo proces neodpověděl). Drží se mimo
 * komponentu, aby varování přežilo odchod ze záložky i obnovu spojení — dokud ho uživatel nezavře.
 */
export interface RithmicUncertainCommand { id: string; at: number; label: string; reason: string; confirmed?: boolean }
const NO_UNCERTAIN: readonly RithmicUncertainCommand[] = [];
// Vlastní výstupní Market částečného zavření (značka ui-red-) pracuje jen zlomek sekundy — není to cizí příkaz (jen zobrazení).
// Skrývá se ale jen krátce a jen dokud služba není zablokovaná: výstup, který visí, musí být vidět (jinak by služba
// odmítala příkazy kvůli příkazu, který obrazovka neukazuje).
const OWN_EXIT_HIDE_MS = 3_000;
const ownExitSeen = new Map<string, number>();
const hideOwnExit = (order: { orderId: string; tag?: string; orderType?: string }, blocked: string | null | undefined): boolean => {
  if (!isOwnExit(order)) return false;
  const now = Date.now();
  if (ownExitSeen.size > 50) for (const [id, at] of ownExitSeen) if (now - at > 60_000) ownExitSeen.delete(id);
  const seen = ownExitSeen.get(order.orderId) ?? now;
  ownExitSeen.set(order.orderId, seen);
  return !blocked && now - seen < OWN_EXIT_HIDE_MS;
};
const isOwnExit = (order: { tag?: string; orderType?: string }): boolean => order.orderType === 'Market' && (order.tag?.startsWith('ui-red-') === true || order.tag?.startsWith('ui-cut-') === true);
const COMMAND_LABEL: Record<LocalExecCommand['op'], string> = { 'move-legs': 'Posun SL/TP', protect: 'Přidání SL/TP', 'protect-pair': 'Přidání SL a TP', 'replace-entry': 'Změna čekajícího vstupu', entry: 'Vstup', move: 'Posun SL/TP', cancel: 'Zrušení příkazu', flatten: 'Zavření pozice', reduce: 'Částečné zavření', ack: 'Potvrzení incidentu' };

/**
 * Odpověď služby na zavření pozice. `ok: true` znamená jen „služba doběhla" — výsledek zavření nese
 * `result.status`: odmítnuté ani nejisté zavření se NESMÍ tvářit jako hotové.
 */
export function rithmicFlattenReply(reply: Reply): Reply {
  if (!reply.ok) return reply;
  const result = (reply.result ?? {}) as { status?: unknown; reason?: unknown };
  const reason = typeof result.reason === 'string' ? result.reason : null;
  if (result.status === 'submitted' || result.status === 'already-flat') return reply;
  if (result.status === 'rejected') return { ok: false, sent: false, error: reason ?? 'Rithmic zavření pozice odmítl.' };
  return { ok: false, sent: 'unknown', error: reason ?? 'Výsledek zavření není znám — ověř stav.' };
}

export { STOP_THROUGH_CLOSE_TICKS };

/**
 * Posun SL, který se nedá provést, protože trh už je za novou cenou (11. 12. 2026, Filip: „posunu SL na BE a cena tam
 * dojede dřív“). Obsluha tím chtěla ven na té ceně — profi platformy pozici v tu chvíli zavřou. Vrací důvod, nebo null.
 * - Služba posun odmítla před odesláním (strana trhu / přímo na trhu) nebo ho doloženě odmítl broker (NOT_MODIFIED):
 *   jen když je nová cena nejvýš `STOP_THROUGH_CLOSE_TICKS` za poslední cenou (dál je to spíš omyl tahu).
 * - Část noh se při posunu vyplnila (`triggered`) a zbytek se neposunul (`notMoved`): pozice je zčásti venku a zbytek
 *   drží starý SL → zavřít zbytek.
 * Čistá funkce (testovatelná); zavření posílá volající stejně jako tlačítko Zavřít (kopírka ho přenese na followery).
 */
export function stopMoveExitReason(reply: Reply, input: { newPrice: number; lastPrice: number | null; tickSize: number | null; net: number }): string | null {
  if (input.net === 0 || input.lastPrice === null || !input.tickSize || input.tickSize <= 0) return null;
  // Long: nový SL na trhu nebo nad ním, short: na trhu nebo pod ním — a nejvýš pár ticků (dál je to spíš omyl tahu).
  // Platí i pro vyplněnou část: povolení SL (tah od trhu), při kterém se noha náhodou spustila, záměr „ven“ není.
  const beyond = input.net > 0 ? input.newPrice - input.lastPrice : input.lastPrice - input.newPrice;
  if (beyond < -1e-9 || beyond / input.tickSize > STOP_THROUGH_CLOSE_TICKS + 1e-9) return null;
  if (reply.ok) {
    const result = (reply.result ?? {}) as { triggered?: unknown; notMoved?: unknown };
    const triggered = Array.isArray(result.triggered) ? result.triggered.length : 0;
    const notMoved = Array.isArray(result.notMoved) ? result.notMoved.length : 0;
    return triggered > 0 && notMoved > 0 ? 'část SL se při posunu vyplnila, zbytek drží starý SL' : null;
  }
  if (reply.sent !== false) return null;
  const through = reply.brokerRejected === true || /špatné straně trhu|příliš blízko trhu|za novou cenu ochrany/.test(reply.error ?? '');
  return through ? 'trh je už za novou cenou SL' : null;
}

/** Pracující nohy pozice podle role a která z nich se kreslí jako čára. Čistá funkce, jen zobrazení. */
/** Nohy do tolika ticků od hlavní čáry SL / TP se kreslí a posouvají s ní (skluz Marketu při přikoupení). */
export const UNIFIED_LINE_TICKS = 4;

export function rithmicLegView(orders: readonly LocalExecOrderView[], net: number) {
  const working = (role: 'stop' | 'target') => orders.filter((order) => order.role === role && order.status === 'working' && order.price !== undefined);
  const stops = working('stop');
  const targets = working('target');
  const long = net >= 0;
  const pick = (list: LocalExecOrderView[], highest: boolean) => list.reduce<LocalExecOrderView | null>((best, order) => (!best || (highest ? order.price! > best.price! : order.price! < best.price!) ? order : best), null);
  // Fallback na nepotvrzenou nohu, ať čára nezmizí během změny.
  const any = (role: 'stop' | 'target') => orders.find((order) => order.role === role) ?? null;
  const stop = pick(stops, long) ?? any('stop');
  const target = pick(targets, !long) ?? any('target');
  // Nohy JEDNOHO vstupu vyplněného po částech (Rithmic zakládá sadu SL/TP ke každému vyplnění, ceny se liší o tick
  // skluzu) nejsou „různé ochrany části pozice" — počítá se jedna cena za vstup (Filip 8. 12. 2026: karta otravovala).
  const prices = (list: LocalExecOrderView[]) => {
    const perEntry = new Map<string, number>();
    for (const order of list) {
      const key = order.entryId ?? order.orderId;
      const seen = perEntry.get(key);
      perEntry.set(key, seen === undefined ? order.price! : Math.min(seen, order.price!));
    }
    return [...new Set(perEntry.values())].sort((a, b) => a - b);
  };
  const note = [prices(stops).length > 1 ? `SL má ${prices(stops).length} ceny (${prices(stops).map((value) => value.toFixed(2)).join(' / ')})` : null,
    prices(targets).length > 1 ? `TP má ${prices(targets).length} ceny (${prices(targets).map((value) => value.toFixed(2)).join(' / ')})` : null].filter(Boolean).join(', ') || null;
  return { stops, targets, stop, target, note };
}

interface Seen { net: number; avg: number | null; entries: Map<string, LocalExecOrderView>; stop: number | null; target: number | null; close?: LocalExecClose | null; at?: number }

/** Karta zavření bez výsledku: hook ji podrží, jestli služba vzápětí nedodá výsledek z vyplnění. */
export const RITHMIC_PLAIN_EXIT_ID = 'exit-plain:';

/** Karty obchodů ze dvou po sobě jdoucích stavů. Čistá funkce; důvod zavření se neodhaduje. */
export function rithmicTradeEvents(before: Seen, now: Seen, context: { symbol: string; lastPrice: number | null; pointValue: number; at: number }): LiveTradingCopyEvent[] {
  const out: LiveTradingCopyEvent[] = [];
  const add = (event: Record<string, unknown>) => out.push({ id: `${context.at}-${out.length}-${Math.random().toString(36).slice(2, 6)}`, at: context.at, symbol: context.symbol, followers: 0, ...event } as unknown as LiveTradingCopyEvent);
  const sideOf = (net: number) => (net > 0 ? 'Long' : 'Short');
  const orderSide = (order: LocalExecOrderView) => (order.side === 'Buy' ? 'Long' : 'Short');
  for (const [id, order] of now.entries) {
    if (!before.entries.has(id)) add({ kind: 'order-placed', side: orderSide(order), quantity: order.quantity, price: order.price, ...(order.plannedStop !== undefined ? { stopPrice: order.plannedStop } : {}), ...(order.plannedTarget !== undefined ? { targetPrice: order.plannedTarget } : {}) });
  }
  for (const [id, order] of before.entries) {
    if (!now.entries.has(id) && now.net === before.net) add({ kind: 'order-canceled', side: orderSide(order), quantity: order.quantity });
  }
  const fresh = now.close && now.close.id !== before.close?.id && now.close.symbol === context.symbol ? now.close : null;
  const closeEvent = (close: LocalExecClose) => ({
    id: `exit:${close.id}`, at: context.at, symbol: context.symbol, followers: 0, kind: 'exit', side: close.side === 'long' ? 'Long' : 'Short',
    quantity: close.quantity, price: close.exitAvg, pnlUsd: Math.round(close.pointsTotal * context.pointValue * 100) / 100,
    ...(close.reason ? { exitReason: close.reason } : {}),
  }) as unknown as LiveTradingCopyEvent;
  const same = Math.sign(now.net) === Math.sign(before.net);
  if (before.net === 0 && now.net !== 0) add({ kind: 'entry', side: sideOf(now.net), quantity: Math.abs(now.net) });
  else if (before.net !== 0 && now.net === 0) {
    // Výsledek a důvod dodává služba z vyplnění brokera (`closes`). Zpráva o pozici a zpráva o vyplnění
    // jdou jiným spojením, pořadí není dané: přišel-li výsledek dřív, karta už je venku; nepřišel-li
    // ještě, jde ven karta bez výsledku s odkladem (hook ji zahodí, když výsledek dorazí).
    if (fresh) out.push(closeEvent(fresh));
    else if (!(now.close && now.at !== undefined && now.at - now.close.at < 5_000)) {
      add({ kind: 'exit', side: sideOf(before.net), quantity: Math.abs(before.net) });
      (out[out.length - 1] as { id: string }).id = `${RITHMIC_PLAIN_EXIT_ID}${out[out.length - 1].id}`;
    }
  } else if (fresh) {
    out.push(closeEvent(fresh));
  } else if (same && Math.abs(now.net) > Math.abs(before.net)) add({ kind: 'scale-in', side: sideOf(now.net), quantity: Math.abs(now.net) });
  else if (same && Math.abs(now.net) < Math.abs(before.net)) add({ kind: 'scale-out', side: sideOf(now.net), quantity: Math.abs(now.net) });
  if (now.net !== 0) {
    const level = (price: number) => (now.avg !== null ? (price - now.avg) * now.net * context.pointValue : undefined);
    if (now.stop !== null && now.target !== null && (before.stop === null || before.target === null)) add({ kind: 'bracket-placed', side: sideOf(now.net), quantity: Math.abs(now.net), stopPrice: now.stop, targetPrice: now.target });
    else {
      if (now.stop !== null && before.stop !== null && now.stop !== before.stop) add({ kind: 'sl-moved', side: sideOf(now.net), quantity: Math.abs(now.net), price: now.stop, levelPnlUsd: level(now.stop) });
      if (now.target !== null && before.target !== null && now.target !== before.target) add({ kind: 'tp-moved', side: sideOf(now.net), quantity: Math.abs(now.net), price: now.target, levelPnlUsd: level(now.target) });
    }
  }
  return out;
}

export function useRithmicLocalTrading({ url, enabled, onMeasure, auth = null }: RithmicLocalTradingOptions) {
  const candleScopeRef = useRef<string | null>(null);
  /** Služba zařízení odmítla (nespárované / odvolané) — obrazovka nabídne nové spárování. */
  const [authFailed, setAuthFailed] = useState<string | null>(null);
  const [hello, setHello] = useState<Hello | null>(null);
  const helloRef = useRef<Hello | null>(null);
  /** Účty přihlášení ze služby (lišta LIVE). */
  const [serviceAccounts, setServiceAccounts] = useState<RithmicServiceAccountInfo[]>([]);
  /** Účty, ze kterých má člověk vybrat výchozí (služba za zmizelý účet sama nevybrala); prázdné = neptat se. */
  const [defaultChoices, setDefaultChoices] = useState<string[]>([]);
  const [tradingHalt, setTradingHalt] = useState<RithmicTradingHalt | null>(null);
  const [tradingBlocked, setTradingBlocked] = useState<string | null>(null);
  const [closeBlocked, setCloseBlocked] = useState<string | null>(null);
  /** Týdenní rozpočet dotazů RMS — jen zobrazení; null = starší služba ho neposílá. */
  const [rmsBudget, setRmsBudget] = useState<RithmicRmsBudget | null>(null);
  const [state, setState] = useState<LocalExecState | null>(null);
  const [price, setPrice] = useState<number | null>(null);
  const [link, setLink] = useState<RithmicLocalLinkState>(url ? 'connecting' : 'off');
  const [candles, setCandles] = useState<MarketCandle[]>([]);
  const [capturedAt, setCapturedAt] = useState(0);
  /** Proces žije (tep) a jeho spojení pro ceny taky. Čerstvost se nikdy nevyrábí v prohlížeči. */
  const [limits, setLimits] = useState<Limits | null>(null);
  /** Realizovaný P&L účtu z PnL streamu Rithmicu — JEN zobrazení (lišta grafu), nikdy brána ani limit. */
  const [closedPnl, setClosedPnl] = useState<number | null | undefined>(undefined);
  // Poplatky dne účtu pohledu z tepu (jen zobrazení); undefined = služba je neposílá.
  const [closedFees, setClosedFees] = useState<number | null | undefined>(undefined);
  // Kopírka ve službě (29. 11. 2026): stav jen pro zobrazení a pro rozhodnutí, ZDA nabídnout zapnutí — rozhoduje služba.
  // Řazení podle startu služby a pořadí (INV-FRESH-02); `copierAt` = kdy přišel (čerstvost 15 s, INV-FRESH-03).
  const [copier, setCopier] = useState<{ status: CopierStatus; at: number } | null>(null);
  // Pravidla dne (záložka Risk, 14. 12. 2026): stav ze služby JEN pro zobrazení (INV-UI-03) — rozhoduje služba.
  // `at` = kdy přišel; starší než 15 s appka ukáže jako neznámý stav, nic se podle něj nepovoluje.
  const [risk, setRisk] = useState<{ status: RiskStatus; at: number } | null>(null);
  const acceptCopier = useCallback((status: CopierStatus) => {
    // Starší stav se zahodí CELÝ — ani jeho čas neprodlouží čerstvost (Codex).
    // Stejné `seq` (heartbeat bez změny) se bere jen s novějším časem služby (Codex).
    setCopier((prev) => (prev && (status.startedAt < prev.status.startedAt || (status.startedAt === prev.status.startedAt && (status.seq < prev.status.seq || (status.seq === prev.status.seq && status.at <= prev.status.at)))) ? prev : { status, at: Date.now() }));
  }, []);
  // Hlídání upozornění na cenu ve službě (jen oznámení). null = služba ho neumí (starší verze) nebo není spojení.
  const [alertWatch, setAlertWatch] = useState<RithmicAlertWatchStatus | null>(null);
  const [feedLive, setFeedLive] = useState(false);
  /** Identita procesu (systém, režim, kontrakt) potvrzená v TÉTO relaci spojení. */
  const [helloFresh, setHelloFresh] = useState(false);
  const lastMarketAt = useRef(0);
  const [events, setEvents] = useState<LiveTradingCopyEvent[]>([]);
  const seen = useRef<Seen | null>(null);
  const plainExitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [heldEntry, setHeldEntry] = useState<LocalExecOrderView | null>(null);
  /** Poslední cena a svíčka čekající na zápis do stavu obrazovky (graf je dostává hned, mimo React). */
  const uiTick = useRef<{ price: number | null; bar: MarketCandle | null; dirty: boolean; timer: ReturnType<typeof setTimeout> | null }>({ price: null, bar: null, dirty: false, timer: null });
  const capturedSetAt = useRef(0);
  /**
   * `final` = svíčka právě skončila (přišla další minuta). Pole svíček se mění JEN při nové nebo dokončené svíčce:
   * každá změna pole přiměje graf znovu zpracovat celou historii a indikátory (tisíce svíček) — při změně 10× za
   * sekundu se graf trhal a při tažení problikával (17. 11. 2026). Rozpracovanou svíčku graf dostává přímo z proudu cen.
   */
  const flushUiTick = useCallback((final = false) => {
    const ui = uiTick.current;
    if (ui.timer !== null) { clearTimeout(ui.timer); ui.timer = null; }
    if (!ui.dirty) return;
    ui.dirty = false;
    const bar = ui.bar;
    if (ui.price !== null) setPrice(ui.price);
    // Čas posledních dat slouží jen k poznání zastaralosti — stačí jednou za sekundu.
    if (lastMarketAt.current - capturedSetAt.current >= 1_000) { capturedSetAt.current = lastMarketAt.current; setCapturedAt(lastMarketAt.current); }
    if (bar) setCandles((current) => {
      const last = current[current.length - 1];
      if (!last || last.time < bar.time) return [...current, bar];
      if (last.time === bar.time) return final ? [...current.slice(0, -1), bar] : current;
      return current;
    });
  }, []);
  const connectionRef = useRef<RithmicLocalConnection | null>(null);
  /** Proces mlčí déle než BEAT_TIMEOUT_MS (tep chodí každou sekundu). */
  const [silent, setSilent] = useState(false);
  const [uncertain, setUncertain] = useState<readonly RithmicUncertainCommand[]>(NO_UNCERTAIN);
  const journalRef = useRef<RithmicPendingJournal | null>(null);
  const addUncertain = useCallback((next: RithmicUncertainCommand) => {
    setUncertain(current => [...current.filter(item => item.id !== next.id), next]);
  }, []);
  const clearUncertain = () => {
    if (!journalRef.current) return;
    try {
      for (const item of uncertain) journalRef.current.remove(item.id);
      setUncertain(NO_UNCERTAIN);
    } catch { /* Keep the warning if durable acknowledgement failed. */ }
  };
  const stateRef = useRef<LocalExecState | null>(null);
  const sameLineRef = useRef<(a: number | undefined, b: number | undefined) => boolean>((a, b) => a !== undefined && a === b);
  const priceRef = useRef<number | null>(null);
  const symbolRef = useRef('');
  const measureRef = useRef(onMeasure);
  measureRef.current = onMeasure;
  const pendingMeasuresRef = useRef<PendingCommandMeasure[]>([]);
  /** Hotové měření (odpověď i stav, nebo odmítnutí / vypršení) → službě do výpisu a pryč ze seznamu. */
  const settleMeasures = useCallback((now: number) => {
    const keep: PendingCommandMeasure[] = [];
    for (const item of pendingMeasuresRef.current) {
      const expired = now - item.startedAt > COMMAND_MEASURE_MAX_MS;
      const failed = item.replied === true && item.ok === false;
      if (expired && item.claimed !== true) continue; // měření bez odeslaného příkazu (odmítnuto ještě v appce)
      if ((item.replied === true && item.lineMs !== undefined) || failed || expired) {
        connectionRef.current?.sendCommandMetric({ label: item.label, replyMs: item.replyMs ?? null, serverMs: item.serverMs ?? null, lineMs: item.lineMs ?? null, ok: item.ok === true });
      } else keep.push(item);
    }
    pendingMeasuresRef.current = keep;
  }, []);
  const feedBox = useMemo(createFeed, []);

  useEffect(() => {
    if (!url || !enabled) { setLink(url ? 'closed' : 'off'); return undefined; }
    // Jádro spojení (obnova, lhůty, nejisté příkazy, zahazování starého socketu) žije v `RithmicLocalConnection`.
    let journal: RithmicPendingJournal | null = null;
    /** Holé Markety, které právě čekají na odpověď služby (ne nejisté) — jen v paměti této relace. */
    const quickInFlight = new Set<string>();
    let sessionScope = '';
    /** Pro které `hello` už order flow zná schopnosti služby (druhé hello s historií odběr neruší). */
    let orderFlowHelloScope = '';
    /** Order flow tohoto spojení (jen zobrazení); jiné současné spojení appky do něj nemluví. */
    let orderFlow: OrderFlowSession | null = null;
    let recoveryGeneration = 0;
    let identity: Hello | null = null;
    /** Vyzvedávání zavřených obchodů pro deník (jedno na spojení a systém). */
    let tradeJournal: { system: string; runner: RithmicJournalRunner } | null = null;
    function lookupPending(item: PendingRithmicCommand, info: Hello) {
      const generation = recoveryGeneration;
      if (!info.account) return;
      if (item.op === 'cancel' ? !item.orderId : !item.clientId || !['entry', 'replace-entry'].includes(item.op)) return;
      void connection.send({ op: 'lookup', account: info.account, symbol: info.symbol, originalOp: item.op, clientId: item.clientId, orderId: item.orderId }).then(reply => {
        if (generation !== recoveryGeneration || !reply.ok || !reply.result || !journal?.list().some(x => x.id === item.id)) return;
        const order = reply.result as { status: string; orderId: string; filled: number; quantity: number };
        const status: Record<string, string> = { working: 'čeká', canceled: 'zrušen', filled: 'vyplněn', rejected: 'odmítnut', pending: 'přijat' };
        const label = COMMAND_LABEL[item.op as LocalExecCommand['op']] ?? item.op;
        journal?.remove(item.id);
        addUncertain({ ...item, label, confirmed: true, reason: `Příkaz ${order.orderId}: ${status[order.status] ?? order.status}, vyplněno ${order.filled}/${order.quantity}.` });
      }).catch(() => { /* Keep the item for verification. */ });
    }
    const connection = new RithmicLocalConnection({
      url,
      ...(auth ? { auth } : {}),
      reconnectMs: RECONNECT_MS, replyTimeoutMs: REPLY_TIMEOUT_MS, beatTimeoutMs: BEAT_TIMEOUT_MS, newId,
      handlers: {
        beforeSend: (id, command) => {
          if (!journal) throw new Error('Účet není potvrzený nebo místní úložiště není dostupné.');
          // Rychlá řada holých Marketů z lišty (26. 11. 2026): další smí odejít, i když předchozí ještě ČEKÁ na odpověď
          // služby. Jakýkoli příkaz s nejistým výsledkem (nebo jiný druh příkazu na cestě) další vstup dál zastaví.
          const quick = command.op === 'entry' && command.orderType === 'Market' && command.stopPrice === undefined && command.targetPrice === undefined;
          const waitingRows = journal.list();
          if ((command.op === 'entry' || command.op === 'replace-entry') && waitingRows.length > 0
            && !(quick && waitingRows.every(row => quickInFlight.has(row.id)))) throw new Error('Ověř předchozí příkaz u brokera.');
          if (quick) quickInFlight.add(id);
          journal.put({ id, op: command.op, at: Date.now(),
            ...(typeof command.clientId === 'string' ? { clientId: command.clientId } : {}),
            ...(command.op === 'cancel' && typeof command.orderId === 'string' ? { orderId: command.orderId } : {}) });
        },
        onCertain: id => { quickInFlight.delete(id); journal?.remove(id); },
        onLink: (next) => { if (next === 'open') setAuthFailed(null); setLink(next); },
        onAuthFailed: setAuthFailed,
        onUncertain: item => {
          quickInFlight.delete(item.id);
          addUncertain({ ...item, label: COMMAND_LABEL[item.op as LocalExecCommand['op']] ?? item.op });
          if (!connection.isOpen() || !identity) return;
          try {
            const saved = journal?.list().find(row => row.id === item.id);
            if (saved) lookupPending(saved, identity);
          } catch { /* The existing warning remains visible. */ }
        },
        // Konec relace (výpadek i odchod ze záložky): nic ze staré relace se nesmí tvářit jako živé.
        // Příkazy smí odejít až po novém `hello` + `state` z nového spojení.
        onSessionReset: () => {
          setAlertWatch(null);
          // Stav zastavení ze staré relace nesmí žít dál (povolení až po novém hello — critic 29. 11., P3-1).
          setTradingHalt(null);
          setTradingBlocked(null);
          setCloseBlocked(null);
          const ui = uiTick.current;
          if (ui.timer !== null) clearTimeout(ui.timer);
          uiTick.current = { price: null, bar: null, dirty: false, timer: null };
          identity = null;
          tradeJournal?.runner.dispose();
          tradeJournal = null;
          journalRef.current = journal = null;
          sessionScope = '';
          recoveryGeneration++;
          seen.current = null;
          stateRef.current = null;
          lastMarketAt.current = 0;
          setHelloFresh(false);
          setLimits(null);
          setClosedPnl(undefined);
          priceRef.current = null;
          feedBox.reset();
          orderFlowHelloScope = '';
          orderFlow?.sessionReset();
          setFeedLive(false);
          setSilent(false);
          setPrice(null);
          setState(null);
        },
        // Hlídač tepu: proces mlčí → cena je stará a stojí vstupy, posuny i rušení. Zavření pozice
        // (brzda) se zkusit smí vždy — skončí nejhůř „unknown".
        onSilent: (quiet) => {
          if (quiet) setFeedLive(false);
          setSilent(quiet);
        },
        onMessage: (message) => {
          if (message.type === 'hello') {
            const info = message as unknown as Hello;
            identity = info;
            symbolRef.current = info.symbol;
            const scope = JSON.stringify([info.system, info.account, info.symbol]);
            // Svíčky a order flow patří trhu, ne účtu: přepnutí účtu pohledu je nepřekreslí (§27 bod 8).
            const marketScope = JSON.stringify([info.system, info.symbol]);
            helloRef.current = info;
            setServiceAccounts(parseAccounts(info.accounts));
            setDefaultChoices(parseNames(info.defaultChoices));
            // Vybraný účet z minula: služba ho ukáže, jen když ho obsluhuje (jinak zůstane výchozí účet).
            const wanted = info.views === true ? readStoredView(info.system) : null;
            if (wanted && wanted !== info.account && parseAccounts(info.accounts).some((item) => item.name === wanted)) connectionRef.current?.sendView(wanted);
            if (scope !== sessionScope) {
              // Jiný účet (nebo systém/kontrakt): stav předchozího se nesmí ukazovat ani na chvíli pod novou identitou —
              // vlastní stav pošle služba hned za `hello` (critic 2. kolo, P3-2).
              if (sessionScope !== '') { stateRef.current = null; setState(null); }
              // Události obchodu se počítají jen v rámci jednoho účtu: po připojení služba ohlásí výchozí účet
              // (flat) a hned přepne na uložený účet pohledu (v pozici) — rozdíl by vypadal jako nové vyplnění
              // („Vstup vyplněn“ po každém návratu do appky, Filip 8. 12. 2026). První stav nového účtu je výchozí.
              seen.current = null;
              sessionScope = scope;
              recoveryGeneration++;
              journal = null;
              setUncertain(NO_UNCERTAIN);
              try {
                if (info.account) journal = new RithmicPendingJournal(window.localStorage, info.system, info.account, info.symbol);
                journalRef.current = journal;
                for (const item of journal?.list() ?? []) {
                  const label = COMMAND_LABEL[item.op as LocalExecCommand['op']] ?? item.op;
                  addUncertain({ ...item, label, reason: 'Chybí potvrzení výsledku' });
                  lookupPending(item, info);
                }
              } catch { journalRef.current = journal = null; }
            }
            setHelloFresh(true);
            if (info.feed === true && info.price !== null) {
              lastMarketAt.current = Date.now();
              setCapturedAt(lastMarketAt.current);
            }
            setFeedLive(info.feed === true && info.price !== null);
            setHello(info);
            setLimits(info.limits ?? null);
            setTradingHalt(parseHalt(info.tradingHalt));
            setTradingBlocked(typeof info.tradingBlocked === 'string' ? info.tradingBlocked : null);
            setCloseBlocked(typeof info.closeBlocked === 'string' ? info.closeBlocked : null);
            setRmsBudget(parseRithmicRmsBudget(info.rmsBudget));
            const bars = info.bars.map(candle);
            // Stejný zdroj → spojit se stávajícími svíčkami (po návratu do appky graf nepřeskočí); jiný → nahradit.
            const sameSource = candleScopeRef.current === marketScope;
            candleScopeRef.current = marketScope;
            // Přepnutí účtu posílá identitu bez svíček: graf zůstává, žádná umělá svíčka (critic 2. kolo, P3-3).
            if (!(sameSource && !bars.length)) {
              // Graf potřebuje aspoň jednu svíčku; testovací trh často stojí.
              if (!bars.length && typeof info.price === 'number') bars.push({ time: Math.floor(Date.now() / 60_000) * 60, open: info.price, high: info.price, low: info.price, close: info.price, volume: 0 });
              setCandles((current) => mergeSeedCandles(current, bars, sameSource));
            }
            if (typeof info.price === 'number') { priceRef.current = info.price; setPrice(info.price); feedBox.push(info.price, bars.at(-1) ?? null); }
            // Order flow (jen zobrazení): co služba umí. Druhé `hello` (s historií) odběr nechává běžet.
            if (orderFlowHelloScope !== marketScope) { orderFlowHelloScope = marketScope; orderFlow?.hello((message as { orderFlow?: unknown }).orderFlow); }
          } else if (message.type === 'of-ready') {
            // Služba po startu přidala zdroj (NQ): nové schopnosti, odběr se přihlásí znovu.
            orderFlow?.hello((message as { orderFlow?: unknown }).orderFlow);
          } else if (message.type === 'of' || message.type === 'of-trade' || message.type === 'of-snapshot' || message.type === 'of-error') {
            // Order flow jde rovnou do úložiště mimo React — žádné překreslení obrazovky, žádná cena pro příkazy.
            orderFlow?.message(message);
          } else if (message.type === 'tick') {
            const bar = message.bar ? candle(message.bar as Bar) : null;
            const tickPrice = typeof message.price === 'number' ? message.price : null;
            // Graf dostane KAŽDOU zprávu hned a přímo (mimo React) — cena i svíčka se kreslí při každém snímku.
            if (tickPrice !== null) {
              priceRef.current = tickPrice;
              lastMarketAt.current = Date.now();
            }
            receiveTiming(message);
            feedBox.push(tickPrice, bar);
            // Zbytek obrazovky (lístek, P&L, seznam svíček) se překresluje nejvýš 10× za sekundu: překreslení celé
            // obrazovky při každém ticku graf na živém trhu zasekávalo (17. 11. 2026).
            const ui = uiTick.current;
            // Nová minuta: nejdřív zapsat poslední stav té dokončené.
            if (ui.bar && bar && bar.time !== ui.bar.time) { ui.dirty = true; flushUiTick(true); }
            if (tickPrice !== null) ui.price = tickPrice;
            if (bar) ui.bar = bar;
            ui.dirty = true;
            if (ui.timer === null) ui.timer = setTimeout(() => flushUiTick(), 100);
          } else if (message.type === 'bars') {
            // Opravené svíčky po výpadku cen ve službě (jen zobrazení): dokončené minuty nahradit správnými z historie.
            if (message.symbol === symbolRef.current && Array.isArray(message.bars) && typeof message.through === 'number') {
              const through = message.through;
              const repaired = (message.bars as unknown[]).filter((raw): raw is Bar => {
                const b = raw as Partial<Bar> | null;
                return !!b && [b.time, b.open, b.high, b.low, b.close].every((v) => typeof v === 'number' && Number.isFinite(v));
              }).map(candle);
              if (repaired.length) setCandles((current) => patchSeedCandles(current, repaired, through));
            }
          } else if (message.type === 'alerts') {
            setAlertWatch(parseRithmicAlertWatchStatus(message));
          } else if (message.type === 'alert-fired') {
            // Křížení ze služby: rovnou posluchačům (ne přes stav — dvě křížení v jednom okamžiku by se slila).
            const fired = parseRithmicAlertFired(message);
            if (fired) for (const listener of [...alertFiredListeners.current]) { try { listener(fired); } catch { /* karta nesmí shodit spojení */ } }
          } else if (message.type === 'trading-halt') {
            setTradingHalt(parseHalt(message.tradingHalt));
            if ('tradingBlocked' in message) setTradingBlocked(typeof message.tradingBlocked === 'string' ? message.tradingBlocked : null);
            if ('closeBlocked' in message) setCloseBlocked(typeof message.closeBlocked === 'string' ? message.closeBlocked : null);
          } else if (message.type === 'trading-blocked') {
            setTradingBlocked(typeof message.tradingBlocked === 'string' ? message.tradingBlocked : null);
          } else if (message.type === 'rms-budget') {
            setRmsBudget(parseRithmicRmsBudget(message.budget));
          } else if (message.type === 'limits') {
            setLimits(message.limits as Limits | null);
          } else if (message.type === 'beat') {
            setFeedLive(message.feed === true && Date.now() - lastMarketAt.current <= 30_000);
            // Realizovaný P&L dne (jen zobrazení v liště). Starší služba ho neposílá → zůstane undefined („—“).
            if ('pnl' in message) {
              const pnl = message.pnl as { closed?: unknown; fees?: unknown } | null;
              setClosedPnl(typeof pnl?.closed === 'number' && Number.isFinite(pnl.closed) ? pnl.closed : null);
              setClosedFees(pnl && 'fees' in pnl ? (typeof pnl.fees === 'number' && Number.isFinite(pnl.fees) ? pnl.fees : null) : undefined);
            }
          } else if (message.type === 'trade-journal') {
            // Služba má zavřené obchody pro deník (při připojení a po každém zavření): vyzvednout a uložit do historie.
            // Jen čtení ze služby a zápis do deníku — mimo příkazy; chyba se zkusí později znovu.
            const system = identity?.system;
            if (system) {
              if (!tradeJournal || tradeJournal.system !== system) {
                tradeJournal?.runner.dispose();
                tradeJournal = { system, runner: createRithmicJournalSync({ system, send: (command) => connection.send(command) }) };
              }
              tradeJournal.runner.request();
            }
          } else if (message.type === 'accounts') {
            setServiceAccounts(parseAccounts(message.accounts));
            setDefaultChoices(parseNames(message.defaultChoices));
          } else if (message.type === 'risk') {
            const status = message.status as RiskStatus | undefined;
            if (status && typeof status === 'object' && typeof status.now === 'number' && status.rules) setRisk({ status, at: Date.now() });
          } else if (message.type === 'copier') {
            const status = message.status as CopierStatus | undefined;
            if (status && typeof status === 'object' && typeof status.seq === 'number' && typeof status.startedAt === 'number') acceptCopier(status);
          } else if (message.type === 'state') {
            const next = message.state as LocalExecState;
            if (stateRef.current?.connected === false && next.connected && identity && journal) {
              try { for (const item of journal.list()) lookupPending(item, identity); }
              catch { /* Keep unresolved operations for manual verification. */ }
            }
            stateRef.current = next;
            setState(next);
            if (pendingMeasuresRef.current.length > 0) {
              const at = performance.now();
              try {
                for (const item of pendingMeasuresRef.current) if (item.lineMs === undefined && item.done(next)) item.lineMs = at - item.startedAt;
                settleMeasures(at);
              } catch { /* jen měření — nikdy nesmí rozbít příjem stavu */ }
            }
          }
        },
      },
    });
    connectionRef.current = connection;
    orderFlow = orderFlowLink.attach((request) => connection.sendOrderFlow(request));
    connection.start();
    // Návrat do appky (telefon): iOS spojení na pozadí uspí a zavře. Nečekat na časovač dalšího pokusu — připojit hned.
    const wake = () => {
      const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
      connection.visibility(visible); // jen měření doby od návratu po první cenu
      if (visible) connection.kick();
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', wake);
    if (typeof window !== 'undefined') { window.addEventListener('pageshow', wake); window.addEventListener('online', wake); }
    return () => {
      connectionRef.current = null;
      tradeJournal?.runner.dispose();
      tradeJournal = null;
      orderFlow?.detach();
      connection.stop();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', wake);
      if (typeof window !== 'undefined') { window.removeEventListener('pageshow', wake); window.removeEventListener('online', wake); }
    };
  }, [url, enabled, auth, feedBox, flushUiTick]);

  useEffect(() => {
    if (!state || !symbolRef.current) return;
    const sym = symbolRef.current;
    const list = state.orders.filter((order) => order.symbol === sym);
    const pos = state.positions.find((item) => item.symbol === sym);
    const now: Seen = {
      net: pos?.netQuantity ?? 0, avg: pos?.averagePrice ?? null,
      entries: new Map(list.filter((order) => order.role === 'entry' && order.price !== undefined && order.status === 'working').map((order) => [order.orderId, order])),
      stop: list.find((order) => order.role === 'stop' && order.status === 'working')?.price ?? null,
      target: list.find((order) => order.role === 'target' && order.status === 'working')?.price ?? null,
      close: [...(state.closes ?? [])].reverse().find((item) => item.symbol === sym) ?? null, at: state.at,
    };
    const before = seen.current;
    seen.current = now;
    if (!before) return; // první stav je výchozí, ne událost
    const out = rithmicTradeEvents(before, now, { symbol: sym, lastPrice: priceRef.current, pointValue: hello?.pointValue ?? 2, at: Date.now() });
    // Karta bez výsledku čeká 1,5 s na výsledek z vyplnění; když přijde, nahradí ji ta s výsledkem.
    const plain = out.filter((event) => event.id.startsWith(RITHMIC_PLAIN_EXIT_ID));
    const rest = out.filter((event) => !event.id.startsWith(RITHMIC_PLAIN_EXIT_ID));
    if (rest.some((event) => event.id.startsWith('exit:')) && plainExitTimer.current !== null) { clearTimeout(plainExitTimer.current); plainExitTimer.current = null; }
    if (plain.length) {
      if (plainExitTimer.current !== null) clearTimeout(plainExitTimer.current);
      plainExitTimer.current = setTimeout(() => { plainExitTimer.current = null; setEvents((current) => [...current.slice(-30), ...plain]); }, 1_500);
    }
    if (rest.length) setEvents((current) => [...current.slice(-30), ...rest]);
  }, [state, hello?.pointValue]);
  useEffect(() => () => { if (plainExitTimer.current !== null) clearTimeout(plainExitTimer.current); }, []);

  // Správa (zrušení, posun, zavření) smí odejít při živém spojení appka ↔ proces ↔ Rithmic a po novém
  // úplném stavu. Nový vstup navíc chce živou cenu; zavření na ceně NEZÁVISÍ (brzda musí fungovat vždy).
  // Účet připojený jen pro čtení: žádný příkaz se nenabízí ani neposílá (služba je odmítá a na spojení je blokuje).
  const readOnly = hello?.readOnly === true;
  // Po každém (znovu)připojení platí až NOVÉ `hello`: proces mohl mezitím běžet proti jinému systému nebo režimu.
  const available = link === 'open' && helloFresh && Boolean(state?.connected) && !readOnly;
  const entryReady = available && feedLive && !silent && price !== null;
  const silentRef = useRef(false);
  silentRef.current = silent;
  const scaleInRef = useRef<LiveTicketScaleIn | null>(null);
  const availableRef = useRef(false);
  availableRef.current = available;
  const entryReadyRef = useRef(false);
  entryReadyRef.current = entryReady && !!limits && !!hello?.account && !hello.closeOnly && !uncertain.some(item => !item.confirmed);
  const maxContracts = limits ? Math.min(limits.order, Math.max(limits.buy, limits.sell)) : 0;
  const IN_POSITION = state?.multiEntry === true ? 'Vstup proti otevřené pozici nejde — pozici zavři (nebo z pozice bez SL/TP odeber lištou).'
    : 'V pozici jde jen přikoupit Marketem se SL (a TP) pozice.';
  const NOT_READY = 'Spojení s Rithmicem není připravené — nic se neodeslalo.';
  const inPosition = Boolean(state?.positions.some((item) => item.symbol === hello?.symbol));
  // Zastavení / blokace stálého obchodu: jen zobrazení důvodu — vstup odmítne služba sama.
  // Pravidla dne: důvod ze služby (čerstvý stav) jen ukáže, proč vstup neprojde — rozhoduje služba (INV-UI-03).
  const riskEntryProblem = risk && Date.now() - risk.at <= 15_000 ? risk.status.accounts.find((item) => item.account === hello?.account)?.problem ?? null : null;
  const entryBlockedReasonBase = tradingHalt?.halted ? 'Obchod je nouzově zastavený — nové vstupy nejdou.' : tradingBlocked ? `Nové vstupy stojí: ${tradingBlocked}` : uncertain.some(item => !item.confirmed) ? 'Nejdřív ověř výsledek předchozího příkazu.' : readOnly ? 'Účet je připojený jen pro čtení — příkazy jsou vypnuté.' : hello?.closeOnly ? 'Účet je v režimu jen pro zavírání.' : !maxContracts ? 'Limit RMS není dostupný nebo je nulový.' : entryReady ? (inPosition && !scaleInRef.current?.canAdd ? scaleInRef.current?.reason ?? IN_POSITION : null)
    : link !== 'open' ? 'Místní proces Rithmicu není připojený.'
    : !state?.connected ? 'Rithmic je odpojený.'
    : silent ? 'Místní proces neodpovídá — jde jen zavřít pozici.'
    : 'Ceny z Rithmicu stojí — nový vstup nejde, zavření a zrušení ano.';
  const entryBlockedReason = entryBlockedReasonBase ?? (riskEntryProblem ? `Pravidla dne: ${riskEntryProblem}` : null);

  // Rozběhnuté příkazy (bez potvrzení incidentu): během nich × a Shift+X odpoví „čeká se na výsledek“, takže graf
  // musí ukázat brzdu (Flatten na nic nečeká). Jen pro nabídku brzdy — nic se podle toho neposílá.
  const [inFlight, setInFlight] = useState(0);
  const send = useCallback((command: LocalExecCommand): Promise<Reply> => {
    // Služba s pohledy (všechny účty přihlášení): příkaz nese účet, jehož stav appka právě ukazuje — služba ho ověří
    // proti pohledu i způsobilosti (§27 bod 8). Starší služba pole nezná → nepřidávat.
    const identity = helloRef.current;
    const addressed = identity?.views === true && identity.account ? { ...command, account: identity.account } : command;
    // Měření patří příkazu, který následuje hned po `measure` (každé volání `measure` stojí těsně před `send`).
    const measured = [...pendingMeasuresRef.current].reverse().find((item) => item.claimed !== true && performance.now() - item.startedAt < 1_000); // nejnovější
    if (measured) measured.claimed = true;
    const sent = (connectionRef.current?.send(addressed as unknown as { op: string } & Record<string, unknown>)
      ?? Promise.resolve({ ok: false, sent: false, error: 'místní proces není připojený' } as Reply))
      .then((reply) => {
        if (measured) {
          measured.replied = true; measured.ok = reply.ok; measured.replyMs = performance.now() - measured.startedAt;
          measured.serverMs = typeof reply.serverMs === 'number' && Number.isFinite(reply.serverMs) ? reply.serverMs : undefined;
          try { settleMeasures(performance.now()); } catch { /* jen měření */ }
        }
        return reply;
      });
    if (command.op === 'ack') return sent;
    setInFlight((count) => count + 1);
    return sent.finally(() => setInFlight((count) => Math.max(0, count - 1)));
  }, []);
  /**
   * Nouzové zastavení (stálý obchod): ZAPNOUT odkudkoli, VYPNOUT jen na Macu a jen viděnou generaci (služba to ověří).
   * Není to obchodní příkaz: nejde do deníku ani mezi nejisté příkazy. Výsledek = stav, jak ho služba přečte.
   */
  /** Vypnutí nese generaci, kterou obsluha VÝSLOVNĚ potvrdila (ne tu, která je zrovna vykreslená — critic P2-1). */
  const changeTradingHalt = useCallback(async (on: boolean, confirmedGeneration?: number): Promise<{ ok: boolean; unknown?: boolean; error?: string }> => {
    if (!on && typeof confirmedGeneration !== 'number') return { ok: false, error: 'Povolení musí nést potvrzenou generaci zastavení.' };
    const reply = await (connectionRef.current?.send({ op: 'trading-halt', on, ...(on ? {} : { generation: confirmedGeneration }) }) ?? Promise.resolve({ ok: false, sent: false, error: 'místní proces není připojený' } as Reply));
    const next = parseHalt((reply.result as { tradingHalt?: unknown } | undefined)?.tradingHalt);
    if (next) setTradingHalt(next);
    if (reply.ok) return { ok: true };
    return { ok: false, unknown: reply.sent === 'unknown', error: reply.sent === 'unknown' ? 'Výsledek není znám — stav ukáže služba po obnovení spojení.' : reply.error ?? 'Služba požadavek nepřijala.' };
  }, []);
  /**
   * Příkaz kopírce (stav, zapnutí, brzdy, skupiny). Není to obchodní příkaz appky: nejde do deníku nejistých příkazů.
   * Odpověď nese nový stav kopírky (nebo důvody, proč nejde zapnout).
   */
  const sendCopier = useCallback(async (command: { op: string } & Record<string, unknown>): Promise<{ ok: boolean; result?: unknown; error?: string }> => {
    const reply = await (connectionRef.current?.send(command) ?? Promise.resolve({ ok: false, sent: false, error: 'místní proces není připojený' } as Reply));
    const result = (reply as { result?: unknown }).result;
    const status = (result && typeof result === 'object' && 'status' in (result as Record<string, unknown>) ? (result as { status: unknown }).status : result) as CopierStatus | undefined;
    if (reply.ok && status && typeof status === 'object' && typeof status.seq === 'number' && typeof status.startedAt === 'number') acceptCopier(status);
    return reply.ok ? { ok: true, result } : { ok: false, error: (reply as { error?: string }).error ?? 'neodesláno' };
  }, [acceptCopier]);
  /** Pravidla dne: stav, uložení, ruční zámek dne. Není to obchodní příkaz (nejde do deníku nejistých příkazů). */
  const sendRisk = useCallback(async (command: { op: 'risk-status' | 'risk-set' | 'risk-lock-day' } & Record<string, unknown>): Promise<{ ok: boolean; error?: string }> => {
    const reply = await (connectionRef.current?.send(command) ?? Promise.resolve({ ok: false, sent: false, error: 'místní proces není připojený' } as Reply));
    const result = (reply as { result?: unknown }).result as RiskStatus | undefined;
    if (reply.ok && result && typeof result === 'object' && typeof result.now === 'number') setRisk({ status: result, at: Date.now() });
    return reply.ok ? { ok: true } : { ok: false, error: (reply as { error?: string }).error ?? 'neodesláno' };
  }, []);
  /**
   * Výběr účtu v liště (§27 bod 8): jen pohled — služba pošle identitu a stav vybraného účtu. Příkazy pak nesou tento
   * účet; dokud nová identita nedorazí, nesou předchozí (služba je odmítne, nic neodejde na jiný účet).
   */
  const selectAccount = useCallback((account: string): boolean => {
    const identity = helloRef.current;
    if (!identity?.views || !identity.system) return false;
    storeView(identity.system, account);
    if (identity.account === account) return true;
    return connectionRef.current?.sendView(account) ?? false;
  }, []);
  /** „Načíst účty“ (jen Mac): služba zkontroluje seznam účtů u Rithmicu a při změně se přihlásí znovu. */
  const refreshAccounts = useCallback(async (): Promise<{ ok: boolean; changed?: boolean; error?: string }> => {
    const reply = await (connectionRef.current?.send({ op: 'refresh-accounts' }) ?? Promise.resolve({ ok: false, sent: false, error: 'místní proces není připojený' } as Reply));
    if (!reply.ok) return { ok: false, error: (reply as { error?: string }).error ?? 'neodesláno' };
    return { ok: true, changed: (reply.result as { changed?: unknown } | undefined)?.changed === true };
  }, []);
  /** Výběr výchozího účtu, když se na něj služba ptá. Jen volba pohledu — žádný obchodní příkaz. */
  const chooseDefaultAccount = useCallback(async (account: string): Promise<{ ok: boolean; error?: string }> => {
    const reply = await (connectionRef.current?.send({ op: 'default-account', account }) ?? Promise.resolve({ ok: false, sent: false, error: 'místní proces není připojený' } as Reply));
    if (!reply.ok) return { ok: false, error: (reply as { error?: string }).error ?? 'neodesláno' };
    setDefaultChoices([]);
    selectAccount(account);
    return { ok: true };
  }, [selectAccount]);
  const alertFiredListeners = useRef(new Set<(fired: RithmicAlertFired) => void>());
  /** Odběr křížení ohlášených službou (jen zobrazení). Vrací odhlášení. */
  const onAlertFired = useCallback((listener: (fired: RithmicAlertFired) => void): (() => void) => {
    alertFiredListeners.current.add(listener);
    return () => { alertFiredListeners.current.delete(listener); };
  }, []);
  /** Zpráva službě o upozorněních na cenu (klíč, seznam). Není to příkaz: nejde do deníku ani mezi nejisté příkazy. */
  const sendAlertCommand = useCallback(async (command: { op: 'alerts-key' | 'alerts-set' } & Record<string, unknown>): Promise<boolean> => {
    const reply = await (connectionRef.current?.send(command) ?? Promise.resolve({ ok: false, sent: false } as Reply));
    if (reply.ok) { const status = parseRithmicAlertWatchStatus(reply.result); if (status) setAlertWatch(status); }
    return reply.ok === true;
  }, []);
  // Brzda až po 1 s čekání: běžný posun SL/TP trvá zlomek sekundy a brzda by jinak problikla při každém.
  const [commandSlow, setCommandSlow] = useState(false);
  const waiting = inFlight > 0;
  useEffect(() => {
    if (!waiting) { setCommandSlow(false); return undefined; }
    const timer = setTimeout(() => setCommandSlow(true), 1_000);
    return () => clearTimeout(timer);
  }, [waiting]);
  // Měření příkazu (1. 12. 2026): od volání příkazu po odpověď služby a po stav, ve kterém je změna vidět (čára).
  // Bez vlastního `onMeasure` jde výsledek službě do výpisu. Jen čísla — nic podle nich neodesílá ani nerozhoduje.
  const measure = (label: string, done: (s: LocalExecState) => boolean) => {
    if (measureRef.current) { measureRef.current(label, done); return; }
    pendingMeasuresRef.current = [...pendingMeasuresRef.current.slice(-5), { label, done, startedAt: performance.now() }];
  };

  const symbol = hello?.symbol ?? '';
  const pointValue = hello?.pointValue ?? 2;
  const orders = state?.orders.filter((order) => order.symbol === symbol) ?? [];
  const net = state?.positions.find((item) => item.symbol === symbol) ?? null;
  const expectedPosition = JSON.stringify([net?.netQuantity ?? 0, net ? (state?.brackets ?? [])
    .filter(b => b.symbol === symbol && b.state === 'protected').map(b => b.entryId).sort() : []]);
  // Během výměny čekajícího vstupu (zrušit → zadat znovu) drží graf původní čáru, aby na okamžik nezmizela.
  const entryOrder = !net ? orders.find((order) => order.role === 'entry' && order.price !== undefined) ?? heldEntry : null;
  // Pozice může mít dvě ochrany (přikoupení): čára ukazuje OCHRANNĚJŠÍ SL (blíž trhu) a BLIŽŠÍ TP.
  const legView = rithmicLegView(orders, net?.netQuantity ?? 0);
  const stopOrder = legView.stop;
  const targetOrder = legView.target;
  // Jednotná čára (Filip 26. 11. 2026): nohy v dosahu skluzu Marketu od hlavní čáry k ní patří — přikoupení se SL/TP
  // pozice dostane nohy o pár ticků vedle (vzdálenosti se počítají od skutečného vyplnění). Čára ukazuje ochrannější
  // SL / bližší TP a první posun srovná všechny na jednu cenu. Jen zobrazení a výběr noh; posun ověří služba.
  const lineTolerance = (hello?.tickSize ?? 0.25) * UNIFIED_LINE_TICKS + 1e-9;
  const sameLine = (a: number | undefined, b: number | undefined) => a !== undefined && b !== undefined && Math.abs(a - b) <= lineTolerance;
  sameLineRef.current = sameLine;
  // Další vlastní příkazy vedle hlavní skupiny čar (víc čekajících vstupů, 26. 11. 2026): každý další čekající vstup
  // a každá noha pozice s jinou cenou, než ukazuje hlavní čára. Jen zobrazení; akce míří na id příkazu a ověří je služba.
  const extraNow: LiveExtraOrders = {
    entries: orders.filter((order) => order.role === 'entry' && order.status === 'working' && order.price !== undefined && order.orderId !== entryOrder?.orderId)
      .map((order) => ({
        orderId: order.orderId, side: order.side, quantity: order.quantity - order.filledQuantity, price: order.price!, entryType: order.entryType ?? 'Limit',
        ...(order.plannedStop !== undefined ? { plannedStop: order.plannedStop } : {}), ...(order.plannedTarget !== undefined ? { plannedTarget: order.plannedTarget } : {}),
        add: order.tag?.startsWith('ui-add-') === true,
      })),
    // Samostatný SL zbytku se kreslí vždy, když pracuje a není hlavní čarou (i bez režimu víc vstupů a i na stejné
    // ceně jako noha vstupu) — u brokera nesmí pracovat příkaz, který graf neukazuje.
    legs: net ? [...legView.stops.filter((order) => order.orderId !== stopOrder?.orderId && (order.tag?.startsWith('uiprot-') || (state?.multiEntry === true && !sameLine(order.price, stopOrder?.price)))),
      ...legView.targets.filter((order) => state?.multiEntry === true && !sameLine(order.price, targetOrder?.price))]
      .map((order) => ({ orderId: order.orderId, role: order.role as 'stop' | 'target', price: order.price!, quantity: order.quantity - order.filledQuantity })) : [],
  };
  // Kolik kusů pozice kryje hlavní čára SL / TP (nohy na její ceně) — štítek nesmí vypadat jako ochrana celé pozice.
  const coverOf = (list: LocalExecOrderView[], at: number | undefined) => list.filter((order) => sameLine(order.price, at)).reduce((sum, order) => sum + (order.quantity - order.filledQuantity), 0);
  const stopCover = net && stopOrder ? coverOf(legView.stops, stopOrder.price) : 0;
  const targetCover = net && targetOrder ? coverOf(legView.targets, targetOrder.price) : 0;
  // Kolik kusů pozice kryje JAKÝKOLI pracující SL / TP (pro výstrahu „pozice není celá chráněná").
  const openQty = (list: LocalExecOrderView[]) => list.reduce((sum, order) => sum + (order.quantity - order.filledQuantity), 0);
  const stopTotal = net ? openQty(legView.stops) : 0;
  const targetTotal = net ? openQty(legView.targets) : 0;
  const legCoverageTotal = useMemo(() => ({ stopLoss: stopTotal, takeProfit: targetTotal }), [stopTotal, targetTotal]);
  // Čip „+ SL" i u pozice, kterou SL kryje jen zčásti (služba ho zadá na nekrytý zbytek). Jen nabídka.
  const restStop = Boolean(net && state?.multiManage === true && stopTotal > 0 && stopTotal < Math.abs(net.netQuantity)
    && !orders.some((order) => order.status === 'working' && order.tag?.startsWith('uiprot-')));
  const legCoverage = useMemo(() => (net ? { stopLoss: stopCover, takeProfit: targetCover } : null), [net != null, stopCover, targetCover]); // eslint-disable-line react-hooks/exhaustive-deps
  const extraKey = liveExtraOrdersKey(extraNow);
  const extraOrders = useMemo(() => extraNow, [extraKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Podklad pro čipy „+ SL / + TP" a práci s nohami otevřené pozice. Jen zobrazení; příkaz ověří služba.
  // Jen zobrazení: během zavírání pozice služba nejdřív ruší SL/TP a pak zavírá — nabídka „+ SL / + TP" by na chvíli
  // probliknula. Po dobu zavírání (nejdéle 4 s) se proto nenabízí; nic to neautorizuje ani neblokuje.
  const [closingUntil, setClosingUntil] = useState(0);
  useEffect(() => {
    if (closingUntil === 0) return undefined;
    const timer = setTimeout(() => setClosingUntil(0), Math.max(0, closingUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [closingUntil]);
  const bareLegTrade = useMemo<BareLeaderTrade | null>(() => (closingUntil === 0 && net && net.averagePrice !== undefined ? {
    entryOperationId: `rithmic:${symbol}`, symbol, side: net.netQuantity > 0 ? 'Buy' : 'Sell', quantity: Math.abs(net.netQuantity), referencePrice: net.averagePrice,
    hasStop: stopOrder != null, hasTarget: targetOrder != null,
  } as BareLeaderTrade : null), [symbol, net?.netQuantity, net?.averagePrice, stopOrder != null, targetOrder != null, closingUntil]); // eslint-disable-line react-hooks/exhaustive-deps

  // Režim přikoupení v lístku: jen pozice se SL i TP ze vstupů (ne samostatná ochrana). Jestli opravdu jde, ověří služba.
  // Čekající vstupy (i přikoupení) jako klíč: jejich příchod nebo zmizení musí pohled přikoupení přepočítat.
  const waitingEntriesKey = orders.filter((order) => order.role === 'entry' && order.status === 'working').map((order) => `${order.orderId}@${order.price}`).join('|');
  const maxParts = state?.maxParts ?? 2;
  const freeScaleIn = useMemo<LiveTicketScaleIn | null>(() => {
    if (!net) return null;
    // Volný režim (26. 11. 2026): do pozice smí další vstup s jakýmikoli SL/TP a čekat jich smí víc — panel nic
    // nevnucuje, `stopLoss`/`targetPrice` jsou jen informace (hlavní čáry pozice) a jestli vstup projde, řekne služba.
    const quantity = Math.abs(net.netQuantity);
    const reason = quantity >= (net.netQuantity > 0 ? limits?.buy ?? 0 : limits?.sell ?? 0) ? 'Pozice dosáhla limitu.' : null;
    return { side: net.netQuantity > 0 ? 'buy' : 'sell', quantity, stopLoss: stopOrder?.price ?? null, targetPrice: targetOrder?.price ?? null, canAdd: reason === null, reason, pendingAdd: null, free: true, unify: stopOrder != null || targetOrder != null };
  }, [limits, net?.netQuantity, stopOrder?.price, targetOrder?.price]); // eslint-disable-line react-hooks/exhaustive-deps
  // Bez víc vstupů (služba je nemá zapnuté) platí dosavadní přísné přikoupení.
  const strictScaleIn = useMemo<LiveTicketScaleIn | null>(() => {
    if (!net) return null;
    const quantity = Math.abs(net.netQuantity);
    const own = (list: LocalExecOrderView[]) => list.length > 0 && list.every((order) => !order.tag?.startsWith('uiprot-'));
    const open = (list: LocalExecOrderView[]) => list.reduce((sum, order) => sum + (order.quantity - order.filledQuantity), 0);
    // Holá pozice bez jakéhokoli příkazu: přikoupit jde jen bez SL/TP (ochrana se pak přidá na celou pozici).
    // Vlastní tržní vstup na cestě (rychlé klepání na lištu) nabídku neruší — službě nevadí.
    const bare = state?.bareAdd === true && !stopOrder && !targetOrder && legView.stops.length === 0 && legView.targets.length === 0
      && !orders.some((order) => order.status === 'working' && !(order.role === 'entry' && order.orderType === 'Market'));
    if (bare) {
      const reason = quantity >= (net.netQuantity > 0 ? limits?.buy ?? 0 : limits?.sell ?? 0) ? 'Pozice dosáhla limitu.' : null;
      return { side: net.netQuantity > 0 ? 'buy' : 'sell', quantity, stopLoss: null, targetPrice: null, canAdd: reason === null, reason, pendingAdd: null };
    }
    // Pozice jen se SL ze vstupu (bez TP, 10. 12. 2026): přikoupení převezme SL pozice a TP nemá.
    const stopOnly = !targetOrder && legView.targets.length === 0;
    if (!own(legView.stops) || !stopOrder || (!stopOnly && (!own(legView.targets) || !targetOrder))) return null;
    // Čekající přikoupení (Limit do otevřené pozice): vlastní čára s ×; po zavření pozice ho služba sama zruší.
    const waitingAdd = orders.find((order) => order.role === 'entry' && order.status === 'working' && order.tag?.startsWith('ui-add-') && order.price !== undefined);
    const parts = new Set(legView.stops.map((order) => order.entryId ?? order.orderId)).size;
    const reason = waitingAdd ? 'Čeká přikoupení — další jde až po jeho vyplnění nebo zrušení.'
      // Části = vstupy s ochranou; vstup vyplněný po částech má víc sad SL/TP, ale je to pořád jedna část (8. 12. 2026).
      : parts >= maxParts ? `Pozice už má ${parts} částí — další přikoupení služba nepustí.`
      : quantity >= (net.netQuantity > 0 ? limits?.buy ?? 0 : limits?.sell ?? 0) ? 'Pozice dosáhla limitu.'
      : open(legView.stops) !== quantity || (!stopOnly && open(legView.targets) !== quantity) ? 'SL/TP nekryjí celou pozici — přikoupení nejde.' : null;
    return { side: net.netQuantity > 0 ? 'buy' : 'sell', quantity, stopLoss: stopOrder.price ?? null, targetPrice: targetOrder?.price ?? null, canAdd: reason === null, reason,
      pendingAdd: waitingAdd ? { price: waitingAdd.price ?? null, quantity: waitingAdd.quantity, orderType: 'Limit' } : null };
  }, [state?.bareAdd, maxParts, orders.some((order) => order.status === 'working'), waitingEntriesKey, limits, net?.netQuantity, legView.note, legView.stops.map((order) => order.entryId ?? order.orderId).join('|'), legView.stops.length, legView.targets.length, stopOrder?.price, targetOrder?.price, stopOrder?.tag, targetOrder?.tag]); // eslint-disable-line react-hooks/exhaustive-deps
  // Pozice hlídaná jen samostatným SL na celé množství (a nic jiného na kontraktu): přikoupení holým Marketem, služba
  // pak SL zvětší (`stopAdd`, Filip 7. 12. 2026). Jen nabídka v lístku; všechno znovu ověří služba.
  const growStopId = (() => {
    if (!net || state?.stopAdd !== true) return null;
    const live = orders.filter((order) => order.status !== 'filled' && order.status !== 'canceled' && order.status !== 'rejected');
    const only = live.length === 1 ? live[0] : null;
    return only && only.tag?.startsWith('uiprot-') && only.role === 'stop' && only.status === 'working' && only.filledQuantity === 0
      && only.quantity === Math.abs(net.netQuantity) && only.side !== (net.netQuantity > 0 ? 'Buy' : 'Sell') ? only.orderId : null;
  })();
  const growScaleIn = useMemo<LiveTicketScaleIn | null>(() => {
    if (!net || growStopId === null) return null;
    const quantity = Math.abs(net.netQuantity);
    const reason = quantity >= (net.netQuantity > 0 ? limits?.buy ?? 0 : limits?.sell ?? 0) ? 'Pozice dosáhla limitu.' : null;
    return { side: net.netQuantity > 0 ? 'buy' : 'sell', quantity, stopLoss: null, targetPrice: null, canAdd: reason === null, reason, pendingAdd: null, growStop: true };
  }, [growStopId, limits, net?.netQuantity]); // eslint-disable-line react-hooks/exhaustive-deps
  const multiEntry = state?.multiEntry === true;
  const scaleIn = growScaleIn ?? (multiEntry ? freeScaleIn : strictScaleIn);
  scaleInRef.current = scaleIn;

  const position = useMemo<LiveChartPosition | null>(() => {
    if (!symbol) return null;
    // Bez stavu z živého spojení se „bez pozice" netvrdí — neznámé není flat.
    if (!state) return { key: 'rithmic-unknown', symbol: null, lines: [], summary: null, issue: 'Stav u Rithmicu není znám (spojení s místním procesem)', issueKind: 'unknown' };
    // Ochranný příkaz bez pozice by po spuštění otevřel opačnou pozici — musí být vidět i bez čar.
    if (!net && orders.some((order) => order.status === 'working' && order.tag?.startsWith('uiprot-'))) {
      return { key: 'rithmic-orphan-protection', symbol: null, lines: [], summary: null, issue: 'Ochranný SL/TP pracuje bez pozice — zruš ho tlačítkem Zavřít pozici', issueKind: 'unknown' };
    }
    let summary: LiveChartPositionSummary | null = null;
    if (net && net.averagePrice !== undefined) {
      const quantity = Math.abs(net.netQuantity);
      summary = {
        kind: 'position', side: net.netQuantity > 0 ? 'long' : 'short', quantity, entry: net.averagePrice, entryType: null,
        openPnl: price !== null ? (price - net.averagePrice) * net.netQuantity * pointValue : null, mark: price,
        stop: stopOrder?.price ?? null, target: targetOrder?.price ?? null, protection: '', accounts: 1, scopeLabel: null,
        leader: { accountId: RITHMIC_SOLO_ACCOUNT, quantity, entry: net.averagePrice }, rows: [],
      };
    } else if (entryOrder) {
      summary = {
        kind: 'pending', side: entryOrder.side === 'Buy' ? 'long' : 'short', quantity: entryOrder.quantity, entry: entryOrder.price ?? null, entryType: entryOrder.entryType ?? 'Limit',
        // Plánované SL/TP (vzniknou až po vyplnění, počítané od limitní ceny) — jen zobrazení.
        openPnl: null, mark: price, stop: entryOrder.plannedStop ?? null, target: entryOrder.plannedTarget ?? null, protection: '', accounts: 1, scopeLabel: null,
        leader: { accountId: RITHMIC_SOLO_ACCOUNT, quantity: entryOrder.quantity, entry: entryOrder.price ?? null }, rows: [],
      };
    }
    // Slot překresluje jen při změně klíče → patří do něj vše, co má být v grafu aktuální.
    const key = JSON.stringify([symbol, summary?.kind, summary?.side, summary?.quantity, summary?.entry, summary?.entryType, entryOrder?.orderId, summary?.stop, summary?.target, summary?.mark, summary?.openPnl]);
    return { key, symbol, lines: [], summary, issue: null };
  }, [symbol, net?.netQuantity, net?.averagePrice, entryOrder?.orderId, entryOrder?.price, entryOrder?.entryType, entryOrder?.quantity, entryOrder?.side, entryOrder?.plannedStop, entryOrder?.plannedTarget, stopOrder?.price, targetOrder?.price, stopOrder?.tag, targetOrder?.tag, price, pointValue, state === null]); // eslint-disable-line react-hooks/exhaustive-deps

  // Příkazy zadané jinde než v této appce (jiná platforma): jen pro zobrazení, tlumenou čarou. Nejde je táhnout
  // ani rušit a nic z nich nejde do příkazu. Co už kreslí pozice (vlastní vstup, SL, TP), se nekreslí podruhé.
  const workingView = useMemo<LiveChartWorkingOrders | null>(() => {
    if (!state || !symbol) return null;
    const foreign = orders.filter((order) => order.role === 'other' && order.status === 'working' && !hideOwnExit(order, state.blocked));
    if (!foreign.length) return null;
    const view = liveWorkingOrderView({
      orders: foreign.map((order) => ({
        id: order.orderId, accountId: RITHMIC_SOLO_ACCOUNT, action: order.side, orderType: order.stopPrice !== undefined && order.limitPrice === undefined ? 'Stop' : order.limitPrice !== undefined && order.stopPrice === undefined ? 'Limit' : order.orderType ?? 'Unsupported',
        quantity: order.quantity - order.filledQuantity, price: order.limitPrice ?? null, stopPrice: order.stopPrice ?? null, symbol: order.symbol, working: true,
      })),
      accountIds: [RITHMIC_SOLO_ACCOUNT], verified: true, contract: symbol, pointValue,
      drawn: { position: position?.summary ? { kind: position.summary.kind, side: position.summary.side, entry: position.summary.entry, entryType: position.summary.entryType, stop: position.summary.stop, target: position.summary.target, leader: position.summary.leader } : null, symbol },
    });
    const title = 'Zadáno jinde než v této appce — jen zobrazení. Spravuj tam, kde příkaz vznikl, nebo zavři pozici.';
    return { ...view, lines: view.lines.map((line) => ({ ...line, title })), badges: view.badges.map((badge) => ({ ...badge, title })), contract: symbol };
  }, [state, symbol, pointValue, position?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const missingMinutes = useMemo(() => missingTradingMinutes(candles), [candles]);
  const marketData = useMemo<LiveTradingMarketData | null>(() => (candles.length && symbol ? ({
    candles,
    quality: { tone: 'info', title: hello?.system === 'Rithmic Test' ? 'Rithmic Test (simulovaný trh)' : `${hello?.system ?? 'Rithmic'} (živý trh)`, reasons: [], lastCandleAt: candles[candles.length - 1].time * 1_000, capturedAt, missingMinutes, source: symbol },
    loading: false, error: null, liveStatus: link === 'open' && feedLive ? 'live' : 'stale', liveCapturedAt: capturedAt, liveSource: symbol, liveFeed: feedBox.feed,
  } as unknown as LiveTradingMarketData) : null), [candles, missingMinutes, capturedAt, symbol, feedBox, link, feedLive, hello?.system]);

  const onPlaceEntry = useCallback(async (draft: LiveEntryPreviewDraft, operationId: string): Promise<LeaderEntryPlaceResult> => {
    const base = { type: 'leader-entry-placed' as const, operationId, checkedAt: Date.now() };
    if (!entryReadyRef.current) return { ...base, status: 'blocked', blockers: [{ code: 'local-exec', text: NOT_READY }] };
    // Povolené přikoupení nese totožnost pozice, kterou panel právě ukazoval.
    if (stateRef.current?.positions.some((item) => item.symbol === symbolRef.current)) {
      // Přikoupení: jen Market na stranu pozice a jen když ho režim přikoupení nabízí; všechno znovu ověří služba.
      const add = scaleInRef.current;
      const held = stateRef.current?.positions.find((item) => item.symbol === symbolRef.current)?.netQuantity ?? 0;
      const sameSide = held !== 0 && (draft.side === 'Buy') === (held > 0);
      // Odebrání z pozice bez SL/TP holým Marketem proti ní (lišta): strop přikoupení se ho netýká.
      const reducing = draft.reduceOnly === true && add != null && !sameSide && add.stopLoss == null && add.targetPrice == null
        && draft.orderType === 'Market' && draft.stopLoss === undefined && draft.takeProfit === undefined;
      const multi = stateRef.current?.multiEntry === true;
      // Víc vstupů zapnuté ve službě: na stranu pozice smí jakýkoli vstup (Market, Limit, Stop; s jakýmikoli SL/TP).
      // Jinak dosavadní přikoupení: jen Market/Limit a jen když ho režim přikoupení nabízí. Vše znovu ověří služba.
      if (!reducing && (!sameSide || (!multi && (!add?.canAdd || (draft.orderType !== 'Market' && draft.orderType !== 'Limit'))))) {
        return { ...base, status: 'blocked', blockers: [{ code: 'local-exec', text: !multi && add && !add.canAdd ? add.reason ?? IN_POSITION : IN_POSITION }] };
      }
    } else if (draft.reduceOnly === true) {
      return { ...base, status: 'blocked', blockers: [{ code: 'local-exec', text: 'Pozice už není otevřená — nic se neodeslalo.' }] };
    }
    // Čekající přikoupení (Limit do otevřené pozice) nese označení vazby na pozici — služba ho po zavření pozice zruší.
    const pendingAdd = (draft.orderType === 'Limit' || (draft.orderType === 'Stop' && stateRef.current?.multiEntry === true)) && stateRef.current?.positions.some((item) => item.symbol === symbolRef.current) === true;
    const clientId = `${pendingAdd ? 'add-' : ''}${operationId.replace(/[^A-Za-z0-9_-]/g, '').slice(pendingAdd ? -24 : -28) || newId()}`;
    const tag = `ui-${clientId}`;
    const sym = symbolRef.current;
    measure(draft.orderType === 'Market' ? 'Market vstup → pozice + SL/TP' : `${draft.orderType} vstup → čára`, (s) => (draft.orderType !== 'Market'
      ? s.orders.some((order) => order.tag === tag && order.status === 'working')
      : s.positions.some((item) => item.symbol === sym) && (draft.stopLoss === undefined || s.orders.some((order) => order.symbol === sym && order.role === 'stop' && order.status === 'working'))));
    const reply = await send({
      op: 'entry', clientId, expectedPosition, symbol: draft.symbol, side: draft.side, quantity: draft.quantity, orderType: draft.orderType,
      ...(draft.orderType === 'Limit' ? { limitPrice: draft.price } : draft.orderType === 'Stop' ? { triggerPrice: draft.price } : { referencePrice: draft.referencePrice ?? priceRef.current ?? undefined }),
      ...(draft.stopLoss !== undefined ? { stopPrice: draft.stopLoss } : {}), ...(draft.takeProfit !== undefined ? { targetPrice: draft.takeProfit } : {}),
      ...(draft.reduceOnly === true ? { reduceOnly: true } : {}),
    });
    if (reply.ok) return { ...base, status: 'acknowledged', blockers: [], entryBrokerOrderId: String((reply.result as { orderId?: string } | undefined)?.orderId ?? '') };
    if (reply.sent === false) return { ...base, status: 'blocked', blockers: [{ code: 'local-exec', text: reply.error ?? 'Neodesláno.' }] };
    return { ...base, status: 'unknown', blockers: [], reason: reply.error ?? 'Výsledek není znám — ověř stav.' };
  }, [send, expectedPosition]);

  /**
   * Posun SL nešel, protože trh je už za ním → zavřít pozici jako tlačítko Zavřít (viz `stopMoveExitReason`). Jen když
   * posouvané nohy kryly CELOU pozici (jinak by zavření vzalo i nezávislé části) a pohled je pořád na stejném účtu
   * a kontraktu jako při posunu (posun může trvat sekundy; flatten se posílá na účet aktuálního pohledu — critic 11. 12.).
   */
  const closeIfStopThrough = useCallback(async (reply: Reply, ctx: { newPrice: number; account: string | null; symbol: string; legs: readonly LocalExecOrderView[]; netBefore: number }): Promise<{ reply: Reply; closed: string | null }> => {
    const same = { reply, closed: null };
    if ((helloRef.current?.account ?? null) !== ctx.account || symbolRef.current !== ctx.symbol) return same;
    const net = stateRef.current?.positions.find((item) => item.symbol === ctx.symbol)?.netQuantity ?? 0;
    const covered = ctx.legs.reduce((sum, order) => sum + Math.max(0, order.quantity - order.filledQuantity), 0);
    // Krytí se měří proti pozici PŘED posunem (vyplnění během posunu by jinak „zmenšilo“ pozici a flatten by vzal
    // i nezávislou část jiné čáry — critic 11. 12., 2. kolo).
    if (covered < Math.abs(ctx.netBefore) || Math.sign(net) !== Math.sign(ctx.netBefore)) return same;
    const reason = stopMoveExitReason(reply, { newPrice: ctx.newPrice, lastPrice: priceRef.current, tickSize: helloRef.current?.tickSize ?? null, net });
    if (reason === null) return same;
    measure('SL za trhem → zavření pozice', (s) => !s.positions.some((item) => item.symbol === ctx.symbol));
    setClosingUntil(Date.now() + 4_000);
    const closed = rithmicFlattenReply(await send({ op: 'flatten', clientId: newId(), symbol: ctx.symbol }));
    if (!closed.ok) { setClosingUntil(0); return { reply: { ...closed, error: `SL za trhem (${reason}) — zavření pozice: ${closed.error ?? 'neprošlo'}` }, closed: null }; }
    return { reply: closed, closed: `SL za trhem (${reason}) — pozice zavřena jako tlačítkem Zavřít` };
  }, [send]); // eslint-disable-line react-hooks/exhaustive-deps

  const onManageEntry = useCallback(async (action: LeaderOrderManageAction, expectPrice: number, newPrice?: number): Promise<LeaderOrderManageResult> => {
    const base = { type: 'leader-order-managed' as const, operationId: `manage:${newId()}`, action, checkedAt: Date.now() };
    const blocked = (text: string): LeaderOrderManageResult => ({ ...base, status: 'blocked', blockers: [{ code: 'local-exec', text }] });
    if (!availableRef.current) return blocked(NOT_READY);
    const current = stateRef.current;
    const sym = symbolRef.current;
    const list = current?.orders.filter((order) => order.symbol === sym) ?? [];
    const finish = (reply: Reply): LeaderOrderManageResult => (reply.ok
      ? { ...base, status: 'acknowledged', blockers: [] }
      : reply.sent === false ? blocked(reply.error ?? 'Neodesláno.') : { ...base, status: 'unknown', blockers: [], reason: reply.error ?? 'Výsledek není znám — ověř stav.' });
    const finishThrough = (out: { reply: Reply; closed: string | null }): LeaderOrderManageResult => (out.closed ? { ...finish(out.reply), reason: out.closed } : finish(out.reply));
    if (silentRef.current && action !== 'close-position') return blocked('Místní proces neodpovídá — nic se neodeslalo. Zavřít pozici jde.');
    const replaceEntry = async (entry: LocalExecOrderView, change: { price?: number; stopPrice?: number; targetPrice?: number }): Promise<LeaderOrderManageResult> => {
      setHeldEntry(entry);
      try { return finish(await send({ op: 'replace-entry', clientId: newId(), orderId: entry.orderId, ...change })); } finally { setHeldEntry(null); }
    };
    if (action === 'move-stop' || action === 'move-target') {
      const role = action === 'move-stop' ? 'stop' : 'target';
      const view = rithmicLegView(list, current?.positions.find((item) => item.symbol === sym)?.netQuantity ?? 0);
      const legs = role === 'stop' ? view.stops : view.targets;
      const leg = role === 'stop' ? view.stop : view.target;
      // Čekající vstup: jeho SL/TP ještě nejsou příkazy. Služba vstup zruší a zadá znovu s novou cenou nohy.
      const waitingEntry = !leg && !current?.positions.some((item) => item.symbol === sym) ? list.find((order) => order.role === 'entry' && order.status === 'working') : undefined;
      if (waitingEntry) {
        const planned = role === 'stop' ? waitingEntry.plannedStop : waitingEntry.plannedTarget;
        if (planned === undefined) return blocked(`Čekající vstup ${role === 'stop' ? 'SL' : 'TP'} nemá.`);
        if (planned !== expectPrice) return blocked('Stav se mezitím změnil — čára už neodpovídá příkazu u Rithmicu.');
        if (typeof newPrice !== 'number') return blocked('Chybí nová cena.');
        measure(action === 'move-stop' ? 'Posun SL vstupu → čára' : 'Posun TP vstupu → čára', (s) => s.orders.some((order) => order.symbol === sym && order.role === 'entry' && (role === 'stop' ? order.plannedStop : order.plannedTarget) === newPrice));
        return replaceEntry(waitingEntry, role === 'stop' ? { stopPrice: newPrice } : { targetPrice: newPrice });
      }
      if (!leg) return blocked(`Pozice nemá ${role === 'stop' ? 'SL' : 'TP'} — přidej ho čipem u čáry pozice, nebo pozici zavři.`);
      if (leg.price !== expectPrice) return blocked('Stav se mezitím změnil — čára už neodpovídá příkazu u Rithmicu.');
      if (typeof newPrice !== 'number') return blocked('Chybí nová cena.');
      // Hlavní čára = nohy na TÉTO ceně. Části s jinou cenou mají vlastní čáry a tímto tahem se nehýbou (dřív se
      // všechny nohy role srovnaly na jednu cenu — u nezávislých částí by to tiše změnilo ochranu ostatních).
      // Dělí se jen v režimu víc vstupů (části jsou nezávislé). Jinak dosavadní chování: tah i BE hýbou celou pozicí
      // a nohy rozjeté skluzem přikoupení srovnají na jednu cenu.
      // Samostatný SL zbytku (`uiprot-`) není noha vstupu: služba ho mezi nohy role nepočítá, posouvá se sám.
      const entryLegs = legs.filter((order) => !order.tag?.startsWith('uiprot-'));
      const same = leg.tag?.startsWith('uiprot-') ? [leg] : current?.multiEntry === true ? entryLegs.filter((order) => sameLineRef.current(order.price, leg.price)) : entryLegs;
      if (same.length > 1) {
        measure(action === 'move-stop' ? 'Posun SL → čára' : 'Posun TP → čára', (s) => s.orders.filter((order) => same.some((item) => item.orderId === order.orderId)).every((order) => order.price === newPrice));
        const account = helloRef.current?.account ?? null;
        const netBefore = stateRef.current?.positions.find((item) => item.symbol === sym)?.netQuantity ?? 0;
        const moved = await send({ op: 'move-legs', symbol: sym, role, price: newPrice, expect: same.map((order) => ({ orderId: order.orderId, price: order.price! })), ...(same.length < entryLegs.length ? { subset: true } : {}) });
        return role === 'stop' ? finishThrough(await closeIfStopThrough(moved, { newPrice, account, symbol: sym, legs: same, netBefore })) : finish(moved);
      }
      const single = same[0] ?? leg;
      measure(action === 'move-stop' ? 'Posun SL → čára' : 'Posun TP → čára', (s) => s.orders.some((order) => order.orderId === single.orderId && order.price === newPrice));
      const account = helloRef.current?.account ?? null;
      const netBefore = stateRef.current?.positions.find((item) => item.symbol === sym)?.netQuantity ?? 0;
      const moved = await send({ op: 'move', orderId: single.orderId, price: newPrice });
      return role === 'stop' ? finishThrough(await closeIfStopThrough(moved, { newPrice, account, symbol: sym, legs: [single], netBefore })) : finish(moved);
    }
    if (action === 'move-limit') {
      // Posun čekajícího Limitu: služba posouvá jen vlastní Limit; SL/TP jsou u Rithmicu vzdálenosti od vstupu,
      // takže se posunou s ním (graf je ukáže podle stavu služby).
      const entry = list.find((order) => order.role === 'entry' && order.status === 'working' && order.price === expectPrice);
      if (!entry) return blocked('Čekající vstup s touto cenou už u Rithmicu není.');
      if (typeof newPrice !== 'number') return blocked('Chybí nová cena.');
      // Posun čekajícího vstupu = výměna: služba ho zruší a zadá znovu na nové ceně (SL/TP zůstanou na svých cenách;
      // Rithmic jejich vzdálenosti u čekajícího vstupu měnit neumí). Platí i pro vstup bez noh a pro víc kontraktů —
      // zrušení se potvrzuje s nulovým plněním, takže částečně vyplněný vstup se nevymění.
      measure(entry.entryType === 'Stop' ? 'Posun Stopu → čára' : 'Posun Limitu → čára', (s) => s.orders.some((order) => order.symbol === sym && order.role === 'entry' && order.status === 'working' && order.price === newPrice));
      return replaceEntry(entry, { price: newPrice });
    }
    if (action === 'cancel-entry') {
      const entry = list.find((order) => order.role === 'entry' && order.price === expectPrice);
      if (!entry) return blocked('Čekající vstup s touto cenou už u Rithmicu není.');
      measure('Zrušení vstupu → čára pryč', (s) => !s.orders.some((order) => order.orderId === entry.orderId));
      return finish(await send({ op: 'cancel', orderId: entry.orderId }));
    }
    if (action === 'close-position') {
      measure('Zavření pozice → čáry pryč', (s) => !s.positions.some((item) => item.symbol === sym) && !s.orders.some((order) => order.symbol === sym));
      setClosingUntil(Date.now() + 4_000);
      const raw = await send({ op: 'flatten', clientId: newId(), symbol: sym });
      const reply = rithmicFlattenReply(raw);
      if (!reply.ok) setClosingUntil(0);
      return finish(reply);
    }
    return blocked('Tuhle akci místní služba zatím neumí.');
  }, [send]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Akce na DALŠÍM příkazu (viz `extraOrders`): cíl je id příkazu u brokera, cena je jen kontrola „co jsem viděl“.
   * Čekající vstup: zrušit, posunout (výměna za nový na nové ceně), posunout jeho plánovaný SL/TP. Noha pozice: posun.
   */
  const onManageOrder = useCallback(async (target: { type: 'order' | 'leg'; orderId: string }, action: 'move' | 'cancel', kind: 'entry' | 'stopLoss' | 'takeProfit', expectPrice: number, newPrice?: number): Promise<LeaderOrderManageResult> => {
    const base = { type: 'leader-order-managed' as const, operationId: `manage:${newId()}`, action: (action === 'cancel' ? 'cancel-entry' : kind === 'entry' ? 'move-limit' : kind === 'stopLoss' ? 'move-stop' : 'move-target') as LeaderOrderManageAction, checkedAt: Date.now() };
    const blocked = (text: string): LeaderOrderManageResult => ({ ...base, status: 'blocked', blockers: [{ code: 'local-exec', text }] });
    if (!availableRef.current) return blocked(NOT_READY);
    if (silentRef.current) return blocked('Místní proces neodpovídá — nic se neodeslalo. Zavřít pozici jde.');
    const sym = symbolRef.current;
    const order = stateRef.current?.orders.find((item) => item.orderId === target.orderId && item.symbol === sym && item.status === 'working');
    if (!order) return blocked('Tento příkaz už u Rithmicu nepracuje.');
    const finish = (reply: Reply): LeaderOrderManageResult => (reply.ok
      ? { ...base, status: 'acknowledged', blockers: [] }
      : reply.sent === false ? blocked(reply.error ?? 'Neodesláno.') : { ...base, status: 'unknown', blockers: [], reason: reply.error ?? 'Výsledek není znám — ověř stav.' });
    const changed = 'Stav se mezitím změnil — čára už neodpovídá příkazu u Rithmicu.';
    if (target.type === 'leg') {
      if (action !== 'move' || kind === 'entry' || order.role !== (kind === 'stopLoss' ? 'stop' : 'target')) return blocked('Tuhle akci u nohy pozice služba neumí.');
      if (order.price !== expectPrice) return blocked(changed);
      if (typeof newPrice !== 'number') return blocked('Chybí nová cena.');
      measure(kind === 'stopLoss' ? 'Posun SL části → čára' : 'Posun TP části → čára', (s) => s.orders.some((item) => item.orderId === order.orderId && item.price === newPrice));
      return finish(await send({ op: 'move', orderId: order.orderId, price: newPrice }));
    }
    if (order.role !== 'entry') return blocked(changed);
    if (action === 'cancel') {
      if (order.price !== expectPrice) return blocked(changed);
      measure('Zrušení vstupu → čára pryč', (s) => !s.orders.some((item) => item.orderId === order.orderId && item.status === 'working'));
      return finish(await send({ op: 'cancel', orderId: order.orderId }));
    }
    if (typeof newPrice !== 'number') return blocked('Chybí nová cena.');
    if (kind === 'entry') {
      if (order.price !== expectPrice) return blocked(changed);
      measure('Posun čekajícího vstupu → čára', (s) => s.orders.some((item) => item.role === 'entry' && item.status === 'working' && item.price === newPrice));
      return finish(await send({ op: 'replace-entry', clientId: newId(), orderId: order.orderId, price: newPrice }));
    }
    const planned = kind === 'stopLoss' ? order.plannedStop : order.plannedTarget;
    if (planned === undefined) return blocked(`Čekající vstup ${kind === 'stopLoss' ? 'SL' : 'TP'} nemá.`);
    if (planned !== expectPrice) return blocked(changed);
    measure(kind === 'stopLoss' ? 'Posun SL vstupu → čára' : 'Posun TP vstupu → čára', (s) => s.orders.some((item) => item.role === 'entry' && (kind === 'stopLoss' ? item.plannedStop : item.plannedTarget) === newPrice));
    return finish(await send({ op: 'replace-entry', clientId: newId(), orderId: order.orderId, ...(kind === 'stopLoss' ? { stopPrice: newPrice } : { targetPrice: newPrice }) }));
  }, [send]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * SL/TP otevřené pozice přes čipy a čáry grafu (cesta `onBareLeg` obrazovky): přidat jde JEN jeden
   * SL nebo jeden TP k pozici bez jiného příkazu; posun jen ceny; odebrat jde jen samostatnou ochranu.
   * Všechno znovu ověřuje služba.
   */
  const onBareLeg = useCallback(async (_seen: BareLeaderTrade, intent: LiveBareLegIntent): Promise<LeaderOrderManageResult> => {
    const action: LeaderOrderManageAction = intent.kind === 'add' ? 'add-leg' : intent.kind === 'remove' ? 'remove-leg' : intent.leg === 'stopLoss' ? 'move-stop' : 'move-target';
    const base = { type: 'leader-order-managed' as const, operationId: `leg:${newId()}`, action, checkedAt: Date.now() };
    const blocked = (text: string): LeaderOrderManageResult => ({ ...base, status: 'blocked', blockers: [{ code: 'local-exec', text }] });
    const finish = (reply: Reply): LeaderOrderManageResult => (reply.ok
      ? { ...base, status: 'acknowledged', blockers: [] }
      : reply.sent === false ? blocked(reply.error ?? 'Neodesláno.') : { ...base, status: 'unknown', blockers: [], reason: reply.error ?? 'Výsledek není znám — ověř stav.' });
    const finishThrough = (out: { reply: Reply; closed: string | null }): LeaderOrderManageResult => (out.closed ? { ...finish(out.reply), reason: out.closed } : finish(out.reply));
    if (!availableRef.current) return blocked(NOT_READY);
    if (silentRef.current) return blocked('Místní proces neodpovídá — nic se neodeslalo. Zavřít pozici jde.');
    const sym = symbolRef.current;
    const list = stateRef.current?.orders.filter((order) => order.symbol === sym) ?? [];
    const role = intent.leg === 'stopLoss' ? 'stop' : 'target';
    const name = role === 'stop' ? 'SL' : 'TP';
    const view = rithmicLegView(list, stateRef.current?.positions.find((item) => item.symbol === sym)?.netQuantity ?? 0);
    const legs = role === 'stop' ? view.stops : view.targets;
    const leg = legs.length ? (role === 'stop' ? view.stop : view.target) : null;
    if (intent.kind === 'add') {
      // SL pro nekrytý zbytek pozice složené z víc částí: služba ho zadá jen na kusy, které žádný vstup nekryje.
      const heldNow = Math.abs(stateRef.current?.positions.find((item) => item.symbol === sym)?.netQuantity ?? 0);
      const stopCovered = view.stops.reduce((sum, order) => sum + (order.quantity - order.filledQuantity), 0);
      if (role === 'stop' && stateRef.current?.multiManage === true && list.some((order) => order.entryId !== undefined || order.role === 'entry')
        && stopCovered < heldNow && !list.some((order) => order.status === 'working' && order.tag?.startsWith('uiprot-'))) {
        measure('Přidání SL zbytku → čára', (s) => s.orders.some((order) => order.symbol === sym && order.status === 'working' && order.tag?.startsWith('uiprot-') === true));
        return finish(await send({ op: 'protect', clientId: newId(), symbol: sym, kind: 'stop', price: intent.price }));
      }
      if (leg) return blocked(`Pozice už ${name} má.`);
      // Druhá noha: jde jen k JEDNÉ samostatné ochraně opačného druhu — služba ji zruší a obě zadá znovu jako
      // svázaný pár (vyplnění jedné pak druhou zruší burza). Jestli to opravdu jde, rozhodne služba.
      const others = list.filter((order) => order.status === 'working' || order.status === 'pending');
      // Totéž k jediné noze ZE VSTUPU (vstup odešel jen se SL nebo jen s TP) na celou pozici.
      const opposite = role === 'stop' ? 'target' : 'stop';
      // Vstup vyplněný po částech má jednu nohu za každé vyplnění (SL 1 + 3 ks, 8. 12. 2026): bere se celá sada
      // nohou JEDNOHO vstupu se stejnou cenou, která dohromady kryje celou pozici.
      const soleEntryLeg = others.length >= 1 && others[0].entryId !== undefined
        && others.every((order) => order.entryId === others[0].entryId && order.role === opposite && order.price === others[0].price)
        && others.reduce((sum, order) => sum + order.quantity - order.filledQuantity, 0) === heldNow;
      if (others.length > 0 && !soleEntryLeg && !(others.length === 1 && others[0].tag?.startsWith('uiprot-') && others[0].role === opposite)) {
        return blocked('Pozice už má pracující příkazy (SL/TP ze vstupu nebo čekající vstup) — další ochranu přidat nejde.');
      }
      measure(`Přidání ${name} → čára`, (s) => s.orders.some((order) => order.symbol === sym && order.role === role && order.status === 'working'));
      return finish(await send({ op: 'protect', clientId: newId(), symbol: sym, kind: role, price: intent.price }));
    }
    if (!leg) return blocked(`Pozice ${name} nemá.`);
    if (intent.kind === 'move') {
      if (leg.price !== intent.current) return blocked('Stav se mezitím změnil — čára už neodpovídá příkazu u Rithmicu.');
      // Jen nohy na ceně hlavní čáry; části s jinou cenou mají vlastní čáry (viz `onManageEntry`).
      const entryLegs = legs.filter((order) => !order.tag?.startsWith('uiprot-'));
      const same = leg.tag?.startsWith('uiprot-') ? [leg] : stateRef.current?.multiEntry === true ? entryLegs.filter((order) => sameLineRef.current(order.price, leg.price)) : entryLegs;
      if (same.length > 1) {
        measure(role === 'stop' ? 'Posun SL → čára' : 'Posun TP → čára', (s) => s.orders.filter((order) => same.some((item) => item.orderId === order.orderId)).every((order) => order.price === intent.price));
        const account = helloRef.current?.account ?? null;
        const netBefore = stateRef.current?.positions.find((item) => item.symbol === sym)?.netQuantity ?? 0;
        const moved = await send({ op: 'move-legs', symbol: sym, role, price: intent.price, expect: same.map((order) => ({ orderId: order.orderId, price: order.price! })), ...(same.length < entryLegs.length ? { subset: true } : {}) });
        return role === 'stop' ? finishThrough(await closeIfStopThrough(moved, { newPrice: intent.price, account, symbol: sym, legs: same, netBefore })) : finish(moved);
      }
      const single = same[0] ?? leg;
      measure(`Posun ${name} → čára`, (s) => s.orders.some((order) => order.orderId === single.orderId && order.price === intent.price));
      const account = helloRef.current?.account ?? null;
      const netBefore = stateRef.current?.positions.find((item) => item.symbol === sym)?.netQuantity ?? 0;
      const moved = await send({ op: 'move', orderId: single.orderId, price: intent.price });
      return role === 'stop' ? finishThrough(await closeIfStopThrough(moved, { newPrice: intent.price, account, symbol: sym, legs: [single], netBefore })) : finish(moved);
    }
    // Noha vstupu s ochranou se sama zrušit nedá (Rithmic by zrušil i sestru) — jen samostatná ochrana.
    if (!leg.tag?.startsWith('uiprot-')) return blocked(`${name} patří ke vstupu s ochranou — samotný zrušit nejde, jen zavřít pozici.`);
    measure(`Zrušení ${name} → čára pryč`, (s) => !s.orders.some((order) => order.orderId === leg.orderId));
    return finish(await send({ op: 'cancel', orderId: leg.orderId }));
  }, [send]); // eslint-disable-line react-hooks/exhaustive-deps

  // Služba potřebuje vědět, co karta ukazovala: na skutečném účtu potvrdí jen výskyt blokace z vykreslení, na kterém
  // se kliklo (dvojklik nebo stará karta by jinak smazaly blokaci, kterou nikdo neviděl). Jen číslo, nic se tím nepovoluje.
  const shownBlockedId = state?.blockedId ?? null;
  const ack = useCallback(() => send({ op: 'ack', shownBlockedId }), [send, shownBlockedId]);

  /**
   * Brzda: zavře pozici HNED, mimo zámek jednoho příkazu obrazovky — nečeká na visící vstup ani posun.
   * Nezávisí na ceně ani na čerstvosti stavu (službu smí zkusit vždy, když je spojení otevřené).
   * Vlastní pojistka jen proti dvojkliku; souběh se zavřením z obrazovky řeší služba (druhé zavření
   * čeká na první, nikdy dva exity). Nic se neopakuje.
   */
  const closingNow = useRef(false);
  const closeNow = useCallback(async (): Promise<{ status: 'sent' | 'blocked' | 'unknown'; text: string | null }> => {
    if (closingNow.current) return { status: 'blocked', text: 'Zavření už běží — počkej na výsledek.' };
    const sym = symbolRef.current;
    if (!sym) return { status: 'blocked', text: 'Kontrakt není znám — nic se neodeslalo.' };
    closingNow.current = true;
    try {
      setClosingUntil(Date.now() + 4_000);
      const raw = await send({ op: 'flatten', clientId: newId(), symbol: sym });
      const reply = rithmicFlattenReply(raw);
      if (!reply.ok) setClosingUntil(0);
      if (reply.ok) return { status: 'sent', text: null };
      if (reply.sent === false) return { status: 'blocked', text: reply.error ?? 'Neodesláno.' };
      // Nejistý výsledek od služby (ne jen timeout/výpadek) musí být vidět — brzda nejde přes hlášky obrazovky.
      return { status: 'unknown', text: reply.error ?? 'Výsledek není znám — ověř stav.' };
    } finally { closingNow.current = false; }
  }, [send]);

  /**
   * Částečné zavření: jen pozice ze dvou a více vlastních vstupů se SL i TP (každý vstup = jedna část).
   * Kolik kusů se zavře a jestli to opravdu jde, rozhoduje služba; tady je jen nabídka tlačítka.
   */
  const reducible = useMemo(() => {
    if (!net || Math.abs(net.netQuantity) < 2) return null;
    const own = (list: LocalExecOrderView[]) => list.length >= 1 && list.every((order) => order.status === 'working' && !order.tag?.startsWith('uiprot-') && order.entryId !== undefined);
    if (!own(legView.stops) || !own(legView.targets) || legView.stops.length !== legView.targets.length) return null;
    // JEDEN vstup s víc kusy: služba zmenší jeho ochranu o 1 ks a 1 ks zavře Marketem.
    if (legView.stops.length === 1) {
      const only = legView.stops[0];
      return only.quantity - only.filledQuantity >= 2 ? { entryId: only.entryId!, quantity: 1 } : null;
    }
    // Služba zavře část s méně ochranným SL; při shodě tu novější.
    const long = net.netQuantity > 0;
    const first = [...legView.stops].sort((a, b) => (long ? a.price! - b.price! : b.price! - a.price!) || (a.entryId! < b.entryId! ? 1 : -1))[0];
    return { entryId: first.entryId!, quantity: first.quantity - first.filledQuantity };
  }, [net?.netQuantity, legView.stops, legView.targets]); // eslint-disable-line react-hooks/exhaustive-deps
  const expectedEntryId = reducible?.entryId;
  const expectedQuantity = reducible?.quantity;
  const reducing = useRef(false);
  const reduceOne = useCallback(async (): Promise<{ status: 'sent' | 'blocked' | 'unknown'; text: string | null }> => {
    if (reducing.current) return { status: 'blocked', text: 'Částečné zavření už běží — počkej na výsledek.' };
    const sym = symbolRef.current;
    if (!sym) return { status: 'blocked', text: 'Kontrakt není znám — nic se neodeslalo.' };
    if (expectedEntryId === undefined || expectedQuantity === undefined) return { status: 'blocked', text: 'Část pozice už není k dispozici.' };
    reducing.current = true;
    try {
      const before = stateRef.current?.positions.find((item) => item.symbol === sym)?.netQuantity ?? 0;
      measure('Částečné zavření → pozice menší', (s) => Math.abs(s.positions.find((item) => item.symbol === sym)?.netQuantity ?? 0) < Math.abs(before));
      const reply = await send({ op: 'reduce', clientId: newId(), symbol: sym, expectedPosition, expectedEntryId, expectedQuantity });
      if (reply.ok) return { status: 'sent', text: null };
      return reply.sent === false ? { status: 'blocked', text: reply.error ?? 'Neodesláno.' } : { status: 'unknown', text: reply.error ?? 'Výsledek není znám — ověř stav.' };
    } finally { reducing.current = false; }
  }, [send, expectedPosition, expectedEntryId, expectedQuantity]);
  // × u SL/TP jen když ho služba opravdu provede: právě jedna samostatná ochrana (ne noha vstupu, ne svázaný pár).
  const standalone = orders.filter((order) => order.status === 'working' && order.tag?.startsWith('uiprot-') === true);
  const legsRemovable = standalone.length === 1 && orders.filter((order) => order.status === 'working' && (order.role === 'stop' || order.role === 'target')).length === 1;
  // Šipky vstupu a výstupu v grafu z vyplnění brokera (poslední nebo právě otevřený obchod). Jen zobrazení.
  // První záznam kontraktu = poslední/otevřený obchod, další = dřívější zavřené (služba od 25. 11. 2026).
  const symbolMarks = state?.marks?.filter((item) => item.symbol === symbol) ?? [];
  const marks = symbolMarks[0] ?? null;
  const pastMarks = symbolMarks.slice(1).filter((item) => item.open === false && item.fills.length > 0);
  const marksKey = marks ? `${marks.open}:${[marks, ...pastMarks].map((item) => item.fills.map((fill) => `${fill.id}@${fill.price}`).join('|')).join('/')}` : 'none';
  const liveFills = useMemo(() => liveChartFills(marks && marks.fills.length ? { fills: marks.fills, open: marks.open, symbol, past: pastMarks.map((item) => item.fills) } : null), [marksKey, symbol]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    alertWatch, sendAlertCommand, onAlertFired,
    /** Stálý obchod (služba pod launchd): stav zastavení, důvod blokace vstupů, zda nejde ani zavřít. Jen zobrazení. */
    alwaysTrading: hello?.alwaysTrading === true, tradingHalt, tradingBlocked,
    /** Tento klient je Mac, kde služba běží (služba posílá PID jen místním klientům) — jen tady jde obchod povolit. */
    localAdmin: typeof hello?.maintenancePid === 'number', closeBlocked, changeTradingHalt,
    copier, sendCopier,
    /** Pravidla dne ze služby (jen zobrazení) a příkazy pro ně. */
    risk, sendRisk,
    /** Účty přihlášení a výběr účtu pohledu (§26/§27). `accountViews` = služba umí víc účtů. */
    rmsBudget,
    serviceAccounts, accountViews: hello?.views === true, defaultAccount: hello?.defaultAccount ?? null, selectAccount, refreshAccounts, defaultChoices, chooseDefaultAccount,
    liveFills,
    legsRemovable,
    reducible, reduceOne,
    authFailed,
    link, system: hello?.system ?? null, symbol, price, state, events, position, marketData,
    available, helloFresh, readOnly, limits, maxContracts, accountName: hello?.account, accountClosedPnl: closedPnl, accountClosedFees: closedFees, commandInFlight: commandSlow, closeOnly: hello?.closeOnly, liveAccount: hello?.live === true, workingOrders: orders.filter((order) => order.status === 'working' && order.role === 'other' && !hideOwnExit(order, state?.blocked)).length, entryReady, entryBlockedReason, silent,
    /** Je co zavírat nebo se to neví: pozice, pracující příkaz, nebo stav není znám. Jen pro nabídku brzdy. */
    mayHaveExposure: state === null || net != null || orders.some(order => order.status === 'working'), uncertain, dismissUncertain: clearUncertain, closeNow, tickSize: hello?.tickSize ?? null, pointValue: hello?.pointValue ?? null,
    averagePrice: net?.averagePrice ?? null,
    workingView, onPlaceEntry, onManageEntry, onBareLeg, bareLegTrade, ack, scaleIn, legsNote: legView.note,
    extraOrders, onManageOrder, legCoverage, legCoverageTotal, restStop,
  };
}
