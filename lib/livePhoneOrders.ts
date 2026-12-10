import type { LeaderEntryPreviewResult, LiveEntryPreviewDraft } from './leaderEntryPreview';
import type { LeaderEntryPlaceResult } from './leaderEntryPlace';
import type { LeaderOrderManageAction, LeaderOrderManageResult } from './leaderOrderManage';
import type { LiveBareEntryRecord } from './liveBareEntry';
import { snapToTick, ticketQuantity, type TicketDraft, type TicketInstrument } from './liveOrderTicket';
import { liveUnifiedAddDraft, type LiveTicketScaleIn } from './liveScaleIn';
import type { LiveBareCloseOffer } from './liveBareCloseUi';
import type { LiveCancelPendingView } from './liveCancelPendingUi';
import type { CancelPendingItemResult, PendingOwnEntry } from './liveCancelPending';
import type { BareLeaderTrade } from './manualBareClose';
import type { LiveBareLegIntent } from './liveBareLeg';

/**
 * LIVE obchodování z telefonu (2. 11. 2026): převod lišty Koupit/Prodat a listu
 * objednávky na stejný příkaz `place-leader-entry`, jaký posílá panel na PC
 * (stejný relay, admission, idempotence i brány workeru). Nic tady neodesílá.
 */

/** Kotace z kanálu ceny grafu: kontrakt jen ze zdroje IBKR, `at` = kdy tick přišel. */
export interface LivePhoneQuote { symbol: string | null; bid: number; ask: number; at: number }

