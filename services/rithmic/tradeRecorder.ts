/**
 * Záznam obchodů pro deník (7. 12. 2026) — služba obchod JEN POZORUJE.
 *
 * Z událostí brokera (plnění, stav příkazů, obnova spojení) skládá pro každý účet a kontrakt obchod od nulové
 * pozice po nulovou pozici: plnění, posuny SL/TP, čekající vstupy, poplatky. Hotový obchod uloží na disk a appka
 * si ho vyzvedne (`trade-journal`) a zapíše do historie obchodů.
 *
 * Co záznam NIKDY nedělá: nic neposílá brokerovi, nic neblokuje ani nepovoluje (INV-UI-01/03), a chyba v něm
 * nesmí zasáhnout obchodní službu — `onEvent` proto nikdy nevyhodí výjimku. Neúplný obchod (začátek služba
 * neviděla, v mezeře spojení uniklo plnění) se NEUKLÁDÁ; raději žádný záznam než vymyšlený.
 */
import type { BrokerEvent, BrokerFill, BrokerOrder } from '../brokerPort';
import type { TradeEntryOrder } from '../../lib/journalEntryOrders';
import { isRithmicTradeRecord, type RithmicTradeFill, type RithmicTradeProtection, type RithmicTradeRecord } from '../../lib/rithmicTradeJournal';

export const TRADE_RECORDER_PROTECT_TAG = 'uiprot-';

type OrderShape = 'Limit' | 'Stop' | 'Market';
type OrderRole = 'entry' | 'stop' | 'target';

interface OrderTrack {
  accountId: number;
  orderId: string;
  symbol: string;
  side: 'Buy' | 'Sell';
  shape: OrderShape;
  tag?: string;
  role?: OrderRole;
  firstAt: number;
  /** Potvrzené ceny v čase: první = zadání, další = posuny. */
  legs: Array<{ at: number; price: number; quantity: number }>;
  end?: { kind: 'fill' | 'cancel' | 'reject'; at: number };
  /** Naposledy viděné vyplněné množství příkazu (po mezeře spojení pozná plnění, které záznam neviděl). */
  filled?: number;
  /** Kolikrát se už zkoušelo zjistit roli (noha se se vstupem páruje až další zprávou). */
  roleTries: number;
}

interface OpenEpisode {
  accountId: number;
  account: string;
  symbol: string;
  sign: 1 | -1;
  net: number;
  peak: number;
  openedAt: number;
  firstFillId: string;
  fills: Array<Omit<RithmicTradeFill, 'fee'>>;
  gaps: Array<{ from: number; to: number | null }>;
  issues: string[];
  group?: { id: string; leader: boolean };
  /** Počet plnění aspoň jednou souhlasil s pozicí podle brokera (bez toho se obchod neuloží). */
  verified?: boolean;
}

/** Malý průběžný stav (rozdělané obchody a jejich příkazy) — přepisuje se často, proto bez hotových záznamů. */
export interface TradeJournalState {
  v: 1;
  /** Identita záznamu: kurzor appky z jiného záznamu neplatí. */
  epoch: string;
  seq: number;
  open: OpenEpisode[];
  orders: OrderTrack[];
  savedAt: number;
}

export interface TradeJournalStore {
  loadState(): unknown;
  /** `sync` = zapsat hned (ukončení služby); jinak smí úložiště zápis odložit mimo obchodní smyčku. */
  saveState(state: TradeJournalState, sync?: boolean): void;
  /** Hotové záznamy: jeden na řádek, jen se připisují (velký soubor se za běhu nepřepisuje). */
  loadRecords(): unknown[];
  appendRecord(record: RithmicTradeRecord): void;
  /** Jen při startu: zahození starých záznamů. */
  replaceRecords(records: RithmicTradeRecord[]): void;
}

export interface TradeRecorderDeps {
  system: string;
  environment: 'demo' | 'live';
  accountName(accountId: number): string | null;
  /** Pozice podle plnění brokera PO posledním plnění; null = broker ji nezná. */
  executionNet(accountId: number, symbol: string): number | null;
  /** Role příkazu podle záznamu ochrany brokera (vstup s SL/TP a jeho nohy). */
  roleOf?(accountId: number, orderId: string): OrderRole | null;
  /** Poplatek za vyplněný kus (RMS); null = neznámý. */
  feeRate?(accountId: number, symbol: string): number | null;
  /** Ranní hotovost účtu (jen pro založení účtu v deníku). */
  cash?(accountId: number): number | null;
  /** Účet leadera skupiny, která má na kontraktu běžící kopii a do které účet patří (leader vrací sám sebe). */
  copyLeader?(account: string, symbol: string): string | null;
  store: TradeJournalStore;
  newEpoch(): string;
  now?: () => number;
  log?: (text: string) => void;
  /** Odložený zápis rozpracovaného stavu (výchozí `setTimeout`). */
  defer?: (run: () => void, ms: number) => void;
}

