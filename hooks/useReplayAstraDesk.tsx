import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { createPortal } from 'react-dom';
import { Eye, EyeOff, X, PencilLine } from 'lucide-react';
import { getBacktestRunOwnerId } from '../services/backtestRunService';
import { personalReplayKey } from '../services/replayPersonal';
import type { StudyBook } from './useReplayStudy';
import type { BacktestRun } from '../services/backtestTypes';
import type { MentorBar } from '../services/replayMentor';
import type { ReadMentorChart } from '../services/replaySight';
import { inkTime, type InkDecision, type InkKind, type ViewMode } from '../services/replayAstraInk';
import { inkEntries } from '../services/replayInkSession';
import type { DrawingController, PaintedMark } from '../components/ReplayAstraChart';
const ReplayAstraDesk = React.lazy(() =>
  import('../components/ReplayAstraDesk').then((m) => ({ default: m.ReplayAstraDesk })),
);

type Request = { key: string; at: number; source?: string; mode?: ViewMode; kind?: InkKind };
type Pin = Request & { d: InkDecision; marks: PaintedMark[]; hidden?: boolean; memory: string };
type Args = {
  run: BacktestRun;
  bars: readonly MentorBar[];
  owner: string | null;
  study: StudyBook;
  enabled: boolean;
  dark: boolean;
  chart: MutableRefObject<ReadMentorChart | null>;
  pause: () => void;
  focus: (t: number) => void;
  closeMentor: () => void;
};
function Modal({ close, children }: { close: () => void; children: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return createPortal(
    <dialog
      className="ai28-dialog"
      aria-label="Kresby Astry"
      ref={dialog}
      onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {children}
    </dialog>,
    document.body,
  );
}
function options(run: BacktestRun, at: number) {
  const next = inkEntries(run);
  for (const side of ['buy', 'sell'] as const)
    next.push({
      source: JSON.stringify([run.id, 'analysis', side, at]),
      run: run.id,
      time: at,
      symbol: run.executionSymbol,
      side,
      analysis: true,
    });
  return next;
}
export function useReplayAstraDesk({
  run,
  bars,
  owner,
  study,
  enabled,
  dark,
  chart,
  pause,
  focus,
  closeMentor,
}: Args) {
  const [request, set] = useState<Request>();
  const [pin, attach] = useState<Pin>();
  const { replay } = run.runtimeState;
  const book = study.playbook,
    at = replay.cursorTime;
  const key =
    enabled && at != null && replay.phase === 'active'
      ? personalReplayKey(owner, getBacktestRunOwnerId(run), run)
      : '';
  const memory = pin ? JSON.stringify([book.share, book.drawings]) : '';
  const desk = !!key && request?.key === key && request.at === at && !replay.playing;
  const entries = useMemo(() => {
    if (!desk || at == null) return [];
    const choices = options(run, at);
    if (pin?.key === key && pin.d.analysis && pin.d.time < at && pin.source === request?.source)
      choices.unshift(pin.d);
    return choices;
  }, [desk, at, run, pin, key, request]);
  const d = request?.source ? entries.find((e) => e.source === request.source) : entries[0];
  const pinned =
    pin &&
    key &&
    pin.key === key &&
    at != null &&
    pin.at <= at &&
    memory === pin.memory &&
    !study.hidden &&
    book.ready &&
    at - pin.at < 86400
      ? pin
      : undefined;
  useEffect(() => {
    if (request && (!key || request.key !== key || request.at !== at || replay.playing || !d)) set(undefined);
    if (pin && !pinned) attach(undefined);
  }, [key, request, at, replay.playing, pin, pinned, d]);
  function open(source?: string, mode?: ViewMode, kind?: InkKind) {
    if (!key || at == null) return;
    if (replay.playing) pause();
    closeMentor();
    set({ key, at, source, mode, kind });
  }
  const layer = useMemo(() => {
    if (!pinned || pinned.hidden) return;
    const tools: DrawingController = {
      marks: pinned.marks,
      visible: true,
      onVisible: () => attach({ ...pinned, hidden: true }),
      pick: (c) => open(pinned.source, pinned.mode, c.kind),
    };
    return { symbol: pinned.d.symbol, tools };
  }, [pinned, at, replay.playing, key]);
  const close = () => set(undefined);
  const surface =
    desk && d && at != null ? (
      <Modal close={close}>
        <React.Suspense fallback={<div className="ai28-load">Připravuji graf…</div>}>
          <ReplayAstraDesk
            key={JSON.stringify([key, at, d.source, request.mode, request.kind])}
            bars={bars}
            decision={d}
            book={book}
            at={at}
            dark={dark}
            close={close}
            inspector={{
              mode: request.mode,
              kind: request.kind,
              entries,
              select: (source) => open(source),
              owner,
              enabled: study.access === 'astra',
              stamp: () => {
                const p = chart.current?.(at);
                return JSON.stringify([key, at, p?.market, p?.frame, p?.selected, p?.drawings, p?.painted]);
              },
              pin: (mode, marks) => {
                if (!marks.length) return;
                attach({
                  key,
                  at,
                  source: d.source,
                  d,
                  marks,
                  mode,
                  memory: JSON.stringify([book.share, book.drawings]),
                });
                study.hide(false);
                close();
                if (d.time !== at) focus(d.time);
              },
            }}
          />
        </React.Suspense>
      </Modal>
    ) : null;
  const toolbar = pinned ? (
    <div className={'ai28-pin ai28-colors ' + (dark ? '' : 'ai28-light')} data-snapshot-hide="">
      <button
        aria-label={pinned.hidden ? 'Zobrazit vrstvu Astry' : 'Skrýt vrstvu Astry'}
        onClick={() => attach({ ...pinned, hidden: !pinned.hidden })}
      >
        {pinned.hidden ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
      <button aria-label="Upravit kresby Astry" onClick={() => open(pinned.source, pinned.mode)}>
        <PencilLine size={13} />
        Astra · {inkTime(pinned.d.time)}
      </button>
      <button aria-label="Odepnout kresby Astry" onClick={() => attach(undefined)}>
        <X size={14} />
      </button>
    </div>
  ) : null;
  return { draw: key ? open : undefined, layer, surface, toolbar };
}
