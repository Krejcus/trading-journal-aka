import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import type { IncomingMessage, ServerResponse } from 'node:http';
export function createVault(folder: string) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(folder, 'replay.sqlite'));
  db.exec(
    'PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS copies(k TEXT PRIMARY KEY, payload BLOB NOT NULL, previous BLOB, saved INTEGER NOT NULL)',
  );
  const put = db.prepare(
    'INSERT INTO copies(k,payload,saved) VALUES(?,?,?) ON CONFLICT(k) DO UPDATE SET previous=payload,payload=excluded.payload,saved=excluded.saved WHERE payload<>excluded.payload',
  );
  return {
    close: () => db.close(),
    save(rows: [string, string][]) {
      if (!Array.isArray(rows) || rows.length > 12) throw Error('Invalid batch');
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const [key, value] of rows) {
          if (
            typeof key !== 'string' ||
            key.length > 500 ||
            !/^(alphatrade:backtest-runs?:preview:|at:replay-(mentor|playbook):v1:\["preview","sim",|replay25:(shot|csv):)/.test(
              key,
            ) ||
            typeof value !== 'string' ||
            !JSON.parse(value)
          )
            throw Error('Invalid record');
          put.run(key, gzipSync(value), Date.now());
        }
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    load() {
      return {
        version: 25,
        rows: db
          .prepare('SELECT k,payload,previous FROM copies')
          .all()
          .map((row) => {
            const parse = (b: unknown) => JSON.parse(gunzipSync(b as Uint8Array).toString('utf8'));
            try {
              return [row.k, parse(row.payload)];
            } catch {
              return [row.k, parse(row.previous)];
            }
          }),
      };
    },
  };
}
let local: ReturnType<typeof createVault> | undefined;
export async function replayVault(req: IncomingMessage, res: ServerResponse, origin: string, port: number) {
  const fail = (n: number) => {
    res.statusCode = n;
    res.end();
  };
  if (
    req.method !== 'POST' ||
    req.headers.origin !== origin ||
    req.headers['content-type'] !== 'application/json' ||
    req.headers['sec-fetch-site'] !== 'same-origin'
  )
    return fail(403);
  const chunks = [];
  let n = 0;
  for await (const part of req) {
    n += part.length;
    if (n > 24 * 1024 * 1024) return fail(413);
    chunks.push(part);
  }
  try {
    const { action, rows } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    local ??= createVault(join(homedir(), '.config', 'alphatrade-replay', 'backup-' + port));
    res.setHeader('Content-Type', 'application/json');
    if (action === 'load') res.end(JSON.stringify(local.load()));
    else if (action === 'save') {
      local.save(rows);
      res.end('{"ok":true}');
    } else fail(400);
  } catch {
    fail(500);
  }
}
