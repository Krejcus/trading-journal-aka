/**
 * Automatické snímky obchodu z LIVE grafu (8. 12. 2026, rozhodnutí Filipa).
 *
 * Appka vyfotí LIVE graf tak, jak ho vidíš (kresby, indikátory, levely): jednou chvíli po vstupu a jednou, když
 * služba Rithmicu předá zavřený obchod do deníku. Oba obrázky se uloží ke Snímkům obchodu stejnou cestou jako
 * ruční tlačítko „Snímek“ (nejnovější první, dřívější zůstávají).
 *
 * Jen zobrazení a deník: nic tu neposílá příkaz, nečte risk ani nemění stav kopírky (INV-UI-01/03). Každá chyba
 * se spolkne — snímek nesmí rozbít LIVE ani ukládání obchodu. Fotí jen zařízení s otevřeným LIVE grafem (PC),
 * telefon a appka bez grafu nefotí nic.
 */
import type { Trade } from '../types';

/** Úsek, který má být uprostřed snímku (ms): vstup (od = do), nebo celý obchod. */
export interface LiveSnapshotFocus { fromMs: number; toMs: number }
/** Vrací PNG data URL celého LIVE pracoviště (bez ovládání) se záběrem vycentrovaným na `focus`. */
export type LiveSnapshotCapture = (focus: LiveSnapshotFocus) => Promise<string>;

export interface LiveJournalTradeSaved {
  tradeId: string;
  /** Kořen kontraktu z deníku (MNQ, NQ, ES…). */
  instrument: string;
  /** Čas prvního vstupu (ms). */
  entryTime: number | null;
  /** Čas zavření (ms). */
  closedAt: number;
}

export interface LiveAutoSnapshotDeps {
  enabled(): boolean;
  now(): number;
  upload(dataUrl: string, name: string): Promise<string>;
  loadTrade(tradeId: string): Promise<Trade | null>;
  saveShots(tradeId: string, patch: Pick<Trade, 'screenshot' | 'screenshots'>): Promise<void>;
  /** Odklad snímku vstupu (ať je v grafu už šipka plnění). */
  schedule(fn: () => void, ms: number): unknown;
}

/** Značka v názvu souboru: podle ní se pozná, že obchod už automatický snímek má (dvě zařízení, opakování). */
export const AUTO_SNAPSHOT_MARK = '_auto-';
/** Starší zavření appka nefotí — graf už ukazuje něco jiného. */
export const EXIT_FRESH_MS = 3 * 60_000;
/** Snímek vstupu patří obchodu, jehož první vstup je od něj nejvýš takhle daleko. */
export const ENTRY_MATCH_MS = 90_000;
/** Jedno zavření na víc účtech (kopírka) = jeden snímek výstupu pro všechny. */
const EXIT_SHARE_MS = 60_000;
const ENTRY_DELAY_MS = 1_200;
const RETRY_DELAYS_MS = [3_000, 15_000];
const ENTRY_KEEP_MS = 12 * 60 * 60_000;
const ENTRY_MAX = 12;

/** MNQ a NQ (ES a MES) jsou stejný graf indexu. */
export function snapshotIndexRoot(symbol: string): string {
  const root = symbol.trim().toUpperCase().replace(/[FGHJKMNQUVXZ]\d{1,2}$/, '');
  return root.length > 2 && root.startsWith('M') ? root.slice(1) : root;
}

export function hasAutoSnapshot(trade: Pick<Trade, 'screenshot' | 'screenshots'>): boolean {
  return [trade.screenshot, ...(trade.screenshots ?? [])].some(url => typeof url === 'string' && url.includes(AUTO_SNAPSHOT_MARK));
}

/** Výstup první (ukazuje celý obchod), pak vstup, pak dřívější snímky. */
export function withAutoSnapshots(trade: Pick<Trade, 'screenshot' | 'screenshots'>, urls: readonly string[]): Pick<Trade, 'screenshot' | 'screenshots'> {
  const rest = [...(trade.screenshots ?? []), ...(trade.screenshot ? [trade.screenshot] : [])].filter(url => url && !urls.includes(url));
  const screenshots = [...urls, ...rest.filter((url, index) => rest.indexOf(url) === index)];
  return { screenshot: screenshots[0], screenshots };
}

interface EntryShot { root: string; at: number; dataUrl: string; url?: Promise<string> }
interface ExitShot { root: string; at: number; url: Promise<string> }

