import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const server = readFileSync('scripts/rithmic/devTradeServer.ts', 'utf8');

describe('stále připravený obchod (--always-trading) — zapojení ve službě', () => {
  it('bez TTY, souhlasu a věty; nekombinuje se s režimy souhlasu ani s Touch ID', () => {
    expect(server).toContain('const LIVE_TRADING = process.argv.includes(\'--live-trading\') || CLOSE_ONLY || ALWAYS;');
    expect(server).toContain('if (LIVE_TRADING && !ALWAYS) {'); // TTY a souhlas jen ve starém režimu
    expect(server).toContain("throw new Error('--always-trading se nekombinuje s --live-trading ani --close-only')");
    expect(server).toMatch(/resumeWithTouch && \(!LIVE_TRADING \|\| CLOSE_ONLY \|\| ALWAYS/);
  });
  it('strop, SL a funkce z konfigurace instalátoru (ne z argv), neověřené funkce výchozí vypnuté', () => {
    expect(server).toContain("const tradingConfig: TradingConfigResult | null = ALWAYS ? readTradingConfigNow() : null;");
    expect(server).toContain('const manualCap = ALWAYS ? alwaysCap :');
    expect(server).toContain("(IS_TEST_SYSTEM || (LIVE_TRADING && !CLOSE_ONLY && !ALWAYS) ? { pendingAdd: true");
    expect(server).toContain('(ALWAYS ? { pendingAdd: features.pendingAdd, multiPairSwap: features.multiPairSwap, entrySplit: features.entrySplit');
    expect(server).toContain("(LIVE_TRADING && !CLOSE_ONLY && !ALWAYS && process.argv.includes('--multi-entry'))");
  });
  it('kontrola vstupu = zastavení ∪ konfigurace ∪ účet; generace zastavení; problém služby jen zastaví vstupy (nekončí)', () => {
    expect(server).toContain('problem: () => alwaysSnapshot(account).problem,');
    expect(server).toContain('snapshot: () => alwaysSnapshot(account),');
    expect(server).toContain('return { problem: tradingProblem({ config: tradingConfig!, halt: halt.halted ? halt.reason : null, accounts: sessionAccounts(), ...(account !== undefined ? { target: account } : {}) }) ?? codeProblem ?? (identity ? `${identity} — nic se neodesílá ani nezavírá` : null), epoch: halt.generation };');
    // E: jen nainstalovaná verze (git HEAD + čistý strom), zjištěno jednou při startu
    expect(server).toContain("return installedCodeProblem({ head: git(['rev-parse', 'HEAD'])?.trim() ?? null, dirty: git(['--no-optional-locks', 'status', '--porcelain', '--untracked-files=normal']), installedCommit: tradingConfig.config.installedCommit });");
    expect(server).toContain('epoch: () => haltNow().generation,');
    const block = server.slice(server.indexOf('  if (ALWAYS) {\n    // Stále připravený obchod: žádná věta ani souhlas.'), server.indexOf('  } else if (LIVE_TRADING) {'));
    expect(block).not.toContain('throw new Error');
    expect(block).not.toContain('broker.stop()');
  });
  it('nouzové zastavení: zapnout odkudkoli, vypnout jen na Macu; neomezuje ho brzda počtu příkazů; stav v hello', () => {
    const op = server.slice(server.indexOf("if (rawCommand.op === 'trading-halt') {"), server.indexOf('const denied = scopeProblem(access.scope, rawCommand.op);'));
    expect(op).toContain("if (!on && !access.local) throw new Error('obchod jde znovu povolit jen na Macu, kde služba běží');");
    expect(op.indexOf('changeTradingHalt(haltFile,')).toBeGreaterThan(0);
    // vypnout jen viděnou generaci; zapnout se povede vždy (při selhání zápisu aspoň v paměti)
    expect(op).toContain("if (!on && !Number.isSafeInteger(rawCommand.generation)) throw new Error(");
    // zastavení čekající na zápis na disk: vypnout nejde, služba zápis opakuje
    expect(op).toContain("if (!on && haltForced) throw new Error('nouzové zastavení se teprve zapisuje na disk");
    expect(server).toContain('if (LIVE_TRADING && !IS_TEST_SYSTEM) setInterval(flushForcedHalt, 2_000).unref();');
    expect(server).toContain("return haltForced ? { halted: true, generation: -1, reason: haltForced.reason } : next.state;");
    // vynucené odhlášení během startu: automatika se nespustí
    expect(server).toContain('if (pendingJobHold) throw new Error(`během startu: ${pendingJobHold}`);');
    // zavírání / souhlas: účet z lucid.env = jediný účet relace už při startu
    expect(server).toContain('const problem = identity ?? (CLOSE_ONLY ?');
    // značka instalace platí jen pro živý instalátor téhož bootu
    expect(server).toContain('?? installMarkActive();');
    expect(server.indexOf("if (rawCommand.op === 'trading-halt') {")).toBeLessThan(server.indexOf('const denied = scopeProblem(access.scope, rawCommand.op);'));
    expect(server).toContain("message.command.op !== 'flatten' && message.command.op !== ('trading-halt' as string)");
    expect(server).toContain('...(ALWAYS ? { alwaysTrading: true, tradingBlocked: alwaysSnapshot().problem } : {}), ...(installedAccount ? { closeBlocked: accountWriteProblem(installedAccount, sessionAccounts()) } : {}), ...(LIVE_TRADING && !IS_TEST_SYSTEM ? { tradingHalt: haltNow(), tradingHaltInstance: haltInstanceTag(instanceKey) } : {})');
    // důvod blokace i na prázdném účtu
    expect(server).toContain("broadcast({ type: 'trading-blocked', tradingBlocked: now });");
  });
});

describe('kdo smí poslat příkaz (fáze 2 v3.1, D)', () => {
  const qaLive = readFileSync('tests/qa/rithmic-live.tsx', 'utf8');
  const qaScreen = readFileSync('tests/qa/rithmic-screen.tsx', 'utf8');
  const qaStart = readFileSync('tests/qa/start-rithmic.mjs', 'utf8');
  const pair = readFileSync('scripts/rithmic/pairDevice.ts', 'utf8');
  it('QA stránky jen na Rithmic Test (3321) a jen z Macu; jiný systém = odpojit, nic neposlat', () => {
    for (const page of [qaLive, qaScreen]) {
      expect(page).toContain('const SERVER = LOCAL ? `ws://127.0.0.1:3321/?token=${encodeURIComponent(TOKEN)}` : \'\';');
      expect(page).not.toMatch(/ws:\/\/[^`'"]*:3311/); // žádné spojení na skutečný účet (zmínka v komentáři nevadí)
    }
    expect(qaLive).toContain("if ((message as Hello).system !== 'Rithmic Test') { socket.close();");
    expect(qaScreen).toContain("if (!SERVER || trading.system !== 'Rithmic Test') {");
    expect(qaLive).toContain("if (helloRef.current?.system !== 'Rithmic Test') { say('Neodesláno: služba zatím nepotvrdila Rithmic Test.', 'bad');");
    expect(qaStart).not.toContain('3311');
  });
  it('skutečný systém: zapisovat smí jen appka (produkce, :3000); ostatní původy jen čtou; Rithmic Test má vlastní klíč', () => {
    expect(server).toContain("const TRADE_ORIGINS = new Set(['http://localhost:3000', 'http://127.0.0.1:3000', 'https://alphatrade-mentor-15.vercel.app']);");
    expect(server).toContain("const scope: DeviceScope = IS_TEST_SYSTEM || TRADE_ORIGINS.has(origin) ? 'full' : 'read';");
    expect(server).toContain("const tokenPath = join(results, IS_TEST_SYSTEM ? 'dev-token-rithmic-test' : 'dev-token');");
    for (const script of ['nightSuite', 'measureReduce', 'measureProtectPair']) {
      expect(readFileSync(`scripts/rithmic/${script}.ts`, 'utf8')).toContain("'results', 'dev-token-rithmic-test')");
    }
  });
  it('párování: výchozí Rithmic Test a jen čtení; plný rozsah na skutečném účtu jen z terminálu', () => {
    expect(pair).toContain("const PORT = arg('port') ?? '3321';");
    expect(pair).toContain("const scope = arg('scope') ?? 'read';");
    expect(pair).toContain("if (pairing && !TEST && scope === 'full' && (!process.stdin.isTTY || !process.stdout.isTTY))");
  });
});

describe('launchd a staré cesty (fáze 2 v3.1, F + H)', () => {
  const installer = readFileSync('scripts/rithmic/install-rithmic-service.sh', 'utf8');
  const sync = readFileSync('scripts/rithmic/orderFlowArchiveSync.ts', 'utf8');
  const lucid = readFileSync('scripts/rithmic/lucid.sh', 'utf8');
  it('služba pod launchd: odmítnuté přihlášení, zastavený adaptér a 3 pády v řadě = blokace do ruční instalace; automatika jen z rezervy', () => {
    expect(server).toContain("const SERVICE_JOB = process.argv.includes('--always-trading') && process.env.RITHMIC_SERVICE_JOB === '1';");
    expect(server).toContain('const kind = classifyStartFailure({ loginRejected, accountLoginSpent });');
    expect(server).toContain("const hold = kind === 'login-rejected' ? message : kind === 'costly' ? noteCostlyFailure(Date.now()) : null;");
    expect(server).toContain("requestJobHold?.('adaptér účtu se zastavil");
    expect(server).toContain("if (haltedAdapterAction(budgetRefused) === 'retry-later') {");
    // pád procesu se počítá při dalším startu (úspěšný start nic nenuluje)
    expect(server).toContain('if (SERVICE_JOB && previous && previous !== \'invalid\' && previousRunCrashed(previous.lastRun?.state)) {');
    expect(server).not.toContain('setServiceFailures(0)');
    // odmítnutí přihlášení na cenách/historii = žádný další pokus; vynucené odhlášení = blokace
    expect(server).toContain('if (loginRefusedByRithmic(error)) throw error;');
    expect(server).toContain('refusedPlants.add(plant);');
    expect(server).toContain('jobHold(`vynucené odhlášení spojení ${plant}');
    expect(server).toContain('if (pendingJobHold) requestJobHold(pendingJobHold);');
    expect(server).toContain('haltOnLoginRejected: true,');
    // levné opakování startu nepřihlašuje ceny a historii, když by účet stejně neprošel
    expect(server.indexOf('const block = accountLoginPrecheck();')).toBeGreaterThan(0);
    expect(server.indexOf('const block = accountLoginPrecheck();')).toBeLessThan(server.indexOf("if (!plantLoginAllowed('ticker')) throw"));
    // nečitelná blokace = blokace
    expect(server).toContain("const reason = holdState(() => readFileSync(serviceHoldFile, 'utf8')) ?? installMarkActive();");
    expect(server).toContain('const loginCap = READ_ONLY || SERVICE_JOB ? RMS_READ_ONLY_LOGINS_PER_HOUR_CAP : RMS_LOGINS_PER_HOUR_CAP;');
    expect(server).toContain('READ_ONLY || SERVICE_JOB ? RMS_READ_ONLY_WEEKLY_CAP : RMS_QUERY_WEEKLY_CAP');

  });
  it('instalátor: jen kanonický čistý checkout, účet z lucid.env, výchozí strop 3 a SL povinný, nahradí čtení', () => {
    expect(installer).toContain('die "Instalátor jde spustit jen z $CANONICAL');
    expect(installer).toContain('die "Checkout služby má neuložené nebo nesledované soubory');
    expect(installer).toContain('status --porcelain --untracked-files=normal');
    // volby jen výslovně (jinak převezme ověřenou předchozí konfiguraci); spouští člověk v terminálu
    expect(installer).toContain('MAXQ=""; SL=""; FEATURES=""');
    expect(installer).toContain('[ -t 0 ] && [ -t 1 ] || die "Instalátor spouští člověk v terminálu');
    // jedna instalace najednou; zámek účtu se ověřuje; úspěch až po ověření nástupce
    expect(installer).toContain('if ! mkdir "$INSTALL_LOCK" 2>/dev/null; then');
    expect(installer).toContain('print -r -- "$$ $BOOT" > "$INSTALL_LOCK/owner"');
    expect(installer).toContain('[ -n "$JOB_PID" ] && [ "$HOLDER" = "$JOB_PID" ] || die');
    expect(installer).toContain('verify --key "$KEY" --label "$LABEL" --old-run');
    expect(installer).toContain('init-halt --key "$KEY" --had-config "$HAD_CONFIG"');
    // nejistý výsledek předání a živá stará služba = nic neodpojovat
    expect(installer).toContain('if [ "$HANDOFF_RC" != 0 ] && kill -0 "$JOB_PID" 2>/dev/null; then');
    expect(installer).toContain('<string>--always-trading</string>');
    expect(installer).toContain('<key>RITHMIC_SERVICE_JOB</key><string>1</string>');
    expect(installer).toContain('launchctl bootout "$DOMAIN/$READ_LABEL"');
    expect(installer).not.toContain('--live-trading</string>');
  });
  it('sync stálou službu nezastavuje a při ní historii nestahuje; lucid.sh při ní skutečný účet nespustí', () => {
    expect(sync).toContain("else if (tradingServiceInstalled) say(");
    expect(sync).toContain('if (!readJob || tradingServiceInstalled || DRY');
    expect(sync.indexOf('else if (tradingServiceInstalled)')).toBeLessThan(sync.indexOf('else if (service === null) backfill(null);'));
    expect(lucid).toContain('com.alphatrade.rithmic-service.plist');
    expect(lucid.indexOf('com.alphatrade.rithmic-service.plist')).toBeLessThan(lucid.indexOf('ENV_FILE='));
  });
});

describe('oponentura A–E (29. 11.)', () => {
  it('nouzové zastavení platí i pro obchod se souhlasem; ovládání na každém skutečném účtu; stav v hello', () => {
    const consent = server.slice(server.indexOf('} } : LIVE_TRADING ? { liveTrading: {'));
    expect(consent.slice(0, 600)).toContain('const halt = haltNow();\n        if (halt.halted) return halt.reason;');
    expect(consent.slice(0, 600)).toContain('epoch: () => haltNow().generation,');
    expect(server).toContain("if (!LIVE_TRADING || IS_TEST_SYSTEM) throw new Error('nouzové zastavení patří ke skutečnému účtu');");
    expect(server).toContain('...(LIVE_TRADING && !IS_TEST_SYSTEM ? { tradingHalt: haltNow(), tradingHaltInstance: haltInstanceTag(instanceKey) } : {})');
    expect(server).toContain("if (typeof rawCommand.on !== 'boolean') throw new Error('nouzové zastavení: on musí být true nebo false');");
    expect(server).toContain('changeTradingHalt(haltFile, { on, ...(on ? {} : { expectGeneration: rawCommand.generation as number }), by: access.label, now: Date.now(), requireRecord: ALWAYS });');
    expect(consent.slice(0, 600)).toContain('snapshot: () => { const halt = haltNow(); return { problem: halt.halted ? halt.reason : consentModeProblem(account), epoch: halt.generation }; },');
  });
  it('správa (potvrzení, zařízení, vypnutí zastavení, předání) jen pro původy appky', () => {
    expect(server).toContain("serveClient(socket, { scope, local: scope === 'full',");
    // Předání ve stálé službě je od části G povolené, ale vázané na běh (viz „řízené předání v2“).
    expect(server).toContain('const mayHandOff = (beforeRead = false) => servedIds() !== null && access.local && LIVE_TRADING');
  });
  it('osiřelá přikoupení se hlídají na skutečném účtu vždy; smazaný soubor zastavení = zastaveno', () => {
    expect(server).toContain('...(LIVE_TRADING ? { pendingAddWatch: true } : {}),');
    expect(server).toContain('const next = effectiveHalt(readTradingHalt(haltFile, nodeReadFile, { requireRecord: ALWAYS }), haltMaxSeen);');
  });
});

describe('Codex A–E (29. 11.)', () => {
  it('stálá služba: jiný účet = žádný zápis ani automatika; zastavení a pád = pokus o zrušení čekajících vstupů; odvolaný telefon v poslední kontrole', () => {
    expect(server).toContain("cancelPendingOnStop: follower ? 'previous-run' as const : true,");
    expect(server).toContain('...(installedAccount ? { accountProblem: () => accountWriteProblem(installedAccount, sessionAccounts(), account) } : {}),');
    expect(server).toContain('const installedAccount = LIVE_TRADING && !IS_TEST_SYSTEM ? (() => {');
    expect(server).toContain('return installedAccountOf(raw, envAccount, envFollowers, ALWAYS);');
    expect(server).toContain("const stillAllowed = () => (access.deviceId && !activeDevice(access.deviceId) ? 'zařízení bylo mezitím odvoláno — příkaz neodešel' : null);");
    // Kopírka: leader jde přes ni se stejnou poslední kontrolou klienta.
    expect(server).toContain('const out = await copier.executeLeader(message.command, { stillAllowed });');
    expect(server).toContain('} else result = await exec!.execute(message.command, { stillAllowed });');
    expect(server).toContain("dirty: git(['--no-optional-locks', 'status', '--porcelain', '--untracked-files=normal'])");
  });
});

describe('řízené předání v2 (fáze 2 v3.1, G)', () => {
  const client = readFileSync('scripts/rithmic/serviceHandoff.ts', 'utf8');
  const installer = readFileSync('scripts/rithmic/install-rithmic-service.sh', 'utf8');
  it('služba: vazba na běh (runId + PID), ne na souhlas; chybějící hodnoty neprojdou; rezerva přihlášení i pro ceny a historii', () => {
    expect(server).toContain("const bound = ALWAYS ? typeof wantedRun === 'string' && wantedRun === runId : typeof grantedAt === 'number' && grantedAt === startConsent?.grantedAt;");
    expect(server).toContain('if (!checkingRestart && pid === process.pid && bound && mayHandOff(true)) {');
    expect(server).toContain('maintenancePid: process.pid, ...(ALWAYS ? { maintenanceRunId: runId, maintenanceVersion: 2 } : {})');
    expect(server).toContain("recentPlantLogins: (() => { const stored: unknown = JSON.parse(readFileSync(plantWindowFile, 'utf8'));");
    expect(server).toContain('const weeklyCap = ALWAYS ? RMS_READ_ONLY_WEEKLY_CAP : RMS_QUERY_WEEKLY_CAP;');
  });
  it('klient: úspěch jen s výslovným accepted, koncem procesu a záznamem běhu ended-clean téhož runId', () => {
    expect(client).toContain("if (message.accepted === true && state === 'commit') return finish({ pid, runId, accepted: true });");
    // po odeslání potvrzení je ztracená odpověď nejistý výsledek (kód 4), ne „nic se nestalo“
    expect(client).toContain("const fail = (why: string) => finish(state === 'commit' ? { pid, runId, accepted: false } : { fail: why, committed: false });");
    expect(client).toContain("if (!run || run.runId !== outcome.runId || run.state !== 'ended-clean') {");
    expect(client).toContain('process.exit(4);');
    // identita před ukončením
    expect(client).toContain('if (message.maintenancePid !== expectPid) return fail(');
    expect(client).toContain("if (message.tradingHaltInstance !== haltInstanceTag(instanceKey) && message.tradingHaltInstance !== instanceKey) return fail(");
    expect(client).not.toContain('potvrzení se ztratilo a služba běží dál — nic se neukončilo');
    expect(client).toContain("if (message.alwaysTrading !== true || message.maintenanceVersion !== 2");
  });
  it('instalátor: běžící služba jen přes předání; neúspěch = nic se nemění', () => {
    expect(installer).toContain('"$NODE" --import "$LOADER" "$REPO/scripts/rithmic/serviceHandoff.ts" --expect-pid "$JOB_PID" --user "$LUCID_USER" || HANDOFF_RC=$?');
    expect(installer).toContain('if [ "$HANDOFF_RC" != 0 ] && [ "$HANDOFF_RC" != 4 ]; then die "Předání neprošlo');
    // volný zámek instance, ale živá launchd služba = jiná instance → nic neodpojit
    expect(installer).toContain('[ -z "$LIVE_PID" ] || die "Stálá služba běží');
    // chyba dotazu na launchd ≠ „úloha neběží“
    expect(installer).toContain('job_query "$LABEL"; LIVE_PID="$JQ_PID"');
    expect(installer).toContain('die "Stav launchd úlohy $1 nejde zjistit');
    // vlastní značka instalace, blokaci služby instalátor při neúspěchu nemění
    expect(installer).toContain('MARK="$STATE/service-install-in-progress"');
    expect(installer).not.toContain('HOLD_BACKUP');
    // launchctl list bez načtené úlohy nesmí s pipefail ukončit instalátor potichu
    expect(installer).not.toMatch(/sed -n 's\/\.\*"PID" = \\\(\[0-9\]\*\\\);\.\*\/\\1\/p'\)"/);
    expect(installer).toContain('[ "$HOLD_NOW" = "$HOLD_AT_START" ] || die');
    expect(installer).toContain('plutil -lint "$PLIST.new"');
  });
});

describe('instalátor: plist se opravdu vyrobí (critic 6. kolo)', () => {
  it('here-dokument dá platný plist a kontrola + přesun jsou ZA ním', () => {
    const installer = readFileSync('scripts/rithmic/install-rithmic-service.sh', 'utf8');
    const from = installer.indexOf('cat > "$PLIST.new" <<PLIST_EOF');
    const end = installer.indexOf('\nPLIST_EOF\n', from) + '\nPLIST_EOF\n'.length;
    const snippet = installer.slice(from, end);
    expect(snippet).not.toContain('plutil');
    expect(installer.slice(end, end + 200)).toMatch(/^plutil -lint "\$PLIST\.new"[^\n]*\nmv "\$PLIST\.new" "\$PLIST"\n/);
    const dir = mkdtempSync(join(tmpdir(), 'plist-'));
    const script = join(dir, 'make.zsh');
    writeFileSync(script, `PLIST=${dir}/svc.plist LABEL=com.test NODE=/usr/bin/true LOADER=/x/loader.mjs LUCID_USER=u TAILSCALE_LOGIN=t REPO=/x LOGDIR=/x\n${snippet}`);
    execFileSync('/bin/zsh', [script]);
    if (process.platform === 'darwin') execFileSync('/usr/bin/plutil', ['-lint', join(dir, 'svc.plist.new')]);
    expect(readFileSync(join(dir, 'svc.plist.new'), 'utf8')).toContain('<string>--always-trading</string>');
  });
});

describe('zastavení v appce (web)', () => {
  const hook = readFileSync('hooks/useRithmicLocalTrading.ts', 'utf8');
  const desk = readFileSync('components/RithmicLiveChart.tsx', 'utf8');
  it('hook: stav z hello i ze zpráv, reset relace ho maže, vypnutí nese POTVRZENOU generaci', () => {
    expect(hook).toContain("setTradingHalt(parseHalt(info.tradingHalt));");
    expect(hook).toContain("} else if (message.type === 'trading-halt') {");
    expect(hook).toContain("connectionRef.current?.send({ op: 'trading-halt', on, ...(on ? {} : { generation: confirmedGeneration }) })");
    expect(hook).toContain("if (!on && typeof confirmedGeneration !== 'number') return");
    expect(hook).toContain("          setTradingHalt(null);\n          setTradingBlocked(null);");
    expect(hook).toContain("const entryBlockedReason = tradingHalt?.halted ?");
    expect(hook).toContain("if ('closeBlocked' in message) setCloseBlocked(");
  });
  it('služba rozesílá změnu zastavení zvenčí a schopnost zavřít (každé 2 s jen při změně)', () => {
    expect(server).toContain("broadcast({ type: 'trading-halt', tradingHalt: haltNow(), closeBlocked: close,");
    expect(server).toContain('if (halt === publishedHalt && close === publishedClose) return;');
  });
  it('PC: zastavení má pevné místo (ostatní tlačítka nad ním), po zastavení štítek; povolení jinde, jen místní Mac, dialog s generací', () => {
    expect(desk).toContain('const haltControl = tradingHalt != null && !trading.readOnly;');
    expect(desk).toContain("const resumeOffered = haltControl && tradingHalt?.halted === true && trading.localAdmin && trading.helloFresh && link === 'open';");
    expect(desk).toContain('.then(() => changeTradingHalt(false, shown.generation))');
    expect(desk).toContain('const haltSettled = () => Date.now() - haltChangedAt.current >= 1_500;');
    expect(desk).toContain('{haltSlot}\n      </div>,\n      document.body,'); // i v prázdném stavu bez ceny
    expect(desk).not.toContain('resumeArmed');
  });
});
