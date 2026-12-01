// Kopírka nad SKUTEČNÝM LocalExec a adaptérem Rithmicu proti falešnému serveru: dva účty na jednom přihlášení.
// Kryje oponenturu 29. 11.: N1 (značky dvou účtů), N2 (incident s účtem), N5 (brzda těsně před zápisem) a čtení
// knihy jen vlastního účtu.
import { describe, expect, it } from 'vitest';
import { RithmicAccountRegistry, type RithmicAccountRegistryEntry, type RithmicAccountRegistryStore } from '../services/rithmic/rithmicAccountRegistry';
import { createRithmicBroker, type RithmicIncident } from '../services/rithmic/rithmicBroker';
import { LocalExec, type LocalExecCommand } from '../services/rithmic/localExec';
import { memoryProtectionStore } from '../services/rithmic/rithmicProtection';
import { RithmicCopier, type CopierAccountPort, type CopierDurable } from '../services/rithmic/copier/rithmicCopier';
import { createFakeRithmicServer, flush } from './_fakeRithmicServer';

const credentials = { user: 'u', password: 'secret', systemName: 'Rithmic Test', appName: 'AlphaTrade', appVersion: '0.1' };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function memoryRegistryStore(): RithmicAccountRegistryStore {
  let entries: RithmicAccountRegistryEntry[] = [];
  let revision = 0;
  return {
    load: async () => ({ entries: entries.map((e) => ({ ...e })), revision }),
    save: async (next, expected) => {
      if (expected !== revision) throw new Error('revision conflict');
      entries = next.map((e) => ({ ...e }));
      revision += 1;
    },
  };
}

async function setup() {
  const server = createFakeRithmicServer({ accounts: ['ACC1', 'ACC2'] });
  const registry = new RithmicAccountRegistry(memoryRegistryStore());
  await registry.load();
  const execs: LocalExec[] = [];
  const incidents: Array<{ account: string; incident: RithmicIncident }> = [];
  const broker = createRithmicBroker({
    url: 'wss://fake', credentials, socketFactory: server.socketFactory, registry, protectionStore: memoryProtectionStore(),
    onIncident: (incident) => {
      const owner = incident.accountId === undefined ? undefined : execs.find((item) => item.ownAccountId() === incident.accountId);
      for (const item of owner ? [owner] : execs) { item.onIncident(incident); incidents.push({ account: String(item.ownAccountId()), incident }); }
    },
    requestTimeoutMs: 150, confirmWaitMs: 60, fillWaitMs: 60, reconnectMinMs: 20, reconnectMaxMs: 40,
    legsWaitMs: 25, exitSettleMs: 100, flattenStepMs: 120, flattenCancelWaitMs: 80, flattenPostCheckMs: 40,
  });
  let copier: RithmicCopier | null = null;
  const base = { broker, symbols: { ESZ6: { tickSize: 0.25 } }, maxQuantity: 10, maxPosition: 10, systemName: 'Rithmic Test', allowedSystems: ['Rithmic Test'], serverPrice: () => 7000, serverQuote: () => ({ bid: 7000, ask: 7000.25 }) };
  const leader = new LocalExec({ ...base, accountName: 'ACC1' });
  const follower = new LocalExec({ ...base, accountName: 'ACC2', writeGate: () => (copier ? copier.writeProblem('ACC2') : 'bez kopírky') });
  execs.push(leader, follower);
  leader.attach();
  follower.attach();
  await broker.start();
  leader.enableAutomation();
  follower.enableAutomation();
  const port = (name: string, item: LocalExec): CopierAccountPort => ({
    account: name, execute: (command) => item.execute(command), state: () => item.state(),
    executionNet: (symbol) => { const id = item.ownAccountId(); return id === null ? null : broker.executionNet(id, symbol); },
    hasPendingWrites: (symbol) => { const id = item.ownAccountId(); return id === null ? true : broker.hasPendingWrites(id, symbol); },
    available: () => item.ownAccountId() !== null,
  });
  const ports = new Map([['ACC1', port('ACC1', leader)], ['ACC2', port('ACC2', follower)]]);
  let saved: CopierDurable | null = null;
  copier = new RithmicCopier({
    store: { load: () => saved, save: (state) => { saved = JSON.parse(JSON.stringify(state)) as CopierDurable; } },
    port: (name) => ports.get(name) ?? null, chartAccount: 'ACC1', symbols: () => ['ESZ6'], consentProblem: () => null, tradingProblem: () => null,
    armExpiresAt: (now) => now + 3_600_000, sessionEndAt: (now) => now + 7_200_000, leaderFlatGraceMs: 50,
  });
  expect(copier.setGroups([{ id: 'g', name: 'Test', leader: 'ACC1', followers: [{ account: 'ACC2', multiplier: 2, maxContracts: null, enabled: true }] }])).toEqual({ ok: true });
  const orderFrames = () => server.received.filter((item) => item.templateId === 312 || item.templateId === 330);
  return { server, broker, leader, follower, copier, incidents, orderFrames };
}

