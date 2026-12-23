import { setNewMentor } from '../services/mentorLook';
import { createPortal } from 'react-dom';
import {drawingCommand} from '../services/replayAstraInk';
import { ReplayTradeChat } from './ReplayTradeChat';
import { ReplayReflection } from './ReplayReflection';
import { pairGroups, type PairGroup } from '../services/replayDecisionPair';
import {
  jointCases,
  jointLabels,
  type JointGroup,
  jointCheck,
  jointText,
} from '../services/replayJointReview';
import { windowText } from '../services/replaySkipWindow';
import { closeChangeText, checkClose, closeFrames, ruleLabel, rulePrice } from '../services/replayCloseRule';
import {
  candleEvidence,
  planBeforeOpen,
  evidenceLabel,
  evidencePrompt,
  evidenceReply,
  type MinuteSources,
} from '../services/replayCandleEvidence';
import { directionText, planTrail, versionContrast } from '../services/replayPlanReview';
import { askChatGPT, cloudError, MentorFailure } from '../services/replayCloud';
import { supportsLocalModels } from '../services/replayAccess';
import { replaySight } from '../services/replaySight';
import { useReplayCall } from '../hooks/useReplayCall';
import { CallBar, ReplayCloudPanel, ManagePlanUsage, MentorAnswer } from './ReplayCloudPanel';
import { StudyPanel } from './ReplayStudy';
import { PlaybookPanel } from './ReplayPlaybook';
import { localPlaybookReply } from '../services/replayPlaybook';
import { recalledReason, type StudySetup } from '../services/replayStudy';
import type { StudyBook } from '../hooks/useReplayStudy';
import { MentorPopover, type MentorMotion } from './at-glass/MentorPopover';
import { sketchAnchor } from '../services/replayPointer';
import {
  sketchPlan,
  movementQuestion,
  sketchLabel,
  sketchDetail,
  type SketchSink,
} from '../services/replaySketches';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { get, update } from 'idb-keyval';
import {
  AudioLines,
  BookOpen,
  ArrowUp,
  ChevronDown,
  LocateFixed,
  Settings2,
  Mic,
  Sparkles,
  Square,
  ScanLine,
  X,
} from 'lucide-react';
import { GlassTabs } from './at-glass/glassUi';
import { useReplayFolds } from './ReplayFold';
import type { BacktestRun } from '../services/backtestTypes';
import {
  BACKTEST_BIAS_LABELS,
  type BacktestPlanNote,
  backtestNoteSessionAt,
  createBacktestNoteId,
} from '../services/backtestSessionNotes';
import {
  mentorInstructions,
  mentorMemoryKey,
  mergeMentorRows,
  observedSketch,
  mentorContext,
  mentorPrompt,
  localView,
  barText,
  type Anchor,
  type MentorBar,
  type Thesis,
  type Turn,
} from '../services/replayMentor';
import { askLocal, installedModels } from '../services/replayLocalChat';
import './replayMentor.css';

