/**
 * Jádro kopírky pro Rithmic (návrh docs/reviews/rithmic-copier-design-20261129.md, invarianty docs/COPIER_INVARIANTS.md).
 *
 * Kopíruje PŘÍKAZY z appky, ne události brokera: příkaz pro leadera provede jeho `LocalExec` hned, a teprve podle
 * výsledku leadera dostanou followeři přeložený příkaz přes svůj vlastní `LocalExec` na stejném přihlášení (rozeslání
 * followerům jde jednou frontou v pořadí příkazů). Nezávisle na tom hlídač čte knihy všech účtů skupiny a při rozporu
 * kopírku vypne — nikdy nic nedorovnává obchodem.
 *
 * Zásady (každá má svůj INV):
 *  - start = VYPNUTO; zapnutí žije jen v paměti, projde jen přes všechny brány naráz a je vázané na spojení (epocha
 *    cesty) každého účtu skupiny (INV-DEFAULT-01, INV-ARM-01, INV-RECON-01);
 *  - zápis followerovi se zapíše do trvalé knihy PŘED odesláním; nejistý výsledek (i nejisté zavření) se nikdy
 *    neopakuje, je to incident s vlastním záznamem; potvrzení incidentu smaže jen jeho zápisy (INV-OUTBOX-01/02,
 *    INV-DEFAULT-03);
 *  - generace se zachytí při PŘIJETÍ příkazu; každá brzda (vypnutí, kill, zavření, zrušení), změna konfigurace a
 *    výpadek ji zvednou; `LocalExec` followera se ptá (`writeProblem`) TĚSNĚ před zápisem nového rizika
 *    (INV-FRESH-01, INV-ARM-03); kopie, která přesto doletěla po brzdě, se zruší, jakmile ji kniha uvidí;
 *  - vypnutí neruší existující kopii: followeři dál dostávají jen správu a snížení rizika své kopie, čekající kopie
 *    vstupů se zruší (INV-BRAKE-01, INV-MODE-01); kill neposílá nic kromě rušení čekajících kopií a ručního zavření;
 *  - kopie followera se sama zavře jen s DŮKAZEM původu (všechna vyplnění otevřeného obchodu z kopírky, žádná cizí
 *    aktivita, žádný nejistý zápis, ne po restartu); jinak jen incident (INV-DEFAULT-02, INV-BRAKE-01);
 *  - rozpor (cizí příkaz, pozice nad kopií, opačná strana, chybějící noha) = incident + vypnutí (INV-DIVERGENCE-01).
 */
import type { LocalExecCommand, LocalExecOrderView, LocalExecResult, LocalExecState } from '../localExec';
import {
  followerClientId,
  followerQuantity,
  netOf,
  resultOrderIds,
  translateForFollower,
  type CopierEpisodeAccount,
  type CopierFollowerConfig,
  type CopierTranslation,
} from './copierTranslate';

export type { CopierFollowerConfig } from './copierTranslate';

export interface CopierGroupConfig {
  id: string;
  name: string;
  /** Účet leadera (text Rithmicu). Musí to být účet, který služba obchoduje z grafu. */
  leader: string;
  followers: CopierFollowerConfig[];
}

export interface CopierIncident { id: string; kind: string; message: string; at: number }

export interface CopierLedgerEntry {
  id: string;
  account: string;
  op: string;
  /** `resolved` = neznámý výsledek, který obsluha po kontrole u brokera potvrdila (ne „prokazatelně neodešlo“). */
  state: 'sent' | 'ok' | 'refused' | 'unknown' | 'resolved';
  at: number;
  detail?: string;
  /** Incident, pod kterým se neznámý výsledek hlásí (potvrzení incidentu vyřeší jen své zápisy). */
  incidentId?: string;
}

export interface CopierEpisode {
  groupId: string;
  symbol: string;
  openedAt: number;
  /** Epizoda načtená z disku po restartu: nerozesílá se a pozice se samy nezavírají (jen rušení čekajících kopií). */
  restored?: true;
  /** Konec obchodního dne zapnutí, se kterým epizoda vznikla — povinnost zavřít kopie přežije vypnutí i výpadek. */
  closeBy?: number;
  /** Vstupy leadera, které se zrušily (i když vazba na kopii ještě nevznikla) — pozdě vzniklou kopii zrušit. */
  leaderCanceled?: string[];
  accounts: Record<string, CopierEpisodeAccount>;
}

export interface CopierDurable {
  version: 1;
  groups: CopierGroupConfig[];
  /** Fronta incidentů: první se ukazuje a potvrzuje; další čekají (žádný se neztratí). */
  incidents: CopierIncident[];
  dayLockUntil: number | null;
  ledger: CopierLedgerEntry[];
  episode: CopierEpisode | null;
  /** Revize konfigurace skupin (změna ze zastaralé kopie v appce se odmítne). */
  configRevision?: number;
}

export interface CopierStore {
  /** null = soubor ještě neexistuje. Poškozený soubor = výjimka (nic se nehádá). */
  load(): CopierDurable | null;
  /** Atomické trvalé uložení; výjimka = neuloženo (pak se nic neodešle). */
  save(state: CopierDurable): void;
}

/** Jeden účet přihlášení tak, jak ho kopírka potřebuje (služba ho skládá z `LocalExec` + adaptéru). */
/**
 * `route` (§27 bod 7): komu zápis patří — `leader` (příkaz leadera přes kopírku), `copy` (kopie followerovi), `solo`
 * (samostatný příkaz služby mimo kopírku). Kopírka ho nastavuje SAMA; od klienta převezme jen `stillAllowed`.
 */
export type CopierRoute = 'leader' | 'copy' | 'solo';
export interface CopierExecContext { stillAllowed?: () => string | null; route?: CopierRoute }
const leaderContext = (context?: CopierExecContext): CopierExecContext => ({ ...(context?.stillAllowed ? { stillAllowed: context.stillAllowed } : {}), route: 'leader' });

export interface CopierAccountPort {
  readonly account: string;
  /** `context` jen u leadera (kontrola klienta těsně před zápisem, třeba odvolané zařízení). */
  execute(command: LocalExecCommand, context?: CopierExecContext): Promise<LocalExecResult>;
  state(): LocalExecState;
  /** Pozice z potvrzených vyplnění adaptéru; null = neznámá (fail-closed). */
  executionNet(symbol: string): number | null;
  hasPendingWrites(symbol: string): boolean;
  /** Přihlášení účet vidí (jinak `unverifiable`). */
  available(): boolean;
  /** Číslo účtu v adaptéru (kontrola, že dva porty nemíří na jeden účet); null = nevidí. */
  accountId?(): number | null;
  /** Epocha cesty účtu (mění se s každým výpadkem/obnovou spojení); null = neznámá. */
  routeEpoch?(): number | null;
  /** Čísla noh ochrany vlastních vstupů podle adaptéru (i noha, jejíž roli kniha ještě nezná). */
  ownLegIds?(): ReadonlySet<string>;
}

export interface RithmicCopierOptions {
  store: CopierStore;
  /** Port účtu podle jména; null = služba takový účet nemá. */
  port: (account: string) => CopierAccountPort | null;
  /**
   * Výchozí účet služby (graf po startu, staré klienty). Od §26/§27 (1. 12. 2026) leader skupiny může být KTERÝKOLI
   * obchodovatelný účet — výchozí účet slouží jen jako záloha pro zobrazení skupiny.
   */
  chartAccount: string;
  /**
   * Proč účet právě nejde zařadit do zapnutí (samostatný příkaz na cestě apod., §26 bod 6) — null = nic. Volá se pro
   * leadera i followery v branách ARM.
   */
  accountBusy?: (account: string) => string | null;
  /**
   * Leader skupiny smí být kterýkoli účet (stálá služba se všemi účty přihlášení, §27). Bez toho (dosavadní instalace
   * s jedním účtem grafu) musí být leader účet grafu — jinak by Zavřít z grafu narazilo na rozesílání cizí skupiny.
   */
  anyLeader?: boolean;
  /** Všechny účty, které služba umí obchodovat (graf + followeři) — pro výběr do skupin. */
  accountNames?: () => readonly string[];
  /** Kontrakty, na kterých služba obchoduje (kontrola flat při zapnutí; služba může kontrakt určit až po startu). */
  symbols: () => readonly string[];
  /** Souhlas se skutečným obchodováním pro účet; null = platí (na testovacím systému vždy null). */
  consentProblem: (account: string) => string | null;
  /** Režim služby nedovoluje nové vstupy (jen čtení, jen zavírání, restart) → důvod; jinak null. */
  tradingProblem: () => string | null;
  /**
   * Generace nouzového zastavení (stálá služba). Zapnutí ji zachytí; JAKÁKOLI změna (i zapnutí a hned vypnutí, které
   * hlídač nestihl vidět) kopírku vypne — po „Povolit obchod“ se kopírování samo neobnoví (critic 1. 12., nález 3a).
   */
  safetyEpoch?: () => number | null;
  /** Kdy zapnutí samo vyprší (před denní pauzou CME a koncem session; služba počítá v America/Chicago s DST). */
  armExpiresAt: (now: number) => number;
  /** Konec obchodní session (zámek dne). */
  sessionEndAt: (now: number) => number;
  now?: () => number;
  /** Jak dlouho musí být leader stabilně venku, než se zavře kopie followera (výchozí 1,5 s). */
  leaderFlatGraceMs?: number;
  /** Jak dlouho musí rozpor nebo „follower venku" vydržet, než se z něj něco vyvodí (výchozí 3 s). */
  settleMs?: number;
  /** Za jak dlouho po zavření kopie musí být follower flat, jinak incident (výchozí 6 s). */
  closeConfirmMs?: number;
  log?: (line: string) => void;
  onChange?: () => void;
  /** Zapnutá kopírka se právě vypnula (jakýkoli důvod). Jen oznámení — nesmí nic shodit ani zdržet. */
  onDisarm?: (reason: string) => void;
}

export type CopierMode = 'off' | 'armed' | 'manage' | 'kill';

export interface CopierAccountStatus {
  account: string;
  /** `free` = účet služby, který není v žádné skupině. */
  role: 'leader' | 'follower' | 'free';
  /** Skupina, do které účet patří (null = volný). */
  groupId: string | null;
  multiplier: number | null;
  maxContracts: number | null;
  enabled: boolean;
  available: boolean;
  connected: boolean;
  blocked: string | null;
  consent: string | null;
  position: Array<{ symbol: string; netQuantity: number; averagePrice?: number }>;
  orders: Array<Pick<LocalExecOrderView, 'orderId' | 'symbol' | 'side' | 'quantity' | 'filledQuantity' | 'role' | 'price'>>;
  episode: { sentOpen: number; sidelined: string | null; foreign: string | null; closing: boolean } | null;
}

export interface CopierStatus {
  /** Start procesu + pořadí: appka řadí stavy podle obou (INV-FRESH-02). */
  startedAt: number;
  seq: number;
  at: number;
  mode: CopierMode;
  armedGroupId: string | null;
  armedUntil: number | null;
  generation: number;
  /** Incident, který se právě ukazuje a potvrzuje (první ve frontě). */
  incident: CopierIncident | null;
  /** Kolik incidentů čeká celkem (včetně ukázaného). */
  incidentCount: number;
  configRevision: number;
  unknownWrites: number;
  dayLockUntil: number | null;
  groups: CopierGroupConfig[];
  chartAccount: string;
  episode: { groupId: string; symbol: string; openedAt: number; restored: boolean } | null;
  accounts: CopierAccountStatus[];
  lastFanout: CopierFanoutSummary | null;
  lastDisarm: { reason: string; at: number } | null;
}

export interface CopierFanoutSummary {
  op: string;
  at: number;
  leaderMs: number;
  results: Array<{ account: string; outcome: 'ok' | 'skip' | 'refused' | 'unknown' | 'mismatch'; detail?: string; ms?: number }>;
}

export type CopierArmResult = { ok: true } | { ok: false; blockers: string[] };

type SendOutcome = { outcome: 'ok' | 'refused' | 'unknown'; detail?: string; ids?: ReturnType<typeof resultOrderIds>; ledgerId?: string; brokerRejected?: true };

const TERMINAL: ReadonlySet<string> = new Set(['filled', 'canceled', 'rejected']);
const LEDGER_KEEP = 200;
/** Příkazy, které ve správě kopie (vypnuto s otevřenou kopií) followeři dostávají dál. */
const MANAGE_OPS: ReadonlySet<string> = new Set(['move', 'move-legs', 'protect', 'protect-pair', 'reduce', 'cancel', 'flatten', 'entry', 'replace-entry']);
/** Brzdy: leader i followeři najednou, mimo frontu, zvednou generaci (rozpracované rozeslání nového rizika neodejde). */
const BRAKE_OPS: ReadonlySet<string> = new Set(['flatten', 'cancel']);
const GROUP_ID = /^[A-Za-z0-9_-]{1,40}$/;
/** Jak dlouho po vlastním zavření se Market bez značky PROTI pozici bere jako vlastní zavírací příkaz
 *  (RequestExitPosition nese jen účet a kontrakt, ne značku — stejné okno jako `LocalExec.exitReasonOf`). */
const OWN_EXIT_WINDOW_MS = 15_000;
/** Lhůta pro vlastní zavírací Market, který na už flat účtu ještě pracuje a nic z něj zatím nehlásí vyplnění. */
const EXIT_FLAT_GRACE_MS = 1_000;
/**
 * Serverová noha bracketu bez vazby na vstup (`bracketLegUnlinked`): Rithmic ji po (dílčím) vyplnění vlastního vstupu
 * ohlásí nejdřív bez `originalBasketId`, vazba přijde další zprávou (2. 12. 2026: 74 noh, nejvýš 28 ms; falešný
 * `leader-foreign-order`). Kopírka jí dá na spárování tuto lhůtu — jen s doloženým kontextem (`legCandidate`).
 */
const LEG_LINK_GRACE_MS = 1_000;
/** Vyplnění vlastního vstupu, po kterém se noha bez vazby smí čekat (čas vyplnění vs. hodiny Macu, rezerva). */
const LEG_FILL_CONTEXT_MS = 10_000;
/** Jak dlouho držet požadavek na zrušení kopie, kterou kniha followera ještě neukázala (pozdní ACK). */
const CANCEL_WANTED_MS = 60_000;

const working = (order: LocalExecOrderView): boolean => !TERMINAL.has(order.status);
/** Značky, které dávají jen příkazy z AlphaTrade (`LocalExec`, kopírka): přesné předpony. */
const ownTag = (tag: string | undefined): boolean => typeof tag === 'string' && /^(ui-|uiprot-|uiflat-)/.test(tag);
const raisesRisk = (command: LocalExecCommand): boolean => (command.op === 'entry' && command.reduceOnly !== true) || command.op === 'replace-entry';

function emptyDurable(): CopierDurable {
  return { version: 1, groups: [], incidents: [], dayLockUntil: null, ledger: [], episode: null };
}

/** Kontrola konfigurace skupin; vrací důvod chyby nebo null. */
export function copierGroupsProblem(groups: unknown): string | null {
  if (!Array.isArray(groups) || groups.length > 20) return 'skupiny musí být seznam (nejvýš 20)';
  const ids = new Set<string>();
  const used = new Set<string>();
  for (const raw of groups) {
    const group = raw as Partial<CopierGroupConfig>;
    if (!group || typeof group !== 'object') return 'skupina není objekt';
    if (typeof group.id !== 'string' || !GROUP_ID.test(group.id)) return 'skupina má neplatné id';
    if (ids.has(group.id)) return `skupina ${group.id} je tam dvakrát`;
    ids.add(group.id);
    if (typeof group.name !== 'string' || group.name.trim() === '' || group.name.length > 40) return 'skupina má neplatný název';
    if (typeof group.leader !== 'string' || group.leader === '' || group.leader.length > 120) return 'skupina nemá leadera';
    if (!Array.isArray(group.followers) || group.followers.length > 30) return 'followeři musí být seznam (nejvýš 30)';
    for (const account of [group.leader, ...group.followers.map((follower) => (follower as CopierFollowerConfig | undefined)?.account)]) {
      if (typeof account !== 'string' || account === '' || account.length > 120) return 'účet followera je neplatný';
      if (used.has(account)) return `účet ${account} je ve dvou skupinách (nebo dvakrát v jedné)`;
      used.add(account);
    }
    for (const follower of group.followers as CopierFollowerConfig[]) {
      if (typeof follower.multiplier !== 'number' || !Number.isFinite(follower.multiplier) || follower.multiplier <= 0 || follower.multiplier > 50) return `násobek followera ${follower.account} musí být mezi 0 a 50`;
      if (follower.maxContracts !== null && (!Number.isSafeInteger(follower.maxContracts) || follower.maxContracts < 1 || follower.maxContracts > 1000)) return `strop followera ${follower.account} je neplatný`;
      if (typeof follower.enabled !== 'boolean') return `follower ${follower.account} nemá zapnuto/vypnuto`;
    }
  }
  return null;
}

