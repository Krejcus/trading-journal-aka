import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  ChevronLeft,
  Undo2,
  X,
  PencilLine,
  Sun,
  Moon,
  Sparkles,
  ChartCandlestick,
  ArrowUpRight,
  ArrowDownRight,
  ShieldCheck,
  Trash2,
  Play,
  Pause,
  SkipForward,
  SkipBack,
  RotateCcw,
  CircleHelp,
} from 'lucide-react';
import { GlassButton as KitButton } from './at-glass/glassUi';
import { useReplayGlassStatus } from './at-glass/glassMode';
import { ReplayAstraChart, type DrawingController, type PaintedMark } from './ReplayAstraChart';
import {
  explainMark,
  inkGroups,
  inkTape,
  inkTime,
  numberPrice,
  type InkChoice,
  type InkDecision,
  type SkipClue,
  type InkKind,
  type ViewMode,
} from '../services/replayAstraInk';
import {
  inkKey,
  inkFeedback,
  inkCounts,
  ruleText,
  resolveMark,
  meanings,
  removeInkRule,
  type InkMemory,
} from '../services/replayInkMemory';
import type { MentorBar } from '../services/replayMentor';
import type { ReplayPlaybook } from '../hooks/useReplayPlaybook';
import { savedShot } from '../services/replayPersonal';
import { canLink, hasMac } from '../services/replayMac';
import { linkReplay } from '../services/replayProfile';
import { askChatGPT, cloudError } from '../services/replayCloud';
import { selectionPrompt, selectionInput, parseSelection } from '../services/replayInkSession';
import './replayAstraDesk.css';

export type InkBook = Pick<
  ReplayPlaybook,
  'drawings' | 'saveDrawings' | 'pending' | 'ready' | 'share' | 'error' | 'name'