/** Co telefonní graf dostane z LIVE desku (jen funkce a zobrazení, žádný stav kopírky k rozhodování). */
export interface LivePhoneTradeBridge {
  /** Další vlastní příkazy vedle hlavní skupiny čar (další čekající vstupy, nohy částí pozice s jinou cenou). */
  extraOrders?: import('./liveExtraOrderLines').LiveExtraOrders;
  /** Akce na dalším příkazu podle jeho id u brokera; ověří ji místní služba. */
  manageOrder?: import('./liveExtraManage').LiveManageOrderCallback;
  /** Kolik kusů pozice kryje hlavní čára SL / TP (jen do štítku). */
  legCoverage?: { stopLoss: number; takeProfit: number } | null;
  /** SL kryje jen část pozice: čip „+ SL" pro nekrytý zbytek. */
  restStop?: boolean;
  /** Null = odeslat jde; jinak proč ne (čerstvost stavu, kopírka vypnutá, rozpracovaný vstup…). */
  blockedReason: string | null;
  marketSupported: boolean;
  bareSupported: boolean;
  /** Limit a Stop bez SL/TP (capability `manual-entry-bare-pending-v1`). */
  /** Separate group capability grants bare LIMIT only. */
  bareLimitSupported?: boolean;
  barePendingSupported?: boolean;
  /** Dílčí fill holého Limit/Stop: zbytek pracuje, má vlastní čáru s ×. */
  barePartial?: { price: number | null; quantity: number; orderType: string; label?: string } | null;
  maxContracts: number;
  /** Front kontrakt podle brokera (čerstvý) — jen pro Limit/Stop z listu, když cena není z IBKR. */
  frontContract: string | null;
  place: (draft: LiveEntryPreviewDraft, operationId: string) => Promise<LeaderEntryPlaceResult>;
  /** Pozice leadera na MNQ (z workeru); `bareEntryOperationId` = vlastní holý Market bez nohou. */
  position: LivePhonePosition | null;
  attach: (input: { entryOperationId: string; symbol: string; quantity: number; expectPrice: number; stopLoss: number; takeProfit: number; groupLimitStateHash?: string | null }) => Promise<LeaderOrderManageResult>;
  /** Flatten celé manual-only skupiny (jediný DEMO účet) safety cestou; vrací text výsledku. */
  flatten: () => Promise<string>;
  /**
   * Částečné zavření pozice se SL/TP: služba zavře jednu část (`quantity` kusů). Chybí = teď nejde (pozice nemá
   * u každého vstupu SL i TP, má jen 1 ks, …). Lišta ho použije pro klepnutí proti pozici s ochranou.
   */
  reduce?: { quantity: number; run: () => Promise<{ status: 'sent' | 'blocked' | 'unknown'; text: string | null }> } | null;
  /**
   * Správa obchodu leadera z čar v grafu (posun SL/TP, BE, × zavřít/zrušit) — stejná
   * cesta jako PC `onManageEntry`. Zatím nenapojeno: bez ní jsou čáry jen zobrazení.
   */
  /** Worker umí SL/TP nevyplněného vstupu a TP blíž k trhu (`manual-order-pending-legs-v1`). */
  pendingLegs?: boolean;
  moveLimit?: boolean;
  /** Pending protected LIMIT group evidence is complete; separate from solo support. */
  groupLimitMove?: boolean;
  groupLimitStateHash?: string | null;
  /** Čekající Limit/Stop bez SL/TP jde táhnout. */
  moveBareEntry?: boolean;
  manage?: (action: LeaderOrderManageAction, expectPrice: number, newPrice?: number, seenGroupLimitStateHash?: string) => Promise<LeaderOrderManageResult>;
  /** × u pozice: worker umí zavřít a kopírka je čerstvě zapnutá (ne shadow) — jako PC. */
  closeSupported?: boolean;
  /** × u pozice bez SL smí jít s odkazem na vstup (Rithmic: zavření nečeká na cenu; Tradovate ne — tam brána C8). */
  closeWithoutStop?: boolean;
  /** Průměrný vstup leadera od workeru (BE). */
  entryAvg?: number | null;
  /** Přikoupení do otevřené pozice (worker `manual-entry-scale-in-v1`): SL/TP pozice a stav. */
  scaleIn?: LiveTicketScaleIn | null;
  /**
   * „Zkontrolovat u workeru (nic se neodešle)“ (U2, 3. 11. 2026) = deskový `previewLeaderEntry`
   * beze změny; jen když worker umí ruční vstup. Chybí = tlačítko se nenabízí. Výsledek náhledu
   * nic neautorizuje — odeslání jde dál jen přes `place` a worker vše ověří znovu (INV-MANUAL-01).
   */
  preview?: (draft: LiveEntryPreviewDraft) => Promise<LeaderEntryPreviewResult>;
  /**
   * Vlastní přijatý holý Market bez SL/TP (nejnovější ruční vstup vůbec, otevřený, symbol pozice
   * leadera skupiny workeru) — vstup `liveAttachIntent.bareEntry` (U4). Null/chybí = není k čemu
   * doplňovat nohy. Jen zobrazení a předvyplnění; o doplnění rozhoduje worker (`entry-closed`…).
   */
  bareEntry?: LiveBareEntryRecord | null;
  /**
   * Leader execution skupiny workeru (ne zobrazovací `isLeader`) — podklad `liveManageBasis`
   * pro BE+n / BE s poplatky (U10). Jen výpočet ceny záměru, nic neautorizuje.
   */
  leaderAccountId?: number | null;
  /**
   * Sdílený zámek jednoho příkazu desku (`liveCommandLockRef`, oponentura UI C7/C8 kolo 1): telefon
   * ho použije pro VŠECHNO odesílané z grafu (lišta, čáry, list správy, vstup, attach, × holé pozice,
   * „Zrušit čekající“) — tentýž ref drží Dashboard „Zrušit“. Chybí = vlastní zámek grafu. Flatten mimo.
   */
  commandLockRef?: { current: boolean } | null;
  /**
   * C8 (4. 11. 2026): × zavřít vlastní holý Market bez SL/TP — nabídka (`liveBareCloseOffer`, jen
   * zobrazení) a deskový `closeBareLeader`; obojí jen s capability `manual-order-close-bare-v1`.
   * Chybí = lišta nabízí jen Flatten. Odeslání jde sdíleným zámkem (`commandLockRef`).
   */
  bareClose?: LiveBareCloseOffer | null;
  closeBare?: (seen: BareLeaderTrade) => Promise<LeaderOrderManageResult>;
  /** SL a TP po jedné, jen s capability `manual-order-single-leg-v1`. */
  bareLegTrade?: BareLeaderTrade | null;
  bareLeg?: (seen: BareLeaderTrade, intent: LiveBareLegIntent) => Promise<LeaderOrderManageResult>;
  /**
   * C7 (4. 11. 2026): „Zrušit čekající“ — pohled (`liveCancelPendingView`, null = tlačítko není)
   * a deskový `cancelPendingEntries` (N× `cancel-entry`); jen s capability `manual-order-cancel-pending-v1`.
   */
  cancelPending?: LiveCancelPendingView | null;
  cancelPendingEntries?: (entries: readonly PendingOwnEntry[]) => Promise<CancelPendingItemResult[]>;
}

