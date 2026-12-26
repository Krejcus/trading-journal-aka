import { useEffect, useRef } from 'react';
import { saveArchive, type ArchivedRow } from '../services/mentorArchive';
import { DIGEST_SYSTEM, digestRequest, digestRow, nextDigest, readDigestReply } from '../services/mentorDigest';
import { loadDiary } from '../services/mentorVaultFolder';

const CHECK_MS = 5 * 60_000, FIRST_MS = 60_000;
export type AskAside = (question: { system: string; message: string }, signal: AbortSignal) => Promise<string>;

/** Na pozadí doplňuje shrnutí dnů. `ask` je null, dokud vedlejší volání na Macu není k dispozici. */
export function useMentorDigest(enabled: boolean, owner: string | null, ask: AskAside | null, saved: () => void) {
  const done = useRef(saved);
  done.current = saved;
  useEffect(() => {
    if (!enabled || !owner || !ask) return;
    const stop = new AbortController(), failed = new Set<string>();
    let rows: ArchivedRow[] = [], timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      let more = false;
      try {
        rows = [...rows, ...await loadDiary(owner, rows)];
        // Den, na kterém to spadlo, nesmí zdržet ostatní ani se zkoušet pořád dokola.
        const job = nextDigest(rows, Date.now(), failed);
        if (job && !stop.signal.aborted) {
          const { message, lines } = digestRequest(job);
          const digest = readDigestReply(job, lines, await ask({ system: DIGEST_SYSTEM, message }, stop.signal));
          if (stop.signal.aborted) return;
          more = true;
          if (!digest) failed.add(`${job.day}:${job.basis}`);
          else { await saveArchive(owner, [digestRow(digest, job, Date.now())], () => {}); done.current(); }
        }
      } catch { /* Mac se odpojil nebo vypadla síť. Přepis je v bezpečí, zkusí se to příště. */ }
      finally { if (!stop.signal.aborted) timer = setTimeout(() => void check(), more ? 1_000 : CHECK_MS); }
    };
    timer = setTimeout(() => void check(), FIRST_MS);
    return () => { stop.abort(); clearTimeout(timer); };
  }, [ask, enabled, owner]);
}
