import { useEffect, useMemo } from 'react';
import type { RiskStatus } from '../../services/rithmic/riskRules';
import { publishChartRiskWindows } from '../../lib/liveRiskWindows';
import { publishRiskChartState, riskShade } from '../../lib/liveRiskChartState';
import { liveLimitLinePrices } from '../LiveAccountBar';
import { riskLimitLeft } from './riskView';

/** Předá vrstvám grafu okna, stav pravidel a ceny pozice (jen zobrazení). Společné pro PC i telefon. */
export function usePublishRiskChart(input: {
  risk: { status: RiskStatus; at: number } | null; account: string | null;
  position: { side: 'long' | 'short'; quantity: number; entry: number; stop: number | null; target: number | null } | null;
  hasPosition: boolean; pointValue: number; tickSize: number;
}): void {
  const { risk, account, position, hasPosition, pointValue, tickSize } = input;
  const key = JSON.stringify(position);
  const stable = useMemo(() => position, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!risk) return;
    publishChartRiskWindows(risk.status);
    const left = riskLimitLeft(risk, account, Date.now());
    const limit = stable && left !== null ? liveLimitLinePrices({ side: stable.side, quantity: stable.quantity, averagePrice: stable.entry, pointValue, tickSize, realizedToday: 0, dailyLossLimit: left }).dll : null;
    publishRiskChartState({
      shade: riskShade(risk.status, account),
      zones: stable ? { entry: stable.entry, stop: stable.stop, target: stable.target, limit } : null,
      entryBlocked: !hasPosition && Boolean(risk.status.accounts.find(item => item.account === account)?.problem),
      clockOffset: risk.status.now - risk.at,
    });
  }, [risk, account, stable, hasPosition, pointValue, tickSize]);
  // Bez spojení se službou stav nestárne v grafu dál.
  useEffect(() => {
    if (!risk) return undefined;
    const timer = window.setTimeout(() => publishRiskChartState(null), Math.max(0, 20_000 - (Date.now() - risk.at)));
    return () => window.clearTimeout(timer);
  }, [risk]);
  useEffect(() => () => publishRiskChartState(null), []);
}
