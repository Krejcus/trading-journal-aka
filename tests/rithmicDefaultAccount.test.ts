import { describe, expect, it } from 'vitest';
import { copierLeaders, KNOWN_ACCOUNTS_MAX_AGE_MS, parseKnownAccounts, resolveDefaultAccount } from '../services/rithmic/tradingConfig';

const now = 1_800_000_000_000;
const known = (accounts: string[], at = now - 60_000) => ({ accounts, at });

describe('výchozí účet služby při točení účtů (8. 12. 2026)', () => {
  it('nainstalovaný účet platí, dokud ho přihlášení vidí', () => {
    expect(resolveDefaultAccount({ installed: 'A', known: known(['A', 'B']), leaders: ['B'], now })).toEqual({ account: 'A', replaced: false });
  });
  it('zrušený účet nahradí leader skupiny kopírky, kterého přihlášení vidí (v pořadí skupin)', () => {
    expect(resolveDefaultAccount({ installed: 'A', known: known(['B', 'C', 'D']), leaders: ['X', 'C', 'B'], now })).toEqual({ account: 'C', replaced: true });
  });
  it('nikdy první účet přihlášení: bez viditelného leadera zůstává nainstalovaný (služba stojí jako dřív)', () => {
    expect(resolveDefaultAccount({ installed: 'A', known: known(['B', 'C']), leaders: ['X'], now })).toEqual({ account: 'A', replaced: false });
    expect(resolveDefaultAccount({ installed: 'A', known: known(['B', 'C']), leaders: [], now })).toEqual({ account: 'A', replaced: false });
  });
  it('bez čerstvého seznamu účtů nic nemění; leader viditelný víckrát se nebere', () => {
    expect(resolveDefaultAccount({ installed: 'A', known: null, leaders: ['B'], now })).toEqual({ account: 'A', replaced: false });
    expect(resolveDefaultAccount({ installed: 'A', known: known(['B'], now - KNOWN_ACCOUNTS_MAX_AGE_MS - 1), leaders: ['B'], now })).toEqual({ account: 'A', replaced: false });
    expect(resolveDefaultAccount({ installed: 'A', known: known([]), leaders: ['B'], now })).toEqual({ account: 'A', replaced: false });
    expect(resolveDefaultAccount({ installed: 'A', known: known(['B', 'B']), leaders: ['B'], now })).toEqual({ account: 'A', replaced: false });
  });
  it('čtení uloženého seznamu a leaderů je přísné', () => {
    expect(parseKnownAccounts({ accounts: ['A'], at: 5 })).toEqual({ accounts: ['A'], at: 5 });
    expect(parseKnownAccounts({ accounts: [1], at: 5 })).toBeNull();
    expect(parseKnownAccounts(null)).toBeNull();
    expect(copierLeaders({ groups: [{ leader: 'L1' }, { leader: '' }, {}, { leader: 'L2' }] })).toEqual(['L1', 'L2']);
    expect(copierLeaders({})).toEqual([]);
  });
});
