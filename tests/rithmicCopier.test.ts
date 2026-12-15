// Jádro kopírky Rithmic (docs/reviews/rithmic-copier-design-20261129.md) nad falešnými účty.
// Každý blok kryje pravidlo z návrhu / nález oponentury (N*) a příslušný INV.
import { describe, expect, it } from 'vitest';
import type { LocalExecCommand, LocalExecOrderView, LocalExecResult, LocalExecState } from '../services/rithmic/localExec';
import { RithmicCopier, copierGroupsProblem, copierInstallProblem, type CopierAccountPort, type CopierDurable, type CopierGroupConfig, type CopierStore } from '../services/rithmic/copier/rithmicCopier';
import { followerClientId, followerQuantity, translateForFollower } from '../services/rithmic/copier/copierTranslate';

const SYM = 'MNQZ6';

function baseState(): LocalExecState {
  return {
    seq: 0, at: 0, connected: true, halted: false, environment: 'demo', accountId: 1, positions: [], orders: [], brackets: [],
    incidents: [], rejections: [], blocked: null, maxParts: 20, bareAdd: false, stopAdd: false, closes: [], marks: [],
  };
}

type Handler = (command: LocalExecCommand) => Promise<LocalExecResult> | LocalExecResult;

class FakeAccount implements CopierAccountPort {
  st = baseState();
  net: number | null = 0;
  pending = false;
  avail = true;
  epoch = 1;
  legs = new Set<string>();
  calls: LocalExecCommand[] = [];
  private nextId = 1;
  handler: Handler = (command) => this.ok(command);
  constructor(readonly account: string, private readonly prefix: string) {}
  ok(command: LocalExecCommand): LocalExecResult {
    const id = `${this.prefix}${this.nextId++}`;
    if (command.op === 'protect-pair') return { ok: true, result: { stopOrderId: `${id}s`, targetOrderId: `${id}t` } };
    return { ok: true, result: { orderId: id } };
  }
  contexts: Array<{ route?: string } | undefined> = [];
  async execute(command: LocalExecCommand, context?: { route?: string }): Promise<LocalExecResult> { this.calls.push(command); this.contexts.push(context); return this.handler(command); }
  state(): LocalExecState { return this.st; }
  executionNet(): number | null { return this.net; }
  hasPendingWrites(): boolean { return this.pending; }
  available(): boolean { return this.avail; }
  accountId(): number { return this.account.charCodeAt(0) * 1000 + this.account.charCodeAt(this.account.length - 1); }
  routeEpoch(): number { return this.epoch; }
  ownLegIds(): ReadonlySet<string> { return this.legs; }
  /** Záznam vyplnění otevřeného obchodu (důkaz původu pozice). */
  setFills(fills: Array<{ orderId: string; quantity: number; side?: 'Buy' | 'Sell'; role?: 'entry' | 'exit' }>, whole = true): void {
    this.st = { ...this.st, marks: [{ symbol: SYM, open: true, whole, fills: fills.map((fill, index) => ({ id: `f${index}`, at: 0, price: 100, side: fill.side ?? 'Buy', role: fill.role ?? 'entry', orderId: fill.orderId, quantity: fill.quantity })) }] };
  }
  setPosition(net: number): void { this.net = net; this.st = { ...this.st, positions: net === 0 ? [] : [{ symbol: SYM, netQuantity: net }] }; }
  setOrders(orders: Array<Partial<LocalExecOrderView> & { orderId: string }>): void {
    this.st = { ...this.st, orders: orders.map((order) => ({ symbol: SYM, side: 'Sell', quantity: 1, filledQuantity: 0, status: 'working', role: 'other', ...order }) as LocalExecOrderView) };
  }
}

function memoryStore(initial: CopierDurable | null = null): CopierStore & { saved: CopierDurable | null; fail: boolean } {
  return {
    saved: initial, fail: false,
    load() { return this.saved ? JSON.parse(JSON.stringify(this.saved)) as CopierDurable : null; },
    save(state) { if (this.fail) throw new Error('disk'); this.saved = JSON.parse(JSON.stringify(state)) as CopierDurable; },
  };
}

const GROUP: CopierGroupConfig = {
  id: 'g1', name: 'Lucid', leader: 'L1',
  followers: [{ account: 'F1', multiplier: 2, maxContracts: null, enabled: true }, { account: 'F2', multiplier: 0.5, maxContracts: null, enabled: true }],
};

function setup(options: { store?: ReturnType<typeof memoryStore>; groups?: CopierGroupConfig[]; consent?: (account: string) => string | null; safety?: () => number | null; busy?: (account: string) => string | null; anyLeader?: boolean } = {}) {
  let now = 1_000_000;
  const leader = new FakeAccount('L1', 'L');
  const f1 = new FakeAccount('F1', 'A');
  const f2 = new FakeAccount('F2', 'B');
  const accounts = new Map([['L1', leader], ['F1', f1], ['F2', f2]]);
  const store = options.store ?? memoryStore();
  const copier = new RithmicCopier({
    store, port: (account) => accounts.get(account) ?? null, chartAccount: 'L1', symbols: () => [SYM],
    consentProblem: options.consent ?? (() => null), tradingProblem: () => null,
    armExpiresAt: (at) => at + 3_600_000, sessionEndAt: (at) => at + 7_200_000, now: () => now,
    ...(options.safety ? { safetyEpoch: options.safety } : {}),
    ...(options.busy ? { accountBusy: options.busy } : {}),
    ...(options.anyLeader ? { anyLeader: true } : {}),
  });
  if (!options.store?.saved) expect(copier.setGroups(options.groups ?? [GROUP])).toEqual({ ok: true });
  const tick = async (ms: number) => { now += ms; await copier.evaluate(); };
  return { copier, leader, f1, f2, store, tick, advance: (ms: number) => { now += ms; }, at: () => now };
}

const entry = (quantity: number, extra: Partial<Extract<LocalExecCommand, { op: 'entry' }>> = {}): LocalExecCommand =>
  ({ op: 'entry', clientId: 'abc123', symbol: SYM, side: 'Buy', quantity, orderType: 'Market', stopPrice: 100, targetPrice: 120, referencePrice: 110, expectedPosition: '[0,[]]', ...extra });

describe('překlad a množství', () => {
  it('násobek se zaokrouhluje dolů, strop platí', () => {
    expect(followerQuantity(3, { multiplier: 0.5, maxContracts: null })).toBe(1);
    expect(followerQuantity(30, { multiplier: 0.1, maxContracts: null })).toBe(3);
    expect(followerQuantity(5, { multiplier: 2, maxContracts: 4 })).toBe(4);
    expect(followerQuantity(1, { multiplier: 0.5, maxContracts: null })).toBe(0);
  });
  it('clientId followera je jiné pro každý účet, nejvýš 30 znaků a drží předponu add- (N1)', () => {
    const a = followerClientId('abcdefghijklmnopqrstuvwxyz0123', 'F1');
    const b = followerClientId('abcdefghijklmnopqrstuvwxyz0123', 'F2');
    expect(a).not.toBe(b);
    expect(a.length).toBeLessThanOrEqual(30);
    expect(followerClientId('add-xyz', 'F1').startsWith('add-')).toBe(true);
    expect(followerClientId('abc', 'F1')).toBe(followerClientId('abc', 'F1'));
  });
  it('odebrání z pozice srovná followera na poměr zbytku leadera', () => {
    const follower = baseState();
    follower.positions = [{ symbol: SYM, netQuantity: 4 }];
    const plan = translateForFollower({ command: entry(1, { reduceOnly: true, orderType: 'Market' }), leaderBefore: baseState(), follower, config: GROUP.followers[0], episode: null, leaderNet: 2, nonce: 'n1' });
    expect(plan).toMatchObject({ kind: 'send', command: { quantity: 2, reduceOnly: true } });
  });
});

describe('zapnutí (INV-ARM-01, INV-DEFAULT-01)', () => {
  it('start je vypnuto a zapne se jen s flat účty', () => {
    const { copier } = setup();
    expect(copier.mode()).toBe('off');
    expect(copier.arm('g1')).toEqual({ ok: true });
    expect(copier.mode()).toBe('armed');
  });
  it('pozice, příkaz, neznámá pozice, nepřipojený účet, chybějící souhlas = nezapne', () => {
    const { copier, f1, f2, leader } = setup({ consent: (account) => (account === 'F2' ? 'souhlas neplatí' : null) });
    f1.setPosition(1);
    leader.setOrders([{ orderId: 'x', tag: 'ui-q', role: 'entry' }]);
    f2.st = { ...f2.st, connected: false };
    const result = copier.arm('g1');
    expect(result.ok).toBe(false);
    const text = (result as { blockers: string[] }).blockers.join('\n');
    expect(text).toMatch(/F1: má otevřenou pozici/);
    expect(text).toMatch(/L1: má 1 pracující/);
    expect(text).toMatch(/F2: účet není připojený/);
    expect(text).toMatch(/F2: souhlas neplatí/);
    f1.setPosition(0);
    f1.net = null;
    expect((copier.arm('g1') as { blockers: string[] }).blockers.join('\n')).toMatch(/F1: pozice na MNQZ6 není potvrzená/);
  });
  it('jeden účet grafu (dosavadní instalace): leader skupiny musí být účet grafu (critic 2. kolo, P1-1)', () => {
    const { copier } = setup({ groups: [{ ...GROUP, leader: 'F1', followers: [{ account: 'L1', multiplier: 1, maxContracts: null, enabled: true }] }] });
    expect(copier.armBlockers('g1').join()).toMatch(/není účet obchodovaný z grafu/);
  });
  it('leader skupiny může být kterýkoli obchodovatelný účet (§27 bod 2); neviditelný leader blokuje', () => {
    const { copier, f1 } = setup({ anyLeader: true, groups: [{ ...GROUP, leader: 'F1', followers: [{ account: 'L1', multiplier: 1, maxContracts: null, enabled: true }] }] });
    expect(copier.armBlockers('g1').join()).not.toMatch(/není účet obchodovaný z grafu/);
    f1.avail = false;
    expect(copier.armBlockers('g1').join()).toMatch(/F1: přihlášení účet nevidí/);
  });
  it('kill je jednosměrný', () => {
    const { copier } = setup();
    copier.kill();
    expect(copier.arm('g1').ok).toBe(false);
    expect(copier.mode()).toBe('kill');
  });
  it('konfigurace: účet ve dvou skupinách a neplatný násobek se odmítnou', () => {
    expect(copierGroupsProblem([GROUP, { id: 'g2', name: 'x', leader: 'F1', followers: [] }])).toMatch(/ve dvou skupinách/);
    expect(copierGroupsProblem([{ ...GROUP, followers: [{ account: 'F1', multiplier: 0, maxContracts: null, enabled: true }] }])).toMatch(/násobek/);
  });
});

