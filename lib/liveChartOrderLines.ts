import type { BacktestChartOrderLine } from '../services/backtestOrderLines';
import { BE_PLUS_TICKS, BE_THROUGH_CLOSE_TICKS, MNQ_TICK, TIGHTEN_MIN_TICKS, breakEvenStop, liveShownOpenPnl, tightenBlockReason, type LiveChartPositionSummary } from './liveChartPosition';
import { pendingLegSideProblem } from './leaderOrderManage';
import { liveUnverifiedActionBlock } from './liveChartRiskPolicy';
import { liveBareLineId } from './liveBareCloseUi';

/**
 * Živá pozice leadera v grafu stejnými štítky jako návrh (Aurora odznaky
 * `BacktestOrderLinesOverlay`). Jen zobrazení a záměr uživatele: tažení SL/TP,
 * BE a × se převedou na `manage-leader-order`, který worker celý ověří u brokera
 * (INV-UI-01..04). Ceny jsou z read modelu brokera, nikdy z TV/IBKR.
 */

export const LIVE_POSITION_OWNER = 'live-position';
/** Čára čekajícího přikoupení do pozice (3. 11. 2026): × = zrušit jen přikoupení, ne pozici. */
export const LIVE_PENDING_ADD_LINE_ID = `${LIVE_POSITION_OWNER}:pending-add`;
const LONG_COLOR = '#2563eb';
const SHORT_COLOR = '#e11d48';
const SL_COLOR = '#ef4444';
const TP_COLOR = '#0f9f8f';
const MUTED_COLOR = '#64748b';

const signedUsd = (value: number) => `${value >= 0 ? '+' : '−'}$${Math.abs(value).toFixed(2)}`;

export interface LivePositionLineControls {
  /** Spravovatelný obchod leadera (vlastní nebo sledovaný) v pohledu skupiny / leadera. */
  manageable: boolean;
  /** Worker umí zavřít obchod (fáze 2d) a kopírka je čerstvě zapnutá — × u pozice. */
  canClose?: boolean;
  /** Průměrný vstup leadera od workeru — podklad pro BE. */
  entryAvg: number | null;
  /**
   * Odeslaný posun čekající na potvrzení (10. 11. 2026): skutečná čára ZŮSTÁVÁ na ceně
   * z read modelu brokera (ochrana tam dál je), netáhne se a má štítek „mění se“. Tlumenou
   * čekající čáru na nové ceně kreslí záměr desku (`lib/liveChartIntent.ts`), jen zobrazení.
   */
  pending?: { entry?: number; stopLoss?: number; takeProfit?: number };
  /**
   * Worker umí posunout SL/TP nevyplněného vstupu a TP blíž k trhu
   * (`manual-order-pending-legs-v1`). Bez něj dnešní chování.
   */
  pendingLegs?: boolean;
  moveLimit?: boolean;
  /**
   * Kolik kusů pozice kryje čára SL / TP (části pozice smí mít různou ochranu nebo žádnou). Chybí = celá pozice.
   * Jen do štítku: „SL 1/3" místo „SL 3", aby čára nevypadala jako ochrana celé pozice.
   */
  legQuantity?: { stopLoss?: number; takeProfit?: number } | null;
  /** SL kryje jen část pozice a služba umí přidat SL nekrytému zbytku: čip „+ SL" zůstává i vedle čáry SL. */
  restStop?: boolean;
  /** Distinct group capability: aggregate chart quantity may exceed the leader quantity. */
  groupLimitMove?: boolean;
  groupLimitStateHash?: string | null;
  /** Čekající Limit/Stop bez SL/TP jde táhnout (capability `manual-order-move-bare-entry-v1`). */
  moveBareEntry?: boolean;
  /** Jeden účet přes Rithmic: táhnout jde čekající Limit i Stop vstup s libovolným množstvím, s ochranou i bez. */
  stopEntryMove?: boolean;
  /**
   * Štítky „+ SL“ / „+ TP“ u holé pozice (Market bez nohou): `missing` nohy se ještě dají vytáhnout,
   * `canSend` = obě jsou v návrhu a na čáře je tlačítko odeslání. Tah mění jen návrh, odchází až klik.
   */
  attachChips?: { missing: ReadonlyArray<'stopLoss' | 'takeProfit'>; canSend: boolean } | null;
  /**
   * SL a TP po jedné (worker `manual-order-single-leg-v1`): čip chybějící nohy, tah i × na čáře jdou hned k brokerovi.
   * `attachChips` se pak nepoužívá.
   */
  bareLegs?: boolean;
  /**
   * `false` = SL/TP nejdou odebrat jednotlivě (nohy ochrany vstupu nebo svázaný pár — zrušení jedné ruší obě):
   * čára nemá ×, aby při SL na vstupní ceně (BE) nepřekrýval × pozice. Nezadáno = dosavadní chování.
   */
  legRemovable?: boolean;
  /** Čekající přikoupení do pozice (worker `leaderPositions`) — vlastní čára s × (zrušit). */
  pendingAdd?: { price: number | null; quantity: number; orderType: string; label?: string } | null;
  /**
   * C8 (4. 11. 2026): vlastní holý Market bez SL/TP, který worker umí zavřít (`liveBareCloseOffer`
   * s `enabled`). Čára vstupu pak nese id cíle (`liveBareLineId`).
   */
  bareClose?: { entryOperationId: string } | null;
  pointValue: number;
  /** Živé P&L jen do štítku (`liveDisplayOpenPnl`); null = číslo brokera bez poplatků. Nic nerozhoduje (INV-UI-04). */
  displayOpenPnl?: number | null;
}

