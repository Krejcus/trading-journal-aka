import { supabase } from './supabase';
import { disconnectMac, openMac, type LinkKind } from './replayMac';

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
  if (kind === 'mentor') {
    release?.();
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user.id !== result.owner) disconnectMac(result.owner);
    });
    release = () => data.subscription.unsubscribe();
  }
  return result;
}
