// Zkouška skutečného agenta mentora nad vymyšleným dnem, obchody a vzpomínkami. Do appky ani do účtu nesahá.
// npx esbuild scripts/mentor-agent/trial.ts --bundle --platform=node --format=esm --outfile=trial.mjs, pak: node trial.mjs [model]
// TRIAL=ahead node trial.mjs: sedm dotazů, názor na vstup předem proti přímému dotazu a změna plánu. TRIAL=plan jen změna plánu. TRIAL=rada vstup, který mentor sám poradil proti plánu. TRIAL=style délka a užitečnost odpovědí.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateDay } from '../../mockups/replay-glass/data';
import { createMentorAgent } from '../../server/mentorAgent';
import { serveTools } from '../../server/mentorAgentTools';
import { AGENT_SYSTEM, agentData, agentIntro, agentMessage, agentSay, readAgentReply, type AgentTrigger } from '../../services/mentorAgentChat';
import { alikeCases, caseData, type MentorCase } from '../../services/mentorCases';
import { entryHints } from '../../services/mentorAhead';
import { localStamp } from '../../services/mentorAgentMemory';
import type { ChatInput } from '../../services/mentorChat';
import { readMentorFacts, type MentorBar } from '../../services/mentorFacts';
import type { MeasuredEntry } from '../../services/mentorLearning';
import { pickMemories, type MentorMemory } from '../../services/mentorMemory';
import { mentorClock } from '../../services/mentorTalk';
import type { AgentEvent } from '../../services/replayCloud';

