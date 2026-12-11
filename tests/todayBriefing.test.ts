import { describe, expect, it } from 'vitest';
import type { Trade } from '../types';
import { computeTodayBriefing, localDayOf, rulesForToday } from '../lib/todayBriefing';
import type { DataRule } from '../lib/edgeInsights';

let seq = 0;
const trade = (day: string, h: number, m: number, pnl: number, extra: Partial<Trade> = {}): Trade => {
  const [y, mo, d] = day.split('-').map(Number);
  const at = new Date(y, mo - 1, d, h, m).getTime();
  return {
    id: `b${++seq}`, accountId: 'a', signal: 'Setup A', pnl, runUp: 0, drawdown: 0, date: day, direction: 'Long', timestamp: at, entryTime: at,
    duration: '5m', durationMinutes: 5, positionSize: 1, riskAmount: 100, ...extra,
  } as Trade;
};
const at = (day: string, h = 8) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, h).getTime(); };

describe('localDayOf', () => {
  it('místní den', () => {
    expect(localDayOf(new Date(2026, 11, 10, 23, 59).getTime())).toBe('2026-12-10');
  });
});

describe('rulesForToday', () => {
  const rules: DataRule[] = [
    { id: 'stop-streak', tone: 'stop', text: 'Po 2 ztrátách v řadě dnes konec.', evidence: '', limit: 2 },
    { id: 'avoid-weekday', tone: 'avoid', text: 'Pondělí: tvůj nejslabší den, zvaž menší riziko.', evidence: '' },
    { id: 'avoid-hour', tone: 'avoid', text: 'Mezi 10:00 a 11:00 neobchoduj.', evidence: '' },
    { id: 'focus-setup', tone: 'focus', text: 'Tvoje nejlepší hra.', evidence: '' },
  ];
  it('nejvýš 3, den v týdnu jen ve shodný den', () => {
    // 2026-12-11 je pátek
    expect(rulesForToday(rules, '2026-12-11').map(r => r.id)).toEqual(['stop-streak', 'avoid-hour', 'focus-setup']);
    // 2026-12-07 je pondělí
    expect(rulesForToday(rules, '2026-12-07').map(r => r.id)).toEqual(['stop-streak', 'avoid-weekday', 'avoid-hour']);
  });
});

describe('computeTodayBriefing', () => {
  it('bez obchodů: prázdný briefing', () => {
    const b = computeTodayBriefing([], at('2026-12-11'));
    expect(b.today).toBe('2026-12-11');
    expect(b.lastDay).toBeNull();
    expect(b.rules).toEqual([]);
    expect(b.todaySoFar.trades).toBe(0);
    expect(b.watch.pattern).toBeNull();
  });

  it('včera vs. poslední obchodní den, kopie jednou, nevzaté a budoucí vynechá', () => {
    const trades = [
      trade('2026-12-09', 9, 30, 100),
      trade('2026-12-10', 9, 30, -50),
      trade('2026-12-10', 9, 30, -50, { accountId: 'b' }), // kopie na druhém účtu
      trade('2026-12-10', 10, 0, 200, { executionStatus: 'Missed' }),
      trade('2026-12-12', 9, 0, 999), // budoucnost
    ];
    const b = computeTodayBriefing(trades, at('2026-12-11'));
    expect(b.lastDay).toMatchObject({ day: '2026-12-10', isYesterday: true, trades: 1, net: -100, losses: 1 });
    const monday = computeTodayBriefing(trades.slice(0, 4), at('2026-12-14'));
    expect(monday.lastDay?.isYesterday).toBe(false);
    expect(monday.lastDay?.day).toBe('2026-12-10');
  });

  it('dnes zatím: obchody, P&L a ztráty v řadě (kopie = jedno rozhodnutí)', () => {
    const trades = [
      trade('2026-12-11', 9, 30, 80),
      trade('2026-12-11', 10, 0, -40),
      trade('2026-12-11', 10, 0, -40, { accountId: 'b' }),
      trade('2026-12-11', 10, 30, -30),
    ];
    const b = computeTodayBriefing(trades, at('2026-12-11', 12));
    expect(b.todaySoFar).toMatchObject({ trades: 3, net: -30, wins: 1, losses: 2, lossStreak: 2 });
    expect(b.lastDay).toBeNull();
  });

  it('pravidla z historie a porušení posledního dne', () => {
    const trades: Trade[] = [];
    // 12 dní: první obchod výhra, po ztrátě další obchod ztráta → pravidlo „po ztrátě konec“ / limit obchodů.
    for (let i = 1; i <= 12; i++) {
      const day = `2026-11-${String(i + 10).padStart(2, '0')}`;
      trades.push(trade(day, 9, 30, -100), trade(day, 10, 0, -120), trade(day, 10, 30, -80));
    }
    const b = computeTodayBriefing(trades, at('2026-12-11'));
    expect(b.rules.length).toBeGreaterThan(0);
    expect(b.rules.length).toBeLessThanOrEqual(3);
    expect(b.rules[0].tone).toBe('stop');
    expect(b.lastDay?.day).toBe('2026-11-22');
    expect(b.lastDay?.broken).toBeGreaterThan(0);
  });

  it('pozor na: nejčastější vzorec a nejslabší hodina v posledních 10 dnech', () => {
    const trades: Trade[] = [];
    for (let i = 1; i <= 12; i++) {
      const day = `2026-11-${String(i + 10).padStart(2, '0')}`;
      // Ztráta a revenge vstup 2 min po ní.
      trades.push(trade(day, 9, 30, -100), trade(day, 9, 37, -60), trade(day, 14, 0, 300));
    }
    const b = computeTodayBriefing(trades, at('2026-12-11'));
    expect(b.watch.windowDays).toBe(10);
    expect(b.watch.pattern?.kind).toBe('revenge');
    expect(b.watch.pattern?.count).toBe(10);
    expect(b.watch.pattern?.days).toBe(10);
    expect(b.watch.weakSpot).toMatchObject({ kind: 'hour', label: '09:00', trades: 20, net: -1600 });
  });
});

describe('ztráty v řadě v briefingu', () => {
  it('BE sérii ztrát nepřeruší, výhra ano', async () => {
    const { computeTodayBriefing } = await import('../lib/todayBriefing');
    const mk = (id: number, h: number, pnl: number) => ({ id, accountId: 'a', signal: 'X', pnl, runUp: 0, drawdown: 0, date: '2026-12-10', direction: 'Long', timestamp: new Date(2026, 11, 10, h, 0).getTime(), entryTime: new Date(2026, 11, 10, h, 0).getTime(), duration: '5m', durationMinutes: 5, riskAmount: 100 } as never);
    const now = new Date(2026, 11, 10, 22, 0).getTime();
    expect(computeTodayBriefing([mk(1, 15, -100), mk(2, 16, 0)], now).todaySoFar.lossStreak).toBe(1);
    expect(computeTodayBriefing([mk(1, 15, -100), mk(2, 16, 50)], now).todaySoFar.lossStreak).toBe(0);
  });
});
