import type { MentorStep } from './mentorJournal';
import type { MentorTopic } from './mentorTalk';

/** Co mentor právě dělá. Podle toho má výraz a ruku. */
export type MentorPose = 'calm' | 'talk' | 'think' | 'point' | 'remind' | 'warn' | 'doubt' | 'praise' | 'comfort' | 'draw';

const WARN = new Set<MentorTopic>(['revenge', 'sl-none']);
const DOUBT = new Set<MentorTopic>(['against', 'bias', 'no-setup', 'early', 'sl', 'record', 'tp-none', 'tp-far', 'tp-early']);

/** Výraz ke zprávě z deníku. `null` = zpráva není od mentora. */
export function poseOf(step: MentorStep): MentorPose | null {
  if (step.kind === 'review') return step.r === null || step.r === 0 ? 'talk' : step.r < 0 ? 'comfort' : 'praise';
  if (step.kind === 'note') {
    const { topic } = step.note;
    return topic === 'scenario' ? 'point' : WARN.has(topic) ? 'warn' : DOUBT.has(topic) ? 'doubt' : topic === 'valid' ? 'praise' : 'talk';
  }
  if (step.kind === 'astra' && step.verdict) return step.verdict === 'skip' ? 'warn' : 'praise';
  if (step.kind === 'astra' || step.kind === 'market') return step.story?.marks?.length ? 'point' : step.kind === 'market' ? 'remind' : 'talk';
  return null;
}
