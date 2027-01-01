import type { MentorBar, MentorFacts, MentorSide, MentorWatch } from './mentorFacts';
import { levelSide } from './mentorFacts';
import type { MentorClock, MentorEvent } from './mentorTalk';
import { mentorPrice } from './mentorTalk';
import { OWN_LEVEL, type MentorBias } from './mentorTraining';

/**
 * Filipův plán nakreslený do budoucna: šipky a cesty, které vedou za poslední svíčku.
 * Je to jeho očekávání, ne data trhu, proto se na rozdíl od svíček u kurzoru neřežou.
 */
export interface PlanPoint { at: string; price: number; near: string[]; turn?: string; /** Filip k tomuhle obratu nakreslil čárku zlomu struktury. */ structure?: true }
export interface DrawnPlan { tool: string; points: PlanPoint[] }
export interface PlanOffer { bias: MentorBias; watch: MentorWatch[] }

type DrawingLike = { id: string; tool: string; points: readonly { time: number; price: number }[] };
const PATHS = new Set(['Path', 'Arrow', 'TrendLine', 'Ray']);
const round = (value: number) => Math.round(value * 100) / 100;

const nearNames = (facts: MentorFacts, price: number) => {
  const reach = Math.max(facts.pace * 1.5, 1);
  return [...facts.bands, ...facts.levels.filter(l => !l.side)]
    .map(l => ({ name: l.name, gap: Math.abs(l.price - price) })).filter(l => l.gap <= reach)
    .sort((a, b) => a.gap - b.gap).slice(0, 2).map(l => l.name);
};

export function drawnPlans(drawings: readonly DrawingLike[], facts: MentorFacts, cursor: number, clock: MentorClock): DrawnPlan[] {
  const known = drawings.filter(d => !d.id.startsWith('auto-') && d.points.every(p => Number.isFinite(p.time) && Number.isFinite(p.price)));
  // Krátká vodorovná čárka v budoucnosti: tenhle swing má cena prorazit.
  const flat = (d: DrawingLike) => d.tool === 'TrendLine' && d.points.length === 2 && Math.abs(d.points[0].price - d.points[1].price) <= Math.max(facts.pace * 0.15, 0.5);
  const marks = known.filter(d => flat(d) && Math.max(d.points[0].time, d.points[1].time) > cursor);
  return known
    .filter(d => PATHS.has(d.tool) && !flat(d) && d.points.length > 1 && d.points.at(-1)!.time > cursor)
    .sort((a, b) => a.points[0].time - b.points[0].time).slice(-6)
    .map(({ tool, points: all }) => {
      const points = all.slice(0, 12);
      let high: number | null = null, low: number | null = null;
      return {
        tool, points: points.map(({ time, price }, i) => {
          const before = points[i - 1]?.price, after = points[i + 1]?.price;
          let turn: string | undefined;
          if (before !== undefined && after !== undefined && price > before && price > after) { turn = high === null ? 'high' : price < high ? 'nižší high' : 'vyšší high'; high = price; }
          if (before !== undefined && after !== undefined && price < before && price < after) { turn = low === null ? 'low' : price > low ? 'vyšší low' : 'nižší low'; low = price; }
          return { at: clock(time), price: round(price), near: nearNames(facts, price), ...(turn ? { turn } : {}), ...(turn && marks.some(m => Math.abs(m.points[0].price - price) <= Math.max(facts.pace * 0.5, 1) && Math.min(m.points[0].time, m.points[1].time) <= time + 180 && Math.max(m.points[0].time, m.points[1].time) >= time - 180) ? { structure: true as const } : {}) };
        }),
      };
    });
}

/** Tvar plánu bez cen, aby šel uložit k přípravě a porovnat s jiným dnem. */
export const planShape = ({ points }: DrawnPlan): string => points.slice(1).map((point, i) =>
  [point.price >= points[i].price ? 'nahoru' : 'dolů', point.near.length ? `na ${point.near.join(' a ')}` : '', point.turn && point.turn !== 'high' && point.turn !== 'low' ? `(${point.turn})` : '', point.structure ? '(tady se láme struktura)' : ''].filter(Boolean).join(' ')).join(', ');

