import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { installedCodeProblem, parseTradingConfig, tradingProblem } from '../services/rithmic/tradingConfig';
import { effectiveHalt, nextHaltRecord, nodeReadFile, readTradingHalt, writeTradingHalt } from '../services/rithmic/tradingHalt';

const who = { system: 'LucidTrading', user: 'LT-u' };
const good = { version: 1, system: 'LucidTrading', user: 'LT-u', account: 'LFE-1', maxQuantity: 3, installedCommit: 'abc1234000000000000000000000000000000000' };

describe('konfigurace stále připraveného obchodu (místo souhlasu)', () => {
  it('platná: výchozí SL povinný, všechny neověřené funkce vypnuté', () => {
    const r = parseTradingConfig(good, who);
    expect(r).toMatchObject({ ok: true, config: { account: 'LFE-1', maxQuantity: 3, requireStop: true, features: { pendingAdd: false, multiPairSwap: false, entrySplit: false, multiEntry: false, bareAdd: false } } });
  });
  it('fail-closed: chybí, jiný systém/uživatel, neplatný strop, rms jen výslovně, neznámá funkce, bez commitu', () => {
    expect(parseTradingConfig(null, who)).toMatchObject({ ok: false, problem: expect.stringMatching(/chybí/) });
    expect(parseTradingConfig({ ...good, system: 'Apex' }, who)).toMatchObject({ ok: false });
    expect(parseTradingConfig({ ...good, user: 'jiný' }, who)).toMatchObject({ ok: false });
    for (const maxQuantity of [undefined, 0, -1, 1.5, '3', 'RMS', 5_000]) expect(parseTradingConfig({ ...good, maxQuantity }, who)).toMatchObject({ ok: false, problem: expect.stringMatching(/strop/) });
    expect(parseTradingConfig({ ...good, maxQuantity: 'rms' }, who)).toMatchObject({ ok: true, config: { maxQuantity: 'rms' } });
    expect(parseTradingConfig({ ...good, features: { turbo: true } }, who)).toMatchObject({ ok: false, problem: expect.stringMatching(/neznámá funkce/) });
    expect(parseTradingConfig({ ...good, features: { multiEntry: 'ano' } }, who)).toMatchObject({ ok: false });
    expect(parseTradingConfig({ ...good, features: [] }, who)).toMatchObject({ ok: false }); // pole není objekt funkcí
    expect(parseTradingConfig({ ...good, features: { toString: true } }, who)).toMatchObject({ ok: false }); // zděděná jména ne
    expect(parseTradingConfig({ ...good, installedCommit: 'abc1234' }, who)).toMatchObject({ ok: false, problem: expect.stringMatching(/commit/) }); // jen plný
    expect(parseTradingConfig({ ...good, requireStop: 'ne' }, who)).toMatchObject({ ok: false });
    expect(parseTradingConfig({ ...good, installedCommit: undefined }, who)).toMatchObject({ ok: false, problem: expect.stringMatching(/commit/) });
  });
  it('přikoupení bez SL/TP jen při výslovně nepovinném SL', () => {
    expect(parseTradingConfig({ ...good, features: { bareAdd: true } }, who)).toMatchObject({ ok: true, config: { features: { bareAdd: false } } });
    expect(parseTradingConfig({ ...good, requireStop: false, features: { bareAdd: true } }, who)).toMatchObject({ ok: true, config: { requireStop: false, features: { bareAdd: true } } });
  });
  it('problém vstupu: zastavení, neplatná konfigurace, žádný / víc / jiný účet', () => {
    const config = parseTradingConfig(good, who);
    expect(tradingProblem({ config, halt: null, accounts: ['LFE-1'] })).toBeNull();
    expect(tradingProblem({ config, halt: 'zastaveno', accounts: ['LFE-1'] })).toBe('zastaveno');
    expect(tradingProblem({ config: parseTradingConfig(null, who), halt: null, accounts: ['LFE-1'] })).toMatch(/chybí/);
    expect(tradingProblem({ config, halt: null, accounts: [] })).toMatch(/žádný účet/);
    // 1. 12. 2026: další účet relace (nově koupený) neblokuje — instance je vázaná jménem.
    expect(tradingProblem({ config, halt: null, accounts: ['LFE-2', 'LFE-1'] })).toBeNull();
    expect(tradingProblem({ config, halt: null, accounts: ['LFE-1', 'LFE-1'] })).toMatch(/víckrát/);
    expect(tradingProblem({ config, halt: null, accounts: ['LFE-9'] })).toMatch(/nevidí účet LFE-1/);
  });
  it('followeři kopírky: jen platný seznam, cíl musí být v instalaci a v relaci', () => {
    expect(parseTradingConfig(good, who)).toMatchObject({ ok: true, config: { followers: [] } });
    const withF = parseTradingConfig({ ...good, followers: ['LFE-2'] }, who);
    expect(withF).toMatchObject({ ok: true, config: { followers: ['LFE-2'] } });
    for (const bad of [['LFE-1'], ['LFE-2', 'LFE-2'], ['A B'], ['A,B'], 'LFE-2', [7], Array.from({ length: 21 }, (_, i) => `F${i}`)]) {
      expect(parseTradingConfig({ ...good, followers: bad }, who)).toMatchObject({ ok: false });
    }
    expect(tradingProblem({ config: withF, halt: null, accounts: ['LFE-1', 'LFE-2'], target: 'LFE-2' })).toBeNull();
    expect(tradingProblem({ config: withF, halt: null, accounts: ['LFE-1'], target: 'LFE-2' })).toMatch(/nevidí účet LFE-2/);
    expect(tradingProblem({ config: withF, halt: null, accounts: ['LFE-1', 'LFE-3'], target: 'LFE-3' })).toMatch(/není v instalaci/);
    expect(tradingProblem({ config: withF, halt: 'stop', accounts: ['LFE-1', 'LFE-2'], target: 'LFE-2' })).toBe('stop');
  });
});

