// The desktop app owns sign-in, calls to OpenAI and the user's private archive.
// The production Replay is a chart window. Pairing is tab-scoped and in memory.
// Do not attach application credentials, session cookies or the user's ID here.
export const personalOrigin = 'http://127.0.0.1:4721';
export const chartOrigin = 'https://alphatrade-mentor-15.vercel.app';
export const macEvent = 'alphatrade:astra-desktop-change';
const protocol = 'alphatrade-replay/28';
export const canLink = () =>
  typeof window !== 'undefined' && window.location.origin === chartOrigin && window.top === window;
export type LinkKind = 'mentor' | 'archive';
export function handshake(data: unknown, kind: LinkKind) {
  const d = data as { protocol?: unknown; kind?: unknown; state?: unknown };
  return d?.protocol === protocol && d.kind === kind && d.state === 'ready';
}
export const greeting = (kind: LinkKind) => ({ protocol, kind, state: 'ready' });
const isJpeg = (image: unknown) =>
  image === undefined ||
  (typeof image === 'string' && image.startsWith('data:image/jpeg;base64,') && image.length < 700000);
const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;
/** Agent s Claudem: dotaz a data, nad kterými počítá. Nic z toho nespouští příkazy na Macu. */
export function acceptsAgentRequest(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const d = value as Record<string, unknown>;
  const only = (keys: string[]) => Object.keys(d).every((key) => keys.includes(key));
  if (d.mode === 'data' || d.mode === 'memory')
    return (
      only(['mode', 'session', 'data']) &&
      isText(d.session, 200) &&
      isText(d.data, 700000)
    );
  if (d.mode === 'aside')
    return (
      only(['mode', 'system', 'message', 'model']) &&
      isText(d.system, 24000) &&
      isText(d.message, 200000) &&
      (d.model === undefined || isText(d.model, 40))
    );
  return (
    d.mode === 'agent' &&
    only(['mode', 'session', 'system', 'intro', 'message', 'image', 'model']) &&
    isText(d.session, 120) &&
    isText(d.system, 24000) &&
    isText(d.intro, 60000) &&
    isText(d.message, 60000) &&
    (d.model === undefined || isText(d.model, 40)) &&
    isJpeg(d.image)
  );
}
export function acceptsMacRequest(value: unknown) {
  if (acceptsAgentRequest(value)) return true;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const d = value as Record<string, unknown>;
  if (d.mode === 'status') return Object.keys(d).length === 1;
  return (
    ['chat', 'playbook', 'study'].includes(String(d.mode)) &&
    typeof d.mode === 'string' &&
    typeof d.question === 'string' &&
    d.question.length > 0 &&
    d.question.length <= 3000 &&
    typeof d.context === 'string' &&
    d.context.length <= 48000 &&
    (d.image === undefined ||
      (typeof d.image === 'string' &&
        d.image.startsWith('data:image/jpeg;base64,') &&
        d.image.length < 700000)) &&
    Object.keys(d).every((k) => ['mode', 'question', 'context', 'image'].includes(k))
  );
}

/** Trvalé spojení: web volá Astru přímo, s klíčem z jednorázového povolení v jejím okně. */
export const webPath = '/web/replay-mentor';
export const runHeader = 'X-Astra-Run';
export const isMacKey = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const keyName = (owner: string) => 'alphatrade:astra-klic:' + owner;
function macKey(owner: string) {
  try {
    const key = localStorage.getItem(keyName(owner));
    return isMacKey(key) ? key : null;
  } catch {
    return null;
  }
}
function keepKey(owner: string, key: string | null) {
  try {
    if (key) localStorage.setItem(keyName(owner), key);
    else localStorage.removeItem(keyName(owner));
  } catch {
    /* Bez úložiště zůstane spojení přes okno. */
  }
}

type Link = {
  owner: string;
  /** Okno Astry a jeho kanál. Trvalé spojení je nemá. */
  peer?: Window;
  port?: MessagePort;
  close: () => void;
  send: (data: object, signal: AbortSignal) => Promise<Response>;
};
let linked: Link | undefined;
const changed = () => window.dispatchEvent(new Event(macEvent));
export const hasMac = (owner: string | null) => !!owner && owner === linked?.owner && !linked.peer?.closed;
export function disconnectMac(owner?: string | null) {
  if (linked && (!owner || linked.owner === owner)) linked.close();
}
export function localModelRequest(owner: string, data: object, signal: AbortSignal) {
  if (!hasMac(owner) || !linked || !acceptsMacRequest(data))
    return Promise.resolve(Response.json({ error: 'not_paired' }, { status: 409 }));
  return linked.send(data, signal);
}

