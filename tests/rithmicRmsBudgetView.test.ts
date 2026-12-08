import { describe, expect, it } from 'vitest';
import { RMS_HISTORY_WEEKS, RMS_SERVICE_WEEKLY_CAP, parseRmsHistory, recordRmsSpend, rmsBudgetView, spendRmsQuery } from '../services/rithmic/rmsQueryBudget';
import { parseRithmicRmsBudget, rithmicRmsBudgetLabel } from '../lib/rithmicRmsBudget';

const T0 = Date.UTC(2026, 11, 2, 10, 0, 0); // středa, týden 2026-11-30
const WEEK = 7 * 86_400_000;

describe('historie a ukazatel rozpočtu dotazů RMS (jen zobrazení)', () => {
  it('počítá dotazy po týdnech a druzích, drží nejvýš 8 týdnů', () => {
    let history: unknown = undefined;
    history = recordRmsSpend(history, T0, 'login');
    history = recordRmsSpend(history, T0, 'limits');
    history = recordRmsSpend(history, T0, 'limits');
    expect(history).toEqual([{ week: '2026-11-30', total: 3, login: 1, limits: 2, accounts: 0 }]);
    history = recordRmsSpend(history, T0 + WEEK, 'accounts');
    expect(parseRmsHistory(history).map((row) => row.week)).toEqual(['2026-11-30', '2026-12-07']);
    for (let i = 2; i < 12; i += 1) history = recordRmsSpend(history, T0 + i * WEEK, 'login');
    expect(parseRmsHistory(history)).toHaveLength(RMS_HISTORY_WEEKS);
  });

  it('nečitelná historie se začne znovu, nic neshodí', () => {
    for (const broken of [null, 'unreadable', {}, [{ week: 'x', total: 1 }]]) {
      expect(recordRmsSpend(broken, T0, 'login')).toEqual([{ week: '2026-11-30', total: 1, login: 1, limits: 0, accounts: 0 }]);
    }
  });

  it('úroveň ukazatele podle rozpočtu; nečitelný rozpočet = unreadable, ne nula', () => {
    const cap = RMS_SERVICE_WEEKLY_CAP;
    const at = (count: number) => rmsBudgetView({ week: '2026-11-30', count }, undefined, T0, cap);
    expect(at(10).level).toBe('ok');
    expect(at(cap * 0.6).level).toBe('warn');
    expect(at(cap * 0.9).level).toBe('low');
    expect(at(cap).level).toBe('exhausted');
    expect(rmsBudgetView('unreadable', undefined, T0, cap)).toMatchObject({ level: 'unreadable', count: null });
    expect(rmsBudgetView(undefined, undefined, T0, cap)).toMatchObject({ level: 'ok', count: 0, resetAt: Date.UTC(2026, 11, 7) });
    // Ukazatel souhlasí s tím, co dovolí `spendRmsQuery` (vyčerpáno = další dotaz neprojde).
    expect(spendRmsQuery({ week: '2026-11-30', count: cap }, T0, cap).allowed).toBe(false);
  });

  it('nese rozpad tohoto týdne a součet minulého', () => {
    let history: unknown = recordRmsSpend(undefined, T0 - WEEK, 'limits');
    history = recordRmsSpend(history, T0, 'login');
    const view = rmsBudgetView({ week: '2026-11-30', count: 1 }, history, T0, 400);
    expect(view.week).toEqual({ login: 1, limits: 0, accounts: 0 });
    expect(view.lastWeek).toBe(1);
  });

  it('appka přijme jen platný tvar a popíše stav', () => {
    expect(parseRithmicRmsBudget(null)).toBeNull();
    expect(parseRithmicRmsBudget({ level: 'nesmysl', cap: 400, resetAt: 1 })).toBeNull();
    const view = rmsBudgetView({ week: '2026-11-30', count: 380 }, undefined, T0, 400);
    const parsed = parseRithmicRmsBudget(JSON.parse(JSON.stringify(view)))!;
    expect(parsed).toMatchObject({ level: 'low', count: 380, cap: 400 });
    const label = rithmicRmsBudgetLabel(parsed, T0);
    expect(label.text).toBe('Dotazy RMS 380/400');
    expect(label.tone).toBe('red');
    expect(rithmicRmsBudgetLabel({ ...parsed, level: 'exhausted', count: 400 }, T0).detail).toMatch(/nejde zapnout/);
    expect(rithmicRmsBudgetLabel({ ...parsed, level: 'ok', count: 5 }, T0).tone).toBe('ok');
  });
});

