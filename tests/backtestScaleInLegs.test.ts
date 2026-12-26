import { describe, expect, it } from 'vitest';
import {
  createBacktestOrder, createBacktestRuntime, enqueueBacktestOrder, executeBacktestMarketOrder,
  processBacktestCandle, processBacktestCandles, updatePositionBracket, type NewBacktestOrder,
} from '../services/backtestEngine';
import { DEFAULT_BACKTEST_CONFIG, type BacktestManagedPositionPlan, type BacktestOrder, type BacktestRuntimeState } from '../services/backtestTypes';
import type { MarketCandle } from '../services/marketData';
import { positionChartLines } from '../services/backtestOrderLines';
import { backtestPositionSummary } from '../lib/backtestChartTrading';
import { buildBacktestPositionEvidence } from '../services/backtestRobustness';
import { managedPositionBoxes } from '../services/backtestManagedPosition';
import { tradeManagementStats } from '../services/backtestOrderJournal';

const TIME = Date.UTC(2026, 0, 6, 9) / 1_000;
const bar = (index: number, open: number, high: number, low: number, close: number): MarketCandle => ({ time: TIME + index * 60, open, high, low, close, volume: 1 });
const order = (input: Partial<NewBacktestOrder>) => createBacktestOrder({ runId: 'r', instrument: 'MNQ', side: 'buy', type: 'limit', quantity: 1, now: TIME, ...input });
const add = (runtime: BacktestRuntimeState, item: BacktestOrder) => enqueueBacktestOrder(runtime, item);
const step = (runtime: BacktestRuntimeState, ...candles: MarketCandle[]) => processBacktestCandles(runtime, 'r', 'MNQ', candles, DEFAULT_BACKTEST_CONFIG);
const market = (runtime: BacktestRuntimeState, input: Partial<NewBacktestOrder>, candle: MarketCandle) => {
  const item = order({ type: 'market', now: candle.time, ...input });
  return executeBacktestMarketOrder(add(runtime, item), item.id, candle, DEFAULT_BACKTEST_CONFIG);
};

/** Filipův případ ze 6. 1. 2026: 16 a 44 kontraktů, SL druhého dřív zavřel oba. */
const january = () => {
  const first = order({ quantity: 16, limitPrice: 25567, stopLoss: 25554.75, takeProfit: 25600 });
  let runtime = step(add(createBacktestRuntime(50_000), first), bar(1, 25570, 25572, 25566, 25571));
  const second = order({ quantity: 44, limitPrice: 25580.75, stopLoss: 25576.25, takeProfit: 25599.25, now: TIME + 60 });
  runtime = step(add(runtime, second), bar(2, 25584, 25585, 25571.5, 25573));
  return { runtime, first, second };
};

