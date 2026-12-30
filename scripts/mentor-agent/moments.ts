// Co mentor řekne ve vybraných chvílích: události trhu, ztráty a vstupy s lístkem dne. Každá chvíle je nový rozhovor.
// Chvíle čte ze souboru, protože skutečné obchody do repozitáře nepatří. Do appky ani do účtu nesahá.
// npx esbuild scripts/mentor-agent/moments.ts --bundle --platform=node --format=esm --outfile=moments.mjs, pak: node moments.mjs chvile.txt
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMentorAgent } from '../../server/mentorAgent';
import { serveTools } from '../../server/mentorAgentTools';
import { AGENT_SYSTEM, AGENT_TASK, type AgentTrigger } from '../../services/mentorAgentChat';

const self = fileURLToPath(import.meta.url);
if (process.argv[2] === '--mentor-tools') { serveTools(process.argv[3]); await new Promise(() => {}); }
/** Řádek: název | druh dotazu | stav v JSON | text události. Řádek `pravidlo: …` je Filipovo pravidlo. */
const lines = readFileSync(process.argv[2], 'utf8').split('\n').map(line => line.trim()).filter(Boolean);
const rules = lines.filter(line => line.startsWith('pravidlo:')).map((line, i) => ({ id: `r${i}`, text: line.slice(9).trim() }));
const dir = mkdtempSync(join(tmpdir(), 'mentor-moments-'));
const agent = createMentorAgent({ dir, claude: process.env.MENTOR_CLAUDE ?? 'claude', tools: { command: process.execPath, args: [self, '--mentor-tools'] } });
try {
  for (const [i, line] of lines.filter(line => !line.startsWith('pravidlo:')).entries()) {
    const [name, trigger, state, text = ''] = line.split('|').map(part => part.trim()), start = Date.now();
    const response = agent.ask({ session: `m${i}`, system: AGENT_SYSTEM, intro: `Začátek: ${JSON.stringify({ rules })}`, message: `Stav: ${JSON.stringify(JSON.parse(state))}\n\n${AGENT_TASK[trigger as AgentTrigger]}${text}` }, new AbortController().signal);
    let answer = '', error = '', buffer = '';
    for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
      const parts = (buffer + chunk).split('\n');
      buffer = parts.pop()!;
      for (const part of parts) { const event = JSON.parse(part); answer += event.delta ?? ''; error = event.error ?? error; }
    }
    if (error) { console.log(`${name}: CHYBA ${error}`); break; }
    console.log(`${name} | ${((Date.now() - start) / 1000).toFixed(1)} s | ${answer.trim().replace(/\n/g, ' ')}`);
  }
} finally { agent.stop(); rmSync(dir, { recursive: true, force: true }); }
process.exit(0);
