import { describe, expect, it } from 'vitest';
import { accountFees, commissionRates, positiveAmount, productOfSymbol } from '../services/rithmic/accountMoney';
import { liveBarRiskLeft, rithmicAccountMoney, rithmicAccountsBarData } from '../components/LiveAccountBar';

describe('peníze účtu Rithmicu — poplatky (jen zobrazení)', () => {
  it('kód produktu ze symbolu kontraktu', () => {
    expect(productOfSymbol('MNQZ6')).toBe('MNQ');
    expect(productOfSymbol('NQH27')).toBe('NQ');
    expect(productOfSymbol('M2KZ6')).toBe('M2K');
    expect(productOfSymbol('6EZ6')).toBe('6E');
    expect(productOfSymbol('ZNZ6')).toBe('ZN');
    expect(productOfSymbol('weird')).toBe('WEIRD');
  });

  it('sazby z řádků RMS 306 (text i číslo), neplatné řádky přeskočí', () => {
    const rates = commissionRates([
      { product_code: 'MNQ', commission_fill_rate: 0.5 },
      { product_code: 'NQ', commission_fill_rate: '1.75' },
      { product_code: '', commission_fill_rate: 2 },
      { product_code: 'ES', commission_fill_rate: 'x' },
    ]);
    expect([...rates.entries()]).toEqual([['MNQ', 0.5], ['NQ', 1.75]]);
  });

  it('poplatky = kusy × sazba produktu; 2. 12.: 72 kusů MNQ = 36 USD (−1184 → −1220)', () => {
    const rates = new Map([['MNQ', 0.5], ['NQ', 1.75]]);
    expect(accountFees([{ product: 'MNQ', filled: 72 }], rates)).toBe(36);
    expect(accountFees([{ product: 'MNQ', filled: 4 }, { product: 'NQ', filled: 2 }], rates)).toBe(5.5);
    expect(accountFees([], rates)).toBe(0);
    expect(accountFees([{ product: 'MNQ', filled: 0 }], null)).toBe(0);
  });

  it('chybí sazba pro produkt s vyplněním = null (netipuje nulu); záloha ze sazeb jiného účtu', () => {
    expect(accountFees([{ product: 'MNQ', filled: 2 }], null)).toBeNull();
    expect(accountFees([{ product: 'CL', filled: 2 }], new Map([['MNQ', 0.5]]))).toBeNull();
    expect(accountFees([{ product: 'MNQ', filled: 2 }], undefined, new Map([['MNQ', 0.5]]))).toBe(1);
  });

  it('kladná částka z pole Rithmicu', () => {
    expect(positiveAmount('1200.00')).toBe(1200);
    expect(positiveAmount(0)).toBeNull();
    expect(positiveAmount('')).toBeNull();
  });
});

