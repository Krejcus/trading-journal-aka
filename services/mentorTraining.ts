import type { MentorHunt } from './mentorHunt';
import type { BacktestClosedTrade, BacktestPosition } from './backtestTypes';
import { newYorkSessionHour } from './sessionCalendar';
import type { MentorContext, MentorSide, MentorWatch, MentorWindow } from './mentorFacts';
import type { EntryMeasure, MeasuredEntry, RuleCheck } from './mentorLearning';
import type { MentorAnswer, MentorTopic } from './mentorTalk';
import { countVerdict, noScores, type Verdict, type VerdictScores } from './mentorVerdict';

/**
 * Trénink mentora: co Filip na začátku session označil a proč, co z toho bylo a jak mu to vychází.
 *
 * Záznamy leží ve stavu session (`runtimeState.mentor`), takže se ukládají do účtu spolu s backtestem
 * a nepotřebují vlastní tabulku. Všechno ostatní (statistika, tip, shoda) se z nich jen počítá.
 */
export type MentorBias = 'long' | 'short' | 'neutral';
export type MentorRecord = { id: string; /** Čas replaye. */ time: number; at: number; /** Den už byl jednou odkrytý, do statistik nepatří. */ replayed?: boolean } & (
  | { kind: 'prep'; day: string; session: MentorWindow; bias: MentorBias; watch: MentorWatch[]; market: MentorContext | null;
      /** Mentorův tip zapsaný dřív, než viděl Filipovu volbu. Prázdný = ještě neměl z čeho tipovat. */
      guess: string[]; skipped?: boolean; /** Tvar nakresleného plánu bez cen. */ plans?: string[] }
  | { kind: 'entry'; orderId: string; side: MentorSide; level: string | null; watch: string | null; tags: string[]; plan: boolean; /** Vstup v číslech, z nich se mentor učí. */ measure?: EntryMeasure }
  /** Čeho se cena u hlídaného levelu dočkala do konce okna (0–5 kroků setupu). */
  | { kind: 'level'; watch: string; level: string; side: MentorSide; tags: string[]; steps: number }
  | { kind: 'answer'; answer: string; topic: MentorTopic; side: MentorSide; text: string; orderId?: string }
  /** Zapomenutá odpověď nebo pravidlo. */
  | { kind: 'forget'; answer: string }
  /** Pravidlo z rozhovoru, které Filip potvrdil. Platí v backtestech se stejnou strategií. */
  | { kind: 'rule'; text: string; replaces?: string; example?: MentorExample; /** Jak pravidlo pozná kód. Bez něj ho hlídá jen model. */ check?: RuleCheck }
  /** Návrh pravidla, který Filip odmítl. Mentor ho nemá nosit znovu. */
  | { kind: 'refuse'; text: string }
  /** Co mentor řekl ke vstupu, než se vědělo, jak dopadne. */
  | { kind: 'verdict'; orderId: string; verdict: Verdict; text: string }
  /** Filipův verdikt, jestli mentorův nakreslený pohled seděl. */
  | { kind: 'view'; ok: boolean }
  /** Rozhovor s mentorem, aby přežil jiný prohlížeč. Jeden záznam, nejvýš `MAX_TALK` posledních zpráv. */
  | { kind: 'chat'; talk: MentorLine[] }
  /** Hlídání na větu. `off` = Filip ho zrušil. */
  | { kind: 'hunt'; hunt: MentorHunt; text: string; off?: boolean }
  /** Podle čeho Filip v tomhle backtestu obchoduje. `base` = platí i pravidla backtestů bez vlastní strategie. */
  | { kind: 'strategy'; name: string; text: string; base: boolean }
  /** Zpětný názor na místo v grafu, když už ví, jak to dopadlo. Do obchodů ani statistik nepatří. `text` = proč. `time` je konec odkrytého úseku, ne čas místa. */
  | { kind: 'hindsight'; place: HindsightPlace; take: boolean; text: string; /** Co bylo na trhu, než se to stalo. */ market: string; /** Jak to dopadlo, spočítané při uložení. Později už svíčky nemusí být po ruce. */ after?: HindsightAfter }
  /** Zprávy z chatu už jsou v poznámce obchodu. `stamp` = otisk toho, co se připsalo. */
  | { kind: 'noted'; trade: string; stamp: string }
  /** Situace, kterou by mentor vzal, a co s ní udělal Filip. Mentorův názor a tip se zapisují dřív než Filipova odpověď. */
  | { kind: 'case'; about: string; side: MentorSide; shape: EntryMeasure; order?: { entry: number; stop?: number; target?: number }; mine: boolean; /** Kvůli téhle situaci mentor zastavil graf. */ asked?: boolean; guess?: boolean; take?: boolean; why?: string; lesson?: string }
  /** Mentorův vlastní rozbor před session, zapsaný dřív, než viděl Filipův plán. `diff` = v čem to Filip vidí jinak. */
  | { kind: 'myprep'; day: string; session: MentorWindow; text: string; bias?: MentorBias; agree?: boolean; diff?: string; lesson?: string }
  /** Zpětně z rozboru dne: vzal by to Filip znovu? */
  | { kind: 'again'; about: string; take: boolean; text: string }
  /** Návrat replaye: `from` = kam až už Filip trh viděl, `time` = kam se vrátil. */
  | { kind: 'rewind'; from: number }
);
export interface HindsightPlace { tool: string; side: MentorSide; /** Svíčka, na které by vstoupil. */ from: number; entry: number; stop?: number; target?: number }
export interface HindsightAfter { /** U pozice se SL a TP. */ result?: 'TP' | 'SL' | 'nevyplnilo se' | 'neskončilo'; r?: number; /** Nejdál pro a proti do hodiny, v bodech. */ best: number; worst: number }
export type MentorHindsight = Extract<MentorRecord, { kind: 'hindsight' }>;
export type MentorStrategy = Pick<Extract<MentorRecord, { kind: 'strategy' }>, 'name' | 'text' | 'base'>;
export interface MentorLine { id: string; time: number; at: number; me: boolean; text: string }
/** Rezerva, než paměť dostane vlastní tabulku: tři obchodní dny mají kolem 200 zpráv (asi 45 kB). */
export const MAX_TALK = 2_000;
/** Sloučí uložený rozhovor s novými zprávami. Beze změny vrací `null`, aby se zbytečně neukládalo. */
export const mergeTalk = (saved: readonly MentorLine[], lines: readonly MentorLine[]): MentorLine[] | null => {
  const known = new Set(saved.map(line => line.id)), oldest = saved.length >= MAX_TALK ? saved[0].at : 0;
  const fresh = lines.filter(line => !known.has(line.id) && line.at >= oldest);
  return fresh.length ? [...saved, ...fresh].sort((a, b) => a.at - b.at).slice(-MAX_TALK) : null;
};
/** Situace, na které Filip pravidlo vysvětlil: jeho kresby a co bylo na trhu. */
export interface MentorExample { at: string; price: number; window: MentorWindow | null; drawings: string[]; market: string }
export interface MentorRule { id: string; text: string; at: number; example?: MentorExample; check?: RuleCheck }
export type MentorPrep = Extract<MentorRecord, { kind: 'prep' }>;
export interface MentorSource { id: string; name?: string; mentor?: MentorRecord[]; closedTrades?: (Pick<BacktestClosedTrade, 'positionId' | 'pnl' | 'riskAmount' | 'entryTime'> & Partial<BacktestClosedTrade>)[]; /** Otevřené pozice: částečné zavření ještě není výsledek. */ positions?: Pick<BacktestPosition, 'positionId'>[] | null }

