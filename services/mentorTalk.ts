import { mentorDone, mentorSetupKey, type MentorBar, type MentorFacts, type MentorLevel, type MentorSetup, type MentorSide } from './mentorFacts';

/**
 * Co mentor říká a kreslí. Všechno je složené z `mentorFacts`, bez modelu: když tu něco není,
 * mentor to neví a radši se zeptá. Texty jsou prosté řetězce, aby šly uložit do deníku kroků.
 */
export interface GhostBar { time: number; open: number; close: number; high: number; low: number; label?: string; below?: boolean }
/** Kresba mentora. `step` = pořadí v příběhu, kreslí se postupně. */
export interface InkMark {
  id: string; kind: 'zone' | 'candle' | 'line' | 'gap' | 'ghost';
  from: number; to: number; top: number; bottom: number;
  label?: string; step?: number; ghosts?: GhostBar[]; up?: boolean;
}
export interface InkStory { from: number; to: number; marks: InkMark[] }

export type MentorTopic = 'scenario' | 'revenge' | 'no-setup' | 'against' | 'early' | 'sl-none' | 'sl' | 'tp-none' | 'tp-far' | 'tp-early' | 'tp-open' | 'valid';
export interface MentorNote extends InkStory {
  id: string; time: number; price: number; topic: MentorTopic; side: MentorSide;
  title: string; lead: string;
  steps?: { label: string; ok: boolean; at?: string; step?: number }[];
  ladder?: { entry: number; stop?: number; target?: number; near?: MentorLevel };
  question: string; quick: string[];
  /** Mentor čeká na odpověď (smí kvůli ní zastavit replay). */
  asks: boolean;
  recalled?: string;
  /** Původní otázka, když se mentor napřed odkazuje na minulou odpověď. */
  fresh?: { question: string; quick: string[] };
  orderId?: string; plan?: boolean;
}
export interface MentorAnswer {
  id: string; topic: MentorTopic; side: MentorSide; text: string;
  marketTime: number; recordedAt: number;
  /** Kolikrát Filip řekl, že to platí. */
  used: number;
  /** Výsledky obchodů s tímhle důvodem: id obchodu → R. */
  results?: Record<string, number>;
}
export interface MentorOrder { id: string; side: MentorSide; entry: number; stop?: number; target?: number }

export const MENTOR_TOPICS: Record<MentorTopic, string> = {
  scenario: 'Vstup u levelu', revenge: 'Vstup hned po ztrátě', 'no-setup': 'Vstup bez deviace', against: 'Vstup proti deviaci',
  early: 'Vstup před potvrzením', 'sl-none': 'Vstup bez SL', sl: 'SL před extrémem deviace', 'tp-none': 'Vstup bez TP',
  'tp-far': 'TP za nejbližší úrovní', 'tp-early': 'TP před nejbližší úrovní', 'tp-open': 'TP bez úrovně', valid: 'Validní vstup',
};
export const REVENGE_SECONDS = 180;

export const mentorPrice = (price: number) => price.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const mentorPoints = (value: number) => {
  const points = Math.round(value * 4) / 4;
  const text = points.toLocaleString('cs-CZ', { maximumFractionDigits: 2 });
  return `${text} ${points % 1 ? 'bodu' : points === 1 ? 'bod' : points >= 2 && points <= 4 ? 'body' : 'bodů'}`;
};
export const mentorR = (r: number) => `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toLocaleString('cs-CZ', { minimumFractionDigits: 1, maximumFractionDigits: 2 })} R`;
export type MentorClock = (time: number) => string;
export const mentorClock = (timeZone: string): MentorClock => {
  const format = new Intl.DateTimeFormat('cs-CZ', { hour: '2-digit', minute: '2-digit', timeZone });
  return time => format.format(time * 1000);
};
const upper = (text: string) => text[0].toUpperCase() + text.slice(1);
const sideName = (side: MentorSide) => (side === 'long' ? 'long' : 'short');

const barAt = (bars: readonly MentorBar[], time: number) => {
  for (let i = bars.length - 1; i >= 0 && bars[i].time >= time; i -= 1) if (bars[i].time === time) return bars[i];
  return null;
};

