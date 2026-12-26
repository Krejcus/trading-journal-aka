import { describe, expect, it } from 'vitest';
import { CLIPS, gazeTo, mentorPlayer } from '../services/mentorPlayer';
import type { MentorPose } from '../services/mentorPose';

const POSES = (Object.keys(CLIPS) as (MentorPose | 'look' | 'blink')[]).filter(name => name !== 'look' && name !== 'blink');
const run = (player: ReturnType<typeof mentorPlayer>, seconds: number) => Array.from({ length: Math.round(seconds * 60) }, () => player.step(1 / 60));

describe('pohyb postavičky mentora', () => {
  it('každá situace má polohu obličeje ke každému snímku a smyčku uvnitř listu', () => {
    expect(POSES).toHaveLength(10);
    for (const pose of POSES) {
      const { n, at, lead, loop, still } = CLIPS[pose];
      expect(at).toHaveLength(n);
      expect(loop).toBeGreaterThanOrEqual(lead); expect(loop).toBeLessThan(n - 1); expect(still).toBeLessThan(n);
    }
  });
  it('ruka přijede jednou a pak zůstane', () => {
    const player = mentorPlayer(); player.go('warn');
    const seen = run(player, 12).map(p => p.index);
    expect(seen[0]).toBeLessThan(3);
    const up = seen.findIndex(i => i >= CLIPS.warn.loop);
    expect(Math.min(...seen.slice(up))).toBeGreaterThanOrEqual(CLIPS.warn.loop);
    expect(Math.max(...seen)).toBe(CLIPS.warn.n - 1);
  });
  it('před další situací ruka nejdřív odjede', () => {
    const player = mentorPlayer(); player.go('warn'); run(player, 2); player.go('praise');
    const after = run(player, 1), change = after.findIndex(p => p.pose === 'praise');
    expect(change).toBeGreaterThan(3);
    expect(after[change].from).toEqual({ pose: 'warn', index: 0 });
    expect(after[change].index).toBeLessThan(3);
  });
  it('návrat k téže situaci během odchodu ruku zase zvedne', () => {
    const player = mentorPlayer(); player.go('warn'); run(player, 2); player.go('calm'); player.step(0.05); player.go('warn');
    const after = run(player, 2);
    expect(after.every(p => p.pose === 'warn')).toBe(true);
    expect(after.at(-1)!.index).toBeGreaterThanOrEqual(CLIPS.warn.loop);
  });
  it('dívá se tam, kde je kurzor', () => {
    const player = mentorPlayer('calm', () => 0.5); player.go('look'); player.look(gazeTo(-2000, -2000));
    run(player, 1); expect(player.step(1 / 60)).toMatchObject({ pose: 'look', index: 0 });
    player.look(gazeTo(2000, 2000));
    run(player, 1); expect(player.step(1 / 60)).toMatchObject({ pose: 'look', index: CLIPS.look.n - 1 });
    player.look(gazeTo(0, 0));
    run(player, 0.6); expect(player.step(1 / 60).index).toBe((CLIPS.look.n - 1) / 2);
  });
  it('hlava se otáčí plynule: mezi dvěma snímky obrazovky se podíly pohledů mění jen o málo', () => {
    const player = mentorPlayer('calm', () => 1); player.go('look'); player.look({ x: 0, y: 0 }); run(player, 1); player.look({ x: -0.9, y: 0.6 });
    const cols = 25, place = (p: ReturnType<typeof player.step>) => p.mix!.reduce((sum, [i, share]) => sum + (i % cols) * share, 0);
    const path = [12, ...run(player, 1).map(place)], moves = path.slice(1).map((x, i) => Math.abs(x - path[i]));
    for (const p of run(player, 0.5)) expect(p.mix!.reduce((sum, [, share]) => sum + share, 0)).toBeCloseTo(1, 6);
    expect(Math.abs(path.at(-1)! - 1.2)).toBeLessThan(0.1);
    expect(moves[0]).toBeLessThan(0.3); expect(Math.max(...moves)).toBeLessThan(1);
  });
  it('při sledování kurzoru občas mrkne', () => {
    const player = mentorPlayer('calm', () => 0.5); player.go('look'); player.look({ x: -0.5, y: 0.4 });
    const blinks = run(player, 9).filter(p => p.pose === 'blink');
    expect(blinks.length).toBeGreaterThan(5); expect(blinks.length).toBeLessThan(40);
  });
});