export const MENTOR_TAGS = ['Likvidita', 'FVG z 15m', 'S trendem', 'Proti trendu', 'VWAP', 'Už tu reagovala'] as const;
export const OWN_LEVEL = 'Vlastní hladina';
/** Od kolika příprav smí mentor tipovat a od kolika obchodů smí oponovat výsledky. */
export const GUESS_AFTER = 15;
export const OPPOSE_AFTER = 10;

/** Obchodní dny, které Filip už obchodoval v jiném backtestu: den → název backtestu. */
export const playedDays = (others: readonly MentorSource[]): Map<string, string> => {
  const days = new Map<string, string>();
  for (const source of others) for (const trade of source.closedTrades ?? []) days.set(newYorkSessionHour(trade.entryTime).day, source.name || 'jiný backtest');
  return days;
};

export const prepFor = (records: readonly MentorRecord[] | undefined, day: string, session: MentorWindow, cursor: number): MentorPrep | null => {
  let found: MentorPrep | null = null;
  for (const record of records ?? []) {
    if (record.kind === 'prep' && record.day === day && record.session === session && record.time <= cursor && (!found || record.at >= found.at)) found = record;
  }
  return found;
};

export const putRecord = (records: readonly MentorRecord[] | undefined, record: MentorRecord): MentorRecord[] =>
  [...(records ?? []).filter(old => old.id !== record.id), record];

