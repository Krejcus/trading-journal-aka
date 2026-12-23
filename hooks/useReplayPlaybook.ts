import { noInk, type InkMemory } from '../services/replayInkMemory';
import { setMethod, type Principle } from '../services/replayStrategy';
import { acceptReflection, type ClosedEntry } from '../services/replayReflection';
import { get, update } from 'idb-keyval';
import { useState, useRef, useMemo, useEffect, useCallback, useLayoutEffect } from 'react';
import { watchReplayOwner } from '../services/replayAccess';
import type { BacktestSkipNote } from '../services/backtestSessionNotes';
import { askChatGPT, MentorFailure } from '../services/replayCloud';
import type { StudyNote, StudySetup } from '../services/replayStudy';
import {
  type PlaybookData,
  type PlaybookExample,
  emptyPlaybook,
  fromStudy,
  fromSkipped,
  playbookKey,
  playbookView,
  putExample,
  removeExample,
  saveRule,
  setPlaybookSharing,
  strategyName,
  validPlaybook,
  playbookContext,
  parseSuggestion,
  synthesisInput,
} from '../services/replayPlaybook';
type Input = {
  owner: string | null;
  account: string;
  run: string;
  strategy?: string;
  symbol: string;
  cursor: number | null;
  notes: StudyNote[];
  skipped: BacktestSkipNote[];
  disabled: boolean;
  astra: boolean;
  playing: boolean;
  expired: () => void;
};
type State = { key: string; data: PlaybookData; error?: string };
const failure = 'Playbook teď nejde uložit v prohlížeči. Zkontroluj místní úložiště.';
const unavailable = 'Playbook se nepodařilo načíst. Původní data zůstala zachovaná.';
const blank = emptyPlaybook();
export type ReplayPlaybook = ReturnType<typeof useReplayPlaybook>;

