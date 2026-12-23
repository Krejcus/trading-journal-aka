// Nový mentor v opravdovém replayi nad vzorovým dnem. `?at=8:55&theme=light&tf=1m`
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import BacktestWorkspace from '../../components/BacktestWorkspace';
import { createBacktestRuntime } from '../../services/backtestEngine';
import { DEFAULT_BACKTEST_CONFIG, type BacktestRun } from '../../services/backtestTypes';
import { buildChartWorkspaceLayout } from '../../services/chartWorkspaceLayouts';
import { setMentorArrow, setNewMentor } from '../../services/mentorLook';
import { setReplayFullLook } from '../../services/replayFullLook';
import { setGlassMode } from '../../components/at-glass/glassMode';
import '../../index.css';

const query = new URLSearchParams(location.search), dark = query.get('theme') !== 'light';
document.documentElement.classList.toggle('light-theme', !dark);
document.documentElement.classList.toggle('dark', dark);
const [hour, minute] = (query.get('at') ?? '8:55').split(':').map(Number);
const cursor = Date.UTC(2025, 10, 12, hour - 1, minute) / 1000, id = crypto.randomUUID(); // nový replay při každém otevření, jinak by mentor události bral jako viděné
if (!query.has('old')) { setGlassMode(true); setReplayFullLook(true); setNewMentor(true); if (query.has('arrow')) setMentorArrow(query.get('arrow') === '1'); }

const tree = buildChartWorkspaceLayout({ id: '1', component: 'alphatrade-chart', panelIdPrefix: 'alphatrade-chart-', panelTitle: n => `Graf ${n}`,
  configs: [{ root: 'MNQ', timeframe: query.get('tf') ?? '1m', showFvg: false, showLevels: false, showStructure: false }],
  global: { tabEnableClose: true, tabEnableRename: false, splitterSize: 2, tabSetMinWidth: 180, tabSetMinHeight: 140 } });
const makeRun = (): BacktestRun => ({
  id, accountId: 'qa', name: 'Vzorový den', status: 'paused', initialCapital: 50_000, baseCurrency: 'USD',
  startAt: Date.UTC(2025, 10, 11, 23) , endAt: Date.UTC(2025, 10, 12, 21), executionSymbol: 'MNQ', replayInterval: '1m', cursorAt: cursor * 1000,
  config: { ...DEFAULT_BACKTEST_CONFIG, instruments: ['MNQ'] },
  workspaceState: { layoutId: '1', layout: { version: 1, id, name: 'Mentor', panels: {}, tree } },
  runtimeState: { ...createBacktestRuntime(50_000), maxRevealedTime: cursor, replay: { phase: 'active', cursorTime: cursor, startTime: cursor, playing: false, speed: 5, stepMinutes: 1 } },
  revision: 0, schemaVersion: 1, createdAt: Date.now(), updatedAt: Date.now(), lastOpenedAt: Date.now(),
});
function Harness() {
  const [run, setRun] = useState(makeRun);
  const [open, setOpen] = useState(true);
  return open ? <BacktestWorkspace run={run} isDark={dark} onClose={next => { setRun(next); setOpen(false); }} journalTrades={[]} onTradeClosed={async () => {}} />
    : <button onClick={() => setOpen(true)}>Otevřít replay</button>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
