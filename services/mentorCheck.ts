import { entryGap, readMentorContext, swingBehind, windowAt, type MentorBar, type MentorFacts, type MentorGap, type MentorSide, type MentorWindow } from './mentorFacts';
import type { MeasuredEntry } from './mentorLearning';
import type { OrderOffer } from './mentorOrder';
import { entryNote, mentorPoints, mentorPrice, mentorR, nextBand, type EntryInput, type MentorNote } from './mentorTalk';
import type { MentorBias, MentorSource } from './mentorTraining';

/**
 * Kontrola vstupu ještě před zadáním: sedí na Filipův model, co ho podrží a co zkazí, a jak dopadly
 * podobné obchody ve všech backtestech. „Dobrý obchod“ znamená, že sedí na jeho pravidla, ne že vyjde.
 */
export interface Probe { side: MentorSide; entry: number; stop?: number; target?: number; /** Čeká na cenu. */ limit: boolean; /** `drawing` = pozice nakreslená nástrojem, jinak návrh v Objednávce. */ from: 'draft' | 'drawing' }

/** Uzavřený obchod z kteréhokoli backtestu, spojený přes pozici. */
export interface PastTrade {
  id: string; root: string; side: MentorSide; window: MentorWindow | null; time: number; exit: number;
  entry: number; exitPrice: number; stop?: number; target?: number; r: number;
}

/** Obchody se známým rizikem. Kopie backtestu nese stejné obchody, počítají se jednou. */
export function pastTrades(sources: readonly MentorSource[]): PastTrade[] {
  const found = new Map<string, PastTrade & { pnl: number; risk: number }>();
  const replayed = new Set(sources.flatMap(source => (source.mentor ?? []).flatMap(record => (record.kind === 'entry' && record.replayed ? [record.orderId] : []))));
  for (const source of sources) {
    const running = new Set(source.positions?.map(position => position.positionId)), own = new Map<string, PastTrade & { pnl: number; risk: number }>();
    for (const trade of source.closedTrades ?? []) {
      const id = trade.positionId ?? trade.id;
      if (!id || running.has(trade.positionId) || replayed.has(id) || !trade.riskAmount || trade.entryPrice === undefined || trade.exitPrice === undefined || trade.exitTime === undefined) continue;
      const old = own.get(id), pnl = (old?.pnl ?? 0) + trade.pnl, risk = (old?.risk ?? 0) + trade.riskAmount;
      own.set(id, {
        id, root: trade.instrument ?? 'MNQ', side: trade.direction === 'Short' ? 'short' : 'long', window: windowAt(trade.entryTime), time: trade.entryTime, exit: Math.max(old?.exit ?? 0, trade.exitTime),
        entry: old?.entry ?? trade.entryPrice, exitPrice: trade.exitPrice, stop: trade.initialStopLoss ?? trade.stopLoss, target: trade.initialTakeProfit ?? trade.takeProfit, pnl, risk, r: pnl / risk,
      });
    }
    own.forEach(trade => found.set(`${trade.time}:${trade.side}:${trade.entry}`, trade));
  }
  return [...found.values()].filter(trade => Number.isFinite(trade.r)).map(({ pnl: _pnl, risk: _risk, ...trade }) => trade).sort((a, b) => a.time - b.time);
}

const MONTH = 30 * 86_400;
/** Dny těsně před námi by prozradily, co trh udělá. Vzdálené období ukázat jde. */
const known = (trade: PastTrade, cursor: number) => trade.exit <= cursor || trade.time > cursor + MONTH;

export interface Alike { n: number; won: number; r: number; /** Podle čeho jsou podobné. */ what: string; examples: PastTrade[] }
/** Od kolika obchodů má průměr váhu. */
export const SMALL = 20;
const ENOUGH = 5;

/** Svíčky do obrázku starého obchodu. Co je v replayi teprve před kurzorem, obrázek neprozradí. */
export const seenBars = <T extends { time: number }>(bars: readonly T[], trade: Pick<PastTrade, 'time'>, cursor: number): T[] =>
  trade.time > cursor + MONTH ? [...bars] : bars.filter(bar => bar.time + 60 <= cursor);

