import { useSyncExternalStore } from 'react';

/**
 * Nový mentor v replayi backtestu. Výchozí vypnuto, platí jen s novým vzhledem replaye
 * (karta a panel stojí na jeho rozložení). Vypnutý nechává původní Astru beze změny.
 */
const KEY = 'alphatrade.replay.newMentor';
const PAUSE_KEY = 'alphatrade.replay.newMentor.pause';
const ARROW_KEY = 'alphatrade.replay.newMentor.arrow';
const listeners = new Set<() => void>();
const read = (key: string, fallback: boolean): boolean => {
  try { const saved = window.localStorage.getItem(key); return saved === null ? fallback : saved === '1'; } catch { return fallback; }
};
const state = { enabled: typeof window !== 'undefined' && read(KEY, false), pause: typeof window === 'undefined' || read(PAUSE_KEY, true), arrow: typeof window !== 'undefined' && read(ARROW_KEY, false), edge: null as number | null };
const notify = () => listeners.forEach(listener => listener());

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key !== KEY && event.key !== PAUSE_KEY && event.key !== ARROW_KEY && event.key !== null) return;
    state.enabled = read(KEY, false); state.pause = read(PAUSE_KEY, true); state.arrow = read(ARROW_KEY, false); notify();
  });
}
const write = (key: string, next: boolean) => { try { window.localStorage.setItem(key, next ? '1' : '0'); } catch { /* jen do zavření stránky */ } notify(); };
export const setNewMentor = (next: boolean): void => { state.enabled = next; write(KEY, next); };
export const setMentorPause = (next: boolean): void => { state.pause = next; write(PAUSE_KEY, next); };
export const setMentorArrow = (next: boolean): void => { state.arrow = next; write(ARROW_KEY, next); };
/** Levá hrana otevřeného rozhovoru na obrazovce, `null` = zavřený. */
export const setChatEdge = (next: number | null): void => { if (state.edge === next) return; state.edge = next; notify(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useNewMentor = (): boolean => useSyncExternalStore(subscribe, () => state.enabled, () => false);
/** Smí mentor zastavit replay? */
export const useMentorPause = (): boolean => useSyncExternalStore(subscribe, () => state.pause, () => true);
/** Scénář u levelu jen šipkou místo svíček. */
export const useMentorArrow = (): boolean => useSyncExternalStore(subscribe, () => state.arrow, () => false);
export const useChatEdge = (): number | null => useSyncExternalStore(subscribe, () => state.edge, () => null);