describe('nouzové zastavení (soubor, fail-closed, generace)', () => {
  const dir = () => { const d = mkdtempSync(join(tmpdir(), 'halt-')); return { d, file: join(d, 'trading-halt-x.json') }; };
  it('jen chybějící soubor (ve složce, která existuje) = jede; zápis zastavení a vypnutí zvedá generaci', () => {
    const { file } = dir();
    const start = readTradingHalt(file, nodeReadFile);
    expect(start).toEqual({ halted: false, generation: 0, reason: null });
    const on = nextHaltRecord(start, true, 'cli', 1);
    writeTradingHalt(file, on);
    expect(readTradingHalt(file, nodeReadFile)).toMatchObject({ halted: true, generation: 1 });
    writeTradingHalt(file, nextHaltRecord(readTradingHalt(file, nodeReadFile), false, 'mac', 2));
    expect(readTradingHalt(file, nodeReadFile)).toEqual({ halted: false, generation: 2, reason: null });
  });
  it('symbolický odkaz místo souboru (i na neexistující cíl) = ZASTAVENO', () => {
    const { d, file } = dir();
    symlinkSync(join(d, 'nikde.json'), file);
    expect(readTradingHalt(file, nodeReadFile)).toMatchObject({ halted: true });
  });
  it('poškozený, prázdný, neznámý tvar, nečitelný soubor i chybějící složka = ZASTAVENO', () => {
    const { d, file } = dir();
    for (const content of ['', '{', '{"version":2,"halted":false,"generation":1}', '{"version":1,"halted":"ne","generation":1}', '{"version":1,"halted":false,"generation":0}']) {
      writeFileSync(file, content);
      expect(readTradingHalt(file, nodeReadFile).halted).toBe(true);
    }
    writeFileSync(file, '{"version":1,"halted":false,"generation":3,"at":1,"by":"x"}');
    chmodSync(file, 0o000);
    expect(readTradingHalt(file, nodeReadFile)).toMatchObject({ halted: true, reason: expect.stringMatching(/nejde přečíst/) });
    chmodSync(file, 0o600);
    expect(readTradingHalt(join(d, 'chybí', 'trading-halt-x.json'), nodeReadFile)).toMatchObject({ halted: true, reason: expect.stringMatching(/chybí složka/) });
  });
  it('generace roste i po poškozeném stavu', () => {
    // max(předchozí + 1, čas): po poškození se nevrací na 1 a nesrazí se se starší pamatovanou hodnotou
    expect(nextHaltRecord({ halted: true, generation: -1, reason: 'x' }, false, 'mac', 5_000).generation).toBe(5_000);
    expect(nextHaltRecord({ halted: false, generation: 7, reason: null }, true, 'cli', 5).generation).toBe(8);
    expect(nextHaltRecord({ halted: false, generation: 9_000, reason: null }, true, 'cli', 5_000).generation).toBe(9_001);
  });
});

