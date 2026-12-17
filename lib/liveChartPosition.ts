import {
  journalLiveIssueLabel, journalLivePriceLines,
  type JournalLiveTarget, type JournalLiveView, type LivePriceLine,
} from './journalLivePosition';

/**
 * Živá pozice pro LIVE → Graf (jen zobrazení): souhrn do panelu objednávky
 * a čáry do grafu. Stejný read model brokera jako graf dne a karta obchodu —
 * otevřené P&L je z brokera, nikdy z ceny TradingView (INV-UI-04). Neověřený
 * pohled = text místo čísel a žádné čáry, nikdy „flat“.
 */
export interface LiveChartPositionSummary {
  kind: 'position' | 'pending';
  side: 'long' | 'short';
  quantity: number;
  /** Průměrný vstup (u čekajícího vstupu jeho cena); null = neznámo. */
  entry: number | null;
  /** Typ čekajícího vstupu (Limit, Stop…). */
  entryType: string | null;
  /** Otevřené P&L z brokera (po poplatcích, když jsou známé); null = neznámo. */
  openPnl: number | null;
  /** Cena trhu odvozená z P&L brokera (jen zobrazení a UI pojistky, nikdy autorizace); null = neznámá. */
  mark: number | null;
  stop: number | null;
  target: number | null;
  /** „SL 3/3 · TP 3/3“ — kolik účtů v obchodu má ochranu na celou pozici. */
  protection: string;
  accounts: number;
  /** Souhrn jen jednoho účtu skupiny (ručně vypnutá kopírka, expozice jen na něm), např. „jen T2“. */
  scopeLabel: string | null;
  /**
   * Účet označený v pohledu jako leader (ne součet skupiny) — „co jsem viděl“ u správy
   * příkazu leadera. POZOR: `isLeader` je zobrazovací příznak (pohled jednoho účtu ho
   * dá i followerovi), proto správa vždy porovná `accountId` s leaderem skupiny workeru.
   */
  leader: { accountId: number; quantity: number; entry: number | null } | null;
  /** Účty v obchodu pro rozbalení karty pozice (jen zobrazení; leader první). */
  rows: readonly LiveChartPositionAccountRow[];
  /**
   * Aspoň jeden účet je jen ze zobrazovací projekce workeru bez dokladu kontinuity
   * (`lib/liveChartExposureProjection.ts`) nebo držený stav: čáry tlumené se štítkem
   * „neověřeno“; projdou jen akce snižující riziko (`lib/liveChartRiskPolicy.ts`). Nikdy autorizace.
   */
  unverified?: boolean;
  /**
   * Skluz Market vstupu (DEMO 10. 11.): fill horší než cena, kterou uživatel viděl, takže SL ze
   * šablony je blíž fillu, než plán čekal. Jen text ke štítku SL — nic neposílá ani neposouvá.
   */
  fillNote?: string;
  /** Ověřeno jen kotvou kontinuity streamu (ne plným dokladem): zobrazení ověřené, akce zvětšující ztrátu ne. */
  continuityOnly?: boolean;
}

export interface LiveChartPositionAccountRow {
  accountId: number;
  name: string;
  /** Zobrazovací příznak — nikdy autorizace (viz `leader`). */
  isLeader: boolean;
  quantity: number;
  entry: number | null;
  /** Otevřené P&L účtu z brokera po poplatcích; null = neznámo. */
  openPnl: number | null;
  stop: number | null;
  target: number | null;
  /** SL i TP kryjí celou pozici účtu. */
  protectedFully: boolean;
  /** Výsledek na SL / TP v USD po poplatcích (jen při přesném krytí); null = neznámo. */
  stopUsd: number | null;
  targetUsd: number | null;
  /** Poplatky celé pozice a čas kotvy P&L — podklad živého P&L s cenou trhu (jen zobrazení). */
  fees: number | null;
  openPnlAsOf: string | null;
  /** Příkazy účtu ověřené; jinak SL/TP neznámé (nikdy „bez SL“). */
  ordersVerified: boolean;
  /** Kontrakty kryté SL / TP (víc cen = `stop`/`target` null, krytí > 0). */
  stopCoverage: number;
  targetCoverage: number;
  /** Účet je jen z neověřené projekce workeru: krytí ani ceny nejsou potvrzená ochrana. */
  unverified?: boolean;
}