/** Návrat replaye ruší rozhodnutí za cílem. Co Filip vysvětlil a kolikrát přetočil, platí dál. */
export const trimMentorRecords = (records: readonly MentorRecord[] | undefined, target: number, keptOrderIds: ReadonlySet<string>) =>
  records?.filter(record => record.kind === 'answer' || record.kind === 'forget' || record.kind === 'rule' || record.kind === 'refuse' || record.kind === 'view' || record.kind === 'rewind' || record.kind === 'chat' || record.kind === 'strategy' || record.kind === 'hindsight' || record.kind === 'again'
    // Co Filip k situaci napsal, platí i po přetočení. Samotný tip ne, rozhoduje se znovu.
    || (record.kind === 'case' && !!(record.why || record.lesson)) || (record.kind === 'myprep' && !!(record.diff || record.lesson))
    || (record.time <= target && ((record.kind !== 'entry' && record.kind !== 'verdict') || keptOrderIds.has(record.orderId))));

export interface MentorResult { n: number; wins: number; r: number }
export interface MentorHistory {
  preps: MentorPrep[];
  levels: Map<string, MentorResult>;
  tags: Map<string, MentorResult>;
  /** Kolikrát cena hlídaný level sebrala a kolikrát z něj byl celý setup. */
  reached: Map<string, { n: number; swept: number; complete: number }>;
  answers: MentorAnswer[];
  rules: MentorRule[];
  forgotten: Set<string>;
  /** Změřené vstupy ze všech backtestů. Známé dny ukazují zvyky, výsledek ale nemají. */
  entries: MeasuredEntry[];
  refused: string[];
  rewinds: number;
  views: { n: number; ok: number };
  /** Jak často měl mentor pravdu. Počítají se i známé dny: mentor budoucnost nezná. */
  verdicts: VerdictScores;
  /** Uzavřené obchody ze známých úseků. Do výsledků se nepočítají. */
  seenTrades: number;
  /** Zpětné názory, od nejstaršího. */
  hindsights: MentorHindsight[];
}

export const strategyOf = (records: readonly MentorRecord[] | undefined | null): MentorStrategy | null => {
  const found = records?.findLast(record => record.kind === 'strategy');
  return found?.kind === 'strategy' && found.name ? { name: found.name, text: found.text, base: found.base } : null;
};
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/**
 * Zdroje, ze kterých se mentor v tomhle backtestu učí. Pravidla i čísla patří ke strategii:
 * backtesty se stejným názvem je sdílejí a ty bez názvu tvoří dohromady tu původní.
 */
type Recorded = { mentor?: readonly MentorRecord[] | null };
export const sameStrategy = <T extends Recorded>(sources: readonly T[], current: MentorStrategy | null): T[] => sources.filter(source => {
  const other = strategyOf(source.mentor);
  return other ? !!current && sameName(other.name, current.name) : !current || current.base;
});
const RULES = new Set<MentorRecord['kind']>(['rule', 'forget', 'refuse', 'answer']);
/** Podklady pro učení. „Platí i původní pravidla“ přenáší jen pravidla a vysvětlení: obchody, přípravy a verdikty patří strategii, ve které vznikly. */
export const learningSources = (sources: readonly MentorSource[], current: MentorStrategy | null): MentorSource[] => sameStrategy(sources, current).map(source => (
  current && !strategyOf(source.mentor) ? { id: source.id, name: source.name, mentor: source.mentor?.filter(record => RULES.has(record.kind)) } : source));
