import { describe, expect, it } from 'vitest';
import { generateDay } from '../mockups/replay-glass/data';
import { readMentorFacts, type MentorBar } from '../services/mentorFacts';
import { mentorTour, tourEnd, tourSwings, wantsTour, withLateGap } from '../services/mentorTour';

const bars: MentorBar[] = generateDay().bars.map(bar => ({ ...bar, time: bar.time - 3600 }));
const cut = Date.UTC(2025, 10, 12, 8, 35) / 1000, clock = (time: number) => new Date((time + 3600) * 1000).toISOString().slice(11, 16);
const read = (source: readonly MentorBar[], at = cut) => { const facts = withLateGap(readMentorFacts(source, at)!, source); return mentorTour(facts, source, clock, tourEnd(facts, clock)); };

describe('viditelná analýza', () => {
  it('pozná, kdy chce Filip celý pohled, a konkrétní otázku nechá na modelu', () => {
    for (const text of ['jak to vidíš od rána?', 'Jak to vidíš ty', 'co vidíš?', 'co tam vidíš ty', 'zanalyzuj graf', 'projdi mi strukturu od rána', 'tak analyzuj 😃']) expect(wantsTour(text), text).toBe(true);
    for (const text of ['co vidíš na svíčce v 9:30?', 'projdi moje obchody', 'jak vidíš ten vstup', 'proč to tak vidíš', 'co bys čekal na VWAP', 'kdy už to graf ukáže']) expect(wantsTour(text), text).toBe(false);
  });
  it('kreslí jen to, co se do kurzoru stalo', () => {
    const tour = read(bars)!;
    expect(tour).toEqual(read(bars.filter(bar => bar.time <= cut)));
    const times = tour.steps.flatMap(({ draw }) => (draw.kind === 'path' || draw.kind === 'band' ? draw.points.map(p => p.time) : draw.kind === 'breaks' ? draw.lines.flatMap(l => [l.from, l.to]) : draw.kind === 'level' ? [draw.taken ?? 0] : [draw.from]));
    expect(Math.max(...times)).toBeLessThanOrEqual(cut);
  });
  it('tři kurzory mají práci, kroky jednoho se nepřekrývají a věty jdou podle konce kresby', () => {
    const { steps, lasts } = read(bars)!;
    expect(new Set(steps.map(step => step.lane)).size).toBe(3);
    for (const lane of ['structure', 'levels', 'bands']) {
      const own = steps.filter(step => step.lane === lane).sort((a, b) => a.at - b.at);
      own.slice(1).forEach((step, i) => expect(step.at).toBeGreaterThan(own[i].at + own[i].lasts));
    }
    const ends = steps.map(step => step.at + step.lasts);
    expect(ends).toEqual([...ends].sort((a, b) => a - b));
    expect(lasts).toBeLessThan(9);
  });
  it('level, který cena nevzala, čeká, a vybraný má čas průrazu', () => {
    for (const { draw } of read(bars)!.steps) if (draw.kind === 'level') {
      const beyond = bars.filter(bar => bar.time <= cut && bar.time >= cut - 9 * 3600 && bar.high > draw.price && bar.low < draw.price);
      if (draw.taken === undefined) expect(beyond).toEqual([]); else expect(bars.find(bar => bar.time === draw.taken)).toBeDefined();
    }
  });
  it('level pozdější session nesebere cena, která byla dál už před jejím koncem', () => {
    const facts = withLateGap(readMentorFacts(bars, cut)!, bars), seen = bars.filter(bar => bar.time <= cut), high = Math.max(...seen.map(bar => bar.high));
    const since = seen.at(-60)!.time, price = Math.max(...seen.slice(-60).map(bar => bar.high)) + 1;
    expect(price).toBeLessThan(high);
    const tour = mentorTour({ ...facts, levels: [{ key: 'london-high', name: 'London high', price, since }] }, bars, clock, tourEnd(facts, clock))!;
    expect(tour.steps.find(step => step.id === 'london-high')!.draw).not.toHaveProperty('taken');
  });
  it('swingy se střídají a zatáček není moc', () => {
    const points = tourSwings(bars.slice(0, 600), 4), turns = points.slice(1).map((p, i) => Math.sign(p.price - points[i].price));
    expect(points.length).toBeLessThanOrEqual(9);
    turns.slice(1, -1).forEach((way, i) => expect(way).toBe(-turns[i]));
  });
  it('krátká data neprochází', () => { expect(read(bars.slice(0, 20), bars[19].time)).toBeNull(); });
});
