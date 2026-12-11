import { describe, expect, it } from 'vitest';
import type { Trade } from '../types';
import { buildReviewQueue, reviewPeriodRange } from '../lib/reviewQueue';

let seq = 0;
const trade = (day: string, h: number, m: number, pnl: number, extra: Partial<Trade> = {}): Trade => {
  const [y, mo, d] = day.split('-').map(Number);
  const at = new Date(y, mo - 1, d, h, m).getTime();
  return {
    id: `t${++seq}`, accountId: 'a', signal: 'Setup A', pnl, runUp: 0, drawdown: 0, date: day, direction: 'Long', timestamp: at, entryTime: at,
    duration: '5m', durationMinutes: 5, positionSize: 2, riskAmount: 100, notes: 'ok', screenshot: 'x.png', planAdherence: 'Yes', ...extra,
  } as Trade;
};
// Pátek 11. 12. 2026, poledne místního času.
const NOW = new Date(2026, 11, 11, 12, 0).getTime();

describe('reviewPeriodRange', () => {
  it('týden začíná pondělím, 30 dní včetně dneška', () => {
    expect(reviewPeriodRange('week', NOW)).toEqual({ from: '2026-12-07', to: '2026-12-11' });
    expect(reviewPeriodRange('30d', NOW)).toEqual({ from: '2026-11-12', to: '2026-12-11' });
  });
});

describe('buildReviewQueue', () => {
  it('velká ztráta pod −1R je první a má důvod big_loss', () => {
    const big = trade('2026-12-08', 15, 0, -250);
    const small = trade('2026-12-08', 17, 0, -50);
    const win = trade('2026-12-09', 15, 0, 150);
    const q = buildReviewQueue([big, small, win], { now: NOW });
    expect(q.items[0].id).toBe(big.id);
    expect(q.items[0].reasons[0].reason).toBe('big_loss');
    expect(q.items[0].r).toBeCloseTo(-2.5);
    // Zdokumentovaná výhra bez dalšího důvodu do fronty nepatří.
    expect(q.items.map(i => i.id)).not.toContain(win.id);
  });

  it('výhra s velkým zbytkem na stole a obchod mimo plán', () => {
    const left = trade('2026-12-09', 15, 0, 100, { mfeR: 4 });
    const captured = trade('2026-12-09', 16, 0, 200, { mfeR: 2.3 });
    const off = trade('2026-12-10', 15, 0, 80, { planAdherence: 'No', invalidReasons: ['FOMO'] });
    const q = buildReviewQueue([left, captured, off], { now: NOW });
    const byId = new Map(q.items.map(i => [i.id, i]));
    expect(byId.get(left.id)?.reasons[0].reason).toBe('left_on_table');
    expect(byId.has(captured.id)).toBe(false);
    expect(byId.get(off.id)?.reasons[0].reason).toBe('off_plan');
    expect(byId.get(off.id)?.reasons[0].detail).toContain('FOMO');
  });

  it('mimo plán podle sdílené definice: isValid false i Invalid se značkou Yes neplatí', () => {
    const invalid = trade('2026-12-10', 15, 0, 80, { planAdherence: undefined, isValid: false });
    const yes = trade('2026-12-10', 16, 0, 80, { planAdherence: 'Yes', executionStatus: 'Invalid' });
    const partial = trade('2026-12-10', 17, 0, 80, { planAdherence: 'Partial' });
    const byId = new Map(buildReviewQueue([invalid, yes, partial], { now: NOW }).items.map(i => [i.id, i]));
    expect(byId.get(invalid.id)?.reasons[0]).toMatchObject({ reason: 'off_plan', label: 'Mimo plán' });
    expect(byId.has(yes.id)).toBe(false);
    expect(byId.get(partial.id)?.reasons[0]).toMatchObject({ reason: 'off_plan', label: 'Částečně podle plánu' });
  });

  it('ztráta, po které přišel revenge vstup, i samotný revenge obchod', () => {
    const loss = trade('2026-12-08', 15, 0, -80, { durationMinutes: 5 });
    const revenge = trade('2026-12-08', 15, 7, -60);
    const q = buildReviewQueue([loss, revenge], { now: NOW });
    const byId = new Map(q.items.map(i => [i.id, i]));
    expect(byId.get(loss.id)?.reasons.some(r => r.reason === 'risk_pattern' && r.label.startsWith('Spustila'))).toBe(true);
    expect(byId.get(revenge.id)?.reasons[0]).toMatchObject({ reason: 'risk_pattern', label: 'Revenge vstup' });
  });

  it('chybějící poznámka/screenshot je jen doplňkový důvod; ztráta bez nich se objeví', () => {
    const bareWin = trade('2026-12-09', 15, 0, 60, { notes: '', screenshot: undefined });
    const bareLoss = trade('2026-12-09', 16, 0, -40, { notes: '', screenshot: undefined });
    const q = buildReviewQueue([bareWin, bareLoss], { now: NOW });
    expect(q.items.map(i => i.id)).toEqual([bareLoss.id]);
    expect(q.items[0].reasons[0]).toMatchObject({ reason: 'undocumented', label: 'Bez poznámky a screenshotu' });
  });

  it('sloučí kopie na víc účtech, vynechá nevzaté a obchody mimo období', () => {
    const a = trade('2026-12-08', 15, 0, -300, { accountId: 'a' });
    const b = trade('2026-12-08', 15, 0, -300, { accountId: 'b' });
    const missed = trade('2026-12-08', 16, 0, -500, { executionStatus: 'Missed' });
    const old = trade('2026-11-20', 15, 0, -400);
    const week = buildReviewQueue([a, b, missed, old], { now: NOW });
    expect(week.items).toHaveLength(1);
    expect(week.items[0].pnl).toBe(-600);
    expect(week.items[0].r).toBeCloseTo(-3);
    const month = buildReviewQueue([a, b, missed, old], { now: NOW, period: '30d' });
    expect(month.items.map(i => i.id)).toContain(old.id);
    expect(month.items.map(i => i.id)).not.toContain(missed.id);
  });

  it('ořízne na limit, ale počet kandidátů a minuty odpovídají', () => {
    const list = Array.from({ length: 12 }, (_, i) => trade('2026-12-09', 9 + Math.floor(i / 2), (i % 2) * 30, -150 - i * 10));
    const q = buildReviewQueue(list, { now: NOW });
    expect(q.items).toHaveLength(8);
    expect(q.candidates).toBe(12);
    expect(q.items[0].pnl).toBe(-260);
    expect(q.minutes).toBe(q.items.reduce((s, i) => s + i.minutes, 0));
    expect(q.minutes).toBeGreaterThan(0);
  });
});
