import { watchMinute, type CoachNudge } from '../services/replayCoach';
import { get, update } from 'idb-keyval';
import {
  useRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type MutableRefObject,
} from 'react';
import type { BacktestRun } from '../services/backtestTypes';
import { backtestNoteSessionAt, createBacktestNoteId } from '../services/backtestSessionNotes';
import { mentorContext, mentorMemoryKey, type Anchor, type MentorBar } from '../services/replayMentor';
import { replaySight, type ReadMentorChart } from '../services/replaySight';
import { askChatGPT, MentorFailure, mentorStatus } from '../services/replayCloud';
import { strategyAccount } from '../services/replayPersonal';
import { hasMac, macEvent } from '../services/replayMac';
import { useReplayPlaybook } from './useReplayPlaybook';
import { explainWithPlaybook, playbookContext } from '../services/replayPlaybook';
import {
  patternFor,
  observedInk,
  recentObservation,
  parseStudyIdea,
  studyRequest,
  studySetup,
  visibleStudies,
  studyInk,
  type StudyInk,
  type StudyNote,
  type StudySetup,
  type StudyIdea,
} from '../services/replayStudy';

type Settings = {
  owner: string | null;
  run: BacktestRun;
  readCurrent: () => { run: BacktestRun; bars: readonly MentorBar[] };
  mentorChart: MutableRefObject<ReadMentorChart | null>;
  disabled: boolean;
};
export type StudyTarget = {
  side: StudySetup['side'];
  point?: Anchor;
  observed?: StudySetup;
  orderId?: string;
};
export type Retention = 'private' | 'run' | 'playbook';
export type StudyDraft = { setup: StudySetup; highlight: StudyIdea['highlight']; retention: Retention };
type Access = 'off' | 'missing' | 'astra';
export type StudyBook = ReturnType<typeof useReplayStudy> & { draw?: (source?:string,mode?:import('../services/replayAstraInk').ViewMode)=>void };

