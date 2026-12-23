import { describe, expect, it } from 'vitest';
import { mentorDone, readMentorFacts, type MentorBar } from '../services/mentorFacts';
import { entryNote, marketEvents, mentorClock, scenarioNote, type MentorAnswer } from '../services/mentorTalk';
import { generateDay } from '../mockups/replay-glass/data';

// Vzorový den náhledu má „pražské“ časy zapsané jako UTC; listopad = UTC+1.
const bars: MentorBar[] = generateDay().bars.map(({ time, open, high, low, close }) => ({ time: time - 3600, open, high, low, close }));
const prague = (hour: number, minute = 0) => Date.UTC(2025, 10, 12, hour - 1, minute) / 1000;
const clock = mentorClock('Europe/Prague');
const facts = (cut: number, source = bars) => readMentorFacts(source, cut)!;

describe('fakta trhu pro mentora', () => {
  it('levely odpovídají svíčkám Asie a předchozího dne', () => {
    const now = facts(prague(9, 0));
    const asia = bars.filter(b => b.time >= prague(1) && b.time < prague(9));
    expect(now.window).toBe('london');
    expect(now.levels.find(l => l.key === 'asia-low')?.price).toBe(Math.min(...asia.map(b => b.low)));
    expect(now.levels.find(l => l.key === 'asia-high')?.price).toBe(Math.max(...asia.map(b => b.high)));
  });

  it('nikdy nečte za kurzor: useknutá data dají v každé minutě totéž', () => {
    for (let time = prague(8, 50); time < prague(17, 30); time += 7 * 60) {
      expect(readMentorFacts(bars.filter(b => b.time <= time), time)).toEqual(readMentorFacts(bars, time));
    }
  });

  it('setup projde kroky po pořádku a každý krok se už nevytratí, dokud nevznikne nový pokus', () => {
    const seen: number[] = [];
    let key = '';
    for (let time = prague(9); time < prague(10, 30); time += 60) {
      const setup = facts(time).setups.find(s => s.level.key === 'asia-low');
      if (!setup) continue;
      if (String(setup.attempt) !== key) { key = String(setup.attempt); seen.length = 0; }
      const base = [!!setup.back, !!setup.shift].filter(Boolean).length;
      expect(base).toBeGreaterThanOrEqual(seen.at(-1) ?? 0);
      seen.push(base);
    }
    expect(seen.at(-1)).toBe(2);
  });

  it('okno NY drží newyorský čas i v týdnech, kdy se posun času liší', () => {
    // 28. 10. 2025: Praha UTC+1, New York ještě UTC−4 → 9:30 NY = 14:30 Praha.
    const flat = (from: number, minutes: number): MentorBar[] => Array.from({ length: minutes }, (_, i) => ({ time: from + i * 60, open: 100, high: 101, low: 99, close: 100 }));
    const source = flat(Date.UTC(2025, 9, 28, 0) / 1000, 15 * 60);
    expect(facts(Date.UTC(2025, 9, 28, 13, 29) / 1000, source).window).toBeNull();
    expect(facts(Date.UTC(2025, 9, 28, 13, 30) / 1000, source).window).toBe('ny');
  });

  it('neúplná data nedají falešný level', () => {
    const cut = bars.filter(b => b.time >= prague(4));
    const keys = facts(prague(9, 5), cut).levels.map(l => l.key);
    expect(keys).not.toContain('asia-low');
    expect(keys).not.toContain('pdl');
  });
});

const at = (test: (f: ReturnType<typeof facts>) => boolean) => {
  for (let time = prague(9); time < prague(11); time += 60) if (test(facts(time))) return facts(time);
  throw new Error('stav nenastal');
};
const long = (f: ReturnType<typeof facts>) => f.setups.find(s => s.side === 'long');
const order = (f: ReturnType<typeof facts>, patch = {}) => ({ id: 'o1', side: 'long' as const, entry: f.price, stop: f.price - 60, target: f.price + 200, ...patch });
const note = (f: ReturnType<typeof facts>, patch = {}, answers: MentorAnswer[] = [], lossAt?: number) => entryNote({ facts: f, bars, order: order(f, patch), clock, answers, lossAt });

describe('co mentor řekne ke vstupu', () => {
  it('před návratem přes level je vstup předčasný', () => {
    const now = at(f => !!long(f) && !long(f)!.back);
    expect(note(now)).toMatchObject({ topic: 'early', title: 'Předčasný long', plan: false, asks: true });
  });
  it('bez sebraného levelu to řekne a zeptá se', () => {
    expect(note(facts(prague(9)))).toMatchObject({ topic: 'no-setup', asks: true });
  });
  it('short proti deviaci pojmenuje', () => {
    const now = at(f => !!long(f)?.back && !f.setups.some(s => s.side === 'short'));
    expect(note(now, { side: 'short', stop: now.price + 40, target: now.price - 80 }).topic).toBe('against');
  });
  it('ztráta před chvílí má přednost před vším ostatním', () => {
    const now = at(f => !!long(f)?.back);
    expect(note(now, {}, [], now.time - 60).topic).toBe('revenge');
    expect(note(now, {}, [], now.time - 600).topic).not.toBe('revenge');
  });
  it('na stejnou věc se neptá znovu od nuly', () => {
    const now = at(f => !!long(f) && !long(f)!.back);
    const saved: MentorAnswer = { id: 'a', topic: 'early', side: 'long', text: 'Vidím absorpci', marketTime: 1, recordedAt: 1, used: 1, results: { t1: 1.5, t2: -1 } };
    const again = note(now, {}, [saved]);
    expect(again).toMatchObject({ recalled: 'a', asks: false });
    expect(again.question).toContain('Vidím absorpci');
    expect(again.question).toContain('2 obchody, +0,5 R');
  });
  it('kompletní setup se SL za extrémem je podle plánu', () => {
    const now = at(f => !!long(f) && mentorDone(long(f)!) === 5);
    const deep = long(now)!.extreme.price - 2;
    expect(note(now, { stop: deep })).toMatchObject({ plan: true, title: 'Validní long' });
    expect(note(now, { stop: long(now)!.extreme.price + 5 })).toMatchObject({ plan: false, topic: 'sl' });
  });
});

describe('události trhu', () => {
  it('každý krok ohlásí právě jednou', () => {
    let before = facts(prague(8, 59));
    const keys: string[] = [];
    for (let time = prague(9); time < prague(11); time += 60) {
      const now = facts(time);
      keys.push(...marketEvents(before, now, bars, clock).map(e => e.key.split(':')[0] + (e.key.includes('asia-low') ? '!' : '')));
      before = now;
    }
    expect(keys.filter(k => k === 'open')).toHaveLength(1);
    expect(keys.filter(k => k === 'done!').length).toBeGreaterThan(0);
  });
  it('scénář se kreslí až za poslední svíčku', () => {
    const now = facts(prague(9));
    const scenario = scenarioNote(now, [])!;
    expect(scenario.marks.find(m => m.kind === 'ghost')!.ghosts!.every(g => g.time > now.time)).toBe(true);
  });
});
