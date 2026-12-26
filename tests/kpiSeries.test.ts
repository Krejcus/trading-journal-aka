import { describe, expect, it } from 'vitest';
import { dayTotals, dipsOf, drawdownDips, periodColumns, rHistogram } from '../lib/kpiSeries';

const rows = (from: string, count: number, step: number) => Array.from({ length: count }, (_, i) => ({ date: new Date(Date.parse(`${from}T00:00:00Z`) + i * step * 86_400_000).toISOString(), value: i % 3 ? 10 : -5 }));
const total = (list: { value: number }[]) => list.reduce((sum, item) => sum + item.value, 0);

describe('data pro malé grafy v KPI', () => {
  it('sečte obchody jednoho dne a seřadí dny', () => {
    expect(dayTotals([{ date: '2026-03-02T15:00:00Z', value: 5 }, { date: '2026-03-01', value: 1 }, { date: '2026-03-02', value: -2 }, { date: '', value: 9 }])).toEqual([{ date: '2026-03-01', value: 1 }, { date: '2026-03-02', value: 3 }]);
  });
  it('volí úseky podle délky období a nic neztratí', () => {
    for (const [list, unit, size] of [[rows('2026-12-01', 10, 1), 'po dnech', 10], [rows('2026-12-01', 30, 1), 'po týdnech', 5], [rows('2026-01-01', 120, 3), 'po měsících', 12], [rows('2024-01-01', 300, 3), 'po letech', 3]] as const) {
      const made = periodColumns([...list]); expect(made.unit).toBe(unit); expect(made.columns).toHaveLength(size); expect(total(made.columns)).toBe(total([...list]));
    }
    expect(periodColumns([]).columns).toEqual([]);
  });
  it('týden začíná pondělím', () => { expect(periodColumns(rows('2026-12-01', 30, 1)).columns[0].label).toBe('od 30. 11.'); });
  it('rok u měsíce píše jen když období přechází přes Nový rok', () => {
    expect(periodColumns(rows('2026-02-01', 100, 3)).columns[0].label).toBe('únor'); expect(periodColumns(rows('2025-10-01', 60, 3)).columns[0].label).toBe('10/2025');
  });
  it('nejhlubší propad přežije zhuštění', () => {
    const dips = dipsOf(rows('2026-01-01', 500, 1).map((r, i) => ({ ...r, value: i === 333 ? -900 : r.value })));
    expect(drawdownDips(dips)).toHaveLength(56); expect(Math.max(...drawdownDips(dips).map(d => d.depth))).toBe(Math.max(...dips.map(d => d.depth)));
  });
});

describe('rHistogram', () => {
  it('zařadí každý obchod právě jednou', () => {
    const results = [-2, -1.05, -1, -0.95, -0.5, -0.05, 0, 0.05, 0.4, 1, 1.99, 2, 2.99, 3, 8];
    const bins = rHistogram(results);
    expect(bins.reduce((sum, bin) => sum + bin.value, 0)).toBe(results.length);
    expect(bins.map(bin => bin.value)).toEqual([1, 3, 1, 3, 1, 2, 2, 2]);
  });
});
