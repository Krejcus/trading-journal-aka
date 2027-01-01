import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BrokerEvent, BrokerFill, BrokerOrder } from '../services/brokerPort';
import { TradeRecorder, type TradeJournalState, type TradeJournalStore } from '../services/rithmic/tradeRecorder';
import { isRithmicTradeRecord, rithmicJournalTrade, type RithmicTradeRecord } from '../lib/rithmicTradeJournal';

const ACCOUNT = 7;
const NAME = 'LFE050-TEST012';
const SYMBOL = 'MNQZ6';

function memoryStore() {
  let state: unknown = null;
  let records: RithmicTradeRecord[] = [];
  const store: TradeJournalStore = {
    loadState: () => state,
    saveState: (next: TradeJournalState) => { state = JSON.parse(JSON.stringify(next)); },
    loadRecords: () => records.map((row) => JSON.parse(JSON.stringify(row))),
    appendRecord: (record) => { records.push(JSON.parse(JSON.stringify(record))); },
    replaceRecords: (rows) => { records = rows.map((row) => JSON.parse(JSON.stringify(row))); },
  };
  return { store, records: () => records, state: () => state };
}

function harness(options: { store?: ReturnType<typeof memoryStore>; feeRate?: number | null; copyLeader?: (account: string, symbol: string) => string | null; names?: Record<number, string> } = {}) {
  const memory = options.store ?? memoryStore();
  const net = new Map<string, number | null>();
  let clock = 1_800_000_000_000;
  const logs: string[] = [];
  const roles = new Map<string, 'entry' | 'stop' | 'target'>();
  const names = options.names ?? { [ACCOUNT]: NAME };
  const recorder = new TradeRecorder({
    system: 'Lucid', environment: 'live',
    accountName: (id) => names[id] ?? null,
    executionNet: (id, symbol) => (net.has(`${id}:${symbol}`) ? net.get(`${id}:${symbol}`)! : 0),
    roleOf: (_id, orderId) => roles.get(orderId) ?? null,
    feeRate: () => (options.feeRate === undefined ? 0.5 : options.feeRate),
    cash: () => 50_000,
    ...(options.copyLeader ? { copyLeader: options.copyLeader } : {}),
    store: memory.store, newEpoch: () => 'epoch-1', now: () => clock, log: (text) => logs.push(text),
    defer: (run, ms) => { if (ms === 0) run(); },
  });
  let fillSeq = 0;
  const fill = (side: 'Buy' | 'Sell', quantity: number, price: number, extra: Partial<BrokerFill> = {}): BrokerFill => {
    clock += 1_000;
    const accountId = extra.accountId ?? ACCOUNT;
    const symbol = extra.symbol ?? SYMBOL;
    const key = `${accountId}:${symbol}`;
    const before = net.has(key) ? net.get(key)! : 0;
    if (before !== null) net.set(key, before + (side === 'Buy' ? quantity : -quantity));
    const item: BrokerFill = { fillId: `f${(fillSeq += 1)}`, tag: '', brokerOrderId: `o-${fillSeq}`, accountId, symbol, side, quantity, price, filledAt: clock, ...extra };
    recorder.onEvent({ type: 'fill', fill: item });
    return item;
  };
  const order = (patch: Partial<BrokerOrder> & { brokerOrderId: string }): void => {
    clock += 100;
    const item: BrokerOrder = { tag: '', accountId: ACCOUNT, symbol: SYMBOL, side: 'Sell', orderType: 'Stop', quantity: 1, filledQuantity: 0, status: 'working', updatedAt: clock, ...patch };
    recorder.onEvent({ type: 'order', order: item });
  };
  return { recorder, memory, fill, order, net, roles, logs, tick: (ms: number) => { clock += ms; }, now: () => clock };
}

