import { closeSync, constants, mkdirSync, mkdtempSync, openSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { spendRmsQuery, RMS_READ_ONLY_LOGINS_PER_HOUR_CAP, RMS_SERVICE_WEEKLY_CAP, rmsBudgetWeek } from '../services/rithmic/rmsQueryBudget';
import { classifyStartFailure, haltedAdapterAction, holdState, parseCostly, previousRunCrashed, recordCostly, successorBudgetOk } from '../services/rithmic/serviceRecovery';
import { accountWriteProblem, envValue, installedAccountOf, parseLucidEnv, planInstallConfig } from '../services/rithmic/tradingConfig';
import { changeTradingHalt, haltInstanceTag, nodeReadFile, readTradingHalt, withHaltLock } from '../services/rithmic/tradingHalt';

const H = 3_600_000;

describe('politika obnovy stálé služby (critic P2-1/P2-2, Codex 3. kolo)', () => {
  it('odmítnuté přihlášení > drahý start (po přihlášení k účtu) > levný (síť, plné okno)', () => {
    expect(classifyStartFailure({ loginRejected: true, accountLoginSpent: false })).toBe('login-rejected');
    expect(classifyStartFailure({ loginRejected: false, accountLoginSpent: true })).toBe('costly');
    expect(classifyStartFailure({ loginRejected: false, accountLoginSpent: false })).toBe('cheap');
  });
  it('pády se počítají s časem a úspěšný start je nenuluje: 3 za hodinu = blokace, 2 ne; 5 za den = blokace', () => {
    let stored: number[] = [];
    const now = 10 * 24 * H;
    let step = recordCostly(stored, now); stored = step.state.costly; expect(step.hold).toBeNull();
    step = recordCostly(stored, now + 10 * 60_000); stored = step.state.costly; expect(step.hold).toBeNull();
    step = recordCostly(stored, now + 20 * 60_000); expect(step.hold).toMatch(/za hodinu/);
    // rozložené po 2 h: hodinový práh ne, denní ano při pátém
    stored = [];
    for (let i = 0; i < 4; i += 1) { step = recordCostly(stored, now + i * 2 * H); stored = step.state.costly; expect(step.hold).toBeNull(); }
    expect(recordCostly(stored, now + 8 * H).hold).toMatch(/24 h/);
    // starší než den se zapomenou
    expect(recordCostly(parseCostly({ version: 2, costly: [now - 25 * H, now - 25 * H, now - 25 * H, now - 25 * H] }, now), now).hold).toBeNull();
  });
  it('nečitelný záznam = blokace; značky z budoucnosti se zahodí', () => {
    expect(parseCostly({ count: 2 }, 1)).toBe('unreadable');
    expect(recordCostly('unreadable', 1).hold).toMatch(/nejde přečíst/);
    expect(parseCostly({ version: 2, costly: [5, 10_000] }, 100)).toEqual([5]);
  });
  it('pád procesu = záznam běhu bez konce', () => {
    expect(previousRunCrashed('running')).toBe(true);
    expect(previousRunCrashed('starting')).toBe(true);
    expect(previousRunCrashed('ended-clean')).toBe(false);
    expect(previousRunCrashed('ended-start-failed')).toBe(false);
    expect(previousRunCrashed(undefined)).toBe(false);
  });
  it('blokace: ENOENT = žádná; EACCES (nečitelná) = blokace', () => {
    expect(holdState(() => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); })).toBeNull();
    expect(holdState(() => { throw Object.assign(new Error('x'), { code: 'EACCES' }); })).toMatch(/EACCES/);
    expect(holdState(() => '2026 důvod')).toBe('2026 důvod');
  });
  it('zastavený adaptér: plné okno přihlášení = zkusit později; jinak blokace', () => {
    expect(haltedAdapterAction(true)).toBe('retry-later');
    expect(haltedAdapterAction(false)).toBe('hold');
  });
});

