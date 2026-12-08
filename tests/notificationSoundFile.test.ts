import { describe, expect, it } from 'vitest';
import { NOTIFICATION_SOUND_MAX_SECONDS, bytesToBase64, customNotificationSoundName, encodeNotificationWav } from '../lib/notificationSoundFile';
import { alertToneApnsSound } from '../lib/priceAlertTones';

const header = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer);
  return { riff: String.fromCharCode(...bytes.subarray(0, 4)), wave: String.fromCharCode(...bytes.subarray(8, 12)),
    format: view.getUint16(20, true), channels: view.getUint16(22, true), rate: view.getUint32(24, true),
    bits: view.getUint16(34, true), dataBytes: view.getUint32(40, true) };
};

describe('vlastní zvuk upozornění jako soubor pro iOS', () => {
  it('server posílá stejné jméno, jaké appka zapíše', () => {
    expect(alertToneApnsSound('custom:abc-1')).toBe(customNotificationSoundName('abc-1'));
  });

  it('dělá 16bit mono PCM WAV, 22,05 kHz', () => {
    const left = new Float32Array(44_100).fill(0.5);
    const right = new Float32Array(44_100).fill(-0.5);
    const wav = encodeNotificationWav([left, right], 44_100);
    expect(header(wav)).toEqual({ riff: 'RIFF', wave: 'WAVE', format: 1, channels: 1, rate: 22_050, bits: 16, dataBytes: 22_050 * 2 });
    expect(wav.length).toBe(44 + 22_050 * 2);
    expect(new DataView(wav.buffer).getInt16(44, true)).toBe(0); // L+R se vyruší
  });

  it('ořízne na limit iOS a nepřetéká', () => {
    const loud = new Float32Array(22_050 * 40).fill(2);
    const wav = encodeNotificationWav([loud], 22_050);
    expect(header(wav).dataBytes).toBe(22_050 * NOTIFICATION_SOUND_MAX_SECONDS * 2);
    expect(new DataView(wav.buffer).getInt16(44, true)).toBe(0x7fff);
  });

  it('base64 velkého souboru', () => {
    const bytes = new Uint8Array(100_000).map((_, i) => i % 256);
    expect(Buffer.from(bytesToBase64(bytes), 'base64').equals(Buffer.from(bytes))).toBe(true);
  });
});
