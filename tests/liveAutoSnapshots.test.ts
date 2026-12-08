import { describe, expect, it } from 'vitest';
import type { Trade } from '../types';
import { AUTO_SNAPSHOT_MARK, createLiveAutoSnapshots, hasAutoSnapshot, snapshotIndexRoot, withAutoSnapshots, type LiveSnapshotFocus } from '../services/liveAutoSnapshots';
import { logicalRangeForSnapshot } from '../services/chartWorkspaceRange';
import { parseLiveChartAutomation } from '../services/liveChartAutomation';

const T0 = 1_800_000_000_000;

function harness(options: { enabled?: boolean; trades?: Record<string, Partial<Trade>> } = {}) {
  let now = T0;
  const timers: Array<() => void> = [];
  const trades = new Map(Object.entries(options.trades ?? {}).map(([id, row]) => [id, { id, ...row } as Trade]));
  const uploads: string[] = [];
  const focuses: LiveSnapshotFocus[] = [];
  const saves: Array<{ id: string; shots: string[] }> = [];
  let shot = 0;
  const snaps = createLiveAutoSnapshots({
    enabled: () => options.enabled !== false,
    now: () => now,
    schedule: (fn) => { timers.push(fn); return null; },
    upload: async (dataUrl, name) => { uploads.push(name); return `https://img/${name}_${dataUrl}.jpg`; },
    loadTrade: async (id) => trades.get(id) ?? null,
    saveShots: async (id, patch) => {
      saves.push({ id, shots: patch.screenshots ?? [] });
      trades.set(id, { ...trades.get(id)!, ...patch });
    },
  });
  const capture = async (focus: LiveSnapshotFocus) => { focuses.push(focus); shot += 1; return `shot${shot}`; };
  return {
    snaps, uploads, focuses, saves, trades, capture,
    at: (ms: number) => { now = ms; },
    flushTimers: async () => { while (timers.length) timers.shift()!(); await new Promise(resolve => setTimeout(resolve, 0)); },
  };
}

describe('automatické snímky LIVE grafu', () => {
  it('kořen indexu: MNQ i NQ jsou stejný graf, měsíc kontraktu pryč', () => {
    expect(snapshotIndexRoot('MNQZ6')).toBe('NQ');
    expect(snapshotIndexRoot('NQ')).toBe('NQ');
    expect(snapshotIndexRoot('MES')).toBe('ES');
  });

  it('výstup první, vstup druhý, dřívější snímky zůstanou a neopakují se', () => {
    expect(withAutoSnapshots({ screenshot: 'old', screenshots: ['old', 'older'] }, ['exit', 'entry']))
      .toEqual({ screenshot: 'exit', screenshots: ['exit', 'entry', 'old', 'older'] });
    expect(hasAutoSnapshot({ screenshots: [`x/1${AUTO_SNAPSHOT_MARK}exit_5.jpg`] })).toBe(true);
    expect(hasAutoSnapshot({ screenshots: ['x/1_5.jpg'] })).toBe(false);
  });

  it('vstup a výstup se uloží k obchodu, záběr je vycentrovaný na vstup a pak na celý obchod', async () => {
    const h = harness({ trades: { t1: { screenshots: ['manual'] } } });
    h.snaps.register('MNQ', h.capture);
    h.snaps.observePositions([]);
    h.snaps.observePositions([{ symbol: 'MNQZ6', netQuantity: 2 }]);
    await h.flushTimers();
    expect(h.focuses).toEqual([{ fromMs: T0, toMs: T0 }]);
    h.at(T0 + 120_000);
    await h.snaps.journalTradeSaved({ tradeId: 't1', instrument: 'MNQ', entryTime: T0 + 500, closedAt: T0 + 110_000 });
    expect(h.focuses[1]).toEqual({ fromMs: T0 + 500, toMs: T0 + 110_000 });
    expect([...h.uploads].sort()).toEqual([`t1${AUTO_SNAPSHOT_MARK}entry`, `t1${AUTO_SNAPSHOT_MARK}exit`]);
    expect(h.saves).toEqual([{ id: 't1', shots: [`https://img/t1${AUTO_SNAPSHOT_MARK}exit_shot2.jpg`, `https://img/t1${AUTO_SNAPSHOT_MARK}entry_shot1.jpg`, 'manual'] }]);
  });

  it('pozice otevřená už při načtení stránky se jako vstup nefotí', async () => {
    const h = harness();
    h.snaps.register('MNQ', h.capture);
    h.snaps.observePositions([{ symbol: 'MNQZ6', netQuantity: 1 }]);
    h.snaps.observePositions([{ symbol: 'MNQZ6', netQuantity: 2 }]);
    await h.flushTimers();
    expect(h.focuses).toEqual([]);
  });

  it('jedno zavření na víc účtech = jeden snímek výstupu pro všechny obchody', async () => {
    const h = harness({ trades: { a: {}, b: {} } });
    h.snaps.register('MNQ', h.capture);
    h.at(T0 + 5_000);
    await h.snaps.journalTradeSaved({ tradeId: 'a', instrument: 'MNQ', entryTime: null, closedAt: T0 });
    await h.snaps.journalTradeSaved({ tradeId: 'b', instrument: 'MNQ', entryTime: null, closedAt: T0 + 300 });
    expect(h.focuses).toHaveLength(1);
    expect(h.uploads).toHaveLength(1);
    expect(h.saves.map(row => row.shots[0])).toEqual([h.saves[0].shots[0], h.saves[0].shots[0]]);
  });

  it('nefotí: staré zavření, jiný trh, bez LIVE grafu, vypnuto, obchod už snímek má', async () => {
    const stale = harness({ trades: { t: {} } });
    stale.snaps.register('MNQ', stale.capture);
    stale.at(T0 + 10 * 60_000);
    await stale.snaps.journalTradeSaved({ tradeId: 't', instrument: 'MNQ', entryTime: null, closedAt: T0 });
    expect(stale.focuses).toEqual([]);

    const other = harness({ trades: { t: {} } });
    other.snaps.register('MNQ', other.capture);
    await other.snaps.journalTradeSaved({ tradeId: 't', instrument: 'MES', entryTime: null, closedAt: T0 });
    expect(other.focuses).toEqual([]);

    const none = harness({ trades: { t: {} } });
    const unregister = none.snaps.register('MNQ', none.capture);
    unregister();
    await none.snaps.journalTradeSaved({ tradeId: 't', instrument: 'MNQ', entryTime: null, closedAt: T0 });
    expect(none.saves).toEqual([]);

    const off = harness({ enabled: false, trades: { t: {} } });
    off.snaps.register('MNQ', off.capture);
    await off.snaps.journalTradeSaved({ tradeId: 't', instrument: 'MNQ', entryTime: null, closedAt: T0 });
    expect(off.focuses).toEqual([]);

    const done = harness({ trades: { t: { screenshots: [`u/t${AUTO_SNAPSHOT_MARK}exit_1.jpg`] } } });
    done.snaps.register('MNQ', done.capture);
    await done.snaps.journalTradeSaved({ tradeId: 't', instrument: 'MNQ', entryTime: null, closedAt: T0 });
    expect(done.focuses).toEqual([]);
  });

  it('chyba snímku nic neshodí a další obchod se vyfotí', async () => {
    const h = harness({ trades: { a: {}, b: {} } });
    let fail = true;
    h.snaps.register('MNQ', async (focus) => { if (fail) { fail = false; throw new Error('boom'); } return h.capture(focus); });
    await h.snaps.journalTradeSaved({ tradeId: 'a', instrument: 'MNQ', entryTime: null, closedAt: T0 });
    await h.snaps.journalTradeSaved({ tradeId: 'b', instrument: 'MNQ', entryTime: null, closedAt: T0 + 90_000 });
    expect(h.saves.map(row => row.id)).toEqual(['b']);
  });
});

