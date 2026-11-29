import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { installedCodeProblem, parseTradingConfig, tradingProblem } from '../services/rithmic/tradingConfig';
import { nextHaltRecord, nodeReadFile, readTradingHalt, writeTradingHalt } from '../services/rithmic/tradingHalt';

const who = { system: 'LucidTrading', user: 'LT-u' };
const good = { version: 1, system: 'LucidTrading', user: 'LT-u', account: 'LFE-1', maxQuantity: 3, installedCommit: 'abc1234' };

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
    expect(tradingProblem({ config, halt: null, accounts: ['LFE-1', 'LFE-2'] })).toMatch(/2 účtů/);
    expect(tradingProblem({ config, halt: null, accounts: ['LFE-9'] })).toMatch(/LFE-9.*LFE-1/);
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
    expect(nextHaltRecord({ halted: true, generation: -1, reason: 'x' }, false, 'mac', 5).generation).toBe(1);
    expect(nextHaltRecord({ halted: false, generation: 7, reason: null }, true, 'cli', 5).generation).toBe(8);
  });
});

describe('jen nainstalovaná verze kódu (E)', () => {
  it('stejný commit a čistý strom = smí; jiný commit, neuložené změny nebo neověřitelné = nové vstupy stojí', () => {
    expect(installedCodeProblem({ head: 'abc1234def', dirty: '', installedCommit: 'abc1234' })).toBeNull();
    expect(installedCodeProblem({ head: 'fff0000aaa', dirty: '', installedCommit: 'abc1234' })).toMatch(/změnil bez instalace/);
    expect(installedCodeProblem({ head: 'abc1234def', dirty: ' M package-lock.json\n M x.ts\n', installedCommit: 'abc1234' })).toMatch(/neuložené změny \(2 souborů\)/);
    expect(installedCodeProblem({ head: null, dirty: '', installedCommit: 'abc1234' })).toMatch(/nejde ověřit verzi/);
    expect(installedCodeProblem({ head: 'abc1234def', dirty: null, installedCommit: 'abc1234' })).toMatch(/nejde ověřit, že kód/);
    expect(installedCodeProblem({ head: 'x', dirty: 'y', installedCommit: null })).toBeNull();
  });
});