/** Tlačítko na čáře holé pozice: odešle nohy vytažené ze štítků. */
export const LIVE_ATTACH_SEND_ACTION = 'send-attach';

/** Proč posun nejde poslat (UI předkontrola; rozhoduje worker a broker). null = smí. */
export function liveLineMoveBlockReason(
  summary: LiveChartPositionSummary,
  kind: 'entry' | 'stopLoss' | 'takeProfit',
  price: number,
  /**
   * `stopEntryMove` (jeden účet přes Rithmic): táhnout jde i čekající Stop; SL/TP při posunu vstupu ZŮSTÁVAJÍ na svých
   * cenách (služba vstup zruší a zadá znovu), takže nová cena vstupu musí ležet mezi nimi. Vstup smí mít i jen jednu nohu.
   */
  options: { pendingLegs?: boolean; moveLimit?: boolean; groupLimitMove?: boolean; moveBareEntry?: boolean; stopEntryMove?: boolean; throughTicks?: number } = {},
): string | null {
  // Neověřená pozice: jen utažení SL (politika `lib/liveChartRiskPolicy.ts`); pak běžné kontroly.
  const policy = liveUnverifiedActionBlock(summary, kind === 'entry' ? { kind: 'move-limit' }
    : kind === 'takeProfit' ? { kind: 'move-target' } : { kind: 'move-stop', newPrice: price });
  if (policy) return policy;
  // Holý Limit/Stop: nohy nejsou; jestli by se nová cena vyplnila hned, rozhodne worker podle své kotace.
  if (kind === 'entry' && options.moveBareEntry && summary.kind === 'pending' && summary.stop == null && summary.target == null) {
    if (options.stopEntryMove) return null; // služba vstup vymění (zruší a zadá znovu) — jde s libovolným množstvím
    return summary.entryType?.toLowerCase() === 'limit' ? null : 'Posun Stopu bez SL/TP zatím nejde — zruš ho × a zadej znovu.';
  }
  if (kind === 'entry') {
    const entryType = summary.entryType?.toLowerCase();
    const stopEntry = options.stopEntryMove === true && entryType === 'stop';
    if (!(options.moveLimit || options.groupLimitMove) || summary.kind !== 'pending' || !(entryType === 'limit' || stopEntry)) return 'Posouvat jde jen čekající Limit podporovaný workerem.';
    if (!options.groupLimitMove && !options.stopEntryMove && summary.quantity !== 1) return stopEntry ? 'Posun vstupu jde zatím jen u 1 kontraktu.' : 'Posun limitu jde zatím jen u 1 kontraktu.';
    if (options.stopEntryMove) {
      // SL/TP stojí: nový vstup musí zůstat na správné straně každé nohy, kterou má.
      return (summary.stop != null ? pendingLegSideProblem('stopLoss', summary.side, price, stopEntry ? 'Stop' : 'Limit', summary.stop) : null)
        ?? (summary.target != null ? pendingLegSideProblem('takeProfit', summary.side, price, stopEntry ? 'Stop' : 'Limit', summary.target) : null);
    }
    if (summary.stop == null || summary.target == null) return 'Ochranné ceny vstupu nejsou známé.';
    return pendingLegSideProblem('stopLoss', summary.side, price, 'Limit', summary.stop)
      ?? pendingLegSideProblem('takeProfit', summary.side, price, 'Limit', summary.target);
  }
  if (summary.kind !== 'position') {
    if (!options.pendingLegs) return 'Posun jde až u vyplněné pozice.';
    const current = kind === 'stopLoss' ? summary.stop : summary.target;
    if (current == null) return `${kind === 'stopLoss' ? 'SL' : 'TP'} vstupu není známý.`;
    if (summary.entry == null) return 'Cena vstupu není známá.';
    return pendingLegSideProblem(kind, summary.side, summary.entry, summary.entryType ?? null, price);
  }
  if (kind === 'stopLoss') {
    if (summary.stop == null) return 'SL leadera není známý.';
    if (price === summary.stop) return null;
    if (summary.target != null && (summary.side === 'long' ? price >= summary.target : price <= summary.target)) {
      return `SL musí zůstat ${summary.side === 'long' ? 'pod' : 'nad'} TP.`;
    }
    return tightenBlockReason(summary.side, summary.stop, price, summary.mark, MNQ_TICK, options.throughTicks);
  }
  if (summary.target == null) return 'TP leadera není známý.';
  const toward = summary.side === 'long' ? price < summary.target : price > summary.target;
  if (!toward) return null;
  if (!options.pendingLegs) return 'TP jde posunout jen dál od trhu (blíž by se hned vyplnil).';
  if (summary.stop != null && (summary.side === 'long' ? price <= summary.stop : price >= summary.stop)) {
    return `TP musí zůstat ${summary.side === 'long' ? 'nad' : 'pod'} SL.`;
  }
  // Limit přes trh by se hned vyplnil: nový TP musí zůstat na ziskové straně trhu.
  if (summary.mark == null || !Number.isFinite(summary.mark)) return 'Cena trhu není známá — TP blíž teď nejde.';
  const gap = summary.side === 'long' ? price - summary.mark : summary.mark - price;
  return gap < TIGHTEN_MIN_TICKS * MNQ_TICK - 1e-9 ? `Nový TP je blíž než ${TIGHTEN_MIN_TICKS} ticků od trhu (nebo za ním) — hned by se vyplnil.` : null;
}

