import { createClient } from '@supabase/supabase-js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleNativeCors } from './nativeCors.js';
import { createMentorProvider, writeMentorResponse, type MentorDeps } from './replayMentorProvider.js';

export function createReplayMentorHandler(
  deps: MentorDeps & {
    authorize: (token: string) => Promise<string | null>;
    enabled: (id: string) => boolean;
  },
) {
  const provide = createMentorProvider(deps);
  return async (req: VercelRequest, res: VercelResponse) => {
    res.setHeader('Cache-Control', 'no-store');
    if (handleNativeCors(req, res, ['POST'])) return;
    if (req.method !== 'POST') return void res.status(405).end();
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''))
      return void res.status(415).end();
    const auth = req.headers.authorization;
    if (!auth || !/^Bearer \S+$/.test(auth)) return void res.status(401).end();
    if (Number(req.headers['content-length']) > 750000) return void res.status(413).end();
    let user: string | null;
    try {
      user = await deps.authorize(auth.slice(7));
    } catch {
      return void res.status(503).json({ error: 'auth' });
    }
    if (!user) return void res.status(401).end();
    if (!deps.enabled(user)) return void res.status(403).json({ error: 'disabled' });
    const abort = new AbortController();
    res.once('close', () => abort.abort());
    await writeMentorResponse(res, await provide(user, req.body, abort.signal));
  };
}

export const handleReplayMentor = createReplayMentorHandler({
  key: () => process.env.OPENAI_API_KEY,
  now: Date.now,
  fetch: (url, options) => fetch(url, options),
  // Opt in specific accounts before exposing an existing project's billing to app users.
  enabled: (id) => !!process.env.REPLAY_MENTOR_USER_IDS?.split(',').some((s) => s.trim() === id),
  authorize: async (token) => {
    const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const key =
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY;
    if (!url || !key) throw Error('auth');
    const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await client.auth.getUser(token);
    return error ? null : (data.user?.id ?? null);
  },
});
