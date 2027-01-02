import type { Probe } from './mentorCheck';
import type { MentorFacts, MentorSide } from './mentorFacts';
import type { MentorStep } from './mentorJournal';
import type { MentorClock } from './mentorTalk';

/** Názor připravený dopředu, ještě než Filip vstup zadá, a hlídání, aby si v názorech mentor neodporoval. */

/** Jak dlouho se musí rozkreslená pozice nehýbat, než o ní začne přemýšlet. */
export const AHEAD_MS = 1_200;
/** Připravený názor platí ke svíčce, nad kterou vznikl. U limitu ještě na dvě další, tržní vstup mezitím mění cenu. */
const LIMIT_SECONDS = 120;

export type Idea = Pick<Probe, 'side' | 'entry' | 'stop' | 'target' | 'limit'>;
export const sameIdea = (a: Idea, b: Idea): boolean => {
  const near = Math.abs(a.entry - (a.stop ?? a.entry)) * 0.1, close = (x?: number, y?: number) => (x === undefined || y === undefined ? x === y : Math.abs(x - y) <= near);
  return a.side === b.side && a.limit === b.limit && close(a.entry, b.entry) && close(a.stop, b.stop) && close(a.target, b.target);
};
export const stillHolds = (made: { idea: Idea; time: number }, idea: Idea, now: number): boolean =>
  sameIdea(made.idea, idea) && now >= made.time && now - made.time <= (made.idea.limit ? LIMIT_SECONDS : 0);

/** Ranní rozbor se chystá chvíli před oknem, ať ho má mentor hned na začátku. */
export const OPEN_AHEAD_SECONDS = 5 * 60;
type Picture = Pick<MentorFacts, 'time' | 'price' | 'pace' | 'trend' | 'setups'>;
/** Platí, jen když se mezitím nic podstatného nestalo: žádný nový zlom ani sebraný level a cena zůstala poblízku. */
export function openHolds(made: Picture, now: Picture): boolean {
  const key = (facts: Picture) => JSON.stringify([facts.trend?.side, facts.trend?.breaks.at(-1)?.time, facts.setups.map(setup => [setup.level.name, setup.sweep.time])]);
  return now.time >= made.time && now.time - made.time <= OPEN_AHEAD_SECONDS + 60 && Math.abs(now.price - made.price) <= 3 * made.pace && key(made) === key(now);
}

/** O stejném nápadu se dopředu přemýšlí nejvýš jednou za pět minut trhu. U tržního vstupu se cena hýbe sama, rozhoduje SL a TP. */
const RETRY_SECONDS = 300;
export const sameTry = (made: { idea: Idea; time: number }, idea: Idea, now: number): boolean =>
  sameIdea(made.idea, idea.limit ? idea : { ...idea, entry: made.idea.entry }) && now >= made.time && now - made.time < RETRY_SECONDS;

const SIDE: Record<MentorSide, RegExp> = {
  long: /(?<!\p{L})(?:long|bull|býč|nahoru|vzhůru|buy)/iu,
  short: /(?<!\p{L})(?:short|bear|medvěd|dol[uů](?!\p{L})|sell)/iu,
};
const mentions = (text: string, side: MentorSide) => SIDE[side].test(text);
const cut = (text: string) => { const line = text.replace(/\s+/g, ' ').trim(); return line.length > 160 ? `${line.slice(0, 159)}…` : line; };

/** Co Filip o tomhle směru napsal až po uložení plánu. Takový plán už kód nesmí brát jako poslední slovo. */
export function saidSince(steps: readonly MentorStep[], plan: { time: number; at: number }, side: MentorSide, cursor: number): { time: number; text: string } | null {
  const found = steps.findLast(step => (step.kind === 'said' || step.kind === 'reply') && step.time >= plan.time && step.time <= cursor && step.at > plan.at && mentions(step.text, side));
  return found && (found.kind === 'said' || found.kind === 'reply') ? { time: found.time, text: cut(found.text) } : null;
}

/** Na podmínku, kterou mentor řekl, Filip klidně čeká přes celé okno. Půl hodiny nestačilo a mentor pak odmítl long, který sám poradil. */
const STANCE_SECONDS = 3 * 60 * 60;
/** Co mentor o tomhle směru naposledy řekl sám. Odmítnutí z kódu jeho názor není. */
export function lastStance(steps: readonly MentorStep[], side: MentorSide, cursor: number): { time: number; text: string } | null {
  const found = steps.findLast(step => step.kind === 'astra' && step.time <= cursor && cursor - step.time <= STANCE_SECONDS && !step.id.startsWith('no:') && mentions(step.text, side));
  return found?.kind === 'astra' ? { time: found.time, text: cut(found.text) } : null;
}

/** Doplnění k dotazu na vstup: novější Filipova slova než plán a mentorův poslední názor na tenhle směr. */
export function entryHints(side: MentorSide, said: ReturnType<typeof saidSince>, stance: ReturnType<typeof lastStance>, clock: MentorClock): string {
  // Mentor na Filipovu otázku odpověděl až po plánu, takže platí jeho rada, ne starý plán.
  if (said && stance && stance.time >= said.time) {
    return `Plán v lístku čeká opačný směr, ale Filip potom v ${clock(said.time)} napsal: „${said.text}“ a ty jsi k ${side}u naposledy v ${clock(stance.time)} řekl: „${stance.text}“. Jestli jsi ho tam vzal, nebo řekl, za jakých podmínek ho vezmeš, a ty už jsou splněné, stojíš si za tím: plán není důvod k Neberu, nezmiňuj ho a pošli celý nový přes navrhni_plan. Neberu smí být jen kvůli nesplněné podmínce nebo něčemu, co se v grafu stalo až potom, a to pojmenuj.`;
  }
  return [
    said && `Plán v lístku čeká opačný směr, ale Filip potom v ${clock(said.time)} napsal: „${said.text}“. Jestli tím plán změnil, platí to novější: posuď vstup podle něj a pošli celý nový plán přes navrhni_plan. Jestli ho nezměnil, řekni, že je vstup proti plánu.`,
    stance && `K ${side}u jsi v ${clock(stance.time)} řekl: „${stance.text}“. Drž se toho, nebo jednou větou řekni, co se od té doby změnilo.`,
  ].filter(Boolean).join(' ');
}
