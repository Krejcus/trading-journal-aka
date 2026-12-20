import { jointCategory, jointLabels, jointRequest } from './replayJointReview';
import { BACKTEST_SKIP_REASONS, type BacktestSkipNote } from './backtestSessionNotes';
import type { MentorBar } from './replayMentor';
import { directionReview, type comparePlans } from './replayPlanReview';
import { readMinutes } from './replayCandleEvidence';

type Decision = ReturnType<typeof comparePlans>[number];
type Result = {
  r: number;
  price: number;
  state: 'hit' | 'stop' | 'tie' | 'timeout' | 'pending' | 'missing';
  minute?: number;
  time?: number;
};
type Window = {
  reason?: string;
  results: Result[];
  mature: boolean;
};

const tick = (n: number) => Number.isSafeInteger(n * 4) && n > 0;
const reject = (reason: string): Window => ({ reason, results: [], mature: false });

// A skip models entry at the revealed close. The range of that minute is
// already history. Never use a stored end-of-day outcome to fill in this path.
export function skipWindow(note: BacktestSkipNote, bars: readonly MentorBar[], cursor: number): Window {
  const { marketTime: start, price, stopLoss: stop, side } = note;
  if (note.replayed || note.late || note.notedAtCursor !== start || !Number.isSafeInteger(start) ||
      start % 60 !== 0 || !Number.isFinite(cursor) || cursor < start || !Number.isFinite(note.recordedAt))
    return reject('Chybí průkazný zápis v okamžiku rozhodnutí.');
  if (!tick(price) || (side !== 'buy' && side !== 'sell')) return reject('Neplatná cena nebo směr.');
  const direction = side === 'buy' ? 1 : -1;
  if (stop == null || !tick(stop) || (price - stop) * direction <= 0)
    return reject('Chybí platný původní SL.');
  const entry = readMinutes(bars, start, 1);
  if (!entry || ![entry.open, entry.high, entry.low, entry.close].every(tick)) return reject('Chybí spolehlivá vstupní svíčka.');
  if (entry.close !== price) return reject('Zadaný vstup se liší od close. Provedení nelze potvrdit.');
  const results: Result[] = [1, 2, 3].map(r => ({ r, price: price + r * (price - stop), state: 'pending' }));
  if (!results.every(item => tick(item.price))) return reject('Cíl leží mimo platný rozsah cen.');
  const revealed = Math.min(15, Math.floor((cursor - start) / 60));
  for (let minute = 1; minute <= revealed; minute++) {
    const time = start + minute * 60;
    const bar = readMinutes(bars, time, 1);
    if (!bar || ![bar.open, bar.high, bar.low, bar.close].every(tick)) {
      for (const item of results) if (item.state === 'pending') item.state = 'missing';
      break;
    }
    const stopped = side === 'buy' ? bar.low <= stop : bar.high >= stop;
    for (const item of results) {
      if (item.state !== 'pending') continue;
      const hit = side === 'buy' ? bar.high >= item.price : bar.low <= item.price;
      if (!hit && !stopped) continue;
      // An opening gap establishes order. Otherwise OHLC cannot resolve a double touch.
      item.state = (bar.open - stop) * direction <= 0 ? 'stop'
        : (bar.open - item.price) * direction >= 0 ? 'hit'
        : stopped && hit ? 'tie' : stopped ? 'stop' : 'hit';
      item.minute = minute;
      item.time = time;
    }
    if (results.every(item => item.state !== 'pending')) break;
  }
  if (revealed === 15)
    for (const item of results) if (item.state === 'pending') item.state = 'timeout';
  return { results, mature: revealed === 15 };
}

const labels = {
  hit: 'cíl před SL', stop: 'SL před cílem', tie: 'cíl i SL ve stejné svíčce, pořadí neznámé',
  timeout: 'bez zásahu za 15 minut', pending: 'zatím bez zásahu', missing: 'neúplná minutová data',
};
export function windowText(data: Window, target?: number) {
  return data.reason ?? data.results.filter(x => !target || x.r === target)
    .map(x => x.r + 'R · ' + x.price + ' · ' + labels[x.state] + (x.minute ? ' (' + x.minute + '. minuta)' : ''))
    .join('\n');
}

