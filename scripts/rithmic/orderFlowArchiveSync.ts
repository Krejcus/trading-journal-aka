/**
 * Automatické doplňování archivu order flow (launchd jednou za hodinu, instaluje install-orderflow-sync.sh).
 * Každý běh:
 *   1. historie z Rithmicu pro dokončené obchodní dny posledních 2 týdnů, které na disku chybí —
 *      JEN KDYŽ SLUŽBA NEBĚŽÍ (stejné přihlášení; stahovač si bere zámek služby, druhé přihlášení by službu
 *      odhlásilo a ta se sama nepřipojí). Když služba běží, krok se přeskočí a zkusí se v dalším běhu;
 *   2. sestavení dnů (historie + soubory služby; den jen ze služby má přesné bubliny, objem kde běžela);
 *   3. nahrání změněných dnů do Supabase (účelový klíč z Klíčenky).
 * Nic z toho nezasahuje do běžící obchodní služby. Výstup jde do launchd logu.
 *
 *   node orderflow-sync.mjs [--dry-run]       (zabalené v ~/Library/Application Support/AlphaTrade/orderflow-sync)
 *   npx tsx scripts/rithmic/orderFlowArchiveSync.ts --config <config.json> [--dry-run]
 */
import { currentBootId, holderAlive, parseLock } from '../../services/rithmic/serviceLock';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nqFrontContract, tradeDatesBetween, tradingSession } from '../../services/orderFlowArchive';
import { historyPauseDeadline } from '../../services/rithmic/cmeBreak';

const bootId = currentBootId();
const arg = (name: string): string | undefined => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const HERE = dirname(fileURLToPath(import.meta.url));
const CONFIG = arg('config') ?? join(HERE, 'config.json');
const DRY = process.argv.includes('--dry-run');
const WINDOW_DAYS = 14;
const SETTLE_MS = 10 * 60_000;

interface SyncConfig {
  system: string;
  user: string;
  supabaseUrl: string;
  anonKey: string;
  /** Složka, kam služba ukládá denní soubory order flow. */
  liveDir: string;
  /** Spouštěné skripty: zabalené .mjs vedle tohoto skriptu, nebo přes tsx z repa (ladění). */
  scripts?: { backfill: string[]; build: string[]; upload: string[] };
  log?: string;
  /** Služba „jen čtení“ jako launchd úloha (install-rithmic-read.sh): kvůli stahování se smí pozastavit v přestávce CME. */
  readJob?: { label: string; plist: string; log?: string };
}

const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const say = (text: string) => console.log(`[${stamp()}] ${text}`);

const config = JSON.parse(readFileSync(CONFIG, 'utf8')) as SyncConfig;
for (const key of ['system', 'user', 'supabaseUrl', 'anonKey', 'liveDir'] as const) if (!config[key]) { say(`chybí ${key} v ${CONFIG}`); process.exit(2); }
// Log nesmí růst donekonečna (launchd ho jen připojuje).
if (config.log && existsSync(config.log) && statSync(config.log).size > 2_000_000) { try { truncateSync(config.log, 0); } catch { /* nevadí */ } }

// Jeden běh najednou.
const BASE = join(userInfo().homedir, 'Library', 'Application Support', 'AlphaTrade', 'rithmic');
const runLock = join(BASE, 'orderflow-sync.lock');
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; } };
try { const pid = Number(readFileSync(runLock, 'utf8')); if (Number.isInteger(pid) && pid > 0 && alive(pid)) { say(`předchozí běh ještě běží (${pid}) — končím`); process.exit(0); } } catch { /* zámek není */ }
writeFileSync(runLock, String(process.pid));
process.on('exit', () => { try { if (readFileSync(runLock, 'utf8') === String(process.pid)) rmSync(runLock); } catch { /* už není */ } });

/** Běží obchodní služba pro stejný systém a uživatele? (stejný zámek jako devTradeServer.ts) */
const serviceRunning = (): number | null => {
  const lock = join(BASE, `service-${Buffer.from(JSON.stringify([config.system, config.user])).toString('base64url')}.lock`);
  // Zámek: 1. řádek PID, 2. řádek boot Macu (services/rithmic/serviceLock.ts); zámek z jiného bootu je mrtvý.
  try { const holder = parseLock(readFileSync(lock, 'utf8')); return holder && holderAlive(holder, bootId, alive) ? holder.pid : null; } catch { return null; }
};

