import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  LocateFixed,
  Pencil,
  Sparkles,
  X,
} from 'lucide-react';
import { cloudError, MentorFailure } from '../services/replayCloud';
import { ManagePlanUsage } from './ReplayCloudPanel';
import { similarReasons, studyInk, type StudyIdea, type StudySetup } from '../services/replayStudy';
import type { Anchor } from '../services/replayMentor';
import type { Retention, StudyBook, StudyDraft, StudyTarget } from '../hooks/useReplayStudy';
import { explainWithPlaybook } from '../services/replayPlaybook';
import './replayStudy.css';

function Retain({
  value,
  choose,
  available,
}: {
  value: Retention;
  choose: (v: Retention) => void;
  available: boolean;
}) {
  return (
    <div className="rs-retain">
      <div role="group" aria-label="Kde si mám důvod pamatovat">
        {(
          [
            ['private', 'Jen poznámka'],
            ['run', 'Tento replay'],
            ['playbook', 'Playbook'],
          ] as const
        ).map(([v, label]) => (
          <button
            type="button"
            key={v}
            disabled={v === 'playbook' && !available}
            aria-pressed={value === v}
            onClick={() => choose(v)}
          >
            {v === 'playbook' && <BookOpen size={13} />}
            {label}
          </button>
        ))}
      </div>
      <small>
        {value === 'playbook'
          ? 'Připomenout i v dalších replayích této strategie.'
          : value === 'run'
            ? 'Připomenout jen v této části replaye.'
            : 'Uložit u svíčky bez připomínání u dalších vstupů.'}
      </small>
    </div>
  );
}

