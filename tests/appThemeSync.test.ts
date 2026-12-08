import { describe, expect, it } from 'vitest';
import { parseAccountTheme } from '../services/appThemeSync';
import { incomingThemeToApply } from '../lib/themeSync';

describe('motiv appky z účtu (Realtime)', () => {
  it('čte řádek app_theme_settings a odmítne neplatný', () => {
    expect(parseAccountTheme({ theme: 'light', changed_at: 1_765_000_000_000 })).toEqual({ theme: 'light', at: 1_765_000_000_000 });
    // bigint může z PostgRESTu přijít jako text
    expect(parseAccountTheme({ theme: 'oled', changed_at: '1765000000000' })).toEqual({ theme: 'oled', at: 1_765_000_000_000 });
    expect(parseAccountTheme({ theme: 'neon', changed_at: 5 })).toBeNull();
    expect(parseAccountTheme({ theme: 'dark', changed_at: 0 })).toBeNull();
    expect(parseAccountTheme(null)).toBeNull();
  });

  it('novější volba z druhého zařízení se převezme, starší ne', () => {
    const local = { current: 'dark' as const, localAt: 2000, hasLocalChoice: true };
    expect(incomingThemeToApply({ incoming: 'light', incomingAt: 3000, ...local })).toBe('light');
    expect(incomingThemeToApply({ incoming: 'light', incomingAt: 1000, ...local })).toBeNull();
    // nové zařízení bere motiv účtu vždy
    expect(incomingThemeToApply({ incoming: 'light', incomingAt: 1, current: 'dark', localAt: 0, hasLocalChoice: false })).toBe('light');
  });
});
