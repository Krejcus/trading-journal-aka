/**
 * Vývojový místní proces: appka v prohlížeči (zkušební stránka tests/qa/rithmic-live.html)
 * ↔ WebSocket na 127.0.0.1 ↔ Rithmic adaptér. Jen systém „Rithmic Test" (simulované peníze),
 * jeden účet, povolený kontrakt, strop množství. Slouží k měření „klik → čára v grafu".
 * S kopírkou ani s workerem nemá nic společného.
 *
 * Spuštění: RITHMIC_USER=... npx tsx scripts/rithmic/devTradeServer.ts [--contract ESZ6] [--port 3311]
 */
import { rollRestartTarget, startContractCandidates } from '../../services/rithmic/contractRoll';
import { chartArchive } from './chartArchiveClient';
import { requestLucidHandoff } from './lucidHandoff';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { commandStatus } from '../../services/rithmic/rithmicCommandStatus';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { appendFileSync, chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir, userInfo } from 'node:os';
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https';
import { fileURLToPath } from 'node:url';
import { readOnlyViolation } from '../../services/rithmic/readOnlyGuard';
import { scopeProblem, type DeviceScope } from '../../services/rithmic/devicePairing';
import { createDeviceGateway, fileDeviceStore } from '../../services/rithmic/deviceGateway';
import { RMS_DEFAULT_ACCOUNT_RESERVE, RMS_LIMITS_MAX_AGE_MS, RMS_LOGINS_PER_HOUR_CAP, RMS_QUERY_WEEKLY_CAP, RMS_READ_ONLY_LOGINS_PER_HOUR_CAP, RMS_READ_ONLY_WEEKLY_CAP, RMS_SERVICE_WEEKLY_CAP, RMS_LIMITS_BEFORE_OPEN_MIN, peekRmsBudget, recordRmsSpend, rmsLimitsExpiringSoon, rmsLimitsReadNames, rmsSignalAffectsLimits, rmsBudgetBlockText, rmsBudgetView, type RmsBudgetView, type RmsSpendKind, rmsLimitsReadDue, rmsLoginAllowed, rmsReconnectHoldMs, spendRmsQuery } from '../../services/rithmic/rmsQueryBudget';
import { liveConsentAccounts, liveConsentPhrase, liveTradingConsentProblem, type LiveTradingConsent } from '../../services/rithmic/liveTradingConsent';
import WebSocket, { WebSocketServer } from 'ws';
import { RITHMIC_ACCOUNT_ID_BASE, RithmicAccountRegistry, type RithmicAccountRegistryEntry } from '../../services/rithmic/rithmicAccountRegistry';
import { createRithmicBroker, type RithmicIncident } from '../../services/rithmic/rithmicBroker';
import { RithmicCopier, copierInstallProblem, type CopierAccountPort, type CopierGroupConfig, type CopierFanoutSummary } from '../../services/rithmic/copier/rithmicCopier';
import { fileCopierStore } from '../../services/rithmic/copier/copierFileStore';
import { cmeDailyHaltWindow, tradovateSessionEndAt } from '../../services/copierArmSession';
import { createOrderJournal } from '../../services/rithmic/orderJournal';
import { mergeRithmicDisplayHistory } from '../../lib/rithmicCandleSeed';
import { RithmicCandleBuilder } from '../../services/rithmic/rithmicCandleBuilder';
import { createOrderFlowFeed, type OrderFlowFeed } from '../../services/rithmic/orderFlowFeed';
import { barRepairWindow, mergeRepairedBars, mergeRepairWindows, repairedBarsFrom, type BarRepairWindow } from '../../services/rithmic/barRepair';
import { historyFileContent, historyRetryDelayMs, parseHistoryFile } from '../../services/rithmic/historyCache';
import { liveCheckoutProblem } from '../../services/rithmic/serviceCheckout';
import { accountWriteProblem, copierLeaders, envValue, installedAccountOf, parseKnownAccounts, parseLucidEnv, installedCodeProblem, NO_FEATURES, parseTradingConfig, resolveDefaultAccount, DEFAULT_ACCOUNT_REASON, tradedAccounts, tradingProblem, type TradingConfigResult } from '../../services/rithmic/tradingConfig';
import { changeTradingHalt, effectiveHalt, haltInstanceTag, nodeReadFile, readTradingHalt, type HaltState } from '../../services/rithmic/tradingHalt';
import { RithmicClient } from '../../services/rithmic/rithmicClient';
import { createRithmicAlertWatch, type AlertWatchPersisted } from '../../services/rithmic/alertWatch';
import { signPriceAlertWatchRequest } from '../../server/priceAlertWatchKey';
import { RiskGuard } from '../../services/rithmic/riskRules';
import { fileRiskStore } from '../../services/rithmic/riskFileStore';
import { LocalExec, type LocalExecCommand, type LocalExecResult, type LocalExecRoute, type ServerPriceUse, type ReplaceMarkerValue } from '../../services/rithmic/localExec';
import type { ProtectionState, ProtectionStore } from '../../services/rithmic/rithmicProtection';
import { RithmicRequestError, type RithmicSocketLike } from '../../services/rithmic/rithmicPlant';
import { acquireServiceLock, currentBootId, holderAlive, nodeLockFs, parseLock, processAlive, releaseServiceLock } from '../../services/rithmic/serviceLock';
import { historyToOrderFlow, nextGapWindow, verifiedMinutes } from '../../services/rithmic/orderFlowGapFill';
import { historyPauseDeadline, weekendLoginRetryMs } from '../../services/rithmic/cmeBreak';
import { TradeRecorder } from '../../services/rithmic/tradeRecorder';
import { copierDisarmNeedsAlert, isNoiseIncident } from '../../services/rithmic/incidentNoise';
import { acknowledgeRunIncident, beginRun, endRun, exposureDetail, markRunning, parseRunRecord, writeFileDurable, type ServiceRunMode, type ServiceRunRecord } from '../../services/rithmic/serviceState';
import { classifyStartFailure, haltedAdapterAction, holdState, parseCostly, previousRunCrashed, recordCostly, successorBudgetOk } from '../../services/rithmic/serviceRecovery';

const cli = (name: string): string | undefined => { const i = process.argv.indexOf(`--${name}`); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : undefined; };
const SYSTEM = cli('system') ?? 'Rithmic Test';
/**
 * Jen pro čtení: graf a stav účtu, ŽÁDNÉ příkazy. Jiný systém než Rithmic Test jde spustit JEN takto.
 * Pojistky jsou tři a nezávislé: (1) na drátě — odejdou jen výslovně povolené čtecí šablony (services/rithmic/readOnlyGuard.ts),
 * (2) místní služba příkazy mimo Rithmic Test odmítá, (3) stránka je nenabízí.
 */
const READ_ONLY = process.argv.includes('--read-only');
/** Čtení po odmítnutém přihlášení: dál se samo nespouští (launchd KeepAlive by jinak přihlašoval každých 30 s). */
const readHoldFile = join(userInfo().homedir, 'Library', 'Application Support', 'AlphaTrade', 'rithmic', 'read-manual-start-required');
/** Spuštěno launchd úlohou čtení (install-rithmic-read.sh nastaví proměnnou) — ruční `lucid.sh cteni` ne. */
const READ_JOB = READ_ONLY && process.env.RITHMIC_READ_JOB === '1';
/**
 * Stálá obchodní služba pod launchd (install-rithmic-service.sh nastaví proměnnou; fáze 2 v3.1, F). Politika obnovy:
 * odmítnuté přihlášení, zastavený adaptér (vynucené odhlášení, vyčerpané okno) a 3 nepovedené starty v řadě = trvalá
 * blokace do ruční instalace (kód 0, launchd nerestartuje); jinak kód 1 a launchd za 30 s zkusí znovu. Automatika
 * čerpá jen strop služby (400 ze 450 dotazů týdně, 12/20 přihlášení za hodinu) — zbytek zůstává ručnímu zavírání.
 */
const SERVICE_JOB = process.argv.includes('--always-trading') && process.env.RITHMIC_SERVICE_JOB === '1';
const serviceHoldFile = join(userInfo().homedir, 'Library', 'Application Support', 'AlphaTrade', 'rithmic', 'service-manual-start-required');
/** Drahé neúspěchy stálé služby s časem (services/rithmic/serviceRecovery.ts): pády a starty po přihlášení k účtu. */
const serviceFailFile = join(userInfo().homedir, 'Library', 'Application Support', 'AlphaTrade', 'rithmic', 'service-start-failures.json');
/** Značka „probíhá instalace“ (zapisuje a maže jen instalátor): start se jí řídí jako blokací. */
const serviceInstallMark = join(userInfo().homedir, 'Library', 'Application Support', 'AlphaTrade', 'rithmic', 'service-install-in-progress');
/**
 * Platí značka instalace? Jen dokud běží instalátor, který ji zapsal (PID + boot Macu ve značce). Po výpadku proudu
 * uprostřed instalace by jinak služba po restartu nenaběhla, i s otevřenou pozicí (Codex 29. 11., 5. kolo, P1-5).
 */