/**
 * Brána odeslání ručního vstupu z appky — telefonní lišta a list i PC panel (U2/U4, 3. 11. 2026).
 * INV-UI-01/02 (P2-10): odeslat jen nad čerstvým neobnoveným stavem, zapnutou kopírkou (ne
 * shadow), bez rozpracovaného ručního vstupu a s relayem; po návratu z pozadí rozhodne až nový
 * poll. Jen UI pojistka (null = UI pustí k tlačítku) — autoritou zůstávají brány workeru.
 * Pořadí a texty jsou přesně dřívější inline `blockedReason` telefonu (2. 11.).
 */
export function liveEntryBlockedReason(input: {
  /** Worker inzeruje ruční vstup (`supportsCopierManualEntry`). */
  entrySupported: boolean;
  /** Čerstvý a neobnovený stav této instance (`agentStatusFresh && !agentStatusRestored`). */
  fresh: boolean;
  armed: boolean;
  shadowMode: boolean;
  /** `controller.manualEntries` — rozpracovaný vstup (`sending` / `unknown`) blokuje. */
  entries: readonly { status: string }[] | null | undefined;
  /** Cesta přes relay existuje (odeslání jinudy nejde). */
  relay: boolean;
}): string | null {
  if (!input.entrySupported) return 'Worker odeslání z appky neumí.';
  if (!input.fresh) return 'Stav kopírky se ověřuje…';
  if (input.armed !== true || input.shadowMode === true) return 'Kopírka je vypnutá — zapni ji na Live Dashboardu.';
  if ((input.entries ?? []).some(entry => entry.status === 'sending' || entry.status === 'unknown')) {
    return 'Předchozí vstup nemá výsledek — počkej / vyřeš na Live Dashboardu.';
  }
  if (!input.relay) return 'Chybí připojení k workeru přes relay.';
  return null;
}

/**
 * Holý záznam ze statusu workeru zúžený na pole `LiveBareEntryRecord` (U4): do grafu nejde nic
 * navíc z durable záznamu (časy, důvody) a porovnání v obálce grafu je stabilní.
 */
export function liveBareEntryRecord(entry: LiveBareEntryRecord | null | undefined): LiveBareEntryRecord | null {
  if (!entry) return null;
  return {
    operationId: entry.operationId,
    status: entry.status,
    createdAt: entry.createdAt,
    symbol: entry.symbol,
    ...(entry.side ? { side: entry.side } : {}),
    ...(entry.quantity != null ? { quantity: entry.quantity } : {}),
    ...(entry.bare != null ? { bare: entry.bare } : {}),
    ...(entry.protected != null ? { protected: entry.protected } : {}),
    ...(entry.open != null ? { open: entry.open } : {}),
  };
}

/**
 * Návrh z listu na stranu otevřené pozice = přikoupení: převezme SL/TP pozice (worker
 * jiné nepustí) a strop platí na celou pozici. Jen příprava návrhu — rozhoduje worker.
 */
