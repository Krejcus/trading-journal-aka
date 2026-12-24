import { describe, expect, it } from 'vitest';
import { mentorDone, readMentorContext, readMentorFacts, type MentorBar, type MentorWatch } from '../services/mentorFacts';
import { entryNote, mentorClock } from '../services/mentorTalk';
import { drawingStep, drawnLevels } from '../services/mentorJournal';
import { createBacktestRuntime } from '../services/backtestEngine';
import { playedDays,
  GUESS_AFTER, guessWatch, mentorAgreement, MAX_TALK, mentorHistory, mergeTalk, mergeAnswers, prepFor, putRecord, trimMentorRecords,
  type MentorPrep, type MentorRecord,
} from '../services/mentorTraining';
import { generateDay } from '../mockups/replay-glass/data';

const bars: MentorBar[] = generateDay().bars.map(({ time, open, high, low, close }) => ({ time: time - 3600, open, high, low, close }));
const prague = (hour: number, minute = 0) => Date.UTC(2025, 10, 12, hour - 1, minute) / 1000;
const facts = (cut: number, watch: MentorWatch[] = [], source = bars) => readMentorFacts(source, cut, watch)!;
const watch = (part: Partial<MentorWatch> = {}): MentorWatch => ({
  id: 'w', name: 'Asie low', price: 0, side: 'long', tags: ['Likvidita'], why: 'čekám výběr', since: prague(9), window: 'london', ...part,
});
const market = { price: 1, pace: 1, levels: [{ name: 'Asie low', price: 1 }, { name: 'PDL', price: 0 }], structure: { m1: null, m5: null, m15: null } };
const prep = (day: number, part: Partial<MentorPrep> = {}): MentorPrep => ({
  id: `p${day}`, kind: 'prep', time: day * 86_400, at: day, day: `d${day}`, session: 'london', bias: 'long', watch: [watch()], market, guess: [], ...part,
});

describe('příprava session', () => {
  it('nabídne se od poslední svíčky před oknem do jeho konce', () => {
    expect(facts(prague(8, 58)).session).toBeNull();
    expect(facts(prague(8, 59)).session).toMatchObject({ window: 'london', start: prague(9) });
    expect(facts(prague(9, 30)).session?.window).toBe('london');
    expect(facts(facts(prague(9, 30)).session!.end).session).toBeNull();
  });

  it('známý level dostane důvod a nezdvojí se', () => {
    const price = facts(prague(9)).levels.find(l => l.key === 'asia-low')!.price;
    const now = facts(prague(10, 30), [watch({ price })]);
    const setups = now.setups.filter(s => s.level.price === price);
    expect(setups.length).toBeGreaterThan(0);
    expect(setups.every(s => s.level.key === 'asia-low' && s.level.mine?.why === 'čekám výběr')).toBe(true);
  });

  it('vlastní hladina se hlídá až od chvíle, kdy ji Filip označil, a bez pohledu dopředu', () => {
    const since = prague(9, 5);
    const after = bars.filter(b => b.time > since && b.time < prague(10, 30));
    const price = Math.min(...bars.filter(b => b.time <= since && b.time >= prague(9)).map(b => b.low)) - 2;
    const own = [watch({ id: 'line', name: 'Vlastní hladina', own: true, price, since })];
    const hit = after.find(b => b.low < price)!;
    const mine = (cut: number, source = bars) => facts(cut, own, source).setups.filter(s => s.level.mine?.id === 'line');
    expect(mine(hit.time - 60)).toEqual([]);
    expect(mine(hit.time)[0].sweep.time).toBe(hit.time);
    expect(Math.max(...mine(prague(10, 30)).map(mentorDone))).toBeGreaterThan(0);
    for (let time = since; time < prague(11); time += 5 * 60) {
      expect(facts(time, own, bars.filter(b => b.time <= time))).toEqual(facts(time, own));
    }
  });

  it('situace na trhu nečte za kurzor', () => {
    const cut = prague(9, 40), now = facts(cut);
    expect(readMentorContext(bars.filter(b => b.time <= cut), cut, now)).toEqual(readMentorContext(bars, cut, now));
  });

  it('platí poslední úprava do kurzoru', () => {
    const records = [prep(1, { id: 'a', time: 10, at: 1 }), prep(1, { id: 'b', time: 20, at: 2, bias: 'short' })];
    expect(prepFor(records, 'd1', 'london', 15)?.id).toBe('a');
    expect(prepFor(records, 'd1', 'london', 25)?.id).toBe('b');
    expect(prepFor(records, 'd1', 'ny', 25)).toBeNull();
  });

  it('nakreslené hladiny: poslední cena platí, smazaná zmizí', () => {
    const line = (at: number, price: number | null) => drawingStep(at, {
      action: 'edit', drawingId: 'x', tool: 'HorizontalLine', change: price === null ? 'removed' : 'moved', before: [], after: price === null ? [] : [{ time: 1, price }],
    } as never, at);
    expect(drawnLevels([line(1, 100), line(2, 105)], 5)).toEqual([{ id: 'x', price: 105 }]);
    expect(drawnLevels([line(1, 100), line(2, null)], 5)).toEqual([]);
    expect(drawnLevels([line(1, 100), line(9, 105)], 5)).toEqual([{ id: 'x', price: 100 }]);
  });
});

