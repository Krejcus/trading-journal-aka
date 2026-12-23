import { describe, expect, it } from 'vitest';
import { tradingDayKey } from '../services/liquidityLevels';
import { calculateIndicators, timeframeBucketStart } from '../services/marketDataCalculations';
import { newYorkSessionHour } from '../services/sessionCalendar';

const sec = (iso: string) => Date.parse(iso) / 1000;
const clock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
});
function reference(t: number) {
  const part = Object.fromEntries(clock.formatToParts(t * 1000).map(p => [p.type, p.value]));
  const hour = Number(part.hour);
  const local = new Date(Date.UTC(+part.year, +part.month - 1, +part.day + Number(hour >= 18)));
  const day = local.toISOString().slice(0, 10);
  local.setUTCDate(local.getUTCDate() + 1 - (local.getUTCDay() || 7));
  return { hour, day, week: local.toISOString().slice(0, 10) };
}

describe('New York session day and week', () => {
  it.each(['2024-02-29T23:00Z', '2026-03-08T07:00Z', '2026-11-01T06:00Z',
    '2026-12-31T23:00Z', '2025-08-31T22:00Z', '2026-03-15T22:00Z'])('matches a per-instant clock around %s', iso => {
    const anchor = sec(iso);
    for (let i = -36; i <= 36; i++) {
      for (const second of [0, 1, 1800, 3599]) {
        const t = anchor + i * 3600 + second;
        const expected = reference(t);
        const actual = newYorkSessionHour(t);
        expect(actual).toEqual(expected);
        expect(tradingDayKey(t)).toBe(expected.day);
        expect(timeframeBucketStart(t, 'W')).toBe(sec(expected.week + 'T00:00Z') - 21600);
        expect(timeframeBucketStart(t, 'M')).toBe(sec(expected.day.slice(0, 7) + '-01T00:00Z') - 21600);
      }
    }
  });
  it('keeps new days and weeks distinct on an unsampled Sunday opening', () => {
    const times = ['2026-03-06T20:59Z', '2026-03-08T21:59Z', '2026-03-08T22:00Z', '2026-03-09T22:00Z'];
    const bars = times.map((iso, i) => ({ time: sec(iso), open: 100 + i, high: 110 + i, low: 99, close: 101, volume: 5 }));
    const indicators = calculateIndicators(bars);
    expect(indicators.dayOpen.map(p => p.value)).toEqual([100, 101, 102, 103]);
    expect(indicators.weekOpen.map(p => p.value)).toEqual([100, 100, 102, 102]);
    expect(indicators.pwh.map(p => p.value)).toEqual([111, 111]);
  });
  it('shares only wall clock fields within one UTC hour', () => {
    const a = sec('2026-11-01T05:33Z');
    expect(newYorkSessionHour(a)).toBe(newYorkSessionHour(a + 60));
    expect(newYorkSessionHour(a)).not.toBe(newYorkSessionHour(a + 3600));
  });
});