function directFetch(key: string, data: object, signal: AbortSignal) {
  return fetch(personalOrigin + webPath, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify(data),
    signal,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
  });
}
/** Ověří klíč a vrátí spojení bez okna. `null` = Astra neběží, prohlížeč ji nepustil, nebo klíč neplatí. */
async function openDirect(owner: string, key: string, signal: AbortSignal): Promise<Link | null> {
  let run: string | null;
  try {
    const response = await directFetch(key, { mode: 'status' }, signal);
    // Jen Astra sama smí říct, že klíč neplatí. Výpadek ho nesmaže.
    if (response.status === 403 && (await response.json().catch(() => null))?.error === 'bad_key' && macKey(owner) === key)
      keepKey(owner, null);
    run = response.headers.get(runHeader);
    if (!response.ok || !run) return null;
    await response.body?.cancel();
  } catch {
    return null;
  }
  const link: Link = {
    owner,
    close() {
      if (linked !== link) return;
      linked = undefined;
      changed();
    },
    async send(data, cancel) {
      const gone = () => {
        link.close();
        return Response.json({ error: 'not_paired' }, { status: 409 });
      };
      // Stejný strop jako přes okno. Platí pro celou odpověď, ne jen pro její začátek.
      const limit = AbortSignal.any([cancel, AbortSignal.timeout(100000)]);
      try {
        const response = await directFetch(key, data, limit);
        // Nově spuštěná Astra rozhovor nezná. Nové spojení ho založí znovu.
        return response.status === 403 || response.headers.get(runHeader) !== run ? gone() : response;
      } catch (error) {
        if (limit.aborted) throw error;
        return gone();
      }
    },
  };
  return link;
}
let resuming: { owner: string; done: Promise<boolean> } | undefined;
/** Naváže trvalé spojení, pokud ho tenhle prohlížeč už jednou dostal povolené. Jinak neudělá nic. */
export function resumeMac(owner: string | null): Promise<boolean> {
  if (!owner || !canLink()) return Promise.resolve(false);
  if (hasMac(owner)) return Promise.resolve(true);
  if (resuming?.owner === owner) return resuming.done;
  const key = macKey(owner);
  if (!key) return Promise.resolve(false);
  const done = openDirect(owner, key, AbortSignal.timeout(60000)).then((link) => {
    if (resuming?.done === done) resuming = undefined;
    // Mezitím mohl klíč zmizet odpojením, nebo se karta připojila oknem.
    if (link && macKey(owner) === key && !hasMac(owner)) {
      linked?.close();
      linked = link;
      changed();
    }
    return hasMac(owner);
  });
  resuming = { owner, done };
  return done;
}
/** Odpojení, o které si člověk řekl: klíč zmizí tady i na Macu, takže se spojení samo neobnoví. */
export function forgetMac(owner: string) {
  const key = macKey(owner);
  keepKey(owner, null);
  disconnectMac(owner);
  if (key && canLink()) void directFetch(key, { mode: 'forget' }, AbortSignal.timeout(10000)).catch(() => {});
}