const scripts = config.scripts ?? {
  backfill: [process.execPath, join(HERE, 'backfill.mjs')],
  build: [process.execPath, join(HERE, 'build.mjs')],
  upload: [process.execPath, join(HERE, 'upload.mjs')],
};
const run = (name: string, cmd: string[], args: string[], env: Record<string, string> = {}, timeoutMs = 45 * 60_000): number => {
  say(`${name}: ${args.join(' ')}`);
  if (DRY) return 0;
  const result = spawnSync(cmd[0], [...cmd.slice(1), ...args], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: Math.max(60_000, timeoutMs) });
  const out = `${result.stdout ?? ''}${result.stderr ?? ''}`.replace(/\r/g, '\n').split('\n').filter((l) => l.trim() && !/ UTC: \d+ obchodů za /.test(l));
  for (const line of out.slice(-40)) console.log(`   ${line}`);
  if (result.error) say(`${name}: ${result.error.message}`);
  return result.status ?? 1;
};

// Dokončené obchodní dny okna, po kontraktech.
const now = Date.now();
const today = new Date(now).toISOString().slice(0, 10);
const from = new Date(now - WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
const days = tradeDatesBetween(from, new Date(now + 86_400_000).toISOString().slice(0, 10))
  .filter((d) => tradingSession(d)[1] * 1_000 + SETTLE_MS < now);
const byContract = new Map<string, string[]>();
for (const d of days) { const c = nqFrontContract(d); byContract.set(c, [...(byContract.get(c) ?? []), d]); }
say(`dny ${days[0] ?? '—'} … ${days[days.length - 1] ?? '—'} (${days.length}), kontrakty ${[...byContract.keys()].join(', ') || '—'}, dnes ${today}`);

// ── Služba „jen čtení“ (launchd) ──
const domain = `gui/${process.getuid?.() ?? 501}`;
const launchctl = (...args: string[]) => spawnSync('/bin/launchctl', args, { encoding: 'utf8' });
const readJob = config.readJob && existsSync(config.readJob.plist) ? config.readJob : null;
/**
 * Stálá obchodní služba (install-rithmic-service.sh, fáze 2 v3.1): sync ji NIKDY nezastavuje ani nenahrazuje
 * a dokud je nainstalovaná, historii z Rithmicu nestahuje vůbec (ani v mezeře po pádu nebo při předání — zámek
 * by mohl připadnout stahovači a služba by čekala). Order flow za dobu běhu nahrává služba sama.
 */
const tradingServiceInstalled = existsSync(join(userInfo().homedir, 'Library', 'LaunchAgents', 'com.alphatrade.rithmic-service.plist'));
/** PID úlohy čtení, nebo null (neběží / není načtená). */
const readJobPid = (): number | null => {
  if (!readJob) return null;
  const out = launchctl('list', readJob.label);
  if (out.status !== 0) return null;
  const m = /"PID" = (\d+);/.exec(out.stdout);
  return m ? Number(m[1]) : null;
};
const readJobLoaded = (): boolean => !!readJob && launchctl('list', readJob.label).status === 0;
/** `lucid.sh` čtení odpojil, protože pouští vlastní službu (obchod/zavírání) — nesahat. */
const lucidPause = (): number | null => {
  try { const pid = Number(readFileSync(join(BASE, 'read-paused-by-lucid'), 'utf8').trim()); return Number.isInteger(pid) && pid > 0 && alive(pid) ? pid : null; } catch { return null; }
};
const lucidMarkFile = join(BASE, 'read-paused-by-lucid');
/**
 * Samooprava: lucid.sh čtení odpojil a skončil, aniž ho vrátil (zavřené okno, pád). Jen tehdy — ručně vypnuté čtení
 * (bez značky) ani zablokované po odmítnutém přihlášení se nevrací.
 */
const restoreRead = (why: string) => {
  if (!readJob || tradingServiceInstalled || DRY || readJobPid() !== null || serviceRunning() !== null || lucidPause() !== null) return;
  if (!existsSync(lucidMarkFile) || existsSync(join(BASE, 'read-manual-start-required'))) return;
  rmSync(lucidMarkFile, { force: true });
  // Načtená, ale stojící úloha (skončila kódem 0) by bootstrap odmítla — nejdřív odpojit.
  if (readJobLoaded()) launchctl('bootout', `${domain}/${readJob.label}`);
  const out = launchctl('bootstrap', domain, readJob.plist);
  say(`čtení: znovu spuštěno (${why})${out.status === 0 ? '' : ` — CHYBA ${out.stderr.trim()}`}`);
};
if (readJob?.log && existsSync(readJob.log) && statSync(readJob.log).size > 50_000_000) { try { truncateSync(readJob.log, 0); } catch { /* nevadí */ } }
restoreRead('lucid.sh ho nevrátil');

// 1. Historie z Rithmicu — jen chybějící dny; přihlášení je jedno, takže jen bez služby nebo v přestávce CME
//    místo služby „jen čtení“ (nikdy místo obchodní služby).
const manifest = (() => { try { return JSON.parse(readFileSync(join(BASE, 'orderflow-raw', 'manifest.json'), 'utf8')) as Record<string, { complete?: boolean }>; } catch { return {}; } })();
const missing = days.filter((d) => !manifest[`${nqFrontContract(d)}/${d}`]?.complete);
const backfill = (until: number | null) => {
  for (const [contract, list] of byContract) {
    const need = list.filter((d) => missing.includes(d));
    if (need.length === 0) continue;
    if (until !== null && Date.now() >= until) { say('historie: konec okna, zbytek příště'); break; }
    const code = run('historie', scripts.backfill, ['--system', config.system, '--user', config.user, '--contract', contract, '--from', need[0], '--to', need[need.length - 1], '--max-requests', '400', ...(until !== null ? ['--until', String(until)] : [])], {}, until !== null ? until - Date.now() + 60_000 : undefined);
    if (code !== 0) say(`historie ${contract}: skončila kódem ${code}`);
  }
};
const service = serviceRunning();
if (missing.length === 0) say('historie: všechny dny okna jsou stažené');
else if (tradingServiceInstalled) say(`historie: chybí ${missing.join(', ')} — je nainstalovaná stálá obchodní služba, historii nestahuji (order flow nahrává služba)`);
else if (service === null) backfill(null);
else if (readJob && service === readJobPid()) {
  const deadline = historyPauseDeadline(Date.now());
  if (deadline === null) say(`historie: chybí ${missing.join(', ')} — běží čtení, stáhne se v přestávce CME`);
  else if (DRY) say(`historie: pozastavil bych čtení do ${new Date(deadline).toISOString()}`);
  else {
    say(`historie: pozastavuji čtení (nejdéle do ${new Date(deadline).toISOString()})`);
    const until = deadline - 2 * 60_000;
    try {
      launchctl('bootout', `${domain}/${readJob.label}`);
      for (let i = 0; i < 30 && serviceRunning() !== null; i += 1) spawnSync('/bin/sleep', ['1']);
      if (serviceRunning() !== null) say('historie: služba se neuvolnila — nestahuji');
      else backfill(until);
    } finally {
      // Zpět jen když mezitím nenaběhlo nic jiného (lucid.sh si čtení vrátí sám).
      if (serviceRunning() === null && lucidPause() === null) {
        const out = launchctl('bootstrap', domain, readJob.plist);
        say(`čtení: zpět${out.status === 0 ? '' : ` — CHYBA ${out.stderr.trim()}`}`);
      } else {
        // Ať ho samooprava vrátí, až se místo uvolní (lucid.sh si značku přepíše svým PID).
        if (lucidPause() === null) writeFileSync(lucidMarkFile, '0');
        say('čtení: nevracím — běží jiná služba nebo lucid.sh');
      }
    }
  }
} else say(`historie: chybí ${missing.join(', ')} — běží obchodní služba (${service}), stáhne se, až nepoběží`);

// 2. Sestavení a 3. nahrání (pro všechny kontrakty okna).
for (const [contract, list] of byContract) {
  run('sestavení', scripts.build, ['--contract', contract, '--from', list[0], '--to', list[list.length - 1], '--live-dir', config.liveDir]);
}
const uploadCode = run('nahrání', scripts.upload, [], { ORDERFLOW_SUPABASE_URL: config.supabaseUrl, ORDERFLOW_SUPABASE_ANON_KEY: config.anonKey });
say(`hotovo${uploadCode === 0 ? '' : ` (nahrání skončilo kódem ${uploadCode})`}`);