function cloneGroups(groups: CopierGroupConfig[]): CopierGroupConfig[] {
  return groups.map((group) => ({ id: group.id, name: group.name.trim(), leader: group.leader, followers: group.followers.map((follower) => ({ account: follower.account, multiplier: follower.multiplier, maxContracts: follower.maxContracts, enabled: follower.enabled })) }));
}

export class RithmicCopier {
  private durable: CopierDurable;
  private armed: { groupId: string; until: number; at: number; epochs: Map<string, number | null>; safety: number | null } | null = null;
  private killed = false;
  private generation = 0;
  private seq = 0;
  private readonly startedAt: number;
  private tail: Promise<unknown> = Promise.resolve();
  /** Kolik příkazů (leader + rozeslání) právě běží; hlídač mezitím nevyvozuje nic z mezistavů. */
  private running = 0;
  private lastOpEndAt = 0;
  private readonly now: () => number;
  private lastFanout: CopierFanoutSummary | null = null;
  private lastDisarm: { reason: string; at: number } | null = null;
  /** Povolení zápisu nového rizika followerovi: generace, se kterou byl příkaz PŘIJAT (pro `writeProblem`). */
  private readonly permits = new Map<string, number>();
  private readonly inFlight = new Map<string, number>();
  private readonly lastSendAt = new Map<string, number>();
  /** Poslední vlastní zavření účtu: kdy, kontrakt a zavírací strana/množství (okno pro zavírací Market bez značky). */
  private readonly exitWindow = new Map<string, { at: number; symbol: string; side: 'Buy' | 'Sell'; quantity: number }>();
  /** Kdy byl vlastní zavírací Market poprvé vidět jako pracující na už flat účtu (`účet:příkaz`). */
  private readonly exitFlatSeen = new Map<string, number>();
  private leaderDoneSince: number | null = null;
  /** Rozpor nebo „follower venku" pozorovaný od (stabilita před závěrem). */
  private readonly suspectSince = new Map<string, number>();
  /** Nohy bracketu, které čekají na vazbu na vstup (klíč `účet:číslo`): od kdy. Jen v paměti — po restartu znovu. */
  private readonly legCandidates = new Map<string, { account: string; orderId: string; side: string; quantity: number; symbol: string; since: number; flagged?: true }>();
  /** Followeři, kterým kopírka v epizodě poslala zavření: kdy. */
  private readonly closing = new Map<string, number>();
  /** Zavření, které prokazatelně neodešlo: další pokus nejdřív v tomto čase (žádná okamžitá smyčka — Codex). */
  private readonly closeRetryAt = new Map<string, number>();
  /** Rušení čekajících kopií, která právě letí (čísla příkazů). */
  private readonly cancelling = new Set<string>();
  /** Incidenty, které už v této epizodě padly (jednorázové hlášení stavu, ne opakování). */
  private readonly reported = new Set<string>();
  /** Očekávané ceny pracujících příkazů leadera (změna mimo appku = incident). */
  private leaderPrices = new Map<string, number | undefined>();
  /** Po posunu z appky smí kniha ještě chvíli ukazovat PŮVODNÍ cenu (zpráva od brokera dorazí později). */
  private readonly leaderPriceLag = new Map<string, { old: number | undefined; until: number }>();
  private evaluating = false;
  /** Obnovenou kopii ruší kopírka (služba startovala bez incidentu z minula — instance ji samy nezruší). */
  private restoredCancelOwner = false;
  private counter = 0;
  /** Vstupy poslané followerům, které kniha ještě neukázala (mezi ACK a zprávou do knihy — Codex 5, 7, 8). */
  private readonly unseen = new Map<string, Array<{ orderId: string; quantity: number; side: 'Buy' | 'Sell'; symbol: string; at: number }>>();
  /** Konec dne: kopie followerů se mají zavřít (i ta, která se vyplní o okamžik později — Codex). */
  private expiryPending = false;
  /** Kdy se naposledy zavíral kontrakt na účtu (`účet|kontrakt`): správa starší než zavření TOHO účtu mu neodejde. */
  private readonly flattenedAt = new Map<string, number>();

  constructor(private readonly options: RithmicCopierOptions) {
    this.now = options.now ?? (() => Date.now());
    this.startedAt = this.now();
    const loaded = options.store.load();
    this.durable = loaded ? sanitizeDurable(loaded) : emptyDurable();
    // Restart: zápis, který byl na cestě, má neznámý výsledek → incident (nic se neopakuje).
    const interrupted = this.durable.ledger.filter((entry) => entry.state === 'sent');
    // Každý přerušený zápis má vlastní incident (potvrzení jednoho nevyřeší jiný — Codex).
    for (const entry of interrupted) {
      const incident = this.pushIncident('restart-unknown-write', `služba skončila uprostřed zápisu kopírky (${entry.op} → ${entry.account}) — ověř účet u brokera a potvrď`);
      entry.state = 'unknown';
      entry.incidentId = incident.id;
    }
    if (this.durable.episode) {
      this.durable.episode.restored = true;
      this.pushIncident('restart-open-copy', `služba se spustila s rozpracovanou kopií na ${this.durable.episode.symbol} — kopírka už nerozesílá ani sama nezavírá; zkontroluj účty skupiny, zavři je ručně a potvrď`);
    }
    if (interrupted.length > 0 || this.durable.episode) this.persist();
  }

  // ── Stav ────────────────────────────────────────────────────────────────────────────────────────────────────────

  mode(): CopierMode {
    if (this.killed) return 'kill';
    if (this.armed) return 'armed';
    if (this.durable.episode) return 'manage';
    return 'off';
  }

  /** Smí se služba restartovat (údržba)? Jen úplně v klidu: vypnuto, bez kopie, bez nejistých zápisů a incidentů. */
  /**
   * Služba startovala bez incidentu z minulého běhu, ale s obnovenou kopií: čekající kopie vstupů ruší kopírka (jinak by
   * je nerušil nikdo — critic 1. 12., 2. kolo, nález 3). Zruší je hlídač, jakmile je kniha followera ukáže.
   */
  ownRestoredCancels(): void {
    if (!this.durable.episode?.restored) return;
    this.restoredCancelOwner = true;
    this.restoredSweepPending = true;
  }
  private restoredSweepPending = false;

  /**
   * Riziko při konci běhu (posouzení `stop()`): rozpracovaná kopie, zápis na cestě, nejistý zápis. Zapnutí samo o sobě
   * riziko není (po restartu kopírka startuje vypnutá), nepotvrzený incident je trvalý v souboru kopírky.
   */
  exposureProblem(): string | null {
    if (this.durable.episode) return 'kopírka má rozpracovanou kopii';
    if (this.running > 0 || this.inFlight.size > 0) return 'kopírka právě zapisuje';
    if (this.durable.ledger.some((entry) => entry.state === 'unknown' || entry.state === 'sent')) return 'kopírka má nejistý zápis';
    return null;
  }

  restartProblem(): string | null {
    if (this.armed) return 'kopírka je zapnutá';
    if (this.durable.episode) return 'kopírka má rozpracovanou kopii';
    if (this.running > 0 || this.inFlight.size > 0) return 'kopírka právě zapisuje';
    if (this.durable.ledger.some((entry) => entry.state === 'unknown' || entry.state === 'sent')) return 'kopírka má nejistý zápis';
    if (this.durable.incidents.length > 0) return 'kopírka má nepotvrzený incident';
    return null;
  }

  status(): CopierStatus {
    const group = this.statusGroup();
    const accounts: CopierAccountStatus[] = [];
    const describe = (account: string, role: 'leader' | 'follower' | 'free', follower: CopierFollowerConfig | null, groupId: string | null) => {
      const port = this.options.port(account);
      const state = port?.available() ? safeState(port) : null;
      const episode = this.durable.episode?.accounts[account] ?? null;
      accounts.push({
        account, role, groupId, multiplier: follower?.multiplier ?? null, maxContracts: follower?.maxContracts ?? null, enabled: follower?.enabled ?? true,
        available: port?.available() === true, connected: state?.connected === true && !state.halted, blocked: state?.blocked ?? null,
        consent: this.options.consentProblem(account),
        position: state?.positions.filter((position) => position.netQuantity !== 0) ?? [],
        orders: (state?.orders ?? []).filter(working).slice(0, 50).map((order) => ({ orderId: order.orderId, symbol: order.symbol, side: order.side, quantity: order.quantity, filledQuantity: order.filledQuantity, role: order.role, ...(order.price !== undefined ? { price: order.price } : {}) })),
        episode: episode ? { sentOpen: episode.sentOpen, sidelined: episode.sidelined, foreign: episode.foreign ?? null, closing: this.closing.has(account) } : null,
      });
    };
    // Všechny skupiny (obrazovka má záložky) a volné účty služby; účet jen jednou.
    const seen = new Set<string>();
    const ordered = group ? [group, ...this.durable.groups.filter((item) => item !== group)] : this.durable.groups;
    for (const item of ordered) {
      if (!seen.has(item.leader)) { seen.add(item.leader); describe(item.leader, 'leader', null, item.id); }
      for (const follower of item.followers) if (!seen.has(follower.account)) { seen.add(follower.account); describe(follower.account, 'follower', follower, item.id); }
    }
    for (const account of this.options.accountNames?.() ?? []) if (!seen.has(account)) { seen.add(account); describe(account, 'free', null, null); }
    const episode = this.durable.episode;
    return {
      startedAt: this.startedAt, seq: this.seq, at: this.now(), mode: this.mode(), armedGroupId: this.armed?.groupId ?? null, armedUntil: this.armed?.until ?? null,
      generation: this.generation, incident: this.durable.incidents[0] ?? null, incidentCount: this.durable.incidents.length, configRevision: this.durable.configRevision ?? 0,
      unknownWrites: this.durable.ledger.filter((entry) => entry.state === 'unknown').length,
      dayLockUntil: this.durable.dayLockUntil !== null && this.durable.dayLockUntil > this.now() ? this.durable.dayLockUntil : null,
      groups: cloneGroups(this.durable.groups),
      chartAccount: this.options.chartAccount,
      episode: episode ? { groupId: episode.groupId, symbol: episode.symbol, openedAt: episode.openedAt, restored: episode.restored === true } : null,
      accounts, lastFanout: this.lastFanout, lastDisarm: this.lastDisarm,
    };
  }

  /**
   * JEN pro záznam obchodů do deníku (7. 12. 2026): leader skupiny, která má na kontraktu běžící kopii a do které
   * účet patří (leader vrací sám sebe); jinak null. Čisté čtení — nic nemění, nic neautorizuje (INV-UI-01).
   */
  episodeLeaderOf(account: string, symbol: string): string | null {
    const episode = this.durable.episode;
    if (!episode || episode.symbol !== symbol) return null;
    const group = this.durable.groups.find((item) => item.id === episode.groupId);
    if (!group) return null;
    return group.leader === account || group.followers.some((follower) => follower.account === account) ? group.leader : null;
  }

  /** Skupina pro stav: zapnutá, jinak ta s kopií, jinak skupina s leaderem grafu. */
  private statusGroup(): CopierGroupConfig | null {
    const id = this.armed?.groupId ?? this.durable.episode?.groupId;
    if (id) return this.durable.groups.find((group) => group.id === id) ?? null;
    return this.durable.groups.find((group) => group.leader === this.options.chartAccount) ?? null;
  }

  /**
   * `LocalExec` followera se ptá TĚSNĚ před zápisem nového rizika: null = smí. Povolení dává jen rozeslání za zapnuté
   * kopírky a platí jen pro generaci, se kterou byl příkaz PŘIJAT — každá brzda ho tím zneplatní (N5, Codex 3).
   */
  writeProblem(account: string): string | null {
    if (this.killed) return 'kopírka: kill switch';
    if (!this.armed) return 'kopírka je vypnutá';
    if (this.safetyNow() !== this.armed.safety) return 'kopírka: nouzové zastavení se od zapnutí změnilo — kopie neodešla';
    if (this.now() >= this.armed.until) return 'kopírka: obchodní den skončil';
    const permit = this.permits.get(account);
    if (permit === undefined) return 'kopírka: zápis nového rizika bez rozeslání';
    if (permit !== this.generation) return 'kopírka: mezitím přišla brzda nebo změna — kopie neodešla';
    return null;
  }

  /** Leader skupiny, do které se teď rozesílá (zapnutá, nebo rozpracovaná neobnovená kopie); null = nikdo (§27 bod 2). */
  fanoutLeader(): { account: string; groupId: string } | null {
    const group = this.fanoutGroup();
    return group ? { account: group.leader, groupId: group.id } : null;
  }

  /** Skupina, do které účet patří (leader nebo follower) — pro přesměrování brzdy. */
  private groupOf(account: string): string | null {
    return this.durable.groups.find((group) => group.leader === account || group.followers.some((follower) => follower.account === account))?.id ?? null;
  }

  /**
   * Smí leader rozesílané skupiny zapsat nové riziko? Kill switch = ne na účtech skupin (§27 bod 6, critic P2-1);
   * jen se všemi účty přihlášení (dosavadní instalace: kill leadera neblokuje).
   */
  leaderProblem(account: string): string | null {
    if (!this.options.anyLeader || !this.killed) return null;
    return this.groupOf(account) ? 'kopírka: kill switch — nové riziko na účtech skupin stojí do restartu služby' : null;
  }

  /**
   * Účet, jehož obchod kopírka řídí nebo na něj zapisuje. `copy` = zapnutý follower zapnuté skupiny nebo účet s kopií
   * v epizodě (i obnovené): jeho kopie (rušení, zavírání, SL/TP) má jediného vlastníka — kopírku. `pending` = jen zápis
   * kopírky na cestě, neviděná kopie nebo nejistý zápis (bez kopie v epizodě, třeba leader po zavření skupiny): nové riziko
   * ne, správa a snížení rizika ano (critic 3. kolo, P2-A). Rozhoduje i vlastníka rušení při zastavení (§26 bod 7).
   */
  managedAccount(account: string): { groupId: string | null; reason: string; kind: 'copy' | 'pending' } | null {
    const armed = this.armed ? this.durable.groups.find((group) => group.id === this.armed!.groupId) ?? null : null;
    if (armed && armed.followers.some((follower) => follower.account === account && follower.enabled)) return { groupId: armed.id, reason: `účet je follower zapnuté skupiny ${armed.name}`, kind: 'copy' };
    const episode = this.durable.episode;
    if (episode && episode.accounts[account] !== undefined) return { groupId: episode.groupId, reason: 'účet má kopii, kterou kopírka ještě spravuje', kind: 'copy' };
    if ((this.inFlight.get(account) ?? 0) > 0 || (this.unseen.get(account) ?? []).length > 0) return { groupId: episode?.groupId ?? armed?.id ?? this.groupOf(account), reason: 'kopírka účtu právě zapisuje', kind: 'pending' };
    if (this.durable.ledger.some((entry) => entry.account === account && (entry.state === 'unknown' || entry.state === 'sent'))) return { groupId: this.groupOf(account), reason: 'zápis kopírky na účet má neznámý výsledek — ověř u brokera a potvrď incident', kind: 'pending' };
    return null;
  }

