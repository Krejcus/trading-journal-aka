/**
 * Zámek místní služby Rithmicu (jedna instance na systém a uživatele; bere si ho i stahování historie).
 *
 * Výlučnost drží KERNEL: vedlejší soubor `*.flock` je otevřený s `O_EXLOCK | O_NONBLOCK` (flock na macOS) po celou
 * dobu procesu a NIKDY se nemaže (smazání zamčeného souboru by dovolilo dva držitele na dvou souborech pod stejnou
 * cestou — XNU otevře soubor dřív, než ho zamkne; Codex 28. 11., 4. kolo, P1-1). Smrt držitele zámek uvolní sama;
 * deskriptor se nedědí do podřízených procesů (libuv otevírá s O_CLOEXEC, ověřeno 28. 11. 2026).
 *
 * Původní soubor `*.lock` je jen INFORMACE pro čtenáře bez zámku (instalátor launchd, stahovač archivu, předání
 * v lucid.sh) a pro starší verzi: 1. řádek PID, 2. řádek boot Macu. Držitel ho zapíše po získání kernelového zámku
 * a při řádném konci smaže (starší verze pak nic nevidí a zámek si vezme postaru).
 * Přechod ze starší verze (zámek jen obsahem, JEDEN řádek bez bootu): volný kernelový zámek + takový obsah se živým
 * PID = nespouštět. Dvouřádkový obsah při volném kernelovém zámku = mrtvý držitel nové verze.
 * Smíšené verze běžící NAJEDNOU se o zámek nedomluví — řeší postup nasazení (vše staré zastavit).
 */
import { closeSync, constants, fsyncSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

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

/** Žije držitel podle obsahu? Jiný boot = ne (PID patří cizímu procesu). Bez údaje o bootu rozhoduje PID. */
export function holderAlive(holder: LockHolder, currentBoot: string | null, alive: (pid: number) => boolean): boolean {
  if (holder.boot && currentBoot && holder.boot !== currentBoot) return false;
  return alive(holder.pid);
}

export interface LockFs {
  /** Výlučný kernelový zámek bez čekání: deskriptor, nebo null = drží ho jiný proces. Jiná chyba = výjimka. */
  tryLock(path: string): number | null;
  close(fd: number): void;
  /** Obsah informačního souboru; null = není. */
  read(path: string): string | null;
  /** Atomický úplný zápis informačního souboru (dočasný soubor + fsync + přejmenování). */
  writeAtomic(path: string, content: string): void;
  remove(path: string): void;
}

/** Kernelový zámek leží vedle informačního souboru a nikdy se nemaže. */
export const kernelLockPath = (infoPath: string): string => infoPath.replace(/\.lock$/, '') + '.flock';

/** `kernel` = zámek drží živý proces (soubory NEmazat); `legacy` = obsah starší verze ukazuje na živý PID (ověřit `ps`). */
export type LockResult = { ok: true; fd: number; tookOver: LockHolder | null } | { ok: false; heldBy: LockHolder | 'unknown'; reason: 'kernel' | 'legacy' };

export function acquireServiceLock(fs: LockFs, infoPath: string, me: { pid: number; boot: string | null }, alive: (pid: number) => boolean): LockResult {
  const fd = fs.tryLock(kernelLockPath(infoPath));
  if (fd === null) return { ok: false, heldBy: parseLock(fs.read(infoPath)) ?? 'unknown', reason: 'kernel' };
  try {
    const previous = parseLock(fs.read(infoPath));
    // Přechod: starší verze držela zámek jen obsahem (jeden řádek bez bootu). Živý proces v něm (ne já) = nespouštět.
    if (previous && previous.boot === null && previous.pid !== me.pid && alive(previous.pid)) { fs.close(fd); return { ok: false, heldBy: previous, reason: 'legacy' }; }
    fs.writeAtomic(infoPath, lockContent(me.pid, me.boot));
    return { ok: true, fd, tookOver: previous && previous.pid !== me.pid ? previous : null };
  } catch (error) { try { fs.close(fd); } catch { /* už zavřený */ } throw error; }
}

/** Řádný konec: informační soubor smazat (jen když je pořád můj), pak kernelový zámek pustit. Soubor `.flock` zůstává. */
export function releaseServiceLock(fs: LockFs, infoPath: string, fd: number, pid: number): void {
  try { if (parseLock(fs.read(infoPath))?.pid === pid) fs.remove(infoPath); } finally { fs.close(fd); }
}

// ── Skutečné soubory (Node, macOS) ─────────────────────────────────────────────────────────────────────────────

/** macOS `O_EXLOCK` (sys/fcntl.h); Node ho v `fs.constants` nemá. */
const O_EXLOCK = 0x20;

export const nodeLockFs: LockFs = {
  tryLock(path) {
    if (process.platform !== 'darwin') throw new Error('zámek služby (O_EXLOCK) je jen pro macOS');
    try { return openSync(path, constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | O_EXLOCK, 0o600); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'EAGAIN' || code === 'EWOULDBLOCK') return null;
      throw error;
    }
  },
  close(fd) { closeSync(fd); },
  read(path) {
    try { return readFileSync(path, 'utf8'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  },
  writeAtomic(path, content) {
    const temp = `${path}.tmp-${process.pid}`;
    try {
      const fd = openSync(temp, 'w', 0o600);
      try {
        const data = Buffer.from(content, 'utf8');
        // Celý obsah: `writeSync` smí zapsat jen část (Codex 28. 11., 2. kolo, P2-3).
        for (let offset = 0; offset < data.length;) offset += writeSync(fd, data, offset, data.length - offset, offset);
        fsyncSync(fd);
      } finally { closeSync(fd); }
      renameSync(temp, path);
    } catch (error) { rmSync(temp, { force: true }); throw error; }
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
