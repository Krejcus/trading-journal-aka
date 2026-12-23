import { ReplayPrinciples } from './ReplayPrinciples';
import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  CircleHelp,
  Layers2,
  MessageCircle,
  Pencil,
  Plus,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { ReplayPlaybook } from '../hooks/useReplayPlaybook';
import { synthesisEvidence, type PlaybookGroup, type PlaybookExample } from '../services/replayPlaybook';
import { cloudError } from '../services/replayCloud';
import { ManagePlanUsage } from './ReplayCloudPanel';
import './replayPlaybook.css';

type Props = {
  book: ReplayPlaybook;
  active: boolean;
  access: 'off' | 'missing' | 'astra';
  clock: (s: number) => string;
  zone: string;
  study: () => void;
  chat: () => void;
  connect: () => void;
};

function Rule({ book, group }: { book: ReplayPlaybook; group?: PlaybookGroup }) {
  const key = group?.key ?? 'general';
  const current = group ? group.rule : book.view.general;
  const [editing, edit] = useState(false);
  const [draft, setDraft] = useState('');
  const [removing, remove] = useState(false);
  const [alert, notify] = useState('');
  const [question, setQuestion] = useState('');
  const [thinking, setThinking] = useState(false);
  const request = useRef<AbortController | null>(null);
  const revised = useRef<number | undefined>(undefined);
  const evidence = synthesisEvidence(book.view, key);
  const sources = evidence && (
    <details style={{ fontSize: 12, overflowWrap: 'anywhere', lineHeight: 1.55 }}>
      <summary style={{ cursor: 'pointer' }}>Z čeho Astra vychází</summary>
      <small>Návrh používá vybrané důvody a pravidla. Graf ani výsledek obchodu se nepřikládá.</small>
      {evidence.strategy && <p>Moje strategie · {evidence.strategy}</p>}
      {evidence.patterns.map((g, i) => (
        <div key={i}>
          <strong>
            {g.direction === 'sell' ? 'Short' : 'Long'} · {g.frame} · {g.session.toUpperCase()} · {g.signal}
          </strong>
          {!g.evidence && <p>Bez rozpoznaného vzoru. Astra zná tvůj popis.</p>}
          {g.userRule && <p>Pravidlo · {g.userRule}</p>}
          {g.examples.map((e, j) => (
            <p key={j}>
              {g.examplesFrom[j] === 'practice' ? 'Nácvik' : 'Vstup'} · {e}
            </p>
          ))}
          {g.skipped?.map((e, j) => (
            <p key={j}>Nevzal · {e}</p>
          ))}
        </div>
      ))}
    </details>
  );
  const label = group ? 'Moje pravidlo' : 'Moje strategie';
  const reset = () => {
    request.current?.abort();
    request.current = null;
    setThinking(false);
    setQuestion('');
    edit(false);
    remove(false);
    notify('');
    setDraft('');
  };
  const propose = async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    revised.current = current?.written;
    notify('');
    setThinking(true);
    try {
      const next = await book.propose(key, controller.signal);
      if (controller.signal.aborted) return;
      setDraft(next.draft ?? '');
      setQuestion(next.question);
      edit(true);
    } catch (error) {
      if (!controller.signal.aborted) notify(cloudError(error));
    } finally {
      if (request.current === controller) {
        request.current = null;
        setThinking(false);
      }
    }
  };
  useEffect(() => {
    setThinking(false);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [book.view, book.canPropose, book.playing]);
  useEffect(() => {
    if (question) reset();
  }, [book.view]);
  const save = async (value: string) => {
    if (revised.current !== current?.written || !(await book.save(key, value))) {
      notify('Pravidlo se změnilo nebo patří k pozdějšímu času. Otevři ho znovu u správné svíčky.');
      return;
    }
    reset();
  };
  useEffect(() => {
    // Never keep a later revision in the editor after the cursor moves back.
    if ((editing || removing) && current?.written !== revised.current) reset();
  }, [current?.written, editing, removing]);
  if (editing)
    return (
      <div className="pb-edit">
        {question && (
          <div className="pb-suggest">
            <strong>
              <Sparkles size={14} />
              Astra · návrh k ověření
            </strong>
            <p>{question}</p>
            {sources}
            <small>Uprav podle sebe. Zatím nic neukládám.</small>
          </div>
        )}
        <label>
          {label}
          <textarea
            autoFocus
            value={draft}
            aria-label={label}
            maxLength={group ? 320 : 480}
            rows={4}
            placeholder={
              group
                ? 'Co musí platit, aby pro mě měl tento vstup smysl?'
                : 'Co sleduji před vstupem a kdy situaci vynechám?'
            }
            onChange={(e) => setDraft(e.target.value)}
          />
        </label>
        <div className="pb-row">
          <small>
            {draft.length} / {group ? 320 : 480}
          </small>
          <button onClick={reset}>Zrušit</button>
          <button
            className="pb-accent"
            disabled={!!book.pending || !draft.trim() || draft.length > (group ? 320 : 480)}
            onClick={() => void save(draft)}
          >
            <Check size={14} />
            {group ? 'Uložit pravidlo' : 'Uložit strategii'}
          </button>
        </div>
        {alert && <small role="alert">{alert}</small>}
      </div>
    );
  if (removing)
    return (
      <div className="pb-edit">
        <p>{group ? 'Odebrat pravidlo?' : 'Odebrat popis strategie?'} Příklady zůstanou uložené.</p>
        <div className="pb-row">
          <button onClick={reset}>Zrušit</button>
          <button disabled={!!book.pending} className="pb-remove" onClick={() => void save('')}>
            Odebrat
          </button>
        </div>
        {alert && <small role="alert">{alert}</small>}
      </div>
    );
  if (thinking)
    return (
      <div className="pb-edit">
        <div className="pb-row">
          <strong role="status">
            <Sparkles size={14} />
            Astra porovnává příklady…
          </strong>
          <button onClick={reset}>Zastavit</button>
        </div>
      </div>
    );
  const action = current
    ? group
      ? 'Upravit pravidlo'
      : 'Upravit strategii'
    : group
      ? 'Vytvořit pravidlo'
      : 'Popsat strategii';
  return (
    <div className={'pb-rule' + (current ? ' has-rule' : '')}>
      <div className="pb-row">
        <strong>
          {current && <ShieldCheck size={15} />}
          {label}
        </strong>
        <button
          aria-label={action}
          onClick={() => {
            revised.current = current?.written;
            setDraft(
              current?.text ??
                (group && group.variants.length === 1 && !group.skips ? group.variants[0] : ''),
            );
            edit(true);
          }}
        >
          {current ? <Pencil size={13} /> : <Plus size={14} />} {current ? 'Upravit' : action}
        </button>
        {current && (
          <button
            title={group ? 'Odebrat pravidlo' : 'Odebrat popis strategie'}
            aria-label={group ? 'Odebrat pravidlo' : 'Odebrat popis strategie'}
            onClick={() => {
              revised.current = current.written;
              remove(true);
            }}
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>
      {current ? (
        <p>{current.text}</p>
      ) : (
        <small>
          {group
            ? 'Pravidlo vznikne, až ho sám uložíš.'
            : 'Můžeš začít vlastními slovy nebo rovnou uložit důvod u svíčky.'}
        </small>
      )}
      {sources}
      {book.canPropose && (group ? group.examples.length > 0 : book.view.total > 0) && (
        <div className="pb-row pb-propose">
          <button
            className="pb-accent"
            disabled={book.playing || !!book.pending}
            onClick={() => void propose()}
            aria-label={group ? 'Navrhnout pravidlo s Astrou' : 'Navrhnout strategii s Astrou'}
          >
            <Sparkles size={13} />
            Navrhnout s Astrou
          </button>
          <small>{book.playing ? 'Zastav replay' : 'Čerpá limit ChatGPT'}</small>
        </div>
      )}
      {alert && <small role="alert">{alert}</small>}
    </div>
  );
}

function Example({
  sample,
  book,
  clock,
  zone,
}: Pick<Props, 'book' | 'clock' | 'zone'> & { sample: PlaybookExample }) {
  const [confirm, ask] = useState(false);
  const t =
    new Date(sample.time * 1000).toLocaleDateString('cs-CZ', {
      timeZone: zone,
      day: 'numeric',
      month: 'numeric',
      year: '2-digit',
    }) +
    ' · ' +
    clock(sample.time).slice(0, 5);
  return (
    <li>
      <div className="pb-row">
        <span>
          <small>
            {t} ·{' '}
            {sample.origin === 'practice' ? 'Cvičení' : sample.origin === 'skip' ? 'Nevzal' : 'Objednávka'}
          </small>
          <small>{sample.run === book.run ? 'Tento replay' : 'Jiný replay'}</small>
        </span>
        <button
          aria-label={'Odebrat z Playbooku ' + t}
          title="Odebrat z Playbooku"
          onClick={() => ask(!confirm)}
        >
          {confirm ? <X size={14} /> : <Trash2 size={14} />}
        </button>
      </div>
      <p>{sample.reason}</p>
      {sample.review && (
        <small>
          {sample.review.kind === 'confirmed'
            ? 'Výklad Astry potvrzen'
            : sample.review.kind === 'corrected'
              ? 'Výklad Astry opraven'
              : 'Vlastní vysvětlení po obchodu'}
        </small>
      )}
      {confirm && (
        <div className="pb-edit">
          <small>Odebrat jen z Playbooku? Zápis v původním replayi zůstane.</small>
          <div className="pb-row">
            <button onClick={() => ask(false)}>Ponechat</button>
            <button className="pb-remove" disabled={!!book.pending} onClick={() => void book.omit(sample)}>
              Odebrat příklad
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function Situation({
  group,
  book,
  clock,
  zone,
}: Pick<Props, 'book' | 'clock' | 'zone'> & { group: PlaybookGroup }) {
  const [open, toggle] = useState(false);
  const [show, count] = useState(4);
  const mixed = group.skips > 0 && group.skips < group.examples.length;
  const various = mixed || group.variants.length > 1;
  const repeated = group.unique > 1 && !various && !!group.pattern;
  const label = group.rule
    ? 'Moje pravidlo'
    : mixed
      ? 'Rozhodování'
      : group.skips
        ? 'Nevzal'
        : !group.pattern
          ? 'Poznámky'
          : various
            ? 'Porovnat důvody'
            : repeated
              ? 'Opakuje se'
              : 'Příklad';
  const side = group.side === 'buy' ? 'Long' : 'Short';
  const descriptor = side + ' · ' + group.frame + ' · ' + (group.session === 'ny' ? 'New York' : 'Londýn');
  return (
    <section className={'pb-example' + (open ? ' is-open' : '')}>
      <button
        className="pb-toggle"
        aria-expanded={open}
        aria-label={descriptor + ' · ' + group.title + ' · ' + label}
        onClick={() => toggle(!open)}
      >
        <span>
          <span className="pb-row">
            <span className={'pb-side ' + group.side}>{side}</span>
            <small>
              {group.frame} · {group.session === 'ny' ? 'New York' : 'Londýn'}
            </small>
            <span
              className={'pb-badge' + (group.rule ? ' is-rule' : various && group.pattern ? ' varied' : '')}
            >
              {label}
            </span>
          </span>
          <strong>{group.title}</strong>
          {!open && (
            <span className="pb-summary">
              {group.rule?.text ??
                (mixed
                  ? 'Kdy vstoupíš a kdy obchod vynecháš?'
                  : various
                    ? 'Popisuješ stejnou podmínku jinými slovy?'
                    : group.variants[0])}
            </span>
          )}
          <small className="pb-totals">
            Situace {group.unique} · Replaye {group.attempts} · Zápisy {group.examples.length}
          </small>
        </span>
        <ChevronDown size={16} />
      </button>
      {open && (
        <div className="pb-expanded">
          {various && group.pattern && !group.rule && (
            <p className="pb-compare">
              <CircleHelp size={15} />
              {mixed
                ? 'Co v těchto případech rozhodlo o vstupu nebo vynechání?'
                : 'Platila pokaždé stejná podmínka, nebo jsi měl v každé situaci jiný důvod?'}
            </p>
          )}
          {group.pattern ? (
            <Rule book={book} group={group} />
          ) : (
            <small>
              U těchto pozorování chybí společný signál. Mentor se na ně zeptá jen při opakování téže svíčky
              ve stejném směru a časovém rámci.
            </small>
          )}
          {group.examples.length > 0 && (
            <ol>
              {group.examples.slice(0, show).map((sample) => (
                <Example key={sample.source} sample={sample} book={book} clock={clock} zone={zone} />
              ))}
            </ol>
          )}
          {group.examples.length > show && (
            <button onClick={() => count((n) => n + 6)}>Další zápisy · {group.examples.length - show}</button>
          )}
        </div>
      )}
    </section>
  );
}
export function PlaybookPanel({ book, active, access, clock, zone, study, chat, connect }: Props) {
  const { view } = book;
  const [limit, more] = useState(12);
  return (
    <section className="pb" aria-label="Můj Playbook">
      <div className="pb-row pb-head">
        <button onClick={study} title="Zpět na vstup" aria-label="Zpět na vstup">
          <ChevronLeft size={17} />
        </button>
        <div>
          <h2>Playbook</h2>
          <small title={book.name}>
            {book.name} · {book.symbol}
          </small>
        </div>
        <button onClick={chat}>
          <MessageCircle size={14} />
          Chat
        </button>
      </div>
      {!active ? (
        <p>Nejdřív spusť replay.</p>
      ) : book.loading ? (
        <p role="status">Načítám Playbook…</p>
      ) : !book.ready ? (
        <div className="pb-edit">
          <p role="alert">{book.error ?? 'Otevři uložený replay se svým účtem.'}</p>
          {book.error && <button onClick={() => void book.load()}>Zkusit znovu</button>}
        </div>
      ) : (
        <>
          <div className="rm-settings pb-scroll">
            <div className="pb-stats">
              <div>
                <b>{view.situations}</b>
                <small>Situace</small>
              </div>
              <div>
                <b>{view.attempts}</b>
                <small>Replaye</small>
              </div>
              <div>
                <b>{view.total}</b>
                <small>Zápisy</small>
              </div>
            </div>
            <ReplayPrinciples book={book} />
            <small>Podrobný popis a příklady od data zápisu</small>
            <Rule book={book} />
            {view.groups.length ? (
              <>
                <div className="pb-row pb-label">
                  <strong>
                    <Layers2 size={14} />
                    Moje rozhodnutí
                  </strong>
                  <small>Do {clock(book.cursor!).slice(0, 5)}</small>
                </div>
                {view.groups.slice(0, limit).map((group) => (
                  <Situation key={group.key} group={group} book={book} clock={clock} zone={zone} />
                ))}
                {view.groups.length > limit && (
                  <button onClick={() => more((v) => v + 12)}>
                    Další situace · {view.groups.length - limit}
                  </button>
                )}
              </>
            ) : (
              <div className="pb-empty">
                <BookOpen size={22} strokeWidth={1.7} />
                <div>
                  <strong>Proč jsi vstoupil?</strong>
                  <p>
                    V rozboru potvrď návrh nebo napiš vlastní důvod. Zvol Playbook a připni ho ke svíčce.
                    Příště se k němu Mentor vrátí.
                  </p>
                </div>
              </div>
            )}
            <div className="pb-access">
              <label className="pb-row">
                <strong>
                  <Sparkles size={14} />
                  Použít Playbook s Astrou
                </strong>
                <input
                  type="checkbox"
                  role="switch"
                  checked={book.share}
                  disabled={!!book.pending}
                  onChange={(e) => void book.setShare(e.target.checked)}
                />
              </label>
              <small>
                {book.share
                  ? 'Při rozboru sdílet strategii a příklady ke svíčce. Při návrhu strategie až šest situací s příklady.'
                  : 'Příklady a pravidla z Playbooku se použijí jen místně.'}
              </small>
              {book.share && (
                <>
                  <label className="pb-row">
                    <strong>Rozbor po každém obchodu</strong>
                    <input
                      type="checkbox"
                      role="switch"
                      checked={book.afterTrade}
                      disabled={!!book.pending}
                      onChange={(e) => void book.setAfterTrade(e.target.checked)}
                    />
                  </label>
                  <label className="pb-row">
                    <strong>Přiložit snímek při rozboru vstupu</strong>
                    <input
                      type="checkbox"
                      role="switch"
                      checked={book.reviewImage}
                      disabled={!!book.pending}
                      onChange={(e) => void book.setReviewImage(e.target.checked)}
                    />
                  </label>
                  <small>
                    Astra obdrží kontext vstupu, plán, původní SL a TP, uzavřené svíčky, kresby a výběr z
                    Playbooku. Snímek jen při zapnutí a ověření času. Každý rozbor čerpá limit ChatGPT. Platí
                    pro tuto strategii a trh.
                  </small>
                </>
              )}
              {book.share && (access === 'astra' || book.shareChat) && (
                <>
                  <label className="pb-row">
                    <strong>
                      <MessageCircle size={14} /> Používat Playbook v chatu
                    </strong>
                    <input
                      type="checkbox"
                      role="switch"
                      checked={book.shareChat}
                      disabled={!!book.pending}
                      onChange={(e) => void book.setShareChat(e.target.checked)}
                    />
                  </label>
                  <small>
                    V chatu s Astrou přidá strategii a až čtyři situace. Volba platí i v dalších pokusech s
                    tímto Playbookem.
                  </small>
                </>
              )}
              {access === 'astra' ? (
                <small>
                  Astra · tarif ChatGPT
                  <br />
                  <ManagePlanUsage />
                </small>
              ) : (
                <button onClick={connect}>
                  {access === 'missing' ? 'Astra není dostupná · účet' : 'Připojit ChatGPT'}
                  <ArrowRight size={13} />
                </button>
              )}
            </div>
            <small>
              Paměť v tomto prohlížeči pro stejný účet, trh a strategii. Vidíš jen záznamy do času kurzoru.
              Opakování stejné svíčky ve stejném směru počítám jako jednu situaci.
            </small>
          </div>
          <button className="rm-primary pb-start" onClick={study}>
            <ScanLine size={15} />
            Rozebrat vstup
          </button>
        </>
      )}
    </section>
  );
}
