/**
 * Překlad příkazu leadera na příkaz followera (kopírka Rithmic, návrh docs/reviews/rithmic-copier-design-20261129.md).
 *
 * Čistá funkce: žádné IO, žádný čas. Rozhoduje jen „jaký příkaz dostane follower“, nebo proč žádný. O tom, ZDA se
 * smí poslat (ARM, kill, generace), rozhoduje jádro (`rithmicCopier.ts`).
 *
 * Párování příkazů leader → follower jde přes ČÍSLA příkazů, která vrátil broker při rozeslání (`links`): vstup →
 * vstup, samostatná ochrana → ochrana. Nohy SL/TP vstupu s ochranou (vznikají na serveru po vyplnění) se párují přes
 * svůj vstup a roli. Značky se nepárují: follower má VLASTNÍ `clientId` (a tedy vlastní značky, `followerClientId`),
 * protože adaptér vede zápisy na cestě a zavírání podle značky bez účtu (oponentura N1). Když vazba chybí, follower
 * příkaz nedostane — nikdy se nehádá podle ceny nebo množství.
 */
import type { LocalExecCommand, LocalExecOrderView, LocalExecState } from '../localExec';

export interface CopierFollowerConfig {
  account: string;
  /** Násobek množství leadera (> 0). Množství followera = floor(množství × násobek), nikdy nahoru. */
  multiplier: number;
  /** Strop kusů na příkaz i pozici followera; null = bez stropu (strop služby a RMS platí vždy). */
  maxContracts: number | null;
  enabled: boolean;
}

/** Co jádro ví o followerovi v otevřené epizodě (kopie jednoho obchodu na jednom kontraktu). */
export interface CopierEpisodeAccount {
  /** Součet otevíracích kusů, které kopírka followerovi v epizodě poslala (horní mez jeho pozice). */
  sentOpen: number;
  /** Follower z epizody vypadl (vynechal vstup, vyplnil se mu SL dřív) — další příkazy epizody nedostane. */
  sidelined: string | null;
  /** Na účtu se v epizodě objevil příkaz nebo pozice odjinud → kopírka ho nikdy sama nezavře (N7). */
  foreign?: string;
  /** Číslo příkazu leadera → číslo příkazu followera (vstupy a samostatné ochrany). */
  links: Array<[string, string]>;
  /** Další vlastní příkazy followera z kopie (nohy ochrany spárovaných vstupů) — důkaz původu pozice. */
  known?: string[];
  /** Čekající kopie vstupů, které se mají zrušit, jakmile je kniha followera uvidí (vypnutí, brzda, pozdní ACK). */
  cancelWanted?: Array<{ id?: string; tag?: string; at: number; sent?: boolean; sentAt?: number; reported?: boolean }>;
  /** Follower zavřený ručně (Zavřít účet / skupinu) — nové riziko v epizodě už nedostane. */
  closedByUser?: true;
  /** Kopie, o jejichž zrušení se už kopírka jednou pokusila (jakkoli dopadlo) — znovu se nežádá (žádná smyčka). */
  cancelTried?: string[];
}

export type CopierTranslation =
  | { kind: 'send'; command: LocalExecCommand }
  /** Follower příkaz nedostane a nic se neděje (např. nemá odpovídající příkaz, násobek dává 0 ks). */
  | { kind: 'skip'; reason: string; sideline?: true }
  /** Follower příkaz nedostane a je to rozpor se stavem, který kopírka čeká → incident + vypnutí. */
  | { kind: 'mismatch'; reason: string };

const TERMINAL: ReadonlySet<string> = new Set(['filled', 'canceled', 'rejected']);
const working = (order: LocalExecOrderView): boolean => !TERMINAL.has(order.status);
const CLIENT_ID = /^[A-Za-z0-9_-]{1,30}$/;

export function netOf(state: LocalExecState, symbol: string): number {
  return state.positions.find((position) => position.symbol === symbol)?.netQuantity ?? 0;
}

/** Množství followera k otevíracímu množství leadera. */
export function followerQuantity(quantity: number, follower: Pick<CopierFollowerConfig, 'multiplier' | 'maxContracts'>): number {
  if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(follower.multiplier) || follower.multiplier <= 0) return 0;
  // Malá tolerance proti 0.1 × 30 = 2.9999999999999996 → floor 2.
  const raw = Math.floor(quantity * follower.multiplier + 1e-9);
  return follower.maxContracts === null ? raw : Math.min(raw, follower.maxContracts);
}

