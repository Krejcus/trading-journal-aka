/**
 * Deterministická ukázková data pro náhled (mockupy, video). Nic se neukládá
 * a nikdy se nepoužijí v produkčním kódu — jen `mockups/`.
 */
import type { Account, Trade, DailyPrep, DailyReview } from '../../types';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export const DEMO_ACCOUNT: Account = {
  id: 'demo-acc-1', name: 'LUCID 50K #3', initialBalance: 50000, type: 'Funded', status: 'Active', currency: 'USD', createdAt: Date.UTC(2026, 8, 1), phase: 'Funded',
} as Account;

const SETUPS = ['FVG reakce', 'Sweep + MSS', 'Break & retest', 'VWAP reclaim', 'ORB'];
const EMO_GOOD = ['Klid', 'Sebevědomí', 'Trpělivost'];
const EMO_BAD = ['FOMO', 'Frustrace', 'Nuda', 'Strach'];
const MISTAKES = ['Pozdní vstup', 'Posunutý SL', 'Předčasný výstup', 'Mimo plán', 'Velká pozice'];

const pad = (n: number) => String(n).padStart(2, '0');

/** ~4 měsíce obchodů MNQ/MES, NY seance, se zabudovanými vzorci (revenge, overtrading, tilt). */
export function buildDemoTrades(seed = 7, endDate = new Date(Date.UTC(2026, 11, 10))): Trade[] {
  const r = rng(seed);
  const trades: Trade[] = [];
  let id = 1;
  const day = new Date(endDate.getTime() - 120 * 86400000);
  while (day <= endDate) {
    const dow = day.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      const tilt = r() < 0.09;
      const n = tilt ? 5 + Math.floor(r() * 3) : 1 + Math.floor(r() * 3.2);
      let minute = 14 * 60 + 30 + Math.floor(r() * 25); // 15:30 CET+ (UTC 14:30)
      let lossesInRow = 0;
      for (let k = 0; k < n; k++) {
        const instrument = r() < 0.75 ? 'MNQ' : 'MES';
        const pv = instrument === 'MNQ' ? 2 : 5;
        const contracts = (tilt && k > 1 ? 6 : 3) + Math.floor(r() * 2);
        const riskPts = instrument === 'MNQ' ? 18 + Math.floor(r() * 20) : 5 + Math.floor(r() * 6);
        const riskAmount = riskPts * pv * contracts;
        const setup = SETUPS[Math.floor(r() * SETUPS.length)];
        const goodSetup = setup === 'Sweep + MSS' || setup === 'FVG reakce';
        const hour = Math.floor(minute / 60);
        let pWin = goodSetup ? 0.55 : 0.42;
        if (hour >= 17) pWin -= 0.12; // odpoledne slabší
        if (tilt && k > 1) pWin -= 0.2;
        if (lossesInRow >= 2) pWin -= 0.1;
        const u = r();
        let rMult: number;
        if (u < pWin) rMult = 0.8 + r() * 2.2; else if (u < pWin + 0.07) rMult = 0; else rMult = -(0.6 + r() * 0.5) * (tilt && k > 1 ? 1.6 : 1);
        const pnl = Math.round(rMult * riskAmount - contracts * 1.04);
        const durationMinutes = Math.max(1, Math.round(rMult > 0 ? 6 + r() * 40 : 3 + r() * 22));
        const entry = (instrument === 'MNQ' ? 21000 : 6050) + Math.round((r() - 0.5) * 400);
        const direction: 'Long' | 'Short' = r() < 0.55 ? 'Long' : 'Short';
        const sign = direction === 'Long' ? 1 : -1;
        const pts = (pnl / (pv * contracts));
        const ts = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), Math.floor(minute / 60), minute % 60);
        const date = `${day.getUTCFullYear()}-${pad(day.getUTCMonth() + 1)}-${pad(day.getUTCDate())}`;
        const mfe = Math.max(pnl, 0) + Math.round(r() * riskAmount * (rMult > 0 ? 0.6 : 0.9));
        const mae = Math.min(pnl, 0) - Math.round(r() * riskAmount * 0.6);
        const offPlan = (tilt && k > 1) || r() < 0.08;
        trades.push({
          id: `demo-${id++}`, accountId: DEMO_ACCOUNT.id, instrument, symbol: instrument, signal: setup, pnl,
          riskAmount, runUp: mfe, drawdown: mae, mfeR: +(mfe / riskAmount).toFixed(2), maeR: +(mae / riskAmount).toFixed(2), date, time: `${pad(Math.floor(minute / 60) + 1)}:${pad(minute % 60)}`,
          direction, outcome: pnl > 20 ? 'Win' : pnl < -20 ? 'Loss' : 'BE', timestamp: ts + durationMinutes * 60000, entryTime: ts, entryDate: date, exitDate: date,
          duration: `${durationMinutes}m`, durationMinutes, entryPrice: entry, exitPrice: entry + sign * pts,
          stopLoss: entry - sign * riskPts, takeProfit: entry + sign * riskPts * 2, positionSize: contracts,
          emotions: [offPlan || lossesInRow >= 2 ? EMO_BAD[Math.floor(r() * EMO_BAD.length)] : EMO_GOOD[Math.floor(r() * EMO_GOOD.length)]],
          mistakes: offPlan ? [MISTAKES[Math.floor(r() * MISTAKES.length)]] : [],
          planAdherence: offPlan ? 'No' : r() < 0.15 ? 'Partial' : 'Yes', isValid: !offPlan, executionStatus: offPlan ? 'Invalid' : 'Valid',
          session: 'NY', setupType: goodSetup ? 'reaction' : 'break', notes: '',
        } as Trade);
        lossesInRow = pnl < 0 ? lossesInRow + 1 : 0;
        // po ztrátě občas rychlý návrat (revenge)
        minute += pnl < 0 && r() < 0.45 ? 1 + Math.floor(r() * 4) : 8 + Math.floor(r() * 45);
        minute += durationMinutes;
        if (minute > 20 * 60 + 30) break;
      }
    }
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return trades;
}

export function buildDemoPreps(trades: Trade[]): DailyPrep[] {
  const days = [...new Set(trades.map(t => t.date))];
  return days.filter((_, i) => i % 5 !== 3).map((date, i) => ({
    id: `prep-${date}`, date, bias: i % 2 ? 'bullish' : 'bearish', scenarios: { bullish: '', bearish: '' }, goals: ['Max 3 obchody', 'Jen A+ setupy'],
    checklist: { sleptWell: i % 4 !== 0, planReady: true, disciplineCommitted: true, newsChecked: i % 3 !== 0 }, mindsetState: 'focused', confidence: 60 + (i % 5) * 8, completed: true,
  } as DailyPrep));
}

export function buildDemoReviews(trades: Trade[]): DailyReview[] {
  const days = [...new Set(trades.map(t => t.date))];
  return days.filter((_, i) => i % 3 !== 1).map((date, i) => ({
    id: `rev-${date}`, date, rating: 2 + (i % 4), mainTakeaway: '', mistakes: [], lessons: '', completed: true,
  } as DailyReview));
}
