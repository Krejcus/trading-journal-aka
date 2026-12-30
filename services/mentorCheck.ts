import { entryGap, swingBehind, type MentorBar, type MentorFacts, type MentorGap, type MentorSide } from './mentorFacts';
import type { OrderOffer } from './mentorOrder';
import { entryNote, mentorPoints, mentorPrice, mentorR, nextBand, type EntryInput, type MentorNote } from './mentorTalk';
import type { MentorBias } from './mentorTraining';

/**
 * Kontrola vstupu ještě před zadáním: sedí na Filipův model, co ho podrží a co zkazí.
 * „Dobrý obchod“ znamená, že sedí na jeho pravidla, ne že vyjde.
 */
export interface Probe { side: MentorSide; entry: number; stop?: number; target?: number; /** Čeká na cenu. */ limit: boolean; /** `drawing` = pozice nakreslená nástrojem, jinak návrh v Objednávce. */ from: 'draft' | 'drawing' }

export interface EntryCheck {
  verdict: 'good' | 'weak' | 'bad'; note: MentorNote; rr: number | null;
  rows: { label: string; ok: boolean }[]; advice: string;
  /** Jedna oprava, která pomůže nejvíc. */
  fix?: { label: string; order: OrderOffer };
  pro: string[]; con: string[];
  /** Tvrdé ne ze dne: opakování, brzda nebo vstup proti plánu. */
  no?: string;
}
export interface CheckInput extends Omit<EntryInput, 'order'> { probe: Probe; bias?: MentorBias }

const TICK = 0.25, snap = (price: number) => Math.round(price / TICK) * TICK;

/** Co mluví pro obchod a co proti. Jen spočítané věci, nejvýš tři na každou stranu. */
export function weigh({ facts, bars, clock, bias, lossAt }: Pick<CheckInput, 'facts' | 'bars' | 'clock' | 'bias' | 'lossAt'>, order: { side: MentorSide; entry: number; stop?: number; target?: number }, note: MentorNote): { pro: string[]; con: string[] } {
  const { side, entry, stop, target } = order, dir = side === 'long' ? 1 : -1, risk = stop === undefined ? null : Math.abs(entry - stop), pro: string[] = [], con: string[] = [];
  const measure = note.measure!, trend = facts.trend?.side === side ? facts.trend : null;
  if (trend?.bounce) pro.push(`odraz od ${trend.bounce.band} v ${clock(trend.bounce.time)}`);
  if (trend && trend.breaks.length > 1) pro.push(`struktura se zlomila ${trend.breaks.length}× tvým směrem`);
  if (facts.trend && facts.trend.side !== side) con.push('poslední zlom struktury šel proti tobě');
  const against = side === 'long' ? 'short' : 'long';
  if (bias === side) pro.push('sedí to na tvou přípravu');
  if (bias === against) con.push(`v přípravě jsi čekal ${against}`);
  if (risk) {
    const wall = facts.levels.filter(l => (l.price - entry) * dir > 2).sort((a, b) => (a.price - b.price) * dir)[0];
    if (wall && (wall.price - entry) * dir < risk * 1.5 && (target === undefined || (target - wall.price) * dir > 2)) con.push(`${wall.name} je v cestě už po ${mentorR(Math.round(((wall.price - entry) * dir / risk) * 10) / 10).replace('+', '')}`);
    if (target !== undefined) {
      const rr = Math.abs(target - entry) / risk;
      if (rr >= 2) pro.push(`cíl je ${mentorR(Math.round(rr * 10) / 10).replace('+', '')} daleko`); else if (rr < 1.5) con.push(`cíl dá jen ${mentorR(Math.round(rr * 10) / 10).replace('+', '')}`);
    }
    if (risk > facts.pace * 4) con.push(`SL je široký, ${mentorPoints(risk)}`);
  }
  if (!facts.window) con.push('jsi mimo svoje okno');
  if (measure.loss !== null && measure.loss <= 15 && lossAt !== undefined) con.push(`před ${measure.loss} min byla ztráta`);
  return { pro: pro.slice(0, 3), con: con.slice(0, 3) };
}

