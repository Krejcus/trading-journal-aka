import { readDecision } from '../services/replayDiscussion';
import { ApprovePrinciples } from './ReplayPrinciples';
import { mentions, type Principle } from '../services/replayStrategy';
import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Pencil, Sparkles } from 'lucide-react';
import type { StudyBook } from '../hooks/useReplayStudy';
import type { BacktestRun } from '../services/backtestTypes';
import type { MentorBar } from '../services/replayMentor';
import { askChatGPT, cloudError } from '../services/replayCloud';
import {
  closedEntries,
  parseReflection,
  reflectionInput,
  reflectionPrompt,
  type ClosedEntry,
} from '../services/replayReflection';
import type { PlaybookExample } from '../services/replayPlaybook';
import './replayReflection.css';

type Props = {
  run: BacktestRun;
  study: StudyBook;
  owner: string | null;
  bars: readonly MentorBar[];
  hidden: boolean;
  dark: boolean;
  connect: () => void;
  discuss: (source: string) => void;
  suggest: (question: string) => void;
  clock: (t: number) => string;
};
export function ReplayReflection(props: Props) {
  const { run, study } = props;
  const book = study.playbook;
  const rt = run.runtimeState;
  const frontier = rt.replay.cursorTime;
  const entries = closedEntries(run);
  const initial = useRef(new Set(entries.map((e) => e.source)));
  const [active, select] = useState<string>();
  const [later, defer] = useState<string[]>([]);
  const [notice, show] = useState('');
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => show(''), 3500);
    return () => clearTimeout(id);
  }, [notice]);
  const usable =
    book.ready && study.ready && frontier != null && (rt.maxRevealedTime ?? frontier) <= frontier;
  const samples = new Map(
    usable && entries.length
      ? book.view.groups.flatMap((g) => g.examples.map((s) => [s.source, s] as const))
      : [],
  );
  const queue = entries.filter((e) => !samples.get(e.source)?.review);
  const current =
    queue.find((e) => e.source === active) ??
    queue.find((e) => !initial.current.has(e.source) && !later.includes(e.source));
  useEffect(() => {
    if (usable && active !== current?.source) select(current?.source);
  }, [usable, current?.source, active]);
  const nudge = study.nudge;
  if (!usable || (!queue.length && !notice && !nudge)) return null;
  return (
    <aside
      aria-label="Rozbor vstupu"
      hidden={props.hidden}
      className={'at-reflect' + (props.dark ? ' dark-card' : '')}
    >
      {current ? (
        <Card
          {...props}
          key={JSON.stringify([current.source, samples.get(current.source)?.written])}
          entry={current}
          original={samples.get(current.source)}
          total={queue.length}
          start={book.afterTrade && !initial.current.has(current.source) && !later.includes(current.source)}
          close={() => {
            defer((v) => [...v.filter((s) => s !== current.source), current.source]);
            select(undefined);
          }}
          saved={() => {
            show('Uloženo do Playbooku · ' + book.name);
            select(undefined);
          }}
        />
      ) : notice ? (
        <span role="status">{notice}</span>
      ) : nudge ? (
        <div>
          <header>
            <Sparkles size={15} />
            Podobná situace · {props.clock(nudge.time)}
            <button aria-label="Skrýt podobnou situaci" onClick={study.dismissNudge}>
              <ChevronDown size={16} />
            </button>
          </header>
          <p>{nudge.facts}</p>
          <p>{nudge.question}</p>
          <footer>
            <button
              className="accept"
              onClick={() => {
                props.suggest(
                  'V ' +
                    props.clock(nudge.time) +
                    ' jsem zaznamenal ' +
                    nudge.facts +
                    '. Co z toho je jen kontext a co ještě potřebuji ověřit před rozhodnutím?',
                );
                study.dismissNudge();
              }}
            >
              Probrat s Astrou
            </button>
            <button onClick={study.dismissNudge}>Zavřít</button>
          </footer>
        </div>
      ) : (
        <button
          onClick={() =>
            select(
              (
                queue.find((e) => !later.includes(e.source)) ??
                queue.find((e) => e.source === later[0]) ??
                queue[0]
              ).source,
            )
          }
        >
          <Sparkles size={15} /> Vstupy k ověření · {queue.length}
        </button>
      )}
    </aside>
  );
}
function Card({
  study,
  entry,
  original,
  total,
  clock,
  start,
  close,
  saved,
  owner,
  bars,
  run,
  discuss,
  connect,
}: Props & {
  entry: ClosedEntry;
  original?: PlaybookExample;
  total: number;
  start: boolean;
  close: () => void;
  saved: () => void;
}) {
  const book = study.playbook;
  const [result, set] = useState<ReturnType<typeof parseReflection>>();
  const [draft, edit] = useState<string>();
  const [error, warn] = useState('');
  const [approved, choose] = useState<Principle[]>([]);
  const [receipt, describe] = useState('');
  const [loading, wait] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const sent = useRef(false);
  const enabled = book.canPropose;
  const ask = async () => {
    if (!enabled || controller.current) return;
    const ctrl = new AbortController();
    controller.current = ctrl;
    sent.current = true;
    wait(true);
    warn('');
    try {
      const shot = await readDecision(owner, entry);
      ctrl.signal.throwIfAborted();
      const input = reflectionInput(
        entry,
        original,
        book.viewAt(entry.time),
        bars,
        study.visible.find((n) => n.id === original?.note)?.marks,
        { run, shot, withImage: book.reviewImage },
      );
      const sent = JSON.parse(input.context);
      describe(
        [
          input.image ? 'Ověřený snímek' : 'Bez snímku',
          sent.chart ? 'Kresby ' + sent.chart.drawings.length : undefined,
          sent.plan ? 'Plán' : undefined,
          'Principy ' + (sent.confirmedPrinciples?.length ?? 0),
        ]
          .filter(Boolean)
          .join(' · '),
      );
      const raw = await askChatGPT(owner, reflectionPrompt, input, ctrl.signal, () => {});
      if (ctrl.signal.aborted) return;
      const answer = parseReflection(raw);
      if (!answer) {
        warn('Návrh nebyl úplný. Zkus to znovu nebo napiš vlastní důvod.');
        return;
      }
      set(answer);
    } catch (e) {
      if (!ctrl.signal.aborted) warn(cloudError(e));
    } finally {
      if (controller.current === ctrl) {
        controller.current = null;
        wait(false);
      }
    }
  };
  useEffect(() => {
    if (!enabled) {
      controller.current?.abort();
      controller.current = null;
      wait(false);
    }
    wait(false);
    return () => {
      controller.current?.abort();
      controller.current = null;
    };
  }, [enabled, book.reviewImage]);
  useEffect(() => {
    if (!enabled || !start || sent.current || draft !== undefined || book.pending) return;
    const timer = setTimeout(() => void ask(), 250);
    return () => clearTimeout(timer);
  }, [enabled, start, draft, book.pending]);
  const submit = async () => {
    const value = (draft ?? result?.summary ?? '').trim();
    if (!value || book.pending) return;
    if (
      await book.confirmEntry(
        entry,
        original,
        value,
        !result?.summary ? 'manual' : value === result.summary ? 'confirmed' : 'corrected',
        approved.filter((k) => mentions(value + ' ' + (original?.reason ?? '')).includes(k)),
      )
    )
      saved();
    else warn('Uložení se nezdařilo. Zkontroluj Playbook a zkus to znovu.');
  };
  return (
    <div onKeyDown={(e) => e.stopPropagation()}>
      <header>
        <Sparkles size={15} /> Astra · {entry.side === 'buy' ? 'Long' : 'Short'} {entry.symbol} ·{' '}
        {clock(entry.time).slice(0, 5)}
        <button aria-label="Odložit rozbor" title="Odložit" onClick={close}>
          <ChevronDown size={16} />
        </button>
      </header>
      <small>
        První vstup {entry.price}
        {entry.stop != null ? ' · SL ' + entry.stop : ''}
        {entry.target != null ? ' · TP ' + entry.target : ''}
        {total > 1 ? ' · Čeká ' + total : ''}
      </small>
      {receipt && <small style={{ display: 'block' }}>{receipt}</small>}
      {original && (
        <details>
          <summary>Tvůj původní důvod</summary>
          <p>{original.reason}</p>
        </details>
      )}
      {loading ? (
        <p role="status">Astra promýšlí tvůj vstup…</p>
      ) : result ? (
        <>
          <h3>Jak jsem pochopila tvůj vstup</h3>
          {result.summary && <p>{result.summary}</p>}
          <p>{result.question}</p>
        </>
      ) : (
        draft === undefined && (
          <>
            <h3>Proč jsi vstoupil?</h3>
            <p>
              {!book.share
                ? 'V Playbooku je vypnuté sdílení s Astrou.'
                : !enabled
                  ? 'Připoj ChatGPT pro výklad Astry. Důvod můžeš zapsat i teď.'
                  : 'Astra porovná vstup, plán, SL, TP a kresby se svíčkami a Playbookem. Každý rozbor čerpá limit ChatGPT.'}
            </p>
            {book.share && (
              <label>
                <input
                  type="checkbox"
                  checked={book.reviewImage}
                  disabled={!!book.pending}
                  onChange={(e) => void book.setReviewImage(e.target.checked)}
                />{' '}
                Přikládat ověřený snímek vstupu
              </label>
            )}
            {book.share && (
              <label>
                <input
                  type="checkbox"
                  checked={book.afterTrade}
                  disabled={!!book.pending}
                  onChange={(e) => void book.setAfterTrade(e.target.checked)}
                />{' '}
                Rozebrat i další obchody · {book.name}
              </label>
            )}
          </>
        )
      )}
      {draft !== undefined && (
        <>
          <textarea
            aria-label="Moje vysvětlení vstupu"
            rows={4}
            maxLength={320}
            placeholder="Co rozhodlo o vstupu? Co bylo jen kontext?"
            value={draft}
            onChange={(e) => edit(e.target.value)}
          />
          <small>
            {draft.length}/320 · Playbook · {book.name}
          </small>
        </>
      )}
      {(draft !== undefined || result?.summary) && (
        <ApprovePrinciples
          book={book}
          selection={approved}
          onChange={choose}
          text={(draft ?? result?.summary ?? '') + ' ' + (original?.reason ?? '')}
        />
      )}
      {error && <p role="alert">{error}</p>}
      {!loading && (
        <footer>
          {study.draw && <button onClick={()=>study.draw?.(entry.source)}>Kresby Astry</button>}
          {draft === undefined && <button onClick={() => discuss(entry.source)}>Probrat obchod</button>}
          {draft !== undefined ? (
            <>
              <button disabled={!!book.pending || !draft.trim()} className="accept" onClick={submit}>
                Uložit do Playbooku
              </button>
              <button onClick={() => edit(undefined)}>Zpět</button>
            </>
          ) : (
            <>
              {result?.summary ? (
                <button disabled={!!book.pending} className="accept" onClick={submit}>
                  <Check size={14} /> Sedí · uložit
                </button>
              ) : (
                !result &&
                book.share && (
                  <button className="accept" disabled={!!book.pending} onClick={enabled ? ask : connect}>
                    {enabled ? (error ? 'Zkusit znovu' : 'Zeptat se Astry') : 'Připojit ChatGPT'}
                  </button>
                )
              )}
              <button onClick={() => edit(result?.summary ?? original?.reason ?? '')}>
                <Pencil size={13} />
                {result?.summary ? 'Opravit' : 'Doplnit důvod'}
              </button>
            </>
          )}
        </footer>
      )}
    </div>
  );
}