describe('co se mentor naučil', () => {
  const entry = (id: string, part: object = {}): MentorRecord => ({ id: `entry:${id}`, kind: 'entry', time: 5, at: 5, orderId: id, side: 'long', level: 'Asie low', watch: 'w', tags: ['Likvidita'], plan: true, ...part });
  const trade = (positionId: string, pnl: number, riskAmount = 100) => ({ positionId, pnl, riskAmount, entryTime: 0 });

  it('výsledky sečte po obchodech, částečné výstupy dohromady', () => {
    const { levels, tags } = mentorHistory([{ id: 'r', mentor: [entry('1'), entry('2'), entry('3')], closedTrades: [trade('1', 150, 50), trade('1', 50, 50), trade('2', -100)] }]);
    expect(levels.get('Asie low')).toEqual({ n: 2, wins: 1, r: 1 });
    expect(tags.get('Likvidita')?.n).toBe(2);
  });

  it('znovu přehraný den a obchod bez rizika do statistiky nepatří', () => {
    const history = mentorHistory([{ id: 'r', mentor: [entry('1', { replayed: true }), entry('2'), prep(1, { replayed: true })], closedTrades: [trade('1', 100), trade('2', 100, 0)] }]);
    expect(history.levels.size).toBe(0);
    expect(history.preps).toEqual([]);
  });

  it('přetočení spočítá a obchod ze známého úseku vyřadí i u důvodu', () => {
    const rewind: MentorRecord = { id: 'rw', kind: 'rewind', time: 5, at: 1, from: 50 };
    const why = (id: string, replayed: boolean): MentorRecord => ({ id: `reply:${id}`, kind: 'answer', time: 5, at: 5, answer: 'a', topic: 'early', side: 'long', text: 'x', orderId: id, replayed });
    const history = mentorHistory([{ id: 'r', mentor: [rewind, entry('1', { replayed: true }), why('1', true), entry('2'), why('2', false)], closedTrades: [trade('1', 300), trade('2', -100)] }]);
    expect(history).toMatchObject({ rewinds: 1, seenTrades: 1 });
    expect(history.levels.get('Asie low')).toEqual({ n: 1, wins: 0, r: -1 });
    expect(history.answers[0].results).toEqual({ 2: -1 });
    expect(trimMentorRecords([rewind], 1, new Set())).toHaveLength(1);
  });

  it('pozdější doplnění přípravy se do učení nepočítá, oprava hned ano', () => {
    const base = prep(1, { id: 'a', time: 1000, at: 1 });
    const fixed = prep(1, { id: 'b', time: 1300, at: 2, watch: [watch({ name: 'PDL' })] });
    const late = prep(1, { id: 'c', time: 9000, at: 3, watch: [] });
    expect(mentorHistory([{ id: 'r', mentor: [base, fixed, late] }]).preps.map(p => p.watch[0]?.name)).toEqual(['PDL']);
  });

  it(`tipuje až od ${GUESS_AFTER} příprav a jen to, co Filip opravdu vybírá`, () => {
    const make = (n: number) => mentorHistory([{ id: 'r', mentor: Array.from({ length: n }, (_, i) => prep(i + 1)) }]);
    expect(guessWatch(make(GUESS_AFTER - 1), 'london', ['Asie low', 'PDL'])).toEqual([]);
    expect(guessWatch(make(GUESS_AFTER), 'london', ['Asie low', 'PDL'])).toEqual(['Asie low']);
    expect(guessWatch(make(GUESS_AFTER), 'ny', ['Asie low'])).toEqual([]);
  });

  it('shoda znamená tytéž levely, ne jen některý z nich', () => {
    const history = mentorHistory([{ id: 'r', mentor: [prep(1, { guess: ['Asie low'] }), prep(2, { guess: ['Asie low', 'PDL'] }), prep(3)] }]);
    expect(mentorAgreement(history)).toEqual({ n: 2, same: 1 });
  });

  it('odpovědi z jiných backtestů přidá, zapomenuté ne', () => {
    const answer = (id: string): MentorRecord => ({ id: `reply:${id}`, kind: 'answer', time: 1, at: 1, answer: id, topic: 'bias', side: 'long', text: id });
    const history = mentorHistory([{ id: 'r', mentor: [answer('a'), answer('b')] }, { id: 's', mentor: [{ id: 'f', kind: 'forget', time: 1, at: 2, answer: 'b' }] }]);
    expect(mergeAnswers([], history).map(a => a.id)).toEqual(['a']);
  });

  it('návrat replaye zruší rozhodnutí za cílem, vysvětlení nechá', () => {
    const answer: MentorRecord = { id: 'x', kind: 'answer', time: 99, at: 1, answer: 'x', topic: 'bias', side: 'long', text: 'x' };
    const kept = trimMentorRecords([prep(1, { id: 'old', time: 1 }), prep(1, { id: 'new', time: 50 }), entry('gone'), entry('kept'), answer], 10, new Set(['kept']))!;
    expect(kept.map(r => r.id)).toEqual(['old', 'entry:kept', 'x']);
    expect(putRecord(kept, { ...answer, text: 'y' } as MentorRecord)).toHaveLength(3);
    expect(createBacktestRuntime(1).mentor).toBeUndefined();
  });
});

