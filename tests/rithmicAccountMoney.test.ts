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

  it('Dnes = uzavřený P&L po poplatcích; DLL z loss_limit; MLL = hotovost − hranice − poplatky', () => {
    const money = rithmicAccountMoney({ ...base, fees: 36, cash: 48759, minBalance: 48000, lossLimit: 1200 });
    expect(money).toEqual({ realizedToday: -1220, feesToday: 36, dailyLossLimit: 1200, maxLossLeft: 723 });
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
    // Realizováno −110 po poplatcích, otevřeno −50: DLL 1200 − 110 − 50 = 1040; MLL 759 − 10 − 50 = 699.
    expect(liveBarRiskLeft(data, 'LFE050-TEST012', -50)).toEqual({ dll: 1040, mll: 699 });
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
    expect(view.accounts.L).toMatchObject({ realizedToday: -110, balance: 48749, dailyLossLimit: 1200, drawdownLeft: 749 });
    expect(view.accounts.F).toMatchObject({ realizedToday: 48, balance: 50003.5, dailyLossLimit: 1200, drawdownLeft: 1998 });
    expect(view.accounts.X).toMatchObject({ realizedToday: null, balance: null, dailyLossLimit: null, drawdownLeft: null });
  });
});
