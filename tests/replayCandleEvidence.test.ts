import { describe, it, expect } from 'vitest';
import {
  aggregateCandles,
  timeframeBucketStart,
  timeframeMinutes,
  type MarketTimeframe,
} from '../services/marketDataCalculations';
import { closedBar, localView, mentorContext, mentorPrompt, type Turn } from '../services/replayMentor';
import {
  candleEvidence,
  evidencePrompt,
  evidenceReply,
  evidenceLabel,
} from '../services/replayCandleEvidence';

const t = Date.parse('2026-12-17T14:30:00Z') / 1000;
const point = { time: t, symbol: 'MNQ', frame: '5m', price: 999.25 };
function series(start: number, size: number) {
  return Array.from({ length: size }, (_, i) => ({
    time: start + i * 60,
    open: 100 + i,
    high: 102 + i,
    low: 98 + i,
    close: 101 + i,
    volume: 1,
  }));
}
const bars = series(t - 300, 16);
const selected = (cursor = t + 240, data = bars) => candleEvidence(point, cursor, { MNQ: data })!;
describe('Evidence from the selected Replay candle', () => {
  it('distinguishes pointer price from OHLC and keeps a historical selection unchanged as Replay advances', () => {
    const snapshot = selected();
    expect(snapshot).toEqual({
      status: 'closed',
      minutes: 5,
      seen: 5,
      through: t + 240,
      bar: { time: t, open: 105, high: 111, low: 103, close: 110 },
      previous: { time: t - 300, open: 100, high: 106, low: 98, close: 105 },
    });
    expect(selected(t + 600)).toEqual(snapshot);
    expect(evidenceReply(snapshot)).toContain('4 b. nad předchozím high 106');
    expect(JSON.parse(evidencePrompt(point, snapshot, 'proč?')).userMarkerPrice).toBe(999.25);
  });
  it('freezes partial bars, never reading unrevealed prices even from a prefetched session', () => {
    const partial = selected(t + 60);
    expect(partial).toMatchObject({
      status: 'forming',
      seen: 2,
      through: t + 60,
      bar: { high: 108, close: 107 },
    });
    expect(evidenceLabel(partial)).toContain('2 z 5');
    expect(evidenceReply(partial)).toContain('zatím nemůžu potvrdit');
    const changed = bars.map((b) => (b.time <= t + 60 ? b : { ...b, high: 77777, close: 77776 }));
    expect(selected(t + 60, changed)).toEqual(partial);
    expect(evidencePrompt(point, selected(t + 60, changed), 'X')).toBe(
      evidencePrompt(point, selected(t + 60, bars.slice(0, 7)), 'X'),
    );
    expect(selected(t + 240, changed)).toMatchObject({ status: 'closed', bar: { high: 77777 } });
    expect(partial).toMatchObject({ status: 'forming', bar: { high: 108 } });
  });
  it('selects by panel instrument without fallback to MNQ', () => {
    const nq = { ...point, symbol: 'NQ' };
    const data = bars.map((b) => ({ ...b, open: 11, high: 12, low: 10, close: 11 }));
    expect(candleEvidence(nq, t + 240, { MNQ: bars, NQ: data })).toMatchObject({ bar: { close: 11 } });
    expect(candleEvidence(nq, t + 240, { MNQ: bars })).toEqual({ status: 'missing' });
    expect(candleEvidence({ ...point, symbol: 'ES' }, t, { MNQ: bars })).toBeUndefined();
  });
  it('does not silently round or substitute another time, instrument or daily timeframe', () => {
    expect(candleEvidence(point, t - 60, { MNQ: bars })).toBeUndefined();
    expect(candleEvidence({ ...point, price: NaN }, t, { MNQ: bars })).toBeUndefined();
    expect(candleEvidence({ ...point, time: t + 60 }, t + 60, { MNQ: bars })).toEqual({ status: 'missing' });
    for (const frame of ['1d', 'W', 'M', '0m', '3s'])
      expect(candleEvidence({ ...point, frame }, t, { MNQ: bars })).toEqual({ status: 'unsupported' });
  });
  it('rejects gaps, invalid extremes and duplicate minutes including both boundaries', () => {
    for (const index of [5, 7, 9]) {
      const duplicate = [...bars.slice(0, index), bars[index], ...bars.slice(index)];
      for (const rows of [
        duplicate,
        bars.filter((_, i) => i !== index),
        bars.map((b, i) => (i === index ? { ...b, low: 999 } : b)),
      ]) {
        expect(selected(t + 240, rows)).toEqual({ status: 'missing' });
        expect(closedBar(rows, t + 240, 5)).toBeUndefined();
      }
    }
    const withoutPrev = selected(t + 240, bars.slice(1));
    expect(withoutPrev).toMatchObject({ status: 'closed', previous: undefined });
    expect(evidenceReply(withoutPrev)).toContain('nemám celou předchozí');
  });
  it.each(['1m', '2m', '5m', '7m', '15m', '30m', '1h', '4h'] as MarketTimeframe[])(
    'matches chart buckets for %s in summer and winter',
    (frame) => {
      for (const season of [t, Date.parse('2026-07-14T13:30:00Z') / 1000]) {
        const start = timeframeBucketStart(season, frame);
        const n = timeframeMinutes(frame);
        const data = series(start - 60 * n, 3 * n);
        for (const step of [0, Math.floor(n / 2), n - 1]) {
          const cursor = start + step * 60;
          const actual = candleEvidence({ ...point, frame, time: start }, cursor, { MNQ: data });
          const expected = aggregateCandles(
            data.filter((b) => b.time <= cursor),
            frame,
          );
          expect(actual).toMatchObject({ status: step === n - 1 ? 'closed' : 'forming', seen: step + 1 });
          if (!actual || !('bar' in actual)) throw Error('Missing bar');
          expect(expected.at(-1)).toMatchObject(actual.bar);
          expect(expected.at(-2)).toMatchObject(actual.previous!);
        }
      }
    },
  );
  it('does not infer an intrabar sequence, count a touch as a break or oversell a close on the edge', () => {
    const sample = selected();
    if (!('bar' in sample)) throw Error('Missing sample');
    const describeBar = (high: number, low: number, close: number) =>
      evidenceReply({ ...sample, bar: { ...sample.bar, high, low, close } });
    expect(describeBar(109, 95, 101)).toContain('nepoznám jejich pořadí');
    expect(describeBar(106, 98, 101)).toContain('nepřekročila');
    expect(describeBar(109, 99, 106)).toContain('přesně na předchozím high');
    expect(describeBar(105, 96, 100)).toContain('pod předchozí low 98 o 2 b.');
  });
  it('excludes a later annotation on an earlier candle after rewind', () => {
    const row: Turn = {
      id: 'pin',
      time: t + 600,
      created: 1,
      source: 'pravidla',
      symbol: 'MNQ',
      text: 'FUTURE_NOTE',
      reply: '',
      anchor: point,
      evidence: selected(),
    };
    const ctx = mentorContext(t + 240, 'MNQ', bars, [], [row]);
    expect(ctx.turns).toEqual([]);
    expect(mentorPrompt(ctx, 'test')).not.toContain('FUTURE_NOTE');
  });
});