describe('rozeslání vstupu (návrh §5)', () => {
  it('leader první, pak followeři s násobkem, vlastním clientId a bez zobrazené pozice leadera', async () => {
    const { copier, leader, f1, f2 } = setup();
    copier.arm('g1');
    const out = await copier.executeLeader(entry(3));
    expect(out.leader.ok).toBe(true);
    expect(leader.calls).toHaveLength(1);
    expect(f1.calls[0]).toMatchObject({ op: 'entry', quantity: 6, stopPrice: 100, targetPrice: 120 });
    expect(f2.calls[0]).toMatchObject({ op: 'entry', quantity: 1 });
    expect((f1.calls[0] as { clientId: string }).clientId).not.toBe('abc123');
    expect((f1.calls[0] as { clientId: string }).clientId).not.toBe((f2.calls[0] as { clientId: string }).clientId);
    expect(f1.calls[0]).not.toHaveProperty('expectedPosition');
  });
  it('násobek dávající 0 ks follower vynechá a vyřadí z obchodu', async () => {
    const { copier, f2 } = setup();
    copier.arm('g1');
    const out = await copier.executeLeader(entry(1));
    expect(f2.calls).toHaveLength(0);
    expect(out.copier?.results.find((item) => item.account === 'F2')).toMatchObject({ outcome: 'skip' });
    expect(copier.status().accounts.find((item) => item.account === 'F2')?.episode?.sidelined).toMatch(/0 ks/);
  });
  it('odmítnutí leadera = followerům nic; neznámý výsledek leadera = incident a vypnutí', async () => {
    const { copier, leader, f1 } = setup();
    copier.arm('g1');
    leader.handler = () => ({ ok: false, sent: false, error: 'Limit přes trh' });
    await copier.executeLeader(entry(1));
    expect(f1.calls).toHaveLength(0);
    expect(copier.mode()).toBe('armed');
    leader.handler = () => ({ ok: false, sent: 'unknown', error: 'timeout' });
    await copier.executeLeader(entry(1));
    expect(f1.calls).toHaveLength(0);
    expect(copier.mode()).toBe('off');
    expect(copier.status().incident?.kind).toBe('leader-unknown');
  });
  it('neznámý výsledek u followera = incident, kniha unknown, zapnutí blokované do potvrzení (INV-OUTBOX-02)', async () => {
    const { copier, f1, store } = setup();
    copier.arm('g1');
    f1.handler = () => ({ ok: false, sent: 'unknown', error: 'spojení spadlo' });
    await copier.executeLeader(entry(1));
    expect(copier.mode()).not.toBe('armed');
    expect(store.saved?.ledger.some((item) => item.account === 'F1' && item.state === 'unknown')).toBe(true);
    expect((copier.arm('g1') as { blockers: string[] }).blockers.join()).toMatch(/neznámý výsledek/);
    const incident = copier.status().incident!;
    expect(copier.acknowledge('jiný').ok).toBe(false);
    expect(copier.acknowledge(incident.id).ok).toBe(true);
  });
  it('odmítnutí vstupu followera před odesláním → follower vynechá obchod, kopírka jede dál', async () => {
    const { copier, f1 } = setup();
    copier.arm('g1');
    f1.handler = () => ({ ok: false, sent: false, error: 'limit RMS' });
    await copier.executeLeader(entry(1));
    expect(copier.mode()).toBe('armed');
    expect(copier.status().accounts.find((item) => item.account === 'F1')?.episode?.sidelined).toMatch(/limit RMS/);
  });
  it('kniha zápisu se uloží PŘED odesláním; když nejde uložit, follower nic nedostane (INV-OUTBOX-01)', async () => {
    const { copier, f1, store } = setup();
    copier.arm('g1');
    let ledgerAtSend: string | null = null;
    f1.handler = (command) => { ledgerAtSend = store.saved?.ledger.at(-1)?.state ?? null; return f1.ok(command); };
    await copier.executeLeader(entry(1));
    expect(ledgerAtSend).toBe('sent');
    store.fail = true;
    f1.calls.length = 0;
    await copier.executeLeader(entry(1, { clientId: 'abc124' }));
    expect(f1.calls).toHaveLength(0);
  });
});

describe('brzdy a generace (N4, N5, INV-FRESH-01)', () => {
  it('zavření během čekání na leadera zastaví rozeslání vstupu followerům', async () => {
    const { copier, leader, f1 } = setup();
    copier.arm('g1');
    let release: (value: LocalExecResult) => void = () => undefined;
    leader.handler = (command) => (command.op === 'entry' ? new Promise((resolve) => { release = resolve; }) : leader.ok(command));
    const running = copier.executeLeader(entry(1));
    await Promise.resolve();
    f1.setPosition(0);
    await copier.executeLeader({ op: 'flatten', clientId: 'fl1', symbol: SYM });
    release({ ok: true, result: { orderId: 'L9' } });
    const out = await running;
    expect(f1.calls.some((command) => command.op === 'entry')).toBe(false);
    expect(out.copier?.results[0]?.detail).toMatch(/brzda/);
  });
  it('writeProblem: povolení platí jen pro generaci rozeslání; brzda ho zneplatní', async () => {
    const { copier, f1 } = setup();
    copier.arm('g1');
    let inside: string | null = 'nezavoláno';
    let after: string | null = 'nezavoláno';
    f1.handler = (command) => { inside = copier.writeProblem('F1'); copier.disarm('test'); after = copier.writeProblem('F1'); return f1.ok(command); };
    await copier.executeLeader(entry(1));
    expect(inside).toBeNull();
    expect(after).toMatch(/vypnutá/);
    expect(copier.writeProblem('F2')).not.toBeNull();
  });
  it('dva posuny po sobě dorazí followerovi ve stejném pořadí (fronta skupiny)', async () => {
    const { copier, leader, f1 } = setup();
    copier.arm('g1');
    await copier.executeLeader(entry(1));
    leader.setPosition(1);
    f1.setPosition(2);
    leader.setOrders([{ orderId: 'Ls', role: 'stop', entryId: 'L1', price: 100 }]);
    f1.setOrders([{ orderId: 'As', role: 'stop', entryId: 'A1', price: 100 }]);
    let slow = true;
    leader.handler = async (command) => { if (slow) { slow = false; await new Promise((resolve) => setTimeout(resolve, 20)); } return leader.ok(command); };
    await Promise.all([copier.executeLeader({ op: 'move', orderId: 'Ls', price: 101 }), copier.executeLeader({ op: 'move', orderId: 'Ls', price: 102 })]);
    const moves = f1.calls.filter((command) => command.op === 'move') as Array<{ price: number }>;
    expect(moves.map((command) => command.price)).toEqual([101, 102]);
  });
});

