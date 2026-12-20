import { explainMark } from './replayAstraInk';
import type { InkChoice, InkDecision, InkGroup, InkKind } from './replayAstraInk';

// Only these phrases may cross a replay boundary. No free text, prices,
// instrument levels, dates, trade outcome, screenshots or saved vertices.
export const meanings = {
  band: [
    ['context', 'Jen kontext', 'Reakce na první odchylku VWAP je kontext.'],
    ['required', 'Podmínka', 'Pro vstup vyžaduji reakci na první odchylku VWAP.'],
  ],
  structure: [
    ['close', 'Čekám na close', 'Průraz musí potvrdit uzavření svíčky.'],
    ['wick', 'Stačí knot', 'Pro průraz mi stačí překročení úrovně knotem.'],
  ],
  gap: [
    ['edge', 'Hrana zóny', 'U FVG sleduji návrat k bližší hraně.'],
    ['half', 'Polovina', 'U FVG sleduji návrat do poloviny zóny.'],
  ],
  stop: [
    ['swing', 'Podle swingu', 'Při rozboru stop lossu kontroluji potvrzený swing.'],
    ['fixed', 'Vlastní SL', 'Stop loss posuzuji nezávisle na swingu.'],
  ],
  target: [
    ['vwap', 'Podle VWAP', 'Cíl porovnávám s VWAP při rozhodnutí.'],
    ['fixed', 'Vlastní cíl', 'Cíl posuzuji nezávisle na VWAP.'],
  ],
  variant: [['compare', 'Porovnat', 'Při rozboru SL chci vidět i alternativní swing.']],
  missedGap: [['retest', 'Návrat do FVG', 'U vynechaného vstupu ověřuji, zda se cena vrátila do FVG.']],
  missing: [['close', 'Čekám na close', 'U vynechaného vstupu rozlišuji dotyk a potvrzený close.']],
} as const;
export type InkPolicy = { rank: 0 | 1; meaning: string };
export type InkRules = Partial<Record<InkKind, InkPolicy>>;
export type InkRecord = InkPolicy & {
  key: string;
  clarified?: boolean;
  at: number;
  available: number;
  kind: InkKind;
  selected: string;
  reason: string;
  status: 'accepted' | 'corrected' | 'dismissed';
  written: number;
  price: number;
  time: number;
};
export type InkMemory = { rules: InkRules; records: InkRecord[] };
export const noInk: InkMemory = { rules: {}, records: [] };
export const inkKey = (d: InkDecision, kind: InkKind) => JSON.stringify([d.run, d.source, d.time, kind]);
const validKind = (k: string): k is InkKind => Object.hasOwn(meanings, k);
const policy = (k: InkKind, p: InkPolicy) =>
  !!p && (p.rank === 0 || p.rank === 1) && meanings[k].some((a) => a[0] === p.meaning);
