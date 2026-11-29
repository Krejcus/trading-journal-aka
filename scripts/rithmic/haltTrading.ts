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
import { readdirSync, readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { canonicalServiceDir } from '../../services/rithmic/serviceCheckout';
import { envValue } from '../../services/rithmic/tradingConfig';
import { kernelLockPath, nodeLockFs } from '../../services/rithmic/serviceLock';
import { changeTradingHalt, haltInstanceTag, nodeReadFile, readTradingHalt } from '../../services/rithmic/tradingHalt';

const arg = (name: string): string | undefined => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const mode = process.argv[2];
if (mode !== 'on' && mode !== 'off') { console.error('Použití: haltTrading.ts on|off [--system S --user U]'); process.exit(2); }
const home = userInfo().homedir;
const results = join(canonicalServiceDir(home), 'results');
const envUser = (() => { try { return envValue(readFileSync(join(results, 'lucid.env'), 'utf8'), 'LUCID_USER') ?? undefined; } catch { return undefined; } })();
const system = arg('system') ?? 'LucidTrading';
const user = arg('user') ?? envUser;
if (!user && mode === 'on') {
  // Uživatel nejde určit (chybí nebo je neplatný lucid.env): ZASTAVIT nesmí selhat → zastavit všechny nainstalované
  // instance (každá konfigurace `trading-<instance>.json`). Codex 29. 11., 7. kolo, P2.
  const stateDir = join(home, 'Library', 'Application Support', 'AlphaTrade', 'rithmic');
  // Instance = nainstalovaná konfigurace NEBO záznam běhu (i ruční lucid.sh obchod bez konfigurace); jen zadaného systému.
  let names: string[];
  try { names = readdirSync(stateDir); }
  catch (error) {
    // Výpis nejde → NEvím, co běží: nic netvrdit, říct, že se zastavení nezapsalo (Codex 29. 11., 9. kolo, P2).
    console.error(`Instance nejde zjistit (${(error as NodeJS.ErrnoException).code ?? 'chyba'}: ${stateDir}) — zastavení se NEZAPSALO. Zadej --system a --user výslovně.`);
    process.exit(1);
  }
  const systemOf = (key: string): string | null => { try { const parsed = JSON.parse(Buffer.from(key, 'base64url').toString('utf8')) as unknown; return Array.isArray(parsed) && typeof parsed[0] === 'string' ? parsed[0] : null; } catch { return null; } };
  /** Ruční běh bez instalované konfigurace se zahrne jen když opravdu běží (drží kernelový zámek účtu). */
  const running = (key: string): boolean => {
    try { const fd = nodeLockFs.tryLock(kernelLockPath(join(stateDir, `service-${key}.lock`))); if (fd === null) return true; nodeLockFs.close(fd); return false; } catch { return true; }
  };
  const installed = names.map((name) => /^trading-([A-Za-z0-9_-]+)\.json$/.exec(name)?.[1]).filter((key): key is string => Boolean(key) && !key!.startsWith('halt-'));
  // Zámek se zkouší jen u instancí ZADANÉHO systému (sonda ho na okamžik drží — critic 29. 11., P3-7).
  const manual = names.map((name) => /^run-([A-Za-z0-9_-]+)\.json$/.exec(name)?.[1]).filter((key): key is string => Boolean(key) && !installed.includes(key!) && systemOf(key!) === system && running(key!));
  const keys = [...new Set([...installed, ...manual])].filter((key) => systemOf(key) === system);
  if (keys.length === 0) { console.error(`Neznám uživatele Rithmicu a pro ${system} není nainstalovaná ani běžící služba — není co zastavit.`); process.exit(2); }
  let failed = 0;
  for (const key of keys) {
    try { changeTradingHalt(join(stateDir, `trading-halt-${key}.json`), { on: true, by: 'terminál (všechny instance)', now: Date.now(), requireRecord: names.includes(`trading-${key}.json`) }); console.log(`Nouzové zastavení ZAPNUTO pro instanci ${haltInstanceTag(key)}.`); }
    catch (error) { failed += 1; console.error(`Instance ${haltInstanceTag(key)}: zastavení se NEPODAŘILO zapsat (${(error as Error).message}).`); }
  }
  process.exit(failed ? 1 : 3); // 3 = zapsáno, potvrzení od služby bez znalosti instance nečekám
}
if (!user) { console.error('Neznám uživatele Rithmicu — zadej --user (nebo oprav lucid.env v kanonickém checkoutu).'); process.exit(2); }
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