describe('správa kopie (vazby přes čísla příkazů)', () => {
  async function inTrade() {
    const ctx = setup();
    ctx.copier.arm('g1');
    await ctx.copier.executeLeader(entry(1)); // L1 → A1 (F1), F2 vynechán (0 ks)
    ctx.leader.setPosition(1);
    ctx.f1.setPosition(2);
    ctx.leader.setOrders([{ orderId: 'Ls', role: 'stop', entryId: 'L1', price: 100 }, { orderId: 'Lt', role: 'target', entryId: 'L1', price: 120 }]);
    ctx.f1.setOrders([{ orderId: 'As', role: 'stop', entryId: 'A1', price: 100, quantity: 2 }, { orderId: 'At', role: 'target', entryId: 'A1', price: 120, quantity: 2 }]);
    return ctx;
  }
  it('TP k pozici jen se SL (výměna za pár): nový SL leadera je spárovaný a jeho posun dojde k followerovi (10. 12. 2026)', async () => {
    const { copier, leader, f1 } = await inTrade();
    // Výměna za pár vrací orderId nohy, kterou obsluha zadala (TP), a k tomu obě nohy páru.
    leader.handler = (command) => (command.op === 'protect' ? { ok: true, result: { orderId: 'Lt2', stopOrderId: 'Ls2', targetOrderId: 'Lt2', quantity: 1, paired: true } } : leader.ok(command));
    f1.handler = (command) => (command.op === 'protect' ? { ok: true, result: { orderId: 'At2', stopOrderId: 'As2', targetOrderId: 'At2', quantity: 2, paired: true } } : f1.ok(command));
    await copier.executeLeader({ op: 'protect', clientId: 'p1', symbol: SYM, kind: 'target', price: 120 } as LocalExecCommand);
    leader.setOrders([{ orderId: 'Ls2', role: 'stop', price: 100, tag: 'uiprot-p1s' }, { orderId: 'Lt2', role: 'target', price: 120, tag: 'uiprot-p1' }]);
    f1.setOrders([{ orderId: 'As2', role: 'stop', price: 100, quantity: 2, tag: 'uiprot-xs' }, { orderId: 'At2', role: 'target', price: 120, quantity: 2, tag: 'uiprot-x' }]);
    await copier.executeLeader({ op: 'move', orderId: 'Ls2', price: 105 });
    expect(f1.calls.at(-1)).toEqual({ op: 'move', orderId: 'As2', price: 105 });
  });
  it('posun SL leadera posune nohu followera u spárovaného vstupu', async () => {
    const { copier, f1 } = await inTrade();
    await copier.executeLeader({ op: 'move', orderId: 'Ls', price: 105 });
    expect(f1.calls.at(-1)).toEqual({ op: 'move', orderId: 'As', price: 105 });
  });
  describe('follower vyplněný po částech (víc noh k jednomu vstupu, 2. 12. 2026)', () => {
    async function split() {
      const ctx = await inTrade();
      ctx.f1.setOrders([
        { orderId: 'As1', role: 'stop', entryId: 'A1', price: 100, quantity: 1 }, { orderId: 'At1', role: 'target', entryId: 'A1', price: 120, quantity: 1 },
        { orderId: 'As2', role: 'stop', entryId: 'A1', price: 100, quantity: 1 }, { orderId: 'At2', role: 'target', entryId: 'A1', price: 120, quantity: 1 },
      ]);
      protectedEntry(ctx.f1);
      return ctx;
    }
    const protectedEntry = (account: FakeAccount, state: 'protected' | 'unprotected' = 'protected') => {
      account.st = { ...account.st, brackets: [{ entryId: 'A1', symbol: SYM, state, detail: '' }] };
    };
    /** Posun u skutečného `LocalExec` vrací číslo posunuté nohy (kopírka si ho uloží jako přímou vazbu). */
    const echoMoves = (...accounts: FakeAccount[]) => {
      for (const account of accounts) account.handler = (command) => (command.op === 'move' ? { ok: true, result: { orderId: command.orderId } } : account.ok(command));
    };
    it('posun jediného TP leadera posune všechny TP spárovaného vstupu followera (jen ty, s jejich cenami)', async () => {
      const { copier, f1 } = await split();
      await copier.executeLeader({ op: 'move', orderId: 'Lt', price: 123 });
      expect(f1.calls.at(-1)).toEqual({ op: 'move-legs', symbol: SYM, role: 'target', price: 123, subset: true, expect: [{ orderId: 'At1', price: 120 }, { orderId: 'At2', price: 120 }] });
      expect(copier.status().incident).toBeNull();
    });
    it('totéž pro SL; nohy jiného (nespárovaného) vstupu se nepřidají', async () => {
      const { copier, f1 } = await split();
      f1.setOrders([...f1.st.orders, { orderId: 'Xs', role: 'stop', entryId: 'X9', price: 99, quantity: 1 }]);
      await copier.executeLeader({ op: 'move', orderId: 'Ls', price: 104 });
      expect(f1.calls.at(-1)).toEqual({ op: 'move-legs', symbol: SYM, role: 'stop', price: 104, subset: true, expect: [{ orderId: 'As1', price: 100 }, { orderId: 'As2', price: 100 }] });
    });
    it('leader má k vstupu taky víc noh role → dál rozpor (posun jedné nejde převést)', async () => {
      const { copier, leader, f1 } = await split();
      leader.setOrders([...leader.st.orders, { orderId: 'Lt2', role: 'target', entryId: 'L1', price: 120 }]);
      const before = f1.calls.length;
      await copier.executeLeader({ op: 'move', orderId: 'Lt', price: 123 });
      expect(f1.calls.length).toBe(before);
      expect(copier.status().incident?.kind).toBe('follower-mismatch');
    });
    it('noha followera bez ceny → rozpor, nic neodejde', async () => {
      const { copier, f1 } = await split();
      f1.setOrders(f1.st.orders.map((order) => (order.orderId === 'At2' ? { ...order, price: undefined } : order)));
      const before = f1.calls.length;
      await copier.executeLeader({ op: 'move', orderId: 'Lt', price: 123 });
      expect(f1.calls.length).toBe(before);
      expect(copier.status().incident?.kind).toBe('follower-mismatch');
    });
    it('vstup followera se ještě plní (zbytek pracuje) → rozpor, nic neodejde (critic P2-1)', async () => {
      const { copier, f1 } = await split();
      f1.setOrders([...f1.st.orders, { orderId: 'A1', role: 'entry', side: 'Buy', quantity: 3, filledQuantity: 2, tag: 'ui-x' }]);
      const before = f1.calls.length;
      await copier.executeLeader({ op: 'move', orderId: 'Lt', price: 123 });
      expect(f1.calls.length).toBe(before);
      expect(copier.status().incident?.message).toContain('vstup followera se ještě plní');
    });
    it('jediná noha, ale vstup followera se ještě plní → rozpor, nic neodejde (critic kolo 2)', async () => {
      const { copier, f1 } = await inTrade();
      f1.setOrders([...f1.st.orders, { orderId: 'A1', role: 'entry', side: 'Buy', quantity: 2, filledQuantity: 1, tag: 'ui-x' }]);
      const before = f1.calls.length;
      await copier.executeLeader({ op: 'move', orderId: 'Ls', price: 104 });
      expect(f1.calls.length).toBe(before);
      expect(copier.status().incident?.message).toContain('vstup followera se ještě plní');
    });
    it('ochrana vstupu followera nekryje expozici (noha ještě nedorazila) → rozpor, nic neodejde (critic P2-1)', async () => {
      const { copier, f1 } = await split();
      protectedEntry(f1, 'unprotected');
      const before = f1.calls.length;
      await copier.executeLeader({ op: 'move', orderId: 'Ls', price: 104 });
      expect(f1.calls.length).toBe(before);
      expect(copier.status().incident?.message).toContain('ochrana followera nesedí');
    });
    it('přímá vazba z dřívějšího posunu nepřebije nohy, které přibyly dalším vyplněním (critic P2-2)', async () => {
      const ctx = await inTrade();
      echoMoves(ctx.leader, ctx.f1);
      await ctx.copier.executeLeader({ op: 'move', orderId: 'Lt', price: 121 });
      expect(ctx.f1.calls.at(-1)).toEqual({ op: 'move', orderId: 'At', price: 121 });
      ctx.f1.setOrders([
        { orderId: 'As', role: 'stop', entryId: 'A1', price: 100, quantity: 1 }, { orderId: 'At', role: 'target', entryId: 'A1', price: 121, quantity: 1 },
        { orderId: 'As2', role: 'stop', entryId: 'A1', price: 100, quantity: 1 }, { orderId: 'At2', role: 'target', entryId: 'A1', price: 120, quantity: 1 },
      ]);
      protectedEntry(ctx.f1);
      ctx.leader.setOrders([{ orderId: 'Ls', role: 'stop', entryId: 'L1', price: 100 }, { orderId: 'Lt', role: 'target', entryId: 'L1', price: 121 }]);
      await ctx.copier.executeLeader({ op: 'move', orderId: 'Lt', price: 124 });
      expect(ctx.f1.calls.at(-1)).toEqual({ op: 'move-legs', symbol: SYM, role: 'target', price: 124, subset: true, expect: [{ orderId: 'At', price: 121 }, { orderId: 'At2', price: 120 }] });
      expect(ctx.copier.status().incident).toBeNull();
    });
    it('mrtvá přímá vazba (noha skončila) → posun jde na jedinou zbylou nohu vstupu (critic P3-2)', async () => {
      const ctx = await inTrade();
      echoMoves(ctx.leader, ctx.f1);
      await ctx.copier.executeLeader({ op: 'move', orderId: 'Lt', price: 121 });
      ctx.f1.setOrders([
        { orderId: 'As2', role: 'stop', entryId: 'A1', price: 100, quantity: 2 }, { orderId: 'At2', role: 'target', entryId: 'A1', price: 120, quantity: 2 },
        { orderId: 'At', role: 'target', entryId: 'A1', price: 121, quantity: 1, status: 'canceled' },
      ]);
      ctx.leader.setOrders([{ orderId: 'Ls', role: 'stop', entryId: 'L1', price: 100 }, { orderId: 'Lt', role: 'target', entryId: 'L1', price: 121 }]);
      await ctx.copier.executeLeader({ op: 'move', orderId: 'Lt', price: 124 });
      expect(ctx.f1.calls.at(-1)).toEqual({ op: 'move', orderId: 'At2', price: 124 });
      expect(ctx.copier.status().incident).toBeNull();
    });
    it('hromadný posun nevytvoří přímou vazbu na jednu nohu', async () => {
      const { copier, f1, store } = await split();
      f1.handler = (command) => (command.op === 'move-legs' ? { ok: true, result: { moved: ['At1', 'At2'], unchanged: [] } } : f1.ok(command));
      const linksBefore = JSON.stringify(store.saved?.episode?.accounts.F1?.links);
      await copier.executeLeader({ op: 'move', orderId: 'Lt', price: 123 });
      expect(f1.calls.at(-1)?.op).toBe('move-legs');
      expect(JSON.stringify(store.saved?.episode?.accounts.F1?.links)).toBe(linksBefore);
    });
    it('hromadný posun s nejistým výsledkem → vlastní incident follower-unknown a nejistý zápis v knize', async () => {
      const { copier, f1 } = await split();
      f1.handler = (command) => (command.op === 'move-legs' ? { ok: false, sent: 'unknown', error: 'posunuto: At1; potvrzení nedorazilo' } : f1.ok(command));
      await copier.executeLeader({ op: 'move', orderId: 'Lt', price: 123 });
      expect(copier.status().incident?.kind).toBe('follower-unknown');
      expect(copier.status().unknownWrites).toBe(1);
    });
    it('hromadný posun odmítnutý followerem (strana trhu) → rozpor, kopírka se vypne', async () => {
      const { copier, f1 } = await split();
      f1.handler = (command) => (command.op === 'move-legs' ? { ok: false, sent: false, error: 'nová cena ochrany je na špatné straně trhu' } : f1.ok(command));
      await copier.executeLeader({ op: 'move', orderId: 'Lt', price: 123 });
      expect(copier.status().incident?.kind).toBe('follower-mismatch');
      expect(copier.status().mode).toBe('manage'); // vypnuto, kopie zůstává ve správě
    });
    it('vypnutá kopírka s otevřenou kopií: hromadný posun odejde (správa, ne zrušení); pod kill switchem ne', async () => {
      const ctx = await split();
      ctx.copier.disarm('ručně');
      await ctx.copier.executeLeader({ op: 'move', orderId: 'Lt', price: 123 });
      expect(ctx.f1.calls.at(-1)).toMatchObject({ op: 'move-legs', role: 'target', price: 123 });
      const killed = await split();
      killed.copier.kill();
      const before = killed.f1.calls.length;
      await killed.copier.executeLeader({ op: 'move', orderId: 'Lt', price: 123 });
      expect(killed.f1.calls.slice(before).some((command) => command.op === 'move-legs')).toBe(false);
    });
    it('follower bez pozice se nohy neposouvají hromadně', () => {
      const follower = baseState();
      follower.orders = ['1', '2'].map((n) => ({ orderId: `At${n}`, symbol: SYM, side: 'Sell', quantity: 1, filledQuantity: 0, status: 'working', role: 'target', entryId: 'A1', price: 120 }) as LocalExecOrderView);
      const leaderBefore = baseState();
      leaderBefore.orders = [{ orderId: 'Lt', symbol: SYM, side: 'Sell', quantity: 1, filledQuantity: 0, status: 'working', role: 'target', entryId: 'L1', price: 120 } as LocalExecOrderView];
      const plan = translateForFollower({ command: { op: 'move', orderId: 'Lt', price: 123 }, leaderBefore, follower, config: GROUP.followers[0], episode: { sentOpen: 2, sidelined: null, links: [['L1', 'A1']] }, leaderNet: 1, nonce: 'n' });
      expect(plan.kind).not.toBe('send');
    });
  });
  it('follower drží pozici bez nohy, kterou leader posouvá → incident', async () => {
    const { copier, f1 } = await inTrade();
    f1.setOrders([]);
    await copier.executeLeader({ op: 'move', orderId: 'Ls', price: 105 });
    expect(copier.status().incident?.kind).toBe('follower-mismatch');
  });
  it('kopie followera ještě čeká (bez nohou) → posun SL leadera = výměna čekajícího vstupu s novým SL (N6e)', async () => {
    const { copier, f1 } = await inTrade();
    f1.setPosition(0);
    f1.setOrders([{ orderId: 'A1', role: 'entry', tag: 'ui-x', side: 'Buy', quantity: 2 }]);
    await copier.executeLeader({ op: 'move', orderId: 'Ls', price: 104 });
    expect(f1.calls.at(-1)).toMatchObject({ op: 'replace-entry', orderId: 'A1', stopPrice: 104 });
    expect(copier.status().incident).toBeNull();
  });
  it('částečné zavření s násobkem ≠ 1 se odmítne už u leadera (N10)', async () => {
    const { copier, leader } = await inTrade();
    const before = leader.calls.length;
    const out = await copier.executeLeader({ op: 'reduce', clientId: 'r1', symbol: SYM, expectedEntryId: 'L1' });
    expect(out.leader.ok).toBe(false);
    expect(leader.calls.length).toBe(before);
  });
  it('vypnutí s otevřenou kopií: správa jde dál, nový vstup ne (INV-BRAKE-01, INV-MODE-01)', async () => {
    const { copier, f1 } = await inTrade();
    copier.disarm('ručně');
    expect(copier.mode()).toBe('manage');
    await copier.executeLeader({ op: 'move', orderId: 'Ls', price: 106 });
    expect(f1.calls.at(-1)).toEqual({ op: 'move', orderId: 'As', price: 106 });
    const count = f1.calls.length;
    await copier.executeLeader(entry(1, { clientId: 'add1' }));
    expect(f1.calls.length).toBe(count);
  });
  it('vypnutí zruší čekající kopii vstupu followera (N14)', async () => {
    const { copier, f1 } = await inTrade();
    f1.setPosition(0);
    f1.setOrders([{ orderId: 'A1', role: 'entry', tag: 'ui-x', side: 'Buy', quantity: 2 }]);
    copier.disarm('ručně');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(f1.calls.at(-1)).toEqual({ op: 'cancel', orderId: 'A1' });
  });
});

