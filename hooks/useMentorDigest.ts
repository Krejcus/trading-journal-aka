import { useEffect, useRef } from 'react';
import { saveArchive, type ArchivedRow } from '../services/mentorArchive';
import { DIGEST_SYSTEM, digestRequest, digestRow, nextDigest, readDigestReply } from '../services/mentorDigest';
import { loadDiary } from '../services/mentorVaultFolder';
import { askAside, mentorStatus } from '../services/replayCloud';

const CHECK_MS = 5 * 60_000, FIRST_MS = 60_000;

/** Na pozadí doplňuje shrnutí dnů, jeden po druhém. Běží na Macu vedle rozhovoru, takže ho nezdrží. */
export function useMentorDigest(enabled: boolean, owner: string | null, linked: boolean, saved: () => void) {
  const done = useRef(saved);
  done.current = saved;
  useEffect(() => {
    if (!enabled || !owner || !linked) return;
    const stop = new AbortController(), failed = new Set<string>();
    let rows: ArchivedRow[] = [], timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      let more = false;
      try {
        rows = [...rows, ...await loadDiary(owner, rows)];
        // Den, na kterém to spadlo, nesmí zdržet ostatní ani se zkoušet pořád dokola.
        const job = nextDigest(rows, Date.now(), failed);
        // Starší Astra vedlejší úkoly neumí. Shrnutí se dožene, až bude na Macu nová.
        if (job && !stop.signal.aborted && (await mentorStatus(owner, stop.signal)).aside) {
          const { message, lines } = digestRequest(job);
          const digest = readDigestReply(job, lines, await askAside(owner, { system: DIGEST_SYSTEM, message }, stop.signal));
          if (stop.signal.aborted) return;
          more = true;
          if (!digest) failed.add(`${job.run}:${job.day}:${job.basis}`);
          else { await saveArchive(owner, [digestRow(digest, job, Date.now())], () => {}); done.current(); }
        }
      } catch { /* Mac se odpojil nebo vypadla síť. Přepis je v bezpečí, zkusí se to příště. */ }
      finally { if (!stop.signal.aborted) timer = setTimeout(() => void check(), more ? 1_000 : CHECK_MS); }
    };
    timer = setTimeout(() => void check(), FIRST_MS);
    return () => { stop.abort(); clearTimeout(timer); };
  }, [enabled, linked, owner]);
}
