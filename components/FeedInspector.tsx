import React from 'react';
import { feedHealth } from '../lib/liveFeedHealth';
import { historyPauseDeadline } from '../services/rithmic/cmeBreak';
export default function FeedInspector({ symbol, gaps, test }: {symbol: string; gaps: number; test?: boolean}) {
  const [timing, setTiming] = React.useState(() => feedHealth());
  React.useEffect(() => {
    const timer = window.setInterval(() => setTiming(feedHealth()), 500);
    return () => window.clearInterval(timer);
  }, []);
  const closed = !test && historyPauseDeadline(Date.now(),0) !== null;
  const ms = (value?: number) => value == null ? '—' : Math.round(value) + ' ms';
  const warning = !closed && (timing.age == null || timing.age > 2000 || (timing.queue ?? 0)>250 || (timing.sourceDelta ?? 0)>500 || (timing.transport ?? 0)>500);
  return <details className="relative shrink-0 whitespace-nowrap text-[11px] rounded-lg bg-slate-950/90 text-slate-200 shadow-md">
    <summary className={'cursor-pointer px-2 py-1 ' + (warning ? 'text-amber-300' : 'text-slate-300')}>
      {closed ? 'Pauza CME' : timing.age == null ? 'Čekám na data' : warning ? 'Ověř přísun dat' : test ? 'Simulace' : 'Data'} · {symbol}
    </summary>
    <div className="absolute right-0 top-full z-[640] rounded-lg bg-slate-950 text-slate-200 px-3 py-2 tabular-nums leading-5">
      <div>Od zprávy {ms(timing.age)}</div>
      <div>Čas Macu − čas zdroje {ms(timing.sourceDelta)}</div>
      <div>Ve službě {ms(timing.queue)} · přenos {ms(timing.transport)}</div>
      <div>Příjem → zápis grafu {ms(timing.browser)}</div>
      <div>Vynechané zprávy {timing.skipped} · minuty bez dat {gaps}</div>
      <div className="text-slate-400">Rozdíl hodin může zkreslit časy. Mezery zahrnují i svátky.</div>
    </div>
  </details>;
}
