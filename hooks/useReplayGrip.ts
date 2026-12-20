import { useCallback, useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';

type GripStart = Pick<PointerEvent, 'pointerId' | 'isPrimary' | 'button' | 'clientX' | 'clientY' | 'pointerType'>;

/** Clicking the grip must keep automatic positioning. Commit only an actual
 * drag by the original pointer. Abort and detach on interruption or unmount. */
export function trackReplayGrip(
  target: Pick<HTMLElement, 'setPointerCapture' | 'hasPointerCapture' | 'releasePointerCapture'>, start: GripStart,
  move: (event: PointerEvent) => void, finish: (commit: boolean) => void,
): () => void {
  if (start.button !== 0 || !start.isPrimary) return () => {};
  const scope = new AbortController();
  const options = { capture: true, signal: scope.signal };
  const id = start.pointerId;
  const threshold = start.pointerType === 'touch' ? 6 : 4;
  let dragging = false;
  const detach = () => {
    if (scope.signal.aborted) return;
    scope.abort();
    if (target.hasPointerCapture?.(id)) target.releasePointerCapture(id);
  };
  const end = (commit: boolean) => {
    if (scope.signal.aborted) return;
    detach();
    if (dragging) finish(commit);
  };
  const interrupt = () => end(false);
  const cancel = (event: PointerEvent) => { if (event.pointerId === id) interrupt(); };
  window.addEventListener('pointermove', event => {
    if (event.pointerId !== id) return;
    if (!dragging && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < threshold) return;
    dragging = true;
    move(event);
  }, options);
  window.addEventListener('pointerup', event => {
    if (event.pointerId === id) end(event.button === 0);
  }, options);
  window.addEventListener('pointercancel', cancel, options);
  window.addEventListener('lostpointercapture', cancel, options);
  window.addEventListener('pointerdown', event => { if (event.pointerId !== id) interrupt(); }, options);
  window.addEventListener('blur', interrupt, { signal: scope.signal });
  window.addEventListener('pagehide', interrupt, options);
  document.addEventListener('visibilitychange', () => { if (document.hidden) interrupt(); }, options);
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    interrupt();
  }, options);
  try { target.setPointerCapture(id); } catch { /* Continue tracking in this window. */ }
  return detach;
}

export function useReplayGrip() {
  const clean = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => clean.current?.(), []);
  return useCallback((event: ReactPointerEvent<HTMLElement>, move: (event: PointerEvent) => void, finish: (commit: boolean) => void) => {
    clean.current?.();
    clean.current = trackReplayGrip(event.currentTarget, event, move, finish);
  }, []);
}
