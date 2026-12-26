import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import variant from '@jitl/quickjs-singlefile-mjs-release-sync';
import { localDay, localStamp } from '../services/mentorAgentMemory.js';
import { searchMemories, type MemoryKind, type MentorMemory } from '../services/mentorMemory.js';
import { newQuickJSWASMModuleFromVariant, shouldInterruptAfterDeadline, type QuickJSWASMModule } from 'quickjs-emscripten-core';

/**
 * Nástroje, které má agent mentora na Macu k ruce. Claude Code je pustí jako místní MCP server.
 * Kód od modelu běží v QuickJS (WebAssembly): nemá soubory, síť ani procesy, jen data, která
 * dostane níž. Žádný jiný nástroj agent nemá, k brokerovi, kopírce ani k počítači se nedostane.
 */
export interface AgentData {
  /** Nic po téhle minutě agent nesmí vidět. */
  cursor: number; symbol: string; zone: string;
  /** [čas, open, high, low, close, volume] */
  bars: number[][];
  entries: unknown[];
}
interface SavedTool { name: string; about: string; code: string }

const DATA = 'data.json', MEMORIES = 'vzpominky.json', TOOLS = 'nastroje.json';
const LIMIT = 8_000, SECONDS = 5, MEMORY = 128 * 1024 * 1024, MAX_TOOLS = 40, MAX_CODE = 6_000;
const NAME = /^[a-z][a-zA-Z0-9_]{1,30}$/;

const save = (dir: string, file: string, value: unknown) => {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const next = join(dir, `${file}.${process.pid}.tmp`);
  writeFileSync(next, JSON.stringify(value), { mode: 0o600 });
  renameSync(next, join(dir, file));
};
const load = <T>(dir: string, file: string, empty: T): T => {
  try { return JSON.parse(readFileSync(join(dir, file), 'utf8')) as T; } catch { return empty; }
};
/** Bez dat se soubor smaže, aby výpočet neběžel nad jiným replayem. */
export const saveAgentData = (dir: string, data: AgentData | undefined) => (data ? save(dir, DATA, { ...data, bars: data.bars.filter(bar => bar[0] <= data.cursor) }) : rmSync(join(dir, DATA), { force: true }));
/** Vzpomínky ke kurzoru jednoho replaye. Bez nich se nehledá v cizích. */
export const saveMemories = (dir: string, memories: readonly MentorMemory[]) => save(dir, MEMORIES, memories);
export const savedTools = (dir: string) => load<SavedTool[]>(dir, TOOLS, []);

/** Co má kód k dispozici. Čas je text v místním pásmu, aby s ním model nemusel počítat. */
const PRELUDE = `
const svicky = __data.bars.map(b => ({ cas: b[6], den: b[6].slice(0, 10), hodina: b[6].slice(11), t: b[0], o: b[1], h: b[2], l: b[3], c: b[4], v: b[5] }));
const obchody = __data.entries;
const ted = __data.now;
const tf = minuty => { const out = []; for (const s of svicky) { const t = Math.floor(s.t / (minuty * 60)) * minuty * 60, x = out[out.length - 1]; if (x && x.t === t) { x.h = Math.max(x.h, s.h); x.l = Math.min(x.l, s.l); x.c = s.c; x.v += s.v; } else out.push({ ...s, t }); } return out; };
const fvg = (rada = svicky) => rada.slice(2).flatMap((c, i) => { const a = rada[i], b = rada[i + 1]; const out = c.l > a.h ? { smer: 'long', dole: a.h, nahore: c.l } : c.h < a.l ? { smer: 'short', dole: c.h, nahore: a.l } : null; if (!out) return []; const dal = rada.slice(i + 3), near = out.smer === 'long' ? out.nahore : out.dole; const dotek = dal.find(s => out.smer === 'long' ? s.l <= near : s.h >= near); return [{ ...out, cas: b.cas, dotek: dotek ? dotek.cas : null }]; });
const prumer = xs => xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
`;

