import { backtestNoteSessionAt, type BacktestSkipNote } from './backtestSessionNotes';
import type { BacktestRun } from './backtestTypes';
import { boxResult, validBox } from './replayBox';
import { checkClose } from './replayCloseRule';
import type { MentorBar } from './replayMentor';
import { playbookLabel, type PlaybookExample } from './replayPlaybook';
import { decisionPlan, closedEntries } from './replayReflection';
import { normalizeReason } from './replayStrategy';
import { sameStrategy } from './replayRecap';

export function skipCategory(note: Pick<BacktestSkipNote, 'text' | 'reasons'>) {
  const words = normalizeReason([...note.reasons, note.text].join(' '));
  const hesitation =
    /\b(?:vahal|vaham|zavahal|bal jsem|strach|neodvazil|nejistota|obava)\b/.test(words) &&
    !/\b(?:nebyl|nemel|bez|zadny|necitil|neni)\s+(?:jsem\s+)?(?:to\s+)?(?:ze?\s+)?(?:strach|nejistot|obav)/.test(
      words,
    );
  const filter =
    /choppy|proti bias|maly pomer|neni cisty spoustec|chybel|chybela|chybi|nespln|zakaz|mimo plan|filtr|bez potvrzeni/.test(
      words,
    );
  return hesitation && filter
    ? 'Kombinace důvodů'
    : hesitation
      ? 'Zmíněné váhání'
      : filter
        ? 'Zmíněný filtr'
        : /pozde|nestihl|ujel/.test(words)
          ? 'Pozdní reakce'
          : 'Jiný / neurčený';
}

export function continuedAfterExit(
  bars: readonly MentorBar[],
  cursor: number,
  exit: number,
  side: 'buy' | 'sell',
  entry: number,
  sl?: number,
  tp?: number,
) {
  if (!(cursor > exit) || !validBox(side, entry, sl, tp)) return 'unknown';
  let previous = exit;
  for (const b of bars) {
    if (b.time <= exit) continue;
    if (b.time > cursor) break;
    if (
      b.time !== previous + 60 ||
      ![b.open, b.high, b.low, b.close].every(Number.isFinite) ||
      b.high < Math.max(b.open, b.close) ||
      b.low > Math.min(b.open, b.close)
    )
      return 'gap';
    previous = b.time;
    const long = side === 'buy';
    if (long ? b.open <= sl! : b.open >= sl!) return 'sl';
    if (long ? b.open >= tp! : b.open <= tp!) return 'tp';
    const stopped = long ? b.low <= sl! : b.high >= sl!;
    const target = long ? b.high >= tp! : b.low <= tp!;
    if (stopped && target) return 'ambiguous';
    if (stopped || target) return target ? 'tp' : 'sl';
  }
  return previous < cursor ? 'gap' : 'open';
}

const emptyRow = (label: string) => ({
  label,
  n: 0,
  wins: 0,
  losses: 0,
  net: 0,
  excursions: 0,
  mfe: 0,
  mae: 0,
  plan: 0,
  againstPlan: 0,
  closeRules: 0,
  missedClose: 0,
  unknownClose: 0,
  changed: 0,
  widened: 0,
  tightened: 0,
  removed: 0,
  unexplainedMoves: 0,
  manual: 0,
  wouldTp: 0,
  wouldSl: 0,
  skips: 0,
  tp: 0,
  sl: 0,
  waiting: 0,
  ambiguous: 0,
});
export type PracticeRow = ReturnType<typeof emptyRow>;
const round = (n: number) => Math.round(n * 100) / 100;
function finish(row: PracticeRow) {
  const { mfe, mae, excursions, net, ...facts } = row;
  return {
    ...facts,
    net: round(net),
    excursions,
    meanMfeR: excursions ? round(mfe / excursions) : undefined,
    meanMaeR: excursions ? round(mae / excursions) : undefined,
  };
}

