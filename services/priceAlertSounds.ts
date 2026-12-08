import { del, get, set } from 'idb-keyval';
import { ALERT_SOUND_VOLUME_DEFAULT, CUSTOM_SOUND_MAX_SECONDS, alertToneNotes, alertToneUrl, alertToneVolume, clampAlertSoundVolume, customSoundProblem, customToneId } from '../lib/priceAlertTones';
import { planSoundSync, type RemoteSound } from '../lib/alertSoundSyncPlan';
import { liveFillAudio } from './liveFillAudio';
import { syncNativeAlertSoundFiles } from './nativeAlertSoundFiles';
import { supabase } from './supabase';

/**
 * Přehrání zvuku upozornění a vlastní soubory (Filip 6. 11. 2026). Od 3. 12. 2026 jsou vlastní zvuky stejné na PC
 * i v telefonu: IndexedDB je místní kopie (hraje hned a bez sítě), pravda je na serveru (bucket `alert-sounds`
 * + tabulka `alert_sound_files`). Bez přihlášení nebo bez sítě vše funguje dál jen v zařízení a dorovná se později.
 * Zvuk je doplněk: nic odsud nevyhodí a nikdy nesahá na příkazy.
 */

export interface CustomAlertSound { id: string; name: string; /** Server tenhle zvuk už má. */ synced?: boolean }

const TOMBSTONES_KEY = 'alphatrade:alert-sounds:deleted:v1';
const BUCKET = 'alert-sounds';
const TABLE = 'alert_sound_files';

const changeListeners = new Set<() => void>();
/** Seznam vlastních zvuků se změnil (nahrání, smazání, synchronizace z jiného zařízení). */
export function onCustomAlertSoundsChange(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => { changeListeners.delete(listener); };
}
const announce = () => { [...changeListeners].forEach(listener => { try { listener(); } catch { /* posluchač už není */ } }); };

const INDEX_KEY = 'alphatrade:alert-sounds:v1';
const blobKey = (id: string) => `alphatrade:alert-sound:${id}`;

export async function listCustomAlertSounds(): Promise<CustomAlertSound[]> {
  try {
    const list = await get<CustomAlertSound[]>(INDEX_KEY);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

const audioDuration = (blob: Blob): Promise<number | null> => new Promise(resolve => {
  const url = URL.createObjectURL(blob);
  const probe = new Audio();
  const done = (value: number | null) => { URL.revokeObjectURL(url); resolve(value); };
  probe.preload = 'metadata';
  probe.onloadedmetadata = () => done(Number.isFinite(probe.duration) ? probe.duration : null);
  probe.onerror = () => done(null);
  probe.src = url;
});

/** Uloží soubor; vrátí nový zvuk, nebo text, proč to nejde. */
export async function addCustomAlertSound(file: File): Promise<{ sound: CustomAlertSound } | { error: string }> {
  const list = await listCustomAlertSounds();
  const problem = customSoundProblem(file, list.length);
  if (problem) return { error: problem };
  const duration = await audioDuration(file);
  if (duration == null) return { error: 'Tenhle soubor prohlížeč neumí přehrát.' };
  if (duration > CUSTOM_SOUND_MAX_SECONDS) return { error: `Zvuk je delší než ${CUSTOM_SOUND_MAX_SECONDS} s, zkrať ho.` };
  const sound = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    name: file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Vlastní zvuk',
  };
  try {
    await set(blobKey(sound.id), file);
    await set(INDEX_KEY, [...list, sound]);
    announce();
    void syncCustomAlertSounds(true);
    return { sound };
  } catch {
    return { error: 'Zvuk se nepodařilo uložit v tomto prohlížeči.' };
  }
}

export async function removeCustomAlertSound(id: string): Promise<void> {
  try {
    const list = await listCustomAlertSounds();
    // Smazání si zařízení pamatuje, dokud ho nepotvrdí server — jinak by se zvuk při další synchronizaci vrátil.
    if (list.find(sound => sound.id === id)?.synced) await set(TOMBSTONES_KEY, [...new Set([...(await tombstones()), id])]);
    await set(INDEX_KEY, list.filter(sound => sound.id !== id));
    await del(blobKey(id));
    announce();
    void syncCustomAlertSounds(true);
  } catch { /* zůstane v seznamu, smazání jde zopakovat */ }
}

const tombstones = async (): Promise<string[]> => {
  try { const list = await get<string[]>(TOMBSTONES_KEY); return Array.isArray(list) ? list : []; } catch { return []; }
};

const MIN_SYNC_GAP_MS = 60_000;
let syncing: Promise<void> | null = null;
let lastSyncAt = 0;
let nativeFiles: Promise<void> = Promise.resolve();

/**
 * Dorovná vlastní zvuky se serverem. Bez přihlášení, bez sítě nebo při chybě tiše skončí — místní zvuky zůstanou.
 * `force`: hned (po nahrání/smazání, nebo když alert chce zvuk, který zařízení ještě nemá).
 */
export function syncCustomAlertSounds(force = false): Promise<void> {
  if (syncing) return syncing;
  if (!force && Date.now() - lastSyncAt < MIN_SYNC_GAP_MS) return Promise.resolve();
  syncing = (async () => {
    try {
      const { data } = await supabase.auth.getSession();
      const userId = data.session?.user?.id;
      if (!userId) return;
      const { data: rows, error } = await supabase.from(TABLE).select('id,name,path').eq('user_id', userId);
      if (error || !Array.isArray(rows)) return;
      const remote = rows.filter((row): row is RemoteSound => typeof row?.id === 'string' && typeof row?.name === 'string' && typeof row?.path === 'string');
      let local = await listCustomAlertSounds();
      const plan = planSoundSync(local, remote, await tombstones());
      let changed = false;

      const stillGone = new Set(await tombstones());
      for (const item of plan.removeRemote) {
        const { error: rowError } = await supabase.from(TABLE).delete().eq('user_id', userId).eq('id', item.id);
        if (rowError) continue;
        await supabase.storage.from(BUCKET).remove([item.path]).catch(() => undefined);
        stillGone.delete(item.id);
      }
      // Náhrobek, který server už nezná, splnil účel.
      for (const id of [...stillGone]) if (!remote.some(item => item.id === id)) stillGone.delete(id);
      await set(TOMBSTONES_KEY, [...stillGone]);

      for (const id of plan.removeLocal) {
        local = local.filter(sound => sound.id !== id);
        await del(blobKey(id)).catch(() => undefined);
        changed = true;
      }
      if (plan.markSynced.length) {
        local = local.map(sound => (plan.markSynced.includes(sound.id) ? { ...sound, synced: true } : sound));
        changed = true;
      }
      for (const item of plan.download) {
        const { data: blob, error: downloadError } = await supabase.storage.from(BUCKET).download(item.path);
        if (downloadError || !blob) continue;
        await set(blobKey(item.id), blob);
        local = [...local, { id: item.id, name: item.name, synced: true }];
        changed = true;
      }
      for (const item of plan.upload) {
        const blob = await customBlob(item.id);
        if (!blob) continue;
        const path = `${userId}/${item.id}`;
        const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || 'audio/mpeg', upsert: true });
        if (uploadError) continue;
        const { error: rowError } = await supabase.from(TABLE).upsert({ user_id: userId, id: item.id, name: item.name.slice(0, 80), path });
        if (rowError) continue;
        local = local.map(sound => (sound.id === item.id ? { ...sound, synced: true } : sound));
        changed = true;
      }
      if (changed) {
        // Mezitím mohl uživatel nahrát nebo smazat další zvuk — jeho změnu nepřepsat.
        const current = await listCustomAlertSounds();
        const known = new Set(local.map(sound => sound.id));
        const removedMeanwhile = new Set((await tombstones()));
        await set(INDEX_KEY, [...local.filter(sound => !removedMeanwhile.has(sound.id)), ...current.filter(sound => !known.has(sound.id))]);
        announce();
      }
      lastSyncAt = Date.now();
    } catch {
      /* bez sítě nebo bez serveru: zůstává místní stav */
    } finally {
      syncing = null;
      // iPhone: vlastní zvuky i jako soubory pro push zprávy (jinak iOS hraje výchozí zvuk).
      nativeFiles = nativeFiles.then(async () => syncNativeAlertSoundFiles((await listCustomAlertSounds()).map(sound => sound.id), customBlob));
    }
  })();
  return syncing;
}

