import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import type { MentorMemory } from '../services/mentorMemory.js';
import { saveAgentData, saveMemories, SHOW_TOOLS, type AgentData } from './mentorAgentTools.js';

/**
 * Stálý agent mentora: nepozměněný Claude Code s Filipovým vlastním přihlášením. Proces běží celou
 * dobu, takže si pamatuje rozhovor a nestartuje znovu u každé zprávy. Vestavěné nástroje (příkazy,
 * soubory, web) má vypnuté, umí jen to, co je v `mentorAgentTools`.
 */
/** `intro` jsou pravidla a dosavadní rozhovor. Pošle se, jen když proces začíná od nuly. */
export interface AgentAsk { session: string; system: string; intro: string; message: string; image?: string; model?: string }
export interface AgentDeps {
  dir: string; claude: string;
  /** Příkaz, kterým Claude Code pustí nástroje. */
  tools: { command: string; args: string[] };
  start?: (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }) => ChildProcess;
}
export const AGENT_MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6'] as const;
/** Změřeno na Filipově Macu 25. 12. 2026: v navazujících zprávách je Opus jen asi o vteřinu pomalejší než Sonnet. */
const DEFAULT_MODEL = 'claude-opus-5-6';
/** Po přerušení má agent chvíli na dokončení, pak se pustí nový. */
const SETTLE_MS = 3_000;
const TURN_MS = 90_000;
/** Dlouhý rozhovor zpomaluje a ukrajuje z limitu. Po tolika dotazech začne nový proces s `intro`. */
const MAX_TURNS = 40;
/** Kolik otevřených karet s replayem si drží svá data. */
const MAX_SESSIONS = 4;

/** Proměnné s klíčem by účtovaly API místo předplatného. */
const environment = () => {
  const env = { ...process.env };
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDECODE']) delete env[key];
  return env;
};
const failure = (reason: string) => (/usage limit|session limit|rate limit|hit your/i.test(reason) ? 'claude_limit' : /authenticat|401|log ?in|OAuth/i.test(reason) ? 'claude_login' : 'claude_failed');

interface Kept { data?: AgentData; memories: Map<string, MentorMemory> }
interface Turn { push: (frame: object) => void; end: (error?: string) => void; wrote: boolean }
interface Live { key: string; child: ChildProcess; turn: Turn | null; idle: Promise<void>; settle: () => void; request: number; turns: number }