export function createLiveAutoSnapshots(deps: LiveAutoSnapshotDeps) {
  let workspace: { root: string; capture: LiveSnapshotCapture } | null = null;
  let open: Set<string> | null = null;
  const entries: EntryShot[] = [];
  let lastExit: ExitShot | null = null;
  let chain: Promise<void> = Promise.resolve();

  // Přechodná chyba nahrání nebo zápisu: zkusit znovu z už pořízeného obrázku (nové focení by ukázalo jiný graf).
  const retry = async <T,>(work: () => Promise<T>): Promise<T> => {
    for (let attempt = 0; ; attempt += 1) {
      try { return await work(); }
      catch (error) {
        if (attempt >= RETRY_DELAYS_MS.length) throw error;
        await new Promise<void>(resolve => { deps.schedule(resolve, RETRY_DELAYS_MS[attempt]); });
      }
    }
  };

  const capture = (root: string, focus: LiveSnapshotFocus): Promise<string> | null =>
    workspace && snapshotIndexRoot(workspace.root) === root ? workspace.capture(focus) : null;

  const captureEntry = (root: string, at: number) => {
    if (!deps.enabled()) return;
    const shot = capture(root, { fromMs: at, toMs: at });
    if (!shot) return;
    shot.then((dataUrl) => {
      const cutoff = deps.now() - ENTRY_KEEP_MS;
      for (let index = entries.length - 1; index >= 0; index -= 1) if (entries[index].at < cutoff) entries.splice(index, 1);
      entries.push({ root, at, dataUrl });
      if (entries.length > ENTRY_MAX) entries.splice(0, entries.length - ENTRY_MAX);
    }, () => { /* bez snímku vstupu */ });
  };

  const attach = async (trade: LiveJournalTradeSaved) => {
    const root = snapshotIndexRoot(trade.instrument);
    const now = deps.now();
    if (!deps.enabled() || now - trade.closedAt > EXIT_FRESH_MS) return;
    const current = await deps.loadTrade(trade.tradeId);
    if (!current || hasAutoSnapshot(current)) return;

    let exit = lastExit && lastExit.root === root && Math.abs(lastExit.at - trade.closedAt) <= EXIT_SHARE_MS ? lastExit.url : null;
    if (!exit) {
      const shot = capture(root, { fromMs: trade.entryTime ?? trade.closedAt, toMs: trade.closedAt });
      if (!shot) return;
      exit = shot.then(dataUrl => retry(() => deps.upload(dataUrl, `${trade.tradeId}${AUTO_SNAPSHOT_MARK}exit`)));
      lastExit = { root, at: trade.closedAt, url: exit };
      exit.catch(() => { if (lastExit?.url === exit) lastExit = null; });
    }

    let entry: Promise<string> | null = null;
    if (trade.entryTime != null) {
      const match = entries
        .filter(item => item.root === root && Math.abs(item.at - trade.entryTime!) <= ENTRY_MATCH_MS)
        .sort((a, b) => Math.abs(a.at - trade.entryTime!) - Math.abs(b.at - trade.entryTime!))[0];
      if (match) {
        match.url ??= retry(() => deps.upload(match.dataUrl, `${trade.tradeId}${AUTO_SNAPSHOT_MARK}entry`));
        entry = match.url;
        match.url.catch(() => { if (match.url === entry) match.url = undefined; });
      }
    }

    const urls = [await exit, ...(entry ? [await entry.catch(() => null)] : [])].filter((url): url is string => typeof url === 'string');
    // Mezitím mohl snímek uložit druhý stroj nebo ruka — přečíst znovu těsně před zápisem.
    await retry(async () => {
      const fresh = await deps.loadTrade(trade.tradeId);
      if (!fresh || hasAutoSnapshot(fresh)) return;
      await deps.saveShots(trade.tradeId, withAutoSnapshots(fresh, urls));
    });
  };

  return {
    /** LIVE pracoviště hlásí, že umí fotit (a co za graf ukazuje). Vrací odhlášení. */
    register(root: string, captureFn: LiveSnapshotCapture): () => void {
      const entry = { root, capture: captureFn };
      workspace = entry;
      return () => { if (workspace === entry) workspace = null; };
    },
    /**
     * Pozice z LIVE stavu. Přechod z nuly na pozici = vstup → snímek chvíli po něm. První volání jen zapamatuje,
     * co je otevřené (po načtení stránky s otevřenou pozicí vstup nebyl vidět).
     */
    observePositions(positions: ReadonlyArray<{ symbol: string; netQuantity: number }> | null | undefined): void {
      if (!positions) return;
      const next = new Set(positions.filter(item => item.netQuantity !== 0).map(item => snapshotIndexRoot(item.symbol)));
      const before = open;
      open = next;
      if (!before) return;
      const at = deps.now();
      for (const root of next) if (!before.has(root)) deps.schedule(() => captureEntry(root, at), ENTRY_DELAY_MS);
    },
    /** Jen vyzkoušení (zkušební stránka): vyfotí LIVE graf se záběrem na `focus`, nic neuloží. */
    preview(focus: LiveSnapshotFocus): Promise<string> | null {
      return workspace ? workspace.capture(focus) : null;
    },
    /** Obchod je v deníku (uložený tady nebo jinde) — přidat snímky, pokud je zavření čerstvé a graf ho ukazuje. */
    journalTradeSaved(trade: LiveJournalTradeSaved): Promise<void> {
      chain = chain.then(() => attach(trade)).catch((error) => { console.warn('[snímek] Automatický snímek obchodu se nepovedl:', error); });
      return chain;
    },
  };
}

export type LiveAutoSnapshots = ReturnType<typeof createLiveAutoSnapshots>;

let shared: LiveAutoSnapshots | null = null;

/** Jedna instance pro appku; úložiště a nastavení se načítají až při prvním snímku. */
export function liveAutoSnapshots(): LiveAutoSnapshots {
  shared ??= createLiveAutoSnapshots({
    enabled: () => {
      try {
        const raw = window.localStorage.getItem('at:live:chart-automation');
        return !raw || (JSON.parse(raw) as { autoSnapshots?: unknown } | null)?.autoSnapshots !== false;
      } catch { return true; }
    },
    now: () => Date.now(),
    schedule: (fn, ms) => setTimeout(fn, ms),
    upload: async (dataUrl, name) => (await import('./storageService')).storageService.uploadScreenshot(dataUrl, name),
    loadTrade: async (tradeId) => (await import('./storageService')).storageService.getTradeById(tradeId),
    saveShots: async (tradeId, patch) => (await import('./storageService')).storageService.updateTrade(tradeId, patch),
  });
  return shared;
}
