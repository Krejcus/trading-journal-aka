/**
 * SIMULACE živého grafu se Strážcem session. Žádné spojení na brokera ani
 * službu Rithmic: svíčky i obchody jsou vymyšlené a nic se neodesílá.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createChart, CandlestickSeries, createSeriesMarkers, type IChartApi, type ISeriesApi, type UTCTimestamp, type IPriceLine } from 'lightweight-charts';
import '../../index.css';
import SessionGuardHud from '../../components/insights/SessionGuardHud';
import { buildDemoTrades, DEMO_ACCOUNT } from './mockJournal';
import type { Trade } from '../../types';

interface Bar { time: UTCTimestamp; open: number; high: number; low: number; close: number }

function rng(seed: number) { let s = seed; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

const START = Date.UTC(2026, 11, 11, 14, 30) / 1000;
/** Scénář: vstup → SL, rychlý návrat → SL (Strážce zčervená), pak nic. */
const SCRIPT = [
  { bar: 18, dir: 'Long' as const, stop: 14, exitBar: 26, win: false },
  { bar: 29, dir: 'Short' as const, stop: 12, exitBar: 33, win: false },
];

function genBars(n: number): Bar[] {
  const r = rng(11);
  const bars: Bar[] = [];
  let p = 21480;
  for (let i = 0; i < n; i++) {
    const drift = i >= 18 && i < 26 ? -2.2 : i >= 29 && i < 33 ? 2.6 : (r() - 0.5) * 2;
    const open = p;
    const close = open + drift * 2 + (r() - 0.5) * 9;
    const high = Math.max(open, close) + r() * 6;
    const low = Math.min(open, close) - r() * 6;
    bars.push({ time: (START + i * 60) as UTCTimestamp, open, high, low, close });
    p = close;
  }
  return bars;
}

function App() {
  const history = useMemo(() => buildDemoTrades(7), []);
  const bars = useMemo(() => genBars(60), []);
  const [step, setStep] = useState(12);
  const [today, setToday] = useState<Trade[]>([]);
  const [position, setPosition] = useState<{ dir: 'Long' | 'Short'; entry: number; stop: number } | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const linesRef = useRef<IPriceLine[]>([]);
  const markersRef = useRef<ReturnType<typeof createSeriesMarkers> | null>(null);

  useEffect(() => {
    const chart = createChart(host.current!, {
      layout: { background: { color: 'transparent' }, textColor: '#64748b', fontFamily: 'Inter, sans-serif' },
      grid: { vertLines: { color: 'rgba(255,255,255,0.03)' }, horzLines: { color: 'rgba(255,255,255,0.03)' } },
      rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false, timeVisible: true, rightOffset: 6, barSpacing: 18 },
      autoSize: true,
    });
    const series = chart.addSeries(CandlestickSeries, { upColor: '#10b981', downColor: '#f43f5e', borderVisible: false, wickUpColor: '#10b981', wickDownColor: '#f43f5e' });
    chartRef.current = chart; seriesRef.current = series;
    markersRef.current = createSeriesMarkers(series, []);
    return () => chart.remove();
  }, []);

  useEffect(() => {
    const t = setInterval(() => setStep(s => (s < bars.length ? s + 1 : s)), Number(new URLSearchParams(location.search).get('speed') ?? 650));
    return () => clearInterval(t);
  }, [bars.length]);

  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    series.setData(bars.slice(0, step));
    chartRef.current?.timeScale().scrollToRealTime();
    const markers: Parameters<NonNullable<typeof markersRef.current>['setMarkers']>[0] = [];
    const trades: Trade[] = [];
    let open: typeof position = null;
    for (const [k, s] of SCRIPT.entries()) {
      if (step > s.bar) {
        const entry = bars[s.bar].open;
        const stop = s.dir === 'Long' ? entry - s.stop : entry + s.stop;
        markers.push({ time: bars[s.bar].time, position: s.dir === 'Long' ? 'belowBar' : 'aboveBar', color: '#38bdf8', shape: s.dir === 'Long' ? 'arrowUp' : 'arrowDown', text: `${s.dir === 'Long' ? 'BUY' : 'SELL'} 4` });
        if (step > s.exitBar) {
          const pnl = -s.stop * 2 * 4 - 4;
          markers.push({ time: bars[s.exitBar].time, position: 'inBar', color: '#f43f5e', shape: 'circle', text: `SL −$${Math.abs(pnl)}` });
          const at = (START + s.bar * 60) * 1000;
          trades.push({ id: `sim-${k}`, accountId: DEMO_ACCOUNT.id, instrument: 'MNQ', signal: 'Simulace', pnl, runUp: 0, drawdown: 0, date: '2026-12-11', direction: s.dir, timestamp: at, entryTime: at, duration: '', durationMinutes: s.exitBar - s.bar, positionSize: 4, riskAmount: s.stop * 2 * 4 } as Trade);
        } else open = { dir: s.dir, entry, stop };
      }
    }
    markersRef.current?.setMarkers(markers);
    setToday(prev => (prev.length === trades.length ? prev : trades));
    setPosition(prev => (prev?.entry === open?.entry ? prev : open));
  }, [step, bars]);

  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    linesRef.current.forEach(l => series.removePriceLine(l));
    linesRef.current = [];
    if (position) {
      linesRef.current.push(series.createPriceLine({ price: position.entry, color: '#38bdf8', lineWidth: 1, lineStyle: 2, title: `${position.dir} 4 MNQ` }));
      linesRef.current.push(series.createPriceLine({ price: position.stop, color: '#f43f5e', lineWidth: 1, lineStyle: 0, title: 'SL' }));
    }
  }, [position]);

  const last = bars[Math.max(0, step - 1)];
  return (
    <div className="h-screen w-screen bg-[#05070c] text-slate-100 flex flex-col p-4 gap-3">
      <div className="flex items-center gap-3">
        <span className="text-[15px] font-black">MNQ · 1m</span>
        <span className="tabular-nums text-[14px] font-bold">{last.close.toFixed(2)}</span>
        <span className="ml-2 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-[10.5px] font-black tracking-wider text-amber-300">SIMULACE · ukázková data · nic se neodesílá</span>
      </div>
      <div className="relative flex-1 rounded-[24px] border border-white/[0.06] bg-[#080b12] overflow-hidden">
        <div ref={host} className="absolute inset-0" />
        <div className="absolute top-4 left-4 w-[320px] z-10">
          <SessionGuardHud todayTrades={today} historyTrades={history} limits={{ dailyLoss: 200 }} />
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
