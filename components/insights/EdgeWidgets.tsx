/**
 * Edge widgety dashboardu: skóre tradera, automatické postřehy, rozpad výkonu,
 * heatmapa den × hodina, podvodní křivka a rozložení výsledků.
 * Čistě zobrazovací — počítají jen z obchodů deníku (lib/edgeInsights.ts).
 */
import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer, RadarChart, PolarGrid, PolarAngleAxis, Radar, AreaChart, Area, XAxis, YAxis, Tooltip, BarChart, Bar, Cell, CartesianGrid, ReferenceLine,
} from 'recharts';
import { Info, Gauge, Sparkles, LayoutGrid, Grid3x3, Waves, BarChart3, ChevronRight, TrendingUp, TrendingDown, ArrowUpDown, ShieldCheck } from 'lucide-react';
import type { Trade } from '../../types';
import {
  BREAKDOWN_DIMENSIONS, behaviorImpact, breakdown, cleanStreak, computeTraderScore, detectInsights, resultDistribution, summarizeInsights, timeHeatmap, underwater,
  type BreakdownDimension, type BreakdownRow, type Insight, type InsightKind,
  INSIGHT_KINDS,
} from '../../lib/edgeInsights';
import { plural } from '../../lib/czPlural';
import { usePersistentChoice } from './usePersistentChoice';

type Theme = 'dark' | 'light' | 'oled';

const PROFIT = '#10b981';
const LOSS = '#f43f5e';

