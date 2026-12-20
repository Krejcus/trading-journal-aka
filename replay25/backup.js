import { keys, getMany, setMany, set } from 'idb-keyval';
const allowed = (k) =>
  typeof k === 'string' &&
  (k === 'alphatrade:backtest-runs:preview:index:v2' ||
    k.startsWith('alphatrade:backtest-run:preview:') ||
    k.startsWith('at:replay-mentor:v1:["preview","sim",') ||
    k.startsWith('at:replay-playbook:v1:["preview","sim",') ||
    k.startsWith('replay25:shot:') ||
    k.startsWith('replay25:csv:'));
export async function collect() {
  const names = (await keys()).filter(allowed).sort();
  const rows = await getMany(names);
  return names.flatMap((k, i) => (rows[i] === undefined ? [] : [[k, rows[i]]]));
}
export const shots = async (id) =>
  getMany((await keys()).filter((k) => String(k).startsWith('replay25:shot:' + id + ':')));
let pending = Promise.resolve();
const emit = (text) => window.dispatchEvent(new CustomEvent('replay25:status', { detail: text }));
export const saveShot = (shot) =>
  set('replay25:shot:' + shot.run + ':' + shot.id, shot)
    .then(() => sync())
    .catch(() => emit('Snímek se neuložil · zkontroluj místo'));
async function api(action, body = {}) {
  const res = await fetch('/replay-vault', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...body }),
  });
  if (!res.ok) throw new Error('Záloha na disk selhala. Zkontroluj server Replaye a místo na disku.');
  return res.json();
}
export async function vaultRows() {
  const snapshot = await api('load');
  if (
    snapshot?.version !== 25 ||
    !Array.isArray(snapshot.rows) ||
    snapshot.rows.some((row) => !Array.isArray(row) || !allowed(row[0]))
  )
    throw Error('Neplatná záloha Replaye. Původní soubor zůstává na disku.');
  return snapshot.rows;
}
const hashes = new Map();
async function backup() {
  const names = (await keys())
    .filter(allowed)
    .filter((k) => !hashes.has(k) || !/^replay25:(shot|csv):/.test(k));
  const values = await getMany(names);
  const changed = [];
  for (let i = 0; i < names.length; i++) {
    const value = JSON.stringify(values[i]);
    if (!value) continue;
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    const digest = Array.from(new Uint8Array(hash)).join('.');
    if (digest !== hashes.get(names[i])) changed.push([names[i], value, digest]);
  }
  for (let i = 0; i < changed.length; i += 12) {
    const batch = changed.slice(i, i + 12);
    await api('save', { rows: batch.map(([k, v]) => [k, v]) });
    for (const [k, , h] of batch) hashes.set(k, h);
  }
  if (changed.length) emit('Záloha na Macu · ' + new Date().toLocaleTimeString('cs-CZ'));
}
export const sync = () =>
  (pending = pending.then(backup).catch((e) => {
    emit(e.message);
    return false;
  }));
export async function download() {
  const data = { version: 25, rows: await collect() };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'Replay-Mentor-' + new Date().toISOString().slice(0, 10) + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export async function restore(file) {
  const data = file ? JSON.parse(await file.text()) : { version: 25, rows: await vaultRows() };
  if (!file && data.rows.length === 0) return 0;
  if (data.version !== 25 || !Array.isArray(data.rows) || !data.rows.length)
    throw Error('Záloha neobsahuje žádná data.');
  const existing = new Set(await keys()),
    add = [];
  const idx = 'alphatrade:backtest-runs:preview:index:v2';
  const ids = new Set((await getMany([idx]))[0] ?? []);
  for (const [k, v] of data.rows) {
    if (!allowed(k) || !v) throw Error('Neplatná záloha Replaye.');
    if (k === idx) continue;
    if (k.startsWith('alphatrade:backtest-run:')) {
      if (
        v.persistence?.userId !== 'preview' ||
        k !== 'alphatrade:backtest-run:preview:' + v.id + ':v2' ||
        !v.runtimeState?.replay ||
        !v.config ||
        v.accountId !== 'sim'
      )
        throw Error('Neplatná relace.');
      ids.add(v.id);
    }
    if (k.startsWith('replay25:shot:') && v.image && !/^data:image\/jpeg;base64,/.test(v.image))
      throw Error('Neplatný obrázek.');
    if (!existing.has(k)) add.push([k, v]);
  }
  await setMany([...add, [idx, [...ids]]]);
  return add.length;
}
