/**
 * Vstup se serverovým SL/TP a zavírání pozice v Rithmic adaptéru. Napodobený server se
 * chová podle měření z 16. 11. 2026 (scénář H): nohy vznikají až po vyplnění vstupu, nenesou
 * značku, zrušení jedné nohy zruší i sestru, zavření pozice je samostatný Market bez značky.
 */
import { describe, expect, it } from 'vitest';
import { BrokerRequestNotSentError, type BrokerEvent, type BrokerOrder } from '../services/brokerPort';
import {
  RithmicAccountRegistry,
  type RithmicAccountRegistryEntry,
  type RithmicAccountRegistryStore,
} from '../services/rithmic/rithmicAccountRegistry';
import { createRithmicBroker, type RithmicBrokerConfig, type RithmicIncident } from '../services/rithmic/rithmicBroker';
import { RithmicProtection, memoryProtectionStore, type ProtectionState, type ProtectionStore } from '../services/rithmic/rithmicProtection';
import { createFakeRithmicServer, flush } from './_fakeRithmicServer';

const credentials = { user: 'u', password: 'secret', systemName: 'Rithmic Test', appName: 'AlphaTrade', appVersion: '0.1' };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
type Server = ReturnType<typeof createFakeRithmicServer>;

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

async function setup(options: { server?: Server; registryStore?: RithmicAccountRegistryStore; store?: ProtectionStore & { saved?: () => ProtectionState | null }; config?: Partial<RithmicBrokerConfig> } = {}) {
  const server = options.server ?? createFakeRithmicServer();
  const registryStore = options.registryStore ?? memoryRegistryStore();
  const registry = new RithmicAccountRegistry(registryStore);
  await registry.load();
  const given = options.store ?? memoryProtectionStore();
  const store = { load: () => given.load(), save: (state: ProtectionState) => given.save(state), saved: () => given.saved?.() ?? null };
  const events: BrokerEvent[] = [];
  const incidents: RithmicIncident[] = [];
  const broker = createRithmicBroker({
    url: 'wss://fake', credentials, socketFactory: server.socketFactory, registry, protectionStore: store,
    onIncident: (incident) => incidents.push(incident),
    requestTimeoutMs: 150, confirmWaitMs: 60, fillWaitMs: 60, reconnectMinMs: 20, reconnectMaxMs: 40,
    legsWaitMs: 25, exitSettleMs: 100, flattenStepMs: 120, flattenCancelWaitMs: 80, flattenPostCheckMs: 40,
    ...options.config,
  });
  broker.subscribe((event) => events.push(event));
  await broker.start();
  const account = () => broker.accountIds()[0];
  const kinds = () => incidents.map((i) => i.kind);
  const sent = (templateId: number) => server.received.filter((r) => r.templateId === templateId).length;
  const working = () => [...server.orders.values()].filter((o) => o.status === 'open');
  const legsOf = (entryId: string) => [...server.orders.values()].filter((o) => o.parent === entryId);
  const net = () => server.positions.get('ACC1|ESZ6') ?? 0;
  return { server, broker, events, incidents, account, kinds, sent, working, legsOf, net, store, registryStore };
}

type T = Awaited<ReturnType<typeof setup>>;
const bracket = (t: T, tag: string, extra: Record<string, unknown> = {}) => ({
  tag, accountId: t.account(), symbol: 'ESZ6', side: 'Buy' as const, quantity: 1, orderType: 'Limit' as const, limitPrice: 7000, stopTicks: 40, targetTicks: 80, ...extra,
});
const flatten = (t: T, tag: string) => t.broker.liquidatePosition({ tag, accountId: t.account(), symbol: 'ESZ6' });

async function thrown(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error('čekala se výjimka');
}

/** Vstup s ochranou vyplněný na 7000, obě nohy pracují. */
async function openProtected(t: T, tag = 'b1', quantity = 1): Promise<string> {
  const ack = await t.broker.placeBracket(bracket(t, tag, { quantity }));
  await flush();
  t.server.fill(ack.entryBrokerOrderId, 7000);
  await sleep(90);
  // Kontrola noh běží na časovačích, na vytíženém stroji 90 ms nestačí. Hotová je chráněným stavem nebo incidentem.
  for (let i = 0; i < 100 && t.broker.bracketState(t.account(), ack.entryBrokerOrderId).state !== 'protected' && !t.kinds().length; i += 1) await sleep(10);
  return ack.entryBrokerOrderId;
}

