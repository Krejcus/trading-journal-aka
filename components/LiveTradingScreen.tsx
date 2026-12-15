import FeedInspector from './FeedInspector';
import { withPositionBoxAcknowledgement } from '../services/positionBoxHandoff';
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { liveScreenContext, startLiveSmoothnessMeter } from '../lib/liveSmoothnessMeter';
import { createPortal } from 'react-dom';
import { AudioLines, SlidersHorizontal, PanelRightClose, PanelRightOpen, Power, Volume2, VolumeX, X } from 'lucide-react';
import type { Trade } from '../types';
import AlphaTradeChartWorkspace, { type LiveOrderEntryBridge } from './AlphaTradeChartWorkspace';
import LiveOrderTicket, {
  formatPrice,
  formatUsd,
  liveTicketNewDraft,
  liveTicketPrefsStorage,
  useLiveBracketTemplateLibrary,
  type TicketScope,
} from './LiveOrderTicket';
import LiveHotkeysHelp, {
  dispatchLiveHotkeyOutcome,
  liveHotkeyOverlayOpen,
  liveHotkeyReplayBlocked,
  liveHotkeysStorage,
  liveReleaseTicketFocus,
  readLiveHotkeysEnabled,
  writeLiveHotkeysEnabled,
  LIVE_HOTKEY_REPLAY_TEXT,
} from './LiveHotkeysHelp';
import LiveGroupChip from './LiveGroupChip';
import LiveAccountBar, { liveLimitLinePrices, type LiveAccountBarData } from './LiveAccountBar';
import type { LivePriceLine } from '../lib/journalLivePosition';
import { getLiveChartAutomation, subscribeLiveChartAutomation } from '../services/liveChartAutomation';
import LiveTradeToasts from './LiveTradeToasts';
import { liveSoloNoticeText } from '../lib/liveSoloTexts';
import { manageNoticeToast, type TradeToast } from '../lib/liveTradeToasts';
import { LivePcAlertDialogs, LivePcAlertsButton, useLivePcPriceAlerts } from './LivePcPriceAlerts';
import { QuantumSpinner } from './QuantumLoader';
import ChartDataStatus from './ChartDataStatus';
import { useDayChartData } from '../hooks/useDayChartData';
import { useLiveTicketQuote } from '../hooks/useLiveTicketQuote';
import { perfDuration, perfMark } from '../lib/perfTrace';
import {
  markLiveCommandPaint,
  type LiveCommandTraceStage,
  type LiveCommandWorkerTiming,
} from '../lib/liveCommandPerformance';
import { DAY_ANCHOR_ACCOUNT_ID, chartMarketDay, pragueDayKey } from '../lib/dayJournal';
import {
  LIVE_ATTACH_OWNER,
  LIVE_DRAFT_ID,
  draftFromPositionBox,
  liveAttachChartLines,
  liveDraftChartLines,
  clickedOrderType,
  snapToTick,
  ticketQuantity,
  withBracket,
  withEntryPrice,
  type LiveAttachLegs,
  type TicketBracketUnits,
  type TicketDraft,
  type TicketInstrument,
  type TicketOrderType,
  type TicketQuote,
  type TicketSide,
} from '../lib/liveOrderTicket';
import { liveTicketDraftBase, liveTicketInitialQuantity, readLiveTicketPrefs } from '../lib/liveTicketPrefs';
import { defaultLiveBracketTemplate } from '../lib/liveBracketTemplates';
import { LIVE_HOTKEY_SOLO_FLATTEN_TEXT, liveHotkeyAction, liveHotkeyDraft, resolveLiveHotkey } from '../lib/liveHotkeys';
import { requestLiveSafetyConfirmation } from '../lib/liveSafetyShortcut';
import { LIVE_ACTION_CHANGED_TEXT, type LiveClickState } from '../lib/liveClickGate';
import { isLiveDisplayOnlyLine } from '../lib/liveWorkingOrderLines';
import { liveManageResultNotice, useLiveManageRunner, useLiveManageRunnerState, type LiveManageOutcome } from '../hooks/useLiveManageRunner';
import { LIVE_COMMAND_BUSY_TEXT, runWithCommandLock } from '../hooks/liveCommandRuns';
import { createLiveBareCloseRun } from '../hooks/liveCommandRuns';
import { liveBareLineEntryId, type LiveBareCloseOffer } from '../lib/liveBareCloseUi';
import type { BareLeaderTrade } from '../lib/manualBareClose';
import { useLiveFillAnnounceMode, useLiveFillAnnouncer } from '../hooks/useLiveFillAnnouncer';
import { useLivePositionBoxFollow } from '../hooks/useLivePositionBoxFollow';
import LiveChartAutomationSettings, { LiveBoxFollowPane } from './LiveChartAutomationSettings';
import { startLiveSoundSync } from '../services/liveSoundSettingsSync';
import RiskWindowsLayer from './risk/RiskWindowsLayer';
import RiskStateLayer from './risk/RiskStateLayer';
import { LiveNewsChip, LiveNewsLines, LiveNewsTicketNote, useLiveNews } from './LiveNewsLayer';
import { LIVE_FILL_ANNOUNCE_LABELS, LIVE_FILL_ANNOUNCE_MODES } from '../lib/liveFillAnnouncer';
import { previewSymbolFromChartSource } from '../lib/leaderEntryPreview';
import { LIVE_ATTACH_SENT_HOLD_MS, liveAttachDefaults, liveAttachIntent, liveAttachMarket, liveInstantBareOrder, liveTicketBarePosition, type LiveAttachInput, type LiveBareEntryRecord } from '../lib/liveBareEntry';
import { livePhonePlacedText, type LivePhonePosition } from '../lib/livePhoneOrders';
import type { LiveChartFills, LiveChartWorkingOrders } from '../hooks/useLiveChartData';
import {
  GROUP_TARGET,
  SAMPLE_LIVE_TRADE_GROUP,
  effectiveTarget,
  targetAccount,
  type LiveTradeGroup,
  type LiveTradeTarget,
} from '../lib/liveTradeTarget';
import { onTradeChartIndicatorsChange, readTradeChartIndicators, writeTradeChartIndicators } from '../services/detailIndicators';
import { createLivePriceLinesFeed } from '../lib/livePriceLinesFeed';
import { liveExtraLineTarget, liveExtraOrderLines, type LiveExtraOrders } from '../lib/liveExtraOrderLines';
import { runLiveExtraManage, type LiveManageOrderCallback } from '../lib/liveExtraManage';
import { LIVE_ATTACH_SEND_ACTION, LIVE_PENDING_ADD_LINE_ID, LIVE_POSITION_OWNER, liveBreakEven, liveGroupLineSnapshotChanged, liveLineMoveBlockReason, livePositionChartLines } from '../lib/liveChartOrderLines';
import { liveDisplayOpenPnl, liveShownOpenPnl, withIbkrTightenMark } from '../lib/liveChartPosition';
import type { LiveChartPosition } from '../lib/liveChartPosition';
import type { LiveChartDisarm } from '../lib/liveTradeGroupSource';
import type { LeaderEntryPreviewResult, LiveEntryPreviewDraft } from '../lib/leaderEntryPreview';
import type { LeaderEntryPlaceResult } from '../lib/leaderEntryPlace';
import type { LeaderOrderManageAction, LeaderOrderManageResult } from '../lib/leaderOrderManage';
import { buildLiveStatusStrip, liveAttentionReasons, type LiveStatusStripInput, type LiveStatusTone } from '../services/liveStatusStrip';
import type { LiveTabId } from '../lib/liveTab';
import LiveThemeToggle from './LiveThemeToggle';
import { liveUnifiedAddDraft, type LiveTicketScaleIn } from '../lib/liveScaleIn';
import { runLiveBareLeg, type LiveBareLegIntent } from '../lib/liveBareLeg';

/**
 * LIVE → Graf: živý graf MNQ přes celou obrazovku s panelem objednávky vpravo
 * a záložkami LIVE nahoře (Filip 29. 10.: klik na LIVE otevře rovnou graf).
 *
 * Jen UI. Svíčky jsou stejné jako v grafu dne (historie + živá svíčka).
 * Panel objednávky, ⚡ z position boxu, pravý klik do grafu a čáry návrhu
 * nic neodesílají. Stav kopírky v hlavičce je stejný model jako stavová
 * lišta LIVE (jen zobrazení) — vrstva přes celou obrazovku nesmí schovat, že
 * je kopírka vypnutá, zastavená nebo v incidentu. Účty skupiny, dnešní
 * výsledky, limity a pozice dodává desk ze stejných dat jako přehled
 * (`hooks/useLiveChartData.ts`); jediná akce je Vypnout přes safety cestu
 * desku (INV-UI-02). Ukázková skupina jen v dev s přepínačem.
 */

const ROOT = 'MNQ' as const;
const INSTRUMENT: TicketInstrument = { symbol: 'MNQ', tickSize: 0.25, pointValue: 2 };
const NO_TRADES: Trade[] = [];
const MINUTE = 60_000;
/**
 * Ukázkové účty jen v dev buildu a jen s přepínačem — nikdy jako náhrada za
 * chybějící skutečnou skupinu (dev server je přihlášený do živého účtu).
 */
const sampleGroupEnabled = () => {
  if (!import.meta.env.DEV) return false;
  try { return window.localStorage.getItem('at:dev:live-chart-sample') === '1'; } catch { return false; }
};
/** Stejný text jako přehled LIVE při vypnutí bez ověřeného stavu. */
const UNVERIFIED_DISARM_TEXT = 'Aktuální stav kopírky ani pozic se teď nepodařilo ověřit. Vypnutí je bezpečné ve flat stavu; uprostřed obchodu by followeři přestali dostávat posuny SL a výstupy. Pozice nezavírá — k tomu slouží Flatten All, k úplnému zastavení brokerových akcí Kill switch.';
const TONE: Record<LiveStatusTone, { dot: string; text: string; ring: string }> = {
  muted: { dot: 'bg-slate-400', text: 'text-slate-500', ring: 'border-slate-500/30' },
  ok: { dot: 'bg-emerald-500', text: 'text-emerald-500', ring: 'border-emerald-500/40' },
  warn: { dot: 'bg-amber-500', text: 'text-amber-600', ring: 'border-amber-500/50' },
  danger: { dot: 'bg-rose-500', text: 'text-rose-500', ring: 'border-rose-500/60' },
};

/** Stav kopírky z desku pro hlavičku grafu (jen zobrazení, neautorizuje nic). */
export type LiveTradingCopierState = Pick<LiveStatusStripInput, 'status' | 'available' | 'pending' | 'transport' | 'journalHealth'> & {
  /** Počet připojení Tradovate, která chtějí nové přihlášení. */
  reconnectRequired: number;
};
export type LiveTradingCopyEvent = NonNullable<NonNullable<LiveTradingCopierState['status']>['recentCopyEvents']>[number];

export interface LiveTradingTab {
  id: LiveTabId;
  label: string;
  icon: React.ElementType;
}