/** Stav tlačítka BE na štítku pozice. */
export function liveBreakEven(summary: LiveChartPositionSummary, entryAvg: number | null): { price: number | null; blocked: string | null } {
  // BE+2: vstup + 2 ticky do zisku (Filip 12. 12.). Když je trh už za touto cenou (do `BE_THROUGH_CLOSE_TICKS`), služba posun odmítne
  // a appka pozici zavře (`stopMoveExitReason`).
  const be = breakEvenStop(summary.side, entryAvg);
  const price = be == null ? null : Math.round((be + (summary.side === 'long' ? 1 : -1) * BE_PLUS_TICKS * MNQ_TICK) / MNQ_TICK) * MNQ_TICK;
  if (summary.kind !== 'position') return { price: null, blocked: 'BE jde až u vyplněné pozice.' };
  // Neověřená pozice: BE jen jako utažení SL (ne rozšíření).
  const policy = price != null ? liveUnverifiedActionBlock(summary, { kind: 'move-stop', newPrice: price }) : null;
  if (policy && summary.stop != null && price !== summary.stop) return { price, blocked: policy };
  // Rozjeté SL nohy (pozice z přikoupení) = žádná jedna cena SL: BE nejde, místo tichého kliknutí důvod.
  if (summary.stop == null) return { price, blocked: 'SL pozice není na jedné ceně (nebo není známý) — BE teď nejde.' };
  if (price == null) return { price, blocked: 'Průměrný vstup leadera není známý.' };
  if (summary.stop != null && price === summary.stop) return { price, blocked: 'SL už je na BE+2.' };
  // SL už je dál v zisku než BE+2: tlačítko by ochranu povolilo (kritik 12. 12.).
  if (summary.stop != null && (summary.side === 'long' ? summary.stop > price : summary.stop < price)) return { price, blocked: 'SL už je v zisku za BE+2.' };
  return { price, blocked: tightenBlockReason(summary.side, summary.stop, price, summary.mark, MNQ_TICK, BE_THROUGH_CLOSE_TICKS) };
}