/** Kroky setupu do grafu: deviace, návrat, struktura, FVG. Jen to, co se už stalo. */
export function setupStory(setup: MentorSetup, bars: readonly MentorBar[], now: number): InkStory {
  const marks: InkMark[] = [{
    id: 'level', kind: 'line', from: setup.sweep.time - 14 * 60, to: Math.max(setup.back?.time ?? now, setup.sweep.time + 6 * 60),
    top: setup.level.price, bottom: setup.level.price, label: setup.level.name,
  }];
  const candle = (time: number, label: string, step: number) => {
    const bar = barAt(bars, time);
    if (!bar) return;
    // Dva kroky na jedné svíčce mají jeden kroužek.
    const same = marks.find(m => m.kind === 'candle' && m.from === time);
    if (same) same.label += `, ${label}`;
    else marks.push({ id: `s${step}`, kind: 'candle', from: time, to: time, top: bar.high, bottom: bar.low, label, step });
  };
  candle(setup.extreme.time, '1 deviace', 1);
  if (setup.back) candle(setup.back.time, '2 návrat', 2);
  if (setup.shift) candle(setup.shift.time, '3 struktura', 3);
  if (setup.gap) marks.push({
    id: 'gap', kind: 'zone', from: setup.gap.middle, to: Math.max(now, setup.gap.closedAt) + 3 * 60, top: setup.gap.top, bottom: setup.gap.bottom,
    label: setup.touch ? `4 zpět do ${setup.gap.minutes}m FVG` : `4 sem se má vrátit`, step: 4,
  });
  return { from: setup.sweep.time - 16 * 60, to: now + 8 * 60, marks };
}

export const setupSteps = (setup: MentorSetup, clock: MentorClock): NonNullable<MentorNote['steps']> => {
  const row = (label: string, time: number | undefined, step: number) => ({ label, ok: time !== undefined, at: time === undefined ? undefined : clock(time), step: time === undefined ? undefined : step });
  return [
    row(`Deviace ${setup.level.name}${setup.attempt > 1 ? ` (${setup.attempt}. pokus)` : ''}`, setup.extreme.time, 1),
    row(`Close zpět ${setup.side === 'long' ? 'nad' : 'pod'} level`, setup.back?.time, 2),
    row('Změna struktury na 1m', setup.shift?.time, 3),
    { ...row(`Návrat do ${setup.gap ? `${setup.gap.minutes}m ` : ''}FVG`, setup.touch?.time, 4), step: setup.gap ? 4 : undefined },
  ];
};

/** Poslední odpověď na stejnou otázku. Druhá stejná otázka se už neptá od nuly. */
export const recallAnswer = (answers: readonly MentorAnswer[], topic: MentorTopic, side: MentorSide): MentorAnswer | undefined => {
  const same = answers.filter(a => a.topic === topic);
  return same.findLast(a => a.side === side) ?? same.at(-1);
};
export const answerResults = (answer: MentorAnswer): string => {
  const results = Object.values(answer.results ?? {});
  if (!results.length) return '';
  const total = results.reduce((sum, r) => sum + r, 0);
  return `${results.length} ${results.length === 1 ? 'obchod' : results.length < 5 ? 'obchody' : 'obchodů'}, ${mentorR(total)}`;
};
export const RECALL_SAME = 'Ano, platí to';
export const RECALL_OTHER = 'Tentokrát je to jinak';

const withRecall = (note: MentorNote, answers: readonly MentorAnswer[]): MentorNote => {
  if (!note.asks) return note;
  const before = recallAnswer(answers, note.topic, note.side);
  if (!before) return note;
  const results = answerResults(before);
  return {
    ...note, recalled: before.id, fresh: { question: note.question, quick: note.quick }, asks: false, quick: [RECALL_SAME, RECALL_OTHER],
    question: `Minule jsi k tomu řekl: „${before.text}“${results ? ` (${results}).` : '.'} Platí to i teď?`,
  };
};

