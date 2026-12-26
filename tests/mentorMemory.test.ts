import { describe, expect, it } from 'vitest';
import { memoryLine, pickMemories, readMemories, searchMemories, visibleMemories, type MemorySource } from '../services/mentorMemory';
import type { MentorRecord } from '../services/mentorTraining';

const DAY = 86_400, T = 1_767_600_000;
const stamp = (time: number) => new Date(time * 1000).toISOString().slice(0, 16).replace('T', ' ');
const talk = (...lines: [number, boolean, string][]): MentorRecord => ({
  id: 'chat', kind: 'chat', time: T, at: 1, talk: lines.map(([time, me, text], i) => ({ id: `${me ? 'said' : 'astra'}:${i}`, time, at: 1_000 + i * 1_000, me, text })),
});
const source = (mentor: MentorRecord[], more: Partial<MemorySource> = {}): MemorySource => ({ id: 'r1', name: 'test', mentor, ...more });
const entry = (part: Partial<Extract<MentorRecord, { kind: 'entry' }>> = {}): MentorRecord => ({ id: 'entry:o1', kind: 'entry', time: T, at: 5, orderId: 'o1', side: 'long', level: 'Asie low', watch: null, tags: [], plan: false, ...part });

describe('vzpomínky', () => {
  it('kopie backtestu nic nezdvojí a zapomenuté zmizí', () => {
    const records: MentorRecord[] = [talk([T, true, 'ahoj']), { id: 'rule:1', kind: 'rule', time: T, at: 1, text: 'staré' }, { id: 'rule:2', kind: 'rule', time: T, at: 2, text: 'nové', replaces: 'rule:1' }];
    expect(readMemories([source(records), source(records, { id: 'r2' })]).map(m => m.text).sort()).toEqual(['ahoj', 'nové']);
  });
  it('výsledek je vzpomínka až od zavření a běžící pozice žádný nemá', () => {
    const trades = [{ positionId: 'o1', pnl: 100, riskAmount: 50, exitTime: T + 600 }], all = readMemories([source([entry()], { closedTrades: trades })]);
    expect(all.find(m => m.kind === 'result')).toMatchObject({ time: T + 600, r: 2 });
    expect(visibleMemories(all, T + 60).map(m => m.kind)).toEqual(['entry']);
    expect(readMemories([source([entry()], { closedTrades: trades, positions: [{ positionId: 'o1' }] })]).some(m => m.kind === 'result')).toBe(false);
  });
});

describe('budoucnost zůstane skrytá', () => {
  const all = readMemories([source([talk([T, true, 'dnes long'], [T + DAY, true, 'zítra to spadlo na 25100,50'], [T + 90 * DAY, true, 'BE dávám po vybrání 26100,25'], [T + 90 * DAY, false, 'jo souhlasím']),
    { id: 'rule:1', kind: 'rule', time: T + DAY, at: 9, text: 'Obchoduju 9–11.' }])]);
  it('z blízkých dní projde jen pravidlo, ze vzdálených Filipovo vysvětlení bez cen a data', () => {
    const seen = visibleMemories(all, T);
    expect(seen.map(m => m.text)).toEqual(['dnes long', 'Obchoduju 9–11.', 'BE dávám po vybrání …']);
    expect(memoryLine(seen[2], stamp)).toBe('[z jiného období] Filip: BE dávám po vybrání …');
  });
  it('nenajde ji hledání, výběr ani rozsah dat', () => {
    expect(searchMemories(all, { text: 'spadlo' }, T, stamp).total).toBe(0);
    expect(pickMemories(all, { text: 'spadlo zítra' }, T, stamp)).not.toContain('spadlo');
    expect(searchMemories(all, { from: T + 60 * DAY }, T, stamp).total).toBe(0);
  });
  it('co Filip řekl po přetočení, čeká, až replay dojede tam, kam už viděl', () => {
    const later = readMemories([source([{ id: 'rewind:1', kind: 'rewind', time: T, at: 500, from: T + 3_600 }, talk([T + 60, true, 'vím, že to spadne'])])]);
    expect(visibleMemories(later, T + 120)).toEqual([]);
    expect(visibleMemories(later, T + 3_600)).toHaveLength(1);
  });
});

describe('hledání', () => {
  const all = readMemories([source([talk(
    [T, false, 'Dala bys BE?'], [T, true, 'jj taky bych dával BE, jsme v posledním FVG'], [T, false, 'Rozumím.'],
    [T, true, 'odraz od 1 deviace snižuje kvalitu longu'], [T, true, 'minutový graf je základ'],
  ), entry({ measure: undefined })])]);
  it('najde jiný tvar slova, synonymum i text bez diakritiky a přidá okolní zprávy', () => {
    expect(searchMemories(all, { text: 'odrazu od deviaci' }, T, stamp).text.split('\n')[1]).toContain('snižuje kvalitu');
    const be = searchMemories(all, { text: 'breakeven' }, T, stamp);
    expect(be.total).toBe(2);
    expect(be.text).toContain('Rozumím.');
    expect(searchMemories(all, { text: 'minutovy' }, T, stamp).total).toBe(1);
  });
  it('stránky se vejdou do limitu, nic nevynechají ani nezopakují', () => {
    const many = readMemories([source([talk(...Array.from({ length: 120 }, (_, i): [number, boolean, string] => [T, true, `zpráva číslo ${i} o limitu`]))])]);
    const first = searchMemories(many, { text: 'limit' }, T, stamp, 1_000), lines: string[] = [];
    for (let page = 1; page <= first.pages; page += 1) { const { text } = searchMemories(many, { text: 'limit', page }, T, stamp, 1_000); expect(text.length).toBeLessThanOrEqual(1_000); lines.push(...text.split('\n').filter(Boolean)); }
    expect(lines).toHaveLength(120);
    expect(new Set(lines).size).toBe(120);
  });
  it('výběr drží strop a dává přednost situaci', () => {
    const text = pickMemories(all, { text: 'mám dát BE?' }, T, stamp, 260);
    expect(text.length).toBeLessThanOrEqual(260);
    expect(text).toContain('posledním FVG');
  });
});