describe('jen nainstalovaná verze kódu (E)', () => {
  it('stejný commit a čistý strom = smí; jiný commit, neuložené změny nebo neověřitelné = nové vstupy stojí', () => {
    const C = 'abc1234000000000000000000000000000000000';
    expect(installedCodeProblem({ head: C, dirty: '', installedCommit: C })).toBeNull();
    expect(installedCodeProblem({ head: C.slice(0, 7), dirty: '', installedCommit: C })).toMatch(/změnil bez instalace/); // prefix nestačí
    expect(installedCodeProblem({ head: 'f'.repeat(40), dirty: '', installedCommit: C })).toMatch(/změnil bez instalace/);
    expect(installedCodeProblem({ head: C, dirty: ' M package-lock.json\n?? novy.ts\n', installedCommit: C })).toMatch(/neuložené změny \(2 souborů\)/);
    expect(installedCodeProblem({ head: null, dirty: '', installedCommit: C })).toMatch(/nejde ověřit verzi/);
    expect(installedCodeProblem({ head: C, dirty: null, installedCommit: C })).toMatch(/nejde ověřit, že kód/);
    expect(installedCodeProblem({ head: 'x', dirty: 'y', installedCommit: null })).toBeNull();
  });
});

describe('smazaný soubor zastavení po zápisu = zastaveno (paměť generace)', () => {
  it('ENOENT po generaci > 0 = zastaveno; výslovné vypnutí s novější generací jede', () => {
    const running = { halted: false, generation: 0, reason: null };
    expect(effectiveHalt(running, 0)).toEqual({ state: running, maxSeen: 0 });
    const on = { halted: true, generation: 4, reason: 'x' };
    const seen = effectiveHalt(on, 0).maxSeen;
    expect(seen).toBe(4);
    expect(effectiveHalt(running, seen).state).toMatchObject({ halted: true, reason: expect.stringMatching(/zmizel/) });
    expect(effectiveHalt({ halted: false, generation: 5, reason: null }, seen)).toEqual({ state: { halted: false, generation: 5, reason: null }, maxSeen: 5 });
  });
});

