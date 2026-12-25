// Nový mentor v opravdovém replayi nad vzorovým dnem. `?at=8:55&theme=light&tf=1m`
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import BacktestWorkspace from '../../components/BacktestWorkspace';
import { createBacktestRuntime } from '../../services/backtestEngine';
import { DEFAULT_BACKTEST_CONFIG, type BacktestRun } from '../../services/backtestTypes';
import { buildChartWorkspaceLayout } from '../../services/chartWorkspaceLayouts';
import type { MentorRecord } from '../../services/mentorTraining';
import { setMentorArrow, setNewMentor } from '../../services/mentorLook';
import { setReplayFullLook } from '../../services/replayFullLook';
import { setGlassMode } from '../../components/at-glass/glassMode';
import '../../index.css';

const query = new URLSearchParams(location.search), dark = query.get('theme') !== 'light';
document.documentElement.classList.toggle('light-theme', !dark);
document.documentElement.classList.toggle('dark', dark);
const [hour, minute] = (query.get('at') ?? '8:55').split(':').map(Number);
const cursor = Date.UTC(2025, 10, 12, hour - 1, minute) / 1000, id = crypto.randomUUID(); // nový replay při každém otevření, jinak by mentor události bral jako viděné
if (!query.has('old')) { setGlassMode(true); setReplayFullLook(true); setNewMentor(!query.has('off')); if (query.has('arrow')) setMentorArrow(query.get('arrow') === '1'); }

const tree = buildChartWorkspaceLayout({ id: '1', component: 'alphatrade-chart', panelIdPrefix: 'alphatrade-chart-', panelTitle: n => `Graf ${n}`,
  configs: [{ root: 'MNQ', timeframe: query.get('tf') ?? '1m', showFvg: query.has('lines'), showLevels: query.has('lines'), showStructure: query.has('lines') }],
  global: { tabEnableClose: true, tabEnableRename: false, splitterSize: 2, tabSetMinWidth: 180, tabSetMinHeight: 140 } });
/** `?trained=1`: vymyšlená historie, na které jde vyzkoušet tip, výsledky a oponování. */
const past = Array.from({ length: query.has('trained') ? 16 : 0 }, (_, i) => {
  const time = cursor - (30 - i) * 86_400, tags = i % 2 ? ['Likvidita'] : ['Likvidita', 'S trendem'], levels = ['Asie low', 'Asie high', 'PDL', 'PDH'].map(name => ({ name, price: 1 }));
  const watch = [{ id: 'asia-low', name: 'Asie low', price: 1, side: 'long' as const, tags, why: '', since: time, window: 'london' as const }];
  return { trade: { id: `t${i}`, positionId: `o${i}`, instrument: 'MNQ', side: 'long', quantity: 1, entryPrice: 25_000, exitPrice: 25_000, entryTime: time, exitTime: time + 600, commission: 0, pnl: i % 4 ? -100 : 180, riskAmount: 100 } as unknown as BacktestRun['runtimeState']['closedTrades'][number], records: [
    { id: `p${i}`, kind: 'prep', time, at: i + 1, day: `d${i}`, session: 'london', bias: 'long', watch, guess: [], market: { price: 1, pace: 1, levels, structure: { m1: null, m5: null, m15: null } } },
    { id: `e${i}`, kind: 'entry', time, at: i + 1, orderId: `o${i}`, side: 'long', level: 'Asie low', watch: 'asia-low', tags, plan: true, measure: { side: 'long', window: 'london', start: time, minute: 20, breaks: 1 + i % 2, bounce: 'band', fvg: 'edge', stop: i % 5 ? 1 : 4, risk: 10, rr: 2, target: 'band', loss: null, objection: null } },
    { id: `l${i}`, kind: 'level', time, at: i + 1, watch: 'asia-low', level: 'Asie low', side: 'long', tags, steps: i % 3 ? 5 : 0 },
  ] as MentorRecord[] };
});
const makeRun = (): BacktestRun => ({
  id, accountId: 'qa', name: 'Vzorový den', status: 'paused', initialCapital: 50_000, baseCurrency: 'USD',
  startAt: Date.UTC(2025, 10, 11, 23) , endAt: Date.UTC(2025, 10, 12, 21), executionSymbol: 'MNQ', replayInterval: '1m', cursorAt: cursor * 1000,
  config: { ...DEFAULT_BACKTEST_CONFIG, instruments: ['MNQ'] },
  workspaceState: { layoutId: '1', layout: { version: 1, id, name: 'Mentor', panels: {}, tree } },
  runtimeState: { ...createBacktestRuntime(50_000), ...(past.length ? { mentor: past.flatMap(day => day.records), closedTrades: past.map(day => day.trade) } : {}), maxRevealedTime: cursor, replay: { phase: 'active', cursorTime: cursor, startTime: cursor, playing: false, speed: 5, stepMinutes: 1 } },
  revision: 0, schemaVersion: 1, createdAt: Date.now(), updatedAt: Date.now(), lastOpenedAt: Date.now(),
});
function Harness() {
  const [run, setRun] = useState(makeRun);
  const [open, setOpen] = useState(true);
  return open ? <BacktestWorkspace run={run} isDark={dark} onClose={next => { setRun(next); setOpen(false); }} journalTrades={[]} onTradeClosed={async () => {}} onTradesDiscarded={async () => {}} />
    : <button onClick={() => setOpen(true)}>Otevřít replay</button>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