describe('rezerva nástupce při předání = stropy nástupce (Codex P1-5, critic P2-3)', () => {
  const now = Date.UTC(2026, 10, 29, 12);
  const week = rmsBudgetWeek(now);
  const twice = (count: number) => { const first = spendRmsQuery({ week, count }, now, RMS_SERVICE_WEEKLY_CAP); return first.allowed && spendRmsQuery(first.state, now, RMS_SERVICE_WEEKLY_CAP).allowed; };
  const ok = (count: number, logins: number, plants: number) => successorBudgetOk({
    now, weeklyAllowedTwice: twice(count),
    recentAccountLogins: Array.from({ length: logins }, (_, i) => now - i * 1_000), accountLoginCap: RMS_READ_ONLY_LOGINS_PER_HOUR_CAP,
    recentPlantLogins: Array.from({ length: plants }, (_, i) => now - i * 1_000), plantLoginCap: 24,
  });
  it('týden: 398 projde, 399 už ne (přihlášení + jedno čtení) — proti stropu služby, ne ručnímu', () => {
    expect(RMS_SERVICE_WEEKLY_CAP).toBe(400);
    expect(ok(398, 0, 0)).toBe(true);
    expect(ok(399, 0, 0)).toBe(false);
    expect(ok(400, 0, 0)).toBe(false);
  });
  it('hodina: 11 přihlášení projde, 12 ne; ceny a historie: 22 projde, 23 ne', () => {
    expect(ok(0, 11, 0)).toBe(true);
    expect(ok(0, 12, 0)).toBe(false);
    expect(ok(0, 0, 22)).toBe(true);
    expect(ok(0, 0, 23)).toBe(false);
  });
});

describe('nainstalovaný účet nezávisle na konfiguraci (Codex P1-1)', () => {
  it('poškozená konfigurace nevypne kontrolu účtu', () => {
    const installed = installedAccountOf({ version: 1, account: 'LT-A', installedCommit: 'nesmysl' }, 'LT-A');
    expect(accountWriteProblem(installed, ['LT-B'])).toMatch(/LT-A.*LT-B/);
    expect(accountWriteProblem(installed, ['LT-A'])).toBeNull();
    // 1. 12. 2026: další účet relace neblokuje zápis na nainstalovaný účet; na neinstalovaný se nezapíše nic.
    expect(accountWriteProblem(installed, ['LT-B', 'LT-A'])).toBeNull();
    expect(accountWriteProblem(installed, ['LT-A', 'LT-B'], 'LT-B')).toMatch(/není v instalaci/);
    expect(accountWriteProblem(installed, ['LT-A', 'LT-A'])).toMatch(/víckrát/);
  });
  it('followeři: stálá služba = jen konfigurace (env smí potvrdit), rozpor = bez followerů, leader dál zapisuje', () => {
    const both = installedAccountOf({ account: 'LT-A', followers: ['LT-B', 'LT-C'] }, 'LT-A', 'LT-C,LT-B', true);
    expect(both).toEqual({ account: 'LT-A', followers: ['LT-B', 'LT-C'] });
    expect(accountWriteProblem(both, ['LT-A', 'LT-B', 'LT-C'], 'LT-C')).toBeNull();
    expect(accountWriteProblem(both, ['LT-A', 'LT-B'], 'LT-C')).toMatch(/nevidí účet LT-C/);
    // Jen env (instalátor followery nepotvrdil) → žádní followeři; rozpor → problém followerů, leader zapisuje dál.
    const envOnly = installedAccountOf({ account: 'LT-A' }, 'LT-A', 'LT-B', true);
    expect(envOnly).toMatchObject({ account: 'LT-A', followers: [], followersProblem: expect.stringMatching(/jiné followery/) });
    expect(accountWriteProblem(envOnly, ['LT-A', 'LT-B'])).toBeNull();
    expect(accountWriteProblem(envOnly, ['LT-A', 'LT-B'], 'LT-B')).toMatch(/jiné followery/);
    expect(installedAccountOf({ account: 'LT-A', followers: ['LT-B'] }, null, null, true)).toEqual({ account: 'LT-A', followers: ['LT-B'] });
    expect(installedAccountOf({ account: 'LT-A', followers: ['LT-B'] }, 'LT-A', 'LT-C', true)).toMatchObject({ followers: [], followersProblem: expect.any(String) });
    expect(installedAccountOf({ account: 'LT-A', followers: ['LT-A'] }, 'LT-A', null, true)).toMatchObject({ followers: [], followersProblem: expect.any(String) });
    expect(installedAccountOf({ account: 'LT-A', followers: 'LT-B' }, 'LT-A', null, true)).toMatchObject({ followersProblem: expect.any(String) });
    // Režim se souhlasem (bez konfigurace): followeři z lucid.env.
    expect(installedAccountOf(null, 'LT-A', 'LT-B LT-C')).toEqual({ account: 'LT-A', followers: ['LT-B', 'LT-C'] });
    expect(installedAccountOf(null, 'LT-A', 'LT-B,LT-B')).toMatchObject({ followers: [], followersProblem: expect.any(String) });
  });
  it('lucid.env s čárkou v seznamu followerů je platný', () => {
    expect(envValue('LUCID_ACCOUNT=LT-A\nLUCID_FOLLOWERS="LT-B,LT-C"', 'LUCID_FOLLOWERS')).toBe('LT-B,LT-C');
    expect(envValue('LUCID_FOLLOWERS=LT-B,LT-C', 'LUCID_FOLLOWERS')).toBe('LT-B,LT-C');
  });
  it('bez konfigurace platí lucid.env; žádný zdroj nebo rozpor = nic nezapisovat', () => {
    expect(accountWriteProblem(installedAccountOf(null, 'LT-A'), ['LT-A'])).toBeNull();
    expect(accountWriteProblem(installedAccountOf(null, null), ['LT-A'])).toMatch(/nejde zjistit/);
    expect(accountWriteProblem(installedAccountOf({ account: 'LT-A' }, 'LT-B'), ['LT-A'])).toMatch(/jiný účet/);
  });
});

