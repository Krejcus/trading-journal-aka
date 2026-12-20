import { validInk, inkPrinciples, type InkMemory } from './replayInkMemory';
import { isMethod, methodText, type Principle } from './replayStrategy';
import {
  backtestNoteSessionAt,
  type BacktestNoteSession,
  type BacktestSkipNote,
} from './backtestSessionNotes';
import { timeframeBucketStart, type MarketTimeframe } from './marketDataCalculations';
import {
  patternFor,
  similarReasons,
  studyIdea,
  type StudyIdea,
  type StudyNote,
  type StudySetup,
} from './replayStudy';

// Personal memory for a single verified owner/account, strategy and market.
// The run id is a local reference for corrections and never enters model context.
export type PlaybookExample = {
  source: string;
  run: string;
  note: string;
  origin: 'practice' | 'order' | 'skip';
  side: StudySetup['side'];
  frame: string;
  pattern?: string;
  bias?: string;
  time: number;
  available: number;
  written: number;
  reason: string;
  review?: {
    reason: string;
    at: number;
    written: number;
    kind: 'confirmed' | 'corrected' | 'manual';
    standalone: boolean;
  };
};
export type PlaybookRule = {
  pattern: string;
  text: string;
  available: number;
  written: number;
};
export type PlaybookData = {
  drawings?: InkMemory;
  version: 1;
  samples: PlaybookExample[];
  rules: PlaybookRule[];
  useWithAstra: boolean;
  useInChat?: boolean;
  afterTrade?: boolean;
  method?: Principle[];
  activeCoach?: boolean;
  reviewImage?: boolean;
};
export type PlaybookGroup = {
  key: string;
  pattern?: string;
  title: string;
  session: BacktestNoteSession;
  side: StudySetup['side'];
  frame: string;
  examples: PlaybookExample[];
  skips: number;
  unique: number;
  attempts: number;
  variants: string[];
  rule?: PlaybookRule;
};
export type PlaybookView = {
  drawingRules?: string[];
  method?: Principle[];
  groups: PlaybookGroup[];
  general?: PlaybookRule;
  total: number;
  attempts: number;
  situations: number;
};
export const emptyPlaybook = (): PlaybookData => ({ version: 1, samples: [], rules: [], useWithAstra: true });
export function setPlaybookSharing(
  data: PlaybookData,
  target: 'astra' | 'chat',
  enabled: boolean,
): PlaybookData {
  // Chat is a separate, persistent opt-in. Re-enabling analysis alone
  // never restores chat sharing after it was revoked.
  if (target === 'chat') return { ...data, useInChat: enabled && data.useWithAstra };
  return {
    ...data,
    ...(enabled ? {} : { afterTrade: false, ...(data.reviewImage ? { reviewImage: false } : {}) }),
    useWithAstra: enabled,
    useInChat: enabled && data.useInChat === true,
  };
}
export const strategyName = (input?: string) => input?.normalize('NFC').trim().replace(/\s+/gu, ' ') || '';
const canonical = (s: string) => strategyName(s).toLocaleLowerCase('cs');
export function playbookKey(owner: string | null, accountId: string, market: string, strategy?: string) {
  return owner?.trim() && accountId.trim() && market.trim()
    ? 'at:replay-playbook:v1:' + JSON.stringify([owner, accountId, market, canonical(strategy ?? '')])
    : null;
}
const finiteTime = (t: number) =>
  Number.isSafeInteger(t) && t > 0 && Number.isFinite(new Date(t * 1000).getTime());
