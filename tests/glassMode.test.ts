import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Balík skla se v testu nahrazuje prázdným: zajímá nás, kdy se stáhne a kolik je posluchačů.
const loaded = vi.fn();
vi.mock('../components/at-glass/kit', () => {
  loaded();
  const names = [...readFileSync(resolve(__dirname, '../components/at-glass/glassUi.ts'), 'utf8').matchAll(/export let (\w+)/g)].map(m => m[1]);
  return Object.fromEntries(names.map(name => [name, `kit:${name}`]));
});

const add = vi.fn();
let stored: string | null;
beforeEach(() => {
  vi.resetModules(); loaded.mockClear(); add.mockClear(); stored = null;
  vi.stubGlobal('window', { addEventListener: add });
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => stored), setItem: vi.fn((_k: string, v: string) => { stored = v; }) });
});
afterEach(() => vi.unstubAllGlobals());

describe('zdroj nastavení skla', () => {
  it('vypnuté sklo nic nestahuje', async () => {
    await import('../components/at-glass/glassMode');
    await new Promise(r => setTimeout(r, 20));
    expect(loaded).not.toHaveBeenCalled();
  });
  it('zapnutí stáhne balík jednou; nastavení se čte jednou a posluchač storage je jeden', async () => {
    const { setGlassMode } = await import('../components/at-glass/glassMode');
    setGlassMode(true); setGlassMode(true);
    await vi.waitFor(() => expect(loaded).toHaveBeenCalledTimes(1));
    expect(stored).toBe('1');
    expect(localStorage.getItem).toHaveBeenCalledTimes(1);
    expect(add.mock.calls.filter(c => c[0] === 'storage')).toHaveLength(1);
  });
  it('uložené zapnuté sklo se stáhne hned při startu a prvky jsou připravené', async () => {
    stored = '1';
    await import('../components/at-glass/glassMode');
    const ui = await import('../components/at-glass/glassUi');
    await vi.waitFor(() => expect(ui.GlassButton).toBe('kit:GlassButton'));
  });
  it('start: s vypnutým sklem se na nic nečeká, se zapnutým na stažení balíku', async () => {
    const off = await import('../components/at-glass/glassMode');
    await off.whenGlassSettled();
    expect(loaded).not.toHaveBeenCalled();
    vi.resetModules(); stored = '1';
    const on = await import('../components/at-glass/glassMode');
    await on.whenGlassSettled();
    expect((await import('../components/at-glass/glassUi')).GlassDock).toBe('kit:GlassDock');
  });
});

describe('samostatné sklo Replaye', () => {
  it('načte knihovnu jednou bez zápisu do globální volby vzhledu', async () => {
    const ui = await import('../components/at-glass/glassUi');
    const install = vi.spyOn(ui, 'installKit');
    const { prepareReplayGlass } = await import('../components/at-glass/glassMode');
    prepareReplayGlass();
    prepareReplayGlass();
    await vi.waitFor(() => expect(install).toHaveBeenCalledTimes(1));
    expect(ui.GlassPopupSurface).toBe('kit:GlassPopupSurface');
    expect(localStorage.setItem).not.toHaveBeenCalled();
    expect(stored).toBeNull();
  });

  it('respektuje blokování skla na LIVE', async () => {
    const ui = await import('../components/at-glass/glassUi');
    const install = vi.spyOn(ui, 'installKit');
    const { prepareReplayGlass, setGlassSuppressed } = await import('../components/at-glass/glassMode');
    setGlassSuppressed(true);
    prepareReplayGlass();
    await vi.dynamicImportSettled();
    expect(install).not.toHaveBeenCalled();
    setGlassSuppressed(false);
    prepareReplayGlass();
    await vi.waitFor(() => expect(install).toHaveBeenCalledTimes(1));
  });
});
