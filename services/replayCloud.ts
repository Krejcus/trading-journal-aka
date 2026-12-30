import { hasMac, localModelRequest } from './replayMac';
import { replayAccess } from './replayAccess';
import type { ReplaySight } from './replaySight';

export class MentorFailure extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}
export const cloudError = (reason: unknown) =>
  reason instanceof MentorFailure
    ? reason.message
    : 'Spojení s Mentorem se přerušilo. Zkontroluj síť a zkus to znovu.';
const unavailable = 'Server Mentora není dostupný. Zkontroluj jeho spuštění.';
const incomplete = 'Odpověď nedorazila celá. Zkus zprávu odeslat znovu.';
const configuration = 'Na serveru chybí klíč OpenAI. Místní režim můžeš používat dál.';
function checkPlanIssue(code: unknown) {
  if (code === 'claude_limit') throw new MentorFailure('Limit předplatného Claude je vyčerpaný. Zkus to po jeho obnovení.', 429);
  if (code === 'claude_login') throw new MentorFailure('Claude na Macu není přihlášený. Spusť v Terminálu claude auth login.', 401);
  if (code === 'claude_missing') throw new MentorFailure('Na Macu chybí Claude Code.', 503);
  if (code === 'claude_failed') throw new MentorFailure('Claude odpověď nedokončil. Zkus to znovu.', 502);
  if (code === 'plan_renewal')
    throw new MentorFailure(
      'Připojení k ChatGPT teď nejde obnovit. Dotaz se neodeslal. Zkus to za chvíli.',
      503,
    );
  if (code === 'plan_limit')
    throw new MentorFailure(
      'Limit pro aplikaci nebo tarif je vyčerpaný. V ChatGPT otevři správu využití.',
      429,
    );
  if (code === 'plan_usage')
    throw new MentorFailure('Využití tarifu ChatGPT teď nejde ověřit. Zkus to později.', 503);
  if (code === 'plan_policy')
    throw new MentorFailure('ChatGPT nepovolil přístup pro tento účet nebo pracovní prostor.', 403);
  if (code === 'plan_capability')
    throw new MentorFailure('Tento typ požadavku přes tarif ChatGPT není dostupný.', 400);
  if (code === 'plan_image')
    throw new MentorFailure('ChatGPT odmítl snímek grafu. Obnov náhled a zkontroluj obrázek.', 400);
  if (code === 'plan_request') throw new MentorFailure('ChatGPT odmítl formát požadavku z Replaye.', 400);
  if (code === 'plan_unavailable')
    throw new MentorFailure('Služba ChatGPT je dočasně nedostupná. Připojení zůstává uložené v paměti.', 503);
  if (code === 'plan_stream')
    throw new MentorFailure('ChatGPT nevrátil očekávaný proud odpovědi. Výsledek nešlo ověřit.', 502);
  if (code === 'plan_network')
    throw new MentorFailure('Nepodařilo se navázat spojení s ChatGPT. Zkontroluj síť.', 502);
}

