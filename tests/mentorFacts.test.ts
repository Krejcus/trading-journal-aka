import { describe, expect, it } from 'vitest';
import { entryGap, swingBehind, mentorDone, readMentorFacts, type MentorBar, type MentorFacts } from '../services/mentorFacts';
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
    expect(note(now, { stop: now.price - 0.25 })).toMatchObject({ plan: false, topic: 'sl' });
  });
});

describe('vstup na hranu FVG', () => {
  // Impuls 101 → 108: první svíčka má high 101, třetí low 106 (FVG 101 až 106).
  const bar = (i: number, open: number, high: number, low: number, close: number): MentorBar => ({ time: prague(9, 30 + i), open, high, low, close });
  const impulse = [bar(0, 100, 101, 99, 100.5), bar(1, 100.5, 108.5, 100, 108), bar(2, 108, 110, 106, 109), bar(3, 109, 109.5, 107, 108)];
  const limit = { side: 'long' as const, entry: 106, limit: true };
  it('pozná limit na bližší hraně 1m FVG', () => {
    expect(entryGap(impulse, prague(9, 32), limit)?.gap).toMatchObject({ minutes: 1, top: 106, bottom: 101 });
    expect(entryGap(impulse, prague(9, 33), limit)?.touch).toBeUndefined();
  });
  it('uzná limit i ve chvíli, kdy třetí svíčka FVG teprve vzniká, vstup za trh ne', () => {
    expect(entryGap(impulse, prague(9, 31), limit)?.gap).toMatchObject({ minutes: 1, forming: true, bottom: 101 });
    expect(entryGap(impulse, prague(9, 31), { side: 'long', entry: 108 })).toBeNull();
  });
  it('FVG jen na 5m neuzná, všechno se hodnotí na 1m', () => {
    const slow = Array.from({ length: 20 }, (_, i) => bar(i, 100 + i, 102 + i, 99 + i, 101 + i));
    for (let entry = 100; entry < 122; entry += 0.5) expect(entryGap(slow, prague(9, 49), { side: 'long', entry, limit: true })).toBeNull();
  });
  it('SL patří za nejbližší swing za vstupem', () => {
    const dip = [bar(0, 100, 101, 99, 100), bar(1, 100, 104, 97, 103), bar(2, 103, 104, 101, 102), bar(3, 102, 104, 100, 103), bar(4, 103, 106, 102, 105)];
    expect(swingBehind(dip, prague(9, 34), 'long', 103)).toMatchObject({ price: 100 });
    expect(swingBehind(dip, prague(9, 34), 'long', 99.5)).toMatchObject({ price: 97 });
    expect(swingBehind(dip, prague(9, 34), 'long', 96)).toBeNull();
  });
  it('vstup mimo FVG a zavřenou FVG neuzná', () => {
    expect(entryGap(impulse, prague(9, 33), { ...limit, entry: 109 })).toBeNull();
    expect(entryGap([...impulse, bar(4, 108, 108, 99, 100)], prague(9, 34), limit)).toBeNull();
  });
  it('nečte za kurzor', () => {
    for (let i = 0; i < 4; i += 1) expect(entryGap(impulse, prague(9, 30 + i), limit)).toEqual(entryGap(impulse.slice(0, i + 1), prague(9, 30 + i), limit));
  });
  it('po zlomu struktury je limit na hraně podle plánu, ne brzy', () => {
    let checked = 0;
    for (let time = prague(9); time < prague(11); time += 60) {
      const now = facts(time), setup = long(now);
      if (!setup?.shift) continue;
      for (let entry = now.price - 0.25; entry > now.price - 40; entry -= 0.25) {
        const found = entryGap(bars, now.time, { side: 'long', entry, limit: true }, setup);
        if (!found || found.touch) continue;
        const card = note(now, { entry, limit: true, stop: setup.extreme.price - 1, target: entry + 100 });
        expect(card, `${clock(time)} ${card.title} ${card.lead} ${card.question}`).toMatchObject({ plan: true });
        expect(card.title).toContain('Validní long');
        expect(card.steps!.find(s => s.label.includes('FVG'))).toMatchObject({ ok: true, at: found.gap.forming ? 'vzniká' : 'čeká' });
        checked += 1; break;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe('model po trendu', () => {
  // Vlny od 18:00 NY, potom schody nahoru: dva zlomy struktury stejným směrem a 1m FVG po druhém.
  const open = Date.UTC(2025, 10, 11, 23) / 1000, tape: MentorBar[] = [];
  const push = (o: number, h: number, l: number, c: number) => tape.push({ time: open + tape.length * 60, open: o, high: h, low: l, close: c, volume: 100 });
  const wave = (i: number) => 1000 + Math.sin(i / 40) * 80;
  while (open + tape.length * 60 < prague(8, 30)) { const i = tape.length, from = wave(i), to = wave(i + 1); push(from, Math.max(from, to) + 2, Math.min(from, to) - 2, to); }
  let p = tape.at(-1)!.close;
  const leg = (step: number, n: number) => { for (let i = 0; i < n; i += 1) { const wick = i === n - 1 ? 3 : 1; push(p, Math.max(p, p + step) + wick, Math.min(p, p + step) - wick, p + step); p += step; } };
  leg((925 - p) / 10, 10);
  for (let i = 0; i < 6; i += 1) { leg(5, 12); leg(-2.5, 12); }
  const armed = () => {
    for (let time = prague(9, 5); time <= tape.at(-1)!.time; time += 60) {
      const now = readMentorFacts(tape, time)!;
      if (now.trend?.side === 'long' && now.trend.breaks.length >= 2 && now.trend.gap && !now.trend.touch && now.bands.some(b => b.price > now.trend!.gap!.top + 5)) return now;
    }
    throw new Error('trend nenastal');
  };
  const enter = (now: MentorFacts, patch = {}) => {
    const gap = now.trend!.gap!;
    return entryNote({ facts: now, bars: tape, clock, answers: [], order: { id: 't', side: 'long', entry: gap.top, stop: Math.min(gap.bottom, swingBehind(tape, now.time, 'long', gap.top)?.price ?? Infinity) - 1, target: now.bands.filter(b => b.price > gap.top + 5).sort((a, b) => a.price - b.price)[0].price, limit: true, ...patch } });
  };
  it('limit na hraně FVG po dvou zlomech s TP na deviaci je validní a neptá se', () => {
    expect(enter(armed())).toMatchObject({ topic: 'valid', plan: true, asks: false, title: 'Validní long po trendu' });
  });
  it('uzná jen 1m FVG z toho pohybu, ne starší', () => {
    for (let time = prague(9, 5); time <= tape.at(-1)!.time; time += 60) {
      const now = readMentorFacts(tape, time)!;
      if (now.trend?.side !== 'long' || now.trend.breaks.length < 2) continue;
      const since = now.trend.breaks.at(-2)!.from;
      for (let entry = now.price - 1; entry > now.price - 60; entry -= 1) {
        const order = { side: 'long' as const, entry, limit: true }, any = entryGap(tape, time, order), own = entryGap(tape, time, order, undefined, now.trend);
        if (own) expect(own.gap).toMatchObject({ minutes: 1 });
        if (own) expect(own.gap.middle + 60).toBeGreaterThan(since);
        if (!any || own) continue;
        expect(enter({ ...now, setups: [], focus: null, trend: { ...now.trend, gap: any.gap } }, { entry }).plan).toBe(false);
      }
    }
  });
  it('po odrazu stačí první zlom, bez odrazu se zeptá, od čeho to bylo', () => {
    let checked = 0;
    for (let time = prague(9); time <= tape.at(-1)!.time; time += 60) {
      const now = readMentorFacts(tape, time)!;
      if (!now.window || now.trend?.side !== 'long' || !now.trend.gap || now.trend.touch) continue;
      const one = { ...now, setups: [], focus: null, trend: { ...now.trend, breaks: now.trend.breaks.slice(-1), bounce: { band: 'VWAP', time: now.trend.breaks.at(-1)!.time } } };
      const target = now.trend.gap.top + 500, watch = [{ id: 'band:VWAP:long', name: 'VWAP', price: 1, side: 'long' as const, tags: [], why: '', band: true, since: 0, window: now.window }];
      const enterAt = (state: MentorFacts, lossAt?: number) => entryNote({ facts: state, bars: tape, clock, answers: [], watch, lossAt, order: { id: 't', side: 'long', entry: now.trend!.gap!.top, stop: 0, target, limit: true } });
      const card = enterAt(one, time);
      if (!card.plan) continue;
      // Platný setup hned po ztrátě není pomsta a spojí se s hlídaným pásmem.
      expect(card).toMatchObject({ title: 'Validní long po odrazu', level: 'VWAP', watch: 'band:VWAP:long' });
      expect(card.topic).not.toBe('revenge');
      expect(enterAt({ ...one, trend: { ...one.trend, bounce: undefined } })).toMatchObject({ plan: false, topic: 'no-setup' });
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
  });
  it('návrat k pásmu po zlomu odraz nemaže, vlastní hladina ho zpětně nevyrobí', () => {
    let kept = 0, own = 0;
    for (let time = prague(9, 5); time <= tape.at(-1)!.time; time += 60) {
      const now = readMentorFacts(tape, time)!, { trend } = now;
      if (trend?.side !== 'long' || trend.breaks.at(-1)!.time !== time || !now.window) continue;
      const seen = tape.filter(b => b.time <= time), band = now.bands.find(b => b.name === trend.bounce?.band);
      if (band) {
        const next = readMentorFacts([...seen, { time: time + 60, open: now.price, high: now.price + 0.5, low: band.price, close: now.price, volume: 100 }], time + 60)!;
        if (next.trend?.breaks.at(-1)?.time === time) { expect(next.trend.bounce).toBeDefined(); kept += 1; }
      }
      const low = Math.min(...seen.slice(-6).map(b => b.low));
      const mark = (since: number) => readMentorFacts(tape, time, [{ id: 'm', name: 'Moje', own: true, price: low, side: 'long', tags: [], why: '', since, window: now.window! }])!.trend?.bounce?.band;
      expect(mark(time)).not.toBe('Moje');
      if (mark(time - 30 * 60) === 'Moje') own += 1;
    }
    expect(kept).toBeGreaterThan(0);
    expect(own).toBeGreaterThan(0);
  });
  it('SL uvnitř FVG není podle plánu', () => {
    const now = armed();
    expect(enter(now, { stop: now.trend!.gap!.bottom + 0.25 })).toMatchObject({ topic: 'sl', plan: false });
  });
  it('každý zlom ohlásí jednou a nečte za kurzor', () => {
    let before: MentorFacts | null = null; const keys: string[] = [];
    for (let time = prague(8, 59); time <= tape.at(-1)!.time; time += 60) {
      const now: MentorFacts = readMentorFacts(tape, time)!;
      expect(readMentorFacts(tape.filter(b => b.time <= time), time)).toEqual(now);
      keys.push(...marketEvents(before, now, tape, clock).map(e => e.key).filter(k => k.startsWith('trend:')));
      before = now;
    }
    expect(keys.length).toBeGreaterThan(0);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('level, za kterým se cena usadí, je průraz a proti němu mentor neradí', () => {
    const now = readMentorFacts(tape, tape.at(-1)!.time)!;
    const high = now.setups.find(s => s.level.key === 'asia-high')!;
    expect(high.broken).toBeDefined();
    expect(now.focus).not.toBe(high);
  });
  it('bez objemu deviace nehádá', () => {
    expect(readMentorFacts(tape.map(({ volume: _, ...bar }) => bar), prague(9, 10))!.bands).toEqual([]);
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
    expect(scenario.marks.find(m => m.kind === 'ghost')!.ghosts!.every(g => g.slot > 0)).toBe(true);
  });
});