describe('vstup se serverovou ochranou', () => {
  it('po vyplnění obě nohy pracují → stav „protected", žádný incident; celý bracket jde jádru jako Unsupported', async () => {
    const t = await setup();
    const entry = await openProtected(t);
    expect(t.broker.bracketState(t.account(), entry).state).toBe('protected');
    expect(t.kinds()).toEqual([]);
    const types = new Set(t.events.flatMap((e) => (e.type === 'order' ? [e.order.orderType] : [])));
    expect([...types]).toEqual(['Unsupported']);
    // nohy nenesou značku ani vazby v událostech — jádro je nesmí brát jako SL/TP známého tvaru
    for (const e of t.events) if (e.type === 'order') expect(e.order.parentOrderId).toBeUndefined();
    t.broker.stop();
  });

  it('dva kontrakty: každá noha se kontroluje zvlášť proti vyplněnému množství', async () => {
    const t = await setup();
    const entry = await openProtected(t, 'b2', 2);
    expect(t.broker.bracketState(t.account(), entry)).toEqual({ state: 'protected', detail: '' });
    expect(t.kinds()).toEqual([]);
    t.broker.stop();
  });

  it('nohy nevzniknou → incident bracket-legs-missing, nic se nedostavuje ani nezavírá', async () => {
    const t = await setup();
    t.server.controls.legsNeverAppear = true;
    const entry = await openProtected(t);
    expect(t.kinds()).toContain('bracket-legs-missing');
    expect(t.broker.bracketState(t.account(), entry).state).toBe('unprotected');
    expect(t.server.newOrderFrames()).toBe(1);
    expect(t.sent(3504)).toBe(0);
    expect(t.net()).toBe(1);
    // stav se hlásí jednou, dokud se nezmění
    await sleep(120);
    expect(t.kinds().filter((k) => k === 'bracket-legs-missing')).toHaveLength(1);
    t.broker.stop();
  });

  it('vznikne jen TP → ochrana není úplná → incident', async () => {
    const t = await setup();
    t.server.controls.onlyTargetLeg = true;
    await openProtected(t);
    expect(t.incidents.find((i) => i.kind === 'bracket-legs-missing')?.message).toMatch(/SL: nepracuje žádná noha/);
    t.broker.stop();
  });

  it('nohu někdo zruší jinde (padnou obě) → incident, pozice trvá', async () => {
    const t = await setup();
    const entry = await openProtected(t);
    const [leg] = t.legsOf(entry);
    for (const other of t.legsOf(entry)) {
      other.status = 'cancelled';
      t.server.notifyLive(other.basketId, 3);
    }
    await sleep(100);
    expect(leg.status).toBe('cancelled');
    expect(t.kinds()).toContain('bracket-legs-missing');
    t.broker.stop();
  });

  it('zrušení nohy při otevřené pozici se neodešle; po zavření pozice jinou nohou jde osiřelá noha zrušit', async () => {
    const t = await setup();
    const entry = await openProtected(t);
    const stop = t.legsOf(entry).find((o) => o.priceType === 4)!;
    const target = t.legsOf(entry).find((o) => o.priceType === 1)!;
    const error = await thrown(t.broker.cancelOrder(t.account(), stop.basketId));
    expect(error).toBeInstanceOf(BrokerRequestNotSentError);
    expect(t.sent(316)).toBe(0);
    // TP se vyplní → pozice 0 a SL (nenormálně) dál pracuje — běžně ho burza zruší sama
    t.server.controls.sisterStaysAfterFill = true;
    t.server.fill(target.basketId, 7020);
    await sleep(100);
    expect(t.net()).toBe(0);
    expect(t.kinds()).toContain('bracket-orphan-legs');
    expect(t.broker.bracketState(t.account(), entry).state).toBe('orphan-legs');
    await t.broker.cancelOrder(t.account(), stop.basketId);
    expect(stop.status).toBe('cancelled');
    await sleep(100);
    expect(t.broker.bracketState(t.account(), entry).state).toBe('done');
    t.broker.stop();
  });

  it('posun SL a TP: mění se jen cena, vazba i ochrana zůstávají; množství, typ a cizí bracket se nemění', async () => {
    const t = await setup();
    const entry = await openProtected(t, 'mv');
    const stop = t.legsOf(entry).find((o) => o.priceType === 4)!;
    const target = t.legsOf(entry).find((o) => o.priceType === 1)!;
    await t.broker.modifyOrder(t.account(), stop.basketId, { quantity: 1, orderType: 'Stop', stopPrice: 6995 });
    await t.broker.modifyOrder(t.account(), target.basketId, { quantity: 1, orderType: 'Limit', limitPrice: 7030 });
    await sleep(120);
    expect(stop.triggerPrice).toBe(6995);
    expect(stop.priceType).toBe(4);
    expect(target.price).toBe(7030);
    expect(stop.parent).toBe(entry);
    expect(t.broker.bracketState(t.account(), entry).state).toBe('protected');
    expect(t.kinds()).toEqual([]);
    const frames = t.sent(314);
    expect(await thrown(t.broker.modifyOrder(t.account(), stop.basketId, { quantity: 2, orderType: 'Stop', stopPrice: 6990 }))).toBeInstanceOf(BrokerRequestNotSentError);
    expect(await thrown(t.broker.modifyOrder(t.account(), stop.basketId, { quantity: 1, orderType: 'Limit', limitPrice: 6990 }))).toBeInstanceOf(BrokerRequestNotSentError);
    expect(await thrown(t.broker.modifyOrder(t.account(), stop.basketId, { quantity: 1, orderType: 'Stop' }))).toBeInstanceOf(BrokerRequestNotSentError);
    // čekající vstup bracketu: jen limitní cena (změřeno 17. 11. — 314 zachová vzdálenosti SL/TP); množství ani typ ne
    const resting = await t.broker.placeBracket(bracket(t, 'mv2', { limitPrice: 6900 }));
    await flush();
    expect(await thrown(t.broker.modifyOrder(t.account(), resting.entryBrokerOrderId, { quantity: 2, orderType: 'Limit', limitPrice: 6890 }))).toBeInstanceOf(BrokerRequestNotSentError);
    expect(await thrown(t.broker.modifyOrder(t.account(), resting.entryBrokerOrderId, { quantity: 1, orderType: 'Stop', stopPrice: 6890 }))).toBeInstanceOf(BrokerRequestNotSentError);
    expect(await thrown(t.broker.modifyOrder(t.account(), resting.entryBrokerOrderId, { quantity: 1, orderType: 'Limit' }))).toBeInstanceOf(BrokerRequestNotSentError);
    expect(t.sent(314)).toBe(frames);
    await t.broker.modifyOrder(t.account(), resting.entryBrokerOrderId, { quantity: 1, orderType: 'Limit', limitPrice: 6890 });
    expect(t.sent(314)).toBe(frames + 1);
    // vyplněný vstup (pozice `entry` výše) už cenu nemění
    expect(await thrown(t.broker.modifyOrder(t.account(), entry, { quantity: 1, orderType: 'Limit', limitPrice: 6890 }))).toBeInstanceOf(BrokerRequestNotSentError);
    expect(t.sent(314)).toBe(frames + 1);
    t.broker.stop();
  });

  it('podmínka volajícího se vyhodnotí těsně před zápisem: s důvodem nic neodejde a záměr nezůstane', async () => {
    const t = await setup();
    const frames = t.sent(330);
    let asked = 0;
    const error = await thrown(t.broker.placeBracket({ ...bracket(t, 'guard1', { limitPrice: 6900 }), guard: () => { asked += 1; return 'pozice se mezitím zavřela'; } }));
    expect(error).toBeInstanceOf(BrokerRequestNotSentError);
    expect(error.message).toMatch(/pozice se mezitím zavřela/);
    expect(asked).toBe(1);
    expect(t.sent(330)).toBe(frames);
    expect(t.broker.unresolvedBracketTags(t.account(), 'ESZ6')).toEqual([]);
    // bez důvodu projde a stejná značka jde použít (záměr po odmítnutí nezůstal)
    await t.broker.placeBracket({ ...bracket(t, 'guard1', { limitPrice: 6900 }), guard: () => null });
    expect(t.sent(330)).toBe(frames + 1);
    t.broker.stop();
  });

  it('stejná značka podruhé se neodešle; neplatné ticky a chybějící SL i TP také ne', async () => {
    const t = await setup();
    await t.broker.placeBracket(bracket(t, 'dup'));
    expect(await thrown(t.broker.placeBracket(bracket(t, 'dup')))).toBeInstanceOf(BrokerRequestNotSentError);
    expect(await thrown(t.broker.placeBracket(bracket(t, 'x1', { stopTicks: 0 })))).toBeInstanceOf(BrokerRequestNotSentError);
    expect(await thrown(t.broker.placeBracket(bracket(t, 'x2', { stopTicks: undefined, targetTicks: undefined })))).toBeInstanceOf(BrokerRequestNotSentError);
    expect(t.server.newOrderFrames()).toBe(1);
    t.broker.stop();
  });

  it('záměr je uložený dřív, než vstup odejde; když uložit nejde, vstup se neodešle', async () => {
    const t = await setup();
    let savedAtSend = false;
    t.server.hooks.onRequest = (templateId) => {
      if (templateId === 330) savedAtSend = Boolean(t.store.saved()?.brackets.some((b) => b.tag === 'pre'));
    };
    await t.broker.placeBracket(bracket(t, 'pre'));
    expect(savedAtSend).toBe(true);
    t.broker.stop();

    const failing = { load: async () => null, save: async () => { throw new Error('disk plný'); } };
    const broken = await setup({ store: failing });
    expect(await thrown(broken.broker.placeBracket(bracket(broken, 'nosave')))).toBeInstanceOf(BrokerRequestNotSentError);
    expect(broken.server.newOrderFrames()).toBe(0);
    broken.broker.stop();
  });

  it('odmítnutí RMS přijde jako událost; stav je „done" a incident ochrany nevznikne', async () => {
    const t = await setup();
    t.server.controls.rmsRejectNextOrder = 'Rejected at RMS';
    const ack = await t.broker.placeBracket(bracket(t, 'rms'));
    await sleep(100);
    expect(ack.accepted).toBe(true);
    expect(t.events.some((e) => e.type === 'order' && e.order.brokerOrderId === ack.entryBrokerOrderId && e.order.status === 'rejected')).toBe(true);
    expect(t.broker.bracketState(t.account(), ack.entryBrokerOrderId).state).toBe('done');
    expect(t.kinds()).not.toContain('bracket-legs-missing');
    t.broker.stop();
  });

  it('ztracená odpověď: výsledek neznámý, nic se neopakuje, vstup se dohledá podle značky a hlídá', async () => {
    const t = await setup();
    t.server.controls.legsNeverAppear = true;
    t.server.controls.dropNextOrderBeforeAck = true;
    await thrown(t.broker.placeBracket(bracket(t, 'lost')));
    for (let i = 0; i < 60 && !t.broker.isConnected(); i += 1) await sleep(10);
    expect(t.broker.isConnected()).toBe(true);
    expect(t.server.newOrderFrames()).toBe(1);
    const entry = [...t.server.orders.values()].find((o) => o.userTag === 'lost')!;
    // záměr přežil a po obnově se spároval se vstupem ze snímku
    expect(t.store.saved()?.brackets.find((b) => b.tag === 'lost')?.entryId).toBe(entry.basketId);
    t.server.fill(entry.basketId, 7000);
    await sleep(120);
    expect(t.kinds()).toContain('bracket-legs-missing');
    t.broker.stop();
  });

  it('po restartu: vyplněný vstup bez noh se ohlásí z výchozího stavu', async () => {
    const first = await setup();
    first.server.controls.legsNeverAppear = true;
    await openProtected(first);
    first.broker.stop();
    const second = await setup({ server: first.server, registryStore: first.registryStore, store: first.store });
    await sleep(150);
    expect(second.kinds()).toContain('bracket-legs-missing');
    second.broker.stop();
  });

  it('stop příkaz: ochranný limit hlášený burzou se nevydává jako limitní cena', async () => {
    const t = await setup();
    const ack = await t.broker.placeOrder({ tag: 'stp', accountId: t.account(), symbol: 'ESZ6', side: 'Sell', quantity: 1, orderType: 'Stop', stopPrice: 6990 });
    await flush();
    t.server.notifyLive(ack.brokerOrderId, 1, { price: 6985, trigger_price: 6990 });
    await flush();
    const seen = t.events.flatMap((e) => (e.type === 'order' && e.order.brokerOrderId === ack.brokerOrderId ? [e.order] : []));
    expect(seen.length).toBeGreaterThan(0);
    for (const order of seen) expect(order.limitPrice).toBeUndefined();
    expect(seen.at(-1)?.stopPrice).toBe(6990);
    t.broker.stop();
  });
});