/** Karta u vstupu: co je splněné, co se mi nezdá a jedna otázka. */
export function entryNote({ facts, bars, order, clock, answers, lossAt }: {
  facts: MentorFacts; bars: readonly MentorBar[]; order: MentorOrder; clock: MentorClock; answers: readonly MentorAnswer[]; lossAt?: number;
}): MentorNote {
  const { side, entry, stop, target } = order;
  const long = side === 'long', dir = long ? 1 : -1, S = sideName(side);
  const mine = facts.setups.filter(s => s.side === side && s.window === (facts.window ?? facts.focus?.window));
  const setup = mine.reduce<MentorSetup | undefined>((best, s) => (!best || mentorDone(s) > mentorDone(best)
    || (mentorDone(s) === mentorDone(best) && s.sweep.time > best.sweep.time) ? s : best), undefined);
  const opposite = setup ? undefined : facts.focus && facts.focus.side !== side ? facts.focus : undefined;
  const done = setup ? mentorDone(setup) : 0;
  const stopShort = !!setup && stop !== undefined && (long ? stop >= setup.extreme.price : stop <= setup.extreme.price);
  const plan = !!setup && done === 5 && facts.window !== null && stop !== undefined && !stopShort;

  const title = opposite ? `${upper(S)} proti deviaci`
    : !setup ? `${upper(S)} bez deviace`
      : !facts.window ? `${upper(S)} mimo okno`
        : !setup.back || !setup.shift ? `Předčasný ${S}`
          : done < 5 ? `${upper(S)} dává smysl, ale je brzy` : `Validní ${S}`;
  const lead = opposite ? `Deviace ${opposite.level.name} ukazuje na ${sideName(opposite.side)}. Tenhle vstup jde proti ní.`
    : !setup ? facts.window ? 'V tomhle okně zatím nikdo nesebral level, od kterého by šel tvůj setup.' : 'Jsi mimo okno Londýna i New Yorku a žádný setup neběží.'
      : `${upper(setup.level.name)} sebrali o ${mentorPoints(setup.extreme.depth)}${!setup.back ? ', ale cena se closem ještě nevrátila zpět.'
        : !setup.shift ? ' a cena je zpět, struktura na 1m se ale ještě nezměnila.'
          : done < 5 ? ` a struktura se změnila. Chybí ${setup.gap ? 'návrat do FVG' : 'FVG'}.` : ' a struktura se změnila. Všechny kroky máš za sebou.'}`;

  const ahead = facts.levels.filter(l => (l.price - entry) * dir > 2).sort((a, b) => (a.price - b.price) * dir);
  const near = ahead[0];
  const hit = target === undefined ? undefined : ahead.find(l => Math.abs(l.price - target) <= 3);
  let topic: MentorTopic = 'valid', question = 'Vidíš na tom ještě něco, co já ne?', quick: string[] = [];
  if (lossAt !== undefined && facts.time - lossAt <= REVENGE_SECONDS) {
    topic = 'revenge';
    question = `Poslední ztráta skončila v ${clock(lossAt)}. Je tohle nový setup, nebo si to chceš vzít zpátky?`;
    quick = ['Nový setup', 'Chci to vzít zpátky'];
  } else if (opposite) {
    topic = 'against'; question = `Proč jdeš proti deviaci ${opposite.level.name}?`; quick = ['Čekám pokračování', 'Nevšiml jsem si jí'];
  } else if (!setup) {
    topic = 'no-setup'; question = 'Co tě do toho vstupu vedlo?'; quick = ['Reakce na VWAP', 'Pokračování trendu'];
  } else if (!setup.back || !setup.shift) {
    topic = 'early';
    question = setup.back ? 'Proč nečekáš na změnu struktury na 1m?' : `Proč nečekáš na close zpět ${long ? 'nad' : 'pod'} ${setup.level.name}?`;
    quick = ['Bál jsem se, že mi uteče', 'Vidím silnou reakci'];
  } else if (stop === undefined) {
    topic = 'sl-none'; question = 'Nemáš SL. Kde ti obchod přestane dávat smysl?';
  } else if (stopShort) {
    topic = 'sl'; question = 'Proč SL není až za extrémem deviace?'; quick = ['Chci menší riziko', 'Je za swingem na 1m'];
  } else if (target === undefined) {
    topic = 'tp-none'; question = 'Nemáš TP. Kde bys bral zisk a proč?';
  } else if (near && (target - near.price) * dir > 3) {
    topic = 'tp-far'; question = `Proč TP až ${hit ? `na ${hit.name}` : `na ${mentorPrice(target)}`}, a ne na nejbližší úrovni ${near.name}?`;
    quick = ['Chci aspoň 2 R', 'Čekám průraz úrovně'];
  } else if (near && (near.price - target) * dir > 3) {
    topic = 'tp-early'; question = `TP máš ještě před úrovní ${near.name}. Bereš jistotu dřív, nebo tam vidíš odpor?`;
    quick = ['Beru jistotu', 'Vidím tam odpor'];
  } else if (!near) { topic = 'tp-open'; question = `${long ? 'Nad' : 'Pod'} tebou nevidím žádnou úroveň. Na co TP míří?`; }

  const story = setup ? setupStory(setup, bars, facts.time)
    : opposite ? setupStory(opposite, bars, facts.time) : { from: facts.time - 40 * 60, to: facts.time + 8 * 60, marks: [] };
  const last = Math.max(0, ...story.marks.map(m => m.step ?? 0)) + 1;
  if (near && target !== undefined && (topic === 'tp-far' || topic === 'tp-early')) {
    story.marks.push({ id: 'near', kind: 'line', from: facts.time - 17 * 60, to: facts.time + 6 * 60, top: near.price, bottom: near.price, label: near.name, step: last });
    if (topic === 'tp-far') story.marks.push({
      id: 'far', kind: 'gap', from: facts.time - 2 * 60, to: facts.time - 2 * 60, top: Math.max(target, near.price), bottom: Math.min(target, near.price),
      label: `o ${mentorPoints(Math.abs(target - near.price))} dál`, step: last,
    });
  }
  if (stopShort && setup) {
    const price = setup.extreme.price - dir;
    story.marks.push({ id: 'stop', kind: 'line', from: setup.extreme.time + 3 * 60, to: facts.time, top: price, bottom: price, label: 'SL patří sem', step: last });
  }
  const steps = setup ? setupSteps(setup, clock) : undefined;
  if (steps) steps.push({ label: 'SL za extrémem deviace', ok: stop !== undefined && !stopShort, at: 'ano', step: stopShort ? last : undefined });
  return withRecall({
    ...story, id: `entry:${order.id}`, orderId: order.id, time: facts.time, price: entry, side, topic, title, lead, steps, question, quick, plan,
    ladder: { entry, stop, target, near }, asks: topic !== 'valid',
  }, answers);
}

