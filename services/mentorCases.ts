import type { MentorSide } from './mentorFacts';
import { measureText, type EntryMeasure } from './mentorLearning';
import type { MentorRecord, MentorSource } from './mentorTraining';

/**
 * Případy, ze kterých se mentor učí Filipovu diskreci: jak situace vypadala, co by udělal mentor,
 * co udělal Filip, proč, a jak to dopadlo. Podobné případy si mentor najde dřív, než něco řekne.
 *
 * Případy se skládají z toho, co už je uložené (vstupy, důvody, verdikty), takže mentor nezačíná od nuly.
 * Stejně jako u vzpomínek platí: nic, co v replayi teprve přijde, se nesmí ukázat.
 */
export type CaseRecord = Extract<MentorRecord, { kind: 'case' }>;
export interface MentorCase {
  id: string; time: number; at: number;
  /** Kam až Filip trh znal, když to vzniklo. */
  known: number;
  side: MentorSide;
  shape: EntryMeasure;
  /** Vzal to Filip? */
  take: boolean;
  /** Řekl nebo udělal to sám. Nevyužitá situace bez slova je slabší důkaz. */
  sure: boolean;
  why: string;
  /** Vzal by to mentor? Jeho názor je zapsaný dřív než Filipův. */
  mine?: boolean;
  /** Co mentor předem tipl, že Filip udělá. */
  guess?: boolean;
  lesson?: string;
  /** Co k tomu řekl zpětně při rozboru dne. */
  again?: { time: number; take: boolean; text: string };
  r?: number; exit?: number;
  /** Den už znal, proto se z výsledku nedělá statistika. Důvod platí dál. */
  replayed?: true;
}

/** Do kdy musí po situaci přijít vstup, aby k ní patřil. */
const SAME_TRY = 15 * 60;
const FAR = 30 * 86_400;
/** „jo“ nebo „dobře“ důvod není. */
const MIN_WORDS = 3;

export function casesOf(sources: readonly MentorSource[], cursor = Infinity): MentorCase[] {
  const found = new Map<string, MentorCase>();
  const again = new Map<string, NonNullable<MentorCase['again']>>();
  for (const source of sources) {
    for (const record of source.mentor ?? []) if (record.kind === 'again') again.set(record.about, { time: record.time, take: record.take, text: record.text });
    const records = source.mentor ?? [], rewinds = records.filter(record => record.kind === 'rewind');
    const known = (time: number, at: number) => rewinds.reduce((max, rewind) => (rewind.at <= at ? Math.max(max, rewind.from) : max), time);
    const running = new Set(source.positions?.map(position => position.positionId)), results = new Map<string, { pnl: number; risk: number; exit: number }>();
    for (const trade of source.closedTrades ?? []) {
      if (!trade.positionId || running.has(trade.positionId) || trade.exitTime === undefined) continue;
      const old = results.get(trade.positionId) ?? { pnl: 0, risk: 0, exit: 0 };
      results.set(trade.positionId, { pnl: old.pnl + trade.pnl, risk: old.risk + (trade.riskAmount || NaN), exit: Math.max(old.exit, trade.exitTime) });
    }
    const spots = records.filter((record): record is CaseRecord => record.kind === 'case').sort((a, b) => a.time - b.time), used = new Set<string>();
    const reasons = new Map(records.flatMap(record => (record.kind === 'answer' && record.orderId ? [[record.orderId, record.text] as const] : [])));
    const verdicts = new Map(records.flatMap(record => (record.kind === 'verdict' ? [[record.orderId, record.verdict] as const] : [])));
    const talk = records.flatMap(record => (record.kind === 'chat' ? record.talk : [])).filter(line => line.me && line.text.trim().split(/\s+/).length >= MIN_WORDS);
    for (const record of records) {
      if (record.kind !== 'entry' || !record.measure || found.has(`entry:${record.orderId}`)) continue;
      // Poslední situace stejným směrem těsně před vstupem je tenhle vstup.
      const spot = spots.findLast(row => !used.has(row.id) && row.take !== false && row.side === record.side && row.time <= record.time && record.time - row.time <= SAME_TRY);
      if (spot) used.add(spot.id);
      const result = results.get(record.orderId), said = talk.filter(line => line.time <= record.time && record.time - line.time <= SAME_TRY && line.at <= record.at).slice(-2).map(line => line.text.trim()).join(' / ');
      found.set(`entry:${record.orderId}`, {
        id: `entry:${record.orderId}`, time: record.time, at: record.at, known: known(record.time, record.at), side: record.side, shape: record.measure, take: true, sure: true,
        why: (spot?.why || reasons.get(record.orderId) || said).slice(0, 300),
        mine: spot?.mine ?? (verdicts.has(record.orderId) ? verdicts.get(record.orderId) === 'take' : undefined), guess: spot?.guess, lesson: spot?.lesson,
        ...(record.replayed ? { replayed: true as const } : {}), ...(result && result.risk > 0 ? { r: Math.round(result.pnl / result.risk * 100) / 100, exit: result.exit } : {}),
      });
    }
    for (const spot of spots) {
      if (used.has(spot.id) || found.has(spot.id)) continue;
      // Situace, na kterou Filip ještě může vstoupit, rozhodnutá není.
      if (spot.take === undefined && cursor >= spot.time && cursor - spot.time <= SAME_TRY) continue;
      found.set(spot.id, { id: spot.id, time: spot.time, at: spot.at, known: known(spot.time, spot.at), side: spot.side, shape: spot.shape, take: spot.take ?? false, sure: spot.take !== undefined, why: spot.why ?? '', mine: spot.mine, guess: spot.guess, lesson: spot.lesson });
    }
  }
  for (const [id, said] of again) { const item = found.get(id); if (item) item.again = said; }
  return [...found.values()].sort((a, b) => a.time - b.time || a.at - b.at);
}

