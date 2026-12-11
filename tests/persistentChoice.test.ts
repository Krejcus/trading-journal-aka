import { describe, expect, it } from 'vitest';
import { validateChoice } from '../components/insights/usePersistentChoice';

const ALLOWED = ['7', '30', '90'] as const;

describe('validateChoice', () => {
  it('vrátí povolenou uloženou hodnotu', () => {
    expect(validateChoice('90', ALLOWED, '30')).toBe('90');
    expect(validateChoice('7', ALLOWED, '30')).toBe('7');
  });
  it('neplatná nebo cizí hodnota spadne na fallback', () => {
    expect(validateChoice('365', ALLOWED, '30')).toBe('30');
    expect(validateChoice('', ALLOWED, '30')).toBe('30');
    expect(validateChoice(' 90', ALLOWED, '30')).toBe('30');
    expect(validateChoice('__proto__', ALLOWED, '30')).toBe('30');
  });
  it('chybějící nebo ne-řetězcová hodnota spadne na fallback', () => {
    expect(validateChoice(null, ALLOWED, '30')).toBe('30');
    expect(validateChoice(undefined, ALLOWED, '30')).toBe('30');
    expect(validateChoice(90, ALLOWED, '30')).toBe('30');
    expect(validateChoice({}, ALLOWED, '30')).toBe('30');
  });
});
