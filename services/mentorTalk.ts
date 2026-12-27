import { gapOrder, type OrderOffer } from './mentorOrder';
import { OPPOSE_AFTER, type MentorRule } from './mentorTraining';
import { brokenText, checkEntry, type EntryMeasure, type Objection } from './mentorLearning';
import { TREND_BREAKS, entryGap, swingBehind, trendReady, mentorDone, mentorSetupKey, type MentorBar, type MentorFacts, type MentorGap, type MentorLevel, type MentorSetup, type MentorSide, type MentorTrend, type MentorWatch } from './mentorFacts';

/**
 * Co mentor říká a kreslí. Všechno je složené z `mentorFacts`, bez modelu: když tu něco není,
 * mentor to neví a radši se zeptá. Texty jsou prosté řetězce, aby šly uložit do deníku kroků.
 */
/** `slot` = kolikátá svíčka za kurzorem, ať scénář drží tvar na každém timeframu. */
export interface GhostBar { slot: number; open: number; close: number; high: number; low: number; label?: string; below?: boolean }
/** Kresba mentora. `step` = pořadí v příběhu, kreslí se postupně. */
export interface InkMark {
  id: string; kind: 'zone' | 'candle' | 'line' | 'break' | 'gap' | 'ghost' | 'trade';
  from: number; to: number; top: number; bottom: number;
  label?: string; step?: number; ghosts?: GhostBar[]; up?: boolean;
  /** Navržený obchod, který ještě nikdo nezadal. */
  trade?: { entry: number; stop: number; target?: number };
  /** FVG ve scénáři, `slot` jako u svíček. */
  ghostGap?: { slot: number; top: number; bottom: number };
  /** Zlom struktury ve scénáři: swing a svíčka, která ho prorazí. */
  ghostBreak?: { from: number; to: number; price: number; label: string };
  /** Ukázkový obchod: od svíčky, která limit vezme, po konec ukázky. */
  ghostTrade?: { from: number; to: number; side: MentorSide; entry: number; stop: number; target: number };
}
export interface InkStory { from: number; to: number; marks: InkMark[] }

export type MentorTopic = 'scenario' | 'revenge' | 'no-setup' | 'against' | 'early' | 'sl-none' | 'sl' | 'tp-none' | 'tp-far' | 'tp-early' | 'tp-open' | 'bias' | 'record' | 'rule' | 'valid';
export interface MentorNote extends InkStory {
  id: string; time: number; price: number; topic: MentorTopic; side: MentorSide;
  title: string; lead: string;
  steps?: { label: string; ok: boolean; at?: string; step?: number }[];
  ladder?: { entry: number; stop?: number; target?: number; near?: Pick<MentorLevel, 'name' | 'price'> };
  question: string; quick: string[];
  /** Mentor čeká na odpověď (smí kvůli ní zastavit replay). */
  asks: boolean;
  recalled?: string;
  /** Původní otázka, když se mentor napřed odkazuje na minulou odpověď. */
  fresh?: { question: string; quick: string[] };
  orderId?: string; plan?: boolean;
  /** Level, od kterého vstup je, a jestli ho Filip v přípravě označil. */
  level?: string; watch?: string;
  /** Vstup v číslech pro samoučení. */
  measure?: EntryMeasure;
  /** Vstup v úseku, který už Filip po přetočení viděl: do kdy ho zná. */
  seen?: number;
  /** Den, který Filip už obchodoval v jiném backtestu: jeho název. */
  played?: string;
}
export interface MentorAnswer {
  id: string; topic: MentorTopic; side: MentorSide; text: string;
  marketTime: number; recordedAt: number;
  /** Kolikrát Filip řekl, že to platí. */
  used: number;
  /** Výsledky obchodů s tímhle důvodem: id obchodu → R. */
  results?: Record<string, number>;
}
export interface MentorOrder { id: string; side: MentorSide; entry: number; stop?: number; target?: number; /** Limit, který při zadání ještě čekal na cenu. */ limit?: boolean }

