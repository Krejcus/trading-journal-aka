import { Directory, Filesystem } from '@capacitor/filesystem';
import { bytesToBase64, customNotificationSoundName, encodeNotificationWav } from '../lib/notificationSoundFile';
import { isNativeBuild } from '../utils/runtimeConfig';

/**
 * Vlastní zvuky upozornění do `Library/Sounds` v iPhonu (Filip 8. 12. 2026), aby je iOS přehrál u push zprávy
 * (zamčený telefon i otevřená appka). Jen zvuk: chyba se tiše spolkne a push pak hraje výchozí zvuk systému.
 */

const DIR = 'Sounds';
const FILE = /^custom_[a-z0-9-]{1,40}\.wav$/;

const decode = async (blob: Blob): Promise<AudioBuffer | null> => {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  const context = new Ctx();
  try {
    return await context.decodeAudioData(await blob.arrayBuffer());
  } catch {
    return null;
  } finally {
    void context.close().catch(() => undefined);
  }
};

const existing = async (): Promise<Set<string>> => {
  try {
    const { files } = await Filesystem.readdir({ path: DIR, directory: Directory.Library });
    return new Set(files.map(file => file.name).filter(name => FILE.test(name)));
  } catch {
    return new Set(); // složka ještě není
  }
};

/** Zapíše chybějící zvuky a smaže ty, které už v seznamu nejsou. Mimo iPhone appku nedělá nic. */
export async function syncNativeAlertSoundFiles(ids: readonly string[], blobFor: (id: string) => Promise<Blob | null>): Promise<void> {
  if (!isNativeBuild) return;
  try {
    const have = await existing();
    const wanted = new Set(ids.map(customNotificationSoundName));
    for (const name of have) {
      if (!wanted.has(name)) await Filesystem.deleteFile({ path: `${DIR}/${name}`, directory: Directory.Library }).catch(() => undefined);
    }
    for (const id of ids) {
      const name = customNotificationSoundName(id);
      if (have.has(name) || !FILE.test(name)) continue;
      const blob = await blobFor(id);
      const audio = blob ? await decode(blob) : null;
      if (!audio) continue;
      const channels = Array.from({ length: audio.numberOfChannels }, (_, index) => audio.getChannelData(index));
      await Filesystem.writeFile({
        path: `${DIR}/${name}`, directory: Directory.Library, recursive: true,
        data: bytesToBase64(encodeNotificationWav(channels, audio.sampleRate)),
      }).catch(() => undefined);
    }
  } catch { /* zvuk je doplněk */ }
}
