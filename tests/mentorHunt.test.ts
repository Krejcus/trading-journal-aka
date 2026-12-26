import { describe, expect, it } from 'vitest';
import { generateDay } from '../mockups/replay-glass/data';
import { readBands, readMentorFacts, type MentorBar } from '../services/mentorFacts';
import { huntFromText, huntPhase, huntPlace, huntStory, readHunt, readHuntOffer, type MentorHunt } from '../services/mentorHunt';

const bars: MentorBar[] = generateDay().bars.map(bar => ({ ...bar, time: bar.time - 3600 }));
const cut = Date.UTC(2025, 10, 12, 8, 5) / 1000, facts = readMentorFacts(bars, cut)!;
const now = { ...facts, price: 100, bands: [{ name: 'VWAP', price: 104 }, { name: '+1. deviace', price: 110 }, { name: '−1. deviace', price: 97 }, { name: '−2. deviace', price: 90 }], levels: [{ key: 'asia-low', name: 'Asie low', price: 92 }] } as typeof facts;

describe('hlídání na větu', () => {
  it('pozná místo i směr z běžných vět', () => {
    const read = (text: string) => { const hunt = huntFromText(text, now); return hunt && [hunt.place, hunt.side]; };
    expect(read('když na −2. deviaci dostaneme klasickou změnu struktury, dej mi hned vědět')).toEqual(['−2. deviace', 'long']);
    expect(read('Pohlídej short z +1 deviace')).toEqual(['+1. deviace', 'short']);
    expect(read('ozvi se až bude na spodni druhe deviaci zlom')).toEqual(['−2. deviace', 'long']);
    expect(read('dej vědět kdyz se na deviaci zmeni struktura')).toEqual([null, null]);
    expect(read('hlídej Asie low, chci tam choch')).toEqual(['Asie low', 'long']);
  });
  it('otázku, zákaz a nejasnou větu nechá na modelu', () => {
    for (const text of ['hlídáš tu deviaci?', 'nehlídej deviaci', 'na deviaci bych vstoupil', 'hlídej si peníze', 'dej vědět na druhé deviaci']) expect(huntFromText(text, now), text).toBeNull();
  });
  it('od modelu vezme jen místo, které v datech je', () => {
    expect(readHuntOffer({ side: 'long', place: '-2. deviace' }, now)).toMatchObject({ place: '−2. deviace', side: 'long' });
    expect(readHuntOffer({ side: null, place: 'Asie low' }, now)).toMatchObject({ price: 92, side: 'long' });
    expect(readHuntOffer({ place: 'vymyšlený' }, now)).toBeUndefined();
    expect(readHuntOffer({ side: 'nahoru', place: null }, now)).toBeUndefined();
    expect(huntPlace({ id: 'a', since: 0, until: 1, side: 'long', place: null }, now)).toEqual({ name: '−1. deviace', price: 97 });
  });
  it('kroky jdou po sobě, čtou jen minulost a po přetočení se vrátí', () => {
    let found = 0;
    for (const place of ['+1. deviace', '−1. deviace', '+2. deviace', '−2. deviace', 'VWAP']) for (const side of ['long', 'short'] as const) {
      const hunt: MentorHunt = { id: place, since: Date.UTC(2025, 10, 12, 7) / 1000, until: Date.UTC(2025, 10, 12, 16) / 1000, side, place };
      const end = bars.findLast(bar => bar.time <= hunt.until)!.time, last = readHunt(hunt, bars, end);
      if (huntPhase(last) < 3) continue;
      found += 1;
      expect(last.touch!.time).toBeGreaterThan(hunt.since);
      expect(last.shift!.time).toBeGreaterThan(last.touch!.time);
      const done = bars.find(bar => bar.time > last.touch!.time && huntPhase(readHunt(hunt, bars, bar.time)) === 3)!.time;
      // Budoucí svíčky výsledek nemění.
      const early = readHunt(hunt, bars, done);
      expect(readHunt(hunt, bars.filter(bar => bar.time <= done), done)).toEqual(early);
      expect(early.touch).toEqual(last.touch);
      expect(huntPhase(readHunt(hunt, bars, early.touch!.time - 60))).toBeLessThan(3);
      // Dotyk platí proti hodnotě pásma v tu minutu.
      const bands = readBands(bars, bars.findIndex(bar => bar.time === early.touch!.time) + 1)!, bar = bars.find(row => row.time === early.touch!.time)!;
      expect(bands).not.toBeNull();
      expect(side === 'long' ? bar.low <= early.touch!.price + 0.25 : bar.high >= early.touch!.price - 0.25).toBe(true);
      expect(huntStory(early, done).marks.map(mark => mark.id)).toEqual(['touch', 'b0', 'gap']);
    }
    expect(found).toBeGreaterThan(0);
  });
});
