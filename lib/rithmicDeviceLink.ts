/**
 * Spárování TOHOTO zařízení (telefon) s místní Rithmic službou na Macu.
 *
 * Co se kde drží:
 *  - adresa služby, id a název zařízení, rozsah: běžné úložiště appky (nejsou tajné) a v nativní appce navíc
 *    kopie v iOS Klíčence — Klíčenka přežije přeinstalování appky, běžné úložiště ne (27. 11. 2026: po čisté
 *    reinstalaci zůstal klíč v Klíčence, ale bez adresy a id se telefon musel párovat znovu);
 *  - klíč zařízení: v nativní appce JEN v iOS Klíčence (vázaný na toto zařízení, dostupný po odemčení);
 *    mimo nativní appku (vývoj, zkušební stránka) v úložišti prohlížeče.
 *
 * Služba je dosažitelná jen přes soukromou síť Tailscale (`wss://<mac>.<síť>.ts.net`), případně místně při vývoji.
 * Klíč se službě posílá první zprávou po otevření spojení, ne v adrese.
 *
 * Nic z toho neautorizuje příkaz: služba každý příkaz ověřuje sama (rozsah zařízení, režim účtu, stav pozice).
 */
import { PREVIEW_BLOCK_TEXT, PREVIEW_READ_ONLY } from './previewReadOnly';
import { isNativeBuild } from '../utils/runtimeConfig';

export interface RithmicDeviceLink {
  /** `wss://host` (Tailscale) nebo `ws://127.0.0.1:port` při vývoji. Bez cesty a parametrů. */
  endpoint: string;
  deviceId: string;
  name: string;
  scope: 'full' | 'close' | 'read';
  pairedAt: number;
}

export interface RithmicKeyVault {
  secureGet(options: { key: string }): Promise<{ value: string | null }>;
  secureSet(options: { key: string; value: string }): Promise<void>;
  secureRemove(options: { key: string }): Promise<void>;
}

export const RITHMIC_DEVICE_LINK_KEY = 'at:rithmic:device-link';
/** Událost okna: spárování se obnovilo z Klíčenky (po přeinstalování appky) — kdo si ho přečetl dřív, ať si ho přečte znovu. */
export const RITHMIC_DEVICE_LINK_EVENT = 'alphatrade:rithmic-device-link';
export const RITHMIC_DEVICE_SECRET_KEY = 'at:rithmic:device-key';
const KEY_SHAPE = /^[A-Za-z0-9_-]{40,128}$/;
const TAILNET_HOST = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*\.ts\.net$/;

/**
 * Z toho, co uživatel opsal nebo co přinesl párovací odkaz, udělá adresu služby — nebo null, když není přijatelná.
 * Přijímá se jen šifrované spojení na jméno v síti Tailscale (`*.ts.net`); nešifrované jen na tento počítač při vývoji.
 */
export function normalizeRithmicEndpoint(given: string, allowLocal: boolean): string | null {
  const text = given.trim().toLowerCase().replace(/\/+$/, '');
  if (!text) return null;
  const local = /^ws:\/\/(127\.0\.0\.1|localhost):(\d{2,5})$/.exec(text);
  if (local) return allowLocal ? text : null;
  const host = text.replace(/^(wss|https):\/\//, '');
  if (!TAILNET_HOST.test(host) || host.length > 200) return null;
  return `wss://${host}`;
}

/** Párovací odkaz `alphatrade-native://rithmic-pair?host=…&code=…` (např. z QR kódu na Macu). */
export function parseRithmicPairLink(url: string): { host: string; code: string } | null {
  const match = /^alphatrade-native:\/\/rithmic-pair\/?\?(.+)$/.exec(url.trim());
  if (!match) return null;
  const params = new URLSearchParams(match[1]);
  const host = params.get('host');
  const code = params.get('code');
  return host && code && /^[A-Za-z0-9 -]{8,12}$/.test(code) ? { host, code } : null;
}

const parseLink = (raw: string | null, allowLocal: boolean): RithmicDeviceLink | null => {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<RithmicDeviceLink>;
    const endpoint = typeof value.endpoint === 'string' ? normalizeRithmicEndpoint(value.endpoint, allowLocal) : null;
    if (!endpoint || typeof value.deviceId !== 'string' || !/^[0-9a-f]{12}$/.test(value.deviceId)) return null;
    const scope = value.scope === 'close' || value.scope === 'read' ? value.scope : value.scope === 'full' ? 'full' : null;
    if (!scope) return null;
    return { endpoint, deviceId: value.deviceId, name: typeof value.name === 'string' ? value.name.slice(0, 40) : 'Zařízení', scope, pairedAt: Number.isFinite(value.pairedAt) ? Number(value.pairedAt) : 0 };
  } catch { return null; }
};

