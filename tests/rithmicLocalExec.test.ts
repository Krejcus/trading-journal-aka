/**
 * Místní služba nad Rithmic adaptérem: validace příkazů z appky (nic se tiše nedomýšlí ani
 * nezaokrouhluje), stropy, idempotence přes restart, zastavení po kritickém incidentu.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  RithmicAccountRegistry,
  type RithmicAccountRegistryEntry,
  type RithmicAccountRegistryStore,
} from '../services/rithmic/rithmicAccountRegistry';
import { commandStatus } from '../services/rithmic/rithmicCommandStatus';
import { createRithmicBroker } from '../services/rithmic/rithmicBroker';
import { orderRefusalText, parseModifyRefusal } from '../services/rithmic/rithmicBrokerMapping';
import { LocalExec, type LocalExecCommand, type LocalExecConfig, type ServerPriceUse } from '../services/rithmic/localExec';
import { memoryProtectionStore, type ProtectionStore } from '../services/rithmic/rithmicProtection';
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

async function setup(options: { server?: Server; registryStore?: RithmicAccountRegistryStore; config?: Partial<LocalExecConfig>; price?: number | null; protectionStore?: ProtectionStore; liveEnvironment?: boolean } = {}) {
  const server = options.server ?? createFakeRithmicServer();
  const registryStore = options.registryStore ?? memoryRegistryStore();
  const registry = new RithmicAccountRegistry(registryStore);
  await registry.load();
  let exec: LocalExec | null = null;
  const broker = createRithmicBroker({
    url: 'wss://fake', credentials, socketFactory: server.socketFactory, registry, protectionStore: options.protectionStore ?? memoryProtectionStore(),
    onIncident: (incident) => exec?.onIncident(incident),
    requestTimeoutMs: 150, confirmWaitMs: 60, fillWaitMs: 60, reconnectMinMs: 20, reconnectMaxMs: 40,
    legsWaitMs: 25, exitSettleMs: 100, flattenStepMs: 120, flattenCancelWaitMs: 80, flattenPostCheckMs: 40,
  });
  let price: number | null = options.price === undefined ? 7000 : options.price;
  exec = new LocalExec({
    // `liveEnvironment`: stejný adaptér, jen se hlásí jako skutečné prostředí (zkouška pojistek skutečného účtu).
    broker: options.liveEnvironment ? new Proxy(broker, { get: (target, key) => (key === 'environment' ? 'live' : Reflect.get(target, key)) }) : broker,
    symbols: { ESZ6: { tickSize: 0.25 } }, maxQuantity: 2, maxPosition: 2, systemName: 'Rithmic Test', allowedSystems: ['Rithmic Test'], multiPairSwap: true, entrySplit: true,
    serverPrice: () => price, serverQuote: () => (price === null ? null : { bid: price, ask: price + 0.25 }), ...options.config,
  });
  exec.attach();
  await broker.start();
  const run = (command: unknown) => exec!.execute(command as LocalExecCommand);
  const frames = () => server.newOrderFrames();
  return { server, broker, exec, run, frames, registryStore, setPrice: (next: number | null) => { price = next; } };
}

const entry = (extra: Record<string, unknown> = {}) => ({ op: 'entry', clientId: `c${Math.random().toString(36).slice(2, 10)}`, symbol: 'ESZ6', side: 'Buy', quantity: 1, orderType: 'Limit', limitPrice: 6990, stopPrice: 6980, targetPrice: 7010, ...extra });

it('ukončení: nepotvrzený incident z minulého běhu sám o sobě není riziko účtu; jiná blokace ano', async () => {
  const t = await setup();
  try {
    t.exec!.onIncident({ kind: 'previous-run-unsafe', message: 'předchozí běh spadl [běh a:crash]', at: Date.now() });
    expect(t.exec!.canRestart('ESZ6')).toBe(false); // předání (údržba) dál vyžaduje potvrzení
    expect(t.exec!.canRestart('ESZ6', { ignoreBlockedKind: 'previous-run-unsafe' })).toBe(true);
    t.exec!.onIncident({ kind: 'bracket-legs-missing', message: 'chybí SL', at: Date.now() });
    expect(t.exec!.canRestart('ESZ6', { ignoreBlockedKind: 'previous-run-unsafe' })).toBe(false);
  } finally { t.broker.stop(); }
});

it('lepivá blokace (incident z minula): obecné potvrzení ji ve stejném kroku vrátí; uvolní ji jen holdBlock(null)', async () => {
  const t = await setup();
  try {
    t.exec!.onIncident({ kind: 'flatten-interrupted', message: 'zavírání přerušeno', at: Date.now() });
    t.exec!.holdBlock({ kind: 'previous-run-unsafe', message: '[běh a:crash] předchozí běh spadl', at: Date.now() });
    expect(t.exec!.state().blocked).toMatch(/^flatten-interrupted:/); // nepřepíše blokaci startu
    expect((await t.exec!.execute({ op: 'ack' })).ok).toBe(true);
    expect(t.exec!.state().blocked).toBe('previous-run-unsafe: [běh a:crash] předchozí běh spadl');
    const entry = await t.exec!.execute({ op: 'entry', symbol: 'ESZ6', side: 'Buy', orderType: 'Market', quantity: 1 } as never);
    expect(entry.ok).toBe(false);
    await t.exec!.execute({ op: 'ack' });
    expect(t.exec!.state().blocked).toMatch(/^previous-run-unsafe:/); // samo potvrzení ji nesmaže
    t.exec!.holdBlock(null);
    await t.exec!.execute({ op: 'ack' });
    expect(t.exec!.state().blocked).toBeNull();
  } finally { t.broker.stop(); }
});

it('identita výskytu blokace se mění s každým výskytem (i stejného textu) a nese identitu procesu', async () => {
  const t = await setup();
  try {
    const id0 = t.exec!.state().blockedId!;
    t.exec!.onIncident({ kind: 'bracket-legs-missing', message: 'chybí SL', at: Date.now() });
    const id1 = t.exec!.state().blockedId!;
    expect(id1).not.toBe(id0);
    expect(id1.split(':')[0]).toBe(id0.split(':')[0]); // stejný proces
    await t.exec!.execute({ op: 'ack' });
    t.exec!.onIncident({ kind: 'bracket-legs-missing', message: 'chybí SL', at: Date.now() });
    expect(t.exec!.state().blocked).toBe('bracket-legs-missing: chybí SL');
    expect(t.exec!.state().blockedId).not.toBe(id1);
  } finally { t.broker.stop(); }
});

it('údržba: vyžaduje flat potvrzené exekucemi i pozicí a odmítá pracující vstup', async () => {
  const t = await setup();
  try {
    expect(t.exec!.canRestart('ESZ6')).toBe(true);
    const net = vi.spyOn(t.broker, 'executionNet').mockReturnValueOnce(null).mockReturnValueOnce(1);
    expect(t.exec!.canRestart('ESZ6')).toBe(false);
    expect(t.exec!.canRestart('ESZ6')).toBe(false);
    net.mockRestore();
    vi.spyOn(t.broker, 'hasPendingWrites').mockReturnValueOnce(true);
    expect(t.exec!.canRestart('ESZ6')).toBe(false);
    expect((await t.run(entry())).ok).toBe(true);
    expect(t.exec!.canRestart('ESZ6')).toBe(false);
  } finally { t.broker.stop(); }
});

describe('místní služba: opakované přikoupení (víc než dvě části) a přikoupení do pozice bez SL/TP', () => {
  const fillOf = async (t: Awaited<ReturnType<typeof setup>>, reply: unknown, price: number) => {
    await flush();
    t.server.fill((reply as { result: { orderId: string } }).result.orderId, price);
    await sleep(170);
  };
  const protectedAdd = (extra: Record<string, unknown> = {}) => entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: 6980, targetPrice: 7030, ...extra });
  async function parts(count: number, config: Record<string, unknown> = {}) {
    const t = await setup({ config: { positionSettleMs: 20, reduceConfirmMs: 300, maxQuantity: 10, maxPosition: 10, ...config } });
    await fillOf(t, await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 })), 6990);
    for (let i = 1; i < count; i += 1) {
      const added = await t.run(protectedAdd());
      expect(added).toMatchObject({ ok: true });
      await fillOf(t, added, 7000);
    }
    return t;
  }
  const working = (t: Awaited<ReturnType<typeof setup>>, role: string) => t.exec.state().orders.filter((o) => o.role === role && o.status === 'working');

  it('pozice jen se SL ze vstupu (bez TP): přikoupení se stejným SL a bez TP projde; s TP nebo jiným SL ne (10. 12. 2026)', async () => {
    const t = await setup({ config: { positionSettleMs: 20, reduceConfirmMs: 300, maxQuantity: 10, maxPosition: 10, maxProtectedParts: 6 } });
    await fillOf(t, await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: undefined })), 6990);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 1 })]);
    expect(working(t, 'stop')).toHaveLength(1);
    expect(working(t, 'target')).toHaveLength(0);
    const frames = t.frames();
    expect(await t.run(protectedAdd())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/žádný TP/) });
    expect(await t.run(protectedAdd({ stopPrice: 6975, targetPrice: undefined }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/SL pozice/) });
    expect(t.frames()).toBe(frames);
    const added = await t.run(protectedAdd({ targetPrice: undefined }));
    expect(added).toMatchObject({ ok: true });
    await fillOf(t, added, 7000);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 2 })]);
    expect(working(t, 'stop').map((o) => o.quantity).reduce((a, b) => a + b, 0)).toBe(2);
    expect(working(t, 'target')).toHaveLength(0);
    // Třetí část jde taky; posun SL pak přepíše všechny nohy.
    const third = await t.run(protectedAdd({ targetPrice: undefined }));
    expect(third).toMatchObject({ ok: true });
    await fillOf(t, third, 7000);
    const stops = working(t, 'stop');
    expect(await t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6985, expect: stops.map((o) => ({ orderId: o.orderId, price: o.price })) })).toMatchObject({ ok: true });
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it('výchozí strop jsou dvě části: třetí přikoupení služba odmítne a nic neodešle', async () => {
    const t = await parts(2);
    expect(t.exec.state().maxParts).toBe(2);
    const frames = t.frames();
    expect(await t.run(protectedAdd())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/strop 2/) });
    expect(t.frames()).toBe(frames);
    t.broker.stop();
  });

  it('se zvýšeným stropem jdou čtyři části; každá má vlastní SL i TP na své množství; pátou strop 4 nepustí', async () => {
    const t = await parts(4, { maxProtectedParts: 4 });
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 4 })]);
    expect(working(t, 'stop')).toHaveLength(4);
    expect(working(t, 'target')).toHaveLength(4);
    expect(working(t, 'stop').every((o) => o.quantity === 1 && o.price === 6980)).toBe(true);
    const frames = t.frames();
    expect(await t.run(protectedAdd())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/strop 4/) });
    expect(t.frames()).toBe(frames);
    t.broker.stop();
  });

  it('posun SL u čtyř částí přepíše všechny čtyři nohy na novou cenu; zavření části pak nechá tři chráněné', async () => {
    const t = await parts(4, { maxProtectedParts: 6 });
    const stops = working(t, 'stop');
    const moved = await t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6985, expect: stops.map((o) => ({ orderId: o.orderId, price: o.price })) });
    expect(moved).toMatchObject({ ok: true, result: { unchanged: 0 } });
    expect((moved as { result: { moved: string[] } }).result.moved).toHaveLength(4);
    await sleep(60);
    expect(working(t, 'stop').map((o) => o.price)).toEqual([6985, 6985, 6985, 6985]);
    expect(t.exec.state().blocked).toBeNull();
    // Zavření jedné části: zbudou tři, každá se svou ochranou.
    const targets = working(t, 'target');
    const pending = t.run({ op: 'reduce', clientId: 'many1', symbol: 'ESZ6' });
    await sleep(60);
    // Právě jeden TP jde za trh (7000 − 8 ticků = 6998) a vyplní se; ostatní tři zůstávají.
    const through = targets.map((o) => t.server.orders.get(o.orderId)!).filter((o) => o.price === 6998);
    expect(through).toHaveLength(1);
    t.server.fill(through[0].basketId, 6999.75);
    expect(await pending).toMatchObject({ ok: true, result: { quantity: 1 } });
    await sleep(200);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 3 })]);
    expect(working(t, 'stop')).toHaveLength(3);
    expect(working(t, 'target')).toHaveLength(3);
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it('částečné zavření, jehož výstup se do lhůty nevyplní: karta s Potvrdit incident (správa SL/TP nestojí bez tlačítka)', async () => {
    const t = await parts(2, { maxProtectedParts: 6, reduceConfirmMs: 150 });
    const reduced = await t.run({ op: 'reduce', clientId: 'nofill', symbol: 'ESZ6' });
    expect(reduced).toMatchObject({ ok: false, sent: 'unknown' });
    expect(t.exec.state().blocked).toMatch(/^reduce-uncertain: /);
    expect(t.exec.state().incidents.at(-1)?.kind).toBe('reduce-uncertain');
    t.broker.stop();
  });

  it('když posun SL selže uprostřed, služba se zastaví s incidentem a zbylé nohy nechá být (nic neopakuje)', async () => {
    const t = await parts(3, { maxProtectedParts: 6, moveConfirmMs: 150 });
    const stops = working(t, 'stop');
    // Druhá noha se u brokera nezmění: potvrzení stavem nepřijde.
    let modifies = 0;
    const original = t.broker.modifyOrder.bind(t.broker);
    t.broker.modifyOrder = (async (...args: Parameters<typeof original>) => { modifies += 1; if (modifies === 2) return undefined; return original(...args); }) as typeof original;
    const moved = await t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6985, expect: stops.map((o) => ({ orderId: o.orderId, price: o.price })) });
    expect(moved).toMatchObject({ ok: false, sent: 'unknown' });
    expect(modifies).toBe(2); // třetí noha už neodešla
    expect(t.exec.state().blocked).toMatch(/move-legs-uncertain/);
    expect(working(t, 'stop').map((o) => o.price).sort()).toEqual([6980, 6980, 6985]);
    // Dokud obsluha nepotvrdí, další přikoupení ani posun nejdou.
    expect(await t.run(protectedAdd())).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });

  it('noha, kterou trh během posunu spustí (vyplní), není nejistota: posun skončí ok bez blokace (9. 12. 2026, TEST013)', async () => {
    const t = await parts(3, { maxProtectedParts: 6, moveConfirmMs: 150 });
    const stops = working(t, 'stop');
    // Druhá noha se místo změny vyplní (Rithmic: „Modification rejected … Order is complete“).
    let modifies = 0;
    const original = t.broker.modifyOrder.bind(t.broker);
    t.broker.modifyOrder = (async (...args: Parameters<typeof original>) => {
      modifies += 1;
      if (modifies === 2) { t.server.fill(t.server.orders.get(stops[1].orderId)!.basketId, 6980); return undefined; }
      return original(...args);
    }) as typeof original;
    const moved = await t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6985, expect: stops.map((o) => ({ orderId: o.orderId, price: o.price })) });
    expect(moved).toMatchObject({ ok: true, result: { triggered: [stops[1].orderId] } });
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it('broker posun první nohy doloženě odmítne (NOT_MODIFIED, trh za novou cenou) → známé odmítnutí bez blokace (11. 12. 2026)', async () => {
    const t = await parts(3, { maxProtectedParts: 6, moveConfirmMs: 900 });
    const stops = working(t, 'stop');
    let modifies = 0;
    const original = t.broker.modifyOrder.bind(t.broker);
    t.broker.modifyOrder = (async (_account: number, orderId: string) => {
      modifies += 1;
      setTimeout(() => t.exec.onIncident({ kind: 'attention', at: Date.now(), accountId: t.exec.ownAccountId()!, message: `NOT_MODIFIED u příkazu ${orderId}: sell order stop price must be below trade price` }), 10);
      return undefined;
    }) as typeof original;
    const moved = await t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6985, expect: stops.map((o) => ({ orderId: o.orderId, price: o.price })) });
    expect(moved).toMatchObject({ ok: false, sent: false, brokerRejected: true, error: expect.stringMatching(/broker posun odmítl \(sell order stop price must be below trade price\)/) });
    expect(modifies).toBe(1);
    expect(t.exec.state().blocked).toBeNull();
    expect(working(t, 'stop').map((o) => o.price)).toEqual([6980, 6980, 6980]);
    t.broker.stop();
  });

  it('odmítnutí bez účtu nebo jiného účtu se nepočítá → posun zůstává nejistý', async () => {
    for (const accountId of [undefined, 999_999]) {
      const t = await parts(2, { maxProtectedParts: 6, moveConfirmMs: 900 });
      const stops = working(t, 'stop');
      const original = t.broker.modifyOrder.bind(t.broker);
      t.broker.modifyOrder = (async (_account: number, orderId: string) => {
        setTimeout(() => t.exec.onIncident({ kind: 'attention', at: Date.now(), ...(accountId !== undefined ? { accountId } : {}), message: `NOT_MODIFIED u příkazu ${orderId}: x` }), 10);
        return undefined;
      }) as typeof original;
      const moved = await t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6985, expect: stops.map((o) => ({ orderId: o.orderId, price: o.price })) });
      expect(moved).toMatchObject({ ok: false, sent: 'unknown' });
      t.broker.stop();
    }
  });

  it('odmítnutí, po kterém do lhůty přijde nová cena (opožděné odmítnutí staršího požadavku) → posun ok', async () => {
    const t = await parts(1, { maxProtectedParts: 6, moveConfirmMs: 1200 });
    const stops = working(t, 'stop');
    const original = t.broker.modifyOrder.bind(t.broker);
    t.broker.modifyOrder = (async (...args: Parameters<typeof original>) => {
      t.exec.onIncident({ kind: 'attention', at: Date.now(), accountId: t.exec.ownAccountId()!, message: `NOT_MODIFIED u příkazu ${args[1]}: stará změna` });
      await sleep(80);
      return original(...args);
    }) as typeof original;
    const moved = await t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6985, expect: stops.map((o) => ({ orderId: o.orderId, price: o.price })) });
    expect(moved).toMatchObject({ ok: true });
    t.broker.stop();
  });

  it('odmítnutí až u druhé nohy (první posunutá) zůstává nejistotou s blokací', async () => {
    const t = await parts(3, { maxProtectedParts: 6, moveConfirmMs: 900 });
    const stops = working(t, 'stop');
    let modifies = 0;
    const original = t.broker.modifyOrder.bind(t.broker);
    t.broker.modifyOrder = (async (...args: Parameters<typeof original>) => {
      modifies += 1;
      if (modifies === 2) { setTimeout(() => t.exec.onIncident({ kind: 'attention', at: Date.now(), accountId: t.exec.ownAccountId()!, message: `NOT_MODIFIED u příkazu ${args[1]}: sell order stop price must be below trade price` }), 10); return undefined; }
      return original(...args);
    }) as typeof original;
    const moved = await t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6985, expect: stops.map((o) => ({ orderId: o.orderId, price: o.price })) });
    expect(moved).toMatchObject({ ok: false, sent: 'unknown' });
    expect(t.exec.state().blocked).toMatch(/move-legs-uncertain/);
    t.broker.stop();
  });

  it('text odmítnutí změny: NOT_MODIFIED a MODIFICATION_FAILED se poznají, zrušení ne', () => {
    expect(parseModifyRefusal(orderRefusalText('NOT_MODIFIED', '319635605', 'buy order stop price must be above trade price'))).toEqual({ orderId: '319635605', reason: 'buy order stop price must be above trade price' });
    expect(parseModifyRefusal(orderRefusalText('MODIFICATION_FAILED', '7', null))).toEqual({ orderId: '7', reason: 'bez důvodu' });
    expect(parseModifyRefusal(orderRefusalText('NOT_CANCELLED', '7', 'x'))).toBeNull();
    expect(parseModifyRefusal(orderRefusalText('CANCELLATION_FAILED', '7', 'x'))).toBeNull();
  });

  it('přikoupení bez SL/TP je ve výchozím stavu vypnuté (skutečný účet): holá pozice zvětšit nejde a nic neodejde', async () => {
    const t = await setup({ config: { positionSettleMs: 20, maxQuantity: 10, maxPosition: 10 } });
    await fillOf(t, await t.run(entry({ stopPrice: undefined, targetPrice: undefined })), 6990);
    expect(t.exec.state().bareAdd).toBe(false);
    const frames = t.frames();
    expect(await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: undefined, targetPrice: undefined }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(protectedAdd())).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(frames);
    t.broker.stop();
  });

  it('během běžícího posunu SL/TP přikoupení neprojde (nová část by vznikla na staré ceně)', async () => {
    const t = await parts(3, { maxProtectedParts: 6, moveConfirmMs: 400 });
    const stops = working(t, 'stop');
    // První změna nohy u brokera „visí" 250 ms — posun mezitím běží.
    const original = t.broker.modifyOrder.bind(t.broker);
    let first = true;
    t.broker.modifyOrder = (async (...args: Parameters<typeof original>) => { if (first) { first = false; await sleep(250); } return original(...args); }) as typeof original;
    const moving = t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6985, expect: stops.map((o) => ({ orderId: o.orderId, price: o.price })) });
    await sleep(80);
    const frames = t.frames();
    expect(await t.run(protectedAdd())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/posun SL\/TP právě běží/) });
    expect(t.frames()).toBe(frames);
    expect(await moving).toMatchObject({ ok: true });
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it('posun existujících noh nezávisí na stropu nových částí (strop se po restartu snížil)', async () => {
    const t = await parts(3, { maxProtectedParts: 6 });
    (t.exec as unknown as { config: { maxProtectedParts: number } }).config.maxProtectedParts = 2;
    const stops = working(t, 'stop');
    expect(await t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6985, expect: stops.map((o) => ({ orderId: o.orderId, price: o.price })) })).toMatchObject({ ok: true });
    expect(await t.run(protectedAdd({ stopPrice: 6985 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/strop 2/) });
    t.broker.stop();
  });

  it('skluz při vyplnění posune SL/TP části o pár ticků — další přikoupení jde; větší rozdíl ho zastaví', async () => {
    const t = await setup({ config: { positionSettleMs: 20, maxQuantity: 10, maxPosition: 10, maxProtectedParts: 6 } });
    await fillOf(t, await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 })), 6990);
    // Přikoupení se vyplní o 2 ticky výš, než kde služba počítala vzdálenosti → jeho SL/TP leží o 2 ticky výš.
    await fillOf(t, await t.run(protectedAdd()), 7000.5);
    expect(working(t, 'stop').map((o) => o.price).sort()).toEqual([6980, 6980.5]);
    const third = await t.run(protectedAdd());
    expect(third).toMatchObject({ ok: true });
    // Třetí část skončí o 12 ticků vedle (víc než dovolený rozptyl 8) → čtvrté přikoupení čeká na srovnání posunem.
    await fillOf(t, third, 7003);
    expect(working(t, 'stop').map((o) => o.price).sort()).toEqual([6980, 6980.5, 6983]);
    const frames = t.frames();
    expect(await t.run(protectedAdd())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/srovnej posunem/) });
    expect(t.frames()).toBe(frames);
    // Posun všech SL na jednu cenu to srovná (TP mají dál rozptyl 12 ticků → nejdřív i ty).
    const align = async (role: 'stop' | 'target', price: number) => t.run({ op: 'move-legs', symbol: 'ESZ6', role, price, expect: working(t, role).map((o) => ({ orderId: o.orderId, price: o.price })) });
    expect(await align('stop', 6985)).toMatchObject({ ok: true });
    await sleep(60);
    expect(await align('target', 7035)).toMatchObject({ ok: true });
    await sleep(60);
    expect(await t.run(protectedAdd({ stopPrice: 6985, targetPrice: 7035 }))).toMatchObject({ ok: true });
    t.broker.stop();
  });

  it('restart služby se třemi částmi: všechny zůstanou „chráněno", posun i další přikoupení fungují', async () => {
    const protectionStore = memoryProtectionStore();
    const config = { positionSettleMs: 20, maxQuantity: 10, maxPosition: 10, maxProtectedParts: 6 };
    const t = await setup({ config, protectionStore });
    await fillOf(t, await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 })), 6990);
    for (let i = 0; i < 2; i += 1) await fillOf(t, await t.run(protectedAdd()), 7000);
    t.exec.detach();
    t.broker.stop();
    const after = await setup({ server: t.server, registryStore: t.registryStore, protectionStore, config });
    try {
      // Po restartu služba ochranu vyhodnotí „chráněno" až s první ŽIVOU zprávou o pozici (u Rithmicu chodí s P&L);
      // do té doby je stav „pozice není známá" a přikoupení ani dělení služba nepustí.
      await sleep(80);
      expect(after.exec.state().brackets.every((b) => b.state === 'unknown')).toBe(true);
      for (const socket of after.server.sockets.filter((s) => s.readyState === 1 && s.infra === 4)) socket.push(450, { account_id: 'ACC1', symbol: 'ESZ6', exchange: 'CME', net_quantity: 3 });
      await sleep(150);
      const state = after.exec.state();
      expect(state.positions).toEqual([expect.objectContaining({ netQuantity: 3 })]);
      expect(state.brackets.filter((b) => b.state === 'protected')).toHaveLength(3);
      expect(working(after, 'stop')).toHaveLength(3);
      expect(working(after, 'target')).toHaveLength(3);
      expect(state.blocked).toBeNull();
      const stops = working(after, 'stop');
      expect(await after.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6985, expect: stops.map((o) => ({ orderId: o.orderId, price: o.price })) })).toMatchObject({ ok: true });
      await sleep(60);
      expect(await after.run(protectedAdd({ stopPrice: 6985 }))).toMatchObject({ ok: true });
    } finally { after.exec.detach(); after.broker.stop(); }
  });

  it('brzda se čtyřmi částmi: zruší všech osm noh, zavře celou pozici a nic nezůstane viset', async () => {
    const t = await parts(4, { maxProtectedParts: 6 });
    expect(working(t, 'stop').length + working(t, 'target').length).toBe(8);
    expect(await t.run({ op: 'flatten', clientId: 'flat-many', symbol: 'ESZ6' })).toMatchObject({ ok: true });
    await sleep(700);
    const state = t.exec.state();
    expect(state.orders.filter((o) => o.status === 'working')).toHaveLength(0);
    expect([...t.server.orders.values()].filter((o) => o.status === 'open')).toHaveLength(0);
    expect(state.positions.filter((p) => p.netQuantity !== 0)).toHaveLength(0);
    expect(state.blocked).toBeNull();
    t.broker.stop();
  });

  it('pár SL+TP, který se do lhůty nepotvrdí stavem: karta s Potvrdit incident, po potvrzení jde ochranu zadat znovu', async () => {
    const t = await setup({ config: { positionSettleMs: 20, maxQuantity: 10, maxPosition: 10, bareAdd: true, moveConfirmMs: 120 } });
    await fillOf(t, await t.run(entry({ stopPrice: undefined, targetPrice: undefined })), 6990);
    const original = t.broker.placeExitPair.bind(t.broker);
    t.broker.placeExitPair = (async () => ({ stopOrderId: 'ghost-sl', targetOrderId: 'ghost-tp' })) as typeof original;
    const pair = await t.run({ op: 'protect-pair', clientId: 'ghost', symbol: 'ESZ6', stopPrice: 6980, targetPrice: 7010 });
    expect(pair).toMatchObject({ ok: false, sent: 'unknown' });
    expect(t.exec.state().blocked).toMatch(/^protect-pair-uncertain: pár SL\+TP není potvrzený/);
    t.broker.placeExitPair = original;
    expect(await t.run({ op: 'ack' })).toMatchObject({ ok: true });
    expect(await t.run({ op: 'protect-pair', clientId: 'again', symbol: 'ESZ6', stopPrice: 6980, targetPrice: 7010 })).toMatchObject({ ok: true, result: { paired: true } });
    t.broker.stop();
  });

  it('nejistý pár SL+TP za jinou nepotvrzenou blokací: starou nepřepíše, ukáže se po jejím potvrzení a SL/TP drží do svého', async () => {
    const t = await setup({ config: { positionSettleMs: 20, maxQuantity: 10, maxPosition: 10, bareAdd: true, moveConfirmMs: 120 } });
    await fillOf(t, await t.run(entry({ stopPrice: undefined, targetPrice: undefined })), 6990);
    t.exec.onIncident({ kind: 'flatten-interrupted', message: 'zavírání přerušeno', at: Date.now() });
    const original = t.broker.placeExitPair.bind(t.broker);
    t.broker.placeExitPair = (async () => ({ stopOrderId: 'ghost-sl', targetOrderId: 'ghost-tp' })) as typeof original;
    expect(await t.run({ op: 'protect-pair', clientId: 'ghost2', symbol: 'ESZ6', stopPrice: 6980, targetPrice: 7010 })).toMatchObject({ ok: false, sent: 'unknown' });
    t.broker.placeExitPair = original;
    expect(t.exec.state().blocked).toMatch(/^flatten-interrupted:/); // starší karta zůstává
    expect(await t.run({ op: 'ack' })).toMatchObject({ ok: true });
    expect(t.exec.state().blocked).toMatch(/^protect-pair-uncertain:/); // pak ta čekající
    expect(await t.run({ op: 'protect-pair', clientId: 'tooearly', symbol: 'ESZ6', stopPrice: 6980, targetPrice: 7010 })).toMatchObject({ ok: false });
    expect(await t.run({ op: 'ack' })).toMatchObject({ ok: true });
    expect(t.exec.state().blocked).toBeNull();
    expect(await t.run({ op: 'protect-pair', clientId: 'now', symbol: 'ESZ6', stopPrice: 6980, targetPrice: 7010 })).toMatchObject({ ok: true });
    t.broker.stop();
  });

  it('nejistý výsledek přikoupení bez SL/TP: po potvrzení obsluhou jde pozici ochránit (rezervace se uvolní)', async () => {
    const t = await setup({ config: { positionSettleMs: 20, maxQuantity: 10, maxPosition: 10, bareAdd: true } });
    await fillOf(t, await t.run(entry({ stopPrice: undefined, targetPrice: undefined })), 6990);
    const original = t.broker.placeOrder.bind(t.broker);
    t.broker.placeOrder = (async () => { throw new Error('spojení spadlo po odeslání'); }) as typeof original;
    const lost = await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: undefined, targetPrice: undefined }));
    expect(lost).toMatchObject({ ok: false });
    expect((lost as { sent?: unknown }).sent).not.toBe(false);
    t.broker.placeOrder = original;
    const pair = () => t.run({ op: 'protect-pair', clientId: `pp${Math.random().toString(36).slice(2, 8)}`, symbol: 'ESZ6', stopPrice: 6980, targetPrice: 7010 });
    expect(await pair()).toMatchObject({ ok: false, sent: false });
    expect(await t.run({ op: 'ack' })).toMatchObject({ ok: true });
    expect(await pair()).toMatchObject({ ok: true, result: { paired: true } });
    t.broker.stop();
  });

  // Filip 18. 11. 2026: rychlé klepání na lištu — každé klepnutí má odejít hned, bez čekání na předchozí.
  const bareMarket = (extra: Record<string, unknown> = {}) => entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: undefined, targetPrice: undefined, ...extra });

  it('rychlá řada tržních vstupů bez SL/TP: další odejde hned, i když předchozí ještě není vyplněný ani pozice usazená', async () => {
    const t = await setup({ config: { maxQuantity: 10, maxPosition: 10, bareAdd: true } }); // výchozí usazení pozice 1 s
    const first = await t.run(bareMarket());
    const second = await t.run(bareMarket()); // první ještě není vyplněný
    expect(first).toMatchObject({ ok: true });
    expect(second).toMatchObject({ ok: true });
    await flush();
    t.server.fill((first as { result: { orderId: string } }).result.orderId, 7000);
    await sleep(60);
    const third = await t.run(bareMarket()); // hned po vyplnění, pozice se teprve hlásí
    expect(third).toMatchObject({ ok: true });
    await flush();
    t.server.fill((second as { result: { orderId: string } }).result.orderId, 7000.25);
    t.server.fill((third as { result: { orderId: string } }).result.orderId, 7000.5);
    await sleep(200);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 3 })]);
    expect(t.exec.state().orders.filter((o) => o.status === 'working')).toHaveLength(0);
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it('rychlá řada nepřekročí strop pozice: příkazy na cestě se počítají', async () => {
    const t = await setup({ config: { maxQuantity: 10, maxPosition: 2, bareAdd: true } });
    expect(await t.run(bareMarket())).toMatchObject({ ok: true });
    expect(await t.run(bareMarket())).toMatchObject({ ok: true });
    const frames = t.frames();
    expect(await t.run(bareMarket())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/strop 2/) });
    expect(t.frames()).toBe(frames);
    t.broker.stop();
  });

  it('rychlá řada neplatí, když na kontraktu čeká Limit, když má vstup SL/TP, nebo když je funkce vypnutá', async () => {
    // Čekající Limit: tržní vstup bez SL/TP vedle něj neprojde.
    const withLimit = await setup({ config: { maxQuantity: 10, maxPosition: 10, bareAdd: true } });
    expect(await withLimit.run(entry({ stopPrice: undefined, targetPrice: undefined }))).toMatchObject({ ok: true });
    expect(await withLimit.run(bareMarket())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/čeká jiný vstup/) });
    withLimit.broker.stop();
    // Vstup se SL/TP na cestě: druhý (i tržní bez SL/TP) čeká jako dřív.
    const withBracket = await setup({ config: { maxQuantity: 10, maxPosition: 10, bareAdd: true } });
    expect(await withBracket.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000 }))).toMatchObject({ ok: true });
    expect(await withBracket.run(bareMarket())).toMatchObject({ ok: false, sent: false });
    withBracket.broker.stop();
    // Vypnuto (skutečný účet s povinným SL): jeden vstup najednou, jako dřív.
    const off = await setup({ config: { maxQuantity: 10, maxPosition: 10 } });
    expect(await off.run(bareMarket())).toMatchObject({ ok: true });
    expect(await off.run(bareMarket())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/čeká jiný vstup/) });
    off.broker.stop();
  });

  // Filip 26. 11. 2026: klepnutí PROTI holé pozici z ní jen odebere (nikdy ji neotočí) a nečeká na předchozí.
  const quickConfig = { maxQuantity: 10, maxPosition: 10, bareAdd: true, cutWaitMs: 60 };
  const cut = (extra: Record<string, unknown> = {}) => bareMarket({ side: 'Sell', reduceOnly: true, ...extra });
  const idOf = (reply: unknown) => (reply as { result: { orderId: string } }).result.orderId;
  async function bareLong(quantity: number, config: Record<string, unknown> = {}) {
    const t = await setup({ config: { ...quickConfig, ...config } });
    await fillOf(t, await t.run(bareMarket({ quantity })), 7000);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: quantity })]);
    return t;
  }

  it('odebrání z holé pozice: tři klepnutí hned po sobě zavřou long 3, čtvrté už neodejde', async () => {
    const t = await bareLong(3);
    const replies = [await t.run(cut()), await t.run(cut()), await t.run(cut())]; // žádné ještě není vyplněné
    for (const reply of replies) expect(reply).toMatchObject({ ok: true });
    const frames = t.frames();
    expect(await t.run(cut())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/otočilo/) });
    expect(t.frames()).toBe(frames);
    await flush();
    for (const reply of replies) t.server.fill(idOf(reply), 7001);
    await sleep(200);
    expect(t.exec.state().positions.filter((p) => p.netQuantity !== 0)).toHaveLength(0);
    expect(t.exec.state().orders.filter((o) => o.status === 'working')).toHaveLength(0);
    expect(t.exec.state().blocked).toBeNull();
    // Po nule už není z čeho odebrat; běžný vstup na druhou stranu jde (nový obchod, ne obrat jedním příkazem).
    expect(await t.run(cut())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/není z čeho odebrat/) });
    expect(await t.run(bareMarket({ side: 'Sell' }))).toMatchObject({ ok: true });
    t.broker.stop();
  });

  it('odebrání: víc než pozice neodejde; příkaz nese vlastní značku výstupu a v pohledu není vstupem', async () => {
    const t = await bareLong(2);
    const frames = t.frames();
    expect(await t.run(cut({ quantity: 3 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/nejvýš 2 ks/) });
    expect(await t.run(cut({ clientId: 'cut-forged' }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/vyhrazený/) });
    expect(await t.run(cut({ reduceOnly: 'yes' }))).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(frames);
    const reply = await t.run(cut({ clientId: 'tagme', quantity: 2 }));
    expect(reply).toMatchObject({ ok: true });
    await flush();
    expect(t.server.orders.get(idOf(reply))?.userTag).toBe('ui-cut-tagme');
    expect(t.exec.state().orders.find((o) => o.orderId === idOf(reply))?.role).not.toBe('entry');
    // Stejné clientId podruhé (i jako vstup) neodejde.
    expect(await t.run(bareMarket({ clientId: 'tagme' }))).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });

  it('odebrání: přikoupení na cestě se do kapacity nepočítá; odmítnuté odebrání kapacitu vrátí', async () => {
    const t = await bareLong(1);
    expect(await t.run(bareMarket())).toMatchObject({ ok: true }); // Buy na cestě, nevyplněný
    // Potvrzená pozice je 1: odebrat 2 nejde, i když s přikoupením by vyšlo (burza ho může odmítnout).
    expect(await t.run(cut({ quantity: 2 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/nejvýš 1 ks/) });
    // Burza příkaz přijme a hned odmítne (RMS): kniha ho zná jako odmítnutý → kapacita se vrátí.
    t.server.controls.rmsRejectNextOrder = 'Rejected at RMS - Loss limit';
    await t.run(cut());
    await sleep(120);
    expect(await t.run(cut())).toMatchObject({ ok: true });
    expect(await t.run(cut())).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });

  it('kniha pozic pozadu za vyplněním: přikoupení projde, odebrání počká na potvrzení z obou zdrojů', async () => {
    const t = await setup({ config: quickConfig });
    t.server.controls.muteLivePositions = true;
    const first = await t.run(bareMarket());
    await flush();
    t.server.fill(idOf(first), 7000);
    await sleep(80);
    expect(t.exec.state().positions.filter((p) => p.netQuantity !== 0)).toHaveLength(0); // kniha ještě nic neví
    expect(await t.run(cut())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/není z čeho odebrat/) });
    expect(await t.run(bareMarket())).toMatchObject({ ok: true });
    // Vstup na druhou stranu (appka ukazovala nulu, vyplnění říkají long): neodejde.
    expect(await t.run(bareMarket({ side: 'Sell' }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/opačné straně/) });
    t.server.controls.muteLivePositions = false;
    t.server.pushLivePosition('ACC1', 'ESZ6', 1);
    await sleep(80);
    expect(await t.run(cut())).toMatchObject({ ok: true });
    t.broker.stop();
  });

  it('zobrazená pozice se dál porovnává, když na kontraktu není vlastní čerstvá aktivita', async () => {
    const t = await setup({ config: quickConfig });
    const frames = t.frames();
    expect(await t.run(bareMarket({ expectedPosition: JSON.stringify([2, []]) }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/od zobrazení změnila/) });
    expect(t.frames()).toBe(frames);
    expect(await t.run(bareMarket({ expectedPosition: JSON.stringify([0, []]) }))).toMatchObject({ ok: true });
    // Vlastní příkaz na cestě: appka svou pozici ještě vidět nemohla → zastaralé zobrazení další klepnutí nezastaví.
    expect(await t.run(bareMarket({ expectedPosition: JSON.stringify([0, []]) }))).toMatchObject({ ok: true });
    t.broker.stop();
  });

  it('odebrání mimo holou pozici neodejde: vypnutá funkce, pozice s ochranou, Limit, SL/TP', async () => {
    const off = await setup({ config: { maxQuantity: 10, maxPosition: 10 } });
    await fillOf(off, await off.run(bareMarket()), 7000);
    expect(await off.run(cut())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/bez SL\/TP a bez jiných příkazů/) });
    off.broker.stop();
    const guarded = await setup({ config: { ...quickConfig, positionSettleMs: 20 } });
    await fillOf(guarded, await guarded.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000 })), 7000);
    const frames = guarded.frames();
    expect(await guarded.run(cut())).toMatchObject({ ok: false, sent: false });
    expect(guarded.frames()).toBe(frames);
    guarded.broker.stop();
    const t = await bareLong(1);
    expect(await t.run(cut({ orderType: 'Limit', limitPrice: 7010 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/jen Marketem bez SL\/TP/) });
    expect(await t.run(cut({ stopPrice: 7020 }))).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });

  it('odebrání s neznámým výsledkem: další ho počítá a Zavřít neodejde, dokud se neví (obrat)', async () => {
    let offset = 0;
    const t = await bareLong(2, { now: () => Date.now() + offset });
    t.server.controls.ignoreNextOrder = true; // burza neodpoví → výsledek není znám
    const lost = await t.run(cut());
    expect(lost).toMatchObject({ ok: false });
    expect((lost as { sent?: unknown }).sent).not.toBe(false);
    // Rezervace drží: odebrat jde už jen 1 ks.
    expect(await t.run(cut({ quantity: 2 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/nejvýš 1 ks/) });
    const frames = t.frames();
    expect(await t.run({ op: 'flatten', clientId: 'fcut1', symbol: 'ESZ6' })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/odebrání z pozice ještě nemá známý výsledek/) });
    expect(t.frames()).toBe(frames);
    // Po lhůtě požadavku (příkaz se už objevit nemůže) brzda jde.
    offset = 13_000;
    expect((await t.run({ op: 'flatten', clientId: 'fcut2', symbol: 'ESZ6' })).ok).toBe(true);
    t.broker.stop();
  });

  it('Zavřít těsně po odebrání na cestě počká, až ho kniha uvidí, a pozici neotočí', async () => {
    const t = await bareLong(2, { cutWaitMs: 400 });
    const reducing = t.run(cut());
    const closing = t.run({ op: 'flatten', clientId: 'fcut3', symbol: 'ESZ6' });
    expect(await reducing).toMatchObject({ ok: true });
    await closing;
    await sleep(400);
    const net = t.exec.state().positions.find((p) => p.symbol === 'ESZ6')?.netQuantity ?? 0;
    expect(net).toBeGreaterThanOrEqual(0);
    t.broker.stop();
  });

  it('nesoulad vyplnění a knihy pozic starší než 3 s rychlou řadu zastaví (tolerance jen po čerstvém vlastním vyplnění)', async () => {
    let offset = 0;
    const t = await setup({ config: { ...quickConfig, now: () => Date.now() + offset } });
    t.server.controls.muteLivePositions = true;
    const first = await t.run(bareMarket());
    await flush();
    t.server.fill(idOf(first), 7000);
    await sleep(80);
    expect(await t.run(bareMarket())).toMatchObject({ ok: true }); // čerstvé vlastní vyplnění: kniha smí být pozadu
    offset = 3_500;
    const frames = t.frames();
    expect(await t.run(bareMarket())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/neshodují/) });
    expect(await t.run(cut())).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(frames);
    t.broker.stop();
  });

  it('vstup na opačnou stranu neodejde, dokud je vlastní příkaz na cestě (appka ještě ukazuje nulu)', async () => {
    const t = await setup({ config: quickConfig });
    expect(await t.run(bareMarket({ quantity: 3 }))).toMatchObject({ ok: true }); // Buy 3 na cestě
    const frames = t.frames();
    expect(await t.run(bareMarket({ side: 'Sell', quantity: 3 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/na opačné straně/) });
    expect(t.frames()).toBe(frames);
    t.broker.stop();
  });

  it('pracující odebrání, které nejde zrušit: Zavřít další zavírací příkaz nepošle (obrat)', async () => {
    const t = await bareLong(2);
    const exits = () => t.server.received.filter((frame) => frame.templateId === 3504).length;
    const reply = await t.run(cut()); // přijaté, v knize pracuje, nevyplněné
    expect(reply).toMatchObject({ ok: true });
    await flush();
    await sleep(60);
    t.server.controls.cancelStuck = true;
    const before = exits();
    const closed = await t.run({ op: 'flatten', clientId: 'fcut-stuck', symbol: 'ESZ6' });
    expect(exits()).toBe(before);
    expect(JSON.stringify(closed)).toMatch(/indeterminate|pracuje|zruš/);
    t.broker.stop();
  });

  it('potvrzení incidentu čerstvou rezervaci odebrání nezapomene; Zavřít hlásí zbývající čas', async () => {
    const t = await bareLong(2);
    t.server.controls.ignoreNextOrder = true;
    await t.run(cut());
    expect(await t.run({ op: 'ack' })).toMatchObject({ ok: true });
    expect(await t.run(cut({ quantity: 2 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/nejvýš 1 ks/) });
    expect(await t.run({ op: 'flatten', clientId: 'fcut-ack', symbol: 'ESZ6' })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/nejpozději za \d+ s/) });
    t.broker.stop();
  });

  it('holá pozice: přikoupit jde jen bez SL/TP; pár SL+TP pak kryje celou zvětšenou pozici', async () => {
    const t = await setup({ config: { positionSettleMs: 20, maxQuantity: 10, maxPosition: 10, bareAdd: true } });
    await fillOf(t, await t.run(entry({ stopPrice: undefined, targetPrice: undefined })), 6990);
    const frames = t.frames();
    expect(t.exec.state().bareAdd).toBe(true);
    // Čekající přikoupení bez ochrany služba neumí vyměnit ani posunout → jen Market.
    expect(await t.run(entry({ clientId: 'add-barelimit', limitPrice: 6985, stopPrice: undefined, targetPrice: undefined }))).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(frames);
    expect(await t.run(protectedAdd())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/jen bez SL\/TP/) });
    expect(t.frames()).toBe(frames);
    for (const price of [6995, 7000]) {
      const added = await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: undefined, targetPrice: undefined }));
      expect(added).toMatchObject({ ok: true });
      await fillOf(t, added, price);
    }
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 3 })]);
    expect(t.exec.state().orders.filter((o) => o.status === 'working')).toHaveLength(0);
    expect(await t.run({ op: 'protect-pair', clientId: 'bare-pair', symbol: 'ESZ6', stopPrice: 6980, targetPrice: 7010 })).toMatchObject({ ok: true, result: { paired: true } });
    await sleep(80);
    const open = [...t.server.orders.values()].filter((o) => o.status === 'open');
    expect(open).toHaveLength(2);
    expect(open.every((o) => o.quantity === 3)).toBe(true);
    // Jakmile má pozice samostatnou ochranu, bez SL/TP už přikoupit nejde (vznikla by část bez ochrany).
    expect(await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: undefined, targetPrice: undefined }))).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });
});

describe('místní služba: limity RMS nejsou právě známé (čtou se řídce kvůli limitu dotazů Rithmicu)', () => {
  it('nový vstup se odmítne, ale pár SL+TP k holé pozici projde — pozice musí jít ochránit', async () => {
    let known = true;
    const t = await setup({ config: { positionSettleMs: 20, quantityLimits: () => (known ? { buy: 2, sell: 2, order: 2 } : null) } });
    const bare = await t.run(entry({ stopPrice: undefined, targetPrice: undefined }));
    await flush();
    t.server.fill((bare as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(120);
    known = false;
    expect(await t.run(entry({ clientId: 'nolimits' }))).toMatchObject({ ok: false, sent: false });
    const frames = t.frames();
    expect(await t.run({ op: 'protect-pair', clientId: 'pp-nolimits', symbol: 'ESZ6', stopPrice: 6980, targetPrice: 7010 })).toMatchObject({ ok: true, result: { paired: true } });
    expect(t.frames()).toBe(frames + 1);
    // Známý limit dál platí: ochrana nad limit na příkaz se odmítne.
    t.broker.stop();
  });
});

describe('místní služba: validace vstupu', () => {
  it('platný Limit se SL/TP odejde jako vstup s ochranou ve správných tickách', async () => {
    const t = await setup();
    const reply = await t.run(entry());
    expect(reply).toMatchObject({ ok: true, result: { stopTicks: 40, targetTicks: 80 } });
    expect(t.frames()).toBe(1);
    await flush();
    // čekající vstup nese plánované SL/TP (od limitní ceny) pro zobrazení
    expect(t.exec.state().orders[0]).toMatchObject({ role: 'entry', price: 6990, plannedStop: 6980, plannedTarget: 7010 });
    t.broker.stop();
  });

  it('nic se nedomýšlí: špatná strana, null místo ceny, cena mimo krok, neznámý typ → neodesláno', async () => {
    const t = await setup();
    for (const bad of [
      entry({ side: 'buy' }), entry({ side: undefined }), entry({ side: 'buy', stopPrice: undefined, targetPrice: undefined }), entry({ stopPrice: null }), entry({ targetPrice: null }), entry({ limitPrice: '6990' }),
      entry({ stopPrice: 6979.6 }), entry({ orderType: 'Stop' }), entry({ quantity: 1.5 }), entry({ quantity: 3 }), entry({ symbol: 'NQZ6' }),
      entry({ clientId: 'x'.repeat(31) }), entry({ clientId: 'má mezeru' }), { op: 'nesmysl' }, null,
    ]) {
      const reply = await t.run(bad);
      expect(reply, JSON.stringify(bad)).toMatchObject({ ok: false, sent: false });
    }
    expect(t.frames()).toBe(0);
    t.broker.stop();
  });

  it('SL/TP na špatné straně nebo příliš daleko; Limit se SL/TP přes trh → neodesláno', async () => {
    const t = await setup();
    expect(await t.run(entry({ stopPrice: 6995 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(entry({ stopPrice: 6800 }))).toMatchObject({ ok: false, sent: false }); // 760 ticků
    expect(await t.run(entry({ limitPrice: 7005, stopPrice: 6995, targetPrice: 7025 }))).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(0);
    t.broker.stop();
  });

  it('Market: SL/TP se počítá od ceny služby; zastaralá cena z appky vstup zastaví', async () => {
    const t = await setup();
    // appka má cenu o 24 ticků jinde než služba; SL i TP by přitom vůči ceně služby dávaly smysl
    const stale = await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7006, stopPrice: 6990, targetPrice: 7020 }));
    expect(stale).toMatchObject({ ok: false, sent: false });
    const ok = await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000.5, stopPrice: 6990, targetPrice: 7020 }));
    expect(ok).toMatchObject({ ok: true, result: { stopTicks: 40, targetTicks: 80 } }); // od 7000 (cena služby), ne od 7000,5
    t.broker.stop();
  });

  it('strop pozice počítá otevřenou pozici i čekající vstupy', async () => {
    const t = await setup({ config: { maxPosition: 2 } });
    expect((await t.run(entry({ quantity: 2 }))).ok).toBe(true);
    await flush();
    // čekající vstup: další nejde (jeden vlastní vstup najednou), ať už by se do stropu vešel nebo ne
    expect(await t.run(entry())).toMatchObject({ ok: false, sent: false });
    // ani Market s jinými SL/TP — později by se čekající vstup vyplnil do jeho pozice
    expect(await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: 6985, targetPrice: 7025 }))).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(1);
    t.broker.stop();
  });

  it('souběžné vstupy strop pozice neobejdou; chráněný Market bez ceny služby neodejde', async () => {
    const t = await setup({ config: { maxPosition: 2 } });
    const replies = await Promise.all([t.run(entry({ quantity: 2 })), t.run(entry({ quantity: 2 }))]);
    expect(replies.filter((reply) => reply.ok)).toHaveLength(1);
    expect(t.frames()).toBe(1);
    t.broker.stop();
    const blind = await setup({ price: null });
    expect(await blind.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: 6990, targetPrice: 7020 }))).toMatchObject({ ok: false, sent: false });
    expect(blind.frames()).toBe(0);
    blind.broker.stop();
  });

  it('vyplněný vstup se do stropu počítá i dřív, než přijde zpráva o pozici', async () => {
    const t = await setup({ config: { maxPosition: 2 } });
    const placed = await t.run(entry({ quantity: 2, stopPrice: undefined, targetPrice: undefined }));
    await flush();
    t.server.controls.muteLivePositions = true; // pozice z PnL spojení se opozdí
    t.server.fill((placed as { result: { orderId: string } }).result.orderId, 6990);
    await flush();
    expect(await t.run(entry({ quantity: 2 }))).toMatchObject({ ok: false, sent: false });
    // opožděná zpráva o nulové pozici (z doby před vyplněním) rezervu neuvolní
    t.server.controls.muteLivePositions = false;
    t.server.pushLivePosition('ACC1', 'ESZ6', 0);
    await flush();
    expect(await t.run(entry({ quantity: 2 }))).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(1);
    t.broker.stop();
  });

  it('stejné clientId podruhé neodejde — ani po restartu služby (kniha zná dnešní značky)', async () => {
    const t = await setup();
    const command = entry({ clientId: 'same-1', stopPrice: undefined, targetPrice: undefined }); // obyčejný příkaz bez ochrany
    expect((await t.run(command)).ok).toBe(true);
    expect(await t.run(command)).toMatchObject({ ok: false, sent: false });
    await flush();
    t.broker.stop();
    const again = await setup({ server: t.server, registryStore: t.registryStore });
    expect(await again.run(command)).toMatchObject({ ok: false, sent: false });
    expect(again.frames()).toBe(1);
    again.broker.stop();
  });

  it('nepovolený systém: služba neodešle nic', async () => {
    const t = await setup({ config: { allowedSystems: ['Jiný systém'] } });
    expect(await t.run(entry())).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(0);
    t.broker.stop();
  });
});

describe('místní služba: Stop vstup', () => {
  it('Stop vstup jde jen se spouští za trhem a s cenou služby; SL/TP se počítají od spouště; posun zatím ne', async () => {
    const t = await setup();
    const stop = (extra: Record<string, unknown> = {}) => entry({ orderType: 'Stop', limitPrice: undefined, triggerPrice: 7010, stopPrice: 7000, targetPrice: 7030, ...extra });
    const frames = t.frames();
    // spoušť na špatné straně (cena služby 7000): nákup pod trhem, prodej nad trhem; bez spouště; mimo krok
    expect(await t.run(stop({ triggerPrice: 6995, stopPrice: 6985, targetPrice: 7015 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(stop({ side: 'Sell', triggerPrice: 7010, stopPrice: 7020, targetPrice: 6990 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(stop({ triggerPrice: undefined }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(stop({ triggerPrice: 7010.1 }))).toMatchObject({ ok: false, sent: false });
    t.setPrice(null);
    expect(await t.run(stop())).toMatchObject({ ok: false, sent: false });
    t.setPrice(7000);
    expect(t.frames()).toBe(frames);
    const placed = await t.run(stop());
    expect(placed.ok).toBe(true);
    await flush();
    const entryId = (placed as { result: { orderId: string; stopTicks: number; targetTicks: number } }).result.orderId;
    expect((placed as { result: { stopTicks: number; targetTicks: number } }).result).toMatchObject({ stopTicks: 40, targetTicks: 80 });
    expect(t.server.orders.get(entryId)).toMatchObject({ priceType: 4, triggerPrice: 7010, side: 1 });
    expect(t.exec.state().orders.find((o) => o.orderId === entryId)).toMatchObject({ role: 'entry', entryType: 'Stop', price: 7010, plannedStop: 7000, plannedTarget: 7030 });
    // burza později hlásí ochranný limit (spoušť + 15 b) ve zprávě bez typu ceny → vstup zůstává Stopem na spoušti
    t.server.notifyLive(entryId, 1, { price: 7025, price_type: undefined });
    await sleep(60);
    expect(t.exec.state().orders.find((o) => o.orderId === entryId)).toMatchObject({ role: 'entry', entryType: 'Stop', price: 7010, plannedStop: 7000, plannedTarget: 7030 });
    // posun Stop vstupu: jen spoušť, ochrana (vzdálenosti) jde s ním; spoušť nesmí přejít na druhou stranu trhu
    expect(await t.run({ op: 'move', orderId: entryId, price: 6999 })).toMatchObject({ ok: false, sent: false });
    expect(await t.run({ op: 'move', orderId: entryId, price: 7012.1 })).toMatchObject({ ok: false, sent: false });
    expect((await t.run({ op: 'move', orderId: entryId, price: 7012 })).ok).toBe(true);
    expect(t.server.orders.get(entryId)).toMatchObject({ priceType: 4, triggerPrice: 7012 });
    expect(t.exec.state().orders.find((o) => o.orderId === entryId)).toMatchObject({ role: 'entry', entryType: 'Stop', price: 7012, plannedStop: 7002, plannedTarget: 7032 });
    t.setPrice(null);
    expect(await t.run({ op: 'move', orderId: entryId, price: 7014 })).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });

  it('Stop vstup bez SL/TP odejde jako obyčejný Stop', async () => {
    const t = await setup();
    const placed = await t.run(entry({ orderType: 'Stop', limitPrice: undefined, triggerPrice: 7010, stopPrice: undefined, targetPrice: undefined }));
    expect(placed.ok).toBe(true);
    await flush();
    const entryId = (placed as { result: { orderId: string } }).result.orderId;
    expect(t.server.orders.get(entryId)).toMatchObject({ priceType: 4, triggerPrice: 7010 });
    expect(t.exec.state().orders.find((o) => o.orderId === entryId)).toMatchObject({ role: 'entry', entryType: 'Stop', price: 7010 });
    // posun holého Stopu: jen spoušť, na správné straně trhu
    expect(await t.run({ op: 'move', orderId: entryId, price: 7000 })).toMatchObject({ ok: false, sent: false });
    expect((await t.run({ op: 'move', orderId: entryId, price: 7006 })).ok).toBe(true);
    expect(t.server.orders.get(entryId)).toMatchObject({ priceType: 4, triggerPrice: 7006 });
    t.broker.stop();
  });
});

describe('místní služba: skutečný účet je vypnutý, dokud ho nezapne platný souhlas', () => {
  it('bez nastavení skutečného obchodování služba mimo demo odmítne všechno', async () => {
    const t = await setup({ liveEnvironment: true });
    const frames = t.frames();
    expect(await t.run(entry())).toMatchObject({ ok: false, sent: false });
    expect(await t.run({ op: 'flatten', clientId: 'f1', symbol: 'ESZ6' })).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(frames);
    t.broker.stop();
  });

  it('s platným souhlasem jde vstup jen se SL; bez souhlasu nevznikne nová expozice, ale zavření a rušení jdou dál', async () => {
    let problem: string | null = null;
    const t = await setup({ liveEnvironment: true, config: { liveTrading: { problem: () => problem, requireStop: true }, positionSettleMs: 20 } });
    // vstup bez SL ne
    expect(await t.run(entry({ stopPrice: undefined, targetPrice: undefined }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/SL/) });
    const placed = await t.run(entry());
    expect(placed.ok).toBe(true);
    await flush();
    const entryId = (placed as { result: { orderId: string } }).result.orderId;
    // souhlas vypršel / byl smazán: další vstup ne, zrušení čekajícího ano
    problem = 'souhlas vypršel';
    const frames = t.frames();
    expect(await t.run(entry({ limitPrice: 6985 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/vypnuté: souhlas vypršel/) });
    expect(t.frames()).toBe(frames);
    expect((await t.run({ op: 'cancel', orderId: entryId })).ok).toBe(true);
    t.broker.stop();
  });

  it('pod blokujícím incidentem: čekající vstup nejde posunout ani vyměnit (jen zrušit), pozdní incident před odesláním vstup nepustí', async () => {
    const t = await setup({ config: { positionSettleMs: 20 } });
    const placed = await t.run(entry());
    expect(placed.ok).toBe(true);
    await flush();
    const entryId = (placed as { result: { orderId: string } }).result.orderId;
    t.exec.onIncident({ kind: 'bracket-legs-missing', message: 'chybí SL', at: Date.now() });
    const frames = t.frames();
    expect(await t.run({ op: 'move', orderId: entryId, price: 6992 })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/zastavené.*jen zrušit/) });
    expect(await t.run({ op: 'replace-entry', clientId: 'rx1', orderId: entryId, price: 6992 })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/zastavené/) });
    expect(t.frames()).toBe(frames);
    expect((await t.run({ op: 'cancel', orderId: entryId })).ok).toBe(true);
    await t.run({ op: 'ack' });
    // Incident vznikne během čekání na uložení záměru: pozdní kontrola těsně před zápisem vstup nepustí (0 nových rámců).
    const original = t.broker.placeBracket.bind(t.broker);
    t.broker.placeBracket = (async (request: Parameters<typeof original>[0]) => {
      t.exec.onIncident({ kind: 'unknown-order-in-snapshot', message: 'cizí příkaz', at: Date.now() });
      return original(request);
    }) as typeof original;
    const before = t.frames();
    expect(await t.run(entry({ limitPrice: 6988 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/zastavené/) });
    expect(t.frames()).toBe(before);
    t.broker.stop();
  });

  it('nouzové zastavení (problém skutečného účtu): nové vstupy ne; odebrání stejnou cestou jako dřív — snížit riziko jde Zavřít', async () => {
    let problem: string | null = null;
    const t = await setup({ liveEnvironment: true, config: { liveTrading: { problem: () => problem, requireStop: true }, positionSettleMs: 20, maxQuantity: 10, maxPosition: 10 } });
    problem = 'nouzové zastavení obchodu';
    expect(await t.run(entry())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/vypnuté: nouzové zastavení/) });
    expect(await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, side: 'Sell', stopPrice: undefined, targetPrice: undefined, reduceOnly: true }))).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });

  it('jiný než nainstalovaný účet: žádný zápis — ani zavření (zasáhlo by cizí účet); potvrzení incidentu jde', async () => {
    let wrong: string | null = null;
    const t = await setup({ config: { accountProblem: () => wrong, positionSettleMs: 20 } });
    const placed = await t.run(entry());
    expect(placed.ok).toBe(true);
    wrong = 'přihlášení vidí účet B';
    const before = t.frames();
    expect(await t.run({ op: 'flatten', clientId: 'fx1', symbol: 'ESZ6' })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/účet B.*platformě brokera/) });
    expect(await t.run({ op: 'cancel', orderId: (placed as { result: { orderId: string } }).result.orderId })).toMatchObject({ ok: false, sent: false });
    expect(await t.run(entry({ limitPrice: 6985 }))).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(before);
    expect((await t.run({ op: 'ack' })).ok).toBe(true);
    t.broker.stop();
  });

  it('stálá služba: při zastavení se vlastní čekající vstup jednou zruší (ne ochranné nohy), na jiném účtu ne', async () => {
    let problem: string | null = null;
    const t = await setup({ liveEnvironment: true, config: { liveTrading: { problem: () => problem, requireStop: true }, cancelPendingOnStop: true, positionSettleMs: 20 } });
    t.exec.enableAutomation();
    const placed = await t.run(entry());
    expect(placed.ok).toBe(true);
    await flush();
    const entryId = (placed as { result: { orderId: string } }).result.orderId;
    problem = 'nouzové zastavení obchodu';
    t.exec.checkConsent();
    await sleep(80);
    expect(t.server.orders.get(entryId)?.status).not.toBe('open');
    t.broker.stop();
  });

  it('releaseHold: uvolní zobrazenou trvalou blokaci z minula, jinou blokaci nechá (critic 1. 12., 2. kolo, 1)', async () => {
    const t = await setup({ liveEnvironment: true, config: { liveTrading: { problem: () => null, requireStop: true }, cancelPendingOnStop: 'previous-run' } });
    t.exec.holdBlock({ kind: 'previous-run-unsafe', message: '[běh x] pád', at: 0 });
    expect(t.exec.state().blocked).toMatch(/^previous-run-unsafe:/);
    t.exec.releaseHold();
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it("follower kopírky ('previous-run'): zastavení jeho čekající kopii neruší (ruší kopírka), incident z minula ano (critic 1. 12., 2 a 3c)", async () => {
    let problem: string | null = null;
    const t = await setup({ liveEnvironment: true, config: { liveTrading: { problem: () => problem, requireStop: true }, cancelPendingOnStop: 'previous-run', positionSettleMs: 20 } });
    t.exec.enableAutomation();
    const placed = await t.run(entry());
    expect(placed.ok).toBe(true);
    await flush();
    const entryId = (placed as { result: { orderId: string } }).result.orderId;
    problem = 'nouzové zastavení obchodu';
    t.exec.checkConsent();
    await sleep(80);
    expect(t.server.orders.get(entryId)?.status).toBe('open');
    // Incident z předchozího běhu (pád): čekající kopie se zruší i u followera.
    problem = null;
    t.exec.holdBlock({ kind: 'previous-run-unsafe', message: '[běh x] pád', at: 0 });
    t.exec.checkConsent();
    await sleep(80);
    expect(t.server.orders.get(entryId)?.status).not.toBe('open');
    t.broker.stop();
  });

  it('vlastník rušení za běhu (§26 bod 7): účet řízený kopírkou neruší, samostatný účet ruší — jeden pokus', async () => {
    let problem: string | null = null;
    let managedByCopier = true;
    const t = await setup({ liveEnvironment: true, config: { liveTrading: { problem: () => problem, requireStop: true }, cancelPendingOnStop: () => (managedByCopier ? 'previous-run' : true), positionSettleMs: 20 } });
    t.exec.enableAutomation();
    const placed = await t.run(entry());
    await flush();
    const entryId = (placed as { result: { orderId: string } }).result.orderId;
    problem = 'nouzové zastavení obchodu';
    t.exec.checkConsent();
    await sleep(80);
    expect(t.server.orders.get(entryId)?.status).toBe('open');
    managedByCopier = false;
    t.exec.checkConsent();
    await sleep(80);
    expect(t.server.orders.get(entryId)?.status).not.toBe('open');
    t.broker.stop();
  });

  it('brána zápisu dostane cestu (§27 bod 7): samostatný příkaz jde přes bránu, leader přes kopírku ne', async () => {
    const seen: Array<string | undefined> = [];
    const t = await setup({ config: { writeGate: (route) => { seen.push(route); return route === 'solo' ? 'kopírka: účet je follower zapnuté skupiny' : null; } } });
    const refused = await t.exec.execute(entry() as never, { route: 'solo' });
    expect(refused).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/follower zapnuté skupiny/) });
    const ok = await t.exec.execute({ ...entry(), clientId: 'leader1' } as never, { route: 'leader' });
    expect(ok.ok).toBe(true);
    expect(seen).toEqual(['solo', 'leader']);
    t.broker.stop();
  });

  it('stálá služba: zrušení po zastavení se uzná jen podle konečného stavu; nepotvrzené = blokující incident (Codex 3. kolo P1-2)', async () => {
    let problem: string | null = null;
    const t = await setup({ liveEnvironment: true, config: { liveTrading: { problem: () => problem, requireStop: true }, cancelPendingOnStop: true, positionSettleMs: 20, moveConfirmMs: 120 } });
    t.exec.enableAutomation();
    const placed = await t.run(entry());
    await flush();
    t.server.controls.cancelStuck = true; // požadavek přijat, stav se nezmění
    problem = 'nouzové zastavení obchodu';
    t.exec.checkConsent();
    await sleep(300);
    expect(t.exec.state().blocked).toMatch(/^stop-cancel-failed/);
    // jeden pokus na příkaz: další kontrola už nic neposílá
    const frames = t.server.received.filter((r) => r.templateId === 316).length;
    t.exec.checkConsent();
    await sleep(50);
    expect(t.server.received.filter((r) => r.templateId === 316).length).toBe(frames);
    expect((placed as { ok: boolean }).ok).toBe(true);
    t.broker.stop();
  });

  it('stálá služba: potvrzené zrušení po zastavení = jen informace, vstupy neblokuje', async () => {
    let problem: string | null = null;
    const t = await setup({ liveEnvironment: true, config: { liveTrading: { problem: () => problem, requireStop: true }, cancelPendingOnStop: true, positionSettleMs: 20, moveConfirmMs: 300 } });
    t.exec.enableAutomation();
    await t.run(entry());
    await flush();
    problem = 'nouzové zastavení obchodu';
    t.exec.checkConsent();
    await sleep(200);
    expect(t.exec.state().incidents.some((incident) => incident.kind === 'stop-cancelled')).toBe(true);
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it('pozdní vyplnění samočinně zrušeného vstupu = blokující incident i po ohlášeném zrušení (Codex 4. kolo P1-5)', async () => {
    let problem: string | null = null;
    const t = await setup({ liveEnvironment: true, config: { liveTrading: { problem: () => problem, requireStop: true }, cancelPendingOnStop: true, positionSettleMs: 20, moveConfirmMs: 300 } });
    t.exec.enableAutomation();
    const placed = await t.run(entry());
    await flush();
    const entryId = (placed as { result: { orderId: string } }).result.orderId;
    problem = 'nouzové zastavení obchodu';
    t.exec.checkConsent();
    await sleep(200);
    expect(t.exec.state().incidents.some((incident) => incident.kind === 'stop-cancelled')).toBe(true);
    t.server.notifyLive(entryId, 5, { fill_id: 'LATE1', fill_size: 1, fill_price: 7000, total_fill_size: 1 });
    await sleep(150);
    expect(t.exec.state().incidents.some((incident) => incident.kind === 'auto-cancel-late-fill')).toBe(true);
    expect(t.exec.state().blocked).not.toBeNull();
    t.broker.stop();
  });

  it('generace zastavení se čte spolu se stavem: změna mezi přijetím a zápisem vstup zastaví (Codex 3. kolo P1-3)', async () => {
    let generation = 1;
    const t = await setup({ liveEnvironment: true, config: { liveTrading: { problem: () => null, requireStop: true, epoch: () => generation, snapshot: () => ({ problem: null, epoch: generation }) }, positionSettleMs: 20 } });
    const original = t.broker.placeBracket.bind(t.broker);
    // zastavení zap + vyp během ukládání záměru (stav zase „jede“, generace jiná)
    t.broker.placeBracket = (async (request: Parameters<typeof original>[0]) => { generation = 3; return original(request); }) as typeof original;
    const before = t.frames();
    expect(await t.run(entry())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/změnilo/) });
    expect(t.frames()).toBe(before);
    t.broker.stop();
  });

  it('víc vstupů nesmí obejít vypnuté přikoupení bez SL/TP', async () => {
    const t = await setup({ config: { positionSettleMs: 20, maxQuantity: 10, maxPosition: 10, multiEntry: true, bareAdd: false } });
    const first = await t.run(entry());
    await flush();
    t.server.fill((first as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(120);
    const res = await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: undefined, targetPrice: undefined }));
    expect(res).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });

  it('klient odvolaný během čekání na uložení záměru: vstup neodejde (poslední kontrola)', async () => {
    const t = await setup({ config: { positionSettleMs: 20 } });
    let revoked = false;
    const original = t.broker.placeBracket.bind(t.broker);
    t.broker.placeBracket = (async (request: Parameters<typeof original>[0]) => { revoked = true; return original(request); }) as typeof original;
    const before = t.frames();
    const res = await t.exec.execute(entry() as never, { stillAllowed: () => (revoked ? 'zařízení bylo mezitím odvoláno — příkaz neodešel' : null) });
    expect(res).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/odvoláno/) });
    expect(t.frames()).toBe(before);
    t.broker.stop();
  });

  it('Rithmic Paper Trading (pro adaptér demo) je skutečný účet: bez souhlasu nic, s vypršelým souhlasem žádný vstup', async () => {
    const paper = { systemName: 'Rithmic Paper Trading', allowedSystems: ['Rithmic Paper Trading'] };
    const none = await setup({ config: paper });
    expect(await none.run(entry())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/testovací prostředí/) });
    none.broker.stop();
    const expired = await setup({ config: { ...paper, liveTrading: { problem: () => 'souhlas vypršel', requireStop: true } } });
    const frames = expired.frames();
    expect(await expired.run(entry())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/souhlas vypršel/) });
    expect(expired.frames()).toBe(frames);
    expired.broker.stop();
  });

  it('po skončení souhlasu: čekající vstup nejde posunout (jen zrušit), ohlásí se incidentem; ochrana a zavření jdou dál', async () => {
    let problem: string | null = null;
    const t = await setup({ liveEnvironment: true, config: { liveTrading: { problem: () => problem, requireStop: true }, positionSettleMs: 20, protectiveGraceMs: 40 } });
    const placed = await t.run(entry());
    await flush();
    const entryId = (placed as { result: { orderId: string } }).result.orderId;
    expect((await t.run({ op: 'move', orderId: entryId, price: 6985 })).ok).toBe(true);
    problem = 'souhlas vypršel';
    expect(await t.run({ op: 'move', orderId: entryId, price: 6999 })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/jen zrušit/) });
    expect(t.server.orders.get(entryId)!.price).toBe(6985);
    t.exec.checkConsent();
    t.exec.checkConsent();
    expect(t.exec.state().incidents.filter((incident) => incident.kind === 'consent-ended-entries-working')).toHaveLength(1);
    // vstup se vyplní → správa ochrany a zavření fungují i bez souhlasu
    t.server.fill(entryId, 6985);
    await sleep(120);
    const stop = t.exec.state().orders.find((o) => o.role === 'stop')!;
    expect((await t.run({ op: 'move', orderId: stop.orderId, price: 6978 })).ok).toBe(true);
    expect((await t.run({ op: 'flatten', clientId: 'f1', symbol: 'ESZ6' })).ok).toBe(true);
    t.broker.stop();
  });

  it('souhlas odvolaný během ukládání záměru vstup zastaví; chyba při čtení souhlasu nezablokuje zavření', async () => {
    const base = memoryProtectionStore();
    let delay = 0;
    const slow: ProtectionStore = { load: () => base.load(), save: async (state) => { if (delay) await sleep(delay); await base.save(state); } };
    let problem: (() => string | null) = () => null;
    const t = await setup({ liveEnvironment: true, protectionStore: slow, config: { liveTrading: { problem: () => problem(), requireStop: true } } });
    const frames = t.frames();
    delay = 150;
    const pending = t.run(entry());
    await sleep(40);
    problem = () => 'souhlas odvolán';
    expect(await pending).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/souhlas odvolán/) });
    delay = 0;
    expect(t.frames()).toBe(frames);
    // čtení souhlasu vyhodí chybu → vstup ne, zavření ano
    problem = () => { throw new Error('soubor zmizel'); };
    expect(await t.run(entry({ limitPrice: 6985 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/nejde ověřit/) });
    expect((await t.run({ op: 'flatten', clientId: 'f2', symbol: 'ESZ6' })).ok).toBe(true);
    t.broker.stop();
  });

  it('se souhlasem bez povinného SL projde i holý vstup', async () => {
    const t = await setup({ liveEnvironment: true, config: { liveTrading: { problem: () => null, requireStop: false } } });
    expect((await t.run(entry({ stopPrice: undefined, targetPrice: undefined }))).ok).toBe(true);
    t.broker.stop();
  });
});

describe('místní služba: změna čekajícího vstupu se zachováním SL/TP (zrušit a zadat znovu)', () => {
  const replace = (orderId: string, extra: Record<string, unknown>) => ({ op: 'replace-entry', clientId: `x${Math.random().toString(36).slice(2, 10)}`, orderId, ...extra });
  const idOf = (reply: unknown) => (reply as { result: { orderId: string } }).result.orderId;

  it('posun Limitu: SL a TP zůstanou na svých cenách, starý vstup zrušen, nový má přepočítané vzdálenosti', async () => {
    const t = await setup({ config: { moveConfirmMs: 200 } });
    const first = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    const oldId = idOf(first);
    const moved = await t.run(replace(oldId, { price: 6985 }));
    expect(moved).toMatchObject({ ok: true, result: { replaced: oldId, stopTicks: 20, targetTicks: 180 } });
    await flush();
    expect(t.server.orders.get(oldId)!.status).toBe('cancelled');
    expect(t.exec.state().orders.filter((o) => o.role === 'entry')).toEqual([expect.objectContaining({ price: 6985, plannedStop: 6980, plannedTarget: 7030 })]);
    t.broker.stop();
  });

  it('posun čekajícího SL a TP; ochranu nejde přidat ani nechat beze změny', async () => {
    const t = await setup({ config: { moveConfirmMs: 200 } });
    const first = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    const oldId = idOf(first);
    expect(await t.run(replace(oldId, {}))).toMatchObject({ ok: false, sent: false });
    const moved = await t.run(replace(oldId, { stopPrice: 6975, targetPrice: 7020 }));
    expect(moved.ok).toBe(true);
    await flush();
    expect(t.exec.state().orders.filter((o) => o.role === 'entry')).toEqual([expect.objectContaining({ price: 6990, plannedStop: 6975, plannedTarget: 7020 })]);
    const bare = await setup({ config: { moveConfirmMs: 200 } });
    const plain = await bare.run(entry({ stopPrice: undefined, targetPrice: undefined }));
    await flush();
    expect(await bare.run(replace(idOf(plain), { stopPrice: 6980 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/nemá/) });
    t.broker.stop();
    bare.broker.stop();
  });

  it('neplatná nová cena se pozná PŘED zrušením — starý vstup zůstane', async () => {
    const t = await setup({ config: { moveConfirmMs: 200 } });
    const first = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    const oldId = idOf(first);
    const frames = t.frames();
    // přes trh (cena služby 7000), za SL, mimo krok, bez ceny služby
    expect(await t.run(replace(oldId, { price: 7001 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(replace(oldId, { price: 6979 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(replace(oldId, { price: 6985.1 }))).toMatchObject({ ok: false, sent: false });
    expect(t.server.orders.get(oldId)!.status).toBe('open');
    expect(t.frames()).toBe(frames);
    t.broker.stop();
  });

  it('Stop vstup: spoušť se posune, SL/TP zůstanou; vstup, který se mezitím vyplnil, se nemění', async () => {
    const t = await setup({ config: { moveConfirmMs: 200, positionSettleMs: 20 } });
    const first = await t.run(entry({ orderType: 'Stop', limitPrice: undefined, triggerPrice: 7010, stopPrice: 7000.25, targetPrice: 7030 }));
    await flush();
    const oldId = idOf(first);
    const moved = await t.run(replace(oldId, { price: 7012 }));
    expect(moved.ok).toBe(true);
    await flush();
    const newId = idOf(moved);
    expect(t.server.orders.get(newId)).toMatchObject({ priceType: 4, triggerPrice: 7012 });
    expect(t.exec.state().orders.find((o) => o.orderId === newId)).toMatchObject({ entryType: 'Stop', plannedStop: 7000.25, plannedTarget: 7030 });
    t.server.fill(newId, 7012);
    await sleep(100);
    expect(await t.run(replace(newId, { price: 7014 }))).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });
});

describe('místní služba: platnost příkazů je denní (ochrana platná do zrušení se záměrně nepoužívá)', () => {
  it('vstup se SL/TP, holý vstup, samostatná ochrana i svázaný pár odcházejí jako denní', async () => {
    const t = await setup({ config: { positionSettleMs: 20, protectiveGraceMs: 40, moveConfirmMs: 200 } });
    const bracket = await t.run(entry());
    await flush();
    const bracketId = (bracket as { result: { orderId: string } }).result.orderId;
    expect(t.server.orders.get(bracketId)!.duration).toBe(1);
    await t.run({ op: 'cancel', orderId: bracketId });
    await sleep(80);
    const bare = await t.run(entry({ stopPrice: undefined, targetPrice: undefined }));
    await flush();
    const bareId = (bare as { result: { orderId: string } }).result.orderId;
    expect(t.server.orders.get(bareId)!.duration).toBe(1);
    t.server.fill(bareId, 6990);
    await sleep(100);
    const stop = await t.run({ op: 'protect', clientId: 'gtc1', symbol: 'ESZ6', kind: 'stop', price: 6980 });
    expect(t.server.orders.get((stop as { result: { orderId: string } }).result.orderId)!.duration).toBe(1);
    await sleep(60);
    expect((await t.run({ op: 'protect', clientId: 'gtc2', symbol: 'ESZ6', kind: 'target', price: 7010 })).ok).toBe(true);
    await sleep(60);
    const pair = [...t.server.orders.values()].filter((o) => o.status === 'open');
    expect(pair).toHaveLength(2);
    expect(pair.every((o) => o.duration === 1)).toBe(true);
    t.broker.stop();
  });
});

describe('místní služba: nálezy z review 17. 11. večer (brzda, strop, cizí příkaz, čerstvá cena)', () => {
  it('Zavřít pozici během výměny čekajícího vstupu: nový vstup už neodejde', async () => {
    const t = await setup({ config: { moveConfirmMs: 300 } });
    const first = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    const oldId = (first as { result: { orderId: string } }).result.orderId;
    const [replaced] = await Promise.all([
      t.run({ op: 'replace-entry', clientId: 'rb1', orderId: oldId, price: 6985 }),
      t.run({ op: 'flatten', clientId: 'fb1', symbol: 'ESZ6' }),
    ]);
    expect(replaced.ok).toBe(false);
    await sleep(200);
    expect([...t.server.orders.values()].filter((o) => o.status === 'open')).toHaveLength(0);
    expect(t.exec.state().orders).toEqual([]);
    t.broker.stop();
  });

  it('strop pozice: vyplněný kus se neuvolní časem, i když zpráva o pozici nepřijde', async () => {
    const t = await setup({ config: { maxPosition: 1, maxQuantity: 1 } });
    t.server.controls.muteLivePositions = true;
    const first = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    t.server.fill((first as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(5_300);
    const frames = t.frames();
    expect(await t.run(entry({ limitPrice: 6988, stopPrice: 6980, targetPrice: 7030 }))).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(frames);
    t.broker.stop();
  }, 20_000);

  it('pracující příkaz zadaný jinde → nový vstup se neodešle', async () => {
    const t = await setup();
    t.server.orders.set('901', { basketId: '901', accountId: 'ACC1', userTag: '', symbol: 'ESZ6', exchange: 'CME', side: 1, priceType: 1, quantity: 1, price: 6950, status: 'open', filled: 0 });
    t.server.notifyLive('901', 1);
    await flush();
    const frames = t.frames();
    expect(await t.run(entry())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/zadaný jinde/) });
    expect(t.frames()).toBe(frames);
    t.broker.stop();
  });

  it('bez čerstvé ceny služby neodejde Limit se SL/TP (a na skutečném účtu žádný vstup)', async () => {
    const t = await setup({ price: null });
    const frames = t.frames();
    expect(await t.run(entry())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/čerstvou cenu/) });
    expect(t.frames()).toBe(frames);
    t.broker.stop();
    const live = await setup({ price: null, liveEnvironment: true, config: { liveTrading: { problem: () => null, requireStop: false } } });
    expect(await live.run(entry({ stopPrice: undefined, targetPrice: undefined }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/čerstvou cenu/) });
    live.broker.stop();
  });

  it('stejná zpráva o pozici znovu neposílá stav', async () => {
    const t = await setup({ config: { positionSettleMs: 20 } });
    const first = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    t.server.fill((first as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(150);
    let pushes = 0;
    const off = t.exec.subscribe(() => { pushes += 1; });
    for (let i = 0; i < 30; i += 1) t.server.pushLivePosition('ACC1', 'ESZ6', 1);
    await sleep(100);
    expect(pushes).toBeLessThanOrEqual(2);
    if (typeof off === 'function') off();
    t.broker.stop();
  });
});

describe('místní služba: výsledek zavřeného obchodu z vyplnění (jen zobrazení)', () => {
  it('pravidla dne dostanou každý zveřejněný zavřený obchod jednou (onClose)', async () => {
    const closes: Array<{ id: string; pointsTotal: number }> = [];
    const t = await setup({ config: { positionSettleMs: 20, onClose: (close) => closes.push({ id: close.id, pointsTotal: close.pointsTotal }) } });
    const placed = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    t.server.fill((placed as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(120);
    expect(closes).toEqual([]);
    t.server.fill(t.exec.state().orders.find((o) => o.role === 'stop')!.orderId, 6980);
    await sleep(200);
    expect(closes).toHaveLength(1);
    expect(closes[0].pointsTotal).toBe(-10);
    t.broker.stop();
  });

  it('SL: vstup 6990, výstup 6980 → −10 b, důvod sl', async () => {
    const t = await setup({ config: { positionSettleMs: 20 } });
    const placed = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    t.server.fill((placed as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(120);
    expect(t.exec.state().closes).toEqual([]);
    const stop = t.exec.state().orders.find((o) => o.role === 'stop')!;
    t.server.fill(stop.orderId, 6980);
    await sleep(120);
    expect(t.exec.state().closes).toHaveLength(1);
    expect(t.exec.state().closes[0]).toMatchObject({ symbol: 'ESZ6', side: 'long', quantity: 1, entryAvg: 6990, exitAvg: 6980, pointsTotal: -10, reason: 'sl' });
    // šipky pro graf: vstup a výstup posledního obchodu, obchod už není otevřený
    // `whole` (od 29. 11. 2026): záznam začal z potvrzené nuly — kopírka podle něj prokazuje původ pozice followera.
    expect(t.exec.state().marks).toEqual([{ symbol: 'ESZ6', open: false, whole: true, fills: [expect.objectContaining({ role: 'entry', side: 'Buy', price: 6990, quantity: 1 }), expect.objectContaining({ role: 'exit', side: 'Sell', price: 6980, quantity: 1 })] }]);
    t.broker.stop();
  });

  it('šipky: nový obchod předchozí nesmaže — poslední je první, dřívější zavřené za ním (25. 11. 2026)', async () => {
    const t = await setup({ config: { positionSettleMs: 20 } });
    const first = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    t.server.fill((first as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(120);
    t.server.fill(t.exec.state().orders.find((o) => o.role === 'stop' && o.status === 'working')!.orderId, 6980);
    await sleep(120);
    expect(t.exec.state().closes).toHaveLength(1);
    const second = await t.run(entry({ limitPrice: 6985, stopPrice: 6975, targetPrice: 7030 }));
    await flush();
    t.server.fill((second as { result: { orderId: string } }).result.orderId, 6985);
    await sleep(120);
    const marks = t.exec.state().marks;
    expect(marks).toHaveLength(2);
    // první záznam kontraktu = právě otevřený obchod (starší appka bere jen ten)
    expect(marks[0]).toMatchObject({ symbol: 'ESZ6', open: true, fills: [expect.objectContaining({ role: 'entry', price: 6985 })] });
    expect(marks[0].fills).toHaveLength(1);
    expect(marks[1]).toMatchObject({ symbol: 'ESZ6', open: false, fills: [expect.objectContaining({ role: 'entry', price: 6990 }), expect.objectContaining({ role: 'exit', price: 6980 })] });
    t.broker.stop();
  });

  it('šipky: obchod, do kterého spadl výpadek spojení, se mezi dřívější nedostane (půlka by se tvářila jako celá)', async () => {
    const t = await setup({ config: { positionSettleMs: 20 } });
    try {
      // 1. obchod celý: po výpadku zůstane jako dřívější
      const first = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
      await flush();
      t.server.fill((first as { result: { orderId: string } }).result.orderId, 6990);
      await sleep(120);
      t.server.fill(t.exec.state().orders.find((o) => o.role === 'stop' && o.status === 'working')!.orderId, 6980);
      await sleep(120);
      // 2. obchod otevřený, pak výpadek
      const second = await t.run(entry({ limitPrice: 6985, stopPrice: 6975, targetPrice: 7030 }));
      await flush();
      t.server.fill((second as { result: { orderId: string } }).result.orderId, 6985);
      await sleep(120);
      t.server.sockets.find(s => s.readyState === 1 && s.infra === 2)!.drop();
      await sleep(220);
      expect(t.broker.isConnected()).toBe(true);
      // otevřený obchod po mezeře šipky nemá; celý první zůstal (zavřený)
      expect(t.exec.state().marks).toEqual([{ symbol: 'ESZ6', open: false, fills: [expect.objectContaining({ price: 6990 }), expect.objectContaining({ price: 6980 })] }]);
      // výstup 2. obchodu po mezeře = záznam bez vstupu
      t.server.fill(t.exec.state().orders.find((o) => o.role === 'stop' && o.status === 'working')!.orderId, 6975);
      await sleep(120);
      // 3. obchod z nuly: neúplný 2. se NEodloží, dřívější zůstává jen první
      const third = await t.run(entry({ limitPrice: 6970, stopPrice: 6960, targetPrice: 7030 }));
      await flush();
      t.server.fill((third as { result: { orderId: string } }).result.orderId, 6970);
      await sleep(120);
      const marks = t.exec.state().marks;
      expect(marks[0]).toMatchObject({ open: true, fills: [expect.objectContaining({ role: 'entry', price: 6970 })] });
      expect(marks.slice(1)).toEqual([{ symbol: 'ESZ6', open: false, fills: [expect.objectContaining({ price: 6990 }), expect.objectContaining({ price: 6980 })] }]);
    } finally { t.exec.detach(); t.broker.stop(); }
  });
});

describe('místní služba: výsledek zavření jen s potvrzenou nulovou pozicí', () => {
  it('opožděná zpráva se starou pozicí po vyplnění výsledek nezahodí — vyjde, jakmile přijde nula', async () => {
    let offset = 0;
    const t = await setup({ config: { positionSettleMs: 20, now: () => Date.now() + offset } });
    const placed = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    t.server.fill((placed as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(120);
    const stop = [...t.server.orders.values()].find((o) => o.priceType === 4 && o.status === 'open')!;
    await sleep(2_100);
    t.server.controls.muteLivePositions = true;
    t.server.fill(stop.basketId, 6980);
    await sleep(40);
    t.server.pushLivePosition('ACC1', 'ESZ6', 1); // průběžná zpráva ještě se starou pozicí
    await sleep(40);
    expect(t.exec.state().closes).toEqual([]);
    offset += 12_000;
    t.server.pushLivePosition('ACC1', 'ESZ6', 0);
    await sleep(60);
    expect(t.exec.state().closes).toHaveLength(1);
    expect(t.exec.state().closes[0]).toMatchObject({ reason: 'sl', pointsTotal: -10 });
    t.broker.stop();
  });

  it('vyplnění, které nulovou pozici nepotvrdí, kartu nevyrobí (začátek obchodu služba neviděla)', async () => {
    const t = await setup({ config: { positionSettleMs: 20 } });
    // Zprávy o pozici nechodí: služba vidí jen vyplnění, nulu jí nikdo nepotvrdí.
    t.server.controls.muteLivePositions = true;
    const placed = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    t.server.fill((placed as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(120);
    const stop = [...t.server.orders.values()].find((o) => o.priceType === 4 && o.status === 'open')!;
    await sleep(2_100); // poslední zpráva o pozici je starší než 2 s
    t.server.fill(stop.basketId, 6980);
    await sleep(150);
    expect(t.exec.state().closes).toEqual([]);
    t.broker.stop();
  });
});

describe('místní služba: druhá noha k pozici = svázaný pár SL+TP (OCO)', () => {
  const protect = (extra: Record<string, unknown> = {}) => ({ op: 'protect', clientId: `p${Math.random().toString(36).slice(2, 10)}`, symbol: 'ESZ6', kind: 'stop', price: 6980, ...extra });
  async function bareWithStop(config: Record<string, unknown> = {}) {
    const t = await setup({ config: { protectiveGraceMs: 40, positionSettleMs: 20, moveConfirmMs: 200, ...config } });
    const bare = await t.run(entry({ stopPrice: undefined, targetPrice: undefined }));
    await flush();
    t.server.fill((bare as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(80);
    const placed = await t.run(protect());
    expect(placed.ok).toBe(true);
    await sleep(60);
    return { t, stopId: (placed as { result: { orderId: string } }).result.orderId };
  }

  it('SL a potom TP: původní SL se zruší a obě nohy se zadají jedním zápisem jako svázaný pár; vyplnění TP zruší SL', async () => {
    const { t, stopId } = await bareWithStop();
    const frames = t.frames();
    const added = await t.run(protect({ kind: 'target', price: 7010 }));
    expect(added).toMatchObject({ ok: true, result: { paired: true } });
    // Kopírka páruje OBĚ nové nohy (10. 12. 2026: bez `stopOrderId` se posun nového SL followerům neposílal).
    const ids = (added as { result: { orderId: string; stopOrderId?: string; targetOrderId?: string } }).result;
    expect(ids.targetOrderId).toBe(ids.orderId);
    expect(ids.stopOrderId).toBeTruthy();
    expect(ids.stopOrderId).not.toBe(ids.orderId);
    expect(t.frames()).toBe(frames + 1); // právě jeden nový zápis (328)
    expect(t.server.orders.get(stopId)!.status).toBe('cancelled');
    await sleep(60);
    const open = [...t.server.orders.values()].filter((o) => o.status === 'open');
    expect(open).toHaveLength(2);
    expect(open.map((o) => o.priceType).sort()).toEqual([1, 4]);
    expect(open.every((o) => o.userTag.startsWith('uiprot-') && o.oco !== undefined && o.side === 2 && o.quantity === 1)).toBe(true);
    expect(open.find((o) => o.priceType === 4)!.triggerPrice).toBe(6980);
    expect(open.find((o) => o.priceType === 1)!.price).toBe(7010);
    const state = t.exec.state();
    expect(state.orders.map((o) => o.role).sort()).toEqual(['stop', 'target']);
    expect(state.blocked).toBeNull();
    // třetí ochrana ne; zrušení jedné nohy u otevřené pozice ne (zmizely by obě); posun ano
    expect(await t.run(protect({ kind: 'target', price: 7012 }))).toMatchObject({ ok: false, sent: false });
    const target = state.orders.find((o) => o.role === 'target')!;
    expect(await t.run({ op: 'cancel', orderId: target.orderId })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/svázané/) });
    expect((await t.run({ op: 'move', orderId: target.orderId, price: 7008 })).ok).toBe(true);
    await sleep(60);
    // TP se vyplní → burza zruší SL, pozice 0, nic nezbylo a nic se nehlásí
    t.server.fill(target.orderId, 7008);
    await sleep(150);
    expect(t.exec.state().positions).toEqual([]);
    expect(t.exec.state().orders).toEqual([]);
    expect(t.exec.state().blocked).toBeNull();
    expect(t.exec.state().closes.at(-1)).toMatchObject({ reason: 'tp', pointsTotal: 18 });
    t.broker.stop();
  });

  it('SL i TP najednou k pozici bez příkazů: jeden zápis, svázaný pár; špatné ceny a pozice s příkazem ne', async () => {
    const t = await setup({ config: { protectiveGraceMs: 40, positionSettleMs: 20, moveConfirmMs: 200 } });
    const both = (extra: Record<string, unknown> = {}) => ({ op: 'protect-pair', clientId: `b${Math.random().toString(36).slice(2, 10)}`, symbol: 'ESZ6', stopPrice: 6980, targetPrice: 7010, ...extra });
    expect(await t.run(both())).toMatchObject({ ok: false, sent: false }); // bez pozice
    const bare = await t.run(entry({ stopPrice: undefined, targetPrice: undefined }));
    await flush();
    t.server.fill((bare as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(80);
    const frames = t.frames();
    expect(await t.run(both({ stopPrice: 7005 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(both({ targetPrice: 6995 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(both({ stopPrice: 6980.1 }))).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(frames);
    expect(await t.run(both())).toMatchObject({ ok: true, result: { paired: true } });
    expect(t.frames()).toBe(frames + 1);
    await sleep(60);
    const open = [...t.server.orders.values()].filter((o) => o.status === 'open');
    expect(open).toHaveLength(2);
    expect(new Set(open.map((o) => o.oco)).size).toBe(1);
    expect(t.exec.state().orders.map((o) => o.role).sort()).toEqual(['stop', 'target']);
    // druhý pár ani další ochrana k pozici s párem ne
    expect(await t.run(both())).toMatchObject({ ok: false, sent: false });
    expect(await t.run(protect())).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });

  it('TP a potom SL funguje stejně', async () => {
    const t = await setup({ config: { protectiveGraceMs: 40, positionSettleMs: 20, moveConfirmMs: 200 } });
    const bare = await t.run(entry({ stopPrice: undefined, targetPrice: undefined }));
    await flush();
    t.server.fill((bare as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(80);
    expect((await t.run(protect({ kind: 'target', price: 7010 }))).ok).toBe(true);
    await sleep(60);
    expect(await t.run(protect({ kind: 'stop', price: 6984 }))).toMatchObject({ ok: true, result: { paired: true } });
    await sleep(60);
    const open = [...t.server.orders.values()].filter((o) => o.status === 'open');
    expect(open.find((o) => o.priceType === 4)!.triggerPrice).toBe(6984);
    expect(open.find((o) => o.priceType === 1)!.price).toBe(7010);
    t.broker.stop();
  });

  it('zrušení původní nohy se nepotvrdí → pár se nezadá, vstupy stojí; nic se neopakuje', async () => {
    const { t, stopId } = await bareWithStop();
    t.server.controls.cancelStuck = true;
    const frames = t.frames();
    const reply = await t.run(protect({ kind: 'target', price: 7010 }));
    expect(reply).toMatchObject({ ok: false, sent: 'unknown', error: expect.stringMatching(/není potvrzené/) });
    expect(t.frames()).toBe(frames);
    expect(t.server.orders.get(stopId)!.status).toBe('open');
    expect(t.exec.state().blocked).toMatch(/^protect-replace-uncertain/);
    t.broker.stop();
  });

  it('burza nový pár odmítne → pozice je bez ochrany: incident, blokace vstupů, žádný další pokus', async () => {
    const { t } = await bareWithStop();
    t.server.controls.rejectNextOrder = 'outside bands';
    const frames = t.frames();
    const reply = await t.run(protect({ kind: 'target', price: 7010 }));
    expect(reply).toMatchObject({ ok: false, sent: 'unknown', error: expect.stringMatching(/BEZ ochrany|není znám/) });
    expect(t.frames()).toBe(frames + 1);
    await sleep(60);
    expect([...t.server.orders.values()].filter((o) => o.status === 'open')).toHaveLength(0);
    expect(t.exec.state().blocked).toMatch(/^protection-removed/);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 1 })]);
    // bez potvrzení další ochrana ne (na burze může pracovat pár, o kterém služba neví)
    expect(await t.run(protect())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/nejistě/) });
    // po potvrzení jde ochranu zadat znovu (jeden SL)
    await t.run({ op: 'ack' });
    expect((await t.run(protect())).ok).toBe(true);
    t.broker.stop();
  });

  it('dva požadavky na druhou nohu současně → právě jeden pár, žádný třetí výstup; vstup během výměny neprojde', async () => {
    const { t } = await bareWithStop();
    const [a, b, c] = await Promise.all([
      t.run(protect({ kind: 'target', price: 7010 })),
      t.run(protect({ kind: 'target', price: 7012 })),
      t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: 6980, targetPrice: 7030 })),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(c).toMatchObject({ ok: false, sent: false });
    await sleep(80);
    const open = [...t.server.orders.values()].filter((o) => o.status === 'open');
    expect(open).toHaveLength(2);
    expect(new Set(open.map((o) => o.oco)).size).toBe(1);
    t.broker.stop();
  });

  it('značka výměny: zapsaná před zrušením, smazaná po úspěchu; po pádu uprostřed ji nová služba ohlásí a drží ochranu do potvrzení', async () => {
    let marker: { symbol: string; at: number } | null = null;
    const writes: Array<string | null> = [];
    const replaceMarker = { read: () => marker, write: (value: { symbol: string; at: number } | null) => { marker = value; writes.push(value?.symbol ?? null); } };
    const { t } = await bareWithStop({ replaceMarker });
    expect((await t.run(protect({ kind: 'target', price: 7010 }))).ok).toBe(true);
    expect(writes).toEqual(['ESZ6', null]);
    t.broker.stop();
    // nová služba najde značku z minulého běhu (pád mezi zrušením a párem)
    marker = { symbol: 'ESZ6', at: 1 };
    const next = await setup({ config: { replaceMarker } });
    await sleep(40);
    expect(next.exec.state().blocked).toMatch(/^protect-replace-interrupted/);
    expect(await next.run(entry())).toMatchObject({ ok: false, sent: false });
    await next.run({ op: 'ack' });
    expect(marker).toBeNull();
    expect(next.exec.state().blocked).toBeNull();
    next.broker.stop();
  });

  it('cena mezitím u stávající ochrany → nic se neruší ani nezadává', async () => {
    const { t, stopId } = await bareWithStop();
    t.setPrice(6979);
    const frames = t.frames();
    expect(await t.run(protect({ kind: 'target', price: 7010 }))).toMatchObject({ ok: false, sent: false });
    expect(t.server.orders.get(stopId)!.status).toBe('open');
    expect(t.frames()).toBe(frames);
    t.broker.stop();
  });
});

describe('místní služba: čekající přikoupení Limitem se po zavření pozice samo zruší', () => {
  const addLimit = (extra: Record<string, unknown> = {}) => entry({ clientId: `add-${Math.random().toString(36).slice(2, 10)}`, orderType: 'Limit', limitPrice: 6985, stopPrice: 6980, targetPrice: 7030, ...extra });
  async function inPosition(pendingAdd = true) {
    const t = await setup({ config: { positionSettleMs: 20, protectiveGraceMs: 40, pendingAdd } });
    t.exec.enableAutomation();
    const first = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    t.server.fill((first as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(120);
    return t;
  }

  it('Limit do otevřené pozice jde jen s označením přikoupení a se stejným SL/TP; označení jinam nepatří', async () => {
    const t = await inPosition();
    const frames = t.frames();
    expect(await t.run(entry({ limitPrice: 6985, stopPrice: 6980, targetPrice: 7030 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/označené/) });
    expect(await t.run(addLimit({ stopPrice: 6978 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(addLimit({ orderType: 'Stop', limitPrice: undefined, triggerPrice: 7010 }))).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(frames);
    const added = await t.run(addLimit());
    expect(added.ok).toBe(true);
    await flush();
    const addId = (added as { result: { orderId: string } }).result.orderId;
    expect(t.server.orders.get(addId)!.userTag.startsWith('ui-add-')).toBe(true);
    // při čekajícím přikoupení další vstup ne
    expect(await t.run(addLimit({ limitPrice: 6984 }))).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
    // bez zapnutí (výchozí stav, skutečný účet) služba přikoupení Limitem odmítne
    const off = await inPosition(false);
    expect(await off.run(addLimit())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/jen na testovacím účtu/) });
    off.broker.stop();
    // bez pozice označení přikoupení neprojde
    const flat = await setup({ config: { pendingAdd: true } });
    expect(await flat.run(addLimit())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/patří jen/) });
    flat.broker.stop();
  });

  it('pozici zavře SL → čekající přikoupení služba sama zruší a zapíše to', async () => {
    const t = await inPosition();
    const added = await t.run(addLimit());
    await flush();
    const addId = (added as { result: { orderId: string } }).result.orderId;
    const stop = [...t.server.orders.values()].find((o) => o.priceType === 4 && o.status === 'open')!;
    t.server.fill(stop.basketId, 6980);
    await sleep(250);
    expect(t.server.orders.get(addId)!.status).toBe('cancelled');
    expect(t.exec.state().orders).toEqual([]);
    expect(t.exec.state().incidents.map((incident) => incident.kind)).toContain('pending-add-cancelled');
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it('zrušení čekajícího přikoupení neprojde → incident, vstupy stojí, další pokus se nedělá', async () => {
    const t = await inPosition();
    const added = await t.run(addLimit());
    await flush();
    const addId = (added as { result: { orderId: string } }).result.orderId;
    t.server.controls.cancelStuck = true;
    const stop = [...t.server.orders.values()].find((o) => o.priceType === 4 && o.status === 'open')!;
    t.server.fill(stop.basketId, 6980);
    await sleep(2_000);
    expect(t.server.orders.get(addId)!.status).toBe('open');
    expect(t.exec.state().blocked).toMatch(/^pending-add-cancel-failed/);
    t.broker.stop();
  });
});

describe('místní služba: částečné zavření přes vlastní TP jedné ochrany', () => {
  async function twoParts() {
    const t = await setup({ config: { positionSettleMs: 20, reduceConfirmMs: 300 } });
    const first = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    t.server.fill((first as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(120);
    return t;
  }
  async function addOne(t: Awaited<ReturnType<typeof twoParts>>) {
    const { positions, brackets } = t.exec.state();
    const expectedPosition = JSON.stringify([positions[0].netQuantity, brackets.filter(b => b.state === 'protected').map(b => b.entryId).sort()]);
    const added = await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: 6980, targetPrice: 7030, expectedPosition }));
    expect(added.ok).toBe(true);
    await flush();
    t.server.fill((added as { result: { orderId: string } }).result.orderId, 7000);
    await sleep(160);
  }

  it('staré přikoupení po zásahu SL nevytvoří nový vstup ani když je účet opět flat', async () => {
    const t = await twoParts();
    try {
      const before = t.exec.state();
      const expectedPosition = JSON.stringify([1, before.brackets.filter(b => b.state === 'protected').map(b => b.entryId)]);
      const stop = before.orders.find(o => o.role === 'stop')!;
      t.server.fill(stop.orderId, stop.price!);
      await flush();
      const count = t.frames();
      const add = entry({ orderType: 'Market', referencePrice: 7000, limitPrice: undefined, stopPrice: 6980, targetPrice: 7030, expectedPosition });
      expect(await t.run(add)).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/od zobrazení/) });
      expect(t.frames()).toBe(count);
      expect(t.exec.state().positions).toEqual([]);
    } finally { t.broker.stop(); }
  });

  it('zmenšení pozice potvrdí až po zrušení původního SL a kontrole ochrany zbytku', async () => {
    const t = await twoParts();
    try {
      await addOne(t);
      const stale = await t.run({ op: 'reduce', clientId: 'old', symbol: 'ESZ6', expectedQuantity: 3 });
      expect(stale).toMatchObject({ ok: false, sent: false });
      const wrongEntry = await t.run({ op: 'reduce', clientId: 'other', symbol: 'ESZ6', expectedEntryId: 'old-entry' });
      expect(wrongEntry).toMatchObject({ ok: false, sent: false });
      t.server.controls.sisterStaysAfterFill = true;
      const pending = t.run({ op: 'reduce', clientId: 'orphan', symbol: 'ESZ6', expectedQuantity: 1 });
      await sleep(50);
      const moved = [...t.server.orders.values()].find(o => o.status === 'open' && o.price === 6998)!;
      t.server.fill(moved.basketId, 6999.75);
      expect(await pending).toMatchObject({ ok: false, sent: 'unknown', error: expect.stringMatching(/sesterského SL/) });
      expect(t.exec.state().blocked).toBeTruthy();
      expect(t.exec.state().positions[0].netQuantity).toBe(1);
      expect(t.exec.state().orders.filter(o => o.role === 'stop')).toHaveLength(2);
    } finally { t.broker.stop(); }
  });

  it('jedna ochrana → nejde; dvě ochrany → jeden zápis na TP za trh, úspěch až po zmenšení pozice', async () => {
    const t = await twoParts();
    expect(await t.run({ op: 'reduce', clientId: 'r0', symbol: 'ESZ6' })).toMatchObject({ ok: false, sent: false });
    await addOne(t);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 2 })]);
    const targets = t.exec.state().orders.filter((o) => o.role === 'target');
    expect(targets).toHaveLength(2);
    const frames = t.frames();
    const pending = t.run({ op: 'reduce', clientId: 'r1', symbol: 'ESZ6' });
    await sleep(60);
    // právě jeden TP je teď za trhem (7000 − 8 ticků = 6998), druhý beze změny; žádný nový příkaz
    const moved = targets.map((o) => t.server.orders.get(o.orderId)!).filter((o) => o.price === 6998);
    expect(moved).toHaveLength(1);
    expect(t.frames()).toBe(frames);
    t.server.fill(moved[0].basketId, 6999.75);
    const reply = await pending;
    expect(reply).toMatchObject({ ok: true, result: { quantity: 1, price: 6998 } });
    await sleep(120);
    const state = t.exec.state();
    expect(state.positions).toEqual([expect.objectContaining({ netQuantity: 1 })]);
    expect(state.orders.filter((o) => o.role === 'stop')).toHaveLength(1);
    expect(state.orders.filter((o) => o.role === 'target')).toHaveLength(1);
    expect(state.blocked).toBeNull();
    t.broker.stop();
  });

  it('výstup se nevyplní do lhůty → výsledek není znám, nic se neopakuje ani nevrací', async () => {
    const t = await twoParts();
    await addOne(t);
    const reply = await t.run({ op: 'reduce', clientId: 'r2', symbol: 'ESZ6' });
    expect(reply).toMatchObject({ ok: false, sent: 'unknown', error: expect.stringMatching(/nevyplnil/) });
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 2 })]);
    expect([...t.server.orders.values()].filter((o) => o.status === 'open' && o.price === 6998)).toHaveLength(1);
    t.broker.stop();
  });

  it('cena výstupu jde od nabídky kupců, ne od posledního obchodu', async () => {
    const quote = { bid: 6997, ask: 7001 };
    const t = await setup({ config: { positionSettleMs: 20, reduceConfirmMs: 120, serverQuote: () => quote } });
    const first = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    t.server.fill((first as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(120);
    await addOne(t);
    await t.run({ op: 'reduce', clientId: 'q1', symbol: 'ESZ6' });
    // 6997 − 8 ticků = 6995
    expect([...t.server.orders.values()].filter((o) => o.status === 'open' && o.price === 6995)).toHaveLength(1);
    t.broker.stop();
  });

  it('pozice klesne kvůli SL druhé části, výstup dál pracuje → žádný úspěch; nejistý krok zastaví další posuny do potvrzení', async () => {
    const t = await twoParts();
    await addOne(t);
    const stops = t.exec.state().orders.filter((o) => o.role === 'stop');
    const pending = t.run({ op: 'reduce', clientId: 'r5', symbol: 'ESZ6' });
    await sleep(60);
    const moved = [...t.server.orders.values()].find((o) => o.status === 'open' && o.price === 6998)!;
    const otherStop = stops.map((o) => t.server.orders.get(o.orderId)!).find((o) => o.parent !== moved.parent)!;
    t.server.fill(otherStop.basketId, 6980);
    expect(await pending).toMatchObject({ ok: false, sent: 'unknown' });
    // stejná zpráva podruhé nic neodešle; posun noh stojí do potvrzení
    expect(await t.run({ op: 'reduce', clientId: 'r5', symbol: 'ESZ6' })).toMatchObject({ ok: false, sent: false });
    const leftStop = t.exec.state().orders.find((o) => o.role === 'stop')!;
    expect(await t.run({ op: 'move', orderId: leftStop.orderId, price: 6978 })).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });

  it('bez čerstvé nabídky a poptávky se částečné zavření neodešle', async () => {
    const t = await setup({ config: { positionSettleMs: 20, serverQuote: () => null } });
    const first = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    t.server.fill((first as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(120);
    await addOne(t);
    const frames = t.frames();
    expect(await t.run({ op: 'reduce', clientId: 'r6', symbol: 'ESZ6' })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/čerstvý obchod/) });
    expect([...t.server.orders.values()].filter((o) => o.status === 'open' && o.priceType === 1 && o.price !== 7030)).toHaveLength(0);
    expect(t.frames()).toBe(frames);
    t.broker.stop();
  });

  it('bez ceny služby a s trhem u SL se nic neodešle', async () => {
    const t = await twoParts();
    await addOne(t);
    t.setPrice(null);
    expect(await t.run({ op: 'reduce', clientId: 'r3', symbol: 'ESZ6' })).toMatchObject({ ok: false, sent: false });
    t.setPrice(6981);
    expect(await t.run({ op: 'reduce', clientId: 'r4', symbol: 'ESZ6' })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/blízko SL/) });
    t.broker.stop();
  });

  it('bez BBO použije částečné zavření přísně čerstvý obchod a při výpadku ceny dál jde zavřít celou pozici', async () => {
    let freshTrade: number | null = 6997.5;
    const t = await setup({ config: { positionSettleMs: 20, reduceConfirmMs: 120, serverQuote: () => null, serverFreshTrade: () => freshTrade } });
    const first = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    t.server.fill((first as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(120);
    await addOne(t);
    const pending = t.run({ op: 'reduce', clientId: 'ft1', symbol: 'ESZ6' });
    await sleep(60);
    // 6997.5 − 8 ticků (2 body) = 6995.5
    const exit = [...t.server.orders.values()].find((o) => o.status === 'open' && o.price === 6995.5);
    expect(exit).toBeDefined();
    t.server.fill(exit!.basketId, 6995.5);
    expect(await pending).toMatchObject({ ok: true });
    // Když chybí i čerstvý obchod (zpožděný proud), částečné zavření se odmítne, ale flatten celou pozici zavře.
    freshTrade = null;
    t.setPrice(null);
    expect(await t.run({ op: 'reduce', clientId: 'ft2', symbol: 'ESZ6' })).toMatchObject({ ok: false, sent: false });
    expect(await t.run({ op: 'flatten', clientId: 'fl-lag', symbol: 'ESZ6' })).toMatchObject({ ok: true });
    t.broker.stop();
  });
});

describe('místní služba: částečné zavření JEDNOHO vstupu s víc kusy (zmenšit ochranu, pak zavřít 1 ks)', () => {
  async function twoContracts() {
    const t = await setup({ config: { positionSettleMs: 20, reduceConfirmMs: 400, protectiveGraceMs: 40 } });
    const placed = await t.run(entry({ quantity: 2, limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    const entryId = (placed as { result: { orderId: string } }).result.orderId;
    t.server.fill(entryId, 6990);
    await sleep(150);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 2 })]);
    return { t, entryId };
  }
  const exitOrder = (t: Awaited<ReturnType<typeof twoContracts>>['t']) => [...t.server.orders.values()].find((o) => o.userTag.startsWith('ui-red-') && o.status === 'open');

  it('2 ks → ochrana na 1 ks → Market 1 ks → pozice 1 ks s ochranou 1 ks, bez incidentu', async () => {
    const { t, entryId } = await twoContracts();
    const pending = t.run({ op: 'reduce', clientId: 'sp1', symbol: 'ESZ6', expectedEntryId: entryId });
    await sleep(120);
    // ochrana už je na 1 ks (obě nohy) a čeká výstup 1 ks
    const legs = [...t.server.orders.values()].filter((o) => o.parent === entryId && o.status === 'open');
    expect(legs.map((o) => o.quantity)).toEqual([1, 1]);
    const exit = exitOrder(t)!;
    expect(exit).toMatchObject({ side: 2, quantity: 1, priceType: 2 });
    t.server.fill(exit.basketId, 6999);
    expect(await pending).toMatchObject({ ok: true, result: { quantity: 1, split: true } });
    await sleep(150);
    const state = t.exec.state();
    expect(state.positions).toEqual([expect.objectContaining({ netQuantity: 1 })]);
    expect(state.orders.filter((o) => o.role === 'stop' || o.role === 'target').map((o) => o.quantity)).toEqual([1, 1]);
    expect(state.blocked).toBeNull();
    expect(t.broker.bracketState(t.broker.accountIds()[0], entryId).state).toBe('protected');
    // zbylý kus zavře TP → vše hotovo, žádný sirotek
    const target = [...t.server.orders.values()].find((o) => o.parent === entryId && o.priceType === 1 && o.status === 'open')!;
    t.server.fill(target.basketId, 7030);
    await sleep(200);
    expect(t.exec.state().positions).toEqual([]);
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it('burza zavření 1 ks odmítne → ochrana kryje 1 ks z 2: incident, vstupy stojí, nic se neopakuje', async () => {
    const { t, entryId } = await twoContracts();
    const frames = t.frames();
    const pending = t.run({ op: 'reduce', clientId: 'sp2', symbol: 'ESZ6', expectedEntryId: entryId });
    await sleep(60);
    t.server.controls.rejectNextOrder = 'outside bands';
    const reply = await pending;
    expect(reply).toMatchObject({ ok: false, sent: 'unknown' });
    expect(t.frames()).toBeLessThanOrEqual(frames + 1);
    expect(t.exec.state().blocked).toMatch(/^reduce-/);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 2 })]);
    // ochrana je opravdu už jen na 1 ks; další posuny noh a přikoupení stojí do potvrzení
    expect([...t.server.orders.values()].filter((o) => o.parent === entryId && o.status === 'open').map((o) => o.quantity)).toEqual([1, 1]);
    expect(await t.run({ op: 'reduce', clientId: 'sp2b', symbol: 'ESZ6', expectedEntryId: entryId })).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });

  it('výstup doběhne až po lhůtě a zbylý kus mezitím zavře SL → záznam ochrany se dopíše, nic nezůstane viset', async () => {
    const { t, entryId } = await twoContracts();
    const reply = await t.run({ op: 'reduce', clientId: 'sp5', symbol: 'ESZ6', expectedEntryId: entryId });
    expect(reply).toMatchObject({ ok: false, sent: 'unknown', error: expect.stringMatching(/není potvrzené/) });
    const exit = exitOrder(t)!;
    const stop = [...t.server.orders.values()].find((o) => o.parent === entryId && o.priceType !== 1 && o.status === 'open')!;
    t.server.fill(stop.basketId, 6980);
    await sleep(80);
    t.server.fill(exit.basketId, 6979);
    await sleep(900);
    expect(t.exec.state().positions).toEqual([]);
    const account = t.broker.accountIds()[0];
    expect(t.broker.executionNet(account, 'ESZ6')).toBe(0);
    expect(t.broker.bracketState(account, entryId).state).not.toBe('unprotected');
    t.broker.stop();
  });

  it('3 ks → 2 → 1: každé dělení zvlášť, ochrana vždy sedí na zbytek', async () => {
    const t = await setup({ config: { positionSettleMs: 20, reduceConfirmMs: 400, protectiveGraceMs: 40, maxQuantity: 3, maxPosition: 3 } });
    const placed = await t.run(entry({ quantity: 3, limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    const entryId = (placed as { result: { orderId: string } }).result.orderId;
    t.server.fill(entryId, 6990);
    await sleep(150);
    for (const [index, left] of [[1, 2], [2, 1]] as const) {
      const pending = t.run({ op: 'reduce', clientId: `sp6-${index}`, symbol: 'ESZ6', expectedEntryId: entryId });
      await sleep(120);
      t.server.fill(exitOrder(t)!.basketId, 6999);
      expect(await pending).toMatchObject({ ok: true, result: { split: true } });
      await sleep(150);
      expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: left })]);
      expect([...t.server.orders.values()].filter((o) => o.parent === entryId && o.status === 'open').map((o) => o.quantity)).toEqual([left, left]);
      expect(t.broker.bracketState(t.broker.accountIds()[0], entryId).state).toBe('protected');
    }
    expect(t.exec.state().blocked).toBeNull();
    expect(await t.run({ op: 'reduce', clientId: 'sp6-3', symbol: 'ESZ6', expectedEntryId: entryId })).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });

  it('Zavřít během částečného zavření: dokud výstup 1 ks pracuje, druhé zavření neodejde (pozice se neobrátí)', async () => {
    const { t, entryId } = await twoContracts();
    const pending = t.run({ op: 'reduce', clientId: 'sp7', symbol: 'ESZ6', expectedEntryId: entryId });
    await sleep(120);
    const exit = exitOrder(t)!;
    const flat = t.run({ op: 'flatten', clientId: 'sp7f', symbol: 'ESZ6' });
    await sleep(200);
    // jediný tržní výstup je ten z dělení; zavírací příkaz bez značky nevznikl
    const markets = [...t.server.orders.values()].filter((o) => o.priceType === 2);
    expect(markets.filter((o) => !o.userTag.startsWith('ui-red-'))).toHaveLength(0);
    t.server.fill(exit.basketId, 6999);
    await pending.catch(() => undefined);
    await flat.catch(() => undefined);
    await sleep(300);
    expect(t.exec.state().positions[0]?.netQuantity ?? 0).toBe(0);
    // právě jedno zavření zbytku (1 ks), nic navíc
    expect([...t.server.orders.values()].filter((o) => o.priceType === 2 && !o.userTag.startsWith('ui-red-')).map((o) => o.quantity)).toEqual([1]);
    t.broker.stop();
  });

  it('vstup s clientId red-… se odmítne (značka výstupu dělení se nesmí dát zaměnit) a stejné dělení podruhé neprojde', async () => {
    const { t, entryId } = await twoContracts();
    expect(await t.run(entry({ clientId: 'red-x1', limitPrice: 6985, stopPrice: 6980, targetPrice: 7030 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/vyhrazený/) });
    const pending = t.run({ op: 'reduce', clientId: 'sp8', symbol: 'ESZ6', expectedEntryId: entryId });
    await sleep(120);
    t.server.fill(exitOrder(t)!.basketId, 6999);
    expect(await pending).toMatchObject({ ok: true });
    expect(await t.run({ op: 'reduce', clientId: 'sp8', symbol: 'ESZ6', expectedEntryId: entryId })).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });

  it('jeden vstup s 1 kusem dál částečně zavřít nejde', async () => {
    const t = await setup({ config: { positionSettleMs: 20 } });
    const placed = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    t.server.fill((placed as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(120);
    expect(await t.run({ op: 'reduce', clientId: 'sp3', symbol: 'ESZ6' })).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });

  it('vypnuté dělení vstupu (skutečný účet): odmítne před prvním zápisem — nic neodejde, ochrana zůstane na 2 ks', async () => {
    const t = await setup({ config: { positionSettleMs: 20, entrySplit: false } });
    const placed = await t.run(entry({ quantity: 2, limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    const entryId = (placed as { result: { orderId: string } }).result.orderId;
    t.server.fill(entryId, 6990);
    await sleep(150);
    const legsBefore = [...t.server.orders.values()].filter((o) => o.parent === entryId && o.status === 'open').map((o) => `${o.basketId}:${o.quantity}`).sort();
    const framesBefore = t.frames();
    expect(await t.run({ op: 'reduce', clientId: 'off1', symbol: 'ESZ6', expectedEntryId: entryId })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/vypnuté/) });
    await sleep(80);
    expect(t.frames()).toBe(framesBefore);
    expect([...t.server.orders.values()].some((o) => o.userTag.startsWith('ui-red-'))).toBe(false);
    expect([...t.server.orders.values()].filter((o) => o.parent === entryId && o.status === 'open').map((o) => `${o.basketId}:${o.quantity}`).sort()).toEqual(legsBefore);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 2 })]);
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });
});

describe('místní služba: přikoupení a posun dvou ochran', () => {
  const add = (extra: Record<string, unknown> = {}) => entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: 6980, targetPrice: 7030, ...extra });
  async function inPosition(config: Record<string, unknown> = {}) {
    const t = await setup({ config: { positionSettleMs: 20, ...config } });
    const first = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    const firstId = (first as { result: { orderId: string } }).result.orderId;
    t.server.fill(firstId, 6990);
    await sleep(120);
    return { t, firstId };
  }

  it('přikoupení: jen Market na stranu pozice se stejnými SL/TP do pozice se SL i TP', async () => {
    const { t } = await inPosition();
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 1 })]);
    const frames = t.frames();
    // Limit, Stop, opačná strana, holý vstup, jiné SL nebo TP → nic neodejde
    expect(await t.run(entry({ limitPrice: 6985, stopPrice: 6980, targetPrice: 7030 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(entry({ orderType: 'Stop', limitPrice: undefined, triggerPrice: 7010, stopPrice: 6980, targetPrice: 7030 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(add({ side: 'Sell', stopPrice: 7030, targetPrice: 6980 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(add({ stopPrice: undefined, targetPrice: undefined }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(add({ stopPrice: 6985 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(add({ targetPrice: 7025 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(add({ targetPrice: undefined }))).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(frames);
    const placed = await t.run(add());
    expect(placed).toMatchObject({ ok: true, result: { stopTicks: 80, targetTicks: 120 } });
    expect(t.frames()).toBe(frames + 1);
    t.broker.stop();
  });

  it('SL pozici zavře během ukládání záměru přikoupení → nic neodejde a rezervace nezůstane', async () => {
    const base = memoryProtectionStore();
    let delay = 0;
    const slow: ProtectionStore = { load: () => base.load(), save: async (state) => { if (delay) await sleep(delay); await base.save(state); } };
    const t = await setup({ config: { positionSettleMs: 20 }, protectionStore: slow });
    const first = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    t.server.fill((first as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(120);
    const stop = t.exec.state().orders.find((o) => o.role === 'stop')!;
    const frames = t.frames();
    delay = 150;
    const pending = t.run(add());
    await sleep(40);
    t.server.fill(stop.orderId, 6980); // SL se vyplní, zatímco adaptér ukládá záměr
    const reply = await pending;
    delay = 0;
    expect(reply).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(frames);
    await sleep(150);
    expect(t.exec.state().positions).toEqual([]);
    // (falešný server po vyplnění SL nezruší sestru TP jako Rithmic → incident osiřelé nohy; potvrdit)
    await t.run({ op: 'ack' });
    // rezervace nezůstala: nový běžný vstup po usazení projde
    const next = await t.run(entry({ limitPrice: 6985, stopPrice: 6975, targetPrice: 7025 }));
    expect((next as { error?: string }).error ?? 'ok').toBe('ok');
    t.broker.stop();
  });

  it('vstup vyplněný po částech (dvě sady SL/TP, Filip 8. 12. 2026): přikoupení jde, pokud sady kryjí celou pozici', async () => {
    const t = await setup({ config: { positionSettleMs: 20, maxQuantity: 10, maxPosition: 10, maxProtectedParts: 20 } });
    const first = await t.run(entry({ quantity: 5, limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    expect(first, JSON.stringify(first)).toMatchObject({ ok: true });
    await flush();
    t.server.fillSplit((first as { result: { orderId: string } }).result.orderId, 6990, [4, 1]);
    await sleep(160);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 5 })]);
    const stops = t.exec.state().orders.filter((o) => o.role === 'stop' && o.status === 'working');
    expect(stops.map((o) => o.quantity).sort()).toEqual([1, 4]);
    const prices = stops.map((o) => o.price);
    const targets = t.exec.state().orders.filter((o) => o.role === 'target' && o.status === 'working').map((o) => o.price);
    // Přikoupení musí nést některou z cen SL/TP pozice (i druhé sady); cizí cena ne.
    expect(await t.run(add({ stopPrice: 6970, targetPrice: targets[0] }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/SL a TP pozice/) });
    const reply = await t.run(add({ stopPrice: prices[1], targetPrice: targets[1] }));
    expect(reply, JSON.stringify(reply)).toMatchObject({ ok: true });
    t.broker.stop();
  });

  it('vstup vyplněný po částech se sadami daleko od sebe: přikoupení odmítnuto (nejdřív srovnat posunem); strop částí platí', async () => {
    const t = await setup({ config: { positionSettleMs: 20, maxQuantity: 10, maxPosition: 10, maxProtectedParts: 20, scaleInSpreadTicks: 0 } });
    const first = await t.run(entry({ quantity: 5, limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    t.server.fillSplit((first as { result: { orderId: string } }).result.orderId, 6990, [4, 1]);
    await sleep(160);
    const stop = t.exec.state().orders.find((o) => o.role === 'stop' && o.status === 'working')!.price;
    const target = t.exec.state().orders.find((o) => o.role === 'target' && o.status === 'working')!.price;
    expect(await t.run(add({ stopPrice: stop, targetPrice: target }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/liší víc, než dovoluje skluz/) });
    t.broker.stop();
    const capped = await setup({ config: { positionSettleMs: 20, maxQuantity: 10, maxPosition: 10, maxProtectedParts: 1 } });
    const one = await capped.run(entry({ quantity: 5, limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    capped.server.fillSplit((one as { result: { orderId: string } }).result.orderId, 6990, [4, 1]);
    await sleep(160);
    const s2 = capped.exec.state().orders.find((o) => o.role === 'stop' && o.status === 'working')!.price;
    const t2 = capped.exec.state().orders.find((o) => o.role === 'target' && o.status === 'working')!.price;
    expect(await capped.run(add({ stopPrice: s2, targetPrice: t2 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/1 část/) });
    capped.broker.stop();
  });

  it('přikoupení nejde do pozice bez ochrany, se samostatnou ochranou ani těsně po vyplnění', async () => {
    const bare = await setup({ config: { positionSettleMs: 20 } });
    const placed = await bare.run(entry({ stopPrice: undefined, targetPrice: undefined }));
    await flush();
    bare.server.fill((placed as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(120);
    expect(await bare.run(add())).toMatchObject({ ok: false, sent: false });
    bare.broker.stop();
    // výchozí usazení 1 s → hned po vyplnění ne
    const fresh = await setup();
    const first = await fresh.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 }));
    await flush();
    fresh.server.fill((first as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(120);
    const reply = await fresh.run(add());
    expect(reply).toMatchObject({ ok: false, sent: false });
    expect((reply as { error: string }).error).toMatch(/právě mění/);
    fresh.broker.stop();
  });

  it('dvě ochrany: posun jedné nohy ne, posun obou najednou ano; změněný stav a nejistota další posun zastaví', async () => {
    const { t } = await inPosition({ moveConfirmMs: 200 });
    const placed = await t.run(add());
    await flush();
    t.server.fill((placed as { result: { orderId: string } }).result.orderId, 7000);
    await sleep(160);
    const state = t.exec.state();
    expect(state.positions).toEqual([expect.objectContaining({ netQuantity: 2 })]);
    const stops = state.orders.filter((o) => o.role === 'stop');
    expect(stops).toHaveLength(2);
    const expect2 = stops.map((o) => ({ orderId: o.orderId, price: o.price! }));
    // jedna z více noh přes `move` ne
    expect(await t.run({ op: 'move', orderId: stops[0].orderId, price: 6985 })).toMatchObject({ ok: false, sent: false });
    // špatné „co jsem viděl" (jen jedna noha, nebo jiná cena) ne
    expect(await t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6985, expect: expect2.slice(0, 1) })).toMatchObject({ ok: false, sent: false });
    expect(await t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6985, expect: expect2.map((item) => ({ ...item, price: item.price + 1 })) })).toMatchObject({ ok: false, sent: false });
    // špatná strana trhu ne
    expect(await t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 7005, expect: expect2 })).toMatchObject({ ok: false, sent: false });
    const moved = await t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6985, expect: expect2 });
    expect(moved.ok).toBe(true);
    await sleep(60);
    expect(t.exec.state().orders.filter((o) => o.role === 'stop').map((o) => o.price)).toEqual([6985, 6985]);
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });
});

describe('místní služba: posun, incidenty, stav', () => {
  it('posun jde jen u SL/TP vlastního vstupu a vlastního Limitu; cizí příkaz a cena mimo krok ne', async () => {
    const t = await setup();
    const placed = await t.run(entry());
    await flush();
    const entryId = (placed as { result: { orderId: string } }).result.orderId;
    // čekající vstup s ochranou: jde posunout jen cena (změřeno 17. 11. — 314 zachová vzdálenosti SL/TP)
    expect(await t.run({ op: 'move', orderId: entryId, price: 6985.1 })).toMatchObject({ ok: false, sent: false });
    const sentBefore = t.server.orders.get(entryId)!;
    expect((await t.run({ op: 'move', orderId: entryId, price: 6985 })).ok).toBe(true);
    await sleep(60);
    expect(t.server.orders.get(entryId)!.price).toBe(6985);
    expect(t.server.orders.get(entryId)!.priceType).toBe(sentBefore.priceType);
    expect(t.exec.state().orders.find((o) => o.orderId === entryId)).toMatchObject({ role: 'entry', price: 6985 });
    t.server.fill(entryId, 6990);
    await sleep(80);
    // po vyplnění už se cena vstupu nemění
    expect(await t.run({ op: 'move', orderId: entryId, price: 6980 })).toMatchObject({ ok: false, sent: false });
    const state = t.exec.state();
    const stop = state.orders.find((o) => o.role === 'stop')!;
    const target = state.orders.find((o) => o.role === 'target')!;
    expect(await t.run({ op: 'move', orderId: stop.orderId, price: 6975.1 })).toMatchObject({ ok: false, sent: false });
    expect((await t.run({ op: 'move', orderId: stop.orderId, price: 6975 })).ok).toBe(true);
    expect((await t.run({ op: 'move', orderId: target.orderId, price: 7015 })).ok).toBe(true);
    await sleep(60);
    const serverStop = t.server.orders.get(stop.orderId)!;
    expect(serverStop.priceType).toBe(4); // stále stop, žádná změna typu
    expect(serverStop.triggerPrice).toBe(6975);
    // cizí příkaz (bez naší značky)
    t.server.orders.set('900', { basketId: '900', accountId: 'ACC1', userTag: 'cizi', symbol: 'ESZ6', exchange: 'CME', side: 1, priceType: 3, quantity: 1, price: 6900, triggerPrice: 6905, status: 'open', filled: 0 });
    t.server.notifyLive('900', 1);
    await flush();
    expect(await t.run({ op: 'move', orderId: '900', price: 6895 })).toMatchObject({ ok: false, sent: false });
    // cizí příkaz služba ani neruší (to, že ho graf jen zobrazuje, není pojistka služby)
    expect(await t.run({ op: 'cancel', orderId: '900' })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/cizí/) });
    expect(t.server.orders.get('900')!.status).toBe('open');
    // cizí příkaz se ve stavu NIKDY netváří jako vstup, SL nebo TP této appky
    expect(t.exec.state().orders.find((o) => o.orderId === '900')).toMatchObject({ role: 'other', limitPrice: 6900 });
    t.broker.stop();
  });

  it('posun čekajícího vstupu s ochranou: víc kusů jen daleko od trhu, jen s cenou služby, ne přes trh', async () => {
    const t = await setup();
    const two = await t.run(entry({ quantity: 2 }));
    await flush();
    const twoId = (two as { result: { orderId: string } }).result.orderId;
    const before = t.server.orders.get(twoId)!.price;
    // 2 kusy: nová cena 4 kroky od trhu → neodejde (mohl by se částečně vyplnit během změny; od 4. 12. dál než 8 kroků jde)
    expect(await t.run({ op: 'move', orderId: twoId, price: 6999 })).toMatchObject({ ok: false, sent: false });
    await t.run({ op: 'cancel', orderId: twoId });
    await sleep(60);
    const one = await t.run(entry());
    await flush();
    const oneId = (one as { result: { orderId: string } }).result.orderId;
    // přes trh (cena služby 7000, nákup nad ní)
    expect(await t.run({ op: 'move', orderId: oneId, price: 7001 })).toMatchObject({ ok: false, sent: false });
    // služba nemá cenu → neodesílá (ne „raději pustit")
    t.setPrice(null);
    expect(await t.run({ op: 'move', orderId: oneId, price: 6985 })).toMatchObject({ ok: false, sent: false });
    expect(t.server.orders.get(oneId)!.price).toBe(6990);
    expect(before).toBe(6990);
    t.broker.stop();
  });

  it('samostatná ochrana: jen jeden SL nebo jeden TP k pozici bez příkazů, na správné straně trhu; posun jen ceny', async () => {
    const t = await setup({ config: { protectiveGraceMs: 40, positionSettleMs: 20 } });
    const protect = (extra: Record<string, unknown> = {}) => ({ op: 'protect', clientId: `p${Math.random().toString(36).slice(2, 10)}`, symbol: 'ESZ6', kind: 'stop', price: 6980, ...extra });
    // bez pozice ne
    expect(await t.run(protect())).toMatchObject({ ok: false, sent: false });
    const bare = await t.run(entry({ stopPrice: undefined, targetPrice: undefined }));
    await flush();
    const entryId = (bare as { result: { orderId: string } }).result.orderId;
    // čekající vstup = pracující příkaz → ochrana ne (a pozice ještě není)
    expect(await t.run(protect())).toMatchObject({ ok: false, sent: false });
    t.server.fill(entryId, 6990);
    await sleep(80);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ symbol: 'ESZ6', netQuantity: 1 })]);
    // hned po vyplnění ne (pozice se usazuje) — s výchozí lhůtou 1 s by to teď odmítl; tady je zkrácená
    const frames = t.frames();
    // špatná strana trhu (cena služby 7000): SL nad trhem, TP pod trhem; mimo krok; bez ceny služby
    expect(await t.run(protect({ price: 7005 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(protect({ kind: 'target', price: 6995 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(protect({ price: 6980.1 }))).toMatchObject({ ok: false, sent: false });
    t.setPrice(null);
    expect(await t.run(protect())).toMatchObject({ ok: false, sent: false });
    t.setPrice(7000);
    expect(t.frames()).toBe(frames);
    const placed = await t.run(protect());
    expect(placed.ok).toBe(true);
    await sleep(60);
    const stopId = (placed as { result: { orderId: string } }).result.orderId;
    const sent = t.server.orders.get(stopId)!;
    expect(sent).toMatchObject({ side: 2, quantity: 1, priceType: 4, triggerPrice: 6980 });
    expect(sent.userTag.startsWith('uiprot-')).toBe(true);
    expect(t.exec.state().orders.find((o) => o.orderId === stopId)).toMatchObject({ role: 'stop', price: 6980 });
    // druhý SL k pozici se SL ne (TP jde — viz svázaný pár níže)
    expect(await t.run(protect({ price: 6975 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/už SL má/) });
    expect(t.frames()).toBe(frames + 1);
    // při pracující ochraně další vstup ne (služba, nejen obrazovka)
    expect(await t.run(entry({ side: 'Sell', limitPrice: 7010, stopPrice: 7020, targetPrice: 6995 }))).toMatchObject({ ok: false, sent: false });
    // posun na špatnou stranu trhu nebo bez ceny služby ne
    expect(await t.run({ op: 'move', orderId: stopId, price: 7005 })).toMatchObject({ ok: false, sent: false });
    t.setPrice(null);
    expect(await t.run({ op: 'move', orderId: stopId, price: 6985 })).toMatchObject({ ok: false, sent: false });
    t.setPrice(7000);
    // posun: jen cena, typ zůstává stop
    expect((await t.run({ op: 'move', orderId: stopId, price: 6985 })).ok).toBe(true);
    await sleep(60);
    expect(t.server.orders.get(stopId)).toMatchObject({ priceType: 4, triggerPrice: 6985, quantity: 1 });
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it('ochrana se nezadá těsně po vyplnění ani k pozici ze vstupu s ochranou', async () => {
    const t = await setup();
    const withLegs = await t.run(entry());
    await flush();
    t.server.fill((withLegs as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(80);
    // výchozí usazení 1 s + otevřený bracket → odmítnuto bez odeslání
    const frames = t.frames();
    expect(await t.run({ op: 'protect', clientId: 'late1', symbol: 'ESZ6', kind: 'stop', price: 6980 })).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(frames);
    t.broker.stop();
    const bare = await setup();
    const placed = await bare.run(entry({ stopPrice: undefined, targetPrice: undefined }));
    await flush();
    bare.server.fill((placed as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(80);
    const reply = await bare.run({ op: 'protect', clientId: 'late2', symbol: 'ESZ6', kind: 'stop', price: 6980 });
    expect(reply).toMatchObject({ ok: false, sent: false });
    expect((reply as { error: string }).error).toMatch(/právě mění/);
    bare.broker.stop();
  });

  it('vyplnění samostatné ochrany není incident (pořadí zpráv o pozici a příkazu nerozhoduje)', async () => {
    const t = await setup({ config: { protectiveGraceMs: 60, positionSettleMs: 20 } });
    const bare = await t.run(entry({ stopPrice: undefined, targetPrice: undefined }));
    await flush();
    t.server.fill((bare as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(80);
    const placed = await t.run({ op: 'protect', clientId: 'fill1', symbol: 'ESZ6', kind: 'target', price: 7010 });
    const targetId = (placed as { result: { orderId: string } }).result.orderId;
    await sleep(100);
    t.server.fill(targetId, 7010);
    await sleep(200);
    const state = t.exec.state();
    expect(state.positions).toEqual([]);
    expect(state.blocked).toBeNull();
    expect(state.incidents.some((incident) => incident.kind === 'protective-order-mismatch')).toBe(false);
    t.broker.stop();
  });

  it('samostatná ochrana bez pozice zastaví nové vstupy a nic sama nemění', async () => {
    const t = await setup({ config: { protectiveGraceMs: 40, positionSettleMs: 20 } });
    const bare = await t.run(entry({ stopPrice: undefined, targetPrice: undefined }));
    await flush();
    t.server.fill((bare as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(80);
    const placed = await t.run({ op: 'protect', clientId: 'orph1', symbol: 'ESZ6', kind: 'target', price: 7010 });
    expect(placed.ok).toBe(true);
    await sleep(60);
    const targetId = (placed as { result: { orderId: string } }).result.orderId;
    expect(t.server.orders.get(targetId)).toMatchObject({ side: 2, priceType: 1, price: 7010 });
    // pozici zavře někdo jiný (cizí Market) → TP zůstane pracovat bez pozice
    t.server.orders.set('901', { basketId: '901', accountId: 'ACC1', userTag: 'cizi', symbol: 'ESZ6', exchange: 'CME', side: 2, priceType: 2, quantity: 1, price: 0, triggerPrice: 0, status: 'open', filled: 0 });
    t.server.notifyLive('901', 1);
    t.server.fill('901', 7000);
    // žádná další zpráva o příkazu nepřijde — nesoulad musí ohlásit časovač, ne příští událost
    await sleep(220);
    const state = t.exec.state();
    expect(state.blocked).toMatch(/protective-order-mismatch/);
    expect(t.server.orders.get(targetId)!.status).toBe('open');
    expect(await t.run(entry())).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });

  it('kritický incident zastaví nové vstupy, dokud ho obsluha nepotvrdí; zavření jde dál', async () => {
    const t = await setup();
    t.server.controls.legsNeverAppear = true;
    const placed = await t.run(entry());
    await flush();
    t.server.fill((placed as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(150);
    expect(t.exec.state().blocked).toMatch(/bracket-legs-missing/);
    expect(await t.run(entry())).toMatchObject({ ok: false, sent: false });
    expect((await t.run({ op: 'flatten', clientId: 'f1', symbol: 'ESZ6' })).ok).toBe(true);
    expect((await t.run({ op: 'ack' })).ok).toBe(true);
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it('stav pro appku: role čar, odmítnutí s důvodem, po obnově spojení nová pravda', async () => {
    const t = await setup();
    t.server.controls.rmsRejectNextOrder = 'Rejected at RMS - Loss limit';
    const rejected = await t.run(entry({ clientId: 'rej-1' }));
    await sleep(40);
    expect(rejected.ok).toBe(true); // „přijato" není důkaz — odmítnutí přijde jako událost
    expect(t.exec.state().rejections.at(-1)).toMatchObject({ tag: 'ui-rej-1' });
    expect(t.exec.state().orders).toEqual([]);
    const placed = await t.run(entry());
    await flush();
    t.server.fill((placed as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(80);
    const roles = t.exec.state().orders.map((o) => o.role).sort();
    expect(roles).toEqual(['stop', 'target']);
    expect(t.exec.state().positions).toEqual([{ symbol: 'ESZ6', netQuantity: 1, averagePrice: 6990 }]);
    t.broker.stop();
  });
});

describe('Rithmic live — pořadí zpráv o pozici, vyplnění a cizí pokyny', () => {
  const consent = { requireStop: true, problem: () => null };

  it('samotné potvrzení vyplnění nesmí po 5 s uvolnit místo pro druhý vstup', async () => {
    let now = Date.now();
    const t = await setup({ liveEnvironment: true, config: { maxPosition: 1, liveTrading: consent, now: () => now } });
    try {
      const first = await t.run(entry());
      expect(first.ok).toBe(true);
      await flush();
      const id = (first as { result: { orderId: string } }).result.orderId;
      const order = t.server.orders.get(id)!;
      order.filled = 1;
      order.status = 'complete';
      t.server.positions.set('ACC1|ESZ6', 1);
      // Order plant už dodal 351 COMPLETE/F. Burzovní 352 FILL a pozice z PnL plantu dosud nepřišly.
      for (const socket of t.server.sockets.filter(s => s.readyState === 1 && s.infra === 2)) {
        socket.push(351, {
          account_id: 'ACC1', basket_id: id, user_tag: order.userTag, symbol: 'ESZ6', exchange: 'CME',
          transaction_type: 1, price_type: 1, price: 6990, quantity: 1, total_fill_size: 1,
          total_unfilled_size: 0, notify_type: 15, status: 'complete', completion_reason: 'F',
        });
      }
      await flush();
      expect(t.exec.state().orders.some(o => o.orderId === id)).toBe(false);
      expect(await t.run(entry())).toMatchObject({ ok: false, sent: false });
      now += 5_100;
      expect(await t.run(entry())).toMatchObject({ ok: false, sent: false });
      expect(t.frames()).toBe(1);
    } finally {
      t.broker.stop();
    }
  });

  it('cizí čekající nákup zůstává cizí i se značkou začínající písmeny ui', async () => {
    const t = await setup({ liveEnvironment: true, config: { maxPosition: 1, liveTrading: consent } });
    try {
      t.server.orders.set('900', {
        basketId: '900', accountId: 'ACC1', userTag: 'uiExternal', symbol: 'ESZ6', exchange: 'CME',
        side: 1, priceType: 1, quantity: 1, price: 6900, status: 'open', filled: 0,
      });
      t.server.notifyLive('900', 1);
      await flush();
      expect(t.exec.state().orders.find(o => o.orderId === '900')).toMatchObject({ role: 'other', status: 'working' });
      expect(await t.run(entry())).toMatchObject({ ok: false, sent: false });
      expect(t.frames()).toBe(0);
    } finally {
      t.broker.stop();
    }
  });

  it('Limit se při ukládání záměru dostane přes trh, žádný zápis neodejde', async () => {
    const store = memoryProtectionStore();
    let pause = false;
    let started: () => void;
    let resume: () => void;
    const saving = new Promise<void>(resolve => { started = resolve; });
    const released = new Promise<void>(resolve => { resume = resolve; });
    const t = await setup({ protectionStore: {
      load: () => store.load(),
      save: async state => {
        if (pause) { started(); await released; }
        await store.save(state);
      },
    } });
    try {
      pause = true;
      const pending = t.run(entry());
      await saving;
      t.setPrice(6989);
      resume();
      expect(await pending).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/přes trh/) });
      expect(t.frames()).toBe(0);
    } finally { resume(); t.broker.stop(); }
  });

  it('zpráva bez množství pozice zastaví vstup do další určité zprávy', async () => {
    const t = await setup();
    try {
      for (const socket of t.server.sockets.filter(s => s.readyState === 1 && s.infra === 4)) {
        socket.push(450, { account_id: 'ACC1', symbol: 'ESZ6', exchange: 'CME' });
      }
      await flush();
      expect(await t.run(entry())).toMatchObject({ ok: false, sent: false });
      expect(t.frames()).toBe(0);
      t.server.pushLivePosition('ACC1', 'ESZ6', 0);
      await flush();
      expect((await t.run(entry())).ok).toBe(true);
    } finally { t.broker.stop(); }
  });

  it('pozice +1 před detaily vstupního fillu nezanechá po zavření na SL fiktivní kontrakt', async () => {
    let now = Date.now();
    const t = await setup({ liveEnvironment: true, config: { maxPosition: 1, liveTrading: consent, now: () => now } });
    try {
      const first = await t.run(entry());
      expect(first.ok).toBe(true);
      await flush();
      t.server.pushLivePosition('ACC1', 'ESZ6', 1);
      await flush();
      t.server.fill((first as { result: { orderId: string } }).result.orderId, 6990);
      await flush();
      const stop = t.exec.state().orders.find(o => o.role === 'stop')!;
      t.server.fill(stop.orderId, 6980);
      await flush();
      now += 5_100;
      expect(t.server.positions.get('ACC1|ESZ6')).toBe(0);
      expect(t.exec.state().closes.at(-1)).toMatchObject({ quantity: 1, pointsTotal: -10, reason: 'sl' });
      expect(t.exec.state()).toMatchObject({ positions: [], orders: [], blocked: null });
      expect(await t.run(entry())).toMatchObject({ ok: true });
    } finally {
      t.broker.stop();
    }
  });
});

it('checks directional RMS again before writing and permits three when allowed', async () => {
  let checks = 0;
  const t = await setup({ config: { maxQuantity: 20, maxPosition: 20, quantityLimits: () => (++checks === 2 ? null : { buy: 6, sell: 2, order: 4 }) } });
  try {
    expect(await t.run(entry({ quantity: 3 }))).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(0);
    expect(await t.run(entry({ quantity: 5 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(entry({ quantity: 3, side: 'Sell', limitPrice: 7010, stopPrice: 7020, targetPrice: 6970 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(entry({ quantity: 3 }))).toMatchObject({ ok: true });
    expect(t.frames()).toBe(1);
  } finally { t.broker.stop(); }
});

it('recovers a pending close after service restart and a confirmed flat snapshot', async () => {
  type Store = NonNullable<LocalExecConfig['closeStore']>;
  let saved: ReturnType<Store['load']> = null;
  const store: Store = { load: () => saved, save: (_, data) => { saved = structuredClone(data); } };
  const protectionStore = memoryProtectionStore();
  const t = await setup({ config: { closeStore: store }, protectionStore });
  try {
    const placed = await t.run(entry());
    await flush();
    t.server.fill((placed as {result: {orderId: string}}).result.orderId, 6990);
    await sleep(120);
    const stop = t.exec.state().orders.find(o => o.role === 'stop')!;
    t.server.controls.muteLivePositions = true;
    t.server.fill(stop.orderId, 6980);
    await sleep(60);
    expect(store.load('ACC1')?.pending).toHaveLength(1);
    expect(t.exec.state().closes).toEqual([]);
    t.exec.detach();
    t.broker.stop();
    t.server.controls.muteLivePositions = false;
    const after = await setup({ server: t.server, registryStore: t.registryStore, protectionStore, config: { closeStore: store } });
    try {
      expect(after.exec.state().closes).toHaveLength(1);
      expect(after.exec.state().closes[0]).toMatchObject({ pointsTotal: -10, quantity: 1 });
      expect(store.load('ACC1')?.pending).toHaveLength(0);
    } finally { after.exec.detach(); after.broker.stop(); }
  } finally { t.exec.detach(); t.broker.stop(); }
});

it('restores a three-contract open position and both protective legs after a broker reconnect', async () => {
  const t = await setup({ config: { maxQuantity: 10, maxPosition: 10, quantityLimits: () => ({ buy: 10, sell: 10, order: 10 }) } });
  try {
    const placed = await t.run(entry({ quantity: 3 }));
    expect(placed).toMatchObject({ ok: true });
    await flush();
    t.server.fill((placed as {result: {orderId: string}}).result.orderId, 6990);
    await sleep(100);
    const protections = () => t.exec.state().orders.filter(o => o.role === 'stop' || o.role === 'target').map(o => [o.orderId, o.quantity]).sort();
    const before = protections();
    expect(before).toHaveLength(2);
    const writes = t.frames();
    t.server.sockets.find(s => s.readyState === 1 && s.infra === 2)!.drop();
    await sleep(220);
    expect(t.broker.isConnected()).toBe(true);
    expect(t.exec.state().positions).toMatchObject([{ symbol: 'ESZ6', netQuantity: 3 }]);
    expect(protections()).toEqual(before);
    expect(t.frames()).toBe(writes);
  } finally { t.exec.detach(); t.broker.stop(); }
});

it('zrušení po výpadku ověří jen z kladného nálezu zrušeného původního příkazu bez plnění', async () => {
  const t = await setup();
  try {
    const result = await t.run(entry());
    const orderId = (result as { result: {orderId: string} }).result.orderId;
    const query = { originalOp: 'cancel', account: 'ACC1', symbol: 'ESZ6', orderId };
    await flush();
    expect(await commandStatus(t.broker, query, 'ESZ6')).toBeNull();
    expect(await t.run({ op: 'cancel', orderId })).toMatchObject({ ok: true });
    await flush();
    const writes = t.server.received.filter(m => m.templateId === 316).length;
    expect(await commandStatus(t.broker, query, 'ESZ6')).toMatchObject({ orderId, status: 'canceled', filled: 0 });
    expect(await commandStatus(t.broker, { ...query, account: 'other' }, 'ESZ6')).toBeNull();
    expect(await commandStatus(t.broker, { ...query, orderId: '99999' }, 'ESZ6')).toBeNull();
    t.server.orders.get(orderId)!.filled = 1;
    expect(await commandStatus(t.broker, query, 'ESZ6')).toBeNull();
    expect(t.server.received.filter(m => m.templateId === 316)).toHaveLength(writes);
  } finally { t.broker.stop(); }
});

// Filip 26. 11. 2026: víc čekajících vstupů najednou, každý s libovolnou kombinací SL/TP; totéž do otevřené pozice.
describe('místní služba: víc čekajících vstupů a části pozice s různou ochranou (multiEntry)', () => {
  const multi = { multiEntry: true, pendingAdd: true, bareAdd: true, maxQuantity: 10, maxPosition: 10, maxProtectedParts: 20, positionSettleMs: 20, protectiveGraceMs: 60 };
  const idOf = (reply: unknown) => (reply as { result: { orderId: string } }).result.orderId;
  const place = async (t: Awaited<ReturnType<typeof setup>>, extra: Record<string, unknown> = {}) => {
    const reply = await t.run(entry(extra));
    expect(reply, JSON.stringify(reply)).toMatchObject({ ok: true });
    await flush();
    await sleep(60);
    return idOf(reply);
  };
  const fill = async (t: Awaited<ReturnType<typeof setup>>, orderId: string, price: number) => { t.server.fill(orderId, price); await sleep(170); };
  const working = (t: Awaited<ReturnType<typeof setup>>, role: string) => t.exec.state().orders.filter((o) => o.status === 'working' && o.role === role);
  const add = (extra: Record<string, unknown> = {}) => ({ clientId: `add-${Math.random().toString(36).slice(2, 10)}`, ...extra });

  it('tři čekající Limity z nuly: se SL i TP, jen se SL, bez obou; opačná strana neodejde', async () => {
    const t = await setup({ config: multi });
    await place(t, { limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 });
    await place(t, { limitPrice: 6985, stopPrice: 6975, targetPrice: undefined });
    await place(t, { limitPrice: 6980, stopPrice: undefined, targetPrice: undefined });
    expect(working(t, 'entry')).toHaveLength(3);
    expect(working(t, 'entry').map((o) => [o.plannedStop, o.plannedTarget])).toEqual(expect.arrayContaining([[6980, 7010], [6975, undefined], [undefined, undefined]]));
    const frames = t.frames();
    expect(await t.run(entry({ side: 'Sell', limitPrice: 7010, stopPrice: 7020, targetPrice: 6990 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/opačné straně/) });
    expect(t.frames()).toBe(frames);
    t.broker.stop();
  });

  it('strop počtu čekajících vstupů a strop množství platí i pro víc vstupů', async () => {
    const t = await setup({ config: { ...multi, maxProtectedParts: 2, maxPosition: 3 } });
    await place(t, { limitPrice: 6990 });
    await place(t, { limitPrice: 6985 });
    expect(await t.run(entry({ limitPrice: 6984 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/strop 2/) });
    t.broker.stop();
    const sized = await setup({ config: { ...multi, maxPosition: 3 } });
    await place(sized, { limitPrice: 6990, quantity: 2 });
    expect(await sized.run(entry({ limitPrice: 6985, quantity: 2 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/strop 3/) });
    await place(sized, { limitPrice: 6985, quantity: 1 });
    sized.broker.stop();
  });

  it('bez přepínače zůstává jeden čekající vstup', async () => {
    const t = await setup({ config: { maxQuantity: 10, maxPosition: 10 } });
    await place(t, { limitPrice: 6990 });
    expect(await t.run(entry({ limitPrice: 6985 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/čeká jiný vstup/) });
    t.broker.stop();
  });

  it('do otevřené pozice jde Limit s jinými SL/TP, Stop jen s TP i holý Market; čekající nesou vazbu na pozici', async () => {
    const t = await setup({ config: multi });
    const first = await place(t, { limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 });
    await fill(t, first, 6990);
    const limit = await place(t, add({ limitPrice: 6985, stopPrice: 6970, targetPrice: 7030 }));
    const stop = await place(t, add({ orderType: 'Stop', limitPrice: undefined, triggerPrice: 7010, stopPrice: undefined, targetPrice: 7040 }));
    expect(t.server.orders.get(limit)?.userTag).toMatch(/^ui-add-/);
    expect(t.server.orders.get(stop)?.userTag).toMatch(/^ui-add-/);
    // Čekající vstup do pozice bez označení vazby neodejde (po zavření pozice by se sám nezrušil).
    expect(await t.run(entry({ limitPrice: 6984, stopPrice: 6970, targetPrice: 7030 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/označené jako přikoupení/) });
    const market = await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: undefined, targetPrice: undefined }));
    expect(market).toMatchObject({ ok: true });
    await flush();
    await fill(t, idOf(market), 7000);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 2 })]);
    expect(t.exec.state().blocked).toBeNull();
    // Proti pozici vstup dál nejde.
    expect(await t.run(entry({ side: 'Sell', limitPrice: 7020, stopPrice: 7030, targetPrice: 7000 }))).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });

  it('žebříkový vstup zadaný z nuly jde po otevření pozice posunout a vazbu na pozici nezíská', async () => {
    const t = await setup({ config: multi });
    const first = await place(t, { limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 });
    const second = await place(t, { limitPrice: 6985, stopPrice: 6975, targetPrice: 7010 });
    await fill(t, first, 6990);
    const moved = await t.run({ op: 'replace-entry', clientId: 'ladder-move', orderId: second, price: 6984 });
    expect(moved).toMatchObject({ ok: true });
    await flush();
    await sleep(80);
    const entries = working(t, 'entry');
    expect(entries).toHaveLength(1);
    expect(entries[0].price).toBe(6984);
    expect(entries[0].tag?.startsWith('ui-add-')).toBe(false);
    t.broker.stop();
  });

  it('pozice se zavře a vstup z nuly dál čeká: výstraha (nic se samo neruší); přikoupení se zruší', async () => {
    const t = await setup({ config: multi });
    t.exec.enableAutomation(); // samočinné rušení přikoupení zapíná spouštěč až po potvrzení účtu
    const first = await place(t, { limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 });
    const ladder = await place(t, { limitPrice: 6970, stopPrice: undefined, targetPrice: undefined });
    await fill(t, first, 6990);
    const linked = await place(t, add({ limitPrice: 6975, stopPrice: 6965, targetPrice: 7010 }));
    const stopLeg = [...t.server.orders.values()].find((o) => o.priceType === 4 && o.status === 'open')!;
    t.server.fill(stopLeg.basketId, 6980);
    await sleep(900);
    expect(t.exec.state().positions.filter((p) => p.netQuantity !== 0)).toHaveLength(0);
    expect(t.exec.state().incidents.map((i) => i.kind)).toContain('entries-working-after-close');
    expect(t.server.orders.get(ladder)!.status).toBe('open');
    expect(t.server.orders.get(linked)!.status).not.toBe('open');
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it('části jen se SL a jen s TP: když pozici zmenší něco zvenčí, hlídač ohlásí přesah (součet expozic vstupů)', async () => {
    const t = await setup({ config: multi });
    const a = await place(t, { limitPrice: 6990, stopPrice: 6980, targetPrice: undefined });
    await fill(t, a, 6990);
    const b = await place(t, add({ limitPrice: 6985, stopPrice: undefined, targetPrice: 7030 }));
    await fill(t, b, 6985);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 2 })]);
    await sleep(200);
    expect(t.exec.state().blocked).toBeNull(); // bez přesahu hlídač mlčí
    t.server.controls.muteLivePositions = true;
    t.server.pushLivePosition('ACC1', 'ESZ6', 1); // SL 1 ≤ 1 i TP 1 ≤ 1, ale obě nohy dohromady by pozici obrátily
    await sleep(400);
    expect(t.exec.state().blocked).toMatch(/^protection-exceeds-position/);
    t.broker.stop();
  });

  it('posun jedné nohy u pozice s víc částmi: druhá část zůstává; špatná strana trhu neodejde', async () => {
    const t = await setup({ config: multi });
    const a = await place(t, { limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 });
    await fill(t, a, 6990);
    const b = await place(t, add({ limitPrice: 6985, stopPrice: 6970, targetPrice: 7030 }));
    await fill(t, b, 6985);
    const stops = working(t, 'stop');
    expect(stops.map((o) => o.price).sort()).toEqual([6970, 6980]);
    const target = stops.find((o) => o.price === 6980)!;
    expect(await t.run({ op: 'move', orderId: target.orderId, price: 7005 })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/špatné straně/) });
    expect(await t.run({ op: 'move', orderId: target.orderId, price: 6985 })).toMatchObject({ ok: true });
    await sleep(80);
    expect(working(t, 'stop').map((o) => o.price).sort()).toEqual([6970, 6985]);
    // Společný posun jen vyjmenovaných noh (části se stejnou cenou): druhá cena zůstane.
    const other = working(t, 'stop').find((o) => o.price === 6970)!;
    expect(await t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6972, subset: true, expect: [{ orderId: other.orderId, price: 6970 }] })).toMatchObject({ ok: true });
    await sleep(80);
    expect(working(t, 'stop').map((o) => o.price).sort()).toEqual([6972, 6985]);
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it('správa částí pozice jde i bez zapnutých více vstupů (režim jen pro zavírání): posun jedné nohy ano, druhý čekající vstup ne', async () => {
    const build = async (config: Record<string, unknown>) => {
      const t = await setup({ config: { pendingAdd: true, maxQuantity: 10, maxPosition: 10, maxProtectedParts: 20, positionSettleMs: 20, ...config } });
      const a = await place(t, { limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 });
      await fill(t, a, 6990);
      // Přikoupení Marketem se skluzem: SL druhé části vyjde o dva ticky jinde (běžný stav po přikoupení).
      const b = await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: 6980, targetPrice: 7030 }));
      expect(b, JSON.stringify(b)).toMatchObject({ ok: true });
      await flush();
      await fill(t, idOf(b), 7000.5);
      const stops = working(t, 'stop');
      expect(new Set(stops.map((o) => o.price)).size).toBe(2);
      return { t, leg: stops[0] };
    };
    const managed = await build({ multiManage: true });
    expect(managed.t.exec.state()).toMatchObject({ multiEntry: false, multiManage: true });
    expect(await managed.t.run({ op: 'move', orderId: managed.leg.orderId, price: managed.leg.price! + 1 })).toMatchObject({ ok: true });
    // Nové vstupy se řídí starými pravidly: přikoupení s jinými SL/TP, než má pozice, neodejde.
    expect(await managed.t.run(entry(add({ limitPrice: 6985, stopPrice: 6970, targetPrice: 7040 })))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/musí mít SL a TP pozice/) });
    managed.t.broker.stop();
    const plain = await build({});
    expect(await plain.t.run({ op: 'move', orderId: plain.leg.orderId, price: plain.leg.price! + 1 })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/jen pro všechny najednou/) });
    plain.t.broker.stop();
  });

  it('částečné zavření vedle čekajícího vstupu bez ochrany skončí úspěchem, ne falešným incidentem', async () => {
    const t = await setup({ config: { ...multi, reduceConfirmMs: 400 } });
    const a = await place(t, { limitPrice: 6990, stopPrice: 6980, targetPrice: 7030 });
    await fill(t, a, 6990);
    const b = await place(t, add({ limitPrice: 6985, stopPrice: 6975, targetPrice: 7030 }));
    await fill(t, b, 6985);
    await place(t, add({ limitPrice: 6978, stopPrice: undefined, targetPrice: undefined }));
    const targets = working(t, 'target');
    const pending = t.run({ op: 'reduce', clientId: 'next-to-entry', symbol: 'ESZ6' });
    await sleep(60);
    // TP zavírané části jde za trh (7000 − 8 ticků) a vyplní se.
    const through = targets.map((o) => t.server.orders.get(o.orderId)!).filter((o) => o.price === 6998);
    expect(through).toHaveLength(1);
    t.server.fill(through[0].basketId, 6999.75);
    const reply = await pending;
    expect(reply, JSON.stringify(reply)).toMatchObject({ ok: true });
    await sleep(200);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 1 })]);
    expect(t.exec.state().blocked).toBeNull();
    expect(working(t, 'entry')).toHaveLength(1);
    t.broker.stop();
  });

  it('vstup s neznámým výsledkem zastaví další vstup, dokud ho obsluha nepotvrdí', async () => {
    const t = await setup({ config: multi });
    t.server.controls.ignoreNextOrder = true;
    const lost = await t.run(entry({ limitPrice: 6990, stopPrice: undefined, targetPrice: undefined }));
    expect(lost).toMatchObject({ ok: false });
    expect((lost as { sent?: unknown }).sent).not.toBe(false);
    const frames = t.frames();
    expect(await t.run(entry({ limitPrice: 6985, stopPrice: undefined, targetPrice: undefined }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/neznámý výsledek/) });
    expect(t.frames()).toBe(frames);
    // Appka kreslí „Potvrdit incident" jen při blokaci → nejistý vstup ji musí nastavit.
    expect(t.exec.state().blocked).toMatch(/^entry-uncertain/);
    expect(t.exec.state().incidents.map((i) => i.kind)).toContain('entry-uncertain');
    expect(await t.run({ op: 'ack' })).toMatchObject({ ok: true });
    expect(await t.run(entry({ limitPrice: 6985, stopPrice: undefined, targetPrice: undefined }))).toMatchObject({ ok: true });
    t.broker.stop();
  });

  it('tři vstupy v jednom okamžiku nepřekročí strop: rezervace vznikají dřív, než první z nich čeká na brokera', async () => {
    const t = await setup({ config: { ...multi, maxPosition: 2 } });
    const bare = (price: number) => t.run(entry({ limitPrice: price, stopPrice: undefined, targetPrice: undefined }));
    const replies = await Promise.all([bare(6990), bare(6989), bare(6988)]);
    expect(replies.filter((reply) => reply.ok)).toHaveLength(2);
    expect(replies.filter((reply) => !reply.ok)[0]).toMatchObject({ sent: false, error: expect.stringMatching(/strop 2/) });
    await flush();
    await sleep(60);
    expect(working(t, 'entry')).toHaveLength(2);
    // Vstupy s ochranou ve stejném okamžiku: smí projít nejvýš tolik, kolik dovolí strop (mohou se i odmítnout navzájem).
    const guarded = await setup({ config: { ...multi, maxPosition: 2 } });
    const many = await Promise.all([6990, 6989, 6988].map((price) => guarded.run(entry({ limitPrice: price, stopPrice: price - 10, targetPrice: price + 20 }))));
    expect(many.filter((reply) => reply.ok).length).toBeLessThanOrEqual(2);
    await flush();
    await sleep(80);
    expect(working(guarded, 'entry').reduce((sum, o) => sum + o.quantity, 0)).toBeLessThanOrEqual(2);
    t.broker.stop();
    guarded.broker.stop();
  });

  it('po zavření pozice se zruší všechna čekající přikoupení (Limit, Stop, bez ochrany); když jedno zrušit nejde, incident a blokace', async () => {
    const build = async () => {
      const t = await setup({ config: multi });
      t.exec.enableAutomation();
      const first = await place(t, { limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 });
      await fill(t, first, 6990);
      const adds = [
        await place(t, add({ limitPrice: 6985, stopPrice: 6975, targetPrice: 7030 })),
        await place(t, add({ orderType: 'Stop', limitPrice: undefined, triggerPrice: 7010, stopPrice: undefined, targetPrice: 7040 })),
        await place(t, add({ limitPrice: 6983, stopPrice: undefined, targetPrice: undefined })),
      ];
      return { t, adds };
    };
    const closeByStop = async (t: Awaited<ReturnType<typeof setup>>) => {
      const stopLeg = [...t.server.orders.values()].find((o) => o.priceType === 4 && o.status === 'open' && !o.userTag)!;
      t.server.fill(stopLeg.basketId, 6980);
    };
    const ok = await build();
    await closeByStop(ok.t);
    await sleep(1_200);
    for (const id of ok.adds) expect(ok.t.server.orders.get(id)!.status).not.toBe('open');
    expect(ok.t.exec.state().incidents.filter((i) => i.kind === 'pending-add-cancelled')).toHaveLength(3);
    expect(ok.t.exec.state().blocked).toBeNull();
    ok.t.broker.stop();
    const stuck = await build();
    stuck.t.server.controls.cancelStuck = true;
    await closeByStop(stuck.t);
    await sleep(2_400);
    expect(stuck.t.exec.state().blocked).toMatch(/^pending-add-cancel-failed/);
    expect(stuck.t.exec.state().incidents.filter((i) => i.kind === 'pending-add-cancel-failed').length).toBe(3); // jeden pokus na příkaz, nic se neopakuje
    stuck.t.broker.stop();
  });

  it('výpadek spojení s víc čekajícími vstupy: po obnově každý dál pracuje, vyplněný má pozici a ochranu, žádný falešný incident', async () => {
    const t = await setup({ config: multi });
    const a = await place(t, { limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 });
    const b = await place(t, { limitPrice: 6985, stopPrice: 6975, targetPrice: undefined });
    const c = await place(t, { limitPrice: 6980, stopPrice: undefined, targetPrice: undefined });
    t.server.sockets.filter((socket) => socket.readyState === 1 && socket.infra === 2)[0].drop();
    t.server.fill(a, 6990);
    for (let i = 0; i < 80 && !t.broker.isConnected(); i += 1) await sleep(10);
    expect(t.broker.isConnected()).toBe(true);
    await sleep(500);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 1 })]);
    expect(working(t, 'entry').map((o) => o.orderId).sort()).toEqual([b, c].sort());
    expect(working(t, 'stop')).toHaveLength(1);
    expect(working(t, 'target')).toHaveLength(1);
    expect(t.exec.state().blocked).toBeNull();
    expect(t.exec.state().incidents.map((i) => i.kind)).not.toContain('bracket-legs-missing');
    t.broker.stop();
  });

  it('pozice zavřená během výpadku: po obnově vyjde výstraha o dál čekajících vstupech právě jednou', async () => {
    const t = await setup({ config: multi });
    const first = await place(t, { limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 });
    await place(t, { limitPrice: 6970, stopPrice: undefined, targetPrice: undefined });
    await fill(t, first, 6990);
    const drop = async () => {
      t.server.sockets.filter((socket) => socket.readyState === 1 && socket.infra === 2)[0].drop();
      for (let i = 0; i < 80 && !t.broker.isConnected(); i += 1) await sleep(10);
      await sleep(400);
    };
    t.server.controls.muteLivePositions = true; // živá zpráva o nule nepřijde — pozici ukáže až snímek po obnově
    const stopLeg = [...t.server.orders.values()].find((o) => o.priceType === 4 && o.status === 'open')!;
    t.server.sockets.filter((socket) => socket.readyState === 1 && socket.infra === 2)[0].drop();
    t.server.fill(stopLeg.basketId, 6980);
    for (let i = 0; i < 80 && !t.broker.isConnected(); i += 1) await sleep(10);
    await sleep(500);
    const warnings = () => t.exec.state().incidents.filter((i) => i.kind === 'entries-working-after-close').length;
    expect(warnings()).toBe(1);
    await drop();
    expect(warnings()).toBe(1);
    t.broker.stop();
  });

  it('restart služby s nepotvrzeným vstupem s ochranou: další vstup neodejde, ani na druhou stranu', async () => {
    const protectionStore = memoryProtectionStore();
    const t = await setup({ config: multi, protectionStore });
    t.server.controls.ignoreNextOrder = true; // vstup s ochranou odešel, výsledek není znám
    const lost = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 }));
    expect(lost).toMatchObject({ ok: false });
    t.broker.stop();
    const after = await setup({ server: t.server, registryStore: t.registryStore, protectionStore, config: multi });
    const frames = after.frames();
    expect(await after.run(entry({ limitPrice: 6985, stopPrice: 6975, targetPrice: 7010 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/není potvrzený/) });
    expect(await after.run(entry({ side: 'Sell', limitPrice: 7010, stopPrice: 7020, targetPrice: 6990 }))).toMatchObject({ ok: false, sent: false });
    expect(await after.run(entry({ limitPrice: 6985, stopPrice: undefined, targetPrice: undefined }))).toMatchObject({ ok: false, sent: false });
    expect(after.frames()).toBe(frames);
    after.broker.stop();
  });

  it('Zavřít, když příkazy nejdou zrušit: jeden zavírací příkaz, pozice zavřená, zbylé příkazy ohlášené a vstupy zastavené', async () => {
    const t = await setup({ config: multi });
    const first = await place(t, { limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 });
    await place(t, { limitPrice: 6985, stopPrice: 6975, targetPrice: undefined });
    await fill(t, first, 6990);
    t.server.controls.cancelStuck = true;
    const exits = () => t.server.received.filter((frame) => frame.templateId === 3504).length;
    const exitsBefore = exits();
    const reply = await t.run({ op: 'flatten', clientId: 'flat-stuck', symbol: 'ESZ6' });
    await sleep(600);
    // Právě JEDEN zavírací příkaz (nic se neopakuje), pozice je zavřená, ale nezrušené příkazy dál pracují —
    // služba to ohlásí a zastaví nové vstupy; nic se netváří jako „hotovo".
    expect(reply).toMatchObject({ ok: true });
    expect(exits() - exitsBefore).toBe(1);
    const state = t.exec.state();
    expect(state.positions.filter((p) => p.netQuantity !== 0)).toHaveLength(0);
    expect(state.orders.filter((o) => o.status === 'working').map((o) => o.role).sort()).toEqual(['entry', 'stop', 'target']);
    expect(state.incidents.map((i) => i.kind)).toEqual(expect.arrayContaining(['flatten-cancel-unconfirmed', 'flatten-orders-remain']));
    expect(state.blocked).not.toBeNull();
    // Další vstup do takového stavu neodejde.
    expect(await t.run(entry({ limitPrice: 6984, stopPrice: 6974, targetPrice: 7010 }))).toMatchObject({ ok: false, sent: false });
    t.broker.stop();
  });

  it('SL pro nekrytý zbytek pozice: jen na kusy bez ochrany, jen jeden, jen SL; ostatní části jdou dál spravovat', async () => {
    const t = await setup({ config: multi });
    const a = await place(t, { limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 });
    await fill(t, a, 6990);
    const bare = await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: undefined, targetPrice: undefined, quantity: 2 }));
    expect(bare, JSON.stringify(bare)).toMatchObject({ ok: true });
    await flush();
    await fill(t, idOf(bare), 7000);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 3 })]);
    const rest = (extra: Record<string, unknown> = {}) => t.run({ op: 'protect', clientId: `r${Math.random().toString(36).slice(2, 9)}`, symbol: 'ESZ6', kind: 'stop', price: 6975, ...extra });
    expect(await rest({ kind: 'target', price: 7030 })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/jen SL/) });
    const placed = await rest();
    expect(placed, JSON.stringify(placed)).toMatchObject({ ok: true, result: { quantity: 2, rest: true } });
    await flush();
    await sleep(80);
    expect(await rest({ price: 6970 })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/už SL má/) });
    // Hlídač: samostatný SL 2 ks vedle vstupu s ochranou na 1 ks a pozice 3 — v pořádku, žádná blokace.
    await sleep(300);
    expect(t.exec.state().blocked).toBeNull();
    // Noha vstupu s ochranou jde dál posunout (samostatný SL je pro službu známý příkaz).
    const legOfEntry = working(t, 'stop').find((o) => o.entryId !== undefined)!;
    expect(await t.run({ op: 'move', orderId: legOfEntry.orderId, price: 6982 })).toMatchObject({ ok: true });
    // Další vstup vedle samostatné ochrany dál nejde; částečné zavření také ne.
    expect(await t.run(entry(add({ limitPrice: 6985, stopPrice: 6975, targetPrice: 7030 })))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/samostatný SL\/TP/) });
    expect(await t.run({ op: 'reduce', clientId: 'rest-red', symbol: 'ESZ6' })).toMatchObject({ ok: false, sent: false });
    // Spustí se SL vstupu (1 ks): zbývají 2 ks kryté samostatným SL — pořád bez incidentu.
    const entryStop = [...t.server.orders.values()].find((o) => o.priceType === 4 && o.status === 'open' && !o.userTag?.startsWith('uiprot-') && o.basketId === legOfEntry.orderId)!;
    t.server.fill(entryStop.basketId, 6982);
    await sleep(500);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 2 })]);
    expect(t.exec.state().blocked).toBeNull();
    const standalone = [...t.server.orders.values()].find((o) => o.userTag?.startsWith('uiprot-') && o.status === 'open')!;
    expect(standalone.quantity).toBe(2);
    t.server.fill(standalone.basketId, 6975);
    await sleep(500);
    expect(t.exec.state().positions.filter((p) => p.netQuantity !== 0)).toHaveLength(0);
    expect(t.exec.state().orders.filter((o) => o.status === 'working')).toHaveLength(0);
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it('SL zbytku: jde posunout i zrušit, čekající vstup s ochranou vyplněný potom nic nerozbije a Zavřít uklidí vše', async () => {
    const t = await setup({ config: multi });
    const a = await place(t, { limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 });
    const later = await place(t, { limitPrice: 6985, stopPrice: 6972, targetPrice: 7010 });
    await fill(t, a, 6990);
    const bare = await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: undefined, targetPrice: undefined }));
    await flush();
    await fill(t, idOf(bare), 7000);
    const placed = await t.run({ op: 'protect', clientId: 'restmove', symbol: 'ESZ6', kind: 'stop', price: 6975 });
    expect(placed, JSON.stringify(placed)).toMatchObject({ ok: true, result: { quantity: 1, rest: true } });
    await flush();
    await sleep(80);
    const restId = (placed as { result: { orderId: string } }).result.orderId;
    expect(await t.run({ op: 'move', orderId: restId, price: 6978 })).toMatchObject({ ok: true });
    await sleep(80);
    expect(t.server.orders.get(restId)).toMatchObject({ quantity: 1, status: 'open' });
    // Čekající vstup s ochranou se vyplní až teď: pozice i krytí vzrostou stejně → žádný incident.
    await fill(t, later, 6985);
    await sleep(300);
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 3 })]);
    expect(t.exec.state().blocked).toBeNull();
    // Zrušení SL zbytku jde (není to svázaný pár) a pak ho jde zadat znovu.
    expect(await t.run({ op: 'cancel', orderId: restId })).toMatchObject({ ok: true });
    await sleep(120);
    expect(await t.run({ op: 'protect', clientId: 'restagain', symbol: 'ESZ6', kind: 'stop', price: 6974 })).toMatchObject({ ok: true, result: { quantity: 1 } });
    await flush();
    await sleep(80);
    expect((await t.run({ op: 'flatten', clientId: 'flat-rest', symbol: 'ESZ6' })).ok).toBe(true);
    await sleep(900);
    expect(t.exec.state().positions.filter((p) => p.netQuantity !== 0)).toHaveLength(0);
    expect(t.exec.state().orders.filter((o) => o.status === 'working')).toHaveLength(0);
    t.broker.stop();
  });

  it('SL zbytku neodejde, dokud stav není jistý: čerstvé vyplnění, nejistý posun, bez správy částí', async () => {
    const t = await setup({ config: { ...multi, positionSettleMs: 600 } });
    const a = await place(t, { limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 });
    await fill(t, a, 6990);
    await sleep(500);
    const bare = await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: undefined, targetPrice: undefined }));
    await flush();
    t.server.fill(idOf(bare), 7000);
    await sleep(120);
    const frames = t.frames();
    // Těsně po vyplnění: pozice se teprve usazuje.
    expect(await t.run({ op: 'protect', clientId: 'restearly', symbol: 'ESZ6', kind: 'stop', price: 6975 })).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(frames);
    await sleep(700);
    expect(await t.run({ op: 'protect', clientId: 'restok', symbol: 'ESZ6', kind: 'stop', price: 6975 })).toMatchObject({ ok: true });
    t.broker.stop();
    // Bez správy částí (ani `multiManage`): k pozici se vstupem s ochranou samostatný SL nejde jako dřív.
    const plain = await setup({ config: { maxQuantity: 10, maxPosition: 10, positionSettleMs: 20 } });
    const p = await place(plain, { limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 });
    await fill(plain, p, 6990);
    expect(await plain.run({ op: 'protect', clientId: 'restplain', symbol: 'ESZ6', kind: 'stop', price: 6975 })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/pracující příkazy|vstupu s ochranou/) });
    plain.broker.stop();
  });

  it('SL zbytku: plně krytá pozice ho nedostane; když pozici zmenší něco zvenčí, hlídač ohlásí přesah', async () => {
    const full = await setup({ config: multi });
    const a = await place(full, { limitPrice: 6990, stopPrice: 6980, targetPrice: undefined });
    await fill(full, a, 6990);
    const b = await place(full, add({ limitPrice: 6985, stopPrice: undefined, targetPrice: 7030 }));
    await fill(full, b, 6985);
    // Část jen s TP se počítá jako krytá (SL vedle jejího TP by byly dva nesvázané výstupy téhož kusu).
    expect(await full.run({ op: 'protect', clientId: 'full1', symbol: 'ESZ6', kind: 'stop', price: 6975 })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/není co přidat/) });
    full.broker.stop();
    const t = await setup({ config: multi });
    const first = await place(t, { limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 });
    await fill(t, first, 6990);
    const bare = await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: undefined, targetPrice: undefined }));
    await flush();
    await fill(t, idOf(bare), 7000);
    expect(await t.run({ op: 'protect', clientId: 'over1', symbol: 'ESZ6', kind: 'stop', price: 6975 })).toMatchObject({ ok: true });
    await sleep(200);
    expect(t.exec.state().blocked).toBeNull();
    t.server.controls.muteLivePositions = true;
    t.server.pushLivePosition('ACC1', 'ESZ6', 1); // pozice 1, ale SL vstupu 1 + SL zbytku 1 = 2
    await sleep(400);
    expect(t.exec.state().blocked).toMatch(/^(protection-exceeds-position|protective-order-mismatch)/);
    t.broker.stop();
  });

  it('Zavřít s pozicí, ochranami a třemi čekajícími vstupy zruší vše', async () => {
    const t = await setup({ config: multi });
    const first = await place(t, { limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 });
    await place(t, { limitPrice: 6985, stopPrice: 6975, targetPrice: undefined });
    await place(t, { limitPrice: 6980, stopPrice: undefined, targetPrice: undefined });
    await fill(t, first, 6990);
    await place(t, add({ orderType: 'Stop', limitPrice: undefined, triggerPrice: 7010, stopPrice: 7000, targetPrice: undefined }));
    expect((await t.run({ op: 'flatten', clientId: 'flat-multi', symbol: 'ESZ6' })).ok).toBe(true);
    await sleep(900);
    expect(t.exec.state().positions.filter((p) => p.netQuantity !== 0)).toHaveLength(0);
    expect(t.exec.state().orders.filter((o) => o.status === 'working')).toHaveLength(0);
    t.broker.stop();
  });
});

describe('místní služba: druhá noha k ochraně ZE VSTUPU (vstup jen se SL nebo jen s TP)', () => {
  const protect = (extra: Record<string, unknown> = {}) => ({ op: 'protect', clientId: `p${Math.random().toString(36).slice(2, 10)}`, symbol: 'ESZ6', kind: 'target', price: 7010, ...extra });
  async function filled(legs: Record<string, unknown>, config: Record<string, unknown> = {}) {
    const t = await setup({ config: { protectiveGraceMs: 40, positionSettleMs: 20, moveConfirmMs: 200, ...config } });
    const placed = await t.run(entry(legs));
    expect(placed.ok).toBe(true);
    await flush();
    const entryId = (placed as { result: { orderId: string } }).result.orderId;
    t.server.fill(entryId, 6990);
    await sleep(120);
    return { t, entryId };
  }
  const open = (t: Awaited<ReturnType<typeof setup>>) => [...t.server.orders.values()].filter((o) => o.status === 'open');

  it('vstup jen se SL, potom TP: noha vstupu se zruší, záznam ochrany se uzavře a zadá se svázaný pár; nic se nehlásí', async () => {
    const { t } = await filled({ targetPrice: undefined });
    expect(t.exec.state().orders.map((o) => o.role)).toEqual(['stop']);
    expect(t.exec.state().brackets.map((b) => b.state)).toEqual(['protected']);
    const added = await t.run(protect());
    expect(added).toMatchObject({ ok: true, result: { paired: true } });
    await sleep(60);
    const now = open(t);
    expect(now).toHaveLength(2);
    expect(now.every((o) => o.userTag.startsWith('uiprot-') && o.oco !== undefined && o.side === 2 && o.quantity === 1)).toBe(true);
    expect(now.find((o) => o.priceType === 4)!.triggerPrice).toBe(6980);
    expect(now.find((o) => o.priceType === 1)!.price).toBe(7010);
    // Hlídač ochrany vstupu nesmí po lhůtě hlásit chybějící nohu — ochrana vstupu skončila záměrně.
    await sleep(400);
    const state = t.exec.state();
    expect(state.blocked).toBeNull();
    expect(state.incidents).toEqual([]);
    expect(state.orders.map((o) => o.role).sort()).toEqual(['stop', 'target']);
    expect(state.positions).toMatchObject([{ netQuantity: 1 }]);
    // TP se vyplní → burza zruší SL, pozice 0.
    t.server.fill(state.orders.find((o) => o.role === 'target')!.orderId, 7010);
    await sleep(150);
    expect(t.exec.state().positions).toEqual([]);
    expect(t.exec.state().orders).toEqual([]);
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it('vstup jen s TP, potom SL: totéž obráceně', async () => {
    const { t } = await filled({ stopPrice: undefined });
    expect(t.exec.state().orders.map((o) => o.role)).toEqual(['target']);
    expect(await t.run(protect({ kind: 'stop', price: 6980 }))).toMatchObject({ ok: true, result: { paired: true } });
    await sleep(300);
    const now = open(t);
    expect(now).toHaveLength(2);
    expect(now.find((o) => o.priceType === 4)!.triggerPrice).toBe(6980);
    expect(now.find((o) => o.priceType === 1)!.price).toBe(7010);
    expect(t.exec.state().blocked).toBeNull();
    expect(t.exec.state().incidents).toEqual([]);
    t.broker.stop();
  });

  it('vstup se SL i TP: další ochrana neodejde a nic se neruší', async () => {
    const { t } = await filled({});
    const frames = t.frames();
    expect(await t.run(protect({ price: 7012 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(protect({ kind: 'stop', price: 6978 }))).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(frames);
    expect(open(t)).toHaveLength(2);
    t.broker.stop();
  });

  it('TP na špatné straně trhu nebo stejný druh nohy: nic se neruší', async () => {
    const { t } = await filled({ targetPrice: undefined });
    const frames = t.frames();
    expect(await t.run(protect({ price: 6985 }))).toMatchObject({ ok: false, sent: false });
    expect(await t.run(protect({ kind: 'stop', price: 6982 }))).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(frames);
    expect(open(t)).toHaveLength(1);
    expect(t.exec.state().brackets.map((b) => b.state)).toEqual(['protected']);
    t.broker.stop();
  });

  it('zrušení nohy vstupu se nepotvrdí: pár neodejde, incident, noha pracuje dál a ochrana vstupu se dál hlídá', async () => {
    const { t } = await filled({ targetPrice: undefined });
    t.server.controls.cancelStuck = true;
    const added = await t.run(protect());
    expect(added).toMatchObject({ ok: false, sent: 'unknown' });
    await sleep(80);
    const now = open(t);
    expect(now).toHaveLength(1);
    expect(now[0].userTag.startsWith('uiprot-')).toBe(false);
    expect(t.exec.state().blocked).toMatch(/protect-replace-uncertain/);
    expect(t.exec.state().brackets.map((b) => b.state)).toEqual(['protected']);
    t.broker.stop();
  }, 15_000);

  it('SL ze vstupu se vyplní v okamžiku zrušení: žádný pár, pozice zavřená, nic nezbylo', async () => {
    const { t } = await filled({ targetPrice: undefined });
    const stopId = t.exec.state().orders.find((o) => o.role === 'stop')!.orderId;
    t.server.hooks.onRequest = (templateId) => { if (templateId === 316) { t.server.hooks.onRequest = undefined; t.server.fill(stopId, 6980); } };
    const added = await t.run(protect());
    expect(added.ok).toBe(false);
    await sleep(200);
    expect(open(t)).toHaveLength(0);
    expect(t.exec.state().positions).toEqual([]);
    expect([...t.server.orders.values()].some((o) => o.userTag.startsWith('uiprot-'))).toBe(false);
    t.broker.stop();
  }, 15_000);

  it('Zavřít během výměny: po zavření nevznikne žádný pár ani osiřelý příkaz', async () => {
    const { t } = await filled({ targetPrice: undefined });
    let fired = false;
    t.server.hooks.onRequest = (templateId) => {
      if (templateId === 316 && !fired) { fired = true; void t.run({ op: 'flatten', clientId: 'f1', symbol: 'ESZ6' }); }
    };
    await t.run(protect());
    await sleep(600);
    t.server.hooks.onRequest = undefined;
    expect(open(t)).toHaveLength(0);
    expect(t.exec.state().positions.filter((p) => p.netQuantity !== 0)).toEqual([]);
    t.broker.stop();
  }, 15_000);

  it('částečně vyplněný a zrušený vstup: noha se neuvolní, nic se neruší', async () => {
    const t = await setup({ config: { protectiveGraceMs: 40, positionSettleMs: 20, moveConfirmMs: 200 } });
    const account = t.broker.accountIds()[0];
    await expect(t.broker.releaseBracketLeg(account, 'neznámý')).rejects.toThrow(/nemá hlídanou ochranu/);
    const placed = await t.run(entry({ targetPrice: undefined }));
    await flush();
    const entryId = (placed as { result: { orderId: string } }).result.orderId;
    // Vstup ještě čeká (nevyplněný): uvolnění nohy se odmítne před zápisem.
    const frames = t.frames();
    await expect(t.broker.releaseBracketLeg(account, entryId)).rejects.toThrow(/není celý vyplněný/);
    expect(t.frames()).toBe(frames);
    t.broker.stop();
  });

  it('víc kusů bez povolené výměny: nic se neruší', async () => {
    const { t } = await filled({ targetPrice: undefined, quantity: 2 }, { multiPairSwap: false });
    const frames = t.frames();
    expect(await t.run(protect())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/víc kusů/) });
    expect(t.frames()).toBe(frames);
    expect(open(t)).toHaveLength(1);
    t.broker.stop();
  });

  async function filledSplit(samePrice: boolean, linkedOnly = false, parts = [1, 1]) {
    const total = parts.reduce((a, b) => a + b, 0);
    const t = await setup({ config: { protectiveGraceMs: 40, positionSettleMs: 20, moveConfirmMs: 200, maxQuantity: total, maxPosition: total } });
    t.server.controls.cancelLinkedOnly = linkedOnly;
    const placed = await t.run(entry({ targetPrice: undefined, quantity: total }));
    expect(placed.ok).toBe(true);
    await flush();
    t.server.fillSplit((placed as { result: { orderId: string } }).result.orderId, 6990, parts, { samePrice });
    await sleep(150);
    return t;
  }

  it.each([false, true])('vstup jen se SL vyplněný po částech (SL 1 + 1 na stejné ceně), potom TP: obě nohy se zruší a zadá se pár na celou pozici (8. 12. 2026; zrušení jen sestry: %s)', async (linkedOnly) => {
    const t = await filledSplit(true, linkedOnly);
    expect(t.exec.state().orders.map((o) => o.role)).toEqual(['stop', 'stop']);
    expect(t.exec.state().positions).toMatchObject([{ netQuantity: 2 }]);
    const added = await t.run(protect());
    expect(added).toMatchObject({ ok: true, result: { paired: true, quantity: 2 } });
    await sleep(400);
    const now = open(t);
    expect(now).toHaveLength(2);
    expect(now.every((o) => o.userTag.startsWith('uiprot-') && o.oco !== undefined && o.quantity === 2)).toBe(true);
    expect(now.find((o) => o.priceType === 4)!.triggerPrice).toBe(6980);
    expect(now.find((o) => o.priceType === 1)!.price).toBe(7010);
    const state = t.exec.state();
    expect(state.blocked).toBeNull();
    expect(state.incidents).toEqual([]);
    t.broker.stop();
  });

  it('tři nohy (1 + 1 + 2) a pozdní zrušení sestry Rithmicem: pár na celou pozici, žádný incident (critic P1)', async () => {
    const t = await filledSplit(true, false, [1, 1, 2]);
    expect(t.exec.state().orders.map((o) => o.role)).toEqual(['stop', 'stop', 'stop']);
    t.server.controls.cascadeLate = true;
    expect(await t.run(protect())).toMatchObject({ ok: true, result: { paired: true, quantity: 4 } });
    await sleep(400);
    const now = open(t);
    expect(now).toHaveLength(2);
    expect(now.every((o) => o.userTag.startsWith('uiprot-') && o.quantity === 4)).toBe(true);
    expect(t.exec.state().incidents).toEqual([]);
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it('druhá noha se během uvolňování vyplní: pár se nezadá, incident a blok (nic se neopakuje)', async () => {
    const t = await filledSplit(true, true);
    const [first, second] = t.exec.state().orders.map((o) => o.orderId);
    t.server.hooks.onRequest = (templateId, fields) => {
      if (templateId === 316 && String(fields.basket_id) === first) { t.server.hooks.onRequest = undefined; t.server.fill(second, 6980); }
    };
    const added = await t.run(protect());
    expect(added).toMatchObject({ ok: false, sent: 'unknown' });
    await sleep(200);
    expect(open(t).filter((o) => o.userTag.startsWith('uiprot-'))).toEqual([]);
    expect(t.exec.state().blocked).not.toBeNull();
    t.broker.stop();
  });

  it('adaptér uvolní jen sadu noh, kterou ověřil volající; jinak nic neodešle', async () => {
    const t = await filledSplit(true);
    const frames0 = t.frames();
    // Adaptér sám nepustí jinou sadu, než jakou ověřil volající (obrana do hloubky).
    const account = t.broker.accountIds()[0];
    const entryId = t.exec.state().brackets[0].entryId;
    await expect(t.broker.releaseBracketLeg(account, entryId, ['jiná'])).rejects.toThrow(/se mezitím změnily/);
    expect(t.frames()).toBe(frames0);
    t.broker.stop();
  });

  it('vstup po částech s nohami o tick vedle (skluz vyplnění, 10. 12. 2026): druhá noha jde přidat jako pár na celou pozici', async () => {
    const t = await filledSplit(false);
    expect(t.exec.state().orders.map((o) => o.role)).toEqual(['stop', 'stop']);
    expect(await t.run(protect())).toMatchObject({ ok: true, result: { paired: true, quantity: 2 } });
    await sleep(400);
    const now = open(t);
    expect(now).toHaveLength(2);
    expect(now.every((o) => o.userTag.startsWith('uiprot-') && o.quantity === 2)).toBe(true);
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it('vstup po částech s nohami dál od sebe, než dovoluje mez: druhá noha se nepřidá a nic se neruší', async () => {
    const t = await setup({ config: { protectiveGraceMs: 40, positionSettleMs: 20, moveConfirmMs: 200, maxQuantity: 2, maxPosition: 2, splitLegSpreadTicks: 0 } });
    const placed = await t.run(entry({ targetPrice: undefined, quantity: 2 }));
    await flush();
    t.server.fillSplit((placed as { result: { orderId: string } }).result.orderId, 6990, [1, 1], { samePrice: false });
    await sleep(150);
    const frames = t.frames();
    expect(await t.run(protect())).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(frames);
    expect(open(t)).toHaveLength(2);
    t.broker.stop();
  });

  it('restart po výměně: uzavřený záznam ochrany vstupu a pár → žádný incident, TP dál zavírá pozici', async () => {
    const protectionStore = memoryProtectionStore();
    const config = { protectiveGraceMs: 40, positionSettleMs: 20, moveConfirmMs: 200 };
    const t = await setup({ config, protectionStore });
    const placed = await t.run(entry({ targetPrice: undefined }));
    await flush();
    t.server.fill((placed as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(120);
    expect((await t.run(protect())).ok).toBe(true);
    await sleep(80);
    t.broker.stop();
    const after = await setup({ server: t.server, registryStore: t.registryStore, protectionStore, config });
    await sleep(400);
    const state = after.exec.state();
    expect(state.blocked).toBeNull();
    expect(state.incidents).toEqual([]);
    expect(state.orders.map((o) => o.role).sort()).toEqual(['stop', 'target']);
    after.server.fill(state.orders.find((o) => o.role === 'target')!.orderId, 7010);
    await sleep(200);
    expect(after.exec.state().positions.filter((p) => p.netQuantity !== 0)).toEqual([]);
    expect(open(after)).toHaveLength(0);
    after.broker.stop();
  }, 15_000);

  it('pár po zrušení nohy burza odmítne: incident „bez ochrany“, služba stojí, nic se neopakuje', async () => {
    const { t } = await filled({ targetPrice: undefined });
    t.server.controls.rejectNextOrder = 'odmítnuto';
    const added = await t.run(protect());
    expect(added.ok).toBe(false);
    await sleep(120);
    expect(open(t)).toHaveLength(0);
    const state = t.exec.state();
    expect(state.blocked).toMatch(/protection-removed|protect-replace/);
    expect(state.positions).toMatchObject([{ netQuantity: 1 }]);
    t.broker.stop();
  });
});

describe('místní služba: cena podle účelu — bez BBO a s pojistkou zpoždění (oponentura 2. 12. 2026)', () => {
  /** Cena služby podle účelu; `gone` = účely, pro které cena právě chybí (zestárla / zpožděný proud). */
  function pricing(base = 7000) {
    const uses: ServerPriceUse[] = [];
    const gone = new Set<ServerPriceUse>();
    let onCall: ((use: ServerPriceUse) => void) | null = null;
    const serverPrice = (_symbol: string, use: ServerPriceUse = 'protect') => {
      uses.push(use);
      const result = gone.has(use) ? null : base;
      onCall?.(use); // změna platí až od DALŠÍHO dotazu
      return result;
    };
    return { uses, gone, serverPrice, on: (fn: (use: ServerPriceUse) => void) => { onCall = fn; } };
  }
  const protect = (extra: Record<string, unknown> = {}) => ({ op: 'protect', clientId: `p${Math.random().toString(36).slice(2, 10)}`, symbol: 'ESZ6', kind: 'stop', price: 6980, ...extra });
  async function bareWithStop(p: ReturnType<typeof pricing>) {
    const t = await setup({ config: { protectiveGraceMs: 40, positionSettleMs: 20, moveConfirmMs: 200, serverPrice: p.serverPrice } });
    const bare = await t.run(entry({ stopPrice: undefined, targetPrice: undefined }));
    await flush();
    t.server.fill((bare as { result: { orderId: string } }).result.orderId, 6990);
    await sleep(80);
    const placed = await t.run(protect());
    expect(placed.ok).toBe(true);
    await sleep(60);
    return { t, stopId: (placed as { result: { orderId: string } }).result.orderId };
  }

  it('výměna nohy za pár: cena pro běžné kontroly zmizí po zrušení SL → pár se přesto zadá (kontrola uprostřed je volná)', async () => {
    const p = pricing();
    const { t, stopId } = await bareWithStop(p);
    try {
      // Od začátku výměny je běžná cena pryč (zestárla / zpožděný proud) — jen kontrola uprostřed ji smí mít.
      p.on((use) => { if (use === 'protect-start') { p.gone.add('protect'); p.gone.add('protect-start'); p.gone.add('entry'); } });
      const added = await t.run(protect({ kind: 'target', price: 7010 }));
      expect(added).toMatchObject({ ok: true, result: { paired: true } });
      expect(t.server.orders.get(stopId)!.status).toBe('cancelled');
      expect(p.uses).toContain('in-flight');
      expect(t.exec.state().blocked).toBeNull();
      await sleep(60);
      expect([...t.server.orders.values()].filter((o) => o.status === 'open')).toHaveLength(2);
    } finally { t.broker.stop(); }
  });

  it('výměna nohy za pár bez rezervy čerstvosti se čistě odmítne PŘED zrušením SL (nic nezapsáno, žádný incident)', async () => {
    const p = pricing();
    const { t, stopId } = await bareWithStop(p);
    try {
      p.gone.add('protect-start');
      const frames = t.frames();
      const added = await t.run(protect({ kind: 'target', price: 7010 }));
      expect(added).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/čerstvou cenu/) });
      expect(t.frames()).toBe(frames);
      expect(t.server.orders.get(stopId)!.status).toBe('open');
      expect(t.exec.state().blocked).toBeNull();
    } finally { t.broker.stop(); }
  });

  it('vstup chce nejčerstvější cenu: bez ní se odmítne, ochrana k pozici s volnější cenou projde', async () => {
    const p = pricing();
    const t = await setup({ config: { protectiveGraceMs: 40, positionSettleMs: 20, serverPrice: p.serverPrice } });
    try {
      const bare = await t.run(entry({ stopPrice: undefined, targetPrice: undefined }));
      await flush();
      t.server.fill((bare as { result: { orderId: string } }).result.orderId, 6990);
      await sleep(80);
      p.gone.add('entry');
      const frames = t.frames();
      expect(await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: 6980, targetPrice: 7030 }))).toMatchObject({ ok: false, sent: false });
      expect(t.frames()).toBe(frames);
      expect(await t.run(protect())).toMatchObject({ ok: true });
    } finally { t.broker.stop(); }
  });

  async function twoProtectedParts(p: ReturnType<typeof pricing>, side: 'Buy' | 'Sell' = 'Buy', config: Partial<LocalExecConfig> = {}) {
    const long = side === 'Buy';
    const t = await setup({ config: { positionSettleMs: 20, reduceConfirmMs: 300, maxQuantity: 10, maxPosition: 10, serverPrice: p.serverPrice, ...config } });
    const first = await t.run(entry({ side, limitPrice: long ? 6990 : 7010, stopPrice: long ? 6980 : 7020, targetPrice: long ? 7030 : 6970 }));
    expect(first.ok).toBe(true);
    await flush();
    t.server.fill((first as { result: { orderId: string } }).result.orderId, long ? 6990 : 7010);
    await sleep(170);
    const added = await t.run(entry({ side, orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: long ? 6980 : 7020, targetPrice: long ? 7030 : 6970 }));
    expect(added.ok).toBe(true);
    await flush();
    t.server.fill((added as { result: { orderId: string } }).result.orderId, 7000);
    await sleep(170);
    return t;
  }
  const working = (t: Awaited<ReturnType<typeof setup>>, role: string) => t.exec.state().orders.filter((o) => o.role === role && o.status === 'working');

  it('posun víc noh: běžná cena zmizí po první noze → další nohy se posunou podle volné kontroly, nic se nerozdělí', async () => {
    const p = pricing();
    const t = await twoProtectedParts(p);
    try {
      const stops = working(t, 'stop');
      expect(stops).toHaveLength(2);
      let starts = 0;
      p.on((use) => { if (use === 'protect-start' && ++starts === 2) { p.gone.add('protect'); p.gone.add('protect-start'); } });
      const moved = await t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6985, expect: stops.map((o) => ({ orderId: o.orderId, price: o.price })) });
      expect(moved).toMatchObject({ ok: true });
      expect(p.uses).toContain('in-flight');
      await sleep(60);
      expect(working(t, 'stop').map((o) => o.price)).toEqual([6985, 6985]);
      expect(t.exec.state().blocked).toBeNull();
    } finally { t.broker.stop(); }
  });

  it('posun víc noh: bez rezervy čerstvosti se čistě odmítne; když chybí i volná cena uprostřed, hlásí chybějící cenu', async () => {
    const p = pricing();
    const t = await twoProtectedParts(p);
    try {
      const stops = working(t, 'stop');
      const expectList = stops.map((o) => ({ orderId: o.orderId, price: o.price }));
      p.gone.add('protect-start');
      const frames = t.frames();
      expect(await t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6985, expect: expectList })).toMatchObject({ ok: false, sent: false });
      expect(t.frames()).toBe(frames);
      expect(working(t, 'stop').map((o) => o.price)).toEqual([6980, 6980]);
      p.gone.clear();
      let starts = 0;
      p.on((use) => { if (use === 'protect-start' && ++starts === 2) p.gone.add('in-flight'); });
      const moved = await t.run({ op: 'move-legs', symbol: 'ESZ6', role: 'stop', price: 6985, expect: expectList });
      expect(moved).toMatchObject({ ok: false, sent: 'unknown', error: expect.stringMatching(/nemá čerstvou cenu/) });
      expect(t.exec.state().blocked).toMatch(/move-legs-uncertain/);
    } finally { t.broker.stop(); }
  });

  it('odebrání z pozice (reduceOnly) riziko snižuje → bere cenu pro ochranu, ne přísnou cenu vstupu', async () => {
    const p = pricing();
    const t = await setup({ config: { positionSettleMs: 20, maxQuantity: 10, maxPosition: 10, bareAdd: true, cutWaitMs: 60, serverPrice: p.serverPrice } });
    try {
      const first = await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, quantity: 2, stopPrice: undefined, targetPrice: undefined }));
      expect(first.ok).toBe(true);
      await flush();
      t.server.fill((first as { result: { orderId: string } }).result.orderId, 7000);
      await sleep(170);
      p.gone.add('entry');
      p.uses.length = 0;
      const cut = await t.run(entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, side: 'Sell', quantity: 1, stopPrice: undefined, targetPrice: undefined, reduceOnly: true }));
      expect(p.uses).not.toContain('entry');
      expect(p.uses).toContain('protect');
      expect(cut, JSON.stringify(cut)).toMatchObject({ ok: true });
    } finally { t.broker.stop(); }
  });

  it('částečné zavření: cena služby je, čerstvý obchod chybí → odmítnutí bez zápisu', async () => {
    const p = pricing();
    const t = await twoProtectedParts(p, 'Buy', { serverQuote: () => null, serverFreshTrade: () => null });
    try {
      const frames = t.frames();
      const before = [...t.server.orders.values()].map((o) => `${o.basketId}:${o.status}:${o.price}`).join('|');
      expect(await t.run({ op: 'reduce', clientId: 'nofresh', symbol: 'ESZ6' })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/čerstvý obchod/) });
      expect(t.frames()).toBe(frames);
      expect([...t.server.orders.values()].map((o) => `${o.basketId}:${o.status}:${o.price}`).join('|')).toBe(before);
    } finally { t.broker.stop(); }
  });

  it('částečné zavření krátké pozice: výstup = max(obchod, cena služby) + 8 ticků', async () => {
    const p = pricing();
    const t = await twoProtectedParts(p, 'Sell', { serverQuote: () => null, serverFreshTrade: () => 7002.5 });
    try {
      const pending = t.run({ op: 'reduce', clientId: 'short1', symbol: 'ESZ6' });
      await sleep(60);
      // max(7002.5, 7000) + 8 ticků (2 body) = 7004.5
      const exit = [...t.server.orders.values()].find((o) => o.status === 'open' && o.price === 7004.5);
      expect(exit).toBeDefined();
      t.server.fill(exit!.basketId, 7004.5);
      expect(await pending).toMatchObject({ ok: true });
    } finally { t.broker.stop(); }
  });
});