export interface LiveChartPosition {
  /** Obsahový klíč — graf se překreslí jen při změně. */
  key: string;
  symbol: string | null;
  lines: readonly LivePriceLine[];
  summary: LiveChartPositionSummary | null;
  /** Proč čísla nejsou (neověřené čtení, dobíhající kopie, rozjetí…). */
  issue: string | null;
  /**
   * Strojový druh `issue` (text je jen pro člověka): `stale` / `orders-stale` = čtení neověřené
   * (jen tehdy smí graf krátce podržet poslední stav), ostatní = skutečný stav skupiny.
   */
  issueKind?: JournalLiveView['issue'] | 'mismatch' | 'unknown';
  /** Flat pohled ověřený jen kotvou kontinuity (ne plným dokladem): nový vstup brána nepustí. */
  continuityOnly?: boolean;
}

export const NO_LIVE_CHART_POSITION: LiveChartPosition = { key: 'none', symbol: null, lines: [], summary: null, issue: null };

const leaderOf = (accounts: readonly { accountId: number; isLeader: boolean; quantity: number; entry: number | null }[]) => {
  const leader = accounts.find(account => account.isLeader);
  return leader ? { accountId: leader.accountId, quantity: leader.quantity, entry: leader.entry } : null;
};

export const MNQ_TICK = 0.25;
/** Odstup SL od trhu (podle P&L brokera), pod kterým UI utažení nenabídne — kopie followerům by závodila s trhem. */
export const TIGHTEN_MIN_TICKS = 8;

/** SL na BE: průměrný vstup na tick ve směru ochrany (long dolů, short nahoru); epsilon proti součtům fillů. */
export function breakEvenStop(side: 'long' | 'short', entryAvg: number | null | undefined, tick = MNQ_TICK): number | null {
  if (entryAvg == null || !Number.isFinite(entryAvg) || entryAvg <= 0) return null;
  const units = entryAvg / tick;
  return (side === 'long' ? Math.floor(units + 1e-9) : Math.ceil(units - 1e-9)) * tick;
}

/** Tlačítko BE posouvá SL na průměrný vstup + tolik ticků do zisku (Filip 12. 12. 2026: „Jen tlačítko BE+2“). */
export const BE_PLUS_TICKS = 2;
/**
 * Nejvýš o kolik ticků ZA trhem smí být nový SL. Takový posun znamená „ven teď“: služba ho odmítne a appka pozici zavře
 * jako tlačítkem Zavřít (`stopMoveExitReason`). Dál za trhem = spíš omyl tahu, UI ho nepustí.
 */
export const STOP_THROUGH_CLOSE_TICKS = 20;
/** Tlačítko BE+2 zavře pozici jen do 8 ticků za trhem (Filip 15. 12.: tažení 20 ticků, BE dál 8 — klik ve ztrátě ukáže důvod). */
export const BE_THROUGH_CLOSE_TICKS = 8;

/**
 * UI pojistka utažení SL (jen blokuje, nic neautorizuje — rozhoduje broker):
 * posun k trhu jen s čerstvou cenou z P&L brokera. Do trhu i těsně za něj (nejvýš `STOP_THROUGH_CLOSE_TICKS`) projde:
 * před trhem je to posun, za trhem zavření pozice (11.–12. 2026: dřívějších 8 ticků odstupu bránilo BE „hned“; followery,
 * kterým posun u trhu nedojde, zavře kopírka po výstupu leadera). Posun dál od trhu pojistku nepotřebuje.
 */
export function tightenBlockReason(
  side: 'long' | 'short', currentStop: number | null, nextStop: number | null, mark: number | null, tick = MNQ_TICK,
  throughTicks = STOP_THROUGH_CLOSE_TICKS,
): string | null {
  if (currentStop == null || nextStop == null) return null;
  const toward = side === 'long' ? nextStop > currentStop : nextStop < currentStop;
  if (!toward) return null;
  if (mark == null || !Number.isFinite(mark)) return 'Cena trhu od brokera není známá — utažení SL teď nejde.';
  const gap = side === 'long' ? mark - nextStop : nextStop - mark;
  if (gap < -throughTicks * tick - 1e-9) return `Nový SL je víc než ${throughTicks} ticků za trhem — chceš-li ven, zavři pozici.`;
  return null;
}

const ibkrContractOfSource = (source: string | null): string | null => {
  const match = /^IBKR:(MNQ)([HMUZ])20(\d{2})$/.exec((source ?? '').trim().toUpperCase());
  return match ? `${match[1]}${match[2]}${match[3].slice(-1)}` : null;
};

/**
 * Nejstarší cena, ze které se ještě počítá živé P&L. Bez obchodů cena prostě nepřichází: kratší
 * limit (dřív 5 s) v klidném trhu přepínal číslo na zpožděné číslo brokera a zpět, proto přeskakovalo.
 * Výpadek kanálu hlídá `stale`.
 */
