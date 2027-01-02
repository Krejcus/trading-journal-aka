/**
 * Isolated loopback preview. Never import in production handlers. Run via
 * node --import tsx scripts/replay-mentor-local.ts <preview-dist> [port].
 */
import { replayVault } from '../server/replayVault';
import { randomBytes } from 'node:crypto';
import { createReplayPlan } from '../server/replayPlan.js';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { createMentorProvider, writeMentorResponse } from '../server/replayMentorProvider.js';
import { createMentorAgent } from '../server/mentorAgent.js';
import { serveTools, type AgentData } from '../server/mentorAgentTools.js';
import { readParcel } from '../services/mentorAgentMemory.js';
import { acceptsAgentRequest, webPath } from '../services/replayMac.js';
import { admitWeb, createMacKeys } from '../server/replayMacWeb.js';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

// Claude Code si tenhle soubor pustí podruhé jen jako své nástroje. Server se pak nespouští.
if (process.argv[2] === '--mentor-tools') {
  serveTools(process.argv[3]);
  await new Promise(() => {});
}

const root = await realpath(process.argv[2] ?? 'dist');
const port = Number(process.argv[3] ?? 4721);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Neplatný port.');
const host = '127.0.0.1:' + port;
const origin = 'http://' + host;
async function previewIndex() {
  const index = await readFile(join(root, 'index.html'), 'utf8');
  if (!index.includes('name="replay-mentor-preview"')) throw Error('Zadej dist místního náhledu Mentora.');
  return index;
}
await previewIndex();
// The macOS launcher passes a hidden prompt over stdin. Nothing persists in a file.
const plan = process.argv.includes('--plan') ? createReplayPlan(origin) : undefined;
const agentDir = join(homedir(), 'AlphaTrade-Astra', 'agent');
const self = fileURLToPath(import.meta.url);
const agent = process.argv.includes('--claude')
  ? createMentorAgent({
      dir: agentDir,
      claude: process.env.MENTOR_CLAUDE ?? 'claude',
      tools: { command: process.execPath, args: [...process.execArgv, self, '--mentor-tools'] },
    })
  : undefined;