describe('hlídač (návrh §6, N6–N9)', () => {
  async function inTrade() {
    const ctx = setup();
    ctx.copier.arm('g1');
    await ctx.copier.executeLeader(entry(1));
    ctx.leader.setPosition(1);
    ctx.f1.setPosition(2);
    ctx.f1.setFills([{ orderId: 'A1', quantity: 2 }]);
    ctx.advance(2_000);
    return ctx;
  }
  it('leader venku stabilně po lhůtu → zavře se kopie followera, jednou', async () => {
    const { copier, leader, f1, tick } = await inTrade();
    leader.setPosition(0);
    await tick(10);
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(false); // lhůta
    await tick(1_600);
    expect(f1.calls.filter((command) => command.op === 'flatten')).toHaveLength(1);
    await tick(500);
    expect(f1.calls.filter((command) => command.op === 'flatten')).toHaveLength(1);
    expect(copier.status().incident).toBeNull();
  });
  describe('zmeškaný výstup: SL leadera se vyplnil, posun SL followera neprošel (11. 12. 2026)', () => {
    async function partial() {
      const ctx = setup();
      ctx.copier.arm('g1');
      await ctx.copier.executeLeader(entry(2)); // L1 2 ks → F1 4 ks (násobek 2)
      ctx.leader.setPosition(2);
      ctx.f1.setPosition(4);
      ctx.f1.setFills([{ orderId: 'A1', quantity: 4 }]);
      ctx.advance(2_000);
      // Leaderovi se vyplnila noha SL (1 ks), follower dál drží 4 → víc než poměr (1 × 2 = 2).
      ctx.leader.setPosition(1);
      await ctx.tick(10);
      await ctx.tick(3_100);
      return ctx;
    }
    it('víc než poměr k leaderovi = incident, ale ne cizí aktivita; po výstupu leadera se follower zavře sám', async () => {
      const { copier, leader, f1, store, tick } = await partial();
      expect(copier.status().incident?.kind).toBe('follower-size');
      expect(store.saved?.episode?.accounts.F1?.foreign).toBeUndefined();
      expect(f1.calls.some((command) => command.op === 'flatten')).toBe(false); // leader je pořád v obchodu
      leader.setPosition(0);
      await tick(10); await tick(1_600);
      expect(f1.calls.filter((command) => command.op === 'flatten')).toHaveLength(1);
      expect(store.saved?.incidents.some((incident) => incident.kind === 'copy-origin-unproven')).toBe(false);
    });
    it('víc než poměr s cizím vyplněním v záznamu → follower se sám nezavře (důkaz původu)', async () => {
      const { leader, f1, store, tick } = await partial();
      f1.setFills([{ orderId: 'A1', quantity: 3 }, { orderId: 'CIZI', quantity: 1 }]);
      leader.setPosition(0);
      await tick(10); await tick(1_600);
      expect(f1.calls.some((command) => command.op === 'flatten')).toBe(false);
      expect(store.saved?.incidents.some((incident) => incident.kind === 'copy-origin-unproven')).toBe(true);
    });
    it('neúplný záznam vyplnění u followera nad poměrem → po výstupu leadera se sám nezavře', async () => {
      const { leader, f1, tick } = await partial();
      f1.setFills([{ orderId: 'A1', quantity: 4 }], false);
      leader.setPosition(0);
      await tick(10); await tick(1_600);
      expect(f1.calls.some((command) => command.op === 'flatten')).toBe(false);
    });
    it('víc než kopie (cizí přikoupení) zůstává cizí aktivitou → follower se sám nezavře', async () => {
      const { leader, f1, store, tick } = await partial();
      f1.setPosition(5);
      f1.setFills([{ orderId: 'A1', quantity: 4 }, { orderId: 'A1', quantity: 1 }]);
      await tick(10); await tick(3_100);
      expect(store.saved?.episode?.accounts.F1?.foreign).toMatch(/větší než kopie/);
      expect(store.saved?.incidents.some((incident) => incident.kind === 'follower-size' && /větší než kopie/.test(incident.message))).toBe(true);
      leader.setPosition(0);
      await tick(10); await tick(1_600);
      expect(f1.calls.some((command) => command.op === 'flatten')).toBe(false);
    });
  });
  it('leader s čekajícím vstupem není venku → follower se nezavře (N6a)', async () => {
    const { leader, f1, tick } = await inTrade();
    leader.setPosition(0);
    leader.setOrders([{ orderId: 'L5', role: 'entry', tag: 'ui-y', side: 'Buy' }]);
    await tick(5_000);
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(false);
  });
  it('opožděná nula leadera (vyplnění říká jinak) → nic (N6c)', async () => {
    const { leader, f1, tick } = await inTrade();
    leader.st = { ...leader.st, positions: [] };
    leader.net = 1;
    await tick(5_000);
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(false);
  });
  it('pod kill switchem se nic samočinně nezavírá', async () => {
    const { copier, leader, f1, tick } = await inTrade();
    copier.kill();
    leader.setPosition(0);
    await tick(5_000);
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(false);
  });
  it('cizí příkaz na followerovi → incident a po výstupu leadera se follower NEzavře (N7)', async () => {
    const { copier, leader, f1, tick } = await inTrade();
    f1.setOrders([{ orderId: 'R1', role: 'other', side: 'Buy' }]);
    await tick(10);
    expect(copier.status().incident?.kind).toBe('follower-foreign');
    f1.setOrders([]);
    leader.setPosition(0);
    await tick(5_000);
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(false);
  });
  it('zavírací Market bez značky těsně po vlastním zavření není cizí příkaz; později ano', async () => {
    const { copier, f1, tick } = await inTrade();
    await copier.executeLeader({ op: 'flatten', clientId: 'fx', symbol: SYM });
    f1.setOrders([{ orderId: 'X1', role: 'other', side: 'Sell', orderType: 'Market' }]);
    await tick(10);
    expect(copier.status().incident).toBeNull();
    f1.setOrders([]);
    await tick(16_000);
    f1.setOrders([{ orderId: 'X2', role: 'other', side: 'Sell', orderType: 'Market' }]);
    await tick(10);
    expect(copier.status().incident?.kind).toBe('follower-foreign');
  });
  it('vypnutí zapnuté kopírky incidentem ohlásí onDisarm (upozornění do telefonu)', async () => {
    const reasons: string[] = [];
    const { copier, leader, tick } = await inTrade();
    (copier as unknown as { options: { onDisarm?: (reason: string) => void } }).options.onDisarm = (reason) => reasons.push(reason);
    leader.setOrders([{ orderId: 'R9', role: 'other', side: 'Sell' }]);
    await tick(10);
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toMatch(/^incident: /);
  });
  it('Zavřít: účet je už flat, ale zavírací Market ještě nehlásí „hotovo“ → není cizí příkaz (8. 12. 2026)', async () => {
    const { copier, leader, f1, tick } = await inTrade();
    await copier.executeLeader({ op: 'flatten', clientId: 'fx', symbol: SYM });
    // Rithmic: vyplnění dorazí dřív než „complete“ — pozice 0, příkaz ještě pracuje (vyplněný).
    leader.setPosition(0);
    leader.setOrders([{ orderId: 'XL', role: 'other', side: 'Sell', orderType: 'Market', quantity: 1, filledQuantity: 1, status: 'working' }]);
    f1.setPosition(0);
    f1.setOrders([{ orderId: 'XF', role: 'other', side: 'Sell', orderType: 'Market', quantity: 2, filledQuantity: 2, status: 'working' }]);
    await tick(5);
    expect(copier.status().incident).toBeNull();
  });
  it('Zavřít: nevyplněný zavírací Market na flat účtu dostane krátkou lhůtu, pak je cizí', async () => {
    const { copier, f1, tick } = await inTrade();
    await copier.executeLeader({ op: 'flatten', clientId: 'fx', symbol: SYM });
    f1.setPosition(0);
    f1.setOrders([{ orderId: 'XF', role: 'other', side: 'Sell', orderType: 'Market', quantity: 2 }]);
    await tick(5);
    expect(copier.status().incident).toBeNull();
    await tick(1_200);
    expect(copier.status().incident?.kind).toBe('follower-foreign');
  });
  it('vlastní noha ochrany bez značky není cizí příkaz', async () => {
    const { copier, f1, tick } = await inTrade();
    f1.setOrders([{ orderId: 'As', role: 'stop', entryId: 'A1', price: 100 }]);
    await tick(10);
    expect(copier.status().incident).toBeNull();
  });
  it('cizí příkaz na leaderovi za zapnutí → incident a vypnutí', async () => {
    const { copier, leader, tick } = await inTrade();
    leader.setOrders([{ orderId: 'R2', role: 'other', side: 'Sell' }]);
    await tick(10);
    expect(copier.mode()).not.toBe('armed');
    expect(copier.status().incident?.kind).toBe('leader-foreign-order');
  });
  it('změna ceny příkazu leadera mimo appku → incident (N15)', async () => {
    const { copier, leader, tick } = await inTrade();
    leader.setOrders([{ orderId: 'Ls', role: 'stop', entryId: 'L1', price: 100 }]);
    await tick(10);
    leader.setOrders([{ orderId: 'Ls', role: 'stop', entryId: 'L1', price: 103 }]);
    await tick(10);
    expect(copier.status().incident?.kind).toBe('leader-changed-outside');
  });
  it('follower má víc, než poměr k leaderovi (částečné vyplnění) → incident po ustálení (N9)', async () => {
    const { copier, f1, tick } = await inTrade();
    f1.setPosition(2);
    // leader 1 × 2 = 2 → v pořádku; follower 3 > kopie 2
    f1.setPosition(3);
    await tick(10);
    expect(copier.status().incident).toBeNull();
    await tick(3_100);
    expect(copier.status().incident?.kind).toBe('follower-size');
  });
  it('follower venku, leader v obchodu → po ustálení vyřazen, přikoupení nedostane', async () => {
    const { copier, f1, tick } = await inTrade();
    f1.setPosition(0);
    await tick(10);
    await tick(3_100);
    expect(copier.status().accounts.find((item) => item.account === 'F1')?.episode?.sidelined).toMatch(/venku/);
    const count = f1.calls.length;
    await copier.executeLeader(entry(1, { clientId: 'add9' }));
    expect(f1.calls.length).toBe(count);
  });
  it('epizoda končí, když jsou všichni flat', async () => {
    const { copier, leader, f1, tick } = await inTrade();
    leader.setPosition(0);
    f1.setPosition(0);
    await tick(10);
    await tick(1_600);
    expect(copier.status().episode).toBeNull();
  });
  it('konec obchodního dne: vypne a zavře kopie followerů, leadera ne (INV-BRAKE-05)', async () => {
    const { copier, leader, f1, tick } = await inTrade();
    await tick(3_700_000);
    expect(copier.mode()).not.toBe('armed');
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(true);
    expect(leader.calls.some((command) => command.op === 'flatten')).toBe(false);
  });
  it('výpadek účtu skupiny za zapnutí → vypnout bez incidentu', async () => {
    const { copier, f1, tick } = await inTrade();
    f1.st = { ...f1.st, connected: false };
    await tick(10);
    expect(copier.mode()).not.toBe('armed');
    expect(copier.status().lastDisarm?.reason).toMatch(/spojení/);
  });
});