export const fmtMoney = (n: number) => `${n >= 0 ? '+' : '−'}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
const fmtPf = (v: number | null) => v === null ? '–' : v === Infinity ? '∞' : v.toFixed(2).replace('.', ',');
const fmtPct = (v: number | null) => v === null ? '–' : `${Math.round(v)} %`;

export const InfoHint: React.FC<{ text: string }> = ({ text }) => {
  // Bublina je vycentrovaná pod ikonou; u kraje úzké obrazovky (telefon) by
  // přetekla mimo displej, proto ji při zobrazení posuneme zpět do okna.
  const tipRef = React.useRef<HTMLSpanElement>(null);
  const [shift, setShift] = React.useState(0);
  const fit = () => {
    const el = tipRef.current;
    if (!el || typeof window === 'undefined') return;
    const r = el.getBoundingClientRect();
    const W = document.documentElement.clientWidth || window.innerWidth;
    const pad = 8;
    const left = r.left - shift, right = r.right - shift;
    setShift(right > W - pad ? W - pad - right : left < pad ? pad - left : 0);
  };
  return (
    <span className="relative group/info inline-flex rounded-full outline-none focus-visible:ring-2 focus-visible:ring-violet-500/50" tabIndex={0} role="note" aria-label={text} onMouseEnter={fit} onFocus={fit} onTouchStart={fit}>
      <Info size={13} aria-hidden className="text-[var(--text-secondary)] opacity-70 group-hover/info:opacity-100 group-focus-visible/info:opacity-100 transition-opacity cursor-help" />
      <span ref={tipRef} role="tooltip" style={shift ? { marginLeft: shift } : undefined} className="pointer-events-none absolute left-1/2 top-5 z-50 w-64 max-w-[70vw] -translate-x-1/2 translate-y-1 rounded-xl border border-white/10 bg-[#0b1220]/95 px-3 py-2 text-[11px] font-medium normal-case tracking-normal leading-snug text-slate-200 opacity-0 shadow-2xl backdrop-blur-md transition-all duration-150 group-hover/info:translate-y-0 group-hover/info:opacity-100 group-focus-visible/info:translate-y-0 group-focus-visible/info:opacity-100">
        {text}
      </span>
    </span>
  );
};

export const Shell: React.FC<{ title: string; icon: React.ReactNode; info: string; right?: React.ReactNode; children: React.ReactNode; className?: string }> = ({ title, icon, info, right, children, className }) => (
  <div className={`group/shell p-5 md:p-6 rounded-[32px] flex flex-col h-full min-h-0 overflow-hidden glass-panel edge-shell ${className ?? ''}`}>
    <div className="flex items-center justify-between gap-x-3 gap-y-2 mb-4 shrink-0 flex-wrap">
      <h3 className="text-[13px] font-bold flex items-center gap-2 text-[var(--text-primary)] min-w-0">
        <span aria-hidden className="shrink-0 transition-transform duration-200 group-hover/shell:scale-110">{icon}</span><span className="truncate">{title}</span><InfoHint text={info} />
      </h3>
      {right}
    </div>
    <div className="flex-1 min-h-0 flex flex-col @container">{children}</div>
  </div>
);

const Empty: React.FC<{ text: string }> = ({ text }) => (
  <div className="flex-1 flex items-center justify-center text-center text-[12px] text-[var(--text-secondary)] px-4">{text}</div>
);

interface WidgetProps { trades: Trade[]; theme: Theme; onOpenTrade?: (id: string | number) => void }

// ── Skóre tradera ────────────────────────────────────────────────────────────

const scoreTone = (v: number) => v >= 70 ? { text: 'text-emerald-700 dark:text-emerald-400', stroke: PROFIT, label: 'Silné' } : v >= 45 ? { text: 'text-amber-700 dark:text-amber-400', stroke: '#f59e0b', label: 'Průměrné' } : { text: 'text-rose-600 dark:text-rose-400', stroke: LOSS, label: 'Slabé' };

const TraderScoreWidgetView: React.FC<WidgetProps> = ({ trades }) => {
  const score = useMemo(() => computeTraderScore(trades), [trades]);
  const data = score.axes.map(a => ({ axis: a.label, score: Math.round(a.score), value: a.value }));
  const tone = scoreTone(score.total ?? 0);
  const weakest = [...score.axes].sort((a, b) => a.score - b.score)[0];
  return (
    <Shell title="Skóre tradera" icon={<Gauge size={16} className="text-violet-600 dark:text-violet-400" />} info="Jedno číslo 0–100 ze šesti os: win rate, profit factor, poměr výhra/ztráta, zotavení z propadu, konzistence dnů a disciplína. Kopie jednoho obchodu na víc účtech se počítají jako jedno rozhodnutí. Šipka = posledních 50 obchodů proti předchozím 50.">
      {score.total === null ? <Empty text={`Skóre se ukáže od ${score.minSample} obchodů (zatím ${score.sample}).`} /> : (
        <div className="flex-1 min-h-0 grid grid-cols-1 @sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.4fr)] gap-3 items-center">
          <div className="flex flex-col items-center justify-center gap-1">
            <div className="relative w-28 h-28">
              <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                <circle cx="50" cy="50" r="42" fill="none" stroke="var(--border-subtle)" strokeWidth="9" />
                <circle cx="50" cy="50" r="42" fill="none" stroke={tone.stroke} strokeWidth="9" strokeLinecap="round"
                  strokeDasharray={`${(score.total / 100) * 263.9} 263.9`} style={{ filter: `drop-shadow(0 0 6px ${tone.stroke}66)` }} />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className={`text-3xl font-black tabular-nums ${tone.text}`} data-testid="trader-score">{score.total}</span>
                <span className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">{tone.label}</span>
              </div>
            </div>
            {score.delta !== null && (
              <span className={`text-[11px] font-bold flex items-center gap-1 ${score.delta >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                {score.delta >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}{score.delta > 0 ? '+' : score.delta < 0 ? '−' : '±'}{Math.abs(score.delta)} b. za 50 obchodů
              </span>
            )}
            {weakest && <span className="text-[10.5px] text-[var(--text-secondary)] text-center leading-tight">Nejvíc ti bere: <b className="text-[var(--text-primary)]">{weakest.label}</b></span>}
          </div>
          <div className="h-full min-h-[150px]">
            <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
              <RadarChart data={data} outerRadius="72%">
                <PolarGrid stroke="var(--border-subtle)" />
                <PolarAngleAxis dataKey="axis" tick={{ fontSize: 10, fill: 'var(--text-secondary)', fontWeight: 600 }} />
                <Radar dataKey="score" stroke="#8b5cf6" fill="#8b5cf6" fillOpacity={0.28} strokeWidth={2} isAnimationActive={false} />
                <Tooltip content={({ payload }) => {
                  const p = payload?.[0]?.payload as { axis: string; score: number; value: string } | undefined;
                  if (!p) return null;
                  return <div className="rounded-lg border border-white/10 bg-[#0b1220]/95 px-2.5 py-1.5 text-[11px] text-slate-200"><b>{p.axis}</b>: {p.score}/100 b. ({p.value})</div>;
                }} />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </Shell>
  );
};