describe('plán instalace (Codex 3. kolo P2)', () => {
  const commit = 'a'.repeat(40);
  const base = { system: 'LucidTrading', user: 'u', account: 'LT-A', commit };
  const previous = { version: 1, system: 'LucidTrading', user: 'u', account: 'LT-A', maxQuantity: 1, requireStop: true, features: { pendingAdd: true }, installedCommit: 'b'.repeat(40) };
  it('bez voleb převezme předchozí strop a funkce (nepřepíše strop 1 na 3); změna kódu není změna rizika', () => {
    const plan = planInstallConfig({ ...base, previousRaw: previous, options: {} });
    expect(plan).toMatchObject({ ok: true, riskChanged: false, config: { maxQuantity: 1, features: { pendingAdd: true } } });
    expect(plan.ok && plan.changes.join()).toMatch(/kód/);
  });
  it('výslovná změna stropu nebo funkcí = změna rizika; none vypne vše; neznámá funkce = chyba před předáním', () => {
    expect(planInstallConfig({ ...base, previousRaw: previous, options: { maxQuantity: '2' } })).toMatchObject({ ok: true, riskChanged: true });
    expect(planInstallConfig({ ...base, previousRaw: previous, options: { features: 'none' } })).toMatchObject({ ok: true, riskChanged: true, config: { features: { pendingAdd: false } } });
    expect(planInstallConfig({ ...base, previousRaw: previous, options: { features: 'turbo' } })).toMatchObject({ ok: false });
    expect(planInstallConfig({ ...base, previousRaw: previous, options: { maxQuantity: '0' } })).toMatchObject({ ok: false });
  });
  it('první instalace a neplatná předchozí = výchozí hodnoty a změna rizika; jiný účet = změna rizika', () => {
    expect(planInstallConfig({ ...base, previousRaw: null, options: {} })).toMatchObject({ ok: true, riskChanged: true, config: { maxQuantity: 3, requireStop: true } });
    expect(planInstallConfig({ ...base, previousRaw: { version: 9 }, options: {} })).toMatchObject({ ok: true, riskChanged: true, config: { maxQuantity: 3 } });
    expect(planInstallConfig({ ...base, account: 'LT-B', previousRaw: previous, options: {} })).toMatchObject({ ok: true, riskChanged: true });
  });
});