describe('místní služba: příznak nohy bracketu bez vazby na vstup (2. 12. 2026)', () => {
  it('noha z první zprávy Rithmicu (jen bracket_type) má příznak; spárovaná noha ho nemá a má roli', async () => {
    const t = await setup({ config: { positionSettleMs: 20 } });
    try {
      t.server.controls.legsWithoutLink = true;
      const placed = await t.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 }));
      await flush();
      t.server.fill((placed as { result: { orderId: string } }).result.orderId, 6990);
      await sleep(80);
      const unlinked = t.exec.state().orders.filter((order) => order.bracketLegUnlinked === true);
      expect(unlinked).toHaveLength(2);
      expect(unlinked.every((order) => order.role === 'other' && order.tag === undefined && order.entryId === undefined && order.side === 'Sell')).toBe(true);
    } finally { t.broker.stop(); }
    const u = await setup({ config: { positionSettleMs: 20 } });
    try {
      const placed = await u.run(entry({ limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 }));
      await flush();
      u.server.fill((placed as { result: { orderId: string } }).result.orderId, 6990);
      await sleep(80);
      const orders = u.exec.state().orders;
      expect(orders.map((order) => order.role).sort()).toEqual(['stop', 'target']);
      expect(orders.some((order) => order.bracketLegUnlinked)).toBe(false);
    } finally { u.broker.stop(); }
  });
});

