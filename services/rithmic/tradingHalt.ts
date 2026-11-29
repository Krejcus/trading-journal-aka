/**
 * Nouzové zastavení obchodu na skutečném účtu (fáze 2 v3.1, část B).
 *
 * Soubor `trading-halt-<instanceKey>.json` v Application Support (ne v checkoutu — `git clean` ho nesmaže).
 * - Jen ENOENT (soubor nikdy nebyl) = obchod jede. Výslovné `{halted: false}` = jede.
 * - Cokoli jiného = ZASTAVENO: `{halted: true}`, prázdný/poškozený/neznámý obsah, EACCES, EIO, chybějící složka
 *   (fail-closed; obrácená logika „soubor = stop“ by jinak chybou čtení zastavení tiše zrušila — oponentura 29. 11.).
 * - Každý zápis zvedne `generation`. Vstup přijatý za jiné generace neodejde (kontrola těsně před zápisem), takže
 *   rychlé zapnutí a vypnutí během čekání na uložení záměru nepustí pokyn z doby před zastavením.
 * Zastavení blokuje nové vstupy, přikoupení, posun čekajícího vstupu a výměnu vstupu; NEblokuje zavření, odebrání
 * (`reduceOnly`), rušení vlastních příkazů ani správu ochrany. Pojmenování `tradingHalt` (ne `halted` — to je zastavený adaptér).
 */
import { closeSync, constants, fsyncSync, lstatSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';

export interface HaltRecord { version: 1; halted: boolean; generation: number; at: number; by: string }
export interface HaltState { halted: boolean; generation: number; reason: string | null }

export type ReadFile = (path: string) => string; // vyhodí ENOENT, když soubor není

/**
 * Stav zastavení. Složka stavu se ověřuje VŽDY (i když soubor existuje — odkaz místo složky by jinak podstrčil cizí
 * `off`; Codex 29. 11., 3. kolo). `requireRecord` (nainstalovaná stálá služba): chybějící záznam = zastaveno i po
 * restartu procesu — instalátor ho zakládá, takže chybějící soubor znamená smazání, ne „nikdy nezastaveno“ (3. kolo, P1-4).
 * Bez `requireRecord` (obchod se souhlasem): jen ENOENT = jede (generace 0).
 */
export function readTradingHalt(path: string, read: ReadFile, options?: { requireRecord?: boolean }): HaltState {
  try { if (read(dirname(path)) !== '') throw Object.assign(new Error('není složka'), { code: 'ENOTDIR' }); }
  catch (dirError) {
    const dirCode = (dirError as NodeJS.ErrnoException).code;
    return { halted: true, generation: -1, reason: dirCode === 'ENOENT' ? 'nouzové zastavení nejde ověřit (chybí složka stavu služby)' : `nouzové zastavení nejde ověřit (složka: ${dirCode ?? 'chyba'})` };
  }
  let content: string;
  try { content = read(path); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return options?.requireRecord
        ? { halted: true, generation: -1, reason: 'záznam nouzového zastavení chybí (smazaný?) — obchod znovu povolíš výslovně: haltTrading.ts off' }
        : { halted: false, generation: 0, reason: null };
    }
    return { halted: true, generation: -1, reason: `nouzové zastavení nejde přečíst (${code ?? 'chyba'}) — nové vstupy stojí` };
  }
  let record: Partial<HaltRecord>;
  try { record = JSON.parse(content) as Partial<HaltRecord>; } catch { return { halted: true, generation: -1, reason: 'záznam nouzového zastavení je poškozený — nové vstupy stojí' }; }
  if (!record || record.version !== 1 || typeof record.halted !== 'boolean' || !Number.isSafeInteger(record.generation) || (record.generation as number) < 1) {
    return { halted: true, generation: -1, reason: 'záznam nouzového zastavení má neznámý tvar — nové vstupy stojí' };
  }
  return record.halted
    ? { halted: true, generation: record.generation as number, reason: 'obchod je nouzově zastavený (vypnout jde na Macu)' }
    : { halted: false, generation: record.generation as number, reason: null };
}

/**
 * Změna zastavení pod zámkem. VYPNOUT jen tu generaci, kterou obsluha viděla (`expectGeneration`): opožděné `off`
 * nesmí zrušit novější `on` (Codex 29. 11., 3. kolo, P1-4). ZAPNOUT vždy (snižuje riziko).
 */
export function changeTradingHalt(path: string, change: { on: boolean; expectGeneration?: number; by: string; now: number; requireRecord?: boolean }, read: ReadFile = nodeReadFile): HaltRecord {
  return withHaltLock(path, () => {
    const current = readTradingHalt(path, read, { requireRecord: change.requireRecord });
    if (!change.on) {
      if (change.expectGeneration === undefined || !Number.isSafeInteger(change.expectGeneration)) throw new Error('vypnutí zastavení musí nést generaci, kterou vypínáš');
      if (current.generation !== change.expectGeneration) throw new Error(`stav zastavení se mezitím změnil (generace ${current.generation}, čekal jsem ${change.expectGeneration}) — zkontroluj a zkus znovu`);
    }
    const next = nextHaltRecord(current, change.on, change.by, change.now);
    writeTradingHalt(path, next);
    return next;
  });
}