const text = (v: unknown, n: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= n;
const labels: Record<string, string> = {
  sweep: 'Výběr likvidity',
  break: 'Průraz fraktálu',
  fvg: '5m FVG',
  box: 'Vlastní zóna',
  trend: 'Průraz trendovky',
  formingTrend: 'Přechod přes trendovku před uzavřením 5m',
};
const frameValid = (f: string) => typeof f === 'string' && /^(?:[1-9]\d{0,4}[smhd]?|D|W|M)$/.test(f);
const validPattern = (value: string) => {
  if (!text(value, 120)) return false;
  const [side, frame, bias, ...keys] = value.split('|');
  return (
    ['buy', 'sell'].includes(side) &&
    frameValid(frame) &&
    ['long', 'short', 'neutral', '-'].includes(bias) &&
    keys.length > 0 &&
    (!keys.includes('formingTrend') || (frame === '5m' && !keys.includes('trend'))) &&
    keys.every((k) => Object.hasOwn(labels, k)) &&
    keys.length === new Set(keys).size
  );
};
const ruleValid = (r: PlaybookRule) =>
  r &&
  text(r.text, r.pattern === 'general' ? 480 : 320) &&
  finiteTime(r.available) &&
  Number.isSafeInteger(r.written) &&
  r.written > 0 &&
  (r.pattern === 'general' ||
    (typeof r.pattern === 'string' &&
      /^(ny|london)\/[^/]+$/.test(r.pattern) &&
      validPattern(r.pattern.split('/')[1])));
export function validPlaybook(value: unknown): value is PlaybookData {
  const b = value as PlaybookData;
  return (
    !!b &&
    b.version === 1 &&
    (b.drawings === undefined || validInk(b.drawings)) &&
    typeof b.useWithAstra === 'boolean' &&
    (b.useInChat === undefined || typeof b.useInChat === 'boolean') &&
    (b.afterTrade === undefined || typeof b.afterTrade === 'boolean') &&
    (b.method === undefined || isMethod(b.method)) &&
    (b.activeCoach === undefined || typeof b.activeCoach === 'boolean') &&
    (b.reviewImage === undefined || typeof b.reviewImage === 'boolean') &&
    Array.isArray(b.rules) &&
    b.rules.every(ruleValid) &&
    Array.isArray(b.samples) &&
    b.samples.every(
      (e) =>
        e &&
        text(e.run, 250) &&
        text(e.note, 250) &&
        text(e.source, 512) &&
        ['practice', 'order', 'skip'].includes(e.origin) &&
        (e.side === 'buy' || e.side === 'sell') &&
        frameValid(e.frame) &&
        (e.bias === undefined || ['long', 'short', 'neutral'].includes(e.bias)) &&
        finiteTime(e.time) &&
        finiteTime(e.available) &&
        e.available >= e.time &&
        Number.isSafeInteger(e.written) &&
        e.written > 0 &&
        text(e.reason, 320) &&
        (e.review === undefined ||
          (e.review &&
            e.origin === 'order' &&
            text(e.review.reason, 320) &&
            finiteTime(e.review.at) &&
            e.review.at >= e.available &&
            Number.isSafeInteger(e.review.written) &&
            e.review.written >= e.written &&
            typeof e.review.standalone === 'boolean' &&
            ['confirmed', 'corrected', 'manual'].includes(e.review.kind))) &&
        (e.pattern === undefined ||
          (validPattern(e.pattern) && e.pattern.startsWith(e.side + '|' + e.frame + '|'))),
    )
  );
}
export function fromStudy(
  run: string,
  note: StudyNote,
  at: number,
  now: number,
): PlaybookExample | undefined {
  if (
    !note.confirmed ||
    !note.caption.trim() ||
    !finiteTime(note.visibleFrom) ||
    note.visibleFrom > at ||
    note.anchor.time > note.visibleFrom ||
    !Number.isSafeInteger(note.recorded) ||
    note.recorded > now ||
    !Number.isSafeInteger(now) ||
    !run ||
    !note.id ||
    !finiteTime(at) ||
    !finiteTime(note.anchor.time) ||
    !frameValid(note.anchor.frame)
  )
    return;
  return {
    source: JSON.stringify([run, note.orderId ? 'order' : 'practice', note.orderId ?? note.id]),
    run,
    note: note.id,
    origin: note.orderId ? 'order' : 'practice',
    side: note.side,
    frame: note.anchor.frame,
    bias: note.bias,
    pattern:
      note.pattern &&
      validPattern(note.pattern) &&
      note.pattern.startsWith(note.side + '|' + note.anchor.frame + '|')
        ? note.pattern
        : undefined,
    time: note.anchor.time,
    available: at,
    written: now,
    reason: note.caption.trim().slice(0, 320),
  };
}
const reasonForSkip = (note: BacktestSkipNote) =>
  [note.reasons.join(', '), note.text.trim()].filter(Boolean).join(' · ').slice(0, 320);
export function fromSkipped(
  run: string,
  note: BacktestSkipNote,
  setup: StudySetup,
  now: number,
): PlaybookExample | undefined {
  if (
    note.late ||
    note.replayed ||
    (note.notedAtCursor ?? note.marketTime) > setup.at ||
    note.marketTime !== setup.at ||
    note.marketTime !== setup.anchor.time ||
    note.side !== setup.side ||
    setup.orderId ||
    !Number.isFinite(note.price)
  )
    return;
  const example = fromStudy(
    run,
    {
      id: note.id,
      anchor: setup.anchor,
      side: note.side,
      caption: reasonForSkip(note),
      marks: [],
      visibleFrom: note.marketTime,
      recorded: note.recordedAt,
      confirmed: true,
      pattern: patternFor(setup),
      bias: setup.plan?.bias,
    },
    setup.at,
    now,
  );
  if (!example) return;
  return { ...example, origin: 'skip', source: JSON.stringify([run, 'skip', note.id]) };
}
export function putExample(data: PlaybookData, e: PlaybookExample) {
  // Retrying the same save and editing an answer both replace the original row.
  return {
    ...data,
    samples: [
      ...data.samples.filter((s) => s.source !== e.source && !(s.note === e.note && s.run === e.run)),
      e,
    ],
  };
}
export function removeExample(data: PlaybookData, run: string, note: string) {
  return { ...data, samples: data.samples.filter((s) => s.run !== run || s.note !== note) };
}
export function saveRule(data: PlaybookData, pattern: string, reason: string, at: number, now: number) {
  if (
    !finiteTime(at) ||
    !Number.isSafeInteger(now) ||
    data.rules.some((r) => r.pattern === pattern && (r.available > at || r.written > now))
  )
    return data;
  const rule = { pattern, text: reason.trim(), available: at, written: now };
  const rest = data.rules.filter((r) => r.pattern !== pattern);
  if (!reason.trim()) return { ...data, rules: rest };
  return ruleValid(rule) ? { ...data, rules: [...rest, rule] } : data;
}
export function playbookLabel(pattern?: string) {
  if (!pattern || !validPattern(pattern)) return 'Vlastní pozorování';
  const [, , bias, ...cues] = pattern.split('|');
  return (
    cues.map((c) => labels[c]).join(' + ') +
    (bias === '-' ? '' : ' · plán ' + { long: 'long', short: 'short', neutral: 'neutrální' }[bias])
  );
}
export function playbookGroupKey(pattern: string, at: number) {
  return backtestNoteSessionAt(at).session + '/' + pattern;
}
// Group observations by the candle the trader saw. The precise minute
// remains on the sample for filtering, so this never reveals a later decision.
const barId = (e: PlaybookExample) =>
  e.side + '|' + e.frame + '|' + timeframeBucketStart(e.time, e.frame as MarketTimeframe);
function groupFrom(key: string, examples: PlaybookExample[], rule?: PlaybookRule): PlaybookGroup {
  const [session, raw] = key.split('/');
  const [side, frame] = raw.split('|');
  const pattern = validPattern(raw) ? raw : undefined;
  const distinct = new Map<string, string>();
  for (const e of examples) distinct.set(canonical(e.reason), e.reason);
  return {
    key,
    session: session as BacktestNoteSession,
    pattern,
    side: side as StudySetup['side'],
    frame,
    title: playbookLabel(pattern),
    examples,
    skips: examples.filter((e) => e.origin === 'skip').length,
    rule,
    unique: new Set(examples.map(barId)).size,
    attempts: new Set(examples.map((e) => e.run)).size,
    variants: [...distinct.values()],
  };
}

// Apply both clocks before grouping. Neither a later revision nor a second
// attempt farther along the same tape can disclose an unrevealed decision.
export function playbookView(
  data: PlaybookData,
  at: number | null,
  now: number,
  run: string,
  visible: readonly StudyNote[],
  decision = false,
  skipped: readonly BacktestSkipNote[] = [],
): PlaybookView {
  const empty = { groups: [], total: 0, attempts: 0, situations: 0 };
  if (at === null || !finiteTime(at) || !Number.isFinite(now)) return empty;
  const byId = new Map(visible.map((n) => [n.id, n]));
  const bySkipId = new Map(skipped.map((n) => [n.id, n]));
  const samples = data.samples
    .filter((e) => {
      if (e.time > at || e.available > at || e.written > now) return false;
      if (e.review?.standalone)
        return e.review.at <= at && e.review.written <= now && (!decision || e.review.at < at);
      if (e.run !== run) return true;
      if (e.origin === 'skip') {
        const note = bySkipId.get(e.note);
        return (
          !!note &&
          !note.late &&
          !note.replayed &&
          (note.notedAtCursor ?? note.marketTime) <= at &&
          note.recordedAt <= now &&
          note.marketTime === e.time &&
          note.side === e.side &&
          reasonForSkip(note) === e.reason &&
          (!decision || e.available < at)
        );
      }
      const note = byId.get(e.note);
      return (
        !!note &&
        note.confirmed &&
        note.visibleFrom <= at &&
        note.recorded <= now &&
        note.side === e.side &&
        note.anchor.time === e.time &&
        note.caption.trim().slice(0, 320) === e.reason &&
        (!decision || e.available < at)
      );
    })
    .map((e) => {
      if (!e.review) return e;
      const { review, ...original } = e;
      if (review.at > at || review.written > now || (decision && review.at === at)) return original;
      return { ...e, reason: review.reason, available: review.at, written: review.written };
    })
    .sort((a, b) => b.written - a.written);
  const rows = new Map<string, PlaybookExample[]>();
  for (const e of samples) {
    const key = playbookGroupKey(e.pattern ?? [e.side, e.frame, '-', 'unknown'].join('|'), e.time);
    const list = rows.get(key) ?? [];
    list.push(e);
    rows.set(key, list);
  }
  const rules = new Map(
    data.rules.filter((r) => r.available <= at && r.written <= now).map((r) => [r.pattern, r]),
  );
  for (const key of rules.keys()) if (key !== 'general' && !rows.has(key)) rows.set(key, []);
  const groups = [...rows].map(([key, list]) => groupFrom(key, list, rules.get(key)));
  return {
    groups,
    ...(data.drawings && data.useWithAstra && Object.keys(data.drawings.rules).length ? {drawingRules:inkPrinciples(data.drawings.rules)}:{}),
    ...(data.method?.length && isMethod(data.method) ? { method: [...data.method] } : {}),
    general: rules.get('general'),
    total: samples.length,
    attempts: new Set(samples.map((e) => e.run)).size,
    situations: new Set(samples.map(barId)).size,
  };
}
export function lookupSetup(setup: StudySetup, view: PlaybookView) {
  const pattern = patternFor(setup);
  return pattern
    ? view.groups.find((g) => g.key === playbookGroupKey(pattern, setup.anchor.time))
    : undefined;
}
// A replay of the exact decision minute can have different drawings. Recall
// the user's own words as a question only. Price-derived cues should still
// be present on the same tape. A disagreement there rules the match out.
function referenceFor(setup: StudySetup, view: PlaybookView) {
  const match = lookupSetup(setup, view);
  if (match || patternFor(setup)) return match;
  const { time, frame } = setup.anchor;
  const same = view.groups
    .filter((g) => g.side === setup.side && g.frame === frame)
    .flatMap((g) => g.examples)
    .filter(
      (e) =>
        e.time === time &&
        e.available <= time &&
        e.written <= setup.created &&
        (!e.pattern ||
          e.pattern
            .split('|')
            .slice(3)
            .every((k) => ['trend', 'formingTrend', 'box'].includes(k))) &&
        (e.pattern?.split('|')[2] ?? e.bias ?? '-') === (setup.plan?.bias ?? '-'),
    )
    .sort((a, b) => b.written - a.written);
  if (!same.length) return;
  const key = playbookGroupKey([setup.side, frame, '-', 'unknown'].join('|'), time);
  return { ...groupFrom(key, same), title: 'Stejná svíčka bez shody signálů' };
}
export function explainWithPlaybook(
  setup: StudySetup,
  local: StudyNote[],
  view: PlaybookView,
  run: string,
): { idea: StudyIdea; group?: PlaybookGroup; conflict?: boolean; origin?: string } {
  const fallback = studyIdea(setup, local);
  const group = referenceFor(setup, view);
  if (!group) return { idea: fallback };
  const { highlight } = fallback;
  if (!group.pattern) {
    const mixed = group.variants.length > 1 || (group.skips > 0 && group.skips !== group.examples.length);
    const previous = group.examples[0];
    const why =
      previous.reason.length > 155 ? previous.reason.slice(0, 152).trimEnd() + '…' : previous.reason;
    const question = mixed
      ? 'U téhle svíčky se tvoje vysvětlení v minulých pokusech lišila. Co rozhoduje dnes?'
      : group.skips
        ? `Minule jsi na téhle svíčce obchod nevzal. Napsal jsi „${why}“. Co je dnes jinak?`
        : `U téhle svíčky jsi v jiném pokusu napsal „${why}“. Platí to i tentokrát?`;
    return { idea: { question, highlight }, group, origin: 'Stejná svíčka z Playbooku', conflict: true };
  }
  if (group.skips && (!group.rule || group.skips === group.examples.length)) {
    const mixed = group.skips !== group.examples.length;
    const previous = group.examples.find((e) => e.origin === 'skip')!;
    return {
      idea: {
        question: mixed
          ? 'U podobné situace máš důvod ke vstupu i k vynechání. Co je dnes jinak?'
          : 'U podobné situace jsi obchod nevzal. Uvedl jsi „' + previous.reason + '“. Co se teď změnilo?',
        highlight,
      },
      origin: mixed ? 'Rozdílná rozhodnutí' : 'Minule jsi nevstoupil',
      conflict: true,
      group,
    };
  }
  if (group.rule)
    return {
      idea: {
        reason: group.rule.text,
        question: 'Tohle je tvoje pravidlo. Platilo i při tomto rozhodnutí?',
        highlight,
      },
      origin: 'Tvoje pravidlo',
      group,
    };
  const reasons = new Set(
    [...group.variants, ...similarReasons(setup, local).map((n) => n.caption)].map(canonical),
  );
  if (reasons.size > 1)
    return {
      idea: {
        question: 'U podobných situací máš různé zápisy. Která podmínka rozhodla tentokrát?',
        highlight,
      },
      origin: 'Porovnat důvody',
      conflict: true,
      group,
    };
  const prior = group.examples.find((e) => e.run !== run) ?? group.examples[0];
  if (!prior) return { idea: fallback, group };
  return {
    idea: {
      reason: prior.reason,
      question:
        prior.time === setup.anchor.time
          ? 'Tak jsi popsal stejnou svíčku v jiném pokusu. Vidíš to dnes stejně?'
          : 'U podobné situace ' +
            (prior.run === run ? 'v tomto replayi' : 'v jiném replayi') +
            ' jsi uvedl tento důvod. Platí i tady?',
      highlight,
    },
    origin: 'Z Playbooku',
    group,
  };
}
// Keep skipped trades separate from orders and practice. In particular a skipped
// trade must never become the suggested entry rationale.
function sharedReasons(g: PlaybookGroup, limit: number, length: number) {
  const reasons = (kind: PlaybookExample['origin']) => [
    ...new Set(g.examples.filter((e) => e.origin === kind).map((e) => e.reason.slice(0, length))),
  ];
  const real = reasons('order'),
    practice = reasons('practice'),
    skipped = reasons('skip');
  const left = limit - (skipped.length ? 1 : 0);
  const examples = [
    ...new Set([...real.slice(0, 1), ...practice.slice(0, 1), ...real.slice(1), ...practice.slice(1)]),
  ].slice(0, left);
  return {
    differentReasons: g.variants.length > 1 || (g.skips > 0 && g.skips !== g.examples.length),
    examples,
    examplesFrom: examples.map((v) => (real.includes(v) ? 'replay_order' : 'practice')),
    skipped: skipped.length ? skipped.slice(0, limit - examples.length) : undefined,
  };
}
// Only a small, purpose-specific summary reaches the model. There is no account,
// run, note id, order id, precise market time, outcome, chart or entire history here.
export function playbookContext(view: PlaybookView, setup?: StudySetup) {
  const exact = setup && referenceFor(setup, view);
  const selected = setup
    ? exact
      ? [exact]
      : []
    : [...view.groups].sort((a, b) => Number(!!b.rule) - Number(!!a.rule)).slice(0, 4);
  if (!view.general && !selected.length && !view.method?.length && !view.drawingRules?.length) return;
  return {
    ...(view.drawingRules?.length ? { confirmedDrawingRules: view.drawingRules } : {}),
    ...(view.method?.length ? { confirmedPrinciples: methodText(view.method) } : {}),
    strategy: view.general?.text,
    patterns: selected.map((g) => ({
      direction: g.side,
      frame: g.frame,
      session: g.session,
      signal: g.title,
      appliesToThisSetup: setup ? !!g.pattern : undefined,
      sameCandleOnly: setup && !g.pattern ? true : undefined,
      userRule: g.rule?.text,
      distinctBars: g.unique,
      replays: g.attempts,
      ...sharedReasons(g, setup ? 3 : 2, 240),
    })),
  };
}

// Drafts use the selected reasons and user rules only. No raw chart, journal,
// conversation or identifiers are needed to compare a series of decisions.
export function synthesisEvidence(view: PlaybookView, key: string) {
  const general = key === 'general';
  const groups = general
    ? [...view.groups].sort((a, b) => b.unique - a.unique).slice(0, 6)
    : view.groups.filter((g) => g.pattern && g.key === key);
  if (!groups.some((g) => g.examples.length)) return;
  const playbook = {
    ...(view.drawingRules?.length ? { confirmedDrawingRules: view.drawingRules } : {}),
    ...(view.method?.length ? { confirmedPrinciples: methodText(view.method) } : {}),
    strategy: view.general?.text,
    patterns: groups.map((g) => ({
      direction: g.side,
      frame: g.frame,
      session: g.session,
      signal: g.title,
      userRule: g.rule?.text,
      evidence: !!g.pattern,
      distinctBars: g.unique,
      replays: g.attempts,
      ...sharedReasons(g, general ? 3 : 6, 320),
    })),
  };
  return playbook;
}
export function synthesisInput(view: PlaybookView, symbol: string, cursor: number, key: string) {
  if (!finiteTime(cursor) || !['MNQ', 'NQ'].includes(symbol)) return;
  const general = key === 'general';
  const playbook = synthesisEvidence(view, key);
  if (!playbook) return;
  return { context: JSON.stringify({ symbol, cursor, task: general ? 'strategy' : 'rule', playbook }) };
}

export type PlaybookSuggestion = { draft: string | null; question: string };
export function parseSuggestion(raw: string): PlaybookSuggestion | undefined {
  if (!raw || raw.length > 1400) return;
  try {
    const obj = JSON.parse(
      raw
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, ''),
    );
    if (!obj || Object.keys(obj).sort().join(',') !== 'draft,question') return;
    const { draft, question } = obj;
    const safe = (s: unknown, n: number) => text(s, n) && !/[<>\u0000-\u001f]|https?:\/\//i.test(String(s));
    if (!(draft === null || safe(draft, 480)) || !safe(question, 180) || !question.trim().endsWith('?'))
      return;
    return { draft: draft === null ? null : draft.trim(), question: question.trim() };
  } catch {
    return;
  }
}
export function localPlaybookReply(view: PlaybookView, question: string) {
  const q = question.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (
    !/playbook|co (?:uz )?(?:si |sis )?(?:pamatujes|zapamatoval)|(?:moj[ie]|mou|ma) strategi|moje pravidla/.test(
      q,
    )
  )
    return;
  const lines = view.groups.slice(0, 4).map((g) => {
    const why =
      g.rule?.text ??
      (g.variants.length > 1 ? 'Vysvětlení se liší. Platila pokaždé stejná podmínka?' : g.variants[0]);
    const kind = g.rule
      ? 'Tvoje pravidlo'
      : g.skips === g.examples.length
        ? 'Vynechaný obchod'
        : g.skips
          ? 'Rozdílná rozhodnutí'
          : g.unique > 1
            ? 'Opakovaný příklad'
            : 'Příklad';
    return (
      kind + ' · ' + (g.side === 'buy' ? 'Long' : 'Short') + ' ' + g.frame + ' · ' + g.title + '\n' + why
    );
  });
  return (
    [methodText(view.method)?.join(' '), view.general?.text, ...lines].filter(Boolean).join('\n\n') ||
    'V Playbooku zatím nemám žádný dostupný příklad. Ve Vstupu popiš svůj důvod a zvol Playbook.'
  );
}