describe('stav ochrany (výpočet)', () => {
  const ACC = 1;
  type Leg = { id: string; type: 'STOP_MARKET' | 'LIMIT'; quantity: number; filled: number; status: BrokerOrder['status']; pair?: string; side?: 'Buy' | 'Sell' };
  function build(entry: { filled: number; status: BrokerOrder['status'] }, legs: Leg[], intent: { stopTicks?: number; targetTicks?: number } = { stopTicks: 40, targetTicks: 80 }) {
    const protection = new RithmicProtection(memoryProtectionStore(), () => 1_000);
    protection.addBracket({ tag: 't', accountId: ACC, symbol: 'ESZ6', side: 'Buy', quantity: 2, ...intent, entryId: 'E', createdAt: 1 });
    const orders = new Map<string, BrokerOrder>();
    const order = (id: string, quantity: number, filled: number, status: BrokerOrder['status'], extra: Partial<BrokerOrder> = {}): BrokerOrder => ({
      brokerOrderId: id, accountId: ACC, symbol: 'ESZ6', side: 'Sell', orderType: 'Unsupported', quantity, filledQuantity: filled, status, sourceVersion: '', ...extra,
    } as BrokerOrder);
    orders.set('E', order('E', 2, entry.filled, entry.status));
    for (const leg of legs) {
      protection.observe(ACC, { basketId: leg.id, originalBasketId: 'E', priceType: leg.type, bracketType: 'TARGET_AND_STOP_STATIC', userTag: '', linkedBasketIds: leg.pair ? `${leg.id},${leg.pair}` : '' } as never);
      orders.set(leg.id, order(leg.id, leg.quantity, leg.filled, leg.status, { ...(leg.type === 'STOP_MARKET' ? { stopPrice: 6990 } : { limitPrice: 7020 }), ...(leg.side ? { side: leg.side } : {}) }));
    }
    const orderOf = (id: string) => orders.get(id);
    return { protection, orderOf, state: (net: number | null) => protection.bracketState(ACC, 'E', orderOf, net) };
  }

  it('každá role proti expozici bracketu: po dílčím TP je SL na původní množství chyba', () => {
    const t = build({ filled: 2, status: 'filled' }, [
      { id: 'TP', type: 'LIMIT', quantity: 2, filled: 1, status: 'working' },
      { id: 'SL', type: 'STOP_MARKET', quantity: 2, filled: 0, status: 'working' },
    ]);
    const result = t.state(1);
    expect(result.state).toBe('unprotected');
    expect(result.detail).toMatch(/SL: 2 ks proti expozici 1/);
  });

  it('vstup vyplněný po částech: pár SL+TP ke každé části, ochrana = páry + součet (naostro 30. 11.)', () => {
    const t = build({ filled: 2, status: 'filled' }, [
      { id: 'TP1', type: 'LIMIT', quantity: 1, filled: 0, status: 'working', pair: 'SL1' },
      { id: 'SL1', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'working', pair: 'TP1' },
      { id: 'TP2', type: 'LIMIT', quantity: 1, filled: 0, status: 'working', pair: 'SL2' },
      { id: 'SL2', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'working', pair: 'TP2' },
    ]);
    expect(t.state(2)).toEqual({ state: 'protected', detail: '' });
    // TP jedné části vyplněný a Rithmic zrušil její SL: zbývá 1 ks a jeden úplný pár = chráněno
    const partTp = build({ filled: 2, status: 'filled' }, [
      { id: 'TP1', type: 'LIMIT', quantity: 1, filled: 1, status: 'filled', pair: 'SL1' },
      { id: 'SL1', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'canceled', pair: 'TP1' },
      { id: 'TP2', type: 'LIMIT', quantity: 1, filled: 0, status: 'working', pair: 'SL2' },
      { id: 'SL2', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'working', pair: 'TP2' },
    ]);
    expect(partTp.state(1)).toEqual({ state: 'protected', detail: '' });
  });

  it('víc párů: součet sedí, ale pár je rozbitý (osiřelý SL + TP jiného páru) = bez ochrany (Codex 30. 11., P1-1)', () => {
    const t = build({ filled: 3, status: 'filled' }, [
      { id: 'TPA', type: 'LIMIT', quantity: 1, filled: 1, status: 'filled', pair: 'SLA' },
      { id: 'SLA', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'working', pair: 'TPA' },
      { id: 'TPB', type: 'LIMIT', quantity: 1, filled: 0, status: 'working', pair: 'SLB' },
      { id: 'SLB', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'canceled', pair: 'TPB' },
      { id: 'TPC', type: 'LIMIT', quantity: 1, filled: 0, status: 'working', pair: 'SLC' },
      { id: 'SLC', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'working', pair: 'TPC' },
    ]);
    expect(t.state(2)).toMatchObject({ state: 'unprotected', detail: expect.stringMatching(/SLA pracuje bez sesterské TPA/) });
  });

  it('víc párů bez vazby = pár nejde ověřit (žádné párování podle zbytků — Codex 4. kolo, P1)', () => {
    const noPair = build({ filled: 3, status: 'filled' }, [
      { id: 'TP1', type: 'LIMIT', quantity: 2, filled: 0, status: 'working' },
      { id: 'SL1', type: 'STOP_MARKET', quantity: 2, filled: 0, status: 'working' },
      { id: 'TP2', type: 'LIMIT', quantity: 1, filled: 0, status: 'working' },
      { id: 'SL2', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'working' },
    ]);
    expect(noPair.state(3)).toMatchObject({ state: 'unprotected', detail: expect.stringMatching(/pár nejde ověřit/) });
    // Codex 4. kolo: TP-B jmenuje SL-B, jejíž řádek chybí; SL-A bez vazby (TP-A vyplněný bez vazby) → nesmí se spárovat
    const r4 = build({ filled: 3, status: 'filled' }, [
      { id: 'TPA', type: 'LIMIT', quantity: 1, filled: 1, status: 'filled' },
      { id: 'SLA', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'working' },
      { id: 'TPB', type: 'LIMIT', quantity: 1, filled: 0, status: 'working', pair: 'SLB' },
      { id: 'TPC', type: 'LIMIT', quantity: 1, filled: 0, status: 'working', pair: 'SLC' },
      { id: 'SLC', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'working' },
    ]);
    expect(r4.state(2).state).toBe('unprotected');
    // jen poslední dvě nohy, sestry je jmenují jen ze skončených řádků → kontrola párů běží a odhalí je
    const tail = build({ filled: 2, status: 'filled' }, [
      { id: 'TPA', type: 'LIMIT', quantity: 1, filled: 1, status: 'filled', pair: 'SLA' },
      { id: 'SLA', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'working' },
      { id: 'SLB', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'canceled', pair: 'TPB' },
      { id: 'TPB', type: 'LIMIT', quantity: 1, filled: 0, status: 'working' },
    ]);
    expect(tail.state(1)).toMatchObject({ state: 'unprotected', detail: expect.stringMatching(/bez sesterské/) });
  });

  it('typ potvrzený zprávou bez vazby na vstup se zapamatuje (Codex 4. kolo, P2)', () => {
    const protection = new RithmicProtection(memoryProtectionStore(), () => 1_000);
    protection.observe(ACC, { basketId: 'T', originalBasketId: '', priceType: 'LIMIT', bracketType: 'TARGET_AND_STOP_STATIC', userTag: '', linkedBasketIds: '' } as never);
    protection.observe(ACC, { basketId: 'T', originalBasketId: 'E', priceType: '', bracketType: 'TARGET_AND_STOP_STATIC', userTag: '', linkedBasketIds: 'T,S' } as never);
    expect(protection.legOf(ACC, 'T')?.role).toBe('target');
  });

  it('linked_basket_ids s ID vstupu nebo v opačném pořadí sestru najde správně (critic 30. 11., P2-A)', () => {
    const shapes: Array<[string, string]> = [['E,SL1', 'E,TP1'], ['SL1,E', 'TP1,E']];
    for (const [tp1, sl1] of shapes) {
      const protection = new RithmicProtection(memoryProtectionStore(), () => 1_000);
      protection.addBracket({ tag: 't', accountId: ACC, symbol: 'ESZ6', side: 'Buy', quantity: 2, stopTicks: 40, targetTicks: 80, entryId: 'E', createdAt: 1 });
      const orders = new Map<string, BrokerOrder>();
      const mk = (id: string, stop: boolean) => ({ brokerOrderId: id, accountId: ACC, symbol: 'ESZ6', side: 'Sell', orderType: 'Unsupported', quantity: 1, filledQuantity: 0, status: 'working', sourceVersion: '', ...(stop ? { stopPrice: 6990 } : { limitPrice: 7020 }) } as BrokerOrder);
      orders.set('E', { brokerOrderId: 'E', accountId: ACC, symbol: 'ESZ6', side: 'Buy', orderType: 'Unsupported', quantity: 2, filledQuantity: 2, status: 'filled', sourceVersion: '' } as BrokerOrder);
      const legsData: Array<[string, string, boolean]> = [['TP1', `TP1,${tp1}`, false], ['SL1', `SL1,${sl1}`, true], ['TP2', 'TP2,SL2', false], ['SL2', 'SL2,TP2', true]];
      for (const [id, linked, stop] of legsData) {
        protection.observe(ACC, { basketId: id, originalBasketId: 'E', priceType: stop ? 'STOP_MARKET' : 'LIMIT', bracketType: 'TARGET_AND_STOP_STATIC', userTag: '', linkedBasketIds: linked } as never);
        orders.set(id, mk(id, stop));
      }
      expect(protection.bracketState(ACC, 'E', (id) => orders.get(id), 2)).toEqual({ state: 'protected', detail: '' });
    }
  });

  it('jedna noha SL místo dvou = chybí ochrana', () => {
    const short = build({ filled: 2, status: 'filled' }, [
      { id: 'TP1', type: 'LIMIT', quantity: 1, filled: 0, status: 'working', pair: 'SL1' },
      { id: 'SL1', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'working', pair: 'TP1' },
      { id: 'TP2', type: 'LIMIT', quantity: 1, filled: 0, status: 'working', pair: 'SL2' },
      { id: 'SL2', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'canceled', pair: 'TP2' },
    ]);
    expect(short.state(2)).toMatchObject({ state: 'unprotected', detail: expect.stringMatching(/SL: 1 ks proti expozici 2/) });
  });

  it('poslední dvě nohy z RŮZNÝCH párů = bez ochrany; ze stejného páru = chráněno (Codex 30. 11., 2. kolo, P1)', () => {
    const mixed = build({ filled: 2, status: 'filled' }, [
      { id: 'TPA', type: 'LIMIT', quantity: 1, filled: 1, status: 'filled', pair: 'SLA' },
      { id: 'SLA', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'working', pair: 'TPA' },
      { id: 'TPB', type: 'LIMIT', quantity: 1, filled: 0, status: 'working', pair: 'SLB' },
      { id: 'SLB', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'canceled', pair: 'TPB' },
    ]);
    expect(mixed.state(1)).toMatchObject({ state: 'unprotected', detail: expect.stringMatching(/bez sesterské/) });
    const same = build({ filled: 2, status: 'filled' }, [
      { id: 'TPA', type: 'LIMIT', quantity: 1, filled: 1, status: 'filled', pair: 'SLA' },
      { id: 'SLA', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'canceled', pair: 'TPA' },
      { id: 'TPB', type: 'LIMIT', quantity: 1, filled: 0, status: 'working', pair: 'SLB' },
      { id: 'SLB', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'working', pair: 'TPB' },
    ]);
    expect(same.state(1)).toEqual({ state: 'protected', detail: '' });
  });

  it('neúplná vazba: skončená noha, která jmenuje pracující, ji usvědčí z osiřelosti; jednostranná vazba zdravého páru projde (Codex 3. kolo)', () => {
    // TP-A vyplněný jmenuje SL-A, SL-B zrušený jmenuje TP-B; SL-A a TP-B samy vazbu nenesou (snímek).
    const evidence = build({ filled: 3, status: 'filled' }, [
      { id: 'TPA', type: 'LIMIT', quantity: 1, filled: 1, status: 'filled', pair: 'SLA' },
      { id: 'SLA', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'working' },
      { id: 'SLB', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'canceled', pair: 'TPB' },
      { id: 'TPB', type: 'LIMIT', quantity: 1, filled: 0, status: 'working' },
      { id: 'TPC', type: 'LIMIT', quantity: 1, filled: 0, status: 'working', pair: 'SLC' },
      { id: 'SLC', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'working', pair: 'TPC' },
    ]);
    expect(evidence.state(2)).toMatchObject({ state: 'unprotected', detail: expect.stringMatching(/bez sesterské/) });
    const oneSided = build({ filled: 2, status: 'filled' }, [
      { id: 'SL1', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'working', pair: 'TP1' },
      { id: 'TP1', type: 'LIMIT', quantity: 1, filled: 0, status: 'working' },
      { id: 'SL2', type: 'STOP_MARKET', quantity: 1, filled: 0, status: 'working', pair: 'TP2' },
      { id: 'TP2', type: 'LIMIT', quantity: 1, filled: 0, status: 'working' },
    ]);
    expect(oneSided.state(2)).toEqual({ state: 'protected', detail: '' });
  });

  it('noha s typem PRICETYPE_UNSPECIFIED se nepočítá jako TP (Codex 30. 11., 2. kolo, P2)', () => {
    const protection = new RithmicProtection(memoryProtectionStore(), () => 1_000);
    protection.observe(ACC, { basketId: 'X', originalBasketId: 'E', priceType: 'PRICETYPE_UNSPECIFIED', bracketType: 'TARGET_AND_STOP_STATIC', userTag: '', linkedBasketIds: '' } as never);
    expect(protection.legOf(ACC, 'X')?.role).toBe('unknown');
  });

  it('noha na straně vstupu (obrácená pozice / cizí zásah) = bez ochrany i při sedícím součtu (Codex 30. 11., P1-3)', () => {
    const t = build({ filled: 2, status: 'filled' }, [
      { id: 'TP', type: 'LIMIT', quantity: 2, filled: 0, status: 'working', side: 'Buy' },
      { id: 'SL', type: 'STOP_MARKET', quantity: 2, filled: 0, status: 'working' },
    ]);
    expect(t.state(2)).toMatchObject({ state: 'unprotected', detail: expect.stringMatching(/na straně vstupu/) });
  });

  it('nohy expozici zavřely: cizí pozice na kontraktu není „bez ochrany"; po západce už vůbec', () => {
    const t = build({ filled: 2, status: 'filled' }, [
      { id: 'TP', type: 'LIMIT', quantity: 2, filled: 2, status: 'filled' },
      { id: 'SL', type: 'STOP_MARKET', quantity: 2, filled: 0, status: 'canceled' },
    ]);
    expect(t.state(3)).toMatchObject({ state: 'done', latch: true });
    const closed = build({ filled: 2, status: 'filled' }, [
      { id: 'TP', type: 'LIMIT', quantity: 2, filled: 0, status: 'canceled' },
      { id: 'SL', type: 'STOP_MARKET', quantity: 2, filled: 0, status: 'canceled' },
    ]);
    expect(closed.state(1).state).toBe('unprotected'); // nohy zrušené, expozice trvá
    closed.protection.closeBracket(ACC, 'E');
    expect(closed.state(1).state).toBe('done');
  });

  it('noha potvrzená jen Rithmicem (pending) ochrana není; pozice neznámá = unknown', () => {
    const t = build({ filled: 2, status: 'filled' }, [
      { id: 'TP', type: 'LIMIT', quantity: 2, filled: 0, status: 'working' },
      { id: 'SL', type: 'STOP_MARKET', quantity: 2, filled: 0, status: 'pending' },
    ]);
    expect(t.state(2).state).toBe('unprotected');
    expect(t.state(null).state).toBe('unknown');
    expect(t.protection.hasPendingLegs(ACC, 'E', () => ({ status: 'pending' } as BrokerOrder))).toBe(true);
  });

  it('nula z obyčejného čtení bracket natrvalo nezavře; důvěryhodná nula ano; přeplnění má přednost před západkou', () => {
    const legsGone: Leg[] = [
      { id: 'TP', type: 'LIMIT', quantity: 2, filled: 0, status: 'canceled' },
      { id: 'SL', type: 'STOP_MARKET', quantity: 2, filled: 0, status: 'canceled' },
    ];
    const t = build({ filled: 2, status: 'filled' }, legsGone);
    const stale = t.state(0); // dvě zastaralá čtení dají dvakrát tohle — a nic se nezavře
    expect(stale.state).toBe('done');
    expect(stale.latch).toBeUndefined();
    expect(t.state(2).state).toBe('unprotected'); // jakmile přijde skutečná pozice, hlásí se
    // důvěryhodná nula po vyplnění vstupu zavírá jen když je pozice nulová i TEĎ
    expect(t.protection.bracketState(ACC, 'E', t.orderOf, 0, true)).toMatchObject({ state: 'done', latch: true });
    expect(t.protection.bracketState(ACC, 'E', t.orderOf, 2, true).state).toBe('unprotected');
    // po západce: nohy vyplněné víc než vstup se pořád hlásí
    const over = build({ filled: 1, status: 'filled' }, [
      { id: 'TP', type: 'LIMIT', quantity: 1, filled: 1, status: 'filled' },
      { id: 'SL', type: 'STOP_MARKET', quantity: 1, filled: 1, status: 'filled' },
    ]);
    over.protection.closeBracket(ACC, 'E');
    expect(over.state(-1).state).toBe('unprotected');
  });

  it('nohy vyplnily víc než vstup: nikdy „hotovo", vždy hlášení', () => {
    const t = build({ filled: 1, status: 'filled' }, [
      { id: 'TP', type: 'LIMIT', quantity: 1, filled: 1, status: 'filled' },
      { id: 'SL', type: 'STOP_MARKET', quantity: 1, filled: 1, status: 'filled' },
    ]);
    const result = t.state(-1);
    expect(result.state).toBe('unprotected');
    expect(result.latch).toBeUndefined();
    expect(result.detail).toMatch(/obrácená/);
  });

  it('souběžné zápisy záznamu neskončí starším stavem', async () => {
    const written: number[] = [];
    let delay = 40;
    const store = { load: async () => null, save: async (state: ProtectionState) => { const mine = delay; delay = 0; const count = state.brackets.length; await sleep(mine); written.push(count); } };
    const protection = new RithmicProtection(store, () => 1);
    protection.addBracket({ tag: 'a', accountId: ACC, symbol: 'ESZ6', side: 'Buy', quantity: 1, stopTicks: 1, createdAt: 1 });
    const first = protection.save();
    protection.addBracket({ tag: 'b', accountId: ACC, symbol: 'ESZ6', side: 'Buy', quantity: 1, stopTicks: 1, createdAt: 1 });
    await Promise.all([first, protection.save()]);
    expect(written.at(-1)).toBe(2);
    expect(written).toHaveLength(2);
  });
});