interface Props {
  isDark: boolean;
  tabs: LiveTradingTab[];
  onNavigate: (tab: LiveTabId) => void;
  /** Záložky jsou dočasně zamčené (desk čeká na potvrzení změny konfigurace); přehled zůstává dostupný. */
  navigationBlocked?: boolean;
  copier: LiveTradingCopierState;
  /** Události pro karty obchodů (poll ∪ expozice přímo z workeru, F2a); chybí = ze statusu. */
  copyEvents?: readonly LiveTradingCopyEvent[];
  /** Měření poslední rychlé expozice; nepoužívá se pro stav ani příkazy. */
  liveExposurePaint?: {
    id: string;
    receivedPerformanceAt: number;
    operationId?: string;
    stage?: LiveCommandTraceStage;
    workerTiming?: LiveCommandWorkerTiming;
  } | null;
  /** Monotónní čas kliknutí/otevření záložky pro měření lazy-loadu a prvních svíček. */
  chartOpenPerformanceAt?: number;
  /** Dohrává se odchod z grafu (animace, vrstva už nebere kliky). */
  leaving?: boolean;
  group?: LiveTradeGroup | null;
  position?: LiveChartPosition | null;
  disarm?: LiveChartDisarm | null;
  onDisarm?: () => Promise<{ tone: 'info' | 'error'; text: string }>;
  onTargetChange?: (target: LiveTradeTarget) => void;
  onPreviewEntry?: (draft: LiveEntryPreviewDraft) => Promise<LeaderEntryPreviewResult>;
  onPlaceEntry?: (draft: LiveEntryPreviewDraft, operationId: string) => Promise<LeaderEntryPlaceResult>;
  onManageEntry?: (action: LeaderOrderManageAction, expectPrice: number, newPrice?: number, seenGroupLimitStateHash?: string) => Promise<LeaderOrderManageResult>;
  /** Průměrný vstup spravovaného obchodu leadera od workeru (SL na BE). */
  manageEntryAvgPrice?: number | null;
  /** Worker umí zavřít obchod z grafu (× u pozice). */
  manageCloseSupported?: boolean;
  /** Worker umí SL/TP nevyplněného vstupu a TP blíž k trhu (`manual-order-pending-legs-v1`). */
  managePendingLegsSupported?: boolean;
  manageMoveLimitSupported?: boolean;
  manageGroupLimitMoveSupported?: boolean;
  manageGroupLimitStateHash?: string | null;
  /** Čekající Limit/Stop bez SL/TP jde táhnout (capability `manual-order-move-bare-entry-v1`). */
  manageMoveBareEntrySupported?: boolean;
  /** Worker umí nativní Market ručního vstupu (`manual-entry-market-v1`). */
  entryMarketSupported?: boolean;
  /** Strop kontraktů ručního vstupu skupiny workeru. */
  entryMaxContracts?: number;
  /** Přikoupení do otevřené pozice (worker `manual-entry-scale-in-v1`): SL/TP pozice a stav. */
  entryScaleIn?: LiveTicketScaleIn | null;
  /** Front kontrakt podle brokera (jen Limit/Stop bez IBKR). */
  entryFrontContract?: string | null;
  // ── U1/U3/U4/U5/U7/U8/U10 (3. 11. 2026): výchozí hodnoty = dnešní chování ──
  /** Worker inzeruje holý Market a „Přidat SL/TP“ (`manual-entry-bare-v1`); výchozí false. */
  entryBareSupported?: boolean;
  entryBarePendingSupported?: boolean;
  entryBareLimitSupported?: boolean;
  /** Dílčí fill holého Limit/Stop: zbytek pracuje a kreslí se čarou s × jako čekající přikoupení. */
  entryBarePartial?: { price: number | null; quantity: number; orderType: string; label?: string } | null;
  /** Vlastní přijatý holý Market bez nohou (desk `newestOpenBareEntry`); výchozí null. */
  entryBareEntry?: LiveBareEntryRecord | null;
  /** Pozice leadera skupiny workeru na symbolu grafu (`liveAttachIntent.position`); výchozí null. */
  entryLeaderPosition?: LivePhonePosition | null;
  /** Deskový `attachBrackets` (jen s bare capability); chybí = „Přidat SL/TP“ se nenabídne. */
  onAttachBrackets?: (input: LiveAttachInput) => Promise<LeaderOrderManageResult>;
  /** Brána odeslání z desku (tatáž jako telefonní lišta) pro holý Market; výchozí null. */
  entryBlockedReason?: string | null;
  /** Místo v hlavičce pro čip pravidel dne (portál z RithmicLiveChart). Stabilní funkce. */
  riskSlotRef?: (node: HTMLElement | null) => void;
  /** Kolik USD zbývá do vlastního denního limitu (pravidla dne ze služby); null = bez čáry. */
  riskLimitLeftUsd?: number | null;
  /** Leader execution skupiny workeru — podklad Správy v panelu (U10); výchozí null = bez Správy. */
  manageLeaderAccountId?: number | null;
  /** Pracující příkazy jako čáry JEN PRO ZOBRAZENÍ (U5); výchozí null = žádné. */
  workingOrders?: LiveChartWorkingOrders | null;
  /** Šipky plnění leadera (U4, jen zobrazení); výchozí null = žádné. */
  liveFills?: LiveChartFills | null;
  /** Přihlášený uživatel — jen klíč knihovny šablon SL/TP na zařízení (U8); výchozí null. */
  userId?: string | null;
  /** Kdo hlídá upozornění na cenu (jen text); null = teď nikdo. */
  alertWatch?: string | null;
  // ── C7/C8 (4. 11. 2026): výchozí hodnoty = dnešní chování ──
  /** Nabídka × u vlastní holé pozice (desk `liveBareCloseOffer`, jen zobrazení); výchozí null. */
  bareClose?: LiveBareCloseOffer | null;
  /** SL a TP po jedné: obchod ze statusu (jen zobrazení) a deskový příkaz; chybí = dnešní „Odeslat SL a TP“. */
  bareLegTrade?: BareLeaderTrade | null;
  onBareLeg?: (seen: BareLeaderTrade, intent: LiveBareLegIntent) => Promise<LeaderOrderManageResult>;
  /** Deskový `closeBareLeader` (jen s capability C8); chybí = × holé pozice se nenabídne. */
  onBareClose?: (seen: BareLeaderTrade) => Promise<LeaderOrderManageResult>;
  /** Sdílený zámek jednoho příkazu desku (lišta „Zrušit čekající“, Dashboard); chybí = vlastní zámek obrazovky. */
  manageLockRef?: React.MutableRefObject<boolean> | null;
  /** Přehrávání v grafu (U3-PC) pro desk — lišta pod grafem pak „Zrušit čekající“ nenabídne. */
  onReplayChange?: (active: boolean) => void;
  /** Náhradní zdroj svíček a živé ceny (výchozí = uložený den + živý zdroj appky). */
  marketData?: LiveTradingMarketData | null;
  /**
   * Obchodování na jednom účtu bez kopírky (Rithmic): název účtu pro lístek. Skryje čip Kopírka
   * a hlášky nemluví o leaderovi a kopiích. Chybí = dosavadní texty.
   */
  solo?: LiveTradingSolo | null;
  /** Další karty vlevo dole (hlášky místní služby). Jen zobrazení. */
  extraToasts?: readonly TradeToast[] | null;
  /**
   * Výběr účtu / kopírovací skupiny a P&L dne v horní liště (místo pevného štítku účtu).
   * Jen zobrazení — účet, na který graf obchoduje, se tím nemění. Chybí = dosavadní štítek.
   */
  accountBar?: LiveAccountBarData | null;
}

/**
 * Jeden účet mimo kopírku (Rithmic). `copier` zůstává SKUTEČNÝ stav kopírky Tradovate (incident,
 * OFF a čipy v hlavičce dál platí, INV-UI-02); dostupnost příkazů tohoto grafu říká `available`.
 */
export interface LiveTradingSolo {
  /** Stav spojení (odpojeno, jen čtení, SKUTEČNÝ ÚČET …); null = vše v pořádku. S výběrem účtu v liště se ukáže jen tohle. */
  statusNote?: string | null;
  limitsLabel?: string;
  quantityLimits?: { buy: number; sell: number };
  lastCloseLabel?: string;
  label: string;
  available: boolean;
  /** Graf jede na SKUTEČNÉM trhu: starší historie appky se smí připojit (u simulovaného trhu by ceny neseděly). */
  historyFromApp?: boolean;
  /** Upozornění na cenu v režimu jednoho účtu: jen na skutečném trhu, kde je hlídá služba (ne na zkušebním). */
  alerts?: boolean;
  /** Služba umí vstup jen se SL nebo jen s TP. */
  singleLeg?: boolean;
  /** SL/TP jde odebrat křížkem (jen jedna samostatná ochrana). U noh vstupu a svázaného páru × není. */
  legsRemovable?: boolean;
  /** Brzda: zavře pozici hned, mimo zámek jednoho příkazu obrazovky (nečeká na visící příkaz). */
  emergencyClose?: { run: () => void; busy: boolean };
  /** Částečné zavření: zavře jednu z více částí pozice (každá má vlastní SL/TP). Nabízí se, jen když to služba umí. */
  reduce?: { run: () => void; busy: boolean; quantity: number };
  /** Další vlastní příkazy vedle hlavní skupiny čar (další čekající vstupy, nohy částí pozice s jinou cenou). */
  extraOrders?: LiveExtraOrders;
  /** Kolik kusů pozice kryje hlavní čára SL / TP (jen do štítku). */
  legCoverage?: { stopLoss: number; takeProfit: number } | null;
  /** SL kryje jen část pozice: čip „+ SL" pro nekrytý zbytek. */
  restStop?: boolean;
  /** Akce na dalším příkazu podle jeho id u brokera (tažení, ×); ověří ji místní služba. */
  manageOrder?: LiveManageOrderCallback;
}

/** Text pojistky U3-PC u tlačítka Objednávka během přehrávání v grafu. */
const REPLAY_TICKET_TEXT = 'Přehrávání v grafu — panel objednávky je vypnutý. Flatten All je na Live Dashboardu.';

const REPLAY_TICKET_TEXT_SOLO = 'Přehrávání v grafu — panel objednávky je vypnutý.';

/** Automatika grafu na PC: box s pozicí a zvuky SL/TP. Jen zobrazení. */
const LiveAutomationButton: React.FC<{ isDark: boolean }> = ({ isDark }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event: MouseEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  return <div ref={rootRef} className="relative shrink-0">
    <button
      type="button"
      onClick={() => setOpen(value => !value)}
      title="Automatika grafu"
      aria-label="Automatika grafu"
      aria-expanded={open}
      className={`grid h-8 w-8 place-items-center rounded-md ${isDark ? 'text-slate-300 hover:bg-white/5 hover:text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`}
    >
      <SlidersHorizontal size={15} />
    </button>
    {open && <div className={`absolute right-0 top-9 z-[10000] w-[340px] rounded-lg border p-3 shadow-xl ${isDark ? 'border-white/10 bg-[#101720] text-slate-100' : 'border-slate-200 bg-white text-slate-900'}`}>
      <LiveChartAutomationSettings isDark={isDark} />
    </div>}
  </div>;
};

/**
 * Volba zvuku/hlasu při fillu (U7) v liště grafu — výchozí Vypnuto, klik přepne
 * Vypnuto → Tón → Hlas. Klik je gesto: odemkne zvuk a přehraje ukázku. Jen zobrazení.
 */