describe('místní služba: u víc kusů žádné samotné TP bez SL, když je výměna za pár vypnutá (3. 12. 2026)', () => {
  const off = { maxQuantity: 10, maxPosition: 10, positionSettleMs: 20, protectiveGraceMs: 60, multiPairSwap: false, pendingAdd: false, entrySplit: false, bareAdd: true };
  const market5 = { orderType: 'Market', limitPrice: undefined, stopPrice: undefined, targetPrice: undefined, quantity: 5 };
  const pid = () => `p${Math.random().toString(36).slice(2, 10)}`;
  async function open5(config: Record<string, unknown> = off) {
    const t = await setup({ config });
    expect((await t.run(entry(market5))).ok).toBe(true);
    await flush(); await sleep(60);
    const order = [...t.server.orders.values()].find((item) => item.status === 'open')!;
    t.server.fill(order.basketId, 7000);
    await sleep(200);
    expect(t.exec.state().positions).toMatchObject([{ netQuantity: 5 }]);
    return t;
  }

  it('samotné TP k pozici 5 ks bez SL neodejde a řekne proč; SL jde, TP potom neodejde, pozice má SL', async () => {
    const t = await open5();
    const frames = t.frames();
    expect(await t.run({ op: 'protect', clientId: pid(), symbol: 'ESZ6', kind: 'target', price: 7010 }))
      .toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/nejdřív SL/) });
    expect(t.frames()).toBe(frames);
    expect(await t.run({ op: 'protect', clientId: pid(), symbol: 'ESZ6', kind: 'stop', price: 6980 })).toMatchObject({ ok: true });
    await sleep(150);
    expect(t.exec.state().orders.filter((o) => o.status === 'working').map((o) => o.role)).toEqual(['stop']);
    t.broker.stop();
  });

  it('vstup 5 ks jen s TP neodejde; se SL i TP odejde', async () => {
    const t = await setup({ config: off });
    expect(await t.run(entry({ ...market5, targetPrice: 7010 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/jen spolu se SL/) });
    expect((await t.run(entry({ ...market5, targetPrice: 7010, stopPrice: 6980 }))).ok).toBe(true);
    t.broker.stop();
  });

  it('1 kus a zapnutá výměna za pár: samotné TP jde jako dřív', async () => {
    const one = await setup({ config: off });
    expect((await one.run(entry({ ...market5, quantity: 1 }))).ok).toBe(true);
    await flush(); await sleep(60);
    one.server.fill([...one.server.orders.values()].find((item) => item.status === 'open')!.basketId, 7000);
    await sleep(200);
    expect(await one.run({ op: 'protect', clientId: pid(), symbol: 'ESZ6', kind: 'target', price: 7010 })).toMatchObject({ ok: true });
    one.broker.stop();
    const swap = await open5({ ...off, multiPairSwap: true });
    expect(await swap.run({ op: 'protect', clientId: pid(), symbol: 'ESZ6', kind: 'target', price: 7010 })).toMatchObject({ ok: true });
    swap.broker.stop();
  });
});

