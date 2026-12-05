import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  RMS_DEFAULT_ACCOUNT_RESERVE, RMS_LIMITS_MAX_AGE_MS, RMS_LIMITS_RECONNECT_MIN_MS, RMS_LIMITS_REFRESH_MS, RMS_LIMITS_SIGNAL_MIN_MS, RMS_LIMITS_RETRY_MS, RMS_QUERY_WEEKLY_CAP,
  RMS_LOGINS_PER_HOUR_CAP, RMS_READ_ONLY_WEEKLY_CAP, RMS_SERVICE_WEEKLY_CAP, peekRmsBudget, rmsBudgetBlockText, rmsBudgetWeek, rmsLimitsReadDue, rmsLoginAllowed, rmsSignalAffectsLimits, spendRmsQuery,
} from '../services/rithmic/rmsQueryBudget';

// 18. 11. 2026 v 1:40 Rithmic vypnul uživatele: služba četla limity účtu každých 5 s a vyčerpala tvrdý limit
// 2000 dotazů „Get Accounts". Tyto testy hlídají, že se čtení ve smyčce nevrátí.
const T0 = Date.UTC(2026, 10, 18, 10, 0, 0); // středa

describe('rozpočet dotazů na limity účtu (RMS)', () => {
  it('týden začíná pondělím UTC', () => {
    expect(rmsBudgetWeek(T0)).toBe('2026-11-16');
    expect(rmsBudgetWeek(Date.UTC(2026, 10, 22, 23, 59))).toBe('2026-11-16'); // neděle
    expect(rmsBudgetWeek(Date.UTC(2026, 10, 23, 0, 0))).toBe('2026-11-23'); // pondělí
  });

  it('počítá dotazy, po vyčerpání stropu už nedovolí další a nový týden začíná od nuly', () => {
    let state: unknown = undefined;
    for (let i = 0; i < RMS_QUERY_WEEKLY_CAP; i += 1) {
      const spent = spendRmsQuery(state, T0);
      expect(spent.allowed).toBe(true);
      state = spent.state;
    }
    expect(state).toEqual({ week: '2026-11-16', count: RMS_QUERY_WEEKLY_CAP });
    expect(spendRmsQuery(state, T0)).toEqual({ allowed: false, state: { week: '2026-11-16', count: RMS_QUERY_WEEKLY_CAP } });
    expect(spendRmsQuery(state, T0 + 7 * 86_400_000)).toEqual({ allowed: true, state: { week: '2026-11-23', count: 1 } });
  });

  it('nečitelný záznam se bere jako vyčerpaný, ne jako nula', () => {
    for (const broken of [null, '', 'unreadable', { week: 5, count: 1 }, { week: 'nesmysl', count: 1 }, { week: '2026-11-16', count: -1 }, { week: '2026-11-16', count: 1.5 }, []]) {
      expect(spendRmsQuery(broken, T0).allowed).toBe(false);
    }
  });

  it('záznam z budoucího týdne (posunuté hodiny) rozpočet nenuluje', () => {
    expect(spendRmsQuery({ week: '2026-11-23', count: RMS_QUERY_WEEKLY_CAP }, T0).allowed).toBe(false);
  });

  it('hodinový strop přihlášení: kmitající spojení se po něm už nepřihlásí, po hodině zase ano', () => {
    let recent: number[] = [];
    for (let i = 0; i < RMS_LOGINS_PER_HOUR_CAP; i += 1) {
      const next = rmsLoginAllowed(recent, T0 + i * 3_000);
      expect(next.allowed).toBe(true);
      recent = next.recent;
    }
    expect(rmsLoginAllowed(recent, T0 + 120_000).allowed).toBe(false);
    expect(rmsLoginAllowed(recent, T0 + 3_600_000 + RMS_LOGINS_PER_HOUR_CAP * 3_000).allowed).toBe(true);
    // I při stropu za hodinu zůstává denní součet přihlášení pod tvrdým limitem.
    expect(RMS_LOGINS_PER_HOUR_CAP * 24).toBeLessThan(2000);
  });

  it('týdenní strop je hluboko pod tvrdým limitem Rithmicu (2000) i při pěti restartech týdně', () => {
    expect(RMS_QUERY_WEEKLY_CAP * 4).toBeLessThanOrEqual(2000);
  });

  it('čte se poprvé hned, bez oznámení změny pak jen pojistně za 6 hodin; neúspěch se opakuje nejdřív za 5 minut', () => {
    expect(rmsLimitsReadDue({ now: T0, lastAttemptAt: null, lastOk: false, epochChanged: true })).toBe(true);
    expect(rmsLimitsReadDue({ now: T0 + 5_000, lastAttemptAt: T0, lastOk: true, epochChanged: false })).toBe(false);
    expect(rmsLimitsReadDue({ now: T0 + RMS_LIMITS_REFRESH_MS - 1, lastAttemptAt: T0, lastOk: true, epochChanged: false })).toBe(false);
    expect(rmsLimitsReadDue({ now: T0 + RMS_LIMITS_REFRESH_MS, lastAttemptAt: T0, lastOk: true, epochChanged: false })).toBe(true);
    expect(rmsLimitsReadDue({ now: T0 + RMS_LIMITS_RETRY_MS - 1, lastAttemptAt: T0, lastOk: false, epochChanged: false })).toBe(false);
    expect(rmsLimitsReadDue({ now: T0 + RMS_LIMITS_RETRY_MS, lastAttemptAt: T0, lastOk: false, epochChanged: false })).toBe(true);
  });

  it('oznámení změny účtu od Rithmicu (šablona 358) spustí nové čtení — série oznámení nejvýš jedno za 10 minut', () => {
    // Oznámení starší než poslední čtení nic nespustí.
    expect(rmsLimitsReadDue({ now: T0 + 10 * 60_000, lastAttemptAt: T0, lastOk: true, epochChanged: false, signalAt: T0 - 1 })).toBe(false);
    // Oznámení po posledním čtení: číst, jakmile od čtení uplynulo 10 minut.
    expect(rmsLimitsReadDue({ now: T0 + RMS_LIMITS_RECONNECT_MIN_MS, lastAttemptAt: T0, lastOk: true, epochChanged: false, signalAt: T0 + 10_000 })).toBe(false);
    expect(rmsLimitsReadDue({ now: T0 + RMS_LIMITS_SIGNAL_MIN_MS, lastAttemptAt: T0, lastOk: true, epochChanged: false, signalAt: T0 + 10_000 })).toBe(true);
    // Oznámení každou sekundu po celou hodinu = nejvýš 6 čtení (a týdenní strop to zastaví dřív).
    let at: number | null = T0;
    let sent = 0;
    for (let now = T0; now < T0 + 3_600_000; now += 1_000) {
      if (rmsLimitsReadDue({ now, lastAttemptAt: at, lastOk: true, epochChanged: false, signalAt: now })) { sent += 1; at = now; }
    }
    expect(sent).toBeLessThanOrEqual(6);
  });

  it('oznámení o příkazu (vstup se SL/TP) limity nečte; prázdný nebo neznámý typ ano', () => {
    expect(rmsSignalAffectsLimits('enter_bracket_order')).toBe(false);
    expect(rmsSignalAffectsLimits('UPDATE_EXIT_POSITION_STATUS')).toBe(false);
    // Jen přesné změřené typy: podobně znějící změna limitu se čte (oponentura 5. 12.).
    expect(rmsSignalAffectsLimits('max_position_change')).toBe(true);
    expect(rmsSignalAffectsLimits('om_process_set_acct_code_rms_settings')).toBe(true);
    expect(rmsSignalAffectsLimits('')).toBe(true);
    expect(rmsSignalAffectsLimits(undefined)).toBe(true);
    expect(rmsSignalAffectsLimits('auto_liq_threshold')).toBe(true);
  });

  it('nové přihlášení čte brzy, ale kmitající spojení nejvýš jednou za minutu', () => {
    expect(rmsLimitsReadDue({ now: T0 + 2_000, lastAttemptAt: T0, lastOk: true, epochChanged: true })).toBe(false);
    expect(rmsLimitsReadDue({ now: T0 + RMS_LIMITS_RECONNECT_MIN_MS, lastAttemptAt: T0, lastOk: true, epochChanged: true })).toBe(true);
  });

  it('za den běhu bez výpadku a bez změn účtu odejde nejvýš 5 dotazů (dřív 17 280)', () => {
    let at: number | null = null;
    let sent = 0;
    for (let now = T0; now < T0 + 86_400_000; now += 15_000) {
      if (rmsLimitsReadDue({ now, lastAttemptAt: at, lastOk: true, epochChanged: false })) { sent += 1; at = now; }
    }
    expect(sent).toBeLessThanOrEqual(5);
  });

  it('limity platí déle než rozestup čtení, takže mezi čteními nezestárnou', () => {
    expect(RMS_LIMITS_MAX_AGE_MS).toBeGreaterThan(RMS_LIMITS_REFRESH_MS);
  });

  it('spouštěč: žádné čtení limitů ve smyčce, pokus se počítá před dotazem a strop je trvalý', () => {
    const server = readFileSync(new URL('../scripts/rithmic/devTradeServer.ts', import.meta.url), 'utf8');
    expect(server).not.toMatch(/setInterval\(\(\) => void refreshLimits\(\), 5_000\)/);
    // Po účtech (§27 bod 10): oznámení změny účtu čte jen výchozí účet a jen jeho vlastní oznámení.
    expect(server).toContain('if (!rmsLimitsReadDue({ now: Date.now(), lastAttemptAt: slot.attemptAt, lastOk: slot.attemptOk, epochChanged: epochNow !== slot.attemptEpoch, signalAt: isDefault ? accountSignals.get(name) ?? null : null })) return;');
    // Odběr změn účtu je napojený: oznámení od Rithmicu jen nastaví příznak u SVÉHO účtu, dotaz hlídá rozestup a rozpočet.
    expect(server).toContain('if (name) accountSignals.set(name, Date.now());');
    // Pořadí: rozestup → zápis pokusu → rozpočet (ostatní účty s rezervou) → teprve pak dotaz na Rithmic.
    const due = server.indexOf('if (!rmsLimitsReadDue(');
    const mark = server.indexOf('slot.attemptAt = Date.now();');
    const budget = server.indexOf("if (!spendBudget('limits', limitsReserve(isDefault))) return;");
    const query = server.indexOf('await broker.readQuantityLimits(account, product)');
    expect(due).toBeGreaterThan(0);
    expect(mark).toBeGreaterThan(due);
    expect(budget).toBeGreaterThan(mark);
    expect(query).toBeGreaterThan(budget);
    expect(server.match(/readQuantityLimits\(/g)?.length).toBe(1);
    expect(server).toContain('Date.now() - slot.rmsAt < RMS_LIMITS_MAX_AGE_MS ? slot.rms : null');
    // Výjimka při čtení nemaže poslední známé limity (doběhnou do stáří).
    expect(server).not.toMatch(/catch \{ rms = null; \}/);
    // Přihlášení jde do téhož rozpočtu a záznam leží mimo worktree.
    expect(server).toMatch(/createRithmicBroker\(\{\n    loginAllowed,/);
    expect(server).toMatch(/join\(userInfo\(\)\.homedir, 'Library', 'Application Support', 'AlphaTrade', 'rithmic', 'rms-query-budget-'/);
  });
});

// 3. 12. 2026: stálá služba se 7 účty vyčerpala strop čtení (300) ve středu → limity účtů skupin se nenačetly a
// kopírka nešla zapnout; brána hlásila „zkus za chvíli“ a log mlčel.
describe('stropy režimů a nahlédnutí do rozpočtu (3. 12. 2026)', () => {
  const OTHER = 60; // OTHER_ACCOUNTS_RESERVE ve službě
  const week = rmsBudgetWeek(T0);

  it('čtení ≤ služba < ruční režim (rozdíl = rezerva ručního zavírání); i nejvyšší strop ×4 se vejde pod 2000', () => {
    expect(RMS_READ_ONLY_WEEKLY_CAP).toBeLessThanOrEqual(RMS_SERVICE_WEEKLY_CAP);
    expect(RMS_SERVICE_WEEKLY_CAP).toBeLessThan(RMS_QUERY_WEEKLY_CAP);
    expect(RMS_QUERY_WEEKLY_CAP - RMS_SERVICE_WEEKLY_CAP).toBeGreaterThanOrEqual(50);
    expect(Math.max(RMS_QUERY_WEEKLY_CAP, RMS_SERVICE_WEEKLY_CAP, RMS_READ_ONLY_WEEKLY_CAP) * 4).toBeLessThan(2000);
    // rezervy čtení nechají kladný prostor a výchozí účet nechá něco přihlášením
    expect(RMS_READ_ONLY_WEEKLY_CAP - OTHER).toBeGreaterThan(0);
    expect(RMS_DEFAULT_ACCOUNT_RESERVE).toBeGreaterThan(0);
    expect(RMS_DEFAULT_ACCOUNT_RESERVE).toBeLessThan(OTHER);
  });

  it('stav z 3. 12. (278): se stropem čtení ostatní účty nečtou, se stropem služby ano', () => {
    const stored = { week, count: 278 };
    expect(spendRmsQuery(stored, T0, RMS_READ_ONLY_WEEKLY_CAP - OTHER).allowed).toBe(false);
    expect(spendRmsQuery(stored, T0, RMS_SERVICE_WEEKLY_CAP - OTHER).allowed).toBe(true);
  });

  it('nahlédnutí neutrácí a shoduje se s utracením: hranice 339/340 s rezervou a 399/400 bez ní', () => {
    for (const [count, cap] of [[339, RMS_SERVICE_WEEKLY_CAP - OTHER], [340, RMS_SERVICE_WEEKLY_CAP - OTHER], [399, RMS_SERVICE_WEEKLY_CAP], [400, RMS_SERVICE_WEEKLY_CAP]] as const) {
      const stored = { week, count };
      const peek = peekRmsBudget(stored, T0, cap);
      expect(peek.kind === 'ok').toBe(spendRmsQuery(stored, T0, cap).allowed);
      expect(stored).toEqual({ week, count });
    }
    expect(peekRmsBudget({ week, count: 339 }, T0, 340)).toEqual({ kind: 'ok', count: 339, cap: 340 });
    expect(peekRmsBudget({ week, count: 340 }, T0, 340)).toEqual({ kind: 'exhausted', count: 340, cap: 340, resetAt: Date.UTC(2026, 10, 23) });
  });

  it('chybějící záznam = nula; starý týden = nula; nečitelný záznam je JINÝ stav než vyčerpaný (sám se neuvolní)', () => {
    expect(peekRmsBudget(undefined, T0, 340)).toEqual({ kind: 'ok', count: 0, cap: 340 });
    expect(peekRmsBudget({ week: '2026-11-09', count: 999 }, T0, 340)).toEqual({ kind: 'ok', count: 0, cap: 340 });
    for (const broken of [null, '', 'unreadable', { week, count: -1 }, { week: 'x', count: 1 }, { count: 5 }]) {
      expect(peekRmsBudget(broken, T0, 340)).toEqual({ kind: 'unreadable' });
      expect(spendRmsQuery(broken, T0, 340).allowed).toBe(false);
    }
  });

  it('záznam z budoucího týdne (posunuté hodiny) se nenuluje: pod stropem čte, vyčerpaný neslibuje pondělí', () => {
    expect(peekRmsBudget({ week: '2026-11-30', count: 10 }, T0, 340)).toEqual({ kind: 'ok', count: 10, cap: 340 });
    expect(spendRmsQuery({ week: '2026-11-30', count: 10 }, T0, 340).allowed).toBe(true);
    expect(peekRmsBudget({ week: '2026-11-30', count: 340 }, T0, 340)).toEqual({ kind: 'future-week', week: '2026-11-30', count: 340, cap: 340 });
    expect(spendRmsQuery({ week: '2026-11-30', count: 340 }, T0, 340).allowed).toBe(false);
  });

  it('text důvodu: pravdivý počet a strop; „nový týden“ jen u skutečně vyčerpaného rozpočtu', () => {
    expect(rmsBudgetBlockText({ kind: 'ok', count: 1, cap: 340 })).toBeNull();
    const exhausted = rmsBudgetBlockText(peekRmsBudget({ week, count: 341 }, T0, 340))!;
    expect(exhausted).toContain('stav 341, čtení limitů tohoto účtu jen do 340');
    expect(exhausted).toContain('pondělí 00:00 UTC');
    const unreadable = rmsBudgetBlockText({ kind: 'unreadable' })!;
    expect(unreadable).toContain('nejde přečíst');
    expect(unreadable).not.toContain('pondělí');
    const future = rmsBudgetBlockText(peekRmsBudget({ week: '2026-11-30', count: 340 }, T0, 340))!;
    expect(future).toContain('z budoucího týdne');
    expect(future).not.toContain('pondělí');
  });

  it('spouštěč: odmítnuté čtení i selhání zápisu se ohlásí (jednou za vyčerpání), odmítnuté zapnutí jde do logu', () => {
    const server = readFileSync(new URL('../scripts/rithmic/devTradeServer.ts', import.meta.url), 'utf8');
    expect(server).toContain('if (!reserveWarned.has(reserve)) console.error(`[limity] Rozpočet dotazů pro čtení limitů je vyčerpán');
    expect(server).toContain('if (!budgetWriteWarned) console.error(`[limity] Rozpočet dotazů nejde uložit');
    expect(server).toContain('budgetWarned = false; budgetWriteWarned = false;');
    // úspěch s nižší rezervou neodjistí hlášku pro vyšší (stále vyčerpanou) rezervu
    expect(server).toContain('for (const warned of reserveWarned) if (warned <= reserve) reserveWarned.delete(warned);');
    // rezerva ostatních účtů, se kterou počítají testy výše
    expect(server).toContain('const OTHER_ACCOUNTS_RESERVE = 60;');
    expect(server).toContain("console.log(`[kopírka] zapnutí odmítnuto (${who}): ${blockers.join(' · ')}`);");
    expect(server).toContain('const budget = limitsBudgetProblem(false);');
    // hodinový strop přihlášení služby se nezměnil
    expect(server.match(/const loginCap = READ_ONLY \|\| SERVICE_JOB \? RMS_READ_ONLY_LOGINS_PER_HOUR_CAP : RMS_LOGINS_PER_HOUR_CAP;/g)?.length).toBe(2);
  });
});
