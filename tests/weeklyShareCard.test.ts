import { describe, expect, it } from 'vitest';
import type { Trade } from '../types';
import { weeklyRecap } from '../lib/weeklyRecap';
import { fmtRShare, stripMoney, totalR, weeklyShareFileName } from '../lib/weeklyShareCard';

describe('weeklyShareFileName', () => {
  it('alphatrade-tyden-YYYY-MM-DD.png podle pondělí', () => {
    expect(weeklyShareFileName('2026-12-07')).toBe('alphatrade-tyden-2026-12-07.png');
    expect(weeklyShareFileName('2026-12-07T10:00:00')).toBe('alphatrade-tyden-2026-12-07.png');
    expect(weeklyShareFileName('')).toBe('alphatrade-tyden-neznamy.png');
  });
});

describe('stripMoney', () => {
  it('odstraní částky v $ a prázdné závorky', () => {
    expect(stripMoney('Nejvíc ti bral setup ORB (−$1,250 za 3 obch.) – zvaž ho vynechat.')).toBe('Nejvíc ti bral setup ORB (3 obch.) – zvaž ho vynechat.');
    expect(stripMoney('Po 2 ztrátách v řadě jsi pokračoval 2× (−$300) – po druhé ztrátě dne skonči.')).toBe('Po 2 ztrátách v řadě jsi pokračoval 2× – po druhé ztrátě dne skonči.');
    expect(stripMoney('Nejlíp ti šel VWAP (+$80) – dej mu přednost.')).toBe('Nejlíp ti šel VWAP – dej mu přednost.');
    expect(stripMoney('Čistý týden bez výrazných chyb – drž stejný proces.')).toBe('Čistý týden bez výrazných chyb – drž stejný proces.');
  });

  it('tipy z weeklyRecap po úpravě neobsahují $', () => {
    let seq = 0;
    const t = (day: string, h: number, pnl: number, signal: string): Trade => {
      const [y, mo, d] = day.split('-').map(Number);
      const at = new Date(y, mo - 1, d, h, 0).getTime();
      return { id: `s${++seq}`, accountId: 'a', signal, pnl, runUp: 0, drawdown: 0, date: day, direction: 'Long', timestamp: at, entryTime: at,
        duration: '5m', durationMinutes: 5, positionSize: 1, riskAmount: 100 } as Trade;
    };
    const r = weeklyRecap([
      t('2026-12-07', 9, -100, 'ORB'), t('2026-12-07', 10, -100, 'ORB'), t('2026-12-07', 11, -150, 'ORB'),
      t('2026-12-08', 10, 300, 'VWAP'),
    ], '2026-12-07')!;
    expect(r.tips.some(tip => tip.text.includes('$'))).toBe(true);
    for (const tip of r.tips) expect(stripMoney(tip.text)).not.toMatch(/\$/);
  });
});

describe('totalR / fmtRShare', () => {
  it('součet R jen přes obchody se známým R', () => {
    expect(totalR(0.5, 4)).toBe(2);
    expect(totalR(null, 0)).toBeNull();
    expect(totalR(1, 0)).toBeNull();
    expect(fmtRShare(2)).toBe('+2,00R');
    expect(fmtRShare(-0.5, 1)).toBe('−0,5R');
    expect(fmtRShare(null)).toBe('–');
  });
});