describe('mentor oponuje', () => {
  const clock = mentorClock('Europe/Prague');
  const done = () => { for (let t = prague(9); t < prague(11); t += 60) { const f = facts(t); if (f.focus && mentorDone(f.focus) === 5) return f; } throw new Error('setup nevznikl'); };
  const ask = (extra: object) => {
    const now = done(), long = now.focus!.side === 'long', stop = now.focus!.extreme.price + (long ? -1 : 1);
    return entryNote({ facts: now, bars, clock, answers: [], order: { id: 'o', side: now.focus!.side, entry: now.price, stop }, ...extra });
  };
  it('zeptá se, když jde vstup proti přípravě', () => {
    const side = done().focus!.side;
    expect(ask({ prep: side === 'long' ? 'short' : 'long' }).topic).toBe('bias');
    expect(ask({ prep: side }).topic).not.toBe('bias');
    expect(ask({ prep: 'neutral' }).topic).not.toBe('bias');
  });
  it('čísla použije až od deseti obchodů a jen když level prodělává', () => {
    expect(ask({ record: () => ({ n: 11, wins: 3, r: -4 }) })).toMatchObject({ topic: 'record', question: expect.stringContaining('3 z 11') });
    expect(ask({ record: () => ({ n: 9, wins: 1, r: -4 }) }).topic).not.toBe('record');
    expect(ask({ record: () => ({ n: 11, wins: 6, r: 4 }) }).topic).not.toBe('record');
  });
});

describe('den z jiného backtestu', () => {
  it('pozná obchodní den podle obchodů, i večer po otevření v 18:00 NY', () => {
    const days = playedDays([{ id: 'a', name: 'Starší', closedTrades: [{ positionId: 'p', pnl: 1, riskAmount: 1, entryTime: Date.UTC(2026, 0, 2, 8, 7) / 1000 }] }]);
    expect([...days]).toEqual([['2026-01-02', 'Starší']]);
  });
});

describe('rozhovor v účtu', () => {
  const line = (n: number, me = true) => ({ id: `m${n}`, time: n, at: n, me, text: String(n) });
  it('přidá jen nové zprávy, beze změny neukládá a drží strop', () => {
    expect(mergeTalk([line(1)], [line(1)])).toBeNull();
    expect(mergeTalk([line(2)], [line(1), line(2)])!.map(l => l.id)).toEqual(['m1', 'm2']);
    const full = mergeTalk([], Array.from({ length: MAX_TALK + 50 }, (_, i) => line(i + 1)))!;
    expect(full).toHaveLength(MAX_TALK);
    // Oříznuté staré zprávy se nesmí vracet dokola.
    expect(mergeTalk(full, [line(1), line(2)])).toBeNull();
  });
  it('návrat replaye rozhovor nesmaže a do statistik nepatří', () => {
    const chat = { id: 'chat', kind: 'chat' as const, time: 900, at: 1, talk: [line(900)] };
    expect(trimMentorRecords([chat], 10, new Set())).toEqual([chat]);
    expect(mentorHistory([{ id: 'r', mentor: [chat] }]).rules).toEqual([]);
  });
});
