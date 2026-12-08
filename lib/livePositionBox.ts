import type { Drawing, DrawingPoint } from '@getcandlekit/charts';
import { DEFAULT_STYLE } from '@getcandlekit/charts';
import type { LiveChartPosition, LiveChartPositionSummary } from './liveChartPosition';
import { normalizePositionSettings } from '../services/chartPositionDrawing';

/**
 * Position box v LIVE grafu protažený s otevřenou pozicí (Filip 7. 11.): jen
 * zobrazení, kresba nic neodesílá a příkazy se z ní po ⚡ už neberou.
 * Box se vybere podle pozice, ne podle zařízení, ze kterého šel příkaz.
 */
export interface LivePositionBoxDrawing extends Pick<Drawing, 'id' | 'tool' | 'points'> {
  style: Drawing['style'] & { liveEndedAt?: number; liveAuto?: boolean };
}

/** Starší plán se pozice netýká, i kdyby v něm cena vstupu ležela. */
export const LIVE_BOX_MAX_AGE_SECONDS = 4 * 3600;

const boxSide = (drawing: LivePositionBoxDrawing) => (drawing.tool === 'LongPosition'
  ? 'long'
  : drawing.tool === 'ShortPosition' ? 'short' : null);

/**
 * Box k otevřené pozici: stejný směr, vstup pozice leží mezi SL a TP boxu, box
 * ještě neukončil jiný obchod. Vyhrává nejbližší vstup, pak novější box.
 */
export function pickLivePositionBox<T extends LivePositionBoxDrawing>(
  drawings: readonly T[],
  position: { side: 'long' | 'short'; entry: number },
  nowSeconds: number,
): T | null {
  let best: T | null = null;
  for (const drawing of drawings) {
    if (boxSide(drawing) !== position.side || drawing.style.liveEndedAt != null) continue;
    if (drawing.id.startsWith('auto-') || drawing.points.length < 3) continue;
    const [entry, target, stop] = drawing.points;
    if (nowSeconds - entry.time > LIVE_BOX_MAX_AGE_SECONDS) continue;
    const low = Math.min(target.price, stop.price);
    const high = Math.max(target.price, stop.price);
    if (position.entry < low || position.entry > high) continue;
    if (!best) { best = drawing; continue; }
    const gap = Math.abs(entry.price - position.entry);
    const bestGap = Math.abs(best.points[0].price - position.entry);
    if (gap < bestGap || (gap === bestGap && entry.time > best.points[0].time)) best = drawing;
  }
  return best;
}

const withEdge = (points: readonly DrawingPoint[], time: number): DrawingPoint[] => [
  points[0],
  { ...points[1], time },
  { ...points[2], time },
];

/** Pravý okraj boxu během pozice; plánovaná šířka se nezkracuje. null = beze změny. */
export function stretchedBoxPoints(points: readonly DrawingPoint[], time: number): DrawingPoint[] | null {
  if (points.length < 3 || time <= points[0].time) return null;
  if (points[1].time >= time && points[2].time >= time) return null;
  return withEdge(points, Math.max(time, points[1].time, points[2].time));
}

/** Pravý okraj boxu po zavření pozice. null = beze změny. */
export function endedBoxPoints(points: readonly DrawingPoint[], time: number): DrawingPoint[] | null {
  if (points.length < 3 || time <= points[0].time) return null;
  if (points[1].time === time && points[2].time === time) return null;
  return withEdge(points, time);
}

/** Ceny boxu na tick a aspoň tick od vstupu, stejně jako je CandleKit uloží (jinak by se box přepisoval dokola). */
export function snapLiveBoxPrices(side: 'long' | 'short', entry: number, prices: { target: number; stop: number }, tickSize: number) {
  const snap = (price: number) => Math.round(price / tickSize) * tickSize;
  const base = snap(entry);
  return side === 'long'
    ? { target: Math.max(base + tickSize, snap(prices.target)), stop: Math.min(base - tickSize, snap(prices.stop)) }
    : { target: Math.min(base - tickSize, snap(prices.target)), stop: Math.max(base + tickSize, snap(prices.stop)) };
}

