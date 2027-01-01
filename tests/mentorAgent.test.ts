import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMentorAgent, type AgentAsk } from '../server/mentorAgent';
import { localDay, memoryParcels, readParcel } from '../services/mentorAgentMemory';
import type { MentorMemory } from '../services/mentorMemory';
import { callTool, saveAgentData, saveMemories, savedTools, type AgentData } from '../server/mentorAgentTools';
import { acceptsAgentRequest, acceptsMacRequest } from '../services/replayMac';
import { addAgentEvent, type AgentEvent } from '../services/replayCloud';
import { AGENT_SYSTEM, agentData, agentIntro, agentMessage, agentSay, readAgentReply } from '../services/mentorAgentChat';
import { readMentorFacts, type MentorBar } from '../services/mentorFacts';
import { mentorClock } from '../services/mentorTalk';
import { generateDay } from '../mockups/replay-glass/data';

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'mentor-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const data: AgentData = { cursor: 1_767_692_460, symbol: 'MNQ', zone: 'Europe/Prague', entries: [{ r: 2 }], bars: [0, 1, 2, 3].map(i => [1_767_692_400 + i * 60, 10, 12 + i, 9, 11, 5]) };

describe('nástroje agenta', () => {
  it('počítají jen nad svíčkami do kurzoru a bez přístupu k počítači', async () => {
    saveAgentData(dir, data);
    expect(readFileSync(join(dir, 'data.json'), 'utf8')).not.toContain(String(data.bars[2][0]));
    expect(await callTool(dir, 'spocitej', { kod: 'return svicky.map(s => s.cas)' })).toEqual({ ok: true, text: '["2026-01-06 10:40","2026-01-06 10:41"]' });
    const reach = 'return [typeof fetch, typeof process, typeof require, typeof XMLHttpRequest, typeof __json, typeof setTimeout]';
    expect((await callTool(dir, 'spocitej', { kod: reach })).text).toBe(JSON.stringify(Array(6).fill('undefined')));
    expect((await callTool(dir, 'spocitej', { kod: 'return import("fs")' })).text).not.toContain('readFile');
  });
  it('chyba v kódu je odpověď, ne pád', async () => {
    saveAgentData(dir, data);
    expect(await callTool(dir, 'spocitej', { kod: 'return nic.neni' })).toMatchObject({ ok: false, text: expect.stringContaining('ReferenceError') });
    expect(await callTool(dir, 'spocitej', { kod: 'return "x".repeat(20000)' })).toMatchObject({ ok: true, text: expect.stringContaining('zkráceno') });
  });
  it('uložený nástroj jde příště zavolat a rozbitý se neuloží', async () => {
    saveAgentData(dir, data);
    expect((await callTool(dir, 'uloz_nastroj', { nazev: 'rozsah', popis: 'high minus low', kod: 's => s.h - s.l' })).ok).toBe(true);
    expect((await callTool(dir, 'spocitej', { kod: 'return svicky.map(nastroje.rozsah)' })).text).toBe('[3,4]');
    expect((await callTool(dir, 'uloz_nastroj', { nazev: 'zly', popis: '', kod: '(((' })).ok).toBe(false);
    expect((await callTool(dir, 'uloz_nastroj', { nazev: '../x', popis: '', kod: '() => 1' })).ok).toBe(false);
    expect(savedTools(dir).map(t => t.name)).toEqual(['rozsah']);
  });
});

/** Zástupný Claude Code: zapisuje, co dostal, a odpovídá podle testu. */
function fake() {
  const children: (EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill: () => void; got: string[]; args: string[]; env: NodeJS.ProcessEnv; say: (event: object) => void })[] = [];
  const start = (_command: string, args: string[], { env }: { env: NodeJS.ProcessEnv }) => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(), got: [] as string[], args, env, say: (event: object) => { child.stdout.write(`${JSON.stringify(event)}\n`); } });
    child.stdin.setEncoding('utf8').on('data', (line: string) => child.got.push(...line.trim().split('\n')));
    children.push(child);
    return child as unknown as ChildProcess;
  };
  return { children, start };
}
const ask = (over: Partial<AgentAsk> = {}): AgentAsk => ({ session: 'a', system: 's', intro: 'ÚVOD', message: 'ahoj', ...over });
const text = (value: string) => ({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: value } } });
const done = { type: 'result', is_error: false, result: '' };
const frames = async (response: Response) => (await response.text()).trim().split('\n').map(line => JSON.parse(line));
const sent = (line: string) => JSON.parse(line).message.content.at(-1).text as string;

