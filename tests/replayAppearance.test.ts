import { afterEach, describe, expect, it, vi } from 'vitest';
import { readReplayTheme } from '../components/ReplayAppearance';

afterEach(() => vi.unstubAllGlobals());

describe('vzhled Replaye', () => {
  it.each([
    [null, true, true], [null, false, false], ['dark', false, true],
    ['light', true, false], ['unknown', false, false],
  ] as const)('uloženo %s a vzhled aplikace %s', (value, appDark, expected) => {
    const getItem = vi.fn(() => value);
    vi.stubGlobal('localStorage', { getItem });
    expect(readReplayTheme(appDark)).toBe(expected);
    expect(getItem).toHaveBeenCalledWith('alphatrade.replay.theme.v1');
  });
  it('funguje i v prohlížeči se zakázaným úložištěm', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw Error('unavailable'); } });
    expect(readReplayTheme(false)).toBe(false);
  });
});