export type WebIdentity = { owner: string; label: string };
export function openMac(
  kind: LinkKind,
  identity: () => Promise<WebIdentity | null>,
  signal: AbortSignal,
  // Prohlížeč nebo rozšíření může window.open zablokovat i po kliknutí. Volající pak
  // ukáže obyčejný odkaz (rel="opener") a okno se ohlásí samo.
  blocked?: (url: string) => void,
): Promise<{ owner: string; archive?: unknown }> {
  if (!canLink())
    return Promise.reject(Error('Otevři Replay na hlavní webové adrese AlphaTrade na svém Macu.'));
  signal.throwIfAborted();
  const url = personalOrigin + (kind === 'mentor' ? '/#pripojit' : '/#prenos');
  let peer = window.open(url, '_blank', 'popup,width=530,height=650');
  if (!peer && !blocked) return Promise.reject(Error('Povol otevření okna Astry a zkus to znovu.'));
  const unavailable =
    'Astra na Macu neodpovídá. Spusť Astra.command ve složce AlphaTrade-Astra a zkus to znovu.';
  return new Promise((resolve, reject) => {
    let offered = false,
      done = false,
      paired = false;
    const channel = new MessageChannel(),
      port = channel.port1;
    const inflight = new Map<string, { event: (msg: any) => void; stop: () => void }>();
    const quit = () => finish('Připojení k Macu skončilo.');
    function finish(reason: string) {
      if (done) return;
      done = true;
      window.removeEventListener('message', ready);
      window.removeEventListener('pagehide', quit);
      signal.removeEventListener('abort', quit);
      clearInterval(watch);
      clearTimeout(timeout);
      for (const work of inflight.values()) work.stop();
      port.postMessage({ type: 'close' });
      port.close();
      channel.port2.close();
      if (linked?.port === port) {
        linked = undefined;
        changed();
      }
      if (!paired) reject(Error(reason));
    }
    const watch = setInterval(() => {
      if (peer?.closed) quit();
    }, 1200);
    const timeout = setTimeout(() => finish(unavailable), peer ? 12000 : 120000);
    window.addEventListener('pagehide', quit);
    signal.addEventListener('abort', quit, { once: true });
    function send(data: object, cancel: AbortSignal): Promise<Response> {
      cancel.throwIfAborted();
      return new Promise((ok, fail) => {
        if (done || !peer || peer.closed || !paired || linked?.port !== port) return fail(Error('disconnected'));
        const id = crypto.randomUUID();
        let writer: ReadableStreamDefaultController<Uint8Array> | undefined;
        const timer = setTimeout(() => stop(), 100000);
        function cleanup() {
          clearTimeout(timer);
          cancel.removeEventListener('abort', stop);
          inflight.delete(id);
        }
        function stop() {
          cleanup();
          const error = cancel.reason ?? Error('disconnected');
          if (writer) writer.error(error);
          fail(error);
          port.postMessage({ type: 'cancel', id });
        }
        cancel.addEventListener('abort', stop, { once: true });
        inflight.set(id, {
          stop,
          event(msg) {
            if (
              msg.type === 'head' &&
              !writer &&
              Number.isInteger(msg.status) &&
              (msg.status === 200 || (msg.status >= 400 && msg.status <= 599))
            ) {
              const stream = new ReadableStream<Uint8Array>({
                start(controller) {
                  writer = controller;
                },
                cancel: stop,
              });
              ok(
                new Response(stream, {
                  status: msg.status,
                  headers: { 'content-type': msg.stream ? 'application/x-ndjson' : 'application/json' },
                }),
              );
            } else if (msg.type === 'chunk' && writer && msg.bytes instanceof Uint8Array)
              writer.enqueue(msg.bytes);
            else if (msg.type === 'end' && writer) {
              writer.close();
              cleanup();
            } else stop();
          },
        });
        port.postMessage({ type: 'ask', id, data });
      });
    }
    async function ready(event: MessageEvent) {
      if (
        offered ||
        done ||
        (peer && event.source !== peer) ||
        event.origin !== personalOrigin ||
        !handshake(event.data, kind)
      )
        return;
      const local = (peer ??= event.source as Window);
      offered = true;
      clearTimeout(timeout);
      window.removeEventListener('message', ready);
      try {
        const profile = await identity();
        if (!profile || done) return finish('Nejprve se přihlas do AlphaTrade.');
        port.onmessageerror = quit;
        port.onmessage = async ({ data }) => {
          if (done || !data) return;
          if (data.type === 'close') return quit();
          if (paired) {
            if (data.type === 'status') changed();
            else inflight.get(data.id)?.event(data);
            return;
          }
          if (data.type !== kind) return;
          const current = await identity().catch(() => null);
          if (paired || done) return;
          if (!current || current.owner !== profile.owner || signal.aborted) return quit();
          paired = true;
          signal.removeEventListener('abort', quit);
          if (kind === 'archive') {
            resolve({ owner: profile.owner, archive: data.archive });
            finish('');
          } else {
            linked?.close();
            linked = { owner: profile.owner, peer: local, port, close: quit, send };
            // Novější Astra pošle i klíč. Když s ním jde spojení navázat přímo, okno už není potřeba.
            if (isMacKey(data.key)) {
              const windowed = linked;
              keepKey(profile.owner, data.key);
              const direct = await openDirect(profile.owner, data.key, AbortSignal.timeout(60000));
              if (direct && macKey(profile.owner) === data.key && (!linked || linked === windowed)) {
                linked = direct;
                port.postMessage({ type: 'permanent' });
                finish('');
              } else if (done) return reject(Error('Připojení k Macu skončilo.'));
            }
            changed();
            resolve({ owner: profile.owner });
          }
        };
        local.postMessage({ protocol, kind, state: 'offer', label: profile.label }, personalOrigin, [
          channel.port2,
        ]);
      } catch {
        finish(unavailable);
      }
    }
    window.addEventListener('message', ready);
    if (!peer) blocked?.(url);
  });
}

// Runs inside the local, user-controlled app only. A new tab gets a new
// channel. Site messages cannot sign in, sign out, read the vault or run a tool.
export function receiveChart(kind: LinkKind, accept: (port: MessagePort, label: string) => void) {
  if (location.origin !== personalOrigin || window.top !== window || !window.opener) return;
  const opener: Window = window.opener;
  function receive(event: MessageEvent) {
    const d = event.data;
    if (
      event.origin !== chartOrigin ||
      event.source !== opener ||
      d?.protocol !== protocol ||
      d?.kind !== kind ||
      d?.state !== 'offer' ||
      typeof d.label !== 'string' ||
      d.label.length > 100 ||
      event.ports.length !== 1
    )
      return;
    window.removeEventListener('message', receive);
    window.opener = null;
    accept(event.ports[0], d.label);
  }
  window.addEventListener('message', receive);
  opener.postMessage(greeting(kind), chartOrigin);
  return () => window.removeEventListener('message', receive);
}
