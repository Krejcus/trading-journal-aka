import type { Drawing, DrawingPoint } from '@getcandlekit/charts';
import type { IndicatorPoint, MarketCandle } from './marketData';

export type DrawingMagnetMode = 'off' | 'weak' | 'strong';

export interface DrawingMagnetSettings {
  mode: DrawingMagnetMode;
  lastEnabledMode: Exclude<DrawingMagnetMode, 'off'>;
  snapToIndicators: boolean;
}

export interface DrawingMagnetSegment {
  startTime: number;
  endTime: number;
  price: number;
}

export interface DrawingMagnetSources {
  candles: MarketCandle[];
  indicatorSeries?: IndicatorPoint[][];
  indicatorSegments?: DrawingMagnetSegment[];
}

interface DrawingMagnetProjector {
  timeToX: (time: number) => number | null;
  priceToY: (price: number) => number | null;
  onSnap?: (point: DrawingPoint) => void;
}

/** Přichytí cenu k úrovni svíčky; `null` = tenhle způsob teď neplatí (použije se běžný magnet). */
export type PriceLevelMagnet = (price: number) => number | null;

/** Přesun celé kresby za tělo (ne za úchyt). */
export interface DrawingBodyMagnet {
  /** Kresba, kterou řadič právě táhne; `null` = žádný tah. */
  drag: () => { id: string; kind: string } | null | undefined;
  /** Cena přichycená na úroveň svíček ve viditelném grafu (bez přichycení vrací stejnou cenu). */
  level: (price: number) => number;
}

interface PriceLevelProjector {
  priceToY: (price: number) => number | null;
  /** Časový rozsah, který je v grafu právě vidět. */
  visibleTimeRange: () => { from: number; to: number } | null;
}

const WEAK_MAGNET_RADIUS_PX = 14;

/**
 * Magnet „na úroveň“: cena se chytá k nejbližšímu open/high/low/close ze VŠECH
 * viditelných svíček, jen podle výšky. Běžný magnet hledá jen u svíčky pod
 * ukazatelem — při tahu úchytu SL/TP position boxu prstem je ale ukazatel
 * u levého okraje boxu, takže by šlo chytit jen tři svíčky u vstupu. Slabý
 * magnet chytá do 14 px, silný vždy.
 */
export const createPriceLevelMagnet = (
  sources: DrawingMagnetSources | (() => DrawingMagnetSources),
  projector: PriceLevelProjector,
) => (price: number): number => {
  const currentSources = typeof sources === 'function' ? sources() : sources;
  const settings = getDrawingMagnetSettings();
  const { candles } = currentSources;
  if (settings.mode === 'off' || candles.length === 0) return price;
  const range = projector.visibleTimeRange();
  if (!range) return price;
  let best: number | null = null;
  let bestGap = Number.POSITIVE_INFINITY;
  for (let index = nearestIndex(candles, range.from); index < candles.length; index += 1) {
    const candle = candles[index];
    if (candle.time > range.to) break;
    if (candle.time < range.from) continue;
    for (const level of [candle.open, candle.high, candle.low, candle.close]) {
      const gap = Math.abs(level - price);
      if (gap < bestGap) { best = level; bestGap = gap; }
    }
  }
  if (best === null) return price;
  if (settings.mode === 'weak') {
    const from = projector.priceToY(price);
    const to = projector.priceToY(best);
    if (from === null || to === null || Math.abs(to - from) > WEAK_MAGNET_RADIUS_PX) return price;
  }
  return best;
};

interface DrawingEngineLike {
  beginDraft: (tool: string, point: DrawingPoint) => void;
  updateDraftEnd: (point: DrawingPoint) => void;
  appendDraftPoint: (point: DrawingPoint) => void;
  commit: (drawing: Drawing) => void;
  getDraft: () => Pick<Drawing, 'points'> | null;
  getById: (id: string) => { points: DrawingPoint[]; tool?: string } | undefined;
  setPoints: (id: string, points: DrawingPoint[], pointerPoint?: DrawingPoint) => void;
}