export function alikeTrades(trades: readonly PastTrade[], entries: readonly MeasuredEntry[], probe: Pick<Probe, 'side'>, measure: Pick<MeasuredEntry['measure'], 'window' | 'fvg'>, cursor: number): Alike {
  const open = trades.filter(trade => known(trade, cursor) && trade.side === probe.side);
  const fvg = new Map(entries.map(entry => [entry.id, entry.measure.fvg]));
  const place = measure.window === 'london' ? ' v Londýně' : measure.window === 'ny' ? ' v New Yorku' : ' mimo okno', name = probe.side === 'long' ? 'longy' : 'shorty';
  const same = open.filter(trade => trade.window === measure.window);
  const exact = measure.fvg === 'none' ? [] : same.filter(trade => { const known = fvg.get(trade.id); return known !== undefined && known !== 'none'; });
  // Přesnější skupina má přednost, jakmile má aspoň pár obchodů.
  const [list, what] = exact.length >= ENOUGH ? [exact, `${name}${place} z 1m FVG`] : [same, `${name}${place}`];
  const latest = [...list].reverse(), wins = latest.filter(trade => trade.r > 0).slice(0, 2), losses = latest.filter(trade => trade.r <= 0).slice(0, 2);
  return { n: list.length, won: list.filter(trade => trade.r > 0).length, r: list.length ? list.reduce((sum, trade) => sum + trade.r, 0) / list.length : 0, what, examples: [...wins, ...losses] };
}
export const alikeText = ({ n, won, r, what }: Alike): string => (n ? `Tvoje ${what}: ${won} z ${n} v zisku, průměr ${mentorR(Math.round(r * 10) / 10)}.${n < SMALL ? ' Malý vzorek.' : ''}` : `Na ${what} zatím nemám žádný tvůj obchod.`);

export interface EntryCheck {
  verdict: 'good' | 'weak' | 'bad'; note: MentorNote; rr: number | null;
  rows: { label: string; ok: boolean }[]; advice: string;
  /** Jedna oprava, která pomůže nejvíc. */
  fix?: { label: string; order: OrderOffer };
  pro: string[]; con: string[]; alike: Alike;
}
export interface CheckInput extends Omit<EntryInput, 'order'> { probe: Probe; trades: readonly PastTrade[]; entries: readonly MeasuredEntry[]; bias?: MentorBias; now: number }

const TICK = 0.25, snap = (price: number) => Math.round(price / TICK) * TICK;

/** Co mluví pro obchod a co proti. Jen spočítané věci, nejvýš tři na každou stranu. */
export function weigh({ facts, bars, clock, bias, lossAt }: Pick<CheckInput, 'facts' | 'bars' | 'clock' | 'bias' | 'lossAt'>, order: { side: MentorSide; entry: number; stop?: number; target?: number }, note: MentorNote): { pro: string[]; con: string[] } {
  const { side, entry, stop, target } = order, dir = side === 'long' ? 1 : -1, risk = stop === undefined ? null : Math.abs(entry - stop), pro: string[] = [], con: string[] = [];
  const measure = note.measure!, trend = facts.trend?.side === side ? facts.trend : null;
  if (trend?.bounce) pro.push(`odraz od ${trend.bounce.band} v ${clock(trend.bounce.time)}`);
  if (trend && trend.breaks.length > 1) pro.push(`struktura se zlomila ${trend.breaks.length}× tvým směrem`);
  if (facts.trend && facts.trend.side !== side) con.push('poslední zlom struktury šel proti tobě');
  const wide = readMentorContext(bars, facts.time, facts).structure.m15, against = side === 'long' ? 'short' : 'long';
  if (wide === side) pro.push('15m struktura jde stejným směrem');
  if (wide === against) con.push('15m struktura jde proti');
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
  const { facts, bars, probe, trades, entries, now, bias } = input, { side, entry, stop, target } = probe, dir = side === 'long' ? 1 : -1;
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
  return { verdict, note, rr: measure.rr, rows, advice, fix, pro, con, alike: alikeTrades(trades, entries, probe, measure, now) };
}

export const VERDICT = { good: 'Dobrý obchod', weak: 'Slabší obchod', bad: 'Špatný obchod' } as const;
/** S připojeným mentorem box jen měří. Jestli obchod vzít, říká on, aby vedle sebe nestály dva názory. */
export const FIT = { good: 'Sedí na tvůj model', weak: 'Sedí jen napůl', bad: 'Nesedí na tvůj model' } as const;
export const checkTitle = (verdict: EntryCheck['verdict'], linked: boolean): string => (linked ? FIT : VERDICT)[verdict];
/** Kontrola vstupu jednou větou tam, kde na celý box není místo. */
export const checkLine = ({ result, linked = false }: { result: Pick<EntryCheck, 'verdict' | 'advice' | 'alike' | 'con'>; linked?: boolean }): string =>
  `${checkTitle(result.verdict, linked)}${result.alike.n ? `, ${result.alike.won} z ${result.alike.n} v zisku` : ''}. ${checkAdvice(result, linked)}`.trim();
/** Když vstup sedí, má poslední slovo mentor. Box připomene jen to, co mluví proti. */
export const checkAdvice = ({ verdict, advice, con }: Pick<EntryCheck, 'verdict' | 'advice' | 'con'>, linked: boolean): string => (!linked || verdict !== 'good' ? advice : con.length ? `Proti: ${con[0]}.` : '');
