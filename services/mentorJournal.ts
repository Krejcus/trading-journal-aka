import type { OrderOffer } from './mentorOrder';
import { get, update } from 'idb-keyval';
import type { MentorHunt } from './mentorHunt';
import type { MentorTour } from './mentorTour';
import type { MentorAnswer, MentorEvent, MentorNote } from './mentorTalk';
import type { BacktestOrderEvent } from './backtestTypes';
import type { RecapPlace } from './mentorRecap';
import type { Sketch } from './replaySketches';
import type { PlanOffer } from './mentorPlan';
import type { MentorExample } from './mentorTraining';
import type { RuleProposal } from './mentorChat';
import type { MentorScene } from './mentorArchive';
import type { Verdict } from './mentorVerdict';
import { sketchLabel } from './replaySketches';

/**
 * Deník kroků mentora: co Filip v replayi udělal, kdy a co na to řekl. Jen přidávání.
 *
 * `time` je čas replaye, `at` skutečný čas. Kroky po kurzoru se nikdy neukazují
 * (`visibleSteps`), takže vrácení replaye neprozradí, co přijde.
 * Ukládá se do tohoto prohlížeče, zvlášť pro uživatele a session, a odsud do archivu v účtu (`mentorArchive`).
 */
export type MentorStep = { id: string; time: number; at: number; /** Co bylo na trhu, když zpráva vznikla. */ scene?: MentorScene } & (
  /** `quiet` = mentor to ví, ale do rozhovoru to nepatří. */
  | { kind: 'market'; quiet?: boolean; tag: string; text: string; story?: MentorEvent['story']; order?: OrderOffer; weigh?: MentorEvent['weigh'] }
  /** Začátek hlídání na větu. Stav karty se počítá ze svíček. */
  | { kind: 'hunt'; hunt: MentorHunt }
  /** Viditelná analýza: věty kroků i to, co se k nim kreslí. */
  | { kind: 'tour'; tour: MentorTour }
  | { kind: 'note'; note: MentorNote }
  /** Odpověď na kartu. `answer` je záznam v paměti mentora. */
  | { kind: 'reply'; note: string; text: string; answer: string }
  | { kind: 'said'; text: string }
  /** Odpověď modelu. `rule` je jen návrh, platí až po potvrzení. `note` = karta, ke které patří. */
  | { kind: 'astra'; text: string; story?: MentorEvent['story']; order?: OrderOffer; rule?: RuleProposal; note?: string; /** Beru nebo neberu, stojí i na začátku textu. */ verdict?: Verdict; /** Událost trhu, ke které mluví. */ about?: string; /** Začátek okna, které tahle zpráva rozebírá. */ review?: number; /** Proč mentor pravidlo z rozboru nenavrhl. */ held?: string; example?: MentorExample; /** Mentorův vlastní pohled na graf, čeká na verdikt. */ view?: boolean; /** Čtení plánu na začátku okna a co z něj plyne k hlídání. */ start?: number; /** Za kolik ms přišlo první slovo a celá odpověď. U názoru připraveného dopředu od zadání vstupu. */ took?: { first: number; all: number }; /** Situace, ve které by mentor vstoupil a ptá se Filipa. */ ask?: string; /** Poučení z neshody: záznam, ke kterému patří. */ lesson?: string; /** Mentorův vlastní rozbor před session. */ mine?: string; plan?: PlanOffer }
  /** `level`: vodorovná hladina, kterou jde vybrat v přípravě. Bez ceny = smazaná. */
  | { kind: 'drawing'; text: string; level?: { id: string; price: number | null } }
  /** Místa po session, která s mentorem projde Filip přímo v grafu. `start` = začátek okna. */
  | { kind: 'recap'; start: number; places: RecapPlace[] }
  | { kind: 'order'; text: string }
  | { kind: 'rewind'; from: number }
  /** `to` = kam replay skočil, `fresh` = konec známého úseku po přetočení. */
  | { kind: 'jump'; to?: number }
  | { kind: 'review'; r: number | null; plan: boolean | null; next: string; /** Co mentor ke vstupu řekl předem. */ verdict?: Verdict }
);
export interface MentorMemory { answers: MentorAnswer[] }

// Deník je jen obrazovka průběhu. Přípravy, odpovědi a výsledky drží stav session v účtu (`mentorTraining`).
const MAX_STEPS = 3_000;
const MAX_ANSWERS = 3_000;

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

/** Co patří do rozhovoru. Tahání kreseb, vstupu, SL a TP mentor ví, ale řádek kvůli tomu nepřibude. */
export const inChat = (step: MentorStep): boolean => step.kind !== 'drawing' && !(step.kind === 'market' && step.quiet) && !(step.kind === 'order' && step.text.startsWith('Posunul'));

/** Úpravy příkazů z journalu enginu. Vstup má vlastní kartu, tady jsou jen změny. */
export const orderSteps = (events: readonly BacktestOrderEvent[] | undefined): MentorStep[] => (events ?? []).flatMap(event => {
  const text = ORDER_TEXT[event.kind];
  if (!text || event.recordedAt === undefined || (event.kind.endsWith('moved') && event.previousPrice === undefined)) return [];
  return [{ id: `order:${event.id}`, kind: 'order' as const, time: event.marketTime, at: event.recordedAt, text: `${text}${event.kind.endsWith('moved') ? price(event.price) : ''}.` }];
});

export const isLevel = (sketch: Sketch) => sketch.tool === 'HorizontalLine' || sketch.tool === 'HorizontalRay';
const CHANGE: Record<Sketch['change'], string> = { created: 'Nakreslil jsi', moved: 'Posunul jsi', removed: 'Smazal jsi' };
export const drawingStep = (time: number, sketch: Sketch, at = Date.now()): MentorStep => ({
  id: `drawing:${sketch.drawingId}:${at}`, kind: 'drawing', time, at, text: `${CHANGE[sketch.change]}: ${sketchLabel(sketch)}`,
  ...(isLevel(sketch) ? { level: { id: sketch.drawingId, price: sketch.after[0]?.price ?? null } } : {}),
});
export const drawnLevels = (steps: readonly MentorStep[], cursor: number): { id: string; price: number }[] => {
  const levels = new Map<string, number | null>();
  for (const step of visibleSteps(steps, cursor)) if (step.kind === 'drawing' && step.level) levels.set(step.level.id, step.level.price);
  return [...levels].flatMap(([id, price]) => (price === null ? [] : [{ id, price }]));
};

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
