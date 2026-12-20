import {
  aggregateCandles,
  calculateMarketStructure,
  findFairValueGaps,
  timeframeBucketStart,
  type MarketCandle,
  type MarketTimeframe,
} from './marketDataCalculations';
import { tradingDayKey, calculateSessionVwap } from './liquidityLevels';
import type { MentorBar } from './replayMentor';
import type { Principle } from './replayStrategy';

type Tape = readonly (MentorBar & { volume?: number })[];
const round = (p: number) => Math.round(p * 100) / 100;
const minutes = { '1m': 1, '5m': 5, '15m': 15, '1h': 60, '4h': 240 } as const;
export type EvidenceFrame = keyof typeof minutes;

// Project first, compute second. This function owns the only reference to the original
// tape. A historical calculation cannot read the final value of an unfinished HTF bar.
export function minuteEnd(input: Tape, through: number) {
  let low = 0,
    high = input.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (input[mid].time <= through) low = mid + 1;
    else high = mid;
  }
  return low;
}
export function closedTape(input: Tape, through: number): MarketCandle[] {
  if (!Number.isSafeInteger(through) || through <= 0 || through > 253402300799) return [];
  const seen = new Map<number, MarketCandle | null>();
  const end = minuteEnd(input, through);
  for (let i = minuteEnd(input, through - 7 * 86400 - 1); i < end; i++) {
    const b = input[i];
    const time = b.time;
    if (time > through || time < through - 7 * 86400 || time <= 0 || !Number.isInteger(time) || time % 60)
      continue;
    const { open, high, low, close, volume } = b;
    if (
      seen.has(time) ||
      ![open, high, low, close].every(Number.isFinite) ||
      high < Math.max(open, close) ||
      low > Math.min(open, close)
    ) {
      seen.set(time, null);
      continue;
    }
    seen.set(time, {
      time,
      open,
      high,
      low,
      close,
      volume: typeof volume === 'number' && Number.isFinite(volume) && volume >= 0 ? volume : NaN,
    });
  }
  return [...seen.values()].filter((b): b is MarketCandle => !!b).sort((a, b) => a.time - b.time);
}
function range(list: MarketCandle[]) {
  if (!list.length) return;
  return {
    high: Math.max(...list.map((b) => b.high)),
    low: Math.min(...list.map((b) => b.low)),
    bars: list.length,
    from: list[0].time,
    to: list.at(-1)!.time,
  };
}
function session(tape: MarketCandle[], through: number) {
  const day = tradingDayKey(through);
  let start = tape.length;
  while (start > 0 && tradingDayKey(tape[start - 1].time) === day) start--;
  let previous = start;
  if (start > 0) {
    const prior = tradingDayKey(tape[start - 1].time);
    while (previous > 0 && tradingDayKey(tape[previous - 1].time) === prior) previous--;
  }
  const visible = tape.slice(start);
  const recent = range(visible);
  const complete =
    !!recent &&
    tradingDayKey(recent.from - 60) !== day &&
    recent.to === through &&
    (recent.to - recent.from) / 60 + 1 === visible.length;
  const levels = {
    currentObserved: recent,
    priorObserved: range(tape.slice(previous, start)),
    continuousFromOpen: complete,
  };
  if (
    !visible.length ||
    !visible.every((b) => Number.isFinite(b.volume)) ||
    !visible.some((b) => b.volume > 0)
  )
    return { levels, vwap: undefined };
  const calc = calculateSessionVwap(visible, { dev1Multiplier: 1, dev2Multiplier: 2 });
  const i = visible.length - 1;
  const at = (index: number) => ({
    mean: round(calc.vwap[index].value),
    upper1: round(calc.upper1[index].value),
    lower1: round(calc.lower1[index].value),
    upper2: round(calc.upper2[index].value),
    lower2: round(calc.lower2[index].value),
  });
  const reactions = visible.slice(-20).flatMap((b, j, arr) => {
    const ix = visible.length - arr.length + j;
    if (ix < 2 || calc.upper1[ix].value === calc.lower1[ix].value) return [];
    return (['upper1', 'lower1', 'upper2', 'lower2'] as const).flatMap((band) => {
      const level = calc[band][ix].value;
      if (b.high < level || b.low > level || (band.startsWith('upper') ? b.close >= level : b.close <= level))
        return [];
      return [{ time: b.time, band, level: round(level) }];
    });
  });
  return {
    levels,
    vwap: {
      ...at(i),
      basis: 'HLC3 • CME 18:00 NY',
      partialSession: !complete,
      touchesClosingInside: reactions.slice(-6),
    },
  };
}
function swing(list: MarketCandle[], kind: 'high' | 'low') {
  const high = kind === 'high';
  for (let i = list.length - 3; i >= 2; i--) {
    const price = list[i][kind];
    if (![-2, -1, 1, 2].every((k) => (high ? list[i + k].high < price : list[i + k].low > price))) continue;
    const last = list.at(-1)!;
    const intact = list.slice(i + 3, -1).every((b) => (high ? b.high <= price : b.low >= price));
    return {
      time: list[i].time,
      price,
      confirmedOn: list[i + 2].time,
      sweptOnLast:
        intact && (high ? last.high > price && last.close < price : last.low < price && last.close > price),
    };
  }
}
function frame(tape: MarketCandle[], tf: EvidenceFrame, through: number) {
  const n = minutes[tf];
  const counts = new Map<number, number>();
  if (n > 1)
    for (const bar of tape) {
      const t = timeframeBucketStart(bar.time, tf as MarketTimeframe);
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
  const complete =
    n === 1
      ? tape
      : aggregateCandles(tape, tf).filter(
          (b) => counts.get(b.time) === n && b.time + (n - 1) * 60 <= through,
        );
  // Do not infer a gap, swing or break across a data hole or an overnight closure.
  let start = complete.length - 1;
  while (
    start > 0 &&
    complete.length - start < 240 &&
    complete[start].time - complete[start - 1].time === n * 60
  )
    start--;
  const tail = complete.slice(Math.max(start, 0));
  const last = tail.at(-1);
  const fresh = !!last && last.time + n * 60 > through - (n - 1) * 60;
  const structure = calculateMarketStructure(tail)
    .slice(-3)
    .map(({ type, direction, pivotTime, breakTime, price }) => ({
      type,
      direction,
      pivotTime,
      breakTime,
      price,
    }));
  const gaps = last
    ? findFairValueGaps(tail)
        .filter((g) => !g.mitigated)
        .map((g) => {
          const remaining = g.mitigationSteps.at(-1);
          const before = remaining?.time === last.time ? g.mitigationSteps.at(-2) : remaining;
          const beforeLastTop = before?.remainingTop ?? g.top;
          const beforeLastBottom = before?.remainingBottom ?? g.bottom;
          const remainingTop = remaining?.remainingTop ?? g.top;
          const remainingBottom = remaining?.remainingBottom ?? g.bottom;
          return {
            direction: g.direction,
            from: g.startTime,
            top: g.top,
            bottom: g.bottom,
            beforeLastTop,
            beforeLastBottom,
            remainingTop,
            remainingBottom,
            touched: g.touched,
            retestOnLast:
              g.startTime < last.time && last.high >= beforeLastBottom && last.low <= beforeLastTop,
            distance: round(Math.max(0, last.close - remainingTop, remainingBottom - last.close)),
          };
        })
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 3)
    : [];
  return {
    frame: tf,
    minutes: n,
    continuousBars: tail.length,
    fresh,
    candles: complete
      .slice(n === 1 ? -12 : -8)
      .map(({ time, open, high, low, close }) => [time, open, high, low, close]),
    structure,
    openFVG: gaps,
    fractalHigh: swing(tail, 'high'),
    fractalLow: swing(tail, 'low'),
  };
}
export function marketEvidence(bars: Tape, through: number) {
  const tape = closedTape(bars, through);
  if (!tape.length) return;
  const [m1, m5, m15, h1, h4] = (['1m', '5m', '15m', '1h', '4h'] as const).map((tf) =>
    frame(tape, tf, through),
  );
  return {
    through,
    lastMinute: tape.at(-1)!.time,
    format: '[start,open,high,low,close], only complete buckets, timestamps in seconds',
    ...session(tape, through),
    m1,
    m5,
    m15,
    h1,
    h4,
  };
}
export type Evidence = NonNullable<ReturnType<typeof marketEvidence>>;
export function currentClues(e: Evidence, side?: 'buy' | 'sell') {
  const result = new Set<Principle>();
  if (e.through !== e.lastMinute) return result;
  const direction = side === 'buy' ? 'bullish' : side === 'sell' ? 'bearish' : undefined;
  const aligns = (d: string) => !direction || direction === d;
  for (const [f, key] of [
    [e.m5, 'bias5'],
    [e.m15, 'bias15'],
    [e.h1, 'bias1h'],
  ] as const) {
    const br = f.structure.at(-1);
    if (f.fresh && br && aligns(br.direction)) result.add(key);
  }
  for (const f of [e.m1, e.m5]) {
    if (!f.fresh) continue;
    const recent = f.structure.filter(
      (b) => b.breakTime >= e.through - (f.minutes * 6 - 1) * 60 && aligns(b.direction),
    );
    for (const b of recent) result.add(b.type === 'CHoCH' ? 'choch' : 'bos');
    if (f.openFVG.some((g) => g.retestOnLast && aligns(g.direction))) {
      result.add('fvg');
      if (f === e.m5) result.add('fvg5');
    }
    if ((side !== 'buy' && f.fractalHigh?.sweptOnLast) || (side !== 'sell' && f.fractalLow?.sweptOnLast))
      result.add('sweep');
  }
  if (e.vwap && !e.vwap.partialSession)
    for (const t of e.vwap.touchesClosingInside) {
      if (t.time < e.through - 15 * 60 || (side && t.band.startsWith('upper') !== (side === 'sell')))
        continue;
      result.add(t.band.endsWith('1') ? 'dev1' : 'dev2');
    }
  return result;
}
