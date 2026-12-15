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

import { installKit } from './glassUi';

const KEY = 'alphatrade.glassB2';

// Jeden zdroj pro celou appku: nastavení se čte z localStorage jednou při startu, dál se mění jen
// tady (přepínačem nebo událostí `storage` z jiné karty) a komponenty ho jen odebírají.
let wanted = readWanted();   // co si uživatel zapnul
let ready = false;           // balík skla (./kit) je stažený
let suppressed = false;      // appka je na LIVE
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
const no = () => false;

function readWanted(): boolean {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

let loading = false;
/** Stáhne skleněný balík. Dokud není, appka běží v běžném vzhledu; výpadek sítě zkusí ještě dvakrát. */
function loadKit(retries = 2) {
  if (ready || loading) return;
  loading = true;
  import('./kit').then(
    kit => { installKit(kit); loading = false; ready = true; emit(); },
    error => {
      loading = false;
      if (retries > 0 && wanted) setTimeout(() => loadKit(retries - 1), 4000);
      else console.warn('[glass] Skleněný vzhled se nepodařilo stáhnout, zůstává běžný vzhled.', error);
    },
  );
}

function setWanted(on: boolean) {
  if (on) loadKit();
  if (wanted === on) return;
  wanted = on;
  emit();
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', e => { if (e.key === KEY || e.key === null) setWanted(readWanted()); });
  if (wanted) loadKit();
}

export function setGlassMode(on: boolean) {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* soukromý režim */ }
  setWanted(on);
}

/** Co má uživatel nastavené (pro přepínač v Nastavení), i když se balík ještě stahuje. */
export function useGlassWanted(): boolean {
  return useSyncExternalStore(subscribe, () => wanted, no);
}

/** Zapnutý a stažený skleněný vzhled (výchozí vypnuto = appka přesně jako dnes). */
export function useGlassMode(): boolean {
  return useSyncExternalStore(subscribe, () => wanted && ready, no);
}

/** App hlásí, že je na LIVE: tam sklo není nikdy (INV-UI). */
export function setGlassSuppressed(v: boolean) {
  if (suppressed === v) return;
  suppressed = v;
  emit();
}

/** Skleněný vzhled je opravdu aktivní: zapnutý, stažený a appka zrovna není na LIVE. */
export function useGlassActive(): boolean {
  return useSyncExternalStore(subscribe, () => wanted && ready && !suppressed, no);
}
