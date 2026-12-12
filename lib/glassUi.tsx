// Liquid glass (pokus z 12. 12. 2026): skleněný vzhled z knihovny Liquid Glass UI
// (components/liquid-glass, WebGL2). Čistě zobrazovací vrstva: nic z ní nesmí
// rozhodovat o příkazech, LIVE ani kopírce (INV-UI-*). LIVE obrazovka a kopírka ji
// záměrně nepoužívají.
//
// Úrovně: 'off' = původní vzhled, 'controls' = sklo na ovládání (header, menu,
// přepínače, dialogy), 'all' = navíc karty widgetů na dashboardu, 'studio' = celý
// nový skleněný dashboard od nuly (components/glass/GlassStudio.tsx).
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

export type GlassLevel = 'off' | 'controls' | 'all' | 'studio';

const KEY = 'alphatrade.glassUi';
const LEVELS: GlassLevel[] = ['off', 'controls', 'all', 'studio'];

function supportsWebGL2(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return !!canvas.getContext('webgl2');
  } catch {
    return false;
  }
}

function readLevel(): GlassLevel {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw && (LEVELS as string[]).includes(raw)) return raw as GlassLevel;
  } catch { /* soukromý režim apod. */ }
  // Pokusná větev: výchozí je skleněné studio (nový dashboard od nuly).
  return 'studio';
}

type Ctx = { level: GlassLevel; setLevel: (level: GlassLevel) => void; controls: boolean; cards: boolean; studio: boolean; setPaused: (paused: boolean) => void };
const GlassUiContext = createContext<Ctx>({ level: 'off', setLevel: () => {}, controls: false, cards: false, studio: false, setPaused: () => {} });

/** Drží html.colorScheme v souladu s motivem appky (třída light-theme), podle něj kreslí sklo. */
function syncColorScheme() {
  const root = document.documentElement;
  root.style.colorScheme = root.classList.contains('light-theme') ? 'light' : 'dark';
}

export function GlassUiProvider({ children }: { children: React.ReactNode }) {
  const [webgl] = useState(() => (typeof document !== 'undefined' ? supportsWebGL2() : false));
  const [level, setLevelState] = useState<GlassLevel>(() => (webgl ? readLevel() : 'off'));
  // LIVE obrazovka (a cokoli dalšího, co si o to řekne) sklo vypíná úplně.
  const [paused, setPaused] = useState(false);
  const effective: GlassLevel = webgl && !paused ? level : 'off';

  const setLevel = (next: GlassLevel) => {
    setLevelState(next);
    try { localStorage.setItem(KEY, next); } catch { /* ignore */ }
  };

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('glass-ui', effective === 'controls' || effective === 'all');
    root.classList.toggle('glass-ui-cards', effective === 'all');
    if (effective === 'off') return;
    syncColorScheme();
    const observer = new MutationObserver(syncColorScheme);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, [effective]);

  const value = useMemo<Ctx>(() => ({
    level: webgl ? level : 'off',
    setLevel,
    controls: effective === 'controls' || effective === 'all',
    studio: effective === 'studio',
    cards: effective === 'all',
    setPaused,
  }), [level, webgl, effective]);

  return <GlassUiContext.Provider value={value}>{children}</GlassUiContext.Provider>;
}

export const useGlassUi = () => useContext(GlassUiContext);
