import { commandStatus } from '../../services/rithmic/rithmicCommandStatus';
import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { createFakeRithmicServer, type FakeOrder } from '../_fakeRithmicServer';
import { RithmicAccountRegistry, type RithmicAccountRegistryEntry } from '../../services/rithmic/rithmicAccountRegistry';
import { createRithmicBroker } from '../../services/rithmic/rithmicBroker';
import { RithmicCopier, type CopierAccountPort, type CopierDurable, type CopierGroupConfig } from '../../services/rithmic/copier/rithmicCopier';
import { cmeDailyHaltWindow, tradovateSessionEndAt } from '../../services/copierArmSession';
import { memoryProtectionStore } from '../../services/rithmic/rithmicProtection';
import { LocalExec } from '../../services/rithmic/localExec';
import { RiskGuard, type RiskDurable } from '../../services/rithmic/riskRules';
import { RithmicCandleBuilder } from '../../services/rithmic/rithmicCandleBuilder';
import { createOrderFlowFeed } from '../../services/rithmic/orderFlowFeed';
import { createDeviceGateway, type DeviceStore } from '../../services/rithmic/deviceGateway';
import { scopeProblem, type DeviceRegistryState, type DeviceScope } from '../../services/rithmic/devicePairing';

const symbol = 'MNQZ6';
const path = '/local-simulation';
const minute = 60_000;

