import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  acknowledgeRunIncident, beginRun, endRun, exposureDetail, markRunning, migrateStateFile, parseRunRecord, stateFilesToMigrate, writeFileDurable,
  type MigrateFs, type ServiceRunRecord,
} from '../services/rithmic/serviceState';

function memoryFs(files: Record<string, string>): MigrateFs & { files: Record<string, string> } {
  return {
    files,
    read: (path) => (path in files ? Buffer.from(files[path]) : null),
    writeAtomic: (path, data) => { files[path] = data.toString(); },
    rename: (from, to) => { files[to] = files[from]; delete files[from]; },
    list: (dir) => Object.keys(files).filter((path) => path.startsWith(dir + '/')).map((path) => path.slice(dir.length + 1)).filter((name) => !name.includes('/')),
  };
}
const NOW = Date.UTC(2026, 10, 28, 12, 0);
const EMPTY: ServiceRunRecord = { version: 1, lastRun: null, openIncident: null, unsafeEndStreak: 0 };

describe('migrace trvalého stavu služby na pevnou cestu', () => {
  it('chybí na nové cestě → přesun, stará kopie přejmenovaná (už se nečte)', () => {
    const fs = memoryFs({ '/old/dev-protection-lucidtrading.json': '{"brackets":[1]}' });
    expect(migrateStateFile(fs, '/old', '/new', 'dev-protection-lucidtrading.json', NOW).action).toBe('moved');
    expect(fs.files['/new/dev-protection-lucidtrading.json']).toBe('{"brackets":[1]}');
    expect(fs.files['/old/dev-protection-lucidtrading.json']).toBeUndefined();
    expect(Object.keys(fs.files).some((path) => path.startsWith('/old/dev-protection-lucidtrading.json.moved-'))).toBe(true);
  });

  it('stejný obsah na obou → jen vyřadit starou', () => {
    const fs = memoryFs({ '/old/dev-token': 'abc', '/new/dev-token': 'abc' });
    expect(migrateStateFile(fs, '/old', '/new', 'dev-token', NOW).action).toBe('retired-identical');
    expect(fs.files['/new/dev-token']).toBe('abc');
  });

  it('různý obsah → konflikt, nic se nepřepíše ani nepřejmenuje', () => {
    const fs = memoryFs({ '/old/dev-protection.json': 'A', '/new/dev-protection.json': 'B' });
    const outcome = migrateStateFile(fs, '/old', '/new', 'dev-protection.json', NOW);
    expect(outcome.action).toBe('conflict');
    expect(fs.files).toEqual({ '/old/dev-protection.json': 'A', '/new/dev-protection.json': 'B' });
  });

  it('nic ve staré → nic', () => {
    expect(migrateStateFile(memoryFs({}), '/old', '/new', 'dev-token', NOW).action).toBe('none');
  });

  it('nečitelná stará kopie = výjimka (ne „žádný stav")', () => {
    const fs = memoryFs({});
    fs.read = () => { throw new Error('EACCES'); };
    expect(() => migrateStateFile(fs, '/old', '/new', 'dev-token', NOW)).toThrow('EACCES');
  });

  it('seznam přesouvaných souborů: klíč, ochrana a značka systému + výsledky po účtech — souhlas NE (vzkřísil by odvolaný)', () => {
    const fs = memoryFs({ '/old/closes-abc.json': '{}', '/old/closes-def.json': '{}', '/old/orders-x.jsonl': '', '/old/live-trading-consent.json': '{}' });
    expect(stateFilesToMigrate(fs, '/old', 'LucidTrading')).toEqual([
      'dev-token', 'dev-protection-lucidtrading.json', 'protect-replace-lucidtrading.json', 'closes-abc.json', 'closes-def.json',
    ]);
    expect(stateFilesToMigrate(fs, '/old', 'Rithmic Test')[1]).toBe('dev-protection.json');
  });
});