// Consume a day at a time, keeping only counters. This lets large histories be
// evaluated without retaining every minute of every attempt in React memory.
export function practiceReport(reference: BacktestRun, until: number, samples: PlaybookExample[]) {
  const rows = new Map<string, PracticeRow>();
  const row = (name: string) => {
    const found = rows.get(name) ?? emptyRow(name);
    rows.set(name, found);
    return found;
  };
  const overall = row('Celkem');
  const seen = new Set<string>(),
    runs = new Set<string>();
  let ignored = 0,
    unavailable = 0;
  function add(run: BacktestRun, tape?: readonly MentorBar[]) {
    const rt = run.runtimeState,
      t = rt.replay.cursorTime;
    if (!sameStrategy(reference, run) || t == null || t > until || runs.has(run.id)) return;
    runs.add(run.id);
    if (!tape) unavailable++;
    const bars = tape?.filter((b) => b.time <= t) ?? [];
    const notes = rt.notes ?? [];
    const group = (time: number, side: 'buy' | 'sell', key: string) => {
      const x = samples.find(
        (s) =>
          s.run === run.id && s.source === key && s.time === time && s.available <= time && s.side === side,
      );
      const session = backtestNoteSessionAt(time).session === 'ny' ? 'NY' : 'Londýn';
      const basic = session + ' · ' + (side === 'buy' ? 'Long' : 'Short');
      const set = [overall, row(basic)];
      if (x?.pattern) set.push(row(basic + ' · ' + x.frame + ' · ' + playbookLabel(x.pattern)));
      return set;
    };
    for (const entry of closedEntries(run)) {
      const parts = rt.closedTrades.filter((x) => x.positionId === entry.position && x.runId === run.id);
      if (!parts.length) continue;
      const first = parts[0];
      const id = ['trade', entry.time, entry.side, entry.price].join('|');
      const description = notes.find((n) => n.kind === 'entry' && n.orderId === entry.order);
      if (
        seen.has(id) ||
        parts.some((p) => p.outcomeAmbiguous || p.exitTime > t) ||
        description?.late ||
        description?.replayed ||
        (description?.notedAtCursor ?? entry.time) > entry.time
      ) {
        ignored++;
        continue;
      }
      seen.add(id);
      const plan = decisionPlan(run, entry);
      const status = plan?.rule ? checkClose(plan.rule, bars, entry.time).status : undefined;
      const moves = (rt.orderEvents ?? []).filter(
        (e) =>
          e.positionId === entry.position &&
          e.runId === run.id &&
          e.instrument === run.executionSymbol &&
          ['position-stop-moved', 'position-stop-cleared'].includes(e.kind) &&
          e.marketTime >= first.entryTime &&
          e.marketTime <= entry.exit,
      );
      const changes = moves.flatMap((e) =>
        e.price != null && e.previousPrice != null
          ? [(e.price - e.previousPrice) * (entry.side === 'buy' ? 1 : -1)]
          : [],
      );
      const noReason = moves.filter(
        (e) =>
          !notes.some(
            (n) =>
              n.kind === 'move' &&
              n.eventId === e.id &&
              !n.replayed &&
              !n.late &&
              n.marketTime === e.marketTime &&
              (n.notedAtCursor ?? n.marketTime) <= e.marketTime &&
              (n.reason || n.text.trim()),
          ),
      ).length;
      const pnl = parts.reduce((s, p) => s + p.pnl, 0);
      const single =
        parts.length === 1 &&
        rt.fills.filter((f) => f.positionId === entry.position && f.filledAt <= entry.exit).length === 1;
      const measurable =
        single &&
        first.actualExcursionQuality !== 'legacy-unknown' &&
        Number(first.riskAmount) > 0 &&
        Number.isFinite(first.maeR) &&
        Number.isFinite(first.mfeR) &&
        first.maeR! >= 0 &&
        first.mfeR! >= 0;
      const manual = first.reason === 'manual' && single;
      const unchanged =
        first.stopLoss === first.initialStopLoss &&
        first.takeProfit === first.initialTakeProfit &&
        !rt.orderEvents?.some(
          (e) =>
            e.positionId === entry.position && e.kind.startsWith('position-') && e.marketTime <= entry.exit,
        );
      const after =
        manual && unchanged
          ? continuedAfterExit(bars, t, entry.exit, entry.side, entry.price, entry.stop, entry.target)
          : undefined;
      for (const r of group(entry.time, entry.side, entry.source)) {
        r.n++;
        r.net += pnl;
        r.wins += Number(pnl > 0);
        r.losses += Number(pnl < 0);
        if (measurable) {
          r.excursions++;
          r.mae += first.maeR!;
          r.mfe += first.mfeR!;
        }
        if (plan) {
          r.plan++;
          if (plan.bias !== 'neutral' && plan.bias !== first.direction.toLowerCase()) r.againstPlan++;
        }
        if (status) {
          r.closeRules++;
          r.missedClose += Number(status === 'missed');
          r.unknownClose += Number(status === 'unknown');
        }
        r.changed += Number(!!moves.length);
        r.widened += Number(changes.some((d) => d < 0));
        r.tightened += Number(changes.some((d) => d > 0));
        r.removed += Number(moves.some((e) => e.kind === 'position-stop-cleared'));
        r.unexplainedMoves += noReason;
        if (manual) {
          r.manual++;
          r.wouldSl += Number(after === 'sl');
          r.wouldTp += Number(after === 'tp');
        }
      }
    }
    for (const n of notes) {
      if (n.kind !== 'skip' || n.marketTime > t) continue;
      const id = ['skip', n.marketTime, n.side, n.price, n.stopLoss, n.takeProfit].join('|');
      if (seen.has(id) || n.replayed || n.late || (n.notedAtCursor ?? n.marketTime) > n.marketTime) {
        ignored++;
        continue;
      }
      seen.add(id);
      const result = n.boxId ? boxResult(n, bars, t).status : 'invalid';
      for (const r of [
        ...group(n.marketTime, n.side, JSON.stringify([run.id, 'skip', n.id])),
        row('Nevzal · ' + skipCategory(n)),
      ]) {
        r.skips++;
        r.tp += Number(result === 'tp');
        r.sl += Number(result === 'sl');
        r.waiting += Number(result === 'waiting' || result === 'open');
        r.ambiguous += Number(result === 'gap' || result === 'ambiguous' || result === 'invalid');
      }
    }
  }
  const summary = () => ({ count: runs.size, ignored, unavailable, rows: [...rows.values()].map(finish) });
  return { add, summary };
}
