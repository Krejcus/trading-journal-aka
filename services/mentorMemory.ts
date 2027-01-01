import type { MentorSide, MentorWindow } from './mentorFacts';
import type { MentorRecord } from './mentorTraining';

/**
 * Vzpomínky mentora: všechno, co s ním Filip řešil, v jednom tvaru a doslova. Čistý kód bez
 * úložiště, aby ho mohla použít appka při skládání podkladů i nástroj agenta na Macu.
 *
 * Nejdůležitější je `visibleMemories`: v replayi se nesmí objevit nic, co by prozradilo,
 * co trh teprve udělá. Hledání i výběr jím procházejí vždycky.
 */
export type MemoryKind = 'said' | 'mentor' | 'answer' | 'rule' | 'refused' | 'prep' | 'entry' | 'result' | 'level';
export interface MentorMemory {
  id: string; kind: MemoryKind;
  /** Čas replaye. U výsledku čas zavření, dřív nebyl známý. */
  time: number;
  /** Skutečný čas zápisu v ms. */
  at: number;
  /** Kam až Filip trh v téhle session znal, když to vzniklo. Po přetočení víc než `time`. */
  known: number;
  /** Backtest, ze kterého vzpomínka je. */
  run: string;
  text: string;
  side?: MentorSide; window?: MentorWindow; order?: string; r?: number;
}
export interface MemorySource {
  id: string; name?: string; mentor?: readonly MentorRecord[] | null;
  closedTrades?: readonly { positionId?: string; pnl: number; riskAmount?: number; exitTime?: number }[] | null;
  /** Částečné zavření ještě není výsledek. */
  positions?: readonly { positionId?: string }[] | null;
}

const SIDE = { long: 'long', short: 'short', neutral: 'oba směry' } as const;
const WINDOW = { london: 'Londýn', ny: 'New York' } as const;
const signed = (r: number) => `${r > 0 ? '+' : ''}${(Math.round(r * 100) / 100).toLocaleString('cs-CZ')} R`;

/** Konec textu u obchodu, který přetočení zrušilo. */
export const UNDONE = '(zrušeno přetočením)';

