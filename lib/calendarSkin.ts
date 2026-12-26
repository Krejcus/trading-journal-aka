export type Rgba = [number, number, number, number];
export interface SkinText { x: number; y: number; size: number; width: number; color: Rgba; font: string }
/** Jak den vypadá v plochém kalendáři: z toho 3D deska vychází, aby při přepnutí nic nepřeskočilo. */
export interface CellSkin {
  x: number; y: number; w: number; h: number; radius: number; opacity: number;
  fill: Rgba[]; border: Rgba; dashed: boolean; cast: { y: number; blur: number; color: Rgba } | null; sunk: boolean;
  texts: SkinText[]; dots: { x: number; y: number; r: number; color: Rgba }[];
}

const known = new Map<string, Rgba>();
let probe: CanvasRenderingContext2D | null = null;
/** Libovolná CSS barva (i oklab z Tailwindu) jako RGBA. */
export const toRgba = (color: string): Rgba => {
  const found = known.get(color); if (found) return found;
  probe ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  if (!probe) return [0, 0, 0, 0];
  probe.clearRect(0, 0, 1, 1); probe.fillStyle = '#000'; probe.fillStyle = color; probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data, value: Rgba = [r, g, b, a / 255];
  known.set(color, value); return value;
};
export const mixRgba = (from: Rgba, to: Rgba, amount: number): string => {
  const alpha = from[3] + (to[3] - from[3]) * amount;
  // Průhledná barva nemá vlastní odstín, jinak by přechod ztmavl do černa.
  const a = from[3] ? from : to, b = to[3] ? to : from;
  return `rgba(${[0, 1, 2].map(i => Math.round(a[i] + (b[i] - a[i]) * amount)).join(',')},${alpha.toFixed(3)})`;
};

/** Barvy v CSS zápisu, i s vnořenými závorkami `color-mix(...)`. */
const colorsIn = (css: string) => css.match(/(?:rgba?|oklab|oklch|color|hsla?)\([^()]*\)/g) ?? [];

const textOf = (el: Element, box: DOMRect, scale: number, fade = 1): SkinText => {
  const css = getComputedStyle(el), range = document.createRange(); range.selectNodeContents(el);
  const r = range.getBoundingClientRect(), ratio = (el as HTMLElement).offsetWidth ? el.getBoundingClientRect().width / (el as HTMLElement).offsetWidth / scale : 1;
  const color = [...toRgba(css.color)] as Rgba; color[3] *= Number(css.opacity) * fade;
  return { x: ((r.left + r.right) / 2 - box.left) / scale, y: ((r.top + r.bottom) / 2 - box.top) / scale, size: parseFloat(css.fontSize) * ratio, width: r.width / scale, color, font: `${css.fontWeight} 100px ${css.fontFamily}` };
};
const leaves = (el: Element) => Array.from(el.querySelectorAll('*')).filter(node => (node.hasAttribute('data-roll') || (!node.childElementCount && !node.closest('[data-roll]'))) && node.getClientRects().length);

export const readSheet = (sheet: HTMLElement | null, host: HTMLElement): { cells: CellSkin[][]; labels: SkinText[] } => {
  if (!sheet) return { cells: [], labels: [] };
  const box = host.getBoundingClientRect(), scale = box.width / (host.clientWidth || 1) || 1;
  const cells = Array.from(sheet.querySelectorAll('.cal-rows:not(.cal-leave) > div')).map(row => Array.from(row.children).map((cell): CellSkin => {
    const css = getComputedStyle(cell), r = cell.getBoundingClientRect(), opacity = Number(css.opacity), gradient = colorsIn(css.backgroundImage).map(toRgba);
    const cast = css.boxShadow.split(/,(?![^(]*\))/).find(part => !part.includes('inset') && /px/.test(part)), lengths = cast?.replace(/\([^)]*\)/g, '').match(/-?[\d.]+px/g)?.map(parseFloat) ?? [];
    const color = cast ? toRgba(colorsIn(cast)[0] ?? 'transparent') : null;
    return {
      x: (r.left - box.left) / scale + 0.5, y: (r.top - box.top) / scale + 0.5, w: r.width / scale - 1, h: r.height / scale - 1, radius: parseFloat(css.borderTopLeftRadius) || 0, opacity,
      fill: gradient.length > 1 && gradient.some(color => color[3]) ? gradient : [toRgba(css.backgroundColor)], border: toRgba(css.borderTopColor), dashed: css.borderTopStyle === 'dashed',
      cast: color?.[3] && lengths.length > 2 && lengths[2] > 0 ? { y: lengths[1], blur: lengths[2], color } : null, sunk: cell.classList.contains('cal-down'),
      texts: leaves(cell).filter(node => node.textContent?.trim()).map(node => textOf(node, box, scale, opacity)),
      dots: leaves(cell).filter(node => !node.textContent?.trim() && node.classList.contains('rounded-full')).map(node => { const d = node.getBoundingClientRect(); return { x: ((d.left + d.right) / 2 - box.left) / scale, y: ((d.top + d.bottom) / 2 - box.top) / scale, r: d.width / 2 / scale, color: toRgba(getComputedStyle(node).backgroundColor) }; }),
    };
  }));
  return { cells, labels: Array.from(sheet.firstElementChild?.children ?? []).map(label => textOf(label, box, scale)) };
};

/** Obrys se zaoblenými rohy; `radius` 0 = ostrý čtyřúhelník. */
export const roundedPath = (ctx: CanvasRenderingContext2D, points: [number, number][], radius: number): void => {
  ctx.beginPath();
  if (radius < 0.3) { points.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); return; }
  const last = points[points.length - 1]; ctx.moveTo((last[0] + points[0][0]) / 2, (last[1] + points[0][1]) / 2);
  points.forEach((p, i) => { const next = points[(i + 1) % points.length]; ctx.arcTo(p[0], p[1], next[0], next[1], radius); });
  ctx.closePath();
};
