import { marketEvidence, minuteEnd } from './replayEvidence';
import { methodText, mentions } from './replayStrategy';
import { checkedShot, type ReplayShot } from './replayRecord';
import {
  backtestNoteSessionAt,
  backtestSessionPlan,
  backtestTradeEntryOrderIds,
} from './backtestSessionNotes';
import type { BacktestRun } from './backtestTypes';
import type { StudyMark } from './replayStudy';
import type { MentorBar } from './replayMentor';
import { putExample, type PlaybookData, type PlaybookExample, type PlaybookView } from './replayPlaybook';

export type ClosedEntry = {
  source: string;
  order: string;
  run: string;
  side: 'buy' | 'sell';
  time: number;
  exit: number;
  price: number;
  stop?: number;
  target?: number;
  symbol: string;
  event?: string;
  skip?: string;
  placedAt?: number;
  position?: string;
  filledAt?: number;
  submitted?: {
    type: 'market' | 'limit' | 'stop';
    price?: number;
    quantity?: number;
    stopLoss?: number;
    takeProfit?: number;
  };
};
export function closedEntries(run: BacktestRun): ClosedEntry[] {
  const rt = run.runtimeState;
  const at = rt.replay.cursorTime;
  if (at == null || rt.replay.phase !== 'active') return [];
  const open = new Set(rt.positions.map((p) => p.positionId));
  const result = new Map<string, ClosedEntry>();
  for (const t of rt.closedTrades) {
    if (t.runId !== run.id || t.instrument !== run.executionSymbol || !t.positionId || open.has(t.positionId))
      continue;
    const order = backtestTradeEntryOrderIds(rt, t)[0];
    if (!order) continue;
    const first = rt.fills.find((f) => f.orderId === order && f.positionId === t.positionId);
    if (!first || first.filledAt > t.exitTime) continue;
    const existing = result.get(t.positionId);
    if (existing) {
      existing.exit = Math.max(existing.exit, t.exitTime);
      continue;
    }
    const placed = rt.orderEvents?.find(
      (e) => e.kind === 'created' && e.orderId === order && e.marketTime <= first.filledAt,
    );
    result.set(t.positionId, {
      source: JSON.stringify([run.id, 'order', order]),
      order,
      event: placed?.id,
      position: t.positionId,
      placedAt: placed?.recordedAt,
      filledAt: first.filledAt,
      submitted: placed?.submitted
        ? { ...placed.submitted, quantity: placed.quantity, price: placed.price }
        : undefined,
      run: run.id,
      side: t.direction === 'Long' ? 'buy' : 'sell',
      time: placed?.marketTime ?? first.filledAt,
      exit: t.exitTime,
      symbol: t.instrument,
      price: first.price,
      stop: t.initialStopLoss,
      target: t.initialTakeProfit,
    });
  }
  return [...result.values()].filter((e) => e.exit <= at).sort((a, b) => a.exit - b.exit);
}
export function acceptReflection(
  data: PlaybookData,
  entry: ClosedEntry,
  original: PlaybookExample | undefined,
  value: string,
  at: number,
  now: number,
  kind: 'confirmed' | 'corrected' | 'manual',
) {
  const reason = value.trim();
  const stored = data.samples.find((s) => s.source === entry.source);
  if (
    !reason ||
    reason.length > 320 ||
    at < entry.exit ||
    stored?.written !== original?.written ||
    stored?.review ||
    (stored && (stored.origin !== 'order' || stored.side !== entry.side || stored.available > at))
  )
    return data;
  const base: PlaybookExample = stored ?? {
    run: entry.run,
    source: entry.source,
    note: 'reflection:' + entry.order,
    origin: 'order',
    side: entry.side,
    time: entry.time,
    available: at,
    written: now,
    frame: '1m',
    reason,
  };
  return putExample(data, { ...base, review: { reason, at, written: now, kind, standalone: !stored } });
}
export const reflectionPrompt = [
  'Jsi Astra. Česky a vlastními slovy vysvětli obchodníkovi, jak chápeš jeho první vstup. Tykej mu.',
  'Vycházej hlavně z jeho důvodu v entry.reason. Co bylo kontextem, co spouštěčem a co motivem pro SL a TP? Rozliš známá fakta a domněnky. Chybějící důvod si nech vysvětlit.',
  'Číselné ceny už jsou na kartě, v odpovědi je vynech. Směr, rámec a podmínku pojmenuj přesně. Cenu zadání určuje výhradně entry.plannedPrice a plnění jen entry.firstFill. Dotyk úrovně, knot ani hranice FVG nedokazují čas nebo cenu kliknutí.',
  'U FVG jsou top a bottom původní hranice, remainingTop a remainingBottom teprve stav po svíčce. U VWAP s partialSession počítej s chybějícími daty.',
  'Kresby manual jsou uživatelské, managed jsou vedené simulátorem. confirmedPrinciples jsou potvrzená obecná pravidla. Starší příklady nedokazují motiv. Nehodnoť výsledek, nepřidávej pravidla ani doporučení.',
  'Vrať pouze JSON {"summary":"jedna až dvě věty do 320 znaků","question":"jedna konkrétní ověřovací otázka do 180 znaků?"}. Pokud motiv neznáš, vrať summary null a zeptej se na důvod.',
].join(' ');
export function decisionPlan(run: BacktestRun, entry: ClosedEntry) {
  if (entry.run !== run.id || entry.symbol !== run.executionSymbol) return;
  const { day, session } = backtestNoteSessionAt(entry.time);
  return (
    backtestSessionPlan(
      run.runtimeState.notes?.filter((n) =>
        entry.placedAt ? n.recordedAt < entry.placedAt : n.marketTime < entry.time,
      ),
      day,
      session,
      entry.time,
    ) ?? undefined
  );
}
export function reflectionInput(
  entry: ClosedEntry,
  original: PlaybookExample | undefined,
  view: PlaybookView,
  bars: readonly MentorBar[],
  marks: StudyMark[] = [],
  options: { run?: BacktestRun; shot?: ReplayShot; withImage?: boolean } = {},
) {
  const shot = checkedShot(entry, options.shot, options.withImage);
  const plan = options.run && decisionPlan(options.run, entry);
  const pending = entry.filledAt != null && entry.filledAt > entry.time;
  if (
    original &&
    (original.source !== entry.source ||
      original.time > entry.time ||
      original.available > entry.time ||
      original.review)
  )
    original = undefined;
  const market = marketEvidence(bars, entry.time);
  const terms = mentions(original?.reason ?? '');
  const possible = view.groups
    .flatMap((g) => g.examples)
    .filter(
      (e) =>
        e.source !== entry.source &&
        e.side === entry.side &&
        e.time < entry.time &&
        e.available < entry.time &&
        (!e.review || e.review.at < entry.time) &&
        backtestNoteSessionAt(e.time).session === backtestNoteSessionAt(entry.time).session,
    )
    .map((e) => ({
      e,
      shared: mentions(e.reason).filter((k) => terms.includes(k)),
      same: !!original?.pattern && e.pattern === original.pattern,
    }))
    .filter((x) => x.shared.length || x.same)
    .sort(
      (a, b) => Number(b.same) - Number(a.same) || b.shared.length - a.shared.length || b.e.time - a.e.time,
    );
  const examples = (skip: boolean) =>
    possible
      .filter((x) => (x.e.origin === 'skip') === skip && x.e.origin !== 'practice')
      .slice(0, 2)
      .map((x) => ({ reason: x.e.reason, samePattern: x.same, commonMentions: x.shared }));
  const submitted = entry.submitted;
  const stop = submitted ? submitted.stopLoss : pending ? undefined : entry.stop;
  const target = submitted ? submitted.takeProfit : pending ? undefined : entry.target;
  const plannedPrice = submitted?.price ?? (pending ? undefined : entry.price);
  const risk =
    plannedPrice != null && stop != null
      ? (plannedPrice - stop) * (entry.side === 'buy' ? 1 : -1)
      : undefined;
  const related = view.groups
    .flatMap((g) => g.examples)
    .filter(
      (e) =>
        e.review &&
        e.source !== entry.source &&
        e.side === entry.side &&
        e.review.at < entry.time &&
        e.time < entry.time &&
        e.available < entry.time &&
        (!original?.pattern || original.pattern === e.pattern),
    )
    .sort((a, b) => b.review!.written - a.review!.written)
    .slice(0, 2);
  const end = minuteEnd(bars, entry.time) - 1;
  return {
    image: shot?.image,
    context: JSON.stringify({
      symbol: entry.symbol,
      timezone: options.run?.config.timezone,
      market,
      chart: shot
        ? {
            frame: shot.frame,
            image: !!shot.image,
            drawings: shot.drawings,
            capture: 'at decision, before execution',
          }
        : undefined,
      plan: plan
        ? {
            bias: plan.bias,
            expectation: plan.expectation.slice(0, 320),
            rationale: plan.rationale?.slice(0, 320),
            invalidation: plan.invalidation.slice(0, 320),
            rule: plan.rule && {
              minutes: plan.rule.minutes,
              relation: plan.rule.relation,
              price: plan.rule.price.slice(0, 16),
            },
          }
        : undefined,
      confirmedPrinciples: methodText(view.method),
      ...(view.drawingRules?.length ? {confirmedDrawingRules:view.drawingRules}:{}),
      similarTaken: examples(false),
      similarSkipped: examples(true),
      cursor: entry.time,
      entry: {
        direction: entry.side,
        kind: entry.skip ? 'skipped' : 'order',
        orderType: submitted?.type,
        quantity: submitted?.quantity,
        plannedPrice,
        riskPoints: risk != null && risk > 0 ? risk : undefined,
        firstFill:
          pending || entry.skip || submitted?.type === 'limit' || submitted?.type === 'stop'
            ? undefined
            : entry.price,
        initialStop: stop,
        initialTarget: target,
        reason: original?.reason,
        frame: original?.frame,
      },
      candles1m:
        end < 0
          ? []
          : bars
              .slice(Math.max(0, end - 19), end + 1)
              .filter((b) => b.time <= entry.time)
              .map(({ time, open, high, low, close }) => ({ time, open, high, low, close })),
      observedAtEntry: original
        ? marks
            .filter((m) => m.from.time <= entry.time && m.to.time <= entry.time)
            .slice(0, 6)
            .map((m) => m.finding.slice(0, 180))
        : undefined,
      strategy:
        view.general &&
        (view.general.available < entry.time ||
          (view.general.available === entry.time && entry.placedAt && view.general.written < entry.placedAt))
          ? view.general.text
          : undefined,
      previousExamples: related.map((e) => e.review!.reason),
    }),
  };
}
export function parseReflection(raw: string): { summary: string | null; question: string } | undefined {
  try {
    const { summary, question } = JSON.parse(
      raw
        .trim()
        .replace(/^\x60{3}(?:json)?\s*/i, '')
        .replace(/\x60{3}$/, ''),
    );
    if (summary !== null && (typeof summary !== 'string' || !summary.trim() || summary.length > 320)) return;
    if (typeof question !== 'string' || question.length > 180 || !question.trim().endsWith('?')) return;
    return { summary: summary?.trim() ?? null, question: question.trim() };
  } catch {
    return;
  }
}

