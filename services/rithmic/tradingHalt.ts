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
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';

export interface HaltRecord { version: 1; halted: boolean; generation: number; at: number; by: string }
export interface HaltState { halted: boolean; generation: number; reason: string | null }

export type ReadFile = (path: string) => string; // vyhodí ENOENT, když soubor není

/** Stav zastavení. Jen ENOENT = jede (generace 0); cokoli nečitelného = zastaveno. */
export function readTradingHalt(path: string, read: ReadFile): HaltState {
  let content: string;
  try { content = read(path); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      // Chybí soubor — ale chybějící SLOŽKA znamená neznámý stav (jiný domov, smazaná Application Support).
      try { read(dirname(path)); } catch (dirError) {
        if ((dirError as NodeJS.ErrnoException).code === 'ENOENT') return { halted: true, generation: -1, reason: 'nouzové zastavení nejde ověřit (chybí složka stavu služby)' };
      }
      return { halted: false, generation: 0, reason: null };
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

/** Další záznam: generace vždy roste (i přes poškozený předchozí stav). */
export function nextHaltRecord(previous: HaltState, halted: boolean, by: string, now: number): HaltRecord {
  return { version: 1, halted, generation: Math.max(previous.generation, 0) + 1, at: now, by: by.slice(0, 60) };
}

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

/** Čtení ze skutečného disku: složka se „čte“ přes readdir-like chybu (EISDIR = existuje). */
export const nodeReadFile: ReadFile = (path) => {
  try { return readFileSync(path, 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'EISDIR') return ''; throw error; }
};
