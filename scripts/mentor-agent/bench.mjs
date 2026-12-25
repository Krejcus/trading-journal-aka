// Změří, jak rychle odpovídá Claude Code jako stálý agent mentora. Svíčky i obchody jsou vymyšlené.
// Použití: node bench.mjs [model:effort ...]   Potřebuje přihlášený Claude Code. Nic kromě dočasné složky nezapisuje.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const q = v => Math.round(v * 4) / 4;
let price = 25600;
const bars = Array.from({ length: 160 }, (_, i) => {
  const open = price, close = q(open + (rnd() - 0.5) * 14);
  price = close;
  return [hhmm(482 + i), open, q(Math.max(open, close) + rnd() * 5), q(Math.min(open, close) - rnd() * 5), close];
});
const trades = Array.from({ length: 130 }, () => {
  const gap = rnd() < 0.3, won = rnd() < (gap ? 0.33 : 0.42);
  return [rnd() < 0.5 ? 'long' : 'short', gap ? 'ano' : 'ne', won ? (2 + rnd() * 3).toFixed(2) : '-1.00'];
});
const system = `Jsi obchodní parťák, který sedí vedle Filipa u historického replaye MNQ. Je to trénink, ne živý obchod. Mluv česky, tykej, nejvýš 4 krátké věty, bez Markdownu. První věta je tvůj názor. Neopakuj, co Filip řekl, a neptej se, když nemusíš.
Ve složce je obchody.csv s jeho dřívějšími vstupy. Když jde tvrzení ověřit, spočítej to v Pythonu a řekni číslo i počet obchodů.`;
const last = bars.at(-1)[4];
const turns = [
  ['rozhovor', `Svíčky 1m [čas, open, high, low, close]: ${JSON.stringify(bars)}\nVWAP ${last + 12}, -1. deviace ${last - 24}, DO ${last - 4}. Mám limit long ${last - 1.5}, SL ${last - 12}. Níž je nevyplněné 1m FVG ${last - 14.5} až ${last - 12.25}. Co na to říkáš?`],
  ['navázání', 'no jde o to abych pak nemissnul obchod'],
  ['s výpočtem', 'spočítej z obchody.csv, jak mi vycházejí vstupy, když je pod vstupem další nevyplněná FVG, a jak když není'],
];

async function measure(spec) {
  const [model, effort = 'low'] = spec.split(':'), dir = mkdtempSync(join(tmpdir(), 'mentor-bench-'));
  writeFileSync(join(dir, 'obchody.csv'), `smer,dalsi_fvg_pod_vstupem,vysledek_R\n${trades.map(t => t.join(',')).join('\n')}\n`);
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY; // Jen předplatné, nikdy placené API.
  const child = spawn('claude', ['-p', '--model', model, '--effort', effort, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--no-session-persistence', '--strict-mcp-config', '--setting-sources', '', '--system-prompt', system, '--tools', 'Read,Bash', '--allowedTools', 'Read', 'Bash(python3 *)'], { cwd: dir, env });
  let buffer = '', stderr = '', turn = null;
  child.stderr.on('data', data => { stderr += data; });
  child.stdout.on('data', data => {
    buffer += data;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      if (!turn) continue;
      const inner = event.event, now = (Date.now() - turn.start) / 1000;
      if (event.type === 'stream_event' && inner.delta?.type === 'text_delta') { turn.first ??= now; turn.text += inner.delta.text; }
      if (event.type === 'stream_event' && inner.content_block?.type === 'tool_use') { turn.tools += 1; turn.text += ' [počítá] '; }
      if (event.type === 'assistant') turn.model = event.message?.model ?? turn.model;
      if (event.type === 'result') turn.done({ ...turn, total: now, error: event.is_error ? event.result : null });
    }
  });
  const rows = [];
  const ended = new Promise((_, fail) => { child.on('error', fail); child.on('close', code => fail(new Error(`konec ${code}: ${stderr.slice(0, 300)}`))); });
  ended.catch(() => {});
  try {
    for (const [name, content] of turns) {
      const answer = await Promise.race([ended, new Promise((_, fail) => setTimeout(() => fail(new Error('přes 60 s')), 60_000).unref()), new Promise(done => {
        turn = { name, start: Date.now(), first: null, text: '', tools: 0, done };
        child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`);
      })]);
      rows.push(`${name}: první slovo ${answer.first?.toFixed(1) ?? '-'} s, celé ${answer.total.toFixed(1)} s, nástrojů ${answer.tools}, ${answer.model}\n   ${answer.error ? `CHYBA ${answer.error}` : answer.text.replace(/\s+/g, ' ').trim()}`);
      if (answer.error) break;
    }
  } catch (error) { rows.push(`CHYBA ${error.message}`); }
  child.kill();
  rmSync(dir, { recursive: true, force: true });
  return `== ${spec}\n${rows.join('\n')}`;
}
const specs = process.argv.slice(2);
for (const result of await Promise.all((specs.length ? specs : ['haiku:low', 'sonnet:low', 'opus:low']).map(measure))) console.log(result);
process.exit(0);