/** Kde smí spárování existovat: nativní appka, nebo vývojový režim (zkušební stránka). Produkční web nikdy. */
export const rithmicDeviceLinkAllowed = (env: { dev: boolean; native: boolean }): boolean => env.native || env.dev;

const env = () => ({ dev: import.meta.env?.DEV === true, native: isNativeBuild });

export function readRithmicDeviceLink(storage: Pick<Storage, 'getItem'> | null = typeof window === 'undefined' ? null : window.localStorage): RithmicDeviceLink | null {
  const here = env();
  if (!rithmicDeviceLinkAllowed(here) || !storage) return null;
  try { return parseLink(storage.getItem(RITHMIC_DEVICE_LINK_KEY), here.dev); } catch { return null; }
}

async function nativeVault(): Promise<RithmicKeyVault | null> {
  if (!isNativeBuild) return null;
  const { alphaTradeNativePlugin } = await import('../services/alphaTradeNativePlugin');
  // POZOR: zástupce nativního pluginu (Capacitor) se NESMÍ vracet z async funkce přímo. Na dotaz po jakékoli
  // vlastnosti vrací funkci — i na `then` — takže by ho `await` vzal za příslib a zavolal nativní metodu „then",
  // která neexistuje: uložení klíče pak nikdy nedoběhne (18. 11. 2026 na iPhonu: spárováno na Macu, klíč v telefonu
  // nikde). Proto obyčejný objekt se třemi metodami.
  const plugin = alphaTradeNativePlugin as unknown as RithmicKeyVault;
  return {
    secureGet: (options) => plugin.secureGet(options),
    secureSet: (options) => plugin.secureSet(options),
    secureRemove: (options) => plugin.secureRemove(options),
  };
}

/** Úložiště prohlížeče smí klíč držet JEN při vývoji (zkušební stránka); produkční web nikdy. */
const browserStore = (): Storage => {
  if (!env().dev) throw new Error('Klíč zařízení tu není kam bezpečně uložit.');
  return window.localStorage;
};

/**
 * Klíč zařízení pro přihlášení ke službě. `null` = klíč tu NENÍ (nespárováno). Když Klíčenku nejde přečíst
 * (zamčený telefon, chyba systému), VYHODÍ chybu — to je přechodný stav, ne důvod k novému párování.
 */
export async function readRithmicDeviceKey(vault?: RithmicKeyVault | null): Promise<string | null> {
  if (!rithmicDeviceLinkAllowed(env())) return null;
  const store = vault === undefined ? await nativeVault() : vault;
  const value = store ? (await store.secureGet({ key: RITHMIC_DEVICE_SECRET_KEY })).value : browserStore().getItem(RITHMIC_DEVICE_SECRET_KEY);
  return value && KEY_SHAPE.test(value) ? value : null;
}

