import { updateFairValueGapAccumulator, updateMarketStructureAccumulator, type FairValueGapAccumulator, type MarketStructureAccumulator, type MarketCandle } from './marketDataCalculations';
export interface VerifiedFvgState { state: FairValueGapAccumulator; input: Float64Array }
export interface VerifiedStructureState { state: MarketStructureAccumulator; input: Float64Array }

/** Tail checkpoints are safe only after verifying the complete unchanged prefix. */
function verifyPrefix(previous: { input: Float64Array } | null, candles: MarketCandle[]) {
  let reusable = !!previous && candles.length >= previous.input.length / 6;
  const input = new Float64Array(candles.length * 6);
  const prefixLength = Math.max(0, Math.min(candles.length, (previous?.input.length ?? 0) / 6) - 1);
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const offset = i * 6;
    input[offset] = c.time;
    input[offset + 1] = c.open;
    input[offset + 2] = c.high;
    input[offset + 3] = c.low;
    input[offset + 4] = c.close;
    input[offset + 5] = c.volume ?? NaN;
    // The full prefix still has to be checked, including historical edits.
    // Missing archive volume is stored as NaN by Float64Array.
    if (reusable && i < prefixLength) {
      const prior = previous!.input;
      if (c.time !== prior[offset] || c.open !== prior[offset + 1] ||
          c.high !== prior[offset + 2] || c.low !== prior[offset + 3] ||
          c.close !== prior[offset + 4] || !Object.is(input[offset + 5], prior[offset + 5])) {
        reusable = false;
      }
    }
  }
  return { reusable, input };
}
export function updateVerifiedFvg(previous: VerifiedFvgState | null, candles: MarketCandle[]): VerifiedFvgState {
  const { reusable, input } = verifyPrefix(previous, candles);
  return { state: updateFairValueGapAccumulator(reusable ? previous!.state : null, candles), input };
}
export function updateVerifiedStructure(previous: VerifiedStructureState | null, candles: MarketCandle[]): VerifiedStructureState {
  const { reusable, input } = verifyPrefix(previous, candles);
  return { state: updateMarketStructureAccumulator(reusable ? previous!.state : null, candles), input };
}
