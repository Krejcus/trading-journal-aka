import { useSyncExternalStore } from 'react';

/**
 * Nový vzhled replaye v backtestu: graf přes celou plochu, plovoucí lišty a jeden spodní řádek.
 * Jen zobrazení, výchozí vypnuto. Platí jen pro backtest session se skleněným vzhledem,
 * LIVE ani detail obchodu ho nečtou.
 */
const KEY = 'alphatrade.replay.fullLook';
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

export function setReplayFullLook(next: boolean): void {
  try { window.localStorage.setItem(KEY, next ? '1' : '0'); } catch { /* jen do zavření stránky */ }
  update(next);
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const useReplayFullLook = (): boolean => useSyncExternalStore(subscribe, () => enabled, () => false);

const WIDE = '(min-width: 1024px)';
const subscribeWide = (listener: () => void) => {
  const query = window.matchMedia?.(WIDE);
  query?.addEventListener('change', listener);
  return () => query?.removeEventListener('change', listener);
};
/** Rozsahy, účet a hodiny se vejdou do jednoho řádku jen na širší obrazovce. */
export const useReplayWideRow = (): boolean =>
  useSyncExternalStore(subscribeWide, () => window.matchMedia?.(WIDE).matches ?? true, () => true);