if (agent) for (const end of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(end, () => { agent.stop(); process.exit(0); });
// Trvalé připojení webu platí jen pro agenta s Claudem. ChatGPT je přihlášený v okně Astry, a tak ho potřebuje.
const keys = createMacKeys(join(homedir(), 'AlphaTrade-Astra', 'karty.json'));
const run = randomBytes(8).toString('hex');
let webRequests = 0;
const providers = new WeakMap<object, ReturnType<typeof createMentorProvider>>();
const apiKey = plan
  ? undefined
  : process.argv.includes('--key-from-stdin')
    ? readFileSync(0, 'utf8').trim()
    : process.env.OPENAI_API_KEY?.trim();
const provide = createMentorProvider({ fetch, key: () => apiKey, now: Date.now });
/** Svíčky a vstupy z appky. Tvar se hlídá, protože nad ním pak počítá kód agenta. */
function readData(text: string): AgentData | null {
  try {
    const data = JSON.parse(text) as AgentData;
    new Intl.DateTimeFormat('cs', { timeZone: data.zone });
    const ok = Number.isSafeInteger(data.cursor) && typeof data.symbol === 'string' && Array.isArray(data.entries) && Array.isArray(data.bars) &&
      data.bars.every((bar) => Array.isArray(bar) && bar.length === 6 && bar.every(Number.isFinite));
    return ok ? { cursor: data.cursor, symbol: data.symbol, zone: data.zone, bars: data.bars, entries: data.entries } : null;
  } catch {
    return null;
  }
}
const claudeStatus = { configured: true, plan: true, agent: true, aside: true, model: 'Claude' };
/** Tělo dotazu, nebo stavový kód, proč nejde přečíst. */
async function readBody(req: IncomingMessage): Promise<any> {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 750000) return 413;
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return typeof body === 'number' ? 400 : body;
  } catch {
    return 400;
  }
}
/** Dotaz ověřený `acceptsAgentRequest`. `null` = data nemají správný tvar. */
function askClaude(claude: NonNullable<typeof agent>, body: any, signal: AbortSignal) {
  if (body.mode === 'agent') return claude.ask(body, signal);
  if (body.mode === 'aside') return claude.aside(body, signal);
  const data = body.mode === 'data' ? readData(body.data) : null, parcel = body.mode === 'memory' ? readParcel(body.data) : null;
  if (!data && !parcel) return null;
  return Response.json({ configured: true, held: data ? claude.keep(body.session, data) : claude.remember(body.session, parcel!) });
}
const types: Record<string, string> = {
  gz: 'application/gzip',
  js: 'text/javascript',
  css: 'text/css',
  woff2: 'font/woff2',
  png: 'image/png',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  jpg: 'image/jpeg',
  wasm: 'application/wasm',
};
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; font-src 'self' data:; form-action 'none'; base-uri 'none'; object-src 'none'",
  );
  res.setHeader('Permissions-Policy', 'camera=(), display-capture=(), microphone=(self)');
  const fail = (status: number) => {
    res.statusCode = status;
    res.end();
  };
  if (req.headers.host !== host || req.socket.remoteAddress !== '127.0.0.1') return fail(403);
  const path = req.url ?? '';
  try {
    if (path === '/replay-vault' && process.argv.includes('--vault'))
      return await replayVault(req, res, origin, port);
    const cookie = 'replayPlan' + port;
    const browser = req.headers.cookie
      ?.split('; ')
      .find((x) => x.startsWith(cookie + '='))
      ?.slice(cookie.length + 1);
    if (plan && req.method === 'GET' && path.startsWith('/auth/callback?')) {
      const ok =
        browser && (await plan.finish(browser, new URLSearchParams(path.slice(path.indexOf('?') + 1))));
      res.writeHead(303, { Location: ok ? '/auth/done' : '/auth/failed' });
      return res.end();
    }
    if (plan && req.method === 'GET' && (path === '/auth/done' || path === '/auth/failed')) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end(
        '<!doctype html><html lang="cs"><title>Replay Mentor</title><body style="font:18px system-ui;background:#0d1522;color:#edf6ff;padding:12vw"><h2>AlphaTrade · Replay Mentor</h2><p>' +
          (path === '/auth/done'
            ? 'Připojeno. Vrať se do okna Astry. Tam můžeš ověřit kreslení nebo propojit Replay.'
            : 'Přihlášení nebylo dokončeno. Vrať se na kartu Replaye pro podrobnosti.') +
          '</p></body></html>',
      );
    }
    if (agent && path === webPath) {
      const key = admitWeb(req, res, keys, run);
      if (!key) return;
      if (webRequests >= 12) return fail(429);
      webRequests++;
      res.once('close', () => webRequests--);
      const controller = new AbortController();
      res.once('close', () => controller.abort());
      const body = await readBody(req);
      if (typeof body === 'number') return fail(body);
      if (body?.mode === 'forget') {
        keys.forget(key);
        return await writeMentorResponse(res, Response.json({ configured: false }));
      }
      if (body?.mode === 'status') {
        const { signedIn } = await agent.status();
        return await writeMentorResponse(res, Response.json(signedIn ? claudeStatus : { configured: false, plan: true }));
      }
      const response = acceptsAgentRequest(body) ? askClaude(agent, body, controller.signal) : null;
      return response ? await writeMentorResponse(res, await response) : fail(400);
    }
    if (path === '/api/ai/replay-mentor' || path === '/web/povolit') {
      if (
        req.method !== 'POST' ||
        req.headers.origin !== origin ||
        !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '') ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')
      )
        return fail(403);
      const controller = new AbortController();
      res.once('close', () => controller.abort());
      const body = await readBody(req);
      if (typeof body === 'number') return fail(body);
      // Klíč vydá jen kliknutí v okně Astry. Stejná kontrola původu jako u dotazů platí výš.
      if (path === '/web/povolit')
        return agent && (await agent.status()).signedIn
          ? await writeMentorResponse(res, Response.json({ key: keys.create() }))
          : fail(409);
      if (agent && acceptsAgentRequest(body)) {
        const response = askClaude(agent, body, controller.signal);
        return response ? await writeMentorResponse(res, await response) : fail(400);
      }
      const signedIn = agent && body?.mode === 'status' ? (await agent.status()).signedIn : false;
      if (signedIn) return await writeMentorResponse(res, Response.json(claudeStatus));
      if (plan) {
        const id = browser || randomBytes(32).toString('hex');
        if (!browser) res.setHeader('Set-Cookie', cookie + '=' + id + '; HttpOnly; SameSite=Lax; Path=/');
        const reply = (data: object) => writeMentorResponse(res, Response.json(data));
        if (body?.mode === 'status') {
          await plan.ready(id);
          return await reply(plan.status(id));
        }
        if (body?.mode === 'login') return await reply({ url: plan.start(id) });
        if (body?.mode === 'logout') {
          await plan.logout(id);
          return await reply(plan.status(id));
        }
        if (body?.mode !== 'chat' && body?.mode !== 'study' && body?.mode !== 'playbook') return fail(400);
        const account = await plan.ready(id);
        if (!account) {
          if (plan.status(id).reason === 'renewal') {
            return await writeMentorResponse(res, Response.json({ error: 'plan_renewal' }, { status: 503 }));
          }
          return fail(401);
        }
        if (controller.signal.aborted || account.lifetime.signal.aborted) return fail(401);
        if ((body?.mode === 'study' || body?.mode === 'playbook') && !account.astra) return fail(403);
        let provider = providers.get(account);
        if (!provider) {
          provider = createMentorProvider({
            fetch,
            now: Date.now,
            key: () => account.access,
            planModel: account.model,
            planAstra: account.astra,
            diagnose: process.argv.includes('--diagnostics')
              ? (event) => console.warn('Replay · ' + event)
              : undefined,
          });
          providers.set(account, provider);
        }
        const result = await provider(
          'local-plan',
          body,
          AbortSignal.any([controller.signal, account.lifetime.signal]),
        );
        if (result.status === 401) plan.invalidate(account);
        return await writeMentorResponse(res, result);
      }
      await writeMentorResponse(res, await provide('local-preview', body, controller.signal));
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405);
    if (path === '/' || path === '/index.html') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(await previewIndex());
      return;
    }
    if (path === '/logos/at_logo_light_clean.png' || path === '/logos/at_logo_dark_clean.png') {
      res.setHeader('Content-Type', 'image/png');
      res.end(await readFile(join(root, path)));
      return;
    }
    const asset = /^\/assets\/([\w.-]+)\.([a-z0-9]+)$/.exec(path);
    if (!asset || !Object.hasOwn(types, asset[2])) return fail(404);
    const file = await realpath(join(root, path));
    if (!file.startsWith(root + sep)) return fail(403);
    res.setHeader('Content-Type', types[asset[2]]);
    res.end(await readFile(file));
  } catch {
    if (!res.headersSent) fail(404);
    else res.end();
  }
});
server.on('error', () => {
  console.error('Místní server nejde spustit. Zkontroluj, zda už neběží na portu ' + port + '.');
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => {
  console.log('Replay Mentor · ' + origin + '/');
  console.log(
    plan
      ? 'ChatGPT · přihlášení přes tarif bez API klíče.'
      : apiKey
        ? 'Klíč je nastavený. API se účtuje při použití.'
        : 'Místní náhled bez klíče.',
  );
  if (process.platform === 'darwin' && process.argv.includes('--open')) {
    spawn('/usr/bin/open', [origin + '/'], { stdio: 'ignore', env: { PATH: '/usr/bin:/bin' } });
  }
});
