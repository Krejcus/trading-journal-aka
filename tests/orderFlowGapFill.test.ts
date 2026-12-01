import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OrderFlowAggregator } from '../services/rithmic/orderFlowAggregator';
import { historyToOrderFlow, nextGapWindow, type HistoryTradeRow } from '../services/rithmic/orderFlowGapFill';

const T0 = 1_796_000_000 - (1_796_000_000 % 60); // celá minuta

describe('doplnění mezer v order flow z historie (1. 12. 2026)', () => {
  it('okno: nejstarší souvislý úsek nepokrytých minut, nejvýš N minut', () => {
    expect(nextGapWindow([], 10)).toBeNull();
    expect(nextGapWindow([T0 + 120, T0, T0 + 60, T0 + 600], 10)).toEqual([T0, T0 + 180]);
    expect(nextGapWindow([T0, T0 + 60, T0 + 120, T0 + 180], 2)).toEqual([T0, T0 + 120]);
  });

  it('historie → minuty okna (i prázdné = zavřený trh) a přibližné bubliny; bid_volume = kupující', () => {
    const rows: HistoryTradeRow[] = [
      { sec: T0 + 1, usecs: 0, price: 100, volume: 3, bidVolume: 3, askVolume: 0 },
      { sec: T0 + 1, usecs: 5, price: 100.25, volume: 4, bidVolume: 4, askVolume: 0 }, // tentýž příkaz (5 µs)
      { sec: T0 + 70, usecs: 0, price: 99.75, volume: 2, bidVolume: 0, askVolume: 2 },
    ];
    const out = historyToOrderFlow(rows, { tickSize: 0.25, floor: 5, fromSec: T0, toSec: T0 + 180 });
    expect(out.minutes.map((m) => m.minute)).toEqual([T0, T0 + 60, T0 + 120]);
    expect(out.minutes[0].cells).toEqual([400, 3, 0, 0, 401, 4, 0, 0]);
    expect(out.minutes[1].cells).toEqual([399, 0, 2, 0]);
    expect(out.minutes[2].cells).toEqual([]);
    expect(out.trades).toHaveLength(1);
    expect(out.trades[0]).toMatchObject([expect.any(String), (T0 + 1) * 1_000, 1, 7, 2, 400, 401, 401]);
  });

  it('vložení do agregátoru: doplní jen nepokryté minuty, živé (pokryté) nepřepíše; bubliny jen do minut bez živých dat', () => {
    const agg = new OrderFlowAggregator({ tickSize: 0.25, tradeFloor: () => 5, keepMs: 7 * 86_400_000 });
    agg.addSymbol('NQZ6');
    // živá minuta T0 (pokrytá)
    agg.restore('NQZ6', [{ minute: T0, cells: [400, 1, 0, 0], covered: true }, { minute: T0 + 60, cells: [400, 1, 0, 0], covered: false }], [], T0 * 1_000);
    expect(agg.uncoveredMinutes('NQZ6', T0, T0 + 180)).toEqual([T0 + 60, T0 + 120]);
    const done = agg.importHistory('NQZ6', [
      { minute: T0, cells: [400, 9, 9, 0] },
      { minute: T0 + 60, cells: [400, 5, 0, 0] },
      { minute: T0 + 120, cells: [] },
    ], [
      ['hA', (T0 + 70) * 1_000, 1, 6, 2, 400, 400, 400], // do částečné živé minuty → nepřidat
      ['hB', (T0 + 130) * 1_000, -1, 8, 3, 399, 400, 399], // do prázdné mezery → přidat
    ], (T0 + 600) * 1_000);
    expect(done).toBe(2);
    expect(agg.cells('NQZ6', T0)).toEqual([400, 1, 0, 0]); // živá nepřepsaná
    expect(agg.cells('NQZ6', T0 + 60)).toEqual([400, 5, 0, 0]); // částečná doplněna úplnou
    expect(agg.uncoveredMinutes('NQZ6', T0, T0 + 180)).toEqual([]);
    expect(agg.tradesSince('NQZ6', 0).map((row) => row[0])).toEqual(['hB']);
    const persisted = agg.takePersist('NQZ6');
    expect(persisted.minutes.map((m) => [m.minute, m.covered])).toEqual([[T0 + 60, true], [T0 + 120, true]]);
    expect(persisted.trades.map((row) => row[0])).toEqual(['hB']);
  });

  it('služba: ohleduplně k obchodu — ne při běžícím příkazu, ne do 30 s od zápisu, strop žádostí, chyba = pauza', () => {
    const server = readFileSync('scripts/rithmic/devTradeServer.ts', 'utf8');
    expect(server).toContain('if (!flow || gapBusy || at < gapPausedUntil || !historyOk || forcedOut || activeCommands > 0) return;');
    expect(server).toContain('if (lastWriteAt !== null && performance.now() - lastWriteAt < 30_000) return;');
    expect(server).toContain('if (requestTimes.length >= GAP_REQUESTS_PER_HOUR) return;');
    expect(server).toContain('gapPausedUntil = Date.now() + 120_000;');
    expect(readFileSync('services/rithmic/orderFlowFeed.ts', 'utf8')).toContain("guard('doplnění mezery', () => { done = aggregator.importHistory(symbol, minutes, trades, now()); });");
  });
});
