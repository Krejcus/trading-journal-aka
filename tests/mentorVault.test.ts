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
    const day = vaultFiles(rows()).get('Dny/2026-01-05.md')!;
    expect(day).toContain('### 10:00 Ty\n\n> Čekám odraz\n> # od VWAP');
    expect(day).toMatch(/Napsáno 23\. 12\. 2026,? 17:05 · cena 25\s000,5, VWAP 24\s990, dHigh 25\s020/);
    expect(day).toContain('Posunul jsi SL');
    expect(day).toContain('vysledek_r: 2');
  });
  it('rozhovor uložený jen u backtestu se neztratí', () => {
    expect(vaultFiles(rows()).get('Dny/2026-01-04.md')).toContain('Jen v účtu');
  });
  it('pravidla i přehled odkazují na den', () => {
    const files = vaultFiles(rows());
    expect(files.get('Pravidla.md')).toContain('[[2026-01-05]]');
    expect(files.get('Přehled.md')).toContain('- [[2026-01-05]]: zpráv 1, vstupů 1, výsledek +2 R');
  });
  it('podruhé nezapíše nic, změněný den přepíše a vlastní poznámky nechá', async () => {
    const { files, handle } = folder(), path = 'Dny/2026-01-05.md';
    expect(await writeVault(handle, rows())).toBe(5);
    expect(await writeVault(handle, rows())).toBe(0);
    files.set(path, `${files.get(path)}Moje poznámka`);
    const more = [...rows(), { ...rows().find(row => row.id === 'step:said:1')!, id: 'step:said:9', body: 'Nová zpráva', seq: 99 }];
    expect(await writeVault(handle, more)).toBe(2);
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