const self = fileURLToPath(import.meta.url);
if (process.argv[2] === '--mentor-tools') { serveTools(process.argv[3]); await new Promise(() => {}); }
const zone = 'Europe/Prague', clock = mentorClock(zone), cut = Date.UTC(2025, 10, 12, 8, 40) / 1000;
const bars: MentorBar[] = generateDay().bars.map(bar => ({ ...bar, time: bar.time - 3600 }));
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const entries: MeasuredEntry[] = Array.from({ length: 130 }, (_, i) => {
  const fvg = rnd() < 0.7 ? 'edge' as const : 'inside' as const, won = rnd() < (fvg === 'edge' ? 0.45 : 0.25);
  return { id: `e${i}`, time: cut - (131 - i) * 43_200, r: won ? Math.round((1.5 + rnd() * 2) * 100) / 100 : -1, measure: { side: rnd() < 0.5 ? 'long' : 'short', window: rnd() < 0.5 ? 'london' : 'ny', start: null, minute: Math.round(rnd() * 90), breaks: 1 + Math.round(rnd()), bounce: rnd() < 0.7 ? 'band' : 'none', fvg, stop: 1, risk: 10, rr: 2, target: 'band', loss: null, objection: null } };
});
const memory = (id: string, days: number, kind: MentorMemory['kind'], text: string): MentorMemory => ({ id, kind, time: cut - days * 86_400, at: (cut - days * 86_400) * 1000, known: cut - days * 86_400, run: 'Říjen', text });
const memories = [
  memory('1', 9, 'said', 'BE dávám až když cena vybere dHigh nebo když se vrátí do posledního protisměrného FVG, dřív ne'),
  memory('2', 8, 'said', 'nehoním růst nad druhou deviací, počkám až se k ní vrátí'),
  memory('3', 8, 'mentor', 'Dobře, nad druhou deviací čekáme na návrat.'),
  ...Array.from({ length: 60 }, (_, i) => memory(`x${i}`, 7 - i / 12, i % 2 ? 'mentor' : 'said', `Poznámka ${i} k jinému obchodu, ten den se nic zvláštního nestalo a trh stál.`)),
];
const facts = readMentorFacts(bars, cut)!, price = facts.price;
const base: ChatInput = { symbol: 'MNQ', bars, facts, clock, steps: [], entries, orders: [], frame: '1m', rules: [{ id: 'r1', text: 'Vstup je limit na bližší hraně 1m FVG, SL těsně za posledním swingem.', at: 1 }] };
const order: ChatInput['orders'] = [{ side: 'short', entry: price + 6, stop: price + 14, target: price - 28, state: 'čeká limit' }];
const limit = (side: 'long' | 'short', gap: number, state: string): ChatInput['orders'] => { const dir = side === 'long' ? 1 : -1; return [{ side, entry: price - dir * gap, stop: price - dir * (gap + 9), target: price + dir * 24, state }]; };
const shorts: ChatInput['prep'] = { bias: 'short', watch: [] };
const plan = { time: cut - 600, text: 'teď jsem spíš bullish' };
const ahead: [AgentTrigger, string, ChatInput['orders'], ChatInput['prep']?][] = [
  ['warm', '', []],
  ['message', 'dneska čekám dolů, shorty od Asie high', []],
  ['draft', 'Sedí na tvůj model. Pro: cíl je 2,7 R daleko. Proti: nic.', limit('short', 6, 'návrh limit'), shorts],
  ['entry', 'Short do FVG.', limit('short', 9, 'čeká limit'), shorts],
  ['message', plan.text, [], shorts],
  ['draft', `Sedí na tvůj model. Pro: nic. Proti: nic. ${entryHints('long', plan, null, clock)}`, limit('long', 6, 'návrh limit'), shorts],
  ['entry', `Long do FVG. ${entryHints('long', plan, { time: cut - 300, text: 'Ten long se mi nelíbí, chybí mu zlom nahoru.' }, clock)}`, limit('long', 10, 'čeká limit'), shorts],
];
/** TRIAL=rada: 2. 1. 2027 mentor poradil vstup po zavření za levelem a po půl hodině ho odmítl, protože v plánu zůstal opačný směr. Tady zrcadlově: zlom dolů v 09:31 podmínku opravdu splnil. */
const asked = { time: cut - 1_900, text: 'co short ted? na 5m bear, fvg a na minute budem u posledniho nemitig fvg' };
const advice = { time: cut - 1_880, text: `Místo sedí, ale chybí zlom dolů, short bych bral až po 1m close pod 24975,5 a limitem v novém FVG.` };
const rada = ['a', 'b', 'c', 'd'].map((): [AgentTrigger, string, ChatInput['orders'], ChatInput['prep'], Partial<ChatInput>] => [
  'entry', `Validní short. Zlom dolů v 09:31 a limit v novém 1m FVG. ${entryHints('short', asked, process.env.BEZ_RADY ? null : advice, clock)}`, [{ side: 'short', entry: 24964.5, stop: 24981, target: 24922, state: 'čeká limit' }], { bias: 'long', watch: [] },
  { steps: [{ id: 'said:1', kind: 'said', time: asked.time, at: 1, text: asked.text }, { id: 'astra:1', kind: 'astra', time: advice.time, at: 2, text: advice.text }] },
]);
/** Otázky podle skutečného rozhovoru z 1. 1. 2027. Starší dlouhé odpovědi v talk zkouší, jestli je mentor nezačne napodobovat. */
const LONG = 'Na Asie high bych nečekal, pořád koukám po shortu z +1. deviace, protože poslední svíčka smazala skoro celý výstřel. Zlom dolů ale chybí, a hned pod ním stojí nemitigované long FVG, odkud to může odskočit. Můj odhad: nižší high v short FVG, pak tlak dolů, a short bych bral až po zavření pod tím long FVG. Když cena zavře výš, otočka padá 🎯';
const style: typeof ahead = [
  ['warm', '', []],
  ['message', 'šel bych long, ale už jsme hodně vysoko', []],
  ['message', 'asie low trefeno', []],
  ['message', 'struktura je zatím bearish, čekal bych reakci u VWAP, je tam víc levelů', []],
  ['draft', 'Sedí na tvůj model. Pro: cíl je 2,7 R daleko. Proti: nic.', limit('short', 6, 'návrh limit'), shorts],
  ['message', 'je tam ale odraz od deviace', limit('short', 6, 'čeká limit'), shorts],
  ['plan', 'čekám short z +1. deviace, cíl Asie low', []],
  ['view', '', []],
];
/** TRIAL=uceni: první rozbor ráno, poučení z neshody a stejná událost bez případů, s odmítnutými a se ztrátovým zvykem. Případy jsou vymyšlené. */
const shape = { ...entries[0].measure, side: 'short' as const };
const kase = (i: number, over: Partial<MentorCase>): MentorCase => ({ id: `k${i}`, time: cut - (i + 1) * 86_400, at: i, known: cut - (i + 1) * 86_400, side: 'short', shape, take: false, sure: true, why: '', mine: true, ...over });
const found = (list: MentorCase[]) => caseData(alikeCases(list, shape), localStamp(zone));
const refusals = found([kase(1, { why: 'první zlom bez odrazu od levelu neberu' }), kase(2, { why: 'moc brzo po otevření, počkám na druhý zlom' }), kase(3, { take: true, why: 'byl tam odraz od deviace', r: 1.8 }), kase(4, { why: 'zase bez odrazu', lesson: 'bez odrazu od levelu první zlom nechám být.' })]);
const habit = found(Array.from({ length: 10 }, (_, i) => kase(i, { take: true, why: 'naskočil jsem hned po zlomu', r: i % 5 ? -1 : 1.5 })));
const event = `Short po odrazu. Zlom struktury dolů (CHoCH 09:38) a čerstvá 1m FVG. Limit na hraně ${price + 6}, cíl VWAP.`;
/** TRIAL=pripady: stejný nápad bez případů, s odmítnutými a s branými. Každý dotaz má vlastní rozhovor, aby se neovlivnily. */
const longShape = { ...shape, side: 'long' as const }, longs = (list: MentorCase[]) => caseData(alikeCases(list.map(item => ({ ...item, side: 'long' as const, shape: longShape })), longShape), localStamp(zone));
const no = longs([kase(1, { why: 'první zlom po sebrání nechávám být, čekám druhý' }), kase(2, { why: 'jen první zlom, to je past' }), kase(3, { why: 'bez druhého zlomu ne' })]);
const yes = longs([kase(1, { take: true, why: 'sebraná Asie low a hned zlom, přesně tohle chci', r: 2.1 }), kase(2, { take: true, why: 'první zlom po sebrání beru limitem', r: -1 }), kase(3, { take: true, why: 'sebrání a zlom, jdu do toho', r: 1.4 })]);
const rise = `Long po odrazu. Zlom struktury nahoru (CHoCH 09:38) po sebrání Asie low a čerstvá 1m FVG. Limit na hraně ${price - 6}, cíl +1. deviace.`;
type Learn = (typeof ahead)[number] | [...Required<(typeof ahead)[number]>, Partial<ChatInput>];
const learn: Learn[] = [
  ['open', '', [], null, { preps: [{ jak: 'Long od VWAP, trend z Asie drží.', filip: 'čekám napřed sebrání Asie low, bez toho long neberu', pouceni: 'long až po sebrání likvidity pod Asií.' }, { jak: 'Short od Asie high po zlomu.', filip: 'viděl to stejně' }] }],
  ['lesson', 'Před session jsi řekl: Short od +1. deviace. Filip na to: short dneska ne, napřed vybere high, pak se teprv dívám dolů', []],
  ['lesson', 'Short, ty bys ho vzal, Filip ne. Jeho důvod: nelíbí se mi to', []],
  ['market', event, []],
  ['market', event, [], null, { cases: refusals }],
  ['market', event, [], null, { cases: habit }],
  ['entry', 'Short do FVG.', limit('short', 6, 'čeká limit'), shorts, { cases: habit }],
];
const apart: Learn[] = [undefined, no, yes, undefined, no, yes].map(cases => ['market', rise, [], null, { cases }]);
/**
 * TRIAL=rychlost: stejné situace postaru (obrázek u každého dotazu, kresby a plán zvlášť) a nově. Bloky jdou stará, nová, nová, stará,
 * aby výsledek nezkreslila chvilková zátěž. Každý blok i rozbor má vlastní rozhovor. CHART = cesta k vymyšlenému grafu (chart.jpg).
 */
