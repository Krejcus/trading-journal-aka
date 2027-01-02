import type { MentorBar, MentorSide } from './mentorFacts';
import type { InkStory } from './mentorTalk';
import type { MentorCase } from './mentorCases';

/** Rozbor po session přímo v grafu: pár míst, kde se Filip a mentor lišili, a ztráty. Nic jiného by ho nic nenaučilo. */
export const MAX_PLACES = 5;
export interface RecapPlace { about: string; time: number; side: MentorSide; /** Vzal to Filip? */ take: boolean; mine?: boolean; r?: number; why: string; lesson?: string }

const weight = (item: MentorCase) => {
  const differs = item.mine !== undefined && item.mine !== item.take;
  // Neshoda u obchodu s výsledkem řekne nejvíc, vynechaná situace beze slova nejmíň.
  return (differs ? 4 : 0) + (item.r !== undefined && item.r <= -0.3 ? 3 : 0) + (item.take ? 1 : 0) + (item.sure ? 0.5 : 0);
};
/** Místa od `from` do `to`, ke kterým se Filip ještě zpětně nevyjádřil, v pořadí, jak šla za sebou. */
export function recapPlaces(cases: readonly MentorCase[], from: number, to: number, done: ReadonlySet<string>): RecapPlace[] {
  return cases.filter(item => item.time >= from && item.time <= to && !done.has(item.id) && weight(item) >= 3).sort((a, b) => weight(b) - weight(a) || a.time - b.time).slice(0, MAX_PLACES)
    .sort((a, b) => a.time - b.time).map(({ id, time, side, take, mine, r, why, lesson }) => ({ about: id, time, side, take, mine, r, why, lesson }));
}

export const placeTitle = ({ take, mine, r }: Pick<RecapPlace, 'take' | 'mine' | 'r'>): string => {
  const end = r === undefined ? '' : `, ${r > 0 ? '+' : ''}${r.toLocaleString('cs-CZ', { maximumFractionDigits: 1 })} R`;
  if (take) return mine === false ? `Vzal jsi to, já ne${end}` : mine ? `Vzali bychom to oba${end}` : `Vzal jsi to${end}`;
  return mine ? 'Já bych to vzal, ty ne' : 'Nechal jsi to být';
};
/** Místo v grafu: svíčka, na které se rozhodovalo, a kus trhu kolem ní. */
export function placeStory(place: Pick<RecapPlace, 'time' | 'side' | 'about'>, bars: readonly MentorBar[], cursor: number): InkStory | null {
  const bar = bars.findLast(row => row.time <= place.time);
  if (!bar || place.time - bar.time > 300) return null;
  return { from: place.time - 25 * 60, to: Math.min(cursor, place.time + 45 * 60), marks: [{ id: `recap:${place.about}`, kind: 'candle', from: bar.time, to: bar.time, top: bar.high, bottom: bar.low, label: place.side === 'long' ? 'Long' : 'Short' }] };
}
