import {
  aggregateCandles,
  calculateMarketStructure,
  findFairValueGaps,
  type MarketCandle,
} from './marketDataCalculations';
import { calculateSessionVwap, tradingDayKey } from './liquidityLevels';
import { closedTape } from './replayEvidence';
import type { MentorBar } from './replayMentor';
import type { ClosedEntry } from './replayReflection';

// A drawing is an observation about a *single* decision. There is deliberately
// no broker, drawing controller, order mutation or model coordinate in this API.
export type InkPoint = { time: number; price: number };
export type InkKind = 'band' | 'structure' | 'gap' | 'stop' | 'target' | 'variant' | 'missing' | 'missedGap';
export type ViewMode = 'setup' | 'risk' | 'skip';
export type InkChoice = {
  id: string;
  kind: InkKind;
  title: string;
  frame: '1m' | '5m';
  detail: string;
  question: string;
  from: InkPoint;
  to: InkPoint;
  focus: InkPoint;
  sources: number[];
  known: number;
  area?: { top: number; bottom: number; remaining?: [number, number] };
  touch?: InkPoint;
  halfTouch?: InkPoint;
  dashed?: boolean;
  relation?: string;
  reference?: InkPoint;
};
export type InkGroup = { kind: InkKind; choices: InkChoice[]; clarified?: boolean };
export type InkDecision = {
  source: string;
  run: string;
  time: number;
  event?: string;
  order?: string;
  skip?: string;
  side: 'sell' | 'buy';
  symbol: string;
  price?: number;
  stop?: number;
  target?: number;
  skipped?: boolean;
  reason?: string;
  analysis?: boolean;
};
export function inkDecision(e: ClosedEntry, reason?: string): InkDecision {
  const submitted = e.submitted;
  const immediate = !!e.skip || e.filledAt === e.time;
  return {
    source: e.source,
    event: e.event,
    order: e.order,
    skip: e.skip,
    run: e.run,
    time: e.time,
    side: e.side,
    symbol: e.symbol,
    price: submitted?.price ?? (immediate ? e.price : undefined),
    stop: e.skip ? e.stop : submitted?.stopLoss,
    target: e.skip ? e.target : submitted?.takeProfit,
    skipped: !!e.skip,
    reason,
  };
}
export const numberPrice = (v: number) =>
  v
    .toFixed(
      Math.abs(v * 8 - Math.round(v * 8)) < 0.0000001 && Math.abs(v * 4 - Math.round(v * 4)) > 0.0000001
        ? 3
        : 2,
    )
    .replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
