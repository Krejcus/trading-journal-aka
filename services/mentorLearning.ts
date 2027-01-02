import type { MentorSide, MentorWindow } from './mentorFacts';

/**
 * Samoučení mentora: co se dá na vstupu změřit, a jestli navržené pravidlo na Filipovy vstupy
 * opravdu sedí. Model pravidlo jen navrhne. Počítá ho kód a platí až po Filipově potvrzení.
 */
/** Námitky hlídače, které smí potvrzené pravidlo vypnout. SL, vstup po ztrátě a plán session mezi nimi schválně nejsou. */
export const QUIET = { 'no-bounce': 'chybí odraz', sl: 'SL je moc blízko', 'tp-far': 'TP je moc daleko', 'tp-early': 'TP je moc brzy', 'tp-open': 'TP nemá úroveň', 'tp-none': 'chybí TP' } as const;
export type Objection = keyof typeof QUIET;

/** Vstup v číslech, změřený ve chvíli zadání. `null` = nejde změřit. */
export interface EntryMeasure {
  side: MentorSide; window: MentorWindow | null;
  /** Začátek okna, ke kterému vstup patří. */
  start: number | null;
  /** Minuty od otevření okna. */
  minute: number | null;
  /** Kolik zlomů struktury po sobě vstup má za sebou. */
  breaks: number;
  bounce: 'band' | 'level' | 'none';
  fvg: 'edge' | 'inside' | 'none';
  /** O kolik bodů je SL za posledním swingem. Záporné = ještě před ním. */
  stop: number | null;
  risk: number | null;
  rr: number | null;
  target: 'band' | 'level' | 'none';
  /** Minuty od poslední ztráty. */
  loss: number | null;
  /** Co hlídači na vstupu vadilo. */
  objection: Objection | null;
}
type Field = Exclude<keyof EntryMeasure, 'start' | 'objection'>;
export interface Condition { f: Field; op: '=' | '>=' | '<='; v: string | number }
/** `when` = kterých vstupů se pravidlo týká, `must` = co mají splnit, `quiet` = námitka, kterou už hlídač nemá dávat. */
export interface RuleCheck { when: Condition[]; must: Condition[]; quiet?: Objection }
/** `r` = výsledek v R. `null` = obchod nevznikl, běží, nebo se do výsledků nepočítá. */
export interface MeasuredEntry { id: string; time: number; measure: EntryMeasure; r: number | null; /** Kdy obchod skončil. */ exit?: number; /** Výsledek ze dne, který už Filip znal. Do součtů nepatří. */ knownR?: number }
const MONTH = 30 * 86_400;
/** Součty smí stát na tom, co už skončilo, a na vzdáleném období. Nejbližší dny by prozradily, co v replayi teprve přijde. */
export const summable = (entries: readonly MeasuredEntry[], cursor: number): MeasuredEntry[] => entries.filter(entry => (entry.exit ?? entry.time) <= cursor || entry.time > cursor + MONTH);

/** Od kolika vstupů smí mentor sám přijít s pravidlem a jaký podíl na něj musí sedět. */
export const MIN_ENTRIES = 5;
export const MIN_SHARE = 0.6;

const WORDS: Partial<Record<Field, Record<string, string>>> = {
  side: { long: 'long', short: 'short' }, window: { london: 'Londýn', ny: 'New York' },
  bounce: { band: 'odraz od deviace', level: 'odraz od levelu', none: 'bez odrazu' },
  fvg: { edge: 'na hraně FVG', inside: 'uvnitř FVG', none: 'mimo FVG' },
  target: { band: 'TP na deviaci', level: 'TP na levelu', none: 'TP bez úrovně' },
};
const NUMBERS: Partial<Record<Field, (value: string) => string>> = {
  minute: v => `${v} min od otevření`, breaks: v => `${v}× zlom struktury`, stop: v => `SL ${v} b. za swingem`,
  risk: v => `SL ${v} b. od vstupu`, rr: v => `poměr ${v} R`, loss: v => `${v} min od ztráty`,
};
const number = (value: number) => (Math.round(value * 100) / 100).toLocaleString('cs-CZ');
const conditionText = ({ f, op, v }: Condition) => WORDS[f]?.[v] ?? NUMBERS[f]!(`${op === '>=' ? 'aspoň ' : op === '<=' ? 'nejvýš ' : ''}${number(Number(v))}`);
const listText = (list: readonly Condition[]) => list.map(conditionText).join(', ');
/** Čitelně, podle čeho to kód pozná. Filip potvrzuje právě tohle, ne jen větu od modelu. */
export const checkText = ({ when, must, quiet }: RuleCheck): string =>
  `${when.length ? `Když ${listText(when)}: ` : 'U každého vstupu: '}${[listText(must), quiet && `neřeším, že ${QUIET[quiet]}`].filter(Boolean).join(', ')}`;