export const LIVE_DISPLAY_PNL_MAX_AGE_MS = 60_000;

/**
 * Živé P&L na obrazovce (Filip 5. a 6. 11.): cena z IBKR téhož kontraktu proti vstupu účtů, BEZ
 * poplatků, takže jde po celých ticích jako v Tradovate a sedí se štítky SL/TP. **Jen zobrazení
 * (INV-UI-04)**: nikdy risk, limity, day lock ani příkazy. null = cena chybí, je stará nebo jiný
 * kontrakt → `liveShownOpenPnl` vezme číslo brokera ve stejné definici.
 */
export function liveDisplayOpenPnl(
  summary: Pick<LiveChartPositionSummary, 'kind' | 'side' | 'rows'>,
  positionSymbol: string | null,
  quote: { source: string | null; price: number | null; at: number | null; stale: boolean },
  pointValue: number,
  now: number,
): number | null {
  if (summary.kind !== 'position' || summary.rows.length === 0) return null;
  const contract = ibkrContractOfSource(quote.source);
  if (!contract || contract !== positionSymbol || quote.stale || quote.price == null || !Number.isFinite(quote.price)
    || quote.at == null || now - quote.at > LIVE_DISPLAY_PNL_MAX_AGE_MS || quote.at > now + 2_000) return null;
  const direction = summary.side === 'long' ? 1 : -1;
  let total = 0;
  for (const row of summary.rows) {
    if (row.entry == null || !Number.isFinite(row.entry) || !(row.quantity > 0)) return null;
    total += (quote.price - row.entry) * direction * row.quantity * pointValue;
  }
  return total;
}

/**
 * Jediné otevřené P&L na obrazovce (čip u vstupu, hlavička telefonu, panel PC): živé z IBKR, jinak
 * číslo brokera s vrácenými poplatky, aby výměna zdroje nedělala skok o poplatky. Neznámé poplatky
 * nebo P&L účtu = číslo brokera tak, jak je. Jen zobrazení (INV-UI-04).
 */
export function liveShownOpenPnl(
  summary: Pick<LiveChartPositionSummary, 'openPnl' | 'rows'>,
  live: number | null | undefined,
): number | null {
  if (live != null) return live;
  if (summary.openPnl == null) return null;
  const rows = summary.rows ?? [];
  const known = rows.length > 0 && rows.every(row => row.openPnl != null && row.fees != null);
  return known ? rows.reduce((total, row) => total + row.openPnl! + row.fees!, 0) : summary.openPnl;
}

/** Nejstarší kotace IBKR, kterou smí pojistka utažení SL použít místo ceny z P&L brokera. */
export const TIGHTEN_IBKR_MARK_MAX_AGE_MS = 3_000;

/**
 * Cena trhu pro pojistku utažení SL / BE (2. 11. 2026, Filip: „jen IBKR pro risk“):
 * když cena z P&L brokera chybí (čerstvá pozice, REST zaostává), vezme se čerstvá
 * kotace z IBKR pro STEJNÝ konkrétní kontrakt pozice. TradingView ani kontinuální
 * řada nikdy. Jen blokuje — nic neautorizuje; SL přes trh odmítne broker.
 */
export function withIbkrTightenMark<T extends { mark: number | null }>(
  summary: T,
  positionSymbol: string | null,
  quote: { source: string | null; price: number | null; at: number | null; stale: boolean },
  now: number,
): T {
  if (summary.mark != null && Number.isFinite(summary.mark)) return summary;
  const contract = ibkrContractOfSource(quote.source);
  if (!contract || contract !== positionSymbol || quote.stale || quote.price == null || !Number.isFinite(quote.price)
    || quote.at == null || now - quote.at > TIGHTEN_IBKR_MARK_MAX_AGE_MS || quote.at > now + 2_000) return summary;
  return { ...summary, mark: quote.price };
}

/**
 * „Co jsem viděl“ pro správu příkazu leadera — jen když souhrn opravdu patří
 * leaderovi skupiny workeru (ne followerovi s přepsaným `isLeader`). null = nenabízet.
 */
export function leaderManageBasis(summary: LiveChartPositionSummary | null | undefined, leaderAccountId: number | null | undefined) {
  const leader = summary?.leader ?? null;
  return leader && leaderAccountId != null && leader.accountId === leaderAccountId ? leader : null;
}