let engine: Promise<QuickJSWASMModule> | undefined;
export async function runCode(code: string, data: AgentData, tools: readonly SavedTool[] = []): Promise<{ ok: boolean; text: string }> {
  engine ??= newQuickJSWASMModuleFromVariant(variant);
  const stamp = localStamp(data.zone);
  const runtime = (await engine).newRuntime({ memoryLimitBytes: MEMORY, interruptHandler: shouldInterruptAfterDeadline(Date.now() + SECONDS * 1000) });
  const context = runtime.newContext();
  try {
    const input = context.newString(JSON.stringify({ now: stamp(data.cursor), entries: data.entries, bars: data.bars.filter(bar => bar[0] <= data.cursor).map(bar => [...bar.slice(0, 6), stamp(bar[0])]) }));
    context.setProp(context.global, '__json', input); input.dispose();
    const own = tools.map(tool => `nastroje[${JSON.stringify(tool.name)}] = (${tool.code});`).join('\n');
    const result = context.evalCode(`(() => { const __data = JSON.parse(__json); delete globalThis.__json; ${PRELUDE}\nconst nastroje = {};\n${own}\nconst __out = (() => {\n${code}\n})(); return JSON.stringify(__out === undefined ? null : __out); })()`);
    if ('error' in result && result.error) {
      const error = context.dump(result.error) as { name?: string; message?: string };
      result.error.dispose();
      return { ok: false, text: error?.message === 'interrupted' ? `Výpočet trval přes ${SECONDS} s.` : `${error?.name ?? 'Chyba'}: ${error?.message ?? 'neznámá'}` };
    }
    const value = context.unwrapResult(result), text = context.getString(value); value.dispose();
    return { ok: true, text: text.length > LIMIT ? `${text.slice(0, LIMIT)}… (zkráceno, vrať menší výsledek)` : text };
  } finally { context.dispose(); runtime.dispose(); }
}

/** Jak se druhy vzpomínek jmenují pro model. */
const KINDS: Record<string, MemoryKind[]> = { rozhovor: ['said', 'mentor'], vysvetleni: ['said', 'answer'], obchod: ['entry', 'result', 'answer'], plan: ['prep', 'level'], pravidlo: ['rule', 'refused'] };

const text = { type: 'string' }, number = { type: 'number' };
const nullable = (type: object) => ({ anyOf: [type, { type: 'null' }] });
const tool = (name: string, description: string, properties: Record<string, object>, required: string[]) => ({ name, description, inputSchema: { type: 'object', properties, required } });
/** Tyhle nic nepočítají. Jejich vstup jde do appky, ta ho ověří a nakreslí nebo nabídne k potvrzení. */
export const SHOW_TOOLS = ['nakresli', 'navrhni_pravidlo', 'navrhni_plan'];
export const agentTools = (dir: string) => [
  tool('spocitej', `Spustí JavaScript nad daty replaye a vrátí, co vrátí return. K dispozici: svicky (1m, pole {cas "RRRR-MM-DD HH:MM", den, hodina, t, o, h, l, c, v}), obchody (Filipovy dřívější vstupy {id, time, measure, r}), ted, tf(minuty), fvg(rada) → {smer, dole, nahore, cas, dotek}, prumer(pole).${savedTools(dir).length ? ` Tvoje uložené nástroje v objektu nastroje: ${savedTools(dir).map(t => `${t.name} (${t.about})`).join('; ')}.` : ''} Bez sítě a souborů, do ${SECONDS} s.`, { kod: text }, ['kod']),
  tool('uloz_nastroj', 'Uloží funkci, kterou budeš potřebovat i příště. Pak ji voláš ve spocitej jako nastroje.nazev(...). Stejný název starou verzi nahradí.', { nazev: text, popis: text, kod: { type: 'string', description: 'Výraz s funkcí, třeba (den) => ...' } }, ['nazev', 'popis', 'kod']),
  tool('hledej_v_pameti', 'Hledá ve všem, co jste s Filipem dřív řešili: rozhovory doslova, jeho vysvětlení, plány, vstupy a výsledky. Bez slov vrátí nejnovější.', {
    slova: text, druhy: { type: 'array', items: { enum: Object.keys(KINDS) } }, strana: { enum: ['long', 'short'] }, okno: { enum: ['london', 'ny'] },
    od: { type: 'string', description: 'den replaye RRRR-MM-DD' }, do: { type: 'string', description: 'poslední den RRRR-MM-DD včetně' }, stranka: { type: 'integer', minimum: 1 },
  }, []),
  tool('nakresli', 'Nakreslí do grafu značky nebo ukázku vlastních svíček.', {
    draw: { type: 'array', maxItems: 6, items: { type: 'object', properties: { kind: { enum: ['line', 'zone', 'candle', 'break'] }, from: text, to: text, top: number, bottom: number, label: text }, required: ['kind', 'from', 'to'] } },
    sim: { type: 'object', properties: { level: nullable(number), name: text, bars: { type: 'array', items: { type: 'array' } }, trade: { type: 'object' } }, required: ['bars'] },
    hunt: { type: 'object', properties: { side: { enum: ['long', 'short', null] }, place: nullable({ type: 'string' }) } },
    order: { type: 'object', properties: { side: { enum: ['long', 'short'] }, entry: number, stop: number, target: nullable(number) }, required: ['side', 'entry', 'stop'] },
  }, []),
  tool('navrhni_pravidlo', 'Nabídne Filipovi pravidlo k potvrzení. Platí, až ho potvrdí.', { rule: text, replaces: nullable(text), check: nullable({ type: 'object' }) }, ['rule']),
  tool('navrhni_plan', 'Nabídne Filipovi plán session k potvrzení.', { bias: { enum: ['long', 'short', 'neutral'] }, watch: { type: 'array', items: { type: 'object', properties: { level: nullable(text), price: number, side: { enum: ['long', 'short'] }, why: text }, required: ['price', 'side', 'why'] } } }, ['bias', 'watch']),
];

