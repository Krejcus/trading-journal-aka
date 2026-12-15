// Automatické schovávání docku jako na Macu. Počítač s myší: dock je schovaný pod spodním okrajem,
// vyjede, když ukazatel dojede k okraji, a schová se chvíli po odjetí. Dotyk: schová se při scrollu
// dolů, vrátí se při scrollu nahoru, na začátku a konci stránky nebo klepnutím na linku u okraje.
// Nikdy se neschová při otevřeném menu „…“, při tažení čočky ani když je v něm fokus z klávesnice.
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { refreshGlass } from './refreshGlass';

const EDGE = 10;        // px od spodního okraje, kde se dock vysune
const KEEP = 28;        // px nad dockem, kde ještě zůstává vysunutý
const HIDE_DELAY = 450; // ms po odjetí myši

export function useDockAutoHide(enabled: boolean, nav: RefObject<HTMLElement | null>, page: string) {
  const [hidden, setHidden] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  // Fokus drží dock jen při ovládání klávesnicí; po zavření menu klávesou Esc zůstává fokus na „…“
  // a další pohyb myši už dock zase smí schovat.
  const keyboard = useRef(false);
  const busy = useCallback(() => {
    const el = nav.current;
    if (!el) return false;
    return !!el.querySelector('[aria-expanded="true"], [data-glass-moving]') || (keyboard.current && el.contains(document.activeElement));
  }, [nav]);
  const cancel = () => { window.clearTimeout(timer.current); timer.current = undefined; };
  const reveal = useCallback(() => { cancel(); setHidden(false); }, []);
  const hideSoon = useCallback((delay = HIDE_DELAY) => {
    if (timer.current !== undefined) return;
    const run = () => {
      timer.current = undefined;
      if (busy()) { timer.current = window.setTimeout(run, HIDE_DELAY); return; }
      setHidden(true);
    };
    timer.current = window.setTimeout(run, delay);
  }, [busy]);

  useEffect(() => {
    if (!enabled) { reveal(); return; }
    const mouse = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (mouse) {
      hideSoon(1200); // po zapnutí nebo načtení je dock chvíli vidět, ať je jasné, kam zajel
      const key = () => { keyboard.current = true; };
      const focusOut = () => hideSoon();
      const el = nav.current;
      const move = (e: PointerEvent) => {
        if (e.pointerType === 'touch') return;
        keyboard.current = false;
        if (e.buttons !== 0) return; // tažení (čočky i widgetů) stav nemění
        const height = nav.current?.offsetHeight ?? 60;
        const fromBottom = window.innerHeight - e.clientY;
        if (fromBottom <= EDGE) reveal();
        else if (fromBottom > height + 12 + KEEP) hideSoon();
        else cancel();
      };
      const leave = () => hideSoon();
      window.addEventListener('pointermove', move, { passive: true });
      window.addEventListener('keydown', key, true);
      el?.addEventListener('focusout', focusOut);
      document.documentElement.addEventListener('pointerleave', leave);
      return () => { window.removeEventListener('pointermove', move); window.removeEventListener('keydown', key, true); el?.removeEventListener('focusout', focusOut); document.documentElement.removeEventListener('pointerleave', leave); cancel(); };
    }
    const last = new WeakMap<Element, number>();
    const scroll = (e: Event) => {
      const el = e.target instanceof Element ? e.target : document.scrollingElement;
      if (!el || el.clientHeight < window.innerHeight * 0.5) return; // jen hlavní obsah
      const top = el.scrollTop;
      const before = last.get(el);
      if (before === undefined) { last.set(el, top); return; } // první událost je jen výchozí bod
      if (Math.abs(top - before) < 8) return;
      last.set(el, top);
      const atEnd = top + el.clientHeight >= el.scrollHeight - 8;
      if (top < 40 || atEnd || top < before) reveal();
      else if (!busy()) { cancel(); setHidden(true); }
    };
    window.addEventListener('scroll', scroll, { capture: true, passive: true });
    return () => { window.removeEventListener('scroll', scroll, { capture: true }); cancel(); };
  }, [enabled, busy, hideSoon, nav, reveal]);

  // Nová stránka: na dotyku se začíná nahoře a stránka bez scrollu by dock jinak nevrátila.
  useEffect(() => {
    if (enabled && !window.matchMedia('(hover: hover) and (pointer: fine)').matches) reveal();
  }, [enabled, page, reveal]);

  // Skleněné „…“ si pozadí pod sebou vyfotí i mimo obrazovku a po vyjetí by drželo starý snímek
  // (v Safari vidět jako světlý pruh). Knihovna snímek obnoví na událost resize: jednou během
  // vyjíždění a jednou po dosednutí (přechod .at-dock trvá 420 ms).
  const wasHidden = useRef(false);
  useEffect(() => {
    if (hidden) { wasHidden.current = true; return; }
    if (!wasHidden.current) return;
    wasHidden.current = false;
    // Na dotyku se dock vrací uprostřed scrollu: tam jen jednou, ať scroll neškubne.
    const touch = !window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    const ids = (touch ? [460] : [120, 460]).map(ms => window.setTimeout(() => refreshGlass(), ms));
    return () => ids.forEach(id => window.clearTimeout(id));
  }, [hidden]);

  return { hidden: enabled && hidden, reveal };
}
