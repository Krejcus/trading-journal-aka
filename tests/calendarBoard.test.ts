import { describe, expect, it } from 'vitest';
import { MAX_ZOOM, alongStops, boardCamera, insidePolygon, zoomAt } from '../lib/calendarBoard';

const view = { yaw: 0, pitch: 54, width: 690, height: 430, halfWidth: 3.4, halfDepth: 2.6, top: 0.35, bottom: -0.16 };

describe('3D deska kalendáře', () => {
  it('zepředu je souměrná a přední hrana je níž a širší', () => {
    const { project } = boardCamera(view), left = project(-3.4, 0, 2.6), right = project(3.4, 0, 2.6), back = project(3.4, 0, -2.6);
    expect(left[0] + right[0]).toBeCloseTo(690); expect(left[1]).toBeCloseTo(right[1]);
    expect(right[1]).toBeGreaterThan(back[1]); expect(right[0]).toBeGreaterThan(back[0]);
  });
  it('při každém natočení se vejde do plochy', () => {
    for (const yaw of [-42, 0, 42]) for (const pitch of [34, 54, 82]) {
      const { project } = boardCamera({ ...view, yaw, pitch });
      for (const x of [-3.4, 3.4]) for (const y of [-0.16, 0.35]) for (const z of [-2.6, 2.6]) {
        const [sx, sy] = project(x, y, z);
        expect(sx).toBeGreaterThan(0); expect(sx).toBeLessThan(690); expect(sy).toBeGreaterThan(0); expect(sy).toBeLessThan(430);
      }
    }
  });
  it('přibližuje k ukazateli a při oddálení se vrátí na střed', () => {
    const near = zoomAt({ zoom: 1, panX: 0, panY: 0 }, 2, 100, -50, 690, 430);
    expect(near).toEqual({ zoom: 2, panX: -100, panY: 50 });
    expect(zoomAt(near, 0.1, 100, -50, 690, 430)).toEqual({ zoom: 1, panX: 0, panY: 0 });
    expect(zoomAt(near, 10, 0, 0, 690, 430).zoom).toBe(MAX_ZOOM);
  });
  it('při přechodu leží dny přesně na plochém kalendáři', () => {
    const stops: [number, number][] = [[-2, 0], [-1, 16], [0, 116], [2, 300]];
    expect(alongStops(stops, -1)).toBe(16); expect(alongStops(stops, -0.5)).toBe(66); expect(alongStops(stops, 2)).toBe(300);
  });
  it('zásah ukazatele', () => {
    expect(insidePolygon(5, 5, [[0, 0], [10, 0], [10, 10], [0, 10]])).toBe(true);
    expect(insidePolygon(15, 5, [[0, 0], [10, 0], [10, 10], [0, 10]])).toBe(false);
  });
});