describe('místní služba: uvolněné pojistky (4. 12. 2026)', () => {
  const cfg = { maxQuantity: 10, maxPosition: 10, positionSettleMs: 20, protectiveGraceMs: 60, maxProtectionTicks: 800, maxTargetTicks: 2000 };
  const pid = () => `p${Math.random().toString(36).slice(2, 10)}`;

  it('TP smí 2000 ticků od vstupu, SL jen 800; výchozí bez nastavení dál 400', async () => {
    const t = await setup({ config: cfg });
    expect(await t.run(entry({ orderType: 'Market', limitPrice: undefined, stopPrice: 6980, targetPrice: 7000 + 1500 * 0.25 }))).toMatchObject({ ok: true });
    expect(await t.run(entry({ orderType: 'Market', limitPrice: undefined, stopPrice: 7000 - 900 * 0.25, targetPrice: 7010 })))
      .toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/SL je 900 ticků/) });
    expect(await t.run(entry({ orderType: 'Market', limitPrice: undefined, stopPrice: 6980, targetPrice: 7000 + 2100 * 0.25 })))
      .toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/TP je 2100 ticků/) });
    t.broker.stop();
    const old = await setup({ config: { maxQuantity: 10, maxPosition: 10 } });
    expect(await old.run(entry({ orderType: 'Market', limitPrice: undefined, stopPrice: 6980, targetPrice: 7000 + 500 * 0.25 })))
      .toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/TP je 500 ticků/) });
    old.broker.stop();
  });

  it('samostatné TP daleko od trhu projde, SL dál než 800 ticků ne', async () => {
    const t = await setup({ config: cfg });
    expect((await t.run(entry({ orderType: 'Market', limitPrice: undefined, stopPrice: undefined, targetPrice: undefined, quantity: 1 }))).ok).toBe(true);
    await flush(); await sleep(60);
    t.server.fill([...t.server.orders.values()].find((item) => item.status === 'open')!.basketId, 7000);
    await sleep(200);
    expect(await t.run({ op: 'protect', clientId: pid(), symbol: 'ESZ6', kind: 'stop', price: 7000 - 900 * 0.25 })).toMatchObject({ ok: false, sent: false });
    expect(await t.run({ op: 'protect', clientId: pid(), symbol: 'ESZ6', kind: 'target', price: 7000 + 1800 * 0.25 })).toMatchObject({ ok: true });
    t.broker.stop();
  });

  it('posun čekajícího Limitu se SL/TP u víc kusů: daleko od trhu projde, blízko trhu neodejde', async () => {
    const t = await setup({ config: cfg });
    const placed = await t.run(entry({ quantity: 3, limitPrice: 6990, stopPrice: 6980, targetPrice: 7010 }));
    expect(placed.ok).toBe(true);
    await flush(); await sleep(60);
    const id = (placed as { result: { orderId: string } }).result.orderId;
    expect(await t.run({ op: 'move', orderId: id, price: 6985 })).toMatchObject({ ok: true });
    expect(await t.run({ op: 'move', orderId: id, price: 6999 })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/trh je blízko ceny vstupu/) });
    t.broker.stop();
  });
});