describe('všechny účty přihlášení (§26/§27, 1. 12. 2026)', () => {
  it('konfigurace: allAccounts jen true/false, nekombinuje se s followery', async () => {
    const { parseTradingConfig: parse } = await import('../services/rithmic/tradingConfig');
    expect(parse({ ...good, allAccounts: true }, who)).toMatchObject({ ok: true, config: { allAccounts: true, followers: [] } });
    expect(parse(good, who)).toMatchObject({ ok: true, config: { allAccounts: false } });
    expect(parse({ ...good, allAccounts: 'ano' }, who)).toMatchObject({ ok: false });
    expect(parse({ ...good, allAccounts: true, followers: ['LFE-2'] }, who)).toMatchObject({ ok: false, problem: expect.stringMatching(/najednou/) });
  });
  it('vstup: kterýkoli účet relace právě jednou; bez kotvy výchozím účtem (P2-4a); mimo relaci ne', () => {
    const config = parseTradingConfig({ ...good, allAccounts: true }, who);
    expect(tradingProblem({ config, halt: null, accounts: ['LFE-1', 'LFE-2'], target: 'LFE-2' })).toBeNull();
    // Výchozí účet zrušený propkou: ostatní dál.
    expect(tradingProblem({ config, halt: null, accounts: ['LFE-2'], target: 'LFE-2' })).toBeNull();
    expect(tradingProblem({ config, halt: null, accounts: ['LFE-1'], target: 'LFE-3' })).toMatch(/nevidí/);
    expect(tradingProblem({ config, halt: null, accounts: ['LFE-2', 'LFE-2'], target: 'LFE-2' })).toMatch(/víckrát/);
    expect(tradingProblem({ config, halt: 'zastaveno', accounts: ['LFE-1', 'LFE-2'], target: 'LFE-2' })).toBe('zastaveno');
    // Bez allAccounts zůstává seznam z instalace.
    expect(tradingProblem({ config: parseTradingConfig(good, who), halt: null, accounts: ['LFE-1', 'LFE-2'], target: 'LFE-2' })).toMatch(/není v instalaci/);
  });
  it('identita a zápis: všechny účty z konfigurace; starý LUCID_FOLLOWERS nic neblokuje', async () => {
    const { installedAccountOf, accountWriteProblem } = await import('../services/rithmic/tradingConfig');
    const all = installedAccountOf({ ...good, allAccounts: true }, 'LFE-1', null, true);
    expect(all).toEqual({ account: 'LFE-1', followers: [], allAccounts: true });
    expect(accountWriteProblem(all, ['LFE-1', 'LFE-2'], 'LFE-2')).toBeNull();
    expect(accountWriteProblem(all, ['LFE-2'], 'LFE-2')).toBeNull();
    expect(accountWriteProblem(all, ['LFE-1'], 'LFE-2')).toMatch(/nevidí/);
    // Starý řádek LUCID_FOLLOWERS vedle všech účtů nic neblokuje (critic P3-7) — rozhoduje konfigurace.
    const stale = installedAccountOf({ ...good, allAccounts: true }, 'LFE-1', 'LFE-2', true);
    expect(stale).toEqual({ account: 'LFE-1', followers: [], allAccounts: true });
    expect(accountWriteProblem(stale, ['LFE-1', 'LFE-2'], 'LFE-2')).toBeNull();
    expect(installedAccountOf({ ...good, allAccounts: 1 }, 'LFE-1', null, true)).toMatchObject({ followersProblem: expect.stringMatching(/allAccounts/) });
  });
  it('instalátor: --accounts all = změna rizika, followeři pryč; s followery odmítne; bez volby převezme', async () => {
    const { planInstallConfig, describeConfig } = await import('../services/rithmic/tradingConfig');
    const base = { system: 'LucidTrading', user: 'LT-u', account: 'LFE-1', commit: good.installedCommit };
    const on = planInstallConfig({ ...base, previousRaw: { ...good, followers: ['LFE-2'] }, options: { accounts: 'all', followers: 'none' } });
    expect(on).toMatchObject({ ok: true, riskChanged: true, config: { allAccounts: true, followers: [] } });
    expect(on.ok && on.changes.join()).toMatch(/všech účtech přihlášení/);
    expect(on.ok && describeConfig(on.config)).toMatch(/všechny účty přihlášení \(výchozí LFE-1\)/);
    expect(planInstallConfig({ ...base, previousRaw: good, options: { accounts: 'all', followers: 'LFE-2' } })).toMatchObject({ ok: false });
    expect(planInstallConfig({ ...base, previousRaw: good, options: { accounts: 'vse' } })).toMatchObject({ ok: false });
    expect(planInstallConfig({ ...base, previousRaw: { ...good, allAccounts: true }, options: {} })).toMatchObject({ ok: true, riskChanged: false, config: { allAccounts: true } });
    expect(planInstallConfig({ ...base, previousRaw: { ...good, allAccounts: true }, options: { accounts: 'installed' } })).toMatchObject({ ok: true, riskChanged: true, config: { allAccounts: false } });
  });
});
