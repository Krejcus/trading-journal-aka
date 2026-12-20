import { planDifferences, type comparePlans, type planVersions } from './replayPlanReview';
import { decisionMarks } from './replayDecisionMarks';
import type { Anchor, Turn } from './replayMentor';
import type { MinuteSources } from './replayCandleEvidence';

type Rows = ReturnType<typeof comparePlans>;
type Versions = ReturnType<typeof planVersions>;
type Row = Rows[number];
type Addition = { time: number; created: number; target: Anchor; text: string };
export const pairGroups = {
  all: 'Všechna rozhodnutí', entry: 'Zadané příkazy', skip: 'Vynechané obchody',
};
export type PairGroup = keyof typeof pairGroups;

function alignment(row: Row) {
  if (row.kind === 'move') return row.clickAction;
  const direction = (match: boolean) => match ? 've směru' : 'proti směru';
  const check = row.confirmation?.current;
  return [
    row.clickAction,
    row.alignment ? 'Původně ' + direction(row.alignment.original) +
      ', při kliknutí ' + direction(row.alignment.active) + '.' : 'Směr nelze spolehlivě porovnat.',
    check && (row.confirmation?.alreadyVisible ? 'Close známý už při zápisu plánu. Nezapočítávám ho.'
      : check.status === 'met' ? 'Close potvrzen.' : check.status === 'missed' ? 'Close nepotvrzen.' : 'Close nelze ověřit.'),
  ].filter(Boolean).join(' ');
}

function changesBetween(versions: Versions, a: Row, b: Row) {
  if (a.planTime == null || b.planTime == null || a.clickAt == null || b.clickAt == null)
    return 'Pro obě rozhodnutí nemám spolehlivě určený plán.';
  const start = a.clickAt, end = b.clickAt;
  const known = versions.filter(v => !v.replayed && v.time <= b.time && v.written < end);
  const initial = known.filter(v => v.time <= a.time && v.written < start).at(-1);
  // A backdated save or a write ahead of the replay cursor cannot be
  // attributed to the interval even if it is visible by the second click.
  if (!initial || known.some(v => v.written === start ||
      (v.written < start ? v.time > a.time : v.time < a.time)))
    return 'Čas zápisu a Replaye si odporují. Změny plánu nelze seřadit.';
  let previous = initial;
  let changes = 0;
  for (const v of known) {
    if (v.written <= start) continue;
    if (planDifferences(previous, v).length) changes++;
    previous = v;
  }
  if (!changes) return 'Mezi rozhodnutími se zapsaný plán nezměnil.';
  const delta = planDifferences(initial, previous);
  return ['Počet změn plánu · ' + changes,
    ...(delta.length ? delta : ['Při druhém kliknutí byl plán zpět ve výchozí podobě této dvojice.']),
  ].join('\n');
}

export function decisionPair(
  rows: Rows, versions: Versions, visible: Turn[], sources: MinuteSources, symbol: string,
  group: PairGroup, first: boolean,
) {
  const selected = rows.filter(r => !r.replayed && (group === 'all' || group === r.kind));
  const b = selected[0], a = selected.at(first ? -1 : 1);
  if (!a || !b || selected.length < 2)
    return { error: 'Pro tuto volbu potřebuji alespoň dvě rozhodnutí z prvního průchodu.' } as const;
  const tied = (row: Row) => selected.some(other => other !== row && other.time === row.time &&
    (other.clickAt == null || other.clickAt === row.clickAt));
  const start = a.clickAt, end = b.clickAt;
  if (start == null || end == null || start >= end || tied(a) || tied(b))
    return { error: 'Pořadí kliknutí nelze spolehlivě určit. Dvojici nehodnotím.' } as const;

  const before = decisionMarks(a, visible, sources, symbol);
  const after = decisionMarks(b, visible, sources, symbol);
  if (!before || !after) return { error: 'Chybí ověřený záznam rozhodnutí.' } as const;
  const prior = new Set(before.map(m => m.id));
  const additions: Addition[] = [];
  let shared = 0, fresh = 0, comments = 0;
  for (const mark of after) {
    if (prior.has(mark.id)) {
      shared++;
      for (const note of mark.comments ?? []) {
        if (note.created <= start || note.time < a.time) continue;
        comments++;
        additions.push({ time: note.time, created: note.created, target: mark.target,
          text: 'Doplnění ke starší kresbě · ' + mark.label + '\n„' + note.text + '“' });
      }
    } else if (mark.created > start && mark.time >= a.time) {
      fresh++;
      additions.push({ time: mark.time, created: mark.created, target: mark.target,
        text: [mark.label, mark.detail, ...mark.notes.map(n => '„' + n + '“')].join('\n') });
    }
  }
  additions.sort((x, y) => x.time - y.time || x.created - y.created);
  const duration = (b.time - a.time) / 60;
  const title = duration ? 'Odstup v Replayi · ' + duration + ' min' : 'Obě kliknutí ve stejné minutě Replaye';
  const summary = [
    title, '1 · ' + alignment(a), '2 · ' + alignment(b), changesBetween(versions, a, b),
    'Společné značky · ' + shared + '  /  nové · ' + fresh + '  /  doplnění ke starším · ' + comments,
    shared < before.length && 'Část starších značek už nelze jednoznačně přiřadit.',
  ].filter(Boolean).join('\n');
  return {
    summary, additions, shared, fresh, comments,
    before: a.time, after: b.time,
    reply: [summary, additions.length > 3 && 'Poslední tři záznamy mezi kliknutími',
      ...additions.slice(-3).map(item => item.text),
      additions.length > 0 && 'Ze samotného pořadí nepoznám, co tě vedlo k druhému rozhodnutí.',
    ].filter(Boolean).join('\n'),
  };
}

export function pairQuestion(words: string) {
  if (!/rozhod|vstup|prikaz|vynech|nevzat/.test(words) || /\d+\s*r\b/.test(words)) return;
  if (/verz|prvni plan|posledni plan|prvn[iy] (?:zon|znack|kresb|svic)/.test(words)) return;
  const first = /prvni.*posledn|posledn.*prvni/.test(words);
  if (!first && !/posledn\w* (?:dv[eao]|2\b)|(?:dve|dva|2) posledn|predposledn/.test(words)) return;
  if (!/porov|srov|rozdil|mezi|zmen|pribyl|lisil|jinak/.test(words)) return;
  const skip = /vynech|nevzat/.test(words);
  const entry = /vstup|prikaz/.test(words);
  const group: PairGroup = skip ? 'skip' : entry ? 'entry' : 'all';
  return { group, first };
}
