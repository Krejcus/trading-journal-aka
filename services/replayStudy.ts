import { marketEvidence } from './replayEvidence';
import { backtestNoteSessionAt, type BacktestNote } from './backtestSessionNotes';
import type { Anchor, MentorBar } from './replayMentor';
import type { BacktestOrderType } from './backtestTypes';

type Side = 'buy' | 'sell';
type Cue = 'trend' | 'formingTrend' | 'sweep' | 'break' | 'fvg' | 'box' | 'pivot';
type Point = Pick<Anchor, 'time' | 'price'>;
type Shape = { tool: string; points: Point[] };
export type StudyMark = {
  key: Cue;
  shape: 'area' | 'line';
  from: Point;
  to: Point;
  label: string;
  finding: string;
  possible?: string;
};
export type StudyInk = {
  anchor: Anchor;
  side: Side;
  marks: StudyMark[];
  caption: string;
  confirmed: boolean;
  observation?: boolean;
};
export type StudyNote = StudyInk & {
  id: string;
  recorded: number;
  visibleFrom: number;
  orderId?: string;
  pattern?: string;
  bias?: string;
  reusable?: boolean;
};
export type StudyIdea = { reason?: string; question: string; highlight: Cue[] };
export type StudySetup = {
  anchor: Anchor;
  side: Side;
  marks: StudyMark[];
  candles: MentorBar[];
  plan?: {
    bias: string;
    watch: string;
    reason?: string;
    invalid: string;
    rule?: import('./replayCloseRule').CloseRule;
  };
  shapes: Shape[];
  at: number;
  created: number;
  orderId?: string;
  orderType?: BacktestOrderType;
};
export type StudyInput = {
  cursor: number;
  symbol: string;
  side: Side;
  price?: number;
  point?: Anchor;
  orderId?: string;
  orderType?: BacktestOrderType;
  created: number;
  decision?: number;
  bars: readonly MentorBar[];
  notes: readonly BacktestNote[];
  shapes?: Shape[];
  frame?: string;
};

const sane = (price: number) => Number.isFinite(price) && price > 0;
const point = (time: number, price: number) => ({ time, price });
const display = (p: number) => p.toFixed(2);
const sameSession = (a: number, b: number) => {
  const left = backtestNoteSessionAt(a),
    right = backtestNoteSessionAt(b);
  return left.session === right.session && left.day === right.day;
};

// Stop at the first missing or malformed minute. Future candles never confirm a pivot.
function through(bars: readonly MentorBar[], time: number) {
  let low = 0,
    high = bars.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (bars[mid].time <= time) low = mid + 1;
    else high = mid;
  }
  const result: MentorBar[] = [];
  for (let i = low - 1; i >= 0 && result.length < 150; i--) {
    const b = bars[i];
    if (
      b.time !== time - result.length * 60 ||
      ![b.open, b.high, b.low, b.close].every(sane) ||
      b.high < Math.max(b.open, b.close) ||
      b.low > Math.min(b.open, b.close)
    )
      break;
    result.push({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close });
  }
  return result.reverse();
}

function fractals(bars: MentorBar[], side: Side) {
  const latest = bars.at(-1)!;
  let reference: StudyMark | undefined;
  const up = side === 'buy';
  for (let i = bars.length - 3; i >= Math.max(2, bars.length - 42); i--) {
    const b = bars[i];
    const neighbors = [-2, -1, 1, 2].map((n) => bars[i + n]);
    for (const high of [!up, up]) {
      const price = high ? b.high : b.low;
      if (!neighbors.every((n) => (high ? n.high < price : n.low > price))) continue;
      const end = point(latest.time, price);
      const base = { shape: 'line' as const, from: point(b.time, price), to: end };
      const label = high ? 'Fraktální high' : 'Fraktální low';
      const broken = (c: MentorBar) => (high ? c.high > price : c.low < price);
      if (bars.slice(i + 3, -1).some(broken)) continue;
      const swept = high ? latest.close < price : latest.close > price;
      const closedBeyond = high ? latest.close > price : latest.close < price;
      if (broken(latest) && high !== up && swept)
        return {
          ...base,
          key: 'sweep' as const,
          label: 'Výběr · n=2',
          finding:
            'Cena prošla přes ' + (high ? 'high' : 'low') + ' ' + display(price) + ' a 1m zavřela zpět.',
          possible: high
            ? 'Výběr nad fraktálním high a návrat pod něj'
            : 'Výběr pod fraktálním low a návrat nad něj',
        };
      if (broken(latest) && high === up && closedBeyond)
        return {
          ...base,
          key: 'break' as const,
          label: 'Průraz · n=2',
          finding: '1m zavřela ' + (high ? 'nad high ' : 'pod low ') + display(price) + '.',
          possible: high ? 'Uzavření nad fraktálním high' : 'Uzavření pod fraktálním low',
        };
      if (!reference && !broken(latest))
        reference = {
          ...base,
          key: 'pivot',
          label: 'Fraktál · n=2',
          finding: label + ' ' + display(price) + ' je potvrzené dvěma svíčkami zprava.',
        };
    }
  }
  return reference;
}

