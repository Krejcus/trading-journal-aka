import { readMinutes } from './replayCandleEvidence';
import type { MentorBar } from './replayMentor';

export const closeFrames = [1, 2, 5, 15] as const;
export type CloseRule = {
  minutes: (typeof closeFrames)[number];
  relation: 'above' | 'below';
  price: string;
};

// NQ and MNQ share a quarter-point tick. Never round a user's threshold.
export function rulePrice(raw: string): number | undefined {
  if (typeof raw !== 'string' || !/^\d{1,8}([.,]\d{1,2})?$/.test(raw.trim())) return;
  const price = Number(raw.trim().replace(',', '.'));
  return price > 0 && Number.isSafeInteger(price * 4) ? price : undefined;
}

export function ruleLabel(rule: CloseRule) {
  return rule.minutes + 'm close ' + (rule.relation === 'above' ? 'nad ' : 'pod ') + rule.price;
}

// A decision is stamped with the opening timestamp of the last revealed minute.
// Test the last *complete* bucket at that timestamp, never today's final bar.
export function checkClose(rule: CloseRule, bars: readonly MentorBar[], time: number) {
  const price = rulePrice(rule.price);
  if (
    price == null ||
    !closeFrames.includes(rule.minutes) ||
    !['above', 'below'].includes(rule.relation) ||
    !Number.isSafeInteger(time) ||
    time % 60 !== 0
  )
    return { status: 'unknown' as const, text: 'Podmínku nebo čas rozhodnutí nelze ověřit.' };
  const span = rule.minutes * 60;
  const start = Math.floor((time + 60) / span) * span - span;
  const bar = readMinutes(bars, start, rule.minutes);
  const label = ruleLabel(rule);
  if (!bar) return { status: 'unknown' as const, text: label + ' · Chybí souvislá minutová data.' };
  const above = rule.relation === 'above';
  const met = above ? bar.close > price : bar.close < price;
  const wick = above ? bar.high > price : bar.low < price;
  const reason = met
    ? 'Splněno'
    : bar.close === price
      ? 'Close přesně na hranici nestačí'
      : wick
        ? 'Cena prošla přes úroveň, close ji nepotvrdil'
        : 'Nesplněno';
  return {
    status: met ? ('met' as const) : ('missed' as const),
    time: start,
    close: bar.close,
    frame: rule.minutes + 'm',
    price,
    text: label + ' · ' + reason + '. Poslední uzavřená svíčka měla close ' + bar.close + '.',
  };
}

export function compareClose(
  initial: CloseRule | undefined,
  active: CloseRule | undefined,
  bars: readonly MentorBar[],
  time: number,
  ruleTime?: number,
) {
  const changed =
    initial &&
    (!active ||
      active.minutes !== initial.minutes ||
      active.relation !== initial.relation ||
      rulePrice(initial.price) !== rulePrice(active.price));
  const original = changed ? checkClose(initial, bars, time) : undefined;
  const current = active ? checkClose(active, bars, time) : undefined;
  const alreadyVisible = !!(
    active &&
    current?.time != null &&
    ruleTime != null &&
    current.time + (active.minutes - 1) * 60 <= ruleTime
  );
  const change = assessChange(original, current, initial, active, ruleTime);
  const text = [
    change && changeLabel[change],
    alreadyVisible && 'Close byl známý už při zápisu této verze plánu. Do počtu potvrzení ho nezahrnuji.',
    original && 'Původní podmínka · ' + original.text,
    current && 'Při rozhodnutí · ' + current.text,
    original && !current && 'Při rozhodnutí už plán cenovou podmínku neobsahoval.',
    !initial && current && 'Původní plán cenovou podmínku neobsahoval.',
  ]
    .filter(Boolean)
    .join('\n');
  return { original, current, alreadyVisible, change, text };
}

// Compare only changes to an explicit rule. Both outcomes must still have
// been unknown at revision, including when switching to a shorter timeframe.
function assessChange(
  original: ReturnType<typeof checkClose> | undefined,
  current: ReturnType<typeof checkClose> | undefined,
  initial: CloseRule | undefined,
  active: CloseRule | undefined,
  revisedAt?: number,
) {
  if (!initial && active) return 'added';
  if (initial && !active) return 'removed';
  if (!original || !current || !initial || !active) return;
  if (
    original.time == null || current.time == null ||
    revisedAt == null || !Number.isSafeInteger(revisedAt) || revisedAt % 60 !== 0
  ) return 'unknown';
  if (
    original.time + (initial.minutes - 1) * 60 <= revisedAt ||
    current.time + (active.minutes - 1) * 60 <= revisedAt
  ) return 'visible';
  if (original.status === 'met') return current.status === 'met' ? 'both' : 'lost';
  return current.status === 'met' ? 'gained' : 'neither';
}

export const changeLabel = {
  gained: 'Potvrzení jen podle nové podmínky.',
  lost: 'Potvrzení jen podle původní podmínky.',
  both: 'Obě podmínky byly splněné.',
  neither: 'Ani jedna podmínka nebyla splněná.',
  visible: 'Mimo srovnání změn. Při úpravě už byl známý alespoň jeden z obou závěrů.',
  unknown: 'Změnu nelze vyhodnotit kvůli neúplným údajům.',
  added: '',
  removed: '',
};

export function closeChanges(
  rows: readonly { kind: string; replayed: boolean; confirmation?: ReturnType<typeof compareClose> }[],
) {
  const count = (kind: 'entry' | 'skip') => {
    const totals = { gained: 0, lost: 0, both: 0, neither: 0, visible: 0, unknown: 0, added: 0, removed: 0 };
    for (const row of rows) {
      const change = row.confirmation?.change;
      if (!row.replayed && row.kind === kind && change) totals[change]++;
    }
    const known = totals.gained + totals.lost + totals.both + totals.neither;
    return { ...totals, known };
  };
  return { entry: count('entry'), skip: count('skip') };
}

export function closeChangeText(
  review: ReturnType<typeof closeChanges>, only?: 'entry' | 'skip', preparation = false,
) {
  const line = (kind: 'entry' | 'skip') => {
    if (only && only !== kind) return '';
    const r = review[kind];
    const parts = [
      r.known && (preparation ? 'Podle přípravy splněno ' : 'Původně splněno ') + (r.both + r.lost) + '/' + r.known +
        ', po změně ' + (r.both + r.gained) + '/' + r.known + '.',
      r.gained && 'Jen po změně ' + r.gained + '×.',
      r.lost && (preparation ? 'Jen podle přípravy ' : 'Jen původně ') + r.lost + '×.',
      r.visible && 'Mimo srovnání kvůli známému close ' + r.visible + '×.',
      r.unknown && 'Neúplné údaje ' + r.unknown + '×.',
      r.added && 'Podmínka přidána ' + r.added + '×.',
      r.removed && 'Podmínka odebrána ' + r.removed + '×.',
    ].filter(Boolean);
    return parts.length ? (kind === 'entry' ? 'Zadané příkazy' : 'Vynechané obchody') + ' · ' + parts.join(' ') : '';
  };
  const lines = [line('entry'), line('skip')].filter(Boolean);
  return lines.length
    ? [...lines, 'Počítám rozhodnutí se změnou podmínky pro close. Ziskovost tím nehodnotím.'].join('\n')
    : '';
}