describe('nálezy z review diffu', () => {
  it('ochranu nejde ověřit (pozici nejde přečíst): podezření se nezahodí — po omezeném opakování poplach', async () => {
    const t = await setup();
    t.server.controls.legsNeverAppear = true;
    t.server.controls.muteLivePositions = true; // živá pozice nepřijde → musí se číst
    t.server.controls.pnlSnapshotFails = true;  // a čtení selhává
    const ack = await t.broker.placeBracket(bracket(t, 'unv'));
    await flush();
    t.server.fill(ack.entryBrokerOrderId, 7000);
    await sleep(1_200);
    expect(t.incidents.some((i) => i.kind === 'bracket-legs-missing' && /nejde ověřit/.test(i.message))).toBe(true);
    t.broker.stop();
  });

  it('stará nula nezavře vstup vyplněný za výpadku spojení (scénář z review)', async () => {
    const t = await setup();
    await openProtected(t, 'o1');
    await flatten(t, 'fo1');
    await sleep(120); // důvěryhodná nula je zapsaná
    const ack = await t.broker.placeBracket(bracket(t, 'o2'));
    await flush();
    // spojení spadne, vstup se vyplní během výpadku a nohy nevzniknou
    t.server.controls.legsNeverAppear = true;
    t.server.sockets.filter((socket) => socket.readyState === 1 && socket.infra === 2)[0].drop();
    t.server.fill(ack.entryBrokerOrderId, 7000);
    for (let i = 0; i < 80 && !t.broker.isConnected(); i += 1) await sleep(10);
    expect(t.broker.isConnected()).toBe(true);
    await sleep(250);
    expect(t.kinds()).toContain('bracket-legs-missing');
    expect(t.store.saved()?.brackets.find((b) => b.tag === 'o2')?.closedAt).toBeUndefined();
    t.broker.stop();
  });

  it('zpožděná nula po vyplnění (odporuje součtu exekucí) nic nezavře ani neuvolní', async () => {
    const t = await setup();
    t.server.controls.legsNeverAppear = true;
    t.server.controls.muteLivePositions = true;
    const ack = await t.broker.placeBracket(bracket(t, 'sz'));
    await flush();
    t.server.fill(ack.entryBrokerOrderId, 7000);
    await flush();
    t.server.pushLivePosition('ACC1', 'ESZ6', 0); // stará zpráva z PnL spojení
    await flush();
    t.server.pushLivePosition('ACC1', 'ESZ6', 1);
    await sleep(250);
    expect(t.kinds()).toContain('bracket-legs-missing');
    expect(t.store.saved()?.brackets.find((b) => b.tag === 'sz')?.closedAt).toBeUndefined();
    t.broker.stop();
  });

  it('vstup vyplněný až po uzavření (zrušení × vyplnění): západka padne a ochrana se hlídá znovu', async () => {
    const t = await setup();
    const ack = await t.broker.placeBracket(bracket(t, 're'));
    await flush();
    const entry = t.server.orders.get(ack.entryBrokerOrderId)!;
    entry.status = 'cancelled';
    t.server.notifyLive(ack.entryBrokerOrderId, 3);
    await sleep(120);
    expect(t.store.saved()?.brackets.find((b) => b.tag === 're')?.closedAt).toBeDefined();
    // burza ale příkaz těsně předtím vyplnila — exekuce dorazí pozdě
    t.server.controls.legsNeverAppear = true;
    t.server.positions.set('ACC1|ESZ6', 1);
    t.server.notifyLive(ack.entryBrokerOrderId, 5, { fill_price: 7000, fill_size: 1, fill_id: 'late-1', total_fill_size: 1 });
    t.server.pushLivePosition('ACC1', 'ESZ6', 1);
    await sleep(250);
    expect(t.store.saved()?.brackets.find((b) => b.tag === 're')?.closedAt).toBeUndefined();
    expect(t.kinds()).toContain('bracket-legs-missing');
    t.broker.stop();
  });

  it('druhý obchod na stejném kontraktu: dokončený bracket nedostane falešný poplach', async () => {
    const t = await setup();
    await openProtected(t, 'a1');
    await flatten(t, 'fa');
    await sleep(120);
    await openProtected(t, 'a2');
    await sleep(120);
    await flatten(t, 'fb');
    await sleep(120);
    // a ještě holý příkaz, který otevře pozici bez bracketu
    const bare = await t.broker.placeOrder({ tag: 'bare', accountId: t.account(), symbol: 'ESZ6', side: 'Buy', quantity: 1, orderType: 'Limit', limitPrice: 7000 });
    await flush();
    t.server.fill(bare.brokerOrderId, 7000);
    await sleep(150);
    expect(t.kinds()).toEqual([]);
    expect(t.store.saved()?.brackets.every((b) => b.closedAt !== undefined)).toBe(true);
    t.broker.stop();
  });

  it('lhůta ochrany běží od POSLEDNÍ změny: vyplnění těsně před koncem první lhůty nevyvolá okamžitý poplach', async () => {
    const t = await setup({ config: { legsWaitMs: 90 } });
    t.server.controls.legsNeverAppear = true;
    const ack = await t.broker.placeBracket(bracket(t, 'late'));
    await sleep(70);
    t.server.fill(ack.entryBrokerOrderId, 7000);
    await sleep(45); // první lhůta (od přijetí vstupu) už uplynula
    expect(t.kinds()).toEqual([]);
    await sleep(220); // poplach až po druhé, potvrzující kontrole
    expect(t.kinds()).toContain('bracket-legs-missing');
    t.broker.stop();
  });

  it('živá pozice starší než vyplnění se nebere jako důkaz: zrušení nohy neprojde a stav není „orphan"', async () => {
    const t = await setup();
    await openProtected(t, 'z1');
    await flatten(t, 'fz');
    await sleep(120); // živá pozice je teď 0
    t.server.controls.muteLivePositions = true; // PnL spojení se opozdí za vyplněním
    const ack = await t.broker.placeBracket(bracket(t, 'z2'));
    await flush();
    t.server.fill(ack.entryBrokerOrderId, 7000);
    await flush();
    expect(t.broker.bracketState(t.account(), ack.entryBrokerOrderId).state).toBe('unknown');
    const leg = t.legsOf(ack.entryBrokerOrderId)[0];
    const before = t.sent(316);
    expect(await thrown(t.broker.cancelOrder(t.account(), leg.basketId))).toBeInstanceOf(BrokerRequestNotSentError);
    expect(t.sent(316)).toBe(before);
    expect(t.legsOf(ack.entryBrokerOrderId).every((o) => o.status === 'open')).toBe(true);
    t.broker.stop();
  });

  it('pozice, která předběhla zprávu o vyplnění, je důvěryhodná, když sedí se součtem exekucí; jinak ne', async () => {
    const t = await setup();
    const ack = await t.broker.placeBracket(bracket(t, 'xc'));
    await flush();
    // zpráva o pozici dorazí DŘÍV než vyplnění (dvě různá spojení)
    t.server.controls.muteLivePositions = true;
    t.server.pushLivePosition('ACC1', 'ESZ6', 1);
    await flush();
    t.server.fill(ack.entryBrokerOrderId, 7000);
    await sleep(120);
    expect(t.broker.bracketState(t.account(), ack.entryBrokerOrderId).state).toBe('protected');
    // rychlá cesta zavírání se proto obejde bez čtení příkazů
    const reads = t.sent(320);
    t.server.controls.muteLivePositions = false;
    expect((await flatten(t, 'fxc')).status).toBe('submitted');
    expect(t.sent(320)).toBe(reads);
    await sleep(100);
    // nesouhlasná hodnota (pozice říká 2, exekuce dávají 1) důvěru nedostane
    const second = await t.broker.placeBracket(bracket(t, 'xc2'));
    await flush();
    t.server.controls.muteLivePositions = true;
    t.server.pushLivePosition('ACC1', 'ESZ6', 2);
    await flush();
    t.server.fill(second.entryBrokerOrderId, 7000);
    await flush();
    expect(t.broker.bracketState(t.account(), second.entryBrokerOrderId).state).toBe('unknown');
    t.broker.stop();
  });

  it('první zpráva nohy (ještě bez vazby): zrušení z posluchače události neprojde', async () => {
    const t = await setup();
    const ack = await t.broker.placeBracket(bracket(t, 'first'));
    await flush();
    const attempts: Array<Promise<Error>> = [];
    t.broker.subscribe((event) => {
      if (event.type !== 'order' || event.order.brokerOrderId === ack.entryBrokerOrderId || attempts.length) return;
      attempts.push(thrown(t.broker.cancelOrder(t.account(), event.order.brokerOrderId)));
    });
    t.server.fill(ack.entryBrokerOrderId, 7000);
    await sleep(250);
    expect(attempts).toHaveLength(1);
    expect(await attempts[0]).toBeInstanceOf(BrokerRequestNotSentError);
    expect(t.sent(316)).toBe(0);
    t.broker.stop();
  });

  it('vstup čekající na uložení neodejde, když mezitím začalo zavírání', async () => {
    const inner = memoryProtectionStore();
    let slow = false;
    const store = { load: () => inner.load(), saved: () => inner.saved(), save: async (state: ProtectionState) => { if (slow) await sleep(60); await inner.save(state); } };
    const t = await setup({ store });
    await openProtected(t, 'w1');
    const frames = t.server.newOrderFrames();
    slow = true;
    const placing = thrown(t.broker.placeBracket(bracket(t, 'w2')));
    await sleep(5);
    slow = false;
    const closing = flatten(t, 'fw');
    expect(await placing).toBeInstanceOf(BrokerRequestNotSentError);
    await closing;
    expect(t.server.newOrderFrames()).toBe(frames);
    expect(t.store.saved()?.brackets.some((b) => b.tag === 'w2')).toBe(false);
    t.broker.stop();
  });

  it('zavření bez odpovědi: dokud požadavek běží, jiná značka nic neodešle a nové příkazy neprojdou', async () => {
    const t = await setup({ config: { requestTimeoutMs: 500 } });
    await openProtected(t, 'u1');
    t.server.controls.exitPosition = 'ignore';
    expect((await flatten(t, 'fu1')).status).toBe('indeterminate');
    expect((await flatten(t, 'fu2')).status).toBe('indeterminate');
    expect(t.sent(3504)).toBe(1);
    const order = { tag: 'blocked', accountId: t.account(), symbol: 'ESZ6', side: 'Buy' as const, quantity: 1, orderType: 'Limit' as const, limitPrice: 6900 };
    expect(await thrown(t.broker.placeOrder(order))).toBeInstanceOf(BrokerRequestNotSentError);
    // požadavek vyprší bez odpovědi: příkazy stojí dál; nové zavírání smí až po pevném stropu
    // (lhůta na vyplnění 100 ms + timeout požadavku 500 ms)
    await sleep(480);
    expect(t.incidents.some((i) => i.kind === 'flatten-orders-remain' && /bez odpovědi/.test(i.message))).toBe(true);
    // nohy zrušené, pozice trvá → skutečně nechráněná pozice se ohlásí
    expect(t.kinds()).toContain('bracket-legs-missing');
    expect(await thrown(t.broker.placeOrder(order))).toBeInstanceOf(BrokerRequestNotSentError);
    t.server.controls.exitPosition = 'ok';
    expect((await flatten(t, 'fu3')).status).toBe('submitted');
    expect(t.sent(3504)).toBe(2);
    await sleep(50);
    await t.broker.placeOrder(order);
    t.broker.stop();
  });

  it('připojená značka má vlastní záznam: její opakování po nejistém výsledku nic neodešle', async () => {
    const t = await setup({ config: { requestTimeoutMs: 400 } });
    await openProtected(t, 'j1');
    t.server.controls.exitPosition = 'ignore';
    const [a, b] = await Promise.all([flatten(t, 'ja'), flatten(t, 'jb')]);
    expect([a.status, b.status]).toEqual(['indeterminate', 'indeterminate']);
    await sleep(350); // původní požadavek doběhl
    t.server.controls.exitPosition = 'ok';
    expect((await flatten(t, 'jb')).status).toBe('indeterminate');
    expect(t.sent(3504)).toBe(1);
    expect(t.store.saved()?.flattens.find((f) => f.tag === 'jb')?.phase).toBe('exit-sent');
    t.broker.stop();
  });

  it('vyplnění během důkazu „flat" důkaz ruší: žádné nepravdivé already-flat', async () => {
    const t = await setup();
    const ack = await t.broker.placeOrder({ tag: 'plain', accountId: t.account(), symbol: 'ESZ6', side: 'Buy', quantity: 1, orderType: 'Limit', limitPrice: 7000 });
    await flush();
    t.server.controls.cancelStuck = true; // zrušení „ok", příkaz pracuje dál
    t.server.controls.muteLivePositions = true;
    let reads = 0;
    t.server.hooks.onRequest = (templateId) => {
      if (templateId !== 402) return;
      reads += 1;
      if (reads !== 2) return;
      // vyplní se během čtení pozice; snímek PnL spojení je ještě pozadu a vrátí 0
      t.server.fill(ack.brokerOrderId, 7000);
      t.server.positions.set('ACC1|ESZ6', 0);
      queueMicrotask(() => t.server.positions.set('ACC1|ESZ6', 1));
    };
    const result = await flatten(t, 'fp');
    // čtení (0) odporuje součtu exekucí (+1) → druhé čtení po odstupu ukáže pravdu → zavře se
    expect(result.status).not.toBe('already-flat');
    expect(result.status).toBe('submitted');
    await sleep(80);
    expect(t.net()).toBe(0);
    t.broker.stop();
  });

  it('dřívější zavření s neznámým výsledkem: bez přečtené pozice se další nepošle a ochrana zůstane; veto je časově omezené', async () => {
    const t = await setup({ config: { requestTimeoutMs: 300 } }); // veto = 2× timeout = 600 ms
    await openProtected(t, 'q1');
    t.server.controls.exitPosition = 'ignore';
    expect((await flatten(t, 'fq1')).status).toBe('indeterminate');
    // nový vstup s ochranou vznikne až po vyřešení → nasimulujeme přímo: pozice trvá, nohy fq1 zrušil
    t.server.controls.pnlSnapshotFails = true; // pozici teď nejde přečíst
    t.server.controls.exitPosition = 'ok';
    const cancelsBefore = t.sent(316);
    expect((await flatten(t, 'fq2')).status).toBe('indeterminate');
    expect(t.sent(3504)).toBe(1);
    expect(t.sent(316)).toBe(cancelsBefore); // rozhodnutí padlo dřív, než se sáhlo na příkazy
    // po vypršení veta brzda nestojí: zavře i bez přečtené pozice a ohlásí to
    await sleep(650);
    expect((await flatten(t, 'fq3')).status).toBe('submitted');
    expect(t.sent(3504)).toBe(2);
    expect(t.incidents.some((i) => i.kind === 'attention' && /zavírám znovu/.test(i.message))).toBe(true);
    t.broker.stop();
  });

  it('nevyřešené zavření po restartu: výchozí stav ho vyřeší; do té doby by nové vstupy neprošly', async () => {
    const first = await setup({ config: { requestTimeoutMs: 300 } });
    await openProtected(first, 'r1');
    first.server.controls.exitPosition = 'ignore';
    await flatten(first, 'fr1');
    expect(first.store.saved()?.flattens.find((f) => f.tag === 'fr1')?.phase).toBe('exit-sent');
    first.broker.stop();
    first.server.controls.exitPosition = 'ok';
    const second = await setup({ server: first.server, registryStore: first.registryStore, store: memoryProtectionStore(first.store.saved()), config: { requestTimeoutMs: 300 } });
    expect(second.kinds()).toContain('flatten-interrupted');
    // úplná obnova stavu záznam vyřešila → nové příkazy smějí, zavření proběhne normálně
    expect(second.store.saved()?.flattens.find((f) => f.tag === 'fr1')?.phase).toBe('done');
    expect((await flatten(second, 'fr2')).status).toBe('submitted');
    expect(second.net()).toBe(0);
    second.broker.stop();
  });

  it('visící zavírací příkaz brzdu nezastaví natrvalo: po pevné době ho další zavření zruší a zavře znovu', async () => {
    const t = await setup({ config: { requestTimeoutMs: 200, exitSettleMs: 100 } }); // strop = 300 ms
    await openProtected(t, 'st');
    t.server.controls.delayExitFill = true; // zavírací Market vznikne, ale nevyplní se
    expect((await flatten(t, 'fs1')).status).toBe('submitted');
    expect((await flatten(t, 'fs2')).status).toBe('indeterminate'); // první je ještě „ve vzduchu"
    expect(t.sent(3504)).toBe(1);
    await sleep(350); // pevná doba uplynula
    t.server.controls.delayExitFill = false;
    const cancels = t.sent(316);
    expect((await flatten(t, 'fs3')).status).toBe('submitted');
    expect(t.sent(316)).toBeGreaterThan(cancels); // visící Market se nejdřív zrušil
    expect(t.sent(3504)).toBe(2);
    await sleep(80);
    expect(t.net()).toBe(0);
    t.broker.stop();
  });

  it('vstup zavřený za výpadku spojení: po obnově se uzavře druhým čtením a cizí pozice pak nevyvolá poplach', async () => {
    const t = await setup();
    const entry = await openProtected(t, 'out');
    // výpadek; mezitím pozici zavře něco jiného a nohy skončí
    t.server.sockets.filter((socket) => socket.readyState === 1 && socket.infra === 2)[0].drop();
    for (const leg of t.legsOf(entry)) leg.status = 'cancelled';
    t.server.positions.set('ACC1|ESZ6', 0);
    for (let i = 0; i < 80 && !t.broker.isConnected(); i += 1) await sleep(10);
    expect(t.broker.isConnected()).toBe(true);
    // Odložené druhé čtení po výchozím stavu. Pevných 200 ms na vytíženém stroji nestačilo, proto se čeká na výsledek.
    const closedAt = () => t.store.saved()?.brackets.find((b) => b.tag === 'out')?.closedAt;
    for (let i = 0; i < 300 && closedAt() === undefined; i += 1) await sleep(10);
    expect(closedAt()).toBeDefined();
    // cizí pozice na kontraktu
    t.server.positions.set('ACC1|ESZ6', 1);
    t.server.pushLivePosition('ACC1', 'ESZ6', 1);
    await sleep(200);
    expect(t.kinds()).not.toContain('bracket-legs-missing');
    t.broker.stop();
  });

  it('živé pozici se nevěří, dokud některému příkazu chybí exekuce („vyplněno" bez fillu) — zavírání čte', async () => {
    const t = await setup({ config: { fillWaitMs: 2_000 } });
    await openProtected(t, 'gap');
    const other = await t.broker.placeOrder({ tag: 'gap-plain', accountId: t.account(), symbol: 'ESZ6', side: 'Sell', quantity: 1, orderType: 'Limit', limitPrice: 7050 });
    await flush();
    // Rithmic ohlásí „vyplněno", exekuce z burzy ještě nedorazila: pozice už může být jiná
    t.server.sockets.filter((socket) => socket.readyState === 1 && socket.infra === 2)[0].push(351, {
      account_id: 'ACC1', basket_id: other.brokerOrderId, user_tag: 'gap-plain', symbol: 'ESZ6', exchange: 'CME', quantity: 1, transaction_type: 2, price_type: 1,
      notify_type: 15, status: 'complete', completion_reason: 'F', ssboe: 1_800_000_000, usecs: 0,
    });
    await flush();
    const reads = t.sent(320);
    await flatten(t, 'fgap');
    expect(t.sent(320)).toBeGreaterThan(reads); // žádná rychlá cesta z nedůvěryhodné pozice
    t.broker.stop();
  });

  it('chybějící exekuce + jedno zastaralé čtení s nulou: žádné already-flat ani uzavření vstupu', async () => {
    const t = await setup({ config: { fillWaitMs: 5_000 } });
    t.server.controls.legsNeverAppear = true;
    t.server.controls.muteLivePositions = true;
    const ack = await t.broker.placeBracket(bracket(t, 'mx'));
    await flush();
    // „vyplněno" od Rithmicu bez exekuce z burzy; skutečná pozice je +1, snímek pozic ještě 0
    t.server.orders.get(ack.entryBrokerOrderId)!.status = 'complete';
    t.server.orders.get(ack.entryBrokerOrderId)!.filled = 1;
    t.server.sockets.filter((socket) => socket.readyState === 1 && socket.infra === 2)[0].push(351, {
      account_id: 'ACC1', basket_id: ack.entryBrokerOrderId, user_tag: 'mx', symbol: 'ESZ6', exchange: 'CME', quantity: 1, transaction_type: 1, price_type: 1,
      bracket_type: 6, notify_type: 15, status: 'complete', completion_reason: 'F', ssboe: 1_800_000_000, usecs: 0,
    });
    await flush();
    const result = await flatten(t, 'fmx');
    expect(result.status).not.toBe('already-flat');
    expect(t.store.saved()?.brackets.find((b) => b.tag === 'mx')?.closedAt).toBeUndefined();
    t.broker.stop();
  });

  it('zavření bez odpovědi: kontrola po zavření blokaci neuvolní, druhé zavření neodejde před pevným stropem', async () => {
    const t = await setup({ config: { requestTimeoutMs: 120, exitSettleMs: 500, flattenStepMs: 40, flattenPostCheckMs: 30 } }); // strop 620 ms
    await openProtected(t, 'to');
    t.server.controls.exitPosition = 'ignore'; // požadavek vyprší bez odpovědi
    expect((await flatten(t, 'fto1')).status).toBe('indeterminate');
    await sleep(160); // požadavek vypršel, kontrola po zavření proběhla, pozice trvá
    t.server.controls.exitPosition = 'ok';
    expect((await flatten(t, 'fto2')).status).toBe('indeterminate');
    expect(t.sent(3504)).toBe(1);
    t.broker.stop();
  });

  it('pozici zavře jiný příkaz, nohy skončí až potom: bracket se uzavře a další pozice nevyvolá poplach', async () => {
    const t = await setup();
    const entry = await openProtected(t, 'oth');
    // ruční zavření holým příkazem (nohy ještě pracují)
    const close = await t.broker.placeOrder({ tag: 'manual-close', accountId: t.account(), symbol: 'ESZ6', side: 'Sell', quantity: 1, orderType: 'Limit', limitPrice: 7000 });
    await flush();
    t.server.fill(close.brokerOrderId, 7000);
    await sleep(150);
    expect(t.kinds()).toContain('bracket-orphan-legs'); // správně: pozice 0, nohy pracují
    for (const leg of t.legsOf(entry)) { leg.status = 'cancelled'; t.server.notifyLive(leg.basketId, 3); }
    await sleep(200);
    expect(t.store.saved()?.brackets.find((b) => b.tag === 'oth')?.closedAt).toBeDefined();
    const before = t.kinds().filter((k) => k === 'bracket-legs-missing').length;
    const next = await t.broker.placeOrder({ tag: 'next-pos', accountId: t.account(), symbol: 'ESZ6', side: 'Buy', quantity: 1, orderType: 'Limit', limitPrice: 7000 });
    await flush();
    t.server.fill(next.brokerOrderId, 7000);
    await sleep(250);
    expect(t.kinds().filter((k) => k === 'bracket-legs-missing').length).toBe(before);
    t.broker.stop();
  });

  it('visící zavírací příkaz, který nejde zrušit: ani po pevném stropu neodejde druhé zavření', async () => {
    const t = await setup({ config: { requestTimeoutMs: 200, exitSettleMs: 100 } });
    await openProtected(t, 'hang');
    t.server.controls.delayExitFill = true;
    expect((await flatten(t, 'fh1')).status).toBe('submitted');
    await sleep(350); // pevný strop uplynul
    t.server.controls.cancelStuck = true; // zrušení visícího Marketu se nepotvrdí
    expect((await flatten(t, 'fh2')).status).toBe('indeterminate');
    expect(t.sent(3504)).toBe(1);
    // blokace po prvním zavření trvá: nový vstup proti pracujícímu zavíracímu příkazu neprojde
    expect(await thrown(t.broker.placeOrder({ tag: 'after-hang', accountId: t.account(), symbol: 'ESZ6', side: 'Buy', quantity: 1, orderType: 'Limit', limitPrice: 6900 }))).toBeInstanceOf(BrokerRequestNotSentError);
    t.broker.stop();
  });

  it('vypršení bez odpovědi není konec: mezi lhůtou na vyplnění a pevným stropem druhé zavření neodejde', async () => {
    const t = await setup({ config: { requestTimeoutMs: 150, exitSettleMs: 300, flattenStepMs: 40, flattenPostCheckMs: 30 } }); // strop 450 ms
    await openProtected(t, 'tw');
    t.server.controls.exitPosition = 'ignore';
    const started = Date.now();
    expect((await flatten(t, 'ftw1')).status).toBe('indeterminate');
    await sleep(Math.max(0, 340 - (Date.now() - started))); // požadavek vypršel, lhůta na vyplnění uplynula, strop ne
    t.server.controls.exitPosition = 'ok';
    expect((await flatten(t, 'ftw2')).status).toBe('indeterminate');
    expect(t.sent(3504)).toBe(1);
    await sleep(Math.max(0, 480 - (Date.now() - started))); // po pevném stropu brzda pokračuje
    expect((await flatten(t, 'ftw3')).status).toBe('submitted');
    expect(t.sent(3504)).toBe(2);
    t.broker.stop();
  });

  it('zrušení nohy: jedno čtení s nulou, které odporuje součtu exekucí, zrušení nepovolí', async () => {
    const t = await setup();
    t.server.controls.muteLivePositions = true; // živá pozice nepřijde → čte se
    const ack = await t.broker.placeBracket(bracket(t, 'cl'));
    await flush();
    t.server.fill(ack.entryBrokerOrderId, 7000);
    await flush();
    t.server.positions.set('ACC1|ESZ6', 0); // snímek pozic je pozadu
    const leg = t.legsOf(ack.entryBrokerOrderId)[0];
    expect(await thrown(t.broker.cancelOrder(t.account(), leg.basketId))).toBeInstanceOf(BrokerRequestNotSentError);
    expect(t.sent(316)).toBe(0);
    t.broker.stop();
  });

  it('neplatný dopočet + pozice nejdou číst: kontrola se nezacyklí a ohlásí, že ochranu nejde ověřit', async () => {
    const t = await setup();
    t.server.controls.legsNeverAppear = true;
    const ack = await t.broker.placeBracket(bracket(t, 'cyc'));
    await flush();
    // vstup se vyplní za výpadku, nohy nevzniknou, snímek pozic je pozadu (0) → dopočet neplatí
    t.server.sockets.filter((socket) => socket.readyState === 1 && socket.infra === 2)[0].drop();
    t.server.controls.muteLivePositions = true;
    t.server.fill(ack.entryBrokerOrderId, 7000);
    t.server.positions.set('ACC1|ESZ6', 0);
    // jakmile je adaptér připojený, čtení pozic začne selhávat (výchozí stav ještě projde)
    for (let i = 0; i < 100 && t.broker.isConnected(); i += 1) await sleep(1); // počkat na odpojení
    for (let i = 0; i < 800 && !t.broker.isConnected(); i += 1) await sleep(1);
    expect(t.broker.isConnected()).toBe(true);
    t.server.controls.pnlSnapshotFails = true;
    const readsBefore = t.sent(320);
    await sleep(1_500);
    expect(t.incidents.some((i) => i.kind === 'bracket-legs-missing' && /nejde ověřit/.test(i.message))).toBe(true);
    // omezený počet pokusů (3 rychlé + nejvýš 40 pomalých), žádná nekonečná smyčka
    await sleep(600);
    const readsAfterCap = t.sent(320);
    await sleep(300);
    expect(t.sent(320)).toBe(readsAfterCap);
    expect(readsAfterCap - readsBefore).toBeLessThan(60);
    t.broker.stop();
  });

  it('stabilní čtení dopočet pozice znovu ukotví: po obnově spojení zase funguje rychlá cesta', async () => {
    const t = await setup();
    const entry = await openProtected(t, 'anc');
    t.server.sockets.filter((socket) => socket.readyState === 1 && socket.infra === 2)[0].drop();
    for (const leg of t.legsOf(entry)) leg.status = 'cancelled';
    t.server.positions.set('ACC1|ESZ6', 0);
    for (let i = 0; i < 80 && !t.broker.isConnected(); i += 1) await sleep(10);
    await sleep(200); // rozpor ve výchozím stavu → dopočet neplatí → druhé čtení ho ukotví na 0
    await openProtected(t, 'anc2');
    const reads = t.sent(320);
    expect((await flatten(t, 'fanc')).status).toBe('submitted');
    expect(t.sent(320)).toBe(reads);
    t.broker.stop();
  });

  it('přijaté zavření neuvolní kontrakt, dokud ho nepotvrdí stav: druhé volání hned po prvním nic neodešle', async () => {
    const t = await setup({ config: { exitSettleMs: 400 } });
    await openProtected(t, 'd1');
    // server zavření přijme, ale vyplní ho až za chvíli (odpověď ≠ zavřeno)
    t.server.controls.delayExitFill = true;
    expect((await flatten(t, 'fd1')).status).toBe('submitted');
    expect((await flatten(t, 'fd2')).status).toBe('indeterminate');
    expect(t.sent(3504)).toBe(1);
    const order = { tag: 'blk', accountId: t.account(), symbol: 'ESZ6', side: 'Buy' as const, quantity: 1, orderType: 'Limit' as const, limitPrice: 6900 };
    expect(await thrown(t.broker.placeOrder(order))).toBeInstanceOf(BrokerRequestNotSentError);
    expect(t.store.saved()?.flattens.find((f) => f.tag === 'fd1')?.phase).toBe('exit-sent');
    // zavírací příkaz se vyplní → pozice 0 → kontrakt se uvolní
    t.server.releaseExit();
    await sleep(60);
    expect(t.net()).toBe(0);
    await t.broker.placeOrder(order);
    expect(t.store.saved()?.flattens.find((f) => f.tag === 'fd1')?.phase).toBe('done');
    t.broker.stop();
  });

  it('kontrola po zavření proběhne i při nejistém výsledku', async () => {
    const t = await setup({ config: { requestTimeoutMs: 2_000 } });
    await openProtected(t, 'pc');
    t.server.controls.cancelStuck = true;
    t.server.controls.exitPosition = 'ignore';
    expect((await flatten(t, 'fpc')).status).toBe('indeterminate');
    await sleep(120);
    expect(t.incidents.some((i) => i.kind === 'flatten-orders-remain' && /dál pracují/.test(i.message))).toBe(true);
    t.broker.stop();
  });

  it('záznam fáze nejde uložit: brzda pokračuje, ale hlásí, že operace není chráněná proti opakování', async () => {
    const inner = memoryProtectionStore();
    let broken = false;
    const store = { load: () => inner.load(), saved: () => inner.saved(), save: async (state: ProtectionState) => { if (broken) throw new Error('disk'); await inner.save(state); } };
    const t = await setup({ store });
    await openProtected(t, 'ns');
    broken = true;
    expect((await flatten(t, 'fns')).status).toBe('submitted');
    expect(t.incidents.some((i) => i.kind === 'attention' && /není uložená/.test(i.message))).toBe(true);
    expect(t.net()).toBe(0);
    t.broker.stop();
  });
});

