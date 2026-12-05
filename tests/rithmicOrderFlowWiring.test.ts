import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Pojistky zapojení order flow do služby, která obchoduje naostro. Hlídají pořadí a místa v kódu,
 * na kterých stojí bezpečnost: data z druhého kontraktu (NQ) se nesmí dostat k upozorněním, svíčkám
 * ani cenám pro příkazy a order flow nesmí zdržet start cen ani rozpočet příkazů.
 */
const server = readFileSync('scripts/rithmic/devTradeServer.ts', 'utf8');
const launcher = readFileSync('scripts/rithmic/lucid.sh', 'utf8');
const hook = readFileSync('hooks/useRithmicLocalTrading.ts', 'utf8');
const at = (text: string, needle: string | RegExp): number => {
  const index = typeof needle === 'string' ? text.indexOf(needle) : text.search(needle);
  expect(index, `chybí: ${String(needle)}`).toBeGreaterThanOrEqual(0);
  return index;
};

describe('order flow ve službě — pojistky zapojení', () => {
  it('bez přepínače žádný feed: vzniká jen za --order-flow a jen na jednom místě', () => {
    expect(server).toMatch(/const ORDER_FLOW = process\.argv\.includes\('--order-flow'\);/);
    expect(server.match(/createOrderFlowFeed\(/g)).toHaveLength(1);
    const gate = at(server, 'if (ORDER_FLOW) {');
    const create = at(server, 'createOrderFlowFeed(');
    expect(create).toBeGreaterThan(gate);
    expect(create - gate).toBeLessThan(1_200);
    expect(server).toMatch(/let orderFlow: OrderFlowFeed \| null = null;/);
  });

  it('obchod jiného kontraktu (NQ) končí u order flow dřív než počítadlo, měření, upozornění a svíčky', () => {
    const handler = server.slice(at(server, 'onTick: (tick) => {'));
    const branch = at(handler, 'if (tick.symbol !== CONTRACT) {');
    const returns = handler.indexOf('return;', branch);
    expect(handler.slice(branch, returns)).toMatch(/orderFlow\?\.onTick\(tick\);/);
    expect(returns).toBeLessThan(at(handler, 'tickCount += 1;'));
    expect(returns).toBeLessThan(at(handler, 'exchangeLag.push('));
    expect(returns).toBeLessThan(at(handler, 'alertWatch?.onTrade('));
    expect(returns).toBeLessThan(at(handler, 'candles.onTick(tick)'));
    // Upozornění a svíčky dostávají vždy jen kontrakt grafu.
    expect(server).toMatch(/alertWatch\?\.onTrade\(tick\.tradePrice, tick\.receivedAt, CONTRACT\)/);
    expect(server.match(/candles\.onTick\(/g)).toHaveLength(1);
  });

  it('ceny pro kontroly příkazů se čtou jen z kontraktu grafu', () => {
    expect(server).toMatch(/serverPrice: \(symbol, use\) => \(symbol === CONTRACT \? freshPrice\(Date\.now\(\), use\) : null\)/);
    expect(server).not.toMatch(/serverQuote: \(symbol\) =>/);
    expect(server).toMatch(/serverFreshTrade: \(symbol\) => \(symbol === CONTRACT && feedOpen \? candles\.lastPrice\(CONTRACT, Date\.now\(\), REDUCE_TRADE_MAX_AGE_MS, PRICE_MAX_LAG_MS\) : null\)/);
  });

  it('start: feed vznikne bez čekání na síť, NQ se řeší až po odběru cen grafu a nečeká se na něj', () => {
    const create = at(server, 'createOrderFlowFeed(');
    const mainSubscribe = at(server, "const feedStartedAt = Date.now();\n  await ticker.subscribeMarketData(CONTRACT, 'CME', 1);\n  feedOpen = true;");
    const nq = server.indexOf('void startOrderFlowNq();', mainSubscribe);
    expect(create).toBeLessThan(mainSubscribe);
    expect(nq).toBeGreaterThan(mainSubscribe);
    expect(nq - mainSubscribe).toBeLessThan(700);
    expect(server.slice(at(server, 'if (ORDER_FLOW) {'), mainSubscribe)).not.toMatch(/await /);
    expect(server).not.toMatch(/await startOrderFlowNq\(/);
    expect(server).toMatch(/orderFlow\?\.feedOpened\(feedStartedAt, CONTRACT\);/);
  });

  it('odběr navíc je jen na obchody a kontrakt se značí za tekoucí až po jeho potvrzení', () => {
    const extra = server.slice(at(server, 'const subscribeOrderFlowExtra = async'), at(server, 'const startOrderFlowNq = async'));
    const subscribe = at(extra, "await ticker.subscribeMarketData(symbol, 'CME', 1);");
    expect(at(extra, 'flow.feedOpened(Date.now(), symbol);')).toBeGreaterThan(subscribe);
    expect(extra).toMatch(/if \(attempt < 2\) setTimeout\(/);
    expect(extra).toMatch(/if \(!flow \|\| forcedOut \|\| !feedOpen \|\| epoch !== orderFlowEpoch\) return;/);
    // Po potvrzení odběru se to dozvědí i už připojené stránky; pokus naplánovaný před výpadkem nic nepřihlásí.
    expect(at(extra, "broadcast({ type: 'of-ready', orderFlow: capability });")).toBeGreaterThan(at(extra, 'flow.feedOpened(Date.now(), symbol);'));
    expect(server).toMatch(/alertWatch\?\.feedLost\(\);\s+orderFlowEpoch \+= 1;\s+orderFlow\?\.feedLost\(\);/);
  });

  it('obnova cen: nejdřív kontrakt grafu, druhý odběr bez čekání; výpadek se order flow oznámí', () => {
    const restore = server.slice(at(server, 'function scheduleFeedRestore('), at(server, "console.log('[ticker] ceny obnoveny');"));
    expect(restore).toMatch(/await ticker\.subscribeMarketData\(CONTRACT, 'CME', 1\);\s+feedOpen = true;\s+orderFlow\?\.feedOpened\(Date\.now\(\), CONTRACT\);/);
    expect(restore).toMatch(/for \(const symbol of orderFlowExtras\) void subscribeOrderFlowExtra\(symbol\);/);
    expect(restore).not.toMatch(/await subscribeOrderFlowExtra/);
    expect(restore).toMatch(/if \(orderFlow && orderFlowExtras\.size === 0 && [^\n]+\) void startOrderFlowNq\(\);/);
    expect(server).toMatch(/if \(!flow \|\| orderFlowExtras\.size > 0 \|\| orderFlowNqLookups >= 3\) return;/);
  });

  it('žádost o odběr se řeší před rozpočtem příkazů, po kontrole odvolaného zařízení a nikdy nejde k brokerovi', () => {
    const handler = server.slice(at(server, "socket.on('message', (raw) => {"));
    const branch = at(handler, 'if (orderFlowRequest !== undefined && !message.command) {');
    const end = handler.indexOf('return;\n          }', branch);
    const body = handler.slice(branch, end);
    expect(body).toMatch(/if \(access\.deviceId && !activeDevice\(access\.deviceId\)\) \{ socket\.terminate\(\); return; \}/);
    expect(body).toMatch(/orderFlow \? orderFlow\.handle\(socket, orderFlowRequest\)/);
    expect(body).toMatch(/socket\.bufferedAmount < 64 \* 1024/);
    expect(body).not.toMatch(/exec[!.]|broker\.|recent\.push/);
    expect(branch).toBeLessThan(at(handler, "if (recent.length >= 20) throw new Error('příliš mnoho příkazů za krátkou dobu');"));
    expect(branch).toBeLessThan(at(handler, 'targetExec.execute(command'));
  });

  it('hello nabízí order flow jen když vrstva běží; odpojení klienta ji uklidí', () => {
    expect(server).toMatch(/\.\.\.\(orderFlow\?\.capability\(\) \? \{ orderFlow: orderFlow\.capability\(\) \} : \{\}\)/);
    expect(server).toMatch(/socket\.on\('close', \(\) => \{ clients\.delete\(socket\); orderFlow\?\.drop\(socket\); \}\);/);
  });

  it('služba drží Mac vzhůru jen po dobu svého života a až po získání zámku (druhá instance nic nespouští)', () => {
    const lock = at(server, 'acquireServiceLock(nodeLockFs, lockFile');
    const awake = at(server, "spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' })");
    expect(awake).toBeGreaterThan(lock);
    expect(awake).toBeLessThan(at(server, 'const socketFactory = (url: string): RithmicSocketLike =>'));
    expect(server.match(/caffeinate/g)!.length).toBeLessThanOrEqual(3);
  });

  it('čtení (launchd, běží pořád) si nebere rezervu obchodu: nečte limity, nižší stropy dotazů a přihlášení', () => {
    expect(server).toMatch(/if \(READ_ONLY \|\| CLOSE_ONLY \|\| !broker\.isConnected\(\)\) return;/);
    expect(server).toMatch(/spendRmsQuery\(stored, Date\.now\(\), weeklyCap - reserve\)/);
    expect(server).toMatch(/const weeklyCap = READ_ONLY \? RMS_READ_ONLY_WEEKLY_CAP : SERVICE_JOB \? RMS_SERVICE_WEEKLY_CAP : RMS_QUERY_WEEKLY_CAP;/);
    expect(server).toMatch(/const loginCap = READ_ONLY \|\| SERVICE_JOB \? RMS_READ_ONLY_LOGINS_PER_HOUR_CAP : RMS_LOGINS_PER_HOUR_CAP;/);
  });

  it('lucid.sh uvolní launchd čtení a vrátí ho jen, když značka patří jemu; služba se nespouští přes exec', () => {
    expect(launcher).toMatch(/launchctl bootout "\$DOMAIN\/\$READ_LABEL"/);
    expect(launcher).toMatch(/if \[ "\$\(cat "\$READ_MARK" 2>\/dev\/null\)" = "\$\$" \]; then/);
    expect(launcher).toMatch(/trap restore_read EXIT/);
    expect(launcher).not.toMatch(/^\s*exec /m);
  });

  it('stahování historie pozastaví jen službu čtení (PID úlohy = držitel zámku) a jen v přestávce CME, čtení vždy vrátí', () => {
    const sync = readFileSync('scripts/rithmic/orderFlowArchiveSync.ts', 'utf8');
    const branch = sync.slice(at(sync, 'else if (readJob && service === readJobPid()) {'), at(sync, "} else say(`historie: chybí ${missing.join(', ')} — běží obchodní služba"));
    expect(branch).toMatch(/const deadline = historyPauseDeadline\(Date\.now\(\)\);/);
    expect(at(branch, "launchctl('bootout'")).toBeGreaterThan(at(branch, 'try {'));
    expect(branch).toMatch(/finally \{[\s\S]*if \(serviceRunning\(\) === null && lucidPause\(\) === null\) \{\s+const out = launchctl\('bootstrap'/);
    expect(branch).toMatch(/backfill\(until\)/);
    // Druhé odpojení jen v samoopravě a jen u úlohy, která neběží (PID null) — nikdy u běžící služby.
    expect(sync.match(/launchctl\('bootout'/g)).toHaveLength(2);
    expect(sync).toMatch(/if \(!readJob \|\| tradingServiceInstalled \|\| DRY \|\| readJobPid\(\) !== null \|\| serviceRunning\(\) !== null/);
  });

  it('čtení pod launchd: odmítnuté přihlášení = trvalá blokace a kód 0, zastavený adaptér = konec kódem 1, místo pro lucid.sh = nespouštět', () => {
    const lock = at(server, 'acquireServiceLock(nodeLockFs, lockFile');
    const hold = at(server, 'const reason = readFileSync(readHoldFile');
    expect(hold).toBeGreaterThan(lock);
    expect(hold).toBeLessThan(at(server, 'const socketFactory = (url: string): RithmicSocketLike =>'));
    expect(server).toMatch(/if \(READ_JOB\) setInterval\(\(\) => \{ if \(broker\.isHalted\?\.\(\)\) \{[^}]*stop\(1\)/);
    expect(server).toMatch(/const READ_JOB = READ_ONLY && process\.env\.RITHMIC_READ_JOB === '1';/);
    const tail = server.slice(at(server, 'main().catch((error) => {'));
    expect(tail).toMatch(/error\.templateId === 10/);
    expect(tail).toMatch(/if \(READ_JOB && loginRejected\) \{[\s\S]*writeFileSync\(readHoldFile[\s\S]*process\.exit\(0\);/);
    const installer = readFileSync('scripts/rithmic/install-rithmic-read.sh', 'utf8');
    expect(installer).toMatch(/<key>KeepAlive<\/key><dict><key>SuccessfulExit<\/key><false\/><\/dict>/);
    expect(installer).toMatch(/<key>RITHMIC_READ_JOB<\/key><string>1<\/string>/);
  });

  it('spouštěč zapíná order flow jen proměnnou ORDER_FLOW=ano', () => {
    expect(launcher).toMatch(/FLOW=\(\)\n\[ "\$\{ORDER_FLOW:-\}" = "ano" \] && FLOW=\(--order-flow\)/);
    expect(launcher.match(/"\$\{FLOW\[@\]\}"/g)).toHaveLength(4);
  });

  it('appka: zprávy order flow jdou mimo stav Reactu a příkazy se jich netýkají', () => {
    const branch = hook.slice(at(hook, "} else if (message.type === 'of' || message.type === 'of-trade'"), at(hook, "} else if (message.type === 'tick') {"));
    expect(branch).toMatch(/orderFlow\?\.message\(message\);/);
    expect(branch).not.toMatch(/set[A-Z]\w*\(/);
    expect(hook).toMatch(/orderFlow\?\.sessionReset\(\);/);
    expect(hook).toMatch(/orderFlow = orderFlowLink\.attach\(\(request\) => connection\.sendOrderFlow\(request\)\);/);
  });
});

describe('záznam běhu služby — pořadí zapojení (fáze 2-0)', () => {
  it('záznam běhu až po zámku a po výstupech úlohy čtení; running těsně před automatikou a před příjmem příkazů', () => {
    const lock = at(server, 'acquireServiceLock(nodeLockFs, lockFile');
    const readJobExit = at(server, "console.log(`[čtení] místo drží lucid.sh");
    const begin = at(server, 'const next = beginRun(previous');
    const running = at(server, 'const next = markRunning(runRecord, runId)');
    const automation = at(server, 'if (!READ_ONLY) exec.enableAutomation();');
    const listen = at(server, 'const server = new WebSocketServer(');
    expect(lock).toBeLessThan(readJobExit);
    expect(readJobExit).toBeLessThan(begin);
    expect(begin).toBeLessThan(running);
    expect(running).toBeLessThan(automation);
    expect(automation).toBeLessThan(listen);
  });
  it('ukončení: riziko a konec běhu se zapíšou dřív, než se služba odpojí; SIGHUP i signály během startu', () => {
    const stopAt = at(server, 'const stop = (exitCode = 0): void => {');
    const finish = server.indexOf('finishRun(detail ?', stopAt);
    const brokerStop = server.indexOf('broker.stop();', stopAt);
    expect(finish).toBeGreaterThan(stopAt);
    expect(finish).toBeLessThan(brokerStop);
    expect(server).toMatch(/for \(const signal of \['SIGINT', 'SIGTERM', 'SIGHUP'\] as const\) process\.on\(signal, \(\) => onSignal\(signal\)\);/);
    expect(server).toContain("process.stdout.on('error', () => undefined);");
    expect(server).toContain('onSignal = () => stop();');
    expect(server).toContain("rl.on('SIGINT', () => onSignal('SIGINT'));");
    expect(server).not.toMatch(/process\.on\('SIGINT', \(\) => stop\(\)\)/);
  });
  it('potvrzení jen výskytu, který karta ukazovala (shownSeq); trvalý incident: spojení, pak disk, pak paměť', () => {
    const check = at(server, "const liveAck = runMode === 'trade' || runMode === 'close';");
    const block = server.slice(check, check + 3400);
    // Bez čísla na skutečném účtu nic; nesoulad se odmítne DŘÍV než jakékoli execute (rezervace ani nejistota noh se neuvolní).
    // Cílová instance = účet příkazu (§27 bod 8; bez pohledu výchozí účet).
    expect(block).toContain("(shownId === undefined || shownId === null ? liveAck : shownId !== targetExec.state().blockedId)");
    const mismatch = block.indexOf('if (seqMismatch) {');
    const durable = block.indexOf("} else if (tag && targetExec.state().blocked?.startsWith('previous-run-unsafe:')) {");
    expect(mismatch).toBeGreaterThan(0);
    expect(block.slice(0, durable)).not.toMatch(/(exec!|targetExec)\.execute\(/);
    // Pořadí v trvalé větvi: zápis na disk → uvolnění lepivé blokace → obecné potvrzení v paměti.
    const save = block.indexOf('try { saveRun(cleared); }');
    const release = block.indexOf('targetExec.holdBlock(null);');
    const execute = block.indexOf('result = await targetExec.execute(command);');
    expect(durable).toBeLessThan(save);
    expect(save).toBeLessThan(release);
    expect(release).toBeLessThan(execute);
    expect(block).toContain('broker.isConnected() ? acknowledgeRunIncident(runRecord!, incident.id) : null');
    // Značka běhu na začátku textu (zkrácení na 240 znaků ji neusekne); incident drží LocalExec jako lepivou blokaci.
    expect(server).toContain("exec.holdBlock({ kind: 'previous-run-unsafe', message: `${tag} ${runRecord!.openIncident!.message}`");
    expect(hook).toContain("send({ op: 'ack', shownBlockedId })");
  });
  it('předání (lucid.sh obnovit) posuzuje stejně jako ukončení: neznámá pozice ani čerstvý zápis', () => {
    const hand = at(server, 'const mayHandOff = (beforeRead = false) =>');
    const body = server.slice(hand, hand + 900);
    expect(body).toContain('(broker.unsettledPositions?.(account, { ignoreSnapshot: beforeRead }) ?? []).length > 0');
    expect(body).toContain('(lastWriteAt === null || performance.now() - lastWriteAt >= 5_000)');
    expect(server).toContain('if (!checkingRestart && pid === process.pid && bound && mayHandOff(true)) {');
  });
  it('ukončení posuzuje riziko celého účtu bez vlastní blokace z minula; čerstvý zápis měřený na drátě', () => {
    expect(server).toContain("exec!.canRestart(CONTRACT, { ignoreBlockedKind: 'previous-run-unsafe' })");
    // 1. 12. 2026: obsluhované účty (leader + followeři); cizí účet relace konec běhu neblokuje (critic nález 5).
    expect(server).toContain('unknownPositions: (servedIds() ?? []).flatMap((account) => broker.unsettledPositions?.(account) ?? [])');
    expect(server).toContain("&& otherExecsForRestart().every((item) => item.canRestart(CONTRACT, { ignoreBlockedKind: 'previous-run-unsafe' }))");
    expect(server).toContain('&& (copier ? copier.exposureProblem() === null : copierFileProblem({ incidents: false }) === null),');
    expect(server).toContain('socket.send = (data: Uint8Array) => { if (readOnlyViolation(data) !== null) lastWriteAt = performance.now(); sendRaw(data); };');
    expect(server).not.toMatch(/lastWriteAt = Date\.now\(\);\s*\n.*uncertainWrite = true/);
  });
  it('čtení záznam ochrany ani značku výměny ochrany nemění; zavírání se zapisuje rovnou jako running', () => {
    expect(server).toContain('(READ_ONLY ? { load: store.load, save: async () => undefined } : store)');
    const marker = at(server, 'replaceMarker: {');
    expect(server.slice(marker, marker + 700)).toMatch(/write: \(value\) => \{[\s\S]*?if \(READ_ONLY\) return;\s*\n\s*if \(value === null\) \{ rmSync/);
    expect(server).toContain("Date.now(), runMode === 'close' ? 'running' : 'starting');");
    // Konec před povolením zápisů = nepovedený start (ani u zavírání, které je od začátku `running`).
    expect(server).toContain('{ exposed: false, startFailed: true, detail: `ukončeno při startu (${signal})` }');
    const accepting = at(server, '  acceptingWrites = true;');
    expect(accepting).toBeLessThan(at(server, 'if (!READ_ONLY) exec.enableAutomation();'));
    expect(accepting).toBeGreaterThan(at(server, 'const next = markRunning(runRecord, runId)'));
  });
  it('zámek je kernelový a drží se do konce procesu; záznam běhu se před povolením zápisů uloží znovu po chybě', () => {
    expect(server).toContain('const lock = acquireServiceLock(nodeLockFs, lockFile, { pid: process.pid, boot: bootId }, alive);');
    expect(server).toContain('releaseServiceLock(nodeLockFs, lockFile, lockFd, process.pid)');
    expect(server).not.toContain('checkServiceLock');
    expect(server).toContain('if (runRecord && (markRunning(runRecord, runId) !== runRecord || !runSaved)) {');
    // lastWriteAt deklarovaný před obsluhou signálů (jinak TDZ při Ctrl+C na začátku).
    expect(at(server, 'let lastWriteAt: number | null = null;')).toBeLessThan(at(server, 'let onSignal: (signal: NodeJS.Signals) => void'));
    // Konec přepíše jen vlastní záznam (nebo ten, který start přečetl); nečitelný jen rizikovým koncem.
    expect(server).toContain(": ownerRunId === runId || (!runEverSaved && ownerRunId === previousRunId);");
    expect(server).toContain(": onDisk === 'invalid' ? end.lastRun?.state === 'ended-exposed'");

  });
  it('zámek, záznam běhu a rozpočty z domova systémového účtu (ne z $HOME) — stejně jako kontrola checkoutu', () => {
    expect(server).toContain("const stateDir = join(userInfo().homedir, 'Library', 'Application Support', 'AlphaTrade', 'rithmic');");
    expect(server).not.toMatch(/join\(homedir\(\)/);
  });
});