export const TRADE_JOURNAL_MAX_RECORDS = 400;
export const TRADE_JOURNAL_MAX_AGE_MS = 45 * 86_400_000;
export const TRADE_JOURNAL_PAGE = 40;
const MAX_FILLS = 300;
const MAX_LEGS = 200;
/** Strop velikosti jedné stránky záznamů pro appku (znaky JSON). */
export const TRADE_JOURNAL_PAGE_CHARS = 400_000;
const MAX_TRACKS = 600;
const TRACK_KEEP_MS = 36 * 3_600_000;
const MAX_SAVED_TRACKS = 120;
const MAX_PROTECTION = 1500;
/** Podmíněný obchod (broker pozici neznal), který se do té doby neověřil, se zahodí. */
const UNVERIFIED_MAX_MS = 120_000;
const SAVE_DELAY_MS = 2_000;
/** Zrušené čekající vstupy se k obchodu počítají, když skončily nejdéle tak dlouho před otevřením. */
const ENTRY_ATTEMPT_MS = 30 * 60_000;
const MAX_ENTRY_ORDERS = 12;
/** Kopie se k obchodu leadera váže i těsně po jeho zavření a když plnění kopie přišlo o chvilku dřív. */
const COPY_LINK_AFTER_CLOSE_MS = 30_000;
const COPY_LINK_BEFORE_OPEN_MS = 5_000;

const TERMINAL: ReadonlySet<string> = new Set(['filled', 'canceled', 'rejected']);
const shapeOf = (order: BrokerOrder): OrderShape => (order.stopPrice !== undefined ? 'Stop' : order.limitPrice !== undefined ? 'Limit' : 'Market');
const priceOf = (order: BrokerOrder): number | undefined => order.stopPrice ?? order.limitPrice;
const trackKey = (accountId: number, orderId: string): string => `${accountId}:${orderId}`;
const episodeKey = (accountId: number, symbol: string): string => `${accountId}:${symbol}`;

function validState(value: unknown): value is TradeJournalState {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return row.v === 1 && typeof row.epoch === 'string' && row.epoch.length > 0 && Number.isSafeInteger(row.seq)
    && Array.isArray(row.open) && Array.isArray(row.orders);
}

export class TradeRecorder {
  private epoch: string;
  private seq = 0;
  private records: RithmicTradeRecord[] = [];
  private readonly open = new Map<string, OpenEpisode>();
  private readonly tracks = new Map<string, OrderTrack>();
  private readonly seenFills = new Set<string>();
  /** Poslední obchod účtu na kontraktu (i zavřený) — kopie se podle něj váže k obchodu leadera. */
  private readonly lastEpisode = new Map<string, { firstFillId: string; sign: 1 | -1; openedAt: number; closedAt: number | null }>();
  private readonly listeners = new Set<(head: number) => void>();
  private readonly now: () => number;
  private readonly log: (text: string) => void;
  private saveQueued = false;
  private drainQueued = false;
  /** Hotové záznamy čekající na zápis na disk. */
  private readonly pending: RithmicTradeRecord[] = [];
  private readonly defer: (run: () => void, ms: number) => void;
  private saveWarned = false;
  /** Kdy spojení spadlo (začátek mezery v záznamu); null = spojení běží nebo ještě neběželo. */
  private downSince: number | null = null;
  /** Kontrakty, kde příkaz z výchozího stavu (chodí PŘED zprávou o spojení) ukázal změnu během mezery. */
  private gapMoved = new Map<string, string>();
  private everConnected = false;

