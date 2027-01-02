import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { chartOrigin, isMacKey, runHeader } from '../services/replayMac.js';

const MAX_KEYS = 8;
const digest = (key: string) => createHash('sha256').update(key).digest('hex');
/** Klíče webu povoleného v okně Astry. Na disku je jen otisk, samotný klíč má prohlížeč. */
export function createMacKeys(file: string) {
  let hashes: string[] = [];
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (Array.isArray(saved)) hashes = saved.filter(isMacKey).slice(-MAX_KEYS);
  } catch {
    /* Ještě žádný klíč. */
  }
  function save(next: string[]) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600 });
    renameSync(file + '.tmp', file);
    hashes = next;
  }
  return {
    create() {
      const key = randomBytes(32).toString('hex');
      save([...hashes, digest(key)].slice(-MAX_KEYS));
      return key;
    },
    has(key: unknown): key is string {
      if (!isMacKey(key)) return false;
      const wanted = Buffer.from(digest(key));
      return hashes.some((hash) => timingSafeEqual(Buffer.from(hash), wanted));
    },
    forget(key: string) {
      save(hashes.filter((hash) => hash !== digest(key)));
    },
  };
}
export type MacKeys = ReturnType<typeof createMacKeys>;

/**
 * Pustí dál jen produkční web s platným klíčem. `null` = odpověď už odešla.
 * Jiný web nedostane CORS hlavičky, takže mu prohlížeč dotaz vůbec neodešle.
 */
export function admitWeb(req: IncomingMessage, res: ServerResponse, keys: MacKeys, run: string): string | null {
  const end = (status: number, error?: string) => {
    res.statusCode = status;
    if (error) res.setHeader('Content-Type', 'application/json');
    res.end(error ? JSON.stringify({ error }) : undefined);
    return null;
  };
  if (req.headers.origin !== chartOrigin) return end(403);
  res.setHeader('Access-Control-Allow-Origin', chartOrigin);
  res.setHeader('Access-Control-Expose-Headers', runHeader);
  res.setHeader('Vary', 'Origin');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'POST');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    res.setHeader('Access-Control-Max-Age', '600');
    return end(204);
  }
  if (req.method !== 'POST' || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) return end(400);
  const key = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? '')?.[1];
  if (!keys.has(key)) return end(403, 'bad_key');
  res.setHeader(runHeader, run);
  return key;
}