// An explicit connection test. It takes no application state or customer data.
export function exampleReflection() {
  const time = Date.UTC(2025, 0, 2, 14, 35) / 1000;
  const entry: ClosedEntry = {
    source: 'demo',
    order: 'demo',
    run: 'demo',
    time,
    exit: time + 60,
    side: 'buy',
    symbol: 'MNQ',
    price: 20000,
    filledAt: time,
    submitted: { type: 'market', quantity: 1, stopLoss: 19992, takeProfit: 20016 },
  };
  const example: PlaybookExample = {
    run: entry.run,
    source: entry.source,
    note: 'demo',
    side: entry.side,
    origin: 'order',
    time,
    available: time,
    written: 1,
    frame: '1m',
    reason: 'Fiktivní příklad. Po průrazu jsem čekal na návrat do FVG na 1m. Stop jsem dal pod swing.',
  };
  const bars = [
    [19995, 19998, 19994, 19996],
    [19996, 19997, 19993, 19995],
    [19995, 20005, 19994, 20004],
    [20004, 20006, 20001, 20005],
    [20005, 20007, 20003, 20004],
    [20004, 20005, 19999, 20000],
  ].map(([open, high, low, close], i) => ({ open, high, low, close, time: time - (5 - i) * 60 }));
  return reflectionInput(
    entry,
    example,
    { groups: [], total: 0, attempts: 0, situations: 0, method: ['fvg', 'stopSwing'] },
    bars,
  );
}
