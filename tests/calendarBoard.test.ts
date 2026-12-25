import { describe, expect, it } from 'vitest';
import { boardCamera, insidePolygon } from '../lib/calendarBoard';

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
  it('zásah ukazatele', () => {
    expect(insidePolygon(5, 5, [[0, 0], [10, 0], [10, 10], [0, 10]])).toBe(true);
    expect(insidePolygon(15, 5, [[0, 0], [10, 0], [10, 10], [0, 10]])).toBe(false);
  });
});