// A 5m gap requires 15 consecutive completed minutes aligned to the clock.
// Only report a touch of the original gap before price has crossed it in full.
function activeGap(bars: MentorBar[], up: boolean, price: number): StudyMark | undefined {
  const latest = bars.at(-1)!;
  for (let i = bars.length - 15; i >= 0; i--) {
    if (bars[i].time % 300 !== 0) continue;
    const a = bars.slice(i, i + 5),
      c = bars.slice(i + 10, i + 15);
    const bottom = Math.max(...(up ? a : c).map((b) => b.high));
    const top = Math.min(...(up ? c : a).map((b) => b.low));
    if (bottom >= top || bars.slice(i + 15).some((b) => (up ? b.low <= bottom : b.high >= top))) continue;
    const inside = price >= bottom && price <= top;
    const retest = i + 15 < bars.length && latest.low <= top && latest.high >= bottom;
    if (!inside && !retest) continue;
    return {
      key: 'fvg',
      shape: 'area',
      from: point(c[0].time, bottom),
      to: point(latest.time, top),
      label: 'FVG · 5m',
      finding:
        (inside ? 'Cena vstupu leží v' : 'Poslední 1m se dotkla') +
        ' 5m FVG ' +
        display(bottom) +
        '–' +
        display(top) +
        '.',
      possible: inside ? 'Vstup v pětiminutové FVG' : 'Návrat k pětiminutové FVG',
    };
  }
}

function drawingCues(shapes: Shape[], bars: MentorBar[], up: boolean, price: number, frame: string) {
  const latest = bars.at(-1)!;
  // X coordinates on a 5m pane denote bucket starts. Use the revealed 1m
  // close, never the future closing price of the candle under construction.
  const five = frame === '5m',
    step = five ? 300 : 60;
  const bucket = latest.time - (latest.time % step);
  const forming = five && latest.time < bucket + step - 60;
  const prev = five ? bars.find((bar) => bar.time === bucket - 60) : bars.at(-2);
  let box: StudyMark | undefined, trend: StudyMark | undefined;
  for (const s of shapes) {
    if (s.points.length !== 2) continue;
    const [a, b] = [...s.points].sort((a, b) => a.time - b.time);
    const min = Math.min(a.price, b.price),
      max = Math.max(a.price, b.price);
    if (s.tool === 'Rectangle' && min < max && min <= price && price <= max) {
      box = {
        key: 'box',
        shape: 'area',
        from: point(a.time, min),
        to: point(b.time, max),
        label: 'Tvoje zóna',
        finding: 'Cena vstupu je v cenovém rozpětí tvé zóny ' + display(min) + '–' + display(max) + '.',
        possible: 'Reakce na mou zakreslenou zónu',
      };
    }
    // Both endpoints must be visible and aligned to the active timeframe.
    // The 1m series is contiguous by construction, including the previous close.
    if (
      (!five && frame !== '1m') ||
      !prev ||
      !['TrendLine', 'Ray'].includes(s.tool) ||
      (s.tool === 'Ray' && s.points[0].time > s.points[1].time) ||
      a.time >= b.time ||
      a.time < bars[0].time ||
      b.time > (five ? bucket : prev.time) ||
      a.time % step ||
      b.time % step
    )
      continue;
    const level = (at: number) => a.price + ((b.price - a.price) * (at - a.time)) / (b.time - a.time);
    const before = level(bucket - step),
      now = level(bucket);
    if (
      sane(before) &&
      sane(now) &&
      (up ? prev.close <= before && latest.close > now : prev.close >= before && latest.close < now)
    ) {
      const direction = up ? 'nad' : 'pod';
      const which = b.time === bucket ? 'zakreslenou' : 'prodlouženou';
      trend = {
        key: forming ? 'formingTrend' : 'trend',
        shape: 'line',
        from: a,
        to: point(bucket, now),
        label: forming ? 'Trendovka · 5m běží' : 'Trendovka · ' + frame,
        finding: forming
          ? `Cena přešla ${direction} ${which} trendovku u ${display(now)}. 5m svíčka ještě není uzavřená.`
          : `${frame} svíčka zavřela ${direction} ${which} trendovkou u ${display(now)}.`,
        possible: forming
          ? `Přechod ${direction} trendovku před uzavřením 5m svíčky`
          : up
            ? 'Průraz trendovky nahoru'
            : 'Průraz trendovky dolů',
      };
    }
  }
  return { trend, box };
}

