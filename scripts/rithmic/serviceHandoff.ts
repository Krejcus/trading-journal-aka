/**
 * Řízené předání stálé obchodní služby (fáze 2 v3.1, G) — volá install-rithmic-service.sh před nasazením nové verze.
 *
 *   npx tsx scripts/rithmic/serviceHandoff.ts      # kód 0 = služba skončila ČISTĚ (doloženo záznamem běhu)
 *
 * Služba předání přijme jen bez pozice a nevyrovnaného kontraktu, bez čekajících příkazů, bez nejistého zápisu, 5 s po
 * posledním zápisu a s rezervou přihlášení pro nástupce (stejné posouzení jako při ukončení); vazba je na tento běh
 * (`runId` + PID z hello), ne na souhlas. Úspěch jen když: (1) služba výslovně odpoví `accepted: true`, (2) její proces
 * skončí, (3) záznam běhu téhož `runId` je `ended-clean`. Ticho, stará verze, odmítnutí = kód ≠ 0 a nic se neukončí.
 */
import { readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { canonicalServiceDir } from '../../services/rithmic/serviceCheckout';
import { parseRunRecord } from '../../services/rithmic/serviceState';

const home = userInfo().homedir;
const results = join(canonicalServiceDir(home), 'results');
const user = (() => { try { return /^LUCID_USER="?([^"\n]+)"?/m.exec(readFileSync(join(results, 'lucid.env'), 'utf8'))?.[1]; } catch { return undefined; } })();
if (!user) { console.error('Neznám uživatele Rithmicu (lucid.env).'); process.exit(2); }
const instanceKey = Buffer.from(JSON.stringify(['LucidTrading', user])).toString('base64url');
const runFile = join(home, 'Library', 'Application Support', 'AlphaTrade', 'rithmic', `run-${instanceKey}.json`);
const token = readFileSync(join(results, 'dev-token'), 'utf8').trim();
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; } };

const outcome = await new Promise<{ pid: number; runId: string } | string>((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:3311/?token=${encodeURIComponent(token)}`, { origin: 'http://localhost:3000' });
  let state: 'hello' | 'ready' | 'commit' = 'hello';
  let pid = 0; let runId = '';
  let done = false;
  const finish = (value: { pid: number; runId: string } | string) => { if (done) return; done = true; clearTimeout(timer); ws.terminate(); resolve(value); };
  const timer = setTimeout(() => finish('služba do 30 s neodpověděla — nic se neukončilo'), 30_000);
  ws.on('error', () => finish('služba není dostupná'));
  ws.on('close', () => finish(state === 'commit' ? 'spojení skončilo bez výslovného potvrzení předání' : 'spojení skončilo'));
  ws.on('message', (raw) => {
    let message: Record<string, unknown>;
    try { message = JSON.parse(String(raw)) as Record<string, unknown>; } catch { return finish('neplatná odpověď služby'); }
    if (message.type === 'hello' && state === 'hello') {
      if (message.alwaysTrading !== true || message.maintenanceVersion !== 2 || typeof message.maintenancePid !== 'number' || typeof message.maintenanceRunId !== 'string') {
        return finish('běžící služba neumí předání verze 2 (stará verze nebo jiný režim) — ukonči ji ručně mimo pozici');
      }
      pid = message.maintenancePid; runId = message.maintenanceRunId;
      state = 'ready';
      ws.send(JSON.stringify({ maintenanceRestart: { pid, runId } }));
      return;
    }
    if (message.type === 'maintenanceReady' && state === 'ready') { state = 'commit'; ws.send(JSON.stringify({ maintenanceCommit: true })); return; }
    if (message.type === 'maintenanceReply') {
      if (message.accepted === true && state === 'commit') return finish({ pid, runId });
      return finish('služba předání odmítla — účet není flat, čeká příkaz nebo nejistý zápis, nebo chybí rezerva přihlášení; zkus to později');
    }
  });
});
if (typeof outcome === 'string') { console.error(`Předání: ${outcome}`); process.exit(1); }

// Doložit čistý konec: proces skončil a záznam běhu téhož runId je ended-clean.
const deadline = Date.now() + 15_000;
while (alive(outcome.pid) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
if (alive(outcome.pid)) { console.error(`Předání: proces ${outcome.pid} po potvrzení neskončil — nic dalšího nespouštím.`); process.exit(1); }
let record: ReturnType<typeof parseRunRecord> | null = null;
try { record = parseRunRecord(JSON.parse(readFileSync(runFile, 'utf8'))); } catch { record = null; }
if (!record || record === 'invalid' || record.lastRun?.runId !== outcome.runId || record.lastRun.state !== 'ended-clean') {
  console.error(`Předání: záznam běhu nedokládá čistý konec (${record && record !== 'invalid' ? `${record.lastRun?.runId ?? '?'} / ${record.lastRun?.state ?? '?'}` : 'nečitelný'}) — nová verze se nespustí, zkontroluj účet.`);
  process.exit(1);
}
console.log(`Předání: služba (běh ${outcome.runId}) skončila čistě.`);
