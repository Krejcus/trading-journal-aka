import { describe, expect, it } from 'vitest';
import { HEAD_R, pulled, settle, sheetShape, staysOpen, type SheetFrame } from '../services/mentorSheet';

const frame: SheetFrame = { left: 0, top: 360, right: 390, bottom: 664, headX: 350, headY: 586 };

describe('rozhovor na telefonu', () => {
  it('otevřený sedí přesně na svém místě, sbalený je v hlavě mentora', () => {
    const full = sheetShape(1, frame);
    expect([full.x, full.y, full.w, full.h].map(Math.round)).toEqual([0, 360, 390, 304]);
    expect(full.r).toBeCloseTo(22, 5);
    const head = sheetShape(0, frame);
    expect(head).toMatchObject({ x: 350 - HEAD_R, y: 586 - HEAD_R, w: 2 * HEAD_R, h: 2 * HEAD_R });
  });
  it('cestou se horní hrana vrací plynule a tvar nikdy není menší než hlava', () => {
    let last = -Infinity;
    for (let q = 1; q >= 0; q -= 0.05) {
      const shape = sheetShape(q, frame);
      expect(shape.y).toBeGreaterThan(last); last = shape.y;
      expect(Math.min(shape.w, shape.h)).toBeGreaterThanOrEqual(2 * HEAD_R - 0.001);
    }
  });
  it('jde za prstem jedna ku jedné a za krajem klade odpor', () => {
    const path = frame.headY - HEAD_R - frame.top;
    const y = (open: number) => sheetShape(open, frame).y;
    expect(y(pulled(1, 80, path)) - y(1)).toBeCloseTo(80, 5);
    expect(pulled(1, -50, path)).toBeLessThan(1.1);
    expect(pulled(0, 50, path)).toBeGreaterThan(-0.1);
  });
  it('po puštění rozhodne poloha i rychlost a pružina dojede přesně', () => {
    expect(staysOpen(0.7, 0)).toBe(true);
    expect(staysOpen(0.7, -3)).toBe(false);
    const motion = { open: 0.4, push: -2 };
    let frames = 0;
    while (!settle(motion, 1, 1 / 60)) if (++frames > 200) break;
    expect(frames).toBeLessThan(90);
    expect(motion).toEqual({ open: 1, push: 0 });
  });
});
