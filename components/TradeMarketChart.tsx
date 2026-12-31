import TradeExecutionTimeline from './TradeExecutionTimeline';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  LineSeries,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type Logical,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import {
  Rectangle,
  TextAnnotation,
  TrendLine,
  type Drawing,
} from 'lightweight-charts-drawing';
import { Activity, AlertTriangle, BarChart3, LocateFixed, Loader2, Maximize2, Minimize2, RefreshCw } from 'lucide-react';
import TradeProgress from './TradeProgress';
import TradeEventPings from './TradeEventPings';
import ChartNotesLayer, { type ChartNoteAddRequest } from './ChartNotesLayer';
import ChartSnapshotButton from './ChartSnapshotButton';
import { captureChartWorkspaceSnapshotDataUrl } from '../services/chartSnapshot';
import { chartNotesOf, type ChartNote } from '../lib/chartNotes';
import { useDayNotesForWindow } from '../hooks/useDayNotesForWindow';
import { setReplayCandleMode, useReplayCandleMode } from '../services/chartReplayCandleMode';
import { drawingLayerDay } from '../services/chartDrawingLayer';
import TradeReplayBar, { type TradeReplayGoTo, type TradeReplaySpeed } from './TradeReplayBar';
import { entrySnapshotMoment, historyAt, tradeTimelineEvents } from '../lib/tradeReplay';
import { candleReplayPath, candleUntilFill, partialReplayCandle, type PathPoint } from '../lib/candleReplayPath';
import { JOURNAL_BUY_COLOR, JOURNAL_SELL_COLOR } from '../services/journalChartPrimitive';
import type { ChartViewApi } from '@getcandlekit/charts/react';
import { Trade } from '../types';
import CandleKitTradeChart, { SHARED_INDICATOR_SETTINGS_EVENT } from './CandleKitTradeChart';
import AlphaTradeChartWorkspace, { type WorkspaceReviewSlots } from './AlphaTradeChartWorkspace';
// Telefon: graf na celou obrazovku jako v deníku dne (dotykové kreslení, lišta, přehrávání).
const PhoneChartFullscreen = React.lazy(() => import('./day/DayFullscreenChart'));
const PHONE_CHART_MEDIA = '(max-width: 1023px)';
import ChartTimeframePicker from './ChartTimeframePicker';
import {
  aggregateCandles,
  calculateIndicators,
  calculateMarketStructure,
  findEntryFairValueGap,
  findEntryStructureEvent,
  findFairValueGaps,
  nearestBuiltinTimeframe,
  timeframeMinutes,
  MarketDataError,
  resolveMarketSymbol,
  type BuiltinMarketTimeframe,
  type MarketCandle,
  type MarketCandleResponse,
  type MarketTimeframe,
} from '../services/marketData';
import { onChartAppearanceScopeBroadcast } from '../services/chartAppearanceScope';
import { detailIndicatorStyleSnapshot, onTradeChartIndicatorsChange, readTradeChartIndicators, writeTradeChartIndicators, type TradeChartIndicators } from '../services/detailIndicators';
import { loadTradeChartCandles, loadTradeChartHistory, tradeChartDataAvailable, tradeChartTiming } from '../services/tradeChartData';
import { attachChartTouchGestures } from '../services/chartTouchPriceAxis';
import { ALPHATRADE_CHART_STYLE as chartStyle } from '../services/chartVisualStyle';
import { formatNqMnqTickPrice } from '../services/chartPriceTick';
import { chartAxisTickLabel, chartCrosshairTimeLabel } from '../services/chartTimeAxisFormat';

interface TradeMarketChartProps {
  trade: Trade;
  isDark: boolean;
  /**
   * `detail` = zjednodušený graf v detailu obchodu: jeden timeframe (1m), bez
   * indikátorů a kreslení, s průběhem obchodu a přehráváním. Všechno ostatní
   * je ve fullscreenu. Výchozí `full` zůstává pro ostatní místa.
   */
  variant?: 'full' | 'detail';
  /** Změna čísla = graf se znovu ukázal (návrat ze snímku) → znovu animace svíček. */
  revealKey?: number;
  /** Detail: poznámky v grafu (jinak se čtou z `trade.drawings`). */
  chartNotes?: readonly ChartNote[];
  /** Detail: bez něj jsou poznámky jen ke čtení. */
  onChartNotesChange?: (notes: ChartNote[]) => void;
  /** Tlačítko Snímek (detail i fullscreen): uloží obrázek ke snímkům obchodu. */
  onSaveSnapshot?: (image: Blob) => Promise<boolean>;
  /** Review týdne: rovnou fullscreen workspace s místy pro review; zavření = konec review. */
  review?: WorkspaceReviewSlots & {
    onClose: () => void;
    /**
     * Svíčky celého týdne pro kontrakt vybraného obchodu (review je stáhne
     * samo, kontrakt ověřený pro každý obchod — rollover). Graf nic nenačítá.
     */
    data: MarketCandleResponse;
  };
  /**
   * Vykreslovací stránka automatických snímků: jen graf (bez lišty,
   * přehrávání a úvodní animace), vždy s plnou historií. `entry` = stav
   * v okamžiku vstupu — žádná svíčka, plnění ani úroveň po něm. `onReady`
   * zazní jednou, až jsou data i záběr usazené; `onError`, když graf nebude.
   */
  snapshotRender?: { mode: 'entry' | 'exit'; onReady: () => void; onError: (message: string) => void };
  /**
   * Rozbor se skrytým výsledkem (jen `detail`): sám se rozehraje `before` minut před vstupem a stojí těsně
   * před svíčkou vstupu, dokud `decided` neřekne pokračovat. Do té doby nic v grafu neprozradí, co bylo dál.
   */
  rehearsal?: { before: number; decided: boolean; onEntry: () => void; onEnd: () => void };
  /** Detail vstupního příkazu po kliku v grafu ukazuje „Průběh“ (v hodnocení ho má levý panel). */
  entryOrderDetails?: boolean;
}

/** Automatické snímky: svíčky kontextu kolem obchodu (užší svíčky než v detailu). */
const SNAPSHOT_FRAME = { before: 50, after: 50 } as const;
const SNAPSHOT_ENTRY_FRAME = { before: 80, after: 20 } as const;
/** Krok přehrávání = jedna 1m svíčka; při 1x trvá půl vteřiny. */
const REPLAY_STEP_S = 60;
const REPLAY_TICK_MS = 500;
const floorMinute = (unix: number) => Math.floor(unix / 60) * 60;
const clockAt = (unix: number) => new Intl.DateTimeFormat('cs-CZ', { timeZone: 'Europe/Prague', hour: 'numeric', minute: '2-digit' }).format(unix * 1000);

const TRADE_CONTEXT_BARS: Record<BuiltinMarketTimeframe, { before: number; after: number }> = {
  '1m': { before: 45, after: 45 },
  '5m': { before: 48, after: 24 },
  '15m': { before: 32, after: 16 },
  '30m': { before: 24, after: 10 },
  '1h': { before: 24, after: 8 },
  '4h': { before: 12, after: 4 },
  '1d': { before: 8, after: 2 },
};

const asUnix = (value: number | string | undefined, fallback: number): number => {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.floor(value > 10_000_000_000 ? value / 1000 : value);
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return Math.floor(parsed / 1000);
  }
  return Math.floor(fallback / 1000);
};

const nearestCandleTime = (candles: MarketCandle[], target: number): UTCTimestamp => {
  let nearest = candles[0]?.time || target;
  let distance = Math.abs(nearest - target);
  for (const candle of candles) {
    const nextDistance = Math.abs(candle.time - target);
    if (nextDistance < distance) {
      nearest = candle.time;
      distance = nextDistance;
    }
  }
  return nearest as UTCTimestamp;
};

const fvgVisualStartTime = (candles: MarketCandle[], confirmationTime: number): UTCTimestamp => {
  const confirmationIndex = nearestCandleIndex(candles, confirmationTime);
  return (candles[Math.max(0, confirmationIndex - 1)]?.time || confirmationTime) as UTCTimestamp;
};

const nearestCandleIndex = (candles: MarketCandle[], target: number): number => {
  let nearestIndex = 0;
  let distance = Math.abs((candles[0]?.time || target) - target);
  for (let index = 1; index < candles.length; index += 1) {
    const nextDistance = Math.abs(candles[index].time - target);
    if (nextDistance < distance) {
      nearestIndex = index;
      distance = nextDistance;
    }
  }
  return nearestIndex;
};

