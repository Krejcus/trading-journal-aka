/**
 * Nouzové zastavení stále připraveného obchodu (fáze 2 v3.1, B) — z terminálu, i když appka neběží.
 *
 *   npx tsx scripts/rithmic/haltTrading.ts on  [--system LucidTrading --user <uživatel>]   # nové vstupy stojí
 *   npx tsx scripts/rithmic/haltTrading.ts off [--system LucidTrading --user <uživatel>]   # znovu povolit (jen na Macu)
 *
 * Zapíše trvanlivý záznam se novou generací (Application Support, ne checkout) a pak ověří u běžící služby, že ho
 * převzala (hello.tradingHalt.generation). Bez potvrzení skončí kódem 3: zápis platí, ale služba ho nepotvrdila
 * (neběží / jiná verze) — při běhu ho převezme při další kontrole (do 10 s) a vždy těsně před každým vstupem.
 * Zavřít pozici a SL/TP jdou i při zastavení. Uživatel se bere z lucid.env kanonického checkoutu, není-li zadán.
 */
import { readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { canonicalServiceDir } from '../../services/rithmic/serviceCheckout';
import { envAssignments, envValue } from '../../services/rithmic/tradingConfig';
import { changeTradingHalt, haltInstanceTag, nodeReadFile, readTradingHalt } from '../../services/rithmic/tradingHalt';

const arg = (name: string): string | undefined => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const mode = process.argv[2];
if (mode !== 'on' && mode !== 'off') { console.error('Použití: haltTrading.ts on|off [--system S --user U]'); process.exit(2); }
const home = userInfo().homedir;
const results = join(canonicalServiceDir(home), 'results');
const envUser = (() => { try { return ((content: string) => (envAssignments(content, 'LUCID_USER') > 1 ? undefined : envValue(content, 'LUCID_USER') ?? undefined))(readFileSync(join(results, 'lucid.env'), 'utf8')); } catch { return undefined; } })();
const system = arg('system') ?? 'LucidTrading';
const user = arg('user') ?? envUser;
if (!user) { console.error('Neznám uživatele Rithmicu — zadej --user (nebo lucid.env v kanonickém checkoutu).'); process.exit(2); }
const instanceKey = Buffer.from(JSON.stringify([system, user])).toString('base64url');
const file = join(home, 'Library', 'Application Support', 'AlphaTrade', 'rithmic', `trading-halt-${instanceKey}.json`);

// Stálá služba (konfigurace nainstalovaná): chybějící záznam = zastaveno, stejně jako ve službě.
const requireRecord = (() => { try { readFileSync(join(home, 'Library', 'Application Support', 'AlphaTrade', 'rithmic', `trading-${instanceKey}.json`)); return true; } catch { return false; } })();
const before = readTradingHalt(file, nodeReadFile, { requireRecord });
console.log(`Teď: ${before.halted ? `ZASTAVENO${before.reason ? ` (${before.reason})` : ''}` : 'obchod povolen'} · generace ${before.generation}`);
let record;
// Vypnout jen tu generaci, kterou jsem právě ukázal (novější „on“ mezitím = odmítnout).
try { record = changeTradingHalt(file, { on: mode === 'on', ...(mode === 'off' ? { expectGeneration: before.generation } : {}), by: 'terminál', now: Date.now(), requireRecord }); }
catch (error) { console.error(`Zastavení se NEPODAŘILO zapsat (${(error as Error).message}).`); process.exit(1); }
const written = readTradingHalt(file, nodeReadFile, { requireRecord });
if (written.generation !== record.generation || written.halted !== (mode === 'on')) { console.error('Zápis se nepotvrdil čtením zpět.'); process.exit(1); }
console.log(`${mode === 'on' ? 'Nouzové zastavení ZAPNUTO' : 'Obchod znovu povolen'} (generace ${record.generation}, ${file}).`);

// Potvrzení od běžící služby.
const port = system === 'Rithmic Test' ? 3321 : 3311;
let token = '';
try { token = readFileSync(join(results, system === 'Rithmic Test' ? 'dev-token-rithmic-test' : 'dev-token'), 'utf8').trim(); } catch { /* bez klíče jen zápis */ }
const confirmed = await new Promise<boolean>((resolve) => {
  if (!token) return resolve(false);
  const ws = new WebSocket(`ws://127.0.0.1:${port}/?token=${encodeURIComponent(token)}`, { origin: 'http://localhost:3000' });
  const timer = setTimeout(() => { ws.terminate(); resolve(false); }, 15_000);
  ws.on('error', () => { clearTimeout(timer); resolve(false); });
  ws.on('message', (raw) => {
    try {
      const message = JSON.parse(String(raw)) as { type?: string; tradingHalt?: { halted: boolean; generation: number }; tradingHaltInstance?: string };
      // Potvrzení jen od služby TÉTO instance (systém + uživatel) a s generací právě zapsaného záznamu.
      if (message.type === 'hello') { clearTimeout(timer); ws.terminate(); resolve(message.tradingHaltInstance === haltInstanceTag(instanceKey) && message.tradingHalt?.generation === record.generation && message.tradingHalt.halted === (mode === 'on')); }
    } catch { /* jiná zpráva */ }
  });
});
if (!confirmed) { console.error('Běžící služba převzetí nepotvrdila (neběží, nebo jiná verze). Zápis platí — služba ho převezme při startu / do 10 s a vždy před vstupem.'); process.exit(3); }
console.log('Služba stav převzala.');
