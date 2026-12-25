import { useReplayGrip } from '../hooks/useReplayGrip';
import { boxDraft } from '../services/replayBox';
import { FoldAnchor, ReplayFold } from './ReplayFold';
import { GlassMenuItem, GlassMenuRadioGroup, GlassMenuRadioItem, GlassMenuSeparator } from './at-glass/glassUi';
import { DrawingFlyout, DrawingGlassGroup, ReplayPrism } from './ReplayGlassSurfaces';
import { createEntryOrdersPrimitive } from '../services/journalEntryOrdersPrimitive';
import { attachChartTouchGestures } from '../services/chartTouchPriceAxis';
import { readInteractivePriceScale, resetInteractivePriceScale, restoreInteractiveTimeRange, zoomInteractivePriceScale } from '../services/chartPriceScaleInteraction';
import { indicatorContextWindow, renderableCandleWindow } from '../services/chartCandleWindow';
import { captureChartViewport, restoreChartViewport, type AnchoredChartViewport } from '../services/chartViewportContinuity';
import { updateVerifiedFvg, updateVerifiedStructure, type VerifiedFvgState, type VerifiedStructureState } from '../services/verifiedChartIndicators';
import { calculateHtfFairValueGaps, htfFairValueGapsWithFormingBars, htfFvgApplies, htfLastCandleClosed, type HtfFairValueGap } from '../services/htfFairValueGaps';
import { createJournalArrowStacks, createJournalChartPrimitive, createReviewPoint, createReviewPriceFocus, journalTradePriceRange, type JournalChartPrimitive } from '../services/journalChartPrimitive';
import { createJournalPositionPrimitive } from '../services/journalPositionDrawing';
import { matchesReplayBar, replayAxisBuffer, type ReplayAxisBuffer, replayLegendLookup, retainEqualNumbers, uniqueStructureEvents } from '../services/chartReplayPaint';
import { sharePaintedShapes, type PaintedShape } from '../services/chartPaintedShapes';
import { createPrimitiveUpdateBinding, sameRenderedFvgSnapshot, sameRenderedStructure } from '../services/chartIndicatorPaint';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DEFAULT_STYLE, localStorageKV, type Drawing, type KVStore } from '@getcandlekit/charts';
import {
  ChartView,
  IndicatorController,
  MeasurementOverlay,
  createBuiltinRegistry,
  darkTheme,
  lightTheme,
  type ChartViewApi,
  type DrawingToolId,
  useChartApiOptional,
} from '@getcandlekit/charts/react';
import '@getcandlekit/charts/styles.css';
import {
  createSeriesMarkers,
  createTextWatermark,
  LineSeries,
  MismatchDirection,
  type ISeriesApi,
  type IChartApi,
  type IPrimitivePaneRenderer,
  type ISeriesPrimitive,
  type ISeriesPrimitiveAxisView,
  type Logical,
  type Time,
  type UTCTimestamp,
  ColorType,
} from 'lightweight-charts';
import {
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  ChevronLeft,
  Eraser,
  Eye,
  EyeOff,
  GripVertical,
  Lock,
  LocateFixed,
  Rewind,
  RotateCcw,
  Save,
  Scissors,
  Settings,
  StickyNote,
  Star,
  Trash2,
  Unlock,
  Zap,
  Bell,
} from 'lucide-react';
import { Trade } from '../types';
import { DAY_ANCHOR_ACCOUNT_ID } from '../lib/dayJournal';
import ChartIndicatorSettingsDialog, {
  DEFAULT_INDICATOR_SETTINGS,
  indicatorVisibleOnTimeframe,
  type AlphaTradeIndicatorSettings,
} from './ChartIndicatorSettingsDialog';
import { protectGeneratedDrawings } from '../services/chartDrawingProtection';
import { ALPHATRADE_CHART_STYLE as chartStyle } from '../services/chartVisualStyle';
import { formatNqMnqTickPrice } from '../services/chartPriceTick';
import {
  chartInstrumentLegend,
  resolveNasdaqFuturesRoot,
  type NasdaqFuturesRoot,
} from '../services/chartInstrumentLegend';
import { registerLiveLegend, notifyLiveLegend } from '../lib/liveLegend';
import { throttleIndicatorTicks } from '../lib/indicatorTickThrottle';
import { runExternalDrawingApply } from '../lib/drawingApplyGuard';
import { thinPriceAxisLabels } from '../services/chartPriceAxisLabels';
import { useKeepInViewport } from '../hooks/useKeepInViewport';
import { announceChartProfileChange, dismissChartProfileToast } from '../services/chartProfileToast';
import {
  applyLayerChangesInPlace,
  drawingLayerDay,
  drawingLayerKV,
  drawingLayerReady,
  subscribeDrawingLayer,
  windowDrawings,
} from '../services/chartDrawingLayer';
import { CROSSHAIR_PRICE_DATASET, exitTouchCrosshair, installCompatMouseGuard, installTouchCancelRepair, tapEndsTouchCrosshair } from '../services/chartTouchCrosshair';
import {
  emptyOverlayArtifacts,
  releaseOverlayArtifacts,
  restartOverlayArtifacts,
  type OverlayArtifacts,
} from '../services/chartOverlayArtifacts';
import { normalizeDrawingForLayer, type StoredDrawingLike } from '../services/chartAnnotationMigration';
import {
  calculateMarketStructure,
  findEntryEdgeFairValueGap,
  findEntryFairValueGap,
  findEntryStructureEvent,
  findFairValueGaps,
  nearestBuiltinTimeframe,
  fairValueGapsWithFormingBars,
  marketStructureWithFormingBars,
  type BuiltinMarketTimeframe,
  type FairValueGap,
  type FairValueGapAccumulator,
  type MarketCandle,
  type MarketStructureEvent,
  type MarketStructureAccumulator,
  type MarketTimeframe,
} from '../services/marketData';
import {
  calculateLiquidityLevels,
  updateSessionVwap,
  EMPTY_LIQUIDITY_DAY_CONTEXT,
  type SessionVwapState,
  type LiquidityLevelsResult,
} from '../services/liquidityLevels';
import {
  createDrawingMagnetResolver,
  getDrawingMagnetSettings,
  installDrawingMagnet,
  createPriceLevelMagnet,
  setDrawingMagnetSettings,
  subscribeDrawingMagnetSettings,
  type DrawingMagnetSources,
  type DrawingMagnetSettings,
} from '../services/chartDrawingMagnet';
import {
  installWorkspaceDrawingToolSync,
  setWorkspaceDrawingTool,
} from '../services/chartDrawingToolTransfer';
import { chartDrawingToolForShortcut } from '../services/chartDrawingShortcuts';
import {
  chartTemplateId,
  chartTemplates,
  chartTemplateSyncStatus,
  deleteChartTemplate,
  saveChartTemplate,
  subscribeChartTemplates,
  syncChartTemplates,
  type ChartTemplateRecord,
} from '../services/chartTemplateStore';
import {
  describeIndicatorSetTemplate,
  indicatorSetTemplateBadge,
  indicatorSetTemplateMeta,
  INDICATOR_SET_TEMPLATE_KEY,
  normalizeIndicatorSetTemplate,
  withIndicatorSetTemplateMeta,
  type IndicatorSetTemplateMeta,
} from '../services/chartIndicatorSetTemplates';
import type { WorkspaceIndicatorState } from '../services/chartWorkspaceHistory';
import ChartEmojiPicker from './ChartEmojiPicker';
import { CHART_EMOJI_FONT, getChartEmoji, setChartEmoji, subscribeChartEmoji } from '../services/chartEmoji';
import {
  CHART_CURSOR_MODES,
  chartCursorCss,
  chartCursorShowsCrosshairLines,
  getChartCursorMode,
  setChartCursorMode,
  subscribeChartCursorMode,
  type ChartCursorMode,
} from '../services/chartCursorMode';
import { installKeepDrawingBehavior } from '../services/chartDrawingContinuation';
import {
  CHART_DRAWING_TOOL_GROUPS,
  chartDrawingToolGroupFor,
  defaultChartDrawingToolSelections,
  normalizeChartDrawingFavorites,
  rememberChartDrawingTool,
  toggleChartDrawingFavorite,
  type ChartDrawingToolGroupId,
} from '../services/chartDrawingToolGroups';
import {
  applyFibRuntimeTimeframe,
  installFibDrawingDefaults,
  timeframeMinutes,
  type FibDrawing,
} from '../services/chartFibDrawing';
import FibDrawingSettingsDialog, {
  FibDrawingFloatingToolbar,
} from './FibDrawingSettingsDialog';
import GenericDrawingFloatingToolbar from './GenericDrawingFloatingToolbar';
import GenericDrawingSettingsDialog from './GenericDrawingSettingsDialog';
import { getDrawingStyleDefault, installDrawingStyleDefaults } from '../services/chartDrawingStyleDefaults';
import {
  activeChartAppearanceScope,
  chartAppearanceUserId,
  inheritGlobalAppearance,
  onChartAppearanceScopeBroadcast,
  onChartAppearanceScopeReset,
  readChartAppearance,
  writeChartAppearance,
  writeGlobalChartAppearance,
} from '../services/chartAppearanceScope';
import { bindChartAppearanceAuth } from '../services/chartAppearanceAuth';
import { supabase } from '../services/supabase';
import { mergeIndicatorSettings } from '../services/chartIndicatorSettings';
import { useOrderFlowLayer } from './day/useOrderFlowLayer';
import { orderFlowLink } from '../lib/orderFlowLink';
import type { OrderFlowMode } from './day/useOrderFlowLayer';
import { nearestCandleIndex } from '../services/candleSearch';
import { journalIndicatorProfile, readTradeChartIndicators, rememberLatestIndicatorSettings, writeTradeChartIndicators } from '../services/detailIndicators';
import {
  DEFAULT_CHART_PANEL_ID,
  panelSettingsEnvelope,
  panelSettingsTargetMatches,
  readPanelSettings,
  writeAllPanelSettings,
  writePanelSettings,
  type PanelSettingsTarget,
} from '../services/chartPanelSettings';
import {
  calculatePositionMetrics,
  applyPositionRuntimeInterval,
  installPositionDrawingDefaults,
  isPositionDrawing,
  positionDefaultsForRoot,
  normalizePositionSettings,
} from '../services/chartPositionDrawing';
import { calculatePositionProgress } from '../services/chartPositionProgress';
import { chartAxisTickLabel, chartCrosshairTimeLabel } from '../services/chartTimeAxisFormat';
import ChartSettingsDialog from './ChartSettingsDialog';
import {
  CHART_SETTINGS_EVENT,
  broadcastChartSettings,
  candleColorOverrides,
  chartCanvasOptions,
  chartPriceScaleMode,
  chartSeriesOptions,
  isChartSettingsJournalProfile,
  loadChartSettings,
  lockedPriceRange,
  chartPriceFormatter,
  saveChartSettings,
  type ChartButtonVisibility,
  type ChartPriceScaleModeName,
  type ChartSettings,
  type ChartStatusLineSettings,
} from '../services/chartSettings';
import {
  crosshairCssLineStyle,
  EXACT_CROSSHAIR_SYNC_EVENT,
  exactCrosshairLabelLeft,
  exactCrosshairPoint,
  exactCrosshairPriceLabelTop,
  exactCrosshairX,
  mouseOverChart,
  snapCrosshairXToBar,
  type ExactCrosshairSyncDetail,
} from '../services/chartCrosshairPrecision';
import { createBarCountdownPrimitive } from '../services/barCountdownPrimitive';
import {
  canvasLineDash,
  previousDayClosePrice,
  updateSessionBreakAccumulator,
  type SessionBreakAccumulator,
  shortenedPriceLines,
  syncManagedPriceLine,
  visibleHighLow,
  type ManagedPriceLine,
} from '../services/chartSettingsApply';
import { managedPositionDrawing, PENDING_POSITION_BOX_BARS, type BacktestManagedPositionBox } from '../services/backtestManagedPosition';
import { chartClickOrderOptions, type ChartClickOrderOption } from '../services/backtestQuickOrder';
import type { BacktestOrderSide, BacktestOrderType } from '../services/backtestTypes';
import {
  countChartIndicators,
  countManualChartDrawings,
  isResetChartViewShortcut,
  removeManualChartDrawings,
  resetChartView,
} from '../services/chartContextMenu';
import { sameCandleSeries } from '../lib/candleSeries';
import { structureDrawing, syncStructureDrawings } from '../lib/structureDrawings';
import { armOlderHistory, isTradeSelection, createOlderHistoryGate, markOlderHistoryRequested, olderHistoryDue, settleOlderHistory } from '../lib/olderHistoryGate';
import {
  futureAxisTimes,
  nearestReplayCandleTime,
  retainReplayChartDataSeed,
  replayLogicalRangeAfterPrepend,
  replayViewportAfterBarsUpdate,
  pendingReplayViewport,
  replayViewportAfterStepBack,
} from '../services/chartReplay';

// One formatter per module, shared across panels and pointer events.
const formatLegendPrice = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format;
const formatLegendVolume = new Intl.NumberFormat('cs-CZ').format;
const volumeLabel = (volume: number | undefined) =>
  volume != null && Number.isFinite(volume) ? 'V ' + formatLegendVolume(Math.round(volume)) : 'V —';

interface CandleKitTradeChartProps {
  trade: Trade;
  candles: MarketCandle[];
  rawCandles: MarketCandle[];
  timeframe: MarketTimeframe;
  entryMs: number;
  exitMs: number;
  showFvg: boolean;
  showLevels: boolean;
  showStructure: boolean;
  isDark: boolean;
  drawingScope?: string;
  /**
   * Panel, na který se váže nastavení grafu a indikátorů. Bez něj spadne graf
   * pod společný výchozí panel — to sedí grafům mimo workspace.
   */
  settingsPanelId?: string;
  compactToolbar?: boolean;
  showIndicatorPicker?: boolean;
  indicatorController?: IndicatorController | null;
  focusRequest?: number;
  initialViewport?: AnchoredChartViewport;
  onInitialViewportRestored?: () => void;
  hideFocusButton?: boolean;
  /** Bez řádku OHLC v legendě (malý graf deníku na telefonu). */
  hideOhlcLegend?: boolean;
  /** Otevření nastavení zvenku (menu ⋯ grafu dne na telefonu): každé nové číslo = otevřít. */
  chartSettingsRequest?: number;
  indicatorSettingsRequest?: { id: 'fvg' | 'levels' | 'structure' | OrderFlowIndicatorId; n: number } | null;
  compactMode?: boolean;
  hideDrawingToolbar?: boolean;
  keyboardShortcutsActive?: boolean;
  onChartApiReady?: (api: ChartViewApi | null) => void;
  /** Detail obchodu: „Přidat poznámku“ v menu grafu (souřadnice pravého kliku). */
  onAddChartNote?: (clientX: number, clientY: number) => void;
  /**
   * Review týdne: graf zůstává stát (stabilní klíč, celá série), při změně
   * obchodu se záběr plynule přesune; ostatní obchody týdne tlumeně.
   */
  reviewMode?: boolean;
  contextTrades?: readonly Trade[];
  /** Klíč úložiště kreseb místo id obchodu (review: kresby patří týdnu). */
  drawingKeyId?: string;
  /** Tolerance výběru kresby v px (prst potřebuje víc než myš). */
  drawingHitTolerance?: number;
  activeLibraryIndicators?: string[];
  onToggleFvg?: () => void;
  onToggleLevels?: () => void;
  onToggleStructure?: () => void;
  instrumentRoot?: NasdaqFuturesRoot;
  replayActive?: boolean;
  replayCursorTime?: number | null;
  /**
   * Přehrávání obchodu v detailu: historie SL/TP a plnění se kreslí i během
   * replaye (rodič ji předá oříznutou k okamžiku kurzoru). Backtest ji nemá.
   */
  journalHistoryInReplay?: boolean;
  /**
   * Detail obchodu: obchod vždy uprostřed a celý vidět (včetně SL/TP),
   * přehrávání drží kurzor uprostřed a svíčky plynule odjíždějí doleva.
   */
  centeredTradeView?: boolean;
  /** Detail: záběr je usazený na obchodu a graf se ukázal (vykreslovací stránka snímků). */
  onViewportSettled?: (settled: boolean) => void;
  /**
   * Záběr detailu na obchod: nejméně tolik svíček kontextu před (`before`)
   * a za (`after`) obchodem, `endMs` nahradí výstup (snímek při vstupu).
   * Bez něj 15 na obě strany. Snímky víc — užší svíčky.
   */
  tradeViewFrame?: { before: number; after: number; endMs?: number };
  /** Bez popisku výsledku obchodu (snímek při vstupu). */
  hideTradeResult?: boolean;
  /**
   * Detail obchodu: hotové nastavení indikátorů zvenku — změny z jiných
   * grafů se ignorují. Bez `onIndicatorSettingsSaved` jen pro čtení.
   */
  indicatorSettingsOverride?: AlphaTradeIndicatorSettings;
  /**
   * S `indicatorSettingsOverride`: styl jde upravit v legendě. Uloží se jen
   * globálně (jako fullscreen obchodu), nikdy do otevřené backtest session.
   */
  onIndicatorSettingsSaved?: () => void;
  /** „Na všechny grafy“ v nastavení indikátoru: zapnout ho i v ostatních panelech workspace. */
  onIndicatorAppliedToAllPanels?: (indicator: 'fvg' | 'levels' | 'structure') => void;
  /**
   * Úzký graf na telefonu (deník dne): legenda jen se symbolem a timeframem
   * a štítky úrovní na cenové ose bez překryvů, jako TradingView mobile.
   */
  phoneLayout?: boolean;
  /** Pozadí plátna místo barvy z Nastavení grafu (průsvitné u LIVE Aurora na telefonu). */
  canvasBackground?: string;
  /** Výška lišty plovoucí nad grafem v px: automatické měřítko pod ní nechá místo. */
  overlayTop?: number;
  replaySelecting?: boolean;
  replaySelectionCandles?: MarketCandle[];
  replaySelectionTime?: number | null;
  /** Před tímto časem (unix s) session návrat nedovolí — náhled nůžek to ukáže. */
  replaySelectionMinimumTime?: number | null;
  onReplaySelectionTimeChange?: (time: number | null) => void;
  onReplayStart?: (time: number) => void;
  managedPositionBoxes?: BacktestManagedPositionBox[];
  /** Viditelnost automatických position boxů řídí nadřazený workspace. */
  showManagedPositionBoxes?: boolean;
  /** Počet kontraktů z obchodního panelu pro objednávku z pravého kliku. */
  chartOrderQuantity?: number;
  /** Rychlá objednávka z vybraného position boxu — totéž co tlačítko s bleskem. */
  onSkipBox?: (box: import('../services/replayBox').BoxDraft) => void;
  onPositionQuickOrder?: () => void;
  positionQuickOrderDisabledReason?: string | null;
  /** Text položky v pravém menu (LIVE: box jen vyplní panel objednávky). */
  positionQuickOrderLabel?: string;
  /**
   * LIVE → Graf: okno svíček sahá vždy do konce dat a nová svíčka vpravo graf
   * nepřestaví. Jinak každá minuta dat vytvořila nový graf, ten se zaměřil
   * na kotvu (poslední svíčka na samém okraji) a uživateli zahodil záběr.
   */
  liveSeries?: boolean;
  /**
   * Graf napojený na obchodní spojení místní služby Rithmicu (LIVE na PC i telefonu): jen tam jsou data pro
   * indikátory order flow (Bubliny, Volume profil). Jen zobrazení.
   */
  orderFlow?: boolean;
  /**
   * Graf bez služby (deník, backtest, přehrávání): Bubliny a Volume profil z archivu order flow v Supabase.
   * U přehrávání jen to, co je před kurzorem. Jen zobrazení.
   */
  orderFlowHistory?: boolean;
  /** Přípona položek objednávky v pravém menu (LIVE: „· návrh“ — jen vyplní panel). */
  chartOrderLabelSuffix?: string;
  /** LIVE: pravý klik → rychlý alert na ceně pod kurzorem. Jen upozornění, nic neobchoduje. */
  onQuickPriceAlert?: (price: number) => void;
  onChartOrder?: (
    input: { side: BacktestOrderSide; type: BacktestOrderType; quantity: number; price?: number; viaPointer?: boolean },
    candle: MarketCandle | null,
  ) => void;
  onNeedOlderHistory?: (oldestTime: number) => void | Promise<void>;
  olderHistoryLoading?: boolean;
}

type AlphaTradeIndicatorId = 'fvg' | 'levels' | 'structure';
/** Indikátory order flow (data z místní služby Rithmicu, jen v LIVE grafu). */
export type OrderFlowIndicatorId = 'bubbles' | 'volumeProfile';
const ORDER_FLOW_INDICATOR_TITLES: Record<OrderFlowIndicatorId, string> = { bubbles: 'Bubliny – velké obchody', volumeProfile: 'Volume profil' };

interface ChartIndicatorLegendItem {
  id: string;
  title: string;
  customId?: AlphaTradeIndicatorId;
  orderFlowId?: OrderFlowIndicatorId;
  libraryName?: string;
}

interface CandleKitBar {
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | undefined;
}

/**
 * Kolik barů dopředu protáhnout časovou osu. Dost na to, aby při běžném
 * přiblížení bylo vidět, kam čas poteče, a málo na to, aby oddálený graf
 * netlačil svíčky do levého okraje.
 */
const FUTURE_AXIS_BARS = 120;

/** Od kolika nových barů se při posunu replaye vymění data naráz místo přidávání po jednom. */
const REPLAY_BULK_APPEND_BARS = 12;
const candleKitBar = (candle: MarketCandle): CandleKitBar => ({
  ts: candle.time * 1000,
  open: candle.open,
  high: candle.high,
  low: candle.low,
  close: candle.close,
  volume: candle.volume,
});

const candleIndexAtOrAfter = (candles: MarketCandle[], time: number): number => {
  let low = 0;
  let high = candles.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (candles[middle].time < time) low = middle + 1;
    else high = middle;
  }
  return low;
};

const ChartIndicatorLegend: React.FC<{
  isDark: boolean;
  timeframe: MarketTimeframe;
  showFvg: boolean;
  showLevels: boolean;
  showStructure: boolean;
  hiddenCustom: Set<AlphaTradeIndicatorId>;
  setCustomHidden: (id: AlphaTradeIndicatorId, hidden: boolean) => void;
  onToggleFvg?: () => void;
  onToggleLevels?: () => void;
  onToggleStructure?: () => void;
  controller: IndicatorController | null;
  activeLibraryIndicators: string[];
  onEditCustom: (id: AlphaTradeIndicatorId) => void;
  offsetForToolbar: boolean;
  /** Detail obchodu: jen skrýt/zobrazit, nastavení a odebrání patří jinam. */
  readOnly?: boolean;
  statusLine: ChartStatusLineSettings;
  paneButtons: ChartButtonVisibility;
  getChartApi: () => ChartViewApi | null;
  /** Telefon: seznam rozbalený, klepnutí na řádek ho označí a ukáže akce (jako TradingView). */
  touch?: boolean;
  defaultOpen?: boolean;
  /** Zapnuté indikátory order flow: nastavení, odebrání a poznámka (historie, přibližné bubliny, bez dat). */
  orderFlow?: { bubbles: boolean; volumeProfile: boolean; note?: string | null; onEdit: (id: OrderFlowIndicatorId) => void; onRemove: (id: OrderFlowIndicatorId) => void };
}> = ({
  orderFlow,
  isDark,
  timeframe,
  showFvg,
  showLevels,
  showStructure,
  hiddenCustom,
  setCustomHidden,
  onToggleFvg,
  onToggleLevels,
  onToggleStructure,
  controller,
  activeLibraryIndicators,
  onEditCustom,
  offsetForToolbar,
  readOnly = false,
  statusLine,
  paneButtons,
  getChartApi,
  touch = false,
  defaultOpen = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(defaultOpen);
  const [touchSelected, setTouchSelected] = useState<string | null>(null);
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  const [hiddenLibrary, setHiddenLibrary] = useState<Map<string, Record<string, unknown>>>(new Map());

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        if (touch) { setTouchSelected(null); setSettingsFor(null); return; }
        setOpen(false);
        setSettingsFor(null);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    return () => window.removeEventListener('pointerdown', handlePointerDown);
  }, [open, touch]);

  const customItems: ChartIndicatorLegendItem[] = [
    ...(showStructure ? [{ id: 'custom:structure', title: 'AlphaTrade BOS/CHoCH (CZ)', customId: 'structure' as const }] : []),
    ...(showFvg ? [{ id: 'custom:fvg', title: 'AlphaTrade FVG INSTANT (CZ)', customId: 'fvg' as const }] : []),
    ...(showLevels ? [{ id: 'custom:levels', title: 'Liquidity Levels CZ – Advanced', customId: 'levels' as const }] : []),
    ...(orderFlow?.bubbles ? [{ id: 'orderflow:bubbles', title: `${ORDER_FLOW_INDICATOR_TITLES.bubbles}${orderFlow.note ? ` · ${orderFlow.note}` : ''}`, orderFlowId: 'bubbles' as const }] : []),
    ...(orderFlow?.volumeProfile ? [{ id: 'orderflow:volumeProfile', title: `${ORDER_FLOW_INDICATOR_TITLES.volumeProfile}${orderFlow.note && !orderFlow.note.includes('bubliny') ? ` · ${orderFlow.note}` : orderFlow.note ? ' · historie' : ''}`, orderFlowId: 'volumeProfile' as const }] : []),
  ];
  const libraryNames = Array.from(new Set([...activeLibraryIndicators, ...hiddenLibrary.keys()]));
  const libraryTitles = new Map(
    Object.values(controller?.available() ?? {}).flat().map(indicator => [indicator.name, indicator.title]),
  );
  const items: ChartIndicatorLegendItem[] = [
    ...customItems,
    ...libraryNames.map(name => ({ id: `library:${name}`, title: libraryTitles.get(name) ?? name, libraryName: name })),
  ];

  /** `Vstupy` ve stavovém řádku: parametry, se kterými indikátor běží. */
  const inputsLabel = (item: ChartIndicatorLegendItem): string => {
    if (!item.libraryName) return '';
    const params = controller?.getActive(item.libraryName)?.params;
    const values = Object.values(params ?? {}).filter(value => typeof value === 'number' || typeof value === 'string');
    return values.length ? `(${values.join(', ')})` : '';
  };
  /**
   * `Hodnoty`: poslední bod série, kterou indikátor kreslí. CandleKit hodnoty
   * sám nevystavuje, čtou se proto z panelu grafu podle názvu série.
   */
  const valuesLabel = (item: ChartIndicatorLegendItem): string => {
    if (!item.libraryName) return '';
    const pane = getChartApi()?.controller.getChart().panes()[0];
    if (!pane) return '';
    const values = pane.getSeries()
      .filter(series => series.options().title?.startsWith(item.libraryName!))
      .map(series => series.data().at(-1) as { value?: number } | undefined)
      .map(point => point?.value)
      .filter((value): value is number => typeof value === 'number');
    return values.map(value => value.toFixed(2)).join('  ');
  };

  const isHidden = (item: ChartIndicatorLegendItem) => item.customId
    ? hiddenCustom.has(item.customId)
    : Boolean(item.libraryName && hiddenLibrary.has(item.libraryName));
  const toggleVisibility = (item: ChartIndicatorLegendItem) => {
    if (item.customId) {
      setCustomHidden(item.customId, !hiddenCustom.has(item.customId));
      return;
    }
    if (!controller || !item.libraryName) return;
    const saved = hiddenLibrary.get(item.libraryName);
    if (saved) {
      controller.add(item.libraryName, saved);
      setHiddenLibrary(current => {
        const next = new Map(current);
        next.delete(item.libraryName!);
        return next;
      });
      return;
    }
    const active = controller.getActive(item.libraryName);
    if (!active) return;
    setHiddenLibrary(current => new Map(current).set(item.libraryName!, active.params));
    controller.remove(item.libraryName);
  };
  const remove = (item: ChartIndicatorLegendItem) => {
    if (item.orderFlowId) { orderFlow?.onRemove(item.orderFlowId); return; }
    if (item.customId) {
      const toggle = ({ fvg: onToggleFvg, levels: onToggleLevels, structure: onToggleStructure }[item.customId]);
      toggle?.();
      setCustomHidden(item.customId, false);
      // Křížek = pryč ze všech grafů (oko jen dočasně schová v tomhle grafu).
      if (toggle && activeChartAppearanceScope() === null) {
        const id = item.customId;
        // Zpět přímo do profilu (ne přes `toggle` — ten má v closure starý stav).
        announceChartProfileChange(`${item.title} odebrán ze všech grafů`, () => {
          if (activeChartAppearanceScope() === null) writeTradeChartIndicators({ ...readTradeChartIndicators(), [id]: true });
        });
      }
    } else if (controller && item.libraryName) {
      controller.remove(item.libraryName);
      setHiddenLibrary(current => {
        const next = new Map(current);
        next.delete(item.libraryName!);
        return next;
      });
    }
    setSettingsFor(null);
  };

  return (
    <div ref={containerRef} data-snapshot-hide data-replay-indicators-host="" style={offsetForToolbar ? undefined : { left: 'var(--chart-left-inset, 8px)', transition: 'left 260ms cubic-bezier(.22,.61,.36,1)' }} className={`absolute top-11 z-30 text-[9px] ${offsetForToolbar ? 'left-14' : ''}`}>
      <button
        type="button"
        onClick={() => { setOpen(value => !value); setSettingsFor(null); }}
        className={`flex h-5 items-center gap-0.5 rounded border px-1 transition-colors ${isDark ? 'border-white/10 bg-[#111821]/90 text-slate-300 hover:bg-[#18212d]' : 'border-slate-200 bg-white/90 text-slate-700 hover:bg-slate-50'}`}
        data-replay-indicators=""
        aria-label="Zobrazit aktivní indikátory"
        aria-expanded={open}
      >
        <ChevronDown size={10} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
        <span className="font-semibold tabular-nums">{items.length}</span>
      </button>
      {open && (
        <div className={touch ? 'mt-0.5 min-w-[200px] max-w-[300px] space-y-0' : 'mt-1 min-w-[280px] max-w-[380px] space-y-0.5'}>
          {items.length === 0 && (
            <div className={`rounded px-2 py-1.5 ${isDark ? 'bg-[#111821]/90 text-slate-500' : 'bg-white/90 text-slate-500'}`}>Žádné aktivní indikátory</div>
          )}
          {items.map(item => {
            const hidden = isHidden(item);
            return (
              <div key={item.id} className="group relative">
                <div
                  onClick={touch ? () => setTouchSelected(current => (current === item.id ? null : item.id)) : undefined}
                  className={`flex ${touch ? 'h-[22px] cursor-pointer text-[10.5px]' : 'h-7'} items-center rounded px-1.5 pr-0.5 ${touch && touchSelected === item.id ? 'ring-1 ring-[#2962ff]' : ''} ${hidden ? 'opacity-55' : ''} ${statusLine.indicatorBackground ? `shadow-sm ${isDark ? 'bg-[#111821]/92' : 'bg-white/95'}` : ''} ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {statusLine.indicatorTitles && item.title}
                    {statusLine.indicatorInputs && <span className="ml-1 font-normal opacity-70">{inputsLabel(item)}</span>}
                    {statusLine.indicatorValues && <span className="ml-1.5 font-semibold tabular-nums">{valuesLabel(item)}</span>}
                  </span>
                  <div onClick={event => event.stopPropagation()} className={`ml-2 flex items-center gap-0.5 transition-opacity ${touch ? (touchSelected === item.id ? 'opacity-100 [&_button]:px-1.5 [&_button]:py-0.5 [&_svg]:h-[14px] [&_svg]:w-[14px]' : 'pointer-events-none hidden') : paneButtons === 'always'
                    ? 'opacity-100'
                    : paneButtons === 'never'
                      ? 'pointer-events-none hidden'
                      : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100'} ${isDark ? 'bg-[#111821]' : 'bg-white'}`}>
                    {!item.orderFlowId && <button type="button" onClick={() => toggleVisibility(item)} className="rounded p-1 hover:bg-slate-500/15" title={hidden ? 'Zobrazit indikátor' : 'Skrýt indikátor'} aria-label={hidden ? `Zobrazit ${item.title}` : `Skrýt ${item.title}`}>
                      {hidden ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>}
                    {!readOnly && <button type="button" onClick={() => {
                      if (item.orderFlowId) {
                        setOpen(false);
                        orderFlow?.onEdit(item.orderFlowId);
                      } else if (item.customId) {
                        setOpen(false);
                        onEditCustom(item.customId);
                      } else {
                        setSettingsFor(current => current === item.id ? null : item.id);
                      }
                    }} className="rounded p-1 hover:bg-slate-500/15" title="Nastavení indikátoru" aria-label={`Nastavit ${item.title}`}>
                      <Settings size={14} />
                    </button>}
                    {!readOnly && <button type="button" onClick={() => remove(item)} className="rounded p-1 hover:bg-red-500/10 hover:text-red-500" title="Odebrat indikátor" aria-label={`Odebrat ${item.title}`}>
                      <Trash2 size={14} />
                    </button>}
                  </div>
                </div>
                {settingsFor === item.id && (
                  <div className={`absolute left-full top-0 z-40 ml-1 w-56 rounded-lg border p-2.5 shadow-xl ${isDark ? 'border-white/10 bg-[#111821] text-slate-200' : 'border-slate-200 bg-white text-slate-800'}`}>
                    <div className="truncate text-[10px] font-bold">{item.title}</div>
                    <button type="button" onClick={() => toggleVisibility(item)} className={`mt-2 flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left ${isDark ? 'hover:bg-white/5' : 'hover:bg-slate-50'}`}>
                      <span>Viditelnost</span><span className="font-semibold">{hidden ? 'Skrytý' : 'Viditelný'}</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export interface WorkspaceIndicatorControls {
  showFvg: boolean;
  showLevels: boolean;
  showStructure: boolean;
  onToggleFvg: () => void;
  onToggleLevels: () => void;
  onToggleStructure: () => void;
  /** Nabídnout i indikátory order flow (Bubliny, Volume profil). */
  orderFlow?: boolean;
  /** Graf bez služby: order flow jen z archivu (řádek to řekne místo „služba neposílá“). */
  orderFlowHistoryOnly?: boolean;
}

/** Uložení a načtení celé sady indikátorů aktivního grafu (šablony). */
export interface WorkspaceIndicatorTemplateControls {
  getState: () => WorkspaceIndicatorState;
  applyState: (state: WorkspaceIndicatorState) => void;
}

export const WorkspaceIndicatorMenu: React.FC<{
  controller: IndicatorController;
  custom: WorkspaceIndicatorControls;
  timeframe: MarketTimeframe;
  isDark: boolean;
  inline?: boolean;
  templates?: WorkspaceIndicatorTemplateControls;
}> = ({ controller, custom, timeframe, isDark, inline = false, templates }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const templateNameRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  useKeepInViewport(popupRef, open);
  const [tab, setTab] = useState<'custom' | 'library' | 'templates'>('custom');
  const [, refresh] = useState(0);
  const [templateRecords, setTemplateRecords] = useState<ChartTemplateRecord[]>(() => typeof window === 'undefined' ? [] : chartTemplates());
  const [templateSync, setTemplateSync] = useState(chartTemplateSyncStatus);
  const [namingTemplate, setNamingTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [iconPickerFor, setIconPickerFor] = useState<string | null>(null);

  useEffect(() => subscribeChartTemplates(records => {
    setTemplateRecords(records);
    setTemplateSync(chartTemplateSyncStatus());
  }), []);
  useEffect(() => {
    if (namingTemplate) window.setTimeout(() => templateNameRef.current?.focus(), 0);
  }, [namingTemplate]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', handlePointerDown);
    return () => window.removeEventListener('pointerdown', handlePointerDown);
  }, [open]);

  const available = useMemo(
    () => Object.values(controller.available()).flat(),
    [controller],
  );
  const activeNames = controller.activeNames();
  const libraryTitle = (name: string) => available.find(indicator => indicator.name === name)?.title ?? name;
  const indicatorSetTemplates = templateRecords
    .filter(record => record.indicator === INDICATOR_SET_TEMPLATE_KEY)
    .flatMap(record => {
      const state = normalizeIndicatorSetTemplate(record.value);
      return state ? [{ record, state, meta: indicatorSetTemplateMeta(record.value) }] : [];
    })
    // Oblíbené nahoře, jinak podle názvu.
    .sort((a, b) => Number(b.meta.favorite) - Number(a.meta.favorite) || a.record.name.localeCompare(b.record.name, 'cs'));
  const updateTemplateMeta = (record: ChartTemplateRecord, state: WorkspaceIndicatorState, meta: IndicatorSetTemplateMeta) => {
    void saveChartTemplate({
      ...record,
      value: withIndicatorSetTemplateMeta(state, meta),
      updatedAt: new Date().toISOString(),
    });
  };
  const saveIndicatorTemplate = () => {
    const name = templateName.trim();
    if (!name || !templates) return;
    const existing = indicatorSetTemplates.find(item => item.record.name.trim().toLocaleLowerCase('cs') === name.toLocaleLowerCase('cs'));
    void saveChartTemplate({
      // Stejný název přepíše starou šablonu (jako v TradingView).
      id: existing?.record.id ?? chartTemplateId(),
      indicator: INDICATOR_SET_TEMPLATE_KEY,
      name,
      // Přepsání stejného názvu si nechá hvězdičku i ikonu.
      value: withIndicatorSetTemplateMeta(structuredClone(templates.getState()), existing?.meta ?? { favorite: false, icon: null }),
      updatedAt: new Date().toISOString(),
    });
    setTemplateName('');
    setNamingTemplate(false);
  };
  const rowClass = `w-full flex items-center justify-between gap-3 px-3 py-2 text-left text-[10px] font-bold transition-colors ${isDark ? 'hover:bg-white/5 text-slate-300' : 'hover:bg-slate-50 text-slate-700'}`;
  const checkClass = (active: boolean) => `w-4 h-4 shrink-0 rounded border flex items-center justify-center ${active ? 'bg-blue-500 border-blue-500 text-white' : isDark ? 'border-white/15' : 'border-slate-300'}`;

  // Order flow: zapnutí je součást stylu indikátorů (profil), ne panelu — stav se čte z něj a po změně znovu.
  const [orderFlowState, setOrderFlowState] = useState(() => (typeof window === 'undefined' ? { bubbles: false, volumeProfile: false } : readOrderFlowIndicators()));
  useEffect(() => {
    if (!custom.orderFlow) return undefined;
    const sync = () => setOrderFlowState(readOrderFlowIndicators());
    sync();
    window.addEventListener(SHARED_INDICATOR_SETTINGS_EVENT, sync);
    return () => window.removeEventListener(SHARED_INDICATOR_SETTINGS_EVENT, sync);
  }, [custom.orderFlow]);
  // Posílá místní služba order flow? (Starší služba nebo služba bez přepínače ne — řádek to řekne.)
  const [orderFlowAvailable, setOrderFlowAvailable] = useState(() => orderFlowLink.capability !== null);
  useEffect(() => {
    if (!custom.orderFlow) return undefined;
    const sync = () => setOrderFlowAvailable(orderFlowLink.capability !== null);
    sync();
    return orderFlowLink.subscribe(sync);
  }, [custom.orderFlow]);
  const orderFlowDetail = (text: string) => (custom.orderFlowHistoryOnly ? `${text} · z archivu` : orderFlowAvailable ? text : 'služba neposílá (ORDER_FLOW=ano) · starší dny z archivu');
  const customRows = [
    { label: 'Fair Value Gaps', detail: 'FVG', active: custom.showFvg, onClick: custom.onToggleFvg },
    { label: 'AlphaTrade levely', detail: 'PDH, PDL, PWH, PWL…', active: custom.showLevels, onClick: custom.onToggleLevels },
    { label: 'Market Structure', detail: 'CHoCH / BOS', active: custom.showStructure, onClick: custom.onToggleStructure },
    ...(custom.orderFlow ? [
      { label: 'Bubliny', detail: orderFlowDetail('velké obchody · order flow'), active: orderFlowState.bubbles, onClick: () => toggleOrderFlowIndicator('bubbles') },
      { label: 'Volume profil', detail: orderFlowDetail('seance / den · order flow'), active: orderFlowState.volumeProfile, onClick: () => toggleOrderFlowIndicator('volumeProfile') },
    ] : []),
  ];

  return (
    <div ref={containerRef} className={inline ? 'relative z-[80] shrink-0' : 'absolute top-[7px] right-[72px] z-[60]'}>
      <button
        type="button"
        onClick={() => setOpen(value => !value)}
        className={`${inline ? 'h-8 border-transparent shadow-none bg-transparent' : 'h-7 shadow-sm'} inline-flex items-center gap-1.5 px-2.5 rounded-md border text-[9px] font-black ${isDark ? inline ? 'text-slate-300 hover:bg-white/5 hover:text-white' : 'bg-[#111821] border-white/10 text-slate-200' : inline ? 'text-slate-600 hover:bg-slate-100 hover:text-slate-950' : 'bg-white border-slate-200 text-slate-700'}`}
        aria-expanded={open}
      >
        <FoldAnchor place="indicators" />
        ƒ Indikátory <ChevronDown size={11} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      <ReplayFold place="indicators" open={open} dismiss={() => setOpen(false)}>
        <div ref={popupRef} data-toolbar-popup className={`absolute ${inline ? 'left-0 top-8' : 'right-0 top-9'} w-[290px] max-h-[420px] overflow-hidden rounded-xl border shadow-2xl ${isDark ? 'bg-[#111821] border-white/10' : 'bg-white border-slate-200'}`}>
          <div className={`grid ${templates ? 'grid-cols-3' : 'grid-cols-2'} p-1 border-b ${isDark ? 'border-white/10' : 'border-slate-100'}`}>
            <button type="button" onClick={() => setTab('custom')} className={`h-8 rounded-lg text-[9px] font-black uppercase tracking-wider ${tab === 'custom' ? 'bg-blue-500 text-white' : 'text-slate-500'}`}>Vlastní</button>
            <button type="button" onClick={() => setTab('library')} className={`h-8 rounded-lg text-[9px] font-black uppercase tracking-wider ${tab === 'library' ? 'bg-blue-500 text-white' : 'text-slate-500'}`}>Knihovna</button>
            {templates && <button type="button" onClick={() => { setTab('templates'); void syncChartTemplates(); }} className={`h-8 rounded-lg text-[9px] font-black uppercase tracking-wider ${tab === 'templates' ? 'bg-blue-500 text-white' : 'text-slate-500'}`}>Šablony</button>}
          </div>
          <div className="max-h-[370px] overflow-y-auto py-1">
            {tab === 'templates' && templates ? <>
              {namingTemplate ? <form onSubmit={event => { event.preventDefault(); saveIndicatorTemplate(); }} className="space-y-2 px-3 py-2">
                <label className={`block text-[9px] font-black uppercase tracking-wider ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>Název šablony</label>
                <input
                  ref={templateNameRef}
                  value={templateName}
                  onChange={event => setTemplateName(event.target.value)}
                  onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setNamingTemplate(false); setTemplateName(''); } }}
                  maxLength={60}
                  placeholder="Např. Nasdaq ráno"
                  className={`h-8 w-full rounded-md border px-2 text-[11px] font-semibold outline-none focus:border-blue-500 ${isDark ? 'bg-white/5 border-white/10 text-white' : 'bg-white border-slate-300 text-slate-900'}`}
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => { setNamingTemplate(false); setTemplateName(''); }} className={`h-7 rounded px-2 text-[10px] font-bold ${isDark ? 'text-slate-400 hover:bg-white/5' : 'text-slate-600 hover:bg-slate-100'}`}>Zrušit</button>
                  <button type="submit" disabled={!templateName.trim()} className="flex h-7 items-center gap-1 rounded bg-blue-500 px-2.5 text-[10px] font-black text-white disabled:opacity-40"><Save size={12} /> Uložit</button>
                </div>
              </form> : <button
                type="button"
                disabled={templateSync === 'signed-out'}
                onClick={() => setNamingTemplate(true)}
                className={`${rowClass} disabled:opacity-40`}
              >
                <span className="flex items-center gap-2"><Save size={13} /> Uložit šablonu indikátorů…</span>
              </button>}
              {indicatorSetTemplates.length > 0 && <div className={`my-1 border-t ${isDark ? 'border-white/10' : 'border-slate-100'}`} />}
              {indicatorSetTemplates.map(({ record, state, meta }) => (
                <React.Fragment key={record.id}>
                <div className={`group flex items-center ${isDark ? 'hover:bg-white/5' : 'hover:bg-slate-50'}`}>
                  <button
                    type="button"
                    onClick={() => setIconPickerFor(current => current === record.id ? null : record.id)}
                    title="Ikona v horní liště: emoji, nebo první písmeno"
                    aria-label={`Ikona šablony ${record.name}`}
                    aria-expanded={iconPickerFor === record.id}
                    className={`ml-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border ${meta.icon ? 'text-[16px]' : 'text-[11px] font-black'} ${isDark ? 'border-white/10 text-slate-200 hover:bg-white/10' : 'border-slate-200 text-slate-700 hover:bg-white'}`}
                    style={meta.icon ? { fontFamily: CHART_EMOJI_FONT } : undefined}
                  >{indicatorSetTemplateBadge(record.name, meta.icon)}</button>
                  <button
                    type="button"
                    onClick={() => { templates.applyState(structuredClone(state)); refresh(value => value + 1); setOpen(false); }}
                    className={`min-w-0 flex-1 px-3 py-2 text-left text-[10px] font-bold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}
                    title={`Načíst šablonu ${record.name}`}
                  >
                    <span className="block truncate">{record.name}</span>
                    <span className="block mt-0.5 truncate text-[8px] font-semibold text-slate-500">{describeIndicatorSetTemplate(state, libraryTitle)}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`${meta.favorite ? 'Odebrat z oblíbených' : 'Přidat do oblíbených'}: ${record.name}`}
                    title={meta.favorite ? 'Odebrat z horní lišty' : 'Přidat do horní lišty'}
                    aria-pressed={meta.favorite}
                    onClick={() => updateTemplateMeta(record, state, { ...meta, favorite: !meta.favorite })}
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded transition-opacity focus:opacity-100 group-hover:opacity-100 ${meta.favorite ? 'text-amber-400' : 'text-slate-400 opacity-0 hover:text-amber-400'}`}
                  ><Star size={13} fill={meta.favorite ? 'currentColor' : 'none'} /></button>
                  <button
                    type="button"
                    aria-label={`Smazat šablonu ${record.name}`}
                    onClick={() => { void deleteChartTemplate(record.id); }}
                    className="mr-2 flex h-7 w-7 shrink-0 items-center justify-center rounded text-slate-400 opacity-0 transition-opacity hover:text-rose-500 focus:opacity-100 group-hover:opacity-100"
                  ><Trash2 size={13} /></button>
                </div>
                {iconPickerFor === record.id && <div className={`mx-2 mb-1 rounded-lg border ${isDark ? 'border-white/10 bg-white/[0.03]' : 'border-slate-200 bg-slate-50'}`}>
                  <ChartEmojiPicker
                    value={meta.icon}
                    isDark={isDark}
                    noneLabel={`Bez emoji — písmeno „${indicatorSetTemplateBadge(record.name, null)}“`}
                    onNone={() => { updateTemplateMeta(record, state, { ...meta, icon: null }); setIconPickerFor(null); }}
                    onPick={emoji => { updateTemplateMeta(record, state, { ...meta, icon: emoji, favorite: true }); setIconPickerFor(null); }}
                  />
                </div>}
                </React.Fragment>
              ))}
              {!indicatorSetTemplates.length && !namingTemplate && <p className="px-3 py-2 text-[9px] font-semibold text-slate-500">Zatím žádná šablona. Ulož aktuální sadu indikátorů a načteš ji jedním klikem na jakémkoli grafu.</p>}
              {templateSync === 'signed-out' && <p className="px-3 py-2 text-[9px] font-semibold text-slate-500">Pro ukládání šablon se přihlas.</p>}
              {(templateSync === 'offline' || templateSync === 'memory-only') && <p className="px-3 py-2 text-[9px] font-semibold text-amber-500">Šablony teď nejdou uložit do cloudu.</p>}
            </> : tab === 'custom' ? customRows.map(item => (
              <button key={item.label} type="button" onClick={item.onClick} className={rowClass}>
                <span><span className="block">{item.label}</span><span className="block mt-0.5 text-[8px] font-semibold text-slate-500">{item.detail}</span></span>
                <span className={checkClass(item.active)}>{item.active && <Check size={11} strokeWidth={3} />}</span>
              </button>
            )) : available.map(indicator => {
              const active = activeNames.includes(indicator.name);
              return (
                <button
                  key={indicator.name}
                  type="button"
                  onClick={() => { controller.toggle(indicator.name); refresh(value => value + 1); }}
                  className={rowClass}
                >
                  <span><span className="block">{indicator.title}</span><span className="block mt-0.5 text-[8px] font-semibold uppercase text-slate-500">{indicator.category}</span></span>
                  <span className={checkClass(active)}>{active && <Check size={11} strokeWidth={3} />}</span>
                </button>
              );
            })}
          </div>
        </div>
      </ReplayFold>
    </div>
  );
};

const CONTEXT_BARS: Record<BuiltinMarketTimeframe, { before: number; after: number }> = {
  '1m': { before: 45, after: 45 },
  '5m': { before: 48, after: 24 },
  '15m': { before: 32, after: 16 },
  '30m': { before: 24, after: 10 },
  '1h': { before: 24, after: 8 },
  '4h': { before: 12, after: 4 },
  '1d': { before: 8, after: 2 },
};

const EMPTY_LIQUIDITY_LEVELS: LiquidityLevelsResult = {
  levels: [],
  sessionBoxes: [],
  vwap: [],
  upper1: [],
  lower1: [],
  upper2: [],
  lower2: [],
  biasRows: [],
  dayContext: EMPTY_LIQUIDITY_DAY_CONTEXT,
};

const INITIAL_WINDOW_BARS: Record<BuiltinMarketTimeframe, { before: number; after: number; chunk: number }> = {
  '1m': { before: 1_200, after: 600, chunk: 1_500 },
  '5m': { before: 700, after: 350, chunk: 900 },
  '15m': { before: 450, after: 220, chunk: 600 },
  '30m': { before: 300, after: 120, chunk: 400 },
  '1h': { before: 240, after: 120, chunk: 320 },
  '4h': { before: 100, after: 40, chunk: 120 },
  '1d': { before: 30, after: 8, chunk: 30 },
};

const COMPACT_WINDOW_BARS: Record<BuiltinMarketTimeframe, { before: number; after: number; chunk: number }> = {
  '1m': { before: 320, after: 180, chunk: 750 },
  '5m': { before: 240, after: 120, chunk: 500 },
  '15m': { before: 180, after: 90, chunk: 360 },
  '30m': { before: 140, after: 60, chunk: 240 },
  '1h': { before: 120, after: 60, chunk: 240 },
  '4h': { before: 60, after: 24, chunk: 80 },
  '1d': { before: 20, after: 6, chunk: 20 },
};

const LEVEL_CONTEXT_BARS: Record<BuiltinMarketTimeframe, number> = {
  '1m': 12_000,
  '5m': 3_000,
  '15m': 1_200,
  '30m': 700,
  '1h': 400,
  '4h': 150,
  '1d': 45,
};

const STRUCTURE_CONTEXT_BARS = 2_400;

/** Jak často se za přehrávání přepočítávají levely (plný průchod bez akumulátoru). */
const REPLAY_LEVELS_THROTTLE_MS = 250;

/**
 * Epocha pro škrcené přepočty za přehrávání: mění se nejvýš jednou za
 * `intervalMs`, s trailing doběhem, takže poslední změna vstupu vždy dorazí.
 *
 * Mimo throttling se NIC neděje — hook nesmí zrcadlit identitu vstupu do
 * stavu, protože rodič, který pole skládá inline (nová identita každý
 * render), by přes setState roztočil nekonečnou smyčku. Memo volajícího proto
 * mimo replay závisí na vstupu přímo a tady se jen vrací konstanta.
 */
const useThrottledEpoch = (input: unknown, throttled: boolean, intervalMs: number): number => {
  const [epoch, setEpoch] = useState(0);
  const lastBumpRef = useRef(0);
  useEffect(() => {
    if (!throttled) return;
    const elapsed = performance.now() - lastBumpRef.current;
    if (elapsed >= intervalMs) {
      lastBumpRef.current = performance.now();
      setEpoch(current => current + 1);
      return;
    }
    const timer = window.setTimeout(() => {
      lastBumpRef.current = performance.now();
      setEpoch(current => current + 1);
    }, intervalMs - elapsed);
    return () => window.clearTimeout(timer);
  }, [input, throttled, intervalMs]);
  return epoch;
};

interface CandleWindow {
  start: number;
  end: number;
}

/**
 * Slice, která se v replayi nekopíruje. Replay dává grafu i indikátorům celou
 * odhalenou sérii (start 0, end = délka), takže by `slice` na každý krok
 * kopírovala desítky tisíc prvků jen proto, aby vrátila totéž pole.
 */
const candleWindowSlice = (candles: MarketCandle[], window: CandleWindow): MarketCandle[] =>
  window.start === 0 && window.end >= candles.length
    ? candles
    : candles.slice(window.start, window.end);

const unsubscribeVisibleRangeSafely = (subscription: { chart: IChartApi; handler: () => void } | null) => {
  if (!subscription) return;
  try {
    subscription.chart.timeScale().unsubscribeVisibleLogicalRangeChange(subscription.handler);
  } catch {
    // The previous chart may already be disposed during a window remount.
  }
};

const unsubscribeCrosshairSafely = (subscription: {
  chart: IChartApi;
  handler: Parameters<IChartApi['subscribeCrosshairMove']>[0];
} | null) => {
  if (!subscription) return;
  try {
    subscription.chart.unsubscribeCrosshairMove(subscription.handler);
  } catch {
    // The previous chart may already be disposed during a workspace remount.
  }
};

const initialCandleWindow = (
  candles: MarketCandle[],
  timeframe: MarketTimeframe,
  trade: Trade,
  entryMs: number,
  exitMs: number,
  compactMode: boolean,
): CandleWindow => {
  if (candles.length === 0) return { start: 0, end: 0 };
  const sizing = (compactMode ? COMPACT_WINDOW_BARS : INITIAL_WINDOW_BARS)[nearestBuiltinTimeframe(timeframe)];
  const entryIndex = nearestCandleIndex(candles, asUnix(trade.entryTime || trade.entryDate, entryMs));
  const exitIndex = nearestCandleIndex(candles, asUnix(trade.timestamp || trade.exitDate, exitMs));
  return {
    start: Math.max(0, Math.min(entryIndex, exitIndex) - sizing.before),
    end: Math.min(candles.length, Math.max(entryIndex, exitIndex) + sizing.after + 1),
  };
};

export interface AlphaTradeDrawingTool {
  id: DrawingToolId;
  title: string;
  icon: React.ComponentType<ToolIconProps>;
  dividerBefore?: boolean;
  shortcut?: string;
}

interface ToolIconProps {
  size?: number;
  className?: string;
  strokeWidth?: number;
}

// Sada ikon lišty kreslení (návrh „Aurora sklo“): tah 1,5 px, zaoblené konce,
// body kreslení jako kroužky — jednotné napříč lištou, menu i oblíbenými.
const ToolSvg: React.FC<ToolIconProps & { children: React.ReactNode }> = ({ size = 20, className, strokeWidth = 1.5, children }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    {children}
  </svg>
);

const CursorToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M12 3.5V9M12 15v5.5M3.5 12H9M15 12h5.5" /><circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none" />
</ToolSvg>;
const DotCursorIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none" />
</ToolSvg>;
const ArrowCursorIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M6.5 4.5v14l3.6-3.4 2.4 5.4 2.3-1-2.4-5.3h5.1L6.5 4.5Z" />
</ToolSvg>;
const DemonstrationCursorIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <circle cx="12" cy="12" r="7.5" opacity=".55" /><circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none" />
</ToolSvg>;
const EraserCursorIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="m4 15.5 9-9 6.5 6.5-6 6H7.5L4 15.5Z" /><path d="m9 10.5 6.5 6.5M13.5 19h6.5" />
</ToolSvg>;
const CURSOR_MODE_ICONS: Record<ChartCursorMode, React.FC<ToolIconProps>> = {
  cross: CursorToolIcon,
  dot: DotCursorIcon,
  arrow: ArrowCursorIcon,
  demonstration: DemonstrationCursorIcon,
  eraser: EraserCursorIcon,
};
const TrendLineToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M6.5 17.5 17.5 6.5" /><circle cx="5.2" cy="18.8" r="1.8" /><circle cx="18.8" cy="5.2" r="1.8" />
</ToolSvg>;
const RayToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M6.5 17.5 10.7 13.3M13.3 10.7 20.5 3.5" /><circle cx="5.2" cy="18.8" r="1.8" /><circle cx="12" cy="12" r="1.8" />
</ToolSvg>;
const ExtendedLineToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M3 21 7.7 16.3M10.3 13.7 13.7 10.3M16.3 7.7 21 3" /><circle cx="9" cy="15" r="1.8" /><circle cx="15" cy="9" r="1.8" />
</ToolSvg>;
const HorizontalLineToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M3.5 12h6.7M13.8 12h6.7" /><circle cx="12" cy="12" r="1.8" />
</ToolSvg>;
const HorizontalRayToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M7 12h13.5" /><circle cx="5.2" cy="12" r="1.8" />
</ToolSvg>;
const VerticalLineToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M12 3.5v6.7M12 13.8v6.7" /><circle cx="12" cy="12" r="1.8" />
</ToolSvg>;
const CrossLineToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M3.5 12h6.7M13.8 12h6.7M12 3.5v6.7M12 13.8v6.7" /><circle cx="12" cy="12" r="1.8" />
</ToolSvg>;
const ArrowToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M6 18 17.5 6.5M10 6h8v8" />
</ToolSvg>;
const TextToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M6 6.5h12M12 6.5V19M9.5 19h5" />
</ToolSvg>;
const RectangleToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <rect x="4" y="6.5" width="16" height="11" rx="2.5" />
</ToolSvg>;
const CircleToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <ellipse cx="12" cy="12" rx="8" ry="7" />
</ToolSvg>;
const TriangleToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M12 5.2 20 18.5H4L12 5.2Z" />
</ToolSvg>;
const PathToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="m4.5 17 5-7.5 4.5 5 5.5-8" /><path d="M15.3 6.3h4.2v4.2" />
</ToolSvg>;
const EmojiToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <circle cx="12" cy="12" r="8" /><path d="M8.8 14.2a4 4 0 0 0 6.4 0" /><circle cx="9.3" cy="10" r=".9" fill="currentColor" stroke="none" /><circle cx="14.7" cy="10" r=".9" fill="currentColor" stroke="none" />
</ToolSvg>;
const ParallelChannelToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M4 15.5 15.5 4M8.5 20 20 8.5" /><path d="M6.25 17.75 17.75 6.25" opacity=".45" strokeDasharray="1.5 2.5" />
</ToolSvg>;
const PriceRangeToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M7 4.5h10M7 19.5h10M12 7v10M9.5 9.5 12 7l2.5 2.5M9.5 14.5 12 17l2.5-2.5" />
</ToolSvg>;
const DateRangeToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M4.5 7v10M19.5 7v10M7 12h10M9.5 9.5 7 12l2.5 2.5M14.5 9.5 17 12l-2.5 2.5" />
</ToolSvg>;
/** Natažený volume profil: vodorovné pruhy objemu v úseku, nejdelší (POC) uprostřed. */
const VolumeProfileToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M4 4.5v15M4 7h6M4 10h10M4 13h15M4 16h8M4 19h4" />
</ToolSvg>;
const LongPositionToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M5.7 5.5H21M3 18.5h18" />
  <circle cx="4.25" cy="5.5" r="1.45" />
  <path d="M10 9v5h4" />
</ToolSvg>;
const ShortPositionToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M5.7 5.5H21M3 18.5h18" />
  <circle cx="4.25" cy="5.5" r="1.45" />
  <path d="M14 9h-4v2.5h4V14h-4" />
</ToolSvg>;
const FibToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M4 5.5h16M4 10h16M4 14.5h16M4 19h16" opacity=".55" />
  <path d="M5 18.5 19 6" /><circle cx="5" cy="18.5" r="1.3" fill="currentColor" stroke="none" /><circle cx="19" cy="6" r="1.3" fill="currentColor" stroke="none" />
</ToolSvg>;
const FibExtensionToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M4 5.5h16M4 12h16M4 18.5h16" opacity=".55" />
  <path d="m4.5 18 5-6 4 3 6-10" />
  <circle cx="4.5" cy="18" r="1.3" fill="currentColor" stroke="none" /><circle cx="9.5" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="13.5" cy="15" r="1.3" fill="currentColor" stroke="none" />
</ToolSvg>;
const MagnetToolIcon: React.FC<ToolIconProps & { strong?: boolean }> = ({ strong = false, size = 20, className }) => (
  <ToolSvg size={size} className={className}>
    <path d="M6.5 5h3.2v6.5a2.3 2.3 0 0 0 4.6 0V5h3.2v6.5a5.5 5.5 0 0 1-11 0V5Z" />
    <path d="M6.5 8.5h3.2M14.3 8.5h3.2" />
    {strong && <path d="M8.1 1.6v1.5M15.9 1.6v1.5" />}
  </ToolSvg>
);
const KeepDrawingToolIcon: React.FC<ToolIconProps> = ({ size = 20, className }) => (
  <ToolSvg size={size} className={className}>
    <path d="m4.6 15.4-.7 3.2 3.2-.7L16 9l-2.5-2.5-8.9 8.9Z" />
    <path d="m12.2 7.8 2.5 2.5" />
    <path d="M14.2 17.4v-.9a1.9 1.9 0 0 1 3.8 0v.9M13.4 17.4h5.4v3.6h-5.4z" />
  </ToolSvg>
);

export const ALPHATRADE_DRAWING_TOOLS: AlphaTradeDrawingTool[] = [
  { id: 'TrendLine', title: 'Trendová čára', icon: TrendLineToolIcon, shortcut: 'Alt+T' },
  { id: 'Ray', title: 'Paprsek', icon: RayToolIcon },
  { id: 'ExtendedLine', title: 'Prodloužená čára', icon: ExtendedLineToolIcon },
  { id: 'HorizontalLine', title: 'Horizontální čára', icon: HorizontalLineToolIcon, shortcut: 'Alt+H' },
  { id: 'HorizontalRay', title: 'Horizontální paprsek', icon: HorizontalRayToolIcon, shortcut: 'Alt+J' },
  { id: 'VerticalLine', title: 'Vertikální čára', icon: VerticalLineToolIcon, shortcut: 'Alt+V' },
  { id: 'CrossLine', title: 'Křížová čára', icon: CrossLineToolIcon, shortcut: 'Alt+C' },
  { id: 'Arrow', title: 'Šipka', icon: ArrowToolIcon, dividerBefore: true },
  { id: 'Text', title: 'Text', icon: TextToolIcon },
  { id: 'Emoji', title: 'Emoji', icon: EmojiToolIcon },
  { id: 'Rectangle', title: 'Obdélník', icon: RectangleToolIcon },
  { id: 'Circle', title: 'Elipsa', icon: CircleToolIcon },
  { id: 'Triangle', title: 'Trojúhelník', icon: TriangleToolIcon },
  { id: 'Path', title: 'Cesta', icon: PathToolIcon },
  { id: 'ParallelChannel', title: 'Paralelní kanál', icon: ParallelChannelToolIcon, dividerBefore: true },
  { id: 'PriceRange', title: 'Cenové rozpětí', icon: PriceRangeToolIcon },
  { id: 'DateRange', title: 'Časové rozpětí', icon: DateRangeToolIcon },
  { id: 'VolumeProfile', title: 'Volume profil', icon: VolumeProfileToolIcon },
  { id: 'LongPosition', title: 'Long position', icon: LongPositionToolIcon },
  { id: 'ShortPosition', title: 'Short position', icon: ShortPositionToolIcon },
  { id: 'FibRetracement', title: 'Fibonacci retracement', icon: FibToolIcon },
  { id: 'FibExtension', title: 'Fibonacci extension', icon: FibExtensionToolIcon },
];
const ALPHATRADE_DRAWING_TOOL_MAP = new Map(ALPHATRADE_DRAWING_TOOLS.map(tool => [tool.id, tool]));
const DRAWING_TOOL_SELECTIONS_STORAGE_KEY = 'alphatrade:chart-drawing-tool-selections';
const DRAWING_TOOL_SELECTIONS_EVENT = 'alphatrade:chart-drawing-tool-selections-change';
const DRAWING_TOOL_FAVORITES_STORAGE_KEY = 'alphatrade:chart-drawing-tool-favorites';
const DRAWING_TOOL_FAVORITES_VISIBLE_STORAGE_KEY = 'alphatrade:chart-drawing-tool-favorites-visible';
const DRAWING_TOOL_FAVORITES_POSITION_STORAGE_KEY = 'alphatrade:chart-drawing-tool-favorites-position';
const DRAWING_TOOL_FAVORITES_EVENT = 'alphatrade:chart-drawing-tool-favorites-change';
const KEEP_DRAWING_STORAGE_KEY = 'alphatrade:chart-keep-drawing';
const KEEP_DRAWING_EVENT = 'alphatrade:chart-keep-drawing-change';

const loadDrawingToolSelections = () => {
  const defaults = defaultChartDrawingToolSelections();
  try {
    const stored = JSON.parse(window.localStorage.getItem(DRAWING_TOOL_SELECTIONS_STORAGE_KEY) || '{}') as Record<string, unknown>;
    CHART_DRAWING_TOOL_GROUPS.forEach(group => {
      const tool = stored[group.id];
      if (typeof tool === 'string' && group.tools.includes(tool as DrawingToolId)) defaults[group.id] = tool as DrawingToolId;
    });
  } catch { /* private storage or malformed legacy value */ }
  return defaults;
};

const loadDrawingToolFavorites = (replay: boolean): DrawingToolId[] => {
  const defaults: DrawingToolId[] = replay ? ['TrendLine', 'HorizontalLine', 'Rectangle', 'LongPosition', 'ShortPosition'] : [];
  try {
    const saved = window.localStorage.getItem(DRAWING_TOOL_FAVORITES_STORAGE_KEY);
    return saved === null ? defaults : normalizeChartDrawingFavorites(JSON.parse(saved));
  } catch { return defaults; }
};

const loadDrawingFavoritesVisible = (): boolean => {
  try { return window.localStorage.getItem(DRAWING_TOOL_FAVORITES_VISIBLE_STORAGE_KEY) !== 'false'; }
  catch { return true; }
};

const loadDrawingFavoritesPosition = (centered = false) => {
  const fallback = { left: centered ? Number.NaN : Math.max(64, Math.round(window.innerWidth / 2 - 130)), top: 56 };
  try {
    const parsed = JSON.parse(window.localStorage.getItem(DRAWING_TOOL_FAVORITES_POSITION_STORAGE_KEY) || '{}') as { left?: unknown; top?: unknown };
    return {
      left: typeof parsed.left === 'number' ? parsed.left : fallback.left,
      top: typeof parsed.top === 'number' ? parsed.top : fallback.top,
    };
  } catch { return fallback; }
};

const loadKeepDrawing = (): boolean => {
  try { return window.localStorage.getItem(KEEP_DRAWING_STORAGE_KEY) === 'true'; }
  catch { return false; }
};

export type CandleKitDrawingEngine = NonNullable<ChartViewApi['drawing']>['engine'];

export const AlphaTradeDrawingToolbar: React.FC<{
  isDark: boolean;
  drawingEngine?: CandleKitDrawingEngine | null;
  drawingEngines?: CandleKitDrawingEngine[];
  indicatorCount?: number;
  onRemoveIndicators?: () => void;
  docked?: boolean;
  liquidGlass?: boolean;
  /** Sbalená lišta: jen ouško u okraje, plovoucí oblíbené zůstávají. */
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
}> = ({
  isDark,
  drawingEngine,
  drawingEngines,
  indicatorCount = 0,
  onRemoveIndicators,
  docked = false,
  liquidGlass = false,
  collapsed = false,
  onCollapsedChange,
}) => {
  const api = useChartApiOptional();
  const engine = drawingEngine ?? api?.drawing?.engine ?? null;
  const [activeTool, setActiveTool] = useState<DrawingToolId | null>(null);
  const [locked, setLocked] = useState(false);
  const [drawingCount, setDrawingCount] = useState(0);
  const [hasSelection, setHasSelection] = useState(false);
  const [magnet, setMagnet] = useState<DrawingMagnetSettings>(getDrawingMagnetSettings);
  const [magnetMenuOpen, setMagnetMenuOpen] = useState(false);
  const [magnetMenuPosition, setMagnetMenuPosition] = useState({ left: 58, top: 0 });
  const [removeMenuOpen, setRemoveMenuOpen] = useState(false);
  const [removeMenuPosition, setRemoveMenuPosition] = useState({ left: 58, top: 0 });
  const [toolSelections, setToolSelections] = useState(loadDrawingToolSelections);
  const [favoriteTools, setFavoriteTools] = useState(() => loadDrawingToolFavorites(liquidGlass));
  const beginFavoritesGrip = useReplayGrip();
  // Lišta jde v replayi táhnout i za ikony; klik, který tažení ukončí, nástroj nevybere.
  const favoritesDraggedRef = useRef(false);
  const [favoritesVisible, setFavoritesVisible] = useState(loadDrawingFavoritesVisible);
  const [favoritesPosition, setFavoritesPosition] = useState(() => loadDrawingFavoritesPosition(liquidGlass));
  const [favoritesLeaving, setFavoritesLeaving] = useState(false);
  const favoritesLeaveTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(favoritesLeaveTimerRef.current), []);
  const [keepDrawing, setKeepDrawing] = useState(loadKeepDrawing);
  const [cursorMode, setCursorModeState] = useState<ChartCursorMode>(getChartCursorMode);
  useEffect(() => subscribeChartCursorMode(setCursorModeState), []);
  const [chartEmoji, setChartEmojiState] = useState(getChartEmoji);
  useEffect(() => subscribeChartEmoji(setChartEmojiState), []);
  const [toolGroupMenu, setToolGroupMenu] = useState<{
    id: ChartDrawingToolGroupId | 'cursor';
    left: number;
    top: number;
  } | null>(null);
  // Sbalená lišta nenechá viset svá menu.
  useEffect(() => {
    if (!collapsed) return;
    setToolGroupMenu(null);
    setMagnetMenuOpen(false);
    setRemoveMenuOpen(false);
  }, [collapsed]);
  const magnetControlRef = useRef<HTMLDivElement>(null);
  const magnetMenuRef = useRef<HTMLDivElement>(null);
  const removeControlRef = useRef<HTMLDivElement>(null);
  const removeMenuRef = useRef<HTMLDivElement>(null);
  const toolGroupMenuRef = useRef<HTMLDivElement>(null);
  const favoritesToolbarRef = useRef<HTMLDivElement>(null);
  const toolSelectionSourceRef = useRef(Symbol('drawing-tool-selection'));
  const favoriteToolsSourceRef = useRef(Symbol('drawing-tool-favorites'));
  const keepDrawingSourceRef = useRef(Symbol('keep-drawing'));
  const keepDrawingRef = useRef(keepDrawing);
  const toolSelectionsRef = useRef(toolSelections);
  const favoritesPositionRef = useRef(favoritesPosition);
  toolSelectionsRef.current = toolSelections;
  favoritesPositionRef.current = favoritesPosition;
  // Lišta oblíbených žije uvnitř plochy grafu (posouvá se s ní, třeba v review
  // na scrollující stránce) a nikdy ji neopustí. Uložená je pozice, kterou si
  // člověk přetáhl; zobrazená je ta, která se do aktuálního grafu vejde.
  const railRef = useRef<HTMLElement>(null);
  const railId = React.useId();
  const [favoritesHost, setFavoritesHost] = useState<HTMLElement | null>(null);
  const favoritesDesiredRef = useRef(favoritesPosition);
  const favoritesArea = useCallback(() => favoritesHost
    ?.querySelector<HTMLElement>(':scope > .alphatrade-candlekit-workspace') ?? favoritesHost, [favoritesHost]);
  const clampFavoritesPosition = useCallback((position: { left: number; top: number }) => {
    const host = favoritesHost;
    const area = favoritesArea();
    if (!host || !area) return position;
    const hostRect = host.getBoundingClientRect();
    const areaRect = area.getBoundingClientRect();
    const width = favoritesToolbarRef.current?.offsetWidth ?? 260;
    const height = favoritesToolbarRef.current?.offsetHeight ?? 32;
    const minLeft = areaRect.left - hostRect.left + 4;
    // Keep an untouched tray centered as its contents or the chart width change.
    const desiredLeft = Number.isFinite(position.left)
      ? position.left : areaRect.left - hostRect.left + (areaRect.width - width) / 2;
    // Nový vzhled replaye: nad grafem plave horní lišta, oblíbené zůstávají pod ní.
    const minTop = areaRect.top - hostRect.top + (host.closest('[data-replay-full]') ? 54 : 4);
    const maxLeft = Math.max(minLeft, areaRect.right - hostRect.left - width - 4);
    const maxTop = Math.max(minTop, areaRect.bottom - hostRect.top - height - 4);
    return {
      left: Math.round(Math.min(maxLeft, Math.max(minLeft, desiredLeft))),
      top: Math.round(Math.min(maxTop, Math.max(minTop, position.top))),
    };
  }, [favoritesArea, favoritesHost]);
  // Kontejner se dohledá po každém vykreslení: lišta (a s ní railRef) může
  // vzniknout až později, třeba v deníku, kde engine kreslení není hned.
  useLayoutEffect(() => {
    const next = docked ? (railRef.current?.parentElement?.parentElement ?? null) : null;
    setFavoritesHost(current => (current === next ? current : next));
  });
  useLayoutEffect(() => {
    if (!docked || !favoritesVisible || !favoritesHost) return;
    const apply = () => setFavoritesPosition(current => {
      const next = clampFavoritesPosition(favoritesDesiredRef.current);
      return next.left === current.left && next.top === current.top ? current : next;
    });
    apply();
    const observer = new ResizeObserver(apply);
    const area = favoritesArea();
    if (area) observer.observe(area);
    if (favoritesToolbarRef.current) observer.observe(favoritesToolbarRef.current);
    return () => observer.disconnect();
  }, [clampFavoritesPosition, docked, favoriteTools.length, favoritesArea, favoritesHost, favoritesVisible]);
  keepDrawingRef.current = keepDrawing;
  const workspaceEngines = useMemo(
    () => [...new Set((drawingEngines?.length ? drawingEngines : engine ? [engine] : []))],
    [drawingEngines, engine],
  );

  useEffect(() => {
    if (!engine) return;
    const sync = () => {
      setActiveTool(engine.getActiveTool());
      setLocked(engine.isLocked());
      setDrawingCount(countManualChartDrawings(engine));
      const selectedId = engine.getSelectedId();
      setHasSelection(Boolean(selectedId && !selectedId.startsWith('auto-')));
    };
    sync();
    return engine.onChange(sync);
  }, [engine]);

  useEffect(() => subscribeDrawingMagnetSettings(setMagnet), []);

  const rememberToolSelection = useCallback((tool: DrawingToolId) => {
    const next = rememberChartDrawingTool(toolSelectionsRef.current, tool);
    if (next === toolSelectionsRef.current) return;
    toolSelectionsRef.current = next;
    setToolSelections(next);
    try { window.localStorage.setItem(DRAWING_TOOL_SELECTIONS_STORAGE_KEY, JSON.stringify(next)); } catch { /* private storage */ }
    window.dispatchEvent(new CustomEvent(DRAWING_TOOL_SELECTIONS_EVENT, {
      detail: { selections: next, source: toolSelectionSourceRef.current },
    }));
  }, []);

  const toggleFavoriteTool = useCallback((tool: DrawingToolId) => {
    setFavoriteTools(current => {
      const next = toggleChartDrawingFavorite(current, tool);
      try { window.localStorage.setItem(DRAWING_TOOL_FAVORITES_STORAGE_KEY, JSON.stringify(next)); } catch { /* private storage */ }
      window.dispatchEvent(new CustomEvent(DRAWING_TOOL_FAVORITES_EVENT, {
        detail: { favorites: next, source: favoriteToolsSourceRef.current },
      }));
      return next;
    });
  }, []);

  useEffect(() => {
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<{ favorites: DrawingToolId[]; source: symbol }>).detail;
      if (!detail || detail.source === favoriteToolsSourceRef.current) return;
      setFavoriteTools(normalizeChartDrawingFavorites(detail.favorites));
    };
    window.addEventListener(DRAWING_TOOL_FAVORITES_EVENT, sync);
    return () => window.removeEventListener(DRAWING_TOOL_FAVORITES_EVENT, sync);
  }, []);

  useEffect(() => {
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<{
        selections: ReturnType<typeof defaultChartDrawingToolSelections>;
        source: symbol;
      }>).detail;
      if (!detail || detail.source === toolSelectionSourceRef.current) return;
      toolSelectionsRef.current = detail.selections;
      setToolSelections(detail.selections);
    };
    window.addEventListener(DRAWING_TOOL_SELECTIONS_EVENT, sync);
    return () => window.removeEventListener(DRAWING_TOOL_SELECTIONS_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!activeTool) return;
    rememberToolSelection(activeTool);
  }, [activeTool, rememberToolSelection]);

  useEffect(() => installWorkspaceDrawingToolSync(workspaceEngines), [workspaceEngines]);

  useEffect(() => {
    const cleanups = workspaceEngines.map(currentEngine => (
      installKeepDrawingBehavior(currentEngine, () => keepDrawingRef.current)
    ));
    return () => cleanups.forEach(cleanup => cleanup());
  }, [workspaceEngines]);

  useEffect(() => {
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<{ enabled: boolean; source: symbol }>).detail;
      if (!detail || detail.source === keepDrawingSourceRef.current) return;
      keepDrawingRef.current = detail.enabled;
      setKeepDrawing(detail.enabled);
    };
    window.addEventListener(KEEP_DRAWING_EVENT, sync);
    return () => window.removeEventListener(KEEP_DRAWING_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!engine) return;
    const handleShortcut = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
      const tool = chartDrawingToolForShortcut(event);
      if (!tool) return;
      event.preventDefault();
      event.stopPropagation();
      setWorkspaceDrawingTool(workspaceEngines, tool);
    };
    window.addEventListener('keydown', handleShortcut, true);
    return () => window.removeEventListener('keydown', handleShortcut, true);
  }, [engine, workspaceEngines]);

  useEffect(() => {
    if (!toolGroupMenu) return;
    const focusFrame = window.requestAnimationFrame(() => {
      toolGroupMenuRef.current?.querySelector<HTMLButtonElement>('button[role="menuitemradio"]')?.focus({ preventScroll: liquidGlass });
    });
    const close = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (toolGroupMenuRef.current?.contains(target as Node)) return;
      // Šipka otevřené skupiny menu zavře sama svým klikem (jinak by ho
      // pointerdown zavřel a klik hned znovu otevřel).
      if (target?.closest?.('.alphatrade-chart-tool-group-trigger[aria-expanded="true"]')) return;
      setToolGroupMenu(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setToolGroupMenu(null);
    };
    const closeMenu = (event: Event) => {
      if (liquidGlass && event.target instanceof Node && toolGroupMenuRef.current?.contains(event.target)) return;
      setToolGroupMenu(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('scroll', closeMenu, true);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', closeMenu);
      window.removeEventListener('scroll', closeMenu, true);
    };
  }, [toolGroupMenu, liquidGlass]);

  useEffect(() => {
    if (!magnetMenuOpen) return;
    const position = () => {
      const rect = magnetControlRef.current?.getBoundingClientRect();
      if (rect) setMagnetMenuPosition({ left: rect.right + (liquidGlass ? 13 : 6), top: Math.min(window.innerHeight - 164, rect.top) });
    };
    const close = (event: PointerEvent) => {
      const target = event.target as HTMLElement;
      if (!target.closest('[data-chart-magnet-menu]') && !magnetControlRef.current?.contains(target)) setMagnetMenuOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setMagnetMenuOpen(false);
    };
    const closeMenu = () => setMagnetMenuOpen(false);
    position();
    const focusFrame = window.requestAnimationFrame(() => {
      magnetMenuRef.current?.querySelector<HTMLButtonElement>('button[role^="menuitem"]')?.focus();
    });
    window.addEventListener('resize', position);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('scroll', closeMenu, true);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener('resize', position);
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('scroll', closeMenu, true);
    };
  }, [magnetMenuOpen, liquidGlass]);

  useEffect(() => {
    if (!removeMenuOpen) return;
    const position = () => {
      const rect = removeControlRef.current?.getBoundingClientRect();
      if (!rect) return;
      setRemoveMenuPosition({
        left: Math.max(6, Math.min(window.innerWidth - 250, rect.right + (liquidGlass ? 13 : 6))),
        top: Math.max(6, Math.min(rect.top, window.innerHeight - 136)),
      });
    };
    const close = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!removeMenuRef.current?.contains(target) && !removeControlRef.current?.contains(target)) {
        setRemoveMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setRemoveMenuOpen(false);
    };
    position();
    const focusFrame = window.requestAnimationFrame(() => {
      removeMenuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    });
    window.addEventListener('resize', position);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('scroll', position, true);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener('resize', position);
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('scroll', position, true);
    };
  }, [removeMenuOpen, liquidGlass]);

  if (!engine) return null;

  const selectPointer = () => {
    setWorkspaceDrawingTool(workspaceEngines, null);
  };
  const selectTool = (tool: DrawingToolId) => {
    setWorkspaceDrawingTool(workspaceEngines, engine.getActiveTool() === tool ? null : tool);
  };
  const selectToolFromGroup = (tool: DrawingToolId) => {
    rememberToolSelection(tool);
    setWorkspaceDrawingTool(workspaceEngines, tool);
    setToolGroupMenu(null);
  };
  const openToolGroupMenu = (id: ChartDrawingToolGroupId | 'cursor', target: HTMLElement, itemCount: number) => {
    const rect = target.getBoundingClientRect();
    const menuHeight = id === 'emoji' && liquidGlass ? 520 : 36 + itemCount * 40 + 8;
    setToolGroupMenu(current => current?.id === id ? null : {
      id,
      left: Math.max(6, Math.min(window.innerWidth - (liquidGlass && id === 'emoji' ? 300 : 268), rect.right + (liquidGlass ? 13 : 6))),
      top: Math.max(6, Math.min(rect.top, window.innerHeight - menuHeight - 6)),
    });
  };
  const toggleFavoritesToolbar = () => {
    if (!favoriteTools.length) return;
    const next = !favoritesVisible;
    try { window.localStorage.setItem(DRAWING_TOOL_FAVORITES_VISIBLE_STORAGE_KEY, String(next)); } catch { /* private storage */ }
    window.clearTimeout(favoritesLeaveTimerRef.current);
    if (next) {
      setFavoritesLeaving(false);
      setFavoritesVisible(true);
      return;
    }
    // Panel nejdřív odjede (animace v CSS), pak se odmontuje.
    setFavoritesLeaving(true);
    favoritesLeaveTimerRef.current = window.setTimeout(() => {
      setFavoritesLeaving(false);
      setFavoritesVisible(false);
    }, 170);
  };
  const toggleKeepDrawing = () => {
    const next = !keepDrawingRef.current;
    keepDrawingRef.current = next;
    setKeepDrawing(next);
    try { window.localStorage.setItem(KEEP_DRAWING_STORAGE_KEY, String(next)); } catch { /* private storage */ }
    window.dispatchEvent(new CustomEvent(KEEP_DRAWING_EVENT, {
      detail: { enabled: next, source: keepDrawingSourceRef.current },
    }));
  };
  const startFavoritesDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const host = favoritesHost;
    if (event.button !== 0 || !favoritesToolbarRef.current || !host) return;
    event.preventDefault();
    // Stisk na ikoně musí dál doputovat k oknu, jinak by nezavřel otevřené nabídky kreslení.
    if (event.currentTarget.classList.contains('alphatrade-chart-favorites-grip')) event.stopPropagation();
    const rect = favoritesToolbarRef.current.getBoundingClientRect();
    const offsetX = event.clientX - rect.left;
    const offsetY = event.clientY - rect.top;
    const before = favoritesDesiredRef.current;
    let last = favoritesPositionRef.current;
    const move = (moveEvent: PointerEvent) => {
      const hostRect = host.getBoundingClientRect();
      const desired = { left: moveEvent.clientX - offsetX - hostRect.left, top: moveEvent.clientY - offsetY - hostRect.top };
      favoritesDesiredRef.current = desired;
      last = clampFavoritesPosition(desired);
      setFavoritesPosition(last);
    };
    const persist = (position: typeof last) => {
      favoritesDesiredRef.current = position;
      try { window.localStorage.setItem(DRAWING_TOOL_FAVORITES_POSITION_STORAGE_KEY, JSON.stringify(position)); } catch { /* private storage */ }
    };
    if (liquidGlass) {
      favoritesDraggedRef.current = false;
      beginFavoritesGrip(event, next => { favoritesDraggedRef.current = true; move(next); }, commit => {
        if (commit) persist(last);
        else {
          favoritesDesiredRef.current = before;
          setFavoritesPosition(clampFavoritesPosition(before));
        }
      });
      return;
    }
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      persist(favoritesPositionRef.current);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop, { once: true });
  };
  const removeAllDrawings = () => {
    if (!drawingCount || locked) return;
    removeManualChartDrawings(engine);
    setRemoveMenuOpen(false);
  };
  const removeAllIndicators = () => {
    if (!indicatorCount || !onRemoveIndicators) return;
    onRemoveIndicators();
    setRemoveMenuOpen(false);
  };
  const removeAllObjects = () => {
    if (drawingCount && !locked) removeManualChartDrawings(engine);
    if (indicatorCount && onRemoveIndicators) onRemoveIndicators();
    setRemoveMenuOpen(false);
  };
  const buttonClass = (active = false) => `alphatrade-chart-tool ${active ? 'is-active' : ''} ${isDark ? 'is-dark' : ''}`;

  const favoritesPortal = docked && favoritesHost && favoritesVisible && favoriteTools.length > 0 && createPortal(
        <div
          ref={favoritesToolbarRef}
          data-replay-auto-favorites={liquidGlass && !Number.isFinite(favoritesDesiredRef.current.left) ? '' : undefined}
          data-glass-host={liquidGlass ? '' : undefined}
          data-glass-skip={liquidGlass ? '' : undefined}
          className={`alphatrade-chart-favorites-toolbar ${liquidGlass ? 'replay-glass replay-favorites' : ''} ${isDark ? 'is-dark' : ''} ${favoritesLeaving ? 'is-leaving' : ''}`}
          style={{ left: Number.isFinite(favoritesPosition.left) ? favoritesPosition.left : 64, top: favoritesPosition.top }}
          role="toolbar"
          aria-label="Oblíbené kreslicí nástroje"
        >
          {liquidGlass && <ReplayPrism />}
          <button
            type="button"
            className="alphatrade-chart-favorites-grip"
            onPointerDown={startFavoritesDrag}
            title="Přesunout panel"
            aria-label="Přesunout panel oblíbených nástrojů"
          ><GripVertical size={12} /></button>
          {favoriteTools.map(toolId => {
            const tool = ALPHATRADE_DRAWING_TOOL_MAP.get(toolId);
            if (!tool) return null;
            const FavoriteIcon = tool.icon;
            return <button
              key={toolId}
              type="button"
              className={activeTool === toolId ? 'is-active' : ''}
              onPointerDown={liquidGlass ? startFavoritesDrag : undefined}
              onClick={event => {
                const dragged = favoritesDraggedRef.current;
                favoritesDraggedRef.current = false;
                if (!dragged || event.detail === 0) selectTool(toolId);
              }}
              title={tool.title}
              aria-label={`Oblíbený nástroj: ${tool.title}`}
              aria-pressed={activeTool === toolId}
            ><FavoriteIcon size={18} /></button>;
          })}
        </div>,
        favoritesHost,
      );

  return (
    <>
    <aside
      ref={railRef}
      id={railId}
      data-glass-skip={liquidGlass ? '' : undefined}
      className={`alphatrade-chart-drawing-bar ${liquidGlass ? 'replay-tools' : ''} ${docked ? 'is-docked' : ''} ${docked && collapsed ? 'is-collapsed' : ''} ${isDark ? 'is-dark' : ''}`}
      aria-label="Kreslicí nástroje"
      inert={docked && collapsed}
    >
      <DrawingGlassGroup enabled={liquidGlass} dark={isDark} selection={activeTool}>
      {liquidGlass ? (
        <DrawingFlyout label="Kurzory" heading="Kurzory" icon={null} collapsed={collapsed} active={!activeTool}
          quickAction={<button type="button" className={buttonClass(!activeTool)} onClick={selectPointer}
            title="Kurzor / výběr" aria-label="Kurzor / výběr" aria-pressed={!activeTool}>
            {React.createElement(CURSOR_MODE_ICONS[cursorMode], { size: 20 })}
          </button>}>
          <GlassMenuRadioGroup value={activeTool ? '' : cursorMode} onValueChange={value => {
            const next = CHART_CURSOR_MODES.find(mode => mode.id === value);
            if (next) { setChartCursorMode(next.id); selectPointer(); }
          }}>
            {CHART_CURSOR_MODES.map(mode => (
              <GlassMenuRadioItem key={mode.id} value={mode.id} closeOnSelect>
                {React.createElement(CURSOR_MODE_ICONS[mode.id], { size: 18 })}{mode.title}
              </GlassMenuRadioItem>
            ))}
          </GlassMenuRadioGroup>
        </DrawingFlyout>
      ) : (
      <div className="alphatrade-chart-tool-group">
        <button
          type="button"
          className={buttonClass(activeTool === null)}
          onClick={selectPointer}
          title={`Kurzor: ${CHART_CURSOR_MODES.find(mode => mode.id === cursorMode)?.title ?? 'Kříž'}`}
          aria-label="Kurzor / výběr"
          aria-pressed={activeTool === null}
        >
          {React.createElement(CURSOR_MODE_ICONS[cursorMode], { size: 20 })}
        </button>
        <button
          type="button"
          className="alphatrade-chart-tool-group-trigger"
          onClick={event => openToolGroupMenu('cursor', event.currentTarget.parentElement!, CHART_CURSOR_MODES.length)}
          title="Kurzory"
          aria-label="Kurzory"
          aria-haspopup="menu"
          aria-expanded={toolGroupMenu?.id === 'cursor'}
        ><ChevronDown size={8} /></button>
      </div>
      )}
      {CHART_DRAWING_TOOL_GROUPS.map(group => {
        const selectedTool = ALPHATRADE_DRAWING_TOOL_MAP.get(
          group.tools.includes(activeTool as DrawingToolId) ? activeTool as DrawingToolId : toolSelections[group.id],
        );
        if (!selectedTool) return null;
        const Icon = selectedTool.icon;
        const isEmojiGroup = group.id === 'emoji';
        const hasMenu = group.tools.length > 1 || isEmojiGroup;
        if (liquidGlass && hasMenu) return (
          <React.Fragment key={group.id}>
            {group.dividerBefore && <span className="alphatrade-chart-tool-divider" />}
            <DrawingFlyout label={`Další nástroje: ${group.title}`} heading={group.title}
              active={activeTool === selectedTool.id} collapsed={collapsed}
              icon={isEmojiGroup ? <span className="text-[18px] leading-none" style={{ fontFamily: CHART_EMOJI_FONT }} aria-hidden>{chartEmoji}</span> : <Icon size={20} />}>
              {isEmojiGroup ? dismiss => (
                <ChartEmojiPicker value={chartEmoji} isDark={isDark} onPick={emoji => {
                  setChartEmoji(emoji);
                  selectToolFromGroup('Emoji');
                  dismiss();
                }} />
              ) : (
                <GlassMenuRadioGroup value={activeTool ?? ''} onValueChange={value => {
                  const tool = group.tools.find(id => id === value);
                  if (tool) selectToolFromGroup(tool);
                }}>
                  {group.tools.map(toolId => {
                    const tool = ALPHATRADE_DRAWING_TOOL_MAP.get(toolId);
                    if (!tool) return null;
                    const MenuIcon = tool.icon;
                    const favorite = favoriteTools.includes(toolId);
                    const action = favorite ? 'Odebrat z oblíbených' : 'Přidat do oblíbených';
                    return (
                      <div key={toolId} className="replay-drawing-row">
                        <GlassMenuRadioItem value={toolId} closeOnSelect>
                          <MenuIcon size={18} /><span>{tool.title}</span>
                          {tool.shortcut && <kbd>{tool.shortcut.replace('Alt', '⌥')}</kbd>}
                        </GlassMenuRadioItem>
                        <GlassMenuItem closeOnSelect={false} aria-label={`${action}: ${tool.title}`} title={action}
                          className={`replay-star ${favorite ? 'is-favorite' : ''}`}
                          onSelect={() => toggleFavoriteTool(toolId)}>
                          <Star size={15} fill={favorite ? 'currentColor' : 'none'} />
                        </GlassMenuItem>
                      </div>
                    );
                  })}
                </GlassMenuRadioGroup>
              )}
            </DrawingFlyout>
          </React.Fragment>
        );
        return (
          <React.Fragment key={group.id}>
            {group.dividerBefore && <span className="alphatrade-chart-tool-divider" />}
            <div className="alphatrade-chart-tool-group">
            <button
              type="button"
              className={buttonClass(activeTool === selectedTool.id)}
              onClick={() => selectTool(selectedTool.id)}
              title={`${selectedTool.title}${selectedTool.shortcut ? ` (${selectedTool.shortcut.replace('Alt', '⌥')})` : ''}`}
              aria-label={selectedTool.title}
              aria-keyshortcuts={selectedTool.shortcut}
              aria-pressed={activeTool === selectedTool.id}
            >
              {isEmojiGroup
                ? <span className="text-[18px] leading-none" style={{ fontFamily: CHART_EMOJI_FONT }} aria-hidden="true">{chartEmoji}</span>
                : <Icon size={20} />}
            </button>
            {hasMenu && <button
              type="button"
              className="alphatrade-chart-tool-group-trigger"
              onClick={event => openToolGroupMenu(group.id, event.currentTarget.parentElement!, isEmojiGroup ? 11 : group.tools.length)}
              title={`Další nástroje: ${group.title}`}
              aria-label={`Další nástroje: ${group.title}`}
              aria-haspopup="menu"
              aria-expanded={toolGroupMenu?.id === group.id}
            ><ChevronDown size={8} /></button>}
            </div>
          </React.Fragment>
        );
      })}
      {toolGroupMenu?.id === 'cursor' && createPortal(<div
        ref={toolGroupMenuRef}
        data-chart-overlay-menu
        className={`alphatrade-chart-tool-menu ${liquidGlass ? 'replay-popout' : ''} ${isDark ? 'is-dark' : ''}`}
        style={{ left: toolGroupMenu.left, top: toolGroupMenu.top }}
        role="menu"
        aria-label="Kurzory"
      >
        <div className="alphatrade-chart-tool-menu-title">Kurzory</div>
        {CHART_CURSOR_MODES.map(mode => {
          const ModeIcon = CURSOR_MODE_ICONS[mode.id];
          const selected = cursorMode === mode.id;
          return <div className="alphatrade-chart-tool-menu-row" key={mode.id}>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              className={selected ? 'is-selected' : ''}
              onClick={() => {
                setChartCursorMode(mode.id);
                selectPointer();
                setToolGroupMenu(null);
              }}
            >
              <ModeIcon size={20} />
              <span>{mode.title}</span>
            </button>
          </div>;
        })}
      </div>, document.body)}
      {toolGroupMenu?.id === 'emoji' && createPortal(<div
        ref={toolGroupMenuRef}
        data-chart-overlay-menu
        className={`alphatrade-chart-tool-menu ${liquidGlass ? 'replay-popout' : ''} is-emoji ${isDark ? 'is-dark' : ''}`}
        style={{ left: toolGroupMenu.left, top: toolGroupMenu.top }}
        role="menu"
        aria-label="Emoji"
      >
        <div className="alphatrade-chart-tool-menu-title">Emoji</div>
        <ChartEmojiPicker
          value={chartEmoji}
          isDark={isDark}
          onPick={emoji => {
            setChartEmoji(emoji);
            rememberToolSelection('Emoji');
            // Znovu spustit i aktivní nástroj, ať nový bod nese nové emoji.
            setWorkspaceDrawingTool(workspaceEngines, 'Emoji');
            setToolGroupMenu(null);
          }}
        />
      </div>, document.body)}
      {toolGroupMenu && toolGroupMenu.id !== 'cursor' && toolGroupMenu.id !== 'emoji' && createPortal((() => {
        const group = CHART_DRAWING_TOOL_GROUPS.find(item => item.id === toolGroupMenu.id);
        if (!group) return null;
        return <div
          ref={toolGroupMenuRef}
          data-chart-overlay-menu
          className={`alphatrade-chart-tool-menu ${liquidGlass ? 'replay-popout' : ''} ${isDark ? 'is-dark' : ''}`}
          style={{ left: toolGroupMenu.left, top: toolGroupMenu.top }}
          role="menu"
          aria-label={group.title}
          onKeyDown={event => {
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
            const items = [...(toolGroupMenuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitemradio"]') ?? [])];
            if (!items.length) return;
            event.preventDefault();
            const current = Math.max(0, items.indexOf(document.activeElement as HTMLButtonElement));
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
              : event.key === 'ArrowDown' ? (current + 1) % items.length : (current - 1 + items.length) % items.length;
            items[next]?.focus();
          }}
        >
          <div className="alphatrade-chart-tool-menu-title">{group.title}</div>
          {group.tools.map(toolId => {
            const tool = ALPHATRADE_DRAWING_TOOL_MAP.get(toolId);
            if (!tool) return null;
            const MenuIcon = tool.icon;
            const selected = toolSelections[group.id] === toolId;
            const favorite = favoriteTools.includes(toolId);
            return <div className="alphatrade-chart-tool-menu-row" key={toolId}>
              <button
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                className={selected ? 'is-selected' : ''}
                onClick={() => selectToolFromGroup(toolId)}
              >
                <MenuIcon size={20} />
                <span>{tool.title}</span>
                {tool.shortcut && <kbd>{tool.shortcut.replace('Alt', '⌥')}</kbd>}
              </button>
              <button
                type="button"
                className={`alphatrade-chart-tool-favorite ${favorite ? 'is-favorite' : ''}`}
                onClick={event => { event.stopPropagation(); toggleFavoriteTool(toolId); }}
                title={favorite ? 'Odebrat z oblíbených' : 'Přidat do oblíbených'}
                aria-label={`${favorite ? 'Odebrat z oblíbených' : 'Přidat do oblíbených'}: ${tool.title}`}
                aria-pressed={favorite}
              ><Star size={15} fill={favorite ? 'currentColor' : 'none'} /></button>
            </div>;
          })}
        </div>;
      })(), document.body)}
      <span className="alphatrade-chart-tool-divider" />
      {liquidGlass ? (
        <DrawingFlyout label="Nastavení magnetu" heading="Magnet" icon={null} collapsed={collapsed}
          quickAction={<button
          type="button"
          className={`${buttonClass()} ${magnet.mode !== 'off' ? 'is-magnet-active' : ''}`}
          onClick={() => setDrawingMagnetSettings({ mode: magnet.mode === 'off' ? magnet.lastEnabledMode : 'off' })}
          title={magnet.mode === 'off' ? 'Zapnout magnet' : 'Vypnout magnet'}
          aria-label={magnet.mode === 'off' ? 'Zapnout magnet' : 'Vypnout magnet'}
          aria-pressed={magnet.mode !== 'off'}
        >
          <MagnetToolIcon size={20} strong={magnet.mode === 'strong'} />
        </button>}>
          <GlassMenuRadioGroup value={magnet.mode} onValueChange={mode => {
            if (mode === 'weak' || mode === 'strong') setDrawingMagnetSettings({ mode, lastEnabledMode: mode });
          }}>
            {(['weak', 'strong'] as const).map(mode => (
              <GlassMenuRadioItem key={mode} value={mode}>
                <MagnetToolIcon size={18} strong={mode === 'strong'} />{mode === 'weak' ? 'Slabý magnet' : 'Silný magnet'}
              </GlassMenuRadioItem>
            ))}
          </GlassMenuRadioGroup>
          <GlassMenuSeparator />
          <GlassMenuItem closeOnSelect={false} onSelect={() => setDrawingMagnetSettings({ snapToIndicators: !magnet.snapToIndicators })}>
            Přichytit k indikátorům
            <span className={`alphatrade-chart-magnet-switch ${magnet.snapToIndicators ? 'is-on' : ''}`}><i /></span>
          </GlassMenuItem>
        </DrawingFlyout>
      ) : (
      <div ref={magnetControlRef} className="alphatrade-chart-magnet-control">
        <button
          type="button"
          className={`${buttonClass()} ${magnet.mode !== 'off' ? 'is-magnet-active' : ''}`}
          onClick={() => setDrawingMagnetSettings({ mode: magnet.mode === 'off' ? magnet.lastEnabledMode : 'off' })}
          title={magnet.mode === 'off' ? 'Zapnout magnet' : 'Vypnout magnet'}
          aria-label={magnet.mode === 'off' ? 'Zapnout magnet' : 'Vypnout magnet'}
          aria-pressed={magnet.mode !== 'off'}
        >
          <MagnetToolIcon size={20} strong={magnet.mode === 'strong'} />
        </button>
        <button
          type="button"
          className="alphatrade-chart-magnet-menu-trigger"
          onClick={() => setMagnetMenuOpen(open => !open)}
          title="Nastavení magnetu"
          aria-label="Nastavení magnetu"
          aria-expanded={magnetMenuOpen}
        ><ChevronDown size={9} /></button>
      </div>
      )}
      {magnetMenuOpen && createPortal(
        <div
          ref={magnetMenuRef}
          data-chart-magnet-menu
          data-chart-overlay-menu
          className={`alphatrade-chart-magnet-menu ${liquidGlass ? 'replay-popout' : ''} ${isDark ? 'is-dark' : ''}`}
          style={{ left: magnetMenuPosition.left, top: magnetMenuPosition.top }}
          role="menu"
          aria-label="Nastavení magnetu"
          onKeyDown={event => {
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
            const items = [...(magnetMenuRef.current?.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]') ?? [])];
            if (!items.length) return;
            event.preventDefault();
            const current = Math.max(0, items.indexOf(document.activeElement as HTMLButtonElement));
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
              : event.key === 'ArrowDown' ? (current + 1) % items.length : (current - 1 + items.length) % items.length;
            items[next]?.focus();
          }}
        >
          {(['weak', 'strong'] as const).map(mode => (
            <button
              key={mode}
              type="button"
              className={magnet.lastEnabledMode === mode ? 'is-selected' : ''}
              onClick={() => setDrawingMagnetSettings({ mode, lastEnabledMode: mode })}
              role="menuitemradio"
              aria-checked={magnet.lastEnabledMode === mode}
            >
              <MagnetToolIcon size={20} strong={mode === 'strong'} />
              <span>{mode === 'weak' ? 'Slabý magnet' : 'Silný magnet'}</span>
            </button>
          ))}
          <span className="alphatrade-chart-magnet-menu-divider" />
          <button
            type="button"
            className="alphatrade-chart-magnet-indicators"
            onClick={() => setDrawingMagnetSettings({ snapToIndicators: !magnet.snapToIndicators })}
            role="menuitemcheckbox"
            aria-checked={magnet.snapToIndicators}
          >
            <span>Přichytit k indikátorům</span>
            <span className={`alphatrade-chart-magnet-switch ${magnet.snapToIndicators ? 'is-on' : ''}`}><i /></span>
          </button>
        </div>,
        document.body,
      )}
      <button
        type="button"
        className={buttonClass(keepDrawing)}
        onClick={toggleKeepDrawing}
        title={keepDrawing ? 'Vypnout opakované kreslení' : 'Pokračovat v kreslení po dokončení objektu'}
        aria-label={keepDrawing ? 'Vypnout opakované kreslení' : 'Zapnout opakované kreslení'}
        aria-pressed={keepDrawing}
      >
        <KeepDrawingToolIcon size={20} />
      </button>
      <button
        type="button"
        className={buttonClass(locked)}
        onClick={() => engine.setLocked(!locked)}
        title={locked ? 'Odemknout ruční kresby' : 'Zamknout ruční kresby'}
        aria-label={locked ? 'Odemknout ruční kresby' : 'Zamknout ruční kresby'}
        aria-pressed={locked}
      >
        {locked ? <Lock size={19} strokeWidth={1.5} /> : <Unlock size={19} strokeWidth={1.5} />}
      </button>
      <button type="button" className={buttonClass()} onClick={() => engine.removeSelected()} title="Smazat vybranou kresbu" aria-label="Smazat vybranou kresbu" disabled={!hasSelection || locked}>
        <Eraser size={19} strokeWidth={1.5} />
      </button>
      {liquidGlass && <span className="alphatrade-chart-tool-divider" />}
      {liquidGlass ? (
        <DrawingFlyout label="Odstranit objekty" heading="Odstranit objekty" icon={<Trash2 size={19} strokeWidth={1.5} />}
          collapsed={collapsed} disabled={!drawingCount && !indicatorCount}>
          <GlassMenuItem onSelect={removeAllDrawings} disabled={!drawingCount || locked}>Kresby ({drawingCount})</GlassMenuItem>
          <GlassMenuItem onSelect={removeAllIndicators} disabled={!indicatorCount || !onRemoveIndicators}>Indikátory ({indicatorCount})</GlassMenuItem>
          <GlassMenuSeparator />
          <GlassMenuItem onSelect={removeAllObjects} destructive disabled={(!drawingCount || locked) && (!indicatorCount || !onRemoveIndicators)}>
            Kresby i indikátory
          </GlassMenuItem>
        </DrawingFlyout>
      ) : (
      <div ref={removeControlRef} className="alphatrade-chart-remove-control">
        <button
          type="button"
          className={`${buttonClass(removeMenuOpen)} alphatrade-chart-tool-clear`}
          onClick={() => setRemoveMenuOpen(open => !open)}
          title="Odstranit objekty"
          aria-label="Odstranit objekty"
          aria-haspopup="menu"
          aria-expanded={removeMenuOpen}
          disabled={drawingCount === 0 && indicatorCount === 0}
        >
          <Trash2 size={19} strokeWidth={1.5} />
        </button>
        <button
          type="button"
          className="alphatrade-chart-remove-menu-trigger"
          onClick={() => setRemoveMenuOpen(open => !open)}
          title="Možnosti odstranění"
          aria-label="Možnosti odstranění"
          aria-haspopup="menu"
          aria-expanded={removeMenuOpen}
          disabled={drawingCount === 0 && indicatorCount === 0}
        ><ChevronDown size={9} /></button>
      </div>
      )}
      {removeMenuOpen && createPortal(
        <div
          ref={removeMenuRef}
          data-chart-overlay-menu
          className={`alphatrade-chart-remove-menu ${liquidGlass ? 'replay-popout' : ''} ${isDark ? 'is-dark' : ''}`}
          style={{ left: removeMenuPosition.left, top: removeMenuPosition.top }}
          role="menu"
          aria-label="Odstranit objekty"
          onKeyDown={event => {
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
            const items = [...(removeMenuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
            if (!items.length) return;
            event.preventDefault();
            const current = Math.max(0, items.indexOf(document.activeElement as HTMLButtonElement));
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
              : event.key === 'ArrowDown' ? (current + 1) % items.length : (current - 1 + items.length) % items.length;
            items[next]?.focus();
          }}
        >
          <button type="button" role="menuitem" onClick={removeAllDrawings} disabled={drawingCount === 0 || locked}>
            Remove {drawingCount} drawing{drawingCount === 1 ? '' : 's'}
          </button>
          <button type="button" role="menuitem" onClick={removeAllIndicators} disabled={indicatorCount === 0 || !onRemoveIndicators}>
            Remove {indicatorCount} indicator{indicatorCount === 1 ? '' : 's'}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={removeAllObjects}
            disabled={(drawingCount === 0 || locked) && (indicatorCount === 0 || !onRemoveIndicators)}
          >
            Remove {drawingCount} drawing{drawingCount === 1 ? '' : 's'} &amp; {indicatorCount} indicator{indicatorCount === 1 ? '' : 's'}
          </button>
        </div>,
        document.body,
      )}
      <button
        type="button"
        className={`${buttonClass(favoritesVisible && favoriteTools.length > 0)} alphatrade-chart-tool-favorites-toggle`}
        onClick={toggleFavoritesToolbar}
        title={favoriteTools.length ? `${favoritesVisible ? 'Skrýt' : 'Zobrazit'} panel oblíbených nástrojů` : 'Nejdřív označte nástroj hvězdičkou'}
        aria-label={favoriteTools.length ? `${favoritesVisible ? 'Skrýt' : 'Zobrazit'} panel oblíbených kreslicích nástrojů` : 'Panel oblíbených kreslicích nástrojů je prázdný'}
        aria-pressed={favoritesVisible && favoriteTools.length > 0}
        disabled={!favoriteTools.length}
      ><Star size={19} strokeWidth={1.5} fill={favoritesVisible && favoriteTools.length ? 'currentColor' : 'none'} /></button>
      </DrawingGlassGroup>
      <div data-rithmic-halt-rail-slot className="contents" />
    </aside>
    {/* Šipka i její rozšířená plocha zůstávají mimo inertní lištu. */}
    {docked && onCollapsedChange && (
      <button
        type="button"
        className={`alphatrade-chart-rail-toggle ${liquidGlass ? 'replay-drawing-toggle' : ''} ${collapsed ? 'is-collapsed' : ''} ${isDark ? 'is-dark' : ''}`}
        aria-controls={railId}
        data-snapshot-hide={liquidGlass ? '' : undefined}
        onClick={() => onCollapsedChange(!collapsed)}
        title={collapsed ? 'Zobrazit lištu kreslení' : 'Sbalit lištu kreslení (zůstanou oblíbené)'}
        aria-label={collapsed ? 'Zobrazit lištu kreslení' : 'Sbalit lištu kreslení'}
        aria-expanded={!collapsed}
      >
        <ChevronLeft size={liquidGlass ? 15 : 13} strokeWidth={2} />
      </button>
    )}
    {favoritesPortal}
    </>
  );
};

const asUnix = (value: number | string | undefined, fallback: number): number => {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.floor(value > 10_000_000_000 ? value / 1000 : value);
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return Math.floor(parsed / 1000);
  }
  return Math.floor(fallback / 1000);
};


const nearestCandleTime = (candles: MarketCandle[], target: number): UTCTimestamp => (
  candles[nearestCandleIndex(candles, target)]?.time || target
) as UTCTimestamp;

const colorWithOpacity = (hex: string, opacity: number): string => {
  const normalized = hex.replace('#', '');
  const value = normalized.length === 3
    ? normalized.split('').map(character => character + character).join('')
    : normalized.padEnd(6, '0').slice(0, 6);
  const numeric = Number.parseInt(value, 16);
  const red = (numeric >> 16) & 255;
  const green = (numeric >> 8) & 255;
  const blue = numeric & 255;
  return `rgba(${red},${green},${blue},${Math.max(0, Math.min(1, opacity))})`;
};

const releaseAppearanceAuth = bindChartAppearanceAuth(supabase.auth);
if (import.meta.hot) import.meta.hot.dispose(releaseAppearanceAuth);
export const SHARED_INDICATOR_SETTINGS_EVENT = 'alphatrade:chart-indicators-change';

/**
 * Konec řady grafu od posledního baru dat: přepsaný poslední bar a připsané
 * živé bary, které data ještě neznají. Jen pro kreslení FVG.
 */
const chartTailAfterData = (
  bars: readonly { ts: number; open: number; high: number; low: number; close: number }[],
  last: MarketCandle | undefined,
): MarketCandle[] => {
  const tail: MarketCandle[] = [];
  if (!last) return tail;
  for (let index = bars.length - 1; index >= 0; index -= 1) {
    const bar = bars[index];
    const time = Math.floor(bar.ts / 1_000);
    if (time < last.time) break;
    if (time === last.time && bar.open === last.open && bar.high === last.high && bar.low === last.low && bar.close === last.close) break;
    tail.unshift({ time, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: 0 });
    if (time === last.time) break;
  }
  return tail;
};
const sameCandles = (previous: readonly MarketCandle[], next: readonly MarketCandle[]) => previous.length === next.length
  && previous.every((bar, index) => {
    const other = next[index];
    return bar.time === other.time && bar.open === other.open && bar.high === other.high && bar.low === other.low && bar.close === other.close;
  });
const sharedIndicatorSettingsCache = new Map<string, AlphaTradeIndicatorSettings>();

/** Uložená obálka — buď z backtest session, nebo z globálního localStorage. */
const storedIndicatorEnvelope = (legacyKey: string): unknown => {
  const scoped = readChartAppearance('indicatorSettings');
  if (scoped !== undefined) return scoped;
  const shared = inheritGlobalAppearance('indicatorSettings');
  if (shared !== undefined) return shared;
  // Unowned per-chart legacy settings are available only in explicit guest mode.
  if (chartAppearanceUserId() !== null) return undefined;
  try {
    const legacy = window.localStorage.getItem(legacyKey);
    return legacy ? JSON.parse(legacy) as unknown : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Mimo backtest platí jeden styl indikátorů pro všechny grafy appky (profil
 * deníku); backtest session si drží vlastní styl po panelech.
 */
const isIndicatorJournalProfile = () => activeChartAppearanceScope() === null;
const indicatorCacheKey = (panelId: string) => isIndicatorJournalProfile() ? 'profile' : panelId;

const loadPanelIndicatorSettings = (panelId: string, legacyKey: string): AlphaTradeIndicatorSettings => {
  const key = indicatorCacheKey(panelId);
  const cached = sharedIndicatorSettingsCache.get(key);
  if (cached) return structuredClone(cached);
  const settings = isIndicatorJournalProfile()
    ? journalIndicatorProfile(storedIndicatorEnvelope(legacyKey))
    : (() => {
      const stored = readPanelSettings(storedIndicatorEnvelope(legacyKey), panelId);
      return mergeIndicatorSettings(stored === undefined ? null : JSON.stringify(stored));
    })();
  sharedIndicatorSettingsCache.set(key, settings);
  return structuredClone(settings);
};

const persistPanelIndicatorSettings = (
  settings: AlphaTradeIndicatorSettings,
  target: PanelSettingsTarget,
  legacyKey: string,
) => {
  const journal = isIndicatorJournalProfile();
  const allPanels = journal || target.allPanels;
  const envelope = allPanels
    ? writeAllPanelSettings(settings)
    : writePanelSettings(storedIndicatorEnvelope(legacyKey), target.panelId, settings);
  sharedIndicatorSettingsCache.clear();
  sharedIndicatorSettingsCache.set(indicatorCacheKey(target.panelId), structuredClone(settings));
  // Styl backtestu zůstává v session — do deníku (ani detailu) neprosakuje.
  if (journal) rememberLatestIndicatorSettings(settings);
  if (writeChartAppearance('indicatorSettings', envelope)) return;
  writeGlobalChartAppearance('indicatorSettings', envelope);
};

/**
 * Indikátory order flow (Bubliny, Volume profil): zapnutí je součást stylu indikátorů, takže se
 * ukládá a synchronizuje s ním (šablony, další zařízení). Nabídka i telefon čtou a přepínají tady.
 */
const ORDER_FLOW_SETTINGS_PANEL = 'order-flow';
const ORDER_FLOW_LEGACY_KEY = 'alphatrade:chart-indicators:order-flow';
export const readOrderFlowIndicators = (): Record<OrderFlowIndicatorId, boolean> => {
  const settings = loadPanelIndicatorSettings(ORDER_FLOW_SETTINGS_PANEL, ORDER_FLOW_LEGACY_KEY);
  return { bubbles: settings.bubbles.enabled, volumeProfile: settings.volumeProfile.enabled };
};
export const toggleOrderFlowIndicator = (id: OrderFlowIndicatorId): void => {
  if (!isIndicatorJournalProfile()) { toggleOrderFlowIndicatorInSession(id); return; }
  const current = loadPanelIndicatorSettings(ORDER_FLOW_SETTINGS_PANEL, ORDER_FLOW_LEGACY_KEY);
  const next = { ...current, [id]: { ...current[id], enabled: !current[id].enabled } } as AlphaTradeIndicatorSettings;
  const target: PanelSettingsTarget = { panelId: ORDER_FLOW_SETTINGS_PANEL, allPanels: true };
  // Nejdřív uložit, pak rozeslat — grafy si při události přečtou už novou hodnotu.
  persistPanelIndicatorSettings(next, target, ORDER_FLOW_LEGACY_KEY);
  window.dispatchEvent(new CustomEvent(SHARED_INDICATOR_SETTINGS_EVENT, {
    detail: { settings: next, source: Symbol('order-flow-toggle'), target, persisted: true },
  }));
};

/**
 * Backtest session drží styl indikátorů po panelech. Přepínač order flow v ní změní JEN příznak zapnutí
 * (ve sdíleném stylu i v každém panelu s vlastním stylem) — ostatní nastavení panelů zůstane, jak je.
 * Grafy si pak styl svého panelu načtou znovu (`reload`).
 */
const toggleOrderFlowIndicatorInSession = (id: OrderFlowIndicatorId): void => {
  const envelope = panelSettingsEnvelope<unknown>(storedIndicatorEnvelope(ORDER_FLOW_LEGACY_KEY));
  const enabled = !readOrderFlowIndicators()[id];
  const flip = (stored: unknown): AlphaTradeIndicatorSettings => {
    const settings = mergeIndicatorSettings(stored === undefined ? null : JSON.stringify(stored));
    return { ...settings, [id]: { ...settings[id], enabled } } as AlphaTradeIndicatorSettings;
  };
  const next = {
    ...envelope,
    shared: flip(envelope.shared),
    panels: Object.fromEntries(Object.entries(envelope.panels).map(([panelId, stored]) => [panelId, flip(stored)])),
  };
  if (!writeChartAppearance('indicatorSettings', next)) return;
  sharedIndicatorSettingsCache.clear();
  window.dispatchEvent(new CustomEvent(SHARED_INDICATOR_SETTINGS_EVENT, { detail: { source: Symbol('order-flow-toggle'), reload: true } }));
};

/**
 * Úprava z detailu obchodu: stejný zdroj jako fullscreen obchodu (globální
 * nastavení, jeho první 1m panel) a „naposledy použitý“ styl, ze kterého
 * detail čte. Otevřenou backtest session nikdy nepřepíše.
 */
const persistTradeChartIndicatorSettings = (settings: AlphaTradeIndicatorSettings) => {
  // Profil deníku: styl platí pro všechny grafy appky.
  writeGlobalChartAppearance('indicatorSettings', writeAllPanelSettings(settings));
  if (isIndicatorJournalProfile()) {
    sharedIndicatorSettingsCache.clear();
    sharedIndicatorSettingsCache.set('profile', structuredClone(settings));
  }
  rememberLatestIndicatorSettings(settings);
};

// Otevření i zavření session mění platný zdroj nastavení. Cache musí padnout a
// namontované grafy se to dozvědí stejnou cestou jako při běžné úpravě.
onChartAppearanceScopeReset(() => {
  sharedIndicatorSettingsCache.clear();
  // „Vrátit“ z deníku po přepnutí do backtestu (nebo zpět) už neplatí.
  dismissChartProfileToast();
});
// Profil ze serveru (jiné zařízení) — styl indikátorů si grafy přečtou znovu.
if (typeof window !== 'undefined') {
  window.addEventListener('alphatrade:chart-profile-applied', () => {
    sharedIndicatorSettingsCache.clear();
    window.dispatchEvent(new CustomEvent(SHARED_INDICATOR_SETTINGS_EVENT, {
      detail: { source: Symbol('chart-profile-sync'), reload: true },
    }));
  });
}
onChartAppearanceScopeBroadcast(() => {
  // Každý panel si po přepnutí session načte vlastní hodnotu sám; událost je
  // jen pokyn „přečti si to znovu".
  window.dispatchEvent(new CustomEvent(SHARED_INDICATOR_SETTINGS_EVENT, {
    detail: { source: Symbol('chart-appearance-scope'), reload: true },
  }));
});

/** Review týdne: „přejeď na obchod“ hned při kliknutí (detail: entryMs, exitMs). */
export const REVIEW_FOCUS_EVENT = 'alphatrade:review-focus';
/** Hodnocení: zvýraznit bod obchodu (detail `{ atMs, price, color }`, `null` = skrýt). */
export const REVIEW_POINT_EVENT = 'alphatrade:review-point';
/** Jak dlouho jsou šipky obchodu po přepnutí v review „najeté“. */
const REVIEW_HIGHLIGHT_MS = 1400;

const CandleKitTradeChart: React.FC<CandleKitTradeChartProps> = ({
  trade,
  candles,
  rawCandles,
  timeframe,
  entryMs,
  exitMs,
  showFvg,
  showLevels,
  showStructure,
  isDark,
  drawingScope,
  settingsPanelId = DEFAULT_CHART_PANEL_ID,
  compactToolbar = false,
  showIndicatorPicker = false,
  indicatorController: suppliedIndicatorController,
  focusRequest,
  initialViewport,
  onInitialViewportRestored,
  hideFocusButton = false,
  compactMode = false,
  hideDrawingToolbar = false,
  keyboardShortcutsActive = true,
  onChartApiReady,
  onAddChartNote,
  reviewMode = false,
  contextTrades,
  drawingKeyId,
  drawingHitTolerance,
  activeLibraryIndicators = [],
  onToggleFvg,
  onToggleLevels,
  onToggleStructure,
  instrumentRoot,
  replayActive = false,
  replayCursorTime = null,
  journalHistoryInReplay = false,
  centeredTradeView = false,
  onViewportSettled,
  tradeViewFrame,
  hideTradeResult = false,
  indicatorSettingsOverride,
  onIndicatorSettingsSaved,
  onIndicatorAppliedToAllPanels,
  phoneLayout = false,
  canvasBackground,
  overlayTop = 0,
  hideOhlcLegend = false,
  chartSettingsRequest = 0,
  indicatorSettingsRequest = null,
  replaySelecting = false,
  replaySelectionMinimumTime = null,
  replaySelectionCandles = [],
  replaySelectionTime = null,
  onReplaySelectionTimeChange,
  onReplayStart,
  managedPositionBoxes = [],
  showManagedPositionBoxes = true,
  chartOrderQuantity,
  onQuickPriceAlert,
  onChartOrder,
  onSkipBox,
  onPositionQuickOrder,
  positionQuickOrderDisabledReason,
  positionQuickOrderLabel = 'Rychlá objednávka z position boxu',
  liveSeries = false,
  orderFlow = false,
  orderFlowHistory = false,
  chartOrderLabelSuffix = '',
  onNeedOlderHistory,
  olderHistoryLoading = false,
}) => {
  const apiRef = useRef<ChartViewApi | null>(null);
  const chartRootRef = useRef<HTMLDivElement>(null);
  const lastHistoryRange = useRef({ at: 0, from: 0 });
  const olderHistoryGateRef = useRef(createOlderHistoryGate());
  const olderHistoryCheckFrameRef = useRef<number | null>(null);
  const deferredTradePointerRef = useRef<{ id: number; x: number; y: number } | null>(null);
  const levelViewportTimerRef = useRef<number | null>(null);
  const [levelViewport, setLevelViewport] = useState<{ from: number; to: number } | null>(null);
  const olderHistoryWasLoadingRef = useRef(false);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const rangeSubscriptionRef = useRef<{ chart: IChartApi; handler: () => void } | null>(null);
  const olderHistoryLoadingRef = useRef(olderHistoryLoading);
  olderHistoryLoadingRef.current = olderHistoryLoading;
  const olderHistoryLoaderRef = useRef(onNeedOlderHistory);
  olderHistoryLoaderRef.current = onNeedOlderHistory;
  const crosshairSubscriptionRef = useRef<{
    chart: IChartApi;
    handler: Parameters<IChartApi['subscribeCrosshairMove']>[0];
  } | null>(null);
  const exactCrosshairLineRef = useRef<HTMLSpanElement>(null);
  const exactCrosshairHorizontalLineRef = useRef<HTMLSpanElement>(null);
  const exactCrosshairTimeLabelRef = useRef<HTMLSpanElement>(null);
  const exactCrosshairPriceLabelRef = useRef<HTMLSpanElement>(null);
  const exactCrosshairSyncCleanupRef = useRef<(() => void) | null>(null);
  const exactPointerClientRef = useRef<{ x: number; y: number } | null>(null);
  const refreshExactCrosshairRef = useRef<(() => void) | null>(null);
  const protectedDrawingsUnsubscribeRef = useRef<(() => void) | null>(null);
  const drawingMagnetCleanupRef = useRef<(() => void) | null>(null);
  const drawingSelectionUnsubscribeRef = useRef<(() => void) | null>(null);
  const drawingMagnetResolverRef = useRef<(point: { time: number; price: number }) => { time: number; price: number }>(point => point);
  const magnetCrosshairFrameRef = useRef<number | null>(null);
  const magnetPendingSnapRef = useRef<{ time: number; price: number } | null>(null);
  const magnetCrosshairUpdatingRef = useRef(false);
  const magnetFirstAnchorPreviewRef = useRef(false);
  const touchCrosshairShownRef = useRef(false);
  const overlayArtifactsRef = useRef<OverlayArtifacts<ChartViewApi, ISeriesApi<'Line'>, ISeriesPrimitive<Time>>>(
    emptyOverlayArtifacts(),
  );
  const ohlcValuesRef = useRef<HTMLSpanElement>(null);
  const ohlcChangeRef = useRef<HTMLSpanElement>(null);
  const legendFollowsCrosshairRef = useRef(false);
  const volumeValueRef = useRef<HTMLSpanElement>(null);
  const hoveredReplayTimeRef = useRef<number | null>(null);
  const lastLegendRef = useRef<{
    values: HTMLSpanElement | null; changeLabel: HTMLSpanElement | null; volume: HTMLSpanElement | null;
    dark: boolean; previousClose?: number; bar: MarketCandle;
  } | null>(null);
  const updateOhlcLegend = useCallback((candle: MarketCandle, previousClose?: number) => {
    const values = ohlcValuesRef.current;
    const changeLabel = ohlcChangeRef.current;
    const volume = volumeValueRef.current;
    const last = lastLegendRef.current;
    // The chart can dispatch the same crosshair sample many times per
    // frame. Keep a value snapshot as a forming bar may change in place.
    if (last && last.values === values && last.changeLabel === changeLabel && last.volume === volume
      && last.dark === isDark && last.previousClose === previousClose
      && last.bar.open === candle.open && last.bar.high === candle.high && last.bar.low === candle.low
      && last.bar.close === candle.close && Object.is(last.bar.volume, candle.volume)) return;
    lastLegendRef.current = { values, changeLabel, volume, dark: isDark, previousClose, bar: { ...candle } };
    if (values) {
      values.textContent = `O ${formatLegendPrice(candle.open)}  H ${formatLegendPrice(candle.high)}\nL ${formatLegendPrice(candle.low)}  C ${formatLegendPrice(candle.close)}`;
    }
    if (volume) {
      volume.textContent = volumeLabel(candle.volume);
    }
    if (!changeLabel) return;
    if (!Number.isFinite(previousClose)) {
      changeLabel.textContent = '';
      return;
    }
    const change = candle.close - Number(previousClose);
    const percent = Number(previousClose) !== 0 ? change / Number(previousClose) * 100 : 0;
    const sign = change > 0 ? '+' : change < 0 ? '−' : '';
    changeLabel.textContent = `${sign}${formatLegendPrice(Math.abs(change))} (${sign}${Math.abs(percent).toFixed(2)}%)`;
    changeLabel.style.color = change > 0
      ? chartStyle.bullishStructure
      : change < 0 ? chartStyle.bearishStructure : (isDark ? '#94a3b8' : '#64748b');
  }, [isDark]);
  // Poslední svíčka grafu i s tou živou (`updateBar`), kterou React data neznají.
  const showPaintedBarInLegend = useCallback((api: ChartViewApi, expectedTime?: number) => {
    const bars = api.controller.getBars();
    const bar = bars.at(-1);
    if (!bar || (expectedTime != null && bar.ts !== expectedTime * 1_000)) return false;
    updateOhlcLegend({ time: Math.floor(bar.ts / 1_000), open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume }, bars.at(-2)?.close);
    return true;
  }, [updateOhlcLegend]);
  const pendingVisibleRangeRef = useRef<{ from: Time; to: Time } | null>(null);
  const expandingWindowRef = useRef(false);
  const priceWheelFrameRef = useRef<number | null>(null);
  const priceWheelDeltaRef = useRef(0);
  const fvgPrimitiveRequestUpdateRef = useRef<(() => void) | null>(null);
  const shortPriceLinesRequestUpdateRef = useRef<(() => void) | null>(null);
  const futureBufferRef = useRef<ReplayAxisBuffer | null>(null);
  const futureAxisSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const levelsPrimitiveRequestUpdateRef = useRef<(() => void) | null>(null);
  const structurePrimitiveRequestUpdateRef = useRef<(() => void) | null>(null);
  const indicatorVisibilityPaintFrameRef = useRef<number | null>(null);
  const positionProgressPrimitiveRequestUpdateRef = useRef<(() => void) | null>(null);
  const positionProgressUnsubscribeRef = useRef<(() => void) | null>(null);
  const showManagedPositionBoxesRef = useRef(showManagedPositionBoxes);
  showManagedPositionBoxesRef.current = showManagedPositionBoxes;
  const replayViewportFrameRef = useRef<number | null>(null);
  const replayViewportTargetRef = useRef<{ from: number; to: number } | null>(null);
  const replayPriceRangeTargetRef = useRef<{ from: number; to: number } | null>(null);
  const replayStartAnimationFrameRef = useRef<number | null>(null);
  const replayStartTransitionRef = useRef<{
    cutRatio: number;
    logicalSpan: number;
  } | null>(null);
  const legacySettingsStorageKey = `alphatrade:chart-indicators:${drawingScope || trade.id}`;
  const resolvedInstrumentRoot = resolveNasdaqFuturesRoot(instrumentRoot, trade.symbol || trade.instrument);
  const instrumentLegend = chartInstrumentLegend(resolvedInstrumentRoot, timeframe);
  const [indicatorSettings, setIndicatorSettings] = useState<AlphaTradeIndicatorSettings>(() => {
    if (indicatorSettingsOverride) return structuredClone(indicatorSettingsOverride);
    if (typeof window === 'undefined') return structuredClone(DEFAULT_INDICATOR_SETTINGS);
    return loadPanelIndicatorSettings(settingsPanelId, legacySettingsStorageKey);
  });
  useEffect(() => {
    if (indicatorSettingsOverride) setIndicatorSettings(structuredClone(indicatorSettingsOverride));
  }, [indicatorSettingsOverride]);
  const settingsSyncSourceRef = useRef(Symbol('chart-indicator-settings'));
  const [selectedFib, setSelectedFib] = useState<{ engine: CandleKitDrawingEngine; drawing: FibDrawing } | null>(null);
  const [selectedDrawing, setSelectedDrawing] = useState<{ engine: CandleKitDrawingEngine; drawing: Drawing } | null>(null);
  /** Trailing překreslení výběru po zklidnění tažení (plovoucí toolbar). */
  const selectionRefreshTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (selectionRefreshTimerRef.current !== null) window.clearTimeout(selectionRefreshTimerRef.current);
  }, []);
  const [fibSettingsOpen, setFibSettingsOpen] = useState(false);
  const [drawingSettingsOpen, setDrawingSettingsOpen] = useState(false);
  const [managedPositionHover, setManagedPositionHover] = useState<{
    box: BacktestManagedPositionBox;
    boxLeft: number;
    boxRight: number;
    entryY: number;
    targetY: number;
    stopY: number;
    plotWidth: number;
  } | null>(null);
  const [replaySelectionPreview, setReplaySelectionPreview] = useState<{
    time: number;
    x: number;
    y: number | null;
    plotWidth: number;
  } | null>(null);
  const replaySelectionDragRef = useRef<{
    pointerId: number;
    startX: number;
    lastX: number;
    moved: boolean;
  } | null>(null);
  const suppressReplaySelectionClickRef = useRef(false);
  const replaySelectionPointerRef = useRef<{
    clientX: number;
    clientY: number;
    element: HTMLDivElement;
  } | null>(null);
  const replaySelectionRefreshFrameRef = useRef<number | null>(null);
  /**
   * Náhled i potvrzení míří jen na tenhle panel. Ostatní grafy se dozvědí o
   * změně teprve tehdy, když uživatel zvolí „Na všechny grafy".
   */
  const updateIndicatorSettings = useCallback((
    next: AlphaTradeIndicatorSettings,
    allPanels = false,
    persisted = false,
  ) => {
    const target: PanelSettingsTarget = { panelId: settingsPanelId, allPanels: allPanels || isIndicatorJournalProfile() };
    sharedIndicatorSettingsCache.set(indicatorCacheKey(settingsPanelId), next);
    setIndicatorSettings(next);
    window.dispatchEvent(new CustomEvent(SHARED_INDICATOR_SETTINGS_EVENT, {
      detail: { settings: next, source: settingsSyncSourceRef.current, target, persisted },
    }));
  }, [settingsPanelId]);
  useEffect(() => {
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<{
        settings?: AlphaTradeIndicatorSettings;
        source: symbol;
        target?: PanelSettingsTarget;
        reload?: boolean;
      }>).detail;
      if (!detail || detail.source === settingsSyncSourceRef.current || indicatorSettingsOverride) return;
      if (detail.reload) {
        setIndicatorSettings(loadPanelIndicatorSettings(settingsPanelId, legacySettingsStorageKey));
        return;
      }
      if (!detail.settings || !panelSettingsTargetMatches(detail.target, settingsPanelId)) return;
      setIndicatorSettings(structuredClone(detail.settings));
    };
    window.addEventListener(SHARED_INDICATOR_SETTINGS_EVENT, sync);
    return () => window.removeEventListener(SHARED_INDICATOR_SETTINGS_EVENT, sync);
  }, [indicatorSettingsOverride, legacySettingsStorageKey, settingsPanelId]);
  const indicatorSettingsRef = useRef(indicatorSettings);
  indicatorSettingsRef.current = indicatorSettings;
  // Čte se z primitivy na cenové ose — ta se kvůli přepnutí nepřestavuje.
  const phoneLayoutRef = useRef(phoneLayout);
  phoneLayoutRef.current = phoneLayout;
  const [settingsDialogIndicator, setSettingsDialogIndicator] = useState<AlphaTradeIndicatorId | OrderFlowIndicatorId | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    left: number;
    top: number;
    drawingCount: number;
    price: number | null;
    /** Je vybraný position box, ze kterého jde poslat rychlá objednávka? */
    skipBox?: import('../services/replayBox').BoxDraft;
    positionSelected: boolean;
    clientX: number;
    clientY: number;
  } | null>(null);
  const settingsBackupRef = useRef<AlphaTradeIndicatorSettings | null>(null);
  useEffect(() => {
    if (!indicatorSettingsRequest) return;
    settingsBackupRef.current = structuredClone(indicatorSettings);
    setSettingsDialogIndicator(indicatorSettingsRequest.id);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- jen nový požadavek
  }, [indicatorSettingsRequest]);

  // --- Nastavení grafu (pravé tlačítko → Nastavení) ---------------------------
  const chartSettingsSourceRef = useRef(Symbol('chart-settings'));
  // Vrstvy kreslené do plátna vznikají jednou, motiv si proto čtou až při kreslení.
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;
  const [chartSettings, setChartSettings] = useState<ChartSettings>(() => loadChartSettings(isDark, settingsPanelId));
  const chartSettingsRef = useRef(chartSettings);
  chartSettingsRef.current = chartSettings;
  const [chartSettingsOpen, setChartSettingsOpen] = useState(false);
  useEffect(() => {
    if (!chartSettingsRequest) return;
    chartSettingsBackupRef.current = structuredClone(chartSettingsRef.current);
    setChartSettingsOpen(true);
  }, [chartSettingsRequest]);
  const chartSettingsBackupRef = useRef<ChartSettings | null>(null);
  const [priceScaleMode, setPriceScaleMode] = useState<ChartPriceScaleModeName>('normal');
  const [priceScaleAuto, setPriceScaleAuto] = useState(true);
  const [chartApiEpoch, setChartApiEpoch] = useState(0);
  // Režim kurzoru z levé lišty (Kříž/Tečka/Šipka/Prezentace/Guma) platí pro
  // všechny grafy; kurzor myši a gumu řídí kreslicí ovladač.
  const [cursorMode, setCursorMode] = useState<ChartCursorMode>(getChartCursorMode);
  const cursorModeRef = useRef(cursorMode);
  cursorModeRef.current = cursorMode;
  useEffect(() => subscribeChartCursorMode(setCursorMode), []);
  useEffect(() => {
    apiRef.current?.drawing?.setPointerMode(cursorMode, chartCursorCss(cursorMode));
    // Čáry crosshairu kreslí jen vlastní vrstva — přepnutí režimu ukázat hned.
    refreshExactCrosshairRef.current?.();
  }, [chartApiEpoch, cursorMode]);
  // Prezentace: klik do grafu nechá rozbíhající se kruh, aby divák viděl, kam
  // se ukazuje. Jen vizuál — na graf ani kresby nesahá.
  useEffect(() => {
    if (cursorMode !== 'demonstration') return;
    const element = apiRef.current?.controller.getChart().chartElement();
    if (!element) return;
    const handlePointerDown = (event: PointerEvent) => {
      const rect = element.getBoundingClientRect();
      const ripple = document.createElement('span');
      ripple.className = 'alphatrade-chart-demo-ripple';
      ripple.style.left = `${event.clientX - rect.left}px`;
      ripple.style.top = `${event.clientY - rect.top}px`;
      element.appendChild(ripple);
      window.setTimeout(() => ripple.remove(), 700);
    };
    if (getComputedStyle(element).position === 'static') element.style.position = 'relative';
    element.addEventListener('pointerdown', handlePointerDown);
    return () => element.removeEventListener('pointerdown', handlePointerDown);
  }, [chartApiEpoch, cursorMode]);
  const chartApiInstanceRef = useRef<ChartViewApi | null>(null);
  const previousDayCloseLineRef = useRef<ManagedPriceLine | null>(null);
  const highLineRef = useRef<ManagedPriceLine | null>(null);
  const lowLineRef = useRef<ManagedPriceLine | null>(null);
  const watermarkRef = useRef<{ detach: () => void } | null>(null);
  const [sessionBreakOffsets, setSessionBreakOffsets] = useState<number[]>([]);
  const [pricePointer, setPricePointer] = useState<{ y: number; price: number } | null>(null);

  const updateChartSettings = useCallback((
    next: ChartSettings,
    persist: boolean,
    allPanels = false,
  ) => {
    const target: PanelSettingsTarget = { panelId: settingsPanelId, allPanels };
    setChartSettings(next);
    if (persist) saveChartSettings(next, chartSettingsSourceRef.current, target, isDark);
    else broadcastChartSettings(next, chartSettingsSourceRef.current, target);
  }, [isDark, settingsPanelId]);

  // Přepnutí motivu appky: barvy, které ho sledují (pozadí, mřížka, písmo os…),
  // se musí přepočítat — dřív graf zůstal v barvách motivu, ve kterém vznikl.
  const loadedThemeRef = useRef(isDark);
  useEffect(() => {
    if (loadedThemeRef.current === isDark) return;
    loadedThemeRef.current = isDark;
    setChartSettings(loadChartSettings(isDark, settingsPanelId));
  }, [isDark, settingsPanelId]);

  useEffect(() => {
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<{
        settings?: ChartSettings;
        source: symbol;
        target?: PanelSettingsTarget;
        reload?: boolean;
      }>).detail;
      if (!detail || detail.source === chartSettingsSourceRef.current) return;
      if (detail.reload) {
        setChartSettings(loadChartSettings(isDark, settingsPanelId));
        return;
      }
      if (!detail.settings || !panelSettingsTargetMatches(detail.target, settingsPanelId)) return;
      setChartSettings(structuredClone(detail.settings));
    };
    window.addEventListener(CHART_SETTINGS_EVENT, sync);
    return () => window.removeEventListener(CHART_SETTINGS_EVENT, sync);
  }, [isDark, settingsPanelId]);
  const [hiddenCustomIndicators, setHiddenCustomIndicators] = useState<Set<AlphaTradeIndicatorId>>(new Set());
  const setCustomIndicatorHidden = useCallback((id: AlphaTradeIndicatorId, hidden: boolean) => {
    setHiddenCustomIndicators(current => {
      const next = new Set(current);
      if (hidden) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const indicatorCount = countChartIndicators(
    [showFvg, showLevels, showStructure],
    activeLibraryIndicators,
  );

  useEffect(() => {
    if (!keyboardShortcutsActive) return;
    const handleShortcut = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]')) return;
      if (!isResetChartViewShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      resetChartView(apiRef.current);
      setContextMenu(null);
    };
    window.addEventListener('keydown', handleShortcut, true);
    return () => window.removeEventListener('keydown', handleShortcut, true);
  }, [keyboardShortcutsActive]);

  useEffect(() => {
    if (!contextMenu) return;
    const focusFrame = window.requestAnimationFrame(() => {
      contextMenuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    });
    const close = () => setContextMenu(null);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [contextMenu]);

  const handleContextMenuKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!contextMenu) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setContextMenu(null);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = [...(contextMenuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    if (items.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    const current = Math.max(0, items.indexOf(document.activeElement as HTMLButtonElement));
    const next = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? items.length - 1
        : event.key === 'ArrowDown'
          ? (current + 1) % items.length
          : (current - 1 + items.length) % items.length;
    items[next]?.focus();
  }, [contextMenu]);

  /** Právě vybraná kresba, pokud je to position box. */
  const selectedPositionDrawing = (engine: CandleKitDrawingEngine | null | undefined) => {
    const id = engine?.getSelectedId();
    return id ? engine?.getById(id) : undefined;
  };

  /** Cena na svislé pozici kurzoru; `null`, když graf ještě neběží. */
  const priceAtClientY = useCallback((clientY: number): number | null => {
    const api = apiRef.current;
    const host = api?.controller.getChart().chartElement();
    if (!api || !host) return null;
    const price = api.controller.getSeries().coordinateToPrice(clientY - host.getBoundingClientRect().top);
    return price === null || !Number.isFinite(price) ? null : Number(price);
  }, []);

  const openContextMenu = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest('button, input, select, textarea, [role="dialog"], [role="menu"]')) return;
    event.preventDefault();
    event.stopPropagation();
    const api = apiRef.current;
    const rect = api?.controller.getChart().chartElement().getBoundingClientRect();
    const visibleCandles=visibleCandlesRef.current;
    let skipBox: import('../services/replayBox').BoxDraft | undefined;
    if (onSkipBox && api && rect && visibleCandles.length) {
      const scale=api.controller.getChart().timeScale();
      const last=visibleCandles.at(-1)!.time;
      const x=(t:number)=>scale.logicalToCoordinate((t>last ? visibleCandles.length-1+(t-last)/(timeframeMinutes(timeframe)*60) : nearestCandleIndex(visibleCandles,t)) as Logical);
      const px=event.clientX-rect.left, py=event.clientY-rect.top;
      const engine=api.drawing?.engine;
      const boxes=(engine?.getDrawings()??[]).filter(isPositionDrawing).reverse();
      const selected=engine?.getSelectedId();
      boxes.sort((a,b)=>Number(b.id===selected)-Number(a.id===selected));
      for(const d of boxes){
        const draft=boxDraft(d);
        if(!draft || (d as {hidden?:boolean}).hidden)continue;
        const left=x(d.points[0].time),right=x(Math.max(d.points[1].time,d.points[2].time));
        const top=api.controller.getSeries().priceToCoordinate(Math.max(draft.stopLoss,draft.takeProfit));
        const bottom=api.controller.getSeries().priceToCoordinate(Math.min(draft.stopLoss,draft.takeProfit));
        if(left!=null&&right!=null&&top!=null&&bottom!=null&&px>=Math.min(left,right)-5&&px<=Math.max(left,right)+5&&py>=Math.min(top,bottom)-5&&py<=Math.max(top,bottom)+5){
          skipBox=draft;break;
        }
      }
    }
    const menuWidth = 236;
    // Dvě položky s objednávkami menu prodlouží — bez toho by se u spodního
    // okraje ořízlo.
    const menuHeight = (skipBox?50:0) + (onChartOrder ? 285 : 160) + (onQuickPriceAlert ? 37 : 0);
    setContextMenu({
      left: Math.max(6, Math.min(event.clientX, window.innerWidth - menuWidth - 6)),
      top: Math.max(6, Math.min(event.clientY, window.innerHeight - menuHeight - 6)),
      drawingCount: countManualChartDrawings(apiRef.current?.drawing?.engine),
      // Cena pod kurzorem, ne pod myší v okamžiku výběru položky: menu se
      // otevře jinde, než kam uživatel klikl, a objednávka musí mířit na
      // úroveň, kterou si vybral.
      price: priceAtClientY(event.clientY),
      skipBox,
      positionSelected: isPositionDrawing(selectedPositionDrawing(apiRef.current?.drawing?.engine)),
      clientX: event.clientX,
      clientY: event.clientY,
    });
  }, [onChartOrder, onQuickPriceAlert, priceAtClientY, timeframe, onSkipBox]);

  const removeDrawings = useCallback(() => {
    removeManualChartDrawings(apiRef.current?.drawing?.engine);
    setContextMenu(null);
  }, []);

  /** Tlačítko plus se ukazuje jen nad cenovou osou, ve výšce kurzoru. */
  const handlePricePointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (!chartSettingsRef.current.scales.plusButton) {
      setPricePointer(current => (current === null ? current : null));
      return;
    }
    const api = apiRef.current;
    if (!api) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const scaleWidth = Math.max(64, api.controller.getChart().priceScale('right').width());
    if (event.clientX < rect.right - scaleWidth) {
      setPricePointer(current => (current === null ? current : null));
      return;
    }
    const y = event.clientY - rect.top;
    const price = api.controller.getSeries().coordinateToPrice(y);
    if (price === null || !Number.isFinite(price)) {
      setPricePointer(current => (current === null ? current : null));
      return;
    }
    setPricePointer({ y, price: Number(price) });
  }, []);
  const replaySelectionForTime = useCallback((time: number) => {
    const api = apiRef.current;
    if (!api) return null;
    const timeScale = api.controller.getChart().timeScale();
    const plotWidth = timeScale.width();
    // A shared replay timestamp will often fall inside, rather than exactly on,
    // a candle on a higher timeframe. Anchor the cut to the panel candle that
    // contains that moment so every chart can display the same replay boundary.
    let low = 0;
    let high = candles.length;
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2);
      if (candles[middle].time <= time) low = middle + 1;
      else high = middle;
    }
    const panelTime = candles[Math.max(0, low - 1)]?.time;
    const coordinate = panelTime === undefined
      ? null
      : timeScale.timeToCoordinate(panelTime as UTCTimestamp);
    let x: number;
    if (coordinate === null) {
      const firstTime = candles[0]?.time;
      const lastTime = candles.at(-1)?.time;
      if (firstTime !== undefined && time <= firstTime) x = 0;
      else if (lastTime !== undefined && time >= lastTime) x = plotWidth;
      else return null;
    } else x = Number(coordinate);
    return { time, x: Math.max(0, Math.min(plotWidth, x)), plotWidth };
  }, [candles]);
  const replaySelectionAtClientX = useCallback((clientX: number, element: HTMLDivElement) => {
    const api = apiRef.current;
    if (!api) return null;
    const rect = element.getBoundingClientRect();
    const requested = api.controller.getChart().timeScale().coordinateToTime(clientX - rect.left);
    if (requested === null) return null;
    const time = nearestReplayCandleTime(replaySelectionCandles, Number(requested));
    if (time === null) return null;
    return replaySelectionForTime(time);
  }, [replaySelectionCandles, replaySelectionForTime]);
  const rememberReplayStartTransition = useCallback((selection: { x: number; plotWidth: number }) => {
    const timeScale = apiRef.current?.controller.getChart().timeScale();
    const range = timeScale?.getVisibleLogicalRange();
    if (!range || selection.plotWidth <= 0) return;
    const logicalSpan = range.to - range.from;
    if (!Number.isFinite(logicalSpan) || logicalSpan <= 0) return;
    replayStartTransitionRef.current = {
      cutRatio: Math.max(0, Math.min(1, selection.x / selection.plotWidth)),
      logicalSpan,
    };
  }, []);
  /**
   * Doplutí viewportu na cílový logický rozsah stejnou křivkou jako střihová
   * animace nového startu (ease-out cubic, 220 ms). Bez výchozího rozsahu
   * nebo s reduced motion se cíl nastaví rovnou.
   */
  const animateReplayViewportTo = useCallback((
    chart: IChartApi,
    initialRange: { from: number; to: number } | null,
    targetRange: { from: number; to: number },
    durationMs = 220,
  ) => {
    if (replayStartAnimationFrameRef.current !== null) {
      window.cancelAnimationFrame(replayStartAnimationFrameRef.current);
      replayStartAnimationFrameRef.current = null;
    }
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    if (!initialRange || reducedMotion) {
      chart.timeScale().setVisibleLogicalRange(targetRange);
      replayViewportTargetRef.current = null;
      return;
    }
    chart.timeScale().setVisibleLogicalRange(initialRange);
    replayViewportTargetRef.current = targetRange;
    let startedAt: number | null = null;
    chartRootRef.current?.setAttribute('data-replay-start-transition', 'animating');
    const animate = (now: number) => {
      if (startedAt === null) startedAt = now;
      const progress = Math.min(1, (now - startedAt) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      try {
        chart.timeScale().setVisibleLogicalRange({
          from: initialRange.from + (targetRange.from - initialRange.from) * eased,
          to: initialRange.to + (targetRange.to - initialRange.to) * eased,
        });
      } catch {
        // Graf mezitím zanikl (přepnutí timeframe/layoutu) — animace končí.
        replayStartAnimationFrameRef.current = null;
        return;
      }
      if (progress < 1) {
        replayStartAnimationFrameRef.current = window.requestAnimationFrame(animate);
      } else {
        replayStartAnimationFrameRef.current = null;
        replayViewportTargetRef.current = null;
        chartRootRef.current?.setAttribute('data-replay-start-transition', 'complete');
      }
    };
    replayStartAnimationFrameRef.current = window.requestAnimationFrame(animate);
  }, []);
  const updateReplaySelectionPreview = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (!replaySelecting) return;
    replaySelectionPointerRef.current = {
      clientX: event.clientX,
      clientY: event.clientY,
      element: event.currentTarget,
    };
    const selection = replaySelectionAtClientX(event.clientX, event.currentTarget);
    if (!selection) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setReplaySelectionPreview({
      ...selection,
      y: Math.max(20, Math.min(rect.height - 36, event.clientY - rect.top)),
    });
    onReplaySelectionTimeChange?.(selection.time);
  }, [onReplaySelectionTimeChange, replaySelecting, replaySelectionAtClientX]);
  const scheduleReplaySelectionRefresh = useCallback(() => {
    if (replaySelectionRefreshFrameRef.current !== null) return;
    replaySelectionRefreshFrameRef.current = window.requestAnimationFrame(() => {
      replaySelectionRefreshFrameRef.current = null;
      const pointer = replaySelectionPointerRef.current;
      if (!pointer) return;
      const selection = replaySelectionAtClientX(pointer.clientX, pointer.element);
      if (!selection) return;
      const rect = pointer.element.getBoundingClientRect();
      setReplaySelectionPreview({
        ...selection,
        y: Math.max(20, Math.min(rect.height - 36, pointer.clientY - rect.top)),
      });
      onReplaySelectionTimeChange?.(selection.time);
    });
  }, [onReplaySelectionTimeChange, replaySelectionAtClientX]);
  const commitReplaySelection = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (suppressReplaySelectionClickRef.current) {
      suppressReplaySelectionClickRef.current = false;
      return;
    }
    const selection = replaySelectionAtClientX(event.clientX, event.currentTarget);
    if (selection) {
      rememberReplayStartTransition(selection);
      onReplayStart?.(selection.time);
    }
  }, [onReplayStart, rememberReplayStartTransition, replaySelectionAtClientX]);
  const panReplaySelection = useCallback((deltaPixels: number) => {
    const api = apiRef.current;
    if (!api || deltaPixels === 0) return;
    const timeScale = api.controller.getChart().timeScale();
    const range = timeScale.getVisibleLogicalRange();
    const width = timeScale.width();
    if (!range || width <= 0) return;
    const shift = -deltaPixels / width * (range.to - range.from);
    timeScale.setVisibleLogicalRange({ from: range.from + shift, to: range.to + shift });
  }, []);
  const handleReplaySelectionPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const plotWidth = apiRef.current?.controller.getChart().timeScale().width() ?? 0;
    const localX = event.clientX - event.currentTarget.getBoundingClientRect().left;
    if (localX > plotWidth) return;
    replaySelectionDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      lastX: event.clientX,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }, []);
  const handleReplaySelectionPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = replaySelectionDragRef.current;
    if (drag?.pointerId === event.pointerId) {
      const deltaX = event.clientX - drag.lastX;
      if (Math.abs(event.clientX - drag.startX) > 3) drag.moved = true;
      drag.lastX = event.clientX;
      // Prst (telefon) táhne jen nůžky, graf stojí; myš dál posouvá graf jako dřív.
      if (drag.moved && event.pointerType !== 'touch') panReplaySelection(deltaX);
    }
    updateReplaySelectionPreview(event);
    if (drag?.moved && event.pointerType !== 'touch') scheduleReplaySelectionRefresh();
  }, [panReplaySelection, scheduleReplaySelectionRefresh, updateReplaySelectionPreview]);
  const finishReplaySelectionDrag = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = replaySelectionDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    suppressReplaySelectionClickRef.current = drag.moved;
    replaySelectionDragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);
  const handleReplaySelectionWheel = useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    const api = apiRef.current;
    if (!api) return;
    const timeScale = api.controller.getChart().timeScale();
    const range = timeScale.getVisibleLogicalRange();
    const plotWidth = timeScale.width();
    const rect = event.currentTarget.getBoundingClientRect();
    const localX = event.clientX - rect.left;
    if (!range || plotWidth <= 0 || localX > plotWidth) return;
    event.preventDefault();
    event.stopPropagation();
    replaySelectionPointerRef.current = {
      clientX: event.clientX,
      clientY: event.clientY,
      element: event.currentTarget,
    };
    const span = range.to - range.from;
    if (Math.abs(event.deltaX) > 0.5) {
      const shift = event.deltaX / plotWidth * span;
      timeScale.setVisibleLogicalRange({ from: range.from + shift, to: range.to + shift });
    } else {
      const anchor = Math.max(0, Math.min(1, localX / plotWidth));
      const zoomFactor = Math.exp(Math.max(-0.25, Math.min(0.25, event.deltaY * 0.0015)));
      const nextSpan = Math.max(8, Math.min(candles.length + 100, span * zoomFactor));
      const anchorLogical = range.from + span * anchor;
      timeScale.setVisibleLogicalRange({
        from: anchorLogical - nextSpan * anchor,
        to: anchorLogical + nextSpan * (1 - anchor),
      });
    }
    scheduleReplaySelectionRefresh();
  }, [candles.length, scheduleReplaySelectionRefresh]);
  // Nůžky zabírají jen plochu se svíčkami: osy (cena vpravo, čas dole) zůstanou
  // volné pro posun a natažení grafu jako mimo výběr.
  const [replaySelectionInsets, setReplaySelectionInsets] = useState<{ right: number; bottom: number }>({ right: 0, bottom: 0 });
  useLayoutEffect(() => {
    if (!replaySelecting) return;
    try {
      const chart = apiRef.current?.controller.getChart();
      if (!chart) return;
      setReplaySelectionInsets({ right: Math.max(0, chart.priceScale('right').width()), bottom: Math.max(0, chart.timeScale().height()) });
    } catch { /* graf se právě přestavuje */ }
  }, [replaySelecting, chartApiEpoch]);
  const handleReplaySelectionPointerLeave = useCallback(() => {
    if (!replaySelectionDragRef.current) replaySelectionPointerRef.current = null;
    setReplaySelectionPreview(current => current ? { ...current, y: null } : null);
  }, []);

  useLayoutEffect(() => {
    if (!replaySelecting || replaySelectionTime === null) {
      setReplaySelectionPreview(null);
      return;
    }
    const selection = replaySelectionForTime(replaySelectionTime);
    if (selection) rememberReplayStartTransition(selection);
    setReplaySelectionPreview(current => selection ? {
      ...selection,
      y: current?.time === replaySelectionTime ? current.y : null,
    } : null);
  }, [rememberReplayStartTransition, replaySelecting, replaySelectionForTime, replaySelectionTime]);
  const visibleFvg = showFvg
    && !hiddenCustomIndicators.has('fvg')
    && indicatorSettings.fvg.enabled
    && indicatorSettings.fvg.boxes
    && indicatorVisibleOnTimeframe(timeframe, indicatorSettings.fvg.visibility);
  // HTF FVG (Pine „HTF FVG“): vlastní přepínač, jen na nižším TF grafu.
  const visibleHtfFvg = showFvg
    && !hiddenCustomIndicators.has('fvg')
    && indicatorSettings.fvg.htfEnabled
    && indicatorSettings.fvg.boxes
    && indicatorVisibleOnTimeframe(timeframe, indicatorSettings.fvg.visibility)
    && htfFvgApplies(timeframe, indicatorSettings.fvg.htfTimeframe);
  const visibleLevels = showLevels
    && !hiddenCustomIndicators.has('levels')
    && indicatorVisibleOnTimeframe(timeframe, indicatorSettings.levels.visibility);
  const visibleStructure = showStructure
    && !hiddenCustomIndicators.has('structure')
    && indicatorSettings.structure.enabled
    && indicatorVisibleOnTimeframe(timeframe, indicatorSettings.structure.visibility);
  // ChartView zůstává v LIVE připojený i přes změnu timeframe a přepínačů.
  // Dlouho žijící range listener proto nesmí číst hodnotu zachycenou při
  // prvním onReady; po pozdějším zapnutí indikátoru by jinak VWAP/levely při
  // rychlém posunu čekaly až na odložený přepočet kontextu.
  const visibleFvgRef = useRef(visibleFvg);
  const visibleHtfFvgRef = useRef(visibleHtfFvg);
  const visibleLevelsRef = useRef(visibleLevels);
  visibleFvgRef.current = visibleFvg;
  visibleHtfFvgRef.current = visibleHtfFvg;
  visibleLevelsRef.current = visibleLevels;
  // Detail: FVG vstupu i v přehrávání — až od vstupu, ať nic neprozradí dopředu.
  const entryMinuteUnix = Math.floor(entryMs / 60_000) * 60;
  const showEntryFvg = !reviewMode && (!replayActive || (centeredTradeView && replayCursorTime != null && replayCursorTime >= entryMinuteUnix))
    && !hiddenCustomIndicators.has('fvg');
  const showEntryStructure = !reviewMode && !replayActive && !hiddenCustomIndicators.has('structure');
  const overlayRebuildSignature = JSON.stringify({
    visibleFvg,
    visibleLevels,
    visibleStructure,
    showEntryFvg,
    showEntryStructure,
    structure: indicatorSettings.structure,
  });
  const fvgPaintSignature = JSON.stringify({
    bullColor: indicatorSettings.fvg.bullColor,
    bearColor: indicatorSettings.fvg.bearColor,
    bullOpacity: indicatorSettings.fvg.bullOpacity ?? indicatorSettings.fvg.fillOpacity,
    bearOpacity: indicatorSettings.fvg.bearOpacity ?? indicatorSettings.fvg.fillOpacity,
    mitigatedTransparency: indicatorSettings.fvg.mitigatedTransparency,
    maxCount: indicatorSettings.fvg.maxCount,
    extendRight: indicatorSettings.fvg.extendRight,
    extendBars: indicatorSettings.fvg.extendBars,
    labelText: indicatorSettings.fvg.labelText,
    labelSize: indicatorSettings.fvg.labelSize,
    labelColor: indicatorSettings.fvg.labelColor,
    htf: [indicatorSettings.fvg.htfBullColor, indicatorSettings.fvg.htfBearColor, indicatorSettings.fvg.htfBullOpacity, indicatorSettings.fvg.htfBearOpacity,
      indicatorSettings.fvg.htfMitigatedTransparency, indicatorSettings.fvg.htfMaxCount, indicatorSettings.fvg.htfLabelText, indicatorSettings.fvg.htfLabelColor],
  });
  const previousOverlayRebuildRef = useRef(overlayRebuildSignature);
  const internalIndicatorController = useMemo(
    () => showIndicatorPicker ? throttleIndicatorTicks(new IndicatorController(createBuiltinRegistry())) : null,
    [showIndicatorPicker],
  );
  const indicatorController = suppliedIndicatorController ?? internalIndicatorController;
  const removeIndicators = useCallback(() => {
    indicatorController?.clear();
    if (showFvg) onToggleFvg?.();
    if (showLevels) onToggleLevels?.();
    if (showStructure) onToggleStructure?.();
    setHiddenCustomIndicators(new Set());
    setContextMenu(null);
  }, [indicatorController, onToggleFvg, onToggleLevels, onToggleStructure, showFvg, showLevels, showStructure]);
  const chartTheme = useMemo(
    () => ({
      ...(isDark ? darkTheme : lightTheme),
      grid: 'transparent',
      up: isDark ? chartStyle.bullBodyDark : chartStyle.bullBodyLight,
      down: chartStyle.bear,
      volumeUp: 'rgba(107,114,128,0.16)',
      volumeDown: 'rgba(31,91,196,0.16)',
      fontFamily: chartStyle.fontFamily,
    }),
    [isDark],
  );
  const intervalWindowRef = useRef({ key: `${trade.id}:${timeframe}`, viewport: initialViewport });
  if (intervalWindowRef.current.key !== `${trade.id}:${timeframe}`) intervalWindowRef.current = { key: `${trade.id}:${timeframe}`, viewport: initialViewport };
  const intervalViewport = intervalWindowRef.current.viewport;
  const initialWindow = useMemo(
    () => {
      const standard = initialCandleWindow(candles, timeframe, trade, entryMs, exitMs, compactMode);
      if (!intervalViewport || !candles.length) return standard;
      const center = candleIndexAtOrAfter(candles, intervalViewport.centerMs / 1000);
      const radius = Math.max(160, Math.ceil(intervalViewport.span));
      // Keep both the requested historical view and the trade available. A
      // later explicit "Obchod" action must still be able to focus the trade.
      return { start: Math.min(standard.start, Math.max(0, center - radius)), end: Math.max(standard.end, Math.min(candles.length, center + radius + 1)) };
    },
    [candles, timeframe, trade, entryMs, exitMs, compactMode, intervalViewport],
  );
  const [candleWindow, setCandleWindow] = useState<CandleWindow>(initialWindow);
  const previousFirstCandleTimeRef = useRef<number | null>(candles[0]?.time ?? null);

  useEffect(() => {
    const previousFirst = previousFirstCandleTimeRef.current;
    const nextFirst = candles[0]?.time ?? null;
    previousFirstCandleTimeRef.current = nextFirst;
    // Replay dostává celou načtenou sérii, takže dotažená historie žádné okno
    // posouvat nemusí. Nové bary předá grafu setData v layout efektu níž.
    if (replayActive) return;
    if (previousFirst === null || nextFirst === null || nextFirst >= previousFirst) return;
    const visibleRange = apiRef.current?.controller.getChart().timeScale().getVisibleRange();
    if (visibleRange) pendingVisibleRangeRef.current = visibleRange;
    const prependedCount = candles.findIndex(candle => candle.time >= previousFirst);
    setCandleWindow(current => ({
      start: 0,
      end: Math.min(candles.length, current.end + Math.max(0, prependedCount)),
    }));
  }, [candles, replayActive]);

  const windowTimeframeRef = useRef(timeframe);
  useEffect(() => {
    // Review kreslí vždy celou sérii — okno kolem obchodu nepotřebuje.
    if (replayActive || reviewMode) return;
    const sameTimeframe = windowTimeframeRef.current === timeframe;
    windowTimeframeRef.current = timeframe;
    if (!sameTimeframe) {
      pendingVisibleRangeRef.current = null;
      expandingWindowRef.current = false;
      setCandleWindow(initialWindow);
      return;
    }
    if (pendingVisibleRangeRef.current) {
      setCandleWindow(current => renderableCandleWindow(current, initialWindow, candles.length));
      return;
    }
    expandingWindowRef.current = false;
    // LIVE: okno rozšířené zleva (pohled do historie) přežije obnovu dat —
    // jeho zúžení by změnilo klíč grafu a záběr by skočil zpět na kotvu.
    setCandleWindow(current => liveSeries && sameTimeframe
      ? { start: Math.min(current.start, initialWindow.start), end: initialWindow.end }
      : initialWindow);
  }, [candles.length, compactMode, initialWindow, liveSeries, replayActive, reviewMode, timeframe]);

  useEffect(() => () => {
    if (olderHistoryCheckFrameRef.current !== null) window.cancelAnimationFrame(olderHistoryCheckFrameRef.current);
    if (levelViewportTimerRef.current !== null) window.clearTimeout(levelViewportTimerRef.current);
    unsubscribeVisibleRangeSafely(rangeSubscriptionRef.current);
    unsubscribeCrosshairSafely(crosshairSubscriptionRef.current);
    exactCrosshairSyncCleanupRef.current?.();
    exactPointerClientRef.current = null;
    refreshExactCrosshairRef.current = null;
    protectedDrawingsUnsubscribeRef.current?.();
    drawingMagnetCleanupRef.current?.();
    drawingSelectionUnsubscribeRef.current?.();
    positionProgressUnsubscribeRef.current?.();
    if (magnetCrosshairFrameRef.current !== null) window.cancelAnimationFrame(magnetCrosshairFrameRef.current);
    magnetPendingSnapRef.current = null;
    magnetCrosshairUpdatingRef.current = false;
    releaseOverlayArtifacts(overlayArtifactsRef.current);
    overlayArtifactsRef.current = emptyOverlayArtifacts();
    if (priceWheelFrameRef.current !== null) window.cancelAnimationFrame(priceWheelFrameRef.current);
    if (replayViewportFrameRef.current !== null) window.cancelAnimationFrame(replayViewportFrameRef.current);
    if (replayStartAnimationFrameRef.current !== null) window.cancelAnimationFrame(replayStartAnimationFrameRef.current);
    if (replaySelectionRefreshFrameRef.current !== null) window.cancelAnimationFrame(replaySelectionRefreshFrameRef.current);
    replayViewportTargetRef.current = null;
    replayPriceRangeTargetRef.current = null;
    replaySelectionPointerRef.current = null;
    positionProgressPrimitiveRequestUpdateRef.current = null;
    positionProgressUnsubscribeRef.current = null;
    onChartApiReady?.(null);
  }, [onChartApiReady]);

  // Replay vykresluje celou odhalenou sérii. Virtualizaci renderu zvládne
  // Lightweight Charts sám; vlastní okno tu jen dublovalo výpočty, které se
  // musely trefit do stejného místa — a když se netrefily, graf odskočil.
  // Detail (`centeredTradeView`) taky dostane celou sérii: výchozí záběr
  // nového grafu u pravého okraje jinak spustil rozšíření okna a druhé
  // vytvoření grafu — obchod pak viditelně odskočil.
  const renderedCandleWindow = useMemo<CandleWindow>(
    () => replayActive || centeredTradeView || reviewMode
      ? { start: 0, end: candles.length }
      : renderableCandleWindow(liveSeries ? { start: candleWindow.start, end: candles.length } : candleWindow, initialWindow, candles.length),
    // The fallback's numeric bounds are stable across a tick; its array-derived
    // identity must not rebuild chart overlays on every live update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [candleWindow, candles.length, centeredTradeView, initialWindow.start, initialWindow.end, liveSeries, replayActive, reviewMode],
  );
  // Detail: nový graf se ukáže až s vycentrovaným záběrem.
  const [viewportSettled, setViewportSettled] = useState(!centeredTradeView);
  const onViewportSettledRef = useRef(onViewportSettled);
  onViewportSettledRef.current = onViewportSettled;
  useEffect(() => { onViewportSettledRef.current?.(viewportSettled); }, [viewportSettled]);
  const candlesRef = useRef(candles);
  candlesRef.current = candles;
  const renderedCandleWindowRef = useRef(renderedCandleWindow);
  renderedCandleWindowRef.current = renderedCandleWindow;

  const visibleCandles = useMemo(
    () => candleWindowSlice(candles, renderedCandleWindow),
    [candles, renderedCandleWindow],
  );

  const visibleCandlesRef = useRef(visibleCandles);
  visibleCandlesRef.current = visibleCandles;
  const timeframeRef = useRef(timeframe);
  timeframeRef.current = timeframe;
  // Order flow (Bubliny, Volume profil): LIVE graf ze služby (starší dny z archivu); deník, backtest a přehrávání
  // jen z archivu a jen do kurzoru — minuta pod kurzorem se ukáže, až je celá.
  const orderFlowMode: OrderFlowMode = orderFlow && !replayActive ? 'live' : orderFlow || orderFlowHistory ? 'history' : null;
  const orderFlowCutoffMs = replayActive && replayCursorTime != null ? (replayCursorTime + 60) * 1_000 : null;
  const [orderFlowNote, setOrderFlowNote] = useState<string | null>(null);
  useOrderFlowLayer({
    apiRef, apiEpoch: chartApiEpoch, mode: orderFlowMode, cutoffMs: orderFlowCutoffMs, onArchiveNote: setOrderFlowNote,
    settings: indicatorSettings, timeframe,
    // Na PC leží přes levý okraj grafu lišta kreslení (i ta společná z workspace) — přichycený profil začíná za ní.
    candlesRef: visibleCandlesRef, isDark, phone: phoneLayout, leftInset: phoneLayout ? 0 : 56,
  });
  // Replay candles are ordered. Search only the hovered timestamp instead
  // of copying every revealed bar at each tick. Keep live snapshots as before.
  const visibleCandleLookup = useMemo(() => {
    if (replayActive) return replayLegendLookup(visibleCandles);
    const lookup = new Map<number, { candle: MarketCandle; previousClose?: number }>();
    for (let index = 0; index < visibleCandles.length; index += 1) {
      lookup.set(visibleCandles[index].time, {
        candle: { ...visibleCandles[index] },
        previousClose: visibleCandles[index - 1]?.close,
      });
    }
    return lookup;
  }, [replayActive, visibleCandles]);
  const visibleCandleLookupRef = useRef(visibleCandleLookup);
  visibleCandleLookupRef.current = visibleCandleLookup;

  const handleManagedPositionPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (!replayActive || replaySelecting || managedPositionBoxes.length === 0) {
      setManagedPositionHover(null);
      return;
    }
    const api = apiRef.current;
    const root = chartRootRef.current;
    if (!api || !root) return;
    const chart = api.controller.getChart();
    const series = api.controller.getSeries();
    const timeScale = chart.timeScale();
    const rect = root.getBoundingClientRect();
    const pointerX = event.clientX - rect.left;
    const pointerY = event.clientY - rect.top;
    const latestLogical = Math.max(0, visibleCandles.length - 1);

    let hit: typeof managedPositionHover = null;
    for (const box of [...managedPositionBoxes].reverse()) {
      const pendingOffset = chartSettings.trading.pendingBoxAnchor === 'next' ? -1 : chartSettings.trading.pendingBoxAnchor === 'current' ? 0 : 1;
      const startX = box.state === 'pending'
        ? timeScale.logicalToCoordinate((latestLogical - pendingOffset) as Logical)
        : timeScale.timeToCoordinate(box.startTime as UTCTimestamp);
      const terminalX = box.state === 'pending'
        ? timeScale.logicalToCoordinate((latestLogical + PENDING_POSITION_BOX_BARS - pendingOffset) as Logical)
        : box.terminalTime === null
        ? timeScale.logicalToCoordinate((latestLogical + 5) as Logical)
        : timeScale.timeToCoordinate(box.terminalTime as UTCTimestamp);
      const entryY = series.priceToCoordinate(box.entryPrice);
      const targetY = series.priceToCoordinate(box.targetPrice);
      const stopY = series.priceToCoordinate(box.stopPrice);
      if (entryY === null || targetY === null || stopY === null) continue;
      const left = startX ?? (box.startTime <= (visibleCandles[0]?.time ?? box.startTime) ? 0 : null);
      const right = terminalX ?? (box.terminalTime !== null && box.terminalTime >= (visibleCandles.at(-1)?.time ?? box.terminalTime)
        ? rect.width - chart.priceScale('right').width()
        : null);
      if (left === null || right === null) continue;
      const hovered = pointerX >= Math.min(left, right) - 3
        && pointerX <= Math.max(left, right) + 3
        && pointerY >= Math.min(entryY, targetY, stopY) - 3
        && pointerY <= Math.max(entryY, targetY, stopY) + 3;
      if (!hovered) continue;
      hit = {
        box,
        boxLeft: Math.min(left, right),
        boxRight: Math.max(left, right),
        entryY,
        targetY,
        stopY,
        plotWidth: rect.width - chart.priceScale('right').width(),
      };
      break;
    }

    if (!hit) {
      setManagedPositionHover(null);
      return;
    }
    setManagedPositionHover(current => current?.box.id === hit.box.id
      && Math.abs(current.boxLeft - hit.boxLeft) < 1
      && Math.abs(current.boxRight - hit.boxRight) < 1
      && Math.abs(current.entryY - hit.entryY) < 1
      && Math.abs(current.targetY - hit.targetY) < 1
      && Math.abs(current.stopY - hit.stopY) < 1
      ? current
      : hit);
  }, [chartSettings.trading.pendingBoxAnchor, managedPositionBoxes, replayActive, replaySelecting, visibleCandles]);
  // Levely jsou jediný indikátor bez inkrementálního akumulátoru — jeden
  // výpočet projde až 12 000 barů (~3–10 ms). Za přehrávání se proto počítají
  // nejvýš 4× za sekundu: úrovně se mění jen průlomem extrému nebo novou
  // session, takže čtvrtsekundové zpoždění není vidět, ale tik kurzoru
  // přestane platit plný průchod v každém panelu. Mimo replay se epoch bumpá
  // synchronně a chování je stejné jako dřív.
  const levelsEpoch = useThrottledEpoch(candles, replayActive && visibleLevels, REPLAY_LEVELS_THROTTLE_MS);
  const levelsContext = indicatorContextWindow(candles, replayActive ? null : levelViewport, LEVEL_CONTEXT_BARS[nearestBuiltinTimeframe(timeframe)], renderedCandleWindow.end);
  const liquidityLevelsForView = useMemo(
    () => {
      if (!visibleLevels) return EMPTY_LIQUIDITY_LEVELS;
      const source = candlesRef.current;
      const context = replayActive ? indicatorContextWindow(source, null, LEVEL_CONTEXT_BARS[nearestBuiltinTimeframe(timeframe)], renderedCandleWindowRef.current.end) : levelsContext;
      return calculateLiquidityLevels(candleWindowSlice(source, context), indicatorSettings.levels);
    },
    // Mimo replay řídí přepočet přímo identita candles (jako dřív); za
    // přehrávání ho přebírá škrcená epocha a data se čtou z refů.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [replayActive ? levelsEpoch : candles, replayActive ? null : levelsContext.start, replayActive ? null : levelsContext.end, indicatorSettings.levels, timeframe, visibleLevels],
  );
  // VWAP a pásma mimo přehrávání přes všechna načtená data (do konce okna), ne
  // jen kolem záběru: po rychlém posunu doprava je čára vidět hned, bez
  // čekání na přepočet levelů. Levely „aktuálního dne“ se dál řídí záběrem.
  // Navazuje na předchozí výpočet (nová svíčka = přepočet jen posledního dne).
  const fullVwapStateRef = useRef<SessionVwapState | null>(null);
  const fullVwap = useMemo(() => {
    if (!visibleLevels || !indicatorSettings.levels.showVwap || replayActive) { fullVwapStateRef.current = null; return null; }
    const next = updateSessionVwap(fullVwapStateRef.current, candleWindowSlice(candles, { start: 0, end: renderedCandleWindow.end }), indicatorSettings.levels);
    fullVwapStateRef.current = next;
    return next.bands;
  }, [candles, indicatorSettings.levels, renderedCandleWindow.end, replayActive, visibleLevels]);
  const liquidityLevels = useMemo(
    () => (fullVwap ? { ...liquidityLevelsForView, ...fullVwap } : liquidityLevelsForView),
    [fullVwap, liquidityLevelsForView],
  );
  const liquidityLevelsRef = useRef(liquidityLevels);
  liquidityLevelsRef.current = liquidityLevels;
  const fvgAccumulatorRef = useRef<FairValueGapAccumulator | null>(null);
  const verifiedFvgRef = useRef<VerifiedFvgState | null>(null);
  // Vstup posledního výpočtu FVG (dokončená data) — k němu se kreslí tvořící se bar.
  const fvgInputRef = useRef<MarketCandle[]>([]);
  // Konec řady grafu za daty (živá svíčka, přehrávaná svíčka), jen pro kreslení FVG.
  const fvgFormingBarsRef = useRef<MarketCandle[]>([]);
  const fvgs = useMemo(() => {
    if (!visibleFvg) {
      fvgAccumulatorRef.current = null;
      verifiedFvgRef.current = null;
      fvgInputRef.current = [];
      return [];
    }
    if (replayActive) {
      const replayContextStart = Math.max(0, renderedCandleWindow.start - 600);
      const input = candleWindowSlice(candles, { start: replayContextStart, end: renderedCandleWindow.end });
      const verified = updateVerifiedFvg(verifiedFvgRef.current, input);
      verifiedFvgRef.current = verified;
      const next = verified.state;
      fvgAccumulatorRef.current = next;
      fvgInputRef.current = input;
      return next.gaps;
    }
    // Every loaded historical bar contributes, including Daily/Weekly history
    // far before the journal entry. Cached prefixes are validated row by row.
    const input = candleWindowSlice(candles, { start: 0, end: renderedCandleWindow.end });
    const verified = updateVerifiedFvg(verifiedFvgRef.current, input);
    verifiedFvgRef.current = verified;
    const next = verified.state;
    fvgAccumulatorRef.current = next;
    fvgInputRef.current = input;
    return next.gaps;
  }, [candles, renderedCandleWindow.end, renderedCandleWindow.start, replayActive, visibleFvg]);
  // HTF FVG ze všech načtených svíček až po konec vykresleného okna (v replayi
  // jen odkryté) — vyšší svíčka potřebuje víc kontextu než okno běžných FVG.
  const htfInputLastRef = useRef<MarketCandle | undefined>(undefined);
  const htfFvgs = useMemo((): HtfFairValueGap[] => {
    if (!visibleHtfFvg) {
      htfInputLastRef.current = undefined;
      return [];
    }
    const input = candleWindowSlice(candles, { start: 0, end: renderedCandleWindow.end });
    const last = input.at(-1);
    htfInputLastRef.current = last;
    // Svíčka grafu nad 1m je v replayi hotová až s kurzorem na její poslední minutě.
    const lastClosed = htfLastCandleClosed({
      lastTime: last?.time, chartTimeframe: timeframe, replayActive, replayCursorTime, nowSeconds: Date.now() / 1_000,
    });
    return calculateHtfFairValueGaps(input, timeframe, indicatorSettings.fvg.htfTimeframe, lastClosed);
  }, [candles, indicatorSettings.fvg.htfTimeframe, renderedCandleWindow.end, replayActive, replayCursorTime, timeframe, visibleHtfFvg]);
  const htfFvgsRef = useRef(htfFvgs);
  htfFvgsRef.current = htfFvgs;
  const marketStructureAccumulatorRef = useRef<MarketStructureAccumulator | null>(null);
  const verifiedStructureRef = useRef<VerifiedStructureState | null>(null);
  // Vstup posledního výpočtu struktury (data) — k němu se počítá tvořící se bar.
  const structureInputRef = useRef<MarketCandle[]>([]);
  const structureFormingBarsRef = useRef<MarketCandle[]>([]);
  const structureEvents = useMemo(() => {
    if (!visibleStructure) {
      marketStructureAccumulatorRef.current = null;
      verifiedStructureRef.current = null;
      structureInputRef.current = [];
      return [];
    }
    const firstRenderedTime = visibleCandles[0]?.time ?? Number.NEGATIVE_INFINITY;
    const contextStart = Math.max(0, renderedCandleWindow.start - STRUCTURE_CONTEXT_BARS);
    const input = candleWindowSlice(candles, { start: contextStart, end: renderedCandleWindow.end });
    const verified = updateVerifiedStructure(verifiedStructureRef.current, input);
    verifiedStructureRef.current = verified;
    const next = verified.state;
    marketStructureAccumulatorRef.current = next;
    structureInputRef.current = input;
    return next.events
      .filter(event => event.breakTime >= firstRenderedTime);
  }, [candles, renderedCandleWindow.end, renderedCandleWindow.start, visibleCandles, visibleStructure]);
  const entryStructureEvents = useMemo(() => {
    if (!showEntryStructure) return [];
    const from = Math.floor(entryMs / 1000) - 200 * 60;
    const to = Math.floor(Math.max(entryMs, exitMs) / 1000) + 30 * 60;
    return calculateMarketStructure(rawCandles)
      .filter(event => event.breakTime >= from && event.pivotTime <= to);
  }, [entryMs, exitMs, rawCandles, showEntryStructure]);
  const entryFvg = useMemo(() => {
    if (!showEntryFvg) return null;
    const entryMappedToFvg = trade.entryMap?.entryFvg === true
      || trade.ltfConfluence?.some(tag => /entry.*fvg/i.test(tag));
    const entryUnix = Math.floor(entryMs / 1000);
    const direction = String(trade.direction).toLowerCase() === 'long' ? 'long' : 'short';
    if (entryMappedToFvg) {
      return findEntryFairValueGap(
        findFairValueGaps(rawCandles.filter(candle => candle.time >= entryUnix - 8 * 3600 && candle.time <= entryUnix)),
        entryUnix,
        Number(trade.entryPrice),
        direction,
      );
    }
    // Bez tagu automaticky: nevyplněný FVG z posledního dne, na jehož hraně
    // (±1 tick) leží první plnění. Jen se zapnutým FVG — jinak by se zóna
    // objevovala i tomu, kdo FVG nechce.
    if (!visibleFvg) return null;
    const firstEntry = trade.executionHistory?.fills.filter(fill => fill.role === 'entry').sort((a, b) => a.at - b.at)[0];
    return findEntryEdgeFairValueGap(rawCandles, firstEntry ? Math.floor(firstEntry.at / 1000) : entryUnix,
      firstEntry?.price ?? Number(trade.entryPrice), direction);
  }, [rawCandles, entryMs, showEntryFvg, trade, visibleFvg]);
  const displayedEntryFvg = useMemo(() => {
    if (!entryFvg) return null;
    // Od vzniku FVG (i den starého) — vyplnění po vstupu se tak kreslí správně.
    const from = Math.min(Math.floor(entryMs / 1000) - 8 * 3600, entryFvg.startTime - 5 * 60);
    return findFairValueGaps(rawCandles.filter(candle => candle.time >= from))
      .find(gap => gap.startTime === entryFvg.startTime) ?? entryFvg;
  }, [entryFvg, entryMs, rawCandles]);
  const entryStructure = useMemo(() => {
    const mappedType = String(trade.entryMap?.structureType || '').toUpperCase();
    const tagType = trade.ltfConfluence?.find(tag => /^(choch|bos)\b/i.test(tag));
    const desiredType = mappedType === 'CHOCH' || /^choch\b/i.test(tagType || '')
      ? 'CHoCH'
      : mappedType === 'BOS' || /^bos\b/i.test(tagType || '')
        ? 'BOS'
        : null;
    if (!desiredType) return null;
    return findEntryStructureEvent(
      entryStructureEvents,
      Math.floor(entryMs / 1000),
      String(trade.direction).toLowerCase() === 'long' ? 'long' : 'short',
      desiredType,
    );
  }, [entryStructureEvents, entryMs, trade]);
  const deriveRenderedFvgs = (gaps: FairValueGap[], forming: readonly MarketCandle[], htfGaps: readonly HtfFairValueGap[]) => {
    const firstRenderedTime = visibleCandles[0]?.time ?? Number.NEGATIVE_INFINITY;
    const activeFvgLimit = Math.max(1, Math.min(30, Number(indicatorSettings.fvg.maxCount) || 1));
    const lastCandleTime = candles.at(-1)?.time;
    // Posledních N od aktuální svíčky, ať je graf posunutý kamkoli (stejně
    // jako BOS/CHoCH). V detailu mimo přehrávání „posledních“ k výstupu
    // obchodu, v přehrávání data končí kurzorem. Posun grafu nic nepřepočítává.
    const anchorTime = centeredTradeView && !replayActive ? Math.floor(exitMs / 1000) + 30 * 60 : Number.POSITIVE_INFINITY;
    const drawn = [
      ...(visibleFvg
        ? gaps
          // The primitive already displays at most twice the configured
          // active count. Trim before deriving forming times so a replay step
          // does not remap thousands of historical, off-screen gaps.
          .filter(gap => gap.endTime >= firstRenderedTime && gap.startTime <= anchorTime)
          .slice(-activeFvgLimit * 2)
          .filter(gap => gap.startTime !== displayedEntryFvg?.startTime)
          .map(gap => ({ gap, isEntry: false }))
        : []),
      ...(showEntryFvg && displayedEntryFvg ? [{ gap: displayedEntryFvg, isEntry: true }] : []),
    ];
    const formingTimes = lastCandleTime === undefined ? [] : forming.map(bar => bar.time).filter(time => time > lastCandleTime);
    const rendered = drawn.map(item => {
      // FVG z baru za daty grafu: prostřední svíčka je bar před ním (poslední
      // v datech, nebo předchozí připsaný).
      if (lastCandleTime !== undefined && item.gap.startTime > lastCandleTime) {
        const index = formingTimes.indexOf(item.gap.startTime);
        return { ...item, formingTime: index > 0 ? formingTimes[index - 1] : lastCandleTime };
      }
      const confirmationIndex = nearestCandleIndex(candles, item.gap.startTime);
      return {
        ...item,
        formingTime: candles[Math.max(0, confirmationIndex - 1)]?.time,
      };
    }).filter((item): item is typeof item & { formingTime: number } => item.formingTime !== undefined);
    const htfLimit = Math.max(1, Math.min(20, Number(indicatorSettings.fvg.htfMaxCount) || 1));
    // Jako Pine: nejvýš 2× Max HTF zón (aktivní i ukončené); kreslí se od prostřední vyšší svíčky.
    const htf = (visibleHtfFvg ? htfGaps : [])
      .filter(gap => gap.endTime >= firstRenderedTime && gap.drawFrom <= anchorTime)
      .slice(-htfLimit * 2)
      .map(gap => ({ gap, isEntry: false, formingTime: gap.drawFrom }));
    return {
      regular: rendered.filter(item => !item.isEntry),
      entry: rendered.filter(item => item.isEntry),
      htf,
    };
  };
  const deriveRenderedFvgsRef = useRef(deriveRenderedFvgs);
  deriveRenderedFvgsRef.current = deriveRenderedFvgs;
  const renderedFvgs = useMemo(() => {
    // Konec řady čte přímo z grafu (vůči novým datům) — uložený patří k
    // předchozím datům a před `setData` by kreslení ukázalo jiný stav.
    const lastData = fvgInputRef.current.at(-1) ?? htfInputLastRef.current;
    const forming = visibleFvg || visibleHtfFvg ? chartTailAfterData(apiRef.current?.controller.getBars() ?? [], lastData) : [];
    fvgFormingBarsRef.current = forming;
    return deriveRenderedFvgs(
      fairValueGapsWithFormingBars(fvgAccumulatorRef.current, fvgInputRef.current, forming),
      forming,
      htfFairValueGapsWithFormingBars(htfFvgs, htfInputLastRef.current?.time, forming),
    );
  },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [candles, centeredTradeView, displayedEntryFvg, exitMs, fvgs, htfFvgs, indicatorSettings.fvg.htfMaxCount, indicatorSettings.fvg.maxCount, replayActive, showEntryFvg, visibleCandles, visibleFvg, visibleHtfFvg]);
  // Do kreslení jen při novém výpočtu: jiný render (rodič, hodiny) nesmí
  // přepsat novější stav z posluchače řady starým (problikávání).
  const renderedFvgsRef = useRef(renderedFvgs);
  const renderedFvgsMemoRef = useRef(renderedFvgs);
  if (renderedFvgsMemoRef.current !== renderedFvgs) {
    renderedFvgsMemoRef.current = renderedFvgs;
    renderedFvgsRef.current = renderedFvgs;
  }

  // FVG živě jako v TradingView: tvořící se bar grafu (živá svíčka přes
  // `updateBar`, přehrávaná svíčka) se bere do výpočtu hned, ne až po
  // uzavření. Jen kreslení — data grafu, magnet ani nic uloženého ho nevidí.
  useEffect(() => {
    const api = apiRef.current;
    if (!api || (!visibleFvg && !visibleHtfFvg)) {
      fvgFormingBarsRef.current = [];
      return;
    }
    const controller = api.controller;
    const series = controller.getSeries() as ISeriesApi<'Candlestick'>;
    const onDataChanged = () => {
      const input = fvgInputRef.current;
      // Celý konec řady od posledního baru dat, ne jen poslední bar: na
      // přelomu minuty graf drží dokončenou živou svíčku, kterou data ještě
      // neznají — bez ní by zaplnění z ní do obnovy dat zmizelo a zase se
      // vrátilo (problikávání).
      const forming = chartTailAfterData(controller.getBars(), input.at(-1) ?? htfInputLastRef.current);
      if (sameCandles(fvgFormingBarsRef.current, forming)) return;
      fvgFormingBarsRef.current = forming;
      const next = deriveRenderedFvgsRef.current(
        fairValueGapsWithFormingBars(fvgAccumulatorRef.current, input, forming),
        forming,
        htfFairValueGapsWithFormingBars(htfFvgsRef.current, htfInputLastRef.current?.time, forming),
      );
      if (sameRenderedFvgSnapshot(renderedFvgsRef.current, next)) return;
      renderedFvgsRef.current = next;
      fvgPrimitiveRequestUpdateRef.current?.();
    };
    series.subscribeDataChanged(onDataChanged);
    onDataChanged();
    return () => {
      try { series.unsubscribeDataChanged(onDataChanged); } catch { /* graf už zmizel */ }
      fvgFormingBarsRef.current = [];
    };
  }, [chartApiEpoch, visibleFvg, visibleHtfFvg]);
  // Zlomy ze struktury dat a z konce řady grafu (tvořící se svíčka) → co se kreslí.
  const deriveStructureOverlay = (forming: readonly MarketCandle[]) => {
    const style = indicatorSettings.structure;
    const shown = (event: MarketStructureEvent) => (event.type === 'BOS' && style.showBos) || (event.type === 'CHoCH' && style.showChoch);
    // Jen posledních N (jako FVG). V detailu mimo přehrávání „posledních“
    // k výstupu obchodu — jinak by u obchodu, po kterém trh ještě dlouho
    // běžel, vypadly právě události kolem obchodu. V přehrávání do kurzoru.
    const limit = Math.max(1, Math.min(50, Number(style.maxCount) || 10));
    const anchorTime = centeredTradeView && !replayActive ? Math.floor(exitMs / 1000) + 30 * 60 : Number.POSITIVE_INFINITY;
    const firstRenderedTime = visibleCandles[0]?.time ?? Number.NEGATIVE_INFINITY;
    const withForming = visibleStructure && forming.length
      ? marketStructureWithFormingBars(marketStructureAccumulatorRef.current, structureInputRef.current, forming)
        .filter(event => event.breakTime >= firstRenderedTime)
      : structureEvents;
    const regular = visibleStructure
      ? withForming.filter(event => shown(event) && event.breakTime <= anchorTime).slice(-limit)
      : [];
    const events = uniqueStructureEvents([
      ...regular,
      ...(showEntryStructure && entryStructure ? [entryStructure] : []),
    ]).filter(shown);
    return events.map(event => ({
      event,
      midpoint: nearestCandleTime(
        visibleCandles,
        Math.floor((event.pivotTime + event.breakTime) / 2),
      ),
    }));
  };
  const deriveStructureOverlayRef = useRef(deriveStructureOverlay);
  deriveStructureOverlayRef.current = deriveStructureOverlay;
  const structureOverlayEvents = useMemo(() => {
    // Konec řady čte přímo z grafu (vůči novým datům), stejně jako FVG.
    const forming = visibleStructure ? chartTailAfterData(apiRef.current?.controller.getBars() ?? [], structureInputRef.current.at(-1)) : [];
    structureFormingBarsRef.current = forming;
    return deriveStructureOverlay(forming);
  },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [centeredTradeView, entryStructure, exitMs, indicatorSettings.structure, replayActive, showEntryStructure, structureEvents, visibleCandles, visibleStructure]);
  // Do kreslení jen při novém výpočtu: jiný render nesmí přepsat novější
  // stav z posluchače řady (zlom z tvořící se svíčky) starým.
  const structureOverlayEventsRef = useRef(structureOverlayEvents);
  const structureOverlayMemoRef = useRef(structureOverlayEvents);
  if (structureOverlayMemoRef.current !== structureOverlayEvents) {
    structureOverlayMemoRef.current = structureOverlayEvents;
    structureOverlayEventsRef.current = structureOverlayEvents;
  }
  /** Mimo přehrávání jsou čáry BoS/CHoCH kresby grafu — srovnat je na aktuální zlomy. */
  // Čáry, které se nepřidaly, protože uživatel zrovna kreslí.
  const structureSyncDeferredRef = useRef(false);
  const syncStructureLines = () => {
    const engine = apiRef.current?.drawing?.engine;
    if (!engine) return;
    const { changed, deferred } = syncStructureDrawings(engine, structureOverlayEventsRef.current, indicatorSettingsRef.current.structure);
    structureSyncDeferredRef.current = deferred;
    if (!changed) return;
    // Nové generované čáry chránit stejně jako ty z `handleReady`.
    protectedDrawingsUnsubscribeRef.current?.();
    protectedDrawingsUnsubscribeRef.current = protectGeneratedDrawings(engine);
  };
  const syncStructureLinesRef = useRef(syncStructureLines);
  syncStructureLinesRef.current = syncStructureLines;
  // Odložené čáry doplnit, jakmile uživatel nástroj dokreslí nebo zruší.
  useEffect(() => {
    const engine = apiRef.current?.drawing?.engine;
    if (!engine || replayActive) return;
    return engine.onChange(() => {
      if (!structureSyncDeferredRef.current || engine.getActiveTool() !== null || engine.getDraft() !== null) return;
      structureSyncDeferredRef.current = false;
      syncStructureLinesRef.current();
    });
  }, [chartApiEpoch, replayActive]);
  // Graf se při toggle indikátoru ani LIVE změně timeframe znovu nestaví,
  // takže generované čáry BoS/CHoCH srovnává tento cílený sync.
  useEffect(() => {
    if (replayActive) return;
    syncStructureLinesRef.current();
  }, [chartApiEpoch, replayActive, structureOverlayEvents]);
  // BoS/CHoCH živě jako FVG: zlom z tvořící se svíčky (živá přes `updateBar`,
  // přehrávaná) se ukáže hned, jak je zavření za pivotem, a zmizí, když se
  // cena vrátí. Jen kreslení — data, mapa vstupu ani magnet ho nevidí.
  useEffect(() => {
    const api = apiRef.current;
    if (!api || !visibleStructure) {
      structureFormingBarsRef.current = [];
      return;
    }
    const controller = api.controller;
    const series = controller.getSeries() as ISeriesApi<'Candlestick'>;
    const onDataChanged = () => {
      const forming = chartTailAfterData(controller.getBars(), structureInputRef.current.at(-1));
      if (sameCandles(structureFormingBarsRef.current, forming)) return;
      structureFormingBarsRef.current = forming;
      const next = deriveStructureOverlayRef.current(forming);
      if (sameRenderedStructure(structureOverlayEventsRef.current, next)) return;
      structureOverlayEventsRef.current = next;
      if (!replayActive) syncStructureLinesRef.current();
      structurePrimitiveRequestUpdateRef.current?.();
    };
    series.subscribeDataChanged(onDataChanged);
    onDataChanged();
    return () => {
      try { series.unsubscribeDataChanged(onDataChanged); } catch { /* graf už zmizel */ }
      structureFormingBarsRef.current = [];
    };
  }, [chartApiEpoch, liveSeries, replayActive, visibleStructure]);
  const drawingMagnetSourcesRef = useRef<DrawingMagnetSources>({ candles: [] });
  const magnetLevelStyle = indicatorSettings.levels;
  const magnetLastCandleTime = visibleCandles.at(-1)?.time ?? 0;
  drawingMagnetSourcesRef.current = {
    candles: visibleCandles,
    indicatorSeries: visibleLevels && magnetLevelStyle.showVwap
      ? [
        liquidityLevels.vwap,
        ...(magnetLevelStyle.showDeviations ? [
          liquidityLevels.upper1,
          liquidityLevels.lower1,
          liquidityLevels.upper2,
          liquidityLevels.lower2,
        ] : []),
      ]
      : [],
    indicatorSegments: [
      ...(visibleLevels ? liquidityLevels.levels.map(level => ({
        startTime: level.startTime,
        endTime: magnetLastCandleTime,
        price: level.price,
      })) : []),
      ...(visibleFvg ? fvgs.flatMap(gap => [
        { startTime: gap.startTime, endTime: gap.endTime, price: gap.top },
        { startTime: gap.startTime, endTime: gap.endTime, price: gap.bottom },
      ]) : []),
      ...(visibleStructure ? structureEvents.map(event => ({
        startTime: event.pivotTime,
        endTime: event.breakTime,
        price: event.price,
      })) : []),
    ],
  };
  const nonReplayBars = useMemo(
    () => replayActive ? [] : visibleCandles.map(candleKitBar),
    [replayActive, visibleCandles],
  );
  const replayDataSeedRef = useRef<{ key: string; bars: CandleKitBar[] } | null>(null);
  const replayDataKey = `${trade.id}:${timeframe}`;
  if (!replayActive) {
    replayDataSeedRef.current = null;
  } else {
    // ChartView observes the data array by identity and calls setData whenever
    // that identity changes. Prepending older source data must not create a new
    // seed: the time-anchored replay window still contains the same bars. Real
    // window shifts are handled synchronously against the controller below.
    replayDataSeedRef.current = retainReplayChartDataSeed(
      replayDataSeedRef.current,
      replayDataKey,
      () => visibleCandles.map(candleKitBar),
    );
  }
  // Detail: ChartView si při startu přehrávání nesmí data dosadit znovu sám
  // (ve vlastním efektu, až po nastavení záběru) — knihovna by při tom držela
  // pravý okraj a záběr na snímek odskočil. Dostává dál poslední plná data
  // a zkrácenou sérii grafu předá replay efekt níž, rovnou i se záběrem.
  const lastFullBarsRef = useRef<{ key: string; bars: CandleKitBar[] } | null>(null);
  if (!replayActive) lastFullBarsRef.current = { key: replayDataKey, bars: nonReplayBars };
  const frozenFullBars = centeredTradeView && lastFullBarsRef.current?.key === replayDataKey && lastFullBarsRef.current.bars.length
    ? lastFullBarsRef.current.bars : null;
  const chartBars = replayActive ? frozenFullBars ?? replayDataSeedRef.current?.bars ?? [] : nonReplayBars;

  // Obnova dat (nová svíčka ze souboru, živý graf dne) nesmí posunout záběr.
  // ChartView dosadí data `setData` ve svém efektu a knihovna při tom drží
  // odsazení od POSLEDNÍHO baru — když na konci bar přibude nebo ubude, celý
  // záběr poskočí. Kotva v čase + zlomkový logický offset drží tutéž
  // svíčku na stejném pixelu i po prependu. Replay má vlastní správu záběru.
  const pendingDataViewportRef = useRef<AnchoredChartViewport | null>(null);
  const restoredViewportApiRef = useRef<ChartViewApi | null>(null);
  const viewportInputKeyRef = useRef(`${trade.id}:${timeframe}:${replayActive}`);
  // Read the old chart before React gives the replacement data to ChartView.
  // An after-commit snapshot can already contain shifted logical indices.
  const beforeDataViewport = useMemo(() => {
    const key = `${trade.id}:${timeframe}:${replayActive}`;
    const same = viewportInputKeyRef.current === key;
    viewportInputKeyRef.current = key;
    if (!same || replayActive) { pendingDataViewportRef.current = null; return null; }
    // A prepend can cause several intermediate window renders. Preserve the
    // first pre-update snapshot until it has actually been restored.
    return pendingDataViewportRef.current ?? captureChartViewport(apiRef.current);
  // Snapshot must run before each new data identity, before ChartView effects.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartBars, replayActive, timeframe, trade.id]);
  useLayoutEffect(() => { pendingDataViewportRef.current = beforeDataViewport; }, [beforeDataViewport]);
  // Window expansion updates data in the existing chart. It no longer causes
  // an onReady callback, so release its reentrancy guard after that commit.
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => { expandingWindowRef.current = false; });
    return () => window.cancelAnimationFrame(frame);
  }, [chartBars]);
  useEffect(() => {
    const saved = beforeDataViewport;
    if (!saved || replayActive) return;
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => {
        const api = apiRef.current;
        if (pendingDataViewportRef.current !== saved || !restoreChartViewport(api, saved)) return;
        restoredViewportApiRef.current = api;
        pendingDataViewportRef.current = null;
        pendingVisibleRangeRef.current = null;
      });
    });
    return () => { window.cancelAnimationFrame(first); if (second) window.cancelAnimationFrame(second); };
  }, [beforeDataViewport, replayActive]);
  const appliedIntervalViewportRef = useRef<AnchoredChartViewport | null>(null);
  useEffect(() => {
    if (!initialViewport || appliedIntervalViewportRef.current === initialViewport || replayActive) return;
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => {
        if (appliedIntervalViewportRef.current === initialViewport || !restoreChartViewport(apiRef.current, initialViewport, true)) return;
        appliedIntervalViewportRef.current = initialViewport;
        pendingDataViewportRef.current = null;
        pendingVisibleRangeRef.current = null;
        onInitialViewportRestored?.();
      });
    });
    return () => { window.cancelAnimationFrame(first); if (second) window.cancelAnimationFrame(second); };
  }, [chartBars, initialViewport, onInitialViewportRestored, replayActive]);

  useLayoutEffect(() => {
    if (!replayActive || visibleCandles.length === 0) return;
    const controller = apiRef.current?.controller;
    if (!controller) return;

    let chart: IChartApi;
    let viewportBeforeUpdate: { from: number; to: number } | null;
    let actualViewportBeforeUpdate: { from: number; to: number } | null;
    let visiblePriceRange: { from: number; to: number } | null;
    let shownPriceRange: { from: number; to: number } | null = null;
    try {
      chart = controller.getChart();
      const timeScale = chart.timeScale();
      const priceScale = chart.priceScale('right');
      actualViewportBeforeUpdate = timeScale.getVisibleLogicalRange();
      try { shownPriceRange = priceScale.getVisibleRange(); } catch { shownPriceRange = null; }
      viewportBeforeUpdate = replayViewportTargetRef.current ?? actualViewportBeforeUpdate;
      visiblePriceRange = priceScale.options().autoScale === false
        ? priceScale.getVisibleRange()
        : null;
    } catch {
      // Ignore a final React effect from an already disposed ChartView. The
      // replacement controller will receive the current bars through setData.
      return;
    }
    const priceRangeBeforeUpdate = visiblePriceRange
      ? { from: visiblePriceRange.from, to: visiblePriceRange.to }
      : null;
    replayPriceRangeTargetRef.current = priceRangeBeforeUpdate;

    const controllerBars = controller.getBars();
    const controllerBarCountBeforeUpdate = controllerBars.length;
    const firstControllerTime = controllerBars[0]?.ts;
    const lastControllerTime = controllerBars.at(-1)?.ts;
    const firstVisibleTime = visibleCandles[0]?.time * 1000;
    const lastVisibleTime = visibleCandles.at(-1)!.time * 1000;

    // `updateBar` umí jen přepsat nebo přidat nejnovější bar. Kompletní data
    // proto graf dostane jen ve dvou případech: když se zepředu dotáhla starší
    // historie, nebo když replay kurzor couvl a bary zezadu ubyly.
    const requiresDataReplacement = firstControllerTime !== undefined
      && (firstControllerTime !== firstVisibleTime
        || (lastControllerTime !== undefined && lastControllerTime > lastVisibleTime));
    if (requiresDataReplacement) {
      // Skok kurzoru ZPĚT (nový Bar Replay start, Go To do minulosti) versus
      // dotažení starší historie zepředu — dva různé důvody výměny dat se
      // dvěma různými viewporty: skok ukotvuje na kurzor, prepend drží místo.
      const backwardJump = lastControllerTime !== undefined && lastControllerTime > lastVisibleTime;
      // Viewport obnovujeme přes LOGICKÉ indexy, ne přes časy. setVisibleRange
      // vyžaduje, aby hraniční čas padl na existující bar; časová osa je ale
      // děravá (víkendy, pauzy), takže si knihovna rozsah upravila po svém —
      // jednou o hodiny doleva, jindy rovnou na poslední svíčku. Posun přitom
      // známe přesně: o kolik barů přibylo před dosavadní první bar.
      const prependedBarCount = !backwardJump && firstControllerTime > firstVisibleTime
        ? candleIndexAtOrAfter(visibleCandles, firstControllerTime / 1000)
        : 0;

      controller.setData(visibleCandles.map(candleKitBar));

      if (backwardJump) {
        // Krok zpět (šipka doleva, pár svíček): graf se posune o svíčku zpět
        // stejně jako krokem dopředu, cena zůstává. Nový start replaye dál
        // ukotvuje pohled níž.
        const removedBars = controllerBarCountBeforeUpdate - visibleCandles.length;
        if (!replayStartTransitionRef.current && removedBars > 0 && removedBars <= 30 && actualViewportBeforeUpdate) {
          chart.timeScale().setVisibleLogicalRange(replayViewportAfterStepBack(
            actualViewportBeforeUpdate,
            controllerBarCountBeforeUpdate,
            visibleCandles.length,
          ));
          if (priceRangeBeforeUpdate) {
            const stepPriceScale = chart.priceScale('right');
            stepPriceScale.setAutoScale(false);
            stepPriceScale.setVisibleRange(priceRangeBeforeUpdate);
          }
          pendingVisibleRangeRef.current = null;
          expandingWindowRef.current = false;
          replayViewportTargetRef.current = null;
          replayPriceRangeTargetRef.current = null;
          chartRootRef.current?.setAttribute('data-replay-update-mode', 'step-back');
          return;
        }
        // Po výběru nového startu doplují VŠECHNY panely na kurzor ukotvený
        // vpravo — stejný cílový pohled jako „Reset chart view" (autoscale
        // ceny + výchozí šířka), stejnou animací jako střih na kliknutém
        // panelu. Dřív se obnovil starý viewport, takže ostatní panely
        // zůstaly koukat do budoucnosti, která už v datech nebyla.
        const newestLogicalIndex = visibleCandles.length - 1;
        const transition = replayStartTransitionRef.current;
        replayStartTransitionRef.current = null;
        const replayBars = compactMode ? 90 : 130;
        const centeredSpan = actualViewportBeforeUpdate ? actualViewportBeforeUpdate.to - actualViewportBeforeUpdate.from : replayBars;
        const keepView = centeredTradeView && actualViewportBeforeUpdate
          && newestLogicalIndex >= actualViewportBeforeUpdate.from && newestLogicalIndex <= actualViewportBeforeUpdate.to;
        const targetRange = centeredTradeView
          // Detail: graf zůstává stát (obchod uprostřed); kurzor mimo záběr se vycentruje.
          ? keepView ? actualViewportBeforeUpdate! : { from: newestLogicalIndex - centeredSpan / 2, to: newestLogicalIndex + centeredSpan / 2 }
          : transition
            ? { from: newestLogicalIndex + 6 - transition.logicalSpan, to: newestLogicalIndex + 6 }
            // Bez kliknutí (start z menu: datum, první, náhodná svíčka) drží
            // výchozí šířku i u startu na začátku dat — záporné `from` nechá
            // vlevo prázdno jako TradingView, místo jedné svíčky přes celý graf.
            : { from: visibleCandles.length - replayBars, to: visibleCandles.length + 6 };
        const initialRange = transition
          ? {
            from: newestLogicalIndex - transition.logicalSpan * transition.cutRatio,
            to: newestLogicalIndex + transition.logicalSpan * (1 - transition.cutRatio),
          }
          : actualViewportBeforeUpdate;
        try {
          const priceScale = chart.priceScale('right');
          if (keepView && shownPriceRange) {
            // Detail: cenová osa drží rozsah celého obchodu, ať graf při přehrávání stojí.
            priceScale.setAutoScale(false);
            priceScale.setVisibleRange(shownPriceRange);
          } else priceScale.setAutoScale(true);
        } catch { /* osa není v grafu */ }
        if (keepView) {
          // Knihovna po výměně dat drží odsazení od posledního baru, takže by
          // záběr přeskočil o zkrácený kus. Odsazení nastavené přes
          // scrollToPosition se použije až při vykreslení — první snímek po
          // výměně je tak rovnou na dosavadním záběru (ověřeno po snímcích).
          chart.timeScale().scrollToPosition(targetRange.to - newestLogicalIndex, false);
          replayViewportTargetRef.current = null;
        } else {
          animateReplayViewportTo(chart, centeredTradeView ? actualViewportBeforeUpdate : initialRange, targetRange, centeredTradeView ? 420 : 220);
        }
        pendingVisibleRangeRef.current = null;
        expandingWindowRef.current = false;
        replayPriceRangeTargetRef.current = null;
        chartRootRef.current?.setAttribute('data-replay-update-mode', 'start-anchor');
        return;
      }

      // Kotvou musí být SKUTEČNÝ viewport, ne `replayViewportTargetRef`.
      // Ten drží cíl pro sledování aktuální replay svíčky; při scrollu do
      // historie se od ní vzdalujeme, takže je zastaralý a má i jinou šířku
      // (naměřeno: cíl 136 barů proti skutečným 90 a 72). Graf pak po výměně
      // dat skočil jinam a ještě si změnil přiblížení. Cíl počítáme absolutně
      // z rozsahu PŘED setData, aby nezáleželo na tom, jak si knihovna rozsah
      // sama upraví.
      if (actualViewportBeforeUpdate) {
        chart.timeScale().setVisibleLogicalRange(
          replayLogicalRangeAfterPrepend(actualViewportBeforeUpdate, prependedBarCount),
        );
      }
      // Replay nikdy neobnovujeme přes časy. I fallback přes setVisibleRange
      // dokázal po opožděném callbacku přeskočit přes session gap až na konec
      // dat. Logický rozsah výše je jediný zdroj pravdy pro replay viewport.
      pendingVisibleRangeRef.current = null;
      if (priceRangeBeforeUpdate) {
        const currentPriceScale = chart.priceScale('right');
        currentPriceScale.setAutoScale(false);
        currentPriceScale.setVisibleRange(priceRangeBeforeUpdate);
      }
      expandingWindowRef.current = false;
      replayViewportTargetRef.current = null;
      replayPriceRangeTargetRef.current = null;
      chartRootRef.current?.setAttribute('data-replay-update-mode', 'data-replace');
      return;
    }

    let firstUpdateIndex = lastControllerTime === undefined
      ? 0
      : candleIndexAtOrAfter(visibleCandles, lastControllerTime / 1000);
    if (firstUpdateIndex >= visibleCandles.length) return;

    // Higher timeframes can change the matching candle in place. Skip only
    // an exact match, including its volume.
    if (matchesReplayBar(controllerBars.at(-1), visibleCandles[firstUpdateIndex])) firstUpdateIndex += 1;
    if (firstUpdateIndex >= visibleCandles.length) return;
    // Velký skok (Go To na další seanci, krok o hodiny): přidávat stovky barů po
    // jednom stálo ~4 ms na bar a graf na vteřiny zamrzl. Od pár barů výš dostane
    // graf data naráz; pohled a cenové měřítko se níže obnoví stejně jako dosud.
    const appendedBars = visibleCandles.length - firstUpdateIndex;
    if (appendedBars > REPLAY_BULK_APPEND_BARS) {
      controller.setData(visibleCandles.map(candleKitBar));
    } else {
      for (let index = firstUpdateIndex; index < visibleCandles.length; index += 1) {
        controller.updateBar(candleKitBar(visibleCandles[index]));
      }
    }

    if (viewportBeforeUpdate) {
      // Follow the current replay candle immediately, wherever it is on screen.
      // A pane scrolled into history remains untouched. HTF panes only move when
      // a genuinely new aggregated bar appears, not while its OHLC is updating.
      const nextRange = replayViewportAfterBarsUpdate(
        viewportBeforeUpdate,
        controllerBarCountBeforeUpdate,
        visibleCandles.length,
      );
      replayViewportTargetRef.current = nextRange;
      chartRootRef.current?.setAttribute('data-replay-logical-range', `${nextRange.from}:${nextRange.to}`);
      // Detail: graf stojí a svíčky přibývají na místě. Posune se, až když
      // kurzor dojede k pravému okraji — plynule, s kurzorem kousek před okrajem.
      if (centeredTradeView && actualViewportBeforeUpdate) {
        // Záměr (i cíl rozběhnuté animace), ne posun o nové bary.
        const base = viewportBeforeUpdate;
        const newest = visibleCandles.length - 1;
        const margin = 3;
        const target = newest > base.to - margin
          ? { from: base.from + (newest - (base.to - margin)), to: newest + margin }
          : base;
        if (target.from !== actualViewportBeforeUpdate.from || target.to !== actualViewportBeforeUpdate.to) {
          animateReplayViewportTo(chart, actualViewportBeforeUpdate, target, 260);
        } else {
          chart.timeScale().setVisibleLogicalRange(target);
          replayViewportTargetRef.current = null;
        }
        chartRootRef.current?.setAttribute('data-replay-update-mode', 'incremental-centered');
        return;
      }
    }

    // A logical range request is queued until the chart paints. Reapplying
    // an already correct target on the next frame used to overwrite a wheel
    // or drag arriving between the step and that frame. Keep the explicit
    // correction for bulk changes, fractional edges and restored views.
    replayViewportTargetRef.current = pendingReplayViewport(
      replayViewportTargetRef.current, chart.timeScale().getVisibleLogicalRange(),
    );
    const applyLatestReplayView = () => {
      if (apiRef.current?.controller !== controller) return;
      try {
        const currentChart = controller.getChart();
        const viewportTarget = replayViewportTargetRef.current;
        if (viewportTarget) currentChart.timeScale().setVisibleLogicalRange(viewportTarget);
        const priceRangeTarget = replayPriceRangeTargetRef.current;
        if (priceRangeTarget) {
          const currentPriceScale = currentChart.priceScale('right');
          currentPriceScale.setAutoScale(false);
          currentPriceScale.setVisibleRange(priceRangeTarget);
        }
      } catch {
        // The queued microtask/frame may outlive the chart during a layout or
        // timeframe switch. Never let it trip the workspace error boundary.
      }
    };
    if (replayViewportTargetRef.current || replayPriceRangeTargetRef.current) {
      applyLatestReplayView();
      queueMicrotask(applyLatestReplayView);
      if (replayViewportFrameRef.current === null) {
        replayViewportFrameRef.current = window.requestAnimationFrame(() => {
          replayViewportFrameRef.current = null;
          applyLatestReplayView();
          replayViewportTargetRef.current = null;
          replayPriceRangeTargetRef.current = null;
        });
      }
    }
    if (priceRangeBeforeUpdate) {
      chartRootRef.current?.setAttribute(
        'data-replay-price-range',
        `${priceRangeBeforeUpdate.from}:${priceRangeBeforeUpdate.to}`,
      );
    } else {
      chartRootRef.current?.removeAttribute('data-replay-price-range');
    }
    chartRootRef.current?.setAttribute('data-replay-update-mode', 'incremental');
  }, [animateReplayViewportTo, centeredTradeView, compactMode, replayActive, replayCursorTime, timeframe, visibleCandles]);
  // Krok nebo přehrávání posune svíčky pod stojící myší, ale knihovna kreslí
  // crosshair jen po pohybu myši — zůstal by viset na staré svíčce. Po každé
  // aktualizaci se proto přepočítá na místo, kde myš právě je.
  const pointerClientRef = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!replayActive) return;
    const frame = window.requestAnimationFrame(() => {
      const pointer = pointerClientRef.current;
      const api = apiRef.current;
      if (!pointer || !api) return;
      try {
        const chart = api.controller.getChart();
        const series = api.controller.getSeries();
        const rect = chart.chartElement().getBoundingClientRect();
        const x = pointer.x - rect.left;
        const y = pointer.y - rect.top;
        const paneWidth = rect.width - chart.priceScale('right').width();
        const paneHeight = rect.height - chart.timeScale().height();
        if (x < 0 || y < 0 || x > paneWidth || y > paneHeight) return;
        const time = chart.timeScale().coordinateToTime(x);
        const price = series.coordinateToPrice(y);
        if (time === null || price === null) return;
        chart.setCrosshairPosition(price, time, series);
      } catch { /* graf se právě přestavuje */ }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [replayActive, replayCursorTime, visibleCandles]);
  // Nový objekt = nový DrawingController a nové API grafu (všechny vrstvy se
  // připojí znovu). Review ukládá kresby pod klíčem týdne — přepnutí obchodu
  // proto graf znovu nestaví.
  const drawingStorageId = drawingKeyId ?? String(trade.id);
  // Deník (mimo backtest): kresby jsou jedna vrstva podle trhu a času —
  // graf čte a zapisuje okno svých dnů (services/chartDrawingLayer.ts).
  // Na zařízení se vrstva zapne až po převodu starých kreseb.
  const [layerActive, setLayerActive] = useState(drawingLayerReady);
  const layerEnabled = layerActive
    && !String(drawingScope ?? '').startsWith('backtest:')
    && activeChartAppearanceScope() === null;
  // Okno podle všech načtených dat, ne odkrytých v replayi — jinak by přechod
  // přes půlnoc v přehrávání postavil nový kreslicí ovladač.
  const layerSource = replaySelectionCandles.length ? replaySelectionCandles : rawCandles;
  const layerFromDay = layerSource.length ? drawingLayerDay(layerSource[0].time) : null;
  const layerToDay = layerSource.length ? drawingLayerDay(layerSource[layerSource.length - 1].time) : null;
  const layerWindow = layerEnabled && layerFromDay && layerToDay ? { fromDay: layerFromDay, toDay: layerToDay } : null;
  const layerKV = useMemo(
    () => (layerWindow ? drawingLayerKV(layerWindow.fromDay, layerWindow.toDay) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layerWindow?.fromDay, layerWindow?.toDay],
  );
  const scopedDrawingStorageKey = `alphatrade:candlekit:${drawingStorageId}:${drawingScope || timeframe}`;
  const scopedDrawingStorageKeyRef = useRef(scopedDrawingStorageKey);
  const scopedDrawingKV = useMemo<KVStore>(() => ({
    get: () => localStorageKV.get(scopedDrawingStorageKeyRef.current),
    set: (_key, value) => localStorageKV.set(scopedDrawingStorageKeyRef.current, value),
  }), []);
  const liveDrawingOptions = useMemo(() => ({
    storageKey: `alphatrade:candlekit:active-scope:${drawingStorageId}`,
    kv: scopedDrawingKV,
    ...(drawingHitTolerance != null ? { hitTolerance: drawingHitTolerance } : {}),
  }), [drawingHitTolerance, drawingStorageId, scopedDrawingKV]);
  const drawingOptions = useMemo(() => (layerWindow && layerKV
    ? {
      storageKey: `layer:${layerWindow.fromDay}:${layerWindow.toDay}`,
      kv: layerKV,
      ...(drawingHitTolerance != null ? { hitTolerance: drawingHitTolerance } : {}),
    }
    : liveSeries
      ? liveDrawingOptions
      : {
        storageKey: scopedDrawingStorageKey,
        ...(drawingHitTolerance != null ? { hitTolerance: drawingHitTolerance } : {}),
      }
  // Klíč okna (dny), ne objekt — jinak by každý render postavil nový ovladač.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [drawingHitTolerance, layerKV, layerWindow?.fromDay, layerWindow?.toDay, liveDrawingOptions, liveSeries, scopedDrawingStorageKey]);
  useLayoutEffect(() => {
    if (!liveSeries) {
      scopedDrawingStorageKeyRef.current = scopedDrawingStorageKey;
      return;
    }
    // Sdílená denní vrstva má vlastní KV a mezi timeframe se nepřepíná.
    if (layerWindow) {
      scopedDrawingStorageKeyRef.current = scopedDrawingStorageKey;
      return;
    }
    if (scopedDrawingStorageKeyRef.current === scopedDrawingStorageKey) return;
    const engine = apiRef.current?.drawing?.engine;
    if (!engine) {
      scopedDrawingStorageKeyRef.current = scopedDrawingStorageKey;
      return;
    }
    // Uložit starý interval, přesměrovat KV a importovat kresby nového.
    // Svíčky, osy, crosshair a viewport zůstávají na stejném chart controlleru.
    localStorageKV.set(scopedDrawingStorageKeyRef.current, engine.export());
    scopedDrawingStorageKeyRef.current = scopedDrawingStorageKey;
    engine.import(localStorageKV.get(scopedDrawingStorageKey) ?? '[]');
    applyFibRuntimeTimeframe(engine, timeframe);
    applyPositionRuntimeInterval(engine, timeframeMinutes(timeframe) * 60);
  }, [layerWindow, liveSeries, scopedDrawingStorageKey, timeframe]);
  // Změna vrstvy z jiného grafu nebo zařízení → rovnou do enginu tohoto grafu,
  // bez překreslení Reactu (při tahu myší by se jinak překreslovaly všechny grafy).
  const layerSyncRef = useRef({ layerWindow, layerKV, timeframe });
  layerSyncRef.current = { layerWindow, layerKV, timeframe };
  useEffect(() => {
    let deferred: ReturnType<typeof setTimeout> | null = null;
    let deferredChanged: Set<string> | null = new Set();
    const syncFromLayer = (changed: ReadonlySet<string> | null = null) => {
      const active = drawingLayerReady();
      setLayerActive(current => (current === active ? current : active));
      const { layerWindow: window, layerKV: kv, timeframe: frame } = layerSyncRef.current;
      const controller = apiRef.current?.drawing as unknown as { drag?: unknown } | undefined;
      const engine = apiRef.current?.drawing?.engine;
      if (!window || !kv || !engine) return;
      // Uživatel v tomhle grafu právě táhne nebo kreslí: jeho poloha je
      // nejnovější. Změnu z vrstvy (ostatní kresby, jiné zařízení) srovnat až
      // po puštění — přepsání uprostřed tahu kresbou cuklo zpět.
      if (controller?.drag || engine.getDraft?.()) {
        if (changed && deferredChanged) changed.forEach(id => deferredChanged!.add(id));
        else deferredChanged = null;
        if (deferred === null) {
          deferred = setTimeout(() => {
            deferred = null;
            const pending = deferredChanged;
            deferredChanged = new Set();
            syncFromLayer(pending);
          }, 120);
        }
        return;
      }
      // Rychlá cesta: oznámení nese změněné kresby. Při tahu myší v jiném
      // panelu se mění jen body jedné kresby — posunout je tady (O(kresba))
      // místo srovnání a importu celého okna v každém snímku.
      if (changed) {
        const outcome = applyLayerChangesInPlace(engine, changed, window);
        if (outcome === 'done') return;
      }
      const target = windowDrawings(window.fromDay, window.toDay);
      const current = engine.getDrawings();
      const manual = current.filter(drawing => !drawing.id.startsWith('auto-'));
      const signature = (items: readonly unknown[]) => JSON.stringify(items.map(item => normalizeDrawingForLayer(item as StoredDrawingLike)));
      if (signature(manual) === signature(target)) return;
      const autos = current.filter(drawing => drawing.id.startsWith('auto-'));
      kv.markLoaded();
      runExternalDrawingApply(() => {
        engine.import(JSON.stringify([...autos, ...target]));
        // Runtime pole Fibu (timeframe grafu) se do vrstvy neukládají — dopočítat.
        applyFibRuntimeTimeframe(engine, frame);
      });
    };
    const unsubscribe = subscribeDrawingLayer(syncFromLayer);
    // Oznámení mohlo přijít mezi prvním renderem a přihlášením k odběru.
    syncFromLayer();
    return () => {
      unsubscribe();
      if (deferred !== null) clearTimeout(deferred);
    };
  }, []);

  // Obchod uprostřed a celý vidět; okraje rostou s délkou obchodu (minimum
  // pokryje i 10 min před vstupem, odkud startuje přehrávání). Během
  // přehrávání už výstup v datech není — vezme se z obchodu. Review týdne
  // nechává víc okolí (kontext obchodu).
  const centeredTradeRange = useCallback((override?: { entryMs: number; exitMs: number }): { from: number; to: number } | null => {
    if (visibleCandles.length === 0) return null;
    const intervalSeconds = timeframeMinutes(timeframe) * 60;
    const newest = visibleCandles.length - 1;
    const lastTime = Number(visibleCandles[newest].time);
    const logicalAt = (unix: number) => unix > lastTime ? newest + (unix - lastTime) / intervalSeconds : nearestCandleIndex(visibleCandles, unix);
    const entryLogical = logicalAt(override ? Math.floor(override.entryMs / 1000) : asUnix(trade.entryTime || trade.entryDate, entryMs));
    const frameEnd = !override && tradeViewFrame?.endMs != null ? Math.floor(tradeViewFrame.endMs / 1000) : null;
    const tradeEnd = asUnix(trade.timestamp || trade.exitDate, exitMs);
    const exitLogical = logicalAt(override ? Math.floor(override.exitMs / 1000) : frameEnd ?? tradeEnd);
    const from = Math.min(entryLogical, exitLogical);
    const to = Math.max(entryLogical, exitLogical);
    const span = to - from;
    const context = Math.round(span * 0.5);
    const before = Math.max(reviewMode ? 30 : tradeViewFrame?.before ?? 15, context);
    // Za obchodem víc svíček než před ním — v detailu je důležité, co přišlo po výstupu.
    const after = Math.max(reviewMode ? 30 : tradeViewFrame?.after ?? 25, tradeViewFrame?.endMs != null ? 0 : context);
    return { from: from - before, to: to + after };
  }, [visibleCandles, timeframe, trade, entryMs, exitMs, reviewMode, tradeViewFrame]);
  const centeredTradeRangeRef = useRef(centeredTradeRange);
  centeredTradeRangeRef.current = centeredTradeRange;

  const focusTrade = useCallback(() => {
    const api = apiRef.current;
    if (!api || visibleCandles.length === 0) return;
    if (priceWheelFrameRef.current !== null) {
      window.cancelAnimationFrame(priceWheelFrameRef.current);
      priceWheelFrameRef.current = null;
      priceWheelDeltaRef.current = 0;
    }
    try {
      const chart = api.controller.getChart();
      // Při přehrávání v detailu drží osa rozsah celého obchodu — nepřepočítávat.
      if (!(centeredTradeView && replayActive)) chart.priceScale('right').setAutoScale(true);
      const context = CONTEXT_BARS[nearestBuiltinTimeframe(timeframe)];
      const entryIndex = nearestCandleIndex(visibleCandles, asUnix(trade.entryTime || trade.entryDate, entryMs));
      const exitIndex = nearestCandleIndex(visibleCandles, asUnix(trade.timestamp || trade.exitDate, exitMs));
      if (centeredTradeView || reviewMode) {
        const range = centeredTradeRange();
        if (range) chart.timeScale().setVisibleLogicalRange(range);
        return;
      }
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, entryIndex - context.before),
        to: Math.min(visibleCandles.length - 1, Math.max(entryIndex, exitIndex) + context.after),
      });
    } catch {
      // During an interval/symbol change the previous ChartView can be disposed
      // one render before the replacement calls onReady. The new chart focuses
      // itself from handleReady, so the stale frame can be ignored safely.
    }
  }, [visibleCandles, timeframe, trade, entryMs, exitMs, centeredTradeView, replayActive, reviewMode, centeredTradeRange]);

  const focusTradeRef = useRef(focusTrade);
  focusTradeRef.current = focusTrade;
  // Zaměřit obchod smí jen skutečný požadavek uživatele (čítač se zvýší).
  // `focusTrade` mění identitu s každou změnou svíček, takže efekt se spouštěl
  // i po dotažení starší historie a odhodil uživatele zpět k obchodu — naměřeno
  // jako skok z 24. 6. na 5. 7. hned po prependu 6 660 barů.
  const handledFocusRequestRef = useRef<number | null>(null);
  useEffect(() => {
    if (focusRequest === undefined) return;
    if (handledFocusRequestRef.current === focusRequest) return;
    handledFocusRequestRef.current = focusRequest;
    focusTrade();
  }, [focusRequest, focusTrade]);

  const handlePriceScaleWheel = useCallback((event: WheelEvent) => {
    if ((event.target as HTMLElement).closest('[data-chart-settings-dialog]')) return;
    const api = apiRef.current;
    const root = chartRootRef.current;
    if (!api || !root) return;
    const rect = root.getBoundingClientRect();
    const priceScale = readInteractivePriceScale(api);
    if (!priceScale || event.clientX < rect.right - priceScale.width) return;
    event.preventDefault();
    event.stopPropagation();
    priceWheelDeltaRef.current = Math.max(-240, Math.min(240, priceWheelDeltaRef.current + event.deltaY));
    if (priceWheelFrameRef.current !== null) return;
    priceWheelFrameRef.current = window.requestAnimationFrame(() => {
      priceWheelFrameRef.current = null;
      const delta = priceWheelDeltaRef.current;
      priceWheelDeltaRef.current = 0;
      zoomInteractivePriceScale(api, apiRef.current, delta);
      refreshExactCrosshairRef.current?.();
    });
  }, []);

  useEffect(() => {
    const root = chartRootRef.current;
    if (!root) return undefined;
    root.addEventListener('wheel', handlePriceScaleWheel, { capture: true, passive: false });
    return () => root.removeEventListener('wheel', handlePriceScaleWheel, { capture: true });
  }, [handlePriceScaleWheel]);

  const handlePriceScaleDoubleClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const api = apiRef.current;
    if (!api) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const priceScale = readInteractivePriceScale(api);
    if (!priceScale || event.clientX < rect.right - priceScale.width) return;
    event.preventDefault();
    event.stopPropagation();
    if (priceWheelFrameRef.current !== null) {
      window.cancelAnimationFrame(priceWheelFrameRef.current);
      priceWheelFrameRef.current = null;
      priceWheelDeltaRef.current = 0;
    }
    replayPriceRangeTargetRef.current = null;
    resetInteractivePriceScale(api);
  }, []);

  const handleReadyLatest = useCallback((api: ChartViewApi) => {
    const chartChanged = overlayArtifactsRef.current.api !== api;
    const newInstance = chartApiInstanceRef.current !== api;
    positionProgressUnsubscribeRef.current?.();
    positionProgressUnsubscribeRef.current = null;
    positionProgressPrimitiveRequestUpdateRef.current = null;
    apiRef.current = api;
    if (chartChanged) {
      legendFollowsCrosshairRef.current = false;
      hoveredReplayTimeRef.current = null;
    }
    onChartApiReady?.(api);
    const chart = api.controller.getChart();
    const series = api.controller.getSeries() as ISeriesApi<'Candlestick'>;
    installFibDrawingDefaults(api.drawing?.engine, () => timeframeRef.current);
    installDrawingStyleDefaults(api.drawing?.engine);
    installPositionDrawingDefaults(
      api.drawing?.engine,
      resolvedInstrumentRoot,
      timeframeMinutes(timeframe) * 60,
      () => chart.priceScale('right').getVisibleRange(),
    );
    applyFibRuntimeTimeframe(api.drawing?.engine, timeframe);
    applyPositionRuntimeInterval(api.drawing?.engine, timeframeMinutes(timeframe) * 60);
    // Nové `api` neznamená nový graf: změna nastavení kreslení (LIVE se
    // sdílenou vrstvou kreseb při přepnutí timeframu) vydá nový objekt nad
    // stejnou sérií. Staré vrstvy se proto odpojují vždy — jinak by se FVG,
    // levely i průběh pozic kreslily víckrát přes sebe.
    overlayArtifactsRef.current = restartOverlayArtifacts(overlayArtifactsRef.current, api);
    const applyTradingViewCandleStyle = () => {
      chart.applyOptions({ layout: { fontFamily: chartStyle.fontFamily } });
      series.applyOptions({
        // Výchozí formát instrumentu; volba `Přesnost` ho v mapperu přepíše.
        priceFormat: { type: 'price', precision: 2, minMove: 0.25 },
        ...chartSeriesOptions(chartSettingsRef.current),
      });
    };
    applyTradingViewCandleStyle();
    // CandleKit applies its theme once more after onReady. Re-apply the per-side
    // border/wick palette afterwards so the grey candles keep their TV styling.
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(applyTradingViewCandleStyle);
    });

    const latest = visibleCandles[visibleCandles.length - 1];
    const latestPreviousClose = visibleCandles[visibleCandles.length - 2]?.close;
    const showLatestBarInLegend = () => showPaintedBarInLegend(api);
    if (!showLatestBarInLegend() && latest) updateOhlcLegend(latest, latestPreviousClose);
    registerLiveLegend(api.controller, () => { if (!legendFollowsCrosshairRef.current) showLatestBarInLegend(); });
    unsubscribeCrosshairSafely(crosshairSubscriptionRef.current);
    exactCrosshairSyncCleanupRef.current?.();
    const hideExactCrosshair = () => {
      touchCrosshairShownRef.current = false;
      delete chart.chartElement().dataset[CROSSHAIR_PRICE_DATASET];
      if (exactCrosshairLineRef.current) exactCrosshairLineRef.current.style.opacity = '0';
      if (exactCrosshairHorizontalLineRef.current) exactCrosshairHorizontalLineRef.current.style.opacity = '0';
      if (exactCrosshairTimeLabelRef.current) exactCrosshairTimeLabelRef.current.style.opacity = '0';
      if (exactCrosshairPriceLabelRef.current) exactCrosshairPriceLabelRef.current.style.opacity = '0';
    };
    const updateExactCrosshair = (x: number | null, y: number | null, time: number | undefined, price: number | null) => {
      const exactLine = exactCrosshairLineRef.current;
      const exactHorizontalLine = exactCrosshairHorizontalLineRef.current;
      const exactLabel = exactCrosshairTimeLabelRef.current;
      const exactPriceLabel = exactCrosshairPriceLabelRef.current;
      const timeScale = chart.timeScale();
      if (x === null || y === null) {
        hideExactCrosshair();
        return;
      }
      touchCrosshairShownRef.current = true;
      // Přesná cena kříže pro „+“ u osy: z pixelu by se po přichycení magnetem nemusela trefit na tick.
      if (price !== null) chart.chartElement().dataset[CROSSHAIR_PRICE_DATASET] = String(price);
      else delete chart.chartElement().dataset[CROSSHAIR_PRICE_DATASET];
      const chartRect = chart.chartElement().getBoundingClientRect();
      const rootRect = chartRootRef.current?.getBoundingClientRect() ?? chartRect;
      const leftScaleWidth = Math.max(0, chart.priceScale('left').width());
      const rightScaleWidth = Math.max(0, chart.priceScale('right').width());
      const plotWidth = Math.max(0, chartRect.width - leftScaleWidth - rightScaleWidth);
      const plotHeight = Math.max(0, chartRect.height - timeScale.height());
      const chartOffsetX = chartRect.left - rootRect.left;
      const chartOffsetY = chartRect.top - rootRect.top;
      const plotLeft = chartOffsetX + leftScaleWidth;
      // Čáry jen Kříž a Tečka (jako TradingView); popisky na osách vždy.
      const lineOpacity = chartCursorShowsCrosshairLines(cursorModeRef.current) ? '1' : '0';
      if (exactLine) {
        exactLine.style.top = `${chartOffsetY}px`;
        exactLine.style.height = `${plotHeight}px`;
        exactLine.style.transform = `translate3d(${plotLeft + x}px, 0, 0)`;
        exactLine.style.opacity = lineOpacity;
      }
      if (exactHorizontalLine) {
        exactHorizontalLine.style.left = `${plotLeft}px`;
        exactHorizontalLine.style.width = `${plotWidth}px`;
        exactHorizontalLine.style.transform = `translate3d(0, ${chartOffsetY + y}px, 0)`;
        exactHorizontalLine.style.opacity = lineOpacity;
      }
      if (exactLabel && time !== undefined) {
        exactLabel.textContent = chartCrosshairTimeLabel(time, {
          withTime: timeframeRef.current !== '1d',
          timeZone: chartSettingsRef.current.symbol.timeZone,
          dateFormat: chartSettingsRef.current.scales.dateFormat,
          dayOfWeek: chartSettingsRef.current.scales.dayOfWeekOnLabels,
          hour12: chartSettingsRef.current.scales.hour12,
        });
        exactLabel.style.top = `${chartOffsetY + plotHeight}px`;
        exactLabel.style.transform = `translate3d(${plotLeft + exactCrosshairLabelLeft(x, plotWidth) - 64}px, 0, 0)`;
        exactLabel.style.opacity = '1';
      } else if (exactLabel) exactLabel.style.opacity = '0';
      if (exactPriceLabel && price !== null) {
        const placement = chartSettingsRef.current.scales.placement;
        const scaleWidth = placement === 'left' ? leftScaleWidth : rightScaleWidth;
        exactPriceLabel.textContent = series.priceFormatter().format(price);
        exactPriceLabel.style.left = `${placement === 'left' ? chartOffsetX : plotLeft + plotWidth}px`;
        exactPriceLabel.style.top = `${chartOffsetY + exactCrosshairPriceLabelTop(y, plotHeight)}px`;
        exactPriceLabel.style.width = `${Math.max(42, scaleWidth)}px`;
        exactPriceLabel.style.opacity = '1';
      } else if (exactPriceLabel) exactPriceLabel.style.opacity = '0';
    };
    const handleCrosshairMove: Parameters<IChartApi['subscribeCrosshairMove']>[0] = param => {
      const timeScale = chart.timeScale();
      const rawX = exactCrosshairX({
        fallbackX: param.point?.x,
        plotWidth: timeScale.width(),
      });
      const snappedX = rawX === null ? null : snapCrosshairXToBar(
        rawX,
        value => timeScale.coordinateToLogical(value),
        logical => timeScale.logicalToCoordinate(logical as Logical),
        timeScale.width(),
      );
      // Physical mouse samples are handled synchronously by the raw DOM
      // listener below. The library callback drives the crosshair only when
      // no mouse pointer is active (touch long-press, programmatic sync), or
      // refreshes from the stored mouse coordinates when live ticks fire
      // without overwriting snapped X with raw param.point.x.
      if (!exactPointerClientRef.current) {
        const fallbackPrice = param.point ? series.coordinateToPrice(param.point.y) : null;
        updateExactCrosshair(param.point ? snappedX : null, param.point?.y ?? null, param.time === undefined ? undefined : Number(param.time), fallbackPrice);
      } else if (!param.sourceEvent && !magnetCrosshairUpdatingRef.current) {
        if (!param.point) hideExactCrosshair();
        else refreshExactCrosshairRef.current?.();
      }
      const drawingEngine = api.drawing?.engine;
      // Telefon: magnet chytá i samotný kříž (bez nástroje), aby „+“ u osy
      // šlo přesně na high/low/open/close svíčky. Na PC jen při kreslení.
      if (
        !magnetCrosshairUpdatingRef.current
        && (drawingEngine?.getActiveTool() || phoneLayoutRef.current)
        && !drawingEngine?.getDraft()
        && param.time !== undefined
        && param.point
      ) {
        const price = series.coordinateToPrice(param.point.y);
        if (price !== null) {
          magnetFirstAnchorPreviewRef.current = true;
          try {
            drawingMagnetResolverRef.current({ time: Number(param.time), price });
          } finally {
            magnetFirstAnchorPreviewRef.current = false;
          }
        }
      }
      const selected = param.time === undefined ? undefined : visibleCandleLookupRef.current.get(Number(param.time));
      // Mounting a pane under a stationary mouse fires mouseover, even on
      // both panels while their sizes settle. Only a real pointer or touch
      // inside this replay pane may replace the latest bar in the legend.
      const cursorActive = replayActive ? pointerClientRef.current !== null
        : !liveSeries || phoneLayoutRef.current || pointerClientRef.current !== null;
      const followsLast = (liveSeries || replayActive) && selected && selected.candle.time * 1000 === api.controller.getBars().at(-1)?.ts;
      legendFollowsCrosshairRef.current = !!selected && !!cursorActive && !followsLast;
      hoveredReplayTimeRef.current = replayActive && selected && legendFollowsCrosshairRef.current ? selected.candle.time : null;
      if (selected && legendFollowsCrosshairRef.current) updateOhlcLegend(selected.candle, selected.previousClose);
      else if (!showLatestBarInLegend()) {
        const current = visibleCandlesRef.current;
        const currentLatest = current.at(-1);
        if (currentLatest) updateOhlcLegend(currentLatest, current.at(-2)?.close);
      }
    };
    chart.subscribeCrosshairMove(handleCrosshairMove);
    crosshairSubscriptionRef.current = { chart, handler: handleCrosshairMove };
    const exactSyncTarget = chart.chartElement();
    const updateExactCrosshairFromClient = (clientX: number, clientY: number) => {
      const rect = exactSyncTarget.getBoundingClientRect();
      const leftScaleWidth = Math.max(0, chart.priceScale('left').width());
      const rightScaleWidth = Math.max(0, chart.priceScale('right').width());
      const point = exactCrosshairPoint({
        clientX,
        clientY,
        chartLeft: rect.left,
        chartTop: rect.top,
        plotLeft: leftScaleWidth,
        plotWidth: Math.max(0, rect.width - leftScaleWidth - rightScaleWidth),
        plotHeight: Math.max(0, rect.height - chart.timeScale().height()),
      });
      if (!point) {
        hideExactCrosshair();
        return;
      }
      const timeScale = chart.timeScale();
      const x = snapCrosshairXToBar(
        point.x,
        value => timeScale.coordinateToLogical(value),
        logical => timeScale.logicalToCoordinate(logical as Logical),
        Math.max(0, rect.width - leftScaleWidth - rightScaleWidth),
      );
      const pointerTime = timeScale.coordinateToTime(x);
      const pointerPrice = series.coordinateToPrice(point.y);
      updateExactCrosshair(x, point.y, pointerTime === null ? undefined : Number(pointerTime), pointerPrice);
    };
    const handleExactPointerMove = (event: PointerEvent) => {
      // Touch keeps the library's long-press crosshair and pan/pinch behavior;
      // the crosshair callback above draws it from the library's position.
      if (event.pointerType === 'touch') {
        exactPointerClientRef.current = null;
        return;
      }
      const samples = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
      const pointer = samples.at(-1) ?? event;
      exactPointerClientRef.current = { x: pointer.clientX, y: pointer.clientY };
      updateExactCrosshairFromClient(pointer.clientX, pointer.clientY);
    };
    const refreshExactCrosshair = () => {
      const pointer = exactPointerClientRef.current;
      if (pointer) updateExactCrosshairFromClient(pointer.x, pointer.y);
    };
    refreshExactCrosshairRef.current = refreshExactCrosshair;
    const handleExactCrosshairSync = (event: Event) => {
      // Myš nad tímhle grafem: kříž kreslí ona, synchronizace z jiného grafu ne.
      if (exactPointerClientRef.current && mouseOverChart(exactSyncTarget)) return;
      const { time, price } = (event as CustomEvent<ExactCrosshairSyncDetail>).detail;
      if (time === null) {
        hideExactCrosshair();
        return;
      }
      const y = price == null ? null : series.priceToCoordinate(price);
      updateExactCrosshair(chart.timeScale().timeToCoordinate(time as UTCTimestamp), y, time, price ?? null);
    };
    exactSyncTarget.addEventListener('pointermove', handleExactPointerMove, { capture: true, passive: true });
    exactSyncTarget.addEventListener(EXACT_CROSSHAIR_SYNC_EVENT, handleExactCrosshairSync);
    exactCrosshairSyncCleanupRef.current = () => {
      exactSyncTarget.removeEventListener('pointermove', handleExactPointerMove, { capture: true });
      exactSyncTarget.removeEventListener(EXACT_CROSSHAIR_SYNC_EVENT, handleExactCrosshairSync);
      if (refreshExactCrosshairRef.current === refreshExactCrosshair) refreshExactCrosshairRef.current = null;
    };

    // Stable primitive stays attached even while the indicator is hidden.
    // Its ref-backed dataset becomes empty, so toggling only requests paint.
    {
      const currentLevelLabels = (rightTime?: number) => {
        const result = liquidityLevelsRef.current;
        const style = indicatorSettingsRef.current.levels;
        const labels = result.levels.filter(level => rightTime === undefined || level.startTime <= rightTime);
        const pointAt = (points: Array<{ time: number; value: number | null }>) => {
          if (rightTime === undefined) return points.at(-1);
          let low = 0;
          let high = points.length;
          while (low < high) {
            const middle = (low + high) >>> 1;
            if (points[middle].time <= rightTime) low = middle + 1;
            else high = middle;
          }
          return points[low - 1];
        };
        const addDynamic = (name: string, price: number | undefined, color: string) => {
          if (!Number.isFinite(price)) return;
          labels.push({ name, price: Number(price), color, width: 1, style: 'solid', startTime: visibleCandlesRef.current.at(-1)?.time ?? 0, swept: false });
        };
        if (style.showVwap) {
          addDynamic('VWAP', pointAt(result.vwap)?.value, style.vwapColor);
          if (style.showDeviations) {
            addDynamic('VWAP +1σ', pointAt(result.upper1)?.value, style.bandsColor);
            addDynamic('VWAP -1σ', pointAt(result.lower1)?.value, style.bandsColor);
            addDynamic('VWAP +2σ', pointAt(result.upper2)?.value, style.bandsColor);
            addDynamic('VWAP -2σ', pointAt(result.lower2)?.value, style.bandsColor);
          }
        }
        return labels;
      };
      const levelRenderer: IPrimitivePaneRenderer = {
        draw: target => {
          target.useMediaCoordinateSpace(({ context, mediaSize }) => {
            // Hlavní přepínač/X nechává primitive připojený. Skrytá vrstva
            // nesmí ani na jediný paint použít předchozí snapshot dat.
            if (!visibleLevelsRef.current) return;
            const result = liquidityLevelsRef.current;
            const style = indicatorSettingsRef.current.levels;
            const visibleTimeRange = chart.timeScale().getVisibleRange();
            const x = (time: number) => chart.timeScale().timeToCoordinate(time as UTCTimestamp);
            const y = (price: number) => series.priceToCoordinate(price);
            const dash = (lineStyle: string) => lineStyle === 'dashed' ? [7, 5] : lineStyle === 'dotted' ? [2, 4] : [];
            const drawCurve = (points: Array<{ time: number; value: number | null }>, color: string, width: number) => {
              if (points.length === 0) return;
              const firstVisible = visibleTimeRange ? Number(visibleTimeRange.from) : Number.NEGATIVE_INFINITY;
              const lastVisible = visibleTimeRange ? Number(visibleTimeRange.to) : Number.POSITIVE_INFINITY;
              const lowerBoundPoint = (time: number) => {
                let low = 0;
                let high = points.length;
                while (low < high) {
                  const middle = (low + high) >>> 1;
                  if (points[middle].time < time) low = middle + 1;
                  else high = middle;
                }
                return low;
              };
              // Only project the currently visible curve segment. Iterating
              // every point of five 12k-bar VWAP arrays on every canvas paint
              // was the dominant cost while panning and during 10x replay.
              const startIndex = Math.max(0, lowerBoundPoint(firstVisible) - 1);
              const endIndex = Math.min(points.length, lowerBoundPoint(lastVisible) + 2);
              context.beginPath(); let started = false, drawn = false;
              // Oddálený graf: na pixel připadá víc bodů — kreslí se nejvýš
              // ~1 bod na pixel (vzhled stejný, snímek při tisících svíček
              // v záběru jinak trval desítky ms).
              const step = Math.max(1, Math.floor((endIndex - startIndex) / Math.max(1, mediaSize.width)));
              for (let index = startIndex; index < endIndex; index = index + step < endIndex || index === endIndex - 1 ? index + step : endIndex - 1) {
                const point = points[index];
                if (point.value == null || !Number.isFinite(point.value)) { started = false; continue; }
                // Do not bridge a missing-volume interval skipped at low zoom.
                if (started && step > 1) {
                  for (let gap = Math.max(startIndex, index - step + 1); gap < index; gap++) {
                    if (points[gap].value == null) { started = false; break; }
                  }
                }
                const px = x(point.time); const py = y(point.value);
                if (px === null || py === null || px < -2 || px > mediaSize.width + 2) continue;
                if (!started) { context.moveTo(px, py); started = true; }
                else { context.lineTo(px, py); drawn = true; }
              }
              if (drawn) { context.strokeStyle = color; context.lineWidth = width; context.setLineDash([]); context.stroke(); }
            };
            context.save();
            if (style.showSessionBoxes) result.sessionBoxes.forEach(box => {
              const left = x(box.startTime); const right = x(box.endTime); const top = y(box.high); const bottom = y(box.low);
              if (left === null || right === null || top === null || bottom === null) return;
              context.fillStyle = colorWithOpacity(box.color, (100 - style.sessionBoxTransparency) / 100);
              context.fillRect(left, Math.min(top, bottom), Math.max(1, right - left), Math.abs(bottom - top));
              context.fillStyle = box.color; context.font = `500 9px ${chartStyle.fontFamily}`; context.textAlign = 'center'; context.textBaseline = 'bottom';
              context.fillText(box.name, (left + right) / 2, Math.min(top, bottom) - 3);
            });
            result.levels.forEach(level => {
              const start = x(level.startTime); const py = y(level.price);
              if (py === null || py < 0 || py > mediaSize.height) return;
              if (visibleTimeRange && level.startTime > Number(visibleTimeRange.to)) return;
              if (start !== null && start > mediaSize.width) return;
              const left = start === null || start < 0 ? 0 : start;
              if (level.zone) {
                const top = y(level.zone.top); const bottom = y(level.zone.bottom);
                if (top !== null && bottom !== null) {
                  context.fillStyle = colorWithOpacity(level.color, .08);
                  context.fillRect(left, Math.min(top, bottom), mediaSize.width - left, Math.abs(bottom - top));
                }
              }
              context.beginPath(); context.moveTo(left, py); context.lineTo(mediaSize.width, py);
              context.strokeStyle = level.swept ? colorWithOpacity(level.color, .25) : level.color;
              context.lineWidth = level.swept ? 1 : level.width; context.setLineDash(dash(level.style)); context.stroke();
            });
            if (style.showVwap) drawCurve(result.vwap, style.vwapColor, 2);
            if (style.showVwap && style.showDeviations) {
              drawCurve(result.upper1, style.bandsColor, 1); drawCurve(result.lower1, style.bandsColor, 1);
              drawCurve(result.upper2, style.bandsColor, 1); drawCurve(result.lower2, style.bandsColor, 1);
            }
            if (style.showLabels) {
              const fontSize = style.labelSize === 'large' ? 14 : style.labelSize === 'medium' ? 12 : 10;
              context.font = `500 ${fontSize}px ${chartStyle.fontFamily}`; context.textBaseline = 'middle'; context.textAlign = 'right';
              let previousY = Number.NEGATIVE_INFINITY;
              const endpointTime = visibleCandlesRef.current.at(-1)?.time;
              const endpointX = endpointTime === undefined ? null : x(endpointTime);
              const atDataEnd = endpointTime !== undefined && visibleTimeRange !== null
                && endpointTime >= Number(visibleTimeRange.from)
                && endpointTime <= Number(visibleTimeRange.to);
              const labelAnchor = atDataEnd && endpointX !== null
                ? Math.min(mediaSize.width - 5, endpointX + style.extendLines * chart.timeScale().options().barSpacing)
                : mediaSize.width - 5;
              let previousLabelLeft = labelAnchor;
              const rightTime = atDataEnd ? endpointTime : visibleTimeRange ? Number(visibleTimeRange.to) : endpointTime;
              currentLevelLabels(rightTime).sort((a, b) => b.price - a.price).forEach(level => {
                const py = y(level.price); if (py === null || py < 0 || py > mediaSize.height) return;
                const text = `${level.name}${level.hits === undefined ? '' : level.hits === 0 ? ' [Untested]' : ` [${level.hits}x]`}`;
                const width = context.measureText(text).width + 6;
                const samePriceCluster = Math.abs(py - previousY) < fontSize + 4;
                const tx = samePriceCluster ? previousLabelLeft - 8 : labelAnchor;
                if (tx - width < 0 || tx > mediaSize.width) return;
                context.fillStyle = isDarkRef.current ? '#101722' : '#ffffff'; context.fillRect(tx - width, py - fontSize / 2 - 2, width, fontSize + 4);
                context.fillStyle = level.swept ? colorWithOpacity(level.color, .4) : level.color; context.fillText(text, tx - 3, py);
                previousY = py;
                previousLabelLeft = tx - width;
              });
            }
            if (style.showBiasTable && result.biasRows.length) {
              const width = 220; const rowHeight = 21; const left = mediaSize.width - width - 8; const top = 8;
              context.fillStyle = isDarkRef.current ? 'rgba(15,23,42,.82)' : 'rgba(255,255,255,.88)'; context.fillRect(left, top, width, result.biasRows.length * rowHeight + 8);
              context.font = `500 10px ${chartStyle.fontFamily}`; context.textBaseline = 'middle';
              result.biasRows.forEach((row, index) => {
                const cy = top + 5 + index * rowHeight + rowHeight / 2;
                if (row.strong) { context.fillStyle = row.tone === 'bull' ? 'rgba(38,166,154,.25)' : row.tone === 'bear' ? 'rgba(239,83,80,.25)' : 'rgba(176,190,197,.25)'; context.fillRect(left + 3, cy - rowHeight / 2, width - 6, rowHeight); }
                context.fillStyle = isDarkRef.current ? '#cbd5e1' : '#64748b'; context.textAlign = 'left'; context.fillText(row.label, left + 8, cy);
                context.fillStyle = row.tone === 'bull' ? '#26a69a' : row.tone === 'bear' ? '#ef5350' : row.tone === 'warning' ? '#ffb74d' : (isDarkRef.current ? '#cbd5e1' : '#64748b');
                context.textAlign = 'right'; context.fillText(row.value, left + width - 8, cy);
              });
            }
            context.restore();
          });
        },
      };
      const priceAxisViews = (): ISeriesPrimitiveAxisView[] => {
        if (!visibleLevelsRef.current) return [];
        const timeRange = chart.timeScale().getVisibleRange();
        const rightTime = timeRange ? Number(timeRange.to) : visibleCandlesRef.current.at(-1)?.time;
        if (!indicatorSettingsRef.current.levels.showLabels) return [];
        const allLabels = currentLevelLabels(rightTime);
        const lastClose = visibleCandlesRef.current.at(-1)?.close;
        const lastCloseY = Number.isFinite(lastClose) ? series.priceToCoordinate(Number(lastClose)) : null;
        const shownLabels = phoneLayoutRef.current
          ? thinPriceAxisLabels(allLabels, price => series.priceToCoordinate(price), lastCloseY == null ? [] : [lastCloseY], 17)
          : allLabels;
        return shownLabels.length
          ? shownLabels.map(level => ({
          coordinate: () => series.priceToCoordinate(level.price) ?? -1000,
          text: () => level.price.toFixed(2),
          textColor: () => '#ffffff',
          backColor: () => level.swept ? colorWithOpacity(level.color, .35) : level.color,
          visible: () => true,
          })) : [];
      };
      const levelUpdateBinding = createPrimitiveUpdateBinding(levelsPrimitiveRequestUpdateRef);
      // Mentor rozsvěcí čáry, které tu už jsou. Čte se až ve chvíli, kdy je potřebuje.
      const readPaintedShapes = (): PaintedShape[] => {
        const settings = indicatorSettingsRef.current, style = settings.levels, result = liquidityLevelsRef.current;
        const shapes: PaintedShape[] = [];
        if (visibleLevelsRef.current) {
          const labelled = style.showLabels;
          result.levels.forEach(level => shapes.push({ kind: 'level', price: level.price, from: level.startTime, to: null, color: level.color, width: level.width, labelled }));
          if (style.showVwap) {
            shapes.push({ kind: 'curve', name: 'vwap', points: result.vwap, color: style.vwapColor, width: 2, labelled });
            if (style.showDeviations) ([['+1', result.upper1], ['-1', result.lower1], ['+2', result.upper2], ['-2', result.lower2]] as const)
              .forEach(([name, points]) => shapes.push({ kind: 'curve', name, points, color: style.bandsColor, width: 1, labelled }));
          }
        }
        if (visibleFvgRef.current) [...renderedFvgsRef.current.regular, ...renderedFvgsRef.current.entry].forEach(({ gap, formingTime }) => shapes.push({
          kind: 'zone', from: formingTime, to: gap.mitigated ? gap.endTime : null, top: gap.top, bottom: gap.bottom,
          color: gap.direction === 'bullish' ? settings.fvg.bullColor : settings.fvg.bearColor, width: 1 }));
        structureOverlayEventsRef.current.forEach(({ event }) => shapes.push({
          kind: 'break', from: event.pivotTime, to: event.breakTime, price: event.price, width: settings.structure.lineWidth, labelled: settings.structure.textSize !== 'none',
          color: event.direction === 'bullish' ? settings.structure.bullishColor : settings.structure.bearishColor }));
        (api.drawing?.engine.getDrawings() ?? []).forEach(drawing => {
          const [first, last] = drawing.points;
          if (!first || drawing.id.startsWith('auto-') || (drawing.tool !== 'HorizontalLine' && drawing.tool !== 'HorizontalRay' && !(drawing.tool === 'TrendLine' && last && last.price === first.price))) return;
          const times = drawing.points.map(point => Number(point.time));
          shapes.push({ kind: 'level', price: first.price, from: drawing.tool === 'HorizontalLine' ? null : Math.min(...times), to: drawing.tool === 'TrendLine' ? Math.max(...times) : null,
            color: drawing.style.color ?? style.vwapColor, width: drawing.style.width ?? 1, labelled: false });
        });
        return shapes;
      };
      let unshare = () => {};
      const levelPrimitive: ISeriesPrimitive<Time> = {
        attached: ({ requestUpdate }) => { unshare = sharePaintedShapes(chart, readPaintedShapes); levelUpdateBinding.attach(requestUpdate); },
        detached: () => { unshare(); levelUpdateBinding.detach(); },
        paneViews: () => [{ zOrder: () => 'bottom', renderer: () => levelRenderer }],
        priceAxisViews,
      };
      series.attachPrimitive(levelPrimitive);
      overlayArtifactsRef.current.primitives.push(levelPrimitive);
    }

    const entryTime = nearestCandleTime(visibleCandles, asUnix(trade.entryTime || trade.entryDate, entryMs));
    const exitTime = nearestCandleTime(visibleCandles, asUnix(trade.timestamp || trade.exitDate, exitMs));
    const isLong = String(trade.direction).toLowerCase() === 'long';
    // Kotva grafu dne není obchod — žádné ENTRY/EXIT značky.
    overlayArtifactsRef.current.markers.push(createSeriesMarkers(series, replayActive || trade.executionHistory || trade.accountId === DAY_ANCHOR_ACCOUNT_ID ? [] : [
      {
        time: entryTime,
        position: isLong ? 'belowBar' as const : 'aboveBar' as const,
        color: chartStyle.entry,
        shape: isLong ? 'arrowUp' as const : 'arrowDown' as const,
        text: entryFvg ? 'ENTRY FVG' : 'ENTRY',
      },
      {
        time: exitTime,
        position: isLong ? 'aboveBar' as const : 'belowBar' as const,
        color: chartStyle.exit,
        shape: isLong ? 'arrowDown' as const : 'arrowUp' as const,
        text: 'EXIT',
      },
    ].sort((a, b) => Number(a.time) - Number(b.time))));

    const engine = api.drawing?.engine;
    if (engine) {
      drawingSelectionUnsubscribeRef.current?.();
      if (!hideDrawingToolbar) {
        // Engine emituje change na KAŽDÝ pohyb tažené kresby a tenhle sync
        // dřív pokaždé vyrobil nový objekt `{engine, drawing}` → setState →
        // re-render celé komponenty grafu na každý pohyb myši (naměřeno:
        // ~1 commit/pohyb à 15 ms — hlavní zdroj sekání při tažení). Engine
        // kresbu mutuje na místě, takže dokud výběr ukazuje na tentýž objekt,
        // stav se nemění; plovoucí toolbar se na novou pozici přesune jedním
        // trailing překreslením po zklidnění gesta.
        const scheduleSelectionRefresh = () => {
          if (selectionRefreshTimerRef.current !== null) window.clearTimeout(selectionRefreshTimerRef.current);
          selectionRefreshTimerRef.current = window.setTimeout(() => {
            selectionRefreshTimerRef.current = null;
            setSelectedDrawing(current => (current ? { ...current } : current));
            setSelectedFib(current => (current ? { ...current } : current));
          }, 160);
        };
        const syncSelectedDrawing = () => {
          const selectedId = engine.getSelectedId();
          const selected = selectedId ? engine.getById(selectedId) : undefined;
          if (selected?.tool === 'FibRetracement') {
            setSelectedFib(current => {
              if (current && current.engine === engine && current.drawing === selected) {
                scheduleSelectionRefresh();
                return current;
              }
              return { engine, drawing: selected as FibDrawing };
            });
            setSelectedDrawing(null);
            setDrawingSettingsOpen(false);
          } else {
            setSelectedFib(null);
            setFibSettingsOpen(false);
            setSelectedDrawing(current => {
              if (!selected || selected.id.startsWith('auto-')) return null;
              if (current && current.engine === engine && current.drawing === selected) {
                scheduleSelectionRefresh();
                return current;
              }
              return { engine, drawing: selected };
            });
            if (!selected || selected.id.startsWith('auto-')) setDrawingSettingsOpen(false);
            else if (selected.tool === 'Text' && !selected.style.text?.trim()) setDrawingSettingsOpen(true);
          }
        };
        syncSelectedDrawing();
        drawingSelectionUnsubscribeRef.current = engine.onChange(syncSelectedDrawing);
      }
      drawingMagnetCleanupRef.current?.();
      const resolveMagnetPoint = createDrawingMagnetResolver(
        () => drawingMagnetSourcesRef.current,
        {
          timeToX: time => chart.timeScale().timeToCoordinate(time as UTCTimestamp),
          priceToY: price => series.priceToCoordinate(price),
          onSnap: point => {
            updateExactCrosshair(
              chart.timeScale().timeToCoordinate(point.time as UTCTimestamp),
              series.priceToCoordinate(point.price),
              point.time,
              point.price,
            );
            if (magnetFirstAnchorPreviewRef.current) {
              // CrosshairMove fires after Lightweight Charts has processed the
              // pointer, so the first-anchor preview can be applied immediately
              // without a frame-delayed update that lags behind a moving mouse.
              magnetCrosshairUpdatingRef.current = true;
              chart.setCrosshairPosition(point.price, point.time as UTCTimestamp, series);
              queueMicrotask(() => { magnetCrosshairUpdatingRef.current = false; });
              return;
            }
            magnetPendingSnapRef.current = point;
            magnetCrosshairUpdatingRef.current = true;
            chart.setCrosshairPosition(point.price, point.time as UTCTimestamp, series);
            if (magnetCrosshairFrameRef.current !== null) return;
            magnetCrosshairFrameRef.current = window.requestAnimationFrame(() => {
              // Throttle to one update per paint while always using the newest
              // snap target. Cancelling and rescheduling here would debounce
              // the preview until the pointer stopped moving.
              const pending = magnetPendingSnapRef.current;
              if (pending) chart.setCrosshairPosition(pending.price, pending.time as UTCTimestamp, series);
              magnetPendingSnapRef.current = null;
              magnetCrosshairUpdatingRef.current = false;
              magnetCrosshairFrameRef.current = null;
            });
          },
        },
      );
      drawingMagnetResolverRef.current = resolveMagnetPoint;
      const priceLevelMagnet = createPriceLevelMagnet(
        () => drawingMagnetSourcesRef.current,
        {
          priceToY: price => series.priceToCoordinate(price),
          visibleTimeRange: () => {
            const range = chart.timeScale().getVisibleRange();
            return range ? { from: Number(range.from), to: Number(range.to) } : null;
          },
        },
      );
      drawingMagnetCleanupRef.current = installDrawingMagnet(
        engine,
        resolveMagnetPoint,
        // Jen telefon: prst drží úchyt u levého okraje boxu, ne u svíčky, na kterou míří.
        price => (phoneLayoutRef.current ? priceLevelMagnet(price) : null),
        // Přesun celé kresby: přichytává se z nepřichycené polohy, tvar kresby zůstává.
        { drag: () => (api.drawing as unknown as { drag?: { id: string; kind: string } | null } | undefined)?.drag ?? null, level: priceLevelMagnet },
      );
      // Průběh Long/Short boxu jako v TradingView: po zasažení entry čárkovaná
      // čára k aktuální ceně a box se vyplňuje — v přehrávání i na běžném
      // grafu (bez přehrávání jsou „viditelné“ všechny svíčky).
      {
        // Výplň průběhu pod svíčkami (jako box), čárkovaná čára nad nimi.
        const positionProgressRenderer = (layer: 'bottom' | 'top'): IPrimitivePaneRenderer => ({
          draw: target => {
            target.useMediaCoordinateSpace(({ context }) => {
              let replayCandles = visibleCandlesRef.current;
              if (!replayCandles.length || !showManagedPositionBoxesRef.current) return;
              // Plynulé přehrávání kreslí poslední svíčku postupně přímo do
              // grafu — průběh (čárkovaná čára, výplň) jede s ní, ne s už
              // celou svíčkou z dat.
              const last = replayCandles[replayCandles.length - 1];
              const drawn = api.controller.getBars().at(-1);
              if (drawn && drawn.ts === last.time * 1_000 && (drawn.close !== last.close || drawn.high !== last.high || drawn.low !== last.low)) {
                replayCandles = [...replayCandles.slice(0, -1), { ...last, open: drawn.open, high: drawn.high, low: drawn.low, close: drawn.close }];
              }
              context.save();
              engine.getDrawings().filter(isPositionDrawing).forEach(drawing => {
                const progress = calculatePositionProgress(drawing, replayCandles);
                if (!progress) return;
                const startX = chart.timeScale().timeToCoordinate(progress.entryTime as UTCTimestamp);
                const currentX = chart.timeScale().timeToCoordinate(progress.currentTime as UTCTimestamp);
                const entryY = series.priceToCoordinate(progress.entryPrice);
                const currentY = series.priceToCoordinate(progress.currentPrice);
                if (startX === null || currentX === null || entryY === null || currentY === null) return;
                const settings = drawing.style.position;
                const progressColor = progress.profitable
                  ? settings?.targetColor ?? '#26a69a80'
                  : settings?.stopColor ?? '#ef535080';
                if (layer === 'bottom') {
                  context.fillStyle = colorWithOpacity(progressColor, 0.34);
                  context.fillRect(
                    Math.min(startX, currentX),
                    Math.min(entryY, currentY),
                    Math.max(1, Math.abs(currentX - startX)),
                    Math.max(1, Math.abs(currentY - entryY)),
                  );
                }
                if (layer === 'top' && chartSettingsRef.current.trading.tradeLines) {
                  context.beginPath();
                  context.moveTo(startX, entryY);
                  context.lineTo(currentX, currentY);
                  context.strokeStyle = isDarkRef.current ? 'rgba(255,255,255,.78)' : 'rgba(51,65,85,.72)';
                  context.lineWidth = 1;
                  context.setLineDash([3, 4]);
                  context.stroke();
                }
              });
              context.restore();
            });
          },
        });
        const progressBottom = positionProgressRenderer('bottom');
        const progressTop = positionProgressRenderer('top');
        const positionProgressPrimitive: ISeriesPrimitive<Time> = {
          attached: ({ requestUpdate }) => { positionProgressPrimitiveRequestUpdateRef.current = requestUpdate; },
          detached: () => { positionProgressPrimitiveRequestUpdateRef.current = null; },
          paneViews: () => [
            { zOrder: () => 'bottom', renderer: () => progressBottom },
            { zOrder: () => 'top', renderer: () => progressTop },
          ],
        };
        series.attachPrimitive(positionProgressPrimitive);
        overlayArtifactsRef.current.primitives.push(positionProgressPrimitive);
        positionProgressUnsubscribeRef.current = engine.onChange(() => {
          positionProgressPrimitiveRequestUpdateRef.current?.();
        });
      }
      engine.getDrawings()
        .filter(drawing => drawing.id.startsWith('auto-'))
        .forEach(drawing => engine.remove(drawing.id));
      const commitOnce = (drawing: Parameters<typeof engine.commit>[0]) => {
        if (!engine.getById(drawing.id)) engine.commit(drawing);
      };
      const entry = Number(trade.entryPrice);
      const stop = Number(trade.stopLoss);
      const target = Number(trade.takeProfit);
      const riskEnd = nearestCandleTime(visibleCandles, Math.max(
        Number(exitTime),
        Number(entryTime) + Math.max(10, timeframeMinutes(timeframe)) * 60,
      ));
      if (!replayActive && !trade.executionHistory && Number.isFinite(entry) && entry > 0 && Number.isFinite(stop) && stop > 0) {
        commitOnce({
          id: `auto-risk-${trade.id}`,
          tool: 'Rectangle',
          points: [{ time: Number(entryTime), price: entry }, { time: Number(riskEnd), price: stop }],
          style: { color: chartStyle.positionRiskBorder, width: 1, dashed: false, fill: chartStyle.positionRiskFill },
        });
        if (Number.isFinite(target) && target > 0) {
          commitOnce({
            id: `auto-target-${trade.id}`,
            tool: 'Rectangle',
            points: [{ time: Number(entryTime), price: entry }, { time: Number(riskEnd), price: target }],
            style: { color: chartStyle.positionTargetBorder, width: 1, dashed: false, fill: chartStyle.positionTargetFill },
          });
        }
      }
      {
        const fvgRenderer: IPrimitivePaneRenderer = {
          draw: target => {
            target.useMediaCoordinateSpace(({ context, mediaSize }) => {
              context.save();
              const fvgStyle = indicatorSettingsRef.current.fvg;
              const xCoordinates = new Map<number, number | null>();
              const yCoordinates = new Map<number, number | null>();
              // The primitive is intentionally attached once. Always read the
              // current replay window through the ref instead of capturing the
              // candles that existed when replay started.
              const currentVisibleCandles = visibleCandlesRef.current;
              const firstVisibleTime = currentVisibleCandles[0]?.time ?? Number.NEGATIVE_INFINITY;
              // Tvořící se bar za daty grafu (živá svíčka) je v grafu taky —
              // zaplnění jím se kreslí na něm, ne na pravém okraji.
              const lastVisibleTime = Math.max(
                currentVisibleCandles[currentVisibleCandles.length - 1]?.time ?? Number.POSITIVE_INFINITY,
                fvgFormingBarsRef.current.at(-1)?.time ?? Number.NEGATIVE_INFINITY,
              );
              // Aktivní FVG doprava: až k cenové ose, nebo N svíček za
              // poslední svíčku (jako Pine `bar_index + 20`).
              let projectedRightX = mediaSize.width;
              if (fvgStyle.extendRight === 'bars' && Number.isFinite(lastVisibleTime)) {
                const lastX = chart.timeScale().timeToCoordinate(lastVisibleTime as UTCTimestamp);
                const bars = Math.max(1, Math.min(500, Math.round(Number(fvgStyle.extendBars) || 1)));
                if (lastX !== null) projectedRightX = lastX + bars * chart.timeScale().options().barSpacing;
              }
              const xForTime = (time: number, projectAtRightEdge = false) => {
                // An active FVG is projected into the empty space on the
                // right — always, even when its data end a bar before the
                // chart (entry FVG from the data vs. a live candle appended
                // by `updateBar`). A gap mitigated by the currently revealed
                // replay candle must instead end on that candle immediately.
                if (projectAtRightEdge || time > lastVisibleTime) return projectedRightX;
                if (time <= firstVisibleTime) return 0;
                if (!xCoordinates.has(time)) {
                  xCoordinates.set(time, chart.timeScale().timeToCoordinate(time as UTCTimestamp));
                }
                return xCoordinates.get(time) ?? null;
              };
              const yForPrice = (price: number) => {
                if (!yCoordinates.has(price)) yCoordinates.set(price, series.priceToCoordinate(price));
                return yCoordinates.get(price) ?? null;
              };
              const activeFvgLimit = Math.max(1, Math.min(30, Number(fvgStyle.maxCount) || 1));
              const { regular: regularRenderedFvgs, entry: entryRenderedFvgs } = renderedFvgsRef.current;
              const visibleRenderedFvgs = [
                ...regularRenderedFvgs
                  .filter(item => item.formingTime <= lastVisibleTime && item.gap.endTime >= firstVisibleTime)
                  .slice(-activeFvgLimit * 2),
                ...entryRenderedFvgs.filter(item => item.formingTime <= lastVisibleTime && item.gap.endTime >= firstVisibleTime),
              ];
              // Běžné i HTF FVG stejnou cestou, jen vlastní barvy, Mitig % a text.
              type GapPaintStyle = {
                bullColor: string; bearColor: string; bullOpacity: number; bearOpacity: number;
                mitigatedTransparency: number; labelText: string; labelColor: string;
              };
              const paintGaps = (items: ReadonlyArray<{ gap: FairValueGap; formingTime: number }>, style: GapPaintStyle) => {
                const mitigatedFill = colorWithOpacity('#808080', (100 - style.mitigatedTransparency) / 100);
                items.forEach(({ gap, formingTime }) => {
                  const drawSegment = (
                    startTime: number,
                    endTime: number,
                    topPrice: number,
                    bottomPrice: number,
                    fill: string,
                    projectAtRightEdge = false,
                  ) => {
                    const startX = xForTime(startTime);
                    const endX = xForTime(endTime, projectAtRightEdge);
                    const topY = yForPrice(topPrice);
                    const bottomY = yForPrice(bottomPrice);
                    if (startX === null || endX === null || topY === null || bottomY === null) return;
                    const left = Math.max(0, Math.min(startX, endX));
                    const right = Math.min(mediaSize.width, Math.max(startX, endX));
                    const top = Math.max(0, Math.min(topY, bottomY));
                    const bottom = Math.min(mediaSize.height, Math.max(topY, bottomY));
                    if (right <= left || bottom <= top) return;
                    context.fillStyle = fill;
                    context.fillRect(left, top, right - left, bottom - top);
                  };
                  const baseColor = gap.direction === 'bullish'
                    ? style.bullColor
                    : style.bearColor;
                  const baseOpacity = (gap.direction === 'bullish' ? style.bullOpacity : style.bearOpacity) / 100;
                  // Pine uses color.new(..., 85) after the first touch, i.e. a
                  // fixed 15% opacity regardless of the original fill opacity.
                  const activeFill = colorWithOpacity(baseColor, gap.touched ? 0.15 : baseOpacity);

                  // Pine creates the first box at bar_index - 1. Starting at the
                  // middle candle's centre and drawing below the candles removes
                  // the visible inter-bar gap while preserving that geometry.
                  let stageStart = formingTime;
                  let stageTop = gap.top;
                  let stageBottom = gap.bottom;
                  gap.mitigationSteps.forEach(step => {
                    drawSegment(stageStart, step.time, stageTop, stageBottom, activeFill);
                    stageStart = step.time;
                    stageTop = step.remainingTop;
                    stageBottom = step.remainingBottom;
                  });
                  drawSegment(
                    stageStart,
                    gap.endTime,
                    stageTop,
                    stageBottom,
                    activeFill,
                    !gap.mitigated,
                  );

                  // Every confirmed partial wick adds a persistent grey strip
                  // from that candle onward, producing the same stepped fill as
                  // the TradingView box-array implementation.
                  gap.mitigationSteps.forEach(step => {
                    drawSegment(
                      step.time,
                      gap.endTime,
                      step.filledTop,
                      step.filledBottom,
                      mitigatedFill,
                      !gap.mitigated,
                    );
                  });

                  if (style.labelText && !gap.mitigated) {
                    const endX = fvgStyle.extendRight === 'bars' ? projectedRightX : xForTime(gap.endTime);
                    const topY = yForPrice(stageTop);
                    const bottomY = yForPrice(stageBottom);
                    if (endX !== null && topY !== null && bottomY !== null) {
                      const fontSize = fvgStyle.labelSize === 'tiny' ? 9 : fvgStyle.labelSize === 'medium' ? 13 : 11;
                      context.font = `500 ${fontSize}px ${chartStyle.fontFamily}`;
                      context.textAlign = 'right';
                      context.textBaseline = 'middle';
                      context.fillStyle = style.labelColor;
                      context.fillText(style.labelText, Math.min(mediaSize.width - 4, endX - 4), (topY + bottomY) / 2);
                    }
                  }
                });
              };
              paintGaps(visibleRenderedFvgs, {
                bullColor: fvgStyle.bullColor,
                bearColor: fvgStyle.bearColor,
                bullOpacity: fvgStyle.bullOpacity ?? fvgStyle.fillOpacity,
                bearOpacity: fvgStyle.bearOpacity ?? fvgStyle.fillOpacity,
                mitigatedTransparency: fvgStyle.mitigatedTransparency,
                labelText: fvgStyle.labelText,
                labelColor: fvgStyle.labelColor,
              });
              paintGaps(renderedFvgsRef.current.htf
                .filter(item => item.formingTime <= lastVisibleTime && item.gap.endTime >= firstVisibleTime), {
                bullColor: fvgStyle.htfBullColor,
                bearColor: fvgStyle.htfBearColor,
                bullOpacity: fvgStyle.htfBullOpacity,
                bearOpacity: fvgStyle.htfBearOpacity,
                mitigatedTransparency: fvgStyle.htfMitigatedTransparency,
                labelText: fvgStyle.htfLabelText || fvgStyle.htfTimeframe,
                labelColor: fvgStyle.htfLabelColor,
              });
              context.restore();
            });
          },
        };
        const fvgUpdateBinding = createPrimitiveUpdateBinding(fvgPrimitiveRequestUpdateRef);
        const fvgPrimitive: ISeriesPrimitive<Time> = {
          attached: ({ requestUpdate }) => fvgUpdateBinding.attach(requestUpdate),
          detached: fvgUpdateBinding.detach,
          paneViews: () => [{
            zOrder: () => 'bottom',
            renderer: () => fvgRenderer,
          }],
        };
        series.attachPrimitive(fvgPrimitive);
        overlayArtifactsRef.current.primitives.push(fvgPrimitive);
      }
      const structureStyle = indicatorSettingsRef.current.structure;
      if (!replayActive) structureOverlayEventsRef.current.forEach(({ event }) => commitOnce(structureDrawing(event, structureStyle)));

      // CandleKit does not currently provide a text drawing tool. Render the
      // market-structure caption as a tiny series primitive so it remains
      // anchored to the exact price and midpoint of its line while panning or
      // scaling, just like the TradingView indicator label.
      const structureLabelRenderer: IPrimitivePaneRenderer = {
        draw: target => {
          target.useMediaCoordinateSpace(({ context, mediaSize }) => {
            context.save();
            const currentStructureStyle = indicatorSettingsRef.current.structure;
            // „Bez textu“: jen čára (v přehrávání ji kreslí tenhle primitiv).
            const structureText = currentStructureStyle.textSize !== 'none';
            const structureFontSize = currentStructureStyle.textSize === 'tiny'
              ? 9 : currentStructureStyle.textSize === 'small' ? 10 : currentStructureStyle.textSize === 'large' ? 14 : 12;
            context.font = `600 ${structureFontSize}px ${chartStyle.fontFamily}`;
            context.textAlign = 'center';
            context.textBaseline = 'bottom';
            structureOverlayEventsRef.current.forEach(({ event, midpoint }) => {
              const startX = chart.timeScale().timeToCoordinate(event.pivotTime as UTCTimestamp);
              const endX = chart.timeScale().timeToCoordinate(event.breakTime as UTCTimestamp);
              const x = chart.timeScale().timeToCoordinate(midpoint as UTCTimestamp);
              const y = series.priceToCoordinate(event.price);
              if (x === null || y === null || x < 0 || x > mediaSize.width || y < 0 || y > mediaSize.height) return;
              // Replay structure is painted by one primitive instead of one
              // DrawingEngine object per event. Hundreds of individual
              // drawings made initial 1m session load and every replay step
              // progressively slower. Non-replay keeps the editable generated
              // drawings above; replay only needs deterministic indicator art.
              if (replayActive && startX !== null && endX !== null) {
                context.beginPath();
                context.strokeStyle = event.direction === 'bullish'
                  ? currentStructureStyle.bullishColor
                  : currentStructureStyle.bearishColor;
                context.lineWidth = currentStructureStyle.lineWidth;
                context.moveTo(startX, y);
                context.lineTo(endX, y);
                context.stroke();
              }
              if (!structureText) return;
              if (currentStructureStyle.textBackground) {
                const width = context.measureText(event.type).width + 6;
                context.fillStyle = colorWithOpacity(currentStructureStyle.textBackgroundColor, 0.9);
                context.fillRect(x - width / 2, y - structureFontSize - 5, width, structureFontSize + 4);
              }
              context.fillStyle = event.direction === 'bullish'
                ? currentStructureStyle.bullishColor
                : currentStructureStyle.bearishColor;
              context.fillText(event.type, x, y - 2);
            });
            context.restore();
          });
        },
      };
      const structureUpdateBinding = createPrimitiveUpdateBinding(structurePrimitiveRequestUpdateRef);
      const structureLabelPrimitive: ISeriesPrimitive<Time> = {
        attached: ({ requestUpdate }) => structureUpdateBinding.attach(requestUpdate),
        detached: structureUpdateBinding.detach,
        paneViews: () => [{
          // Static labels belong below the cursor. Keeping them on `top`
          // redraws every structure event for every crosshair frame.
          zOrder: () => 'normal',
          renderer: () => structureLabelRenderer,
        }],
      };
      series.attachPrimitive(structureLabelPrimitive);
      overlayArtifactsRef.current.primitives.push(structureLabelPrimitive);

      protectedDrawingsUnsubscribeRef.current?.();
      protectedDrawingsUnsubscribeRef.current = protectGeneratedDrawings(engine);
      engine.select(null);
    }

    unsubscribeVisibleRangeSafely(rangeSubscriptionRef.current);
    const handleVisibleRangeChange = () => {
      if (visibleLevelsRef.current) {
        // Lightweight Charts neposílá stabilnímu custom primitive vždy nový
        // paint v témže snímku jako rychlý posun osy. requestUpdate pouze
        // invaliduje existující vrstvu; nic nepřepočítává ani nemění viewport.
        levelsPrimitiveRequestUpdateRef.current?.();
      }
      if (visibleLevelsRef.current && !replayActive) {
        const range = chart.timeScale().getVisibleRange();
        if (range && typeof range.from === 'number' && typeof range.to === 'number') {
          const next = { from: range.from, to: range.to };
          if (levelViewportTimerRef.current !== null) window.clearTimeout(levelViewportTimerRef.current);
          levelViewportTimerRef.current = window.setTimeout(() => {
            levelViewportTimerRef.current = null;
            setLevelViewport(current => current?.from === next.from && current.to === next.to ? current : next);
          }, 100);
        }
      }
      // FVG nezávisí na záběru (posledních N od aktuální svíčky): posun jen
      // překreslí vrstvu, nic se nepřepočítává.
      if (visibleFvgRef.current || visibleHtfFvgRef.current) fvgPrimitiveRequestUpdateRef.current?.();
      if (expandingWindowRef.current) return;
      const logicalRange = chart.timeScale().getVisibleLogicalRange();
      if (!logicalRange) return;
      const currentCandles = candlesRef.current;
      const currentWindow = renderedCandleWindowRef.current;
      const currentVisibleCount = Math.max(0, currentWindow.end - currentWindow.start);
      // Start the network request while there is still scrollable chart space.
      // The exact visible time is restored after prepend, so this headroom
      // hides most provider latency without moving the user's viewport.
      // V replayi je okno vždy celá načtená série, takže obě hrany zůstávají
      // false a jediným důvodem k akci je dotažení historie od providera.
      const now = performance.now();
      const last = lastHistoryRange.current;
      const width = logicalRange.to - logicalRange.from;
      const rapid = now - last.at < 180 && last.from - logicalRange.from > width * 0.1;
      lastHistoryRange.current = { at: now, from: logicalRange.from };
      const reserve = liveSeries ? Math.max(160, Math.min(1600, Math.ceil(width * (rapid ? 5 : 2)))) : 160;
      const atLeftEdge = logicalRange.from < reserve;
      const nearLeftEdge = atLeftEdge && currentWindow.start > 0;
      const nearRightEdge = logicalRange.to > currentVisibleCount - 80 && currentWindow.end < currentCandles.length;
      const needsExternalHistory = olderHistoryDue(olderHistoryGateRef.current, {
        fromLogical: logicalRange.from, reserve,
        windowStart: currentWindow.start,
        hasLoader: Boolean(olderHistoryLoaderRef.current),
        loading: olderHistoryLoadingRef.current,
        firstTime: currentCandles[0]?.time,
      });
      if (!nearLeftEdge && !nearRightEdge && !needsExternalHistory) return;
      if (!replayActive) {
        const visibleRange = chart.timeScale().getVisibleRange();
        if (visibleRange) pendingVisibleRangeRef.current = visibleRange;
      }
      // A replay doesn't expand a local window. Its external read already
      // has a gate until settlement. A fixed timer would discard the user's
      // next wheel/click after a fast failure even though the read finished.
      if (!replayActive) {
        expandingWindowRef.current = true;
        const chunk = (compactMode ? COMPACT_WINDOW_BARS : INITIAL_WINDOW_BARS)[nearestBuiltinTimeframe(timeframe)].chunk;
        setCandleWindow(current => ({
          start: nearLeftEdge ? Math.max(0, current.start - chunk) : current.start,
          end: nearRightEdge ? Math.min(currentCandles.length, current.end + chunk) : current.end,
        }));
      }
      if (needsExternalHistory && currentCandles[0]) {
        markOlderHistoryRequested(olderHistoryGateRef.current, currentCandles[0].time);
        Promise.resolve().then(() => olderHistoryLoaderRef.current?.(currentCandles[0].time)).catch(() => undefined)
          .finally(() => settleOlderHistory(olderHistoryGateRef.current));
        if (!replayActive) window.setTimeout(() => { expandingWindowRef.current = false; }, 250);
      }
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleVisibleRangeChange);
    rangeSubscriptionRef.current = { chart, handler: handleVisibleRangeChange };

    // Detail: nový graf (otevření, start/konec přehrávání) vycentrovat ještě
    // před prvním vykreslením — ChartView dosadí data až po onReady (a tím
    // nastaví výchozí záběr u konce dat), mikroúloha proběhne po něm, ale před
    // snímkem. Odložené zaměření níže proběhne stejně.
    // Šířka grafu se při vytváření ještě pár snímků usazuje a knihovna při
    // změně velikosti drží pravý okraj — záběr proto krátce po vzniku grafu
    // obnovujeme při každé změně šířky.
    // Jen opravdu nový graf — přestavba overlayů volá onReady se stejnou instancí.
    if (centeredTradeView && chartApiInstanceRef.current !== api) {
      setViewportSettled(false);
      const settle = () => { if (apiRef.current === api && !pendingVisibleRangeRef.current) focusTrade(); };
      queueMicrotask(settle);
      const timeScale = chart.timeScale();
      timeScale.subscribeSizeChange(settle);
      // Dva snímky po odloženém zaměření níže je záběr usazený — graf se ukáže.
      window.setTimeout(() => window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
        if (apiRef.current === api) setViewportSettled(true);
      })), 0);
      window.setTimeout(() => {
        try { timeScale.unsubscribeSizeChange(settle); } catch { /* graf zanikl */ }
        setViewportSettled(true);
      }, 600);
    }

    window.setTimeout(() => {
      if (apiRef.current !== api) return;
      const pendingRange = pendingVisibleRangeRef.current;
      const anchored = pendingDataViewportRef.current;
      if (anchored && !replayActive && restoreChartViewport(api, anchored)) {
        pendingDataViewportRef.current = null;
        pendingVisibleRangeRef.current = null;
        restoredViewportApiRef.current = api;
      } else if (pendingRange && !replayActive) {
        const restore = (framesLeft: number) => {
          if (apiRef.current !== api || pendingVisibleRangeRef.current !== pendingRange) return;
          if (restoreInteractiveTimeRange(api, apiRef.current, pendingRange)) pendingVisibleRangeRef.current = null;
          else if (framesLeft > 0) window.requestAnimationFrame(() => restore(framesLeft - 1));
        };
        restore(2);
      } else if (replayActive && centeredTradeView) {
        pendingVisibleRangeRef.current = null;
        focusTrade();
      } else if (replayActive) {
        // A ready callback can run after a replay window replacement. Never
        // let a stale non-replay time range override the logical viewport.
        pendingVisibleRangeRef.current = null;
        const transition = replayStartTransitionRef.current;
        replayStartTransitionRef.current = null;
        if (transition && visibleCandles.length > 0) {
          const newestLogicalIndex = visibleCandles.length - 1;
          const initialRange = {
            from: newestLogicalIndex - transition.logicalSpan * transition.cutRatio,
            to: newestLogicalIndex + transition.logicalSpan * (1 - transition.cutRatio),
          };
          const targetRange = {
            from: newestLogicalIndex + 6 - transition.logicalSpan,
            to: newestLogicalIndex + 6,
          };
          chart.timeScale().setVisibleLogicalRange(initialRange);
          replayViewportTargetRef.current = targetRange;

          const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
          if (reducedMotion) {
            chart.timeScale().setVisibleLogicalRange(targetRange);
            replayViewportTargetRef.current = null;
          } else {
            const durationMs = 220;
            let startedAt: number | null = null;
            chartRootRef.current?.setAttribute('data-replay-start-transition', 'animating');
            const animate = (now: number) => {
              if (startedAt === null) startedAt = now;
              const progress = Math.min(1, (now - startedAt) / durationMs);
              const eased = 1 - Math.pow(1 - progress, 3);
              chart.timeScale().setVisibleLogicalRange({
                from: initialRange.from + (targetRange.from - initialRange.from) * eased,
                to: initialRange.to + (targetRange.to - initialRange.to) * eased,
              });
              if (progress < 1) {
                replayStartAnimationFrameRef.current = window.requestAnimationFrame(animate);
              } else {
                replayStartAnimationFrameRef.current = null;
                replayViewportTargetRef.current = null;
                chartRootRef.current?.setAttribute('data-replay-start-transition', 'complete');
              }
            };
            replayStartAnimationFrameRef.current = window.requestAnimationFrame(animate);
          }
        } else {
          const replayBars = compactMode ? 90 : 130;
          // Stejně jako po skoku zpět: šířka zůstává i u startu na začátku dat.
          chart.timeScale().setVisibleLogicalRange({
            from: visibleCandles.length - replayBars,
            to: visibleCandles.length + 6,
          });
        }
      } else if (newInstance && !initialViewport && !anchored && restoredViewportApiRef.current !== api) {
        focusTrade();
      }
      window.setTimeout(() => { expandingWindowRef.current = false; }, 50);
    }, 0);
  }, [candles, centeredTradeView, compactMode, displayedEntryFvg, entryFvg, entryMs, entryStructure, exitMs, focusTrade, fvgs, hideDrawingToolbar, initialViewport, olderHistoryLoading, onChartApiReady, onNeedOlderHistory, renderedCandleWindow, replayActive, showEntryFvg, showEntryStructure, structureEvents, timeframe, trade, visibleCandles, visibleFvg, visibleLevels, visibleStructure, isDark]);

  // Keep the callback given to the chart stable even though replay inputs
  // change on every candle. The imperative body still sees the newest data via
  // this ref when the chart becomes ready or an overlay rebuild is requested.
  const handleReadyLatestRef = useRef(handleReadyLatest);
  handleReadyLatestRef.current = handleReadyLatest;
  const handleReady = useCallback((api: ChartViewApi) => {
    handleReadyLatestRef.current(api);
    // Nastavení se aplikuje imperativně, takže potřebuje vědět o novém grafu.
    // Přestavba overlayů volá handleReady taky, ale se stejnou instancí.
    if (chartApiInstanceRef.current === api) return;
    chartApiInstanceRef.current = api;
    setChartApiEpoch(epoch => epoch + 1);
  }, []);

  // Detail drží jeden graf i přes start/konec přehrávání (bez nového
  // ChartView). Mimo přehrávání se struktura kreslí jako generované kresby
  // z celé série — bez přestavby by čáry BOS/CHoCH „z budoucnosti“ zůstaly
  // viset i v přehrávání. Jinde nový ChartView (klíč `:replay`) zařídí totéž.
  const previousReplayActiveRef = useRef(replayActive);
  useEffect(() => {
    if (previousReplayActiveRef.current === replayActive) return;
    previousReplayActiveRef.current = replayActive;
    const api = apiRef.current;
    if (!centeredTradeView || !api) return;
    handleReady(api);
  }, [centeredTradeView, handleReady, replayActive]);

  // Review týdne: jiný obchod = stejný graf, jen se záběr plynule přesune.
  // Přejezd startuje hned při kliknutí (událost z review, mimo React) —
  // překreslení panelů pak běží na pozadí a animaci nezdržuje. Kdyby událost
  // nepřišla (jiná cesta výběru), dojede záběr po změně obchodu.
  const reviewFocusRef = useRef<{ key: string; at: number } | null>(null);
  // Zvýraznění šipek po přepnutí (review). Začne hned při kliknutí ve vrstvě
  // ostatních obchodů (`continues`), hlavní vrstva ho po převzetí obchodu
  // dokončí bez nového nafouknutí. Čas se drží podle obchodu.
  const highlightRef = useRef<{ id: string; until: number; continues?: boolean } | null>(null);
  const highlightTradeIdRef = useRef<string | null>(reviewMode ? String(trade.id) : null);
  const contextLayersRef = useRef(new Map<string, JournalChartPrimitive>());
  // Cenová osa v review: svíčky v záběru + celý vybraný obchod (position box).
  // Rozsah se přelévá souběžně s přejezdem; obchod z jiné série (jiný kontrakt)
  // do osy nevstoupí, dokud nepřijdou jeho svíčky.
  const reviewPriceFocusRef = useRef<ReturnType<typeof createReviewPriceFocus> | null>(null);
  const reviewPriceIdRef = useRef<string | null>(null);
  const reviewTradesRef = useRef({ trade, contextTrades });
  reviewTradesRef.current = { trade, contextTrades };
  const reviewPriceRangeOf = useCallback((id: string) => {
    const { trade: shown, contextTrades: others } = reviewTradesRef.current;
    if (String(shown.id) === id) return { range: journalTradePriceRange(shown.executionHistory), inSeries: true };
    const other = others?.find(item => String(item.id) === id);
    return { range: journalTradePriceRange(other?.executionHistory), inSeries: Boolean(other) };
  }, []);
  const focusReviewPrice = useCallback((id: string, animateMs: number) => {
    const focus = reviewPriceFocusRef.current;
    if (!focus) return;
    const { range, inSeries } = reviewPriceRangeOf(id);
    reviewPriceIdRef.current = inSeries ? id : null;
    focus.focus(inSeries ? range : null, animateMs);
  }, [reviewPriceRangeOf]);
  useLayoutEffect(() => {
    const api = apiRef.current;
    if (!api || !reviewMode) return;
    const series = api.controller.getSeries() as ISeriesApi<'Candlestick'>;
    const focus = createReviewPriceFocus();
    reviewPriceFocusRef.current = focus;
    series.attachPrimitive(focus.primitive);
    focusReviewPrice(String(reviewTradesRef.current.trade.id), 0);
    return () => {
      if (reviewPriceFocusRef.current === focus) reviewPriceFocusRef.current = null;
      try { series.detachPrimitive(focus.primitive); } catch { /* Chart already disposed. */ }
    };
  }, [chartApiEpoch, focusReviewPrice, reviewMode]);
  // Hodnocení: najetí na krok průběhu obchodu zvýrazní jeho bod v grafu.
  // Platí pro každý graf (hodnocení na webu i v telefonu je graf detailu);
  // bez události z hodnocení primitivum nic nekreslí.
  const reviewPointRef = useRef<ReturnType<typeof createReviewPoint> | null>(null);
  useLayoutEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    const chart = api.controller.getChart();
    const series = api.controller.getSeries() as ISeriesApi<'Candlestick'>;
    const point = createReviewPoint(chart, series);
    reviewPointRef.current = point;
    series.attachPrimitive(point.primitive);
    const onPoint = (event: Event) => {
      const detail = (event as CustomEvent<{ atMs: number; price: number; color: string } | null>).detail;
      point.show(detail && Number.isFinite(detail.atMs) && Number.isFinite(detail.price) ? detail : null);
    };
    window.addEventListener(REVIEW_POINT_EVENT, onPoint);
    return () => {
      window.removeEventListener(REVIEW_POINT_EVENT, onPoint);
      if (reviewPointRef.current === point) reviewPointRef.current = null;
      try { series.detachPrimitive(point.primitive); } catch { /* Chart already disposed. */ }
    };
  }, [chartApiEpoch]);
  useEffect(() => {
    reviewPointRef.current?.setCandles(visibleCandles, timeframeMinutes(timeframe) * 60);
  }, [visibleCandles, timeframe, chartApiEpoch, reviewMode]);
  // Telefon: dotykový kříž nesmí zůstat viset. Knihovna ho po dlouhém podržení
  // drží do klepnutí přímo do grafu — klepnutí jinam (lišta, tlačítko) ho proto
  // ukončíme sami, stejně jako odchod z appky; přerušený dotyk se knihovně dořekne.
  useEffect(() => {
    const api = apiRef.current;
    if (!phoneLayout || !api) return undefined;
    let chart: IChartApi;
    let element: HTMLElement;
    try { chart = api.controller.getChart(); element = chart.chartElement(); } catch { return undefined; }
    const removeRepair = installTouchCancelRepair(element);
    const removeMouseGuard = installCompatMouseGuard(element);
    const exit = () => { if (touchCrosshairShownRef.current) exitTouchCrosshair(chart); };
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === 'mouse') return;
      if (tapEndsTouchCrosshair(event.target, element)) exit();
    };
    const onVisibility = () => { if (document.visibilityState !== 'visible') exit(); };
    document.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      removeRepair();
      removeMouseGuard();
      document.removeEventListener('pointerdown', onPointerDown, { capture: true });
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [chartApiEpoch, phoneLayout]);
  const startReviewFocus = useCallback((target: { entryMs: number; exitMs: number; id?: string }) => {
    const api = apiRef.current;
    const range = centeredTradeRangeRef.current(target);
    if (!api || !range) return false;
    try {
      const chart = api.controller.getChart();
      chart.priceScale('right').setAutoScale(true);
      if (target.id != null) focusReviewPrice(target.id, 520);
      animateReplayViewportTo(chart, chart.timeScale().getVisibleLogicalRange(), range, 520);
      return true;
    } catch { return false; }
  }, [animateReplayViewportTo, focusReviewPrice]);
  useEffect(() => {
    if (!reviewMode) return;
    const onFocus = (event: Event) => {
      const detail = (event as CustomEvent<{ entryMs: number; exitMs: number; id?: string }>).detail;
      if (!detail || !startReviewFocus(detail)) return;
      reviewFocusRef.current = { key: `${detail.entryMs}:${detail.exitMs}`, at: performance.now() };
      const layer = detail.id != null ? contextLayersRef.current.get(detail.id) : undefined;
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (layer && detail.id !== highlightTradeIdRef.current && !reducedMotion) {
        highlightTradeIdRef.current = detail.id!;
        highlightRef.current = { id: detail.id!, until: performance.now() + REVIEW_HIGHLIGHT_MS, continues: true };
        layer.highlight(REVIEW_HIGHLIGHT_MS);
      }
    };
    window.addEventListener(REVIEW_FOCUS_EVENT, onFocus);
    return () => window.removeEventListener(REVIEW_FOCUS_EVENT, onFocus);
  }, [reviewMode, startReviewFocus]);
  // Review: jiný kontrakt (rollover) = úplně jiná série svíček — záběr by
  // zůstal na starých indexech mimo obchod. Po výměně série obchod zaměřit.
  const reviewSeriesRef = useRef(rawCandles);
  useEffect(() => {
    if (!reviewMode || reviewSeriesRef.current === rawCandles) return;
    const previous = reviewSeriesRef.current;
    reviewSeriesRef.current = rawCandles;
    if (!previous.length || !rawCandles.length) return;
    // Stejná série jen prodloužená o živé svíčky (deník dne) — záběr nechat,
    // kde ho uživatel má. Jiný kontrakt má jinou cenu už v první svíčce.
    if (sameCandleSeries(previous, rawCandles)) return;
    const frame = window.requestAnimationFrame(() => window.requestAnimationFrame(() => focusTradeRef.current()));
    return () => window.cancelAnimationFrame(frame);
  }, [rawCandles, reviewMode]);
  const reviewTradeIdRef = useRef(String(trade.id));
  useEffect(() => {
    if (!reviewMode) return;
    const id = String(trade.id);
    if (reviewTradeIdRef.current === id) return;
    reviewTradeIdRef.current = id;
    // Přejezd už běží z kliknutí — nezačínat znovu.
    const started = reviewFocusRef.current;
    reviewFocusRef.current = null;
    if (started && started.key === `${entryMs}:${exitMs}` && performance.now() - started.at < 2000) {
      // Obchod z jiného kontraktu: osa ho zahrne až teď, se svými svíčkami.
      if (reviewPriceIdRef.current !== id) focusReviewPrice(id, 0);
      return;
    }
    startReviewFocus({ entryMs, exitMs, id });
  }, [entryMs, exitMs, focusReviewPrice, reviewMode, startReviewFocus, trade.id]);

  useEffect(() => {
    if (previousOverlayRebuildRef.current === overlayRebuildSignature) return;
    previousOverlayRebuildRef.current = overlayRebuildSignature;
    fvgPrimitiveRequestUpdateRef.current?.();
    levelsPrimitiveRequestUpdateRef.current?.();
    structurePrimitiveRequestUpdateRef.current?.();
    // Attached callback může být v témže React commitu krátce vyměněný.
    // Jeden coalesced paint v dalším snímku spolehlivě vyčistí starý canvas,
    // aniž by přestavoval overlay, autoscale nebo viewport.
    if (indicatorVisibilityPaintFrameRef.current === null) {
      indicatorVisibilityPaintFrameRef.current = window.requestAnimationFrame(() => {
        indicatorVisibilityPaintFrameRef.current = null;
        fvgPrimitiveRequestUpdateRef.current?.();
        levelsPrimitiveRequestUpdateRef.current?.();
        structurePrimitiveRequestUpdateRef.current?.();
      });
    }
    if (!replayActive) syncStructureLinesRef.current();
  }, [overlayRebuildSignature, replayActive, showEntryFvg, showEntryStructure, visibleFvg, visibleLevels, visibleStructure]);

  useEffect(() => () => {
    if (indicatorVisibilityPaintFrameRef.current !== null) window.cancelAnimationFrame(indicatorVisibilityPaintFrameRef.current);
  }, []);

  useLayoutEffect(() => {
    fvgPrimitiveRequestUpdateRef.current?.();
  }, [fvgPaintSignature, renderedFvgs]);

  useLayoutEffect(() => {
    levelsPrimitiveRequestUpdateRef.current?.();
  }, [liquidityLevels, indicatorSettings.levels]);

  useLayoutEffect(() => {
    structurePrimitiveRequestUpdateRef.current?.();
  }, [replayActive, replayCursorTime, structureOverlayEvents]);

  useLayoutEffect(() => {
    positionProgressPrimitiveRequestUpdateRef.current?.();
  }, [chartSettings.trading.tradeLines, replayActive, replayCursorTime, showManagedPositionBoxes, visibleCandles]);

  // Review: po změně obchodu se jeho šipky na chvíli ukážou jako „najeté“.
  // Čas se drží podle obchodu, ať ho převezme i znovu vytvořená vrstva.
  // Review: šipky všech obchodů týdne se v jedné svíčce skládají nad sebe
  // (podle času obchodu — vybraný obchod po přepnutí neposkočí).
  const arrowStacks = useMemo(() => reviewMode ? createJournalArrowStacks() : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nový registr pro nové svíčky/obchody týdne
    [reviewMode, contextTrades, visibleCandles, timeframe]);
  const stackOptionOf = (other: Trade) => arrowStacks ? {
    registry: arrowStacks, key: String(other.id),
    order: other.executionHistory?.fills.reduce((min, fill) => Math.min(min, fill.at), Infinity) ?? Infinity,
  } : undefined;
  useLayoutEffect(() => {
    const api = apiRef.current;
    if (!api || (replayActive && !journalHistoryInReplay) || !trade.executionHistory) return;
    const series = api.controller.getSeries() as ISeriesApi<'Candlestick'>;
    // Journal history is loaded as 1m bars; higher timeframes aggregate those
    // same bars and must not hide an absent minute inside an otherwise present bar.
    const coverage = { candles: rawCandles, intervalSeconds: 60 };
    const tradedRoot = resolveNasdaqFuturesRoot(undefined, trade.symbol || trade.instrument);
    const id = String(trade.id);
    if (reviewMode && highlightTradeIdRef.current !== id) {
      highlightTradeIdRef.current = id;
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      highlightRef.current = reducedMotion ? null : { id, until: performance.now() + REVIEW_HIGHLIGHT_MS };
    }
    const highlightMs = highlightRef.current?.id === id ? Math.max(0, highlightRef.current.until - performance.now()) : 0;
    const highlightContinues = highlightMs > 0 && Boolean(highlightRef.current?.continues);
    const position = showManagedPositionBoxes ? createJournalPositionPrimitive(trade,
      // Barvy boxu jsou sdílené s nástrojem Long/Short Position z backtestu.
      getDrawingStyleDefault(trade.direction === 'Short' ? 'ShortPosition' : 'LongPosition', DEFAULT_STYLE),
      // Detail má na ose jen vstup a výstup (TradeMarketChart) — box bez štítků.
      visibleCandles, timeframeMinutes(timeframe) * 60, chartSettings.trading.orderPriceLabels && !centeredTradeView, coverage) : null;
    const primitive = createJournalChartPrimitive(trade.executionHistory, visibleCandles,
      timeframeMinutes(timeframe) * 60, api.controller.getChart(), series, coverage,
      { direction: trade.direction, autoscaleLevels: centeredTradeView, highlightMs, highlightContinues, arrowStacks: stackOptionOf(trade), hideResultLabel: hideTradeResult,
        // Obchod bez position boxu (jen SL, jen TP, SL až po vstupu, bez obou)
        // dostane výsledkový box a štítek, co při vstupu chybělo.
        resultBox: showManagedPositionBoxes ? position == null : undefined, protectionNote: true, isDark,
        // Hodnota bodu podle kontraktu obchodu, ne podle zobrazeného grafu (MNQ/NQ).
        pointValue: tradedRoot === 'NQ' ? 20 : 2, instrument: tradedRoot });
    // Vstupní limity/stopy (i zrušené pokusy před vstupem) pod šipkami obchodu.
    const entryOrders = trade.executionHistory.entryOrders?.length
      ? createEntryOrdersPrimitive(trade.executionHistory.entryOrders, visibleCandles, timeframeMinutes(timeframe) * 60,
        api.controller.getChart(), series, coverage, { isDark, pointValue: tradedRoot === 'NQ' ? 20 : 2 }) : null;
    if (position) series.attachPrimitive(position);
    series.attachPrimitive(primitive);
    // Až po obchodu: bublina příkazu musí být nad šipkami (linky jsou pod nimi).
    if (entryOrders) series.attachPrimitive(entryOrders);
    return () => {
      try {
        series.detachPrimitive(primitive);
        if (entryOrders) series.detachPrimitive(entryOrders);
        if (position) series.detachPrimitive(position);
      } catch { /* Chart already disposed. */ }
    };
  }, [chartApiEpoch, replayActive, journalHistoryInReplay, centeredTradeView, trade, timeframe, visibleCandles, rawCandles, showManagedPositionBoxes, chartSettings.trading.orderPriceLabels, reviewMode, arrowStacks, hideTradeResult, isDark]);

  // Review týdne: ostatní obchody týdne. Vytvoří se jednou pro týden (ne při
  // každém přepnutí — to by přepnutí zasekávalo); vybraný obchod se ve vrstvě
  // jen skryje, kreslí ho hlavní vrstva výše i s popiskem a najetím.
  const reviewSelectedIdRef = useRef(String(trade.id));
  reviewSelectedIdRef.current = String(trade.id);
  useLayoutEffect(() => {
    const api = apiRef.current;
    // V replayi je kreslí taky — workspace je posílá už oříznuté ke kurzoru.
    if (!api || !reviewMode || (replayActive && !journalHistoryInReplay) || !contextTrades?.length) return;
    const series = api.controller.getSeries() as ISeriesApi<'Candlestick'>;
    const coverage = { candles: rawCandles, intervalSeconds: 60 };
    const layersById = contextLayersRef.current;
    layersById.clear();
    const boxes: ISeriesPrimitive<Time>[] = [];
    const others = contextTrades.filter(other => other.executionHistory).map(other => {
      const id = String(other.id);
      const hidden = () => reviewSelectedIdRef.current === id;
      // Position box (bez štítků na ose; vybraný kreslí hlavní vrstva).
      const box = showManagedPositionBoxes ? createJournalPositionPrimitive(other,
        getDrawingStyleDefault(other.direction === 'Short' ? 'ShortPosition' : 'LongPosition', DEFAULT_STYLE),
        visibleCandles, timeframeMinutes(timeframe) * 60, false, coverage) : null;
      if (box) boxes.push({ ...box, paneViews: () => hidden() ? [] : box.paneViews?.() ?? [], priceAxisViews: () => [] } as ISeriesPrimitive<Time>);
      const root = resolveNasdaqFuturesRoot(undefined, other.symbol || other.instrument);
      const layer = createJournalChartPrimitive(other.executionHistory!, visibleCandles, timeframeMinutes(timeframe) * 60,
        api.controller.getChart(), series, coverage,
        { direction: other.direction, muted: true, pointValue: root === 'NQ' ? 20 : 2, instrument: root, isHidden: hidden,
          // Bez position boxu výsledkový box, stejně jako u vybraného obchodu.
          resultBox: showManagedPositionBoxes ? box == null : undefined,
          arrowStacks: stackOptionOf(other) });
      layersById.set(id, layer);
      return layer;
    });
    const layers = [...boxes, ...others];
    layers.forEach(layer => series.attachPrimitive(layer));
    return () => {
      layersById.clear();
      try { layers.forEach(layer => series.detachPrimitive(layer)); } catch { /* Chart already disposed. */ }
    };
  }, [chartApiEpoch, contextTrades, rawCandles, replayActive, journalHistoryInReplay, reviewMode, showManagedPositionBoxes, timeframe, visibleCandles, arrowStacks]);

  useLayoutEffect(() => {
    const engine = apiRef.current?.drawing?.engine;
    if (!engine) return;
    const prefix = 'auto-managed-position-';
    const latestTime = visibleCandles.at(-1)?.time ?? replayCursorTime;
    const desired = replayActive && latestTime !== null
      ? managedPositionBoxes.map(box => managedPositionDrawing(
          box,
          Number(latestTime) + timeframeMinutes(timeframe) * 60 * 5,
          timeframeMinutes(timeframe) * 60,
          chartSettings.trading.orderPriceLabels,
          { cursorTime: Number(latestTime), dimPercent: chartSettings.trading.pendingBoxDimPercent, anchor: chartSettings.trading.pendingBoxAnchor },
        ))
      : [];
    const desiredIds = new Set(desired.map(drawing => drawing.id));

    const obsolete = engine.getDrawings()
      .filter(drawing => drawing.id.startsWith(prefix) && !desiredIds.has(drawing.id));
    const changed = desired.flatMap(drawing => {
      const current = engine.getById(drawing.id);
      const pointsChanged = !current || current.points.length !== drawing.points.length
        || current.points.some((point, index) => point.time !== drawing.points[index].time
          || point.price !== drawing.points[index].price);
      const labelsChanged = (current && isPositionDrawing(current) ? current.style.position?.priceLabels : undefined)
        !== drawing.style.position?.priceLabels;
      const stateChanged = current && isPositionDrawing(current) ? current.style.executionState !== drawing.style.executionState : true;
      const pendingStyleChanged = drawing.style.executionState === 'pending' && current?.style.color !== drawing.style.color;
      return pointsChanged || labelsChanged || stateChanged || pendingStyleChanged ? [{ drawing, pointsChanged, labelsChanged, stateChanged, pendingStyleChanged }] : [];
    });
    // An unchanged HTF timestamp (or no open position) needs no mutation and
    // no new snapshot/listener over every protected drawing in the workspace.
    if (!obsolete.length && !changed.length) return;
    protectedDrawingsUnsubscribeRef.current?.();
    obsolete.forEach(drawing => engine.remove(drawing.id));
    changed.forEach(({ drawing, pointsChanged, labelsChanged, stateChanged, pendingStyleChanged }) => {
      if (!engine.getById(drawing.id)) engine.commit(drawing);
      else {
        if (pointsChanged) engine.setPoints(drawing.id, drawing.points);
        // setStyle repaints the existing primitive, including while replay is paused.
        if (labelsChanged || stateChanged || pendingStyleChanged) engine.setStyle(drawing.id, drawing.style);
      }
    });
    protectedDrawingsUnsubscribeRef.current = protectGeneratedDrawings(engine);
    // Odznačit smíme jen vlastní vygenerovaný box, který si `commit` označil
    // sám. Plošné `select(null)` tady bralo výběr i uživateli: efekt běží při
    // každém replay ticku, takže kliknutá kresba se odznačila dřív, než se
    // stihl otevřít její panel.
    const selectedId = engine.getSelectedId();
    if (selectedId && selectedId.startsWith(prefix)) engine.select(null);
    positionProgressPrimitiveRequestUpdateRef.current?.();
  }, [chartApiEpoch, chartSettings.trading.orderPriceLabels, chartSettings.trading.pendingBoxDimPercent, chartSettings.trading.pendingBoxAnchor, managedPositionBoxes, replayActive, replayCursorTime, timeframe, trade, visibleCandles]);

  useLayoutEffect(() => {
    if (!replayActive) return;
    const hoverTime = hoveredReplayTimeRef.current;
    const hovered = hoverTime != null ? visibleCandleLookup.get(hoverTime) : undefined;
    if (hovered) {
      updateOhlcLegend(hovered.candle, hovered.previousClose);
      return;
    }
    hoveredReplayTimeRef.current = null;
    legendFollowsCrosshairRef.current = false;
    const latest = visibleCandles.at(-1);
    // Update before paint even on fast steps. If the smooth animator
    // starts in the parent layout effect, its first frame updates again.
    if (latest && !(apiRef.current && showPaintedBarInLegend(apiRef.current, latest.time))) {
      updateOhlcLegend(latest, visibleCandles.at(-2)?.close);
    }
  }, [chartSettings.statusLine.volume, replayActive, replayCursorTime, showPaintedBarInLegend, updateOhlcLegend, visibleCandleLookup, visibleCandles]);

  // --- Promítnutí nastavení grafu do plátna ---------------------------------
  // Lišta plovoucí nad grafem má pevnou výšku v px, okraj měřítka je podíl výšky grafu.
  const [overlayMargin, setOverlayMargin] = useState(0);
  useLayoutEffect(() => {
    const root = chartRootRef.current;
    if (!root || overlayTop <= 0) { setOverlayMargin(0); return; }
    const measure = () => {
      const height = root.clientHeight;
      if (height > 0) setOverlayMargin(Math.round(Math.min(0.4, overlayTop / height) * 200) / 200);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [overlayTop]);
  const chartSettingsOptions = useMemo(() => {
    const canvas = chartCanvasOptions(chartSettings);
    if (overlayMargin > 0) {
      for (const scale of [canvas.rightPriceScale, canvas.leftPriceScale]) {
        if (scale?.scaleMargins) scale.scaleMargins = { ...scale.scaleMargins, top: Math.min(0.9, (scale.scaleMargins.top ?? 0) + overlayMargin) };
      }
    }
    const { symbol, scales } = chartSettings;
    // Vestavěné čáry crosshairu zůstávají vypnuté (`chartCanvasOptions`) —
    // kreslí je jen vlastní vrstva, jinak by byly dva crosshairy.
    return {
      ...canvas,
      // Logo TradingView v rohu grafu ne — licence je splněná atribucí v Nastavení.
      layout: {
        ...canvas.layout,
        ...(canvasBackground ? { background: { type: ColorType.Solid, color: canvasBackground } } : {}),
        fontFamily: chartStyle.fontFamily,
        attributionLogo: false,
      },
      timeScale: {
        ...canvas.timeScale,
        timeVisible: true,
        secondsVisible: false,
        lockVisibleTimeRangeOnResize: true,
        // Let the chart shift the current bar atomically with the series.
        // Replacing a reserved whitespace slot is also a real replay step.
        shiftVisibleRangeOnNewBar: replayActive && !centeredTradeView && !liveSeries,
        allowShiftVisibleRangeOnWhitespaceReplacement: replayActive && !centeredTradeView && !liveSeries,
        tickMarkFormatter: (time: Time, tickMarkType: number) => chartAxisTickLabel(
          Number(time),
          tickMarkType,
          { timeZone: symbol.timeZone, hour12: scales.hour12 },
        ),
      },
      localization: {
        locale: 'cs-CZ',
        timeFormatter: (time: Time) => chartCrosshairTimeLabel(Number(time), {
          // Denní svíčka pokrývá celý den, čas by u ní nic neříkal.
          withTime: timeframe !== '1d',
          timeZone: symbol.timeZone,
          dateFormat: scales.dateFormat,
          dayOfWeek: scales.dayOfWeekOnLabels,
          hour12: scales.hour12,
        }),
        priceFormatter: chartPriceFormatter(symbol.precision, formatNqMnqTickPrice),
      },
    };
  }, [canvasBackground, centeredTradeView, chartSettings, liveSeries, overlayMargin, replayActive, timeframe]);

  const appliedMarginRightRef = useRef<number | null>(null);
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    const chart = api.controller.getChart();
    const series = api.controller.getSeries();
    const { timeScale: timeScaleOptions, ...rest } = chartSettingsOptions;
    const { rightOffset, ...timeScaleRest } = timeScaleOptions;
    const apply = () => {
      chart.applyOptions({ ...rest, timeScale: timeScaleRest });
      series.applyOptions(chartSeriesOptions(chartSettings));
      // Pravý okraj hýbe výřezem, proto se sahá jen na skutečnou změnu.
      // Nový graf ho má už z vytvoření — opakované nastavení by záběr
      // (např. vycentrovaný obchod) odhodilo na konec dat.
      if (appliedMarginRightRef.current !== rightOffset && chart.timeScale().options().rightOffset === rightOffset) {
        appliedMarginRightRef.current = rightOffset ?? null;
      }
      if (appliedMarginRightRef.current !== rightOffset) {
        appliedMarginRightRef.current = rightOffset ?? null;
        chart.timeScale().applyOptions({ rightOffset });
      }
    };
    apply();
    // CandleKit po vlastním průchodu tématem barvy přepíše; druhý běh je vrátí.
    const frame = window.requestAnimationFrame(() => window.requestAnimationFrame(apply));
    return () => window.cancelAnimationFrame(frame);
  }, [chartApiEpoch, chartSettings, chartSettingsOptions]);

  // Barvení podle předchozího close knihovna neumí z options — barvy jdou jen
  // po jednotlivých svíčkách. Celá data se přepisují jen při skutečné změně,
  // v replayi se dopisuje pouze poslední svíčka.
  const paintedBarColorsRef = useRef<{ signature: string; firstTime: number; length: number } | null>(null);
  useEffect(() => {
    const series = apiRef.current?.controller.getSeries();
    if (!series) return;
    const overrides = candleColorOverrides(visibleCandles, chartSettings.symbol);
    if (!overrides || !visibleCandles.length) {
      paintedBarColorsRef.current = null;
      return;
    }
    const bar = (index: number) => ({
      time: visibleCandles[index].time as UTCTimestamp,
      open: visibleCandles[index].open,
      high: visibleCandles[index].high,
      low: visibleCandles[index].low,
      close: visibleCandles[index].close,
      ...overrides[index],
    });
    const signature = JSON.stringify(chartSettings.symbol);
    const painted = paintedBarColorsRef.current;
    const firstTime = visibleCandles[0].time;
    const appended = painted
      && painted.signature === signature
      && painted.firstTime === firstTime
      && visibleCandles.length >= painted.length;
    if (appended) {
      for (let index = Math.max(0, painted!.length - 1); index < visibleCandles.length; index += 1) {
        series.update(bar(index));
      }
    } else {
      series.setData(visibleCandles.map((_, index) => bar(index)));
    }
    paintedBarColorsRef.current = { signature, firstTime, length: visibleCandles.length };
  }, [chartApiEpoch, chartSettings.symbol, visibleCandles]);

  // Cenové čáry PDC a extrémů: knihovna je nezná, kreslí se jako price lines.
  const applyManagedPriceLines = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    const series = api.controller.getSeries();
    const { scales, symbol } = chartSettingsRef.current;
    const candlesNow = candlesRef.current;
    const range = api.controller.getChart().timeScale().getVisibleRange();
    const extremes = scales.highAndLow.line || scales.highAndLow.value ? visibleHighLow(
      candlesNow,
      range ? { from: Number(range.from), to: Number(range.to) } : null,
    ) : null;
    previousDayCloseLineRef.current = syncManagedPriceLine({
      series,
      previous: previousDayCloseLineRef.current,
      settings: scales.previousDayClose,
      price: scales.previousDayClose.line || scales.previousDayClose.value
        ? previousDayClosePrice(candlesNow, symbol.timeZone) : null,
      title: 'PDC',
    });
    highLineRef.current = syncManagedPriceLine({
      series,
      previous: highLineRef.current,
      settings: scales.highAndLow,
      price: extremes?.high ?? null,
      title: 'H',
    });
    lowLineRef.current = syncManagedPriceLine({
      series,
      previous: lowLineRef.current,
      settings: scales.highAndLow,
      price: extremes?.low ?? null,
      title: 'L',
    });
    // Zkrácené čáry kreslí primitive, ale ten se sám nepřekresluje při změně
    // nastavení — musí dostat pokyn.
    shortPriceLinesRequestUpdateRef.current?.();
  }, []);

  /**
   * Objednávky nabídnuté pravým klikem. Typ (limit/stop) plyne z toho, na které
   * straně trhu uživatel klikl; množství se bere z obchodního panelu, ne z
   * rizika position boxu.
   */
  const contextOrderCandle = visibleCandles.at(-1) ?? null;
  const contextOrderOptions = useMemo<ChartClickOrderOption[]>(() => {
    if (!onChartOrder || contextMenu?.price == null || !contextOrderCandle) return [];
    return chartClickOrderOptions({
      price: contextMenu.price,
      marketPrice: contextOrderCandle.close,
      quantity: Math.max(1, Math.floor(chartOrderQuantity ?? 1)),
      tickSize: positionDefaultsForRoot(resolvedInstrumentRoot).tickSize,
      symbol: resolvedInstrumentRoot,
    });
  }, [chartOrderQuantity, contextMenu?.price, contextOrderCandle, onChartOrder, resolvedInstrumentRoot]);

  const submitContextOrder = useCallback((option: ChartClickOrderOption, viaPointer: boolean) => {
    setContextMenu(null);
    onChartOrder?.(
      { side: option.side, type: option.type, quantity: option.quantity, price: option.price, viaPointer },
      contextOrderCandle,
    );
  }, [contextOrderCandle, onChartOrder]);

  /**
   * Protažení časové osy za poslední svíčku.
   *
   * Data drží CandleKit controller, takže whitespace body nejde přidat do
   * hlavní série — přepsal by je. Nese je proto vlastní neviditelná série;
   * časová osa počítá se všemi sériemi v grafu, takže stačí k protažení.
   * `autoscaleInfoProvider: () => null` drží cenovou osu mimo hru.
   */
  // Telefon: prst na grafu hýbe jen grafem, stránka stojí (viz chartTouchPriceAxis).
  useEffect(() => {
    const chart = apiRef.current?.controller.getChart();
    if (!chart) return;
    return attachChartTouchGestures(chart);
  }, [chartApiEpoch]);

  useEffect(() => {
    const api = apiRef.current;
    const chart = api?.controller.getChart();
    if (!chart) return;
    const series = chart.addSeries(LineSeries, {
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
      autoscaleInfoProvider: () => null,
    });
    futureAxisSeriesRef.current = series;
    return () => {
      futureBufferRef.current = null;
      futureAxisSeriesRef.current = null;
      try { chart.removeSeries(series); } catch { /* graf už zmizel */ }
    };
  }, [chartApiEpoch]);

  const futureAxisLastTime = visibleCandles.at(-1)?.time;
  useEffect(() => {
    const series = futureAxisSeriesRef.current;
    if (!series) return;
    const interval = timeframeMinutes(timeframe) * 60;
    const previous = futureBufferRef.current;
    const next = replayActive && futureAxisLastTime !== undefined && interval > 0
      ? replayAxisBuffer(previous, futureAxisLastTime, interval, FUTURE_AXIS_BARS) : null;
    if (previous && next && next.end === previous.end && next.interval === previous.interval
      && (next.last === previous.last || next.last === previous.last + interval)) {
      futureBufferRef.current = next;
      return;
    }
    const count = next ? (next.end - next.last) / interval : FUTURE_AXIS_BARS;
    const times = futureAxisTimes(futureAxisLastTime, interval, count);
    try {
      series.setData(times.map(time => ({ time: time as UTCTimestamp })));
      futureBufferRef.current = next;
    } catch {
      // Ref může na jeden commit ukazovat na sérii právě rušeného grafu
      // (remount při přepnutí timeframe/layoutu). Neošetřený throw tady
      // shazoval celý panel do error boundary; nový graf si osu budoucnosti
      // založí sám v efektu nad tím.
    }
  }, [chartApiEpoch, futureAxisLastTime, replayActive, timeframe]);

  /**
   * Pozice zrcadlené z jiného panelu si nesou jeho `intervalSeconds`, takže se
   * na tomhle timeframu kreslí ve špatné šířce. Srovnat je stačí jednou při
   * připojení a pak po každé změně kreseb — synchronizace je právě `import`,
   * který změnu ohlásí.
   */
  useEffect(() => {
    const engine = apiRef.current?.drawing?.engine;
    if (!engine) return;
    const intervalSeconds = timeframeMinutes(timeframe) * 60;
    const align = () => { applyPositionRuntimeInterval(engine, intervalSeconds); };
    align();
    return engine.onChange(align);
  }, [chartApiEpoch, timeframe]);

  /**
   * Čáry v režimu „od svíčky doprava". Knihovní price line umí jen plnou šířku,
   * takže se zkrácená varianta kreslí ručně od X-ové souřadnice své svíčky až k
   * cenové ose (pravý okraj plátna série).
   *
   * Primitive se připojí jednou a stav čte přes refy — přepojování při každé
   * změně nastavení by blikalo.
   */
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    const series = api.controller.getSeries();
    const chart = api.controller.getChart();
    const renderer: IPrimitivePaneRenderer = {
      draw: target => {
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
          const { scales, symbol } = chartSettingsRef.current;
          const range = chart.timeScale().getVisibleRange();
          // Poslední bar, který graf opravdu ukazuje (i živá svíčka přes
          // `updateBar`, kterou React data neznají) — čára ceny jde s ní.
          const shownLast = api.controller.getBars().at(-1);
          const lines = shortenedPriceLines({
            scales,
            // Odhalené svíčky, ne celá historie: v replay režimu série o
            // budoucích svíčkách neví a kotva by neměla souřadnici.
            candles: visibleCandlesRef.current,
            lastBar: shownLast ? { time: Math.floor(shownLast.ts / 1_000), price: shownLast.close } : null,
            timeZone: symbol.timeZone,
            visibleRange: range ? { from: Number(range.from), to: Number(range.to) } : null,
          });
          if (!lines.length) return;
          context.save();
          lines.forEach(line => {
            const y = series.priceToCoordinate(line.price);
            if (y === null || y < 0 || y > mediaSize.height) return;
            const rawX = chart.timeScale().timeToCoordinate(line.time as UTCTimestamp);
            // Bez souřadnice nekresli vůbec. Kreslit od nuly by udělalo přesný
            // opak volby — čáru přes celý graf.
            if (rawX === null) return;
            // Svíčka odrolovaná doleva z obrazu: čára pokračuje od okraje, aby
            // úroveň nezmizela jen proto, že její začátek není vidět.
            const startX = Math.max(0, rawX);
            if (startX >= mediaSize.width) return;
            context.beginPath();
            context.moveTo(startX, y);
            context.lineTo(mediaSize.width, y);
            context.strokeStyle = line.color;
            context.lineWidth = line.width;
            context.setLineDash(canvasLineDash(line.style));
            context.stroke();
          });
          context.restore();
        });
      },
    };
    const primitive: ISeriesPrimitive<Time> = {
      attached: ({ requestUpdate }) => { shortPriceLinesRequestUpdateRef.current = requestUpdate; },
      detached: () => { shortPriceLinesRequestUpdateRef.current = null; },
      paneViews: () => [{ zOrder: () => 'normal', renderer: () => renderer }],
    };
    series.attachPrimitive(primitive);
    return () => {
      try { series.detachPrimitive(primitive); } catch { /* graf už zmizel */ }
    };
  }, [chartApiEpoch]);

  // Vodoznak je plugin knihovny, ne option — připojuje se k panelu.
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    const { watermark, watermarkColor } = chartSettings.canvas;
    watermarkRef.current?.detach();
    watermarkRef.current = null;
    if (watermark === 'hidden') return;
    const text = watermark === 'ticker'
      ? resolvedInstrumentRoot
      : watermark === 'interval'
        ? instrumentLegend.timeframe
        : instrumentLegend.name;
    const pane = api.controller.getChart().panes()[0];
    if (!pane) return;
    watermarkRef.current = createTextWatermark(pane, {
      horzAlign: 'center',
      vertAlign: 'center',
      lines: [{ text, color: watermarkColor, fontSize: 56, fontStyle: 'bold' }],
    });
    return () => {
      watermarkRef.current?.detach();
      watermarkRef.current = null;
    };
  }, [chartApiEpoch, chartSettings.canvas, instrumentLegend.name, instrumentLegend.timeframe, resolvedInstrumentRoot]);

  // Odpočet do uzavření svíčky (jako TV): štítek na cenové ose pod cenou.
  // Obnovuje se sám v knihovně grafu, React kvůli němu nepřekresluje.
  const countdownClockRef = useRef({ timeframe, replayActive, replayCursorTime, placement: chartSettings.scales.countdownPlacement, box: chartSettings.scales.countdownBox });
  countdownClockRef.current = { timeframe, replayActive, replayCursorTime, placement: chartSettings.scales.countdownPlacement, box: chartSettings.scales.countdownBox };
  useEffect(() => {
    const api = apiRef.current;
    if (!api || !chartSettings.scales.countdownToBarClose) return;
    const series = api.controller.getSeries() as ISeriesApi<'Candlestick'>;
    const primitive = createBarCountdownPrimitive({
      timeframeMinutes: () => timeframeMinutes(countdownClockRef.current.timeframe),
      // V přehrávání je „teď" kurzor přehrávání, ne hodiny na zdi.
      nowSeconds: () => {
        const clock = countdownClockRef.current;
        return clock.replayActive && clock.replayCursorTime != null ? Number(clock.replayCursorTime) : Date.now() / 1_000;
      },
      placement: () => countdownClockRef.current.placement,
      box: () => countdownClockRef.current.box,
    });
    series.attachPrimitive(primitive);
    return () => {
      primitive.dispose();
      try { series.detachPrimitive(primitive); } catch { /* graf už zmizel */ }
    };
  }, [chartApiEpoch, chartSettings.scales.countdownToBarClose]);

  // Předěly seancí i zamčený poměr ceny ke svíčce reagují na posun grafu,
  // takže se přepočítávají při každé změně výřezu.
  const sessionBreakAccumulatorRef = useRef<SessionBreakAccumulator | null>(null);
  const sessionBreakTimesValue = useMemo(() => {
    if (!chartSettings.canvas.sessionBreaks) {
      sessionBreakAccumulatorRef.current = null;
      return [];
    }
    const next = updateSessionBreakAccumulator(sessionBreakAccumulatorRef.current, visibleCandles, chartSettings.symbol.timeZone);
    sessionBreakAccumulatorRef.current = next;
    return next.breaks;
  }, [chartSettings.canvas.sessionBreaks, chartSettings.symbol.timeZone, visibleCandles]);
  // Vše, co závisí na aktuálním výřezu, visí na jediném odběru: předěly seancí,
  // zamčený poměr, čáry extrémů i zapamatovaný levý okraj.
  const leftEdgeRef = useRef<{ time: number; span: number } | null>(null);
  const sessionBreakTimesRef = useRef(sessionBreakTimesValue);
  sessionBreakTimesRef.current = sessionBreakTimesValue;
  const refreshViewportRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    const chart = api.controller.getChart();
    const timeScale = chart.timeScale();
    let frame: number | null = null;
    const refresh = () => {
      frame = null;
      const { lockPriceToBarRatio, priceToBarRatio, placement, keepLeftEdgeOnIntervalChange } = chartSettingsRef.current.scales;
      // Odběr i rAF můžou doběhnout na grafu, který layout/timeframe switch
      // právě ruší — každé čtení by pak vyhodilo výjimku a shodilo panel.
      try {
        const offsets = sessionBreakTimesRef.current
          .map(time => timeScale.timeToCoordinate(time as UTCTimestamp))
          .filter((coordinate): coordinate is NonNullable<typeof coordinate> => coordinate !== null)
          .map(Number);
        setSessionBreakOffsets(previous => retainEqualNumbers(previous, offsets));
        applyManagedPriceLines();
        refreshExactCrosshairRef.current?.();
        const range = timeScale.getVisibleRange();
        const logical = timeScale.getVisibleLogicalRange();
        if (keepLeftEdgeOnIntervalChange && range && logical) {
          leftEdgeRef.current = { time: Number(range.from), span: logical.to - logical.from };
        }
        if (!lockPriceToBarRatio) return;
        const priceScale = chart.priceScale(placement === 'left' ? 'left' : 'right');
        const current = priceScale.getVisibleRange();
        const locked = lockedPriceRange({
          ratio: priceToBarRatio,
          barSpacing: timeScale.options().barSpacing,
          paneHeight: chart.paneSize().height,
          center: current ? (current.from + current.to) / 2 : Number.NaN,
        });
        if (locked) priceScale.setVisibleRange(locked);
      } catch {
        // Rušený graf — nový mount si předěly i zamčený poměr dopočítá sám.
      }
    };
    const schedule = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(refresh);
    };
    refreshViewportRef.current = schedule;
    schedule();
    timeScale.subscribeVisibleLogicalRangeChange(schedule);
    return () => {
      refreshViewportRef.current = null;
      if (frame !== null) window.cancelAnimationFrame(frame);
      timeScale.unsubscribeVisibleLogicalRangeChange(schedule);
    };
  }, [applyManagedPriceLines, chartApiEpoch]);
  useEffect(() => {
    refreshViewportRef.current?.();
  }, [chartSettings.scales, sessionBreakTimesValue, visibleCandles]);

  // Po přepnutí intervalu vrátí graf na zapamatovaný levý okraj místo na
  // výchozí výřez. Rozestup svíček se nemění, posouvá se jen pozice.
  const appliedLeftEdgeTimeframeRef = useRef<MarketTimeframe | null>(timeframe);
  useEffect(() => {
    if (appliedLeftEdgeTimeframeRef.current === timeframe) return;
    appliedLeftEdgeTimeframeRef.current = timeframe;
    const edge = leftEdgeRef.current;
    const api = apiRef.current;
    if (!chartSettings.scales.keepLeftEdgeOnIntervalChange || !edge || !api) return;
    const index = candleIndexAtOrAfter(candlesRef.current, edge.time);
    try {
      api.controller.getChart().timeScale().setVisibleLogicalRange({
        from: index,
        to: index + edge.span,
      });
    } catch { /* graf mezitím zanikl — nový mount se postaví na výchozím výřezu */ }
  }, [chartApiEpoch, chartSettings.scales.keepLeftEdgeOnIntervalChange, timeframe, visibleCandles]);

  // Tlačítka A/L přepínají režim osy; stav se drží tady, ne v nastavení, aby
  // odpovídal tomu, co uživatel zrovna kliknul.
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    const scaleId = chartSettings.scales.placement === 'left' ? 'left' : 'right';
    try {
      const priceScale = api.controller.getChart().priceScale(scaleId);
      priceScale.applyOptions({ mode: chartPriceScaleMode(priceScaleMode) });
      priceScale.setAutoScale(priceScaleAuto);
    } catch { /* graf mezitím zanikl */ }
  }, [chartApiEpoch, chartSettings.scales.placement, priceScaleAuto, priceScaleMode]);

  // Starší historie: gesto uživatele (posun, kolečko, klik) samo spustí
  // kontrolu levého okraje — i když se záběr nepohne (klik do grafu u okraje,
  // kolečko na krajním přiblížení), kdy by posluchač rozsahu mlčel. Po
  // doběhnutí dotazu (i chybou) smí další gesto žádat znovu.
  const armOlderHistoryFromGesture = useCallback((event?: { target: EventTarget | null }) => {
    const target = event?.target;
    if (target instanceof Element && target.closest('button, input, select, textarea, [role="menu"], [role="dialog"], [role="checkbox"]')) return;
    if (replayStartAnimationFrameRef.current !== null) {
      window.cancelAnimationFrame(replayStartAnimationFrameRef.current);
      replayStartAnimationFrameRef.current = null;
      replayViewportTargetRef.current = null;
      chartRootRef.current?.setAttribute('data-replay-start-transition', 'interrupted');
    }
    // A price-axis gesture supersedes the pending restoration after a step.
    replayPriceRangeTargetRef.current = null;
    if (!olderHistoryLoadingRef.current) armOlderHistory(olderHistoryGateRef.current, candlesRef.current[0]?.time);
    pendingDataViewportRef.current = null;
    pendingVisibleRangeRef.current = null;
    appliedIntervalViewportRef.current = initialViewport ?? null;
    if (olderHistoryCheckFrameRef.current !== null) return;
    olderHistoryCheckFrameRef.current = window.requestAnimationFrame(() => {
      olderHistoryCheckFrameRef.current = null;
      try {
        rangeSubscriptionRef.current?.handler();
      } catch { /* graf mezitím zanikl */ }
    });
  }, [initialViewport]);
  useEffect(() => {
    if (olderHistoryLoading) {
      olderHistoryWasLoadingRef.current = true;
      return;
    }
    if (!olderHistoryWasLoadingRef.current) return;
    olderHistoryWasLoadingRef.current = false;
    settleOlderHistory(olderHistoryGateRef.current);
  }, [olderHistoryLoading]);

  return (
    <div
      ref={chartRootRef}
      className="group/chart absolute inset-0"
      data-visible-bars={visibleCandles.length}
      data-total-bars={candles.length}
      data-window-start={renderedCandleWindow.start}
      data-window-end={renderedCandleWindow.end}
      data-entry-fvg={entryFvg ? entryFvg.startTime : undefined}
      data-entry-structure={entryStructure ? `${entryStructure.type}:${entryStructure.breakTime}` : undefined}
      data-fvg-settings-signature={fvgPaintSignature}
      data-replay-fvg-count={replayActive ? renderedFvgs.regular.length : undefined}
      data-htf-fvg-count={visibleHtfFvg ? renderedFvgs.htf.length : undefined}
      data-replay-structure-count={replayActive ? structureOverlayEvents.length : undefined}
      data-trade-box-locked="true"
      onPointerDownCapture={event => {
        // Only a primary contact can start a chart gesture. Another finger
        // may belong to a canceled drag on a floating control.
        if (replayActive && event.pointerType === 'touch' && !event.isPrimary) return;
        const choosing = replayActive && isTradeSelection(event.nativeEvent);
        deferredTradePointerRef.current = choosing ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
        if (!choosing) armOlderHistoryFromGesture(event);
        if (replayActive && event.pointerType === 'touch') pointerClientRef.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerMoveCapture={event => {
        const start = deferredTradePointerRef.current;
        if (start && event.buttons && event.pointerId === start.id
          && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) {
          deferredTradePointerRef.current = null;
          armOlderHistoryFromGesture(event);
        }
        handleManagedPositionPointerMove(event);
      }}
      onPointerUpCapture={() => { deferredTradePointerRef.current = null; }}
      onPointerCancelCapture={() => { deferredTradePointerRef.current = null; }}
      onPointerMove={event => {
        pointerClientRef.current = { x: event.clientX, y: event.clientY };
        if (event.pointerType !== 'touch') exactPointerClientRef.current = { x: event.clientX, y: event.clientY };
        handlePricePointerMove(event);
      }}
      onPointerLeave={event => {
        // Dotyk: pointerleave přijde po každém zvednutí prstu (a při převzetí
        // gesta iOS), zatímco crosshair v režimu sledování zůstává — schovávání
        // tady ho na telefonu rozblikalo. Viditelnost u dotyku řídí knihovna
        // (crosshairMove bez bodu = konec sledování).
        if (event.pointerType === 'touch') return;
        pointerClientRef.current = null;
        if ((liveSeries || replayActive) && apiRef.current) {
          hoveredReplayTimeRef.current = null;
          legendFollowsCrosshairRef.current = false;
          notifyLiveLegend(apiRef.current.controller);
        }
        exactPointerClientRef.current = null;
        if (exactCrosshairLineRef.current) exactCrosshairLineRef.current.style.opacity = '0';
        if (exactCrosshairHorizontalLineRef.current) exactCrosshairHorizontalLineRef.current.style.opacity = '0';
        if (exactCrosshairTimeLabelRef.current) exactCrosshairTimeLabelRef.current.style.opacity = '0';
        if (exactCrosshairPriceLabelRef.current) exactCrosshairPriceLabelRef.current.style.opacity = '0';
        setManagedPositionHover(null);
        setPricePointer(null);
      }}
      onContextMenu={openContextMenu}
      onWheelCapture={event => {
        armOlderHistoryFromGesture(event);
        setManagedPositionHover(null);
      }}
      onDoubleClickCapture={event => {
        if (selectedFib || selectedDrawing) {
          const rect = event.currentTarget.getBoundingClientRect();
          const priceScale = apiRef.current?.controller.getChart().priceScale('right');
          if (!priceScale || event.clientX < rect.right - Math.max(64, priceScale.width())) {
            event.preventDefault();
            event.stopPropagation();
            if (selectedFib) setFibSettingsOpen(true);
            else setDrawingSettingsOpen(true);
            return;
          }
        }
        handlePriceScaleDoubleClick(event);
      }}
    >
      <ChartView
        key={reviewMode
          ? `overlay-v2:review:${timeframe}`
          : centeredTradeView
          // Detail: jeden graf pro zobrazení i přehrávání — bez nového grafu
          // při startu/konci přehrávání záběr neodskočí.
          ? `overlay-v2:${trade.id}:${timeframe}:detail`
          : replayActive
          ? `overlay-v2:${trade.id}:${timeframe}:replay`
          // A prepend changes data, not the chart instance. Recreating here
          // resets axes/drawings and introduces competing initial-focus tasks.
          : liveSeries
          // LIVE keeps one chart/controller across intervals; root remains
          // the safety boundary and timeframe drawings switch via scoped KV.
          ? `overlay-v3:${trade.id}:${resolvedInstrumentRoot}:live`
          : `overlay-v2:${trade.id}:${timeframe}:history`}
        data={chartBars}
        style={centeredTradeView ? { opacity: viewportSettled ? 1 : 0, transition: viewportSettled ? 'opacity 140ms ease-out' : 'none' } : undefined}
        theme={chartTheme}
        showVolume={false}
        autoFit={false}
        drawing={drawingOptions}
        indicators={indicatorController}
        measurement
        onReady={handleReady}
        chartOptions={{
          ...chartSettingsOptions,
          timeScale: {
            ...chartSettingsOptions.timeScale,
            barSpacing: 8,
            minBarSpacing: 0.5,
          },
          handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
          handleScale: { axisPressedMouseMove: true, axisDoubleClickReset: true, mouseWheel: true, pinch: true },
          kineticScroll: { mouse: true, touch: true },
        }}
      >
        {!hideDrawingToolbar && <AlphaTradeDrawingToolbar
          isDark={isDark}
          indicatorCount={indicatorCount}
          onRemoveIndicators={removeIndicators}
        />}
        <MeasurementOverlay />
      </ChartView>
      <span
        ref={exactCrosshairLineRef}
        data-exact-crosshair-line
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 z-[12] opacity-0 will-change-transform"
        style={{
          width: 0,
          borderLeftColor: chartSettings.canvas.crosshair.color,
          borderLeftStyle: crosshairCssLineStyle(chartSettings.canvas.crosshair.style),
          borderLeftWidth: chartSettings.canvas.crosshair.width,
        }}
      />
      <span
        ref={exactCrosshairHorizontalLineRef}
        data-exact-crosshair-horizontal-line
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 z-[12] opacity-0 will-change-transform"
        style={{
          height: 0,
          borderTopColor: chartSettings.canvas.crosshair.color,
          borderTopStyle: crosshairCssLineStyle(chartSettings.canvas.crosshair.style),
          borderTopWidth: chartSettings.canvas.crosshair.width,
        }}
      />
      <span
        ref={exactCrosshairTimeLabelRef}
        data-exact-crosshair-time-label
        aria-hidden="true"
        className="pointer-events-none absolute left-0 z-[61] flex h-[22px] w-32 items-center justify-center overflow-hidden whitespace-nowrap rounded-[2px] border px-1 text-[10px] font-medium opacity-0 will-change-transform"
        style={{ backgroundColor: isDark ? '#131722' : '#ffffff', borderColor: isDark ? '#2a2e39' : '#d1d5db', color: isDark ? '#ffffff' : '#111827' }}
      />
      <span
        ref={exactCrosshairPriceLabelRef}
        data-exact-crosshair-price-label
        aria-hidden="true"
        className="pointer-events-none absolute z-[61] flex h-[22px] items-center justify-center overflow-hidden whitespace-nowrap rounded-[2px] border px-1 text-[10px] font-medium opacity-0"
        style={{ backgroundColor: isDark ? '#131722' : '#ffffff', borderColor: isDark ? '#2a2e39' : '#d1d5db', color: isDark ? '#ffffff' : '#111827' }}
      />
      {managedPositionHover && (() => {
        const box = managedPositionHover.box;
        const settings = normalizePositionSettings(box.style.position, resolvedInstrumentRoot);
        const metrics = calculatePositionMetrics({
          points: [
            { time: box.startTime, price: box.entryPrice },
            { time: box.terminalTime ?? box.startTime, price: box.targetPrice },
            { time: box.terminalTime ?? box.startTime, price: box.stopPrice },
          ],
          style: box.style,
        });
        if (!settings.stats || !metrics) return null;
        const quantity = metrics.quantity.toFixed(settings.qtyPrecision ?? 2);
        const targetParts = [
          settings.showTargetPercent ? `${metrics.targetPercent.toFixed(2)}%` : null,
          settings.showTargetTicks ? `${metrics.targetTicks.toFixed(0)}t` : null,
          settings.showTargetAmount ? `Amount: ${metrics.targetAmount.toFixed(2)}` : null,
          settings.showTargetPnl ? `PnL: ${metrics.targetPnl.toFixed(2)}` : null,
        ].filter(Boolean);
        const entryParts = [
          box.state === 'pending' ? 'Čeká na vyplnění' : settings.showOpenPnl ? 'Open PnL: 0.00' : null,
          settings.showQuantity ? `Qty: ${quantity}` : null,
          settings.showRiskReward ? `Risk/reward ratio: ${metrics.riskReward.toFixed(2)}` : null,
        ].filter(Boolean);
        const stopParts = [
          settings.showStopPercent ? `${metrics.stopPercent.toFixed(2)}%` : null,
          settings.showStopTicks ? `${metrics.stopTicks.toFixed(0)}t` : null,
          settings.showStopAmount ? `Amount: ${metrics.stopAmount.toFixed(2)}` : null,
          settings.showStopPnl ? `PnL: ${metrics.stopPnl.toFixed(2)}` : null,
        ].filter(Boolean);
        const rows = [
          targetParts.length > 0 ? {
            key: 'target',
            lines: [`Target: ${targetParts.join(', ')}`],
            color: settings.targetColor,
            y: managedPositionHover.targetY,
            placement: managedPositionHover.targetY < managedPositionHover.entryY ? 'above' : 'below',
          } : null,
          entryParts.length > 0 ? {
            key: 'entry',
            lines: entryParts.join(', ').replace(', Risk/reward ratio:', '\nRisk/reward ratio:').split('\n'),
            color: '#2962ff',
            y: managedPositionHover.entryY,
            placement: managedPositionHover.targetY < managedPositionHover.entryY ? 'above' : 'below',
          } : null,
          stopParts.length > 0 ? {
            key: 'stop',
            lines: [`Stop: ${stopParts.join(', ')}`],
            color: settings.stopColor,
            y: managedPositionHover.stopY,
            placement: managedPositionHover.stopY < managedPositionHover.entryY ? 'above' : 'below',
          } : null,
        ].filter((row): row is {
          key: string;
          lines: string[];
          color: string;
          y: number;
          placement: string;
        } => row !== null);
        const opaqueColor = (color: string, fallback: string) => /^#[0-9a-f]{8}$/i.test(color)
          ? color.slice(0, 7)
          : color || fallback;
        const positionCenter = (managedPositionHover.boxLeft + managedPositionHover.boxRight) / 2;
        const measureLabelWidth = (lines: string[]) => {
          const maximumWidth = Math.max(14, managedPositionHover.plotWidth - 8);
          if (typeof document === 'undefined') {
            return Math.min(maximumWidth, Math.max(...lines.map(line => line.length)) * settings.fontSize * 0.56 + 10);
          }
          const context = document.createElement('canvas').getContext('2d');
          if (!context) return Math.min(maximumWidth, 180);
          context.font = `${settings.fontSize}px ui-sans-serif, system-ui, sans-serif`;
          return Math.min(maximumWidth, Math.max(...lines.map(line => context.measureText(line).width)) + 10);
        };
        return (
          <>
            {rows.map(row => {
              const labelWidth = measureLabelWidth(row.lines);
              const labelLeft = Math.max(
                4,
                Math.min(positionCenter - labelWidth / 2, managedPositionHover.plotWidth - 4 - labelWidth),
              );
              return (
                <div
                  key={row.key}
                  role="tooltip"
                  data-managed-position-label={row.key}
                  className="pointer-events-none absolute z-[130] overflow-hidden text-ellipsis whitespace-nowrap rounded-[3px] px-[5px] py-[2px] text-center font-normal"
                  style={{
                    left: labelLeft,
                    top: row.placement === 'above' ? row.y - 3 : row.y + 3,
                    width: labelWidth,
                    transform: row.placement === 'above' ? 'translateY(-100%)' : undefined,
                    backgroundColor: opaqueColor(row.color, row.key === 'target' ? '#26a69a' : '#ef5350'),
                    color: settings.textColor,
                    fontSize: settings.fontSize,
                    lineHeight: `${settings.fontSize + 3}px`,
                  }}
                >
                  {row.lines.map((line, index) => (
                    <React.Fragment key={`${row.key}-${index}`}>
                      {index > 0 && <br />}
                      {line}
                    </React.Fragment>
                  ))}
                </div>
              );
            })}
          </>
        );
      })()}
      {replaySelecting && (
        <div
          data-replay-pick=""
          className="absolute left-0 top-0 z-[70] cursor-crosshair touch-none"
          style={{ right: replaySelectionInsets.right, bottom: replaySelectionInsets.bottom }}
          onPointerDown={handleReplaySelectionPointerDown}
          onPointerMove={handleReplaySelectionPointerMove}
          onPointerUp={finishReplaySelectionDrag}
          onPointerCancel={finishReplaySelectionDrag}
          onWheel={handleReplaySelectionWheel}
          onPointerLeave={handleReplaySelectionPointerLeave}
          onClick={commitReplaySelection}
          role="button"
          tabIndex={0}
          aria-label="Vyber počáteční svíčku Bar Replay"
          onKeyDown={event => {
            if ((event.key === 'Enter' || event.key === ' ') && replaySelectionPreview) {
              event.preventDefault();
              onReplayStart?.(replaySelectionPreview.time);
            }
          }}
        >
          {replaySelectionPreview && (() => {
            const blocked = replaySelectionMinimumTime !== null && replaySelectionPreview.time < replaySelectionMinimumTime;
            const accent = blocked ? 'bg-rose-500' : 'bg-[#2962ff]';
            return (
              <>
                <span
                  className="pointer-events-none absolute inset-y-0"
                  style={{
                    left: replaySelectionPreview.x,
                    width: Math.max(0, replaySelectionPreview.plotWidth - replaySelectionPreview.x),
                    background: isDark ? 'rgba(9, 13, 18, 0.76)' : 'rgba(255, 255, 255, 0.76)',
                  }}
                />
                <span
                  className={`pointer-events-none absolute inset-y-0 w-px ${accent}`}
                  style={{ left: replaySelectionPreview.x }}
                />
                {replaySelectionPreview.y !== null && (
                  <span
                    className={`pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2 drop-shadow-[0_1px_0_rgba(255,255,255,0.9)] ${blocked ? 'text-rose-500 opacity-60' : 'text-slate-950'}`}
                    style={{ left: replaySelectionPreview.x, top: replaySelectionPreview.y }}
                  >
                    <Scissors size={19} strokeWidth={2.4} />
                  </span>
                )}
                <span
                  className={`pointer-events-none absolute bottom-7 -translate-x-1/2 whitespace-nowrap rounded px-2 py-1 text-[10px] font-bold text-white shadow ${accent}`}
                  style={{ left: replaySelectionPreview.x }}
                >
                  {blocked ? 'Nelze vrátit před zpracované obchody · ' : ''}
                  {new Date(replaySelectionPreview.time * 1_000).toLocaleString('cs-CZ', {
                    timeZone: 'Europe/Prague',
                    day: '2-digit', month: '2-digit', year: '2-digit',
                    hour: '2-digit', minute: '2-digit',
                  })}
                </span>
              </>
            );
          })()}
        </div>
      )}
      {!hideDrawingToolbar && selectedFib && <FibDrawingFloatingToolbar
        engine={selectedFib.engine}
        drawing={selectedFib.drawing}
        isDark={isDark}
        onOpenSettings={() => setFibSettingsOpen(true)}
      />}
      {!hideDrawingToolbar && selectedDrawing && <GenericDrawingFloatingToolbar
        engine={selectedDrawing.engine}
        drawing={selectedDrawing.drawing}
        isDark={isDark}
        onOpenSettings={() => setDrawingSettingsOpen(true)}
      />}
      <div data-chart-legend="" style={{ left: 'var(--chart-left-inset, 8px)', maxWidth: `calc(100% - ${phoneLayout ? 88 : 64}px - var(--chart-left-inset, 8px))`, transition: 'left 260ms cubic-bezier(.22,.61,.36,1)' }} className={`pointer-events-none absolute top-1.5 z-20 whitespace-nowrap text-[10px] ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
        <div className="flex h-4 min-w-0 items-center gap-1.5" aria-label="Instrument a timeframe grafu">
          {chartSettings.statusLine.symbolTitle && (
            <>
              <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-cyan-500 text-[9px] font-bold text-white">
                {instrumentLegend.badge}
              </span>
              <span className={`shrink-0 font-semibold ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{resolvedInstrumentRoot}</span>
            </>
          )}
          {chartSettings.statusLine.symbolDescription && !phoneLayout && (
            <span data-instrument-name="" className="truncate font-semibold">{instrumentLegend.name}</span>
          )}
          <span className={`shrink-0 font-semibold ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>· {instrumentLegend.timeframe}</span>
          {replayActive && visibleLevels && indicatorSettings.levels.showVwap
            && liquidityLevels.vwap.length > 0 && liquidityLevels.vwap.at(-1)?.value == null && (
              <span className="truncate text-[9px] font-medium" data-vwap-missing="">VWAP · chybí objem</span>
            )}
          {(replayActive || replaySelecting) && (
            // Jako v TradingView: modrá ikona u symbolu, aby bylo vidět, že
            // graf neukazuje živá data, i když je replay panel odtažený jinam.
            <span
              data-replay-legend
              className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-[#2962ff] text-white"
              title="Bar Replay"
              aria-label="Graf je v Bar Replay"
            ><Rewind size={9} fill="currentColor" /></span>
          )}
        </div>
        {/* Malý graf na telefonu (deník dne, ~250 px): řádek OHLC by se tloukl se štítky úrovní. */}
        <div data-chart-ohlc="" hidden={hideOhlcLegend} className={`flex h-4 items-center gap-2 font-medium ${phoneLayout ? 'overflow-hidden' : ''} ${isDark ? 'text-slate-300' : 'text-slate-600'}`} aria-label="OHLC označené svíčky">
          <span ref={ohlcValuesRef} hidden={!chartSettings.statusLine.chartValues} />
          <span ref={ohlcChangeRef} hidden={!chartSettings.statusLine.barChangeValues} />
          {chartSettings.statusLine.volume && <span ref={volumeValueRef} />}
        </div>
      </div>
      {sessionBreakOffsets.map(offset => (
        <span
          key={`session-break-${offset}`}
          data-session-break={offset}
          className="pointer-events-none absolute inset-y-0 z-[15]"
          style={{
            left: offset,
            width: chartSettings.canvas.sessionBreak.width,
            backgroundColor: chartSettings.canvas.sessionBreak.color,
            opacity: chartSettings.canvas.sessionBreak.style === 'solid' ? 0.9 : 0.45,
          }}
        />
      ))}
      {chartSettings.scales.scaleModeButtons !== 'never' && (
        <div
          data-price-scale-modes
          data-snapshot-hide
          className={`absolute bottom-6 right-1 z-[60] flex gap-0.5 ${chartSettings.scales.scaleModeButtons === 'hover' ? 'opacity-0 transition-opacity hover:opacity-100 group-hover/chart:opacity-100' : ''}`}
        >
          <button
            type="button"
            aria-pressed={priceScaleAuto}
            title="Automatické měřítko"
            onClick={() => setPriceScaleAuto(auto => !auto)}
            className={`h-5 w-5 rounded text-[9px] font-bold ${priceScaleAuto ? 'bg-[#2962ff] text-white' : isDark ? 'bg-white/10 text-slate-300' : 'bg-slate-200 text-slate-700'}`}
          >
            A
          </button>
          <button
            type="button"
            aria-pressed={priceScaleMode === 'logarithmic'}
            title="Logaritmické měřítko"
            onClick={() => setPriceScaleMode(mode => (mode === 'logarithmic' ? 'normal' : 'logarithmic'))}
            className={`h-5 w-5 rounded text-[9px] font-bold ${priceScaleMode === 'logarithmic' ? 'bg-[#2962ff] text-white' : isDark ? 'bg-white/10 text-slate-300' : 'bg-slate-200 text-slate-700'}`}
          >
            L
          </button>
          <button
            type="button"
            aria-pressed={priceScaleMode === 'percentage'}
            title="Procentní měřítko"
            onClick={() => setPriceScaleMode(mode => (mode === 'percentage' ? 'normal' : 'percentage'))}
            className={`h-5 w-5 rounded text-[9px] font-bold ${priceScaleMode === 'percentage' ? 'bg-[#2962ff] text-white' : isDark ? 'bg-white/10 text-slate-300' : 'bg-slate-200 text-slate-700'}`}
          >
            %
          </button>
        </div>
      )}
      {chartSettings.scales.plusButton && pricePointer && (
        <button
          type="button"
          data-price-scale-plus
          title={`Vodorovná čára na ${formatNqMnqTickPrice(pricePointer.price)}`}
          onClick={() => {
            const engine = apiRef.current?.drawing?.engine;
            const time = visibleCandles.at(-1)?.time;
            if (!engine || time === undefined) return;
            engine.commit({
              id: `manual-plus-${Date.now()}`,
              tool: 'HorizontalLine',
              points: [{ time, price: pricePointer.price }],
              style: { color: '#2962ff', width: 1, dashed: false, fill: 'transparent' },
            } as Drawing);
          }}
          className="absolute z-[60] grid h-5 w-5 -translate-y-1/2 place-items-center rounded-full bg-[#2962ff] text-[11px] font-bold text-white"
          style={{ right: 4, top: pricePointer.y }}
        >
          +
        </button>
      )}
      <ChartIndicatorLegend
        isDark={isDark}
        timeframe={timeframe}
        showFvg={showFvg}
        showLevels={showLevels}
        showStructure={showStructure}
        hiddenCustom={hiddenCustomIndicators}
        setCustomHidden={setCustomIndicatorHidden}
        onToggleFvg={onToggleFvg}
        onToggleLevels={onToggleLevels}
        onToggleStructure={onToggleStructure}
        controller={indicatorController}
        statusLine={chartSettings.statusLine}
        paneButtons={chartSettings.canvas.paneButtons}
        getChartApi={() => apiRef.current}
        touch={phoneLayout}
        activeLibraryIndicators={activeLibraryIndicators}
        onEditCustom={id => {
          settingsBackupRef.current = structuredClone(indicatorSettings);
          setSettingsDialogIndicator(id);
        }}
        orderFlow={orderFlowMode !== null ? {
          bubbles: indicatorSettings.bubbles.enabled,
          volumeProfile: indicatorSettings.volumeProfile.enabled,
          note: orderFlowNote,
          onEdit: id => {
            settingsBackupRef.current = structuredClone(indicatorSettings);
            setSettingsDialogIndicator(id);
          },
          onRemove: toggleOrderFlowIndicator,
        } : undefined}
        offsetForToolbar={!hideDrawingToolbar}
        readOnly={indicatorSettingsOverride != null && !onIndicatorSettingsSaved}
      />
      {!hideFocusButton && chartSettings.canvas.navigationButtons !== 'never' && <button
        type="button"
        onClick={focusTrade}
        className={`absolute ${hideDrawingToolbar ? 'left-12' : 'left-24'} ${compactToolbar ? 'top-7' : 'top-9'} z-20 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border backdrop-blur-md text-[8px] font-black uppercase tracking-wider shadow-sm transition-colors ${chartSettings.canvas.navigationButtons === 'hover' ? 'opacity-0 group-hover/chart:opacity-100' : ''} ${isDark ? 'bg-black/65 border-white/10 text-slate-300 hover:text-white' : 'bg-white/85 border-slate-200 text-slate-600 hover:text-slate-900'}`}
        title="Vrátit graf na vstup obchodu"
      >
        <LocateFixed size={11} /> Obchod
      </button>}
      {chartSettingsOpen && createPortal(
        <ChartSettingsDialog
          fullScreen={phoneLayout}
          settings={chartSettings}
          isDark={isDark}
          journalProfile={isChartSettingsJournalProfile()}
          onPreview={next => updateChartSettings(next, false)}
          onCancel={() => {
            if (chartSettingsBackupRef.current) updateChartSettings(chartSettingsBackupRef.current, false);
            chartSettingsBackupRef.current = null;
            setChartSettingsOpen(false);
          }}
          onApply={(next, allPanels) => {
            const previous = chartSettingsBackupRef.current;
            chartSettingsBackupRef.current = null;
            updateChartSettings(next, true, allPanels);
            setChartSettingsOpen(false);
            if (previous && isChartSettingsJournalProfile()) {
              announceChartProfileChange('Nastavení grafu změněno pro všechny grafy', () => {
                if (isChartSettingsJournalProfile()) updateChartSettings(previous, true, true);
              });
            }
          }}
        />,
        document.body,
      )}
      {settingsDialogIndicator && createPortal(
        <ChartIndicatorSettingsDialog
          indicator={settingsDialogIndicator}
          fullScreen={phoneLayout}
          settings={indicatorSettings}
          // Profil deníku: uložení platí vždy pro všechny grafy, volba „všechny grafy“ tu nemá smysl.
          singleChart={indicatorSettingsOverride != null || isIndicatorJournalProfile()}
          onPreview={next => updateIndicatorSettings(next)}
          onCancel={() => {
            if (settingsBackupRef.current) updateIndicatorSettings(settingsBackupRef.current);
            settingsBackupRef.current = null;
            setSettingsDialogIndicator(null);
          }}
          onApply={(next, allPanels) => {
            const previous = settingsBackupRef.current;
            const save = (value: AlphaTradeIndicatorSettings) => {
              // Nejdřív uložit, pak rozeslat — ostatní grafy si při události
              // přečtou profil z úložiště a musí už najít novou hodnotu.
              if (indicatorSettingsOverride) {
                persistTradeChartIndicatorSettings(value);
                onIndicatorSettingsSaved?.();
              } else {
                persistPanelIndicatorSettings(
                  value,
                  { panelId: settingsPanelId, allPanels },
                  legacySettingsStorageKey,
                );
              }
              updateIndicatorSettings(value, allPanels, true);
            };
            save(next);
            // Styl nestačí: panel, kde indikátor vypnutý, by změnu vůbec neukázal.
            if (allPanels && settingsDialogIndicator && settingsDialogIndicator !== 'bubbles' && settingsDialogIndicator !== 'volumeProfile') onIndicatorAppliedToAllPanels?.(settingsDialogIndicator);
            settingsBackupRef.current = null;
            setSettingsDialogIndicator(null);
            if (previous && isIndicatorJournalProfile()) {
              announceChartProfileChange('Styl indikátoru změněn ve všech grafech', () => {
                // Mezitím otevřený backtest: návrat deníku do session nepatří.
                if (isIndicatorJournalProfile()) save(previous);
              });
            }
          }}
        />,
        // Mimo graf: v detailu obchodu by ho modal (transform + overflow) ořízl.
        document.body,
      )}
      {!hideDrawingToolbar && selectedFib && fibSettingsOpen && <FibDrawingSettingsDialog
        engine={selectedFib.engine}
        drawing={selectedFib.drawing}
        onClose={() => setFibSettingsOpen(false)}
      />}
      {!hideDrawingToolbar && selectedDrawing && drawingSettingsOpen && <GenericDrawingSettingsDialog
        key={selectedDrawing.drawing.id}
        engine={selectedDrawing.engine}
        drawing={selectedDrawing.drawing}
        onClose={() => setDrawingSettingsOpen(false)}
      />}
      {contextMenu && createPortal(
        <div
          ref={contextMenuRef}
          role="menu"
          aria-label="Nabídka grafu"
          data-chart-context-menu
          data-chart-overlay-menu
          className={`fixed z-[10020] w-[230px] overflow-hidden rounded-md border py-1 text-[12px] shadow-[0_4px_16px_rgba(0,0,0,0.18)] ${isDark ? 'border-white/10 bg-[#1e222d] text-[#d1d4dc]' : 'border-[#d1d4dc] bg-white text-[#131722]'}`}
          style={{ left: contextMenu.left, top: contextMenu.top }}
          onPointerDown={event => event.stopPropagation()}
          onContextMenu={event => event.preventDefault()}
          onKeyDown={handleContextMenuKeyDown}
        >
          {contextMenu.skipBox && onSkipBox && <button type="button" role="menuitem" aria-label="Nevzal" className="flex items-center justify-between w-full px-3 h-10 font-semibold text-blue-500 hover:bg-blue-500/10 focus-visible:bg-blue-500/10" onClick={()=>{const box=contextMenu.skipBox!; setContextMenu(null);onSkipBox(box)}}>
            Nevzal <span className="font-mono text-[10px]">{contextMenu.skipBox.side==='buy'?'Long':'Short'} · {contextMenu.skipBox.price.toFixed(2)}</span>
          </button>}
          <button
            type="button"
            role="menuitem"
            aria-keyshortcuts="Alt+R"
            className={`group flex h-9 w-full items-center px-2 text-left outline-none transition-colors ${isDark ? 'hover:bg-[#2a2e39] focus-visible:bg-[#2a2e39]' : 'hover:bg-[#f0f3fa] focus-visible:bg-[#f0f3fa]'}`}
            onClick={() => {
              resetChartView(apiRef.current);
              setContextMenu(null);
            }}
          >
            <span className="mr-2 flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden="true">
              <RotateCcw size={15} strokeWidth={1.55} />
            </span>
            <span>Reset chart view</span>
            <kbd className="ml-auto text-[10px] font-normal text-[#787b86]">⌥ R</kbd>
          </button>
          <div className={`mx-2 h-px ${isDark ? 'bg-white/10' : 'bg-[#e0e3eb]'}`} />
          {onQuickPriceAlert && contextMenu.price != null && <>
            <button
              type="button"
              role="menuitem"
              className={`flex h-9 w-full items-center px-2 text-left outline-none transition-colors ${isDark ? 'hover:bg-[#2a2e39] focus-visible:bg-[#2a2e39]' : 'hover:bg-[#f0f3fa] focus-visible:bg-[#f0f3fa]'}`}
              onClick={() => { const { price } = contextMenu; setContextMenu(null); if (price != null) onQuickPriceAlert(price); }}
            >
              <span className="mr-2 flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden="true">
                <Bell size={15} strokeWidth={1.55} />
              </span>
              Rychlý alert
              <span className="ml-auto font-mono text-[10px] font-normal text-[#787b86]">{(Math.round(contextMenu.price / positionDefaultsForRoot(resolvedInstrumentRoot).tickSize) * positionDefaultsForRoot(resolvedInstrumentRoot).tickSize).toFixed(2)}</span>
            </button>
            <div className={`mx-2 h-px ${isDark ? 'bg-white/10' : 'bg-[#e0e3eb]'}`} />
          </>}
          {onAddChartNote && <>
            <button
              type="button"
              role="menuitem"
              className={`flex h-9 w-full items-center px-2 text-left outline-none transition-colors ${isDark ? 'hover:bg-[#2a2e39] focus-visible:bg-[#2a2e39]' : 'hover:bg-[#f0f3fa] focus-visible:bg-[#f0f3fa]'}`}
              onClick={() => { const { clientX, clientY } = contextMenu; setContextMenu(null); onAddChartNote(clientX, clientY); }}
            >
              <span className="mr-2 flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden="true">
                <StickyNote size={15} strokeWidth={1.55} />
              </span>
              Přidat poznámku
              <span className="ml-auto text-[10px] font-normal text-[#787b86]">dvojklik</span>
            </button>
            <div className={`mx-2 h-px ${isDark ? 'bg-white/10' : 'bg-[#e0e3eb]'}`} />
          </>}
          {contextMenu.positionSelected && onPositionQuickOrder && <>
            <button
              type="button"
              role="menuitem"
              disabled={Boolean(positionQuickOrderDisabledReason)}
              title={positionQuickOrderDisabledReason ?? undefined}
              className={`flex h-9 w-full items-center px-2 text-left outline-none transition-colors ${positionQuickOrderDisabledReason
                ? 'cursor-default opacity-40'
                : isDark ? 'hover:bg-[#2a2e39] focus-visible:bg-[#2a2e39]' : 'hover:bg-[#f0f3fa] focus-visible:bg-[#f0f3fa]'}`}
              onClick={() => { setContextMenu(null); onPositionQuickOrder(); }}
            >
              <span className="mr-2 flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden="true">
                <Zap size={15} strokeWidth={1.55} />
              </span>
              {positionQuickOrderLabel}
            </button>
            <div className={`mx-2 h-px ${isDark ? 'bg-white/10' : 'bg-[#e0e3eb]'}`} />
          </>}
          {contextOrderOptions.length > 0 && <>
            {contextOrderOptions.map(option => (
              <button
                key={`${option.side}-${option.type}`}
                type="button"
                role="menuitem"
                className={`flex min-h-9 w-full py-1 items-center px-2 text-left outline-none transition-colors ${isDark ? 'hover:bg-[#2a2e39] focus-visible:bg-[#2a2e39]' : 'hover:bg-[#f0f3fa] focus-visible:bg-[#f0f3fa]'}`}
                // Enter nebo mezerník mají `detail` 0: klávesa nikdy neodešle (`viaPointer`).
                onClick={event => submitContextOrder(option, event.detail > 0)}
              >
                <span
                  className={`mr-2 h-6 w-1 shrink-0 rounded-full ${option.side === 'buy' ? 'bg-emerald-500' : 'bg-rose-500'}`}
                  aria-hidden="true"
                />
                {option.label}{chartOrderLabelSuffix}
              </button>
            ))}
            <div className={`mx-2 h-px ${isDark ? 'bg-white/10' : 'bg-[#e0e3eb]'}`} />
          </>}
          <button
            type="button"
            role="menuitem"
            disabled={indicatorCount === 0}
            className={`flex h-9 w-full items-center px-2 text-left outline-none transition-colors ${indicatorCount === 0 ? 'cursor-default opacity-40' : isDark ? 'hover:bg-[#2a2e39] focus-visible:bg-[#2a2e39]' : 'hover:bg-[#f0f3fa] focus-visible:bg-[#f0f3fa]'}`}
            onClick={removeIndicators}
          >
            <span className="mr-2 flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden="true">
              <ChartNoAxesCombined size={15} strokeWidth={1.55} />
            </span>
            Remove indicators ({indicatorCount})
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={contextMenu.drawingCount === 0}
            className={`flex h-9 w-full items-center px-2 text-left outline-none transition-colors ${contextMenu.drawingCount === 0 ? 'cursor-default opacity-40' : isDark ? 'hover:bg-[#2a2e39] focus-visible:bg-[#2a2e39]' : 'hover:bg-[#f0f3fa] focus-visible:bg-[#f0f3fa]'}`}
            onClick={removeDrawings}
          >
            <span className="mr-2 flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden="true">
              <Eraser size={15} strokeWidth={1.55} />
            </span>
            Remove drawings ({contextMenu.drawingCount})
          </button>
          <div className={`mx-2 h-px ${isDark ? 'bg-white/10' : 'bg-[#e0e3eb]'}`} />
          <button
            type="button"
            role="menuitem"
            className={`flex h-9 w-full items-center px-2 text-left outline-none transition-colors ${isDark ? 'hover:bg-[#2a2e39] focus-visible:bg-[#2a2e39]' : 'hover:bg-[#f0f3fa] focus-visible:bg-[#f0f3fa]'}`}
            onClick={() => {
              chartSettingsBackupRef.current = structuredClone(chartSettingsRef.current);
              setChartSettingsOpen(true);
              setContextMenu(null);
            }}
          >
            <span className="mr-2 flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden="true">
              <Settings size={15} strokeWidth={1.55} />
            </span>
            Nastavení…
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
};

export default CandleKitTradeChart;
