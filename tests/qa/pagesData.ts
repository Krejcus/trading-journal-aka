// Vzorová data pro QA stránku backtestu (nic se nestahuje ani neukládá).
import type { Account, Trade } from '../../types';
import { createBacktestRuntime } from '../../services/backtestEngine';
import { DEFAULT_BACKTEST_CONFIG, type BacktestRun } from '../../services/backtestTypes';

let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const setups = ['Deviace + FVG 5m', 'Deviace + FVG 15m', 'IFVG 1m', 'Sweep Asie'];
export const accounts: Account[] = [
  { id: 'bt-1', name: 'MNQ 2025 · deviace', type: 'Backtest', status: 'Active', initialBalance: 50000, createdAt: Date.parse('2026-12-01') },
  { id: 'bt-2', name: 'MNQ léto 2026 · IFVG', type: 'Backtest', status: 'Active', initialBalance: 50000, createdAt: Date.parse('2026-11-20') },
  { id: 'bt-3', name: 'NQ rychlý test', type: 'Backtest', status: 'Active', initialBalance: 100000, createdAt: Date.parse('2026-10-02') },
].map(a => ({ challengeCost: 0, totalWithdrawals: 0, totalGrossWithdrawals: 0, profitSplit: 100, profitTarget: 10, accumulatedChallengePnL: 0, currency: 'USD', propThreshold: 150, ...a })) as unknown as Account[];

export const trades: Trade[] = Array.from({ length: 160 }, (_, i) => {
  const acc = accounts[i % 3];
  const day = Date.parse('2025-01-06T00:00:00Z') + Math.floor(i * 1.9) * 86_400_000;
  const london = rnd() < 0.45;
  const hour = london ? 8 + Math.floor(rnd() * 2) : 14 + Math.floor(rnd() * 2);
  const ts = day + hour * 3_600_000 + Math.floor(rnd() * 60) * 60_000;
  const risk = 200;
  const pick = (list: string[], p: number) => list.filter(() => rnd() < p);
  const htf = [...pick(['15m CHoCH bullish', '15m BoS bearish', '5m CHoCH bullish', '5m BoS bearish'], 0.3), ...pick(['v 15m FVG', 'u PDL'], 0.35), rnd() < 0.5 ? 'nad Day Open' : 'pod Day Open'];
  const ltf = [...pick(['1m CHoCH bullish (2 bary zpět)', '1m BoS bearish', 'odraz od PDL', 'odraz od LON L', 'vstup ve FVG'], 0.35), rnd() < 0.5 ? 'nad VWAP' : 'pod VWAP', `VWAP ${rnd() < 0.5 ? '+' : '-'}${(rnd() * 2.5).toFixed(1)}σ`];
  const edge = (ltf.some(t => t.startsWith('odraz')) ? 0.12 : 0) + (htf.includes('v 15m FVG') ? 0.08 : 0) + (london ? 0.06 : -0.05);
  const win = rnd() < 0.40 + edge;
  const r = win ? 1.5 + rnd() * 1.5 : -1;
  const pnl = Math.round(r * risk);
  const entry = 20000 + Math.round(rnd() * 800) / 4;
  const dir = rnd() < 0.5 ? 'Long' : 'Short';
  const dur = 3 + Math.floor(rnd() * 50);
  return {
    id: `t-${i}`, accountId: String(acc.id), backtestRunId: `run-${i % 3}`, instrument: 'MNQ', signal: setups[i % 4], setupType: 'reaction',
    pnl, riskAmount: risk, runUp: Math.max(pnl, 0) + Math.round(rnd() * 150), drawdown: -Math.round(rnd() * (win ? 120 : 200)),
    date: new Date(ts).toISOString(), timestamp: ts + dur * 60_000, entryTime: ts, entryDate: new Date(ts).toISOString(),
    exitDate: new Date(ts + dur * 60_000).toISOString(), direction: dir, outcome: win ? 'Win' : 'Loss',
    duration: `${dur}m`, durationMinutes: dur, entryPrice: entry, exitPrice: entry + (dir === 'Long' ? 1 : -1) * r * 10,
    stopLoss: entry - (dir === 'Long' ? 10 : -10), positionSize: 2, session: london ? 'London' : 'New York',
    tags: rnd() < 0.3 ? ['A+'] : ['B'], mistakes: rnd() < 0.2 ? ['Vstup bez potvrzení'] : [], emotions: [],
    htfConfluence: htf, ltfConfluence: ltf, mfeR: win ? 2 + rnd() * 2 : rnd() * 0.8, maeR: -(rnd() * (win ? 0.7 : 1)),
    planAdherence: rnd() < 0.8 ? 'Yes' : 'Partial', exitReason: win ? 'tp' : 'sl',
  } as unknown as Trade;
});

const runFor = (i: number, name: string, status: BacktestRun['status'], cursorDays: number): BacktestRun => {
  const start = Date.parse('2025-01-02T00:00:00Z');
  const cursor = start + cursorDays * 86_400_000;
  const closed = trades.filter(t => t.backtestRunId === `run-${i}`).slice(0, 40);
  const runtime = createBacktestRuntime(50_000);
  return { id: `run-${i}`, accountId: String(accounts[i].id), name, status, initialCapital: 50_000, baseCurrency: 'USD', startAt: start,
    endAt: Date.parse('2025-12-20T21:00:00Z'), executionSymbol: 'MNQ', replayInterval: '1m', cursorAt: cursor,
    config: { ...DEFAULT_BACKTEST_CONFIG, timezone: 'Europe/Prague', strategy: 'Odraz od levelu' }, workspaceState: { layoutId: '2h' },
    runtimeState: { ...runtime, balance: 50_000 + closed.reduce((s, t) => s + t.pnl, 0), equity: 50_000 + closed.reduce((s, t) => s + t.pnl, 0),
      closedTrades: closed.map(t => ({ id: String(t.id), runId: `run-${i}`, instrument: 'MNQ', direction: t.direction, quantity: 2, entryPrice: t.entryPrice!, exitPrice: t.exitPrice!,
        entryTime: (t.entryTime as number) / 1000, exitTime: t.timestamp / 1000, grossPnl: t.pnl, commission: 1.48, pnl: t.pnl, reason: 'manual', riskAmount: 200,
        mfeAmount: t.runUp, maeAmount: -t.drawdown, mfePoints: t.runUp / 4, maePoints: -t.drawdown / 4 })) as never,
      replay: { phase: 'active', cursorTime: cursor / 1000, startTime: start / 1000, playing: false, speed: 1, stepMinutes: 1 } },
    revision: 3, schemaVersion: 1, createdAt: start, updatedAt: Date.now() - i * 86_400_000, lastOpenedAt: Date.now() - i * 86_400_000 } as BacktestRun;
};
export const runs: BacktestRun[] = [runFor(0, 'MNQ 2025 · deviace', 'paused', 120), runFor(1, 'MNQ léto 2026 · IFVG', 'paused', 40), runFor(2, 'NQ rychlý test', 'completed', 300)];

export const sessions = accounts.flatMap((a, i) => ['London', 'New York'].map((block, j) => ({
  id: `s-${i}-${j}`, accountId: String(a.id), date: new Date(Date.parse('2026-12-10') - i * 86_400_000).toISOString().slice(0, 10), block,
  bias: j ? 'Short' : 'Long', preNotes: 'PDL pod cenou, Asie high nad. Čekám deviaci PDL a návrat do 15m FVG.',
  postNotes: j ? 'Bez setupu, cena jen chopovala.' : 'Deviace PDL, 1m CHoCH, +2R. Podle plánu.',
})));
