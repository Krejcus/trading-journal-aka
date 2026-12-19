// Local, personal Replay only. This module is never imported by the hosted API.
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const issuer = 'https://auth.openai.com';
const resource = 'https://api.openai.com/v1';
const direct = 'chatgpt.tokens.use.direct';
const nonce = () => randomBytes(32).toString('base64url');
const hash = (s: string) => createHash('sha256').update(s).digest('base64url');
type Registration = { host: string; client?: string; account?: string };
type Pending = {
  state: string;
  verifier: string;
  nonce: string;
  expires: number;
  registration: Registration;
  browser: string;
};
type Renewal = {
  client: string;
  account: string;
  host: string;
  nonce: string;
  refresh: string;
  retryAt: number;
  failures: number;
  pending?: Promise<void>;
};
type Connection = {
  browser: string;
  access: string;
  expires: number;
  model: string;
  astra: boolean;
  renewal?: Renewal;
  lifetime: AbortController;
};
function renewedAfter(field: unknown) {
  const numeric = Number(field);
  const at = Number.isFinite(numeric)
    ? numeric < 1e12
      ? numeric * 1000
      : numeric
    : Date.parse(String(field));
  return Number.isFinite(at) ? at : 0;
}
const terminal = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
  'invalid_client',
]);
const acceptable = (tokens: Record<string, unknown>) =>
  typeof tokens?.token_type === 'string' &&
  /^bearer$/i.test(tokens.token_type) &&
  typeof tokens.access_token === 'string' &&
  !!tokens.access_token &&
  Number.isFinite(Number(tokens.expires_in)) &&
  Number(tokens.expires_in) > 15;
const validUntil = (ttl: number) => Date.now() + Math.min(Number(ttl), 3600) * 1000 - 15000;
const validClient = (s: unknown): s is string =>
  typeof s === 'string' && /^[a-zA-Z0-9_-]{6,200}$/.test(s) && s !== 'dynamic_agent_client';

// Only opaque registration metadata is persisted. Reauthorize after a restart.
function registry() {
  const dir = join(homedir(), '.config', 'alphatrade-replay');
  const path = join(dir, 'registration.json');
  const save = (value: Registration) => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = join(dir, randomUUID() + '.tmp');
    writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
    renameSync(tmp, path);
  };
  return {
    save,
    load(): Registration {
      try {
        const value = JSON.parse(readFileSync(path, 'utf8'));
        if (!/^urn:uuid:[a-f0-9-]{36}$/.test(value.host) || (value.client && !validClient(value.client)))
          throw Error('registration');
        return value;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        const value = { host: 'urn:uuid:' + randomUUID() };
        save(value);
        return value;
      }
    },
  };
}

