import { describe, expect, it } from 'vitest';
import type { Trade } from '../types';
import { matchScore, normalizeText, rankCommands, tradeCommands, type PaletteCommand } from '../lib/commandPalette';

const cmd = (id: string, group: PaletteCommand['group'], title: string, keywords?: string): PaletteCommand => ({ id, group, title, keywords });

describe('commandPalette', () => {
  it('ignoruje diakritiku a velikost písmen', () => {
    expect(normalizeText('Účty Nastavení')).toBe('ucty nastaveni');
    expect(matchScore('ucty', 'Účty')).toBeGreaterThan(0);
  });
  it('začátek slova má přednost před podřetězcem a zkratkou', () => {
    expect(matchScore('lab', 'Lab')).toBeGreaterThan(matchScore('lab', 'Collab'));
    expect(matchScore('dsh', 'Dashboard')).toBe(1);
    expect(matchScore('xyz', 'Dashboard')).toBe(0);
  });
  it('víc slov musí sedět všechna', () => {
    expect(matchScore('mnq fvg', 'MNQ Long · FVG reakce')).toBeGreaterThan(0);
    expect(matchScore('mnq orb', 'MNQ Long · FVG reakce')).toBe(0);
  });
  it('prázdný dotaz ukáže stránky a akce, ne obchody', () => {
    const list = [cmd('a', 'Obchody', 'MNQ'), cmd('b', 'Stránky', 'Dashboard'), cmd('c', 'Akce', 'Motiv')];
    expect(rankCommands(list, '').map(c => c.id)).toEqual(['b', 'c']);
  });
  it('řadí podle skóre, při shodě stránky před obchody', () => {
    const list = [cmd('t', 'Obchody', 'Deník obchod'), cmd('p', 'Stránky', 'Deník')];
    expect(rankCommands(list, 'denik').map(c => c.id)).toEqual(['p', 't']);
  });
  it('obchody: nejnovější první, s výsledkem a dnem', () => {
    const trades = [
      { id: 1, accountId: 'a', instrument: 'MNQ', signal: 'FVG', pnl: 120, runUp: 0, drawdown: 0, date: '2026-12-03', direction: 'Long', timestamp: 2, duration: '', durationMinutes: 1 },
      { id: 2, accountId: 'a', instrument: 'MES', signal: 'ORB', pnl: -80, runUp: 0, drawdown: 0, date: '2026-12-04', direction: 'Short', timestamp: 3, duration: '', durationMinutes: 1 },
    ] as Trade[];
    const cmds = tradeCommands(trades);
    expect(cmds.map(c => c.tradeId)).toEqual([2, 1]);
    expect(cmds[0].title).toBe('MES Short −$80');
    expect(cmds[1].subtitle).toContain('3. 12. 2026');
    expect(rankCommands(cmds, 'fvg').map(c => c.tradeId)).toEqual([1]);
  });
});
