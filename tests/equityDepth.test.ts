import { describe, expect, it } from 'vitest';
import { pointAt, slopes, swings, valueAt } from '../lib/equityDepth';

describe('equity křivka s hloubkou', () => {
  it('bere nejbližší bod a mimo graf nic', () => {
    expect(pointAt(74, 50, 100, 5)).toBe(1);
    expect(pointAt(50, 50, 100, 5)).toBe(0);
    expect(pointAt(150, 50, 100, 5)).toBe(4);
    expect(pointAt(10, 50, 100, 5)).toBeNull();
    expect(pointAt(170, 50, 100, 5)).toBeNull();
    expect(pointAt(60, 50, 100, 1)).toBeNull();
  });
  it('předchozí tvar odečte v libovolném místě', () => {
    expect(valueAt([0, 10, 20], [5, 15, 5], 5)).toBe(10);
    expect(valueAt([0, 10, 20], [5, 15, 5], 15)).toBe(10);
    expect(valueAt([0, 10, 20], [5, 15, 5], -3)).toBe(5);
    expect(valueAt([0, 10, 20], [5, 15, 7], 99)).toBe(7);
  });
  it('hladká křivka nepřestřelí žádný obchod', () => {
    const xs = [0, 1, 2, 3, 4, 5], ys = [0, 9, 9.5, 2, 2, 8], m = slopes(xs, ys);
    for (let i = 1; i < xs.length; i++) for (let t = 0; t <= 1; t += 0.05) {
      const u = 1 - t, y = u * u * u * ys[i - 1] + 3 * u * u * t * (ys[i - 1] + m[i - 1] / 3) + 3 * u * t * t * (ys[i] - m[i] / 3) + t * t * t * ys[i];
      expect(y).toBeGreaterThanOrEqual(Math.min(ys[i - 1], ys[i]) - 1e-9);
      expect(y).toBeLessThanOrEqual(Math.max(ys[i - 1], ys[i]) + 1e-9);
    }
  });
  it('barvu mění jen větší obrat', () => {
    expect(swings([0, 5, 3, 8, 2, 6], 0)).toEqual([0, 0, 1, 0, 1, 0]);
    expect(swings([0, 5, 4, 8, 2, 2.5, 1, 6], 2)).toEqual([0, 0, 0, 0, 1, 1, 1, 0]);
    expect(swings([10, 8, 5, 9], 1)).toEqual([1, 1, 1, 0]);
    expect(swings([5, 5], 1)).toEqual([0, 0]);
  });
});
