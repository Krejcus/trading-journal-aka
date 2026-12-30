import { newYorkSessionHour } from './sessionCalendar';
import type { MentorSide } from './mentorFacts';
import { mentorPrice, mentorR, type MentorClock, type MentorEvent } from './mentorTalk';
import type { MentorBias, MentorPrep, MentorSource } from './mentorTraining';
import { VERDICT_WORD, type Verdict } from './mentorVerdict';

/**
 * Lístek dne: co si Filip naplánoval, co dnes zkusil a jak to dopadlo. Skládá se z toho, co už je
 * uložené v session, a jde k mentorovi s každou zprávou. Nic po kurzoru v něm není.
 */
export interface DayTrade { id: string; side: MentorSide; time: number; exit: number; entry: number; risk: number; r: number; verdict?: Verdict; /** Co Filip ke vstupu napsal. */ said?: string }
export interface MentorDay { plans: MentorPrep[]; trades: DayTrade[]; /** Obchody, které skončily celým stopem. */ stops: DayTrade[] }

/** Vstup s poplatky a skluzem vyjde na stopu kolem −1 R, posunutý SL na méně. */
export const FULL_STOP = -0.8;
const FAILED = -0.5;
/** Po kolika plných stopech mentor pro dnešek skončí a kolikátý marný pokus ze stejného místa už nebere. */
export const BRAKE_AFTER = 2;

const dayOf = (time: number) => newYorkSessionHour(time).day;
const round = (value: number) => Math.round(value * 100) / 100;

export function readDay({ mentor = [], closedTrades = [], positions }: Pick<MentorSource, 'mentor' | 'closedTrades' | 'positions'>, cursor: number): MentorDay {
  const today = dayOf(cursor), running = new Set(positions?.map(position => position.positionId)), found = new Map<string, DayTrade & { pnl: number; money: number }>();
  for (const trade of closedTrades) {
    const id = trade.positionId, stop = trade.initialStopLoss ?? trade.stopLoss;
    if (!id || running.has(id) || trade.exitTime === undefined || trade.exitTime > cursor || dayOf(trade.entryTime) !== today || trade.entryPrice === undefined || stop === undefined || !trade.riskAmount) continue;
    const old = found.get(id), pnl = (old?.pnl ?? 0) + trade.pnl, money = (old?.money ?? 0) + trade.riskAmount;
    found.set(id, { id, side: trade.direction === 'Short' ? 'short' : 'long', time: trade.entryTime, exit: Math.max(old?.exit ?? 0, trade.exitTime), entry: trade.entryPrice, risk: Math.abs(trade.entryPrice - stop), pnl, money, r: pnl / money });
  }
  const plans = new Map<string, MentorPrep>();
  for (const record of mentor) {
    if (record.time > cursor) continue;
    if (record.kind === 'prep' && record.day === today) { const old = plans.get(record.session); if (!old || record.at >= old.at) plans.set(record.session, record); }
    const trade = 'orderId' in record && record.orderId ? found.get(record.orderId) : undefined;
    if (trade && record.kind === 'verdict') trade.verdict = record.verdict;
    if (trade && record.kind === 'answer') trade.said = record.text.slice(0, 200);
  }
  const trades = [...found.values()].map(({ pnl: _pnl, money: _money, ...trade }) => trade).sort((a, b) => a.time - b.time);
  return { plans: [...plans.values()].filter(plan => !plan.skipped).sort((a, b) => a.time - b.time), trades, stops: trades.filter(trade => trade.r <= FULL_STOP) };
}

/** Dnešní marné pokusy stejným směrem ze stejného místa. Místo je široké podle SL, nejvýš čtyři běžné minuty. */
export const sameSpot = (day: Pick<MentorDay, 'trades'>, order: { side: MentorSide; entry: number }, pace: number): DayTrade[] =>
  day.trades.filter(trade => trade.side === order.side && trade.r <= FAILED && Math.abs(trade.entry - order.entry) <= Math.min(trade.risk * 2, pace * 4));

const NTH = ['', 'První', 'Druhý', 'Třetí', 'Čtvrtý', 'Pátý', 'Šestý'];
export const brakeText = ({ stops }: MentorDay, clock: MentorClock): string | null => (stops.length < BRAKE_AFTER ? null
  : `Dnes už máš ${['dva plné stopy', 'tři plné stopy', 'čtyři plné stopy'][stops.length - 2] ?? `${stops.length} plných stopů`} (${stops.map(stop => clock(stop.exit)).join(', ')}), pro mě den skončil.`);

/**
 * Tvrdé ne, o kterém model nerozhoduje: potřetí ze stejného místa, po dvou plných stopech, nebo proti plánu.
 * Model umí takový vstup rozumně obhájit, a právě proto to hlídá kód.
 */
export function hardNo(day: MentorDay, order: { side: MentorSide; entry: number }, { pace, bias, clock }: { pace: number; bias?: MentorBias; clock: MentorClock }): string | null {
  const tries = sameSpot(day, order, pace), brake = brakeText(day, clock);
  if (tries.length >= BRAKE_AFTER) {
    return `${NTH[tries.length + 1] ?? `${tries.length + 1}.`} ${order.side} ze stejného místa. ${tries.length === 2 ? 'Oba předchozí skončily' : 'Předchozí skončily'} ve ztrátě (${tries.map(trade => `${clock(trade.time)} ${mentorR(round(trade.r))}`).join(', ')}). Vykašli se na to.`;
  }
  if (brake) return `${brake} Další vstup už bych nedal.`;
  if (bias && bias !== 'neutral' && bias !== order.side) return `V plánu máš ${bias}y a tohle je ${order.side}. Jestli se změnilo, co čekáš, napiš mi proč, jinak to nech být.`;
  return null;
}

/** Hlídání si Filip vyžádal, takže se ozve vždycky. Vstup k němu ale v otevřené pozici ani proti tvrdému ne nenabídne. */
export function holdOffer(event: MentorEvent, day: MentorDay, opened: boolean, context: Parameters<typeof hardNo>[2]): { event: MentorEvent; refused: boolean } {
  if (!event.offers) return { event, refused: false };
  const no = opened ? null : hardNo(day, event.offers, context);
  if (!opened && !no) return { event, refused: false };
  const { text, story } = event.offers;
  return { event: { ...event, text: `${text} ${no ?? 'Máš otevřenou pozici, takže nový vstup nenabízím, napřed vyřeš ji.'}`, story, order: undefined, weigh: undefined }, refused: !!no };
}

/** Lístek pro model. */
export function dayData(day: MentorDay, clock: MentorClock, pace: number) {
  const { plans, trades, stops } = day;
  if (!plans.length && !trades.length) return undefined;
  return {
    plan: plans.length ? plans.map(plan => ({ okno: plan.session, cekam: plan.bias, hlidame: plan.watch.map(watch => [watch.name, mentorPrice(watch.price), watch.side, watch.why]) })) : undefined,
    obchody: trades.map(trade => ({ od: clock(trade.time), do: clock(trade.exit), smer: trade.side, vstup: trade.entry, r: round(trade.r), rekl_jsi: trade.verdict && VERDICT_WORD[trade.verdict], filip: trade.said, pokus: sameSpot({ trades: trades.filter(old => old.time < trade.time) }, trade, pace).length + 1 })),
    plne_stopy: stops.length, brzda: brakeText(day, clock) ?? undefined,
  };
}
export const DAY_TASK = 'den je lístek dneška: plán, obchody s výsledkem v R, pokus = kolikátý stejným směrem ze stejného místa. Vycházej z něj a odkazuj se na něj.';
