import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('nový vzhled replaye', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  it('je výchozí vypnutý a zapne ho jen uložená volba', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) }, addEventListener: () => {} });
    const { setReplayFullLook } = await import('../services/replayFullLook');
    expect(store.size).toBe(0);
    setReplayFullLook(true);
    expect(store.get('alphatrade.replay.fullLook')).toBe('1');
    setReplayFullLook(false);
    expect(store.get('alphatrade.replay.fullLook')).toBe('0');
  });

  it('platí jen pro backtest se sklem, nikdy pro LIVE', () => {
    const workspace = read('components/AlphaTradeChartWorkspace.tsx');
    expect(workspace).toContain('const replayGlass = Boolean(glassActive && backtestSession && !embedded);');
    expect(workspace).toContain('const replayFull = replayGlass && fullLookWanted;');
  });

  it('každé pravidlo stylu je omezené na [data-replay-full]', () => {
    const css = read('components/replayFullLook.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const selectors = [...css.matchAll(/([^{}]+)\{/g)].map(match => match[1].trim()).filter(selector => !selector.startsWith('@'));
    expect(selectors.length).toBeGreaterThan(30);
    for (const selector of selectors) expect(selector.startsWith('[data-replay-full]'), selector).toBe(true);
  });
});
