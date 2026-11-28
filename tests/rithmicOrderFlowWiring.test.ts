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
    expect(server).toMatch(/serverPrice: \(symbol\) => \(symbol === CONTRACT \? freshPrice\(Date\.now\(\)\) : null\)/);
    expect(server).toMatch(/serverQuote: \(symbol\) => \(symbol === CONTRACT && feedOpen \? candles\.quote\(CONTRACT, Date\.now\(\), 30_000\) : null\)/);
  });

  it('start: feed vznikne bez čekání na síť, NQ se řeší až po odběru cen grafu a nečeká se na něj', () => {
    const create = at(server, 'createOrderFlowFeed(');
    const mainSubscribe = at(server, "const feedStartedAt = Date.now();\n  await ticker.subscribeMarketData(CONTRACT, 'CME');\n  feedOpen = true;");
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
    expect(restore).toMatch(/await ticker\.subscribeMarketData\(CONTRACT, 'CME'\);\s+feedOpen = true;\s+orderFlow\?\.feedOpened\(Date\.now\(\), CONTRACT\);/);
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
    expect(branch).toBeLessThan(at(handler, 'exec!.execute(message.command)'));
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
    expect(server).toMatch(/if \(READ_ONLY \|\| loadingLimits \|\| !broker\.isConnected\(\)\) return;/);
    expect(server).toMatch(/spendRmsQuery\(stored, Date\.now\(\), READ_ONLY \? RMS_READ_ONLY_WEEKLY_CAP : RMS_QUERY_WEEKLY_CAP\)/);
    expect(server).toMatch(/const loginCap = READ_ONLY \? RMS_READ_ONLY_LOGINS_PER_HOUR_CAP : RMS_LOGINS_PER_HOUR_CAP;/);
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
    expect(sync).toMatch(/if \(!readJob \|\| DRY \|\| readJobPid\(\) !== null \|\| serviceRunning\(\) !== null/);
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
  it('trvalý incident smaže jen potvrzení, jehož karta ukazovala právě jeho, se spojením a s úspěšným zápisem', () => {
    const before = at(server, 'const blockedBefore = exec!.state().blocked;');
    const execute = at(server, 'result = await exec!.execute(message.command);');
    expect(before).toBeLessThan(execute);
    const ack = at(server, "rawCommand.op === 'ack' && runIncidentTag()");
    const block = server.slice(ack, ack + 2200);
    expect(block).toContain('const shown = blockedBefore?.includes(runIncidentTag()!) === true;');
    expect(block).toContain('shown && broker.isConnected() ? acknowledgeRunIncident(runRecord!, incident.id) : null');
    expect(block).toMatch(/catch \(error\) \{\s*raiseRunIncident\(\);\s*uncertainWrite = true;/);
    expect(block).toMatch(/\} else \{\s*raiseRunIncident\(\);\s*result = \{ ok: false, sent: false/);
  });
  it('ukončení posuzuje riziko účtu bez vlastní blokace z minula; čerstvý zápis jen u odeslaného příkazu', () => {
    expect(server).toContain("exec!.canRestart(CONTRACT, { ignoreBlockedKind: 'previous-run-unsafe' })");
    expect(server).toContain("if (!READ_ONLY_OPS.has(String(rawCommand.op)) && (result.ok || result.sent !== false)) lastWriteAt = Date.now();");
  });
  it('čtení záznam ochrany jen čte (nespotřebuje rozdělaná zavírání)', () => {
    expect(server).toContain('(READ_ONLY ? { load: store.load, save: async () => undefined } : store)');
    expect(server).toContain('if (exec.state().blocked === null) raiseRunIncident();');
  });
});