export function createReplayPlan(origin: string, request = fetch, records = registry()) {
  const redirect = origin + '/auth/callback';
  let pending: Pending | undefined, session: Connection | undefined;
  let issue: { browser: string; reason: string } | undefined;
  // The local server owns the login window. Reopening the panel must neither
  // reset the timer nor stop a newer attempt when the previous window returns.
  function currentLogin(browser: string) {
    if (!pending || pending.browser !== browser) return;
    if (pending.state && pending.expires <= Date.now()) {
      pending = undefined;
      issue = { browser, reason: 'login_expired' };
      return;
    }
    return pending;
  }
  function forget(target: Connection, reason: string) {
    if (session !== target) return;
    issue = { browser: target.browser, reason };
    session = undefined;
    target.lifetime.abort();
    target.access = '';
  }
  function connection(browser: string) {
    if (!session || session.browser !== browser) return;
    if (session.expires > Date.now()) return session;
    if (!session.renewal) forget(session, 'expired');
  }
  async function identity(
    token: string,
    client: string,
    host: string,
    expectedNonce: string,
    signal: AbortSignal,
    renewed = false,
  ) {
    const parts = token.split('.');
    if (parts.length !== 3) throw Error();
    const [header, payload, signature] = parts;
    const { alg, kid } = JSON.parse(Buffer.from(header, 'base64url').toString());
    if (alg !== 'RS256' || typeof kid !== 'string') throw Error();
    const result = await request(issuer + '/.well-known/jwks.json', { signal, redirect: 'error' });
    if (!result.ok) throw Error();
    const jwks = await result.json();
    const key = jwks.keys.find(
      (k: Record<string, string>) =>
        k.kid === kid && k.kty === 'RSA' && (!k.use || k.use === 'sig') && (!k.alg || k.alg === alg),
    );
    if (
      !key ||
      !verify(
        'RSA-SHA256',
        Buffer.from(header + '.' + payload),
        createPublicKey({ key, format: 'jwk' }),
        Buffer.from(signature, 'base64url'),
      )
    )
      throw Error();
    const c = JSON.parse(Buffer.from(payload, 'base64url').toString());
    const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
    if (
      c.iss !== issuer ||
      !aud.includes(client) ||
      ((aud.length > 1 || c.azp) && c.azp !== client) ||
      ((!renewed || c.nonce !== undefined) && c.nonce !== expectedNonce) ||
      !Number.isFinite(c.exp) ||
      c.exp * 1000 <= Date.now() ||
      c.nbf * 1000 > Date.now() ||
      typeof c.sub !== 'string' ||
      !c.sub
    )
      throw Error();
    return hash(host + '|' + c.sub);
  }
  // One rotating credential per local server session. Never refresh in a timer,
  // send renewal credentials to the browser or repeat the user's inference.
  async function rotate(target: Connection, key: Renewal) {
    const signal = AbortSignal.timeout(8000);
    const temporary = () => {
      if (session !== target) return;
      key.retryAt = Date.now() + Math.min(60000, 2000 * 2 ** Math.min(key.failures++, 5));
      issue = { browser: target.browser, reason: 'renewal' };
    };
    let res: Response;
    try {
      res = await request(issuer + '/api/accounts/oauth/token', {
        method: 'POST',
        signal,
        redirect: 'error',
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: key.client,
          refresh_token: key.refresh,
          resource,
        }),
      });
    } catch {
      return temporary();
    }
    const tokens = await res.json().catch(() => undefined);
    if (!res.ok) {
      const code = typeof tokens?.error === 'string' ? tokens.error : (tokens?.error?.code ?? tokens?.code);
      if (terminal.has(code)) return forget(target, 'expired');
      return temporary();
    }
    // A successful exchange consumes the old token even if validation fails.
    key.refresh = typeof tokens?.refresh_token === 'string' ? tokens.refresh_token : '';
    if (session !== target) return;
    if (
      !key.refresh ||
      !acceptable(tokens) ||
      (tokens.scope !== undefined &&
        (typeof tokens.scope !== 'string' || !tokens.scope.split(' ').includes(direct)))
    )
      return forget(target, 'permission');
    if (tokens.id_token !== undefined) {
      const account = await identity(tokens.id_token, key.client, key.host, key.nonce, signal, true).catch(
        () => null,
      );
      if (account !== key.account) return forget(target, 'permission');
    }
    if (session !== target) return;
    target.access = tokens.access_token;
    target.expires = validUntil(tokens.expires_in);
    key.retryAt = renewedAfter(tokens.earliest_refresh_at);
    key.failures = 0;
    issue = undefined;
  }
  async function ready(browser: string) {
    const current = connection(browser);
    if (current) return current;
    const target = session;
    if (!target || target.browser !== browser || !target.renewal) return;
    const key = target.renewal;
    if (key.retryAt > Date.now()) {
      issue = { browser, reason: 'renewal' };
      return;
    }
    key.pending ??= rotate(target, key).finally(() => {
      key.pending = undefined;
    });
    await key.pending;
    if (session === target) return connection(browser);
  }
  async function logout(browser: string) {
    const target = session?.browser === browser ? session : undefined;
    if (pending?.browser === browser) pending = undefined;
    if (issue?.browser === browser) issue = undefined;
    if (!target) return;
    session = undefined;
    target.lifetime.abort();
    target.access = '';
    const key = target.renewal;
    if (!key) return;
    // Mark the session gone immediately. If a rotation was in flight, revoke
    // the replacement instead of the spent credential.
    await key.pending;
    try {
      for (let attempt = 0; attempt < 2 && key.refresh; attempt++) {
        if (attempt) await new Promise((resolve) => setTimeout(resolve, 350));
        const res = await request(issuer + '/api/accounts/oauth/revoke', {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(3500),
          body: new URLSearchParams({
            token: key.refresh,
            token_type_hint: 'refresh_token',
            client_id: key.client,
          }),
        }).catch(() => undefined);
        if (res?.status === 200) return;
        if (res && res.status < 500) break;
      }
      if (!session && !pending) issue = { browser, reason: 'revocation' };
    } finally {
      key.refresh = '';
    }
  }
  function start(browser: string) {
    const registration = records.load();
    pending = {
      browser,
      registration,
      state: nonce(),
      nonce: nonce(),
      verifier: nonce(),
      expires: Date.now() + 600000,
    };
    issue = undefined;
    const params = new URLSearchParams({
      client_id: registration.client ?? 'dynamic_agent_client',
      ...(!registration.client ? { agent_name_hint: 'AlphaTrade Replay Mentor' } : {}),
      ext_agent_host_id: registration.host,
      response_type: 'code',
      redirect_uri: redirect,
      scope: 'openid profile email offline_access resource.invoke ' + direct,
      resource,
      state: pending.state,
      nonce: pending.nonce,
      code_challenge_method: 'S256',
      code_challenge: hash(pending.verifier),
    });
    return issuer + '/api/accounts/authorize?' + params;
  }
  async function finish(browser: string, query: URLSearchParams) {
    const p = currentLogin(browser);
    if (!p?.state || p.state !== query.get('state')) return false;
    p.state = ''; // single exchange, even when two callbacks arrive together
    const signal = AbortSignal.timeout(25000);
    async function json(url: string, opts: RequestInit = {}) {
      const result = await request(url, { ...opts, signal, redirect: 'error' });
      if (!result.ok) throw Error('rejected');
      return result.json();
    }
    let reason = 'login';
    try {
      const code = query.get('code');
      const client = query.get('client_id') ?? p.registration.client;
      if (
        !code ||
        query.has('error') ||
        !validClient(client) ||
        (p.registration.client && client !== p.registration.client)
      )
        throw Error();
      const tokens = await json(issuer + '/api/accounts/oauth/token', {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          code_verifier: p.verifier,
          client_id: client,
          redirect_uri: redirect,
          resource,
        }),
      });
      const account = await identity(tokens.id_token, client, p.registration.host, p.nonce, signal);
      if (p.registration.account && account !== p.registration.account) throw Error();
      if (pending !== p) return false;
      records.save({ host: p.registration.host, client, account });
      reason = 'permission';
      if (
        !acceptable(tokens) ||
        typeof tokens.scope !== 'string' ||
        !tokens.scope.split(' ').includes(direct)
      )
        throw Error();
      const expires = validUntil(tokens.expires_in);
      const renewal: Renewal | undefined =
        tokens.scope.split(' ').includes('offline_access') &&
        typeof tokens.refresh_token === 'string' &&
        tokens.refresh_token
          ? {
              client,
              account,
              host: p.registration.host,
              nonce: p.nonce,
              refresh: tokens.refresh_token,
              retryAt: renewedAfter(tokens.earliest_refresh_at),
              failures: 0,
            }
          : undefined;
      reason = 'catalog';
      const catalog = await json(resource + '/models', {
        headers: { Authorization: 'Bearer ' + tokens.access_token },
      });
      const models = catalog.models?.filter(
        (m: { visibility: string; slug: string; input_modalities?: string[] }) =>
          m.visibility === 'list' &&
          typeof m.slug === 'string' &&
          (!m.input_modalities || m.input_modalities.includes('image')),
      );
      const model =
        models?.find((m: { slug: string }) => m.slug === 'gpt-6.3-astra') ??
        models?.find((m: { input_modalities?: string[] }) => m.input_modalities?.includes('image')) ??
        models?.[0];
      if (!model || pending !== p) throw Error();
      const astra = models.some((item: { slug: string }) => item.slug === 'gpt-6.3-astra');
      session?.lifetime.abort();
      session = {
        browser,
        access: tokens.access_token,
        expires,
        model: model.slug,
        astra,
        renewal,
        lifetime: new AbortController(),
      };
      issue = undefined;
      return true;
    } catch {
      if (pending === p) issue = { browser, reason };
      return false;
    } finally {
      if (pending === p) pending = undefined;
    }
  }
  return {
    connection,
    ready,
    logout,
    invalidate(account: Connection) {
      forget(account, 'expired');
    },
    start,
    finish,
    status(browser: string) {
      const active = connection(browser);
      const waiting = !!currentLogin(browser);
      return {
        plan: true,
        configured: !!active,
        renewable: session?.browser === browser && !!session.renewal,
        waiting,
        astra: active?.astra === true,
        model: active?.model,
        reason: issue?.browser === browser ? issue.reason : undefined,
      };
    },
  };
}
