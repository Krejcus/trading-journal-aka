import { isMarketTimeframe, timeframeBucketStart, timeframeMinutes } from './marketDataCalculations';
import type { Anchor, MentorBar, Context } from './replayMentor';

// Source series in the candle store are sorted by opening time. Reject duplicate
// minutes on either edge too, rather than silently relying on an arbitrary copy.
export function readMinutes(bars: readonly MentorBar[], start: number, count: number): MentorBar | undefined {
  if (
    !Number.isSafeInteger(start) ||
    start % 60 !== 0 ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 1440
  )
    return;
  let left = 0,
    right = bars.length;
  while (left < right) {
    const mid = (left + right) >>> 1;
    if (bars[mid].time < start) left = mid + 1;
    else right = mid;
  }
  if (left + count > bars.length) return;
  let high = -Infinity,
    low = Infinity;
  for (let i = 0; i < count; i++) {
    const b = bars[left + i];
    if (
      b.time !== start + i * 60 ||
      ![b.open, b.high, b.low, b.close].every(Number.isFinite) ||
      b.high < Math.max(b.open, b.close) ||
      b.low > Math.min(b.open, b.close)
    )
      return;
    high = Math.max(high, b.high);
    low = Math.min(low, b.low);
  }
  if (bars[left + count]?.time < start + count * 60) return;
  return { time: start, open: bars[left].open, high, low, close: bars[left + count - 1].close };
}

export type CandleEvidence =
  | { status: 'unsupported' | 'missing' }
  | {
      status: 'closed' | 'forming';
      bar: MentorBar;
      previous?: MentorBar;
      minutes: number;
      seen: number;
      through: number;
    };

export type MinuteSources = Partial<Record<'NQ' | 'MNQ', readonly MentorBar[]>>;

// The chart pointer is a user-selected price, never a quote. Resolve its own
// instrument and bucket, even when the execution instrument is different.
export function candleEvidence(
  anchor: Anchor,
  cursor: number,
  sources: MinuteSources,
): CandleEvidence | undefined {
  const { symbol, frame, time, price } = anchor;
  if (
    !Number.isSafeInteger(time) ||
    time < 0 ||
    !Number.isFinite(cursor) ||
    time > cursor ||
    !Number.isFinite(price) ||
    (symbol !== 'MNQ' && symbol !== 'NQ')
  )
    return;
  if (!isMarketTimeframe(frame) || !/^[0-9]+[mh]$/.test(frame)) return { status: 'unsupported' };
  const minutes = timeframeMinutes(frame);
  const bars = sources[symbol];
  if (!bars || timeframeBucketStart(time, frame) !== time) return { status: 'missing' };
  const seen = Math.min(minutes, Math.floor((cursor - time) / 60) + 1);
  const through = time + (seen - 1) * 60;
  if (timeframeBucketStart(through, frame) !== time) return { status: 'missing' };
  const bar = readMinutes(bars, time, seen);
  if (!bar) return { status: 'missing' };
  // No comparison across a session break or a truncated custom bucket.
  const prevStart = time - minutes * 60;
  const previous =
    timeframeBucketStart(prevStart, frame) === prevStart &&
    timeframeBucketStart(time - 60, frame) === prevStart
      ? readMinutes(bars, prevStart, minutes)
      : undefined;
  return { status: seen === minutes ? 'closed' : 'forming', bar, previous, minutes, seen, through };
}

export function evidenceLabel(e: CandleEvidence) {
  if (!('bar' in e))
    return e.status === 'unsupported'
      ? 'Rozbor je dostupný na minutových a hodinových grafech.'
      : 'Chybí souvislá a platná minutová data pro vybranou svíčku.';
  return e.status === 'closed' ? 'Uzavřená svíčka' : 'Rozpracovaná · ' + e.seen + ' z ' + e.minutes + ' min';
}

export function evidenceReply(e: CandleEvidence) {
  if (!('bar' in e)) return 'Označení ukládám bez výpočtu OHLC. ' + evidenceLabel(e);
  if (e.status === 'forming')
    return 'Vidím jen odkryté minuty. Konečný close ani návrat do rozpětí zatím nemůžu potvrdit.';
  const { bar: b, previous: p } = e;
  if (!p) return 'Pro srovnání nemám celou předchozí svíčku stejného intervalu.';
  const high = b.high > p.high,
    low = b.low < p.low;
  const span = 'Předchozí rozpětí bylo ' + p.low + ' až ' + p.high + '. ';
  const both = high && low ? 'Cena překročila obě hranice. Z OHLC nepoznám jejich pořadí. ' : '';
  if (b.close > p.high)
    return both + 'Svíčka zavřela ' + (b.close - p.high) + ' b. nad předchozím high ' + p.high + '.';
  if (b.close < p.low)
    return both + 'Svíčka zavřela ' + (p.low - b.close) + ' b. pod předchozím low ' + p.low + '.';
  const close =
    b.close === p.high
      ? 'přesně na předchozím high'
      : b.close === p.low
        ? 'přesně na předchozím low'
        : 'uvnitř předchozího rozpětí';
  if (both) return both + 'Zavřela ' + close + '.';
  if (high || low)
    return (
      (high ? 'Cena překročila předchozí high ' + p.high : 'Cena klesla pod předchozí low ' + p.low) +
      ' o ' +
      (high ? b.high - p.high : p.low - b.low) +
      ' b. a zavřela ' +
      close +
      '.'
    );
  return span + 'Svíčka ho nepřekročila a zavřela ' + close + '.';
}

// Do not label a plan written during a candle as pre-existing. A later
// revision, second pass or a plan for a different symbol cannot qualify.
export function planBeforeOpen(point: Anchor, ctx: Context) {
  if (point.symbol !== ctx.symbol || point.time > ctx.time) return;
  const known = ctx.versions.filter((v) => !v.replayed && v.time < point.time);
  const last = known.at(-1),
    other = known.at(-2);
  if (!last || (last.time === other?.time && last.written === other.written)) return;
  return { time: last.time, ...last.plan, bias: last.bias };
}

// Never join a retrospective selection with later replies, journal results,
// or the execution instrument's current prices.
export function evidencePrompt(point: Anchor, evidence: CandleEvidence, question: string, ctx?: Context) {
  return JSON.stringify({
    question,
    instrument: point.symbol,
    timeframe: point.frame,
    openTime: point.time,
    userMarkerPrice: point.price,
    selected: evidence,
    priorPlan: ctx && planBeforeOpen(point, ctx),
    scope:
      'Pouze označená svíčka, její předchůdkyně a případný plán před otevřením. Časy jsou začátky minut v unixových sekundách. Cena značky je ruční. U forming je close průběžný. Chybějící údaje nedoplňuj.',
  });
}
