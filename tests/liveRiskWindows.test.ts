import { describe, expect, it } from 'vitest';
import { getChartRiskWindows, pragueTimeOnDay, publishChartRiskWindows, riskChartDay } from '../lib/liveRiskWindows';
import { DEFAULT_RISK_RULES, type RiskStatus } from '../services/rithmic/riskRules';

const w = (id: string, from: string, to: string) => ({ id, name: id, from, to });
const iso = (at: number) => new Date(at).toISOString();
const now = Date.parse('2026-12-15T05:40:00Z');

describe('obchodní okna v LIVE grafu', () => {
  it('šrafuje dnešek mimo okna v pražském čase', () => {
    const day = riskChartDay([w('ny', '15:30', '17:00'), w('ldn', '09:00', '11:00')], now);
    expect(day.closed.map(p => [iso(p.from), iso(p.to)])).toEqual([
      ['2026-12-14T23:00:00.000Z', '2026-12-15T08:00:00.000Z'],
      ['2026-12-15T10:00:00.000Z', '2026-12-15T14:30:00.000Z'],
      ['2026-12-15T16:00:00.000Z', '2026-12-15T23:00:00.000Z'],
    ]);
    expect(day.starts.map(s => [s.label, iso(s.at)])).toEqual([['ldn 09:00', '2026-12-15T08:00:00.000Z'], ['ny 15:30', '2026-12-15T14:30:00.000Z']]);
  });
  it('překryv a navazující okna spojí, bez oken nic', () => {
    expect(riskChartDay([w('a', '09:00', '12:00'), w('b', '11:00', '13:00'), w('c', '13:00', '14:00')], now).closed).toHaveLength(2);
    expect(riskChartDay([], now).closed).toEqual([]);
  });
  it('den změny času: půlnoc i 9:00 sedí', () => {
    const at = Date.parse('2027-03-28T10:00:00Z');
    expect(iso(pragueTimeOnDay(at, 0))).toBe('2027-03-27T23:00:00.000Z');
    expect(iso(pragueTimeOnDay(at, 540))).toBe('2027-03-28T07:00:00.000Z');
    expect(iso(pragueTimeOnDay(at, 1440))).toBe('2027-03-28T22:00:00.000Z');
  });
  it('jen zapnutá pravidla a zapnutá okna; beze změny drží stejný odkaz', () => {
    const status = (enabled: boolean) => ({ rules: { ...DEFAULT_RISK_RULES, enabled, windows: { ...DEFAULT_RISK_RULES.windows, on: true } } }) as RiskStatus;
    publishChartRiskWindows(status(true));
    const first = getChartRiskWindows();
    expect(first).toHaveLength(2);
    publishChartRiskWindows(status(true));
    expect(getChartRiskWindows()).toBe(first);
    publishChartRiskWindows(status(false));
    expect(getChartRiskWindows()).toHaveLength(0);
  });
});
