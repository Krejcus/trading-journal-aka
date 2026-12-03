// Co udělat, aby vlastní zvuky v zařízení odpovídaly serveru (a naopak). Čistá funkce — síť dělá services/priceAlertSounds.ts.

export interface LocalSound { id: string; name: string; synced?: boolean }
export interface RemoteSound { id: string; name: string; path: string }

export interface SoundSyncPlan {
  /** Na serveru jsou, v zařízení ne → stáhnout. */
  download: RemoteSound[];
  /** V zařízení jsou a server je nikdy neviděl → nahrát. */
  upload: LocalSound[];
  /** Server je má, zařízení o tom jen neví → označit jako synchronizované. */
  markSynced: string[];
  /** Zařízení je mělo ze serveru, ale tam už nejsou (smazáno jinde) → smazat i tady. */
  removeLocal: string[];
  /** Smazáno v tomto zařízení (i bez spojení) → smazat na serveru. */
  removeRemote: RemoteSound[];
}

export function planSoundSync(local: readonly LocalSound[], remote: readonly RemoteSound[], tombstones: readonly string[]): SoundSyncPlan {
  const gone = new Set(tombstones);
  const remoteById = new Map(remote.map(item => [item.id, item]));
  const localById = new Map(local.map(item => [item.id, item]));
  return {
    download: remote.filter(item => !gone.has(item.id) && !localById.has(item.id)),
    upload: local.filter(item => !item.synced && !remoteById.has(item.id) && !gone.has(item.id)),
    markSynced: local.filter(item => !item.synced && remoteById.has(item.id)).map(item => item.id),
    removeLocal: local.filter(item => item.synced && !remoteById.has(item.id)).map(item => item.id),
    removeRemote: remote.filter(item => gone.has(item.id)),
  };
}

/** Volba tónů, která se drží stejná na všech zařízeních (hlasitost a zapnutí zůstávají na zařízení). */
export interface SyncedTones { fillTone: string | null; slTone: string | null; tpTone: string | null }

export const sameTones = (a: SyncedTones, b: SyncedTones) => a.fillTone === b.fillTone && a.slTone === b.slTone && a.tpTone === b.tpTone;

export function parseSyncedTones(value: unknown, valid: (tone: unknown) => boolean): SyncedTones | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const pick = (key: string) => (valid(row[key]) ? (row[key] as string) : null);
  return { fillTone: pick('fillTone'), slTone: pick('slTone'), tpTone: pick('tpTone') };
}
