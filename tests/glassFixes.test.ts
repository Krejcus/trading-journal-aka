import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { palettePages } from '../components/at-glass/palettePages';
import { switchDelay } from '../components/at-glass/switchDelay';
import { accountsForDashboardMode } from '../lib/dashboardModeAccounts';
import { LOCKED_FOR_FRIEND } from '../utils/featureGating';
import type { Account } from '../types';

const acc = (id: string, type: string, phase: string, status: string) => ({ id, name: id, type, phase, status }) as unknown as Account;
const accounts = [
  acc('funded', 'Funded', 'Funded', 'Active'), acc('live', 'Live', '', 'Active'), acc('challenge', 'Funded', 'Challenge', 'Active'),
  acc('spaleny', 'Funded', 'Challenge', 'Inactive'), acc('bt', 'Backtest', '', 'Active'), acc('bt-stary', 'Backtest', '', 'Inactive'),
];
const archived = [acc('spaleny', 'Funded', 'Challenge', 'Inactive'), acc('slupka', 'Funded', 'Challenge', 'Inactive'), acc('bt-slupka', 'Backtest', '', 'Inactive')];
const ids = (mode: Parameters<typeof accountsForDashboardMode>[2]) => accountsForDashboardMode(accounts, archived, mode).map(a => a.id);

describe('účty podle režimu dashboardu (i pro rychlé hledání)', () => {
  it('každý režim nabízí jen svoje účty', () => {
    expect(ids('funded')).toEqual(['funded', 'live']);
    expect(ids('challenge')).toEqual(['challenge']);
    expect(ids('backtesting')).toEqual(['bt']);
    expect(ids('archive')).toEqual(['spaleny', 'slupka']);
    expect(ids('combined')).toEqual(['funded', 'live', 'challenge', 'spaleny', 'slupka']);
  });
});

describe('stránky v rychlém hledání', () => {
  const pages = (role: 'owner' | 'friend' | undefined, mode: 'combined' | 'backtesting' = 'combined') => palettePages(role, mode).map(p => p.value as string);
  it('owner má všechny, friend ani neznámá role žádnou zamčenou', () => {
    expect(pages('owner')).toHaveLength(10);
    for (const role of ['friend', undefined] as const) {
      expect(pages(role).filter(id => LOCKED_FOR_FRIEND.includes(id))).toEqual([]);
      expect(pages(role)).toEqual(['dashboard', 'history', 'journal', 'accounts', 'settings']);
    }
  });
  it('v backtestu nenabízí LIVE, Byznys a Síť', () => {
    expect(pages('owner', 'backtesting')).toEqual(['dashboard', 'history', 'journal', 'accounts', 'lab', 'ai', 'settings']);
  });
});

describe('dock', () => {
  it('první kliknutí přepne v příštím snímku, rychlá série počká', () => {
    expect(switchDelay(Infinity)).toBeLessThanOrEqual(16);
    expect(switchDelay(1000)).toBeLessThanOrEqual(16);
    expect(switchDelay(120)).toBe(240);
  });
});

describe('sklo se stahuje, až když je zapnuté', () => {
  const root = resolve(__dirname, '..');
  const files = (dir: string): string[] => readdirSync(join(root, dir)).flatMap(name => {
    const path = join(dir, name);
    return statSync(join(root, path)).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
  it('mimo skleněný balík a panel Risk na LIVE nikdo neimportuje knihovnu napřímo', () => {
    // Soubory, které jsou samy v balíku (./kit) nebo v kódu LIVE.
    const allowed = /^components\/(liquid-glass\/|risk\/|at-glass\/(kit\.ts|GlassDock\.tsx|GlassPalette\.tsx|GlassFilters\.tsx|DockSettings\.tsx)$)/;
    const direct = /^(?:import|export)(?!\s+type)[^;]*?from\s+['"][^'"]*(?:liquid-glass\/|at-glass\/kit|@ui-sdk\/|at-glass\/(?:GlassDock|GlassPalette|GlassFilters|DockSettings)['"])/m;
    const found = ['App.tsx', 'index.tsx', ...['components', 'lib', 'hooks', 'utils'].flatMap(files)]
      .filter(path => !allowed.test(relative('.', path)) && direct.test(readFileSync(join(root, path), 'utf8')));
    expect(found).toEqual([]);
  });
});