describe('záznam obchodů Rithmicu pro deník', () => {
  it('složí obchod z plnění od nuly po nulu včetně posunů SL a TP', () => {
    const h = harness();
    const heads: number[] = [];
    h.recorder.subscribe((head) => heads.push(head));
    const entry = h.fill('Buy', 2, 21_000);
    h.roles.set('sl-1', 'stop'); h.roles.set('tp-1', 'target');
    h.order({ brokerOrderId: 'sl-1', side: 'Sell', quantity: 2, stopPrice: 20_980, orderType: 'Unsupported' });
    h.order({ brokerOrderId: 'tp-1', side: 'Sell', quantity: 2, limitPrice: 21_040, orderType: 'Unsupported' });
    h.tick(60_000);
    h.order({ brokerOrderId: 'sl-1', side: 'Sell', quantity: 2, stopPrice: 21_000, orderType: 'Unsupported' }); // posun na BE
    h.order({ brokerOrderId: 'sl-1', side: 'Sell', quantity: 2, stopPrice: 21_000, orderType: 'Unsupported' }); // stejná zpráva znovu
    h.order({ brokerOrderId: 'tp-1', side: 'Sell', quantity: 2, limitPrice: 21_060, orderType: 'Unsupported' });
    h.order({ brokerOrderId: 'tp-1', side: 'Sell', quantity: 2, filledQuantity: 2, limitPrice: 21_060, status: 'filled', orderType: 'Unsupported' });
    const exit = h.fill('Sell', 2, 21_060, { brokerOrderId: 'tp-1' });
    h.order({ brokerOrderId: 'sl-1', side: 'Sell', quantity: 2, stopPrice: 21_000, status: 'canceled', orderType: 'Unsupported' }); // úklid druhé nohy

    const page = h.recorder.page(null);
    expect(page.records).toHaveLength(1);
    expect(heads).toEqual([1]);
    const record = page.records[0];
    expect(isRithmicTradeRecord(record)).toBe(true);
    expect(record).toMatchObject({ account: NAME, symbol: SYMBOL, direction: 'Long', quantity: 2, peakQuantity: 2, entryPrice: 21_000, exitPrice: 21_060, exitReason: 'tp', cash: 50_000 });
    expect(record.id).toBe(`Lucid|${NAME}|${SYMBOL}|${entry.fillId}`);
    expect(record.fills.map((item) => [item.id, item.role, item.fee])).toEqual([[entry.fillId, 'entry', 1], [exit.fillId, 'exit', 1]]);
    expect(record.protection.map((event) => [event.kind, event.operation, event.price])).toEqual([
      ['sl', 'new', 20_980], ['tp', 'new', 21_040], ['sl', 'modify', 21_000], ['tp', 'modify', 21_060],
    ]);
    expect(h.memory.records()).toHaveLength(1);

    const trade = rithmicJournalTrade(record)!;
    // MNQ: 60 bodů × 2 ks × 2 USD = 240, poplatky 4 × 0,50.
    expect(trade.history.grossPnl).toBe(240);
    expect(trade.history.fees).toBe(2);
    expect(trade.pnl).toBe(238);
    expect(trade.data).toMatchObject({ instrument: 'MNQ', direction: 'Long', stopLoss: 20_980, takeProfit: 21_040, positionSize: 2, exitReason: 'tp', pnlEstimated: false, groupId: null, isMaster: false });
    expect(trade.history.complete).toBe(true);
    expect(trade.history.protection.filter((event) => event.kind === 'sl').map((event) => event.price)).toEqual([20_980, 21_000]);
  });

  it('přikoupení a částečné výstupy drží jeden obchod; zrušený SL během obchodu ukončí čáru', () => {
    const h = harness();
    h.fill('Sell', 1, 21_000);
    h.order({ brokerOrderId: 'sl', side: 'Buy', quantity: 1, stopPrice: 21_020, tag: 'uiprot-a' });
    h.fill('Sell', 2, 21_010);
    h.order({ brokerOrderId: 'sl', side: 'Buy', quantity: 1, stopPrice: 21_020, tag: 'uiprot-a', status: 'canceled' });
    h.fill('Buy', 1, 20_990);
    h.fill('Buy', 2, 20_980, { tag: 'uiflat-x' });
    const record = h.recorder.page(null).records[0];
    expect(record).toMatchObject({ direction: 'Short', quantity: 3, peakQuantity: 3, exitReason: 'manual' });
    expect(record.entryPrice).toBeCloseTo((21_000 + 2 * 21_010) / 3, 6);
    expect(record.protection.map((event) => [event.operation, event.standalone])).toEqual([['new', true], ['cancel', true]]);
    const trade = rithmicJournalTrade(record)!;
    expect(trade.history.grossPnl).toBe(((21_000 - 20_990) + (21_010 - 20_980) * 2) * 2);
  });

  it('obrat pozice jedním plněním rozdělí plnění mezi dva obchody', () => {
    const h = harness();
    h.fill('Buy', 1, 21_000);
    const flip = h.fill('Sell', 3, 21_010);
    h.fill('Buy', 2, 21_000);
    const records = h.recorder.page(null).records;
    expect(records.map((row) => [row.direction, row.quantity])).toEqual([['Long', 1], ['Short', 2]]);
    expect(records[0].fills[1]).toMatchObject({ id: flip.fillId, quantity: 1, role: 'exit' });
    expect(records[1].fills[0]).toMatchObject({ id: flip.fillId, quantity: 2, role: 'entry' });
    expect(records[1].id).toContain(`${flip.fillId}:r`);
  });

  it('obchod, jehož začátek služba neviděla, se neuloží (žádný odhad)', () => {
    const h = harness();
    h.net.set(`${ACCOUNT}:${SYMBOL}`, 2); // pozice otevřená před startem
    h.fill('Sell', 2, 21_000);
    expect(h.recorder.page(null).records).toHaveLength(0);
    // Další obchod už z nuly ano.
    h.fill('Buy', 1, 21_000);
    h.fill('Sell', 1, 21_005);
    expect(h.recorder.page(null).records).toHaveLength(1);
  });

  it('vstup na víc exekucí (broker pozici chvíli nezná) se uloží, až když počet s brokerem souhlasí', () => {
    const h = harness();
    h.net.set(`${ACCOUNT}:${SYMBOL}`, null); // stav „vyplněno 3“ předběhl exekuce
    h.fill('Buy', 1, 21_000);
    h.fill('Buy', 1, 21_000.25);
    h.net.set(`${ACCOUNT}:${SYMBOL}`, 2);
    h.fill('Buy', 1, 21_000.5); // teď broker ví: 3
    h.fill('Sell', 3, 21_010);
    const record = h.recorder.page(null).records[0];
    expect(record).toMatchObject({ quantity: 3, direction: 'Long' });
    expect(record.issues).toEqual([]);
  });

  it('obchod, u kterého broker pozici nikdy nepotvrdil, se neuloží', () => {
    const h = harness();
    h.net.set(`${ACCOUNT}:${SYMBOL}`, null);
    h.fill('Buy', 1, 21_000);
    h.fill('Sell', 1, 21_010);
    expect(h.recorder.page(null).records).toHaveLength(0);
    expect(h.logs.some((line) => line.includes('nepodařilo ověřit'))).toBe(true);
  });

  it('nesoulad s brokerem rozdělaný obchod zahodí', () => {
    const h = harness();
    h.fill('Buy', 1, 21_000);
    h.net.set(`${ACCOUNT}:${SYMBOL}`, 3); // broker ví o plnění, které záznam neviděl
    h.fill('Sell', 1, 21_010);
    expect(h.recorder.page(null).records).toHaveLength(0);
    expect(h.logs.some((line) => line.includes('neuloží'))).toBe(true);
  });

  it('stejné plnění podruhé se nepočítá', () => {
    const h = harness();
    const first = h.fill('Buy', 1, 21_000);
    h.recorder.onEvent({ type: 'fill', fill: first });
    h.fill('Sell', 1, 21_004);
    expect(h.recorder.page(null).records[0].fills).toHaveLength(2);
  });

  it('po obnově spojení se stejnou pozicí obchod pokračuje s mezerou; s jinou pozicí se zahodí', () => {
    const h = harness();
    h.recorder.onEvent({ type: 'connection', connected: true, at: h.now(), resync: { accountIds: [ACCOUNT], positions: [], orders: [], gapFills: [] } });
    h.fill('Buy', 1, 21_000);
    h.roles.set('sl', 'stop');
    h.order({ brokerOrderId: 'sl', stopPrice: 20_990 });
    const downAt = h.now();
    h.recorder.onEvent({ type: 'connection', connected: false, at: downAt });
    h.tick(30_000);
    const position = { accountId: ACCOUNT, symbol: SYMBOL, netQuantity: 1 };
    const working: BrokerOrder = { tag: '', brokerOrderId: 'sl', accountId: ACCOUNT, symbol: SYMBOL, side: 'Sell', orderType: 'Stop', quantity: 1, filledQuantity: 0, stopPrice: 20_995, status: 'working', updatedAt: h.now() };
    h.recorder.onEvent({ type: 'connection', connected: true, at: h.now(), resync: { accountIds: [ACCOUNT], positions: [position], orders: [working], gapFills: [] } });
    h.fill('Sell', 1, 20_995, { brokerOrderId: 'sl' });
    const record = h.recorder.page(null).records[0];
    expect(record.gaps).toEqual([{ from: downAt, to: downAt + 30_000 }]);
    expect(record.issues).toContain('connection-gap');
    expect(record.exitReason).toBe('sl');
    expect(rithmicJournalTrade(record)!.history.complete).toBe(false);

    h.fill('Buy', 1, 21_000);
    h.recorder.onEvent({ type: 'connection', connected: false, at: h.now() });
    h.recorder.onEvent({ type: 'connection', connected: true, at: h.now(), resync: { accountIds: [ACCOUNT], positions: [], orders: [], gapFills: [] } });
    h.net.set(`${ACCOUNT}:${SYMBOL}`, 0);
    expect(h.recorder.page(null).records).toHaveLength(1);
    h.fill('Buy', 1, 21_000);
    h.fill('Sell', 1, 21_001);
    expect(h.recorder.page(null).records).toHaveLength(2);
  });

  it('rozdělaný obchod přežije restart služby a hotové záznamy drží pořadí', () => {
    const memory = memoryStore();
    const first = harness({ store: memory });
    first.fill('Buy', 1, 21_000);
    first.fill('Sell', 1, 21_002);
    const open = first.fill('Buy', 1, 21_010);
    first.order({ brokerOrderId: 'sl', stopPrice: 21_000 });
    first.recorder.flush();

    const second = harness({ store: memory });
    second.net.set(`${ACCOUNT}:${SYMBOL}`, 1);
    expect(second.recorder.page(null).records).toHaveLength(1);
    second.recorder.onEvent({ type: 'connection', connected: true, at: second.now() + 5_000, resync: { accountIds: [ACCOUNT], positions: [{ accountId: ACCOUNT, symbol: SYMBOL, netQuantity: 1 }], orders: [{ tag: '', brokerOrderId: 'sl', accountId: ACCOUNT, symbol: SYMBOL, side: 'Sell', orderType: 'Stop', quantity: 1, filledQuantity: 0, stopPrice: 21_000, status: 'working', updatedAt: second.now() }], gapFills: [] } });
    second.tick(10_000);
    second.fill('Sell', 1, 21_020);
    const page = second.recorder.page(null);
    expect(page.records.map((row) => row.seq)).toEqual([1, 2]);
    expect(page.records[1].fills[0].id).toBe(open.fillId);
    expect(page.records[1].protection[0]).toMatchObject({ kind: 'sl', operation: 'new', price: 21_000 });
    expect(page.records[1].issues).toContain('connection-gap');
    expect(memory.records()).toHaveLength(2);
  });

  it('stránkuje podle kurzoru appky; kurzor z jiného záznamu začíná od začátku', () => {
    const h = harness();
    for (let i = 0; i < 3; i += 1) { h.fill('Buy', 1, 21_000); h.fill('Sell', 1, 21_001); }
    expect(h.recorder.page({ epoch: 'epoch-1', seq: 2 }).records.map((row) => row.seq)).toEqual([3]);
    expect(h.recorder.page({ epoch: 'jiný', seq: 2 }).records).toHaveLength(3);
    expect(h.recorder.page({ epoch: 'epoch-1', seq: 99 }).records).toHaveLength(3);
    const limited = h.recorder.page(null, 2);
    expect(limited.records).toHaveLength(2);
    expect(limited.more).toBe(true);
    expect(h.recorder.head()).toEqual({ epoch: 'epoch-1', head: 3 });
  });

  it('čekající vstup Limitem se zapíše i s posunem; zrušený pokus před vstupem také', () => {
    const h = harness();
    h.order({ brokerOrderId: 'old', side: 'Buy', orderType: 'Limit', limitPrice: 20_950, tag: 'ui-a' });
    h.order({ brokerOrderId: 'old', side: 'Buy', orderType: 'Limit', limitPrice: 20_950, tag: 'ui-a', status: 'canceled' });
    h.order({ brokerOrderId: 'lim', side: 'Buy', orderType: 'Limit', limitPrice: 20_990, tag: 'ui-b' });
    h.order({ brokerOrderId: 'lim', side: 'Buy', orderType: 'Limit', limitPrice: 20_995, tag: 'ui-b' });
    h.fill('Buy', 1, 20_995, { brokerOrderId: 'lim' });
    h.fill('Sell', 1, 21_000);
    const record = h.recorder.page(null).records[0];
    expect(record.entryOrders.map((item) => [item.orderId, item.end?.kind, item.legs.map((leg) => leg.price)])).toEqual([
      ['old', 'cancel', [20_950]], ['lim', 'fill', [20_990, 20_995]],
    ]);
    expect(record.protection).toHaveLength(0);
  });

  it('bez známé sazby poplatků uloží hrubý výsledek a řekne to', () => {
    const h = harness({ feeRate: null });
    h.fill('Buy', 1, 21_000);
    h.fill('Sell', 1, 21_010);
    const trade = rithmicJournalTrade(h.recorder.page(null).records[0])!;
    expect(trade.feesKnown).toBe(false);
    expect(trade.pnl).toBe(20);
    expect(trade.history.netPnl).toBeNull();
    expect(trade.history.issues).toContain('fees-unknown');
  });

  it('kopie se váže k obchodu leadera a leader je označen', () => {
    const names = { 1: 'LEAD', 2: 'FOLLOW' };
    const h = harness({ names, copyLeader: () => 'LEAD' });
    const lead = h.fill('Buy', 1, 21_000, { accountId: 1 });
    h.fill('Buy', 2, 21_000.25, { accountId: 2 });
    h.fill('Sell', 1, 21_010, { accountId: 1 });
    h.fill('Sell', 2, 21_009.75, { accountId: 2 });
    const [leader, follower] = h.recorder.page(null).records;
    expect(leader.group).toEqual({ id: `LEAD|${SYMBOL}|${lead.fillId}`, leader: true });
    expect(follower.group).toEqual({ id: `LEAD|${SYMBOL}|${lead.fillId}`, leader: false });
    const trades = [leader, follower].map((row) => rithmicJournalTrade(row)!);
    expect(trades[0].data.groupId).toBe(trades[1].data.groupId);
    expect(trades.map((row) => row.data.isMaster)).toEqual([true, false]);
  });

  it('chyba úložiště ani vadná událost nevyhodí výjimku do obchodní služby', () => {
    const store: TradeJournalStore = {
      loadState: () => { throw new Error('disk'); }, saveState: () => { throw new Error('disk'); },
      loadRecords: () => { throw new Error('disk'); }, appendRecord: () => { throw new Error('disk'); }, replaceRecords: () => { throw new Error('disk'); },
    };
    const recorder = new TradeRecorder({ system: 'Lucid', environment: 'live', accountName: () => NAME, executionNet: () => { throw new Error('broker'); }, store, newEpoch: () => 'e', log: () => undefined, defer: (run) => run() });
    expect(() => recorder.onEvent({ type: 'fill', fill: { fillId: 'a', tag: '', brokerOrderId: 'o', accountId: 1, symbol: SYMBOL, side: 'Buy', quantity: 1, price: 1, filledAt: 1 } })).not.toThrow();
    expect(() => recorder.onEvent({ type: 'order' } as unknown as BrokerEvent)).not.toThrow();
    expect(() => recorder.flush()).not.toThrow();
  });

  it('neznámý kontrakt appka neuloží', () => {
    const h = harness();
    h.fill('Buy', 1, 10, { symbol: 'XYZZ6' });
    h.fill('Sell', 1, 11, { symbol: 'XYZZ6' });
    expect(rithmicJournalTrade(h.recorder.page(null).records[0])).toBeNull();
  });
});