export function liveChartPosition(view: JournalLiveView, requested: JournalLiveTarget): LiveChartPosition {
  // Pohled tiše spadlý na skupinu (účet zmizel) nesmí ukázat cizí pozici.
  if (view.target !== requested) {
    return { key: `mismatch:${requested}`, symbol: null, lines: [], summary: null, issue: 'Pozice vybraného účtu není v datech', issueKind: 'mismatch' };
  }
  if (!view.verified) {
    const issue = journalLiveIssueLabel(view) ?? 'Pozice neověřené';
    return { key: `issue:${issue}`, symbol: null, lines: [], summary: null, issue, issueKind: view.issue ?? 'unknown' };
  }
  const model = view.model;
  if (!model) return NO_LIVE_CHART_POSITION;
  const accounts = model.accounts.length;
  const summary: LiveChartPositionSummary = {
    kind: model.kind,
    side: model.direction === 1 ? 'long' : 'short',
    quantity: model.quantity,
    entry: model.entry,
    entryType: model.entryType,
    openPnl: model.kind === 'position' ? model.openPnl : null,
    mark: model.kind === 'position' ? model.mark : null,
    stop: model.ladder.stop,
    target: model.ladder.target,
    // Neověřené příkazy některého účtu: krytí neznámé, ne „0/n“ (PC panel i telefon).
    protection: model.accounts.some(account => account.ordersVerified === false)
      ? `SL ?/${accounts} · TP ?/${accounts}`
      : `SL ${model.stopCovered}/${accounts} · TP ${model.targetCovered}/${accounts}`,
    accounts,
    scopeLabel: view.scopeLabel,
    leader: leaderOf(model.accounts),
    rows: model.accounts.map(account => ({
      accountId: account.accountId,
      name: account.name,
      isLeader: account.isLeader,
      quantity: account.quantity,
      entry: account.entry,
      openPnl: model.kind === 'position' ? account.openPnl : null,
      stop: account.stop?.price ?? null,
      target: account.target?.price ?? null,
      protectedFully: account.stop?.exact === true && account.target?.exact === true,
      stopUsd: account.stop?.usd ?? null,
      targetUsd: account.target?.usd ?? null,
      fees: account.fees,
      openPnlAsOf: model.kind === 'position' ? account.openPnlAsOf : null,
      ordersVerified: account.ordersVerified,
      stopCoverage: account.stop?.coverage ?? 0,
      targetCoverage: account.target?.coverage ?? 0,
    })),
  };
  const lines = journalLivePriceLines(model);
  // Klíč bez polí, která se mění každým tickem bez změny obrazu PC grafu (kotva P&L, poplatky, $ úrovní).
  const keyRows = summary.rows.map(({ openPnlAsOf: _asOf, fees: _fees, stopUsd: _stopUsd, targetUsd: _targetUsd, ...row }) => row);
  return { key: JSON.stringify([model.symbol, { ...summary, rows: keyRows }, lines.map(line => [line.id, line.price, line.title])]), symbol: model.symbol, lines, summary, issue: null };
}

/**
 * Poznámka ke štítku SL, když Market vstup dostal horší fill než viděnou cenu (`referencePrice`):
 * SL ze šablony se počítal od reference, takže je od skutečného fillu blíž. Ukazuje fakta —
 * skluz a skutečnou vzdálenost SL od fillu; ochranu NEPOSOUVÁ (to by byl nový zápis k brokerovi).
 * null = nic hlásit (odchylka fillu < 1 tick, chybí data, jiná strana).
 */
export function liveFillSlippageNote(
  summary: Pick<LiveChartPositionSummary, 'kind' | 'side' | 'stop'> | null | undefined,
  entry: { orderType?: string; side: 'Buy' | 'Sell'; referencePrice?: number; fillAvg?: number } | null | undefined,
  tick = MNQ_TICK,
): string | null {
  if (!summary || summary.kind !== 'position' || !entry || entry.orderType !== 'Market') return null;
  if ((entry.side === 'Buy') !== (summary.side === 'long')) return null;
  const { referencePrice, fillAvg } = entry;
  if (referencePrice == null || fillAvg == null || !Number.isFinite(referencePrice) || !Number.isFinite(fillAvg)) return null;
  const direction = summary.side === 'long' ? 1 : -1;
  const slip = (fillAvg - referencePrice) * direction;
  if (Math.abs(slip) < tick - 1e-9) return null;
  const stopText = summary.stop != null && Number.isFinite(summary.stop)
    ? ` — SL je ${Math.abs(fillAvg - summary.stop).toFixed(2)} b od fillu (od viděné ceny ${Math.abs(referencePrice - summary.stop).toFixed(2)} b)`
    : '';
  return `fill o ${Math.abs(slip).toFixed(2)} b ${slip > 0 ? 'horší' : 'lepší'}${stopText}`;
}
