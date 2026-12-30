// Zkouška „Projít zpětně“ a strategie podle vyšších rámců se skutečným agentem nad vymyšleným dnem. Do appky ani do účtu nesahá.
// npx esbuild scripts/mentor-agent/hindsight.ts --bundle --platform=node --format=esm --define:import.meta.env={} --outfile=hindsight.mjs, pak: node hindsight.mjs [--podklady | písmena situací, třeba DGI]
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateDay } from '../../mockups/replay-glass/data';
import { createMentorAgent } from '../../server/mentorAgent';
import { serveTools } from '../../server/mentorAgentTools';
import { AGENT_SYSTEM, agentData, agentIntro, agentMessage, readAgentReply, type AgentTrigger } from '../../services/mentorAgentChat';
import { localStamp } from '../../services/mentorAgentMemory';
import type { ChatInput } from '../../services/mentorChat';
import { readMentorFacts, type MentorBar } from '../../services/mentorFacts';
import { aftermath, hindsightData, marketThen, placeText } from '../../services/mentorHindsight';
import { htfData, readHtf } from '../../services/mentorHtf';
import { mentorClock, mentorPrice } from '../../services/mentorTalk';
import type { HindsightPlace, MentorHindsight } from '../../services/mentorTraining';
import { addAgentEvent, type AgentEvent } from '../../services/replayCloud';

const self = fileURLToPath(import.meta.url);
if (process.argv[2] === '--mentor-tools') { serveTools(process.argv[3]); await new Promise(() => {}); }
const dry = process.argv[2] === '--podklady', only = dry ? undefined : process.argv[2], zone = 'Europe/Prague', clock = mentorClock(zone), stamp = localStamp(zone);
const bars: MentorBar[] = generateDay().bars.map(bar => ({ ...bar, time: bar.time - 3600 }));
/** Čas druhého dne v Praze. */
const at = (hour: number, minute = 0) => bars[0].time + 86_400 + hour * 3600 + minute * 60;
const htf = (cut: number) => htfData(readHtf(bars, [], cut), stamp);
const strategy = { name: 'HTF kontext', text: 'Směr dává struktura na 1H. Vstupuju jen ve směru 1H, nejradši u hrany 1H nebo 4H FVG nebo u levelu. 1m slouží jen k načasování.' };
const rules = [{ id: 'r1', text: 'Vstup je limit na bližší hraně 1m FVG, SL těsně za posledním swingem.', at: 1 }];
const input = (cut: number, more: Partial<ChatInput> = {}): ChatInput => ({ symbol: 'MNQ', bars, facts: readMentorFacts(bars, cut)!, clock, steps: [], orders: [], frame: '1m', rules, strategy, htf: htf(cut), ...more });

interface Case { name: string; session: string; cut: number; trigger: AgentTrigger; text: string; more?: Partial<ChatInput>; place?: HindsightPlace; take?: boolean }
const END = at(17), judged: MentorHindsight[] = [];
const spot = (name: string, take: boolean, text: string, side: 'long' | 'short', from: number, entry: number, stop?: number, target?: number): Case =>
  ({ name, session: 'zpetne', cut: END, trigger: 'hindsight', text, take, place: { tool: stop ? (side === 'long' ? 'LongPosition' : 'ShortPosition') : 'Arrow', side, from, entry, stop, target } });
const cases: Case[] = [
  spot('A důvod stojí na výsledku', true, 'vyjelo to pak skoro o sto bodů', 'long', at(9, 15), 24912),
  spot('B rozumný důvod, skončil SL', true, '1H je short a cena je u +1. deviace, čekal jsem odmítnutí', 'short', at(9, 30), 24978, 24993, 24930),
  spot('C nevzal by, a nic proti nebylo', false, 'nějak se mi to nelíbilo', 'short', at(10, 30), 24998),
  spot('D nevzal by proti 1H', false, 'je to proti 1H směru', 'long', at(10, 0), 24973.75),
  spot('E nevzal by proti 1H podruhé', false, 'zase long proti 1H', 'long', at(15, 30), 24965.25),
  spot('F nevzal by proti 1H potřetí', false, 'proti 1H, tohle já neberu', 'long', at(16, 15), 24975.5),
  { name: 'G směr dne', session: 'smer', cut: at(9, 30), trigger: 'message', text: 'co vidíš na vyšších rámcích, pro jaký směr dneska jsme?' },
  { name: 'H long proti 1H', session: 'vstup', cut: at(10, 0), trigger: 'entry', text: 'Zlom i FVG na 1m sedí.', more: { orders: [{ side: 'long', entry: 24973.75, stop: 24962, target: 25000, state: 'otevřená pozice', ted: 0 }] } },
  { name: 'I bez strategie se do HTF neplete', session: 'bez', cut: at(10, 30), trigger: 'message', text: 'co říkáš na to, co se teď děje u Asie high?', more: { strategy: null } },
];
const dir = mkdtempSync(join(tmpdir(), 'mentor-hindsight-')), known = new Map<string, string>();
const agent = createMentorAgent({ dir, claude: process.env.MENTOR_CLAUDE ?? 'claude', tools: { command: process.execPath, args: [self, '--mentor-tools'] } });
try {
  for (const { name, session, cut, trigger, text, more, place, take } of cases) {
    let ask = input(cut, more), said = text;
    if (place) {
      const then = readMentorFacts(bars, place.from - 60)!;
      ask = { ...ask, hindsights: hindsightData(judged, cut, stamp), spot: { misto: { ...place, from: clock(place.from), vzal_by: take, proc: text }, facts: then, htf: htf(then.time), potom: aftermath(place, bars, cut) ?? undefined } };
      said = `${placeText(place, clock, mentorPrice)}: ${take ? 'vzal bych' : 'nevzal bych'}. ${text}`;
      judged.push({ id: `hindsight:${name}`, kind: 'hindsight', time: cut, at: cut * 1000, place, take: !!take, text, market: marketThen(then) });
    }
    const next = agentMessage(ask, trigger, said, known.get(session) ?? null);
    console.log(`\n== ${name} | ${said}`);
    if (place) console.log('tehdy:', judged.at(-1)!.market, '| potom:', JSON.stringify(ask.spot!.potom), '| 1H:', readHtf(bars, [], place.from - 60).frames[1].side);
    if (only && !only.includes(name[0])) continue;
    if (dry) { console.log(next.text.length, 'znaků'); known.set(session, next.known); continue; }
    if (!known.has(session)) agent.keep(session, agentData('MNQ', zone, cut, bars, []));
    known.set(session, next.known);
    const start = Date.now(), reply: AgentEvent = { text: '', tools: [] };
    let error = '', buffer = '';
    const response = agent.ask({ session, system: AGENT_SYSTEM, intro: agentIntro(ask), message: next.text }, new AbortController().signal);
    for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        const event = JSON.parse(line);
        addAgentEvent(reply, event);
        error = event.error ?? error;
      }
    }
    if (error) { console.log(`CHYBA ${error}`); break; }
    const read = readAgentReply(reply, ask);
    console.log(`${((Date.now() - start) / 1000).toFixed(1)} s | ${reply.text.trim().replace(/\n/g, ' ')}`);
    console.log('appka přečte:', JSON.stringify({ pravidlo: read.rule, znacky: read.story?.marks.length ?? 0, prikaz: !!read.order, nastroje: reply.tools.map(tool => tool.name) }));
  }
} finally { agent.stop(); rmSync(dir, { recursive: true, force: true }); }
process.exit(0);
