/**
 * Pamatuje volbu přepínače widgetu (období, záložka, filtr) v localStorage,
 * aby se po obnovení stránky nevracela na výchozí hodnotu.
 * Čistě zobrazovací preference; nic neřídí obchodování.
 */
import { useCallback, useState } from 'react';

export const WIDGET_CHOICE_PREFIX = 'alphatrade:widget-choice:v1:';

/** Vrátí uloženou hodnotu, jen pokud je mezi povolenými; jinak fallback. */
export function validateChoice<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  return typeof raw === 'string' && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

function readChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    return validateChoice(window.localStorage.getItem(WIDGET_CHOICE_PREFIX + key), allowed, fallback);
  } catch {
    return fallback;
  }
}

export function usePersistentChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => readChoice(key, allowed, fallback));
  const set = useCallback((v: T) => {
    const next = validateChoice(v, allowed, fallback);
    setValue(next);
    try {
      window.localStorage.setItem(WIDGET_CHOICE_PREFIX + key, next);
    } catch {
      /* úložiště nedostupné (soukromý režim, kvóta) — volba platí jen do obnovení */
    }
    // allowed bývá konstanta; klíč a fallback se nemění
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, fallback]);
  return [value, set];
}