/** Štítek čar pozice z neověřené projekce workeru (bez dokladu kontinuity). */
export const LIVE_UNVERIFIED_LINE_NOTE = 'neověřeno';
/** Tlumená barva všeho, co stojí na neověřeném stavu (čáry pozice i pracující příkazy). */
export const LIVE_UNVERIFIED_LINE_COLOR = MUTED_COLOR;
/** Proč akce z neověřené pozice neodejde (BE zašedlé, text u ostatních vrátí brána desku). */
export const LIVE_UNVERIFIED_ACTION_TITLE = 'Neověřeno — čekám na doklad workeru nebo čtení brokera; zavřít hned jde Flattenem.';

/**
 * Čáry z neověřené pozice (stav workeru bez dokladu / držený stav), checklist 10. 11. 2026:
 * tlumené a se štítkem „neověřeno“ (SL/TP nesmí vypadat jako potvrzená ochrana), ale ovládání
 * SNIŽUJÍCÍ riziko zůstává: × zavřít / zrušit vstup, tažení SL (jen utažení — ověří
 * `liveLineMoveBlockReason` i brána odeslání), BE (stav podle `liveBreakEven`), „+ SL/TP“.
 * Tažení TP / limitu a × odebrání nohy jsou vypnuté. Rozhoduje `lib/liveChartRiskPolicy.ts`.
 */
function unverifiedLines(lines: BacktestChartOrderLine[]): BacktestChartOrderLine[] {
  return lines.map(line => {
    const keepsCancel = line.kind === 'entry' && line.cancellable === true;
    const { cancelAction, ...rest } = line;
    return {
      ...rest,
      ...(keepsCancel && cancelAction ? { cancelAction } : {}),
      draggable: line.kind === 'stopLoss' ? line.draggable : false,
      cancellable: keepsCancel,
      color: LIVE_UNVERIFIED_LINE_COLOR,
      label: `${line.label} · ${LIVE_UNVERIFIED_LINE_NOTE}`,
    };
  });
}

export function livePositionChartLines(summary: LiveChartPositionSummary, controls: LivePositionLineControls): BacktestChartOrderLine[] {
  const lines = positionLines(summary, controls);
  return summary.unverified === true ? unverifiedLines(lines) : lines;
}

