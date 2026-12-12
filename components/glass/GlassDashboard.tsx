// Skleněný dashboard (pokus z 12. 12. 2026): stejná kostra a stejné widgety jako
// současný dashboard (Net P&L, Trade win %, Profit factor, Day win %, DD prostor,
// Avg win/loss, Equity křivka, Kalendář), jen nově nakreslené v Liquid Glass.
// Čistě zobrazení ze stats, nic neukládá ani neposílá (INV-UI).
import React, { useMemo, useState } from 'react';
import type { TradeStats } from '../../types';
import { GlassCard } from '../liquid-glass/glass-card';
import { GlassCounter } from '../liquid-glass/glass-counter';
import { GlassTabs } from '../liquid-glass/glass-tabs';
import { GlassButton } from '../liquid-glass/glass-button';

const fmt = (v: number, digits = 0) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: digits, minimumFractionDigits: digits }).format(v);
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt(Math.abs(v))}`;
const tone = (v: number) => (v > 0 ? 'text-emerald-500 dark:text-emerald-300' : v < 0 ? 'text-rose-500 dark:text-rose-300' : '');
const MONTHS = ['Leden', 'Únor', 'Březen', 'Duben', 'Květen', 'Červen', 'Červenec', 'Srpen', 'Září', 'Říjen', 'Listopad', 'Prosinec'];

function Card({ className = '', children }: { className?: string; children: React.ReactNode }) {
  return <GlassCard className={`rounded-[26px] p-5 ${className}`}>{children}</GlassCard>;
}
function Title({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="text-[12px] font-semibold uppercase tracking-[0.08em] opacity-55">{children}</div>
      {right}
    </div>
  );
}

function Arc({ value, a, b }: { value: number; a: number; b: number }) {
  // Půlkruh: zelená = výhry, červená = prohry.
  const r = 34, c = Math.PI * r, win = Math.max(0, Math.min(1, value));
  return (
    <div className="flex flex-col items-center">
      <svg viewBox="0 0 88 50" className="h-[52px] w-[92px]">
        <path d="M10 44 A34 34 0 0 1 78 44" fill="none" stroke="#fb7185" strokeWidth="9" strokeLinecap="round" />
        <path d="M10 44 A34 34 0 0 1 78 44" fill="none" stroke="#34d399" strokeWidth="9" strokeLinecap="round" strokeDasharray={`${c * win} ${c}`} style={{ transition: 'stroke-dasharray .9s cubic-bezier(.2,.8,.2,1)' }} />
      </svg>
      <div className="mt-1 flex gap-4 text-[12px] font-semibold tabular-nums"><span className="text-emerald-500 dark:text-emerald-300">{a}</span><span className="text-rose-500 dark:text-rose-300">{b}</span></div>
    </div>
  );
}

function Ring({ value, label }: { value: number; label: string }) {
  const r = 30, c = 2 * Math.PI * r;
  return (
    <div className="relative grid size-[78px] place-items-center">
      <svg viewBox="0 0 80 80" className="absolute inset-0 -rotate-90">
        <circle cx="40" cy="40" r={r} fill="none" stroke="#fb7185" strokeWidth="8" />
        <circle cx="40" cy="40" r={r} fill="none" stroke="#34d399" strokeWidth="8" strokeLinecap="round" strokeDasharray={`${c * value} ${c}`} style={{ transition: 'stroke-dasharray .9s cubic-bezier(.2,.8,.2,1)' }} />
      </svg>
      <span className="text-[15px] font-semibold tabular-nums">{label}</span>
    </div>
  );
}

function Kpis({ stats }: { stats: TradeStats }) {
  const pf = Number.isFinite(stats.profitFactor) ? stats.profitFactor : 0;
  const ratio = stats.avgLoss ? Math.abs(stats.avgWin / stats.avgLoss) : 0;
  const winShare = stats.avgWin + Math.abs(stats.avgLoss) > 0 ? stats.avgWin / (stats.avgWin + Math.abs(stats.avgLoss)) : 0.5;
  return (
    <>
      <Card className="col-span-2 flex min-h-[170px] flex-col justify-between lg:col-span-2">
        <Title>Net P&amp;L</Title>
        <div className={`flex items-baseline text-[30px] font-semibold leading-none tracking-tight tabular-nums ${tone(stats.totalPnL)}`}>
          <span>{stats.totalPnL >= 0 ? '+' : '−'}</span>
          <GlassCounter value={Math.round(Math.abs(stats.totalPnL))} locales="en-US" format={{ style: 'currency', currency: 'USD', maximumFractionDigits: 0 }} />
        </div>
        <div className="text-[12px] opacity-55">{stats.totalTrades} obchodů</div>
      </Card>
      <Card className="flex min-h-[170px] flex-col items-center justify-between lg:col-span-2">
        <div className="self-stretch"><Title>Trade win %</Title></div>
        <div className="text-[26px] font-semibold tabular-nums">{stats.winRate.toFixed(1)} %</div>
        <Arc value={stats.winRate / 100} a={stats.winningTrades} b={stats.losingTrades} />
      </Card>
      <Card className="flex min-h-[170px] flex-col items-center justify-between lg:col-span-2">
        <div className="self-stretch"><Title>Profit factor</Title></div>
        <Ring value={pf / (pf + 1)} label={pf.toFixed(2)} />
        <div className="text-[12px] opacity-55">{fmt(stats.grossProfit)} / {fmt(Math.abs(stats.grossLoss))}</div>
      </Card>
      <Card className="flex min-h-[170px] flex-col items-center justify-between lg:col-span-2">
        <div className="self-stretch"><Title>Day win %</Title></div>
        <div className="text-[26px] font-semibold tabular-nums">{stats.dayWinRate.toFixed(1)} %</div>
        <Arc value={stats.dayWinRate / 100} a={stats.winningDays} b={stats.losingDays} />
      </Card>
      <Card className="flex min-h-[170px] flex-col justify-between lg:col-span-2">
        <Title>DD prostor</Title>
        <div className="text-[26px] font-semibold tabular-nums">—</div>
        <div className="text-[12px] opacity-55">Nastav drawdown u účtu</div>
      </Card>
      <Card className="flex min-h-[170px] flex-col justify-between lg:col-span-2">
        <Title>Avg win / loss</Title>
        <div className="text-center text-[30px] font-semibold tabular-nums">{ratio.toFixed(2)}</div>
        <div>
          <div className="flex h-2.5 overflow-hidden rounded-full">
            <div style={{ width: `${winShare * 100}%`, background: 'linear-gradient(90deg,#10b981,#6ee7b7)' }} />
            <div className="flex-1" style={{ background: 'linear-gradient(90deg,#fda4af,#f43f5e)' }} />
          </div>
          <div className="mt-1.5 flex justify-between text-[12px] font-semibold tabular-nums"><span className="text-emerald-500 dark:text-emerald-300">+{fmt(stats.avgWin)}</span><span className="text-rose-500 dark:text-rose-300">−{fmt(Math.abs(stats.avgLoss))}</span></div>
        </div>
      </Card>
    </>
  );
}

type Range = '1m' | '3m' | 'all';
function Equity({ stats }: { stats: TradeStats }) {
  const [range, setRange] = useState<Range>('all');
  const pts = useMemo(() => {
    const all = stats.equityCurve;
    if (range === 'all' || all.length === 0) return all;
    const last = new Date(all[all.length - 1].date).getTime();
    const from = last - (range === '1m' ? 31 : 92) * 864e5;
    return all.filter(p => new Date(p.date).getTime() >= from);
  }, [stats.equityCurve, range]);
  const w = 640, h = 250;
  const vals = pts.map(p => p.equity);
  const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
  const xy = pts.map((p, i) => [(i / Math.max(1, pts.length - 1)) * w, 14 + (1 - (p.equity - min) / span) * (h - 28)] as const);
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const change = vals.length ? vals[vals.length - 1] - vals[0] : 0;
  const ticks = [max, min + span / 2, min];
  return (
    <Card className="col-span-2 flex flex-col gap-4 lg:col-span-6">
      <Title right={<GlassTabs aria-label="Období" size="sm" value={range} onValueChange={v => setRange(v as Range)} options={[{ value: '1m', label: '1M' }, { value: '3m', label: '3M' }, { value: 'all', label: 'Vše' }]} />}>Equity křivka</Title>
      <div className="flex items-baseline gap-3">
        <div className="text-[28px] font-semibold tabular-nums">{fmt(vals[vals.length - 1] ?? 0)}</div>
        <div className={`text-sm font-semibold ${tone(change)}`}>{signed(change)}</div>
      </div>
      <div className="relative">
        <div className="pointer-events-none absolute inset-y-0 left-0 flex flex-col justify-between py-2 text-[11px] tabular-nums opacity-40">{ticks.map((t, i) => <span key={i}>{fmt(t / 1000, 0).replace('$', '$')}k</span>)}</div>
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="ml-10 h-[250px] w-[calc(100%-2.5rem)] overflow-visible">
          <defs>
            <linearGradient id="gd-eq" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#34d399" stopOpacity=".45" /><stop offset="1" stopColor="#34d399" stopOpacity="0" /></linearGradient>
            <filter id="gd-glow"><feGaussianBlur stdDeviation="4" /></filter>
          </defs>
          {[0.25, 0.5, 0.75].map(f => <line key={f} x1="0" x2={w} y1={h * f} y2={h * f} stroke="currentColor" strokeOpacity=".08" vectorEffect="non-scaling-stroke" />)}
          {xy.length > 1 && <>
            <path d={`${line} L${w},${h} L0,${h} Z`} fill="url(#gd-eq)" />
            <path d={line} fill="none" stroke="#34d399" strokeWidth="6" strokeOpacity=".35" filter="url(#gd-glow)" vectorEffect="non-scaling-stroke" />
            <path d={line} fill="none" stroke="#34d399" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </>}
        </svg>
      </div>
    </Card>
  );
}

function Calendar({ stats }: { stats: TradeStats }) {
  const last = stats.calendarData.length ? new Date(stats.calendarData[stats.calendarData.length - 1].date) : new Date();
  const [cursor, setCursor] = useState(() => new Date(last.getFullYear(), last.getMonth(), 1));
  const byDay = useMemo(() => new Map(stats.calendarData.map(d => [d.date.slice(0, 10), d])), [stats.calendarData]);
  const y = cursor.getFullYear(), m = cursor.getMonth();
  const lead = (new Date(y, m, 1).getDay() + 6) % 7;
  const days = new Date(y, m + 1, 0).getDate();
  const key = (d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const weeks: (number | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  const monthPnl = Array.from({ length: days }, (_, i) => byDay.get(key(i + 1))?.pnl ?? 0).reduce((a, b) => a + b, 0);
  const maxAbs = Math.max(1, ...stats.calendarData.map(d => Math.abs(d.pnl)));
  return (
    <Card className="col-span-2 flex flex-col gap-4 lg:col-span-6">
      <Title right={<span className={`rounded-full bg-current/[0.06] px-3 py-1 text-sm font-semibold tabular-nums ${tone(monthPnl)}`}>{signed(monthPnl)}</span>}>Obchodní kalendář</Title>
      <div className="flex items-center gap-2">
        <GlassButton size="sm" aria-label="Předchozí měsíc" onClick={() => setCursor(new Date(y, m - 1, 1))}>‹</GlassButton>
        <div className="min-w-[150px] text-center text-lg font-semibold">{MONTHS[m]} {y}</div>
        <GlassButton size="sm" aria-label="Další měsíc" onClick={() => setCursor(new Date(y, m + 1, 1))}>›</GlassButton>
      </div>
      <div className="grid grid-cols-6 gap-1.5 text-center text-[11px] font-semibold opacity-45">
        {['Po', 'Út', 'St', 'Čt', 'Pá', 'Týden'].map(d => <div key={d}>{d}</div>)}
      </div>
      <div className="flex flex-col gap-1.5">
        {weeks.map((wk, wi) => {
          const weekPnl = wk.slice(0, 5).reduce<number>((s, d) => s + (d ? byDay.get(key(d))?.pnl ?? 0 : 0), 0);
          return (
            <div key={wi} className="grid grid-cols-6 gap-1.5">
              {wk.slice(0, 5).map((d, di) => {
                const v = d ? byDay.get(key(d)) : undefined;
                const a = v ? 0.35 + 0.55 * Math.min(1, Math.abs(v.pnl) / maxAbs) : 0;
                return (
                  <div key={di} className={`flex h-[54px] flex-col justify-between rounded-2xl p-1.5 text-right ${d ? '' : 'opacity-0'} ${v ? '' : 'bg-current/[0.04]'}`}
                    style={v ? { background: v.pnl >= 0 ? `rgba(16,185,129,${a})` : `rgba(244,63,94,${a})` } : undefined}>
                    <span className="text-[10px] tabular-nums opacity-60">{d}</span>
                    {v && <span className="text-center text-[12px] font-semibold tabular-nums text-white">{signed(v.pnl)}</span>}
                  </div>
                );
              })}
              <div className="flex h-[54px] flex-col items-center justify-center rounded-2xl bg-current/[0.06]">
                <span className="text-[10px] opacity-50">T{wi + 1}</span>
                <span className={`text-[12px] font-semibold tabular-nums ${tone(weekPnl)}`}>{signed(weekPnl)}</span>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

export default function GlassDashboard({ stats }: { stats: TradeStats }) {
  return (
    <div className="grid grid-cols-2 gap-4 text-neutral-900 dark:text-white lg:grid-cols-12">
      <Kpis stats={stats} />
      <Equity stats={stats} />
      <Calendar stats={stats} />
    </div>
  );
}