const STORAGE_KEY = 'alphatrade:chart-magnet';
const EVENT = 'alphatrade:chart-magnet-change';
const DEFAULT_SETTINGS: DrawingMagnetSettings = {
  mode: 'off',
  lastEnabledMode: 'weak',
  snapToIndicators: false,
};

let cachedSettings: DrawingMagnetSettings | null = null;

export const getDrawingMagnetSettings = (): DrawingMagnetSettings => {
  if (cachedSettings) return cachedSettings;
  if (typeof window === 'undefined') return DEFAULT_SETTINGS;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '{}') as Partial<DrawingMagnetSettings>;
    const mode = parsed.mode === 'weak' || parsed.mode === 'strong' ? parsed.mode : 'off';
    cachedSettings = {
      mode,
      lastEnabledMode: parsed.lastEnabledMode === 'strong' ? 'strong' : mode === 'strong' ? 'strong' : 'weak',
      snapToIndicators: parsed.snapToIndicators === true,
    };
  } catch {
    cachedSettings = DEFAULT_SETTINGS;
  }
  return cachedSettings;
};

export const setDrawingMagnetSettings = (patch: Partial<DrawingMagnetSettings>): DrawingMagnetSettings => {
  const previous = getDrawingMagnetSettings();
  const mode = patch.mode ?? previous.mode;
  const next: DrawingMagnetSettings = {
    ...previous,
    ...patch,
    mode,
    lastEnabledMode: mode === 'off' ? (patch.lastEnabledMode ?? previous.lastEnabledMode) : mode,
  };
  cachedSettings = next;
  if (typeof window !== 'undefined') {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* private storage */ }
    window.dispatchEvent(new CustomEvent(EVENT, { detail: next }));
  }
  return next;
};

export const subscribeDrawingMagnetSettings = (listener: (settings: DrawingMagnetSettings) => void) => {
  if (typeof window === 'undefined') return () => undefined;
  const handler = (event: Event) => listener((event as CustomEvent<DrawingMagnetSettings>).detail);
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
};

const nearestIndex = <T extends { time: number }>(values: T[], time: number) => {
  let low = 0;
  let high = values.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (values[middle].time < time) low = middle + 1;
    else high = middle - 1;
  }
  if (low <= 0) return 0;
  if (low >= values.length) return values.length - 1;
  return Math.abs(values[low].time - time) < Math.abs(values[low - 1].time - time) ? low : low - 1;
};

const samePoint = (left: DrawingPoint, right: DrawingPoint) => left.time === right.time && left.price === right.price;

export const createDrawingMagnetResolver = (
  sources: DrawingMagnetSources | (() => DrawingMagnetSources),
  projector: DrawingMagnetProjector,
) => (point: DrawingPoint): DrawingPoint => {
  // Replay appends candles without remounting the chart. Resolve the source at
  // pointer time so the magnet never remains capped at an older replay cursor.
  const currentSources = typeof sources === 'function' ? sources() : sources;
  const settings = getDrawingMagnetSettings();
  if (settings.mode === 'off' || currentSources.candles.length === 0) return point;
  const pointX = projector.timeToX(point.time);
  const pointY = projector.priceToY(point.price);
  if (pointX === null || pointY === null) return point;

  const candleIndex = nearestIndex(currentSources.candles, point.time);
  const nearestCandle = currentSources.candles[candleIndex];
  const candidates: DrawingPoint[] = [];
  for (let index = Math.max(0, candleIndex - 1); index <= Math.min(currentSources.candles.length - 1, candleIndex + 1); index += 1) {
    const candle = currentSources.candles[index];
    [...new Set([candle.open, candle.high, candle.low, candle.close])]
      .forEach(price => candidates.push({ time: candle.time, price }));
  }

  if (settings.snapToIndicators) {
    currentSources.indicatorSeries?.forEach(series => {
      if (!series.length) return;
      const item = series[nearestIndex(series, point.time)];
      if (item && item.value != null && Number.isFinite(item.value)) candidates.push({ time: item.time, price: item.value });
    });
    currentSources.indicatorSegments?.forEach(segment => {
      if (point.time < segment.startTime || point.time > segment.endTime) return;
      candidates.push({ time: nearestCandle.time, price: segment.price });
    });
  }

  let best: DrawingPoint | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  candidates.forEach(candidate => {
    const x = projector.timeToX(candidate.time);
    const y = projector.priceToY(candidate.price);
    if (x === null || y === null) return;
    const distance = Math.hypot(x - pointX, y - pointY);
    if (distance < bestDistance) { best = candidate; bestDistance = distance; }
  });
  if (!best || (settings.mode === 'weak' && bestDistance > 14)) return point;
  projector.onSnap?.(best);
  return best;
};