describe('peníze účtu v liště LIVE (jen zobrazení)', () => {
  const base = { name: 'LFE050-TEST012', closedPnl: -1184, problem: null };

  it('Dnes = uzavřený P&L po poplatcích; DLL z loss_limit; MLL = ranní hotovost + realizované po poplatcích − hranice', () => {
    expect(rithmicAccountMoney({ ...base, fees: 36, lossLimit: 1200 })).toEqual({ realizedToday: -1220, feesToday: 36, dailyLossLimit: 1200 });
    // Skutečná čísla TEST012 3. 12.: ranní hotovost 48 759, uzavřeno −207,50, 8 kusů MNQ = 4 USD → zůstatek 48 547,50 (= account_balance).
    expect(rithmicAccountMoney({ name: 'TEST012', closedPnl: -207.5, problem: null, fees: 4, cash: 48759, minBalance: 48000, lossLimit: 1200 }))
      .toEqual({ realizedToday: -211.5, feesToday: 4, dailyLossLimit: 1200, maxLossLeft: 547.5 });
  });

  it('MLL se hýbe s realizovaným P&L dne (ranní hotovost se během dne nemění)', () => {
    const morning = rithmicAccountMoney({ name: 'TEST015', closedPnl: 0, problem: null, fees: 0, cash: 50005.5, minBalance: 48005.5 });
    const after = rithmicAccountMoney({ name: 'TEST015', closedPnl: 1102.5, problem: null, fees: 5, cash: 50005.5, minBalance: 48005.5 });
    expect(morning.maxLossLeft).toBe(2000);
    expect(after.maxLossLeft).toBe(3097.5);
  });

  it('neznámé hodnoty chybí, nikdy nula; bez poplatků zůstane P&L bez poplatků a MLL se nepočítá', () => {
    expect(rithmicAccountMoney(base)).toEqual({ realizedToday: -1184 });
    expect(rithmicAccountMoney({ ...base, fees: null, cash: 50000, minBalance: 48000 })).toEqual({ realizedToday: -1184 });
    expect(rithmicAccountMoney({ ...base, closedPnl: null, fees: 3 })).toEqual({ realizedToday: null });
    expect(rithmicAccountMoney({ ...base, fees: 0, lossLimit: 0 })).toEqual({ realizedToday: -1184, feesToday: 0 });
  });

  it('zbývá do DLL a MLL včetně otevřené pozice', () => {
    const data = rithmicAccountsBarData({
      accounts: [{ ...base, closedPnl: -100, fees: 10, cash: 48759, minBalance: 48000, lossLimit: 1200 }],
      system: 'LucidTrading', viewAccount: 'LFE050-TEST012',
    })!;
    // Realizováno −110 po poplatcích, otevřeno −50: MLL 48 759 − 110 − 48 000 − 50 = 599; DLL by bylo 1200 − 160 = 1040,
    // ale nikdy víc než MLL → 599.
    expect(liveBarRiskLeft(data, 'LFE050-TEST012', -50)).toEqual({ dll: 599, mll: 599 });
    expect(liveBarRiskLeft(data, 'neznámý', -50)).toEqual({ dll: null, mll: null });
  });
});

describe('záložka Kopírka dostane peníze všech účtů (jen zobrazení)', () => {
  it('zůstatek, P&L po poplatcích, DLL a MLL u leadera i followera; účet bez dat zůstane „—“', async () => {
    const { rithmicCopierViewFromStatus } = await import('../lib/rithmicCopierView');
    const account = (name: string, role: 'leader' | 'follower') => ({
      account: name, role, groupId: 'g', multiplier: 1, maxContracts: null, enabled: true, available: true, connected: true,
      blocked: null, consent: null, position: [], orders: [], episode: null,
    });
    const status = {
      startedAt: 1, seq: 1, at: 1, mode: 'disarmed', armedGroupId: null, armedUntil: null, generation: 1, incident: null, incidentCount: 0,
      configRevision: 1, unknownWrites: 0, dayLockUntil: null, chartAccount: 'L', episode: null, lastFanout: null, lastDisarm: null,
      groups: [{ id: 'g', name: 'Hlavní', leader: 'L', followers: [{ account: 'F', multiplier: 1, maxContracts: null, enabled: true }, { account: 'X', multiplier: 1, maxContracts: null, enabled: true }] }],
      accounts: [account('L', 'leader'), account('F', 'follower'), account('X', 'follower')],
    } as unknown as import('../services/rithmic/copier/rithmicCopier').CopierStatus;
    const view = rithmicCopierViewFromStatus(status, {
      system: 'LucidTrading', symbol: 'MNQZ6', price: null, pointValue: 2,
      chartClosedPnl: -100, chartFees: 10,
      serviceAccounts: [
        { name: 'L', closedPnl: -90, fees: 5, cash: 48759, minBalance: 48000, lossLimit: 1200 },
        { name: 'F', closedPnl: 50, fees: 2, cash: 50005.5, minBalance: 48005.5, lossLimit: 1200 },
      ],
    });
    // Leader: P&L a poplatky z tepu (čerstvější); zůstatek a MLL po poplatcích tepu.
    expect(view.accounts.L).toMatchObject({ realizedToday: -110, feesToday: 10, balance: 48649, dailyLossLimit: 1200, drawdownLeft: 649 });
    expect(view.accounts.F).toMatchObject({ realizedToday: 48, feesToday: 2, balance: 50053.5, dailyLossLimit: 1200, drawdownLeft: 2048 });
    expect(view.accounts.X).toMatchObject({ realizedToday: null, balance: null, dailyLossLimit: null, drawdownLeft: null });
    // Appka se dívá na F (9. 12. 2026: pohled TEST015, účet grafu TEST014): P&L z tepu patří F, ne účtu grafu L.
    const viewed = rithmicCopierViewFromStatus(status, {
      system: 'LucidTrading', symbol: 'MNQZ6', price: null, pointValue: 2, chartClosedPnl: -834, chartFees: 0, viewAccount: 'F',
      serviceAccounts: [
        { name: 'L', closedPnl: 40, fees: 0, cash: 48759, minBalance: 48000, lossLimit: 1200 },
        { name: 'F', closedPnl: -800, fees: 0, cash: 50005.5, minBalance: 48005.5, lossLimit: 1200 },
      ],
    });
    expect(viewed.accounts.L.realizedToday).toBe(40);
    expect(viewed.accounts.F.realizedToday).toBe(-834);
  });
});

