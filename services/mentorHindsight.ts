import type { MentorBar, MentorFacts } from './mentorFacts';
import type { MentorClock } from './mentorTalk';
import { mentorPoints, mentorR } from './mentorTalk';
import type { HindsightAfter, HindsightPlace, MentorHindsight, MentorRecord } from './mentorTraining';

/**
 * „Projít zpětně“: po session Filip označí v grafu místo a řekne, jestli by ho vzal a proč.
 * Výsledek už zná, proto se jeho názor ukládá zvlášť od obchodů a mentor ho posuzuje
 * podle toho, co bylo vidět těsně před tou svíčkou.
 */
type DrawingLike = { id: string; tool: string; points: readonly { time: number; price: number }[] };
export interface MarkedPlace { id: string; place: HindsightPlace; /** Směr z obdélníku nejde poznat, musí ho říct Filip. */ sure: boolean }

const ARROWS = new Set(['Arrow', 'TrendLine', 'Path', 'Ray', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
const BOXES = new Set(['Rectangle']);
const tick = (price: number) => Math.round(price * 4) / 4;

/** Místo z jedné kresby. Šipka začíná na svíčce vstupu a míří tam, kam měl obchod jít. */
export function markedPlace(drawing: DrawingLike, cursor: number): MarkedPlace | null {
  const { id, tool, points } = drawing;
  if (id.startsWith('auto-') || !points.length || !points.every(p => Number.isFinite(p.time) && Number.isFinite(p.price))) return null;
  const [first, second, third] = points;
  if (tool === 'LongPosition' || tool === 'ShortPosition') {
    if (!second || !third || first.time > cursor) return null;
    return { id, sure: true, place: { tool, side: tool === 'LongPosition' ? 'long' : 'short', from: first.time, entry: tick(first.price), target: tick(second.price), stop: tick(third.price) } };
  }
  if (BOXES.has(tool)) {
    if (!second) return null;
    const from = Math.min(first.time, second.time);
    return from > cursor ? null : { id, sure: false, place: { tool, side: 'long', from, entry: tick((first.price + second.price) / 2) } };
  }
  if (!ARROWS.has(tool) || first.time > cursor) return null;
  const end = points.at(-1)!, down = /Down$/.test(tool) || (points.length > 1 && end.price < first.price);
  return { id, sure: /(?:Up|Down)$/.test(tool) || (points.length > 1 && end.price !== first.price), place: { tool, side: down ? 'short' : 'long', from: first.time, entry: tick(first.price) } };
}

/** Kresba, o které je řeč: označená, jinak naposledy nakreslená, ke které ještě názor není. */
export function pickPlace(drawings: readonly DrawingLike[], cursor: number, done: ReadonlySet<string>, selected?: string | null): MarkedPlace | null {
  const places = drawings.flatMap(drawing => markedPlace(drawing, cursor) ?? []);
  return places.find(place => place.id === selected) ?? places.findLast(place => !done.has(place.id)) ?? null;
}

const AHEAD = 3_600;
/** Co se po místě stalo, jen z odkrytých svíček. Když jedna minuta sebere SL i TP, platí SL. */
export function aftermath(place: HindsightPlace, bars: readonly MentorBar[], cursor: number): HindsightAfter | null {
  const { side, entry, stop, target, from } = place, sign = side === 'long' ? 1 : -1, seen = bars.filter(bar => bar.time >= from && bar.time <= cursor);
  const start = seen.findIndex(bar => bar.low <= entry && bar.high >= entry), hour = seen.filter(bar => bar.time < from + AHEAD);
  if (!hour.length) return null;
  const move = { best: Math.max(0, ...hour.map(bar => (side === 'long' ? bar.high - entry : entry - bar.low))), worst: Math.max(0, ...hour.map(bar => (side === 'long' ? entry - bar.low : bar.high - entry))) };
  if (stop === undefined || target === undefined || (entry - stop) * sign <= 0 || (target - entry) * sign <= 0) return move;
  if (start < 0) return { ...move, result: 'nevyplnilo se' };
  for (const [i, bar] of seen.slice(start).entries()) {
    if (side === 'long' ? bar.low <= stop : bar.high >= stop) return { ...move, result: 'SL', r: -1 };
    // Ve svíčce vstupu není jasné, jestli TP nepřišel dřív než vstup.
    if (i > 0 && (side === 'long' ? bar.high >= target : bar.low <= target)) return { ...move, result: 'TP', r: Math.round(Math.abs(target - entry) / Math.abs(entry - stop) * 100) / 100 };
  }
  return { ...move, result: 'neskončilo' };
}

/** „TP, +2,0 R“, bez SL a TP pohyb do hodiny. */
export const aftermathText = ({ result, r, best, worst }: HindsightAfter): string => [
  result && (r === undefined ? result : `${result}, ${mentorR(r)}`), `do hodiny ${mentorPoints(best)} pro a ${mentorPoints(worst)} proti`,
].filter(Boolean).join(', ');

export interface PlaceRow { item: MentorHindsight; day: string; after: HindsightAfter | null; /** Svíčka místa je v načteném grafu. */ here: boolean }
/** Přehled názorů, nejnovější první. Co vzniklo dál v trhu, než kde replay je, by prozradilo budoucnost. */
export function placeRows(list: readonly MentorHindsight[], bars: readonly MentorBar[], cursor: number, day: (time: number) => string): { list: PlaceRow[]; later: number } {
  const known = list.filter(item => item.time <= cursor), first = bars[0]?.time ?? Infinity, last = bars.at(-1)?.time ?? -Infinity;
  return {
    later: list.length - known.length,
    list: known.sort((a, b) => b.place.from - a.place.from || b.at - a.at).map(item => {
      const here = item.place.from >= first && item.place.from <= Math.min(last, cursor);
      return { item, day: day(item.place.from), here, after: item.after ?? (here ? aftermath(item.place, bars, item.time) : null) };
    }),
  };
}

/** Situace před vstupem jednou větou, ať se k názoru dá vrátit i bez svíček. */
export const marketThen = (facts: MentorFacts): string => {
  const near = [...facts.levels.map(l => ({ name: l.name, gap: Math.abs(l.price - facts.price) })), ...facts.bands.map(b => ({ name: b.name, gap: Math.abs(b.price - facts.price) }))].sort((a, b) => a.gap - b.gap)[0];
  return [
    facts.window === 'london' ? 'Londýn' : facts.window === 'ny' ? 'New York' : 'mimo okna',
    facts.trend && `${facts.trend.breaks.length}× zlom ${facts.trend.side}`, facts.trend?.gap && `1m FVG ${facts.trend.touch ? 'otestovaná' : 'nedotčená'}`,
    facts.trend?.bounce && `odraz ${facts.trend.bounce.band}`, near && near.gap <= facts.pace * 2 && `u ${near.name}`,
  ].filter(Boolean).join(', ');
};

/** Názory pro model, nejnovější poslední. Dny po kurzoru by prozradily, co přijde. */
export const hindsightData = (list: readonly MentorHindsight[], cursor: number, stamp: (time: number) => string) => {
  const known = list.filter(item => item.time <= cursor).slice(-20);
  return known.length ? known.map(({ place, take, text, market }) => [stamp(place.from), place.side, take ? 'vzal by' : 'nevzal by', text, market]) : undefined;
};
export const placeText = (place: Pick<HindsightPlace, 'side' | 'from' | 'entry'>, clock: MentorClock, price: (value: number) => string) => `${place.side === 'long' ? 'Long' : 'Short'} ${clock(place.from)} od ${price(place.entry)}`;

/** Zadání k jednomu místu. Bez Filipových slov kdo mluví, aby sedělo pro oba modely. */
export const HINDSIGHT_TASK = [
  'Session skončila a procházíme ji zpětně. V misto je vstup, který Filip označil, jestli by ho vzal a proč. tehdy je všechno, co bylo vidět těsně před tou svíčkou, a jen podle toho řekni, jestli bys ho vzal i ty, a hlavní důvod. Celé nejvýš 2 krátké věty.',
  'potom je, co se stalo dál. Dobrý výsledek nedělá dobrý vstup: když jeho důvod stojí na tom, co už ví, řekni mu to. Když by ho nevzal a tehdy na něm nic špatného nebylo, řekni to taky.',
  'zpetne jsou jeho dřívější zpětné názory. Když se v nich opakuje stejný důvod, nabídni ho jako pravidlo, ale jen když to už neříká strategie ani rules. Jinak nejvýš jedna konkrétní otázka.',
].join(' ');
/** K dřívějším názorům v běžném rozhovoru. */
export const HINDSIGHT_NOTE = 'zpetne jsou místa, která Filip po session označil a už věděl, jak dopadla. Ber je jako to, co hledá, ne jako jeho obchody ani jako důkaz, že to funguje.';

/** Nový backtest ještě žádné záznamy nemá. */
export const hindsightsOf = (records: readonly MentorRecord[] | null | undefined): MentorHindsight[] =>
  (records ?? []).filter((record): record is MentorHindsight => record.kind === 'hindsight');
