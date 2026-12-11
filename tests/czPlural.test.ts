import { describe, expect, it } from 'vitest';
import { nTrades, plural } from '../lib/czPlural';

describe('czPlural', () => {
  it('skloňuje obchod podle čísla', () => {
    expect(nTrades(1)).toBe('1 obchod');
    expect(nTrades(2)).toBe('2 obchody');
    expect(nTrades(4)).toBe('4 obchody');
    expect(nTrades(5)).toBe('5 obchodů');
    expect(nTrades(0)).toBe('0 obchodů');
    expect(nTrades(22)).toBe('22 obchodů');
  });
  it('obecné tvary', () => {
    expect(plural(1, 'den', 'dny', 'dní')).toBe('den');
    expect(plural(3, 'den', 'dny', 'dní')).toBe('dny');
    expect(plural(1.5, 'den', 'dny', 'dní')).toBe('dní');
    expect(plural(-2, 'ztráta', 'ztráty', 'ztrát')).toBe('ztráty');
  });
});
