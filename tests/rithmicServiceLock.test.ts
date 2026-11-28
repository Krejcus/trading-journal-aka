import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acquireServiceLock, holderAlive, kernelLockPath, lockContent, nodeLockFs, parseLock, releaseServiceLock } from '../services/rithmic/serviceLock';

const dir = () => mkdtempSync(join(tmpdir(), 'svc-lock-'));
const mac = process.platform === 'darwin';
const probe = (path: string) => `const fs=require('fs');try{fs.openSync(${JSON.stringify(path)},fs.constants.O_RDWR|fs.constants.O_CREAT|fs.constants.O_NONBLOCK|0x20,0o600);console.log('free')}catch(e){console.log(e.code)}`;

describe.runIf(mac)('zámek služby Rithmicu (kernelový O_EXLOCK na stabilním *.flock)', () => {
  it('volný → vezme ho; informační *.lock nese PID + boot; starší čtenář vidí PID na 1. řádku', () => {
    const path = join(dir(), 'service.lock');
    const lock = acquireServiceLock(nodeLockFs, path, { pid: 111, boot: 'B1' }, () => false);
    expect(lock).toMatchObject({ ok: true, tookOver: null });
    expect(readFileSync(path, 'utf8')).toBe('111\nB1\n');
    expect(kernelLockPath(path)).toBe(path.replace(/\.lock$/, '.flock'));
    if (lock.ok) releaseServiceLock(nodeLockFs, path, lock.fd, 111);
  });

  it('držený zámek nejde vzít podruhé — ani se smazaným informačním souborem; řádný konec smaže jen *.lock, *.flock zůstane', () => {
    const d = dir();
    const path = join(d, 'service.lock');
    const first = acquireServiceLock(nodeLockFs, path, { pid: 111, boot: 'B1' }, () => false);
    expect(first.ok).toBe(true);
    nodeLockFs.remove(path); // informační soubor je jen informace — výlučnost drží kernel
    expect(acquireServiceLock(nodeLockFs, path, { pid: 222, boot: 'B1' }, () => false)).toEqual({ ok: false, heldBy: 'unknown', reason: 'kernel' });
    expect(spawnSync(process.execPath, ['-e', probe(kernelLockPath(path))], { encoding: 'utf8' }).stdout.trim()).toBe('EAGAIN');
    if (first.ok) releaseServiceLock(nodeLockFs, path, first.fd, 111);
    expect(existsSync(path)).toBe(false);
    expect(existsSync(kernelLockPath(path))).toBe(true);
    const second = acquireServiceLock(nodeLockFs, path, { pid: 222, boot: 'B1' }, () => false);
    expect(second.ok).toBe(true);
    if (second.ok) releaseServiceLock(nodeLockFs, path, second.fd, 222);
    expect(readdirSync(d).sort()).toEqual(['service.flock']);
  });

  it('konec nesmaže cizí informační soubor (jen svůj)', () => {
    const path = join(dir(), 'service.lock');
    const lock = acquireServiceLock(nodeLockFs, path, { pid: 111, boot: 'B1' }, () => false);
    writeFileSync(path, lockContent(999, 'B1'));
    if (lock.ok) releaseServiceLock(nodeLockFs, path, lock.fd, 111);
    expect(readFileSync(path, 'utf8')).toBe('999\nB1\n');
  });

  it('smrt držitele (SIGKILL) zámek uvolní; jeho dvouřádkový obsah s recyklovaným PID nic neblokuje', () => {
    const path = join(dir(), 'service.lock');
    const flock = kernelLockPath(path);
    const holder = `const fs=require('fs');fs.openSync(${JSON.stringify(flock)},fs.constants.O_RDWR|fs.constants.O_CREAT|fs.constants.O_NONBLOCK|0x20,0o600);fs.writeFileSync(${JSON.stringify(path)},'999\\nB1\\n');process.kill(process.pid,'SIGKILL')`;
    spawnSync(process.execPath, ['-e', holder]);
    const after = acquireServiceLock(nodeLockFs, path, { pid: 111, boot: 'B1' }, () => true); // PID 999 „žije" (recyklovaný)
    expect(after).toMatchObject({ ok: true, tookOver: { pid: 999, boot: 'B1' } });
    if (after.ok) releaseServiceLock(nodeLockFs, path, after.fd, 111);
  });

  it('přechod: jednořádkový obsah starší verze s živým PID → nespouštět (legacy)', () => {
    const path = join(dir(), 'service.lock');
    writeFileSync(path, '222\n');
    expect(acquireServiceLock(nodeLockFs, path, { pid: 111, boot: 'B1' }, (pid) => pid === 222)).toEqual({ ok: false, heldBy: { pid: 222, boot: null }, reason: 'legacy' });
    expect(readFileSync(path, 'utf8')).toBe('222\n');
    expect(spawnSync(process.execPath, ['-e', probe(kernelLockPath(path))], { encoding: 'utf8' }).stdout.trim()).toBe('free'); // kernelový zámek pustil
    const dead = acquireServiceLock(nodeLockFs, path, { pid: 111, boot: 'B1' }, () => false);
    expect(dead).toMatchObject({ ok: true, tookOver: { pid: 222, boot: null } });
    if (dead.ok) releaseServiceLock(nodeLockFs, path, dead.fd, 111);
  });

  it('starší verze po řádném konci nové nic nenajde — zámek si vezme postaru (wx)', () => {
    const path = join(dir(), 'service.lock');
    const lock = acquireServiceLock(nodeLockFs, path, { pid: 111, boot: 'B1' }, () => false);
    if (lock.ok) releaseServiceLock(nodeLockFs, path, lock.fd, 111);
    writeFileSync(path, '333\n', { flag: 'wx' });
    expect(readFileSync(path, 'utf8')).toBe('333\n');
  });
});

describe('obsah zámku (čtenáři)', () => {
  it('parse + boot: jiný boot = mrtvý; bez bootu rozhoduje PID', () => {
    expect(parseLock('123\nB1\n')).toEqual({ pid: 123, boot: 'B1' });
    expect(parseLock('123\n')).toEqual({ pid: 123, boot: null });
    expect(parseLock('')).toBeNull();
    expect(parseLock('x')).toBeNull();
    expect(holderAlive({ pid: 1, boot: 'B0' }, 'B1', () => true)).toBe(false);
    expect(holderAlive({ pid: 1, boot: null }, 'B1', () => true)).toBe(true);
    expect(holderAlive({ pid: 1, boot: 'B0' }, null, () => true)).toBe(true);
  });
});