  /**
   * Smí na účet jít SAMOSTATNÝ příkaz (nové riziko) z appky? (§26 bod 5, §27 bod 6.) Kill switch zastaví nové riziko na
   * účtech, které jsou v nějaké skupině; účet řízený kopírkou nejde; leader rozesílané skupiny jde jen přes `executeLeader`.
   */
  soloProblem(account: string): string | null {
    if (this.killed && this.durable.groups.some((group) => group.leader === account || group.followers.some((follower) => follower.account === account))) return 'kopírka: kill switch — nové riziko na účtech skupin stojí do restartu služby';
    const fanout = this.fanoutGroup();
    if (fanout && fanout.leader === account) return 'účet je leader skupiny, kterou kopírka řídí — příkaz jde přes kopírku';
    return this.managedAccount(account)?.reason ?? null;
  }

  // ── Brzdy (nikdy nečekají ve frontě) ────────────────────────────────────────────────────────────────────────────

  disarm(reason: string): void {
    const was = this.armed !== null;
    this.armed = null;
    this.generation += 1;
    this.lastDisarm = { reason, at: this.now() };
    if (was) this.log(`VYPNUTO: ${reason}`);
    if (was) { try { this.options.onDisarm?.(reason); } catch { /* jen oznámení */ } }
    // Čekající kopie vstupů followerů se zruší (by se jinak vyplnily bez kopírky, N14) — hlídač je zruší, jakmile je
    // kniha followera ukáže (i kopii, jejíž potvrzení ještě nedorazilo). Pozice a ochrany zůstávají.
    this.wantCancelPendingCopies();
    this.changed();
    void this.evaluate();
  }

  /** Jednosměrný až do restartu služby. */
  kill(reason = 'kill switch'): void {
    this.killed = true;
    this.disarm(reason);
  }

  /** Zámek do konce session: vypne hned, zapnout půjde až po konci session (INV-BRAKE-04). Nic nezavírá. */
  lockDay(): { ok: boolean; error?: string } {
    const until = this.options.sessionEndAt(this.now());
    this.durable.dayLockUntil = Math.max(this.durable.dayLockUntil ?? 0, until);
    this.disarm('zámek dne');
    if (!this.persistSafe()) return { ok: false, error: 'zámek dne nejde uložit na disk (kopírka je vypnutá)' };
    return { ok: true };
  }

  // ── Zapnutí ─────────────────────────────────────────────────────────────────────────────────────────────────────

  armBlockers(groupId: string): string[] {
    const blockers: string[] = [];
    const now = this.now();
    if (this.killed) blockers.push('kill switch je aktivní — zapnout jde až po restartu služby');
    const trading = this.options.tradingProblem();
    if (trading) blockers.push(trading);
    if (this.running > 0 || this.inFlight.size > 0) blockers.push('kopírka ještě rozesílá předchozí příkaz — zkus to za chvíli');
    for (const incident of this.durable.incidents.slice(0, 3)) blockers.push(`incident čeká na potvrzení na Macu: ${incident.message}`);
    const unknown = this.durable.ledger.filter((entry) => entry.state === 'unknown').length;
    if (unknown > 0) blockers.push(`${unknown} zápis(ů) kopírky má neznámý výsledek — ověř u brokera a potvrď incident`);
    if (this.durable.dayLockUntil !== null && this.durable.dayLockUntil > now) blockers.push('den je zamčený do konce session');
    if (now >= this.options.armExpiresAt(now) - 60_000) blockers.push('obchodní den končí — zapnout jde až v nové session');
    const group = this.durable.groups.find((item) => item.id === groupId);
    if (!group) { blockers.push('skupina neexistuje'); return blockers; }
    // Leader = kterýkoli obchodovatelný účet (§27 bod 2) jen se všemi účty přihlášení; jinak účet grafu (critic P1-1).
    if (!this.options.anyLeader && group.leader !== this.options.chartAccount) blockers.push(`leader skupiny (${group.leader}) není účet obchodovaný z grafu (${this.options.chartAccount})`);
    const followers = group.followers.filter((follower) => follower.enabled);
    if (followers.length === 0) blockers.push('skupina nemá žádného zapnutého followera');
    const ids = new Map<number, string>();
    for (const account of [group.leader, ...followers.map((follower) => follower.account)]) {
      const port = this.options.port(account);
      if (!port || !port.available()) { blockers.push(`${account}: přihlášení účet nevidí (neověřitelný) — vypni ho ve skupině`); continue; }
      const id = port.accountId?.() ?? null;
      if (id !== null) {
        const other = ids.get(id);
        if (other !== undefined) blockers.push(`${account} a ${other} míří na stejný účet u brokera — restartuj službu`);
        ids.set(id, account);
      }
      blockers.push(...this.flatProblems(port, account));
      const busy = this.options.accountBusy?.(account) ?? null;
      if (busy) blockers.push(`${account}: ${busy}`);
      const state = safeState(port);
      if (state?.blocked) blockers.push(`${account}: incident účtu čeká na potvrzení (${state.blocked})`);
      const consent = this.options.consentProblem(account);
      if (consent) blockers.push(`${account}: ${consent}`);
    }
    // Stará kopie (i účtu, který je teď vypnutý nebo neviditelný) musí být prokazatelně uzavřená (Codex 9).
    for (const account of Object.keys(this.durable.episode?.accounts ?? {})) for (const problem of this.settledProblems(account)) blockers.push(`předchozí kopie: ${problem}`);
    return [...new Set(blockers)];
  }

  /** Proč účet není prokazatelně flat bez příkazů (prázdné = flat). */
  private flatProblems(port: CopierAccountPort, account: string): string[] {
    const out: string[] = [];
    const state = safeState(port);
    if (!state) return [`${account}: stav účtu nejde přečíst`];
    if (!state.connected || state.halted) out.push(`${account}: účet není připojený`);
    for (const symbol of this.options.symbols()) {
      const net = port.executionNet(symbol);
      if (net === null) out.push(`${account}: pozice na ${symbol} není potvrzená`);
      else if (net !== 0 || netOf(state, symbol) !== 0) out.push(`${account}: má otevřenou pozici na ${symbol}`);
      if (port.hasPendingWrites(symbol)) out.push(`${account}: na ${symbol} letí zápis`);
    }
    if (state.positions.some((position) => position.netQuantity !== 0 && !this.options.symbols().includes(position.symbol))) out.push(`${account}: má pozici na jiném kontraktu`);
    const count = state.orders.filter(working).length;
    if (count > 0) out.push(`${account}: má ${count} pracující příkaz(ů)`);
    return out;
  }

  /** Proč účet staré kopie ještě není vypořádaný (flat, nic neletí, nic nečeká na zrušení, nic neviděného). */
  private settledProblems(account: string): string[] {
    const port = this.options.port(account);
    if (!port || !port.available()) return [`${account}: přihlášení účet nevidí — nejde ověřit, že je flat`];
    const out = this.flatProblems(port, account);
    if ((this.inFlight.get(account) ?? 0) > 0) out.push(`${account}: kopírka mu právě zapisuje`);
    if ((this.durable.episode?.accounts[account]?.cancelWanted ?? []).length > 0) out.push(`${account}: čeká se na zrušení kopie vstupu`);
    if ((this.unseen.get(account) ?? []).length > 0) out.push(`${account}: kopie vstupu odešla a kniha ji ještě neukázala`);
    return out;
  }

  /** Synchronní (bez čekání) → nemůže doběhnout po pozdější brzdě (INV-ARM-03). */
  arm(groupId: string, expectedRevision?: number): CopierArmResult {
    // Zapnout jen konfiguraci, kterou obsluha viděla (Codex).
    if (expectedRevision !== undefined && expectedRevision !== (this.durable.configRevision ?? 0)) return { ok: false, blockers: ['skupina se mezitím změnila — obnov stav a zkontroluj ji před zapnutím'] };
    const blockers = this.armBlockers(groupId);
    if (blockers.length > 0) return { ok: false, blockers };
    // Všechny účty (i staré kopie) jsou potvrzeně flat bez příkazů: stará epizoda je uzavřená.
    if (this.durable.episode) {
      const previous = this.durable.episode;
      this.durable.episode = null;
      if (!this.persistSafe()) { this.durable.episode = previous; return { ok: false, blockers: ['stav kopírky nejde uložit na disk'] }; }
      this.resetWatch();
    }
    const group = this.durable.groups.find((item) => item.id === groupId)!;
    const now = this.now();
    const epochs = new Map<string, number | null>();
    for (const account of [group.leader, ...group.followers.filter((follower) => follower.enabled).map((follower) => follower.account)]) epochs.set(account, this.options.port(account)?.routeEpoch?.() ?? null);
    this.generation += 1;
    this.armed = { groupId, until: this.options.armExpiresAt(now), at: now, epochs, safety: this.safetyNow() };
    this.snapshotLeaderPrices();
    this.log(`ZAPNUTO: skupina ${groupId} do ${new Date(this.armed.until).toISOString()}`);
    this.changed();
    return { ok: true };
  }

  // ── Údržba (jen za vypnuté kopírky) ─────────────────────────────────────────────────────────────────────────────

  /**
   * Potvrzení incidentu člověkem na Macu: smaže TEN incident (musí to být ten, který obsluha vidí) a jen jeho neznámé
   * zápisy. Další incidenty i zápisy čekají (Codex 13, critic 2). Rozpracovanou kopii nemaže (N17).
   */
  acknowledge(incidentId: string | null): { ok: boolean; error?: string } {
    if (this.armed) return { ok: false, error: 'nejdřív vypni kopírku' };
    const first = this.durable.incidents[0];
    if (!first) return { ok: true };
    if (first.id !== incidentId) return { ok: false, error: 'potvrzuješ jiný incident, než který kopírka hlásí — obnov stav' };
    const previous = JSON.stringify(this.durable);
    this.durable.incidents.shift();
    for (const entry of this.durable.ledger) if (entry.state === 'unknown' && entry.incidentId === first.id) { entry.state = 'resolved'; entry.detail = 'potvrzeno obsluhou po kontrole u brokera'; }
    // Neznámý zápis bez vlastního incidentu (nemá zůstat neviditelný): vlastní incident.
    const orphans = this.durable.ledger.filter((entry) => entry.state === 'unknown' && !this.durable.incidents.some((incident) => incident.id === entry.incidentId));
    if (orphans.length > 0) {
      const incident = this.pushIncident('unknown-write', `zápis kopírky má neznámý výsledek (${orphans.map((entry) => `${entry.op} → ${entry.account}`).join(', ')}) — ověř u brokera a potvrď`);
      for (const entry of orphans) entry.incidentId = incident.id;
    }
    // Obsluha ověřila u brokera: nahlášené neviděné kopie a nedohledaná zrušení se přestanou sledovat.
    if (first.kind === 'copy-unseen' || first.kind === 'cancel-copy-unseen') {
      // Jen účet a příkaz z TOHO incidentu (Codex).
      const target = /^(\S+):/.exec(first.message)?.[1];
      const ref = /kopi[ei] vstupu (\S+)/.exec(first.message)?.[1];
      const item = target ? this.durable.episode?.accounts[target] : undefined;
      if (item) item.cancelWanted = (item.cancelWanted ?? []).filter((wanted) => !(wanted.reported && (wanted.id === ref || wanted.tag === ref)));
      const id = /kopie vstupu (\S+)/.exec(first.message)?.[1] ?? /kopii vstupu (\S+)/.exec(first.message)?.[1];
      for (const [account, list] of this.unseen) { const rest = list.filter((item) => item.orderId !== id); if (rest.length) this.unseen.set(account, rest); else this.unseen.delete(account); }
    }
    if (!this.persistSafe()) { this.durable = JSON.parse(previous) as CopierDurable; return { ok: false, error: 'stav kopírky nejde uložit na disk' }; }
    this.reported.clear();
    this.changed();
    return { ok: true };
  }

  setGroups(groups: CopierGroupConfig[], expectedRevision?: number): { ok: boolean; error?: string } {
    if (this.armed) return { ok: false, error: 'skupiny jde měnit jen za vypnuté kopírky' };
    if (expectedRevision !== undefined && expectedRevision !== (this.durable.configRevision ?? 0)) return { ok: false, error: 'skupiny se mezitím změnily — obnov stav a zkus to znovu' };
    const problem = copierGroupsProblem(groups);
    if (problem) return { ok: false, error: problem };
    const episode = this.durable.episode;
    if (episode) {
      const before = this.durable.groups.find((group) => group.id === episode.groupId);
      const after = groups.find((group) => group.id === episode.groupId);
      if (JSON.stringify(before) !== JSON.stringify(after)) return { ok: false, error: 'skupina s rozpracovanou kopií se nemění — počkej, až budou všechny účty flat' };
    }
    const previous = this.durable.groups;
    this.durable.groups = cloneGroups(groups);
    this.durable.configRevision = (this.durable.configRevision ?? 0) + 1;
    if (!this.persistSafe()) { this.durable.groups = previous; this.durable.configRevision -= 1; return { ok: false, error: 'stav kopírky nejde uložit na disk' }; }
    this.generation += 1;
    this.changed();
    return { ok: true };
  }

  /**
   * Zapnout/vypnout followera: jen za vypnuté kopírky. Zapnout jen flat bez příkazů (INV-PART-01). Vypnout jde vždy
   * (jen budoucí vstupy) — odpovědnost za starou kopii zůstává v epizodě, dokud není účet prokazatelně flat (Codex 9).
   */
  setFollower(groupId: string, account: string, enabled: boolean): { ok: boolean; error?: string } {
    if (this.armed) return { ok: false, error: 'followera jde přepnout jen za vypnuté kopírky' };
    const group = this.durable.groups.find((item) => item.id === groupId);
    const follower = group?.followers.find((item) => item.account === account);
    if (!group || !follower) return { ok: false, error: 'follower ve skupině není' };
    const port = this.options.port(account);
    if (enabled) {
      if (!port || !port.available()) return { ok: false, error: 'účet není v přihlášení — zapnout nejde' };
      const problems = this.flatProblems(port, account);
      if (problems.length > 0) return { ok: false, error: `zapnout jde jen flat bez příkazů (${problems.join('; ')})` };
    }
    const next = this.durable.groups.map((item) => item.id !== groupId ? item : { ...item, followers: item.followers.map((other) => other.account === account ? { ...other, enabled } : other) });
    const previous = this.durable.groups;
    this.durable.groups = cloneGroups(next);
    this.durable.configRevision = (this.durable.configRevision ?? 0) + 1;
    if (!this.persistSafe()) { this.durable.groups = previous; this.durable.configRevision -= 1; return { ok: false, error: 'stav kopírky nejde uložit na disk' }; }
    if (!enabled && this.durable.episode?.accounts[account]) this.log(`follower ${account} vypnut pro další vstupy — jeho kopie zůstává hlídaná`);
    this.generation += 1;
    this.changed();
    return { ok: true };
  }