it('osamocený smajlík za odpovědí se neukáže, samotný zůstane', () => {
  expect(agentSay('Vzal bych to níž.\n🎯')).toBe('Vzal bych to níž.');
  expect(agentSay('Vzal bych to níž.\n-\n👀\n')).toBe('Vzal bych to níž.');
  expect(agentSay('👍')).toBe('👍'); expect(agentSay('Jo 👀')).toBe('Jo 👀');
});
describe('stálý proces', () => {
  const open = (f = fake()) => ({ ...f, agent: createMentorAgent({ dir, claude: 'claude', tools: { command: 'node', args: ['x'] }, start: f.start }) });
  const signal = () => new AbortController().signal;
  it('drží rozhovor v jednom procesu a úvod pošle jen napoprvé', async () => {
    const { agent, children } = open();
    const first = agent.ask(ask(), signal());
    await vi.waitFor(() => expect(children[0]?.got).toHaveLength(1));
    children[0].say(text('Nech ho.')); children[0].say({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__mentor__nakresli', input: { draw: [] } }] } }); children[0].say(done);
    expect(await frames(first)).toEqual([{ delta: 'Nech ho.' }, { tool: 'nakresli', input: { draw: [] } }, { done: true }]);
    const second = agent.ask(ask({ message: 'dál' }), signal());
    await vi.waitFor(() => expect(children[0].got).toHaveLength(2));
    children[0].say(done); await second.text();
    expect(children[0].got.map(sent)).toEqual(['ÚVOD\n\nahoj', 'dál']);
    // Přetočení zpět dá novou session: starý proces by znal budoucnost.
    const third = agent.ask(ask({ session: 'b' }), signal());
    await vi.waitFor(() => expect(children[1]?.got).toHaveLength(1));
    expect(children[0].kill).toHaveBeenCalled();
    children[1].say(done); await third.text();
  });
  it('nemá příkazy ani soubory a neúčtuje API', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'x');
    const { agent, children } = open();
    const reply = agent.ask(ask({ model: '--dangerously-skip-permissions' }), signal());
    await vi.waitFor(() => expect(children[0]?.got).toHaveLength(1));
    const { args, env } = children[0];
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('dontAsk');
    expect(args[args.indexOf('--allowedTools') + 1].split(',').every(name => name.startsWith('mcp__mentor__'))).toBe(true);
    expect(args).not.toContain('--dangerously-skip-permissions');
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    children[0].say(done); await reply.text(); vi.unstubAllEnvs();
  });
  it('nová zpráva starou přeruší a počká, až agent zmlkne', async () => {
    const { agent, children } = open(), stop = new AbortController();
    const first = agent.ask(ask(), stop.signal);
    await vi.waitFor(() => expect(children[0]?.got).toHaveLength(1));
    stop.abort();
    const second = agent.ask(ask({ message: 'nová' }), signal());
    await vi.waitFor(() => expect(children[0].got).toHaveLength(2));
    expect(JSON.parse(children[0].got[1]).request.subtype).toBe('interrupt');
    children[0].say(text('zbytek staré')); children[0].say(done);
    await vi.waitFor(() => expect(children[0].got).toHaveLength(3));
    children[0].say(text('odpověď')); children[0].say(done);
    expect(await frames(second)).toEqual([{ delta: 'odpověď' }, { done: true }]);
    expect((await frames(first)).at(-1)).toEqual({ error: 'claude_failed' });
  });
  it('data jiné karty nepřepíšou ta, nad kterými agent zrovna počítá', async () => {
    const { agent, children } = open(), cursor = () => (existsSync(join(dir, 'data.json')) ? JSON.parse(readFileSync(join(dir, 'data.json'), 'utf8')).cursor : null);
    agent.keep('a', data);
    const first = agent.ask(ask(), signal());
    await vi.waitFor(() => expect(children[0]?.got).toHaveLength(1));
    agent.keep('b', { ...data, cursor: data.cursor + 60 });
    const second = agent.ask(ask({ session: 'b' }), signal());
    expect(cursor()).toBe(data.cursor);
    children[0].say(done); await first.text();
    await vi.waitFor(() => expect(children[1]?.got).toHaveLength(1));
    expect(cursor()).toBe(data.cursor + 60);
    children[1].say(done); await second.text();
    // Bez dat se nepočítá nad cizími.
    const third = agent.ask(ask({ session: 'c' }), signal());
    await vi.waitFor(() => expect(children[2]?.got).toHaveLength(1));
    expect(cursor()).toBeNull();
    children[2].say(done); await third.text();
  });
  it('vedlejší úkol běží ve vlastním procesu a rozhovor nepřeruší', async () => {
    const { agent, children } = open(), task = (message: string) => ({ system: 'shrň den', message });
    const chat = agent.ask(ask(), signal());
    await vi.waitFor(() => expect(children[0]?.got).toHaveLength(1));
    const first = agent.aside(task('den 1'), signal()), second = agent.aside(task('den 2'), signal());
    await vi.waitFor(() => expect(children[1]?.got.map(sent)).toEqual(['den 1']));
    const { args } = children[1];
    expect(args[args.indexOf('--tools') + 1]).toBe(''); expect(args).not.toContain('--allowedTools');
    expect(JSON.parse(args[args.indexOf('--mcp-config') + 1])).toEqual({ mcpServers: {} });
    children[0].say(text('Nech ho.')); children[0].say(done);
    expect(await frames(chat)).toEqual([{ delta: 'Nech ho.' }, { done: true }]);
    // Druhý úkol čeká na první, proces po úkolu skončí.
    expect(children).toHaveLength(2);
    children[1].say(text('Shrnutí')); children[1].say(done);
    expect(await frames(first)).toEqual([{ delta: 'Shrnutí' }, { done: true }]);
    await vi.waitFor(() => expect(children[2]?.got.map(sent)).toEqual(['den 2']));
    expect(children[1].kill).toHaveBeenCalled(); expect(children[0].kill).not.toHaveBeenCalled();
    children[2].say(done); await second.text();
    const again = agent.ask(ask({ message: 'dál' }), signal());
    await vi.waitFor(() => expect(children[0].got.map(sent)).toEqual(['ÚVOD\n\nahoj', 'dál']));
    children[0].say(done); await again.text();
  });
  it('zrušený vedlejší úkol skončí a další se pustí', async () => {
    const { agent, children } = open(), quit = new AbortController();
    const first = agent.aside({ system: 's', message: 'jedna' }, quit.signal);
    await vi.waitFor(() => expect(children[0]?.got).toHaveLength(1));
    quit.abort();
    expect(await frames(first)).toEqual([{ error: 'claude_failed' }]);
    expect(children[0].kill).toHaveBeenCalled();
    const second = agent.aside({ system: 's', message: 'dvě' }, signal());
    await vi.waitFor(() => expect(children[1]?.got).toHaveLength(1));
    agent.stop();
    expect(await frames(second)).toEqual([{ error: 'claude_failed' }]);
    expect(children[1].kill).toHaveBeenCalled();
  });
  it('před restartem dlouhého rozhovoru si potichu připraví nástupce a ten ví, co mezitím zaznělo', async () => {
    const { agent, children } = open();
    const turn = async (child: number, n: number, answer: string) => {
      const reply = agent.ask(ask({ message: `m${n}` }), signal());
      await vi.waitFor(() => expect(children[child]?.got.some(line => sent(line).endsWith(`m${n}`))).toBe(true));
      children[child].say(text(answer)); children[child].say(done); await reply.text();
    };
    for (let n = 0; n < 36; n++) await turn(0, n, 'ok');
    expect(children).toHaveLength(1);
    await turn(0, 36, 'Neberu long.');
    expect(sent(children[1].got[0])).toMatch(/^ÚVOD\n\nNavazuješ/);
    children[1].say(text('-')); children[1].say(done);
    for (let n = 37; n < 40; n++) await turn(0, n, 'ok');
    await turn(1, 40, 'Beru.');
    expect(children).toHaveLength(2); expect(children[0].kill).toHaveBeenCalled();
    expect(sent(children[1].got[1])).toMatch(/^Mezitím v rozhovoru zaznělo:\nm36\nOdpověděl jsi: Neberu long\.\n\nm37/);
    agent.stop();
  });
  it('nepřipravený nástupce nic nezdrží, rozhovor začne od nuly', async () => {
    const { agent, children } = open();
    for (let n = 0; n <= 40; n++) {
      const child = n < 40 ? 0 : 2, reply = agent.ask(ask({ message: `m${n}` }), signal());
      await vi.waitFor(() => expect(children[child]?.got.some(line => sent(line).endsWith(`m${n}`))).toBe(true));
      children[child].say(done); await reply.text();
    }
    expect(children[1].kill).toHaveBeenCalled(); expect(sent(children[2].got[0])).toBe('ÚVOD\n\nm40');
    agent.stop();
  });
  it('vypršené přihlášení, limit a pád procesu řekne jako chybu', async () => {
    for (const [result, error] of [['Failed to authenticate. API Error: 401 OAuth access token has expired', 'claude_login'], ["You've hit your session limit", 'claude_limit'], ['?', 'claude_failed']]) {
      const { agent, children } = open(), reply = agent.ask(ask(), signal());
      await vi.waitFor(() => expect(children[0]?.got).toHaveLength(1));
      children[0].say({ type: 'result', is_error: true, result });
      expect(await frames(reply)).toEqual([{ error }]);
    }
    const { agent, children } = open(), reply = agent.ask(ask(), signal());
    await vi.waitFor(() => expect(children[0]?.got).toHaveLength(1));
    children[0].emit('close', 1);
    expect(await frames(reply)).toEqual([{ error: 'claude_failed' }]);
  });
});