/** FNV-1a 32 bit, base36 (7 znaků) — deterministický otisk pro značky followera. */
function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).padStart(7, '0').slice(-7);
}

/**
 * `clientId` followera k `clientId` leadera: jiné pro každý účet (otisk účtu + původního ID na začátku, aby se nelišil
 * jen konec, který `LocalExec` u přikoupení ořezává), nejvýš 30 znaků. Předpona `add-` (čekající přikoupení) se zachová.
 */
export function followerClientId(clientId: string, account: string): string {
  const add = clientId.startsWith('add-');
  const core = add ? clientId.slice(4) : clientId;
  const head = `${add ? 'add-' : ''}c${fingerprint(`${account}|${clientId}`)}`;
  const out = `${head}${core}`.slice(0, 30);
  if (!CLIENT_ID.test(out)) throw new Error('neplatné clientId followera');
  return out;
}

export interface TranslateInput {
  command: LocalExecCommand;
  /** Stav leadera PŘED provedením příkazu (u `move`/`cancel` musí příkaz leadera ještě být v knize). */
  leaderBefore: LocalExecState;
  follower: LocalExecState;
  config: CopierFollowerConfig;
  episode: CopierEpisodeAccount | null;
  /** Pozice, kterou leader drží PŘED příkazem (kvůli poměru u odebírání). */
  leaderNet: number;
  /** Jedinečná část pro `clientId` příkazu, který kopírka sama skládá (posun nohy → výměna čekajícího vstupu). */
  nonce: string;
  /** Vstupy, které kopírka followerovi už poslala a kniha je ještě neukazuje (strop followera, Codex 5). */
  unseenPending?: number;
}

/** Příkaz followera k příkazu leadera, nebo null (vazba není). Vrací jen PRACUJÍCÍ příkaz followera. */
export function followerOrderFor(
  input: Pick<TranslateInput, 'leaderBefore' | 'follower' | 'episode'>,
  leaderOrderId: string,
  options: { legsViaEntry?: boolean } = {},
): LocalExecOrderView | null {
  const links = new Map(input.episode?.links ?? []);
  const leaderOrder = input.leaderBefore.orders.find((order) => order.orderId === leaderOrderId);
  const leg = Boolean(leaderOrder && (leaderOrder.role === 'stop' || leaderOrder.role === 'target') && leaderOrder.entryId);
  // `legsViaEntry` (posun): noha leadera se páruje VŽDY přes svůj vstup, ne přes přímou vazbu z dřívějšího posunu —
  // ta ukazuje na jednu nohu, kdežto po dalším dílčím vyplnění má vstup followera nohou víc (critic 2. 12., P2-2/P3-2).
  const viaEntry = options.legsViaEntry === true && leg && links.has(leaderOrder!.entryId!);
  const direct = viaEntry ? undefined : links.get(leaderOrderId);
  if (direct !== undefined) return input.follower.orders.find((order) => order.orderId === direct && working(order)) ?? null;
  if (!leaderOrder || !leg) return null;
  const followerEntry = links.get(leaderOrder.entryId!);
  if (followerEntry === undefined) return null;
  const legs = input.follower.orders.filter((order) => working(order) && order.entryId === followerEntry && order.role === leaderOrder.role);
  return legs.length === 1 ? legs[0] : null;
}

/**
 * Follower vyplněný po částech (2. 12. 2026): Rithmic u serverového SL/TP (`TARGET_AND_STOP_STATIC`) zakládá pár
 * nohou ke KAŽDÉMU částečnému vyplnění, takže kopie má k jednomu vstupu víc SL/TP, kdežto leader (vyplněný naráz)
 * jednu. Posun té jediné nohy leadera = posun celé ochrany jeho vstupu → u followera se posunou VŠECHNY nohy role
 * spárovaného vstupu (a jen ty, `subset`) na stejnou cenu. Zápis nese přesný seznam noh s cenami (`expect`), takže
 * `LocalExec.move-legs` při jakékoli změně mezi překladem a zápisem nic neodešle (INV-OUTBOX-01, INV-DIVERGENCE-01).
 * Leader s víc nohami role u téhož vstupu sem nepatří (posun jedné z nich nejde poměrně převést) → null.
 */
