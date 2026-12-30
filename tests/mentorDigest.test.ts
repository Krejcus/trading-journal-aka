import { describe, expect, it, vi } from 'vitest';
import type { ArchivedRow, ArchiveRow } from '../services/mentorArchive';

vi.mock('../services/supabase', () => ({ supabase: {} }));
const { archiveRows, archiveSources } = await import('../services/mentorArchive');
const { QUIET_MS, digestRequest, digestRow, nextDigest, readDigestReply, readDigests } = await import('../services/mentorDigest');
const { vaultFiles } = await import('../services/mentorVault');

const T = Date.UTC(2026, 0, 5, 9) / 1000, AT = Date.UTC(2026, 11, 26, 6), LATER = AT + QUIET_MS + 60_000;
const talk = (n: number, day = 0) => Array.from({ length: n }, (_, i) => ({ id: `${i % 2 ? 'astra' : 'said'}:${day}${i}`, kind: i % 2 ? 'astra' as const : 'said' as const, time: T + day * 86_400 + i * 60, at: AT + day * 1_000 + i, text: `zpráva ${day}${i}` }));
const seqs = (rows: ArchiveRow[], from = 0): ArchivedRow[] => rows.map((row, i) => ({ ...row, seq: from + i + 1 }));
const diary = (...steps: ReturnType<typeof talk>) => seqs(archiveRows({ id: 'r', name: 'Test', steps, records: [], trades: [], positions: [] }));
const reply = JSON.stringify({ points: [
  { part: 'topic', text: 'Řešili jste BE.', from: [1, 2, 99] },
  { part: 'lesson', text: 'Bez zdroje', from: [77] },
  { part: 'jiné', text: 'Neznámá část', from: [1] },
  { part: 'open', text: 'Kdy brát první level?', from: [3] },
] });

describe('shrnutí dne', () => {
  it('čeká, až se domluví, a krátký rozhovor nechá být', () => {
    expect(nextDigest(diary(...talk(4)), AT + 60_000)).toBeNull();
    expect(nextDigest(diary(...talk(3)), LATER)).toBeNull();
    expect(nextDigest(diary(...talk(4)), LATER)?.day).toBe('2026-01-05');
  });
  it('bod bez skutečné zprávy se nepoužije, nečitelná odpověď je null', () => {
    const job = nextDigest(diary(...talk(4)), LATER)!, { lines, message } = digestRequest(job);
    expect(message).toContain('[1] 10:00 Filip: zpráva 00');
    expect(readDigestReply(job, lines, `Tady: ${reply}`)!.points).toEqual([
      { part: 'topic', text: 'Řešili jste BE.', from: ['said:00', 'astra:01'] },
      { part: 'open', text: 'Kdy brát první level?', from: ['said:02'] },
    ]);
    expect(readDigestReply(job, lines, 'nevím')).toBeNull();
    expect(readDigestReply(job, lines, '{"points":[]}')).toBeNull();
  });
  it('hotový den se nepíše znovu, po další zprávě ano a jiné dny počkají na řadu', () => {
    const rows = diary(...talk(4), ...talk(4, 1)), job = nextDigest(rows, LATER)!;
    const done = [...rows, ...seqs([digestRow(readDigestReply(job, digestRequest(job).lines, reply)!, job, LATER)], 100)];
    expect(nextDigest(done, LATER)?.day).toBe('2026-01-06');
    expect(nextDigest(rows, LATER, new Set([`${job.run}:${job.day}:${job.basis}`]))?.day).toBe('2026-01-06');
    const more = [...done, ...seqs(archiveRows({ id: 'r', name: 'Test', steps: [{ id: 'said:x', kind: 'said', time: T + 999, at: AT + 9, text: 'ještě něco' }], records: [], trades: [], positions: [] }), 200)];
    expect(nextDigest(more, LATER)?.day).toBe('2026-01-05');
  });
  it('stejný den ve dvou backtestech má dvě shrnutí a staré společné se použije, když sedí', () => {
    const first = diary(...talk(4)), second = seqs(archiveRows({ id: 'r2', name: 'HTF', steps: talk(4).map(step => ({ ...step, id: `${step.id}b`, text: `htf ${step.text}` })), records: [], trades: [], positions: [] }), 50);
    const job = nextDigest(first, LATER)!, digest = readDigestReply(job, digestRequest(job).lines, reply)!;
    const old = seqs([{ ...digestRow(digest, job, LATER), id: `digest:${job.day}`, data: { ...digest, run: undefined } }], 100);
    const next = nextDigest([...first, ...second, ...old], LATER)!;
    expect(next.run).toBe('r2');
    expect(digestRequest(next).message).not.toContain('Filip: zpráva');
    const files = vaultFiles([...first, ...second, ...old]);
    expect(files.get('Test/Dny/2026-01-05.md')).toContain('Řešili jste BE.');
    expect(files.get('HTF/Dny/2026-01-05.md')).not.toContain('Řešili jste BE.');
  });
  it('v Obsidianu je nahoře a odkazuje na zprávy v přepisu', () => {
    const rows = diary(...talk(4)), job = nextDigest(rows, LATER)!;
    const done = [...rows, ...seqs([digestRow(readDigestReply(job, digestRequest(job).lines, reply)!, job, LATER)], 100)];
    const day = vaultFiles(done).get('Test/Dny/2026-01-05.md')!;
    expect(day.indexOf('## Shrnutí')).toBeLessThan(day.indexOf('## Průběh'));
    expect(day).toContain('- Řešili jste BE. [[#^said-00|10:00]] [[#^astra-01|10:01]]');
    expect(day).toMatch(/\* \^said-00\n/);
    expect(readDigests(done).size).toBe(1);
  });
  it('shrnutí se do mentorových vzpomínek nepočítá', () => {
    const rows = diary(...talk(4)), job = nextDigest(rows, LATER)!;
    const row = seqs([digestRow(readDigestReply(job, digestRequest(job).lines, reply)!, job, LATER)], 100);
    expect(archiveSources([...rows, ...row])).toEqual(archiveSources(rows));
  });
  it('obchod zrušený přetočením si vyžádá nové shrnutí', () => {
    const entry = { id: 'entry:o', kind: 'entry' as const, time: T + 60, at: AT + 5, orderId: 'o', side: 'long' as const, level: null, watch: null, tags: [], plan: false };
    const rows = (undone: boolean) => seqs(archiveRows({ id: 'r', name: 'Test', steps: talk(4), records: [entry, ...(undone ? [{ id: 'rewind:1', kind: 'rewind' as const, time: T, at: AT + 9, from: T + 600 }] : [])], trades: [], positions: [] }));
    expect(nextDigest(rows(true), LATER)!.basis).not.toBe(nextDigest(rows(false), LATER)!.basis);
  });
});