  constructor(private readonly deps: TradeRecorderDeps) {
    this.now = deps.now ?? Date.now;
    this.log = deps.log ?? (() => undefined);
    this.epoch = deps.newEpoch();
    this.defer = deps.defer ?? ((run, ms) => { const timer = setTimeout(run, ms); (timer as { unref?: () => void }).unref?.(); });
    let loaded: unknown = null;
    try { loaded = deps.store.loadState(); } catch (error) { this.log(`uložený stav nejde přečíst (${error instanceof Error ? error.message : String(error)}) — začínám nový`); }
    const known = validState(loaded) ? loaded : null;
    if (!known && loaded !== null && loaded !== undefined) this.log('uložený stav má neznámý tvar — začínám nový');
    if (known) { this.epoch = known.epoch; this.seq = known.seq; }
    // Hotové záznamy se NIKDY nezahazují kvůli nečitelnému stavu: appka je možná ještě neuložila.
    try {
      const rows = deps.store.loadRecords().filter(isRithmicTradeRecord);
      const cutoff = this.now() - TRADE_JOURNAL_MAX_AGE_MS;
      const byId = new Map(rows.filter((row) => row.closedAt >= cutoff).map((row) => [row.id, row]));
      const kept = [...byId.values()].sort((a, b) => a.seq - b.seq).slice(-TRADE_JOURNAL_MAX_RECORDS);
      let rewrite = kept.length !== rows.length;
      // Bez stavu = nová identita záznamu: pořadí od 1 (uložení v appce je podle `id`, dvojí odeslání nevadí).
      const renumbered = !known && kept.length ? kept.map((row, index) => ({ ...row, seq: index + 1 })) : null;
      this.records = kept;
      this.seq = Math.max(this.seq, 0, ...kept.map((row) => row.seq));
      // Nové pořadí platí, až když je na disku (jinak by paměť a soubor měly různá čísla).
      if (renumbered) { deps.store.replaceRecords(renumbered); this.records = renumbered; this.seq = renumbered.length; rewrite = false; }
      if (rewrite) deps.store.replaceRecords(kept);
    } catch (error) { this.log(`hotové záznamy nejdou přečíst (${error instanceof Error ? error.message : String(error)})`); }
    if (known) {
      for (const episode of known.open) {
        if (!episode || typeof episode.symbol !== 'string' || !Array.isArray(episode.fills) || !episode.fills.length) continue;
        this.open.set(episodeKey(episode.accountId, episode.symbol), episode);
        this.lastEpisode.set(`${episode.account}:${episode.symbol}`, { firstFillId: episode.firstFillId, sign: episode.sign, openedAt: episode.openedAt, closedAt: null });
        for (const fill of episode.fills) this.seenFills.add(`${episode.accountId}:${fill.id}`);
        // Do obnovy spojení služba neběžela: mezera od posledního zápisu (uzavře ji první výchozí stav).
        this.downSince = Math.min(this.downSince ?? Infinity, typeof known.savedAt === 'number' ? known.savedAt : this.now());
      }
      for (const track of known.orders) if (track && typeof track.orderId === 'string' && Array.isArray(track.legs)) this.tracks.set(trackKey(track.accountId, track.orderId), track);
    }
  }

