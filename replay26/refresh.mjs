import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
const repo = homedir() + '/Documents/trading-journal-aka';
const project = readFileSync(repo + '/supabase/.temp/project-ref', 'utf8').trim();
if (project !== 'kopinlpdvjfgmvxydohk') throw Error('Neznámý projekt AlphaTrade');
const dir = new URL('../../mentor-check/store26/', import.meta.url);
mkdirSync(dir, { recursive: true, mode: 0o700 });
const sql = `select object_path p,content_sha256 h,record_count n from alphatrade_private.market_candle_periods
where state='ready' and symbol ~ '^(MNQ|NQ)([HMUZ][0-9]{1,2}|[.]v[.]0)$'
order by schema_name, symbol, period_start`;
const response = JSON.parse(
  execFileSync('npx', ['--offline', 'supabase@2.122.0', 'db', 'query', '--linked', sql, '-o', 'json'], {
    cwd: repo,
    encoding: 'utf8',
    maxBuffer: 16777216,
    stdio: ['ignore', 'pipe', 'ignore'],
  }),
);
const rows = Array.isArray(response) ? response : response.rows;
const file = new URL('manifest.json', dir);
const old = existsSync(file) ? JSON.parse(readFileSync(file)) : [];
if (
  !Array.isArray(rows) ||
  !rows.length ||
  !rows.every((r) => typeof r.p === 'string' && /^[a-f0-9]{64}$/.test(r.h) && Number.isSafeInteger(r.n))
)
  throw Error('Chybný index historie ' + Object.keys(response).slice(0, 4));
if (old.some((x) => !rows.some((r) => r.p === x.p && x.h === r.h)))
  throw Error('Historie se změnila nebo zmenšila. Původní archiv zůstává.');
writeFileSync(new URL('next.json', dir), JSON.stringify(rows), { mode: 0o600 });
renameSync(new URL('next.json', dir), file);
console.log('AlphaTrade ·', rows.length, 'období');
await import('./pull.mjs');
