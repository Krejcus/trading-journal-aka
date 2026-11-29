/**
 * Řízené předání stálé obchodní služby (fáze 2 v3.1, G) — volá install-rithmic-service.sh před nasazením nové verze.
 *
 *   npx tsx scripts/rithmic/serviceHandoff.ts --expect-pid <PID z launchd>
 *
 * Kódy: 0 = služba skončila ČISTĚ (doloženo záznamem běhu); 1 = nic se neukončilo (odmítnutí, ticho, jiná verze,
 * jiná identita); 4 = služba předání přijala (nebo potvrzení po odeslání ztratilo spojení) a výsledek není doložený —
 * služba už mohla skončit, instalátor nesmí tvrdit, že běží (critic 29. 11., P2-4).
 * Před `maintenanceRestart` se ověří identita (Codex 3. kolo, P2): PID z launchd = PID z hello, otisk instance
 * (systém + uživatel z lucid.env) a záznam běhu na disku = tentýž běh ve stavu `running`.
 */
import { readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { canonicalServiceDir } from '../../services/rithmic/serviceCheckout';
import { envAssignments, envValue } from '../../services/rithmic/tradingConfig';
import { parseRunRecord } from '../../services/rithmic/serviceState';
import { haltInstanceTag } from '../../services/rithmic/tradingHalt';

const home = userInfo().homedir;
const results = join(canonicalServiceDir(home), 'results');
const user = process.argv.includes('--user') ? process.argv[process.argv.indexOf('--user') + 1] : (() => { try { return ((content: string) => (envAssignments(content, 'LUCID_USER') > 1 ? undefined : envValue(content, 'LUCID_USER') ?? undefined))(readFileSync(join(results, 'lucid.env'), 'utf8')); } catch { return undefined; } })();
if (!user) { console.error('Neznám uživatele Rithmicu (lucid.env).'); process.exit(2); }
const instanceKey = Buffer.from(JSON.stringify(['LucidTrading', user])).toString('base64url');
const runFile = join(home, 'Library', 'Application Support', 'AlphaTrade', 'rithmic', `run-${instanceKey}.json`);
const token = readFileSync(join(results, 'dev-token'), 'utf8').trim();
const expectPid = Number(process.argv[process.argv.indexOf('--expect-pid') + 1]);
if (!process.argv.includes('--expect-pid') || !Number.isSafeInteger(expectPid) || expectPid <= 0) { console.error('Chybí --expect-pid (PID služby z launchd).'); process.exit(1); }
const diskRun = () => { try { const record = parseRunRecord(JSON.parse(readFileSync(runFile, 'utf8'))); return record === 'invalid' ? null : record.lastRun ?? null; } catch { return null; } };
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; } };

type Outcome = { pid: number; runId: string; accepted: boolean } | { fail: string; committed: boolean };
const outcome = await new Promise<Outcome>((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:3311/?token=${encodeURIComponent(token)}`, { origin: 'http://localhost:3000' });
  let state: 'hello' | 'ready' | 'commit' = 'hello';
  let pid = 0; let runId = '';
  let done = false;
  const finish = (value: Outcome) => { if (done) return; done = true; clearTimeout(timer); ws.terminate(); resolve(value); };
  const fail = (why: string) => finish(state === 'commit' ? { pid, runId, accepted: false } : { fail: why, committed: false });
  const timer = setTimeout(() => fail('služba do 30 s neodpověděla — nic se neukončilo'), 30_000);
  ws.on('error', () => fail('služba není dostupná'));
  // Po odeslání potvrzení (commit) už služba mohla skončit — ztracená odpověď NENÍ „nic se nestalo“.
  ws.on('close', () => fail('spojení skončilo'));
  ws.on('message', (raw) => {
    let message: Record<string, unknown>;
    try { message = JSON.parse(String(raw)) as Record<string, unknown>; } catch { return fail('neplatná odpověď služby'); }
    if (message.type === 'hello' && state === 'hello') {
      if (message.alwaysTrading !== true || message.maintenanceVersion !== 2 || typeof message.maintenancePid !== 'number' || typeof message.maintenanceRunId !== 'string') {
        return fail('běžící služba neumí předání verze 2 (stará verze nebo jiný režim) — ukonči ji ručně mimo pozici');
      }
      // Identita PŘED ukončením: PID z launchd, otisk instance a záznam běhu téhož běhu na disku.
      if (message.maintenancePid !== expectPid) return fail(`na portu odpovídá proces ${message.maintenancePid}, launchd hlásí ${expectPid} — nic neukončuji`);
      // Otisk instance (od 3629675d) nebo starší tvar s klíčem instance (c7201588) — obě verze předání 2 (Codex 4. kolo, P2).
      if (message.tradingHaltInstance !== haltInstanceTag(instanceKey) && message.tradingHaltInstance !== instanceKey) return fail('běžící služba patří jinému uživateli Rithmicu, než je v lucid.env — nic neukončuji');
      const run = diskRun();
      if (!run || run.runId !== message.maintenanceRunId || run.pid !== expectPid || run.state !== 'running') return fail('záznam běhu na disku nepatří běžící službě — nic neukončuji');
      pid = message.maintenancePid; runId = message.maintenanceRunId;
      state = 'ready';
      ws.send(JSON.stringify({ maintenanceRestart: { pid, runId } }));
      return;
    }
    if (message.type === 'maintenanceReady' && state === 'ready') { state = 'commit'; ws.send(JSON.stringify({ maintenanceCommit: true })); return; }
    if (message.type === 'maintenanceReply') {
      if (message.accepted === true && state === 'commit') return finish({ pid, runId, accepted: true });
      // Výslovné odmítnutí = nic se neukončilo (ani po commitu).
      return finish({ fail: 'služba předání odmítla — účet není flat, čeká příkaz nebo nejistý zápis, nebo chybí rezerva přihlášení; zkus to později', committed: false });
    }
  });
});
if ('fail' in outcome) { console.error(`Předání: ${outcome.fail}`); process.exit(1); }

// Doložit čistý konec: proces skončil a záznam běhu téhož runId je ended-clean.
const deadline = Date.now() + 15_000;
while (alive(outcome.pid) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
const run = diskRun();
if (alive(outcome.pid)) {
  // Po odeslání potvrzení zůstává nedoložený výsledek vždy nejistý (kód 4) — rozpracovaný konec nejde vyloučit.
  console.error(`Předání: proces ${outcome.pid} po potvrzení neskončil — výsledek nejistý, zkontroluj účet.`);
  process.exit(4);
}
if (!run || run.runId !== outcome.runId || run.state !== 'ended-clean') {
  console.error(`Předání: služba SKONČILA, ale záznam běhu nedokládá čistý konec (${run ? `${run.runId} / ${run.state}` : 'nečitelný'}) — zkontroluj účet.`);
  process.exit(4);
}
console.log(`Předání: služba (běh ${outcome.runId}) skončila čistě.`);