/** Celý tvar vstupu slovy, pro model a pro paměť. */
export const measureText = (m: EntryMeasure): string => [
  m.side, m.window ? WORDS.window![m.window] : 'mimo okno', m.minute !== null && NUMBERS.minute!(number(m.minute)), NUMBERS.breaks!(number(m.breaks)), WORDS.bounce![m.bounce], WORDS.fvg![m.fvg], WORDS.target![m.target],
  m.rr !== null && NUMBERS.rr!(number(m.rr)), m.loss !== null && m.loss <= 60 && NUMBERS.loss!(number(m.loss)),
].filter(Boolean).join(', ');

const holds = (measure: EntryMeasure, { f, op, v }: Condition): boolean | null => {
  const value = measure[f];
  if (value === null || value === undefined) return null;
  return op === '=' ? value === v : op === '>=' ? value >= v : value <= v;
};
/** Sedí vstup na pravidlo? `null` = netýká se ho, nebo to nejde změřit. */
export function checkEntry(check: RuleCheck, measure: EntryMeasure): boolean | null {
  if (!check.when.every(c => holds(measure, c) === true)) return null;
  const parts = check.must.map(c => holds(measure, c));
  return parts.includes(false) ? false : parts.includes(null) ? null : true;
}
/** Které podmínky vstup porušuje, slovy a se skutečnou hodnotou. */
export const brokenText = (check: RuleCheck, measure: EntryMeasure): string => check.must.filter(c => holds(measure, c) === false).map(c => {
  const value = measure[c.f]!;
  return `má být ${conditionText(c)}, teď ${WORDS[c.f]?.[value] ?? NUMBERS[c.f]!(number(Number(value)))}`;
}).join('; ');

export interface RuleFit { n: number; ok: number; /** Výsledky vstupů podle pravidla a mimo něj. */ kept: { n: number; r: number }; broken: { n: number; r: number } }
/** Na kolika vstupech pravidlo sedí. U vypnuté námitky se počítají vstupy, u kterých ji hlídač měl. */
export function ruleFit(check: RuleCheck, entries: readonly MeasuredEntry[]): RuleFit {
  const fit: RuleFit = { n: 0, ok: 0, kept: { n: 0, r: 0 }, broken: { n: 0, r: 0 } };
  for (const { measure, r } of entries) {
    if (check.quiet && measure.objection !== check.quiet) continue;
    const ok = checkEntry(check, measure);
    if (ok === null) continue;
    fit.n += 1;
    if (ok) fit.ok += 1;
    if (r !== null) { const side = ok ? fit.kept : fit.broken; side.n += 1; side.r += r; }
  }
  return fit;
}
/** Proč s tím mentor nesmí přijít sám. Z pár obchodů se neučí, zvyk musí být většinový a nesmí prodělávat víc než opak. */
export function whyNot({ n, ok, kept, broken }: RuleFit): string | null {
  if (n < MIN_ENTRIES) return `ověřit ho můžu zatím jen na málo vstupech (${n}, potřebuju aspoň ${MIN_ENTRIES})`;
  if (ok / n < MIN_SHARE) return `sedí jen na ${ok} z ${n} vstupů`;
  if (kept.n >= MIN_ENTRIES && broken.n >= MIN_ENTRIES && kept.r / kept.n < broken.r / broken.n) return 'vstupy mimo něj ti vychází líp';
  return null;
}