describe('místní služba: přikoupení do pozice se samostatným SL a zvětšení SL (stopAdd, Filip 7. 12. 2026)', () => {
  const base = { protectiveGraceMs: 40, positionSettleMs: 20, maxQuantity: 10, maxPosition: 10, moveConfirmMs: 300, stopAddConfirmMs: 400 };
  const idOf = (reply: unknown) => (reply as { result: { orderId: string } }).result.orderId;
  const market = (extra: Record<string, unknown> = {}) => entry({ orderType: 'Market', limitPrice: undefined, referencePrice: 7000, stopPrice: undefined, targetPrice: undefined, ...extra });
  /** Pozice long `qty` z holého vstupu + samostatný SL 6980 na celé množství. */
  const withStandaloneStop = async (config: Partial<LocalExecConfig> = {}, qty = 1) => {
    let marker: unknown = null;
    const t = await setup({ config: { ...base, stopAdd: true, replaceMarker: { read: () => marker as never, write: (value) => { marker = value; } }, ...config } });
    const first = await t.run(entry({ stopPrice: undefined, targetPrice: undefined, quantity: qty }));
    expect(first, JSON.stringify(first)).toMatchObject({ ok: true });
    await flush();
    t.server.fill(idOf(first), 6990);
    await sleep(120);
    const placed = await t.run({ op: 'protect', clientId: `p${Math.random().toString(36).slice(2, 10)}`, symbol: 'ESZ6', kind: 'stop', price: 6980 });
    expect(placed, JSON.stringify(placed)).toMatchObject({ ok: true });
    await sleep(80);
    const stopId = idOf(placed);
    // Odstup od posledního zápisu do ochrany (přikoupení ho vyžaduje).
    await sleep(320);
    return { t, stopId, marker: () => marker };
  };
  /** Pošle přikoupení a mezitím (až ho broker uvidí) ho vyplní. */
  const addAndFill = async (t: Awaited<ReturnType<typeof setup>>, extra: Record<string, unknown> = {}, price: number | null = 7000) => {
    const before = new Set(t.server.orders.keys());
    const pending = t.run(market(extra));
    if (price !== null) {
      for (let i = 0; i < 100; i += 1) {
        const fresh = [...t.server.orders.keys()].find((id) => !before.has(id));
        if (fresh) { await flush(); t.server.fill(fresh, price); break; }
        await sleep(5);
      }
    }
    return pending;
  };

  it('holý Market do pozice se samostatným SL: po vyplnění se SL zvětší na celou pozici (cena beze změny)', async () => {
    const { t, stopId, marker } = await withStandaloneStop();
    const reply = await addAndFill(t, { quantity: 2 });
    expect(reply, JSON.stringify(reply)).toMatchObject({ ok: true, result: { stopQuantity: 3 } });
    expect(t.server.orders.get(stopId)).toMatchObject({ priceType: 4, triggerPrice: 6980, quantity: 3 });
    expect(t.exec.state().positions).toEqual([expect.objectContaining({ netQuantity: 3 })]);
    expect(t.exec.state().blocked).toBeNull();
    expect(marker()).toBeNull();
    await sleep(120);
    expect(t.exec.state().blocked).toBeNull(); // hlídač ochrany nic nehlásí
    t.broker.stop();
  });

  it('bez zapnuté funkce platí dosavadní odmítnutí; se SL/TP, Limitem ani u followera kopírky ne', async () => {
    const off = await withStandaloneStop({ stopAdd: false });
    expect(await off.t.run(market())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/samostatný SL\/TP/) });
    off.t.broker.stop();
    const { t } = await withStandaloneStop();
    const frames = t.frames();
    expect(await t.run(market({ stopPrice: 6980 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/jen Marketem bez SL\/TP/) });
    expect(await t.run(entry({ limitPrice: 6995, stopPrice: undefined, targetPrice: undefined }))).toMatchObject({ ok: false, sent: false });
    expect(await t.exec.execute(market() as LocalExecCommand, { route: 'copy' })).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/followera/) });
    expect(await t.run(market({ side: 'Sell' }))).toMatchObject({ ok: false, sent: false });
    expect(t.frames()).toBe(frames);
    t.broker.stop();
  });

  it('trh blízko SL, SL jen na část pozice nebo strop jednoho příkazu = nic neodejde', async () => {
    const { t } = await withStandaloneStop({ maxQuantity: 2 });
    const frames = t.frames();
    t.setPrice(6980.75); // 3 ticky od SL
    expect(await t.run(market())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/ticků od SL/) });
    t.setPrice(7000);
    expect(await t.run(market({ quantity: 2 }))).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/strop jednoho příkazu/) });
    expect(t.frames()).toBe(frames);
    t.broker.stop();
  });

  it('posun SL těsně před přikoupením: přikoupení počká (odstup od zápisu do ochrany)', async () => {
    const { t, stopId } = await withStandaloneStop();
    expect((await t.run({ op: 'move', orderId: stopId, price: 6982 })).ok).toBe(true);
    const frames = t.frames();
    expect(await t.run(market())).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/posouvá/) });
    expect(t.frames()).toBe(frames);
    t.broker.stop();
  });

  it('nepotvrzené vyplnění: SL se nezvětšuje, incident blokuje další vstupy a značka zůstává', async () => {
    const { t, stopId, marker } = await withStandaloneStop();
    const reply = await addAndFill(t, {}, null);
    expect(reply).toMatchObject({ ok: false, sent: 'unknown', error: expect.stringMatching(/BEZ ochrany/) });
    expect(t.server.orders.get(stopId)).toMatchObject({ quantity: 1 });
    expect(t.exec.state().blocked).toMatch(/stop-add-unconfirmed/);
    expect(marker()).toMatchObject({ symbol: 'ESZ6', grow: { stopId } });
    // Potvrzení z druhého zařízení během toku by značku smazat nesmělo; po skončení toku ji potvrzení smaže.
    t.broker.stop();
  });

  it('přikoupení s neznámým výsledkem u brokera: SL se nezvětšuje, incident, značka zůstává (nic se neopakuje)', async () => {
    const { t, stopId, marker } = await withStandaloneStop();
    t.server.controls.rejectNextOrder = 'RMS';
    const frames = t.frames();
    const reply = await t.run(market());
    expect(reply).toMatchObject({ ok: false, sent: 'unknown', error: expect.stringMatching(/SL jsem nezvětšil/) });
    await sleep(50);
    expect(t.frames()).toBe(frames + 1);
    expect(t.server.orders.get(stopId)).toMatchObject({ quantity: 1 });
    expect(t.exec.state().blocked).toMatch(/stop-add-entry-uncertain/);
    expect(marker()).toMatchObject({ grow: { stopId } });
    t.broker.stop();
  });

  it('Zavřít během přikoupení: SL se nezvětšuje a zavřená pozice není incident', async () => {
    const { t, stopId } = await withStandaloneStop();
    const before = new Set(t.server.orders.keys());
    const pending = t.run(market());
    for (let i = 0; i < 100 && ![...t.server.orders.keys()].some((id) => !before.has(id)); i += 1) await sleep(5);
    const closing = t.run({ op: 'flatten', clientId: 'fl1', symbol: 'ESZ6' });
    const reply = await pending;
    await closing;
    expect(reply, JSON.stringify(reply)).toMatchObject({ ok: false, sent: true, error: expect.stringMatching(/Zavřít/) });
    expect(t.server.orders.get(stopId)?.quantity).toBe(1);
    expect(t.exec.state().blocked).toBeNull();
    t.broker.stop();
  });

  it('dvojklik: odejde jen jeden Market; potvrzení incidentu během toku značku nesmaže', async () => {
    const { t, stopId, marker } = await withStandaloneStop();
    t.exec.onIncident({ kind: 'bracket-legs-missing', message: 'test', at: Date.now() });
    expect(await t.run({ op: 'ack' })).toMatchObject({ ok: true });
    const frames = t.frames();
    const first = t.run(market());
    const second = await t.run(market());
    expect(second).toMatchObject({ ok: false, sent: false });
    await sleep(30);
    expect(marker()).toMatchObject({ grow: { stopId } });
    expect(await t.run({ op: 'ack' })).toMatchObject({ ok: true });
    expect(marker()).toMatchObject({ grow: { stopId } });
    const reply = await first; // bez vyplnění → nepotvrzeno
    expect(reply).toMatchObject({ ok: false, sent: 'unknown' });
    expect(t.frames()).toBe(frames + 1);
    t.broker.stop();
  });

  it('SL během čekání na vyplnění zrušený: SL se nezvětšuje, incident (přikoupené kusy bez ochrany)', async () => {
    const { t, stopId } = await withStandaloneStop();
    const before = new Set(t.server.orders.keys());
    const pending = t.run(market());
    let fresh: string | undefined;
    for (let i = 0; i < 100 && !fresh; i += 1) { fresh = [...t.server.orders.keys()].find((id) => !before.has(id)); if (!fresh) await sleep(5); }
    await flush();
    expect(await t.run({ op: 'cancel', orderId: stopId })).toMatchObject({ ok: true });
    await sleep(40);
    t.server.fill(fresh!, 7000);
    const reply = await pending;
    expect(reply).toMatchObject({ ok: false, sent: 'unknown', error: expect.stringMatching(/BEZ ochrany/) });
    expect(t.exec.state().blocked).toMatch(/stop-add-stop-ended/);
    t.broker.stop();
  });

  it('po restartu se značkou přikoupení: incident s textem o přikoupení a blokace nových vstupů', async () => {
    const marker = { symbol: 'ESZ6', at: 1, grow: { stopId: 'X', entryTag: 'ui-x', fromQty: 1 } };
    const t = await setup({ config: { ...base, stopAdd: true, replaceMarker: { read: () => marker, write: () => undefined } } });
    await sleep(60);
    expect(t.exec.state().blocked).toMatch(/protect-replace-interrupted: .*přikoupení se zvětšením SL/);
    t.broker.stop();
  });
});