export function livePhoneScaleInDraft(draft: TicketDraft, scaleIn: LiveTicketScaleIn | null | undefined): TicketDraft {
  if (scaleIn?.free && scaleIn.unify) return liveUnifiedAddDraft(draft, scaleIn);
  if (!scaleIn || scaleIn.free || draft.side !== scaleIn.side || scaleIn.stopLoss == null) return draft;
  // Pozice jen se SL (bez TP, 10. 12. 2026): přikoupení převezme SL a TP nemá.
  return { ...draft, stopLoss: scaleIn.stopLoss, takeProfit: scaleIn.targetPrice ?? null };
}

/** Důvod, proč přikoupení z listu nejde (strop celé pozice, Limit/Stop jen po 1, čekající přikoupení). */
export function livePhoneScaleInBlocked(draft: TicketDraft, quantity: number, scaleIn: LiveTicketScaleIn | null | undefined, maxContracts: number): string | null {
  if (!scaleIn) return null;
  if (draft.side !== scaleIn.side) return 'V pozici jde jen přikoupit na její stranu — zavři ji ×.';
  // Volný režim (Rithmic): SL/TP ani počet čekajících vstupů panel neřeší — rozhoduje služba; zbývá jen strop.
  if (scaleIn.free) return scaleIn.quantity + quantity > maxContracts ? `Pozice by měla ${scaleIn.quantity + quantity} kontraktů — strop účtu je ${maxContracts}.` : null;
  if (scaleIn.pendingAdd) return 'Předchozí přikoupení ještě čeká — nejdřív ať se vyplní, nebo ho zruš.';
  // Upravené SL/TP se nikdy tiše nepřepíšou na SL/TP pozice (P1-B) — nic neodejde.
  const tick = (value: number | null) => (value == null ? null : snapToTick(value, 0.25));
  // Pozice BEZ SL i TP (a bez jakéhokoli příkazu): přikoupit jde jen Marketem bez SL/TP — ochrana se pak přidá
  // na celou zvětšenou pozici. Jestli to služba dovolí, říká `canAdd` (nabídka) a nakonec služba sama.
  if (scaleIn.stopLoss == null && scaleIn.targetPrice == null) {
    if (draft.stopLoss != null || draft.takeProfit != null) return 'Pozice nemá SL/TP — přikoupit jde jen bez nich; ochranu pak přidej na celou pozici.';
    if (draft.type !== 'market') return 'Do pozice bez SL/TP jde přikoupit jen Marketem.';
  } else if (scaleIn.stopLoss != null && scaleIn.targetPrice == null) {
    if (tick(draft.stopLoss) !== scaleIn.stopLoss || draft.takeProfit != null) return `Přikoupení musí mít SL pozice (SL ${scaleIn.stopLoss.toFixed(2)}) a žádný TP — vrať je, nic se neodeslalo.`;
  } else if (scaleIn.stopLoss == null || scaleIn.targetPrice == null || tick(draft.stopLoss) !== scaleIn.stopLoss || tick(draft.takeProfit) !== scaleIn.targetPrice) {
    return `Přikoupení musí mít SL a TP pozice (SL ${scaleIn.stopLoss?.toFixed(2) ?? '?'}, TP ${scaleIn.targetPrice?.toFixed(2) ?? '?'}) — vrať je, nic se neodeslalo.`;
  }
  if (draft.type !== 'market' && quantity > 1) return 'Čekající přikoupení (Limit/Stop) jde zatím jen po 1 kontraktu — větší množství Marketem.';
  if (scaleIn.quantity + quantity > maxContracts) return `Pozice by měla ${scaleIn.quantity + quantity} kontraktů — strop účtu je ${maxContracts}.`;
  return scaleIn.canAdd ? null : scaleIn.reason ?? 'Přikoupení teď nejde.';
}

