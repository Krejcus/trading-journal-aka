import type { MouseEvent } from 'react';

/** Po kliknutí myší nesmí přepínač držet fokus, jinak šipky přepínají jeho volby místo krokování replaye.
 *  Ovládání z klávesnice (detail 0) fokus nechává. */
export function blurAfterClick(event: MouseEvent) {
  if (event.detail === 0 || !(event.target instanceof Element)) return;
  const radio = event.target.closest<HTMLElement>('[role=radio], [role=radiogroup] label');
  if (radio) window.setTimeout(() => (document.activeElement as HTMLElement | null)?.blur(), 0);
}
