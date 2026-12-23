import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { mentorDone, readMentorFacts, type MentorFacts, type MentorBar } from '../services/mentorFacts';
import {
  RECALL_OTHER, RECALL_SAME, entryNote, marketEvents, mentorClock, reviewText, scenarioNote, setupStory,
  type InkStory, type MentorAnswer, type MentorNote,
} from '../services/mentorTalk';
import {
  addSteps, changeMentorAnswers, drawingStep, loadMentorAnswers, loadMentorSteps, orderSteps, saveMentorSteps, visibleSteps, type MentorStep,
} from '../services/mentorJournal';
import { useMentorPause } from '../services/mentorLook';
import { createBacktestNoteId, type BacktestNote } from '../services/backtestSessionNotes';
import type { BacktestRun } from '../services/backtestTypes';
import type { SketchSink } from '../services/replaySketches';

/** Skok delší než tohle (Go To, návrat po načtení) se nehlásí jako čerstvá událost. */
const FRESH_SECONDS = 15 * 60;
/** Po kolika minutách přehrávání kresby zmizí a scénář se zavře. */
const MARKS_SECONDS = 3 * 60;
const SCENARIO_SECONDS = 12 * 60;

export interface MentorShown extends InkStory { key: string; time: number; note?: string }
export type MentorApi = ReturnType<typeof useMentor>;

const signature = (facts: MentorFacts) => JSON.stringify([
  facts.window, facts.levels, facts.setups.map(s => [s.level.key, s.sweep.time, s.attempt, mentorDone(s), s.gap?.closedAt]), facts.next?.level.key,
]);

/**
 * Mentor vedle grafu v replayi backtestu. Čte jen odkryté svíčky a stav session, do obchodů
 * nezasahuje: jediné, co smí, je zastavit přehrávání a připsat Filipovo „proč“ do deníku session.
 */
