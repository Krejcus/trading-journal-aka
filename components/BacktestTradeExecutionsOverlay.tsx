import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ChartViewApi } from '@getcandlekit/charts/react';
import type { UTCTimestamp } from 'lightweight-charts';
import type { MarketTimeframe } from '../services/marketDataCalculations';
import { closedTradeForExecution, executionWindow } from '../services/backtestExecutionWindow';
import { registerTradeSelection } from '../lib/olderHistoryGate';
import type { BacktestClosedTrade, BacktestFill } from '../services/backtestTypes';
import type { ChartExecutionMarkerSize } from '../services/chartSettings';
import {
  backtestExecutionMarkers,
  type BacktestExecutionMarker,
} from '../services/backtestExecutionMarkers';

interface Props {
  api: ChartViewApi;
  timeframe: MarketTimeframe;
  trades: BacktestClosedTrade[];
  fills: BacktestFill[];
  isDark: boolean;
  showTradeLines: boolean;
  showExecutionMarkers: boolean;
  executionMarkerSize: ChartExecutionMarkerSize;
  onTradeSelect?: (tradeId: string) => void;
}

export interface TradeCoordinates {
  id: string;
  entryX: number;
  entryY: number;
  exitX: number;
  exitY: number;
}

interface PointerPosition {
  clientX: number;
  clientY: number;
}

export interface MarkerCoordinates extends BacktestExecutionMarker {
  x: number;
  y: number;
}

// Center on the pointer where possible, then keep the entire tooltip
// within this pane. A marker near the top gets the label below it.
const tooltipPosition = ({ x, y }: { x: number; y: number }) => ({
  left: 4, top: 0, width: 'max-content', maxWidth: 'calc(100% - 8px)',
  transform: `translate(clamp(0px, calc(${x - 4}px - 50%), calc(100cqw - 100% - 8px)), ${y < 56 ? `${y + 10}px` : `calc(${y - 10}px - 100%)`})`,
});

const formatMoney = (value: number) => `${value >= 0 ? '+' : '−'}$${Math.abs(value).toFixed(2)}`;
const tradeColor = (pnl: number) => pnl > 0 ? '#059669' : pnl < 0 ? '#ef4444' : '#2563eb';
const distanceToSegment = (
  x: number,
  y: number,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
) => {
  const dx = endX - startX;
  const dy = endY - startY;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(x - startX, y - startY);
  const position = Math.max(0, Math.min(1, ((x - startX) * dx + (y - startY) * dy) / lengthSquared));
  return Math.hypot(x - (startX + position * dx), y - (startY + position * dy));
};
const hoveredTradeAtPointer = (
  coordinates: TradeCoordinates[],
  pointer: PointerPosition | null,
  rect: DOMRect,
) => {
  if (!pointer) return null;
  const x = pointer.clientX - rect.left;
  const y = pointer.clientY - rect.top;
  if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null;
  let nearest: TradeCoordinates | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  coordinates.forEach(point => {
    const distance = distanceToSegment(
      x,
      y,
      point.entryX,
      point.entryY,
      point.exitX,
      point.exitY,
    );
    if (distance < nearestDistance) {
      nearest = point;
      nearestDistance = distance;
    }
  });
  return nearest && nearestDistance <= 7 ? { id: nearest.id, x, y } : null;
};
const hoveredMarkerAtPointer = (
  markers: MarkerCoordinates[],
  pointer: PointerPosition | null,
  rect: DOMRect,
) => {
  if (!pointer) return null;
  const x = pointer.clientX - rect.left;
  const y = pointer.clientY - rect.top;
  if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null;
  let nearest: MarkerCoordinates | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  markers.forEach(marker => {
    const distance = Math.hypot(x - marker.x, y - marker.y);
    if (distance <= nearestDistance) {
      nearest = marker;
      nearestDistance = distance;
    }
  });
  return nearest && nearestDistance <= 9 ? { id: nearest.id, x: nearest.x, y: nearest.y } : null;
};

