import { describe, expect, it } from 'vitest';
import { aggregate, parseCsv, scan, summarize, toCsv, type Bar } from '../scripts/setup-scanner/scanner';

// 1m svíčky z bodů (čas UTC, cena) lineárně mezi nimi.
function path(points: Array<[string, number]>): Bar[] {
  const bars: Bar[] = [];
  for (let k = 0; k < points.length - 1; k++) {
    const [t0, p0] = points[k], [t1, p1] = points[k + 1];
    const s0 = Date.parse(t0) / 1000, s1 = Date.parse(t1) / 1000;
    const steps = Math.max(1, (s1 - s0) / 60);
    for (let i = 0; i < steps; i++) {
      const o = p0 + ((p1 - p0) * i) / steps, c = p0 + ((p1 - p0) * (i + 1)) / steps;
      bars.push({ t: s0 + i * 60, o, c, h: Math.max(o, c), l: Math.min(o, c), v: 10 });
    }
  }
  return bars;
}

describe('skener setupu', () => {
  // Předchozí obchodní den (7. 1. 2025): rozsah 90–100. Asie kolem 95. Londýn 8. 1.: knot nad PDH 100,
  // zavření zpět, propad (medvědí FVG na 5m), návrat do FVG, 1m změna struktury dolů, pád na 2R.
  const bars = path([
    ['2025-01-06T23:00:00Z', 95], ['2025-01-07T06:00:00Z', 100], ['2025-01-07T12:00:00Z', 90], ['2025-01-07T21:59:00Z', 95],
    ['2025-01-07T23:00:00Z', 95], ['2025-01-08T07:59:00Z', 95.5], ['2025-01-08T08:00:00Z', 96],
    ['2025-01-08T08:02:00Z', 101], ['2025-01-08T08:05:00Z', 98], ['2025-01-08T08:10:00Z', 94], ['2025-01-08T08:13:00Z', 92.5],
    ['2025-01-08T08:15:00Z', 93], ['2025-01-08T08:19:00Z', 95], ['2025-01-08T08:21:00Z', 94], ['2025-01-08T08:24:00Z', 95.25],
    ['2025-01-08T08:27:00Z', 93.5], ['2025-01-08T09:30:00Z', 78], ['2025-01-08T12:00:00Z', 80],
  ]);

  it('najde deviaci PDH s FVG a 1m změnou struktury a vyhodnotí ji v R', () => {
    const rows = scan(bars);
    const hit = rows.find(r => r.windowName === 'Londýn' && r.level === 'PDH');
    expect(hit).toBeTruthy();
    expect(hit!.direction).toBe('Short');
    expect(hit!.pragueTime.startsWith('2025-01-08 09:')).toBe(true);
    expect(hit!.stop).toBeCloseTo(101.25);
    expect(hit!.exit).toBe('TP');
    expect(hit!.resultR).toBe(2);
    expect(hit!.reached2R).toBe(true);
  });

  it('nepouští dva obchody přes sebe a CSV má hlavičku šablony', () => {
    const rows = scan(bars);
    for (let i = 1; i < rows.length; i++) expect(rows[i].entryT).toBeGreaterThanOrEqual(rows[i - 1].entryT + rows[i - 1].minutesInTrade * 60);
    const csv = toCsv(rows);
    expect(csv.split('\n')[0]).toContain('Vzal bych? (A+/B/ne)');
    expect(summarize(rows).n).toBe(rows.length);
  });

  it('agreguje a načte CSV s unix časem i ISO', () => {
    expect(aggregate(bars.slice(0, 10), 5)).toHaveLength(2);
    const parsed = parseCsv('time,open,high,low,close,volume\n2025-01-08T08:00:00Z,1,2,0.5,1.5,3\n1736323260,1.5,2,1,1.25,1\n');
    expect(parsed).toHaveLength(2);
    expect(parsed[1].t).toBe(1736323260);
  });

  it('nevstupuje dřív, než se uzavře deviace (bez pohledu dopředu)', () => {
    const rows = scan(bars);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.entryT).toBeGreaterThanOrEqual(r.deviationT + r.deviationTf * 60);
  });
});
