import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MentorStep } from '../services/mentorJournal';
import type { MentorRecord } from '../services/mentorTraining';

const db = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], options: null as unknown, fail: false, asked: [] as { steps: boolean; after: number }[] }));
vi.mock('../services/supabase', () => ({ supabase: { from: () => ({
  select: () => {
    const asked = { steps: true, after: 0 };
    const query = {
      eq: () => query, order: () => query, in: () => query, not: () => { asked.steps = false; return query; }, gt: (_: string, value: number) => { asked.after = value; return query; },
      limit: async () => { db.asked.push({ ...asked }); return { data: [], error: null }; },
    };
    return query;
  },
  upsert: async (batch: Record<string, unknown>[], options: unknown) => { if (db.fail) return { error: new Error('síť') }; db.options = options; db.rows.push(...batch); return { error: null }; },
}) } }));
const { archiveKey, archiveRows, archiveSources, lessonsOfDeleted, loadArchive, saveArchive } = await import('../services/mentorArchive');
const { readMemories } = await import('../services/mentorMemory');

const T = 1_767_600_000, AT = 1_798_000_000_000;
const said: MentorStep = { id: 'said:1', kind: 'said', time: T, at: AT, text: 'BE dávám po vybrání dHigh' };
const astra: MentorStep = { id: 'astra:2', kind: 'astra', time: T, at: AT + 1, text: 'Rozumím.', story: { from: 1, to: 2, marks: [] } };
const rule: MentorRecord = { id: 'rule:1', kind: 'rule', time: T, at: AT, text: 'Jen 9–11.' };
const entry: MentorRecord = { id: 'entry:o1', kind: 'entry', time: T, at: AT, orderId: 'o1', side: 'long', level: null, watch: null, tags: [], plan: false };
const trade = (pnl: number, exitTime = T + 600) => ({ positionId: 'o1', pnl, riskAmount: 50, entryTime: T, exitTime });
const rows = (part: Partial<Parameters<typeof archiveRows>[0]> = {}) => archiveRows({ id: 'r1', name: 'test', steps: [said, astra], records: [rule, entry], trades: [trade(100)], positions: [], ...part });
const stored = (list: ReturnType<typeof archiveRows>) => list.map((row, i) => ({ ...row, seq: i + 1 }));
beforeEach(() => { db.rows = []; db.fail = false; });

describe('archiv mentora', () => {
  it('uloží zprávu doslova, se skutečným časem i místem v replayi', () => {
    expect(rows()[0]).toMatchObject({ kind: 'step:said', body: 'BE dávám po vybrání dHigh', market_at: '2026-01-05T08:00:00.000Z', recorded_at: new Date(AT).toISOString(), data: said });
  });
  it('stejný obsah má stejnou verzi bez ohledu na pořadí klíčů, změněný novou', () => {
    const [first] = rows({ steps: [said] }), [same] = rows({ steps: [JSON.parse('{"text":"BE dávám po vybrání dHigh","at":1798000000000,"time":1767600000,"kind":"said","id":"said:1"}') as MentorStep] });
    expect(archiveKey(same)).toBe(archiveKey(first));
    const [plain, measured] = [entry, { ...entry, tags: ['VWAP'] }].map(record => rows({ steps: [], records: [record], trades: [] })[0]);
    expect(plain.id).toBe(measured.id);
    expect(plain.rev).not.toBe(measured.rev);
  });
  it('z archivu vzniknou tytéž vzpomínky jako ze session', () => {
    const live = readMemories([{ id: 'r1', name: 'test', closedTrades: [trade(100)], mentor: [rule, entry, { id: 'chat', kind: 'chat', time: T, at: AT, talk: [{ id: 'said:1', time: T, at: AT, me: true, text: said.kind === 'said' ? said.text : '' }, { id: 'astra:2', time: T, at: AT + 1, me: false, text: 'Rozumím.' }] }] }]);
    const sort = (list: typeof live) => [...list].sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(sort(readMemories(archiveSources(stored(rows()))))).toEqual(sort(live));
  });
  it('částečně zavřená pozice výsledek nemá a po přetočení platí poslední, nesčítá se', () => {
    expect(rows({ positions: [{ positionId: 'o1' }] }).some(row => row.kind === 'result')).toBe(false);
    const both = stored([...rows(), ...rows({ trades: [trade(-50, T + 900)] })]);
    expect(readMemories(archiveSources(both)).filter(m => m.kind === 'result').map(m => m.r)).toEqual([-1]);
  });
  it('obchod zrušený přetočením je tak označený', () => {
    const rewind: MentorRecord = { id: 'rewind:1', kind: 'rewind', time: T - 600, at: AT + 5_000, from: T + 900 };
    const memories = readMemories(archiveSources(stored(rows({ records: [entry, rewind] }))));
    expect(memories.filter(m => m.kind === 'entry' || m.kind === 'result').every(m => m.text.endsWith('(zrušeno přetočením)'))).toBe(true);
  });
  it('po smazání backtestu zůstanou vysvětlení, obchody se do statistik nevrátí', () => {
    const sources = archiveSources(stored(rows()));
    expect(lessonsOfDeleted(sources, new Set(['r1']))).toEqual([]);
    expect(lessonsOfDeleted(sources, new Set())).toEqual([{ id: 'r1', name: 'test', mentor: [rule] }]);
  });
  it('zápis nic nepřepisuje a po chybě neoznačí nic za uložené', async () => {
    const done: string[] = [], list = rows();
    db.fail = true;
    await expect(saveArchive('u1', list, keys => done.push(...keys))).rejects.toThrow('síť');
    expect(done).toEqual([]);
    db.fail = false;
    await saveArchive('u1', list, keys => done.push(...keys));
    expect(done).toEqual(list.map(archiveKey));
    expect(db.options).toEqual({ onConflict: 'user_id,run_id,id,rev', ignoreDuplicates: true });
  });
  it('nové řádky hledá od vlastní hranice, krok uložený mezi dvěma dotazy nepřeskočí', async () => {
    const [step, , record] = stored(rows());
    await loadArchive('u', undefined, [{ ...step, seq: 10 }, { ...record, seq: 13 }]);
    expect(db.asked).toEqual([{ steps: true, after: 10 }, { steps: false, after: 13 }]);
  });
});
