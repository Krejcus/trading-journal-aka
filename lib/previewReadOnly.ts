// Náhled vzhledu „jen pro čtení“ (15. 12. 2026): vývojová instance appky na jiném portu nad skutečnými daty.
// Zapíná se jen ve vývojovém běhu proměnnou VITE_PREVIEW_READONLY=1; v produkčním sestavení je vždy vypnutý.
// Náhled NIC neposílá: žádný příkaz službě Rithmic (ani brzdy — ty jsou na skutečné appce), žádný zápis do Supabase
// ani na API. Je to druhá pojistka vedle služby, která cizímu portu dává jen rozsah „čtení“ (na zkušebním systému
// Rithmic Test služba rozsah nehlídá, tam drží jen tento zámek). Zprávy `view`/`orderFlow`/`metric` nejsou příkazy
// a procházejí; `view` může ve službě vyvolat čtení limitů účtu (stejně jako každé otevření appky).
// Zámek jen ubírá; nic nepovoluje a žádný příkaz neautorizuje (INV-UI-01).

/** Původy skutečné appky: tam se zámek NIKDY nezapne, i kdyby proměnná prosákla ze shellu nebo .env.local (INV-UI-02). */
const APP_ORIGINS = new Set(['http://localhost:3000', 'http://127.0.0.1:3000', 'https://alphatrade-mentor-15.vercel.app']);

export function previewReadOnlyFrom(env: { DEV?: boolean; VITE_PREVIEW_READONLY?: string } | undefined, origin: string | null): boolean {
  if (env?.DEV !== true || env.VITE_PREVIEW_READONLY !== '1') return false;
  if (origin === null) return false;
  if (APP_ORIGINS.has(origin)) {
    console.error('[náhled] VITE_PREVIEW_READONLY=1 je nastavené na adrese skutečné appky — zámek náhledu se NEZAPNUL, brzdy fungují. Náhled pouštěj na jiném portu.');
    return false;
  }
  return true;
}

const hereOrigin = (): string | null => { try { return typeof window === 'undefined' ? null : window.location.origin; } catch { return null; } };
export const PREVIEW_READ_ONLY: boolean = previewReadOnlyFrom({ DEV: import.meta.env?.DEV === true, VITE_PREVIEW_READONLY: import.meta.env?.VITE_PREVIEW_READONLY }, hereOrigin());

export const PREVIEW_BLOCK_TEXT = 'Náhled jen pro čtení — nic se neodeslalo.';

/** Jediné dotazy na službu Rithmic, které náhled pustí: čtou stav a nic nemění. */
const READ_OPS = new Set(['copier-status', 'risk-status', 'lookup']);

/** Smí tento příkaz z náhledu odejít službě? Cokoli neznámého ne (fail-closed). */
export function previewAllowsCommand(op: unknown): boolean {
  return typeof op === 'string' && READ_OPS.has(op);
}

/**
 * Smí tento HTTP požadavek z náhledu odejít? Čtení (GET/HEAD/OPTIONS) ano. Ze zápisových metod jen přihlášení
 * k Supabase (`/auth/v1/token|otp|verify`), bez kterého by se appka nenačetla. Vše ostatní ne — včetně RPC, které umí zapisovat.
 */
export function previewAllowsRequest(method: string | undefined, url: string): boolean {
  const verb = (method ?? 'GET').toUpperCase();
  if (verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS') return true;
  try {
    const { pathname } = new URL(url, 'http://localhost');
    // Jen získání a obnova přihlášení. Odhlášení (zneplatnilo by i skutečnou appku) a změna účtu ne.
    return pathname === '/auth/v1/token' || pathname === '/auth/v1/otp' || pathname === '/auth/v1/verify';
  } catch { return false; }
}

/** Obalí fetch, XHR a sendBeacon tak, aby z náhledu neodešel žádný zápis. Volá se jednou při startu. */
export function installPreviewReadOnly(target: Window & typeof globalThis): void {
  const realFetch = target.fetch.bind(target);
  target.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? (typeof input === 'object' && !(input instanceof URL) ? input.method : undefined);
    if (!previewAllowsRequest(method, url)) {
      console.warn(`[náhled] zablokovaný zápis: ${method} ${url.split('?')[0]}`);
      return Promise.reject(new Error(PREVIEW_BLOCK_TEXT));
    }
    return realFetch(input, init);
  };
  const realOpen = target.XMLHttpRequest.prototype.open;
  target.XMLHttpRequest.prototype.open = function open(this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    if (!previewAllowsRequest(method, String(url))) throw new Error(PREVIEW_BLOCK_TEXT);
    return (realOpen as (...args: unknown[]) => void).call(this, method, url, ...rest);
  } as typeof realOpen;
  if (target.navigator?.sendBeacon) target.navigator.sendBeacon = () => false;
  showPreviewBanner(target.document);
}

/** Pevný pruh přes celou appku a titulek karty: nezávislé na stránce, záložce i vzhledu. Tlačítka v náhledu nic neposílají. */
function showPreviewBanner(doc: Document | undefined): void {
  if (!doc?.createElement) return;
  const place = () => {
    if (!doc.body || doc.getElementById('at-preview-readonly')) return;
    const bar = doc.createElement('div');
    bar.id = 'at-preview-readonly';
    bar.textContent = 'NÁHLED · jen čtení — odsud neodejde žádný příkaz ani brzda. Vypnout, zastavit a zavřít jde jen ve skutečné appce.';
    bar.setAttribute('role', 'status');
    bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;padding:6px 12px calc(6px + env(safe-area-inset-bottom,0px));background:#f59e0b;color:#111827;font:800 12px/1.3 system-ui,sans-serif;text-align:center;pointer-events:none';
    doc.body.appendChild(bar);
    doc.title = `NÁHLED · ${doc.title.replace(/^NÁHLED · /, '')}`;
  };
  if (doc.body) place(); else doc.addEventListener('DOMContentLoaded', place);
}