  /** Obchodní služba se o chybě záznamu nesmí dozvědět: všechno se chytá tady. */
  onEvent(event: BrokerEvent): void {
    try {
      if (event.type === 'order') this.onOrder(event.order);
      else if (event.type === 'fill') this.onFill(event.fill);
      else if (event.type === 'connection') this.onConnection(event);
    } catch (error) {
      this.log(`chyba záznamu (${event.type}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  subscribe(listener: (head: number) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Záznamy za kurzorem appky (jiný soubor záznamů = od začátku). */
  page(after: { epoch?: unknown; seq?: unknown } | null | undefined, limit = TRADE_JOURNAL_PAGE): { epoch: string; head: number; records: RithmicTradeRecord[]; more: boolean } {
    const from = after && after.epoch === this.epoch && typeof after.seq === 'number' && Number.isSafeInteger(after.seq) && after.seq >= 0 && after.seq <= this.seq ? after.seq : 0;
    const rows = this.records.filter((row) => row.seq > from);
    const size = Math.max(1, Math.min(TRADE_JOURNAL_PAGE, Math.floor(limit) || TRADE_JOURNAL_PAGE));
    const out: RithmicTradeRecord[] = [];
    let chars = 0;
    for (const row of rows) {
      if (out.length >= size) break;
      const length = JSON.stringify(row).length;
      // Vždy aspoň jeden záznam (jinak by se appka přes velký obchod nikdy nedostala).
      if (out.length > 0 && chars + length > TRADE_JOURNAL_PAGE_CHARS) break;
      out.push(row);
      chars += length;
    }
    return { epoch: this.epoch, head: this.seq, records: out, more: rows.length > out.length };
  }

  head(): { epoch: string; head: number } { return { epoch: this.epoch, head: this.seq }; }

  /** Zápis rozpracovaného stavu hned (ukončení služby). */
  flush(): void { this.saveQueued = false; this.drain(true); }

  private onOrder(order: BrokerOrder): void {
    if (!order.brokerOrderId || !order.symbol) return;
    const key = trackKey(order.accountId, order.brokerOrderId);
    let track = this.tracks.get(key);
    const at = Number.isFinite(order.updatedAt) ? order.updatedAt : this.now();
    // Broker posílá příkazy výchozího stavu dřív než zprávu o spojení. Co se u nich v mezeře změnilo, se musí
    // poznat tady, proti stavu PŘED přepsáním — jinak by porovnání při obnově vidělo už nový stav.
    const openKey = episodeKey(order.accountId, order.symbol);
    if (this.downSince !== null && this.open.has(openKey) && !this.gapMoved.has(openKey)) {
      const moved = track
        ? !track.end && (TERMINAL.has(order.status) || order.filledQuantity !== (track.filled ?? 0))
        : order.filledQuantity > 0 && at >= this.downSince;
      if (moved) this.gapMoved.set(openKey, order.brokerOrderId);
    }
    if (!track) {
      // Příkaz, který služba poprvé vidí už hotový (výchozí stav po přihlášení), obchod nepopíše.
      if (TERMINAL.has(order.status)) return;
      track = { accountId: order.accountId, orderId: order.brokerOrderId, symbol: order.symbol, side: order.side, shape: shapeOf(order), firstAt: at, legs: [], roleTries: 0, ...(order.tag ? { tag: order.tag } : {}) };
      this.tracks.set(key, track);
      this.prune();
    }
    if (order.tag && !track.tag) track.tag = order.tag;
    track.filled = order.filledQuantity;
    if (track.shape === 'Market') track.shape = shapeOf(order);
    if (!track.role && track.roleTries < 8) {
      track.roleTries += 1;
      const role = this.deps.roleOf?.(order.accountId, order.brokerOrderId) ?? null;
      if (role) track.role = role;
    }
    const price = priceOf(order);
    // Cena z drženého, brokerem zatím nepotvrzeného posunu se nezapisuje (zapíše se až potvrzená).
    if (!TERMINAL.has(order.status) && price !== undefined && Number.isFinite(price) && order.heldPriceUnconfirmed !== true) {
      const last = track.legs[track.legs.length - 1];
      const quantity = Math.max(0, order.quantity - order.filledQuantity);
      if (!last || last.price !== price || last.quantity !== quantity) {
        if (track.legs.length < MAX_LEGS) track.legs.push({ at: Math.max(at, last?.at ?? at), price, quantity });
      }
    }
    if (TERMINAL.has(order.status) && !track.end) {
      track.end = { kind: order.status === 'filled' ? 'fill' : order.status === 'canceled' ? 'cancel' : 'reject', at };
    }
    if (this.open.has(episodeKey(order.accountId, order.symbol))) this.queueSave();
  }

  private onFill(fill: BrokerFill): void {
    if (!(fill.quantity > 0) || !Number.isFinite(fill.price) || !fill.fillId || !fill.symbol) return;
    const seenKey = `${fill.accountId}:${fill.fillId}`;
    if (this.seenFills.has(seenKey)) return;
    this.seenFills.add(seenKey);
    if (this.seenFills.size > 20_000) { const first = this.seenFills.values().next().value; if (first !== undefined) this.seenFills.delete(first); }
    const key = episodeKey(fill.accountId, fill.symbol);
    const signed = fill.side === 'Buy' ? fill.quantity : -fill.quantity;
    const after = this.deps.executionNet(fill.accountId, fill.symbol);
    const at = Number.isFinite(fill.filledAt) ? fill.filledAt : this.now();
    let episode = this.open.get(key);
    if (episode && episode.verified !== true && at - episode.fills[episode.fills.length - 1].at > UNVERIFIED_MAX_MS) {
      this.drop(key, 'broker pozici včas nepotvrdil');
      episode = undefined;
    }
    if (!episode) {
      // Obchod začíná jen z pozice, kterou broker podle vlastních plnění zná jako nulovou. Když ji broker právě
      // nezná (vstup na víc exekucí: stav „vyplněno“ předběhl exekuce), obchod začne podmíněně a uloží se jen
      // tehdy, když počet později aspoň jednou souhlasí s brokerem.
      if (after !== null && after - signed !== 0) return;
      this.start(fill, at, fill.quantity, fill.fillId, after !== null);
      this.queueSave();
      return;
    }
    const next = episode.net + signed;
    if (after !== null && after === next) episode.verified = true;
    // Vlastní počet se musí shodovat s brokerem: jinak záznamu uniklo plnění a obchod není celý.
    if (after !== null && after !== next) {
      this.drop(key, `pozice podle brokera ${after}, podle záznamu ${next}`);
      return;
    }
    if (Math.sign(signed) === episode.sign) {
      this.push(episode, fill, at, 'entry', fill.quantity);
      episode.net = next;
      episode.peak = Math.max(episode.peak, Math.abs(next));
      this.linkGroup(episode);
      this.queueSave();
      return;
    }
    const closing = Math.min(fill.quantity, Math.abs(episode.net));
    this.push(episode, fill, at, 'exit', closing);
    episode.net += episode.sign > 0 ? -closing : closing;
    if (episode.net !== 0) { this.queueSave(); return; }
    this.finish(key, episode, fill, at);
    // Obrat pozice jedním plněním: zbytek plnění otevírá nový obchod opačným směrem.
    const rest = fill.quantity - closing;
    if (rest > 0) this.start(fill, at, rest, `${fill.fillId}:r`, after !== null);
  }

  private start(fill: BrokerFill, at: number, quantity: number, firstFillId: string, verified: boolean): void {
    const account = this.deps.accountName(fill.accountId);
    if (!account) return;
    const sign = (fill.side === 'Buy' ? 1 : -1) as 1 | -1;
    const episode: OpenEpisode = {
      accountId: fill.accountId, account, symbol: fill.symbol, sign, net: sign * quantity, peak: quantity, openedAt: at, firstFillId,
      fills: [], gaps: [], issues: [], verified,
    };
    this.push(episode, fill, at, 'entry', quantity);
    this.lastEpisode.set(`${account}:${fill.symbol}`, { firstFillId, sign, openedAt: at, closedAt: null });
    if (this.lastEpisode.size > 400) { const first = this.lastEpisode.keys().next().value; if (first !== undefined) this.lastEpisode.delete(first); }
    this.linkGroup(episode);
    this.open.set(episodeKey(fill.accountId, fill.symbol), episode);
  }

  private push(episode: OpenEpisode, fill: BrokerFill, at: number, role: 'entry' | 'exit', quantity: number): void {
    if (episode.fills.length >= MAX_FILLS) { if (!episode.issues.includes('too-many-fills')) episode.issues.push('too-many-fills'); return; }
    episode.fills.push({ id: fill.fillId, orderId: fill.brokerOrderId, at, side: fill.side, quantity, price: fill.price, role });
  }

  /** Vazba na obchod kopírky se zkouší při každém vstupu, dokud se nenajde (kopírka obchod eviduje až po leaderovi). */
  private linkGroup(episode: OpenEpisode): void {
    if (episode.group || !this.deps.copyLeader) return;
    let leader: string | null = null;
    try { leader = this.deps.copyLeader(episode.account, episode.symbol); } catch { leader = null; }
    if (!leader) return;
    const groupId = (firstFillId: string) => [leader, episode.symbol, firstFillId].join('|').slice(0, 200);
    if (leader === episode.account) { episode.group = { id: groupId(episode.firstFillId), leader: true }; return; }
    // Kopie patří k obchodu leadera, který na kontraktu právě běží (nebo skončil před chvilkou) stejným směrem.
    const lead = this.lastEpisode.get(`${leader}:${episode.symbol}`);
    if (!lead || lead.sign !== episode.sign) return;
    if (lead.closedAt !== null && episode.openedAt > lead.closedAt + COPY_LINK_AFTER_CLOSE_MS) return;
    if (episode.openedAt < lead.openedAt - COPY_LINK_BEFORE_OPEN_MS) return;
    episode.group = { id: groupId(lead.firstFillId), leader: false };
  }

  private drop(key: string, reason: string): void {
    const episode = this.open.get(key);
    if (!episode) return;
    this.open.delete(key);
    this.log(`${episode.account} ${episode.symbol}: obchod se neuloží — ${reason}`);
    this.queueSave();
  }

  private finish(key: string, episode: OpenEpisode, last: BrokerFill, closedAt: number): void {
    this.open.delete(key);
    const mine = this.lastEpisode.get(`${episode.account}:${episode.symbol}`);
    if (mine && mine.firstFillId === episode.firstFillId) mine.closedAt = closedAt;
    this.linkGroup(episode);
    const entries = episode.fills.filter((fill) => fill.role === 'entry');
    const exits = episode.fills.filter((fill) => fill.role === 'exit');
    const total = (rows: typeof entries, pick: (fill: (typeof entries)[number]) => number) => rows.reduce((sum, fill) => sum + pick(fill), 0);
    const inQty = total(entries, (fill) => fill.quantity);
    const outQty = total(exits, (fill) => fill.quantity);
    if (!(inQty > 0) || inQty !== outQty || episode.issues.includes('too-many-fills') || episode.verified !== true) {
      this.log(`${episode.account} ${episode.symbol}: obchod se neuloží — ${episode.verified !== true ? 'počet plnění se nepodařilo ověřit proti pozici brokera' : `vstupy ${inQty} a výstupy ${outQty} nesedí`}`);
      this.queueSave();
      return;
    }
    let rate: number | null = null;
    try { rate = this.deps.feeRate?.(episode.accountId, episode.symbol) ?? null; } catch { rate = null; }
    const feeOk = rate !== null && Number.isFinite(rate) && rate >= 0;
    const fills: RithmicTradeFill[] = episode.fills.map((fill) => ({ ...fill, fee: feeOk ? Math.round(fill.quantity * (rate as number) * 100) / 100 : null }));
    const entryOrderIds = new Set(entries.map((fill) => fill.orderId));
    const own = [...this.tracks.values()].filter((track) => track.accountId === episode.accountId && track.symbol === episode.symbol);
    const exitSide = episode.sign > 0 ? 'Sell' : 'Buy';
    // `sure` = role z brokerova záznamu ochrany nebo vlastní značka ochrany; jinak jen odhad podle strany a tvaru
    // (příkaz zadaný jinde) — ten se kreslí, ale neurčuje původní SL/TP ani důvod zavření.
    const kindOf = (track: OrderTrack): { kind: 'sl' | 'tp'; sure: boolean } | null => {
      if (track.role === 'stop') return { kind: 'sl', sure: true };
      if (track.role === 'target') return { kind: 'tp', sure: true };
      if (track.role === 'entry' || entryOrderIds.has(track.orderId) || track.side !== exitSide) return null;
      const kind = track.shape === 'Stop' ? 'sl' as const : track.shape === 'Limit' ? 'tp' as const : null;
      if (!kind) return null;
      if (track.tag?.startsWith(TRADE_RECORDER_PROTECT_TAG)) return { kind, sure: true };
      // Odhad jen u příkazu zadaného až během obchodu (dřívější je spíš vstup opačným směrem).
      return track.firstAt >= episode.openedAt ? { kind, sure: false } : null;
    };
    const protection: RithmicTradeProtection[] = [];
    for (const track of own) {
      const found = kindOf(track);
      if (!found || !track.legs.length) continue;
      const kind = found.kind;
      const inferred = found.sure ? {} : { inferred: true as const };
      // Jen příkazy, které během obchodu žily.
      if (track.firstAt > closedAt || (track.end && track.end.at < episode.openedAt)) continue;
      const standalone = track.tag?.startsWith(TRADE_RECORDER_PROTECT_TAG) === true;
      track.legs.forEach((leg, index) => {
        if (leg.at > closedAt) return;
        protection.push({ orderId: track.orderId, at: leg.at, kind, operation: index === 0 ? 'new' : 'modify', price: leg.price, quantity: leg.quantity, ...(standalone ? { standalone: true as const } : {}), ...inferred });
      });
      // Zrušení během obchodu (ne úklid druhé nohy po zavření) ukončí čáru ochrany.
      if (track.end?.kind === 'cancel' && track.end.at < closedAt) {
        protection.push({ orderId: track.orderId, at: track.end.at, kind, operation: 'cancel', price: null, quantity: null, ...(standalone ? { standalone: true as const } : {}), ...inferred });
      }
    }
    protection.sort((a, b) => a.at - b.at || a.orderId.localeCompare(b.orderId));
    if (protection.length > MAX_PROTECTION) { protection.length = MAX_PROTECTION; if (!episode.issues.includes('protection-truncated')) episode.issues.push('protection-truncated'); }
    const entryOrders: TradeEntryOrder[] = [];
    const entrySide = episode.sign > 0 ? 'Buy' : 'Sell';
    for (const track of own) {
      if (track.shape === 'Market' || !track.legs.length || track.side !== entrySide || track.role === 'stop' || track.role === 'target') continue;
      const filledAt = entries.find((fill) => fill.orderId === track.orderId)?.at;
      const attempt = filledAt === undefined && track.end?.kind === 'cancel' && track.end.at <= episode.openedAt && track.end.at >= episode.openedAt - ENTRY_ATTEMPT_MS
        && (track.role === 'entry' || (track.tag?.startsWith('ui-') === true && !track.tag.startsWith(TRADE_RECORDER_PROTECT_TAG)));
      if (filledAt === undefined && !attempt) continue;
      entryOrders.push({
        orderId: track.orderId, side: track.side, type: track.shape === 'Stop' ? 'Stop' : 'Limit', quantity: track.legs[0].quantity || null, placedAt: track.firstAt,
        legs: track.legs.filter((leg) => leg.at <= (filledAt ?? track.end!.at)).map((leg) => ({ at: leg.at, price: leg.price })),
        end: filledAt !== undefined ? { kind: 'fill', at: filledAt } : { kind: 'cancel', at: track.end!.at },
      });
    }
    entryOrders.sort((a, b) => a.placedAt - b.placedAt || a.orderId.localeCompare(b.orderId));
    if (entryOrders.length > MAX_ENTRY_ORDERS) entryOrders.splice(0, entryOrders.length - MAX_ENTRY_ORDERS);
    const lastTrack = this.tracks.get(trackKey(episode.accountId, last.brokerOrderId));
    const lastFound = lastTrack ? kindOf(lastTrack) : null;
    const lastKind = lastFound?.sure ? lastFound.kind : null;
    const lastTag = last.tag || lastTrack?.tag;
    const exitReason: 'sl' | 'tp' | 'manual' | undefined = lastKind === 'sl' ? 'sl' : lastKind === 'tp' ? 'tp'
      // Ručně jen vlastní zavření nebo zmenšení (noha ochrany nese značku vstupu `ui-`, ta nestačí).
      : lastTag?.startsWith('uiflat-') || lastTag?.startsWith('ui-cut-') || lastTag?.startsWith('ui-red-') || (lastTag?.startsWith('ui-') && lastTrack?.shape === 'Market') ? 'manual' : undefined;
    let cash: number | null = null;
    try { cash = this.deps.cash?.(episode.accountId) ?? null; } catch { cash = null; }
    const id = [this.deps.system, episode.account, episode.symbol, episode.firstFillId].join('|').slice(0, 300);
    // Stejný obchod podruhé (broker zopakoval plnění) se nezapisuje.
    if (this.records.some((row) => row.id === id)) { this.queueSave(); return; }
    this.seq += 1;
    const record: RithmicTradeRecord = {
      v: 1,
      id,
      seq: this.seq,
      system: this.deps.system, environment: this.deps.environment,
      account: episode.account, accountNumber: episode.accountId, symbol: episode.symbol,
      direction: episode.sign > 0 ? 'Long' : 'Short',
      openedAt: episode.openedAt, closedAt,
      quantity: inQty, peakQuantity: episode.peak,
      entryPrice: total(entries, (fill) => fill.quantity * fill.price) / inQty,
      exitPrice: total(exits, (fill) => fill.quantity * fill.price) / outQty,
      ...(exitReason ? { exitReason } : {}),
      ...(episode.group ? { group: episode.group } : {}),
      ...(typeof cash === 'number' && Number.isFinite(cash) ? { cash } : {}),
      fills, protection, entryOrders,
      gaps: episode.gaps, issues: [...episode.issues],
    };
    const cutoff = this.now() - TRADE_JOURNAL_MAX_AGE_MS;
    this.records = [...this.records.filter((row) => row.closedAt >= cutoff), record].slice(-TRADE_JOURNAL_MAX_RECORDS);
    this.log(`${record.account} ${record.symbol}: obchod ${record.direction} ${record.quantity} ks zaznamenán (${record.fills.length} plnění, ${record.protection.length} změn SL/TP)`);
    // Zápis na disk a oznámení appce až MIMO zpracování události brokera (obchodní smyčka na disk nečeká).
    this.pending.push(record);
    if (!this.drainQueued) {
      this.drainQueued = true;
      this.defer(() => { this.drainQueued = false; this.drain(false); }, 0);
    }
  }

  /** Zapíše čekající hotové záznamy, uloží stav a oznámí appce nové záznamy. */
  private drain(sync: boolean): void {
    const rows = this.pending.splice(0);
    for (const record of rows) {
      try { this.deps.store.appendRecord(record); }
      catch (error) { this.log(`záznam obchodu nejde zapsat na disk (${error instanceof Error ? error.message : String(error)}) — zůstává jen v paměti služby`); }
    }
    this.save(sync);
    if (rows.length) for (const listener of [...this.listeners]) { try { listener(this.seq); } catch { /* posluchač nesmí shodit záznam */ } }
  }

  private onConnection(event: Extract<BrokerEvent, { type: 'connection' }>): void {
    if (!event.connected) {
      if (this.everConnected && this.downSince === null) this.downSince = event.at;
      return;
    }
    this.everConnected = true;
    const resync = event.resync;
    if (!resync) return;
    const from = this.downSince;
    this.downSince = null;
    // Neúplný výchozí stav (v mezeře se měnily příkazy): pozice ve snímku platí, ale průběh mezery doložený není.
    const partial = resync.complete === false;
    const snapshot = new Map(resync.orders.map((order) => [trackKey(order.accountId, order.brokerOrderId), order]));
    for (const [key, episode] of [...this.open]) {
      const held = resync.positions.find((position) => position.accountId === episode.accountId && position.symbol === episode.symbol)?.netQuantity ?? 0;
      // V mezeře uniklo plnění (pozice je jiná, než kolik záznam napočítal) → obchod není celý.
      if (held !== episode.net) { this.drop(key, `po obnově spojení je pozice ${held}, záznam čekal ${episode.net}`); continue; }
      if (from === null && !partial) continue;
      // Stejná pozice nestačí: v mezeře se mohl obchod zavřít a jiný otevřít. Broker sám hlásí nedoložený průběh
      // (`partial`), nebo některý sledovaný příkaz kontraktu ve snímku chybí či se mezitím (dál) vyplnil.
      if (partial) { this.drop(key, 'broker po obnově spojení nedoložil, co se v mezeře stalo'); continue; }
      const moved = [...this.tracks.values()].find((track) => {
        if (track.accountId !== episode.accountId || track.symbol !== episode.symbol || track.end) return false;
        const now = snapshot.get(trackKey(track.accountId, track.orderId));
        return !now || TERMINAL.has(now.status) || now.filledQuantity !== (track.filled ?? 0);
      });
      const movedId = moved?.orderId ?? this.gapMoved.get(key);
      if (movedId !== undefined) { this.drop(key, `v mezeře spojení se změnil příkaz ${movedId} — průběh obchodu není doložený`); continue; }
      episode.gaps.push({ from: from ?? event.at, to: event.at });
      if (!episode.issues.includes('connection-gap')) episode.issues.push('connection-gap');
    }
    // Příkazy, které ve výchozím stavu už nejsou, v mezeře skončily — bez známého času a výsledku.
    this.gapMoved.clear();
    const live = new Set(resync.orders.map((order) => trackKey(order.accountId, order.brokerOrderId)));
    for (const [key, track] of this.tracks) if (!track.end && !live.has(key)) track.end = { kind: 'cancel', at: event.at };
    for (const order of resync.orders) this.onOrder(order);
    this.queueSave();
  }

  private prune(): void {
    if (this.tracks.size <= MAX_TRACKS) return;
    const cutoff = this.now() - TRACK_KEEP_MS;
    for (const [key, track] of this.tracks) {
      if (track.end && track.end.at < cutoff && !this.open.has(episodeKey(track.accountId, track.symbol))) this.tracks.delete(key);
    }
    // Pořád moc: nejstarší dokončené pryč.
    if (this.tracks.size > MAX_TRACKS) {
      const done = [...this.tracks].filter(([, track]) => track.end && !this.open.has(episodeKey(track.accountId, track.symbol))).sort((a, b) => a[1].end!.at - b[1].end!.at);
      for (const [key] of done.slice(0, this.tracks.size - MAX_TRACKS)) this.tracks.delete(key);
    }
  }

  private queueSave(): void {
    if (this.saveQueued) return;
    this.saveQueued = true;
    this.defer(() => {
      if (!this.saveQueued) return;
      this.saveQueued = false;
      this.save(false);
    }, SAVE_DELAY_MS);
  }

  private save(sync: boolean): void {
    try {
      // Na disk jen to, co se ještě může hodit: rozdělané obchody, jejich příkazy a čerstvé čekající příkazy.
      const openKeys = new Set(this.open.keys());
      const recent = this.now() - ENTRY_ATTEMPT_MS;
      const orders = [...this.tracks.values()].filter((track) => openKeys.has(episodeKey(track.accountId, track.symbol)) || (track.end ? track.end.at >= recent : track.firstAt >= this.now() - TRACK_KEEP_MS)).slice(-MAX_SAVED_TRACKS);
      this.deps.store.saveState({ v: 1, epoch: this.epoch, seq: this.seq, open: [...this.open.values()], orders, savedAt: this.now() }, sync);
      this.saveWarned = false;
    } catch (error) {
      if (!this.saveWarned) { this.saveWarned = true; this.log(`záznam obchodů nejde uložit na disk (${error instanceof Error ? error.message : String(error)})`); }
    }
  }
}