export function studySetup(input: StudyInput): StudySetup | undefined {
  const { cursor, symbol, point: selected, side, created, orderId } = input;
  const at = selected?.time ?? input.decision ?? cursor;
  if (
    !Number.isSafeInteger(cursor) ||
    !Number.isFinite(new Date(cursor * 1000).getTime()) ||
    !Number.isFinite(new Date(at * 1000).getTime()) ||
    !Number.isSafeInteger(at) ||
    at > cursor ||
    (selected && selected.symbol !== symbol) ||
    !sameSession(at, cursor)
  )
    return;
  const bars = through(input.bars, at);
  const last = bars.at(-1);
  const price = selected?.price ?? input.price ?? last?.close;
  if (!last || !price || !sane(price)) return;
  const frame = selected?.frame ?? input.frame ?? '1m';
  const shapes =
    at === cursor
      ? (input.shapes ?? [])
          .filter(
            (s) =>
              ['TrendLine', 'Ray', 'Rectangle', 'HorizontalRay', 'HorizontalLine'].includes(s.tool) &&
              s.points.length > 0 &&
              s.points.every((p) => Number.isSafeInteger(p.time) && p.time <= at && sane(p.price)),
          )
          .slice(-12)
          .map((s) => ({ tool: s.tool, points: s.points.slice(0, 2).map((p) => point(p.time, p.price)) }))
      : [];
  const up = side === 'buy';
  const drawn = drawingCues(shapes, bars, up, price, frame);
  const pivot = fractals(bars, side);
  const gap = activeGap(bars, up, price);
  const marks = [
    drawn.trend,
    pivot?.possible ? pivot : undefined,
    gap,
    drawn.box,
    !pivot?.possible ? pivot : undefined,
  ].filter((m): m is StudyMark => !!m);
  const scope = backtestNoteSessionAt(at);
  let plan: StudySetup['plan'];
  const notes = input.notes
    .filter(
      (n) =>
        !n.late &&
        !n.replayed &&
        n.marketTime <= at &&
        (n.notedAtCursor ?? n.marketTime) <= at &&
        (orderId ? n.recordedAt < created : n.recordedAt <= created),
    )
    .sort((a, b) => a.marketTime - b.marketTime || a.recordedAt - b.recordedAt);
  for (const n of notes) {
    if (n.kind === 'plan' && n.day === scope.day && n.session === scope.session)
      plan = {
        bias: n.bias,
        watch: n.expectation.slice(0, 320),
        reason: n.rationale?.slice(0, 320),
        invalid: n.invalidation.slice(0, 240),
        rule: n.rule && { minutes: n.rule.minutes, relation: n.rule.relation, price: n.rule.price },
      };
  }
  return {
    anchor: { time: at, price, symbol, frame },
    side,
    at: cursor,
    marks,
    shapes,
    plan,
    candles: bars.slice(-45),
    created,
    orderId,
    orderType: input.orderType,
  };
}

export function visibleStudies(
  notes: StudyNote[],
  symbol: string,
  cursor: number,
  entries: readonly BacktestNote[],
  sessionOnly = true,
) {
  return notes
    .filter(
      (n) =>
        n.confirmed &&
        n.anchor.symbol === symbol &&
        n.anchor.time <= n.visibleFrom &&
        n.visibleFrom <= cursor &&
        (!sessionOnly || sameSession(n.anchor.time, cursor)) &&
        (!n.orderId ||
          entries.some(
            (v) =>
              v.kind === 'entry' &&
              v.orderId === n.orderId &&
              v.marketTime === n.anchor.time &&
              !v.late &&
              !v.replayed &&
              (v.notedAtCursor ?? v.marketTime) <= cursor &&
              v.text === n.caption,
          )),
    )
    .sort((a, b) => a.visibleFrom - b.visibleFrom || a.recorded - b.recorded);
}

