export type ScreenPoint = [number, number];

interface BoardView { yaw: number; pitch: number; width: number; height: number; halfWidth: number; halfDepth: number; top: number; bottom: number; zoom?: number; panX?: number; panY?: number }

const RADIAN = Math.PI / 180, DISTANCE = 15;

/**
 * Kamera nad deskou kalendáře. Osy: x doprava, y nahoru, z k divákovi; `pitch` 90° = pohled shora.
 * Měřítko se počítá tak, aby se deska i s nejvyšším blokem vešla do plochy při každém natočení; `zoom` a `pan` ji pak přiblíží.
 */
export const boardCamera = ({ yaw, pitch, width, height, halfWidth, halfDepth, top, bottom, zoom = 1, panX = 0, panY = 0 }: BoardView) => {
  const cy = Math.cos(yaw * RADIAN), sy = Math.sin(yaw * RADIAN), cp = Math.cos(pitch * RADIAN), sp = Math.sin(pitch * RADIAN);
  const raw = (x: number, y: number, z: number): ScreenPoint => {
    const across = x * cy + z * sy, near = z * cy - x * sy, scale = DISTANCE / (DISTANCE - (y * sp + near * cp));
    return [across * scale, (near * sp - y * cp) * scale];
  };
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const x of [-halfWidth, halfWidth]) for (const z of [-halfDepth, halfDepth]) for (const y of [bottom, top]) {
    const p = raw(x, y, z); x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
  }
  const scale = Math.min((width - 28) / (x1 - x0), (height - 20) / (y1 - y0)) * zoom, left = width / 2 + panX - ((x0 + x1) / 2) * scale, up = height / 2 + panY - ((y0 + y1) / 2) * scale;
  return {
    project: (x: number, y: number, z: number): ScreenPoint => { const p = raw(x, y, z); return [left + p[0] * scale, up + p[1] * scale]; },
    /** Místo oka v souřadnicích desky, podle něj se bloky řadí odzadu dopředu. */
    eye: [-sy * cp * DISTANCE, sp * DISTANCE, cy * cp * DISTANCE] as const,
  };
};

export const insidePolygon = (x: number, y: number, points: ScreenPoint[]): boolean => {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i], [bx, by] = points[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
};

export interface BoardZoom { zoom: number; panX: number; panY: number }
export const MAX_ZOOM = 3;

/** Přiblíží k bodu (`x`, `y` od středu plochy), který při tom zůstane na místě. Při zoomu 1 je deska vždy vystředěná. */
export const zoomAt = (view: BoardZoom, factor: number, x: number, y: number, width: number, height: number): BoardZoom => {
  const zoom = Math.max(1, Math.min(MAX_ZOOM, view.zoom * factor)), k = zoom / view.zoom;
  const limit = (value: number, size: number) => { const most = ((zoom - 1) * size) / 2; return Math.max(-most, Math.min(most, value)) || 0; };
  return { zoom, panX: limit(x - (x - view.panX) * k, width), panY: limit(y - (y - view.panY) * k, height) };
};

/** Lineární převod přes zlomové body `[svět, obrazovka]`; mimo ně pokračuje krajním úsekem. */
export const alongStops = (stops: ScreenPoint[], value: number): number => {
  let i = 1; while (i < stops.length - 1 && value > stops[i][0]) i++;
  const [a0, b0] = stops[i - 1], [a1, b1] = stops[i];
  return b0 + ((value - a0) / (a1 - a0 || 1)) * (b1 - b0);
};
export const smooth = (value: number, from = 0, to = 1): number => { const t = Math.max(0, Math.min(1, (value - from) / (to - from))); return t * t * (3 - 2 * t); };
