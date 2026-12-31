import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import type { Plugin } from 'vite';

/**
 * Jen pro místní náhled Astry přes celou appku (VITE_APP_ASTRA=1, `vite` na tomhle počítači). Větu předá
 * nepozměněnému Claude Code s vlastním přihlášením uživatele a vrátí text. Bez nástrojů, souborů a paměti;
 * co se v appce stane, rozhoduje až services/appAstra.ts. Do sestavené appky se nedostane.
 */
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LIMIT = 200_000, TIMEOUT_MS = 60_000;

const allowed = (req: IncomingMessage) => {
  const origin = req.headers.origin, host = req.headers.host ?? '';
  return LOCAL.has(req.socket.remoteAddress ?? '') && /^(localhost|127\.0\.0\.1):\d+$/.test(host)
    && origin === `http://${host}` && req.method === 'POST' && req.headers['content-type'] === 'application/json';
};
const read = (req: IncomingMessage) => new Promise<string>((done, fail) => {
  let body = '';
  req.setEncoding('utf8');
  req.on('data', part => { body += part; if (body.length > LIMIT) { fail(new Error('too-large')); req.destroy(); } });
  req.on('end', () => done(body));
  req.on('error', fail);
});
/** Proměnné s klíčem by účtovaly API místo předplatného. */
const environment = () => {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE)/.test(key)) delete env[key];
  return env;
};

const askClaude = (system: string, message: string) => new Promise<string>((done, fail) => {
  const child = spawn(process.env.ASTRA_CLAUDE ?? 'claude', ['-p', '--model', 'opus', '--effort', 'low', '--output-format', 'text',
    '--no-session-persistence', '--setting-sources', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--tools', '', '--permission-mode', 'dontAsk', '--system-prompt', system], { env: environment(), stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '', problem = '';
  const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
  child.stdout.setEncoding('utf8').on('data', part => { out += part; });
  child.stderr.setEncoding('utf8').on('data', part => { problem += part; });
  child.stdin.on('error', () => {});
  child.on('error', () => { clearTimeout(timer); fail(new Error('missing')); });
  child.on('close', code => {
    clearTimeout(timer);
    if (code === 0) return done(out);
    const reason = `${problem} ${out}`;
    fail(new Error(/usage limit|session limit|rate limit|hit your/i.test(reason) ? 'limit' : /authenticat|401|log ?in|OAuth/i.test(reason) ? 'login' : 'failed'));
  });
  child.stdin.end(message);
});

export const appAstraPlugin = (): Plugin => ({
  name: 'app-astra-local', apply: 'serve',
  // Náhled smí běžet vedle jiné kopie se společnými node_modules (odkaz): vlastní cache, ať si ji navzájem nepřepisují.
  config: () => ({ cacheDir: '.vite-astra', server: { fs: { allow: ['.', realpathSync('node_modules')] } } }),
  configureServer(server) {
    server.middlewares.use('/__astra', (req, res) => {
      const send = (status: number, body: object) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); };
      if (!allowed(req)) return send(403, { error: 'forbidden' });
      void read(req).then(async raw => {
        const { system, message } = JSON.parse(raw) as { system?: unknown; message?: unknown };
        if (typeof system !== 'string' || typeof message !== 'string') return send(400, { error: 'invalid' });
        send(200, { text: await askClaude(system, message) });
      }).catch((error: Error) => { if (!res.headersSent) send(502, { error: error.message }); });
    });
  },
});
