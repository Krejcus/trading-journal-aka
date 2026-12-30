// Nový mentor v opravdovém replayi nad vzorovým dnem. `?at=8:55&theme=light&tf=1m`
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import BacktestWorkspace from '../../components/BacktestWorkspace';
import { createBacktestRuntime } from '../../services/backtestEngine';
import { DEFAULT_BACKTEST_CONFIG, type BacktestRun } from '../../services/backtestTypes';
import { buildChartWorkspaceLayout } from '../../services/chartWorkspaceLayouts';
import { withTradeChat } from '../../services/mentorTradeNotes';
import type { MentorRecord } from '../../services/mentorTraining';
import { setMentorArrow, setNewMentor } from '../../services/mentorLook';
import { saveMentorSteps, type MentorStep } from '../../services/mentorJournal';
import { getBacktestRunOwnerId } from '../../services/backtestRunService';
import { setReplayFullLook } from '../../services/replayFullLook';
import { setGlassMode } from '../../components/at-glass/glassMode';
import { generateDay } from '../../mockups/replay-glass/data';
import { query } from './mentorCloud';
import '../../index.css';

const dark = query.get('theme') !== 'light';
document.documentElement.classList.toggle('light-theme', !dark);
document.documentElement.classList.toggle('dark', dark);
const [hour, minute] = (query.get('at') ?? '8:55').split(':').map(Number);
const cursor = Date.UTC(2025, 10, 12, hour - 1, minute) / 1000, id = crypto.randomUUID(); // nový replay při každém otevření, jinak by mentor události bral jako viděné
if (!query.has('old')) { setGlassMode(true); setReplayFullLook(true); setNewMentor(!query.has('off')); if (query.has('arrow')) setMentorArrow(query.get('arrow') === '1'); }

const tree = buildChartWorkspaceLayout({ id: '1', component: 'alphatrade-chart', panelIdPrefix: 'alphatrade-chart-', panelTitle: n => `Graf ${n}`,
  configs: [{ root: 'MNQ', timeframe: query.get('tf') ?? '1m', showFvg: query.has('lines'), showLevels: query.has('lines'), showStructure: query.has('lines') }],
  global: { tabEnableClose: true, tabEnableRename: false, splitterSize: 2, tabSetMinWidth: 180, tabSetMinHeight: 140 } });
