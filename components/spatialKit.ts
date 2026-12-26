import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** Společný základ prostorových widgetů: barvy ploch, pohyb a měření. Pohled je vždy zepředu, hloubka jde jen dozadu. */
export type Tone = 'win' | 'loss' | 'even' | 'warn' | 'muted';

/** Líc nahoře a dole, horní plocha, bok. */
export const PAINT: Record<Tone, [string, string, string, string]> = {
  warn: ['#eeab36', '#cd8619', '#f7cd80', '#875409'],
  win: ['#14c08a', '#0c9a6c', '#58d9ac', '#086245'], loss: ['#f2476a', '#c92c4a', '#fb8c9e', '#861a30'], even: ['#4a8cf7', '#2f6ad8', '#8db9fb', '#1d4796'], muted: ['#6b7a90', '#526074', '#9aa8bb', '#38434f'],
};
export const toneOf = (value: number): Tone => (value > 0 ? 'win' : value < 0 ? 'loss' : 'muted');
export type Point = [number, number];
export const poly = (points: Point[]) => points.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
export const ease = (v: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, v)), 3);
const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Nový tvar vyroste, stejně dlouhá data se do nových hodnot přelijí. Po doběhnutí se nic nepřekresluje. */
export const useMotion = (target: number[]): { values: number[]; grow: number } => {
  const key = target.map(v => v.toFixed(4)).join();
  const now = useRef({ values: target, grow: 0 }), [shown, setShown] = useState(now.current);
  useEffect(() => {
    const next = key ? key.split(',').map(Number) : [], from = now.current, same = from.grow > 0 && from.values.length === next.length;
    const put = (values: number[], grow: number) => { now.current = { values, grow }; setShown(now.current); };
    if (calm()) { put(next, 1); return; }
    let frame = 0, start = 0; const wait = same ? 0 : 180, long = same ? 600 : 950;
    const step = (time: number) => {
      start ||= time; const t = Math.max(0, Math.min(1, (time - start - wait) / long)), k = ease(t);
      put(same ? next.map((v, i) => from.values[i] + (v - from.values[i]) * k) : next, same ? from.grow + (1 - from.grow) * k : t);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step); return () => cancelAnimationFrame(frame);
  }, [key]);
  return shown;
};

/** Rozměr prvku v pixelech, sleduje změny. */
export const useSize = <T extends HTMLElement>(): [RefObject<T | null>, number, number] => {
  const ref = useRef<T>(null), [size, setSize] = useState<[number, number]>([0, 0]);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return; const read = () => setSize([el.clientWidth, el.clientHeight]);
    read(); const watch = new ResizeObserver(read); watch.observe(el); return () => watch.disconnect();
  }, []);
  return [ref, size[0], size[1]];
};