describe('záznam běhu a incident po nebezpečném konci', () => {
  const run = (runId: string, mode: 'read' | 'trade' | 'close' | 'test') => ({ runId, pid: 100, mode, startedAt: NOW - 1000 });
  const started = (previous: ServiceRunRecord | null, id: string, mode: 'read' | 'trade' | 'close' | 'test', at = NOW) => markRunning(beginRun(previous, run(id, mode), at), id);

  it('obchod v běhu skončil pádem (running bez konce) → incident při dalším startu, řada +1', () => {
    const crashed = started(null, 'a', 'trade');
    expect(crashed.openIncident).toBeNull();
    const next = beginRun(crashed, run('b', 'read'), NOW + 5);
    expect(next.openIncident).toMatchObject({ id: 'a:crash', count: 1 });
    expect(next.openIncident?.message).toMatch(/bez řádného ukončení/);
    expect(next.unsafeEndStreak).toBe(1);
    expect(next.lastRun).toMatchObject({ runId: 'b', state: 'starting' });
  });

  it('konec ve starting (překlep věty, Ctrl+C na výzvě, chyba kontraktu) → bez incidentu', () => {
    const failed = endRun(beginRun(null, run('a', 'trade'), NOW), 'a', { exposed: false, startFailed: true, detail: 'chyba' }, NOW + 1);
    expect(failed.lastRun?.state).toBe('ended-start-failed');
    expect(failed.openIncident).toBeNull();
    const crashedWhileStarting = beginRun(null, run('a', 'trade'), NOW); // pád ve starting
    expect(beginRun(crashedWhileStarting, run('b', 'trade'), NOW + 2).openIncident).toBeNull();
  });

  it('čistý konec obchodu → bez incidentu a řada se vynuluje; pád čtení ani testu incident nezaloží', () => {
    const clean = endRun(started(null, 'a', 'trade'), 'a', { exposed: false }, NOW + 1);
    expect(beginRun(clean, run('b', 'trade'), NOW + 2).openIncident).toBeNull();
    expect(beginRun(started(null, 'r', 'read'), run('b', 'trade'), NOW + 2).openIncident).toBeNull();
    expect(beginRun(started(null, 't', 'test'), run('b', 'trade'), NOW + 2).openIncident).toBeNull();
    const streak = { ...clean, unsafeEndStreak: 2 };
    expect(endRun(markRunning(beginRun(streak, run('c', 'close'), NOW), 'c'), 'c', { exposed: false }, NOW + 3).unsafeEndStreak).toBe(0);
  });

  it('konec s rizikem → incident hned; přežije čtení i další starty; smaže ho jen potvrzení se správným id', () => {
    const exposed = endRun(started(null, 'a', 'close'), 'a', { exposed: true, detail: 'pozice' }, NOW + 1);
    expect(exposed.lastRun?.state).toBe('ended-exposed');
    expect(exposed.openIncident).toMatchObject({ id: 'a:exposed', count: 1 });
    let record: ServiceRunRecord = started(exposed, 'r', 'read', NOW + 2);
    record = endRun(record, 'r', { exposed: true }, NOW + 3); // čtení incident nemění
    record = beginRun(record, run('t', 'trade'), NOW + 4);
    expect(record.openIncident?.id).toBe('a:exposed');
    expect(acknowledgeRunIncident(record, 'stale-id')).toBeNull();
    expect(acknowledgeRunIncident(record, 'a:exposed')?.openIncident).toBeNull();
  });

  it('další nebezpečný konec před potvrzením: nové id (staré potvrzení ho nesmaže), počet roste', () => {
    const first = endRun(started(null, 'a', 'trade'), 'a', { exposed: true, detail: 'pozice' }, NOW + 1);
    const second = beginRun(started(first, 'b', 'trade', NOW + 2), run('c', 'trade'), NOW + 3); // b spadl v běhu
    expect(second.openIncident).toMatchObject({ id: 'b:crash', count: 2 });
    expect(second.unsafeEndStreak).toBe(2);
    expect(acknowledgeRunIncident(second, 'a:exposed')).toBeNull();
  });

  it('čtení nikdy nezaloží incident ani při „riziku"', () => {
    const record = endRun(started(null, 'r', 'read'), 'r', { exposed: true, detail: 'x' }, NOW + 1);
    expect(record.openIncident).toBeNull();
    expect(record.lastRun?.state).toBe('ended-clean');
  });

  it('konec cizího ani už ukončeného běhu záznam nepřepíše', () => {
    const record = started(null, 'b', 'trade');
    expect(endRun(record, 'a', { exposed: false }, NOW + 1)).toBe(record);
    const ended = endRun(record, 'b', { exposed: true, detail: 'x' }, NOW + 1);
    expect(endRun(ended, 'b', { exposed: false }, NOW + 2)).toBe(ended);
  });

  it('nečitelný záznam = incident (nejde doložit čistý konec)', () => {
    expect(parseRunRecord({ version: 2 })).toBe('invalid');
    expect(parseRunRecord(null)).toBe('invalid');
    expect(parseRunRecord({ version: 1, lastRun: null, openIncident: null })).toBe('invalid'); // chybí řada
    expect(beginRun('invalid', run('a', 'read'), NOW).openIncident?.message).toMatch(/nejde přečíst/);
    const ok = started(null, 'a', 'trade');
    expect(parseRunRecord(JSON.parse(JSON.stringify(ok)))).toEqual(ok);
  });

  it('riziko při ukončení: bez spojení = neznámé; čerstvý zápis = riziko', () => {
    expect(exposureDetail({ connected: true, canRestart: true, activeCommands: 0, uncertainWrite: false, recentWriteMs: 60_000 })).toBeNull();
    expect(exposureDetail({ connected: false, canRestart: false, activeCommands: 0, uncertainWrite: false })).toMatch(/neznámý/);
    expect(exposureDetail({ connected: true, canRestart: true, activeCommands: 1, uncertainWrite: true })).toMatch(/odchází.*nejistým/);
    expect(exposureDetail({ connected: true, canRestart: true, activeCommands: 0, uncertainWrite: false, recentWriteMs: 1_000 })).toMatch(/před chvílí/);
  });

  it('zavírání začíná rovnou jako running: pád kdykoli = incident; konec před povolením zápisů = nepovedený start bez změny řady', () => {
    const begun = beginRun({ ...EMPTY, unsafeEndStreak: 2 }, run('c', 'close'), NOW, 'running');
    expect(begun.lastRun?.state).toBe('running');
    expect(beginRun(begun, run('d', 'trade'), NOW + 1).openIncident).toMatchObject({ id: 'c:crash' });
    const typo = endRun(begun, 'c', { exposed: false, startFailed: true, detail: 'věta nesouhlasí' }, NOW + 1);
    expect(typo.lastRun?.state).toBe('ended-start-failed');
    expect(typo.unsafeEndStreak).toBe(2);
    expect(typo.openIncident).toBeNull();
  });

  it('rozbité časy (nad rozsah Date, záporné, necelé) = nečitelný záznam, ne výjimka při startu', () => {
    const ok = started(null, 'a', 'trade');
    const bad = (patch: Record<string, unknown>) => parseRunRecord(JSON.parse(JSON.stringify({ ...ok, lastRun: { ...ok.lastRun, ...patch } })));
    expect(bad({ startedAt: 1e20 })).toBe('invalid');
    expect(bad({ startedAt: -1 })).toBe('invalid');
    expect(bad({ startedAt: 1.5 })).toBe('invalid');
    expect(bad({ endedAt: 1e20 })).toBe('invalid');
    expect(bad({ pid: 'x' })).toBe('invalid');
    expect(parseRunRecord({ ...ok, openIncident: { id: 'x', at: 1e20, message: 'm', count: 1 } })).toBe('invalid');
    expect(parseRunRecord({ ...ok, openIncident: { id: 'x', at: NOW, message: 'm', count: 0 } })).toBe('invalid');
    expect(() => beginRun('invalid', run('b', 'close'), NOW)).not.toThrow();
  });

  it('rizikový konec obchodu bez otevřeného incidentu = poškozený záznam (potvrzení je vždy až v dalším běhu)', () => {
    const exposed = endRun(started(null, 'a', 'trade'), 'a', { exposed: true, detail: 'pozice' }, NOW + 1);
    expect(parseRunRecord(JSON.parse(JSON.stringify(exposed)))).toEqual(exposed);
    expect(parseRunRecord(JSON.parse(JSON.stringify({ ...exposed, openIncident: null })))).toBe('invalid');
    expect(beginRun('invalid', run('b', 'trade'), NOW + 2).openIncident?.id).toBe('b:invalid');
    // Potvrzení v dalším běhu: lastRun je ten nový, incident null — platné.
    const next = acknowledgeRunIncident(started(exposed, 'b', 'trade', NOW + 2), 'a:exposed')!;
    expect(parseRunRecord(JSON.parse(JSON.stringify(next)))).toEqual(next);
  });

  it('starting + výslovná expozice (zápis odešel na drát) = incident, ne nepovedený start', () => {
    const record = endRun(beginRun(null, run('a', 'trade'), NOW), 'a', { exposed: true, detail: 'rámec odešel' }, NOW + 1);
    expect(record.lastRun?.state).toBe('ended-exposed');
    expect(record.openIncident?.id).toBe('a:exposed');
    // Čtení ani test ani tak incident nezaloží.
    expect(endRun(beginRun(null, run('r', 'read'), NOW), 'r', { exposed: true }, NOW + 1).openIncident).toBeNull();
  });

  it('neznámá pozice na jiném kontraktu účtu = riziko', () => {
    expect(exposureDetail({ connected: true, canRestart: true, activeCommands: 0, uncertainWrite: false, unknownPositions: ['NQZ6'] })).toMatch(/NQZ6/);
    expect(exposureDetail({ connected: true, canRestart: true, activeCommands: 0, uncertainWrite: false, unknownPositions: [] })).toBeNull();
  });

  it('trvanlivý zápis: obsah na místě, bez dočasného souboru', () => {
    const d = mkdtempSync(join(tmpdir(), 'svc-run-'));
    writeFileDurable(join(d, 'run-x.json'), '{"a":1}');
    writeFileDurable(join(d, 'run-x.json'), '{"a":2}');
    expect(readFileSync(join(d, 'run-x.json'), 'utf8')).toBe('{"a":2}');
    expect(readdirSync(d)).toEqual(['run-x.json']);
  });
});