const focusChartOnTrade = (
  chart: IChartApi | null,
  candles: MarketCandle[],
  timeframe: MarketTimeframe,
  entryUnix: number,
  exitUnix: number,
) => {
  if (!chart || candles.length === 0) return;
  const context = TRADE_CONTEXT_BARS[nearestBuiltinTimeframe(timeframe)];
  const entryIndex = nearestCandleIndex(candles, entryUnix);
  const exitIndex = nearestCandleIndex(candles, exitUnix);
  chart.timeScale().setVisibleLogicalRange({
    from: Math.max(0, entryIndex - context.before),
    to: Math.min(candles.length - 1, Math.max(entryIndex, exitIndex) + context.after),
  });
};

const TradeMarketChart: React.FC<TradeMarketChartProps> = ({ trade, isDark, variant = 'full', revealKey = 0, chartNotes, onChartNotesChange, onSaveSnapshot, review, snapshotRender, entryOrderDetails = true, rehearsal }) => {
  const detail = variant === 'detail';
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const [timeframe, setTimeframe] = useState<MarketTimeframe>('1m');
  const [root, setRoot] = useState<'MNQ' | 'NQ'>('MNQ');
  const [rawCandles, setRawCandles] = useState<MarketCandle[]>([]);
  const [providerSymbol, setProviderSymbol] = useState('');
  const [estimatedCostUsd, setEstimatedCostUsd] = useState<number | null>(null);
  /** Předběžné svíčky z TradingView (worker po výstupu) — Databento je ještě nemá. */
  const [provisional, setProvisional] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [retry, setRetry] = useState(0);
  const [showFvg, setShowFvg] = useState(false);
  const [showLevels, setShowLevels] = useState(false);
  const [showStructure, setShowStructure] = useState(false);
  const [chartEngine, setChartEngine] = useState<'candlekit' | 'classic'>('candlekit');
  const [isFullscreenState, setIsFullscreen] = useState(false);
  const [isPhone, setIsPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(PHONE_CHART_MEDIA).matches === true);
  useEffect(() => {
    const media = window.matchMedia?.(PHONE_CHART_MEDIA);
    if (!media) return;
    const update = () => setIsPhone(media.matches);
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);
  // Review týdne je vždy ve fullscreenu.
  const isFullscreen = isFullscreenState || Boolean(review);
  const reviewCloseRef = useRef(review?.onClose);
  reviewCloseRef.current = review?.onClose;

  // Časy i okno počítá stejně jako předstažení v detailu (services/tradeChartData).
  const timing = useMemo(() => tradeChartTiming(trade), [trade]);
  const { entryMs, exitMs } = timing;
  const marketSymbol = useMemo(() => resolveMarketSymbol(root, trade.symbol || trade.instrument), [root, trade.symbol, trade.instrument]);
  // Detail načte nejdřív jen seanci obchodu (1 dotaz); plná historie (16 dní)
  // se dotáhne až po posunu grafu doleva nebo ve fullscreenu — vždy až po
  // dokončeném prvním načtení a ke stejnému kontraktu.
  const snapshotMode = Boolean(snapshotRender);
  const [fullHistory, setFullHistory] = useState(!detail || snapshotMode);
  const [loadedSymbol, setLoadedSymbol] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  // Plná historie je v grafu (levely PDH/PDL/PWH a VWAP z ní počítají).
  const [historyReady, setHistoryReady] = useState(!detail);
  // Dotažení plné historie doběhlo (i neúspěšně) — snímek na něj čeká.
  const [historySettled, setHistorySettled] = useState(false);

  // Indikátory detailu = indikátory fullscreenu obchodu (platí pro všechny
  // obchody). Přidávají se ve fullscreenu; v detailu je legenda upraví nebo
  // odebere. Styl se čte ze snapshotu, nikdy z otevřené backtest session.
  const [tradeIndicators, setTradeIndicators] = useState<TradeChartIndicators>(readTradeChartIndicators);
  useEffect(() => onTradeChartIndicatorsChange(setTradeIndicators), []);
  const changeTradeIndicators = useCallback((next: TradeChartIndicators) => writeTradeChartIndicators(next), []);
  const toggleTradeIndicator = (id: keyof TradeChartIndicators) => changeTradeIndicators({ ...tradeIndicators, [id]: !tradeIndicators[id] });
  // Styl je po uživatelích a přihlášení se při načtení stránky teprve ověřuje —
  // po jeho vyřešení (a po změně session) se snapshot přečte znovu.
  const [indicatorStyleVersion, setIndicatorStyleVersion] = useState(0);
  useEffect(() => onChartAppearanceScopeBroadcast(() => setIndicatorStyleVersion(value => value + 1)), []);
  // Profil deníku: změna stylu v jiném grafu (fullscreen, Deník dne) se hned
  // projeví i tady.
  useEffect(() => {
    // Jen po uložení (nebo pokynu přečíst znovu) — náhled v dialogu ještě
    // v úložišti není a přečtení by ho hned vrátilo zpět.
    const reread = (event: Event) => {
      const detail = (event as CustomEvent<{ persisted?: boolean; reload?: boolean }>).detail;
      if (detail?.persisted || detail?.reload) setIndicatorStyleVersion(value => value + 1);
    };
    window.addEventListener(SHARED_INDICATOR_SETTINGS_EVENT, reread);
    return () => window.removeEventListener(SHARED_INDICATOR_SETTINGS_EVENT, reread);
  }, []);
  // Znovu i při každém návratu na graf.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- verze = pokyn přečíst znovu
  const indicatorStyle = useMemo(() => detailIndicatorStyleSnapshot(), [indicatorStyleVersion, revealKey]);
  const levelsWanted = tradeIndicators.levels;
  useEffect(() => { if (detail && levelsWanted) setFullHistory(true); }, [detail, levelsWanted, trade.id]);

  // ── Přehrávání obchodu (jen v detailu) ─────────────────────────────────
  // Kurzor = čas otevření poslední odkryté 1m svíčky; null = celý obchod.
  const history = trade.executionHistory;
  // Snímek „při vstupu“: přehrávání stojí na svíčce vstupu, historie končí vstupem.
  const snapshotEntry = useMemo(() => snapshotRender?.mode === 'entry' ? entrySnapshotMoment(history) : null, [history, snapshotRender?.mode]);
  const snapshotCursor = snapshotEntry ? floorMinute(Math.floor(snapshotEntry.atMs / 1000)) : null;
  const snapshotFrame = useMemo(() => !snapshotRender ? undefined
    : snapshotEntry ? { ...SNAPSHOT_ENTRY_FRAME, endMs: snapshotEntry.atMs } : SNAPSHOT_FRAME, [snapshotEntry, snapshotRender]);
  const events = useMemo(() => tradeTimelineEvents(history), [history]);
  const entryMinute = floorMinute(Math.floor(entryMs / 1000));
  const hidden = Boolean(rehearsal && !rehearsal.decided);
  const firstCursor = rehearsal ? entryMinute - Math.max(2, rehearsal.before) * 60 : snapshotCursor;
  const [cursor, setCursor] = useState<number | null>(firstCursor);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<TradeReplaySpeed>(1);
  const [focusRequest, setFocusRequest] = useState(0);
  const replayStart = rehearsal && firstCursor != null ? firstCursor : entryMinute - 10 * 60;
  // Po výstupu ještě čtvrthodina — je vidět, kam trh šel dál.
  const replayEnd = hidden ? entryMinute - REPLAY_STEP_S : floorMinute(Math.floor(exitMs / 1000)) + 15 * 60;
  // Události v právě odkryté svíčce už proběhly — svíčka pokrývá celou minutu.
  const cutoffMs = snapshotEntry ? snapshotEntry.cutoffMs : cursor == null ? null : (cursor + REPLAY_STEP_S) * 1000 - 1;
  const replayAnimationRef = useRef<{ time: number; progress: number } | null>(null);
  useEffect(() => { setCursor(firstCursor); setPlaying(false); replayAnimationRef.current = null; }, [trade.id, firstCursor]);
  // Rozpracovaná svíčka přehrávání: během kroku „žije“ přímo v grafu (mimo
  // React) po cestě z candleReplayPath — plnění obchodu v ní padnou přesně
  // na svůj čas a cenu. Po dokončení kroku ji převezme kurzor (a indikátory).
  const replayLoopRef = useRef({ cursor, rawCandles: [] as MarketCandle[], chartApi: null as ChartViewApi | null, timeframe: '1m' as MarketTimeframe });
  useEffect(() => {
    if (!playing) return;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const stepMs = REPLAY_TICK_MS / speed;
    let frame = 0;
    let stepStart = performance.now() - (replayAnimationRef.current?.progress ?? 0) * stepMs;
    let path: { time: number; points: PathPoint[]; candle: MarketCandle | null } | null = null;
    // Během přehrávání kurzor mění jen tahle smyčka — drží si ho sama, ať
    // nečeká na překreslení Reactu (jinak by svíčku rozehrála znovu).
    let current = replayLoopRef.current.cursor;
    const tick = (now: number) => {
      const { rawCandles: candlesNow, chartApi: api, timeframe: frameTf } = replayLoopRef.current;
      const next = Math.min(replayEnd, (current ?? replayStart) + REPLAY_STEP_S);
      const progress = (now - stepStart) / stepMs;
      if (progress >= 1 || next <= (current ?? replayStart)) {
        replayAnimationRef.current = null;
        path = null;
        stepStart = now;
        current = next;
        setCursor(next);
        if (next >= replayEnd) return;
        frame = window.requestAnimationFrame(tick);
        return;
      }
      // Animuje se jen 1m graf a jen v plynulém režimu (nastavení grafu →
      // Přehrávání); jinak svíčka naskočí celá.
      if (!reducedMotion && frameTf === '1m' && api && candleModeRef.current === 'smooth') {
        if (!path || path.time !== next) {
          const candle = candlesNow.find(item => item.time === next) ?? null;
          const fills = candle && history ? history.fills.filter(fill => fill.at >= next * 1000 && fill.at < next * 1000 + 60_000) : [];
          path = { time: next, candle, points: candle ? candleReplayPath(candle, fills) : [] };
        }
        if (path.candle) {
          try {
            const partial = partialReplayCandle(path.candle, path.points, progress);
            const controller = api.controller;
            const timeScale = controller.getChart().timeScale();
            const lastTs = controller.getBars().at(-1)?.ts;
            const appending = lastTs !== undefined && lastTs < next * 1000;
            const range = appending ? timeScale.getVisibleLogicalRange() : null;
            if (lastTs === undefined || lastTs <= next * 1000) {
              controller.updateBar({ ts: next * 1000, open: partial.open, high: partial.high, low: partial.low, close: partial.close, volume: partial.volume });
              // Přidaný bar nesmí posunout záběr — posun řeší replay efekt grafu.
              if (range) timeScale.setVisibleLogicalRange(range);
              replayAnimationRef.current = { time: next, progress };
            }
          } catch { /* graf se právě vyměnil */ }
        }
      }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [playing, speed, replayStart, replayEnd, history]);
  const candleMode = useReplayCandleMode(isDark);
  const candleModeRef = useRef(candleMode);
  candleModeRef.current = candleMode;
  useEffect(() => { if (playing && cursor != null && cursor >= replayEnd) setPlaying(false); }, [cursor, playing, replayEnd]);
  const replayAtEnd = cursor != null && cursor >= replayEnd;
  const rehearsalRef = useRef(rehearsal);
  rehearsalRef.current = rehearsal;
  // Rozbor se rozehraje sám, jakmile jsou svíčky, a po rozhodnutí pokračuje.
  const rehearsalReady = Boolean(rehearsal) && !loading && !error && rawCandles.length > 0;
  useEffect(() => { if (rehearsalReady) setPlaying(true); }, [rehearsalReady, hidden, trade.id]);
  useEffect(() => {
    if (!rehearsalReady || !replayAtEnd) return;
    if (hidden) rehearsalRef.current?.onEntry(); else rehearsalRef.current?.onEnd();
  }, [rehearsalReady, replayAtEnd, hidden]);

  // Při prvním zobrazení se svíčky „postaví“ zleva doprava: clona v barvě
  // pozadí přes plochu svíček se stáhne doprava, osy zůstávají stát.
  const [introDone, setIntroDone] = useState(false);
  // Review (vždy fullscreen) úvodní animaci nepotřebuje — ušetří render při přepnutí.
  useEffect(() => { if (!review) setIntroDone(false); }, [trade.id, revealKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Každý návrat na graf vycentruje obchod (nebo rozběhnuté přehrávání).
  const lastRevealRef = useRef(revealKey);
  useEffect(() => {
    if (lastRevealRef.current === revealKey) return;
    lastRevealRef.current = revealKey;
    setFocusRequest(value => value + 1);
  }, [revealKey]);
  // Přehrání od začátku: graf stojí, budoucí svíčky se „přetočí“ zprava
  // doleva (clona v barvě pozadí) a teprve pak se začne přehrávat.
  const [rewind, setRewind] = useState<{ left: number; width: number } | null>(null);
  const rewindArea = () => {
    if (!chartApi || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return null;
    try {
      const timeScale = chartApi.controller.getChart().timeScale();
      const index = candles.findIndex(candle => candle.time >= replayStart);
      if (index < 0) return null;
      const x = timeScale.logicalToCoordinate(index as Logical);
      const width = timeScale.width();
      if (x == null) return null;
      const left = Math.max(0, x + timeScale.options().barSpacing / 2);
      return left < width - 4 ? { left, width: width - left } : null;
    } catch { return null; }
  };
  const startFromBeginning = () => { setRewind(null); setCursor(replayStart); setPlaying(true); };
  const playPause = () => {
    if (rewind) return;
    if (playing) {
      setPlaying(false);
      // Rozpracovanou svíčku při pauze dokončíme — v grafu nesmí zůstat půlka.
      const animating = replayAnimationRef.current;
      replayAnimationRef.current = null;
      if (animating) setCursor(animating.time);
      return;
    }
    if (cursor == null || replayAtEnd) {
      const area = rewindArea();
      if (area) { setRewind(area); return; }
      setCursor(replayStart);
    }
    setPlaying(true);
  };
  const stepReplay = () => {
    setPlaying(false);
    replayAnimationRef.current = null;
    setCursor(current => current == null || current >= replayEnd ? replayStart : Math.min(replayEnd, current + REPLAY_STEP_S));
  };
  const firstSeries = events.find(event => event.seriesKey);
  const goToTargets: TradeReplayGoTo[] = [
    { id: 'next', label: 'Další událost', hint: '→' },
    { id: 'start', label: 'Začátek', hint: clockAt(replayStart) },
    { id: 'entry', label: 'Vstup', hint: clockAt(Math.floor(entryMs / 1000)) },
    ...(firstSeries ? [{ id: 'series', label: 'Posuny SL', hint: clockAt(Math.floor(firstSeries.at / 1000)) }] : []),
    { id: 'exit', label: 'Výstup', hint: clockAt(Math.floor(exitMs / 1000)) },
    { id: 'all', label: 'Celý obchod', hint: 'konec' },
  ];
  const goTo = (id: string) => {
    setPlaying(false);
    replayAnimationRef.current = null;
    if (id === 'all') { setCursor(null); setFocusRequest(value => value + 1); return; }
    const at = (ms: number) => floorMinute(Math.floor(ms / 1000));
    if (id === 'next') {
      const next = events.find(event => cutoffMs == null || event.at > cutoffMs);
      setCursor(next ? at(next.at) : null);
      return;
    }
    setCursor(id === 'start' ? replayStart : id === 'entry' ? at(entryMs) : id === 'series' && firstSeries ? at(firstSeries.at) : at(exitMs));
  };

  useEffect(() => {
    if (!isFullscreen) return;
    const previousOverflow = document.body.style.overflow;
    const appRoot = document.getElementById('root');
    const previousRootVisibility = appRoot?.style.visibility || '';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (document.querySelector('[data-chart-overlay-menu]')) return;
      // Review: Esc v poli pro psaní jen opustí pole, jinak zavře celé review.
      if (reviewCloseRef.current && (event.target as HTMLElement)?.closest?.('input, textarea, select')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (reviewCloseRef.current) reviewCloseRef.current();
      else setIsFullscreen(false);
    };
    document.body.style.overflow = 'hidden';
    if (appRoot) appRoot.style.visibility = 'hidden';
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.body.style.overflow = previousOverflow;
      if (appRoot) appRoot.style.visibility = previousRootVisibility;
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isFullscreen]);

  // Review: svíčky přicházejí hotové (týden, správný kontrakt).
  const reviewData = review?.data;
  useEffect(() => {
    if (!reviewData) return;
    setRawCandles(reviewData.candles);
    setLoadedSymbol(reviewData.symbol);
    setProviderSymbol(reviewData.sourceSymbol || reviewData.symbol);
    setEstimatedCostUsd(null);
    setProvisional(reviewData.provider === 'tradingview');
    setError(null);
    setLoading(false);
    setHistoryReady(true);
  }, [reviewData]);
  useEffect(() => {
    if (reviewData) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setRawCandles([]);
    setEstimatedCostUsd(null);
    setLoadedSymbol(null);
    setProvisional(false);
    // Fullscreen (i review týdne) chce vždy plnou historii.
    if (detail) { setFullHistory(levelsWanted || isFullscreen || snapshotMode); setHistoryReady(false); }
    setHistorySettled(false);
    if (!tradeChartDataAvailable(timing)) {
      // Předběžné svíčky z TradingView psal worker Tradovate kopírky (odstraněn 23. 11. 2026); čerstvý obchod
      // dostane graf, až ho zpřístupní Databento.
      setError({ code: 'data-not-yet-historical', message: 'Databento historical feed zpřístupní tento obchod přibližně 24 hodin po trhu.' });
      setLoading(false);
      return undefined;
    }
    Promise.resolve().then(() => loadTradeChartCandles(trade, root, detail ? 'session' : 'full', timing)).then(response => {
      if (cancelled) return;
      setRawCandles(response.candles);
      setLoadedSymbol(response.symbol);
      setProviderSymbol(response.sourceSymbol || response.symbol);
      setEstimatedCostUsd(typeof response.estimatedCostUsd === 'number' ? response.estimatedCostUsd : null);
    }).catch((reason: unknown) => {
      if (cancelled) return;
      const marketError = reason instanceof MarketDataError ? reason : new MarketDataError(reason instanceof Error ? reason.message : 'Neznámá chyba tržních dat.');
      setError({ code: marketError.code, message: marketError.message });
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- okno určují časy a kontrakt, ne identita obchodu
  }, [entryMs, exitMs, marketSymbol, retry, timing.firstEntry.at, timing.firstEntry.price, Boolean(reviewData)]);

  // Dotažení plné historie ke kontraktu, který vybralo první načtení.
  useEffect(() => {
    if (reviewData || provisional || !fullHistory || !loadedSymbol || loading) return;
    let cancelled = false;
    setHistoryLoading(true);
    loadTradeChartHistory(loadedSymbol, timing).then(response => {
      if (cancelled) return;
      if (response.candles.length >= rawCandlesRef.current.length) setRawCandles(response.candles);
      setHistoryReady(true);
    }).catch(() => { /* graf zůstane se seancí */ }).finally(() => { if (!cancelled) { setHistoryLoading(false); setHistorySettled(true); } });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- jednou po přepnutí na plnou historii
  }, [fullHistory, loadedSymbol, loading]);
  useEffect(() => { if (isFullscreen) setFullHistory(true); }, [isFullscreen]);

  const rawCandlesRef = useRef(rawCandles);
  rawCandlesRef.current = rawCandles;
  const candles = useMemo(() => aggregateCandles(rawCandles, timeframe), [rawCandles, timeframe]);
  const replayRawCandles = useMemo(
    () => cursor == null ? rawCandles : rawCandles.filter(candle => candle.time <= cursor)
      // Snímek při vstupu: svíčka vstupu jen od otevření po cenu vstupu.
      .map(candle => snapshotEntry && candle.time === cursor ? candleUntilFill(candle, snapshotEntry.price) : candle),
    [cursor, rawCandles, snapshotEntry],
  );
  const replayCandles = useMemo(
    () => cursor == null ? candles : aggregateCandles(replayRawCandles, timeframe),
    [candles, cursor, replayRawCandles, timeframe],
  );
  const replayTrade = useMemo(
    () => {
      const shown = cutoffMs != null && history ? { ...trade, executionHistory: historyAt(history, cutoffMs) } : trade;
      return hidden ? { ...shown, pnl: 0, exitPrice: undefined, stopLoss: undefined, takeProfit: undefined } : shown;
    },
    [cutoffMs, hidden, history, trade],
  );

  // Úrovně na cenové ose: vstup, SL a TP platné v okamžiku přehrávání
  // (bez přehrávání poslední před výstupem). Samotné čáry kreslí historie.
  const [chartApi, setChartApi] = useState<ChartViewApi | null>(null);
  // Vykreslovací stránka snímků: „připraveno“ až po svíčkách, plné historii
  // a usazeném záběru, které vydrží 400 ms (indikátory a vrstvy se kreslí
  // v dalších snímcích), a po načtení písem. Chyba se ohlásí hned.
  const [chartSettled, setChartSettled] = useState(false);
  const snapshotRenderRef = useRef(snapshotRender);
  snapshotRenderRef.current = snapshotRender;
  const snapshotReportedRef = useRef(false);
  const snapshotReady = snapshotMode && !loading && !error && candles.length > 0 && historySettled && chartSettled && chartApi != null;
  const snapshotProblem = !snapshotMode ? null
    : error ? error.message
      : snapshotRender?.mode === 'entry' && !snapshotEntry ? 'Obchod nemá vstupní plnění.'
        : !loading && candles.length === 0 ? 'Pro obchod nejsou svíčky.' : null;
  useEffect(() => {
    if (!snapshotMode || snapshotReportedRef.current) return;
    if (snapshotProblem) {
      snapshotReportedRef.current = true;
      snapshotRenderRef.current?.onError(snapshotProblem);
      return;
    }
    if (!snapshotReady) return;
    let frame = 0;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (document.fonts?.ready ?? Promise.resolve()).then(() => {
        if (cancelled) return;
        frame = window.requestAnimationFrame(() => { frame = window.requestAnimationFrame(() => {
          if (cancelled || snapshotReportedRef.current) return;
          snapshotReportedRef.current = true;
          snapshotRenderRef.current?.onReady();
        }); });
      });
    }, 400);
    return () => { cancelled = true; window.clearTimeout(timer); window.cancelAnimationFrame(frame); };
  }, [snapshotMode, snapshotProblem, snapshotReady]);
  // Poznámky v grafu (jen detail).
  const chartAreaRef = useRef<HTMLDivElement>(null);
  const [noteAddRequest, setNoteAddRequest] = useState<ChartNoteAddRequest | null>(null);
  const notes = useMemo(() => chartNotes ?? chartNotesOf(trade), [chartNotes, trade]);
  const noteBarTimes = useMemo(() => replayRawCandles.map(candle => candle.time), [replayRawCandles]);
  // Poznámky dne (příprava / živě / retro) pro dny grafu — jen pro čtení.
  const dayNotes = useDayNotesForWindow(
    rawCandles.length ? drawingLayerDay(rawCandles[0].time) : null,
    rawCandles.length ? drawingLayerDay(rawCandles[rawCandles.length - 1].time) : null,
    !snapshotMode,
  );
  replayLoopRef.current = { cursor, rawCandles, chartApi, timeframe };
  const entryFill = useMemo(() => history?.fills.filter(fill => fill.role === 'entry').sort((a, b) => a.at - b.at)[0], [history]);
  const showEntryLevel = entryFill != null && entryFill.at <= (cutoffMs ?? Infinity);
  // Výstup = poslední plnění uzavřeného obchodu (v přehrávání až po něm).
  const exitFill = useMemo(() => history?.position?.status === 'open' ? undefined
    : history?.fills.filter(fill => fill.role === 'exit').sort((a, b) => a.at - b.at).at(-1), [history]);
  const showExitLevel = exitFill != null && exitFill.at <= (cutoffMs ?? Infinity);
  // Na cenové ose jen vstup a výstup, bez popisků, v barvě šipek (Buy modře,
  // Sell červeně). SL/TP ukazují čáry v grafu, ne osa.
  useEffect(() => {
    if (!detail || !chartApi || !history) return;
    const series = chartApi.controller.getSeries() as ISeriesApi<'Candlestick'> | null;
    if (!series) return;
    const sideColor = (side: string | undefined, fallbackBuy: boolean) => (side ? side === 'Buy' : fallbackBuy) ? JOURNAL_BUY_COLOR : JOURNAL_SELL_COLOR;
    const long = String(trade.direction).toLowerCase() !== 'short';
    const lines = [
      showEntryLevel && entryFill ? { price: entryFill.price, color: sideColor(entryFill.side, long) } : null,
      showExitLevel && exitFill ? { price: exitFill.price, color: sideColor(exitFill.side, !long) } : null,
    ].filter((line): line is { price: number; color: string } => line != null)
      .map(line => series.createPriceLine({ ...line, lineWidth: 1, lineStyle: LineStyle.Dotted, lineVisible: false, axisLabelVisible: true, title: '' }));
    return () => { lines.forEach(line => { try { series.removePriceLine(line); } catch { /* graf už je pryč */ } }); };
  }, [detail, chartApi, history, showEntryLevel, showExitLevel, entryFill?.price, entryFill?.side, exitFill?.price, exitFill?.side, trade.direction]);

  // Výpočty níže kreslí jen klasický graf (lightweight-charts). Detail,
  // fullscreen i review používají CandleKit — bez těchto výpočtů přepnutí
  // obchodu v review nepřepočítává celý týden svíček.
  const classicChart = chartEngine === 'classic' && !detail;
  const indicators = useMemo(() => classicChart ? calculateIndicators(candles) : calculateIndicators([]), [candles, classicChart]);
  const fvgs = useMemo(() => {
    if (!classicChart) return [];
    const from = Math.floor(entryMs / 1000) - 8 * 3600;
    return findFairValueGaps(candles.filter(candle => candle.time >= from));
  }, [candles, entryMs, classicChart]);
  const structureEvents = useMemo(() => {
    if (!classicChart) return [];
    const from = Math.floor(entryMs / 1000) - 200 * 60;
    const to = Math.floor(Math.max(entryMs, exitMs) / 1000) + 30 * 60;
    return calculateMarketStructure(rawCandles)
      .filter(event => event.breakTime >= from && event.pivotTime <= to);
  }, [rawCandles, entryMs, exitMs, classicChart]);
  const entryFvg = useMemo(() => {
    if (!classicChart) return null;
    const entryMappedToFvg = trade.entryMap?.entryFvg === true
      || trade.ltfConfluence?.some(tag => /entry.*fvg/i.test(tag));
    if (!entryMappedToFvg) return null;
    const entryUnix = Math.floor(entryMs / 1000);
    return findEntryFairValueGap(
      findFairValueGaps(rawCandles.filter(candle => candle.time >= entryUnix - 8 * 3600 && candle.time <= entryUnix)),
      entryUnix,
      Number(trade.entryPrice),
      String(trade.direction).toLowerCase() === 'long' ? 'long' : 'short',
    );
  }, [rawCandles, entryMs, trade, classicChart]);
  const displayedEntryFvg = useMemo(() => {
    if (!entryFvg) return null;
    const from = Math.floor(entryMs / 1000) - 8 * 3600;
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
      structureEvents,
      Math.floor(entryMs / 1000),
      String(trade.direction).toLowerCase() === 'long' ? 'long' : 'short',
      desiredType,
    );
  }, [structureEvents, entryMs, trade]);

  useEffect(() => {
    if (chartEngine !== 'classic' || !containerRef.current || candles.length === 0) return;
    const background = isDark ? '#090d12' : '#ffffff';
    const text = isDark ? '#8794a5' : '#64748b';
    const border = isDark ? 'rgba(148,163,184,0.07)' : 'rgba(100,116,139,0.10)';
    const chart = createChart(containerRef.current, {
      width: containerRef.current.clientWidth,
      height: containerRef.current.clientHeight,
      layout: { background: { type: ColorType.Solid, color: background }, textColor: text, fontFamily: chartStyle.fontFamily, attributionLogo: false },
      grid: { vertLines: { color: 'transparent' }, horzLines: { color: 'transparent' } },
      rightPriceScale: { borderColor: border, scaleMargins: { top: 0.08, bottom: 0.22 } },
      timeScale: {
        borderColor: border,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 6,
        barSpacing: 8,
        minBarSpacing: 0.5,
        lockVisibleTimeRangeOnResize: true,
        rightBarStaysOnScroll: true,
        shiftVisibleRangeOnNewBar: false,
        tickMarkFormatter: (time: Time, tickMarkType: number) => chartAxisTickLabel(Number(time), tickMarkType),
      },
      localization: {
        locale: 'cs-CZ',
        timeFormatter: (time: Time) => chartCrosshairTimeLabel(Number(time)),
        priceFormatter: formatNqMnqTickPrice,
      },
      crosshair: { vertLine: { color: 'rgba(148,163,184,0.45)' }, horzLine: { color: 'rgba(148,163,184,0.45)' } },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
      handleScale: {
        axisPressedMouseMove: true,
        axisDoubleClickReset: false,
        mouseWheel: true,
        pinch: true,
      },
      kineticScroll: { mouse: true, touch: true },
    });
    chartRef.current = chart;
    const detachTouchGestures = attachChartTouchGestures(chart);

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: isDark ? chartStyle.bullBodyDark : chartStyle.bullBodyLight,
      downColor: chartStyle.bear,
      borderVisible: true,
      borderUpColor: isDark ? chartStyle.bullLineDark : chartStyle.bullLineLight,
      borderDownColor: chartStyle.bear,
      wickUpColor: isDark ? chartStyle.bullLineDark : chartStyle.bullLineLight,
      wickDownColor: chartStyle.bear,
      priceFormat: { type: 'price', precision: 2, minMove: 0.25 },
    });
    candleSeriesRef.current = candleSeries;
    candleSeries.setData(candles.map(candle => ({ ...candle, time: candle.time as UTCTimestamp })));

    const addLine = (data: Array<{ time: number; value: number | null }>, color: string, width: 1 | 2 = 1, style = LineStyle.Solid) => {
      const series = chart.addSeries(LineSeries, {
        color, lineWidth: width, lineStyle: style, priceLineVisible: false,
        lastValueVisible: false, crosshairMarkerVisible: false,
        autoscaleInfoProvider: () => null,
      });
      series.setData(data.map(item => item.value == null
        ? { time: item.time as UTCTimestamp }
        : { time: item.time as UTCTimestamp, value: item.value }));
      return series;
    };
    addLine(indicators.vwap, chartStyle.vwap, 2);
    addLine(indicators.upperDeviation, chartStyle.vwapDeviation, 1);
    addLine(indicators.lowerDeviation, chartStyle.vwapDeviation, 1);
    if (showLevels) {
      addLine(indicators.pdh, chartStyle.priorDay, 1);
      addLine(indicators.pdl, chartStyle.priorDay, 1);
      addLine(indicators.pwh, chartStyle.priorWeek, 1);
      addLine(indicators.pwl, chartStyle.priorWeek, 1);
      addLine(indicators.dayOpen, chartStyle.dayOpen, 1);
      addLine(indicators.weekOpen, chartStyle.weekOpen, 1);
      addLine(indicators.sessionHigh, chartStyle.sessionHigh, 1, LineStyle.Dotted);
      addLine(indicators.sessionLow, chartStyle.sessionLow, 1, LineStyle.Dotted);
    }

    const entryTime = nearestCandleTime(candles, asUnix(trade.entryTime || trade.entryDate, entryMs));
    const exitTime = nearestCandleTime(candles, asUnix(trade.timestamp || trade.exitDate, exitMs));
    const isLongTrade = String(trade.direction).toLowerCase() === 'long';
    createSeriesMarkers(candleSeries, [
      {
        time: entryTime,
        position: isLongTrade ? 'belowBar' : 'aboveBar',
        color: chartStyle.entry, shape: isLongTrade ? 'arrowUp' : 'arrowDown',
        text: entryFvg ? 'ENTRY FVG' : 'ENTRY',
      },
      {
        time: exitTime,
        position: isLongTrade ? 'aboveBar' : 'belowBar',
        color: chartStyle.exit, shape: isLongTrade ? 'arrowDown' : 'arrowUp',
        text: 'EXIT',
      },
    ]);

    const chartElement = containerRef.current;
    const chartDrawings: Drawing[] = [];
    const attachDrawing = <T extends Drawing>(drawing: T): T => {
      drawing.attach(candleSeries, chart, chartElement);
      chartDrawings.push(drawing);
      return drawing;
    };

    const entry = Number(trade.entryPrice);
    const stop = Number(trade.stopLoss);
    const target = Number(trade.takeProfit);
    const riskEnd = nearestCandleTime(candles, Math.max(
      exitTime as number,
      entryTime as number + Math.max(10, timeframeMinutes(timeframe)) * 60,
    ));
    if (Number.isFinite(entry) && entry > 0 && Number.isFinite(stop) && stop > 0) {
      attachDrawing(new Rectangle(
        `trade-risk-${trade.id}`,
        [{ time: entryTime, price: entry }, { time: riskEnd, price: stop }],
        { lineColor: chartStyle.positionRiskBorder, lineWidth: 1, fillColor: chartStyle.positionRiskFill },
        { locked: true, filled: true, showDimensions: false },
      ));
      attachDrawing(new TextAnnotation(
        `trade-stop-label-${trade.id}`,
        [{ time: riskEnd, price: stop }],
        { labelColor: '#64748b', lineColor: '#64748b' },
        {
          locked: true,
          text: `SL ${stop.toFixed(2)}`,
          fontSize: 10,
          fontWeight: '600',
          backgroundColor: isDark ? 'rgba(9,13,18,0.82)' : 'rgba(255,255,255,0.9)',
          borderColor: 'transparent',
          padding: 2,
        },
      ));
      if (Number.isFinite(target) && target > 0) {
        const risk = Math.abs(entry - stop);
        const rr = risk > 0 ? Math.abs(target - entry) / risk : 0;
        attachDrawing(new Rectangle(
          `trade-target-${trade.id}`,
          [{ time: entryTime, price: entry }, { time: riskEnd, price: target }],
          { lineColor: chartStyle.positionTargetBorder, lineWidth: 1, fillColor: chartStyle.positionTargetFill },
          { locked: true, filled: true, showDimensions: false },
        ));
        attachDrawing(new TextAnnotation(
          `trade-target-label-${trade.id}`,
          [{ time: riskEnd, price: target }],
          { labelColor: '#4a74cc', lineColor: '#4a74cc' },
          {
            locked: true,
            text: `TP ${target.toFixed(2)} · ${rr.toFixed(2)}R`,
            fontSize: 10,
            fontWeight: '600',
            backgroundColor: isDark ? 'rgba(9,13,18,0.82)' : 'rgba(255,255,255,0.9)',
            borderColor: 'transparent',
            padding: 2,
          },
        ));
      }
      attachDrawing(new TrendLine(
        `trade-entry-line-${trade.id}`,
        [{ time: entryTime, price: entry }, { time: riskEnd, price: entry }],
        { lineColor: chartStyle.entry, lineWidth: 1 },
        { locked: true },
      ));
    }

    if (showFvg || entryFvg) {
      const visibleFrom = Math.floor(entryMs / 1000) - 6 * 3600;
      const visibleTo = Math.floor(Math.max(exitMs, entryMs) / 1000) + 3 * 3600;
      const visibleGaps = showFvg
        ? fvgs.filter(gap => gap.endTime >= visibleFrom && gap.startTime <= visibleTo).slice(-64)
        : [];
      if (displayedEntryFvg && !visibleGaps.some(gap => gap.startTime === displayedEntryFvg.startTime)) visibleGaps.push(displayedEntryFvg);
      visibleGaps
        .forEach((gap, index) => {
          const isEntryGap = gap === displayedEntryFvg;
          const activeFill = gap.direction === 'bullish'
            ? (isEntryGap
              ? (gap.touched ? chartStyle.entryBullishFvgTouchedFill : chartStyle.entryBullishFvgFill)
              : (gap.touched ? chartStyle.bullishFvgTouchedFill : chartStyle.bullishFvgFill))
            : (isEntryGap
              ? (gap.touched ? chartStyle.entryBearishFvgTouchedFill : chartStyle.entryBearishFvgFill)
              : (gap.touched ? chartStyle.bearishFvgTouchedFill : chartStyle.bearishFvgFill));
          const attachFvgSegment = (
            suffix: string,
            startTime: number,
            endTime: number,
            top: number,
            bottom: number,
            fillColor: string,
          ) => attachDrawing(new Rectangle(
            `${isEntryGap ? 'entry-' : ''}fvg-${gap.startTime}-${index}-${suffix}`,
            [
              { time: nearestCandleTime(candles, startTime), price: top },
              { time: nearestCandleTime(candles, endTime), price: bottom },
            ],
            { lineColor: 'transparent', lineWidth: 1, fillColor },
            { locked: true, filled: true, showDimensions: false, zIndex: -1 },
          ));

          let stageStart = fvgVisualStartTime(candles, gap.startTime);
          let stageTop = gap.top;
          let stageBottom = gap.bottom;
          gap.mitigationSteps.forEach((step, stepIndex) => {
            attachFvgSegment(`active-${stepIndex}`, stageStart, step.time, stageTop, stageBottom, activeFill);
            stageStart = step.time as UTCTimestamp;
            stageTop = step.remainingTop;
            stageBottom = step.remainingBottom;
          });
          attachFvgSegment('active-last', stageStart, gap.endTime, stageTop, stageBottom, activeFill);
          gap.mitigationSteps.forEach((step, stepIndex) => {
            attachFvgSegment(
              `filled-${stepIndex}`,
              step.time,
              gap.endTime,
              step.filledTop,
              step.filledBottom,
              chartStyle.fvgMitigatedFill,
            );
          });
        });
    }

    const visibleStructureEvents = structureEvents.filter(event => (showStructure && timeframe === '1m') || event === entryStructure);
    if (visibleStructureEvents.length > 0) {
      visibleStructureEvents.forEach((event, index) => {
        const color = event.direction === 'bullish' ? chartStyle.bullishStructure : chartStyle.bearishStructure;
        const lineColor = event.direction === 'bullish'
          ? chartStyle.bullishStructureLine
          : chartStyle.bearishStructureLine;
        attachDrawing(new TrendLine(
          `structure-line-${event.breakTime}-${index}`,
          [
            { time: event.pivotTime as UTCTimestamp, price: event.price },
            { time: event.breakTime as UTCTimestamp, price: event.price },
          ],
          { lineColor, lineWidth: 1 },
          { locked: true },
        ));
        const labelTime = nearestCandleTime(candles, Math.floor((event.pivotTime + event.breakTime) / 2));
        attachDrawing(new TextAnnotation(
          `structure-label-${event.breakTime}-${index}`,
          [{ time: labelTime, price: event.price }],
          { labelColor: color, lineColor: color },
          {
            locked: true,
            text: event.type,
            fontSize: 10,
            fontWeight: '600',
            backgroundColor: 'transparent',
            borderColor: 'transparent',
            padding: 0,
          },
        ));
      });
    }

    const isOnRightPriceScale = (clientX: number) => {
      const rect = chartElement.getBoundingClientRect();
      const interactiveWidth = Math.max(64, chart.priceScale('right').width());
      return clientX >= rect.right - interactiveWidth;
    };
    let priceWheelFrame: number | null = null;
    let pendingPriceWheelDelta = 0;
    let pendingPriceWheelAnchorY = 0;
    const handlePriceScaleWheel = (event: WheelEvent) => {
      if (!isOnRightPriceScale(event.clientX)) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = chartElement.getBoundingClientRect();
      pendingPriceWheelDelta = Math.max(-240, Math.min(240, pendingPriceWheelDelta + event.deltaY));
      pendingPriceWheelAnchorY = event.clientY - rect.top;
      if (priceWheelFrame !== null) return;
      priceWheelFrame = window.requestAnimationFrame(() => {
        priceWheelFrame = null;
        const priceScale = chart.priceScale('right');
        const range = priceScale.getVisibleRange();
        const delta = pendingPriceWheelDelta;
        pendingPriceWheelDelta = 0;
        if (!range || delta === 0) return;
        const span = range.to - range.from;
        const anchor = candleSeries.coordinateToPrice(pendingPriceWheelAnchorY) ?? (range.from + range.to) / 2;
        const anchorRatio = span > 0 ? Math.max(0, Math.min(1, (anchor - range.from) / span)) : 0.5;
        const zoomFactor = Math.exp(Math.max(-0.24, Math.min(0.24, delta * 0.0015)));
        const nextSpan = Math.max(5, Math.min(20_000, span * zoomFactor));
        if (priceScale.options().autoScale) priceScale.setAutoScale(false);
        priceScale.setVisibleRange({
          from: anchor - nextSpan * anchorRatio,
          to: anchor + nextSpan * (1 - anchorRatio),
        });
      });
    };
    const handlePriceScaleDoubleClick = (event: MouseEvent) => {
      if (!isOnRightPriceScale(event.clientX)) return;
      event.preventDefault();
      event.stopPropagation();
      if (priceWheelFrame !== null) {
        window.cancelAnimationFrame(priceWheelFrame);
        priceWheelFrame = null;
        pendingPriceWheelDelta = 0;
      }
      chart.priceScale('right').setAutoScale(true);
    };
    chartElement.addEventListener('wheel', handlePriceScaleWheel, { passive: false, capture: true });
    chartElement.addEventListener('dblclick', handlePriceScaleDoubleClick, true);

    const resizeObserver = new ResizeObserver(entries => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      chart.applyOptions({ width: rect.width, height: rect.height });
    });
    resizeObserver.observe(containerRef.current);

    const entryUnix = asUnix(trade.entryTime || trade.entryDate, entryMs);
    const exitUnix = asUnix(trade.timestamp || trade.exitDate, exitMs);
    focusChartOnTrade(chart, candles, timeframe, entryUnix, exitUnix);

    return () => {
      resizeObserver.disconnect();
      chartElement.removeEventListener('wheel', handlePriceScaleWheel, true);
      chartElement.removeEventListener('dblclick', handlePriceScaleDoubleClick, true);
      if (priceWheelFrame !== null) window.cancelAnimationFrame(priceWheelFrame);
      chartDrawings.forEach(drawing => drawing.detach());
      detachTouchGestures();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
    };
  }, [candles, indicators, fvgs, structureEvents, displayedEntryFvg, entryFvg, entryStructure, timeframe, showFvg, showLevels, showStructure, chartEngine, isDark, trade, entryMs, exitMs]);

  const setupMessage = error?.code === 'provider-not-configured' || error?.code === 'endpoint-unavailable'
    ? 'Graf je připravený. Pro reálné CME svíčky zbývá nastavit DATABENTO_API_KEY v Supabase Edge Function secrets.'
    : error?.message;

  const detailButton = `h-7 inline-flex items-center gap-1.5 px-2 rounded-md text-[11px] font-bold transition-colors ${isDark ? 'text-slate-300 hover:bg-white/5 hover:text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'}`;
  const statusOverlays = (
    <>
      {loading && (
        <div className={`absolute inset-0 z-20 flex flex-col items-center justify-center bg-[var(--bg-card)]`}>
          <Loader2 size={28} className="animate-spin text-emerald-500" />
          <p className="mt-3 text-[11px] font-semibold text-slate-500">Načítám reálné MNQ svíčky</p>
        </div>
      )}
      {!loading && error && (
        <div className={`absolute inset-0 z-20 flex items-center justify-center p-8 bg-[var(--bg-card)]`}>
          <div className="max-w-md text-center">
            {error.code === 'data-not-yet-historical' ? <Activity size={34} className="mx-auto text-blue-400" /> : <AlertTriangle size={34} className="mx-auto text-amber-400" />}
            <p className={`mt-4 text-sm font-black ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{setupMessage}</p>
            <p className="mt-2 text-[10px] leading-relaxed text-slate-500">Žádná náhradní ani syntetická data se nezobrazují, aby analýza nebyla zavádějící.</p>
            <button onClick={() => setRetry(value => value + 1)} className="mt-4 inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-blue-500/10 text-blue-400 text-[11px] font-semibold hover:bg-blue-500/20">
              <RefreshCw size={12} /> Zkusit znovu
            </button>
          </div>
        </div>
      )}
    </>
  );

  // Detail obchodu: jen trh, Obchod, Průběh a Fullscreen. Timeframy,
  // indikátory i kreslení jsou ve fullscreenu (stejný workspace jako backtest).
  const detailContent = (
    <div data-trade-chart className={`h-full min-h-[360px] flex flex-col bg-[var(--bg-card)]`}>
      {!snapshotMode && <div className={`h-10 shrink-0 flex items-center gap-1 px-3 border-b ${isDark ? 'border-white/5' : 'border-slate-200'}`}>
        <span className={`text-[12px] font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>{root}</span>
        <span className="ml-1.5 whitespace-nowrap text-[11px] font-semibold text-slate-500">1m · CME</span>
        <span className="flex-1" />
        <button type="button" className={detailButton} onClick={() => setFocusRequest(value => value + 1)} title="Vycentrovat graf na obchod" aria-label="Vycentrovat na obchod">
          <LocateFixed size={13} /> <span className="hidden sm:inline">Obchod</span>
        </button>
        {!hidden && <TradeProgress events={events} cursorMs={cutoffMs} isDark={isDark} orderDetails={entryOrderDetails} />}
        {onSaveSnapshot && candles.length > 0 && !loading && !error && (
          <ChartSnapshotButton
            className={detailButton}
            capture={async () => {
              if (!chartAreaRef.current) throw new Error('Graf ještě není připravený.');
              return captureChartWorkspaceSnapshotDataUrl(chartAreaRef.current, isDark, { hideControls: true });
            }}
            onSave={onSaveSnapshot}
            flashTarget={() => chartAreaRef.current}
          />
        )}
        {!rehearsal && <button type="button" className={detailButton} onClick={() => setIsFullscreen(true)} title="Otevřít ve fullscreenu — timeframy, indikátory, kreslení" aria-label="Otevřít fullscreen graf">
          <Maximize2 size={13} /> <span className="hidden sm:inline">Fullscreen</span>
        </button>}
      </div>}
      <div ref={chartAreaRef} className="relative flex-1 min-h-0">
        {candles.length > 0 && (
          <CandleKitTradeChart
            orderFlowHistory
            trade={replayTrade}
            candles={replayCandles}
            rawCandles={replayRawCandles}
            timeframe={timeframe}
            entryMs={entryMs}
            exitMs={exitMs}
            showFvg={tradeIndicators.fvg}
            // Levely a VWAP až s plnou historií — z neúplné by PDH/PDL lhaly.
            showLevels={levelsWanted && historyReady}
            showStructure={tradeIndicators.structure}
            onToggleFvg={() => toggleTradeIndicator('fvg')}
            onToggleLevels={() => toggleTradeIndicator('levels')}
            onToggleStructure={() => toggleTradeIndicator('structure')}
            indicatorSettingsOverride={indicatorStyle}
            onIndicatorSettingsSaved={() => setIndicatorStyleVersion(value => value + 1)}
            isDark={isDark}
            compactMode
            hideDrawingToolbar
            hideFocusButton
            keyboardShortcutsActive={false}
            focusRequest={focusRequest}
            replayActive={cursor != null}
            replayCursorTime={cursor}
            journalHistoryInReplay
            centeredTradeView
            onNeedOlderHistory={!fullHistory && !snapshotMode ? () => setFullHistory(true) : undefined}
            onViewportSettled={snapshotMode ? setChartSettled : undefined}
            // Snímky: víc okolí obchodu (užší svíčky) než v detailu; při
            // vstupu vstup vpravo, za ním jen malá rezerva prázdné budoucnosti.
            tradeViewFrame={snapshotFrame}
            hideTradeResult={Boolean(snapshotEntry) || hidden}
            olderHistoryLoading={historyLoading}
            onChartApiReady={setChartApi}
            onAddChartNote={onChartNotesChange ? (clientX, clientY) => setNoteAddRequest({ clientX, clientY, nonce: Date.now() }) : undefined}
          />
        )}
        {candles.length > 0 && !loading && !error && !rehearsal && (
          <ChartNotesLayer
            chartApi={chartApi}
            containerRef={chartAreaRef}
            notes={notes}
            barTimes={noteBarTimes}
            replayCursor={cursor}
            editable={Boolean(onChartNotesChange)}
            isDark={isDark}
            addRequest={noteAddRequest}
            onChange={next => onChartNotesChange?.(next)}
          />
        )}
        {candles.length > 0 && !loading && !error && !rehearsal && dayNotes.length > 0 && (
          <ChartNotesLayer
            chartApi={chartApi}
            containerRef={chartAreaRef}
            notes={dayNotes}
            barTimes={noteBarTimes}
            replayCursor={cursor}
            editable={false}
            isDark={isDark}
            addRequest={null}
            onChange={() => {}}
          />
        )}
        {candles.length > 0 && !loading && !error && !snapshotMode && (
          <TradeEventPings chartApi={chartApi} containerRef={chartAreaRef} events={events} cutoffMs={cutoffMs} barTimes={noteBarTimes} />
        )}
        {rewind && (
          <div aria-hidden="true" onAnimationEnd={startFromBeginning} style={{ left: rewind.left, width: rewind.width }}
            className={`trade-chart-rewind pointer-events-none absolute top-0 bottom-[28px] z-10 bg-[var(--bg-card)]`} />
        )}
        {!loading && !error && candles.length > 0 && !introDone && !snapshotMode && (
          <div aria-hidden="true" onAnimationEnd={() => setIntroDone(true)}
            className={`trade-chart-reveal pointer-events-none absolute left-0 top-0 right-[84px] bottom-[28px] z-10 bg-[var(--bg-card)]`} />
        )}
        {statusOverlays}
        {!loading && !error && candles.length > 0 && (history || rehearsal) && !snapshotMode && (
          <TradeReplayBar
            isDark={isDark}
            playing={playing}
            atEnd={replayAtEnd}
            speed={speed}
            goTo={rehearsal ? [] : goToTargets}
            onPlayPause={playPause}
            onStep={stepReplay}
            onSpeed={setSpeed}
            onGoTo={goTo}
            candleMode={candleMode}
            onCandleMode={mode => setReplayCandleMode(mode, isDark)}
          />
        )}
      </div>
    </div>
  );

  const chartContent = (
    <div className={`${isFullscreen ? 'fixed inset-0 z-[300] min-h-0' : 'h-full min-h-[360px]'} flex flex-col bg-[var(--bg-card)]`}>
      <div className={`h-11 shrink-0 flex items-center justify-between gap-3 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-page)]`}>
        <div className="flex items-center gap-2 min-w-0">
          <BarChart3 size={14} className="text-emerald-500 shrink-0" />
          <div className="flex rounded-lg overflow-hidden border border-white/10 shrink-0">
            {(['MNQ', 'NQ'] as const).map(option => (
              <button key={option} onClick={() => setRoot(option)} className={`px-2 py-1 text-[9px] font-black transition-colors ${root === option ? 'bg-emerald-500 text-white' : 'text-slate-500 hover:text-slate-300'}`}>{option}</button>
            ))}
          </div>
          <span className="hidden md:inline text-[9px] font-mono text-slate-500 truncate">{providerSymbol || marketSymbol} · {provisional ? 'předběžně · TV' : 'CME'}</span>
          {isFullscreen && <span className="hidden md:inline text-[11px] font-semibold text-violet-400">Workspace</span>}
          <div className="hidden lg:flex rounded-lg overflow-hidden border border-white/10 shrink-0">
            <button
              type="button"
              onClick={() => setChartEngine('candlekit')}
              className={`px-2 py-1 text-[11px] font-semibold transition-colors ${chartEngine === 'candlekit' ? 'bg-violet-500 text-white' : 'text-slate-500 hover:text-slate-300'}`}
            >
              CandleKit
            </button>
            <button
              type="button"
              onClick={() => setChartEngine('classic')}
              className={`px-2 py-1 text-[11px] font-semibold transition-colors ${chartEngine === 'classic' ? 'bg-slate-600 text-white' : 'text-slate-500 hover:text-slate-300'}`}
            >
              Původní
            </button>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={() => setShowFvg(value => !value)} className={`px-2 py-1 rounded-md text-[11px] font-semibold border ${showFvg ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25' : 'text-slate-500 border-white/10'}`}>FVG</button>
          <button onClick={() => setShowLevels(value => !value)} className={`px-2 py-1 rounded-md text-[11px] font-semibold border ${showLevels ? 'text-blue-400 bg-blue-500/10 border-blue-500/25' : 'text-slate-500 border-white/10'}`}>Levels</button>
          {timeframe === '1m' && <button onClick={() => setShowStructure(value => !value)} className={`px-2 py-1 rounded-md text-[11px] font-semibold border ${showStructure ? 'text-teal-400 bg-teal-500/10 border-teal-500/25' : 'text-slate-500 border-white/10'}`}>CHoCH/BOS</button>}
          <ChartTimeframePicker value={timeframe} onChange={setTimeframe} isDark={isDark} compact />
          <button
            type="button"
            onClick={() => setIsFullscreen(value => !value)}
            className={`p-1.5 rounded-lg border transition-colors ${isDark ? 'border-white/10 text-slate-400 hover:bg-white/10 hover:text-white' : 'border-slate-200 text-slate-500 hover:bg-white hover:text-slate-900'}`}
            title={isFullscreen ? 'Zavřít fullscreen (Esc)' : 'Otevřít fullscreen workspace'}
            aria-label={isFullscreen ? 'Zavřít fullscreen graf' : 'Otevřít fullscreen graf'}
          >
            {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        </div>
      </div>

      <div className="relative flex-1 min-h-0">
        {chartEngine === 'candlekit' && candles.length > 0 ? (
          <CandleKitTradeChart
            orderFlowHistory
            trade={trade}
            candles={candles}
            rawCandles={rawCandles}
            timeframe={timeframe}
            entryMs={entryMs}
            exitMs={exitMs}
            showFvg={showFvg}
            showLevels={showLevels}
            showStructure={showStructure}
            isDark={isDark}
            compactMode
            onToggleFvg={() => setShowFvg(value => !value)}
            onToggleLevels={() => setShowLevels(value => !value)}
            onToggleStructure={() => setShowStructure(value => !value)}
          />
        ) : (
          <div ref={containerRef} className="absolute inset-0" />
        )}
        {chartEngine === 'classic' && !loading && !error && (
          <button
            onClick={() => focusChartOnTrade(
              chartRef.current,
              candles,
              timeframe,
              asUnix(trade.entryTime || trade.entryDate, entryMs),
              asUnix(trade.timestamp || trade.exitDate, exitMs),
            )}
            className={`absolute left-3 top-3 z-20 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border backdrop-blur-md text-[11px] font-semibold shadow-sm transition-colors ${isDark ? 'bg-black/65 border-white/10 text-slate-300 hover:text-white' : 'bg-white/85 border-slate-200 text-slate-600 hover:text-slate-900'}`}
            title="Vrátit graf na vstup obchodu"
            aria-label="Vycentrovat na obchod"
          >
            <LocateFixed size={11} /> Obchod
          </button>
        )}
        {loading && (
          <div className={`absolute inset-0 z-20 flex flex-col items-center justify-center bg-[var(--bg-card)]`}>
            <Loader2 size={28} className="animate-spin text-emerald-500" />
            <p className="mt-3 text-[11px] font-semibold text-slate-500">Načítám reálné MNQ svíčky</p>
          </div>
        )}
        {!loading && error && (
          <div className={`absolute inset-0 z-20 flex items-center justify-center p-8 bg-[var(--bg-card)]`}>
            <div className="max-w-md text-center">
              {error.code === 'data-not-yet-historical' ? <Activity size={34} className="mx-auto text-blue-400" /> : <AlertTriangle size={34} className="mx-auto text-amber-400" />}
              <p className={`mt-4 text-sm font-black ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{setupMessage}</p>
              <p className="mt-2 text-[10px] leading-relaxed text-slate-500">Žádná náhradní ani syntetická data se nezobrazují, aby analýza nebyla zavádějící.</p>
              <button onClick={() => setRetry(value => value + 1)} className="mt-4 inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-blue-500/10 text-blue-400 text-[11px] font-semibold hover:bg-blue-500/20">
                <RefreshCw size={12} /> Zkusit znovu
              </button>
            </div>
          </div>
        )}
        {!loading && !error && !trade.executionHistory && !trade.stopLoss && (
          <div className="absolute left-3 bottom-8 z-20 px-2 py-1 rounded-lg bg-amber-500/90 text-black text-[9px] font-black shadow-lg">
            Risk box chybí: původní SL není uložený
          </div>
        )}
      </div>
      <div className={`h-7 shrink-0 px-3 flex items-center gap-4 border-t text-[11px] font-bold ${isDark ? 'border-white/5 text-slate-600' : 'border-slate-200 text-slate-400'}`}>
        <span className="text-amber-500">VWAP ±1σ</span><span className="text-blue-400">PDH / PDL</span><span className="text-violet-400">PWH / PWL</span><span>Časy Praha</span><span className="ml-auto">{provisional ? 'Předběžně · TradingView — Databento do 24 h' : `Databento · GLBX.MDP3${estimatedCostUsd !== null ? ` · request ≤ $${estimatedCostUsd.toFixed(4)}` : ''}`}</span>
      </div>
      <TradeExecutionTimeline history={trade.executionHistory} isDark={isDark} candleCoverage={!loading && !error ? { candles: rawCandles, intervalSeconds: 60 } : undefined} />
    </div>
  );

  // Telefon: telefonní graf na celou obrazovku (review týdne do něj vloží své panely).
  if (isFullscreen && isPhone) {
    const windowMs = 30 * 60_000;
    return (
      <>
        {!review && (detail ? detailContent : chartContent)}
        <React.Suspense fallback={null}>
          <PhoneChartFullscreen
            source={{
              key: `trade:${trade.id}`,
              candles: rawCandles,
              loading,
              error: error?.message ?? null,
              trades: review ? [...review.trades] : [trade],
              anchor: trade,
              drawingKeyId: review ? review.drawingKey : `trade:${trade.id}`,
              drawingScope: review ? 'review' : 'trade',
              chartNotes: notes,
              onChartNotesChange,
              onSlotsReady: review?.onSlotsReady,
              onReplayCursor: review?.onReplayCursor,
            }}
            isDark={isDark}
            timeframe={timeframe}
            onTimeframe={setTimeframe}
            range={{ from: entryMs - windowMs, to: exitMs + windowMs }}
            focusKeyPrefix={`trade:${trade.id}`}
            selectedTrade={null}
            onClose={() => (review ? review.onClose() : setIsFullscreen(false))}
          />
        </React.Suspense>
      </>
    );
  }

  return isFullscreen
    ? createPortal(
      <AlphaTradeChartWorkspace
        trade={trade}
        entryMs={entryMs}
        exitMs={exitMs}
        initialRoot={root}
        initialCandles={rawCandles}
        isDark={isDark}
        tradeIndicators={tradeIndicators}
        onTradeIndicatorsChange={changeTradeIndicators}
        chartNotes={notes}
        onChartNotesChange={onChartNotesChange}
        onSaveSnapshot={onSaveSnapshot}
        review={review}
        onClose={() => (review ? review.onClose() : setIsFullscreen(false))}
      />,
      document.body,
    )
    : detail ? detailContent : chartContent;
};

export default TradeMarketChart;