export const installDrawingMagnet = (
  engine: DrawingEngineLike,
  resolver: (point: DrawingPoint) => DrawingPoint,
  /** Telefon: ceny úchytů position boxu se chytají na úroveň přes celý viditelný graf. */
  priceLevel?: PriceLevelMagnet,
  /** Přesun celé kresby: řadič řekne, kterou kresbu uživatel právě táhne za tělo. */
  body?: DrawingBodyMagnet,
) => {
  /**
   * Řadič posouvá kresbu po krocích (aktuální body + posun od minulého pohybu).
   * Kdyby se přichycené body vracely do dalšího kroku, kresba by na úrovni
   * uvízla. Proto si pamatujeme nepřichycenou polohu (`raw`) a přichycení se
   * počítá vždy z ní.
   */
  let bodyDrag: { id: string; raw: DrawingPoint[]; shown: DrawingPoint[] } | null = null;
  const moveBody = (id: string, tool: string | undefined, previous: DrawingPoint[], points: DrawingPoint[]) => {
    const dt = points[0].time - previous[0].time;
    const dp = points[0].price - previous[0].price;
    const continues = bodyDrag?.id === id && bodyDrag.shown.length === previous.length
      && bodyDrag.shown.every((point, index) => samePoint(point, previous[index]));
    const raw = continues && bodyDrag
      ? bodyDrag.raw.map(point => ({ time: point.time + dt, price: point.price + dp }))
      : points.map(point => ({ ...point }));
    let shiftTime = 0;
    let shiftPrice = 0;
    const isPosition = tool === 'LongPosition' || tool === 'ShortPosition';
    if (isPosition || raw.length === 1 || tool === 'HorizontalLine' || tool === 'HorizontalRay') {
      // Jedna cena určuje kresbu (vstup boxu, vodorovná čára): chytá se na úroveň přes viditelný graf.
      shiftPrice = body!.level(raw[0].price) - raw[0].price;
    } else {
      // Víc bodů: přichytí se ten, který má ke svíčce nejblíž; ostatní se posunou stejně (tvar zůstane).
      let best: { time: number; price: number } | null = null;
      let bestIndex = -1;
      raw.forEach((point, index) => {
        const snapped = resolver(point);
        if (samePoint(snapped, point)) return;
        const shift = { time: snapped.time - point.time, price: snapped.price - point.price };
        if (!best || Math.abs(shift.price) < Math.abs(best.price)) { best = shift; bestIndex = index; }
      });
      if (best) {
        // Kříž magnetu ukazuje poslední volaný bod — ať je to ten, který se opravdu chytil.
        resolver(raw[bestIndex]);
        shiftTime = (best as { time: number }).time;
        shiftPrice = (best as { price: number }).price;
      }
    }
    original.setPoints.call(engine, id, raw.map(point => ({ time: point.time + shiftTime, price: point.price + shiftPrice })));
    const shown = engine.getById(id)?.points ?? [];
    bodyDrag = { id, raw, shown: shown.map(point => ({ ...point })) };
  };

  const original = {
    beginDraft: engine.beginDraft,
    updateDraftEnd: engine.updateDraftEnd,
    appendDraftPoint: engine.appendDraftPoint,
    commit: engine.commit,
    setPoints: engine.setPoints,
  };
  const beginDraft = (tool: string, point: DrawingPoint) => original.beginDraft.call(engine, tool, resolver(point));
  const updateDraftEnd = (point: DrawingPoint) => original.updateDraftEnd.call(engine, resolver(point));
  const appendDraftPoint = (point: DrawingPoint) => original.appendDraftPoint.call(engine, resolver(point));
  const commit = (drawing: Drawing) => {
    if (drawing.id.startsWith('auto-')) {
      original.commit.call(engine, drawing);
      return;
    }

    const draft = engine.getDraft();
    if ((draft || drawing.points.length === 1) && drawing.points.length > 0) {
      const lastIndex = drawing.points.length - 1;
      const points = drawing.points.map((point, index) => index === lastIndex ? resolver(point) : point);
      original.commit.call(engine, { ...drawing, points });
      return;
    }

    original.commit.call(engine, drawing);
  };
  const setPoints = (id: string, points: DrawingPoint[], pointerPoint?: DrawingPoint) => {
    if (id.startsWith('auto-')) {
      original.setPoints.call(engine, id, points);
      return;
    }
    const drawing = engine.getById(id);
    const previous = drawing?.points ?? [];
    const dragged = body?.drag();
    if (dragged && dragged.id === id && dragged.kind !== 'anchor' && !pointerPoint && previous.length > 0 && previous.length === points.length) {
      moveBody(id, drawing?.tool, previous, points);
      return;
    }
    bodyDrag = null;
    const changed = points.map((point, index) => !previous[index] || !samePoint(point, previous[index]));
    const changedCount = changed.filter(Boolean).length;
    // A body drag moves every anchor together. Snapping each anchor separately
    // would deform the drawing, so only reshaped handles are magnetized.
    const isPosition = drawing?.tool === 'LongPosition' || drawing?.tool === 'ShortPosition';
    const changedPositionPriceIndices = isPosition
      ? points.flatMap((point, index) => previous[index]?.price !== point.price ? [index] : [])
      : [];
    const reshapedPositionIndex = pointerPoint && changedPositionPriceIndices.length === 1
      ? changedPositionPriceIndices[0]
      : null;
    const shouldSnap = changedCount === 1 || reshapedPositionIndex !== null;
    const resolved = shouldSnap ? points.map((point, index) => {
      if (reshapedPositionIndex !== null && index !== reshapedPositionIndex) return point;
      if (!changed[index]) return point;
      // Position target/stop anchors store the right edge time even though their
      // visible handle is on the left. Snap against the candle under the pointer,
      // then keep the stored time so TP/SL adjustment never changes box width.
      const level = isPosition && index <= 2 ? priceLevel?.(point.price) ?? null : null;
      if (level !== null) return { ...point, price: level };
      if (isPosition && (index === 1 || index === 2) && points[0]) {
        const snapped = resolver({ time: pointerPoint?.time ?? points[0].time, price: point.price });
        return { ...point, price: snapped.price };
      }
      return resolver(point);
    }) : points;
    original.setPoints.call(engine, id, resolved);
  };
  engine.beginDraft = beginDraft;
  engine.updateDraftEnd = updateDraftEnd;
  engine.appendDraftPoint = appendDraftPoint;
  engine.commit = commit;
  engine.setPoints = setPoints;
  return () => {
    if (engine.beginDraft === beginDraft) engine.beginDraft = original.beginDraft;
    if (engine.updateDraftEnd === updateDraftEnd) engine.updateDraftEnd = original.updateDraftEnd;
    if (engine.appendDraftPoint === appendDraftPoint) engine.appendDraftPoint = original.appendDraftPoint;
    if (engine.commit === commit) engine.commit = original.commit;
    if (engine.setPoints === setPoints) engine.setPoints = original.setPoints;
  };
};