const clock = new Intl.DateTimeFormat('cs-CZ', {
  timeZone: 'Europe/Prague',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
export const inkTime = (t: number) => clock.format(t * 1000);
const pt = (time: number, price: number) => ({ time, price });
function fiveMinutes(tape: MarketCandle[]) {
  const at = new Set(tape.map((b) => b.time));
  return aggregateCandles(tape, '5m').filter((b) => [0, 60, 120, 180, 240].every((s) => at.has(b.time + s)));
}
function pivots(bars: MarketCandle[], high: boolean) {
  // n=2 requires TWO subsequent observed candles. A gap cannot confirm a pivot.
  return bars
    .slice(2, -2)
    .flatMap((b, i) => {
      const seq = bars.slice(i, i + 5);
      return seq[4].time - seq[0].time === 240 &&
        seq.every((a) => a === b || (high ? a.high < b.high : a.low > b.low))
        ? [pt(b.time, high ? b.high : b.low)]
        : [];
    })
    .reverse();
}
export function inkTape(input: readonly MentorBar[], time: number) {
  const bars = closedTape(input, time);
  if (!bars.length || bars.at(-1)?.time !== time) return { bars: [] as MarketCandle[], bands: undefined };
  const day = tradingDayKey(time);
  let i = bars.length - 1;
  while (i && tradingDayKey(bars[i - 1].time) === day) i--;
  const today = bars.slice(i);
  const complete =
    tradingDayKey(today[0].time - 60) !== day &&
    today.at(-1)!.time - today[0].time === (today.length - 1) * 60 &&
    today.every((b) => Number.isFinite(b.volume) && b.volume >= 0) &&
    today.some((b) => b.volume > 0);
  const bands = complete ? calculateSessionVwap(today, { dev1Multiplier: 1, dev2Multiplier: 2 }) : undefined;
  // Calculations are tied to the same contiguous session as the signal.
  let start = today.length - 1;
  while (start && today[start].time - today[start - 1].time === 60) start--;
  return { bars: today.slice(start), bands };
}
export type SkipClue = 'missing' | 'missedGap';
export function skipClue(reason = ''): SkipClue | undefined {
  const s = reason
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (/\b(neceka|nepotreb|nechybe|stacil|nev[iy]m|nechtel|nemusel|nevyzad)/.test(s)) return;
  const waiting =
    /(?:\bchybe|\bchybi|\bceka|\bpotreb|\bneuzav|\bnezav|\bnebyl|\bnedoslo|\bbez |\bnevrat)/.test(s);
  if (!waiting) return;
  const close = /(?:uzavr|zavr|\bclose\b)/.test(s);
  const gap = /(?:navrat|vrat|retest|dotyk)/.test(s) && /\bfvg\b|fair value gap/.test(s);
  if (close === gap) return;
  if (gap) return 'missedGap';
  if (/vwap|odchylk|trendov|\bfvg\b|zonav|\d[,.]\d|\d{3,}/.test(s)) return;
  if (/nad|pod|high|low|maxim|minim|swing|fraktal/.test(s)) return 'missing';
}
type Slice = ReturnType<typeof inkTape>;
export function inkGroups(tape: Slice, d: InkDecision, mode: ViewMode, clarify?: SkipClue): InkGroup[] {
  const { bars, bands } = tape;
  const last = bars.at(-1);
  if (!last || last.time !== d.time) return [];
  const sell = d.side === 'sell',
    now = d.time,
    since = now - 60 * 60;
  const dir = sell ? 'bearish' : 'bullish',
    swing = sell ? 'minimum' : 'maximum';
  const base = (
    kind: InkKind,
    from: InkPoint,
    to: InkPoint,
    title: string,
    detail: string,
    question: string,
  ): InkChoice => ({
    kind,
    id: kind + '-' + from.time + '-' + to.time,
    title,
    detail,
    question,
    frame: '1m',
    from,
    to,
    focus: from,
    sources: [from.time, to.time],
    known: Math.max(from.time, to.time),
  });
  const result: InkGroup[] = [];
  const add = (kind: InkKind, choices: InkChoice[]) => {
    if (choices.length) result.push({ kind, choices: choices.slice(0, 2) });
  };
  if (mode === 'skip') {
    // A skip is never inferred from price action, the outcome or the position box.
    const normalized = (d.reason || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (!d.skipped) return [];
    const clue = clarify ?? skipClue(d.reason);
    if (!clue) return [];
    if (clue === 'missedGap') {
      const untouched = findFairValueGaps(bars)
        .filter((g) => g.direction === dir && g.startTime >= since + 120 && !g.touched && !g.mitigated)
        .reverse()
        .slice(0, 2);
      add(
        'missedGap',
        untouched.map((g) => {
          const edge = sell ? g.bottom : g.top;
          return {
            ...base(
              'missedGap',
              pt(g.startTime, edge),
              pt(now, edge),
              'Chybějící návrat',
              'FVG mezi ' +
                numberPrice(g.bottom) +
                ' a ' +
                numberPrice(g.top) +
                ' zůstalo do rozhodnutí nedotčené.',
              'Čekal jsi na návrat do této zóny?',
            ),
            area: { top: g.top, bottom: g.bottom, remaining: [g.bottom, g.top] as [number, number] },
            relation: 'FVG bez návratu',
            dashed: true,
            sources: [g.startTime - 120, g.startTime - 60, g.startTime],
          };
        }),
      );
      if (clarify && result[0]) result[0].clarified = true;
      return result;
    }
    if (
      !clarify &&
      (sell ? /\bnad\b|maxim|\bhigh\b/.test(normalized) : /\bpod\b|minim|\blow\b/.test(normalized))
    )
      return [];
    const levels = pivots(bars, !sell).filter(
      (p) =>
        p.time >= since &&
        !bars.some((b) => b.time > p.time && (sell ? b.close < p.price : b.close > p.price)),
    );
    const relation = sell ? 'pod minimem' : 'nad maximem';
    add(
      'missing',
      levels.map((p) => ({
        ...base(
          'missing',
          p,
          pt(now, p.price),
          'Chybějící close',
          'Tady je potvrzené ' + swing + '. Do rozhodnutí za ním žádná svíčka neuzavřela.',
          'Čekal jsi na close ' + relation + ' ' + numberPrice(p.price) + '?',
        ),
        dashed: true,
        sources: [p.time, p.time + 60, p.time + 120],
      })),
    );
    if (clarify && result[0]) result[0].clarified = true;
    return result;
  }
  if (mode === 'risk') {
    const first = (bars.at(-22) ?? bars[0]).time;
    const knownSwings = pivots(bars, sell).filter(
      (p) => p.time >= since && (d.price == null || (sell ? p.price > d.price : p.price < d.price)),
    );
    const closest = knownSwings.sort(
      (a, b) => Math.abs(a.price - (d.stop ?? last.close)) - Math.abs(b.price - (d.stop ?? last.close)),
    )[0];
    const v = bands?.vwap.at(-1)?.value;
    if (Number.isFinite(d.stop)) {
      const s = d.stop!;
      const c = base(
        'stop',
        pt(first, s),
        pt(now, s),
        'Stop loss',
        'Zadaný SL ' +
          numberPrice(s) +
          '.' +
          (closest ? ' Nejbližší potvrzený swing byl na ' + numberPrice(closest.price) + '.' : ''),
        'Byla pro tebe rozhodující hranice swingu?',
      );
      add('stop', [
        {
          ...c,
          focus: c.to,
          reference: closest,
          sources: closest ? [closest.time, closest.time + 60, closest.time + 120] : [now],
        },
      ]);
    }
    if (Number.isFinite(d.target)) {
      const t = d.target!;
      const c = base(
        'target',
        pt(first, t),
        pt(now, t),
        'Take profit',
        'Zadaný TP ' +
          numberPrice(t) +
          '.' +
          (v == null ? '' : ' VWAP při rozhodnutí byl na ' + numberPrice(v) + '.'),
        'Vztahoval se cíl k VWAP v okamžiku zadání?',
      );
      add('target', [{ ...c, focus: c.to, reference: v == null ? undefined : pt(now, v), sources: [now] }]);
    }
    if (d.stop != null)
      add(
        'variant',
        knownSwings
          .filter((p) => p.price !== d.stop)
          .map((p) => ({
            ...base(
              'variant',
              p,
              pt(now, p.price),
              'Varianta pro test',
              'Potvrzený swing ' + numberPrice(p.price) + ' jako referenční hladina. Jde pouze o nákres.',
              'Mám při rozboru porovnávat SL s tímto swingem?',
            ),
            dashed: true,
            sources: [p.time, p.time + 60, p.time + 120],
          })),
      );
    return result;
  }
  if (d.skipped) return [];
  if (bands) {
    const five = fiveMinutes(bars),
      trend = calculateMarketStructure(five).at(-1)?.direction;
    const label = 'VWAP ' + (sell ? '+' : '−') + '1σ';
    const curve = sell ? bands.upper1 : bands.lower1;
    const seen = new Set<number>();
    const reactions: InkChoice[] = [];
    for (let i = bars.length - 1; i >= 0 && bars[i].time >= since && reactions.length < 2; i--) {
      const b = bars[i],
        level = curve[i].value,
        bucket = Math.floor(b.time / 300) * 300;
      if (
        bucket + 240 > now ||
        seen.has(bucket) ||
        !five.some((f) => f.time === bucket) ||
        bands.upper1[i].value === bands.lower1[i].value ||
        b.high < level ||
        b.low > level ||
        (sell ? b.close >= level : b.close <= level)
      )
        continue;
      seen.add(bucket);
      const p = pt(b.time, level);
      const c = base(
        'band',
        p,
        p,
        'Reakce na ' + label,
        'Cena se po dotyku odchylky uzavřela ' +
          (sell ? 'pod ní.' : 'nad ní.') +
          (trend
            ? ' Poslední potvrzená struktura na 5m byla ' + (trend === 'bearish' ? 'medvědí.' : 'býčí.')
            : ''),
        'Byla odchylka podmínkou vstupu, nebo jen kontextem?',
      );
      reactions.push({
        ...c,
        frame: '5m',
        sources: [0, 60, 120, 180, 240].map((n) => n + bucket),
        known: bucket + 240,
        relation: label,
      });
    }
    add('band', reactions);
  }
  const events = calculateMarketStructure(bars)
    .filter((s) => s.direction === dir && s.pivotTime >= since)
    .reverse()
    .slice(0, 2);
  add(
    'structure',
    events.map((s) => {
      const a = pt(s.pivotTime, s.price),
        b = pt(s.breakTime, s.price);
      const wick = bars.find((k) => k.time > s.pivotTime && (sell ? k.low < s.price : k.high > s.price));
      return {
        ...base(
          'structure',
          a,
          b,
          s.type + ' na 1m',
          'Svíčka v ' +
            inkTime(b.time) +
            ' uzavřela ' +
            (sell ? 'pod minimem' : 'nad maximem') +
            ' z ' +
            inkTime(a.time) +
            ' na ' +
            numberPrice(a.price) +
            '.',
          'Rozhodl už průraz knotem, nebo jsi čekal na close?',
        ),
        focus: b,
        touch: wick ? pt(wick.time, s.price) : undefined,
        relation: s.type,
      };
    }),
  );
  const zones = findFairValueGaps(bars)
    .filter((g) => g.direction === dir && g.startTime >= since + 120)
    .reverse()
    .slice(0, 2);
  add(
    'gap',
    zones.map((g) => {
      const b = bars.find(
        (k) => k.time > g.startTime && k.time <= g.endTime && k.high >= g.bottom && k.low <= g.top,
      );
      const edge = sell ? g.bottom : g.top,
        rem = g.mitigationSteps.at(-1);
      const from = pt(g.startTime, edge),
        to = pt(g.endTime, edge);
      const touch = b ? pt(b.time, edge) : undefined;
      const midpoint = (g.bottom + g.top) / 2;
      const midBar = bars.find(
        (k) => k.time > g.startTime && k.time <= g.endTime && k.high >= midpoint && k.low <= midpoint,
      );
      return {
        ...base(
          'gap',
          from,
          to,
          'Návrat do FVG',
          numberPrice(g.bottom) +
            ' – ' +
            numberPrice(g.top) +
            '. ' +
            (b
              ? 'První návrat v ' + inkTime(b.time) + '.'
              : g.mitigated
                ? 'Cena zónu přeskočila.'
                : 'K návratu zatím nedošlo.') +
            (g.mitigated ? ' Zóna už je uzavřená.' : ''),
          'Je tohle FVG, podle kterého jsi plánoval vstup?',
        ),
        title: b ? 'Návrat do FVG' : 'Zóna FVG',
        area: {
          top: g.top,
          bottom: g.bottom,
          remaining: g.mitigated
            ? undefined
            : ([rem?.remainingBottom ?? g.bottom, rem?.remainingTop ?? g.top] as [number, number]),
        },
        sources: [from.time - 120, from.time - 60, from.time, ...(b ? [b.time] : [])],
        focus: touch ?? from,
        touch,
        halfTouch: midBar ? pt(midBar.time, midpoint) : undefined,
        relation: 'FVG',
      };
    }),
  );
  return result;
}

// Apply only an approved interpretation to an observed shape. It cannot
// invent an earlier touch just because a price was planned in the zone.
export function explainMark(c: InkChoice, meaning: string): InkChoice {
  if (c.kind === 'gap' && c.area && meaning === 'half') {
    const level = (c.area.top + c.area.bottom) / 2;
    return {
      ...c,
      focus: c.halfTouch ?? pt(c.from.time, level),
      touch: c.halfTouch,
      sources: c.halfTouch ? [...c.sources, c.halfTouch.time] : c.sources,
      relation: '½ FVG',
      detail:
        'Polovina zóny je ' +
        numberPrice(level) +
        '. ' +
        (c.halfTouch
          ? 'Cena se k ní vrátila v ' + inkTime(c.halfTouch.time) + '.'
          : 'Zatím nevidím návrat do poloviny zóny.'),
    };
  }
  if (c.kind === 'structure' && meaning === 'wick' && c.touch)
    return {
      ...c,
      focus: c.touch,
      to: c.touch,
      sources: [c.from.time, c.touch.time],
      detail:
        'První překročení úrovně ' +
        numberPrice(c.from.price) +
        ' vidím v ' +
        inkTime(c.touch.time) +
        '. Close potvrdil průraz v ' +
        inkTime(c.to.time) +
        '.',
    };
  return c;
}
export function drawingCommand(text: string): ViewMode | undefined {
  const v = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/^astro[, ]+/, '')
    .replace(/[.?!]+$/, '')
    .replace(/\s+/g, ' ');
  if (
    /^(ukaz|nakresli)( mi)?[ ,]+(jak (jsi )?(pochopila|chapes) (muj )?vstup|(muj )?vstup( do grafu)?|kresby astry)$/.test(
      v,
    )
  )
    return 'setup';
  if (/^(ukaz|nakresli)( mi)?[ ,]+(proc (prave )?tady )?sl[ /]+(a )?tp( do grafu)?$/.test(v)) return 'risk';
}
