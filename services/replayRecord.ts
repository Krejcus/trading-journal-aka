import type { BacktestRun } from './backtestTypes';
import type { ReadMentorChart } from './replaySight';
export type ReplayShot = {
  id: string;
  run: string;
  time: number;
  kind: string;
  frame?: string;
  image?: string;
  reason?: string;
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
    const capture = () => {
      try {
        const pane = read?.(time);
        if (
          !pane ||
          pane.market !== next.executionSymbol ||
          pane.bucket > time ||
          pane.last.time !== pane.bucket ||
          pane.painted.ts !== pane.bucket * 1000 ||
          pane.animating
        )
          return false;
        const source = pane.screenshot();
        if (!source.width || !source.height) return false;
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(1440, source.width);
        canvas.height = Math.round((source.height * canvas.width) / source.width);
        const g = canvas.getContext('2d');
        if (!g) return false;
        g.drawImage(source, 0, 0, canvas.width, canvas.height);
        shot.frame = pane.frame;
        shot.image = canvas.toDataURL('image/jpeg', 0.84);
        save(shot);
        return true;
      } catch {
        return false;
      }
    };
    if (!capture()) {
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