/** Složí vzpomínky ze všech backtestů. Kopie backtestu nese stejná id, proto se každá vezme jednou. */
export function readMemories(sources: readonly MemorySource[]): MentorMemory[] {
  const found = new Map<string, MentorMemory>(), forgotten = new Set<string>();
  for (const source of sources) {
    const records = source.mentor ?? [], run = source.name || source.id;
    const rewinds = records.filter(record => record.kind === 'rewind');
    const horizon = (time: number, at: number) => rewinds.reduce((max, rewind) => (rewind.at <= at ? Math.max(max, rewind.from) : max), time);
    const put = (memory: Omit<MentorMemory, 'known' | 'run'>) => {
      if (memory.text.trim() && !found.has(memory.id)) found.set(memory.id, { ...memory, run, known: horizon(memory.time, memory.at) });
    };
    /** Přetočení obchod zrušilo. V archivu zůstal, ale nesmí vypadat jako platný. */
    const undone = (time: number, at: number) => (rewinds.some(rewind => rewind.at > at && rewind.time < time) ? ` ${UNDONE}` : '');
    const entries = new Map<string, Extract<MentorRecord, { kind: 'entry' }>>();
    for (const record of records) {
      const { id, time, at } = record;
      if (record.kind === 'chat') for (const line of record.talk) put({ id: line.id, kind: line.me ? 'said' : 'mentor', time: line.time, at: line.at, text: line.text });
      else if (record.kind === 'forget') forgotten.add(record.answer);
      else if (record.kind === 'rule') { put({ id, kind: 'rule', time, at, text: record.text }); if (record.replaces) forgotten.add(record.replaces); }
      else if (record.kind === 'refuse') put({ id, kind: 'refused', time, at, text: record.text });
      // Jedna odpověď může mít víc použití. Zapomíná se podle `answer`, ne podle záznamu.
      else if (record.kind === 'answer') put({ id: record.answer, kind: 'answer', time, at, side: record.side, order: record.orderId, text: record.text });
      else if (record.kind === 'prep' && !record.skipped) put({
        id, kind: 'prep', time, at, window: record.session,
        text: `Plán: ${SIDE[record.bias]}. ${[...record.watch.map(w => `${w.name} ${w.side}${w.why ? `: ${w.why}` : ''}`), ...(record.plans ?? [])].join('; ')}`,
      });
      // Jako odpověď, ne jako obchod: výsledek už znal a Astra na Macu jiný druh nezná.
      else if (record.kind === 'hindsight') put({ id, kind: 'answer', time, at, side: record.place.side, text: `Zpětně po session, když už věděl, jak to dopadlo: ${record.take ? 'vzal' : 'nevzal'} by ${record.place.side}. ${record.text}` });
      // Astra na Macu nové druhy nezná, proto jdou jako jeho odpovědi.
      else if (record.kind === 'case' && (record.why || record.lesson)) put({ id, kind: 'answer', time, at, side: record.side, text: `Situaci ${record.side}, kterou bych ${record.mine ? 'vzal' : 'nevzal'}, Filip ${record.take ? 'bral taky' : 'nebral'}. ${record.why ?? ''}${record.lesson ? ` Poučení: ${record.lesson}` : ''}` });
      else if (record.kind === 'myprep' && record.diff) put({ id, kind: 'answer', time, at, window: record.session, text: `Před session jsem řekl: ${record.text} Filip to viděl jinak: ${record.diff}${record.lesson ? ` Poučení: ${record.lesson}` : ''}` });
      else if (record.kind === 'again' && record.text) put({ id, kind: 'answer', time, at, text: `Zpětně při rozboru dne: ${record.take ? 'vzal' : 'nevzal'} by to. ${record.text}` });
      else if (record.kind === 'level') put({ id, kind: 'level', time, at, side: record.side, text: `${record.level} ${record.side}: ${record.steps === 0 ? 'cena ho nesebrala' : record.steps === 5 ? 'vyšel celý setup' : `sebraný, splněno ${record.steps} z 5 kroků`}` });
      else if (record.kind === 'entry') {
        entries.set(record.orderId, record);
        const { measure: m } = record;
        put({
          id, kind: 'entry', time, at, side: record.side, window: m?.window ?? undefined, order: record.orderId,
          text: [`Vstup ${record.side}`, record.level && `level ${record.level}`, record.tags.join(', '), m && `${m.breaks}× zlom struktury`, m?.bounce === 'band' ? 'odraz od deviace' : m?.bounce === 'level' ? 'odraz od levelu' : '', m?.fvg === 'edge' ? 'na hraně FVG' : m?.fvg === 'inside' ? 'uvnitř FVG' : '', m?.risk != null && `SL ${m.risk} b.`, m?.rr != null && `TP ${m.rr} R`].filter(Boolean).join(', ') + undone(time, at),
        });
      }
    }
    const open = new Set(source.positions?.map(position => position.positionId)), closed = new Map<string, { pnl: number; risk: number; exit: number }>();
    for (const trade of source.closedTrades ?? []) {
      // Bez času zavření nejde poznat, jestli už výsledek v replayi nastal.
      if (!trade.positionId || trade.exitTime === undefined || open.has(trade.positionId)) continue;
      const old = closed.get(trade.positionId) ?? { pnl: 0, risk: 0, exit: 0 };
      closed.set(trade.positionId, { pnl: old.pnl + trade.pnl, risk: old.risk + (trade.riskAmount || NaN), exit: Math.max(old.exit, trade.exitTime) });
    }
    for (const [order, { pnl, risk, exit }] of closed) {
      const entry = entries.get(order);
      if (!entry || !(risk > 0)) continue;
      const r = Math.round(pnl / risk * 100) / 100;
      put({ id: `result:${order}`, kind: 'result', time: exit, at: entry.at, side: entry.side, window: entry.measure?.window ?? undefined, order, r, text: `Výsledek: ${entry.side}${entry.level ? ` od ${entry.level}` : ''} skončil ${signed(r)}${undone(entry.time, entry.at)}` });
    }
  }
  return [...found.values()].filter(memory => !forgotten.has(memory.id)).sort((a, b) => a.time - b.time || a.at - b.at);
}

/** Od jaké vzdálenosti před kurzorem už Filipovo vysvětlení smí mentor znát, ale bez data a cen. */
const FAR_SECONDS = 30 * 86_400;
export type VisibleMemory = MentorMemory & { /** Vzniklo nad pozdějším obdobím, než je replay teď. Datum ani ceny se neukazují. */ later?: true };
/**
 * Co smí mentor vědět k času replaye. Pravidla platí vždycky. Z dnů, které jsou teprve před
 * kurzorem, projdou jen Filipova vlastní vysvětlení z hodně vzdálené doby, očištěná o ceny:
 * jinak by po založení staršího backtestu zapomněl všechno, co se naučil na novějším.
 */
