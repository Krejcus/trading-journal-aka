import { describe, expect, it } from 'vitest';
import { snapMarks } from '../services/mentorSnap';
import type { MentorBar, MentorFacts } from '../services/mentorFacts';
import type { InkMark } from '../services/mentorTalk';

const T = 1_700_000_040, at = (i: number) => T + i * 60;
// Swing high 110 ve svíčce 3, close nad ním ve svíčce 7, FVG mezi svíčkami 6 a 8 (109 až 114).
const bars: MentorBar[] = [[100, 102, 99, 101], [101, 105, 100, 104], [104, 108, 103, 107], [107, 110, 106, 107], [107, 108, 104, 105], [105, 107, 103, 106], [106, 109, 105, 108], [108, 116, 107, 115], [115, 118, 114, 117], [117, 119, 115, 118]]
  .map(([open, high, low, close], i) => ({ time: at(i), open, high, low, close, volume: 1 }));
const facts = { pace: 5, levels: [{ name: 'Asie high', price: 112.25 }], bands: [{ name: 'VWAP', price: 104.5 }] } as unknown as MentorFacts;
const mark = (over: Partial<InkMark>): InkMark => ({ id: 'a', kind: 'line', from: at(3), to: at(7), top: 111, bottom: 111, ...over });
const snap = (...marks: InkMark[]) => snapMarks(marks, bars, facts);

describe('přesné kreslení', () => {
  it('zlom sedne na knot swingu a skončí svíčkou, která za ním zavřela', () => expect(snap(mark({ kind: 'break', from: at(2), to: at(9), top: 111, label: 'BOS' }))[0]).toMatchObject({ from: at(3), to: at(7), top: 110, bottom: 110 }));
  it('zlom, který ve svíčkách není, se nenakreslí', () => expect(snap(mark({ kind: 'break', from: at(8), to: at(9), top: 130 }))).toEqual([]));
  it('FVG má hrany skutečné mezery', () => expect(snap(mark({ kind: 'zone', from: at(5), to: at(9), top: 113, bottom: 108, label: '1m FVG' }))[0]).toMatchObject({ top: 114, bottom: 109 }));
  it('vymyšlená FVG zmizí, jiná zóna zůstane', () => {
    expect(snap(mark({ kind: 'zone', from: at(0), to: at(2), top: 101, bottom: 99, label: 'FVG' }))).toEqual([]);
    expect(snap(mark({ kind: 'zone', from: at(0), to: at(2), top: 101, bottom: 99, label: 'tady čekám' }))[0]).toMatchObject({ top: 101, bottom: 99 });
  });
  it('čára sedne na jmenovaný level, pásmo nebo knot, jinak zůstane', () => {
    expect(snap(mark({ label: 'Asie high' }))[0].top).toBe(112.25); expect(snap(mark({ top: 105.2, from: at(0) }))[0].top).toBe(104.5);
    expect(snap(mark({ top: 110.5 }))[0].top).toBe(110); expect(snap(mark({ top: 90, from: at(0) }))[0].top).toBe(90);
  });
  it('stejné místo jen jednou', () => expect(snap(mark({ label: 'Asie high' }), mark({ id: 'b', label: 'Asie high', top: 112 }))).toHaveLength(1));
});