export type SeenCase = MentorCase & { /** Z období, které je v replayi teprve před námi. Datum ani ceny se neukazují. */ later?: true };
const hidePrices = (text: string) => text.replace(/\d{4,}(?:[.,]\d+)?/g, '…');
/** Co smí mentor znát k času replaye. Výsledek jen u obchodu, který už skončil. */
export const visibleCases = (cases: readonly MentorCase[], cursor: number): SeenCase[] => cases.flatMap((item): SeenCase[] => {
  // Zpětně už výsledek znal, proto názor z rozboru platí až od chvíle, kdy ho řekl.
  if (item.known <= cursor) return [{ ...item, ...(item.exit !== undefined && item.exit > cursor ? { r: undefined, exit: undefined } : {}), ...(item.again && item.again.time > cursor ? { again: undefined } : {}) }];
  return item.time > cursor + FAR ? [{ ...item, later: true, why: hidePrices(item.why), ...(item.lesson ? { lesson: hidePrices(item.lesson) } : {}), ...(item.again ? { again: { ...item.again, text: hidePrices(item.again.text) } } : {}) }] : [];
});

/** Blízkost dvou čísel: 1 = stejné, 0 = o `room` a víc jinde. Neznámé se do shody nepočítá. */
const near = (a: number | null, b: number | null, room: number): number | null => (a === null || b === null ? null : Math.max(0, 1 - Math.abs(a - b) / room));
const same = (a: unknown, b: unknown) => (a === b ? 1 : 0);
/** Jak moc jsou si dvě situace podobné, 0 až 1. Váhy odpovídají tomu, na čem Filip vstup opravdu staví. */
export function alikeness(a: EntryMeasure, b: EntryMeasure): number {
  const parts: [number, number | null][] = [
    [1, same(a.side, b.side)], [1, same(a.window, b.window)], [2, near(Math.min(a.breaks, 4), Math.min(b.breaks, 4), 3)], [2, a.bounce === b.bounce ? 1 : a.bounce !== 'none' && b.bounce !== 'none' ? 0.5 : 0],
    [1.5, same(a.fvg, b.fvg)], [1, same(a.target, b.target)], [1, near(a.minute, b.minute, 60)], [0.5, near(a.risk, b.risk, 30)], [1, near(a.rr, b.rr, 2)],
    [1.5, same(a.loss !== null && a.loss <= 30, b.loss !== null && b.loss <= 30)],
  ];
  const sum = parts.reduce((total, [weight, value]) => (value === null ? total : { got: total.got + weight * value, all: total.all + weight }), { got: 0, all: 0 });
  return sum.all ? sum.got / sum.all : 0;
}