const LiveFillAnnounceToggle: React.FC<{ isDark: boolean }> = ({ isDark }) => {
  const [mode, setMode] = useLiveFillAnnounceMode();
  const next = LIVE_FILL_ANNOUNCE_MODES[(LIVE_FILL_ANNOUNCE_MODES.indexOf(mode) + 1) % LIVE_FILL_ANNOUNCE_MODES.length];
  const Icon = mode === 'voice' ? AudioLines : mode === 'tone' ? Volume2 : VolumeX;
  const title = `Zvuk při fillu: ${LIVE_FILL_ANNOUNCE_LABELS[mode]} (klik → ${LIVE_FILL_ANNOUNCE_LABELS[next]}). Jen v otevřeném grafu s fokusem okna.`;
  return <button
    type="button"
    onClick={() => setMode(next)}
    title={title}
    aria-label={title}
    className={`relative grid h-8 w-8 shrink-0 place-items-center rounded-md ${isDark ? 'text-slate-300 hover:bg-white/5 hover:text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'}`}
  >
    <Icon size={15} />
    {mode !== 'off' && <i className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-blue-500" aria-hidden="true" />}
  </button>;
};

function useMinuteNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/** Podklady grafu a ceny lístku, které lze obrazovce dodat zvenku místo `useDayChartData`. */
export type LiveTradingMarketData = Omit<ReturnType<typeof useDayChartData>, 'chartTrades' | 'window'>;

const LiveTradingScreen: React.FC<Props> = ({
  isDark, tabs, onNavigate, navigationBlocked = false, copier, copyEvents, liveExposurePaint, chartOpenPerformanceAt = 0, leaving = false,
  group: workerGroup = null, position = null, disarm = null, onDisarm, onTargetChange, onPreviewEntry, onPlaceEntry, onManageEntry, manageEntryAvgPrice, managePendingLegsSupported, manageMoveBareEntrySupported, manageMoveLimitSupported, manageGroupLimitMoveSupported, manageGroupLimitStateHash, manageCloseSupported = false, entryMarketSupported = false, entryMaxContracts = 1, entryFrontContract = null, entryScaleIn = null,
  entryBareSupported = false, entryBarePendingSupported = false, entryBareLimitSupported = false, entryBarePartial = null, entryBareEntry = null, entryLeaderPosition = null, onAttachBrackets, entryBlockedReason = null, riskSlotRef, riskLimitLeftUsd = null, manageLeaderAccountId = null,
  workingOrders = null, liveFills = null, userId = null, alertWatch = null,
  bareClose = null, onBareClose, bareLegTrade = null, onBareLeg, manageLockRef = null, onReplayChange, marketData = null, solo = null, extraToasts = null, accountBar = null,
}) => {
  const now = useMinuteNow();
  const day = chartMarketDay(pragueDayKey(now));
  // Měření plynulosti grafu (jen měření, nic nemění).
  useEffect(() => startLiveSmoothnessMeter(liveScreenContext), []);
  const soloAccountLabel = solo?.label ?? null;
  // Brána zobrazení událostí a × pozice: v režimu jednoho účtu ji dává místní služba, ne kopírka.
  const actionsAvailable = solo ? solo.available : copier.available;
  const closeAllowed = solo ? solo.available : copier.available && copier.status?.armed === true && copier.status.shadowMode !== true;
  // Události kopírky do grafu jiného účtu nepatří (žádný fallback na `recentCopyEvents`).
  const shownEvents = !actionsAvailable ? undefined : solo ? copyEvents ?? undefined : copyEvents ?? copier.status?.recentCopyEvents;
  const dayChart = useDayChartData(day, NO_TRADES, NO_TRADES, now, { perfScope: 'live', disabled: marketData != null });
  // Jiný zdroj svíček a ceny než uložený den (zkušební napojení na Rithmic Test). Jen zobrazení.
  const chart = marketData ?? dayChart;
  const chartComponentMeasured = useRef(false);
  const chartCandlesMeasured = useRef(false);
  const chartCandlesDataMeasured = useRef(false);
  useEffect(() => {
    if (chartComponentMeasured.current || chartOpenPerformanceAt <= 0) return;
    chartComponentMeasured.current = true;
    perfDuration('live:chart:component-ready', performance.now() - chartOpenPerformanceAt);
  }, [chartOpenPerformanceAt]);
  useEffect(() => {
    if (chartCandlesMeasured.current || chartOpenPerformanceAt <= 0 || chart.candles.length === 0) return undefined;
    if (!chartCandlesDataMeasured.current) {
      chartCandlesDataMeasured.current = true;
      perfDuration('live:chart:first-candles-data', performance.now() - chartOpenPerformanceAt);
    }
    let secondFrame = 0;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        chartCandlesMeasured.current = true;
        perfDuration('live:chart:first-candles-paint', performance.now() - chartOpenPerformanceAt);
      });
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame) window.cancelAnimationFrame(secondFrame);
    };
  }, [chart.candles.length, chartOpenPerformanceAt]);
  const measuredExposureIds = useRef(new Set<string>());
  const exposurePaintFrames = useRef(new Set<number>());
  useEffect(() => () => {
    for (const frame of exposurePaintFrames.current) window.cancelAnimationFrame(frame);
    exposurePaintFrames.current.clear();
    measuredExposureIds.current.clear();
  }, []);
  useEffect(() => {
    if (!liveExposurePaint || measuredExposureIds.current.has(liveExposurePaint.id)) return;
    measuredExposureIds.current.add(liveExposurePaint.id);
    // Novější exposure nesmí zrušit měření předchozího brokerového účinku.
    // Každý seq dostane vlastní dva snímky; zruší se až při unmountu grafu.
    const firstFrame = window.requestAnimationFrame(() => {
      exposurePaintFrames.current.delete(firstFrame);
      const secondFrame = window.requestAnimationFrame(() => {
        exposurePaintFrames.current.delete(secondFrame);
        measuredExposureIds.current.delete(liveExposurePaint.id);
        perfDuration('live:exposure:to-paint', performance.now() - liveExposurePaint.receivedPerformanceAt);
        if (liveExposurePaint.operationId && liveExposurePaint.stage) {
          markLiveCommandPaint({
            operationId: liveExposurePaint.operationId,
            stage: liveExposurePaint.stage,
            receivedPerformanceAt: liveExposurePaint.receivedPerformanceAt,
            workerTiming: liveExposurePaint.workerTiming,
          });
        }
      });
      exposurePaintFrames.current.add(secondFrame);
    });
    exposurePaintFrames.current.add(firstFrame);
  }, [liveExposurePaint]);

  // Kotva grafu bez obchodu (jako graf dne) — určí jen první záběr.
  const [anchor] = useState<Trade>(() => ({
    id: `live-trading:${day}`,
    accountId: DAY_ANCHOR_ACCOUNT_ID,
    instrument: ROOT,
    symbol: ROOT,
    signal: '',
    pnl: 0,
    date: day,
    direction: 'Long',
    timestamp: now,
    entryTime: now - 90 * MINUTE,
    durationMinutes: 90,
  } as Trade));

  // Orientační bid/ask panelu = živá cena z kanálu (výjimka INV-UI-04, Filip 30. 10.:
  // jen zobrazení panelu a strop ceny příkazu uživatele), jinak close poslední svíčky.
  // Rychlá cena = čáry návrhu a Market jdou s trhem (dřív svíčka stará i desítky sekund).
  const candleClose = chart.candles.at(-1)?.close ?? null;
  const tick = useLiveTicketQuote(chart.liveFeed, ROOT, candleClose);
  const liveFeed = chart.liveFeed ?? null;
  const lastPrice = tick?.price ?? candleClose;
  const quoteInfo = {
    source: chart.liveSource,
    capturedAt: tick?.at ?? chart.liveCapturedAt,
    stale: chart.liveStatus !== 'live',
  };
  const quote = useMemo<TicketQuote | null>(() => {
    if (lastPrice == null) return null;
    const bid = snapToTick(lastPrice, INSTRUMENT.tickSize);
    return { bid, ask: bid + INSTRUMENT.tickSize };
  }, [lastPrice]);

  // Stav kopírky stejným modelem jako stavová lišta LIVE (INV-UI-01/03:
  // obnovený nebo starý stav je jen zobrazení, po grace „Neověřeno“).
  const strip = buildLiveStatusStrip({ status: copier.status, available: copier.available, pending: copier.pending, transport: copier.transport, journalHealth: copier.journalHealth });
  const copierChip = strip.chips.find(chip => chip.id === 'copier') ?? null;
  const workerChip = strip.chips.find(chip => chip.id === 'worker' && chip.tone !== 'muted') ?? null;
  // Co přehled hlásí a chip Kopírka neodliší (zapnutá s rozjetím, incidentem…).
  const attention = liveAttentionReasons(strip, copier.status, copier.available);
  // Ukázka jen s přepínačem; stav kopírky v ní je pravidlový stav ze skutečné skupiny, jinak neověřený.
  const [sample] = useState(sampleGroupEnabled);
  const group = useMemo<LiveTradeGroup | null>(
    // Jeden účet mimo kopírku nemá skupinu nikdy — ani ukázkovou z dev přepínače.
    () => (solo ? null : workerGroup ?? (sample ? { ...SAMPLE_LIVE_TRADE_GROUP, armed: null } : null)),
    [sample, workerGroup, solo != null], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Panel je ve výchozím stavu zavřený; otevře ho tlačítko Objednávka, propsání
  // boxu (pravý klik) nebo pravý klik do grafu.
  const [ticketOpen, setTicketOpen] = useState(false);
  const [draft, setDraft] = useState<TicketDraft | null>(null);
  const [fromBox, setFromBox] = useState(false);
  const sourceBoxAcknowledgementRef = useRef<(() => void) | null>(null);
  // Jednotky SL/TP z předvoleb zařízení (U4) — jen zobrazení panelu.
  const [units, setUnits] = useState<TicketBracketUnits>(() => readLiveTicketPrefs(liveTicketPrefsStorage()).units);
  const [scope, setScope] = useState<TicketScope>('account');
  const [pickedTarget, setPickedTarget] = useState<LiveTradeTarget>(GROUP_TARGET);
  const target = group ? effectiveTarget(group, pickedTarget) : GROUP_TARGET;
  const targetKey = target.kind === 'group' ? 'group' : target.accountId;
  // Desk počítá pozici pro cíl panelu (skupina / jeden účet).
  useEffect(() => {
    onTargetChange?.(targetKey === 'group' ? GROUP_TARGET : { kind: 'account', accountId: targetKey });
  }, [onTargetChange, targetKey]);
  // Živá pozice leadera ve štítcích jako návrh (tažení SL/TP, BE, × čekajícího vstupu).
  // Posun čeká na potvrzení workerem: čára drží novou cenu se štítkem „odesílám“.
  const summary = position?.summary ?? null;
  // Pojistky utažení SL a BE: bez ceny z P&L brokera smí vzít čerstvou kotaci IBKR téhož
  // kontraktu (2. 11. 2026; jen blokuje, nic neautorizuje). Při akci se vyhodnotí znovu.
  const guardSummaryAt = useCallback((at: number) => (summary
    ? withIbkrTightenMark(summary, position?.symbol ?? null, { source: quoteInfo.source, price: tick?.price ?? null, at: tick?.at ?? null, stale: quoteInfo.stale }, at)
    : null), [summary, position?.symbol, quoteInfo.source, quoteInfo.stale, tick]);
  const guardSummary = useMemo(() => guardSummaryAt(Date.now()), [guardSummaryAt]);
  // Živé P&L jen na obrazovku (INV-UI-04); bez čerstvé ceny IBKR téhož kontraktu číslo brokera.
  const displayOpenPnl = useMemo(() => (summary ? liveDisplayOpenPnl(summary, position?.symbol ?? null,
    { source: quoteInfo.source, price: tick?.price ?? null, at: tick?.at ?? null, stale: quoteInfo.stale }, INSTRUMENT.pointValue, Date.now()) : null),
  [summary, position?.symbol, quoteInfo.source, quoteInfo.stale, tick]);
  const shownOpenPnl = summary ? liveShownOpenPnl(summary, displayOpenPnl) : null;
  // Hláška nad grafem; `until` = vlastní konec, jinak 8 s.
  const [lineNotice, setLineNotice] = useState<{ tone: 'ok' | 'bad' | 'warn'; text: string; at: number; until?: number } | null>(null);
  // Správa obchodu leadera (U10): JEDEN runner a jeden zámek pro čáry grafu, zkratky i sekci
  // Správa v panelu — jediná cesta je `onManageEntry` desku (worker vše ověří znovu, nic se neopakuje).
  // Zámek je sdílený s deskem (lišta „Zrušit čekající“, Dashboard „Zrušit“), když ho desk dodá.
  const ownManageState = useLiveManageRunnerState();
  const manageState = manageLockRef ? { ...ownManageState, busyRef: manageLockRef } : ownManageState;
  const liveBusyRef = manageState.busyRef;
  const manageRunner = useLiveManageRunner({
    manage: onManageEntry,
    groupLimitStateHash: manageGroupLimitStateHash,
    state: manageState,
    onNotice: notice => setLineNotice(notice),
    landed: { entry: summary?.entry, stopLoss: summary?.stop, takeProfit: summary?.target },
  });
  const pendingMove = manageRunner.pendingMove;
  // Další příkazy (víc čekajících vstupů): čára, jejíž změna právě běží, a odeslání přes sdílený zámek čar.
  const [extraPending, setExtraPending] = useState<string | null>(null);
  const manageOrderRef = useRef(solo?.manageOrder);
  manageOrderRef.current = solo?.manageOrder;
  const runExtra = useCallback((input: Parameters<typeof runLiveExtraManage>[1]) => runLiveExtraManage({
    manage: manageOrderRef.current, busyRef: liveBusyRef, report: notice => setLineNotice(notice), setPending: setExtraPending,
  }, input), [liveBusyRef]);
  const runLiveManage = manageRunner.run;
  // C8: × holé pozice (čára, Shift+X, panel) TÝMŽ zámkem jako správa; odejde jen nabídka, kterou
  // uživatel viděl (id cíle je v id čáry), a jen když ji worker teď nabízí.
  const bareOffer = bareClose && onBareClose ? bareClose : null;
  const bareOfferRef = useRef(bareOffer);
  bareOfferRef.current = bareOffer;
  const onBareCloseRef = useRef(onBareClose);
  onBareCloseRef.current = onBareClose;
  const bareCloseRun = useMemo(() => createLiveBareCloseRun({
    close: () => onBareCloseRef.current,
    busyRef: manageState.busyRef,
    setPendingMove: manageState.setPendingMove,
    report: notice => setLineNotice(notice),
  }), [manageState.busyRef, manageState.setPendingMove]);
  const closeBare = useCallback(async (entryOperationId: string): Promise<LiveManageOutcome | null> => {
    const offer = bareOfferRef.current;
    if (!offer || offer.trade.entryOperationId !== entryOperationId) {
      setLineNotice({ at: Date.now(), tone: 'bad', text: 'Holá pozice se mezitím změnila — nic se neodeslalo.' });
      return null;
    }
    if (!offer.enabled) {
      setLineNotice({ at: Date.now(), tone: 'bad', text: `${offer.reason ?? 'Zavřít teď nejde.'} Nic se neodeslalo.` });
      return null;
    }
    return bareCloseRun(offer.trade);
  }, [bareCloseRun]);
  useEffect(() => {
    if (!lineNotice) return undefined;
    const timer = window.setTimeout(() => setLineNotice(current => (current === lineNotice ? null : current)), Math.max(0, (lineNotice.until ?? lineNotice.at + 8_000) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [lineNotice]);
  // Cenové čáry pozice: workspace je vynechá v panelu, kde pozici kreslí štítky (jinak by byla dvakrát).
  const [positionLines] = useState(createLivePriceLinesFeed);
  useEffect(() => {
    positionLines.publish(position?.symbol ?? null, position?.lines ?? []);
  }, [position, positionLines]);
  useEffect(() => () => positionLines.publish(null, []), [positionLines]);
  // Čáry DLL a MLL obchodovaného účtu (jen zobrazení, 21. 11.): kde by otevřená pozice narazila na limit propky.
  // Posouvají se s počtem kusů a průměrem; vzdálenost v bodech od živé ceny je v popisku.
  const [limitLines] = useState(createLivePriceLinesFeed);
  const limitAccount = accountBar?.accounts.find(item => item.id === accountBar.tradedAccountId) ?? null;
  const limitPrices = useMemo(() => {
    const avg = manageEntryAvgPrice ?? summary?.entry ?? null;
    if (!limitAccount || summary?.kind !== 'position' || avg == null || !(summary.quantity > 0)) return null;
    return liveLimitLinePrices({ side: summary.side, quantity: summary.quantity, averagePrice: avg, pointValue: INSTRUMENT.pointValue, tickSize: INSTRUMENT.tickSize,
      realizedToday: limitAccount.realizedToday, ...(limitAccount.dailyLossLimit != null ? { dailyLossLimit: limitAccount.dailyLossLimit } : {}), ...(limitAccount.maxLossLeft != null ? { maxLossLeft: limitAccount.maxLossLeft } : {}) });
  }, [limitAccount, summary?.kind, summary?.side, summary?.quantity, summary?.entry, manageEntryAvgPrice]);
  // Vlastní denní limit z pravidel dne (služba): kde by otevřená pozice vyčerpala zbytek limitu. Jen zobrazení.
  const riskPrice = useMemo(() => {
    const avg = manageEntryAvgPrice ?? summary?.entry ?? null;
    if (riskLimitLeftUsd == null || summary?.kind !== 'position' || avg == null || !(summary.quantity > 0)) return null;
    return liveLimitLinePrices({ side: summary.side, quantity: summary.quantity, averagePrice: avg, pointValue: INSTRUMENT.pointValue, tickSize: INSTRUMENT.tickSize, realizedToday: 0, dailyLossLimit: riskLimitLeftUsd }).dll;
  }, [riskLimitLeftUsd, summary?.kind, summary?.side, summary?.quantity, summary?.entry, manageEntryAvgPrice]);
  const limitNow = tick?.price ?? null;
  const limitPrefs = useSyncExternalStore(subscribeLiveChartAutomation, getLiveChartAutomation, getLiveChartAutomation);
  useEffect(() => {
    if (!limitPrices && !riskPrice) { limitLines.publish(null, []); return; }
    const away = (price: number) => (limitNow == null ? '' : ` · ${Math.abs(limitNow - price).toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} b`);
    const lines: LivePriceLine[] = [];
    if (riskPrice) lines.push({ id: 'risk-day', price: riskPrice.price, color: '#fb923c', style: 'dashed', title: `Limit dne −${Math.round(riskPrice.amount).toLocaleString('cs-CZ')} USD${away(riskPrice.price)}` });
    if (!limitPrices) { limitLines.publish(position?.symbol ?? null, lines); return; }
    if (limitPrices.dll && limitPrefs.limitDll) lines.push({ id: 'dll', price: limitPrices.dll.price, color: '#f59e0b', style: 'dashed', title: `DLL −${Math.round(limitPrices.dll.amount).toLocaleString('cs-CZ')} USD${away(limitPrices.dll.price)}` });
    if (limitPrices.mll && limitPrefs.limitMll && !(limitPrefs.limitDll && limitPrices.mll.price === limitPrices.dll?.price)) lines.push({ id: 'mll', price: limitPrices.mll.price, color: '#e11d48', style: 'dashed', title: `MLL −${Math.round(limitPrices.mll.amount).toLocaleString('cs-CZ')} USD${away(limitPrices.mll.price)}` });
    limitLines.publish(position?.symbol ?? null, lines);
  }, [limitPrices, riskPrice, limitNow, limitLines, position?.symbol, limitPrefs.limitDll, limitPrefs.limitMll]);
  useEffect(() => () => limitLines.publish(null, []), [limitLines]);
  // Vypnutí kopírky (INV-UI-02): jedno odeslání naráz, neověřený stav s potvrzením.
  const [disarmConfirm, setDisarmConfirm] = useState(false);
  const [disarmBusy, setDisarmBusy] = useState(false);
  const [disarmResult, setDisarmResult] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  // Zámek nezávislý na překreslení: dvojklik nesmí poslat dvě brzdy (každá má nový relay klíč).
  const disarmInFlightRef = useRef(false);
  const runDisarm = useCallback(async () => {
    if (!onDisarm || disarmBusy || disarmInFlightRef.current) return;
    disarmInFlightRef.current = true;
    setDisarmConfirm(false);
    setDisarmBusy(true);
    setDisarmResult(null);
    try { setDisarmResult(await onDisarm()); } finally { disarmInFlightRef.current = false; setDisarmBusy(false); }
  }, [disarmBusy, onDisarm]);
  // Návrh se sám nezakládá: čáry SL/TP na živém grafu jen když o ně uživatel požádá.
  // Profil indikátorů (FVG, levely, struktura) se mění za běhu — bez odběru by graf
  // po každém přepnutí vrátil stav z otevření (probliknutí, změna až po obnovení).
  const [tradeIndicators, setTradeIndicators] = useState(readTradeChartIndicators);
  useEffect(() => onTradeChartIndicatorsChange(setTradeIndicators), []);

  // Market: SL a TP jedou s cenou (drží nastavenou vzdálenost od vstupu).
  const marketEntryRef = useRef<number | null>(null);
  const marketSideRef = useRef<string | null>(null);
  useEffect(() => {
    if (!quote || draft?.type !== 'market') { marketEntryRef.current = null; return; }
    const entry = draft.side === 'buy' ? quote.ask : quote.bid;
    // Přepnutí strany (ask ↔ bid) nesmí SL/TP posunout o tick.
    const previous = marketSideRef.current === draft.side ? marketEntryRef.current : null;
    marketSideRef.current = draft.side;
    marketEntryRef.current = entry;
    // Přikoupení drží SL/TP pozice (zamčené v panelu) — s cenou nejedou.
    if (entryScaleIn != null && entryScaleIn.side === draft.side && entryScaleIn.stopLoss != null && entryScaleIn.targetPrice != null) return;
    if (previous == null || previous === entry) return;
    const delta = entry - previous;
    setDraft(current => (current && current.type === 'market' ? {
      ...current,
      stopLoss: current.stopLoss == null ? null : snapToTick(current.stopLoss + delta, INSTRUMENT.tickSize),
      takeProfit: current.takeProfit == null ? null : snapToTick(current.takeProfit + delta, INSTRUMENT.tickSize),
    } : current));
  }, [draft?.side, draft?.type, quote, entryScaleIn?.side, entryScaleIn?.stopLoss, entryScaleIn?.targetPrice]);

  const placeFromTicket = useCallback((input: LiveEntryPreviewDraft, operationId: string) => {
    const source = sourceBoxAcknowledgementRef.current;
    return withPositionBoxAcknowledgement(() => onPlaceEntry!(input, operationId), source);
  }, [onPlaceEntry]);

  const updateDraft = useCallback((next: TicketDraft | null) => {
    setDraft(next);
    if (!next) { setFromBox(false); sourceBoxAcknowledgementRef.current = null; }
  }, []);

  // Stránka pod vrstvou neroluje.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);

  // U3-PC pojistka: graf hlásí přehrávání (LIVE ho nenabízí; kdyby běželo, je panel
  // zavřený a vypnutý, zkratky nic nenavrhnou ani nespustí a čáry jsou jen pro čtení).
  const [chartReplay, setChartReplay] = useState(false);
  useEffect(() => { if (chartReplay) setTicketOpen(false); }, [chartReplay]);
  const onReplayChangeRef = useRef(onReplayChange);
  onReplayChangeRef.current = onReplayChange;
  useEffect(() => { onReplayChangeRef.current?.(chartReplay); }, [chartReplay]);
  useEffect(() => () => onReplayChangeRef.current?.(false), []);
  const replayNotice = useCallback(() => setLineNotice({ at: Date.now(), tone: 'bad', text: LIVE_HOTKEY_REPLAY_TEXT }), []);

  // U8: výchozí šablona SL/TP (★) pro nové návrhy — jen předvyplnění, nic neautorizuje.
  const templates = useLiveBracketTemplateLibrary(userId);
  const customTemplate = templates.library.defaultId != null ? defaultLiveBracketTemplate(templates.library) : null;
  // U4: velikost nového návrhu z předvoleb zařízení (do stropu skupiny); čte se znovu,
  // když návrh zmizí nebo se otevře panel (panel předvolby sám ukládá).
  const hasDraft = draft != null;
  const ticketPrefs = useMemo(() => readLiveTicketPrefs(liveTicketPrefsStorage()), [hasDraft, ticketOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Nový návrh panelu (tlačítko strany, pravý klik): předvolby zařízení + výchozí šablona. Jen předvyplnění. */
  const newDraft = useCallback((
    side: TicketSide, type: TicketOrderType, price: number,
    base?: Partial<Pick<TicketDraft, 'sizing' | 'quantity' | 'riskUsd'>> | null,
  ): TicketDraft | null => {
    if (!quote) return null;
    const result = liveTicketNewDraft({
      side, type, price, instrument: INSTRUMENT, quote, prefs: readLiveTicketPrefs(liveTicketPrefsStorage()),
      maxContracts: entryMaxContracts, template: customTemplate, scaleIn: entryScaleIn, base: base ?? null,
    });
    if (result.notes.length > 0) setLineNotice({ at: Date.now(), tone: 'warn', text: result.notes.join(' ') });
    // Jednotné SL/TP: nový návrh na stranu pozice, která už SL nebo TP má, je převezme hned (i bez otevřeného lístku).
    return liveUnifiedAddDraft(result.draft, entryScaleIn);
  }, [customTemplate, entryMaxContracts, entryScaleIn, quote]);

  // U4 „Přidat SL/TP“ k vlastnímu holému Marketu: rozpracované nohy panelu a jejich čáry
  // „· přidat“ — tah mění jen nohy v panelu, odešle je až tlačítko „Odeslat SL a TP“.
  const [attachLegs, setAttachLegs] = useState<LiveAttachLegs | null>(null);
  const attachEntry = entryBareSupported && onAttachBrackets ? entryBareEntry : null;
  const attachSide: 'long' | 'short' | null = attachEntry?.side === 'Buy' ? 'long' : attachEntry?.side === 'Sell' ? 'short' : null;
  const attachQuantity = attachEntry?.quantity ?? entryLeaderPosition?.quantity ?? 1;
  const attachReference = manageEntryAvgPrice ?? summary?.entry ?? null;
  const attachLines = useMemo(() => (attachEntry && attachSide && attachLegs && attachLegs.entryOperationId === attachEntry.operationId && !chartReplay
    ? liveAttachChartLines(attachLegs, { side: attachSide, quantity: attachQuantity }, attachReference, INSTRUMENT)
    : []), [attachEntry, attachLegs, attachQuantity, attachReference, attachSide, chartReplay]);
  const attachOperationId = attachEntry?.operationId ?? null;
  // Nohy vytažené ze štítků na čáře pozice (panel je nepotřebuje).
  const attachChipLegs = attachLegs && attachLegs.entryOperationId === attachOperationId ? attachLegs : null;
  // Odesláno s výsledkem přijato / neznámo: nic se nenabízí znovu (panel i čára, jeden stav).
  const [attachSentFor, setAttachSentFor] = useState<string | null>(null);
  const attachSent = attachSentFor != null && attachSentFor === attachOperationId;
  useEffect(() => {
    if (!attachSentFor) return undefined;
    const timer = window.setTimeout(() => setAttachSentFor(null), LIVE_ATTACH_SENT_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [attachSentFor]);
  // SL a TP po jedné: tah a × na čáře jdou rovnou k brokerovi přes worker, tímtéž zámkem.
  const legTrade = onBareLeg && bareLegTrade && !chartReplay ? bareLegTrade : null;
  const sendBareLegRef = useRef<((intent: LiveBareLegIntent) => void) | null>(null);
  sendBareLegRef.current = legTrade && onBareLeg ? intent => {
    if (intent.kind === 'move') manageState.setPendingMove({ kind: intent.leg, price: intent.price, until: Number.POSITIVE_INFINITY });
    void runLiveBareLeg({
      busyRef: manageState.busyRef, send: () => onBareLeg(legTrade, intent), intent, groupLimitStateHash: manageGroupLimitStateHash, busyText: LIVE_COMMAND_BUSY_TEXT,
      report: notice => {
        if (intent.kind === 'move') manageState.setPendingMove(current => (notice.tone === 'ok' && current ? { ...current, until: Date.now() + 5_000 } : null));
        setLineNotice({ at: Date.now(), ...notice });
      },
    });
  } : null;
  const attachChips = useMemo(() => {
    if (legTrade || !attachOperationId || !attachSide || chartReplay || attachSent || summary?.kind !== 'position') return null;
    const missing = ([['stopLoss', attachChipLegs?.stopLoss], ['takeProfit', attachChipLegs?.takeProfit]] as const).filter(([, value]) => value == null).map(([kind]) => kind);
    return { missing, canSend: missing.length === 0 };
  }, [attachChipLegs?.stopLoss, attachChipLegs?.takeProfit, attachOperationId, attachSent, attachSide, chartReplay, legTrade, summary?.kind]);
  const addChartAttachLegRef = useRef<(kind: 'stopLoss' | 'takeProfit', price?: number) => void>(() => undefined);
  addChartAttachLegRef.current = (kind, price) => {
    if (!attachOperationId || !attachSide) return;
    const market = quote ? liveAttachMarket(attachSide, quote) : null;
    const at = price != null ? snapToTick(price, INSTRUMENT.tickSize) : market != null ? liveAttachDefaults(attachSide, market, INSTRUMENT.tickSize)[kind] : null;
    if (at == null) { setLineNotice({ at: Date.now(), tone: 'bad', text: 'Čekám na cenu — nohu teď nejde připravit.' }); return; }
    setAttachLegs(previous => {
      const base = previous && previous.entryOperationId === attachOperationId ? previous : { entryOperationId: attachOperationId, stopLoss: null, takeProfit: null };
      return kind === 'stopLoss' ? { ...base, stopLoss: at } : { ...base, takeProfit: at };
    });
  };
  const sendChartAttachRef = useRef<() => Promise<void>>(async () => undefined);
  sendChartAttachRef.current = async () => {
    if (!attachEntry || !onAttachBrackets || !attachChipLegs || attachSent) return;
    if (chartReplay) { replayNotice(); return; }
    if (manageState.busyRef.current) { setLineNotice({ at: Date.now(), tone: 'warn', text: LIVE_COMMAND_BUSY_TEXT }); return; }
    // Záměr až při kliku: čerstvá kotace IBKR téhož kontraktu, pozice = holý vstup, ≥ 8 ticků (rozhoduje worker).
    const intent = liveAttachIntent({
      bareEntry: attachEntry, position: entryLeaderPosition,
      quote: quote && quoteInfo.capturedAt != null ? { symbol: previewSymbolFromChartSource(quoteInfo.source), bid: quote.bid, ask: quote.ask, at: quoteInfo.capturedAt } : null,
      stopLoss: attachChipLegs.stopLoss, takeProfit: attachChipLegs.takeProfit, tickSize: INSTRUMENT.tickSize, now: Date.now(),
    });
    if ('error' in intent) { setLineNotice({ at: Date.now(), tone: 'bad', text: intent.error }); return; }
    try {
      const result = await runWithCommandLock(manageState.busyRef, () => onAttachBrackets(intent.attach));
      setLineNotice(liveManageResultNotice('attach-brackets', result, Date.now()));
      if (result.status === 'acknowledged' || result.status === 'unknown') {
        setAttachSentFor(attachEntry.operationId);
        setAttachLegs(null);
      }
    } catch {
      // Výjimka relaye neříká, že nic neodešlo.
      setAttachSentFor(attachEntry.operationId);
      setAttachLegs(null);
      setLineNotice({ at: Date.now(), tone: 'warn', text: 'Výsledek SL/TP je neznámý — zkontroluj pozici, nic neopakuj.' });
    }
  };

  const liveLines = useMemo(() => (guardSummary ? livePositionChartLines(guardSummary, {
    manageable: Boolean(onManageEntry),
    pendingLegs: managePendingLegsSupported === true,
    moveLimit: manageMoveLimitSupported === true,
    groupLimitMove: manageGroupLimitMoveSupported === true,
    groupLimitStateHash: manageGroupLimitStateHash,
    moveBareEntry: manageMoveBareEntrySupported === true,
    stopEntryMove: solo != null,
    legQuantity: solo?.legCoverage ?? null,
    restStop: solo?.restStop === true,
    attachChips,
    bareLegs: legTrade != null,
    ...(solo ? { legRemovable: solo.legsRemovable === true } : {}),
    // × u pozice jen za čerstvě zapnuté kopírky (ne shadow) — jinak by kopie zůstaly otevřené (Flatten na přehledu).
    canClose: manageCloseSupported && copier.available && copier.status?.armed === true && copier.status.shadowMode !== true,
    // Jeden účet mimo kopírku: × dává místní služba, stav kopírky do toho nemluví.
    ...(solo ? { canClose: manageCloseSupported === true && solo.available } : {}),
    entryAvg: manageEntryAvgPrice ?? null,
    pointValue: INSTRUMENT.pointValue,
    displayOpenPnl,
    ...(pendingMove ? { pending: { [pendingMove.kind]: pendingMove.price } } : {}),
    // Další čekající vstupy kreslí vlastní vrstva (každý svou čáru s × a tažením) — jedna čára „přikoupení“ by je zdvojila.
    pendingAdd: solo?.extraOrders ? null : entryScaleIn?.pendingAdd ?? entryBarePartial,
    bareClose: bareOffer?.enabled ? { entryOperationId: bareOffer.trade.entryOperationId } : null,
  }) : []), [solo?.extraOrders != null, solo?.legCoverage, solo?.restStop, manageMoveBareEntrySupported, entryBarePartial, attachChips, copier.available, copier.status, solo?.available, displayOpenPnl, manageCloseSupported, managePendingLegsSupported, manageMoveLimitSupported, manageGroupLimitMoveSupported, manageGroupLimitStateHash, manageEntryAvgPrice, onManageEntry, pendingMove, guardSummary, entryScaleIn?.pendingAdd, bareOffer]);
  // U4/U5: kontrakt grafu — IBKR zdroj nese měsíc, jinak pozice, jinak front podle brokera.
  // Jiný kontrakt (týden rollu) nebo neznámý = šipky ani pracující příkazy se nekreslí.
  const chartContract = previewSymbolFromChartSource(quoteInfo.source) ?? position?.symbol ?? entryFrontContract ?? null;
  const shownFills = useMemo(() => (liveFills && (liveFills.fills.length > 0 || (liveFills.past?.length ?? 0) > 0) && liveFills.symbol != null && liveFills.symbol === chartContract
    ? { key: liveFills.key, fills: liveFills.fills, open: liveFills.open, ...(liveFills.past ? { past: liveFills.past } : {}) }
    : null), [chartContract, liveFills]);
  const shownWorking = workingOrders && workingOrders.contract != null && workingOrders.contract === chartContract
    && (workingOrders.lines.length > 0 || workingOrders.badges.length > 0) ? workingOrders : null;

  // U7: zvuk/hlas při fillu — stejné události a brána jako karty obchodů, jen okno s fokusem.
  useLiveFillAnnouncer({
    events: copier.available ? copyEvents ?? copier.status?.recentCopyEvents : undefined,
    fills: copier.available ? liveFills?.fills : undefined,
    fillsSymbol: liveFills?.symbol ?? null,
    available: copier.available,
    // Jeden účet mimo kopírku: jen jeho vlastní události, brána = místní služba.
    ...(solo ? { events: shownEvents, fills: undefined, available: solo.available } : {}),
    enabled: !leaving,
    requireFocus: true,
  });

  // U1: klávesové zkratky — opt-in (výchozí VYPNUTO), volba jen na tomto zařízení.
  const [hotkeysOn, setHotkeysOn] = useState(() => readLiveHotkeysEnabled(liveHotkeysStorage()));
  const [hotkeysHelp, setHotkeysHelp] = useState(false);
  const changeHotkeys = useCallback((on: boolean) => {
    writeLiveHotkeysEnabled(liveHotkeysStorage(), on);
    setHotkeysOn(on);
  }, []);
  // Poslední stisk Shift+E/X/C: rychlý dvojstisk nepošle druhý příkaz.
  const hotkeyRepeatRef = useRef<LiveClickState | null>(null);
  // Esc z grafu (most `onEscape`) i posluchač kláves volají vždy nejnovější obsluhu.
  const hotkeyHandlerRef = useRef<(event: KeyboardEvent, fromChartEscape: boolean) => void>(() => undefined);

  const picked = group ? targetAccount(group, target) : null;
  const extraOrderLines = useMemo(() => liveExtraOrderLines(solo?.extraOrders, {
    pointValue: INSTRUMENT.pointValue, manageable: solo?.manageOrder != null && solo.available && !chartReplay,
    position: summary?.kind === 'position' && summary.entry != null ? { entry: summary.entry, long: summary.side === 'long' } : null,
    ...(extraPending ? { pending: new Set([extraPending]) } : {}),
  }), [solo?.extraOrders, solo?.manageOrder != null, solo?.available, chartReplay, summary?.kind, summary?.entry, summary?.side, extraPending]); // eslint-disable-line react-hooks/exhaustive-deps
  const orderLines = useMemo(
    () => [...liveLines, ...extraOrderLines, ...(draft && quote && ticketOpen
      // Návrh Market jde s trhem: čáry nesou cenu trhu, ze které vznikly, a vrstva je posouvá s živou cenou (jen zobrazení).
      ? liveDraftChartLines(draft, INSTRUMENT, quote, picked?.short)
        // Přikoupení převezme SL a TP pozice: jeho návrhové čáry by ležely přesně na skutečných a zakrývaly jejich štítky.
        .filter(line => !(line.kind !== 'entry' && entryScaleIn != null && entryScaleIn.side === draft.side
          && (line.kind === 'stopLoss' ? entryScaleIn.stopLoss : entryScaleIn.targetPrice) === line.price))
        .map(line => (draft.type === 'market' && tick != null ? { ...line, marketBase: quote.bid } : line))
      : []), ...attachLines],
    [attachLines, draft, liveLines, extraOrderLines, picked?.short, quote, ticketOpen, tick != null, entryScaleIn?.side, entryScaleIn?.stopLoss, entryScaleIn?.targetPrice],
  );

  // Pravé tlačítko = okamžitý holý Limit/Stop (Filip 7. 11.): sólo DEMO (capability), bez pozice, čekajícího vstupu a návrhu.
  const instantBarePosition = liveTicketBarePosition(position, entryLeaderPosition);
  // Jeden účet (Rithmic): okamžité odeslání z menu grafu se nenabízí — vstup jen přes panel.
  const instantBareReady = !solo && entryBarePendingSupported && onPlaceEntry != null && !chartReplay && draft == null && !instantBarePosition.open && summary == null;
  const sendInstantBareRef = useRef<(side: TicketSide, type: 'limit' | 'stop', price: number, quantity: number) => Promise<void>>(async () => undefined);
  sendInstantBareRef.current = async (side, type, price, quantity) => {
    if (!onPlaceEntry) return;
    if (manageState.busyRef.current) { setLineNotice({ at: Date.now(), tone: 'warn', text: LIVE_COMMAND_BUSY_TEXT }); return; }
    const entry = liveInstantBareOrder({
      side, type, price, quantity, instrument: INSTRUMENT,
      gate: {
        blockedReason: quoteInfo.stale ? 'Cena grafu je zastaralá — příkaz bez SL/TP teď nejde.' : entryBlockedReason ?? instantBarePosition.reason,
        marketSupported: true, bareSupported: true, maxContracts: entryMaxContracts, positionOpen: instantBarePosition.open, now: Date.now(),
        quote: quote && quoteInfo.capturedAt != null ? { symbol: previewSymbolFromChartSource(quoteInfo.source), bid: quote.bid, ask: quote.ask, at: quoteInfo.capturedAt } : null,
      },
    });
    if ('error' in entry) { setLineNotice({ at: Date.now(), tone: 'bad', text: `Neodesláno: ${entry.error}` }); return; }
    const operationId = `entry:${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
    try {
      const result = await runWithCommandLock(manageState.busyRef, () => onPlaceEntry(entry, operationId));
      setLineNotice({ at: Date.now(), tone: result.status === 'acknowledged' ? 'ok' : result.status === 'unknown' ? 'warn' : 'bad', text: livePhonePlacedText(result) });
    } catch (reason) {
      setLineNotice({ at: Date.now(), tone: 'warn', text: `Výsledek je neznámý (${reason instanceof Error ? reason.message.slice(0, 120) : 'chyba'}) — zkontroluj leadera, nic neopakuj.` });
    }
  };

  // Režim jednoho účtu na zkušebním (smyšleném) trhu: alerty se nezakládají, nekreslí ani nehlásí. Na skutečném
  // trhu je hlídá služba Rithmic (`solo.alerts`). Jen oznámení — nic z toho nesouvisí s příkazy (INV-UI-01).
  const alertsOff = solo != null && solo.alerts !== true;
  const priceAlerts = useLivePcPriceAlerts({ conditionMarket: candleClose, watching: alertWatch, muted: alertsOff });
  // Výsledek příkazu jde do stejného sloupce karet jako obchody a upozornění. V režimu jednoho
  // účtu se potvrzení neukazuje zvlášť — co se stalo, řekne karta události (Příkaz zrušen, SL posunut…).
  const toastExtras = useMemo(() => {
    const notice = lineNotice && !(soloAccountLabel && lineNotice.tone === 'ok')
      ? manageNoticeToast({ tone: lineNotice.tone, at: lineNotice.at, text: soloAccountLabel ? liveSoloNoticeText(lineNotice.text) : lineNotice.text })
      : null;
    const cards = soloAccountLabel ? [...(extraToasts ?? []), ...(alertsOff ? [] : priceAlerts.cards)] : priceAlerts.cards;
    return notice ? [...cards, notice] : cards;
  }, [lineNotice, priceAlerts.cards, soloAccountLabel, extraToasts, alertsOff]);
  const registerBoxFollow = useLivePositionBoxFollow({
    position,
    target: String(targetKey),
    events: shownEvents,
    instrument: INSTRUMENT,
  });
  // Ekonomické zprávy: jen zobrazení (čáry, odpočet, pruh nad objednávkou) — příkaz nikdy neblokují ani nepovolují.
  const news = useLiveNews();
  // Vlastní zvuky a volba tónů stejné na všech zařízeních (jen zvuk, příkazů se netýká).
  useEffect(() => { startLiveSoundSync(); }, []);
  // Vrstva okna grafu je jediné místo, které zná `api` každého okna.
  const basePriceAlertBridge = priceAlerts.bridge;
  const priceAlertBridge = useMemo(() => ({
    ...basePriceAlertBridge,
    renderLines: (api: Parameters<typeof basePriceAlertBridge.renderLines>[0], dark: boolean) => <>
      <LiveBoxFollowPane api={api} register={registerBoxFollow} />
      <RiskWindowsLayer api={api} isDark={dark} />
      {!chartReplay && <RiskStateLayer api={api} isDark={dark} />}
      <LiveNewsLines api={api} groups={news.groups} isDark={dark} />
      {alertsOff ? null : basePriceAlertBridge.renderLines(api, dark)}
    </>,
    ...(alertsOff ? { quickAdd: () => undefined, move: () => undefined, remove: () => undefined, openEdit: () => undefined } : {}),
  }), [basePriceAlertBridge, registerBoxFollow, alertsOff, news.groups]); // eslint-disable-line react-hooks/exhaustive-deps
  const liveOrderEntry = useMemo<LiveOrderEntryBridge>(() => ({
    executionInstrument: ROOT,
    externalMarketData: marketData != null && solo?.historyFromApp !== true,
    priceAlerts: priceAlertBridge,
    chartOrderQuantity: draft && quote ? Math.max(1, ticketQuantity(draft, INSTRUMENT, quote)) : liveTicketInitialQuantity(ticketPrefs, entryMaxContracts),
    chartOrderInstant: instantBareReady,
    orderLines,
    onEscape: event => hotkeyHandlerRef.current(event, true),
    onReplayActiveChange: setChartReplay,
    liveFills: shownFills,
    liveDisplayOrders: shownWorking,
    onQuickOrder: ({ drawing, onAcknowledged }) => {
      if (chartReplay) return { ok: false, message: LIVE_HOTKEY_REPLAY_TEXT };
      if (!quote) return { ok: false, message: 'Čekám na cenu z grafu.' };
      try {
        const next = draftFromPositionBox(drawing, INSTRUMENT, quote);
        setDraft(next.draft);
        sourceBoxAcknowledgementRef.current = onAcknowledged ?? null;
        setFromBox(true);
        setTicketOpen(true);
        const kind = next.draft.type === 'market' ? 'MKT' : next.draft.type === 'limit' ? 'LMT' : 'STP';
        return {
          ok: true,
          message: `${next.draft.side === 'buy' ? 'BUY' : 'SELL'} ${kind} ${next.quantity} @ ${formatPrice(next.draft.price)} — zkontroluj v panelu`,
        };
      } catch (reason) {
        return { ok: false, message: reason instanceof Error ? reason.message : 'Z boxu se nepodařilo vytvořit návrh.' };
      }
    },
    onChartOrder: input => {
      if (!quote || chartReplay) return;
      // Typ podle živé kotace, ne podle viditelné svíčky grafu (historie po odscrollování).
      const type = input.price != null ? clickedOrderType(input.side, snapToTick(input.price, INSTRUMENT.tickSize), quote, INSTRUMENT.tickSize) : input.type;
      // Okamžitý holý Limit/Stop jen kliknutím a jen s typem, který menu ukazovalo (menu počítá ze svíčky, typ z kotace).
      if (instantBareReady && input.viaPointer === true && input.price != null && type !== 'market' && type === input.type) {
        void sendInstantBareRef.current(input.side, type, snapToTick(input.price, INSTRUMENT.tickSize), input.quantity);
        return;
      }
      // Počet z menu grafu je výslovná volba (šablona ho nepřepíše); velikost podle rizika z návrhu, jinak z předvoleb.
      const next = newDraft(input.side, type, input.price ?? quote.ask, { sizing: draft?.sizing, quantity: input.quantity, riskUsd: draft?.riskUsd });
      if (!next) return;
      setDraft(next);
      setFromBox(false); sourceBoxAcknowledgementRef.current = null;
      setTicketOpen(true);
    },
    livePositionOwnerId: LIVE_POSITION_OWNER,
    onOrderLineChange: (line, kind, price, startLine) => {
      // Čáry jen pro zobrazení (pracující příkazy, U5) nikdy nic nemění ani neposílají.
      if (isLiveDisplayOnlyLine(line)) return;
      // Další příkaz (další čekající vstup nebo noha části pozice): cíl je id příkazu z čáry.
      if (liveExtraLineTarget(line)) {
        if (chartReplay) { replayNotice(); return; }
        const snapped = snapToTick(price, INSTRUMENT.tickSize);
        if (startLine && startLine.price !== line.price) { setLineNotice({ at: Date.now(), tone: 'bad', text: 'Příkaz se během tažení změnil — nic se neodeslalo.' }); return; }
        if (snapped === line.price) return;
        void runExtra({ line, action: 'move', expect: line.price, next: snapped });
        return;
      }
      if (line.ownerId === LIVE_POSITION_OWNER) {
        if (chartReplay) { replayNotice(); return; }
        if (!summary) return;
        const snapped = snapToTick(price, INSTRUMENT.tickSize);
        const current = kind === 'entry' ? summary.entry : kind === 'stopLoss' ? summary.stop : summary.target;
        // „Co jsem viděl“ = cena při chycení čáry; změnila-li se během tahu, nic neposílat.
        if ((startLine && startLine.price !== current) || liveGroupLineSnapshotChanged(startLine, manageGroupLimitStateHash)) {
          setLineNotice({ at: Date.now(), tone: 'bad', text: `${kind === 'entry' ? 'Limit' : kind === 'stopLoss' ? 'SL' : 'TP'} se během tažení změnil — nic se neodeslalo.` });
          return;
        }
        if (snapped === current) return;
        const blocked = liveLineMoveBlockReason(guardSummaryAt(Date.now()) ?? summary, kind, snapped, { pendingLegs: managePendingLegsSupported === true || sendBareLegRef.current != null, moveLimit: manageMoveLimitSupported === true, groupLimitMove: manageGroupLimitMoveSupported === true, moveBareEntry: manageMoveBareEntrySupported === true, stopEntryMove: solo != null });
        if (blocked) { setLineNotice({ at: Date.now(), tone: 'bad', text: blocked }); return; }
        if (kind !== 'entry' && sendBareLegRef.current && current != null) { sendBareLegRef.current({ kind: 'move', leg: kind, price: snapped, current, ...(startLine?.groupLimitStateHash ? { groupLimitStateHash: startLine.groupLimitStateHash } : {}) }); return; }
        void runLiveManage(kind === 'entry' ? 'move-limit' : kind === 'stopLoss' ? 'move-stop' : 'move-target', current, snapped, kind, startLine?.groupLimitStateHash);
        return;
      }
      if (line.ownerId === LIVE_ATTACH_OWNER) {
        // „· přidat“ (U4): tah mění jen nohy v panelu; nic neodchází.
        if (kind === 'entry') return;
        const snapped = snapToTick(price, INSTRUMENT.tickSize);
        setAttachLegs(previous => (previous && attachOperationId != null && previous.entryOperationId === attachOperationId
          ? (kind === 'stopLoss' ? { ...previous, stopLoss: snapped } : { ...previous, takeProfit: snapped })
          : previous));
        return;
      }
      if (line.ownerId !== LIVE_DRAFT_ID) return;
      setDraft(previous => {
        if (!previous) return previous;
        if (kind === 'entry') return withEntryPrice(previous, price, INSTRUMENT);
        const snapped = snapToTick(price, INSTRUMENT.tickSize);
        return kind === 'stopLoss' ? { ...previous, stopLoss: snapped } : { ...previous, takeProfit: snapped };
      });
    },
    onOrderLineSwallowed: () => setLineNotice({ at: Date.now(), tone: 'warn', text: LIVE_ACTION_CHANGED_TEXT }),
    marketPrice: () => { const last = liveFeed?.lastPrice(ROOT); return last == null || !Number.isFinite(last) ? null : snapToTick(last, INSTRUMENT.tickSize); },
    ...(liveFeed ? { subscribeMarket: (listener: () => void) => liveFeed.subscribe(listener) } : {}),
    onOrderLineCancel: line => {
      if (isLiveDisplayOnlyLine(line)) return;
      if (line.ownerId === LIVE_POSITION_OWNER && chartReplay) { replayNotice(); return; }
      // × dalšího čekajícího vstupu: zruší jen tento příkaz (podle id).
      if (liveExtraLineTarget(line)) {
        if (chartReplay) { replayNotice(); return; }
        if (line.kind === 'entry') void runExtra({ line, action: 'cancel', expect: line.price });
        return;
      }
      // Čekající přikoupení: zrušit jen jeho vstup (desk pošle `cancel-entry` jeho lístku s jeho qty).
      if (line.id === LIVE_PENDING_ADD_LINE_ID) {
        const pendingAddPrice = entryScaleIn?.pendingAdd?.price ?? entryBarePartial?.price;
        if (pendingAddPrice != null) void runLiveManage('cancel-entry', pendingAddPrice);
        return;
      }
      if (line.ownerId === LIVE_POSITION_OWNER) {
        // C8: × holé pozice (z čáry / Shift+X) — jen nabídka s týmž id cíle.
        const bareEntryId = liveBareLineEntryId(line.id);
        if (bareEntryId != null) { void closeBare(bareEntryId); return; }
        // × na SL nebo TP: zrušit jen tu nohu, čip se vrátí na vstup.
        if (line.kind !== 'entry' && sendBareLegRef.current && summary) {
          sendBareLegRef.current({ kind: 'remove', leg: line.kind, stop: summary.stop, target: summary.target });
          return;
        }
        if (line.kind === 'entry' && summary?.kind === 'pending') void runLiveManage('cancel-entry', summary.leader?.entry);
        // Zavřít obchod: „co jsem viděl“ = SL leadera (+ qty leadera v desku); worker ověří tvar u brokera.
        // Pozice z přikoupení s rozjetými SL: „co jsem viděl“ = nejochrannější SL od workeru (worker ho porovná znovu).
        // Jeden účet mimo kopírku: zavření nezávisí na SL (pozice bez ochrany musí jít zavřít); služba čte stav sama.
        if (solo && line.kind === 'entry' && summary?.kind === 'position') { void runLiveManage('close-position', summary.stop ?? summary.entry ?? 0); return; }
        const closeReference = line.groupLimitStateHash ? summary?.leader?.entry ?? summary?.entry : summary?.stop ?? entryScaleIn?.stopLoss;
        if (line.kind === 'entry' && summary?.kind === 'position') void runLiveManage('close-position', closeReference, undefined, undefined, line.groupLimitStateHash);
        return;
      }
      // × u „· přidat“ vyhodí jen rozpracovanou nohu z návrhu; u brokera nic.
      if (line.ownerId === LIVE_ATTACH_OWNER) {
        const leg = line.kind;
        setAttachLegs(previous => (previous ? (leg === 'stopLoss' ? { ...previous, stopLoss: null } : leg === 'takeProfit' ? { ...previous, takeProfit: null } : previous) : previous));
        return;
      }
      if (line.ownerId !== LIVE_DRAFT_ID) return;
      if (line.kind === 'entry') { updateDraft(null); return; }
      setDraft(previous => (previous ? (line.kind === 'stopLoss' ? { ...previous, stopLoss: null } : { ...previous, takeProfit: null }) : previous));
    },
    onOrderLineAction: (line, actionId) => {
      if (isLiveDisplayOnlyLine(line)) return;
      if (line.ownerId === LIVE_POSITION_OWNER && actionId === LIVE_ATTACH_SEND_ACTION) { void sendChartAttachRef.current(); return; }
      if (line.ownerId !== LIVE_POSITION_OWNER || actionId !== 'break-even' || !summary) return;
      if (chartReplay) { replayNotice(); return; }
      const be = liveBreakEven(guardSummaryAt(Date.now()) ?? summary, manageEntryAvgPrice ?? (sendBareLegRef.current ? summary.entry : null));
      if (be.blocked || be.price == null) { setLineNotice({ at: Date.now(), tone: 'bad', text: be.blocked ?? 'BE teď nejde.' }); return; }
      if (sendBareLegRef.current && summary.stop != null) { sendBareLegRef.current({ kind: 'move', leg: 'stopLoss', price: be.price, current: summary.stop }); return; }
      void runLiveManage('move-stop', summary.stop, be.price, 'stopLoss');
    },
    onOrderLineAddBracket: (line, kind, price, startLine) => {
      // „+ SL“ / „+ TP“ u holé pozice: jen návrh nohy, odchází až tlačítkem na čáře.
      if (line.ownerId === LIVE_POSITION_OWNER && sendBareLegRef.current) {
        // Odchází jen puštění čipu na cenu; samotný klik nic neposílá.
        if (price == null || !summary) { setLineNotice({ at: Date.now(), tone: 'warn', text: 'Čip táhni na cenu, kde chceš mít nohu.' }); return; }
        if (liveGroupLineSnapshotChanged(startLine ?? line, manageGroupLimitStateHash)) { setLineNotice({ at: Date.now(), tone: 'bad', text: 'Stav účtů se během tažení změnil — nic se neodeslalo.' }); return; }
        sendBareLegRef.current({ ...(startLine?.groupLimitStateHash ? { groupLimitStateHash: startLine.groupLimitStateHash } : {}), kind: 'add', leg: kind, price: snapToTick(price, INSTRUMENT.tickSize), stop: summary.stop, target: summary.target });
        return;
      }
      if (line.ownerId === LIVE_POSITION_OWNER) { addChartAttachLegRef.current(kind, price); return; }
      if (!quote || line.ownerId !== LIVE_DRAFT_ID) return;
      setDraft(previous => (previous ? withBracket(previous, kind === 'stopLoss' ? 'sl' : 'tp', INSTRUMENT, quote, price) : previous));
    },
  }), [runExtra, liveFeed, manageMoveBareEntrySupported, marketData != null, solo?.historyFromApp, instantBareReady, entryBarePartial, priceAlertBridge, attachOperationId, chartReplay, closeBare, draft, entryMaxContracts, guardSummaryAt, manageEntryAvgPrice, manageMoveLimitSupported, manageGroupLimitMoveSupported, manageGroupLimitStateHash, managePendingLegsSupported, newDraft, orderLines, quote, replayNotice, runLiveManage, shownFills, shownWorking, summary, ticketPrefs, updateDraft, entryScaleIn?.pendingAdd, entryScaleIn?.stopLoss]);

  /**
   * Klávesa → záměr → funkce obrazovky (U1). Rozhoduje `resolveLiveHotkey`; BE, zavřít
   * a zrušit čekající jdou přes TYTÉŽ funkce čáry jako myš (most výše).
   * Nikdy `onPlaceEntry` ani odeslání panelu — vstup odešle jen tlačítko panelu.
   */
  const prefillFromHotkey = (side: TicketSide) => {
    const now = Date.now();
    const base = draft
      ? { sizing: draft.sizing, quantity: draft.quantity, riskUsd: draft.riskUsd }
      : liveTicketDraftBase(readLiveTicketPrefs(liveTicketPrefsStorage()), entryMaxContracts);
    const brackets = customTemplate && quote ? { template: customTemplate, quote } : null;
    const result = liveHotkeyDraft(side, {
      quote, quoteAt: quoteInfo.capturedAt, quoteStale: quoteInfo.stale, marketSupported: entryMarketSupported,
      instrument: INSTRUMENT, base, now,
      // Výchozí šablona (★) smí změnit jen SL/TP; typ, cenu ani velikost ne.
      ...(brackets ? {
        applyBrackets: (next: TicketDraft) => liveTicketNewDraft({
          side: next.side, type: next.type, price: next.price, instrument: INSTRUMENT, quote: brackets.quote,
          maxContracts: entryMaxContracts, template: brackets.template, scaleIn: entryScaleIn,
          base: { sizing: next.sizing, quantity: next.quantity, riskUsd: next.riskUsd },
        }).draft,
      } : {}),
    });
    if ('error' in result) { setLineNotice({ at: now, tone: 'bad', text: result.error }); return; }
    // Fokus pryč z panelu (hlavně z tlačítka Odeslat po kliku, který nic neodeslal):
    // Enter / mezerník by jinak nový návrh odeslal bez myši (oponentura vlny B).
    liveReleaseTicketFocus(typeof document === 'undefined' ? null : document);
    sourceBoxAcknowledgementRef.current = null;
    setDraft(result.draft);
    setFromBox(false);
    setTicketOpen(true);
    setLineNotice({ at: now, tone: 'ok', text: `Návrh ${side === 'buy' ? 'BUY' : 'SELL'} ${result.draft.type === 'market' ? 'MKT' : 'LMT'} v panelu — odešle ho jen tlačítko panelu.` });
  };
  hotkeyHandlerRef.current = (event, fromChartEscape) => {
    if (!hotkeysOn) return;
    // Esc s otevřenou nápovědou patří nápovědě.
    if (fromChartEscape && hotkeysHelp) return;
    const intent = liveHotkeyAction(event, {
      dialogOpen: disarmConfirm || liveHotkeyOverlayOpen(typeof document === 'undefined' ? null : document),
      leaving,
      hidden: typeof document === 'undefined' || document.visibilityState !== 'visible',
      // Esc smí zahodit návrh jen z mostu grafu (kreslení ve všech panelech nečinné).
      ...(fromChartEscape ? { drawingIdle: true } : {}),
    });
    if (!intent || (intent.kind === 'discard-draft' && !fromChartEscape)) return;
    const now = Date.now();
    const replayText = liveHotkeyReplayBlocked(intent, chartReplay);
    if (replayText) {
      event.preventDefault();
      setLineNotice({ at: now, tone: 'bad', text: replayText });
      return;
    }
    // BE stejnou funkcí jako tlačítko na čáře, spočítané v okamžiku stisku.
    const breakEven = summary ? liveBreakEven(guardSummaryAt(now) ?? summary, manageEntryAvgPrice ?? null) : null;
    const outcome = resolveLiveHotkey(intent, { lines: orderLines, breakEven, hasDraft: draft != null, busy: liveBusyRef.current, solo: solo != null }, hotkeyRepeatRef, now);
    if (outcome.kind === 'none') return;
    event.preventDefault();
    dispatchLiveHotkeyOutcome(outcome, {
      prefill: prefillFromHotkey,
      discard: () => updateDraft(null),
      breakEven: line => liveOrderEntry.onOrderLineAction?.(line, 'break-even'),
      cancelLine: line => liveOrderEntry.onOrderLineCancel(line),
      notice: notice => setLineNotice({ at: now, ...notice }),
      // Shift+F jen požádá LiveSafetyControls o dialog Flatten All (INV-UI-02); nic neprovede.
      // Jeden účet mimo kopírku: dialog by zavíral skupinu Tradovate, ne pozici v tomto grafu.
      openFlatten: () => requestLiveSafetyConfirmation('flatten-group', 'hotkey'),
      ...(solo ? { openFlatten: () => { setLineNotice({ at: now, tone: 'warn', text: LIVE_HOTKEY_SOLO_FLATTEN_TEXT }); return true; } } : {}),
      toggleHelp: () => setHotkeysHelp(open => !open),
    });
  };
  useEffect(() => {
    if (!hotkeysOn) return undefined;
    const onKeyDown = (event: KeyboardEvent) => hotkeyHandlerRef.current(event, false);
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [hotkeysOn]);

  const surface = isDark ? 'bg-[#070a0f] text-slate-100' : 'bg-[#f4f6f8] text-slate-900';
  const bar = isDark ? 'border-white/10 bg-[#0d1219]' : 'border-slate-200 bg-white';
  const tabTone = (active: boolean) => (active
    ? 'border-indigo-500 text-indigo-500'
    : `border-transparent ${isDark ? 'text-slate-400 hover:text-slate-100' : 'text-slate-500 hover:text-slate-900'}`);

  // Hlavička se s výběrem účtu slučuje s lištou grafu — jen když je graf vykreslený (jinak by zmizela navigace i OFF).
  const mergedHeader = Boolean(accountBar) && chart.candles.length > 0;
  const headerRight = (<>
        {chart.liveSource && <span className={`hidden whitespace-nowrap px-2 font-mono text-[10px] 2xl:inline ${isDark ? 'text-slate-500' : 'text-slate-400'}`} title="Zdroj živé svíčky">{chart.liveSource}</span>}
        {/* Skutečný stav kopírky (jako stavová lišta LIVE); klik vede na přehled s vypnutím. */}
        {strip.notice && <button type="button" onClick={() => onNavigate('overview')} title={strip.notice} className="flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-rose-500/60 bg-rose-500/10 px-2.5 text-[11px] font-extrabold text-rose-500">Incident kopírky →</button>}
        {!strip.notice && attention.length > 0 && <button type="button" onClick={() => onNavigate('overview')} title={`Na přehledu: ${attention.join(', ')}.`} className="flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-amber-500/50 bg-amber-500/10 px-2.5 text-[11px] font-extrabold text-amber-600">Zkontroluj Live Dashboard →</button>}
        {copier.reconnectRequired > 0 && <button type="button" onClick={() => onNavigate('overview')} className="flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-amber-500/50 bg-amber-500/10 px-2.5 text-[11px] font-extrabold text-amber-600">Tradovate: přihlásit znovu</button>}
        {/* Rithmic graf (solo): štítky Worker a Kopírka Tradovate jsou jen informační a lištu zahlcují
            (rozhodnutí Filipa 21. 11.). Incident kopírky, „Zkontroluj Live Dashboard" a OFF zůstávají (INV-UI-02). */}
        {workerChip && !solo && <button type="button" onClick={() => onNavigate('overview')} title={workerChip.title} className={`flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[11px] font-bold ${TONE[workerChip.tone].ring}`}>
          <i className={`h-[7px] w-[7px] rounded-full ${TONE[workerChip.tone].dot}`} />Worker <b className={TONE[workerChip.tone].text}>{workerChip.value}</b>
        </button>}
        <LiveNewsChip warning={news.warning} />
        {accountBar && <LiveAccountBar data={accountBar} openPnl={shownOpenPnl} isDark={isDark} />}
        {/* Čip pravidel dne (Rithmic): kreslí ho RithmicLiveChart portálem do tohoto místa — obrazovka se kvůli jeho odpočtu nepřekresluje. */}
        {riskSlotRef && <span ref={riskSlotRef} data-live-risk-slot style={{ display: 'contents' }} />}
        {/* S výběrem účtu v liště (21. 11.) zůstává ze štítku jen stav spojení, a to jen když je co hlásit. */}
        {marketData?.liveFeed?.carriesVolume && <FeedInspector test={marketData.quality.title.includes('Test') || solo?.label?.includes('LOCAL-SIM')} symbol={marketData.liveSource ?? ''} gaps={marketData.quality.missingMinutes} />}
        {accountBar && solo?.statusNote && <span data-solo-status title={soloAccountLabel ?? undefined}
          className={`flex h-[30px] items-center whitespace-nowrap rounded-lg border px-2.5 text-[11px] font-extrabold ${solo.statusNote === 'jen čtení' || solo.statusNote === 'jen zavírání' || solo.statusNote === 'připojuji' ? 'border-amber-500/60 bg-amber-500/10 text-amber-500' : 'border-rose-500/60 bg-rose-500/10 text-rose-500'}`}>{solo.statusNote}</span>}
        {soloAccountLabel && !accountBar && <span title="Tento graf obchoduje jen tento účet. Kopírka Tradovate s ním nesouvisí." className="flex h-[30px] items-center whitespace-nowrap rounded-lg border border-indigo-500/50 bg-indigo-500/10 px-2.5 text-[11px] font-extrabold text-indigo-400">{soloAccountLabel}</span>}
        {solo?.reduce && <button
          type="button"
          data-solo-reduce
          disabled={solo.reduce.busy}
          onClick={solo.reduce.run}
          title="Zavře jednu část pozice hned u trhu — tu s méně ochranným SL (její TP se posune za trh, její SL zruší burza). Zbytek pozice si nechá své SL/TP. Celou pozici zavírá vedlejší červené tlačítko."
          className="flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-amber-500/60 bg-amber-500/10 px-2.5 text-[11px] font-extrabold text-amber-500 hover:bg-amber-500/20 disabled:cursor-wait disabled:opacity-60"
        >{solo.reduce.busy ? 'Zavírám část…' : `Zavřít ${solo.reduce.quantity} ks`}</button>}
        {solo?.emergencyClose && <button
          type="button"
          data-solo-emergency-close
          disabled={solo.emergencyClose.busy}
          onClick={solo.emergencyClose.run}
          title="Zavře pozici tohoto účtu hned Marketem a zruší její příkazy. Nečeká na jiný rozběhnutý příkaz."
          className="flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-rose-500/60 bg-rose-500/10 px-2.5 text-[11px] font-extrabold text-rose-500 hover:bg-rose-500/20 disabled:cursor-wait disabled:opacity-60"
        ><X size={12} />{solo.emergencyClose.busy ? 'Zavírám…' : 'Zavřít pozici'}</button>}
        {/* Solo (Rithmic): čip kopírky Tradovate jen při varování nebo problému (nouzové zastavení, zámek dne …). */}
        {copierChip && (!solo || copierChip.tone === 'warn' || copierChip.tone === 'danger') && <button
          type="button"
          onClick={() => onNavigate('overview')}
          title={`${copierChip.title ?? 'Stav kopírky ze stavu workeru.'} Zapnutí a vypnutí je na Live Dashboardu.`}
          className={`flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[11px] font-bold ${TONE[copierChip.tone].ring} ${isDark ? 'hover:bg-white/[0.06]' : 'hover:bg-white/70'}`}
        >
          <i className={`h-[7px] w-[7px] rounded-full ${TONE[copierChip.tone].dot}`} />{soloAccountLabel ? 'Kopírka Tradovate' : 'Kopírka'} <b className={TONE[copierChip.tone].text}>{copierChip.value}</b>
        </button>}
        {disarm && onDisarm && <div className="relative">
          <button
            type="button"
            disabled={disarmBusy}
            onClick={() => (disarm.unverified ? setDisarmConfirm(open => !open) : void runDisarm())}
            title="Vypne kopírku stejnou cestou jako Live Dashboard. Pozice nezavírá; followeři přestanou dostávat posuny SL a výstupy."
            className="flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-rose-500/50 px-2.5 text-[11px] font-extrabold text-rose-500 hover:bg-rose-500/10 disabled:cursor-wait disabled:opacity-60"
          ><Power size={12} />{disarmBusy ? 'Vypínám…' : solo ? `${disarm.label} Tradovate` : disarm.label}</button>
          {disarmConfirm && <div role="dialog" aria-label="Vypnout kopírku bez ověřeného stavu" className={`absolute right-0 top-[calc(100%+6px)] z-[95] grid w-[340px] gap-2 rounded-xl border p-3 text-[11.5px] leading-snug shadow-xl ${isDark ? 'border-white/10 bg-[#0d1219] text-slate-200' : 'border-slate-200 bg-white text-slate-800'}`}>
            <b className="text-[12.5px]">Vypnout kopírku bez ověřeného stavu?</b>
            <span>{UNVERIFIED_DISARM_TEXT}</span>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDisarmConfirm(false)} className={`h-8 rounded-lg border px-3 font-extrabold ${isDark ? 'border-white/15' : 'border-slate-300'}`}>Zpět</button>
              <button type="button" onClick={() => void runDisarm()} className="h-8 rounded-lg bg-rose-600 px-3 font-extrabold text-white">Přesto vypnout</button>
            </div>
          </div>}
          {disarmResult && !disarmConfirm && <div role="status" className={`absolute right-0 top-[calc(100%+6px)] z-[95] w-[320px] rounded-xl border p-2.5 text-[11px] font-bold leading-snug shadow-xl ${disarmResult.tone === 'error' ? 'border-rose-500/50 bg-rose-500/10 text-rose-500' : isDark ? 'border-white/10 bg-[#0d1219] text-slate-200' : 'border-slate-200 bg-white text-slate-700'}`}>
            {disarmResult.text}
            <button type="button" onClick={() => setDisarmResult(null)} className="ml-2 opacity-70" aria-label="Zavřít">×</button>
          </div>}
        </div>}
        {group && <LiveGroupChip
          isDark={isDark}
          group={group}
          target={target}
          copierChip={copierChip}
          onOpenDashboard={() => onNavigate('overview')}
        />}
        <button
          type="button"
          // U3-PC pojistka: během přehrávání v grafu se panel neotevře (nic se z něj neodešle).
          disabled={chartReplay}
          title={chartReplay ? (solo ? REPLAY_TICKET_TEXT_SOLO : REPLAY_TICKET_TEXT) : undefined}
          onClick={() => {
            // Otevření panelu bez pozice a bez návrhu rovnou předvybere Koupit (Limit 10 b pod trhem), aby šel hned
            // zvolit Market / Limit / Stop. Je to jen návrh — odešle ho až tlačítko panelu.
            if (!ticketOpen && !draft && !summary && quote) {
              const next = newDraft('buy', 'limit', quote.ask - 10);
              if (next) {
                liveReleaseTicketFocus(typeof document === 'undefined' ? null : document);
                setDraft(next); setFromBox(false); sourceBoxAcknowledgementRef.current = null;
              }
            }
            setTicketOpen(open => !open);
          }}
          className={`ml-1 flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[11px] font-extrabold disabled:cursor-not-allowed disabled:opacity-45 ${ticketOpen
            ? isDark ? 'bg-white/10 text-white' : 'bg-slate-900/[0.06] text-slate-900'
            : 'bg-gradient-to-b from-blue-500 to-blue-600 text-white shadow-[0_6px_16px_-8px_#2563eb]'}`}
        >{ticketOpen ? <><PanelRightClose size={13} />Skrýt objednávku</> : <><PanelRightOpen size={13} />Objednávka</>}
          {/* Se zavřeným panelem ukazuje tlačítko běžící pozici (jen zobrazení z brokera). */}
          {!ticketOpen && summary?.kind === 'position' && <span className="rounded-[5px] bg-white/[0.18] px-1.5 py-px font-mono text-[10px] font-extrabold">
            {summary.side === 'long' ? 'LONG' : 'SHORT'} {summary.quantity}{shownOpenPnl != null ? ` · ${formatUsd(shownOpenPnl)}` : ''}
          </span>}
        </button>
        <button
          type="button"
          onClick={() => onNavigate('overview')}
          title="Zavřít graf (Live Dashboard)"
          aria-label="Zavřít graf"
          className={`ml-0.5 flex h-8 w-8 items-center justify-center rounded-md ${isDark ? 'text-slate-400 hover:bg-white/5 hover:text-white' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-950'}`}
        ><X size={16} /></button>
  </>);
  // Navigace ve sloučené liště: jen ikony (na přehled s DISARM a kill se jde vždy — INV-UI-02).
  const compactTabs = tabs.length > 0 ? <nav className="flex items-center gap-0.5" aria-label="LIVE navigace">
    {tabs.map(item => {
      const Icon = item.icon;
      const active = item.id === 'chart';
      const blocked = navigationBlocked && !active && item.id !== 'overview';
      return <button key={item.id} type="button" disabled={blocked} onClick={() => onNavigate(item.id)}
        title={blocked ? 'Čekám na potvrzení změny konfigurace workerem' : item.label} aria-label={item.label}
        className={`grid h-8 w-8 place-items-center rounded-md disabled:cursor-wait disabled:opacity-40 ${active ? 'text-indigo-400' : isDark ? 'text-slate-400 hover:bg-white/5 hover:text-white' : 'text-slate-500 hover:bg-slate-100'}`}><Icon size={15} /></button>;
    })}
  </nav> : null;

  const screen = (
    <div className={`fixed inset-0 z-[300] flex flex-col ${leaving ? 'live-chart-leave' : 'live-chart-enter'} ${surface} ${isDark ? 'dark' : ''}`} style={{ bottom: 'var(--live-safety-height, 0px)' }} role="region" aria-label="LIVE graf" aria-hidden={leaving || undefined}>
      {/* Aurorová záře při příchodu — jednou, pak je průhledná a nebere kliky. */}
      <div className="live-chart-aurora" aria-hidden="true" />
      {/* Vlastní vrstva nad grafem: rozbalovací okna hlavičky (účty skupiny,
          potvrzení vypnutí) jinak zapadnou pod plovoucí prvky grafu. */}
      {/* S výběrem účtu se hlavička slučuje s lištou grafu (21. 11.): obsah jde do pevné pravé části lišty. */}
      {!mergedHeader && <header className={`live-chart-header relative z-[800] flex h-11 shrink-0 items-center gap-1 border-b px-2 ${bar}`}>
        {!accountBar && <span className="px-2 text-[11px] font-black tracking-[0.14em] text-indigo-500">LIVE</span>}
        <nav className="flex h-full min-w-0 items-stretch gap-0.5 overflow-x-auto no-scrollbar" aria-label="LIVE navigace">
          {tabs.map(item => {
            const Icon = item.icon;
            const active = item.id === 'chart';
            // Na přehled (DISARM, kill) se jde vždy — INV-UI-02.
            const blocked = navigationBlocked && !active && item.id !== 'overview';
            return <button
              key={item.id}
              type="button"
              disabled={blocked}
              title={blocked ? 'Čekám na potvrzení změny konfigurace workerem' : undefined}
              onClick={() => onNavigate(item.id)}
              className={`flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-[11.5px] font-bold transition-colors disabled:cursor-wait disabled:opacity-40 ${tabTone(active)}`}
            ><Icon size={13} />{item.label}</button>;
          })}
        </nav>
        <span className="flex-1" />
        {headerRight}
      </header>}
      <div className="flex min-h-0 flex-1">
        <div className="relative flex min-w-0 flex-1 flex-col">
          {/* Rithmic graf (solo): běžný řádek „Poslední svíčka…" schovaný (rozhodnutí Filipa 21. 11.); varování o datech zůstává. */}
          {(!solo || chart.quality.tone === 'warn') && <ChartDataStatus quality={chart.quality} />}
          <div className="relative min-h-0 flex-1">
          {/* Všechna oznámení v grafu jsou karty vlevo dole — i výsledek příkazu (dřív text nahoře uprostřed). */}
          <LiveTradeToasts events={shownEvents} extra={toastExtras} capExtra copierArmed={closeAllowed} isDark={isDark} hideAccounts={Boolean(soloAccountLabel)} />
          {chart.candles.length > 0 ? (
            <AlphaTradeChartWorkspace
              key={day}
              embedded
              trade={anchor}
              entryMs={anchor.entryTime!}
              exitMs={anchor.timestamp}
              initialRoot={ROOT}
              layoutScope={solo ? 'live-trading-rithmic' : 'live-trading'}
              defaultLayoutId="1"
              initialCandles={chart.candles}
              isDark={isDark}
              toolbarFixedEnd={mergedHeader ? <div className="flex items-center gap-1" data-live-merged-header>{compactTabs}{headerRight}</div> : undefined}
              toolbarEnd={<>
                {!alertsOff && <LivePcAlertsButton alerts={priceAlerts} isDark={isDark} />}
                <LiveFillAnnounceToggle isDark={isDark} />
                <LiveAutomationButton isDark={isDark} />
                <LiveHotkeysHelp isDark={isDark} enabled={hotkeysOn} onEnabledChange={changeHotkeys} open={hotkeysHelp} onOpenChange={setHotkeysHelp} solo={solo != null} />
                <LiveThemeToggle isDark={isDark} />
              </>}
              tradeIndicators={tradeIndicators}
              onTradeIndicatorsChange={writeTradeChartIndicators}
              liveCandles={chart.liveFeed}
              resetViewOnOpen
              liveOrderEntry={liveOrderEntry}
              livePriceLines={positionLines}
              liveLimitLines={accountBar ? limitLines : null}
              sessionAnalysis
              liveSnapshotRoot={ROOT}
              onClose={() => onNavigate('overview')}
            />
          ) : (
            <div className="absolute inset-0 grid place-items-center p-6 text-center">
              {chart.loading ? <QuantumSpinner /> : (
                <div className="max-w-[420px]">
                  <p className="m-0 text-sm font-extrabold">Svíčky pro dnešek nejsou</p>
                  <p className={`mt-1.5 text-[12.5px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{chart.error ?? 'Živé svíčky chybí — zkontroluj worker a zdroj ceny (IBKR / TradingView).'}</p>
                </div>
              )}
            </div>
          )}
          </div>
        </div>
        {/* Přilepený ke grafu; zavřený zůstává připojený (bez šířky, inert),
            aby otevření i zavření mohlo plynule animovat. */}
        <div className={`live-chart-ticket-dock ${ticketOpen && !chartReplay ? 'is-open' : ''}`} inert={!ticketOpen || chartReplay} aria-hidden={!ticketOpen || chartReplay || undefined}>
        <aside className="live-chart-ticket flex h-full w-[304px] flex-col">
          <LiveNewsTicketNote warning={news.warning} isDark={isDark} />
          <div className="min-h-0 flex-1">
          <LiveOrderTicket
            soloLabel={soloAccountLabel}
            limitsLabel={solo?.limitsLabel}
            quantityLimits={solo?.quantityLimits}
            lastCloseLabel={solo?.lastCloseLabel}
            shownOpenPnl={shownOpenPnl}
            isDark={isDark}
            instrument={INSTRUMENT}
            quote={quote}
            draft={draft}
            onDraft={updateDraft}
            fromBox={fromBox}
            units={units}
            onUnits={setUnits}
            scope={scope}
            onScope={setScope}
            group={group}
            target={target}
            onTarget={setPickedTarget}
            quoteInfo={quoteInfo}
            position={position}
            onPreviewEntry={onPreviewEntry}
            {...(onPlaceEntry ? { onPlaceEntry: placeFromTicket } : {})}
            {...(onManageEntry ? { onManageEntry } : {})}
            manageEntryAvgPrice={manageEntryAvgPrice ?? null}
            entryMarketSupported={entryMarketSupported}
            entryMaxContracts={entryMaxContracts}
            entryScaleIn={entryScaleIn}
            entryFrontContract={entryFrontContract}
            // U4/U8/U10 (3. 11. 2026): jen podklady panelu; příkazy dál jen přes callbacky desku.
            entryBareSupported={entryBareSupported}
            entryBarePendingSupported={entryBarePendingSupported}
            entrySingleLegSupported={solo?.singleLeg === true}
            entryBareLimitSupported={entryBareLimitSupported}
            entryBareEntry={entryBareEntry}
            entryLeaderPosition={entryLeaderPosition}
            {...(onAttachBrackets ? { onAttachBrackets } : {})}
            entryBlockedReason={entryBlockedReason}
            attachLegs={attachLegs}
            onAttachLegs={setAttachLegs}
            manageLeaderAccountId={manageLeaderAccountId}
            manageGuardAt={guardSummaryAt}
            manageRunner={onManageEntry ? manageRunner : null}
            managePendingLegs={managePendingLegsSupported === true}
            attachPanelOpen={ticketOpen && !chartReplay}
            attachSent={attachSent}
            onAttachSent={setAttachSentFor}
            // C8: × holé pozice i z panelu — tatáž funkce jako čára (jeden zámek, id cíle).
            bareClose={bareOffer}
            {...(bareOffer ? { onBareClose: closeBare } : {})}
            // Vstup, Přidat SL/TP i × z panelu jdou TÍMTÉŽ zámkem jako čáry, zkratky, lišta C7 a Dashboard.
            commandLockRef={liveBusyRef}
            userId={userId}
            onNewDraft={side => {
              if (!quote) return;
              const next = newDraft(side, 'limit', side === 'buy' ? quote.ask - 10 : quote.bid + 10);
              if (next) { setDraft(next); setFromBox(false); sourceBoxAcknowledgementRef.current = null; }
            }}
            onClose={() => setTicketOpen(false)}
          />
          </div>
        </aside>
        </div>
      </div>
      {!alertsOff && <LivePcAlertDialogs alerts={priceAlerts} lastPrice={lastPrice} conditionMarket={candleClose} watching={alertWatch} isDark={isDark} />}
    </div>
  );
  return createPortal(screen, document.body);
};

export default LiveTradingScreen;
