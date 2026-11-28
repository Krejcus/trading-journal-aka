import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acquireServiceLock, holderAlive, lockContent, nodeLockFs, parseLock, releaseServiceLock, type LockFs } from '../services/rithmic/serviceLock';

const dir = () => mkdtempSync(join(tmpdir(), 'svc-lock-'));
let n = 0;
const unique = () => String(++n);

describe('zámek služby Rithmicu', () => {
  it('volný → vezme ho; obsah PID + boot; starší čtenář vidí PID na 1. řádku', () => {
    const path = join(dir(), 'service.lock');
    expect(acquireServiceLock(nodeLockFs, path, { pid: 111, boot: 'B1' }, () => false, unique)).toEqual({ ok: true, tookOver: null });
    expect(readFileSync(path, 'utf8')).toBe('111\nB1\n');
    expect(parseLock(readFileSync(path, 'utf8'))).toEqual({ pid: 111, boot: 'B1' });
    expect(Number(readFileSync(path, 'utf8').split('\n')[0])).toBe(111);
  });

  it('živý držitel ve stejném bootu → odmítne', () => {
    const path = join(dir(), 'service.lock');
    writeFileSync(path, lockContent(222, 'B1'));
    expect(acquireServiceLock(nodeLockFs, path, { pid: 111, boot: 'B1' }, (pid) => pid === 222, unique)).toEqual({ ok: false, heldBy: { pid: 222, boot: 'B1' } });
    expect(readFileSync(path, 'utf8')).toBe('222\nB1\n');
  });

  it('zámek z předchozího bootu Macu s PID, který teď patří cizímu procesu → převezme', () => {
    const folder = dir();
    const path = join(folder, 'service.lock');
    writeFileSync(path, lockContent(222, 'OLD-BOOT'));
    const result = acquireServiceLock(nodeLockFs, path, { pid: 111, boot: 'B1' }, () => true, unique);
    expect(result).toEqual({ ok: true, tookOver: { pid: 222, boot: 'OLD-BOOT' } });
    expect(readFileSync(path, 'utf8')).toBe('111\nB1\n');
    expect(readdirSync(folder)).toEqual(['service.lock']); // přejmenovaný starý zámek uklizen
  });

  it('starý formát (jen PID) bez bootu: rozhoduje PID', () => {
    const path = join(dir(), 'service.lock');
    writeFileSync(path, '222');
    expect(holderAlive({ pid: 222, boot: null }, 'B1', () => true)).toBe(true);
    expect(acquireServiceLock(nodeLockFs, path, { pid: 111, boot: 'B1' }, () => false, unique).ok).toBe(true);
  });

  it('nečitelný obsah → nepřebírá (nejde doložit, že držitel neběží)', () => {
    const path = join(dir(), 'service.lock');
    writeFileSync(path, 'garbage');
    expect(acquireServiceLock(nodeLockFs, path, { pid: 111, boot: 'B1' }, () => false, unique)).toEqual({ ok: false, heldBy: 'unknown' });
    expect(readFileSync(path, 'utf8')).toBe('garbage');
  });

  it('dva starty nad mrtvým zámkem: projde právě jeden', () => {
    const path = join(dir(), 'service.lock');
    writeFileSync(path, lockContent(999, 'B1'));
    const alive = (pid: number) => pid === 111 || pid === 333;
    // Start B přečte mrtvý zámek, ale než ho přejmenuje, převezme ho start A (proložení přes háček v rename).
    let interleaved = false;
    const racy: LockFs = {
      ...nodeLockFs,
      rename(from, to) {
        if (!interleaved) {
          interleaved = true;
          expect(acquireServiceLock(nodeLockFs, path, { pid: 111, boot: 'B1' }, alive, unique).ok).toBe(true); // A
        }
        return nodeLockFs.rename(from, to);
      },
    };
    const b = acquireServiceLock(racy, path, { pid: 333, boot: 'B1' }, alive, unique);
    expect(b.ok).toBe(false);
    expect(readFileSync(path, 'utf8')).toBe('111\nB1\n'); // zámek A zůstal (B ho vrátil)
  });

  it('uvolnění smaže jen vlastní zámek', () => {
    const path = join(dir(), 'service.lock');
    writeFileSync(path, lockContent(222, 'B1'));
    releaseServiceLock(nodeLockFs, path, 111);
    expect(existsSync(path)).toBe(true);
    releaseServiceLock(nodeLockFs, path, 222);
    expect(existsSync(path)).toBe(false);
  });
});
