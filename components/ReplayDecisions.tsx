import {boxText,type BoxResult} from '../services/replayBox';
import React, { useMemo, useState } from 'react';
import { LocateFixed } from 'lucide-react';
import AtButton from './at-glass/AtButton';
import type { BacktestRuntimeState } from '../services/backtestTypes';
import type { BacktestSkipOutcome } from '../services/backtestSessionNotes';
import { reviewDecisions } from '../services/replayDecisions';

export function ReplayDecisions({ boxResults,runtime, skipReach, timeZone, onFocusDecision }: {
  boxResults?:Record<string,BoxResult>;
  runtime: BacktestRuntimeState;
  skipReach?: Readonly<Record<string, BacktestSkipOutcome>>;
  timeZone: string;
  onFocusDecision?: (seconds: number) => void;
}) {
  const [reason, setReason] = useState('');
  const [query, setQuery] = useState('');
  const { notes, replay: { cursorTime } } = runtime;
  const { cases, reasons, targets } = useMemo(() =>
    reviewDecisions(notes ?? [], cursorTime, skipReach ?? {}, reason, query),
    [notes, cursorTime, skipReach, reason, query]);
  const date = useMemo(() => new Intl.DateTimeFormat('cs-CZ', {
    day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone,
  }), [timeZone]);
  return <section aria-label="Rozbor nevzatých obchodů" className="min-h-0 flex-1 overflow-y-auto p-3">
    <h4 className="font-semibold">Kam by cena došla s původním SL?</h4>
    <input type="search" aria-label="Hledat v rozhodnutích" placeholder="Hledej v poznámkách a důvodech"
      className="mt-3 w-full rounded-xl border border-slate-400/30 bg-transparent px-3 py-2 text-base"
      value={query} onChange={event => setQuery(event.target.value)} />
    <div className="my-2 flex flex-wrap gap-1">
      {Array.from(new Set(['', ...reasons, reason])).map(item =>
        <button type="button" key={item} aria-pressed={reason === item} onClick={() => setReason(item)}
          className={`rounded-full px-2.5 py-1.5 text-[11px] font-medium ${reason === item ? 'bg-blue-600 text-white' : 'bg-slate-400/15'}`}>
          {item || 'Vše'}</button>)}
    </div>
    {!cases.length ? <p className="py-4">{query || reason ? 'Žádná shoda. Změň filtr nebo hledaný text.' :
      'V grafu stiskni N nebo vyber Nevzal. Zadej směr, vstup, SL a vlastní důvod. Výsledky se doplní s postupem Replaye.'}</p> : <>
      <div className="my-3 rounded-2xl bg-blue-500/10 p-3">
        <p className="mb-2 text-[11px] font-semibold">Dosažené cíle · výběr {cases.length}</p>
        <div className="grid grid-cols-3 gap-3">
          {targets.map(({target,hits,known}) => <div key={target}>
            <div className="text-[11px] opacity-80">{target} R</div>
            <div className="text-base font-semibold tabular-nums">{known ? hits + ' / ' + known : '—'}</div>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-400/20">
              <div className="h-full rounded-full bg-blue-500 transition-[width]" style={{ width: (known ? hits / known * 100 : 0) + '%' }} />
            </div>
          </div>)}
        </div>
        <p className="mt-2 text-[11px] leading-relaxed">Zásahy / vyhodnotitelné případy do SL nebo konce dne. Počítám jen dokončené záznamy s jasným výsledkem pro daný cíl. Vstup na zadané ceně předpokládám.</p>
      </div>
      {cases.map(({note,status,r,reached}) => <article key={note.id} className="border-t border-slate-400/20 py-3">
        <div className="flex items-center justify-between gap-2">
          <div><time className="text-[11px] opacity-75">{date.format(note.marketTime * 1000)}</time>
            <p className="font-semibold">{note.side === 'buy' ? 'Long' : 'Short'} · {note.price} <span className="font-normal opacity-75"> / SL {note.stopLoss ?? '—'}</span></p></div>
          {onFocusDecision && <AtButton title="Ukázat v grafu bez přetočení času" aria-label="Ukázat v grafu"
            className="rounded-lg bg-blue-500/15 p-2" onClick={() => onFocusDecision(note.marketTime)}><LocateFixed size={16}/></AtButton>}
        </div>
        <p className="mt-1 font-medium">{note.reasons.join(' · ')}</p>
        {note.text && <p className="mt-1 whitespace-pre-wrap break-words">{note.text}</p>}
        <p className="mt-2 text-[11px] opacity-80">{note.boxId && boxResults?.[note.id] ? (note.late?'Zpětně · ':'')+boxText(boxResults[note.id]) : status}{r != null && <> · potvrzený pohyb {r.toFixed(2)} R</>}</p>
        {status === 'Uzavřeno' && <div className="mt-1 flex gap-2 text-[11px]">{targets.map(({target}) =>
          <span key={target}>{target} R · {reached(target) === null ? 'nejisté' : reached(target) ? 'ano' : 'ne'}</span>)}</div>}
      </article>)}
    </>}
  </section>;
}
