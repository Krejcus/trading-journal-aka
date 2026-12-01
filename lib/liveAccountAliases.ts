import { stampChartProfileEdit } from '../services/chartAppearanceScope';

/**
 * Zkrácení a sdílené vlastní pojmenování LIVE účtů (jen zobrazení — nikdy nemění
 * skutečné ID účtu ani nic neautorizuje). Synchronizuje se napříč zařízeními přes
 * profil grafů (`services/chartProfile.ts`).
 */

export const LIVE_ACCOUNT_ALIASES_KEY = 'at:live-account-aliases';
export const LIVE_ACCOUNT_ALIASES_CHANGE_EVENT = 'alphatrade:live-account-aliases-change';
export const LIVE_ACCOUNT_ALIAS_MAX_LEN = 32;
export const LIVE_ACCOUNT_ALIASES_MAX_COUNT = 100;

const CHART_PROFILE_APPLIED_EVENT_NAME = 'alphatrade:chart-profile-applied';

const defaultStorage = (): Storage | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
};

/** Chytré zkrácení broker ID pro úzkou lištu (např. `LFE025-7UG73SJ2-TEST001` → `LFE025 · TEST001`). */
export function shortenLiveAccountName(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= 14 || /\s/.test(trimmed)) return trimmed;
  const parts = trimmed.split(/[-_]+/).filter(Boolean);
  if (parts.length >= 3) return `${parts[0]} · ${parts[parts.length - 1]}`;
  if (trimmed.length > 16) return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
  return trimmed;
}

/** Očistí vlastní název účtu (jednořádkový, max `LIVE_ACCOUNT_ALIAS_MAX_LEN` znaků). */
export function sanitizeAlias(raw: string): string {
  return raw.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LIVE_ACCOUNT_ALIAS_MAX_LEN);
}

/** Tvar ze serveru / úložiště; neplatný typ → `null`. */
export function parseLiveAccountAliases(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [key, raw] of Object.entries(value)) {
    if (count >= LIVE_ACCOUNT_ALIASES_MAX_COUNT) break;
    const id = key.trim();
    if (!id || id.length > 80 || typeof raw !== 'string') continue;
    const clean = sanitizeAlias(raw);
    if (!clean) continue;
    out[id] = clean;
    count += 1;
  }
  return out;
}

export function hasStoredLiveAccountAliases(storage: Storage | null = defaultStorage()): boolean {
  try {
    return storage?.getItem(LIVE_ACCOUNT_ALIASES_KEY) != null;
  } catch {
    return false;
  }
}

export function readLiveAccountAliases(storage: Storage | null = defaultStorage()): Record<string, string> {
  try {
    const raw = storage?.getItem(LIVE_ACCOUNT_ALIASES_KEY);
    if (!raw) return {};
    return parseLiveAccountAliases(JSON.parse(raw)) ?? {};
  } catch {
    return {};
  }
}

function dispatchAliasChange(local: boolean): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(LIVE_ACCOUNT_ALIASES_CHANGE_EVENT, { detail: { local } }));
    }
  } catch { /* prostředí bez DOM událostí */ }
}

/** Místní změna uživatelem: uloží přezdívku (prázdný text ji smaže) a označí profil k nahrání. */
export function setLiveAccountAlias(
  accountId: string,
  alias: string,
  storage: Storage | null = defaultStorage(),
): Record<string, string> {
  const id = accountId.trim();
  const current = readLiveAccountAliases(storage);
  if (!id || id.length > 80) return current;
  const clean = sanitizeAlias(alias);
  const next: Record<string, string> = { ...current };
  if (clean) next[id] = clean;
  else delete next[id];

  const serialized = JSON.stringify(next);
  try {
    const hadKey = storage?.getItem(LIVE_ACCOUNT_ALIASES_KEY) != null;
    const prevSerialized = storage?.getItem(LIVE_ACCOUNT_ALIASES_KEY) ?? null;
    if (hadKey && prevSerialized === serialized) return next;
    if (!storage) return next;
    storage.setItem(LIVE_ACCOUNT_ALIASES_KEY, serialized);
  } catch {
    return current;
  }
  stampChartProfileEdit();
  dispatchAliasChange(true);
  return next;
}

/** Převzetí ze serveru: zapíše mapu bez značky místní úpravy. */
export function applyLiveAccountAliases(
  aliases: Record<string, string>,
  storage: Storage | null = defaultStorage(),
): void {
  const parsed = parseLiveAccountAliases(aliases);
  if (!parsed || !storage) return;
  try {
    storage.setItem(LIVE_ACCOUNT_ALIASES_KEY, JSON.stringify(parsed));
  } catch {
    return;
  }
  dispatchAliasChange(false);
}

/** Sleduje místní úpravy, jiné záložky i převzetí profilu grafů ze serveru. */
export function subscribeLiveAccountAliases(listener: (aliases: Record<string, string>) => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => undefined;
  const notify = () => listener(readLiveAccountAliases());
  const onStorage = (event: Event) => {
    if ((event as StorageEvent).key === LIVE_ACCOUNT_ALIASES_KEY) notify();
  };
  window.addEventListener(LIVE_ACCOUNT_ALIASES_CHANGE_EVENT, notify);
  window.addEventListener(CHART_PROFILE_APPLIED_EVENT_NAME, notify);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(LIVE_ACCOUNT_ALIASES_CHANGE_EVENT, notify);
    window.removeEventListener(CHART_PROFILE_APPLIED_EVENT_NAME, notify);
    window.removeEventListener('storage', onStorage);
  };
}

/** Výsledný název pro lištu: vlastní přezdívka má přednost před chytrým zkrácením. */
export function displayLiveAccountName(
  accountId: string,
  rawName: string,
  aliases: Record<string, string>,
): { label: string; custom: boolean } {
  const custom = aliases[accountId];
  if (custom) return { label: custom, custom: true };
  return { label: shortenLiveAccountName(rawName), custom: false };
}