describe('restart (INV-DEFAULT-01/03, N8, N17)', () => {
  it('zápis na cestě se po restartu stane neznámým a založí incident; rozpracovaná kopie se obnoví bez rozesílání', async () => {
    const first = setup();
    first.copier.arm('g1');
    let hang: (value: LocalExecResult) => void = () => undefined;
    first.f1.handler = () => new Promise((resolve) => { hang = resolve; });
    void first.copier.executeLeader(entry(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(first.store.saved?.ledger.some((item) => item.state === 'sent')).toBe(true);
    const second = setup({ store: first.store });
    expect(second.copier.mode()).toBe('manage');
    expect(second.copier.status().episode?.restored).toBe(true);
    expect(second.copier.status().incident?.kind).toBe('restart-unknown-write');
    // Po restartu se nerozesílá…
    second.leader.setPosition(1);
    second.f1.setPosition(2);
    await second.copier.executeLeader({ op: 'flatten', clientId: 'z', symbol: SYM });
    expect(second.f1.calls).toHaveLength(0);
    // …a po výstupu leadera se pozice followera SAMA nezavře (původ nejde po restartu prokázat) — jen incident.
    second.leader.setPosition(0);
    await second.tick(10);
    await second.tick(1_600);
    expect(second.f1.calls.some((command) => command.op === 'flatten')).toBe(false);
    expect(second.store.saved?.incidents.some((incident) => incident.kind === 'copy-origin-unproven')).toBe(true);
    // Potvrzení incidentu kopii nemaže a další incidenty čekají.
    const before = second.copier.status().incidentCount;
    const id = second.copier.status().incident!.id;
    expect(second.copier.acknowledge(id).ok).toBe(true);
    expect(second.copier.status().episode).not.toBeNull();
    expect(second.copier.status().incidentCount).toBe(before - 1);
    hang({ ok: true, result: {} });
  });
});

describe('druhé kolo oponentury (critic + Codex)', () => {
  async function inTrade() {
    const ctx = setup();
    ctx.copier.arm('g1');
    await ctx.copier.executeLeader(entry(1));
    ctx.leader.setPosition(1);
    ctx.f1.setPosition(2);
    ctx.f1.setFills([{ orderId: 'A1', quantity: 2 }]);
    ctx.advance(2_000);
    return ctx;
  }
  it('nejisté zavření followera (indeterminate) = neznámý výsledek, hlídač nepošle druhé zavření', async () => {
    const { copier, leader, f1, tick } = await inTrade();
    f1.handler = (command) => (command.op === 'flatten' ? { ok: true, result: { status: 'indeterminate' } } : f1.ok(command));
    const out = await copier.executeLeader({ op: 'flatten', clientId: 'fz', symbol: SYM });
    expect(out.copier?.results.find((item) => item.account === 'F1')?.outcome).toBe('unknown');
    leader.setPosition(0);
    await tick(10);
    await tick(5_000);
    expect(f1.calls.filter((command) => command.op === 'flatten')).toHaveLength(1);
    expect(copier.status().unknownWrites).toBe(1);
  });
  it('potvrzení incidentu A nesmaže pozdější neznámý zápis B (fronta incidentů)', async () => {
    const { copier, leader, f1, tick } = await inTrade();
    leader.setOrders([{ orderId: 'R9', role: 'other', side: 'Sell' }]);
    await tick(10);
    const first = copier.status().incident!;
    expect(first.kind).toBe('leader-foreign-order');
    leader.setOrders([]);
    f1.handler = (command) => (command.op === 'flatten' ? { ok: false, sent: 'unknown', error: 'timeout' } : f1.ok(command));
    await copier.executeLeader({ op: 'flatten', clientId: 'fy', symbol: SYM });
    expect(copier.status().incidentCount).toBe(2);
    expect(copier.acknowledge(first.id).ok).toBe(true);
    expect(copier.status().incident?.kind).toBe('follower-unknown');
    expect(copier.status().unknownWrites).toBe(1);
  });
  it('ruční obchod na followerovi (vyplnění z cizího příkazu) se po výstupu leadera nezavře', async () => {
    const { copier, leader, f1, tick } = await inTrade();
    await tick(10); // kopie A1 je v záznamu vyplnění → už není „neviděná“
    f1.setPosition(1);
    f1.setFills([{ orderId: 'MANUAL1', quantity: 1 }]);
    leader.setPosition(0);
    await tick(10);
    await tick(1_600);
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(false);
    expect(copier.status().incident?.kind).toBe('copy-origin-unproven');
  });
  it('vypnutí, zatímco vstup followera letí: po návratu se kopie zruší, jakmile ji kniha ukáže', async () => {
    const { copier, f1, tick } = setup();
    copier.arm('g1');
    let release: (value: LocalExecResult) => void = () => undefined;
    f1.handler = (command) => (command.op === 'entry' ? new Promise((resolve) => { release = resolve; }) : f1.ok(command));
    const running = copier.executeLeader(entry(1, { orderType: 'Limit', limitPrice: 105 }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    copier.disarm('ručně');
    release({ ok: true, result: { orderId: 'A7' } });
    await running;
    f1.setOrders([{ orderId: 'A7', role: 'entry', tag: 'ui-x', side: 'Buy', quantity: 2 }]);
    await tick(10);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(f1.calls.at(-1)).toEqual({ op: 'cancel', orderId: 'A7' });
  });
  it('vstup čekající ve frontě za pomalým followerem po zavření skupiny neodejde followerům (Codex 3)', async () => {
    const { copier, leader, f1 } = setup();
    copier.arm('g1');
    let release: (value: LocalExecResult) => void = () => undefined;
    let first = true;
    f1.handler = (command) => { if (command.op === 'entry' && first) { first = false; return new Promise((resolve) => { release = resolve; }); } return f1.ok(command); };
    const one = copier.executeLeader(entry(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    leader.setPosition(1); // leader je vyplněný → druhý vstup je přikoupení, ne nový obchod z flat
    const two = copier.executeLeader(entry(1, { clientId: 'second1' }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await copier.executeLeader({ op: 'flatten', clientId: 'fq', symbol: SYM });
    release({ ok: true, result: { orderId: 'A1' } });
    await one;
    const out = await two;
    expect(f1.calls.filter((command) => command.op === 'entry')).toHaveLength(1);
    expect(out.copier?.results.find((item) => item.account === 'F1')?.outcome).toBe('skip');
  });
  it('výpadek a obnova spojení (nová epocha) kopírku vypne i bez nepřipojeného stavu (critic 6)', async () => {
    const { copier, f2, tick } = setup();
    copier.arm('g1');
    f2.epoch = 2;
    await tick(10);
    expect(copier.mode()).toBe('off');
    expect(copier.status().lastDisarm?.reason).toMatch(/odpojil a připojil/);
  });
  it('posun SL leadera, kniha ukáže novou cenu až později → žádný falešný incident (critic 9a)', async () => {
    const { copier, leader, f1, tick } = await inTrade();
    leader.setOrders([{ orderId: 'Ls', role: 'stop', entryId: 'L1', price: 100 }]);
    f1.setOrders([{ orderId: 'As', role: 'stop', entryId: 'A1', price: 100 }]);
    await tick(1_100);
    await copier.executeLeader({ op: 'move', orderId: 'Ls', price: 104 });
    await tick(1_100); // kniha pořád ukazuje 100
    leader.setOrders([{ orderId: 'Ls', role: 'stop', entryId: 'L1', price: 104 }]);
    await tick(1_100);
    expect(copier.status().incident?.message ?? null).toBeNull();
  });
  it('noha bez známé role, kterou adaptér vede jako vlastní, není cizí příkaz (critic 9b)', async () => {
    const { copier, leader, tick } = await inTrade();
    leader.legs.add('LX');
    leader.setOrders([{ orderId: 'LX', role: 'other', side: 'Sell' }]);
    await tick(10);
    expect(copier.status().incident).toBeNull();
  });
  it('odmítnutá výměna čekající kopie → kopie se zruší (critic 8)', async () => {
    const { copier, leader, f1, tick } = setup();
    copier.arm('g1');
    await copier.executeLeader(entry(1, { orderType: 'Limit', limitPrice: 105 }));
    leader.setOrders([{ orderId: 'L1', role: 'entry', tag: 'ui-abc123', side: 'Buy', price: 105 }]);
    f1.setOrders([{ orderId: 'A1', role: 'entry', tag: 'ui-x', side: 'Buy', quantity: 2, price: 105 }]);
    f1.handler = (command) => (command.op === 'replace-entry' ? { ok: false, sent: false, error: 'clientId už byl přijat' } : f1.ok(command));
    await copier.executeLeader({ op: 'replace-entry', clientId: 'rep1', orderId: 'L1', price: 104 });
    await tick(10);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(f1.calls.at(-1)).toEqual({ op: 'cancel', orderId: 'A1' });
  });
  it('zapnutí neprojde, dokud kopírka rozesílá; nový obchod z flat čeká na uzavření staré kopie (Codex 7)', async () => {
    const { copier, leader, f1 } = setup();
    copier.arm('g1');
    await copier.executeLeader(entry(1));
    f1.setPosition(2); // leader už flat, follower drží starou kopii
    const out = await copier.executeLeader(entry(1, { clientId: 'new1' }));
    expect(out.leader).toMatchObject({ ok: false, sent: false });
    expect(leader.calls.filter((command) => command.op === 'entry')).toHaveLength(1);
  });
  it('odebrání z pozice, když follower drží víc než poměr, se nekopíruje (Codex 6)', () => {
    const follower = baseState();
    follower.positions = [{ symbol: SYM, netQuantity: 6 }];
    const plan = translateForFollower({ command: entry(1, { reduceOnly: true }), leaderBefore: baseState(), follower, config: { account: 'F1', multiplier: 1, maxContracts: null, enabled: true }, episode: null, leaderNet: 4, nonce: 'n' });
    expect(plan.kind).toBe('mismatch');
  });
  it('strop followera počítá i čekající vstupy (Codex 5)', () => {
    const follower = baseState();
    follower.orders = [{ orderId: 'A1', symbol: SYM, side: 'Buy', quantity: 1, filledQuantity: 0, status: 'working', role: 'entry' }];
    const plan = translateForFollower({ command: entry(1, { orderType: 'Limit', limitPrice: 100 }), leaderBefore: baseState(), follower, config: { account: 'F1', multiplier: 1, maxContracts: 1, enabled: true }, episode: null, leaderNet: 0, nonce: 'n' });
    expect(plan).toMatchObject({ kind: 'skip' });
  });
  it('ruční zavření účtu mimo skupinu se odmítne; zavření jde jen na zadanou skupinu (Codex 1)', async () => {
    const { copier } = setup();
    await expect(copier.flattenAccounts('g1', SYM, 'CIZI')).rejects.toThrow(/není ve skupině/);
    await expect(copier.flattenAccounts('jina', SYM, null)).rejects.toThrow(/neexistuje/);
  });
  it('restart služby nejde, dokud je kopírka zapnutá nebo má kopii (Codex 16)', async () => {
    const { copier } = await inTrade();
    expect(copier.restartProblem()).toMatch(/zapnutá/);
    copier.disarm('x');
    expect(copier.restartProblem()).toMatch(/kopii/);
  });
});

describe('třetí kolo oponentury (critic R1–R10, Codex kolo 2)', () => {
  async function inTrade() {
    const ctx = setup();
    ctx.copier.arm('g1');
    await ctx.copier.executeLeader(entry(1));
    ctx.leader.setPosition(1);
    ctx.f1.setPosition(2);
    ctx.f1.setFills([{ orderId: 'A1', quantity: 2 }]);
    ctx.advance(2_000);
    return ctx;
  }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  it('obrat cizím Marketem (vyplnění z cizího příkazu proti pozici) → follower se nezavře (R2)', async () => {
    const { copier, leader, f1, tick } = await inTrade();
    f1.setPosition(-1);
    f1.setFills([{ orderId: 'A1', quantity: 2 }, { orderId: 'CIZI', quantity: 3, side: 'Sell', role: 'exit' }]);
    leader.setPosition(0);
    await tick(10); await tick(1_600);
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(false);
    expect(copier.status().incident).not.toBeNull();
  });
  it('neúplný záznam vyplnění (oříznutý / po obnově) → follower se sám nezavře', async () => {
    const { leader, f1, tick } = await inTrade();
    f1.setFills([{ orderId: 'A1', quantity: 2 }], false);
    leader.setPosition(0);
    await tick(10); await tick(1_600);
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(false);
  });
  it('zrušení kopie s neznámým výsledkem se neopakuje (R1); úspěšné zrušení čeká, až kopie z knihy zmizí (Codex 4)', async () => {
    const { copier, f1, tick } = await inTrade();
    f1.setPosition(0);
    f1.setOrders([{ orderId: 'A1', role: 'entry', tag: 'ui-x', side: 'Buy', quantity: 2 }]);
    f1.handler = (command) => (command.op === 'cancel' ? { ok: false, sent: 'unknown', error: 'timeout' } : f1.ok(command));
    copier.disarm('ručně');
    for (let i = 0; i < 5; i += 1) { await tick(300); await flush(); }
    expect(f1.calls.filter((command) => command.op === 'cancel')).toHaveLength(1);
    expect(copier.status().unknownWrites).toBeGreaterThanOrEqual(1);
  });
  it('druhý vstup před zprávou o prvním do knihy: strop followera počítá i neviděnou kopii (Codex 5)', async () => {
    const { copier, leader, f1 } = setup({ groups: [{ ...GROUP, followers: [{ account: 'F1', multiplier: 1, maxContracts: 1, enabled: true }, GROUP.followers[1]] }] });
    copier.arm('g1');
    await copier.executeLeader(entry(1, { orderType: 'Limit', limitPrice: 100 }));
    leader.setOrders([{ orderId: 'L1', role: 'entry', tag: 'ui-abc123', side: 'Buy', price: 100 }]); // leader čeká na svůj Limit
    const out = await copier.executeLeader(entry(1, { clientId: 'second', orderType: 'Limit', limitPrice: 99 }));
    expect(f1.calls.filter((command) => command.op === 'entry')).toHaveLength(1);
    expect(out.copier?.results.find((item) => item.account === 'F1')?.outcome).toBe('skip');
  });
  it('správa staré kopie čekající ve frontě po zavření kontraktu neodejde (critic R3)', async () => {
    const { copier, leader, f1 } = await inTrade();
    let release: (value: LocalExecResult) => void = () => undefined;
    f1.handler = (command) => (command.op === 'move' ? new Promise((resolve) => { release = resolve; }) : f1.ok(command));
    leader.setOrders([{ orderId: 'Ls', role: 'stop', entryId: 'L1', price: 100 }]);
    f1.setOrders([{ orderId: 'As', role: 'stop', entryId: 'A1', price: 100 }]);
    const first = copier.executeLeader({ op: 'move', orderId: 'Ls', price: 101 });
    await flush();
    const second = copier.executeLeader({ op: 'protect', clientId: 'p1', symbol: SYM, kind: 'target', price: 130 });
    await flush();
    await copier.executeLeader({ op: 'flatten', clientId: 'ff', symbol: SYM });
    release({ ok: true, result: { orderId: 'As' } });
    await first;
    const out = await second;
    expect(f1.calls.some((command) => command.op === 'protect')).toBe(false);
    expect(out.copier?.results[0]?.detail).toMatch(/zavíral/);
  });
  it('výměna vstupu leadera, která zrušila starý vstup a nový neodeslala → kopie followera se zruší (Codex)', async () => {
    const { copier, leader, f1, tick } = setup();
    copier.arm('g1');
    await copier.executeLeader(entry(1, { orderType: 'Limit', limitPrice: 105 }));
    f1.setOrders([{ orderId: 'A1', role: 'entry', tag: 'ui-x', side: 'Buy', quantity: 2, price: 105 }]);
    leader.handler = (command) => (command.op === 'replace-entry' ? { ok: false, sent: false, error: 'Limit přes trh' } : leader.ok(command));
    leader.setOrders([]); // starý vstup leadera už nepracuje
    await copier.executeLeader({ op: 'replace-entry', clientId: 'r2', orderId: 'L1', price: 104 });
    await tick(10); await flush();
    expect(f1.calls.at(-1)).toEqual({ op: 'cancel', orderId: 'A1' });
  });
  it('konec dne: kopie vyplněná o okamžik později se taky zavře (Codex)', async () => {
    const { copier, f1, tick } = setup();
    copier.arm('g1');
    await copier.executeLeader(entry(1));
    f1.setPosition(0);
    await tick(3_700_000);
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(false);
    f1.setPosition(2);
    f1.setFills([{ orderId: 'A1', quantity: 2 }]);
    await tick(10);
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(true);
    expect(copier.mode()).not.toBe('armed');
  });
  it('dva nejisté zápisy se stejným textem mají dva incidenty (Codex 13)', async () => {
    const { copier, f1 } = await inTrade();
    f1.handler = () => ({ ok: false, sent: 'unknown', error: 'timeout' });
    await copier.flattenAccounts('g1', SYM, 'F1');
    await copier.flattenAccounts('g1', SYM, 'F1');
    expect(copier.status().incidentCount).toBeGreaterThanOrEqual(2);
  });
  it('restart nejde s nepotvrzeným incidentem; změna skupin ze zastaralé revize se odmítne', async () => {
    const { copier, leader, tick } = await inTrade();
    leader.setOrders([{ orderId: 'R1', role: 'other', side: 'Sell' }]);
    await tick(10);
    expect(copier.restartProblem()).not.toBeNull();
    const revision = copier.status().configRevision;
    expect(copier.setGroups(copier.status().groups, revision - 1).ok).toBe(false);
  });
  it('zavření leadera s nejistým výsledkem = incident (Codex 12)', async () => {
    const { copier, leader } = await inTrade();
    leader.handler = (command) => (command.op === 'flatten' ? { ok: true, result: { status: 'indeterminate' } } : leader.ok(command));
    await copier.executeLeader({ op: 'flatten', clientId: 'fl9', symbol: SYM });
    expect(copier.status().incident?.kind).toBe('leader-flatten-uncertain');
  });
});

describe('čtvrté kolo (critic S1–S4)', () => {
  async function inTrade() {
    const ctx = setup();
    ctx.copier.arm('g1');
    await ctx.copier.executeLeader(entry(1));
    ctx.leader.setPosition(1);
    ctx.f1.setPosition(2);
    ctx.f1.setFills([{ orderId: 'A1', quantity: 2 }], false); // neúplný záznam (např. po obnově spojení)
    ctx.advance(2_000);
    return ctx;
  }
  it('Zavřít z grafu zavře followera i bez úplného záznamu vyplnění (výslovná brzda, S1)', async () => {
    const { copier, f1 } = await inTrade();
    const out = await copier.executeLeader({ op: 'flatten', clientId: 'fs1', symbol: SYM });
    expect(out.copier?.results.find((item) => item.account === 'F1')?.outcome).toBe('ok');
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(true);
  });
  it('zrušení kopie přijaté, ale kopie dál pracuje → po 10 s incident, znovu se neposílá (S2)', async () => {
    const { copier, f1, tick } = await inTrade();
    f1.setPosition(0);
    f1.setOrders([{ orderId: 'A1', role: 'entry', tag: 'ui-x', side: 'Buy', quantity: 2 }]);
    copier.disarm('ručně');
    await tick(10); await new Promise((resolve) => setTimeout(resolve, 0));
    await tick(11_000);
    expect(f1.calls.filter((command) => command.op === 'cancel')).toHaveLength(1);
    expect(copier.status().incidentCount).toBeGreaterThan(0);
  });
  it('zrušení TP leadera nezneplatní rozesílání nového vstupu (S3)', async () => {
    const { copier, leader } = setup();
    copier.arm('g1');
    leader.setOrders([{ orderId: 'Lt', role: 'target', entryId: 'L0', price: 120 }]);
    const before = copier.status().generation;
    await copier.executeLeader({ op: 'cancel', orderId: 'Lt' });
    expect(copier.status().generation).toBe(before);
  });
});

describe('Codex kolo 3', () => {
  async function inTrade() {
    const ctx = setup();
    ctx.copier.arm('g1');
    await ctx.copier.executeLeader(entry(1));
    ctx.leader.setPosition(1);
    ctx.f1.setPosition(2);
    ctx.f1.setFills([{ orderId: 'A1', quantity: 2 }]);
    ctx.advance(2_000);
    return ctx;
  }
  it('Zavřít účet nepřeskočí followera s kopií, kterou kniha ještě neukazuje', async () => {
    const { copier, f1 } = setup();
    copier.arm('g1');
    await copier.executeLeader(entry(1, { orderType: 'Limit', limitPrice: 100 })); // A1 potvrzená, kniha prázdná
    const out = await copier.flattenAccounts('g1', SYM, 'F1');
    expect(out.results[0].outcome).toBe('ok');
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(true);
  });
  it('Zavřít na novém kontraktu nehlásí flat, když účet drží pozici na dožívajícím (rolování 15. 12.)', async () => {
    const { copier, f1 } = setup();
    f1.setPosition(0);
    (f1 as unknown as { st: LocalExecState }).st = { ...f1.state(), positions: [{ symbol: SYM, netQuantity: 2 }] };
    const out = await copier.flattenAccounts('g1', 'MNQH7', 'F1');
    expect(out.results[0]).toMatchObject({ outcome: 'refused' });
    expect(out.results[0].detail).toMatch(/MNQZ6/);
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(false);
    // Pracující příkaz na jiném kontraktu také.
    (f1 as unknown as { st: LocalExecState }).st = { ...f1.state(), positions: [] };
    f1.setOrders([{ orderId: 'S1', role: 'stop' }]);
    expect((await copier.flattenAccounts('g1', 'MNQH7', 'F1')).results[0]).toMatchObject({ outcome: 'refused' });
    // Úplně prázdný účet je dál „flat“.
    f1.setOrders([]);
    expect((await copier.flattenAccounts('g1', 'MNQH7', 'F1')).results[0]).toMatchObject({ outcome: 'skip' });
  });
  it('Zavřít skupinu s jiným potvrzeným složením nic nezavře', async () => {
    const { copier } = setup();
    await expect(copier.flattenAccounts('g1', SYM, null, ['L1', 'F1'])).rejects.toThrow(/změnila/);
  });
  it('dva followeři s neznámým výsledkem v jednom rozeslání = dva incidenty', async () => {
    const { copier, f1, f2 } = setup({ groups: [{ ...GROUP, followers: [GROUP.followers[0], { account: 'F2', multiplier: 1, maxContracts: null, enabled: true }] }] });
    copier.arm('g1');
    f1.handler = () => ({ ok: false, sent: 'unknown', error: 't1' });
    f2.handler = () => ({ ok: false, sent: 'unknown', error: 't2' });
    await copier.executeLeader(entry(1));
    expect(copier.status().incidentCount).toBe(2);
  });
  it('Zavřít z grafu nezavře followera, který kopii nemá (pozice bez epizody)', async () => {
    const { copier, f2 } = await inTrade();
    f2.setPosition(1);
    f2.setFills([{ orderId: 'RUCNI', quantity: 1 }]);
    const out = await copier.executeLeader({ op: 'flatten', clientId: 'cx', symbol: SYM });
    expect(f2.calls.some((command) => command.op === 'flatten')).toBe(false);
    expect(out.copier?.results.find((item) => item.account === 'F2')?.outcome).toBe('skip');
  });
  it('zavření F1 nezastaví správu, která patří F2 (zavření se eviduje po účtech)', async () => {
    const { copier, leader, f1, f2 } = setup({ groups: [{ ...GROUP, followers: [GROUP.followers[0], { account: 'F2', multiplier: 1, maxContracts: null, enabled: true }] }] });
    copier.arm('g1');
    await copier.executeLeader(entry(1));
    leader.setPosition(1); f1.setPosition(2); f2.setPosition(1);
    leader.setOrders([{ orderId: 'Ls', role: 'stop', entryId: 'L1', price: 100 }]);
    f2.setOrders([{ orderId: 'Bs', role: 'stop', entryId: 'B1', price: 100 }]);
    let release: (value: LocalExecResult) => void = () => undefined;
    leader.handler = (command) => (command.op === 'move' ? new Promise((resolve) => { release = resolve; }) : leader.ok(command));
    const moving = copier.executeLeader({ op: 'move', orderId: 'Ls', price: 101 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await copier.flattenAccounts('g1', SYM, 'F1');
    release({ ok: true, result: { orderId: 'Ls' } });
    await moving;
    expect(f2.calls.some((command) => command.op === 'move')).toBe(true);
  });
});

describe('Codex kolo 4', () => {
  async function inTrade() {
    const ctx = setup();
    ctx.copier.arm('g1');
    await ctx.copier.executeLeader(entry(1));
    ctx.leader.setPosition(1);
    ctx.f1.setPosition(2);
    ctx.f1.setFills([{ orderId: 'A1', quantity: 2 }]);
    ctx.advance(2_000);
    return ctx;
  }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  it('samočinné zavření, které broker odmítne, se neopakuje (žádná smyčka)', async () => {
    const { leader, f1, tick } = await inTrade();
    f1.handler = (command) => (command.op === 'flatten' ? { ok: true, result: { status: 'rejected' } } : f1.ok(command));
    leader.setPosition(0);
    await tick(10); await tick(1_600); await flush();
    for (let i = 0; i < 4; i += 1) { await tick(300); await flush(); }
    expect(f1.calls.filter((command) => command.op === 'flatten')).toHaveLength(1);
  });
  it('zapnutí se zastaralou revizí skupiny neprojde', () => {
    const { copier } = setup();
    expect(copier.arm('g1', copier.status().configRevision - 1).ok).toBe(false);
    expect(copier.arm('g1', copier.status().configRevision).ok).toBe(true);
  });
  it('kopie, jejíž vazba vznikne až po zrušení vstupu leadera, se zruší', async () => {
    const { copier, leader, f1, tick } = setup();
    copier.arm('g1');
    let release: (value: LocalExecResult) => void = () => undefined;
    f1.handler = (command) => (command.op === 'entry' ? new Promise((resolve) => { release = resolve; }) : f1.ok(command));
    const running = copier.executeLeader(entry(1, { orderType: 'Limit', limitPrice: 105 }));
    await flush();
    leader.handler = (command) => (command.op === 'replace-entry' ? { ok: false, sent: false, error: 'nový vstup neodešel' } : leader.ok(command));
    const replacing = copier.executeLeader({ op: 'replace-entry', clientId: 'rr', orderId: 'L1', price: 104 });
    await flush();
    release({ ok: true, result: { orderId: 'A9' } });
    await running; await replacing;
    f1.setOrders([{ orderId: 'A9', role: 'entry', tag: 'ui-x', side: 'Buy', quantity: 2 }]);
    await tick(10); await flush();
    expect(f1.calls.at(-1)).toEqual({ op: 'cancel', orderId: 'A9' });
  });
  it('vypnutí neruší už vyplněný vstup, který z knihy zmizel (žádný falešný incident)', async () => {
    const { copier, f1, tick } = await inTrade();
    await tick(10); // A1 je ve vyplněních → není neviděná
    copier.disarm('ručně');
    await tick(61_000); await flush();
    expect(f1.calls.some((command) => command.op === 'cancel')).toBe(false);
    expect(copier.status().incident).toBeNull();
  });
  it('povinnost konce dne přežije vypnutí kvůli výpadku těsně před ním', async () => {
    const { copier, f1, tick } = await inTrade();
    copier.disarm('spojení: test');
    await tick(3_700_000);
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(true);
  });
});

describe('critic U1', () => {
  it('ruční zavření účtu nežádá zrušení vyplněných vstupů a noh → po 60 s žádný falešný incident', async () => {
    const ctx = setup();
    ctx.copier.arm('g1');
    await ctx.copier.executeLeader(entry(1));
    ctx.leader.setPosition(1);
    ctx.f1.setPosition(2);
    ctx.f1.setFills([{ orderId: 'A1', quantity: 2 }]);
    await ctx.tick(10); // A1 vyplněná → už není neviděná
    await ctx.copier.flattenAccounts('g1', SYM, 'F1');
    ctx.f1.setPosition(0);
    await ctx.tick(61_000);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ctx.copier.status().incident).toBeNull();
  });
});

describe('integrace do stálé služby (critic 1. 12. 2026)', () => {
  it('změna generace nouzového zastavení od zapnutí kopírku vypne a zápis followera nepustí (nález 3a)', async () => {
    let generation = 4;
    const { copier, tick } = setup({ safety: () => generation });
    expect(copier.arm('g1')).toMatchObject({ ok: true });
    expect(copier.writeProblem('F1')).toMatch(/bez rozeslání/);
    generation = 6; // zastavení zapnuté a hned vypnuté — hlídač ho neviděl
    expect(copier.writeProblem('F1')).toMatch(/nouzové zastavení/);
    await tick(10);
    expect(copier.mode()).not.toBe('armed');
    expect(copier.status().lastDisarm?.reason).toMatch(/nouzové zastavení/);
  });
  it('chyba čtení generace při zapnutí = každá kontrola selže (fail-closed)', async () => {
    let broken = true;
    const { copier, tick } = setup({ safety: () => { if (broken) throw new Error('disk'); return 1; } });
    copier.arm('g1');
    broken = false;
    await tick(10);
    expect(copier.mode()).not.toBe('armed');
  });
  it('částečně vyplněná čekající kopie se při vypnutí neruší — incident (nález 3c, C12)', async () => {
    const { copier, leader, f1 } = setup();
    copier.arm('g1');
    await copier.executeLeader(entry(2, { orderType: 'Limit', limitPrice: 105 }));
    leader.setOrders([{ orderId: 'L1', role: 'entry', side: 'Buy', quantity: 2 }]);
    f1.setOrders([{ orderId: 'A1', role: 'entry', tag: 'ui-x', side: 'Buy', quantity: 4, filledQuantity: 1 }]);
    copier.disarm('ručně');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(f1.calls.some((command) => command.op === 'cancel')).toBe(false);
    expect(copier.status().incident?.kind ?? '').toMatch(/partial-copy-working|restart/);
    expect(JSON.stringify(copier.status())).toMatch(/vyplněná 1 z 4/);
  });
  it('obnovená kopie po restartu: kopírka čekající kopie sama neruší (ruší je instance účtu — jediný vlastník, nález 2)', async () => {
    const first = setup();
    first.copier.arm('g1');
    await first.copier.executeLeader(entry(2, { orderType: 'Limit', limitPrice: 105 }));
    const second = setup({ store: first.store });
    second.f1.setOrders([{ orderId: 'A1', role: 'entry', tag: 'ui-x', side: 'Buy', quantity: 4 }]);
    second.copier.disarm('ručně');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(second.f1.calls.some((command) => command.op === 'cancel')).toBe(false);
    expect(second.copier.status().episode?.restored).toBe(true);
  });
  it('obnovená kopie s uloženým cancelWanted a incidentem z minula: kopírka nic nepošle (3. kolo, A)', async () => {
    const first = setup();
    first.copier.arm('g1');
    await first.copier.executeLeader(entry(2, { orderType: 'Limit', limitPrice: 105 }));
    const episode = first.store.saved!.episode!;
    episode.accounts.F1.cancelWanted = [{ id: 'A1', at: 0 }];
    const second = setup({ store: first.store });
    second.f1.setOrders([{ orderId: 'A1', role: 'entry', tag: 'ui-x', side: 'Buy', quantity: 4 }]);
    await second.tick(10);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(second.f1.calls.some((command) => command.op === 'cancel')).toBe(false);
  });
  it('konec běhu bez kopírky: nepotvrzený incident sám riziko není, rozpracovaná kopie ano (3. kolo, D)', () => {
    const raw = { version: 1, groups: [], ledger: [], episode: null, incidents: [{ id: 'i', kind: 'x', message: 'm', at: 0 }], dayLockUntil: null };
    expect(copierInstallProblem(raw)).toMatch(/incident/);
    expect(copierInstallProblem(raw, { incidents: false })).toBeNull();
  });
  it('obnovená kopie BEZ incidentu z minula: čekající kopie ruší kopírka (jediný vlastník, 2. kolo nález 3)', async () => {
    const first = setup();
    first.copier.arm('g1');
    await first.copier.executeLeader(entry(2, { orderType: 'Limit', limitPrice: 105 }));
    const second = setup({ store: first.store });
    second.f1.setOrders([{ orderId: 'A1', role: 'entry', tag: 'ui-x', side: 'Buy', quantity: 4 }]);
    second.copier.ownRestoredCancels();
    await second.tick(10);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await second.tick(10);
    expect(second.f1.calls.filter((command) => command.op === 'cancel')).toEqual([{ op: 'cancel', orderId: 'A1' }]);
  });
  it('riziko při konci běhu: rozpracovaná kopie ano, samotné zapnutí ne', async () => {
    const { copier } = setup();
    copier.arm('g1');
    expect(copier.exposureProblem()).toBeNull();
    expect(copier.restartProblem()).toMatch(/zapnutá/);
    await copier.executeLeader(entry(1));
    expect(copier.exposureProblem()).toMatch(/rozpracovanou kopii/);
  });
  it('instalátor: změna followerů jen při klidné kopírce (nález 7)', () => {
    expect(copierInstallProblem(null)).toBeNull();
    expect(copierInstallProblem({ version: 9 })).toMatch(/nejde přečíst/);
    const store = memoryStore();
    const { copier } = setup({ store });
    expect(copierInstallProblem(store.saved)).toBeNull();
    copier.arm('g1');
    return copier.executeLeader(entry(1)).then(() => {
      expect(copierInstallProblem(store.saved)).toMatch(/rozpracovanou kopii/);
    });
  });
});


describe('všechny účty přihlášení (§26/§27, 1. 12. 2026)', () => {
  it('kdo rozesílá: vypnutá kopírka nikoho, zapnutá leadera skupiny', () => {
    const { copier } = setup();
    expect(copier.fanoutLeader()).toBeNull();
    expect(copier.arm('g1')).toEqual({ ok: true });
    expect(copier.fanoutLeader()).toEqual({ account: 'L1', groupId: 'g1' });
  });
  it('samostatný příkaz: vypnuto = smí; zapnuto = follower ani leader ne; kill = účty skupin ne', () => {
    const { copier } = setup();
    expect(copier.soloProblem('F1')).toBeNull();
    expect(copier.soloProblem('L1')).toBeNull();
    expect(copier.managedAccount('F1')).toBeNull();
    copier.arm('g1');
    expect(copier.soloProblem('F1')).toMatch(/follower zapnuté skupiny/);
    expect(copier.managedAccount('F1')).toMatchObject({ groupId: 'g1', kind: 'copy' });
    expect(copier.soloProblem('L1')).toMatch(/leader skupiny/);
    expect(copier.soloProblem('X9')).toBeNull();
    copier.kill();
    expect(copier.soloProblem('F2')).toMatch(/kill switch/);
    expect(copier.soloProblem('L1')).toMatch(/kill switch/);
    expect(copier.soloProblem('X9')).toBeNull();
  });
  it('rozpracovaná kopie po vypnutí: leader dál rozesílá (posun SL dojde followerům), follower řízený kopírkou (P1-2)', async () => {
    const { copier, leader, f1 } = setup();
    copier.arm('g1');
    await copier.executeLeader(entry(1));
    leader.setPosition(1);
    f1.setPosition(2);
    copier.disarm('test');
    expect(copier.fanoutLeader()).toEqual({ account: 'L1', groupId: 'g1' });
    expect(copier.managedAccount('F1')).toMatchObject({ groupId: 'g1' });
    expect(copier.soloProblem('F1')).toMatch(/kopii/);
  });
  it('rozesílaná skupina má jiného leadera → nový vstup na jiný účet neodejde, zavření ano (samostatně, critic P1-1)', async () => {
    const { copier, leader, f1 } = setup();
    copier.arm('g1');
    const out = await copier.executeLeader(entry(1), undefined, 'F1');
    expect(out.leader).toMatchObject({ ok: false, sent: false });
    expect(f1.calls).toHaveLength(0);
    expect(leader.calls).toHaveLength(0);
    const close = await copier.executeLeader({ op: 'flatten', clientId: 'x1', symbol: SYM } as LocalExecCommand, undefined, 'F1');
    expect(close.leader.ok).toBe(true);
    expect(f1.calls).toHaveLength(1);
    expect(f1.contexts[0]?.route).toBe('solo');
    expect(leader.calls).toHaveLength(0);
  });
  it('kill se všemi účty: leader skupiny nové riziko ne (P2-1); dosavadní instalace beze změny', () => {
    const all = setup({ anyLeader: true });
    all.copier.kill();
    expect(all.copier.leaderProblem('L1')).toMatch(/kill switch/);
    expect(all.copier.leaderProblem('X9')).toBeNull();
    const legacy = setup();
    legacy.copier.kill();
    expect(legacy.copier.leaderProblem('L1')).toBeNull();
  });
  it('nejistý zápis kopírky bez epizody: účet řídí kopírka a zavření míří do jeho skupiny (P2-2)', () => {
    const store = memoryStore({ version: 1, groups: [GROUP], ledger: [{ id: 'l1', account: 'F1', op: 'flatten', state: 'unknown', at: 0 }], incidents: [], episode: null, dayLockUntil: null, configRevision: 1 } as unknown as CopierDurable);
    const { copier } = setup({ store });
    expect(copier.managedAccount('F1')).toMatchObject({ groupId: 'g1', kind: 'pending', reason: expect.stringMatching(/neznámý výsledek/) });
    // Nové riziko stojí, správa jde samostatně (3. kolo P2-A).
    expect(copier.soloProblem('F1')).toMatch(/neznámý výsledek/);
  });
  it('kontext zápisu nastavuje kopírka: leader = leader, follower = kopie (klient ho nepodstrčí)', async () => {
    const { copier, leader, f1 } = setup();
    copier.arm('g1');
    await copier.executeLeader(entry(1), { route: 'copy', stillAllowed: () => null } as never);
    expect(leader.contexts[0]?.route).toBe('leader');
    expect(f1.contexts[0]?.route).toBe('copy');
  });
  it('leader skupiny může být kterýkoli účet; samostatný příkaz na cestě blokuje zapnutí', () => {
    const { copier } = setup({ anyLeader: true, groups: [{ ...GROUP, leader: 'F1', followers: [{ account: 'L1', multiplier: 1, maxContracts: null, enabled: true }] }], busy: (account) => (account === 'L1' ? 'na účtu právě běží samostatný příkaz' : null) });
    expect(copier.armBlockers('g1').join()).toMatch(/L1: na účtu právě běží samostatný příkaz/);
  });
});

describe('noha SL/TP bez vazby na vstup (dílčí vyplnění, falešný cizí příkaz 2. 12. 2026)', () => {
  /** Vlastní vstup s ochranou vyplněný „teď" — kontext, ve kterém Rithmic zakládá nohy bez vazby. */
  function filledBracket(account: FakeAccount, entryId: string, side: 'Buy' | 'Sell', quantity: number, at: number): void {
    account.st = {
      ...account.st,
      brackets: [{ entryId, symbol: SYM, state: 'protected', detail: '' }],
      marks: [{ symbol: SYM, open: true, whole: true, fills: [{ id: `f${entryId}`, orderId: entryId, at, price: 110, side, role: 'entry', quantity }] }],
    };
  }
  /** Tvar nohy z první zprávy Rithmicu: typ `Unsupported` (BRACKET:*), bez značky a vazby, s příznakem z LocalExec. */
  const leg = (orderId: string, extra: Partial<LocalExecOrderView> = {}) => ({ orderId, role: 'other' as const, side: 'Sell' as const, orderType: 'Unsupported', bracketLegUnlinked: true as const, quantity: 1, price: 100, ...extra });
  async function armedLong() {
    const ctx = setup();
    ctx.copier.arm('g1');
    await ctx.copier.executeLeader(entry(1));
    ctx.leader.setPosition(1);
    ctx.f1.setPosition(2);
    filledBracket(ctx.leader, 'L1', 'Buy', 1, ctx.at());
    filledBracket(ctx.f1, 'A1', 'Buy', 2, ctx.at());
    return ctx;
  }

  it('leader: noha bez vazby, která do lhůty vazbu dostane, není cizí příkaz', async () => {
    const { copier, leader, tick } = await armedLong();
    leader.setOrders([leg('Ls')]);
    await tick(10);
    expect(copier.status().incident).toBeNull();
    leader.setOrders([{ orderId: 'Ls', role: 'stop', entryId: 'L1', price: 100 }]);
    await tick(30);
    await tick(2_000);
    expect(copier.status().incident).toBeNull();
    expect(copier.mode()).toBe('armed');
  });

  it('leader: noha bez vazby déle než lhůta → cizí příkaz s vlastním textem', async () => {
    const { copier, leader, tick } = await armedLong();
    leader.setOrders([leg('Ls')]);
    await tick(10);
    expect(copier.status().incident).toBeNull();
    await tick(1_100);
    expect(copier.status().incident).toMatchObject({ kind: 'leader-foreign-order', message: expect.stringMatching(/bez vazby/) });
    expect(copier.mode()).not.toBe('armed');
  });

  it('leader: ruční Limit/Stop (bez příznaku) a noha bez kontextu vyplnění jsou cizí okamžitě', async () => {
    const a = await armedLong();
    a.leader.setOrders([{ orderId: 'M1', role: 'other', side: 'Sell', orderType: 'Limit', price: 120 }]);
    await a.tick(10);
    expect(a.copier.status().incident?.kind).toBe('leader-foreign-order');
    const b = await armedLong();
    b.leader.st = { ...b.leader.st, marks: [] }; // žádné vyplnění vlastního vstupu
    b.leader.setOrders([leg('X1')]);
    await b.tick(10);
    expect(b.copier.status().incident?.kind).toBe('leader-foreign-order');
    const c = await armedLong();
    c.leader.setOrders([leg('X2', { side: 'Buy' })]); // stejná strana jako vstup → noha to není
    await c.tick(10);
    expect(c.copier.status().incident?.kind).toBe('leader-foreign-order');
    const d = await armedLong();
    d.leader.setOrders([leg('X3'), leg('X4'), leg('X5')]); // víc než SL + TP na 1 vyplněný kus
    await d.tick(10);
    expect(d.copier.status().incident?.kind).toBe('leader-foreign-order');
    const f = await armedLong();
    filledBracket(f.leader, 'L1', 'Buy', 1, f.at() - 60_000); // vyplnění vstupu je staré → noha to není
    f.leader.setOrders([leg('X7')]);
    await f.tick(10);
    expect(f.copier.status().incident?.kind).toBe('leader-foreign-order');
    const e = await armedLong();
    e.leader.setOrders([leg('X6', { filledQuantity: 1 })]); // vyplněná bez vazby
    await e.tick(10);
    expect(e.copier.status().incident?.kind).toBe('leader-foreign-order');
  });

  it('leader: noha bez vazby zmizí uvnitř lhůty → cizí příkaz (nesmí zmizet beze stopy)', async () => {
    const { copier, leader, tick } = await armedLong();
    leader.setOrders([leg('Ls')]);
    await tick(10);
    leader.setOrders([]);
    await tick(10);
    expect(copier.status().incident).toMatchObject({ kind: 'leader-foreign-order', message: expect.stringMatching(/zmizela/) });
  });

  it('noha, kterou kniha ochrany už zná (vyplněná hned po spárování), cizí není', async () => {
    const { copier, leader, tick } = await armedLong();
    leader.setOrders([leg('Ls')]);
    await tick(10);
    leader.legs.add('Ls');
    leader.setOrders([]);
    await tick(10);
    await tick(2_000);
    expect(copier.status().incident).toBeNull();
  });

  it('follower: během lhůty se po výstupu leadera nezavírá; noha bez vazby po lhůtě = cizí a účet se už sám nezavře', async () => {
    const { copier, leader, f1, tick } = await armedLong();
    f1.setFills([{ orderId: 'A1', quantity: 2 }]);
    filledBracket(f1, 'A1', 'Buy', 2, 1_000_000);
    f1.setOrders([leg('Af', { quantity: 2 })]);
    leader.setPosition(0);
    leader.setOrders([]);
    await tick(10);
    await tick(900);
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(false);
    await tick(300);
    expect(copier.status().incident?.kind).toBe('follower-foreign');
    await tick(5_000);
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(false);
  });

  it('follower: leader už je venku a noha bez vazby se objeví → zavření počká, dokud se noha nevyřeší', async () => {
    const { copier, leader, f1, tick, at, advance } = await armedLong();
    f1.setFills([{ orderId: 'A1', quantity: 2 }]);
    filledBracket(f1, 'A1', 'Buy', 2, at());
    leader.setPosition(0);
    leader.setOrders([]);
    await tick(10);
    await tick(1_400); // od teď leader venku (ticho po posledním příkazu)
    advance(1_450);
    f1.setOrders([leg('Af', { quantity: 2 })]);
    await tick(10); // leader venku > 1,5 s → bez lhůty by se follower zavřel právě teď
    await tick(300);
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(false);
    f1.setOrders([{ orderId: 'Af', role: 'stop', entryId: 'A1', price: 100, quantity: 2 }]);
    await tick(10);
    await tick(5_000);
    expect(copier.status().incident, JSON.stringify(copier.status().incident)).toBeNull();
    expect(f1.calls.some((command) => command.op === 'flatten')).toBe(true);
  });

  it('posun SL/TP se followerovi s nohou bez vazby nepošle (rozpor místo minutí nohy)', () => {
    const follower = baseState();
    follower.positions = [{ symbol: SYM, netQuantity: 2 }];
    follower.orders = [
      { orderId: 'As', symbol: SYM, side: 'Sell', quantity: 1, filledQuantity: 0, status: 'working', role: 'stop', entryId: 'A1', price: 100 },
      { orderId: 'Ax', symbol: SYM, side: 'Sell', quantity: 1, filledQuantity: 0, status: 'working', role: 'other', orderType: 'Unsupported', bracketLegUnlinked: true, price: 100 },
    ];
    const plan = translateForFollower({ command: { op: 'move-legs', symbol: SYM, role: 'stop', price: 105 } as LocalExecCommand, leaderBefore: baseState(), follower, config: GROUP.followers[0], episode: null, leaderNet: 1, nonce: 'n1' });
    expect(plan).toMatchObject({ kind: 'mismatch', reason: expect.stringMatching(/vazbu/) });
    // Posun jedné nohy (`move`) stejně.
    const leaderBefore = baseState();
    leaderBefore.orders = [{ orderId: 'Ls', symbol: SYM, side: 'Sell', quantity: 1, filledQuantity: 0, status: 'working', role: 'stop', entryId: 'L1', price: 100 }];
    const single = translateForFollower({ command: { op: 'move', orderId: 'Ls', price: 105 } as LocalExecCommand, leaderBefore, follower, config: GROUP.followers[0], episode: { sentOpen: 2, sidelined: null, links: [['L1', 'A1']] }, leaderNet: 1, nonce: 'n2' });
    expect(single).toMatchObject({ kind: 'mismatch', reason: expect.stringMatching(/vazbu/) });
  });
});

describe('přikoupení do pozice se samostatným SL (stopAdd, 7. 12. 2026)', () => {
  it('pod rozesíláním kopírka vstup do pozice se samostatným SL odmítne; bez zapnutí jde leaderovi beze změny', async () => {
    const off = setup();
    off.leader.setPosition(1);
    off.leader.setOrders([{ orderId: 'S1', role: 'stop', tag: 'uiprot-p1', price: 90 }]);
    const bare = entry(1, { stopPrice: undefined, targetPrice: undefined, expectedPosition: undefined });
    const passed = await off.copier.executeLeader(bare);
    expect(passed.copier).toBeNull();
    expect(off.leader.calls).toHaveLength(1);
    const on = setup();
    expect(on.copier.arm('g1')).toEqual({ ok: true });
    on.leader.setPosition(1);
    on.leader.setOrders([{ orderId: 'S1', role: 'stop', tag: 'uiprot-p1', price: 90 }]);
    const refused = await on.copier.executeLeader(bare);
    expect(refused.leader).toMatchObject({ ok: false, sent: false, error: expect.stringMatching(/vypnutou kopírkou/) });
    expect(on.leader.calls).toHaveLength(0);
    expect(on.f1.calls).toHaveLength(0);
  });
});
