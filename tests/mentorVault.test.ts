import { describe, expect, it, vi } from 'vitest';
import type { ArchivedRow } from '../services/mentorArchive';

vi.mock('../services/supabase', () => ({ supabase: {} }));
const { archiveRows } = await import('../services/mentorArchive');
const { mergeNote, vaultFiles } = await import('../services/mentorVault');
const { writeVault } = await import('../services/mentorVaultFolder');

const T = Date.UTC(2026, 0, 5, 9) / 1000, AT = Date.UTC(2026, 11, 23, 16, 5);
const rows = (): ArchivedRow[] => archiveRows({
  id: 'r1', name: 'První test', positions: [],
  steps: [
    { id: 'said:1', kind: 'said', time: T, at: AT, text: 'Čekám odraz\n# od VWAP', scene: { price: 25_000.5, window: 'london', levels: [['dHigh', 25_020]], bands: [['VWAP', 24_990]] } },
    { id: 'order:1', kind: 'order', time: T + 120, at: AT + 9, text: 'Posunul jsi SL na 24 980.' },
  ],
  records: [
    { id: 'rule:1', kind: 'rule', time: T, at: AT + 2, text: 'BE až po vybrání dHigh.' },
    { id: 'entry:o1', kind: 'entry', time: T + 60, at: AT + 3, orderId: 'o1', side: 'long', level: null, watch: null, tags: [], plan: false },
    { id: 'chat', kind: 'chat', time: T, at: AT, talk: [{ id: 'astra:0', time: T - 86_400, at: AT - 5, me: false, text: 'Jen v účtu' }] },
  ],
  trades: [{ positionId: 'o1', pnl: 100, riskAmount: 50, entryTime: T + 60, exitTime: T + 900 }],
}).map((row, i) => ({ ...row, seq: i + 1, scene: (row.data as { scene?: never }).scene ?? null }));

/** Složka v paměti se stejným rozhraním jako v prohlížeči. */
const folder = () => {
  const files = new Map<string, string>(), missing = () => { throw new DOMException('', 'NotFoundError'); };
  const make = (path: string): FileSystemDirectoryHandle => ({
    getDirectoryHandle: async (name: string) => make(`${path}${name}/`),
    getFileHandle: async (name: string, options?: { create?: boolean }) => {
      if (!files.has(path + name) && !options?.create) missing();
      return { getFile: async () => ({ text: async () => files.get(path + name) }), createWritable: async () => { let text = ''; return { write: async (part: string) => { text += part; }, close: async () => { files.set(path + name, text); }, abort: async () => {} }; } };
    },
  }) as unknown as FileSystemDirectoryHandle;
  return { files, handle: make('') };
};

