import { describe, expect, it } from 'vitest';
import { DEFAULT_RISK_RULES, RiskGuard, parseRiskRules, weakerChanges, type RiskDurable, type RiskMoney, type RiskRules } from '../services/rithmic/riskRules';
import type { LocalExecClose } from '../services/rithmic/localExec';

// 14. 12. 2026 15:58 Praha = 14:58Z (CET). Session končí 00:00 Praha (17:00 CT) = 23:00Z.
const T0 = Date.parse('2026-12-14T14:58:00Z');
const SESSION_END = Date.parse('2026-12-14T23:00:00Z');

function setup(options: { rules?: Partial<RiskRules>; money?: Record<string, RiskMoney | null>; counts?: (a: string) => boolean; pv?: number | null; load?: RiskDurable | null; startAt?: number; onLock?: () => void } = {}) {
  let now = options.startAt ?? T0;
  let saved: RiskDurable | null = options.load ?? null;
  const money: Record<string, RiskMoney | null> = { A: fresh(0), F: fresh(0), ...(options.money ?? {}) };
  const guard = new RiskGuard({
    store: { load: () => saved, save: (s) => { saved = JSON.parse(JSON.stringify(s)); } },
    now: () => now,
    sessionEndAt: (at) => (at < SESSION_END - 86_400_000 ? SESSION_END - 86_400_000 : at < SESSION_END ? SESSION_END : SESSION_END + 86_400_000),
    pointValue: () => (options.pv === undefined ? 2 : options.pv),
    money: (a) => money[a] ?? null,
    counts: options.counts ?? (() => true),
    onLock: options.onLock,
  });
  now = T0;
  const rules = { ...DEFAULT_RISK_RULES, enabled: true, ...(options.rules ?? {}) };
  expect(guard.setRules(rules, { copierArmed: false })).toEqual({ ok: true });
  let n = 0;
  const close = (account: string, points: number, at = now): LocalExecClose => {
    const c: LocalExecClose = { id: `MNQ:${++n}`, at, symbol: 'MNQZ6', side: 'long', quantity: 4, entryAvg: 21400, exitAvg: 21400 + points / 4, pointsTotal: points };
    guard.onClose(account, c);
    return c;
  };
  return { guard, close, money, setNow: (t: number) => { now = t; }, now: () => now, saved: () => saved };
}
const fresh = (closedPnl: number, at = T0, cash = 50_000, minBalance = 48_000): RiskMoney => ({ closedPnl, cash, minBalance, at });

describe('parseRiskRules', () => {
  it('přijme výchozí pravidla a odmítne neplatná', () => {
    expect(parseRiskRules(DEFAULT_RISK_RULES).ok).toBe(true);
    expect(parseRiskRules({ ...DEFAULT_RISK_RULES, dailyLossUsd: -1 }).ok).toBe(false);
    expect(parseRiskRules({ ...DEFAULT_RISK_RULES, windows: { ...DEFAULT_RISK_RULES.windows, list: [{ id: 'a', name: 'X', from: '18:00', to: '17:00', on: true }] } }).ok).toBe(false);
    expect(parseRiskRules({ ...DEFAULT_RISK_RULES, losingStreakAction: { kind: 'pause', minutes: 0 } }).ok).toBe(false);
    const five = Array.from({ length: 5 }, (_, i) => ({ id: `w${i}`, name: `W${i}`, from: `0${i}:00`, to: `0${i}:30`, on: true }));
    expect(parseRiskRules({ ...DEFAULT_RISK_RULES, windows: { ...DEFAULT_RISK_RULES.windows, list: five } }).ok).toBe(false);
  });
});

describe('weakerChanges', () => {
  const base: RiskRules = { ...DEFAULT_RISK_RULES, enabled: true, windows: { ...DEFAULT_RISK_RULES.windows, on: true } };
  it('zpřísnění projde, zmírnění se vyjmenuje', () => {
    expect(weakerChanges(base, { ...base, dailyLossUsd: 400, maxTrades: 4 })).toEqual([]);
    expect(weakerChanges(base, { ...base, dailyLossUsd: 800 })).toContain('denní ztráta');
    expect(weakerChanges(base, { ...base, dailyLossUsd: 0 })).toContain('denní ztráta');
    expect(weakerChanges(base, { ...base, losingStreakAction: { kind: 'pause', minutes: 10 } })).toContain('akce ztrát v řadě');
    expect(weakerChanges(base, { ...base, dailyLossAction: { kind: 'pause', minutes: 60 } })).toContain('akce denní ztráty');
    expect(weakerChanges(base, { ...base, enabled: false })).toEqual(['vypnutí hlídání']);
  });
  it('okno: zúžení projde, rozšíření nebo nové okno ne', () => {
    const narrow = { ...base, windows: { ...base.windows, list: base.windows.list.map((w) => (w.id === 'w2' ? { ...w, to: '17:30' } : w)) } };
    expect(weakerChanges(base, narrow)).toEqual([]);
    const wider = { ...base, windows: { ...base.windows, list: [...base.windows.list, { id: 'w3', name: 'Večer', from: '20:00', to: '21:00', on: true }] } };
    expect(weakerChanges(base, wider)).toContain('obchodní okna');
    expect(weakerChanges(base, { ...base, windows: { ...base.windows, on: false } })).toContain('obchodní okna');
  });
});

