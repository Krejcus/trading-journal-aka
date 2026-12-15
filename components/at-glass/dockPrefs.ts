// Nastavení skleněného docku (Nastavení → Vzhled): které stránky v něm jsou, v jakém pořadí
// a jestli se sám schovává. Ukládá se v prohlížeči (localStorage) stejně jako přepínač skleněného vzhledu. Co v docku není, zůstává v menu „…“.
import { useSyncExternalStore } from 'react';

export const DOCK_PAGES = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'history', label: 'Historie' },
  { id: 'journal', label: 'Deník' },
  { id: 'live', label: 'LIVE' },
  { id: 'accounts', label: 'Účty' },
  { id: 'lab', label: 'Lab' },
  { id: 'ai', label: 'AI Coach' },
  { id: 'business', label: 'Byznys' },
  { id: 'network', label: 'Síť' },
  { id: 'settings', label: 'Nastavení' },
] as const;
const IDS = DOCK_PAGES.map(p => p.id as string);
/** Výchozí: stejných 8 stránek jako dosud, zbytek v menu „…“. */
const DEFAULT_HIDDEN = ['network', 'settings'];
/** Kolik položek se vejde na telefon (další vybrané jsou v menu „…“). */
export const PHONE_DOCK_LIMIT = 4;

export type DockPrefs = { order: string[]; hidden: string[]; autoHide: boolean };
const KEY = 'alphatrade.glassDock';
export const DEFAULT_DOCK: DockPrefs = { order: IDS, hidden: DEFAULT_HIDDEN, autoHide: false };

/** Uloženou hodnotu očistí: neznámé stránky zahodí, nové (přidané později) dá na konec, aspoň jedna
 *  stránka zůstane v docku. Skryté stránky jsou vždy dostupné v menu „…“. */
export function parseDockPrefs(raw: string | null): DockPrefs {
  if (!raw) return DEFAULT_DOCK;
  try {
    const v = JSON.parse(raw) as Partial<DockPrefs> | null;
    const saved = Array.isArray(v?.order) ? [...new Set(v.order)].filter(id => IDS.includes(id)) : [];
    const order = [...saved, ...IDS.filter(id => !saved.includes(id))];
    const hidden = Array.isArray(v?.hidden) ? IDS.filter(id => v.hidden!.includes(id)) : DEFAULT_HIDDEN;
    return { order, hidden: hidden.length < IDS.length ? hidden : DEFAULT_HIDDEN, autoHide: v?.autoHide === true };
  } catch { return DEFAULT_DOCK; }
}
/** Posune stránku v pořadí o jedno místo. */
export function moveInOrder(order: readonly string[], id: string, by: -1 | 1): string[] {
  const i = order.indexOf(id); const j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return [...order];
  const next = [...order]; [next[i], next[j]] = [next[j], next[i]];
  return next;
}

let current: DockPrefs = (() => { try { return parseDockPrefs(localStorage.getItem(KEY)); } catch { return DEFAULT_DOCK; } })();
const listeners = new Set<() => void>();
export function setDockPrefs(patch: Partial<DockPrefs>) {
  current = { ...current, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* */ }
  listeners.forEach(l => l());
}
export function toggleDockPage(id: string) {
  const hidden = current.hidden.includes(id) ? current.hidden.filter(p => p !== id) : [...current.hidden, id];
  if (hidden.length < IDS.length) setDockPrefs({ hidden });
}
/** Stránky, kde dole leží vlastní ovládání (psaní zprávy, graf deníku): tam se dock neschovává. */
export const dockAutoHides = (prefs: DockPrefs, page: string) => prefs.autoHide && page !== 'ai' && page !== 'journal' && page !== 'live';
const sub = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
export const useDockPrefs = () => useSyncExternalStore(sub, () => current, () => DEFAULT_DOCK);
