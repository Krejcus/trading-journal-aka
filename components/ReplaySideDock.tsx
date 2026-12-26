// Pravý panel nového vzhledu replaye: Astra, Obchod, Session, Obchody a Plán v jednom sloupci se záložkami.
// Obsah patří původním komponentám (mentor, objednávka, deník, plán), tady je jen místo, kam se vykreslí.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { GlassCounter, GlassTabs } from './at-glass/glassUi';
import type { BacktestClosedTrade } from '../services/backtestTypes';
import { blurAfterClick } from '../services/blurAfterClick';
import { replaySessionStats } from '../services/replaySessionStats';
import { formatUsd } from './LiveOrderTicket';

export type ReplaySideTab = 'astra' | 'trade' | 'session' | 'trades' | 'plan';

export function ReplaySideDock({ astra, tab, onTab, onClose, trades, planned, children, host }: {
  /** Nový mentor má rozhovor v kapce na grafu, záložku nepotřebuje. */
  astra: boolean;
  tab: ReplaySideTab | null;
  onTab: (tab: ReplaySideTab) => void;
  onClose: () => void;
  trades: number;
  planned: boolean;
  /** Obsah záložek Obchod a Session. */
  children: ReactNode;
  /** Sem se přes portál vykreslí Astra, Obchody a Plán. */
  host: (element: HTMLDivElement | null) => void;
}) {
  // Křížek: obsah nejdřív odjede, teprve potom se panel zavře (jako v náhledu).
  const [leaving, setLeaving] = useState(false);
  const timer = useRef<number>(undefined);
  useEffect(() => { window.clearTimeout(timer.current); setLeaving(false); }, [tab]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const close = () => {
    setLeaving(true);
    timer.current = window.setTimeout(onClose, 170);
  };
  return (
    <div className="replay-side" data-leaving={leaving ? '' : undefined} data-open={tab ? '' : undefined} data-tab={tab ?? undefined} inert={!tab}>
      <div className="replay-side-body">
        {tab && <div className="replay-side-head" onClickCapture={blurAfterClick}>
          <GlassTabs aria-label="Panel" size="sm" highlightClassName="bg-white dark:bg-[#34373d]" value={tab} onValueChange={onTab} className="min-w-0 flex-1 [&>*]:flex-1"
            options={[
              ...(astra ? [{ value: 'astra' as const, label: 'Astra' }] : []),
              { value: 'trade', label: 'Obchod' },
              { value: 'session', label: 'Session' },
              { value: 'trades', label: <>Obchody{trades > 0 && <span className="ml-1 opacity-60">{trades}</span>}</> },
              { value: 'plan', label: <>Plán{planned && <span className="ml-1 text-emerald-500">✓</span>}</> },
            ]} />
          <button type="button" className="rf-drop rf-round" onClick={close} aria-label="Skrýt panel" title="Skrýt panel"><X /></button>
        </div>}
        <div ref={host} className="replay-side-host" data-filled={tab === 'astra' || tab === 'trades' || tab === 'plan' ? '' : undefined} />
        {children}
      </div>
    </div>
  );
}

const inR = (value: number | null) => value === null ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(2).replace('.', ',')}`;
const TWO = { minimumFractionDigits: 2, maximumFractionDigits: 2 };

export function ReplaySessionCard({ closed, balance, children }: { closed: readonly BacktestClosedTrade[]; balance: number; children: ReactNode }) {
  const stats = useMemo(() => replaySessionStats(closed), [closed]);
  const width = 300, height = 74;
  const low = Math.min(0, ...stats.curve), high = Math.max(low + 1, ...stats.curve);
  const y = (value: number) => height - 6 - ((value - low) / (high - low)) * (height - 12);
  const line = stats.curve.length > 1
    ? stats.curve.map((value, index) => `${index ? 'L' : 'M'}${((index / (stats.curve.length - 1)) * width).toFixed(1)},${y(value).toFixed(1)}`).join(' ')
    : `M0,${y(0)} L${width},${y(0)}`;
  const tone = (value: number) => value > 0 ? 'text-emerald-500' : value < 0 ? 'text-rose-500' : '';
  const metric = (label: string, value: string, color = '') => <div className="min-w-0"><small>{label}</small><b className={color}>{value}</b></div>;
  return (
    <div className="replay-side-scroll">
      <section className="replay-side-card">
        <header><h3>Session</h3><span className="font-mono text-[12px] opacity-60">{formatUsd(balance, false)}</span></header>
        <div className="mt-2 flex items-baseline gap-3">
          <strong className={`text-[28px] font-black leading-none tabular-nums ${tone(stats.totalR ?? 0)}`}>{stats.totalR === null ? '—' : <span className="inline-flex items-center">{stats.totalR > 0 ? '+' : stats.totalR < 0 ? '−' : ''}<GlassCounter follow value={Math.abs(stats.totalR)} locales="cs-CZ" format={TWO} />&nbsp;R</span>}</strong>
          <span className={`font-mono text-[13px] font-semibold ${tone(stats.net)}`}>{formatUsd(stats.net)}</span>
        </div>
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="mt-2 h-[74px] w-full" role="img" aria-label="Průběh session">
          <line x1="0" x2={width} y1={y(0)} y2={y(0)} stroke="currentColor" strokeOpacity=".18" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
          {stats.curve.length > 1 && <path d={`${line} L${width},${y(0)} L0,${y(0)} Z`} fill="#8b5cf6" fillOpacity=".16" />}
          <path data-equity="" d={line} fill="none" stroke="#a78bfa" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="replay-side-metrics">
          {metric('Obchody', String(stats.count))}
          {metric('Win rate', stats.winRate === null ? '—' : `${Math.round(stats.winRate * 100)} %`)}
          {metric('Ø R', inR(stats.averageR), tone(stats.averageR ?? 0))}
          {metric('Max DD', inR(stats.maxDrawdownR), tone(stats.maxDrawdownR ?? 0))}
        </div>
      </section>
      <section className="replay-side-card text-[12px]"><header><h3>Ukládání a data</h3></header><div className="mt-2">{children}</div></section>
    </div>
  );
}