describe('zapojení záznamu obchodů ve službě a appce (jen čtení, INV-UI-01)', () => {
  const source = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8');

  it('záznam neimportuje obchodní část služby a nic nezapisuje brokerovi', () => {
    const recorder = source('services/rithmic/tradeRecorder.ts');
    expect(recorder).not.toMatch(/from '\.\/(localExec|rithmicBroker|rithmicProtection|copier\/)/);
    expect(recorder).not.toMatch(/placeOrder|placeBracket|cancelOrder|modifyOrder|flatten/);
  });

  it('služba čtení záznamu vyřizuje před rozpočtem příkazů a mimo příkazy k brokerovi', () => {
    const server = source('scripts/rithmic/devTradeServer.ts');
    const journal = server.indexOf("alertOp === 'trade-journal'");
    const budget = server.indexOf("throw new Error('příliš mnoho příkazů za krátkou dobu')");
    expect(journal).toBeGreaterThan(0);
    expect(journal).toBeLessThan(budget);
    const block = server.slice(journal, server.indexOf("alertOp === 'alerts-key'", journal));
    expect(block).toContain('tradeRecorder.page(');
    expect(block).not.toMatch(/exec|broker\.|copier/);
    // Posluchač brokera jde přes `onEvent`, který výjimku nikdy nepustí dál.
    expect(server).toContain('broker.subscribe((event) => recorder.onEvent(event));');
  });

  it('appka čtení záznamu nevede jako příkaz a ukládá jen přes funkci databáze', () => {
    expect(source('lib/rithmicLocalConnection.ts')).toContain("'refresh-accounts', 'trade-journal', 'default-account']");
    const sync = source('services/rithmicTradeJournalSync.ts');
    expect(sync).toContain("supabase.rpc('save_rithmic_trade'");
    expect(sync).not.toMatch(/from\('trades'\)|from\('trade_execution_history'\)/);
  });
});

describe('záznam obchodů — nálezy kontroly 7. 12.', () => {
  it('neúplný výchozí stav po výpadku: průběh mezery není doložený → obchod se neuloží', () => {
    const h = harness();
    h.recorder.onEvent({ type: 'connection', connected: true, at: h.now(), resync: { accountIds: [ACCOUNT], positions: [], orders: [], gapFills: [], complete: false } });
    h.fill('Buy', 1, 21_000);
    h.recorder.onEvent({ type: 'connection', connected: false, at: h.now() });
    h.tick(10_000);
    h.recorder.onEvent({ type: 'connection', connected: true, at: h.now(), resync: { accountIds: [ACCOUNT], positions: [{ accountId: ACCOUNT, symbol: SYMBOL, netQuantity: 1 }], orders: [], gapFills: [], complete: false } });
    h.fill('Sell', 1, 21_005);
    expect(h.recorder.page(null).records).toHaveLength(0);
  });

  it('restart se stejnou pozicí, ale SL se mezitím vyplnil (jiný obchod) → neuloží se', () => {
    const memory = memoryStore();
    const first = harness({ store: memory });
    first.fill('Buy', 1, 21_000);
    first.roles.set('sl', 'stop');
    first.order({ brokerOrderId: 'sl', stopPrice: 20_990 });
    first.recorder.flush();
    for (const snapshotOrders of [[], [{ tag: '', brokerOrderId: 'sl', accountId: ACCOUNT, symbol: SYMBOL, side: 'Sell', orderType: 'Stop', quantity: 1, filledQuantity: 1, stopPrice: 20_990, status: 'filled', updatedAt: 1 } as BrokerOrder]]) {
      const second = harness({ store: memory });
      second.net.set(`${ACCOUNT}:${SYMBOL}`, 1);
      second.recorder.onEvent({ type: 'connection', connected: true, at: second.now(), resync: { accountIds: [ACCOUNT], positions: [{ accountId: ACCOUNT, symbol: SYMBOL, netQuantity: 1 }], orders: snapshotOrders, gapFills: [] } });
      second.fill('Sell', 1, 21_020);
      expect(second.recorder.page(null).records).toHaveLength(0);
    }
  });

  it('restart: příkazy výchozího stavu chodí PŘED zprávou o spojení — změna v mezeře se pozná i tak', () => {
    const position = { accountId: ACCOUNT, symbol: SYMBOL, netQuantity: 1 };
    const run = (baseline: Partial<BrokerOrder> & { brokerOrderId: string }, later = 10_000) => {
      const memory = memoryStore();
      const first = harness({ store: memory });
      first.fill('Buy', 1, 21_000);
      first.roles.set('sl', 'stop');
      first.order({ brokerOrderId: 'sl', stopPrice: 20_990 });
      first.recorder.flush();
      const second = harness({ store: memory });
      second.net.set(`${ACCOUNT}:${SYMBOL}`, 1);
      second.tick(later);
      second.order(baseline);
      const sl = { tag: '', brokerOrderId: 'sl', accountId: ACCOUNT, symbol: SYMBOL, side: 'Sell', orderType: 'Stop', quantity: 1, filledQuantity: 0, stopPrice: 20_990, status: 'working', updatedAt: second.now() } as BrokerOrder;
      second.recorder.onEvent({ type: 'connection', connected: true, at: second.now(), resync: { accountIds: [ACCOUNT], positions: [position], orders: baseline.brokerOrderId === 'sl' ? [] : [sl], gapFills: [] } });
      second.fill('Sell', 1, 21_020, { fillId: 'close' });
      return second.recorder.page(null).records.length;
    };
    // SL se v mezeře vyplnil a pozice se vrátila jiným obchodem.
    expect(run({ brokerOrderId: 'sl', stopPrice: 20_990, filledQuantity: 1, status: 'filled' })).toBe(0);
    // Dosud neviděný příkaz vyplněný během mezery (ruční zavření a nový vstup).
    expect(run({ brokerOrderId: 'x', orderType: 'Market', filledQuantity: 1, status: 'filled' })).toBe(0);
    // Starý vyplněný příkaz z doby před mezerou obchod nezahodí.
    expect(run({ brokerOrderId: 'old', orderType: 'Market', filledQuantity: 1, status: 'filled', updatedAt: 1 })).toBe(1);
  });

  it('zbylý podmíněný obchod po čase zmizí a další skutečný obchod se uloží; ruční zavření jen podle vlastního zavření', () => {
    const h = harness();
    h.net.set(`${ACCOUNT}:${SYMBOL}`, null);
    h.fill('Sell', 1, 21_000); // výstup, jehož obchod záznam nezná
    h.tick(200_000);
    h.net.set(`${ACCOUNT}:${SYMBOL}`, 0);
    h.fill('Buy', 1, 21_000);
    h.fill('Sell', 1, 21_004, { tag: 'ui-abc', brokerOrderId: 'leg' }); // noha se značkou vstupu, bez role
    const record = h.recorder.page(null).records[0];
    expect(record.direction).toBe('Long');
    expect(record.exitReason).toBeUndefined();
  });

  it('neúplný výchozí stav s jinou pozicí obchod zahodí', () => {
    const h = harness();
    h.fill('Buy', 1, 21_000);
    h.recorder.onEvent({ type: 'connection', connected: true, at: h.now(), resync: { accountIds: [ACCOUNT], positions: [], orders: [], gapFills: [], complete: false } });
    h.net.set(`${ACCOUNT}:${SYMBOL}`, 0);
    h.fill('Buy', 1, 21_000);
    h.fill('Sell', 1, 21_001);
    expect(h.recorder.page(null).records).toHaveLength(1);
  });

  it('nečitelný stav hotové záznamy nesmaže: nová identita, pořadí od 1', () => {
    const memory = memoryStore();
    const first = harness({ store: memory });
    for (let i = 0; i < 2; i += 1) { first.fill('Buy', 1, 21_000); first.fill('Sell', 1, 21_001); }
    const ids = first.recorder.page(null).records.map((row) => row.id);
    const broken: TradeJournalStore = { ...memory.store, loadState: () => { throw new Error('prázdný soubor'); } };
    const recorder = new TradeRecorder({ system: 'Lucid', environment: 'live', accountName: () => NAME, executionNet: () => 0, store: broken, newEpoch: () => 'epoch-2', log: () => undefined, defer: (run, ms) => { if (ms === 0) run(); } });
    const page = recorder.page({ epoch: 'epoch-1', seq: 2 });
    expect(page.epoch).toBe('epoch-2');
    expect(page.records.map((row) => [row.id, row.seq])).toEqual([[ids[0], 1], [ids[1], 2]]);
    expect(memory.records()).toHaveLength(2);
  });

  it('cizí příkaz bez role: zadaný před obchodem se nepočítá, zadaný během obchodu je jen odhad', () => {
    const h = harness();
    h.order({ brokerOrderId: 'early', side: 'Sell', orderType: 'Limit', limitPrice: 21_050 }); // spíš vstup do shortu
    h.fill('Buy', 1, 21_000);
    h.order({ brokerOrderId: 'late', side: 'Sell', orderType: 'Stop', stopPrice: 20_990 });
    h.order({ brokerOrderId: 'late', side: 'Sell', orderType: 'Stop', stopPrice: 20_990, filledQuantity: 1, status: 'filled' });
    h.fill('Sell', 1, 20_990, { brokerOrderId: 'late' });
    const record = h.recorder.page(null).records[0];
    expect(record.protection.map((event) => [event.orderId, event.kind, event.inferred])).toEqual([['late', 'sl', true]]);
    expect(record.exitReason).toBeUndefined();
    expect(rithmicJournalTrade(record)!.data).not.toHaveProperty('stopLoss');
  });

  it('plnění dřív než zpráva o příkazu a konec nohy dřív než plnění obchod nerozbijí', () => {
    const h = harness();
    h.fill('Buy', 1, 21_000, { brokerOrderId: 'entry' });
    h.order({ brokerOrderId: 'entry', side: 'Buy', orderType: 'Limit', limitPrice: 21_000, filledQuantity: 1, status: 'filled', tag: 'ui-a' });
    h.roles.set('sl', 'stop');
    h.order({ brokerOrderId: 'sl', stopPrice: 20_990 });
    h.order({ brokerOrderId: 'sl', stopPrice: 20_990, filledQuantity: 1, status: 'filled' });
    h.fill('Sell', 1, 20_990, { brokerOrderId: 'sl' });
    const record = h.recorder.page(null).records[0];
    expect(record.exitReason).toBe('sl');
    expect(record.protection.map((event) => event.operation)).toEqual(['new']);
  });

  it('zápis na disk a oznámení appce běží až mimo zpracování události brokera', () => {
    const memory = memoryStore();
    const queue: Array<() => void> = [];
    const net = new Map<string, number>();
    const recorder = new TradeRecorder({ system: 'Lucid', environment: 'live', accountName: () => NAME, executionNet: (id, symbol) => net.get(`${id}:${symbol}`) ?? 0, store: memory.store, newEpoch: () => 'e', log: () => undefined, defer: (run) => { queue.push(run); } });
    const heads: number[] = [];
    recorder.subscribe((head) => heads.push(head));
    const send = (fillId: string, side: 'Buy' | 'Sell') => { net.set(`${ACCOUNT}:${SYMBOL}`, side === 'Buy' ? 1 : 0); recorder.onEvent({ type: 'fill', fill: { fillId, tag: '', brokerOrderId: 'o', accountId: ACCOUNT, symbol: SYMBOL, side, quantity: 1, price: 21_000, filledAt: 1_800_000_000_000 } }); };
    send('a', 'Buy'); send('b', 'Sell');
    expect(memory.records()).toHaveLength(0);
    expect(heads).toEqual([]);
    expect(recorder.page(null).records).toHaveLength(1); // v paměti už je
    for (const run of queue.splice(0)) run();
    expect(memory.records()).toHaveLength(1);
    expect(heads).toEqual([1]);
    send('c', 'Buy'); send('d', 'Sell');
    recorder.flush(); // ukončení služby zapíše hned
    expect(memory.records()).toHaveLength(2);
  });

  it('stránka má strop velikosti, ale vždy aspoň jeden záznam', () => {
    const h = harness();
    for (let i = 0; i < 3; i += 1) {
      h.fill('Buy', 1, 21_000);
      h.roles.set(`sl${i}`, 'stop');
      for (let step = 0; step < 190; step += 1) h.order({ brokerOrderId: `sl${i}`, stopPrice: 20_900 + step * 0.25, tag: 'x'.repeat(10) });
      h.fill('Sell', 1, 21_001);
    }
    const size = JSON.stringify(h.recorder.page(null, 1).records[0]).length;
    expect(size).toBeGreaterThan(10_000);
    expect(h.recorder.page(null).records.length).toBeGreaterThanOrEqual(1);
  });
});
