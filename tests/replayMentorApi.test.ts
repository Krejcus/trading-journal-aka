import { afterEach, describe, expect, it, vi } from 'vitest';
import { createReplayMentorHandler } from '../server/replayMentorApi';
import { createMentorProvider } from '../server/replayMentorProvider';
import { askChatGPT, mentorStatus, exchangeOffer } from '../services/replayCloud';
import { replayAccess } from '../services/replayAccess';

vi.mock('../services/replayAccess', () => ({
  replayAccess: vi.fn(async () => ({
    url: '/api/ai/replay-mentor',
    headers: { Authorization: 'Bearer demo-user' },
  })),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const image = 'data:image/jpeg;base64,/9j/2Q==';
const view = { context: '{"cursor":150,"symbol":"MNQ"}', time: 150, drawings: 2, decisions: 1, image };
const chat = { mode: 'chat', context: view.context, question: 'Vidíš kresby?', image };
const sdp = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n';
const voice = { mode: 'voice', sdp };
function streaming(final = 'response.completed') {
  const values = [
    { type: 'response.created', metadata: 'hidden-id' },
    { type: 'response.output_text.delta', delta: 'První část, ' },
    { type: 'response.output_text.delta', delta: 'druhá část.' },
    { type: final, response: { id: 'hidden-response' } },
  ];
  const all = new TextEncoder().encode(
    values.map((event) => 'data: ' + JSON.stringify(event) + '\r\n\r\n').join(''),
  );
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < all.length; i += 7) controller.enqueue(all.slice(i, i + 7));
      controller.close();
    },
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
}
function fixture() {
  const send = vi.fn(async (_url: string, _init: RequestInit) => streaming());
  const authorize = vi.fn(async (_token: string): Promise<string | null> => 'user-id');
  const enabled = vi.fn((id: string) => id === 'user-id');
  const key = vi.fn(() => 'server-credential');
  const now = vi.fn(() => 1000);
  const deps = { authorize, enabled, key, now, fetch: send as typeof fetch };
  const provide = createMentorProvider(deps);
  const handler = createReplayMentorHandler(deps);
  const req: any = {
    method: 'POST',
    headers: { authorization: 'Bearer demo-user', 'content-type': 'application/json' },
    body: chat,
  };
  const res: any = {
    setHeader: vi.fn(),
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
    end: vi.fn(),
    once: vi.fn(),
    write: vi.fn(),
  };
  const signal = new AbortController().signal;
  const bridge = vi.fn(async (_url: string, init: RequestInit) =>
    provide('user-id', JSON.parse(String(init.body)), signal),
  );
  return { send, authorize, enabled, key, now, provide, handler, req, res, signal, bridge };
}

describe('Replay Mentor · server a klient', () => {
  it('authenticates, checks explicit access, and rejects oversized and cross-origin preflight requests', async () => {
    const f = fixture();
    f.req.method = 'OPTIONS';
    f.req.headers.origin = 'https://invalid.example';
    await f.handler(f.req, f.res);
    expect(f.res.status).toHaveBeenLastCalledWith(403);
    f.req.method = 'POST';
    delete f.req.headers.authorization;
    await f.handler(f.req, f.res);
    expect(f.res.status).toHaveBeenLastCalledWith(401);
    f.req.headers.authorization = 'Bearer demo-user';
    f.req.headers['content-length'] = '750001';
    await f.handler(f.req, f.res);
    expect(f.res.status).toHaveBeenLastCalledWith(413);
    expect(f.authorize).not.toHaveBeenCalled();
    delete f.req.headers['content-length'];
    f.authorize.mockResolvedValueOnce(null);
    await f.handler(f.req, f.res);
    expect(f.res.status).toHaveBeenLastCalledWith(401);
    f.enabled.mockReturnValue(false);
    await f.handler(f.req, f.res);
    expect(f.res.status).toHaveBeenLastCalledWith(403);
    expect(f.enabled).toHaveBeenCalledWith('user-id');
    expect(f.send).not.toHaveBeenCalled();
  });
  it('only checks server configuration on status, and never starts a call without a key', async () => {
    const f = fixture();
    vi.stubGlobal('fetch', f.bridge);
    await mentorStatus('user-id', f.signal);
    expect(JSON.parse(String(f.bridge.mock.calls[0][1].body))).toEqual({ mode: 'status' });
    f.key.mockReturnValue('');
    await expect(mentorStatus('user-id', f.signal)).rejects.toThrow('klíč');
    await expect(exchangeOffer('user-id', sdp, f.signal)).rejects.toThrow('klíč');
    expect(f.send).not.toHaveBeenCalled();
  });
  it('does not send anything after account change or cancellation', async () => {
    const f = fixture();
    vi.stubGlobal('fetch', f.bridge);
    vi.mocked(replayAccess).mockResolvedValueOnce(null);
    await expect(askChatGPT('user-id', 'test', view, f.signal, vi.fn())).rejects.toThrow('vlastník');
    await expect(askChatGPT('user-id', 'test', view, AbortSignal.abort(), vi.fn())).rejects.toThrow();
    expect(f.bridge).not.toHaveBeenCalled();
  });
  it('streams Czech UTF-8 fragments through the provider and browser and does not expose internals', async () => {
    const f = fixture();
    vi.stubGlobal('fetch', f.bridge);
    await expect(askChatGPT('user-id', chat.question, view, f.signal, vi.fn())).resolves.toBe(
      'První část, druhá část.',
    );
    const [url, init] = f.send.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/responses');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer server-credential' });
    const data = JSON.parse(String(init.body));
    expect(data).toMatchObject({ model: 'chat-latest', store: false, stream: true });
    expect(data.input[0].content[1]).toEqual({ type: 'input_image', image_url: image, detail: 'auto' });
    expect(data.tools).toBeUndefined();
    expect(init.body).not.toContain('user-id');
    expect(init.body).not.toContain('demo-user');
    expect(JSON.stringify(f.bridge.mock.calls)).not.toContain('server-credential');
  });
  it('only relays whitelisted text events over the authenticated HTTP route', async () => {
    const f = fixture();
    f.req.body = {
      ...chat,
      apiKey: 'private-client-key',
      url: 'http://invalid',
      tools: [1],
      model: 'malicious',
    };
    await f.handler(f.req, f.res);
    expect(f.authorize).toHaveBeenCalledWith('demo-user');
    expect(f.res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    const text = Buffer.concat(f.res.write.mock.calls.map((call) => call[0])).toString('utf8');
    expect(text).toContain('"done":true');
    expect(text).not.toMatch(/hidden|server-credential|demo-user/);
    expect(JSON.stringify(f.send.mock.calls)).not.toMatch(/private-client-key|malicious|http:\/\/invalid/);
  });
  it.each(['response.failed', 'response.incomplete', 'abrupt-end', 'error'])(
    'rejects unfinished streams %s',
    async (end) => {
      const f = fixture();
      f.send.mockImplementationOnce(async () => streaming(end));
      vi.stubGlobal('fetch', f.bridge);
      await expect(askChatGPT('user-id', 'test', view, f.signal, vi.fn())).rejects.toThrow('nedorazila celá');
    },
  );
  it('accepts a WebRTC audio offer, controls VAD on the server and returns only the SDP answer', async () => {
    const f = fixture();
    f.send.mockResolvedValueOnce(new Response(sdp, { headers: { location: '/private-identifier' } }));
    vi.stubGlobal('fetch', f.bridge);
    await expect(exchangeOffer('user-id', sdp, f.signal)).resolves.toBe(sdp);
    const [url, init] = f.send.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/realtime/calls');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer server-credential' });
    const form = init.body as FormData;
    expect(form.get('sdp')).toBe(sdp);
    expect(JSON.parse(String(form.get('session')))).toMatchObject({
      type: 'realtime',
      model: 'gpt-realtime-2.1',
      output_modalities: ['audio'],
      audio: {
        input: { turn_detection: { type: 'semantic_vad', create_response: false, interrupt_response: true } },
        output: { voice: 'marin' },
      },
    });
  });
  it('keeps speech available if the optional input transcription model was rejected before the call', async () => {
    const f = fixture();
    f.send.mockResolvedValueOnce(
      Response.json({ error: { param: 'session.audio.input.transcription.model' } }, { status: 400 }),
    );
    f.send.mockResolvedValueOnce(new Response(sdp));
    const result = await f.provide('a', voice, f.signal);
    expect(await result.json()).toEqual({ sdp });
    const inputs = f.send.mock.calls.map(
      ([, init]) => JSON.parse(String((init.body as FormData).get('session'))).audio.input,
    );
    expect(inputs[0].transcription.language).toBe('cs');
    expect(inputs[1].transcription).toBeUndefined();
    expect(inputs[1].turn_detection).toEqual(inputs[0].turn_detection);
  });
  it.each([400, 404, 429, 500])('never retries an unrelated or ambiguous voice error %s', async (status) => {
    const f = fixture();
    f.send.mockResolvedValueOnce(
      Response.json({ error: { param: 'session.model', code: 'model_not_found' } }, { status }),
    );
    expect((await f.provide('a', voice, f.signal)).ok).toBe(false);
    expect(f.send).toHaveBeenCalledOnce();
  });
  it('rejects browser-supplied URLs, non-JPEG data, large content, malformed contexts and video offers', async () => {
    const f = fixture();
    for (const input of [
      { ...chat, image: 'https://invalid.example/x.jpg' },
      { ...chat, image: 'data:image/jpeg;base64,ZXhhbXBsZQ==' },
      { ...chat, context: 'not json' },
      { ...chat, question: 'x'.repeat(3001) },
      null,
      { ...voice, sdp: sdp + 'm=video 9\r\n' },
      { ...voice, sdp: 'v=0\nm=audio test\n' },
      { mode: 'other' },
    ]) {
      expect((await f.provide('a', input, f.signal)).status).toBe(400);
    }
    expect(f.send).not.toHaveBeenCalled();
  });
  it('limits paid calls by identity and mode while hiding upstream errors', async () => {
    const f = fixture();
    f.send.mockImplementation(async () => new Response('private diagnostics', { status: 401 }));
    for (let i = 0; i < 3; i++) {
      const response = await f.provide('a', voice, f.signal);
      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({ error: 'key' });
    }
    expect((await f.provide('a', voice, f.signal)).status).toBe(429);
    expect((await f.provide('a', chat, f.signal)).status).toBe(502);
    expect((await f.provide('b', voice, f.signal)).status).toBe(502);
    f.now.mockReturnValue(62000);
    expect((await f.provide('a', voice, f.signal)).status).toBe(502);
  });
});
