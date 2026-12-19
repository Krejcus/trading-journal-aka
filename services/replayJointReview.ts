import type { comparePlans } from './replayPlanReview';

type Row = ReturnType<typeof comparePlans>[number];
type Kind = 'entry' | 'skip';

// A comparison needs two complete tests for the same decision. Even when
// only direction changed, a close already seen at revision is hindsight.
export function jointCheck(row: Row) {
  const { alignment, confirmation: c, planTime, originalTime } = row;
  if (row.replayed || row.kind === 'move' || !row.decisionKey || !alignment ||
      !c?.current || c.change === 'added' || c.change === 'removed' ||
      planTime == null || originalTime == null ||
      ![planTime, originalTime].every(t => Number.isSafeInteger(t) && t % 60 === 0))
    return { status: 'incomplete' as const };
  if (c.change === 'visible' || c.alreadyVisible) return { status: 'visible' as const };
  if (c.change === 'unknown' || c.current.status === 'unknown') return { status: 'missing' as const };
  // compareClose omits the first check if both versions use the same rule.
  const first = c.original ?? c.current;
  const describe = (aligned: boolean, met: boolean) =>
    aligned ? met ? 'směr i close' : 'jen směr' : met ? 'jen close' : 'ani směr, ani close';
  return {
    status: 'known' as const,
    original: alignment.original && first.status === 'met',
    active: alignment.active && c.current.status === 'met',
    text: 'První plán · ' + describe(alignment.original, first.status === 'met') +
      '\nPři rozhodnutí · ' + describe(alignment.active, c.current.status === 'met'),
  };
}

// A single classifier drives the counters, the full-session filter and chat.
export function jointCategory(row: Row) {
  const check = jointCheck(row);
  if (check.status !== 'known') return check.status;
  if (check.original) return check.active ? 'both' : 'lost';
  return check.active ? 'gained' : 'neither';
}

export const jointLabels = {
  lost: 'Jen podle prvního plánu',
  gained: 'Jen po změně',
  both: 'Podle obou verzí',
  neither: 'Podle žádné verze',
  visible: 'Close známý předem',
  missing: 'Neověřitelný close',
} as const;
export type JointGroup = keyof typeof jointLabels;

// The index is ordered by market minute and click. It holds every verified
// first-pass decision, including those outside the twenty most recent rows.
export function jointCases(index: ReadonlyMap<string, Row>, group: JointGroup, only?: Kind) {
  return Array.from(index.values()).filter(row =>
    (!only || row.kind === only) && jointCategory(row) === group);
}

export function jointRequest(words: string, window = false) {
  if (!/smer|bias/.test(words) || !/close|potvrzen|potvrd|podmink/.test(words) ||
      /priprav|pred open|premarket|predmarket|\bted\b|aktualn/.test(words) || (!window && /\d+\s*r\b/.test(words))) return;
  const lost = /\b(?:jen|jenom|pouze|vyhradne) (?:podle |dle |v )?(?:puvodn|prvn|pred (?:zmen|uprav))/.test(words);
  const gained = /\b(?:jen|jenom|pouze|az|vyhradne) (?:podle |dle |v )?(?:po (?:zmen|uprav)|nov[ey]|upraven|zmenen)/.test(words);
  if (lost === gained || /\bnejen|\bne jen|\bne pouze/.test(words)) return;
  const skip = /vynech|nevza/.test(words);
  const entry = /prikaz|zadal|vstup|vstoup/.test(words);
  return {
    group: lost ? 'lost' as const : 'gained' as const,
    only: skip === entry ? undefined : skip ? 'skip' as const : 'entry' as const,
  };
}

export function jointReview(rows: Row[]) {
  const count = (kind: Kind) => {
    const totals = { both: 0, gained: 0, lost: 0, neither: 0, visible: 0, incomplete: 0, missing: 0 };
    for (const row of rows) {
      if (row.replayed || row.kind !== kind) continue;
      totals[jointCategory(row)]++;
    }
    const known = totals.both + totals.gained + totals.lost + totals.neither;
    return { ...totals, known, total: known + totals.incomplete + totals.visible + totals.missing };
  };
  return { entry: count('entry'), skip: count('skip') };
}

export function jointText(review: ReturnType<typeof jointReview>, only?: Kind) {
  const lines = (['entry', 'skip'] as const).map(kind => {
    const r = review[kind];
    if (!r.total || (only && only !== kind)) return '';
    return [
      kind === 'entry' ? 'Příkazy ·' : 'Vynechané obchody ·',
      r.known && 'První plán ' + (r.both + r.lost) + '/' + r.known +
        ', při rozhodnutí ' + (r.both + r.gained) + '/' + r.known + '.',
      r.gained && 'Jen po změně ' + r.gained + '×.',
      r.lost && 'Jen původně ' + r.lost + '×.',
      r.visible && 'Close známý předem ' + r.visible + '×.',
      r.missing && 'Neověřitelný close ' + r.missing + '×.',
      r.incomplete && 'Neúplný plán nebo záznam ' + r.incomplete + '×.',
    ].filter(Boolean).join(' ');
  }).filter(Boolean);
  return lines.length ? lines.join('\n') : 'Pro toto srovnání nemám v prvním průchodu žádná rozhodnutí.';
}
