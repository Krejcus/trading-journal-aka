import { useSyncExternalStore } from 'react';

/**
 * 3D vzhled dashboardových widgetů: vznášející se kalendář a equity křivka s hloubkou.
 * Jen zobrazení, výchozí vypnuto, uloženo na zařízení. Čísla, filtry ani kliknutí se nemění.
 */
const KEY = 'alphatrade.dashboard.widgets3d';
const listeners = new Set<() => void>();

const read = (): boolean => {
  try { return window.localStorage.getItem(KEY) === '1'; } catch { return false; }
};
let enabled = typeof window !== 'undefined' && read();

const update = (next: boolean) => {
  if (enabled === next) return;
  enabled = next;
  listeners.forEach(listener => listener());
};

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => { if (event.key === KEY || event.key === null) update(read()); });
}

export function setWidgets3d(next: boolean): void {
  try { window.localStorage.setItem(KEY, next ? '1' : '0'); } catch { /* jen do zavření stránky */ }
  update(next);
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const useWidgets3d = (): boolean => useSyncExternalStore(subscribe, () => enabled, () => false);

/** Natočení 3D pohledu zůstává i po přepnutí měsíce nebo novém otevření. Neznámé či poškozené hodnoty = výchozí pohled. */
export function readView<T extends Record<string, number>>(name: string, home: T): T {
  try {
    const saved = JSON.parse(window.localStorage.getItem(`${KEY}.${name}`) ?? 'null') as Record<string, unknown> | null;
    return Object.fromEntries(Object.entries(home).map(([key, value]) => [key, Number.isFinite(saved?.[key]) ? saved![key] : value])) as T;
  } catch { return { ...home }; }
}

export function saveView(name: string, view: Record<string, number>): void {
  try { window.localStorage.setItem(`${KEY}.${name}`, JSON.stringify(view)); } catch { /* jen do zavření stránky */ }
}

/** Návrhy podoby equity křivky (`components/equityLooks.ts`). Po Filipově výběru zůstane jen jeden. */
export type EquityLook = 'filament' | 'mirror' | 'veil' | 'groove' | 'float' | 'dust';
let equityLook: EquityLook = 'filament';
export function setEquityLook(next: EquityLook): void { equityLook = next; listeners.forEach(listener => listener()); }
export const useEquityLook = (): EquityLook => useSyncExternalStore(subscribe, () => equityLook, () => 'filament');
