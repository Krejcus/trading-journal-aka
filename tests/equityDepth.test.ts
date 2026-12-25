import { describe, expect, it } from 'vitest';
import { RELIEF_MAX_POINTS, equityDepthView, pointAt, splitAtBaseline, stepTone } from '../lib/equityDepth';

describe('equity křivka s hloubkou', () => {
  it('krátké období kreslí po dílcích, delší jako stuhu', () => {
    expect(equityDepthView(2)).toBe('relief');
    expect(equityDepthView(RELIEF_MAX_POINTS + 1)).toBe('relief');
    expect(equityDepthView(RELIEF_MAX_POINTS + 2)).toBe('ribbon');
  });
  it('výplata není ztráta', () => {
    expect(stepTone(100, 60, 'payout')).toBe('flat');
    expect(stepTone(100, 60, 'incident')).toBe('down');
    expect(stepTone(100, 160)).toBe('up');
    expect(stepTone(100, 100)).toBe('flat');
  });
  it('v reliéfu patří každému obchodu celý sloupec', () => {
    expect(pointAt(50, 50, 100, 5, 'relief')).toBe(1);
    expect(pointAt(74, 50, 100, 5, 'relief')).toBe(1);
    expect(pointAt(76, 50, 100, 5, 'relief')).toBe(2);
    expect(pointAt(150, 50, 100, 5, 'relief')).toBe(4);
  });
  it('ve stuze bere nejbližší bod a mimo graf nic', () => {
    expect(pointAt(74, 50, 100, 5, 'ribbon')).toBe(1);
    expect(pointAt(50, 50, 100, 5, 'ribbon')).toBe(0);
    expect(pointAt(10, 50, 100, 5, 'ribbon')).toBeNull();
    expect(pointAt(170, 50, 100, 5, 'ribbon')).toBeNull();
    expect(pointAt(60, 50, 100, 1, 'relief')).toBeNull();
  });
  it('stuhu dělí přesně na výchozí hodnotě', () => {
    expect(splitAtBaseline([0, 30], [49, 52], 50)).toEqual({ x: [0, 10, 30], y: [49, 50, 52] });
    expect(splitAtBaseline([0, 30], [52, 49], 50)).toEqual({ x: [0, 20, 30], y: [52, 50, 49] });
    expect(splitAtBaseline([0, 10, 20], [50, 52, 50], 50)).toEqual({ x: [0, 10, 20], y: [50, 52, 50] });
  });
});
