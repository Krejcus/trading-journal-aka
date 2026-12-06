// Edge Function: summarize-conversation (v4)
//
// Takes a list of {role, content} messages, asks Claude Haiku for a concise
// 1-3 sentence Czech summary that captures: BEHAVIOR PATTERNS, decisions, reactions.
// Then embeds it via OpenAI and upserts into ai_coach_memory with type='conversation_summary'.
//
// v4: ZAKÁZÁNO ukládat konkrétní čísla obchodů / PnL / WR. Předtím Haiku citovalo
// halucinované hodnoty z Sonnet konverzací jako fakta, címž otravovalo paměť
// a coach v dalším chatu opakoval halucinace jako pravdu. Teď ukládáme JEN
// behavior/decisions/insights — historická čísla si coach může dotazovat z DB.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';

const OPENAI_API_KEY = Deno.env.get('OPENAI_API_KEY');
const ANTHROPIC_API_KEY = Deno.env.get('ANTHROPIC_API_KEY');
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

async function haikuSummarize(messages: { role: string; content: string }[]): Promise<string> {
  const trimmed = messages
    .filter(m => m.role === 'user' || m.role === 'assistant')
    .map(m => `${m.role === 'user' ? 'User' : 'Coach'}: ${(m.content || '').replace(/\s+/g, ' ').slice(0, 800)}`)
    .join('\n\n');

  const prompt = `Shrnť tuto konverzaci mezi obchodníkem (User) a AI trading coachem (Coach) do 1-3 stručných vět v češtině. Zachyť:
- O ČEM byla (téma, dotaz)
- BEHAVIORAL INSIGHT (jaké chování/vzorec se probíral)
- ROZHODNUTÍ nebo REAKCE uživatele (souhlasil/nesouhlasil, co se zavázal/odmítl)

⛔ KRITICKÓ — NEZAPISUJ:
- Konkrétní čísla obchodů, PnL, WR, profit factor, množství obchodů, datumy obchodů
- Statistiky a metriky
- Historické datům

✅ ZAPISUJ POUZE:
- Patterns chování ("revenge po SL", "otevřel grafy z nudy", "dodržel daily limit")
- Rozhodnutí ("souhlasil s pravidlem X", "zavázal se ke check-in")
- Emoční stav ("frustrace po správně ukončeném dni")
- Klade dotazy / žádá změnu ("chtěl prozkoumat sniffing")

DOVOD: Čísla a statistiky má coach v DB — nedává smysl je ukládat do paměti (může se změnit, může být z halucinace). Paměť je pro chování/insights, ne pro data.

NEZAČÍNEJ frázemi typu "Shrnutí:" — jen rovnou věty.

KONVERZACE:
${trimmed}

SHRNUTÍ (max 2-3 věty, bez konkrétních čísel):`;

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': ANTHROPIC_API_KEY!,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'claude-haiku-4-5',
      max_tokens: 250,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Haiku failed (${res.status}): ${err}`);
  }
  const data = await res.json();
  const text = (data.content?.[0]?.text || '').trim();
  if (!text) throw new Error('Haiku returned empty text');
  return text;
}

async function openAIEmbed(text: string): Promise<number[]> {
  const res = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'text-embedding-3-large', input: text, dimensions: 1536 }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`OpenAI embed failed (${res.status}): ${err}`);
  }
  const data = await res.json();
  return data.data[0].embedding;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'method-not-allowed' }, 405);
  if (!OPENAI_API_KEY) return json({ error: 'OPENAI_API_KEY not configured' }, 500);
  if (!ANTHROPIC_API_KEY) return json({ error: 'ANTHROPIC_API_KEY not configured' }, 500);

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'missing-auth' }, 401);

  let body: { conversation_id: string; messages: { role: string; content: string }[]; date?: string };
  try { body = await req.json(); }
  catch { return json({ error: 'invalid-json' }, 400); }

  if (!body.conversation_id || !body.messages?.length) {
    return json({ error: 'missing-fields' }, 400);
  }
  if (body.messages.length < 2) return json({ skipped: true, reason: 'too-short' });

  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userData?.user) return json({ error: 'auth-failed' }, 401);
  const userId = userData.user.id;

  let summary: string;
  try { summary = await haikuSummarize(body.messages); }
  catch (e) { return json({ error: 'summarize-failed', detail: (e as Error).message }, 502); }

  let embedding: number[];
  try { embedding = await openAIEmbed(summary); }
  catch (e) { return json({ error: 'embed-failed', detail: (e as Error).message }, 502); }

  await supabase.from('ai_coach_memory')
    .delete()
    .eq('user_id', userId)
    .eq('type', 'conversation_summary')
    .eq('source_ref', body.conversation_id);

  const { error: insErr } = await supabase.from('ai_coach_memory').insert({
    user_id: userId,
    type: 'conversation_summary',
    content: summary,
    metadata: { message_count: body.messages.length },
    importance: 5,
    memory_date: body.date || new Date().toISOString().slice(0, 10),
    source_ref: body.conversation_id,
    embedding,
  });

  if (insErr) return json({ error: 'insert-failed', detail: insErr.message }, 500);

  return json({ ok: true, summary });
});
