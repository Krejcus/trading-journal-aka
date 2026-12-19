import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { strict as assert } from 'node:assert';
const root = new URL('../../mentor-lab-v26/', import.meta.url);
await build({
  entryPoints: [new URL('tape.js', root).pathname],
  outfile: new URL('verify.mjs', root).pathname,
  bundle: true,
  platform: 'node',
  format: 'esm',
});
globalThis.fetch = async (p) => new Response(await readFile(new URL('dist' + p, root)));
const { activate, days, findDay, previewLoad } = await import(new URL('verify.mjs', root));
assert.equal(days.length, new Set(days.map((d) => d.id)).size);
const old = JSON.parse(await readFile(new URL('../mentor-lab-v25/days.json', root)));
for (const day of old) assert.deepEqual(findDay({ config: { archiveId: day.id } }), day);
assert.equal(findDay({ config: {} }).id, 'july');
const query = (symbol, start, end, schema) =>
  previewLoad({ symbol, start: new Date(start * 1000), end: new Date(end * 1000), schema });
let count = 0;
for (const d of days.filter((d) => d.at)) {
  const bars = await activate(d);
  assert.ok(bars.every((b, i) => !i || b.time > bars[i - 1].time));
  const result = await query(d.market, d.first, d.last + 60);
  assert.equal(result.candles[0].time, d.first);
  assert.equal(result.candles.at(-1).time, d.last);
  assert.ok(result.candles.some((b) => b.time === d.start));
  count += result.candles.length;
}
const expected = JSON.parse(await readFile(new URL('../mentor-check/store26/manifest.json', root)))
  .filter((x) => x.p.startsWith('ohlcv-1m'))
  .reduce((n, x) => n + x.n, 0);
assert.equal(count, expected);
const d = days.find((x) => x.contract === 'MNQ.v.0');
await activate(d);
const context = await query('MNQ', Date.UTC(2019, 0) / 1000, d.last, 'ohlcv-1h');
assert.ok(context.candles.length > 30000 && context.candles.every((b) => b.time + 3600 <= d.first));
await assert.rejects(query('NQ', d.first, d.last));
console.log(
  'Verified',
  count,
  'minutes,',
  context.candles.length,
  'older hours,',
  old.length + 1,
  'legacy sources',
);
