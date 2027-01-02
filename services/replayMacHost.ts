import { acceptsMacRequest, personalOrigin } from './replayMac';

// Installed on the Mac. Only the tab approved by the local user holds this MessagePort.
// The approval also carries a key: with it the same website can call the loopback server
// directly (server/replayMacWeb.ts), so this window is no longer needed.
export function runMacSession(
  port: MessagePort,
  onClose: () => void,
  onActivity: (text: string) => void,
  key?: string,
  onPermanent?: () => void,
) {
  if (location.origin !== personalOrigin) throw Error('Spusť místní Astru na portu 4721.');
  const requests = new Map<string, AbortController>();
  const working = new Set<string>();
  let open = true;
  function stop() {
    if (!open) return;
    open = false;
    port.postMessage({ type: 'close' });
    for (const controller of requests.values()) controller.abort();
    requests.clear();
    port.close();
    window.removeEventListener('pagehide', stop);
    onClose();
  }
  window.addEventListener('pagehide', stop);
  port.onmessageerror = stop;
  port.onmessage = async ({ data: msg }) => {
    if (!open || !msg) return;
    if (msg.type === 'close') return stop();
    if (msg.type === 'permanent') return onPermanent?.();
    const id = msg.id;
    if (typeof id !== 'string' || id.length > 64) return;
    if (msg.type === 'cancel') {
      requests.get(id)?.abort();
      return;
    }
    if (msg.type !== 'ask' || !acceptsMacRequest(msg.data) || requests.has(id) || requests.size >= 6) {
      port.postMessage({ type: 'fail', id });
      return;
    }
    const controller = new AbortController();
    requests.set(id, controller);
    const { signal } = controller;
    const mode = msg.data.mode;
    // Stav a data odpovídají jedním JSONem, ostatní dotazy proudem.
    const plain = mode === 'status' || mode === 'data' || mode === 'memory';
    let completed = false;
    try {
      if (!plain) {
        working.add(id);
        onActivity('Zpracovávám dotaz z Replaye…');
      }
      const response = await fetch('/api/ai/replay-mentor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        cache: 'no-store',
        redirect: 'error',
        body: JSON.stringify(msg.data),
      });
      const format = response.headers.get('content-type') ?? '';
      const stream = format.startsWith('application/x-ndjson');
      // Never forward headers, cookies, redirect pages or login/logout responses.
      if (response.ok && (plain ? !format.startsWith('application/json') : !stream))
        throw Error('format');
      port.postMessage({ type: 'head', id, status: response.status, stream });
      if (plain || !response.ok) {
        const d = await response.json().catch(() => ({}));
        const safe = !response.ok
          ? { error: d.error }
          : {
              configured: !!d.configured,
              plan: true,
              astra: !!d.astra,
              agent: !!d.agent,
              aside: !!d.aside,
              held: Number.isSafeInteger(d.held) ? d.held : undefined,
              model: d.model,
              reason: d.reason,
              waiting: !!d.waiting,
              renewable: !!d.renewable,
            };
        port.postMessage({ type: 'chunk', id, bytes: new TextEncoder().encode(JSON.stringify(safe)) });
      } else {
        const reader = response.body!.getReader();
        // The chart can cancel its reader as soon as it receives the final
        // NDJSON frame, before the HTTP stream closes. Acknowledge that frame
        // even across arbitrary packet boundaries. Never infer success from EOF.
        const decoder = new TextDecoder();
        let pending = '',
          size = 0;
        try {
          while (!signal.aborted) {
            const next = await reader.read();
            if (next.done) break;
            size += next.value.length;
            if (size > 1500000) throw Error('size');
            port.postMessage({ type: 'chunk', id, bytes: next.value });
            const frames = (pending + decoder.decode(next.value, { stream: true })).split('\n');
            pending = frames.pop()!;
            if (frames.some((frame) => frame.trim() === '{"done":true}')) {
              completed = true;
              break;
            }
          }
        } finally {
          await reader.cancel().catch(() => {});
        }
      }
      if (!signal.aborted) port.postMessage({ type: 'end', id });
    } catch {
      if (!signal.aborted) port.postMessage({ type: 'fail', id });
    } finally {
      requests.delete(id);
      if (working.delete(id) && open && !working.size) {
        onActivity(
          completed
            ? 'Odpověď se vrátila do Replaye.'
            : signal.aborted
              ? 'Dotaz byl zrušen.'
              : 'Dotaz neprošel. Zkontroluj připojení.',
        );
      }
    }
  };
  port.postMessage(key ? { type: 'mentor', key } : { type: 'mentor' });
  return stop;
}
