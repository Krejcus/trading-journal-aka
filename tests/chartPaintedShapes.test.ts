import { describe, expect, it } from 'vitest';
import { curveAt, matchPainted, paintedShapes, sharePaintedShapes, type PaintedShape } from '../services/chartPaintedShapes';

const look = { color: '#888', width: 1 };
const curve = (name: string, base: number): PaintedShape => ({ ...look, kind: 'curve', name, labelled: true, points: [0, 60, 120, 180].map((time, i) => ({ time, value: base + i })) });
const shapes: PaintedShape[] = [
  curve('vwap', 100), curve('+1', 110), curve('-1', 90),
  { ...look, kind: 'level', price: 120, from: 60, to: null, labelled: true },
  { ...look, kind: 'zone', from: 60, to: null, top: 108, bottom: 105 },
  { ...look, kind: 'break', from: 0, to: 120, price: 104, labelled: true },
];
const line = (top: number, label?: string) => ({ kind: 'line', from: 60, to: 180, top, bottom: top, label });

describe('mentor rozsvítí čáru, která v grafu už je', () => {
  it('pásmo pozná podle jména ve všech zápisech', () => {
    for (const label of ['+1. deviace', '4 +1. deviace', 'VWAP +1σ']) expect(matchPainted(line(113, label), shapes, 60)).toBe(shapes[1]);
    expect(matchPainted(line(93, '−1. deviace'), shapes, 60)).toBe(shapes[2]);
    expect(matchPainted(line(103, '3 VWAP'), shapes, 60)).toBe(shapes[0]);
  });
  it('level, FVG a zlom pozná podle ceny a času', () => {
    expect(matchPainted(line(120, 'Asie high'), shapes, 60)).toBe(shapes[3]);
    expect(matchPainted({ kind: 'zone', from: 60, to: 180, top: 108, bottom: 105 }, shapes, 60)).toBe(shapes[4]);
    expect(matchPainted({ kind: 'break', from: 0, to: 120, top: 104, bottom: 104 }, shapes, 60)).toBe(shapes[5]);
  });
  it('cizí čáru nikdy nevydá za tu svou', () => {
    expect(matchPainted(line(115, 'SL patří sem'), shapes, 60)).toBeNull();
    expect(matchPainted(line(133, '+2. deviace'), shapes, 60)).toBeNull();
    expect(matchPainted({ kind: 'zone', from: 600, to: 700, top: 108, bottom: 105 }, shapes, 60)).toBeNull();
    expect(matchPainted({ kind: 'candle', from: 60, to: 60, top: 120, bottom: 120 }, shapes, 60)).toBeNull();
  });
  it('křivka se nečte z budoucna a odhlášený graf nic nenabízí', () => {
    expect(curveAt([{ time: 60, value: 5 }], 0)).toBeNull();
    expect(curveAt([{ time: 60, value: 5 }, { time: 120, value: 7 }], 119)).toBe(5);
    const chart = {}, off = sharePaintedShapes(chart, () => shapes);
    expect(paintedShapes(chart)).toHaveLength(shapes.length);
    off();
    expect(paintedShapes(chart)).toEqual([]);
  });
});