// ── Automatické postřehy ─────────────────────────────────────────────────────

const SEVERITY_DOT: Record<Insight['severity'], string> = { high: 'bg-rose-500', medium: 'bg-amber-400', low: 'bg-sky-400' };

const fmtDay = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' });
};

const daysWord = (n: number) => n === 1 ? 'den' : n >= 2 && n <= 4 ? 'dny' : 'dní';

const INSIGHT_FILTERS: readonly (InsightKind | 'all')[] = ['all', ...INSIGHT_KINDS];

const InsightsFeedWidgetView: React.FC<WidgetProps> = ({ trades, onOpenTrade }) => {
  const insights = useMemo(() => detectInsights(trades), [trades]);
  const summary = useMemo(() => summarizeInsights(insights), [insights]);
  const [kindPref, setKindPref] = usePersistentChoice<InsightKind | 'all'>('insights-feed', INSIGHT_FILTERS, 'all');
  // Uložený filtr bez aktuálních postřehů by ukázal prázdný seznam → zobraz vše.
  const kind: InsightKind | null = kindPref !== 'all' && insights.some(i => i.kind === kindPref) ? kindPref : null;
  const setKind = (k: InsightKind | null) => setKindPref(k ?? 'all');
  const shown = (kind ? insights.filter(i => i.kind === kind) : insights).slice(0, 40);
  const impact = useMemo(() => behaviorImpact(insights, trades), [insights, trades]);
  const streak = useMemo(() => cleanStreak(trades, insights), [trades, insights]);
  return (
    <Shell title="Automatické postřehy" icon={<Sparkles size={16} className="text-amber-700 dark:text-amber-400" />}
      info="Deník sám hledá vzorce chování: revenge vstup do 5 min po ztrátě, navýšení velikosti po ztrátě, overtrading proti tvému průměru, tilt po 3 ztrátách v řadě, den ze zisku do ztráty a nadměrné ztráty. Částka nahoře = čistý výsledek všech označených obchodů (každý obchod jen jednou). Klik otevře obchod."
      right={impact.trades > 0 ? <span className={`text-[11px] font-bold tabular-nums whitespace-nowrap ${impact.net < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`} title={`${impact.trades} ${plural(impact.trades, 'označený obchod', 'označené obchody', 'označených obchodů')} dohromady`}>{impact.net < 0 ? 'stálo' : 'dalo'} {fmtMoney(impact.net)}</span> : undefined}>
      {!insights.length ? <Empty text="Žádné rizikové vzorce. Takhle dál." /> : (
        <>
          <div className="flex gap-1.5 overflow-x-auto pb-2 shrink-0 no-scrollbar">
            <button type="button" onClick={() => setKind(null)} aria-pressed={kind === null} className={`px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap border transition-colors ${kind === null ? 'bg-slate-500/15 border-slate-500/30 text-[var(--text-primary)]' : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}>Vše {insights.length}</button>
            {summary.map(s => (
              <button type="button" key={s.kind} onClick={() => setKind(kind === s.kind ? null : s.kind)} aria-pressed={kind === s.kind} className={`px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap border transition-colors ${kind === s.kind ? 'bg-slate-500/15 border-slate-500/30 text-[var(--text-primary)]' : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}>
                {s.title} {s.count} <span className={s.impact < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}>{fmtMoney(s.impact)}</span>
              </button>
            ))}
          </div>
          {streak.tradingDays >= 3 && (
            <div className="mb-2 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-[var(--border-subtle)] bg-white/[0.02] px-3 py-1.5 text-[11.5px] text-[var(--text-secondary)]"
              title="Počet obchodních dní v řadě (od posledního), kdy deník nenašel žádný rizikový vzorec. Dny bez obchodu se nepočítají.">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck size={13} className={streak.current > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-[var(--text-secondary)]'} />
                Čistá série: <b className={`tabular-nums ${streak.current > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-[var(--text-primary)]'}`}>{streak.current} {daysWord(streak.current)}</b>
              </span>
              <span>rekord <b className="tabular-nums text-[var(--text-primary)]">{streak.best}</b></span>
            </div>
          )}
          <ul className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-1.5">
            {shown.map(i => (
              <li key={i.id}>
                <button disabled={!onOpenTrade || !i.tradeIds.length} onClick={() => onOpenTrade?.(i.tradeIds[0])}
                  className="w-full text-left flex items-start gap-2.5 rounded-2xl px-3 py-2 bg-white/[0.02] hover:bg-slate-500/[0.06] border border-[var(--border-subtle)] hover:border-slate-400/40 transition-colors disabled:cursor-default group">
                  <span className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${SEVERITY_DOT[i.severity]}`} />
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-bold text-[var(--text-primary)]">{i.title}</span>
                      <span className="text-[10.5px] text-[var(--text-secondary)] whitespace-nowrap">{fmtDay(i.day)}</span>
                    </span>
                    <span className="block text-[11.5px] leading-snug text-[var(--text-secondary)]">{i.detail}</span>
                  </span>
                  {onOpenTrade && i.tradeIds.length > 0 && <ChevronRight size={14} className="mt-1 text-[var(--text-secondary)] opacity-0 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all" />}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Shell>
  );
};

// ── Rozpad výkonu ────────────────────────────────────────────────────────────

type SortKey = 'key' | 'trades' | 'winRate' | 'profitFactor' | 'avg' | 'net';

const BREAKDOWN_DIM_IDS = BREAKDOWN_DIMENSIONS.map(d => d.id);

const BreakdownWidgetView: React.FC<WidgetProps> = ({ trades }) => {
  const [dim, setDim] = usePersistentChoice<BreakdownDimension>('breakdown', BREAKDOWN_DIM_IDS, 'setup');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  const rows = useMemo(() => breakdown(trades, dim), [trades, dim]);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const val = (r: BreakdownRow) => sort.key === 'key' ? r.key : sort.key === 'profitFactor' ? (r.profitFactor ?? -1) : sort.key === 'winRate' ? (r.winRate ?? -1) : r[sort.key];
    return [...rows].sort((a, b) => { const x = val(a), y = val(b); return (typeof x === 'string' ? x.localeCompare(String(y)) : (x as number) - (y as number)) * sort.dir; });
  }, [rows, sort]);
  const maxAbs = Math.max(1, ...rows.map(r => Math.abs(r.net)));
  const best = rows.length > 1 ? [...rows].filter(r => r.trades >= 5).sort((a, b) => b.avg - a.avg)[0] : undefined;
  const worst = rows.length > 1 ? [...rows].filter(r => r.trades >= 5).sort((a, b) => a.avg - b.avg)[0] : undefined;
  const th = (key: SortKey, label: string, align = 'text-right', hint?: string) => (
    <th className={`py-1.5 px-2 font-semibold whitespace-nowrap ${align}`} title={hint} aria-sort={sort?.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
      <button className={`inline-flex items-center gap-1 transition-colors hover:text-[var(--text-primary)] ${sort?.key === key ? 'text-[var(--text-primary)]' : ''}`} onClick={() => setSort(s => s?.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: key === 'key' ? 1 : -1 })}>
        {label}{sort?.key === key && <ArrowUpDown size={10} />}
      </button>
    </th>
  );
  return (
    <Shell title="Rozpad výkonu" icon={<LayoutGrid size={16} className="text-sky-600 dark:text-sky-400" />}
      info="Jeden pohled na výsledky rozdělené podle setupu, instrumentu, dne, hodiny, směru, délky držení, velikosti, emocí, chyb nebo dodržení plánu. Klikni na hlavičku sloupce pro řazení."
      right={
        <select value={dim} onChange={e => { setDim(e.target.value as BreakdownDimension); setSort(null); }}
          aria-label="Rozdělit podle" className="bg-white/[0.04] border border-[var(--border-subtle)] rounded-xl px-2 py-1 text-[11.5px] font-semibold text-[var(--text-primary)] outline-none cursor-pointer transition-colors hover:border-slate-400/40 focus-visible:border-violet-500/50">
          {BREAKDOWN_DIMENSIONS.map(d => <option key={d.id} value={d.id} className="bg-slate-900">{d.label}</option>)}
        </select>
      }>
      {!rows.length ? <Empty text="Zatím žádné obchody." /> : (
        <>
          {(best && worst && best.key !== worst.key) && (
            <div className="grid grid-cols-2 gap-2 mb-3 shrink-0">
              <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.06] px-3 py-2">
                <div className="text-[10px] uppercase tracking-wider text-emerald-700 dark:text-emerald-400/80 font-bold">Nejlepší na obchod</div>
                <div className="text-[12.5px] font-bold text-[var(--text-primary)] truncate">{best.key}</div>
                <div className="text-[11px] text-emerald-700 dark:text-emerald-400 tabular-nums">{fmtMoney(best.avg)} · {best.trades} obch.</div>
              </div>
              <div className="rounded-2xl border border-rose-500/20 bg-rose-500/[0.06] px-3 py-2">
                <div className="text-[10px] uppercase tracking-wider text-rose-600 dark:text-rose-400/80 font-bold">Nejhorší na obchod</div>
                <div className="text-[12.5px] font-bold text-[var(--text-primary)] truncate">{worst.key}</div>
                <div className="text-[11px] text-rose-600 dark:text-rose-400 tabular-nums">{fmtMoney(worst.avg)} · {worst.trades} obch.</div>
              </div>
            </div>
          )}
          <div className="flex-1 min-h-0 overflow-auto">
            <table className="w-full text-[11.5px] tabular-nums">
              <thead className="sticky top-0 bg-[var(--bg-card,#0b0f17)]/90 backdrop-blur text-[var(--text-secondary)] text-[10.5px] uppercase tracking-wide">
                <tr>{th('key', 'Skupina', 'text-left')}{th('trades', 'Obch.', 'text-right', 'Počet obchodů (kopie na více účtech jako jeden)')}{th('winRate', 'Win %', 'text-right', 'Podíl ziskových obchodů')}{th('profitFactor', 'PF', 'text-right hidden @sm:table-cell', 'Profit factor = hrubý zisk / hrubá ztráta. Nad 1 vydělává, nad 1,5 je solidní.')}{th('avg', 'Ø $', 'text-right hidden @md:table-cell', 'Průměrný výsledek na obchod v USD')}{th('net', 'Celkem', 'text-right', 'Čistý výsledek skupiny v USD')}</tr>
              </thead>
              <tbody>
                {sorted.map(r => (
                  <tr key={r.key} className="border-t border-[var(--border-subtle)] transition-colors hover:bg-slate-500/[0.06]">
                    <td className="py-1.5 px-2 text-left font-semibold text-[var(--text-primary)] max-w-[160px] truncate">{r.key}</td>
                    <td className="py-1.5 px-2 text-right text-[var(--text-secondary)]">{r.trades}</td>
                    <td className="py-1.5 px-2 text-right whitespace-nowrap">{fmtPct(r.winRate)}</td>
                    <td className="py-1.5 px-2 text-right hidden @sm:table-cell">{fmtPf(r.profitFactor)}</td>
                    <td className={`py-1.5 px-2 text-right hidden @md:table-cell ${r.avg >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>{fmtMoney(r.avg)}</td>
                    <td className="py-1.5 px-2 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <div className="hidden sm:block w-16 h-1.5 rounded-full bg-slate-500/10 overflow-hidden">
                          <div className="h-full rounded-full" style={{ width: `${(Math.abs(r.net) / maxAbs) * 100}%`, background: r.net >= 0 ? PROFIT : LOSS }} />
                        </div>
                        <span className={`font-bold ${r.net >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>{fmtMoney(r.net)}</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Shell>
  );
};

// ── Heatmapa den × hodina ────────────────────────────────────────────────────

const WEEKDAY_SHORT = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'];

const TimeHeatmapWidgetView: React.FC<WidgetProps> = ({ trades }) => {
  const { cells, hours, maxAbs } = useMemo(() => timeHeatmap(trades), [trades]);
  const [hover, setHover] = useState<string | null>(null);
  const weekdays = [0, 1, 2, 3, 4, ...(cells.some(c => c.weekday >= 5) ? [5, 6] : [])];
  const cellMap = new Map(cells.map(c => [`${c.weekday}:${c.hour}`, c]));
  const hovered = hover ? cellMap.get(hover) : undefined;
  return (
    <Shell title="Heatmapa den × hodina" icon={<Grid3x3 size={16} className="text-emerald-700 dark:text-emerald-400" />}
      info="Čistý výsledek podle dne v týdnu a hodiny vstupu. Zelená = vydělává, červená = prodělává; síla barvy = velikost částky. Najeď na buňku pro detail."
      right={hovered ? <span className="text-[11px] text-[var(--text-secondary)] tabular-nums whitespace-nowrap">{WEEKDAY_SHORT[hovered.weekday]} {hovered.hour}:00 · {hovered.trades} obch. · WR {fmtPct(hovered.winRate)} · <b className={hovered.net >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>{fmtMoney(hovered.net)}</b></span> : undefined}>
      {!cells.length ? <Empty text="Zatím žádné obchody." /> : (
        <div className="flex-1 min-h-0 overflow-auto">
          <div className="grid gap-1" style={{ gridTemplateColumns: `28px repeat(${hours.length}, minmax(30px, 1fr))` }}>
            <div />
            {hours.map(h => <div key={h} className="text-[10px] text-center text-[var(--text-secondary)] font-semibold">{h}:00</div>)}
            {weekdays.map(w => (
              <React.Fragment key={w}>
                <div className="text-[10.5px] font-bold text-[var(--text-secondary)] flex items-center">{WEEKDAY_SHORT[w]}</div>
                {hours.map(h => {
                  const c = cellMap.get(`${w}:${h}`);
                  const k = `${w}:${h}`;
                  const alpha = c && maxAbs > 0 ? 0.12 + 0.78 * Math.min(1, Math.abs(c.net) / maxAbs) : 0;
                  return (
                    <div key={k} onMouseEnter={() => setHover(k)} onMouseLeave={() => setHover(null)}
                      className={`h-9 rounded-lg flex items-center justify-center text-[10px] font-bold tabular-nums transition-transform ${c ? 'hover:scale-105 cursor-default' : ''} ${hover === k ? 'ring-1 ring-slate-400/70' : ''}`}
                      style={{ background: c ? `${c.net >= 0 ? 'rgba(16,185,129,' : 'rgba(244,63,94,'}${alpha})` : 'rgba(148,163,184,0.06)', color: c ? (alpha > 0.5 ? '#fff' : 'var(--text-secondary)') : 'transparent' }}>
                      {c ? c.trades : ''}
                    </div>
                  );
                })}
              </React.Fragment>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[var(--text-secondary)]">
            <span>Číslo = počet obchodů · hodina vstupu</span>
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-[3px] bg-rose-500/70" />ztráta<span className="ml-1.5 h-2.5 w-2.5 rounded-[3px] bg-emerald-500/70" />zisk</span>
          </div>
        </div>
      )}
    </Shell>
  );
};

// ── Podvodní křivka ──────────────────────────────────────────────────────────

const UnderwaterWidgetView: React.FC<WidgetProps & { initialBalance?: number }> = ({ trades, initialBalance = 0 }) => {
  const u = useMemo(() => underwater(trades, initialBalance), [trades, initialBalance]);
  const stat = (label: string, value: string, cls = 'text-[var(--text-primary)]', sub?: string, hint?: string) => (
    <div className="rounded-2xl bg-white/[0.02] border border-[var(--border-subtle)] px-3 py-1.5 min-w-0 transition-colors hover:border-slate-400/40" title={hint}>
      <div className="text-[9.5px] uppercase tracking-wider text-[var(--text-secondary)] font-bold truncate">{label}</div>
      <div className={`text-[13px] font-black tabular-nums truncate ${cls}`}>{value}{sub && <span className="ml-1 text-[10.5px] font-bold opacity-80">{sub}</span>}</div>
    </div>
  );
  return (
    <Shell title="Podvodní křivka" icon={<Waves size={16} className="text-cyan-600 dark:text-cyan-400" />}
      info="Jak hluboko a jak dlouho jsi pod svým posledním vrcholem účtu (po dnech). Ukazuje, kolik času stojí propady a jak rychle se z nich dostáváš.">
      {u.points.length < 2 ? <Empty text="Potřebuju aspoň dva obchodní dny." /> : (
        <>
          <div className="grid grid-cols-2 @md:grid-cols-4 gap-2 mb-3 shrink-0">
            {stat('Max propad', fmtMoney(u.maxDrawdown), 'text-rose-600 dark:text-rose-400', u.maxDrawdownPct !== null ? `${u.maxDrawdownPct.toFixed(1).replace('.', ',').replace('-', '−')} %` : undefined, 'Největší pokles od vrcholu účtu (v USD a % účtu)')}
            {stat('Teď', u.currentDrawdown < 0 ? fmtMoney(u.currentDrawdown) : 'na vrcholu', u.currentDrawdown < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400')}
            {stat('Nejdéle pod', `${u.longestDays} ${daysWord(u.longestDays)}`, undefined, undefined, 'Nejdelší doba pod předchozím vrcholem (kalendářní dny)')}
            {stat('Ø délka propadu', u.avgRecoveryDays === null ? '–' : `${Math.round(u.avgRecoveryDays)} ${daysWord(Math.round(u.avgRecoveryDays))}`)}
          </div>
          <div className="flex-1 min-h-[90px]">
            <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
              <AreaChart data={u.points} margin={{ top: 4, right: 6, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="uwGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={LOSS} stopOpacity={0.05} /><stop offset="100%" stopColor={LOSS} stopOpacity={0.45} /></linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-subtle)" />
                <XAxis dataKey="label" tick={{ fontSize: 9, fill: 'var(--text-secondary)' }} axisLine={false} tickLine={false} minTickGap={40} tickFormatter={(d: string) => d.slice(5).split('-').reverse().join('.')} />
                <YAxis tick={{ fontSize: 9, fill: 'var(--text-secondary)' }} axisLine={false} tickLine={false} tickFormatter={(v: number) => v === 0 ? '$0' : `${v < 0 ? '−' : ''}$${Math.abs(Math.round(v)).toLocaleString('en-US')}`} width={56} />
                <ReferenceLine y={0} stroke="#64748b" strokeDasharray="2 2" />
                <Tooltip content={({ payload }) => {
                  const p = payload?.[0]?.payload as { label: string; drawdown: number } | undefined;
                  if (!p) return null;
                  return <div className="rounded-lg border border-white/10 bg-[#0b1220]/95 px-2.5 py-1.5 text-[11px] text-slate-200">{p.label}: <b className={p.drawdown < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}>{p.drawdown < 0 ? fmtMoney(p.drawdown) : 'vrchol'}</b></div>;
                }} />
                <Area type="stepAfter" dataKey="drawdown" stroke={LOSS} strokeWidth={1.5} fill="url(#uwGrad)" isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </Shell>
  );
};

// ── Rozložení výsledků ───────────────────────────────────────────────────────

const DistributionWidgetView: React.FC<WidgetProps> = ({ trades }) => {
  const [unit, setUnit] = useState<'auto' | 'R' | 'USD'>('auto');
  const d = useMemo(() => resultDistribution(trades, unit), [trades, unit]);
  const fmtV = (v: number) => d.unit === 'R' ? `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2).replace('.', ',')}R` : fmtMoney(v);
  return (
    <Shell title="Rozložení výsledků" icon={<BarChart3 size={16} className="text-indigo-600 dark:text-indigo-400" />}
      info="Histogram výsledků obchodů v R (násobcích rizika), případně v dolarech. Zdravý systém má ztráty sevřené kolem −1R a dlouhý pravý ocas. Podíl top 10 % ukazuje, jak moc stojí výsledek na pár obchodech."
      right={
        <div className="flex rounded-xl border border-[var(--border-subtle)] overflow-hidden text-[11px] font-semibold">
          {(['auto', 'R', 'USD'] as const).map(u => (
            <button key={u} onClick={() => setUnit(u)} aria-pressed={unit === u} title={u === 'auto' ? 'R, pokud mají obchody zadané riziko, jinak $' : u === 'R' ? 'R = výsledek jako násobek rizika (1R = ztráta na stopu)' : 'Výsledek v USD'} className={`px-2 py-0.5 transition-colors ${unit === u ? 'bg-slate-500/20 text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-slate-500/10'}`}>{u === 'auto' ? 'Auto' : u === 'USD' ? '$' : 'R'}</button>
          ))}
        </div>
      }>
      {!d.sample ? <Empty text={unit === 'R' ? 'Obchody nemají zadané riziko, R nejde spočítat.' : 'Zatím žádné obchody.'} /> : (
        <>
          <div className="flex gap-4 mb-2 text-[11px] text-[var(--text-secondary)] shrink-0 flex-wrap">
            <span title="Průměrný výsledek na obchod">Ø <b className="text-[var(--text-primary)] tabular-nums">{fmtV(d.mean)}</b></span>
            <span>Medián <b className="text-[var(--text-primary)] tabular-nums">{fmtV(d.median)}</b></span>
            <span title="Výška sloupce = počet obchodů v daném rozmezí výsledku"><b className="text-[var(--text-primary)] tabular-nums">{d.sample}</b> obch. celkem</span>
            {d.topDecileShare !== null && <span title="Kolik celkového čistého zisku přineslo nejlepších 10 % obchodů. Nad 100 % = bez nich by byl výsledek záporný.">Top 10 % = <b className={`tabular-nums ${d.topDecileShare > 1 ? 'text-amber-700 dark:text-amber-400' : 'text-[var(--text-primary)]'}`}>{Math.round(d.topDecileShare * 100)} %</b> zisku</span>}
          </div>
          <div className="flex-1 min-h-[90px]">
            <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
              <BarChart data={d.buckets} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-subtle)" />
                <XAxis dataKey="label" tick={{ fontSize: 9, fill: 'var(--text-secondary)' }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={6} />
                <YAxis tick={{ fontSize: 9, fill: 'var(--text-secondary)' }} axisLine={false} tickLine={false} allowDecimals={false} />
                <Tooltip cursor={{ fill: 'rgba(255,255,255,0.04)' }} content={({ payload }) => {
                  const p = payload?.[0]?.payload as { label: string; count: number } | undefined;
                  if (!p) return null;
                  return <div className="rounded-lg border border-white/10 bg-[#0b1220]/95 px-2.5 py-1.5 text-[11px] text-slate-200">{p.label}: <b>{p.count}</b> obch.</div>;
                }} />
                <Bar dataKey="count" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                  {d.buckets.map((b, i) => <Cell key={i} fill={b.positive ? PROFIT : LOSS} fillOpacity={0.85} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </Shell>
  );
};

// React.memo: widget se znovu nevykreslí, když se Dashboard překreslí se stejnými props (stejné `stats.trades`).
export const TraderScoreWidget = React.memo(TraderScoreWidgetView);
export const InsightsFeedWidget = React.memo(InsightsFeedWidgetView);
export const BreakdownWidget = React.memo(BreakdownWidgetView);
export const TimeHeatmapWidget = React.memo(TimeHeatmapWidgetView);
export const UnderwaterWidget = React.memo(UnderwaterWidgetView);
export const DistributionWidget = React.memo(DistributionWidgetView);