describe('poznámky pro Obsidian', () => {
  it('den obsahuje zprávu doslova, čas replaye, skutečný čas i trh', () => {
    const day = vaultFiles(rows()).get('První test/Dny/2026-01-05.md')!;
    expect(day).toContain('### 10:00 Ty\n\n> Čekám odraz\n> # od VWAP');
    expect(day).toMatch(/Napsáno 23\. 12\. 2026,? 17:05 · cena 25\s000,5, VWAP 24\s990, dHigh 25\s020/);
    expect(day).toContain('Posunul jsi SL');
    expect(day).toContain('vysledek_r: 2');
  });
  it('rozhovor uložený jen u backtestu se neztratí', () => {
    expect(vaultFiles(rows()).get('První test/Dny/2026-01-04.md')).toContain('Jen v účtu');
  });
  it('pravidla i přehled odkazují na den', () => {
    const files = vaultFiles(rows());
    expect(files.get('Pravidla.md')).toContain('[[Dny/2026-01-05|2026-01-05]]');
    expect(files.get('První test/Přehled.md')).toContain('- [[První test/Dny/2026-01-05|2026-01-05]]: zpráv 1, vstupů 1, výsledek +2 R');
    expect(files.get('Přehled.md')).toContain('- [[První test/Přehled|První test]]: dnů 2, výsledek +2 R');
  });
  it('stejný den ve dvou backtestech se nesmíchá, ani když mají stejný název', () => {
    const second = rows().map(row => ({ ...row, run_id: 'r2', seq: row.seq + 50, body: row.id === 'step:said:1' ? 'Jiná session' : row.body }));
    const files = vaultFiles([...rows(), ...second]), one = files.get('První test/Dny/2026-01-05.md')!, two = files.get('První test 2/Dny/2026-01-05.md')!;
    expect(one).toContain('Čekám odraz'); expect(one).not.toContain('Jiná session');
    expect(two).toContain('Jiná session'); expect(two).not.toContain('Čekám odraz');
    expect(one).toContain('vysledek_r: 2'); expect(two).toContain('vysledek_r: 2');
    expect(files.get('Dny/2026-01-05.md')).toContain('[[První test 2/Dny/2026-01-05|První test]]');
  });
  it('co zapomenul v jiném backtestu, se do dne ani shrnutí nevrátí', async () => {
    const { nextDigest } = await import('../services/mentorDigest');
    const answer = { ...rows()[0], id: 'answer:1', kind: 'record:answer', body: 'Zapomenuté', data: { id: 'answer:1', kind: 'answer', time: T, at: AT, answer: 'a1', text: 'Zapomenuté' }, seq: 40 } as never;
    const forget = { ...rows()[0], run_id: 'r2', run_name: 'HTF', id: 'forget:a1', kind: 'record:forget', body: '', data: { id: 'forget:a1', kind: 'forget', time: T, at: AT + 1, answer: 'a1' }, seq: 41 } as never;
    const talk = [2, 3, 4].map(n => ({ ...rows().find(row => row.id === 'step:said:1')!, id: `step:said:${n}`, seq: 60 + n }));
    const path = 'První test/Dny/2026-01-05.md', find = (list: ArchivedRow[]) => JSON.stringify(nextDigest(list, AT + 3_600_000, new Set())?.items);
    expect(vaultFiles([...rows(), answer]).get(path)).toContain('Zapomenuté');
    expect(vaultFiles([...rows(), answer, forget]).get(path)).not.toContain('Zapomenuté');
    expect(find([...rows(), ...talk, answer])).toContain('Zapomenuté');
    expect(find([...rows(), ...talk, answer, forget])).not.toContain('Zapomenuté');
  });
  it('po přejmenování backtestu zůstává stejná složka', () => {
    const files = vaultFiles([...rows(), { ...rows()[0], id: 'step:said:5', run_name: 'HTF: nový/1', body: 'dál', seq: 60 }]);
    expect(files.get('První test/Přehled.md')).toContain('# HTF: nový/1');
    expect([...files.keys()].some(path => path.startsWith('HTF'))).toBe(false);
  });
  it('místa z průchodu zpětně mají vlastní soubor i s cenou a výsledkem', () => {
    const data = { id: 'hindsight:1', kind: 'hindsight', time: T + 900, at: Date.now(), take: false, text: 'proti 1H', market: 'Londýn', place: { tool: 'Arrow', side: 'long', from: T, entry: 24_912 }, after: { best: 96.75, worst: 4.75 } };
    const files = vaultFiles([...rows(), { ...rows()[0], id: 'hindsight:1', kind: 'record:hindsight', body: '', data, seq: 99 } as never]), text = files.get('První test/Vzal bych a nevzal bych.md')!;
    expect(text).toMatch(/### 2026-01-05 \d\d:\d\d Nevzal bych long\n\n> proti 1H\n\n\*vstup 24\s912 · do hodiny 96,75/);
    expect(files.get('První test/Vysvětlení.md')).not.toContain('proti 1H');
    expect(files.get('První test/Přehled.md')).toContain('[[První test/Vzal bych a nevzal bych|Vzal bych a nevzal bych]]');
    expect(vaultFiles(rows()).has('První test/Vzal bych a nevzal bych.md')).toBe(false);
  });
  it('podruhé nezapíše nic, změněný den přepíše a vlastní poznámky nechá', async () => {
    const { files, handle } = folder(), path = 'První test/Dny/2026-01-05.md';
    expect(await writeVault(handle, rows())).toBe(9);
    expect(await writeVault(handle, rows())).toBe(0);
    files.set(path, `${files.get(path)}Moje poznámka`);
    const more = [...rows(), { ...rows().find(row => row.id === 'step:said:1')!, id: 'step:said:9', body: 'Nová zpráva', seq: 99 }];
    expect(await writeVault(handle, more)).toBe(3);
    expect(files.get(path)).toContain('Nová zpráva');
    expect(files.get(path)!.endsWith('Moje poznámka')).toBe(true);
  });
  it('zásah do horní části ani cizí soubor se neztratí', () => {
    const first = mergeNote('nahoře', null), edited = first.replace('nahoře', 'nahoře a moje věta');
    const next = mergeNote('nahoře nové', edited);
    expect(next.startsWith('nahoře nové')).toBe(true);
    expect(next).toContain('nahoře a moje věta');
    expect(mergeNote('nahoře nové', next)).toBe(next);
    expect(mergeNote('x', 'cizí text')).toContain('cizí text');
  });
});
