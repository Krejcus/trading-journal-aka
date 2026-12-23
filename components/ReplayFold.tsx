import React, { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GlassPopupAnchor, GlassPopupSurface, useGlassPopup } from './at-glass/glassUi';
import { useKeepInViewport } from '../hooks/useKeepInViewport';

type Place = 'time' | 'indicators' | 'order' | 'journal';
type Glass = ReturnType<typeof useGlassPopup>;
const Folds = createContext<Record<Place, Glass> | null>(null);

export function useReplayFolds() { return useContext(Folds) !== null; }

// The chart toolbar, order dock and journal are separate React branches.
// Each trigger and panel share one native spring, even across branches.
export function ReplayFolds({ children }: React.PropsWithChildren) {
  const time = useGlassPopup({ opening: 'grow' });
  const indicators = useGlassPopup({ opening: 'grow' });
  const order = useGlassPopup({ opening: 'grow' });
  const journal = useGlassPopup({ opening: 'grow' });
  const value = useMemo(() => ({ time, indicators, order, journal }), [time, indicators, order, journal]);
  return <Folds.Provider value={value}>{children}</Folds.Provider>;
}

export function FoldAnchor({ place }: { place: Place }) {
  const popup = useContext(Folds)?.[place];
  return popup ? <GlassPopupAnchor popup={popup} /> : null;
}

type Props = React.PropsWithChildren<{ place: Place; open: boolean; dismiss?: () => void }>;

export function ReplayFold({ place, open, dismiss, children }: Props) {
  const popup = useContext(Folds)?.[place];
  const [present, setPresent] = useState(open);
  const panel = useRef<HTMLDivElement>(null);
  const top = place === 'time' || place === 'indicators';
  useKeepInViewport(panel, !!popup && top && open);
  useLayoutEffect(() => {
    if (!popup) return;
    if (open) { setPresent(true); return; }
    if (!present) return;
    // The library finishes its hold animation once the surface reaches the
    // trigger. Reduced motion and WebGL fallback have no hold to wait for.
    const hold = panel.current?.querySelector(':scope > [data-glass-hold]')?.getAnimations()[0];
    if (!hold) { setPresent(false); return; }
    let cancelled = false;
    const finish = () => { if (!cancelled) setPresent(false); };
    void hold.finished.then(finish, finish);
    const guard = window.setTimeout(finish, 1200);
    return () => { cancelled = true; window.clearTimeout(guard); };
  }, [popup, open, present]);
  useLayoutEffect(() => {
    if (!popup || !open || !dismiss) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.target instanceof HTMLInputElement) return;
      event.stopPropagation();
      event.preventDefault();
      dismiss();
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [popup, open, dismiss]);
  const keep = place === 'order';
  if (!popup) return open || keep ? <>{children}</> : null;
  if (!open && !present && !keep) return null;
  return (
    <div ref={panel} data-replay-fold={place} data-glass-popup="" data-glass-skip=""
      data-side={top ? 'bottom' : 'top'} data-open={open ? '' : undefined}
      data-ending-style={!open && present ? '' : undefined}
      hidden={!open && !present} inert={!open}>
      {(open || present) && <GlassPopupSurface popup={popup} />}
      <div key="body" data-glass-list="">{children}{(open || present) && <ReplayContents />}</div>
    </div>
  );
}

// A popup can be portalled. Bind only its own list, for the lifetime of the
// surface. The kit writes the exact animated lens rectangle to the shadow
// before paint, including spring reversals and viewport adjustments.
function followLens(marker: HTMLSpanElement | null) {
  const panel = marker?.closest<HTMLElement>('[data-glass-popup]');
  const list = marker?.closest<HTMLElement>('[data-glass-list]');
  const shadow = panel?.querySelector<HTMLElement>(':scope > [data-glass-card-shadow]');
  if (!panel || !list || !shadow) return;
  // A touch can arrive a frame after the finger first hits the screen. Do not
  // move another timeframe under it while a short choice menu expands.
  // At the start of the spring, moving rows can pass over the drawing
  // rail even when transparent and intercept a rapid click on the next tool.
  const fixedRows = panel.matches('.replay-drawing-menu')
    || (panel.matches('.replay-options') && window.matchMedia?.('(any-pointer: coarse)').matches);
  const draw = () => {
    const bounds = shadow.style;
    if (!bounds.inset) return;
    const top = parseFloat(bounds.top), bottom = parseFloat(bounds.bottom);
    const left = parseFloat(bounds.left), right = parseFloat(bounds.right);
    const width = panel.clientWidth, height = panel.clientHeight;
    if (!width || !height) return;
    const w = width - left - right, h = height - top - bottom;
    const fraction = Math.min(w / width, h / height);
    const progress = Math.max(0, Math.min(1, (fraction - .48) / .48));
    const visible = progress * progress * (3 - 2 * progress);
    // Uniform scaling preserves type proportions. Round off the corners in
    // local coordinates so even a tall order form stays inside the lens.
    const scale = fixedRows ? 1 : Math.max(.45, Math.min(1, fraction));
    const radius = (parseFloat(bounds.borderRadius) || 0) / scale;
    const style = list.style;
    style.setProperty('--replay-size', String(scale));
    style.setProperty('--replay-shift', fixedRows ? '0 0' : (left - right) / 2 + 'px ' + (top - bottom) / 2 + 'px');
    const inset = fixedRows ? [top, right, bottom, left].map(n => Math.max(0, n) + 'px').join(' ') : '0';
    style.setProperty('--replay-mask', 'inset(' + inset + ' round ' + radius + 'px)');
    style.setProperty('--replay-reveal', String(visible));
  };
  const observer = new MutationObserver(draw);
  observer.observe(shadow, { attributes: true, attributeFilter: ['style'] });
  list.dataset.replayMoving = '';
  draw();
  return () => {
    observer.disconnect();
    delete list.dataset.replayMoving;
    for (const name of ['size', 'shift', 'mask', 'reveal']) list.style.removeProperty('--replay-' + name);
  };
}

export function ReplayContents() {
  const enabled = useContext(Folds);
  return enabled ? <span ref={followLens} hidden aria-hidden /> : null;
}