export function useReplayPlaybook({
  owner,
  account,
  run,
  strategy,
  symbol,
  cursor,
  notes,
  skipped,
  disabled,
  astra,
  playing,
  expired,
}: Input) {
  const [disconnected, setDisconnected] = useState(false);
  const scope = disabled || disconnected ? null : playbookKey(owner, account, symbol, strategy);
  const [saved, setSaved] = useState<State>();
  const [pending, setPending] = useState(0);
  const [receipt, confirm] = useState<{ ok: boolean; at: number }>();
  useEffect(() => {
    if (!receipt) return;
    const timer = setTimeout(() => confirm(undefined), receipt.ok ? 3600 : 9000);
    return () => clearTimeout(timer);
  }, [receipt]);
  const channel = useRef<BroadcastChannel | null>(null);
  const readId = useRef(0);
  const current = useRef<string | null>(null);
  const state = saved && scope && saved.key === scope ? saved : undefined;
  const data = state?.data ?? blank;
  const ready = !!state && !state.error;
  useEffect(() => {
    if (!owner || disabled) return;
    setDisconnected(false);
    return watchReplayOwner(owner, () => setDisconnected(true));
  }, [owner, disabled]);
  const load = useCallback(async () => {
    if (!scope || current.current !== scope) return;
    const seq = ++readId.current;
    try {
      const data = (await get<PlaybookData>(scope)) ?? emptyPlaybook();
      if (!validPlaybook(data)) throw Error();
      if (current.current === scope && seq === readId.current)
        setSaved((old) =>
          old?.key === scope && !old.error && JSON.stringify(data) === JSON.stringify(old.data)
            ? old
            : { key: scope, data },
        );
    } catch {
      if (current.current === scope && seq === readId.current)
        setSaved({ key: scope, data: blank, error: unavailable });
    }
  }, [scope]);
  useLayoutEffect(() => {
    current.current = scope;
    confirm(undefined);
    setPending(0);
    setSaved(undefined);
    if (!scope) return;
    void load();
    // Invalidation only. No account ids, reasons or other personal data on the channel.
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel.current = new BroadcastChannel('at-replay-playbook-refresh-v1');
        channel.current.onmessage = () => void load();
      }
    } catch {
      channel.current = null;
    }
    window.addEventListener('focus', load);
    return () => {
      current.current = null;
      window.removeEventListener('focus', load);
      channel.current?.close();
      channel.current = null;
    };
  }, [scope, load]);
  const change = useCallback(
    async (edit: (d: PlaybookData) => PlaybookData) => {
      if (!scope || !ready || current.current !== scope) return false;
      setPending((v) => v + 1);
      try {
        // update holds one IndexedDB read/write transaction, preserving concurrent decisions.
        let accepted = false;
        await update<PlaybookData>(scope, (stored) => {
          const before = stored ?? emptyPlaybook();
          if (!validPlaybook(before)) throw Error();
          // A confirmed save belongs to the original account even if the user
          // immediately closes this workspace to start another attempt.
          const after = edit(before);
          if (!validPlaybook(after)) throw Error();
          accepted = after !== before;
          return after;
        });
        if (current.current !== scope) return accepted;
        if (accepted) channel.current?.postMessage(null);
        await load();
        return accepted;
      } catch {
        if (current.current === scope) setSaved({ key: scope, data: blank, error: failure });
        return false;
      } finally {
        if (current.current === scope) setPending((v) => Math.max(0, v - 1));
      }
    },
    [load, ready, scope],
  );
  // Avoid scanning historic decisions on every bar if the Mentor is closed.
  const project = useMemo(() => {
    let result: ReturnType<typeof playbookView> | undefined;
    return () => (result ??= playbookView(data, cursor, Date.now(), run, notes, false, skipped));
  }, [cursor, run, notes, data, skipped]);
  const sourceIds = useMemo(() => {
    let ids: Set<string> | undefined;
    return () =>
      (ids ??= new Set(
        project().groups.flatMap((g) => g.examples.filter((s) => s.run === run).map((s) => s.note)),
      ));
  }, [run, project]);
  const forSetup = useCallback(
    (setup: StudySetup) => playbookView(data, setup.anchor.time, setup.created, run, notes, true, skipped),
    [run, data, notes, skipped],
  );
  const storeExample = async (example?: PlaybookExample) => {
    const ok = !!example && (await change((prev) => putExample(prev, example)));
    if (scope && scope === current.current && cursor) confirm({ ok, at: example?.available ?? cursor });
    return ok;
  };
  const submit = (note: StudyNote, at = cursor) =>
    storeExample(at && note.anchor.symbol === symbol ? fromStudy(run, note, at, Date.now()) : undefined);
  const submitSkip = (entry: BacktestSkipNote, setup: StudySetup) => {
    return storeExample(
      entry.marketTime === cursor && setup.anchor.symbol === symbol
        ? fromSkipped(run, entry, setup, Date.now())
        : undefined,
    );
  };
  const omit = (example: Pick<PlaybookExample, 'run' | 'note'>) =>
    change((prev) => removeExample(prev, example.run, example.note));
  const withdraw = (note: StudyNote) => omit({ run, note: note.id });
  const save = (key: string, reason: string) => {
    if (cursor === null) return Promise.resolve(false);
    const written = Date.now();
    const revision = data.rules.find((r) => r.pattern === key)?.written;
    return change((prev) =>
      prev.rules.find((r) => r.pattern === key)?.written !== revision
        ? prev
        : saveRule(prev, key, reason, cursor, written),
    );
  };
  const viewAt = useCallback(
    (at: number) =>
      playbookView(data, cursor && Math.min(cursor, at), Date.now(), run, notes, false, skipped),
    [data, cursor, run, notes, skipped],
  );
  const shareChat = ready && data.useWithAstra && data.useInChat === true;
  const chatContext = useCallback(
    (at: number) => {
      if (!shareChat || !astra || !cursor || scope !== current.current || pending) return;
      return playbookContext(viewAt(at));
    },
    [shareChat, astra, cursor, scope, pending, viewAt],
  );
  const canPropose = !!scope && ready && astra && data.useWithAstra;
  async function propose(key: string, signal: AbortSignal) {
    if (!canPropose || !cursor || playing || scope !== current.current || pending)
      throw new MentorFailure('Zastav replay a zkontroluj sdílení Playbooku s Astrou.');
    const input = synthesisInput(project(), symbol, cursor, key);
    if (!input) throw new MentorFailure('Ulož do Playbooku vlastní vysvětlení vstupu.');
    try {
      const reply = await askChatGPT(
        owner,
        key === 'general'
          ? 'Porovnej moje důvody a zkus stručně popsat moji strategii.'
          : 'Jaké pravidlo podle mých důvodů u této situace používám?',
        input,
        signal,
        () => {},
        'playbook',
      );
      signal.throwIfAborted();
      const proposal = parseSuggestion(reply);
      if (!proposal)
        throw new MentorFailure('Návrh Astry neměl správný formát. Tvoje pravidla zůstala beze změny.');
      return proposal;
    } catch (error) {
      if (!signal.aborted && error instanceof MentorFailure && (error.status === 401 || error.status === 403))
        expired();
      throw error;
    }
  }
  return {
    ready,
    loading: !!scope && !state,
    error: state?.error,
    pending,
    receipt: cursor && receipt && receipt.at <= cursor ? receipt : undefined,
    dismissReceipt: () => confirm(undefined),
    get view() {
      return project();
    },
    propose,
    method: data.method,
    activeCoach: ready && data.activeCoach === true,
    setActiveCoach: (enabled: boolean) => change((prev) => ({ ...prev, activeCoach: enabled })),
    reviewImage: ready && data.useWithAstra && data.reviewImage === true,
    setReviewImage: (enabled: boolean) =>
      change((prev) => ({ ...prev, reviewImage: enabled && prev.useWithAstra })),
    approve: (key: Principle, add: boolean) => change((prev) => setMethod(prev, [key], add)),
    afterTrade: ready && data.useWithAstra && data.afterTrade === true,
    setAfterTrade: (enabled: boolean) =>
      change((prev) => ({ ...prev, afterTrade: enabled && prev.useWithAstra })),
    confirmEntry: (
      entry: ClosedEntry,
      original: PlaybookExample | undefined,
      value: string,
      kind: 'confirmed' | 'corrected' | 'manual',
      approved: Principle[] = [],
    ) => {
      if (cursor == null || entry.run !== run || entry.symbol !== symbol) return Promise.resolve(false);
      return change((prev) => {
        const updated = acceptReflection(prev, entry, original, value, cursor, Date.now(), kind);
        return updated === prev ? prev : setMethod(updated, approved, true);
      });
    },
    canPropose,
    drawings: ready ? data.drawings ?? noInk : noInk,
    saveDrawings: (before: InkMemory, after: InkMemory) => change(prev =>
      JSON.stringify(prev.drawings ?? noInk)===JSON.stringify(before) ? {...prev,drawings:after}:prev),
    playing,
    forSetup,
    run,
    cursor,
    name: strategyName(strategy) || 'Volný replay',
    symbol,
    get sourceIds() {
      return sourceIds();
    },
    submit,
    submitSkip,
    omit,
    withdraw,
    save,
    load,
    chatContext,
    viewAt,
    share: ready && data.useWithAstra,
    shareChat,
    setShare: (v: boolean) => change((prev) => setPlaybookSharing(prev, 'astra', v)),
    setShareChat: (v: boolean) => change((prev) => setPlaybookSharing(prev, 'chat', v)),
  };
}