/** `?trained=1`: vymyšlená historie, na které jde vyzkoušet tip, výsledky a oponování. */
const day = generateDay().bars.map(bar => ({ ...bar, time: bar.time - 3600 }));
/** Vymyšlený obchod na stejném dni o pár týdnů dřív. Výsledek vyjde ze svíček, ať miniatury sedí. */
const pastTrade = (i: number) => {
  const back = (30 - i) * 86_400, first = day.findIndex(bar => bar.time >= cursor + (10 + i * 9) * 60 * (i % 2 ? 1 : -0.3)), long = i % 3 !== 0, dir = long ? 1 : -1, entry = day[first].close, stop = entry - dir * 14, target = entry + dir * 26;
  const last = Math.min(day.length - 1, Math.max(first + 5, day.findIndex((bar, k) => k > first && (long ? bar.low <= stop || bar.high >= target : bar.high >= stop || bar.low <= target)))), bar = day[last], won = long ? bar.low > stop : bar.high < stop;
  return { id: `t${i}`, positionId: `o${i}`, instrument: 'MNQ', direction: long ? 'Long' : 'Short', quantity: 1, entryPrice: entry, exitPrice: won ? target : stop, initialStopLoss: stop, initialTakeProfit: target, entryTime: day[first].time - back, exitTime: bar.time - back, commission: 0, pnl: won ? 52 : -28, riskAmount: 28 } as unknown as BacktestRun['runtimeState']['closedTrades'][number];
};
const past = Array.from({ length: query.has('trained') ? 16 : 0 }, (_, i) => {
  const time = cursor - (30 - i) * 86_400, tags = i % 2 ? ['Likvidita'] : ['Likvidita', 'S trendem'], levels = ['Asie low', 'Asie high', 'PDL', 'PDH'].map(name => ({ name, price: 1 }));
  const watch = [{ id: 'asia-low', name: 'Asie low', price: 1, side: 'long' as const, tags, why: '', since: time, window: 'london' as const }];
  return { trade: pastTrade(i), records: [
    { id: `p${i}`, kind: 'prep', time, at: i + 1, day: `d${i}`, session: 'london', bias: 'long', watch, guess: [], market: { price: 1, pace: 1, levels, structure: { m1: null, m5: null, m15: null } } },
    { id: `e${i}`, kind: 'entry', time, at: i + 1, orderId: `o${i}`, side: 'long', level: 'Asie low', watch: 'asia-low', tags, plan: true, measure: { side: 'long', window: 'london', start: time, minute: 20, breaks: 1 + i % 2, bounce: 'band', fvg: 'edge', stop: i % 5 ? 1 : 4, risk: 10, rr: 2, target: 'band', loss: null, objection: null } },
    { id: `l${i}`, kind: 'level', time, at: i + 1, watch: 'asia-low', level: 'Asie low', side: 'long', tags, steps: i % 3 ? 5 : 0 },
  ] as MentorRecord[] };
});
/** `?stops=2`: dnešní longy, které skončily stopem kousek od teď. */
const stopped = Array.from({ length: Number(query.get('stops') ?? 0) }, (_, i) => {
  const time = cursor - (50 - i * 25) * 60, entry = day.findLast(bar => bar.time <= cursor)!.close + 4 - i * 6;
  return { id: `s${i}`, positionId: `s${i}`, instrument: 'MNQ', direction: 'Long', quantity: 1, entryPrice: entry, exitPrice: entry - 12, initialStopLoss: entry - 12, initialTakeProfit: entry + 30, entryTime: time, exitTime: time + 300, commission: 0, pnl: -24, riskAmount: 24 } as unknown as BacktestRun['runtimeState']['closedTrades'][number];
});
const makeRun = (): BacktestRun => ({
  id, accountId: 'qa', name: 'Vzorový den', status: 'paused', initialCapital: 50_000, baseCurrency: 'USD',
  startAt: Date.UTC(2025, 10, 11, 23) , endAt: Date.UTC(2025, 10, 12, 21), executionSymbol: 'MNQ', replayInterval: '1m', cursorAt: cursor * 1000,
  config: { ...DEFAULT_BACKTEST_CONFIG, instruments: ['MNQ'] },
  workspaceState: { layoutId: '1', layout: { version: 1, id, name: 'Mentor', panels: {}, tree } },
  runtimeState: { ...createBacktestRuntime(50_000), closedTrades: stopped, ...(query.has('rules') ? { mentor: [{ id: 'rule:qa', kind: 'rule', time: cursor - 86_400, at: 1, text: 'Vstupuju až po zlomu struktury s 1m FVG.' }] as MentorRecord[] } : {}), ...(past.length ? { mentor: past.flatMap(day => day.records), closedTrades: [...past.map(day => day.trade), ...stopped] } : {}), maxRevealedTime: cursor, replay: { phase: 'active', cursorTime: cursor, startTime: cursor, playing: false, speed: 5, stepMinutes: 1 } },
  revision: 0, schemaVersion: 1, createdAt: Date.now(), updatedAt: Date.now(), lastOpenedAt: Date.now(),
});
/** `?talk=1`: rozhovor už běží, ať jde posoudit vzhled chatu. Vymyšlený, stejně jako celý den. */
const TALK: [number, 'said' | 'astra', string][] = [
  [24, 'said', 'dobré ráno :) dneska koukám na Asie low'],
  [24, 'astra', 'Ráno 🙌 Beru, likvidita pod ním zůstala nedotčená. Počkal bych na sebrání a teprve potom na zlom nahoru 👀'],
  [16, 'said', 'přesně tak, na průraz nevstupuju'],
  [16, 'astra', 'Dobře, dokud minuta nezavře zpátky nad levelem, mlčím 🤐'],
  [7, 'said', 'tak a máme to sebraný :D'],
  [7, 'astra', 'Hezky 🔥 Teď mi chybí jen 1m FVG po zlomu. Limit bych dal na jeho hranu a SL těsně za swing.\nPrvní cíl vidím na +1. deviaci 🎯'],
];
const talkSteps = TALK.map(([before, kind, text], i): MentorStep => ({ id: `qa:${i}`, kind, text, time: cursor - before * 60, at: Date.now() - 60_000 * before + i }));
/** `?notes=1`: zavřený obchod v deníku s ručním popisem a zprávy kolem něj. Poznámka se vypíše dole. */
const noteTrade = { ...pastTrade(1), id: 'n1', positionId: 'n1', entryTime: cursor - 1_800, exitTime: cursor - 1_200 };
const noted = query.has('notes') ? {
  closedTrades: [noteTrade], orders: [{ id: 'n1', status: 'filled', createdAt: cursor - 1_860, updatedAt: cursor - 1_800 }], fills: [{ orderId: 'n1', positionId: 'n1', filledAt: cursor - 1_800 }],
  mentor: [{ id: 'chat', kind: 'chat', time: cursor - 2_000, at: 1, talk: [[-1_920, 'čekám odraz od VWAP a zlom'], [-1_500, 'posouvám stop na vstup'], [-1_200, 'zavřel jsem to moc brzo']].map(([time, text], i) => ({ id: `m${i}`, time: cursor + Number(time), at: i + 1, me: true, text })) }],
} as unknown as Partial<BacktestRun['runtimeState']> : {};
const journal = query.has('notes') ? [{ ...noteTrade, accountId: 'qa', notes: 'Můj ruční popis' }] as unknown as React.ComponentProps<typeof BacktestWorkspace>['journalTrades'] : [];
function Harness() {
  const [run, setRun] = useState(() => { const next = makeRun(); return { ...next, runtimeState: { ...next.runtimeState, ...noted } }; });
  const [open, setOpen] = useState(true);
  const [note, setNote] = useState('Můj ruční popis');
  return open ? <>{query.has('notes') && <pre data-testid="note" style={{ position: 'fixed', bottom: 0, left: 0, zIndex: 99999 }}>{note}</pre>}<BacktestWorkspace run={run} isDark={dark} onClose={next => { setRun(next); setOpen(false); }} journalTrades={journal} onTradeChat={async (_id, block, stamp) => setNote(old => withTradeChat(old, block, stamp) ?? old)} onTradeClosed={async () => {}} onTradesDiscarded={async () => {}} /></>
    : <button onClick={() => setOpen(true)}>Otevřít replay</button>;
}
void (query.has('talk') ? saveMentorSteps(getBacktestRunOwnerId(makeRun()), id, talkSteps).catch(() => {}) : Promise.resolve())
  .then(() => createRoot(document.getElementById('root')!).render(<Harness />));