export const backtestTradeIdAtPointer = ({
  coordinates,
  markers,
  executionMarkers,
  trades,
  fills,
  pointer,
  rect,
}: {
  coordinates: TradeCoordinates[];
  markers: MarkerCoordinates[];
  executionMarkers: BacktestExecutionMarker[];
  fills?: BacktestFill[];
  trades: BacktestClosedTrade[];
  pointer: PointerPosition;
  rect: DOMRect;
}): string | null => {
  // The marker is painted above the connector. Clicking it must open the
  // same execution that the tooltip identifies, including partial exits.
  const markerHit = hoveredMarkerAtPointer(markers, pointer, rect);
  if (!markerHit) return hoveredTradeAtPointer(coordinates, pointer, rect)?.id ?? null;
  const marker = executionMarkers.find(candidate => candidate.id === markerHit.id);
  if (!marker) return null;
  return closedTradeForExecution(marker, trades, fills?.find(fill => fill.id === marker.id))?.id ?? null;
};

type HoverPoint = { id: string; x: number; y: number } | null;

/**
 * Vrátí předchozí referenci, pokud se hover fakticky nezměnil.
 *
 * Bez tohohle vznikal při každém přepočtu souřadnic nový objekt `{id, x, y}`.
 * React proto překreslil overlay, překreslení hnulo rozsahem grafu, změna
 * rozsahu spustila další přepočet — a smyčka držela hlavní vlákno desítky
 * sekund (naměřeno 29 → 59 → 103 s podle délky načtené historie).
 */
export const hoverUpdater = (next: HoverPoint) => (current: HoverPoint): HoverPoint => {
  if (!next) return current === null ? current : null;
  if (current?.id === next.id && current.x === next.x && current.y === next.y) return current;
  return next;
};
const paintTradeExecutions = (
  canvas: HTMLCanvasElement,
  coordinates: TradeCoordinates[],
  tradesById: ReadonlyMap<string, BacktestClosedTrade>,
  markers: MarkerCoordinates[],
  width: number,
  height: number,
  markerSize: ChartExecutionMarkerSize,
) => {
  const ratio = window.devicePixelRatio || 1;
  const pixelWidth = Math.max(1, Math.round(width * ratio));
  const pixelHeight = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  const context = canvas.getContext('2d');
  if (!context) return;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  coordinates.forEach(point => {
    const trade = tradesById.get(point.id);
    if (!trade) return;
    const color = tradeColor(trade.pnl);
    context.save();
    context.strokeStyle = color;
    context.globalAlpha = 0.68;
    context.lineWidth = 0.75;
    context.setLineDash([2, 4]);
    context.beginPath();
    context.moveTo(point.entryX, point.entryY);
    context.lineTo(point.exitX, point.exitY);
    context.stroke();
    context.restore();

  });
  const markerHeight = markerSize === 'small' ? 4 : markerSize === 'large' ? 8 : 5;
  const markerHalfWidth = markerSize === 'small' ? 3 : markerSize === 'large' ? 6 : 4;
  markers.forEach(marker => {
    const baseY = marker.y + (marker.pointsUp ? markerHeight : -markerHeight);
    context.fillStyle = marker.color;
    context.beginPath();
    context.moveTo(marker.x, marker.y);
    context.lineTo(marker.x - markerHalfWidth, baseY);
    context.lineTo(marker.x + markerHalfWidth, baseY);
    context.closePath();
    context.fill();
  });
};
const exitLabel = (reason: BacktestClosedTrade['reason']) => {
  if (reason === 'stop-loss') return 'SL';
  if (reason === 'take-profit') return 'TP';
  if (reason === 'session-close') return 'EOD';
  return 'Exit';
};

