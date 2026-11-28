/**
 * Zámek místní služby Rithmicu (jedna instance na systém a uživatele; bere si ho i stahování historie).
 *
 * Obsah: 1. řádek PID (starší čtenáři berou jen ten), 2. řádek identita bootu Macu (`kern.bootsessionuuid`).
 * - Zámek z jiného bootu je mrtvý, i když jeho PID mezitím dostal cizí proces (po pádu/vypnutí Macu by jinak
 *   start, i zavírání, hlásil „už běží“ a launchd čtení by viselo).
 * - Převzetí mrtvého zámku je výlučné: zámek se nejdřív PŘEJMENUJE na jedinečné jméno a ověří se, že nesl právě
 *   přečtený obsah; teprve pak nový zápis `wx`. Dva starty nad mrtvým zámkem tak neprojdou oba (dřív: oba
 *   smazaly a oba zapsaly).
 * Oponentura 28. 11. (fáze 2-0, P2-3). Rozhraní na soubory kvůli testům souběhu.
 */
import { linkSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
export interface LockFs {
  /** Atomické vytvoření; false = soubor už existuje. */
  createExclusive(path: string, content: string): boolean;
  read(path: string): string | null;
  /** false = zdroj neexistuje. */
  rename(from: string, to: string): boolean;
  /** Vrátí soubor zpět jen když cíl neexistuje (hard link); false = cíl už je. */
  restore(from: string, to: string): boolean;
  remove(path: string): void;
}

export interface LockHolder { pid: number; boot: string | null }

export function parseLock(content: string | null): LockHolder | null {
  if (content === null) return null;
  const [first, second] = content.split('\n');
  const pid = Number(first?.trim());
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const boot = second?.trim() || null;
  return { pid, boot };
}

export function lockContent(pid: number, boot: string | null): string {
  return boot ? `${pid}\n${boot}\n` : `${pid}\n`;
}

/** Žije držitel? Jiný boot = ne (PID patří cizímu procesu). Bez údaje o bootu (starší zápis) rozhoduje PID. */
export function holderAlive(holder: LockHolder, currentBoot: string | null, alive: (pid: number) => boolean): boolean {
  if (holder.boot && currentBoot && holder.boot !== currentBoot) return false;
  return alive(holder.pid);
}

export type LockResult = { ok: true; tookOver: LockHolder | null } | { ok: false; heldBy: LockHolder | 'unknown' };

export function acquireServiceLock(fs: LockFs, path: string, me: { pid: number; boot: string | null }, alive: (pid: number) => boolean, unique: () => string): LockResult {
  const mine = lockContent(me.pid, me.boot);
  let tookOver: LockHolder | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (fs.createExclusive(path, mine)) return { ok: true, tookOver };
    const content = fs.read(path);
    if (content === null) continue; // mezitím zmizel — zkusit znovu
    const holder = parseLock(content);
    if (holder && holder.pid === me.pid && (holder.boot === me.boot || !holder.boot || !me.boot)) return { ok: true, tookOver }; // už náš
    // Nečitelný obsah: nejde doložit, že držitel neběží → nepřebírat (smazat ho smí jen člověk).
    if (!holder) return { ok: false, heldBy: 'unknown' };
    if (holderAlive(holder, me.boot, alive)) return { ok: false, heldBy: holder };
    const grave = `${path}.stale-${me.pid}-${unique()}`;
    if (!fs.rename(path, grave)) continue; // mezitím ho převzal / uvolnil někdo jiný
    const moved = fs.read(grave);
    if (moved !== content) {
      // Mezi čtením a přejmenováním zámek vyměnil jiný start: vrátit mu ho (jen když místo pořád nikdo nezabral).
      // Místo mezitím zabral třetí start: cizí zámek nemazat (zůstane jako .stale-… k ručnímu posouzení).
      if (!fs.restore(grave, path)) return { ok: false, heldBy: 'unknown' };
      fs.remove(grave);
      return { ok: false, heldBy: parseLock(moved) ?? 'unknown' };
    }
    fs.remove(grave);
    tookOver = holder;
  }
  return { ok: false, heldBy: 'unknown' };
}

/** Uvolní zámek jen když je pořád náš (nikdy nesmazat zámek nástupce). */
export function releaseServiceLock(fs: LockFs, path: string, pid: number): void {
  const holder = parseLock(fs.read(path));
  if (holder?.pid === pid) fs.remove(path);
}

// ── Skutečné soubory (Node) ─────────────────────────────────────────────────────────────────────────────────────

export const nodeLockFs: LockFs = {
  createExclusive(path, content) {
    try { writeFileSync(path, content, { mode: 0o600, flag: 'wx' }); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false; throw error; }
  },
  read(path) {
    try { return readFileSync(path, 'utf8'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  },
  rename(from, to) {
    try { renameSync(from, to); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
  },
  restore(from, to) {
    try { linkSync(from, to); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false; throw error; }
  },
  remove(path) { rmSync(path, { force: true }); },
};

/** Identita bootu Macu; null mimo macOS nebo když ji nejde zjistit (pak rozhoduje jen PID). */
export function currentBootId(): string | null {
  if (process.platform !== 'darwin') return null;
  try { return execFileSync('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null; }
  catch { return null; }
}

export function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}