const NO_DATA: AgentData = { cursor: 0, symbol: '', zone: 'Europe/Prague', bars: [], entries: [] };
export async function callTool(dir: string, name: string, args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  if (SHOW_TOOLS.includes(name)) return { ok: true, text: 'Appka to dostala. Znovu to neposílej. Co jsi už napsala, neopakuj a neshrnuj. Když nechybí nic podstatného, skonči.' };
  const data = load(dir, DATA, NO_DATA);
  if (name === 'hledej_v_pameti') {
    const { slova, druhy, strana, okno, stranka } = args, last = localDay(args.do, data.zone);
    const found = searchMemories(load<MentorMemory[]>(dir, MEMORIES, []), {
      text: typeof slova === 'string' ? slova : undefined, kinds: Array.isArray(druhy) ? druhy.flatMap(kind => KINDS[String(kind)] ?? []) : undefined,
      side: strana === 'long' || strana === 'short' ? strana : undefined, window: okno === 'london' || okno === 'ny' ? okno : undefined,
      from: localDay(args.od, data.zone), to: last === undefined ? undefined : last + 86_399, page: Number(stranka) || 1,
    }, data.cursor, localStamp(data.zone));
    return { ok: true, text: found.total ? `Nalezeno ${found.total}, stránka ${found.page} z ${found.pages}.\n${found.text}` : 'Nic takového v paměti není.' };
  }
  const tools = savedTools(dir), code = String(args.kod ?? '');
  if (!code.trim() || code.length > MAX_CODE) return { ok: false, text: `Kód chybí nebo má přes ${MAX_CODE} znaků.` };
  if (name === 'spocitej') return runCode(code, data, tools);
  if (name !== 'uloz_nastroj') return { ok: false, text: 'Takový nástroj není.' };
  const saved = { name: String(args.nazev ?? ''), about: String(args.popis ?? '').slice(0, 160), code };
  if (!NAME.test(saved.name)) return { ok: false, text: 'Název smí mít jen písmena bez diakritiky, číslice a podtržítko.' };
  const rest = tools.filter(t => t.name !== saved.name);
  if (rest.length >= MAX_TOOLS) return { ok: false, text: `Uložených je už ${MAX_TOOLS} nástrojů. Nahraď některý.` };
  // Rozbitá funkce by shodila každý další výpočet, proto se napřed zkusí.
  const tried = await runCode(`return typeof nastroje[${JSON.stringify(saved.name)}];`, data, [...rest, saved]);
  if (!tried.ok || tried.text !== '"function"') return { ok: false, text: tried.ok ? 'kod musí být funkce.' : tried.text };
  save(dir, TOOLS, [...rest, saved]);
  return { ok: true, text: `Uloženo jako nastroje.${saved.name}.` };
}

/** MCP přes stdin a stdout. Stačí tři metody, celé SDK by tu bylo navíc. */
export function serveTools(dir: string, input: NodeJS.ReadableStream = process.stdin, output: NodeJS.WritableStream = process.stdout) {
  const reply = (id: unknown, body: object) => output.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...body })}\n`);
  createInterface({ input }).on('line', async line => {
    let message: { id?: unknown; method?: string; params?: { protocolVersion?: string; name?: string; arguments?: Record<string, unknown> } };
    try { message = JSON.parse(line); } catch { return; }
    const { id, method, params } = message;
    if (id === undefined) return;
    if (method === 'initialize') return void reply(id, { result: { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'mentor', version: '1' } } });
    if (method === 'ping') return void reply(id, { result: {} });
    if (method === 'tools/list') return void reply(id, { result: { tools: agentTools(dir) } });
    if (method !== 'tools/call') return void reply(id, { error: { code: -32601, message: 'neznámá metoda' } });
    const done = await callTool(dir, params?.name ?? '', params?.arguments ?? {}).catch(error => ({ ok: false, text: error instanceof Error ? error.message : 'chyba' }));
    reply(id, { result: { content: [{ type: 'text', text: done.text }], isError: !done.ok } });
  });
}
