import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Znaků za vteřinu. Čím víc textu čeká, tím rychleji se píše, takže za odpovědí nezaostává. */
const PACE = 55, CATCH_UP = 1.1;
const shared = (a: string, b: string) => { let i = 0; while (i < a.length && a[i] === b[i]) i += 1; return i; };
/** Emoji je víc znaků, nikdy se neukáže půlka. */
const whole = (text: string, end: number) => (/[\uD800-\uDBFF]/.test(text[end - 1] ?? '') ? end + 1 : end);

/**
 * Text, který se objevuje písmeno po písmeni. `shown` drží, kam už se došlo: odpověď se nejdřív píše
 * průběžně a pak se přesune do deníku, a tam musí plynule pokračovat.
 */
export function TypedText({ text, shown, className, reserve, onGrow, onDone }: { text: string; shown: React.RefObject<string>; className?: string; /** Místo pro celý text drží od začátku, okolí se při psaní nehýbe. */ reserve?: boolean; onGrow?: () => void; onDone?: () => void }) {
  const [end, setEnd] = useState(() => shared(shown.current, text));
  const at = useRef(end), calls = useRef({ onGrow, onDone });
  calls.current = { onGrow, onDone };
  useEffect(() => {
    at.current = Math.min(at.current, shared(shown.current, text));
    if (still()) at.current = text.length;
    let frame = 0, last = performance.now();
    const step = (now: number) => {
      at.current = Math.min(text.length, at.current + Math.max(0, now - last) / 1000 * (PACE + (text.length - at.current) * CATCH_UP));
      last = now;
      const next = whole(text, Math.floor(at.current));
      shown.current = text.slice(0, next);
      setEnd(next);
      if (at.current < text.length) frame = requestAnimationFrame(step); else calls.current.onDone?.();
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [text, shown]);
  useLayoutEffect(() => calls.current.onGrow?.(), [end]);
  return <p className={className} aria-busy={end < text.length || undefined}>{text.slice(0, end)}{reserve && end < text.length && <span className="invisible" aria-hidden>{text.slice(end)}</span>}</p>;
}
