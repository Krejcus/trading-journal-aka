// Vymyšlené podklady pro ostatní widgety: nevzaté obchody, rituály, pravidla, seance, drawdown účtu a nález z Labu.
import type { LeakFinding } from '../../services/labAnalytics';
import type { AccountDrawdownSummary } from '../../services/propDrawdown';
import type { DailyPrep, DailyReview, IronRule, SessionConfig, Trade } from '../../types';
import { TRADES } from './data';

type Place = readonly [id: string, label: string, x: number, y: number, w: number, h: number];
export const restLayout: Place[] = [
  ['streak', 'Aktuální série', 0, 0, 3, 2], ['discipline_streak', 'Discipline streak', 3, 0, 2, 2], ['challenge_target', 'Challenge cíl', 5, 0, 2, 2], ['prop_drawdown_room', 'DD prostor', 7, 0, 3, 2], ['kpi_execution_rate', 'Execution %', 10, 0, 2, 2],
  ['hourly_edge', 'Hodinový výkon', 0, 2, 6, 4], ['daily_edge', 'Denní výkon', 6, 2, 6, 4],
  ['winners_losers', 'Výhry a prohry', 0, 6, 6, 4], ['session_performance', 'Výkon sessions', 6, 6, 6, 4],
  ['monthly_performance', 'Měsíční výkonnost', 0, 10, 12, 4],
  ['discipline', 'Rituály', 0, 14, 4, 6], ['daily_focus', 'Dnes hlídat', 4, 14, 4, 6], ['what_if', 'Co by kdyby', 8, 14, 4, 4], ['lab_top_leak', 'Největší leak', 8, 18, 4, 2],
];
export const backtestLayout: Place[] = [
  ['bt_avg_r', 'Avg R', 0, 0, 2, 2], ['bt_sample_size', 'Sample-size', 2, 0, 4, 2], ['bt_confluence_wr', 'WR dle confluencí', 0, 2, 6, 3], ['bt_monte_carlo', 'Monte Carlo', 6, 0, 6, 5],
];

const pad = (value: number) => String(value).padStart(2, '0');
const REASONS = ['Bál jsem se vstoupit', 'Pozdě u grafu', 'Zpráva za chvíli', 'Už jsem měl limit'];
export const missedTrades: Trade[] = TRADES.filter(t => !t.off && t.id % 6 === 0).map((t, i) => {
  const date = `2026-${pad(t.m + 1)}-${pad(t.d)}`, timestamp = new Date(`${date}T${pad(Math.floor(t.min / 60))}:${pad(t.min % 60)}:00`).getTime(), r = [1.8, -1, 2.4, -1, 1.2, -1, 2][i % 7];
  return { id: `missed-${t.id}`, accountId: 'demo', instrument: 'NQ', signal: t.setup, pnl: r * 220, riskAmount: 220, runUp: 0, drawdown: 0, date, timestamp, direction: 'Long', executionStatus: 'Missed', notes: '', missedReason: REASONS[(i * 5) % 7 % 4] } as unknown as Trade;
});

export const rules: IronRule[] = [
  { id: 'plan', label: 'Plán před otevřením', type: 'ritual', isActive: true }, { id: 'news', label: 'Zkontrolovat zprávy', type: 'ritual', isActive: true },
  { id: 'stop', label: 'Po dvou ztrátách končím', type: 'trading', isActive: true }, { id: 'setup', label: 'Jen obchody se setupem', type: 'trading', isActive: true },
  { id: 'exp', label: '⏱ [2 týdny] Držet do druhého levelu', type: 'trading', isActive: true },
  { id: 'list', label: '📋 Než vstoupím\n  ▢ Vím, kde je nejbližší level\n  ▢ Struktura se změnila\n  ▢ Stop je za swingem', type: 'ritual', isActive: true },
];
const days = Array.from({ length: 45 }, (_, i) => { const day = new Date(); day.setDate(day.getDate() - i); return day.toLocaleDateString('en-CA'); });
export const preps = days.filter((_, i) => i % 11 !== 8).map((date, i) => ({
  id: `prep-${date}`, date, completed: true, scenarios: { bullish: '', bearish: '' }, goals: [], mindsetState: '', confidence: 70,
  ritualCompletions: [{ ruleId: 'plan', status: i < 19 ? 'Pass' : 'Fail' }, { ruleId: 'news', status: i < 9 ? 'Pass' : 'Fail' }],
})) as unknown as DailyPrep[];
export const reviews = days.filter((_, i) => i % 11 !== 8 && i % 9 !== 7).map((date, i) => ({
  id: `review-${date}`, date, completed: true, mainTakeaway: '', mistakes: [], lessons: '', rating: 4,
  ruleAdherence: [{ ruleId: 'stop', status: i < 5 ? 'Pass' : 'Fail' }, { ruleId: 'setup', status: i < 3 ? 'Pass' : 'Fail' }],
})) as unknown as DailyReview[];

export const sessions: SessionConfig[] = [
  { id: 'london', name: 'Londýn', startTime: '09:00', endTime: '12:00', color: '#3b82f6' }, { id: 'open', name: 'New York open', startTime: '15:30', endTime: '16:30', color: '#f59e0b' }, { id: 'ny', name: 'New York', startTime: '16:30', endTime: '22:00', color: '#8b5cf6' },
];
export const drawdown = { accountId: 'demo', accountName: 'Funded 50K', currentBalance: 52130, currentFloor: 50500, remainingRoom: 1630, remainingPct: 81.5, locked: false, breached: false, history: [], config: {} } as unknown as AccountDrawdownSummary;
export const leak = {
  id: 'revenge', title: 'Vstup do 15 minut po ztrátě', category: 'behavior', score: 1, usdImpact: -4310, rImpact: -17.2, confidence: 'high', z: -2.4, trend: 'stable',
  statLine: '31 obchodů · WR 19 % vs. 47 % jinak', detail: '', n: 31, restN: 178, tradeIds: [],
} as unknown as LeakFinding;