export function visibleMemories(memories: readonly MentorMemory[], cursor: number): VisibleMemory[] {
  return memories.flatMap((memory): VisibleMemory[] => {
    if (memory.known <= cursor) return [memory];
    const own = memory.kind === 'said' || memory.kind === 'answer', rule = memory.kind === 'rule' || memory.kind === 'refused';
    if (!rule && !(own && memory.time > cursor + FAR_SECONDS)) return [];
    return [{ ...memory, later: true, text: rule ? memory.text : memory.text.replace(/\d{4,}(?:[.,]\d+)?/g, '…') }];
  });
}

const fold = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/−/g, '-');
/** Stejná věc různými slovy, jak ji Filip a mentor opravdu píšou. */
const SAME: Record<string, string> = {
  breakeven: 'be', target: 'tp', cil: 'tp', profit: 'tp', stop: 'sl', stoploss: 'sl', stopka: 'sl', stopky: 'sl', choch: 'zlom', bos: 'zlom', struktura: 'zlom', struktury: 'zlom', strukturu: 'zlom',
  pasmo: 'deviace', pasma: 'deviace', pdh: 'pdh', rrr: 'rr', nakup: 'long', prodej: 'short',
};
const NOISE = new Set('a i o u v s k z na do od po ze se si je to ta ten ty te tu tam tady uz jen jsem jsi jsme by byl bylo byla bych bys co jak kdy kdyz kde proc nebo ale tak taky pro pri me mi mu ti pak ted jako jo ne no neco vzdy jeste davam davas dava davat daval dat dal beru bral'.split(' '));
/** Hrubý základ slova: bez diakritiky a koncovky, aby „odrazu“ našlo „odraz“. */
const words = (text: string): string[] => (fold(text).match(/-?\d+(?:[.,]\d+)*|[a-z]+/g) ?? []).flatMap(word => (NOISE.has(word) ? [] : [(SAME[word] ?? word).slice(0, 5)]));
const alike = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));

const OWN: Record<MemoryKind, number> = { rule: 1.6, said: 1.4, answer: 1.5, prep: 1.1, entry: 1, result: 1, level: 0.8, refused: 0.6, mentor: 0.7 };
/** BM25: vzácné slovo váží víc než běžné a dlouhý text nevyhrává jen délkou. */
function rank<T extends MentorMemory>(memories: readonly T[], query: string): { memory: T; score: number }[] {
  const wanted = [...new Set(words(query))];
  const docs = memories.map(memory => ({ memory, terms: words(memory.text) }));
  const average = docs.reduce((sum, doc) => sum + doc.terms.length, 0) / (docs.length || 1) || 1;
  const counts = docs.map(doc => wanted.map(word => doc.terms.filter(term => alike(term, word)).length));
  const weight = wanted.map((_, i) => { const n = counts.filter(row => row[i] > 0).length; return Math.log(1 + (docs.length - n + 0.5) / (n + 0.5)); });
  return docs.flatMap(({ memory, terms }, d) => {
    const score = counts[d].reduce((sum, n, i) => sum + weight[i] * n * 2.2 / (n + 1.2 * (0.6 + 0.4 * terms.length / average)), 0) * OWN[memory.kind];
    return score > 0 ? [{ memory, score }] : [];
  }).sort((a, b) => b.score - a.score || b.memory.at - a.memory.at);
}

const WHO: Record<MemoryKind, string> = { said: 'Filip', mentor: 'ty', answer: 'Filip k obchodu', rule: 'pravidlo', refused: 'odmítnutý návrh', prep: 'Filipův plán', entry: 'obchod', result: 'obchod', level: 'level' };
/** Jeden řádek pro model. `stamp` převádí čas replaye na místní „RRRR-MM-DD HH:MM“. */
export const memoryLine = (memory: VisibleMemory, stamp: (time: number) => string): string =>
  `[${memory.later ? 'z jiného období' : stamp(memory.time)}] ${WHO[memory.kind]}: ${memory.text.replace(/\s+/g, ' ').trim()}`;