describe('DLL nikdy větší než MLL (jen zobrazení)', () => {
  it('lišta LIVE i kopírka omezí denní rezervu rezervou do MLL', async () => {
    const data = rithmicAccountsBarData({
      accounts: [{ name: 'T', closedPnl: 0, problem: null, fees: 0, cash: 48759, minBalance: 48000, lossLimit: 1200 }],
      system: 'LucidTrading', viewAccount: 'T',
    })!;
    // MLL 759 < DLL 1200 → DLL zbývá jen 759.
    expect(liveBarRiskLeft(data, 'T', null)).toEqual({ dll: 759, mll: 759 });
    const { copierRisk } = await import('../lib/rithmicCopierView');
    const account = { id: 'T', name: 'T', firm: 'x', balance: 48759, realizedToday: 0, dailyLossLimit: 1200, drawdownLeft: 759, drawdownMax: null, position: null, status: 'active' as const, copyOn: true, ratio: 1, maxContracts: null, latencyMs: null };
    expect(copierRisk(account, null, 2)).toEqual({ ddLeft: 759, dllLeft: 759 });
    // Se ziskem dne roste denní rezerva (měří se od ranního zůstatku), MLL ji dál omezuje.
    expect(copierRisk({ ...account, realizedToday: 300, drawdownLeft: 2500 }, null, 2)).toEqual({ ddLeft: 2500, dllLeft: 1500 });
  });
});

describe('spálený účet (8. 12. 2026) — jen zobrazení', () => {
  it('zůstatek na hranici MLL nebo pod ní = spálený; neznámá rezerva nikdy; problém služby má přednost', async () => {
    const data = rithmicAccountsBarData({
      accounts: [
        { name: 'ZIVY', closedPnl: 0, problem: null, fees: 0, cash: 48759, minBalance: 48000 },
        { name: 'SPALENY', closedPnl: -800, problem: null, fees: 4, cash: 48759, minBalance: 48000, rmsStatus: 'auto liquidate' },
        { name: 'PRESNE', closedPnl: 0, problem: null, fees: 0, cash: 48000, minBalance: 48000 },
        { name: 'NEZNAMY', closedPnl: -5000, problem: null, fees: null, cash: 48759, minBalance: 48000 },
        { name: 'MIMO', closedPnl: -800, problem: 'přihlášení nevidí účet', fees: 0, cash: 48759, minBalance: 48000 },
        { name: 'AKTIVNI', closedPnl: 0, problem: null, rmsStatus: 'active' },
      ],
      system: 'LucidTrading', viewAccount: 'ZIVY',
    })!;
    const status = Object.fromEntries(data.accounts.map((item) => [item.id, item.status ?? 'active']));
    expect(status).toEqual({ ZIVY: 'active', SPALENY: 'breached', PRESNE: 'breached', NEZNAMY: 'active', MIMO: 'unverifiable', AKTIVNI: 'active' });
    expect(data.accounts.find((item) => item.id === 'SPALENY')?.brokerStatus).toBe('auto liquidate');
    expect(data.accounts.find((item) => item.id === 'AKTIVNI')?.brokerStatus).toBeUndefined();

    const { rithmicCopierViewFromService } = await import('../lib/rithmicCopierView');
    const view = rithmicCopierViewFromService({ accountName: 'S', system: 'x', closedPnl: -800, positionKnown: true, position: null, price: null, pointValue: 2, maxContracts: 1, money: { closedPnl: null, cash: 48759, minBalance: 48000 }, fees: 4 });
    expect(view?.accounts.S.status).toBe('breached');
  });
});
