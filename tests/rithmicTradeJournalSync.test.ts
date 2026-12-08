import { describe, expect, it } from 'vitest';
import { createRithmicJournalRunner, parseRithmicJournalPage, rithmicJournalCursorStore, rithmicJournalFirm, syncRithmicTradeJournal, type RithmicJournalCursor, type RithmicJournalPage } from '../services/rithmicTradeJournalSync';
import type { RithmicTradeRecord } from '../lib/rithmicTradeJournal';

const record = (seq: number, patch: Partial<RithmicTradeRecord> = {}): RithmicTradeRecord => ({
  v: 1, id: `Lucid|ACC|MNQZ6|f${seq}`, seq, system: 'Lucid', environment: 'live', account: 'ACC', accountNumber: 3, symbol: 'MNQZ6', direction: 'Long',
  openedAt: 1_800_000_000_000 + seq * 1000, closedAt: 1_800_000_060_000 + seq * 1000, quantity: 1, peakQuantity: 1, entryPrice: 21_000, exitPrice: 21_010, cash: 49_500,
  fills: [
    { id: `f${seq}`, orderId: 'o1', at: 1_800_000_000_000 + seq * 1000, side: 'Buy', quantity: 1, price: 21_000, role: 'entry', fee: 0.5 },
    { id: `x${seq}`, orderId: 'o2', at: 1_800_000_060_000 + seq * 1000, side: 'Sell', quantity: 1, price: 21_010, role: 'exit', fee: 0.5 },
  ],
  protection: [], entryOrders: [], gaps: [], issues: [], ...patch,
});

function service(records: unknown[], epoch = 'e1', pageSize = 2) {
  const calls: Array<RithmicJournalCursor | null> = [];
  return {
    calls,
    fetchPage: async (after: RithmicJournalCursor | null): Promise<RithmicJournalPage | null> => {
      calls.push(after);
      const from = after && after.epoch === epoch ? after.seq : 0;
      const rows = records.filter((row) => ((row as { seq?: number }).seq ?? 0) > from);
      const head = Math.max(0, ...records.map((row) => (row as { seq?: number }).seq ?? 0));
      return { epoch, head, records: rows.slice(0, pageSize), more: rows.length > pageSize };
    },
  };
}

function cursorBox(initial: RithmicJournalCursor | null = null) {
  let cursor = initial;
  return { loadCursor: () => cursor, saveCursor: (next: RithmicJournalCursor) => { cursor = next; }, get: () => cursor };
}

