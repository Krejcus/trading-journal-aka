import { afterEach, describe, expect, it, vi } from 'vitest';
import { personalOrigin } from '../services/replayMac';
import { runMacSession } from '../services/replayMacHost';

afterEach(() => vi.unstubAllGlobals());

function session(request: typeof fetch) {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('location', { origin: personalOrigin });
  vi.stubGlobal('fetch', request);
  const postMessage = vi.fn();
  const port = { postMessage, close: vi.fn() } as unknown as MessagePort;
  const activity = vi.fn();
  const end = vi.fn();
  const stop = runMacSession(port, end, activity);
  const send = async (data: unknown) => port.onmessage!.call(port, { data } as MessageEvent);
  const ask = (id = 'one', data: object = { mode: 'chat', context: '{}', question: 'Test' }) =>
    send({ type: 'ask', id, data });
  return { ask, send, activity, postMessage, end, stop };
}
const ndjson = { headers: { 'content-type': 'application/x-ndjson' } };

describe('Astra on Mac · tab lifecycle', () => {
  it('finishes after the split done frame without waiting for the HTTP connection to close', async () => {
    const encoder = new TextEncoder();
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(encoder.encode('{"delta":"odpověď"}\n{"do'));
        c.enqueue(encoder.encode('ne":true}\n'));
      },
      cancel,
    });
    const h = session(async () => new Response(stream, ndjson));
    await h.ask();
    expect(h.activity).toHaveBeenLastCalledWith('Odpověď se vrátila do Replaye.');
    expect(h.postMessage).toHaveBeenLastCalledWith({ type: 'end', id: 'one' });
    expect(cancel).toHaveBeenCalledOnce();
    await h.send({ type: 'cancel', id: 'one' });
    expect(h.activity).toHaveBeenCalledTimes(2);
    h.stop();
  });
  it('an incomplete stream or network error clears the busy state without claiming success', async () => {
    for (const request of [
      async () => new Response('{"delta":"část"}\n', ndjson),
      async () => {
        throw Error('offline');
      },
    ]) {
      const h = session(request);
      await h.ask();
      expect(h.activity).toHaveBeenLastCalledWith('Dotaz neprošel. Zkontroluj připojení.');
      h.stop();
    }
  });
  it('keeps status checks silent and reports cancellation only when the last request ends', async () => {
    const h = session(async (_url, init) => {
      if (JSON.parse(String(init?.body)).mode === 'status')
        return Response.json({ configured: true, plan: true, astra: true });
      return new Promise<Response>((_, reject) =>
        init!.signal!.addEventListener('abort', () => reject(Error('aborted')), { once: true }),
      );
    });
    const first = h.ask('one');
    const second = h.ask('two');
    await h.ask('presence', { mode: 'status' });
    await h.send({ type: 'cancel', id: 'one' });
    await first;
    expect(h.activity).toHaveBeenLastCalledWith('Zpracovávám dotaz z Replaye…');
    await h.send({ type: 'cancel', id: 'two' });
    await second;
    expect(h.activity).toHaveBeenLastCalledWith('Dotaz byl zrušen.');
    h.stop();
    expect(h.end).toHaveBeenCalledOnce();
  });
  it('does not send a model request after page close or on a foreign origin', async () => {
    const fetch = vi.fn();
    const h = session(fetch);
    await h.send({ type: 'close' });
    await h.ask();
    expect(fetch).not.toHaveBeenCalled();
    vi.stubGlobal('location', { origin: 'https://example.invalid' });
    expect(() => runMacSession({} as MessagePort, vi.fn(), vi.fn())).toThrow();
  });
});