export const CLOSE = 0.72;
const SHOWN = 5;
export interface Likeness { rows: { item: SeenCase; like: number }[]; /** Souhrn přes všechny podobné, nejen ukázané. */ n: number; took: number; skipped: number; done: number; r: number; /** Průměr i s rozptylem leží pod nulou, není to jen pár smolných obchodů. */ bad: boolean }
/** Nejpodobnější případy. Když se Filip rozhodl jednou tak a jindy naopak, jsou mezi nimi oba. */
export function alikeCases(cases: readonly SeenCase[], shape: EntryMeasure): Likeness {
  const close = cases.flatMap(item => { const like = alikeness(item.shape, shape); return like >= CLOSE ? [{ item, like }] : []; });
  const order = (row: { item: SeenCase; like: number }) => row.like + (row.item.why ? 0.08 : 0) + (row.item.lesson ? 0.05 : 0) - (row.item.sure ? 0 : 0.1);
  const sorted = [...close].sort((a, b) => order(b) - order(a) || b.item.at - a.item.at), rows = sorted.slice(0, SHOWN);
  const other = rows.length === SHOWN && rows.every(row => row.item.take === rows[0].item.take) ? sorted.find(row => row.item.sure && row.item.take !== rows[0].item.take) : undefined;
  if (other) rows[SHOWN - 1] = other;
  const done = close.flatMap(row => (row.item.r === undefined || row.item.replayed ? [] : [row.item.r]));
  return { rows, n: close.length, took: close.filter(row => row.item.take).length, skipped: close.filter(row => !row.item.take && row.item.sure).length, done: done.length, r: Math.round(done.reduce((sum, r) => sum + r, 0) * 10) / 10, bad: losing(done) };
}

/**
 * Od kolika obchodů smí mentor říct, že něco dlouhodobě prodělává. Součet sám nestačí: při výhrách za 2 až 8 R
 * ho otočí jeden obchod. Na Filipových obchodech vycházely situace označené podle osmi kusů dál líp než ostatní.
 */
export const LOSING_AFTER = 20;
export function losing(results: readonly number[]): boolean {
  const n = results.length;
  if (n < LOSING_AFTER) return false;
  const mean = results.reduce((sum, r) => sum + r, 0) / n, spread = Math.sqrt(results.reduce((sum, r) => sum + (r - mean) ** 2, 0) / (n - 1));
  return mean + 1.64 * spread / Math.sqrt(n) < 0;
}
/** Co Filip s podobnou situací udělal pokaždé stejně. Od tří jasných případů se mentor nemusí ptát. */
export function settled({ rows }: Likeness): boolean | null {
  const sure = rows.filter(row => row.item.sure);
  return sure.length >= 3 && sure.every(row => row.item.take === sure[0].item.take) ? sure[0].item.take : null;
}

/** Pro model: krátce a doslova. */
export function caseData(found: Likeness, stamp: (time: number) => string) {
  if (!found.rows.length) return undefined;
  return {
    pripady: found.rows.map(({ item, like }) => ({
      kdy: item.later ? 'z jiného období' : stamp(item.time), shoda: Math.round(like * 100) / 100, tvar: measureText(item.shape),
      filip: item.take ? 'vzal' : item.sure ? 'nevzal' : 'nechal být beze slova', proc: item.why || undefined, tys: item.mine === undefined ? undefined : item.mine ? 'vzal bys' : 'nevzal bys',
      vysledek: item.r, pouceni: item.lesson, zpetne: item.again ? `${item.again.take ? 'vzal by to' : 'nevzal by to'}${item.again.text ? `, ${item.again.text}` : ''}` : undefined,
    })),
    podobne: { vzal: found.took, nevzal: found.skipped, skoncilo: found.done, soucetR: found.done ? found.r : undefined, prodelava: found.bad || undefined },
  };
}
export const CASE_TASK = [
  'pripady jsou podobné situace z minulosti: co udělal Filip, proč, co jsi říkal ty a jak to dopadlo. Jsou to jeho oči, proto podle nich svůj názor oprav dřív, než ho řekneš. Jeho důvod má větší váhu než tvůj starý názor a pouceni platí, dokud ho Filip neopraví.',
  'Když takovou situaci vždycky nechal být, nenavrhuj ji znovu a mlč. Když takovou situaci většinou bral a teď proti ní nic konkrétního nemluví, mlčet nemáš: řekni „Beru.“ a proč. Odvolej se na případ, jen když to něco rozhodne („minule jsi to nechal kvůli…“), nejvýš jednou větou a bez data.',
  'Když podobne má prodelava true, řekni to i s počtem a součtem R, i když to Filip vidí jinak: styl se od něj učíš, ztrátový zvyk ne. Bez prodelava z výsledků žádný závěr nedělej, je jich málo.',
].join(' ');