describe('konfigurace obchodu: stopAdd', () => {
  it('stopAdd se s povinným SL vypne (jako bareAdd)', async () => {
    const { parseTradingConfig } = await import('../services/rithmic/tradingConfig');
    const raw = { version: 1, system: 'S', user: 'U', account: 'A', maxQuantity: 5, installedCommit: 'a'.repeat(40) };
    const strict = parseTradingConfig({ ...raw, requireStop: true, features: { stopAdd: true } }, { system: 'S', user: 'U' });
    expect(strict.ok && strict.config.features.stopAdd).toBe(false);
    const loose = parseTradingConfig({ ...raw, requireStop: false, features: { stopAdd: true } }, { system: 'S', user: 'U' });
    expect(loose.ok && loose.config.features.stopAdd).toBe(true);
  });
  it('instalátor: stopAdd jen s nepovinným SL; zapnutí je změna rizika', async () => {
    const { planInstallConfig } = await import('../services/rithmic/tradingConfig');
    const base = { system: 'S', user: 'U', account: 'A', commit: 'b'.repeat(40) };
    expect(planInstallConfig({ ...base, previousRaw: null, options: { sl: 'povinny', features: 'stopAdd' } })).toMatchObject({ ok: false, problem: expect.stringMatching(/stopAdd jde jen s --sl nepovinny/) });
    const first = planInstallConfig({ ...base, previousRaw: null, options: { sl: 'nepovinny', maxQuantity: 'rms', features: 'bareAdd' } });
    expect(first.ok).toBe(true);
    const previous = (first as { config: unknown }).config;
    expect(planInstallConfig({ ...base, previousRaw: previous, options: { features: 'bareAdd,stopAdd' } })).toMatchObject({ ok: true, riskChanged: true, config: { features: { stopAdd: true, bareAdd: true } } });
  });
});
