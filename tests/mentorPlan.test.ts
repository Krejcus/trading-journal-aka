import { describe, expect, it } from 'vitest';
import { chatContext, chatExample, chatQuestion, readChatReply } from '../services/mentorChat';
import { readMentorFacts, type MentorBar, type MentorFacts } from '../services/mentorFacts';
import { bandEvents, drawnPlans, planShape, readPlanOffer } from '../services/mentorPlan';
import { mentorClock } from '../services/mentorTalk';
import { mentorAgreement, mentorHistory, type MentorRecord } from '../services/mentorTraining';
import { generateDay } from '../mockups/replay-glass/data';

const bars: MentorBar[] = generateDay().bars.map(bar => ({ ...bar, time: bar.time - 3600 }));
const cut = Date.UTC(2025, 10, 12, 8, 5) / 1000, clock = mentorClock('Europe/Prague');
const base = readMentorFacts(bars, cut)!;
const facts: MentorFacts = { ...base, price: 100, pace: 4, bands: [{ name: 'VWAP', price: 60 }, { name: '+1. deviace', price: 130 }], levels: [{ key: 'asia-high', name: 'Asie high', price: 64 }, { key: 'pdh', name: 'PDH', price: 131 }] };
const at = (minutes: number) => cut + minutes * 60;
const path = (id: string, ...points: [number, number][]) => ({ id, tool: 'Path', points: points.map(([m, price]) => ({ time: at(m), price })) });
// Dvě varianty: short z +1. deviace po nižším high, long z VWAP po vyšším low. U první je čárka zlomu.
const short = path('a', [0, 100], [20, 130], [25, 118], [30, 127], [60, 60]);
const long = path('b', [62, 90], [80, 58], [88, 76], [92, 64], [110, 128]);
const dash = { id: 'c', tool: 'TrendLine', points: [{ time: at(24), price: 118 }, { time: at(32), price: 118 }] };

describe('plán nakreslený do budoucna', () => {
  it('přečte obě cesty celé, i s pásmy, obraty a čárkou zlomu', () => {
    const plans = drawnPlans([long, dash, short], facts, cut, clock);
    expect(plans).toHaveLength(2);
    expect(plans[0].points.map(p => p.price)).toEqual([100, 130, 118, 127, 60]);
    expect(plans[0].points[1]).toMatchObject({ near: ['+1. deviace', 'PDH'], turn: 'high' });
    expect(plans[0].points[2]).toMatchObject({ turn: 'low', structure: true });
    expect(plans[0].points[3]).toMatchObject({ turn: 'nižší high' });
    expect(plans[1].points[3]).toMatchObject({ turn: 'vyšší low' });
    expect(planShape(plans[0])).toBe('nahoru na +1. deviace a PDH, dolů (tady se láme struktura), nahoru na +1. deviace a PDH (nižší high), dolů na VWAP a Asie high');
  });
  it('kresby v minulosti a automatické kresby plán nejsou', () => {
    expect(drawnPlans([path('x', [-20, 90], [-5, 100]), path('auto-1', [0, 90], [9, 100]), dash], facts, cut, clock)).toEqual([]);
  });
  it('model dostane plán i zadání, ale žádnou svíčku po kurzoru', () => {
    const plans = drawnPlans([short], facts, cut, clock);
    const input = { symbol: 'MNQ', bars, facts, clock, steps: [], rules: [], orders: [], plans, trigger: 'plan' as const,
      before: [{ day: 'd', session: 'ny' as const, bias: 'long' as const, watch: [{ id: 'x', name: 'VWAP', price: 12_345, side: 'long' as const, tags: [], why: 'odraz', since: 1, window: 'ny' as const }], plans: ['nahoru'] }] };
    const text = chatContext(input), context = JSON.parse(text);
    expect(context.plans).toEqual(plans);
    expect(context.task).toContain('plan');
    expect(context.m1.at(-1)[0]).toBe(clock(cut));
    expect(text).not.toContain('12345');
    expect(JSON.parse(chatContext({ ...input, trigger: undefined })).task).toBeUndefined();
    expect(chatQuestion('plan', 'x'.repeat(5_000)).length).toBeLessThanOrEqual(3_000);
    expect(chatExample(input, [], plans).drawings[0]).toContain('nižší high');
  });
});

