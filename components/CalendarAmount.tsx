import { useContext, useLayoutEffect, useRef } from 'react';
import { easeOutCubic } from '../lib/countUp';
import { MotionReadyContext } from './CountUpText';

interface CalendarAmountProps {
  /** Konečný text, po doběhnutí je vidět přesně on. */
  text: string;
  value: number | null;
  /** Jednotka částky; při její změně se počítá znovu od nuly. */
  unit: string;
  format: (value: number) => string;
  /** Bez pohybu, například v měsíci, který právě odjíždí. */
  still?: boolean;
}
const DURATION = 900, FIRST_DELAY = 150;

/**
 * Částka v kalendáři dojede na novou hodnotu stejně jako čísla v KPI kartách (`CountUpText`).
 * Počítá se skutečná hodnota, takže projde i mezi „$518“ a „$1.3k“, a text se přepisuje přímo, bez překreslování kalendáře.
 */
export default function CalendarAmount({ text, value, unit, format, still = false }: CalendarAmountProps) {
  const ref = useRef<HTMLSpanElement>(null), seen = useRef({ value: 0, unit }), print = useRef(format);
  const ready = useContext(MotionReadyContext);
  useLayoutEffect(() => { print.current = format; });
  useLayoutEffect(() => {
    const el = ref.current!, from = seen.current.unit === unit ? seen.current.value : 0;
    seen.current = { value: from, unit };
    if (still || value === null || from === value || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { seen.current.value = value ?? 0; el.textContent = text; return; }
    el.textContent = print.current(from);
    if (!ready) return;
    const start = performance.now() + (from === 0 ? FIRST_DELAY : 0);
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.max(0, (now - start) / DURATION);
      if (t >= 1) { seen.current.value = value; el.textContent = text; return; }
      const at = from + (value - from) * easeOutCubic(t), next = print.current(at);
      seen.current.value = at;
      if (el.textContent !== next) el.textContent = next;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [text, value, unit, still, ready]);
  return <span ref={ref} data-amount={text}>{text}</span>;
}
