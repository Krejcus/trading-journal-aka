import { get, update } from 'idb-keyval';
import type { MentorAnswer, MentorEvent, MentorNote } from './mentorTalk';
import type { BacktestOrderEvent } from './backtestTypes';
import type { Sketch } from './replaySketches';
import { sketchLabel } from './replaySketches';

/**
 * Deník kroků mentora: co Filip v replayi udělal, kdy a co na to řekl. Jen přidávání.
 *
 * `time` je čas replaye, `at` skutečný čas. Kroky po kurzoru se nikdy neukazují
 * (`visibleSteps`), takže vrácení replaye neprozradí, co přijde.
 * Ukládá se jen do tohoto prohlížeče, zvlášť pro uživatele a session.
 */
export type MentorStep = { id: string; time: number; at: number } & (
  | { kind: 'market'; tag: string; text: string; story?: MentorEvent['story'] }
  | { kind: 'note'; note: MentorNote }
  /** Odpověď na kartu. `answer` je záznam v paměti mentora. */
  | { kind: 'reply'; note: string; text: string; answer: string }
  | { kind: 'said'; text: string }
  | { kind: 'drawing'; text: string }
  | { kind: 'order'; text: string }
  | { kind: 'rewind'; from: number }
  | { kind: 'review'; r: number | null; plan: boolean | null; next: string }
);
export interface MentorMemory { answers: MentorAnswer[] }

const MAX_STEPS = 1_500;
const MAX_ANSWERS = 300;

export const addSteps = (steps: readonly MentorStep[], added: readonly MentorStep[]): MentorStep[] => {
  const known = new Set(steps.map(step => step.id));
  const fresh = added.filter(step => !known.has(step.id) && known.add(step.id));
  return fresh.length ? [...steps, ...fresh].slice(-MAX_STEPS) : steps as MentorStep[];
};

/** Jen do kurzoru. Vlastní slova a vrácení replaye patří k času, kdy vznikly. */
export const visibleSteps = (steps: readonly MentorStep[], cursor: number): MentorStep[] =>
  steps.filter(step => step.time <= cursor).sort((a, b) => a.time - b.time || a.at - b.at);

const price = (value: number | undefined) => value === undefined ? '' : ` ${value.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ORDER_TEXT: Partial<Record<BacktestOrderEvent['kind'], string>> = {
  'entry-moved': 'Posunul jsi vstup na', 'stop-moved': 'Posunul jsi SL na', 'position-stop-moved': 'Posunul jsi SL na',
  'target-moved': 'Posunul jsi TP na', 'position-target-moved': 'Posunul jsi TP na',
  'stop-cleared': 'Zrušil jsi SL', 'position-stop-cleared': 'Zrušil jsi SL', 'target-cleared': 'Zrušil jsi TP', 'position-target-cleared': 'Zrušil jsi TP',
  cancelled: 'Zrušil jsi příkaz',
};

/** Úpravy příkazů z journalu enginu. Vstup má vlastní kartu, tady jsou jen změny. */
export const orderSteps = (events: readonly BacktestOrderEvent[] | undefined): MentorStep[] => (events ?? []).flatMap(event => {
  const text = ORDER_TEXT[event.kind];
  if (!text || event.recordedAt === undefined || (event.kind.endsWith('moved') && event.previousPrice === undefined)) return [];
  return [{ id: `order:${event.id}`, kind: 'order' as const, time: event.marketTime, at: event.recordedAt, text: `${text}${event.kind.endsWith('moved') ? price(event.price) : ''}.` }];
});

const CHANGE: Record<Sketch['change'], string> = { created: 'Nakreslil jsi', moved: 'Posunul jsi', removed: 'Smazal jsi' };
export const drawingStep = (time: number, sketch: Sketch, at = Date.now()): MentorStep => ({
  id: `drawing:${sketch.drawingId}:${at}`, kind: 'drawing', time, at, text: `${CHANGE[sketch.change]}: ${sketchLabel(sketch)}`,
});

const stepsKey = (owner: string | null, run: string) => `at:mentor:v1:${owner ?? 'local'}:steps:${run}`;
const memoryKey = (owner: string | null) => `at:mentor:v1:${owner ?? 'local'}:memory`;
const list = <T,>(value: unknown): T[] => (Array.isArray(value) ? value as T[] : []);

export const loadMentorSteps = async (owner: string | null, run: string) => list<MentorStep>(await get(stepsKey(owner, run)));
/** Slučuje s uloženým stavem, aby druhá záložka nic nesmazala. */
export const saveMentorSteps = (owner: string | null, run: string, steps: readonly MentorStep[]) =>
  update(stepsKey(owner, run), (saved: unknown) => addSteps(list<MentorStep>(saved), steps));
export const loadMentorAnswers = async (owner: string | null) => list<MentorAnswer>((await get<MentorMemory>(memoryKey(owner)))?.answers);
export const changeMentorAnswers = async (owner: string | null, change: (answers: MentorAnswer[]) => MentorAnswer[]) => {
  let answers: MentorAnswer[] = [];
  await update<MentorMemory>(memoryKey(owner), saved => ({ answers: answers = change(list<MentorAnswer>(saved?.answers)).slice(-MAX_ANSWERS) }));
  return answers;
};