export function checkEntryIdea(input: CheckInput): EntryCheck {
  const { facts, bars, probe, bias } = input, { side, entry, stop, target } = probe, dir = side === 'long' ? 1 : -1;
  const note = entryNote({ ...input, prep: bias, order: { id: 'probe', side, entry, stop, target, limit: probe.limit } }), measure = note.measure!;
  const trend = facts.trend?.side === side ? facts.trend : undefined;
  const swing = swingBehind(bars, facts.time, side, entry), behind = stop !== undefined && measure.objection !== 'sl' && (measure.stop === null ? !swing || (swing.price - stop) * dir > 0 : measure.stop > 0);
  const inGap = measure.fvg !== 'none', aimed = measure.target !== 'none';
  const structure = measure.breaks > 0;
  const rows = [
    { label: inGap ? `${probe.limit ? 'Limit' : 'Vstup'} v 1m FVG` : 'Vstup není v 1m FVG', ok: inGap },
    { label: stop === undefined ? 'Chybí SL' : behind ? 'SL za swingem' : 'SL je před swingem', ok: behind },
    { label: target === undefined ? 'Chybí TP' : aimed ? 'TP na levelu nebo deviaci' : 'TP nemá úroveň', ok: aimed },
  ];
  const verdict = !structure || !inGap && !behind || note.topic === 'against' || note.topic === 'early' ? 'bad' : rows.every(row => row.ok) && note.plan ? 'good' : 'weak';
  const { pro, con } = weigh(input, probe, note);

  // Oprava: vstup, potom SL, potom TP. Celek musí pořád dávat obchod.
  const stopFor = (from: number, gap?: MentorGap) => {
    const far = gap ? side === 'long' ? gap.bottom : gap.top : from, pivot = swingBehind(bars, facts.time, side, far)?.price ?? far;
    return snap((side === 'long' ? Math.min(pivot, far) : Math.max(pivot, far)) - dir);
  };
  const goalFor = (from: number, at: number) => nextBand(facts, side, from, Math.max(2, Math.abs(from - at)))?.price ?? facts.levels.filter(l => (l.price - from) * dir >= Math.abs(from - at)).sort((a, b) => (a.price - b.price) * dir)[0]?.price;
  const gap = trend?.gap, edge = gap && snap(side === 'long' ? gap.top : gap.bottom);
  const valid = (order: OrderOffer) => (order.entry - order.stop) * dir >= 1 && (facts.price - order.entry) * dir > 0 && (order.target === undefined || (order.target - order.entry) * dir > 0);
  let fix: EntryCheck['fix'];
  const offer = (label: string, e: number, s: number, t: number | undefined) => { const order: OrderOffer = { side, entry: e, stop: s, ...(t === undefined ? {} : { target: snap(t) }) }; if (!fix && valid(order)) fix = { label, order }; };
  if (!inGap && edge !== undefined) offer('Posunout limit na FVG', edge, stopFor(edge, gap), target ?? goalFor(edge, stopFor(edge, gap)));
  if (!behind) { const s = stopFor(entry, inGap ? entryGap(bars, facts.time, { side, entry, limit: probe.limit }, undefined, trend)?.gap : undefined); offer(side === 'long' ? 'Dát SL pod swing' : 'Dát SL nad swing', entry, s, target); }
  if (!aimed && stop !== undefined) { const t = goalFor(entry, stop); if (t !== undefined) offer('Dát TP na level', entry, stop, t); }

  const advice = note.topic === 'against' || note.topic === 'early' || !structure ? note.lead
    : !inGap ? edge !== undefined ? `Počkal bych na hranu 1m FVG ${mentorPrice(edge)}, tady bys honil cenu.` : 'Čerstvou 1m FVG tu nevidím. Počkal bych, až vznikne.'
      : !behind ? stop === undefined ? 'Dej si SL hned se vstupem, patří za poslední swing.' : 'SL sebere obyčejný knot. Patří za poslední swing.'
        : !aimed ? target === undefined ? 'Vyber cíl dřív, než to zadáš.' : 'Na TP nic není. Dal bych ho na nejbližší deviaci nebo level.'
          : con.length ? `Sedí to. Nejspíš to zkazí, že ${con[0]}.` : 'Sedí to na tvůj model, za mě v pořádku.';
  return { verdict, note, rr: measure.rr, rows, advice, fix, pro, con };
}

export const VERDICT = { good: 'Dobrý obchod', weak: 'Slabší obchod', bad: 'Špatný obchod' } as const;
/** S připojeným mentorem box jen měří. Jestli obchod vzít, říká on, aby vedle sebe nestály dva názory. */
export const FIT = { good: 'Sedí na tvůj model', weak: 'Sedí jen napůl', bad: 'Nesedí na tvůj model' } as const;
export const checkTitle = ({ verdict, no }: Pick<EntryCheck, 'verdict' | 'no'>, linked: boolean): string => (no ? 'Tohle bych nebral' : (linked ? FIT : VERDICT)[verdict]);
/** Kontrola vstupu jednou větou tam, kde na celý box není místo. */
export const checkLine = ({ result, linked = false }: { result: Pick<EntryCheck, 'verdict' | 'advice' | 'con' | 'no'>; linked?: boolean }): string =>
  `${checkTitle(result, linked)}. ${checkAdvice(result, linked)}`.trim();
/** Když vstup sedí, má poslední slovo mentor. Box připomene jen to, co mluví proti. */
export const checkAdvice = ({ verdict, advice, con, no }: Pick<EntryCheck, 'verdict' | 'advice' | 'con' | 'no'>, linked: boolean): string => no ?? (!linked || verdict !== 'good' ? advice : con.length ? `Proti: ${con[0]}.` : '');
