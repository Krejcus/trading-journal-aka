import { canLink } from './replayMac';
import { supabase } from './supabase';

export const supportsLocalModels = true;

// Only the owner of the loaded replay can send its data using an authenticated session.
export async function replayAccess(owner: string | null) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!owner || !session || session.user.id !== owner) return null;
  // No Supabase access token or API key is ever passed to the Mac.
  if (!canLink()) return null;
  return { url: '', headers: {}, desktop: true };
}

export function watchReplayOwner(owner: string | null, stop: () => void) {
  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    if (!session || session.user.id !== owner) stop();
  });
  return () => data.subscription.unsubscribe();
}
