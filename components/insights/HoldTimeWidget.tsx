/**
 * „Délka obchodu“ — drží trader ztráty déle než výhry a ve kterém časovém
 * koši vydělává / ztrácí (inspirace: TraderSync, Tradervue holding time).
 * Čistě zobrazovací; nic neřídí obchodování.
 */
import React, { useMemo } from 'react';
import { Hourglass, Lightbulb, AlertTriangle } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, Cell, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine } from 'recharts';
import type { Trade } from '../../types';
import { fmtHoldMinutes, holdTimeAnalysis, type HoldBucket } from '../../lib/holdTime';
import { Shell, fmtMoney } from './EdgeWidgets';
import { plural } from '../../lib/czPlural';
import { usePersistentChoice } from './usePersistentChoice';

type Theme = 'dark' | 'light' | 'oled';
type Metric = 'pnl' | 'r';
const METRICS: readonly Metric[] = ['pnl', 'r'];

const PROFIT = '#10b981';
const LOSS = '#f43f5e';
const fmtR = (v: number | null) => (v === null ? '–' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2).replace('.', ',')}R`);
const fmtPct = (v: number | null) => (v === null ? '–' : `${Math.round(v)} %`);
const bucketName = (b: HoldBucket) => (b.min === 0 || b.max === Infinity ? b.label : `${b.label} min`);

const CountTick: React.FC<{ x?: number; y?: number; payload?: { value: string }; counts: Record<string, number> }> = ({ x = 0, y = 0, payload, counts }) => (
  <g transform={`translate(${x},${y})`}>
    <text y={9} textAnchor="middle" fontSize={9} fill="var(--text-secondary)">{payload?.value}</text>
    <text y={20} textAnchor="middle" fontSize={9} fill="var(--text-secondary)">{counts[payload?.value ?? ''] ?? 0}×</text>
  </g>
);

const HoldTimeWidgetView: React.FC<{ trades: Trade[]; theme: Theme }> = ({ trades, theme }) => {
  const s = useMemo(() => holdTimeAnalysis(trades), [trades]);
  const hasR = s.buckets.some(b => b.avgR !== null);
  const [metricPref, setMetric] = usePersistentChoice<Metric>('hold-time', METRICS, 'pnl');
  const metric: Metric = metricPref === 'r' && hasR ? 'r' : 'pnl';
  const light = theme === 'light';
  const pos = light ? 'text-emerald-600' : 'text-emerald-400';
  const neg = light ? 'text-rose-600' : 'text-rose-400';
  const warn = light ? 'text-amber-700' : 'text-amber-400';

  const data = s.buckets.map(b => ({ ...b, value: metric === 'r' ? (b.avgR ?? 0) : b.net }));
  const counts = Object.fromEntries(s.buckets.map(b => [b.label, b.trades]));
  const fmtUnit = (b: HoldBucket) => (s.unit === 'R' ? fmtR(b.avgR) : `${fmtMoney(b.avgPnl ?? 0)}/obch.`);
  const ratio = s.lossToWinRatio;
  const verdictTone = ratio === null ? 'text-[var(--text-primary)]' : ratio >= 1.2 ? warn : ratio <= 1 / 1.2 ? pos : 'text-[var(--text-primary)]';

  return (
    <Shell
      title="Délka obchodu"
      icon={<Hourglass size={16} className="text-sky-600 dark:text-sky-400" />}
      info="Jak dlouho držíš výhry a ztráty (Ø a medián v minutách) a jak se ti daří podle délky obchodu. Sloupce: součet P&L nebo Ø R v každém koši, pod osou počet obchodů. Nevzaté obchody a obchody bez zadané délky se nepočítají, kopie na více účtech se slučují do jednoho obchodu. Nejlepší/nejhorší koš a tipy až od 5 obchodů v koši."
      right={hasR ? (
        <div className="flex rounded-xl border border-[var(--border-subtle)] overflow-hidden text-[11px] font-semibold">
          {([['pnl', 'P&L'], ['r', 'Ø R']] as const).map(([id, label]) => (
            <button key={id} type="button" onClick={() => setMetric(id)} aria-pressed={metric === id} className={`px-2.5 py-0.5 transition-colors ${metric === id ? 'bg-slate-500/20 text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-slate-500/10'}`}>{label}</button>
          ))}
        </div>
      ) : undefined}
    >
      {!s.sample ? (
        <div className="flex-1 flex items-center justify-center text-center text-[12px] text-[var(--text-secondary)] px-4">
          Obchody zatím nemají zapsanou délku držení.
        </div>
      ) : (
        <>
          <div className="shrink-0 mb-2 rounded-2xl border border-[var(--border-subtle)] bg-slate-500/[0.04] px-3 py-2">
            <p className={`text-[13px] font-black leading-snug ${verdictTone}`}>
              {s.verdict ?? 'Na srovnání výher a ztrát je zatím málo obchodů.'}
            </p>
            <div className="mt-1 grid grid-cols-2 @max-sm:grid-cols-1 gap-x-2 gap-y-0.5 text-[10.5px] tabular-nums text-[var(--text-secondary)]">
              <span className="min-w-0 truncate" title={`${s.wins.trades} ${plural(s.wins.trades, 'výhra', 'výhry', 'výher')}`}>
                <b className={pos}>Výhry</b> Ø {fmtHoldMinutes(s.wins.avgMin)} · med. {fmtHoldMinutes(s.wins.medianMin)}
              </span>
              <span className="min-w-0 truncate" title={`${s.losses.trades} ${plural(s.losses.trades, 'ztráta', 'ztráty', 'ztrát')}`}>
                <b className={neg}>Ztráty</b> Ø {fmtHoldMinutes(s.losses.avgMin)} · med. {fmtHoldMinutes(s.losses.medianMin)}
              </span>
            </div>
          </div>

          <div className="flex-1 min-h-[90px]">
            <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
              <BarChart data={data} margin={{ top: 4, right: 4, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-subtle)" />
                <XAxis dataKey="label" interval={0} height={26} axisLine={false} tickLine={false} tick={<CountTick counts={counts} />} />
                <YAxis tick={{ fontSize: 9, fill: 'var(--text-secondary)' }} axisLine={false} tickLine={false} width={44}
                  tickFormatter={(v: number) => (metric === 'r' ? `${v.toFixed(1).replace(/\.0$/, '').replace('.', ',')}R` : `${v < 0 ? '−' : ''}$${Math.abs(v) >= 1000 ? `${(Math.abs(v) / 1000).toFixed(1).replace(/\.0$/, '').replace('.', ',')}k` : Math.round(Math.abs(v))}`)} />
                <ReferenceLine y={0} stroke="var(--text-secondary)" strokeOpacity={0.35} />
                <Tooltip cursor={{ fill: 'rgba(148,163,184,0.08)' }} content={({ payload }) => {
                  const b = payload?.[0]?.payload as HoldBucket | undefined;
                  if (!b) return null;
                  return (
                    <div className="rounded-lg border border-white/10 bg-[#0b1220]/95 px-2.5 py-1.5 text-[11px] text-slate-200 tabular-nums space-y-0.5">
                      <div className="font-bold">{bucketName(b)} · {b.trades} obch.</div>
                      <div>P&amp;L <b className={b.net < 0 ? 'text-rose-400' : 'text-emerald-400'}>{fmtMoney(b.net)}</b> · Ø R {fmtR(b.avgR)}</div>
                      <div>WR {fmtPct(b.winRate)} ({b.wins} / {b.losses})</div>
                    </div>
                  );
                }} />
                <Bar dataKey="value" radius={[5, 5, 5, 5]} isAnimationActive={false} maxBarSize={42}>
                  {data.map(b => <Cell key={b.id} fill={b.value < 0 ? LOSS : PROFIT} fillOpacity={b.trades ? 0.85 : 0} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {(s.best || s.worst) && (
            <div className="shrink-0 mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[10.5px] tabular-nums text-[var(--text-secondary)]">
              {s.best && <span>Nejlépe <b className="text-[var(--text-primary)]">{bucketName(s.best)}</b> <b className={pos}>{fmtUnit(s.best)}</b></span>}
              {s.worst && <span>Nejhůř <b className="text-[var(--text-primary)]">{bucketName(s.worst)}</b> <b className={neg}>{fmtUnit(s.worst)}</b></span>}
            </div>
          )}
          {s.tips.length > 0 && (
            <ul className="shrink-0 mt-1.5 space-y-1">
              {s.tips.map(tip => (
                <li key={tip.text} className="flex items-start gap-1.5 text-[11px] leading-snug text-[var(--text-secondary)]">
                  {tip.tone === 'warn'
                    ? <AlertTriangle size={12} className={`mt-[1px] shrink-0 ${warn}`} />
                    : <Lightbulb size={12} className={`mt-[1px] shrink-0 ${pos}`} />}
                  <span>{tip.text}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Shell>
  );
};

// React.memo: widget se znovu nevykreslí, když se Dashboard překreslí se stejnými props (stejné `stats.trades`).
export const HoldTimeWidget = React.memo(HoldTimeWidgetView);

export default HoldTimeWidget;