>;
type Demo = { index: number; count: number; change: (i: number) => void; toReplay: () => void };
type Inspector = {
  mode?: ViewMode;
  kind?: InkKind;
  owner: string | null;
  enabled: boolean;
  entries: InkDecision[];
  select: (source: string) => void;
  pin: (mode: ViewMode, marks: PaintedMark[]) => void;
  stamp: () => string;
};
type DeskProps = {
  inspector?: Inspector;
  bars: readonly MentorBar[];
  decision: InkDecision;
  book: InkBook;
  demo?: Demo;
  dark: boolean;
  theme?: () => void;
  close?: () => void;
  at: number;
};
const date = new Intl.DateTimeFormat('cs-CZ', {
  timeZone: 'Europe/Prague',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const parts: Record<InkKind, string> = {
  band: 'Kontext',
  structure: 'Potvrzení',
  gap: 'Spouštěč',
  stop: 'Ochrana',
  target: 'Cíl',
  variant: 'Srovnání',
  missing: 'Nevzal',
  missedGap: 'Nevzal',
};
const cn = (on: boolean) => (on ? 'is-on' : '');
type Draft = { choice: InkChoice; meaning: string; note: string; edit: boolean };
const labelStatus = { accepted: 'Sedí', corrected: 'Opraveno', dismissed: 'Zahozeno' };
const modes: Record<ViewMode, string> = { setup: 'Vstup', risk: 'SL a TP', skip: 'Nevzal' };

function FallbackButton({
  icon,
  iconPosition,
  size,
  disabled,
  className,
  onClick,
  children,
}: Omit<React.ComponentProps<typeof KitButton>, 'onClick'> & { onClick: () => void }) {
  return (
    <button
      type="button"
      className={'ai28-fallback ' + (size === 'sm' ? 'h-8' : 'h-10') + ' ' + className}
      disabled={disabled}
      onClick={onClick}
    >
      {iconPosition === 'start' && icon}
      {children}
      {iconPosition !== 'start' && icon}
    </button>
  );
}
export function ReplayAstraDesk({
  bars,
  decision: d,
  book,
  demo,
  dark,
  theme,
  close,
  at,
  inspector,
}: DeskProps) {
  const GlassButton = useReplayGlassStatus(true) === 'ready' ? KitButton : FallbackButton;
  const [offset, setOffset] = useState(0);
  const [playing, play] = useState(false);
  const [frame, setFrame] = useState<'1m' | '5m'>('1m');
  const [visible, show] = useState(true);
  const [mode, setMode] = useState<ViewMode>(
    inspector?.mode === 'risk' && !d.analysis ? 'risk' : d.skipped ? 'skip' : 'setup',
  );
  const [selected, select] = useState<InkKind | undefined>(inspector?.kind);
  const [hover, hoverOn] = useState<InkKind>();
  const [editing, setDraft] = useState<Draft>();
  const [memory, view] = useState(false);
  const [receipt, tell] = useState('');
  const [history, remember] = useState<{ before: InkMemory; after: InkMemory }>();
  const saving = useRef(false);
  const time = d.time + offset * 60;
  const slice = useMemo(() => inkTape(bars, time), [bars, time]);
  const decisionTime = Math.min(time, d.time);
  const source = useMemo(() => inkTape(bars, decisionTime), [bars, decisionTime]);
  const m = book.drawings;
  const [clarification, clarify] = useState<SkipClue>();
  const original =
    d.skipped && offset >= 0
      ? m.records.find(
          (r) =>
            r.clarified &&
            r.available <= at &&
            r.key === inkKey(d, r.kind) &&
            (r.kind === 'missing' || r.kind === 'missedGap'),
        )
      : undefined;
  const clue = clarification ?? (original?.kind as SkipClue | undefined);
  const groups = useMemo(
    () => (offset < 0 ? [] : inkGroups(source, d, mode, clue)),
    [d, source, mode, offset < 0, clue],
  );
  const [thinking, wait] = useState(false);
  const [pairing, setPairing] = useState(false);
  const link = useRef<AbortController | null>(null);
  useEffect(() => () => link.current?.abort(), [inspector?.owner]);
  async function connect() {
    if (!inspector?.owner || pairing) return;
    if (link.current) link.current.abort();
    const next = new AbortController();
    link.current = next;
    setPairing(true);
    tell('');
    try {
      await linkReplay('mentor', next.signal, inspector.owner);
    } catch (error) {
      if (!next.signal.aborted)
        tell(error instanceof Error ? error.message : 'Astru se nepodařilo připojit.');
    } finally {
      if (!next.signal.aborted) setPairing(false);
    }
  }
  const [proposal, propose] = useState<{ key: string; ids: Partial<Record<InkKind, string>> }>();
  const request = useRef<AbortController | undefined>(undefined);
  const revision = useRef('');
  const guard = JSON.stringify([
    d,
    at,
    mode,
    frame,
    groups,
    book.share,
    inspector?.enabled,
    book.drawings.rules,
  ]);
  revision.current = guard;
  const model = proposal?.key === guard ? proposal.ids : undefined;
  useEffect(() => {
    wait(false);
    return () => {
      request.current?.abort();
      request.current = undefined;
    };
  }, [guard]);
  async function ask() {
    if (!inspector?.enabled || !book.share || request.current || !groups.length) return;
    const controller = new AbortController();
    request.current = controller;
    wait(true);
    tell('');
    try {
      const stamp = inspector.stamp();
      const shot = await savedShot(inspector.owner, d.run, d.event);
      if (controller.signal.aborted || revision.current !== guard || stamp !== inspector.stamp()) return;
      const input = selectionInput(d, groups, source.bars, book.drawings.rules, shot);
      if (!input) {
        tell('Chybí ověřená minuta zadání.');
        return;
      }
      const raw = await askChatGPT(inspector.owner, selectionPrompt, input, controller.signal, () => {});
      if (controller.signal.aborted || revision.current !== guard) return;
      if (stamp !== inspector.stamp()) {
        tell('Graf se změnil. Předchozí výběr jsem zahodila.');
        return;
      }
      const ids = parseSelection(raw, groups);
      if (!ids) {
        tell('Výběr ChatGPT neodpovídal grafu. Zůstává místní návrh.');
        return;
      }
      if (!Object.keys(ids).length) {
        tell('Z dostupných možností si nejsem jistá. Vyber prosím zónu ručně.');
        return;
      }
      propose({ key: guard, ids });
      tell('ChatGPT vybral z ověřených bodů. Tvoje potvrzená pravidla mají přednost.');
    } catch (error) {
      if (!controller.signal.aborted) tell(cloudError(error));
    } finally {
      if (request.current === controller) {
        request.current = undefined;
        wait(false);
      }
    }
  }
  const rows = groups.map((g) => ({
    g,
    ...resolveMark(g, book.share ? m : { records: m.records, rules: {} }, d, at, model?.[g.kind]),
  }));
  const active = rows.find((r) => r.g.kind === selected) ?? rows.find((r) => !r.record) ?? rows[0];
  const kind = active?.g.kind;
  const draft =
    active && editing && active.g.choices.some((c) => c.id === editing.choice.id)
      ? { ...editing, choice: active.g.choices.find((c) => c.id === editing.choice.id)! }
      : undefined;
  const pick = draft?.choice ?? active?.mark;
  const userStep = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (userStep.current) userStep.current.scrollTop = 0;
  }, [!!draft, memory, mode]);
  const stats = inkCounts(m, Math.min(at, offset < 0 ? time : at));
  const canSave = book.ready && !book.pending && !thinking;
  const rules = Object.keys(m.rules) as InkKind[];
  const change = (n: number) => {
    play(false);
    setOffset(Math.min(2, Math.max(-5, n)));
    setDraft(undefined);
    hoverOn(undefined);
    tell('');
  };
  useEffect(() => {
    if (!playing) return;
    const token = setInterval(() => setOffset((n) => Math.min(n + 1, 2)), 850);
    return () => clearInterval(token);
  }, [playing]);
  useEffect(() => {
    if (offset >= 2) play(false);
  }, [offset]);
  useEffect(() => {
    if (!receipt) return;
    const t = setTimeout(() => tell(''), 4800);
    return () => clearTimeout(t);
  }, [receipt]);
  function reset() {
    setDraft(undefined);
    hoverOn(undefined);
    tell('');
  }
  function selectMark(k: InkKind) {
    select(k);
    show(true);
    view(false);
    reset();
  }
  function revise(edit: boolean, c = active.mark) {
    play(false);
    show(true);
    tell('');
    setDraft({ choice: c, edit, meaning: active.meaning, note: active.record?.reason ?? '' });
  }
  async function apply(before: InkMemory, after: InkMemory, message: string, undo = false) {
    if (!canSave || saving.current) return false;
    if (before === after) {
      tell('Oprava patří k pozdějšímu okamžiku. Vrať se k němu nebo začni nový pokus.');
      return false;
    }
    saving.current = true;
    try {
      const ok = await book.saveDrawings(before, after);
      if (!ok) {
        tell('Paměť se změnila nebo není dostupná. Zkontroluj výběr a zkus to znovu.');
        return false;
      }
      remember(undo ? undefined : { before, after });
      setDraft(undefined);
      tell(message);
      return true;
    } finally {
      saving.current = false;
    }
  }
  async function save(scope: 'strategy' | 'local' | 'dismiss') {
    if (!active) return;
    const value = scope === 'dismiss' ? active.mark : pick;
    const after = inkFeedback(
      m,
      d,
      active.g,
      at,
      active.mark,
      value,
      draft?.meaning ?? active.meaning,
      draft?.note ?? '',
      scope,
      Date.now(),
      active.meaning,
    );
    if (
      await apply(
        m,
        after,
        scope === 'strategy'
          ? 'Pravidlo uloženo. Použiju ho i ve starším replayi.'
          : scope === 'dismiss'
            ? 'Kresbu jsem skryla. Pravidla zůstala stejná.'
            : d.analysis
              ? 'Kresba uložena jen k tomuto grafu.'
              : 'Kresba uložena jen k tomuto obchodu.',
      )
    ) {
      if (active.g.clarified) clarify(undefined);
      const next = rows.find((r) => !r.record && r.g.kind !== kind);
      select(next?.g.kind ?? kind);
      hoverOn(undefined);
    }
  }
  const marks: PaintedMark[] = rows.flatMap((r, i) => {
    const editing = draft && r.g.kind === kind;
    if (draft?.edit && !editing) return [];
    if (r.record?.status === 'dismissed' && !editing) return [];
    return (editing && draft.edit ? r.g.choices : [editing ? draft.choice : r.mark]).map((c, j) => {
      // Demo only. A revealed return may update the observed area, never the set
      // of objects or their ranking at decision time.
      let choice = c;
      if (demo && offset > 0 && c.kind === 'gap' && c.area?.remaining) {
        const later = slice.bars.filter((b) => b.time > d.time);
        const sell = d.side === 'sell',
          { bottom, top } = c.area;
        const b = later.find((k) => k.high >= bottom && k.low <= top);
        const touch = c.touch ?? (b ? { time: b.time, price: sell ? bottom : top } : undefined);
        const mid = (top + bottom) / 2;
        const midBar = later.find((k) => k.high >= mid && k.low <= mid);
        const halfTouch = c.halfTouch ?? (midBar ? { time: midBar.time, price: mid } : undefined);
        const [l, h] = c.area.remaining;
        const low = sell ? Math.max(l, ...later.map((k) => k.high)) : l,
          high = sell ? h : Math.min(h, ...later.map((k) => k.low));
        choice = {
          ...c,
          touch,
          halfTouch,
          to: { ...c.to, time },
          area: { ...c.area, remaining: low < high ? [low, high] : undefined },
        };
      }
      const meaning = editing ? draft.meaning : r.meaning;
      choice = explainMark(choice, meaning);
      return {
        choice,
        index: i + 1,
        meaning,
        confirmed: !!r.record && !editing,
        alternative: editing && draft.edit ? (j === 0 ? 'A' : 'B') : undefined,
      };
    });
  });
  const tools: DrawingController = {
    marks,
    active: hover ?? kind,
    hover: hoverOn,
    visible,
    onVisible: () => show((v) => !v),
    pick: (c) => {
      const row = rows.find((r) => r.g.kind === c.kind)!;
      const actual = row.g.choices.find((v) => v.id === c.id)!;
      if (draft) {
        if (draft.edit && kind === c.kind) setDraft({ ...draft, choice: actual });
      } else selectMark(c.kind);
    },
  };
  const setTab = (v: ViewMode) => {
    setMode(v);
    select(undefined);
    view(false);
    reset();
    show(true);
  };
  const rule =
    active && draft
      ? ruleText(kind, { rank: active.g.choices.indexOf(draft.choice) === 1 ? 1 : 0, meaning: draft.meaning })
      : '';
  const after = offset > 0 && marks.find((a) => a.choice.kind === 'gap')?.choice.touch;
  const side = d.side === 'sell' ? 'Short' : 'Long';
  const missing =
    d.skipped && mode === 'skip' && clue
      ? clue === 'missing'
        ? 'V tomto směru nevidím potvrzený swing, za kterým cena ještě neuzavřela.'
        : 'V odkrytých minutách nevidím nedotčené FVG v tomto směru.'
      : mode === 'skip'
        ? 'Z tvé poznámky nepoznám, na co jsi čekal. Vyber podmínku, pokud některá odpovídá.'
        : mode === 'risk'
          ? 'V okamžiku zadání neznám SL ani TP. Pozdější změny sem nedoplňuji.'
          : 'V odkrytých datech jsem nenašla potvrzený průraz, reakci ani FVG.';
  return (
    <section className={'ai28 ' + (dark ? '' : 'ai28-light')} aria-label="Kresby Astry">
      <header className="ai28-top">
        <div className="ai28-brand">
          <span className="ai28-emblem">
            <ChartCandlestick size={20} />
          </span>
          <b>AlphaTrade</b>
          <i />
          <span>Replay</span>
          <em>v28{demo ? ' · Preview' : ''}</em>
        </div>
        <div className="ai28-topRight">
          {inspector && (
            <select
              aria-label="Kresby k rozhodnutí"
              className="ai28-select"
              value={d.source}
              onChange={(ev) => inspector.select(ev.target.value)}
            >
              {inspector.entries.map((e) => (
                <option key={e.source} value={e.source}>
                  {e.analysis ? 'Aktuální graf' : e.skipped ? 'Nevzal' : 'Vstup'} ·{' '}
                  {e.side === 'sell' ? 'Short' : 'Long'} · {inkTime(e.time)}
                  {e.price != null ? ' · ' + numberPrice(e.price) : ''}
                </option>
              ))}
            </select>
          )}
          {demo && (
            <button className="ai28-open" onClick={demo.toReplay}>
              Vlastní replay <ArrowUpRight size={14} />
            </button>
          )}
          {theme && (
            <button
              className="ai28-icon"
              title={dark ? 'Světlý režim' : 'Tmavý režim'}
              aria-label={dark ? 'Světlý režim' : 'Tmavý režim'}
              onClick={theme}
            >
              {dark ? <Sun size={17} /> : <Moon size={17} />}
            </button>
          )}
          {close && (
            <button className="ai28-open" onClick={close}>
              <X size={15} /> Zpět do replaye
            </button>
          )}
        </div>
      </header>
      <div className="ai28-work">
        <main>
          <div className="ai28-line">
            <div className="ai28-instrument">
              <em>{d.symbol[0]}</em>
              <b>{d.symbol}</b>
              <span>{demo ? 'H7' : '· Replay'}</span>
            </div>
            <div className="ai28-frames">
              {(['1m', '5m'] as const).map((f) => (
                <button
                  key={f}
                  aria-pressed={f === frame}
                  className={cn(f === frame)}
                  onClick={() => setFrame(f)}
                >
                  {f}
                </button>
              ))}
            </div>
            <span className="ai28-date">{date.format(time * 1000)}</span>
          </div>
          <ReplayAstraChart
            slice={slice}
            decision={offset >= 0 ? d : undefined}
            tools={tools}
            mode={mode}
            frame={frame}
          />
          <div className="ai28-bottom">
            {demo ? (
              <>
                <span className="ai28-demoday">
                  Ukázka{' '}
                  <b>
                    {demo.index + 1} / {demo.count}
                  </b>
                </span>
                <div className="ai28-transport">
                  <button
                    onClick={() => change(-5)}
                    aria-label="Pět minut před zadáním"
                    title="Pět minut před zadáním"
                  >
                    <RotateCcw size={14} />
                  </button>
                  <button
                    disabled={offset <= -5}
                    onClick={() => change(offset - 1)}
                    aria-label="Předchozí minuta"
                  >
                    <SkipBack size={14} />
                  </button>
                  <button
                    className="ai28-play"
                    onClick={() => {
                      if (offset >= 2) change(-5);
                      setDraft(undefined);
                      play(!playing);
                    }}
                    aria-label={playing ? 'Pauza' : 'Přehrát'}
                  >
                    {playing ? <Pause size={15} /> : <Play size={15} fill="currentColor" />}
                  </button>
                  <button disabled={offset >= 2} onClick={() => change(offset + 1)} aria-label="Další minuta">
                    <SkipForward size={14} />
                  </button>
                  <button onClick={() => change(0)} className="ai28-time" title="Zpět na okamžik rozhodnutí">
                    {inkTime(time)} <span>Praha</span>
                  </button>
                </div>
              </>
            ) : (
              <span className="ai28-demoday">Okamžik zadání · {inkTime(time)} Praha</span>
            )}
            <span className="ai28-lock">
              <ShieldCheck size={14} />{' '}
              {offset === 0 ? 'Jen do rozhodnutí' : offset < 0 ? 'Před rozhodnutím' : 'Odkryté minuty'}
            </span>
          </div>
        </main>
        <aside>
          <div className="ai28-aside-top">
            <span className="ai28-orb">
              <Sparkles size={16} />
            </span>
            <div>
              <h2>Astra</h2>
              <small>{demo ? 'Místní ukázka' : 'Kresby v replayi'}</small>
            </div>
            <button
              title="Krok zpět"
              aria-label="Krok zpět"
              className="ai28-icon"
              disabled={!canSave || !history}
              onClick={() => history && apply(history.after, history.before, 'Poslední změna vrácena.', true)}
            >
              <Undo2 size={16} />
            </button>
            <button
              aria-pressed={memory}
              onClick={() => {
                reset();
                view(!memory);
              }}
              className={'ai28-book ' + cn(memory)}
            >
              <BookOpen size={15} /> Paměť{rules.length ? ' · ' + rules.length : ''}
            </button>
          </div>
          <div ref={userStep} className="ai28-scroll">
            {memory ? (
              <div className="ai28-memory">
                <button className="ai28-back" onClick={() => view(false)}>
                  <ChevronLeft size={14} /> Zpět ke kresbám
                </button>
                <h1>Co si pamatuju</h1>
                <p>
                  {demo
                    ? 'Pravidla platí jen mezi ukázkami v tomto prohlížeči.'
                    : book.name + ' · ' + d.symbol + ' · místní Playbook'}
                </p>
                <div className="ai28-stats">
                  {['Sedí', 'Opraveno', 'Zahozeno'].map((l, i) => (
                    <div key={l}>
                      <b>{Object.values(stats)[i]}</b>
                      <span>{l}</span>
                    </div>
                  ))}
                </div>
                {m.records.some(
                  (r) => r.clarified && r.available <= Math.min(at, time) && r.status !== 'dismissed',
                ) && (
                  <p>
                    Potvrzeno po upřesnění ·{' '}
                    {
                      m.records.filter(
                        (r) => r.clarified && r.available <= Math.min(at, time) && r.status !== 'dismissed',
                      ).length
                    }
                  </p>
                )}
                <h3>Potvrzená pravidla</h3>
                {!rules.length && (
                  <p>
                    Vyber kresbu, zvol „Sedí“ nebo „Opravit“ a potvrď obecné pravidlo tlačítkem „Do
                    strategie“.
                  </p>
                )}
                {rules.map((k) => (
                  <div className="ai28-rule" key={k}>
                    <span>{ruleText(k, m.rules[k]!)}</span>
                    <button
                      aria-label={'Odebrat pravidlo · ' + parts[k]}
                      title="Odebrat pravidlo"
                      disabled={!canSave}
                      onClick={() => apply(m, removeInkRule(m, k), 'Pravidlo odebráno.')}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
                {!book.share && <p>Použití Playbooku v Astře je vypnuté.</p>}
              </div>
            ) : offset < 0 ? (
              <div className="ai28-empty">
                <h1>Před rozhodnutím</h1>
                <p>Kresby i plán obchodu ukážu až s minutou zadání.</p>
                <button className="ai28-open" onClick={() => change(0)}>
                  Přejít k rozhodnutí <ChevronRight size={15} />
                </button>
              </div>
            ) : (
              <>
                <div className="ai28-heading">
                  <h1>
                    {mode === 'risk'
                      ? 'Proč právě tady SL a TP?'
                      : mode === 'skip'
                        ? 'Proč jsi nevstoupil?'
                        : d.analysis
                          ? 'Co vidím na grafu'
                          : 'Jak chápu tvůj vstup'}
                  </h1>
                  <div>
                    <span className={d.side === 'sell' ? 'ai28-sell' : 'ai28-buy'}>
                      {d.side === 'sell' ? <ArrowDownRight size={14} /> : <ArrowUpRight size={14} />}
                      {side}
                    </span>
                    {d.price != null && <b>{numberPrice(d.price)}</b>}
                    <span>·</span>
                    <span>{inkTime(d.time)}</span>
                    <span>·</span>
                    {demo ? 'Ukázka' : d.analysis ? 'Bez obchodu' : 'Zadání'}
                  </div>
                </div>
                <div className="ai28-tabs">
                  {((d.analysis ? ['setup'] : [d.skipped ? 'skip' : 'setup', 'risk']) as ViewMode[]).map(
                    (k) => (
                      <button
                        key={k}
                        aria-pressed={mode === k}
                        className={cn(mode === k)}
                        onClick={() => setTab(k)}
                      >
                        {modes[k]}
                      </button>
                    ),
                  )}
                </div>
                {mode === 'skip' && !draft && (
                  <div className="ai28-clarify">
                    {d.reason && <p>„{d.reason}“</p>}
                    {(!rows.length || clue) && (
                      <>
                        <small>Co při rozhodnutí chybělo?</small>
                        <div className="ai28-qual">
                          {(['missing', 'missedGap'] as const).map((k) => (
                            <button
                              key={k}
                              className={cn(clue === k)}
                              aria-pressed={clue === k}
                              onClick={() => {
                                clarify(k);
                                select(k);
                                show(true);
                                reset();
                              }}
                            >
                              {k === 'missing'
                                ? d.side === 'sell'
                                  ? 'Close pod low'
                                  : 'Close nad high'
                                : 'Návrat do FVG'}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}
                {!!rows.length && !draft && (
                  <div className="ai28-list">
                    {rows.map(({ g, mark, record, applied, meaning }, i) => (
                      <button
                        key={g.kind}
                        onClick={() => selectMark(g.kind)}
                        onPointerEnter={() => hoverOn(g.kind)}
                        onPointerLeave={() => hoverOn(undefined)}
                        aria-pressed={kind === g.kind}
                        className={cn(kind === g.kind) + (record ? ' has-saved' : '')}
                      >
                        <span className="ai28-number">
                          {record ? (
                            record.status === 'dismissed' ? (
                              <X size={13} />
                            ) : (
                              <Check size={14} />
                            )
                          ) : (
                            i + 1
                          )}
                        </span>
                        <span>
                          <b>{mark.title}</b>
                          <small>
                            {record
                              ? labelStatus[record.status]
                              : applied
                                ? 'Z tvé strategie'
                                : model?.[g.kind] === mark.id
                                  ? 'ChatGPT'
                                  : parts[g.kind]}{' '}
                            · {mark.frame} · {inkTime(explainMark(mark, meaning).focus.time)}
                          </small>
                        </span>
                        <ChevronRight size={15} />
                      </button>
                    ))}
                  </div>
                )}
                {!active ? (
                  <div className="ai28-info">
                    <CircleHelp size={17} />
                    <p>{missing}</p>
                  </div>
                ) : !draft ? (
                  <div className="ai28-question" key={kind}>
                    {active.applied && <small>Podle strategie · {ruleText(kind, active.rule!)}</small>}
                    <p>
                      {after && kind === 'gap' && after.time > d.time ? 'Při zadání · ' : ''}
                      {explainMark(pick, active.meaning).detail}
                    </p>
                    <strong>{pick.question}</strong>
                    {active.record?.reason && <p>„{active.record.reason}“</p>}
                    <div className="ai28-actions">
                      <GlassButton
                        size="sm"
                        material="tinted"
                        className="bg-[#7054ee] text-white rounded-xl flex-1"
                        disabled={!canSave}
                        onClick={() => revise(false)}
                        icon={<Check />}
                        iconPosition="start"
                      >
                        Sedí
                      </GlassButton>
                      <button className="ai28-correct" disabled={!canSave} onClick={() => revise(true)}>
                        <PencilLine size={14} />
                        Opravit
                      </button>
                      <button
                        className="ai28-icon"
                        title="Zahodit kresbu"
                        aria-label="Zahodit kresbu"
                        disabled={!canSave || active.record?.status === 'dismissed'}
                        onClick={() => save('dismiss')}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="ai28-draft">
                    <button className="ai28-back" onClick={reset}>
                      <ChevronLeft size={14} /> {draft.edit ? 'Opravit' : 'Potvrdit'} · {active.mark.title}
                    </button>
                    {draft.edit && active.g.choices.length > 1 && (
                      <>
                        <p>Klikni na A nebo B v grafu. Značku můžeš také přetáhnout na druhý bod.</p>
                        <div className="ai28-picks">
                          {active.g.choices.map((c, i) => (
                            <button
                              key={c.id}
                              onClick={() => setDraft({ ...draft, choice: c })}
                              aria-pressed={c === pick}
                              className={cn(c === pick)}
                            >
                              {i === 0 ? 'A' : 'B'} · {inkTime(c.focus.time)}
                              <small>{numberPrice(c.focus.price)}</small>
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                    <p>
                      {pick !== active.mark
                        ? 'Přesouvám značku z ' +
                          inkTime(active.mark.focus.time) +
                          ' (' +
                          numberPrice(active.mark.focus.price) +
                          ') na ' +
                          inkTime(pick.focus.time) +
                          ' (' +
                          numberPrice(pick.focus.price) +
                          '). '
                        : ''}
                      {explainMark(pick, draft.meaning).detail}
                    </p>
                    <div className="ai28-qual">
                      {(meanings[kind] as readonly (readonly string[])[]).map(([key, title]) => (
                        <button
                          key={key}
                          aria-pressed={draft.meaning === key}
                          className={cn(draft.meaning === key)}
                          onClick={() => setDraft({ ...draft, meaning: key })}
                        >
                          {title}
                        </button>
                      ))}
                    </div>
                    <textarea
                      aria-label="Důvod k obchodu"
                      rows={2}
                      placeholder="Moje poznámka jen k tomuto obchodu…"
                      maxLength={240}
                      value={draft.note}
                      onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                    />
                    <div className="ai28-general">
                      <small>Pravidlo pro další replaye</small>
                      <p>{rule}</p>
                    </div>
                    <div className="ai28-actions">
                      <button disabled={!canSave} className="ai28-correct" onClick={() => save('local')}>
                        {d.analysis ? 'Jen tento graf' : 'Jen tento obchod'}
                      </button>
                      <GlassButton
                        size="sm"
                        material="tinted"
                        className="bg-[#7054ee] text-white rounded-xl flex-1"
                        disabled={!canSave || !book.share}
                        onClick={() => save('strategy')}
                      >
                        Do strategie
                      </GlassButton>
                    </div>
                    <button className="ai28-abort" onClick={reset}>
                      Zahodit změny
                    </button>
                  </div>
                )}
                {after && after.time > d.time && (
                  <p className="ai28-reveal">
                    Návrat do FVG se ukázal až v {inkTime(after.time)}. Původní návrh zůstává stejný.
                  </p>
                )}
              </>
            )}
            {inspector && !memory && !draft && groups.length > 0 && !groups[0].clarified && (
              <div className="ai28-model">
                {inspector.enabled && book.share ? (
                  <>
                    <button className="ai28-open" disabled={thinking || !canSave} onClick={ask}>
                      <Sparkles size={14} />
                      {thinking ? 'Vybírám kresby…' : 'Vybrat přes ChatGPT'}
                    </button>
                    <small>
                      Po kliknutí odešlu možnosti, posledních 60 minut do rozhodnutí, zadané úrovně, ověřené
                      kresby z okamžiku zadání, původní důvod a pravidla kreseb.
                    </small>
                  </>
                ) : book.share && inspector.owner && canLink() && !hasMac(inspector.owner) ? (
                  <>
                    <button className="ai28-open" disabled={pairing} onClick={connect}>
                      <Sparkles size={14} />
                      {pairing ? 'Čekám na potvrzení…' : 'Připojit ChatGPT na Macu'}
                    </button>
                    <small>Místní návrh · Odeslání podkladů si pak zvolíš zvlášť.</small>
                  </>
                ) : (
                  <small>
                    {book.share
                      ? 'Místní návrh · Pro výběr přes ChatGPT jej připoj v Mentorovi.'
                      : 'Místní návrh · Pro výběr přes ChatGPT povol Playbook pro Astru.'}
                  </small>
                )}
              </div>
            )}
            {book.error && <p role="alert">{book.error}</p>}
            {receipt && (
              <div role="status" className="ai28-receipt">
                {receipt}
              </div>
            )}
          </div>
          {inspector && (
            <div className="ai28-next">
              <GlassButton
                material="tinted"
                className="rounded-xl ai28-nextBtn flex-1"
                disabled={
                  !marks.length ||
                  !!draft ||
                  thinking ||
                  !!book.pending ||
                  !visible ||
                  (!!active?.g.clarified && !active.record)
                }
                icon={<ChartCandlestick />}
                onClick={() => inspector.pin(mode, marks)}
              >
                Připnout do grafu
              </GlassButton>
            </div>
          )}
          {demo && (
            <div className="ai28-next">
              <button
                disabled={!!book.pending}
                className="ai28-icon"
                aria-label="Předchozí ukázka"
                onClick={() => demo.change((demo.index + demo.count - 1) % demo.count)}
              >
                <ChevronLeft size={16} />
              </button>
              <GlassButton
                material="tinted"
                className="rounded-xl ai28-nextBtn flex-1"
                disabled={!!book.pending}
                onClick={() => demo.change((demo.index + 1) % demo.count)}
                icon={<ArrowRight />}
              >
                Další replay
              </GlassButton>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
