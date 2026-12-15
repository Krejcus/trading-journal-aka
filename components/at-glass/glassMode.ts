// AlphaTrade Glass (pokus, prosinec 2026): přepínač „Skleněný vzhled“ a pravidla výkonu z měření B2.
// Čistě zobrazovací vrstva. Nic z ní nesmí rozhodovat o příkazech, LIVE ani kopírce (INV-UI-*):
// LIVE obrazovka sklo nedostává nikdy.
//
// Pravidla (změřeno na M2 i fyzickém iPhonu, varianta B2):
//  1. Velké plochy s daty (karty, kalendář, grafy) = matný CSS materiál, žádné WebGL sklo.
//  2. Tekuté sklo (Liquid Glass UI, WebGL) jen na malých ovládacích prvcích, které jedou se stránkou.
//  3. Přišpendlené lišty (horní lišta, dock) ve WebKitu (Safari, iPhone) bez WebGL, jen CSS.
//  4. Pozadí statické, v klidu žádná animace, žádný animovaný Badge.
import { useSyncExternalStore } from 'react';

const KEY = 'alphatrade.glassB2';
const listeners = new Set<() => void>();

function read(): boolean {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

export function setGlassMode(on: boolean) {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* soukromý režim */ }
  listeners.forEach(l => l());
}

/** Zapnutý skleněný vzhled (výchozí vypnuto = appka přesně jako dnes). */
export function useGlassMode(): boolean {
  return useSyncExternalStore(
    cb => { listeners.add(cb); const s = (e: StorageEvent) => { if (e.key === KEY) cb(); }; addEventListener('storage', s); return () => { listeners.delete(cb); removeEventListener('storage', s); }; },
    read,
    () => false,
  );
}

/** App hlásí, že je na LIVE: tam sklo není nikdy (INV-UI). */
let suppressed = false;
export function setGlassSuppressed(v: boolean) {
  if (suppressed === v) return;
  suppressed = v;
  listeners.forEach(l => l());
}
/** Skleněný vzhled je opravdu aktivní: zapnutý a appka zrovna není na LIVE. */
export function useGlassActive(): boolean {
  const on = useGlassMode();
  const off = useSyncExternalStore(cb => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => suppressed, () => false);
  return on && !off;
}