  // ── Příkazy z appky ─────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Příkaz pro účet grafu. Bez kopírky (vypnuto, žádná kopie) jde jen leaderovi beze změny. Jinak leader HNED (jeho
   * správa ochrany nečeká na followery, critic 11) a rozeslání followerům frontou v pořadí příkazů.
   */
  async executeLeader(command: LocalExecCommand, context?: CopierExecContext, account: string = this.options.chartAccount): Promise<{ leader: LocalExecResult; copier: CopierFanoutSummary | null }> {
    const leader = this.options.port(account);
    if (!leader) return { leader: { ok: false, sent: false, error: `účet ${account} není v přihlášení` }, copier: null };
    const op = (command as { op?: unknown }).op;
    this.checkSync();
    const fanout = this.fanoutGroup();
    // Rozesílá se jen z leadera rozesílané skupiny (§27 bod 2). Jiný účet sem nepatří: služba ho posílá samostatně
    // přes `soloProblem` — kdyby sem přesto přišel, nic neodejde (žádné obejití správy kopií).
    if (fanout && fanout.leader !== account) {
      // Jiný účet než leader rozesílané skupiny: nové riziko nikdy (nic neobejde správu kopií), ale snížení rizika
      // (zavřít, zrušit) a správa vlastního obchodu jdou samostatně — brzda nesmí skončit odmítnutím (critic P1-1).
      const newRisk = (command.op === 'entry' && command.reduceOnly !== true) || command.op === 'replace-entry';
      if (newRisk) return { leader: { ok: false, sent: false, error: `účet ${account} není leader skupiny ${fanout.name}, kterou kopírka řídí — nový vstup neodešel` }, copier: null };
      return { leader: await leader.execute(command, { ...(context?.stillAllowed ? { stillAllowed: context.stillAllowed } : {}), route: 'solo' }), copier: null };
    }
    const group = fanout;
    if (!group || this.killed || op === 'ack' || typeof op !== 'string') return { leader: await leader.execute(command, leaderContext(context)), copier: null };
    // Generace a zapnutí v okamžiku PŘIJETÍ: příkaz čekající ve frontě nesmí proběhnout pod novým zapnutím (Codex 3).
    const gen = this.generation;
    const armedAt = this.armed?.at ?? null;
    const episodeAt = this.durable.episode?.openedAt ?? null;
    if (BRAKE_OPS.has(op)) {
      // Zavření vždy zneplatní rozpracované nové riziko; zrušení jen když ruší VSTUP (zrušení TP/SL nesouvisí — S3).
      const cancelled = command.op === 'cancel' ? safeState(leader)?.orders.find((order) => order.orderId === command.orderId) : undefined;
      if (command.op === 'flatten' || cancelled === undefined || cancelled.role === 'entry') this.generation += 1;
      return this.brake(command, group, leader, context);
    }
    const refusal = this.leaderRefusal(command, group, leader);
    if (refusal) return { leader: { ok: false, sent: false, error: refusal }, copier: null };
    const leaderBefore = safeState(leader);
    const startedAt = this.now();
    let leaderMs = 0;
    // Leader hned; místo ve frontě rozeslání followerům se zabere už TEĎ (pořadí followerů = pořadí příkazů, i když
    // pozdější příkaz u leadera doběhne dřív).
    this.running += 1;
    const leaderRun = leader.execute(command, leaderContext(context)).then((result) => { leaderMs = this.now() - startedAt; return result; }, (error: unknown): LocalExecResult => ({ ok: false, sent: 'unknown', error: error instanceof Error ? error.message : String(error) }))
      .finally(() => { this.running -= 1; this.lastOpEndAt = this.now(); });
    const run = this.tail.then(async (): Promise<CopierFanoutSummary | null> => {
      const leaderResult = await leaderRun;
      if (!leaderResult.ok) return null;
      if (command.op === 'entry' && command.reduceOnly !== true && this.armed && this.armed.at === armedAt && gen === this.generation) this.ensureEpisode(group, command.symbol);
      return this.dispatchFollowers(command, group, leaderBefore, resultOrderIds(leaderResult.result), gen, armedAt, startedAt, leaderMs, episodeAt);
    });
    this.tail = run.catch(() => undefined);
    const leaderResult = await leaderRun;
    this.expectLeaderPrices(command, leaderResult);
    if (!leaderResult.ok) {
      if (failure(leaderResult).sent === 'unknown') this.raise('leader-unknown', `${op} leadera má neznámý výsledek — followerům nic neodešlo`);
      // Výměna vstupu leadera: starý vstup se mohl zrušit a nový neodešel → kopie followerů starého vstupu zrušit (Codex).
      if (command.op === 'replace-entry' && !safeState(leader)?.orders.some((order) => order.orderId === command.orderId && working(order))) this.cancelCopiesOf(command.orderId, 'výměna vstupu leadera nedoběhla');
      await run.catch(() => null);
      return { leader: leaderResult, copier: null };
    }
    return { leader: leaderResult, copier: await run };
  }

  /** Příkazy, které se odmítnou už u leadera (nic neodejde nikam). */
  private leaderRefusal(command: LocalExecCommand, group: CopierGroupConfig, leader: CopierAccountPort): string | null {
    const episode = this.durable.episode;
    // Částečné zavření jedné části je vždy 1 ks: s násobkem ≠ 1 by se pozice rozešly (N10) — jen followeři s pozicí.
    if (command.op === 'reduce') {
      const odd = this.targetsFor(group).filter(({ follower, port }) => follower.multiplier !== 1 && netOf(safeState(port) ?? emptyState(), command.symbol) !== 0);
      if (odd.length > 0) return `částečné zavření kopírka s násobkem ≠ 1 neumí (${odd.map(({ follower }) => follower.account).join(', ')}) — zavři celou pozici nebo odeber z lišty`;
    }
    // Přikoupení se zvětšením samostatného SL (`stopAdd`) kopírka nezrcadlí: follower by dostal holý Market bez
    // zvětšení svého SL (divergence ochrany). Pod rozesíláním proto žádný vstup do pozice se samostatnou ochranou.
    if (command.op === 'entry' && command.reduceOnly !== true) {
      const leaderState = safeState(leader);
      if (!leaderState || leaderState.orders.some((order) => working(order) && order.symbol === command.symbol && order.tag?.startsWith('uiprot-') === true)) {
        return 'přikoupení do pozice se samostatným SL jde jen s vypnutou kopírkou (zvětšení SL kopírka followerům nezrcadlí)';
      }
    }
    // Nový obchod z flat, zatímco předchozí kopie ještě běží (Codex 7): nejdřív musí být uzavřená.
    if (command.op === 'entry' && command.reduceOnly !== true && episode && !episode.restored) {
      const leaderState = safeState(leader);
      if (leaderState && netOf(leaderState, command.symbol) === 0 && !leaderState.orders.some((order) => working(order) && order.symbol === command.symbol)) {
        const open = Object.keys(episode.accounts).filter((account) => this.settledProblems(account).length > 0);
        if (open.length > 0) return `předchozí kopie ještě není uzavřená (${open.join(', ')}) — počkej, až kopírka followery srovná, nebo je zavři`;
        this.endEpisode('nový obchod z flat');
      }
    }
    return null;
  }

  /** Ruční zavření skupiny nebo jednoho jejího účtu na kontraktu (i pod kill switch — výslovné snížení rizika). */
  async flattenAccounts(groupId: string, symbol: string, only: string | null, confirmedMembers?: readonly string[]): Promise<CopierFanoutSummary> {
    const group = this.durable.groups.find((item) => item.id === groupId);
    const at = this.now();
    if (!group) throw new Error('skupina neexistuje — nic se nezavřelo');
    const members = [group.leader, ...group.followers.map((follower) => follower.account)];
    // Potvrzený rozsah: když se skupina mezitím změnila, nic se nezavře (Codex).
    if (confirmedMembers && (confirmedMembers.length !== members.length || members.some((account) => !confirmedMembers.includes(account)))) throw new Error('skupina se mezitím změnila — potvrď zavření znovu; nic se nezavřelo');
    if (only !== null && !members.includes(only)) throw new Error(`účet ${only} není ve skupině ${group.name} — nic se nezavřelo`);
    this.generation += 1;
    const results: CopierFanoutSummary['results'] = [];
    await Promise.all(members.filter((account) => only === null || account === only).map(async (account) => {
      const port = this.options.port(account);
      const state = port?.available() ? safeState(port) : null;
      if (!port || !state) { results.push({ account, outcome: 'skip', detail: 'účet není v přihlášení' }); return; }
      // Přeskočit jen PROKAZATELNĚ flat účet bez příkazů a bez zápisu na cestě (Codex 8).
      const busy = (this.inFlight.get(account) ?? 0) > 0 || (this.unseen.get(account) ?? []).length > 0;
      if (!busy && port.executionNet(symbol) === 0 && netOf(state, symbol) === 0 && !port.hasPendingWrites(symbol) && !state.orders.some((order) => working(order) && order.symbol === symbol)) {
        // Pozice nebo příkaz na jiném kontraktu (např. dožívající měsíc po rolování): „flat“ by bylo nepravdivé
        // a zavření sem nedosáhne (INV-DEFAULT-02, INV-BRAKE-03) → odmítnout s výslovným pokynem.
        const other = [...new Set([
          ...state.positions.filter((position) => position.netQuantity !== 0 && position.symbol !== symbol).map((position) => position.symbol),
          ...state.orders.filter((order) => working(order) && order.symbol !== symbol).map((order) => order.symbol),
        ])];
        if (other.length) { results.push({ account, outcome: 'refused', detail: `na ${symbol} nic není, ale účet má pozici nebo příkaz na ${other.join(', ')} — služba ho nezavře, zavři u brokera` }); return; }
        results.push({ account, outcome: 'skip', detail: 'flat, nic na kontraktu' }); return;
      }
      if (account !== group.leader) {
        this.closing.set(account, this.now());
        // Ručně zavřený follower: jeho čekající i neviděné kopie zrušit (i když se objeví až po zavření) a nové riziko
        // v epizodě už nedostane (Codex).
        const item = this.episodeAccount(account);
        if (item) {
          item.closedByUser = true;
          if (!item.sidelined) item.sidelined = 'zavřeno ručně';
          // Jen pracující vstupy z knihy a neviděné kopie (vyplněné vstupy a nohy z knihy zmizely — critic U1).
          const unseenIds = new Set((this.unseen.get(account) ?? []).map((pending) => pending.orderId));
          for (const [, copy] of item.links) {
            const order = state.orders.find((other) => other.orderId === copy);
            if (order ? working(order) && order.role === 'entry' : unseenIds.has(copy)) this.wantCancel(account, copy, 'účet zavřen ručně');
          }
          for (const pending of this.unseen.get(account) ?? []) this.wantCancel(account, pending.orderId, 'účet zavřen ručně');
        }
      }
      this.flattenedAt.set(`${account}|${symbol}`, this.now());
      this.openExitWindow(account, port, symbol);
      const result = await this.sendLedgered(port, { op: 'flatten', clientId: this.clientId('mf'), symbol }, 'flatten-manual');
      results.push({ account, outcome: result.outcome, ...(result.detail ? { detail: result.detail } : {}) });
      if (result.outcome === 'unknown') this.raise('manual-flatten-unknown', `${account}: ruční zavření má nejistý výsledek — ověř u brokera`, result.ledgerId);
    }));
    const summary = { op: only ? 'flatten-account' : 'flatten-group', at, leaderMs: 0, results };
    this.lastFanout = summary;
    this.changed();
    return summary;
  }

  /** Skupina, do které se rozesílá: zapnutá, nebo ta, která má rozpracovanou (ne obnovenou) kopii. */
  private fanoutGroup(): CopierGroupConfig | null {
    if (this.armed) return this.durable.groups.find((group) => group.id === this.armed!.groupId) ?? null;
    const episode = this.durable.episode;
    if (episode && !episode.restored) return this.durable.groups.find((group) => group.id === episode.groupId) ?? null;
    return null;
  }

  /** Followeři, kterým příkaz jde: za zapnutí zapnutí followeři, ve správě jen ti, kdo drží kopii (a nejsou cizí). */
  private targetsFor(group: CopierGroupConfig): Array<{ follower: CopierFollowerConfig; port: CopierAccountPort }> {
    const episode = this.durable.episode;
    const out: Array<{ follower: CopierFollowerConfig; port: CopierAccountPort }> = [];
    for (const follower of group.followers) {
      const inEpisode = episode !== null && !episode.restored && episode.accounts[follower.account] !== undefined;
      if (this.armed ? !follower.enabled && !inEpisode : !inEpisode) continue;
      if (episode?.accounts[follower.account]?.foreign) continue; // účet s cizí aktivitou kopírka nespravuje
      const port = this.options.port(follower.account);
      if (port) out.push({ follower, port });
    }
    return out;
  }

  private translateFor(command: LocalExecCommand, leaderBefore: LocalExecState | null, port: CopierAccountPort, follower: CopierFollowerConfig, leaderNet: number): CopierTranslation {
    const followerState = safeState(port);
    if (!leaderBefore || !followerState) return { kind: 'mismatch', reason: 'stav účtu nejde přečíst' };
    try {
      const side = command.op === 'entry' ? command.side : null;
      const unseenPending = (this.unseen.get(follower.account) ?? []).filter((item) => item.side === side && command.op === 'entry' && item.symbol === command.symbol).reduce((sum, item) => sum + item.quantity, 0);
      return translateForFollower({ command, leaderBefore, follower: followerState, config: follower, episode: this.durable.episode?.accounts[follower.account] ?? null, leaderNet, nonce: this.clientId('n'), unseenPending });
    } catch (error) { return { kind: 'mismatch', reason: error instanceof Error ? error.message : 'překlad selhal' }; }
  }

  /** Brzda (zavření, zrušení): leader i followeři najednou, mimo frontu; překlad z knih PŘED příkazem. */
  private async brake(command: LocalExecCommand, group: CopierGroupConfig, leader: CopierAccountPort, context?: CopierExecContext): Promise<{ leader: LocalExecResult; copier: CopierFanoutSummary | null }> {
    const startedAt = this.now();
    const leaderBefore = safeState(leader);
    const symbol = 'symbol' in command ? command.symbol : (leaderBefore?.orders.find((order) => order.orderId === (command as { orderId?: string }).orderId)?.symbol ?? null);
    const leaderNet = leaderBefore && symbol ? netOf(leaderBefore, symbol) : 0;
    if (command.op === 'flatten') {
      this.openExitWindow(group.leader, leader, command.symbol);
      for (const account of [group.leader, ...group.followers.map((follower) => follower.account)]) this.flattenedAt.set(`${account}|${command.symbol}`, this.now());
    }
    const plans = this.targetsFor(group).map(({ follower, port }) => {
      let plan = this.translateFor(command, leaderBefore, port, follower, leaderNet);
      // Zrušení vstupu leadera, jehož kopii kniha followera ještě neukazuje: zrušit ji, až ji ukáže (Codex).
      if (command.op === 'cancel' && plan.kind === 'skip') {
        const copy = this.durable.episode?.accounts[follower.account]?.links.find(([leaderId]) => leaderId === command.orderId)?.[1];
        if (copy) this.wantCancel(follower.account, copy, 'leader zrušil vstup');
      }
      if (command.op === 'flatten') {
        // Zavřít i followera, kterému kopie vstupu ještě letí nebo ji kniha neukazuje (Codex 8).
        const busy = (this.inFlight.get(follower.account) ?? 0) > 0 || port.hasPendingWrites(command.symbol) || (this.unseen.get(follower.account) ?? []).length > 0;
        if (plan.kind === 'skip' && busy) plan = { kind: 'send', command: { ...command, clientId: followerClientId(command.clientId, follower.account) } };
        // Zavřít z grafu je VÝSLOVNÁ brzda: zavře followery, kteří drží kopii, i když záznam vyplnění není úplný (po
        // obnově spojení, critic S1). Nezavře účet bez kopie v epizodě ani účet s DOLOŽENÝM cizím vyplněním (Codex) —
        // ty jen incident; vědomé zavření celého účtu je „Zavřít skupinu / účet“.
        const state = safeState(port);
        const net = state ? netOf(state, command.symbol) : 0;
        const item = this.durable.episode?.accounts[follower.account];
        if (plan.kind === 'send' && net !== 0) {
          const problem = !item ? 'účet nemá kopii v této epizodě' : state ? this.originProblem(port, state, item, command.symbol, net, { allowPartial: true }) : 'stav účtu nejde přečíst';
          if (problem) {
            this.raiseOnce(`unproven:${follower.account}`, 'copy-origin-unproven', `${follower.account}: Zavřít z grafu — kopírka followera nezavře (${problem}); zavři ho ručně (Zavřít skupinu / účet)`);
            plan = { kind: 'skip', reason: `nezavřeno: ${problem}` };
          }
        }
      }
      return { follower, port, plan };
    });
    this.running += 1;
    try {
      let leaderMs = 0;
      const leaderRun = leader.execute(command, leaderContext(context)).then((result) => { leaderMs = this.now() - startedAt; return result; });
      const followerRun = this.dispatch(plans, command, null, null);
      const leaderResult = await leaderRun;
      if (!leaderResult.ok && failure(leaderResult).sent === 'unknown') this.raise('leader-unknown', `${command.op} leadera má neznámý výsledek`);
      // Zavření leadera, které LocalExec vrátí jako nejisté/odmítnuté, je incident (Codex 12).
      const status = leaderResult.ok ? (leaderResult.result as { status?: unknown } | null)?.status : undefined;
      if (command.op === 'flatten' && (status === 'indeterminate' || status === 'rejected')) this.raise('leader-flatten-uncertain', `zavření leadera skončilo jako ${String(status)} — ověř pozici u brokera`);
      return { leader: leaderResult, copier: this.finish(command.op, startedAt, leaderMs, await followerRun) };
    } finally { this.running -= 1; this.lastOpEndAt = this.now(); }
  }

  private async dispatchFollowers(command: LocalExecCommand, group: CopierGroupConfig, leaderBefore: LocalExecState | null, leaderIds: ReturnType<typeof resultOrderIds>, gen: number, armedAt: number | null, startedAt: number, leaderMs: number, episodeAt: number | null): Promise<CopierFanoutSummary> {
    this.running += 1;
    try {
      const symbol = 'symbol' in command ? command.symbol : (leaderBefore?.orders.find((order) => order.orderId === (command as { orderId?: string }).orderId)?.symbol ?? null);
      const leaderNet = leaderBefore && symbol ? netOf(leaderBefore, symbol) : 0;
      const targets = this.targetsFor(group);
      // Správa (SL/TP, posun, odebrání) patří ke kopii, která existovala při PŘIJETÍ příkazu: po zavření kontraktu nebo
      // jiné epizodě followerům neodejde — mohla by zasáhnout pozdější obchod (Codex, critic R3).
      const stale: CopierFanoutSummary['results'] = [];
      if (!raisesRisk(command)) {
        if ((this.durable.episode?.openedAt ?? null) !== episodeAt) {
          return this.finish(command.op, startedAt, leaderMs, targets.map(({ follower }) => ({ account: follower.account, outcome: 'skip' as const, detail: 'kopie se mezitím změnila — správa neodešla' })));
        }
        // Zavření kontraktu u konkrétního followera po přijetí příkazu: jen jemu správa neodejde (Codex).
        for (let index = targets.length - 1; index >= 0; index -= 1) {
          const account = targets[index].follower.account;
          if (symbol !== null && (this.flattenedAt.get(`${account}|${symbol}`) ?? 0) >= startedAt) {
            stale.push({ account, outcome: 'skip', detail: 'kontrakt se mezitím zavíral — správa staré kopie neodešla' });
            targets.splice(index, 1);
          }
        }
      }
      // Nové riziko followerům jen za TÉHOŽ zapnutí a beze změny od přijetí příkazu.
      const fresh = this.armed !== null && this.armed.at === armedAt && gen === this.generation && !this.killed && this.now() < this.armed.until;
      if (raisesRisk(command) && !fresh) {
        if (command.op === 'replace-entry' && !this.armed) {
          // Ve správě: leader posunul čekající vstup → kopie followera na staré ceně se zruší (nesmí se vyplnit, N14).
          const plans = targets.map(({ follower, port }) => {
            const plan = this.translateFor(command, leaderBefore, port, follower, leaderNet);
            return { follower, port, plan: plan.kind === 'send' && plan.command.op === 'replace-entry' ? { kind: 'send' as const, command: { op: 'cancel' as const, orderId: plan.command.orderId } } : plan };
          });
          return this.finish(command.op, startedAt, leaderMs, await this.dispatch(plans, command, null, null));
        }
        const reason = this.armed ? 'mezitím přišla brzda — kopie neodešla' : 'kopírka je vypnutá — nový vstup se nekopíruje';
        return this.finish(command.op, startedAt, leaderMs, targets.map(({ follower }) => ({ account: follower.account, outcome: 'skip' as const, detail: reason })));
      }
      const plans = targets.map(({ follower, port }) => ({ follower, port, plan: this.translateFor(command, leaderBefore, port, follower, leaderNet) }));
      return this.finish(command.op, startedAt, leaderMs, [...stale, ...await this.dispatch(plans, command, gen, leaderIds)]);
    } finally {
      this.running -= 1;
      this.lastOpEndAt = this.now();
    }
  }

  private async dispatch(
    plans: Array<{ follower: CopierFollowerConfig; port: CopierAccountPort; plan: CopierTranslation }>,
    command: LocalExecCommand,
    gen: number | null,
    leaderIds: ReturnType<typeof resultOrderIds> | null,
  ): Promise<CopierFanoutSummary['results']> {
    const results: CopierFanoutSummary['results'] = [];
    const sends: Array<{ follower: CopierFollowerConfig; port: CopierAccountPort; outgoing: LocalExecCommand }> = [];
    for (const { follower, port, plan } of plans) {
      if (plan.kind === 'skip') {
        results.push({ account: follower.account, outcome: 'skip', detail: plan.reason });
        if (plan.sideline) this.sideline(follower.account, plan.reason);
        continue;
      }
      if (plan.kind === 'mismatch') { results.push({ account: follower.account, outcome: 'mismatch', detail: plan.reason }); continue; }
      let outgoing = plan.command;
      // Ve správě kopie se čekající vstup followera neposouvá blíž k vyplnění — zruší se (critic 12).
      if (!this.armed && outgoing.op === 'move') {
        const orderId = outgoing.orderId;
        const target = safeState(port)?.orders.find((order) => order.orderId === orderId);
        if (target?.role === 'entry') outgoing = { op: 'cancel', orderId };
      }
      sends.push({ follower, port, outgoing });
    }
    const allowed = sends.filter(({ follower, outgoing }) => {
      if (outgoing.op === 'cancel' && (this.durable.episode?.accounts[follower.account]?.cancelTried ?? []).includes(outgoing.orderId)) {
        results.push({ account: follower.account, outcome: 'skip', detail: 'zrušení této kopie už odešlo' });
        return false;
      }
      const blocked = this.killed ? 'kill switch' : raisesRisk(outgoing) && (gen === null || gen !== this.generation || !this.armed) ? 'kopírka se mezitím vypnula' : null;
      if (blocked) { results.push({ account: follower.account, outcome: 'skip', detail: blocked }); return false; }
      return true;
    });
    // Před odesláním: otevírací kusy do epizody (horní mez pozice followera) a povolení zápisu nového rizika.
    for (const { follower, outgoing } of allowed) {
      if (outgoing.op === 'cancel') {
        // Zrušení z rozeslání se sleduje stejně jako z hlídače: kopie, která po 10 s dál pracuje = incident (critic T2).
        const item = this.episodeAccount(follower.account);
        if (item) {
          item.cancelTried = [...(item.cancelTried ?? []), outgoing.orderId].slice(-200);
          item.cancelWanted = [...(item.cancelWanted ?? []).filter((wanted) => wanted.id !== outgoing.orderId), { id: outgoing.orderId, at: this.now(), sent: true, sentAt: this.now() }].slice(-100);
        }
      }
      if (outgoing.op === 'entry' && outgoing.reduceOnly !== true) this.addSentOpen(follower, outgoing.quantity);
      if (raisesRisk(outgoing) && gen !== null) this.permits.set(follower.account, gen);
      if (outgoing.op === 'flatten') this.closing.set(follower.account, this.now());
    }
    const outcomes = await Promise.all(allowed.map(async ({ follower, port, outgoing }) => {
      const started = this.now();
      // Původní čekající vstup PŘED výměnou (po ní už v knize není — critic T1).
      const replaced = outgoing.op === 'replace-entry' ? safeState(port)?.orders.find((order) => order.orderId === outgoing.orderId) : undefined;
      if (outgoing.op === 'flatten') this.openExitWindow(follower.account, port, outgoing.symbol);
      const result = await this.sendLedgered(port, outgoing, command.op);
      if (raisesRisk(outgoing)) this.permits.delete(follower.account);
      if (result.outcome === 'ok') this.linkFollower(follower.account, command, outgoing, leaderIds, result.ids);
      if (outgoing.op === 'cancel' && result.outcome !== 'ok') {
        const item = this.durable.episode?.accounts[follower.account];
        if (item) { item.cancelWanted = (item.cancelWanted ?? []).filter((wanted) => wanted.id !== outgoing.orderId); this.persistSafe(); }
        if (result.outcome === 'refused') this.raise('cancel-copy-refused', `${follower.account}: kopii ${outgoing.orderId} nejde zrušit (${result.detail ?? ''}) — zruš ji ručně`);
      }
      if (result.outcome === 'ok' && result.ids?.orderId && ((outgoing.op === 'entry' && outgoing.reduceOnly !== true) || outgoing.op === 'replace-entry')) {
        // Rezervace kusů do doby, než kniha nový příkaz ukáže (i u výměny čekajícího vstupu — Codex).
        const old = replaced;
        const quantity = outgoing.op === 'entry' ? outgoing.quantity : Math.max(0, (old?.quantity ?? 0) - (old?.filledQuantity ?? 0));
        const side = outgoing.op === 'entry' ? outgoing.side : old?.side;
        const symbolOf = outgoing.op === 'entry' ? outgoing.symbol : old?.symbol;
        if (side && symbolOf) {
          const list = this.unseen.get(follower.account) ?? [];
          list.push({ orderId: result.ids.orderId, quantity, side, symbol: symbolOf, at: this.now() });
          this.unseen.set(follower.account, list);
        }
      }
      return { follower, port, outgoing, result, ms: this.now() - started };
    }));
    const unknownIds: string[] = [];
    for (const { follower, outgoing, result, ms } of outcomes) {
      results.push({ account: follower.account, outcome: result.outcome, ...(result.detail ? { detail: result.detail } : {}), ms });
      if (result.outcome === 'unknown' && result.ledgerId) unknownIds.push(result.ledgerId);
      // Vstup followera s neznámým výsledkem může u brokera být: značka je deterministická → zrušit, až ho kniha
      // ukáže (snížení rizika, ne opakování zápisu — R5). Kopírka se tím incidentem stejně vypne.
      if (result.outcome === 'unknown' && outgoing.op === 'entry' && outgoing.reduceOnly !== true) this.wantCancel(follower.account, '', 'kopie s neznámým výsledkem', `ui-${outgoing.clientId}`);
      // Nové riziko, které doletělo až po brzdě (pozdní ACK, critic 7, Codex 4): zrušit, jakmile ho kniha ukáže.
      if (result.outcome === 'ok' && raisesRisk(outgoing) && (gen === null || gen !== this.generation || !this.armed || this.killed) && result.ids?.orderId) {
        this.wantCancel(follower.account, result.ids.orderId, 'kopie doletěla po brzdě');
      }
      if (result.outcome === 'refused') {
        if (outgoing.op === 'entry' && outgoing.reduceOnly !== true) { this.addSentOpen(follower, -outgoing.quantity); this.sideline(follower.account, `vstup neodešel: ${result.detail ?? ''}`); }
        else if (outgoing.op === 'replace-entry') {
          // Výměna čekajícího vstupu u followera neprošla → jeho kopie by zůstala na staré ceně / starém SL: zrušit ji
          // (critic 8).
          this.wantCancel(follower.account, outgoing.orderId, 'výměna kopie neprošla');
          results.push({ account: follower.account, outcome: 'skip', detail: 'výměna neprošla — kopie se zruší' });
        } else if (outgoing.op === 'flatten') results.push({ account: follower.account, outcome: 'mismatch', detail: `zavření kopie odmítnuto: ${result.detail ?? ''}` });
        else if (outgoing.op !== 'cancel') results.push({ account: follower.account, outcome: 'mismatch', detail: `správa kopie neodešla: ${result.detail ?? ''}` });
      }
    }
    const mismatches = results.filter((item) => item.outcome === 'mismatch');
    // Každý nejistý zápis má VLASTNÍ incident (potvrzení jednoho nesmí vyřešit jiný — Codex).
    for (const { follower, result } of outcomes) if (result.outcome === 'unknown') this.raise('follower-unknown', `${command.op}: ${follower.account} — ${result.detail ?? 'neznámý výsledek'}`, result.ledgerId);
    if (mismatches.length > 0) this.raise('follower-mismatch', `${command.op}: ${mismatches.map((item) => `${item.account} — ${item.detail ?? 'rozpor'}`).join('; ')}`);
    return results;
  }

  /**
   * Zápis followerovi přes trvalou knihu: `sent` uložené PŘED odesláním, výsledek po něm. Nic se neopakuje. Zavření,
   * které `LocalExec` vrátí jako „indeterminate“, je neznámý výsledek; „rejected“ je odmítnutí (critic 1, Codex 12).
   */
  private async sendLedgered(port: CopierAccountPort, outgoing: LocalExecCommand, op: string): Promise<SendOutcome> {
    const entry: CopierLedgerEntry = { id: this.clientId('l'), account: port.account, op: `${op}${outgoing.op !== op ? `→${outgoing.op}` : ''}`, state: 'sent', at: this.now() };
    this.durable.ledger.push(entry);
    if (!this.persistSafe()) {
      this.durable.ledger = this.durable.ledger.filter((item) => item !== entry);
      return { outcome: 'refused', detail: 'stav kopírky nejde uložit na disk — neodesláno' };
    }
    this.inFlight.set(port.account, (this.inFlight.get(port.account) ?? 0) + 1);
    let result: LocalExecResult;
    try {
      result = await port.execute(outgoing, { route: 'copy' });
    } catch (error) {
      result = { ok: false, sent: 'unknown', error: error instanceof Error ? error.message : String(error) };
    } finally {
      const left = (this.inFlight.get(port.account) ?? 1) - 1;
      if (left > 0) this.inFlight.set(port.account, left); else this.inFlight.delete(port.account);
      this.lastSendAt.set(port.account, this.now());
    }
    if (result.ok) {
      const status = (result.result as { status?: unknown } | null)?.status;
      if (outgoing.op === 'flatten' && (status === 'indeterminate' || status === 'rejected')) {
        entry.state = status === 'rejected' ? 'refused' : 'unknown';
        entry.detail = `zavření: ${String(status)}`;
        this.persistSafe();
        return { outcome: entry.state, detail: entry.detail, ledgerId: entry.id, ...(status === 'rejected' ? { brokerRejected: true as const } : {}) };
      }
      entry.state = 'ok';
      this.persistSafe();
      return { outcome: 'ok', ids: resultOrderIds(result.result), ledgerId: entry.id };
    }
    entry.state = failure(result).sent === false ? 'refused' : 'unknown';
    entry.detail = failure(result).error.slice(0, 200);
    this.persistSafe();
    return { outcome: entry.state, detail: entry.detail, ledgerId: entry.id, ...(failure(result).brokerRejected === true ? { brokerRejected: true as const } : {}) };
  }

  private finish(op: string, at: number, leaderMs: number, results: CopierFanoutSummary['results']): CopierFanoutSummary {
    const summary: CopierFanoutSummary = { op, at, leaderMs, results };
    this.lastFanout = summary;
    this.changed();
    return summary;
  }

  // ── Epizoda a vazby ─────────────────────────────────────────────────────────────────────────────────────────────

  private ensureEpisode(group: CopierGroupConfig, symbol: string): void {
    if (this.durable.episode) return;
    this.durable.episode = { groupId: group.id, symbol, openedAt: this.now(), accounts: {}, ...(this.armed ? { closeBy: this.armed.until } : {}) };
    this.resetWatch();
    this.persistSafe();
  }

  private endEpisode(reason: string): void {
    if (!this.durable.episode) return;
    this.log(`kopie na ${this.durable.episode.symbol} skončila (${reason})`);
    this.durable.episode = null;
    this.resetWatch();
    this.persistSafe();
    this.changed();
  }

  private episodeAccount(account: string): CopierEpisodeAccount | null {
    const episode = this.durable.episode;
    if (!episode) return null;
    const item = episode.accounts[account] ?? { sentOpen: 0, sidelined: null, links: [] };
    episode.accounts[account] = item;
    return item;
  }

  private addSentOpen(follower: CopierFollowerConfig, quantity: number): void {
    const item = this.episodeAccount(follower.account);
    if (!item) return;
    item.sentOpen = Math.max(0, item.sentOpen + quantity);
    this.persistSafe();
  }

  private sideline(account: string, reason: string): void {
    const item = this.episodeAccount(account);
    if (!item || item.sidelined) return;
    item.sidelined = reason.slice(0, 160);
    this.persistSafe();
    this.log(`follower ${account} je mimo obchod: ${reason}`);
  }

  private linkFollower(account: string, leaderCommand: LocalExecCommand, outgoing: LocalExecCommand, leader: ReturnType<typeof resultOrderIds> | null, ids: ReturnType<typeof resultOrderIds> | undefined): void {
    const item = this.episodeAccount(account);
    if (!item || !ids) return;
    // Každé číslo, které kopírka followerovi založila, je důkaz původu (i bez vazby na leadera).
    item.known = [...new Set([...(item.known ?? []), ...[ids.orderId, ids.stopOrderId, ids.targetOrderId].filter((id): id is string => typeof id === 'string')])].slice(-300);
    if (!leader) { this.persistSafe(); return; }
    const pairs: Array<[string | undefined, string | undefined]> = [
      [leader.orderId, ids.orderId],
      [leader.stopOrderId, ids.stopOrderId],
      [leader.targetOrderId, ids.targetOrderId],
    ];
    // Posun nohy leadera přeložený na výměnu čekajícího vstupu followera: nový vstup followera patří ke STARÉMU vstupu leadera.
    if (leaderCommand.op === 'move' && outgoing.op === 'replace-entry' && ids.orderId) {
      const old = item.links.find(([, follower]) => follower === outgoing.orderId);
      pairs.splice(0, pairs.length, ...(old ? [[old[0], ids.orderId] as [string, string]] : []));
    }
    for (const [from, to] of pairs) {
      if (!from || !to) continue;
      item.links = item.links.filter(([key]) => key !== from);
      item.links.push([from, to]);
      // Vstup leadera se mezitím zrušil (výměna nedoběhla) → kopie vzniklá až teď se taky zruší (Codex).
      if (this.durable.episode?.leaderCanceled?.includes(from)) this.wantCancel(account, to, 'vstup leadera se mezitím zrušil');
    }
    item.links = item.links.slice(-200);
    this.persistSafe();
  }

  /** Zrušit kopie konkrétního příkazu leadera u všech followerů (podle vazeb). */
  private cancelCopiesOf(leaderOrderId: string, reason: string): void {
    const episode = this.durable.episode;
    if (episode) episode.leaderCanceled = [...new Set([...(episode.leaderCanceled ?? []), leaderOrderId])].slice(-200);
    for (const [account, item] of Object.entries(episode?.accounts ?? {})) {
      const copy = item.links.find(([leader]) => leader === leaderOrderId)?.[1];
      if (copy) this.wantCancel(account, copy, reason);
    }
  }

  private wantCancel(account: string, orderId: string, reason: string, tag?: string): void {
    const item = this.episodeAccount(account);
    if (!item) return;
    if (orderId !== '' && (item.cancelTried ?? []).includes(orderId)) return; // o zrušení už jednou bylo rozhodnuto
    const list = item.cancelWanted ?? [];
    if (!list.some((wanted) => (orderId !== '' && wanted.id === orderId) || (tag !== undefined && wanted.tag === tag))) list.push({ ...(orderId !== '' ? { id: orderId } : {}), ...(tag !== undefined ? { tag } : {}), at: this.now() });
    item.cancelWanted = list.slice(-100);
    this.persistSafe();
    this.log(`${account}: čekající kopie ${orderId} se zruší (${reason})`);
  }

  /** Vypnutí/kill: každá čekající kopie vstupu followera (podle vazeb) se má zrušit. */
  private wantCancelPendingCopies(): void {
    const episode = this.durable.episode;
    // Obnovená epizoda (po restartu): čekající vstupy ruší instance účtu sama podle incidentu z minulého běhu
    // (`cancelPendingOnStop: 'previous-run'`) — jediný vlastník rušení (critic 1. 12., nálezy 2 a 3c). Bez incidentu
    // z minula je vlastníkem kopírka (`ownRestoredCancels`).
    if (!episode || (episode.restored && !this.restoredCancelOwner)) return;
    // I na účtu s cizí aktivitou: vlastní čekající kopie (podle čísla) je snížení rizika s prokázaným vlastníkem (R4).
    for (const [account, item] of Object.entries(episode.accounts)) {
      const port = this.options.port(account);
      const state = port?.available() ? safeState(port) : null;
      const unseenIds = new Set((this.unseen.get(account) ?? []).map((item) => item.orderId));
      for (const [, followerId] of item.links) {
        const order = state?.orders.find((other) => other.orderId === followerId);
        // Jen pracující vstupy z knihy a kopie, které kniha ještě neukázala (vyplněný vstup z knihy zmizel — nic rušit).
        if (order ? !working(order) || order.role !== 'entry' : !unseenIds.has(followerId)) continue;
        if ((item.cancelTried ?? []).includes(followerId)) continue;
        // Částečně vyplněná kopie se samočinně neruší (zachování SL/TP vyplněné části po zrušení zbytku není u Rithmicu
        // ověřené — stejné pravidlo jako C12 v LocalExec): incident, zbytek zruší člověk (critic 1. 12., nález 3c).
        if (order && order.filledQuantity > 0) {
          const key = `partial-copy:${account}:${followerId}`;
          if (!this.reported.has(key)) {
            this.reported.add(key);
            this.pushIncident('partial-copy-working', `${account}: kopie vstupu ${followerId} je vyplněná ${order.filledQuantity} z ${order.quantity} ks a zbytek dál pracuje — zbytek zruš ručně a zkontroluj SL/TP`);
          }
          continue;
        }
        const list = item.cancelWanted ?? [];
        if (!list.some((wanted) => wanted.id === followerId)) list.push({ id: followerId, at: this.now() });
        item.cancelWanted = list.slice(-100);
      }
    }
    this.persistSafe();
  }

  // ── Hlídač ─────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Synchronní kontroly zapnutí (nikdy se nepřeskočí, ani když hlídač právě pracuje — critic 6): spojení a epocha
   * cesty každého účtu, zastavení účtu, souhlas, režim služby, konec dne.
   */
  private checkSync(): void {
    if (!this.armed) return;
    const group = this.durable.groups.find((item) => item.id === this.armed!.groupId);
    if (!group) { this.disarm('skupina zmizela'); return; }
    // Konec dne PŘED kontrolou spojení: i při výpadku v tu chvíli zůstane povinnost zavřít kopie (Codex).
    if (this.now() >= this.armed.until) {
      this.expiryPending = true;
      this.disarm('konec obchodního dne');
      void this.closeFollowers('konec obchodního dne');
      return;
    }
    const trading = this.options.tradingProblem();
    if (trading) { this.disarm(trading); return; }
    if (this.safetyNow() !== this.armed.safety) { this.disarm('nouzové zastavení se od zapnutí změnilo — zapni znovu'); return; }
    for (const [account, epoch] of this.armed.epochs) {
      const port = this.options.port(account);
      const state = port?.available() ? safeState(port) : null;
      if (!port || !state || !state.connected || state.halted) { this.disarm(`spojení: ${account} není připojený`); return; }
      if ((port.routeEpoch?.() ?? null) !== epoch) { this.disarm(`spojení: ${account} se mezitím odpojil a připojil — zapni znovu po kontrole`); return; }
      if (state.blocked) { this.raise('account-blocked', `${account}: ${state.blocked}`); return; }
      const consent = this.options.consentProblem(account);
      if (consent) { this.disarm(`souhlas: ${account} — ${consent}`); return; }
    }
  }

  /** Volat při každé změně stavu kteréhokoli účtu a pravidelně (časovače lhůt). Zápisy hlídače se nečekají. */
  async evaluate(): Promise<void> {
    this.checkSync();
    if (this.evaluating) return;
    this.evaluating = true;
    try { this.evaluateInner(); } finally { this.evaluating = false; }
  }

  private evaluateInner(): void {
    const now = this.now();
    // Obnovená kopie bez incidentu z minula: jednou, až všechny účty kopie ukazují připojenou knihu.
    if (this.restoredSweepPending && this.durable.episode) {
      const ready = Object.keys(this.durable.episode.accounts).every((account) => {
        const port = this.options.port(account);
        const state = port?.available() ? safeState(port) : null;
        return state !== null && state.connected;
      });
      if (ready) { this.restoredSweepPending = false; this.wantCancelPendingCopies(); }
    }
    const group = this.fanoutGroup() ?? this.statusGroup();
    if (!group) return;
    const leader = this.options.port(group.leader);
    const leaderState = leader?.available() ? safeState(leader) : null;
    const settle = this.options.settleMs ?? 3_000;
    const quiet = this.running === 0 && now - this.lastOpEndAt >= 1_000;
    const episode = this.durable.episode;
    // Konec dne podle epizody (přežije vypnutí i výpadek těsně před ním — Codex).
    if (episode && !episode.restored && episode.closeBy !== undefined && now >= episode.closeBy && !this.expiryPending) { this.expiryPending = true; void this.closeFollowers('konec obchodního dne'); }
    // Cizí příkazy na leaderovi za zapnutí; změna ceny vlastního příkazu leadera mimo appku (R|Trader, N15).
    if (this.armed && leaderState && leader) {
      const foreign = leaderState.orders.find((order) => this.foreignOrder(group.leader, leader, leaderState, order, now));
      if (foreign) this.raise('leader-foreign-order', `na leaderovi pracuje příkaz, který neodešel z AlphaTrade (${foreign.side} ${foreign.quantity} ${foreign.symbol}${foreign.bracketLegUnlinked ? ' — noha SL/TP bez vazby na vstup' : ''}) — kopírka ho nekopíruje`);
    }
    // Nohy bez vazby: spárovaná = vlastní, zmizelá nebo vyplněná bez vazby = cizí (oponentura 2. 12., P1-2).
    this.resolveLegCandidates(group, now);
    if ((this.armed || (episode && !episode.restored)) && leaderState && quiet) {
      for (const order of leaderState.orders.filter(working)) {
        if (!this.leaderPrices.has(order.orderId)) { this.leaderPrices.set(order.orderId, order.price); continue; }
        const expected = this.leaderPrices.get(order.orderId);
        if (expected === undefined) { this.leaderPrices.set(order.orderId, order.price); continue; }
        const lag = this.leaderPriceLag.get(order.orderId);
        if (lag && now < lag.until && order.price === lag.old) continue;
        if (order.price !== undefined && expected !== order.price) {
          this.raise('leader-changed-outside', `příkaz leadera ${order.orderId} změnil cenu mimo AlphaTrade (${expected} → ${order.price}) — followeři ho nemají`);
          this.leaderPrices.set(order.orderId, order.price);
        }
      }
    }
    // Followeři: cizí příkaz nebo pozice mimo kopii → incident a účet se už nikdy sám nezavře (N7).
    const watched = new Set<string>([...(this.armed ? group.followers.filter((follower) => follower.enabled).map((follower) => follower.account) : []), ...Object.keys(episode?.accounts ?? {})]);
    for (const account of watched) {
      const port = this.options.port(account);
      const state = port?.available() ? safeState(port) : null;
      if (!port || !state) continue;
      const foreign = state.orders.find((order) => this.foreignOrder(account, port, state, order, now));
      const outside = state.positions.find((position) => position.netQuantity !== 0 && position.symbol !== episode?.symbol);
      const reason = foreign ? `příkaz, který neposlala kopírka (${foreign.side} ${foreign.quantity} ${foreign.symbol}${foreign.bracketLegUnlinked ? ' — noha SL/TP bez vazby na vstup' : ''})` : outside ? `pozice ${outside.netQuantity} na ${outside.symbol}, kterou kopírka neotevřela` : null;
      if (!reason) continue;
      const item = episode ? this.episodeAccount(account) : null;
      if (item && !item.foreign) { item.foreign = reason; this.persistSafe(); }
      this.raiseOnce(`foreign:${account}`, 'follower-foreign', `${account}: ${reason}`);
    }
    // Rušení kopií a neviděné kopie běží i bez dostupného leadera (Codex).
    for (const [account, item] of Object.entries(episode?.accounts ?? {})) {
      const port = this.options.port(account);
      const state = port?.available() ? safeState(port) : null;
      if (port && state && state.connected && !state.halted) { this.processCancelWanted(account, port, state, item, now); this.pruneUnseen(account, state, now); }
    }
    if (!episode || !leader || !leaderState) return;
    this.watchEpisode(group, episode, leader, leaderState, now, settle, quiet);
  }

  /** Pracující příkaz, který neodešel z AlphaTrade. Vlastní: značka `ui*`, noha vlastního vstupu, zavírací Market. */
  private foreignOrder(account: string, port: CopierAccountPort, state: LocalExecState, order: LocalExecOrderView, now: number): boolean {
    if (!working(order) || ownTag(order.tag)) return false;
    if ((order.role === 'stop' || order.role === 'target') && typeof order.entryId === 'string') return false;
    if (port.ownLegIds?.().has(order.orderId)) return false; // noha, jejíž roli kniha ještě nezná (critic 9b)
    // Serverová noha vlastního vstupu, jejíž vazba ještě nedorazila: krátká lhůta, jen s doloženým kontextem.
    if (this.legCandidate(account, state, order, now)) return false;
    // Zavírací Market po vlastním zavření: jen PROTI pozici, ne větší než ona, na stejném kontraktu, dokud účet není
    // flat a jen v okně (critic 5).
    const exit = this.exitWindow.get(account);
    if (exit && order.orderType === 'Market' && order.symbol === exit.symbol && now - exit.at < OWN_EXIT_WINDOW_MS
      && order.side === exit.side && order.quantity <= exit.quantity) {
      if (netOf(state, exit.symbol) !== 0) return false;
      // Účet je už flat, ale Rithmic zavírací Market ještě neoznačil za hotový (vyplnění přijde o pár ms dřív než
      // „complete“). Tlačítko Zavřít tak 8. 12. 2026 založilo falešný `leader-foreign-order` i `follower-foreign`.
      // Vyplněný Market je ten, který pozici zavřel; nevyplněný dostane krátkou lhůtu na dohnání stavu.
      if (order.filledQuantity > 0) return false;
      const key = `${account}:${order.orderId}`;
      const since = this.exitFlatSeen.get(key) ?? now;
      this.exitFlatSeen.set(key, since);
      if (now - since < EXIT_FLAT_GRACE_MS) return false;
    }
    return true;
  }

  /**
   * Noha bracketu bez vazby (`bracketLegUnlinked`), na jejíž spárování se smí čekat `LEG_LINK_GRACE_MS` (oponentura
   * 2. 12. 2026, P0-1). Jen když: nic se z ní nevyplnilo; na účtu je čerstvé vyplnění VLASTNÍHO vstupu s ochranou na
   * stejném kontraktu a na OPAČNÉ straně; nohy bez vazby na této straně nepřesahují SL + TP vyplněných kusů. Jinak
   * (i po lhůtě) je to cizí příkaz jako dřív. Spárování, zmizení a vyplnění dořeší `resolveLegCandidates`.
   */
  private legCandidate(account: string, state: LocalExecState, order: LocalExecOrderView, now: number): boolean {
    if (order.bracketLegUnlinked !== true || order.filledQuantity > 0) return false;
    const key = `${account}:${order.orderId}`;
    const known = this.legCandidates.get(key);
    if (known) {
      if (now - known.since < LEG_LINK_GRACE_MS) return true;
      known.flagged = true; // po lhůtě cizí — incident hlásí volající, `resolveLegCandidates` už znovu ne
      return false;
    }
    const entries = new Set(state.brackets.filter((bracket) => bracket.symbol === order.symbol).map((bracket) => bracket.entryId));
    const fills = state.marks.filter((mark) => mark.symbol === order.symbol && mark.open).flatMap((mark) => mark.fills)
      .filter((fill) => fill.role === 'entry' && entries.has(fill.orderId) && fill.side !== order.side);
    if (!fills.some((fill) => Math.abs(now - fill.at) <= LEG_FILL_CONTEXT_MS)) return false;
    const filled = fills.reduce((sum, fill) => sum + fill.quantity, 0);
    const unlinked = state.orders.filter((other) => working(other) && other.bracketLegUnlinked === true && other.symbol === order.symbol && other.side === order.side)
      .reduce((sum, other) => sum + other.quantity, 0);
    if (unlinked > 2 * filled) return false;
    this.legCandidates.set(key, { account, orderId: order.orderId, side: order.side, quantity: order.quantity, symbol: order.symbol, since: now });
    return true;
  }

  /** Účet má nohu, která ještě čeká na vazbu: kopírka ho sama nezavírá, dokud se nevyřeší (P1-3, N7). */
  private hasLegCandidate(account: string): boolean {
    // Už ohlášená (po lhůtě cizí) noha nečeká: zavření pak zastaví `item.foreign` s incidentem, ne tiché čekání (critic, bod 2).
    for (const candidate of this.legCandidates.values()) if (candidate.account === account && !candidate.flagged) return true;
    return false;
  }

  /**
   * Dořešení noh čekajících na vazbu (každé vyhodnocení, i za vypnuté kopírky — P2-5): spárovaná = vlastní; zmizelá
   * nebo vyplněná BEZ vazby = cizí příkaz (P1-2: jinak by vyplnění do lhůty zmizelo beze stopy). Nedostupný účet čeká.
   */
  private resolveLegCandidates(group: CopierGroupConfig, now: number): void {
    for (const [key, candidate] of [...this.legCandidates]) {
      const port = this.options.port(candidate.account);
      const state = port?.available() ? safeState(port) : null;
      if (!port || !state) continue;
      const order = state.orders.find((item) => item.orderId === candidate.orderId);
      const linked = port.ownLegIds?.().has(candidate.orderId) === true
        || (order !== undefined && (order.role === 'stop' || order.role === 'target') && typeof order.entryId === 'string');
      if (linked) {
        this.legCandidates.delete(key);
        if (now - candidate.since > 200) this.log(`noha ${candidate.orderId} (${candidate.account}) dostala vazbu na vstup za ${now - candidate.since} ms`);
        continue;
      }
      if (order && working(order) && order.filledQuantity === 0) continue; // dál čeká; po lhůtě ji ohlásí `foreignOrder`
      this.legCandidates.delete(key);
      if (candidate.flagged) continue; // už ohlášená jako cizí
      const text = `${candidate.side} ${candidate.quantity} ${candidate.symbol} — noha SL/TP bez vazby na vstup ${order ? 'se vyplnila' : 'zmizela'}`;
      if (candidate.account === group.leader) {
        this.raise('leader-foreign-order', `na leaderovi pracoval příkaz, který neodešel z AlphaTrade (${text}) — kopírka ho nekopíruje`);
      } else {
        const reason = `příkaz, který neposlala kopírka (${text})`;
        const item = this.durable.episode?.accounts[candidate.account];
        if (item && !item.foreign) { item.foreign = reason; this.persistSafe(); }
        this.raiseOnce(`foreign:${candidate.account}`, 'follower-foreign', `${candidate.account}: ${reason}`);
      }
    }
  }

  private openExitWindow(account: string, port: CopierAccountPort, symbol: string): void {
    const state = safeState(port);
    const net = state ? netOf(state, symbol) : 0;
    // Bez pozice není co zavírat → žádné okno (Market bez značky je pak vždy cizí, R10).
    if (net === 0) { this.exitWindow.delete(account); return; }
    for (const key of [...this.exitFlatSeen.keys()]) if (key.startsWith(`${account}:`)) this.exitFlatSeen.delete(key);
    this.exitWindow.set(account, { at: this.now(), symbol, side: net > 0 ? 'Sell' : 'Buy', quantity: Math.abs(net) });
  }

  private watchEpisode(group: CopierGroupConfig, episode: CopierEpisode, leader: CopierAccountPort, leaderState: LocalExecState, now: number, settle: number, quiet: boolean): void {
    const symbol = episode.symbol;
    const leaderNet = netOf(leaderState, symbol);
    const leaderExec = leader.executionNet(symbol);
    const leaderWorking = leaderState.orders.filter((order) => working(order) && order.symbol === symbol);
    const leaderKnown = leaderState.connected && !leaderState.halted && leaderExec !== null && leaderExec === leaderNet;
    // Leader je venku: potvrzená nula z vyplnění i ze zprávy o pozici, nic nepracuje, nic neletí, nic se nerozesílá,
    // a to celou lhůtu (opožděná nula, výměna vstupu mezi zrušením a novým zadáním — N6a, N6c).
    const leaderOut = leaderKnown && leaderNet === 0 && leaderWorking.length === 0 && !leader.hasPendingWrites(symbol) && quiet;
    if (leaderOut) this.leaderDoneSince ??= now; else this.leaderDoneSince = null;
    const leaderDone = this.leaderDoneSince !== null && now - this.leaderDoneSince >= (this.options.leaderFlatGraceMs ?? 1_500);
    // Čekající vstupy leadera (dílčí vyplnění Limitu — followerův Limit se mohl vyplnit dřív, critic 9c).
    const leaderPending = leaderWorking.filter((order) => order.role === 'entry').reduce((sum, order) => sum + Math.max(0, order.quantity - order.filledQuantity), 0);
    let allFlat = leaderOut;
    for (const [account, item] of Object.entries(episode.accounts)) {
      const follower = group.followers.find((other) => other.account === account);
      const port = this.options.port(account);
      const state = port?.available() ? safeState(port) : null;
      if (!port || !state || !state.connected || state.halted) { allFlat = false; continue; }
      const net = netOf(state, symbol);
      const exec = port.executionNet(symbol);
      const workingHere = state.orders.filter((order) => working(order) && order.symbol === symbol);
      const busy = (this.inFlight.get(account) ?? 0) > 0 || port.hasPendingWrites(symbol) || (this.unseen.get(account) ?? []).length > 0;
      if (net !== 0 || workingHere.length > 0 || busy || exec !== 0 || (item.cancelWanted ?? []).length > 0) allFlat = false;
      // Nohy spárovaných vstupů = vlastní příkazy kopie (důkaz původu vyplnění nohou).
      const linked = new Set([...item.links.map(([, id]) => id), ...(item.known ?? [])]);
      const legs = workingHere.filter((order) => order.entryId && linked.has(order.entryId) && !linked.has(order.orderId));
      if (legs.length > 0) { item.known = [...new Set([...(item.known ?? []), ...legs.map((order) => order.orderId)])].slice(-300); this.persistSafe(); }
      if (busy || exec === null || exec !== net) { this.suspectSince.delete(`over:${account}`); this.suspectSince.delete(`over-ratio:${account}`); continue; }
      // Rozpor velikosti (jen ustálený, nic neletí): víc než kopie, víc než poměr k leaderovi, opačná strana (N9).
      const cap = follower ? followerQuantity(Math.abs(leaderNet) + leaderPending, follower) : 0;
      const over = Math.abs(net) > item.sentOpen ? `pozice ${net} je větší než kopie (${item.sentOpen} ks)`
        : leaderKnown && leaderNet !== 0 && net !== 0 && Math.sign(net) !== Math.sign(leaderNet) ? `pozice ${net} je proti leaderovi (${leaderNet})`
          : leaderKnown && !episode.restored && leaderNet !== 0 && net !== 0 && Math.abs(net) > cap ? `pozice ${net} je větší než poměr k leaderovi (${leaderNet}${leaderPending ? ` + čeká ${leaderPending}` : ''} × ${follower?.multiplier ?? '?'} = ${cap})`
            : null;
      // Jen „víc než poměr k leaderovi" (kusy z kopie, stejná strana) je typicky ZMEŠKANÝ výstup: leaderovi se vyplnila
      // noha, jejíž posun follower odmítl (SL posunutý k trhu, 11. 12. 2026). To není cizí aktivita — incident ano,
      // ale `foreign` ne: zavření po výstupu leadera pak rozhodne důkaz původu vyplnění (`originProblem`), ne tento
      // odhad. Víc než kopie a opačná strana zůstávají cizí (copier-design-critic 11. 12., bod 3).
      const ratioOnly = over !== null && Math.abs(net) <= item.sentOpen && !(leaderKnown && leaderNet !== 0 && Math.sign(net) !== Math.sign(leaderNet));
      // Vlastní klíč pro „jen poměr": když se stav později zhorší na cizí aktivitu, vznikne nový incident s novým textem.
      const overKey = `${ratioOnly ? 'over-ratio' : 'over'}:${account}`;
      if (over && quiet) {
        const since = this.suspectSince.get(overKey) ?? now;
        this.suspectSince.set(overKey, since);
        if (now - since >= settle) { if (!item.foreign && !ratioOnly) { item.foreign = over; this.persistSafe(); } this.raiseOnce(overKey, 'follower-size', `${account}: ${over}`); }
      } else { this.suspectSince.delete(`over:${account}`); this.suspectSince.delete(`over-ratio:${account}`); }
      // Leader je venku: čekající kopie vstupu zrušit, pozici zavřít jen s důkazem původu.
      // (Konec dne: totéž i s leaderem v obchodu — kopie se zavřou, i ta vyplněná o okamžik později.)
      if ((leaderDone || this.expiryPending) && (net !== 0 || workingHere.length > 0)) {
        for (const order of workingHere) if (order.role === 'entry' && linked.has(order.orderId) && !(item.cancelWanted ?? []).some((wanted) => wanted.id === order.orderId)) this.wantCancel(account, order.orderId, 'leader je venku');
        this.closeAfterLeader(account, port, state, item, symbol, net, workingHere, now, episode.restored === true);
      }
      // Follower venku dřív než leader (SL o tick dřív, kopie odmítnutá/zrušená): ustálené → další přikoupení nedostane.
      const outKey = `out:${account}`;
      if (!leaderOut && leaderKnown && leaderNet !== 0 && net === 0 && workingHere.length === 0 && item.sentOpen > 0 && !item.sidelined) {
        const since = this.suspectSince.get(outKey) ?? now;
        this.suspectSince.set(outKey, since);
        if (now - since >= settle && now - (this.lastSendAt.get(account) ?? 0) >= settle) this.sideline(account, 'follower je venku, leader v obchodu');
      } else this.suspectSince.delete(outKey);
    }
    if (allFlat && this.leaderDoneSince !== null) this.endEpisode('všechny účty flat');
  }

  /**
   * Leader je venku a follower dál drží pozici z kopie. Zavřít SÁM jen s důkazem původu (critic 4/5, Codex 2): účet bez
   * cizí aktivity, bez nejistého zápisu, ne po restartu, a každé vyplnění otevřeného obchodu ve směru pozice pochází
   * z příkazu, který založila kopírka. Jinak jen incident — rozhodne člověk.
   */
  private closeAfterLeader(account: string, port: CopierAccountPort, state: LocalExecState, item: CopierEpisodeAccount, symbol: string, net: number, workingHere: LocalExecOrderView[], now: number, restored: boolean): void {
    const sent = this.closing.get(account);
    if (sent !== undefined) {
      if (Number.isFinite(sent) && now - sent >= (this.options.closeConfirmMs ?? 6_000)) {
        // Zavření odešlo a pozice/příkaz dál trvá (pozdní vyplnění kopie Limitu, N6d) → incident, nic se neopakuje.
        this.raiseOnce(`still-open:${account}`, 'leader-flat-still-open', `${account}: po zavření kopie dál trvá pozice ${net} nebo ${workingHere.length} příkaz(ů)`);
        this.closing.set(account, Number.POSITIVE_INFINITY);
      }
      return;
    }
    if (net === 0) return; // jen čekající kopie — ruší je `cancelWanted`
    if (this.killed) return;
    if ((this.closeRetryAt.get(account) ?? 0) > now) return;
    // Noha bez vazby se ještě nevyřešila (vlastní / cizí): počkat, bez incidentu a bez zápisu (critic 2. 12., P1-3).
    if (this.hasLegCandidate(account)) return;
    const unproven = restored ? 'kopie z doby před restartem služby — původ pozice nejde prokázat'
      : item.foreign ? `cizí aktivita (${item.foreign})`
        : this.durable.ledger.some((entry) => entry.account === account && entry.state === 'unknown') ? 'účet má zápis s neznámým výsledkem'
          : this.originProblem(port, state, item, symbol, net);
    if (unproven) {
      this.raiseOnce(`unproven:${account}`, 'copy-origin-unproven', `${account}: leader je venku, follower drží ${net} ks — kopírka ho sama nezavře (${unproven}); zavři ručně`);
      return;
    }
    this.closing.set(account, now);
    this.openExitWindow(account, port, symbol);
    this.log(`leader je venku — zavírám kopii ${account} na ${symbol}`);
    void this.sendLedgered(port, { op: 'flatten', clientId: this.clientId('lf'), symbol }, 'leader-flat').then((result) => {
      // Prokazatelně neodesláno (např. výpadek): smí se poslat znovu za 30 s — nejde o opakování nejistého zápisu (T3).
      // Odmítnutí BROKEREM se neopakuje (Codex).
      if (result.outcome === 'refused' && !result.brokerRejected) { this.closing.delete(account); this.closeRetryAt.set(account, this.now() + 30_000); }
      if (result.outcome !== 'ok') this.raise('leader-flat-close-failed', `${account}: zavření kopie po výstupu leadera ${result.outcome === 'unknown' ? 'má neznámý výsledek' : `selhalo (${result.detail ?? ''})`}`, result.ledgerId);
      this.changed();
    });
  }

  /**
   * Proč pozice followera nemusí být celá z kopie (null = prokázáno). Úplný záznam otevřeného obchodu (`whole`): každé
   * vyplnění ve směru pozice i každé vyplnění proti ní pochází z příkazu kopírky (vstupy, nohy), vstupy mají směr
   * pozice a vstupy − výstupy = pozice přesně (critic R2: obrat cizím Marketem, oříznutý záznam).
   */
  private originProblem(port: CopierAccountPort, state: LocalExecState, item: CopierEpisodeAccount, symbol: string, net: number, options: { allowPartial?: boolean } = {}): string | null {
    const mark = state.marks?.find((other) => other.symbol === symbol && other.open);
    // Výslovné Zavřít z grafu: neúplný záznam nevadí, vadí jen DOLOŽENÉ cizí vyplnění v tom, co záznam obsahuje.
    if (options.allowPartial) {
      if (!mark) return null;
      const known = new Set([...item.links.map(([, id]) => id), ...(item.known ?? []), ...(port.ownLegIds?.() ?? [])]);
      // Cizí vyplnění, které PŘIDÁVÁ k dnešní pozici (vstup nebo obrat) — riziko-snižující cizí výstup (RMS) nevadí (Codex).
      const positionSide = net > 0 ? 'Buy' : 'Sell';
      const strange = mark.fills.find((fill) => !known.has(fill.orderId) && (fill.role === 'entry' || fill.side === positionSide));
      return strange ? `vyplnění ${strange.quantity} ks z příkazu ${strange.orderId}, který kopírka nezadala` : null;
    }
    if (!mark || mark.fills.length === 0) return 'otevřený obchod nemá záznam vyplnění';
    if (mark.whole !== true) return 'záznam vyplnění obchodu není úplný (obnova spojení nebo dlouhý obchod)';
    const known = new Set([...item.links.map(([, id]) => id), ...(item.known ?? []), ...(port.ownLegIds?.() ?? [])]);
    const side = net > 0 ? 'Buy' : 'Sell';
    let balance = 0;
    for (const fill of mark.fills) {
      if (!known.has(fill.orderId)) return `vyplnění ${fill.quantity} ks z příkazu ${fill.orderId}, který kopírka nezadala`;
      if (fill.role === 'entry' && fill.side !== side) return 'vstupní vyplnění mají jiný směr než pozice';
      balance += fill.role === 'entry' ? fill.quantity : -fill.quantity;
    }
    if (balance !== Math.abs(net)) return `záznam vyplnění (${balance} ks) nesedí s pozicí (${Math.abs(net)} ks)`;
    return null;
  }

  /**
   * Zrušit čekající kopie, které se mají zrušit, jakmile je kniha followera ukáže (jen vstupy z kopie; podle čísla,
   * nebo podle značky u kopie s neznámým výsledkem — R5). Každé zrušení JEDNOU: neznámý výsledek nebo odmítnutí =
   * incident a položka se vyřadí (critic R1 — žádné opakování).
   */
  private processCancelWanted(account: string, port: CopierAccountPort, state: LocalExecState, item: CopierEpisodeAccount, now: number): void {
    const list = item.cancelWanted ?? [];
    if (list.length === 0) return;
    // Obnovená kopie, jejíž čekající vstupy ruší instance followera (incident z minula): ani uložený seznam z minulého
    // běhu se neposílá — jediný vlastník rušení (critic 1. 12., 3. kolo, A). Položky zůstávají jen pro zobrazení.
    if (this.durable.episode?.restored && !this.restoredCancelOwner) return;
    const keep: Array<{ id?: string; tag?: string; at: number; sent?: boolean; sentAt?: number }> = [];
    let dirty = false;
    for (const wanted of list) {
      const order = state.orders.find((other) => (wanted.id !== undefined && other.orderId === wanted.id) || (wanted.tag !== undefined && other.tag === wanted.tag));
      if (!order) {
        // Kniha drží jen pracující příkazy: po odeslaném zrušení = hotovo (zrušeno nebo vyplněno — vyplnění řeší
        // hlídač pozice). Nikdy neviděná kopie po 60 s = incident (Codex 4), nic se neopakuje.
        if (wanted.sent) continue;
        keep.push(wanted);
        if (now - wanted.at >= CANCEL_WANTED_MS && !wanted.reported) {
          // Incident, ale sledování zůstává: kdyby se kopie objevila později, zruší se (Codex).
          wanted.reported = true;
          dirty = true;
          this.raiseOnce(`cancel-unseen:${wanted.id ?? wanted.tag}`, 'cancel-copy-unseen', `${account}: kopii vstupu ${wanted.id ?? wanted.tag} se nepodařilo najít ke zrušení — ověř čekající příkazy u brokera`);
        }
        continue;
      }
      if (!working(order) || order.role !== 'entry') continue;
      // Zrušení odešlo (broker ho přijal) a kopie po 10 s dál pracuje → incident, znovu se neposílá (critic S2).
      if (wanted.sent && !this.cancelling.has(order.orderId) && now - (wanted.sentAt ?? now) >= 10_000) {
        this.raiseOnce(`cancel-stuck:${order.orderId}`, 'cancel-copy-stuck', `${account}: kopie vstupu ${order.orderId} po zrušení dál pracuje — zruš ji ručně`);
        dirty = true;
        continue;
      }
      keep.push(wanted);
      if (wanted.sent || this.cancelling.has(order.orderId)) continue;
      wanted.sent = true;
      wanted.sentAt = now;
      item.cancelTried = [...(item.cancelTried ?? []), order.orderId].slice(-200);
      dirty = true;
      this.cancelling.add(order.orderId);
      const orderId = order.orderId;
      void this.sendLedgered(port, { op: 'cancel', orderId }, 'cancel-copy').then((result) => {
        this.cancelling.delete(orderId);
        if (result.outcome !== 'ok') {
          const current = this.durable.episode?.accounts[account];
          if (current) { current.cancelWanted = (current.cancelWanted ?? []).filter((other) => other !== wanted); this.persistSafe(); }
          if (result.outcome === 'unknown') this.raise('cancel-copy-unknown', `${account}: zrušení čekající kopie ${orderId} má neznámý výsledek — ověř u brokera`, result.ledgerId);
          else this.raise('cancel-copy-refused', `${account}: čekající kopii ${orderId} nejde zrušit (${result.detail ?? ''}) — zruš ji ručně`);
        }
        this.changed();
      });
    }
    if (keep.length !== list.length) { item.cancelWanted = keep; dirty = true; }
    if (dirty) this.persistSafe();
  }

  /** Vstupy, které kniha už ukázala (nebo se z nich vyplnilo), nejsou „neviděné“; neviděné po 10 s = incident. */
  private pruneUnseen(account: string, state: LocalExecState, now: number): void {
    const list = this.unseen.get(account);
    if (!list || list.length === 0) return;
    const filled = new Set((state.marks ?? []).flatMap((mark) => mark.fills.map((fill) => fill.orderId)));
    const port = this.options.port(account);
    const keep = list.filter((item) => {
      if (state.orders.some((order) => order.orderId === item.orderId)) return false;
      // Vyplněná kopie: rezervace trvá, dokud zpráva o pozici nedohoní vyplnění (strop followera — Codex).
      if (filled.has(item.orderId) && port && port.executionNet(item.symbol) === netOf(state, item.symbol)) return false;
      // Nikdy neviděná kopie: incident, ale stopa zůstává (epizoda neskončí, dokud ji obsluha nepotvrdí — Codex).
      if (now - item.at >= 10_000) this.raiseOnce(`unseen:${item.orderId}`, 'copy-unseen', `${account}: kopie vstupu ${item.orderId} odešla, ale kniha ji ani po 10 s neukázala — ověř čekající příkazy u brokera`);
      return true;
    });
    if (keep.length > 0) this.unseen.set(account, keep); else this.unseen.delete(account);
  }

  /** Konec dne: kopie followerů na kontraktu epizody se zavřou (leader ne) — politika `followers` (INV-BRAKE-05). */
  private async closeFollowers(reason: string): Promise<void> {
    const episode = this.durable.episode;
    if (!episode || this.killed || episode.restored) return;
    await Promise.all(Object.entries(episode.accounts).map(async ([account, item]) => {
      if (item.foreign || this.closing.has(account) || (this.closeRetryAt.get(account) ?? 0) > this.now() || this.hasLegCandidate(account)) return;
      const port = this.options.port(account);
      const state = port?.available() ? safeState(port) : null;
      if (!port || !state) return;
      const net = netOf(state, episode.symbol);
      if (net === 0) return; // čekající kopie ruší vypnutí (`cancelWanted`)
      const problem = this.durable.ledger.some((entry) => entry.account === account && entry.state === 'unknown') ? 'účet má zápis s neznámým výsledkem' : this.originProblem(port, state, item, episode.symbol, net);
      if (problem) { this.raiseOnce(`expiry:${account}`, 'expiry-unproven', `${account}: konec dne — kopírka účet nezavře (${problem}); zavři ručně`); return; }
      this.closing.set(account, this.now());
      this.openExitWindow(account, port, episode.symbol);
      const result = await this.sendLedgered(port, { op: 'flatten', clientId: this.clientId('ex'), symbol: episode.symbol }, reason);
      if (result.outcome === 'refused' && !result.brokerRejected) { this.closing.delete(account); this.closeRetryAt.set(account, this.now() + 30_000); }
      if (result.outcome !== 'ok') this.raise('expiry-close-failed', `${account}: zavření kopie (${reason}) ${result.outcome === 'unknown' ? 'má neznámý výsledek' : 'selhalo'}`, result.ledgerId);
    }));
  }

  // ── Pomocné ─────────────────────────────────────────────────────────────────────────────────────────────────────

  private resetWatch(): void {
    this.expiryPending = false;
    this.closing.clear();
    this.suspectSince.clear();
    this.reported.clear();
    this.leaderDoneSince = null;
  }

  private snapshotLeaderPrices(): void {
    const name = this.fanoutGroup()?.leader ?? this.statusGroup()?.leader ?? this.options.chartAccount;
    const leader = this.options.port(name);
    const state = leader?.available() ? safeState(leader) : null;
    this.leaderPrices = new Map((state?.orders ?? []).filter(working).map((order) => [order.orderId, order.price]));
  }

  /** Ceny, které leader po příkazu z appky MÁ mít (kniha je může ukázat až později, critic 9a). */
  private expectLeaderPrices(command: LocalExecCommand, result: LocalExecResult): void {
    if (!result.ok) return;
    const lag = (orderId: string, price: number) => {
      this.leaderPriceLag.set(orderId, { old: this.leaderPrices.get(orderId), until: this.now() + 5_000 });
      this.leaderPrices.set(orderId, price);
    };
    if (command.op === 'move') lag(command.orderId, command.price);
    else if (command.op === 'move-legs') for (const leg of command.expect) lag(leg.orderId, command.price);
    else if (command.op === 'replace-entry') this.leaderPrices.delete(command.orderId);
  }

  /** Incident do fronty (trvale) + vypnutí. Stejný (druh + zpráva) se nezakládá dvakrát. */
  private raise(kind: string, message: string, ...ledgerIds: Array<string | undefined>): void {
    // Nejistý zápis má vždy VLASTNÍ incident (potvrzení jednoho nesmí vyřešit jiný se stejným textem — Codex 13).
    const withWrites = ledgerIds.some((id) => id !== undefined);
    const existing = withWrites ? undefined : this.durable.incidents.find((incident) => incident.kind === kind && incident.message === message.slice(0, 400));
    const incident = existing ?? this.pushIncident(kind, message);
    for (const id of ledgerIds) {
      const entry = id ? this.durable.ledger.find((item) => item.id === id) : undefined;
      if (entry && entry.state === 'unknown') entry.incidentId = incident.id;
    }
    if (!existing) this.log(`INCIDENT ${kind}: ${message}`);
    this.persistSafe();
    if (this.armed || !existing) this.disarm(`incident: ${message}`.slice(0, 200));
  }

  /** Incident stavu, který trvá (hlídač ho vidí každý tik): jen jednou za epizodu / do potvrzení. */
  private raiseOnce(key: string, kind: string, message: string): void {
    if (this.reported.has(key)) { if (this.armed) this.disarm(`incident: ${message}`.slice(0, 200)); return; }
    this.reported.add(key);
    this.raise(kind, message);
  }

  /** Generace zastavení; chyba čtení = jiná hodnota než při zapnutí (fail-closed). */
  private safetyNow(): number | null {
    if (!this.options.safetyEpoch) return null;
    try { return this.options.safetyEpoch(); } catch { return Number.NaN; }
  }

  private pushIncident(kind: string, message: string): CopierIncident {
    const incident = { id: this.clientId('i'), kind, message: message.slice(0, 400), at: this.now() };
    this.durable.incidents.push(incident);
    if (this.durable.incidents.length > 50) {
      const dropped = this.durable.incidents.splice(1, this.durable.incidents.length - 50);
      this.log(`fronta incidentů přetekla — ${dropped.length} starších se nezobrazí: ${dropped.map((item) => item.kind).join(', ')}`);
    }
    return incident;
  }

  /** Krátké jedinečné ID (≤ 30 znaků, `LocalExec` povoluje A–Z, 0–9, _ a -). */
  private clientId(prefix: string): string {
    this.counter = (this.counter + 1) % 1_000_000;
    return `${prefix}${this.now().toString(36)}${this.counter.toString(36)}`.slice(0, 30);
  }

  private persist(): void {
    this.durable.ledger = trimLedger(this.durable.ledger);
    this.options.store.save(this.durable);
  }

  /** Uložení; selhání = incident v paměti a vypnutí (bez trvalého záznamu nejde zaručit nic). */
  private persistSafe(): boolean {
    try { this.persist(); return true; }
    catch (error) {
      this.log(`stav kopírky nejde uložit: ${error instanceof Error ? error.message : String(error)}`);
      if (this.armed) { this.armed = null; this.generation += 1; this.lastDisarm = { reason: 'stav kopírky nejde uložit na disk', at: this.now() }; }
      if (!this.durable.incidents.some((incident) => incident.kind === 'store-failed')) this.pushIncident('store-failed', 'stav kopírky nejde uložit na disk');
      return false;
    }
  }

  private changed(): void {
    this.seq += 1;
    try { this.options.onChange?.(); } catch { /* jen oznámení */ }
  }

  private log(line: string): void {
    try { this.options.log?.(`[kopírka] ${line}`); } catch { /* jen výpis */ }
  }
}

