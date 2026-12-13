import { describe, expect, it } from 'vitest';
import { downsampleEquityPoints } from '../lib/equityDownsample';

const curve = (n: number) => {
  let eq = 50_000, seed = 7;
  return Array.from({ length: n }, (_, i) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    eq += (seed / 2147483648 - 0.48) * 400;
    return { name: i, equity: eq } as { name: number; equity: number; event?: { kind: string } };
  });
};

describe('downsampleEquityPoints', () => {
  it('returns the same array when it already fits', () => {
    const points = curve(600);
    expect(downsampleEquityPoints(points, 600)).toBe(points);
  });
  it('keeps first, last, global extremes, order and the point limit', () => {
    const points = curve(10_000);
    const out = downsampleEquityPoints(points, 600);
    expect(out.length).toBeLessThanOrEqual(600);
    expect(out[0]).toBe(points[0]);
    expect(out[out.length - 1]).toBe(points[points.length - 1]);
    const eq = (list: typeof points) => list.map(p => p.equity);
    expect(Math.max(...eq(out))).toBe(Math.max(...eq(points)));
    expect(Math.min(...eq(out))).toBe(Math.min(...eq(points)));
    expect(out.every((p, i) => i === 0 || p.name > out[i - 1].name)).toBe(true);
  });
  it('never drops payout or incident points', () => {
    const points = curve(5_000);
    [137, 2_500, 4_998].forEach(i => { points[i].event = { kind: 'payout' }; });
    const out = downsampleEquityPoints(points, 600);
    expect(out.filter(p => p.event).map(p => p.name)).toEqual([137, 2_500, 4_998]);
  });
});