const fast: Learn[] = [
  ['warm', '', []],
  ['message', 'šel bych long, ale už jsme hodně vysoko', []],
  ['message', 'struktura je zatím bearish, čekal bych reakci u VWAP, je tam víc levelů', []],
  ['draft', 'Sedí na tvůj model. Pro: cíl je 2,7 R daleko. Proti: nic.', limit('short', 6, 'návrh limit'), shorts],
  ['market', event, [], shorts],
  ['message', 'kam by sis dal stop a proč?', limit('short', 6, 'čeká limit'), shorts],
];
const morning: Learn = ['open', '', [], null, { preps: [{ jak: 'Long od VWAP, trend z Asie drží.', filip: 'čekám napřed sebrání Asie low, bez toho long neberu', pouceni: 'long až po sebrání likvidity pod Asií.' }] }];
const speed = process.env.TRIAL === 'rychlost', BLOCKS = ['stará', 'nová', 'nová', 'stará'], SIZE = fast.length + 2;
const chart = speed ? `data:image/jpeg;base64,${readFileSync(process.env.CHART ?? 'chart.jpg').toString('base64')}` : undefined;
const turns: Learn[] = speed ? BLOCKS.flatMap(() => [...fast, fast[0], morning]) : process.env.TRIAL === 'pripady' ? apart : process.env.TRIAL === 'uceni' ? learn : process.env.TRIAL === 'style' ? style : process.env.TRIAL === 'ahead' ? ahead : process.env.TRIAL === 'rada' ? rada : process.env.TRIAL === 'plan' ? [ahead[0], ahead[1], ahead[4]] : [
  ['warm', '', []],
  ['message', `mám limit short ${price + 6}, SL ${price + 14}, co na to říkáš?`, order],
  ['message', 'no jde o to abych pak nemissnul obchod', order],
  ['message', 'a kdy vlastně dávám BE? pamatuješ si to?', order],
  ['message', 'spočítej mi jestli mi vycházejí líp vstupy na hraně fvg nebo uvnitř', order],
  ['message', 'nasimuluj mi svíčkama jak by podle tebe vypadal ideální vstup po proražení levelu', order],
  ['message', 'pamatuj si že po druhé ztrátě v session končím', order],
  ['market', 'Cena se dotkla −1. deviace.', order],
];
const dir = mkdtempSync(join(tmpdir(), 'mentor-trial-'));
const agent = createMentorAgent({ dir, claude: process.env.MENTOR_CLAUDE ?? 'claude', tools: { command: process.execPath, args: [self, '--mentor-tools'] } });
let known: string | null = null, latest = '';
try {
  console.log('stav', JSON.stringify(await agent.status()));
  agent.keep('trial', { ...agentData('MNQ', zone, cut, bars, entries) });
  agent.remember('trial', { fresh: true, put: memories, gone: [] });
  for (const [turn, [trigger, message, orders, prep, more]] of turns.entries()) {
    const session = process.env.TRIAL === 'pripady' || process.env.TRIAL === 'rada' ? `trial${turn}` : speed ? `trial${Math.floor(turn / SIZE)}-${turn % SIZE < fast.length ? 0 : 1}` : 'trial', old = speed && BLOCKS[Math.floor(turn / SIZE)] === 'stará';
    const begins = session !== 'trial' && session !== latest; latest = session;
    if (begins) { known = null; agent.keep(session, { ...agentData('MNQ', zone, cut, bars, entries) }); agent.remember(session, { fresh: true, put: memories, gone: [] }); }
    const input = { ...base, orders, prep, ...more, ...(process.env.TRIAL === 'style' ? { steps: [1, 2].map(i => ({ id: `astra:${i}`, kind: 'astra' as const, time: cut - 900 * i, at: i, text: LONG })) } : {}) }, next = agentMessage(input, trigger, message, known), start = Date.now();
    const response = agent.ask({ session, system: AGENT_SYSTEM, intro: agentIntro(input, pickMemories(memories, { text: message }, cut, localStamp(zone))), message: old && trigger === 'open' ? next.text.replace(/ Napřed napiš věty.*$/s, ' Plán pošli přes navrhni_plan a kresby přes nakresli. ') : next.text, image: old && trigger !== 'open' ? chart : trigger === 'warm' ? chart : undefined, model: process.argv[2] }, new AbortController().signal);
    const reply: AgentEvent = { text: '', tools: [] }, used: string[] = [];
    let first: number | null = null, error = '', buffer = '';
    for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.delta) { if (event.delta.trim()) first ??= Date.now() - start; reply.text += event.delta; }
        if (event.working) used.push(event.working);
        if (event.tool) { used.push(event.tool); reply.tools.push({ name: event.tool, input: event.input }); }
        error = event.error ?? error;
      }
    }
    known = next.known;
    console.log(`\n== ${speed ? `${old ? 'STARÁ' : 'NOVÁ'} ` : ''}${trigger}: ${message || '(podklady dopředu)'}\nprvní slovo ${first === null ? '-' : (first / 1000).toFixed(1)} s, celé ${((Date.now() - start) / 1000).toFixed(1)} s, nástroje: ${used.join(', ') || '-'}${error ? `, CHYBA ${error}` : ''}`);
    const read = readAgentReply(reply, input);
    console.log(reply.text.trim()); console.log('znaků', agentSay(reply.text).length);
    console.log('appka přečte:', JSON.stringify({ verdikt: read.verdict, tip: read.guess, pouceni: read.lesson, kresby: read.story?.marks.map(m => `${m.kind} ${m.label ?? ''}`), plan: read.plan?.bias, rule: read.rule, marks: read.story?.marks.length ?? 0, sim: !!reply.tools.some(tool => tool.input.sim), held: read.held }));
    if (!read.plan && reply.tools.some(tool => tool.name === 'navrhni_plan')) console.log('PLÁN NEPROŠEL:', JSON.stringify(reply.tools.filter(tool => tool.name === 'navrhni_plan')).slice(0, 1_500));
    if (!read.story && reply.tools.some(tool => tool.name === 'nakresli')) console.log('NEPROŠLO:', JSON.stringify(reply.tools).slice(0, 1_500));
    if (error) break;
  }
} finally { agent.stop(); rmSync(dir, { recursive: true, force: true }); }
process.exit(0);
