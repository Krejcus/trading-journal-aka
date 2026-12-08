/**
 * Vlastní zvuk upozornění jako soubor pro iOS (Filip 8. 12. 2026). Systém přehraje u push zprávy jen zvuk
 * z balíčku appky nebo z `Library/Sounds` v jejím kontejneru, a jen ve formátu WAV/CAF/AIFF s nekomprimovaným
 * PCM, kratší než 30 s. Vlastní soubor (mp3, m4a…) proto appka převede na 16bit mono WAV a uloží pod jménem,
 * které posílá server (`alertToneApnsSound`). Když soubor v telefonu chybí, iOS zahraje výchozí zvuk.
 * Čisté funkce — dekódování a zápis dělá `services/nativeAlertSoundFiles.ts`.
 */

export { customNotificationSoundName } from './priceAlertTones';

/** iOS zvuk delší než 30 s nepřehraje vůbec (hraje výchozí) — necháme rezervu. */
export const NOTIFICATION_SOUND_MAX_SECONDS = 29;
const TARGET_RATE = 22_050;

/** Smíchá kanály do mono, převzorkuje na 22,05 kHz, ořízne na 29 s a zabalí do 16bit PCM WAV. */
export function encodeNotificationWav(channels: readonly Float32Array[], sampleRate: number): Uint8Array {
  const sourceLength = channels.length ? Math.min(...channels.map(channel => channel.length)) : 0;
  const rate = sampleRate > 0 ? sampleRate : TARGET_RATE;
  const outRate = Math.min(TARGET_RATE, rate);
  const step = rate / outRate;
  const length = Math.min(Math.floor(sourceLength / step), outRate * NOTIFICATION_SOUND_MAX_SECONDS);
  const bytes = new Uint8Array(44 + length * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string) => { for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i); };
  ascii(0, 'RIFF'); view.setUint32(4, 36 + length * 2, true); ascii(8, 'WAVE');
  ascii(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, outRate, true); view.setUint32(28, outRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  ascii(36, 'data'); view.setUint32(40, length * 2, true);
  for (let i = 0; i < length; i++) {
    const at = Math.floor(i * step);
    let sum = 0;
    for (const channel of channels) sum += channel[at] ?? 0;
    const sample = Math.max(-1, Math.min(1, channels.length ? sum / channels.length : 0));
    view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