function splitLegsMove(
  input: Pick<TranslateInput, 'leaderBefore' | 'follower' | 'episode'>,
  leaderOrder: LocalExecOrderView | undefined,
  price: number,
): CopierTranslation | null {
  if (!leaderOrder || (leaderOrder.role !== 'stop' && leaderOrder.role !== 'target') || !leaderOrder.entryId) return null;
  const followerEntry = new Map(input.episode?.links ?? []).get(leaderOrder.entryId);
  if (followerEntry === undefined) return null;
  const leaderLegs = input.leaderBefore.orders.filter((order) => working(order) && order.entryId === leaderOrder.entryId && order.role === leaderOrder.role);
  if (leaderLegs.length !== 1 || leaderLegs[0].orderId !== leaderOrder.orderId) return null;
  const legs = input.follower.orders.filter((order) => working(order) && order.entryId === followerEntry && order.role === leaderOrder.role);
  if (legs.length < 2 || netOf(input.follower, leaderOrder.symbol) === 0) return null;
  const role = leaderOrder.role === 'stop' ? 'SL' : 'TP';
  // `subset` vidí jen vyjmenované nohy: noha, která ještě nedorazila nebo vznikne dalším vyplněním zbytku vstupu, by
  // zůstala na staré ceně bez povšimnutí (critic 2. 12., P2-1). Proto jen u dovyplněného vstupu, jehož nohy role
  // potvrzené burzou kryjí celou expozici (`protected`); jinak dnešní rozpor (incident).
  if (input.follower.orders.some((order) => order.orderId === followerEntry && working(order))) return { kind: 'mismatch', reason: `vstup followera se ještě plní — ${role} na všech částech neposouvám` };
  const bracket = input.follower.brackets.find((item) => item.entryId === followerEntry);
  if (bracket?.state !== 'protected') return { kind: 'mismatch', reason: `ochrana followera nesedí s pozicí (${bracket?.state ?? 'bez záznamu'}) — ${role} neposouvám` };
  if (legs.some((leg) => leg.symbol !== leaderOrder.symbol)) return { kind: 'mismatch', reason: `${role} followera je na jiném kontraktu než leadera` };
  if (legs.some((leg) => typeof leg.price !== 'number')) return { kind: 'mismatch', reason: `u ${role} followera chybí cena — posun neodesílám` };
  return {
    kind: 'send',
    command: { op: 'move-legs', symbol: leaderOrder.symbol, role: leaderOrder.role, price, subset: true, expect: legs.map((leg) => ({ orderId: leg.orderId, price: leg.price as number })) },
  };
}

/** Noha SL/TP, kterou Rithmic ohlásil dřív než její vazbu na vstup (`bracketLegUnlinked`, critic 2. 12., P3-8). */
const UNLINKED_REASON = 'noha SL/TP followera ještě nemá vazbu na vstup — ochranu neposouvám';
function unlinkedLeg(follower: LocalExecState, symbol: string): boolean {
  return follower.orders.some((order) => working(order) && order.symbol === symbol && order.bracketLegUnlinked === true);
}

