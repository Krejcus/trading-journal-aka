/**
 * Místní exekuční služba nad Rithmic adaptérem — PROTOTYP pro měření „klik → čára" na
 * testovacím systému. Appka v prohlížeči na tomtéž počítači posílá příkazy a dostává stav
 * (pozice, pracující příkazy, ochrana) hned, jak ho adaptér zná; žádná databáze ani fronta.
 *
 * Záměrně úzké: jeden účet, povolené kontrakty, strop množství, jen demo prostředí. Není to
 * jádro kopírky a s workerem nemá nic společného. Stav pro zobrazení nikdy nic neautorizuje —
 * každý příkaz si adaptér ověřuje sám.
 */
import { BrokerRequestNotSentError, type BrokerEvent, type BrokerFill, type BrokerOrder, type OrderSide } from '../brokerPort';
import type { RithmicBrokerPort, RithmicIncident } from './rithmicBroker';
import type { BracketState } from './rithmicProtection';
import { parseModifyRefusal } from './rithmicBrokerMapping';

/**
 * K čemu se cena služby čte (2. 12. 2026, oponentura): stáří podle rizika, ne jedna hodnota pro vše.
 * - `entry`: vstup a posun čekajícího vstupu — riziko zvyšuje, cena musí být velmi čerstvá (odmítnutí nic nestojí).
 *   Odebrání z pozice (`reduceOnly`) riziko snižuje → bere `protect` (oponentura 2. kolo, N1).
 * - `protect`: jednokroková ochrana (zadání, posun, částečné zavření) — volnější stáří, pojistka zpoždění proudu platí.
 * - `protect-start`: začátek VÍCEKROKOVÉ ochrany (výměna nohy za pár, posun víc noh) — přísnější stáří, aby cena
 *   nemohla zestárnout uprostřed operace; odmítnutí tady je čisté (nic se ještě nezapsalo).
 * - `in-flight`: kontrola uprostřed už rozjeté ochranné operace (po zrušení staré nohy, mezi nohami) — volné stáří
 *   bez pojistky zpoždění: horší je nechat pozici bez SL než zadat ochranu podle o pár sekund starší ceny
 *   (ochrana na špatné straně = okamžitý výstup, ne nové riziko). Stáří musí pokrýt nejhorší dobu výměny u víc
 *   kusů (zrušení až 10 s + potvrzení 1,5 s + čtení příkazů ve frontě až 10 s + 0,4 s), proto výrazně delší než start.
 *   Výpadek spojení cen uprostřed dál vrací null (graf se při výpadku nuluje) — to je incident, ne tichý stav.
 */
export type ServerPriceUse = 'entry' | 'protect' | 'protect-start' | 'in-flight';

export interface LocalExecConfig {
  broker: RithmicBrokerPort;
  /**
   * Účet (text Rithmicu), za který tahle instance obchoduje a jehož události čte (kopírka: jedna instance na
   * účet skupiny). Bez něj první účet přihlášení (původní chování služby s jedním účtem). Účet, který přihlášení
   * nevidí, = žádný účet → každý příkaz se odmítne. Jméno, ne číslo: čísla přiděluje registr až po přihlášení.
   */
  accountName?: string;
  /** Povolené kontrakty a jejich krok ceny. */
  symbols: Record<string, { tickSize: number }>;
  maxQuantity: number;
  quantityLimits?: () => import('./rithmicQuantityLimits').RithmicQuantityLimits | null;
  /**
   * Čekající přikoupení Limitem (se samočinným zrušením po zavření pozice). Výchozí VYPNUTO: funkce má otevřené
   * nálezy z oponentury 17. 11. 2026 (výpadek během zavření, posun SL během čekání, částečné plnění přikoupení),
   * proto ji spouštěč zapíná jen na Rithmic Test.
   */
  pendingAdd?: boolean;
  /**
   * Hlídat a rušit OSIŘELÁ čekající přikoupení (pozice zavřená, přikoupení dál pracuje), i když nová přikoupení
   * přijímat nejde — po pádu nebo přechodu z režimu, který je dovoloval (oponentura 29. 11., fáze 2 A–E P2-3).
   */
  pendingAddWatch?: boolean;
  /**
   * Účet relace není ten, pro který je služba nainstalovaná (nebo není jednoznačný): ŽÁDNÝ zápis — ani zavření,
   * ani automatika (zavřít by se mohl cizí účet; Codex 29. 11., A–E P1-1). Zavřít jde v platformě brokera.
   */
  accountProblem?: () => string | null;
  /**
   * Stálá služba: při nouzovém zastavení / skončeném oprávnění a po pádu (incident z minula) jeden pokus o zrušení
   * vlastních čekajících vstupů (ne ochranných noh); selhání = blokující incident (Codex 29. 11., A–E P1-3).
   * `'previous-run'` (follower kopírky, 1. 12. 2026): jen po pádu (incident z minula) — zastavení a vypnutí kopírky
   * ruší kopie kopírka sama (jediný vlastník rušení, critic 1. 12., nález 3c).
   */
  cancelPendingOnStop?: boolean | 'previous-run' | (() => boolean | 'previous-run');
  /** Dělení jednoho vstupu s víc kusy (zmenšit ochranu → zavřít 1 ks). Zapíná jen spouštěč (zatím Rithmic Test). */
  entrySplit?: boolean;
  /** Výměna jedné nohy za pár SL+TP u víc kusů (zrušit → zadat pár). Pozdní dílčí vyplnění rušené nohy nejde
   *  z dat Rithmicu vyloučit, proto jen tam, kde to spouštěč výslovně zapne (Rithmic Test). */
  multiPairSwap?: boolean;
  /** Strop velikosti pozice včetně čekajících vstupů (výchozí = `maxQuantity`). */
  maxPosition?: number;
  /** Nejvyšší vzdálenost SL/TP od vstupu v tickách (výchozí 400). */
  maxProtectionTicks?: number;
  /** Strop vzdálenosti TP (ticky); chybí = `maxProtectionTicks`. TP daleko riziko nezvyšuje (4. 12. 2026). */
  maxTargetTicks?: number;
  /** Jak dlouho po vyplnění se čeká na usazení pozice, než jde zadat ochrana (výchozí 1 s). */
  positionSettleMs?: number;
  /** Jak dlouho musí nesoulad samostatné ochrany s pozicí vydržet, než se ohlásí (výchozí 3 s). */
  protectiveGraceMs?: number;
  /**
   * Kolik částí s vlastní ochranou smí pozice mít (první vstup + přikoupení). Výchozí 2. Každá část je vlastní vstup
   * s ochranou na své množství, takže posun SL nebo TP znamená tolik zápisů po sobě, kolik je částí — během nich
   * má ochrana krátce dvě ceny a selhání uprostřed je incident. Vyšší strop zapíná spouštěč (zatím jen Rithmic Test).
   */
  maxProtectedParts?: number;
  /**
   * Přikoupení Marketem BEZ SL/TP do pozice, která žádnou ochranu ani příkaz nemá. Výchozí VYPNUTO; zapíná spouštěč
   * (zatím jen Rithmic Test — proti brokerovi neověřeno).
   */
  bareAdd?: boolean;
  /**
   * Přikoupení Marketem BEZ SL/TP do pozice, kterou kryje jediný samostatný SL (`uiprot-`) na celé množství; po vyplnění
   * služba ten SL zvětší na celou pozici (rozhodnutí Filipa 7. 12. 2026: přikoupené kusy jsou krátce bez ochrany).
   * Výchozí VYPNUTO; zapíná spouštěč (Rithmic Test, na skutečném účtu funkce `stopAdd` konfigurace jen s nepovinným SL).
   */
  stopAdd?: boolean;
  /** Jak daleko musí být trh od SL při přikoupení se zvětšením SL (výchozí 4 ticky) a jak dlouho čekat na vyplnění (3 s). */
  stopAddGapTicks?: number;
  stopAddConfirmMs?: number;
  /** O kolik ticků se smí lišit SL (a TP) mezi částmi pozice, aby šlo dál přikupovat (výchozí 8) — skluz při vyplnění. */
  scaleInSpreadTicks?: number;
  /** Nejvýš o kolik ticků se smí lišit ceny nohou vstupu vyplněného po částech, aby šly vyměnit za pár (výchozí 4). */
  splitLegSpreadTicks?: number;
  /** Celková mez posunu více noh (výchozí 10 s — pod lhůtou odpovědi appky); po ní se zbytek neposílá. */
  moveLegsTotalMs?: number;
  /** Posun více noh: další se pošle jen když předchozí noha stihla tento čas (výchozí 2 s). */
  moveLegsBudgetMs?: number;
  /** Jak dlouho čekat na potvrzení posunu vstupu s ochranou stavem (výchozí 1,5 s). */
  moveConfirmMs?: number;
  /** Jak dlouho po doloženém odmítnutí změny (NOT_MODIFIED) ještě čekat na novou cenu, než ho vzít za jisté. Výchozí 500 ms. */
  modifyRefusalGraceMs?: number;
  /** O kolik ticků za trh jde TP při částečném zavření (výchozí 8) a jak dlouho se čeká na zmenšení pozice (výchozí 3 s). */
  reduceThroughTicks?: number;
  reduceConfirmMs?: number;
  /** Nejdelší čekání brzdy na rozdělané částečné zavření (výchozí 2,5 s). */
  splitWaitMs?: number;
  /** Jak dlouho po nejistém výstupu dělení brzda čeká, než ho kniha pozná (výchozí 12 s). */
  splitUnknownMs?: number;
  /**
   * Víc čekajících vlastních vstupů najednou a vstupy s libovolnou kombinací SL/TP (oba, jeden, žádný) i do otevřené
   * pozice, včetně Stopu (Filip 26. 11. 2026). Všechny vstupy a pozice musí být na JEDNÉ straně. Výchozí VYPNUTO —
   * zapíná spouštěč; proti skutečnému brokerovi zatím neověřeno (Stop do pozice, smíšené části).
   */
  multiEntry?: boolean;
  /**
   * SPRÁVA pozice složené z víc nezávislých částí (posun jedné nohy, posun jen vyjmenovaných noh, vlastní vstup bez
   * ochrany jako známý příkaz). Odděleno od `multiEntry`, protože pozici postavenou s ním musí jít spravovat i tam,
   * kde nové vstupy nejdou (režim jen pro zavírání, vypnuté víc vstupů). `multiEntry` ji zahrnuje.
   */
  multiManage?: boolean;
  /** Nejdelší čekání brzdy, až kniha uvidí odebrání z pozice na cestě (výchozí 1,5 s). */
  cutWaitMs?: number;
  /** Čekání po zrušení vícekusového příkazu, než se smí brát jako nevyplněný (výchozí 400 ms). */
  cancelSettleMs?: number;
  /**
   * Poslední cena ze strany služby; reference od klienta se smí lišit nejvýš o `maxReferenceDriftTicks`.
   * `use` říká, k čemu cena slouží (stáří a pojistku zpoždění určuje služba, viz `ServerPriceUse`); bez něj `protect`.
   */
  serverPrice?: (symbol: string, use?: ServerPriceUse) => number | null;
  /** Nejlepší nabídka a poptávka ze strany služby (pro cenu výstupu při částečném zavření). */
  serverQuote?: (symbol: string) => { bid: number | null; ask: number | null } | null;
  /** Čerstvý obchod (např. ≤ 3 s a bez zpoždění proudu) pro částečné zavření bez BBO. */
  serverFreshTrade?: (symbol: string) => number | null;
  /**
   * Trvalá značka „výměna ochrany běží" (soubor). Zapisuje se PŘED zrušením staré nohy a maže po potvrzeném páru
   * nebo po potvrzení obsluhou. Když služba spadne uprostřed výměny, po startu podle ní ohlásí incident — bez ní by
   * pozice zůstala bez ochrany potichu (holá pozice je jinak povolený stav).
   */
  replaceMarker?: { read: () => ReplaceMarkerValue | null; write: (value: ReplaceMarkerValue | null) => void };
  maxReferenceDriftTicks?: number;
  /**
   * Název systému Rithmicu, ke kterému je adaptér přihlášený, a výslovný seznam povolených.
   * `environment === 'demo'` nestačí — na „Rithmic Paper Trading" běží i prop účty.
   */
  systemName: string;
  allowedSystems: readonly string[];
  /**
   * Obchodování na SKUTEČNÉM systému (adaptér není v demo prostředí). Bez tohoto nastavení služba mimo demo
   * odmítne vše. `problem()` se ptá před každým příkazem: bez platného souhlasu nevznikne nová expozice
   * (vstup, přikoupení); zavření, rušení a správa ochrany jdou vždy.
   */
  /**
   * Skutečný účet: `problem` = proč teď nový vstup nepustit (souhlas, nouzové zastavení, účet, konfigurace).
   * `epoch` (volitelné) = generace nouzového zastavení: vstup přijatý za jiné generace před zápisem neodejde
   * (rychlé zapnutí a vypnutí zastavení během čekání nepustí pokyn z doby před ním — fáze 2 v3.1, B).
   */
  liveTrading?: { problem: () => string | null; requireStop: boolean; epoch?: () => number; snapshot?: () => { problem: string | null; epoch: number } };
  /**
   * Kopírka (follower): ptá se TĚSNĚ před každým zápisem nového vstupu k brokerovi (i uvnitř výměny čekajícího
   * vstupu). Důvod = zápis neodejde (`BrokerRequestNotSentError`). Snížení rizika se neptá. Bez něj nic.
   */
  writeGate?: (route?: LocalExecRoute) => string | null;
  /** Nově zveřejněný zavřený obchod (pravidla dne počítají obchody, ztráty v řadě a cooldown). Jen pozorovatel. */
  onClose?: (close: LocalExecClose) => void;
  closeStore?: {
    load(account: string): { pending: LocalExecClose[]; closed: LocalExecClose[] } | null;
    save(account: string, state: { pending: LocalExecClose[]; closed: LocalExecClose[] }): void;
  };
  now?: () => number;
}

export interface LocalExecOrderView {
  orderId: string;
  symbol: string;
  side: OrderSide;
  quantity: number;
  filledQuantity: number;
  status: BrokerOrder['status'];
  /** Co to je z pohledu obchodníka. */
  role: 'entry' | 'stop' | 'target' | 'other';
  /** Typ a ceny tak, jak je hlásí broker (pro zobrazení cizích příkazů). */
  orderType?: string;
  limitPrice?: number;
  stopPrice?: number;
  /** Cena čáry v grafu (limit, nebo spoušť stopu); u tržního příkazu chybí. */
  price?: number;
  /** Vstup, ke kterému noha patří. */
  entryId?: string;
  /** Jen u vstupu: Limit, nebo Stop (čeká na spuštění). Jen zobrazení. */
  entryType?: 'Limit' | 'Stop';
  /**
   * Jen u čekajícího vstupu s ochranou: kde SL/TP vzniknou, POKUD se vstup vyplní přesně za svou
   * cenu (Rithmic je počítá od ceny vyplnění). Jen zobrazení — příkazy to ještě nejsou.
   */
  plannedStop?: number;
  plannedTarget?: number;
  tag?: string;
  /**
   * Serverová noha bracketu (typ `BRACKET:*`, bez značky), kterou kniha zatím nespárovala se vstupem. Rithmic ji po
   * (dílčím) vyplnění vstupu ohlásí nejdřív BEZ `originalBasketId` a vazbu pošle až další zprávou (2. 12. 2026:
   * 0–28 ms). Jen příznak — vlastní nohou ji to nedělá; o lhůtě na spárování rozhoduje kopírka.
   */
  bracketLegUnlinked?: true;
}

export interface LocalExecState {
  seq: number;
  at: number;
  connected: boolean;
  halted: boolean;
  environment: 'demo' | 'live';
  accountId: number | null;
  positions: Array<{ symbol: string; netQuantity: number; averagePrice?: number }>;
  orders: LocalExecOrderView[];
  brackets: Array<{ entryId: string; symbol: string; state: BracketState; detail: string }>;
  incidents: Array<{ kind: string; message: string; at: number }>;
  /** Poslední odmítnuté příkazy (důvod od Rithmicu) — jen pro zobrazení. */
  rejections: Array<{ orderId: string; tag?: string; reason: string; at: number }>;
  /** Kritický incident zastavil nové vstupy; uvolní ho jen výslovné potvrzení obsluhou (`ack`). */
  blocked: string | null;
  /** Identita výskytu `blocked` (proces + pořadí; potvrzení nese identitu z karty, na které se kliklo). */
  blockedId?: string;
  /** Strop částí pozice s vlastní ochranou — jen aby appka uměla říct předem, proč už přikoupit nejde. */
  maxParts: number;
  /** Smí se přikoupit Marketem bez SL/TP do pozice bez ochrany? Jen pro nabídku v appce. */
  bareAdd: boolean;
  /** Přikoupení se zvětšením samostatného SL je zapnuté (jen zobrazení nabídky; rozhoduje služba). */
  stopAdd: boolean;
  /** Služba pustí víc čekajících vstupů a vstupy s libovolnými SL/TP (jen pro nabídku v appce). */
  multiEntry?: boolean;
  /** Služba umí spravovat části pozice zvlášť (posun jedné nohy). Jen pro nabídku v appce. */
  multiManage?: boolean;
  /** Poslední zavřené obchody spočítané z vyplnění brokera — JEN zobrazení (karta zavření), nic neautorizuje. */
  closes: LocalExecClose[];
  /** Vyplnění posledního (nebo právě otevřeného) obchodu pro šipky vstupu a výstupu v grafu — JEN zobrazení. */
  /**
   * `whole` = záznam obchodu začal z potvrzené nuly a nic z něj nevypadlo (oříznutí na 60, obnova spojení). Kopírka
   * podle úplného záznamu prokazuje původ pozice followera — test `rithmicCopierIntegration` ho uzamyká.
   */
  marks: Array<{ symbol: string; open: boolean; fills: LocalExecFillMark[]; whole?: boolean }>;
}

/** Kolik dřívějších zavřených obchodů si služba drží pro šipky v grafu (na kontrakt). */
const PAST_MARK_TRADES = 40;
const PAST_MARK_MAX_AGE_MS = 20 * 60 * 60 * 1000;
export interface LocalExecFillMark { id: string; orderId: string; at: number; price: number; side: OrderSide; role: 'entry' | 'exit'; quantity: number }

/** Zavřený obchod: průměry z vyplnění, výsledek v bodech × kusech (bez poplatků). `reason` jen když je jistý. */
export interface LocalExecClose {
  id: string;
  at: number;
  symbol: string;
  side: 'long' | 'short';
  quantity: number;
  entryAvg: number;
  exitAvg: number;
  /** Součet (výstup − vstup) × kusy ve směru obchodu, v bodech. */
  pointsTotal: number;
  reason?: 'sl' | 'tp' | 'manual';
}

/** Komu zápis patří (§27 bod 7): příkaz leadera přes kopírku, kopie followerovi, nebo samostatný příkaz služby. */
export type LocalExecRoute = 'leader' | 'copy' | 'solo';
/**
 * Trvalá značka rozběhnuté změny ochrany: výměna páru, dělení vstupu (`resize`), nebo přikoupení se zvětšením
 * samostatného SL (`grow`). Po pádu služby uprostřed se podle ní po startu ohlásí incident.
 */
export interface ReplaceMarkerValue {
  symbol: string;
  at: number;
  resize?: { entryId: string; exitTag: string; expectNet: number };
  grow?: { stopId: string; entryTag: string; fromQty: number };
}
/** `stillAllowed` = klient smí pořád zapisovat; `route` nastavuje jen služba nebo kopírka, nikdy klient. */
export interface LocalExecContext { stillAllowed?: () => string | null; route?: LocalExecRoute }

export type LocalExecCommand =
  /** `triggerPrice` = spoušť Stop vstupu; `stopPrice` / `targetPrice` jsou ceny SL / TP. */
  | { op: 'entry'; clientId: string; symbol: string; side: OrderSide; quantity: number; orderType: 'Market' | 'Limit' | 'Stop'; limitPrice?: number; triggerPrice?: number; stopPrice?: number; targetPrice?: number; reduceOnly?: true; referencePrice?: number; expectedPosition?: string }
  /** Samostatná ochrana otevřené pozice: BUĎ SL, NEBO TP — nikdy obojí (dva nesvázané výstupy by po vyplnění jednoho nechaly druhý pracovat). */
  | { op: 'protect'; clientId: string; symbol: string; kind: 'stop' | 'target'; price: number }
  /**
   * Změna ČEKAJÍCÍHO vlastního vstupu tak, aby SL/TP zůstaly na svých cenách: vstup se zruší a zadá znovu
   * (nová cena vstupu a/nebo nová cena SL/TP). Rithmic vzdálenosti SL/TP u čekajícího vstupu měnit neumí (změřeno).
   */
  | { op: 'replace-entry'; clientId: string; orderId: string; price?: number; stopPrice?: number; targetPrice?: number }
  /** SL i TP k pozici BEZ příkazů jedním zápisem jako svázaný pár (OCO) na celé množství pozice. */
  | { op: 'protect-pair'; clientId: string; symbol: string; stopPrice: number; targetPrice: number }
  | { op: 'move'; orderId: string; price: number }
  /** Posune VŠECHNY pracující nohy jedné role (pozice s víc ochranami) na jednu cenu; `expect` = nohy a ceny, které appka znala při odeslání (služba ověří, že se od té chvíle nezměnily — ne to, co uživatel viděl při kliku). */
  | { op: 'move-legs'; symbol: string; role: 'stop' | 'target'; price: number; expect: Array<{ orderId: string; price: number }>; /** Jen nohy z `expect` (s víc vstupy / u followera vyplněného po částech). */ subset?: true }
  | { op: 'cancel'; orderId: string }
  | { op: 'flatten'; clientId: string; symbol: string }
  /** Částečné zavření: jedna z více ochran pozice se zavře přes vlastní TP posunutý za trh (jeden zápis). */
  | { op: 'reduce'; clientId: string; symbol: string; expectedEntryId?: string; expectedQuantity?: number; expectedPosition?: string }
  /** `shownBlockedId` = `blockedId` vykreslení, na kterém se kliklo (potvrdí jen výskyt, který karta ukazovala). */
  | { op: 'ack'; shownBlockedId?: string | null };

/** `brokerRejected`: zápis odešel a broker ho doloženě odmítl (stav beze změny) — jistý výsledek, nikdy důvod k opakování. */
export type LocalExecResult = { ok: true; result: unknown } | { ok: false; sent: boolean | 'unknown'; error: string; brokerRejected?: true };

/** Co dělat s pozicí bez ochrany po nedokončené výměně: přidání SL čeká na potvrzení incidentu (`legsUncertain`), zavření ne. */
const NO_PROTECTION_HINT = 'je BEZ ochrany: zavři ji (× u pozice nebo Zavřít), nebo potvrď incident a pak přidej SL';
const TERMINAL: ReadonlySet<string> = new Set(['filled', 'canceled', 'rejected']);
/** Serverové nohy bracketu, jak je Rithmic hlásí v první zprávě (před vazbou na vstup) — viz `bracketLegUnlinked`. */
const UNLINKED_LEG_TYPES: ReadonlySet<string> = new Set(['BRACKET:TARGET_AND_STOP_STATIC', 'BRACKET:STOP_ONLY_STATIC', 'BRACKET:TARGET_ONLY_STATIC']);
/** Incidenty, po kterých služba nepřijme nový vstup, dokud je obsluha nepotvrdí (INV-DEFAULT-02). */
const BLOCKING: ReadonlySet<string> = new Set([
  'bracket-legs-missing', 'bracket-orphan-legs', 'flatten-cancel-unconfirmed', 'flatten-orders-remain', 'flatten-interrupted',
  'fill-missing', 'state-undetermined', 'unknown-order-in-snapshot', 'forced-logout', 'previous-run-unsafe',
]);
const CLIENT_ID = /^[A-Za-z0-9_-]{1,30}$/;
/** Značka samostatné ochrany pozice (jeden SL nebo jeden TP zadaný k už otevřené pozici). */
export const PROTECT_TAG = 'uiprot-';
/**
 * Čekající přikoupení Limitem (vstup do UŽ otevřené pozice). Značka je trvalá vazba na pozici: když se pozice
 * zavře, služba takový příkaz SAMA zruší (rozhodnutí Filipa 17. 11. 2026: „ano, ať se zruší po zavření") —
 * jinak by se později vyplnil a otevřel obchod, který nikdo nezamýšlel.
 */
export const ADD_TAG = 'ui-add-';
/**
 * Odebrání z pozice BEZ SL/TP tržním příkazem proti ní (lišta, Filip 26. 11. 2026). Vlastní značka, aby ho služba
 * i adaptér poznaly jako VÝSTUPNÍ příkaz i po restartu (rezervace žije jen v paměti): nepočítá se mezi vstupy
 * a zavření celé pozice vedle něj nesmí odejít, dokud pracuje (obrat).
 */
export const CUT_TAG = 'ui-cut-';
/** Jak dlouho po vyplnění vlastního holého Marketu smí kniha pozic zaostávat za vyplněními (rychlá řada). */
const QUICK_FRESH_MS = 3_000;
export const ADD_CLIENT_PREFIX = 'add-';
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Značka vlastního VSTUPU. Výstup dělení vstupu (`ui-red-`) vstup není: nepočítá se do rezervy ani mezi čekající vstupy. */
const isEntryTag = (order: { tag?: string; orderType?: string }): boolean => order.tag?.startsWith('ui-') === true && !(order.tag.startsWith('ui-red-') && order.orderType === 'Market') && !order.tag.startsWith(CUT_TAG);

export class LocalExec {
  private readonly broker: RithmicBrokerPort;
  private readonly now: () => number;
  private readonly listeners = new Set<(state: LocalExecState) => void>();
  private readonly orders = new Map<string, BrokerOrder>();
  private readonly positions = new Map<string, { netQuantity: number; averagePrice?: number }>();
  private readonly incidents: Array<{ kind: string; message: string; at: number }> = [];
  private readonly seenClientIds = new Set<string>();
  private readonly rejections: Array<{ orderId: string; tag?: string; reason: string; at: number }> = [];
  private connected = false;
  private blockedText: string | null = null;
  /**
   * Pořadové číslo výskytu blokace — roste s KAŽDÝM nastavením (i stejného textu). Potvrzení na skutečném účtu nese
   * číslo z vykreslení, na kterém se kliklo; jiné číslo = karta ukazovala jiný výskyt (Codex 28. 11., 2. kolo, P1-1).
   */
  private blockedSeq = 0;
  /** Náhodná identita tohoto procesu: číslo výskytu se porovnává i s ní (posun hodin ani restart nesmí trefit cizí výskyt). */
  private readonly blockedNonce = globalThis.crypto.randomUUID();
  private get blocked(): string | null { return this.blockedText; }
  private set blocked(value: string | null) { this.blockedText = value; this.blockedSeq += 1; }
  /** Trvalá blokace zvenku (incident z předchozího běhu): potvrzení v paměti ji nesmaže, jen ji znovu ukáže. */
  private sticky: string | null = null;
  /**
   * Nejistota nad ochranou, která přišla, když už jiná blokace čekala na potvrzení: nepřepíše ji (starší by zmizela
   * neviděná), zařadí se a ukáže po jejím potvrzení. Kontrakt zůstává v `legsUncertain`, dokud se nepotvrdí i ona
   * (Codex 28. 11., 6. kolo, P2-2; oponentura P2-1).
   */
  private pendingBlocks: Array<{ text: string; symbol: string }> = [];
  private raiseUncertainBlock(kind: string, message: string, symbol: string): void {
    this.incidents.push({ kind, message, at: this.now() });
    if (this.incidents.length > 30) this.incidents.shift();
    const text = `${kind}: ${message}`.slice(0, 240);
    this.legsUncertain.add(symbol);
    if (this.blocked === null) this.blocked = text;
    else this.pendingBlocks.push({ text, symbol });
  }
  /** Množství vstupů, které odešly (nebo právě odcházejí) a kniha je ještě nezná: značka → kontrakt a kusy. */
  private readonly reserved = new Map<string, { symbol: string; quantity: number; bareMarket?: boolean; side?: OrderSide; cut?: boolean; at?: number; uncertain?: boolean }>();
  /** Značky holých Marketů zadaných v tomto běhu služby a čas posledního jejich vyplnění (tolerance zpoždění knihy pozic). */
  private readonly bareTags = new Set<string>();
  /** Strop vzdálenosti ochrany podle druhu: SL `maxProtectionTicks`, TP `maxTargetTicks` (výchozí jako SL). */
  private maxTicks(kind: 'stop' | 'target'): number {
    const stop = this.config.maxProtectionTicks ?? 400;
    return kind === 'target' ? this.config.maxTargetTicks ?? stop : stop;
  }
  private manageMulti(): boolean { return this.config.multiEntry === true || this.config.multiManage === true; }
  /** Výměna čekajícího vstupu: vazba na pozici (značka přikoupení) se DĚDÍ z původního příkazu, nepočítá se znovu. */
  private replaceLink: boolean | null = null;
  /** Kontrakty, kde služba viděla otevřenou pozici (pro výstrahu „pozice zavřená, vstupy dál čekají"). */
  private readonly hadPosition = new Set<string>();
  private readonly lastBareFillAt = new Map<string, number>();
  /** Vyplnění vlastních vstupů, která zpráva o pozici ještě nepotvrdila (pořadí událostí). */
  private fillsAhead: Array<{ symbol: string; quantity: number; at: number }> = [];
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(private readonly config: LocalExecConfig) {
    this.broker = config.broker;
    this.now = config.now ?? (() => Date.now());
  }

  /** Vlastní účet: zadaný v konfiguraci (jen když ho přihlášení vidí), jinak první účet přihlášení. */
  private own(): number | undefined {
    const ids = this.broker.accountIds();
    const wanted = this.config.accountName;
    if (wanted === undefined) return ids[0];
    return ids.find((id) => this.broker.accountName(id) === wanted);
  }

  /** Má instance pevně daný účet (`accountName`)? Pak se nikdy nepoužije „první účet přihlášení“. */
  pinned(): boolean { return this.config.accountName !== undefined; }

  /** Číslo vlastního účtu, nebo null (přihlášení ho nevidí / ještě není připojeno). Jen čtení. */
  ownAccountId(): number | null { return this.own() ?? null; }

  /** Událost patří jinému účtu stejného přihlášení → tahle instance ji nečte (kniha a pozice jsou jen vlastní). */
  private foreign(accountId: number): boolean {
    const own = this.own();
    return own !== undefined ? accountId !== own : this.config.accountName !== undefined;
  }