const groups = {
  gained: 'Potvrzení jen po změně', lost: 'Potvrzení jen v přípravě',
  both: 'Obě podmínky splněné', neither: 'Ani jedna splněná',
};

type Reason = typeof BACKTEST_SKIP_REASONS[number];
type StudyCase = {
  row: Decision;
  data: Window;
  reasons: Reason[];
  turn?: string;
};

// Match only explicit journal labels, never infer intent from a note or later explanation.
export function requestedReasons(words: string) {
  const clean = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim();
  const question = ' ' + clean(words) + ' ';
  return BACKTEST_SKIP_REASONS.filter(tag => {
    if (tag === 'Nevím' && !/stit[ek]|duvod|kvuli|[„"«']nevim/.test(words.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')))
      return false;
    return question.includes(' ' + clean(tag) + ' ');
  });
}

function score(items: StudyCase[], r: number) {
  const result = { hits: 0, stops: 0, timeout: 0, unknown: 0, waiting: 0, excluded: 0 };
  for (const { data } of items) {
    if (data.reason) result.excluded++;
    else if (!data.mature) result.waiting++;
    else {
      const state = data.results[r - 1]?.state;
      if (state === 'hit') result.hits++;
      else if (state === 'stop') result.stops++;
      else if (state === 'timeout') result.timeout++;
      else result.unknown++;
    }
  }
  return { ...result, known: result.hits + result.stops + result.timeout };
}

type Group = ReturnType<typeof score> & { title: string; total: number };

function formatScores(groups: Group[], r: number) {
  const lines = groups.map(g => [
    g.title + ' · ' + (g.known ? g.hits + '/' + g.known : 'bez vyhodnocených případů'),
    g.stops && 'SL dřív ' + g.stops + '×', g.timeout && 'bez zásahu ' + g.timeout + '×',
    g.waiting && 'čeká ' + g.waiting + '×', g.unknown && 'nejisté ' + g.unknown + '×',
    g.excluded && 'vyřazeno ' + g.excluded + '×',
  ].filter(Boolean).join(' · '));
  return [r + 'R před původním SL do 15 minut od close', ...lines].join('\n');
}

// Compare only the two endpoints. A round trip back to the original bias
// cannot establish a different direction at the decision.
function turnReport(cases: StudyCase[], r: number) {
  const paired = cases.filter(c => c.turn);
  const selected = paired.filter(({ row }) => row.alignment?.original !== row.alignment?.active);
  const groups = [true, false].map(original => {
    const items = selected.filter(c => c.row.alignment?.original === original);
    return { title: original ? 'Shoda jen s prvním plánem' : 'Shoda jen při rozhodnutí',
      total: items.length, ...score(items, r) };
  });
  const direction = [
    'Porovnávám směr prvního plánu se směrem při vynechání.',
    paired.length > selected.length && 'Stejný směr v obou verzích ' + (paired.length - selected.length) + '×.',
    cases.length > paired.length && 'Bez spolehlivého srovnání ' + (cases.length - paired.length) + '×.',
  ].filter(Boolean).join(' ');
  const caveat = 'Modelový vstup na close bez poplatků a skluzu. Zásah cíle sám o sobě nehodnotí změnu plánu.';
  const scoreText = formatScores(groups, r);
  const text = selected.length ? [scoreText, direction, caveat].join('\n')
    : 'U žádného vynechaného obchodu nemám doložený opačný směr oproti prvnímu plánu. ' + direction;
  return { selected, groups, direction, caveat, text, scoreText };
}

const outcomes = ['lost', 'gained', 'both', 'neither'] as const;
type Outcome = typeof outcomes[number];
type Scope = Outcome | 'original' | 'active';
const scopeLabels = {
  ...jointLabels,
  original: 'Podle prvního plánu včetně shody s oběma verzemi',
  active: 'Podle plánu při rozhodnutí včetně shody s oběma verzemi',
};

export function jointWindowRequest(words: string): Scope | 'all' | 'unsupported' | undefined {
  if (!/vynech|nevza/.test(words) || !/smer|bias/.test(words) ||
      !/close|potvrzen|potvrd|podmink/.test(words)) return;
  if (requestedReasons(words).length || /priprav|pred open|premarket|predmarket|stit[ek]|bez zmen|nezmen|nejen|ne jen|ne pouze/.test(words))
    return 'unsupported';
  const specific = jointRequest(words, true);
  const both = /obou (?:verz|plan)|obe(?:ma)? (?:verz|plan)/.test(words);
  const neither = /zadn[eay] (?:verz|plan)|ani jedn/.test(words);
  if (Number(!!specific) + Number(both) + Number(neither) > 1) return 'unsupported';
  if (specific) return specific.group;
  if (both) return 'both';
  if (neither) return 'neither';
  if (/\b(jen|jenom|pouze|vyhradne|az po)\b/.test(words)) return 'unsupported';
  const original = /(?:podle|dle|s|v) (?:puvodn|prvn)\w* (?:plan|verz)|pred (?:zmenou|upravou)/.test(words);
  const active = /(?:podle|dle|s|v) (?:nov|upraven|zmenen)\w* (?:plan|verz)|(?:planu |planem )?pri (?:rozhodnuti|vynechani)|po (?:zmene|uprave) planu/.test(words);
  if (original !== active) return original ? 'original' : 'active';
  return 'all';
}

// Each skip belongs to exactly one group based on the information at its click.
// Score only after partitioning: subsequent price action cannot select the group.
function jointReport(cases: StudyCase[], r: number, only?: Scope) {
  const buckets = new Map<Scope, StudyCase[]>();
  const selected: StudyCase[] = [];
  let unpaired = 0;
  for (const item of cases) {
    const group = jointCategory(item.row);
    if (group === 'visible' || group === 'missing' || group === 'incomplete') {
      unpaired++;
      continue;
    }
    const matches = only === 'original' ? group === 'lost' || group === 'both'
      : only === 'active' ? group === 'gained' || group === 'both'
      : !only || group === only;
    if (!matches) continue;
    selected.push(item);
    const key = only ?? group;
    const bucket = buckets.get(key) ?? [];
    bucket.push(item);
    buckets.set(key, bucket);
  }
  const groups = (only ? [only] : outcomes).map(group => {
    const items = buckets.get(group) ?? [];
    return { title: scopeLabels[group], total: items.length, ...score(items, r) };
  });
  const direction = 'Směr i close u stejného obchodu podle prvního plánu a plánu při vynechání.' +
    (unpaired ? ' Bez spolehlivého porovnání ' + unpaired + '×.' : '');
  const caveat = 'Modelový vstup na close bez skluzu a poplatků. Nejasné pořadí cíle a SL nepočítám.';
  const scoreText = formatScores(groups, r);
  const text = selected.length ? [scoreText, direction, caveat].join('\n')
    : (only ? scopeLabels[only] + ' · ' : '') + 'Nemám odpovídající vynechaný obchod. ' + direction;
  return { selected, groups, direction, caveat, text, scoreText };
}

function reasonReport(cases: StudyCase[], reason: Reason, r: number) {
  const selected = cases.filter(c => c.reasons.includes(reason));
  const others = cases.filter(c => c.reasons.length && !c.reasons.includes(reason));
  const untagged = cases.length - selected.length - others.length;
  const groups = [selected, others].map((items, i) => ({
    title: i ? 'Jiné štítky bez vybraného' : reason,
    total: items.length,
    ...score(items, r),
  }));
  const alignment = directionReview(selected.map(c => c.row)).skips;
  const direction = alignment.known
    ? 'Shoda směru u „' + reason + '“ · první plán ' + alignment.original + '/' + alignment.known +
      ', při rozhodnutí ' + alignment.active + '/' + alignment.known + '.'
    : 'U tohoto štítku nemám dvojici doložených směrů plánu.';
  const caveat = [
    untagged && 'Bez přiřazeného štítku mimo srovnání ' + untagged + '×.',
    'Každý zápis počítám jednou. Rozdíl sám o sobě neukazuje, že důvod byl chybný.',
  ].filter(Boolean).join(' ');
  const scoreText = formatScores(groups, r);
  const text = selected.length ? [scoreText, direction, caveat].join('\n') : 'V této session zatím nemám vynechaný obchod se štítkem „' + reason + '“.';
  return { selected, groups, direction, caveat, text, scoreText };
}

export function skipStudy(rows: Decision[], notes: BacktestSkipNote[], bars: readonly MentorBar[], cursor: number) {
  const byId = new Map(notes.map(n => [n.id, n]));
  const cases = rows.filter(row => row.kind === 'skip' && !row.replayed).map(row => {
    const note = byId.get(row.id);
    const data = note && row.decisionKey ? skipWindow(note, bars, cursor)
      : reject('Rozhodnutí nelze jednoznačně přiřadit.');
    const stamped = !!(note && row.decisionKey && !note.replayed && !note.late &&
      note.marketTime === row.time && note.notedAtCursor === row.time && note.recordedAt === row.written);
    const reasons = stamped && note && Array.isArray(note.reasons)
      ? BACKTEST_SKIP_REASONS.filter(tag => note.reasons.includes(tag)) : [];
    const bias = (aligned: boolean) => aligned === (note?.side === 'buy') ? 'Long' : 'Short';
    const turn = stamped && row.alignment
      ? bias(row.alignment.original) + ' → ' + bias(row.alignment.active) +
        (row.alignment.original === row.alignment.active ? '' : row.alignment.original
          ? ' · shoda jen s prvním plánem' : ' · shoda jen při rozhodnutí')
      : undefined;
    return { row, data, reasons, turn, change: row.preparation?.confirmation?.change };
  });
  const byDecision = new Map(cases.map(item => [item.row.id, item.data]));
  const summary = (target?: number, onlyChanges = false) => {
    if (!cases.length) return 'Zatím nemám žádný vynechaný obchod z prvního průchodu.';
    const lines: string[] = [];
    const selected = cases.filter(item => item.change && Object.hasOwn(groups, item.change));
    const pool = onlyChanges ? selected : cases;
    if (!pool.length) return 'Nemám vynechaný obchod se srovnatelnou změnou potvrzení oproti přípravě NY.';
    const summarize = (items: typeof cases, title: string) => {
      if (!items.length) return;
      // Early hits are shown individually, but must not bias a still-open cohort.
      const { waiting, excluded: invalid } = score(items, 1);
      const scores = (target ? [target] : [1, 2, 3]).map(r => {
        const { hits, known, unknown } = score(items, r);
        return r + 'R ' + (known ? hits + '/' + known : '—')
          + (unknown ? ' (nejisté ' + unknown + ')' : '');
      });
      lines.push([title, ...scores, waiting && 'čeká na 15 minut ' + waiting, invalid && 'vyřazeno ' + invalid]
        .filter(Boolean).join(' · '));
    };
    if (!onlyChanges) summarize(cases, 'Celá session');
    if (selected.length) lines.push('Změny potvrzení oproti přípravě NY');
    for (const [key, title] of Object.entries(groups)) summarize(selected.filter(c => c.change === key), title);
    return ['Vynechané obchody · 15 minut od close', ...lines,
      'Zásahy před původním SL / vyhodnotitelné případy. Předpokládám vstup na close. Jde o pohyb ceny, bez poplatků a skluzu.'].join('\n');
  };
  const reasons = BACKTEST_SKIP_REASONS.filter(tag => cases.some(c => c.reasons.includes(tag)));
  const compareReason = (reason: Reason, target: number) => reasonReport(cases, reason, target);
  const compareTurn = (r: number) => turnReport(cases, r);
  const summarizeReports = (reports: ReturnType<typeof turnReport>[]) => {
    const first = reports[0];
    if (!first.selected.length) return first.text;
    return [...reports.map(report => report.scoreText), first.direction, first.caveat].join('\n');
  };
  const reasonSummary = (tag: Reason, targets: number[]) => summarizeReports(targets.map(r => compareReason(tag, r)));
  const turnSummary = (targets: number[]) => summarizeReports(targets.map(compareTurn));
  const compareJoint = (r: number, only?: Scope) => jointReport(cases, r, only);
  const jointSummary = (targets: number[], only?: Scope) =>
    summarizeReports(targets.map(r => compareJoint(r, only)));
  return { byDecision, summary, cases, reasons, compareReason, reasonSummary, compareTurn, turnSummary,
    compareJoint, jointSummary };

}