/** Neúspěšný výsledek `LocalExec` (projekt nemá zúžení diskriminovaného sjednocení podle `ok`). */
function failure(result: LocalExecResult): Extract<LocalExecResult, { ok: false }> {
  return result as Extract<LocalExecResult, { ok: false }>;
}

function safeState(port: CopierAccountPort): LocalExecState | null {
  try { return port.state(); } catch { return null; }
}

function emptyState(): LocalExecState {
  return { seq: 0, at: 0, connected: false, halted: true, environment: 'demo', accountId: null, positions: [], orders: [], brackets: [], incidents: [], rejections: [], blocked: null, maxParts: 0, bareAdd: false, stopAdd: false, closes: [], marks: [] };
}

function trimLedger(ledger: CopierLedgerEntry[]): CopierLedgerEntry[] {
  const open = ledger.filter((entry) => entry.state === 'sent' || entry.state === 'unknown');
  const done = ledger.filter((entry) => entry.state !== 'sent' && entry.state !== 'unknown').slice(-LEDGER_KEEP);
  return [...done, ...open].sort((a, b) => a.at - b.at);
}

/** Načtený soubor: neznámé tvary = výjimka (nic se nehádá), skupiny se ověří stejně jako při uložení. */
export function sanitizeDurable(value: CopierDurable & { incident?: CopierIncident | null }): CopierDurable {
  if (!value || typeof value !== 'object' || value.version !== 1) throw new Error('stav kopírky má neznámou verzi');
  const problem = copierGroupsProblem(value.groups);
  if (problem) throw new Error(`stav kopírky je poškozený: ${problem}`);
  if (!Array.isArray(value.ledger)) throw new Error('stav kopírky je poškozený: kniha zápisů');
  const episode = value.episode;
  if (episode !== null && episode !== undefined && (typeof episode !== 'object' || typeof episode.symbol !== 'string' || typeof episode.accounts !== 'object')) throw new Error('stav kopírky je poškozený: rozpracovaná kopie');
  const incidents = Array.isArray(value.incidents) ? value.incidents : value.incident ? [value.incident] : [];
  return {
    version: 1,
    groups: cloneGroups(value.groups),
    incidents: incidents.filter((incident) => incident && typeof incident.id === 'string'),
    dayLockUntil: typeof value.dayLockUntil === 'number' ? value.dayLockUntil : null,
    ledger: value.ledger.filter((entry) => entry && typeof entry.id === 'string'),
    configRevision: typeof value.configRevision === 'number' ? value.configRevision : 0,
    episode: episode ? {
      ...episode,
      accounts: Object.fromEntries(Object.entries(episode.accounts).map(([account, item]) => [account, {
        sentOpen: Number(item.sentOpen) || 0, sidelined: item.sidelined ?? null, ...(item.foreign ? { foreign: item.foreign } : {}),
        links: Array.isArray(item.links) ? item.links : [], ...(Array.isArray(item.known) ? { known: item.known } : {}),
        ...(Array.isArray(item.cancelTried) ? { cancelTried: item.cancelTried } : {}),
        ...(item.closedByUser ? { closedByUser: true as const } : {}),
        ...(Array.isArray(item.cancelWanted) ? { cancelWanted: item.cancelWanted } : {}),
      }])),
    } : null,
  };
}