/** Nejvyšší a nejnižší cena po vstupu: jen svíčky celé po vstupu a cena trhu (nic z doby před vstupem). */
export function liveBoxExtremes(bars: readonly LiveBoxBar[], entrySeconds: number, mark: number | null) {
  let high: number | null = mark != null && Number.isFinite(mark) ? mark : null;
  let low = high;
  for (const bar of bars) {
    if (bar.time <= entrySeconds || !Number.isFinite(bar.high) || !Number.isFinite(bar.low)) continue;
    high = high == null ? bar.high : Math.max(high, bar.high);
    low = low == null ? bar.low : Math.min(low, bar.low);
  }
  return { high, low };
}

const autoBoxRisk = (quantity: number, entry: number, stop: number, pointValue: number) => (
  Math.max(0, quantity) * Math.abs(entry - stop) * pointValue
);

/** Kresby se načítají až po připojení grafu; dřív chybějící box neznamená smazaný. */
const DRAWINGS_LOADED_AFTER_MS = 30_000;
const EXIT_EVENT_MAX_AGE_MS = 120_000;
const floorMinute = (ms: number) => Math.floor(ms / 60_000) * 60;

export interface LiveBoxLink {
  id: string;
  target: string;
  side: 'long' | 'short';
  /** Uživatel automatický box smazal: pro tuto pozici se znovu nezakládá. */
  dismissed?: boolean;
}

export interface LiveBoxEngine {
  getDrawings(): readonly unknown[];
  setPoints(id: string, points: DrawingPoint[]): void;
  setStyle(id: string, patch: never): void;
  /** Založení automatického boxu (CandleKit `DrawingEngine`); bez nich se box jen protahuje. */
  commit?(drawing: never): void;
  getDraft?(): unknown;
  getActiveTool?(): unknown;
  getSelectedId?(): string | null;
  select?(id: string | null): void;
  getDefaultStyle?(): unknown;
}

/** Svíčka grafu pro nejlepší / nejhorší cenu od vstupu (čas v sekundách). */
export interface LiveBoxBar { time: number; high: number; low: number }

export interface LiveBoxInstrument { tickSize: number; pointValue: number }

/**
 * Úroveň SL/TP pozice pro automatický box. `absent` jen tehdy, když jsou příkazy všech účtů ověřené
 * a žádný ji nemá; neověřené příkazy nebo víc cen = `unknown` (nikdy „bez SL“, INV-UI-01).
 */
export type LiveBoxLevel = { price: number } | 'absent' | 'unknown';

export function liveBoxLevel(summary: Pick<LiveChartPositionSummary, 'stop' | 'target' | 'rows' | 'unverified'>, kind: 'stop' | 'target'): LiveBoxLevel {
  const price = summary[kind];
  if (price != null && Number.isFinite(price)) return { price };
  if (summary.unverified || !summary.rows.length) return 'unknown';
  const coverage = kind === 'stop' ? 'stopCoverage' : 'targetCoverage';
  return summary.rows.every(row => row.ordersVerified && !row.unverified && row[coverage] === 0) ? 'absent' : 'unknown';
}

/**
 * Ceny TP a SL automatického boxu (Filip 8. 12.): skutečný TP / SL pozice. Bez TP zelená část
 * ukazuje nejlepší cenu, kam obchod od vstupu došel, bez SL červená nejhorší. SL posunutý do
 * zisku (BE+) box neumí: drží se dřívější SL. Neznámá úroveň drží dřívější cenu boxu.
 * null = box nezakládat / neměnit.
 */
