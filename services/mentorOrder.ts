import { swingBehind, type MentorBar, type MentorFacts, type MentorGap, type MentorSide } from './mentorFacts';

/**
 * Příkaz, který mentor v replayi připraví. Nic nezadává: z návrhu se vyplní Objednávka
 * a odešle ji až Filip. Živého obchodování se to netýká.
 */
export interface OrderOffer { side: MentorSide; entry: number; stop: number; target?: number; /** Co je na cíli, třeba „+2. deviace“. */ aim?: string }

const TICK = 0.25;
/** SL o bod za swingem. Filip ho tam dává nejčastěji do 1,5 bodu. */
const BEHIND = 1;
const snap = (price: number) => Math.round(price / TICK) * TICK;
/** Pod tolika body by SL sebral obyčejný šum a jeden překlep v ceně by nešel poznat. */
const MIN_RISK = 1;

/** Limit na bližší hraně FVG, SL za nejbližším swingem a zároveň za FVG. */
export function gapOrder(facts: MentorFacts, bars: readonly MentorBar[], side: MentorSide, gap: MentorGap, target?: { name: string; price: number }): OrderOffer | undefined {
  const long = side === 'long', dir = long ? 1 : -1, entry = snap(long ? gap.top : gap.bottom), far = long ? gap.bottom : gap.top;
  if ((facts.price - entry) * dir <= 0) return undefined;
  const swing = swingBehind(bars, facts.time, side, far)?.price ?? far;
  const stop = snap((long ? Math.min(swing, far) : Math.max(swing, far)) - dir * BEHIND);
  if ((entry - stop) * dir < MIN_RISK) return undefined;
  const goal = target && (target.price - entry) * dir > 0 ? snap(target.price) : undefined;
  return { side, entry, stop, ...(goal === undefined ? {} : { target: goal, aim: target!.name }) };
}

/** Příkaz od modelu. Projde jen čekající limit, který dává smysl k dnešní ceně, jinak se nenabídne nic. */
export function readOrder(raw: unknown, facts: Pick<MentorFacts, 'price' | 'levels' | 'bands'>, range: { high: number; low: number }): OrderOffer | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { side, entry, stop, target } = raw as Record<string, unknown>;
  const near = (value: unknown): value is number => typeof value === 'number' && value <= range.high && value >= range.low;
  if ((side !== 'long' && side !== 'short') || !near(entry) || !near(stop) || (target != null && !near(target))) return undefined;
  const dir = side === 'long' ? 1 : -1, e = snap(entry), s = snap(stop), t = target == null ? undefined : snap(target as number);
  if ((facts.price - e) * dir <= 0 || (e - s) * dir < MIN_RISK || (t !== undefined && (t - e) * dir <= 0)) return undefined;
  const aim = t === undefined ? undefined : [...facts.bands, ...facts.levels].find(place => Math.abs(place.price - t) <= 1)?.name;
  return { side, entry: e, stop: s, ...(t === undefined ? {} : { target: t }), ...(aim ? { aim } : {}) };
}

/** Platí, dokud se cena od návrhu nedotkla vstupu. Potom už by to byl jiný obchod. */
export const orderWaits = (order: OrderOffer, since: number, bars: readonly MentorBar[], cursor: number): boolean =>
  !bars.some(bar => bar.time > since && bar.time <= cursor && (order.side === 'long' ? bar.low <= order.entry : bar.high >= order.entry));

/** Zadání pro model. Stojí v podkladech, protože otázka má pevný strop. */
export const ORDER_TASK = 'Když ti řeknu, ať vstup připravíš, nebo se na konkrétním vstupu shodneme, přidej klíč order: {"side":"long|short","entry":cena,"stop":cena,"target":cena nebo null}. entry je limit, long pod aktuální cenou, short nad ní. stop patří za poslední swing, target na další deviaci nebo level, pokud jsem neřekl jinak. Appka ho nabídne tlačítkem a zadám ho já, takže nikdy netvrď, že je příkaz zadaný. Jinak order neposílej.';