describe('RiskGuard', () => {
  it('vypnutá pravidla nic neblokují kromě ručního zámku', () => {
    const { guard } = setup({ rules: { enabled: false } });
    expect(guard.entryProblem('A')).toBeNull();
    guard.lockDay('ručně');
    expect(guard.entryProblem('A')).toMatch(/zamčený/);
  });

  it('bez P&L od brokera v této session vstup stojí; ledger smí nahradit broker jen když služba viděla celou session', () => {
    const missing = setup({ money: { A: null } });
    expect(missing.guard.entryProblem('A')).toMatch(/nejde ověřit/);
    const old = setup({ money: { A: fresh(-50, T0 - 86_400_000) } });
    expect(old.guard.entryProblem('A')).toMatch(/nejde ověřit/);
    const whole = setup({ money: { A: fresh(-50, T0 - 86_400_000) }, startAt: T0 - 86_400_000, rules: { cooldown: { ...DEFAULT_RISK_RULES.cooldown, on: false } } });
    expect(whole.guard.entryProblem('A')).toBeNull();
    whole.close('A', -10);
    expect(whole.guard.status(['A']).accounts[0]).toMatchObject({ lossUsd: 20, lossSource: 'ledger' });
  });

  it('bez hodnoty bodu se ledger nepoužije, rozhoduje broker', () => {
    const blind = setup({ pv: null, rules: { cooldown: { ...DEFAULT_RISK_RULES.cooldown, on: false } } });
    blind.close('A', -5);
    expect(blind.guard.status(['A']).accounts[0].lossSource).toBe('broker');
    blind.money.A = null;
    expect(blind.guard.entryProblem('A')).toMatch(/nejde ověřit/);
  });

  it('denní ztráta: min(ledger, broker), po dosažení zámek', () => {
    const { guard, close, money } = setup({ rules: { cooldown: { ...DEFAULT_RISK_RULES.cooldown, on: false }, losingStreak: 0 } });
    money.A = fresh(-450);
    close('A', -10); // ledger −20 USD, broker −450 → bere se horší
    expect(guard.status(['A']).accounts[0].lossUsd).toBe(450);
    expect(guard.entryProblem('A', { quantity: 4, stopDistancePoints: 28 })).toMatch(/SL by riskoval 224 USD, do limitu zbývá 150 USD\. S 2 kontrakty/);
    expect(guard.entryProblem('A', { quantity: 2, stopDistancePoints: 28 })).toBeNull();
    expect(guard.entryProblem('A', { quantity: 1, stopDistancePoints: null })).toMatch(/bez SL/);
    money.A = fresh(-620);
    close('A', -10);
    expect(guard.entryProblem('A')).toMatch(/zamčený/);
  });

  it('ztráty v řadě → pauza; zisk sérii nuluje; pauza vyprší sama', () => {
    const { guard, close, setNow, now } = setup({ rules: { cooldown: { ...DEFAULT_RISK_RULES.cooldown, on: false } } });
    close('A', -5);
    close('A', 4);
    close('A', -5);
    expect(guard.entryProblem('A')).toBeNull();
    close('A', -5);
    expect(guard.entryProblem('A')).toMatch(/Pauza do/);
    setNow(now() + 21 * 60_000);
    expect(guard.entryProblem('A')).toBeNull();
  });

  it('cooldown po ztrátě, po druhé ztrátě v řadě dvojnásobný; po zisku nic', () => {
    const { guard, close, setNow } = setup({ rules: { losingStreak: 0 } });
    close('A', 6);
    expect(guard.entryProblem('A')).toBeNull();
    close('A', -6);
    expect(guard.entryProblem('A')).toMatch(/Cooldown po ztrátě: další vstup za 3:00/);
    setNow(T0 + 3 * 60_000);
    expect(guard.entryProblem('A')).toBeNull();
    close('A', -6);
    setNow(T0 + 3 * 60_000 + 5 * 60_000);
    expect(guard.entryProblem('A')).toMatch(/Cooldown/);
    setNow(T0 + 3 * 60_000 + 6 * 60_000);
    expect(guard.entryProblem('A')).toBeNull();
  });

  it('max obchodů za den', () => {
    const { guard, close } = setup({ rules: { maxTrades: 2, cooldown: { ...DEFAULT_RISK_RULES.cooldown, on: false } } });
    close('A', 1); close('A', 1);
    expect(guard.entryProblem('A')).toMatch(/Limit obchodů za den \(2\)/);
  });

  it('kopie followerů se do obchodů nepočítají', () => {
    const { guard, close } = setup({ counts: (a) => a !== 'F', rules: { maxTrades: 1 } });
    close('F', -5);
    expect(guard.status(['F']).accounts[0].trades).toBe(0);
    expect(guard.entryProblem('A')).toBeNull();
  });

  it('jeden obchod se nezapočítá dvakrát', () => {
    const { guard } = setup();
    const c: LocalExecClose = { id: 'MNQ:x', at: T0, symbol: 'MNQZ6', side: 'long', quantity: 1, entryAvg: 1, exitAvg: 2, pointsTotal: 1 };
    guard.onClose('A', c); guard.onClose('A', c);
    expect(guard.status(['A']).accounts[0].trades).toBe(1);
  });

  it('obchodní okna v pražském čase: mezi okny stojí, po posledním je den uzavřený', () => {
    const { guard, setNow } = setup({ rules: { windows: { ...DEFAULT_RISK_RULES.windows, on: true } } });
    setNow(Date.parse('2026-12-14T12:00:00Z')); // 13:00 Praha
    expect(guard.entryProblem('A')).toMatch(/New York začíná v 15:30/);
    setNow(Date.parse('2026-12-14T14:31:00Z')); // 15:31 Praha
    expect(guard.entryProblem('A')).toBeNull();
    setNow(Date.parse('2026-12-14T17:01:00Z')); // 18:01 Praha
    expect(guard.entryProblem('A')).toMatch(/Poslední obchodní okno/);
  });

  it('vlastní limity účtu: strop kontraktů a rezerva nad MLL (neověřené MLL = stojí)', () => {
    const { guard, money } = setup({ rules: { accounts: { A: { ownLossUsd: 300, mllBufferUsd: 500, maxContracts: 2 } } } });
    expect(guard.entryProblem('A', { quantity: 3, stopDistancePoints: 5 })).toMatch(/strop 2 kontraktů/);
    money.A = { closedPnl: 0, cash: null, minBalance: null, at: T0 };
    expect(guard.entryProblem('A')).toMatch(/MLL účtu A teď nejde ověřit/);
    money.A = fresh(-100, T0, 48_400, 48_000);
    expect(guard.entryProblem('A')).toMatch(/Do MLL zbývá 400 USD/);
    money.A = fresh(-310, T0, 50_000, 48_000);
    expect(guard.entryProblem('A')).toMatch(/vlastního limitu ztráty 300/);
  });

  it('jen zpřísnit po prvním obchodu nebo se zapnutou kopírkou; nová session vše nuluje', () => {
    const { guard, close, setNow } = setup();
    const rules = guard.rules();
    expect(guard.setRules({ ...rules, dailyLossUsd: 900 }, { copierArmed: true }).ok).toBe(false);
    expect(guard.setRules({ ...rules, dailyLossUsd: 900 }, { copierArmed: false }).ok).toBe(true);
    close('A', -1);
    const res = guard.setRules({ ...guard.rules(), dailyLossUsd: 1000 }, { copierArmed: false });
    expect(res.ok).toBe(false);
    expect(guard.setRules({ ...guard.rules(), dailyLossUsd: 500 }, { copierArmed: false }).ok).toBe(true);
    guard.lockDay('ručně');
    setNow(SESSION_END + 60_000);
    expect(guard.entryProblem('A')).toBeNull();
    expect(guard.status(['A']).accounts[0].trades).toBe(0);
    expect(guard.setRules({ ...guard.rules(), dailyLossUsd: 1000 }, { copierArmed: false }).ok).toBe(true);
  });

  it('stav přežije restart (soubor), poškozený soubor = zámek dne, ne pád služby', () => {
    const a = setup({ rules: { cooldown: { ...DEFAULT_RISK_RULES.cooldown, on: false } } });
    a.close('A', -3); a.close('A', -3);
    const reloaded = setup({ load: a.saved() });
    // setup() znovu uloží pravidla — stav dne zůstává
    expect(reloaded.guard.entryProblem('A')).toMatch(/Pauza/);
    const log: string[] = [];
    const broken = new RiskGuard({ store: { load: () => ({ ...a.saved()!, rules: { version: 1 } as unknown as RiskRules }), save: () => {} }, now: () => T0, sessionEndAt: () => SESSION_END, pointValue: () => 2, money: () => fresh(0), counts: () => true, log: (l) => log.push(l) });
    expect(broken.entryProblem('A')).toMatch(/zamčený.*soubor pravidel/);
    expect(broken.rules().enabled).toBe(true);
    const unreadable = new RiskGuard({ store: { load: () => { throw new SyntaxError('Unexpected token'); }, save: () => {} }, now: () => T0, sessionEndAt: () => SESSION_END, pointValue: () => 2, money: () => fresh(0), counts: () => true });
    expect(unreadable.entryProblem('A')).toMatch(/zamčený/);
  });

  it('přikoupení: SL v limitu počítá i riziko otevřené pozice; pozice bez SL = nejde', () => {
    const { guard, money } = setup({ rules: { cooldown: { ...DEFAULT_RISK_RULES.cooldown, on: false } } });
    money.A = fresh(-300);
    expect(guard.entryProblem('A', { quantity: 1, stopDistancePoints: 60, openRiskUsd: 200 })).toMatch(/SL by riskoval 120 USD, do limitu zbývá 100/);
    expect(guard.entryProblem('A', { quantity: 1, stopDistancePoints: 10, openRiskUsd: 200 })).toBeNull();
    expect(guard.entryProblem('A', { quantity: 1, stopDistancePoints: 10, openRiskUsd: 300 })).toMatch(/celý zbytek/);
    expect(guard.entryProblem('A', { quantity: 1, stopDistancePoints: 10, openRiskUsd: null })).toMatch(/nemá SL/);
  });

  it('denní ztráta vždy zamyká (i s akcí pauza) a zámek zavolá onLock', () => {
    let locks = 0;
    const { guard, close, money } = setup({ onLock: () => { locks += 1; }, rules: { dailyLossAction: { kind: 'pause', minutes: 10 }, losingStreak: 0, cooldown: { ...DEFAULT_RISK_RULES.cooldown, on: false } } });
    money.A = fresh(-650);
    close('A', -25);
    expect(guard.status(['A']).locked?.reason).toMatch(/denní ztráta/);
    return Promise.resolve().then(() => { expect(locks).toBe(1); guard.lockDay('ručně'); expect(locks).toBe(1); });
  });

  it('první prošlý vstup (noteEntry) zapne „jen zpřísnit“ už během prvního obchodu', () => {
    const { guard } = setup();
    guard.noteEntry();
    expect(guard.setRules({ ...guard.rules(), maxTrades: 10 }, { copierArmed: false }).ok).toBe(false);
  });

  it('poškozený soubor: odložen stranou, upozornění drží i v další session, zmizí až po uložení pravidel', () => {
    let saved: RiskDurable | null = { version: 1, rules: { version: 1 } } as unknown as RiskDurable;
    let quarantined = 0;
    let now = T0;
    const guard = new RiskGuard({ store: { load: () => saved, save: (st) => { saved = JSON.parse(JSON.stringify(st)); }, quarantine: () => { quarantined += 1; return 'risk.json.corrupt-x'; } }, now: () => now, sessionEndAt: (at) => (at < SESSION_END ? SESSION_END : SESSION_END + 86_400_000), pointValue: () => 2, money: () => fresh(0, now), counts: () => true });
    expect(quarantined).toBe(1);
    expect(guard.status(['A']).notice).toMatch(/odložen jako risk.json.corrupt-x/);
    now = SESSION_END + 60_000;
    expect(guard.status(['A']).locked).toBeNull();
    expect(guard.status(['A']).notice).toMatch(/nešel přečíst/);
    expect(guard.setRules({ ...DEFAULT_RISK_RULES, enabled: true, dailyLossUsd: 300 }, { copierArmed: false }).ok).toBe(true);
    expect(guard.status(['A']).notice).toBeNull();
  });

  it('tick: denní ztráta podle brokera (bez zavření přes službu) zamkne den a zavolá onLock', () => {
    let locks = 0;
    const { guard, money } = setup({ onLock: () => { locks += 1; } });
    money.A = fresh(-640);
    expect(guard.entriesClosedForDay()).toBe(false);
    guard.tick(['A']);
    expect(guard.entriesClosedForDay()).toBe(true);
    expect(locks).toBe(1);
  });

  it('po posledním okně je den uzavřený (čekající vstupy se ruší), mezi okny ne', () => {
    const { guard, setNow } = setup({ rules: { windows: { ...DEFAULT_RISK_RULES.windows, on: true } } });
    setNow(Date.parse('2026-12-14T12:00:00Z'));
    expect(guard.entriesClosedForDay()).toBe(false);
    setNow(Date.parse('2026-12-14T17:01:00Z'));
    expect(guard.entriesClosedForDay()).toBe(true);
  });
});
