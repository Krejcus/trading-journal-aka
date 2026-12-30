import { describe, expect, it } from 'vitest';
import { dayData, hardNo, holdOffer, readDay, sameSpot } from '../services/mentorDay';
import { inChat, type MentorStep } from '../services/mentorJournal';
import { summable, type MeasuredEntry } from '../services/mentorLearning';
import { agentData } from '../services/mentorAgentChat';
import { mentorClock, type MentorEvent } from '../services/mentorTalk';
import { mentorHistory, type MentorSource } from '../services/mentorTraining';
import { readManage } from '../services/mentorVerdict';

const clock = mentorClock('Europe/Prague'), day = Date.UTC(2025, 10, 12) / 1000;
const at = (hour: number, minute = 0) => day + (hour - 1) * 3600 + minute * 60;
type Trade = NonNullable<MentorSource['closedTrades']>[number];
const trade = (id: string, time: number, entry: number, r: number, direction: 'Long' | 'Short' = 'Long', risk = 10): Trade =>
  ({ id, positionId: id, entryTime: time, exitTime: time + 300, direction, entryPrice: entry, initialStopLoss: direction === 'Long' ? entry - risk : entry + risk, pnl: r * 100, riskAmount: 100 }) as Trade;
const context = { pace: 8, clock };

describe('lístek dne', () => {
  it('nese jen dnešek a jen to, co už skončilo', () => {
    const closedTrades = [trade('vcera', at(10) - 86_400, 100, -1), trade('a', at(10), 100, -1), trade('b', at(11), 100, 2)];
    expect(readDay({ closedTrades }, at(10, 30)).trades.map(row => row.id)).toEqual(['a']);
    expect(readDay({ closedTrades }, at(10, 3)).trades).toEqual([]);
    expect(readDay({ closedTrades, positions: [{ positionId: 'b' }] }, at(12)).trades.map(row => row.id)).toEqual(['a']);
  });
  it('částečné výstupy sečte a přidá, co mentor a Filip ke vstupu řekli', () => {
    const mentor = [
      { id: 'v', kind: 'verdict', time: at(10), at: 1, orderId: 'a', verdict: 'skip', text: 'Neberu.' },
      { id: 'o', kind: 'answer', time: at(10), at: 1, orderId: 'a', answer: 'x', topic: 'valid', side: 'long', text: 'odraz od VWAP' },
      { id: 'p1', kind: 'prep', time: at(9), at: 1, day: '2025-11-12', session: 'london', bias: 'long', watch: [], market: null, guess: [] },
      { id: 'p2', kind: 'prep', time: at(9, 5), at: 2, day: '2025-11-12', session: 'london', bias: 'short', watch: [], market: null, guess: [] },
    ] as unknown as MentorSource['mentor'];
    const found = readDay({ mentor, closedTrades: [trade('a', at(10), 100, 1), trade('a', at(10), 100, -0.5)] }, at(11));
    expect(found.trades[0]).toMatchObject({ r: 0.25, verdict: 'skip', said: 'odraz od VWAP' });
    expect(dayData(found, clock, 8)).toMatchObject({ plan: [{ okno: 'london', cekam: 'short' }], obchody: [{ smer: 'long', r: 0.25, rekl_jsi: 'Neberu', pokus: 1 }], plne_stopy: 0 });
    expect(dayData(readDay({}, at(11)), clock, 8)).toBeUndefined();
  });
});

describe('tvrdé ne', () => {
  const two = readDay({ closedTrades: [trade('a', at(9, 54), 100, -0.7), trade('b', at(10, 9), 104, -0.7)] }, at(10, 20));
  it('potřetí ze stejného místa, ale jinde nebo opačně ne', () => {
    expect(sameSpot(two, { side: 'long', entry: 101 }, 8)).toHaveLength(2);
    expect(hardNo(two, { side: 'long', entry: 101 }, context)).toMatch(/^Třetí long ze stejného místa\. Oba předchozí skončily ve ztrátě \(09:54 −0,7 R, 10:09 −0,7 R\)/);
    expect(hardNo(two, { side: 'long', entry: 160 }, context)).toBeNull();
    expect(hardNo(two, { side: 'short', entry: 101 }, context)).toBeNull();
  });
  it('po dvou plných stopech končí, ať je vstup kdekoliv', () => {
    const day = readDay({ closedTrades: [trade('a', at(10), 100, -1), trade('b', at(11), 300, -1.02, 'Short')] }, at(12));
    expect(hardNo(day, { side: 'long', entry: 500 }, context)).toContain('dva plné stopy (10:05, 11:05)');
  });
  it('proti plánu nebere, neurčitý plán nic nezakazuje', () => {
    const empty = readDay({}, at(10));
    expect(hardNo(empty, { side: 'long', entry: 1 }, { ...context, bias: 'short' })).toContain('V plánu máš shorty');
    expect(hardNo(empty, { side: 'long', entry: 1 }, { ...context, bias: 'neutral' })).toBeNull();
    expect(hardNo(empty, { side: 'long', entry: 1 }, { ...context, bias: 'long' })).toBeNull();
  });
});

