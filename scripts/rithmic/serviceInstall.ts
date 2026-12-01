/**
 * Pomocník instalátoru stálé obchodní služby (install-rithmic-service.sh; fáze 2 v3.1, po oponentuře 29. 11.).
 *
 *   serviceInstall.ts plan   --key K --user U --account A --commit C [--max-quantity N|rms] [--sl …] [--features …] [--followers A,B|none] [--accounts all|installed] --out F
 *       Cílová konfigurace z ověřené předchozí + výslovné volby; ověří ji validátorem služby. Kód 0 = beze změny rizika,
 *       10 = změna rizika (instalátor chce potvrzení), 2 = neplatné.
 *   serviceInstall.ts env-check --file F             lucid.env v přísném tvaru (stejná čtečka jako služba)
 *   serviceInstall.ts commit --from F --to G         trvanlivé přesunutí konfigurace na místo
 *   serviceInstall.ts lock   --key K                 kernelový zámek služby: 0 = volný, 3 = drží ho proces (vypíše PID)
 *   serviceInstall.ts run    --key K                 runId a stav posledního běhu (pro ověření nástupce)
 *   serviceInstall.ts verify --key K --label L --old-run R    nástupce: PID z launchd, nový běh `running`, drží zámek
 *   serviceInstall.ts init-halt --key K --had-config 0|1   chybějící záznam založí: první instalace = obchod jede,
 *       už nainstalovaná služba = ZASTAVENO (záznam zmizel); existující nemění
 */
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { kernelLockPath, nodeLockFs, parseLock } from '../../services/rithmic/serviceLock';
import { parseRunRecord } from '../../services/rithmic/serviceState';
import { nextHaltRecord, nodeReadFile, readTradingHalt, withHaltLock, writeTradingHalt } from '../../services/rithmic/tradingHalt';
import { describeConfig, parseLucidEnv, parseTradingConfig, planInstallConfig } from '../../services/rithmic/tradingConfig';
import { copierInstallProblem } from '../../services/rithmic/copier/rithmicCopier';
import { fileURLToPath } from 'node:url';