export const MENTOR_TOPICS: Record<MentorTopic, string> = {
  scenario: 'Vstup u levelu', revenge: 'Vstup hned po ztrátě', 'no-setup': 'Vstup bez setupu', against: 'Vstup proti sebranému levelu',
  early: 'Vstup před potvrzením', 'sl-none': 'Vstup bez SL', sl: 'SL moc blízko', 'tp-none': 'Vstup bez TP',
  'tp-far': 'TP za nejbližší úrovní', 'tp-early': 'TP před nejbližší úrovní', 'tp-open': 'TP bez úrovně', bias: 'Vstup proti přípravě', record: 'Level, který nevychází', rule: 'Vstup proti tvému pravidlu', valid: 'Validní vstup',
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

/** Kroky setupu do grafu: sebrání levelu, návrat, struktura, FVG. Jen to, co se už stalo. */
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
  candle(setup.extreme.time, '1 sebráno', 1);
  if (setup.back) candle(setup.back.time, '2 návrat', 2);
  // Čára od swingu ke svíčce, která ho prorazila, jako strukturu kreslí graf.
  if (setup.shift) marks.push({
    id: 's3', kind: 'break', from: setup.shift.from, to: setup.shift.time, top: setup.shift.level, bottom: setup.shift.level, label: `3 ${setup.shift.type}`, step: 3,
  });
  if (setup.gap) marks.push({
    id: 'gap', kind: 'zone', from: setup.gap.middle, to: Math.max(now, setup.gap.closedAt) + 3 * 60, top: setup.gap.top, bottom: setup.gap.bottom,
    label: setup.touch ? `4 zpět do ${setup.gap.minutes}m FVG` : `4 sem se má vrátit`, step: 4,
  });
  return { from: Math.min(setup.sweep.time - 16 * 60, (setup.shift?.from ?? now) - 3 * 60), to: now + 8 * 60, marks };
}

export const setupSteps = (setup: MentorSetup, clock: MentorClock): NonNullable<MentorNote['steps']> => {
  const row = (label: string, time: number | undefined, step: number) => ({ label, ok: time !== undefined, at: time === undefined ? undefined : clock(time), step: time === undefined ? undefined : step });
  return [
    row(`Sebrání: ${setup.level.name}${setup.attempt > 1 ? ` (${setup.attempt}. pokus)` : ''}`, setup.extreme.time, 1),
    row(`Close zpět ${setup.side === 'long' ? 'nad' : 'pod'} level`, setup.back?.time, 2),
    row('Změna struktury na 1m', setup.shift?.time, 3),
    { ...row(`Návrat do ${setup.gap ? `${setup.gap.minutes}m ` : ''}FVG`, setup.touch?.time, 4), step: setup.gap ? 4 : undefined },
  ];
};

const breakWord = (side: MentorSide) => (side === 'long' ? 'nahoru' : 'dolů');
const breakCount = (trend: MentorTrend) => (trend.breaks.length === 1 ? 'Struktura se poprvé zlomila' : `Struktura se ${trend.breaks.length}× po sobě zlomila`);
const breakList = (trend: MentorTrend, clock: MentorClock) => trend.breaks.slice(-TREND_BREAKS).map(b => `${b.type} ${clock(b.time)}`).join(', ');

/** Model po trendu do grafu: dva poslední zlomy, FVG a cílová deviace. */
export function trendStory(trend: MentorTrend, now: number, gap: MentorGap | undefined = trend.gap, target?: { name: string; price: number }): InkStory {
  const breaks = trend.breaks.slice(-TREND_BREAKS);
  const marks: InkMark[] = breaks.map((b, i) => ({ id: `b${i}`, kind: 'break', from: b.from, to: b.time, top: b.level, bottom: b.level, label: `${i + 1} ${b.type}`, step: i + 1 }));
  if (gap) marks.push({ id: 'gap', kind: 'zone', from: gap.middle, to: Math.max(now, gap.closedAt) + 3 * 60, top: gap.top, bottom: gap.bottom, label: `${breaks.length + 1} ${gap.minutes}m FVG`, step: breaks.length + 1 });
  if (target) marks.push({ id: 'target', kind: 'line', from: now - 12 * 60, to: now + 8 * 60, top: target.price, bottom: target.price, label: `${breaks.length + 2} ${target.name}`, step: breaks.length + 2 });
  return { from: Math.min(now - 30 * 60, ...breaks.map(b => b.from - 5 * 60)), to: now + 8 * 60, marks };
}

