/**
 * Vyzvednutí zavřených obchodů z místní služby Rithmicu a jejich uložení do historie obchodů (7. 12. 2026).
 *
 * Služba drží hotové záznamy na disku; appka se ptá „co je za mým kurzorem“ (`trade-journal`), každý záznam převede
 * (`rithmicJournalTrade`) a uloží funkcí `save_rithmic_trade`. Ta je idempotentní, takže dvě zařízení ani opakování
 * po výpadku nic nezdvojí. Kurzor se posouvá až po uložení — neuložený obchod se zkusí znovu.
 *
 * Jen čtení ze služby a zápis do deníku: nic neautorizuje a k brokerovi nic nejde (INV-UI-01/03).
 */
import { isRithmicTradeRecord, rithmicJournalTrade } from '../lib/rithmicTradeJournal';

export interface RithmicJournalCursor { epoch: string; seq: number }
export interface RithmicJournalPage { epoch: string; head: number; records: unknown[]; more: boolean }
export type RithmicJournalSave = { status: 'saved' | 'exists'; tradeId?: string } | { status: 'invalid' };

/** Obchod je v deníku (uložený teď, nebo už dřív jiným zařízením). */
export interface RithmicJournalSaved { tradeId: string; instrument: string; entryTime: number | null; closedAt: number }

export interface RithmicJournalSyncDeps {
  /** null = služba záznam neumí nebo neodpověděla (zkusí se později). */
  fetchPage(after: RithmicJournalCursor | null): Promise<RithmicJournalPage | null>;
  /** `invalid` = server záznam trvale odmítl (přeskočí se); výjimka = přechodná chyba (zkusí se znovu). */
  saveTrade(payload: Record<string, unknown>): Promise<RithmicJournalSave>;
  loadCursor(): RithmicJournalCursor | null;
  saveCursor(cursor: RithmicJournalCursor): void;
  /** Jen pro automatický snímek; chyba nic nezastaví. */
  onSaved?(trade: RithmicJournalSaved): void;
}

const MAX_PAGES = 25;

export function parseRithmicJournalPage(value: unknown): RithmicJournalPage | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (typeof row.epoch !== 'string' || !row.epoch || typeof row.head !== 'number' || !Number.isSafeInteger(row.head) || row.head < 0 || !Array.isArray(row.records)) return null;
  return { epoch: row.epoch, head: row.head, records: row.records, more: row.more === true };
}

/** Firma do journal účtu podle názvu systému Rithmicu (jen popisek účtu). */
export const rithmicJournalFirm = (system: string): string => (/lucid/i.test(system) ? 'Lucid' : system.trim().slice(0, 60));

export async function syncRithmicTradeJournal(deps: RithmicJournalSyncDeps): Promise<{ saved: number; skipped: number; complete: boolean }> {
  let cursor = deps.loadCursor();
  let saved = 0;
  let skipped = 0;
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const page = await deps.fetchPage(cursor);
    if (!page) return { saved, skipped, complete: false };
    if (!cursor || cursor.epoch !== page.epoch || cursor.seq > page.head) cursor = { epoch: page.epoch, seq: 0 };
    for (const raw of page.records) {
      const seq = (raw as { seq?: unknown } | null)?.seq;
      if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq <= cursor.seq) continue;
      const trade = isRithmicTradeRecord(raw) ? rithmicJournalTrade(raw) : null;
      if (!trade) skipped += 1;
      else {
        const { recordId, system, account, environment, cash, instrument, direction, pnl, date, timestamp, data, history } = trade;
        const outcome = await deps.saveTrade({ recordId, system, account, environment, firm: rithmicJournalFirm(system), cash, instrument, direction, pnl, date, timestamp, data, history });
        if (outcome.status === 'saved') saved += 1;
        else if (outcome.status === 'invalid') skipped += 1;
        if (outcome.status !== 'invalid' && outcome.tradeId && deps.onSaved) {
          const entryTime = (data as { entryTime?: unknown } | null)?.entryTime;
          try { deps.onSaved({ tradeId: outcome.tradeId, instrument, entryTime: typeof entryTime === 'number' ? entryTime : null, closedAt: timestamp }); }
          catch { /* snímek nesmí zastavit deník */ }
        }
      }
      cursor = { epoch: page.epoch, seq };
      deps.saveCursor(cursor);
    }
    if (!page.more) {
      if (cursor.seq < page.head && page.records.length === 0) { cursor = { epoch: page.epoch, seq: page.head }; deps.saveCursor(cursor); }
      return { saved, skipped, complete: true };
    }
  }
  return { saved, skipped, complete: false };
}

