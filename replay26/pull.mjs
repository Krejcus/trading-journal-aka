// Local one-shot mirror. Only fetch checksum-pinned private Storage objects.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const dir = new URL('../../mentor-check/store26/', import.meta.url);
const project = 'kopinlpdvjfgmvxydohk';
const mirror = homedir() + '/alphatrade-backups/supabase/storage-mirror/market-candles-private/';
let key;
function apiKey() {
  if (!key) {
    const keys = JSON.parse(
      execFileSync(
        'npx',
        [
          '--offline',
          'supabase@2.122.0',
          'projects',
          'api-keys',
          '--reveal',
          '--project-ref',
          project,
          '-o',
          'json',
        ],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      ),
    );
    key = keys.find((k) => k.type === 'secret' && k.api_key)?.api_key;
    if (!key) throw Error('Storage access unavailable');
  }
  return key;
}
const hash = (b) => createHash('sha256').update(b).digest('hex');
const rows = JSON.parse(readFileSync(new URL('manifest.json', dir)));
let done = 0;
async function worker() {
  while (rows.length) {
    const { p, h } = rows.shift();
    if (
      !/^ohlcv-1[mh]\/M?NQ(\.v\.0|[HMUZ]\d{1,2})\/\d{4}-\d\d(-\d\d)?\/[0-9a-f-]{36}\.json\.gz$/.test(p) ||
      !/^[a-f0-9]{64}$/.test(h)
    )
      throw Error('Invalid period');
    const file = new URL(h + '.gz', dir);
    if (existsSync(file) && hash(readFileSync(file)) === h) continue;
    if (existsSync(mirror + p) && hash(readFileSync(mirror + p)) === h) continue;
    for (let i = 0; ; i++) {
      try {
        const response = await fetch(
          'https://' + project + '.supabase.co/storage/v1/object/authenticated/market-candles-private/' + p,
          { headers: { apikey: apiKey() }, redirect: 'error', signal: AbortSignal.timeout(20000) },
        );
        if (!response.ok) throw Error('Storage ' + response.status);
        const b = Buffer.from(await response.arrayBuffer());
        if (hash(b) !== h) throw Error('Checksum');
        writeFileSync(file, b, { mode: 0o600 });
        if (++done % 100 === 0) console.log(done);
        break;
      } catch (e) {
        if (i >= 3 || e.cause?.code || /40[013]/.test(e.message)) throw Error(e.cause?.code || e.message);
        await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** i));
      }
    }
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
console.log('Verified. Downloaded', done);
