/**
 * Trvalý stav kopírky v souboru (jediný proces služby — zámek služby `service-*.lock`).
 * Zápis: dočasný soubor → fsync → přejmenování → fsync složky (oponentura N18). Chyba = výjimka (kopírka pak nic
 * neodešle). Poškozený soubor = výjimka při startu (služba se nespustí; nic se nehádá).
 */
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import type { CopierDurable, CopierStore } from './rithmicCopier';

export function fileCopierStore(file: string): CopierStore {
  return {
    load(): CopierDurable | null {
      let text: string;
      try { text = readFileSync(file, 'utf8'); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
      return JSON.parse(text) as CopierDurable;
    },
    save(state: CopierDurable): void {
      mkdirSync(dirname(file), { recursive: true });
      const temp = `${file}.tmp`;
      const fd = openSync(temp, 'w', 0o600);
      try {
        writeSync(fd, JSON.stringify(state));
        fsyncSync(fd);
      } finally { closeSync(fd); }
      renameSync(temp, file);
      try {
        const dir = openSync(dirname(file), 'r');
        try { fsyncSync(dir); } finally { closeSync(dir); }
      } catch { /* fsync složky není na každém systému — přejmenování už proběhlo */ }
    },
  };
}
