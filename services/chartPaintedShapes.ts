import type { IndicatorPoint } from './marketDataCalculations';

/**
 * Co je v grafu právě nakreslené (indikátory a Filipovy vodorovné čáry). Mentor podle toho rozsvítí
 * existující čáru, místo aby přes ni kreslil druhou. Jen pro zobrazení, nic se z toho nepočítá.
 */
export type PaintedShape = { color: string; width: number } & (
  | { kind: 'level'; price: number; from: number | null; to: number | null; labelled: boolean }
  | { kind: 'curve'; name: string; points: readonly IndicatorPoint[]; labelled: boolean }
  | { kind: 'zone'; from: number; to: number | null; top: number; bottom: number }
  | { kind: 'break'; from: number; to: number; price: number; labelled: boolean }
);
interface Wanted { kind: string; from: number; to: number; top: number; bottom: number; label?: string }

const sources = new WeakMap<object, () => PaintedShape[]>();
/** Graf nabídne své čáry. Vrací odhlášení. */
export function sharePaintedShapes(chart: object, read: () => PaintedShape[]): () => void {
  sources.set(chart, read);
  return () => { if (sources.get(chart) === read) sources.delete(chart); };
}
export const paintedShapes = (chart: object): PaintedShape[] => sources.get(chart)?.() ?? [];

/** Hodnota křivky v daném čase: poslední známý bod, nic z budoucna. */
export function curveAt(points: readonly IndicatorPoint[], time: number): number | null {
  let low = 0, high = points.length;
  while (low < high) { const middle = (low + high) >>> 1; if (points[middle].time <= time) low = middle + 1; else high = middle; }
  return points[low - 1]?.value ?? null;
}

const TOLERANCE = 0.5;
const near = (a: number, b: number) => Math.abs(a - b) <= TOLERANCE;
/** „4 +1. deviace“, „VWAP +1σ“ i „+1 deviace“ je totéž pásmo. */
const bandName = (label: string): string | null => {
  const text = label.replace(/^\d+ (?=\D)/, '').replace(/[−–]/g, '-').toLowerCase();
  const band = /([+-])\s*([12])\s*(?:\.|σ|\s|$)/.exec(text);
  if (band && /deviac|σ|vwap/.test(text)) return `${band[1]}${band[2]}`;
  return /^vwap$/.test(text.trim()) ? 'vwap' : null;
};

/**
 * Čára v grafu, která je totéž co značka mentora. `step` je délka svíčky v sekundách.
 * Radši nic než cizí čára: pak mentor nakreslí vlastní.
 */
export function matchPainted(mark: Wanted, shapes: readonly PaintedShape[], step: number): PaintedShape | null {
  if (mark.kind === 'line') {
    const named = mark.label ? bandName(mark.label) : null;
    const curves = shapes.flatMap(s => {
      if (s.kind !== 'curve') return [];
      const off = Math.min(...[mark.from, mark.to].map(time => Math.abs((curveAt(s.points, time) ?? Infinity) - mark.top)));
      return [{ s, off }];
    });
    // Podle jména stačí přibližná cena, pásmo se mezitím mohlo pohnout.
    if (named) return curves.find(c => c.s.name === named && c.off <= mark.top * 0.002)?.s ?? null;
    const level = shapes.filter(s => s.kind === 'level' && near(s.price, mark.top) && (s.from ?? 0) <= mark.to && (s.to ?? Infinity) >= mark.from)
      .sort((a, b) => Math.abs((a as { price: number }).price - mark.top) - Math.abs((b as { price: number }).price - mark.top))[0];
    return level ?? curves.filter(c => c.off <= TOLERANCE).sort((a, b) => a.off - b.off)[0]?.s ?? null;
  }
  if (mark.kind === 'zone') return shapes.find(s => s.kind === 'zone' && near(s.top, mark.top) && near(s.bottom, mark.bottom) && Math.abs(s.from - mark.from) <= step) ?? null;
  if (mark.kind === 'break') return shapes.find(s => s.kind === 'break' && near(s.price, mark.top) && Math.abs(s.to - mark.to) <= step) ?? null;
  return null;
}