it('includes only the last prior plan at the open of the selected candle and prevents cross-symbol leakage', () => {
  const plan = (time: number, watch: string): Turn => ({
    id: watch,
    time,
    created: time,
    symbol: 'MNQ',
    source: 'pravidla',
    text: watch,
    reply: '',
    plan: { watch, why: 'test', invalid: '' },
  });
  const ctx = mentorContext(
    t + 600,
    'MNQ',
    bars,
    [],
    [
      plan(t - 60, 'BEFORE'),
      plan(t, 'DURING'),
      plan(t + 540, 'AFTER'),
      { ...plan(t - 30, 'SECOND_PASS'), revisits: true },
    ],
  );
  const data = evidencePrompt(point, selected(), 'test', ctx);
  expect(data).toContain('BEFORE');
  expect(data).not.toMatch(/DURING|AFTER|SECOND_PASS/);
  const nq = { ...point, symbol: 'NQ' };
  expect(evidencePrompt(nq, selected(), 'test', ctx)).not.toContain('BEFORE');
  const comment: Turn = {
    id: 'nq',
    time: t + 600,
    created: 100,
    symbol: 'MNQ',
    text: 'OTHER_ASSET',
    reply: '',
    source: 'pravidla',
    anchor: nq,
    evidence: selected(),
  };
  expect(mentorPrompt(mentorContext(t + 600, 'MNQ', bars, [], [comment]), 'test')).not.toContain(
    'OTHER_ASSET',
  );
});

