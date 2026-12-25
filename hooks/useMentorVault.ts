import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ArchivedRow } from '../services/mentorArchive';
import { canUseFolder, folderAllowed, loadDiary, pickFolder, savedFolder, writeVault, type VaultFolder } from '../services/mentorVaultFolder';

const WRITE_MS = 5_000;
export type VaultState = 'none' | 'ask' | 'writing' | 'saved' | 'error';

/** Drží složku pro Obsidian ve shodě s archivem. `version` se zvedne pokaždé, když do archivu něco přibylo. */
export function useMentorVault(enabled: boolean, owner: string | null, version: number) {
  const [folder, setFolder] = useState<VaultFolder | null>(null);
  const [state, setState] = useState<VaultState>('none');
  const cache = useRef<{ owner: string | null; rows: ArchivedRow[] }>({ owner: null, rows: [] });
  const queue = useRef(Promise.resolve());

  const write = useCallback((target: VaultFolder) => {
    // Jeden zápis po druhém, dva naráz by si přepsaly stejný soubor.
    queue.current = queue.current.then(async () => {
      if (!owner) return;
      try {
        if (!await folderAllowed(target)) { setState('ask'); return; }
        setState('writing');
        if (cache.current.owner !== owner) cache.current = { owner, rows: [] };
        const mine = cache.current;
        const added = await loadDiary(owner, mine.rows.reduce((max, row) => Math.max(max, row.seq), 0));
        mine.rows = [...mine.rows, ...added];
        await writeVault(target, mine.rows);
        setState('saved');
      } catch { setState('error'); }
    });
  }, [owner]);

  useEffect(() => {
    setFolder(null); setState('none');
    if (!enabled || !owner || !canUseFolder()) return;
    let gone = false;
    void savedFolder(owner).then(found => { if (!gone && found) setFolder(found); }, () => {});
    return () => { gone = true; };
  }, [enabled, owner]);
  useEffect(() => {
    if (!folder) return;
    const timer = setTimeout(() => write(folder), WRITE_MS);
    return () => clearTimeout(timer);
  }, [folder, version, write]);

  const choose = useCallback(async () => {
    if (!owner) return;
    try { const picked = await pickFolder(owner); if (picked) { setFolder(picked); write(picked); } } catch { setState('error'); }
  }, [owner, write]);
  const allow = useCallback(async () => {
    if (!folder) return;
    try { if (await folderAllowed(folder, true)) write(folder); } catch { setState('error'); }
  }, [folder, write]);
  return useMemo(() => ({ supported: canUseFolder() && !!owner, name: folder?.name ?? null, state, choose, allow }), [allow, choose, folder, owner, state]);
}
