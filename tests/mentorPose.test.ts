import { describe, expect, it } from 'vitest';
import type { MentorStep } from '../services/mentorJournal';
import { poseOf } from '../services/mentorPose';

const step = (extra: object) => ({ id: 'x', time: 1, at: 1, ...extra }) as unknown as MentorStep;
describe('výraz mentora', () => {
  it('odpovídá tomu, o čem mluví', () => {
    expect(poseOf(step({ kind: 'review', r: 2, plan: true, next: '' }))).toBe('praise');
    expect(poseOf(step({ kind: 'review', r: -1, plan: true, next: '' }))).toBe('comfort');
    expect(poseOf(step({ kind: 'note', note: { topic: 'revenge' } }))).toBe('warn');
    expect(poseOf(step({ kind: 'note', note: { topic: 'against' } }))).toBe('doubt');
    expect(poseOf(step({ kind: 'note', note: { topic: 'valid' } }))).toBe('praise');
    expect(poseOf(step({ kind: 'market', tag: '', text: '', story: { marks: [{}] } }))).toBe('point');
    expect(poseOf(step({ kind: 'market', tag: '', text: '' }))).toBe('remind');
    expect(poseOf(step({ kind: 'said', text: '' }))).toBeNull();
  });
});
