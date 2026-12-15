import { describe, expect, it } from 'vitest';
import { getRiskChartState, publishRiskChartState, riskShade, riskShadeLabel } from '../lib/liveRiskChartState';
import { DEFAULT_RISK_RULES, type RiskRules, type RiskStatus } from '../services/rithmic/riskRules';

const NOW = Date.parse('2026-12-15T08:23:26Z');
const status = (patch: Partial<RiskStatus> = {}, acc: Record<string, unknown> = {}, rules: Partial<RiskRules> = {}) => ({
  now: NOW, sessionEnd: NOW + 8 * 3_600_000, locked: null, pause: null, rules: { ...DEFAULT_RISK_RULES, enabled: true, ...rules },
  accounts: [{ account: 'A', streak: 1, cooldownUntil: null, ...acc }], ...patch,
}) as unknown as RiskStatus;
const cooldown = { ...DEFAULT_RISK_RULES.cooldown, when: 'all' as const, minutes: 5 };

describe('stav pravidel v LIVE grafu', () => {
  it('cooldown: začátek z délky, po druhé ztrátě dvojnásobek, jen účet grafu', () => {
    const until = NOW + 147_000;
    expect(riskShade(status({}, { cooldownUntil: until }, { cooldown }), 'A')).toEqual({ kind: 'cooldown', from: until - 300_000, to: until });
    expect(riskShade(status({}, { cooldownUntil: until, streak: 2 }, { cooldown }), 'A')?.from).toBe(until - 600_000);
    expect(riskShade(status({}, { cooldownUntil: until }, { cooldown }), 'B')).toBeNull();
    expect(riskShade(status({}, { cooldownUntil: NOW }, { cooldown }), 'A')).toBeNull();
  });
  it('zámek má přednost před pauzou a platí i s vypnutými pravidly', () => {
    const pause = { until: NOW + 600_000, reason: 'x' };
    expect(riskShade(status({ pause }), 'A')).toEqual({ kind: 'pause', from: NOW - 600_000, to: NOW + 600_000 });
    expect(riskShade(status({ pause, locked: { at: NOW - 1, reason: 'ručně' } }, {}, { enabled: false }), 'A')?.kind).toBe('lock');
  });
  it('štítky a konec odpočtu', () => {
    expect(riskShadeLabel({ kind: 'cooldown', from: 0, to: NOW + 161_000 }, NOW)).toBe('Cooldown 2:41');
    expect(riskShadeLabel({ kind: 'pause', from: 0, to: Date.parse('2026-12-15T09:15:00Z') }, NOW)).toBe('Pauza do 10:15');
    expect(riskShadeLabel({ kind: 'lock', from: 0, to: NOW + 1 }, NOW)).toBe('Den zamčený');
    expect(riskShadeLabel({ kind: 'cooldown', from: 0, to: NOW }, NOW)).toBeNull();
  });
  it('kolísání zpoždění zpráv nevyvolá překreslení', () => {
    const base = { shade: null, zones: null, entryBlocked: true };
    publishRiskChartState({ ...base, clockOffset: 5_000 });
    const first = getRiskChartState();
    publishRiskChartState({ ...base, clockOffset: 5_400 });
    expect(getRiskChartState()).toBe(first);
    publishRiskChartState(null);
    expect(getRiskChartState()).toMatchObject({ entryBlocked: false, clockOffset: 0 });
  });
});