export function validInk(m: InkMemory) {
  return (
    !!m &&
    !!m.rules &&
    typeof m.rules === 'object' &&
    !Array.isArray(m.rules) &&
    Object.entries(m.rules).every(
      ([k, r]) =>
        validKind(k) && policy(k, r) && Object.keys(r).every((a) => a === 'rank' || a === 'meaning'),
    ) &&
    Array.isArray(m.records) &&
    m.records.every(
      (r) =>
        !!r &&
        validKind(r.kind) &&
        policy(r.kind, r) &&
        (r.clarified === undefined || typeof r.clarified === 'boolean') &&
        typeof r.key === 'string' &&
        r.key.length <= 1100 &&
        typeof r.reason === 'string' &&
        r.reason.length <= 240 &&
        typeof r.selected === 'string' &&
        r.selected.length <= 90 &&
        ['accepted', 'corrected', 'dismissed'].includes(r.status) &&
        [r.time, r.at, r.available, r.written].every((x) => Number.isSafeInteger(x) && x > 0) &&
        r.time <= r.at &&
        r.at <= r.available &&
        Number.isFinite(r.price),
    ) &&
    new Set(m.records.map((r) => r.key)).size === m.records.length
  );
}
export function ruleText(kind: InkKind, p: InkPolicy) {
  const meaning = meanings[kind].find((t) => t[0] === p.meaning)?.[2] ?? '';
  const position =
    kind === 'band'
      ? 'reakci'
      : kind === 'structure'
        ? 'průraz'
        : kind === 'gap' || kind === 'missedGap'
          ? 'zónu'
          : kind === 'variant'
            ? 'alternativu'
            : 'hladinu';
  return (
    meaning +
    (p.rank === 1
      ? ' Ze dvou možností upřednostním ' +
        (kind === 'variant' ? 'druhou nejbližší' : 'předchozí') +
        ' ' +
        position +
        '.'
      : '')
  );
}
export function inkPrinciples(rules: InkRules) {
  return (Object.keys(meanings) as InkKind[]).flatMap((k) => (rules[k] ? [ruleText(k, rules[k]!)] : []));
}
export function resolveMark(group: InkGroup, m: InkMemory, d: InkDecision, at: number, modelId?: string) {
  const { kind, choices } = group;
  const record = m.records.find(
    (r) => r.key === inkKey(d, kind) && r.available <= at && choices.some((c) => r.selected === c.id),
  );
  const rule = m.rules[kind];
  const model = choices.find((c) => c.id === modelId);
  const mark =
    choices.find((c) => c.id === record?.selected) ?? (rule ? choices[rule.rank] : model) ?? choices[0];
  return {
    mark,
    record,
    rule,
    meaning: record?.meaning ?? rule?.meaning ?? meanings[kind][0][0],
    applied: !!rule && !!choices[rule.rank] && !record,
  };
}
export function inkFeedback(
  m: InkMemory,
  d: InkDecision,
  g: InkGroup,
  at: number,
  initial: InkChoice,
  selected: InkChoice,
  meaning: string,
  reason: string,
  scope: 'local' | 'strategy' | 'dismiss',
  written: number,
  initialMeaning = meanings[g.kind][0][0] as string,
): InkMemory {
  const { kind, choices } = g;
  const rank = choices.indexOf(selected);
  if (
    at < d.time ||
    selected.known > d.time ||
    !choices.includes(initial) ||
    selected.kind !== kind ||
    (rank !== 0 && rank !== 1)
  )
    return m;
  const key = inkKey(d, kind);
  const prev = m.records.find((r) => r.key === key);
  if (prev && prev.available > at) return m;
  const pick = { rank, meaning } as InkPolicy;
  const record: InkRecord = {
    ...pick,
    key,
    kind,
    ...(g.clarified ? { clarified: true } : {}),
    available: at,
    at: d.time,
    written,
    selected: selected.id,
    price: explainMark(selected, meaning).focus.price,
    time: explainMark(selected, meaning).focus.time,
    reason: scope === 'dismiss' ? '' : reason.trim().slice(0, 240),
    status:
      scope === 'dismiss'
        ? 'dismissed'
        : initial.id !== selected.id || meaning !== initialMeaning || prev?.status === 'corrected'
          ? 'corrected'
          : 'accepted',
  };
  const opposite = kind === 'missing' ? 'missedGap' : kind === 'missedGap' ? 'missing' : undefined;
  const old = opposite ? inkKey(d, opposite) : undefined;
  if (old && m.records.some((r) => r.key === old && r.available > at)) return m;
  const after = {
    rules: scope === 'strategy' ? { ...m.rules, [kind]: pick } : m.rules,
    records: m.records.filter((r) => r.key !== key && r.key !== old).concat(record),
  };
  return validInk(after) ? after : m;
}
export function removeInkRule(m: InkMemory, kind: InkKind): InkMemory {
  const rules = { ...m.rules };
  delete rules[kind];
  return { ...m, rules };
}
export function inkCounts(m: InkMemory, at: number) {
  const counts = { accepted: 0, corrected: 0, dismissed: 0 };
  for (const record of m.records) if (record.available <= at) counts[record.status]++;
  return counts;
}
