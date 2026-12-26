import clips from '../assets/mentor/clips.json';
import type { MentorPose } from './mentorPose';

/**
 * Pohyb postavičky mentora: každá situace je list snímků (assets/mentor/<situace>.webp).
 * `n` počet snímků, `lead` nástup ruky, `loop` odkud se snímky opakují tam a zpět, `still` snímek pro omezený pohyb,
 * `at` střed obličeje v každém snímku (v bodech listu), aby se při prolnutí dvou situací obličeje kryly.
 * `look` je mřížka pohledů (sloupce zleva doprava, řádky shora dolů), `blink` totéž přimhouřené a zavřené
 * pro každý druhý směr.
 */
interface Clip { n: number; lead: number; loop: number; still: number; at: number[][] }
export type MentorClip = MentorPose | 'look' | 'blink';
export const CLIPS = clips.clips as Record<MentorClip, Clip>;
/** Strana jednoho snímku a kolik jich je v řádku listu. */
export const FRAME = clips.size, PER_ROW = clips.row;
const [COLS, ROWS] = clips.gaze;
const FPS = 28, LEAVE_FPS = 70, FADE = 0.14, TURN = 9;
/** Průběh jednoho mrknutí po 0,035 s: 0 otevřeno, 1 přimhouřeno, 2 zavřeno. */
const LIDS = [1, 2, 2, 1];

/** `shift` posouvá snímek, když neleží přesně na místě toho, který zastupuje. */
export interface MentorFrame { pose: MentorClip; index: number; shift?: readonly [number, number] }
export interface MentorPicture extends MentorFrame { /** Situace, ze které se přechází, a jak daleko přechod je (0–1). */ from: MentorFrame | null; fade: number }

const unit = (value: number) => Math.max(-1, Math.min(1, value));
/** Kam se dívat podle vzdálenosti kurzoru od obličeje v px. Doprava a nahoru kladně, −1 až 1. */
export const gazeTo = (dx: number, dy: number): { x: number; y: number } => ({ x: unit((1.35 * dx) / (Math.abs(dx) + 190)), y: unit((-1.35 * dy) / (Math.abs(dy) + 190)) });

/** Přehrávač: ruka přijede jednou, pak se situace opakuje. Při změně ruka nejdřív zase odjede. */
export function mentorPlayer(start: MentorPose = 'calm', random: () => number = Math.random) {
  let pose: MentorClip = start, at = 0, way = 1, from: MentorFrame | null = null, fade = 1, next: MentorClip | null = null;
  const eyes = { x: 0, y: 0, toX: 0, toY: 0, lid: 0, wait: 2 };
  const cell = (cols: number, rows: number) => Math.round(((1 - eyes.y) / 2) * (rows - 1)) * cols + Math.round(((eyes.x + 1) / 2) * (cols - 1));
  const picture = (): MentorFrame => {
    if (pose !== 'look') return { pose, index: Math.max(0, Math.min(CLIPS[pose].n - 1, Math.round(at))) };
    const index = cell(COLS, ROWS), lid = eyes.wait > 0 ? 0 : LIDS[Math.floor(eyes.lid / 0.035)] ?? 0;
    if (!lid) return { pose, index };
    const shut = cell((COLS + 1) / 2, (ROWS + 1) / 2) * 2 + lid - 1, [x, y] = CLIPS.look.at[index], [bx, by] = CLIPS.blink.at[shut];
    return { pose: 'blink', index: shut, shift: [x - bx, y - by] };
  };
  const enter = (to: MentorClip) => {
    const old = picture(), here = CLIPS[old.pose].at[old.index], clip = CLIPS[to];
    let best = 0;
    // Bez ruky se vstoupí tam, kde je hlava nejblíž současné poloze.
    if (!clip.lead) clip.at.forEach(([x, y], i) => { const [bx, by] = clip.at[best]; if (Math.hypot(x - here[0], y - here[1]) < Math.hypot(bx - here[0], by - here[1])) best = i; });
    from = { pose: old.pose, index: old.index }; fade = 0; pose = to; at = best; way = best > clip.n * 0.7 ? -1 : 1; next = null;
    if (to === 'look') { eyes.x = ((best % COLS) / (COLS - 1)) * 2 - 1; eyes.y = 1 - (Math.floor(best / COLS) / (ROWS - 1)) * 2; eyes.wait = 1.5 + random() * 3; }
  };
  return {
    go(to: MentorPose | 'look') {
      if (to === (next ?? pose)) return;
      if (to === pose) { next = null; way = 1; return; }
      const { lead } = CLIPS[pose];
      if (lead && at > 0) { next = to; at = Math.min(at, lead); } else enter(to);
    },
    /** Směr pohledu pro situaci `look`. Hlava se k němu plynule otočí. */
    look({ x, y }: { x: number; y: number }) { eyes.toX = unit(x); eyes.toY = unit(y); },
    step(seconds: number): MentorPicture {
      if (next) {
        at -= seconds * LEAVE_FPS;
        if (at <= 0) { at = 0; enter(next); }
      } else if (pose === 'look') {
        const part = 1 - Math.exp(-seconds * TURN);
        eyes.x += (eyes.toX - eyes.x) * part; eyes.y += (eyes.toY - eyes.y) * part;
        if (eyes.wait > 0) { eyes.wait -= seconds; eyes.lid = 0; }
        else if ((eyes.lid += seconds) >= LIDS.length * 0.035) eyes.wait = 2 + random() * 3.5;
      } else {
        const { n, loop } = CLIPS[pose];
        at += seconds * FPS * way;
        if (at >= n - 1) { at = n - 1; way = -1; } else if (way < 0 && at <= loop) { at = loop; way = 1; }
      }
      fade = Math.min(1, fade + seconds / FADE);
      if (fade >= 1) from = null;
      return { ...picture(), from, fade };
    },
  };
}