export function createMentorAgent({ dir, claude, tools, start = spawn }: AgentDeps) {
  let live: Live | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  const latest = new Map<string, Kept>();
  /** Data čekají na dotaz své karty. Kdyby se zapsala hned, přepsala by je agentovi uprostřed výpočtu pro jinou kartu. */
  const own = (session: string) => {
    const kept: Kept = latest.get(session) ?? { memories: new Map() };
    latest.delete(session); latest.set(session, kept);
    while (latest.size > MAX_SESSIONS) latest.delete(latest.keys().next().value!);
    return kept;
  };
  /** Vrací, kolik vzpomínek karta na Macu má. Když to appce nesedí (Astra běží znovu), pošle je celé. */
  const keep = (session: string, data: AgentData) => { const kept = own(session); kept.data = data; return kept.memories.size; };
  const remember = (session: string, { fresh, put, gone }: { fresh: boolean; put: readonly MentorMemory[]; gone: readonly string[] }) => {
    const { memories } = own(session);
    if (fresh) memories.clear();
    gone.forEach(id => memories.delete(id));
    put.forEach(memory => memories.set(memory.id, memory));
    return memories.size;
  };

  const stop = (target: Live | null = live, reason = 'claude_failed') => {
    if (!target) return;
    if (live === target) live = null;
    target.turn?.end(reason); target.turn = null; target.settle();
    target.child.kill();
  };

  function open(key: string, { system, model }: AgentAsk): Live {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const names = ['spocitej', 'uloz_nastroj', 'hledej_v_pameti', ...SHOW_TOOLS].map(name => `mcp__mentor__${name}`);
    const child = start(claude, [
      '-p', '--model', AGENT_MODELS.find(known => known === model) ?? DEFAULT_MODEL, '--effort', 'low',
      '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--no-session-persistence',
      '--setting-sources', '', '--strict-mcp-config', '--mcp-config', JSON.stringify({ mcpServers: { mentor: { type: 'stdio', command: tools.command, args: [...tools.args, dir] } } }),
      '--tools', '', '--allowedTools', names.join(','), '--permission-mode', 'dontAsk', '--system-prompt', system,
    ], { cwd: dir, env: environment() });
    const next: Live = { key, child, turn: null, idle: Promise.resolve(), settle: () => {}, request: 0, turns: 0 };
    let pending = '';
    child.stdout!.setEncoding('utf8').on('data', (data: string) => {
      const lines = (pending + data).split('\n');
      pending = lines.pop()!;
      for (const line of lines) if (line.trim()) read(next, line);
    });
    child.stderr?.resume();
    child.stdin!.on('error', () => stop(next));
    child.on('error', () => stop(next, 'claude_missing'));
    child.on('close', () => stop(next));
    return next;
  }

  function read(target: Live, line: string) {
    let event: { type?: string; is_error?: boolean; result?: string; event?: { type?: string; delta?: { type?: string; text?: string } }; message?: { content?: { type?: string; name?: string; input?: unknown }[] } };
    try { event = JSON.parse(line); } catch { return; }
    const { turn } = target;
    if (event.type === 'result') {
      target.turn = null; target.settle();
      turn?.end(event.is_error ? failure(event.result ?? '') : undefined);
      return;
    }
    if (!turn) return;
    if (event.type === 'stream_event') {
      const delta = event.event?.delta;
      if (delta?.type === 'text_delta' && delta.text) { turn.wrote = true; turn.push({ delta: delta.text }); }
      // Mezi názorem a doplněním po výpočtu je nový blok textu.
      if (event.event?.type === 'content_block_stop' && turn.wrote) { turn.wrote = false; turn.push({ delta: '\n' }); }
      return;
    }
    if (event.type === 'assistant') for (const block of event.message?.content ?? []) {
      const name = block.type === 'tool_use' ? block.name?.replace('mcp__mentor__', '') : undefined;
      if (name) turn.push(SHOW_TOOLS.includes(name) ? { tool: name, input: block.input } : { working: name });
    }
  }

  /** Jeden dotaz po druhém. Nový dotaz ten předchozí přeruší a počká, až agent zmlkne. */
  function ask(question: AgentAsk, signal: AbortSignal): Response {
    const encoder = new TextEncoder();
    let mine: Turn | undefined;
    const kept = latest.get(question.session), data = kept?.data, memories = [...kept?.memories.values() ?? []];
    const interrupt = () => {
      const target = live;
      if (!target || !mine || target.turn !== mine) { mine?.end('claude_failed'); return; }
      mine.end('claude_failed');
      target.child.stdin!.write(`${JSON.stringify({ type: 'control_request', request_id: `stop-${target.request += 1}`, request: { subtype: 'interrupt' } })}\n`);
      const idle = target.idle, timer = setTimeout(() => stop(target), SETTLE_MS);
      void idle.then(() => clearTimeout(timer));
    };
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        let ended = false;
        const timer = setTimeout(interrupt, TURN_MS);
        mine = {
          wrote: false,
          push: frame => { if (!ended) controller.enqueue(encoder.encode(`${JSON.stringify(frame)}\n`)); },
          end: error => {
            if (ended) return;
            controller.enqueue(encoder.encode(`${JSON.stringify(error ? { error } : { done: true })}\n`));
            ended = true; clearTimeout(timer); signal.removeEventListener('abort', interrupt); controller.close();
          },
        };
        const turn = mine;
        signal.addEventListener('abort', interrupt, { once: true });
        queue = queue.then(async () => {
          await live?.idle;
          if (ended) return;
          saveAgentData(dir, data); saveMemories(dir, memories);
          const key = `${question.session}\n${question.model ?? ''}\n${question.system}`;
          if (live?.key !== key || live.turns >= MAX_TURNS) { stop(); live = open(key, question); }
          const target = live, fresh = target.turns === 0;
          target.turns += 1;
          target.idle = new Promise(done => { target.settle = done; });
          target.turn = turn;
          const image = /^data:(image\/jpeg);base64,(.+)$/.exec(question.image ?? '');
          target.child.stdin!.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: [
            ...(image ? [{ type: 'image', source: { type: 'base64', media_type: image[1], data: image[2] } }] : []), { type: 'text', text: fresh ? `${question.intro}\n\n${question.message}` : question.message },
          ] } })}\n`);
        }).catch(() => turn.end('claude_failed'));
      },
      cancel: interrupt,
    });
    return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' } });
  }

  /** Jen jestli je kdo přihlášený. Vypršené přihlášení se pozná až z odpovědi na dotaz. */
  const status = () => new Promise<{ installed: boolean; signedIn: boolean }>(done => {
    execFile(claude, ['auth', 'status'], { env: environment(), timeout: 8_000 }, (error, stdout) => {
      try { done({ installed: true, signedIn: (JSON.parse(stdout) as { loggedIn?: boolean }).loggedIn === true }); }
      catch { done({ installed: (error as NodeJS.ErrnoException | null)?.code !== 'ENOENT', signedIn: false }); }
    });
  });
  return { ask, keep, remember, status, stop: () => stop() };
}
export type MentorAgent = ReturnType<typeof createMentorAgent>;