describe('nouzové zastavení po 3. kole Codexe (P1-4, P1-5 zbytek, critic P3)', () => {
  const dir = () => { const d = mkdtempSync(join(tmpdir(), 'halt-')); mkdirSync(join(d, 'state')); return join(d, 'state'); };
  it('opožděné „off“ nezruší novější „on“: vypnout jde jen viděnou generaci', () => {
    const d = dir(); const file = join(d, 'trading-halt-x.json');
    const first = changeTradingHalt(file, { on: true, by: 'a', now: 1_000 });
    const seen = readTradingHalt(file, nodeReadFile).generation;
    expect(seen).toBe(first.generation);
    changeTradingHalt(file, { on: true, by: 'b', now: 2_000 }); // novější zastavení
    expect(() => changeTradingHalt(file, { on: false, expectGeneration: seen, by: 'mac', now: 3_000 })).toThrow(/mezitím změnil/);
    expect(readTradingHalt(file, nodeReadFile).halted).toBe(true);
    expect(() => changeTradingHalt(file, { on: false, by: 'mac', now: 3_000 })).toThrow(/generaci/);
    const now = readTradingHalt(file, nodeReadFile).generation;
    changeTradingHalt(file, { on: false, expectGeneration: now, by: 'mac', now: 4_000 });
    expect(readTradingHalt(file, nodeReadFile).halted).toBe(false);
  });
  it('nainstalovaná služba: chybějící záznam = zastaveno i po restartu (bez paměti procesu)', () => {
    const d = dir(); const file = join(d, 'trading-halt-x.json');
    expect(readTradingHalt(file, nodeReadFile, { requireRecord: true })).toMatchObject({ halted: true, reason: expect.stringMatching(/chybí/) });
    expect(readTradingHalt(file, nodeReadFile)).toMatchObject({ halted: false, generation: 0 });
  });
  it('složka stavu jako odkaz s platným „off“ v cíli = zastaveno (složka se ověřuje vždy)', () => {
    const root = mkdtempSync(join(tmpdir(), 'halt-link-'));
    mkdirSync(join(root, 'real'));
    writeFileSync(join(root, 'real', 'trading-halt-x.json'), JSON.stringify({ version: 1, halted: false, generation: 5, at: 1, by: 'x' }));
    symlinkSync(join(root, 'real'), join(root, 'state'));
    expect(readTradingHalt(join(root, 'state', 'trading-halt-x.json'), nodeReadFile).halted).toBe(true);
  });
  it('zámek zastavení bez čekání naslepo: držený zámek = chyba po limitu, ne zaseknutí', () => {
    const d = dir(); const file = join(d, 'trading-halt-x.json');
    const held = openSync(`${file}.flock`, constants.O_RDWR | constants.O_CREAT | 0x20 | constants.O_NONBLOCK, 0o600);
    try {
      const started = Date.now();
      expect(() => withHaltLock(file, () => 1, 100)).toThrow(/drží jiný proces/);
      expect(Date.now() - started).toBeLessThan(1_000);
    } finally { closeSync(held); }
    expect(withHaltLock(file, () => 2, 100)).toBe(2);
  });
  it('otisk instance v hello neprozradí jméno uživatele', () => {
    const key = Buffer.from(JSON.stringify(['LucidTrading', 'tajny-uzivatel'])).toString('base64url');
    expect(haltInstanceTag(key)).toMatch(/^[0-9a-f]{16}$/);
    expect(haltInstanceTag(key)).not.toContain(key);
  });
});

describe('lucid.env jako zsh source (Codex 4. kolo P1-2)', () => {
  it('s export, uvozovkami i bez nich', () => {
    expect(envValue('export LUCID_USER=jan\n', 'LUCID_USER')).toBe('jan');
    expect(envValue('LUCID_USER="jan novak"\n', 'LUCID_USER')).toBe('jan novak');
    expect(envValue("LUCID_ACCOUNT='LT-1'\nLUCID_USER=x", 'LUCID_ACCOUNT')).toBe('LT-1');
    expect(envValue('  LUCID_USER=jan # pozn', 'LUCID_USER')).toBe('jan'); // koncový komentář po mezeře (zsh stejně)
    expect(envValue('XLUCID_USER=jan', 'LUCID_USER')).toBeNull();
    expect(envValue('LUCID_USER=', 'LUCID_USER')).toBeNull();
    expect(envValue('LUCID_USER=a\nLUCID_USER=b', 'LUCID_USER')).toBeNull(); // dvojznačné
  });
});

describe('přísná čtečka lucid.env (Codex 6.–7. kolo)', () => {
  it('jen JMÉNO=hodnota; víc přiřazení, && ; $ nebo opakované jméno = neplatný soubor', () => {
    expect(parseLucidEnv('# komentář LUCID_USER=B\nLUCID_USER=a\nexport LUCID_ACCOUNT="LT-1"\n')).toEqual({ ok: true, values: { LUCID_USER: 'a', LUCID_ACCOUNT: 'LT-1' } });
    for (const bad of ['LUCID_USER=a LUCID_USER=b', 'LUCID_ACCOUNT=A &&LUCID_ACCOUNT=B', 'LUCID_USER=a; x=1', 'LUCID_USER=$HOME', 'LUCID_USER=`id`', 'LUCID_USER=a\nLUCID_USER=b']) {
      expect(parseLucidEnv(bad).ok, bad).toBe(false);
    }
    expect(envValue('LUCID_ACCOUNT=A &&LUCID_ACCOUNT=B', 'LUCID_ACCOUNT')).toBeNull();
    const installed = installedAccountOf({ account: 'LT-A' }, { ambiguous: true });
    expect(accountWriteProblem(installed, ['LT-A'])).toMatch(/neplatný/);
  });
});
