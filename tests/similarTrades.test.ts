import { describe, expect, it } from 'vitest';
import type { Trade } from '../types';
import { entryMinuteOfDay, findSimilarTrades, instrumentRoot, similarMatchLabel } from '../lib/similarTrades';

let seq = 0;
/** Obchod se vstupem v místním čase (h:m). */
const trade = (day: string, h: number, m: number, pnl: number, extra: Partial<Trade> = {}): Trade => {
  const [y, mo, d] = day.split('-').map(Number);
  const at = new Date(y, mo - 1, d, h, m).getTime();
  return {
    id: `s${++seq}`, accountId: 'a', instrument: 'MNQ', symbol: 'MNQ', signal: 'Sweep + MSS', pnl, runUp: 0, drawdown: 0, date: day,
    direction: 'Long', timestamp: at, entryTime: at, duration: '5m', durationMinutes: 5, positionSize: 2, riskAmount: 100, ...extra,
  } as Trade;
};

describe('instrumentRoot / entryMinuteOfDay', () => {
  it('odstraní měsíc kontraktu a vrátí minuty od půlnoci', () => {
    expect(instrumentRoot({ instrument: 'MNQZ5' } as Trade)).toBe('MNQ');
    expect(instrumentRoot({ instrument: 'MES' } as Trade)).toBe('MES');
    expect(instrumentRoot({ instrument: '', symbol: '' } as Trade)).toBeNull();
    expect(entryMinuteOfDay(trade('2026-12-01', 15, 45, 0))).toBe(15 * 60 + 45);
  });
});

describe('findSimilarTrades', () => {
  it('vybere podobné, seřadí podle shody a spočítá souhrn', () => {
    const ref = trade('2026-12-10', 15, 30, 100);
    const full = trade('2026-12-01', 16, 0, 200);              // vše sedí
    const noTime = trade('2026-12-02', 19, 0, -100);           // setup+směr+instrument
    const otherSetup = trade('2026-12-03', 15, 40, -100, { signal: 'Break' }); // směr+čas+instrument = 5/8
    const weak = trade('2026-12-04', 9, 0, 300, { signal: 'Break', direction: 'Short', instrument: 'MES', symbol: 'MES' });
    const res = findSimilarTrades(ref, [ref, full, noTime, otherSetup, weak]);
    expect(res.criteria).toEqual(['setup', 'direction', 'time', 'instrument']);
    expect(res.matches.map(m => m.trade.id)).toEqual([full.id, noTime.id, otherSetup.id]);
    expect(res.matches[0].score).toBe(1);
    expect(similarMatchLabel(res.matches[0], res.criteria)).toBe('Plná shoda');
    expect(similarMatchLabel(res.matches[1], res.criteria)).toBe('Setup · Směr · Instrument');
    expect(res.metrics.trades).toBe(3);
    expect(res.metrics.net).toBe(0);
    expect(res.metrics.winRate).toBeCloseTo(100 / 3);
    expect(res.metrics.avgR).toBeCloseTo(0);
    expect(res.lowSample).toBe(true);
  });

  it('vynechá obchod sám, jeho kopie na jiných účtech a nevzaté obchody', () => {
    const ref = trade('2026-12-10', 15, 30, 100);
    const copy = trade('2026-12-10', 15, 30, 100, { accountId: 'b' });
    const missed = trade('2026-12-05', 15, 30, 500, { executionStatus: 'Missed' });
    const ok = trade('2026-12-04', 15, 30, 50);
    const res = findSimilarTrades(ref, [ref, copy, missed, ok]);
    expect(res.matches.map(m => m.trade.id)).toEqual([ok.id]);
  });

  it('kopie jiného obchodu sloučí do jednoho (P&L sečte)', () => {
    const ref = trade('2026-12-10', 15, 30, 100);
    const a = trade('2026-12-04', 15, 30, 50);
    const b = trade('2026-12-04', 15, 30, 50, { accountId: 'b' });
    const res = findSimilarTrades(ref, [ref, a, b]);
    expect(res.matches).toHaveLength(1);
    expect(res.metrics.net).toBe(100);
  });

  it('toleruje chybějící setup: kritérium se nepočítá', () => {
    const ref = trade('2026-12-10', 15, 30, 100, { signal: '' });
    const other = trade('2026-12-04', 15, 50, -40, { signal: 'Cokoli' });
    const res = findSimilarTrades(ref, [ref, other]);
    expect(res.criteria).toEqual(['direction', 'time', 'instrument']);
    expect(res.matches[0].score).toBe(1);
  });

  it('čas přes půlnoc a nejvýš 5 v top, vzorek ≥ 5 není malý', () => {
    const ref = trade('2026-12-10', 23, 40, 100);
    const others = Array.from({ length: 7 }, (_, i) => trade(`2026-11-0${i + 1}`, 0, 10 + i, 10));
    const res = findSimilarTrades(ref, [ref, ...others]);
    expect(res.matches).toHaveLength(7);
    expect(res.matches.every(m => m.matched.includes('time'))).toBe(true);
    expect(res.top).toHaveLength(5);
    expect(res.lowSample).toBe(false);
  });
});