export function useMentor({ enabled, run, bars, owner, pauseReplay, sketchSink, onNote }: {
  enabled: boolean;
  run: BacktestRun;
  bars: readonly MentorBar[];
  owner: string | null;
  pauseReplay: React.RefObject<(() => void) | null>;
  sketchSink: React.RefObject<SketchSink | null>;
  onNote: (note: BacktestNote) => void;
}) {
  const runtime = run.runtimeState, cursor = runtime.replay.cursorTime, playing = runtime.replay.playing;
  const clock = useMemo(() => mentorClock(run.config.timezone || 'Europe/Prague'), [run.config.timezone]);
  const mayPause = useMentorPause();
  const [steps, setSteps] = useState<MentorStep[]>([]);
  const [answers, setAnswers] = useState<MentorAnswer[]>([]);
  const [facts, setFacts] = useState<MentorFacts | null>(null);
  const [ready, setReady] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [shown, setShown] = useState<MentorShown | null>(null);
  const [card, setCard] = useState<string | null>(null);
  const [asking, setAsking] = useState<ReadonlySet<string>>(() => new Set());
  const [why, setWhy] = useState<string | null>(null);
  const [focus, setFocus] = useState<number | null>(null);

  const live = useRef({ run, bars, answers, mayPause, clock, steps });
  live.current = { run, bars, answers, mayPause, clock, steps };
  // Kurzor podle posledního kroku replaye. Stav session se za přehrávání překresluje jen dvakrát za sekundu.
  const head = useRef({ cursor, playing });
  const last = useRef<MentorFacts | null>(null);
  const known = useRef<{ orders: Set<string>; positions: Set<string> } | null>(null);
  const story = useRef(0);

  const failed = useCallback(() => setSaveError(true), []);
  const add = useCallback((added: MentorStep[]) => {
    if (!added.length) return;
    // Ref napřed: dvě události ve stejném tiku se nesmí přepsat.
    live.current.steps = addSteps(live.current.steps, added);
    setSteps(live.current.steps);
    void saveMentorSteps(owner, run.id, added).then(() => setSaveError(false), failed);
  }, [failed, owner, run.id]);

  /** Napřed na obrazovku, potom do úložiště: i bez místa v prohlížeči mentor drží odpovědi do zavření. */
  const learn = useCallback((change: (list: MentorAnswer[]) => MentorAnswer[]) => {
    live.current.answers = change([...live.current.answers]);
    setAnswers(live.current.answers);
    void changeMentorAnswers(owner, change).then(setAnswers, failed);
  }, [failed, owner]);

  useEffect(() => {
    if (!enabled) return;
    let gone = false;
    void Promise.all([loadMentorSteps(owner, run.id), loadMentorAnswers(owner)]).then(([saved, memory]) => {
      if (gone) return;
      live.current.steps = addSteps(saved, live.current.steps);
      setSteps(live.current.steps); setAnswers(memory);
    }, () => { if (!gone) setSaveError(true); }).finally(() => { if (!gone) setReady(true); });
    return () => { gone = true; };
  }, [enabled, owner, run.id]);

  const show = useCallback((next: InkStory, time: number, note?: string) => {
    story.current += 1;
    setFocus(null);
    setShown({ from: next.from, to: next.to, marks: next.marks, time, note, key: String(story.current) });
  }, []);
  const hide = useCallback(() => { setShown(null); setFocus(null); setWhy(null); }, []);
  const pause = useCallback((reason: string) => {
    if (!live.current.mayPause || !head.current.playing) return;
    pauseReplay.current?.();
    setWhy(reason);
  }, [pauseReplay]);
  const openNote = useCallback((note: MentorNote, time: number) => { setCard(note.id); show(note, time, note.id); }, [show]);

  /** Přečte trh k uzavřené minutě a ohlásí, co je nové. */
  const read = useCallback((cut: number) => {
    const { bars: source, clock: time, steps: saved, answers: memory } = live.current;
    const before = last.current;
    // Krok replaye je při přehrávání napřed před stavem session. To není návrat.
    if (before && (cut === before.time || (cut < before.time && head.current.playing))) return before;
    const next = readMentorFacts(source, cut);
    if (!next) return null;
    last.current = next;
    setFacts(old => (old && signature(old) === signature(next) ? old : next));
    if (before && next.time < before.time) {
      setCard(null); hide();
      add([{ id: `rewind:${Date.now()}`, kind: 'rewind', time: next.time, at: Date.now(), from: before.time }]);
      return next;
    }
    if (!before || next.time - before.time > FRESH_SECONDS) return next;
    const seen = new Set(saved.map(step => step.id));
    const events = marketEvents(before, next, source, time).filter(event => !seen.has(`market:${event.key}`));
    add(events.map(event => ({ id: `market:${event.key}`, kind: 'market', time: event.time, at: Date.now(), tag: event.tag, text: event.text, story: event.story })));
    const loud = events.findLast(event => event.pause);
    if (loud) {
      setCard(null);
      if (loud.story) show(loud.story, next.time);
      pause(loud.pause!);
      return next;
    }
    if (next.next && next.next.distance <= next.pace * 3) {
      const scenario = scenarioNote(next, memory, head.current.cursor ?? next.time);
      if (scenario && !seen.has(`note:${scenario.id}`)) {
        add([{ id: `note:${scenario.id}`, kind: 'note', time: next.time, at: Date.now(), note: scenario }]);
        openNote(scenario, next.time);
        pause(`${next.next.level.name} je blízko`);
      }
    }
    return next;
  }, [add, hide, openNote, pause, show]);

  /** Krok replaye. Při přehrávání se poslední svíčka teprve kreslí, takže ji mentor ještě nevidí. */
  const onStep = useCallback((time: number | null, moving: boolean) => {
    head.current = { cursor: time, playing: moving };
    if (enabled && ready && time !== null) read(moving ? time - 60 : time);
  }, [enabled, read, ready]);
  useEffect(() => onStep(cursor, playing), [bars, cursor, onStep, playing]);

  // Kresby po chvíli přehrávání zmizí. Karta s nezodpovězenou otázkou zůstane složená.
  useEffect(() => {
    if (cursor === null || !shown) return;
    const age = cursor - shown.time, note = shown.note && steps.find(step => step.id === `note:${shown.note}`);
    const scenario = note && note.kind === 'note' && note.note.topic === 'scenario';
    if (age < (scenario ? SCENARIO_SECONDS : MARKS_SECONDS)) return;
    hide();
    if (scenario || note?.kind !== 'note' || !note.note.asks || steps.some(step => step.id === `reply:${note.note.id}`)) setCard(null);
  }, [cursor, hide, shown, steps]);
  useEffect(() => { if (playing) setWhy(null); }, [playing]);

  // Vstupy, úpravy příkazů a uzavřené obchody.
  useEffect(() => {
    if (!enabled || !ready || cursor === null) return;
    if (!known.current) {
      known.current = { orders: new Set(runtime.orders.map(o => o.id)), positions: new Set(runtime.closedTrades.map(t => t.positionId ?? t.id)) };
      return;
    }
    const seen = known.current, now = read(playing ? cursor - 60 : cursor) ?? last.current;
    add(orderSteps(runtime.orderEvents?.slice(-20)));
    for (const order of runtime.orders) {
      if (seen.orders.has(order.id)) continue;
      seen.orders.add(order.id);
      if (order.reduceOnly || !now) continue;
      const entry = runtime.fills.find(f => f.orderId === order.id)?.price ?? order.limitPrice ?? order.stopPrice ?? now.price;
      const loss = runtime.closedTrades.findLast(t => t.pnl < 0 && t.exitTime <= cursor);
      const note = entryNote({
        facts: now, bars: live.current.bars, clock, answers: live.current.answers, lossAt: loss?.exitTime,
        order: { id: order.id, side: order.side === 'buy' ? 'long' : 'short', entry, stop: order.stopLoss, target: order.takeProfit, limit: order.type === 'limit' && order.status !== 'filled' },
      });
      add([{ id: `note:${note.id}`, kind: 'note', time: cursor, at: Date.now(), note }]);
      openNote(note, cursor);
      if (note.asks) pause('mám otázku k tvému vstupu');
    }
    const closed = new Map<string, { pnl: number; risk: number; exit: number }>();
    for (const trade of runtime.closedTrades) {
      const id = trade.positionId ?? trade.id;
      if (seen.positions.has(id) || runtime.positions.some(p => p.positionId === id)) continue;
      const sum = closed.get(id) ?? { pnl: 0, risk: 0, exit: 0 };
      closed.set(id, { pnl: sum.pnl + trade.pnl, risk: sum.risk + (trade.riskAmount || NaN), exit: Math.max(sum.exit, trade.exitTime) });
    }
    closed.forEach((trade, id) => {
      seen.positions.add(id);
      const orderId = runtime.fills.find(f => f.positionId === id && f.orderId)?.orderId;
      const entry = live.current.steps.find(step => step.id === `note:entry:${orderId}`);
      const note = entry?.kind === 'note' ? entry.note : undefined;
      const r = trade.risk > 0 ? trade.pnl / trade.risk : null;
      add([{ id: `review:${id}`, kind: 'review', time: trade.exit, at: Date.now(), r, ...reviewText(note, r) }]);
      const reply = note && live.current.steps.find(step => step.kind === 'reply' && step.note === note.id);
      if (r === null || reply?.kind !== 'reply') return;
      // Výsledek se připíše k důvodu, aby se dalo časem říct, jak s ním Filip dopadá.
      learn(list => list.map(a => (a.id === reply.answer ? { ...a, results: { ...a.results, [id]: r } } : a)));
    });
  }, [add, clock, cursor, enabled, learn, openNote, pause, playing, read, ready, runtime]);

  useEffect(() => {
    if (!enabled) return;
    const record: SketchSink = (time, changes) => {
      const at = Date.now();
      add(changes.filter(change => change.action === 'edit').map(change => drawingStep(time, change, at)));
    };
    sketchSink.current = record;
    return () => { if (sketchSink.current === record) sketchSink.current = null; };
  }, [add, enabled, sketchSink]);

  const reply = useCallback((note: MentorNote, value: string) => {
    const text = value.trim(), time = live.current.run.runtimeState.replay.cursorTime;
    if (!text || time === null) return;
    if (note.recalled && text === RECALL_OTHER) { setAsking(old => new Set(old).add(note.id)); return; }
    const same = text === RECALL_SAME ? live.current.answers.find(a => a.id === note.recalled) : undefined;
    const at = Date.now(), id = same?.id ?? `answer:${note.id}:${at}`;
    add([{ id: `reply:${note.id}`, kind: 'reply', time, at, note: note.id, text, answer: id }]);
    learn(list => (same
      ? list.map(a => (a.id === id ? { ...a, used: a.used + 1 } : a))
      : [...list, { id, topic: note.topic, side: note.side, text, marketTime: note.time, recordedAt: at, used: 1 }]));
    if (note.orderId) onNote({
      id: createBacktestNoteId(), kind: 'entry', orderId: note.orderId, side: note.side === 'long' ? 'buy' : 'sell',
      price: note.price, text: same?.text ?? text, marketTime: time, recordedAt: at,
    });
  }, [add, learn, onNote]);

  const say = useCallback((value: string) => {
    const text = value.trim(), time = live.current.run.runtimeState.replay.cursorTime;
    if (text && time !== null) add([{ id: `said:${Date.now()}`, kind: 'said', time, at: Date.now(), text }]);
  }, [add]);
  const forget = useCallback((id: string) => learn(list => list.filter(a => a.id !== id)), [learn]);

  const visible = useMemo(() => (enabled && cursor !== null ? visibleSteps(steps, cursor) : []), [cursor, enabled, steps]);
  const open = visible.find(step => step.kind === 'note' && step.note.id === card);
  const note = open?.kind === 'note' ? open.note : null;
  const replyTo = useCallback((id: string) => {
    const found = steps.find(step => step.id === `reply:${id}`);
    return found?.kind === 'reply' ? found.text : undefined;
  }, [steps]);

  return useMemo(() => ({
    enabled, ready, facts, cursor, steps: visible, answers, saveError, clock,
    shown, note, why, focus, setFocus, asking, onStep, reply, replyTo, say, forget, hide,
    showNote: (value: MentorNote) => openNote(value, cursor ?? value.time),
    showStory: (value: InkStory) => { setCard(null); show(value, cursor ?? 0); },
    showSetup: () => { if (facts?.focus && last.current) { setCard(null); show(setupStory(facts.focus, live.current.bars, last.current.time), last.current.time); } },
    closeNote: () => { setCard(null); hide(); },
  }), [enabled, ready, facts, cursor, visible, answers, saveError, clock, shown, note, why, focus, asking, onStep, reply, replyTo, say, forget, hide, openNote, show]);
}
