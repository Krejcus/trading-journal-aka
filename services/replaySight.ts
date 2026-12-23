import { isMarketTimeframe, timeframeBucketStart } from './marketDataCalculations';
import { readMinutes } from './replayCandleEvidence';
import { methodText, type Principle } from './replayStrategy';
import { marketEvidence, minuteEnd } from './replayEvidence';
import type { Drawing } from '@getcandlekit/charts';
import { studyExamples, type StudyNote } from './replayStudy';
import type { BacktestOrderEvent } from './backtestTypes';
import { backtestNoteSessionAt, type BacktestPlanNote } from './backtestSessionNotes';
import { evidencePrompt, type CandleEvidence } from './replayCandleEvidence';
import { sketchPlan } from './replaySketches';
import {
  closedBar,
  frozenReview,
  type Anchor,
  type Context,
  type MentorBar,
  type Turn,
} from './replayMentor';

type Panel = {
  market: string;
  frame: string;
  drawings: readonly Drawing[];
  selected?: string | null;
  last: MentorBar;
  painted: Omit<MentorBar, 'time'> & { ts: number };
  bucket: number;
  animating?: boolean;
  screenshot: () => HTMLCanvasElement;
};
// A higher timeframe can have the correct timestamp and still contain a final,
// unrevealed high or low. Check the panel against the visible 1m prefix as well.
export function paneMatchesTape(pane: Panel, bars: readonly MentorBar[], cursor: number, symbol: string) {
  if (
    pane.market !== symbol ||
    !isMarketTimeframe(pane.frame) ||
    pane.bucket !== timeframeBucketStart(cursor, pane.frame)
  )
    return false;
  const through = readMinutes(bars, pane.bucket, (cursor - pane.bucket) / 60 + 1);
  return !!through && (['open', 'high', 'low', 'close'] as const).every((k) => through[k] === pane.last[k]);
}
export type ReadMentorChart = (cursor: number) => Panel | undefined;
export type ReplaySight = {
  context: string;
  image?: string;
  reason?: string;
  time: number;
  frame?: string;
  market?: string;
  drawings: number;
  decisions: number;
  lastClose?: number;
};
type ReceiveCanvas = (canvas: HTMLCanvasElement) => void;
export type CaptureReplay = (receive?: ReceiveCanvas) => ReplaySight | undefined;

// For an explicit copy or save gesture only. Re-read the active pane using the
// same time checks as model input. Never fall back to a cached thumbnail.
export async function exportChart(
  capture: CaptureReplay,
  save: boolean,
  preview: (view: ReplaySight | undefined) => void,
) {
  let canvas: HTMLCanvasElement | undefined;
  const view = capture((current) => {
    canvas = current;
  });
  preview(view);
  if (!view?.image || !canvas) return;
  const source = canvas;
  if (save) {
    const link = document.createElement('a');
    link.download = 'Replay-' + view.time + '.png';
    link.href = source.toDataURL('image/png');
    if (!link.href.startsWith('data:image/png;base64,')) throw Error('png');
    link.click();
  } else {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw Error('clipboard');
    // Keep write() inside the click handler on Safari. Only the PNG encoding is async.
    const png = new Promise<Blob>((resolve, reject) =>
      source.toBlob((blob) => (blob ? resolve(blob) : reject(Error('png'))), 'image/png'),
    );
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    } catch (error) {
      void png.catch(() => {});
      throw error;
    }
  }
  return view;
}

const trim = (s?: string, n = 400) => s?.slice(0, n);
const prices = (points: Drawing['points'], cursor: number) =>
  points
    .filter((p) => Number.isFinite(p.price) && Number.isFinite(p.time) && p.time <= cursor)
    .slice(0, 6)
    .map((p) => [p.time, p.price]);
const plan = (p?: BacktestPlanNote | null) =>
  p && {
    time: p.marketTime,
    bias: p.bias,
    previous: p.previousBias,
    change: trim(p.changeReason),
    watch: trim(p.expectation),
    why: trim(p.rationale),
    rule: closeCondition(p.rule),
    invalid: trim(p.invalidation),
  };
const closeCondition = (rule?: BacktestPlanNote['rule']) =>
  rule && { minutes: rule.minutes, relation: rule.relation, price: trim(rule.price, 16) };

function planVersion(v?: Context['initial']) {
  return (
    v && {
      time: v.time,
      bias: v.bias,
      watch: trim(v.plan.watch),
      why: trim(v.plan.why),
      invalid: trim(v.plan.invalid),
      change: trim(v.plan.changeReason),
      rule: closeCondition(v.plan.rule),
    }
  );
}
function sketch(t: Turn, cursor: number) {
  const s = t.sketch;
  if (!s || t.time > cursor) return;
  return {
    time: t.time,
    market: s.market,
    frame: s.frame,
    tool: s.tool,
    change: s.change,
    action: s.action,
    before: prices(s.before, cursor),
    after: prices(s.after, cursor),
  };
}