// Synthetic, repeatable prices. The only broker socket factory below is the in-memory test server.
function priceAt(at: number) {
  const seconds = at / 1000;
  return Math.round((25_000 + 20 * Math.sin(seconds / 55) + 4 * Math.sin(seconds / 9)) * 4) / 4;
}
function executable(order: FakeOrder, mark: number) {
  if (order.priceType === 2) return true;
  if (order.priceType === 4 && order.triggerPrice !== undefined) return order.side === 1 ? mark >= order.triggerPrice : mark <= order.triggerPrice;
  return order.priceType === 1 && order.price !== undefined && (order.side === 1 ? mark <= order.price : mark >= order.price);
}
export async function attachSimulation(http: Server, port: number) {
  let price = priceAt(Date.now());
  // RITHMIC_SIM_COPIER=1: dva followeři na stejném přihlášení a kopírka jako ve službě (29. 11. 2026).
  const withCopier = process.env.RITHMIC_SIM_COPIER === '1';
  const followerNames = withCopier ? ['SIM-F1', 'SIM-F2'] : [];
  const market = createFakeRithmicServer({ accounts: ['LOCAL-SIM', ...followerNames], exitPrice: () => price, nowSeconds: () => Math.floor(Date.now() / 1000) });
  let entries: RithmicAccountRegistryEntry[] = [];
  let revision = 0;
  const registry = new RithmicAccountRegistry({
    load: async () => ({ entries, revision }),
    save: async (next, expected) => {
      if (expected !== revision) throw new Error('Account registry changed');
      entries = next;
      revision++;
    },
  });
  await registry.load();
  const broker = createRithmicBroker({
    url: 'wss://simulation.invalid', credentials: { user: 'simulation', password: 'secret', systemName: 'Rithmic Test', appName: 'AlphaTrade Simulation', appVersion: '1' },
    socketFactory: market.socketFactory, registry, protectionStore: memoryProtectionStore(),
    onIncident: incident => {
      const all = [exec, ...followerExecs.values()];
      const owner = incident.accountId === undefined ? undefined : all.find((item) => item.ownAccountId() === incident.accountId);
      for (const item of owner ? [owner] : all) item.onIncident(incident);
    },
  });
  const followerExecs = new Map<string, LocalExec>();
  let copier: RithmicCopier | null = null;
  const candles = new RithmicCandleBuilder();
  let limits: Awaited<ReturnType<typeof broker.readQuantityLimits>> = null;
  // Pravidla dne jako ve službě (paměťový soubor; peníze účtu ze simulovaných zavření).
  let riskSaved: RiskDurable | null = null;
  const riskNames = () => ['LOCAL-SIM', ...followerNames];
  const risk = new RiskGuard({
    store: { load: () => riskSaved, save: (state) => { riskSaved = JSON.parse(JSON.stringify(state)); } },
    pointValue: () => 2,
    money: (account) => (account === 'LOCAL-SIM' ? { closedPnl: simClosed(), cash: 50_000 + simClosed(), minBalance: 48_000, at: Date.now() } : { closedPnl: 0, cash: 50_000, minBalance: 48_000, at: Date.now() }),
    counts: (account) => account === 'LOCAL-SIM',
    onChange: () => broadcast({ type: 'risk', status: risk.status(riskNames()) }),
    log: (line) => console.log(line),
  });
  const riskGate = () => { const problem = risk.entryProblem('LOCAL-SIM'); if (!problem) risk.noteEntry(); return problem; };
  const makeExec = (account: string, follower: boolean) => new LocalExec({
    broker, symbols: { [symbol]: { tickSize: 0.25 } }, systemName: 'Rithmic Test', allowedSystems: ['Rithmic Test'], accountName: account,
    maxQuantity: 2_147_483_647, ...(follower ? { writeGate: () => (copier ? copier.writeProblem(account) : 'kopírka ještě neběží') } : { quantityLimits: () => limits, writeGate: (route) => (route === 'copy' ? null : riskGate()), onClose: (close) => risk.onClose(account, close) }),
    serverPrice: () => price, serverQuote: () => ({ bid: price - 0.25, ask: price + 0.25 }),
    // RITHMIC_SIM_TEST_FEATURES=1 zapne i to, co skutečný spouštěč povoluje jen na Rithmic Test.
    ...(process.env.RITHMIC_SIM_TEST_FEATURES === '1' ? { pendingAdd: true, entrySplit: true, multiPairSwap: true, maxProtectedParts: 20, bareAdd: true, multiEntry: true } : { multiManage: true }),
  });
  const exec = makeExec('LOCAL-SIM', false);
  for (const name of followerNames) followerExecs.set(name, makeExec(name, true));
  exec.attach();
  for (const item of followerExecs.values()) { item.attach(); item.enableAutomation(); }
  // Samočinné zápisy (zrušení čekajícího přikoupení po zavření pozice) — stejně jako skutečný spouštěč mimo režim jen pro čtení.
  exec.enableAutomation();
  await broker.start();
  limits = await broker.readQuantityLimits(exec.ownAccountId() ?? broker.accountIds()[0], 'MNQ');
  if (withCopier) {
    const port = (name: string, item: LocalExec): CopierAccountPort => ({
      account: name, execute: (command) => item.execute(command), state: () => item.state(),
      executionNet: (sym) => { const id = item.ownAccountId(); return id === null ? null : broker.executionNet(id, sym); },
      hasPendingWrites: (sym) => { const id = item.ownAccountId(); return id === null ? true : broker.hasPendingWrites(id, sym); },
      available: () => item.ownAccountId() !== null,
      accountId: () => item.ownAccountId(),
      routeEpoch: () => { const id = item.ownAccountId(); return id === null ? null : broker.routeEpoch?.(id) ?? null; },
      ownLegIds: () => { const id = item.ownAccountId(); return new Set(id === null ? [] : broker.listBrackets(id).flatMap((bracket) => bracket.legs.map((leg) => leg.orderId))); },
    });
    const ports = new Map<string, CopierAccountPort>([['LOCAL-SIM', port('LOCAL-SIM', exec)], ...[...followerExecs].map(([name, item]) => [name, port(name, item)] as [string, CopierAccountPort])]);
    const group: CopierGroupConfig = { id: 'hlavni', name: 'Hlavní', leader: 'LOCAL-SIM', followers: [{ account: 'SIM-F1', multiplier: 2, maxContracts: null, enabled: true }, { account: 'SIM-F2', multiplier: 1, maxContracts: null, enabled: true }] };
    let stored: CopierDurable | null = { version: 1, groups: [group], incidents: [], dayLockUntil: null, ledger: [], episode: null };
    let pending: ReturnType<typeof setTimeout> | null = null;
    copier = new RithmicCopier({
      store: { load: () => stored, save: (state) => { stored = structuredClone(state); } },
      port: (name) => ports.get(name) ?? null, chartAccount: 'LOCAL-SIM', accountNames: () => [...ports.keys()], symbols: () => [symbol],
      consentProblem: () => null, tradingProblem: () => null,
      armExpiresAt: (at) => cmeDailyHaltWindow(at, 0).haltStartAt - 5 * 60_000, sessionEndAt: (at) => tradovateSessionEndAt(at),
      log: (line) => console.log(`[simulace] ${line}`),
      onChange: () => { if (!pending) pending = setTimeout(() => { pending = null; if (copier) broadcast({ type: 'copier', status: copier.status() }); }, 50); },
    });
    const kick = () => { void copier?.evaluate(); };
    exec.subscribe(kick);
    for (const item of followerExecs.values()) item.subscribe(kick);
    setInterval(() => { kick(); }, 250).unref();
    setInterval(() => { if (copier) broadcast({ type: 'copier', status: copier.status() }); }, 1_000).unref();
  }
  const ws = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  const send = (client: WebSocket, data: unknown) => {
    if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(data));
  };
  const served = new Set<WebSocket>();
  const broadcast = (message: unknown) => { for (const client of served) send(client, message); };
  http.on('upgrade', (req, socket, head) => {
    if (![path, path + '?drop=1', path + '?drop=cancel'].includes(req.url ?? '')) return;
    if (req.headers.origin !== `http://127.0.0.1:${port}` && req.headers.origin !== `http://localhost:${port}`) { socket.destroy(); return; }
    ws.handleUpgrade(req, socket, head, client => ws.emit('connection', client, req));
  });
  // Order flow jako ve skutečné službě (stejný modul), s umělými obchody pro NQ i MNQ: opakovatelná „náhoda“
  // z času, občas velký příkaz rozdělený do dílčích obchodů se stejným číslem příkazu agresora.
  const orderFlow = createOrderFlowFeed({ sources: { NQ: 'NQZ6', MNQ: symbol }, tickSize: 0.25, log: (line) => console.log(`[simulace] ${line}`) });
  let flowOrder = 0;
  const noise = (seed: number) => { const x = Math.sin(seed * 12.9898) * 43758.5453; return x - Math.floor(x); };
  function flow(at: number, previous: number) {
    for (const [contract, base, bigFrom] of [['NQZ6', 4, 25], [symbol, 8, 120]] as const) {
      const seed = Math.floor(at / 250) + (contract === symbol ? 7_919 : 0);
      const drift = price - previous;
      const count = 1 + Math.floor(noise(seed) * 4);
      for (let i = 0; i < count; i += 1) {
        const r = noise(seed * 3.1 + i * 17.3);
        const buy = noise(seed * 5.7 + i) < 0.5 + Math.max(-0.3, Math.min(0.3, drift * 0.4));
        const big = noise(seed * 9.1 + i * 3) > 0.985;
        const total = big ? Math.round(bigFrom * (1 + noise(seed + i) * 5)) : 1 + Math.floor(r * r * base);
        const fills = big ? 2 + Math.floor(noise(seed * 2 + i) * 5) : 1;
        const id = `sim-${flowOrder += 1}`;
        const tradePrice = price + (buy ? 0.25 : 0) + Math.round((noise(seed * 1.3 + i) - 0.5) * 6) * 0.25;
        let left = total;
        for (let fill = 0; fill < fills && left > 0; fill += 1) {
          const size = fill === fills - 1 ? left : Math.max(1, Math.floor(left / (fills - fill)));
          left -= size;
          orderFlow.onTick({ symbol: contract, exchange: 'CME', kind: 'trade', tradePrice: tradePrice + (buy ? fill : -fill) * 0.25, tradeSize: size, bidPrice: null, askPrice: null,
            exchangeAt: at, gatewayAt: at, receivedAt: at, isSnapshot: false, aggressor: buy ? 'buy' : 'sell', aggressorOrderId: id });
        }
      }
    }
  }
  function record(at: number) {
    const previous = price;
    price = priceAt(at);
    candles.onTick({ symbol, exchange: 'CME', kind: 'trade', tradePrice: price, tradeSize: 1, bidPrice: null, askPrice: null,
      exchangeAt: at, gatewayAt: at, receivedAt: at, isSnapshot: false });
    flow(at, previous);
  }
  const now = Date.now();
  orderFlow.feedOpened(Math.floor(now / minute) * minute - 361 * minute);
  for (let at = Math.floor(now / minute) * minute - 360 * minute; at < now; at += 10_000) record(at);
  record(now);
  // Brána pro spárovaná zařízení jako ve skutečné službě (stejný modul), na vlastním portu vedle stránky:
  // tak jde v prohlížeči vyzkoušet párování kódem, přihlášení klíčem i rozsah oprávnění — bez brokera.
  let devices: DeviceRegistryState = { devices: [] };
  const deviceStore: DeviceStore = { load: () => devices, save: (next) => { devices = structuredClone(next); } };
  const devicePort = port + 1;
  const gateway = createDeviceGateway<WebSocket>({
    store: deviceStore, origins: new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, 'capacitor://localhost']),
    serve: (client, device) => serve(client, { scope: device.scope, local: false, dropOp: null }),
    log: (text) => console.log(`[simulace · zařízení] ${text}`),
  });
  const deviceServer = new WebSocketServer({ host: '127.0.0.1', port: devicePort, maxPayload: 16 * 1024, verifyClient: (info: { origin?: string }) => gateway.verify(info.origin) });
  deviceServer.on('connection', (client) => gateway.accept(client));
  ws.on('connection', (client, request) => {
    serve(client, { scope: 'full', local: true, dropOp: request.url === path + '?drop=1' ? 'entry' : request.url === path + '?drop=cancel' ? 'cancel' : null });
  });
  function serve(client: WebSocket, access: { scope: DeviceScope; local: boolean; dropOp: string | null }) {
    let dropOp = access.dropOp;
    served.add(client);
    client.on('close', () => { served.delete(client); orderFlow.drop(client); });
    const current = candles.current(symbol, Date.now());
    send(client, { type: 'hello', orderFlow: orderFlow.capability(), system: 'Rithmic Test', account: 'LOCAL-SIM', limits, readOnly: false, live: false, symbol, tickSize: 0.25, pointValue: 2, feed: true, price, bars: [...candles.finished(symbol), ...(current ? [current] : [])] });
    send(client, { type: 'state', state: exec.state() });
    if (copier) send(client, { type: 'copier', status: copier.status() });
    send(client, { type: 'risk', status: risk.status(riskNames()) });
    client.on('message', async raw => {
      let message;
      try { message = JSON.parse(raw.toString()); } catch { return; }
      if (message?.orderFlow !== undefined && !message.command) {
        const problem = orderFlow.handle(client, message.orderFlow);
        if (problem) send(client, { type: 'of-error', message: problem });
        return;
      }
      if (!message?.command || typeof message.id !== 'string') return;
      if (message.command.op === 'lookup') {
        const result = await commandStatus(broker, message.command, symbol, exec.ownAccountId() ?? undefined).catch(() => null);
        send(client, { type: 'reply', id: message.id, ok: true, result });
        return;
      }
      // Stejná pravidla jako skutečná služba: správa zařízení jen místně, rozsah zařízení, incident jen z Macu.
      try {
        if (['pair-start', 'devices', 'revoke-device'].includes(message.command.op)) {
          if (!access.local) throw new Error('správa zařízení jde jen z Macu, kde služba běží');
          send(client, { type: 'reply', id: message.id, ok: true, result: gateway.manage(message.command) });
          return;
        }
        const denied = scopeProblem(access.scope, message.command.op);
        if (denied) throw new Error(denied);
        if (message.command.op === 'ack' && !access.local) throw new Error('incident jde potvrdit jen na Macu, kde služba běží — z telefonu jde pozici zavřít');
      } catch (error) {
        send(client, { type: 'reply', id: message.id, ok: false, sent: false, error: error instanceof Error ? error.message : String(error) });
        return;
      }
      if (['risk-status', 'risk-set', 'risk-lock-day'].includes(message.command.op)) {
        try {
          if (message.command.op === 'risk-set') { const out = risk.setRules(message.command.rules, { copierArmed: (copier?.status().mode ?? 'off') !== 'off' }); if (out.ok === false) throw new Error(out.error); }
          if (message.command.op === 'risk-lock-day') risk.lockDay('ručně (simulace)');
          send(client, { type: 'reply', id: message.id, ok: true, result: risk.status(riskNames()) });
        } catch (error) { send(client, { type: 'reply', id: message.id, ok: false, sent: false, error: error instanceof Error ? error.message : String(error) }); }
        return;
      }
      if (message.command.op === 'entry' && !message.command.reduceOnly) {
        const basis = message.command.limitPrice ?? message.command.triggerPrice ?? price;
        const refused = risk.entryProblem('LOCAL-SIM', { quantity: message.command.quantity, stopDistancePoints: typeof message.command.stopPrice === 'number' ? Math.abs(basis - message.command.stopPrice) : null, openRiskUsd: 0 });
        if (refused) { send(client, { type: 'reply', id: message.id, ok: false, sent: false, error: refused, risk: true }); return; }
      }
      if (typeof message.command.op === 'string' && message.command.op.startsWith('copier-')) {
        try {
          if (!copier) throw new Error('kopírka v simulaci neběží (RITHMIC_SIM_COPIER=1)');
          const c = message.command;
          let result: unknown;
          if (c.op === 'copier-status') result = copier.status();
          else if (c.op === 'copier-disarm') { copier.disarm('ručně (simulace)'); result = copier.status(); }
          else if (c.op === 'copier-kill') { copier.kill(); result = copier.status(); }
          else if (c.op === 'copier-lock-day') { copier.lockDay(); result = copier.status(); }
          else if (c.op === 'copier-flatten') result = await copier.flattenAccounts(String(c.groupId), symbol, typeof c.account === 'string' ? c.account : null, Array.isArray(c.members) ? c.members : undefined);
          else if (c.op === 'copier-arm') { const armed = copier.arm(String(c.groupId), typeof c.expectRevision === 'number' ? c.expectRevision : undefined); result = armed.ok ? { armed: true, status: copier.status() } : { armed: false, blockers: (armed as { blockers: string[] }).blockers, status: copier.status() }; }
          else if (c.op === 'copier-groups') { const done = copier.setGroups(c.groups); if (!done.ok) throw new Error(done.error); result = copier.status(); }
          else if (c.op === 'copier-follower') { const done = copier.setFollower(String(c.groupId), String(c.account), c.enabled === true); if (!done.ok) throw new Error(done.error); result = copier.status(); }
          else if (c.op === 'copier-ack') { if (!access.local) throw new Error('jen na Macu'); const done = copier.acknowledge(typeof c.incidentId === 'string' ? c.incidentId : null); if (!done.ok) throw new Error(done.error); result = copier.status(); }
          else throw new Error('neznámý příkaz kopírky');
          send(client, { type: 'reply', id: message.id, ok: true, result });
        } catch (error) {
          send(client, { type: 'reply', id: message.id, ok: false, sent: false, error: error instanceof Error ? error.message : String(error) });
        }
        return;
      }
      const viaCopier = copier && message.command.op !== 'ack' ? await copier.executeLeader(message.command) : null;
      const reply = viaCopier ? (viaCopier.copier ? { ...viaCopier.leader, copier: viaCopier.copier } : viaCopier.leader) : await exec.execute(message.command);
      if (dropOp === message.command.op && reply.ok) { dropOp = null; client.terminate(); return; }
      send(client, { type: 'reply', id: message.id, ...reply });
    });
    client.on('error', () => client.terminate());
  }
  const unsubscribe = exec.subscribe(state => broadcast({ type: 'state', state }));
  const ticks = setInterval(() => {
    const at = Date.now();
    record(at);
    for (const order of [...market.orders.values()]) {
      if (order.status === 'open' && executable(order, price)) market.fill(order.basketId, price);
    }
    broadcast({ type: 'tick', symbol, price, bar: candles.current(symbol, at), at });
  }, 250);
  // Realizovaný P&L simulace: součet zavřených obchodů z posledního stavu (jen zobrazení v liště). Ne `exec.state()`:
  // to zvyšuje pořadové číslo stavu.
  let lastCloses: ReadonlyArray<{ pointsTotal: number }> = [];
  const unsubscribeCloses = exec.subscribe(state => { lastCloses = state.closes; });
  const simClosed = () => Math.round(lastCloses.reduce((sum, close) => sum + close.pointsTotal * 2, 0) * 100) / 100;
  setInterval(() => broadcast({ type: 'risk', status: risk.status(riskNames()) }), 5_000).unref();
  const beats = setInterval(() => broadcast({ type: 'beat', feed: true, at: Date.now(), pnl: { closed: simClosed(), at: Date.now() } }), 1000);
  http.once('close', () => {
    clearInterval(ticks); clearInterval(beats); orderFlow.stop(); unsubscribe(); unsubscribeCloses(); exec.detach(); broker.stop(); ws.close(); deviceServer.close();
  });
}