/** Strategie z ostatních backtestů, ať ji Filip nemusí psát znovu. */
export const knownStrategies = (sources: readonly Recorded[]): MentorStrategy[] => {
  const found = new Map<string, MentorStrategy>();
  for (const source of sources) { const strategy = strategyOf(source.mentor); if (strategy) found.set(strategy.name.trim().toLowerCase(), strategy); }
  return [...found.values()];
};

export function mentorHistory(sources: readonly MentorSource[]): MentorHistory {
  const history: MentorHistory = { preps: [], levels: new Map(), tags: new Map(), reached: new Map(), answers: [], rules: [], forgotten: new Set(), entries: [], refused: [], rewinds: 0, views: { n: 0, ok: 0 }, verdicts: noScores(), seenTrades: 0, hindsights: [] };
  const count = (map: Map<string, MentorResult>, key: string, r: number) => {
    const old = map.get(key) ?? { n: 0, wins: 0, r: 0 };
    map.set(key, { n: old.n + 1, wins: old.wins + (r > 0 ? 1 : 0), r: old.r + r });
  };
  const judged = new Set<string>(), answers = new Map<string, MentorAnswer>(), entries = new Map<string, MeasuredEntry>();
  for (const source of sources) {
    const results = new Map<string, { pnl: number; risk: number; exit?: number }>(), running = new Set(source.positions?.map(position => position.positionId));
    for (const trade of source.closedTrades ?? []) {
      if (!trade.positionId) continue;
      const old: { pnl: number; risk: number; exit?: number } = results.get(trade.positionId) ?? { pnl: 0, risk: 0 };
      results.set(trade.positionId, { pnl: old.pnl + trade.pnl, risk: old.risk + (trade.riskAmount || NaN), ...(trade.exitTime === undefined ? {} : { exit: Math.max(old.exit ?? 0, trade.exitTime) }) });
    }
    // Pozice nese id příkazu, který ji otevřel.
    const resultOf = (orderId: string) => { const sum = results.get(orderId); return sum && !running.has(orderId) && sum.risk > 0 ? sum.pnl / sum.risk : null; };
    const preps = new Map<string, MentorPrep>();
    for (const record of source.mentor ?? []) {
      if (record.kind === 'chat' || record.kind === 'strategy' || record.kind === 'case' || record.kind === 'myprep' || record.kind === 'again') continue;
      if (record.kind === 'hindsight') { if (!history.hindsights.some(known => known.id === record.id)) history.hindsights.push(record); continue; }
      // Kopie backtestu nese stejné příkazy, proto podle id.
      if (record.kind === 'entry' && record.measure) {
        const r = resultOf(record.orderId), exit = r === null ? undefined : results.get(record.orderId)!.exit;
        entries.set(record.orderId, { id: record.orderId, time: record.time, measure: record.measure, r: record.replayed ? null : r, ...(exit === undefined ? {} : { exit }), ...(record.replayed && r !== null ? { knownR: r } : {}) });
      }
      if (record.kind === 'verdict') {
        const r = resultOf(record.orderId);
        if (r !== null && !judged.has(record.orderId)) { judged.add(record.orderId); countVerdict(history.verdicts, record.verdict, r); }
      } else if (record.kind === 'refuse') history.refused.push(record.text);
      else if (record.kind === 'forget') history.forgotten.add(record.answer);
      else if (record.kind === 'rule') {
        // Kopie backtestu i archiv nesou stejné pravidlo.
        if (history.rules.some(rule => rule.id === record.id)) continue;
        history.rules.push({ id: record.id, text: record.text, at: record.at, ...(record.example ? { example: record.example } : {}), ...(record.check ? { check: record.check } : {}) });
        if (record.replaces) history.forgotten.add(record.replaces);
      }
      else if (record.kind === 'answer') {
        const r = record.orderId && !record.replayed ? resultOf(record.orderId) : null, old = answers.get(record.answer);
        answers.set(record.answer, {
          id: record.answer, topic: record.topic, side: record.side, text: old?.text ?? record.text, marketTime: old?.marketTime ?? record.time,
          recordedAt: Math.min(old?.recordedAt ?? Infinity, record.at), used: (old?.used ?? 0) + 1,
          results: r === null ? old?.results : { ...old?.results, [record.orderId!]: r },
        });
      } else if (record.kind === 'view') history.views = { n: history.views.n + 1, ok: history.views.ok + (record.ok ? 1 : 0) };
      else if (record.kind === 'rewind') history.rewinds += 1;
      else if (record.replayed) {
        if (record.kind === 'entry' && results.has(record.orderId)) history.seenTrades += 1;
      }
      else if (record.kind === 'prep') {
        const key = `${record.day}:${record.session}`, old = preps.get(key);
        // Úprava hned po přípravě je oprava. Pozdější už ví, co trh udělal, a do učení nepatří.
        if (!record.skipped && (!old || (record.at >= old.at && record.time - old.time <= 15 * 60))) {
          preps.set(key, old ? { ...record, time: old.time, guess: old.guess } : record);
        }
      } else if (record.kind === 'level') {
        const old = history.reached.get(record.level) ?? { n: 0, swept: 0, complete: 0 };
        history.reached.set(record.level, { n: old.n + 1, swept: old.swept + (record.steps > 0 ? 1 : 0), complete: old.complete + (record.steps === 5 ? 1 : 0) });
      } else if (record.kind === 'entry') {
        const r = resultOf(record.orderId);
        if (r === null) continue;
        if (record.level) count(history.levels, record.level, r);
        for (const tag of record.tags) count(history.tags, tag, r);
      }
    }
    history.preps.push(...preps.values());
  }
  history.hindsights.sort((a, b) => a.at - b.at);
  history.entries = [...entries.values()].sort((a, b) => a.time - b.time);
  history.answers = [...answers.values()].filter(answer => !history.forgotten.has(answer.id)).sort((a, b) => a.recordedAt - b.recordedAt);
  history.rules = history.rules.filter(rule => !history.forgotten.has(rule.id)).sort((a, b) => a.at - b.at);
  return history;
}