/** Level je blízko: obrysové svíčky ukazují, co musí cena udělat, aby byl vstup validní. Kreslí se až za kurzor `now`. */
export function scenarioNote(facts: MentorFacts, answers: readonly MentorAnswer[], now = facts.time): MentorNote | null {
  if (!facts.next) return null;
  const { level, side, distance } = facts.next;
  const long = side === 'long', dir = long ? 1 : -1, zero = level.price;
  // Velikost svíček podle tempa trhu, ať scénář není miniatura ani přes půl grafu.
  const k = Math.max(0.5, facts.pace / 8), P = distance / k;
  const path: [open: number, close: number, label?: string, tail?: boolean][] = [
    [P, P * 0.55], [P * 0.55, P * 0.2], [P * 0.2, -4], [-4, -8, `1 sebrat ${level.name}`, true], [-8, -5],
    [-5, 3, `2 close zpět ${long ? 'nad' : 'pod'}`, true], [3, 12], [12, 21, '3 struktura'], [21, 17], [17, 10, '4 zpět do FVG', true],
    [10, 18, `teprve teď ${sideName(side)}`],
  ];
  const ghosts = path.map(([o, c, label, tail], i): GhostBar => {
    const open = zero + dir * o * k, close = zero + dir * c * k, wick = 1.6 * k, long3 = i === 3 ? 4 * k : wick;
    return {
      time: now + (i + 1) * 60, open, close, label, below: label ? (long ? !!tail : !tail) : undefined,
      high: Math.max(open, close) + (long ? wick : long3), low: Math.min(open, close) - (long ? long3 : wick),
    };
  });
  return withRecall({
    id: `scenario:${level.key}:${facts.windowStart}`, time: now, price: zero, side, topic: 'scenario',
    title: `${upper(level.name)} je blízko`,
    lead: `Zbývá ${mentorPoints(distance)}. Nakreslila jsem, co bych potřebovala vidět, než vstoupíš do ${long ? 'longu' : 'shortu'}. Není to předpověď.`,
    question: 'Čekáš na totéž, nebo bys vstoupil jinak?', quick: ['Přesně na tohle čekám', 'Vstoupím už po close zpět'], asks: true,
    from: now - 16 * 60, to: now + 17 * 60,
    marks: [
      { id: 'level', kind: 'line', from: now - 14 * 60, to: now + 16 * 60, top: zero, bottom: zero, label: level.name },
      { id: 'ghost', kind: 'ghost', from: now + 60, to: now + 12 * 60, top: Math.max(...ghosts.map(g => g.high)), bottom: Math.min(...ghosts.map(g => g.low)), ghosts, up: long },
    ],
  }, answers);
}