/** Ranní rozbory, které mentor řekl první, a co na ně Filip. Pro další ráno. */
export function prepLessons(sources: readonly MentorSource[], cursor: number): { jak: string; filip?: string; pouceni?: string }[] {
  const found = new Map<string, Extract<MentorRecord, { kind: 'myprep' }>>();
  for (const source of sources) for (const record of source.mentor ?? []) if (record.kind === 'myprep' && (record.diff || record.agree) && !found.has(record.id)) found.set(record.id, record);
  return [...found.values()].filter(row => row.time <= cursor || row.time > cursor + FAR).sort((a, b) => b.at - a.at).slice(0, 6).map(row => {
    const safe = (text: string) => (row.time > cursor ? hidePrices(text) : text);
    return { jak: safe(row.text), filip: row.diff ? safe(row.diff) : 'viděl to stejně', pouceni: row.lesson && safe(row.lesson) };
  });
}
/** „ne, čekal bych…“ a „jo beru“ napsané do chatu místo klepnutí na tlačítko. Jiná věta není odpověď na otázku. */
export function readStand(text: string): boolean | null {
  const plain = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  if (/^(ne|nn|nee+|neberu|nebral\w*|nebrat|nevzal\w*|nevezmu|radsi ne|tohle ne)(?![a-z])/.test(plain)) return false;
  return /^(jo+|jojo|jj|ano|beru|bral\w*|vzal\w*|ok|jasne|presne|souhlas\w*|sedi|vidim to (stejne|taky))(?![a-z])/.test(plain) ? true : null;
}

/** První řádek odpovědi na událost: tip, co Filip udělá. Appka ho uloží a neukáže. */
const GUESS = /^[^\p{L}]*filip\s*:\s*(ne)?vezme\s*[.!]?\s*(?:\n|$)/iu;
export function readGuess(text: string): { guess?: boolean; rest: string } {
  const found = GUESS.exec(text);
  return found ? { guess: !found[1], rest: text.slice(found[0].length) } : { rest: text };
}
export const GUESS_TASK = 'První řádek je vždycky jen „Filip: vezme“ nebo „Filip: nevezme“: tip podle pripady, pravidel a jeho plánu, co s tímhle vstupem Filip udělá. Je to tvůj odhad jeho rozhodnutí, ne tvůj názor. Appka si ho schová a neukáže mu ho. Teprve na další řádek piš svou odpověď, nebo pomlčku.';
/** Poučení z neshody. Stojí na vlastním řádku a začíná „Příště:“. */
const LESSON = /^[^\p{L}\n]*příště\s*:\s*(.+)$/imu;
export const MAX_LESSON = 200;
export function readLesson(text: string): { lesson?: string; rest: string } {
  const found = LESSON.exec(text), lesson = found?.[1].trim().slice(0, MAX_LESSON);
  return found && lesson ? { lesson, rest: `${text.slice(0, found.index)}${text.slice(found.index + found[0].length)}`.trim() } : { rest: text };
}

/** Jak mentor Filipa zná. Vstup, který vůbec nečekal, je taky chyba. */
export interface KnowScore { n: number; hit: number; /** Kolik by trefil ten, kdo by pokaždé řekl to samé. */ base: number; /** Posledních `LAST` a `LAST` před nimi, v podílu. */ last: number | null; before: number | null }
const LAST = 20;
export function knowScore(cases: readonly MentorCase[]): KnowScore {
  const since = Math.min(...cases.filter(item => item.guess !== undefined).map(item => item.at));
  const judged = cases.filter(item => item.guess !== undefined || (item.take && item.at >= since)).sort((a, b) => a.at - b.at);
  const hits = judged.map(item => item.guess === item.take), share = (list: readonly boolean[]) => (list.length >= LAST / 2 ? list.filter(Boolean).length / list.length : null);
  const took = judged.filter(item => item.take).length;
  return { n: judged.length, hit: hits.filter(Boolean).length, base: Math.max(took, judged.length - took), last: share(hits.slice(-LAST)), before: share(hits.slice(-2 * LAST, -LAST)) };
}
const percent = (share: number) => `${Math.round(share * 100)} %`;
export function knowText({ n, hit, base, last, before }: KnowScore): string {
  if (!n) return 'Zatím nemám žádný tip, co uděláš. První si zapíšu u další situace v okně.';
  const start = `Trefil jsem, co uděláš, u ${hit} z ${n} ${n === 1 ? 'situace' : 'situací'}.`;
  if (n < LAST) return `${start} To je zatím málo na závěr.`;
  const compare = base >= hit ? `Kdo by pokaždé řekl to samé, trefil by ${base}, takže tě zatím neznám.` : `Kdo by pokaždé řekl to samé, trefil by ${base}.`;
  return `${start} ${compare}${last !== null && before !== null ? ` Posledních ${LAST}: ${percent(last)}, předtím ${percent(before)}.` : ''}`;
}

/** Kolikrát za okno smí mentor kvůli vlastnímu vstupu zastavit graf. Čím líp Filipa zná, tím míň, nakonec vůbec. */
export function stopsAllowed(score: KnowScore): number {
  if (score.n < LAST || score.last === null || score.hit <= score.base) return 3;
  return score.last >= 0.85 ? 0 : score.last >= 0.75 ? 1 : score.last >= 0.65 ? 2 : 3;
}