describe('zavírání pozice', () => {
  it('šťastná cesta: zrušit nohy → zavřít; jedno zavření, nic nepracuje, žádný šum z CANCELLATION_FAILED', async () => {
    const t = await setup();
    await openProtected(t);
    const result = await flatten(t, 'f1');
    expect(result).toEqual({ status: 'submitted' });
    await sleep(120);
    expect(t.sent(3504)).toBe(1);
    expect(t.net()).toBe(0);
    expect(t.working()).toEqual([]);
    expect(t.kinds()).toEqual([]);
    expect(t.store.saved()?.flattens.find((f) => f.tag === 'f1')?.phase).toBe('done');
    t.broker.stop();
  });

  it('flat účet bez příkazů → already-flat, nic se neposílá', async () => {
    const t = await setup();
    expect(await flatten(t, 'f0')).toEqual({ status: 'already-flat' });
    expect(t.sent(316) + t.sent(3504)).toBe(0);
    t.broker.stop();
  });

  it('pracuje jen nevyplněný vstup: zruší se, pozice 0 → already-flat a žádné zavření', async () => {
    const t = await setup();
    await t.broker.placeBracket(bracket(t, 'rest'));
    await flush();
    expect(await flatten(t, 'f2')).toEqual({ status: 'already-flat' });
    expect(t.sent(3504)).toBe(0);
    expect(t.working()).toEqual([]);
    t.broker.stop();
  });

  it('zrušení nejde potvrdit → zavření se přesto pošle (brzda) a vzniknou incidenty', async () => {
    const t = await setup();
    await openProtected(t);
    t.server.controls.cancelStuck = true;
    expect(await flatten(t, 'f3')).toEqual({ status: 'submitted' });
    await sleep(150);
    expect(t.sent(3504)).toBe(1);
    expect(t.net()).toBe(0);
    expect(t.kinds()).toContain('flatten-cancel-unconfirmed');
    expect(t.kinds()).toContain('flatten-orders-remain');
    t.broker.stop();
  });

  it('čtení příkazů selže → zavření se přesto pošle; známé příkazy z knihy se zruší', async () => {
    const t = await setup();
    await openProtected(t);
    t.server.controls.ignoreShowOrders = true;
    expect(await flatten(t, 'f4')).toEqual({ status: 'submitted' });
    expect(t.sent(3504)).toBe(1);
    expect(t.net()).toBe(0);
    expect(t.working()).toEqual([]);
    t.broker.stop();
  });

  it('odpověď na zavření nepřijde → indeterminate; stejná značka podruhé nic neodešle', async () => {
    const t = await setup();
    await openProtected(t);
    t.server.controls.exitPosition = 'ignore';
    // fáze musí být na disku DŘÍV, než požadavek odejde (pád procesu hned po odeslání)
    let phaseAtSend: string | undefined;
    t.server.hooks.onRequest = (templateId) => {
      if (templateId === 3504) phaseAtSend = t.store.saved()?.flattens.find((f) => f.tag === 'f5')?.phase;
    };
    const first = await flatten(t, 'f5');
    expect(phaseAtSend).toBe('exit-sent');
    expect(first.status).toBe('indeterminate');
    expect(t.store.saved()?.flattens.find((f) => f.tag === 'f5')?.phase).toBe('exit-sent');
    t.server.controls.exitPosition = 'ok';
    const again = await flatten(t, 'f5');
    expect(again.status).toBe('indeterminate');
    expect(t.sent(3504)).toBe(1);
    t.broker.stop();
  });

  it('Rithmic zavření odmítne → rejected, bez textu serveru', async () => {
    const t = await setup();
    await openProtected(t);
    t.server.controls.exitPosition = 'position rejected by risk';
    const result = await flatten(t, 'f6');
    expect(result.status).toBe('rejected');
    expect(JSON.stringify(result)).not.toMatch(/risk/);
    t.broker.stop();
  });

  it('druhé volání během běhu se připojí; nový příkaz i změna na kontraktu se po dobu zavírání neodešlou', async () => {
    const t = await setup();
    await openProtected(t);
    const before = t.server.newOrderFrames();
    const a = flatten(t, 'f7');
    const b = flatten(t, 'f7-jiny');
    expect(await thrown(t.broker.placeOrder({ tag: 'during', accountId: t.account(), symbol: 'ESZ6', side: 'Buy', quantity: 1, orderType: 'Limit', limitPrice: 6900 }))).toBeInstanceOf(BrokerRequestNotSentError);
    expect(await thrown(t.broker.placeBracket(bracket(t, 'during-b')))).toBeInstanceOf(BrokerRequestNotSentError);
    expect(await a).toEqual({ status: 'submitted' });
    expect(await b).toEqual({ status: 'submitted' });
    expect(t.sent(3504)).toBe(1);
    expect(t.server.newOrderFrames()).toBe(before);
    // po skončení už příkazy procházejí
    await t.broker.placeOrder({ tag: 'after', accountId: t.account(), symbol: 'ESZ6', side: 'Buy', quantity: 1, orderType: 'Limit', limitPrice: 6900 });
    t.broker.stop();
  });

  it('vstup se vyplní během rušení: nohy vzniklé pod rukama se zruší ve druhém kole, pak se zavře', async () => {
    const t = await setup();
    const ack = await t.broker.placeBracket(bracket(t, 'race'));
    await flush();
    let fired = false;
    t.server.hooks.onRequest = (templateId, fields) => {
      if (templateId !== 316 || fired || String(fields.basket_id) !== ack.entryBrokerOrderId) return;
      fired = true;
      t.server.fill(ack.entryBrokerOrderId, 7000); // zrušení dorazí po vyplnění
    };
    expect(await flatten(t, 'f8')).toEqual({ status: 'submitted' });
    await sleep(120);
    expect(fired).toBe(true);
    expect(t.sent(3504)).toBe(1);
    expect(t.net()).toBe(0);
    expect(t.working()).toEqual([]);
    expect(t.kinds().filter((k) => k.startsWith('flatten-'))).toEqual([]);
    t.broker.stop();
  });

  it('noha se vyplní během rušení (pozice už je 0) → nic se nezavírá a netvrdí se „odesláno"', async () => {
    const t = await setup();
    const entry = await openProtected(t);
    const target = t.legsOf(entry).find((o) => o.priceType === 1)!;
    let fired = false;
    t.server.hooks.onRequest = (templateId) => {
      if (templateId !== 316 || fired) return;
      fired = true;
      t.server.fill(target.basketId, 7020);
    };
    const result = await flatten(t, 'f9');
    expect(result.status).toBe('already-flat');
    expect(t.sent(3504)).toBe(0);
    expect(t.net()).toBe(0);
    t.broker.stop();
  });

  it('pád spojení během zavírání → indeterminate nebo výjimka, zavření se nepošle dvakrát', async () => {
    const t = await setup({ config: { reconnectMinMs: 5_000 } });
    await openProtected(t);
    t.server.hooks.onRequest = (templateId, _fields, socket) => {
      if (templateId === 3504) socket.drop();
    };
    const result = await flatten(t, 'f10');
    expect(result.status).toBe('indeterminate');
    expect(t.sent(3504)).toBe(1);
    t.broker.stop();
  });

  it('restart uprostřed zavírání: incident flatten-interrupted a tatáž značka se nepošle znovu', async () => {
    const first = await setup();
    await openProtected(first);
    first.server.controls.exitPosition = 'ignore';
    await flatten(first, 'f11');
    first.broker.stop();
    first.server.controls.exitPosition = 'ok';
    // nový proces: tentýž soubor se záznamem (fáze exit-sent)
    const second = await setup({ server: first.server, registryStore: first.registryStore, store: memoryProtectionStore(first.store.saved()) });
    expect(second.kinds()).toContain('flatten-interrupted');
    const before = second.sent(3504);
    const result = await flatten(second, 'f11');
    expect(result.status).toBe('indeterminate');
    expect(second.sent(3504)).toBe(before);
    second.broker.stop();
  });
});

