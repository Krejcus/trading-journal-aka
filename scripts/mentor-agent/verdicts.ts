// Jak přísný je mentor: projde uložené vstupy, ke každému si řekne o verdikt a porovná ho s výsledkem.
// Situace čte ze souboru, protože skutečné obchody do repozitáře nepatří. Do appky ani do účtu nesahá.
// npx esbuild scripts/mentor-agent/verdicts.ts --bundle --platform=node --format=esm --outfile=verdicts.mjs, pak: node verdicts.mjs situace.json
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMentorAgent } from '../../server/mentorAgent';
import { serveTools } from '../../server/mentorAgentTools';
import { AGENT_SYSTEM } from '../../services/mentorAgentChat';
import { countVerdict, noScores, readVerdict } from '../../services/mentorVerdict';

const self = fileURLToPath(import.meta.url);
if (process.argv[2] === '--mentor-tools') { serveTools(process.argv[3]); await new Promise(() => {}); }
/**
 * Jeden vstup na řádek, pole oddělená středníkem:
 * čas; výsledek v R; long|short; vstup; SL; TP; cena; VWAP; šířka deviace; zlomy; ztráta před min; level=cena, …
 * Prázdné pole = nevíme. Řádek `pravidlo: …` je Filipovo pravidlo.
 */
const lines = readFileSync(process.argv[2], 'utf8').split('\n').map(line => line.trim()).filter(Boolean);
const rules = lines.filter(line => line.startsWith('pravidlo:')).map((line, i) => ({ id: `r${i}`, text: line.slice(9).trim() }));
const situations = lines.filter(line => !line.startsWith('pravidlo:')).map(line => {
  const [at, r, side, entry, stop, target, price, vwap, wide, breaks, loss, levels = ''] = line.split(';').map(part => part.trim());
  const number = (value: string) => (value ? Number(value) : undefined), middle = number(vwap), band = Number(wide), clock = at.split(' ').at(-1)!;
  const bands = middle === undefined ? undefined : [['VWAP', middle], ...[1, 2].flatMap(k => [[`+${k}. deviace`, middle + k * band], [`−${k}. deviace`, middle - k * band]])];
  // Výsledek do stavu nepatří, mentor ho nesmí vidět.
  return { at, r: Number(r), state: {
    now: clock, price: number(price), window: Number(clock.split(':')[0]) < 12 ? 'london' : 'ny', orders: [{ side, entry: number(entry), stop: number(stop), target: number(target), state: 'čeká limit' }],
    facts: { bands, levels: levels.split(',').filter(Boolean).map(level => { const [name, value] = level.split('='); return [name.trim(), Number(value)]; }), trend: { side, breaks: Number(breaks) } },
    ...(loss ? { posledniZtrataPredMinutami: Number(loss) } : {}),
  } };
});
const dir = mkdtempSync(join(tmpdir(), 'mentor-verdicts-')), scores = noScores(), lengths: number[] = [], waits: number[] = [];
const agent = createMentorAgent({ dir, claude: process.env.MENTOR_CLAUDE ?? 'claude', tools: { command: process.execPath, args: [self, '--mentor-tools'] } });
try {
  for (const [i, { at, r, state }] of situations.entries()) {
    const start = Date.now();
    // Každý vstup je nový rozhovor, aby se mentor neřídil tím, co řekl k předchozímu.
    const response = agent.ask({ session: `v${i}`, system: AGENT_SYSTEM, intro: `Začátek: ${JSON.stringify({ rules })}`, message: `Stav: ${JSON.stringify(state)}\n\nFilip právě zadal vstup, je v orders. Odpověz verdiktem „Beru.“ nebo „Neberu.“ a hlavním důvodem proti.` }, new AbortController().signal);
    let text = '', error = '', buffer = '';
    for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop()!;
      for (const line of lines) { const event = JSON.parse(line); text += event.delta ?? ''; error = event.error ?? error; }
    }
    if (error) { console.log(`${at}: CHYBA ${error}`); break; }
    const { verdict } = readVerdict(text.trim());
    if (verdict) countVerdict(scores, verdict, r);
    lengths.push(text.trim().length); waits.push(Date.now() - start);
    console.log(`${at} | ${r} R | ${verdict ?? 'BEZ VERDIKTU'} | ${((Date.now() - start) / 1000).toFixed(1)} s | ${text.trim().replace(/\n/g, ' ')}`);
  }
  const middle = (list: number[]) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)];
  console.log('CELKEM', JSON.stringify(scores), `medián ${middle(lengths)} znaků, ${(middle(waits) / 1000).toFixed(1)} s`);
} finally { agent.stop(); rmSync(dir, { recursive: true, force: true }); }
process.exit(0);