describe('Zápis během tvorby svíčky a pozdější close', () => {
  const prior = { time:t-60, bias:'neutral' as const, watch:'Průraz', why:'Test', invalid:'', rule:{ minutes:5 as const, relation:'above' as const, price:'109' } };
  const plan: Turn = { id:'plan', time:t-60, created:10, text:'Průraz', reply:'', source:'pravidla', symbol:'MNQ', plan:prior };
  const mark: Turn = { id:'mark', time:t+60, created:30, text:'Počkám', reply:'Zatím otevřená', source:'pravidla',
    symbol:'MNQ', anchor:point, reference:t, evidence:selected(t+60), priorPlan:prior };
  const ask = 'Jak zavřela poslední označená 5m svíčka?';
  const review = (at = t+240, data = bars, rows = [plan,mark]) => mentorContext(at,'MNQ',data,[],rows);
  it('compares with the saved partial close, not the marker or a later plan', () => {
    const changed = {...plan, id:'later', time:t, created:20, plan:{...prior, rule:{...prior.rule,price:'120'}}};
    const ctx = review(t+600,bars,[plan,mark,changed]);
    expect(ctx.candleReviews[0]).toMatchObject({ initial:107, close:110, delta:3, status:'closed', planTime:t-60 });
    const answer = localView(ctx,'chat',ask);
    expect(answer.reference).toBe(t);
    expect(answer.reply).toContain('Při zápisu ještě ne, při uzavření splněno');
    expect(answer.reply).not.toMatch(/999|120/);
    expect(mark.evidence).toMatchObject({status:'forming',bar:{close:107}});
    expect(JSON.parse(mentorPrompt(ctx,ask)).candleReviews[0].close).toBe(110);
  });
  it('matches physically truncated data before, during and after the close', () => {
    for(let i=-1;i<=6;i++){
      const cursor=t+i*60;
      const ctx = review(cursor);
      const short = review(cursor,bars.filter(b=>b.time<=cursor));
      expect(mentorPrompt(ctx,ask)).toBe(mentorPrompt(short,ask));
      expect(localView(ctx,'chat',ask)).toEqual(localView(short,'chat',ask));
      if(i<1) expect(ctx.candleReviews).toEqual([]);
      else if(i<4) {
        expect(ctx.candleReviews[0].status).toBe('pending');
        expect(ctx.candleReviews[0]).not.toHaveProperty('close');
        expect(ctx.candleReviews[0]).not.toHaveProperty('verdict');
      } else expect(ctx.candleReviews[0].status).toBe('closed');
    }
  });
  it('distinguishes a failed breakout, equality and a different rule interval',()=>{
    for (const [price,expected] of [['106','nepotvrdil'],['105','nestačí']]) {
      const modified={...prior,rule:{...prior.rule,price}};
      const data=bars.map(b=>b.time===t+240?{...b,low:104,close:105}:b);
      const ctx=review(t+240,data,[{...plan,plan:modified},{...mark,priorPlan:modified}]);
      expect(localView(ctx,'chat',ask).reply).toContain(expected);
    }
    const other={...prior,rule:{...prior.rule,minutes:1 as const}};
    expect(review(t+240,bars,[{...plan,plan:other},{...mark,priorPlan:other}]).candleReviews[0])
      .toMatchObject({verdict:expect.stringContaining('jiný interval')});
  });
  it('rejects retrospective plans, duplicate notes, stale snapshots and missing minutes',()=>{
    for (const rows of [[mark],[{...plan,created:31},mark],[plan,{...plan,id:'duplicate'},mark],
      [plan,{...mark,priorPlan:undefined}]])
      expect(review(t+240,bars,rows).candleReviews[0]).toMatchObject({status:'closed',verdict:undefined});
    for(const rows of [[mark,mark],[{...mark,revisits:true}],[{...mark,reference:t+60}],[{...mark,evidence:selected(t+120)}]])
      expect(review(t+240,bars,rows).candleReviews).toEqual([]);
    const revised=bars.map(b=>b.time===t+60?{...b,close:106}:b);
    expect(review(t+240,revised).candleReviews).toEqual([]);
    expect(mentorPrompt(review(t+240,revised),ask)).not.toContain('Počkám');
    const gap=review(t+240,bars.filter(b=>b.time!==t+120));
    expect(gap.candleReviews[0].status).toBe('missing');
    expect(gap.candleReviews[0]).not.toHaveProperty('close');
  });
  it('never applies the execution plan or prices to the other instrument',()=>{
    const nq = {...mark,anchor:{...point,symbol:'NQ'}};
    expect(review(t+240,bars,[plan,nq]).candleReviews).toEqual([]);
    const ctx = mentorContext(t+240,'MNQ',[],[],[plan,nq],[],{NQ:bars});
    expect(ctx.candleReviews[0]).toMatchObject({status:'closed',verdict:undefined});
    expect(localView(ctx,'chat',ask).reply).not.toContain('110');
    expect(localView(ctx,'chat',ask+' NQ').reply).toContain('110');
    expect(mentorPrompt(ctx,ask)).not.toContain('Počkám');
  });
});

it('drops corrupted previous OHLC from the review and the model history', () => {
  const snapshot = selected(t+60);
  if (!('bar' in snapshot) || !snapshot.previous) throw Error('missing fixture');
  const note: Turn = { id:'pin', symbol:'MNQ', created:123, time:t+60, text:'bad-note', reply:'', source:'pravidla',
    anchor:point, reference:t, evidence:{...snapshot, previous:{...snapshot.previous,time:t+600,high:99999}} };
  const ctx=mentorContext(t+60,'MNQ',bars,[],[note]);
  expect(ctx.candleReviews).toEqual([]);
  expect(mentorPrompt(ctx,'?')).not.toMatch(/99999|bad-note/);
});