const FIELDS: Record<Field, readonly string[] | null> = {
  side: ['long', 'short'], window: ['london', 'ny'], bounce: ['band', 'level', 'none'], fvg: ['edge', 'inside', 'none'], target: ['band', 'level', 'none'],
  minute: null, breaks: null, stop: null, risk: null, rr: null, loss: null,
};
const readConditions = (raw: unknown): Condition[] | null => {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 4) return null;
  const list: Condition[] = [];
  for (const row of raw) {
    if (!Array.isArray(row)) return null;
    const [f, op, v] = row as unknown[];
    if (typeof f !== 'string' || !Object.hasOwn(FIELDS, f)) return null;
    const words = FIELDS[f as Field];
    if (words ? op !== '=' || !words.includes(v as string) : !['=', '>=', '<='].includes(op as string) || typeof v !== 'number' || !Number.isFinite(v)) return null;
    list.push({ f: f as Field, op: op as Condition['op'], v: v as string | number });
  }
  return list;
};
/** Přečte měření od modelu. Jedna nesrozumitelná podmínka zahodí celé měření: zbytek by znamenal něco jiného. */
export function readRuleCheck(raw: unknown): RuleCheck | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { when, must, quiet } = raw as Record<string, unknown>;
  const scope = readConditions(when), wanted = readConditions(must);
  if (!scope || !wanted || (quiet !== undefined && quiet !== null && !Object.hasOwn(QUIET, String(quiet)))) return undefined;
  if (!wanted.length && !quiet) return undefined;
  return { when: scope, must: wanted, ...(quiet ? { quiet: quiet as Objection } : {}) };
}
/** Zadání pro model. Stojí v podkladech, protože otázka má pevný strop. */
export const CHECK_TASK = [
  'Když vyplníš rule a jde změřit na jednom vstupu, přidej do odpovědi klíč check: {"when":[podmínky],"must":[podmínky],"quiet":námitka nebo null}. Podmínka je [pole, "=" nebo ">=" nebo "<=", hodnota]. when říká, kterých vstupů se pravidlo týká, must co mají splnit.',
  'Pole: side long|short, window london|ny, bounce band|level|none, fvg edge|inside|none, target band|level|none (u těchto jen "="), a čísla minute (od otevření okna), breaks (zlomy po sobě), stop (o kolik bodů je SL za swingem, záporné = před ním), risk (body do SL), rr, loss (minuty od poslední ztráty).',
  `quiet vypne námitku hlídače, kterou u mých vstupů dává zbytečně: ${Object.keys(QUIET).join(', ')}. Kód check spočítá na všech mých vstupech, takže si nevymýšlej, na kolika sedí. Co těmito poli změřit nejde, nech bez check.`,
].join(' ');
export const REVIEW_TASK = [
  `Skončilo moje okno. Projdi v review moje vstupy a vyber jednu jedinou věc, která by příště nejvíc změnila výsledek: chyba, vynechaná situace ze signals, která na moje rules sedí, nebo rozhodnutí, které stálo za zopakování. Řekni ji nejvýš dvěma větami do 240 znaků s jedním konkrétním časem. Ostatní vstupy nevypočítávej, vidím je v přehledu. Když nic nestojí za řeč, řekni to. Porovnávej s rules a s tím, jak běžně vstupuju (all), ne s učebnicí. Ztráta sama není chyba.`,
  `Potom zkus najít jedno pravidlo: zvyk, který se u mých vstupů opakuje a v rules ještě není, nebo opravu pravidla, které podle fit často porušuju, i když mi to vychází. K opravě dej replaces. Pravidlu bez check můžeš navrhnout stejné znění s check, aby ho uměl hlídat i kód. Navrhni ho, jen když sedí aspoň na ${MIN_ENTRIES} vstupech v all a má check. Jinak dej rule null a nic o tom nepiš. Nenavrhuj nic, co je v refused.`,
].join(' ');
