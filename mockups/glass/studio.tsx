// Ukázka skleněného studia bez přihlášení: náhodná, ale stálá data (žádné skutečné obchody).
import '../../index.css';
import React from 'react';
import { createRoot } from 'react-dom/client';
import GlassStudio from '../../components/glass/GlassStudio';
import type { Trade } from '../../types';

const light = new URLSearchParams(location.search).get('theme') === 'light';
if (light) document.documentElement.classList.add('light-theme');
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const trades: Trade[] = [];
const now = Date.now();
for (let d = 120; d >= 0; d--) {
  const day = new Date(now - d * 86400000);
  if (day.getDay() === 0 || day.getDay() === 6) continue;
  const n = Math.floor(rnd() * 3);
  for (let i = 0; i < n; i++) {
    const win = rnd() < 0.56;
    const risk = 200;
    const pnl = Math.round(win ? risk * (0.8 + rnd() * 1.6) : -risk * (0.5 + rnd() * 0.5));
    const ts = day.setHours(15 + i, Math.floor(rnd() * 59));
    trades.push({ id: `${d}-${i}`, accountId: 'a', signal: ['Sweep', 'ORB', 'Pullback'][Math.floor(rnd() * 3)], pnl, riskAmount: risk, runUp: 0, drawdown: 0, date: new Date(ts).toISOString(), direction: rnd() < 0.6 ? 'Long' : 'Short', timestamp: ts, duration: `${Math.floor(rnd() * 40) + 3} min`, durationMinutes: 10, instrument: 'MNQ' } as Trade);
  }
}
createRoot(document.getElementById('root')!).render(<GlassStudio trades={trades} userName="Filip" light={light} onExit={() => {}} />);