const BacktestTradeExecutionsOverlay: React.FC<Props> = ({
  api,
  timeframe,
  trades,
  fills,
  isDark,
  showTradeLines,
  showExecutionMarkers,
  executionMarkerSize,
  onTradeSelect,
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tradesRef = useRef(trades);
  const coordinatesRef = useRef<TradeCoordinates[]>([]);
  const markerCoordinatesRef = useRef<MarkerCoordinates[]>([]);
  const pointerRef = useRef<PointerPosition | null>(null);
  const refreshRef = useRef<(() => void) | null>(null);
  const presentationRef = useRef({ showTradeLines, showExecutionMarkers, executionMarkerSize });
  const [hovered, setHovered] = useState<{ id: string; x: number; y: number } | null>(null);
  const [hoveredMarker, setHoveredMarker] = useState<{ id: string; x: number; y: number } | null>(null);
  tradesRef.current = trades;
  presentationRef.current = { showTradeLines, showExecutionMarkers, executionMarkerSize };

  // Markery závisí jen na fillech, ne na rozsahu grafu. Dřív se přepočítávaly
  // uvnitř `update`, tedy při každé změně viditelného rozsahu — při scrollu
  // desetkrát za snímek.
  const executionMarkers = useMemo(() => backtestExecutionMarkers(fills), [fills]);
  const view = useMemo(() => ({
    lines: executionWindow(trades, timeframe, t => t.entryTime, t => t.exitTime),
    markers: executionWindow(executionMarkers, timeframe, m => m.time),
    tradesById: new Map(trades.map(trade => [trade.id, trade])),
    fillsById: new Map(fills.map(fill => [fill.id, fill])),
    fills,
  }), [trades, executionMarkers, fills, timeframe]);
  const viewRef = useRef(view);
  viewRef.current = view;
  const executionMarkersRef = useRef(executionMarkers);
  const onTradeSelectRef = useRef(onTradeSelect);
  executionMarkersRef.current = executionMarkers;
  onTradeSelectRef.current = onTradeSelect;

  useEffect(() => {
    let frame = 0;
    const chart = api.controller.getChart();
    const series = api.controller.getSeries();
    const scale = chart.timeScale();
    const paint = () => {
      const presentation = presentationRef.current;
      const projection = viewRef.current;
      // Include marker/hover padding and the endpoints of crossing lines.
      // An edge in whitespace has no timestamp. Fall back to an open bound.
      const left = scale.coordinateToTime(-12);
      const right = scale.coordinateToTime(scale.width() + 12);
      const start = typeof left === 'number' ? left : -Infinity;
      const end = typeof right === 'number' ? right : Infinity;
      const next: TradeCoordinates[] = [];
      const markerCoordinates: MarkerCoordinates[] = [];
      if (presentation.showTradeLines) projection.lines(start, end, (trade, entry, exit) => {
        const entryX = scale.timeToCoordinate(entry as UTCTimestamp);
        const exitX = scale.timeToCoordinate(exit as UTCTimestamp);
        if (entryX === null || exitX === null) return;
        const entryY = series.priceToCoordinate(trade.entryPrice);
        const exitY = series.priceToCoordinate(trade.exitPrice);
        if (entryY === null || exitY === null) return;
        next.push({ id: trade.id, entryX, entryY, exitX, exitY });
      });
      if (presentation.showExecutionMarkers) projection.markers(start, end, (marker, at) => {
        const x = scale.timeToCoordinate(at as UTCTimestamp);
        const y = series.priceToCoordinate(marker.price);
        if (x === null || y === null) return;
        markerCoordinates.push({ ...marker, x, y });
      });
      if (!next.length && !markerCoordinates.length && !coordinatesRef.current.length && !markerCoordinatesRef.current.length) return;
      coordinatesRef.current = next;
      markerCoordinatesRef.current = markerCoordinates;
      const rect = rootRef.current?.getBoundingClientRect();
      if (rect && canvasRef.current) {
        paintTradeExecutions(
          canvasRef.current,
          next,
          projection.tradesById,
          markerCoordinates,
          rect.width,
          rect.height,
          presentation.executionMarkerSize,
        );
        // Hover patří pointeru, ne rozsahu grafu — `update` ho proto řeší jen
        // tehdy, když kurzor nad grafem opravdu je (scroll pod nehybným
        // kurzorem mu podsune jiné svíčky). Přes `hoverUpdater` navíc projde
        // jen skutečná změna, takže překreslení už nespustí další `update`.
        if (pointerRef.current) {
          const nextMarker = hoveredMarkerAtPointer(markerCoordinates, pointerRef.current, rect);
          setHoveredMarker(hoverUpdater(nextMarker));
          setHovered(hoverUpdater(nextMarker ? null : hoveredTradeAtPointer(next, pointerRef.current, rect)));
        }
      }
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(() => { frame = 0; paint(); });
    };
    // Změna vzhledu z dialogu musí překreslit canvas hned. Kdyby ref ukazoval
    // na RAF scheduler, už naplánovaný frame z pointer eventu mohl změnu
    // spolknout a stará spojnice zůstala na canvasu až do dalšího pohybu grafu.
    refreshRef.current = paint;
    // One gesture can notify three intermediate logical ranges before the
    // price scale settles. Reproject at the end of this task, before paint.
    // Deferring to the next animation frame detaches the overlay for a frame.
    let pending = false;
    let disposed = false;
    const update = () => {
      if (pending) return;
      pending = true;
      queueMicrotask(() => {
        pending = false;
        if (!disposed) paint();
      });
    };
    scale.subscribeVisibleLogicalRangeChange(update);
    const observer = new ResizeObserver(paint);
    if (rootRef.current?.parentElement) observer.observe(rootRef.current.parentElement);
    const handleDrag = (event: PointerEvent) => { if (event.buttons) schedule(); };
    window.addEventListener('pointermove', handleDrag, true);
    series.subscribeDataChanged(schedule);
    const handleWheel = (event: WheelEvent) => {
      pointerRef.current = { clientX: event.clientX, clientY: event.clientY };
      // The line is about to move under a stationary cursor. Clear the stale
      // tooltip immediately; the scheduled coordinate pass restores it only
      // if the line still remains under the cursor after zoom/pan.
      setHovered(null);
      setHoveredMarker(null);
      schedule();
    };
    window.addEventListener('wheel', handleWheel, { capture: true, passive: true });
    paint();
    return () => {
      disposed = true;
      refreshRef.current = null;
      if (frame) window.cancelAnimationFrame(frame);
      observer.disconnect();
      scale.unsubscribeVisibleLogicalRangeChange(update);
      window.removeEventListener('pointermove', handleDrag, true);
      series.unsubscribeDataChanged(schedule);
      window.removeEventListener('wheel', handleWheel, true);
    };
  }, [api]);

  useEffect(() => { refreshRef.current?.(); }, [executionMarkerSize, view, showExecutionMarkers, showTradeLines]);

  useEffect(() => {
    const updatePassiveHover = (event: PointerEvent) => {
      const rect = rootRef.current?.getBoundingClientRect();
      if (!rect) return;
      pointerRef.current = { clientX: event.clientX, clientY: event.clientY };
      const nextMarker = hoveredMarkerAtPointer(markerCoordinatesRef.current, pointerRef.current, rect);
      setHoveredMarker(hoverUpdater(nextMarker));
      setHovered(hoverUpdater(nextMarker ? null : hoveredTradeAtPointer(coordinatesRef.current, pointerRef.current, rect)));
    };
    window.addEventListener('pointermove', updatePassiveHover, { capture: true, passive: true });
    return () => window.removeEventListener('pointermove', updatePassiveHover, true);
  }, []);

  useEffect(() => {
    if (!onTradeSelect) return;
    const chart = api.controller.getChart().chartElement();
    let down: (PointerPosition & { id: string }) | null = null;
    const hit = (event: MouseEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element) || !chart.contains(event.target)) return null;
      if (event.target.closest('button, a, input, select, textarea, [role="dialog"], [data-backtest-trade-review]')) return null;
      const rect = rootRef.current?.getBoundingClientRect();
      if (!rect) return null;
      return backtestTradeIdAtPointer({
        coordinates: coordinatesRef.current,
        markers: markerCoordinatesRef.current,
        executionMarkers: executionMarkersRef.current,
        trades: tradesRef.current,
        fills: viewRef.current.fills,
        pointer: event,
        rect,
      });
    };
    const trackStart = (event: PointerEvent) => {
      const id = hit(event);
      down = id ? { id, clientX: event.clientX, clientY: event.clientY } : null;
      if (id) registerTradeSelection(event);
    };
    const trackMovement = (event: PointerEvent) => {
      if (down && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > 5) down = null;
    };
    const openTradeReview = (event: MouseEvent) => {
      const start = down;
      down = null;
      if (!start || Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 5) return;
      if (hit(event) === start.id) onTradeSelectRef.current?.(start.id);
    };
    // The canvas remains pointer-events:none so chart drag/zoom stays native.
    // A capture listener only reacts when the pointer is actually close to a
    // connector or fill marker.
    window.addEventListener('pointerdown', trackStart, true);
    window.addEventListener('pointermove', trackMovement, true);
    window.addEventListener('click', openTradeReview, true);
    return () => {
      window.removeEventListener('pointerdown', trackStart, true);
      window.removeEventListener('pointermove', trackMovement, true);
      window.removeEventListener('click', openTradeReview, true);
    };
  }, [api, onTradeSelect]);

  const hoveredTrade = hovered ? view.tradesById.get(hovered.id) : undefined;
  const hoveredExecutionMarker = hoveredMarker
    ? executionMarkers.find(marker => marker.id === hoveredMarker.id)
    : undefined;

  return (
    <div ref={rootRef} className="pointer-events-none absolute inset-0 z-[114] overflow-hidden" style={{ containerType: 'inline-size' }} data-backtest-trade-executions>
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
      {hoveredMarker && hoveredExecutionMarker && (
        <div
          role="tooltip"
          data-backtest-execution-marker-tooltip
          className={`absolute z-10 rounded-[4px] border px-2 py-1 text-[10px] font-bold shadow-lg ${isDark ? 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-white' : 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-slate-800'}`}
          style={tooltipPosition(hoveredMarker)}
        >
          {hoveredExecutionMarker.side.toUpperCase()} {hoveredExecutionMarker.quantity} {hoveredExecutionMarker.instrument}
          <span className="mx-1.5 text-slate-400">·</span>
          {hoveredExecutionMarker.price.toFixed(2)}
          {onTradeSelect && closedTradeForExecution(hoveredExecutionMarker, trades, view.fillsById.get(hoveredExecutionMarker.id)) ? <span className="ml-1.5 text-blue-400">· klikni pro detail</span> : null}
        </div>
      )}
      {hovered && hoveredTrade && (
        <div
          role="tooltip"
          className={`absolute z-10 rounded-[4px] border px-2.5 py-1.5 text-[10px] font-bold shadow-lg ${isDark ? 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-white' : 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-slate-800'}`}
          style={tooltipPosition(hovered)}
        >
          <span>Entry {hoveredTrade.entryPrice.toFixed(2)}</span>
          <span className="mx-1.5 text-slate-400">→</span>
          <span>{exitLabel(hoveredTrade.reason)} {hoveredTrade.exitPrice.toFixed(2)}</span>
          <span className={`ml-2 ${hoveredTrade.pnl > 0 ? 'text-emerald-500' : hoveredTrade.pnl < 0 ? 'text-rose-500' : 'text-blue-500'}`}>
            P&amp;L {formatMoney(hoveredTrade.pnl)}
          </span>
          {onTradeSelect ? <span className="ml-1.5 text-blue-400">· klikni pro detail</span> : null}
        </div>
      )}
    </div>
  );
};

export default BacktestTradeExecutionsOverlay;
