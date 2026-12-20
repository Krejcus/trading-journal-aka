import type { MentorBar } from './replayMentor';
import type { BacktestRun } from './backtestTypes';
import { visibleDrawings, jpeg, paneMatchesTape, type ReadMentorChart } from './replaySight';
export type ReplayShot = {
  id: string;
  run: string;
  time: number;
  kind: string;
  frame?: string;
  image?: string;
  reason?: string;
  // Only for the synchronous pre-transition canvas, never for a retry.
  decision?: {
    version: 27;
    market: string;
    order?: string;
    skip?: string;
    time: number;
    drawings: ReturnType<typeof visibleDrawings>;
  };
};
export type ShotSink = (shot: ReplayShot) => void;
const labels: Record<string, string> = {
  created: 'Před zadáním',
  filled: 'Plnění',
  cancelled: 'Zrušení',
  'entry-moved': 'Posun vstupu',
};
/** Synchronous capture at the engine transition. Never reuse a canvas from a later cursor. */
export function recordChange(
  before: BacktestRun,
  next: BacktestRun,
  read: ReadMentorChart | null,
  save: ShotSink,
  tape?: () => readonly MentorBar[],
) {
  const a = before.runtimeState,
    b = next.runtimeState;
  const prev = a.orderEvents ?? [],
    current = b.orderEvents ?? [];
  const events =
    prev === current
      ? []
      : current.length > prev.length
        ? current.slice(prev.length)
        : current.filter((e) => !prev.some((p) => p.id === e.id));
  const trades = b.closedTrades.slice(a.closedTrades.length);
  const skip =
    b.notes !== a.notes
      ? b.notes?.find((n) => n.kind === 'skip' && !a.notes?.some((p) => p.id === n.id))
      : undefined;
  if (!events.length && !trades.length && !skip) return;
  const moments = new Map<number, { ids: string[]; labels: Set<string> }>();
  function add(time: number, id: string, kind: string) {
    const m = moments.get(time) ?? { ids: [], labels: new Set<string>() };
    m.ids.push(id);
    m.labels.add(kind);
    moments.set(time, m);
  }
  for (const e of events)
    add(e.marketTime, e.id, labels[e.kind] ?? (e.kind.includes('stop') ? 'Změna SL' : 'Změna TP'));
  for (const t of trades) add(t.exitTime, t.id, 'Výstup');
  if (skip) add(skip.marketTime, skip.id, 'Nevzal');
  for (const [time, m] of moments) {
    const shot: ReplayShot = { id: m.ids[0], run: next.id, time, kind: [...m.labels].join(' · ') };
    const placed = events.find((e) => e.id === shot.id && e.kind === 'created' && e.marketTime === time);
    const skipped = skip && skip.id === shot.id && !skip.late && !skip.replayed ? skip.id : undefined;
    const capture = (immediate = false) => {
      try {
        const pane = read?.(time);
        if (
          !pane ||
          pane.market !== next.executionSymbol ||
          pane.bucket > time ||
          pane.last.time !== pane.bucket ||
          pane.painted.ts !== pane.bucket * 1000 ||
          !(['open', 'high', 'low', 'close'] as const).every(
            (k) => Number.isFinite(pane.last[k]) && pane.last[k] === pane.painted[k],
          ) ||
          pane.animating
        )
          return false;
        shot.frame = pane.frame;
        if (
          immediate &&
          (placed || skipped) &&
          tape &&
          paneMatchesTape(pane, tape(), time, next.executionSymbol) &&
          a.replay.cursorTime === time &&
          before.id === next.id &&
          a.maxRevealedTime != null &&
          a.maxRevealedTime <= time
        ) {
          shot.decision = {
            version: 27,
            market: pane.market,
            time,
            order: placed?.orderId,
            skip: skipped,
            drawings: visibleDrawings(pane, time),
          };
        }
        shot.image = jpeg(pane.screenshot(), 520000);
        if (!shot.image) return false;
        save(shot);
        return true;
      } catch {
        return false;
      }
    };
    if (!capture(true)) {
      if (shot.decision) {
        // A later canvas at the same timestamp could include a fill or a changed drawing.
        save({ ...shot, reason: 'Kresby ověřeny, snímek se nepodařilo zachytit.' });
        continue;
      }
      let attempts = 0;
      const retry = () => {
        if (capture()) return;
        if (++attempts < 18) requestAnimationFrame(retry);
        else save({ ...shot, reason: 'Chybí ověřený snímek v čase události.' });
      };
      requestAnimationFrame(retry);
    }
  }
}

export type DecisionKey = {
  run: string;
  time: number;
  symbol: string;
  event?: string;
  order?: string;
  skip?: string;
};
export function checkedShot(key: DecisionKey, shot?: ReplayShot, withImage = false) {
  const d = shot?.decision;
  if (
    !d ||
    d.version !== 27 ||
    !key.event ||
    key.event !== shot?.id ||
    key.run !== shot.run ||
    key.time !== shot.time ||
    d.time !== key.time ||
    d.market !== key.symbol ||
    (!key.order && !key.skip) ||
    d.order !== (key.order || undefined) ||
    d.skip !== key.skip ||
    !Array.isArray(d.drawings) ||
    !shot.frame ||
    !/^(?:[1-9][0-9]{0,4}[smhd]?|D|W|M)$/.test(shot.frame)
  )
    return;
  const drawings = d.drawings.slice(-14).flatMap((item) => {
    if (
      !item ||
      typeof item.tool !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,48}$/.test(item.tool) ||
      !Array.isArray(item.points)
    )
      return [];
    const points = item.points
      .slice(0, 6)
      .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && p[0] <= key.time && Number.isFinite(p[1]))
      .map(([t, p]) => [t, p]);
    if (!points.length) return [];
    const levels = 'boxLevels' in item ? item.boxLevels : undefined;
    const validLevels =
      levels &&
      ['LongPosition', 'ShortPosition'].includes(item.tool) &&
      [levels.entry, levels.takeProfit, levels.stopLoss].every(Number.isFinite);
    return [
      {
        tool: item.tool,
        origin: levels?.source === 'managed' ? 'managed' : 'manual',
        selected: item.selected === true,
        points,
        box: validLevels
          ? { entry: levels.entry, takeProfit: levels.takeProfit, stopLoss: levels.stopLoss }
          : undefined,
      },
    ];
  });
  const image =
    withImage &&
    typeof shot.image === 'string' &&
    shot.image.length <= 520000 &&
    shot.image.startsWith('data:image/jpeg;base64,/9j/') &&
    /^[a-zA-Z0-9+/]+={0,2}$/.test(shot.image.slice(23))
      ? shot.image
      : undefined;
  return { frame: shot.frame, drawings, image };
}
