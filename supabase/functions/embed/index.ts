// Edge Function: embed
// Takes a list of items {source_type, source_id, source_date?, content, metadata?},
// generates OpenAI embeddings (text-embedding-3-large @ 1536 dims), and upserts
// them into the caller's ai_embeddings rows.
//
// The OpenAI API key lives only in Supabase secrets — never exposed to clients.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';

interface EmbedItem {
  source_type: 'trade' | 'prep' | 'review';
  source_id: string;
  source_date?: string | null;
  content: string;
  metadata?: Record<string, unknown>;
}

interface EmbedRequest {
  items: EmbedItem[];
}

const OPENAI_API_KEY = Deno.env.get('OPENAI_API_KEY');
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = (JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}').default || Deno.env.get('SUPABASE_ANON_KEY'))!;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

async function openAIEmbed(texts: string[]): Promise<number[][]> {
  const res = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${OPENAI_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'text-embedding-3-large',
      input: texts,
      dimensions: 1536,
    }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`OpenAI embeddings failed (${res.status}): ${err}`);
  }
  const data = await res.json();
  return (data.data as { embedding: number[] }[]).map((d) => d.embedding);
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'method-not-allowed' }, 405);
  if (!OPENAI_API_KEY) return json({ error: 'OPENAI_API_KEY not configured' }, 500);

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'missing-auth' }, 401);

  let body: EmbedRequest;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid-json' }, 400);
  }

  const items = (body.items || []).filter((i) => i?.content?.trim());
  if (items.length === 0) return json({ embedded: 0, errors: [] });
  if (items.length > 100) return json({ error: 'too-many-items', max: 100 }, 400);

  // Build a Supabase client using the caller's JWT so RLS enforces user_id.
  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
  });

  // Get user_id from JWT.
  const { data: userData, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userData?.user) return json({ error: 'auth-failed', detail: userErr?.message }, 401);
  const userId = userData.user.id;

  // Truncate very long content to keep token usage bounded.
  const MAX_CONTENT_CHARS = 8000;
  const texts = items.map((i) => i.content.slice(0, MAX_CONTENT_CHARS));

  let embeddings: number[][];
  try {
    embeddings = await openAIEmbed(texts);
  } catch (e) {
    return json({ error: 'embedding-failed', detail: (e as Error).message }, 502);
  }

  // Build upsert rows.
  const rows = items.map((item, idx) => ({
    user_id: userId,
    source_type: item.source_type,
    source_id: item.source_id,
    source_date: item.source_date ?? null,
    content: texts[idx],
    metadata: item.metadata ?? {},
    embedding: embeddings[idx],
  }));

  const { error: upsertErr } = await supabase
    .from('ai_embeddings')
    .upsert(rows, { onConflict: 'user_id,source_type,source_id' });

  if (upsertErr) return json({ error: 'upsert-failed', detail: upsertErr.message }, 500);

  return json({ embedded: rows.length, errors: [] });
});