export function patternFor(s: StudySetup) {
  const keys = s.marks
    .filter((m) => m.possible)
    .map((m) => m.key)
    .sort();
  return keys.length ? [s.side, s.anchor.frame, s.plan?.bias ?? '-', ...keys].join('|') : undefined;
}
// Exact recall stays local. A nearby example is never reported as a motive.
export function recalledReason(
  question: string,
  notes: StudyNote[],
  time: number,
  symbol: string,
  clock: (t: number) => string,
  selected?: Anchor,
) {
  const q = question.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (
    !/\b(proc|duvod\w*|co rozhodlo)\b/.test(q) ||
    !/\b(vstup\w*|vstoupi\w*|long\w*|short\w*|obchod\w*|koupil\w*|prodal\w*|prikaz\w*)\b/.test(q)
  )
    return;
  const at = selected?.time ?? time;
  if ((selected && selected.symbol !== symbol) || at > time) return;
  const last = !selected && /\bposledn\w*/.test(q);
  const matches = notes.filter(
    (n) =>
      n.confirmed &&
      n.anchor.symbol === symbol &&
      n.visibleFrom <= time &&
      n.anchor.time <= at &&
      sameSession(n.anchor.time, time) &&
      (last || n.anchor.time === at) &&
      (!/\blong/.test(q) || n.side === 'buy') &&
      (!/\bshort/.test(q) || n.side === 'sell'),
  );
  const latest = Math.max(...matches.map((n) => n.anchor.time));
  const reasons = matches.filter((n) => n.anchor.time === latest);
  if (!reasons.length)
    return {
      reply: 'Nemám tu potvrzený důvod. Co rozhodlo? Ve Vstupu ho můžeš připnout přímo ke svíčce.',
      reference: at,
    };
  return {
    reply: reasons
      .slice(-4)
      .map(
        (n) =>
          (n.orderId ? 'Zadání příkazu' : 'Cvičný bod') +
          ' · ' +
          clock(n.anchor.time) +
          ' · ' +
          (n.side === 'buy' ? 'Long' : 'Short') +
          '\nUvedl jsi „' +
          n.caption +
          '“.',
      )
      .join('\n'),
    reference: latest,
  };
}
export function similarReasons(setup: StudySetup, notes: StudyNote[]) {
  const pattern = patternFor(setup);
  return pattern
    ? notes
        .filter(
          (n) =>
            n.reusable &&
            n.pattern === pattern &&
            n.side === setup.side &&
            n.confirmed &&
            n.anchor.symbol === setup.anchor.symbol &&
            n.visibleFrom < setup.anchor.time &&
            sameSession(n.visibleFrom, setup.anchor.time) &&
            n.recorded <= setup.created,
        )
        .slice(-5)
    : [];
}
export function studyIdea(setup: StudySetup, notes: StudyNote[]): StudyIdea {
  const examples = similarReasons(setup, notes);
  const reasons = new Set(examples.map((x) => x.caption));
  const highlight = setup.marks.slice(0, 2).map((c) => c.key);
  const first = setup.marks.find((c) => c.possible);
  if (reasons.size > 1)
    return { question: 'U podobných situací máš různé důvody. Co rozhodlo tentokrát?', highlight };
  if (examples.length)
    return {
      reason: examples.at(-1)!.caption,
      question: 'U podobného vstupu jsi uvedl tento důvod. Platí i teď?',
      highlight,
    };
  if (first)
    return {
      reason: first.possible,
      question: 'Byl to tvůj spouštěč, nebo rozhodlo něco jiného?',
      highlight,
    };
  return {
    question: setup.plan?.watch
      ? 'Co z tvého plánu rozhodlo právě na této svíčce?'
      : 'Co tě tady vedlo k ' + (setup.side === 'buy' ? 'longu' : 'shortu') + '?',
    highlight,
  };
}

