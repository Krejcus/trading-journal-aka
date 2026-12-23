import React, { useEffect, useLayoutEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { refreshGlass } from './at-glass/refreshGlass';
import { turnTheme, warmThemeTurn } from './at-glass/themeTurn';
import { useReplayFullLook } from '../services/replayFullLook';

const key = 'alphatrade.replay.theme.v1';

export function readReplayTheme(fallback: boolean): boolean {
  try {
    const saved = localStorage.getItem(key);
    return saved === 'light' ? false : saved === 'dark' ? true : fallback;
  } catch { return fallback; }
}

// The chart, portalled glass controls and Mentor all sample the page theme.
// Restore the host application's palette when leaving the full-screen replay.
export function useReplayTheme(fallback: boolean, enabled: boolean) {
  const [dark, setDark] = useState(() => enabled ? readReplayTheme(fallback) : fallback);
  useLayoutEffect(() => {
    if (!enabled) return;
    const root = document.documentElement;
    const light = root.classList.contains('light-theme');
    const oled = root.classList.contains('oled-theme');
    const scheme = root.style.colorScheme;
    root.classList.toggle('light-theme', !dark);
    root.classList.remove('oled-theme');
    root.style.colorScheme = dark ? 'dark' : 'light';
    refreshGlass(() => {
      for (const effect of document.body.getAnimations?.() ?? []) {
        if ('transitionProperty' in effect && effect.transitionProperty === 'background-color') effect.finish();
      }
    });
    return () => {
      root.classList.toggle('light-theme', light);
      root.classList.toggle('oled-theme', oled);
      root.style.colorScheme = scheme;
      refreshGlass();
    };
  }, [enabled, dark]);

  const label = dark ? 'Přepnout na světlý režim' : 'Přepnout na tmavý režim';
  const fullLook = useReplayFullLook();
  useEffect(() => { if (enabled && fullLook) warmThemeTurn(); }, [enabled, fullLook]);
  const toggle = (event: React.MouseEvent<HTMLButtonElement>) => {
    const next = dark ? 'light' : 'dark';
    const apply = (theme: string) => setDark(theme === 'dark');
    // Nový vzhled: přes obrazovku přejede stejná vlna jako ve zbytku appky.
    if (fullLook) turnTheme(next, event.currentTarget, apply);
    else apply(next);
    try { localStorage.setItem(key, next); } catch { /* session only */ }
  };
  const button = enabled ? (
    <button type="button" aria-label={label} title={label}
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-700 hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-blue-400 dark:text-slate-200 dark:hover:bg-white/10"
      onClick={toggle}>
      {dark ? <Sun size={17} strokeWidth={1.7} /> : <Moon size={16} strokeWidth={1.8} />}
    </button>
  ) : null;
  return { isDark: enabled ? dark : fallback, button };
}
