import clips from '../assets/mentor/clips.json';
import type { MentorPose } from './mentorPose';

/**
 * Pohyb postavičky mentora: každá situace je list snímků (assets/mentor/<situace>.webp).
 * `n` počet snímků, `lead` nástup ruky, `loop` odkud se snímky opakují tam a zpět, `still` snímek pro omezený pohyb,
 * `at` střed obličeje v každém snímku (v bodech listu), aby se při prolnutí dvou situací obličeje kryly.
 */
interface Clip { n: number; lead: number; loop: number; still: number; at: number[][] }
export const CLIPS = clips.clips as Record<MentorPose, Clip>;
/** Strana jednoho snímku a kolik jich je v řádku listu. */
export const FRAME = clips.size, PER_ROW = clips.row;
const FPS = 28, LEAVE_FPS = 70, FADE = 0.14;

export interface MentorFrame { pose: MentorPose; index: number }
export interface MentorPicture extends MentorFrame { /** Situace, ze které se přechází, a jak daleko přechod je (0–1). */ from: MentorFrame | null; fade: number }

/** Přehrávač: ruka přijede jednou, pak se situace opakuje. Při změně ruka nejdřív zase odjede. */
export function mentorPlayer(start: MentorPose = 'calm') {
  let pose = start, at = 0, way = 1, from: MentorFrame | null = null, fade = 1, next: MentorPose | null = null;
  const index = () => Math.max(0, Math.min(CLIPS[pose].n - 1, Math.round(at)));
  const enter = (to: MentorPose) => {
    const here = CLIPS[pose].at[index()], clip = CLIPS[to];
    let best = 0;
    // Bez ruky se vstoupí tam, kde je hlava nejblíž současné poloze.
    if (!clip.lead) clip.at.forEach(([x, y], i) => { const [bx, by] = clip.at[best]; if (Math.hypot(x - here[0], y - here[1]) < Math.hypot(bx - here[0], by - here[1])) best = i; });
    from = { pose, index: index() }; fade = 0; pose = to; at = best; way = best > clip.n * 0.7 ? -1 : 1; next = null;
  };
  return {
    go(to: MentorPose) {
      if (to === (next ?? pose)) return;
      if (to === pose) { next = null; way = 1; return; }
      const { lead } = CLIPS[pose];
      if (lead && at > 0) { next = to; at = Math.min(at, lead); } else enter(to);
    },
    step(seconds: number): MentorPicture {
      if (next) {
        at -= seconds * LEAVE_FPS;
        if (at <= 0) { at = 0; enter(next); }
      } else {
        const { n, loop } = CLIPS[pose];
        at += seconds * FPS * way;
        if (at >= n - 1) { at = n - 1; way = -1; } else if (way < 0 && at <= loop) { at = loop; way = 1; }
      }
      fade = Math.min(1, fade + seconds / FADE);
      if (fade >= 1) from = null;
      return { pose, index: index(), from, fade };
    },
  };
}
