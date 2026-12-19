import { describe, expect, it } from 'vitest';
import { backtestReachFromExcursion, type BacktestSkipNote } from '../services/backtestSessionNotes';
import { reviewDecisions, visibleReach } from '../services/replayDecisions';

const outcome = backtestReachFromExcursion({
  available: true, complete: true, stopReason: 'sl', mfePotential: 20, mfePotentialR: 2, ambiguous: false,
}, 120)!;
const note: BacktestSkipNote = {
  id: 'one', kind: 'skip', marketTime: 100, recordedAt: 1, price: 25000,
  stopLoss: 24990, side: 'buy', text: 'Silný výprodej', reasons: ['Pozdě', 'Choppy'], outcome,
};
const review = (...items: BacktestSkipNote[]) => reviewDecisions(items, 120, {}, '', '');
describe('Rozhodnutí v replayi', () => {
  it('respects the cursor even for cached and pending results', () => {
    expect(reviewDecisions([note], 99, {}, '', '').cases).toHaveLength(0);
    expect(visibleReach(note, null)).toBeUndefined();
    expect(visibleReach(note, 119, outcome)).toBeUndefined();
    expect(visibleReach(note, 110, {...outcome, complete:false, horizonTime:109})?.horizonTime).toBe(109);
    expect(visibleReach(note, 120)).toBe(outcome);
  });
  it('filters by reason and accent-insensitive text without counting tags twice', () => {
    const data = reviewDecisions([note, {...note,id:'two',reasons:['Choppy']}],120,{},'Pozdě','VYPRODEJ');
    expect(data.cases).toHaveLength(1);
    expect(data.reasons).toEqual(['Pozdě','Choppy']);
    expect(data.targets.map(t => [t.hits,t.known])).toEqual([[1,1],[1,1],[0,1]]);
  });
  it('uses the exact distance on shorts even when the displayed R rounds up', () => {
    const short = {...note, side:'sell' as const, stopLoss:25100, outcome:{...outcome,favorablePoints:199.75}};
    expect(review(short).targets[1]).toMatchObject({hits:0,known:1});
  });
  it('excludes incomplete, invalid, late and ambiguous misses from denominators', () => {
    const data = review({...note,outcome:{...outcome,ambiguous:true}}, {...note,late:true},
      {...note,stopLoss:25005}, {...note,stopLoss:undefined}, {...note,outcome:{...outcome,complete:false}});
    expect(data.targets.map(t => t.known)).toEqual([1,1,0]);
  });
  it('does not infer an exact boundary or a definite miss from legacy rounded data', () => {
    expect(review({...note,outcome:{...outcome,ambiguous:undefined,favorablePoints:undefined}})
      .targets.map(t => t.known)).toEqual([1,0,0]);
  });
});

it('renders decisions in the actual panel and hides later notes', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { ReplayDecisions } = await import('../components/ReplayDecisions');
  const { createBacktestRuntime } = await import('../services/backtestEngine');
  const runtime = createBacktestRuntime(50000);
  runtime.notes = [note, {...note,id:'later',marketTime:150,text:'Budoucí zápis'}];
  runtime.replay.cursorTime = 120;
  const html = renderToStaticMarkup(createElement(ReplayDecisions, {
    runtime, timeZone:'Europe/Prague', onFocusDecision: () => {},
  }));
  expect(html).toContain('Silný výprodej');
  expect(html).toContain('Ukázat v grafu');
  expect(html).not.toContain('Budoucí zápis');
});