const arg = (name: string): string | undefined => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const need = (name: string): string => { const value = arg(name); if (!value) { console.error(`chybí --${name}`); process.exit(2); } return value; };
const STATE = join(userInfo().homedir, 'Library', 'Application Support', 'AlphaTrade', 'rithmic');
const SYSTEM = 'LucidTrading';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function durableWrite(path: string, content: string): void {
  const temp = `${path}.tmp-${process.pid}`;
  const fd = openSync(temp, 'w', 0o600);
  try { const data = Buffer.from(content, 'utf8'); for (let offset = 0; offset < data.length;) offset += writeSync(fd, data, offset, data.length - offset, offset); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(temp, path);
  const dir = openSync(dirname(path), 'r'); try { fsyncSync(dir); } finally { closeSync(dir); }
}
const launchdPid = (label: string): number | null => {
  const out = spawnSync('/bin/launchctl', ['list', label], { encoding: 'utf8' });
  if (out.status !== 0) return null;
  const m = /"PID" = (\d+);/.exec(out.stdout);
  return m ? Number(m[1]) : null;
};
/** Drží kernelový zámek služby někdo? null = volný; jinak PID z informačního souboru (0 = neznámý). */
const lockHolder = (key: string): number | null => {
  const info = join(STATE, `service-${key}.lock`);
  const fd = nodeLockFs.tryLock(kernelLockPath(info));
  if (fd !== null) { nodeLockFs.close(fd); return null; }
  return parseLock(nodeLockFs.read(info))?.pid ?? 0;
};
const lastRun = (key: string) => {
  try { const record = parseRunRecord(JSON.parse(readFileSync(join(STATE, `run-${key}.json`), 'utf8'))); return record === 'invalid' ? null : record.lastRun ?? null; } catch { return null; }
};

const command = process.argv[2];
if (command === 'plan') {
  const key = need('key');
  let previousRaw: unknown = null;
  try { previousRaw = JSON.parse(readFileSync(join(STATE, `trading-${key}.json`), 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') previousRaw = { version: -1 }; }
  const plan = planInstallConfig({
    previousRaw, system: SYSTEM, user: need('user'), account: need('account'), commit: need('commit'),
    options: { maxQuantity: arg('max-quantity') || undefined, sl: arg('sl') || undefined, features: arg('features') || undefined, followers: arg('followers') || undefined, accounts: arg('accounts') || undefined },
  });
  if (plan.ok === false) { console.error(`Konfigurace: ${plan.problem}`); process.exit(2); }
  // Změna followerů (i první zapnutí kopírky) jen při klidné kopírce — jinak by kopie zůstala bez správy (critic 1. 12., 7).
  const before = parseTradingConfig(previousRaw, { system: SYSTEM, user: need('user') });
  const beforeFollowers = before.ok ? before.config.followers : [];
  const changed = beforeFollowers.length !== plan.config.followers.length || beforeFollowers.some((name) => !plan.config.followers.includes(name))
    || (before.ok ? before.config.allAccounts : false) !== plan.config.allAccounts;
  if (changed) {
    const file = join(dirname(fileURLToPath(import.meta.url)), 'results', `copier-${SYSTEM.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.json`);
    let raw: unknown = null;
    try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') raw = { version: -1 }; }
    const problem = copierInstallProblem(raw);
    if (problem) { console.error(`Followery teď měnit nejde: ${problem} — dořeš to v appce (záložka Kopírka), pak instaluj znovu.`); process.exit(2); }
  }
  durableWrite(need('out'), JSON.stringify(plan.config));
  console.log(`Konfigurace: ${describeConfig(plan.config)}`);
  for (const change of plan.changes) console.log(`  změna: ${change}`);
  process.exit(plan.riskChanged ? 10 : 0);
} else if (command === 'env-check') {
  const parsed = parseLucidEnv(readFileSync(need('file'), 'utf8'));
  if (parsed.ok === false) { console.error(parsed.problem); process.exit(2); }
} else if (command === 'commit') {
  const from = need('from');
  durableWrite(need('to'), readFileSync(from, 'utf8'));
} else if (command === 'lock') {
  const holder = lockHolder(need('key'));
  if (holder === null) { console.log('volný'); process.exit(0); }
  console.log(String(holder));
  process.exit(3);
} else if (command === 'run') {
  const run = lastRun(need('key'));
  console.log(run ? `${run.runId} ${run.state} ${run.pid}` : 'žádný');
} else if (command === 'verify') {
  // Nástupce: launchd PID, nový běh téhož PID ve stavu `running` (start doběhl), kernelový zámek drží on.
  const key = need('key'); const label = need('label'); const oldRun = arg('old-run') ?? '';
  const deadline = Date.now() + 180_000;
  let why = 'launchd úlohu nespustil';
  while (Date.now() < deadline) {
    const pid = launchdPid(label);
    const run = lastRun(key);
    if (pid === null) why = 'launchd úloha neběží (podívej se do logu)';
    else if (!run || run.runId === oldRun || run.pid !== pid) why = 'nový běh ještě nezapsal záznam';
    else if (run.state !== 'running') why = run.state === 'starting' ? 'start ještě běží' : `start skončil (${run.state})`;
    else {
      const holder = lockHolder(key);
      if (holder === pid) { console.log(`Nová služba běží (PID ${pid}, běh ${run.runId}) a drží zámek účtu.`); process.exit(0); }
      why = `zámek účtu drží ${holder === null ? 'nikdo' : `proces ${holder}`}, ne služba ${pid}`;
    }
    if (run && run.runId !== oldRun && run.pid === pid && run.state !== 'starting' && run.state !== 'running') break;
    await sleep(1_000);
  }
  console.error(`Ověření nové služby: ${why}.`);
  process.exit(1);
} else if (command === 'init-halt') {
  const key = need('key');
  const file = join(STATE, `trading-halt-${key}.json`);
  // Chybí (nikdy nebyl): pod zámkem založit „obchod jede“. Od teď je chybějící záznam ve službě = zastaveno.
  const created = withHaltLock(file, (): 'halted' | 'running' | null => {
    const now = readTradingHalt(file, nodeReadFile);
    if (now.generation !== 0 || now.halted) return null;
    // Záznam chybí, ale služba už nainstalovaná byla = záznam zmizel (smazání ruší zastavení jen výslovně) → založit
    // ZASTAVENO (critic 29. 11., 4. kolo, P2-1). Povolený obchod jen při první instalaci.
    const hadConfig = arg('had-config') !== '0';
    writeTradingHalt(file, nextHaltRecord(now, hadConfig, hadConfig ? 'instalátor (záznam zmizel)' : 'instalátor', Date.now()));
    return hadConfig ? 'halted' : 'running';
  });
  const current = readTradingHalt(file, nodeReadFile);
  if (created === 'running') console.log('Nouzové zastavení: založeno, obchod povolen.');
  else if (created === 'halted') console.log('Nouzové zastavení: záznam chyběl u už nainstalované služby — založen jako ZAPNUTÝ. Obchod povolíš: npx tsx scripts/rithmic/haltTrading.ts off');
  else {
    console.log(`Nouzové zastavení: ${current.halted ? `ZAPNUTÉ (${current.reason}) — vypnout: npx tsx scripts/rithmic/haltTrading.ts off` : 'vypnuté'} (generace ${current.generation}).`);
  }
} else {
  console.error('Použití: serviceInstall.ts plan|commit|lock|run|verify|init-halt …');
  process.exit(2);
}