export function liveAutoBoxPrices(input: {
  side: 'long' | 'short';
  entry: number;
  stop: LiveBoxLevel;
  target: LiveBoxLevel;
  /** Nejvyšší a nejnižší cena od vstupu; null = neznámo. */
  high: number | null;
  low: number | null;
  tickSize: number;
  previous: { target: number; stop: number } | null;
}): { target: number; stop: number } | null {
  const { side, entry, stop, target, high, low, tickSize, previous } = input;
  const dir = side === 'long' ? 1 : -1;
  const best = side === 'long' ? high : low;
  const worst = side === 'long' ? low : high;
  const level = (value: LiveBoxLevel, sign: 1 | -1, extreme: number | null, prior: number | undefined): number | null => {
    if (value === 'unknown') return prior ?? null;
    if (value === 'absent') {
      const price = extreme != null && (extreme - entry) * dir * sign > 0 ? extreme : entry + dir * sign * tickSize;
      return price;
    }
    return (value.price - entry) * dir * sign > 0 ? value.price : prior ?? null;
  };
  // Box se zakládá, až má pozice SL nebo TP (Filip: „když natáhnu SL nebo TP, ať se udělá“).
  if (!previous && typeof stop !== 'object' && typeof target !== 'object') return null;
  const nextTarget = level(target, 1, best, previous?.target);
  const nextStop = level(stop, -1, worst, previous?.stop);
  if (nextTarget == null || nextStop == null) return null;
  return { target: nextTarget, stop: nextStop };
}

/** Stejný obchod na PC i telefonu dostane stejné id, takže sdílená vrstva kreseb nevyrobí dvojici. */
export const LIVE_AUTO_BOX_PREFIX = 'livebox-';
export const liveAutoBoxId = (side: 'long' | 'short', entryTimeSeconds: number, entry: number, tickSize: number) => (
  `${LIVE_AUTO_BOX_PREFIX}${side}-${Math.floor(entryTimeSeconds / 60) * 60}-${Math.round(entry / tickSize)}`
);

export interface LiveBoxFollowDeps {
  readLink(): LiveBoxLink | null;
  writeLink(link: LiveBoxLink | null): void;
  /** Změna kresby mimo historii Zpět/Vpřed. */
  silently(change: () => void): void;
}

export interface LiveBoxFollowInput {
  now: number;
  position: Pick<LiveChartPosition, 'key' | 'summary'> | null | undefined;
  /** Skupina nebo účet v pohledu: přepnutí na jiný účet není zavření pozice. */
  target: string;
  events: readonly { kind: string; at: number }[] | null | undefined;
  panes: readonly { engine: LiveBoxEngine; since: number; bars?: () => readonly LiveBoxBar[] }[];
  /** Bez nástroje se automatický box nezakládá (jen protahování nakresleného). */
  instrument?: LiveBoxInstrument;
}

/**
 * Jeden krok protahování. Neověřený stav pozice box nikdy neukončí: čeká se na
 * ověřené „bez pozice“. Čekající příkaz bez pozice je pro box také konec.
 */