describe('paměť', () => {
  const memory = (id: string, time: number, text: string, over: Partial<MentorMemory> = {}): MentorMemory => ({ id, kind: 'said', time, at: time, known: time, run: 'Leden', text, ...over });
  const old = memory('m1', data.cursor - 86_400, 'BE dávám až po vybrání dHigh'), rest = Array.from({ length: 30 }, (_, i) => memory(`x${i}`, data.cursor - 3_600, `zpráva číslo ${i} o něčem úplně jiném`, { run: `r${i}` }));
  it('nástroj najde, co Filip řekl, a nic za kurzorem', async () => {
    saveAgentData(dir, data);
    saveMemories(dir, [old, ...rest, memory('m2', data.cursor + 60, 'BE by tady nevyšel')]);
    const found = await callTool(dir, 'hledej_v_pameti', { slova: 'kdy dávám BE' });
    expect(found.text).toContain('[2026-01-05 10:41] Filip: BE dávám až po vybrání dHigh');
    expect(found.text).not.toContain('nevyšel');
    expect((await callTool(dir, 'hledej_v_pameti', { od: '2026-01-05', do: '2026-01-05' })).text).toMatch(/^Nalezeno 1,/);
    expect((await callTool(dir, 'hledej_v_pameti', { od: '2026-01-07' })).text).toBe('Nic takového v paměti není.');
    expect((await callTool(dir, 'hledej_v_pameti', { druhy: ['plan'] })).text).toBe('Nic takového v paměti není.');
  });
  it('na Mac jde celá jen napoprvé, potom jen změny', () => {
    const sent = new Map<string, string>(), first = memoryParcels(sent, [old, ...rest]);
    expect(first).toHaveLength(1); expect(first[0]).toMatchObject({ fresh: true, gone: [] }); expect(first[0].put).toHaveLength(31);
    expect(memoryParcels(sent, [old, ...rest])).toEqual([]);
    expect(memoryParcels(sent, [{ ...old, text: 'jinak' }, ...rest.slice(1), memory('n', 1, 'nová')])).toEqual([{ put: [{ ...old, text: 'jinak' }, memory('n', 1, 'nová')], gone: ['x0'] }]);
    const big = memoryParcels(new Map(), Array.from({ length: 200 }, (_, i) => memory(`b${i}`, 1, 'ř"'.repeat(2_000))));
    expect(big.length).toBeGreaterThan(1); expect(big.filter(parcel => parcel.fresh)).toHaveLength(1);
    for (const parcel of big) expect(Buffer.byteLength(JSON.stringify({ mode: 'memory', session: 'a', data: JSON.stringify(parcel) }))).toBeLessThan(750_000);
  });
  it('Mac hlásí, kolik jich drží, a cizí tvar odmítne', () => {
    const { agent } = { agent: createMentorAgent({ dir, claude: 'claude', tools: { command: 'node', args: [] } }) };
    expect(agent.keep('a', data)).toBe(0);
    expect(agent.remember('a', { fresh: true, put: [old, ...rest], gone: [] })).toBe(31);
    expect(agent.remember('a', { fresh: false, put: [], gone: ['x0'] })).toBe(30);
    expect(agent.keep('a', data)).toBe(30); expect(agent.keep('b', data)).toBe(0);
    expect(agent.remember('a', { fresh: true, put: [old], gone: [] })).toBe(1);
    expect(readParcel(JSON.stringify({ put: [old], gone: [] }))).toEqual({ fresh: false, put: [old], gone: [] });
    for (const bad of ['{', '{}', JSON.stringify({ put: [{ ...old, time: null }], gone: [] }), JSON.stringify({ put: [{ ...old, kind: 'cizí' }], gone: [] })]) expect(readParcel(bad)).toBeNull();
  });
  it('den začíná místní půlnocí', () => {
    expect(localDay('2026-01-06', 'Europe/Prague')).toBe(Date.UTC(2026, 0, 5, 23) / 1000);
    expect(localDay('2026-07-06', 'Europe/Prague')).toBe(Date.UTC(2026, 6, 5, 22) / 1000);
    expect(localDay('včera', 'Europe/Prague')).toBeUndefined();
  });
});