async function post(owner: string | null, data: object, signal: AbortSignal) {
  const access = await replayAccess(owner);
  if (!access) throw new MentorFailure('Přihlas se jako vlastník tohoto Replaye.');
  signal.throwIfAborted();
  const desktop = 'desktop' in access && access.desktop === true;
  if (desktop && !hasMac(owner)) {
    if ('mode' in data && data.mode === 'status')
      return Response.json({ configured: false, plan: true, reason: 'not_paired' });
    throw new MentorFailure('Připoj Astru na Macu. Zpráva se neodeslala.', 409);
  }
  const response =
    desktop && owner
      ? await localModelRequest(owner, data, signal)
      : await fetch(access.url, {
          method: 'POST',
          signal,
          headers: { ...access.headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
          cache: 'no-store',
          redirect: 'error',
        });
  if (!response.ok) {
    const code = await response
      .json()
      .then((r) => r?.error)
      .catch(() => undefined);
    if (code === 'not_paired')
      throw new MentorFailure('Astra na Macu se odpojila. Zkus ji znovu připojit.', 409);
    checkPlanIssue(code);
    throw new MentorFailure(
      response.status === 401
        ? 'Přihlášení vypršelo. Přihlas se znovu.'
        : response.status === 403
          ? 'Přístup k OpenAI pro tento účet není zapnutý.'
          : response.status === 429
            ? 'Byl dosažen limit služby. Zkus to později.'
            : response.status === 413
              ? 'Podklady jsou příliš velké. Zkus vypnout sdílení obrázku.'
              : code === 'unconfigured'
                ? configuration
                : code === 'key'
                  ? 'OpenAI odmítlo serverový klíč nebo oprávnění k modelu.'
                  : code === 'model'
                    ? 'Server nemá přístup k vybranému modelu.'
                    : code === 'timeout'
                      ? 'Vypršel čas pro odpověď.'
                      : code === 'provider'
                        ? 'OpenAI nedokončilo požadavek. Zkontroluj dostupnost modelu.'
                        : unavailable,
      response.status,
    );
  }
  return response;
}

export async function mentorStatus(owner: string | null, signal: AbortSignal) {
  const res = await post(owner, { mode: 'status' }, signal);
  const data = await res.json().catch(() => ({}));
  if (typeof data?.configured !== 'boolean') throw new MentorFailure(unavailable);
  if (!data.configured && !data.plan) throw new MentorFailure(configuration);
  return data as {
    configured: boolean;
    renewable?: boolean;
    plan?: boolean;
    astra?: boolean;
    /** Na Macu běží agent s Claudem. */
    agent?: boolean;
    /** Astra umí i `askAside`. */
    aside?: boolean;
    model?: string;
    reason?: string;
    waiting?: boolean;
  };
}

export async function exchangeOffer(owner: string | null, sdp: string, signal: AbortSignal) {
  const res = await post(owner, { mode: 'voice', sdp }, signal);
  const data = await res.json().catch(() => null);
  if (typeof data?.sdp !== 'string' || !/^v=0\r?\n/.test(data.sdp)) throw new MentorFailure(unavailable);
  return data.sdp as string;
}

export async function askChatGPT(
  owner: string | null,
  question: string,
  sight: Pick<ReplaySight, 'context' | 'image'>,
  signal: AbortSignal,
  show: (text: string) => void,
  mode: 'chat' | 'study' | 'playbook' = 'chat',
) {
  const res = await post(owner, { mode, question, context: sight.context, image: sight.image }, signal);
  if (!res.body || !res.headers.get('content-type')?.includes('application/x-ndjson'))
    throw new MentorFailure(unavailable);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '',
    text = '';
  try {
    while (true) {
      const part = await reader.read();
      signal.throwIfAborted();
      if (part.done) throw new MentorFailure(incomplete);
      const lines = (buffer + part.value).split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        const event = JSON.parse(line);
        checkPlanIssue(event.error);
        if (event.done && text.trim()) return text.trim();
        if (typeof event.delta !== 'string' || text.length + event.delta.length > 24000)
          throw new MentorFailure(incomplete);
        text += event.delta;
      }
      show(text);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export interface AgentQuestion { session: string; system: string; intro: string; message: string; image?: string; model?: string }
export type AgentEvent = { text: string; tools: { name: string; input: Record<string, unknown> }[]; working?: string; /** Odpověď zazněla a je u ní kresba nebo návrh. */ said?: boolean };
/** Kratší text před kresbou ještě nemusí být odpověď. */
const ANSWER = 40;
/**
 * Přidá jednu událost, `false` = neznámá. Po kresbě nebo návrhu agent rád celou odpověď zopakuje jinými slovy,
 * takže další text platí, jen když mezitím něco počítal.
 */
export function addAgentEvent(now: AgentEvent, event: { delta?: unknown; working?: unknown; tool?: unknown; input?: unknown }): boolean {
  if (typeof event.delta === 'string') { if (!now.said) now.text += event.delta; now.working = undefined; }
  else if (typeof event.working === 'string') { now.working = event.working; now.said = false; }
  else if (typeof event.tool === 'string' && event.input && typeof event.input === 'object') {
    now.tools.push({ name: event.tool, input: event.input as Record<string, unknown> });
    now.said = now.text.trim().length >= ANSWER;
  } else return false;
  return true;
}
/** Data, nad kterými agent počítá. Jdou jen na Filipův Mac. */
export async function sendAgentData(owner: string | null, session: string, data: object, signal: AbortSignal, mode: 'data' | 'memory' = 'data'): Promise<number> {
  const res = await post(owner, { mode, session, data: JSON.stringify(data) }, signal);
  // Kolik vzpomínek Mac pro tenhle rozhovor drží.
  return Number((await res.json()).held) || 0;
}
/** Text chodí průběžně, kresby a návrhy jako volání nástrojů. */
export async function askAgent(owner: string | null, question: AgentQuestion, signal: AbortSignal, show: (now: AgentEvent) => void): Promise<AgentEvent> {
  return readAgent(await post(owner, { mode: 'agent', ...question }, signal), signal, show);
}
/**
 * Jednorázový úkol mimo rozhovor (shrnutí dne). Běží vedle něj, takže ho nezdrží ani nepřeruší.
 * Volat, jen když `mentorStatus` hlásí `aside`. Starší Astra ho odmítne.
 */
export const askAside = async (owner: string | null, task: { system: string; message: string; model?: string }, signal: AbortSignal): Promise<string> =>
  (await readAgent(await post(owner, { mode: 'aside', ...task }, signal), signal, () => {})).text;
async function readAgent(res: Response, signal: AbortSignal, show: (now: AgentEvent) => void): Promise<AgentEvent> {
  if (!res.body || !res.headers.get('content-type')?.includes('application/x-ndjson')) throw new MentorFailure(unavailable);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  const now: AgentEvent = { text: '', tools: [] };
  let buffer = '';
  try {
    while (true) {
      const part = await reader.read();
      signal.throwIfAborted();
      if (part.done) throw new MentorFailure(incomplete);
      const lines = (buffer + part.value).split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        const event = JSON.parse(line);
        checkPlanIssue(event.error);
        if (event.done) return { text: now.text.trim(), tools: now.tools, working: undefined };
        if (!addAgentEvent(now, event)) throw new MentorFailure(incomplete);
        if (now.text.length > 24000) throw new MentorFailure(incomplete);
      }
      show({ ...now });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function planAction(owner: string | null, mode: 'login' | 'logout', signal: AbortSignal) {
  const res = await post(owner, { mode }, signal);
  if (mode === 'logout') return;
  const url = new URL((await res.json()).url);
  if (url.origin !== 'https://auth.openai.com' || url.pathname !== '/api/accounts/authorize')
    throw new MentorFailure(unavailable);
  return url.href;
}

// Deliberately omit the drawing list, bars, decisions and conversation. The
// visual check should not be answerable from the structured replay context.
export function checkChartImage(
  owner: string | null,
  sight: ReplaySight,
  signal: AbortSignal,
  show: (s: string) => void,
) {
  if (!sight.image) throw new MentorFailure('Chybí obrázek grafu.');
  const { symbol, cursor } = JSON.parse(sight.context);
  return askChatGPT(
    owner,
    'Popiš pouze to, co skutečně vidíš na obrázku. Jakou má graf barvu pozadí a svíček? Rozliš ruční kresby od svíček a cenových čar. U každé viditelné kresby uveď tvar, barvu, směr a polohu vůči svíčkám. Neviditelné údaje nehádej. Stručně, do 80 slov.',
    { ...sight, context: JSON.stringify({ symbol, cursor }) },
    signal,
    show,
  );
}