describe('výsledky bez budoucnosti', () => {
  const measure = {} as MeasuredEntry['measure'];
  it('známý den má výsledek zvlášť, do součtů nejde', () => {
    const history = mentorHistory([{ id: 'x', closedTrades: [trade('a', at(10), 100, -1)], mentor: [{ id: 'e', kind: 'entry', time: at(10), at: 1, orderId: 'a', side: 'long', level: null, watch: null, tags: [], plan: true, measure, replayed: true }] as unknown as MentorSource['mentor'] }]);
    expect(history.entries).toEqual([{ id: 'a', time: at(10), measure, r: null, exit: at(10, 5), knownR: -1 }]);
    expect(agentData('MNQ', 'Europe/Prague', at(11), [], history.entries).entries).toEqual([{ id: 'a', time: at(10), measure, r: -1, znamyDen: true }]);
    expect(agentData('MNQ', 'Europe/Prague', at(10, 2), [], history.entries).entries).toMatchObject([{ r: null }]);
  });
  it('agent nedostane nic po kurzoru a součty nic z nejbližšího měsíce', () => {
    const entry = (id: string, days: number): MeasuredEntry => ({ id, time: at(10) + days * 86_400, exit: at(10) + days * 86_400 + 60, measure, r: 1 });
    const entries = [entry('driv', -1), entry('zitra', 1), entry('daleko', 60)];
    expect(agentData('MNQ', 'Europe/Prague', at(11), [], entries).entries.map(row => row.id)).toEqual(['driv']);
    expect(summable(entries, at(11)).map(row => row.id)).toEqual(['driv', 'daleko']);
  });
});

describe('kdy mentor mluví', () => {
  it('k pozici jen s jasným slovem na začátku', () => {
    expect(readManage('Ven. Zlom je proti tobě.')).toBe('exit');
    expect(readManage('👀 Drž, odraz drží.')).toBe('hold');
    expect(readManage('Otočit. Ze shortu bych šel hned pryč.')).toBe('flip');
    expect(readManage('Beru. Long z FVG.')).toBeUndefined();
    expect(readManage('Venku se nic neděje.')).toBeUndefined();
  });
  it('tahání kreseb a příkazů do rozhovoru nepatří', () => {
    const step = (part: object) => inChat({ id: 'x', time: 1, at: 1, ...part } as MentorStep);
    expect(step({ kind: 'drawing', text: 'Posunul jsi: Long' })).toBe(false);
    expect(step({ kind: 'order', text: 'Posunul jsi SL na 100,00.' })).toBe(false);
    expect(step({ kind: 'order', text: 'Zrušil jsi příkaz.' })).toBe(true);
    expect(step({ kind: 'market', tag: 'a', text: 'b', quiet: true })).toBe(false);
    expect(step({ kind: 'market', tag: 'a', text: 'b' })).toBe(true);
  });
});

describe('hotové hlídání', () => {
  const story = { time: at(11), marks: [] } as unknown as NonNullable<MentorEvent['story']>;
  const event: MentorEvent = { key: 'h:done', tag: 'Máš tam svůj setup', time: at(11), pause: 'vyšel setup', text: 'Stalo se. Long limit na hraně 100.', order: { side: 'long', entry: 100, stop: 90 }, weigh: { pro: ['a'], con: [] }, offers: { side: 'long', entry: 100, text: 'Stalo se.', story } };
  const clean = readDay({ closedTrades: [] }, at(11)), stopped = readDay({ closedTrades: [trade('a', at(9), 200, -1), trade('b', at(10), 300, -1)] }, at(11));
  it('běžně nabídne vstup beze změny', () => expect(holdOffer(event, clean, false, context)).toEqual({ event, refused: false }));
  it('po dvou plných stopech se ozve, ale vstup nenabídne', () => {
    const held = holdOffer(event, stopped, false, context);
    expect(held.refused).toBe(true);
    expect(held.event).toMatchObject({ pause: 'vyšel setup', story, order: undefined, weigh: undefined });
    expect(held.event.text).toMatch(/^Stalo se\. Dnes už máš dva plné stopy/);
  });
  it('v otevřené pozici vstup nenabídne a co s ní, nechá na mentorovi', () => {
    const held = holdOffer(event, stopped, true, context);
    expect(held.refused).toBe(false);
    expect(held.event.order).toBeUndefined();
    expect(held.event.text).toContain('Máš otevřenou pozici');
  });
});