/** Přeloží příkaz leadera pro jednoho followera. */
export function translateForFollower(input: TranslateInput): CopierTranslation {
  const { command, leaderBefore, follower, config, episode, leaderNet } = input;
  // Follower mimo obchod nedostane NOVÉ riziko; správu a zavření pozice, kterou z kopie drží, dostává dál (Codex 14).
  const raises = (command.op === 'entry' && command.reduceOnly !== true) || command.op === 'replace-entry';
  if (episode?.sidelined && raises) return { kind: 'skip', reason: `mimo obchod: ${episode.sidelined}` };
  const account = config.account;
  switch (command.op) {
    case 'entry': {
      const followerNet = netOf(follower, command.symbol);
      const clientId = followerClientId(command.clientId, account);
      if (command.reduceOnly === true) {
        // Odebrání z pozice: follower se srovná na poměrnou část pozice, která leaderovi zbude (nikdy neotočí).
        if (followerNet === 0) return { kind: 'skip', reason: 'follower nemá pozici' };
        if (leaderNet !== 0 && Math.sign(followerNet) !== Math.sign(leaderNet)) return { kind: 'mismatch', reason: 'follower má pozici na opačnou stranu než leader' };
        // Follower drží víc, než odpovídá poměru k leaderovi → odebrání by bylo dorovnáním (Codex 6): nic neposlat.
        if (Math.abs(followerNet) > followerQuantity(Math.abs(leaderNet), config)) return { kind: 'mismatch', reason: `follower drží ${Math.abs(followerNet)} ks, víc než poměr k leaderovi — odebrání se nekopíruje` };
        const after = Math.max(0, Math.abs(leaderNet) - command.quantity);
        const target = followerQuantity(after, config);
        const cut = Math.abs(followerNet) - target;
        if (cut <= 0) return { kind: 'skip', reason: 'po poměru není co odebrat' };
        return { kind: 'send', command: { ...stripExpected(command), clientId, quantity: cut } };
      }
      const quantity = followerQuantity(command.quantity, config);
      if (quantity < 1) return { kind: 'skip', reason: `násobek ${config.multiplier} dává 0 ks`, ...(followerNet === 0 ? { sideline: true as const } : {}) };
      if (leaderNet !== 0 && followerNet !== 0 && Math.sign(followerNet) !== Math.sign(leaderNet)) return { kind: 'mismatch', reason: 'follower má pozici na opačnou stranu než leader' };
      // Přikoupení do obchodu, ve kterém follower není (vynechal vstup, SL dřív): žádný nový vstup uprostřed obchodu.
      if (leaderNet !== 0 && followerNet === 0 && !follower.orders.some((order) => working(order) && order.symbol === command.symbol && order.role === 'entry')) {
        return { kind: 'skip', reason: 'follower v obchodu není — přikoupení se nekopíruje', sideline: true };
      }
      let sized = quantity;
      if (config.maxContracts !== null) {
        // Strop followera i s čekajícími vstupy stejné strany (dva Limity před prvním vyplněním, Codex 5).
        const pending = follower.orders.filter((order) => working(order) && order.symbol === command.symbol && order.role === 'entry' && order.side === command.side)
          .reduce((sum, order) => sum + Math.max(0, order.quantity - order.filledQuantity), 0);
        const room = config.maxContracts - Math.abs(followerNet) - pending - (input.unseenPending ?? 0);
        if (room < 1) return { kind: 'skip', reason: `strop followera ${config.maxContracts} ks` };
        sized = Math.min(sized, room);
      }
      return { kind: 'send', command: { ...stripExpected(command), clientId, quantity: sized } };
    }
    case 'protect':
    case 'protect-pair':
      if (netOf(follower, command.symbol) === 0) return { kind: 'skip', reason: 'follower nemá pozici' };
      return { kind: 'send', command: { ...command, clientId: followerClientId(command.clientId, account) } };
    case 'replace-entry': {
      const match = followerOrderFor(input, command.orderId);
      if (!match || match.role !== 'entry') return { kind: 'skip', reason: 'follower odpovídající čekající vstup nemá' };
      return { kind: 'send', command: { ...command, clientId: followerClientId(command.clientId, account), orderId: match.orderId } };
    }
    case 'move': {
      const leaderOrder = leaderBefore.orders.find((order) => order.orderId === command.orderId);
      // Noha followera, kterou Rithmic ohlásil bez vazby na vstup (dílčí vyplnění, ≤ desítky ms): posun by ji minul.
      if (leaderOrder && unlinkedLeg(follower, leaderOrder.symbol)) return { kind: 'mismatch', reason: UNLINKED_REASON };
      const match = followerOrderFor(input, command.orderId, { legsViaEntry: true });
      // Noha vstupu followera, jehož zbytek ještě pracuje: další dílčí vyplnění založí pár ve STARÉ vzdálenosti a ten by
      // posun minul (stejně jako u víc noh v `splitLegsMove`) → rozpor místo tichého rozjetí ochrany (critic 2. 12., kolo 2).
      if (match && match.entryId !== undefined && (match.role === 'stop' || match.role === 'target') && follower.orders.some((order) => order.orderId === match.entryId && working(order))) {
        return { kind: 'mismatch', reason: `vstup followera se ještě plní — ${match.role === 'stop' ? 'SL' : 'TP'} neposouvám` };
      }
      if (match) return { kind: 'send', command: { ...command, orderId: match.orderId } };
      const split = splitLegsMove(input, leaderOrder, command.price);
      if (split) return split;
      if (leaderOrder && (leaderOrder.role === 'stop' || leaderOrder.role === 'target') && leaderOrder.entryId) {
        // Leader je vyplněný a posouvá nohu, kopie followera ještě čeká na vyplnění (nohy nemá): posune se plánovaná
        // ochrana jeho čekajícího vstupu (výměna vstupu se stejnou cenou). INV-DIVERGENCE-01, „follower čeká na kopii".
        const followerEntryId = new Map(episode?.links ?? []).get(leaderOrder.entryId);
        const pending = followerEntryId === undefined ? null : follower.orders.find((order) => order.orderId === followerEntryId && working(order) && order.role === 'entry');
        if (pending && netOf(follower, leaderOrder.symbol) === 0) {
          const key = leaderOrder.role === 'stop' ? 'stopPrice' : 'targetPrice';
          return { kind: 'send', command: { op: 'replace-entry', clientId: followerClientId(`m${input.nonce}`.slice(0, 30), account), orderId: pending.orderId, [key]: command.price } as LocalExecCommand };
        }
        if (netOf(follower, leaderOrder.symbol) !== 0) return { kind: 'mismatch', reason: `follower drží pozici a nemá ${leaderOrder.role === 'stop' ? 'SL' : 'TP'}, který leader posouvá` };
      }
      return { kind: 'skip', reason: 'follower odpovídající příkaz nemá' };
    }
    case 'cancel': {
      const match = followerOrderFor(input, command.orderId);
      if (match) return { kind: 'send', command: { ...command, orderId: match.orderId } };
      return { kind: 'skip', reason: 'follower odpovídající příkaz nemá' };
    }
    case 'move-legs': {
      if (unlinkedLeg(follower, command.symbol)) return { kind: 'mismatch', reason: UNLINKED_REASON };
      const legs = follower.orders.filter((order) => working(order) && order.symbol === command.symbol && order.role === command.role && order.price !== undefined);
      if (legs.length === 0) {
        if (netOf(follower, command.symbol) !== 0) return { kind: 'mismatch', reason: `follower drží pozici a nemá ${command.role === 'stop' ? 'SL' : 'TP'}` };
        return { kind: 'skip', reason: 'follower nemá pozici' };
      }
      return { kind: 'send', command: { ...command, expect: legs.map((leg) => ({ orderId: leg.orderId, price: leg.price as number })) } };
    }
    case 'flatten':
      if (netOf(follower, command.symbol) === 0 && !follower.orders.some((order) => working(order) && order.symbol === command.symbol)) return { kind: 'skip', reason: 'follower nemá pozici ani příkazy' };
      return { kind: 'send', command: { ...command, clientId: followerClientId(command.clientId, account) } };
    case 'reduce': {
      // Částečné zavření jedné části (vždy 1 ks): jen s násobkem 1 (jádro jiný násobek odmítne ještě u leadera, N10).
      if (netOf(follower, command.symbol) === 0) return { kind: 'skip', reason: 'follower nemá pozici' };
      if (config.multiplier !== 1) return { kind: 'mismatch', reason: 'částečné zavření s násobkem ≠ 1' };
      if (command.expectedEntryId === undefined) return { kind: 'mismatch', reason: 'leader nezavírá konkrétní část' };
      const entryId = new Map(episode?.links ?? []).get(command.expectedEntryId);
      if (entryId === undefined) return { kind: 'mismatch', reason: 'follower odpovídající část pozice nemá' };
      const { expectedQuantity: _quantity, expectedPosition: _position, ...rest } = command;
      return { kind: 'send', command: { ...rest, clientId: followerClientId(command.clientId, account), expectedEntryId: entryId } };
    }
    case 'ack':
      return { kind: 'skip', reason: 'potvrzení incidentu se nekopíruje' };
    default:
      return { kind: 'skip', reason: 'neznámý příkaz' };
  }
}

/** Zobrazená pozice leadera nemá pro followera smysl (jiné množství a čísla) — kontrolu pozice dělá jádro. */
function stripExpected<T extends { expectedPosition?: string }>(command: T): T {
  const { expectedPosition: _drop, ...rest } = command;
  return rest as T;
}

/** Čísla příkazů, která vrátil `LocalExec` (vstup, ochrana, pár), v pořadí role. */
export function resultOrderIds(result: unknown): { orderId?: string; stopOrderId?: string; targetOrderId?: string; replaced?: string } {
  const value = (result ?? {}) as Record<string, unknown>;
  const pick = (key: string) => (typeof value[key] === 'string' ? value[key] as string : undefined);
  return {
    ...(pick('orderId') ? { orderId: pick('orderId') } : {}),
    ...(pick('stopOrderId') ? { stopOrderId: pick('stopOrderId') } : {}),
    ...(pick('targetOrderId') ? { targetOrderId: pick('targetOrderId') } : {}),
    ...(pick('replaced') ? { replaced: pick('replaced') } : {}),
  };
}
