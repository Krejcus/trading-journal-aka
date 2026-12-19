import { get, keys, setMany } from 'idb-keyval';
import hours from './hours.json';
import archive from './days.json';
import { history as original } from './july';
const july = {
  id: 'july',
  market: 'MNQ',
  contract: 'MNQ · Archiv',
  date: '2026-07-09',
  first: original[0].time,
  last: original.at(-1).time,
  start: Date.parse('2026-07-09T13:30Z') / 1000,
  count: 390,
  volume: true,
};
export const days = [july, ...archive.filter((d) => !d.retired)];
export const findDay = (run) =>
  days.find((d) => d.id === (run.config.archiveId || 'july')) ??
  archive.find((d) => d.id === run.config.archiveId);
const allowed = new Set([...archive, ...hours].map((d) => d.id));
const unzip = async (id) => {
  if (!allowed.has(id)) throw Error('Chybí archiv.');
  const r = await fetch('/assets/' + id + '.gz');
  if (!r.ok) throw Error('Chybí data pro ' + id);
  return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json();
};
let active,
  bars = [];
export async function load(d) {
  if (!d) throw Error('Den není v tomto archivu.');
  if (d === july) return original;
  const raw = d.csv
    ? (await get('replay25:csv:' + d.id)).bars
    : (await Promise.all([...d.prev, d.id].map(unzip))).flat();
  return raw.map(([time, open, high, low, close, volume]) => ({
    time,
    open,
    high,
    low,
    close,
    ...(volume == null ? {} : { volume }),
  }));
}
export async function activate(d) {
  const b = await load(d);
  if (!b.length) throw Error('Chybí minutové svíčky.');
  bars = b;
  active = d;
  return bars;
}
export async function previewLoad({ symbol, start, end, schema = 'ohlcv-1m' }) {
  const d = active;
  if (!d || !symbol.startsWith(d.market)) throw Error('Nesouhlasí instrument archivu.');
  let candles = bars.filter((b) => b.time * 1000 >= +start && b.time * 1000 < +end);
  const nativeHours = schema === 'ohlcv-1h' && d.at && hours.some((r) => r.contract === d.contract);
  const lastHour = nativeHours ? hours.filter((m) => m.contract === d.contract).at(-1).last + 3600 : 0;
  if (Math.max(+start, lastHour * 1000) < bars[0].time * 1000 && d !== july && !d.csv) {
    const eligible = archive.filter(
      (r) =>
        !r.retired &&
        r.market === d.market &&
        (d.at
          ? r.at && r.contract === d.contract
          : !r.at && (d.market === 'NQ' || r.contract === d.contract)) &&
        r.last < bars[0].time &&
        r.last * 1000 >= Math.max(+start, lastHour * 1000) &&
        r.first * 1000 < +end,
    );
    const extra = [];
    for (let i = 0; i < eligible.length; i += 8) {
      const chunks = await Promise.all(eligible.slice(i, i + 8).map((x) => unzip(x.id)));
      for (const [time, open, high, low, close, volume] of chunks.flat())
        if (time * 1000 >= +start && time * 1000 < +end)
          extra.push({ time, open, high, low, close, ...(volume == null ? {} : { volume }) });
    }
    candles = extra.concat(candles);
  }
  if (schema === 'ohlcv-1h') {
    const hourly = new Map();
    for (const b of candles) {
      const t = Math.floor(b.time / 3600) * 3600;
      if (t * 1000 < +start || (t + 3600) * 1000 > Math.min(+end, d.first * 1000)) continue;
      const h = hourly.get(t);
      if (!h) hourly.set(t, { ...b, time: t });
      else {
        h.high = Math.max(h.high, b.high);
        h.low = Math.min(h.low, b.low);
        h.close = b.close;
        if (b.volume != null && h.volume != null) h.volume += b.volume;
        else delete h.volume;
      }
    }
    if (nativeHours) {
      const until = Math.min(+end / 1000, d.first);
      const months = hours.filter(
        (m) => m.contract === d.contract && m.last * 1000 >= +start && m.first < until,
      );
      for (const rows of await Promise.all(months.map((m) => unzip(m.id)))) {
        for (const [time, open, high, low, close, volume] of rows)
          if (time * 1000 >= +start && time + 3600 <= until)
            hourly.set(time, { time, open, high, low, close, volume });
      }
    }
    candles = [...hourly.values()].sort((a, b) => a.time - b.time);
  }
  return {
    candles,
    provider: 'archive',
    dataset: d.date + ' · ' + d.contract,
    symbol,
    sourceSymbol: d.contract,
    schema,
    start: start.toISOString(),
    end: end.toISOString(),
  };
}
export async function localDays() {
  for (const key of await keys())
    if (String(key).startsWith('replay25:csv:')) {
      const { meta } = await get(key);
      if (!days.some((d) => d.id === meta.id)) days.push(meta);
    }
}
export async function importCSV(file, market) {
  if (!file || file.size > 60e6) throw Error('Vyber minutové CSV do 60 MB.');
  const [header, ...lines] = (await file.text()).trim().replaceAll('"', '').split(/\r?\n/);
  const sep = header.includes(';') ? ';' : ',';
  const cols = header
    .toLowerCase()
    .split(sep)
    .map((k) => k.trim());
  const ix = ['time', 'open', 'high', 'low', 'close', 'volume'].map((k) => cols.indexOf(k));
  if (ix.slice(0, 5).includes(-1))
    throw Error('CSV potřebuje sloupce time, open, high, low, close a volitelně volume.');
  const byDay = new Map(),
    tz = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'America/New_York',
      dateStyle: 'short',
      timeStyle: 'short',
    });
  let last = 0;
  for (const raw of lines) {
    if (!raw.trim()) continue;
    const row = raw.split(sep).map((k) => k.trim());
    const [time, ...rest] = ix.map((i) => row[i]);
    const t = /^\d{10}(\d{3})?$/.test(time)
      ? Number(time) / (time.length === 13 ? 1000 : 1)
      : /(Z|[+-]\d\d:\d\d)$/.test(time)
        ? Date.parse(time) / 1000
        : NaN;
    const [o, h, l, c, v] = rest.map((x) => (!x ? null : Number(x)));
    if (!(
      t > last &&
      t % 60 === 0 &&
      [o, h, l, c].every((x) => x > 0 && Number.isSafeInteger(x * 4)) &&
      h >= Math.max(o, c) &&
      l <= Math.min(o, c) &&
      (v === null || (Number.isSafeInteger(v) && v >= 0))
    ))
      throw Error(
        'Neplatná 1m data u ' +
          String(time).slice(0, 35) +
          '. Čas musí být vzestupně v Unixu nebo ISO s časovým pásmem.',
      );
    last = t;
    const [date, clock] = tz.format(t * 1000).split(' ');
    const d = byDay.get(date) ?? { rows: [], rth: [] };
    d.rows.push([t, o, h, l, c, v]);
    if (clock >= '09:30' && clock < '16:00') d.rth.push(t);
    byDay.set(date, d);
  }
  const batch = [];
  for (const [date, { rows, rth }] of byDay) {
    if (!rth.length) continue;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(rows)));
    const id =
      market +
      '-' +
      date +
      '-' +
      Array.from(new Uint8Array(digest).slice(0, 10))
        .map((x) => x.toString(16).padStart(2, '0'))
        .join('');
    const meta = {
      date,
      id,
      market,
      contract: market + ' · CSV',
      csv: true,
      first: rows[0][0],
      last: rows.at(-1)[0],
      start: rth[0],
      count: rth.length,
      volume: rows.every((r) => r[5] != null),
    };
    batch.push(['replay25:csv:' + id, { meta, bars: rows }]);
  }
  if (!batch.length) throw Error('CSV neobsahuje svíčky v obchodních hodinách NY.');
  await setMany(batch);
  await localDays();
  return batch[0][1].meta;
}
