import { describe, expect, it } from 'vitest';
import { pointAt, splitAtBaseline } from '../lib/equityDepth';

describe('equity křivka s hloubkou', () => {
  it('bere nejbližší bod a mimo graf nic', () => {
    expect(pointAt(74, 50, 100, 5)).toBe(1);
    expect(pointAt(50, 50, 100, 5)).toBe(0);
    expect(pointAt(150, 50, 100, 5)).toBe(4);
    expect(pointAt(10, 50, 100, 5)).toBeNull();
    expect(pointAt(170, 50, 100, 5)).toBeNull();
    expect(pointAt(60, 50, 100, 1)).toBeNull();
  });
  it('stuhu dělí přesně na výchozí hodnotě', () => {
    expect(splitAtBaseline([0, 30], [49, 52], 50)).toEqual({ x: [0, 10, 30], y: [49, 50, 52] });
    expect(splitAtBaseline([0, 30], [52, 49], 50)).toEqual({ x: [0, 20, 30], y: [52, 50, 49] });
    expect(splitAtBaseline([0, 10, 20], [50, 52, 50], 50)).toEqual({ x: [0, 10, 20], y: [50, 52, 50] });
  });
});