// The provider can only choose from shapes calculated here. No evaluator, raw
// geometry, account/order identifiers or writable chart API cross this boundary.
export function studyExamples(
  notes: StudyNote[],
  symbol: string,
  before: number,
  created: number,
  pattern?: string,
) {
  return notes
    .filter(
      (n) =>
        n.confirmed &&
        n.reusable &&
        n.anchor.symbol === symbol &&
        n.anchor.time <= n.visibleFrom &&
        n.visibleFrom < before &&
        sameSession(n.anchor.time, before) &&
        n.recorded <= created,
    )
    .slice(-5)
    .map((n) => ({
      time: n.anchor.time,
      source: n.orderId ? 'replay_order' : 'practice',
      side: n.side,
      frame: n.anchor.frame,
      reason: n.caption.slice(0, 320),
      evidence: n.marks.map((m) => m.key),
      matched: pattern ? n.pattern === pattern : undefined,
    }));
}
export function studyRequest(
  setup: StudySetup,
  notes: StudyNote[],
  image?: string,
  playbook?: ReturnType<typeof import('./replayPlaybook').playbookContext>,
  tape?: readonly MentorBar[],
) {
  const { anchor, side, marks, plan, shapes, candles } = setup;
  const confirmed = studyExamples(notes, anchor.symbol, anchor.time, setup.created, patternFor(setup));
  return {
    image,
    context: JSON.stringify({
      cursor: anchor.time,
      symbol: anchor.symbol,
      side,
      price: anchor.price,
      source: setup.orderId ? 'replay_order' : 'practice',
      orderType: setup.orderType,
      frame: anchor.frame,
      plan,
      confirmed,
      playbook,
      marks,
      drawings: shapes,
      minutes: candles
        .filter((b) => b.time <= anchor.time)
        .map(({ time, open, high, low, close }) => ({ time, open, high, low, close })),
      market: tape ? marketEvidence(tape, anchor.time) : undefined,
      chart: { image: !!image },
    }),
  };
}
export function parseStudyIdea(raw: string, setup: StudySetup): StudyIdea | undefined {
  try {
    if (raw.length > 1800) return;
    const obj = JSON.parse(
      raw
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, ''),
    );
    if (!obj || Object.keys(obj).sort().join(',') !== 'highlight,question,reason') return;
    const { reason, question, highlight } = obj;
    const clean = (s: unknown, n: number) =>
      typeof s === 'string' && !!s.trim() && s.length <= n && !/[<>\u0000-\u001f]|https?:\/\//i.test(s);
    if (
      (reason !== null && !clean(reason, 160)) ||
      !clean(question, 180) ||
      !question.trim().endsWith('?') ||
      !Array.isArray(highlight) ||
      highlight.length > 2 ||
      new Set(highlight).size !== highlight.length ||
      !highlight.every((k) => setup.marks.some((m) => m.key === k)) ||
      (reason !== null && !setup.marks.some((m) => m.possible && highlight.includes(m.key)))
    )
      return;
    return { reason: reason?.trim(), question: question.trim(), highlight };
  } catch {
    return;
  }
}

export function studyInk(setup: StudySetup, keys: StudyIdea['highlight'], caption?: string): StudyInk {
  const marks = setup.marks.filter((m) => keys.includes(m.key)).slice(0, 2);
  return {
    anchor: setup.anchor,
    side: setup.side,
    marks,
    confirmed: !!caption,
    caption:
      caption ??
      (setup.orderType === 'limit'
        ? 'Zadání limitu'
        : setup.orderType === 'stop'
          ? 'Zadání stopu'
          : setup.orderId
            ? 'Zadání příkazu'
            : 'Cvičný bod'),
  };
}

// Passive observation never creates a remembered example or sends a model request.
export function observedInk(setup: StudySetup): StudyInk | undefined {
  const keys = setup.marks
    .filter((m) => m.possible)
    .slice(0, 2)
    .map((m) => m.key);
  if (!keys.length) return;
  return { ...studyInk(setup, keys), caption: 'Pozorování', observation: true };
}
export function recentObservation(setup: StudySetup, cursor: number, symbol: string) {
  const { time } = setup.anchor;
  return (
    setup.anchor.symbol === symbol &&
    setup.at === time &&
    time <= cursor &&
    cursor - time <= 5 * 60 &&
    sameSession(time, cursor) &&
    !setup.orderId
  );
}
