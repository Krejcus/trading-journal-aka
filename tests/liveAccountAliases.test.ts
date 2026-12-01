import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyLiveAccountAliases,
  displayLiveAccountName,
  hasStoredLiveAccountAliases,
  LIVE_ACCOUNT_ALIAS_MAX_LEN,
  LIVE_ACCOUNT_ALIASES_KEY,
  parseLiveAccountAliases,
  readLiveAccountAliases,
  setLiveAccountAlias,
  shortenLiveAccountName,
} from '../lib/liveAccountAliases';
import { chartProfileEditedAt, setChartAppearanceUserId } from '../services/chartAppearanceScope';

const memoryStorage = () => {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, String(value)); },
    removeItem: (key: string) => { data.delete(key); },
    clear: () => data.clear(),
  } as Storage;
};

describe('chytré zkrácení a pojmenování LIVE účtů', () => {
  beforeEach(() => {
    vi.stubGlobal('window', {
      localStorage: memoryStorage(),
      dispatchEvent: () => true,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    setChartAppearanceUserId('user-1');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('zkrátí dlouhá broker ID se středním kódem a nechá čitelné nebo krátké názvy beze změny', () => {
    expect(shortenLiveAccountName('LFE025-7UG73SJ2-TEST001')).toBe('LFE025 · TEST001');
    expect(shortenLiveAccountName('LFF050-9AB12CD3-002')).toBe('LFF050 · 002');
    expect(shortenLiveAccountName('LT-12345')).toBe('LT-12345');
    expect(shortenLiveAccountName('Lucid Flex 50K 01')).toBe('Lucid Flex 50K 01');
    expect(shortenLiveAccountName('ABCDEFGHIJKLMNOPQRSTUV')).toBe('ABCDEF…STUV');
  });

  it('uloží, očistí a smaže přezdívku se značkou změny pro synchronizaci', () => {
    const storage = window.localStorage;
    expect(hasStoredLiveAccountAliases(storage)).toBe(false);
    expect(readLiveAccountAliases(storage)).toEqual({});

    const before = chartProfileEditedAt();
    const afterSet = setLiveAccountAlias('LFE025-7UG73SJ2-TEST001', '  Eval   #1\n\t ', storage);
    expect(afterSet).toEqual({ 'LFE025-7UG73SJ2-TEST001': 'Eval #1' });
    expect(hasStoredLiveAccountAliases(storage)).toBe(true);
    expect(readLiveAccountAliases(storage)).toEqual({ 'LFE025-7UG73SJ2-TEST001': 'Eval #1' });
    expect(chartProfileEditedAt()).not.toBeNull();
    if (before !== null) expect(chartProfileEditedAt()!).toBeGreaterThanOrEqual(before);

    // Délka je omezená na LIVE_ACCOUNT_ALIAS_MAX_LEN.
    const longAlias = 'X'.repeat(LIVE_ACCOUNT_ALIAS_MAX_LEN + 10);
    expect(setLiveAccountAlias('ACC-2', longAlias, storage)['ACC-2']).toHaveLength(LIVE_ACCOUNT_ALIAS_MAX_LEN);

    // Prázdná hodnota smaže přezdívku (ale klíč v úložišti zůstane, aby se prázdná mapa propisovala).
    setLiveAccountAlias('LFE025-7UG73SJ2-TEST001', '   ', storage);
    setLiveAccountAlias('ACC-2', '', storage);
    expect(readLiveAccountAliases(storage)).toEqual({});
    expect(hasStoredLiveAccountAliases(storage)).toBe(true);
  });

  it('applyLiveAccountAliases převezme stav ze serveru bez označení místní úpravy', () => {
    const storage = window.localStorage;
    const beforeStamp = chartProfileEditedAt();
    applyLiveAccountAliases({ 'LFE025-7UG73SJ2-TEST001': 'Hlavní Eval' }, storage);
    expect(readLiveAccountAliases(storage)).toEqual({ 'LFE025-7UG73SJ2-TEST001': 'Hlavní Eval' });
    expect(chartProfileEditedAt()).toBe(beforeStamp);
    expect(JSON.parse(storage.getItem(LIVE_ACCOUNT_ALIASES_KEY)!)).toEqual({ 'LFE025-7UG73SJ2-TEST001': 'Hlavní Eval' });
  });

  it('parseLiveAccountAliases odmítne neplatné typy a zahodí poškozené položky', () => {
    expect(parseLiveAccountAliases(null)).toBeNull();
    expect(parseLiveAccountAliases(['a'])).toBeNull();
    expect(parseLiveAccountAliases({ '': 'x', ok: '  Můj účet ', bad: 123, empty: '   ' })).toEqual({ ok: 'Můj účet' });
  });

  it('displayLiveAccountName upřednostní přezdívku před chytrým zkrácením', () => {
    expect(displayLiveAccountName('LFE025-7UG73SJ2-TEST001', 'LFE025-7UG73SJ2-TEST001', {})).toEqual({
      label: 'LFE025 · TEST001',
      custom: false,
    });
    expect(displayLiveAccountName('LFE025-7UG73SJ2-TEST001', 'LFE025-7UG73SJ2-TEST001', { 'LFE025-7UG73SJ2-TEST001': 'Eval #1' })).toEqual({
      label: 'Eval #1',
      custom: true,
    });
  });
});