export function createLivePositionBoxFollower(deps: LiveBoxFollowDeps) {
  let sawOpen = false;
  return {
    step({ now, position, target, events, panes, instrument }: LiveBoxFollowInput): void {
      if (!panes.length || !position) return;
      const summary = position.summary;
      const open = summary?.kind === 'position';
      const flat = position.key === 'none' || summary?.kind === 'pending';
      if (!open && !flat) return;
      let link = deps.readLink();
      if (link && link.target !== target) return;
      const settled = panes.every(pane => now - pane.since >= DRAWINGS_LOADED_AFTER_MS);
      const drawingsOf = (engine: LiveBoxEngine) => engine.getDrawings() as readonly LivePositionBoxDrawing[];
      const owners = (id: string) => panes.filter(pane => drawingsOf(pane.engine).some(item => item.id === id));

      const finish = (current: LiveBoxLink) => {
        const holding = owners(current.id);
        if (!holding.length) {
          if (settled) deps.writeLink(null);
          return;
        }
        const exitAt = (events ?? []).reduce((newest, event) => (
          (event.kind === 'exit' || event.kind === 'flip') && event.at > newest ? event.at : newest
        ), 0);
        // Ve živém sledování platí čas události, jen když je z právě teď (jinak je z minulého obchodu).
        const edgeMs = sawOpen ? (now - exitAt <= EXIT_EVENT_MAX_AGE_MS ? exitAt : now) : exitAt;
        for (const { engine } of holding) {
          const drawing = drawingsOf(engine).find(item => item.id === current.id)!;
          deps.silently(() => {
            const points = edgeMs > 0 ? endedBoxPoints(drawing.points, floorMinute(edgeMs)) : null;
            if (points) engine.setPoints(drawing.id, points);
            engine.setStyle(drawing.id, { liveEndedAt: floorMinute(edgeMs || now) } as never);
          });
        }
        deps.writeLink(null);
        sawOpen = false;
      };

      if (flat) {
        if (link) finish(link);
        return;
      }
      const side = summary!.side;
      if (link && link.side !== side) {
        finish(link);
        link = deps.readLink();
        if (link) return;
      }
      if (link && !owners(link.id).length && settled) {
        if (link.id.startsWith(LIVE_AUTO_BOX_PREFIX)) {
          if (!link.dismissed) deps.writeLink({ ...link, dismissed: true });
          return;
        }
        deps.writeLink(null);
        link = null;
      }
      if (link?.dismissed) return;
      // Vstup pozice: poslední čerstvá událost vstupu / otočení, jinak teď (pozice otevřená před spuštěním appky).
      const entryEvent = (events ?? []).reduce((newest, event) => (
        (event.kind === 'entry' || event.kind === 'flip') && event.at <= now && event.at > newest ? event.at : newest
      ), 0);
      const entryAtMs = entryEvent > 0 && now - entryEvent <= LIVE_BOX_MAX_AGE_SECONDS * 1000 ? entryEvent : now;
      const extremesFrom = (entrySeconds: number) => {
        const bars = panes.map(pane => pane.bars?.() ?? []).find(list => list.length) ?? [];
        return liveBoxExtremes(bars, entrySeconds, summary!.mark);
      };

      if (!link) {
        if (summary!.entry == null) return;
        for (const { engine } of panes) {
          const picked = pickLivePositionBox(drawingsOf(engine), { side, entry: summary!.entry }, now / 1000);
          if (picked) { link = { id: picked.id, target, side }; break; }
        }
        if (!link) link = createAutoBox(summary!, side);
        if (!link) return;
        deps.writeLink(link);
      }
      sawOpen = true;
      const id = link.id;
      for (const { engine } of owners(id)) {
        const drawing = drawingsOf(engine).find(item => item.id === id)!;
        const edge = stretchedBoxPoints(drawing.points, floorMinute(now)) ?? drawing.points;
        const synced = drawing.style.liveAuto ? syncAutoBox(drawing, edge, summary!, side, engine) : null;
        const points = synced ?? (edge === drawing.points ? null : edge);
        if (points) deps.silently(() => engine.setPoints(id, points));
      }

      /**
       * Automatický box (Filip 8. 12.): pozice bez nakresleného boxu (Market, limit z boxu, který
       * appka po odeslání smazala) dostane box od skutečného vstupu, jakmile má SL nebo TP.
       * Jen kresba — nic neodesílá (INV-UI-01); z neověřeného stavu se nezakládá.
       */
      function createAutoBox(current: LiveChartPositionSummary, side: 'long' | 'short'): LiveBoxLink | null {
        const tick = instrument?.tickSize;
        if (!instrument || !tick || !settled || current.unverified || current.entry == null) return null;
        const baseId = liveAutoBoxId(side, entryAtMs / 1000, current.entry, tick);
        const all = panes.flatMap(pane => drawingsOf(pane.engine));
        // Box stejného obchodu už je (druhé zařízení přes sdílenou vrstvu kreseb): převezme se. Ukončený box
        // stejného id je z dřívějšího obchodu (zavřeno a znovu otevřeno ve stejné minutě za stejnou cenu):
        // nový dostane další pořadí, na PC i telefonu stejné.
        let id = baseId;
        for (let n = 2; all.some(item => item.id === id && item.style.liveEndedAt != null); n += 1) id = `${baseId}-${n}`;
        if (all.some(item => item.id === id)) return { id, target, side };
        const pane = panes.find(({ engine }) => engine.commit && !engine.getDraft?.() && !engine.getActiveTool?.());
        if (!pane) return null;
        const entryTime = floorMinute(entryAtMs);
        const { high, low } = extremesFrom(entryAtMs / 1000);
        const raw = liveAutoBoxPrices({
          side, entry: current.entry, stop: liveBoxLevel(current, 'stop'), target: liveBoxLevel(current, 'target'),
          high, low, tickSize: tick, previous: null,
        });
        if (!raw) return null;
        const prices = snapLiveBoxPrices(side, current.entry, raw, tick);
        const entryPrice = Math.round(current.entry / tick) * tick;
        const edge = Math.max(floorMinute(now), entryTime + 60);
        const base = (pane.engine.getDefaultStyle?.() ?? {}) as { position?: unknown };
        const settings = normalizePositionSettings(base.position);
        const drawing = {
          id,
          tool: side === 'long' ? 'LongPosition' : 'ShortPosition',
          points: [{ time: entryTime, price: entryPrice }, { time: edge, price: prices.target }, { time: edge, price: prices.stop }],
          style: {
            ...DEFAULT_STYLE,
            color: settings.lineColor,
            fill: null,
            liveAuto: true,
            position: {
              ...settings,
              tickSize: tick,
              pointValue: instrument.pointValue,
              lotSize: 1,
              riskMode: 'USD',
              risk: autoBoxRisk(current.quantity, entryPrice, prices.stop, instrument.pointValue),
              leverage: 1_000_000,
              qtyPrecision: 0,
            },
          },
        };
        deps.silently(() => {
          const selected = pane.engine.getSelectedId?.() ?? null;
          pane.engine.commit!(drawing as never);
          pane.engine.select?.(selected);
        });
        return { id, target, side };
      }

      /** SL/TP automatického boxu jdou za čarami pozice; počet kontraktů do štítku boxu. */
      function syncAutoBox(drawing: LivePositionBoxDrawing, points: readonly DrawingPoint[], current: LiveChartPositionSummary, side: 'long' | 'short', engine: LiveBoxEngine): DrawingPoint[] | null {
        const tick = instrument?.tickSize;
        if (!instrument || !tick || current.unverified || points.length < 3) return null;
        const entry = points[0].price;
        const { high, low } = extremesFrom(points[0].time);
        const raw = liveAutoBoxPrices({
          side, entry, stop: liveBoxLevel(current, 'stop'), target: liveBoxLevel(current, 'target'),
          high, low, tickSize: tick, previous: { target: points[1].price, stop: points[2].price },
        });
        if (!raw) return null;
        const prices = snapLiveBoxPrices(side, entry, raw, tick);
        const position = (drawing.style as { position?: { risk?: number } }).position;
        const risk = autoBoxRisk(current.quantity, entry, prices.stop, instrument.pointValue);
        if (position && Math.abs((position.risk ?? 0) - risk) > 1e-6) {
          deps.silently(() => engine.setStyle(drawing.id, { position: { ...position, risk } } as never));
        }
        if (prices.target === points[1].price && prices.stop === points[2].price) return points === drawing.points ? null : [...points];
        return [points[0], { ...points[1], price: prices.target }, { ...points[2], price: prices.stop }];
      }
    },
  };
}
