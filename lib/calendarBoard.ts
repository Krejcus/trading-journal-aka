export type ScreenPoint = [number, number];

interface BoardView { yaw: number; pitch: number; width: number; height: number; halfWidth: number; halfDepth: number; top: number; bottom: number }

const RADIAN = Math.PI / 180, DISTANCE = 15;

/**
 * Kamera nad deskou kalendáře. Osy: x doprava, y nahoru, z k divákovi; `pitch` 90° = pohled shora.
 * Měřítko se počítá tak, aby se deska i s nejvyšším blokem vešla do plochy při každém natočení.
 */
export const boardCamera = ({ yaw, pitch, width, height, halfWidth, halfDepth, top, bottom }: BoardView) => {
  const cy = Math.cos(yaw * RADIAN), sy = Math.sin(yaw * RADIAN), cp = Math.cos(pitch * RADIAN), sp = Math.sin(pitch * RADIAN);
  const raw = (x: number, y: number, z: number): ScreenPoint => {
    const across = x * cy + z * sy, near = z * cy - x * sy, scale = DISTANCE / (DISTANCE - (y * sp + near * cp));
    return [across * scale, (near * sp - y * cp) * scale];
  };
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const x of [-halfWidth, halfWidth]) for (const z of [-halfDepth, halfDepth]) for (const y of [bottom, top]) {
    const p = raw(x, y, z); x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
  }
  const scale = Math.min((width - 28) / (x1 - x0), (height - 20) / (y1 - y0)), left = width / 2 - ((x0 + x1) / 2) * scale, up = height / 2 - ((y0 + y1) / 2) * scale;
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
