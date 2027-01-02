import { describe, expect, it } from 'vitest';
import { entryHints, lastStance, openHolds, saidSince, sameTry, stillHolds, type Idea } from '../services/mentorAhead';
import { windowSoon } from '../services/mentorFacts';
import type { MentorStep } from '../services/mentorJournal';

const idea: Idea = { side: 'long', entry: 100, stop: 90, target: 130, limit: true };
const step = (kind: 'said' | 'astra', time: number, text: string, id = `${kind}:${time}`) => ({ id, kind, time, at: time * 1000, text }) as MentorStep;
const clock = (time: number) => `t${time}`;

describe('názor předem', () => {
  it('platí jen pro stejný vstup a krátce', () => {
    const made = { idea, time: 600 };
    expect(stillHolds(made, { ...idea, entry: 100.25 }, 600)).toBe(true);
    expect(stillHolds(made, idea, 720)).toBe(true);
    expect(stillHolds(made, idea, 780)).toBe(false);
    expect(stillHolds(made, idea, 540)).toBe(false); // přetočeno zpět
    expect(stillHolds(made, { ...idea, stop: 88 }, 600)).toBe(false);
    expect(stillHolds(made, { ...idea, side: 'short' }, 600)).toBe(false);
    expect(stillHolds(made, { ...idea, target: undefined }, 600)).toBe(false);
  });
  it('tržní vstup platí jen na své svíčce a při krokování se neptá pořád znovu', () => {
    const made = { idea: { ...idea, limit: false }, time: 600 };
    expect(stillHolds(made, made.idea, 660)).toBe(false);
    expect(sameTry(made, { ...made.idea, entry: 104 }, 660)).toBe(true);
    expect(sameTry(made, { ...made.idea, stop: 85 }, 660)).toBe(false);
    expect(sameTry(made, made.idea, 900)).toBe(false);
    expect(sameTry({ idea, time: 600 }, { ...idea, entry: 104 }, 660)).toBe(false);
  });
});

describe('ranní rozbor předem', () => {
  const facts = { time: 1000, price: 100, pace: 4, trend: { side: 'long', breaks: [{ type: 'BOS', time: 900, level: 98, from: 800 }] }, setups: [] } as unknown as Parameters<typeof openHolds>[0];
  it('platí, dokud se nezlomí struktura, nesebere level a cena neodejde', () => {
    expect(openHolds(facts, { ...facts, time: 1240, price: 108 })).toBe(true);
    expect(openHolds(facts, { ...facts, time: 1240, price: 113 })).toBe(false);
    expect(openHolds(facts, { ...facts, time: 940 })).toBe(false); // přetočeno zpět
    expect(openHolds(facts, { ...facts, time: 1000 + 7 * 60 })).toBe(false);
    expect(openHolds(facts, { ...facts, time: 1240, trend: { ...facts.trend!, breaks: [...facts.trend!.breaks, { ...facts.trend!.breaks[0], time: 1200 }] } })).toBe(false);
    expect(openHolds(facts, { ...facts, time: 1240, setups: [{ level: { name: 'Asie low' }, sweep: { time: 1200 } }] as never })).toBe(false);
  });
  it('pozná okno, které teprve začne', () => {
    const london = Date.UTC(2025, 10, 12, 8, 0) / 1000;
    expect(windowSoon(london - 240, 300)).toEqual({ window: 'london', start: london });
    expect(windowSoon(london - 600, 300)).toBeNull(); expect(windowSoon(london - 60, 300)).toBeNull(); expect(windowSoon(london + 60, 300)).toBeNull();
    expect(windowSoon(Date.UTC(2025, 10, 12, 14, 27) / 1000, 300)?.window).toBe('ny');
  });
});

describe('plán a protiřečení', () => {
  const plan = { time: 100, at: 100_000 };
  it('novější Filipova slova o opačném směru přebijí uložený plán', () => {
    const steps = [step('said', 90, 'chci long'), step('said', 200, 'teď jsem spíš bullish'), step('astra', 210, 'Long se mi líbí.')];
    expect(saidSince(steps, plan, 'long', 300)).toEqual({ time: 200, text: 'teď jsem spíš bullish' });
    expect(saidSince(steps, plan, 'long', 150)).toBeNull(); // po přetočení zpět to ještě nezaznělo
    expect(saidSince(steps, plan, 'short', 300)).toBeNull();
  });
  it('pozná české směry a nespletou ho podobná slova', () => {
    for (const text of ['čekám nahoru', 'LONG', 'beru longy']) expect(saidSince([step('said', 200, text)], plan, 'long', 300)).not.toBeNull();
    for (const text of ['půjdeme dolů', 'shorty', 'čekám dolu']) expect(saidSince([step('said', 200, text)], plan, 'short', 300)).not.toBeNull();
    for (const text of ['dolar', 'FVG dole', 'oblong']) for (const side of ['long', 'short'] as const) expect(saidSince([step('said', 200, text)], plan, side, 300)).toBeNull();
  });
  it('mentorův poslední názor je jeho, ne odmítnutí z kódu, a po třech hodinách už neplatí', () => {
    const steps = [step('astra', 200, 'Ten long se mi líbí.'), step('astra', 260, 'Neberu. Třetí long ze stejného místa.', 'no:1')];
    expect(lastStance(steps, 'long', 300)?.text).toBe('Ten long se mi líbí.');
    expect(lastStance(steps, 'long', 200 + 31 * 60)?.text).toBe('Ten long se mi líbí.'); // rada v 9:53, vstup v 10:24
    expect(lastStance(steps, 'long', 200 + 3 * 3_600 + 1)).toBeNull();
    const hint = entryHints('long', { time: 200, text: 'bullish' }, null, clock);
    expect(hint).toContain('v t200 napsal: „bullish“'); expect(hint).toContain('navrhni_plan');
    expect(entryHints('long', null, lastStance(steps, 'long', 300), clock)).toContain('K longu jsi v t200 řekl');
    expect(entryHints('long', null, null, clock)).toBe('');
  });
  it('long, který mentor sám poradil po plánu, nesmí kvůli plánu odmítnout', () => {
    const asked = { time: 200, text: 'co long teď?' }, advice = { time: 200, text: 'Long až po 1m close nad 25677,25.' };
    const hint = entryHints('long', asked, advice, clock);
    expect(hint).toContain('plán není důvod k Neberu'); expect(hint).toContain(advice.text); expect(hint).not.toContain('řekni, že je vstup proti plánu');
    // Starší názor než Filipova změna plánu radou k ní není.
    expect(entryHints('long', asked, { ...advice, time: 150 }, clock)).toContain('řekni, že je vstup proti plánu');
  });
});