describe('opakování', () => {
  it('přechodná chyba nahrání a zápisu se zkusí znovu z téhož obrázku, bez nového focení', async () => {
    let uploadFails = 1;
    let saveFails = 1;
    const saved: string[][] = [];
    let shots = 0;
    const waits: number[] = [];
    const snaps = createLiveAutoSnapshots({
      enabled: () => true, now: () => T0,
      schedule: (fn, ms) => { waits.push(ms); fn(); return null; },
      upload: async (dataUrl) => { if (uploadFails-- > 0) throw new Error('síť'); return `u/${dataUrl}`; },
      loadTrade: async (id) => ({ id } as Trade),
      saveShots: async (_id, patch) => { if (saveFails-- > 0) throw new Error('síť'); saved.push(patch.screenshots ?? []); },
    });
    snaps.register('MNQ', async () => { shots += 1; return `s${shots}`; });
    await snaps.journalTradeSaved({ tradeId: 't', instrument: 'MNQ', entryTime: null, closedAt: T0 });
    expect(shots).toBe(1);
    expect(saved).toEqual([['u/s1']]);
    expect(waits).toEqual([3_000, 3_000]);
  });
});

describe('záběr snímku', () => {
  const candles = Array.from({ length: 300 }, (_, index) => ({ time: 1_000_000 + index * 60, open: 1, high: 1, low: 1, close: 1, volume: 0 }));
  it('vstup uprostřed, šířka jako teď', () => {
    expect(logicalRangeForSnapshot(candles, 1_000_000 + 200 * 60, 1_000_000 + 200 * 60, 100)).toEqual({ from: 150, to: 250 });
  });
  it('dlouhý obchod: střed obchodu uprostřed a šířka tak, aby se vešel', () => {
    const range = logicalRangeForSnapshot(candles, 1_000_000 + 100 * 60, 1_000_000 + 220 * 60, 100)!;
    expect((range.from + range.to) / 2).toBe(160);
    expect(range.to - range.from).toBeCloseTo(200);
  });
  it('čas za poslední svíčkou se přitáhne k poslední', () => {
    expect(logicalRangeForSnapshot(candles, 1_000_000 + 299 * 60 + 30, 1_000_000 + 299 * 60 + 30, 80)).toEqual({ from: 259, to: 339 });
  });
});

describe('nastavení', () => {
  it('automatický snímek je zapnutý, dokud ho nevypneš', () => {
    expect(parseLiveChartAutomation(null).autoSnapshots).toBe(true);
    expect(parseLiveChartAutomation('{"autoSnapshots":false}').autoSnapshots).toBe(false);
  });
});

describe('záběr snímku v LIVE grafu (8. 12. 2026: graf po výstupu z pozice zmizel)', () => {
  it('index záběru z kreslených svíček grafu, záběr se vrací vždy bez zásahu uživatele', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync('components/AlphaTradeChartWorkspace.tsx', 'utf8');
    expect(source).toContain('const drawn = controller.getBars().map((bar) => ({ time: bar.ts / 1000 }))');
    expect(source).toContain('logicalRangeForSnapshot(drawn, focus.fromMs / 1000, focus.toMs / 1000, before.to - before.from)');
    expect(source).toContain('restore.push(() => { if (!touched) timeScale.setVisibleLogicalRange({ from: before.from, to: before.to }); });');
  });
});
