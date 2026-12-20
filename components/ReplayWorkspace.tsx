import React, { useEffect, useState } from 'react';
import { get, getMany } from 'idb-keyval';
import BacktestWorkspace from './BacktestWorkspace';
import { getBacktestRunOwnerId } from '../services/backtestRunService';
import type { BacktestRun } from '../services/backtestTypes';
import { isMacCopy, strategyAccount } from '../services/replayPersonal';
import { copyLoader, macCopies, readCopyTape, saveCopy, type ArchiveTape } from '../services/replayTransfer';
import { replayProfile } from '../services/replayProfile';
import { strategyName } from '../services/replayPlaybook';
import { recap } from '../services/replayRecap';

type Props = React.ComponentProps<typeof BacktestWorkspace>;

async function earlierStats(run: BacktestRun, owner: string) {
  // Read only already cached, older sessions. Never purchase data or consider
  // a result after the beginning of the current run.
  const ids = (await get<string[]>('alphatrade:backtest-runs:' + owner + ':index:v2')) ?? [];
  const items = await getMany<BacktestRun>(
    ids.map((id) => 'alphatrade:backtest-run:' + owner + ':' + id + ':v2'),
  );
  const name = strategyName(run.config.strategy).toLocaleLowerCase('cs');
  const earlier = [...items, ...(await macCopies(owner))].filter(
    (o) =>
      o &&
      getBacktestRunOwnerId(o) === owner &&
      o.id !== run.id &&
      o.executionSymbol === run.executionSymbol &&
      strategyAccount(o) === strategyAccount(run) &&
      strategyName(o.config.strategy).toLocaleLowerCase('cs') === name &&
      o.endAt <= run.startAt &&
      (o.runtimeState.replay.cursorTime ?? Infinity) * 1000 < run.startAt,
  );
  if (!earlier.length) return;
  const prev = recap(earlier, Math.floor(run.startAt / 1000) - 1);
  return {
    scope: 'Starší dny stejné strategie. Pouze simulace, skupiny se překrývají.',
    sessions: earlier.length,
    groups: prev.rows.map(({ label, wins, losses, n }) => ({ label, wins, losses, n })),
    missing: prev.gaps,
  };
}

export default function ReplayWorkspace(props: Props) {
  const { run, isDark, onClose } = props;
  const owner = getBacktestRunOwnerId(run);
  const local = isMacCopy(run);
  const [tape, read] = useState<ArchiveTape>();
  const [problem, warn] = useState(false);
  const [stats, report] = useState<Awaited<ReturnType<typeof earlierStats>>>();
  useEffect(() => {
    let live = true;
    if (owner) {
      void earlierStats(run, owner)
        .then((s) => {
          if (live) report(s);
        })
        .catch(() => {});
      if (local)
        void readCopyTape(owner, run)
          .then((v) => {
            if (live) read(v);
          })
          .catch(() => {
            if (live) warn(true);
          });
    }
    return () => {
      live = false;
    };
  }, [run.id, owner, local]);
  const priorStats = (at: number) => (at * 1000 >= run.startAt ? stats : undefined);
  if (!local) return <BacktestWorkspace {...props} priorStats={priorStats} />;
  if (!owner || problem)
    return (
      <div role="alert" className="fixed inset-0 z-[400] grid place-content-center gap-3 bg-[var(--bg-page)]">
        Archiv replaye nelze otevřít.<button onClick={() => onClose(run)}>Zpět k replayům</button>
      </div>
    );
  if (!tape)
    return (
      <div role="status" className="fixed inset-0 z-[400] grid place-content-center bg-[var(--bg-page)]">
        Načítám místní kopii…
      </div>
    );
  // Whitelist the props here. Imported sessions cannot write cloud ledger rows,
  // emit trades into the normal journal or call its discard callbacks.
  return (
    <BacktestWorkspace
      run={run}
      isDark={isDark}
      onClose={onClose}
      onTradesDiscarded={async () => {}}
      priorStats={priorStats}
      mentorHistory={tape.bars.filter((b) => b.time * 1000 < run.startAt)}
      personalCopy={{
        load: copyLoader(tape, run.startAt),
        save: async (snapshot, changes) => {
          if ((await replayProfile())?.owner !== owner) throw Error('Přihlas se do původního profilu.');
          return saveCopy(owner, snapshot, changes);
        },
      }}
    />
  );
}
