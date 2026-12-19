import {
  backtestNoteSessionAt,
  backtestTradeEntryOrderIds,
  summarizeBacktestNotes,
} from './backtestSessionNotes';
import type { BacktestRun } from './backtestTypes';
import { strategyName, playbookLabel, type PlaybookExample } from './replayPlaybook';
export function sameStrategy(a: BacktestRun, b: BacktestRun) {
  return (
    a.accountId === b.accountId &&
    a.executionSymbol === b.executionSymbol &&
    strategyName(a.config.strategy).toLowerCase() === strategyName(b.config.strategy).toLowerCase()
  );
}
export function recap(runs: BacktestRun[], until = Infinity, samples: PlaybookExample[] = []) {
  const groups = new Map<string, { n: number; wins: number; losses: number; pnl: number }>();
  let excluded = 0,
    unexplained = 0,
    missingMoves = 0,
    missingPlans = 0,
    skips = 0;
  const seen = new Set<string>();
  for (const run of runs) {
    const rt = run.runtimeState,
      t = rt.replay.cursorTime;
    if (t == null || t > until) continue;
    const counts = summarizeBacktestNotes(rt);
    unexplained += counts.entries - counts.entriesDescribed;
    missingMoves += counts.moves - counts.movesExplained;
    missingPlans += Number(!counts.plans);
    skips += counts.skips;
    const trades = new Map<string, typeof rt.closedTrades>();
    for (const trade of rt.closedTrades) {
      const k = trade.positionId ?? trade.id;
      const arr = trades.get(k) ?? [];
      arr.push(trade);
      trades.set(k, arr);
    }
    for (const [id, parts] of trades) {
      const trade = parts[0],
        entry = trade.entryTime;
      const orderIds = backtestTradeEntryOrderIds(rt, trade);
      const notes = rt.notes ?? [];
      const original = rt.orderEvents?.find((e) => e.kind === 'created' && orderIds.includes(e.orderId));
      const at = original?.marketTime ?? entry;
      const note = notes.find((n) => n.kind === 'entry' && orderIds.includes(n.orderId));
      if (
        parts.some((p) => p.outcomeAmbiguous || p.exitTime > t) ||
        rt.positions.some((p) => p.positionId === id) ||
        note?.replayed ||
        note?.late ||
        (note?.notedAtCursor ?? at) > at
      ) {
        excluded++;
        continue;
      }
      const key = [run.executionSymbol, at, trade.direction, trade.entryPrice].join('|');
      if (seen.has(key)) {
        excluded++;
        continue;
      }
      seen.add(key);
      const pnl = parts.reduce((s, p) => s + p.pnl, 0);
      const scope = backtestNoteSessionAt(at);
      const plan = notes
        .filter(
          (n) =>
            n.kind === 'plan' &&
            !n.late &&
            !n.replayed &&
            n.day === scope.day &&
            n.session === scope.session &&
            (n.notedAtCursor ?? n.marketTime) <= at &&
            n.marketTime <= at &&
            (n.marketTime < at || n.recordedAt <= (original?.recordedAt ?? 0)),
        )
        .sort((a, b) => a.marketTime - b.marketTime || a.recordedAt - b.recordedAt)
        .at(-1);
      const conditions = ['Celkem', trade.direction, scope.session === 'ny' ? 'New York' : 'Londýn'];
      if (plan?.kind === 'plan') {
        conditions.push(
          plan.bias === 'neutral'
            ? 'Neutrální plán'
            : plan.bias === trade.direction.toLowerCase()
              ? 'Ve směru plánu'
              : 'Proti plánu',
        );
        if (plan.rule) conditions.push('Plán s podmínkou close');
      } else conditions.push('Bez plánu');
      if (note?.kind === 'entry') {
        if (note.level) conditions.push(note.level);
        if (note.reaction) conditions.push(note.reaction === 'breakout' ? 'Průraz' : 'Odraz');
        if (note.reaction && note.level)
          conditions.push((note.reaction === 'breakout' ? 'Průraz ' : 'Odraz ') + note.level);
      }
      const firstOrder = original?.orderId ?? orderIds[0];
      const setup =
        firstOrder &&
        samples.find(
          (e) =>
            e.origin === 'order' &&
            e.run === run.id &&
            e.source === JSON.stringify([run.id, 'order', firstOrder]) &&
            e.time === at &&
            e.available <= at,
        );
      if (setup && setup.pattern) {
        conditions.push('Playbook · ' + setup.frame + ' · ' + playbookLabel(setup.pattern));
        const [side, frame, , ...signals] = setup.pattern.split('|');
        for (const signal of signals)
          conditions.push('Signál · ' + playbookLabel([side, frame, '-', signal].join('|')));
      }
      for (const label of new Set(conditions)) {
        const g = groups.get(label) ?? { n: 0, wins: 0, losses: 0, pnl: 0 };
        g.n++;
        g.pnl += pnl;
        g.wins += Number(pnl > 0);
        g.losses += Number(pnl < 0);
        groups.set(label, g);
      }
    }
  }
  const rows = [...groups].map(([label, g]) => ({ label, ...g, rate: Math.round((g.wins / g.n) * 100) }));
  const gaps = [
    missingPlans && 'Pokusy bez plánu · ' + missingPlans + '',
    unexplained && 'Vstupy bez vysvětlení · ' + unexplained + '',
    missingMoves && 'Posuny bez vysvětlení · ' + missingMoves + '',
    !rows.length && 'Zatím chybí uzavřená pozice s jednoznačným výsledkem.',
  ].filter(Boolean) as string[];
  return { rows, excluded, gaps, skips };
}
