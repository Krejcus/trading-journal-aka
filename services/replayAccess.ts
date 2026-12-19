import { apiUrl } from '../utils/runtimeConfig';
import { supabase } from './supabase';

export const supportsLocalModels = true;

// Only the owner of the loaded replay can send its data using an authenticated session.
export async function replayAccess(owner: string | null) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!owner || !session || session.user.id !== owner) return null;
  return {
    url: apiUrl('/api/ai/replay-mentor'),
    headers: { Authorization: 'Bearer ' + session.access_token },
  };
}

export function watchReplayOwner(owner: string | null, stop: () => void) {
  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    if (!session || session.user.id !== owner) stop();
  });
  return () => data.subscription.unsubscribe();
}
