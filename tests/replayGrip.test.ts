import { afterEach, describe, expect, it, vi } from 'vitest';
import { trackReplayGrip } from '../hooks/useReplayGrip';

function fixture(overrides: Partial<PointerEvent> = {}) {
  const page = new EventTarget();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('window', page);
  vi.stubGlobal('document', doc);
  let captured: number | undefined;
  const handle = {
    hasPointerCapture: (id: number) => captured === id,
    setPointerCapture: (id: number) => { captured = id; },
    releasePointerCapture: () => { captured = undefined; },
  };
  const start = { clientX: 20, clientY: 23, pointerId: 7, isPrimary: true, button: 0, pointerType: 'mouse', ...overrides };
  const emit = (type: string, patch: Record<string, unknown> = {}) => {
    const event = Object.assign(new Event(type, { cancelable: true }), start, patch);
    (type === 'visibilitychange' ? doc : page).dispatchEvent(event);
    return event;
  };
  const move = vi.fn();
  const finish = vi.fn();
  const clean = trackReplayGrip(handle, start, move, finish);
  const drag = () => emit('pointermove', { clientY: 91 });
  return { emit, drag, clean, doc, move, finish, current: () => captured };
}

afterEach(() => vi.unstubAllGlobals());

describe('replay toolbar drag', () => {
  it.each([{ button: 1 }, { button: 2 }, { isPrimary: false }])('ignores a non-primary grip %j', options => {
    const grip = fixture(options);
    grip.drag();
    grip.emit('pointerup');
    expect(grip.move).not.toHaveBeenCalled();
    expect(grip.finish).not.toHaveBeenCalled();
    expect(grip.current()).toBeUndefined();
  });

  it.each(['mouse', 'touch'])('does not pin a toolbar after a %s tap', pointerType => {
    const grip = fixture({ pointerType });
    grip.emit('pointermove', { clientX: pointerType === 'touch' ? 25 : 23 });
    grip.emit('pointerup');
    expect(grip.move).not.toHaveBeenCalled();
    expect(grip.finish).not.toHaveBeenCalled();
    expect(grip.current()).toBeUndefined();
  });

  it('only accepts movement and release from the active pointer', () => {
    const grip = fixture();
    expect(grip.current()).toBe(7);
    grip.emit('pointermove', { pointerId: 22, clientY: 777 });
    grip.drag();
    grip.emit('pointerup', { pointerId: 22 });
    expect(grip.finish).not.toHaveBeenCalled();
    grip.emit('pointerup');
    grip.drag();
    grip.emit('lostpointercapture');
    expect(grip.finish.mock.calls).toEqual([[true]]);
    expect(grip.move).toHaveBeenCalledTimes(1);
    expect(grip.current()).toBeUndefined();
  });

  it.each(['pointercancel', 'keydown', 'lostpointercapture', 'blur', 'pagehide', 'visibilitychange', 'pointerdown'])(
    'cancels the drag on %s and ignores later movement', type => {
      const grip = fixture();
      grip.drag();
      if (type === 'visibilitychange') grip.doc.hidden = true;
      const event = grip.emit(type, { key: 'Escape', pointerId: type === 'pointerdown' ? 8 : 7 });
      if (type === 'keydown') expect(event.defaultPrevented).toBe(true);
      grip.drag();
      grip.emit('pointerup');
      expect(grip.move).toHaveBeenCalledTimes(1);
      expect(grip.finish.mock.calls).toEqual([[false]]);
      expect(grip.current()).toBeUndefined();
    });

  it('tears down a disappearing grip without persisting or touching unmounted state', () => {
    const grip = fixture();
    grip.drag();
    grip.clean();
    grip.clean();
    grip.emit('blur');
    grip.drag();
    grip.emit('pointerup');
    expect(grip.move).toHaveBeenCalledTimes(1);
    expect(grip.finish).not.toHaveBeenCalled();
    expect(grip.current()).toBeUndefined();
  });
});