export interface MentorEvent { key: string; tag: string; text: string; time: number; pause?: string; story?: InkStory }

/** Co se od minulého čtení změnilo. Každá věc se hlásí jednou (`key`). */
export function marketEvents(before: MentorFacts | null, facts: MentorFacts, bars: readonly MentorBar[], clock: MentorClock): MentorEvent[] {
  const events: MentorEvent[] = [];
  if (facts.window && before?.window !== facts.window) {
    const watch = facts.levels.filter(l => !l.key.startsWith('day')).map(l => `${l.name} ${mentorPrice(l.price)}`);
    events.push({
      key: `open:${facts.windowStart}`, tag: facts.window === 'london' ? 'Londýn otevřel' : 'New York otevřel', time: facts.time,
      text: watch.length ? `Hlídám ${watch.join(', ')}.` : 'Nemám data předchozí session, takže nevím, které levely hlídat.',
    });
  }
  for (const setup of facts.setups) {
    const key = mentorSetupKey(setup), old = before?.setups.find(s => mentorSetupKey(s) === key);
    const side = sideName(setup.side), story = () => setupStory(setup, bars, facts.time);
    const say = (step: string, tag: string, text: string, pause?: string) => events.push({ key: `${step}:${key}`, tag, text, time: facts.time, pause, story: story() });
    if (!old) {
      say('sweep', setup.attempt > 1 ? `Deviace, ${setup.attempt}. pokus` : 'Deviace',
        setup.attempt > 1
          ? `Cena udělala nový extrém za ${setup.level.name}. Předchozí pokus neplatí, začínáme znovu.`
          : `Cena sebrala ${setup.level.name} (${mentorPrice(setup.level.price)}). Pro ${side} teď čekej na close zpět.`,
        `cena sebrala ${setup.level.name}`);
      continue;
    }
    if (setup.back && !old.back) say('back', 'Close zpět', `Close zpět přes ${setup.level.name} v ${clock(setup.back.time)}. Deviace byla ${mentorPoints(setup.extreme.depth)}. ${setup.shift ? 'Struktura už se změnila, hlídám FVG.' : 'Teď struktura a FVG.'}`);
    if (setup.shift && !old.shift) say('shift', 'Změna struktury', `Close přes swing ${mentorPrice(setup.shift.level)} v ${clock(setup.shift.time)}. ${setup.touch ? '' : setup.gap ? 'Chybí návrat do FVG.' : 'Teď hledám FVG.'}`.trim());
    if (setup.gap && !old.gap) say('gap', 'FVG', `Na ${setup.gap.minutes}m vznikla FVG ${mentorPrice(setup.gap.bottom)} až ${mentorPrice(setup.gap.top)}. Vstup teď by byl honění ceny, čekej na návrat.`);
    if (mentorDone(setup) === 5 && mentorDone(old) < 5) say('done', 'Setup je kompletní', `Všech pět kroků pro ${side} od ${setup.level.name} je splněných. Rozhodnutí je tvoje.`, 'setup je kompletní');
  }
  return events;
}

/** Karta po obchodu: výsledek, jestli byl podle plánu, a jedna věc na příště. */
export function reviewText(note: Pick<MentorNote, 'plan' | 'topic'> | undefined, r: number | null): { plan: boolean | null; next: string } {
  if (!note) return { plan: null, next: 'U vstupu jsem nebyla, takže nevím, jestli byl podle plánu.' };
  if (note.plan) return { plan: true, next: r !== null && r < 0 ? 'Ztráta podle plánu je v pořádku. Příště stejně.' : 'Příště stejně.' };
  const next: Partial<Record<MentorTopic, string>> = {
    revenge: 'Po ztrátě si dej aspoň tři minuty pauzu.', against: 'Nejdřív počkej, jestli deviace selže.', 'no-setup': 'Počkej, až cena sebere level.',
    early: 'Počkej na close zpět a změnu struktury.', 'sl-none': 'SL zadej hned se vstupem.', sl: 'SL dej za extrém deviace.',
  };
  return { plan: false, next: next[note.topic] ?? 'Počkej na všech pět kroků v okně.' };
}