export function useReplayStudy({ run, owner, readCurrent, mentorChart, disabled }: Settings) {
  const { id, accountId, executionSymbol: symbol, runtimeState: runtime } = run;
  const cursor = runtime.replay.phase === 'active' ? runtime.replay.cursorTime : null;
  const base = !disabled && mentorMemoryKey(owner, accountId, id);
  const key = base ? base + ':study-v1' : null;
  const [book, setBook] = useState<{ key: string | null; notes: StudyNote[]; local: boolean }>();
  const [preview, setPreview] = useState<StudyInk>();
  const [following, follow] = useState<StudyTarget['side']>();
  const [observation, observe] = useState<{ setup: StudySetup; ink: StudyInk }>();
  const [pinned, pin] = useState<string>();
  const [hidden, hide] = useState(false);
  const [access, grant] = useState<Access>('off');
  const [auto, allowAuto] = useState(false);
  const [image, allowImage] = useState(false);
  const [includeExamples, setIncludeExamples] = useState(false);
  const ready = !disabled && !!book && book.key === key;
  const local = ready && book.local;
  const setAccess = useCallback((value: Access) => {
    grant(value);
    if (value !== 'astra') {
      allowAuto(false);
      allowImage(false);
    }
    if (value === 'off') setIncludeExamples(false);
  }, []);
  useEffect(() => {
    if (disabled) return;
    let active = true;
    const empty = () => {
      if (active) setBook({ key, notes: [], local: false });
    };
    if (!key) empty();
    else
      void get<StudyNote[]>(key)
        .then((rows) => {
          if (!active) return;
          if (rows && !Array.isArray(rows)) return empty();
          setBook({ key, notes: rows ?? [], local: true });
        })
        .catch(empty);
    return () => {
      active = false;
    };
  }, [key, disabled]);
  useLayoutEffect(() => {
    setPreview(undefined);
    pin(undefined);
    hide(false);
    setAccess('off');
  }, [key, setAccess]);
  useEffect(() => {
    // The local loopback preview can retain an authenticated plan across runs.
    // Checking availability never starts a model request or turns on automatic review.
    if (!key || !owner || disabled) return;
    let active: AbortController | undefined;
    function check() {
      active?.abort();
      if (owner !== 'preview' && !hasMac(owner)) {
        setAccess('off');
        return;
      }
      const request = new AbortController();
      active = request;
      void mentorStatus(owner, request.signal)
        .then((status) => {
          if (!request.signal.aborted)
            setAccess(status.configured && status.plan ? (status.astra ? 'astra' : 'missing') : 'off');
        })
        .catch(() => {
          if (!request.signal.aborted) setAccess('off');
        });
    }
    check();
    window.addEventListener(macEvent, check);
    window.addEventListener('focus', check);
    return () => {
      active?.abort();
      window.removeEventListener(macEvent, check);
      window.removeEventListener('focus', check);
    };
  }, [key, owner, setAccess, disabled]);
  const visible = useMemo(
    () => (ready && cursor !== null ? visibleStudies(book.notes, symbol, cursor, runtime.notes ?? []) : []),
    [ready, book, cursor, runtime.notes, symbol],
  );
  const available = useMemo(
    () =>
      ready && cursor !== null ? visibleStudies(book.notes, symbol, cursor, runtime.notes ?? [], false) : [],
    [ready, book, cursor, runtime.notes, symbol],
  );
  const skipped = useMemo(() => (runtime.notes ?? []).filter((n) => n.kind === 'skip'), [runtime.notes]);
  const playbook = useReplayPlaybook({
    owner,
    account: strategyAccount(run),
    run: id,
    strategy: run.config.strategy,
    symbol,
    cursor,
    notes: available,
    skipped,
    disabled,
    astra: access === 'astra',
    playing: runtime.replay.playing,
    expired: () => setAccess('off'),
  });
  const shown = (pinned ? visible.find((n) => n.id === pinned) : undefined) ?? visible.at(-1);
  const scope = cursor === null ? null : backtestNoteSessionAt(cursor);
  useLayoutEffect(() => {
    follow(undefined);
    observe(undefined);
  }, [key, scope?.day, scope?.session, symbol]);
  const live =
    following &&
    observation?.setup.side === following &&
    cursor !== null &&
    recentObservation(observation.setup, cursor, symbol) &&
    (!shown || shown.visibleFrom < observation.setup.anchor.time)
      ? observation
      : undefined;
  const ink =
    !ready || hidden || cursor === null
      ? undefined
      : preview &&
          preview.anchor.symbol === symbol &&
          preview.anchor.time <= cursor &&
          backtestNoteSessionAt(preview.anchor.time).day === scope?.day &&
          backtestNoteSessionAt(preview.anchor.time).session === scope?.session
        ? preview
        : (live?.ink ?? shown);
  const current = useCallback(() => {
    const snap = readCurrent();
    const state = snap.run.runtimeState;
    const time = state.replay.cursorTime;
    if (
      disabled ||
      snap.run.id !== id ||
      snap.run.accountId !== accountId ||
      snap.run.executionSymbol !== symbol ||
      state.replay.phase !== 'active' ||
      time === null
    )
      return;
    const safe =
      state.maxRevealedTime != null &&
      Number.isFinite(state.maxRevealedTime) &&
      state.maxRevealedTime <= time;
    let pane: ReturnType<ReadMentorChart>;
    try {
      if (safe) pane = mentorChart.current?.(time);
    } catch {
      /* Panel was replaced. Keep only the verified chart data. */
    }
    return { state, time, bars: snap.bars, pane };
  }, [disabled, id, accountId, symbol, readCurrent, mentorChart]);
  const read = useCallback(
    (target: StudyTarget) => {
      const snap = current();
      if (!snap) return;
      const { state, time, bars, pane } = snap;
      if (target.observed && !target.orderId && target.side === target.observed.side) {
        if (!recentObservation(target.observed, time, symbol)) return;
        // Freeze the evidence from the original close, even after the next few steps.
        return { ...target.observed, at: time };
      }
      const order = target.orderId
        ? state.orders.find(
            (o) =>
              o.id === target.orderId &&
              o.runId === id &&
              o.instrument === symbol &&
              !o.reduceOnly &&
              o.status !== 'rejected' &&
              o.side === target.side,
          )
        : undefined;
      if (target.orderId && !order) return;
      const event =
        order &&
        state.orderEvents?.find((e) => e.orderId === order.id && e.kind === 'created' && e.runId === id);
      const price =
        order &&
        (event?.price ??
          (order.type === 'market'
            ? state.fills.find((f) => f.orderId === order.id && f.filledAt === order.createdAt)?.price
            : undefined));
      if (order && price == null) return;
      const decision = order?.createdAt ?? target.point?.time ?? time;
      if (time === decision && (pane?.animating || (state.replay.playing && !pane))) return;
      const chart =
        pane?.market === symbol &&
        pane.painted.ts === pane.bucket * 1000 &&
        pane.last.time === pane.bucket &&
        pane.bucket <= time &&
        (['high', 'low', 'open', 'close'] as const).every((k) => pane.painted[k] === pane.last[k])
          ? pane
          : undefined;
      if (time === decision && state.replay.playing && !chart) return;
      return studySetup({
        cursor: time,
        decision,
        created: event?.recordedAt ?? Date.now(),
        symbol,
        price,
        notes: state.notes ?? [],
        bars,
        ...target,
        orderType: order?.type,
        frame: chart?.frame,
        shapes: chart?.drawings.filter((d) => !d.id.startsWith('auto-')),
      });
    },
    [current, id, symbol],
  );
  const [nudge, notify] = useState<CoachNudge>();
  const lastNudge = useRef<CoachNudge | undefined>(undefined);
  const checked = useRef<number | undefined>(undefined);
  const coach = playbook.activeCoach && !!playbook.method?.length;
  useLayoutEffect(() => {
    checked.current = undefined;
    lastNudge.current = undefined;
    notify(undefined);
  }, [key, scope?.day, scope?.session, coach, playbook.method]);
  const onSettled = useCallback(
    (time: number) => {
      if (!ready || hidden) return;
      if (coach && checked.current !== time) {
        const snap = current();
        if (
          snap &&
          snap.time === time &&
          snap.state.maxRevealedTime != null &&
          snap.state.maxRevealedTime <= time &&
          !snap.state.positions.length &&
          !snap.pane?.animating &&
          (!snap.state.replay.playing || snap.pane)
        ) {
          checked.current = time;
          const found = watchMinute(snap.bars, time, playbook.method ?? [], lastNudge.current);
          if (found) {
            lastNudge.current = found;
            notify(found);
          }
        }
      }
      if (!following) return;
      const setup = read({ side: following });
      if (setup && setup.at === time && setup.anchor.time === time) {
        const ink = observedInk(setup);
        if (ink) observe({ setup, ink });
      }
    },
    [following, ready, hidden, read, coach, playbook.method, current],
  );
  // Manual steps and unanimated bars are complete after the chart commits.
  // The smooth animator calls onSettled itself after painting the final tick.
  useEffect(() => {
    if (!following || !ready || hidden || cursor === null) observe(undefined);
    if ((!following && !coach) || !ready || hidden || cursor === null) return;
    observe((old) => (old && old.setup.anchor.time > cursor ? undefined : old));
    const frame = window.requestAnimationFrame(() => onSettled(cursor));
    return () => window.cancelAnimationFrame(frame);
  }, [cursor, following, coach, hidden, onSettled, ready, runtime.replay.playing]);
  const revise = useCallback(
    (change: (notes: StudyNote[]) => StudyNote[]) => {
      setBook((prev) => (prev && prev.key === key ? { ...prev, notes: change(prev.notes) } : prev));
      if (key && local)
        void update<StudyNote[]>(key, (old) => change(old ?? [])).catch(() => {
          setBook((prev) => (prev?.key === key && prev ? { ...prev, local: false } : prev));
        });
    },
    [key, local],
  );
  function remember(draft: StudyDraft, text: string) {
    const { setup, highlight, retention } = draft;
    const snap = current();
    if (!ready || !snap || snap.time < setup.at || !text.trim() || setup.anchor.symbol !== symbol)
      return false;
    const at = backtestNoteSessionAt(snap.time),
      before = backtestNoteSessionAt(setup.at);
    if (before.day !== at.day || before.session !== at.session) return false;
    const item: StudyNote = {
      ...studyInk(setup, highlight, text.trim()),
      id: createBacktestNoteId(),
      visibleFrom: snap.time,
      recorded: Date.now(),
      orderId: setup.orderId,
      reusable: retention === 'run',
      pattern: patternFor(setup),
      bias: setup.plan?.bias,
    };
    revise((old) => [...old.filter((n) => !item.orderId || n.orderId !== item.orderId), item]);
    if (retention === 'playbook') void playbook.submit(item, snap.time);
    else if (item.orderId) {
      const earlier = visible.find((n) => n.orderId === item.orderId);
      if (earlier && playbook.sourceIds.has(earlier.id)) void playbook.withdraw(earlier);
    }
    pin(item.id);
    hide(false);
    return true;
  }
  function forget(item: StudyNote) {
    if (playbook.sourceIds.has(item.id)) void playbook.withdraw(item);
    revise((old) => old.filter((n) => n.id !== item.id));
    if (shown?.id === item.id) pin(undefined);
  }
  function correct(item: StudyNote, text: string, retention: Retention) {
    const at = current()?.time;
    if (!at || at !== cursor || !ready || item.orderId || !visible.includes(item) || !text.trim())
      return false;
    const updated = {
      ...item,
      caption: text.trim().slice(0, 320),
      reusable: retention === 'run',
      recorded: Date.now(),
      visibleFrom: at,
    };
    revise((old) => old.map((n) => (n.id === item.id ? updated : n)));
    if (retention === 'playbook') void playbook.submit(updated, at);
    else if (playbook.sourceIds.has(item.id)) void playbook.withdraw(item);
    pin(item.id);
    hide(false);
    return true;
  }
  async function ask(setup: StudySetup, signal: AbortSignal) {
    const snap = current();
    if (
      !snap ||
      access !== 'astra' ||
      snap.time !== setup.at ||
      snap.state.replay.playing ||
      setup.anchor.symbol !== symbol ||
      snap.pane?.animating
    ) {
      throw new MentorFailure('Pro rozbor zastav Replay u vybrané svíčky a zkontroluj přihlášení.');
    }
    let picture: string | undefined;
    if (
      image &&
      setup.anchor.time === setup.at &&
      snap.pane?.market === symbol &&
      snap.pane.frame === setup.anchor.frame
    ) {
      picture = replaySight({
        ctx: mentorContext(snap.time, symbol, snap.bars, [], []),
        bars: snap.bars,
        runId: id,
        zone: run.config.timezone,
        shareImage: true,
        horizon: snap.state.maxRevealedTime,
        read: mentorChart.current,
      }).image;
    }
    const view = playbook.forSetup(setup);
    const shared = playbook.share ? playbookContext(view, setup) : undefined;
    const input = studyRequest(setup, visible, picture, shared, snap.bars);
    const reply = await askChatGPT(
      owner,
      'Pomoz mi pojmenovat důvod tohoto rozhodnutí.',
      input,
      signal,
      () => {},
      'study',
    );
    signal.throwIfAborted();
    const end = current();
    if (!end || end.time !== setup.at || end.state.replay.playing)
      throw new MentorFailure('Replay se posunul. Vyber nový bod.');
    const idea = parseStudyIdea(reply, setup);
    if (!idea) throw new MentorFailure('Astra nevrátila použitelný rozbor. Místní značky zůstávají.');
    const match = explainWithPlaybook(setup, visible, view, id);
    if (match.conflict && (idea.reason || !shared))
      return {
        idea: { question: match.idea.question, highlight: idea.highlight },
        picture: !!picture,
        guarded: true,
      };
    return { idea, picture: !!picture };
  }
  return {
    ready,
    local,
    playbook,
    visible,
    shown,
    ink,
    following,
    follow,
    recent: live?.setup,
    onSettled: (following || coach) && !hidden ? onSettled : undefined,
    nudge:
      coach &&
      !hidden &&
      !following &&
      !runtime.positions.length &&
      cursor != null &&
      (runtime.maxRevealedTime ?? Infinity) <= cursor &&
      nudge &&
      nudge.time <= cursor &&
      cursor - nudge.time < 300
        ? nudge
        : undefined,
    dismissNudge: () => notify(undefined),
    read,
    setPreview,
    remember,
    correct,
    forget,
    hidden,
    hide,
    pin,
    cursor,
    access,
    setAccess,
    auto,
    allowAuto,
    image,
    includeExamples,
    setIncludeExamples,
    allowImage,
    ask,
    playing: runtime.replay.playing,
  };
}