/** Krátký otisk instance pro hello (jméno uživatele Rithmicu nejde všem klientům — critic 29. 11., P3). */
export function haltInstanceTag(instanceKey: string): string {
  return createHash('sha256').update(`trading-halt:${instanceKey}`).digest('hex').slice(0, 16);
}

/**
 * Další záznam: generace vždy roste — i přes poškozený předchozí stav (pak se nevrátí na 1 a nesrazí se se starší
 * hodnotou, kterou si služba pamatuje): max(předchozí + 1, čas v ms). Souběh zápisů řadí `withHaltLock`.
 */
export function nextHaltRecord(previous: HaltState, halted: boolean, by: string, now: number): HaltRecord {
  return { version: 1, halted, generation: Math.max(Math.max(previous.generation, 0) + 1, Math.floor(now)), at: now, by: by.slice(0, 60) };
}

/**
 * Čtení–změna–zápis zastavení pod kernelovým zámkem (`<soubor>.flock`, O_EXLOCK): CLI a služba (z appky) nezapíšou
 * stejnou generaci a opožděné „vypnout“ nepřepíše novější „zapnout“ (Codex 29. 11., A–E P1-6). Bez čekání naslepo:
 * O_NONBLOCK a krátké opakování s limitem — zaseknutý držitel (CLI pozastavené Ctrl+Z) nesmí zastavit celou službu
 * včetně brzd (critic 29. 11., P3). Po limitu výjimka.
 */
export function withHaltLock<T>(path: string, fn: () => T, timeoutMs = 2_000): T {
  const deadline = Date.now() + timeoutMs;
  let fd: number | null = null;
  for (;;) {
    try { fd = openSync(`${path}.flock`, constants.O_RDWR | constants.O_CREAT | O_EXLOCK | constants.O_NONBLOCK, 0o600); break; }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if ((code !== 'EAGAIN' && code !== 'EWOULDBLOCK') || Date.now() >= deadline) throw code === 'EAGAIN' || code === 'EWOULDBLOCK' ? new Error('zámek zastavení drží jiný proces') : error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try { return fn(); } finally { closeSync(fd); }
}
/** macOS `O_EXLOCK` (sys/fcntl.h). */
const O_EXLOCK = 0x20;

/** Trvanlivý atomický zápis (fsync souboru i složky). */
export function writeTradingHalt(path: string, record: HaltRecord): void {
  const temp = `${path}.tmp-${process.pid}`;
  try {
    const fd = openSync(temp, 'w', 0o600);
    try {
      const data = Buffer.from(JSON.stringify(record), 'utf8');
      for (let offset = 0; offset < data.length;) offset += writeSync(fd, data, offset, data.length - offset, offset);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    renameSync(temp, path);
    const dir = openSync(dirname(path), 'r');
    try { fsyncSync(dir); } finally { closeSync(dir); }
  } catch (error) { rmSync(temp, { force: true }); throw error; }
}

/**
 * Čtení ze skutečného disku přes `lstat`: jen skutečná složka = existuje (vrátí ''), jen skutečný soubor se čte.
 * Symbolický odkaz nebo jiný typ = chyba (→ zastaveno) — odkaz na neexistující cíl by jinak dal ENOENT = „jede“.
 */
export const nodeReadFile: ReadFile = (path) => {
  const info = lstatSync(path); // ENOENT se propaguje
  if (info.isDirectory()) return '';
  if (!info.isFile()) { const error = new Error('není běžný soubor') as NodeJS.ErrnoException; error.code = 'ENOTREG'; throw error; }
  return readFileSync(path, 'utf8');
};

/**
 * Paměť nejvyšší viděné generace: soubor, který zmizel po zápisu (generace > 0), NENÍ „nikdy nebyl“ — smazání
 * (`rm`, úklid Application Support) nesmí zastavení tiše zrušit. Vypnout jde jen výslovným `{halted: false}`
 * (oponentura 29. 11., A–E P2-4). Paměť žije v procesu (po restartu začne znovu od souboru).
 */
export function effectiveHalt(read: HaltState, maxSeen: number): { state: HaltState; maxSeen: number } {
  if (read.generation === 0 && !read.halted && maxSeen > 0) {
    return { state: { halted: true, generation: maxSeen, reason: 'záznam nouzového zastavení zmizel — obchod znovu povolíš výslovně (haltTrading.ts off)' }, maxSeen };
  }
  return { state: read, maxSeen: Math.max(maxSeen, read.generation) };
}
