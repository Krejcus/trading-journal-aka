import {drawingCommand} from '../services/replayAstraInk';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ArrowUp, Square } from 'lucide-react';
import type { StudyBook } from '../hooks/useReplayStudy';
import type { BacktestRun } from '../services/backtestTypes';
import type { MentorBar } from '../services/replayMentor';
import type { ClosedEntry } from '../services/replayReflection';
import {
  debriefPrompt,
  discussable,
  discussionInput,
  discussionPrompt,
  readDecision,
  type Exchange,
} from '../services/replayDiscussion';
import { askChatGPT, cloudError } from '../services/replayCloud';
import { MentorAnswer } from './ReplayCloudPanel';
import type { PlaybookView } from '../services/replayPlaybook';

type Props = {
  run: BacktestRun;
  owner: string | null;
  study: StudyBook;
  bars: readonly MentorBar[];
  clock: (t: number) => string;
  source: string;
  select: (id: string) => void;
  close: () => void;
  connect: () => void;
  enabled: boolean;
};
const empty: PlaybookView = { groups: [], total: 0, situations: 0, attempts: 0 };
export function ReplayTradeChat(props: Props) {
  const { run, source, clock, select, close, study } = props;
  const [review, toggleReview] = useState(false);
  const entries = discussable(run);
  const entry = entries.find((x) => x.source === source) ?? (!source ? entries[0] : undefined);
  const book = study.playbook;
  return (
    <>
      <div className="rm-quick">
        <button onClick={close}>
          <ChevronLeft size={14} />
          Zpět do chatu
        </button>
        <strong>Rozbor rozhodnutí</strong>
      </div>
      {!entry ? (
        <p>
          Vyber uzavřený obchod nebo ulož „Nevzal“ na boxu. Po vrácení času zůstanou dostupná jen dřívější
          rozhodnutí.
        </p>
      ) : (
        <>
          <select
            aria-label="Rozhodnutí k rozboru"
            className="rm-decision"
            value={entry.source}
            onChange={(ev) => {
              toggleReview(false);
              select(ev.target.value);
            }}
          >
            {entries.map((e) => (
              <option key={e.source} value={e.source}>
                {clock(e.time)} · {e.skip ? 'Nevzal' : 'Vstup'} · {e.side === 'buy' ? 'Long' : 'Short'}{' '}
                {e.symbol} {e.submitted?.price ?? (e.filledAt === e.time || e.skip ? e.price : '')}
              </option>
            ))}
          </select>
          <div className="rm-quick">
            <button
              aria-pressed={!review}
              className={!review ? 'rm-primary' : ''}
              onClick={() => toggleReview(false)}
            >
              Rozhodnutí · {clock(entry.time)}
            </button>
            <button
              aria-pressed={review}
              className={review ? 'rm-primary' : ''}
              onClick={() => toggleReview(true)}
            >
              {entry.skip ? 'Vývoj boxu' : 'Průběh do výstupu'}
            </button>
          </div>
          <small>
            {review
              ? entry.skip
                ? 'Simulace jen do odkryté minuty.'
                : 'Včetně průběhu do ' + clock(entry.exit) + '.'
              : 'Bez výsledku a pozdějších svíček.'}{' '}
            Změna režimu nebo obchodu začne nový rozhovor.
          </small>
          {study.draw&&<div className="rm-quick"><button onClick={()=>study.draw?.(entry.source)}>Ukaž mi, jak chápeš můj vstup</button></div>}
          {!props.enabled ? (
            <div className="rm-quick">
              <button onClick={props.connect}>Připojit ChatGPT</button>
            </div>
          ) : (
            <Thread
              {...props}
              entry={entry}
              review={review}
              key={JSON.stringify([
                review,
                run.id,
                run.runtimeState.replay.cursorTime,
                entry.source,
                book.shareChat,
                book.reviewImage,
                book.view.method,
              ])}
            />
          )}
        </>
      )}
    </>
  );
}
function Thread({ run, entry, study, bars, owner, review }: Props & { entry: ClosedEntry; review: boolean }) {
  const book = study.playbook;
  const [lines, set] = useState<Exchange[]>([]);
  const [partial, stream] = useState<Exchange>();
  const [draft, edit] = useState('');
  const [error, warn] = useState('');
  const [info, describe] = useState('');
  const log = useRef<HTMLDivElement>(null);
  const active = useRef<AbortController | null>(null);
  const skip = !!entry.skip;
  const sharing = book.shareChat && study.access === 'astra';
  useLayoutEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  useEffect(() => {
    const l = log.current;
    if (l) l.scrollTop = l.scrollHeight;
  }, [partial, lines]);
  const send = async (question: string) => {
    const q = question.trim();
    if (!q || active.current || q.length > 1800 || book.pending || run.runtimeState.replay.playing) return;
    const drawMode=drawingCommand(q);
    if(drawMode&&study.draw){edit('');study.draw(entry.source,entry.skip&&drawMode==='setup'?'skip':drawMode);return}
    warn('');
    const ctrl = new AbortController();
    active.current = ctrl;
    const timeout = setTimeout(() => ctrl.abort('timeout'), 65000);
    stream({ question: q, reply: '' });
    try {
      const view = sharing ? book.viewAt(entry.time) : empty;
      const evidence = view.groups.flatMap((g) => g.examples).find((x) => x.source === entry.source);
      const note =
        sharing && evidence
          ? study.visible.find((n) => n.id === evidence.note && n.visibleFrom <= entry.time)
          : undefined;
      const shot = await readDecision(owner, entry);
      ctrl.signal.throwIfAborted();
      const input = discussionInput(
        run,
        entry,
        view,
        bars,
        lines,
        note?.marks ?? [],
        shot,
        book.reviewImage,
        review,
      );
      if (!input) throw Error('expired');
      const sent = JSON.parse(input.context);
      describe(
        [
          input.image ? 'Snímek u vstupu' : 'Bez snímku',
          'Kresby ' + (sent.chart?.drawings?.length ?? 0),
          'Principy ' + (sent.confirmedPrinciples?.length ?? 0),
        ].join(' · '),
      );
      const reply = await askChatGPT(
        owner,
        (review ? debriefPrompt : discussionPrompt) + '\nDotaz obchodníka — ' + q,
        input,
        ctrl.signal,
        (text) => {
          if (!ctrl.signal.aborted) stream({ question: q, reply: text });
        },
      );
      if (ctrl.signal.aborted) return;
      set((prev) => [...prev, { question: q, reply }].slice(-20));
      edit('');
    } catch (error) {
      if (!ctrl.signal.aborted) warn(cloudError(error));
      else if (ctrl.signal.reason === 'timeout') warn('Odpověď trvá příliš dlouho. Zkus se zeptat znovu.');
    } finally {
      clearTimeout(timeout);
      if (active.current === ctrl) {
        active.current = null;
        stream(undefined);
      }
    }
  };
  const prompts = review
    ? [
        [
          skip ? 'Vyhodnotit box' : 'Řízení pozice',
          skip
            ? 'Co je u tohoto boxu už prokázané a co zůstává nejasné?'
            : 'Jak jsem řídil pozici vzhledem k původnímu riziku?',
        ],
        [
          'Co zlepšit',
          'Jaký jediný test bys navrhla, abych příště rozhodnutí vyhodnotil bez zkreslení výsledkem?',
        ],
      ]
    : skip
      ? [
          [
            'Vynechání',
            'Co podle zápisu rozhodlo, že jsem nevstoupil? Rozliš filtr, váhání a chybějící informaci.',
          ],
          ['Porovnat', 'V čem se to lišilo od podobných vstupů a co si příště zapsat?'],
        ]
      : [
          ['Důvod vstupu', 'Jak chápeš můj vstup podle plánu, kreseb a struktury? Co si potřebuješ ověřit?'],
          [
            'Co zlepšit',
            'Navrhni mi jednu konkrétní změnu k otestování na dalších replayích. Co bych měl sledovat?',
          ],
          ['Porovnat', 'Co se liší od podobných obchodů, které jsem vynechal?'],
        ];
  return (
    <>
      <div className="rm-log" role="log" ref={log} aria-label="Rozhovor o rozhodnutí">
        {!lines.length && !partial && (
          <div className="rm-intro">
            <strong>{skip ? 'Co rozhodlo o vynechání?' : 'Co chceš na vstupu prověřit?'}</strong>
            <p>
              Každý dotaz používá ChatGPT, tehdejší svíčky, plán a dostupné kresby. Uvedené návrhy jsou náměty
              pro backtest.
            </p>
          </div>
        )}
        {[...lines, ...(partial ? [partial] : [])].map((line, i) => (
          <article key={i}>
            <div className="rm-own">{line.question}</div>
            <p>{line.reply ? <MentorAnswer text={line.reply} /> : 'Astra přemýšlí…'}</p>
          </article>
        ))}
        {error && <p role="alert">{error}</p>}
      </div>
      {info && <small>{info}</small>}
      {book.share && (
        <label className="rm-decision-check">
          <input
            type="checkbox"
            checked={book.shareChat}
            disabled={!!book.pending || !!partial}
            onChange={(e) => void book.setShareChat(e.target.checked)}
          />{' '}
          Používat Playbook v chatu
        </label>
      )}
      {book.share && (
        <label className="rm-decision-check">
          <input
            type="checkbox"
            checked={book.reviewImage}
            disabled={!!book.pending || !!partial}
            onChange={(e) => void book.setReviewImage(e.target.checked)}
          />{' '}
          Přikládat ověřený snímek vstupu
        </label>
      )}
      <div className="rm-quick">
        {prompts.map(([name, q]) => (
          <button key={name} disabled={!!partial || !!book.pending} onClick={() => edit(q)}>
            {name}
          </button>
        ))}
      </div>
      <form
        className="rm-input"
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <textarea
          aria-label="Otázka k rozhodnutí"
          placeholder="Zeptej se na tento obchod…"
          value={draft}
          maxLength={1800}
          disabled={!!partial}
          onChange={(e) => edit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(draft);
            }
          }}
        />
        {partial ? (
          <button
            type="button"
            className="rm-primary"
            aria-label="Zastavit odpověď"
            onClick={() => active.current?.abort()}
          >
            <Square size={16} />
          </button>
        ) : (
          <button
            className="rm-primary"
            aria-label="Odeslat otázku k rozhodnutí"
            disabled={!draft.trim() || !!book.pending}
          >
            <ArrowUp size={18} />
          </button>
        )}
      </form>
    </>
  );
}