function positionLines(summary: LiveChartPositionSummary, controls: LivePositionLineControls): BacktestChartOrderLine[] {
  const entry = summary.entry;
  if (entry == null || !Number.isFinite(entry)) return [];
  const long = summary.side === 'long';
  const dir = long ? 1 : -1;
  const position = summary.kind === 'position';
  const legsLive = position && controls.bareLegs === true;
  const canMove = legsLive || (controls.manageable && (position || controls.pendingLegs === true));
  const scope = summary.scopeLabel ? ` ${summary.scopeLabel}` : '';
  const levelLabel = (kind: 'stopLoss' | 'takeProfit', at: number, note?: string, from: number = entry) => {
    const covered = position ? controls.legQuantity?.[kind] : undefined;
    const quantity = covered != null && covered > 0 && covered < summary.quantity ? covered : summary.quantity;
    const pnl = (at - from) * dir * quantity * controls.pointValue;
    return `${kind === 'stopLoss' ? 'SL' : 'TP'} ${quantity === summary.quantity ? quantity : `${quantity}/${summary.quantity}`}  ${signedUsd(pnl)} · ${Math.abs(at - from).toFixed(2)} b${note ? ` · ${note}` : ''}`;
  };
  // Holá pozice bez SL nemá co posouvat na BE.
  const be = controls.manageable || (legsLive && summary.stop != null) ? liveBreakEven(summary, controls.entryAvg ?? (legsLive ? entry : null)) : null;
  const openPnl = liveShownOpenPnl(summary, controls.displayOpenPnl);
  // Fill wins immediately: a pending move must never overwrite the actual position entry.
  const pendingEntry = position ? undefined : controls.pending?.entry;
  // Skutečný příkaz zůstává na ceně brokera; novou cenu kreslí tlumená čára záměru.
  const displayEntry = entry;
  const entryLabel = position
    ? `${long ? 'LONG' : 'SHORT'} ${summary.quantity}${scope}  ${entry.toFixed(2)}${openPnl != null ? ` · ${signedUsd(openPnl)}` : ''}`
    : `${long ? 'BUY' : 'SELL'} ${summary.quantity} ${(summary.entryType ?? '').toUpperCase()}${scope}  ${displayEntry.toFixed(2)} · čeká na vyplnění`;
  // Holá pozice (C8): × jen s nabídkou workeru, id cíle v id čáry (klíč × i Shift+X).
  const bare = position && controls.bareClose ? controls.bareClose : null;
  const lines: BacktestChartOrderLine[] = [{
    id: bare ? liveBareLineId(bare.entryOperationId) : `${LIVE_POSITION_OWNER}:entry`, ownerId: LIVE_POSITION_OWNER, ownerType: position ? 'position' : 'order', kind: 'entry',
    price: displayEntry,
    ...(controls.groupLimitStateHash ? { groupLimitStateHash: controls.groupLimitStateHash } : {}),
    color: position ? (openPnl == null ? (long ? LONG_COLOR : SHORT_COLOR) : openPnl >= 0 ? '#059669' : SL_COLOR) : MUTED_COLOR,
    label: `${entryLabel}${pendingEntry != null ? ' · mění se' : ''}`,
    draggable: controls.manageable && !position && pendingEntry == null && (controls.moveBareEntry === true && summary.stop == null && summary.target == null
      // Stop až po ověření na DEMO (worker `BARE_STOP_MOVE_VERIFIED`).
      ? summary.entryType?.toLowerCase() === 'limit' || (controls.stopEntryMove === true && summary.entryType?.toLowerCase() === 'stop')
      : (controls.groupLimitMove === true || (controls.moveLimit === true && (summary.quantity === 1 || controls.stopEntryMove === true))) && (summary.entryType?.toLowerCase() === 'limit' || (controls.stopEntryMove === true && summary.entryType?.toLowerCase() === 'stop'))) && pendingEntry == null,
    // Čekající vstup: × = zrušit vstup (celé OSO). Pozice: × = zavřít obchod (leader, kopírka zavře kopie).
    cancellable: bare != null || (controls.manageable && (!position || controls.canClose === true)),
    cancelAction: position ? 'close-position' : 'cancel-order',
    // Všechno jedním kliknutím (Filip 5. 11.); dvojklik a změněnou čáru hlídá `liveLineClick` overlaye.
    ...(be && position ? {
      actions: [{
        id: 'break-even', label: 'BE+2', disabled: be.blocked != null,
        title: be.blocked ?? `SL na BE+2 leadera ${be.price?.toFixed(2)} (bez poplatků); je-li trh už za ní, pozice se zavře`,
      }],
    } : {}),
    // Tah nové nohy z čáry pozice ukazuje výsledek v USD hned při prvním natažení (Filip 8. 12.).
    ...(position ? { bracketLabelAt: (kind: Exclude<BacktestChartOrderLine['kind'], 'entry'>, next: number) => levelLabel(kind === 'stopLoss' ? 'stopLoss' : 'takeProfit', next) } : {}),
    ...(legsLive && (summary.stop == null || summary.target == null || controls.restStop === true) ? {
      addableBrackets: [...(summary.stop == null || controls.restStop === true ? ['stopLoss' as const] : []), ...(summary.target == null && controls.restStop !== true ? ['takeProfit' as const] : [])],
    } : {}),
    ...(position && !legsLive && controls.attachChips ? {
      ...(controls.attachChips.missing.length > 0 ? { addableBrackets: [...controls.attachChips.missing] } : {}),
      ...(controls.attachChips.canSend ? { actions: [{ id: LIVE_ATTACH_SEND_ACTION, label: 'Odeslat SL a TP', title: 'Odešle obě nohy k brokerovi' }] } : {}),
    } : {}),
  }];
  for (const kind of ['stopLoss', 'takeProfit'] as const) {
    const live = kind === 'stopLoss' ? summary.stop : summary.target;
    const pendingPrice = kind === 'stopLoss' ? controls.pending?.stopLoss : controls.pending?.takeProfit;
    // Čára stojí na ceně brokera i během posunu (ochrana tam dál je, dokud broker nepotvrdí).
    const at = live;
    if (at == null) continue;
    lines.push({
      id: `${LIVE_POSITION_OWNER}:${kind}`, ownerId: LIVE_POSITION_OWNER, ownerType: position ? 'position' : 'order', kind,
      price: at,
      ...(controls.groupLimitStateHash ? { groupLimitStateHash: controls.groupLimitStateHash } : {}),
      color: kind === 'stopLoss' ? SL_COLOR : TP_COLOR,
      label: levelLabel(kind, at, pendingPrice != null ? 'mění se' : position ? (kind === 'stopLoss' ? summary.fillNote : undefined) : 'čeká na vstup'),
      labelAt: next => levelLabel(kind, next),
      // Čekající vstup: při tažení vstupu noha stojí a mění se jen její výsledek (a kreslí se podbarvená zóna).
      ...(!position ? { labelForEntry: (nextEntry: number) => levelLabel(kind, at, 'čeká na vstup', nextEntry) } : {}),
      draggable: canMove && pendingPrice == null,
      // Chvění při kliknutí nesmí poslat skutečný posun.
      dragDeadZonePx: 4,
      ...(legsLive && pendingPrice == null && controls.legRemovable !== false ? { cancellable: true, cancelAction: 'remove-bracket' as const } : {}),
    });
  }
  const add = controls.pendingAdd;
  if (position && add && add.price != null && Number.isFinite(add.price)) {
    lines.push({
      id: LIVE_PENDING_ADD_LINE_ID, ownerId: LIVE_POSITION_OWNER, ownerType: 'order', kind: 'entry',
      price: add.price, color: long ? LONG_COLOR : SHORT_COLOR,
      label: `${add.label ?? 'PŘIKOUPENÍ'} ${long ? 'BUY' : 'SELL'} ${add.quantity} ${add.orderType.toUpperCase()}  ${add.price.toFixed(2)} · čeká`,
      draggable: false,
      // × = zrušit jen čekající přikoupení.
      cancellable: controls.manageable, cancelAction: 'cancel-order',
    });
  }
  return lines;
}

/** Hash is part of what the user grabbed, even if only a follower changed at the same leader price. */
export function liveGroupLineSnapshotChanged(startLine: Pick<BacktestChartOrderLine, 'groupLimitStateHash'> | undefined, currentHash: string | null | undefined): boolean {
  return (startLine?.groupLimitStateHash ?? null) !== (currentHash ?? null);
}
