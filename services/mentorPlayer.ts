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
const FPS = 28, LEAVE_FPS = 70, FADE = 0.14, TURN = 11;
/** Průběh jednoho mrknutí po 0,035 s: 0 otevřeno, 1 přimhouřeno, 2 zavřeno. */
const LIDS = [1, 2, 2, 1];

/** `mix` jsou sousední pohledy a jejich podíl (dohromady 1). Prolnutím vyjde i směr mezi nimi, takže se hlava otáčí plynule. */
export interface MentorFrame { pose: MentorClip; index: number; mix?: (readonly [index: number, share: number])[] }
export interface MentorPicture extends MentorFrame { /** Situace, ze které se přechází, a jak daleko přechod je (0–1). */ from: MentorFrame | null; fade: number }

const unit = (value: number) => Math.max(-1, Math.min(1, value));
/** Kam se dívat podle vzdálenosti kurzoru od obličeje v px. Doprava a nahoru kladně, −1 až 1. */
export const gazeTo = (dx: number, dy: number): { x: number; y: number } => ({ x: unit((1.35 * dx) / (Math.abs(dx) + 190)), y: unit((-1.35 * dy) / (Math.abs(dy) + 190)) });

/** Přehrávač: ruka přijede jednou, pak se situace opakuje. Při změně ruka nejdřív zase odjede. */
export function mentorPlayer(start: MentorPose = 'calm', random: () => number = Math.random) {
  let pose: MentorClip = start, at = 0, way = 1, from: MentorFrame | null = null, fade = 1, next: MentorClip | null = null;
  const eyes = { x: 0, y: 0, vx: 0, vy: 0, toX: 0, toY: 0, lid: 0, wait: 2 };
  const between = (cols: number, rows: number) => {
    const u = ((unit(eyes.x) + 1) / 2) * (cols - 1), v = ((1 - unit(eyes.y)) / 2) * (rows - 1), c = Math.min(cols - 2, Math.floor(u)), r = Math.min(rows - 2, Math.floor(v)), a = u - c, b = v - r;
    return ([[r * cols + c, (1 - a) * (1 - b)], [r * cols + c + 1, a * (1 - b)], [(r + 1) * cols + c, (1 - a) * b], [(r + 1) * cols + c + 1, a * b]] as const).filter(([, share]) => share > 0);
  };
  const most = (mix: readonly (readonly [number, number])[]) => mix.reduce((best, one) => (one[1] > best[1] ? one : best))[0];
  const picture = (): MentorFrame => {
    if (pose !== 'look') return { pose, index: Math.max(0, Math.min(CLIPS[pose].n - 1, Math.round(at))) };
    const lid = eyes.wait > 0 ? 0 : LIDS[Math.floor(eyes.lid / 0.035)] ?? 0;
    const mix = lid ? between((COLS + 1) / 2, (ROWS + 1) / 2).map(([index, share]) => [index * 2 + lid - 1, share] as const) : between(COLS, ROWS);
    return { pose: lid ? 'blink' : 'look', index: most(mix), mix };
  };
  const enter = (to: MentorClip) => {
    const old = picture(), here = CLIPS[old.pose].at[old.index], clip = CLIPS[to];
    let best = 0;
    // Bez ruky se vstoupí tam, kde je hlava nejblíž současné poloze.
    if (!clip.lead) clip.at.forEach(([x, y], i) => { const [bx, by] = clip.at[best]; if (Math.hypot(x - here[0], y - here[1]) < Math.hypot(bx - here[0], by - here[1])) best = i; });
    from = old; fade = 0; pose = to; at = best; way = best > clip.n * 0.7 ? -1 : 1; next = null;
    if (to === 'look') { eyes.x = ((best % COLS) / (COLS - 1)) * 2 - 1; eyes.y = 1 - (Math.floor(best / COLS) / (ROWS - 1)) * 2; eyes.vx = eyes.vy = 0; eyes.wait = 1.5 + random() * 3; }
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
        // Pružina bez překmitu: hlava se měkce rozjede i zastaví, i když kurzor skáče.
        const soft = Math.exp(-seconds * TURN);
        const ease = (from: number, speed: number, to: number): [number, number] => {
          const gap = from - to, push = (speed + TURN * gap) * seconds;
          return [to + (gap + push) * soft, (speed - TURN * push) * soft];
        };
        [eyes.x, eyes.vx] = ease(eyes.x, eyes.vx, eyes.toX); [eyes.y, eyes.vy] = ease(eyes.y, eyes.vy, eyes.toY);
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
