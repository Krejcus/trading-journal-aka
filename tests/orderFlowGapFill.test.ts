import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OrderFlowAggregator } from '../services/rithmic/orderFlowAggregator';
import { historyToOrderFlow, nextGapWindow, verifiedMinutes, type HistoryTradeRow } from '../services/rithmic/orderFlowGapFill';
import { parseServiceOrderFlow } from '../services/orderFlowArchive';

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

  it('ověření proti minutovým svíčkám: jen sedící objem; prázdná minuta bez svíčky jen v zavřeném trhu', () => {
    const minutes = [
      { minute: T0, cells: [400, 3, 4, 0] },        // 7 ks, svíčka 7 → ano
      { minute: T0 + 60, cells: [400, 3, 0, 0] },   // 3 ks, svíčka 9 → zkrácená odpověď, ne
      { minute: T0 + 120, cells: [] },              // bez svíčky, zavřeno → ano
      { minute: T0 + 180, cells: [] },              // bez svíčky, otevřeno → ne (historie možná zpožděná)
      { minute: T0 + 240, cells: [400, 1, 0, 0] },  // obchod bez svíčky → ne
    ];
    const bars = [{ time: T0, volume: 7 }, { time: T0 + 60, volume: 9 }];
    const good = verifiedMinutes(minutes, bars, (m) => m === T0 + 120);
    expect(good.map((m) => m.minute)).toEqual([T0, T0 + 120]);
  });

  it('obě strany v jednom řádku historie = bez strany (přísné pravidlo archivu)', () => {
    const out = historyToOrderFlow([{ sec: T0 + 1, usecs: 0, price: 100, volume: 2, bidVolume: 1, askVolume: 1 }], { tickSize: 0.25, floor: 5, fromSec: T0, toSec: T0 + 60 });
    expect(out.minutes[0].cells).toEqual([400, 0, 0, 2]);
  });

  it('archiv: minuty z historie (h:1) jsou přibližné — pokryté, ale ne „přesné bubliny“', () => {
    const text = [
      JSON.stringify({ m: T0, v: 1, c: [400, 1, 0, 0] }),
      JSON.stringify({ m: T0 + 60, v: 1, c: [400, 5, 0, 0], h: 1 }),
    ].join('\n');
    const parsed = parseServiceOrderFlow([text]);
    expect(parsed.approx.has(T0 + 60)).toBe(true);
    expect(parsed.approx.has(T0)).toBe(false);
  });

  it('služba: jen bez pozice a příkazů, ověřená a úplná odpověď, podmínky znovu po odpovědi, trvalý strop, fatální chyba = konec', () => {
    const server = readFileSync('scripts/rithmic/devTradeServer.ts', 'utf8');
    expect(server).toContain('if (!acceptingWrites || uncertainAccounts.size > 0 || activeCommands > 0 || !broker.isConnected()) return false;');
    expect(server).toContain('if (lastWriteAt !== null && performance.now() - lastWriteAt < 30_000) return false;');
    expect(server).toContain('state.positions.length === 0 && state.orders.length === 0 && state.brackets.length === 0');
    expect(server).toContain('if (!flow || gapBusy || gapStopped || at < gapPausedUntil || !historyOk || forcedOut || !tradingIdle()) return;');
    expect(server).toContain("if (result.terminal === null && result.rows.length > 0) { markFailed(symbol, window); fail('odpověď historie bez konce', false); return; }");
    expect(server).toContain('if (historyLoading || pendingRepair) return;');
    expect(server).toContain("error instanceof RithmicRequestError && error.outcome === 'rejected'");
    expect(server).toContain('gapStopped = message; exhaustGapBudget();');
    expect(server).toContain('if (!tradingIdle() || orderFlow !== flow) return;');
    expect(server).toContain('const good = verifiedMinutes(built.minutes,');
    expect(server).toContain('if (!spendGapRequests(2)) { gapPausedUntil = at + 3_600_000; return; }');
    expect(server).toContain('if (flow.liveSince(symbol) === null) continue;');
    expect(server).toContain("if (rejected && /permission|limit|denied|exceed|too many|forced/i.test(message)) { gapStopped = message;");
    expect(readFileSync('services/rithmic/orderFlowFeed.ts', 'utf8')).toContain("guard('doplnění mezery', () => { done = aggregator.importHistory(symbol, minutes, trades, now()); });");
  });
});
