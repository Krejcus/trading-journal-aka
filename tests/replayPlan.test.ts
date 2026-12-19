import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { createReplayPlan } from '../server/replayPlan';
import { createMentorProvider } from '../server/replayMentorProvider';
import { askChatGPT, checkChartImage } from '../services/replayCloud';
vi.mock('../services/replayAccess', () => ({
  replayAccess: async () => ({ url: '/api/ai/replay-mentor', headers: {} }),
}));
const origin = 'http://127.0.0.1:4721';
function requestAdapter(response: Response) {
  const send = vi.fn(async (_url: string, _init: RequestInit) => response);
  const diagnose = vi.fn();
  const provider = createMentorProvider({
    fetch: send as typeof fetch,
    key: () => 'sample',
    now: Date.now,
    planModel: 'gpt-6.3-astra',
    planAstra: true,
    diagnose,
  });
  const result = provider(
    'test',
    { mode: 'chat', question: 'Kontrola', context: '{"symbol":"MNQ","cursor":150}' },
    new AbortController().signal,
  );
  return { send, diagnose, result };
}

it.each(['text/plain; charset=UTF-8', 'application/octet-stream', ''])(
  'checks the actual event frames if the plan transport lost its SSE type (%s)',
  async (type) => {
    const sse =
      ': heartbeat\r\nevent: response.output_text.delta\r\ndata: {"type":"response.output_text.delta","delta":"Čára"}\r\n\r\n' +
      'data: {"type":"response.completed","response":{"status":"completed","metadata":"private"}}';
    const response = new Response(new TextEncoder().encode(sse), {
      headers: type ? { 'content-type': type } : {},
    });
    const { send, diagnose, result } = requestAdapter(response);
    expect(await (await result).text()).toBe('{"delta":"Čára"}\n{"done":true}\n');
    expect(send.mock.calls[0][1].headers).toMatchObject({ Accept: 'text/event-stream' });
    expect(send).toHaveBeenCalledOnce();
    expect(JSON.stringify(diagnose.mock.calls)).not.toMatch(/private|Čára|sample/);
  },
);
it('only reads assistant output in a complete terminal frame if no deltas arrived', async () => {
  const output = [
    { type: 'reasoning', text: 'hidden' },
    { type: 'message', role: 'user', content: [{ type: 'output_text', text: 'private' }] },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Výsledek' }] },
  ];
  const body =
    'data: ' + JSON.stringify({ type: 'response.completed', response: { status: 'completed', output } });
  const { result } = requestAdapter(new Response(body));
  expect(await (await result).text()).toBe('{"delta":"Výsledek"}\n{"done":true}\n');
});
it.each([
  '<html>\ndata: {"type":"response.output_text.delta","delta":"private"}\ndata: {"type":"response.completed"}\n',
  '{"text":"private"}',
  'data: {"type":"response.output_text.delta","delta":"část"}\ndata: [DONE]\n',
  'data: {"type":"response.output_text.delta","delta":"část"}\ndata: {"type":"response.completed","response":{"status":"failed"}}',
  'data: {"type":"response.completed","response":{"status":"completed"}}',
  'data: invalid',
])('rejects malformed, mislabeled and truncated streams %#', async (body) => {
  const { result, send, diagnose } = requestAdapter(new Response(body));
  const delivered = await (await result).text();
  expect(delivered).toContain('"error"');
  expect(delivered + JSON.stringify(diagnose.mock.calls)).not.toMatch(/"done"|private|sample/);
  expect(send).toHaveBeenCalledOnce();
});
it.each([
  [400, 'subscription_sharing_unsupported_capability', 'plan_capability'],
  [400, 'invalid_image_format', 'plan_image'],
  [403, 'subscription_sharing_user_not_eligible', 'plan_policy'],
  [503, 'subscription_sharing_user_unavailable', 'plan_unavailable'],
  [400, 'unknown', 'plan_request'],
  [200, 'unknown', 'plan_stream'],
] as const)('maps provider failure %i %s without logging service bodies', async (status, code, expected) => {
  const { result, send, diagnose } = requestAdapter(
    Response.json({ error: { code, message: 'private', param: 'private' } }, { status }),
  );
  const value = await result;
  expect(value.ok).toBe(false);
  expect(await value.json()).toEqual({ error: expected });
  expect(JSON.stringify(diagnose.mock.calls)).not.toMatch(/private|sample/);
  expect(send).toHaveBeenCalledOnce();
});

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
function setup(fault = '') {
  const client = 'oaiapp_mock';
  const save = vi.fn();
  let challenge = '';
  const fetcher = vi.fn(async (url: string, opts: RequestInit) => {
    if (url.endsWith('/oauth/token')) {
      const fields = opts.body as URLSearchParams;
      challenge = createHash('sha256').update(fields.get('code_verifier')!).digest('base64url');
      const data =
        encode({ alg: 'RS256', kid: '1' }) +
        '.' +
        encode({
          nonce: fault === 'nonce' ? 'bad' : auth.get('nonce'),
          iss: 'https://auth.openai.com',
          sub: 'test',
          exp: Date.now() / 1000 + 120,
          aud: fault === 'aud' ? 'other' : client,
        });
      const signature = sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url');
      return Response.json({
        scope:
          fault === 'scope'
            ? 'openid'
            : 'openid chatgpt.tokens.use.direct' + (fault === 'renew' ? ' offline_access' : ''),
        refresh_token: fault === 'renew' ? 'rotate-base' : undefined,
        id_token: data + '.' + (fault === 'signature' ? 'bad' : signature),
        access_token: 'secret',
        token_type: 'Bearer',
        expires_in: 3600,
      });
    }
    if (url.endsWith('jwks.json'))
      return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: '1' }] });
    return Response.json({
      models: [
        { slug: 'audio', visibility: 'list', input_modalities: ['audio'] },
        { slug: 'vision', visibility: 'list', input_modalities: ['image'] },
        {
          slug: 'gpt-6.3-astra',
          visibility: fault === 'astra' || fault === 'text' ? 'list' : 'hide',
          input_modalities: fault === 'text' ? ['text'] : ['text', 'image'],
        },
      ],
    });
  });
  const plan = createReplayPlan(origin, fetcher as unknown as typeof fetch, {
    load: () => ({ host: 'urn:uuid:' + crypto.randomUUID() }),
    save,
  });
  const auth = new URL(plan.start('browser')).searchParams;
  const query = new URLSearchParams({ code: 'test', state: auth.get('state')!, client_id: client });
  return { plan, query, fetcher, auth, save, challenge: () => challenge };
}
async function signedRenewable() {
  const f = setup('renew');
  expect(await f.plan.finish('browser', f.query)).toBe(true);
  expect(f.plan.status('browser')).toMatchObject({ configured: true, renewable: true });
  expect(f.plan.status('other').renewable).toBe(false);
  expect(JSON.stringify([f.plan.status('browser'), f.save.mock.calls])).not.toMatch(/secret|rotate-|renewed/);
  f.fetcher.mockClear();
  return f;
}
const rotated = (suffix: string) => ({
  scope: 'openid offline_access chatgpt.tokens.use.direct',
  token_type: 'bearer',
  access_token: 'renewed-' + suffix,
  refresh_token: 'rotate-' + suffix,
  expires_in: 3600,
});
it('rotates on demand once across two tabs and revokes only the latest in-memory session', async () => {
  vi.useFakeTimers();
  try {
    const { plan, fetcher, save } = await signedRenewable();
    const before = plan.connection('browser')!;
    vi.advanceTimersByTime(3700000);
    expect(await plan.ready('other')).toBeUndefined();
    expect(plan.connection('browser')).toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
    fetcher.mockResolvedValueOnce(Response.json(rotated('one')));
    const [a, b] = await Promise.all([plan.ready('browser'), plan.ready('browser')]);
    expect(a).toBe(before);
    expect(b?.access).toBe('renewed-one');
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0][0]).toBe('https://auth.openai.com/api/accounts/oauth/token');
    const body = (i: number) => Object.fromEntries(fetcher.mock.calls[i][1].body as URLSearchParams);
    expect(body(0)).toEqual({
      grant_type: 'refresh_token',
      client_id: 'oaiapp_mock',
      refresh_token: 'rotate-base',
      resource: 'https://api.openai.com/v1',
    });
    expect(await plan.ready('browser')).toBe(a);
    vi.advanceTimersByTime(3700000);
    fetcher.mockResolvedValueOnce(Response.json(rotated('two')));
    expect((await plan.ready('browser'))?.access).toBe('renewed-two');
    expect(body(1).refresh_token).toBe('rotate-one');
    expect(JSON.stringify([plan.status('browser'), save.mock.calls])).not.toMatch(/secret|renewed|rotate-/);
    await plan.logout('other');
    expect(fetcher).toHaveBeenCalledTimes(2);
    fetcher.mockResolvedValueOnce(new Response(null, { status: 200 }));
    await plan.logout('browser');
    expect(fetcher.mock.calls[2][0]).toBe('https://auth.openai.com/api/accounts/oauth/revoke');
    expect(body(2)).toEqual({
      client_id: 'oaiapp_mock',
      token: 'rotate-two',
      token_type_hint: 'refresh_token',
    });
    expect(before.lifetime.signal.aborted).toBe(true);
    expect(plan.status('browser')).toMatchObject({ configured: false, renewable: false, reason: undefined });
    expect(await plan.ready('browser')).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
it('backs off after a temporary renewal outage and does not attempt another refresh after revocation', async () => {
  vi.useFakeTimers();
  try {
    const { plan, fetcher } = await signedRenewable();
    vi.advanceTimersByTime(3700000);
    fetcher
      .mockRejectedValueOnce(Error('network'))
      .mockResolvedValueOnce(Response.json({ error: 'invalid_grant' }, { status: 400 }));
    expect(await plan.ready('browser')).toBeUndefined();
    expect(plan.status('browser')).toMatchObject({ configured: false, renewable: true, reason: 'renewal' });
    await plan.ready('browser');
    expect(fetcher).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(3000);
    await plan.ready('browser');
    expect(plan.status('browser')).toMatchObject({ configured: false, renewable: false, reason: 'expired' });
    vi.advanceTimersByTime(3700000);
    await plan.ready('browser');
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
it('validates the signed identity on a renewed session and respects the next permitted refresh time', async () => {
  vi.useFakeTimers();
  try {
    const { plan, fetcher } = await signedRenewable();
    const id = (sub: string) => {
      const data =
        encode({ alg: 'RS256', kid: '1' }) +
        '.' +
        encode({ sub, iss: 'https://auth.openai.com', aud: 'oaiapp_mock', exp: Date.now() / 1000 + 120 });
      return data + '.' + sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url');
    };
    vi.advanceTimersByTime(3700000);
    fetcher.mockResolvedValueOnce(
      Response.json({
        ...rotated('one'),
        id_token: id('test'),
        earliest_refresh_at: (Date.now() + 3900000) / 1000,
      }),
    );
    expect((await plan.ready('browser'))?.access).toBe('renewed-one');
    vi.advanceTimersByTime(3700000);
    expect(await plan.ready('browser')).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(200000);
    fetcher.mockResolvedValueOnce(Response.json({ ...rotated('two'), id_token: id('someone-else') }));
    expect(await plan.ready('browser')).toBeUndefined();
    expect(plan.status('browser')).toMatchObject({
      configured: false,
      renewable: false,
      reason: 'permission',
    });
  } finally {
    vi.useRealTimers();
  }
});
it('never revives a signed-out session while a refresh is finishing', async () => {
  vi.useFakeTimers();
  try {
    const { plan, fetcher } = await signedRenewable();
    vi.advanceTimersByTime(3700000);
    let resolve!: (r: Response) => void;
    fetcher
      .mockReturnValueOnce(
        new Promise<Response>((r) => {
          resolve = r;
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const pending = plan.ready('browser');
    const logout = plan.logout('browser');
    expect(plan.status('browser').configured).toBe(false);
    resolve(Response.json(rotated('late')));
    await logout;
    expect(await pending).toBeUndefined();
    expect((fetcher.mock.calls[1][1].body as URLSearchParams).get('token')).toBe('rotate-late');
    expect(await plan.ready('browser')).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
it('confirms local logout even if both remote revocation attempts fail', async () => {
  vi.useFakeTimers();
  try {
    const { plan, fetcher } = await signedRenewable();
    fetcher
      .mockRejectedValueOnce(Error('network'))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    const done = plan.logout('browser');
    await vi.advanceTimersByTimeAsync(500);
    await done;
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(plan.status('browser')).toMatchObject({
      configured: false,
      renewable: false,
      reason: 'revocation',
    });
  } finally {
    vi.useRealTimers();
  }
});
it.each([{ scope: 'openid' }, { refresh_token: '' }, { id_token: 'bad' }, { expires_in: 0 }])(
  'requires a valid replacement on token rotation %#',
  async (patch) => {
    vi.useFakeTimers();
    try {
      const { plan, fetcher } = await signedRenewable();
      vi.advanceTimersByTime(3700000);
      fetcher.mockResolvedValueOnce(Response.json({ ...rotated('first'), ...patch }));
      expect(await plan.ready('browser')).toBeUndefined();
      expect(plan.status('browser')).toMatchObject({
        configured: false,
        renewable: false,
        reason: 'permission',
      });
    } finally {
      vi.useRealTimers();
    }
  },
);
it('binds sign-in to the browser and verifies PKCE, grants and single use', async () => {
  const { plan, query, fetcher, auth, challenge } = setup();
  expect(await plan.finish('other', query)).toBe(false);
  expect(await plan.finish('browser', new URLSearchParams({ state: 'bad' }))).toBe(false);
  expect(fetcher).not.toHaveBeenCalled();
  expect(await plan.finish('browser', query)).toBe(true);
  expect(challenge()).toEqual(auth.get('code_challenge'));
  expect(await plan.finish('browser', query)).toBe(false);
  expect(plan.status('browser')).toMatchObject({ configured: true, model: 'vision' });
  expect(JSON.stringify(plan.status('browser'))).not.toContain('secret');
  expect(plan.connection('other')).toBeUndefined();
  plan.logout('browser');
  expect(plan.connection('browser')).toBeUndefined();
});
it.each([
  ['astra', true],
  ['text', false],
  ['hidden', false],
] as const)('checks Astra availability in the authenticated catalog (%s)', async (fault, allowed) => {
  const { plan, query } = setup(fault);
  expect(await plan.finish('browser', query)).toBe(true);
  expect(plan.status('browser')).toMatchObject({
    configured: true,
    model: allowed ? 'gpt-6.3-astra' : 'vision',
    astra: allowed,
  });
  expect(plan.status('other').astra).toBe(false);
  plan.logout('browser');
  expect(plan.status('browser').astra).toBe(false);
});
it('never sends a study request via a paid key or a plan that did not list Astra', async () => {
  const send = vi.fn(
    async () =>
      new Response(
        'data: {"type":"response.output_text.delta","delta":"OK"}\ndata: {"type":"response.completed"}\n',
        { headers: { 'Content-Type': 'text/event-stream' } },
      ),
  );
  const signal = new AbortController().signal;
  const value = {
    mode: 'study',
    question: 'Jaký je možný důvod?',
    context: JSON.stringify({ symbol: 'MNQ', cursor: 123 }),
  };
  const base = { fetch: send, key: () => 'sample', now: Date.now };
  for (const opts of [{}, { planAstra: true }, { planModel: 'vision', planAstra: false }]) {
    const result = await createMentorProvider({ ...base, ...opts })('user', value, signal);
    expect(result.status).toBe(403);
  }
  expect(send).not.toHaveBeenCalled();
  const res = await createMentorProvider({ ...base, planModel: 'vision', planAstra: true })(
    'user',
    value,
    signal,
  );
  expect(res.ok).toBe(true);
  expect(await res.text()).toContain('OK');
  expect(send).toHaveBeenCalledOnce();
  const [, options] = send.mock.calls[0] as unknown as [string, RequestInit];
  const body = JSON.parse(String(options.body));
  expect(body).toMatchObject({ model: 'gpt-6.3-astra', store: false, stream: true });
  expect(body.instructions).toMatch(/highlight/);
  expect(body.max_output_tokens).toBeUndefined();
  expect(body.tools).toBeUndefined();
});
it('permits a Playbook draft only via the signed-in Astra plan, with no tool or image channel', async () => {
  const send = vi.fn(
    async () =>
      new Response(
        'data: {"type":"response.output_text.delta","delta":"OK"}\ndata: {"type":"response.completed"}\n',
        { headers: { 'Content-Type': 'text/event-stream' } },
      ),
  );
  const signal = new AbortController().signal;
  const context = {
    symbol: 'MNQ',
    cursor: 123,
    task: 'strategy',
    playbook: { patterns: [{ direction: 'buy', examples: ['Čekám.'] }] },
  };
  const data = { mode: 'playbook', question: 'Jak to dělám?', context: JSON.stringify(context) };
  const base = { fetch: send, key: () => 'sample', now: Date.now };
  for (const entry of [{}, { planModel: 'vision' }, { planAstra: true }]) {
    const result = await createMentorProvider({ ...base, ...entry })('owner', data, signal);
    expect(result.status).toBe(403);
  }
  const provide = createMentorProvider({ ...base, planAstra: true, planModel: 'gpt-6.3-astra' });
  expect((await provide('owner', { ...data, image: 'data:image/jpeg;base64,/9j/2Q==' }, signal)).status).toBe(
    400,
  );
  expect(
    (await provide('owner', { ...data, context: JSON.stringify({ ...context, task: 'command' }) }, signal))
      .status,
  ).toBe(400);
  expect(
    (
      await provide(
        'owner',
        { ...data, context: JSON.stringify({ ...context, playbook: { patterns: [] } }) },
        signal,
      )
    ).status,
  ).toBe(400);
  expect(send).not.toHaveBeenCalled();
  const result = await provide('owner', data, signal);
  expect(await result.text()).toContain('OK');
  expect(send).toHaveBeenCalledOnce();
  const [, opts] = send.mock.calls[0] as unknown as [string, RequestInit];
  const body = JSON.parse(String(opts.body));
  expect(body).toMatchObject({ model: 'gpt-6.3-astra', store: false, stream: true });
  expect(body.instructions).toMatch(/draft a question/);
  expect(body.input[0].content.map((p: { type: string }) => p.type)).toEqual(['input_text', 'input_text']);
  expect(body.tools).toBeUndefined();
  expect(body.max_output_tokens).toBeUndefined();
});
it.each([
  ['subscription_sharing_usage_limit_exceeded', 429, 'Limit pro aplikaci'],
  ['subscription_sharing_usage_unavailable', 503, 'nejde ověřit'],
] as const)('reports a plan failure before and after the first token (%s)', async (code, status, message) => {
  const error = { code, message: 'internal failure detail' };
  const signal = new AbortController().signal;
  const send = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ error }, { status }))
    .mockResolvedValueOnce(
      new Response(
        'data: {"type":"response.output_text.delta","delta":"část"}\n' +
          'data: ' +
          JSON.stringify({ type: 'response.failed', response: { error } }) +
          '\n',
        { headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );
  const provide = createMentorProvider({
    fetch: send,
    key: () => 'sample',
    now: Date.now,
    planModel: 'gpt-6.3-astra',
    planAstra: true,
  });
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) =>
    provide('a', JSON.parse(String(init.body)), signal),
  );
  try {
    const show = vi.fn();
    for (let i = 0; i < 2; i++)
      await expect(
        askChatGPT(
          'preview',
          'Dotaz',
          { context: JSON.stringify({ symbol: 'MNQ', cursor: 123 }) },
          signal,
          show,
          'study',
        ),
      ).rejects.toThrow(message);
    expect(send).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(show.mock.calls)).not.toContain('internal failure detail');
  } finally {
    vi.unstubAllGlobals();
  }
});
it('allows a new window to continue even when the previous login times out', async () => {
  vi.useFakeTimers();
  try {
    const { plan, query, fetcher } = setup();
    expect(plan.status('browser').waiting).toBe(true);
    expect(plan.status('other').waiting).toBe(false);
    vi.advanceTimersByTime(590000);
    const next = new URL(plan.start('browser')).searchParams;
    expect(next.get('state')).not.toBe(query.get('state'));
    vi.advanceTimersByTime(11000);
    expect(await plan.finish('browser', query)).toBe(false);
    expect(plan.status('browser')).toMatchObject({ waiting: true, reason: undefined });
    vi.advanceTimersByTime(589000);
    expect(plan.status('browser')).toMatchObject({ waiting: false, reason: 'login_expired' });
    expect(plan.status('other').reason).toBeUndefined();
    query.set('state', next.get('state')!);
    expect(await plan.finish('browser', query)).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
    plan.start('browser');
    expect(plan.status('browser')).toMatchObject({ waiting: true, reason: undefined });
    plan.logout('browser');
    expect(plan.status('browser').waiting).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
it.each(['nonce', 'signature', 'aud', 'scope'])('rejects invalid %s', async (fault) => {
  const { plan, query } = setup(fault);
  expect(await plan.finish('browser', query)).toBe(false);
  expect(plan.connection('browser')).toBeUndefined();
});
it('sends the visual check without drawing metadata, conversation or plan, and blocks voice', async () => {
  const send = vi.fn(
    async () =>
      new Response(
        'data: {"type":"response.output_text.delta","delta":"OK"}\ndata: {"type":"response.completed"}\n',
        { headers: { 'Content-Type': 'text/event-stream' } },
      ),
  );
  const provide = createMentorProvider({
    fetch: send,
    key: () => 'sample',
    now: Date.now,
    planModel: 'vision',
  });
  const signal = new AbortController().signal;
  expect((await provide('a', { mode: 'voice' }, signal)).ok).toBe(false);
  expect(send).not.toHaveBeenCalled();
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) =>
    provide('a', JSON.parse(String(init.body)), signal),
  );
  try {
    const image = 'data:image/jpeg;base64,/9j/2Q==';
    const result = await checkChartImage(
      'preview',
      {
        context: JSON.stringify({
          symbol: 'MNQ',
          cursor: 123,
          chart: { drawings: ['TrendLine'] },
          plan: 'private',
          playbook: { strategy: 'private playbook' },
        }),
        image,
        time: 123,
        drawings: 1,
        decisions: 0,
      },
      signal,
      () => {},
    );
    expect(result).toBe('OK');
    const opts = send.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(opts[1].body));
    expect(body).toMatchObject({ stream: true, store: false, model: 'vision' });
    expect(body.max_output_tokens).toBeUndefined();
    expect(body.input[0].content[1].image_url).toBe(image);
    expect(opts[1].body).not.toMatch(/TrendLine|private/);
  } finally {
    vi.unstubAllGlobals();
  }
});
