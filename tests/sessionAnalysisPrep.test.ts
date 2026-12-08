import { describe, expect, it } from 'vitest';
import { emptyAnalysis } from '../lib/sessionAnalysis';
import { emptyPrep, mergeAnalysisMaps, prepWithAnalyses, recordFromPrep, recordsFromPreps } from '../lib/sessionAnalysisPrep';
import type { DailyPrep } from '../types';

const SESSIONS = [{ id: 'ny', name: 'New York', startTime: '15:30', endTime: '22:00', color: '#f97316' }];
const DAY = '2026-12-08';

describe('analýza session v ranní přípravě', () => {
  it('uloží záznam a propíše poznámku a bias do karty deníku', () => {
    const record = { ...emptyAnalysis(DAY, 'ny', 1), bias: 'L' as const, note: 'čekám na sweep PDL', noTrade: 'před 16:00' };
    const prep = prepWithAnalyses(undefined, DAY, [record], SESSIONS, 0);
    expect(prep.id).toBe(`prep_${DAY}`);
    expect(prep.sessionAnalyses?.ny?.noTrade).toBe('před 16:00');
    expect(prep.scenarios.sessions).toEqual([{ id: 'ny', label: 'New York', plan: 'čekám na sweep PDL', image: '', color: '#f97316', bias: 'Bullish' }]);
  });

  it('zachová ostatní obsah přípravy a obrázek karty', () => {
    const base: DailyPrep = { ...emptyPrep(DAY), mindsetState: 'klid', scenarios: { bullish: '', bearish: '', sessions: [{ id: 'ny', label: 'NY', plan: 'staré', image: 'url' }] } };
    const prep = prepWithAnalyses(base, DAY, [{ ...emptyAnalysis(DAY, 'ny', 1), note: 'nové' }], SESSIONS, 0);
    expect(prep.mindsetState).toBe('klid');
    expect(prep.scenarios.sessions?.[0]).toMatchObject({ plan: 'nové', image: 'url', label: 'NY' });
  });

  it('text psaný v deníku je poznámka analýzy, bias z deníku platí do uložení plánu', () => {
    const record = { ...emptyAnalysis(DAY, 'ny', 1), bias: 'L' as const, note: 'a' };
    const prep: DailyPrep = { ...prepWithAnalyses(undefined, DAY, [record], SESSIONS, 0) };
    prep.scenarios = { ...prep.scenarios, sessions: [{ ...prep.scenarios.sessions![0], plan: 'z deníku', bias: 'Bearish' }] };
    expect(recordFromPrep(prep, 'ny')).toMatchObject({ note: 'z deníku', bias: 'S' });
    const saved = { ...prep, sessionAnalyses: { ny: { ...record, savedAt: 100 } } };
    expect(recordFromPrep(saved, 'ny')?.bias).toBe('L');
    expect(Object.keys(recordsFromPreps([saved]))).toEqual([`${DAY}:ny`]);
  });

  it('starší verze přípravy nepřepíše novější analýzu', () => {
    const newer = { ...emptyAnalysis(DAY, 'ny', 1), note: 'nová', updatedAt: 200 };
    const older = { ...newer, note: 'stará', updatedAt: 100 };
    expect(mergeAnalysisMaps({ ny: newer }, { ny: older })?.ny.note).toBe('nová');
    expect(mergeAnalysisMaps({ ny: older }, { ny: newer })?.ny.note).toBe('nová');
    expect(mergeAnalysisMaps({ ny: newer }, undefined)?.ny.note).toBe('nová');
  });

  it('plán psaný jen v deníku se v grafu ukáže a první úprava v grafu ho nesmaže', () => {
    const journal: DailyPrep = { ...emptyPrep(DAY), scenarios: { bullish: '', bearish: '', sessions: [{ id: 'ny', label: 'NY', plan: 'z deníku', image: '', bias: 'Bearish' }] } };
    const hydrated = recordsFromPreps([journal])[`${DAY}:ny`];
    expect(hydrated).toMatchObject({ note: 'z deníku', bias: 'S' });
    const fresh = { ...emptyAnalysis(DAY, 'ny', 5), bias: 'L' as const };
    const saved = prepWithAnalyses(journal, DAY, [fresh], SESSIONS, 0);
    expect(saved.scenarios.sessions?.[0].plan).toBe('z deníku');
    expect(saved.sessionAnalyses?.ny.note).toBe('z deníku');
  });
});