/** Název pro statistiku: vlastní hladiny se počítají dohromady, protože každá má jinou cenu. */
export const watchGroup = (watch: Pick<MentorWatch, 'name' | 'own'>) => (watch.own ? OWN_LEVEL : watch.name);

/**
 * Na co by se podle dosavadních příprav Filip díval. Level se tipne, když si ho vybral aspoň
 * v polovině stejných oken, kde byl k dispozici. Je to četnost, ne porozumění.
 */
export function guessWatch(history: MentorHistory, session: MentorWindow, available: readonly string[]): string[] {
  const past = history.preps.filter(prep => prep.session === session && prep.market);
  if (past.length < GUESS_AFTER) return [];
  return available.filter(name => {
    const offered = past.filter(prep => prep.market!.levels.some(level => level.name === name));
    return offered.length >= 5 && offered.filter(prep => prep.watch.some(w => w.name === name)).length / offered.length >= 0.5;
  });
}

/** V kolika přípravách mentor tipoval přesně tytéž levely (vlastní hladiny tipovat neumí). */
export function mentorAgreement(history: MentorHistory): { n: number; same: number } {
  const guessed = history.preps.filter(prep => prep.guess.length > 0);
  const same = guessed.filter(prep => {
    const chosen = new Set(prep.watch.filter(w => !w.band).map(w => w.name));
    return chosen.size === prep.guess.length && prep.guess.every(name => chosen.has(name));
  });
  return { n: guessed.length, same: same.length };
}

/** Lokální a účtová paměť dohromady. Účet přidává to, co tenhle prohlížeč nezná. */
export const mergeAnswers = (local: readonly MentorAnswer[], history: MentorHistory): MentorAnswer[] => {
  const known = new Set(local.map(answer => answer.id));
  return [...local.filter(answer => !history.forgotten.has(answer.id)), ...history.answers.filter(answer => !known.has(answer.id))]
    .sort((a, b) => a.recordedAt - b.recordedAt);
};