describe('příprava z rozhovoru', () => {
  const session = { window: 'ny' as const, day: 'd', start: cut, end: cut + 3600 }, now = { ...facts, session }, room = { high: 200, low: 0 };
  const offer = (watch: object[]) => readPlanOffer({ bias: 'neutral', watch }, now, room);
  it('pozná pásmo, level i vlastní cenu a nesmysly zahodí', () => {
    const plan = offer([
      { level: '+1. Deviace', side: 'short', why: 'zlom struktury' }, { level: 'Asie high', side: 'long' }, { level: 'Asie high', side: 'short' },
      { level: null, price: 111.1, side: 'long' }, { level: null, price: 9_999, side: 'long' }, { level: 'vymyšlený', side: 'long' }, { level: 'VWAP' },
    ])!;
    expect(plan.watch.map(w => [w.name, w.side, !!w.band, !!w.own])).toEqual([['+1. deviace', 'short', true, false], ['Asie high', 'long', false, true], ['Asie high', 'short', false, false], ['Vlastní hladina', 'long', false, true]]);
    expect(offer([])).toBeNull();
    expect(readPlanOffer({ watch: [{ level: 'VWAP', side: 'long' }] }, facts.session ? { ...facts, session: null } : facts, room)).toBeNull();
  });
  it('změna směru platí i bez levelu, neutrální plán bez levelu nic neříká', () => {
    expect(readPlanOffer({ bias: 'long', watch: [] }, now, room)).toEqual({ bias: 'long', watch: [] });
    expect(readPlanOffer({ bias: 'long', watch: [{ level: 'zlom nahoru', side: 'long' }] }, now, room)).toEqual({ bias: 'long', watch: [] });
    expect(readPlanOffer({ bias: 'neutral', watch: [] }, now, room)).toBeNull();
  });
  it('odpověď modelu nese plán jen u okna', () => {
    const reply = readChatReply('{"say":"Rozumím","plan":{"bias":"neutral","watch":[{"level":"VWAP","side":"long","why":"CHoCH"}]}}', { bars, facts: now, clock, rules: [] });
    expect(reply.plan).toMatchObject({ bias: 'neutral', watch: [{ name: 'VWAP', band: true, why: 'CHoCH' }] });
  });
  it('ozve se, když cena dojde na pásmo tam, kde teď je, a jen ze správné strany', () => {
    const watch = [{ ...offer([{ level: '+1. deviace', side: 'short', why: 'zlom' }])!.watch[0] }];
    const later = { ...now, time: cut + 600, bands: [{ name: '+1. deviace', price: 140 }] }, bar = (high: number) => ({ time: cut + 600, open: 120, high, low: 119, close: 121 });
    expect(bandEvents({ ...now, price: 120 }, later, bar(135), watch)).toEqual([]);
    expect(bandEvents({ ...now, price: 120 }, later, bar(141), watch)[0]).toMatchObject({ pause: 'cena je na +1. deviace', text: expect.stringContaining('čekal short: „zlom“') });
    expect(bandEvents({ ...now, price: 150 }, later, bar(151), watch)).toEqual([]);
  });
  it('po dotyku čeká na zlom struktury ve správném směru', () => {
    const watch = offer([{ level: '+1. deviace', side: 'short' }])!.watch, touch = cut + 600, bar = { time: cut + 900, open: 120, high: 121, low: 119, close: 120 };
    const after = (side: 'long' | 'short', time: number) => bandEvents(now, { ...now, time: cut + 900, trend: { side, breaks: [{ time, level: 118, from: cut, type: 'CHoCH' }] } }, bar, watch, () => touch);
    expect(after('short', touch + 120)[0]).toMatchObject({ tag: 'Změna struktury', text: expect.stringContaining('zlom pro short') });
    expect(after('short', touch - 60)).toEqual([]);
    expect(after('long', touch + 120)).toEqual([]);
  });
  it('pásma nekazí měření shody s tipem', () => {
    const watch = [...offer([{ level: 'VWAP', side: 'long' }])!.watch, { id: 'asia-low', name: 'Asie low', price: 1, side: 'long' as const, tags: [], why: '', since: 1, window: 'ny' as const }];
    const prep: MentorRecord = { id: 'p', kind: 'prep', time: 1, at: 1, day: 'd', session: 'ny', bias: 'long', watch, market: null, guess: ['Asie low'] };
    expect(mentorAgreement(mentorHistory([{ id: 'a', mentor: [prep] }]))).toEqual({ n: 1, same: 1 });
  });
});