export { followerClientId };

/**
 * Instalátor smí změnit followery jen při klidné kopírce (critic 1. 12., nález 7; INV-PART-01): bez rozpracované kopie,
 * bez nejistého zápisu a bez nepotvrzeného incidentu. `raw` = obsah souboru kopírky (null = soubor neexistuje).
 */
export function copierInstallProblem(raw: unknown, options: { incidents?: boolean } = {}): string | null {
  if (raw === null) return null;
  let durable: CopierDurable;
  try { durable = sanitizeDurable(raw as CopierDurable); } catch (error) { return `stav kopírky nejde přečíst (${error instanceof Error ? error.message : String(error)})`; }
  if (durable.episode) return `kopírka má rozpracovanou kopii na ${durable.episode.symbol}`;
  const unsure = durable.ledger.filter((entry) => entry.state === 'unknown' || entry.state === 'sent').length;
  if (unsure > 0) return `kopírka má ${unsure} zápis(ů) s nejistým výsledkem`;
  // Konec běhu (`incidents: false`) počítá jen riziko účtů; nepotvrzený incident je trvalý v souboru sám (3. kolo, D).
  if (options.incidents !== false && durable.incidents.length > 0) return `kopírka má ${durable.incidents.length} nepotvrzený incident(y)`;
  return null;
}