export async function forgetRithmicDevice(vault?: RithmicKeyVault | null): Promise<void> {
  try { window.localStorage.removeItem(RITHMIC_DEVICE_LINK_KEY); } catch { /* úložiště není dostupné */ }
  try {
    const store = vault === undefined ? await nativeVault() : vault;
    if (store) {
      await store.secureRemove({ key: RITHMIC_DEVICE_SECRET_KEY });
      // Bez kopie v Klíčence — jinak by se zrušené spárování po přeinstalování samo vrátilo.
      await store.secureRemove({ key: RITHMIC_DEVICE_LINK_KEY });
    } else browserStore().removeItem(RITHMIC_DEVICE_SECRET_KEY);
  } catch { /* klíč už není */ }
}

/**
 * Po přeinstalování appky: běžné úložiště je prázdné, ale klíč i kopie spárování zůstaly v Klíčence.
 * Spárování se vrátí do běžného úložiště a ohlásí se událostí — telefon se nemusí párovat znovu.
 * Jen když v Klíčence je obojí a platné; jinak se nic nemění (zařízení zůstane nespárované). Když služba
 * zařízení mezitím odvolala, první připojení ho odmítne a appka nabídne nové spárování jako dosud.
 * Vrací obnovené spárování, nebo null.
 */
export async function restoreRithmicDeviceLink(input: {
  vault?: RithmicKeyVault | null;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  notify?: () => void;
} = {}): Promise<RithmicDeviceLink | null> {
  try {
    const here = env();
    if (!rithmicDeviceLinkAllowed(here)) return null;
    const storage = input.storage === undefined ? (typeof window === 'undefined' ? null : window.localStorage) : input.storage;
    if (!storage || storage.getItem(RITHMIC_DEVICE_LINK_KEY)) return null;
    const store = input.vault === undefined ? await nativeVault() : input.vault;
    if (!store) return null;
    const [saved, key] = await Promise.all([store.secureGet({ key: RITHMIC_DEVICE_LINK_KEY }), store.secureGet({ key: RITHMIC_DEVICE_SECRET_KEY })]);
    const link = parseLink(saved.value, here.dev);
    if (!link || !key.value || !KEY_SHAPE.test(key.value)) return null;
    // Mezitím mohlo proběhnout nové spárování v téhle relaci — to má přednost.
    if (storage.getItem(RITHMIC_DEVICE_LINK_KEY)) return null;
    storage.setItem(RITHMIC_DEVICE_LINK_KEY, JSON.stringify(link));
    (input.notify ?? (() => { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(RITHMIC_DEVICE_LINK_EVENT)); }))();
    return link;
  } catch {
    // Zamčený telefon nebo chyba Klíčenky: nic se neobnoví, při dalším spuštění appky se to zkusí znovu.
    return null;
  }
}

/** Posluchač obnovení spárování z Klíčenky; vrací odhlášení. */
export function onRithmicDeviceLinkRestored(handler: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(RITHMIC_DEVICE_LINK_EVENT, handler);
  return () => window.removeEventListener(RITHMIC_DEVICE_LINK_EVENT, handler);
}

export interface RithmicPairSocket {
  send(data: string): void;
  close(): void;
  onopen: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
}

export type RithmicPairResult = { ok: true; link: RithmicDeviceLink } | { ok: false; error: string };

/**
 * Spáruje toto zařízení: připojí se ke službě, pošle kód z Macu a název zařízení, převezme klíč a uloží ho.
 * Jeden pokus = jedno spojení; nic se neopakuje samo (kód má jen pár pokusů).
 */