/** Další deviace VWAP ve směru obchodu, kam má smysl dát TP. */
export const nextBand = (facts: MentorFacts, side: MentorSide, from: number, least = 2) => {
  const dir = side === 'long' ? 1 : -1;
  return facts.bands.filter(b => (b.price - from) * dir > least).sort((a, b) => (a.price - b.price) * dir)[0];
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

export interface EntryInput {
  facts: MentorFacts; bars: readonly MentorBar[]; order: MentorOrder; clock: MentorClock; answers: readonly MentorAnswer[]; lossAt?: number;
  /** Co se v tomhle okně hlídá, aby se vstup spojil se svým důvodem. */
  watch?: readonly MentorWatch[];
  /** Směr z přípravy téhle session. */
  prep?: 'long' | 'short' | 'neutral';
  /** Dosavadní výsledky vstupů od stejného levelu. */
  record?: (level: MentorLevel) => { n: number; wins: number; r: number } | undefined;
  /** Potvrzená pravidla. Kód se řídí těmi, která jde změřit. */
  rules?: readonly MentorRule[];
}

/** Karta u vstupu: co je splněné, co se mi nezdá a jedna otázka. */
export function entryNote(input: EntryInput): MentorNote {
  const { rules = [], answers, order, facts } = input, checked = rules.filter(rule => rule.check), off = new Set<Objection>();
  let note = judgeEntry(input, off);
  const measure = note.measure!;
  // Vypnutá námitka může odkrýt další, proto se vstup posoudí znovu. Každé kolo jednu ubere, takže to skončí.
  for (let found = measure.objection; found && !off.has(found); found = note.measure!.objection) {
    if (!checked.some(rule => rule.check!.quiet === found && checkEntry(rule.check!, measure) === true)) break;
    off.add(found);
    note = judgeEntry(input, off);
  }
  // Čísla zůstávají z prvního posouzení: jinak by z učení zmizelo, co hlídači na vstupu vadilo.
  note = { ...note, measure };
  const kept = checked.filter(rule => rule.check!.must.length && !rule.check!.quiet && checkEntry(rule.check!, measure) !== null);
  const broken = kept.filter(rule => checkEntry(rule.check!, measure) === false);
  if (!broken.length) return withRecall(note, answers);
  const row = (rule: MentorRule) => ({ label: `Tvoje pravidlo: ${rule.text}`, ok: false, at: 'nesedí' });
  note = { ...note, plan: false, title: note.title.startsWith('Validní') ? `${upper(sideName(order.side))} proti tvému pravidlu` : note.title, steps: [...(note.steps ?? []), ...broken.slice(0, 2).map(row)] };
  // Vážnější otázka (chybí SL, vstup po ztrátě, předčasný vstup) má přednost před pravidlem.
  if (note.topic !== 'valid' && note.topic !== 'record' && !note.topic.startsWith('tp-')) return withRecall(note, answers);
  return {
    ...note, topic: 'rule', asks: true,
    lead: `${facts.window ? note.lead : 'Jsi mimo okno.'} Pravidlo „${broken[0].text}“ ale nesedí: ${brokenText(broken[0].check!, measure)}.`,
    question: 'Proč to teď děláš jinak?', quick: ['Přehlédl jsem to', 'Pravidlo je moc přísné'],
  };
}

function judgeEntry({ facts, bars, order, clock, lossAt, prep, record, watch = [] }: EntryInput, off: ReadonlySet<Objection>): MentorNote {
  const { side, entry, stop, target } = order;
  const long = side === 'long', dir = long ? 1 : -1, S = sideName(side);
  const mine = facts.setups.filter(s => !s.broken && s.side === side && s.window === (facts.window ?? facts.focus?.window));
  const best = mine.reduce<MentorSetup | undefined>((best, s) => (!best || mentorDone(s) > mentorDone(best)
    || (mentorDone(s) === mentorDone(best) && s.sweep.time > best.sweep.time) ? s : best), undefined);
  // Limit na hraně FVG už na návrat čeká, takže poslední krok plní sám vstup.
  const move = facts.trend?.side === side ? facts.trend : undefined;
  const free = move && entryGap(bars, facts.time, order, undefined, move), reversal = entryGap(bars, facts.time, order, best);
  // Míří-li vstup na FVG z nového pohybu, starší setup od levelu už s ním nesouvisí.
  const complete = !!best && !!best.shift && (!trendReady(move) || !free || best.shift.time >= move.breaks[0].time) && mentorDone(reversal ? { ...best, gap: reversal.gap, touch: reversal.touch ?? { time: facts.time } } : best) === 5;
  const trend = move && !complete && (free || !best) ? move : undefined;
  const ready = trendReady(trend) || (!!trend && off.has('no-bounce'));
  const aim = trend ? free ?? null : reversal;
  const setup = trend ? undefined : best && aim ? { ...best, gap: aim.gap, touch: aim.touch ?? { time: facts.time } } : best;
  const aimed = aim && `${order.limit ? 'Limit' : 'Vstup'} ${Math.abs(entry - (long ? aim.gap.top : aim.gap.bottom)) <= 1 ? 'na hraně' : 'v'} ${aim.gap.minutes}m FVG`;
  const opposite = setup || trend ? undefined : facts.focus && facts.focus.side !== side ? facts.focus : undefined;
  const done = setup ? mentorDone(setup) : 0;
  // SL patří za nejbližší swing za vstupem a zároveň za FVG. Celý extrém pohybu Filip nechce.
  const pivot = swingBehind(bars, facts.time, side, entry), edge = aim && (long ? aim.gap.bottom : aim.gap.top);
  const swing = aim && (!pivot || (pivot.price - edge!) * dir > 0) ? { time: aim.gap.middle, price: edge! } : pivot;
  const stopNear = stop !== undefined && !!(setup ? setup.back : trend && aim) && !!swing && (long ? stop > swing.price : stop < swing.price);
  const stopShort = stopNear && !off.has('sl');
  const plan = (setup ? done === 5 : ready && !!aim) && facts.window !== null && stop !== undefined && !stopShort;

  const title = trend ? !facts.window ? `${upper(S)} mimo okno` : aim ? stopShort ? `${upper(S)} sedí, SL je moc blízko` : !ready ? `${upper(S)} po prvním zlomu, bez odrazu` : trend.breaks.length < TREND_BREAKS ? `Validní ${S} po ${trend.bounce ? 'odrazu' : 'zlomu'}` : `Validní ${S} po trendu` : `${upper(S)} po zlomu, ale mimo FVG`
    : opposite ? `${upper(S)} proti sebranému levelu`
    : !setup ? `${upper(S)} bez setupu`
      : !facts.window ? `${upper(S)} mimo okno`
        : !setup.back || !setup.shift ? `Předčasný ${S}`
          : done < 5 ? `${upper(S)} dává smysl, ale je brzy` : stopShort ? `${upper(S)} sedí, SL je moc blízko` : `Validní ${S}`;
  const lead = trend ? `${breakCount(trend)} ${breakWord(side)}.${aimed ? ` ${aimed} sedí.` : ' Vstup ale není ve FVG.'}${trend.bounce ? ` Odraz: ${trend.bounce.band} v ${clock(trend.bounce.time)}.` : ''}`
    : opposite ? `Cena sebrala ${opposite.level.name} a vrátila se, to ukazuje na ${sideName(opposite.side)}. Tenhle vstup jde proti tomu.`
    : !setup ? facts.window ? `${aimed ? `${aimed} sedí, ale v` : 'V'} tomhle okně zatím nikdo nesebral level, od kterého by šel tvůj setup.` : 'Jsi mimo okno Londýna i New Yorku a žádný setup neběží.'
      : `${upper(setup.level.name)} sebrali o ${mentorPoints(setup.extreme.depth)}${!setup.back ? ', ale cena se closem ještě nevrátila zpět.'
        : !setup.shift ? `${aimed ? ` a ${aimed[0].toLowerCase()}${aimed.slice(1)} sedí` : ' a cena je zpět'}, struktura na 1m se ale ještě nezměnila.`
          : done < 5 ? ` a struktura se změnila. Chybí ${setup.gap ? 'návrat do FVG' : 'FVG'}.` : aim?.gap.forming ? ` a struktura se změnila. ${aim.gap.minutes}m FVG se právě tvoří a limit v ní už čeká na návrat.`
            : order.limit && !aim?.touch ? ' a struktura se změnila. Limit ve FVG čeká na návrat, přesně jak vstupuješ.' : ' a struktura se změnila. Všechny kroky máš za sebou.'}`;

  const ahead = facts.levels.filter(l => (l.price - entry) * dir > 2).sort((a, b) => (a.price - b.price) * dir);
  const close = (price: number) => target !== undefined && Math.abs(price - target) <= Math.max(5, facts.pace * 0.5);
  const band = facts.bands.filter(b => (b.price - entry) * dir > 2).find(b => close(b.price));
  const wanted = trend && nextBand(facts, side, entry, stop === undefined ? 2 : Math.abs(entry - stop));
  const near = ahead[0];
  const hit = target === undefined ? undefined : ahead.find(l => Math.abs(l.price - target) <= 3);
  const past = setup && record?.(setup.level);
  let objection: Objection | null = null;
  let topic: MentorTopic = 'valid', question = 'Vidíš na tom ještě něco, co já ne?', quick: string[] = [];
  // Hned po ztrátě se ptá jen na vstup, který na model nesedí. Platný setup opačným směrem není pomsta.
  if (!plan && lossAt !== undefined && facts.time - lossAt <= REVENGE_SECONDS) {
    topic = 'revenge';
    question = `Poslední ztráta skončila v ${clock(lossAt)}. Je tohle nový setup, nebo si to chceš vzít zpátky?`;
    quick = ['Nový setup', 'Chci to vzít zpátky'];
  } else if (prep && prep !== 'neutral' && prep !== side) {
    topic = 'bias'; question = `Na začátku session jsi čekal ${prep}. Co se změnilo, že jdeš do ${long ? 'longu' : 'shortu'}?`;
    quick = ['Změnila se struktura', 'Beru jen reakci'];
  } else if (opposite) {
    topic = 'against'; question = `Cena sebrala ${opposite.level.name}. Proč jdeš proti tomu?`; quick = ['Čekám pokračování', 'Nevšiml jsem si jí'];
  } else if (trend && !aim) {
    topic = 'no-setup'; question = 'Struktura je s tebou, ale vstup není ve FVG. Co tě sem vedlo?'; quick = ['Odraz od VWAP nebo deviace', 'Bál jsem se, že mi uteče'];
  } else if (trend && !ready) {
    objection = 'no-bounce'; topic = 'no-setup'; question = 'Zlom i FVG vidím, ale nevidím, od čeho se cena odrazila. Co jsi tam viděl?'; quick = ['Odraz od levelu', 'Jen struktura a FVG'];
  } else if (!setup && !trend) {
    topic = 'no-setup'; question = 'Co tě do toho vstupu vedlo?'; quick = ['Reakce na VWAP', 'Pokračování trendu'];
  } else if (setup && (!setup.back || !setup.shift)) {
    topic = 'early';
    question = setup.back ? 'Proč nečekáš na změnu struktury na 1m?' : `Proč nečekáš na close zpět ${long ? 'nad' : 'pod'} ${setup.level.name}?`;
    quick = ['Bál jsem se, že mi uteče', 'Vidím silnou reakci'];
  } else if (stop === undefined) {
    topic = 'sl-none'; question = 'Nemáš SL. Kde ti obchod přestane dávat smysl?';
  } else if (stopShort) {
    objection = 'sl'; topic = 'sl'; question = `SL není za ${swing === pivot ? 'posledním swingem' : 'FVG, hrana je'} ${mentorPrice(swing!.price)}. Proč?`; quick = ['Chci menší riziko', 'Swing vidím jinde'];
  } else if (setup && past && past.n >= OPPOSE_AFTER && past.r < 0) {
    topic = 'record'; question = `Od ${setup.level.name} ti to zatím nevychází: ${past.wins} z ${past.n}, celkem ${mentorR(past.r)}. Proč to má být teď jiné?`;
    quick = ['Je to čistší než minule', 'Máš pravdu, vynechám to'];
  } else if (target === undefined) {
    topic = 'tp-none'; question = 'Nemáš TP. Kde bys bral zisk a proč?';
  } else if (band) {
    // TP na deviaci je Filipův plán. Není se na co ptát.
  } else if (trend) {
    if (wanted && !hit) {
      topic = 'tp-far'; question = `TP nemáš na žádné deviaci. Proč ne ${wanted.name} (${mentorPrice(wanted.price)})?`; quick = ['Mířím na jiný level', 'Beru jistotu'];
    }
  } else if (near && (target - near.price) * dir > 3) {
    topic = 'tp-far'; question = `Proč TP až ${hit ? `na ${hit.name}` : `na ${mentorPrice(target)}`}, a ne na nejbližší úrovni ${near.name}?`;
    quick = ['Chci aspoň 2 R', 'Čekám průraz úrovně'];
  } else if (near && (near.price - target) * dir > 3) {
    topic = 'tp-early'; question = `TP máš ještě před úrovní ${near.name}. Bereš jistotu dřív, nebo tam vidíš odpor?`;
    quick = ['Beru jistotu', 'Vidím tam odpor'];
  } else if (!near) { topic = 'tp-open'; question = `${long ? 'Nad' : 'Pod'} tebou nevidím žádnou úroveň. Na co TP míří?`; }

  if (topic === 'tp-none' || topic === 'tp-far' || topic === 'tp-early' || topic === 'tp-open') {
    objection = topic;
    if (off.has(topic)) { topic = 'valid'; objection = null; question = 'Vidíš na tom ještě něco, co já ne?'; quick = []; }
  }
  const at = facts.session, points = (value: number) => Math.round(value * 100) / 100;
  const measure: EntryMeasure = {
    side, window: facts.window, start: at?.start ?? null, minute: at ? Math.round((facts.time - at.start) / 60) : null,
    breaks: trend?.breaks.length ?? (setup?.shift ? 1 : 0),
    bounce: trend ? !trend.bounce ? 'none' : facts.bands.some(b => b.name === trend.bounce!.band) ? 'band' : 'level' : setup ? 'level' : 'none',
    fvg: !aim ? 'none' : Math.abs(entry - (long ? aim.gap.top : aim.gap.bottom)) <= 1 ? 'edge' : 'inside',
    stop: stop === undefined || !swing ? null : points((swing.price - stop) * dir), risk: stop === undefined ? null : points(Math.abs(entry - stop)),
    rr: stop === undefined || target === undefined || stop === entry ? null : points(Math.abs(target - entry) / Math.abs(entry - stop)),
    target: band ? 'band' : hit ? 'level' : 'none', loss: lossAt === undefined ? null : Math.round((facts.time - lossAt) / 60), objection,
  };

  const goal = band ?? hit ?? wanted;
  const story = trend ? trendStory(trend, facts.time, aim?.gap, goal) : setup ? setupStory(setup, bars, facts.time)
    : opposite ? setupStory(opposite, bars, facts.time) : { from: facts.time - 40 * 60, to: facts.time + 8 * 60, marks: [] };
  const last = Math.max(0, ...story.marks.map(m => m.step ?? 0)) + 1;
  if (!trend && near && target !== undefined && (topic === 'tp-far' || topic === 'tp-early')) {
    story.marks.push({ id: 'near', kind: 'line', from: facts.time - 17 * 60, to: facts.time + 6 * 60, top: near.price, bottom: near.price, label: near.name, step: last });
    if (topic === 'tp-far') story.marks.push({
      id: 'far', kind: 'gap', from: facts.time - 2 * 60, to: facts.time - 2 * 60, top: Math.max(target, near.price), bottom: Math.min(target, near.price),
      label: `o ${mentorPoints(Math.abs(target - near.price))} dál`, step: last,
    });
  }
  if (stopShort) {
    const price = swing!.price - dir;
    story.marks.push({ id: 'stop', kind: 'line', from: swing!.time, to: Math.max(facts.time, swing!.time + 5 * 60), top: price, bottom: price, label: 'SL patří sem', step: last });
  }
  if (aim && aimed) for (const mark of story.marks) if (mark.id === 'gap') mark.label = `${mark.step} ${order.limit ? 'limit' : 'vstup'} v ${aim.gap.minutes}m FVG`;
  const steps: MentorNote['steps'] = trend ? [
    { label: `${trend.breaks.length > 1 ? `${trend.breaks.length}× zlom` : 'Zlom'} struktury ${breakWord(side)}`, ok: true, at: breakList(trend, clock), step: 1 },
    { label: aimed || 'Vstup ve FVG', ok: !!aim, at: aim ? aim.gap.forming ? 'vzniká' : aim.touch ? clock(aim.touch.time) : 'čeká' : undefined, step: story.marks.find(m => m.id === 'gap')?.step },
    ...(trend.bounce ? [{ label: `Odraz: ${trend.bounce.band}`, ok: true, at: clock(trend.bounce.time) }] : ready ? [] : [{ label: 'Odraz od deviace nebo levelu', ok: false }]),
    { label: band ? `TP na ${band.name}` : hit ? `TP na ${hit.name}` : 'TP na deviaci', ok: !!(band ?? hit), at: band || hit ? mentorPrice((band ?? hit)!.price) : undefined, step: story.marks.find(m => m.id === 'target')?.step },
    { label: 'SL za swingem', ok: !!aim && stop !== undefined && !stopShort, at: aim && stop !== undefined && !stopShort ? 'ano' : undefined, step: stopShort ? last : undefined },
  ] : setup ? setupSteps(setup, clock) : undefined;
  if (setup && steps && aim && aimed) steps[3] = { ...steps[3], label: aimed, at: aim.gap.forming ? 'vzniká' : aim.touch ? steps[3].at : 'čeká' };
  if (setup && steps) steps.push({ label: 'SL za swingem', ok: stop !== undefined && !stopShort, at: stop !== undefined && !stopShort ? 'ano' : undefined, step: stopShort ? last : undefined });
  return {
    ...story, measure, id: `entry:${order.id}`, orderId: order.id, time: facts.time, price: entry, side, topic, title, lead, steps, question, quick, plan,
    ladder: { entry, stop, target, near: band ?? near }, asks: topic !== 'valid',
    level: setup?.level.name ?? trend?.bounce?.band, watch: setup?.level.mine?.id ?? watch.find(w => w.side === side && w.window === facts.window && w.name === trend?.bounce?.band)?.id,
  };
}

/** Průběh scénáře v jednotkách tempa, `+` = ve směru obchodu: open, close, knot ve směru, knot proti. */
const scenarioPath = (start: number, level: string, side: MentorSide): [number, number, number, number, string?, boolean?][] => {
  const over = side === 'long' ? 'nad' : 'pod';
  return [
    [start, start * 0.5 + 2, 1.4, 1], [start * 0.5 + 2, 4, 0.8, 1.3],
    // Odraz před levelem nechá swing na 9,5. Jeho průraz je později změna struktury.
    [4, 8, 1.5, 1], [8, 3, 0.9, 1.4], [3, -1.5, 1.1, 1.6],
    [-1.5, -6.5, 1.2, 4.6, `1 sebrat ${level}`, true], [-6.5, -3.4, 1.6, 2.4], [-3.4, 3.2, 1.3, 0.9, `2 close zpět ${over}`, true], [3.2, 1.8, 1.8, 2],
    // Velká svíčka prorazí swing a nechá mezi sousedními svíčkami FVG 5 až 12.
    [1.8, 14.2, 1.2, 0.7], [14.2, 17.4, 2.1, 2.2], [17.4, 14.6, 1.7, 1.4], [14.6, 11, 0.9, 1.6, '4 zpět do FVG', true],
    [11, 13.2, 1.1, 2.6], [13.2, 21, 1.4, 0.7, `teprve teď ${sideName(side)}`],
  ];
};

/** Level je blízko: mentor nakreslí, co musí cena udělat, aby byl vstup validní. Kreslí se až za kurzor `now`. */
export function scenarioNote(facts: MentorFacts, answers: readonly MentorAnswer[], now = facts.time): MentorNote | null {
  if (!facts.next) return null;
  const { level, side, distance } = facts.next;
  const long = side === 'long', dir = long ? 1 : -1, zero = level.price;
  // Velikost svíček podle tempa trhu, ať scénář není miniatura ani přes půl grafu.
  const k = Math.max(0.5, facts.pace / 8), at = (units: number) => zero + dir * units * k;
  const ghosts = scenarioPath(distance / k, level.name, side).map(([o, c, ahead, against, label, tail], i): GhostBar => {
    const open = at(o), close = at(c);
    return {
      slot: i + 1, open, close, label, below: label ? (long ? !!tail : !tail) : undefined,
      high: Math.max(open, close) + (long ? ahead : against) * k, low: Math.min(open, close) - (long ? against : ahead) * k,
    };
  });
  return withRecall({
    id: `scenario:${level.key}:${facts.windowStart}`, time: now, price: zero, side, topic: 'scenario',
    title: `${upper(level.name)} je blízko`,
    lead: `Zbývá ${mentorPoints(distance)}. Nakreslil jsem, co bych potřeboval vidět, než vstoupíš do ${long ? 'longu' : 'shortu'}. Není to předpověď.`,
    question: 'Čekáš na totéž, nebo bys vstoupil jinak?', quick: ['Přesně na tohle čekám', 'Vstoupím už po close zpět'], asks: true,
    from: now - 16 * 60, to: now + 20 * 60,
    marks: [
      { id: 'level', kind: 'line', from: now - 14 * 60, to: now + 18 * 60, top: zero, bottom: zero, label: level.name },
      { id: 'ghost', kind: 'ghost', from: now, to: now + 17 * 60, top: Math.max(...ghosts.map(g => g.high)), bottom: Math.min(...ghosts.map(g => g.low)), ghosts, up: long,
        ghostBreak: { from: 3, to: 10, price: at(9.5), label: '3 CHoCH' },
        ghostGap: { slot: 9, top: Math.max(at(5), at(12)), bottom: Math.min(at(5), at(12)) } },
    ],
  }, answers);
}

export interface MentorEvent { key: string; tag: string; text: string; /** Totéž jen jako fakta. Ukáže se, když je připojený mentor, který k tomu řekne svůj názor sám. */ fact?: string; time: number; pause?: string; story?: InkStory; /** Příkaz, který jde k téhle chvíli připravit. */ order?: OrderOffer; /** Co mluví pro a co proti. */ weigh?: { pro: string[]; con: string[]; alike?: string } }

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
    const say = (step: string, tag: string, text: string, pause?: string, fact?: string) => events.push({ key: `${step}:${key}`, tag, text, ...(fact ? { fact } : {}), time: facts.time, pause, story: story() });
    if (setup.broken) {
      if (old && !old.broken) say('broken', 'Průraz', `Cena drží ${setup.side === 'long' ? 'pod' : 'nad'} ${setup.level.name} už 10 minut. Beru to jako průraz, obrat tam nečekám.`, undefined, `Cena drží ${setup.side === 'long' ? 'pod' : 'nad'} ${setup.level.name} už 10 minut.`);
      continue;
    }
    if (!old) {
      say('sweep', setup.attempt > 1 ? `Level sebraný, ${setup.attempt}. pokus` : 'Sebraný level',
        setup.attempt > 1
          ? `Cena udělala nový extrém za ${setup.level.name}. Předchozí pokus neplatí, začínáme znovu.`
          : `Cena sebrala ${setup.level.name} (${mentorPrice(setup.level.price)}). Pro ${side} teď čekej na close zpět.${setup.level.mine ? ` Tenhle level jsi chtěl hlídat${setup.level.mine.why ? `: „${setup.level.mine.why}“` : '.'}` : ''}`,
        `cena sebrala ${setup.level.name}`);
      continue;
    }
    if (setup.back && !old.back) say('back', 'Close zpět', `Close zpět přes ${setup.level.name} v ${clock(setup.back.time)}. Sebráno ${mentorPoints(setup.extreme.depth)}. ${setup.shift ? 'Struktura už se změnila, hlídám FVG.' : 'Teď struktura a FVG.'}`);
    if (setup.shift && !old.shift) say('shift', 'Změna struktury', `Close přes swing ${mentorPrice(setup.shift.level)} v ${clock(setup.shift.time)}. ${setup.touch ? '' : setup.gap ? 'Chybí návrat do FVG.' : 'Teď hledám FVG.'}`.trim());
    if (setup.gap && !old.gap) say('gap', 'FVG', `Na ${setup.gap.minutes}m vznikla FVG ${mentorPrice(setup.gap.bottom)} až ${mentorPrice(setup.gap.top)}. Za trh by to teď bylo honění ceny, limit na ${setup.side === 'long' ? 'horní' : 'spodní'} hranu dává smysl.`, undefined, `Na ${setup.gap.minutes}m vznikla FVG ${mentorPrice(setup.gap.bottom)} až ${mentorPrice(setup.gap.top)}.`);
    // Když cena mezitím utekla zpátky za level, setup už neplatí, i když se všechny kroky staly.
    const held = (facts.price - setup.level.price) * (setup.side === 'long' ? 1 : -1) >= -facts.pace;
    if (held && mentorDone(setup) === 5 && mentorDone(old) < 5) say('done', 'Setup je kompletní', `Všech pět kroků pro ${side} od ${setup.level.name} je splněných. Rozhodnutí je tvoje.`, 'setup je kompletní', `${setup.level.name}: sebráno, close zpět, změna struktury a návrat do FVG.`);
  }
  const { trend } = facts;
  if (trend?.gap && !trend.touch && facts.window && trendReady(trend) && (!trendReady(before?.trend) || before.trend.breaks.at(-1)!.time !== trend.breaks.at(-1)!.time || !before.trend.gap)) {
    const long = trend.side === 'long', edge = long ? trend.gap.top : trend.gap.bottom, target = nextBand(facts, trend.side, edge, Math.max(facts.pace, 2 * (trend.gap.top - trend.gap.bottom)));
    events.push({
      key: `trend:${trend.side}:${trend.breaks.at(-1)!.time}`, tag: `${long ? 'Long' : 'Short'} po ${trend.breaks.length < TREND_BREAKS ? 'odrazu' : 'trendu'}`, time: facts.time, story: trendStory(trend, facts.time, trend.gap, target), order: gapOrder(facts, bars, trend.side, trend.gap, target),
      fact: `${trend.breaks.length > 1 ? `${trend.breaks.length}× zlom` : 'Zlom struktury'} ${breakWord(trend.side)} (${breakList(trend, clock)}) a 1m FVG ${mentorPrice(trend.gap.bottom)} až ${mentorPrice(trend.gap.top)}.`,
      text: `${trend.breaks.length > 1 ? `${trend.breaks.length}× zlom` : 'Zlom struktury'} ${breakWord(trend.side)} (${breakList(trend, clock)}) a čerstvá 1m FVG. Limit na hraně ${mentorPrice(edge)}${target ? `, cíl ${target.name} ${mentorPrice(target.price)}` : ''}.${trend.bounce ? ` Odraz: ${trend.bounce.band} v ${clock(trend.bounce.time)}.` : ''}`,
    });
  }
  return events;
}

/** Karta po obchodu: výsledek, jestli byl podle plánu, a jedna věc na příště. */
export function reviewText(note: Pick<MentorNote, 'plan' | 'topic'> | undefined, r: number | null): { plan: boolean | null; next: string } {
  if (!note) return { plan: null, next: 'U vstupu jsem nebyl, takže nevím, jestli byl podle plánu.' };
  if (note.plan) return { plan: true, next: r !== null && r < 0 ? 'Ztráta podle plánu je v pořádku. Příště stejně.' : 'Příště stejně.' };
  const next: Partial<Record<MentorTopic, string>> = {
    revenge: 'Po ztrátě si dej aspoň tři minuty pauzu.', against: 'Nejdřív počkej, jestli obrat od levelu selže.', 'no-setup': 'Počkej, až cena sebere level.',
    early: 'Počkej na close zpět a změnu struktury.', rule: 'Drž se pravidla, nebo mi řekni, že už neplatí.', 'sl-none': 'SL zadej hned se vstupem.', sl: 'SL dej za extrém, po trendu za FVG.',
  };
  return { plan: false, next: next[note.topic] ?? 'Počkej, až bude splněný celý setup.' };
}