describe('přikoupení je samostatný vstup', () => {
  it('SL druhého vstupu nezavře první', () => {
    const { runtime, first, second } = january();
    expect(runtime.closedTrades).toHaveLength(1);
    expect(runtime.closedTrades[0]).toMatchObject({ positionId: second.id, quantity: 44, entryPrice: 25580.75, exitPrice: 25576.25, reason: 'stop-loss', riskAmount: 396 });
    expect(runtime.positions).toHaveLength(1);
    expect(runtime.positions[0]).toMatchObject({ positionId: first.id, quantity: 16, averagePrice: 25567, stopLoss: 25554.75, takeProfit: 25600 });
    const done = step(runtime, bar(3, 25573, 25601, 25572, 25600));
    expect(done.closedTrades[1]).toMatchObject({ positionId: first.id, quantity: 16, exitPrice: 25600, reason: 'take-profit', grossPnl: 1056 });
    expect(done.balance - 50_000).toBeCloseTo(done.closedTrades.reduce((sum, trade) => sum + trade.pnl, 0));
    expect(buildBacktestPositionEvidence([{ id: 'r', accountId: 'a', runtimeState: runtime }])).toEqual([
      expect.objectContaining({ positionId: second.id, closed: true }),
    ]);
  });

  it('posun SL a čáry v grafu patří jen svému vstupu', () => {
    let runtime = market(createBacktestRuntime(50_000), { quantity: 2, stopLoss: 90, takeProfit: 120 }, bar(0, 100, 100, 100, 100));
    runtime = market(runtime, { quantity: 1, stopLoss: 98, takeProfit: 115 }, bar(1, 104, 104, 104, 104));
    const [first, second] = runtime.positions;
    runtime = updatePositionBracket(runtime, 'MNQ', 104, 115, TIME + 60, undefined, second.positionId);
    expect(runtime.positions.map(position => [position.stopLoss, position.takeProfit])).toEqual([[90, 120], [104, 115]]);
    const lines = runtime.positions.flatMap(position => positionChartLines(position, 104));
    expect(new Set(lines.map(line => line.id)).size).toBe(6);
    expect(new Set(lines.map(line => line.ownerId))).toEqual(new Set([first.positionId, second.positionId]));
    expect(backtestPositionSummary(runtime.positions, 107)).toMatchObject({
      quantity: 3, openPnl: 34, stop: null, target: null, protection: '2 vstupy, každý svůj SL/TP',
    });
    runtime = step(runtime, bar(2, 104.5, 105, 103, 104));
    expect(runtime.closedTrades.map(trade => trade.positionId)).toEqual([second.positionId]);
    expect(tradeManagementStats(runtime.orderEvents ?? [], runtime.closedTrades[0])).toMatchObject({ stopMoves: 1, partialExits: 0, movedToBreakeven: true });
  });

  it('zavřít jde jeden určený vstup, jinak se zavírá od nejstaršího', () => {
    let runtime = market(createBacktestRuntime(50_000), { quantity: 2 }, bar(0, 100, 100, 100, 100));
    runtime = market(runtime, { quantity: 3 }, bar(1, 102, 102, 102, 102));
    const [first, second] = runtime.positions.map(position => String(position.positionId));
    const only = market(runtime, { side: 'sell', quantity: 9, reduceOnly: true, closePositionId: second }, bar(2, 105, 105, 105, 105));
    expect(only.positions.map(position => position.positionId)).toEqual([first]);
    expect(only.closedTrades.map(trade => [trade.positionId, trade.quantity])).toEqual([[second, 3]]);
    const oldest = market(runtime, { side: 'sell', quantity: 3, reduceOnly: true }, bar(2, 105, 105, 105, 105));
    expect(oldest.closedTrades.map(trade => [trade.positionId, trade.quantity, trade.grossPnl])).toEqual([[first, 2, 20], [second, 1, 6]]);
    expect(oldest.positions.map(position => [position.positionId, position.quantity])).toEqual([[second, 2]]);
    expect(oldest.fills.filter(fill => fill.closedPositionId).map(fill => fill.quantity)).toEqual([2, 1]);
    // První vstup zavřel celý, druhý jen z části, i když to byl jediný příkaz.
    expect(oldest.closedTrades.map(trade => tradeManagementStats(oldest.orderEvents ?? [], trade).partialExits)).toEqual([0, 1]);
  });

  it('opačný příkaz zavře všechny vstupy a zbytkem otočí', () => {
    let runtime = market(createBacktestRuntime(50_000), { quantity: 2 }, bar(0, 100, 100, 100, 100));
    runtime = market(runtime, { quantity: 1 }, bar(1, 102, 102, 102, 102));
    runtime = market(runtime, { side: 'sell', quantity: 5 }, bar(2, 103, 103, 103, 103));
    const reversal = runtime.orders.at(-1)!;
    const plan = { id: 'box', orderId: reversal.id, instrument: 'MNQ', tool: 'short-position', startTime: 0, initialEndTime: 0, entryPrice: 103, targetPrice: 99, stopPrice: 105, style: {} } as unknown as BacktestManagedPositionPlan;
    expect(managedPositionBoxes({ ...runtime, managedPositionPlans: [plan] })).toEqual([expect.objectContaining({ state: 'active', startTime: TIME + 120 })]);
    expect(runtime.closedTrades.map(trade => trade.quantity)).toEqual([2, 1]);
    expect(runtime.positions).toHaveLength(1);
    expect(runtime.positions[0]).toMatchObject({ side: 'short', quantity: 2, averagePrice: 103 });
    expect(runtime.commissions).toBeCloseTo(0.37 * 8);
    expect(runtime.balance - 50_000).toBeCloseTo(runtime.closedTrades.reduce((sum, trade) => sum + trade.pnl, 0) - runtime.positions[0].entryCommission);
  });

  it('konec session zavře každý vstup zvlášť', () => {
    const config = { ...DEFAULT_BACKTEST_CONFIG, flatTimeZone: 'UTC', flatByMinute: 9 * 60 + 5 };
    let runtime = market(createBacktestRuntime(50_000), {}, bar(0, 100, 100, 100, 100));
    runtime = market(runtime, {}, bar(1, 102, 102, 102, 102));
    runtime = processBacktestCandle(runtime, 'r', 'MNQ', bar(5, 101, 110, 90, 100), config);
    expect(runtime.positions).toHaveLength(0);
    expect(runtime.closedTrades.map(trade => [trade.entryPrice, trade.exitPrice, trade.reason])).toEqual([[100, 101, 'session-close'], [102, 101, 'session-close']]);
  });
});

describe('vstupy se navzájem neovlivňují', () => {
  const random = (seed: number) => () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
  const tick = (value: number) => Math.round(value * 4) / 4;

  it('víc vstupů naráz dopadne přesně jako každý sám', () => {
    let overlapping = 0;
    for (let seed = 1; seed <= 150; seed += 1) {
      const next = random(seed), side = seed % 2 ? 'buy' as const : 'sell' as const, sign = side === 'buy' ? 1 : -1;
      let price = 100;
      const candles = Array.from({ length: 60 }, (_, index) => {
        const open = price, close = tick(open + (next() - 0.5) * 6);
        price = close;
        return bar(index + 1, open, tick(Math.max(open, close) + next() * 3), tick(Math.min(open, close) - next() * 3), close);
      });
      const orders = Array.from({ length: 4 }, () => {
        const entry = tick(100 + (next() - 0.5) * 12);
        return order({ side, type: (entry - 100) * sign < 0 ? 'limit' : 'stop', limitPrice: entry, stopPrice: entry, quantity: 1 + Math.floor(next() * 5),
          stopLoss: entry - sign * tick(1 + next() * 6), takeProfit: entry + sign * tick(1 + next() * 10) });
      });
      const together = candles.reduce((state, candle) => {
        const after = step(state, candle);
        overlapping += Number(after.positions.length > 1);
        return after;
      }, orders.reduce(add, createBacktestRuntime(50_000)));
      const pick = (state: BacktestRuntimeState, id: string) => state.closedTrades.filter(trade => trade.positionId === id)
        .map(trade => [trade.quantity, trade.entryPrice, trade.exitPrice, trade.entryTime, trade.exitTime, trade.pnl, trade.mfePoints, trade.maePoints, trade.riskAmount]);
      for (const item of orders) expect(pick(together, item.id), `seed ${seed}`).toEqual(pick(step(add(createBacktestRuntime(50_000), item), ...candles), item.id));
      expect(together.balance - 50_000).toBeCloseTo(together.closedTrades.reduce((sum, trade) => sum + trade.pnl, 0)
        - together.positions.reduce((sum, position) => sum + position.entryCommission, 0));
    }
    expect(overlapping).toBeGreaterThan(200);
  });
});
