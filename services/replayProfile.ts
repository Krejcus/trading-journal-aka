import { supabase } from './supabase';
import { disconnectMac, hasMac, openMac, resumeMac, type LinkKind } from './replayMac';

export async function replayProfile() {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user || !user.id || user.id === 'preview') return null;
  const label = user.email?.replace(/^(.).+@/, '$1…@').slice(0, 85) || 'Profil ' + user.id.slice(-6);
  return { owner: user.id, label };
}

let release: (() => void) | undefined;
/** Po odhlášení nebo změně účtu spojení skončí. */
function guard(owner: string) {
  release?.();
  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    if (session?.user.id !== owner) disconnectMac(owner);
  });
  release = () => data.subscription.unsubscribe();
}
/** Obnoví trvalé spojení bez okna a bez klikání. */
export async function resumeReplay(owner: string) {
  if (hasMac(owner) || (await replayProfile())?.owner !== owner) return;
  if (await resumeMac(owner)) guard(owner);
}
export async function linkReplay(kind: LinkKind, signal: AbortSignal, owner?: string | null, blocked?: (url: string) => void) {
  const result = await openMac(
    kind,
    async () => {
      const current = await replayProfile();
      return owner && current?.owner !== owner ? null : current;
    },
    signal,
    blocked,
  );
  if (kind === 'mentor') guard(result.owner);
  return result;
}
