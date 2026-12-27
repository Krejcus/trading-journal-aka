import { describe, expect, it } from 'vitest';
import type { MentorApi } from '../hooks/useMentor';
import { openQuestion } from '../components/MentorNote';
import { RECALL_OTHER, RECALL_SAME, type MentorNote } from '../services/mentorTalk';

const note = { id: 'entry:1', title: 'Validní long', question: 'Proč?', quick: ['Ano', 'Ne'], marks: [], asks: true } as unknown as MentorNote;
const mentor = (over: Partial<MentorApi> = {}) => ({ note, steps: [], asking: new Set<string>(), replyTo: () => undefined, verdictOf: () => undefined, ...over }) as unknown as MentorApi;

describe('otevřená otázka mentora', () => {
  it('nabídne odpovědi jen u karty, která je na řadě, a jen do odpovědi', () => {
    expect(openQuestion(mentor(), note)).toEqual({ question: 'Proč?', quick: ['Ano', 'Ne'] });
    expect(openQuestion(mentor({ note: null }), note)).toBeNull();
    expect(openQuestion(mentor({ replyTo: () => 'Ano' }), note)).toBeNull();
    // K jednomu vstupu mluví jen jeden: jakmile rozhoduje model, otázka od kódu mlčí.
    for (const verdict of ['wait', 'take', 'skip'] as const) expect(openQuestion(mentor({ verdictOf: () => verdict }), note)).toBeNull();
  });
  it('po slově modelu zůstane otázka otevřená, ale bez připravených odpovědí', () => {
    const steps = [{ id: 'a', kind: 'astra', time: 0, at: 0, text: 'Hm', note: note.id }] as MentorApi['steps'];
    expect(openQuestion(mentor({ steps }), note)).toEqual({ question: 'Proč?', quick: [] });
  });
  it('u známé odpovědi se napřed zeptá, jestli platí, a teprve potom původní otázkou', () => {
    const again = { ...note, question: 'Platí to?', quick: [RECALL_SAME, RECALL_OTHER], recalled: 'x', fresh: { question: 'Proč?', quick: ['Ano'] } } as MentorNote;
    expect(openQuestion(mentor({ note: again }), again)?.question).toBe('Platí to?');
    expect(openQuestion(mentor({ note: again, asking: new Set([again.id]) }), again)).toEqual({ question: 'Proč?', quick: ['Ano'] });
  });
});