// Only the active replay canvas. Never capture the browser, DOM or other chart panels.
export function jpeg(source: HTMLCanvasElement, limit: number) {
  if (!source.width || !source.height || limit < 6000) return;
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d');
  if (!g) return;
  for (const [width, quality] of [
    [1440, 0.86],
    [1040, 0.74],
    [800, 0.65],
    [600, 0.56],
    [450, 0.5],
  ]) {
    const scale = Math.min(1, width / Math.max(source.width, source.height));
    canvas.width = Math.round(source.width * scale);
    canvas.height = Math.round(source.height * scale);
    g.drawImage(source, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/jpeg', quality);
    if (url.startsWith('data:image/jpeg;base64,') && url.length <= limit) return url;
  }
}
export function visibleDrawings(pane: Panel, time: number) {
  const { selected } = pane;
  return pane.drawings
    .filter(
      (d) =>
        d.points.length &&
        (!d.id.startsWith('auto-') ||
          (d.id.startsWith('auto-managed-position-') && ['ShortPosition', 'LongPosition'].includes(d.tool))),
    )
    .sort((a, b) => Number(a.id === selected) - Number(b.id === selected))
    .slice(-14)
    .map((d) => {
      const result = { tool: d.tool, selected: d.id === selected, points: prices(d.points, time) };
      const [entry, target, stop] = d.points;
      // Box width is a drawing projection. These are visible plan levels, never fills.
      if (
        !['LongPosition', 'ShortPosition'].includes(d.tool) ||
        !(entry.time <= time) ||
        ![entry, target, stop].every((p) => Number.isFinite(p?.price))
      )
        return result;
      return {
        ...result,
        boxLevels: {
          source: d.id.startsWith('auto-') ? 'managed' : 'manual',
          entry: entry.price,
          takeProfit: target.price,
          stopLoss: stop.price,
        },
      };
    })
    .filter((d) => d.points.length);
}
function chartAt(options: SightOptions, end: number) {
  const {
    ctx: { time },
    read,
    horizon,
    imageLimit = 540000,
    shareImage,
  } = options;
  if (horizon == null || !Number.isFinite(horizon) || horizon > time) {
    return { reason: 'Po návratu v čase nebo bez ověřené historie posílám jen časově ověřená data.' };
  }
  try {
    const pane = read?.(time);
    if (
      pane &&
      paneMatchesTape(pane, options.bars.slice(Math.max(0, end - 1441), end), time, options.ctx.symbol)
    ) {
      const { last, painted, bucket, market, frame } = pane;
      // Only accept a partial bar from the replay animator, bounded by the committed bar.
      const keys = ['open', 'high', 'low', 'close'] as const;
      const matches = keys.every((k) => painted[k] === last[k]);
      const partial =
        !matches &&
        pane.animating &&
        painted.open === last.open &&
        painted.high <= last.high &&
        painted.low >= last.low &&
        painted.low <= Math.min(painted.open, painted.close) &&
        painted.high >= Math.max(painted.open, painted.close);
      if (
        last.time === bucket &&
        bucket <= time &&
        painted.ts === bucket * 1000 &&
        (matches || partial) &&
        keys.every((k) => Number.isFinite(last[k]) && Number.isFinite(painted[k]))
      ) {
        const drawings = visibleDrawings(pane, time);
        const source = shareImage ? pane.screenshot() : undefined;
        const image = source && jpeg(source, imageLimit);
        if (image && source) options.receive?.(source);
        const forming = partial
          ? { time: bucket, open: painted.open, high: painted.high, low: painted.low, close: painted.close }
          : undefined;
        return {
          market,
          frame,
          drawings,
          forming,
          image,
          reason: image
            ? undefined
            : shareImage
              ? 'Snímek se nevešel do zprávy.'
              : 'Sdílení obrázku je vypnuté.',
        };
      }
    }
  } catch {
    /* Panel may have been disposed while switching timeframes. */
  }
  return { reason: 'Graf se právě překresluje. Mám pouze ověřená data.' };
}
type SightOptions = {
  ctx: Context;
  bars: readonly MentorBar[];
  events?: readonly BacktestOrderEvent[];
  runId: string;
  zone: string;
  horizon?: number;
  read?: ReadMentorChart | null;
  shareImage: boolean;
  receive?: ReceiveCanvas;
  imageLimit?: number;
  anchor?: Anchor;
  linked?: Turn;
  // Only for a request initiated in chat. Previews and voice have no question.
  review?: { question: string; selected?: CandleEvidence; localAnswer?: string };
  voice?: boolean;
  examples?: StudyNote[];
  includePlaybook?: boolean;
  approved?: Principle[];
  priorStats?: (at: number) => unknown;
  playbookFor?: (at: number) => ReturnType<typeof import('./replayPlaybook').playbookContext>;
};

// Project individual fields by name. No account IDs, internal drawing IDs, positions,
// raw candle arrays, API credentials or late notes are included in the model input.
export function replaySight(o: SightOptions): ReplaySight {
  const { ctx: c, voice, anchor } = o;
  // The historical question is answered at the click, not at today's cursor.
  // Never attach a current chart, later plans, outcomes or the chat transcript.
  if (!voice && o.review && !o.linked) {
    const frozen = !anchor && frozenReview(c, o.review.question);
    const selected =
      anchor &&
      anchor.time <= c.time &&
      o.review.selected &&
      JSON.parse(evidencePrompt(anchor, o.review.selected, o.review.question, c));
    if (frozen || selected || (anchor && anchor.time < c.time)) {
      const known = selected || anchor ? anchor?.time : frozen && frozen.decisionTime;
      const at = typeof known === 'number' && known <= c.time ? known : undefined;
      const market =
        at && anchor?.symbol === c.symbol && o.review.selected?.status !== 'forming'
          ? marketEvidence(o.bars, at)
          : undefined;
      const approved = at && o.includePlaybook ? methodText(o.approved) : undefined;
      return {
        context: JSON.stringify({
          symbol: selected ? anchor!.symbol : c.symbol,
          cursor: c.time,
          ...(selected || frozen),
          market,
          confirmedPrinciples: approved,
          selectedPoint:
            !selected && anchor && at ? { time: at, frame: anchor.frame, price: anchor.price } : undefined,
        }),
        reason: selected
          ? 'Posílám označenou svíčku a její tehdejší kontext bez pozdějšího grafu.'
          : 'Posílám jen podklady z doby rozhodnutí bez pozdějšího grafu.',
        time: c.time,
        drawings: 0,
        decisions: 0,
      };
    }
  }
  const visibleEnd = minuteEnd(o.bars, c.time);
  const chart = chartAt(o, visibleEnd);
  // During smooth playback the last minute is committed but still animating on screen.
  // Only include the prices visible at capture and the preceding fully painted minutes.
  const closedThrough = chart.forming ? c.time - 60 : c.time;
  const frames = chart.forming
    ? c.frames.map(({ minutes }) => ({ minutes, bar: closedBar(o.bars, closedThrough, minutes) }))
    : c.frames;
  const end = chart.forming ? minuteEnd(o.bars, closedThrough) : visibleEnd;
  const recent = [];
  for (let i = end - 1; i >= 0 && recent.length < (voice ? 24 : 60); i--) {
    const { time, open, high, low, close } = o.bars[i];
    if (
      time > closedThrough ||
      ![time, open, high, low, close].every(Number.isFinite) ||
      low > Math.min(open, close) ||
      high < Math.max(open, close)
    )
      continue;
    recent.push([time, open, high, low, close]);
  }
  const orders = (o.events ?? [])
    .filter((e) => {
      if (
        e.runId !== o.runId ||
        e.instrument !== c.symbol ||
        !Number.isFinite(e.marketTime) ||
        e.marketTime > c.time
      )
        return false;
      const at = backtestNoteSessionAt(e.marketTime);
      return at.day === c.day && at.session === c.session;
    })
    .slice(-12)
    .map((e) => ({
      time: e.marketTime,
      kind: e.kind,
      side: e.side,
      price: e.price,
      previous: e.previousPrice,
      quantity: e.quantity,
      closed: e.closedQuantity,
      remaining: e.positionQuantityAfter,
    }));
  const history = c.turns
    .filter(
      (t) =>
        !t.privateMemory &&
        !t.revisits &&
        t.time <= closedThrough &&
        (!t.anchor || (t.anchor.symbol === c.symbol && t.anchor.time <= t.time)) &&
        (t.evidence?.status !== 'forming' || c.candleReviews.some((r) => r.id === t.id)),
    )
    .slice(voice ? -3 : -8)
    .map((t) => ({
      time: t.time,
      question: trim(t.text, voice ? 240 : 650),
      reply: trim(t.reply, voice ? 280 : 850),
      source: t.source,
      revisited: t.revisits,
    }));
  const data = {
    dayNY: c.day,
    session: c.session,
    timezone: o.zone,
    cursor: c.time,
    symbol: c.symbol,
    chart: {
      market: chart.market,
      frame: chart.frame,
      image: !!chart.image,
      reason: chart.reason,
      forming: chart.forming,
      drawings: chart.drawings,
      drawingPoints: '[unix time, price], projections beyond cursor omitted',
    },
    closed: frames,
    market: !voice && o.review ? marketEvidence(o.bars, closedThrough) : undefined,
    drawingOrigin: chart.drawings?.map((d) => ('boxLevels' in d ? d.boxLevels?.source : 'manual')),
    last1m_T_O_H_L_C: recent.reverse(),
    selected:
      anchor && anchor.time <= c.time
        ? { time: anchor.time, price: anchor.price, frame: anchor.frame, symbol: anchor.symbol }
        : undefined,
    linked: o.linked && c.sketches.includes(o.linked) ? sketch(o.linked, c.time) : undefined,
    edits: c.sketches.slice(voice ? -5 : -10).map((t) => sketch(t, c.time)),
    initialPlan: planVersion(c.initial),
    currentPlan: plan(c.currentPlan) ?? (c.plan ? planVersion(c.versions.at(-1)) : undefined),
    versions: c.versions.length,
    previousPlan: planVersion(c.versions.at(-2)),
    linkedPlan:
      o.linked && c.sketches.includes(o.linked)
        ? trim(sketchPlan(o.linked, c.versions).text, 700)
        : undefined,
    replayReview: chart.forming
      ? undefined
      : {
          closeNow: c.closeNow?.text,
          skippedPositionBoxes: c.boxOutcomes?.length ? c.boxOutcomes : undefined,
          preparationNY: trim(c.nyPrep?.text, 800),
          directionAndClose: c.joint,
          firstPassOnly: true,
          // Local calculations are evidence, not the user's motivation.
          check: trim(o.review?.localAnswer, 3500),
          skip15m: !voice && c.counts.skips ? trim(c.study.summary(), 800) : undefined,
        },
    counts: c.counts,
    orders,
    priorSessions:
      !voice && o.includePlaybook && !anchor && !o.linked ? o.priorStats?.(closedThrough) : undefined,
    playbook:
      !voice && o.includePlaybook === true
        ? o.playbookFor?.(Math.min(closedThrough, anchor?.time ?? closedThrough))
        : undefined,
    confirmed:
      !voice && o.examples
        ? studyExamples(
            o.examples,
            c.symbol,
            Math.min(closedThrough, anchor?.time ?? closedThrough) + 1,
            Date.now(),
          )
        : undefined,
    decisions: c.decisions
      .slice(-8)
      .map((d) => ({ time: d.time, kind: d.kind, text: trim(d.text, 280), detail: d.detail })),
    comparisons: c.firstComparisons
      .filter((d) => d.availableAt <= closedThrough)
      .slice(0, voice ? 2 : 5)
      .map((d) => ({
        time: d.time,
        kind: d.kind,
        action: trim(d.action, 180),
        reason: trim(d.reason, 240),
        submittedPrice: d.submittedPrice,
        planTime: d.planTime,
        originalTime: d.originalTime,
        summary: trim(d.summary, voice ? 260 : 620),
        preparation: trim(d.preparation?.text, 360),
        close: trim(d.confirmation?.text, 320),
        alignment: d.alignment,
        laterExplanation:
          d.decisionKey &&
          trim(
            c.explanations
              .get(d.decisionKey)
              ?.filter((t) => !t.privateMemory && t.time <= closedThrough)
              .at(-1)?.text,
            280,
          ),
      })),
    skipped: c.skips.slice(0, 5).map((s) => ({
      time: s.time,
      text: trim(s.text, 280),
      reasons: s.reasons.slice(0, 5).map((r) => trim(r, 80)),
      status: s.status,
    })),
    targets: c.targets,
    history,
  };
  // Drop older material by category before the 48,000-character server limit.
  // Never cut JSON or split a candle or price in the middle of a number.
  let context = JSON.stringify(data);
  if (context.length > 48000) {
    const compact = {
      ...data,
      shortened: true,
      history: history.slice(-2),
      last1m_T_O_H_L_C: data.last1m_T_O_H_L_C.slice(-24),
      comparisons: data.comparisons.slice(0, 2),
      decisions: data.decisions.slice(-3),
      skipped: data.skipped.slice(0, 2),
      edits: data.edits.slice(-3),
      chart: { ...data.chart, drawings: data.chart.drawings?.slice(0, 5) },
    };
    context = JSON.stringify(compact);
    if (context.length > 48000)
      context = JSON.stringify({
        symbol: c.symbol,
        cursor: c.time,
        timezone: o.zone,
        shortened: true,
        closed: frames,
        market: data.market,
        playbook: data.playbook,
        chart: { market: chart.market, frame: chart.frame, image: !!chart.image, forming: chart.forming },
        selected: data.selected,
        currentPlan: data.currentPlan,
        counts: data.counts,
        comparisons: data.comparisons.slice(0, 1),
        replayReview: data.replayReview,
      });
  }
  return {
    context,
    image: chart.image,
    reason: chart.reason,
    time: c.time,
    frame: chart.frame,
    market: chart.market,
    drawings: JSON.parse(context).chart?.drawings?.length ?? 0,
    decisions: orders.length,
    lastClose: frames[0].bar?.close,
  };
}