describe('záznam ochrany: záměrné uvolnění jediné nohy (výměna za pár)', () => {
  const ACC = 1;
  function build(leg: { status: BrokerOrder['status']; filled?: number }) {
    let clock = 1_000;
    const protection = new RithmicProtection(memoryProtectionStore(), () => clock);
    protection.addBracket({ tag: 't', accountId: ACC, symbol: 'ESZ6', side: 'Buy', quantity: 1, stopTicks: 40, entryId: 'E', createdAt: 1 });
    const orders = new Map<string, BrokerOrder>();
    const order = (id: string, status: BrokerOrder['status'], filled: number, extra: Partial<BrokerOrder> = {}): BrokerOrder => ({
      brokerOrderId: id, accountId: ACC, symbol: 'ESZ6', side: 'Sell', orderType: 'Unsupported', quantity: 1, filledQuantity: filled, status, sourceVersion: '', ...extra,
    } as BrokerOrder);
    orders.set('E', order('E', 'filled', 1));
    protection.observe(ACC, { basketId: 'S', originalBasketId: 'E', priceType: 'STOP_MARKET', bracketType: 'STOP_ONLY_STATIC', userTag: '' } as never);
    orders.set('S', order('S', leg.status, leg.filled ?? 0, { stopPrice: 6980 }));
    const orderOf = (id: string) => orders.get(id);
    return { protection, set: (status: BrokerOrder['status'], filled = 0) => orders.set('S', order('S', status, filled, { stopPrice: 6980 })), tick: (ms: number) => { clock += ms; }, state: () => protection.bracketState(ACC, 'E', orderOf, 1) };
  }

  it('začátek jen jednou; běžící zmenšení nebo uzavřený záznam ho nepustí; starý záměr už neblokuje', () => {
    const t = build({ status: 'working' });
    expect(t.protection.beginRelease(ACC, 'E')).toBe(true);
    expect(t.protection.beginRelease(ACC, 'E')).toBe(false);
    expect(t.protection.releaseEndsIn(ACC, 'E')).toBeGreaterThan(0);
    t.tick(11_000);
    expect(t.protection.releaseEndsIn(ACC, 'E')).toBeNull();
    expect(t.protection.beginRelease(ACC, 'E')).toBe(true);
    t.protection.endRelease(ACC, 'E', true);
    expect(t.protection.beginRelease(ACC, 'E')).toBe(false);
    expect(t.protection.beginRelease(ACC, 'neznámý')).toBe(false);
  });

  it('víc noh: každá další noha prodlouží toleranci uvolnění (Codex P2 k PR 77)', () => {
    const t = build({ status: 'working' });
    t.protection.beginRelease(ACC, 'E');
    t.tick(9_000);
    t.protection.touchRelease(ACC, 'E');
    t.tick(9_000);
    expect(t.protection.releaseEndsIn(ACC, 'E')).toBeGreaterThan(0);
    // Bez běžícího uvolnění nic nezaloží.
    t.protection.endRelease(ACC, 'E', false);
    t.protection.touchRelease(ACC, 'E');
    expect(t.protection.releaseEndsIn(ACC, 'E')).toBeNull();
  });

  it('během tolerance se zrušená noha nehlásí; po ní se záznam uzavře (noha zrušená bez plnění)', () => {
    const t = build({ status: 'working' });
    t.protection.beginRelease(ACC, 'E');
    t.set('canceled');
    expect(t.state()).toEqual({ state: 'protected', detail: '' });
    t.tick(11_000);
    expect(t.state()).toMatchObject({ state: 'done', latch: true });
  });

  it('po toleranci noha pracuje dál → chráněno; noha vyplněná → běžný konec, ne uvolnění', () => {
    const working = build({ status: 'working' });
    working.protection.beginRelease(ACC, 'E');
    working.tick(11_000);
    expect(working.state()).toEqual({ state: 'protected', detail: '' });
    const filled = build({ status: 'working' });
    filled.protection.beginRelease(ACC, 'E');
    filled.set('filled', 1);
    filled.tick(11_000);
    expect(filled.state().state).toBe('done');
  });

  it('starý záměr s pracující nohou se smaže: pozdější zrušení nohy z jiného důvodu se hlásí, neuzavírá tiše', () => {
    const t = build({ status: 'working' });
    t.protection.beginRelease(ACC, 'E');
    t.tick(11_000);
    expect(t.state().state).toBe('protected');
    expect(t.protection.bracketByEntry(ACC, 'E')!.releasing).toBeUndefined();
    t.set('canceled');
    t.tick(60_000);
    expect(t.state().state).toBe('unprotected');
    expect(t.protection.bracketByEntry(ACC, 'E')!.closedAt).toBeUndefined();
  });

  it('bez záměru je zrušená noha u otevřené pozice dál „bez ochrany“', () => {
    const t = build({ status: 'canceled' });
    expect(t.state().state).toBe('unprotected');
  });

  it('uvolněný záznam se uzavře a už se neotevírá; neúspěch záměr jen smaže', () => {
    const t = build({ status: 'working' });
    t.protection.beginRelease(ACC, 'E');
    t.protection.endRelease(ACC, 'E', false);
    expect(t.protection.bracketByEntry(ACC, 'E')).toMatchObject({ entryId: 'E' });
    expect(t.protection.bracketByEntry(ACC, 'E')!.closedAt).toBeUndefined();
    expect(t.protection.beginRelease(ACC, 'E')).toBe(true);
    t.set('canceled');
    t.protection.endRelease(ACC, 'E', true);
    expect(t.protection.bracketByEntry(ACC, 'E')!.closedAt).toBeDefined();
    expect(t.protection.reopenBracket(ACC, 'E')).toBe(false);
    expect(t.state().state).toBe('done');
  });

  it('pozdě potvrzené uvolnění uzavřené hlídačem se také neotevírá', () => {
    const t = build({ status: 'working' });
    t.protection.beginRelease(ACC, 'E');
    t.set('canceled');
    t.tick(11_000);
    t.protection.closeBracket(ACC, 'E');
    expect(t.protection.reopenBracket(ACC, 'E')).toBe(false);
    expect(t.protection.releaseEndsIn(ACC, 'E')).toBeNull();
  });
});