/**
 * Klepnutí PROTI pozici, která má SL/TP (26. 11. 2026): holý Market by nechal ochranu na větší množství, než pozice
 * má, proto jde přes stávající bezpečné cesty služby. Celá zobrazená pozice (nebo víc) = Zavřít; část = částečné
 * zavření, pokud ho služba pro přesně tolik kusů nabízí. Jen volba cesty — obě si stav ověří samy.
 */
export function livePhoneOppositeTapPlan(quantity: number, scaleIn: Pick<LiveTicketScaleIn, 'quantity'>, reduce: { quantity: number } | null | undefined):
  { action: 'close' } | { action: 'reduce' } | { action: 'none'; text: string } {
  if (!Number.isSafeInteger(quantity) || quantity < 1) return { action: 'none', text: 'Neplatný počet kontraktů.' };
  if (quantity >= scaleIn.quantity) return { action: 'close' };
  if (!reduce) return { action: 'none', text: 'Z této pozice teď část odebrat nejde (každý vstup musí mít SL i TP) — zavřít jde celou.' };
  if (reduce.quantity !== quantity) return { action: 'none', text: `Odebrat jde část o ${reduce.quantity} ks (tak je pozice složená) — nastav počet na ${reduce.quantity}, nebo zavři celou.` };
  return { action: 'reduce' };
}

/** Lišta nad grafem: otevřená pozice, nebo jen čekající vstup (`pending` — zatím žádná pozice). */
export interface LivePhonePosition {
  side: 'long' | 'short';
  quantity: number;
  symbol: string;
  bareEntryOperationId: string | null;
  pending: { type: string | null; price: number | null } | null;
}

/**
 * Souhrn grafu leadera → lišta. Čekající vstup (kind `pending`) se nesmí tvářit jako pozice
 * (DEMO 2. 11.: Limit z listu ukázal „LONG 1“) a nikdy nenabízí „Přidat SL/TP“.
 */
export function livePhonePosition(
  summary: { kind: 'position' | 'pending'; side: 'long' | 'short'; entry: number | null; entryType: string | null } | null,
  leader: { quantity: number } | null,
  symbol: string | null,
  bareEntryOperationId: string | null,
): LivePhonePosition | null {
  if (!summary || !leader || !symbol) return null;
  const pending = summary.kind === 'pending';
  return {
    side: summary.side, quantity: leader.quantity, symbol,
    bareEntryOperationId: pending ? null : bareEntryOperationId,
    pending: pending ? { type: summary.entryType, price: summary.entry } : null,
  };
}

/**
 * Telefonní čip „Zrušit čekající“ (C7) nad grafem. Schová se JEN když tutéž jedinou položku cíleně
 * ruší „Zrušit“ v liště pozice: most má `manage` (lišta pak jde `cancel-entry` cíleně, jinak
 * `createLivePhoneBarClose` spustí Flatten skupiny) a čekající příkaz lišty je přesně ten vstup
 * (kontrakt, strana, počet, cena). Cokoli jiného — chybí `manage` (`ownManualEntry` null, starý
 * worker), dva čekající, jiný kontrakt / strana / počet / cena, neznámá cena — čip ukáže, aby
 * cílené C7 nechybělo právě tam, kde je jedinou cílenou cestou (oponentura UI C7/C8 kolo 2, P3).
 * Jen zobrazení: odeslání dál jde sdíleným zámkem a deskem (worker vše ověří znovu).
 */
export function livePhoneCancelPendingChipShown(input: {
  cancelPending: LiveCancelPendingView | null | undefined;
  /** Most má deskový `cancelPendingEntries`. */
  canCancel: boolean;
  /** Most má `manage` (lišta pozice ruší čekající vstup cíleně, ne Flattenem). */
  barManage: boolean;
  position: LivePhonePosition | null | undefined;
}): boolean {
  const view = input.cancelPending;
  if (!view || !input.canCancel) return false;
  const pending = input.position?.pending ?? null;
  const only = view.entries.length === 1 ? view.entries[0] : null;
  const barCancelsSame = input.barManage && input.position != null && pending != null && only != null
    && only.symbol === input.position.symbol
    && (only.side === 'Buy' ? 'long' : 'short') === input.position.side
    && only.quantity === input.position.quantity
    && pending.price != null && pending.price === only.price;
  return !barCancelsSame;
}