import { RMS_LIMITS_BEFORE_OPEN_MIN, RMS_LIMITS_MAX_AGE_MS, RMS_LIMITS_REFRESH_MS, rmsLimitsExpiringSoon, rmsLimitsReadNames } from '../services/rithmic/rmsQueryBudget';
import { chicagoToUtcMs, historyPauseDeadline } from '../services/rithmic/cmeBreak';
import { rmsReconnectHoldMs } from '../services/rithmic/rmsQueryBudget';

describe('méně čtení limitů RMS (5. 12. 2026)', () => {
  const names = ['DEF', 'F1', 'F2', 'OTHER'];
  const base = { names, first: 'DEF', groupMembers: new Set(['DEF', 'F1']), wanted: (name: string) => name === 'F2' };
  const closed = (ms: number) => historyPauseDeadline(ms, RMS_LIMITS_BEFORE_OPEN_MIN) !== null;

  it('otevřený trh: výchozí účet, skupina a vyžádané; zavřený jen vyžádané', () => {
    expect(rmsLimitsReadNames({ ...base, marketClosed: false })).toEqual(['DEF', 'F1', 'F2']);
    expect(rmsLimitsReadNames({ ...base, marketClosed: true })).toEqual(['F2']);
  });

  it('zavřený trh podle Chicaga: víkend ano, 30 min před otevřením už ne (i v týdnu změny času)', () => {
    expect(closed(chicagoToUtcMs(2026, 12, 4, 16, 0))).toBe(true); // pátek 16:00 CT
    expect(closed(chicagoToUtcMs(2026, 12, 5, 12, 0))).toBe(true); // sobota
    expect(closed(chicagoToUtcMs(2026, 12, 6, 16, 29))).toBe(true); // neděle 16:29
    expect(closed(chicagoToUtcMs(2026, 12, 6, 16, 30))).toBe(false); // neděle 16:30 = čte se před otevřením
    expect(closed(chicagoToUtcMs(2026, 12, 7, 10, 0))).toBe(false); // pondělí v obchodu
    expect(closed(chicagoToUtcMs(2026, 3, 8, 16, 30))).toBe(false); // neděle změny času v USA
    expect(closed(chicagoToUtcMs(2026, 3, 8, 16, 0))).toBe(true);
  });

  it('brána zapnutí: poslední hodinu platnosti limitů čeká na nové čtení (to je v tu chvíli splatné)', () => {
    const at = Date.UTC(2026, 11, 7, 15);
    expect(rmsLimitsExpiringSoon(null, at)).toBe(true);
    expect(rmsLimitsExpiringSoon(at - (5 * 3_600_000 + 59 * 60_000), at)).toBe(false);
    expect(rmsLimitsExpiringSoon(at - 6 * 3_600_000, at)).toBe(true);
    // Hranice brány = pojistné čtení (6 h): brána nikdy nečeká na čtení, které by ještě nebylo na řadě.
    expect(RMS_LIMITS_MAX_AGE_MS - 3_600_000).toBe(RMS_LIMITS_REFRESH_MS);
  });
});