describe('vyzvednutí obchodů ze služby Rithmicu do deníku', () => {
  it('uloží všechny záznamy po stránkách a posune kurzor', async () => {
    const svc = service([record(1), record(2), record(3)]);
    const cursor = cursorBox();
    const saved: Array<Record<string, unknown>> = [];
    const result = await syncRithmicTradeJournal({ ...cursor, fetchPage: svc.fetchPage, saveTrade: async (payload) => { saved.push(payload); return { status: 'saved' }; } });
    expect(result).toEqual({ saved: 3, skipped: 0, complete: true });
    expect(cursor.get()).toEqual({ epoch: 'e1', seq: 3 });
    expect(saved[0]).toMatchObject({ recordId: 'Lucid|ACC|MNQZ6|f1', system: 'Lucid', account: 'ACC', environment: 'live', firm: 'Lucid', cash: 49_500, instrument: 'MNQ', direction: 'Long', pnl: 19 });
    expect((saved[0].history as { fills: unknown[] }).fills).toHaveLength(2);
    expect(saved[0].data).not.toHaveProperty('executionHistory');
  });

  it('uložený i už existující obchod ohlásí pro automatický snímek (id, trh, vstup, zavření); chyba posluchače nic nezastaví', async () => {
    const svc = service([record(1), record(2)]);
    const seen: unknown[] = [];
    const result = await syncRithmicTradeJournal({ ...cursorBox(), fetchPage: svc.fetchPage,
      saveTrade: async (payload) => (payload.recordId === 'Lucid|ACC|MNQZ6|f1' ? { status: 'saved', tradeId: 't1' } : { status: 'exists', tradeId: 't2' }),
      onSaved: (trade) => { seen.push(trade); throw new Error('posluchač'); } });
    expect(result).toEqual({ saved: 1, skipped: 0, complete: true });
    expect(seen).toEqual([
      { tradeId: 't1', instrument: 'MNQ', entryTime: 1_800_000_001_000, closedAt: 1_800_000_061_000 },
      { tradeId: 't2', instrument: 'MNQ', entryTime: 1_800_000_002_000, closedAt: 1_800_000_062_000 },
    ]);
  });

  it('přechodná chyba uložení kurzor neposune a příště se pokračuje od neuloženého', async () => {
    const svc = service([record(1), record(2)]);
    const cursor = cursorBox();
    let fail = true;
    const seen: unknown[] = [];
    const saveTrade = async (payload: Record<string, unknown>) => {
      if (payload.recordId === 'Lucid|ACC|MNQZ6|f2' && fail) throw new Error('síť');
      seen.push(payload.recordId);
      return { status: 'saved' as const };
    };
    await expect(syncRithmicTradeJournal({ ...cursor, fetchPage: svc.fetchPage, saveTrade })).rejects.toThrow('síť');
    expect(cursor.get()).toEqual({ epoch: 'e1', seq: 1 });
    fail = false;
    await syncRithmicTradeJournal({ ...cursor, fetchPage: svc.fetchPage, saveTrade });
    expect(seen).toEqual(['Lucid|ACC|MNQZ6|f1', 'Lucid|ACC|MNQZ6|f2']);
    expect(cursor.get()).toEqual({ epoch: 'e1', seq: 2 });
  });

  it('vadný nebo serverem odmítnutý záznam přeskočí a další uloží', async () => {
    const svc = service([{ seq: 1, v: 99 }, record(2, { symbol: 'XYZZ6' }), record(3), record(4)], 'e1', 10);
    const cursor = cursorBox();
    const result = await syncRithmicTradeJournal({ ...cursor, fetchPage: svc.fetchPage, saveTrade: async (payload) => (payload.recordId === 'Lucid|ACC|MNQZ6|f3' ? { status: 'invalid' } : { status: 'exists' }) });
    expect(result).toEqual({ saved: 0, skipped: 3, complete: true });
    expect(cursor.get()).toEqual({ epoch: 'e1', seq: 4 });
  });

  it('kurzor z jiného záznamu služby začíná od začátku; služba bez odpovědi = zkusit později', async () => {
    const svc = service([record(1)], 'nový');
    const cursor = cursorBox({ epoch: 'starý', seq: 40 });
    const result = await syncRithmicTradeJournal({ ...cursor, fetchPage: svc.fetchPage, saveTrade: async () => ({ status: 'saved' }) });
    expect(result.saved).toBe(1);
    expect(cursor.get()).toEqual({ epoch: 'nový', seq: 1 });
    expect(await syncRithmicTradeJournal({ ...cursor, fetchPage: async () => null, saveTrade: async () => ({ status: 'saved' }) })).toEqual({ saved: 0, skipped: 0, complete: false });
  });

  it('běh je jeden naráz, žádost během běhu spustí další a neúspěch se opakuje s odstupem', async () => {
    const timers: Array<{ fn: () => void; ms: number }> = [];
    let runs = 0;
    let release: ((value: { complete: boolean }) => void) | null = null;
    const runner = createRithmicJournalRunner(() => { runs += 1; return new Promise((resolve) => { release = resolve; }); }, { timer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clear: () => undefined });
    runner.request(); runner.request(); runner.request();
    expect(runs).toBe(1);
    release!({ complete: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runs).toBe(2);
    release!({ complete: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(timers.map((item) => item.ms)).toEqual([30_000]);
    timers[0].fn();
    expect(runs).toBe(3);
    release!({ complete: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(timers.map((item) => item.ms)).toEqual([30_000, 60_000]);
    runner.dispose();
    timers[1].fn();
    expect(runs).toBe(3);
  });

  it('kurzor v úložišti je po uživateli a systému; odpověď služby se ověřuje', () => {
    const data = new Map<string, string>();
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
    const a = rithmicJournalCursorStore(storage, 'u1', 'Lucid');
    const b = rithmicJournalCursorStore(storage, 'u2', 'Lucid');
    a.saveCursor({ epoch: 'e', seq: 5 });
    expect(a.loadCursor()).toEqual({ epoch: 'e', seq: 5 });
    expect(b.loadCursor()).toBeNull();
    data.set('at:rithmic-journal-cursor:u2:Lucid', '{"epoch":1}');
    expect(b.loadCursor()).toBeNull();
    expect(parseRithmicJournalPage({ epoch: 'e', head: 2, records: [], more: true })).toEqual({ epoch: 'e', head: 2, records: [], more: true });
    expect(parseRithmicJournalPage({ epoch: '', head: 2, records: [] })).toBeNull();
    expect(parseRithmicJournalPage('x')).toBeNull();
    expect(rithmicJournalFirm('LucidTrading')).toBe('Lucid');
    expect(rithmicJournalFirm('Rithmic Paper Trading')).toBe('Rithmic Paper Trading');
  });
});