describe('spojení s Macem', () => {
  it('pustí jen dotaz a data v pevném tvaru', () => {
    const good = { mode: 'agent', session: 'a', system: 's', intro: 'i', message: 'm' };
    expect(acceptsMacRequest(good)).toBe(true);
    expect(acceptsMacRequest({ mode: 'data', session: 'a', data: '{}' })).toBe(true);
    expect(acceptsMacRequest({ mode: 'aside', system: 's', message: 'm' })).toBe(true);
    for (const bad of [{ mode: 'aside', system: 's' }, { mode: 'aside', system: 's', message: 'm', session: 'a' }, { mode: 'aside', system: 's', message: 'x'.repeat(200_001) }]) expect(acceptsMacRequest(bad)).toBe(false);
    for (const bad of [{ ...good, command: 'ls' }, { ...good, message: '' }, { ...good, image: 'data:text/html,x' }, { mode: 'data', session: 'a', data: '{}', file: '../x' }, { mode: 'data', session: 'a', data: {} }, { mode: 'data', data: '{}' }]) expect(acceptsAgentRequest(bad)).toBe(false);
  });
});

describe('rozhovor s agentem', () => {
  const bars: MentorBar[] = generateDay().bars.map(bar => ({ ...bar, time: bar.time - 3600 }));
  const cut = Date.UTC(2025, 10, 12, 8, 40) / 1000, clock = mentorClock('Europe/Prague'), facts = readMentorFacts(bars, cut)!;
  const input = { symbol: 'MNQ', bars, facts, clock, steps: [], rules: [{ id: 'r1', text: 'Jen v okně.', at: 1 }], orders: [] };
  const state = (message: string) => JSON.parse(/^Stav: (.*)$/m.exec(message)![1]);
  it('se zprávou jde jen nový stav, pravidla znovu jen po změně', () => {
    const first = agentMessage(input, 'message', 'co ty na to', null), again = agentMessage(input, 'message', 'a teď', first.known);
    expect(state(first.text).rules).toBeUndefined();
    expect(JSON.parse(agentIntro(input).slice('Začátek: '.length)).rules[0].text).toBe('Jen v okně.');
    expect(state(again.text).rules).toBeUndefined();
    expect(state(agentMessage({ ...input, rules: [] }, 'message', 'x', first.known).text).rules).toEqual([]);
    expect(state(first.text).m1.at(-1)[0]).toBe('09:40');
    expect(first.text.length).toBeLessThan(8_000);
    expect(AGENT_SYSTEM.length).toBeLessThan(24_000);
    expect(AGENT_SYSTEM).not.toContain('Do odpovědi přidej klíč');
  });
  it('data končí na kurzoru a neprozradí nic po něm', () => {
    const measure = {} as never, entries = [cut - 60, cut + 3_600, cut + 5 * 86_400].map((time, i) => ({ id: `${i}`, time, measure, r: 1 }));
    const sent = agentData('MNQ', 'Europe/Prague', facts.time, bars, entries);
    expect(sent.bars.at(-1)![0]).toBe(facts.time);
    expect(sent.entries.map(e => e.id)).toEqual(['0']);
  });
  it('data se vejdou do zásilky i s dlouhou historií, přednost má to nejnovější', () => {
    const long = Array.from({ length: 20_000 }, (_, i) => ({ ...bars[0], time: cut - (19_999 - i) * 60, open: 24_971.25, high: 24_974.75, low: 24_970.25, close: 24_973.75, volume: 1_234 }));
    const many = Array.from({ length: 2_000 }, (_, i) => ({ id: `${i}`, time: cut - (2_000 - i) * 600, r: 1, measure: { note: 'x'.repeat(400) } as never }));
    const sent = agentData('MNQ', 'Europe/Prague', cut, long, many);
    expect(acceptsAgentRequest({ mode: 'data', session: 'a', data: JSON.stringify(sent) })).toBe(true);
    expect(Buffer.byteLength(JSON.stringify({ mode: 'data', session: 'a', data: JSON.stringify(sent) }))).toBeLessThan(750_000);
    expect(sent.bars.at(-1)![0]).toBe(cut); expect(sent.bars.length).toBeGreaterThan(7_000);
    expect(sent.entries.at(-1)!.id).toBe('1999'); expect(sent.entries.length).toBeGreaterThan(300);
  });
  it('text a nástroje složí do odpovědi se stejnými kontrolami', () => {
    const tools = [{ name: 'nakresli', input: { draw: [{ kind: 'line', from: '09:35', to: '09:40', top: facts.price }, { kind: 'line', from: '09:35', to: '09:40', top: facts.price * 2 }] } }, { name: 'navrhni_pravidlo', input: { rule: 'Nové', replaces: 'cizí' } }];
    const reply = readAgentReply({ text: 'Nech ho.\n\nVychází to.', tools }, input);
    expect(reply.say).toBe('Nech ho.\nVychází to.');
    expect(reply.story!.marks).toHaveLength(1);
    expect(reply.rule).toEqual({ text: 'Nové' });
    expect(readAgentReply({ text: '-', tools: [] }, input).say).toBeNull();
    expect(agentSay('–')).toBe('');
    expect(agentSay('Zbývá jen spodek.\n-')).toBe('Zbývá jen spodek.');
  });
  it('po kresbě odpověď nezopakuje, ale výsledek výpočtu nechá', () => {
    const run = (...events: object[]) => { const now: AgentEvent = { text: '', tools: [] }; expect(events.every(event => addAgentEvent(now, event))).toBe(true); return now; };
    const say = 'Short, 1H je zlomená dolů a otočí se až nad 24999,75.', draw = { tool: 'nakresli', input: { draw: [] } };
    expect(run({ delta: say }, draw, { delta: 'Jsme short, 1H je zlomená dolů.' }, { tool: 'navrhni_plan', input: {} })).toMatchObject({ text: say, tools: [{ name: 'nakresli' }, { name: 'navrhni_plan' }] });
    expect(run({ delta: say }, draw, { working: 'spocitej' }, { delta: ' Vyšlo 12 z 30.' }).text).toBe(`${say} Vyšlo 12 z 30.`);
    expect(run(draw, { delta: say }).text).toBe(say);
    expect(run({ delta: 'Koukej. ' }, draw, { delta: say }).text).toBe(`Koukej. ${say}`);
    expect(addAgentEvent({ text: '', tools: [] }, { tool: 'nakresli' })).toBe(false);
  });
});