export const livePhoneOperationId = (): string => `entry:${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;

/** Lišta: holý Market bez SL/TP (Filip 1. 11.: „je to fakt fakt objednávka“). */
export function livePhoneBareMarket(side: 'buy' | 'sell', quantity: number, quote: LivePhoneQuote): LiveEntryPreviewDraft | { error: string } {
  if (!quote.symbol) return { error: 'Kontrakt není ověřený (cena není z IBKR) — nic se neodeslalo.' };
  if (!Number.isSafeInteger(quantity) || quantity < 1) return { error: 'Neplatný počet kontraktů.' };
  return {
    symbol: quote.symbol, side: side === 'buy' ? 'Buy' : 'Sell', quantity, orderType: 'Market',
    referencePrice: side === 'buy' ? quote.ask : quote.bid, quoteReceivedAt: Math.round(quote.at),
  };
}

/**
 * Koupit / Prodat z lišty v otevřené pozici (C18e, Filip 6. 11.): Market přikoupení se SL/TP pozice,
 * pojistky stejné jako list (`livePhoneScaleInBlocked`), záměr pozice připojí deskový `place`.
 * Opravdu holé přikoupení je zakázané (INV-MANUAL-01): část pozice by zůstala bez ochrany.
 */
export function livePhonePillScaleIn(
  side: 'buy' | 'sell',
  quantity: number,
  quote: LivePhoneQuote,
  scaleIn: LiveTicketScaleIn,
  maxContracts: number,
): LiveEntryPreviewDraft | { error: string } {
  if (!quote.symbol) return { error: 'Kontrakt není ověřený (cena není z IBKR) — nic se neodeslalo.' };
  if (!Number.isSafeInteger(quantity) || quantity < 1) return { error: 'Neplatný počet kontraktů.' };
  // Pozice jen s jednou nohou (jen SL, nebo jen TP): přikoupení by vytvořilo část bez stejné ochrany.
  if (!scaleIn.free && side === scaleIn.side && (scaleIn.stopLoss == null) !== (scaleIn.targetPrice == null)) {
    return { error: 'Pozice má jen SL nebo jen TP — nejdřív doplň druhou nohu, nic se neodeslalo.' };
  }
  // Pozice bez SL/TP a klepnutí na OPAČNOU stranu: jen z pozice odebere (nejvýš celou zobrazenou), neotočí ji.
  // Stropy přikoupení se netýkají — pozice se zmenšuje; skutečnou kapacitu počítá služba.
  if (side !== scaleIn.side && scaleIn.stopLoss == null && scaleIn.targetPrice == null) {
    if (scaleIn.quantity < 1) return { error: 'Pozice není známá — nic se neodeslalo.' };
    const reduce = livePhoneBareMarket(side, Math.min(quantity, scaleIn.quantity), quote);
    return 'error' in reduce ? reduce : { ...reduce, reduceOnly: true };
  }
  const blocked = livePhoneScaleInBlocked({ side, type: 'market', stopLoss: scaleIn.stopLoss, takeProfit: scaleIn.targetPrice } as TicketDraft, quantity, scaleIn, maxContracts);
  if (blocked) return { error: blocked };
  // Pozice bez SL/TP: lišta přikoupí Marketem bez SL/TP (Filip 18. 11. 2026: dokupovat i bez SL/TP).
  if (scaleIn.stopLoss == null && scaleIn.targetPrice == null) return livePhoneBareMarket(side, quantity, quote);
  return {
    symbol: quote.symbol, side: side === 'buy' ? 'Buy' : 'Sell', quantity, orderType: 'Market',
    referencePrice: side === 'buy' ? quote.ask : quote.bid, quoteReceivedAt: Math.round(quote.at),
    ...(scaleIn.stopLoss != null ? { stopLoss: scaleIn.stopLoss } : {}), ...(scaleIn.targetPrice != null ? { takeProfit: scaleIn.targetPrice } : {}),
  };
}

/** List objednávky: Limit/Stop/Market se SL+TP, nebo bez obou (holý). Zda to worker umí, hlídá `liveTicketLegsProblem`. */
export function livePhoneSheetEntry(draft: TicketDraft, instrument: TicketInstrument, quote: LivePhoneQuote): LiveEntryPreviewDraft | { error: string } {
  if (!quote.symbol) return { error: 'Kontrakt není ověřený (cena není z IBKR) — nic se neodeslalo.' };
  const quantity = ticketQuantity(draft, instrument, { bid: quote.bid, ask: quote.ask });
  if (!Number.isSafeInteger(quantity) || quantity < 1) return { error: 'Neplatný počet kontraktů.' };
  const hasStop = draft.stopLoss != null;
  const hasTarget = draft.takeProfit != null;
  if (hasStop !== hasTarget) return { error: 'Vyplň SL i TP (nebo u Marketu ani jedno).' };
  const side = draft.side === 'buy' ? 'Buy' as const : 'Sell' as const;
  const legs = hasStop ? { stopLoss: snapToTick(draft.stopLoss!, instrument.tickSize), takeProfit: snapToTick(draft.takeProfit!, instrument.tickSize) } : {};
  return draft.type === 'market'
    ? { symbol: quote.symbol, side, quantity, orderType: 'Market', referencePrice: draft.side === 'buy' ? quote.ask : quote.bid, quoteReceivedAt: Math.round(quote.at), ...legs }
    : { symbol: quote.symbol, side, quantity, orderType: draft.type === 'stop' ? 'Stop' : 'Limit', price: snapToTick(draft.price, instrument.tickSize), ...legs };
}

/** Krátký text výsledku od workeru pro hlášku nad grafem. HTTP 200 ≠ fill: „Přijato“ = broker vzal příkaz. */
export function livePhonePlacedText(result: LeaderEntryPlaceResult): string {
  if (result.status === 'acknowledged') return result.reason ?? 'Broker příkaz přijal — pozice se ukáže po vyplnění.';
  if (result.status === 'blocked') return `Neodesláno: ${result.blockers[0]?.text ?? 'worker příkaz zastavil'}`;
  if (result.status === 'rejected') return result.reason ?? 'Broker příkaz odmítl.';
  return result.reason ?? 'Výsledek neznámý — zkontroluj pozici, nic neopakuj.';
}

/**
 * Správa obchodu z čar telefonu (2. 11. 2026) — PŘESNĚ podmínky PC grafu:
 * `manage` jen s capability workeru a jediným vlastním obchodem leadera (PC `onManageEntry`),
 * × u pozice jen za dostupného runtime, zapnuté kopírky a ne shadow (PC `canClose`),
 * průměr pro BE jen když graf ukazuje stav pollu (PC `manageEntryAvgPrice`).
 */
export function livePhoneManageFields<M>(input: {
  manageSupported: boolean;
  closeCapability: boolean;
  ownEntry: { entryAvgPrice?: number | null } | null | undefined;
  manage: M;
  runtimeAvailable: boolean;
  armed: boolean;
  shadowMode: boolean;
  chartShowsPoll: boolean;
}): { manage?: M; closeSupported: boolean; entryAvg: number | null } {
  return {
    ...(input.manageSupported && input.ownEntry ? { manage: input.manage } : {}),
    closeSupported: input.closeCapability && input.runtimeAvailable && input.armed && !input.shadowMode,
    entryAvg: input.chartShowsPoll ? input.ownEntry?.entryAvgPrice ?? null : null,
  };
}