type Props = {
  book: StudyBook;
  target: StudyTarget;
  text: string;
  setText: (s: string) => void;
  onDraft: (draft?: StudyDraft) => void;
  focus: () => void;
  dark: boolean;
  retention?: Retention;
};
export function StudyPrompt({ book, target, text, setText, onDraft, focus, dark, retention }: Props) {
  const { side, point, orderId, observed } = target;
  const { read, ready, visible, setPreview, access, auto, playing, cursor } = book;
  const [setup, setSetup] = useState<StudySetup>();
  const [attempt, retry] = useState(0);
  const [answer, setAnswer] = useState<{ idea: StudyIdea; picture: boolean; guarded?: boolean }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [choice, setChoice] = useState<Retention>('playbook');
  const keep = retention ?? choice;
  const { playbook } = book;
  const selectedRetention = keep === 'playbook' && !playbook.ready ? 'private' : keep;
  const [different, setDifferent] = useState(false);
  const [selected, select] = useState<StudyIdea['highlight']>();
  const pending = useRef<AbortController | null>(null);
  const cancel = () => {
    pending.current?.abort();
    pending.current = null;
  };
  useLayoutEffect(() => {
    if (!ready) return;
    const scene = read({ side, point, orderId, observed });
    setSetup(scene);
    setError('');
    setBusy(false);
    setAnswer(undefined);
    setDifferent(false);
    select(undefined);
    return cancel;
  }, [read, ready, side, point, orderId, observed, attempt]);
  // Keep the entry snapshot fixed, even when the user opted to let Replay run.
  const { forSetup, run } = playbook;
  const learned = useMemo(
    () => setup && explainWithPlaybook(setup, visible, forSetup(setup), run),
    [setup, visible, forSetup, run],
  );
  const idea = answer?.idea ?? learned?.idea;
  useLayoutEffect(() => {
    // Do not display a pending result after examples were removed or sharing was revoked.
    cancel();
    setAnswer(undefined);
    setBusy(false);
  }, [forSetup, playbook.share]);
  const keys = selected ?? idea?.highlight;
  useLayoutEffect(() => {
    if (!setup || !keys || !ready) return;
    setPreview(studyInk(setup, keys));
    return () => {
      setPreview(undefined);
    };
  }, [setup, keys, setPreview, ready]);
  useLayoutEffect(() => {
    onDraft(setup && keys && ready ? { setup, highlight: keys, retention: selectedRetention } : undefined);
    return () => onDraft(undefined);
  }, [setup, keys, selectedRetention, onDraft, ready]);
  useEffect(() => {
    if (access !== 'astra' || cursor !== setup?.at || playing) {
      cancel();
      setBusy(false);
    }
  }, [access, cursor, setup, playing]);
  async function ask() {
    if (!setup || pending.current || access !== 'astra' || cursor !== setup.at || playing) return;
    const request = new AbortController();
    pending.current = request;
    setError('');
    setBusy(true);
    try {
      const response = await book.ask(setup, request.signal);
      if (request.signal.aborted) return;
      setAnswer(response);
      select(undefined);
      setDifferent(false);
    } catch (e) {
      if (!request.signal.aborted) {
        if (e instanceof MentorFailure && (e.status === 401 || e.status === 403)) book.setAccess('off');
        if (auto) book.allowAuto(false);
        setError(cloudError(e) + (auto ? ' Automatický rozbor je vypnutý.' : ''));
      }
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  const autoAsk = React.useEffectEvent(ask);
  const requested = useRef<string>('');
  useEffect(() => {
    if (
      !orderId ||
      !auto ||
      !setup ||
      playbook.loading ||
      playbook.pending ||
      requested.current === orderId ||
      playing ||
      access !== 'astra' ||
      cursor !== setup.at ||
      setup.at !== setup.anchor.time
    )
      return;
    const timer = setTimeout(() => {
      requested.current = orderId;
      void autoAsk();
    }, 200);
    return () => clearTimeout(timer);
  }, [setup, auto, orderId, playing, access, cursor, playbook.loading, playbook.pending]);
  if (!ready) return <small>Načítám potvrzené důvody…</small>;
  if (!setup || !idea || !keys)
    return (
      <div className="rs-unavailable">
        <span>
          {point
            ? 'Zvol odhalenou svíčku stejného trhu a session.'
            : 'Pro rozbor potřebuji hotovou svíčku a zastavený Replay.'}
        </span>
        <button type="button" onClick={() => retry((i) => i + 1)}>
          Načíst znovu
        </button>
      </div>
    );
  const repeat = similarReasons(setup, visible).length;
  const selectedReason = !different && idea.reason && text.trim() === idea.reason;
  const title =
    answer && !answer.guarded
      ? 'Astra · návrh'
      : (learned?.origin ?? (repeat ? 'Podobný vstup' : idea.reason ? 'Možný důvod' : 'Otázka Mentora'));
  return (
    <section
      className={'rs-signal' + (dark ? ' is-dark' : '') + (orderId ? ' is-entry' : '')}
      aria-label="Rozbor Mentora"
    >
      <div className="rs-row">
        <strong>
          <Sparkles size={14} />
          {title}
        </strong>
        <button
          type="button"
          onClick={() => book.hide(!book.hidden)}
          aria-pressed={!book.hidden}
          aria-label={book.hidden ? 'Ukázat značky v grafu' : 'Skrýt značky v grafu'}
        >
          {book.hidden ? <EyeOff size={15} /> : <Eye size={15} />} {book.hidden ? 'Ukázat' : 'V grafu'}
        </button>
      </div>
      <div role="status">
        {learned?.group && (!answer || playbook.share) && (
          <small className="rs-count">
            Playbook · Situace {learned.group.unique} · Replaye {learned.group.attempts}
          </small>
        )}
        {idea.reason && !different && <p className="rs-reason">{idea.reason}</p>}
        <p>{different ? 'Co rozhodlo místo toho?' : idea.question}</p>
      </div>
      {idea.reason && !different && (
        <div className="rs-replies">
          <button
            type="button"
            disabled={busy}
            aria-pressed={!!selectedReason}
            onClick={() => {
              setText(idea.reason!);
              focus();
            }}
          >
            <Check size={14} /> {selectedReason ? 'Vybráno' : 'Sedí'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (selectedReason) setText('');
              setDifferent(true);
              focus();
            }}
          >
            Jinak
          </button>
        </div>
      )}
      {!retention && !!text.trim() && (
        <Retain value={selectedRetention} choose={setChoice} available={playbook.ready} />
      )}
      {!retention && playbook.error && <small role="alert">{playbook.error}</small>}
      {setup.marks.length > 0 && (
        <div className="rs-cues">
          {setup.marks.map((m) => (
            <button
              type="button"
              key={m.key}
              aria-pressed={keys.includes(m.key)}
              onClick={() => {
                select(keys.includes(m.key) ? keys.filter((k) => k !== m.key) : [...keys.slice(-1), m.key]);
                book.hide(false);
              }}
              title={m.finding}
            >
              {m.label}
            </button>
          ))}
        </div>
      )}
      {setup.marks
        .filter((m) => keys.includes(m.key))
        .map((m) => (
          <small key={m.key}>{m.finding}</small>
        ))}
      {setup.plan?.watch && <small>Plán · {setup.plan.watch}</small>}
      {access === 'astra' && (
        <div className="rs-model">
          {busy ? (
            <button
              type="button"
              onClick={() => {
                cancel();
                setBusy(false);
              }}
            >
              Zastavit rozbor Astry
            </button>
          ) : (
            <button type="button" disabled={playing || cursor !== setup.at || playbook.loading} onClick={ask}>
              <Sparkles size={14} /> {answer ? 'Znovu s Astrou' : 'Zeptat se Astry'}
            </button>
          )}
          {answer && (
            <small>
              {answer.guarded
                ? 'Ověř rozdíl v Playbooku'
                : answer.picture
                  ? 'Se snímkem grafu'
                  : 'Bez snímku grafu'}
            </small>
          )}
          {!answer && !busy && (
            <small>
              {playbook.share && (learned?.group || playbook.view.general) ? 'S Playbookem · ' : ''}Čerpá
              limit ChatGPT
            </small>
          )}
        </div>
      )}
      {error && <small role="alert">{error}</small>}
    </section>
  );
}

export function StudyPanel({
  book,
  locate,
  observed,
  side,
  setSide,
  point,
  choosePoint,
  clearPoint,
  dark,
  clock,
  close,
  connect,
  share,
  openPlaybook,
}: {
  book: StudyBook;
  locate: (seconds: number) => void;
  observed?: StudySetup;
  side: StudyTarget['side'];
  setSide: (s: StudyTarget['side']) => void;
  point?: Anchor;
  choosePoint: () => void;
  clearPoint: () => void;
  dark: boolean;
  clock: (s: number) => string;
  close: () => void;
  connect: () => void;
  share: boolean;
  openPlaybook: () => void;
}) {
  const [draft, setDraft] = useState<StudyDraft>();
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<{ id: string; text: string; retention: Retention }>();
  const [retention, retain] = useState<Retention>('playbook');
  const { playbook } = book;
  const [message, setMessage] = useState('');
  const edit = useRef<HTMLTextAreaElement>(null);
  const anchor = draft?.setup.anchor;
  const selectSide = (value: typeof side) => {
    if (value === side) return;
    setText('');
    setSide(value);
    if (book.following) book.follow(value);
    setMessage('');
  };
  const save = () => {
    if (!draft || !book.remember(draft, text)) {
      setMessage('Čas se změnil. Zvol znovu bod v grafu.');
      return;
    }
    clearPoint();
    close();
  };
  return (
    <div className="rs-work">
      <div className="rm-settings rs-review">
        <div className="rs-row">
          <button
            className="rs-pick"
            onClick={choosePoint}
            aria-label="Vybrat svíčku"
            title="Vybrat svíčku v grafu bez objednávky"
          >
            <LocateFixed size={15} />
            <span>
              <strong>{point ? 'Jiný bod' : 'Vybrat svíčku'}</strong>
              <small>
                {anchor ? clock(anchor.time) + ' · ' + anchor.price.toFixed(2) : 'Bez objednávky'}
              </small>
            </span>
          </button>
          <div className="rs-side" role="group" aria-label="Cvičný směr">
            <button aria-pressed={side === 'buy'} onClick={() => selectSide('buy')}>
              Long
            </button>
            <button aria-pressed={side === 'sell'} onClick={() => selectSide('sell')}>
              Short
            </button>
          </div>
        </div>
        {point && (
          <button
            onClick={() => {
              setText('');
              clearPoint();
            }}
          >
            Zpět na aktuální cenu
          </button>
        )}
        <StudyPrompt
          book={book}
          target={{ side, point, observed }}
          text={text}
          setText={setText}
          onDraft={setDraft}
          retention={retention}
          focus={() => edit.current?.focus()}
          dark={dark}
        />
        <label
          className="rs-opt rs-watch"
          title="Místní průběžné značení po dokončení svíčky. Nic se neodesílá."
        >
          <input
            type="checkbox"
            checked={book.following === side}
            onChange={(e) => {
              book.follow(e.target.checked ? side : undefined);
              if (e.target.checked) book.hide(false);
            }}
          />
          Sledovat graf · {side === 'buy' ? 'Long' : 'Short'}
          <small>Jen místně</small>
        </label>
        <button className="rs-openbook" onClick={openPlaybook}>
          <BookOpen size={14} />
          Playbook <span>{playbook.name}</span> <b>{playbook.view.total}</b>
        </button>
        <details
          className="rs-history"
          onToggle={(e) => {
            if (!e.currentTarget.open) setEditing(undefined);
          }}
        >
          <summary>
            <ChevronDown size={14} /> Moje důvody · {book.visible.length}
          </summary>
          {book.visible.length === 0 && (
            <small>
              Tady najdeš důvody uložené v této části replaye. V Playbooku uvidíš i předchozí pokusy.
            </small>
          )}
          {[...book.visible].reverse().map((item) =>
            editing?.id === item.id ? (
              <div className="rs-edit" key={item.id}>
                <textarea
                  autoFocus
                  aria-label="Opravit důvod"
                  maxLength={320}
                  rows={3}
                  value={editing.text}
                  onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                />
                <Retain
                  value={editing.retention}
                  choose={(retention) => setEditing({ ...editing, retention })}
                  available={playbook.ready}
                />
                <div className="rs-row">
                  <button onClick={() => setEditing(undefined)}>Zrušit</button>
                  <button
                    disabled={!editing.text.trim()}
                    onClick={() => {
                      if (book.correct(item, editing.text, editing.retention)) {
                        setEditing(undefined);
                        close();
                      } else setMessage('Čas se změnil. Otevři důvod znovu.');
                    }}
                  >
                    Uložit opravu
                  </button>
                </div>
              </div>
            ) : (
              <div key={item.id} className="rs-row">
                <button
                  onClick={() => {
                    book.follow(undefined);
                    book.pin(item.id);
                    book.hide(false);
                    locate(item.anchor.time);
                  }}
                  aria-label={'Ukázat důvod ' + clock(item.anchor.time)}
                >
                  <span>
                    <small>
                      {clock(item.anchor.time)} · {item.side === 'buy' ? 'Long' : 'Short'} ·{' '}
                      {item.orderId ? 'Objednávka' : 'Cvičení'}
                      {playbook.sourceIds.has(item.id) ? ' · Playbook' : item.reusable ? ' · Příklad' : ''}
                    </small>
                    {item.caption}
                  </span>
                </button>
                {playbook.ready && (
                  <button
                    aria-pressed={playbook.sourceIds.has(item.id)}
                    disabled={!!playbook.pending}
                    aria-label={
                      (playbook.sourceIds.has(item.id) ? 'Odebrat z Playbooku ' : 'Přidat do Playbooku ') +
                      clock(item.anchor.time)
                    }
                    title={
                      playbook.sourceIds.has(item.id)
                        ? 'Odebrat z Playbooku a ponechat u svíčky'
                        : 'Přidat do Playbooku'
                    }
                    onClick={() =>
                      void (playbook.sourceIds.has(item.id) ? playbook.withdraw(item) : playbook.submit(item))
                    }
                  >
                    <BookOpen size={14} />
                  </button>
                )}
                {!item.orderId && (
                  <button
                    aria-label={'Opravit důvod ' + clock(item.anchor.time)}
                    onClick={() =>
                      setEditing({
                        id: item.id,
                        text: item.caption,
                        retention: playbook.sourceIds.has(item.id)
                          ? 'playbook'
                          : item.reusable
                            ? 'run'
                            : 'private',
                      })
                    }
                  >
                    <Pencil size={14} />
                  </button>
                )}
                <button
                  onClick={() => book.forget(item)}
                  title="Odebrat z paměti Mentora"
                  aria-label={'Zapomenout důvod ' + clock(item.anchor.time)}
                >
                  <X size={15} />
                </button>
              </div>
            ),
          )}
        </details>
        <div className="rs-config">
          {book.access === 'astra' ? (
            <>
              <strong>Astra · tarif ChatGPT</strong>
              <small>
                <ManagePlanUsage />
              </small>
              <small>
                Odesílá odhalené svíčky, kresby, plán a až pět povolených důvodů z replaye.
                {playbook.share ? ' Z Playbooku přidá strategii a příklady ke svíčce.' : ''}
              </small>
              <label className="rs-opt">
                <input
                  type="checkbox"
                  checked={book.image && share}
                  disabled={!share}
                  onChange={(e) => book.allowImage(e.target.checked)}
                />{' '}
                Přiložit snímek aktuálního grafu
              </label>
              <label className="rs-opt">
                <input
                  type="checkbox"
                  checked={book.auto}
                  onChange={(e) => book.allowAuto(e.target.checked)}
                />{' '}
                Ptát se Astry při zadání objednávky
              </label>
              <small>Jen při zastavení u vstupu. Každý dotaz čerpá limit tarifu.</small>
            </>
          ) : (
            <>
              <small>
                {book.access === 'missing'
                  ? 'Připojený účet nenabídl Astru. Rozbor běží místně.'
                  : 'Místní pravidla fungují bez přihlášení. Dostupnost Astry závisí na tarifu ChatGPT.'}
              </small>
              <button onClick={connect}>Nastavit ChatGPT</button>
            </>
          )}
        </div>
      </div>
      {!editing && (
        <div className="rs-form">
          <textarea
            aria-label="Můj důvod"
            maxLength={320}
            rows={2}
            placeholder="Můj skutečný důvod…"
            ref={edit}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          {!!text.trim() && (
            <Retain value={draft?.retention ?? 'private'} choose={retain} available={playbook.ready} />
          )}
          {playbook.error && <small role="alert">{playbook.error}</small>}
          <button
            className="rm-primary rs-save"
            disabled={!draft || !text.trim() || playbook.loading}
            onClick={save}
          >
            <Bookmark size={15} />
            Připnout důvod ke svíčce
          </button>
          {message && <small role="alert">{message}</small>}
        </div>
      )}
    </div>
  );
}
