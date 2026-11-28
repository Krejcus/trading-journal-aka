import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HISTORY_FILE_MAX_AGE_MS, historyFileContent, historyRetryDelayMs, parseHistoryFile } from '../services/rithmic/historyCache';

const NOW = Date.UTC(2026, 10, 28, 17, 0);
const bar = (time: number, close = 100) => ({ time, open: close, high: close + 1, low: close - 1, close, volume: 3 });

describe('historie svíček služby — opakování a disk (jen zobrazení)', () => {
  it('odstup dalšího pokusu roste: 5, 10, 20, pak nejvýš 30 min', () => {
    expect([1, 2, 3, 4, 9].map((n) => historyRetryDelayMs(n) / 60_000)).toEqual([5, 10, 20, 30, 30]);
  });

  it('uložené svíčky platí jen pro stejný kontrakt a nejvýš 10 dní; seřazené, bez duplicit a vadných řádků', () => {
    const raw = JSON.parse(historyFileContent('MNQZ6', [bar(180), bar(60), bar(120), bar(60, 101)], NOW - 1_000));
    raw.bars.push({ time: 'x' }, null);
    expect(parseHistoryFile(raw, 'MNQZ6', NOW).map((b) => [b.time, b.close])).toEqual([[60, 101], [120, 100], [180, 100]]);
    expect(parseHistoryFile(raw, 'MNQH7', NOW)).toEqual([]);
    expect(parseHistoryFile({ ...raw, savedAt: NOW - HISTORY_FILE_MAX_AGE_MS - 1 }, 'MNQZ6', NOW)).toEqual([]);
    expect(parseHistoryFile({ ...raw, savedAt: NOW + 3_600_000 }, 'MNQZ6', NOW)).toEqual([]);
    expect(parseHistoryFile({ ...raw, version: 2 }, 'MNQZ6', NOW)).toEqual([]);
    expect(parseHistoryFile('nesmysl', 'MNQZ6', NOW)).toEqual([]);
  });
});

describe('historie svíček služby — zapojení', () => {
  const server = readFileSync('scripts/rithmic/devTradeServer.ts', 'utf8');
  it('selhání naplánuje další pokus samo, výslovné odmítnutí spojení nezavírá, úspěch se uloží na disk', () => {
    expect(server).toContain('historyRetryAt = Date.now() + delay;');
    expect(server).toContain('scheduleHistoryRetry();');
    expect(server).toContain("const rejected = error instanceof RithmicRequestError && error.outcome === 'rejected';");
    expect(server).toContain("if (!rejected) ticker.closePlant('history');");
    expect(server).toContain('saveHistoryFile(historyCache.bars);');
    // Dřívější chyba: čas pokusu posunutý do budoucna blokoval načtení po obnově spojení.
    expect(server).not.toContain('at: Date.now() + 4 * 60_000');
    expect(server).toContain('if ((historyCache.at === 0 || historyFailures > 0) && Date.now() >= historyRetryAt) {');
    // Obnova spojení lhůtu po selhání nenuluje (jinak přihlašování ve smyčce po každém vypršení).
    const restored = server.indexOf("console.log('[historie] obnovena');");
    expect(server.slice(restored, restored + 900)).not.toContain('historyRetryAt = 0');
  });
  it('svíčky z disku se načtou při startu dřív, než se stránka připojí', () => {
    const load = server.indexOf('const stored = parseHistoryFile(');
    expect(load).toBeGreaterThan(0);
    expect(load).toBeLessThan(server.indexOf("await ticker.connect(['history']);"));
    expect(load).toBeGreaterThan(server.indexOf('CONTRACT = front;'));
  });
  it('přihlášení cen a historie má trvalé hodinové okno: start, obnova i historie při startu (žádná smyčka po restartu)', () => {
    expect(server).toContain('const PLANT_LOGINS_PER_HOUR = 24;');
    const startLogin = server.indexOf("if (!plantLoginAllowed('ticker')) throw new Error(");
    expect(startLogin).toBeGreaterThan(0);
    expect(startLogin).toBeLessThan(server.indexOf("await ticker.connect(['ticker']);"));
    const restore = server.indexOf("if (!plantLoginAllowed(plant)) throw new Error('hodinový strop přihlášení');");
    expect(restore).toBeGreaterThan(0);
    expect(server.indexOf('await ticker.connect([plant]);', restore)).toBeGreaterThan(restore);
    expect(server).toContain("if (!plantLoginAllowed('history')) throw new Error('hodinový strop přihlášení');");
    // Okno je trvalé (soubor) a nečitelný záznam = plné okno.
    expect(server).toContain('login-window-plants-${instanceKey}.json');
    expect(server).toContain('plantLogins = Array.from({ length: PLANT_LOGINS_PER_HOUR }, () => Date.now()); }');
  });
});