describe('zapojení ukazatele ve službě (jen zobrazení)', () => {
  it('historie a posluchač nikdy neshodí utracení dotazu; služba jen pro čtení ukazatel neposílá', async () => {
    const { readFileSync } = await import('node:fs');
    const server = readFileSync(new URL('../scripts/rithmic/devTradeServer.ts', import.meta.url), 'utf8');
    const note = server.slice(server.indexOf('const noteBudgetSpend'), server.indexOf('/** Zapíše jeden dotaz do trvalého rozpočtu'));
    expect(note).toMatch(/try \{[\s\S]*budgetListener\?\.\(\);\n {4}\} catch/);
    // Historie se píše až PO úspěšném zápisu rozpočtu (rozpočet je jediný zdroj pravdy).
    const spend = server.slice(server.indexOf('const spendBudget = '), server.indexOf('// Každé přihlášení k příkazům posílá'));
    expect(spend.indexOf('renameSync(`${budgetFile}.tmp`, budgetFile)')).toBeLessThan(spend.indexOf('noteBudgetSpend(kind)'));
    expect(server).toContain("...(READ_ONLY ? {} : { rmsBudget: budgetViewNow() })");
    expect(server).toMatch(/const publishBudget = \(\): void => \{\n[^\n]*\n {4}if \(READ_ONLY\) return;/);
  });
});

describe('zapojení úspor čtení ve službě (oponentura 5. 12., 2. kolo)', () => {
  it('filtr oznámení před signálem, ruční režim žádá limity, brána zapnutí až za chybějícími limity, test systém bez omezení', async () => {
    const { readFileSync } = await import('node:fs');
    const server = readFileSync(new URL('../scripts/rithmic/devTradeServer.ts', import.meta.url), 'utf8');
    expect(server.indexOf('if (!rmsSignalAffectsLimits(updateType)) return;')).toBeGreaterThan(0);
    expect(server.indexOf('if (!rmsSignalAffectsLimits(updateType)) return;')).toBeLessThan(server.indexOf('if (name) accountSignals.set(name, Date.now());'));
    expect(server).toContain('const effectiveLimits = () => { const name = defaultName(); if (name) wantLimits(name); return limitsFor(name); };');
    const busy = server.slice(server.indexOf('accountBusy: (name) => {'));
    expect(busy.indexOf('if (ALL_ACCOUNTS && !limitsFor(name))')).toBeLessThan(busy.indexOf('if (ALL_ACCOUNTS && limitsExpiringSoon(name))'));
    expect(server).toContain('const marketClosed = !IS_TEST_SYSTEM && historyPauseDeadline(Date.now(), RMS_LIMITS_BEFORE_OPEN_MIN) !== null;');
  });
});

describe('služba se dá přeložit (5. 12. 2026: dvojí `historyFile` po sloučení shodilo start služby)', () => {
  it('devTradeServer.ts projde překladem esbuild (scripts/ nejsou v tsconfig)', async () => {
    const { transformSync } = await import('esbuild');
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../scripts/rithmic/devTradeServer.ts', import.meta.url), 'utf8');
    expect(() => transformSync(source, { loader: 'ts', format: 'esm', target: 'node20' })).not.toThrow();
  });
});

describe('odklad obnovy spojení (6. 12. 2026)', () => {
  const now = Date.parse('2026-12-05T08:00:00Z');
  const closed = now + 3_600_000;
  const base = { now, quiet: true, clients: 0, marketReopenAt: closed as number | null, budgetExhausted: false };
  it('bez klidu se přihlašuje hned', () => {
    expect(rmsReconnectHoldMs({ ...base, quiet: false })).toBeNull();
    expect(rmsReconnectHoldMs({ ...base, quiet: false, budgetExhausted: true })).toBeNull();
  });
  it('zavřený trh bez appky čeká do 30 min před otevřením', () => {
    expect(rmsReconnectHoldMs(base)).toBe(3_600_000);
  });
  it('otevřená appka v zavřeném trhu = hned; s vyčerpaným stropem dál čeká (přihlášení by neprošlo)', () => {
    expect(rmsReconnectHoldMs({ ...base, clients: 1 })).toBeNull();
    expect(rmsReconnectHoldMs({ ...base, clients: 1, budgetExhausted: true })).toBe(3_600_000);
  });
  it('otevřený trh = hned, i s vyčerpaným stropem (zastavení s incidentem jako dřív)', () => {
    expect(rmsReconnectHoldMs({ ...base, marketReopenAt: null })).toBeNull();
    expect(rmsReconnectHoldMs({ ...base, marketReopenAt: null, budgetExhausted: true })).toBeNull();
    expect(rmsReconnectHoldMs({ ...base, marketReopenAt: now })).toBeNull();
  });
  it('se skutečným kalendářem CME: sobota čeká do neděle 16:30 CT, úterý v poledne ne', () => {
    const sat = Date.parse('2026-12-05T18:00:00Z');
    const reopen = historyPauseDeadline(sat, RMS_LIMITS_BEFORE_OPEN_MIN);
    expect(reopen).toBe(chicagoToUtcMs(2026, 12, 6, 16, 30));
    expect(rmsReconnectHoldMs({ ...base, now: sat, marketReopenAt: reopen })).toBe(reopen! - sat);
    const tue = Date.parse('2026-12-08T18:00:00Z');
    expect(rmsReconnectHoldMs({ ...base, now: tue, marketReopenAt: historyPauseDeadline(tue, RMS_LIMITS_BEFORE_OPEN_MIN) })).toBeNull();
  });
  it('služba odklad zapojuje a appka ho ukončuje (zdroj)', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../scripts/rithmic/devTradeServer.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/reconnectHold: \(\) => reconnectHoldNow\(\)/);
    expect(src).toMatch(/clients\.add\(socket\);[\s\S]{0,200}broker\.wake\?\.\(\)/);
    // Klid se posuzuje ze stavu ZA SPOJENÍ (za výpadku je canRestart vždy false — critic 6. 12., nález 1).
    expect(src).toMatch(/if \(broker\.isConnected\(\)\) quietWhileConnected = /);
  });
});