  /** Zapojit se na události adaptéru. Volat PŘED `broker.start()`, ať neunikne výchozí stav. */
  attach(): void {
    // Idempotentní (§27, critic P3-1): druhé připojení by každou událost zpracovalo dvakrát.
    if (this.unsubscribe) return;
    this.unsubscribe = this.broker.subscribe((event) => this.onEvent(event));
  }

  detach(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.timer) clearTimeout(this.timer);
  }

  /**
   * Doložené odmítnutí změny nohy brokerem (NOT_MODIFIED / MODIFICATION_FAILED pro vlastní účet) po `since`, noha dál
   * pracuje na staré ceně a od odmítnutí uplynula lhůta bez nové ceny (opožděné odmítnutí staršího požadavku vedle
   * úspěšného nového — copier-design-critic 11. 12.). Vrací důvod, jinak null.
   */
  private brokerRefusal(orderId: string, since: number, oldPrice: number | undefined, priceOf: (order: BrokerOrder) => number | undefined): string | null {
    const refusal = this.modifyRefused.get(orderId);
    if (!refusal || refusal.at < since) return null;
    const order = this.orders.get(orderId);
    if (!order || order.status !== 'working' || oldPrice === undefined || priceOf(order) !== oldPrice) return null;
    if (this.now() - refusal.at < (this.config.modifyRefusalGraceMs ?? 500)) return null;
    return refusal.reason.slice(0, 120);
  }

  /** Incidenty adaptéru (předat jako `onIncident` v konfiguraci adaptéru). */
  onIncident = (incident: RithmicIncident): void => {
    const refused = parseModifyRefusal(incident.message);
    // Jen odmítnutí doložené pro VLASTNÍ účet (číslo příkazu je jedinečné jen s účtem; bez účtu = nevíme čí).
    if (refused && incident.accountId !== undefined && incident.accountId === this.own()) {
      this.modifyRefused.set(refused.orderId, { at: this.now(), reason: refused.reason });
      if (this.modifyRefused.size > 50) this.modifyRefused.delete(this.modifyRefused.keys().next().value as string);
    }
    this.incidents.push({ kind: incident.kind, message: incident.message, at: incident.at });
    if (this.incidents.length > 30) this.incidents.shift();
    if (BLOCKING.has(incident.kind)) this.setBlocked(`${incident.kind}: ${incident.message}`.slice(0, 240), '');
    this.changed();
  };

  /**
   * Trvalá blokace (incident z předchozího běhu služby, uložený na disku). Obecné potvrzení ji neuvolní — po něm se
   * hned ukáže znovu, ve stejném synchronním kroku (mezi potvrzením a znovuzobrazením nemůže projít vstup).
   * Uvolní ji jen volající `holdBlock(null)`, a to AŽ po trvalém zápisu potvrzení (Codex 28. 11., body 1–2).
   */
  holdBlock(incident: RithmicIncident | null): void {
    if (incident === null) { this.sticky = null; return; }
    this.sticky = `${incident.kind}: ${incident.message}`.slice(0, 240);
    this.incidents.push({ kind: incident.kind, message: incident.message, at: incident.at });
    if (this.incidents.length > 30) this.incidents.shift();
    if (this.blocked === null) this.blocked = this.sticky;
    this.changed();
  }

  /**
   * Follower kopírky: potvrzení incidentu z minula na Macu (leader ho potvrdil a trvale zapsal) uvolní i jeho kartu —
   * zobrazená blokace téže trvalé blokace zmizí, další čekající karta se ukáže. Jinou blokaci nemění (critic 1. 12.).
   */
  releaseHold(): void {
    const held = this.sticky;
    this.sticky = null;
    if (held !== null && this.blocked === held) {
      const next = this.pendingBlocks.shift();
      this.blocked = next?.text ?? null;
      if (next?.symbol) this.legsUncertain.add(next.symbol);
    }
    this.changed();
  }

  subscribe(listener: (state: LocalExecState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Skládá obchod z vyplnění, aby karta zavření ukázala výsledek a důvod. Jen zobrazení: nic z toho nevstupuje
   * do kontrol příkazů. Když začátek obchodu služba neviděla (restart s pozicí bez průměrné ceny) nebo se
   * pozice obrátila, výsledek se neuvádí vůbec — raději nic než odhad.
   */
  private onFill(fill: BrokerFill): void {
    if (!(fill.quantity > 0) || !Number.isFinite(fill.price)) return;
    if (this.autoCanceled.has(fill.brokerOrderId) && !this.autoCancelFillIds.has(fill.fillId)) {
      // Každá nová exekuce = karta; evidence se ale vede JEN z brokerova kumulativu příkazu (exekuce i změna příkazu
      // za tentýž kus by jinak počítaly dvakrát a skutečný další kus ze snímku by se přeskočil — Codex 6. kolo, P1-3).
      this.autoCancelFillIds.add(fill.fillId);
      const known = this.autoCanceled.get(fill.brokerOrderId) ?? 0;
      this.autoCanceled.set(fill.brokerOrderId, Math.max(known, this.orders.get(fill.brokerOrderId)?.filledQuantity ?? 0));
      this.blockWith('auto-cancel-late-fill', `příkaz ${fill.brokerOrderId}, který služba samočinně zrušila, se přesto vyplnil (exekuce ${fill.quantity} ks) — zkontroluj pozici a její SL/TP`);
    }
    const signed = fill.side === 'Buy' ? fill.quantity : -fill.quantity;
    // (Čas vyplnění z brány se s místními hodinami neporovnává — hodiny se liší; změřeno 17. 11.: karta pak nevznikla
    // vůbec. Chybnou kartu po obnově spojení hlídá potvrzení nulové pozice níže.)
    let trip = this.trips.get(fill.symbol);
    if (!trip) {
      // Pozice známá před prvním viděným vyplněním (běžně 0; po restartu může být otevřená).
      const held = this.positions.get(fill.symbol);
      const after = this.broker.executionNet(fill.accountId, fill.symbol);
      const net = after === null ? 0 : after - signed;
      const sign = (net !== 0 ? Math.sign(net) : Math.sign(signed)) as 1 | -1;
      const known = after !== null && (net === 0 || (held?.netQuantity === net && held.averagePrice !== undefined));
      trip = { net, sign, inQty: Math.abs(net), inValue: Math.abs(net) * (held?.averagePrice ?? 0), outQty: 0, outValue: 0, known, seen: new Set() };
      this.trips.set(fill.symbol, trip);
    }
    if (trip.seen.has(fill.fillId)) return;
    if (trip.net === 0) trip.sign = Math.sign(signed) as 1 | -1;
    trip.seen.add(fill.fillId);
    // Šipky v grafu: nový obchod (z nuly) odloží šipky předchozího mezi dřívější obchody (25. 11. 2026 — dřív je
    // smazal a v grafu zůstal jen poslední obchod); vyplnění ve směru obchodu = vstup, proti = výstup.
    // `whole` = záznam začal z POTVRZENÉ nuly a nic z něj nevypadlo; jen takový se smí odložit jako celý obchod
    // (po mezeře nebo restartu s otevřenou pozicí začíná záznam uprostřed — půlka obchodu by se tvářila jako celá).
    if (trip.net === 0) { this.shelveMark(fill.symbol); this.marks.set(fill.symbol, { open: true, fills: [], whole: trip.known }); }
    const mark = this.marks.get(fill.symbol) ?? { open: true, fills: [], whole: false };
    mark.fills.push({ id: fill.fillId, orderId: fill.brokerOrderId, at: fill.filledAt, price: fill.price, side: fill.side, role: Math.sign(signed) === trip.sign ? 'entry' : 'exit', quantity: fill.quantity });
    if (mark.fills.length > 60) { mark.fills.shift(); mark.whole = false; }
    mark.open = trip.net + signed !== 0;
    this.marks.set(fill.symbol, mark);
    const next = trip.net + signed;
    if (Math.sign(signed) === trip.sign) { trip.inQty += fill.quantity; trip.inValue += fill.quantity * fill.price; }
    else { trip.outQty += fill.quantity; trip.outValue += fill.quantity * fill.price; }
    trip.net = next;
    // Po zavření i obratu si služba drží vlastní stav (ne knihu pozic — zpráva o pozici může být pozadu).
    const flat = { net: 0, sign: 1 as const, inQty: 0, inValue: 0, outQty: 0, outValue: 0, known: true, seen: trip.seen };
    if (next !== 0 && Math.sign(next) !== trip.sign) {
      // Obrat: výsledek původního ani nového obchodu se neuvádí.
      this.trips.set(fill.symbol, { ...flat, net: next, sign: Math.sign(next) as 1 | -1, known: false });
      return;
    }
    if (next !== 0) return;
    this.trips.set(fill.symbol, flat);
    if (!trip.known || trip.inQty !== trip.outQty || trip.inQty === 0) return;
    const entryAvg = trip.inValue / trip.inQty;
    const exitAvg = trip.outValue / trip.outQty;
    const reason = this.exitReasonOf(fill);
    const close: LocalExecClose = {
      id: `${fill.symbol}:${fill.fillId}`, at: this.now(), symbol: fill.symbol, side: trip.sign > 0 ? 'long' : 'short', quantity: trip.inQty,
      entryAvg, exitAvg, pointsTotal: (trip.outValue - trip.inValue) * trip.sign, ...(reason ? { reason } : {}),
    };
    // Výsledek jde ven, až když nulovou pozici potvrdí i zpráva o pozici: buď přišla těsně před tímto vyplněním,
    // nebo přijde vzápětí. Jinak vyplnění nepatřilo k obchodu, jak ho služba složila (např. začátek neviděla).
    const book = this.positions.get(fill.symbol)?.netQuantity ?? 0;
    if (book === 0 && this.now() - (this.lastPositionAt.get(fill.symbol) ?? 0) < 2_000) this.publishClose(close);
    else this.pendingClose.set(fill.symbol, [...(this.pendingClose.get(fill.symbol) ?? []), close]);
    this.saveCloses();
  }

  private loadedCloseAccount: string | null = null;
  private saveCloses(): void {
    if (!this.loadedCloseAccount || !this.config.closeStore) return;
    try {
      this.config.closeStore.save(this.loadedCloseAccount, { closed: this.closes, pending: [...this.pendingClose.values()].flat() });
    } catch { this.onIncident({ kind: 'attention', at: this.now(), message: 'Výsledky obchodů se nepodařilo uložit na disk.' }); }
  }
  private readonly pendingClose = new Map<string, LocalExecClose[]>();
  private publishClose(close: LocalExecClose): void {
    if (this.closes.some(item => item.id === close.id)) return;
    this.closes.push(close);
    if (this.closes.length > 5) this.closes.shift();
    try { this.config.onClose?.(close); } catch (error) { this.onIncident({ kind: 'attention', at: this.now(), message: `Pravidla dne nezapočítala obchod: ${(error as Error).message}` }); }
  }

  /** Důvod zavření podle příkazu, který pozici dovřel: noha ochrany = SL/TP, vlastní příkaz = ručně, cizí = neuvádí se. */
  private exitReasonOf(fill: BrokerFill): 'sl' | 'tp' | 'manual' | null {
    const order = this.orders.get(fill.brokerOrderId);
    for (const accountId of this.broker.accountIds()) {
      const leg = this.broker.listBrackets(accountId).flatMap((bracket) => bracket.legs).find((item) => item.orderId === fill.brokerOrderId);
      if (leg) return leg.role === 'stop' ? 'sl' : leg.role === 'target' ? 'tp' : null;
    }
    const tag = fill.tag || order?.tag;
    if (tag?.startsWith(PROTECT_TAG)) return order?.orderType === 'Stop' ? 'sl' : order?.orderType === 'Limit' ? 'tp' : null;
    if (tag?.startsWith('ui-') || tag?.startsWith('uiflat-')) return 'manual';
    const flat = this.flattenSentAt.get(fill.symbol);
    return flat !== undefined && this.now() - flat < 15_000 ? 'manual' : null;
  }

  private onEvent(event: BrokerEvent): void {
    if (event.type === 'order' && this.foreign(event.order.accountId)) return;
    if (event.type === 'position' && this.foreign(event.position.accountId)) return;
    if (event.type === 'fill' && this.foreign(event.fill.accountId)) return;
    if (event.type === 'order') {
      const before = this.orders.get(event.order.brokerOrderId);
      this.orders.set(event.order.brokerOrderId, event.order);
      // Vyplnění samočinně zrušeného příkazu zjištěné ze stavu příkazu (i ze snímku po obnově spojení).
      this.autoCancelGrew(event.order.brokerOrderId, event.order.filledQuantity, 'stav příkazu');
      if (event.order.tag) this.reserved.delete(event.order.tag); // kniha příkaz zná → počítá se z ní
      // Vlastní vstup se vyplnil: dokud nepřijde zpráva o pozici, počítá se vyplněné množství zvlášť
      // (jinak by mezi vyplněním a pozicí „zmizelo" a další vstup by obešel strop).
      const grew = event.order.filledQuantity - (before?.filledQuantity ?? 0);
      if (grew > 0) this.lastFillAt.set(event.order.symbol, this.now());
      if (grew > 0 && event.order.tag && this.bareTags.has(event.order.tag)) this.lastBareFillAt.set(event.order.symbol, this.now());
      if (grew > 0 && isEntryTag(event.order)) this.fillsAhead.push({ symbol: event.order.symbol, quantity: grew, at: this.now() });
      if (event.order.status === 'rejected' && before?.status !== 'rejected') {
        this.rejections.push({ orderId: event.order.brokerOrderId, ...(event.order.tag ? { tag: event.order.tag } : {}), reason: event.order.rejectReason ?? 'bez důvodu', at: this.now() });
        if (this.rejections.length > 10) this.rejections.shift();
      }
    }
    else if (event.type === 'position') {
      // Rezervu za vyplnění uvolní jen zpráva s NENULOVOU pozicí (ta už vyplnění zahrnuje).
      // Nula může být opožděná zpráva z doby před vyplněním — ta nic neuvolní; zbytek vyprší časem.
      if (event.position.netQuantity !== 0) this.fillsAhead = this.fillsAhead.filter((fill) => fill.symbol !== event.position.symbol);
      this.lastPositionAt.set(event.position.symbol, this.now());
      this.warnEntriesAfterClose(event.position.symbol, event.position.netQuantity);
      const waiting = this.pendingClose.get(event.position.symbol);
      if (waiting && event.position.netQuantity === 0) {
        this.pendingClose.delete(event.position.symbol);
        for (const close of waiting) this.publishClose(close);
        this.saveCloses();
      }
      const known = this.positions.get(event.position.symbol);
      this.positions.set(event.position.symbol, {
        netQuantity: event.position.netQuantity,
        ...(event.displayAveragePrice !== undefined ? { averagePrice: event.displayAveragePrice } : {}),
      });
      // Na živém trhu chodí stejná zpráva o pozici mnohokrát za sekundu (průběžný výsledek). Když se nic nezměnilo,
      // stav se znovu neposílá a hlídače neběží (jejich časovače běží dál samy).
      if (known && known.netQuantity === event.position.netQuantity && known.averagePrice === event.displayAveragePrice && waiting === undefined) return;
    } else if (event.type === 'connection') {
      this.connected = event.connected;
      if (event.connected && event.resync) {
        // Služba minule skončila uprostřed výměny ochrany: ohlásit (jednou), nic nezadávat — rozhoduje člověk.
        if (!this.markerChecked) {
          this.markerChecked = true;
          let pending: ReplaceMarkerValue | null = null;
          try { pending = this.config.replaceMarker?.read() ?? null; } catch { pending = null; }
          if (pending) {
            const message = pending.grow
              ? `služba skončila uprostřed přikoupení se zvětšením SL na ${pending.symbol} — přikoupené kusy mohou být BEZ ochrany (SL kryje možná jen původní množství); ověř u brokera množství SL a pozici, pak potvrď`
              : `služba skončila uprostřed výměny ochrany na ${pending.symbol} — pozice může být BEZ ochrany nebo s jinou, než čekáš; ověř u brokera, pak potvrď`;
            this.incidents.push({ kind: 'protect-replace-interrupted', message, at: this.now() });
            this.setBlocked(`protect-replace-interrupted: ${message}`.slice(0, 240), '');
            this.legsUncertain.add(pending.symbol);
            // Přerušené dělení vstupu: výstup se dohledá v knize a záznam ochrany se dopíše (nic se neodesílá).
            if (pending.resize) this.pendingResize.set(pending.symbol, { ...pending.resize, at: this.now() });
          }
        }
        // Výchozí stav po (znovu)připojení je nová pravda — staré záznamy pryč.
        this.orders.clear();
        this.positions.clear();
        this.fillsAhead = [];
        const name = this.broker.accountName(this.own());
        if (name && name !== this.loadedCloseAccount) {
          this.loadedCloseAccount = name;
          this.pendingClose.clear();
          this.closes.length = 0;
          this.pastMarks.clear(); // šipky jiného účtu do grafu nepatří
          try {
            const saved = this.config.closeStore?.load(name);
            for (const close of saved?.closed ?? []) this.publishClose(close);
            for (const close of saved?.pending ?? []) this.pendingClose.set(close.symbol, [...(this.pendingClose.get(close.symbol) ?? []), close]);
          } catch { this.onIncident({ kind: 'attention', at: this.now(), message: 'Uložené výsledky obchodů se nepodařilo načíst.' }); }
        }
        for (const [symbol, closes] of this.pendingClose) {
          if (!event.resync.positions.some(position => position.symbol === symbol && position.netQuantity !== 0)) {
            for (const close of closes) this.publishClose(close);
            this.pendingClose.delete(symbol);
            this.saveCloses();
          }
        }
        this.trips.clear(); // v mezeře mohla uniknout vyplnění → výsledek by nebyl pravdivý
        const ownOrders = event.resync.orders.filter((order) => !this.foreign(order.accountId));
        const ownPositions = event.resync.positions.filter((position) => !this.foreign(position.accountId));
        for (const order of ownOrders) this.orders.set(order.brokerOrderId, order);
        for (const position of ownPositions) {
          // Průměrná cena ze snímku jen pro zobrazení čáry pozice (živá zpráva o pozici může na klidném trhu chybět).
          const average = position.netQuantity !== 0 ? this.broker.snapshotAveragePrice(position.accountId, position.symbol) : null;
          this.positions.set(position.symbol, { netQuantity: position.netQuantity, ...(average !== null ? { averagePrice: average } : {}) });
        }
        // Rezervace příkazu, který snímek zná, už není potřeba (počítá se z knihy) — jinak by visela do další zprávy.
        for (const order of ownOrders) if (order.tag) this.reserved.delete(order.tag);
        // Pozice zavřená během výpadku (SL) a vstupy z nuly dál čekají → stejná výstraha jako za chodu.
        for (const position of ownPositions) if (position.netQuantity !== 0) this.hadPosition.add(position.symbol);
        for (const symbol of [...this.hadPosition]) {
          if (!ownPositions.some((position) => position.symbol === symbol && position.netQuantity !== 0)) this.warnEntriesAfterClose(symbol, 0);
        }
        // Šipky v grafu: v mezeře se obchod mohl zavřít — staré šipky by tvrdily, že je otevřený.
        // Zavřené obchody (celé, s výstupem) v grafu zůstávají jako dřívější.
        for (const symbol of [...this.marks.keys()]) this.shelveMark(symbol);
        this.marks.clear();
      }
    } else if (event.type === 'fill') this.onFill(event.fill);
    else return;
    this.watchProtective();
    this.changed();
  }

  /**
   * Samostatná ochrana bez pozice, nebo s jiným množstvím než pozice: nic se samo neruší ani nemění
   * (ochrana se nikdy neopravuje obchodem) — jen se zastaví nové vstupy a obsluha rozhodne.
   * Nesoulad se hlásí, až když VYDRŽÍ celou lhůtu (pořadí zpráv o pozici a o příkazu není zaručené:
   * vyplnění ochrany smí na chvíli vypadat jako „příkaz bez pozice"). Lhůtu hlídá časovač, ne další
   * událost — na klidném účtu by sirotek jinak zůstal neohlášený.
   */
  /** Kontrakty, kde posun více noh skončil nejistě: další změny noh i přikoupení stojí do potvrzení obsluhou. */
  private readonly legsUncertain = new Set<string>();
  /** Právě běžící posun více noh (jeden na kontrakt). */
  private readonly legsMoving = new Set<string>();
  /** Doložená odmítnutí změny příkazu brokerem (`NOT_MODIFIED`), číslo příkazu → kdy a proč (posun noh, 11. 12. 2026). */
  private readonly modifyRefused = new Map<string, { at: number; reason: string }>();
  private readonly lastFillAt = new Map<string, number>();
  /** Rozpracovaný obchod složený z vyplnění (jen pro kartu zavření). `known` = vstupní cena je celá podložená. */
  private readonly trips = new Map<string, { net: number; sign: 1 | -1; inQty: number; inValue: number; outQty: number; outValue: number; known: boolean; seen: Set<string> }>();
  private readonly closes: LocalExecClose[] = [];
  private readonly marks = new Map<string, { open: boolean; fills: LocalExecFillMark[]; whole: boolean }>();
  /** Šipky dřívějších ZAVŘENÝCH obchodů od startu služby, nejnovější první. Jen zobrazení. */
  private readonly pastMarks = new Map<string, LocalExecFillMark[][]>();
  /** Zavřený obchod odloží mezi dřívější; otevřený (nebo prázdný) ne — po mezeře by tvrdil, že je celý. */
  private shelveMark(symbol: string): void {
    const mark = this.marks.get(symbol);
    if (!mark || mark.open || !mark.whole || mark.fills.length === 0) return;
    // Jen obchody posledních 20 hodin — služba běžící přes noc nekreslí včerejšek.
    const newest = mark.fills[mark.fills.length - 1].at;
    const past = (this.pastMarks.get(symbol) ?? []).filter((trade) => newest - trade[trade.length - 1].at < PAST_MARK_MAX_AGE_MS);
    past.unshift([...mark.fills]);
    if (past.length > PAST_MARK_TRADES) past.length = PAST_MARK_TRADES;
    this.pastMarks.set(symbol, past);
    this.marks.delete(symbol);
  }
  /** Kolikrát služba poslala zavření kontraktu — výměna vstupu si číslo pamatuje a po brzdě nepokračuje. */
  private readonly flattenCount = new Map<string, number>();
  private consentWatchAt = 0;
  /** ID vstupu, pro který právě běží zkouška nanečisto (jen synchronní úsek `execute`, nikdy přes `await`). */
  private replaceDryRun: string | null = null;
  /** Generace zastavení předaná z výměny vstupu do vnitřního vstupu (čte se synchronně při jeho přijetí). */
  private inheritedEpoch: number | undefined = undefined;
  private markerChecked = false;
  private setReplaceMarker(value: ReplaceMarkerValue | null): boolean {
    try { this.config.replaceMarker?.write(value); return true; } catch { return false; }
  }
  /** Kdy služba naposledy poslala zavření kontraktu — vyplnění krátce poté je „ručně" (příkaz zavření nenese značku). */
  private readonly flattenSentAt = new Map<string, number>();
  private readonly lastPositionAt = new Map<string, number>();
  private readonly protectiveMismatchSince = new Map<string, number>();
  private readonly protectiveReported = new Set<string>();
  private protectiveTimer: ReturnType<typeof setTimeout> | null = null;
  /** Stav souhlasu; chyba při zjišťování = souhlas neplatí (nikdy výjimka — ta by zablokovala i zavření). */
  private liveEpoch(): number | undefined {
    try { return this.config.liveTrading?.epoch?.(); } catch { return -1; }
  }
  /** Stav brzdy a jeho generace z JEDNOHO čtení (oddělená čtení by mohla spárovat starý stav s novou generací). */
  private liveState(): { problem: string | null; epoch: number | undefined } {
    if (!this.config.liveTrading) return { problem: null, epoch: undefined };
    if (this.config.liveTrading.snapshot) {
      try { return this.config.liveTrading.snapshot(); } catch (error) { return { problem: `souhlas nejde ověřit (${error instanceof Error ? error.message : String(error)})`, epoch: -1 }; }
    }
    const epoch = this.liveEpoch();
    return { problem: this.consentProblem(), epoch };
  }
  private consentProblem(): string | null {
    if (!this.config.liveTrading) return null;
    try { return this.config.liveTrading.problem(); } catch (error) { return `souhlas nejde ověřit (${error instanceof Error ? error.message : String(error)})`; }
  }

  /**
   * Autoritativní čtení zrušeného příkazu: null = zrušen s nulovým plněním; jinak důvod, proč to doložit nejde.
   * Čtení navíc (jen u víc kusů) — zpráva o zrušení sama pozdní dílčí vyplnění nevylučuje.
   */
  private async canceledUnfilled(accountId: number, orderId: string): Promise<string | null> {
    try {
      const lookup = await this.broker.findOrderById(accountId, orderId);
      if (lookup.completeness !== 'authoritative' || !lookup.order) return 'jeho konečný stav nejde ověřit';
      if (lookup.order.status !== 'canceled') return `jeho stav je ${lookup.order.status}`;
      if (lookup.order.filledQuantity !== 0) return `vyplnilo se z něj ${lookup.order.filledQuantity} ks`;
      // Snímek nemusí nést vyplněné množství a zpráva o vyplnění může dorazit až po zrušení: chvíli počkat
      // a ověřit znovu knihu, čerstvá vyplnění a shodu pozice s vyplněními. (Zmírnění, ne důkaz — viz runbook.)
      const symbol = lookup.order.symbol;
      const before = this.positions.get(symbol)?.netQuantity ?? 0;
      await new Promise((resolve) => setTimeout(resolve, this.config.cancelSettleMs ?? 400));
      const again = this.orders.get(orderId);
      if (again && again.filledQuantity !== 0) return `vyplnilo se z něj ${again.filledQuantity} ks`;
      if ((this.positions.get(symbol)?.netQuantity ?? 0) !== before) return 'pozice se po zrušení změnila';
      if (this.broker.executionNet(accountId, symbol) !== before) return 'pozice nesouhlasí s vyplněními';
      return null;
    } catch (error) {
      return `jeho konečný stav nejde ověřit (${error instanceof Error ? error.message : String(error)})`;
    }
  }

  private isLive(): boolean {
    return this.config.liveTrading !== undefined || this.config.systemName !== 'Rithmic Test' || this.broker.environment !== 'demo';
  }

  private consentEndedReported = false;
  /** Samočinné pokusy o zrušení (zastavení i osiřelé přikoupení) — jeden na příkaz za proces, společná evidence. */
  private readonly autoCancelTried = new Set<string>();
  /**
   * Samočinně zrušené příkazy → naposledy ohlášené kumulativní vyplnění. KAŽDÝ další přírůstek (živá exekuce, změna
   * příkazu, snímek po obnově spojení) = blokující incident, pokaždé znovu (Codex 29. 11., 5. kolo, P1-4).
   */
  private readonly autoCanceled = new Map<string, number>();
  private readonly autoCancelFillIds = new Set<string>();
  private autoCancelGrew(orderId: string, filled: number, how: string): void {
    const known = this.autoCanceled.get(orderId);
    if (known === undefined || !(filled > known)) return;
    this.autoCanceled.set(orderId, filled);
    this.blockWith('auto-cancel-late-fill', `příkaz ${orderId}, který služba samočinně zrušila, se přesto vyplnil (${how}; celkem ${filled} ks) — zkontroluj pozici a její SL/TP`);
  }
  /** Přikoupení s ohlášeným nejasným stavem (žádný pokus o zrušení neodešel — nesmí blokovat pozdější pokus). */
  private readonly addUnresolvedReported = new Set<string>();
  /** Souhlas se skutečným účtem skončil a vlastní vstupy dál čekají: ohlásit (jednou), nic nerušit — rozhoduje člověk. */
  private watchConsent(): void {
    if (!this.config.liveTrading) return;
    // Jen hlídání (ohlášení skončeného souhlasu): soubor se nečte při každé události. Před obchodním zápisem se
    // souhlas ověřuje vždy znovu a bez mezipaměti.
    if (this.now() - this.consentWatchAt < 2_000) return;
    this.consentWatchAt = this.now();
    // Vlastník rušení se může měnit za běhu (účet přechází mezi kopírkou a samostatným obchodem, §26 bod 7).
    const cancelMode = typeof this.config.cancelPendingOnStop === 'function' ? this.config.cancelPendingOnStop() : this.config.cancelPendingOnStop;
    const previousRunOnly = cancelMode === 'previous-run';
    const stopReason = (previousRunOnly ? null : this.consentProblem()) ?? (cancelMode && this.sticky !== null ? 'incident z předchozího běhu služby' : null);
    if (stopReason === null) { this.consentEndedReported = false; return; }
    const accountId = this.own();
    const legIds = new Set(accountId === undefined ? [] : this.broker.listBrackets(accountId).flatMap((bracket) => bracket.legs.map((leg) => leg.orderId)));
    const waiting = [...this.orders.values()].filter((order) => !TERMINAL.has(order.status) && isEntryTag(order) && !legIds.has(order.brokerOrderId));
    if (waiting.length === 0) { this.consentEndedReported = false; return; }
    if (cancelMode && this.automation && this.connected && accountId !== undefined && (this.config.accountProblem?.() ?? null) === null) {
      // Stálá služba: jeden pokus o zrušení každého vlastního čekajícího vstupu (nic se neopakuje; evidence pokusů je
      // společná s hlídačem přikoupení). Úspěch až podle konečného stavu v knize — přijetí požadavku ani výsledek
      // adaptéru (při vypršení `undefined`, `filled` bere jako konečný) nestačí (Codex 29. 11., 3. kolo, P1-2).
      for (const order of waiting) {
        if (this.autoCancelTried.has(order.brokerOrderId)) continue;
        this.autoCancelTried.add(order.brokerOrderId);
        if (order.filledQuantity > 0) {
          // Částečně vyplněný vstup se samočinně neruší: zachování SL/TP vyplněné části po zrušení zbytku není u Rithmicu
          // ověřené (stejně jako C12). Blokující incident — zbytek zruš ručně (Zrušit v appce jde i při zastavení).
          this.blockWith('stop-partial-entry', `vstup ${order.brokerOrderId} je po zastavení (${stopReason}) vyplněný ${order.filledQuantity} z ${order.quantity} ks a zbytek dál pracuje — zbytek zruš ručně a zkontroluj SL/TP`);
          continue;
        }
        void this.cancelAndConfirm(accountId, order).then((outcome) => {
          if (outcome === 'canceled') {
            this.incidents.push({ kind: 'stop-cancelled', message: `čekající vstup ${order.brokerOrderId} jsem po zastavení (${stopReason}) zrušil`, at: this.now() });
            if (this.incidents.length > 30) this.incidents.shift();
            this.changed();
            return;
          }
          this.blockWith('stop-cancel-failed', `čekající vstup ${order.brokerOrderId} se po zastavení (${stopReason}) nepodařilo zrušit (${outcome}) — zkontroluj pozici a příkaz zruš ručně, jinak se může vyplnit`);
        });
      }
    }
    if (this.consentEndedReported) return;
    this.consentEndedReported = true;
    this.incidents.push({ kind: 'consent-ended-entries-working', message: `obchod na skutečném účtu stojí (${stopReason}) a čeká ${waiting.length} vstup(ů) — zruš je, jinak se mohou vyplnit`, at: this.now() });
    if (this.incidents.length > 20) this.incidents.shift();
  }

  /**
   * Jediná cesta k blokaci: nová karta NIKDY nepřepíše jinou nepotvrzenou — zařadí se a ukáže po jejím potvrzení
   * (Codex 29. 11., 4. kolo, P2: pozdější incident adaptéru dřív kartu přepsal a po potvrzení blokace zmizela).
   */
  private setBlocked(text: string, symbol = ''): void {
    if (this.blocked === null) { this.blocked = text; return; }
    if (this.blocked === text || this.pendingBlocks.some((item) => item.text === text)) return;
    this.pendingBlocks.push({ text, symbol });
  }
  /** Blokující incident (nový se nepřepíše přes jiný nepotvrzený — čeká ve frontě karet). */
  private blockWith(kind: string, message: string): void {
    this.incidents.push({ kind, message, at: this.now() });
    if (this.incidents.length > 30) this.incidents.shift();
    this.setBlocked(`${kind}: ${message}`.slice(0, 240));
    this.changed();
  }
  /**
   * Jeden samočinný pokus o zrušení vlastního příkazu; výsledek jen podle konečného stavu v knize.
   * 'canceled' = zrušen bez dalšího vyplnění; jinak popis, proč to doložit nejde.
   */
  private cancelAndConfirm(accountId: number, order: BrokerOrder): Promise<string> {
    const filledBefore = order.filledQuantity;
    return this.broker.cancelOrder(accountId, order.brokerOrderId).then(async () => {
      const deadline = this.now() + (this.config.moveConfirmMs ?? 1_500);
      for (;;) {
        const current = this.orders.get(order.brokerOrderId);
        if (current && TERMINAL.has(current.status)) {
          if (current.status === 'canceled' && current.filledQuantity === filledBefore) {
            // Zpráva o zrušení může předběhnout exekuci (změřeno, rithmicBrokerRegression): u víc kusů autoritativní
            // čtení, a každé pozdější vyplnění tohoto příkazu = blokující incident (Codex 29. 11., 4. kolo, P1-5).
            if (order.quantity > 1) { const problem = await this.canceledUnfilled(accountId, order.brokerOrderId); if (problem) return problem; }
            this.autoCanceled.set(order.brokerOrderId, current.filledQuantity);
            return 'canceled';
          }
          return current.filledQuantity > filledBefore ? `mezitím se vyplnilo ${current.filledQuantity - filledBefore} ks` : `skončil stavem ${current.status}`;
        }
        if (this.now() >= deadline) return 'zrušení není potvrzené stavem';
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }, (error: unknown) => (error instanceof Error ? error.message : String(error)));
  }

  /** Pravidelná kontrola souhlasu (volá server): vypršení se musí ohlásit i na klidném účtu. */
  checkConsent(): void {
    const before = this.incidents.length;
    this.consentWatchAt = 0; // výslovná pravidelná kontrola se neomezuje
    this.watchConsent();
    if (this.incidents.length !== before) this.changed();
  }

  /** Částečné zavření jednoho vstupu, jehož výstup nebyl do lhůty potvrzen: dokončí se podle stavu výstupního příkazu. */
  /** Poslední zápis posunu SL/TP na kontraktu — dělení vstupu nesmí vyjít z ceny, kterou posun teprve mění. */
  private readonly lastLegWriteAt = new Map<string, number>();
  private readonly splitRunning = new Map<string, Promise<void>>();
  /** Běžící přikoupení se zvětšením samostatného SL: kontrakt → číslo SL (hlídač nesouladu ho po dobu toku nehlásí). */
  private readonly stopGrowRunning = new Map<string, string>();
  /** Značku smaže jen tehdy, když patří právě tomuto přikoupení (nesmí smazat značku jiné změny ochrany). */
  private clearGrowMarker(entryTag: string): void {
    try { if (this.config.replaceMarker?.read()?.grow?.entryTag === entryTag) this.setReplaceMarker(null); } catch { /* značka zůstane → ohlásí se při startu */ }
  }
  private readonly pendingResize = new Map<string, { entryId: string; exitTag: string; expectNet: number; at?: number }>();
  private watchPendingResize(): void {
    const accountId = this.own();
    if (accountId === undefined) return;
    for (const [symbol, item] of this.pendingResize) {
      const exit = [...this.orders.values()].find((order) => order.tag === item.exitTag);
      if (!exit) continue;
      // Vyplněný výstup je prokázané vyplnění mimo nohy — zapíše se vždy, ať je pozice mezitím jakákoli
      // (např. zbylý kus mezitím zavřel SL); jinak by záznam ochrany zůstal navždy s expozicí navíc.
      if (exit.status === 'filled') {
        this.pendingResize.delete(symbol);
        void this.broker.endBracketResize(accountId, item.entryId, exit.filledQuantity).then(() => { this.clearResizeMarker(item.exitTag); }).catch(() => undefined);
      } else if (exit.status === 'rejected' || exit.status === 'canceled') {
        this.pendingResize.delete(symbol);
        void this.broker.endBracketResize(accountId, item.entryId, exit.filledQuantity).then(() => { this.clearResizeMarker(item.exitTag); }).catch(() => undefined);
      }
    }
  }
  /** Značku smaže jen tehdy, když patří právě tomuto dělení (nesmí smazat značku jiné, běžící výměny ochrany). */
  private clearResizeMarker(exitTag: string): void {
    try { if (this.config.replaceMarker?.read()?.resize?.exitTag === exitTag) this.setReplaceMarker(null); } catch { /* značka zůstane → ohlásí se při startu */ }
  }
  private readonly addFlatSince = new Map<string, number>();
  private addTimer: ReturnType<typeof setTimeout> | null = null;
  private automation = false;
  /** Povolí samočinné zápisy služby (dnes jen zrušení čekajícího přikoupení). Volá spouštěč po potvrzení účtu. */
  /** Is it safe for the local service to leave this account for a requested maintenance restart? */
  canRestart(symbol: string, options?: { ignoreBlockedKind?: string }): boolean {
    const state = this.state();
    // `ignoreBlockedKind`: jen pro posouzení ukončení — nepotvrzený incident z minula sám o sobě není riziko účtu.
    const ignored = (text: string) => Boolean(options?.ignoreBlockedKind && text.startsWith(`${options.ignoreBlockedKind}:`));
    // I karty čekající ve frontě (nová blokace nepřepíše nepotvrzenou — zařadí se).
    const blocked = (state.blocked !== null && !ignored(state.blocked)) || this.pendingBlocks.some((item) => !ignored(item.text));
    return this.connected && state.connected && !state.halted && state.accountId !== null && !blocked
      && !state.positions.length && !state.orders.length && !state.brackets.length
      && !this.reserved.size && !this.legsUncertain.size && !this.legsMoving.size
      && !this.pendingResize.size && !this.splitRunning.size && !this.stopGrowRunning.size
      && !this.broker.hasPendingWrites(state.accountId, symbol) && this.broker.executionNet(state.accountId, symbol) === 0
      && this.broker.unresolvedBracketTags(state.accountId, symbol).length === 0;
  }

  enableAutomation(): void {
    this.automation = true;
    this.watchPendingAdds();
  }
  /**
   * Pozice se zavřela a čekající přikoupení dál pracuje → zrušit (jeden zápis na příkaz, nic se neopakuje).
   * Zavření musí být potvrzené z obou stran: pozice podle brokera i podle potvrzených vyplnění je nula.
   * Když zrušení neprojde, je to incident a nové vstupy stojí — čekající přikoupení se může vyplnit.
   */
  private watchPendingAdds(): void {
    const accountId = this.own();
    // Samočinný zápis jen když ho spouštěč výslovně povolil (až po potvrzení účtu obsluhou; v režimu jen pro čtení nikdy).
    if (accountId === undefined || !this.connected || !this.automation || (this.config.pendingAdd !== true && this.config.pendingAddWatch !== true)) return;
    if ((this.config.accountProblem?.() ?? null) !== null) return; // cizí / nejasný účet: žádná automatika
    for (const order of this.orders.values()) {
      if (TERMINAL.has(order.status) || !order.tag?.startsWith(ADD_TAG) || this.autoCancelTried.has(order.brokerOrderId)) continue;
      if ((this.positions.get(order.symbol)?.netQuantity ?? 0) !== 0) { this.addFlatSince.delete(order.brokerOrderId); continue; }
      if (this.broker.executionNet(accountId, order.symbol) !== 0) {
        // Kniha říká nula, potvrzená vyplnění ještě ne: zkusit znovu vlastním časovačem (na klidném účtu jiná událost
        // nepřijde). Když se to do 5 s nesrovná, je to incident — přikoupení pracuje a pozice nejspíš není.
        const since = this.addFlatSince.get(order.brokerOrderId) ?? this.now();
        this.addFlatSince.set(order.brokerOrderId, since);
        if (this.now() - since >= 5_000) {
          if (this.addUnresolvedReported.has(order.brokerOrderId)) continue; // ohlášeno; po srovnání stavu se zkusí zrušit
          this.addUnresolvedReported.add(order.brokerOrderId);
          this.blockWith('pending-add-unresolved', `pozice na ${order.symbol} vypadá zavřená, ale potvrzená vyplnění to nedokládají — čekající přikoupení ${order.brokerOrderId} dál pracuje; ověř stav a zruš ho ručně`);
        } else if (!this.addTimer) {
          this.addTimer = setTimeout(() => { this.addTimer = null; this.watchPendingAdds(); }, 500);
          (this.addTimer as { unref?: () => void }).unref?.();
        }
        continue;
      }
      this.autoCancelTried.add(order.brokerOrderId);
      void this.cancelAndConfirm(accountId, order).then((outcome) => {
        if (outcome === 'canceled' && (this.orders.get(order.brokerOrderId)?.filledQuantity ?? 0) === 0) {
          this.incidents.push({ kind: 'pending-add-cancelled', message: `pozice na ${order.symbol} se zavřela — čekající přikoupení jsem zrušil`, at: this.now() });
          if (this.incidents.length > 30) this.incidents.shift();
          this.changed();
          return;
        }
        this.blockWith('pending-add-cancel-failed', `pozice na ${order.symbol} je zavřená, ale čekající přikoupení ${order.brokerOrderId} se nepodařilo zrušit (${outcome === 'canceled' ? 'přikoupení se mezitím vyplnilo — zkontroluj pozici a její SL/TP' : outcome}) — zruš ho ručně, jinak může otevřít novou pozici`);
      });
    }
  }

  private watchProtective(): void {
    this.watchConsent();
    this.watchPendingAdds();
    this.watchPendingResize();
    const grace = this.config.protectiveGraceMs ?? 3_000;
    let recheckIn: number | null = null;
    for (const order of this.orders.values()) {
      if (!order.tag?.startsWith(PROTECT_TAG)) continue;
      const id = order.brokerOrderId;
      // Právě běží přikoupení se zvětšením tohoto SL: menší SL než pozice je po dobu toku očekávaný (tok má vlastní
      // lhůty a incidenty a na konci hlídač spustí znovu). Krytí ostatních příkazů se hlídá dál.
      if (this.stopGrowRunning.get(order.symbol) === id && !TERMINAL.has(order.status)) continue;
      if (TERMINAL.has(order.status)) { this.protectiveMismatchSince.delete(id); this.protectiveReported.delete(id); continue; }
      const net = this.positions.get(order.symbol)?.netQuantity ?? 0;
      const closes = order.side === 'Sell' ? net > 0 : net < 0;
      const open = order.quantity - order.filledQuantity;
      // Vedle vstupů s ochranou kryje samostatný SL jen NEKRYTÝ zbytek pozice: smí být menší (zbytek mohl přibýt
      // vyplněním dalšího vstupu bez ochrany), nikdy větší — to by po spuštění pozici obrátilo.
      const watchAccount = this.own();
      const covered = watchAccount === undefined ? 0 : this.bracketExposure(watchAccount, order.symbol);
      if (closes && covered > 0 && open <= Math.abs(net) - covered) { this.protectiveMismatchSince.delete(id); this.protectiveReported.delete(id); continue; }
      // Shoda obnovena → příští nesoulad se ohlásí znovu.
      if (closes && open === Math.abs(net)) { this.protectiveMismatchSince.delete(id); this.protectiveReported.delete(id); continue; }
      if (this.protectiveReported.has(id)) continue;
      const since = this.protectiveMismatchSince.get(id) ?? this.now();
      this.protectiveMismatchSince.set(id, since);
      const left = grace - (this.now() - since);
      if (left > 0) { recheckIn = recheckIn === null ? left : Math.min(recheckIn, left); continue; }
      this.protectiveReported.add(id);
      this.protectiveMismatchSince.delete(id);
      const what = net === 0 ? 'pracuje bez pozice' : !closes ? 'je na stejné straně jako pozice' : `má ${open} ks, pozice ${Math.abs(net)}`;
      const message = `ochranný příkaz ${id} (${order.symbol}) ${what} — nic neměním, zruš ho nebo zavři pozici ručně`;
      this.incidents.push({ kind: 'protective-order-mismatch', message, at: this.now() });
      if (this.incidents.length > 30) this.incidents.shift();
      this.setBlocked(`protective-order-mismatch: ${message}`.slice(0, 240), '');
    }
    // Součet ochran vstupů proti pozici: každá ochrana se hlídá sama za sebe, ale když pozici zmenší něco
    // zvenčí, obě zůstanou „chráněno" a po spuštění by pozici obrátily. Nic se samo neruší — jen blokace.
    const accountId = this.own();
    if (accountId !== undefined) {
      const symbols = new Set(this.broker.listBrackets(accountId).filter((bracket) => !bracket.closed).map((bracket) => bracket.symbol));
      for (const symbol of symbols) {
        const key = `coverage:${symbol}`;
        // Známé ochrany se počítají i když na kontraktu pracuje příkaz, který služba nezná — neznámo neznamená „žádný přebytek".
        const legs = this.legsOf(accountId, symbol, false);
        const net = this.positions.get(symbol)?.netQuantity ?? 0;
        const open = (list: BrokerOrder[]) => list.reduce((sum, order) => sum + (order.quantity - order.filledQuantity), 0);
        // Části smí mít jen SL nebo jen TP: zvlášť součet SL a zvlášť součet TP by přesah neviděl (část jen se SL +
        // část jen s TP = dvě nesvázané nohy). Počítá se proto součet expozic vstupů — za každý vstup větší ze
        // zbývajícího SL a TP.
        // + samostatný SL nekrytého zbytku (`uiprot-`): kryje jiné kusy než vstupy s ochranou, takže se sčítá.
        const standalone = [...this.orders.values()].filter((order) => order.symbol === symbol && !TERMINAL.has(order.status) && order.tag?.startsWith(PROTECT_TAG))
          .reduce((sum, order) => Math.max(sum, order.quantity - order.filledQuantity), 0);
        const exposure = this.bracketExposure(accountId, symbol) + standalone;
        const over = (legs ? [legs.stops, legs.targets].some((list) => list.length > 0 && open(list) > Math.abs(net)) : false) || exposure > Math.abs(net);
        if (!over) { this.protectiveMismatchSince.delete(key); this.protectiveReported.delete(key); continue; }
        if (this.protectiveReported.has(key)) continue;
        const since = this.protectiveMismatchSince.get(key) ?? this.now();
        this.protectiveMismatchSince.set(key, since);
        const left = grace - (this.now() - since);
        if (left > 0) { recheckIn = recheckIn === null ? left : Math.min(recheckIn, left); continue; }
        this.protectiveReported.add(key);
        this.protectiveMismatchSince.delete(key);
        const message = `SL/TP na ${symbol} mají dohromady víc kusů než pozice (${Math.abs(net)}) — po spuštění by pozici obrátily; nic neměním, zavři pozici nebo příkazy zruš`;
        this.incidents.push({ kind: 'protection-exceeds-position', message, at: this.now() });
        if (this.incidents.length > 30) this.incidents.shift();
        this.setBlocked(`protection-exceeds-position: ${message}`.slice(0, 240), '');
      }
    }
    if (recheckIn !== null && !this.protectiveTimer) {
      this.protectiveTimer = setTimeout(() => {
        this.protectiveTimer = null;
        this.watchProtective();
        this.changed();
      }, recheckIn + 5);
      (this.protectiveTimer as { unref?: () => void }).unref?.();
    }
  }

  /** Stav se rozesílá hned v další mikroúloze — víc změn z jedné zprávy serveru = jedna zpráva appce. */
  private changed(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const state = this.state();
      for (const listener of [...this.listeners]) {
        try {
          listener(state);
        } catch {
          // posluchač nesmí shodit službu
        }
      }
    }, 0);
  }

  state(): LocalExecState {
    const accountId = this.own() ?? null;
    const brackets = accountId === null ? [] : this.broker.listBrackets(accountId);
    const roleOf = new Map<string, { role: 'entry' | 'stop' | 'target'; entryId: string }>();
    for (const bracket of brackets) {
      roleOf.set(bracket.entryId, { role: 'entry', entryId: bracket.entryId });
      // Noha bez známého typu se ukáže jako „other" — čára bez role, posun ji odmítne.
      for (const leg of bracket.legs) if (leg.role !== 'unknown') roleOf.set(leg.orderId, { role: leg.role, entryId: bracket.entryId });
    }
    const orders: LocalExecOrderView[] = [];
    for (const order of this.orders.values()) {
      if (TERMINAL.has(order.status)) continue;
      const known = roleOf.get(order.brokerOrderId);
      // Samostatná ochrana pozice se ukazuje jako SL/TP, ne jako vstup.
      const protective = order.tag?.startsWith(PROTECT_TAG) ? (order.orderType === 'Stop' ? 'stop' as const : order.orderType === 'Limit' ? 'target' as const : 'other' as const) : null;
      // Vstup je jen VLASTNÍ příkaz (značka ui-). Cokoli zadané jinde (jiná platforma) je „other": graf to ukáže
      // jako cizí příkaz jen pro zobrazení, nikdy jako vstup, SL nebo TP této appky.
      const own = isEntryTag(order);
      const role = known?.role ?? protective ?? (own && order.orderType !== 'Unsupported' ? 'entry' : 'other');
      // Vstup: Stop se kreslí na spoušti (burza k němu může hlásit i ochranný limit), Limit na limitní ceně.
      const price = role === 'stop' ? order.stopPrice : role === 'target' ? order.limitPrice : order.stopPrice ?? order.limitPrice;
      orders.push({
        orderId: order.brokerOrderId, symbol: order.symbol, side: order.side, quantity: order.quantity, filledQuantity: order.filledQuantity,
        status: order.status, role, ...(price !== undefined ? { price } : {}),
        orderType: order.orderType, ...(order.limitPrice !== undefined ? { limitPrice: order.limitPrice } : {}), ...(order.stopPrice !== undefined ? { stopPrice: order.stopPrice } : {}),
        ...(role === 'entry' && price !== undefined ? { entryType: order.stopPrice !== undefined ? 'Stop' as const : 'Limit' as const } : {}),
        ...(known && known.role !== 'entry' ? { entryId: known.entryId } : {}), ...(order.tag ? { tag: order.tag } : {}),
        ...(!known && role === 'other' && !order.tag && order.orderType === 'Unsupported' && order.brokerOrderType !== undefined && UNLINKED_LEG_TYPES.has(order.brokerOrderType) ? { bracketLegUnlinked: true as const } : {}),
        ...this.planned(order, brackets.find((bracket) => bracket.entryId === order.brokerOrderId)),
      });
    }
    return {
      seq: (this.seq += 1),
      at: this.now(),
      connected: this.connected && this.broker.isConnected(),
      halted: this.broker.isHalted(),
      environment: this.broker.environment,
      accountId,
      positions: [...this.positions].filter(([, p]) => p.netQuantity !== 0).map(([symbol, p]) => ({ symbol, ...p })),
      orders,
      brackets: accountId === null ? [] : brackets.filter((b) => !b.closed).map((b) => ({ entryId: b.entryId, symbol: b.symbol, ...this.broker.bracketState(accountId, b.entryId) })),
      incidents: [...this.incidents],
      closes: [...this.closes],
      // Pořadí: nejdřív poslední (nebo otevřený) obchod každého kontraktu, pak dřívější zavřené od nejnovějšího —
      // starší appka bere první záznam kontraktu a kreslí jako dřív jen poslední obchod.
      marks: [
        ...[...this.marks].map(([symbol, mark]) => ({ symbol, open: mark.open, fills: [...mark.fills], whole: mark.whole })),
        ...[...this.pastMarks].flatMap(([symbol, trades]) => trades.map((fills) => ({ symbol, open: false, fills: [...fills] }))),
      ],
      rejections: [...this.rejections],
      blocked: this.blocked,
      blockedId: `${this.blockedNonce}:${this.blockedSeq}`,
      maxParts: this.maxParts(),
      bareAdd: this.config.bareAdd === true,
      stopAdd: this.config.stopAdd === true,
      multiEntry: this.config.multiEntry === true,
      multiManage: this.manageMulti(),
    };
  }

  /** Pracující nohy vlastních neuzavřených vstupů s ochranou na kontraktu, podle role. Null = role některého příkazu neznám. */
  private legsOf(accountId: number, symbol: string, strict = true): { stops: BrokerOrder[]; targets: BrokerOrder[]; brackets: Array<{ entryId: string; stopTicks?: number; targetTicks?: number }> } | null {
    const brackets = this.broker.listBrackets(accountId).filter((bracket) => bracket.symbol === symbol && !bracket.closed);
    const stops: BrokerOrder[] = [];
    const targets: BrokerOrder[] = [];
    const known = new Set<string>();
    for (const bracket of brackets) {
      known.add(bracket.entryId);
      for (const leg of bracket.legs) {
        const order = this.orders.get(leg.orderId);
        if (!order || TERMINAL.has(order.status)) continue;
        if (leg.role === 'unknown') { if (strict) return null; continue; }
        known.add(leg.orderId);
        (leg.role === 'stop' ? stops : targets).push(order);
      }
    }
    // Každý pracující příkaz kontraktu musí být známý (vstup nebo noha vlastní ochrany).
    for (const order of this.orders.values()) {
      if (!strict || order.symbol !== symbol || TERMINAL.has(order.status) || known.has(order.brokerOrderId)) continue;
      // Víc vstupů (`multiEntry`): vlastní vstup BEZ ochrany (čekající Limit/Stop, tržní na cestě) je také známý příkaz.
      // Typ „Unsupported" má v knize vstup s ochranou: bez záznamu ochrany (např. po restartu) ho služba NEZNÁ.
      if (this.manageMulti() && isEntryTag(order) && order.orderType !== 'Unsupported') continue;
      // Samostatný SL nekrytého zbytku (jen Stop) je vlastní známý příkaz — nesmí zablokovat posun noh ostatních částí.
      if (this.manageMulti() && order.tag?.startsWith(PROTECT_TAG) && order.orderType === 'Stop') continue;
      return null;
    }
    return { stops, targets, brackets };
  }

  private positionMatches(accountId: number, symbol: string, expected: unknown): boolean {
    if (expected === undefined) return true; // Older local clients do not send the displayed position.
    if (typeof expected !== 'string') return false;
    const net = this.positions.get(symbol)?.netQuantity ?? 0;
    const ids = net === 0 ? [] : this.broker.listBrackets(accountId)
      .filter(b => b.symbol === symbol && !b.closed && this.broker.bracketState(accountId, b.entryId).state === 'protected')
      .map(b => b.entryId);
    return expected === JSON.stringify([net, ids.sort()]);
  }

  /**
   * Proč teď NEJDE přikoupit (null = jde). Jen do pozice, kterou CELOU kryjí vlastní vstupy s ochranou (každý ve
   * stavu „chráněno"), se SL i TP částí nejvýš o skluz od sebe, a přikoupení nese jednu z těchto cen. Nic se po
   * vyplnění nesrovnává — každá část má vlastní ochranu na své množství. Zvlášť (vypínač `bareAdd`): pozice bez
   * jakékoli ochrany a příkazu jde zvětšit Marketem bez SL/TP.
   */
  private scaleInProblem(accountId: number, symbol: string, side: OrderSide, stopPrice: number | undefined, targetPrice: number | undefined, ownTag: string | null, orderType: string = 'Market', bareRun = false): string | null {
    const net = this.positions.get(symbol)?.netQuantity ?? 0;
    if (net === 0) return 'pozice se mezitím zavřela — přikoupení neodesílám';
    if ((side === 'Buy') !== (net > 0)) return 'vstup proti otevřené pozici nejde — pozici zavři';
    // Rychlá řada tržních vstupů bez SL/TP (viz `onlyBareMarkets`): nečeká se na usazení pozice ani na předchozí příkaz.
    if (bareRun) return this.onlyBareMarkets(symbol, ownTag) ? null : 'na kontraktu mezitím přibyl jiný příkaz — přikoupení neodesílám';
    if ([...this.reserved].some(([reservedTag, item]) => item.symbol === symbol && reservedTag !== ownTag)) return 'na cestě je jiný příkaz tohoto kontraktu — přikoupení teď nejde';
    this.fillsAhead = this.fillsAhead.filter((fill) => this.now() - fill.at < 5_000);
    if (this.fillsAhead.some((fill) => fill.symbol === symbol)) return 'pozice se právě mění (čerstvé vyplnění) — přikup za okamžik';
    const filledAt = this.lastFillAt.get(symbol);
    if (filledAt !== undefined && ((this.lastPositionAt.get(symbol) ?? 0) < filledAt || this.now() - filledAt < (this.config.positionSettleMs ?? 1_000))) {
      return 'pozice se právě mění (čerstvé vyplnění) — přikup za okamžik';
    }
    // Jiný vstup s ochranou, o kterém broker ještě nedal vědět (i z doby před restartem služby).
    if (this.broker.unresolvedBracketTags(accountId, symbol).some((pendingTag) => pendingTag !== ownTag)) return 'jiný vstup s ochranou ještě není potvrzený — přikoupení teď nejde';
    if (this.legsUncertain.has(symbol)) return 'poslední posun SL/TP skončil nejistě — nejdřív ověř ceny u brokera a potvrď incident';
    // Posun více noh trvá u víc částí i sekundy: nová část by vznikla na staré ceně a posun by skončil incidentem.
    if (this.legsMoving.has(symbol)) return 'posun SL/TP právě běží — přikup, až doběhne';
    const legs = this.legsOf(accountId, symbol);
    if (!legs) return 'na kontraktu pracuje příkaz, který služba nezná — přikoupení nejde';
    // Dřívější obchody, které už skončily (jen ještě nejsou trvale uzavřené), se nepočítají. Při zkoušce výměny
    // čekajícího přikoupení se nepočítá ani nahrazovaný vstup (do skutečného zápisu bude zrušený).
    legs.brackets = legs.brackets.filter((bracket) => bracket.entryId !== this.replaceDryRun && this.broker.bracketState(accountId, bracket.entryId).state !== 'done');
    if (legs.brackets.length === 0) {
      // Holá pozice (žádný pracující příkaz na kontraktu — to už ověřil `legsOf`): přikoupení bez SL/TP ji jen zvětší.
      // Ochrana se pak zadává na CELOU pozici (pár SL+TP), takže není co srovnávat. Se SL/TP by vznikla pozice
      // chráněná jen zčásti — to služba nepustí.
      if (this.config.bareAdd !== true) return 'pozice nemá SL a TP ze vstupu — přikoupit jde jen do pozice se SL i TP';
      if (stopPrice !== undefined || targetPrice !== undefined) return 'pozice nemá SL a TP — přikoupit do ní jde jen bez SL/TP (ochranu pak přidej na celou pozici)';
      // Čekající přikoupení bez ochrany služba zatím neumí vyměnit ani posunout → jen Market.
      if (orderType !== 'Market') return 'do pozice bez SL/TP jde přikoupit jen Marketem';
      if (legs.stops.length > 0 || legs.targets.length > 0
        || [...this.orders.values()].some((order) => order.symbol === symbol && !TERMINAL.has(order.status) && order.brokerOrderId !== this.replaceDryRun && (ownTag === null || order.tag !== ownTag))) {
        return 'na kontraktu pracují příkazy — přikoupit bez SL/TP jde jen do pozice bez příkazů';
      }
      if (this.broker.executionNet(accountId, symbol) !== net) return 'pozice zatím nesouhlasí s vyplněními — přikup za okamžik';
      return null;
    }
    // Strop částí (každá s vlastní ochranou): posun SL/TP znamená tolik zápisů po sobě, kolik je částí.
    const maxParts = this.maxParts();
    if (legs.brackets.length >= maxParts) return `pozice už má ${legs.brackets.length} ${legs.brackets.length === 1 ? 'část' : legs.brackets.length < 5 ? 'části' : 'částí'} — další přikoupení služba nepustí (strop ${maxParts})`;
    // Pozice jen se SL ze vstupu (bez TP — Filip tak obchoduje, 9.–10. 12. 2026): přikoupit jde se stejným SL a bez TP.
    // Všechny části musí být stejného druhu (buď SL+TP, nebo jen SL) — smíšené by posun SL/TP nesrovnal.
    const stopOnly = legs.brackets.every((bracket) => bracket.stopTicks !== undefined && bracket.targetTicks === undefined);
    for (const bracket of legs.brackets) {
      if (bracket.stopTicks === undefined) return 'pozice nemá SL ze vstupu — přikoupit jde jen do pozice se SL';
      if (!stopOnly && bracket.targetTicks === undefined) return 'části pozice mají různou ochranu (některé bez TP) — přikoupení nejde';
      const state = this.broker.bracketState(accountId, bracket.entryId).state;
      if (state !== 'protected') return state === 'entry-working' ? 'čeká jiný vstup — přikoupení teď nejde' : 'ochrana pozice není úplná — přikoupení nejde';
    }
    // Každá ochrana má potvrzené nohy obou druhů na opačné straně než pozice; nic nepotvrzeného. Vstup vyplněný po
    // částech (Filip 8. 12. 2026: 4 + 1) má od Rithmicu víc sad SL/TP — platí, když SL i TP téže ochrany kryjí stejné
    // množství (každá sada je svázaný pár). Krytí celé pozice a rozptyl cen se kontrolují níže.
    const exitSide: OrderSide = net > 0 ? 'Sell' : 'Buy';
    for (const list of [legs.stops, legs.targets]) {
      if (list.some((order) => order.status !== 'working' || order.side !== exitSide)) return 'ochrana pozice není v očekávaném tvaru — přikoupení nejde';
    }
    const remaining = (order: BrokerOrder) => order.quantity - order.filledQuantity;
    const legSets = this.broker.listBrackets(accountId).filter((bracket) => legs.brackets.some((item) => item.entryId === bracket.entryId));
    if (legSets.length !== legs.brackets.length) return 'ochrana pozice není v očekávaném tvaru — přikoupení nejde';
    let counted = 0;
    for (const bracket of legSets) {
      const working = (role: 'stop' | 'target') => bracket.legs.filter((leg) => leg.role === role).map((leg) => this.orders.get(leg.orderId))
        .filter((order): order is BrokerOrder => order !== undefined && !TERMINAL.has(order.status));
      const stops = working('stop');
      const targets = working('target');
      if (stops.length === 0 || (stopOnly ? targets.length !== 0 : targets.length === 0)) return 'ochrana pozice není v očekávaném tvaru — přikoupení nejde';
      if (!stopOnly && stops.reduce((sum, order) => sum + remaining(order), 0) !== targets.reduce((sum, order) => sum + remaining(order), 0)) return 'SL a TP části pozice nekryjí stejné množství — přikoupení nejde';
      counted += stops.length + targets.length;
    }
    // Všechny nohy na kontraktu patří některé z těchto ochran (nic navíc).
    if (counted !== legs.stops.length + legs.targets.length) return 'ochrana pozice není v očekávaném tvaru — přikoupení nejde';
    const open = (list: BrokerOrder[]) => list.reduce((sum, order) => sum + (order.quantity - order.filledQuantity), 0);
    if (open(legs.stops) !== Math.abs(net) || (stopOnly ? legs.targets.length !== 0 : open(legs.targets) !== Math.abs(net))) return 'SL/TP nekryjí celou pozici — přikoupení nejde';
    const stopAt = new Set(legs.stops.map((order) => order.stopPrice));
    const targetAt = new Set(legs.targets.map((order) => order.limitPrice));
    // Ochrana části se u burzy počítá od ceny VYPLNĚNÍ, takže přikoupení Marketem skončí o skluz vedle (změřeno).
    // Malý rozptyl cen mezi částmi proto další přikoupení nezastaví; větší rozdíl ano (nejdřív srovnat posunem).
    const tolerance = (this.config.scaleInSpreadTicks ?? 8) * (this.config.symbols[symbol]?.tickSize ?? 0) + 1e-9;
    const tight = (set: Set<number | undefined>): boolean => {
      const values = [...set].filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
      return values.length === set.size && values.length > 0 && Math.max(...values) - Math.min(...values) <= tolerance;
    };
    if (stopOnly) {
      if (!tight(stopAt)) return 'SL částí pozice se liší víc, než dovoluje skluz — nejdřív je srovnej posunem';
      if (targetPrice !== undefined) return 'pozice má jen SL — přikoupení musí mít stejný SL a žádný TP (TP pak přidej na celou pozici)';
      if (stopPrice === undefined || !stopAt.has(stopPrice)) return `přikoupení musí mít SL pozice (SL ${[...stopAt].join(' / ')})`;
      return null;
    }
    if (!tight(stopAt) || !tight(targetAt)) return 'SL nebo TP částí pozice se liší víc, než dovoluje skluz — nejdřív je srovnej posunem';
    if (stopPrice === undefined || targetPrice === undefined || !stopAt.has(stopPrice) || !targetAt.has(targetPrice)) {
      return `přikoupení musí mít SL a TP pozice (SL ${[...stopAt].join(' / ')}, TP ${[...targetAt].join(' / ')})`;
    }
    return null;
  }

  /**
   * Je na kontraktu jen řada vlastních tržních vstupů bez SL/TP (nebo vůbec nic)? Žádná ochrana, žádný čekající
   * Limit/Stop, žádný cizí příkaz, žádná výměna ochrany na cestě. Jen tehdy smí další takový vstup odejít hned.
   */
  private onlyBareMarkets(symbol: string, ownTag: string | null = null): boolean {
    if (this.legsMoving.has(symbol) || this.legsUncertain.has(symbol)) return false;
    for (const order of this.orders.values()) {
      if (order.symbol !== symbol || TERMINAL.has(order.status)) continue;
      if (order.orderType !== 'Market' || !order.tag?.startsWith('ui-') || order.tag.startsWith(ADD_TAG) || order.tag.startsWith('ui-red-')) return false;
    }
    for (const [tag, item] of this.reserved) {
      if (item.symbol !== symbol || tag === ownTag) continue;
      if (item.bareMarket !== true) return false;
    }
    return true;
  }

  /**
   * Proč teď NEJDE holý Market rychlé řady (null = jde). Volá se jen když `onlyBareMarkets` platí, tedy všechny
   * pracující příkazy kontraktu jsou vlastní tržní bez SL/TP. Počítá se PODEPSANĚ a ze dvou zdrojů pozice
   * (potvrzená vyplnění × kniha pozic — kniha bývá po vyplnění chvíli pozadu): příkaz musí vyjít pro oba.
   * - vstup / přikoupení: žádný zdroj nesmí ukazovat pozici na opačné straně; nejhorší možná pozice po vyplnění
   *   všeho, co je na cestě na TÉŽE straně, nesmí přesáhnout strop ani limit RMS;
   * - `reduceOnly` (odebrání): oba zdroje musí ukazovat pozici proti příkazu a po vyplnění všeho, co je na cestě
   *   na straně příkazu, nesmí pozice přejít přes nulu. Příkazy na cestě na opačné straně se nepočítají (kdyby je
   *   burza odmítla, odebrání by pozici otočilo). Jedním příkazem ani rychlým dvojklepem tedy pozici otočit nejde.
   */
  private quickMarketProblem(accountId: number, symbol: string, side: OrderSide, quantity: number, reduceOnly: boolean, expected: unknown): string | null {
    const exec = this.broker.executionNet(accountId, symbol);
    if (exec === null) return 'pozice není ověřená vyplněními — příkaz neodesílám';
    const book = this.positions.get(symbol)?.netQuantity ?? 0;
    const freshOwnFill = this.now() - (this.lastBareFillAt.get(symbol) ?? Number.NEGATIVE_INFINITY) < QUICK_FRESH_MS;
    // Nesoulad zdrojů smí vysvětlit jen čerstvé vyplnění VLASTNÍHO holého Marketu; jinak platí dosavadní odmítnutí.
    if (exec !== book && !freshOwnFill) return 'Pozice a potvrzená vyplnění se zatím neshodují — příkaz neodesílám.';
    const onWay = (which: OrderSide): number => {
      let sum = 0;
      for (const order of this.orders.values()) {
        if (order.symbol === symbol && !TERMINAL.has(order.status) && order.side === which) sum += order.quantity - order.filledQuantity;
      }
      for (const [reservedTag, item] of this.reserved) {
        if (item.symbol === symbol && item.side === which && ![...this.orders.values()].some((order) => order.tag === reservedTag)) sum += item.quantity;
      }
      return sum;
    };
    const buys = onWay('Buy');
    const sells = onWay('Sell');
    // Zobrazená pozice se porovnává jako u každého vstupu — kromě vlastní čerstvé aktivity (příkaz na cestě nebo
    // právě vyplněný), kdy appka svá vyplnění ještě vidět nemohla. Odebrání nese úmysl stranou a `reduceOnly`.
    if (!reduceOnly && buys + sells === 0 && !freshOwnFill && !this.positionMatches(accountId, symbol, expected)) return 'Pozice se od zobrazení změnila — vstup neodešel.';
    if (this.config.quantityLimits && (
      [...this.positions].some(([other, position]) => other !== symbol && position.netQuantity !== 0)
      || [...this.orders.values()].some((order) => order.symbol !== symbol && !TERMINAL.has(order.status))
    )) return 'Na účtu je další kontrakt s pozicí nebo příkazem. Zbývající společný limit RMS není ověřený.';
    const limits = this.config.quantityLimits ? this.config.quantityLimits() : undefined;
    if (limits === null) return 'Limity účtu a produktu RMS nejsou ověřené.';
    if (limits && quantity > limits.order) return `Příkaz přesahuje limit RMS ${limits.order} ks.`;
    const low = Math.min(exec, book);
    const high = Math.max(exec, book);
    const highest = high + buys + (side === 'Buy' ? quantity : 0);
    const lowest = low - sells - (side === 'Sell' ? quantity : 0);
    // Vstup s ochranou, jehož nohy teď nepracují (ještě nedorazily, zrušené, nejisté), vypadá jako holá pozice —
    // holý Market vedle něj by rozhodil jeho účtování. Platí pro celou rychlou řadu, nejen pro odebrání.
    if (this.broker.unresolvedBracketTags(accountId, symbol).length > 0
      || this.broker.listBrackets(accountId).some((bracket) => bracket.symbol === symbol && !bracket.closed && this.broker.bracketState(accountId, bracket.entryId).state !== 'done')) {
      return reduceOnly ? 'pozice patří ke vstupu s ochranou — odebrat takto nejde, použij Zavřít' : 'na kontraktu je vstup s ochranou, který ještě není uzavřený — holý Market teď neodesílám';
    }
    if (reduceOnly) {
      if (side === 'Sell' ? low <= 0 : high >= 0) return 'není z čeho odebrat — pozice na této straně není (nebo ještě není potvrzená)';
      if (side === 'Sell' ? lowest < 0 : highest > 0) {
        const room = side === 'Sell' ? low - sells : -high - buys;
        return room > 0 ? `odebrat jde nejvýš ${room} ks — víc by pozici otočilo` : 'odebrání už je na cestě — další by pozici otočilo';
      }
      return null;
    }
    if (side === 'Buy' ? low < 0 : high > 0) return 'pozice je na opačné straně, než appka ukazovala — vstup neodešel';
    // Vlastní příkaz na OPAČNÉ straně je teprve na cestě: vstup proti němu by s ním jen vyměnil poplatky, a kdyby ho
    // burza odmítla, zůstala by pozice, kterou nikdo nezamýšlel. Počkat na jeho výsledek.
    if (side === 'Buy' ? sells > 0 : buys > 0) return 'na cestě je vlastní příkaz na opačné straně — počkej na jeho výsledek';
    const exposure = side === 'Buy' ? highest : -lowest;
    if (limits && exposure > (side === 'Buy' ? limits.buy : limits.sell)) return `Pozice by přesáhla limit RMS ${side === 'Buy' ? limits.buy : limits.sell} ks.`;
    const maxPosition = this.config.maxPosition ?? this.config.maxQuantity;
    if (exposure > maxPosition) return `pozice by přesáhla strop ${maxPosition} (potvrzeno ${Math.max(Math.abs(low), Math.abs(high))}, na cestě ${side === 'Buy' ? buys : sells})`;
    return null;
  }

  /**
   * Proč teď NEJDE další vstup do otevřené pozice v režimu `multiEntry` (null = jde). SL/TP vstupu se neporovnávají
   * s pozicí — každá část je samostatná. Zůstávají jen podmínky, které chrání účtování: strana pozice, usazení pozice
   * po čerstvém vyplnění, žádný nejistý nebo běžící posun noh, žádný příkaz, který služba nezná, žádná samostatná
   * ochrana (kontroluje se dřív) a strop počtu vstupů s ochranou.
   */
  /**
   * Přikoupení do pozice se samostatným SL (`stopAdd`, Filip 7. 12. 2026): smí jen holý Market na stranu pozice, kterou
   * kryje PRÁVĚ jeden vlastní samostatný SL (Stop, pracuje, nic vyplněno) přesně na celé množství, a na kontraktu nic
   * jiného nepracuje ani není na cestě. Výsledek: `stop` = SL, který se po vyplnění zvětší; `problem` = důvod odmítnutí
   * (`null` = funkce se netýká, platí dosavadní odmítnutí). Volá se při přijetí i těsně před zápisem (`ownTag`).
   */
  private stopAddAdmission(accountId: number, symbol: string, side: OrderSide, quantity: number, orderType: string,
    stopPrice: number | undefined, targetPrice: number | undefined, reduceOnly: boolean, route: LocalExecRoute | undefined, ownTag: string | null,
    /** Kontrola těsně před zápisem uvnitř vlastního toku (vlastní zámek a rozběhnutý tok se nepočítají). */
    inFlow = false,
  ): { stop: BrokerOrder; problem?: undefined } | { stop?: undefined; problem: string | null } {
    if (this.config.stopAdd !== true || reduceOnly) return { problem: null };
    const protects = [...this.orders.values()].filter((order) => order.symbol === symbol && !TERMINAL.has(order.status) && order.tag?.startsWith(PROTECT_TAG));
    // Follower kopírky si nic samostatně nepřikupuje (zrcadlení řídí kopírka a zvětšení SL by nezrcadlila).
    if (route === 'copy') return { problem: 'přikoupení se zvětšením SL u followera kopírky nejde' };
    if (orderType !== 'Market' || stopPrice !== undefined || targetPrice !== undefined) {
      return { problem: 'do pozice se samostatným SL jde přikoupit jen Marketem bez SL/TP — SL se pak zvětší na celou pozici' };
    }
    const net = this.positions.get(symbol)?.netQuantity ?? 0;
    if (net === 0) return { problem: 'pozice se mezitím zavřela — přikoupení neodesílám' };
    if ((side === 'Buy') !== (net > 0)) return { problem: 'vstup proti otevřené pozici nejde — pozici zavři' };
    const exitSide: OrderSide = net > 0 ? 'Sell' : 'Buy';
    if (protects.length !== 1 || [...this.reserved.keys()].some((reservedTag) => reservedTag.startsWith(PROTECT_TAG))) return { problem: 'pozice má víc samostatných ochran nebo se ochrana právě zadává — přikoupení nejde' };
    const stop = protects[0];
    if (stop.orderType !== 'Stop' || stop.stopPrice === undefined) return { problem: 'pozice má samostatný TP, ne SL — přikoupení se zvětšením SL nejde' };
    if (stop.status !== 'working' || stop.side !== exitSide || stop.filledQuantity !== 0) return { problem: 'samostatný SL není potvrzený nebo se plní — přikoupení teď nejde' };
    if (stop.quantity !== Math.abs(net)) return { problem: `samostatný SL kryje ${stop.quantity} ks, pozice má ${Math.abs(net)} — přikoupení nejde` };
    // Nic jiného na kontraktu: ani vstup, noha, cizí příkaz, ani záznam ochrany nebo zápis na cestě.
    if ([...this.orders.values()].some((order) => order.symbol === symbol && !TERMINAL.has(order.status) && order.brokerOrderId !== stop.brokerOrderId)) {
      return { problem: 'na kontraktu pracuje i jiný příkaz — přikoupení se zvětšením SL jde jen k pozici, kterou hlídá jen jeden SL' };
    }
    if (this.broker.listBrackets(accountId).some((bracket) => bracket.symbol === symbol && !bracket.closed)
      || this.broker.unresolvedBracketTags(accountId, symbol).some((pendingTag) => pendingTag !== ownTag)) return { problem: 'pozice má i ochranu vstupu — přikoupení se zvětšením SL nejde' };
    if ([...this.reserved].some(([reservedTag, item]) => item.symbol === symbol && reservedTag !== ownTag)) return { problem: 'na cestě je jiný příkaz tohoto kontraktu — přikoupení teď nejde' };
    if (ownTag === null && this.broker.hasPendingWrites(accountId, symbol)) return { problem: 'na kontraktu se ještě potvrzuje jiný zápis — přikoupení teď nejde' };
    if (this.pendingResize.has(symbol) || this.splitRunning.has(symbol) || (!inFlow && (this.stopGrowRunning.size > 0 || this.legsMoving.has(symbol)))) return { problem: 'změna ochrany právě běží — přikup, až doběhne' };
    if (this.legsUncertain.has(symbol) || this.legWriteUnknown) return { problem: 'poslední změna SL/TP skončila nejistě — nejdřív ověř ceny u brokera a potvrď incident' };
    // Posun SL na cestě (jen čeká na ACK): zvětšení by mohlo vrátit starou cenu nebo množství (oponentura 7. 12., nález 1).
    const settle = this.config.moveConfirmMs ?? 1_500;
    if (this.legOpsInFlight > (inFlow ? 1 : 0) || this.now() - this.lastLegOpAt < settle || this.now() - (this.lastLegWriteAt.get(symbol) ?? 0) < settle) {
      return { problem: 'ochrana se právě posouvá — přikup za okamžik' };
    }
    if (this.broker.executionNet(accountId, symbol) !== net) return { problem: 'pozice zatím nesouhlasí s vyplněními — přikup za okamžik' };
    this.fillsAhead = this.fillsAhead.filter((fill) => this.now() - fill.at < 5_000);
    const filledAt = this.lastFillAt.get(symbol);
    if (this.fillsAhead.some((fill) => fill.symbol === symbol)
      || (filledAt !== undefined && ((this.lastPositionAt.get(symbol) ?? 0) < filledAt || this.now() - filledAt < (this.config.positionSettleMs ?? 1_000)))) {
      return { problem: 'pozice se právě mění (čerstvé vyplnění) — přikup za okamžik' };
    }
    // Trh nesmí být u SL: jinak by se SL mohl spustit uprostřed toku (pak zůstanou přikoupené kusy bez ochrany).
    const spec = this.config.symbols[symbol];
    const server = this.config.serverPrice?.(symbol, 'entry') ?? null;
    if (!spec || server === null) return { problem: 'služba nemá čerstvou cenu — přikoupení neodesílám' };
    const gap = Math.round((net > 0 ? server - stop.stopPrice : stop.stopPrice - server) / spec.tickSize);
    const minGap = this.config.stopAddGapTicks ?? 4;
    if (gap < minGap) return { problem: `trh je ${gap} ticků od SL (nejméně ${minGap}) — přikoupení teď neodesílám` };
    // Výsledný SL je jeden příkaz na celou pozici: musí projít stropem jednoho příkazu (služby i RMS).
    const grown = Math.abs(net) + quantity;
    if (grown > this.config.maxQuantity) return { problem: `SL by po přikoupení měl ${grown} ks — víc než strop jednoho příkazu ${this.config.maxQuantity}` };
    if (this.config.quantityLimits) {
      const limits = this.config.quantityLimits();
      if (!limits) return { problem: 'Limity účtu a produktu RMS nejsou ověřené.' };
      if (grown > limits.order) return { problem: `SL by po přikoupení měl ${grown} ks — víc než limit RMS ${limits.order} ks na příkaz` };
    }
    return { stop };
  }

  /**
   * Tok přikoupení se zvětšením samostatného SL (`stopAdd`). Pořadí: nejdřív Market, po POTVRZENÉM vyplnění zvětšení SL
   * (opačné pořadí by při zásahu SL pozici otočilo; přikoupené kusy jsou proto krátce bez ochrany — vědomě přijato).
   * Durable značka před zápisem, nic se neopakuje, každý nejasný konec = incident a blokace nových vstupů. Zvětšení SL
   * snižuje riziko: NEhlídá ho souhlas, nouzové zastavení ani blokace (to by přikoupené kusy nechalo bez ochrany) —
   * jen Zavřít, stav SL a shoda pozice (oponentura 7. 12., nálezy 2, 3, 8, 11).
   */
  /** Počká (nejdéle do `deadline`) na potvrzenou nulovou pozici z knihy i z vyplnění. */
  private async waitFlat(accountId: number, symbol: string, deadline: number): Promise<boolean> {
    for (;;) {
      if ((this.positions.get(symbol)?.netQuantity ?? 0) === 0 && this.broker.executionNet(accountId, symbol) === 0) return true;
      if (this.now() >= deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  private async runStopAdd(input: {
    accountId: number; symbol: string; side: OrderSide; quantity: number; tag: string; stop: BrokerOrder; route: LocalExecRoute | undefined;
    request: import('../brokerPort').BrokerOrderRequest;
    late: () => string | null;
    release: <T>(promise: Promise<T>) => Promise<T>;
  }): Promise<LocalExecResult> {
    const { accountId, symbol, side, quantity, tag, request } = input;
    const stopId = input.stop.brokerOrderId;
    const stopPrice = input.stop.stopPrice!;
    const fromQty = input.stop.quantity;
    const sign = side === 'Buy' ? 1 : -1;
    const brake = this.flattenCount.get(symbol) ?? 0;
    const startedAt = this.now();
    const braked = () => (this.flattenCount.get(symbol) ?? 0) !== brake || (this.flattenSentAt.get(symbol) ?? Number.NEGATIVE_INFINITY) >= startedAt;
    const netNow = () => this.positions.get(symbol)?.netQuantity ?? 0;
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const incident = (kind: string, message: string): LocalExecResult => {
      this.raiseUncertainBlock(kind, message, symbol);
      this.changed();
      return { ok: false, sent: 'unknown', error: message };
    };
    const unprotected = (k: number) => `${k} ${k === 1 ? 'přikoupený kus je' : 'přikoupené kusy jsou'} BEZ ochrany — zavři pozici (Zavřít), nebo SL nastav u brokera na celou pozici`;
    if (!this.setReplaceMarker({ symbol, at: this.now(), grow: { stopId, entryTag: tag, fromQty } })) {
      this.reserved.delete(tag);
      return { ok: false, sent: false, error: 'značku změny ochrany nejde uložit — nic neodesílám' };
    }
    this.stopGrowRunning.set(symbol, stopId);
    this.legsMoving.add(symbol);
    this.legOpsInFlight += 1;
    try {
      // Těsně před zápisem: souhlas, brzda, incident, stropy i podmínky přijetí znovu a z čerstvého stavu.
      const lateProblem = input.late() ?? (() => {
        const again = this.stopAddAdmission(accountId, symbol, side, quantity, 'Market', undefined, undefined, false, input.route, tag, true);
        if (!again.stop) return again.problem ?? 'přikoupení teď nejde';
        return again.stop.brokerOrderId === stopId && again.stop.stopPrice === stopPrice && again.stop.quantity === fromQty ? null : 'samostatný SL se mezitím změnil — přikoupení neodesílám';
      })();
      if (lateProblem) { this.reserved.delete(tag); this.clearGrowMarker(tag); return { ok: false, sent: false, error: lateProblem }; }
      let entryId: string;
      try {
        entryId = (await input.release(this.broker.placeOrder(request))).brokerOrderId;
      } catch (error) {
        if (error instanceof BrokerRequestNotSentError) { this.clearGrowMarker(tag); throw error; }
        return incident('stop-add-entry-uncertain', `přikoupení má neznámý výsledek (${error instanceof Error ? error.message : String(error)}) — SL jsem nezvětšil; ověř pozici u brokera: případné ${unprotected(quantity)}`);
      }
      // 1) Vyplnění potvrzené stavem: příkaz skončil a kniha pozic i vyplnění ukazují původní pozici + vyplněné kusy.
      const fillDeadline = this.now() + (this.config.stopAddConfirmMs ?? 3_000);
      let filled = 0;
      for (;;) {
        if (braked()) {
          // Zavřít: SL se už nezvětšuje. Na potvrzenou nulovou pozici se počká (likvidace se potvrzuje se zpožděním);
          // incident až když do lhůty nepřijde.
          if (await this.waitFlat(accountId, symbol, fillDeadline)) { this.reserved.delete(tag); this.clearGrowMarker(tag); return { ok: false, sent: true, error: 'během přikoupení přišlo Zavřít — pozice je zavřená, SL jsem nezvětšoval' }; }
          return incident('stop-add-braked', 'během přikoupení přišlo Zavřít, ale pozice zatím není potvrzeně zavřená — SL jsem nezvětšoval; ověř pozici u brokera');
        }
        const entry = this.orders.get(entryId) ?? [...this.orders.values()].find((order) => order.tag === tag);
        const net = netNow();
        const exec = this.broker.executionNet(accountId, symbol);
        if (entry && TERMINAL.has(entry.status) && exec !== null && exec === net && net === sign * fromQty + sign * entry.filledQuantity) { filled = entry.filledQuantity; break; }
        if (this.now() >= fillDeadline) {
          return incident('stop-add-unconfirmed', `vyplnění přikoupení není do ${(this.config.stopAddConfirmMs ?? 3_000) / 1000} s potvrzené (pozice ${net}, vyplnění ${exec ?? '?'}) — SL jsem nezvětšil; ${unprotected(quantity)}`);
        }
        await sleep(20);
      }
      if (filled === 0) { this.clearGrowMarker(tag); return { ok: false, sent: true, error: 'přikoupení se nevyplnilo (burza ho zrušila nebo odmítla) — nic se nezměnilo' }; }
      // 2) Těsně před zvětšením: SL pořád pracuje beze změny, nic se nevyplnilo, nepřibyl cizí příkaz, pozice sedí.
      const stop = this.orders.get(stopId);
      const target = fromQty + filled;
      if (braked()) {
        if (await this.waitFlat(accountId, symbol, this.now() + (this.config.stopAddConfirmMs ?? 3_000))) { this.clearGrowMarker(tag); return { ok: false, sent: true, error: 'během přikoupení přišlo Zavřít — pozice je zavřená, SL jsem nezvětšoval' }; }
        return incident('stop-add-braked', 'během přikoupení přišlo Zavřít, ale pozice zatím není potvrzeně zavřená — SL jsem nezvětšoval; ověř pozici u brokera');
      }
      if (!stop || stop.status !== 'working' || stop.filledQuantity !== 0) {
        return incident('stop-add-stop-ended', `samostatný SL během přikoupení skončil nebo se plní (${stop?.status ?? 'neznámý'}) — nezvětšuji ho; ověř pozici: ${unprotected(filled)}`);
      }
      if (stop.stopPrice !== stopPrice || stop.quantity !== fromQty) {
        return incident('stop-add-stop-changed', `samostatný SL se během přikoupení změnil (${stop.quantity} ks @ ${stop.stopPrice ?? '?'}) — nezvětšuji ho; ověř ochranu: ${unprotected(filled)}`);
      }
      if ([...this.orders.values()].some((order) => order.symbol === symbol && !TERMINAL.has(order.status) && order.brokerOrderId !== stopId)) {
        return incident('stop-add-foreign-order', `na kontraktu mezitím přibyl jiný příkaz — SL nezvětšuji; ${unprotected(filled)}`);
      }
      if (Math.abs(netNow()) !== target || this.broker.executionNet(accountId, symbol) !== netNow()) {
        return incident('stop-add-position-mismatch', `pozice (${netNow()}) nesedí s očekávanými ${target} ks — SL nezvětšuji na cizí kusy; ověř pozici`);
      }
      // 3) Zvětšení SL na celou pozici (cena beze změny). Nikdy se neopakuje.
      this.lastLegWriteAt.set(symbol, this.now());
      try {
        await this.broker.modifyOrder(accountId, stopId, { quantity: target, orderType: 'Stop', stopPrice });
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        if (error instanceof BrokerRequestNotSentError) {
          if (braked() && await this.waitFlat(accountId, symbol, this.now() + (this.config.stopAddConfirmMs ?? 3_000))) { this.clearGrowMarker(tag); return { ok: false, sent: true, error: 'během přikoupení přišlo Zavřít — pozice je zavřená, SL jsem nezvětšoval' }; }
          return incident('stop-add-resize-failed', `zvětšení SL na ${target} ks neodešlo (${text}) — ${unprotected(filled)}`);
        }
        this.legWriteUnknown = true;
        return incident('stop-add-resize-uncertain', `zvětšení SL na ${target} ks má neznámý výsledek (${text}) — ověř u brokera množství SL; možná ${unprotected(filled)}`);
      }
      const confirmDeadline = this.now() + (this.config.moveConfirmMs ?? 1_500);
      for (;;) {
        const current = this.orders.get(stopId);
        if (current && !TERMINAL.has(current.status) && current.quantity - current.filledQuantity === target && current.stopPrice === stopPrice) {
          this.clearGrowMarker(tag);
          return { ok: true, result: { orderId: entryId, stopQuantity: target } };
        }
        if (current && TERMINAL.has(current.status)) {
          if (braked() && await this.waitFlat(accountId, symbol, this.now() + (this.config.stopAddConfirmMs ?? 3_000))) { this.clearGrowMarker(tag); return { ok: false, sent: true, error: 'během přikoupení přišlo Zavřít — pozice je zavřená' }; }
          return incident('stop-add-stop-ended', `SL během zvětšení skončil (${current.status}) — ověř pozici u brokera`);
        }
        if (this.now() >= confirmDeadline) {
          this.legWriteUnknown = true;
          return incident('stop-add-resize-uncertain', `zvětšení SL na ${target} ks není potvrzené (SL ${current ? `${current.quantity - current.filledQuantity} ks @ ${current.stopPrice ?? '?'}` : 'neznámý'}) — ověř u brokera množství a cenu SL`);
        }
        await sleep(20);
      }
    } finally {
      this.stopGrowRunning.delete(symbol);
      this.legsMoving.delete(symbol);
      this.legOpsInFlight -= 1;
      this.lastLegOpAt = this.now();
      this.watchProtective();
      this.changed();
    }
  }

  private freeAddProblem(accountId: number, symbol: string, side: OrderSide, hasLegs: boolean, ownTag: string | null): string | null {
    const net = this.positions.get(symbol)?.netQuantity ?? 0;
    if (net === 0) return 'pozice se mezitím zavřela — vstup neodesílám';
    if ((side === 'Buy') !== (net > 0)) return 'vstup proti otevřené pozici nejde — pozici zavři';
    if (hasLegs && [...this.reserved].some(([reservedTag, item]) => item.symbol === symbol && reservedTag !== ownTag)) return 'na cestě je jiný příkaz tohoto kontraktu — zkus to za okamžik';
    this.fillsAhead = this.fillsAhead.filter((fill) => this.now() - fill.at < 5_000);
    const filledAt = this.lastFillAt.get(symbol);
    if (this.fillsAhead.some((fill) => fill.symbol === symbol)
      || (filledAt !== undefined && ((this.lastPositionAt.get(symbol) ?? 0) < filledAt || this.now() - filledAt < (this.config.positionSettleMs ?? 1_000)))) {
      return 'pozice se právě mění (čerstvé vyplnění) — zkus to za okamžik';
    }
    if (this.broker.unresolvedBracketTags(accountId, symbol).some((pendingTag) => pendingTag !== ownTag)) return 'jiný vstup s ochranou ještě není potvrzený — zkus to za okamžik';
    if (this.legsUncertain.has(symbol)) return 'poslední posun SL/TP skončil nejistě — nejdřív ověř ceny u brokera a potvrď incident';
    if (this.legsMoving.has(symbol)) return 'posun SL/TP právě běží — zkus to, až doběhne';
    const legs = this.legsOf(accountId, symbol);
    if (!legs) return 'na kontraktu pracuje příkaz, který služba nezná — další vstup nejde';
    if (this.broker.executionNet(accountId, symbol) !== net) return 'pozice zatím nesouhlasí s vyplněními — zkus to za okamžik';
    if (!hasLegs) return null;
    const open = legs.brackets.filter((bracket) => bracket.entryId !== this.replaceDryRun && this.broker.bracketState(accountId, bracket.entryId).state !== 'done');
    const maxParts = this.maxParts();
    return open.length >= maxParts ? `pozice a čekající vstupy už mají ${open.length} ochran — další vstup s ochranou služba nepustí (strop ${maxParts})` : null;
  }

  /**
   * Pozice se zavřela a vlastní vstupy zadané Z NULY (bez vazby na pozici) dál čekají: vyplní se jako NOVÝ obchod
   * (se svými SL/TP, nebo bez nich). Nic se neruší — jen výstraha, ať to obsluha ví. Přikoupení (`ui-add-`) ruší
   * `watchPendingAdds`.
   */
  private warnEntriesAfterClose(symbol: string, netQuantity: number): void {
    if (netQuantity !== 0) { this.hadPosition.add(symbol); return; }
    if (!this.hadPosition.delete(symbol)) return;
    const accountId = this.own();
    if (accountId === undefined) return;
    const waiting = [...this.orders.values()].filter((order) => order.symbol === symbol && !TERMINAL.has(order.status) && isEntryTag(order)
      && !order.tag?.startsWith(ADD_TAG) && order.orderType !== 'Market' && !this.isLeg(accountId, order.brokerOrderId));
    if (waiting.length === 0) return;
    const bare = waiting.filter((order) => !this.broker.listBrackets(accountId).some((bracket) => bracket.entryId === order.brokerOrderId)).length;
    this.incidents.push({ kind: 'entries-working-after-close', at: this.now(),
      message: `pozice na ${symbol} je zavřená a dál čeká ${waiting.length} ${waiting.length === 1 ? 'vstup' : waiting.length < 5 ? 'vstupy' : 'vstupů'}${bare ? ` (${bare} bez SL/TP)` : ''} — vyplní se jako nový obchod; zruš je, pokud je nechceš` });
    if (this.incidents.length > 30) this.incidents.shift();
  }

  /**
   * Kolik kusů pozice kryjí neuzavřené vstupy s ochranou: za každý vstup větší ze zbývajícího SL a TP (nohy jednoho
   * vstupu jsou svázané, nohy různých vstupů ne).
   */
  private bracketExposure(accountId: number, symbol: string): number {
    return this.broker.listBrackets(accountId).filter((bracket) => bracket.symbol === symbol && !bracket.closed).reduce((sum, bracket) => {
      const rest = (role: 'stop' | 'target') => bracket.legs.filter((leg) => leg.role === role).reduce((part, leg) => {
        const order = this.orders.get(leg.orderId);
        return part + (order && !TERMINAL.has(order.status) ? order.quantity - order.filledQuantity : 0);
      }, 0);
      return sum + Math.max(rest('stop'), rest('target'));
    }, 0);
  }

  /** Strop částí pozice s vlastní ochranou (viz `maxProtectedParts`). */
  private maxParts(): number {
    const value = this.config.maxProtectedParts;
    return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? Math.min(value, 50) : 2;
  }

  /** Cena musí ležet na mřížce kroku kontraktu — nic se tiše nezaokrouhluje. */
  private onGrid(price: number, tickSize: number): boolean {
    const steps = price / tickSize;
    return Math.abs(steps - Math.round(steps)) < 1e-6;
  }

  /** Vykoná příkaz z appky. Nikdy nic neopakuje; `sent` říká, zda zápis mohl odejít. */
  /**
   * `context.stillAllowed` (volitelné) = ověří, že klient smí pořád zapisovat (např. spárované zařízení nebylo mezitím
   * odvoláno); volá se v poslední kontrole těsně před zápisem vstupu (Codex 29. 11., A–E P1-8).
   */
  async execute(raw: LocalExecCommand, context?: LocalExecContext): Promise<LocalExecResult> {
    // Zápisy do SL/TP (posun, přidání, výměna) se počítají po celou dobu běhu: dělení vstupu nesmí začít,
    // dokud některý z nich nemá známý výsledek (opožděná změna by ochraně vrátila původní množství).
    const op = (raw as unknown as { op?: unknown } | null)?.op;
    const legOp = op === 'move' || op === 'move-legs' || op === 'protect' || op === 'protect-pair';
    if (legOp) this.legOpsInFlight += 1;
    try {
      const result = await this.executeInner(raw, context);
      // Zápis do SL/TP s neznámým výsledkem: dokud ho obsluha nepotvrdí, dělení vstupu neprojde.
      if (legOp && 'sent' in result && result.sent === 'unknown') this.legWriteUnknown = true;
      return result;
    } catch (error) {
      if (legOp && !(error instanceof BrokerRequestNotSentError)) this.legWriteUnknown = true;
      throw error;
    } finally { if (legOp) { this.legOpsInFlight -= 1; this.lastLegOpAt = this.now(); } }
  }
  private legWriteUnknown = false;
  private legOpsInFlight = 0;
  private lastLegOpAt = 0;
  private async executeInner(raw: LocalExecCommand, context?: LocalExecContext): Promise<LocalExecResult> {
    const refuse = (message: string): never => {
      throw new BrokerRequestNotSentError(message);
    };
    try {
      const command = raw as unknown as Record<string, unknown>;
      if (!command || typeof command !== 'object') refuse('příkaz není objekt');
      if (!this.config.allowedSystems.includes(this.config.systemName)) refuse(`systém ${this.config.systemName} není pro místní službu povolený`);
      // Skutečný účet = cokoli jiného než Rithmic Test. Prostředí adaptéru nestačí: na „Rithmic Paper Trading"
      // (pro adaptér demo) běží i účty propek.
      const live = this.isLive();
      let consentProblem: string | null = null;
      // Generace nouzového zastavení při přijetí — čtená SPOLU se stavem (Codex 29. 11., 3. kolo, P1-3); výměna vstupu
      // předá svou generaci (`inheritedEpoch`). Porovná se těsně před každým zápisem vstupu i posunu vstupu.
      let acceptedEpoch: number | undefined;
      if (live) {
        if (!this.config.liveTrading) refuse('místní služba je povolená jen pro testovací prostředí');
        const accepted = this.liveState();
        consentProblem = accepted.problem;
        acceptedEpoch = this.inheritedEpoch ?? accepted.epoch;
        // Odebrání (`reduceOnly`) tu jde stejnou cestou jako dřív (Codex 29. 11.: výjimka měnila starý režim) — snížit
        // riziko jde vždy Zavřít a správou SL/TP.
        if (consentProblem !== null && (command.op === 'entry' || command.op === 'replace-entry')) refuse(`obchodování na skutečném účtu je vypnuté: ${consentProblem}`);
      }
      /** Pozdní kontrola před zápisem rizikového příkazu: stav brzdy teď a stejná generace jako při přijetí. */
      const liveLate = (): string | null => {
        if (!live) return null;
        const now = this.liveState();
        if (now.problem !== null) return `obchodování na skutečném účtu je vypnuté: ${now.problem}`;
        if (acceptedEpoch !== undefined && now.epoch !== acceptedEpoch) return 'nouzové zastavení se od přijetí příkazu změnilo — příkaz neodešel, zadej ho znovu';
        return null;
      };
      const accountId = this.own();
      if (accountId === undefined) return refuse('adaptér nemá účet (není připojený)');
      // Jiný než nainstalovaný účet: žádný zápis, ani zavření (zasáhl by cizí účet). Potvrzení incidentu jde.
      if (command.op !== 'ack') {
        let accountGuard: string | null = null;
        try { accountGuard = this.config.accountProblem?.() ?? null; } catch (error) { accountGuard = `účet nejde ověřit (${error instanceof Error ? error.message : String(error)})`; }
        if (accountGuard !== null) refuse(`${accountGuard} — z appky teď nic neodesílám, pozici zavři v platformě brokera`);
      }
      switch (command.op) {
        case 'ack': {
          // Další čekající nejistota se ukáže před trvalou blokací z minula (ta se ukáže, až nic jiného nečeká).
          const next = this.pendingBlocks.shift();
          this.blocked = next?.text ?? this.sticky;
          // Nejistý zápis (ochrany i vstupu), který se v knize neobjevil, nesmí blokovat další ochranu navždy:
          // obsluha potvrzením říká, že stav u brokera zkontrolovala. Rezervace vstupu by jinak do restartu služby
          // bránila zadat ochranu holé pozici („na cestě je jiný příkaz").
          // Výjimka: čerstvé odebrání z pozice s neznámým výsledkem (do lhůty požadavku se ještě může objevit) —
          // jeho zapomenutí by pustilo druhé odebrání nebo Zavřít a pozdní doručení by pozici otočilo.
          for (const [reservedTag, item] of this.reserved) {
            if (item.cut === true && this.now() - (item.at ?? 0) < (this.config.splitUnknownMs ?? 12_000)) continue;
            if (![...this.orders.values()].some((order) => order.tag === reservedTag)) this.reserved.delete(reservedTag);
          }
          this.legsUncertain.clear();
          // Nejistota, jejíž karta ještě čeká (i ta právě ukázaná), platí dál až do jejího potvrzení.
          if (next?.symbol) this.legsUncertain.add(next.symbol);
          for (const pending of this.pendingBlocks) if (pending.symbol) this.legsUncertain.add(pending.symbol);
          this.legWriteUnknown = false;
          // Značku smí potvrzení smazat jen tehdy, když žádná výměna ani dělení ochrany v TOMTO běhu právě neběží — jinak
          // patří jí a pád by o ni připravil (Codex 28. 11., 3. kolo, P1-4). `pendingResize` ze startovní značky ne:
          // výstup, který nikdy nevznikl, by značku držel napořád (oponentura, 4. kolo, P2-2).
          if (this.legOpsInFlight === 0 && this.splitRunning.size === 0 && this.stopGrowRunning.size === 0) this.setReplaceMarker(null);
          // Trvající nesoulad ochrany se po potvrzení ohlásí znovu (po lhůtě) — potvrzení ho neschová.
          this.protectiveReported.clear();
          this.watchProtective();
          this.changed();
          return { ok: true, result: { acknowledged: true } };
        }
        case 'entry': {
          if (this.blocked) refuse(command.reduceOnly === true ? `odebrat teď nejde, dokud nepotvrdíš incident (${this.blocked}) — pozici jde zavřít (Zavřít)`
            : `nové vstupy jsou zastavené, dokud nepotvrdíš incident (${this.blocked})`);
          const symbol = typeof command.symbol === 'string' ? command.symbol : '';
          const spec = this.config.symbols[symbol];
          if (!spec) return refuse(`kontrakt ${symbol || '?'} není povolený`);
          if (command.side !== 'Buy' && command.side !== 'Sell') refuse('strana musí být Buy nebo Sell');
          if (command.orderType !== 'Market' && command.orderType !== 'Limit' && command.orderType !== 'Stop') refuse('typ musí být Market, Limit nebo Stop');
          const side = command.side as OrderSide;
          const orderType = command.orderType as 'Market' | 'Limit' | 'Stop';
          const quantity = command.quantity;
          if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > this.config.maxQuantity) {
            return refuse(`množství ${String(quantity)} je mimo povolený rozsah 1–${this.config.maxQuantity}`);
          }
          // Pracující samostatná ochrana = pozice se hlídá jedním výstupem; další vstup by ji rozešel s pozicí
          // (opačný by pozici zavřel a ochrana by zůstala sama, stejnosměrný by kryla jen zčásti).
          // Výjimka (`stopAdd`, Filip 7. 12. 2026): holý Market do pozice s jediným samostatným SL na celé množství — SL se
          // po vyplnění zvětší na celou pozici (`stopAddAdmission`, tok níže).
          let growStop: BrokerOrder | null = null;
          if ([...this.orders.values()].some((order) => order.symbol === symbol && !TERMINAL.has(order.status) && order.tag?.startsWith(PROTECT_TAG))
            || [...this.reserved].some(([reservedTag, item]) => item.symbol === symbol && reservedTag.startsWith(PROTECT_TAG))) {
            const admission = this.stopAddAdmission(accountId, symbol, side, quantity, orderType, command.stopPrice as number | undefined,
              command.targetPrice as number | undefined, command.reduceOnly === true, context?.route, null);
            if (!admission.stop) return refuse(admission.problem ?? 'pozice má samostatný SL/TP — další vstup teď nejde; nejdřív pozici zavři nebo ochranu zruš');
            growStop = admission.stop;
          }
          const clientId = typeof command.clientId === 'string' ? command.clientId : '';
          if (!CLIENT_ID.test(clientId)) refuse('clientId musí mít 1–30 znaků [A-Za-z0-9_-]');
          if (clientId.startsWith('red-')) refuse('clientId red-… je vyhrazený pro částečné zavření');
          if (clientId.startsWith('cut-')) refuse('clientId cut-… je vyhrazený pro odebrání z pozice');
          if (command.reduceOnly !== undefined && command.reduceOnly !== true) refuse('reduceOnly smí být jen true (nebo chybět)');
          // Odebrání z pozice (ne vstup): tržní příkaz PROTI pozici bez SL/TP, který ji jen zmenší — viz `quickMarketProblem`.
          const reduceOnly = command.reduceOnly === true;
          const tag = reduceOnly ? `${CUT_TAG}${clientId}` : `ui-${clientId}`;
          // Idempotence i přes restart služby: značku nesmí nést žádný dnešní příkaz (kniha po
          // výchozím stavu zná i dokončené).
          if (this.seenClientIds.has(clientId) || [...this.orders.values()].some((order) => order.tag === `ui-${clientId}` || order.tag === `${CUT_TAG}${clientId}`)) refuse('příkaz s tímto clientId už byl přijat');
          for (const field of ['limitPrice', 'triggerPrice', 'stopPrice', 'targetPrice', 'referencePrice'] as const) {
            const value = command[field];
            if (value === undefined) continue;
            if (!finite(value) || value <= 0) refuse(`${field} musí být kladné číslo (nebo chybět)`);
            // Referenční cena z appky je jen kontrola odchylky a může být i středem nabídky a poptávky (mimo krok).
            if (field !== 'referencePrice' && !this.onGrid(value as number, spec.tickSize)) refuse(`${field} ${String(value)} neleží na kroku ceny ${spec.tickSize}`);
          }
          const limitPrice = command.limitPrice as number | undefined;
          const stopPrice = command.stopPrice as number | undefined;
          const targetPrice = command.targetPrice as number | undefined;
          if (live && this.config.liveTrading!.requireStop && stopPrice === undefined) refuse('na skutečném účtu musí mít každý vstup SL');
          // Slepá ulička (3. 12. 2026): víc kusů jen s TP a bez výměny za pár → SL už k pozici přidat nejde (výměna TP za
          // svázaný pár je u víc kusů vypnutá). Pozice by zůstala bez SL. Proto u víc kusů TP jen spolu se SL.
          if (quantity > 1 && targetPrice !== undefined && stopPrice === undefined && reduceOnly !== true && this.config.multiPairSwap !== true) {
            refuse('u víc kusů zadej TP jen spolu se SL — samotné TP by pak SL nepustilo (výměna SL/TP za pár je na tomto účtu vypnutá)');
          }
          const server = this.config.serverPrice?.(symbol, reduceOnly ? 'protect' : 'entry') ?? null;
          const maxDrift = this.config.maxReferenceDriftTicks ?? 20;
          let reference: number;
          if (orderType === 'Limit') {
            if (limitPrice === undefined) return refuse('Limit bez ceny');
            reference = limitPrice;
            // Bez ceny služby nejde ověřit, že Limit není přes trh (pak by nohy vznikly od limitní ceny, ne od vyplnění —
            // změřeno 17. 11.: burza SL odmítla a pozice zůstala bez ochrany). Na skutečném účtu platí pro každý vstup.
            if (server === null && (live || stopPrice !== undefined || targetPrice !== undefined)) return refuse('služba nemá čerstvou cenu — vstup neodesílám');
            // Limit přes trh by se vyplnil jinde, než odkud se počítá SL/TP.
            if (server !== null && (stopPrice !== undefined || targetPrice !== undefined) && (side === 'Buy' ? limitPrice > server : limitPrice < server)) {
              refuse('Limit se SL/TP je přes trh — vyplnil by se za jinou cenu, než od které se počítá ochrana; použij Market');
            }
          } else if (orderType === 'Stop') {
            // Stop vstup (změřeno 17. 11. 2026: Rithmic přijme STOP_MARKET i se serverovou ochranou).
            const trigger = command.triggerPrice as number | undefined;
            if (trigger === undefined) return refuse('Stop bez spouštěcí ceny');
            if (server === null) return refuse('služba nemá čerstvou cenu — Stop vstup neodesílám (mohl by se spustit hned)');
            // Spoušť musí být ZA trhem ve směru vstupu; jinak by se příkaz spustil okamžitě jako Market.
            if (side === 'Buy' ? trigger <= server : trigger >= server) return refuse('spoušť Stopu je na špatné straně trhu — spustil by se hned; použij Market nebo Limit');
            reference = trigger;
          } else {
            const fromClient = command.referencePrice as number | undefined;
            if (stopPrice !== undefined || targetPrice !== undefined) {
              // Vzdálenost SL/TP u Marketu se počítá JEN od ceny služby — cena z appky je jen kontrola.
              if (server === null) refuse('služba nemá čerstvou cenu, od které by spočítala vzdálenost SL/TP — vstup neodesílám');
              if (server !== null && fromClient !== undefined && Math.abs(fromClient - server) / spec.tickSize > maxDrift) {
                refuse(`cena v appce (${fromClient}) se liší od ceny služby (${server}) o víc než ${maxDrift} ticků — vstup neodesílám`);
              }
            }
            if (server === null && live) return refuse('služba nemá čerstvou cenu — vstup neodesílám');
            reference = server ?? fromClient ?? 0;
          }
          const ticks = (price: number | undefined, sign: 1 | -1, name: 'SL' | 'TP'): number | undefined => {
            if (price === undefined) return undefined;
            const maxTicks = this.maxTicks(name === 'SL' ? 'stop' : 'target');
            const distance = Math.round(((price - reference) * sign) / spec.tickSize);
            if (distance < 1) refuse(`${name} je na špatné straně vstupu nebo příliš blízko`);
            if (distance > maxTicks) refuse(`${name} je ${distance} ticků od vstupu — víc než povolených ${maxTicks}`);
            return distance;
          };
          const up: 1 | -1 = side === 'Buy' ? 1 : -1;
          const stopTicks = ticks(stopPrice, up === 1 ? -1 : 1, 'SL');
          const targetTicks = ticks(targetPrice, up, 'TP');
          // Strop pozice: otevřená pozice + čekající vstupy + tento.
          const net = this.positions.get(symbol)?.netQuantity ?? 0;
          const accountProblem = () => {
            if (!this.positionMatches(accountId, symbol, command.expectedPosition)) return 'Pozice se od zobrazení změnila — vstup neodešel.';
            if (this.config.quantityLimits && (
              [...this.positions].some(([other, position]) => other !== symbol && position.netQuantity !== 0)
              || [...this.orders.values()].some(order => order.symbol !== symbol && !TERMINAL.has(order.status))
            )) return 'Na účtu je další kontrakt s pozicí nebo příkazem. Zbývající společný limit RMS není ověřený.';
            if (this.broker.executionNet(accountId, symbol) !== net || (this.positions.get(symbol)?.netQuantity ?? 0) !== net) {
              return 'Pozice a potvrzená vyplnění se zatím neshodují — nový vstup neodesílám.';
            }
            const other = [...this.orders.values()].some(order => order.symbol === symbol && !TERMINAL.has(order.status)
              && !order.tag?.startsWith('ui-') && !this.isLeg(accountId, order.brokerOrderId) && order.brokerOrderId !== growStop?.brokerOrderId);
            return other ? 'na kontraktu pracuje příkaz zadaný jinde — nový vstup neodesílám' : null;
          };
          // Rychlá řada holých Marketů (lišta): na kontraktu není nic jiného než takové tržní příkazy. Počítá se
          // podepsaně a ze dvou zdrojů pozice (`quickMarketProblem`); běžné kontroly níže se jí netýkají.
          const bareRun = this.config.bareAdd === true && orderType === 'Market' && stopPrice === undefined && targetPrice === undefined
            && this.onlyBareMarkets(symbol);
          if (reduceOnly && !bareRun) {
            return refuse(orderType !== 'Market' || stopPrice !== undefined || targetPrice !== undefined ? 'odebrat z pozice jde jen Marketem bez SL/TP'
              : 'odebrat Marketem jde jen z pozice bez SL/TP a bez jiných příkazů — použij částečné zavření nebo Zavřít');
          }
          if (bareRun) {
            const quickProblem = this.quickMarketProblem(accountId, symbol, side, quantity, reduceOnly, command.expectedPosition);
            if (quickProblem) return refuse(quickProblem);
          }
          const problem = bareRun ? null : accountProblem();
          if (problem) return refuse(problem);
          const multi = this.config.multiEntry === true;
          // Součty se počítají pokaždé znovu (i těsně před zápisem v `guard`): otevřená pozice, vlastní čekající vstupy
          // a vstupy na cestě, které kniha ještě nezná. `ownTag` = tento příkaz (v `guard` už má rezervaci a záměr).
          const counts = (ownTag: string | null = null) => {
            const entries = [...this.orders.values()].filter((order) => order.symbol === symbol && !TERMINAL.has(order.status) && isEntryTag(order) && !this.isLeg(accountId, order.brokerOrderId)
              // Zkouška nanečisto před výměnou vstupu: nahrazovaný vstup se nepočítá (do skutečného zápisu bude zrušený).
              && order.brokerOrderId !== this.replaceDryRun && order.tag !== ownTag);
            // + vstupy na cestě, které kniha ještě nezná (souběžná volání nesmí strop obejít).
            const way = [...this.reserved].filter(([reservedTag, item]) => item.symbol === symbol && reservedTag !== ownTag && ![...this.orders.values()].some((order) => order.tag === reservedTag));
            return {
              open: Math.abs(this.positions.get(symbol)?.netQuantity ?? 0),
              waiting: entries.reduce((sum, order) => sum + (order.quantity - order.filledQuantity), 0),
              onTheWay: way.reduce((sum, [, item]) => sum + item.quantity, 0),
              entries, way,
            };
          };
          const { open, waiting, onTheWay } = counts();
          const maxPosition = this.config.maxPosition ?? this.config.maxQuantity;
          const rmsProblem = (ownTag: string | null = null) => {
            const now = counts(ownTag);
            if (this.config.quantityLimits) {
              const limits = this.config.quantityLimits();
              if (!limits) return 'Limity účtu a produktu RMS nejsou ověřené.';
              if (quantity > limits.order) return `Příkaz přesahuje limit RMS ${limits.order} ks.`;
              const cap = side === 'Buy' ? limits.buy : limits.sell;
              if (now.open + now.waiting + now.onTheWay + quantity > cap) return `Pozice by přesáhla limit RMS ${cap} ks.`;
            }
            return now.open + now.waiting + now.onTheWay + quantity > maxPosition ? `pozice by přesáhla strop ${maxPosition} (otevřeno ${now.open}, čeká ${now.waiting + now.onTheWay})` : null;
          };
          const sizeProblem = bareRun ? null : rmsProblem();
          if (sizeProblem) return refuse(sizeProblem);
          // Víc vstupů najednou (`multiEntry`): všechny vlastní vstupy i pozice na JEDNÉ straně (vstup proti čekajícímu
          // by po jeho vyplnění pozici zavřel a nohy by zůstaly bez pozice), strop počtu, a žádný vstup s ochranou,
          // o kterém broker ještě nedal vědět (ani po restartu služby — rezervace žije jen v paměti).
          const crowdProblem = (ownTag: string | null = null): string | null => {
            const now = counts(ownTag);
            if (now.entries.some((order) => order.side !== side) || now.way.some(([, item]) => item.side !== undefined && item.side !== side)) {
              return 'čeká vlastní vstup na opačné straně — nejdřív ho zruš (vstupy na obě strany najednou služba nepouští)';
            }
            if (now.way.some(([, item]) => item.uncertain === true)) return 'předchozí vstup má neznámý výsledek — ověř u brokera, co čeká, a potvrď incident';
            if (now.way.some(([, item]) => item.side === undefined)) return 'na cestě je jiný příkaz tohoto kontraktu — zkus to za okamžik';
            const held = this.positions.get(symbol)?.netQuantity ?? 0;
            if (held !== 0 && (side === 'Buy') !== (held > 0)) return 'vstup proti otevřené pozici nejde — pozici zavři';
            if (this.broker.unresolvedBracketTags(accountId, symbol).some((pendingTag) => pendingTag !== ownTag)) return 'jiný vstup s ochranou ještě není potvrzený — zkus to za okamžik';
            const limit = this.maxParts();
            return now.entries.length + now.way.length >= limit ? `čeká už ${now.entries.length + now.way.length} vstupů — víc jich služba najednou nepustí (strop ${limit})` : null;
          };
          // Jeden vlastní vstup najednou (bez `multiEntry`): při čekajícím nebo právě odesílaném vstupu další nejde.
          // Výjimka — rychlé vstupy Marketem BEZ SL/TP za sebou (lišta, Filip 18. 11. 2026), viz `quickMarketProblem`.
          if (!bareRun) {
            if (multi) { const crowd = crowdProblem(); if (crowd) return refuse(crowd); }
            else if (waiting + onTheWay > 0) return refuse('čeká jiný vstup — další jde až po jeho vyplnění nebo zrušení');
          }
          // Přikoupení = jakákoli existující nebo právě vznikající expozice (i vyplnění, které pozice ještě nehlásí).
          const adding = net !== 0;
          const hasLegs = stopPrice !== undefined || targetPrice !== undefined;
          const addProblem = (ownTag: string | null): string | null => (multi
            // Víc vstupů nesmí obejít vypnuté přikoupení bez SL/TP (Codex 29. 11., A–E P1-7).
            ? (!hasLegs && this.config.bareAdd !== true ? 'přikoupit bez SL/TP jde jen se zapnutým přikoupením bez ochrany — přidej SL/TP' : this.freeAddProblem(accountId, symbol, side, hasLegs, ownTag))
            : this.scaleInProblem(accountId, symbol, side, stopPrice, targetPrice, ownTag, orderType, bareRun));
          if (adding && !bareRun && growStop === null) {
            if (orderType === 'Stop' && !multi) return refuse('přikoupení jde Marketem nebo Limitem');
            const problem = addProblem(null);
            if (problem) return refuse(problem);
          }
          // Čekající přikoupení musí nést značku vazby na pozici (a nic jiného ji nést nesmí) — podle ní se po zavření
          // pozice samo ruší. Při výměně vstupu se vazba dědí z původního příkazu (`replaceLink`), nepočítá se znovu:
          // jinak by žebříkový vstup zadaný z nuly nešel po otevření pozice posunout, nebo by tiše změnil chování.
          const pendingAdd = this.replaceLink ?? (adding && (orderType === 'Limit' || (multi && orderType === 'Stop')));
          if (pendingAdd && this.config.pendingAdd !== true) return refuse('přikoupení Limitem je zatím jen na testovacím účtu — v pozici přikup Marketem');
          if (clientId.startsWith(ADD_CLIENT_PREFIX) !== pendingAdd) {
            return refuse(pendingAdd ? 'čekající přikoupení musí být označené jako přikoupení (clientId add-…)' : 'označení přikoupení (add-…) patří jen čekajícímu vstupu do otevřené pozice');
          }
          // Jen ověření (výměna čekajícího vstupu): všechny kontroly prošly, nic se neodesílá.
          if (this.replaceDryRun !== null) return { ok: true, result: { dryRun: true } };
          this.seenClientIds.add(clientId);
          // Rezervace PŘED prvním čekáním; drží i při neznámém výsledku, padá jen když zápis prokazatelně neodešel.
          const bareMarket = orderType === 'Market' && stopPrice === undefined && targetPrice === undefined;
          if (bareMarket) this.bareTags.add(tag);
          this.reserved.set(tag, { symbol, quantity, bareMarket, side, at: this.now(), ...(reduceOnly ? { cut: true } : {}) });
          const release = <T>(promise: Promise<T>): Promise<T> => promise.catch((error: unknown) => {
            if (error instanceof BrokerRequestNotSentError) this.reserved.delete(tag);
            // Výsledek není znám: rezervace drží a v režimu víc vstupů zastaví další vstup, dokud ji kniha neuvidí
            // nebo obsluha stav nepotvrdí (dřív to hlídalo pravidlo jednoho čekajícího vstupu).
            else {
              const held = this.reserved.get(tag);
              if (held) held.uncertain = true;
              // V režimu víc vstupů musí jít nejistotu potvrdit z appky (tlačítko se kreslí jen při blokaci).
              if (held && multi) {
                const message = `vstup ${clientId} má neznámý výsledek — ověř u brokera, co čeká, a potvrď`;
                this.incidents.push({ kind: 'entry-uncertain', message, at: this.now() });
                if (this.incidents.length > 30) this.incidents.shift();
                this.setBlocked(`entry-uncertain: ${message}`.slice(0, 240), '');
                this.changed();
              }
            }
            throw error;
          });
          const request = { tag, accountId, symbol, side, quantity, orderType, ...(orderType === 'Limit' ? { limitPrice } : {}), ...(orderType === 'Stop' ? { stopPrice: command.triggerPrice as number } : {}) };
          // Souhlas / nouzové zastavení i blokující incident se ověřují znovu těsně před zápisem (mezitím se čekalo na
          // uložení záměru — incident nebo zastavení vzniklé v té době nesmí vstup pustit; Codex 29. 11., v3 P1-5).
          // Odebrání z pozice riziko jen snižuje: projde i zastavením a pozdním incidentem.
          const consentNow = (): string | null => {
            const client = context?.stillAllowed?.() ?? null;
            if (client !== null) return client;
            const late = liveLate();
            if (late !== null) return late;
            if (this.blocked !== null) return `nové vstupy jsou zastavené, dokud nepotvrdíš incident (${this.blocked})`;
            // Kopírka (follower): těsně před zápisem nového rizika — mezitím mohla přijít brzda (oponentura N5).
            return reduceOnly ? null : this.config.writeGate?.(context?.route) ?? null;
          };
          if (growStop !== null) return await this.runStopAdd({
            accountId, symbol, side, quantity, tag, request, stop: growStop, route: context?.route,
            late: () => consentNow() ?? rmsProblem(tag) ?? accountProblem() ?? (multi ? crowdProblem(tag) : null),
            release,
          });
          if (stopTicks === undefined && targetTicks === undefined) {
            const late = consentNow();
            if (late) { this.reserved.delete(tag); return refuse(late); }
            const ack = await release(this.broker.placeOrder(request));
            return { ok: true, result: { orderId: ack.brokerOrderId } };
          }
          const marketProblem = (): string | null => {
            const latest = this.config.serverPrice?.(symbol, reduceOnly ? 'protect' : 'entry') ?? null;
            if (latest === null) return 'služba nemá čerstvou cenu před odesláním';
            if (orderType === 'Limit' && (side === 'Buy' ? reference > latest : reference < latest)) return 'Limit se před odesláním dostal přes trh';
            if (orderType === 'Stop' && (side === 'Buy' ? reference <= latest : reference >= latest)) return 'spoušť Stopu již před odesláním překročil trh';
            if (orderType === 'Market' && Math.abs(reference - latest) > maxDrift * spec.tickSize) return 'cena se před odesláním příliš změnila';
            return null;
          };
          const ack = await release(this.broker.placeBracket({
            // Platnost zůstává DENNÍ (i pro SL/TP): na konci seance burza příkazy zruší a pozice zůstane bez ochrany
            // (změřeno 17. 11. 2026 ve 23:00 SEČ) — to služba ohlásí incidentem a obrazovka na to předem upozorní.
            // Ochrana platná do zrušení by byla horší: když propka pozici před koncem seance zavře sama, SL/TP by
            // zůstaly pracovat bez pozice a v další seanci by mohly otevřít nový obchod (oponentura 17. 11.).
            ...request, ...(stopTicks !== undefined ? { stopTicks } : {}), ...(targetTicks !== undefined ? { targetTicks } : {}),
            // Těsně před zápisem všechno znovu a z čerstvého stavu (mezi rozhodnutím a zápisem se čekalo na uložení záměru).
            guard: () => consentNow() ?? rmsProblem(tag) ?? accountProblem() ?? marketProblem()
              ?? (multi ? crowdProblem(tag) : null)
              ?? ((this.positions.get(symbol)?.netQuantity ?? 0) !== 0 ? addProblem(tag) : null),
          }));
          return { ok: true, result: { orderId: ack.entryBrokerOrderId, stopTicks, targetTicks } };
        }
        case 'replace-entry': {
          // Výměna vstupu = nový vstup: pod blokujícím incidentem ne (dřív to hlídala jen interní zkouška nového vstupu).
          if (this.blocked) refuse(`nové vstupy jsou zastavené, dokud nepotvrdíš incident (${this.blocked}) — čekající vstup jde jen zrušit`);
          const orderId = typeof command.orderId === 'string' ? command.orderId : '';
          const order = this.orders.get(orderId);
          if (!order || TERMINAL.has(order.status)) return refuse(`vstup ${orderId || '?'} už nepracuje`);
          if (!order.tag?.startsWith('ui-') || this.isLeg(accountId, orderId)) return refuse('měnit takto jde jen vlastní čekající vstup');
          if (order.filledQuantity > 0) return refuse('vstup se už plní — neměním ho');
          const clientId = typeof command.clientId === 'string' ? command.clientId : '';
          if (!CLIENT_ID.test(clientId)) refuse('clientId musí mít 1–30 znaků [A-Za-z0-9_-]');
          const spec = this.config.symbols[order.symbol];
          if (!spec) return refuse(`kontrakt ${order.symbol} není povolený`);
          const bracket = this.broker.listBrackets(accountId).find((item) => item.entryId === orderId);
          const stopEntry = order.stopPrice !== undefined;
          const current = stopEntry ? order.stopPrice : order.limitPrice;
          if (current === undefined || (order.stopPrice !== undefined && order.limitPrice !== undefined)) return refuse('vstup má typ, který takto měnit neumím — zruš ho a zadej znovu');
          if (bracket ? order.orderType !== 'Unsupported' : order.orderType !== (stopEntry ? 'Stop' : 'Limit')) return refuse('vstup má jiný typ, než s jakým vznikl — zruš ho a zadej znovu');
          const planned = this.planned(order, bracket);
          const pick = (value: unknown, fallback: number | undefined): number | undefined => (value === undefined ? fallback : value as number);
          const price = pick(command.price, current)!;
          const stopPrice = pick(command.stopPrice, planned.plannedStop);
          const targetPrice = pick(command.targetPrice, planned.plannedTarget);
          for (const value of [price, stopPrice, targetPrice]) if (value !== undefined && (!finite(value) || value <= 0)) return refuse('změna vstupu bez platné ceny');
          if (price === current && stopPrice === planned.plannedStop && targetPrice === planned.plannedTarget) return refuse('nic se nemění');
          // SL/TP nejde přidat ani odebrat — jen posunout to, co vstup má.
          if ((command.stopPrice !== undefined && planned.plannedStop === undefined) || (command.targetPrice !== undefined && planned.plannedTarget === undefined)) return refuse('vstup tuhle ochranu nemá — nejde ji takto přidat');
          // Čekající přikoupení si vazbu na pozici (značku) nese i po výměně.
          const nextClientId = order.tag.startsWith(ADD_TAG) ? `${ADD_CLIENT_PREFIX}${clientId.slice(0, 26)}` : clientId;
          if (!order.tag.startsWith(ADD_TAG) && clientId.startsWith(ADD_CLIENT_PREFIX)) return refuse('označení přikoupení (add-…) sem nepatří');
          const next = {
            op: 'entry' as const, clientId: nextClientId, symbol: order.symbol, side: order.side, quantity: order.quantity, orderType: stopEntry ? 'Stop' as const : 'Limit' as const,
            ...(stopEntry ? { triggerPrice: price } : { limitPrice: price }),
            ...(stopPrice !== undefined ? { stopPrice } : {}), ...(targetPrice !== undefined ? { targetPrice } : {}),
          };
          // Stav brzdy se pamatuje hned na začátku (ještě před prvním čekáním).
          const brake = this.flattenCount.get(order.symbol) ?? 0;
          // Generace nouzového zastavení při přijetí výměny: celou výměnou se nese (zastavení zap/vyp během rušení
          // starého vstupu nový vstup nepustí — Codex 29. 11., A–E P1-2).
          const replaceEpoch = acceptedEpoch;
          // 1) Zkouška nanečisto: nový vstup musí projít VŠEMI kontrolami dřív, než se starý zruší. Běží celá
          //    synchronně (bez čekání), takže příznak neuvidí žádný jiný příkaz.
          const link = order.tag.startsWith(ADD_TAG);
          this.replaceDryRun = orderId;
          this.replaceLink = link;
          let dry: Promise<LocalExecResult>;
          try { dry = this.execute(next as unknown as LocalExecCommand, context); } finally { this.replaceDryRun = null; this.replaceLink = null; }
          const check = await dry;
          if (!check.ok) return check;
          // 2) Zrušit starý vstup a počkat na potvrzení stavem. Pozice neexistuje, takže se nic neodkrývá.
          await this.broker.cancelOrder(accountId, orderId);
          const deadline = this.now() + (this.config.moveConfirmMs ?? 1_500);
          for (;;) {
            const old = this.orders.get(orderId);
            if (old && TERMINAL.has(old.status)) {
              if (old.status !== 'canceled' || old.filledQuantity > 0) return { ok: false, sent: 'unknown', error: 'vstup se mezitím vyplnil — neměním ho; zkontroluj pozici a její SL/TP' };
              // Víc kusů: zpráva o zrušení může přijít dřív než pozdní dílčí vyplnění. Nový vstup na celé množství
              // se zadá jen po autoritativním čtení, které potvrdí zrušení s nulovým plněním.
              if (order.quantity > 1) {
                const problem = await this.canceledUnfilled(accountId, orderId);
                if (problem) return { ok: false, sent: 'unknown', error: `původní vstup je zrušený, ale ${problem} — nový nezadávám; zkontroluj pozici` };
              }
              break;
            }
            if (this.now() >= deadline) return { ok: false, sent: 'unknown', error: 'zrušení původního vstupu není potvrzené — nový nezadávám; ověř, co u brokera čeká' };
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          // Mezitím někdo stiskl brzdu (Zavřít pozici): po zavření se nový vstup NEZADÁVÁ — vrátil by obchod do trhu.
          if ((this.flattenCount.get(order.symbol) ?? 0) !== brake) return { ok: false, sent: false, error: 'mezitím proběhlo Zavřít pozici — původní vstup je zrušený a nový jsem nezadal' };
          // 3) Nový vstup běžnou cestou (všechny kontroly znovu, proti čerstvé ceně). Když neprojde, žádný vstup nečeká.
          // (Kontroly vstupu včetně vazby běží synchronně při zavolání — příznak stačí držet do návratu příslibu.)
          if (liveLate() !== null) return { ok: false, sent: false, error: 'nouzové zastavení se během výměny změnilo — původní vstup je zrušený a nový jsem nezadal' };
          this.replaceLink = link;
          this.inheritedEpoch = replaceEpoch;
          let placing: Promise<LocalExecResult>;
          try { placing = this.execute(next as unknown as LocalExecCommand, context); } finally { this.replaceLink = null; this.inheritedEpoch = undefined; }
          const placed = await placing;
          if (placed.ok) return { ok: true, result: { ...(placed.result as Record<string, unknown>), replaced: orderId } };
          const failed = placed as { ok: false; sent: false | 'unknown'; error?: string };
          // Nový vstup prokazatelně neodešel → stav je jistý (starý zrušen, nic nečeká): žádná „neznámá" karta, jen hláška.
          if (failed.sent === false) return { ok: false, sent: false, error: `původní vstup je zrušený a nový neodešel (${failed.error ?? 'neznámý důvod'}) — teď nečeká žádný vstup, zadej ho znovu` };
          return { ok: false, sent: 'unknown', error: `původní vstup je zrušený a nový má neznámý výsledek (${failed.error ?? 'neznámý důvod'}) — ověř u brokera, co čeká` };
        }
        case 'protect-pair': {
          // Ochrana snižuje riziko → smí i při zastavených vstupech. Jeden zápis: dva příkazy svázané burzou.
          const symbol = typeof command.symbol === 'string' ? command.symbol : '';
          const spec = this.config.symbols[symbol];
          if (!spec) return refuse(`kontrakt ${symbol || '?'} není povolený`);
          const clientId = typeof command.clientId === 'string' ? command.clientId : '';
          if (!CLIENT_ID.test(clientId)) refuse('clientId musí mít 1–30 znaků [A-Za-z0-9_-]');
          const stopTag = `${PROTECT_TAG}${clientId.slice(0, 26)}-s`;
          const targetTag = `${PROTECT_TAG}${clientId.slice(0, 26)}-t`;
          if (this.seenClientIds.has(clientId) || [...this.orders.values()].some((order) => order.tag === stopTag || order.tag === targetTag)) refuse('příkaz s tímto clientId už byl přijat');
          const stopPrice = command.stopPrice;
          const targetPrice = command.targetPrice;
          if (!finite(stopPrice) || !finite(targetPrice) || stopPrice <= 0 || targetPrice <= 0) return refuse('pár SL+TP bez platných cen');
          if (!this.onGrid(stopPrice, spec.tickSize) || !this.onGrid(targetPrice, spec.tickSize)) refuse(`ceny neleží na kroku ceny ${spec.tickSize}`);
          const net = this.positions.get(symbol)?.netQuantity ?? 0;
          if (net === 0) return refuse('není otevřená pozice — ochranu není k čemu přidat');
          // Množství páru = celá pozice. Pozice musí sedět s potvrzenými vyplněními (jinak by pár mohl mít jiný počet kusů).
          const pairQuantity = Math.abs(net);
          if (pairQuantity > (this.config.maxPosition ?? this.config.maxQuantity)) return refuse(`pozice ${pairQuantity} je nad stropem služby — ochranu nezadávám`);
          const pairLimits = this.config.quantityLimits?.();
          // Ochrana jen snižuje expozici: když limity právě nejsou známé (čtou se řídce kvůli limitu dotazů Rithmicu),
          // pár se NEODMÍTÁ — jinak by holá pozice nešla ochránit. Limit na příkaz vynutí RMS u Rithmicu.
          if (pairLimits && pairQuantity > pairLimits.order) return refuse(`ochrana na ${pairQuantity} ks přesahuje limit RMS ${pairLimits.order} ks na příkaz`);
          if (this.broker.executionNet(accountId, symbol) !== net) return refuse('pozice zatím nesouhlasí s vyplněními — ochranu zadej za okamžik');
          if ([...this.orders.values()].some((order) => order.symbol === symbol && !TERMINAL.has(order.status))) return refuse('pozice už má pracující příkazy — pár SL+TP jde přidat jen k pozici bez příkazů');
          if ([...this.reserved.values()].some((item) => item.symbol === symbol)) return refuse('na cestě je jiný příkaz tohoto kontraktu — ochranu teď nezadávám');
          if (this.legsMoving.has(symbol)) return refuse('změna ochrany na tomto kontraktu právě běží — počkej na výsledek');
          if (this.legsUncertain.has(symbol)) return refuse('poslední změna ochrany skončila nejistě — ověř u brokera, co na pozici pracuje, a potvrď incident');
          if (this.broker.listBrackets(accountId).some((bracket) => bracket.symbol === symbol && !bracket.closed)) return refuse('pozice patří ke vstupu s ochranou — další ochranu nezadávám');
          const filledAt = this.lastFillAt.get(symbol);
          if (filledAt !== undefined && ((this.lastPositionAt.get(symbol) ?? 0) < filledAt || this.now() - filledAt < (this.config.positionSettleMs ?? 1_000))) {
            return refuse('pozice se právě mění (čerstvé vyplnění) — ochranu zadej za okamžik');
          }
          const server = this.config.serverPrice?.(symbol) ?? null;
          if (server === null) return refuse('služba nemá čerstvou cenu — ochranu nezadávám');
          const long = net > 0;
          if (long ? !(stopPrice < server && server < targetPrice) : !(targetPrice < server && server < stopPrice)) return refuse('SL musí být na ztrátové a TP na ziskové straně trhu');
          for (const [price, kind] of [[stopPrice, 'stop'], [targetPrice, 'target']] as const) {
            const limit = this.maxTicks(kind);
            if (Math.round(Math.abs(price - server) / spec.tickSize) > limit) return refuse(`${kind === 'stop' ? 'SL' : 'TP'} je dál než povolených ${limit} ticků od trhu`);
          }
          this.seenClientIds.add(clientId);
          this.legsMoving.add(symbol);
          this.reserved.set(stopTag, { symbol, quantity: 0 });
          try {
            let pair;
            try {
              pair = await this.broker.placeExitPair({ accountId, symbol, side: long ? 'Sell' : 'Buy', quantity: pairQuantity, stop: { tag: stopTag, stopPrice }, target: { tag: targetTag, limitPrice: targetPrice } });
            } catch (error) {
              if (error instanceof BrokerRequestNotSentError) throw error; // nic neodešlo, pozice je ve stejném stavu jako předtím
              // Výsledek není znám: na burze může pracovat pár, o kterém služba neví → další ochrana až po potvrzení.
              const message = `výsledek zadání páru SL+TP není znám (${error instanceof Error ? error.message : String(error)}) — ověř u brokera, jakou ochranu pozice má`;
              // Karta nese kontrakt: potvrzení jiné (starší) karty nejistotu tohoto páru neuvolní (Codex 29. 11., 5. kolo, P1-3).
              this.raiseUncertainBlock('protect-pair-uncertain', message, symbol);
              this.changed();
              return { ok: false, sent: 'unknown', error: message };
            }
            const deadline = this.now() + (this.config.moveConfirmMs ?? 1_500);
            for (;;) {
              const byTag = (wanted: string) => [...this.orders.values()].find((order) => order.tag === wanted && [pair.stopOrderId, pair.targetOrderId].includes(order.brokerOrderId));
              const stop = byTag(stopTag);
              const target = byTag(targetTag);
              if (stop?.status === 'working' && target?.status === 'working' && stop.orderType === 'Stop' && target.orderType === 'Limit' && stop.quantity === pairQuantity && target.quantity === pairQuantity) {
                return { ok: true, result: { stopOrderId: stop.brokerOrderId, targetOrderId: target.brokerOrderId, quantity: pairQuantity, paired: true } };
              }
              if (this.now() >= deadline || (stop && TERMINAL.has(stop.status)) || (target && TERMINAL.has(target.status))) {
                // Nejistota nad ochranou musí mít kartu s Potvrdit incident (web jinak tlačítko nenakreslí a správa SL/TP
                // kontraktu by stála do restartu — oponentura 28. 11., S-1).
                const message = 'pár SL+TP není potvrzený stavem (nebo ho burza nepřijala) — ověř u brokera, jakou ochranu pozice má';
                this.raiseUncertainBlock('protect-pair-uncertain', message, symbol);
                this.changed();
                return { ok: false, sent: 'unknown', error: message };
              }
              await new Promise((resolve) => setTimeout(resolve, 20));
            }
          } finally {
            this.legsMoving.delete(symbol);
            this.reserved.delete(stopTag);
          }
        }
        case 'protect': {
          // Ochrana snižuje riziko → smí i při zastavených vstupech. Vždy JEN jeden výstupní příkaz na pozici.
          const symbol = typeof command.symbol === 'string' ? command.symbol : '';
          const spec = this.config.symbols[symbol];
          if (!spec) return refuse(`kontrakt ${symbol || '?'} není povolený`);
          if (command.kind !== 'stop' && command.kind !== 'target') refuse('ochrana musí být stop nebo target');
          const kind = command.kind as 'stop' | 'target';
          const clientId = typeof command.clientId === 'string' ? command.clientId : '';
          if (!CLIENT_ID.test(clientId)) refuse('clientId musí mít 1–30 znaků [A-Za-z0-9_-]');
          const tag = `${PROTECT_TAG}${clientId}`;
          if (this.seenClientIds.has(clientId) || [...this.orders.values()].some((order) => order.tag === tag)) refuse('příkaz s tímto clientId už byl přijat');
          const price = command.price;
          if (!finite(price) || price <= 0) return refuse('ochrana bez platné ceny');
          if (!this.onGrid(price, spec.tickSize)) refuse(`cena ${price} neleží na kroku ceny ${spec.tickSize}`);
          const net = this.positions.get(symbol)?.netQuantity ?? 0;
          if (net === 0) return refuse('není otevřená pozice — ochranu není k čemu přidat');
          const quantity = Math.abs(net);
          if (quantity > (this.config.maxPosition ?? this.config.maxQuantity)) return refuse(`pozice ${quantity} je nad stropem služby — ochranu nezadávám`);
          // Jakýkoli jiný pracující příkaz kontraktu (noha vstupu, jiná ochrana, čekající vstup, zavírání) = ne:
          // dva nesvázané výstupy by po vyplnění jednoho nechaly druhý otevřít opačnou pozici.
          const working = [...this.orders.values()].filter((order) => order.symbol === symbol && !TERMINAL.has(order.status));
          // Druhá noha k pozici, která už má JEDNU samostatnou ochranu opačného druhu: původní se zruší a obě se
          // zadají znovu jako svázaný pár (OCO) — vyplnění jedné pak druhou zruší burza. Jiný tvar = odmítnout.
          const exitSide: OrderSide = net > 0 ? 'Sell' : 'Buy';
          // Slepá ulička (3. 12. 2026): samotné TP u víc kusů bez SL → SL by pak přidat nešlo (výměna za pár je vypnutá) a
          // pozice by zůstala bez SL. TP smí jen k pozici, kterou už nějaký SL kryje; jinak nejdřív SL.
          if (kind === 'target' && quantity > 1 && this.config.multiPairSwap !== true
            && !working.some((order) => order.orderType === 'Stop' && order.side === exitSide)) {
            refuse('u víc kusů přidej nejdřív SL — k samotnému TP by se SL už přidat nedal (výměna SL/TP za pár je na tomto účtu vypnutá)');
          }
          const lone = working.length === 1 ? working[0] : null;
          // Druhá noha k ochraně ZE VSTUPU (vstup odešel jen se SL nebo jen s TP, 26. 11. 2026): jediný otevřený vstup
          // s ochranou, plně vyplněný, a jeho nohy opačného druhu kryjí celou pozici. Nohy se uvolní (adaptér
          // uzavře záznam ochrany vstupu) a obě se zadají jako svázaný pár — stejný postup jako u samostatné ochrany.
          // Vstup vyplněný po částech (8. 12. 2026): Rithmic dá ke každému vyplnění vlastní nohu (např. SL 1 + 3 ks).
          // Bere se jen sada, kde VŠECHNY pracující příkazy kontraktu jsou nohy toho vstupu, stejné role a stejné ceny.
          const soleBracket = this.broker.listBrackets(accountId).filter((bracket) => bracket.symbol === symbol && !bracket.closed);
          const bracketLegs = soleBracket.length === 1 ? soleBracket[0].legs : [];
          const legRole = kind === 'stop' ? 'target' : 'stop';
          const legPrice = (order: BrokerOrder) => (legRole === 'stop' ? order.stopPrice : order.limitPrice);
          // Ceny nohy se smí lišit o skluz vyplnění: Rithmic počítá nohu od ceny KAŽDÉHO dílčího vyplnění (10. 12. 2026:
          // Market 2 ks vyplněný 26633,25 + 26633,5 → TP 26674,25 a 26674,5; SL pak nešel přidat a pozice zůstala bez SL).
          // Pár se zadá na cenu první nohy.
          const legSpread = (this.config.splitLegSpreadTicks ?? 4) * spec.tickSize + 1e-9;
          const entryLegSet = working.length > 0 && working.every((order) => bracketLegs.some((leg) => leg.orderId === order.brokerOrderId && leg.role === legRole))
            && working.every((order) => order.status === 'working' && order.side === exitSide && order.filledQuantity === 0
              && legPrice(order) !== undefined && legPrice(working[0]) !== undefined && Math.abs((legPrice(order) as number) - (legPrice(working[0]) as number)) <= legSpread)
            && working.reduce((sum, order) => sum + order.quantity, 0) === quantity
            && bracketLegs.filter((leg) => { const order = this.orders.get(leg.orderId); return order !== undefined && !TERMINAL.has(order.status); }).length === working.length;
          const swapEntryId = entryLegSet
            && this.broker.bracketState(accountId, soleBracket[0].entryId).state === 'protected'
            && TERMINAL.has(this.orders.get(soleBracket[0].entryId)?.status ?? '')
            && this.broker.unresolvedBracketTags(accountId, symbol).length === 0 ? soleBracket[0].entryId : null;
          // Nohy, které výměna zruší (samostatná ochrana = jedna; nohy vstupu = všechny jeho nohy).
          const pairLegs: BrokerOrder[] = swapEntryId !== null ? working
            : lone && lone.tag?.startsWith(PROTECT_TAG) && lone.orderType === (kind === 'stop' ? 'Limit' : 'Stop')
              && lone.status === 'working' && lone.side === exitSide && lone.filledQuantity === 0 && lone.quantity === quantity ? [lone] : [];
          const pairWith = pairLegs.length > 0 && (kind === 'stop' ? pairLegs[0].limitPrice : pairLegs[0].stopPrice) !== undefined ? pairLegs[0] : null;
          // SL pro NEKRYTÝ zbytek pozice složené z víc částí (některé s ochranou, některé bez): samostatný Stop jen
          // na kusy, které žádný vstup s ochranou nekryje. Kryje jiné kusy než nohy vstupů, takže po vyplnění
          // kterékoli z nich zbytek sedí. Jen SL (TP zbytku by potřeboval svázání se SL — to služba pro část neumí).
          const openBrackets = this.broker.listBrackets(accountId).filter((bracket) => bracket.symbol === symbol && !bracket.closed);
          let restQuantity: number | null = null;
          if (this.manageMulti() && openBrackets.length > 0 && !pairWith) {
            if (kind !== 'stop') return refuse('k části pozice bez ochrany jde přidat jen SL');
            if (working.some((order) => order.tag?.startsWith(PROTECT_TAG))) return refuse('nekrytá část pozice už SL má — posuň ho, nepřidávej druhý');
            if ([...this.reserved.values()].some((item) => item.symbol === symbol)) return refuse('na cestě je jiný příkaz tohoto kontraktu — ochranu teď nezadávám');
            if (this.legsMoving.has(symbol)) return refuse('změna ochrany na tomto kontraktu právě běží — počkej na výsledek');
            if (this.legsUncertain.has(symbol)) return refuse('poslední změna ochrany skončila nejistě — ověř u brokera, co na pozici pracuje, a potvrď incident');
            if (this.broker.unresolvedBracketTags(accountId, symbol).length > 0) return refuse('jiný vstup s ochranou ještě není potvrzený — ochranu zadej za okamžik');
            if (!this.legsOf(accountId, symbol)) return refuse('na kontraktu pracuje příkaz, který služba nezná — ochranu nezadávám');
            // Každý vstup s ochranou musí být buď nevyplněný, nebo mít nohy na místě: jinak by se krytí podcenilo
            // a SL zbytku by byl větší, než kolik kusů opravdu nic nekryje (po dorazení noh by hrozil obrat).
            if (openBrackets.some((bracket) => !['protected', 'entry-working', 'done'].includes(this.broker.bracketState(accountId, bracket.entryId).state))) {
              return refuse('ochrana některého vstupu ještě není úplná — SL zbytku zadej, až bude');
            }
            if (this.broker.executionNet(accountId, symbol) !== net) return refuse('pozice zatím nesouhlasí s vyplněními — ochranu zadej za okamžik');
            const rest = Math.abs(net) - this.bracketExposure(accountId, symbol);
            if (rest <= 0) return refuse('všechny kusy pozice už kryje SL nebo TP některého vstupu — není co přidat');
            restQuantity = rest;
          }
          if (restQuantity === null && working.length > 0 && !pairWith) {
            return refuse(working.some((order) => order.tag?.startsWith(PROTECT_TAG) && order.orderType === (kind === 'stop' ? 'Stop' : 'Limit'))
              ? `pozice už ${kind === 'stop' ? 'SL' : 'TP'} má — posuň ho, nepřidávej druhý`
              : 'pozice už má pracující příkazy (SL/TP ze vstupu nebo čekající vstup) — další ochranu nezadávám');
          }
          if (restQuantity === null && [...this.reserved.values()].some((item) => item.symbol === symbol)) return refuse('na cestě je jiný příkaz tohoto kontraktu — ochranu teď nezadávám');
          // Běžící výměna ochrany (nebo posun noh) má knihu na okamžik prázdnou — další ochrana by byla třetí, nesvázaný výstup.
          if (this.legsMoving.has(symbol)) return refuse('změna ochrany na tomto kontraktu právě běží — počkej na výsledek');
          // Poslední změna ochrany skončila nejistě (na burze může pracovat pár, o kterém služba neví) → další ochrana by
          // mohla být třetí, nesvázaný výstup. Nejdřív ověřit stav a potvrdit incident.
          if (this.legsUncertain.has(symbol)) return refuse('poslední změna ochrany skončila nejistě — ověř u brokera, co na pozici pracuje, a potvrď incident');
          // Vstup s ochranou, jehož nohy ještě nedorazily (nebo se neví): nohy jsou výstup → další by byl druhý.
          if (restQuantity === null && openBrackets.length > 0 && !(pairWith && swapEntryId !== null)) {
            return refuse('pozice patří ke vstupu s ochranou (jeho SL/TP se právě zakládají nebo hlídají) — další ochranu nezadávám');
          }
          // Těsně po vyplnění může být místní pozice ještě stará (např. právě vyplněná ochrana): počkat na zprávu
          // o pozici, která přišla až PO posledním vyplnění, a na krátké usazení.
          const filledAt = this.lastFillAt.get(symbol);
          if (filledAt !== undefined && ((this.lastPositionAt.get(symbol) ?? 0) < filledAt || this.now() - filledAt < (this.config.positionSettleMs ?? 1_000))) {
            return refuse('pozice se právě mění (čerstvé vyplnění) — ochranu zadej za okamžik');
          }
          const server = this.config.serverPrice?.(symbol, pairWith ? 'protect-start' : 'protect') ?? null;
          if (server === null) return refuse('služba nemá čerstvou cenu — ochranu nezadávám (spustila by se možná hned)');
          const long = net > 0;
          // SL na ztrátové straně trhu, TP na ziskové; jinak by se příkaz spustil/vyplnil okamžitě.
          const below = price < server;
          if (kind === 'stop' ? long !== below : long === below) return refuse(kind === 'stop' ? 'SL je na špatné straně trhu — spustil by se hned' : 'TP je na špatné straně trhu — vyplnil by se hned');
          const distance = Math.round(Math.abs(price - server) / spec.tickSize);
          if (distance < 1) return refuse('ochrana je příliš blízko trhu');
          if (distance > this.maxTicks(kind)) return refuse(`ochrana je ${distance} ticků od trhu — víc než povolených ${this.maxTicks(kind)}`);
          if (pairWith) {
            // Víc kusů: pozice musí před výměnou i po zrušení staré nohy sedět s potvrzenými vyplněními. Kdyby se stará
            // noha během rušení částečně vyplnila, pozice se změní a nový pár se nezadá.
            if (this.broker.executionNet(accountId, symbol) !== net) return refuse('pozice zatím nesouhlasí s vyplněními — ochranu zadej za okamžik');
            const stopPrice = kind === 'stop' ? price : pairWith.stopPrice!;
            const targetPrice = kind === 'target' ? price : pairWith.limitPrice!;
            // Obě ceny musí dávat smysl i spolu a stávající noha musí být pořád na své straně trhu (jinak by se
            // nový pár spustil hned).
            if (long ? !(stopPrice < server && server < targetPrice) : !(targetPrice < server && server < stopPrice)) return refuse('SL a TP musí ležet na opačných stranách trhu — stávající ochrana je už u ceny');
            if (this.legsUncertain.has(symbol) || this.legsMoving.has(symbol)) return refuse('změna ochrany na tomto kontraktu právě běží nebo skončila nejistě — ověř stav a potvrď incident');
            this.seenClientIds.add(clientId);
            this.legsMoving.add(symbol);
            // Rezervace kontraktu po celou výměnu: vstup, přikoupení ani jiná ochrana mezitím neprojdou.
            this.reserved.set(tag, { symbol, quantity: 0 });
            const fail = (kindOf: string, message: string): LocalExecResult => {
              // Od zrušení původní ochrany je každý nedokončený krok stav, který musí vidět a potvrdit člověk.
              this.incidents.push({ kind: kindOf, message, at: this.now() });
              if (this.incidents.length > 30) this.incidents.shift();
              this.setBlocked(`${kindOf}: ${message}`.slice(0, 240), '');
              this.legsUncertain.add(symbol);
              this.changed();
              return { ok: false, sent: 'unknown', error: message };
            };
            try {
              // 0) Trvalá značka před prvním zápisem; když ji nejde uložit, výměna se nezačne.
              // Víc kusů: stará noha se nesmí dát částečně vyplnit — trh musí být od její ceny dost daleko (8 kroků),
              // jinak by pozdní dílčí vyplnění dalo nový pár na víc kusů, než pozice má.
              if (quantity > 1) {
                if (this.config.multiPairSwap !== true) return refuse('výměna SL/TP za pár u víc kusů je na tomto účtu vypnutá — zadej SL i TP najednou, nebo po jednom kusu');
                const near = this.config.serverPrice?.(symbol, 'protect-start') ?? null;
                const oldPrice = pairWith.stopPrice ?? pairWith.limitPrice;
                const tick = this.config.symbols[symbol]?.tickSize ?? 0;
                if (near === null || oldPrice === undefined || tick <= 0 || Math.abs(near - oldPrice) < 8 * tick) return refuse('trh je blízko stávající ochrany — výměnu u víc kusů teď neodesílám');
              }
              // Jediné místo pro značku drží běžící přikoupení se zvětšením SL (i na jiném kontraktu) — nepřepsat ho.
              if (this.stopGrowRunning.size > 0) return refuse('právě běží přikoupení se zvětšením SL — výměnu ochrany zkus za okamžik');
              if (!this.setReplaceMarker({ symbol, at: this.now() })) return refuse('značku výměny ochrany nejde uložit — nic neměním');
              // 1) Zrušit původní nohu a POČKAT na potvrzení stavem. Bez potvrzení se pár nezadává (hrozily by dvě ochrany).
              try {
                if (swapEntryId !== null && !pairWith.tag?.startsWith(PROTECT_TAG)) {
                  // Nohy vstupu: zruší je adaptér a záznam ochrany vstupu uzavře. Bez potvrzení se pár nezadává.
                  const released = await this.broker.releaseBracketLeg(accountId, swapEntryId, pairLegs.map((leg) => leg.brokerOrderId));
                  if (!released) return fail('protect-replace-uncertain', `zrušení původního ${kind === 'stop' ? 'TP' : 'SL'} ze vstupu není potvrzené — nový pár nezadávám; ověř u brokera, jakou ochranu pozice má`);
                } else {
                  await this.broker.cancelOrder(accountId, pairWith.brokerOrderId);
                }
              } catch (error) {
                // Prokazatelně neodesláno = nic se nezměnilo. Cokoli jiného: stará ochrana mohla zmizet → incident.
                if (error instanceof BrokerRequestNotSentError) { this.setReplaceMarker(null); throw error; }
                return fail('protect-replace-uncertain', `zrušení původního ${kind === 'stop' ? 'TP' : 'SL'} skončilo nejistě (${error instanceof Error ? error.message : String(error)}) — nový pár nezadávám; ověř u brokera, jakou ochranu pozice má`);
              }
              const deadline = this.now() + (this.config.moveConfirmMs ?? 1_500);
              for (;;) {
                const olds = pairLegs.map((leg) => this.orders.get(leg.brokerOrderId));
                if (olds.every((old) => old && TERMINAL.has(old.status))) {
                  if (olds.some((old) => old!.status !== 'canceled' || old!.filledQuantity > 0)) return fail('protect-replace-interrupted', `původní ${kind === 'stop' ? 'TP' : 'SL'} se mezitím vyplnil — druhou ochranu nezadávám, zkontroluj pozici`);
                  // Víc kusů: pozdní dílčí vyplnění staré nohy by dalo pár na víc kusů, než pozice má (obrat pozice).
                  if (quantity > 1) {
                    // Všechny nohy naráz: společné usazovací okno, ať pozice není bez ochrany déle, než musí.
                    const problems = await Promise.all(pairLegs.map((leg) => this.canceledUnfilled(accountId, leg.brokerOrderId)));
                    const problem = problems.find(Boolean);
                    if (problem) return fail('protect-replace-interrupted', `původní ${kind === 'stop' ? 'TP' : 'SL'} je zrušený, ale ${problem} — nový pár nezadávám, zkontroluj pozici a její ochranu`);
                  }
                  break;
                }
                if (this.now() >= deadline) return fail('protect-replace-uncertain', `zrušení původního ${kind === 'stop' ? 'TP' : 'SL'} není potvrzené — nový pár nezadávám; ověř u brokera, jakou ochranu pozice má`);
                await new Promise((resolve) => setTimeout(resolve, 20));
              }
              // 2) Stav se během čekání nesměl změnit: stejná pozice, žádný jiný příkaz, cena pořád mezi SL a TP.
              const netNow = this.positions.get(symbol)?.netQuantity ?? 0;
              const others = [...this.orders.values()].filter((order) => order.symbol === symbol && !TERMINAL.has(order.status));
              const fresh = this.config.serverPrice?.(symbol, 'in-flight') ?? null;
              const elsewhere = [...this.reserved].some(([reservedTag, item]) => item.symbol === symbol && reservedTag !== tag);
              const execNow = this.broker.executionNet(accountId, symbol);
              const priceOk = fresh !== null && (long ? stopPrice < fresh && fresh < targetPrice : targetPrice < fresh && fresh < stopPrice);
              const stillOk = netNow === net && execNow === net && others.length === 0 && !elsewhere && priceOk;
              if (!stillOk) {
                // Co přesně se změnilo — jen do textu incidentu (diagnostika), rozhodnutí výše se tím nemění.
                const why = [
                  netNow !== net ? `pozice ${net} → ${netNow}` : '',
                  execNow !== net ? `vyplnění dávají ${execNow ?? 'neznámo'} místo ${net}` : '',
                  others.length ? `pracuje jiný příkaz (${others.map((order) => order.brokerOrderId).join(', ')})` : '',
                  elsewhere ? 'na cestě je jiný příkaz' : '',
                  !priceOk ? (fresh === null ? 'chybí čerstvá cena' : `cena ${fresh} není mezi SL ${stopPrice} a TP ${targetPrice}`) : '',
                ].filter(Boolean).join('; ');
                return fail('protection-removed', `původní ochrana je zrušená a nový pár SL+TP neodešel — pozice ${netNow === 0 ? 'je zavřená' : NO_PROTECTION_HINT} (změnilo se: ${why.slice(0, 200) || 'neurčeno'})`);
              }
              // 3) Jeden zápis: svázaný pár. Neodeslaný i nejistý výsledek = pozice může být bez ochrany → incident, nic se neopakuje.
              const stopTag = `${PROTECT_TAG}${clientId.slice(0, 26)}-s`;
              const targetTag = `${PROTECT_TAG}${clientId.slice(0, 26)}-t`;
              let pair;
              try {
                pair = await this.broker.placeExitPair({ accountId, symbol, side: exitSide, quantity, stop: { tag: stopTag, stopPrice }, target: { tag: targetTag, limitPrice: targetPrice } });
              } catch (error) {
                const text = error instanceof Error ? error.message : String(error);
                return fail('protection-removed', error instanceof BrokerRequestNotSentError
                  ? `původní ochrana je zrušená a nový pár SL+TP neodešel — pozice ${NO_PROTECTION_HINT} (${text})`
                  : `původní ochrana je zrušená a výsledek nového páru SL+TP není znám (${text}) — ověř u brokera, jakou ochranu pozice má`);
              }
              // 4) Úspěch až podle stavu: obě nohy pracují.
              const confirmBy = this.now() + (this.config.moveConfirmMs ?? 1_500);
              for (;;) {
                // Role se berou podle ZNAČEK a typu v knize, ne podle pořadí ID v odpovědi (to burza nezaručuje).
                const byTag = (wanted: string) => [...this.orders.values()].find((order) => order.tag === wanted && [pair.stopOrderId, pair.targetOrderId].includes(order.brokerOrderId));
                const stop = byTag(stopTag);
                const target = byTag(targetTag);
                if (stop?.status === 'working' && target?.status === 'working') {
                  if (stop.orderType !== 'Stop' || target.orderType !== 'Limit' || stop.stopPrice !== stopPrice || target.limitPrice !== targetPrice || stop.quantity !== quantity || target.quantity !== quantity) {
                    return fail('protect-replace-uncertain', 'nový pár SL+TP má jiný tvar, než byl zadán — ověř u brokera ceny a typy obou příkazů');
                  }
                  this.setReplaceMarker(null);
                  return { ok: true, result: { orderId: kind === 'stop' ? stop.brokerOrderId : target.brokerOrderId, stopOrderId: stop.brokerOrderId, targetOrderId: target.brokerOrderId, quantity, paired: true } };
                }
                if ((stop && TERMINAL.has(stop.status)) || (target && TERMINAL.has(target.status))) return fail('protection-removed', 'nový pár SL+TP burza nepřijala (nebo se hned spustil) — zkontroluj pozici a její ochranu');
                if (this.now() >= confirmBy) return fail('protect-replace-uncertain', 'nový pár SL+TP není potvrzený stavem — ověř u brokera, jakou ochranu pozice má');
                await new Promise((resolve) => setTimeout(resolve, 20));
              }
            } finally {
              this.legsMoving.delete(symbol);
              this.reserved.delete(tag);
            }
          }
          this.seenClientIds.add(clientId);
          this.reserved.set(tag, { symbol, quantity: 0 });
          let ack;
          try {
            ack = await this.broker.placeOrder({
              tag, accountId, symbol, side: long ? 'Sell' : 'Buy', quantity: restQuantity ?? quantity,
              orderType: kind === 'stop' ? 'Stop' : 'Limit', ...(kind === 'stop' ? { stopPrice: price } : { limitPrice: price }),
            });
          } catch (error) {
            if (error instanceof BrokerRequestNotSentError) this.reserved.delete(tag);
            throw error;
          }
          return { ok: true, result: { orderId: ack.brokerOrderId, quantity: restQuantity ?? quantity, ...(restQuantity !== null ? { rest: true } : {}) } };
        }
        case 'move': {
          const orderId = typeof command.orderId === 'string' ? command.orderId : '';
          const order = this.orders.get(orderId);
          if (!order || TERMINAL.has(order.status)) return refuse(`příkaz ${orderId || '?'} nepracuje`);
          const spec = this.config.symbols[order.symbol];
          if (!spec) return refuse(`kontrakt ${order.symbol} není povolený`);
          const price = command.price;
          if (!finite(price) || price <= 0) return refuse('posun bez platné ceny');
          if (!this.onGrid(price, spec.tickSize)) refuse(`cena ${price} neleží na kroku ceny ${spec.tickSize}`);
          // Posouvat jde jen to, co služba sama zná: nohu vlastního vstupu (podle její role)
          // a vlastní obyčejný Limit. Nic jiného — typ cizího příkazu by se změnou přepsal.
          const leg = this.broker.listBrackets(accountId).flatMap((bracket) => bracket.legs).find((item) => item.orderId === orderId);
          if (leg) {
            if (leg.role !== 'stop' && leg.role !== 'target') return refuse('u nohy ještě není znám typ — posun neodesílám');
            // Pozice s víc ochranami: role se posouvá celá (`move-legs`), jinak by se ceny rozešly bez vědomí obsluhy.
            if (this.legsUncertain.has(order.symbol) || this.legsMoving.has(order.symbol)) return refuse('posun SL/TP na tomto kontraktu právě běží nebo skončil nejistě — ověř ceny u brokera a potvrď incident');
            const siblings = this.legsOf(accountId, order.symbol);
            if (!siblings) return refuse('na kontraktu pracuje příkaz, který služba nezná — posun neodesílám');
            if ((leg.role === 'stop' ? siblings.stops : siblings.targets).length > 1) {
              if (!this.manageMulti()) return refuse('pozice má víc ochran — posun jde jen pro všechny najednou');
              // Části pozice jsou nezávislé a smí mít různé ceny: posun JEDNÉ nohy se stejnými kontrolami jako společný
              // posun (strana trhu, vzdálenost, potvrzená noha), pod zámkem posunu a s potvrzením stavem.
              const server = this.config.serverPrice?.(order.symbol) ?? null;
              if (server === null) return refuse('služba nemá čerstvou cenu — ochranu neposouvám');
              const held = this.positions.get(order.symbol)?.netQuantity ?? 0;
              if (held === 0) return refuse('není otevřená pozice');
              const below = price < server;
              if (leg.role === 'stop' ? (held > 0) !== below : (held > 0) === below) return refuse('nová cena ochrany je na špatné straně trhu — spustila by se hned');
              const distance = Math.round(Math.abs(price - server) / spec.tickSize);
              if (distance < 1) return refuse('ochrana je příliš blízko trhu');
              if (distance > this.maxTicks(leg.role)) return refuse(`ochrana je ${distance} ticků od trhu — víc než povolených ${this.maxTicks(leg.role)}`);
              if (order.status !== 'working') return refuse('noha ještě není potvrzená burzou — posun neodesílám');
              if (order.filledQuantity > 0) return refuse('noha se už plní — cenu neměním');
              if ((leg.role === 'stop' ? order.stopPrice : order.limitPrice) === price) return refuse('nic se nemění');
              this.legsMoving.add(order.symbol);
              try {
                this.lastLegWriteAt.set(order.symbol, this.now());
                const writeAt = this.now();
                const priceOfLeg = (item: BrokerOrder) => (leg.role === 'stop' ? item.stopPrice : item.limitPrice);
                const oldPrice = priceOfLeg(order);
                await this.broker.modifyOrder(accountId, orderId, {
                  quantity: order.quantity, orderType: leg.role === 'stop' ? 'Stop' : 'Limit', ...(leg.role === 'stop' ? { stopPrice: price } : { limitPrice: price }),
                });
                const deadline = this.now() + (this.config.moveConfirmMs ?? 1_500);
                for (let round = 0; round < 400; round += 1) {
                  const current = this.orders.get(orderId);
                  if (current && (leg.role === 'stop' ? current.stopPrice : current.limitPrice) === price) return { ok: true, result: { orderId } };
                  // Doložené odmítnutí brokerem, noha dál na staré ceně: známý výsledek, ne nejistota (11. 12. 2026).
                  const refusal = this.brokerRefusal(orderId, writeAt, oldPrice, priceOfLeg);
                  if (refusal !== null) return { ok: false, sent: false, brokerRejected: true, error: `broker posun odmítl (${refusal}) — noha zůstává na původní ceně` };
                  // Noha mezitím skončila (vyplnění, zrušení): cena už nic neznamená, stav ukáže kniha.
                  if (current && TERMINAL.has(current.status)) return { ok: false, sent: 'unknown', error: 'noha během posunu skončila (vyplnila se nebo byla zrušena) — zkontroluj pozici' };
                  if (this.now() >= deadline) break;
                  await new Promise((resolve) => setTimeout(resolve, 20));
                }
                this.legsUncertain.add(order.symbol);
                this.setBlocked(`move-leg-uncertain: posun nohy ${orderId} není potvrzený`.slice(0, 240), order.symbol);
                this.changed();
                return { ok: false, sent: 'unknown', error: 'posun nohy není potvrzený — ověř ceny SL/TP u brokera a potvrď incident' };
              } catch (error) {
                if (!(error instanceof BrokerRequestNotSentError)) { this.legsUncertain.add(order.symbol); this.setBlocked(`move-leg-uncertain: posun nohy ${orderId} skončil nejistě`.slice(0, 240), order.symbol); this.changed(); }
                throw error;
              } finally { this.legsMoving.delete(order.symbol); }
            }
            this.lastLegWriteAt.set(order.symbol, this.now());
            await this.broker.modifyOrder(accountId, orderId, {
              quantity: order.quantity, orderType: leg.role === 'stop' ? 'Stop' : 'Limit', ...(leg.role === 'stop' ? { stopPrice: price } : { limitPrice: price }),
            });
          } else if ((consentProblem !== null || this.blocked !== null) && !order.tag?.startsWith(PROTECT_TAG)) {
            // Bez platného souhlasu (nebo při zastavení) ani pod blokujícím incidentem se čekající vstup nesmí přitáhnout
            // k trhu — vyplnění by byl nový obchod (Codex 29. 11., v3 P1-5: přímý `move` dřív prošel). Zrušit jde vždy.
            return refuse(consentProblem !== null
              ? `obchodování na skutečném účtu je vypnuté: ${consentProblem} — čekající vstup jde jen zrušit`
              : `nové vstupy jsou zastavené, dokud nepotvrdíš incident (${this.blocked}) — čekající vstup jde jen zrušit`);
          } else if (order.tag?.startsWith('ui-') && (order.limitPrice !== undefined || order.stopPrice !== undefined)
            && (this.broker.listBrackets(accountId).some((bracket) => bracket.entryId === orderId) || order.orderType === 'Stop')) {
            // Čekající vlastní vstup s ochranou (Limit i Stop) a vlastní holý Stop: mění se jen jeho cena.
            // SL/TP jsou vzdálenosti od vyplnění, posunou se s ním.
            const stopEntry = order.stopPrice !== undefined;
            // Typ se nemění: Stop má jen spoušť, Limit jen limitní cenu. Cokoli jiného (např. Stop Limit po zásahu jinde) neposouvám.
            const bracketed = this.broker.listBrackets(accountId).some((bracket) => bracket.entryId === orderId);
            // (Vstup s ochranou má v knize typ „bracket"; holý vstup svůj skutečný typ.)
            if ((order.stopPrice !== undefined && order.limitPrice !== undefined) || order.orderType !== (bracketed ? 'Unsupported' : stopEntry ? 'Stop' : 'Limit')) {
              return refuse('vstup má jiný typ, než s jakým vznikl — neposouvám ho (zruš ho a zadej znovu)');
            }
            if (order.filledQuantity > 0) return refuse('vstup se už plní — cenu neměním');
            const server = this.config.serverPrice?.(order.symbol, 'entry') ?? null;
            if (server === null) return refuse('služba nemá čerstvou cenu — posun vstupu neodesílám');
            // Víc kusů (4. 12. 2026, dřív jen 1 kontrakt): částečné plnění BĚHEM změny není změřené, proto se posun
            // pustí jen tehdy, když je trh od staré i nové ceny aspoň 8 kroků — vyplnit se v tu chvíli nemůže.
            // Kdyby se přesto začal plnit, ohlásí se incident (ochranu kontroluje hlídač vstupu jako u každého plnění).
            const multiMove = order.quantity > 1;
            if (multiMove) {
              const oldPrice = stopEntry ? order.stopPrice! : order.limitPrice!;
              const gap = 8 * spec.tickSize - 1e-9;
              if (Math.abs(server - oldPrice) < gap || Math.abs(server - price) < gap) {
                return refuse('trh je blízko ceny vstupu — posun vstupu s víc kusy teď neodesílám (mohl by se částečně vyplnit během změny)');
              }
            }
            if (stopEntry) {
              // Spoušť musí zůstat ZA trhem ve směru vstupu, jinak by se Stop spustil hned.
              if (order.side === 'Buy' ? price <= server : price >= server) return refuse('nová spoušť Stopu je na špatné straně trhu — spustil by se hned');
            } else if (order.side === 'Buy' ? price > server : price < server) {
              // Přes trh by se vyplnil jinde, než kde graf ukazuje vstup i ochranu.
              return refuse('nová cena Limitu je přes trh — vyplnil by se hned za jinou cenu; zruš ho a použij Market');
            }
            // Těsně před zápisem znovu (zastavení mohl mezitím zapnout jiný proces — CLI).
            const lateMove = liveLate();
            if (lateMove !== null || this.blocked !== null) return refuse(lateMove !== null ? `${lateMove} — čekající vstup jde jen zrušit` : `nové vstupy jsou zastavené, dokud nepotvrdíš incident (${this.blocked}) — čekající vstup jde jen zrušit`);
            this.lastLegWriteAt.set(order.symbol, this.now());
            await this.broker.modifyOrder(accountId, orderId, { quantity: order.quantity, orderType: stopEntry ? 'Stop' : 'Limit', ...(stopEntry ? { stopPrice: price } : { limitPrice: price }) });
            // Úspěch až podle stavu: nová cena je v knize A (u vstupu s ochranou) příkaz ochranu dál nese. Zachování
            // ochrany po změně stojí na měření z 17. 11. 2026 — kdyby ji Rithmic zahodil, musí se to poznat hned.
            const deadline = this.now() + (this.config.moveConfirmMs ?? 1_500);
            for (;;) {
              const current = this.orders.get(orderId);
              if (current && (stopEntry ? current.stopPrice : current.limitPrice) === price) {
                if (multiMove && current.filledQuantity > 0) {
                  this.incidents.push({ kind: 'entry-filled-during-move', message: `vstup ${orderId} se během posunu začal plnit (${current.filledQuantity}/${current.quantity}) — zkontroluj SL/TP u brokera`, at: this.now() });
                  if (this.incidents.length > 30) this.incidents.shift();
                  this.changed();
                }
                if (!bracketed) break;
                if (current.brokerOrderType?.startsWith('BRACKET:') && this.broker.listBrackets(accountId).some((bracket) => bracket.entryId === orderId)) break;
                this.setBlocked(`bracket-lost-after-move: vstup ${orderId} po posunu nenese ochranu — zkontroluj a případně ho zruš`.slice(0, 240), '');
                this.changed();
                return { ok: false, sent: 'unknown', error: 'vstup po posunu nenese SL/TP — nové vstupy stojí, zkontroluj příkaz u brokera' };
              }
              if (this.now() >= deadline) return { ok: false, sent: 'unknown', error: 'posun vstupu nebyl potvrzen stavem — ověř cenu příkazu' };
              await new Promise((resolve) => setTimeout(resolve, 25));
            }
          } else if (order.tag?.startsWith(PROTECT_TAG) && (order.orderType === 'Stop' || order.orderType === 'Limit')) {
            // Samostatná ochrana: jen cena, typ ani množství se nemění. Stejné meze jako při zadání.
            if (this.legsMoving.has(order.symbol)) return refuse('změna ochrany na tomto kontraktu právě běží — počkej na výsledek');
            const server = this.config.serverPrice?.(order.symbol) ?? null;
            if (server === null) return refuse('služba nemá čerstvou cenu — ochranu neposouvám');
            const closesLong = order.side === 'Sell';
            const below = price < server;
            if (order.orderType === 'Stop' ? closesLong !== below : closesLong === below) return refuse('nová cena ochrany je na špatné straně trhu — spustila by se hned');
            const distance = Math.round(Math.abs(price - server) / spec.tickSize);
            if (distance < 1) return refuse('ochrana je příliš blízko trhu');
            if (distance > this.maxTicks((order.orderType === 'Stop' ? 'stop' : 'target'))) return refuse(`ochrana je ${distance} ticků od trhu — víc než povolených ${this.maxTicks((order.orderType === 'Stop' ? 'stop' : 'target'))}`);
            this.lastLegWriteAt.set(order.symbol, this.now());
            await this.broker.modifyOrder(accountId, orderId, {
              quantity: order.quantity, orderType: order.orderType, ...(order.orderType === 'Stop' ? { stopPrice: price } : { limitPrice: price }),
            });
          } else if (order.orderType === 'Limit' && order.tag?.startsWith('ui-')) {
            // Holý vlastní Limit: stejná pozdní kontrola jako u ostatních posunů vstupu (Codex 29. 11., 3. kolo, P1-3).
            const lateBare = liveLate();
            if (lateBare !== null || this.blocked !== null) return refuse(lateBare !== null ? `${lateBare} — čekající vstup jde jen zrušit` : `nové vstupy jsou zastavené, dokud nepotvrdíš incident (${this.blocked}) — čekající vstup jde jen zrušit`);
            this.lastLegWriteAt.set(order.symbol, this.now());
            await this.broker.modifyOrder(accountId, orderId, { quantity: order.quantity, orderType: 'Limit', limitPrice: price });
          } else {
            return refuse('posouvat jde jen SL/TP vlastního vstupu a vlastní čekající Limit');
          }
          return { ok: true, result: { orderId } };
        }
        case 'move-legs': {
          const symbol = typeof command.symbol === 'string' ? command.symbol : '';
          const spec = this.config.symbols[symbol];
          if (!spec) return refuse(`kontrakt ${symbol || '?'} není povolený`);
          if (command.role !== 'stop' && command.role !== 'target') refuse('role musí být stop nebo target');
          const role = command.role as 'stop' | 'target';
          const price = command.price;
          if (!finite(price) || price <= 0) return refuse('posun bez platné ceny');
          if (!this.onGrid(price, spec.tickSize)) refuse(`cena ${price} neleží na kroku ceny ${spec.tickSize}`);
          const server = this.config.serverPrice?.(symbol, 'protect-start') ?? null;
          if (server === null) return refuse('služba nemá čerstvou cenu — ochranu neposouvám');
          const net0 = this.positions.get(symbol)?.netQuantity ?? 0;
          if (net0 === 0) return refuse('není otevřená pozice');
          const long = net0 > 0;
          const below = price < server;
          if (role === 'stop' ? long !== below : long === below) return refuse('nová cena ochrany je na špatné straně trhu — spustila by se hned');
          const distance = Math.round(Math.abs(price - server) / spec.tickSize);
          if (distance < 1) return refuse('ochrana je příliš blízko trhu');
          if (distance > this.maxTicks(role)) return refuse(`ochrana je ${distance} ticků od trhu — víc než povolených ${this.maxTicks(role)}`);
          const priceOf = (order: BrokerOrder) => (role === 'stop' ? order.stopPrice : order.limitPrice);
          if (this.legsUncertain.has(symbol)) return refuse('poslední posun SL/TP skončil nejistě — ověř ceny u brokera a potvrď incident');
          if (this.legsMoving.has(symbol)) return refuse('jiný posun SL/TP právě běží');
          // `subset` (jen s `multiEntry`): posouvají se JEN nohy vyjmenované v `expect` (části se stejnou cenou);
          // ostatní části mají vlastní cenu a zůstávají. Bez něj platí „všechny nohy role".
          const subsetIds = command.subset === true && this.manageMulti() && Array.isArray(command.expect)
            ? new Set((command.expect as Array<{ orderId?: unknown }>).map((item) => String(item.orderId))) : null;
          const legsNow = () => {
            const all = this.legsOf(accountId, symbol);
            const list = all ? (role === 'stop' ? all.stops : all.targets) : null;
            return list && subsetIds ? list.filter((order) => subsetIds.has(order.brokerOrderId)) : list;
          };
          const list = legsNow();
          if (!list) return refuse('na kontraktu pracuje příkaz, který služba nezná — posun neodesílám');
          if (list.length === 0) return refuse(`pozice nemá ${role === 'stop' ? 'SL' : 'TP'}`);
          // Posun existujících noh nezávisí na stropu pro NOVÉ části (strop se mohl po restartu snížit) — jen na pevné mezi.
          if (list.length > 50) return refuse(`příliš mnoho ochran (${list.length}) — posun neodesílám`);
          if (list.some((order) => order.status !== 'working')) return refuse('některá noha ještě není potvrzená burzou — posun neodesílám');
          // „Co jsem viděl": přesně tyto nohy na těchto cenách (ne jen jedna cena — změna druhé nohy by se schovala).
          const expected = Array.isArray(command.expect) ? command.expect as Array<{ orderId?: unknown; price?: unknown }> : null;
          if (!expected || expected.length !== list.length || !list.every((order) => expected.some((item) => item.orderId === order.brokerOrderId && item.price === priceOf(order)))) {
            return refuse('stav se mezitím změnil — čáry už neodpovídají příkazům u brokera');
          }
          const ids = list.map((order) => order.brokerOrderId);
          const fillMark = this.lastFillAt.get(symbol);
          const startedAt = this.now();
          const budget = this.config.moveLegsBudgetMs ?? 2_000;
          const moved: string[] = [];
          let legStartedAt = startedAt;
          const stop = (sent: false | 'unknown', why: string): LocalExecResult => {
            // Nejistý výsledek zastaví další změny noh i přikoupení, dokud ho obsluha nepotvrdí.
            if (sent === 'unknown') {
              this.legsUncertain.add(symbol);
              this.setBlocked(`move-legs-uncertain: ${why}`.slice(0, 240), symbol);
              this.changed();
            }
            return { ok: false, sent, error: `${moved.length ? `posunuto: ${moved.join(', ')}; ` : ''}${why} — zbytek neodesílám, zkontroluj ceny SL/TP` };
          };
          // Noha, která se během posunu VYPLNILA (trh ji spustil dřív, než změna doběhla), je známý výsledek, ne nejistota:
          // ochrana udělala svou práci a pozice se o ni zmenšila. 9. 12. 2026 to na TEST013 (SL posunutý zpět nad vstup,
          // 1 ks se mezitím spustil) založilo `move-legs-uncertain`, kopírka se vypnula a další obchod se nezkopíroval.
          const filledLegs = (): string[] => ids.filter((id) => this.orders.get(id)?.status === 'filled');
          const triggered = (hit: string[]): LocalExecResult => {
            this.changed();
            return { ok: true, result: { moved, unchanged: 0, triggered: hit, notMoved: ids.filter((id) => !moved.includes(id) && !hit.includes(id)) } };
          };
          this.legsMoving.add(symbol);
          try {
            for (const legId of ids) {
              const current = this.orders.get(legId);
              if (current && priceOf(current) === price && current.status === 'working') continue; // už na ceně
              const hitBefore = filledLegs();
              if (hitBefore.length > 0) return triggered(hitBefore);
              // Před KAŽDÝM zápisem: stejné nohy, stejná pozice, žádné nové vyplnění, dost času.
              const again = legsNow();
              const netNow = this.positions.get(symbol)?.netQuantity ?? 0;
              if (!current || TERMINAL.has(current.status) || !again || again.length !== ids.length || !again.every((order) => ids.includes(order.brokerOrderId))
                || netNow !== net0 || this.lastFillAt.get(symbol) !== fillMark) {
                return stop(moved.length ? 'unknown' : false, 'pozice nebo ochrana se během posunu změnila');
              }
              // Mez na JEDNU nohu (předchozí nesmí trvat déle než rozpočet) a celková mez pod lhůtou odpovědi appky.
              if (moved.length > 0 && (this.now() - legStartedAt > budget || this.now() - startedAt > (this.config.moveLegsTotalMs ?? 10_000))) return stop('unknown', 'posun předchozích noh trval příliš dlouho');
              legStartedAt = this.now();
              // Trh se mezi nohami hýbe: stranu a vzdálenost ověřit znovu z čerstvé ceny, jinak by zápis mohl ochranu hned spustit.
              const fresh = this.config.serverPrice?.(symbol, moved.length ? 'in-flight' : 'protect-start') ?? null;
              const freshBelow = fresh !== null && price < fresh;
              if (fresh === null || (role === 'stop' ? long !== freshBelow : long === freshBelow) || Math.round(Math.abs(price - fresh) / spec.tickSize) < 1) {
                return stop(moved.length ? 'unknown' : false, fresh === null ? 'služba nemá čerstvou cenu — další nohu neposouvám' : 'cena trhu se mezitím dostala za novou cenu ochrany');
              }
              try {
                this.lastLegWriteAt.set(symbol, this.now());
                await this.broker.modifyOrder(accountId, legId, { quantity: current.quantity, orderType: role === 'stop' ? 'Stop' : 'Limit', ...(role === 'stop' ? { stopPrice: price } : { limitPrice: price }) });
              } catch (error) {
                const notSent = error instanceof BrokerRequestNotSentError;
                const hitOnError = filledLegs();
                if (hitOnError.length > 0) return triggered(hitOnError);
                // Po první chybě konec — další zápis po neodeslaném nebo nejistém by šel naslepo.
                return stop(notSent && moved.length === 0 ? false : 'unknown', `noha ${legId}: ${error instanceof Error ? error.message : String(error)}`);
              }
              const deadline = this.now() + (this.config.moveConfirmMs ?? 1_500);
              for (;;) {
                const after = this.orders.get(legId);
                if (after && priceOf(after) === price) break;
                const hitDuring = filledLegs();
                if (hitDuring.length > 0) return triggered(hitDuring);
                // Broker změnu DOLOŽENĚ odmítl (NOT_MODIFIED, např. „stop price must be above trade price“ — trh je už za
                // novou cenou) a noha dál pracuje na staré ceně: známý výsledek, ne nejistota. 11. 12. 2026 to u followerů
                // (SL leadera posunutý na trh) založilo `move-legs-uncertain` a kopírka je po výstupu leadera nezavřela.
                // Jen když ještě nic jiného posunuto není — jinak zůstává nejistota (zbytek noh je jinde, než čeká obsluha).
                const refusal = this.brokerRefusal(legId, legStartedAt, priceOf(current), priceOf);
                if (refusal !== null) {
                  if (moved.length) return stop('unknown', `noha ${legId}: broker posun odmítl (${refusal})`);
                  return { ok: false, sent: false, brokerRejected: true, error: `noha ${legId}: broker posun odmítl (${refusal}) — zbytek neodesílám, zkontroluj ceny SL/TP` };
                }
                if (this.now() >= deadline) return stop('unknown', `noha ${legId}: posun nebyl potvrzen stavem`);
                await new Promise((resolve) => setTimeout(resolve, 25));
              }
              moved.push(legId);
            }
            // Závěrem znovu: všechny původní nohy pracují na nové ceně.
            const hitAfter = filledLegs();
            if (hitAfter.length > 0) return triggered(hitAfter);
            const final = legsNow();
            if (!final || final.length !== ids.length || !final.every((order) => ids.includes(order.brokerOrderId) && priceOf(order) === price && order.status === 'working')
              || (this.positions.get(symbol)?.netQuantity ?? 0) !== net0 || this.lastFillAt.get(symbol) !== fillMark) {
              return stop('unknown', 'po posunu nohy neodpovídají očekávání');
            }
            return { ok: true, result: { moved, unchanged: ids.length - moved.length } };
          } finally {
            this.legsMoving.delete(symbol);
          }
        }
        case 'cancel': {
          const orderId = typeof command.orderId === 'string' ? command.orderId : '';
          const target = this.orders.get(orderId);
          if (!target) return refuse(`příkaz ${orderId || '?'} neznám`);
          // Jen vlastní příkazy (vstup `ui-`, samostatná ochrana `uiprot-`). Příkaz zadaný jinde služba neruší —
          // to, že ho graf jen zobrazuje, je pojistka obrazovky, ne služby. Brzda (`flatten`) ruší na kontraktu vše.
          if (!target.tag || !(target.tag.startsWith('ui-') || target.tag.startsWith(PROTECT_TAG) || target.tag.startsWith('uiflat-'))) return refuse('rušit jde jen příkaz zadaný z této appky — cizí příkaz zruš tam, kde vznikl (nebo zavři pozici)');
          // Svázaný pár SL+TP: zrušení jedné nohy zruší na burze OBĚ → u otevřené pozice by zmizela celá ochrana.
          // Rozhoduje značka nohy páru (`-s` / `-t`), ne to, jestli služba sestru zrovna vidí (zpráva o ní může být pozadu).
          if (target.tag.startsWith(PROTECT_TAG) && (this.positions.get(target.symbol)?.netQuantity ?? 0) !== 0
            && (/-[st]$/.test(target.tag) || [...this.orders.values()].some((order) => order !== target && order.symbol === target.symbol && !TERMINAL.has(order.status) && order.tag?.startsWith(PROTECT_TAG)))) {
            return refuse('SL a TP jsou svázané — zrušením jednoho by zmizely oba; posuň je, nebo zavři pozici');
          }
          await this.broker.cancelOrder(accountId, orderId);
          return { ok: true, result: { orderId } };
        }
        case 'flatten': {
          const symbol = typeof command.symbol === 'string' ? command.symbol : '';
          if (!this.config.symbols[symbol]) return refuse(`kontrakt ${symbol || '?'} není povolený`);
          const clientId = typeof command.clientId === 'string' ? command.clientId : '';
          if (!CLIENT_ID.test(clientId)) refuse('clientId musí mít 1–30 znaků [A-Za-z0-9_-]');
          // Rozdělané částečné zavření (ochrana zmenšená, výstup 1 ks na cestě) se nejdřív nechá doběhnout (nejdéle pár sekund):
          // zavření vedle pracujícího výstupu by mohlo pozici obrátit.
          this.flattenSentAt.set(symbol, this.now());
          // Každé zavření zneplatní rozdělanou výměnu čekajícího vstupu (nový vstup po brzdě už neodejde).
          this.flattenCount.set(symbol, (this.flattenCount.get(symbol) ?? 0) + 1);
          // Brzda čeká nejvýš 2,5 s; pak pokračuje — obrat hlídá adaptér (pracující výstup dělení = výstupní příkaz).
          const running = this.splitRunning.get(symbol);
          // Výstup dělení s neznámým výsledkem, který kniha ještě nezná: zavření celé pozice vedle něj by ji mohlo obrátit.
          // Po dobu, kdy se může ještě objevit (lhůta požadavku), brzda neodešle a řekne proč; pak už ano.
          if (running) await Promise.race([running, new Promise<void>((resolve) => setTimeout(resolve, this.config.splitWaitMs ?? 2_500))]);
          // Kontrola AŽ po čekání (dělení mohlo mezitím skončit nejistotou): výstup s neznámým výsledkem, který kniha
          // ještě nezná → brzda neodešle a řekne proč. Po lhůtě požadavku (12 s) už se objevit nemůže a brzda jde.
          const unsettled = this.pendingResize.get(symbol);
          if ((running && this.splitRunning.has(symbol))
            || (unsettled && ![...this.orders.values()].some((order) => order.tag === unsettled.exitTag) && this.now() - (unsettled.at ?? 0) < (this.config.splitUnknownMs ?? 12_000))) {
            return refuse('zavření 1 ks ještě nemá známý výsledek — Zavřít by teď mohlo pozici obrátit; zkus to za pár sekund');
          }
          // Odebrání z pozice (`ui-cut-`), které kniha ještě nezná: zavření celé pozice vedle něj by ji mohlo obrátit
          // (zavře se celá a opožděné odebrání pak otevře opačnou). Krátce se počká, až ho kniha uvidí (pak ho hlídá
          // adaptér jako pracující výstup); nejistý výsledek brzdu drží nejdéle po lhůtu požadavku, potom už odejde.
          const cutLimit = this.config.splitUnknownMs ?? 12_000;
          const cutUnknown = (): number | null => {
            let left: number | null = null;
            for (const [reservedTag, item] of this.reserved) {
              if (item.symbol !== symbol || item.cut !== true || [...this.orders.values()].some((order) => order.tag === reservedTag)) continue;
              const rest = cutLimit - (this.now() - (item.at ?? 0));
              if (rest > 0) left = Math.max(left ?? 0, rest);
            }
            return left;
          };
          // Počet kol, ne hodiny: čekání brzdy nesmí prodloužit skok systémového času.
          for (let round = Math.ceil((this.config.cutWaitMs ?? 1_500) / 25); round > 0 && cutUnknown() !== null; round -= 1) await new Promise<void>((resolve) => setTimeout(resolve, 25));
          const cutLeft = cutUnknown();
          if (cutLeft !== null) {
            this.flattenSentAt.delete(symbol);
            return refuse(`odebrání z pozice ještě nemá známý výsledek — Zavřít by teď mohlo pozici obrátit; půjde nejpozději za ${Math.ceil(cutLeft / 1_000)} s (nebo po potvrzení příkazu)`);
          }
          let result;
          try { result = await this.broker.liquidatePosition({ tag: `uiflat-${clientId}`, accountId, symbol }); } catch (error) {
            // Zavření prokazatelně neodešlo → pozdější vyplnění se mu nepřipíše jako „ručně".
            if (error instanceof BrokerRequestNotSentError) this.flattenSentAt.delete(symbol);
            throw error;
          }
          if ((result as { status?: string }).status === 'rejected') this.flattenSentAt.delete(symbol);
          return { ok: true, result };
        }
        case 'reduce': {
          const symbol = typeof command.symbol === 'string' ? command.symbol : '';
          const spec = this.config.symbols[symbol];
          if (!spec) return refuse(`kontrakt ${symbol || '?'} není povolený`);
          const reduceId = typeof command.clientId === 'string' ? command.clientId : '';
          if (!CLIENT_ID.test(reduceId)) refuse('clientId musí mít 1–30 znaků [A-Za-z0-9_-]');
          // Stejná zpráva podruhé (opakované doručení) nesmí zavřít další část.
          if (this.seenClientIds.has(`reduce:${reduceId}`) || [...this.orders.values()].some((order) => order.tag === `ui-red-${reduceId}`)) refuse('příkaz s tímto clientId už byl přijat');
          const net0 = this.positions.get(symbol)?.netQuantity ?? 0;
          if (!this.positionMatches(accountId, symbol, command.expectedPosition)) return refuse('Zobrazená pozice se změnila — částečné zavření neodešlo.');
          if (this.broker.executionNet(accountId, symbol) !== net0) return refuse('Pozice zatím nesouhlasí s vyplněními — částečné zavření neodešlo.');
          if (Math.abs(net0) < 2) return refuse('částečně zavřít jde jen pozici s aspoň 2 kontrakty');
          if ([...this.orders.values()].some((order) => order.symbol === symbol && !TERMINAL.has(order.status) && order.tag?.startsWith(PROTECT_TAG))) {
            return refuse('pozice má samostatný SL/TP — částečné zavření nejde, jen celou');
          }
          if (this.legsUncertain.has(symbol) || this.legsMoving.has(symbol)) return refuse('posun SL/TP na tomto kontraktu právě běží nebo skončil nejistě — ověř ceny u brokera a potvrď incident');
          if ([...this.reserved.values()].some((item) => item.symbol === symbol)) return refuse('na cestě je jiný příkaz tohoto kontraktu');
          this.fillsAhead = this.fillsAhead.filter((fill) => this.now() - fill.at < 5_000);
          const filledAt = this.lastFillAt.get(symbol);
          if (this.fillsAhead.some((fill) => fill.symbol === symbol)
            || (filledAt !== undefined && ((this.lastPositionAt.get(symbol) ?? 0) < filledAt || this.now() - filledAt < (this.config.positionSettleMs ?? 1_000)))) {
            return refuse('pozice se právě mění (čerstvé vyplnění) — zkus to za okamžik');
          }
          if (this.broker.unresolvedBracketTags(accountId, symbol).length > 0) return refuse('jiný vstup s ochranou ještě není potvrzený');
          const legs = this.legsOf(accountId, symbol);
          if (!legs) return refuse('na kontraktu pracuje příkaz, který služba nezná — částečné zavření nejde');
          const exitSide: OrderSide = net0 > 0 ? 'Sell' : 'Buy';
          // Každá ochrana: stav „chráněno", právě jeden pracující SL a TP na výstupní straně se shodným zbývajícím množstvím.
          const parts: Array<{ entryId: string; stop: BrokerOrder; target: BrokerOrder; quantity: number }> = [];
          for (const bracket of this.broker.listBrackets(accountId).filter((item) => item.symbol === symbol && !item.closed)) {
            const state = this.broker.bracketState(accountId, bracket.entryId).state;
            if (state === 'done') continue;
            if (state !== 'protected') return refuse(state === 'entry-working' ? 'čeká jiný vstup — částečné zavření teď nejde' : 'ochrana pozice není úplná — částečné zavření nejde');
            const working = (role: 'stop' | 'target') => bracket.legs.filter((leg) => leg.role === role).map((leg) => this.orders.get(leg.orderId))
              .filter((order): order is BrokerOrder => order !== undefined && !TERMINAL.has(order.status));
            const stops = working('stop');
            const targets = working('target');
            if (stops.length !== 1 || targets.length !== 1) return refuse('částečně zavřít jde jen pozici, kde má každý vstup SL i TP');
            const [stop] = stops;
            const [target] = targets;
            const left = target.quantity - target.filledQuantity;
            if (stop.status !== 'working' || target.status !== 'working' || stop.side !== exitSide || target.side !== exitSide
              || stop.filledQuantity !== 0 || target.filledQuantity !== 0 || left !== stop.quantity - stop.filledQuantity || left < 1
              || stop.stopPrice === undefined || target.limitPrice === undefined) {
              return refuse('ochrana pozice není v očekávaném tvaru — částečné zavření nejde');
            }
            parts.push({ entryId: bracket.entryId, stop, target, quantity: left });
          }
          // JEDEN vstup s víc kusy: nejdřív se zmenší jeho ochrana o 1 ks (jedna změna, burza změní obě nohy), pak se
          // 1 ks zavře Marketem. Mezi oběma zápisy je ten kus krátce bez ochrany; opačné pořadí by nechalo ochranu na
          // víc kusů, než pozice má (při zásahu SL obrat). Každé selhání po zmenšení = incident, nic se neopakuje.
          if (parts.length === 1 && parts[0].quantity >= 2) {
            const part = parts[0];
            if (this.config.entrySplit !== true) return refuse('částečné zavření jednoho vstupu s víc kusy je na tomto účtu zatím vypnuté');
            if (part.quantity !== Math.abs(net0) || legs.stops.length !== 1 || legs.targets.length !== 1) return refuse('SL/TP nekryjí přesně celou pozici — částečné zavření nejde');
            if (command.expectedEntryId !== part.entryId
              || (command.expectedQuantity !== undefined && command.expectedQuantity !== 1)) return refuse('Část pozice se od zobrazení změnila (nebo chybí označení vstupu) — částečné zavření neodešlo.');
            const parent = this.orders.get(part.entryId);
            if (parent && !TERMINAL.has(parent.status)) return refuse('vstup se ještě dovyplňuje — částečné zavření až po něm');
            if (this.blocked !== null) return refuse('služba je zablokovaná incidentem — nejdřív ho ověř a potvrď');
            if (this.legWriteUnknown) return refuse('poslední změna SL/TP nemá známý výsledek — ověř ochranu a potvrď, pak teprve částečné zavření');
            if (this.legOpsInFlight > 0 || this.now() - this.lastLegOpAt < 1_500 || this.now() - (this.lastLegWriteAt.get(symbol) ?? 0) < 1_500) return refuse('ochrana se právě posouvá — částečné zavření za okamžik');
            const market = this.config.serverPrice?.(symbol) ?? null;
            if (market === null) return refuse('služba nemá čerstvou cenu — částečné zavření neodesílám');
            if (net0 > 0 ? market <= part.stop.stopPrice! : market >= part.stop.stopPrice!) return refuse('trh je u SL — částečné zavření neodesílám');
            const exitTag = `ui-red-${reduceId}`;
            if (this.stopGrowRunning.size > 0) return refuse('právě běží přikoupení se zvětšením SL — částečné zavření zkus za okamžik');
            if (!this.setReplaceMarker({ symbol, at: this.now(), resize: { entryId: part.entryId, exitTag, expectNet: net0 - Math.sign(net0) } })) return refuse('značku změny ochrany nejde uložit — nic neměním');
            this.seenClientIds.add(`reduce:${reduceId}`);
            this.legsMoving.add(symbol);
            let splitEnd: () => void = () => undefined;
            this.splitRunning.set(symbol, new Promise<void>((resolve) => { splitEnd = resolve; }));
            this.reserved.set(exitTag, { symbol, quantity: 0 });
            const left = part.quantity - 1;
            const fail = (kindOf: string, message: string): LocalExecResult => {
              this.incidents.push({ kind: kindOf, message, at: this.now() });
              if (this.incidents.length > 30) this.incidents.shift();
              this.setBlocked(`${kindOf}: ${message}`.slice(0, 240), '');
              this.legsUncertain.add(symbol);
              this.changed();
              return { ok: false, sent: 'unknown', error: message };
            };
            try {
              try {
                await this.broker.beginBracketResize(accountId, part.entryId, left);
              } catch (error) {
                if (error instanceof BrokerRequestNotSentError) { this.setReplaceMarker(null); throw error; }
                // Záměr se ukončí hned: sedí-li nohy na původním množství, je vše při starém; jsou-li už menší,
                // ohlásí se ochrana jako neúplná (pravda). Jinak by další pokus navždy končil „zmenšení už běží".
                await this.broker.endBracketResize(accountId, part.entryId, 0).catch(() => undefined);
                return fail('reduce-resize-uncertain', `zmenšení ochrany na ${left} ks není potvrzené (${error instanceof Error ? error.message : String(error)}) — ověř u brokera množství SL a TP; pozici jsem nezavíral`);
              }
              // Stav se během zmenšování nesměl změnit; jinak se 1 ks nezavírá (ochrana je už menší → ohlásit).
              if ((this.positions.get(symbol)?.netQuantity ?? 0) !== net0 || this.broker.executionNet(accountId, symbol) !== net0) {
                await this.broker.endBracketResize(accountId, part.entryId, 0).catch(() => undefined);
                return fail('reduce-protection-reduced', `ochrana je zmenšená na ${left} ks, ale pozice se mezitím změnila — 1 ks jsem nezavřel; zkontroluj pozici a její ochranu`);
              }
              let ack;
              try {
                ack = await this.broker.placeOrder({ tag: exitTag, accountId, symbol, side: exitSide, quantity: 1, orderType: 'Market' });
              } catch (error) {
                const text = error instanceof Error ? error.message : String(error);
                if (error instanceof BrokerRequestNotSentError) {
                  await this.broker.endBracketResize(accountId, part.entryId, 0).catch(() => undefined);
                  return fail('reduce-exit-failed', `ochrana kryje ${left} ks, ale zavření 1 ks neodešlo (${text}) — 1 ks je BEZ ochrany: zavři celou pozici (Zavřít), nebo ten kus zavři u brokera`);
                }
                this.pendingResize.set(symbol, { entryId: part.entryId, exitTag, expectNet: net0 - Math.sign(net0), at: this.now() });
                return fail('reduce-exit-uncertain', `ochrana kryje ${left} ks a výsledek zavření 1 ks není znám (${text}) — ověř pozici u brokera`);
              }
              const deadline = this.now() + (this.config.reduceConfirmMs ?? 3_000);
              for (;;) {
                const exit = this.orders.get(ack.brokerOrderId);
                const net = this.positions.get(symbol)?.netQuantity ?? 0;
                if (exit?.status === 'filled' && exit.filledQuantity === 1 && net === net0 - Math.sign(net0) && this.broker.executionNet(accountId, symbol) === net) {
                  try { await this.broker.endBracketResize(accountId, part.entryId, 1); }
                  catch { return fail('reduce-record-failed', `1 ks je zavřený a ochrana kryje ${left} ks, ale záznam ochrany nejde uložit — po restartu služby by hlásila chybnou ochranu; ověř disk a stav u brokera`); }
                  // Úspěch až s doloženou ochranou zbytku (nohy mohly mezitím zaniknout, např. koncem seance).
                  const legOk = (id: string) => { const leg = this.orders.get(id); return leg !== undefined && leg.status === 'working' && leg.quantity - leg.filledQuantity === left; };
                  if (this.broker.bracketState(accountId, part.entryId).state !== 'protected' || !legOk(part.stop.brokerOrderId) || !legOk(part.target.brokerOrderId)) {
                    this.setReplaceMarker({ symbol, at: this.now() }); // výstup je už zapsaný — po restartu se nesmí připsat znovu
                    return fail('reduce-protection-missing', `1 ks je zavřený, ale ochrana zbylých ${left} ks není potvrzená — ověř SL a TP u brokera`);
                  }
                  this.setReplaceMarker(null);
                  return { ok: true, result: { orderId: ack.brokerOrderId, quantity: 1, split: true } };
                }
                if (net !== 0 && Math.sign(net) !== Math.sign(net0)) {
                  this.pendingResize.set(symbol, { entryId: part.entryId, exitTag, expectNet: net0 - Math.sign(net0), at: this.now() });
                  return fail('reduce-reversed', `po zavření 1 ks je pozice OPAČNÁ (${net} ks) — něco ji mezitím zavřelo jinde; pozice je BEZ ochrany, zavři ji (Zavřít)`);
                }
                if (exit?.status === 'rejected' || exit?.status === 'canceled') {
                  await this.broker.endBracketResize(accountId, part.entryId, 0).catch(() => undefined);
                  return fail('reduce-exit-failed', `ochrana kryje ${left} ks, ale zavření 1 ks burza nepřijala — 1 ks je BEZ ochrany: zavři celou pozici (Zavřít), nebo ten kus zavři u brokera`);
                }
                if (this.now() >= deadline) {
                  // Výstup může ještě doběhnout: dokončení (nebo neúspěch) dohlídá hlídač podle stavu příkazu.
                  this.pendingResize.set(symbol, { entryId: part.entryId, exitTag, expectNet: net0 - Math.sign(net0), at: this.now() });
                  return fail('reduce-exit-uncertain', `ochrana kryje ${left} ks, ale zavření 1 ks není potvrzené — ověř pozici u brokera`);
                }
                await new Promise((resolve) => setTimeout(resolve, 25));
              }
            } finally {
              this.legsMoving.delete(symbol);
              this.reserved.delete(exitTag);
              this.splitRunning.delete(symbol);
              splitEnd();
            }
          }
          if (parts.length < 2) return refuse('pozice má jen jednu ochranu — částečně zavřít nejde, jen celou');
          if (parts.reduce((sum, part) => sum + part.quantity, 0) !== Math.abs(net0) || legs.stops.length !== parts.length || legs.targets.length !== parts.length) {
            return refuse('SL/TP nekryjí přesně celou pozici — částečné zavření nejde');
          }
          const server = this.config.serverPrice?.(symbol) ?? null;
          if (server === null) return refuse('služba nemá čerstvou cenu — částečné zavření neodesílám');
          // Zavře se ochrana s MÉNĚ ochranným SL (dál od trhu); při shodě ta novější. Zbytek tak nese menší riziko.
          const long = net0 > 0;
          const chosen = [...parts].sort((a, b) => (long ? a.stop.stopPrice! - b.stop.stopPrice! : b.stop.stopPrice! - a.stop.stopPrice!) || (a.entryId < b.entryId ? 1 : -1))[0];
          if ((command.expectedEntryId !== undefined && command.expectedEntryId !== chosen.entryId)
            || (command.expectedQuantity !== undefined && command.expectedQuantity !== chosen.quantity)) {
            return refuse('Část pozice se od zobrazení změnila — částečné zavření neodešlo.');
          }
          const remaining = parts.filter(part => part !== chosen);
          const remainingIds = new Set(remaining.flatMap(part => [part.stop.brokerOrderId, part.target.brokerOrderId]));
          const through = (this.config.reduceThroughTicks ?? 8) * spec.tickSize;
          // Výstup se počítá od strany knihy, do které jde, a bez BBO od přísně čerstvého obchodu (ne zpožděného ani
          // ze syntetického bid/ask agresorů). Dál než 40 ticků od ceny služby se nebere. Služba od 2. 12. 2026 BBO neodebírá
          // (zahlcovalo spojení při otevření US), kotace tu zůstává jen pro testovací simulace.
          const quote = this.config.serverQuote?.(symbol) ?? null;
          const quoteSide = long ? quote?.bid : quote?.ask;
          const side = typeof quoteSide === 'number' && Number.isFinite(quoteSide) ? quoteSide : (this.config.serverFreshTrade?.(symbol) ?? null);
          // Bez čerstvé kotace se nezkouší naslepo: výstup by mohl zůstat viset (TP blíž trhu, výsledek neznámý).
          if (typeof side !== 'number' || !Number.isFinite(side) || Math.abs(side - server) > 40 * spec.tickSize) return refuse('služba nemá čerstvý obchod (do 3 s, bez zpoždění proudu) — částečné zavření neodesílám (jde zavřít celou pozici)');
          const base = long ? Math.min(side, server) : Math.max(side, server);
          const price = Math.round((long ? base - through : base + through) / spec.tickSize) * spec.tickSize;
          if (!(price > 0) || !this.onGrid(price, spec.tickSize)) return refuse('cenu výstupu nejde spočítat');
          // SL té ochrany nesmí být už za touto cenou (trh je u SL) — pak ať rozhodne SL nebo celé zavření.
          if (long ? price <= chosen.stop.stopPrice! : price >= chosen.stop.stopPrice!) return refuse('trh je příliš blízko SL — částečné zavření neodesílám');
          this.seenClientIds.add(`reduce:${reduceId}`);
          this.legsMoving.add(symbol);
          try {
            await this.broker.modifyOrder(accountId, chosen.target.brokerOrderId, { quantity: chosen.target.quantity, orderType: 'Limit', limitPrice: price });
            const deadline = this.now() + (this.config.reduceConfirmMs ?? 3_000);
            for (;;) {
              const net = this.positions.get(symbol)?.netQuantity ?? 0;
              // Úspěch = vyplnil se PRÁVĚ tento výstup a pozice tomu odpovídá. Samotný pokles pozice nestačí —
              // mohl ho způsobit SL jiné části, zatímco tento výstup dál pracuje u trhu.
              const exit = this.orders.get(chosen.target.brokerOrderId);
              if (exit?.status === 'filled' && exit.filledQuantity === chosen.quantity
                && this.orders.get(chosen.stop.brokerOrderId)?.status === 'canceled'
                && net === net0 - Math.sign(net0) * chosen.quantity && this.broker.executionNet(accountId, symbol) === net
                && remaining.every(part => this.broker.bracketState(accountId, part.entryId).state === 'protected'
                  && [part.stop, part.target].every(previous => {
                    const current = this.orders.get(previous.brokerOrderId);
                    return current?.status === 'working' && current.side === previous.side && current.quantity === part.quantity
                      && current.filledQuantity === 0 && current.stopPrice === previous.stopPrice && current.limitPrice === previous.limitPrice;
                  }))
                // (Vlastní čekající vstup vedle pozice k částečnému zavření nepatří — není to zbytek po zavírané části.)
                && ![...this.orders.values()].some(order => order.symbol === symbol && !TERMINAL.has(order.status) && !remainingIds.has(order.brokerOrderId) && !isEntryTag(order))) {
                return { ok: true, result: { orderId: chosen.target.brokerOrderId, quantity: chosen.quantity, price } };
              }
              if (this.now() >= deadline) {
                // Nic se neopakuje ani nevrací zpět. Buď výstup ještě pracuje u trhu, nebo se pozice změnila jinak
                // (SL, ruční zásah) — obojí musí vidět a posoudit obsluha.
                const order = this.orders.get(chosen.target.brokerOrderId);
                const working = order !== undefined && !TERMINAL.has(order.status);
                // Nejistý krok nad ochranou → další posuny noh a přikoupení stojí do potvrzení obsluhou
                // (stejné pravidlo jako u posunu více noh). Zavření pozice jde vždy.
                this.legsUncertain.add(symbol);
                if (exit?.status === 'filled') {
                  const message = 'Výstup se vyplnil, ale zrušení sesterského SL nebo ochrana zbytku pozice nejsou potvrzené. Ověř pozici a příkazy u brokera.';
                  this.setBlocked(message, '');
                  this.incidents.push({ kind: 'reduce-protection-uncertain', at: this.now(), message });
                  this.changed();
                  return { ok: false, sent: 'unknown', error: message };
                }
                // I tady karta s Potvrdit incident (S-1): bez ní by posuny SL/TP a další částečné zavření stály do restartu.
                const message = working && net === net0
                  ? 'výstup je u trhu, ale ještě se nevyplnil — sleduj pozici (TP té části je teď blíž trhu)'
                  : 'pozice se změnila jinak, než odpovídá částečnému zavření — ověř stav';
                this.raiseUncertainBlock('reduce-uncertain', message, symbol);
                this.changed();
                return { ok: false, sent: 'unknown', error: message };
              }
              await new Promise((resolve) => setTimeout(resolve, 25));
            }
          } finally {
            this.legsMoving.delete(symbol);
          }
        }
        default:
          return refuse('neznámý příkaz');
      }
    } catch (error) {
      const sent = error instanceof BrokerRequestNotSentError ? false : 'unknown';
      return { ok: false, sent, error: error instanceof Error ? error.message : String(error) };
    }
  }

  private planned(order: BrokerOrder, bracket: { stopTicks?: number; targetTicks?: number } | undefined): { plannedStop?: number; plannedTarget?: number } {
    const tick = this.config.symbols[order.symbol]?.tickSize;
    // Limit: od limitní ceny; Stop vstup: od spouště (skutečné vyplnění může být o skluz dál).
    const base = order.stopPrice ?? order.limitPrice;
    if (!bracket || !tick || base === undefined || order.filledQuantity > 0) return {};
    const up = order.side === 'Buy' ? 1 : -1;
    return {
      ...(bracket.stopTicks !== undefined ? { plannedStop: base - up * bracket.stopTicks * tick } : {}),
      ...(bracket.targetTicks !== undefined ? { plannedTarget: base + up * bracket.targetTicks * tick } : {}),
    };
  }

  private isLeg(accountId: number, orderId: string): boolean {
    return this.broker.listBrackets(accountId).some((bracket) => bracket.legs.some((leg) => leg.orderId === orderId));
  }
}
