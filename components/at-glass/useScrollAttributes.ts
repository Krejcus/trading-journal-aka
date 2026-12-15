// Horní lišta skleněného vzhledu (pilulka ve stylu docku) se při scrollu přisaje k okraji.
import { useEffect } from 'react';

/** Stav scrollu pro lištu bez překreslování Reactu: na <html> jen data-at-scrolled (0/1), přepočet jednou za snímek (rAF). Styl pak řeší CSS (transform/opacity). */
export function useScrollAttributes(enabled: boolean) {
  useEffect(() => {
    const root = document.documentElement;
    if (!enabled) { delete root.dataset.atScrolled; return; }
    let frame = 0; let pending: Element | null = null;
    const apply = () => {
      frame = 0;
      const el = pending; if (!el) return;
      const top = el.scrollTop;
      const scrolled = top > 48 ? '1' : '0';
      if (root.dataset.atScrolled !== scrolled) root.dataset.atScrolled = scrolled;
    };
    const onScroll = (e: Event) => {
      const el = e.target instanceof Element ? e.target : document.scrollingElement;
      if (!el || el.clientHeight < innerHeight * 0.5) return; // jen hlavní obsah, ne malé posuvné prvky
      pending = el;
      if (!frame) frame = requestAnimationFrame(apply);
    };
    addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => { removeEventListener('scroll', onScroll, { capture: true }); if (frame) cancelAnimationFrame(frame); delete root.dataset.atScrolled; };
  }, [enabled]);
}
