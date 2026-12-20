import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { watchReplayOwner } from '../services/replayAccess';
import { startMentorCall, type MentorCall } from '../services/replayVoice';
import type { VoiceUI, VoiceResult } from '../services/replayVoiceTurns';
import type { ReplaySight } from '../services/replaySight';

export function useReplayCall(options: {
  owner: string | null;
  scope: string;
  cursor: number | null;
  capture: (limit: number) => ReplaySight;
  save: (turn: VoiceResult) => void;
  end: (reason?: string) => void;
  accountChanged: () => void;
}) {
  const { owner, scope, cursor } = options;
  const [voice, display] = useState<VoiceUI>();
  const [muted, setMuted] = useState(false);
  const meter = useRef<HTMLDivElement>(null);
  const call = useRef<MentorCall | null>(null);
  const hangUp = useCallback((reason?: string) => call.current?.hangUp(reason), []);
  const latest = useRef(options);
  useLayoutEffect(() => {
    const prev = latest.current;
    if (scope !== prev.scope || cursor === null || (prev.cursor !== null && cursor < prev.cursor)) {
      call.current?.hangUp('Čas nebo session se změnily. Pro nový kontext spusť nový hovor.');
    }
    latest.current = options;
  });
  useLayoutEffect(() => {
    const unwatch = watchReplayOwner(owner, () => {
      call.current?.hangUp('Přihlášení se změnilo. Hovor skončil.');
      latest.current.accountChanged();
    });
    return () => {
      unwatch();
      call.current?.hangUp();
    };
  }, [owner]);
  const start = () => {
    if (call.current || cursor == null || !owner) return;
    setMuted(false);
    call.current = startMentorCall(owner, {
      capture: (size) => latest.current.capture(size),
      display,
      save: (row) => latest.current.save(row),
      level: (amount) => meter.current?.style.setProperty('--level', amount.toFixed(2)),
      end: (reason) => {
        call.current = null;
        display(undefined);
        latest.current.end(reason);
      },
    });
  };
  return {
    voice,
    muted,
    meter,
    start,
    mute: () => {
      call.current?.mute(!muted);
      setMuted(!muted);
    },
    hangUp,
  };
}