export function pairRithmicDevice(input: {
  endpoint: string; code: string; name: string;
  socketFactory?: (url: string) => RithmicPairSocket;
  vault?: RithmicKeyVault | null;
  storage?: Pick<Storage, 'setItem'>;
  timeoutMs?: number;
  now?: () => number;
}): Promise<RithmicPairResult> {
  if (PREVIEW_READ_ONLY) return Promise.resolve({ ok: false, error: PREVIEW_BLOCK_TEXT });
  if (!rithmicDeviceLinkAllowed(env())) return Promise.resolve({ ok: false, error: 'Spárování s Macem tu není dostupné.' });
  const endpoint = normalizeRithmicEndpoint(input.endpoint, env().dev);
  if (!endpoint) return Promise.resolve({ ok: false, error: 'Adresa Macu není platná — čekám jméno ze sítě Tailscale, např. macbook-air.tail1234.ts.net.' });
  const code = input.code.replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z0-9]{8}$/.test(code)) return Promise.resolve({ ok: false, error: 'Kód má 8 znaků.' });
  const name = input.name.trim().slice(0, 40) || 'iPhone';
  return new Promise((resolve) => {
    let done = false;
    let socket: RithmicPairSocket;
    const finish = (result: RithmicPairResult): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { socket?.close(); } catch { /* už zavřené */ }
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, error: 'Mac neodpověděl — je zapnutý Tailscale v telefonu i na Macu a běží služba?' }), input.timeoutMs ?? 12_000);
    try { socket = (input.socketFactory ?? ((url) => new WebSocket(url) as unknown as RithmicPairSocket))(endpoint); }
    catch { finish({ ok: false, error: 'Spojení s Macem se nepodařilo otevřít.' }); return; }
    socket.onopen = () => { try { socket.send(JSON.stringify({ pair: { code, name } })); } catch { finish({ ok: false, error: 'Kód se nepodařilo odeslat.' }); } };
    socket.onerror = () => { if (!answered) finish({ ok: false, error: 'Mac není dostupný — zkontroluj Tailscale a adresu.' }); };
    // Mac po odeslání odpovědi spojení hned zavírá; ukládání klíče do Klíčenky ale ještě běží. Zavření po přijaté
    // odpovědi proto NENÍ chyba (18. 11. 2026: na iPhonu zavření předběhlo uložení a panel hlásil neúspěch,
    // přestože spárování proběhlo).
    let answered = false;
    socket.onclose = () => { if (!answered) finish({ ok: false, error: 'Mac spojení ukončil dřív, než párování doběhlo.' }); };
    socket.onmessage = (event) => {
      let message: { type?: unknown; ok?: unknown; error?: unknown; key?: unknown; deviceId?: unknown; scope?: unknown; name?: unknown };
      try { message = JSON.parse(String(event.data)) as typeof message; } catch { return; }
      if (message?.type !== 'paired') return;
      answered = true;
      if (message.ok !== true) { finish({ ok: false, error: typeof message.error === 'string' ? message.error : 'Párování se nepovedlo.' }); return; }
      const key = typeof message.key === 'string' && KEY_SHAPE.test(message.key) ? message.key : null;
      const link = parseLink(JSON.stringify({ endpoint, deviceId: message.deviceId, name: typeof message.name === 'string' ? message.name : name, scope: message.scope, pairedAt: (input.now ?? Date.now)() }), env().dev);
      if (!key || !link) { finish({ ok: false, error: 'Mac poslal neúplnou odpověď — spáruj znovu novým kódem.' }); return; }
      void (async () => {
        try {
          const store = input.vault === undefined ? await nativeVault() : input.vault;
          if (store) await store.secureSet({ key: RITHMIC_DEVICE_SECRET_KEY, value: key });
          else browserStore().setItem(RITHMIC_DEVICE_SECRET_KEY, key);
          (input.storage ?? window.localStorage).setItem(RITHMIC_DEVICE_LINK_KEY, JSON.stringify(link));
          // Kopie spárování do Klíčenky, aby přežilo přeinstalování appky. Selhání není chyba párování —
          // jen by se po příštím přeinstalování muselo párovat znovu.
          if (store) { try { await store.secureSet({ key: RITHMIC_DEVICE_LINK_KEY, value: JSON.stringify(link) }); } catch { /* viz výše */ } }
          finish({ ok: true, link });
        } catch {
          // Klíč nejde uložit → zařízení je u služby zapsané, ale nepoužitelné: na Macu ho odvolej a spáruj znovu.
          finish({ ok: false, error: 'Klíč se nepodařilo uložit do Klíčenky — na Macu toto zařízení odvolej a spáruj znovu.' });
        }
      })();
    };
  });
}