const sideOf = (value: unknown): MentorSide | null => (value === 'long' || value === 'short' ? value : null);

/** Co z rozhovoru vyplynulo jako příprava. Neznámý název a cena mimo graf se zahodí. */
export function readPlanOffer(value: unknown, facts: MentorFacts, near: { high: number; low: number }): PlanOffer | null {
  const data = value as { bias?: unknown; watch?: unknown } | null;
  if (!data || typeof data !== 'object' || !Array.isArray(data.watch) || !facts.session) return null;
  const watch: MentorWatch[] = [], base = { tags: [], since: facts.time, window: facts.session.window };
  for (const item of data.watch.slice(0, 5) as Record<string, unknown>[]) {
    const side = sideOf(item?.side), name = typeof item?.level === 'string' ? item.level.trim().toLowerCase() : '', given = Number(item?.price ?? NaN);
    if (!side) continue;
    const why = typeof item.why === 'string' ? item.why.trim().slice(0, 160) : '';
    const band = facts.bands.find(b => b.name.toLowerCase() === name), level = facts.levels.find(l => !l.side && l.name.toLowerCase() === name);
    let found: MentorWatch | null = null;
    if (band) found = { ...base, id: `band:${band.name}:${side}`, name: band.name, price: round(band.price), side, why, band: true };
    // Pojmenovaný level hlídá mentor jen z jeho strany. Opačný směr (retest po průrazu) je vlastní hladina.
    else if (level) found = levelSide(level) === side ? { ...base, id: level.key, name: level.name, price: level.price, side, why } : { ...base, id: `own:${level.key}:${side}`, name: level.name, price: level.price, side, why, own: true };
    else if (Number.isFinite(given) && given <= near.high && given >= near.low) { const price = Math.round(given * 4) / 4; found = { ...base, id: `own:${price}:${side}`, name: OWN_LEVEL, price, side, why, own: true }; }
    if (found && !watch.some(known => known.id === found!.id)) watch.push(found);
  }
  // „Jsem spíš bullish“ je změna plánu i bez levelu. Jinak by dál platil starý opačný směr.
  const bias = sideOf(data.bias);
  if (!watch.length && !bias) return null;
  return { bias: bias ?? 'neutral', watch };
}

/**
 * Hlídané pásmo ve dvou krocích: dotyk a potom první zlom struktury v čekaném směru.
 * Pásmo VWAP se hýbe, proto se dotyk měří proti jeho dnešní hodnotě, ne proti ceně z přípravy.
 * `touched` vrací čas dřívějšího dotyku podle klíče události.
 */
export function bandEvents(before: MentorFacts, facts: MentorFacts, bar: MentorBar, watch: readonly MentorWatch[], touched: (key: string) => number | undefined = () => undefined): MentorEvent[] {
  const { session } = facts;
  if (!session) return [];
  return watch.filter(w => w.band && w.window === session.window && w.since >= session.start - 60 && w.since < session.end && w.since < facts.time).flatMap(w => {
    const band = facts.bands.find(b => b.name === w.name);
    if (!band) return [];
    const short = w.side === 'short', key = `band:${session.start}:${w.id}`, since = touched(key);
    if (since !== undefined) {
      const shift = facts.trend?.side === w.side ? facts.trend.breaks.find(b => b.time > since) : undefined;
      return shift ? [{ key: `shift:${key}`, tag: 'Změna struktury', time: facts.time, pause: 'zlomila se struktura, na kterou čekáš',
        text: `Po dotyku ${w.name} cena prorazila swing ${mentorPrice(shift.level)}. To je zlom pro ${w.side}, na který jsi čekal. Vstup si vyber sám.` }] : [];
    }
    if (short ? before.price >= band.price || bar.high < band.price : before.price <= band.price || bar.low > band.price) return [];
    return [{ key, tag: 'Tvoje pásmo', time: facts.time, pause: `cena je na ${w.name}`,
      text: `Cena došla na ${w.name} (${mentorPrice(band.price)}). Tady jsi čekal ${w.side}${w.why ? `: „${w.why}“` : '.'}` }];
  });
}