const entry = (extra: Partial<Extract<LocalExecCommand, { op: 'entry' }>> = {}): LocalExecCommand =>
  ({ op: 'entry', clientId: 'ent1', symbol: 'ESZ6', side: 'Buy', quantity: 1, orderType: 'Limit', limitPrice: 6990, stopPrice: 6980, targetPrice: 7010, ...extra });

describe('kopírka nad LocalExec a adaptérem (dva účty, jedno přihlášení)', () => {
  it('leader vystoupí mimo kopírku → hlídač zavře kopii followera s důkazem původu ze skutečných vyplnění (critic R11)', async () => {
    const t = await setup();
    try {
      t.copier.arm('g');
      const out = await t.copier.executeLeader(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000 }));
      expect(out.leader.ok).toBe(true);
      await flush();
      for (const [id, order] of [...t.server.orders]) if (order.status === 'open' && order.userTag.startsWith('ui-')) t.server.fill(id, 7000);
      await sleep(120);
      const followerMark = t.follower.state().marks.find((mark) => mark.symbol === 'ESZ6' && mark.open);
      expect(followerMark?.whole).toBe(true);
      // Leader zavře sám (jako by ho vyřadil SL) — kopírka o tom neví, pozná to jen hlídač.
      expect((await t.leader.execute({ op: 'flatten', clientId: 'own1', symbol: 'ESZ6' })).ok).toBe(true);
      await sleep(200);
      expect(t.server.positions.get('ACC1|ESZ6') ?? 0).toBe(0);
      expect(t.server.positions.get('ACC2|ESZ6')).toBe(2);
      for (let i = 0; i < 20 && (t.server.positions.get('ACC2|ESZ6') ?? 0) !== 0; i += 1) { await t.copier.evaluate(); await sleep(100); }
      expect(t.server.positions.get('ACC2|ESZ6') ?? 0).toBe(0);
      expect(t.copier.status().incident).toBeNull();
    } finally { t.broker.stop(); }
  });

  it('každý LocalExec čte jen svůj účet; vstup leadera dostane follower s násobkem a JINOU značkou (N1)', async () => {
    const t = await setup();
    try {
      expect(t.copier.arm('g')).toEqual({ ok: true });
      const out = await t.copier.executeLeader(entry());
      expect(out.leader.ok).toBe(true);
      expect(out.copier?.results).toEqual([expect.objectContaining({ account: 'ACC2', outcome: 'ok' })]);
      await flush();
      const frames = t.orderFrames();
      expect(frames).toHaveLength(2);
      const byAccount = new Map(frames.map((frame) => [String(frame.fields.account_id), frame.fields]));
      expect(byAccount.get('ACC1')?.quantity).toBe(1);
      expect(byAccount.get('ACC2')?.quantity).toBe(2);
      expect(byAccount.get('ACC1')?.user_tag).not.toBe(byAccount.get('ACC2')?.user_tag);
      // Kniha každé instance obsahuje jen vlastní účet.
      expect(t.leader.state().orders).toHaveLength(1);
      expect(t.follower.state().orders).toHaveLength(1);
      expect(t.follower.state().orders[0].quantity).toBe(2);
    } finally { t.broker.stop(); }
  });

  it('souběžné Zavřít leadera i followera zavře oba účty (žádná sdílená značka zavírání, N1)', async () => {
    const t = await setup();
    try {
      t.copier.arm('g');
      const out = await t.copier.executeLeader(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000 }));
      expect(out.leader.ok).toBe(true);
      await flush();
      for (const [id, order] of [...t.server.orders]) if (order.status === 'open' && order.userTag.startsWith('ui-')) t.server.fill(id, 7000);
      await sleep(80);
      expect(t.server.positions.get('ACC1|ESZ6')).toBe(1);
      expect(t.server.positions.get('ACC2|ESZ6')).toBe(2);
      const closed = await t.copier.executeLeader({ op: 'flatten', clientId: 'fl1', symbol: 'ESZ6' });
      expect(closed.leader.ok).toBe(true);
      expect(closed.copier?.results).toEqual([expect.objectContaining({ account: 'ACC2', outcome: 'ok' })]);
      await sleep(200);
      expect(t.server.positions.get('ACC1|ESZ6') ?? 0).toBe(0);
      expect(t.server.positions.get('ACC2|ESZ6') ?? 0).toBe(0);
    } finally { t.broker.stop(); }
  });

  it('nainstalovaný účet dostane číslo z tabulky jako první, i když ho Rithmic listuje druhý (přechod ze staré verze, 1. 12.)', async () => {
    const server = createFakeRithmicServer({ accounts: ['NEW', 'OLD'] });
    const registry = new RithmicAccountRegistry(memoryRegistryStore());
    await registry.load();
    const broker = createRithmicBroker({ url: 'wss://fake', credentials, socketFactory: server.socketFactory, registry, protectionStore: memoryProtectionStore(), preferAccount: 'OLD', requestTimeoutMs: 150 });
    try {
      await broker.start();
      expect(broker.accountName(9_000_000_000_001)).toBe('OLD');
      expect(broker.accountName(9_000_000_000_002)).toBe('NEW');
      expect(broker.accountIds()[0]).toBe(9_000_000_000_001);
    } finally { broker.stop(); }
  });

  it('háček nových účtů přijde po očíslování a PŘED připojením (instance stihne výchozí stav, §27 bod 1); seznam účtů beze změny = nic', async () => {
    const server = createFakeRithmicServer({ accounts: ['NEW', 'OLD'] });
    const registry = new RithmicAccountRegistry(memoryRegistryStore());
    await registry.load();
    const calls: Array<{ names: readonly string[]; connected: boolean; numbered: boolean }> = [];
    const broker = createRithmicBroker({
      url: 'wss://fake', credentials, socketFactory: server.socketFactory, registry, protectionStore: memoryProtectionStore(), preferAccount: 'OLD', requestTimeoutMs: 150,
      onAccounts: (names) => calls.push({ names, connected: broker.isConnected(), numbered: names.every((name) => broker.accountIds().some((id) => broker.accountName(id) === name)) }),
    });
    try {
      await broker.start();
      expect(calls).toEqual([{ names: ['OLD', 'NEW'], connected: false, numbered: true }]);
      expect(await broker.refreshAccountList!()).toEqual({ changed: false });
      expect(broker.isConnected()).toBe(true);
    } finally { broker.stop(); }
  });

  it('adaptér odmítne stejnou značku jiného účtu ještě před zápisem', async () => {
    const t = await setup();
    try {
      const ids = t.broker.accountIds();
      await t.broker.placeOrder({ tag: 'ui-same', accountId: ids[0], symbol: 'ESZ6', side: 'Buy', quantity: 1, orderType: 'Limit', limitPrice: 6990 });
      await flush();
      await expect(t.broker.placeOrder({ tag: 'ui-same', accountId: ids[1], symbol: 'ESZ6', side: 'Buy', quantity: 1, orderType: 'Limit', limitPrice: 6990 })).rejects.toThrow(/jiného účtu/);
    } finally { t.broker.stop(); }
  });

  it('brzda během rozeslání: follower vstup neodešle (dotaz těsně před zápisem, N5)', async () => {
    const t = await setup();
    try {
      t.copier.arm('g');
      // Vstup followera bez povolení kopírky (mimo rozeslání) neodejde.
      const direct = await t.follower.execute(entry({ clientId: 'direct1' }));
      expect(direct).toMatchObject({ ok: false, sent: false });
      t.copier.disarm('test');
      const out = await t.copier.executeLeader(entry({ clientId: 'ent2' }));
      expect(out.leader.ok).toBe(true);
      await flush();
      expect(t.orderFrames().filter((frame) => frame.fields.account_id === 'ACC2')).toHaveLength(0);
    } finally { t.broker.stop(); }
  });

  it('posun SL leadera po vyplnění posune SL followera (vazba přes čísla příkazů)', async () => {
    const t = await setup();
    try {
      t.copier.arm('g');
      const out = await t.copier.executeLeader(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000 }));
      expect(out.leader.ok).toBe(true);
      await flush();
      for (const [id, order] of [...t.server.orders]) if (order.status === 'open' && order.userTag.startsWith('ui-')) t.server.fill(id, 7000);
      await sleep(120);
      const leaderStop = t.leader.state().orders.find((order) => order.role === 'stop');
      const followerStop = t.follower.state().orders.find((order) => order.role === 'stop');
      expect(leaderStop).toBeDefined();
      expect(followerStop).toBeDefined();
      const moved = await t.copier.executeLeader({ op: 'move', orderId: leaderStop!.orderId, price: 6985 });
      expect(moved.leader.ok).toBe(true);
      expect(moved.copier?.results).toEqual([expect.objectContaining({ account: 'ACC2', outcome: 'ok' })]);
      await sleep(80);
      expect(t.follower.state().orders.find((order) => order.role === 'stop')?.price).toBe(6985);
    } finally { t.broker.stop(); }
  });
});