const NEAR_MS = 30 * 60_000;
/** Zpráva „jj taky bych dával“ sama nic neříká, proto se k ní přidá předchozí a další zpráva rozhovoru. */
function around(talk: readonly VisibleMemory[], memory: VisibleMemory): VisibleMemory[] {
  if (memory.later || (memory.kind !== 'said' && memory.kind !== 'mentor')) return [memory];
  const i = talk.findIndex(line => line.id === memory.id), near = (line?: VisibleMemory) => (line && line.run === memory.run && Math.abs(line.at - memory.at) <= NEAR_MS ? [line] : []);
  return [...near(talk[i - 1]), memory, ...near(talk[i + 1])];
}
const talkOf = (memories: readonly VisibleMemory[]) => memories.filter(m => !m.later && (m.kind === 'said' || m.kind === 'mentor')).sort((a, b) => a.at - b.at);

export interface MemoryQuery {
  /** Slova. Bez nich se vrací od nejnovějších. */
  text?: string; side?: MentorSide; window?: MentorWindow; kinds?: readonly MemoryKind[];
  /** Rozsah v čase replaye. */
  from?: number; to?: number; page?: number;
}
export interface MemoryPage { total: number; page: number; pages: number; text: string }
export const PAGE_CHARS = 10_000;

/** Hledání pro nástroj agenta. Kurzor je povinný, aby filtr budoucnosti nešlo vynechat. */
export function searchMemories(memories: readonly MentorMemory[], query: MemoryQuery, cursor: number, stamp: (time: number) => string, limit = PAGE_CHARS): MemoryPage {
  const visible = visibleMemories(memories, cursor), talk = talkOf(visible);
  const fits = visible.filter(m => (!query.kinds?.length || query.kinds.includes(m.kind)) && (!query.side || m.side === query.side) && (!query.window || m.window === query.window)
    // Datum vzpomínky z pozdějšího období se neprozrazuje, ani tím, že by ho našel rozsah.
    && ((query.from === undefined && query.to === undefined) || (!m.later && m.time >= (query.from ?? -Infinity) && m.time <= (query.to ?? Infinity))));
  const hits = query.text?.trim() ? rank(fits, query.text).map(hit => hit.memory) : [...fits].sort((a, b) => b.at - a.at);
  const pages: string[] = [], used = new Set<string>();
  let open = '';
  for (const hit of hits) {
    if (used.has(hit.id)) continue;
    const lines = around(talk, hit).filter(m => !used.has(m.id));
    lines.forEach(m => used.add(m.id));
    const block = lines.map(m => memoryLine(m, stamp)).join('\n').slice(0, limit);
    if (open && open.length + block.length + 2 > limit) { pages.push(open); open = ''; }
    open += (open ? '\n\n' : '') + block;
  }
  if (open) pages.push(open);
  const page = Math.min(Math.max(1, Math.floor(query.page ?? 1) || 1), Math.max(1, pages.length));
  return { total: hits.length, page, pages: pages.length, text: pages[page - 1] ?? '' };
}

export interface MemorySituation { /** Co se právě řeší: Filipova zpráva nebo událost. */ text?: string; levels?: readonly string[]; side?: MentorSide }
export const INTRO_CHARS = 8_000;
/**
 * Krátký výběr do podkladů: napřed co sedí na situaci, zbytek místa Filipova poslední vysvětlení.
 * Pravidla tu nejsou, ta jdou modelu zvlášť a celá.
 */
export function pickMemories(memories: readonly MentorMemory[], situation: MemorySituation, cursor: number, stamp: (time: number) => string, limit = INTRO_CHARS): string {
  const visible = visibleMemories(memories, cursor).filter(m => m.kind !== 'rule' && m.kind !== 'refused'), talk = talkOf(visible);
  const query = [situation.text, situation.side, ...(situation.levels ?? [])].filter(Boolean).join(' ');
  const picked = new Map<string, VisibleMemory>();
  let size = 0;
  const take = (group: readonly VisibleMemory[], room: number) => {
    const fresh = group.filter(m => !picked.has(m.id)), cost = fresh.reduce((sum, m) => sum + memoryLine(m, stamp).length + 1, 0);
    if (!fresh.length || size + cost > room) return;
    fresh.forEach(m => picked.set(m.id, m));
    size += cost;
  };
  for (const { memory } of query ? rank(visible, query).slice(0, 40) : []) take(around(talk, memory), limit * 0.7);
  for (const memory of visible.filter(m => m.kind === 'said' || m.kind === 'answer').sort((a, b) => b.at - a.at)) if (words(memory.text).length >= 5) take(around(talk, memory), limit);
  return [...picked.values()].sort((a, b) => a.at - b.at).map(m => memoryLine(m, stamp)).join('\n');
}