function installMarkActive(): string | null {
  const content = holdState(() => readFileSync(serviceInstallMark, 'utf8'));
  if (content === null) return null;
  const pid = Number(/PID (\d+)/.exec(content)?.[1]);
  const boot = /boot ([0-9A-Fa-f-]+)/.exec(content)?.[1] ?? null;
  const current = currentBootId();
  if (!Number.isSafeInteger(pid) || pid <= 0) return content; // neznámý tvar = blokace (bezpečná strana)
  if ((boot && current && boot !== current) || !processAlive(pid)) {
    console.log(`[služba] značka instalace patří instalátoru, který už neběží (${content}) — nevšímám si jí`);
    return null;
  }
  return content;
}
/** Ruční blokace úlohy (trvanlivě); selhání zápisu se ohlásí — konec kódem 0 stejně zabrání restartu launchd. */
function holdJob(file: string, reason: string): void {
  try { mkdirSync(dirname(file), { recursive: true }); writeFileDurable(file, `${new Date().toISOString()} ${reason.slice(0, 300)}`); }
  catch (error) { console.error(`[služba] blokaci nejde zapsat (${error instanceof Error ? error.message : String(error)}; ${file}) — končím kódem 0, launchd mě znovu nespustí až do restartu Macu`); }
}
/** Zapíše drahý neúspěch; vrátí důvod trvalé blokace, nebo null. Nejde-li zapsat, blokovat (neznámý počet). */
function noteCostlyFailure(now: number): string | null {
  let raw: unknown = null;
  try { raw = JSON.parse(readFileSync(serviceFailFile, 'utf8')); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') raw = 'unreadable'; }
  const next = recordCostly(raw === 'unreadable' ? 'unreadable' : parseCostly(raw, now), now);
  try { mkdirSync(dirname(serviceFailFile), { recursive: true }); writeFileDurable(serviceFailFile, JSON.stringify(next.state)); }
  catch { return next.hold ?? 'záznam neúspěšných startů nejde uložit'; }
  return next.hold;
}
/** Přihlášení k účtu v tomto procesu už spotřebovalo rozpočet (nepovedený start po něm je „drahý“). */
let accountLoginSpent = false;
/** Rithmic výslovně odmítl přihlášení (identita, oprávnění) — opakování to nespraví a může účet zamknout. */
function loginRefusedByRithmic(error: unknown): boolean {
  return error instanceof RithmicRequestError && error.outcome === 'rejected' && error.templateId === 10;
}
/** Stálá služba: trvalá blokace a konec (nastaví `main` po vytvoření `stop`). */
let requestJobHold: ((reason: string) => void) | null = null;
/** Blokace vzniklá dřív, než existuje `stop` (např. vynucené odhlášení během startu): zapsat HNED, ukončit po startu. */
let pendingJobHold: string | null = null;
function jobHold(reason: string): void {
  if (!SERVICE_JOB) return;
  if (requestJobHold) { requestJobHold(reason); return; }
  holdJob(serviceHoldFile, reason); // trvale hned — další start se nepřihlásí (Codex 29. 11., 4. kolo, P2)
  pendingJobHold = reason;
}
/** Příkazy, které u brokera nic nezapisují (pro posouzení „příkaz před chvílí odešel“ při ukončení). */
/** Zápis konce běhu při chybě v `main()` (nastaví se, jakmile existuje záznam běhu). */
let finishRunOnFailure: ((message: string) => void) | null = null;
/**
 * Obchodování na SKUTEČNÉM systému. Výchozí stav je vypnuto. Zapne ho jen kombinace: tento přepínač + platný
 * souhlas vydaný člověkem v terminálu (scripts/rithmic/grantLiveTrading.ts) pro přesně tento systém, uživatele
 * a jediný účet přihlášení. Souhlas se čte znovu před každým vstupem — smazání nebo vypršení zastaví nové vstupy.
 */
/**
 * Jen zavírání na SKUTEČNÉM systému, bez souhlasu s obchodováním: pro případ, že pozice zůstala otevřená a souhlas
 * vypršel (nebo služba spadla). Vstupy, přikoupení a posun čekajících vstupů služba odmítá; zavření, zrušení
 * vlastních příkazů, částečné zavření a správa SL/TP fungují. I tohle spouští jen člověk u terminálu.
 */
const CLOSE_ONLY = process.argv.includes('--close-only');
/**
 * Stále připravený obchod na skutečném účtu (fáze 2 v3.1, rozhodnutí Filipa 29. 11.): bez souhlasu s platností, bez
 * věty a bez terminálu — spouští launchd. Strop, povinný SL, účet a funkce nese konfigurace od instalátoru
 * (services/rithmic/tradingConfig.ts); nouzové zastavení services/rithmic/tradingHalt.ts. Příkaz odejde jen kliknutím v appce.
 */
const ALWAYS = process.argv.includes('--always-trading');
const LIVE_TRADING = process.argv.includes('--live-trading') || CLOSE_ONLY || ALWAYS;
/**
 * Order flow pro indikátory Bubliny a Volume profil (objem po cenách, velké obchody; u MNQ navíc odběr NQ).
 * Výchozí stav je vypnuto. JEN ZOBRAZENÍ: nic z toho nejde do cen pro příkazy, upozornění ani svíček
 * (services/rithmic/orderFlowFeed.ts). Chyba téhle vrstvy ji jen vypne, služba běží dál.
 */
const ORDER_FLOW = process.argv.includes('--order-flow');
/** Kolik hodin dokončených minutových svíček si stránka po připojení vezme z historie Rithmicu. */
const HISTORY_HOURS = 168;
const GATEWAY = cli('gateway') ?? 'rprotocol-de.rithmic.com';
const APP_NAME = (() => { const i = process.argv.indexOf('--app-name'); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : 'fikr:AlphaTrade'; })();
const gatewayUrl = SYSTEM === 'Rithmic Test' ? 'wss://rituz00100.rithmic.com:443' : `wss://${GATEWAY}:443`;
const KEYCHAIN_SERVICE = cli('keychain') ?? (SYSTEM === 'Rithmic Test' ? 'alphatrade-rithmic-test' : 'alphatrade-rithmic-prop');
const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const requestedContract = arg('contract', 'ESZ6').toUpperCase();
/**
 * Porty podle systému: skutečný účet (Lucid) má stálé místo, kam se připojuje appka na PC (3311) i telefon (3313 přes
 * Tailscale Serve). Rithmic Test běží VEDLE něj na vlastních portech (3321 / 3323) jen pro zkoušky a sadu měření —
 * oba systémy mají jiného uživatele Rithmicu, takže se přihlášení nepřetahují.
 */
const IS_TEST_SYSTEM = SYSTEM === 'Rithmic Test';
const PORT = Number(arg('port', IS_TEST_SYSTEM ? '3321' : '3311'));
const QA_PORT = arg('qa-port', '4185');
/** Port pro spárovaná zařízení (telefon přes Tailscale Serve). Bez `--mobile` se neotevírá. */
const MOBILE_PORT: number | null = process.argv.includes('--mobile') ? Number(arg('mobile-port', IS_TEST_SYSTEM ? '3323' : '3313')) : null;
/**
 * Přihlašovací jméno Tailscale (e-mail účtu), které smí port pro zařízení použít — viz `tailscaleLogin` v bráně.
 * Doporučeno vždy; bez něj port přijme spojení od kohokoli, kdo se k němu v síti Tailscale dostane (a ověřuje jen klíč).
 */
const TAILSCALE_LOGIN: string | null = cli('tailscale-login') ?? null;
/** Původ stránky v nativní appce (Capacitor) a v prohlížeči přes Tailscale; skutečné ověření je klíč zařízení. */
const MOBILE_ORIGINS = new Set(['capacitor://localhost', ...(process.env.RITHMIC_DEV_ORIGINS ?? '').split(',').map((origin) => origin.trim().replace(/\/$/, '')).filter(Boolean)]);
// Další povolené adresy stránky (např. https://<mac>.<tailnet>.ts.net přes Tailscale Serve):
// RITHMIC_DEV_ORIGINS=https://a.ts.net,https://b.ts.net. Proces dál poslouchá jen na 127.0.0.1.
const ALLOWED_ORIGINS = new Set([
  `http://127.0.0.1:${QA_PORT}`, `http://localhost:${QA_PORT}`,
  // Vývojová appka (záložka LIVE) a produkční appka na Vercelu (rozhodnutí Filipa 19. 11. 2026). Přístup dál
  // chce i token z tohoto Macu; náhledy Vercelu (jiné adresy) sem nepatří.
  'http://localhost:3000', 'http://127.0.0.1:3000', 'https://alphatrade-mentor-15.vercel.app',
  ...(process.env.RITHMIC_DEV_ORIGINS ?? '').split(',').map((origin) => origin.trim().replace(/\/$/, '')).filter(Boolean),
]);

function credentials(): { user: string; password: string } {
  const password = execFileSync('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\n$/, '');
  const user = cli('user') ?? process.env.RITHMIC_USER;
  if (!user || !password) throw new Error('Chybí RITHMIC_USER nebo heslo v Klíčence');
  return { user, password };
}

function fileProtectionStore(path: string): ProtectionStore {
  return {
    load: async () => {
      let text: string;
      try {
        text = readFileSync(path, 'utf8');
      } catch (error) {
        // Jen „soubor neexistuje" je první spuštění. Cokoli jiného NENÍ prázdný stav.
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw new Error(`záznam ochrany nejde přečíst (${(error as Error).message})`);
      }
      const parsed = JSON.parse(text) as ProtectionState; // poškozený soubor = chyba, ne „žádné záznamy"
      if (!parsed || !Array.isArray(parsed.brackets) || !Array.isArray(parsed.flattens)) throw new Error('záznam ochrany má neplatný tvar');
      return parsed;
    },
    save: async (state) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(`${path}.tmp`, JSON.stringify(state));
      renameSync(`${path}.tmp`, path);
    },
  };
}

async function main(): Promise<void> {
  let CONTRACT = requestedContract;
  if (LIVE_TRADING && READ_ONLY) throw new Error('--live-trading a --read-only se vylučují');
  if (ALWAYS && (CLOSE_ONLY || process.argv.includes('--live-trading'))) throw new Error('--always-trading se nekombinuje s --live-trading ani --close-only');
  if (LIVE_TRADING && SYSTEM === 'Rithmic Test') throw new Error('--live-trading je jen pro skutečný systém; Rithmic Test ho nepotřebuje');
  if (SYSTEM !== 'Rithmic Test' && !READ_ONLY && !LIVE_TRADING) throw new Error('Jiný systém než Rithmic Test jde spustit jen s --read-only (nebo s --live-trading a platným souhlasem)');
  if (SYSTEM !== 'Rithmic Test' && !/^rprotocol(-[a-z0-9]+)?\.rithmic\.com$/.test(GATEWAY)) throw new Error(`Neznámá brána ${GATEWAY}`);
  // Skutečný účet (obchod i zavírání) jen z jednoho checkoutu: stav ochrany a souhlasu leží vedle skriptu a jiný
  // checkout by měl jiný (prázdný) stav. Dřív než cokoli dalšího — zámek, přihlášení, souhlas (krok 2, 28. 11.).
  { const problem = liveCheckoutProblem({
      system: SYSTEM, readOnly: READ_ONLY, scriptDir: dirname(fileURLToPath(import.meta.url)), home: userInfo().homedir,
      realpath: (path) => realpathSync.native(path), isSymlink: (path) => lstatSync(path).isSymbolicLink(),
    });
    if (problem) throw new Error(problem); }
  // Název aplikace včetně předpony, kterou Rithmic přidělil pro conformance (mail 17. 11. 2026: „fikr:").
  const creds = { ...credentials(), systemName: SYSTEM, appName: APP_NAME, appVersion: '0.1.0' };
  // Jediná instance na systém a uživatele — a to DŘÍV než první přihlášení k Rithmicu. Druhá instance (omylem, nebo
  // správce procesů ve smyčce) by jinak utratila přihlášení a dotaz na účty dřív, než zjistí obsazený port.
  const stateDir = join(userInfo().homedir, 'Library', 'Application Support', 'AlphaTrade', 'rithmic');
  const instanceKey = Buffer.from(JSON.stringify([SYSTEM, creds.user])).toString('base64url');
  const lockFile = join(stateDir, `service-${instanceKey}.lock`);
  /** Kontrakt minulého běhu a poslední pokus o restart kvůli rolování (jen tato služba; nic z něj neautorizuje obchod). */
  const contractFile = join(stateDir, `contract-${instanceKey}-${requestedContract.replace(/[^A-Z0-9]/g, '')}.json`);
  type ContractState = { contract?: unknown; at?: unknown; rollAttempt?: { to?: unknown; at?: unknown } | null };
  const contractStateNow = (): ContractState => {
    try { const raw = JSON.parse(readFileSync(contractFile, 'utf8')); return raw && typeof raw === 'object' ? raw as ContractState : {}; } catch { return {}; }
  };
  const saveContractState = (next: ContractState): boolean => {
    try { mkdirSync(stateDir, { recursive: true }); writeFileDurable(contractFile, JSON.stringify(next)); return true; } // fsync souboru i složky (Codex 15. 12.)
    catch (error) { console.log(`[kontrakt] stav nejde uložit (${error instanceof Error ? error.message : String(error)})`); return false; }
  };
  mkdirSync(stateDir, { recursive: true });
  const bootId = currentBootId();
  // Žije držitel zámku? Zámek z jiného bootu Macu je mrtvý, i když jeho PID mezitím dostal cizí proces.
  const alive = (pid: number): boolean => processAlive(pid);
  const holderOf = () => parseLock(nodeLockFs.read(lockFile));
  const resumeWithTouch = process.argv.includes('--resume-touch-id');
  if (resumeWithTouch && (!LIVE_TRADING || CLOSE_ONLY || ALWAYS || SYSTEM !== 'LucidTrading' || process.platform !== 'darwin')) throw new Error('Obnovení vyžaduje obchodní režim Lucidu na Macu.');
  let startConsent: LiveTradingConsent | null = null;
  if (LIVE_TRADING && !ALWAYS) {
    // Obchodování na skutečném účtu spouští jen člověk u terminálu: po přihlášení opíše větu s číslem účtu.
    // Soubor se souhlasem sám nestačí (zapsat ho umí kterýkoli proces) — je to jen časové omezení a odvolání.
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('--live-trading jde spustit jen z interaktivního terminálu (potvrzuje se opsáním věty)');
    if (CLOSE_ONLY && process.argv.includes('--live-trading')) throw new Error('--close-only a --live-trading se vylučují');
    // Před přihlášením: bez souhlasu pro tento systém a uživatele se služba k účtu vůbec nepřihlásí.
    // (Režim jen pro zavírání souhlas nepotřebuje — nic neotevírá.)
    // (Shoda účtu se ověří po přihlášení, až je účet znám.)
    let early: unknown = null;
    try { early = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'results', 'live-trading-consent.json'), 'utf8')); } catch { /* chybí → hláška níže */ }
    const account = early && typeof early === 'object' && typeof (early as { account?: unknown }).account === 'string' ? (early as { account: string }).account : '';
    // Účty přihlášení ještě nejsou známé: ověří se proti seznamu ze souhlasu (verze 3 = víc účtů pro kopírku).
    const listed = liveConsentAccounts(early);
    const problem = liveTradingConsentProblem(early, { system: SYSTEM, user: creds.user, accounts: listed.length > 0 ? listed : [account], now: Date.now() });
    if (problem && !CLOSE_ONLY) throw new Error(`Obchodování na skutečném účtu není povolené: ${problem}`);
    if (!CLOSE_ONLY) startConsent = early as LiveTradingConsent; // prošel kontrolou (strop kusů i povinnost SL jsou ověřené)
  }
  if (resumeWithTouch) {
    const account = startConsent!.account;
    if (cli('resume-account') !== account) {
      throw new Error('Obnovení po ověření uživatele vyžaduje souhlas pro zvolený účet Lucidu na Macu.');
    }
    const message = `Obnovit obchodování AlphaTrade na ${SYSTEM}, účet ${account}, strop ${startConsent!.maxQuantity}, SL ${startConsent!.requireStop ? 'povinný' : 'nepovinný'}, do ${new Date(startConsent!.expiresAt).toLocaleTimeString('cs-CZ')}.`;
    const helper = fileURLToPath(new URL('./confirmResume.swift', import.meta.url));
    const temp = mkdtempSync(join(tmpdir(), 'alphatrade-touch-'));
    const binary = join(temp, 'AlphaTrade');
    const run = promisify(execFile);
    let stage = 'Příprava systémového ověření';
    try {
      console.log(stage + '…');
      await run('/usr/bin/swiftc', ['-module-cache-path', join(temp, 'modules'), helper, '-o', binary], { timeout: 120_000 });
      stage = 'Potvrď obnovení v systémovém dialogu Macu';
      console.log(stage + '…');
      await run(binary, [message], { timeout: 90_000 });
    } catch (error) {
      const failure = error as { stderr?: string; code?: string | number; killed?: boolean };
      const detail = failure.stderr?.trim() || (failure.killed ? 'Vypršel čas pro dokončení.' : String(failure.code ?? 'Neznámá chyba.'));
      throw new Error(stage + ' — ' + detail);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
  let heldBy: number | null = null;
  { const holder = holderOf(); heldBy = holder && holderAlive(holder, bootId, alive) ? holder.pid : null; }
  const grantUnchanged = () => {
    if (ALWAYS) return true; // stále připravený obchod nemá souhlas (předání váže verze 2 — část G)
    try {
      const current = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'results', 'live-trading-consent.json'), 'utf8'));
      return !!startConsent && JSON.stringify(current) === JSON.stringify(startConsent) && Date.now() < startConsent.expiresAt;
    } catch { return false; }
  };
  if (resumeWithTouch && !grantUnchanged()) throw new Error('Souhlas po potvrzení už neplatí.');
  if (resumeWithTouch && heldBy !== null && alive(heldBy)) {
    const token = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'results', 'dev-token'), 'utf8').trim();
    const outcome = await requestLucidHandoff(PORT, token, startConsent!.account, heldBy, startConsent!.grantedAt);
    if (outcome === 'legacy') console.log('Původní verze předání neumí. Až bude účet flat bez příkazů, ukonči starou službu v jejím terminálu Ctrl+C. Tady počkám dvě minuty.');
    const deadline = Date.now() + (outcome === 'legacy' ? 120_000 : 5_000);
    while (alive(heldBy) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
    if (alive(heldBy) || !grantUnchanged()) throw new Error('Původní relace ještě běží nebo souhlas vypršel.');
    heldBy = null; // Original instance removes its own lock. Never unlink a successor's lock.
  }
  // Zámek: kernelový (O_EXLOCK na otevřeném deskriptoru po celý běh) — dva držitelé nejsou možní a smrt procesu
  // ho uvolní sama. Obsah souboru (PID + boot) je jen informace pro čtenáře (services/rithmic/serviceLock.ts).
  const lock = acquireServiceLock(nodeLockFs, lockFile, { pid: process.pid, boot: bootId }, alive);
  if (lock.ok === false) {
    const who = lock.heldBy === 'unknown' ? 'proces bez zapsaného PID' : `proces ${lock.heldBy.pid}`;
    // Kernelový zámek drží živý proces (služba nebo stahování historie) — soubor nemazat, jen ten proces ukončit.
    throw new Error(lock.reason === 'kernel'
      ? `služba nebo stahování historie pro ${SYSTEM} právě běží (${who}) — druhou nespouštím. Ukonči ji (lucid.sh / launchctl); soubor zámku NEMAŽ.`
      : `zámek starší verze ukazuje na živý ${who} — druhou nespouštím. Ověř: ps -p <pid> -o command; je-li to stará služba nebo stahovač, ukonči ho. Až když to služba není, smaž ${lockFile}.`);
  }
  if (lock.tookOver) console.log(`[zámek] převzat po procesu ${lock.tookOver.pid}${lock.tookOver.boot && lock.tookOver.boot !== bootId ? ' z předchozího spuštění Macu' : ''}, který už neběží`);
  { const lockFd = lock.fd; process.on('exit', () => { try { releaseServiceLock(nodeLockFs, lockFile, lockFd, process.pid); } catch { /* zavře se s procesem */ } }); }
  // Čtení jako launchd úloha (install-rithmic-read.sh, KeepAlive jen po chybě): nespouštět se, když lucid.sh
  // drží místo pro obchodní službu, ani po odmítnutém přihlášení, dokud to člověk ručně neodblokuje.
  if (SERVICE_JOB) {
    // Nečitelná blokace (EACCES…) = blokace — nepřihlašovat se při neověřitelném stavu (Codex 29. 11., 3. kolo, P2).
    // Značka probíhající instalace je oddělená od blokace (instalátor maže jen svou — Codex 29. 11., 4. kolo, P2).
    const reason = holdState(() => readFileSync(serviceHoldFile, 'utf8')) ?? installMarkActive();
    if (reason !== null) {
      console.log(`[služba] čeká na ruční spuštění (${reason}) — znovu: scripts/rithmic/install-rithmic-service.sh`);
      process.exit(0);
    }
  }
  if (READ_JOB) {
    const lucidMark = join(stateDir, 'read-paused-by-lucid');
    try {
      const pid = Number(readFileSync(lucidMark, 'utf8').trim());
      if (Number.isInteger(pid) && pid > 0 && alive(pid)) { console.log(`[čtení] místo drží lucid.sh (${pid}) — nespouštím se`); process.exit(0); }
    } catch { /* značka není */ }
    try {
      const reason = readFileSync(readHoldFile, 'utf8').trim();
      console.log(`[čtení] po odmítnutém přihlášení čeká na ruční spuštění (${reason}) — znovu: scripts/rithmic/install-rithmic-read.sh`);
      process.exit(0);
    } catch { /* bez blokace */ }
  }
  // Trvalý záznam běhu (fáze 2-0): start pozná, že předchozí obchodní běh skončil pádem nebo s otevřeným rizikem,
  // a takový incident drží do potvrzení na Macu (INV-DEFAULT-03). Až po zámku a po výstupech úlohy čtení.
  const runMode: ServiceRunMode = READ_ONLY ? 'read' : !LIVE_TRADING ? 'test' : CLOSE_ONLY ? 'close' : 'trade';
  // Stále připravený obchod: konfigurace od instalátoru a nouzové zastavení (obojí v Application Support, ne v checkoutu).
  const tradingConfigFile = join(stateDir, `trading-${instanceKey}.json`);
  const haltFile = join(stateDir, `trading-halt-${instanceKey}.json`);
  const readTradingConfigNow = (): TradingConfigResult => {
    let raw: unknown = null;
    try { raw = JSON.parse(readFileSync(tradingConfigFile, 'utf8')); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') raw = { version: -1 }; }
    return parseTradingConfig(raw, { system: SYSTEM, user: creds.user });
  };
  // Konfigurace se čte jednou při startu (změna = nová instalace a řízené předání); zastavení při každé kontrole.
  const tradingConfig: TradingConfigResult | null = ALWAYS ? readTradingConfigNow() : null;
  if (tradingConfig && tradingConfig.ok === false) console.error(`[obchod] ${tradingConfig.problem} — nové vstupy stojí, čtení, zavírání a správa ochrany jdou`);
  // Jen nainstalovaná verze (E): zjistí se jednou při startu (kód běžícího procesu se nemění).
  const codeProblem: string | null = (() => {
    if (!ALWAYS || !tradingConfig?.ok) return null;
    const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    const git = (args: string[]): string | null => { try { return execFileSync('/usr/bin/git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }); } catch { return null; } };
    return installedCodeProblem({ head: git(['rev-parse', 'HEAD'])?.trim() ?? null, dirty: git(['--no-optional-locks', 'status', '--porcelain', '--untracked-files=normal']), installedCommit: tradingConfig.config.installedCommit });
  })();
  if (codeProblem) console.error(`[obchod] ${codeProblem} — nové vstupy stojí`);
  const runFile = join(stateDir, `run-${instanceKey}.json`);
  const runId = randomBytes(8).toString('hex');
  let runRecord: ServiceRunRecord | null = null;
  // Trvanlivě (fsync souboru i složky): po výpadku proudu nesmí přežít starší stav (Codex 28. 11., bod 5).
  /** Uložil se poslední stav záznamu na disk? (selhání u zavírání/čtení jen varuje — před povolením zápisů se zkusí znovu) */
  let runSaved = false;
  /** Uložil se někdy záznam TOHOTO běhu? Do té doby na disku leží předchozí běh (jen ten smí konec přepsat). */
  let runEverSaved = false;
  const saveRun = (next: ServiceRunRecord): void => {
    runSaved = false;
    writeFileDurable(runFile, JSON.stringify(next));
    runRecord = next;
    runSaved = true;
    runEverSaved = true;
  };
  /** Od chvíle, kdy služba přijímá příkazy a spustila automatiku: konec bez posouzení = riziko. Do té doby = nepovedený start. */
  let acceptingWrites = false;
  /**
   * Čas posledního zápisového rámce, který opravdu odešel k Rithmicu (výsledek může být ještě na cestě) — pro posouzení
   * ukončení. Měří se na drátě podle šablony, ne podle výsledku příkazu: `already-flat` nic neodeslal a výměna vstupu
   * se `sent: false` mohla starý vstup zrušit (Codex 28. 11., bod 11). Deklarace před obsluhou signálů (TDZ).
   */
  let lastWriteAt: number | null = null;
  /** Běh, který byl na disku při startu (jen jemu smí konec přepsat záznam, když se vlastní start neuložil). */
  let previousRunId: string | null = null;
  {
    let previous: ServiceRunRecord | 'invalid' | null = null;
    try { previous = parseRunRecord(JSON.parse(readFileSync(runFile, 'utf8'))); }
    catch (error) { previous = (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'invalid'; }
    // Zavírání se zapisuje rovnou jako `running` (jeden zápis): kdyby po uloženém `starting` selhal druhý zápis,
    // pád se zavíráním otevřené pozice by příští start považoval za nepovedený start (Codex 28. 11., bod 4).
    previousRunId = previous && previous !== 'invalid' ? previous.lastRun?.runId ?? null : null;
    // Pád procesu (záznam bez konce) je drahý neúspěch: počítá se do blokace i když další start projde
    // (critic 29. 11., P2-1 — dřív úspěšný start počítadlo vynuloval a smyčka pádů běžela až do vyčerpání rezervy).
    if (SERVICE_JOB && previous && previous !== 'invalid' && previousRunCrashed(previous.lastRun?.state)) {
      const hold = noteCostlyFailure(Date.now());
      if (hold) {
        holdJob(serviceHoldFile, `${hold} (poslední: ${previous.lastRun?.state === 'running' ? 'pád za běhu' : 'pád při startu'})`);
        console.error(`[služba] ${hold} — dál se sama nespouští; po kontrole: scripts/rithmic/install-rithmic-service.sh`);
        process.exit(0);
      }
    }
    const next = beginRun(previous, { runId, pid: process.pid, mode: runMode, startedAt: Date.now() }, Date.now(), runMode === 'close' ? 'running' : 'starting');
    try { saveRun(next); }
    catch (error) {
      // Obchod bez záznamu nespouštět (jeho pád by nikdo nepoznal). Zavírání a čtení riziko nepřidávají → jen varovat.
      if (runMode === 'trade') throw new Error(`záznam běhu nejde uložit (${(error as Error).message}; ${runFile}) — obchod nespouštím`);
      console.error(`[běh] POZOR: záznam běhu nejde uložit (${(error as Error).message}) — pád tohoto běhu příští start nepozná`);
      runRecord = next; // incident z minula se aspoň ukáže v tomto běhu
    }
    if (runRecord?.openIncident) console.log(`[běh] NEPOTVRZENÝ INCIDENT: ${runRecord.openIncident.message}${runRecord.openIncident.count > 1 ? ` (${runRecord.openIncident.count}× v řadě)` : ''}`);
  }
  /** Zápis konce běhu (synchronně, jako první krok ukončení). Selhání = záznam zůstane `running` → příště incident. */
  const finishRun = (outcome: Parameters<typeof endRun>[2]): void => {
    if (!runRecord) return;
    try {
      // Vlastník záznamu na disku (Codex 28. 11., 3. kolo, P2-2): přepsat smí jen vlastní běh, nebo — když se vlastní
      // start neuložil — přesně ten záznam, který start přečetl. Nečitelný / poškozený záznam: zapsat jen rizikový
      // konec (čistý by smazal důkaz, ze kterého by příští start založil incident).
      let onDisk: ServiceRunRecord | 'invalid' | 'missing' = 'missing';
      try { onDisk = parseRunRecord(JSON.parse(readFileSync(runFile, 'utf8'))); }
      catch (error) { onDisk = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'invalid'; }
      const end = endRun(runRecord, runId, outcome, Date.now());
      const ownerRunId = onDisk === 'missing' || onDisk === 'invalid' ? null : onDisk.lastRun?.runId ?? null;
      const mayWrite = onDisk === 'missing' ? true
        : onDisk === 'invalid' ? end.lastRun?.state === 'ended-exposed'
        : ownerRunId === runId || (!runEverSaved && ownerRunId === previousRunId);
      if (!mayWrite) { console.error('[běh] záznam běhu na disku patří jinému běhu nebo je nečitelný — konec nezapisuji'); return; }
      saveRun(end);
    } catch { /* bezpečná strana: zůstane running */ }
  };
  // Nepovedený start jen bez jediného zápisového rámce na drátě (pojistka, kdyby něco odešlo před povolením zápisů).
  finishRunOnFailure = (message) => finishRun(acceptingWrites || lastWriteAt !== null
    ? { exposed: true, detail: `služba skončila chybou: ${message.slice(0, 200)}` }
    : { exposed: false, startFailed: true, detail: `start selhal: ${message.slice(0, 200)}` });
  // Ukončení během startu (Ctrl+C, zavřený terminál, launchd): ještě žádný příkaz ani automatika → konec startu.
  // Po spuštění obsluhu převezme řádné ukončení `stop()` (níže).
  let onSignal: (signal: NodeJS.Signals) => void = (signal) => {
    // Pojistka: kdyby mezi povolením zápisů a převzetím obsluhy přibyl `await`, konec v běhu se nesmí zapsat jako čistý.
    finishRun(acceptingWrites || lastWriteAt !== null ? { exposed: true, detail: `ukončeno (${signal}) dřív, než šlo posoudit stav` } : { exposed: false, startFailed: true, detail: `ukončeno při startu (${signal})` });
    process.exit(130);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => onSignal(signal));
  // Zavřený terminál: zápis do něj nesmí shodit ukončení (EIO/EPIPE).
  process.stdout.on('error', () => undefined);
  process.stderr.on('error', () => undefined);
  // Mac nesmí usnout z nečinnosti, dokud služba běží: 27. 11. MacBook na baterii pětkrát usnul a ceny, upozornění
  // i stav pozice stály. `caffeinate -i -w <pid>` drží zákaz jen po dobu života tohoto procesu (skončí s ním sám).
  // Zavřené víko Mac uspí i tak. Selhání nic neblokuje — služba jen ohlásí, že uspání nehlídá.
  if (process.platform === 'darwin') {
    try {
      const keepAwake = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
      keepAwake.on('error', (error) => console.log(`[mac] zákaz uspání nejde zapnout (${error.message}) — při nečinnosti může Mac usnout`));
      keepAwake.unref();
      console.log('[mac] uspání z nečinnosti zablokováno, dokud služba běží (zavřené víko Mac uspí)');
    } catch (error) { console.log(`[mac] zákaz uspání nejde zapnout (${(error as Error).message})`); }
  }
  const socketFactory = (url: string): RithmicSocketLike => {
    const raw = new WebSocket(url, { perMessageDeflate: false });
    // Pojistka: chyba spojení k Rithmicu nikdy nesmí shodit proces (o výpadku rozhoduje obnova spojení výš).
    raw.on('error', () => undefined);
    const socket = raw as unknown as RithmicSocketLike;
    if (!READ_ONLY) {
      const sendRaw = socket.send.bind(socket);
      // Nerozluštitelný rámec se počítá jako zápis (bezpečná strana).
      socket.send = (data: Uint8Array) => { if (readOnlyViolation(data) !== null) lastWriteAt = performance.now(); sendRaw(data); };
      return socket;
    }
    // Pojistka na drátě: v režimu jen pro čtení se zápisový rámec nikdy neodešle, ať ho pošle kdokoli.
    const rawSend = socket.send.bind(socket);
    socket.send = (data: Uint8Array) => {
      const blockedTemplate = readOnlyViolation(data);
      if (blockedTemplate !== null) {
        console.log(`[jen čtení] ZABLOKOVÁN rámec ${blockedTemplate} — nic neodešlo`);
        throw new Error(`režim jen pro čtení: šablona ${blockedTemplate} se neodesílá`);
      }
      rawSend(data);
    };
    return socket;
  };

  // Čísla účtů TRVALE (29. 11. 2026, kopírka): záznam ochrany a zavírání je podle čísla účtu — s víc účty na
  // přihlášení by jiné pořadí po restartu dalo starému číslu jiný účet (oponentura Codex 10). Soubor pro každý systém.
  // Rozsah stejný jako záznam ochrany (systém) — čísla a ochrana musí patřit k sobě (Codex).
  const registryFile = join(dirname(fileURLToPath(import.meta.url)), 'results', `account-registry-${SYSTEM.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.json`);
  let entries: RithmicAccountRegistryEntry[] = [];
  let revision = 0;
  let registryWasMissing = false;
  try {
    const saved = JSON.parse(readFileSync(registryFile, 'utf8')) as { entries: RithmicAccountRegistryEntry[]; revision: number };
    entries = saved.entries;
    revision = saved.revision;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`Tabulka čísel účtů (${registryFile}) nejde přečíst — nic se nehádá: ${(error as Error).message}`);
    registryWasMissing = true;
  }
  // Přechod ze staré verze (čísla jen v paměti) se starým záznamem ochrany: čísla se na disk zapíšou AŽ po ověření,
  // že přihlášení má jediný účet (pak číslování odpovídá staré verzi). Jinak se nic neuloží a služba skončí (Codex).
  let protectionRecords = 0;
  try {
    const saved = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'results', SYSTEM === 'Rithmic Test' ? 'dev-protection.json' : `dev-protection-${SYSTEM.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.json`), 'utf8')) as { brackets?: unknown[]; flattens?: unknown[] };
    protectionRecords = (saved.brackets?.length ?? 0) + (saved.flattens?.length ?? 0);
  } catch { /* žádný záznam */ }
  let registryHeld = registryWasMissing && protectionRecords > 0;
  const writeRegistry = (next: RithmicAccountRegistryEntry[], nextRevision: number) => {
    mkdirSync(dirname(registryFile), { recursive: true });
    writeFileSync(`${registryFile}.tmp`, JSON.stringify({ entries: next, revision: nextRevision }), { mode: 0o600 });
    renameSync(`${registryFile}.tmp`, registryFile);
  };
  const registry = new RithmicAccountRegistry({
    load: async () => ({ entries: entries.map((e) => ({ ...e })), revision }),
    save: async (next, expected) => {
      if (expected !== revision) throw new Error('revision conflict');
      if (!registryHeld) writeRegistry(next, revision + 1);
      entries = next.map((e) => ({ ...e }));
      revision += 1;
    },
  });
  await registry.load();

  const results = join(dirname(fileURLToPath(import.meta.url)), 'results');
  const protectionFile = join(results, SYSTEM === 'Rithmic Test' ? 'dev-protection.json' : `dev-protection-${SYSTEM.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.json`);
  // Odkaz na službu se doplní hned po vytvoření adaptéru; incidenty do té doby nevznikají.
  let exec: LocalExec | null = null;
  // Kopírka (29. 11. 2026, docs/reviews/rithmic-copier-design-20261129.md): followeři na STEJNÉM přihlášení, každý
  // s vlastní instancí LocalExec (vlastní kniha, ochrana, značka výměny). Bez followerů kopírka neběží.
  const followerExecs = new Map<string, LocalExec>();
  let copier: RithmicCopier | null = null;
  /** Záznam obchodů pro deník (jen pozoruje); null = neběží. */
  let tradeRecorder: TradeRecorder | null = null;
  let copierKick: (() => void) | null = null;
  /** Rozběhnuté samostatné příkazy po účtech (brána ARM, §26 bod 6). */
  const soloActive = new Map<string, number>();
  /** Číslo účtu grafu (leader kopírky); bez kopírky první účet přihlášení. */
  // Pevně daný účet grafu, který přihlášení nevidí → neznámý (-1), nikdy jiný účet pod jeho jménem (Codex).
  const chartId = (): number => (exec ? exec.ownAccountId() ?? (exec.pinned() ? -1 : broker.accountIds()[0]) : broker.accountIds()[0]) as number;
  let budgetWarned = false;
  let accountSignalCount = 0;
  /** Háček pro nové účty přihlášení (nastaví se po vytvoření instancí; do té doby nic). */
  let onAccountsHook: ((names: readonly string[]) => void) | null = null;
  // Mimo worktree: služba spuštěná z jiného checkoutu musí počítat do TÉHOŽ rozpočtu.
  /** Oznámení změny účtu od Rithmicu po účtech (čas posledního) — limity čte jen účet, kterého se týká (§27 bod 10). */
  const accountSignals = new Map<string, number>();
  const budgetFile = join(userInfo().homedir, 'Library', 'Application Support', 'AlphaTrade', 'rithmic', 'rms-query-budget-' + Buffer.from(JSON.stringify([SYSTEM, creds.user])).toString('base64url') + '.json');
  /**
   * Týdenní strop TOHOTO běhu. Čtení i stálá služba (běží pořád) mají nižší strop než ruční režim — rozdíl patří ručnímu
   * zavírání (`lucid.sh zavirani` po zastavení služby). Stálá služba obsluhuje všechny účty a kopírku, proto má víc
   * než čtení (3. 12. 2026: se stropem čtení došel rozpočet ve středu a kopírka nešla zapnout).
   */
  const weeklyCap = READ_ONLY ? RMS_READ_ONLY_WEEKLY_CAP : SERVICE_JOB ? RMS_SERVICE_WEEKLY_CAP : RMS_QUERY_WEEKLY_CAP;
  /** Rezervy, jejichž vyčerpání už log ohlásil (každá zvlášť; uvolní je až úspěšné čtení se stejnou nebo vyšší rezervou). */
  const reserveWarned = new Set<number>();
  let budgetWriteWarned = false;
  /**
   * Historie po týdnech a druzích + ukazatel pro appku (5. 12. 2026) — jen zobrazení a log. Selhání historie nic
   * neblokuje: rozpočet výše je jediný zdroj pravdy o tom, zda číst.
   */
  const budgetHistoryFile = budgetFile.replace(/\.json$/, '-history.json');
  const readJson = (file: string): unknown => {
    try { return JSON.parse(readFileSync(file, 'utf8')); }
    catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : 'unreadable'; }
  };
  // Čtení limitů ostatních účtů se zastaví o rezervu dřív (OTHER_ACCOUNTS_RESERVE, definovaná níž; volá se až za běhu).
  const budgetViewNow = (): RmsBudgetView => ({ ...rmsBudgetView(readJson(budgetFile), readJson(budgetHistoryFile), Date.now(), weeklyCap), otherAccountsStopAt: weeklyCap - OTHER_ACCOUNTS_RESERVE });
  let budgetListener: (() => void) | null = null;
  const noteBudgetSpend = (kind: RmsSpendKind): void => {
    try {
      const next = recordRmsSpend(readJson(budgetHistoryFile), Date.now(), kind);
      writeFileSync(`${budgetHistoryFile}.tmp`, JSON.stringify(next), { mode: 0o600 });
      renameSync(`${budgetHistoryFile}.tmp`, budgetHistoryFile);
      const week = next[next.length - 1];
      if (week && week.total % 25 === 0) console.log(`[limity] Rozpočet dotazů RMS tento týden: ${week.total} (přihlášení ${week.login}, limity ${week.limits}, účty ${week.accounts}); strop ${weeklyCap}`);
      budgetListener?.();
    } catch { /* jen zobrazení — nikdy nesmí shodit dotaz */ }
  };
  /** Zapíše jeden dotaz do trvalého rozpočtu; false = strop vyčerpán nebo stav nejde uložit (pak se nečte). */
  const spendBudget = (kind: RmsSpendKind, reserve = 0): boolean => {
    let stored: unknown = undefined;
    try { stored = JSON.parse(readFileSync(budgetFile, 'utf8')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') stored = 'unreadable'; }
    // `reserve` = čtení limitů a „Načíst účty“ nechají spodek stropu pro přihlášení (a čtení ostatních účtů i pro
    // výchozí účet, §27 bod 10).
    const spent = spendRmsQuery(stored, Date.now(), weeklyCap - reserve);
    if (!spent.allowed) {
      if (reserve > 0) {
        // Dřív mlčelo: 3. 12. 2026 kopírka nešla zapnout a v logu nebylo proč.
        if (!reserveWarned.has(reserve)) console.error(`[limity] Rozpočet dotazů pro čtení limitů je vyčerpán (strop ${weeklyCap} týdně, rezerva ${reserve} pro přihlášení; nebo záznam ${budgetFile} nejde přečíst) — limity účtů se nečtou; účet bez čerstvých limitů nové vstupy odmítne a kopírku s ním nejde zapnout.`);
        reserveWarned.add(reserve);
        return false;
      }
      if (!budgetWarned) console.error(`[limity] Týdenní strop ${weeklyCap} dotazů na účty a limity u Rithmicu je vyčerpán (nebo jeho záznam ${budgetFile} nejde přečíst) — limity se už nečtou a služba se po výpadku sama nepřihlásí; nové vstupy odmítne, až limity zestárnou.`);
      budgetWarned = true;
      return false;
    }
    try {
      mkdirSync(dirname(budgetFile), { recursive: true });
      writeFileSync(`${budgetFile}.tmp`, JSON.stringify(spent.state), { mode: 0o600 });
      renameSync(`${budgetFile}.tmp`, budgetFile);
    } catch (error) {
      if (!budgetWriteWarned) console.error(`[limity] Rozpočet dotazů nejde uložit (${error instanceof Error ? error.message : String(error)}; ${budgetFile}) — bez záznamu se limity nečtou ani se služba nepřihlašuje.`);
      budgetWriteWarned = true;
      return false;
    }
    // Další vyčerpání (služba běží týdny) se ohlásí znovu — ale úspěch s nižší rezervou (přihlášení, výchozí účet)
    // neodjistí hlášku pro vyšší rezervu, která vyčerpaná zůstává.
    budgetWarned = false; budgetWriteWarned = false;
    for (const warned of reserveWarned) if (warned <= reserve) reserveWarned.delete(warned);
    noteBudgetSpend(kind);
    return true;
  };
  // Každé přihlášení k příkazům posílá dotaz na seznam účtů: hodinový strop proti kmitajícímu spojení + týdenní rozpočet.
  // Hodinové okno je TRVALÉ: restart služby (i opakovaný, ve smyčce) ho nenuluje.
  const loginWindowFile = join(dirname(budgetFile), `login-window-${instanceKey}.json`);
  let recentLogins: number[] = [];
  try {
    const stored: unknown = JSON.parse(readFileSync(loginWindowFile, 'utf8'));
    // Nečitelný záznam = jako by bylo okno plné (neznámý počet přihlášení → nepřihlašovat naslepo).
    // Značky z budoucnosti (posun hodin) se zahodí — jinak by okno blokovalo přihlášení natrvalo.
    recentLogins = Array.isArray(stored) && stored.every((at) => Number.isFinite(at)) ? (stored as number[]).filter((at) => at <= Date.now()) : Array.from({ length: RMS_LOGINS_PER_HOUR_CAP }, () => Date.now());
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') recentLogins = Array.from({ length: RMS_LOGINS_PER_HOUR_CAP }, () => Date.now()); }
  /** Projde teď přihlášení k účtu (bez utracení)? null = ano, jinak důvod. */
  const accountLoginPrecheck = (): string | null => {
    const now = Date.now();
    const loginCap = READ_ONLY || SERVICE_JOB ? RMS_READ_ONLY_LOGINS_PER_HOUR_CAP : RMS_LOGINS_PER_HOUR_CAP;
    if (!rmsLoginAllowed(recentLogins, now, loginCap).allowed) return `okno přihlášení k účtu (${loginCap}/h) je plné`;
    let stored: unknown = undefined;
    try { stored = JSON.parse(readFileSync(budgetFile, 'utf8')); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') stored = 'unreadable'; }
    if (!spendRmsQuery(stored, now, weeklyCap).allowed) return 'týdenní rozpočet dotazů je vyčerpaný (nebo nečitelný)';
    return null;
  };
  /** Poslední odmítnutí přihlášení k účtu bylo kvůli rozpočtu / oknu (samo se uvolní), ne kvůli stavu. */
  let budgetRefused = false;
  const loginAllowed = (): boolean => {
    budgetRefused = false;
    const loginCap = READ_ONLY || SERVICE_JOB ? RMS_READ_ONLY_LOGINS_PER_HOUR_CAP : RMS_LOGINS_PER_HOUR_CAP;
    const hourly = rmsLoginAllowed(recentLogins, Date.now(), loginCap);
    recentLogins = hourly.recent;
    try { writeFileSync(`${loginWindowFile}.tmp`, JSON.stringify(recentLogins), { mode: 0o600 }); renameSync(`${loginWindowFile}.tmp`, loginWindowFile); }
    catch (error) { console.error(`[limity] Počet přihlášení nejde uložit (${error instanceof Error ? error.message : String(error)}; ${loginWindowFile}) — bez záznamu se k Rithmicu nepřihlašuji.`); return false; }
    if (!hourly.allowed) { budgetRefused = true; console.error(`[limity] Víc než ${loginCap} přihlášení k Rithmicu za hodinu — adaptér se zastaví.`); return false; }
    if (!spendBudget('login')) { budgetRefused = true; return false; }
    accountLoginSpent = true;
    return true;
  };
  /**
   * Přihlášení spojení pro ceny a historii má VLASTNÍ trvalé hodinové okno (24/h; dotaz na účty neposílá, týdenní
   * rozpočet ani okno přihlášení k účtu nečerpá — obnovy po uspání Macu by ho jinak vyjedly). Dřív se nepočítalo
   * vůbec: 28. 11. večer Rithmic nepotvrzoval kontrakt, služba čtení skončila chybou a launchd ji každých 30 s
   * spouštěl znovu — každý start dvě nová přihlášení, až Rithmic přihlášení odmítl. Restart ve smyčce okno nenuluje.
   */
  const PLANT_LOGINS_PER_HOUR = 24;
  const plantWindowFile = join(dirname(budgetFile), `login-window-plants-${instanceKey}.json`);
  let plantLogins: number[] = [];
  try {
    const stored: unknown = JSON.parse(readFileSync(plantWindowFile, 'utf8'));
    plantLogins = Array.isArray(stored) && stored.every((at) => Number.isFinite(at)) ? (stored as number[]).filter((at) => at <= Date.now()) : Array.from({ length: PLANT_LOGINS_PER_HOUR }, () => Date.now());
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') plantLogins = Array.from({ length: PLANT_LOGINS_PER_HOUR }, () => Date.now()); }
  const plantLoginAllowed = (plant: 'ticker' | 'history'): boolean => {
    const hourly = rmsLoginAllowed(plantLogins, Date.now(), PLANT_LOGINS_PER_HOUR);
    plantLogins = hourly.recent;
    try { mkdirSync(dirname(plantWindowFile), { recursive: true }); writeFileSync(`${plantWindowFile}.tmp`, JSON.stringify(plantLogins), { mode: 0o600 }); renameSync(`${plantWindowFile}.tmp`, plantWindowFile); }
    catch (error) { console.error(`[limity] Počet přihlášení nejde uložit (${error instanceof Error ? error.message : String(error)}) — spojení ${plant} nepřihlašuji.`); return false; }
    if (!hourly.allowed) { console.error(`[limity] Víc než ${PLANT_LOGINS_PER_HOUR} přihlášení cen a historie za hodinu — spojení ${plant} teď nepřihlašuji.`); return false; }
    return true;
  };
  // Diagnostika: každá notifikace příkazu do souboru na den (results/orders-<systém>-<den>.jsonl). Nic neřídí.
  const orderJournal = createOrderJournal(results, SYSTEM.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase());
  console.log(`[záznam] Notifikace příkazů se zapisují do ${orderJournal.file()}`);
  // Nainstalovaný účet nezávisle na platnosti konfigurace: čte se jednou při startu (změna = nová instalace).
  // Platí pro KAŽDÝ režim na skutečném účtu (i lucid.sh zavirani / obchod): po obnově spojení s jiným účtem nic
  // nezapisovat (Codex 29. 11., 4. kolo, P1-4). Bez stálé služby je zdrojem jen lucid.env.
  const installedAccountRaw = LIVE_TRADING && !IS_TEST_SYSTEM ? (() => {
    let raw: unknown = null;
    if (ALWAYS) { try { raw = JSON.parse(readFileSync(tradingConfigFile, 'utf8')); } catch { raw = null; } }
    let envAccount: string | null | { ambiguous: true } = null;
    let envFollowers: string | null = null;
    try {
      const content = readFileSync(join(results, 'lucid.env'), 'utf8');
      envAccount = parseLucidEnv(content).ok ? envValue(content, 'LUCID_ACCOUNT') : { ambiguous: true };
      // Followeři kopírky (1. 12. 2026): stejný přísný zdroj; chybí = jen z konfigurace.
      envFollowers = parseLucidEnv(content).ok ? envValue(content, 'LUCID_FOLLOWERS') : null;
    } catch { envAccount = null; }
    // Stálá služba: followery určuje konfigurace (instalátor), lucid.env je smí jen potvrdit (critic 1. 12., nález 4).
    return installedAccountOf(raw, envAccount, envFollowers, ALWAYS);
  })() : null;
  if (installedAccountRaw && 'problem' in installedAccountRaw) console.error(`[obchod] ${installedAccountRaw.problem} — z appky se nic neodesílá (ani zavření)`);
  const installedRawOk = installedAccountRaw && !('problem' in installedAccountRaw) ? installedAccountRaw : null;
  /** Všechny účty přihlášení obchodovatelné samostatně (§26/§27) — jen stálá služba s platnou instalací `allAccounts`. */
  const ALL_ACCOUNTS = ALWAYS && LIVE_TRADING && !IS_TEST_SYSTEM && !READ_ONLY && installedRawOk?.allAccounts === true;
  // Točení účtů (8. 12. 2026, rozhodnutí Filipa): seznam účtů z posledního přihlášení se ukládá; když v něm nainstalovaný
  // výchozí účet chybí (propka ho odebrala), vybere náhradu `resolveDefaultAccount`. Skupiny ani
  // riziko se nemění — jen kotva výchozího účtu. Bez seznamu nebo bez náhrady beze změny (služba stojí jako dřív).
  const knownAccountsFile = join(stateDir, `known-accounts-${instanceKey}.json`);
  const copierStateFile = join(dirname(fileURLToPath(import.meta.url)), 'results', `copier-${SYSTEM.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.json`);
  const readJsonFile = (file: string): unknown => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
  // Účet vybraný v appce a účty ze záznamu obchodů (1. 1. 2027): použijí se, jen když výchozí účet v přihlášení chybí.
  const chosenAccountFile = join(stateDir, `default-account-${instanceKey}.json`);
  const defaultSources = () => {
    const chosen = (readJsonFile(chosenAccountFile) as { account?: unknown } | null)?.account;
    let records = '';
    try { records = readFileSync(join(dirname(copierStateFile), `trade-journal-${SYSTEM.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}-records.jsonl`), 'utf8'); } catch { /* bez záznamu obchodů */ }
    return { leaders: copierLeaders(readJsonFile(copierStateFile)), chosen: typeof chosen === 'string' ? chosen : null, traded: tradedAccounts(records, SYSTEM) };
  };
  const defaultChoice = ALL_ACCOUNTS && installedRawOk
    ? resolveDefaultAccount({ installed: installedRawOk.account, known: parseKnownAccounts(readJsonFile(knownAccountsFile)), ...defaultSources(), now: Date.now() })
    : null;
  if (defaultChoice?.replaced && installedRawOk) {
    console.log(`[účty] POZOR: výchozí účet ${installedRawOk.account} poslední přihlášení nevidělo (propka ho odebrala) — výchozím je ${defaultChoice.account} (${DEFAULT_ACCOUNT_REASON[defaultChoice.reason!]}); skupiny beze změny`);
  }
  const installedAccount = installedAccountRaw && defaultChoice?.replaced && !('problem' in installedAccountRaw) ? { ...installedAccountRaw, account: defaultChoice.account } : installedAccountRaw;
  const installedOk = installedAccount && !('problem' in installedAccount) ? installedAccount : null;
  /** Uloží seznam účtů přihlášení (jen stálá služba se všemi účty); chyba zápisu nic nezastaví. */
  const saveKnownAccounts = (names: readonly string[]): void => {
    if (!ALL_ACCOUNTS || READ_ONLY || names.length === 0) return;
    try {
      mkdirSync(stateDir, { recursive: true });
      writeFileSync(`${knownAccountsFile}.tmp`, JSON.stringify({ accounts: [...names], at: Date.now() }), { mode: 0o600 });
      renameSync(`${knownAccountsFile}.tmp`, knownAccountsFile);
    } catch (error) { console.log(`[účty] seznam účtů nejde uložit (${error instanceof Error ? error.message : String(error)})`); }
  };
  if (ALL_ACCOUNTS) {
    try { if (envValue(readFileSync(join(results, 'lucid.env'), 'utf8'), 'LUCID_FOLLOWERS')) console.log('[účty] POZOR: lucid.env má LUCID_FOLLOWERS, ale služba obchoduje všechny účty přihlášení — řádek nic neurčuje, odeber ho (další instalace by ho odmítla)'); } catch { /* jen upozornění */ }
  }
  // Účet grafu = leader kopírky. Skutečný účet: stálá služba (a zavírání) = nainstalovaný účet; obchod se souhlasem =
  // účet souhlasu. Rithmic Test: `--account`. Pevné jméno = instance po obnově spojení nepřeskočí na jiný účet.
  // Neověřená identita na skutečném účtu = zástupné jméno, které žádný účet nemá: instance NIKDY nespadne na „první
  // účet přihlášení“ (ten může být nově koupený) — stav, hlídače, restart i předání vidí „účet neznámý“ (critic 1. 12., 1).
  const UNVERIFIED_ACCOUNT = '\u0000neověřená identita účtu';
  const chartAccountName: string | undefined = LIVE_TRADING && !IS_TEST_SYSTEM
    ? (startConsent && !ALWAYS ? startConsent.account : installedOk?.account ?? UNVERIFIED_ACCOUNT)
    : cli('account');
  // Followeři: stálá služba a zavírání = nainstalovaní followeři (konfigurace × lucid.env); obchod se souhlasem =
  // ostatní účty souhlasu verze 3; Rithmic Test = --followers "A,B". Jen čtení = žádní.
  const followerNames: string[] = READ_ONLY ? [] : LIVE_TRADING && !IS_TEST_SYSTEM
    ? (startConsent && !ALWAYS ? (startConsent.accounts ?? []).filter((name) => name !== startConsent?.account) : installedOk && !installedOk.followersProblem ? installedOk.followers : [])
    : (cli('followers') ?? '').split(',').map((name) => name.trim()).filter(Boolean);
  // Měření (1. 12. 2026, jen výpis — nic neřídí): zpoždění notifikací příkazů brána Rithmicu → Mac za posledních 60 s.
  // Výpis každého příkazu z něj ukáže, jak dlouho šlo potvrzení zpět (po otevření US trhu bylo 0,5–0,7 s).
  let notifyLags: Array<{ at: number; lag: number }> = [];
  const noteNotifyLag = (update: unknown): void => {
    const row = update as { gatewayAt?: unknown; receivedAt?: unknown; isSnapshot?: unknown } | null;
    if (!row || row.isSnapshot === true || typeof row.gatewayAt !== 'number' || typeof row.receivedAt !== 'number') return;
    const lag = row.receivedAt - row.gatewayAt;
    if (!Number.isFinite(lag) || Math.abs(lag) > 600_000) return;
    const at = Date.now();
    notifyLags = notifyLags.filter((item) => at - item.at < 60_000).slice(-500);
    notifyLags.push({ at, lag });
  };
  const broker = createRithmicBroker({
    loginAllowed,
    haltOnLoginRejected: true,
    // Víkendová odstávka Rithmicu odmítá i správné přihlášení: místo zastavení služby jeden pokus před otevřením trhu.
    ...(SERVICE_JOB && !IS_TEST_SYSTEM && !READ_ONLY ? { loginRejectedRetryMs: (message: string) => weekendLoginRetryMs(Date.now(), message, RMS_LIMITS_BEFORE_OPEN_MIN) } : {}),
    // Odklad obnovy po výpadku v klidu (6. 12. 2026): přes víkend údržba Rithmicu a uspávání Macu spálily desítky
    // přihlášení. Jen stálá služba na skutečném systému; chyba v posouzení = null = přihlásit jako dřív.
    ...(SERVICE_JOB && !IS_TEST_SYSTEM && !READ_ONLY ? { reconnectHold: () => reconnectHoldNow() } : {}),
    ...(SERVICE_JOB && !IS_TEST_SYSTEM && !READ_ONLY ? { noAccountsRetryMs: 60 * 60_000 } : {}),
    onOrderJournal: (entry) => { orderJournal.write('order', entry); try { noteNotifyLag(entry.update); } catch { /* jen měření */ } },
    // Odběr změn účtu: Rithmic sám pošle zprávu, když se účet změní → limity se přečtou znovu (ne dotazováním v čase).
    onAccountUpdate: (account, updateType) => {
      const name = account ?? (chartAccountName !== undefined && chartAccountName !== UNVERIFIED_ACCOUNT ? chartAccountName : null);
      accountSignalCount += 1;
      // Propka účet z přihlášení odebrala (spálený / zrušený, 8. 12. 2026): vyřadit ho z uloženého seznamu účtů, aby příští
      // start (i vlastní restart níže) zvolil výchozí účet bez něj.
      if (updateType === 'remove_account_from_user' && account) {
        const stored = parseKnownAccounts(readJsonFile(knownAccountsFile));
        if (stored) saveKnownAccounts(stored.accounts.filter((item) => item !== account));
        console.log(`[účty] Rithmic odebral účet ${account} z přihlášení`);
      }
      // Oznámení o příkazu (vstup se SL/TP) limity nemění — dřív každé spustilo nové čtení (5. 12. 2026).
      if (!rmsSignalAffectsLimits(updateType)) return;
      if (name) accountSignals.set(name, Date.now());
      console.log(`[účet] Rithmic oznámil změnu účtu${name ? ` ${name}` : ''}${updateType ? ` (${updateType})` : ''} (${accountSignalCount}×)${name && name === chartAccountName ? ' — limity přečtu znovu' : ''}`);
    },
    // §27 bod 1: instance účtu, který přihlášení vidí poprvé, vznikne TEĎ (před výchozím stavem a incidenty).
    onAccounts: (names) => onAccountsHook?.(names),
    url: gatewayUrl, credentials: creds, socketFactory, registry,
    ...(chartAccountName !== undefined && chartAccountName !== UNVERIFIED_ACCOUNT ? { preferAccount: chartAccountName } : {}),
    // Každý systém má vlastní záznam ochrany (záznamy z testu nesmí platit pro skutečný účet a naopak).
    // Čtení záznam ochrany jen čte: jeho načtení by jinak označilo rozdělaná zavírání jako přerušená a další obchodní
    // start by incident `flatten-interrupted` už nedostal (oponentura 28. 11., P2-5; INV-RECON-02).
    protectionStore: ((store: ProtectionStore): ProtectionStore => (READ_ONLY ? { load: store.load, save: async () => undefined } : store))(fileProtectionStore(protectionFile)),
    onIncident: (incident) => {
      // Šum (hotový příkaz, pomalé čtení, opožděný řádek snímku): jen log a deník, appka ho neukáže.
      if (isNoiseIncident(incident)) {
        console.log(`[info] ${incident.kind}: ${incident.message}`);
        orderJournal.write('incident', { ...incident, noise: true });
        return;
      }
      console.log(`[incident] ${incident.kind}${incident.accountId !== undefined ? ` (účet ${broker.accountName(incident.accountId) ?? incident.accountId})` : ''}: ${incident.message}`);
      orderJournal.write('incident', incident);
      // Incident jednoho účtu jen jeho instanci; incident celého přihlášení (bez účtu) všem (oponentura N2).
      const all = [exec, ...followerExecs.values()].filter((item): item is LocalExec => item !== null);
      const owner = incident.accountId === undefined ? undefined : all.find((item) => item.ownAccountId() === incident.accountId);
      if (incident.accountId === undefined) { globalIncidents.push(incident); if (globalIncidents.length > 30) globalIncidents.shift(); }
      if (owner) owner.onIncident(incident);
      else for (const item of all) item.onIncident(incident);
    },
  });

  // Ceny: zvláštní spojení na ticker (adaptér ho nepoužívá). Jen pro zobrazení.
  const archive = chartArchive(join(stateDir, 'charts', SYSTEM.replace(/[^A-Za-z0-9]+/g,'-') + '.sqlite'),
    process.env.ALPHATRADE_RECORD_TICKS === '1');
  const candles = new RithmicCandleBuilder();
  /** Order flow (jen zobrazení); null, dokud není zapnutý přepínačem a nezjistí se kontrakty. */
  let orderFlow: OrderFlowFeed | null = null;
  /** Kontrakty, které odebírá jen order flow (NQ vedle obchodovaného MNQ). */
  const orderFlowExtras = new Set<string>();
  /** Roste s každým výpadkem tickeru: opakovaný pokus naplánovaný před výpadkem už nic nepřihlašuje. */
  let orderFlowEpoch = 0;
  /** Kolikrát se zkoušelo dohledat NQ (start + nejvýš dvě obnovy cen). */
  let orderFlowNqLookups = 0;
  /**
   * Odběr kontraktu navíc — jen obchody (bez kotací, ty order flow nepotřebuje). Kontrakt se označí za tekoucí
   * až po potvrzení odběru: bez něj by se prázdné minuty tvářily jako pokryté. Když se odběr nepodaří, zkusí se
   * ještě dvakrát s odstupem a pak už ne (žádná smyčka); o další pokus se postará příští obnova cen.
   */
  const subscribeOrderFlowExtra = async (symbol: string, attempt = 0, epoch = orderFlowEpoch): Promise<void> => {
    const flow = orderFlow;
    if (!flow || forcedOut || !feedOpen || epoch !== orderFlowEpoch) return;
    try {
      await ticker.subscribeMarketData(symbol, 'CME', 1);
      if (epoch !== orderFlowEpoch) return; // mezitím výpadek: přihlásí to znovu obnova cen
      flow.feedOpened(Date.now(), symbol);
      // Stránky se dozvědí, že zdroj teče (i když se odběr podařil až na další pokus), a vezmou si čerstvý snímek.
      const capability = flow.capability();
      if (capability) broadcast({ type: 'of-ready', orderFlow: capability });
    } catch (error) {
      console.log(`[order flow] odběr ${symbol} se nepodařil (${error instanceof Error ? error.message : String(error)})${attempt < 2 ? ' — zkusím znovu' : ' — tento zdroj zůstává bez dat do příští obnovy cen'}`);
      if (attempt < 2) setTimeout(() => { void subscribeOrderFlowExtra(symbol, attempt + 1, epoch); }, attempt === 0 ? 5_000 : 20_000).unref();
    }
  };
  /** NQ jako zdroj order flow pro graf MNQ. Běží až po startu cen grafu a nikdy na něj nic nečeká. */
  const startOrderFlowNq = async (): Promise<void> => {
    const flow = orderFlow;
    if (!flow || orderFlowExtras.size > 0 || orderFlowNqLookups >= 3) return;
    orderFlowNqLookups += 1;
    try {
      const nqFront = await ticker.frontMonthContract('NQ', 'CME');
      if (!nqFront || !/^NQ[FGHJKMNQUVXZ]\d{1,2}$/.test(nqFront)) throw new Error('Rithmic nepotvrdil aktuální kontrakt NQ');
      // Stejný měsíc jako kontrakt grafu (MNQH7 → NQH7), jinak by order flow četl dožívající kontrakt.
      const sameMonth = /^MNQ([FGHJKMNQUVXZ]\d{1,2})$/.exec(CONTRACT)?.[1];
      const nq = sameMonth ? `NQ${sameMonth}` : nqFront;
      if (!flow.addSource('NQ', nq)) return;
      orderFlowExtras.add(nq);
      console.log(`[order flow] přidán zdroj NQ = ${nq}`);
      await subscribeOrderFlowExtra(nq);
    } catch (error) {
      console.log(`[order flow] NQ nejde odebírat (${error instanceof Error ? error.message : String(error)}) — zdroj jen kontrakt grafu`);
    }
  };
  let tickCount = 0;
  // Měření (jen čísla do výpisu, nic neřídí): zpoždění ceny burza → Mac a odezva spárovaných zařízení.
  const quantiles = (values: number[]): string => {
    if (!values.length) return 'bez vzorků';
    const sorted = [...values].sort((a, b) => a - b);
    const at = (p: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]);
    return `p50 ${at(0.5)} ms · p95 ${at(0.95)} ms · max ${Math.round(sorted[sorted.length - 1])} ms (${sorted.length} vzorků)`;
  };
  let exchangeLag: number[] = [];
  let gatewayLag: number[] = [];
  let lastContractTradeAt = 0;
  let maxTickGapMs = 0;
  let maxLoopLagMs = 0;
  const logClock = () => new Date().toISOString().slice(11, 19);
  let loopExpectedAt = Date.now() + 250;
  setInterval(() => {
    const now = Date.now();
    maxLoopLagMs = Math.max(maxLoopLagMs, Math.max(0, now - loopExpectedAt));
    loopExpectedAt = now + 250;
  }, 250).unref();
  let tickDirty = false;
  let frameSeq = 0;
  let tradeStamp: { source: number | null; received: number } | null = null;
  let previousFrame = 0;
  let lastBar: { time: number; open: number; high: number; low: number; close: number; volume: number } | null = null;
  setInterval(() => {
    if (!tickDirty) return;
    const now = Date.now();
    // Latest complete state only. Ease pressure when a client falls behind.
    const interval = maxLoopLagMs > 25 || [...clients].some(s => s.bufferedAmount > 65536) ? 16 : 8;
    if (now - previousFrame < interval - 1) return;
    previousFrame = now;
    tickDirty = false;
    broadcast({ type: 'tick', symbol: CONTRACT, price: shownPrice(now), bar: lastBar ?? candles.current(CONTRACT, now), at: now, seq: ++frameSeq, ...tradeStamp });
  }, 8).unref();
  /** Poslední obchod; když dlouho žádný nebyl, střed nabídky a poptávky. Jen pro zobrazení. */
  const displayPrice = (now: number): number | null => {
    const last = candles.lastPrice(CONTRACT, now, 3_600_000);
    if (last !== null) return last;
    const quote = candles.quote(CONTRACT, now, 3_600_000);
    return quote && quote.bid !== null && quote.ask !== null ? (quote.bid + quote.ask) / 2 : null;
  };
  /**
   * Cena pro KONTROLY příkazů (strana trhu, odchylka reference). Na skutečném trhu musí být čerstvá a ze živého
   * spojení. Zobrazovací cena může být na stojícím trhu starší.
   */
  /**
   * Cena pro GRAF: poslední obchod (to, z čeho jsou svíčky a co ukazují obchodní platformy). Do grafu jde vždy;
   * kontroly příkazů (`freshPrice`) ji berou jen čerstvou a bez zpoždění proudu.
   *
   * Od 2. 12. 2026 se MNQ odebírá jen s obchody (bez BBO): BBO tvořilo ~96 % zpráv a při otevření US ucpalo spojení,
   * ceny chodily o 10–33 s později. Stáří ceny pro příkazy se měří časem burzy (obsahuje i zpoždění proudu) a liší
   * se podle rizika (`ServerPriceUse` v localExec, oponentura 2. 12.):
   * - vstup: ≤ 5 s (zvyšuje riziko, odmítnutí nic nestojí); odebrání z pozice (`reduceOnly`) bere ochranu;
   * - ochrana: ≤ 30 s; začátek vícekrokové ochrany ≤ 15 s (posun víc noh se vejde: `moveLegsTotalMs` 10 s);
   * - uprostřed rozjeté ochrany: ≤ 120 s BEZ pojistky zpoždění — pokryje i nejhorší výměnu u víc kusů (zrušení
   *   ≤ 10 s, potvrzení 1,5 s, čtení příkazů ve frontě ≤ 10 s); horší je pozice bez SL (oponentura 2. kolo, N2).
   * Pojistka zpoždění: poslední obchod dorazil o víc než 5 s později, než vznikl na burze → cena se nebere.
   */
  const PRICE_MAX_LAG_MS = 5_000;
  const PRICE_MAX_AGE_MS: Record<ServerPriceUse, number> = { entry: 5_000, protect: 30_000, 'protect-start': 15_000, 'in-flight': 120_000 };
  const REDUCE_TRADE_MAX_AGE_MS = 3_000;
  const shownPrice = (now: number): number | null => candles.lastPrice(CONTRACT, now, 30_000) ?? freshPrice(now);
  const freshPrice = (now: number, use: ServerPriceUse = 'protect'): number | null => {
    if (!feedOpen) return null;
    return candles.marketPrice(CONTRACT, now, PRICE_MAX_AGE_MS[use], use === 'in-flight' ? undefined : PRICE_MAX_LAG_MS);
  };
  const clients = new Set<WebSocket>();
  let draining = false;
  let activeCommands = 0;
  let commandEpoch = 0;
  /**
   * Nejistý výsledek zápisu po účtech (§27, critic P3-5): potvrzení na účtu B nesmaže nejistotu účtu A. Prázdné = nic.
   * Klíč '?' = účet nejde určit.
   */
  const uncertainAccounts = new Set<string>();
  let checkingRestart = false;
  type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number };
  /**
   * Historie se drží v paměti procesu: dotaz na Rithmic nejvýš jednou za minutu, souběžná připojení sdílí jeden.
   * `at` = kdy se naposledy úspěšně načetla (0 = zatím ne; svíčky můžou být z disku). Po selhání rozhoduje
   * `historyRetryAt` (rostoucí odstup) — oddělené od `at`, jinak se po obnově spojení nic nenačetlo (28. 11.).
   */
  let confirmedBoundary: number | undefined;
  let historyCache: { bars: Bar[]; at: number } = { bars: [], at: 0 };
  let historyLoading: Promise<Bar[]> | null = null;
  let historyFailures = 0;
  let historyRetryAt = 0;
  let historyRetryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Poslední svíčky na disku: po restartu (víkend, zavřený trh, odmítnutá historie) má graf hned co kreslit. */
  const historyFile = (): string => join(stateDir, `history-${SYSTEM.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}-${CONTRACT}.json`);
  const saveHistoryFile = (bars: Bar[]): void => {
    if (!bars.length) return;
    try {
      mkdirSync(stateDir, { recursive: true });
      writeFileSync(`${historyFile()}.tmp`, historyFileContent(CONTRACT, bars, Date.now()), { mode: 0o600 });
      renameSync(`${historyFile()}.tmp`, historyFile());
      archive.save(CONTRACT, bars);
    } catch (error) { console.log(`[historie] svíčky nejde uložit na disk (${error instanceof Error ? error.message : String(error)})`); }
  };
  /** Úspěšné načtení po předchozím selhání: připojené stránky se připojí znovu a dostanou čerstvé svíčky. */
  const historyRecovered = (): void => { for (const socket of clients) socket.close(4000, 'history restored'); };
  /** Další pokus sám od sebe (nečeká se, až někdo otevře stránku); vždy jen jeden naplánovaný. */
  const scheduleHistoryRetry = (): void => {
    if (historyRetryTimer) clearTimeout(historyRetryTimer);
    historyRetryTimer = setTimeout(() => {
      historyRetryTimer = null;
      if (forcedOut) return;
      const before = historyFailures;
      void recentHistory().then((bars) => { if (before > 0 && historyFailures === 0 && bars.length > 0) historyRecovered(); });
    }, Math.max(1_000, historyRetryAt - Date.now()));
    historyRetryTimer.unref();
  };
  function recentHistory(): Promise<Bar[]> {
    if (!historyOk) return Promise.resolve(historyCache.bars);
    if (historyCache.at > 0 && Date.now() - historyCache.at < 60_000) return Promise.resolve(historyCache.bars);
    if (Date.now() < historyRetryAt) return Promise.resolve(historyCache.bars);
    if (historyLoading) return historyLoading;
    historyLoading = (async () => {
      try {
        // Po DNECH, od nejnovějšího: jeden velký dotaz (týden) Lucid 19. 11. opakovaně nechal bez odpovědi a graf
        // pak neměl nic. Po kusech dorazí aspoň poslední dny; selhání staršího kusu nevadí.
        const toSec = Math.floor(Date.now() / 1_000);
        const DAY = 24 * 3_600;
        const byTime = new Map<number, Bar>();
        let gotAny = false;
        let failure: unknown = null;
        for (let day = 0; day < HISTORY_HOURS / 24 + 3; day += 1) {
          const chunkTo = toSec - day * DAY;
          const chunkFrom = chunkTo - DAY;
          let rows: Awaited<ReturnType<typeof ticker.timeBarReplay>>;
          try {
            rows = await ticker.timeBarReplay({ symbol: CONTRACT, exchange: 'CME', barType: 'MINUTE_BAR', period: 1, fromSec: chunkFrom, toSec: chunkTo, timeoutMs: 20_000 });
          } catch (error) { failure = error; break; }
          gotAny = true;
          for (const bar of rows) byTime.set(bar.time, { time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume });
          // Hotovo, až je pokrytá požadovaná hloubka A začátek padne DO obchodní seance: kdyby řada začínala otevřením
          // po víkendu nebo přestávce, první svíčka by proti starší historii appky skočila a ta by se k ní nepřipojila.
          const covered = day + 1 >= HISTORY_HOURS / 24;
          if (covered && rows.length > 0 && rows[0].time - chunkFrom <= 180) break;
        }
        const bars = [...byTime.values()].sort((x, y) => x.time - y.time);
        if (!gotAny) throw failure ?? new Error('historie bez dat');
        historyCache = { bars: bars.length > 0 ? bars : historyCache.bars, at: Date.now() };
        if (historyFailures > 0) console.log(`[historie] načtena po ${historyFailures} neúspěšných pokusech (${historyCache.bars.length} svíček)`);
        historyFailures = 0;
        historyRetryAt = 0;
        saveHistoryFile(historyCache.bars);
        if (failure) console.log(`[historie] načteno jen ${bars.length} svíček (starší kus selhal: ${failure instanceof Error ? failure.message : String(failure)})`);
      } catch (error) {
        // Selhání nesmí být tiché: poslední známá historie (i z disku) zůstává a další pokus přijde SÁM s rostoucím
        // odstupem (5, 10, 20, pak 30 min) — žádné dotazy ani přihlašování ve smyčce.
        historyFailures += 1;
        const delay = historyRetryDelayMs(historyFailures);
        historyRetryAt = Date.now() + delay;
        // Výslovné odmítnutí (např. „permission denied“) neznamená mrtvé spojení: nové přihlášení by nepomohlo a jen
        // by bralo přihlášení. Zavírá se jen spojení, které neodpovídá (vypršení, výpadek).
        const rejected = error instanceof RithmicRequestError && error.outcome === 'rejected';
        console.log(`[historie] čtení selhalo (${error instanceof Error ? error.message : String(error)}) — nechávám poslední známou (${historyCache.bars.length} svíček); další pokus za ${Math.round(delay / 60_000)} min${rejected ? '' : ', spojení pro historii otevřu znovu'}`);
        scheduleHistoryRetry();
        // Plant, který neodpovídá ani na malý dotaz, je nejspíš napůl mrtvý: zavřít → obnova ho za 5 s připojí znovu.
        if (!rejected) ticker.closePlant('history');
      } finally {
        historyLoading = null;
      }
      return historyCache.bars;
    })();
    return historyLoading;
  }
  const send = (socket: WebSocket, message: unknown): void => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  const broadcast = (message: unknown): void => {
    const text = JSON.stringify(message);
    for (const socket of clients) if (socket.readyState === WebSocket.OPEN) socket.send(text);
  };
  /**
   * Účet pohledu spojení (§26 bod 8, §27 bod 8): `declared` = klient poslal `{view}` a pak MUSÍ posílat `account`
   * u každého příkazu (rovný pohledu). Bez `{view}` (starý klient, iPhone bez nového bundlu) = výchozí účet a jen jeho stav.
   */
  const views = new WeakMap<WebSocket, { account: string; declared: boolean }>();
  const viewName = (socket: WebSocket): string | null => views.get(socket)?.account ?? defaultName();
  /** Zpráva pro každé spojení podle jeho účtu pohledu (stav, P&L, limity, blokace). */
  const broadcastByView = (make: (account: string | null) => unknown | null): void => {
    for (const socket of clients) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      const message = make(viewName(socket));
      if (message !== null) socket.send(JSON.stringify(message));
    }
  };
  // Ukazatel rozpočtu dotazů RMS (jen zobrazení): po každém utraceném dotazu a jednou za minutu (nový týden, ruční
  // `lucid.sh` utrácí ze stejného souboru) — klientům jen při změně.
  let publishedBudget = '';
  const publishBudget = (): void => {
    // Služba jen pro čtení má vlastní (nižší) strop nad sdíleným souborem — ukazatel by mátl (oponentura 5. 12.).
    if (READ_ONLY) return;
    try {
      const view = budgetViewNow();
      const key = JSON.stringify(view);
      if (key === publishedBudget) return;
      publishedBudget = key;
      broadcast({ type: 'rms-budget', budget: view });
    } catch { /* jen zobrazení */ }
  };
  budgetListener = publishBudget;
  setInterval(publishBudget, 60_000).unref();
  const publishedLimits = new WeakMap<WebSocket, string>();
  function publishLimits() {
    for (const socket of clients) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      const next = limitsFor(viewName(socket));
      const key = JSON.stringify(next);
      if (publishedLimits.get(socket) === key) continue;
      publishedLimits.set(socket, key);
      socket.send(JSON.stringify({ type: 'limits', limits: next }));
    }
  }
  // ── Upozornění na cenu (jen oznámení; nic odsud nesahá na příkazy — INV-UI-01) ──────────────────────────────
  // Zkušební systém má smyšlený trh: tam se nehlídá, aby do telefonu nechodila oznámení z cen, které neexistují.
  const alertFile = join(userInfo().homedir, 'Library', 'Application Support', 'AlphaTrade', 'rithmic', 'price-alerts.json');
  const ALERT_APP_URL = (process.env.ALPHATRADE_APP_URL ?? 'https://alphatrade-mentor-15.vercel.app').replace(/\/+$/, '');
  const alertHttpsAgent = new HttpsAgent({ keepAlive: true, keepAliveMsecs: 15_000, maxSockets: 2 });
  const alertWatchPost = (url: string, headers: Record<string, string>, body: string, agent: HttpsAgent): Promise<{ status: number; json: unknown }> => new Promise((resolve, reject) => {
    const request = httpsRequest(url, { method: 'POST', agent, timeout: 8_000, headers: { ...headers, 'Content-Length': Buffer.byteLength(body) } }, (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => { size += chunk.length; if (size <= 65_536) chunks.push(chunk); });
      response.on('error', reject);
      response.on('end', () => {
        let json: unknown = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { json = null; }
        resolve({ status: response.statusCode ?? 0, json });
      });
    });
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', (reason) => reject(Object.assign(reason, { reusedSocket: request.reusedSocket })));
    request.end(body);
  });
  const alertWatch = IS_TEST_SYSTEM ? null : createRithmicAlertWatch({
    uuid: randomUUID,
    apiBase: ALERT_APP_URL,
    sign: signPriceAlertWatchRequest,
    // Držené spojení na server (keep-alive): ohlášení křížení nečeká na nové TLS spojení. Držené spojení mohl
    // server mezitím zavřít: chyba na znovupoužitém = hned jednou zkusit na novém (stejné `triggerId`, server
    // opakování pozná). Jinak by ohlášení čekalo na opakování po 5 s. Vypršení času se takhle neopakuje.
    post: (url, headers, body) => alertWatchPost(url, headers, body, alertHttpsAgent)
      .catch((reason: { reusedSocket?: boolean; message?: string }) => (reason?.reusedSocket === true && reason.message !== 'timeout'
        ? alertWatchPost(url, headers, body, new HttpsAgent({ keepAlive: false }))
        : Promise.reject(reason))),
    load: () => { try { return JSON.parse(readFileSync(alertFile, 'utf8')) as AlertWatchPersisted; } catch { return null; } },
    save: (state) => {
      mkdirSync(dirname(alertFile), { recursive: true });
      writeFileSync(`${alertFile}.tmp`, JSON.stringify(state), { mode: 0o600 });
      renameSync(`${alertFile}.tmp`, alertFile);
    },
    onStatus: (status) => broadcast({ type: 'alerts', ...status }),
    // Křížení rovnou připojeným appkám (karta a zvuk bez čekání na server). Jen zobrazení.
    onFired: (fired) => broadcast({ type: 'alert-fired', ...fired }),
    log: (line) => console.log(`[upozornění] ${line}`),
  });
  /** Spojení pro ceny žije? Když spadne, stránka má cenu označit za starou; obnovuje se s rostoucím odstupem. */
  let feedOpen = false;
  let historyOk = false;
  const restoring = new Set<'ticker' | 'history'>();
  /** Stejným jménem se přihlásil někdo jiný: od té chvíle se proces k cenám ani historii sám nepřipojuje. */
  let forcedOut = false;
  /** Spojení, ke kterým Rithmic přihlášení výslovně odmítl: v tomto procesu se už samo nepřihlašuje (Codex 3. kolo, P1-6). */
  const refusedPlants = new Set<'ticker' | 'history'>();
  /** Odmítnutí při víkendové odstávce: do kdy se cena / historie nepřihlašuje (služba mezitím běží dál). */
  const plantRefusedUntil = new Map<'ticker' | 'history', number>();
  /** Kdy spojení pro ceny spadlo (ms); null = běží. Svíčky od té minuty po minutu obnovy jsou z ticků neúplné. */
  let feedGapFrom: number | null = null;
  /**
   * Oprava svíček po (znovu)připojení cen — JEN ZOBRAZENÍ. Minuta, ve které ceny naběhly, začíná až prvním tickem
   * (chybí jí otevření a kus rozsahu) a minuty z výpadku chybí celé. Po skončení té minuty se dotčené svíčky jedním
   * malým dotazem přečtou z historie a pošlou stránkám zprávou `bars`.
   * Čeká nejvýš JEDNA oprava: další obnova cen její okno jen rozšíří (rozpadající se spojení nesmí násobit dotazy).
   * Nejvýš 2 dotazy na opravu; když historie minutu obnovy nemá ani napodruhé (zavřený trh), pošle se, co je.
   */
  let pendingRepair: { window: BarRepairWindow; timer: ReturnType<typeof setTimeout> } | null = null;
  function scheduleBarRepair(window: BarRepairWindow): void {
    if (pendingRepair) { clearTimeout(pendingRepair.timer); window = mergeRepairWindows(pendingRepair.window, window); }
    const timer = setTimeout(() => { pendingRepair = null; void runBarRepair(window, 1); }, Math.max(0, window.dueAtMs - Date.now()));
    timer.unref();
    pendingRepair = { window, timer };
  }
  async function runBarRepair(window: BarRepairWindow, attempt: number): Promise<void> {
    if (forcedOut) return;
    const again = (why: string): void => {
      if (attempt >= 2 || pendingRepair) { console.log(`[svíčky] oprava po obnově cen se nepodařila (${why}) — správné svíčky přinese další připojení stránky`); return; }
      console.log(`[svíčky] oprava po obnově cen zatím nejde (${why}) — ještě jeden pokus za 30 s`);
      setTimeout(() => { if (!pendingRepair) void runBarRepair(window, attempt + 1); }, 30_000).unref();
    };
    try {
      if (!historyOk) { again('historie není připojená'); return; }
      const rows = await ticker.timeBarReplay({ symbol: CONTRACT, exchange: 'CME', barType: 'MINUTE_BAR', period: 1, fromSec: window.fromSec, toSec: window.lastSec + 120, timeoutMs: 20_000 });
      const { bars, complete } = repairedBarsFrom(rows, window);
      if (!complete && attempt < 2 && !pendingRepair) { again('historie svíčku minuty obnovy ještě nemá'); return; }
      if (!bars.length) { console.log('[svíčky] po obnově cen není co opravit (v historii žádná svíčka z výpadku)'); return; }
      if (historyCache.bars.length > 0) historyCache = { bars: mergeRepairedBars(historyCache.bars, bars), at: historyCache.at };
      confirmedBoundary = bars.at(-1)?.time;
      archive.save(CONTRACT, historyCache.bars);
      // `through` = poslední minuta, kterou služba pokládá za dokončenou (stránka nepoužívá hodiny zařízení).
      broadcast({ type: 'bars', symbol: CONTRACT, bars, through: bars[bars.length - 1].time });
      console.log(`[svíčky] opraveno ${bars.length} svíček po obnově cen (${new Date(bars[0].time * 1_000).toTimeString().slice(0, 5)}–${new Date(bars[bars.length - 1].time * 1_000).toTimeString().slice(0, 5)})${complete ? '' : ' — minuta obnovy v historii není'}`);
    } catch (error) {
      again(error instanceof Error ? error.message : String(error));
    }
  }
  /** Po výpadku (uspání počítače, síť) se spojení pro ceny a historii obnoví samo: 5 s, 10 s … nejvýš 60 s. */
  function scheduleFeedRestore(plant: 'ticker' | 'history', delayMs: number): void {
    if (forcedOut || restoring.has(plant) || refusedPlants.has(plant)) return;
    restoring.add(plant);
    setTimeout(() => {
      void (async () => {
        if (forcedOut) { restoring.delete(plant); return; }
        // Po krocích podle hodin, ne jedním dlouhým časovačem (přes uspání Macu neplyne).
        const refusedFor = (plantRefusedUntil.get(plant) ?? 0) - Date.now();
        if (refusedFor > 0) {
          restoring.delete(plant);
          scheduleFeedRestore(plant, Math.min(refusedFor, 5 * 60_000));
          return;
        }
        try {
          if (!plantLoginAllowed(plant)) throw new Error('hodinový strop přihlášení');
          await ticker.connect([plant]);
          if (plant === 'ticker') {
            await ticker.subscribeMarketData(CONTRACT, 'CME', 1);
            feedOpen = true;
            orderFlow?.feedOpened(Date.now(), CONTRACT);
            for (const symbol of orderFlowExtras) void subscribeOrderFlowExtra(symbol); // bez čekání: obnova cen grafu na druhém odběru nezávisí
            // NQ se při startu nepodařilo dohledat (výpadek, pomalá odpověď): zkusit to po obnově znovu, nejvýš dvakrát.
            if (orderFlow && orderFlowExtras.size === 0 && /^MNQ[FGHJKMNQUVXZ]\d{1,2}$/.test(CONTRACT)) void startOrderFlowNq();
            console.log('[ticker] ceny obnoveny');
            scheduleBarRepair(barRepairWindow(feedGapFrom ?? Date.now(), Date.now()));
            feedGapFrom = null;
            // Stránky se připojí znovu a dostanou čerstvé svíčky včetně těch z doby výpadku.
            for (const socket of clients) socket.close(4000, 'feed restored');
          } else {
            historyOk = true;
            console.log('[historie] obnovena');
            // Bez úspěšně načtené historie (prázdná nebo jen z disku) ji po obnově zkusit načíst a stránky připojit znovu
            // (jako u cen). Lhůta po selhání se NEnuluje: obnova přichází 5 s po zavření spojení a nulování by z vypršení
            // udělalo přihlašování ve smyčce — po selhání pokus přinese naplánovaný časovač (28. 11.).
            if ((historyCache.at === 0 || historyFailures > 0) && Date.now() >= historyRetryAt) {
              const before = historyCache.bars;
              void recentHistory().then((bars) => { if (bars.length > 0 && bars !== before) historyRecovered(); });
            }
          }
          restoring.delete(plant);
        } catch (error) {
          restoring.delete(plant);
          if (forcedOut) return;
          if (loginRefusedByRithmic(error)) {
            const reason = error instanceof Error ? error.message : String(error);
            const retryMs = SERVICE_JOB && !IS_TEST_SYSTEM ? weekendLoginRetryMs(Date.now(), reason, RMS_LIMITS_BEFORE_OPEN_MIN) : null;
            if (retryMs !== null && retryMs > 0) {
              plantRefusedUntil.set(plant, Date.now() + retryMs);
              console.log(`[ticker] Rithmic odmítl přihlášení pro ${plant} při víkendové odstávce (${reason}) — další pokus až ${new Date(Date.now() + retryMs).toISOString()}`);
              scheduleFeedRestore(plant, Math.min(retryMs, 5 * 60_000));
              return;
            }
            refusedPlants.add(plant);
            console.error(`[ticker] Rithmic odmítl přihlášení pro ${plant} (${error instanceof Error ? error.message : String(error)}) — znovu se samo nepřihlašuje`);
            jobHold(`Rithmic odmítl přihlášení pro ${plant === 'ticker' ? 'ceny' : 'historii'}`);
            return;
          }
          console.log(`[ticker] obnova ${plant} selhala (${error instanceof Error ? error.message : String(error)}) — další pokus za ${Math.round(Math.min(delayMs * 2, 60_000) / 1_000)} s`);
          scheduleFeedRestore(plant, Math.min(delayMs * 2, 60_000));
        }
      })();
    }, delayMs);
  }
  const ticker = new RithmicClient({
    url: gatewayUrl, credentials: creds, socketFactory, requestTimeoutMs: 10_000,
    events: {
      onTick: (tick) => {
        archive.tick(tick);
        if (tick.symbol !== CONTRACT) {
          // Druhý odběr (NQ pro order flow) končí tady: NIKDY k upozorněním na cenu, do svíček, měření ani cen pro příkazy.
          orderFlow?.onTick(tick);
          return;
        }
        tickCount += 1;
        orderFlow?.onTick(tick);
        // Čas burzy a brány Rithmicu proti hodinám Macu (hodiny Macu se synchronizují přes síť; chyba v jednotkách ms).
        if (!tick.isSnapshot && tick.kind === 'trade') {
          if (lastContractTradeAt > 0) maxTickGapMs = Math.max(maxTickGapMs, tick.receivedAt - lastContractTradeAt);
          lastContractTradeAt = tick.receivedAt;
          if (tick.exchangeAt != null && exchangeLag.length < 20_000) exchangeLag.push(tick.receivedAt - tick.exchangeAt);
          if (tick.gatewayAt != null && gatewayLag.length < 20_000) gatewayLag.push(tick.receivedAt - tick.gatewayAt);
          // Upozornění na cenu: každý obchod (nikdy nevyhodí, na síť nečeká).
          if (tick.tradePrice !== null) alertWatch?.onTrade(tick.tradePrice, tick.receivedAt, CONTRACT);
        }
        if (!candles.onTick(tick)) return;
        // Dokončená svíčka musí odejít celá: když tick otevřel novou minutu, pošle se ještě poslední stav té předchozí.
        const eventTime = tick.exchangeAt ?? tick.gatewayAt ?? tick.receivedAt;
        const bar = candles.current(CONTRACT, eventTime) as Bar | null;
        if (lastBar && bar && bar.time !== lastBar.time && tickDirty) broadcast({ type: 'tick', symbol: CONTRACT, price: lastBar.close, bar: lastBar, at: Date.now(), seq: ++frameSeq, ...tradeStamp });
        if (tick.kind === 'trade' && !tick.isSnapshot) tradeStamp = { received: tick.receivedAt, source: tick.exchangeAt ?? tick.gatewayAt };
        lastBar = bar ? { ...bar } : lastBar;
        // Na živém trhu chodí stovky ticků za sekundu. Stránka dostane poslední stav jednou za snímek obrazovky
        // (8–16 ms podle zatížení). Zpráva nese poslední cenu a celou rozpracovanou svíčku,
        // takže se žádný tick neztrácí: high, low, close i objem v ní jsou.
        tickDirty = true;
      },
      onPlantClosed: (plant, info) => {
        if (plant === 'ticker') {
          feedOpen = false;
          if (feedGapFrom === null) feedGapFrom = Date.now();
          alertWatch?.feedLost();
          orderFlowEpoch += 1;
          orderFlow?.feedLost();
          candles.reset(CONTRACT);
          lastContractTradeAt = 0;
          maxTickGapMs = 0;
          tickDirty = false;
          tradeStamp = null;
          lastBar = null;
          broadcast({ type: 'beat', at: Date.now(), feed: false });
        }
        if (plant === 'history') historyOk = false;
        // Vynucené odhlášení = stejným jménem se přihlásil někdo jiný (jiná platforma). O přihlášení se
        // nepřetahujeme: ceny zůstanou stát, dokud obsluha proces nespustí znovu.
        if (info.forcedLogout) {
          forcedOut = true;
          console.log(`[ticker] spojení ${plant} ukončeno vynuceným odhlášením — jiné přihlášení stejným uživatelem? Znovu se nepřipojuji.`);
          // Stálá služba: restart by se o přihlášení přetahoval → trvalá blokace (paměť procesu restart nepřežije).
          jobHold(`vynucené odhlášení spojení ${plant} (jiné přihlášení stejným uživatelem?)`);
          return;
        }
        console.log(`[ticker] spojení ${plant} zavřeno (${info.code ?? '?'}) — zkusím se připojit znovu`);
        scheduleFeedRestore(plant === 'history' ? 'history' : 'ticker', 5_000);
      },
    },
  });
  // Stálá služba: když by přihlášení k účtu stejně neprošlo (okno 12/h, týdenní strop služby), nepřihlašovat ani ceny a historii —
  // levné opakování by jinak každých 30 s spálilo dvě přihlášení a okno cen (critic 29. 11., 4. kolo, P2-2). Jen čtení.
  if (SERVICE_JOB) {
    const block = accountLoginPrecheck();
    if (block) throw new Error(`${block} — k Rithmicu se teď nepřipojuji (launchd to zkusí znovu)`);
  }
  if (!plantLoginAllowed('ticker')) throw new Error('hodinový strop přihlášení k Rithmicu je vyčerpán — k Rithmicu se teď nepřipojuji (launchd to zkusí znovu, až se okno uvolní)');
  await ticker.connect(['ticker']);
  // A root explicitly requests the current delivery month. Pin it for the entire session.
  if (['MNQ', 'NQ', 'ES', 'MES'].includes(requestedContract)) {
    const front = await ticker.frontMonthContract(requestedContract, 'CME');
    if (!front || !new RegExp('^' + requestedContract + '[FGHJKMNQUVXZ]\\d{1,2}$').test(front)) {
      throw new Error(`Rithmic nepotvrdil aktuální kontrakt pro ${requestedContract}.`);
    }
    CONTRACT = front;
    // Rithmic vrací kontrakt až do expirace; trh (a TradingView) je po dni rolování už na dalším čtvrtletí.
    const plan = startContractCandidates({ root: requestedContract, rithmicFront: front, nowMs: Date.now(), previousUnclean: Boolean(runRecord?.openIncident), lastContract: contractStateNow().contract });
    for (const candidate of plan.candidates) {
      const known = await ticker.referenceData(candidate, 'CME').catch(() => null);
      if (known) { CONTRACT = candidate; break; }
      // Po nečistém konci se kontrakt minulého běhu nesmí ztratit kvůli přechodné chybě → start skončí, launchd zkusí znovu.
      if (plan.pinned) throw new Error(`kontrakt minulého běhu ${candidate} se nepodařilo ověřit u Rithmicu — po nečistém konci nestartuji na jiném`);
      console.log(`[kontrakt] ${candidate} Rithmic nezná`);
    }
    if (plan.reason) console.log(`[kontrakt] ${plan.reason} → ${CONTRACT}`);
    // Jiný kontrakt než od Rithmicu bez záznamu na disku: pád by příští start vrátil na Rithmic a pozici by nikdo neviděl.
    if (!saveContractState({ ...contractStateNow(), contract: CONTRACT, at: Date.now() }) && CONTRACT !== front) {
      throw new Error(`kontrakt ${CONTRACT} nejde zapsat na disk (${contractFile}) — nestartuji na jiném kontraktu, než vrací Rithmic`);
    }
  }
  // Historie svíček (jen čtení): po připojení stránky doplní poslední dny, které graf jinak nemá.
  // Poslední svíčky z disku (stejný systém a kontrakt, nejvýš 10 dní): graf má co kreslit hned, i bez trhu
  // a i když Rithmic historii zrovna nedá. Čerstvá historie je při prvním připojení stránky přepíše.
  try {
    const stored = parseHistoryFile(JSON.parse(readFileSync(historyFile(), 'utf8')), CONTRACT, Date.now());
    if (stored.length) { archive.save(CONTRACT, stored); historyCache = { bars: stored, at: 0 }; console.log(`[historie] z disku ${stored.length} svíček (do ${new Date(stored[stored.length - 1].time * 1_000).toLocaleString('cs-CZ')})`); }
  } catch { /* soubor ještě není */ }
  try {
    if (!plantLoginAllowed('history')) throw new Error('hodinový strop přihlášení');
    await ticker.connect(['history']);
    historyOk = true;
  } catch (error) {
    // Výslovné odmítnutí přihlášení: start skončí (stálá služba / čtení pod launchd = blokace v `main().catch`).
    if (loginRefusedByRithmic(error)) throw error;
    console.log(`[historie] nedostupná (${error instanceof Error ? error.message : String(error)}) — graf začne ${historyCache.bars.length ? 'svíčkami z disku' : 'od startu procesu'}; spojení zkusím znovu za minutu`);
    scheduleFeedRestore('history', 60_000);
  }
  const ref = await ticker.referenceData(CONTRACT, 'CME');
  const tickSize = ref?.tickSize ?? 0.25;
  if (ORDER_FLOW) {
    // Chyba tady nesmí zastavit start služby: order flow se jen nespustí. Žádné čekání na síť — jen načtení
    // uložených dnů z disku (jediná delší synchronní práce, a to ještě před odběrem cen a prvním příkazem).
    try {
      const root = /^([A-Z0-9]+?)[FGHJKMNQUVXZ]\d{1,2}$/.exec(CONTRACT)?.[1] ?? CONTRACT;
      orderFlow = createOrderFlowFeed({ sources: { [root]: CONTRACT }, tickSize, dir: results, slug: SYSTEM.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase() });
      console.log(`[order flow] zapnuto: ${root} = ${CONTRACT}`);
    } catch (error) {
      orderFlow = null;
      console.log(`[order flow] nespuštěno (${error instanceof Error ? error.message : String(error)})`);
    }
  }
  const feedStartedAt = Date.now();
  await ticker.subscribeMarketData(CONTRACT, 'CME', 1);
  feedOpen = true;
  orderFlow?.feedOpened(feedStartedAt, CONTRACT);
  // Order flow se čte na NQ (velké příkazy), obchoduje se MNQ; ceny obou drží u sebe a krok je stejný.
  // Až po odběru cen grafu a bez čekání: pomalé nebo odmítnuté NQ start služby ani ceny nezdrží.
  if (orderFlow && /^MNQ[FGHJKMNQUVXZ]\d{1,2}$/.test(CONTRACT)) void startOrderFlowNq();
  // I první minuta po startu procesu je z ticků neúplná.
  scheduleBarRepair(barRepairWindow(feedStartedAt, Date.now()));
  void recentHistory(); // Warm the shared display cache after the live feed is subscribed.
  // Doplnění mezer v order flow z historie obchodů (Filip 1. 12. 2026: Mac 14 h spal se zavřeným víkem, bubliny
  // chyběly). Noční archiv při stálé službě historii nestahuje (druhé přihlášení), takže si mezeru dotáhne služba
  // SVÝM spojením k historii. JEN ZOBRAZENÍ. Ohleduplně k obchodu (critic 1. 12.): jen bez pozice a pracujících
  // příkazů, po plném startu, bez nejistého zápisu, nikdy při běžícím příkazu ani do 30 s od zápisu — a podmínky
  // znovu po odpovědi, než se cokoli vloží. Jedno okno (≤ 10 min, ≤ 10 000 obchodů) za 3 s; minuty se vloží jen
  // ověřené proti minutovým svíčkám. Trvalý denní strop, fatální chyba = konec do restartu, chyby = rostoucí odstup.
  if (orderFlow) {
    const GAP_LOOKBACK_S = 24 * 3_600;
    const GAP_MAX_ROWS = 10_000;
    const GAP_REQUESTS_PER_HOUR = 240;
    const GAP_REQUESTS_PER_DAY = 800;
    const gapBudgetFile = join(dirname(budgetFile), `orderflow-gapfill-${instanceKey}.json`);
    const windowMinutes = new Map<string, number>();
    const failedMinutes = new Map<string, number>();
    const requestTimes: number[] = [];
    let gapBusy = false;
    let gapStopped: string | null = null;
    let gapPausedUntil = 0;
    let gapErrors = 0;
    let gapFilled = 0;
    let gapReportedAt = 0;
    let gapTurn = 0;
    let nextAudit = Date.now() + 15 * 60_000;
    let auditThrough = Math.floor(Date.now()/60_000)*60-60;
    const tradingIdle = (): boolean => {
      if (!acceptingWrites || uncertainAccounts.size > 0 || activeCommands > 0 || !broker.isConnected()) return false;
      if (lastWriteAt !== null && performance.now() - lastWriteAt < 30_000) return false;
      const state = exec?.state();
      return Boolean(state && state.positions.length === 0 && state.orders.length === 0 && state.brackets.length === 0);
    };
    /** Trvalý denní rozpočet žádostí (2 na okno). Nečitelný záznam = vyčerpáno. */
    const spendGapRequests = (count: number): boolean => {
      const day = new Date().toISOString().slice(0, 10);
      let used = 0;
      try { const stored = JSON.parse(readFileSync(gapBudgetFile, 'utf8')) as { day?: unknown; count?: unknown }; if (stored.day === day && Number.isSafeInteger(stored.count)) used = stored.count as number; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false; }
      if (used + count > GAP_REQUESTS_PER_DAY) return false;
      try { writeFileSync(`${gapBudgetFile}.tmp`, JSON.stringify({ day, count: used + count }), { mode: 0o600 }); renameSync(`${gapBudgetFile}.tmp`, gapBudgetFile); } catch { return false; }
      return true;
    };
    /** Po fatálním odmítnutí vyčerpat dnešní rozpočet i na disku — restart pod launchd to nezkusí znovu (critic P3-2). */
    const exhaustGapBudget = (): void => {
      try { writeFileSync(`${gapBudgetFile}.tmp`, JSON.stringify({ day: new Date().toISOString().slice(0, 10), count: GAP_REQUESTS_PER_DAY }), { mode: 0o600 }); renameSync(`${gapBudgetFile}.tmp`, gapBudgetFile); } catch { /* stop v paměti platí i tak */ }
    };
    /** Neúspěšné okno: minuty dostanou pokus navíc, aby jedno vadné okno v čele neblokovalo novější (critic P2). */
    const markFailed = (symbol: string, window: readonly [number, number]): void => {
      for (let minute = window[0]; minute < window[1]; minute += 60) failedMinutes.set(`${symbol}:${minute}`, (failedMinutes.get(`${symbol}:${minute}`) ?? 0) + 1);
    };
    let failedClearedAt = Date.now();
    const fail = (message: string, rejected: boolean): void => {
      // Fatální jen skutečné odmítnutí Rithmicu (ne vypršení, jehož text nese diagnostiku polí).
      if (rejected && /permission|limit|denied|exceed|too many|forced/i.test(message)) { gapStopped = message; exhaustGapBudget(); console.log(`[order flow] doplňování mezer ZASTAVENO do restartu (${message})`); return; }
      gapErrors += 1;
      const pause = Math.min(60, 2 ** gapErrors) * 60_000;
      gapPausedUntil = Date.now() + pause;
      console.log(`[order flow] doplnění mezery z historie selhalo (${message}) — další pokus za ${Math.round(pause / 60_000)} min`);
    };
    setInterval(() => {
      const flow = orderFlow;
      const at = Date.now();
      if (!flow || gapBusy || gapStopped || at < gapPausedUntil || !historyOk || forcedOut || !tradingIdle()) return;
      // Nepřekrývat se s ostatním čtením historie (svíčky, oprava po obnově) — critic P3-1.
      if (historyLoading || pendingRepair) return;
      // Vadné minuty po 6 h zkusit znovu (vypršení bývá přechodné).
      if (at - failedClearedAt > 6 * 3_600_000) { failedMinutes.clear(); failedClearedAt = at; }
      while (requestTimes.length && at - requestTimes[0] > 3_600_000) requestTimes.shift();
      if (requestTimes.length + 2 > GAP_REQUESTS_PER_HOUR) return;
      const cap = flow.capability();
      if (!cap) return;
      const toMinute = Math.floor(at / 60_000) * 60 - 300; // posledních 5 min nechat historii doběhnout
      const fromMinute = toMinute - GAP_LOOKBACK_S;
      // Share the existing idle, backoff and request-budget gates. No trading state writes.
      if (at >= nextAudit && clients.size && !IS_TEST_SYSTEM && toMinute > auditThrough
        && candles.finished(CONTRACT).some(b => b.time > auditThrough && b.time <= toMinute)) {
        nextAudit = at + 15 * 60_000;
        if (!spendGapRequests(1)) return;
        requestTimes.push(at);
        gapBusy = true;
        const fromSec = Math.max(auditThrough + 60, toMinute - 6*3600);
        const symbol = CONTRACT;
        void ticker.timeBarReplay({symbol, exchange:'CME', barType:'MINUTE_BAR', period:1,
          fromSec, toSec:toMinute+60, timeoutMs:20_000}).then(rows => {
          if (!tradingIdle() || CONTRACT !== symbol || forcedOut || pendingRepair || !historyOk) return;
          const { bars } = repairedBarsFrom(rows, {fromSec,lastSec:toMinute,dueAtMs:at});
          if (!bars.length) return;
          const local = new Map(candles.finished(symbol).map(b => [b.time,b]));
          const changed = bars.filter(b => {
            const c = local.get(b.time);
            return !c || c.open !== b.open || c.high !== b.high || c.low !== b.low || c.close !== b.close || c.volume !== b.volume;
          });
          const confirmed = new Set(bars.map(b => b.time));
          const absent = [...local.keys()].filter(t => t >= fromSec && t <= toMinute && !confirmed.has(t));
          auditThrough = Math.min(bars[bars.length-1].time, ...absent.map(t => t-60));
          console.log('[OHLCV]', symbol, 'checked', bars.length, 'corrections', changed.length, 'unconfirmed', absent.length);
          historyCache = {bars:mergeRepairedBars(historyCache.bars,bars),at:historyCache.at};
          confirmedBoundary = bars.at(-1)?.time;
          archive.save(CONTRACT,historyCache.bars);
          if (changed.length) broadcast({type:'bars',symbol,bars:changed,through:toMinute});
        }).catch(error => fail(error instanceof Error ? error.message : String(error),
          error instanceof RithmicRequestError && error.outcome === 'rejected')).finally(() => { gapBusy=false; });
        return;
      }
      const entries = Object.entries(cap.sources);
      for (let i = 0; i < entries.length; i += 1) {
        const [source, symbol] = entries[(gapTurn + i) % entries.length];
        // Bez živého odběru by se mezera nikdy neuzavřela (živá data by ji nepokryla) — nedoplňovat.
        if (flow.liveSince(symbol) === null) continue;
        const missing = flow.uncoveredMinutes(symbol, fromMinute, toMinute).filter((minute) => (failedMinutes.get(`${symbol}:${minute}`) ?? 0) < 3);
        const window = nextGapWindow(missing, windowMinutes.get(symbol) ?? 10);
        if (!window) continue;
        if (!spendGapRequests(2)) { gapPausedUntil = at + 3_600_000; return; }
        gapTurn = (gapTurn + i + 1) % entries.length;
        gapBusy = true;
        requestTimes.push(at, at);
        void (async () => {
          const result = await ticker.tickBarReplay({ symbol, exchange: 'CME', fromSec: window[0], toSec: window[1], maxCount: GAP_MAX_ROWS, timeoutMs: 30_000 });
          const span = (window[1] - window[0]) / 60;
          if (result.rows.length >= GAP_MAX_ROWS - 100) { windowMinutes.set(symbol, Math.max(1, Math.floor(span / 2))); if (span <= 1) failedMinutes.set(`${symbol}:${window[0]}`, 3); return; }
          // Bez koncové zprávy: s řádky = utnuto tichem (může být zkrácené) → nevkládat; bez řádků = rp 7 „žádná data“
          // (platná prázdná odpověď, typicky zavřený trh) → pokračovat, prázdné minuty ověří svíčky + `closed` (critic P2).
          if (result.terminal === null && result.rows.length > 0) { markFailed(symbol, window); fail('odpověď historie bez konce', false); return; }
          const bars = await ticker.timeBarReplay({ symbol, exchange: 'CME', barType: 'MINUTE_BAR', period: 1, fromSec: window[0], toSec: window[1], timeoutMs: 30_000 });
          // Mezitím se mohlo začít obchodovat: nic nevkládat, zkusí se později.
          if (!tradingIdle() || orderFlow !== flow) return;
          const rows = result.rows.filter((row) => row.sec >= window[0] && row.sec < window[1]);
          const built = historyToOrderFlow(rows, { tickSize: cap.tickSize, floor: cap.floors[source] ?? 5, fromSec: window[0], toSec: window[1] });
          const good = verifiedMinutes(built.minutes, bars.map((bar) => ({ time: bar.time, volume: bar.volume })), (minute) => historyPauseDeadline(minute * 1_000, 0) !== null);
          const goodSet = new Set(good.map((m) => m.minute));
          for (const { minute } of built.minutes) if (!goodSet.has(minute)) failedMinutes.set(`${symbol}:${minute}`, (failedMinutes.get(`${symbol}:${minute}`) ?? 0) + 1);
          if (failedMinutes.size > 50_000) failedMinutes.clear();
          gapFilled += flow.importHistory(symbol, good, built.trades.filter((row) => goodSet.has(Math.floor(row[1] / 60_000) * 60)));
          gapErrors = 0;
          windowMinutes.set(symbol, Math.min(10, (windowMinutes.get(symbol) ?? 10) + 1));
          if (Date.now() - gapReportedAt > 60_000) { gapReportedAt = Date.now(); console.log(`[order flow] doplněno z historie ${gapFilled} minut (poslední okno ${source} ${new Date(window[0] * 1_000).toLocaleString('cs-CZ')}: ${good.length}/${built.minutes.length} minut ověřeno)`); }
        })().catch((error) => { markFailed(symbol, window); fail(error instanceof Error ? error.message : String(error), error instanceof RithmicRequestError && error.outcome === 'rejected'); }).finally(() => { gapBusy = false; });
        return; // jedno okno na otočku
      }
    }, 3_000).unref();
  }

  // Značka rozdělané výměny ochrany — zvlášť pro každý systém (jako záznam ochrany).
  const replaceMarkerFile = join(results, `protect-replace-${SYSTEM.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.json`);
  // Souhlas se skutečným obchodováním: čte se ze souboru při startu a znovu před každým vstupem.
  const consentFile = join(results, 'live-trading-consent.json');
  const readConsent = (): unknown => { try { return JSON.parse(readFileSync(consentFile, 'utf8')); } catch { return null; } };
  // Účty AKTUÁLNÍHO přihlášení (registr je trvalý a pamatuje i účty, které už přihlášení nevidí — Codex).
  const accountNames = (): string[] => broker.accountIds().map((id) => broker.accountName(id)).filter((name): name is string => typeof name === 'string');
  /** Účty AKTUÁLNÍ relace (registr je kumulativní — po změně relace by v něm zůstal starý účet; Codex 29. 11.). */
  const sessionAccounts = (): string[] => broker.accountIds().map((id) => broker.accountName(id) ?? `?${id}`);
  const consentProblem = (): string | null => liveTradingConsentProblem(readConsent(), { system: SYSTEM, user: creds.user, accounts: accountNames(), now: Date.now() });
  // Souhlas platný při startu určuje strop a povinnost SL; jiný souhlas (nové vydání) chce restart služby.
  // Stále připravený obchod: strop z konfigurace; neplatná konfigurace = 1 (vstupy stejně stojí — `problem`).
  const alwaysCap = tradingConfig?.ok ? (tradingConfig.config.maxQuantity === 'rms' ? 2_147_483_647 : tradingConfig.config.maxQuantity) : 1;
  const manualCap = ALWAYS ? alwaysCap : typeof startConsent?.maxQuantity === 'number' ? startConsent.maxQuantity : 2_147_483_647;
  const features = tradingConfig?.ok ? tradingConfig.config.features : NO_FEATURES;
  const alwaysRequireStop = tradingConfig?.ok ? tradingConfig.config.requireStop : true;
  let haltMaxSeen = 0;
  /** Zastavení z appky, které nešlo zapsat (zámek drží zaseknutý proces): platí v paměti do restartu — brzda nesmí selhat. */
  let haltForced: { reason: string; by: string } | null = null;
  /** Dopsat čekající zastavení na disk (volá se pravidelně); po úspěchu platí disková generace. */
  const flushForcedHalt = (): void => {
    if (!haltForced) return;
    try {
      changeTradingHalt(haltFile, { on: true, by: haltForced.by, now: Date.now(), requireRecord: ALWAYS });
      console.log('[obchod] čekající nouzové zastavení je zapsané na disk');
      haltForced = null;
    } catch { /* zkusí se znovu */ }
  };
  if (LIVE_TRADING && !IS_TEST_SYSTEM) setInterval(flushForcedHalt, 2_000).unref();
  const haltNow = (): HaltState => {
    // Stálá služba: záznam zakládá instalátor → chybějící = zastaveno i po restartu (Codex 29. 11., 3. kolo, P1-4).
    const next = effectiveHalt(readTradingHalt(haltFile, nodeReadFile, { requireRecord: ALWAYS }), haltMaxSeen);
    haltMaxSeen = next.maxSeen;
    // Čekající zastavení: zastaveno vždy; generace -1 = žádné „off“ ho nevypne (vypnout jde až po zápisu na disk).
    return haltForced ? { halted: true, generation: -1, reason: haltForced.reason } : next.state;
  };
  /**
   * Limity RMS po účtech (§27 bod 3, 10). Výchozí účet jako dřív (po přihlášení, po oznámení změny SVÉHO účtu, jinak
   * jednou za 6 h). Ostatní účty jen když se čtou — někdo se na ně dívá nebo jsou ve skupině kopírky —, bez oznámení
   * změny (jen 6 h a nové přihlášení) a s rezervou v týdenním stropu pro přihlášení a výchozí účet. Každé čtení stojí
   * dotaz z tvrdého limitu Rithmicu (services/rithmic/rmsQueryBudget.ts) — žádné čtení ve smyčce.
   */
  interface LimitsSlot {
    rms: Awaited<ReturnType<typeof broker.readQuantityLimits>>; rmsAt: number; rmsEpoch: number | undefined; loading: boolean;
    attemptAt: number | null; attemptOk: boolean; attemptEpoch: number | undefined; wantedAt: number; status: string | null;
  }
  const limitSlots = new Map<string, LimitsSlot>();
  const slotOf = (name: string): LimitsSlot => {
    let slot = limitSlots.get(name);
    if (!slot) { slot = { rms: null, rmsAt: 0, rmsEpoch: undefined, loading: false, attemptAt: null, attemptOk: false, attemptEpoch: undefined, wantedAt: 0, status: null }; limitSlots.set(name, slot); }
    return slot;
  };
  const idOfName = (name: string | null | undefined): number | undefined => (name ? broker.accountIds().find((id) => broker.accountName(id) === name) : undefined);
  /** Jméno výchozího účtu (účet grafu po startu); null = přihlášení ho nevidí. */
  const defaultName = (): string | null => { const id = chartId(); return id === undefined || id < 0 ? null : broker.accountName(id) ?? null; };
  const limitsFor = (name: string | null | undefined) => {
    if (!name) return null;
    const slot = limitSlots.get(name);
    const id = idOfName(name);
    return slot && id !== undefined && broker.isConnected() && broker.routeEpoch?.(id) === slot.rmsEpoch && Date.now() - slot.rmsAt < RMS_LIMITS_MAX_AGE_MS ? slot.rms : null;
  };
  // Ruční režim (jen výchozí účet): dotaz na limity je i žádost o ně — v zavřeném trhu se jinak nečtou (oponentura 5. 12.).
  const effectiveLimits = () => { const name = defaultName(); if (name) wantLimits(name); return limitsFor(name); };
  /** Načtené limity mají méně než hodinu platnosti (jen pro bránu zapnutí kopírky). */
  const limitsExpiringSoon = (name: string): boolean => {
    const slot = limitSlots.get(name);
    return rmsLimitsExpiringSoon(slot && slot.rms ? slot.rmsAt : null, Date.now());
  };
  /** Účet se čte (pohled, příkaz, kopírka): limity se načtou do 15 s a pak se drží čerstvé. */
  const wantLimits = (name: string): void => { slotOf(name).wantedAt = Date.now(); };
  // Stav účtu u RMS (§27 bod 4): hodnotu u Lucidu jsme NEMĚŘILI (critic 2. kolo, P3-8) — blokovat podle ní by mohlo
  // zastavit všechny účty. Zatím jen log při změně (`[limity] … stav účtu`); vynucení až po prvním měření. Zablokovaný
  // účet odmítne broker (RMS).
  const LIMITS_WANTED_MS = 15 * 60_000;
  /** Rezerva týdenního stropu, kterou čtení ostatních účtů nesmí vzít (přihlášení, výchozí účet, „Načíst účty“). */
  const OTHER_ACCOUNTS_RESERVE = 60;
  /** Rezerva čtení limitů: výchozí účet nechá spodek pro přihlášení, ostatní účty i pro výchozí účet. */
  const limitsReserve = (isDefault: boolean): number => (isDefault ? RMS_DEFAULT_ACCOUNT_RESERVE : OTHER_ACCOUNTS_RESERVE);
  /**
   * Proč rozpočet teď čtení limitů účtu nedovolí — JEN text pro bránu zapnutí a log. Nic neutrácí a nic neautorizuje:
   * o čtení rozhoduje `spendBudget`, o zapnutí `limitsFor`.
   */
  const limitsBudgetProblem = (isDefault: boolean): string | null => {
    let stored: unknown = undefined;
    try { stored = JSON.parse(readFileSync(budgetFile, 'utf8')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') stored = 'unreadable'; }
    return rmsBudgetBlockText(peekRmsBudget(stored, Date.now(), weeklyCap - limitsReserve(isDefault)));
  };
  async function refreshLimits() {
    // Jen čtení: limity pro příkazy nejsou potřeba a každé čtení stojí dotaz z týdenního rozpočtu. Jen zavírání
    // (`--close-only`, nouzové zavírání po zastavení služby) taky ne: nové vstupy nejdou a ochranu limity neblokují —
    // čtení by vyjídalo nouzovou rezervu ručního režimu (5. 12. 2026).
    if (READ_ONLY || CLOSE_ONLY || !broker.isConnected()) return;
    const product = typeof ref?.raw.product_code === 'string' ? ref.raw.product_code : CONTRACT.match(/^([A-Z0-9]+)[FGHJKMNQUVXZ]\d{1,2}$/)?.[1];
    if (!product) return;
    const first = defaultName();
    // Členové skupiny, kterou kopírka řídí (kopie potřebují čerstvé limity); ostatní jen když se čtou (critic P3-9).
    const fan = copier?.fanoutLeader() ?? null;
    const fanGroup = fan ? copier!.status().groups.find((group) => group.id === fan.groupId) ?? null : null;
    const groupMembers = new Set(fanGroup ? [fanGroup.leader, ...fanGroup.followers.filter((follower) => follower.enabled).map((follower) => follower.account)] : []);
    const wanted = (name: string) => Date.now() - (limitSlots.get(name)?.wantedAt ?? 0) < LIMITS_WANTED_MS;
    // Zavřený trh (víkend, denní přestávka) víc než 30 min před otevřením: žádné pojistné čtení ani čtení po přihlášení
    // (restart služby o víkendu) — vstup tam stejně neprojde. Čte se jen účet, který si o limity právě řekl (vstup,
    // zapnutí kopírky, pohled). Před otevřením se limity načtou jako dřív (5. 12. 2026, rozpočet dotazů RMS).
    // Zkušební systém (simulovaný trh) se neomezuje.
    const marketClosed = !IS_TEST_SYSTEM && historyPauseDeadline(Date.now(), RMS_LIMITS_BEFORE_OPEN_MIN) !== null;
    const names = rmsLimitsReadNames({ names: ALL_ACCOUNTS ? accountNames() : first ? [first] : [], first, groupMembers, wanted, marketClosed });
    for (const name of names) await refreshLimitsOf(name, name === first, product);
  }
  async function refreshLimitsOf(name: string, isDefault: boolean, product: string) {
    const slot = slotOf(name);
    // -1/undefined = účet přihlášení nevidí → nic nečíst (žádný dotaz z rozpočtu, critic S4).
    const account = idOfName(name);
    if (slot.loading || account === undefined) return;
    const epochNow = broker.routeEpoch?.(account);
    // Oznámení změny účtu jen u výchozího účtu a jen jeho vlastní (§27 bod 10); ostatní účty 6 h a nové přihlášení.
    if (!rmsLimitsReadDue({ now: Date.now(), lastAttemptAt: slot.attemptAt, lastOk: slot.attemptOk, epochChanged: epochNow !== slot.attemptEpoch, signalAt: isDefault ? accountSignals.get(name) ?? null : null })) return;
    // Pokus se zapíše PŘED dotazem: i neúspěch a pád uprostřed se počítají (do rozpočtu i do rozestupu).
    slot.attemptAt = Date.now();
    slot.attemptOk = false;
    slot.attemptEpoch = epochNow;
    if (!spendBudget('limits', limitsReserve(isDefault))) return;
    slot.loading = true;
    try {
      const limits = await broker.readQuantityLimits(account, product);
      slot.rms = limits && { buy: Math.min(manualCap, limits.buy), sell: Math.min(manualCap, limits.sell), order: Math.min(manualCap, limits.order) };
      if (limits) {
        const status = limits.accountStatus ?? null;
        if (status !== slot.status) console.log(`[limity] ${name}: stav účtu u Rithmicu „${status ?? 'neuveden'}“`);
        slot.status = status;
      }
      slot.rmsEpoch = epochNow;
      slot.rmsAt = Date.now();
      slot.attemptOk = limits !== null;
    } catch { /* poslední známé limity doběhnou do stáří; další pokus nejdřív za 5 min */ } finally { slot.loading = false; }
    publishLimits();
  }
  /** Obchod se souhlasem (lucid.sh): proč teď nepustit nový vstup na `account` (bez zastavení — to se čte zvlášť). */
  const consentModeProblem = (account?: string): string | null => {
    if (CLOSE_ONLY) return 'služba běží jen pro zavírání a správu ochrany (--close-only)';
    // Jedno čtení souboru: ověření i porovnání se souhlasem ze startu nad stejným obsahem.
    const current = readConsent();
    const problem = liveTradingConsentProblem(current, { system: SYSTEM, user: creds.user, accounts: accountNames(), now: Date.now(), ...(account !== undefined ? { account } : {}) });
    if (problem) return problem;
    return (current as LiveTradingConsent).grantedAt === startConsent?.grantedAt ? null : 'souhlas se od spuštění služby změnil — službu spusť znovu';
  };
  /**
   * Stále připravený obchod pro účet `account` (výchozí nainstalovaný = leader): zastavení ∪ konfigurace ∪ účet ∪ verze
   * kódu, s generací zastavení z téhož čtení. Followeři kopírky stejně, každý pro svůj účet (1. 12. 2026).
   */
  const alwaysSnapshot = (account?: string): { problem: string | null; epoch: number } => {
    const halt = haltNow();
    // Rozpor identity účtu (konfigurace × lucid.env × relace) zastaví i zavření — musí být vidět v důvodu blokace.
    const identity = installedAccount ? accountWriteProblem(installedAccount, sessionAccounts(), account) : null;
    return { problem: tradingProblem({ config: tradingConfig!, halt: halt.halted ? halt.reason : null, accounts: sessionAccounts(), ...(account !== undefined ? { target: account } : {}) }) ?? codeProblem ?? (identity ? `${identity} — nic se neodesílá ani nezavírá` : null), epoch: halt.generation };
  };
  /** Pohled na výchozí účet = dosavadní chování (bez cíle); jiný účet = jeho cíl (§27 bod 8). Jen zobrazení. */
  const targetOf = (name: string | null | undefined): string | undefined => (name && name !== defaultName() ? name : undefined);
  const tradingBlockedFor = (name: string | null | undefined): string | null => alwaysSnapshot(targetOf(name)).problem;
  const closeBlockedFor = (name: string | null | undefined): string | null => (installedAccount ? accountWriteProblem(installedAccount, sessionAccounts(), targetOf(name)) : null);
  /** Účty přihlášení pro lištu LIVE (jen zobrazení): bez „všech účtů“ jen výchozí účet. */
  /** Peníze účtu pro lištu (3. 12.): poplatky dne, hotovost bez pozice, hranice likvidace, denní limit — JEN zobrazení. */
  type AccountMoneyView = { fees: number | null; cash: number | null; minBalance: number | null; lossLimit: number | null };
  const moneyOf = (id: number | undefined): AccountMoneyView | null => {
    const money = id === undefined || id < 0 ? null : broker.accountMoney?.(id) ?? null;
    return money ? { fees: money.fees, cash: money.cash, minBalance: money.minBalance, lossLimit: money.lossLimit } : null;
  };
  const accountsList = (): Array<{ name: string; closedPnl: number | null; problem: string | null; rmsStatus?: string } & Partial<AccountMoneyView>> => {
    const first = defaultName();
    const names = ALL_ACCOUNTS ? accountNames().filter((name) => execFor(name) !== null) : first ? [first] : [];
    return names.map((name) => {
      const id = name === first ? chartId() : idOfName(name);
      const pnl = id === undefined || id < 0 ? null : broker.accountClosedPnl?.(id) ?? null;
      // Stav účtu u RMS z posledního čtení limitů (8. 12. 2026) — jen zobrazení v liště, žádné čtení navíc.
      const rmsStatus = limitSlots.get(name)?.status ?? null;
      return { name, closedPnl: typeof pnl?.closedPnl === 'number' ? pnl.closedPnl : null, problem: closeBlockedFor(name), ...(moneyOf(id) ?? {}), ...(rmsStatus ? { rmsStatus } : {}) };
    });
  };
  // Pravidla dne (záložka Risk, 14. 12. 2026): hlídá je jen služba. Blokují nový vstup z grafu a vstup leadera, nikdy
  // výstupy ani kopie followerů (services/rithmic/riskRules.ts). Nečitelný soubor = odložen, den zamčený, výchozí pravidla.
  const riskFile = join(results, `risk-${SYSTEM.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.json`);
  let riskBroadcast: ReturnType<typeof setTimeout> | null = null;
  const riskAccounts = (): string[] => (ALL_ACCOUNTS ? accountNames() : [defaultName()].filter((name): name is string => !!name));
  const pushRisk = () => {
    if (riskBroadcast) return;
    riskBroadcast = setTimeout(() => { riskBroadcast = null; broadcast({ type: 'risk', status: risk.status(riskAccounts()) }); }, 50);
  };
  /** Kopie followera zapnuté kopírky se do obchodů dne nepočítá (jeden obchod skupiny = jeden obchod). */
  const riskCounts = (account: string): boolean => {
    const status = copier?.status();
    if (!status?.armedGroupId) return true;
    const group = status.groups.find((item) => item.id === status.armedGroupId);
    return !group?.followers.some((follower) => follower.account === account);
  };
  const risk = new RiskGuard({
    store: fileRiskStore(riskFile),
    pointValue: () => (typeof ref?.pointValue === 'number' && ref.pointValue > 0 ? ref.pointValue : null),
    money: (account) => {
      const id = account === defaultName() ? chartId() : idOfName(account);
      const money = id === undefined || id < 0 ? null : broker.accountMoney?.(id) ?? null;
      return money ? { closedPnl: money.closedPnl, cash: money.cash, minBalance: money.minBalance, at: money.at } : null;
    },
    counts: riskCounts,
    onChange: () => pushRisk(),
    // Za běžícího příkazu ruší až pravidelná kontrola (5 s) — rušení nesmí souběžet s rozběhnutým zápisem.
    onLock: () => { if (activeCommands === 0) void cancelPendingEntriesForLock(); },
    log: (line) => console.log(line),
  });
  const riskGate = (account: string | null | undefined): string | null => risk.entryProblem(account ?? defaultName() ?? '?');
  /**
   * Pravidla dne při přijetí vstupu / výměny čekajícího vstupu: množství, vzdálenost SL a riziko otevřené pozice k jejím
   * SL (přikoupení). Účet řízený kopírkou jako follower vstup odmítá sám — kopie followerů pravidla nefiltrují.
   */
  const riskAcceptProblem = (target: string | null | undefined, command: LocalExecCommand, targetExec: LocalExec): string | null => {
    if (!((command.op === 'entry' && !command.reduceOnly) || command.op === 'replace-entry')) return null;
    if (copier?.managedAccount(target ?? '')?.kind === 'copy') return null;
    const pv = typeof ref?.pointValue === 'number' && ref.pointValue > 0 ? ref.pointValue : null;
    const execView = targetExec.state();
    const position = execView.positions.find((item) => item.symbol === CONTRACT && item.netQuantity !== 0);
    const stops = execView.orders.filter((order) => order.symbol === CONTRACT && order.role === 'stop' && order.status === 'working' && typeof order.price === 'number');
    const avg = position?.averagePrice ?? null;
    const covered = stops.reduce((sum, order) => sum + (order.quantity - (order.filledQuantity ?? 0)), 0);
    const openRiskUsd = !position ? 0 : pv === null || avg == null || covered < Math.abs(position.netQuantity) ? null
      : stops.reduce((sum, order) => sum + Math.max(0, (position.netQuantity > 0 ? avg - order.price! : order.price! - avg)) * (order.quantity - (order.filledQuantity ?? 0)) * pv, 0);
    let quantity = 0, stopDistancePoints: number | null = null;
    if (command.op === 'entry') {
      const basis = command.orderType === 'Limit' ? command.limitPrice : command.orderType === 'Stop' ? command.triggerPrice : (command.referencePrice ?? freshPrice(Date.now(), 'entry') ?? undefined);
      quantity = command.quantity;
      stopDistancePoints = typeof command.stopPrice === 'number' && typeof basis === 'number' ? Math.abs(basis - command.stopPrice) : null;
    } else if (command.op === 'replace-entry') {
      // Výměna čekajícího vstupu (nová cena / SL): stejné množství, nová vzdálenost SL (oponentura, replace-entry).
      const pending = execView.orders.find((order) => order.orderId === command.orderId);
      const entryPrice = command.price ?? pending?.price;
      const stopPrice = command.stopPrice ?? pending?.plannedStop;
      quantity = pending ? pending.quantity - (pending.filledQuantity ?? 0) : 0;
      stopDistancePoints = typeof entryPrice === 'number' && typeof stopPrice === 'number' ? Math.abs(entryPrice - stopPrice) : null;
    }
    return risk.entryProblem(target ?? '?', { quantity, stopDistancePoints, openRiskUsd });
  };
  /** Brána zápisu pro rozhodnutí člověka: pravidla dne, pak kopírka. Prošlý vstup = od teď dnes jen zpřísnit. */
  const humanGate = (account: string | null | undefined, rest: () => string | null): string | null => {
    const problem = riskGate(account) ?? rest();
    if (problem === null) risk.noteEntry();
    return problem;
  };
  /**
   * Zámek dne: zrušit VLASTNÍ čekající vstupy (ne nohy SL/TP) na účtech, kde obchoduje člověk — jinak by vstup zadaný
   * před zámkem mohl otevřít obchod v zamčeném dni (oponentura 14. 12., bod 2). Leader skupiny přes kopírku (zruší
   * i kopie), účet řízený kopírkou jako follower se nechá kopírce. Zrušení snižuje riziko; chyba jen do logu a karty.
   */
  let cancellingForLock = false;
  const cancelPendingEntriesForLock = async (): Promise<void> => {
    if (cancellingForLock) return;
    cancellingForLock = true;
    // Jako běžný příkaz: předání a restart počkají (activeCommands), nejistý výsledek jde do uncertainAccounts (P2).
    activeCommands++;
    try {
      for (const name of riskAccounts()) {
        const item = execFor(name);
        if (!item) continue;
        if (copier?.managedAccount(name)?.kind === 'copy') continue;
        const pending = item.state().orders.filter((order) => order.role === 'entry' && order.status === 'working');
        for (const order of pending) {
          const command: LocalExecCommand = { op: 'cancel', orderId: order.orderId };
          let ok = false, unknown = false, error = '';
          try {
            const fanout = copier?.fanoutLeader();
            if (copier && fanout && fanout.account === name) {
              const out = await copier.executeLeader(command, {}, name);
              ok = out.leader.ok; unknown = (!out.leader.ok && out.leader.sent === 'unknown') || (out.copier?.results ?? []).some((r) => r.outcome === 'unknown');
              if (!out.leader.ok) error = out.leader.error;
            } else {
              const out = await item.execute(command, ALL_ACCOUNTS ? { route: 'solo' } : {});
              ok = out.ok; if (!out.ok) { unknown = out.sent === 'unknown'; error = out.error; }
            }
          } catch (thrown) { unknown = true; error = (thrown as Error).message; }
          if (unknown) uncertainAccounts.add(name);
          console.log(`[risk] zámek dne: čekající vstup ${order.orderId} na ${name} ${ok ? 'zrušen' : `NEZRUŠEN (${error})`}`);
          if (!ok) item.onIncident({ kind: 'attention', at: Date.now(), message: `Den je zamčený, ale čekající vstup ${order.orderId} se nepodařilo zrušit (${error || 'neznámý výsledek'}) — zkusím znovu; ověř u brokera.` });
        }
      }
    } finally { activeCommands--; cancellingForLock = false; }
  };
  // Stav dne se mění i bez události (konec cooldownu, pauzy, začátek okna) — appce každých 5 s. Zároveň kontrola limitu
  // podle P&L brokera a opakované rušení čekajících vstupů v zamčeném dni (i po restartu, i vstup potvrzený až po
  // zámku, i po neúspěšném zrušení — oponentura 2. kolo P1), jen v klidu (žádný rozběhnutý příkaz).
  setInterval(() => {
    try { risk.tick(riskAccounts()); } catch (error) { console.error(`[risk] kontrola: ${(error as Error).message}`); }
    if (risk.entriesClosedForDay() && activeCommands === 0) void cancelPendingEntriesForLock();
    broadcast({ type: 'risk', status: risk.status(riskAccounts()) });
  }, 5_000).unref();
  // Značka rozdělané výměny ochrany ZVLÁŠŤ pro každý účet (oponentura N3); účet grafu si nechává původní soubor.
  const markerFor = (account: string | undefined, follower: boolean): string => follower && account !== undefined
    ? join(results, `protect-replace-${SYSTEM.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}-${Buffer.from(account).toString('base64url')}.json`)
    : replaceMarkerFile;
  const makeExec = (account: string | undefined, follower: boolean): LocalExec => {
    const markerFile = markerFor(account, follower);
    return new LocalExec({
    broker, symbols: { [CONTRACT]: { tickSize } }, maxQuantity: manualCap,
    // Limity RMS se čtou jen pro účet grafu (každé čtení stojí dotaz z tvrdého limitu Rithmicu). Follower je bez nich:
    // limit RMS hlídá broker sám (odmítnutý vstup = follower obchod vynechá) — oponentura N12.
    // Všechny účty přihlášení (§27 bod 3): KAŽDÝ účet má své limity RMS — bez nich vstup neodejde (strop „rms“ by jinak
    // u ostatních účtů nebyl žádný). Dotaz na limity účtu vyvolá jejich načtení (do 15 s).
    ...(ALL_ACCOUNTS ? { quantityLimits: () => { if (account !== undefined) wantLimits(account); return limitsFor(account); } } : follower ? {} : { quantityLimits: effectiveLimits }),
    ...(account !== undefined ? { accountName: account } : {}),
    // Follower: těsně před každým zápisem nového vstupu se ptá kopírky (brzda mezitím = neodejde, oponentura N5).
    // Všechny účty (§27 bod 7): podle toho, komu zápis patří — leader přes kopírku bez brány, samostatný příkaz služby
    // `soloProblem`, kopie (i chybějící kontext u jiného než výchozího účtu) jen s povolením kopírky.
    // Pravidla dne (riskGate) jen pro rozhodnutí člověka (samostatný vstup a vstup leadera), nikdy pro kopii followera.
    ...(ALL_ACCOUNTS ? { writeGate: (route?: LocalExecRoute) => {
      if (route === 'leader') return humanGate(account, () => (copier ? copier.leaderProblem(account as string) : null));
      if (route === 'solo') return humanGate(account, () => (copier ? copier.soloProblem(account as string) : copierlessSoloProblem(account as string)));
      if (route === undefined && !follower) return humanGate(account, () => null);
      return copier ? copier.writeProblem(account as string) : 'kopírka neběží';
    } } : follower ? { writeGate: () => (copier ? copier.writeProblem(account as string) : 'kopírka ještě neběží') } : { writeGate: (route?: LocalExecRoute) => (route === 'copy' ? null : humanGate(account, () => null)) }),
    onClose: (close) => { const name = account ?? defaultName(); if (name) risk.onClose(name, close); },
    // Strop vzdálenosti ochrany (rozhodnutí Filipa 4. 12. 2026): SL nejvýš 800 ticků (200 b MNQ), TP 2000 ticků (500 b,
    // jako šablony). Dřív obojí 400 ticků — TP dál než 100 b neprošlo, i když riziko nezvyšuje.
    maxProtectionTicks: 800, maxTargetTicks: 2000,
    // Všechny funkce (čekající přikoupení Limitem, výměna více párů, rozdělení vstupu, opakované přikoupení) na testu
    // vždy; na skutečném účtu jen v obchodním režimu, který spustil člověk opsáním věty (rozhodnutí Filipa 19. 11.:
    // testujeme je na Lucidu). Proti brokerovi je ověřený jen základ — vstup se SL/TP, posuny, zavření.
    ...(IS_TEST_SYSTEM || (LIVE_TRADING && !CLOSE_ONLY && !ALWAYS) ? { pendingAdd: true, multiPairSwap: true, entrySplit: true, maxProtectedParts: 20 } : { pendingAdd: false, multiPairSwap: false, entrySplit: false }),
    // Stále připravený obchod: neověřené funkce jen výslovně z konfigurace (výchozí vypnuto — oponentura 29. 11., P2-7).
    ...(ALWAYS ? { pendingAdd: features.pendingAdd, multiPairSwap: features.multiPairSwap, entrySplit: features.entrySplit, ...(features.entrySplit || features.multiPairSwap ? { maxProtectedParts: 20 } : {}) } : {}),
    // Jen pro zavírání: hlídač čekajících přikoupení musí běžet dál — po zavření pozice zruší zapomenuté přikoupení,
    // které by jinak otevřelo nový obchod. Nové vstupy tu odmítá souhlas (`problem` níže), takže nic dalšího nepovolí.
    ...(CLOSE_ONLY ? { pendingAdd: true } : {}),
    // Hlídač osiřelých přikoupení na skutečném účtu vždy (i když nová přikoupení konfigurace nepovoluje).
    ...(LIVE_TRADING ? { pendingAddWatch: true } : {}),
    // Stálá služba: jiný než nainstalovaný účet = žádný zápis (ani zavření); zastavení a pád = pokus o zrušení čekajících vstupů.
    // Follower kopírky: jen po pádu (incident z minula); zastavení/vypnutí kopírky ruší kopie kopírka (jediný vlastník,
    // critic 1. 12., nález 3c).
    // Všechny účty (§26 bod 7): vlastník rušení se určuje za běhu — účet, který řídí kopírka, ruší kopírka; jinak instance.
    ...(ALL_ACCOUNTS ? {
      // Jen účet s kopií (`copy`): jeho čekající kopie ruší kopírka. Zápis na cestě / nejistý zápis bez kopie = ruší instance.
      cancelPendingOnStop: () => (copier && account !== undefined && copier.managedAccount(account)?.kind === 'copy' ? 'previous-run' as const : true),
    } : ALWAYS ? {
      cancelPendingOnStop: follower ? 'previous-run' as const : true,
    } : {}),
    // Identita účtu i při neplatné konfiguraci (pole `account` + lucid.env; Codex 29. 11., 3. kolo, P1-1) — ve všech
    // režimech na skutečném účtu.
    ...(installedAccount ? { accountProblem: () => accountWriteProblem(installedAccount, sessionAccounts(), account) } : {}),
    ...(IS_TEST_SYSTEM ? { bareAdd: true } : {}),
    // Víc čekajících vstupů a vstupy s libovolnými SL/TP (Filip 26. 11. 2026): na testu vždy; na skutečném účtu jen
    // v obchodním režimu a jen když je spouštěč výslovně zapne (`--multi-entry`) — proti brokerovi zatím neověřeno.
    ...(IS_TEST_SYSTEM || (LIVE_TRADING && !CLOSE_ONLY && !ALWAYS && process.argv.includes('--multi-entry')) || (ALWAYS && features.multiEntry) ? { multiEntry: true } : {}),
    // Správa částí pozice zvlášť je zapnutá vždy, i v režimu jen pro zavírání: pozici postavenou s víc vstupy
    // musí jít spravovat (posun SL/TP), i když nové vstupy nejdou.
    ...(IS_TEST_SYSTEM || LIVE_TRADING ? { multiManage: true } : {}),
    // Skutečný účet: přikoupení bez SL/TP jen když souhlas vydaný na Macu SL NEVYŽADUJE (`--allow-no-stop`) — pak
    // už jde i první vstup bez SL, takže přikoupení bez SL/TP nic nového nepovoluje.
    ...(LIVE_TRADING && !CLOSE_ONLY && !ALWAYS && startConsent?.requireStop === false ? { bareAdd: true } : {}),
    ...(ALWAYS && features.bareAdd && !alwaysRequireStop ? { bareAdd: true } : {}),
    // Přikoupení do pozice se samostatným SL se zvětšením SL (Filip 7. 12. 2026): na testu vždy; na skutečném účtu jen
    // funkcí `stopAdd` v konfiguraci a jen s nepovinným SL. Zvětšení množství SL u brokera zatím neověřené proti burze.
    ...((IS_TEST_SYSTEM && !(ALWAYS && alwaysRequireStop)) || (ALWAYS && features.stopAdd && !alwaysRequireStop) ? { stopAdd: true } : {}),
    systemName: SYSTEM, allowedSystems: LIVE_TRADING ? [SYSTEM] : ['Rithmic Test'],
    ...(ALWAYS ? { liveTrading: {
      requireStop: alwaysRequireStop,
      // Nouzové zastavení ∪ neplatná konfigurace ∪ jiný než jediný nainstalovaný účet (kontrola při každém vstupu).
      problem: () => alwaysSnapshot(account).problem,
      epoch: () => haltNow().generation,
      // Stav a generace z JEDNOHO čtení (Codex 29. 11., 3. kolo, P1-3).
      snapshot: () => alwaysSnapshot(account),
    } } : LIVE_TRADING ? { liveTrading: {
      requireStop: startConsent?.requireStop !== false,
      // Jedna brzda pro oba režimy: nouzové zastavení platí i pro obchod se souhlasem (lucid.sh obchod/obnovit).
      epoch: () => haltNow().generation,
      snapshot: () => { const halt = haltNow(); return { problem: halt.halted ? halt.reason : consentModeProblem(account), epoch: halt.generation }; },
      problem: () => {
        const halt = haltNow();
        if (halt.halted) return halt.reason;
        return consentModeProblem(account);
      },
    } } : {}),
    serverPrice: (symbol, use) => (symbol === CONTRACT ? freshPrice(Date.now(), use) : null),
    closeStore: {
      load(account) {
        const file = join(results, 'closes-' + Buffer.from(JSON.stringify([SYSTEM, account])).toString('base64url') + '.json');
        try { return JSON.parse(readFileSync(file, 'utf8')); }
        catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
      },
      save(account, state) {
        const file = join(results, 'closes-' + Buffer.from(JSON.stringify([SYSTEM, account])).toString('base64url') + '.json');
        mkdirSync(results, { recursive: true });
        writeFileSync(file + '.tmp', JSON.stringify(state), { mode: 0o600 });
        renameSync(file + '.tmp', file);
      },
    },
    replaceMarker: {
      read: () => { try { return JSON.parse(readFileSync(markerFile, 'utf8')) as ReplaceMarkerValue; } catch { return null; } },
      write: (value) => {
        // Čtení značku nemění: dokončení dělení vstupu by ji smazalo, ač záznam ochrany (no-op `save`) zůstal starý —
        // další obchodní start by přišel o vazbu vyplnění ↔ ochrana (Codex 28. 11., bod 3).
        if (READ_ONLY) return;
        if (value === null) { rmSync(markerFile, { force: true }); return; }
        mkdirSync(results, { recursive: true });
        writeFileSync(`${markerFile}.tmp`, JSON.stringify(value));
        renameSync(`${markerFile}.tmp`, markerFile);
      },
    },
    // Kotace (BBO) se neodebírá → `serverQuote` se nezapojuje (stará kotace by jinak přebila čerstvý obchod).
    serverFreshTrade: (symbol) => (symbol === CONTRACT && feedOpen ? candles.lastPrice(CONTRACT, Date.now(), REDUCE_TRADE_MAX_AGE_MS, PRICE_MAX_LAG_MS) : null),
  });
  };
  if (followerNames.length > 0 && chartAccountName === undefined) throw new Error('Kopírka: s --followers zadej i --account (účet grafu = leader)');
  exec = makeExec(chartAccountName, false);
  for (const name of followerNames) followerExecs.set(name, makeExec(name, true));
  /** Instance účtu podle jména (výchozí účet = `exec`); null = služba ho neobsluhuje. */
  // Nepřipnutý účet grafu (Rithmic Test bez --account) = první účet přihlášení (critic 3. kolo, P2-B).
  const execFor = (name: string | null | undefined): LocalExec | null => (!name ? null : name === chartAccountName || (!exec!.pinned() && name === defaultName()) ? exec : followerExecs.get(name) ?? null);
  /**
   * Potvrzení incidentu ze spárovaného telefonu (Filip 9. 12. 2026). Smí jen tehdy, když služba SAMA ověří čerstvý
   * stav: spojení k účtům a každý účet, který přihlášení vidí, je připojený, flat a nic na něm nepracuje. Tím je
   * „zkontroluj účet u brokera“ hotové bez Macu. S otevřenou pozicí nebo příkazem dál jen na Macu (z telefonu jde
   * pozici zavřít a pak potvrdit). Účty, které přihlášení už nevidí (spálené), se nepočítají — nejde na nich nic otevřít.
   */
  const phoneAckProblem = (): string | null => {
    if (!broker.isConnected()) return 'služba teď nemá spojení k účtům';
    const visible = new Set(accountNames());
    const items: Array<[string, LocalExec]> = [[chartAccountName ?? defaultName() ?? 'účet grafu', exec!], ...followerExecs];
    for (const [name, item] of items) {
      if (item !== exec && !visible.has(name)) continue;
      const state = item.state();
      if (!state.connected) return `${name}: účet není připojený`;
      if (state.positions.some((position) => position.netQuantity !== 0)) return `${name}: má otevřenou pozici`;
      if (state.orders.some((order) => order.status !== 'filled' && order.status !== 'canceled' && order.status !== 'rejected')) return `${name}: má pracující příkaz`;
    }
    return null;
  };
  const phoneAckRefusal = (problem: string): string => `z telefonu jde incident potvrdit, jen když jsou všechny účty flat bez příkazů (${problem}) — zavři pozici, nebo potvrď na Macu`;
  /**
   * Blokující incidenty adaptéru bez čísla účtu od startu: zdědí je instance, která vznikne později (§27 bod 1, P2-11).
   */
  const globalIncidents: RithmicIncident[] = [];
  /** Dozapojení instance vzniklé za běhu (incident z minula, automatika, odběry) — nastaví se po startu. */
  let lateInstanceSetup: ((name: string, item: LocalExec) => void) | null = null;
  /**
   * Všechny účty přihlášení (§27 bod 1): instance účtu vznikne a připojí se synchronně — při startu z trvalé tabulky
   * čísel (PŘED přihlášením) a pro účet viděný poprvé v háčku brokera (PŘED výchozím stavem a incidenty).
   */
  const ensureExec = (name: string): void => {
    if (!ALL_ACCOUNTS || execFor(name) || name === UNVERIFIED_ACCOUNT || !/^[A-Za-z0-9@._+\-/]{1,120}$/.test(name)) return;
    const item = makeExec(name, true);
    followerExecs.set(name, item);
    item.attach();
    for (const incident of globalIncidents) item.onIncident(incident);
    console.log(`[účty] ${name}: účet přihlášení obsluhovaný službou (samostatný obchod i kopírka)`);
    lateInstanceSetup?.(name, item);
  };
  if (ALL_ACCOUNTS) {
    for (const entry of entries) if (entry.system === SYSTEM) ensureExec(entry.accountId);
    onAccountsHook = (names) => { for (const name of names) ensureExec(name); saveKnownAccounts(names); };
  }
  /**
   * Obsluhované účty (leader + followeři) pro posouzení konce běhu a předání (1. 12. 2026). Ruční pozice na účtu, který
   * služba neobsluhuje (nově koupený), restart neblokuje — služba na něj nic nezapsala. null = identita leadera nejde
   * ověřit (skutečný účet) nebo ho přihlášení nevidí → nejde posoudit = riziko.
   */
  /**
   * Výchozí účet zmizel z přihlášení (8. 12. 2026: propka spálený účet odebrala, `remove_account_from_user`). Přihlášení
   * má účty, ale výchozí mezi nimi není — ani tato, ani nová služba na něj nic nezapíše a nic na něm neuvidí. Předání
   * (restart s jiným výchozím účtem) pak nesmí stát na tomto účtu, jinak by šla služba vyměnit jen ručním zastavením.
   */
  const leadGone = (): boolean => ALL_ACCOUNTS && chartAccountName !== undefined && chartAccountName !== UNVERIFIED_ACCOUNT
    && (exec?.ownAccountId() ?? null) === null && sessionAccounts().length > 0 && !sessionAccounts().includes(chartAccountName);
  const servedIds = (): number[] | null => {
    const lead = exec?.ownAccountId() ?? null;
    if (lead === null && (exec?.pinned() ?? false) && !leadGone()) return null;
    const ids = [lead, ...[...followerExecs.values()].map((item) => item.ownAccountId())].filter((id): id is number => typeof id === 'number');
    return ids.length > 0 ? ids : null;
  };
  /** Výchozí účet zmizel a služba za něj sama nevybere: účty, ze kterých má vybrat člověk v appce (prázdné = neptat se). */
  let defaultAsk: { at: number; accounts: string[] } = { at: 0, accounts: [] };
  const defaultAccountChoices = (): string[] => {
    if (!installedRawOk || !leadGone()) return [];
    // Zdroje jsou na disku a seznam účtů se skládá každou sekundu → posoudit nejvýš jednou za 15 s.
    if (Date.now() - defaultAsk.at >= 15_000) defaultAsk = { at: Date.now(), accounts: resolveDefaultAccount({ installed: chartAccountName ?? installedRawOk.account, known: { accounts: sessionAccounts(), at: Date.now() }, ...defaultSources(), now: Date.now() }).ask ?? [] };
    return defaultAsk.accounts;
  };
  exec.attach();
  for (const item of followerExecs.values()) item.attach();
  // ── Záznam obchodů pro deník (7. 12. 2026) ── služba obchody jen POZORUJE a hotové drží na disku; appka si je
  // vyzvedne (`trade-journal`) a uloží do historie. Nic neposílá brokerovi a nic neautorizuje (INV-UI-01/03);
  // chyba záznamu se jen vypíše. Na zkušebním systému jen s `--trade-journal` (smyšlený trh do deníku nepatří).
  const tradeJournalFile = join(results, `trade-journal-${SYSTEM.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.json`);
  const tradeRecordsFile = tradeJournalFile.replace(/\.json$/, '-records.jsonl');
  let journalStateNext: string | null = null;
  let journalStateWriting = false;
  if (!IS_TEST_SYSTEM || process.argv.includes('--trade-journal')) {
    try {
      const recorder = new TradeRecorder({
        system: SYSTEM, environment: broker.environment,
        accountName: (id) => broker.accountName(id),
        executionNet: (id, symbol) => broker.executionNet(id, symbol),
        roleOf: (id, orderId) => {
          for (const bracket of broker.listBrackets(id)) {
            if (bracket.entryId === orderId) return 'entry';
            const leg = bracket.legs.find((item) => item.orderId === orderId);
            if (leg) return leg.role === 'stop' || leg.role === 'target' ? leg.role : null;
          }
          return null;
        },
        feeRate: (id, symbol) => broker.commissionRate?.(id, symbol) ?? null,
        cash: (id) => broker.accountMoney?.(id)?.cash ?? null,
        copyLeader: (account, symbol) => copier?.episodeLeaderOf(account, symbol) ?? null,
        store: {
          loadState: () => { try { return JSON.parse(readFileSync(tradeJournalFile, 'utf8')); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; } },
          // Průběžný stav se píše asynchronně a slučuje se (poslední vyhrává) — obchodní smyčka na disk nečeká.
          // Při ukončení (`sync`) hned a trvanlivě.
          saveState: (state, sync) => {
            const text = JSON.stringify(state);
            if (sync) { mkdirSync(results, { recursive: true }); writeFileDurable(tradeJournalFile, text); journalStateNext = null; return; }
            journalStateNext = text;
            if (journalStateWriting) return;
            journalStateWriting = true;
            void (async () => {
              try {
                while (journalStateNext !== null) {
                  const body = journalStateNext;
                  journalStateNext = null;
                  await mkdir(results, { recursive: true });
                  await writeFile(`${tradeJournalFile}.tmp`, body, { mode: 0o600 });
                  await rename(`${tradeJournalFile}.tmp`, tradeJournalFile);
                }
              } catch (error) { console.error(`[deník] Stav záznamu obchodů nejde uložit (${error instanceof Error ? error.message : String(error)}).`); }
              finally { journalStateWriting = false; }
            })();
          },
          loadRecords: () => {
            let raw: string;
            try { raw = readFileSync(tradeRecordsFile, 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
            // Nedopsaný poslední řádek (pád uprostřed zápisu) se přeskočí.
            return raw.split('\n').flatMap((line) => { if (!line.trim()) return []; try { return [JSON.parse(line) as unknown]; } catch { return []; } });
          },
          appendRecord: (record) => { mkdirSync(results, { recursive: true }); appendFileSync(tradeRecordsFile, `\n${JSON.stringify(record)}\n`, { mode: 0o600 }); },
          replaceRecords: (records) => {
            mkdirSync(results, { recursive: true });
            writeFileSync(`${tradeRecordsFile}.tmp`, records.map((record) => `${JSON.stringify(record)}\n`).join(''), { mode: 0o600 });
            renameSync(`${tradeRecordsFile}.tmp`, tradeRecordsFile);
          },
        },
        newEpoch: () => randomBytes(8).toString('hex'),
        log: (text) => console.log(`[deník] ${text}`),
      });
      broker.subscribe((event) => recorder.onEvent(event));
      recorder.subscribe(() => { try { broadcast({ type: 'trade-journal', ...recorder.head() }); } catch { /* jen oznámení */ } });
      tradeRecorder = recorder;
    } catch (error) {
      console.error(`[deník] Záznam obchodů neběží (${error instanceof Error ? error.message : String(error)}) — obchodování to neovlivní.`);
    }
  }
  await broker.start();
  // Vynucené odhlášení / odmítnutí během startu: blokace je zapsaná — automatiku nespouštět, start ukončit.
  if (pendingJobHold) throw new Error(`během startu: ${pendingJobHold}`);
  // Přechod ze staré verze (čísla účtů jen v paměti): starý záznam ochrany patří prvnímu číslu. Na skutečném účtu
  // s platnou instalací psala stará verze JEN na nainstalovaný účet a ten dostává číslo jako první (`preferAccount`) —
  // přechod je tak jednoznačný i s dalším účtem v relaci (1. 12. 2026, druhý Lucid účet). Jinak s víc účty nespustit,
  // dokud to člověk neověří (Codex 10).
  if (registryHeld) {
    const firstName = broker.accountName(RITHMIC_ACCOUNT_ID_BASE + 1);
    const provenOwner = installedOk !== null && firstName === installedOk.account;
    if (broker.accountIds().length > 1 && !provenOwner) { broker.stop(); throw new Error(`Přihlášení má víc účtů a záznam ochrany (${protectionFile}) vznikl bez trvalých čísel účtů — ověř u brokera, že účty nemají otevřené pozice a příkazy z appky, záznam přesuň stranou a spusť znovu (čísla účtů se neuložila)`); }
    registryHeld = false;
    writeRegistry(entries, revision);
  }
  await refreshLimits();
  let publishedAccounts = '';
  setInterval(() => {
    const at = Date.now();
    const feed = freshPrice(at) !== null;
    // Realizovaný P&L účtu POHLEDU z PnL streamu (jen zobrazení v liště grafu — nic se podle něj nerozhoduje).
    broadcastByView((name) => {
      const id = name === defaultName() ? chartId() : idOfName(name);
      const pnl = id === undefined || id < 0 ? null : broker.accountClosedPnl?.(id) ?? null;
      const fees = moneyOf(id)?.fees;
      return { type: 'beat', at, feed, pnl: pnl ? { closed: pnl.closedPnl, at: pnl.at, ...(fees !== undefined ? { fees } : {}) } : null };
    });
    // Seznam účtů přihlášení (lišta LIVE) jen při změně.
    const list = accountsList();
    const defaultChoices = defaultAccountChoices();
    const key = JSON.stringify([list, defaultChoices]);
    if (key !== publishedAccounts) { publishedAccounts = key; broadcast({ type: 'accounts', accounts: list, defaultChoices }); }
    // A stalled RMS refresh can expire even while the market feed remains active.
    publishLimits();
  }, 1_000).unref();
  // Jen kontrola, ZDA je čas číst (rozestupy a strop hlídá refreshLimits) — samotný dotaz odejde po přihlášení, po oznámení změny účtu od Rithmicu a jinak jen jako pojistka jednou za 6 hodin.
  setInterval(() => void refreshLimits(), 15_000).unref();
  if (!READ_ONLY && !LIVE_TRADING && broker.environment !== 'demo') throw new Error('Adaptér není v demo prostředí — končím');
  // Změna zastavení zvenčí (terminál, dopsání čekajícího zastavení) a schopnost zavřít: klientům změnou stavu, ne až po
  // přepojení (critic 29. 11., UI P3-2 / P2-5). Jen zobrazení — vstupy i zavření ověřuje služba vždy znovu.
  if (LIVE_TRADING && !IS_TEST_SYSTEM) {
    const haltKey = () => { const halt = haltNow(); return `${halt.halted}:${halt.generation}`; };
    // Po spojeních: zastavení je společné, schopnost zavřít podle účtu pohledu (§27 bod 8).
    const publishedHalt = new WeakMap<WebSocket, string>();
    setInterval(() => {
      // Jen zobrazení: chyba tady nesmí shodit službu (critic 29. 11., P3).
      try {
        const halt = haltKey();
        for (const socket of clients) {
          if (socket.readyState !== WebSocket.OPEN) continue;
          const name = viewName(socket);
          const close = closeBlockedFor(name);
          const key = `${halt}|${close}`;
          if (!publishedHalt.has(socket)) { publishedHalt.set(socket, key); continue; }
          if (publishedHalt.get(socket) === key) continue;
          publishedHalt.set(socket, key);
          socket.send(JSON.stringify({ type: 'trading-halt', tradingHalt: haltNow(), closeBlocked: close, ...(ALWAYS ? { tradingBlocked: tradingBlockedFor(name) } : {}) }));
        }
      } catch (error) { console.error(`[obchod] rozeslání stavu zastavení selhalo: ${error instanceof Error ? error.message : String(error)}`); }
    }, 2_000).unref();
  }
  if (ALWAYS) {
    // Stále připravený obchod: žádná věta ani souhlas. Problém (účet, konfigurace, zastavení) nové vstupy jen zastaví —
    // služba běží dál (čtení, zavírání, správa ochrany), nekončí a launchd ji nerestartuje ve smyčce.
    const problem = alwaysSnapshot().problem;
    // Důvod blokace i na prázdném účtu (bez čekajících příkazů se incident nezaloží) — klientům změnou stavu.
    const publishedBlock = new WeakMap<WebSocket, string | null>();
    setInterval(() => {
      exec?.checkConsent();
      for (const item of followerExecs.values()) item.checkConsent();
      for (const socket of clients) {
        if (socket.readyState !== WebSocket.OPEN) continue;
        const now = tradingBlockedFor(viewName(socket));
        if (publishedBlock.has(socket) && publishedBlock.get(socket) === now) continue;
        const first = !publishedBlock.has(socket);
        publishedBlock.set(socket, now);
        if (!first) socket.send(JSON.stringify({ type: 'trading-blocked', tradingBlocked: now }));
      }
    }, 10_000).unref();
    const cfg = tradingConfig?.ok ? tradingConfig.config : null;
    console.log(problem
      ? `\n*** SKUTEČNÝ ÚČET ${SYSTEM}: nové vstupy STOJÍ — ${problem} (${installedAccount && accountWriteProblem(installedAccount, sessionAccounts()) ? 'ZAVŘÍT ANI SL/TP z appky NEJDE — R|Trader' : 'zavřít a SL/TP jdou'}) ***\n`
      : `\n*** SKUTEČNÝ ÚČET ${SYSTEM} / ${cfg!.account}: obchod připravený · strop ${cfg!.maxQuantity === 'rms' ? 'podle RMS' : cfg!.maxQuantity + ' ks'} · SL ${cfg!.requireStop ? 'povinný' : 'nepovinný'} ***\n`);
  } else if (LIVE_TRADING) {
    // Až teď je znám účet přihlášení. Bez platného souhlasu služba vůbec nepoběží (ne „poběží a uvidí se").
    // Účet z lucid.env musí být PŘESNĚ jediný účet relace už při startu — věta pak potvrzuje tentýž účet, který hlídá
    // každý zápis (Codex 29. 11., 5. kolo, P1-2).
    const identity = installedAccount ? accountWriteProblem(installedAccount, sessionAccounts()) : null;
    // Zavírání: identita nainstalovaného účtu stačí (další účty relace nevadí — 1. 12. 2026, critic nález 8).
    const problem = identity ?? (CLOSE_ONLY ? (installedOk ? null : 'nainstalovaný účet nejde ověřit') : consentProblem());
    if (problem) { broker.stop(); throw new Error(`${CLOSE_ONLY ? 'Režim jen pro zavírání nejde spustit' : 'Obchodování na skutečném účtu není povolené'}: ${problem}`); }
    const account = CLOSE_ONLY ? installedOk!.account : startConsent!.account;
    // Souhlas verze 3 (kopírka): věta se všemi účty, stejná jako při vydání souhlasu.
    const phrase = CLOSE_ONLY ? `ZAVIRAT ${account}` : liveConsentPhrase(startConsent!.version === 3 && startConsent!.accounts ? startConsent!.accounts : account);
    console.log(`\nSlužba je přihlášená k ${SYSTEM}, účet ${account}. ${CLOSE_ONLY ? 'Z appky půjde na SKUTEČNÉM účtu jen zavírat, rušit vlastní příkazy a spravovat SL/TP.' : 'Příkazy z appky půjdou na SKUTEČNÝ účet.'}`);
    console.log('Ochranu (SL/TP) zadanou odsud ruš tady; když pozici zavřeš v jiné platformě, zruš i její ochranu.');
    if (resumeWithTouch) {
      if (JSON.stringify(readConsent()) !== JSON.stringify(startConsent)) throw new Error('Souhlas se od potvrzení změnil.');
    } else {
      const typed = await new Promise<string>((resolve) => {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        rl.on('SIGINT', () => onSignal('SIGINT'));
        rl.question(`Pro spuštění opiš přesně:  ${phrase}\n> `, (answer) => { rl.close(); resolve(answer.trim()); });
      });
      if (typed !== phrase) { broker.stop(); throw new Error('Věta nesouhlasí — služba se nespustila.'); }
    }
    setInterval(() => { exec?.checkConsent(); for (const item of followerExecs.values()) item.checkConsent(); }, 10_000).unref();
    console.log(CLOSE_ONLY
      ? `\n*** SKUTEČNÝ ÚČET ${SYSTEM} / ${account}: JEN ZAVÍRÁNÍ (vstupy vypnuté) ***\n`
      : `\n*** SKUTEČNÝ ÚČET: příkazy z appky půjdou na ${SYSTEM} / ${account} · strop ${startConsent!.maxQuantity === 'rms' ? 'podle RMS' : startConsent!.maxQuantity + ' ks'} · SL ${startConsent!.requireStop ? 'povinný' : 'nepovinný'} · souhlas do ${new Date(startConsent!.expiresAt).toLocaleString('cs-CZ')} ***\n`);
  }
  // Od teď může služba zapisovat (příkazy z appky, automatika): pád je nebezpečný konec.
  // Uložit i tehdy, když se stav nemění, ale předchozí zápis selhal (zavírání je `running` od začátku a dočasná chyba
  // disku při startu by jinak skryla celý běh — Codex 28. 11., 2. kolo, P1-3).
  if (runRecord && (markRunning(runRecord, runId) !== runRecord || !runSaved)) {
    const next = markRunning(runRecord, runId);
    try { saveRun(next); }
    catch (error) {
      if (runMode === 'trade') { broker.stop(); throw new Error(`záznam běhu nejde uložit (${(error as Error).message}) — obchod nespouštím`); }
      console.error(`[běh] POZOR: záznam běhu nejde uložit (${(error as Error).message}) — pád tohoto běhu příští start nepozná`);
      runRecord = next;
    }
  }
  acceptingWrites = true;
  // Trvalý incident z předchozího běhu: blokuje nové vstupy, dokud ho člověk na Macu nepotvrdí (i ve čtení se ukáže).
  // Značka běhu je na ZAČÁTKU textu: blokace se zkracuje na 240 znaků a značka nesmí odpadnout (Codex 28. 11., bod 8).
  const runIncidentTag = (): string | null => (runRecord?.openIncident && runMode !== 'test' ? `[běh ${runRecord.openIncident.id}]` : null);
  // Lepivá blokace v LocalExec: incident z minula nepřepíše blokaci, kterou vyvolal start (např. `flatten-interrupted`),
  // a po jejím potvrzení se ukáže hned znovu, ve stejném kroku (potvrzení cizí karty ho nesmaže).
  {
    const tag = runIncidentTag();
    if (tag) {
      if (exec.state().blocked !== null) console.log(`[běh] incident z minulého běhu čeká za jinou blokací: ${runRecord!.openIncident!.message}`);
      exec.holdBlock({ kind: 'previous-run-unsafe', message: `${tag} ${runRecord!.openIncident!.message}`, at: runRecord!.openIncident!.at });
      // Followeři kopírky stejně: po pádu se jejich čekající kopie ruší (instance sama, `previous-run`) a nové kopie
      // stojí do potvrzení na Macu (critic 1. 12., nález 2).
      for (const item of followerExecs.values()) item.holdBlock({ kind: 'previous-run-unsafe', message: `${tag} ${runRecord!.openIncident!.message}`, at: runRecord!.openIncident!.at });
    }
  }
  // Samočinné zápisy služby až teď: účet je potvrzený (u skutečného účtu opsanou větou). V režimu jen pro čtení nikdy.
  if (!READ_ONLY) exec.enableAutomation();
  if (!READ_ONLY) for (const item of followerExecs.values()) item.enableAutomation();
  // Stav instance jen spojením, která se na její účet dívají (§27 bod 8; starý klient = výchozí účet).
  const subscribeState = (name: string | undefined, item: LocalExec): void => {
    item.subscribe((state) => { const message = JSON.stringify({ type: 'state', state }); for (const socket of clients) if (socket.readyState === WebSocket.OPEN && viewName(socket) === (name ?? defaultName())) socket.send(message); });
  };
  subscribeState(chartAccountName === UNVERIFIED_ACCOUNT ? undefined : chartAccountName, exec);
  if (ALL_ACCOUNTS) for (const [name, item] of followerExecs) subscribeState(name, item);

  // ── Kopírka ────────────────────────────────────────────────────────────────────────────────────────────────────
  let copierBroadcast: ReturnType<typeof setTimeout> | null = null;
  /** Stav kopírky do appky nejvýš jednou za 50 ms (mění se s každou zprávou účtů skupiny). */
  const pushCopier = () => {
    if (copierBroadcast) return;
    copierBroadcast = setTimeout(() => { copierBroadcast = null; if (copier) broadcast({ type: 'copier', status: copier.status() }); }, 50);
  };
  const copierFile = join(results, `copier-${SYSTEM.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.json`);
  /**
   * Kopírka neběží (nevznikla), ale její trvalý stav existuje: rozpracovaná kopie, nejistý zápis, incident nebo nečitelný
   * soubor = riziko pro konec běhu a předání (critic 1. 12., 2. kolo, nález 3). Běžící kopírka se posuzuje sama.
   */
  const copierFileProblem = (options: { incidents?: boolean } = {}): string | null => {
    if (copier) return null;
    let raw: unknown = null;
    try { raw = JSON.parse(readFileSync(copierFile, 'utf8')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; raw = { version: -1 }; }
    return copierInstallProblem(raw, options);
  };
  /**
   * Kopírka neběží (§27 bod 6): nečitelný soubor = nové samostatné vstupy jen na výchozím účtu; čitelný soubor
   * s rozpracovanou kopií nebo nejistým zápisem = ty účty stojí.
   */
  const copierlessSoloProblem = (account: string): string | null => {
    if (copier || account === chartAccountName) return null;
    let raw: unknown = null;
    try { raw = JSON.parse(readFileSync(copierFile, 'utf8')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; return 'stav kopírky nejde přečíst — nové vstupy jen na výchozím účtu'; }
    const durable = raw as { episode?: { accounts?: Record<string, unknown> } | null; ledger?: Array<{ account?: unknown; state?: unknown }> } | null;
    if (durable?.episode?.accounts && Object.prototype.hasOwnProperty.call(durable.episode.accounts, account)) return 'účet má kopii z kopírky, která teď neběží — nové vstupy stojí';
    if (Array.isArray(durable?.ledger) && durable!.ledger!.some((entry) => entry?.account === account && (entry.state === 'unknown' || entry.state === 'sent'))) return 'zápis kopírky na účet má neznámý výsledek — nové vstupy stojí';
    return null;
  };
  if (followerExecs.size > 0 && !ALL_ACCOUNTS) {
    const loginNames = new Set(accountNames());
    for (const name of followerExecs.keys()) if (!loginNames.has(name)) console.log(`[kopírka] POZOR: přihlášení nevidí účet ${name} — kopírka ho bude hlásit jako neověřitelný`);
    const chartName = broker.accountName(chartId()) ?? null;
    // Stálá služba pod launchd nesmí skončit (restart ve smyčce): bez účtu grafu kopírka jen neběží, followeři bez ní
    // nedostanou nové riziko (`writeGate`), zavírat a spravovat SL/TP jde.
    if (!chartName || followerExecs.has(chartName)) {
      const why = !chartName ? 'účet grafu není v přihlášení' : 'účet grafu nesmí být zároveň follower';
      if (!ALWAYS) { broker.stop(); throw new Error(`Kopírka: ${why}`); }
      console.error(`[kopírka] NEBĚŽÍ: ${why} — nové kopie nejdou, zavírání a SL/TP followerů ano`);
    }
  }
  if ((followerExecs.size > 0 || ALL_ACCOUNTS) && (() => { const name = broker.accountName(chartId()); return !!name && !followerExecs.has(name); })()) {
    const chartName = broker.accountName(chartId())!;
    const portOf = (name: string, item: LocalExec): CopierAccountPort => ({
      account: name,
      execute: (command, context) => item.execute(command, context),
      state: () => item.state(),
      executionNet: (symbol) => { const id = item.ownAccountId(); return id === null ? null : broker.executionNet(id, symbol); },
      hasPendingWrites: (symbol) => { const id = item.ownAccountId(); return id === null ? true : broker.hasPendingWrites(id, symbol); },
      available: () => item.ownAccountId() !== null,
      accountId: () => item.ownAccountId(),
      routeEpoch: () => { const id = item.ownAccountId(); return id === null ? null : broker.routeEpoch?.(id) ?? null; },
      ownLegIds: () => { const id = item.ownAccountId(); return new Set(id === null ? [] : broker.listBrackets(id).flatMap((bracket) => bracket.legs.map((leg) => leg.orderId))); },
    });
    const ports = new Map<string, CopierAccountPort>([[chartName, portOf(chartName, exec)], ...[...followerExecs].map(([name, item]) => [name, portOf(name, item)] as [string, CopierAccountPort])]);
    // Všechny účty (§27 bod 11): port i pro instanci vzniklou za běhu; do skupin jen účty AKTUÁLNÍHO přihlášení.
    const portFor = (name: string): CopierAccountPort | null => {
      const known = ports.get(name);
      if (known) return known;
      const item = ALL_ACCOUNTS ? execFor(name) : null;
      if (!item) return null;
      const created = portOf(name, item);
      ports.set(name, created);
      return created;
    };
    // Poškozený / nečitelný soubor kopírky nesmí ukončit službu (launchd by ji restartoval ve smyčce a leader by přišel
    // o zavírání z appky — critic 1. 12., 2. kolo, nález 2). Kopírka pak neběží: followeři nové riziko nedostanou
    // (`writeGate`), trvalý stav kopírky se započítá do konce běhu a předání (`copierFileProblem`).
    try {
    copier = new RithmicCopier({
      store: fileCopierStore(copierFile),
      // Vypnutí, které obsluha sama nezvolila (incident, spojení, souhlas, zastavení), do telefonu: 9. 12. 2026 se
      // kopírka vypnula incidentem, nikdo si toho nevšiml a další obchod šel jen na leadera.
      onDisarm: (reason) => {
        if (!copierDisarmNeedsAlert(reason)) return;
        alertWatch?.notifyService('copier-disarmed', `Kopírka se vypnula: ${reason}. Další obchody se nekopírují — zkontroluj účty a zapni ji znovu.`);
      },
      port: (name) => portFor(name),
      chartAccount: chartName,
      accountNames: () => (ALL_ACCOUNTS ? accountNames().filter((name) => execFor(name) !== null) : [...ports.keys()]),
      anyLeader: ALL_ACCOUNTS,
      // Samostatný příkaz na cestě = účet nejde zařadit do zapnutí (§26 bod 6). Všechny účty: bez načtených limitů RMS
      // by kopie neodešla → zapnutí čeká, až se načtou (vyžádá je; critic P2-4).
      accountBusy: (name) => {
        if (refreshingAccounts) return 'služba právě načítá účty';
        if ((soloActive.get(name) ?? 0) > 0) return 'na účtu právě běží samostatný příkaz';
        if (ALL_ACCOUNTS && !limitsFor(name)) {
          // Pravdivý důvod (jen text, brána blokuje stejně): vyčerpaný rozpočet se „za chvíli“ neuvolní. Nahlédnutí PŘED
          // vyžádáním čtení (to utrácí hned) a ne u čtení, které právě letí — to by vypadalo jako vyčerpaný rozpočet.
          const budget = limitSlots.get(name)?.loading ? null : limitsBudgetProblem(name === defaultName());
          wantLimits(name); void refreshLimits();
          return budget ?? 'limity RMS účtu ještě nejsou načtené — zkus zapnout za chvíli';
        }
        // Zapnutí s limity těsně před vypršením by kopie za chvíli zastavilo (limity starší než 7 h = vstup neodejde):
        // poslední hodinu platnosti zapnutí počká na nové čtení (5. 12. 2026; jen přísnější, INV-ARM-01).
        if (ALL_ACCOUNTS && limitsExpiringSoon(name)) {
          const budget = limitSlots.get(name)?.loading ? null : limitsBudgetProblem(name === defaultName());
          wantLimits(name); void refreshLimits();
          return budget ?? 'limity RMS účtu brzy vyprší — načítám nové, zkus zapnout za chvíli';
        }
        return null;
      },
      symbols: () => [CONTRACT],
      consentProblem: (account) => {
        if (!LIVE_TRADING) return null;
        if (CLOSE_ONLY) return 'služba běží jen pro zavírání';
        // Stálá služba: zastavení ∪ konfigurace ∪ kód ∪ identita, pro každý účet skupiny zvlášť (1. 12. 2026).
        if (ALWAYS) return alwaysSnapshot(account).problem;
        return liveTradingConsentProblem(readConsent(), { system: SYSTEM, user: creds.user, accounts: accountNames(), now: Date.now(), account });
      },
      tradingProblem: () => {
        if (CLOSE_ONLY) return 'služba běží jen pro zavírání (--close-only) — kopírku nejde zapnout';
        if (draining) return 'probíhá restart služby';
        // Nouzové zastavení vypne i kopírku (a nepustí ji zapnout); po „Povolit obchod“ se zapíná ručně.
        if (LIVE_TRADING && !IS_TEST_SYSTEM) { const halt = haltNow(); if (halt.halted) return `nouzové zastavení: ${halt.reason}`; }
        return null;
      },
      // Generace zastavení: změna od zapnutí (i zapnutí a hned vypnutí) kopírku vypne (critic 1. 12., nález 3a).
      ...(LIVE_TRADING && !IS_TEST_SYSTEM ? { safetyEpoch: () => haltNow().generation } : {}),
      // Zapnutí vyprší 5 min před denní pauzou CME (16:00 Chicago, DST) — denní SL/TP burza na konci session ruší.
      armExpiresAt: (at) => cmeDailyHaltWindow(at, 0).haltStartAt - 5 * 60_000,
      sessionEndAt: (at) => tradovateSessionEndAt(at),
      log: (line) => console.log(line),
      onChange: () => pushCopier(),
    });
    } catch (error) {
      copier = null;
      console.error(`[kopírka] NEBĚŽÍ: stav kopírky nejde načíst (${(error as Error).message}) — nové kopie nejdou, zavírání a SL/TP followerů ano; oprav nebo přesuň ${copierFile} a restartuj`);
    }
  }
  if (copier) {
    const chartName = broker.accountName(chartId())!;
    // Obnovená kopie bez incidentu z minulého běhu (instance followerů ji tedy samy nezruší): čekající kopie ruší
    // kopírka — rušení má vždy právě jednoho vlastníka (critic 1. 12., 2. kolo, nález 3).
    // Instance followera ruší po pádu jen ve stálé službě (`cancelPendingOnStop: 'previous-run'`); jinde vždy kopírka
    // (critic 1. 12., 3. kolo, B).
    if (!(ALWAYS && runIncidentTag())) copier.ownRestoredCancels();
    const kick = () => { void copier?.evaluate(); };
    exec.subscribe(kick);
    exec.subscribe(pushCopier);
    for (const item of followerExecs.values()) { item.subscribe(kick); item.subscribe(pushCopier); }
    copierKick = kick;
    setInterval(kick, 250).unref();
    // Čerstvost pro appku: stav i bez změny každých 5 s (appka bez čerstvého stavu nepustí zapnutí, INV-FRESH-03).
    setInterval(() => { if (copier) broadcast({ type: 'copier', status: copier.status() }); }, 5_000).unref();
    const status = copier.status();
    console.log(`[kopírka] připravená (VYPNUTO): účet grafu ${chartName}, followeři ${[...followerExecs.keys()].join(', ')}; skupin ${status.groups.length}${status.incident ? ` · INCIDENT: ${status.incident.message}` : ''}`);
  }

  // Instance vzniklá za běhu (nový účet po přihlášení, §27 bod 1): incident z minula, automatika, stav a kopírka.
  lateInstanceSetup = (name, item) => {
    const tag = runIncidentTag();
    if (tag) item.holdBlock({ kind: 'previous-run-unsafe', message: `${tag} ${runRecord!.openIncident!.message}`, at: runRecord!.openIncident!.at });
    if (!READ_ONLY) item.enableAutomation();
    subscribeState(name, item);
    if (copier && copierKick) { item.subscribe(copierKick); item.subscribe(pushCopier); }
  };

  // Přístup: Origin (proti cizí webové stránce) A token (proti komukoli jinému v síti — Origin si
  // neprohlížečový klient nastaví sám). Token je v souboru jen pro tohoto uživatele a v odkazu.
  // Rithmic Test má VLASTNÍ klíč: skripty a stránky pro test (nightSuite, measure*, QA) tak neznají klíč ke skutečnému účtu.
  const tokenPath = join(results, IS_TEST_SYSTEM ? 'dev-token-rithmic-test' : 'dev-token');
  let token = '';
  try {
    token = readFileSync(tokenPath, 'utf8').trim();
  } catch {
    // první spuštění
  }
  if (!/^[A-Za-z0-9_-]{32,}$/.test(token)) {
    token = randomBytes(24).toString('base64url');
    mkdirSync(results, { recursive: true });
    writeFileSync(tokenPath, token, { mode: 0o600 });
  }
  chmodSync(tokenPath, 0o600); // i když soubor už existoval s volnějšími právy
  const tokenOk = (given: string | null): boolean => {
    if (!given) return false;
    const a = Buffer.from(given);
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const server = new WebSocketServer({
    host: '127.0.0.1', port: PORT, maxPayload: 16 * 1024,
    verifyClient: ({ origin, req }: { origin?: string; req: { url?: string } }) =>
      Boolean(origin && ALLOWED_ORIGINS.has(origin)) && tokenOk(new globalThis.URL(req.url ?? '/', 'http://x').searchParams.get('token')),
  });
  /**
   * Kdo je na druhém konci: tento Mac (klíč ze souboru, vše včetně správy zařízení), nebo spárované zařízení
   * (telefon) se svým rozsahem. Rozsah je jen PRVNÍ síto — každý příkaz dál ověřuje služba.
   */
  interface ClientAccess { scope: DeviceScope; local: boolean; label: string; deviceId?: string }
  function restartBudgetAvailable(): boolean {
    const now = Date.now();
    try {
      const stored = JSON.parse(readFileSync(budgetFile, 'utf8'));
      const logins: unknown = JSON.parse(readFileSync(loginWindowFile, 'utf8'));
      if (!Array.isArray(logins) || !logins.every(Number.isFinite)) return false;
      // Nástupce stálé služby běží pod launchd se stropy služby (400/týden, 12/h) — počítat proti NIM, ne proti ručním
      // 450/20 (Codex 29. 11., 3. kolo, P1-5; critic P2-3). Podle `ALWAYS`, ne podle stropu TOHOTO běhu: i ruční běh
      // `--always-trading` předává launchd službě (critic 3. 12.). Dva dotazy: seznam účtů + jedno čtení limitů. Čtení
      // výchozího účtu má navíc vlastní rezervu: těsně pod stropem se nástupce přihlásí, ale jeho limity už nepřečte
      // (stejně jako by je neobnovil předchůdce) — vstupy pak stojí, zavírání ne.
      const successorWeeklyCap = ALWAYS ? RMS_SERVICE_WEEKLY_CAP : RMS_QUERY_WEEKLY_CAP;
      const first = spendRmsQuery(stored, now, successorWeeklyCap);
      return successorBudgetOk({
        now, weeklyAllowedTwice: first.allowed && spendRmsQuery(first.state, now, successorWeeklyCap).allowed,
        recentAccountLogins: logins as number[], accountLoginCap: ALWAYS ? RMS_READ_ONLY_LOGINS_PER_HOUR_CAP : RMS_LOGINS_PER_HOUR_CAP,
        // Nástupce se musí přihlásit i ke cenám a historii (dvě přihlášení ve vlastním okně) — Codex 29. 11., v3 P1-7.
        // Okno cen a historie z DISKU (nástupce startuje z něj; nečitelné = žádné předání).
        recentPlantLogins: (() => { const stored: unknown = JSON.parse(readFileSync(plantWindowFile, 'utf8')); if (!Array.isArray(stored) || !stored.every(Number.isFinite)) throw new Error('okno cen'); return stored as number[]; })(), plantLoginCap: PLANT_LOGINS_PER_HOUR,
      });
    } catch { return false; }
  }
  /** Příkazy kopírky z appky. Vrací nový stav kopírky (nebo výsledek zavření / důvody, proč nejde zapnout). */
  async function handleCopierCommand(command: Record<string, unknown>, access: { scope: DeviceScope; local: boolean; label?: string }): Promise<unknown> {
    const active = copier!;
    const who = access.local ? 'tento Mac' : access.label ?? 'zařízení';
    const full = () => { if (access.scope !== 'full') throw new Error('toto zařízení smí kopírku jen vypnout nebo zavřít pozice'); };
    switch (command.op) {
      case 'copier-status': return active.status();
      case 'copier-disarm': active.disarm(`ručně (${who})`); return active.status();
      case 'copier-kill': active.kill(`kill switch (${who})`); return active.status();
      case 'copier-lock-day': { const done = active.lockDay(); if (!done.ok) throw new Error(done.error); return active.status(); }
      case 'copier-flatten': {
        if (access.scope === 'read') throw new Error('toto zařízení je spárované jen pro čtení');
        if (typeof command.groupId !== 'string') throw new Error('chybí skupina, kterou zavřít');
        // Neplatný účet nesmí z „zavřít účet“ udělat „zavřít celou skupinu“ (Codex).
        if (command.account !== undefined && typeof command.account !== 'string') throw new Error('neplatný účet — nic se nezavřelo');
        const account = typeof command.account === 'string' ? command.account : null;
        const members = Array.isArray(command.members) && command.members.every((item) => typeof item === 'string') ? command.members as string[] : undefined;
        // Zavření celé skupiny jen s potvrzeným seznamem členů (starší klient nesmí zavřít nově přidaný účet — Codex).
        if (account === null && !members) throw new Error('zavření skupiny vyžaduje potvrzený seznam účtů — obnov appku; nic se nezavřelo');
        const summary = await active.flattenAccounts(command.groupId, CONTRACT, account, members);
        // Nic neodešlo a některý účet drží pozici na jiném kontraktu → chyba, ne „hotovo“ (critic 15. 12.).
        const refused = summary.results.filter((item) => item.outcome === 'refused' && /zavři u brokera/.test(item.detail ?? ''));
        if (refused.length && summary.results.every((item) => item.outcome === 'skip' || item.outcome === 'refused')) throw new Error(refused.map((item) => `${item.account}: ${item.detail}`).join(' · '));
        return summary;
      }
      case 'copier-arm': {
        full();
        if (READ_ONLY) throw new Error('účet je připojený jen pro čtení');
        if (typeof command.groupId !== 'string') throw new Error('chybí skupina');
        const armed = active.arm(command.groupId, typeof command.expectRevision === 'number' ? command.expectRevision : undefined);
        if (!armed.ok) {
          const blockers = (armed as { blockers: string[] }).blockers;
          // Odmítnutí do logu (3. 12. 2026: zapnutí nešlo a v logu nebylo proč).
          console.log(`[kopírka] zapnutí odmítnuto (${who}): ${blockers.join(' · ')}`);
          return { armed: false, blockers, status: active.status() };
        }
        console.log(`[kopírka] zapnuto (${who})`);
        // Zapnuto s vyčerpaným rozpočtem čtení: limity účtů skupiny už nejde obnovit — po zestárnutí nové vstupy stojí.
        // Jen log — po úspěšném zapnutí nesmí nic z toho skončit chybou příkazu.
        try {
          const budget = limitsBudgetProblem(false);
          if (budget) console.log(`[limity] POZOR: kopírka je zapnutá, ale ${budget} — načtené limity vydrží nejvýš ${RMS_LIMITS_MAX_AGE_MS / 3_600_000} h od načtení, pak nové vstupy stojí`);
        } catch { /* jen log */ }
        return { armed: true, status: active.status() };
      }
      case 'copier-groups': {
        full();
        const done = active.setGroups(command.groups as CopierGroupConfig[], typeof command.expectRevision === 'number' ? command.expectRevision : undefined);
        if (!done.ok) throw new Error(done.error);
        return active.status();
      }
      case 'copier-follower': {
        full();
        if (typeof command.groupId !== 'string' || typeof command.account !== 'string' || typeof command.enabled !== 'boolean') throw new Error('neplatný follower');
        const done = active.setFollower(command.groupId, command.account, command.enabled);
        if (!done.ok) throw new Error(done.error);
        return active.status();
      }
      case 'copier-ack': {
        // Potvrzení incidentu na Macu; z telefonu jen s ověřeným flat stavem všech účtů (Filip 9. 12. 2026). Kopírku
        // potvrzení nezapne — zapnutí má vlastní kontroly.
        if (!access.local) { full(); const problem = phoneAckProblem(); if (problem) throw new Error(phoneAckRefusal(problem)); }
        const done = active.acknowledge(typeof command.incidentId === 'string' ? command.incidentId : null);
        if (!done.ok) throw new Error(done.error);
        console.log(`[kopírka] incident potvrzen (${who})`);
        // Nejistota zápisu kopie u followera končí, když ji kopírka po potvrzení už neeviduje (critic 4. kolo, P3).
        for (const name of [...uncertainAccounts]) if (name !== '?' && name !== defaultName() && active.managedAccount(name) === null) uncertainAccounts.delete(name);
        return active.status();
      }
      case 'copier-ack-account': {
        if (!access.local) { full(); const problem = phoneAckProblem(); if (problem) throw new Error(phoneAckRefusal(problem)); }
        const item = typeof command.account === 'string' ? (ALL_ACCOUNTS ? execFor(command.account) : followerExecs.get(command.account)) : undefined;
        if (!item) throw new Error('follower není ve službě');
        // Potvrzuje se TEN incident, který obsluha viděla (Codex).
        if (typeof command.blocked !== 'string' || item.state().blocked !== command.blocked) throw new Error('incident účtu se mezitím změnil — obnov stav a zkontroluj znovu');
        const result = await item.execute({ op: 'ack' });
        if (!result.ok) throw new Error((result as { error?: string }).error ?? 'potvrzení selhalo');
        uncertainAccounts.delete(command.account as string);
        return active.status();
      }
      default:
        throw new Error('neznámý příkaz kopírky');
    }
  }

  /**
   * Instance ostatních účtů pro restart, předání a konec běhu. Followeři z instalace vždy (účet, který přihlášení
   * nevidí = nejde posoudit = riziko). Všechny účty přihlášení (§27): jen účty AKTUÁLNÍ relace — účet z trvalé tabulky,
   * který přihlášení už nevidí (zrušený u propky), služba neobsluhuje a restart nesmí blokovat navždy.
   */
  function otherExecsForRestart(): LocalExec[] {
    return [...followerExecs.values()].filter((item) => !ALL_ACCOUNTS || item.ownAccountId() !== null);
  }
  let accountsRefreshedAt = 0;
  let refreshingAccounts = false;
  /** Proč teď nenačíst účty znovu (§27 bod 10): jako předání — klid na všech účtech, kopírka v klidu, rezerva přihlášení. */
  const refreshAccountsProblem = (options: { ignoreSpacing?: boolean } = {}): string | null => {
    if (!options.ignoreSpacing && Date.now() - accountsRefreshedAt < 10 * 60_000) return 'účty se načítaly před chvílí — zkus to za 10 minut';
    if (!broker.isConnected()) return 'služba není připojená k Rithmicu';
    if (draining || activeCommands > 0) return 'právě běží příkaz';
    if (uncertainAccounts.size > 0) return 'je tu zápis s nejistým výsledkem — nejdřív ho ověř a potvrď';
    if (lastWriteAt !== null && performance.now() - lastWriteAt < 5_000) return 'před chvílí odešel zápis — zkus to za pár sekund';
    if (copier ? copier.restartProblem() !== null : copierFileProblem() !== null) return `kopírka není v klidu (${copier?.restartProblem() ?? copierFileProblem()})`;
    if (!otherExecsForRestart().every((item) => item.canRestart(CONTRACT)) || !(exec?.canRestart(CONTRACT) ?? false)) return 'některý účet má pozici, příkaz nebo incident — účty jde načíst jen ve flat stavu';
    if ((servedIds() ?? []).some((account) => (broker.unsettledPositions?.(account) ?? []).length > 0)) return 'některý účet má neověřenou pozici';
    return accountLoginPrecheck();
  };
  /**
   * Odklad obnovy spojení (6. 12. 2026, `rmsReconnectHoldMs`). Klid = jako předání: žádná pozice, příkaz ani nejistý
   * zápis na obsluhovaných účtech, kopírka v klidu. Kniha se dá posoudit JEN za spojení (za výpadku `canRestart`
   * vždy false a pozice jsou zbytky) — proto se klid snímá každých 5 s za spojení a za výpadku platí poslední snímek
   * (critic 6. 12., nález 1). Za výpadku se navíc hlídá, co jde posoudit bez spojení. Nejde-li posoudit → přihlásit hned.
   */
  const quietNow = (): boolean => {
    const ids = servedIds();
    return ids !== null && activeCommands === 0 && uncertainAccounts.size === 0
      && (lastWriteAt === null || performance.now() - lastWriteAt > 60_000)
      && (exec?.canRestart(CONTRACT, { ignoreBlockedKind: 'previous-run-unsafe' }) ?? false)
      && otherExecsForRestart().every((item) => item.canRestart(CONTRACT, { ignoreBlockedKind: 'previous-run-unsafe' }))
      && (copier ? copier.restartProblem() === null : copierFileProblem({ incidents: false }) === null)
      && ids.every((account) => (broker.unsettledPositions?.(account) ?? ['?']).length === 0);
  };
  let quietWhileConnected = false;
  if (SERVICE_JOB && !IS_TEST_SYSTEM && !READ_ONLY) {
    setInterval(() => {
      try {
        if (broker.isConnected()) quietWhileConnected = quietNow();
        else if (broker.isHalted()) quietWhileConnected = false; // po zastavení starý snímek neplatí (critic 2. kolo, P3)
      } catch { quietWhileConnected = false; }
    }, 5_000).unref();
  }
  const reconnectHoldNow = (): number | null => {
    if (draining || broker.isConnected()) return null;
    // Zbytky knihy po výpadku nejsou důkaz flat, ale neprázdný zbytek (cizí fill těsně před pádem) je důvod NEodkládat.
    const ids = servedIds();
    const quiet = quietWhileConnected && ids !== null && activeCommands === 0 && uncertainAccounts.size === 0
      && (lastWriteAt === null || performance.now() - lastWriteAt > 60_000)
      && (copier ? copier.restartProblem() === null : copierFileProblem({ incidents: false }) === null)
      && ids.every((account) => (broker.unsettledPositions?.(account) ?? ['?']).length === 0);
    const now = Date.now();
    const budgetExhausted = peekRmsBudget(readJson(budgetFile), now, weeklyCap).kind === 'exhausted';
    const hold = rmsReconnectHoldMs({ now, quiet, clients: clients.size, marketReopenAt: historyPauseDeadline(now, RMS_LIMITS_BEFORE_OPEN_MIN), budgetExhausted });
    if (hold !== null && !reconnectHoldLogged) console.log(`[spojení] trh je zavřený a účty v klidu — obnovu spojení k příkazům odkládám${budgetExhausted ? ' (týdenní strop dotazů je navíc vyčerpaný)' : ''}; přihlásím se 30 min před otevřením trhu${budgetExhausted ? '' : ' nebo hned, jak se otevře appka'}`);
    reconnectHoldLogged = hold !== null;
    // Přihlásí se teď: snímek klidu z minulého spojení už neplatí — nový až za spojení (5 s).
    if (hold === null) quietWhileConnected = false;
    return hold;
  };
  let reconnectHoldLogged = false;
  const serveClient = (socket: WebSocket, access: ClientAccess): void => {
    clients.add(socket);
    // Otevřená appka ukončí odklad obnovy spojení (bez odkladu nic nedělá).
    try { broker.wake?.(); } catch { /* jen urychlení */ }
    if (!access.local) {
      // Odezva zařízení: služba pošle WebSocket ping, telefon odpoví sám (na úrovni protokolu — appka o tom neví).
      // Čas tam a zpět; jedna cesta je zhruba polovina. Jen do výpisu.
      let sentAt = 0;
      let samples: number[] = [];
      socket.on('pong', () => { if (sentAt) { samples.push(performance.now() - sentAt); sentAt = 0; } });
      const pinger = setInterval(() => { if (socket.readyState === WebSocket.OPEN && !sentAt) { sentAt = performance.now(); try { socket.ping(); } catch { sentAt = 0; } } }, 1_000);
      const reporter = setInterval(() => {
        console.log(`[měření] ${access.label}: odezva tam a zpět ${quantiles(samples)}${sentAt && performance.now() - sentAt > 3_000 ? ' · POSLEDNÍ PING BEZ ODPOVĚDI' : ''}`);
        samples = [];
      }, 20_000);
      socket.on('close', () => { clearInterval(pinger); clearInterval(reporter); console.log(`[zařízení] ${access.label} odpojeno`); });
      console.log(`[zařízení] ${access.label} připojeno`);
    }
    /** Nejvýš 20 příkazů za 10 s na spojení. */
    let recent: number[] = [];
    /** Zprávy o upozorněních mají vlastní strop (12 za 10 s) — rozpočet příkazů neberou. */
    let recentAlertOps: number[] = [];
    /** Čtení záznamu obchodů má vlastní strop (30 za 10 s). */
    let recentJournalOps: number[] = [];
    let metricTimes: number[] = []; // měření příkazů z appky (strop výpisu)
    let prepared: { commandEpoch: number; routeEpoch: number | undefined; until: number } | null = null;
    // `beforeRead`: první kontrola před čerstvým snímkem — nenulová hodnota ze STARÉHO snímku ji nezastaví (jinak by
    // předání nikdy nenačetlo snímek, který by návrat na nulu doložil; Codex 28. 11., 5. kolo, P2-1). Po snímku
    // i při potvrzení předání platí úplné posouzení jako při ukončení.
    // Předání: v režimu se souhlasem vázané na souhlas, ve stálé službě (verze 2, část G) na identitu běhu (`runId`)
    // a PID — `grantUnchanged()` tam vrací true, vazbu nese `runId` v žádosti.
    const mayHandOff = (beforeRead = false) => servedIds() !== null && access.local && LIVE_TRADING && !CLOSE_ONLY && !draining && !activeCommands
      && uncertainAccounts.size === 0 && grantUnchanged() && restartBudgetAvailable() && (leadGone() || exec?.canRestart(CONTRACT))
      // Stejné posouzení jako při ukončení: neznámá pozice kdekoli na účtu ani čerstvě odeslaný zápis (Codex 28. 11., 2. kolo, P1-4).
      && !(servedIds() ?? []).some((account) => (broker.unsettledPositions?.(account, { ignoreSnapshot: beforeRead }) ?? []).length > 0)
      // Monotónní hodiny: posun systémového času nesmí zkrátit lhůtu (Codex 28. 11., 5. kolo, P2-3).
      && (lastWriteAt === null || performance.now() - lastWriteAt >= 5_000)
      // Kopírka: restart jen úplně v klidu — vypnutá, bez kopie a nejistých zápisů, všichni followeři flat (Codex 16).
      && (copier ? copier.restartProblem() === null : copierFileProblem() === null) && otherExecsForRestart().every((item) => item.canRestart(CONTRACT));
    const now = Date.now();
    // Identita hned (systém, režim, kontrakt) se svíčkami od startu; historie dorazí druhou zprávou, až bude.
    const liveBars = (at: number, after: number) => [...candles.finished(CONTRACT), ...(candles.current(CONTRACT, at) ? [candles.current(CONTRACT, at)!] : [])].filter((bar) => bar.time > after);
    // Identita podle účtu POHLEDU (§27 bod 8): účet, blokace, limity; `accounts` = účty přihlášení pro lištu.
    const hello = (bars: unknown[], at: number) => {
      const name = viewName(socket);
      send(socket, { type: 'hello', ...(orderFlow?.capability() ? { orderFlow: orderFlow.capability() } : {}), ...(access.local && LIVE_TRADING && !CLOSE_ONLY ? { maintenancePid: process.pid, ...(ALWAYS ? { maintenanceRunId: runId, maintenanceVersion: 2 } : {}) } : {}), readOnly: READ_ONLY, closeOnly: CLOSE_ONLY, live: LIVE_TRADING, ...(ALWAYS ? { alwaysTrading: true, tradingBlocked: tradingBlockedFor(name) } : {}), ...(installedAccount ? { closeBlocked: closeBlockedFor(name) } : {}), ...(LIVE_TRADING && !IS_TEST_SYSTEM ? { tradingHalt: haltNow(), tradingHaltInstance: haltInstanceTag(instanceKey) } : {}), account: name ?? broker.accountName(chartId()), ...(READ_ONLY ? {} : { rmsBudget: budgetViewNow() }), accounts: accountsList(), defaultAccount: defaultName(), defaultChoices: defaultAccountChoices(), views: ALL_ACCOUNTS, limits: limitsFor(name), feed: freshPrice(at) !== null, system: SYSTEM, symbol: CONTRACT, tickSize, pointValue: ref?.pointValue ?? null, price: candles.lastPrice(CONTRACT, at, 30_000) ?? freshPrice(at) ?? displayPrice(at), bars });
      send(socket, { type: 'risk', status: risk.status(riskAccounts()) });
    };
    hello(liveBars(now, -Infinity), now);
    send(socket, { type: 'state', state: exec!.state() });
    if (copier) send(socket, { type: 'copier', status: copier.status() });
    if (alertWatch) send(socket, { type: 'alerts', ...alertWatch.status() });
    if (tradeRecorder) send(socket, { type: 'trade-journal', ...tradeRecorder.head() });
    const sendHistory = (history: Bar[]) => {
      if (!history.length || socket.readyState !== WebSocket.OPEN) return;
      const at = Date.now();
      hello(mergeRithmicDisplayHistory(access.local ? archive.extend(CONTRACT, history) : history, liveBars(at, history[history.length - 1].time - 1), confirmedBoundary), at);
    };
    const cached = historyCache.bars;
    sendHistory(cached);
    void recentHistory().then(history => {
      if (history !== cached) sendHistory(history);
    });
    socket.on('close', () => { clients.delete(socket); orderFlow?.drop(socket); });
    socket.on('message', (raw) => {
      void (async () => {
        const receivedAt = performance.now();
        let id: unknown = null;
        try {
          const message = JSON.parse(String(raw)) as { id?: unknown; command?: LocalExecCommand; metric?: unknown; maintenanceCommit?: boolean; maintenanceRestart?: { pid?: number; grantedAt?: number; runId?: string } };
          id = message.id ?? null;
          if (message.maintenanceCommit === true) {
            const candidate = prepared;
            prepared = null;
            const accepted = !!candidate && Date.now() <= candidate.until && commandEpoch === candidate.commandEpoch
              && broker.routeEpoch?.(chartId()) === candidate.routeEpoch && mayHandOff() === true;
            send(socket, { type: 'maintenanceReply', accepted });
            if (accepted) stop();
            return;
          }
          if (message.maintenanceRestart) {
            const { pid, grantedAt, runId: wantedRun } = message.maintenanceRestart;
            let accepted = false;
            // Vazba: ve stálé službě na tento běh (runId + PID), jinak na souhlas. Chybějící hodnoty nikdy neprojdou.
            const bound = ALWAYS ? typeof wantedRun === 'string' && wantedRun === runId : typeof grantedAt === 'number' && grantedAt === startConsent?.grantedAt;
            if (!checkingRestart && pid === process.pid && bound && mayHandOff(true)) {
              checkingRestart = true;
              const epoch = commandEpoch;
              const routeEpoch = broker.routeEpoch?.(chartId());
              try {
                // Všechny účty služby (graf i followeři kopírky), ne jen první účet přihlášení (oponentura 29. 11.).
                const served = [exec, ...followerExecs.values()].map((item) => item?.ownAccountId()).filter((id): id is number => typeof id === 'number');
                const account = chartId();
                let flatEverywhere = served.length > 0;
                for (const id of served) {
                  const positions = await broker.listPositions(id);
                  const orders = await broker.listOrders(id, { fresh: true });
                  if (!(positions.every(p => p.netQuantity === 0) && orders.every(o => ['filled', 'canceled', 'rejected'].includes(o.status)))) flatEverywhere = false;
                }
                accepted = flatEverywhere
                  && epoch === commandEpoch && routeEpoch === broker.routeEpoch?.(account)
                  && socket.readyState === WebSocket.OPEN && mayHandOff() === true;
                if (accepted) prepared = { commandEpoch: epoch, routeEpoch, until: Date.now() + 1_500 };
              } catch { /* no confirmed flat state */ }
              finally { checkingRestart = false; }
            }
            if (!accepted) {
              // Proč předání neprošlo (8. 12. 2026: odmítnutí bez důvodu se muselo hádat). Jen výpis, nic neřídí.
              try {
                const why = [
                  servedIds() === null ? 'služba nemá účet (výchozí chybí?)' : null,
                  draining ? 'probíhá ukončování' : null,
                  activeCommands ? `běží příkazy (${activeCommands})` : null,
                  uncertainAccounts.size ? `nejistý zápis: ${[...uncertainAccounts].join(', ')}` : null,
                  !restartBudgetAvailable() ? 'chybí rezerva přihlášení/dotazů' : null,
                  !(leadGone() || exec?.canRestart(CONTRACT)) ? 'výchozí účet není v klidu (pozice, příkazy, blokace)' : null,
                  !otherExecsForRestart().every((item) => item.canRestart(CONTRACT)) ? 'jiný účet není v klidu' : null,
                  copier ? copier.restartProblem() : copierFileProblem(),
                  lastWriteAt !== null && performance.now() - lastWriteAt < 5_000 ? 'zápis před méně než 5 s' : null,
                ].filter(Boolean);
                console.log(`[předání] odmítnuto: ${why.join(' · ') || 'stav se změnil během kontroly'}`);
              } catch { /* jen výpis */ }
            }
            send(socket, accepted ? { type: 'maintenanceReady' } : { type: 'maintenanceReply', accepted: false });
            return;
          }
          // Účet pohledu (§27 bod 8): jen zobrazení — stav, P&L, limity a blokace tohoto účtu. Příkazy pak MUSÍ nést
          // `account` rovný pohledu. Neznámý účet = odmítnutí (pohled se nemění).
          const viewRequest = (message as { view?: unknown }).view;
          if (viewRequest !== undefined && !message.command) {
            if (access.deviceId && !activeDevice(access.deviceId)) { socket.terminate(); return; }
            if (typeof viewRequest !== 'string' || !accountsList().some((item) => item.name === viewRequest)) { send(socket, { type: 'reply', id, ok: false, sent: false, error: 'účet není mezi účty služby' }); return; }
            views.set(socket, { account: viewRequest, declared: true });
            publishedLimits.delete(socket);
            if (ALL_ACCOUNTS) { wantLimits(viewRequest); void refreshLimits(); }
            const at = Date.now();
            // Bez svíček (graf je má; zdroj se nemění) — jen identita účtu, pak jeho stav.
            hello([], at);
            const item = execFor(viewRequest);
            if (item) send(socket, { type: 'state', state: item.state() });
            send(socket, { type: 'reply', id, ok: true, result: { view: viewRequest } });
            return;
          }
          // Order flow (jen zobrazení): přihlášení a odhlášení odběru. Žádný příkaz ani dotaz na brokera; strop žádostí
          // má vrstva vlastní a rozpočtu obchodních příkazů se nedotkne. Smí i zařízení jen pro čtení.
          const orderFlowRequest = (message as { orderFlow?: unknown }).orderFlow;
          if (orderFlowRequest !== undefined && !message.command) {
            if (access.deviceId && !activeDevice(access.deviceId)) { socket.terminate(); return; }
            const problem = orderFlow ? orderFlow.handle(socket, orderFlowRequest) : 'order flow není ve službě zapnutý';
            // Odpověď jen do volné fronty: zahlcené nebo zaseknuté spojení se chybami nezaplňuje.
            if (problem && socket.bufferedAmount < 64 * 1024) send(socket, { type: 'of-error', message: problem });
            return;
          }
          // Měření otevření appky (kroky od návratu po první cenu): jen výpis, nic neřídí. Bere jen čísla a ano/ne.
          if (message.metric && typeof message.metric === 'object' && !message.command) {
            const parts = Object.entries(message.metric as Record<string, unknown>).slice(0, 20)
              .filter(([key, value]) => /^[A-Za-z]{1,12}$/.test(key) && (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) || (key === 'stage' && (value === 'cena' || value === 'historie'))))
              .map(([key, value]) => `${key} ${typeof value === 'number' ? Math.round(value) : value}`);
            console.log(`[měření] otevření ${access.label ?? (access.local ? 'PC' : 'zařízení')}: ${parts.join(' · ')}`);
            return;
          }
          // Měření příkazu z appky (čas do odpovědi a do čáry): jen výpis, nic neřídí. Bere jen krátký text a čísla.
          const commandMetric = (message as { commandMetric?: unknown }).commandMetric;
          if (commandMetric && typeof commandMetric === 'object' && !message.command) {
            if (access.deviceId && !activeDevice(access.deviceId)) { socket.terminate(); return; }
            // Strop výpisu (service.log se nerotuje): nejvýš 30 měření za minutu na spojení, zbytek se tiše zahodí.
            const metricAt = Date.now();
            metricTimes = metricTimes.filter((time) => metricAt - time < 60_000);
            if (metricTimes.length >= 30) return;
            metricTimes.push(metricAt);
            const row = commandMetric as Record<string, unknown>;
            const label = typeof row.label === 'string' ? row.label.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 48) : '?';
            const num = (value: unknown): string => (typeof value === 'number' && Number.isFinite(value) ? `${Math.round(value)} ms` : '—');
            console.log(`[měření] příkaz ${access.label ?? (access.local ? 'PC' : 'zařízení')}: ${label} · odpověď ${num(row.replyMs)} · ve službě ${num(row.serverMs)} · čára ${num(row.lineMs)} · ${row.ok === true ? 'ok' : 'neprošel'}`);
            return;
          }
          if (!message.command || typeof message.command !== 'object') throw new Error('zpráva bez příkazu');
          // Upozornění na cenu: klíč a seznam od přihlášené appky. Jen oznámení → smí každé spárované zařízení
          // (i jen pro čtení), k brokerovi nic nejde a režim „jen pro čtení“ tomu nebrání. Vyřizuje se PŘED
          // rozpočtem obchodních příkazů (vlastní malý strop), aby úpravy upozornění nikdy nezdržely příkaz.
          const alertOp = (message.command as unknown as { op?: unknown }).op;
          // Záznam obchodů pro deník: jen čtení hotových záznamů z disku služby (žádný příkaz, nic k brokerovi). Smí
          // každé spárované zařízení; vlastní malý strop, rozpočtu obchodních příkazů se nedotkne.
          if (alertOp === 'trade-journal') {
            if (access.deviceId && !activeDevice(access.deviceId)) { socket.terminate(); return; }
            const journalAt = Date.now();
            recentJournalOps = recentJournalOps.filter((time) => journalAt - time < 10_000);
            if (recentJournalOps.length >= 30) throw new Error('příliš mnoho čtení záznamu obchodů za krátkou dobu');
            recentJournalOps.push(journalAt);
            if (!tradeRecorder) throw new Error('záznam obchodů ve službě neběží');
            // Zahlcené spojení se velkou odpovědí nezaplňuje (appka to zkusí znovu).
            if (socket.bufferedAmount > 64 * 1024) throw new Error('spojení je zahlcené — záznam obchodů pošlu později');
            const after = (message.command as unknown as { after?: unknown }).after;
            send(socket, { type: 'reply', id, ok: true, result: tradeRecorder.page(after && typeof after === 'object' ? after as { epoch?: unknown; seq?: unknown } : null) });
            return;
          }
          if (alertOp === 'alerts-key' || alertOp === 'alerts-set') {
            if (access.deviceId && !activeDevice(access.deviceId)) { socket.terminate(); return; }
            const alertAt = Date.now();
            recentAlertOps = recentAlertOps.filter((time) => alertAt - time < 10_000);
            if (recentAlertOps.length >= 12) throw new Error('příliš mnoho změn upozornění za krátkou dobu');
            recentAlertOps.push(alertAt);
            if (!alertWatch) throw new Error('na zkušebním systému se upozornění nehlídají (trh je smyšlený)');
            const outcome = alertOp === 'alerts-key' ? alertWatch.setKey(message.command) : alertWatch.setAlerts(message.command);
            if (!outcome.ok) throw new Error(outcome.error ?? 'upozornění se nepodařilo uložit');
            send(socket, { type: 'reply', id, ok: true, result: alertWatch.status() });
            return;
          }
          // Pravidla dne (záložka Risk): stav, uložení (jen zpřísnit během dne) a ruční zámek dne (smí každé zařízení —
          // jen zpřísňuje). Nic z toho nejde k brokerovi.
          const riskOp = (message.command as unknown as { op?: unknown }).op;
          if (riskOp === 'risk-status' || riskOp === 'risk-set' || riskOp === 'risk-lock-day') {
            if (access.deviceId && !activeDevice(access.deviceId)) { socket.terminate(); return; }
            const body = message.command as unknown as Record<string, unknown>;
            if (riskOp !== 'risk-status' && access.scope === 'read') throw new Error('toto zařízení je spárované jen pro čtení');
            if (riskOp === 'risk-set') {
              if (!access.local && access.scope !== 'full') throw new Error('pravidla dne smí měnit jen Mac nebo zařízení s plným přístupem');
              const outcome = risk.setRules(body.rules, { copierArmed: (copier?.status().mode ?? 'off') !== 'off' });
              if (!outcome.ok) throw new Error(outcome.error);
              console.log(`[risk] pravidla změněna (${access.local ? 'tento Mac' : access.label ?? 'zařízení'})`);
            } else if (riskOp === 'risk-lock-day') {
              risk.lockDay(`ručně (${access.local ? 'tento Mac' : access.label ?? 'zařízení'})`);
            }
            send(socket, { type: 'reply', id, ok: true, result: risk.status(riskAccounts()) });
            return;
          }
          // Kopírka: stav, brzdy, zapnutí a nastavení skupin. Brzdy (vypnout, kill, zámek dne, zavřít) nemají limit
          // příkazů ani nečekají za běžícím příkazem (INV-BRAKE-03); smí je každé spárované zařízení (INV-UI-02).
          const copierOp = (message.command as unknown as { op?: unknown }).op;
          if (typeof copierOp === 'string' && copierOp.startsWith('copier-')) {
            if (access.deviceId && !activeDevice(access.deviceId)) { socket.terminate(); return; }
            if (!copier) throw new Error('kopírka ve službě neběží — spusť službu s followery (souhlas se všemi účty)');
            activeCommands++;
            commandEpoch++;
            let result: unknown;
            try { result = await handleCopierCommand(message.command as unknown as Record<string, unknown>, access); }
            finally { activeCommands--; }
            send(socket, { type: 'reply', id, ok: true, result });
            return;
          }
          const at = Date.now();
          recent = recent.filter((time) => at - time < 10_000);
          // Brzda (zavření) se neomezuje nikdy.
          if (message.command.op !== 'flatten' && message.command.op !== ('trading-halt' as string)) { // brzda a nouzové zastavení se neomezují
            if (recent.length >= 20) throw new Error('příliš mnoho příkazů za krátkou dobu');
            recent.push(at);
          }
          const rawCommand = message.command as unknown as Record<string, unknown>;
          // Odvolané zařízení: nic dalšího — ani dohledání u brokera, ani příkaz, který byl už na cestě ke službě.
          if (access.deviceId && !activeDevice(access.deviceId)) { socket.terminate(); return; }
          if (rawCommand.op === 'lookup') {
            // Dohledání na účtu, na který příkaz šel (appka ho nese z deníku podle účtu — §27 bod 8).
            const lookupId = ALL_ACCOUNTS && typeof rawCommand.account === 'string' && rawCommand.account !== defaultName() ? idOfName(rawCommand.account) ?? -1 : chartId();
            const result = await commandStatus(broker, rawCommand, CONTRACT, lookupId);
            send(socket, { type: 'reply', id, ok: true, result });
            return;
          }
          // Správa zařízení: jen z tohoto Macu (nikdy ze spárovaného zařízení) a nikam k brokerovi.
          if (rawCommand.op === 'pair-start' || rawCommand.op === 'devices' || rawCommand.op === 'revoke-device') {
            if (!access.local) throw new Error('správa zařízení jde jen z Macu, kde služba běží');
            send(socket, { type: 'reply', id, ok: true, result: manageDevices(rawCommand) });
            return;
          }
          // Nouzové zastavení (stále připravený obchod): ZAPNOUT jde odkudkoli (i telefon s jakýmkoli rozsahem — snižuje
          // riziko), VYPNOUT jen na Macu. Zápis trvanlivý s novou generací; odpověď nese stav, jak ho služba přečte.
          if (rawCommand.op === 'trading-halt') {
            if (!LIVE_TRADING || IS_TEST_SYSTEM) throw new Error('nouzové zastavení patří ke skutečnému účtu');
            if (typeof rawCommand.on !== 'boolean') throw new Error('nouzové zastavení: on musí být true nebo false');
            const on = rawCommand.on;
            if (!on && !access.local) throw new Error('obchod jde znovu povolit jen na Macu, kde služba běží');
            // Vypnout jen generaci, kterou obsluha viděla (opožděné „off“ nesmí zrušit novější „on“).
            if (!on && !Number.isSafeInteger(rawCommand.generation)) throw new Error('nouzové zastavení: vypnutí musí nést generaci (generation), kterou vypínáš');
            // Zastavení čekající na zápis na disk (zámek držel jiný proces): vypnout teď nejde vůbec — nejdřív se musí
            // trvale zapsat (služba to zkouší sama), pak platí běžná generace (Codex 29. 11., 5. kolo, P1-1).
            if (!on && haltForced) throw new Error('nouzové zastavení se teprve zapisuje na disk (zámek drží jiný proces) — vypnout půjde, až se zapíše');
            try {
              changeTradingHalt(haltFile, { on, ...(on ? {} : { expectGeneration: rawCommand.generation as number }), by: access.label, now: Date.now(), requireRecord: ALWAYS });
            } catch (error) {
              if (!on) throw error;
              // Zapnout se musí povést vždy: platí hned v paměti a služba zápis opakuje, dokud se nepovede.
              haltForced = { reason: `nouzové zastavení z appky (${access.label}) — zápis na disk čeká: ${(error as Error).message}`, by: access.label };
              console.error(`[obchod] ${haltForced.reason}`);
            }
            exec!.checkConsent();
            // Followeři i kopírka hned, ne až za 10 s (critic 1. 12., nález 3b).
            for (const item of followerExecs.values()) item.checkConsent();
            void copier?.evaluate();
            const state = haltNow();
            console.log(`[obchod] nouzové zastavení ${state.halted ? 'ZAPNUTO' : 'vypnuto'} (${access.label}, generace ${state.generation})`);
            send(socket, { type: 'reply', id, ok: true, result: { tradingHalt: state } });
            broadcastByView((name) => ({ type: 'trading-halt', tradingHalt: state, closeBlocked: closeBlockedFor(name), ...(ALWAYS ? { tradingBlocked: tradingBlockedFor(name) } : {}) }));
            return;
          }
          // „Načíst účty“ (§27 bod 10): jen Mac, jen v naprostém klidu (jako předání), s rezervou rozpočtu a rozestupem.
          if (rawCommand.op === 'refresh-accounts') {
            if (!access.local) throw new Error('účty jde načíst jen na Macu, kde služba běží');
            if (!ALL_ACCOUNTS) throw new Error('služba je nainstalovaná jen pro jeden účet — spusť instalátor s LUCID_ACCOUNTS=all');
            const problem = refreshAccountsProblem();
            if (problem) throw new Error(problem);
            accountsRefreshedAt = Date.now();
            if (!spendBudget('accounts', OTHER_ACCOUNTS_RESERVE)) throw new Error('týdenní rozpočet dotazů u Rithmicu nemá rezervu — účty se načtou při dalším přihlášení');
            // Během načítání nic nového nezačne (příkazy i zapnutí kopírky odmítnuté); před odpojením znovu stejná
            // kontrola — příkaz, který mezitím doběhl, odpojení nepřeruší (critic P2-5).
            refreshingAccounts = true;
            let outcome: { changed: boolean; deferred?: string };
            try { outcome = await broker.refreshAccountList!(() => refreshAccountsProblem({ ignoreSpacing: true })); }
            finally { refreshingAccounts = false; }
            console.log(`[účty] načtení seznamu z Macu: ${outcome.changed ? (outcome.deferred ? `změna — nové přihlášení odloženo (${outcome.deferred})` : 'změna — přihlašuji se znovu') : 'beze změny'}`);
            send(socket, { type: 'reply', id, ok: true, result: outcome });
            return;
          }
          const denied = scopeProblem(access.scope, rawCommand.op);
          if (denied) throw new Error(denied);
          // Výběr výchozího účtu v appce (1. 1. 2027): jen uloží volbu; na nový účet přejde kontrola točení účtů níže
          // (restart až v úplném klidu). Nic neposílá k Rithmicu a jde jen ve chvíli, kdy se služba ptá.
          if (rawCommand.op === 'default-account') {
            const wanted = rawCommand.account;
            if (READ_ONLY) throw new Error('služba je připojená jen pro čtení');
            if (typeof wanted !== 'string' || !defaultAccountChoices().includes(wanted) || !sessionAccounts().includes(wanted)) throw new Error('tenhle účet teď nejde nastavit jako výchozí');
            mkdirSync(stateDir, { recursive: true });
            writeFileDurable(chosenAccountFile, JSON.stringify({ account: wanted, at: Date.now() }));
            defaultAsk = { at: 0, accounts: [] };
            console.log(`[účty] výchozí účet vybraný v appce (${access.label}): ${wanted}`);
            send(socket, { type: 'reply', id, ok: true, result: { defaultAccount: wanted } });
            return;
          }
          // Potvrzení incidentu uvolňuje blokaci, rezervace i nejistotu noh najednou → z telefonu jen tehdy, když služba
          // sama ověří, že jsou všechny účty flat bez příkazů (pak není co rezervovat ani nejisté noze hlídat).
          if (rawCommand.op === 'ack' && !access.local) { const problem = phoneAckProblem(); if (problem) throw new Error(phoneAckRefusal(problem)); }
          if (READ_ONLY) throw new Error('účet je připojený jen pro čtení — příkazy jsou vypnuté');
          if (draining) throw new Error('Probíhá potvrzený restart služby.');
          // Brzdy (zavřít, zrušit) projdou i během načítání (critic 3. kolo, P3-1) — kontrola před novým přihlášením je chytí.
          if (refreshingAccounts && rawCommand.op !== 'flatten' && rawCommand.op !== 'cancel') throw new Error('služba právě načítá účty — zkus to za pár sekund; nic neodešlo');
          // Cílový účet (§27 bod 8): spojení s pohledem MUSÍ poslat `account` rovný pohledu (zprávy jdou po WS v pořadí —
          // příkaz poslaný z jiného zobrazení se odmítne). Bez pohledu (starý klient) jen výchozí účet.
          const view = views.get(socket);
          const named = rawCommand.account;
          if (named !== undefined && typeof named !== 'string') throw new Error('neplatný účet příkazu — nic neodešlo');
          if (view?.declared && named !== view.account) throw new Error(`příkaz míří na jiný účet (${named ?? 'bez účtu'}), než appka zobrazuje (${view.account}) — obnov appku; nic neodešlo`);
          const target = (named as string | undefined) ?? defaultName();
          if (!view?.declared && target !== defaultName()) throw new Error('příkaz na jiný než výchozí účet chce novou verzi appky — nic neodešlo');
          const targetExec = execFor(target);
          if (!targetExec) throw new Error(`účet ${target ?? '?'} služba neobsluhuje — nic neodešlo`);
          // Příkaz pro LocalExec bez pole účtu (to patří jen směrování).
          const command = (() => { const { account: _ignored, ...rest } = rawCommand; return rest as unknown as LocalExecCommand; })();
          // Pravidla dne hned při přijetí vstupu (množství, SL, riziko otevřené pozice); těsně před zápisem znovu writeGate.
          const riskRefused = riskAcceptProblem(target, command, targetExec);
          if (riskRefused) { send(socket, { type: 'reply', id, ok: false, sent: false, error: riskRefused, risk: true }); return; }
          activeCommands++;
          commandEpoch++;
          let result: LocalExecResult & { copier?: CopierFanoutSummary };
          try {
            // Potvrzení patří jen výskytu blokace, který karta ukazovala (`shownBlockedId` z vykreslení, na kterém se
            // kliklo: identita procesu + pořadí). Na skutečném účtu povinně — bez ní (starší stránka) nic; na Rithmic Test
            // jen když ji klient poslal (noční sada potvrzuje bez ní). Odmítnutí se stane DŘÍV, než LocalExec uvolní
            // rezervace nebo nejistotu noh.
            const liveAck = runMode === 'trade' || runMode === 'close';
            const shownId = rawCommand.shownBlockedId;
            const seqMismatch = rawCommand.op === 'ack' && (shownId === undefined || shownId === null ? liveAck : shownId !== targetExec.state().blockedId);
            const tag = rawCommand.op === 'ack' ? runIncidentTag() : null;
            if (seqMismatch) {
              send(socket, { type: 'state', state: targetExec.state() }); // ať karta hned ukáže, co platí
              result = { ok: false, sent: false, error: shownId === undefined || shownId === null
                ? 'stránka je zastaralá (neposílá, co karta ukazovala) — obnov ji a potvrď znovu'
                : 'karta ukazovala jiný stav, než je teď — zkontroluj účet a potvrď znovu' };
            } else if (tag && targetExec.state().blocked?.startsWith('previous-run-unsafe:')) {
              // Trvalý incident z předchozího běhu je právě vidět a karta ukazovala právě jeho (číslo sedí): smaže ho
              // jen potvrzení se spojením k účtu a jen po trvalém zápisu na disk. Teprve pak se uvolní paměť (lepivá
              // blokace + obecné potvrzení) — selhání zápisu nic nezmění a nepustí vstup (Codex 28. 11., body 1–2).
              const incident = runRecord!.openIncident!;
              const cleared = broker.isConnected() ? acknowledgeRunIncident(runRecord!, incident.id) : null;
              if (!cleared) {
                result = { ok: false, sent: false, error: 'incident z předchozího běhu jde potvrdit jen se spojením k účtu (aktuální stav)' };
              } else {
                let saved = true;
                try { saveRun(cleared); } catch (error) {
                  saved = false;
                  result = { ok: false, sent: false, error: `potvrzení incidentu nejde uložit (${(error as Error).message}) — nové vstupy dál stojí` };
                }
                if (saved) {
                  console.log(`[běh] incident potvrzen (${access.local ? 'tento Mac' : access.label ?? 'zařízení'}): ${incident.message}`);
                  targetExec.holdBlock(null);
                  // Ostatním účtům uvolnit i zobrazenou kartu téže blokace (jedno potvrzení na Macu = celý běh; critic 2. kolo, 1).
                  // Nejdřív pokus o zrušení čekajících vstupů (mohl ještě neproběhnout), pak uvolnit (3. kolo, C).
                  for (const item of [exec!, ...followerExecs.values()]) if (item !== targetExec) { item.checkConsent(); item.releaseHold(); }
                  result = await targetExec.execute(command);
                }
              }
            } else {
              const stillAllowed = () => (access.deviceId && !activeDevice(access.deviceId) ? 'zařízení bylo mezitím odvoláno — příkaz neodešel' : null);
              const fanout = copier && rawCommand.op !== 'ack' ? copier.fanoutLeader() : null;
              // Řízení kopií jen se všemi účty a jen u účtu s kopií; zápis kopírky na cestě / nejistý zápis = samostatně
              // (nové riziko zastaví `soloProblem`, správa a brzdy projdou — critic 3. kolo, P2-A).
              const managedNow = ALL_ACCOUNTS && copier && rawCommand.op !== 'ack' && target ? copier.managedAccount(target) : null;
              const managed = managedNow?.kind === 'copy' ? managedNow : null;
              if (copier && fanout && fanout.account === target) {
                // Leader skupiny, kterou kopírka řídí (zapnutá nebo rozpracovaná kopie): přes ni — leader první, pak
                // followeři (§27 bod 2).
                const out = await copier.executeLeader(command, { stillAllowed }, target!);
                result = out.copier ? { ...out.leader, copier: out.copier } : out.leader;
                for (const item of out.copier?.results ?? []) if (item.outcome === 'unknown') uncertainAccounts.add(ALL_ACCOUNTS ? item.account : target ?? '?');
              } else if (copier && managed) {
                // Účet řízený kopírkou: brzda (zavření) jde přes kopírku — rušení a zavírání kopií má jediného vlastníka;
                // cokoli jiného odmítnuto (§27 bod 5). Účet bez skupiny (zrušená skupina, nejistý zápis): zavření
                // podle stavu jde přímo — snižuje riziko a brzda nesmí skončit odmítnutím (critic P2-2).
                if (rawCommand.op !== 'flatten') result = { ok: false, sent: false, error: `${managed.reason} — správu dělá kopírka; zavřít jde tlačítkem Zavřít` };
                else if (!managed.groupId) result = await targetExec.execute(command, { stillAllowed, route: 'solo' });
                else {
                  let summary: Awaited<ReturnType<typeof copier.flattenAccounts>> | null = null;
                  // Odmítnutí před zápisem (skupina se změnila) není nejistý zápis.
                  try { summary = await copier.flattenAccounts(managed.groupId, CONTRACT, target!); }
                  catch (error) { result = { ok: false, sent: false, error: error instanceof Error ? error.message : String(error) }; }
                  if (summary) {
                    const unknown = summary.results.some((item) => item.outcome === 'unknown');
                    if (unknown) uncertainAccounts.add(target ?? '?');
                    result = unknown ? { ok: false, sent: 'unknown', error: 'zavření přes kopírku má nejistý výsledek — ověř u brokera' } : { ok: true, result: summary };
                  }
                }
              } else if (copier && !ALL_ACCOUNTS) {
                // Jeden účet (dosavadní instalace): beze změny přes kopírku.
                const out = await copier.executeLeader(command, { stillAllowed });
                result = out.copier ? { ...out.leader, copier: out.copier } : out.leader;
                for (const item of out.copier?.results ?? []) if (item.outcome === 'unknown') uncertainAccounts.add(ALL_ACCOUNTS ? item.account : target ?? '?');
              } else {
                // Samostatný příkaz (§26 bod 4): brána `soloProblem` těsně před zápisem nového rizika (writeGate).
                if (target) soloActive.set(target, (soloActive.get(target) ?? 0) + 1);
                try { result = await targetExec.execute(command, { stillAllowed, ...(ALL_ACCOUNTS ? { route: 'solo' as const } : {}) }); }
                finally { if (target) { const left = (soloActive.get(target) ?? 1) - 1; if (left > 0) soloActive.set(target, left); else soloActive.delete(target); } }
              }
            }
            // Zavřít, které na kontraktu služby nic nenašlo, nesmí hlásit „flat“, když účet drží pozici nebo příkaz na jiném
            // kontraktu (dožívající měsíc po rolování) — služba ho nezavře (critic 15. 12., INV-DEFAULT-02).
            if (rawCommand.op === 'flatten' && result!.ok) {
              const status = (result!.result as { status?: string; results?: Array<{ outcome?: string; detail?: string }> } | null);
              const refused = status?.results?.find((item) => item.outcome === 'refused' && /zavři u brokera/.test(item.detail ?? ''));
              let other: string[] = [];
              if (status?.status === 'already-flat') {
                try {
                  const st = targetExec.state();
                  other = [...new Set([...st.positions.filter((p) => p.netQuantity !== 0 && p.symbol !== CONTRACT).map((p) => p.symbol), ...st.orders.filter((o) => !['filled', 'canceled', 'rejected'].includes(o.status) && o.symbol !== CONTRACT).map((o) => o.symbol)])];
                } catch { other = ['?']; }
              }
              // Přepsat na „neodesláno“ jen když opravdu nic neodešlo; jinak výsledek (i nejistý) ponechat a jen varovat.
              const copierResults = (result as { copier?: { results?: Array<{ outcome?: string }> } }).copier?.results;
              const nothingSent = (status?.results ?? copierResults ?? []).every((item) => item.outcome === 'skip' || item.outcome === 'refused');
              const message = refused ? (refused.detail ?? 'účet má pozici na jiném kontraktu — zavři u brokera')
                : other.length ? `na ${CONTRACT} nic není, ale účet má pozici nebo příkaz na ${other.join(', ')} — služba ho nezavře, zavři u brokera` : null;
              if (message && nothingSent) result = { ok: false, sent: false, error: message };
              else if (message) result = { ...result!, warning: message } as typeof result;
            }
            if ((result!.ok === false && result!.sent === 'unknown') || (result!.ok && rawCommand.op === 'flatten' && (result!.result as { status?: string } | null)?.status === 'indeterminate')) uncertainAccounts.add(target ?? '?');
            if (result!.ok && access.local && rawCommand.op === 'ack') {
              uncertainAccounts.delete(target ?? '?');
              uncertainAccounts.delete('?');
              // Potvrzené blokace adaptéru bez účtu už nový účet nezdědí (critic P3-6) — až když je nedrží žádný účet (3. kolo, P3-2).
              if ([exec, ...followerExecs.values()].every((item) => !item || item.state().blocked === null)) globalIncidents.length = 0;
            }
          } catch (error) { uncertainAccounts.add(target ?? '?'); throw error; }
          finally { activeCommands--; }
          const serverMs = Math.round(performance.now() - receivedAt);
          send(socket, { type: 'reply', id, ...result!, serverMs });
          // Výpis příkazu (jen měření): čas ve službě a za 3 s zpoždění notifikací Rithmicu, které mezitím přišly.
          try {
            const op = typeof rawCommand.op === 'string' ? rawCommand.op.replace(/[^a-z-]/g, '').slice(0, 20) : '?';
            const done = result!;
            const outcome = done.ok ? 'ok' : 'sent' in done && done.sent === false ? 'neodesláno' : 'nejisté';
            const since = Date.now() - serverMs;
            const who = access.label ?? (access.local ? 'PC' : 'zařízení');
            setTimeout(() => {
              const lags = notifyLags.filter((item) => item.at >= since).map((item) => item.lag);
              console.log(`[příkaz] ${who} ${op}: ${outcome} · ve službě ${serverMs} ms · potvrzení Rithmic → Mac ${quantiles(lags)}`);
            }, 3_000).unref();
          } catch { /* jen měření */ }
        } catch (error) {
          send(socket, { type: 'reply', id, ok: false, sent: false, error: error instanceof Error ? error.message : String(error) });
        }
      })();
    });
  };

  // ── Samočinné uzavření incidentů, které už nic nechrání (Filip 9. 12. 2026) ──────────────────────────────────
  // Incident „zkontroluj účet (pozice a příkazy) a potvrď“ má smysl, dokud je na účtech něco otevřené. Když služba
  // SAMA ověří, že všechny účty jsou připojené, flat a nic na nich nepracuje (`phoneAckProblem`), a tak to drží
  // `AUTO_CLEAR_STABLE_MS`, kontrola je hotová a incident se uzavře sám (zapíše se do logu). Týká se jen incidentu
  // z předchozího běhu, incidentů kopírky (za vypnuté kopírky) a blokací účtu, které se vážou k pozici nebo k zavírání.
  // Neznámý stav adaptéru (`state-undetermined`, `forced-logout`, …) a nejistý zápis vstupu dál čekají na člověka.
  const AUTO_CLEAR_STABLE_MS = 10_000;
  const AUTO_CLEAR_KINDS = ['bracket-legs-missing', 'bracket-orphan-legs', 'flatten-orders-remain',
    'flatten-cancel-unconfirmed', 'flatten-interrupted', 'protective-order-mismatch', 'protection-exceeds-position', 'bracket-lost-after-move'];
  let flatSince: number | null = null;
  let autoClearing = false;
  const autoClearIncidents = async (): Promise<void> => {
    if (READ_ONLY || draining || autoClearing || activeCommands > 0) return;
    if (phoneAckProblem() !== null) { flatSince = null; return; }
    const now = Date.now();
    flatSince ??= now;
    if (now - flatSince < AUTO_CLEAR_STABLE_MS) return;
    autoClearing = true;
    try {
      // 1) Incident z předchozího běhu: nejdřív trvalý zápis, teprve pak uvolnit paměť (stejně jako potvrzení na Macu).
      const open = runRecord?.openIncident ?? null;
      if (open && runMode !== 'test' && broker.isConnected()) {
        const cleared = acknowledgeRunIncident(runRecord!, open.id);
        if (cleared) {
          try {
            saveRun(cleared);
            console.log(`[běh] incident z minulého běhu uzavřen samočinně (všechny účty flat bez příkazů): ${open.message}`);
            for (const item of [exec!, ...followerExecs.values()]) { item.checkConsent(); item.releaseHold(); }
          } catch (error) { console.log(`[běh] samočinné uzavření incidentu nejde uložit (${(error as Error).message}) — čeká na potvrzení`); }
        }
      }
      // 2) Blokace účtu vázaná na pozici nebo zavírání (účet je flat bez příkazů → není co hlídat).
      for (const item of [exec!, ...followerExecs.values()]) {
        const blocked = item.state().blocked;
        if (!blocked || !AUTO_CLEAR_KINDS.some((kind) => blocked.startsWith(`${kind}:`))) continue;
        if (phoneAckProblem() !== null) break;
        const result = await item.execute({ op: 'ack' } as LocalExecCommand);
        if (result.ok) console.log(`[incident] uzavřen samočinně (účty flat bez příkazů): ${blocked}`);
      }
      // 3) Kopírka: za vypnuté kopírky incident jen brání zapnutí — a zapnutí stejně chce flat účty.
      if (copier && copier.mode() !== 'armed') {
        for (let guard = 0; guard < 10; guard++) {
          const incident = copier.status().incident;
          if (!incident || phoneAckProblem() !== null) break;
          const done = copier.acknowledge(incident.id);
          if (!done.ok) break;
          console.log(`[kopírka] incident uzavřen samočinně (účty flat bez příkazů): ${incident.message}`);
        }
      }
    } finally { autoClearing = false; }
  };
  if (!READ_ONLY) setInterval(() => { void autoClearIncidents().catch((error: unknown) => console.log(`[incident] samočinné uzavření selhalo: ${(error as Error).message}`)); }, 2_000).unref();

  // Skutečný systém: zapisovat smí jen appka (produkce a vývojová :3000). QA stránka (4185), náhled designu (5273)
  // a další povolené původy jen čtou — na skutečném účtu by „měření“ bylo skutečným obchodem (Codex/oponentura 29. 11.).
  const TRADE_ORIGINS = new Set(['http://localhost:3000', 'http://127.0.0.1:3000', 'https://alphatrade-mentor-15.vercel.app']);
  server.on('connection', (socket, req) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/$/, '') : '';
    const scope: DeviceScope = IS_TEST_SYSTEM || TRADE_ORIGINS.has(origin) ? 'full' : 'read';
    // `local` (potvrzení incidentu, správa zařízení, vypnutí zastavení, předání) jen pro původy appky — ostatní místní
    // původy jen čtou (oponentura 29. 11., A–E P2-1).
    serveClient(socket, { scope, local: scope === 'full', label: scope === 'full' ? 'tento Mac' : `tento Mac (${origin || 'bez původu'}, jen čtení)` });
  });

  // ── Spárovaná zařízení (telefon) ────────────────────────────────────────────────────────────────────────────
  // Vlastní port JEN pro spárovaná zařízení: sem míří Tailscale Serve. Klíč ze souboru (PC) tu neplatí, takže
  // vystavením tohoto portu se neotevře cesta pro kohokoli, kdo by znal starý sdílený klíč. Poslouchá dál jen
  // na 127.0.0.1 — do sítě ho pouští až Tailscale (šifrovaně, jen zařízením ve Filipově síti).
  // Seznam zařízení je pro každý systém ZVLÁŠŤ: brána drží seznam v paměti a ukládá ho celý, takže sdílený soubor
  // by druhá instance (Test vedle Lucidu) přepsala svou starou verzí — odvolaný telefon by se vrátil i na skutečný účet.
  // Skutečný systém si nechává původní `devices.json` (v něm je už spárovaný telefon).
  const devicesFile = join(userInfo().homedir, 'Library', 'Application Support', 'AlphaTrade', 'rithmic', IS_TEST_SYSTEM ? 'devices-rithmic-test.json' : 'devices.json');
  const mobileServer = MOBILE_PORT === null ? null : new WebSocketServer({ host: '127.0.0.1', port: MOBILE_PORT, maxPayload: 16 * 1024, verifyClient: (info: { origin?: string; req: { headers: Record<string, string | string[] | undefined> } }) => gateway!.verify(info.origin, info.req.headers) });
  const gateway = createDeviceGateway({
    store: fileDeviceStore(devicesFile),
    origins: MOBILE_ORIGINS,
    tailscaleLogin: TAILSCALE_LOGIN,
    serve: (socket, device) => serveClient(socket as WebSocket, { scope: device.scope, local: false, label: device.name, deviceId: device.id }),
    log: (text) => console.log(`[zařízení] ${text}`),
  });
  mobileServer?.on('connection', (socket) => gateway.accept(socket));
  function manageDevices(command: Record<string, unknown>): unknown {
    if (MOBILE_PORT === null) throw new Error('služba běží bez portu pro zařízení — spusť ji s --mobile');
    return gateway.manage(command);
  }
  const activeDevice = (id: string) => gateway.active(id);
  setInterval(() => console.log(`[ceny ${logClock()}Z] ticků ${tickCount}, poslední cena ${displayPrice(Date.now())}`), 15_000).unref();
  setInterval(() => {
    if (exchangeLag.length || gatewayLag.length) {
      console.log(`[měření ${logClock()}Z] cena burza → Mac: ${quantiles(exchangeLag)} · brána Rithmicu → Mac: ${quantiles(gatewayLag)} · max mezera ticků ${Math.round(maxTickGapMs)} ms · smyčka max ${Math.round(maxLoopLagMs)} ms`);
    }
    exchangeLag = [];
    gatewayLag = [];
    maxTickGapMs = 0;
    maxLoopLagMs = 0;
    if (orderFlow) console.log(orderFlow.metricsLine());
  }, 60_000).unref();
  console.log(`Aplikace u Rithmicu: "${APP_NAME}" · systém "${SYSTEM}"${READ_ONLY ? ' · JEN PRO ČTENÍ (příkazy vypnuté)' : ''}`);
  console.log(`Místní proces běží: ws://127.0.0.1:${PORT} · ${SYSTEM} · ${CONTRACT} · účet ${chartId()}`);
  // Zkušební stránka jen pro Rithmic Test (na skutečném účtu by odkaz vedl ke klíči skutečné služby — Codex 3. kolo).
  if (IS_TEST_SYSTEM) console.log(`Stránka: http://127.0.0.1:${QA_PORT}/tests/qa/rithmic-live.html#token=<viz ${tokenPath}>`);
  console.log(`Účty přihlášení: ${accountNames().join(', ') || '—'} (graf: ${broker.accountName(chartId()) ?? 'neznámý'}${followerExecs.size ? `, followeři: ${[...followerExecs.keys()].join(', ')}` : ''})`);
  if (IS_TEST_SYSTEM && copier) console.log(`Kopírka: http://127.0.0.1:${QA_PORT}/tests/qa/rithmic-copier.html?service=1&port=${PORT}#token=<viz ${tokenPath}>`);
  if (MOBILE_PORT !== null) console.log(`Zařízení (telefon): ws://127.0.0.1:${MOBILE_PORT} — ven jen přes Tailscale Serve; ${gateway.summary()}${TAILSCALE_LOGIN ? ` · jen pro ${TAILSCALE_LOGIN}` : ' · POZOR: bez --tailscale-login port ověřuje jen klíč zařízení'}`);
  const stop = (exitCode = 0): void => {
    if (draining) return;
    draining = true;
    // Jako první a synchronně: posoudit riziko (ještě před odpojením — bez spojení by bylo vždy „neznámé“) a zapsat
    // konec běhu. Neznámý stav = riziko (INV-UI-01); nebezpečný konec obchodu/zavírání = trvalý incident.
    try {
      const detail = runMode === 'trade' || runMode === 'close'
        ? exposureDetail({
          // Leader i followeři a kopírka (critic 1. 12., nález 5); neověřená identita = nejde posoudit = riziko.
          connected: broker.isConnected(),
          canRestart: servedIds() !== null && (leadGone() || exec!.canRestart(CONTRACT, { ignoreBlockedKind: 'previous-run-unsafe' }))
            && otherExecsForRestart().every((item) => item.canRestart(CONTRACT, { ignoreBlockedKind: 'previous-run-unsafe' }))
            && (copier ? copier.exposureProblem() === null : copierFileProblem({ incidents: false }) === null),
          activeCommands, uncertainWrite: uncertainAccounts.size > 0,
          recentWriteMs: lastWriteAt === null ? null : performance.now() - lastWriteAt,
          unknownPositions: (servedIds() ?? []).flatMap((account) => broker.unsettledPositions?.(account) ?? []),
        })
        : null;
      finishRun(detail ? { exposed: true, detail } : { exposed: false });
    } catch { finishRun({ exposed: true, detail: 'stav při ukončení nejde posoudit' }); }
    console.log('Končím (příkazy u Rithmicu zůstávají, jak jsou).');
    try { tradeRecorder?.flush(); } catch { /* záznam deníku nesmí zdržet konec */ }
    server.close();
    mobileServer?.close();
    broker.stop();
    ticker.close();
    setTimeout(() => process.exit(exitCode), 200);
  };
  onSignal = () => stop();
  // Točení účtů (8. 12. 2026): výchozí účet zmizel z přihlášení a je za něj náhrada (`resolveDefaultAccount`) →
  // služba se po dvou kontrolách sama restartuje (kód 1 → launchd ji spustí znovu) a start zvolí ji. Jen v úplném
  // klidu na všech účtech a s rezervou přihlášení; jinak čeká. Nikdy, když by volba dala stejný (chybějící) účet — bez
  // smyčky restartů.
  if (SERVICE_JOB && ALL_ACCOUNTS && installedRawOk) {
    let goneChecks = 0;
    setInterval(() => {
      try {
        if (draining || !leadGone()) { goneChecks = 0; return; }
        const session = sessionAccounts();
        const choice = resolveDefaultAccount({ installed: chartAccountName ?? installedRawOk.account, known: { accounts: session, at: Date.now() }, ...defaultSources(), now: Date.now() });
        if (!choice.replaced || choice.account === chartAccountName || !session.includes(choice.account)) { goneChecks = 0; return; }
        const calm = servedIds() !== null && !activeCommands && uncertainAccounts.size === 0 && restartBudgetAvailable()
          && otherExecsForRestart().every((item) => item.canRestart(CONTRACT))
          && (copier ? copier.restartProblem() === null : copierFileProblem() === null)
          && (lastWriteAt === null || performance.now() - lastWriteAt >= 5_000)
          && !(servedIds() ?? []).some((account) => (broker.unsettledPositions?.(account) ?? []).length > 0);
        if (!calm) { if (goneChecks === 0) console.log(`[účty] výchozí účet ${chartAccountName} chybí v přihlášení — restart s účtem ${choice.account} počká na klid na všech účtech`); goneChecks = 1; return; }
        goneChecks += 1;
        if (goneChecks < 2) return;
        saveKnownAccounts(session);
        console.log(`[účty] výchozí účet ${chartAccountName} chybí v přihlášení — restartuji se, výchozím bude ${choice.account} (${DEFAULT_ACCOUNT_REASON[choice.reason!]})`);
        stop(1);
      } catch { /* posouzení selhalo = nic nedělat */ }
    }, 60_000).unref();
  }
  // Rolování kontraktu (15. 12. 2026): kontrakt je připnutý na celý běh. Když běžící služba přejde den rolování CME,
  // restartuje se sama (kód 1 → launchd) a start vybere další čtvrtletí. Jen v úplném klidu na všech účtech
  // (žádná pozice, příkaz ani nejistý zápis, kopírka v klidu = vypnutá), s rezervou přihlášení, mimo americkou
  // hlavní seanci a jen když Rithmic nový kontrakt zná. Klid se posoudí znovu těsně před restartem (po čekání
  // na Rithmic). Pokus se zapíše na disk: když start nový kontrakt nevezme, další pokus nejdřív za 6 h.
  if (SERVICE_JOB && !READ_ONLY && ['MNQ', 'NQ', 'ES', 'MES'].includes(requestedContract)) {
    const rollCalm = (): boolean => !draining && servedIds() !== null && !activeCommands && uncertainAccounts.size === 0 && restartBudgetAvailable()
      && (leadGone() || (exec?.canRestart(CONTRACT) ?? false))
      && otherExecsForRestart().every((item) => item.canRestart(CONTRACT))
      && (copier ? copier.restartProblem() === null : copierFileProblem() === null)
      && (lastWriteAt === null || performance.now() - lastWriteAt >= 5_000)
      && !(servedIds() ?? []).some((account) => (broker.unsettledPositions?.(account) ?? []).length > 0);
    let rollChecks = 0;
    let rollWaitLogged = false;
    let rollChecking = false;
    setInterval(() => {
      if (draining || rollChecking) return;
      try {
        const target = rollRestartTarget({ root: requestedContract, current: CONTRACT, nowMs: Date.now(), previousUnclean: Boolean(runRecord?.openIncident), lastAttempt: contractStateNow().rollAttempt ?? null });
        if (!target) { rollChecks = 0; return; }
        if (!rollCalm()) {
          if (!rollWaitLogged) console.log(`[kontrakt] den rolování: ${CONTRACT} → ${target}; přechod (restart služby) počká, až budou všechny účty flat bez příkazů a kopírka vypnutá`);
          rollWaitLogged = true; rollChecks = 0; return;
        }
        rollChecking = true;
        ticker.referenceData(target, 'CME').catch(() => null).then((known) => {
          if (!known) { console.log(`[kontrakt] ${target} Rithmic zatím nezná — zůstávám na ${CONTRACT}`); rollChecks = 0; return; }
          rollChecks += 1;
          if (rollChecks < 2) return;
          // Za čekání na Rithmic mohl přijít ARM, příkaz nebo vyplnění → posoudit znovu.
          if (!rollCalm()) { rollChecks = 0; return; }
          saveContractState({ ...contractStateNow(), rollAttempt: { to: target, at: Date.now() } });
          console.log(`[kontrakt] den rolování: ${CONTRACT} → ${target}, účty v klidu — restartuji se na nový kontrakt`);
          stop(1);
        }).catch((error) => { console.log(`[kontrakt] přechod selhal (${error instanceof Error ? error.message : String(error)})`); })
          .finally(() => { rollChecking = false; });
      } catch { rollChecking = false; /* posouzení selhalo = nic nedělat */ }
    }, 60_000).unref();
  }
  // Čtení (launchd): zastavený adaptér (např. vyčerpaný rozpočet přihlášení za výpadku sítě) nesmí tiše běžet
  // bez cen — skončit chybou, launchd za 30 s zkusí znovu; trvalé okno přihlášení drží strop.
  if (READ_JOB) setInterval(() => { if (broker.isHalted?.()) { console.error('[čtení] adaptér je zastavený — končím, launchd zkusí znovu'); stop(1); } }, 15_000).unref();
  // Stálá obchodní služba: zastavený adaptér (vynucené odhlášení, vyčerpané okno, nejistý stav) se úmyslně nepřihlašuje
  // znovu — restart by to obešel. Blokace do ruční instalace a konec (kód 0); riziko při konci zapíše `stop()` (incident).
  if (SERVICE_JOB) {
    requestJobHold = (reason) => {
      console.error(`[služba] ${reason} — končím a čekám na ruční spuštění (install-rithmic-service.sh)`);
      holdJob(serviceHoldFile, reason);
      stop(0);
    };
    if (pendingJobHold) requestJobHold(pendingJobHold);
    setInterval(() => {
      if (!broker.isHalted?.()) return;
      // Vyčerpané okno přihlášení se samo uvolní: konec kódem 1, launchd zkusí znovu (start se k Rithmicu nepřipojí,
      // dokud okno nepustí). Vynucené odhlášení, odmítnutí, nejistý stav = blokace (critic 29. 11., P2-2).
      if (haltedAdapterAction(budgetRefused) === 'retry-later') {
        console.error('[služba] adaptér účtu stojí kvůli oknu přihlášení — končím, launchd zkusí znovu, až se okno uvolní');
        stop(1);
        return;
      }
      requestJobHold?.('adaptér účtu se zastavil (vynucené odhlášení, odmítnuté přihlášení nebo nejistý stav)');
    }, 15_000).unref();
  }

}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  finishRunOnFailure?.(message);
  console.error('SELHALO:', message);
  // Čtení: odmítnuté přihlášení (heslo, oprávnění, vypnutý uživatel) se opakováním nespraví a časté pokusy můžou
  // účet zamknout → zastavit natrvalo (kód 0 = launchd nerestartuje) a čekat na ruční spuštění. Síť a vyčerpaný
  // rozpočet přihlášení (ten se k Rithmicu vůbec nepřipojí) → kód 1, launchd zkusí znovu.
  const loginRejected = (error instanceof RithmicRequestError && error.outcome === 'rejected' && error.templateId === 10)
    || /odmítl požadavek 10:|přihlášení bez odpovědi/.test(message);
  if (READ_JOB && loginRejected) {
    try { mkdirSync(dirname(readHoldFile), { recursive: true }); writeFileSync(readHoldFile, `${new Date().toISOString()} ${message.slice(0, 300)}`, { mode: 0o600 }); } catch { /* bez značky by launchd zkoušel dál — přesto končit */ }
    process.exit(0);
  }
  if (SERVICE_JOB) {
    // Odmítnuté přihlášení = blokace hned. Start, který už spotřeboval přihlášení k účtu = drahý (3/h, 5/den = blokace).
    // Síť a plné okno (k Rithmicu se nepřipojí) = levné: kód 1 a launchd zkusí znovu (critic 29. 11., P2-2).
    const kind = classifyStartFailure({ loginRejected, accountLoginSpent });
    const hold = kind === 'login-rejected' ? message : kind === 'costly' ? noteCostlyFailure(Date.now()) : null;
    if (hold) {
      holdJob(serviceHoldFile, kind === 'login-rejected' ? hold : `${hold}: ${message}`);
      console.error('[služba] dál se sama nespouští — po kontrole: scripts/rithmic/install-rithmic-service.sh');
      process.exit(0);
    }
  }
  process.exit(1);
});
