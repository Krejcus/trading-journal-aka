import { describe, expect, it } from 'vitest';
import {
  analysisLevels, analysisTagOf, autoSaveAtStart, biasAt, emptyAnalysis, isAnalysisShown, phaseAt, sessionFacts, sessionWindow,
  type SessionAnalysisRecord,
} from '../lib/sessionAnalysis';

const NY = { startTime: '15:30', endTime: '22:00' };

describe('sessionAnalysis', () => {
  it('okno session je v pražském čase (zima UTC+1)', () => {
    const win = sessionWindow('2026-12-08', NY);
    expect(new Date(win.start * 1000).toISOString()).toBe('2026-12-08T14:30:00.000Z');
    expect(win.end - win.start).toBe(6.5 * 3600);
  });

  it('session přes půlnoc končí další den', () => {
    const win = sessionWindow('2026-12-08', { startTime: '23:00', endTime: '02:00' });
    expect(win.end - win.start).toBe(3 * 3600);
  });

  it('fáze před, během a po session', () => {
    const win = { start: 100, end: 200 };
    expect(phaseAt(win, 99)).toBe('pre');
    expect(phaseAt(win, 100)).toBe('during');
    expect(phaseAt(win, 200)).toBe('after');
  });

  it('bias v čase bere původní a pak změny během session', () => {
    const record = { bias: 'L' as const, biasChanges: [{ at: 300, bias: 'S' as const, why: 'b' }, { at: 150, bias: 'N' as const, why: 'a' }] };
    expect(biasAt(record, 100)).toBe('L');
    expect(biasAt(record, 200)).toBe('N');
    expect(biasAt(record, 400)).toBe('S');
  });

  it('automatické schování X minut po konci, ruční volba vyhrává, −1 = nikdy', () => {
    const win = { start: 0, end: 1000 };
    expect(isAnalysisShown({ visibility: 'auto' }, win, 1000 + 14 * 60, 15)).toBe(true);
    expect(isAnalysisShown({ visibility: 'auto' }, win, 1000 + 15 * 60, 15)).toBe(false);
    expect(isAnalysisShown({ visibility: 'auto' }, win, 99_999, -1)).toBe(true);
    expect(isAnalysisShown({ visibility: 'shown' }, win, 99_999, 0)).toBe(true);
    expect(isAnalysisShown({ visibility: 'hidden' }, win, 10, 15)).toBe(false);
  });

  it('při startu session se rozpracovaná analýza uloží, prázdná ne', () => {
    const win = { start: 100, end: 200 };
    const empty = emptyAnalysis('2026-12-08', 'ny', 0);
    expect(autoSaveAtStart(empty, win, 150)).toBe(empty);
    const draft: SessionAnalysisRecord = { ...empty, bias: 'L' };
    expect(autoSaveAtStart(draft, win, 99)).toBe(draft);
    const saved = autoSaveAtStart(draft, win, 150);
    expect(saved.savedAt).toBe(100);
    expect(saved.savedAutomatically).toBe(true);
  });

  it('značka analýzy a levely z běžných kreseb grafu', () => {
    const drawings = [
      { id: 'h', tool: 'HorizontalLine', points: [{ time: 1, price: 120 }], style: { text: 'PDH', analysis: { id: 'd:ny' } } },
      { id: 'r', tool: 'Rectangle', points: [{ time: 1, price: 96 }, { time: 2, price: 90 }], style: { analysis: { id: 'd:ny', addedAt: 50 } } },
      { id: 't', tool: 'TrendLine', points: [{ time: 1, price: 1 }, { time: 2, price: 2 }], style: { analysis: { id: 'd:ny' } } },
    ];
    expect(analysisTagOf(drawings[1])).toEqual({ id: 'd:ny', addedAt: 50 });
    expect(analysisTagOf({ style: { color: 'red' } })).toBeNull();
    expect(analysisLevels(drawings)).toEqual([
      { id: 'h', kind: 'level', p1: 120, text: 'PDH' },
      { id: 'r', kind: 'zone', p1: 90, p2: 96, addedAt: 50 },
    ]);
  });

  it('fakta session: pohyb, zasažené levely, původní i upravený bias', () => {
    const win = { start: 1000, end: 1300 };
    const candles = [
      { time: 900, open: 50, high: 200, low: 0, close: 50 },
      { time: 1000, open: 100, high: 110, low: 95, close: 105 },
      { time: 1100, open: 105, high: 140, low: 104, close: 138 },
      { time: 1200, open: 138, high: 139, low: 120, close: 130 },
    ];
    const record: SessionAnalysisRecord = {
      ...emptyAnalysis('d', 'ny', 0), bias: 'S',
      biasChanges: [{ at: 1150, bias: 'L', why: 'break' }],
    };
    const levels = [
      { id: '1', kind: 'level' as const, p1: 120 },
      { id: '2', kind: 'level' as const, p1: 150 },
      { id: '3', kind: 'zone' as const, p1: 90, p2: 96 },
    ];
    const facts = sessionFacts(candles, win, record, levels, 5000);
    expect(facts?.move).toBe(30);
    expect(facts?.originalOk).toBe(false);
    expect(facts?.finalBias).toBe('L');
    expect(facts?.finalOk).toBe(true);
    expect(facts?.touched.map(d => d.id)).toEqual(['1', '3']);
  });
});
