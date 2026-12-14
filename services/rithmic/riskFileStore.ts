/** Trvalá pravidla dne a stav dne (pauza, zámek, počítadla) — stejný atomický zápis jako kopírka (tmp → fsync → rename). */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import type { RiskDurable, RiskStore } from './riskRules';

export function fileRiskStore(file: string): RiskStore {
  return {
    load(): RiskDurable | null {
      let text: string;
      try { text = readFileSync(file, 'utf8'); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
      return JSON.parse(text) as RiskDurable;
    },
    quarantine(): string | null {
      if (!existsSync(file)) return null;
      const target = `${file}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      renameSync(file, target);
      return target;
    },
    save(state: RiskDurable): void {
      mkdirSync(dirname(file), { recursive: true });
      const temp = `${file}.tmp`;
      const fd = openSync(temp, 'w', 0o600);
      try { writeSync(fd, JSON.stringify(state)); fsyncSync(fd); } finally { closeSync(fd); }
      renameSync(temp, file);
      try { const dir = openSync(dirname(file), 'r'); try { fsyncSync(dir); } finally { closeSync(dir); } } catch { /* fsync složky není všude */ }
    },
  };
}