export interface RithmicJournalRunner { request(): void; dispose(): void }

/**
 * Jeden běh naráz; žádost během běhu = ještě jeden běh po něm. Neúspěch se zkouší znovu s rostoucím odstupem
 * (30 s → 5 min), dokud spojení žije.
 */
export function createRithmicJournalRunner(run: () => Promise<{ complete: boolean }>, options: { retryMs?: number; maxRetryMs?: number; timer?: (fn: () => void, ms: number) => unknown; clear?: (handle: unknown) => void } = {}): RithmicJournalRunner {
  const timer = options.timer ?? ((fn, ms) => setTimeout(fn, ms));
  const clear = options.clear ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const baseRetry = options.retryMs ?? 30_000;
  const maxRetry = options.maxRetryMs ?? 300_000;
  let running = false;
  let again = false;
  let disposed = false;
  let retry: unknown = null;
  let delay = baseRetry;
  const start = (): void => {
    if (disposed) return;
    if (running) { again = true; return; }
    if (retry !== null) { clear(retry); retry = null; }
    running = true;
    void run().then((result) => result.complete, () => false).then((ok) => {
      running = false;
      if (disposed) return;
      if (again) { again = false; start(); return; }
      if (ok) { delay = baseRetry; return; }
      retry = timer(() => { retry = null; start(); }, delay);
      delay = Math.min(maxRetry, delay * 2);
    });
  };
  return {
    request: start,
    dispose: () => { disposed = true; if (retry !== null) { clear(retry); retry = null; } },
  };
}

const CURSOR_PREFIX = 'at:rithmic-journal-cursor:';

export function rithmicJournalCursorStore(storage: Pick<Storage, 'getItem' | 'setItem'>, userId: string, system: string): Pick<RithmicJournalSyncDeps, 'loadCursor' | 'saveCursor'> {
  const key = `${CURSOR_PREFIX}${userId}:${system}`;
  return {
    loadCursor: () => {
      try {
        const row = JSON.parse(storage.getItem(key) ?? 'null') as { epoch?: unknown; seq?: unknown } | null;
        return row && typeof row.epoch === 'string' && typeof row.seq === 'number' && Number.isSafeInteger(row.seq) && row.seq >= 0 ? { epoch: row.epoch, seq: row.seq } : null;
      } catch { return null; }
    },
    // Neuložený kurzor jen znamená, že se záznamy příště pošlou znovu (uložení je idempotentní).
    saveCursor: (cursor) => { try { storage.setItem(key, JSON.stringify(cursor)); } catch { /* plné úložiště */ } },
  };
}

/**
 * Zapojení pro appku: přihlášený uživatel (Supabase) a spojení se službou. Bez přihlášení nic nedělá. Supabase se
 * načítá až při běhu — zkušební stránky služby bez přihlášení ho nepotřebují.
 */
export function createRithmicJournalSync(input: {
  system: string;
  send: (command: { op: string } & Record<string, unknown>) => Promise<{ ok: boolean; result?: unknown }>;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
}): RithmicJournalRunner {
  return createRithmicJournalRunner(async () => {
    const { supabase } = await import('./supabase');
    const { data } = await supabase.auth.getSession();
    const userId = data.session?.user?.id;
    if (!userId) return { complete: true };
    const storage = input.storage ?? window.localStorage;
    return syncRithmicTradeJournal({
      ...rithmicJournalCursorStore(storage, userId, input.system),
      onSaved: (trade) => { void import('./liveAutoSnapshots').then(({ liveAutoSnapshots }) => liveAutoSnapshots().journalTradeSaved(trade)); },
      fetchPage: async (after) => {
        const reply = await input.send({ op: 'trade-journal', ...(after ? { after } : {}) });
        return reply.ok ? parseRithmicJournalPage(reply.result) : null;
      },
      saveTrade: async (payload) => {
        const { data: result, error } = await supabase.rpc('save_rithmic_trade', { p_trade: payload });
        if (error) {
          // Trvalé odmítnutí tvaru (22023) by jinak zablokovalo všechny další obchody.
          if (error.code === '22023') { console.warn('[deník] Obchod ze služby Rithmicu server odmítl:', payload.recordId); return { status: 'invalid' }; }
          throw new Error(error.message);
        }
        const status = (result as { status?: unknown } | null)?.status;
        if (status !== 'saved' && status !== 'exists') throw new Error('save_rithmic_trade: neznámá odpověď');
        const tradeId = (result as { tradeId?: unknown }).tradeId;
        return typeof tradeId === 'string' && tradeId ? { status, tradeId } : { status };
      },
    });
  });
}
