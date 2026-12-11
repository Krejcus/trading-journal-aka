import { describe, expect, it } from 'vitest';
import type { Trade } from '../types';
import { continuationsAfterLosses, setupKeys, shiftWeek, tradedWeeks, weekStart, weeklyRecap } from '../lib/weeklyRecap';

let seq = 0;
const trade = (day: string, h: number, m: number, pnl: number, extra: Partial<Trade> = {}): Trade => {
  const [y, mo, d] = day.split('-').map(Number);
  const at = new Date(y, mo - 1, d, h, m).getTime();
  return {
    id: `w${++seq}`, accountId: 'a', signal: 'Setup A', pnl, runUp: 0, drawdown: 0, date: day, direction: 'Long', timestamp: at, entryTime: at,
    duration: '5m', durationMinutes: 5, positionSize: 1, riskAmount: 100, ...extra,
  } as Trade;
};

describe('weekStart / shiftWeek', () => {
  it('vrací pondělí týdne (neděle patří do končícího týdne)', () => {
    expect(weekStart('2026-12-07')).toBe('2026-12-07'); // pondělí
    expect(weekStart('2026-12-11')).toBe('2026-12-07'); // pátek
    expect(weekStart('2026-12-13')).toBe('2026-12-07'); // neděle
    expect(weekStart('2026-12-14')).toBe('2026-12-14');
    expect(shiftWeek('2026-12-07', -1)).toBe('2026-11-30');
  });
});

describe('setupKeys', () => {
  it('jen signal, jinak Bez setupu (štítky nejsou setup — stejně jako Rozpad výkonu a Scorecard)', () => {
    expect(setupKeys(trade('2026-12-07', 10, 0, 1, { signal: ' ORB ' }))).toEqual(['ORB']);
    expect(setupKeys(trade('2026-12-07', 10, 0, 1, { signal: '', tags: ['VWAP', 'VWAP', 'FVG'] }))).toEqual(['Bez setupu']);
    expect(setupKeys(trade('2026-12-07', 10, 0, 1, { signal: '' }))).toEqual(['Bez setupu']);
  });
});

describe('continuationsAfterLosses', () => {
  it('počítá obchody po 2 ztrátách v řadě v rámci dne', () => {
    const list = [
      trade('2026-12-08', 10, 0, -50), trade('2026-12-08', 10, 10, -50),
      trade('2026-12-08', 10, 20, -40), trade('2026-12-08', 10, 30, 30),
      trade('2026-12-09', 10, 0, -50), trade('2026-12-09', 10, 10, 100), trade('2026-12-09', 10, 20, -10),
    ];
    // 3. obchod (po 2 ztrátách) a 4. (po 3 ztrátách); úterý sérii nemá
    expect(continuationsAfterLosses(list)).toEqual({ count: 2, net: -10 });
  });
  it('BE sérii nepřeruší (stejně jako Kdy přestat), výhra ano', () => {
    const list = [
      trade('2026-12-08', 10, 0, -50), trade('2026-12-08', 10, 10, 0), trade('2026-12-08', 10, 20, -50),
      trade('2026-12-08', 10, 30, -20),
      trade('2026-12-09', 10, 0, -50), trade('2026-12-09', 10, 10, -50), trade('2026-12-09', 10, 20, 40), trade('2026-12-09', 10, 30, -5),
    ];
    // po BE zůstávají 2 ztráty v řadě → −20 se počítá; výhra 9. 12. sérii vynuluje (−5 ne)
    expect(continuationsAfterLosses(list)).toEqual({ count: 2, net: 40 - 20 });
  });
});

describe('weeklyRecap', () => {
  it('bez obchodů vrací null', () => {
    expect(weeklyRecap([])).toBeNull();
  });

  it('výchozí je poslední týden s obchody; souhrn, dny, setupy a body', () => {
    const trades = [
      trade('2026-11-24', 10, 0, 100), // dřívější týden
      trade('2026-12-07', 10, 0, 300, { signal: 'ORB' }),
      trade('2026-12-07', 11, 0, -100, { signal: 'Fade' }),
      trade('2026-12-08', 10, 0, -150, { signal: 'Fade' }),
      trade('2026-12-08', 10, 10, -100, { signal: 'Fade' }),
      trade('2026-12-08', 10, 20, -50, { signal: 'ORB' }),
    ];
    const r = weeklyRecap(trades)!;
    expect(r.monday).toBe('2026-12-07');
    expect(r.sunday).toBe('2026-12-13');
    expect(r.metrics.trades).toBe(5);
    expect(r.metrics.net).toBe(-100);
    expect(r.tradingDays).toBe(2);
    expect(r.days).toHaveLength(7);
    expect(r.days[0]).toMatchObject({ label: 'Po', net: 200, trades: 2 });
    expect(r.bestDay?.day).toBe('2026-12-07');
    expect(r.worstDay?.day).toBe('2026-12-08');
    expect(r.bestSetup).toMatchObject({ key: 'ORB', net: 250 });
    expect(r.worstSetup).toMatchObject({ key: 'Fade', net: -350, trades: 3 });
    expect(r.afterLossStreak).toEqual({ count: 1, net: -50 });
    expect(r.baseline).toMatchObject({ weeks: 1, net: 100, trades: 1 });
    expect(r.tips.length).toBeGreaterThanOrEqual(1);
    expect(r.tips.length).toBeLessThanOrEqual(3);
    expect(r.tips[0].text).toContain('Fade');
    expect(r.tips.some(t => t.text.includes('Po 2 ztrátách v řadě jsi pokračoval 1×'))).toBe(true);
  });

  it('kopie obchodu na více účtech se počítají jednou', () => {
    const r = weeklyRecap([
      trade('2026-12-07', 10, 0, 100, { accountId: 'a' }),
      trade('2026-12-07', 10, 0, 100, { accountId: 'b' }),
    ])!;
    expect(r.metrics.trades).toBe(1);
    expect(r.metrics.net).toBe(200);
  });

  it('zvolený týden bez obchodů má prázdný souhrn', () => {
    const r = weeklyRecap([trade('2026-12-07', 10, 0, 100)], '2026-11-30')!;
    expect(r.metrics.trades).toBe(0);
    expect(r.bestDay).toBeNull();
    expect(tradedWeeks([trade('2026-12-07', 10, 0, 100)])).toEqual(['2026-12-07']);
  });

  it('čistý týden bez chyb dává pozitivní bod', () => {
    const r = weeklyRecap([trade('2026-12-07', 10, 0, 100, { signal: '' })])!;
    expect(r.tips).toEqual([{ tone: 'keep', text: expect.stringContaining('Čistý týden') }]);
  });
});
