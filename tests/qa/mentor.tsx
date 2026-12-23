// Nový mentor v opravdovém replayi nad vzorovým dnem. `?at=8:55&theme=light&tf=1m`
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import BacktestWorkspace from '../../components/BacktestWorkspace';
import { createBacktestRuntime } from '../../services/backtestEngine';
import { DEFAULT_BACKTEST_CONFIG, type BacktestRun } from '../../services/backtestTypes';
import { buildChartWorkspaceLayout } from '../../services/chartWorkspaceLayouts';
import { setMentorArrow, setNewMentor, useMentorArrow } from '../../services/mentorLook';
import { setReplayFullLook } from '../../services/replayFullLook';
import { setGlassMode } from '../../components/at-glass/glassMode';
import '../../index.css';
import './mentorPick.css';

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
const FONTS: [string, string][] = [
  ['Teď', "600 16px/1 'Shantell Sans'"], ['Caveat', "700 22px/1 Caveat"], ['Kalam', "700 16px/1 Kalam"], ['Patrick Hand', "400 19px/1 'Patrick Hand'"], ['Jako appka', "600 14px/1 Inter, system-ui, sans-serif"],
];
/** Lišta jen v téhle zkušební stránce: výběr písma a podoby scénáře. */
function Pick() {
  const arrow = useMentorArrow(), [font, setFont] = useState(Number(query.get('font') ?? 0));
  document.documentElement.style.setProperty('--ink-font', FONTS[font][1]);
  return <div className="pick"><span>Písmo</span>{FONTS.map(([name, value], i) => <button key={name} aria-pressed={i === font} style={{ font: value }} onClick={() => setFont(i)}>{name}</button>)}
    <span>Scénář</span><button aria-pressed={!arrow} onClick={() => setMentorArrow(false)}>Svíčky</button><button aria-pressed={arrow} onClick={() => setMentorArrow(true)}>Šipka</button></div>;
}
function Harness() {
  const [run, setRun] = useState(makeRun);
  const [open, setOpen] = useState(true);
  return open ? <BacktestWorkspace run={run} isDark={dark} onClose={next => { setRun(next); setOpen(false); }} journalTrades={[]} onTradeClosed={async () => {}} />
    : <button onClick={() => setOpen(true)}>Otevřít replay</button>;
}
createRoot(document.getElementById('root')!).render(<><Harness />{!query.has('old') && <Pick />}</>);