const VOLUME_KEY = 'alphatrade:alert-sound-volume:v1';

/** Hlasitost zvuků upozornění v % (na zařízení, platí pro všechny alerty). */
export function getAlertSoundVolume(): number {
  try {
    const raw = window.localStorage.getItem(VOLUME_KEY);
    return raw == null ? ALERT_SOUND_VOLUME_DEFAULT : clampAlertSoundVolume(raw);
  } catch {
    return ALERT_SOUND_VOLUME_DEFAULT;
  }
}

export function setAlertSoundVolume(volume: number): void {
  try { window.localStorage.setItem(VOLUME_KEY, String(clampAlertSoundVolume(volume))); } catch { /* zůstane výchozí */ }
}

let playing: HTMLAudioElement | null = null;

const playSource = async (source: string | Blob): Promise<boolean> => {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source);
  const release = () => { if (typeof source !== 'string') URL.revokeObjectURL(url); };
  try {
    playing?.pause();
    const audio = new Audio(url);
    audio.volume = getAlertSoundVolume() / 100;
    audio.onended = release;
    audio.onerror = release;
    playing = audio;
    await audio.play();
    return true;
  } catch {
    release();
    return false;
  }
};

async function customBlob(id: string): Promise<Blob | null> {
  try { return (await get<Blob>(blobKey(id))) ?? null; } catch { return null; }
}

/** Zvuk nastavený na jiném zařízení: zkusit ho dotáhnout, ale přehrání nezdržet déle než chvíli. */
const customBlobOrFetch = async (id: string): Promise<Blob | null> => {
  const have = await customBlob(id);
  if (have) return have;
  await Promise.race([syncCustomAlertSounds(true), new Promise<void>(resolve => { setTimeout(resolve, 2_500); })]);
  return customBlob(id);
};

/** Přehraje nahrávku, vlastní soubor nebo složený tón; když soubor nejde pustit, zálohu. */
export async function playAlertTone(tone: string | null | undefined): Promise<void> {
  const customId = customToneId(tone);
  const source = customId ? await customBlobOrFetch(customId) : alertToneUrl(tone);
  if (source && await playSource(source)) return;
  // Výchozí hlasitost tónů je tichá (0,12 / 0,32): posuvník ji škáluje kolem výchozích 80 %.
  liveFillAudio.playNotes(alertToneNotes(tone), alertToneVolume(tone) * getAlertSoundVolume() / ALERT_SOUND_VOLUME_DEFAULT);
}

/** Pro výběry zvuků: aktuální seznam a jeho obnovení (jiný panel, jiné zařízení). */
export function watchCustomAlertSounds(onList: (list: CustomAlertSound[]) => void): () => void {
  let alive = true;
  const load = () => { void listCustomAlertSounds().then(list => { if (alive) onList(list); }); };
  load();
  const stop = onCustomAlertSoundsChange(load);
  void syncCustomAlertSounds();
  return () => { alive = false; stop(); };
}
