import { get, set } from 'idb-keyval';
import { DIARY, loadArchive, type ArchivedRow } from './mentorArchive';
import { mergeNote, vaultFiles } from './mentorVault';

/** Složka v počítači, kterou Filip vybral. Zápis do ní umí jen Chrome a Edge na počítači. */
type Permission = 'granted' | 'denied' | 'prompt';
export type VaultFolder = FileSystemDirectoryHandle & {
  queryPermission(options: { mode: 'readwrite' }): Promise<Permission>;
  requestPermission(options: { mode: 'readwrite' }): Promise<Permission>;
};
type Picker = { showDirectoryPicker?: (options: { id: string; mode: 'readwrite'; startIn: 'documents' }) => Promise<VaultFolder> };
export const canUseFolder = () => typeof window !== 'undefined' && !!(window as unknown as Picker).showDirectoryPicker;
const key = (owner: string) => `mentor-vault:${owner}`;

/** Musí běžet z kliknutí, jinak prohlížeč výběr zablokuje. Zrušený výběr není chyba. */
export async function pickFolder(owner: string): Promise<VaultFolder | null> {
  try {
    const folder = await (window as unknown as Required<Picker>).showDirectoryPicker({ id: 'mentor', mode: 'readwrite', startIn: 'documents' });
    await set(key(owner), folder);
    return folder;
  } catch (reason) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return null;
    throw reason;
  }
}
export const savedFolder = async (owner: string): Promise<VaultFolder | null> => (await get<VaultFolder>(key(owner))) ?? null;
export const folderAllowed = async (folder: VaultFolder, ask = false) =>
  (await (ask ? folder.requestPermission({ mode: 'readwrite' }) : folder.queryPermission({ mode: 'readwrite' }))) === 'granted';

const readNote = async (folder: FileSystemDirectoryHandle, name: string): Promise<string | null> => {
  try { return await (await (await folder.getFileHandle(name)).getFile()).text(); }
  catch (reason) { if (reason instanceof DOMException && reason.name === 'NotFoundError') return null; throw reason; }
};
/** Zapíše jen soubory, které se změnily. Nic nemaže. Vrací, kolik jich zapsal. */
export async function writeVault(folder: FileSystemDirectoryHandle, rows: readonly ArchivedRow[]): Promise<number> {
  let written = 0;
  for (const [path, made] of vaultFiles(rows)) {
    const parts = path.split('/'), name = parts.pop()!;
    let place = folder;
    for (const part of parts) place = await place.getDirectoryHandle(part, { create: true });
    const old = await readNote(place, name), next = mergeNote(made, old);
    if (next === old) continue;
    const file = await (await place.getFileHandle(name, { create: true })).createWritable();
    try { await file.write(next); await file.close(); } catch (reason) { await file.abort().catch(() => {}); throw reason; }
    written += 1;
  }
  return written;
}
export const loadDiary = (owner: string, have: readonly ArchivedRow[]) => loadArchive(owner, DIARY, have);
