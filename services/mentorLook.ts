import { useSyncExternalStore } from 'react';
import type { InkMark } from './mentorTalk';

/**
 * Nový mentor v replayi backtestu. Výchozí vypnuto, platí jen s novým vzhledem replaye
 * (karta a panel stojí na jeho rozložení). Vypnutý nechává původní Astru beze změny.
 */
const KEY = 'alphatrade.replay.newMentor';
const PAUSE_KEY = 'alphatrade.replay.newMentor.pause';
const ARROW_KEY = 'alphatrade.replay.newMentor.arrow';
/** Připomínka, která patří k místu v grafu. */
export interface MentorCall { id: string; marks: readonly InkMark[] }
/** Kde na obrazovce to místo je a kam vedle něj patří zpráva. `up` = zpráva je nad ním. */
export interface CallSpot { id: string; x: number; y: number; left: number; edge: number; up: boolean }
const listeners = new Set<() => void>();
const read = (key: string, fallback: boolean): boolean => {
  try { const saved = window.localStorage.getItem(key); return saved === null ? fallback : saved === '1'; } catch { return fallback; }
};
const state = { enabled: typeof window !== 'undefined' && read(KEY, false), pause: typeof window === 'undefined' || read(PAUSE_KEY, true), arrow: typeof window !== 'undefined' && read(ARROW_KEY, false), edge: null as number | null, call: null as MentorCall | null, spot: null as CallSpot | null, drawing: false };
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
/** Zavřená Astra řekne, o čem mluví, a graf odpoví, kde to je. `null` = místo není vidět nebo u něj není volno. */
export const setMentorCall = (next: MentorCall | null): void => { if (state.call === next) return; state.call = next; state.spot = null; notify(); };
export const useMentorCall = (): MentorCall | null => useSyncExternalStore(subscribe, () => state.call, () => null);
export const setCallSpot = (next: CallSpot | null): void => {
  const old = state.spot;
  if (old === next || (old && next && (Object.keys(next) as (keyof CallSpot)[]).every(key => old[key] === next[key]))) return;
  state.spot = next; notify();
};
/** Kolik obrazovky dole zakrývá rozhovor na telefonu. Během tahu se mění v každém snímku, proto jde mimo React. */
const sheet = { cover: 0, watchers: new Set<(cover: number, resting: boolean) => void>() };
export const setSheetCover = (cover: number, resting: boolean): void => { if (!resting && sheet.cover === cover) return; sheet.cover = cover; sheet.watchers.forEach(tell => tell(cover, resting)); };
export const watchSheetCover = (tell: (cover: number, resting: boolean) => void): (() => void) => { sheet.watchers.add(tell); tell(sheet.cover, true); return () => { sheet.watchers.delete(tell); }; };
/** Kreslíš zrovna do grafu? Mentor si pak vezme tužku taky. */
export const setMentorDrawing = (next: boolean): void => { if (state.drawing === next) return; state.drawing = next; notify(); };
export const useMentorDrawing = (): boolean => useSyncExternalStore(subscribe, () => state.drawing, () => false);
export const readCallSpot = (): CallSpot | null => state.spot;
export const useCallSpot = (): CallSpot | null => useSyncExternalStore(subscribe, () => state.spot, () => null);
