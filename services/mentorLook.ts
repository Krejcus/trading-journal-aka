import { useSyncExternalStore } from 'react';

/**
 * Nový mentor v replayi backtestu. Výchozí vypnuto, platí jen s novým vzhledem replaye
 * (karta a panel stojí na jeho rozložení). Vypnutý nechává původní Astru beze změny.
 */
const KEY = 'alphatrade.replay.newMentor';
const PAUSE_KEY = 'alphatrade.replay.newMentor.pause';
const ARROW_KEY = 'alphatrade.replay.newMentor.arrow';
const CHAT_KEY = 'alphatrade.replay.newMentor.chat';
/** Vzhled rozhovoru: současný, tekuté sklo, nebo prostor s Astrou ve 3D. */
export const CHAT_LOOKS = [['klid', 'Klid'], ['sklo', 'Sklo'], ['prostor', '3D']] as const;
export type ChatLook = (typeof CHAT_LOOKS)[number][0];
const readChat = (): ChatLook => { try { return CHAT_LOOKS.find(([look]) => look === window.localStorage.getItem(CHAT_KEY))?.[0] ?? 'klid'; } catch { return 'klid'; } };
const listeners = new Set<() => void>();
const read = (key: string, fallback: boolean): boolean => {
  try { const saved = window.localStorage.getItem(key); return saved === null ? fallback : saved === '1'; } catch { return fallback; }
};
const state = { enabled: typeof window !== 'undefined' && read(KEY, false), pause: typeof window === 'undefined' || read(PAUSE_KEY, true), arrow: typeof window !== 'undefined' && read(ARROW_KEY, false), chat: typeof window === 'undefined' ? 'klid' as ChatLook : readChat() };
const notify = () => listeners.forEach(listener => listener());

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key !== KEY && event.key !== PAUSE_KEY && event.key !== ARROW_KEY && event.key !== CHAT_KEY && event.key !== null) return;
    state.enabled = read(KEY, false); state.pause = read(PAUSE_KEY, true); state.arrow = read(ARROW_KEY, false); state.chat = readChat(); notify();
  });
}
const write = (key: string, next: boolean) => { try { window.localStorage.setItem(key, next ? '1' : '0'); } catch { /* jen do zavření stránky */ } notify(); };
export const setNewMentor = (next: boolean): void => { state.enabled = next; write(KEY, next); };
export const setMentorPause = (next: boolean): void => { state.pause = next; write(PAUSE_KEY, next); };
export const setMentorArrow = (next: boolean): void => { state.arrow = next; write(ARROW_KEY, next); };
export const setChatLook = (next: ChatLook): void => { state.chat = next; try { window.localStorage.setItem(CHAT_KEY, next); } catch { /* jen do zavření stránky */ } notify(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useNewMentor = (): boolean => useSyncExternalStore(subscribe, () => state.enabled, () => false);
/** Smí mentor zastavit replay? */
export const useMentorPause = (): boolean => useSyncExternalStore(subscribe, () => state.pause, () => true);
/** Scénář u levelu jen šipkou místo svíček. */
export const useMentorArrow = (): boolean => useSyncExternalStore(subscribe, () => state.arrow, () => false);
export const useChatLook = (): ChatLook => useSyncExternalStore(subscribe, () => state.chat, () => 'klid');