type Props = {
  study: StudyBook;
  readCurrent: () => { run: BacktestRun; bars: readonly MentorBar[] };
  interrupt: React.MutableRefObject<(() => void) | null>;
  mentorChart?: React.MutableRefObject<import('../services/replaySight').ReadMentorChart | null>;
  priorStats?: (at: number) => unknown;
  onPlan: (note: BacktestPlanNote) => void;
  sketchSink?: React.MutableRefObject<SketchSink | null>;
  point?: Anchor;
  clearPoint: () => void;
  picking: boolean;
  pick: (enabled: boolean) => void;
  run: BacktestRun;
  owner: string | null;
  bars: readonly MentorBar[];
  minuteSources?: MinuteSources;
  /** Nový vzhled replaye: Astra se kreslí do pravého panelu, spouští ji horní lišta. */
  dock?: HTMLElement | null;
  orderDockOpen?: boolean;
  dark: boolean;
  open: boolean;
  toggle: (value: boolean) => void;
  focus: (seconds: number, anchor?: Anchor) => void;
  skip: () => void;
};
const tabs = [
  { value: 'chat', label: 'Chat' },
  { value: 'study', label: 'Vstup' },
  { value: 'plan', label: 'Plán' },
  { value: 'data', label: 'Svíčky' },
  { value: 'draw', label: 'Kresby' },
];
const motions: Record<MentorMotion, string> = { icon: '3 · Ikona', bar: '4 · Lišta' };
const motionKey = 'at:replay-mentor:motion';
function initialMotion(): MentorMotion {
  try {
    const value = localStorage.getItem(motionKey);
    if (value && Object.hasOwn(motions, value)) return value as MentorMotion;
  } catch {
    /* Per-session preference if storage is blocked. */
  }
  return 'icon';
}
const riskTargets = ['1', '2', '3'].map((value) => ({ value, label: value + 'R' }));
const blank = { watch: '', why: '', invalid: '' };
function PairReview({
  compare,
  clock,
  display,
  disabled,
}: {
  compare: ReturnType<typeof mentorContext>['comparePair'];
  clock: (time: number) => string;
  display: Props['focus'];
  disabled: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [group, setGroup] = useState<PairGroup>('all');
  const [first, setFirst] = useState(false);
  const pair = useMemo(
    () => (expanded ? compare(group, first) : undefined),
    [expanded, compare, group, first],
  );
  return (
    <details className="rm-review rm-trail" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>Porovnat dvě rozhodnutí</summary>
      {pair && (
        <article className="rm-change">
          <div className="rm-reasons">
            <label>
              Výběr ze session
              <select value={group} onChange={(event) => setGroup(event.target.value as PairGroup)}>
                {Object.entries(pairGroups).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Pořadí
              <select
                value={first ? 'first' : 'recent'}
                onChange={(event) => setFirst(event.target.value === 'first')}
              >
                <option value="recent">Poslední dvě</option>
                <option value="first">První a poslední</option>
              </select>
            </label>
          </div>
          {pair.error != null ? (
            <p>{pair.error}</p>
          ) : (
            <>
              <div className="rm-differences">{pair.summary}</div>
              <div className="rm-quick">
                <button type="button" disabled={disabled} onClick={() => display(pair.before)}>
                  1 · {clock(pair.before)}
                </button>
                <button type="button" disabled={disabled} onClick={() => display(pair.after)}>
                  2 · {clock(pair.after)}
                </button>
              </div>
              {pair.additions.length > 0 && (
                <>
                  <p>Mezi kliknutími</p>
                  <ol>
                    {pair.additions.map((item, index) => (
                      <li key={index}>
                        <small>{clock(item.time)}</small>
                        <div className="rm-differences">{item.text}</div>
                        <div className="rm-quick">
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => display(item.target.time, item.target)}
                          >
                            Ukázat bod · {item.target.price}
                          </button>
                        </div>
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </>
          )}
        </article>
      )}
    </details>
  );
}

function DecisionMarks({
  read,
  row,
  clock,
  display,
  disabled,
}: {
  read: ReturnType<typeof mentorContext>['marksBefore'];
  row: Parameters<typeof planTrail>[1];
  clock: (time: number) => string;
  display: Props['focus'];
  disabled: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [limit, setLimit] = useState(5);
  const marks = useMemo(() => (expanded ? read(row) : undefined), [expanded, read, row]);
  return (
    <details className="rm-review rm-trail" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>Značky před rozhodnutím</summary>
      {marks &&
        (marks.length ? (
          <>
            <p>Jen ruční kresby a ověřené svíčky do kliknutí. Nejnovější nahoře.</p>
            <ol>
              {marks
                .slice(-limit)
                .reverse()
                .map((mark) => (
                  <li key={mark.id}>
                    <small>
                      {clock(mark.time)} · {mark.label}
                    </small>
                    <div className="rm-differences">{mark.detail}</div>
                    {mark.notes.map((note, i) => (
                      <div key={i} className="rm-differences">
                        „{note}“
                      </div>
                    ))}
                    {!mark.notes.length && <small>Bez poznámky před rozhodnutím.</small>}
                    <div className="rm-quick">
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => display(mark.target.time, mark.target)}
                      >
                        Ukázat bod · {mark.target.price}
                      </button>
                    </div>
                  </li>
                ))}
            </ol>
            {marks.length > limit && (
              <div className="rm-quick">
                <button type="button" onClick={() => setLimit((n) => n + 5)}>
                  Starší značky · zbývá {marks.length - limit}
                </button>
              </div>
            )}
          </>
        ) : (
          <p>Před kliknutím nemám žádnou ověřenou značku pro tento trh.</p>
        ))}
    </details>
  );
}

function DecisionTrail({
  versions,
  row,
  clock,
  display,
  disabled,
  symbol,
}: {
  versions: Parameters<typeof planTrail>[0];
  row: Parameters<typeof planTrail>[1];
  clock: (time: number) => string;
  display: Props['focus'];
  disabled: boolean;
  symbol: string;
}) {
  const trail = useMemo(() => planTrail(versions, row), [versions, row]);
  const [expanded, setExpanded] = useState(false);
  if (!trail || trail.steps.length < 2) return null;
  return (
    <details className="rm-review rm-trail" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>Průběh plánu · změny {trail.steps.length - 1}×</summary>
      {expanded && (
        <>
          <div className="rm-differences">{trail.summary}</div>
          <ol>
            {trail.steps.map((step, index) => (
              <li key={index}>
                <small>
                  {index ? 'Změna ' + index : 'První plán'} · {step.source}
                </small>
                <div className="rm-differences">{step.text}</div>
                <div className="rm-quick">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      display(
                        step.time,
                        step.price != null && step.frame
                          ? { symbol, time: step.time, price: step.price, frame: step.frame }
                          : undefined,
                      )
                    }
                  >
                    {clock(step.time)} · {step.price != null ? 'Hranice ' + step.price : 'Ukázat v grafu'}
                  </button>
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </details>
  );
}

export function ReplayMentor({
  study,
  readCurrent,
  interrupt,
  onPlan,
  mentorChart,
  sketchSink,
  point,
  clearPoint,
  picking,
  pick,
  run,
  priorStats,
  owner,
  bars,
  minuteSources,
  orderDockOpen,
  dock,
  dark,
  open,
  toggle,
  focus,
  skip,
}: Props) {
  const glass = useReplayFolds();
  const key = mentorMemoryKey(owner, run.accountId, run.id);
  const [items, setItems] = useState<Turn[]>([]);
  const [ready, setReady] = useState(false);
  const [memory, setMemory] = useState(false);
  const [tab, setTab] = useState('chat');
  const [studySide, setStudySide] = useState<'buy' | 'sell'>('buy');
  const [captured, setCaptured] = useState<StudySetup>();
  const detectMoves = useMemo(movementQuestion, [key]);
  const [hint, setHint] = useState<Turn>();
  const [questions, setQuestions] = useState(true);
  useEffect(() => {
    if (!hint) return;
    const timer = window.setTimeout(() => setHint(undefined), 12000);
    return () => window.clearTimeout(timer);
  }, [hint]);
  const [target, setTarget] = useState<{ sketch?: string; decision?: string }>();
  const setAbout = (sketch?: string) => setTarget(sketch ? { sketch } : undefined);
  const [draft, setDraft] = useState('');
  const [changeReason, setChangeReason] = useState('');
  const [edit, setEdit] = useState<Thesis>(blank);
  const [cloudPanel, setCloudPanel] = useState(false);
  const [cloud, setCloud] = useState(false);
  const [discussion, setDiscussion] = useState<string>();
  const [shareImage, setShareImage] = useState(true);
  const [partial, setPartial] = useState<{ question: string; reply: string }>();
  const [motion, setMotion] = useState(initialMotion);
  const [callNotice, setCallNotice] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [jointFilter, setJointFilter] = useState<JointGroup | ''>('');
  const [jointLimit, setJointLimit] = useState(20);
  const [studyLimit, setStudyLimit] = useState(20);
  const [reasonFilter, setReasonFilter] = useState('');
  const [targetR, setTargetR] = useState('2');
  const [model, setModel] = useState('');
  const [exportText, setExportText] = useState('');
  const [settings, setSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const abort = useRef<AbortController | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const runtime = run.runtimeState;
  const cursor = runtime.replay.cursorTime;
  const time = cursor ?? Math.floor(run.startAt / 1000);
  const symbol = run.executionSymbol;
  const reviewing = runtime.maxRevealedTime != null && runtime.maxRevealedTime > time;
  // A draft started behind the frontier remains retrospective if playback catches up.
  const reviewDraft = useRef(false);
  const reviewEdit = useRef(false);
  const updateEdit = (next: Thesis) => {
    reviewEdit.current ||= reviewing;
    setEdit(next);
  };
  const zone = run.config.timezone || 'Europe/Prague';
  const clock = (sec: number) =>
    new Date(sec * 1000).toLocaleTimeString('cs-CZ', { timeZone: zone, hour12: false });
  const ctx = useMemo(
    () =>
      open
        ? mentorContext(
            time,
            symbol,
            cursor === null ? [] : bars,
            runtime.notes ?? [],
            items,
            runtime.orderEvents?.filter((event) => event.runId === run.id),
            cursor === null ? {} : minuteSources,
          )
        : null,
    [open, time, symbol, cursor, bars, runtime.notes, items, runtime.orderEvents, minuteSources, run.id],
  );
  const selectedTag = ctx?.study.reasons.find((tag) => tag === reasonFilter);
  const showTurn = reasonFilter === 'turn';
  const showJoint = reasonFilter === 'joint';
  const studyReport = showJoint
    ? ctx?.study.compareJoint(Number(targetR))
    : showTurn
      ? ctx?.study.compareTurn(Number(targetR))
      : ctx && selectedTag
        ? ctx.study.compareReason(selectedTag, Number(targetR))
        : undefined;
  const studyRows = studyReport?.selected ?? ctx?.study.cases ?? [];
  const filtered = useMemo(
    () => (ctx && jointFilter ? jointCases(ctx.decisionIndex, jointFilter) : undefined),
    [ctx, jointFilter],
  );
  const decisionRows = filtered?.slice(0, jointLimit) ?? ctx?.firstComparisons ?? [];
  const jointOptions = ctx
    ? (Object.keys(jointLabels) as JointGroup[])
        .map((group) => ({
          group,
          count: ctx.joint.entry[group] + ctx.joint.skip[group],
        }))
        .filter((item) => item.count > 0 || item.group === jointFilter)
    : [];
  const ruleSummary = ctx && closeChangeText(ctx.changesByRule);
  useEffect(() => {
    let alive = true;
    if (!key) {
      setReady(true);
      return;
    }
    get<Turn[]>(key)
      .then((rows) => {
        if (!alive) return;
        if (rows && !Array.isArray(rows)) throw Error();
        setItems((pending) => mergeMentorRows(rows ?? [], pending));
        setMemory(true);
      })
      .catch(() => {
        if (alive) setMemory(false);
      })
      .finally(() => {
        if (alive) setReady(true);
      });
    return () => {
      alive = false;
    };
  }, [key]);
  useEffect(
    () => () => {
      abort.current?.abort('scope');
    },
    [],
  );
  const { day, session } = useMemo(() => backtestNoteSessionAt(time), [time]);
  const scope = day + session + symbol;
  const previousBias = ctx?.plan?.bias;
  const flipped = !!previousBias && !!edit.bias && previousBias !== edit.bias;
  const previousTime = useRef(time);
  const previousScope = useRef(scope);
  useLayoutEffect(() => {
    if (time < previousTime.current || previousScope.current !== scope || cursor === null) {
      abort.current?.abort('scope');
      setDiscussion(undefined);
      setPartial(undefined);
      setCloudPanel(false);
      setSettings(false);
      setNotice('');
      setStudyLimit(20);
      setReasonFilter('');
      setJointFilter('');
      setJointLimit(20);
      setTargetR('2');
      reviewDraft.current = false;
      reviewEdit.current = false;
      setChangeReason('');
      setEdit(blank);
      setTab('chat');
      setStudySide('buy');
      setCaptured(undefined);
      setDraft('');
      setAbout(undefined);
      setExportText('');
      setHint(undefined);
      clearPoint();
    }
    previousTime.current = time;
    previousScope.current = scope;
  }, [time, scope, cursor, clearPoint]);
  const chatRows = ctx
    ? reviewing
      ? [...ctx.turns, ...ctx.archive.turns].sort((a, b) => a.time - b.time || a.created - b.created)
      : ctx.turns
    : [];
  const findSketch = (id?: string) =>
    ctx?.sketches.find((t) => t.id === id) ?? ctx?.archive.sketches.find((t) => t.id === id);
  const linked = findSketch(target?.sketch);
  const decision = target?.decision ? ctx?.decisionIndex.get(target.decision) : undefined;
  const selection = useMemo(
    () =>
      point && cursor !== null
        ? candleEvidence(point, cursor, minuteSources ?? { [symbol]: bars })
        : undefined,
    [point, cursor, minuteSources, symbol, bars],
  );
  const anchor = selection ? point : undefined;
  useEffect(() => {
    if (!picking) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') pick(false);
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [picking, pick]);
  useEffect(() => {
    if (!open) return;
    const node = log.current;
    if (node) {
      // Keep the candle header in view when the latest response exceeds the pane.
      const card = node.querySelector<HTMLElement>('article:last-child .rm-candle');
      if (card && card.parentElement && card.parentElement.offsetHeight > node.clientHeight) {
        node.scrollTop += card.getBoundingClientRect().top - node.getBoundingClientRect().top;
      } else node.scrollTop = node.scrollHeight;
    }
  }, [items, open, tab, busy, scope, partial]);
  useEffect(() => {
    if (!open) setCloudPanel(false);
    else setCallNotice('');
  }, [open]);
  useEffect(() => {
    if (!callNotice) return;
    const id = setTimeout(() => setCallNotice(''), 9000);
    return () => clearTimeout(id);
  }, [callNotice]);
  // A journal edit can land while the panel is closed. Rehydrate only when
  // its source really changed, so opening the same draft preserves typing.
  const activeVersion = ctx?.versions.at(-1);
  const planOrigin = JSON.stringify([
    scope,
    activeVersion?.source,
    activeVersion?.id,
    activeVersion?.written,
  ]);
  const editingOrigin = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!open || !ready || !ctx || tab !== 'plan' || editingOrigin.current === planOrigin) return;
    editingOrigin.current = planOrigin;
    reviewEdit.current = false;
    setEdit(ctx.plan ?? blank);
    setChangeReason('');
  }, [open, ready, ctx, tab, planOrigin]);
  const changeTab = (value: string) => {
    if (value !== 'chat') setDiscussion(undefined);
    setCaptured(undefined);
    setCloudPanel(false);
    if (value === 'plan' && tab !== 'plan') editingOrigin.current = undefined;
    setExportText('');
    setTab(value);
    setSettings(false);
    setNotice('');
  };
  const explain = (decision: string) => {
    if (!ctx?.decisionIndex.has(decision)) return;
    setTarget({ decision });
    clearPoint();
    changeTab('chat');
  };
  const forChat = () => {
    if (!ctx) return;
    const question =
      draft.trim() ||
      'Porovnej můj plán a zaznamenaná rozhodnutí. Které tvrzení by šlo otestovat? Uveď, co chybí k závěru.';
    setExportText(
      mentorInstructions +
        '\nČasy jsou unixové sekundy, pásmo ' +
        zone +
        '.\n' +
        (selection && anchor
          ? evidencePrompt(anchor, selection, question, ctx)
          : mentorPrompt(ctx, question)),
    );
  };
  const display = (sec: number, target?: Anchor) => {
    if (cursor !== null && sec <= cursor) {
      focus(sec, target);
      toggle(false);
    }
  };
  const save = async (turn: Turn) => {
    setItems((rows) => [...rows, turn]);
    if (key && memory)
      try {
        await update<Turn[]>(key, (old) => [...(old ?? []), turn]);
      } catch {
        setMemory(false);
      }
  };
  useLayoutEffect(() => {
    if (!sketchSink) return;
    const record: SketchSink = (at, changes) => {
      const batch = changes.map((sketch): Turn => ({
        id: createBacktestNoteId(),
        created: Date.now(),
        time: at,
        symbol,
        sketch,
        text: sketchLabel(sketch),
        reply: '',
        source: 'graf',
        revisits: runtime.maxRevealedTime != null && runtime.maxRevealedTime > at,
      }));
      setItems((rows) => [...rows, ...batch]);
      for (const row of batch) {
        if (!row.revisits && questions && detectMoves(row.sketch!, at, row.created, scope)) setHint(row);
      }
      if (key && (!ready || memory))
        void update<Turn[]>(key, (old) => [...(old ?? []), ...batch]).catch(() => setMemory(false));
    };
    sketchSink.current = record;
    return () => {
      if (sketchSink.current === record) sketchSink.current = null;
    };
  }, [sketchSink, ready, key, memory, symbol, runtime.maxRevealedTime, questions, detectMoves, scope]);
  const rule = edit.rule;
  const badPrice = rule && rulePrice(rule.price) == null;
  const currentFrame = () => {
    const snapshot = readCurrent();
    const latest = snapshot.run;
    const state = latest.runtimeState;
    const at = state.replay.cursorTime;
    if (
      at === null ||
      at < time ||
      latest.id !== run.id ||
      latest.accountId !== run.accountId ||
      latest.executionSymbol !== symbol ||
      state.replay.phase !== 'active'
    )
      return;
    const period = backtestNoteSessionAt(at);
    if (period.day !== day || period.session !== session) return;
    const context = mentorContext(
      at,
      symbol,
      snapshot.bars,
      state.notes ?? [],
      items,
      state.orderEvents?.filter((event) => event.runId === run.id),
      minuteSources,
    );
    return { context, state, bars: snapshot.bars };
  };
  const chatBook = study.access === 'astra' && study.playbook.shareChat;
  const sight = (
    frame: NonNullable<ReturnType<typeof currentFrame>>,
    voiceLimit?: number,
    drawing?: Turn,
    pinned?: Anchor,
    receive?: (canvas: HTMLCanvasElement) => void,
    review?: Parameters<typeof replaySight>[0]['review'],
  ) => {
    return replaySight({
      ctx: frame.context,
      bars: frame.bars,
      zone,
      events: frame.state.orderEvents,
      runId: run.id,
      read: mentorChart?.current,
      horizon: frame.state.maxRevealedTime,
      shareImage,
      imageLimit: voiceLimit,
      receive,
      voice: voiceLimit !== undefined,
      examples: study.includeExamples && study.access !== 'off' ? study.visible : undefined,
      priorStats: chatBook ? priorStats : undefined,
      includePlaybook: chatBook,
      approved: chatBook ? study.playbook.view.method : undefined,
      playbookFor: chatBook ? study.playbook.chatContext : undefined,
      linked: drawing,
      anchor: pinned,
      review,
    });
  };
  const { voice, muted, meter, start, mute, hangUp } = useReplayCall({
    owner,
    scope,
    cursor,
    capture: (limit) => {
      const current = currentFrame();
      if (!current) throw new MentorFailure('Čas nebo session se změnily. Spusť nový hovor.');
      return sight(current, limit);
    },
    save: (row) => {
      void save({
        id: createBacktestNoteId(),
        created: row.created,
        time: row.time,
        symbol,
        source: 'OpenAI · hlas',
        text: row.text,
        reply: row.reply,
        sharedChart: row.image,
        revisits: runtime.maxRevealedTime != null && runtime.maxRevealedTime > row.time,
      });
    },
    end: (reason) => {
      if (reason) {
        setNotice(reason);
        setCallNotice(reason);
      }
    },
    accountChanged: () => {
      study.setAccess('off');
      setCloud(false);
      setCloudPanel(false);
      abort.current?.abort('scope');
    },
  });
  useLayoutEffect(() => {
    interrupt.current = () => {
      abort.current?.abort('scope');
      setDiscussion(undefined);
      setPartial(undefined);
      setCloudPanel(false);
      hangUp('Při návratu v čase hovor skončil. Pro nový kontext spusť nový hovor.');
    };
    return () => {
      interrupt.current = null;
    };
  }, [hangUp, interrupt]);
  const callControls = voice && (
    <CallBar voice={voice} muted={muted} meter={meter} mute={mute} hangUp={hangUp} />
  );
  const showCloud = () => {
    setNotice('');
    setSettings(false);
    setExportText('');
    setCloudPanel(true);
  };
  const cloudButton = (
    <button disabled={!ready || busy || cursor === null} onClick={showCloud}>
      <Sparkles size={15} /> ChatGPT a hlas
    </button>
  );
  const send = async (kind: 'chat' | 'plan' | 'view' | 'recap') => {
    if (!ctx || !ready || busy || (cloud && cursor === null) || (kind === 'plan' && badPrice)) return;
    const drawMode=kind==='chat'&&!target&&!anchor&&drawingCommand(draft);
    if(drawMode&&study.draw){setDraft('');study.draw(undefined,drawMode);return}
    const frame = currentFrame();
    if (cursor !== null && !frame) {
      setNotice('Replay změnil čas nebo session. Zkontroluj graf a zkus to znovu.');
      return;
    }
    const at = frame?.context.time ?? time;
    const latest = frame?.context ?? ctx;
    let nextPlan: BacktestPlanNote | undefined;
    const plan =
      kind === 'plan'
        ? {
            rule: rule ? { ...rule, price: String(rulePrice(rule.price)) } : undefined,
            bias: edit.bias,
            watch: edit.watch.trim(),
            why: edit.why.trim(),
            invalid: edit.invalid.trim(),
          }
        : undefined;
    if (plan && (!plan.watch || !plan.why)) return;
    const replayed =
      reviewing ||
      (frame?.state.maxRevealedTime ?? at) > at ||
      (kind === 'plan' && reviewEdit.current) ||
      (kind === 'chat' && reviewDraft.current);
    const created = Date.now();
    const previous = latest.plan?.bias;
    // Shared plans have exactly one authoritative copy in the journal. Keep
    // unscoped v24 scenarios in the conversation until a bias is chosen.
    if (plan?.bias) {
      if (!frame) return;
      const changed = !!previous && previous !== plan.bias;
      if (changed && !changeReason.trim()) {
        setNotice('Směr se změnil. Doplň důvod změny.');
        return;
      }
      nextPlan = {
        id: createBacktestNoteId(),
        kind: 'plan',
        day,
        session,
        marketTime: at,
        notedAtCursor: at,
        recordedAt: created,
        replayed,
        bias: plan.bias,
        dayType: latest.currentPlan?.dayType ?? 'unknown',
        expectation: plan.watch,
        rationale: plan.why,
        invalidation: plan.invalid,
        previousBias: previous,
        changeReason: changed ? changeReason.trim() : undefined,
        rule: plan.rule,
      };
      onPlan(nextPlan);
    }
    const text = plan
      ? [
          plan.bias && 'Směr · ' + BACKTEST_BIAS_LABELS[plan.bias],
          plan.rule && 'Podmínka · ' + ruleLabel(plan.rule),
          'Sleduji ' + plan.watch,
          'Důvod — ' + plan.why,
          plan.invalid ? 'Neplatí, když ' + plan.invalid : '',
        ]
          .filter(Boolean)
          .join('\n')
      : kind === 'view'
        ? anchor
          ? 'Co vidíš na označené svíčce?'
          : 'Na co by ses díval?'
        : kind === 'recap'
          ? 'Shrň dosavadní session.'
          : draft.trim();
    if (!text) return;
    const id = createBacktestNoteId();
    // A directionless scenario is still a plan. Include that new version in the
    // request immediately and persist the same id with the response below.
    const input =
      plan && frame && !replayed
        ? mentorContext(
            at,
            symbol,
            frame.bars,
            nextPlan ? [...(frame.state.notes ?? []), nextPlan] : (frame.state.notes ?? []),
            nextPlan
              ? items
              : [...items, { id, created, time: at, symbol, plan, text, reply: '', source: 'pravidla' }],
            frame.state.orderEvents?.filter((event) => event.runId === run.id),
            minuteSources,
          )
        : plan
          ? {
              ...latest,
              plan,
              closeNow: plan.rule && frame ? checkClose(plan.rule, frame.bars, at) : undefined,
            }
          : latest;
    const note = kind === 'chat' && target?.decision ? latest.decisionIndex.get(target.decision) : undefined;
    if (kind === 'chat' && target?.decision && (!note || note.written >= created)) {
      setNotice('Rozhodnutí už nelze bezpečně přiřadit. Zruš výběr nebo ho znovu otevři v Plánu.');
      return;
    }
    const result: ReturnType<typeof localView> = note
      ? {
          reference: note.time,
          reply:
            'Vysvětlení patří k rozhodnutí „' +
            note.action +
            '“ v ' +
            clock(note.time) +
            '. Původní zápis i hodnocení plánu zůstávají beze změny.',
        }
      : localView(input, kind, text);
    const drawing = kind === 'chat' ? linked : undefined;
    if (kind === 'chat' && target?.sketch && (!drawing || drawing.created >= created)) {
      setNotice('Změnu kresby nelze bezpečně přiřadit. Otevři ji znovu v záložce Kresby.');
      return;
    }
    const pinned = (kind === 'chat' || kind === 'view') && !drawing && !note ? anchor : undefined;
    const evidence = pinned
      ? candleEvidence(pinned, at, minuteSources ?? { [symbol]: frame?.bars ?? bars })
      : undefined;
    let privateMemory = false;
    if (kind === 'chat' && !drawing && !note && !model && !cloud) {
      const reply =
        study.playbook.ready && localPlaybookReply(study.playbook.viewAt(pinned?.time ?? at), text);
      const recalled = reply ? { reply } : recalledReason(text, study.visible, at, symbol, clock, pinned);
      if (recalled) {
        Object.assign(result, recalled);
        privateMemory = true;
      }
    }
    if (drawing?.sketch) {
      result.reference = drawing.time;
      result.reply =
        'Důvod jsem spojil se změnou „' +
        drawing.text +
        '“ v ' +
        clock(drawing.time) +
        '. ' +
        (drawing.revisits
          ? 'Zápis zůstane u opakovaného průchodu.'
          : sketchPlan(drawing, latest.versions).text + '. Důvod eviduji jako dodatečné vysvětlení.');
    }
    if (pinned && evidence) {
      if (!privateMemory) result.reply = evidenceReply(evidence);
      result.reference = pinned.time;
    }
    const turn: Turn = {
      anchor: pinned,
      evidence,
      priorPlan: pinned ? planBeforeOpen(pinned, latest) : undefined,
      aboutSketch: drawing?.id,
      aboutDecision: note?.decisionKey,
      id,
      created,
      time: at,
      symbol,
      text,
      plan: nextPlan ? undefined : plan,
      chart: pinned ? undefined : input.frames[0].bar,
      source: 'pravidla',
      privateMemory,
      ...result,
      links: drawing || pinned || privateMemory ? undefined : result.links,
      asksDecision: pinned || drawing || privateMemory ? undefined : result.asksDecision,
      revisits: replayed || !!drawing?.revisits,
    };
    setNotice(turn.revisits && !reviewing ? 'Zápis z opakování najdeš v Plánu pod Po návratu.' : '');
    setBusy(true);
    setTab('chat');
    setSettings(false);
    if (kind === 'view' && pinned && !draft.trim()) clearPoint();
    const clearDraft = () => {
      if (kind !== 'chat') return;
      reviewDraft.current = false;
      setDraft('');
      setAbout(undefined);
      clearPoint();
    };
    // Structured explanations and retrospective edits stay local for both providers.
    const localOnly = !!note || !!drawing?.revisits || (!!turn.revisits && !!plan);
    if (!cloud || localOnly) clearDraft();
    try {
      if (cloud && frame && !localOnly) {
        const controller = new AbortController();
        abort.current = controller;
        const timer = window.setTimeout(() => controller.abort('timeout'), 58000);
        const question = plan
          ? 'Právě jsem uložil novou verzi plánu. Porovnej ji s předchozí a s grafem.\n' + text
          : text;
        setPartial({ question: text, reply: '' });
        try {
          const view = sight({ ...frame, context: input }, undefined, drawing, pinned, undefined, {
            question: kind === 'chat' ? text : '',
            selected: evidence,
            localAnswer: result.reply.startsWith('Zapsáno k času Replaye') ? undefined : result.reply,
          });
          turn.privateMemory = study.includeExamples || chatBook;
          if (view.lastClose !== turn.chart?.close) turn.chart = undefined;
          turn.reply = await askChatGPT(owner, question, view, controller.signal, (reply) => {
            if (!controller.signal.aborted) setPartial({ question: text, reply });
          });
          if (controller.signal.aborted) return;
          turn.sharedChart = !!view.image;
          turn.source = 'ChatGPT';
          turn.reference = pinned?.time ?? turn.reference;
          if (view.reason) setNotice(view.reason);
          clearDraft();
        } catch (reason) {
          const cause = controller.signal.reason;
          if (plan && cause !== 'scope') {
            turn.privateMemory = false;
            await save(turn);
          }
          if (cause !== 'scope')
            setNotice(
              (plan ? 'Plán je uložený. ' : '') +
                (cause === 'timeout'
                  ? 'Vypršel čas pro odpověď.'
                  : cause === 'cancel'
                    ? 'Odpověď zastavena.'
                    : cloudError(reason)),
            );
          return;
        } finally {
          window.clearTimeout(timer);
          abort.current = null;
          setPartial(undefined);
        }
      } else if (model && !localOnly) {
        // Keep the factual chart link attached even when a model writes the commentary.
        const dataReference = turn.reference;
        const controller = new AbortController();
        abort.current = controller;
        const timer = window.setTimeout(() => controller.abort(), 60000);
        try {
          turn.reply = await askLocal(
            model,
            pinned && evidence
              ? evidencePrompt(pinned, evidence, text, latest)
              : mentorPrompt(
                  input,
                  drawing?.sketch
                    ? JSON.stringify({
                        sketch: observedSketch(drawing.sketch, drawing.time),
                        time: drawing.time,
                        planAtEdit: sketchPlan(drawing, latest.versions),
                        question: text,
                      })
                    : text,
                  pinned,
                ),
            controller.signal,
          );
          turn.source = 'lokální model';
          turn.reference = pinned?.time ?? dataReference;
        } catch {
          if (controller.signal.reason === 'scope') return;
          setNotice('Model neodpověděl. Použil jsem místní pravidla.');
        } finally {
          window.clearTimeout(timer);
          abort.current = null;
        }
      }
      await save(turn);
    } finally {
      setBusy(false);
    }
  };
  const detect = async () => {
    setNotice('');
    setBusy(true);
    const controller = new AbortController();
    abort.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 5000);
    try {
      const names = await installedModels(controller.signal);
      setModels(names);
      if (!names.length) setNotice('Žádný stažený model.');
    } catch {
      setNotice('Ollama není dostupná. Ověř místní běh a přístup aplikace k localhostu.');
    } finally {
      window.clearTimeout(timer);
      abort.current = null;
      setBusy(false);
    }
  };
  const icon = <AudioLines size={22} aria-hidden="true" />;
  const panel = ctx && (
    <section
      aria-label="Mentor Replaye"
      className={'rm-panel ' + (dark ? 'rm-dark' : '')}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') toggle(false);
      }}
    >
      <header>
        <span className="rm-orb">{icon}</span>
        <div className="min-w-0 flex-1">
          <strong>Mentor · {symbol}</strong>
          <small>
            {ctx.session === 'ny' ? 'NY' : 'LON'} · {clock(time).slice(0, 5)} ·{' '}
            {cloud ? 'ChatGPT' : model ? 'Ollama' : 'Pravidla'}
          </small>
        </div>
        <button
          aria-pressed={tab === 'playbook' && !settings && !cloudPanel && !exportText}
          aria-label="Otevřít Playbook"
          title="Playbook"
          disabled={busy || cursor === null}
          onClick={() =>
            changeTab(tab === 'playbook' && !settings && !cloudPanel && !exportText ? 'study' : 'playbook')
          }
        >
          <BookOpen size={17} />
        </button>
        <button
          disabled={!ready || busy || cursor === null}
          aria-label="ChatGPT a hlas"
          title="ChatGPT a hlas"
          aria-pressed={cloudPanel}
          onClick={() => (cloudPanel ? setCloudPanel(false) : showCloud())}
        >
          <Mic size={17} />
        </button>
        <button
          aria-label="Nastavit model"
          aria-pressed={settings}
          onClick={() => {
            setCloudPanel(false);
            setExportText('');
            setSettings((v) => !v);
          }}
        >
          <Settings2 size={17} />
        </button>
        <button aria-label="Sbalit mentora" onClick={() => toggle(false)}>
          <ChevronDown size={18} />
        </button>
      </header>
      {callControls}
      {notice && (
        <p role="status" className="rm-notice">
          {notice}
        </p>
      )}
      {cloudPanel ? (
        <ReplayCloudPanel
          owner={owner}
          onPlanAccess={study.setAccess}
          examples={study.includeExamples}
          setExamples={study.setIncludeExamples}
          playbook={study.playbook}
          backLabel={
            tab === 'study'
              ? 'Zpět k rozboru vstupu'
              : tab === 'playbook'
                ? 'Zpět do Playbooku'
                : 'Zpět do chatu'
          }
          clock={clock}
          chat={cloud}
          inCall={!!voice}
          share={shareImage}
          setShare={(value) => {
            setShareImage(value);
            if (!value) study.allowImage(false);
          }}
          capture={(receive) => {
            const current = currentFrame();
            return current && sight(current, undefined, linked, anchor, receive);
          }}
          close={() => changeTab(tab === 'study' || tab === 'playbook' ? tab : 'chat')}
          setChat={(value, stay) => {
            setCloud(value);
            setModel('');
            if (!stay) changeTab('chat');
          }}
          call={() => {
            setHint(undefined);
            changeTab('chat');
            start();
            toggle(false);
          }}
        />
      ) : exportText ? (
        <div className="rm-settings">
          <strong>Podklady pro ChatGPT</strong>
          <p>
            Zkontroluj text a vynech, co nechceš sdílet. Kopírování nic neodesílá. Vlož text do chatu dle
            svého výběru.
          </p>
          <textarea
            rows={7}
            aria-label="Podklady pro ChatGPT"
            value={exportText}
            onChange={(event) => setExportText(event.target.value)}
          />
          <button
            className="rm-primary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(exportText);
                setNotice('Zkopírováno.');
              } catch {
                setNotice('Označ a zkopíruj text ručně.');
              }
            }}
          >
            Kopírovat
          </button>
          <button
            onClick={() => {
              setExportText('');
              setNotice('');
            }}
          >
            Zpět
          </button>
        </div>
      ) : settings ? (
        <div className="rm-settings">
          <strong>Odpovědi mentora</strong>
          {cloudButton}
          {glass && (
            <label>
              Otevření Liquid Glass
              <select
                value={motion}
                onChange={(event) => {
                  const next = event.target.value as MentorMotion;
                  setMotion(next);
                  try {
                    localStorage.setItem(motionKey, next);
                  } catch {
                    /* Use in-memory preference. */
                  }
                }}
              >
                {Object.entries(motions).map(([v, name]) => (
                  <option key={v} value={v}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            <input
              type="checkbox"
              checked={questions}
              onChange={(e) => {
                setQuestions(e.target.checked);
                setHint(undefined);
              }}
            />{' '}
            Ptát se při třech posunech stejné kresby za 20 sekund
          </label>
          {!cloud && supportsLocalModels && (
            <>
              <p>
                Pravidla fungují bez připojení. Výběrem modelu povolíš odesílání dotazů, plánu, svíček a části
                historie místní službě Ollama na 127.0.0.1. Použij pouze vlastní offline model.
              </p>
              <button disabled={busy} onClick={detect}>
                Najít místní modely
              </button>
              <select
                aria-label="Model mentora"
                value={model}
                disabled={busy}
                onChange={(e) => setModel(e.target.value)}
              >
                <option value="">Pouze pravidla</option>
                {models.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </>
          )}
          <p>
            Historie zůstává v tomto prohlížeči. Změny plánu se ukládají jako nové verze. Čas odpovídá Replayi
            v pásmu {zone}.
          </p>
          <button disabled={!ready || busy} onClick={forChat}>
            Připravit podklady pro ChatGPT
          </button>
          <button onClick={() => setSettings(false)}>Hotovo</button>
        </div>
      ) : (
        <>
          {tab === 'playbook' ? null : glass ? (
            <GlassTabs aria-label="Mentor" size="sm" options={tabs} value={tab} onValueChange={changeTab} />
          ) : (
            <nav>
              {tabs.map((t) => (
                <button key={t.value} aria-pressed={tab === t.value} onClick={() => changeTab(t.value)}>
                  {t.label}
                </button>
              ))}
            </nav>
          )}
          {!ready ? (
            <p>Načítám zápisy…</p>
          ) : tab === 'playbook' ? (
            <PlaybookPanel
              book={study.playbook}
              active={cursor !== null}
              access={study.access}
              clock={clock}
              zone={zone}
              study={() => changeTab('study')}
              chat={() => changeTab('chat')}
              connect={showCloud}
            />
          ) : tab === 'study' ? (
            <StudyPanel
              book={study}
              locate={display}
              observed={captured}
              side={studySide}
              setSide={setStudySide}
              point={captured?.anchor ?? anchor}
              dark={dark}
              clock={clock}
              clearPoint={() => {
                setCaptured(undefined);
                clearPoint();
              }}
              choosePoint={() => {
                setCaptured(undefined);
                setAbout(undefined);
                pick(true);
              }}
              close={() => toggle(false)}
              connect={showCloud}
              openPlaybook={() => changeTab('playbook')}
              share={shareImage}
            />
          ) : tab === 'plan' ? (
            <form
              key={scope}
              className="rm-settings"
              onSubmit={(e) => {
                e.preventDefault();
                void send('plan');
              }}
            >
              {ctx.nyPrep && (
                <details className="rm-review">
                  <summary>{ctx.nyPrep.pending ? 'Příprava do 9.30 NY' : 'Plán před 9.30 NY'}</summary>
                  <article className="rm-change">
                    <div className="rm-differences">{ctx.nyPrep.text}</div>
                    {ctx.nyPrep.changes && <div className="rm-differences">{ctx.nyPrep.changes}</div>}
                    {ctx.nyPrep.time != null && (
                      <button
                        type="button"
                        disabled={cursor === null}
                        onClick={() => display(ctx.nyPrep!.time!)}
                      >
                        Ukázat přípravu · {clock(ctx.nyPrep.time)}
                      </button>
                    )}
                    {(ctx.nyPrep.entries || ctx.nyPrep.skips) && (
                      <>
                        <p>Rozhodnutí od 9.30 NY</p>
                        {ctx.nyPrep.entries && <div className="rm-differences">{ctx.nyPrep.entries}</div>}
                        {ctx.nyPrep.skips && <div className="rm-differences">{ctx.nyPrep.skips}</div>}
                        {ctx.nyPrep.ruleSummary && (
                          <details className="rm-review">
                            <summary>Změny potvrzení oproti přípravě</summary>
                            <div className="rm-differences">{ctx.nyPrep.ruleSummary}</div>
                          </details>
                        )}
                      </>
                    )}
                  </article>
                </details>
              )}
              {ctx.archive.versions.length +
                ctx.archive.decisions.length +
                ctx.archive.turns.length +
                ctx.archive.sketches.length >
                0 && (
                <details className="rm-review">
                  <summary>Po návratu · mimo první průchod</summary>
                  {ctx.archive.versions
                    .slice()
                    .reverse()
                    .map((v, i) => (
                      <article key={i} className="rm-change">
                        <small>
                          {v.source} · {clock(v.time)}
                        </small>
                        <strong>{v.plan.watch}</strong>
                        <div className="rm-differences">{versionContrast(ctx.versions, v)}</div>
                        <details>
                          <summary>Celý zápis</summary>
                          {v.bias && <p>{BACKTEST_BIAS_LABELS[v.bias]}</p>}
                          {v.plan.why && <p>{v.plan.why}</p>}
                          {v.plan.invalid && <p>Neplatí, když {v.plan.invalid}</p>}
                          {v.plan.rule && <p>{ruleLabel(v.plan.rule)}</p>}
                        </details>
                        <button type="button" disabled={cursor === null} onClick={() => display(v.time)}>
                          Ukázat v grafu
                        </button>
                      </article>
                    ))}
                  {ctx.archive.decisions.map((row, i) => (
                    <article key={'d' + i} className="rm-change">
                      <small>{clock(row.time)}</small>
                      <strong>{row.action}</strong>
                      <p>{row.reason}</p>
                    </article>
                  ))}
                  {ctx.archive.sketches.map((t) => (
                    <article key={t.id} className="rm-change">
                      <small>
                        {clock(t.time)} · {t.sketch!.market}
                      </small>
                      <strong>{t.text}</strong>
                      <p>{sketchDetail(t.sketch!)}</p>
                      {ctx.archive.turns
                        .filter((r) => r.aboutSketch === t.id)
                        .map((r) => (
                          <p key={r.id}>
                            „{r.text}“ · {clock(r.time)}
                          </p>
                        ))}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setAbout(t.id);
                          clearPoint();
                          changeTab('chat');
                        }}
                      >
                        Doplnit důvod
                      </button>
                      <button
                        type="button"
                        disabled={cursor === null}
                        onClick={() => {
                          const target = sketchAnchor(t.sketch!, t.time);
                          display(target?.time ?? t.time, target);
                        }}
                      >
                        Ukázat kresbu
                      </button>
                    </article>
                  ))}
                  {ctx.archive.turns
                    .filter(
                      (t) =>
                        !t.plan &&
                        !(t.aboutSketch && ctx.archive.sketches.some((s) => s.id === t.aboutSketch)),
                    )
                    .map((t) => (
                      <article key={t.id} className="rm-change">
                        <small>
                          {clock(t.time)} · {t.source}
                        </small>
                        {t.aboutDecision && t.reference != null && (
                          <small>
                            Rozhodnutí · {clock(t.reference)} ·{' '}
                            {ctx.decisionIndex.get(t.aboutDecision)?.action}
                          </small>
                        )}
                        {t.aboutSketch && <small>{findSketch(t.aboutSketch)?.text}</small>}
                        <strong>{t.text}</strong>
                        <p>{t.reply}</p>
                        <button
                          type="button"
                          disabled={cursor === null}
                          onClick={() =>
                            display(
                              t.anchor?.time ?? (t.aboutDecision ? t.reference : undefined) ?? t.time,
                              t.anchor,
                            )
                          }
                        >
                          Ukázat v grafu
                        </button>
                      </article>
                    ))}
                </details>
              )}
              {ctx.counts.skips > 0 && (
                <details className="rm-review">
                  <summary>Nevzaté · dalších 15 minut</summary>
                  {ctx.study.cases.length > 0 && (
                    <div className="rm-reasons">
                      <label>
                        Porovnat vynechané obchody
                        <select
                          value={showTurn || showJoint ? reasonFilter : (selectedTag ?? '')}
                          onChange={(event) => {
                            setReasonFilter(event.target.value);
                            setStudyLimit(20);
                          }}
                        >
                          <option value="">Všechny obchody</option>
                          <option value="joint">Směr i close podle plánu</option>
                          <option value="turn">Změna směru plánu</option>
                          {!!ctx.study.reasons.length && (
                            <optgroup label="Důvod vynechání">
                              {ctx.study.reasons.map((tag) => (
                                <option key={tag}>{tag}</option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                      </label>
                      {studyReport &&
                        (glass ? (
                          <GlassTabs
                            aria-label="Cíl srovnání"
                            size="sm"
                            options={riskTargets}
                            value={targetR}
                            onValueChange={setTargetR}
                          />
                        ) : (
                          <nav aria-label="Cíl srovnání">
                            {riskTargets.map((item) => (
                              <button
                                type="button"
                                key={item.value}
                                aria-pressed={targetR === item.value}
                                onClick={() => setTargetR(item.value)}
                              >
                                {item.label}
                              </button>
                            ))}
                          </nav>
                        ))}
                    </div>
                  )}
                  {studyReport ? (
                    <article className="rm-change rm-study">
                      <strong>{targetR}R před původním SL do 15 minut od close</strong>
                      {studyReport.groups.map((group) => (
                        <div key={group.title}>
                          <div className="rm-score">
                            <span>{group.title}</span>
                            <strong>{group.known ? group.hits + ' / ' + group.known : '—'}</strong>
                          </div>
                          <div className="rm-track" aria-hidden="true">
                            <div
                              style={{ width: (group.known ? (group.hits / group.known) * 100 : 0) + '%' }}
                            />
                          </div>
                          <small>
                            {[
                              group.stops && 'SL dřív ' + group.stops + '×',
                              group.timeout && 'bez zásahu ' + group.timeout + '×',
                              group.waiting && 'čeká ' + group.waiting + '×',
                              group.unknown && 'nejisté ' + group.unknown + '×',
                              group.excluded && 'vyřazeno ' + group.excluded + '×',
                              !group.total &&
                                (showTurn || showJoint ? 'Žádný případ' : 'Žádný další označený obchod'),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </small>
                        </div>
                      ))}
                      <div>{studyReport.direction}</div>
                      <small>Zásahy / vyhodnotitelné případy. {studyReport.caveat}</small>
                    </article>
                  ) : (
                    <article className="rm-change">
                      <div className="rm-differences">{ctx.study.summary()}</div>
                      <div>
                        Počítám od další minutové svíčky. Při nejasném pořadí cíle a SL výsledek vynechám.
                      </div>
                    </article>
                  )}
                  {studyRows.length > studyLimit && (
                    <small>
                      Zobrazeno {studyLimit} z {studyRows.length} záznamů
                    </small>
                  )}
                  {studyRows.slice(0, studyLimit).map(({ row, data, reasons, turn }, i) => {
                    return (
                      data && (
                        <article key={row.id + '-' + i} className="rm-change">
                          <strong>
                            {clock(row.time)} · {row.action}
                          </strong>
                          {showJoint && <div className="rm-differences">{jointCheck(row).text}</div>}
                          {showTurn && turn && <div>{turn}</div>}
                          {reasons.length > 0 && <div>{reasons.join(' · ')}</div>}
                          <div className="rm-differences">
                            {windowText(data, studyReport ? Number(targetR) : undefined)}
                          </div>
                          <div className="rm-quick">
                            <button
                              type="button"
                              onClick={() => display(row.time)}
                              disabled={cursor === null}
                            >
                              Rozhodnutí
                            </button>
                            {(showTurn || showJoint) && row.originalTime != null && row.planTime != null && (
                              <>
                                <button
                                  type="button"
                                  disabled={cursor === null}
                                  onClick={() => display(row.originalTime!)}
                                >
                                  První plán · {clock(row.originalTime)}
                                </button>
                                <button
                                  type="button"
                                  disabled={cursor === null}
                                  onClick={() => display(row.planTime!)}
                                >
                                  Tehdejší plán · {clock(row.planTime)}
                                </button>
                              </>
                            )}
                            {data.results.map(
                              (item) =>
                                item.time != null &&
                                (!studyReport || item.r === Number(targetR)) && (
                                  <button
                                    key={item.r}
                                    type="button"
                                    disabled={cursor === null}
                                    onClick={() =>
                                      display(
                                        item.time!,
                                        item.state === 'hit'
                                          ? { time: item.time!, frame: '1m', symbol, price: item.price }
                                          : undefined,
                                      )
                                    }
                                  >
                                    {item.r}R ·{' '}
                                    {item.state === 'hit' ? 'cíl' : item.state === 'stop' ? 'SL' : 'obojí'} ·{' '}
                                    {clock(item.time)}
                                  </button>
                                ),
                            )}
                          </div>
                        </article>
                      )
                    );
                  })}
                  {studyRows.length > studyLimit && (
                    <div className="rm-quick">
                      <button type="button" onClick={() => setStudyLimit((limit) => limit + 20)}>
                        Starší vynechání · zbývá {studyRows.length - studyLimit}
                      </button>
                    </div>
                  )}
                </details>
              )}
              {ctx.firstComparisons.length > 1 && (
                <PairReview
                  compare={ctx.comparePair}
                  clock={clock}
                  display={display}
                  disabled={cursor === null}
                />
              )}
              {ctx.firstComparisons.length > 0 && (
                <details className="rm-review">
                  <summary>
                    Plán a rozhodnutí ·{' '}
                    {filtered
                      ? 'vybráno ' + filtered.length
                      : ctx.firstComparisons.length === 20
                        ? 'posledních 20'
                        : ctx.firstComparisons.length}
                  </summary>
                  {jointOptions.length > 0 && (
                    <article className="rm-change">
                      <strong>Směr i close současně</strong>
                      <div className="rm-differences">{jointText(ctx.joint)}</div>
                      <p>Obě podmínky u stejného rozhodnutí. Celý setup tím nehodnotím.</p>
                      <div className="rm-reasons">
                        <label>
                          Najít v celé session
                          <select
                            value={jointFilter}
                            onChange={(event) => {
                              setJointFilter(event.target.value as JointGroup | '');
                              setJointLimit(20);
                            }}
                          >
                            <option value="">Poslední rozhodnutí</option>
                            {jointOptions.map(({ group, count }) => (
                              <option key={group} value={group}>
                                {jointLabels[group]} · {count}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </article>
                  )}
                  {!filtered && (ctx.directions.entries.total > 0 || ctx.directions.skips.total > 0) && (
                    <article className="rm-change">
                      <strong>Shoda směru za celou session</strong>
                      <div className="rm-differences">{directionText(ctx.directions)}</div>
                    </article>
                  )}
                  {!filtered && ruleSummary && (
                    <article className="rm-change">
                      <strong>Změny podmínky pro close</strong>
                      <div className="rm-differences">{ruleSummary}</div>
                    </article>
                  )}
                  {filtered?.length === 0 && <p>Tomuto filtru už neodpovídá žádné rozhodnutí.</p>}
                  {decisionRows.map((row, i) => (
                    <article key={row.decisionKey ?? row.id + '-' + i} className="rm-change">
                      <small>{clock(row.time)}</small>
                      <strong>{row.action}</strong>
                      {row.kind === 'entry' &&
                        (row.submittedPrice == null ? (
                          <small>Cena při zadání není doložená.</small>
                        ) : (
                          <div className="rm-quick">
                            <button
                              type="button"
                              disabled={cursor === null}
                              onClick={() =>
                                display(row.time, {
                                  time: row.time,
                                  price: row.submittedPrice!,
                                  frame: '1m',
                                  symbol,
                                })
                              }
                            >
                              Ukázat cenu při zadání · {row.submittedPrice}
                            </button>
                          </div>
                        ))}
                      <p>{row.reason || 'Bez zapsaného důvodu'}</p>
                      <div className="rm-differences">{jointCheck(row).text}</div>
                      <div className="rm-differences">{row.summary}</div>
                      <DecisionTrail
                        versions={ctx.versions}
                        row={row}
                        clock={clock}
                        display={display}
                        disabled={cursor === null}
                        symbol={symbol}
                      />
                      {row.decisionKey && (
                        <DecisionMarks
                          read={ctx.marksBefore}
                          row={row}
                          clock={clock}
                          display={display}
                          disabled={cursor === null}
                        />
                      )}
                      {row.preparation && (
                        <details className="rm-review">
                          <summary>Porovnat s přípravou · {clock(row.preparation.time)}</summary>
                          <div className="rm-differences">{row.preparation.text}</div>
                          <div className="rm-quick">
                            <button
                              type="button"
                              disabled={cursor === null}
                              onClick={() => display(row.preparation!.time)}
                            >
                              Příprava v grafu
                            </button>
                            {[
                              row.preparation.close,
                              row.preparation.confirmation?.change
                                ? row.preparation.confirmation.current
                                : undefined,
                            ].map(
                              (check, index) =>
                                check?.time != null && (
                                  <button
                                    key={index}
                                    type="button"
                                    disabled={cursor === null}
                                    onClick={() =>
                                      display(check.time!, {
                                        time: check.time!,
                                        price: check.close!,
                                        frame: check.frame!,
                                        symbol,
                                      })
                                    }
                                  >
                                    {index ? 'Při rozhodnutí' : 'Příprava'} · {check.frame} · {check.close}
                                  </button>
                                ),
                            )}
                          </div>
                        </details>
                      )}
                      {row.decisionKey &&
                        ctx.explanations.get(row.decisionKey)?.map((item) => (
                          <p key={item.id}>
                            <small>Doplněno v {clock(item.time)}</small>„{item.text}“
                          </p>
                        ))}
                      <div className="rm-quick">
                        {[row.confirmation?.original, row.confirmation?.current].map(
                          (check, i) =>
                            check &&
                            check.time != null && (
                              <button
                                key={i}
                                type="button"
                                disabled={cursor === null}
                                onClick={() =>
                                  display(check.time!, {
                                    time: check.time!,
                                    price: check.close!,
                                    symbol,
                                    frame: check.frame!,
                                  })
                                }
                              >
                                {i === 0 ? 'Původní pravidlo' : 'Close'} · {clock(check.time)}
                              </button>
                            ),
                        )}
                        {row.originalTime != null && row.originalTime !== row.planTime && (
                          <button
                            type="button"
                            disabled={cursor === null}
                            onClick={() => display(row.originalTime!)}
                          >
                            Původní · {clock(row.originalTime)}
                          </button>
                        )}
                        {row.planTime != null && (
                          <button
                            type="button"
                            disabled={cursor === null}
                            onClick={() => display(row.planTime!)}
                          >
                            Plán · {clock(row.planTime)}
                          </button>
                        )}
                        {row.decisionKey && (
                          <button type="button" disabled={busy} onClick={() => explain(row.decisionKey!)}>
                            Doplnit vysvětlení
                          </button>
                        )}
                        <button type="button" disabled={cursor === null} onClick={() => display(row.time)}>
                          Ukázat rozhodnutí
                        </button>
                      </div>
                    </article>
                  ))}
                  {filtered && filtered.length > decisionRows.length && (
                    <div className="rm-quick">
                      <button type="button" onClick={() => setJointLimit((limit) => limit + 20)}>
                        Další rozhodnutí · zbývá {filtered.length - decisionRows.length}
                      </button>
                    </div>
                  )}
                </details>
              )}
              {ctx.versions.length > 0 && (
                <details className="rm-review">
                  <summary>Verze plánu · {ctx.versions.length}</summary>
                  {ctx.versions
                    .slice()
                    .reverse()
                    .map((v, i) => (
                      <article key={v.time + '-' + v.written + '-' + i} className="rm-change">
                        <small>
                          v{ctx.versions.length - i} · {v.source} · {clock(v.time)}
                          {v.bias && ' · ' + BACKTEST_BIAS_LABELS[v.bias]}
                          {v.replayed && ' · opakování'}
                        </small>
                        <strong>{v.plan.watch}</strong>
                        {v.plan.rule && <p>{ruleLabel(v.plan.rule)}</p>}
                        {v.plan.why && <p>{v.plan.why}</p>}
                        {v.plan.changeReason && v.plan.changeReason !== v.plan.why && (
                          <p>Změna směru · {v.plan.changeReason}</p>
                        )}
                        {v.plan.invalid && <div>Neplatí, když {v.plan.invalid}</div>}
                        <button type="button" disabled={cursor === null} onClick={() => display(v.time)}>
                          Ukázat v grafu
                        </button>
                      </article>
                    ))}
                </details>
              )}
              <div role="group" aria-label="Směr plánu">
                <small>Směr · {session === 'ny' ? 'Plán NY' : 'Plán LON'}</small>
                <div className="rm-quick rm-bias">
                  {([undefined, 'long', 'short', 'neutral'] as const).map((bias) => (
                    <button
                      key={bias ?? 'none'}
                      type="button"
                      aria-pressed={edit.bias === bias}
                      onClick={() => updateEdit({ ...edit, bias })}
                    >
                      {bias ? BACKTEST_BIAS_LABELS[bias] : 'Neurčen'}
                    </button>
                  ))}
                </div>
              </div>
              {flipped && (
                <label>
                  Proč měníš směr?
                  <textarea
                    required
                    rows={2}
                    maxLength={700}
                    value={changeReason}
                    onChange={(e) => {
                      reviewEdit.current ||= reviewing;
                      setChangeReason(e.target.value);
                    }}
                  />
                </label>
              )}
              <div className="rm-rule">
                <button
                  type="button"
                  aria-expanded={!!rule}
                  onClick={() =>
                    updateEdit({
                      ...edit,
                      rule: rule ? undefined : { minutes: 2, relation: 'above', price: '' },
                    })
                  }
                >
                  {rule ? 'Odebrat podmínku' : '＋ Podmínka pro close'}
                </button>
                {rule && (
                  <>
                    <small>Poslední uzavřená svíčka při rozhodnutí</small>
                    <div className="rm-quick rm-bias">
                      {closeFrames.map((minutes) => (
                        <button
                          type="button"
                          key={minutes}
                          aria-pressed={minutes === rule.minutes}
                          onClick={() => updateEdit({ ...edit, rule: { ...rule, minutes } })}
                        >
                          {minutes}m
                        </button>
                      ))}
                    </div>
                    <div className="rm-quick rm-bias">
                      {(['above', 'below'] as const).map((relation) => (
                        <button
                          type="button"
                          key={relation}
                          aria-pressed={relation === rule.relation}
                          onClick={() => updateEdit({ ...edit, rule: { ...rule, relation } })}
                        >
                          {relation === 'above' ? 'Nad' : 'Pod'}
                        </button>
                      ))}
                      <input
                        aria-label="Cena pro close"
                        placeholder="Cena"
                        inputMode="decimal"
                        maxLength={11}
                        value={rule.price}
                        onChange={(e) => updateEdit({ ...edit, rule: { ...rule, price: e.target.value } })}
                      />
                    </div>
                    <small aria-live="polite">
                      {badPrice
                        ? 'Zadej cenu po 0,25 bodu.'
                        : cursor === null
                          ? 'Vyhodnotím po spuštění Replaye.'
                          : 'Teď · ' + checkClose(rule, bars, time).text}
                    </small>
                  </>
                )}
              </div>
              {(['watch', 'why', 'invalid'] as const).map((field, i) => (
                <label key={field}>
                  {['Co dnes sleduješ?', 'Proč právě tohle?', 'Co by plán vyvrátilo?'][i]}
                  <textarea
                    required={i < 2}
                    rows={2}
                    maxLength={700}
                    value={edit[field]}
                    onChange={(e) => updateEdit({ ...edit, [field]: e.target.value })}
                    placeholder={
                      ['Návrat pod včerejší high', 'Čekám na výběr likvidity', 'Dvě uzavření nad úrovní'][i]
                    }
                  />
                </label>
              ))}
              <small>
                {reviewing || reviewEdit.current
                  ? 'Zůstane odděleně v sekci Po návratu.'
                  : edit.bias
                    ? 'Plán se uloží do deníku této session. Chat zůstane v tomto prohlížeči.'
                    : 'Bez určeného směru zůstane scénář jen v chatu. Zvol směr pro zápis do deníku.'}
              </small>
              <button
                className="rm-primary"
                disabled={
                  busy ||
                  badPrice ||
                  (!!edit.bias && cursor === null) ||
                  (flipped && !changeReason.trim()) ||
                  !edit.watch.trim() ||
                  !edit.why.trim()
                }
              >
                {reviewing || reviewEdit.current
                  ? 'Uložit plán z opakování'
                  : ctx.plan && !ctx.currentPlan && edit.bias
                    ? 'Uložit do deníku'
                    : ctx.plan
                      ? 'Uložit novou verzi'
                      : 'Uložit plán'}
              </button>
            </form>
          ) : tab === 'draw' ? (
            <div className="rm-settings">
              {ctx.archive.sketches.length > 0 && (
                <button onClick={() => changeTab('plan')}>
                  Kresby z opakování · {ctx.archive.sketches.length} · Po návratu
                </button>
              )}
              <strong>Historie kreseb · {ctx.sketches.length}</strong>
              <p>Čas odpovídá uložení změny v Replayi. Důvod můžeš doplnit k jednotlivým krokům.</p>
              {!ctx.sketches.length && (
                <p>Zatím tu není žádná změna. Nakresli třeba trendovku a znovu otevři mentora.</p>
              )}
              {ctx.sketches
                .slice()
                .reverse()
                .map((t) => {
                  const s = t.sketch!;
                  const target = sketchAnchor(s, t.time);
                  const reasons = ctx.sketchNotes.get(t.id) ?? [];
                  const atEdit = sketchPlan(t, ctx.versions);
                  return (
                    <article className="rm-change" key={t.id}>
                      <small>
                        {clock(t.time)} · {s.market} · {s.frame}
                        {t.revisits ? ' · opakování' : ''}
                      </small>
                      <strong>{t.text}</strong>
                      <p>{sketchDetail(s)}</p>
                      <p>{atEdit.text}</p>
                      {reasons.map((r) => (
                        <p key={r.id}>
                          Doplněno {clock(r.time)} · „{r.text}“
                        </p>
                      ))}
                      <div className="rm-quick">
                        <button
                          disabled={cursor === null}
                          onClick={() => display(target?.time ?? t.time, target)}
                        >
                          V grafu
                        </button>
                        {atEdit.time != null && (
                          <button disabled={cursor === null} onClick={() => display(atEdit.time!)}>
                            Plán · {clock(atEdit.time)}
                          </button>
                        )}
                        <button
                          disabled={busy}
                          onClick={() => {
                            setAbout(t.id);
                            clearPoint();
                            changeTab('chat');
                          }}
                        >
                          Doplnit důvod
                        </button>
                      </div>
                    </article>
                  );
                })}
            </div>
          ) : tab === 'data' ? (
            <div className="rm-settings">
              {ctx.candleReviews.length > 0 && (
                <details className="rm-review">
                  <summary>Od označení po close · {ctx.candleReviews.length}</summary>
                  {ctx.candleReviews
                    .slice()
                    .reverse()
                    .map((row) => (
                      <article className="rm-change" key={row.id}>
                        <small>
                          {row.anchor.symbol} · {row.anchor.frame} · {clock(row.anchor.time)}
                        </small>
                        <p>„{row.text}“</p>
                        <div>
                          Při zápisu {clock(row.time)} · {row.progress}
                        </div>
                        <strong>Průběžná cena {row.initial}</strong>
                        <div>{row.result}</div>
                        {row.status === 'closed' && row.verdict && <p>{row.verdict}</p>}
                        <div className="rm-quick">
                          <button onClick={() => display(row.anchor.time, row.anchor)}>Značka</button>
                          {row.status === 'closed' && (
                            <>
                              <button
                                onClick={() => display(row.anchor.time, { ...row.anchor, price: row.close })}
                              >
                                Close
                              </button>
                              {row.planTime != null && (
                                <button onClick={() => display(row.planTime!)}>
                                  Plán · {clock(row.planTime)}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </article>
                    ))}
                </details>
              )}
              <strong>Poslední celé svíčky</strong>
              {ctx.frames.map(({ minutes, bar }) => (
                <button
                  className="rm-frame"
                  key={minutes}
                  disabled={!bar}
                  onClick={() =>
                    bar &&
                    display(bar.time, {
                      symbol,
                      frame: minutes === 60 ? '1h' : minutes + 'm',
                      time: bar.time,
                      price: bar.close,
                    })
                  }
                >
                  <span>
                    {minutes}m · {bar ? clock(bar.time) : 'chybí data'}
                    <small>{bar && barText(bar)}</small>
                  </span>
                  {bar && <LocateFixed size={16} />}
                </button>
              ))}
              <p>Čas označuje začátek svíčky. Zaměření posune graf bez přetočení Replaye.</p>
            </div>
          ) : discussion !== undefined ? (
            <ReplayTradeChat
              run={run}
              owner={owner}
              study={study}
              bars={bars}
              source={discussion}
              clock={clock}
              select={setDiscussion}
              close={() => setDiscussion(undefined)}
              connect={showCloud}
              enabled={study.access === 'astra'}
            />
          ) : (
            <>
              <div className="rm-log" ref={log} role="log" aria-label="Zápisy mentora">
                {!chatRows.length && !partial && (
                  <div className="rm-intro">
                    <strong>{ctx.plan ? ctx.plan.watch : 'Jaký máš dnes scénář?'}</strong>
                    <p>
                      {ctx.plan?.why ||
                        'Popiš, na co čekáš a proč. Ke každé zprávě připnu čas a poslední celou minutu.'}
                    </p>
                    <div className="rm-quick">
                      <button onClick={() => changeTab('plan')}>
                        {ctx.plan ? 'Upravit plán' : 'Připravit plán'}
                      </button>
                      {cloudButton}
                    </div>
                  </div>
                )}
                {chatRows.map((t, i) => (
                  <article key={t.id + '-' + i}>
                    <div className="rm-own">
                      {t.anchor && (
                        <small>
                          {t.anchor.symbol} · {t.anchor.frame} · {clock(t.anchor.time)} · značka{' '}
                          {t.anchor.price}
                        </small>
                      )}
                      {t.aboutDecision && t.reference != null && (
                        <small>
                          Rozhodnutí · {clock(t.reference)} · {ctx.decisionIndex.get(t.aboutDecision)?.action}
                        </small>
                      )}
                      {t.aboutSketch && <small>{findSketch(t.aboutSketch)?.text}</small>}
                      {t.text}
                    </div>
                    <button className="rm-time" disabled={cursor === null} onClick={() => display(t.time)}>
                      <LocateFixed size={13} />
                      {clock(t.time)} {t.chart ? ' · C ' + t.chart.close : ''}
                      {t.revisits ? ' · opakování' : ''}
                    </button>
                    {t.evidence && t.anchor && (
                      <div className="rm-candle">
                        <small>
                          {t.anchor.symbol} · {t.anchor.frame} · {clock(t.anchor.time)} ·{' '}
                          {evidenceLabel(t.evidence)}
                        </small>
                        {'bar' in t.evidence && (
                          <div className="rm-prices">
                            {(['open', 'high', 'low', 'close'] as const).map((field, i) => (
                              <span key={field}>
                                <small>
                                  {i === 3 && t.evidence?.status === 'forming'
                                    ? 'Průběžná'
                                    : ['Open', 'High', 'Low', 'Close'][i]}
                                </small>
                                {t.evidence && 'bar' in t.evidence && t.evidence.bar[field]}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    {t.priorPlan && t.anchor && t.priorPlan.time < t.anchor.time && (
                      <button className="rm-prior" onClick={() => display(t.priorPlan!.time)}>
                        <LocateFixed size={14} />
                        <span>
                          Plán před otevřením · {clock(t.priorPlan.time)}
                          <br />
                          {t.priorPlan.watch}
                        </span>
                      </button>
                    )}
                    <p>{t.source === 'ChatGPT' ? <MentorAnswer text={t.reply} /> : t.reply}</p>
                    {t.links?.map(
                      (link, i) =>
                        link.time <= time && (
                          <button
                            key={i}
                            className="rm-time"
                            disabled={cursor === null}
                            onClick={() => display(link.time)}
                          >
                            <LocateFixed size={13} /> {link.label} · {clock(link.time)}
                          </button>
                        ),
                    )}
                    <small>
                      {t.source}
                      {t.sharedChart === undefined
                        ? ''
                        : t.sharedChart
                          ? ' · se snímkem grafu'
                          : ' · pouze data'}
                    </small>
                    {t.reference != null &&
                      cursor !== null &&
                      t.reference <= cursor &&
                      (!t.links?.some((link) => link.time === t.reference) || t.asksDecision) && (
                        <div className="rm-quick">
                          <button onClick={() => display(t.reference!, t.anchor)}>
                            {t.evidence ? (
                              <>
                                <LocateFixed size={13} /> Značka
                              </>
                            ) : (
                              'Ukázat v grafu · ' + clock(t.reference)
                            )}
                          </button>
                          {t.asksDecision && ctx.decisionIndex.has(t.asksDecision) && (
                            <button disabled={busy} onClick={() => explain(t.asksDecision!)}>
                              Doplnit vysvětlení
                            </button>
                          )}
                          {t.evidence &&
                            'bar' in t.evidence &&
                            t.evidence.previous &&
                            t.anchor &&
                            (['high', 'low'] as const).map((field) => {
                              const prev =
                                t.evidence && 'bar' in t.evidence ? t.evidence.previous : undefined;
                              if (!prev || !t.anchor) return null;
                              const ref = { ...t.anchor, time: prev.time, price: prev[field] };
                              return (
                                <button key={field} onClick={() => display(ref.time, ref)}>
                                  Předch. {field}
                                </button>
                              );
                            })}
                        </div>
                      )}
                  </article>
                ))}
                {voice && (voice.text || voice.reply) && (
                  <article>
                    {voice.text && <div className="rm-own">{voice.text}</div>}
                    {voice.reply && <p>{voice.reply}</p>}
                    <small>Živý přepis</small>
                  </article>
                )}
                {partial ? (
                  <article>
                    <div className="rm-own">{partial.question}</div>
                    <p>{partial.reply ? <MentorAnswer text={partial.reply} /> : 'ChatGPT přemýšlí…'}</p>
                  </article>
                ) : (
                  busy && <p role="status">Zpracovávám…</p>
                )}
              </div>
              <div className="rm-quick">
                <button disabled={busy} onClick={() => send('view')}>
                  {anchor ? 'Rozebrat svíčku' : 'Tvůj pohled'}
                </button>
                {(runtime.closedTrades.length > 0 ||
                  runtime.notes?.some((n) => n.kind === 'skip' && n.marketTime <= time)) && (
                  <button disabled={busy} onClick={() => setDiscussion('')}>
                    Probrat obchod
                  </button>
                )}
                {study.draw&&<button disabled={busy} onClick={()=>study.draw?.()}>Kresby Astry</button>}
                <button disabled={busy} onClick={() => send('recap')}>
                  Shrnutí
                </button>
                <button
                  disabled={cursor === null || busy}
                  onClick={() => {
                    toggle(false);
                    skip();
                  }}
                >
                  Nevzal
                </button>
              </div>
              {target?.decision && (
                <button onClick={() => setTarget(undefined)} aria-label="Odebrat rozhodnutí">
                  {decision ? decision.action + ' · ' + clock(decision.time) : 'Rozhodnutí není dostupné'} ×
                </button>
              )}
              {linked && (
                <button onClick={() => setAbout(undefined)}>
                  Kresba · {linked.text} · {clock(linked.time)} ×
                </button>
              )}
              {anchor && (
                <button onClick={clearPoint} aria-label="Odebrat označení">
                  {anchor.symbol} · {anchor.frame} · {clock(anchor.time)} · značka {anchor.price} ×
                </button>
              )}
              <form
                className="rm-input"
                onSubmit={(e) => {
                  e.preventDefault();
                  void send('chat');
                }}
              >
                <button
                  type="button"
                  disabled={busy || cursor === null}
                  aria-label="Označit místo v grafu"
                  title="Označit místo v grafu"
                  onClick={() => {
                    setAbout(undefined);
                    pick(true);
                  }}
                >
                  <LocateFixed size={17} />
                </button>
                <textarea
                  aria-label="Zpráva mentorovi"
                  readOnly={!!partial}
                  rows={2}
                  maxLength={1800}
                  placeholder={
                    decision
                      ? 'Co tě tehdy vedlo k rozhodnutí?'
                      : linked
                        ? 'Co tě ke změně vedlo?'
                        : 'Co vidíš v grafu?'
                  }
                  value={draft}
                  onChange={(e) => {
                    reviewDraft.current = !!e.target.value && (reviewing || reviewDraft.current);
                    setDraft(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void send('chat');
                    }
                  }}
                />
                {partial ? (
                  <button
                    type="button"
                    className="rm-primary"
                    aria-label="Zastavit odpověď"
                    onClick={() => abort.current?.abort('cancel')}
                  >
                    <Square size={16} />
                  </button>
                ) : (
                  <button aria-label="Odeslat zprávu" className="rm-primary" disabled={!draft.trim() || busy}>
                    <ArrowUp size={18} />
                  </button>
                )}
              </form>
            </>
          )}
          {ready && tab === 'chat' && discussion === undefined && !cloud && !model && (
            <div className="flex items-center justify-between gap-2">
              {study.access === 'astra' ? (
                <>
                  <small>Připojeno · chat běží místně</small>
                  <button
                    onClick={() => {
                      setShareImage(false);
                      setCloud(true);
                    }}
                  >
                    Zapnout ChatGPT
                  </button>
                </>
              ) : (
                <>
                  <small>Pravidla · ChatGPT je vypnutý</small>
                  {cloudButton}
                </>
              )}
            </div>
          )}
          {ready && tab === 'chat' && (cloud || discussion !== undefined) && study.access !== 'off' ? (
            <small>
              Tarif ChatGPT · {chatBook && 'Playbook zapnutý · '}
              <ManagePlanUsage />
            </small>
          ) : (
            ready &&
            tab !== 'playbook' && (
              <small>
                {(tab === 'study' ? study.local : memory)
                  ? 'Paměť v tomto prohlížeči'
                  : 'Bez uložení · jen do zavření session'}{' '}
                · {ctx.day}
              </small>
            )
          )}
        </>
      )}
    </section>
  );
  if (picking)
    return (
      <div className="rm-anchor" data-order-docked={orderDockOpen || undefined}>
        {callControls}
        <button
          className="rounded-full bg-blue-700 px-4 py-2 text-sm text-white shadow-xl"
          onClick={() => pick(false)}
        >
          Vyber svíčku v grafu · Zrušit ×
        </button>
      </div>
    );
  return (
    <div className="rm-anchor" data-order-docked={orderDockOpen || undefined}>
      <ReplayReflection
        suggest={(question) => {
          changeTab('chat');
          setDiscussion(undefined);
          setTarget(undefined);
          clearPoint();
          setDraft((old) => (old.trim() ? old : question));
          toggle(true);
        }}
        discuss={(id) => {
          changeTab('chat');
          setDiscussion(id);
          toggle(true);
        }}
        run={run}
        study={study}
        owner={owner}
        bars={bars}
        hidden={open || !!voice || !!callNotice}
        dark={dark}
        clock={clock}
        connect={() => {
          toggle(true);
          showCloud();
        }}
      />
      {!open && callControls}
      {!open && !voice && !hint && !callNotice && study.playbook.receipt && (
        <div className={'rs-following rs-receipt' + (dark ? ' is-dark' : '')} role="status">
          <button
            onClick={() => {
              study.playbook.dismissReceipt();
              changeTab('playbook');
              toggle(true);
            }}
          >
            <BookOpen size={14} />
            {study.playbook.receipt.ok ? 'Uloženo v Playbooku' : 'Zápis do Playbooku se nezdařil'}
          </button>
          <button onClick={study.playbook.dismissReceipt} aria-label="Zavřít oznámení">
            <X size={14} />
          </button>
        </div>
      )}
      {!open &&
        !voice &&
        !hint &&
        !callNotice &&
        !study.playbook.receipt &&
        study.following &&
        !study.hidden && (
          <div className={'rs-following' + (dark ? ' is-dark' : '')}>
            {study.recent ? (
              <button
                title="Otevřít poslední pozorování"
                onClick={() => {
                  const last = study.recent;
                  if (!last) return;
                  setAbout(undefined);
                  clearPoint();
                  setExportText('');
                  changeTab('study');
                  setStudySide(last.side);
                  setCaptured(last);
                  toggle(true);
                }}
              >
                <ScanLine size={14} /> Rozebrat {clock(study.recent.anchor.time).slice(0, 5)}
              </button>
            ) : (
              <span>
                <ScanLine size={14} /> Sleduji {study.following === 'buy' ? 'long' : 'short'}
              </span>
            )}
            <button
              onClick={() => study.follow(undefined)}
              aria-label="Vypnout sledování grafu"
              title="Vypnout místní sledování grafu"
            >
              <X size={14} />
            </button>
          </div>
        )}
      {!open && callNotice && (
        <div className="rm-hint" role="status">
          {callNotice}
        </div>
      )}
      {!open &&
        !voice &&
        !callNotice &&
        hint &&
        hint.time <= time &&
        hint.symbol === symbol &&
        backtestNoteSessionAt(hint.time).day === day &&
        backtestNoteSessionAt(hint.time).session === session && (
          <div className="rm-hint" role="status">
            <small>
              {hint.text} · {clock(hint.time)}
            </small>
            <p>Za 20 sekund jsi třikrát posunul stejnou kresbu. Co se v grafu změnilo?</p>
            <button
              onClick={() => {
                setAbout(hint.id);
                clearPoint();
                setHint(undefined);
                setExportText('');
                changeTab('chat');
                toggle(true);
              }}
            >
              Doplnit důvod
            </button>
            <button onClick={() => setHint(undefined)}>Teď ne</button>
          </div>
        )}
      {dock !== undefined ? (
        open && dock && createPortal(<div className="rm-anchor rm-docked rm-glass"><button type="button" className="rm-new-mentor" onClick={() => setNewMentor(true)}>Zapnout nového mentora</button>{panel}</div>, dock)
      ) : glass ? (
        <MentorPopover
          drawings={study.draw}
          open={open}
          toggle={toggle}
          choose={changeTab}
          icon={icon}
          inCall={!!voice}
          planLabel={session === 'ny' ? 'Plán NY' : 'Plán Londýn'}
          motion={motion}
        >
          {panel}
        </MentorPopover>
      ) : open ? (
        panel
      ) : (
        <button className="rm-launch" onClick={() => toggle(true)} aria-label="Otevřít mentora">
          {icon}
        </button>
      )}
    </div>
  );
}
