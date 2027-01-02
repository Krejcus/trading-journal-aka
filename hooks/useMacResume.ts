import { useEffect } from 'react';
import { hasMac, macEvent } from '../services/replayMac';
import { resumeReplay } from '../services/replayProfile';

const RETRY_MS = 15000;
/** Drží kartu připojenou k Astře na Macu: po otevření, po návratu do okna i po restartu Astry. */
export function useMacResume(owner: string | null, enabled = true) {
  useEffect(() => {
    if (!enabled || !owner || owner === 'preview') return;
    const resume = () => {
      if (!document.hidden && !hasMac(owner)) void resumeReplay(owner).catch(() => {});
    };
    resume();
    const timer = setInterval(resume, RETRY_MS);
    window.addEventListener('focus', resume);
    window.addEventListener(macEvent, resume);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', resume);
      window.removeEventListener(macEvent, resume);
    };
  }, [owner, enabled]);
}
