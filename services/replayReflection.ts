import { backtestTradeEntryOrderIds } from './backtestSessionNotes';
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
export const reflectionPrompt =
  'Jsi Astra. Vlastními slovy krátce česky vysvětli obchodníkovi, jak chápeš jeho první vstup. Tykej mu. Rozliš kontext, spouštěč a umístění SL a TP, jen když jsou doložené. Vycházej hlavně z jeho důvodu. Starší příklady nejsou důkaz o tomto vstupu. Nehodnoť výsledek, nepřidávej pravidla ani doporučení. Vrať pouze JSON {"summary":"jedna až dvě věty do 320 znaků","question":"jedna konkrétní ověřovací otázka do 180 znaků?"}. Pokud motiv neznáš, vrať summary null a zeptej se na chybějící důvod.';
export function reflectionInput(
  entry: ClosedEntry,
  original: PlaybookExample | undefined,
  view: PlaybookView,
  bars: readonly MentorBar[],
  marks: StudyMark[] = [],
) {
  const related = view.groups
    .flatMap((g) => g.examples)
    .filter(
      (e) =>
        e.review &&
        e.source !== entry.source &&
        e.side === entry.side &&
        e.review.at < entry.time &&
        (!original?.pattern || original.pattern === e.pattern),
    )
    .sort((a, b) => b.review!.written - a.review!.written)
    .slice(0, 2);
  let end = bars.length - 1;
  while (end >= 0 && bars[end].time > entry.time) end--;
  return {
    context: JSON.stringify({
      symbol: entry.symbol,
      cursor: entry.time,
      entry: {
        direction: entry.side,
        firstFill: entry.price,
        initialStop: entry.stop,
        initialTarget: entry.target,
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
      strategy: view.general?.text,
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
