// Skleněné studio (pokus z 12. 12. 2026): celý dashboard postavený od nuly z knihovny
// Liquid Glass UI. Ukázka, „čeho je sklo schopné“ — nic tu neukládá, neposílá příkazy
// a nesahá na LIVE ani kopírku (INV-UI: zobrazení nikdy nic neautorizuje). Čte jen
// obchody, které už appka načetla. Ostatní záložky jsou záměrně prázdné.
import React, { useEffect, useMemo, useState } from 'react';
import type { Trade } from '../../types';
import { GlassCard } from '../liquid-glass/glass-card';
import { GlassTabs } from '../liquid-glass/glass-tabs';
import { GlassButton } from '../liquid-glass/glass-button';
import { GlassCounter } from '../liquid-glass/glass-counter';
import { GlassDialog, GlassDialogContent, GlassDialogTitle, GlassDialogDescription, GlassDialogFooter, GlassDialogClose } from '../liquid-glass/glass-dialog';

type Tab = 'home' | 'history' | 'journal' | 'calendar' | 'stats' | 'settings';
type Period = 'week' | 'month' | 'year' | 'all';

const svg = (d: string) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
);
const ICONS: Record<Tab, React.ReactNode> = {
  home: svg('M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z'),
  history: svg('M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01'),
  journal: svg('M4 19.5V5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2zM8 7h8M8 11h6'),
  calendar: svg('M8 2v4M16 2v4M3 9h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z'),
  stats: svg('M3 3v18h18M7 15l4-4 3 3 5-6'),
  settings: svg('M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z'),
};
const TAB_LABEL: Record<Tab, string> = { home: 'Přehled', history: 'Historie', journal: 'Deník', calendar: 'Kalendář', stats: 'Statistiky', settings: 'Nastavení' };

const usd = (v: number, digits = 0) =>
  new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'USD', maximumFractionDigits: digits, minimumFractionDigits: digits }).format(v);
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${usd(Math.abs(v))}`;
const DAY = 86_400_000;
const WEEKDAYS = ['Po', 'Út', 'St', 'Čt', 'Pá'];
const MONTHS = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];

function tradeTime(t: Trade): number {
  if (Number.isFinite(t.timestamp) && t.timestamp > 0) return t.timestamp;
  const parsed = Date.parse(t.date);
  return Number.isFinite(parsed) ? parsed : 0;
}
const dayKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const isWin = (t: Trade) => !t.isBE && t.pnl > 0;
const isLoss = (t: Trade) => !t.isBE && t.pnl < 0;

function useStats(trades: Trade[], period: Period) {
  return useMemo(() => {
    const now = Date.now();
    const from = period === 'week' ? now - 7 * DAY : period === 'month' ? now - 30 * DAY : period === 'year' ? now - 365 * DAY : 0;
    const list = trades
      .filter(t => !t.backtestRunId && Number.isFinite(t.pnl))
      .map(t => ({ t, at: tradeTime(t) }))
      .filter(x => x.at >= from)
      .sort((a, b) => a.at - b.at);
    const pnl = list.reduce((s, x) => s + x.t.pnl, 0);
    const wins = list.filter(x => isWin(x.t));
    const losses = list.filter(x => isLoss(x.t));
    const gp = wins.reduce((s, x) => s + x.t.pnl, 0);
    const gl = Math.abs(losses.reduce((s, x) => s + x.t.pnl, 0));
    const decided = wins.length + losses.length;
    const rs = list.filter(x => (x.t.riskAmount ?? 0) > 0).map(x => x.t.pnl / (x.t.riskAmount as number));
    let peak = 0, run = 0, maxDd = 0;
    const curve: number[] = [0];
    for (const x of list) {
      run += x.t.pnl;
      curve.push(run);
      peak = Math.max(peak, run);
      maxDd = Math.max(maxDd, peak - run);
    }
    const byDay = new Map<string, number>();
    for (const x of list) byDay.set(dayKey(x.at), (byDay.get(dayKey(x.at)) ?? 0) + x.t.pnl);
    const weekday = [0, 0, 0, 0, 0];
    for (const x of list) {
      const wd = new Date(x.at).getDay();
      if (wd >= 1 && wd <= 5) weekday[wd - 1] += x.t.pnl;
    }
    const side = (dir: 'Long' | 'Short') => {
      const s = list.filter(x => x.t.direction === dir);
      return { count: s.length, pnl: s.reduce((a, x) => a + x.t.pnl, 0), wins: s.filter(x => isWin(x.t)).length };
    };
    const greenDays = [...byDay.values()].filter(v => v > 0).length;
    return {
      list,
      pnl,
      count: list.length,
      winRate: decided ? wins.length / decided : 0,
      profitFactor: gl > 0 ? gp / gl : gp > 0 ? Infinity : 0,
      avgR: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null,
      maxDd,
      curve,
      byDay,
      weekday,
      long: side('Long'),
      short: side('Short'),
      greenDays,
      tradingDays: byDay.size,
      recent: list.slice(-6).reverse().map(x => x.t),
    };
  }, [trades, period]);
}

/* ---------- pozadí: barevná světla, přes která sklo láme ---------- */
function Backdrop({ light }: { light: boolean }) {
  const spots = light
    ? 'radial-gradient(60% 55% at 12% 8%, #a5b4fc 0%, transparent 70%), radial-gradient(50% 50% at 92% 18%, #f9a8d4 0%, transparent 70%), radial-gradient(55% 55% at 70% 92%, #67e8f9 0%, transparent 70%), radial-gradient(45% 45% at 20% 85%, #fde68a 0%, transparent 70%), #eef1f8'
    : 'radial-gradient(55% 50% at 10% 5%, #4338ca 0%, transparent 70%), radial-gradient(45% 45% at 95% 15%, #be185d 0%, transparent 70%), radial-gradient(55% 55% at 72% 95%, #0e7490 0%, transparent 70%), radial-gradient(40% 40% at 18% 88%, #7c3aed 0%, transparent 70%), #05060d';
  return <div aria-hidden className="fixed inset-0 -z-10" style={{ background: spots }} />;
}

/* ---------- grafy (vlastní SVG, žádná knihovna) ---------- */
function EquityChart({ curve, positive }: { curve: number[]; positive: boolean }) {
  const w = 600, h = 160;
  if (curve.length < 2) return <div className="grid h-[160px] place-items-center text-sm opacity-50">Za tohle období nejsou obchody</div>;
  const min = Math.min(...curve), max = Math.max(...curve);
  const span = max - min || 1;
  const pts = curve.map((v, i) => [(i / (curve.length - 1)) * w, h - 8 - ((v - min) / span) * (h - 16)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const color = positive ? '#34d399' : '#fb7185';
  const zeroY = h - 8 - ((0 - min) / span) * (h - 16);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-[160px] w-full overflow-visible">
      <defs>
        <linearGradient id="gs-eq" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.45" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {min < 0 && max > 0 && <line x1="0" x2={w} y1={zeroY} y2={zeroY} stroke="currentColor" strokeOpacity="0.18" strokeDasharray="4 6" vectorEffect="non-scaling-stroke" />}
      <path d={`${line} L${w},${h} L0,${h} Z`} fill="url(#gs-eq)" />
      <path d={line} fill="none" stroke={color} strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

function Ring({ value }: { value: number }) {
  const r = 30, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 80 80" className="size-[76px] -rotate-90">
      <circle cx="40" cy="40" r={r} fill="none" stroke="currentColor" strokeOpacity="0.12" strokeWidth="9" />
      <circle cx="40" cy="40" r={r} fill="none" stroke="#818cf8" strokeWidth="9" strokeLinecap="round" strokeDasharray={`${c * value} ${c}`} style={{ transition: 'stroke-dasharray .8s cubic-bezier(.2,.8,.2,1)' }} />
    </svg>
  );
}

/* ---------- stavební kameny ---------- */
function Card({ className = '', children }: { className?: string; children: React.ReactNode }) {
  return <GlassCard className={`rounded-[28px] p-5 sm:p-6 ${className}`}>{children}</GlassCard>;
}
function Label({ children }: { children: React.ReactNode }) {
  return <div className="text-[12px] font-semibold uppercase tracking-[0.08em] opacity-55">{children}</div>;
}
function Metric({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'up' | 'down' }) {
  return (
    <Card className="flex min-h-[132px] flex-col justify-between">
      <Label>{label}</Label>
      <div>
        <div className={`text-[30px] font-semibold leading-none tracking-tight tabular-nums ${tone === 'up' ? 'text-emerald-500 dark:text-emerald-300' : tone === 'down' ? 'text-rose-500 dark:text-rose-300' : ''}`}>{value}</div>
        {hint && <div className="mt-1.5 text-[13px] opacity-55">{hint}</div>}
      </div>
    </Card>
  );
}

function MonthCalendar({ byDay }: { byDay: Map<string, number> }) {
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  const first = new Date(y, m, 1);
  const lead = (first.getDay() + 6) % 7;
  const days = new Date(y, m + 1, 0).getDate();
  const cells: Array<{ d: number; key: string } | null> = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => ({ d: i + 1, key: dayKey(new Date(y, m, i + 1).getTime()) }))];
  const maxAbs = Math.max(1, ...[...byDay.values()].map(Math.abs));
  return (
    <Card>
      <div className="mb-4 flex items-baseline justify-between">
        <Label>Kalendář</Label>
        <span className="text-sm font-medium capitalize opacity-70">{MONTHS[m]} {y}</span>
      </div>
      <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-semibold opacity-45">
        {['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'].map(d => <div key={d}>{d}</div>)}
      </div>
      <div className="mt-1.5 grid grid-cols-7 gap-1.5">
        {cells.map((c, i) => {
          if (!c) return <div key={`e${i}`} />;
          const v = byDay.get(c.key);
          const a = v ? 0.5 + 0.45 * Math.min(1, Math.abs(v) / maxAbs) : 0;
          const bg = v == null ? undefined : v > 0 ? `rgba(52,211,153,${a})` : v < 0 ? `rgba(251,113,133,${a})` : 'rgba(148,163,184,.3)';
          const today = c.d === now.getDate();
          return (
            <div key={c.key} title={v != null ? signed(v) : undefined}
              className={`grid aspect-square place-items-center rounded-xl text-[12px] tabular-nums ${v == null ? 'bg-current/5 opacity-60' : 'font-semibold'} ${today ? 'ring-2 ring-current/40' : ''}`}
              style={bg ? { background: bg } : undefined}>
              {c.d}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function Weekdays({ values }: { values: number[] }) {
  const maxAbs = Math.max(1, ...values.map(Math.abs));
  return (
    <Card>
      <Label>Podle dne v týdnu</Label>
      <div className="mt-5 flex h-[150px] items-stretch gap-3">
        {values.map((v, i) => {
          const hgt = Math.max(4, (Math.abs(v) / maxAbs) * 50);
          return (
            <div key={i} className="relative flex flex-1 flex-col items-center">
              <div className="relative w-full flex-1">
                <div className="absolute inset-x-0 top-1/2 h-px bg-current opacity-15" />
                <div className="absolute left-1/2 w-[clamp(14px,40%,34px)] -translate-x-1/2 rounded-full" title={signed(v)}
                  style={{ height: `${hgt}%`, ...(v >= 0 ? { bottom: '50%' } : { top: '50%' }), background: v >= 0 ? 'linear-gradient(180deg,#6ee7b7,#10b981)' : 'linear-gradient(0deg,#fda4af,#f43f5e)' }} />
              </div>
              <div className="mt-2 text-[12px] font-semibold opacity-55">{WEEKDAYS[i]}</div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function Sides({ long, short }: { long: { count: number; pnl: number; wins: number }; short: { count: number; pnl: number; wins: number } }) {
  const total = Math.max(1, long.count + short.count);
  const row = (name: string, s: typeof long, color: string) => (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-semibold">{name}</span>
        <span className={`tabular-nums font-semibold ${s.pnl >= 0 ? 'text-emerald-500 dark:text-emerald-300' : 'text-rose-500 dark:text-rose-300'}`}>{signed(s.pnl)}</span>
      </div>
      <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-current/10">
        <div className="h-full rounded-full" style={{ width: `${(s.count / total) * 100}%`, background: color, transition: 'width .8s cubic-bezier(.2,.8,.2,1)' }} />
      </div>
      <div className="mt-1.5 text-[12px] opacity-55">{s.count} obchodů · úspěšnost {s.count ? Math.round((s.wins / s.count) * 100) : 0} %</div>
    </div>
  );
  return (
    <Card className="flex flex-col gap-5">
      <Label>Long vs. Short</Label>
      {row('Long', long, 'linear-gradient(90deg,#818cf8,#22d3ee)')}
      {row('Short', short, 'linear-gradient(90deg,#f472b6,#fb923c)')}
    </Card>
  );
}

function RecentTrades({ trades, onOpen }: { trades: Trade[]; onOpen: (t: Trade) => void }) {
  return (
    <Card className="!p-3 sm:!p-4">
      <div className="px-2 pb-2 pt-1"><Label>Poslední obchody</Label></div>
      {trades.length === 0 && <div className="px-2 py-6 text-sm opacity-50">Zatím žádné obchody</div>}
      <ul className="flex flex-col">
        {trades.map(t => (
          <li key={String(t.id)}>
            <button type="button" onClick={() => onOpen(t)} className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left transition-colors hover:bg-current/[0.06]">
              <span className={`grid size-9 shrink-0 place-items-center rounded-full text-[11px] font-bold ${t.direction === 'Long' ? 'bg-indigo-500/20 text-indigo-600 dark:text-indigo-300' : 'bg-pink-500/20 text-pink-600 dark:text-pink-300'}`}>
                {t.direction === 'Long' ? 'L' : 'S'}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{t.instrument || t.symbol || 'Obchod'}{t.signal ? ` · ${t.signal}` : ''}</span>
                <span className="block text-[12px] opacity-50">{new Date(tradeTime(t)).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
              </span>
              <span className={`text-sm font-semibold tabular-nums ${t.pnl > 0 ? 'text-emerald-500 dark:text-emerald-300' : t.pnl < 0 ? 'text-rose-500 dark:text-rose-300' : 'opacity-60'}`}>{signed(t.pnl)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Empty({ tab }: { tab: Tab }) {
  return (
    <div className="grid min-h-[60vh] place-items-center">
      <Card className="flex w-full max-w-sm flex-col items-center gap-3 py-10 text-center">
        <div className="opacity-60 [&_svg]:size-9">{ICONS[tab]}</div>
        <div className="text-xl font-semibold">{TAB_LABEL[tab]}</div>
        <div className="text-sm opacity-55">V ukázce zatím prázdné.</div>
      </Card>
    </div>
  );
}

function greeting() {
  const h = new Date().getHours();
  return h < 10 ? 'Dobré ráno' : h < 18 ? 'Dobrý den' : 'Dobrý večer';
}

export default function GlassStudio({ trades, userName, light, onExit }: { trades: Trade[]; userName?: string; light: boolean; onExit: () => void }) {
  const [tab, setTab] = useState<Tab>('home');
  const [period, setPeriod] = useState<Period>('month');
  const [open, setOpen] = useState<Trade | null>(null);
  const s = useStats(trades, period);

  useEffect(() => { window.scrollTo(0, 0); }, [tab]);

  const first = (userName || '').split(' ')[0];
  const today = new Date().toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="relative min-h-screen font-sans text-neutral-900 dark:text-white" style={{ colorScheme: light ? 'light' : 'dark' }}>
      <Backdrop light={light} />
      <div className="h-screen overflow-y-auto overscroll-contain">
        <div className="mx-auto w-full max-w-[1180px] px-4 pb-40 pt-[max(20px,env(safe-area-inset-top))] sm:px-8">
          <header className="flex flex-wrap items-center gap-x-3 gap-y-4 py-4">
            <div className="mr-auto min-w-0">
              <div className="text-[13px] font-medium capitalize opacity-55">{today}</div>
              <h1 className="text-[28px] font-semibold tracking-tight sm:text-[34px]">{greeting()}{first ? `, ${first}` : ''}</h1>
            </div>
            <GlassButton size="md" onClick={onExit} className="sm:order-last">Zpět</GlassButton>
            {tab === 'home' && (
              <div className="w-full sm:w-auto">
                <GlassTabs aria-label="Období" size="md" value={period} onValueChange={v => setPeriod(v as Period)}
                  options={[{ value: 'week', label: 'Týden' }, { value: 'month', label: 'Měsíc' }, { value: 'year', label: 'Rok' }, { value: 'all', label: 'Vše' }]} />
              </div>
            )}
          </header>

          {tab !== 'home' ? <Empty tab={tab} /> : (
            <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-12">
              <Card className="lg:col-span-8">
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <Label>Čistý výsledek</Label>
                    <div className={`mt-2 flex items-baseline gap-1 text-[44px] font-semibold leading-none tracking-tight tabular-nums sm:text-[56px] ${s.pnl >= 0 ? 'text-emerald-500 dark:text-emerald-300' : 'text-rose-500 dark:text-rose-300'}`}>
                      <span>{s.pnl > 0 ? '+' : s.pnl < 0 ? '−' : ''}</span>
                      <GlassCounter value={Math.round(Math.abs(s.pnl))} locales="cs-CZ" format={{ style: 'currency', currency: 'USD', maximumFractionDigits: 0 }} />
                    </div>
                    <div className="mt-2 text-sm opacity-55">{s.count} obchodů · {s.tradingDays} obchodních dní · {s.greenDays} v plusu</div>
                  </div>
                </div>
                <div className="mt-5"><EquityChart curve={s.curve} positive={s.pnl >= 0} /></div>
              </Card>

              <Card className="flex flex-col justify-between lg:col-span-4">
                <Label>Úspěšnost</Label>
                <div className="flex items-center gap-5">
                  <Ring value={s.winRate} />
                  <div>
                    <div className="text-[40px] font-semibold leading-none tabular-nums">{Math.round(s.winRate * 100)} %</div>
                    <div className="mt-1.5 text-[13px] opacity-55">ziskových z uzavřených</div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3 border-t border-current/10 pt-4 text-sm">
                  <div><div className="opacity-55">Zelené dny</div><div className="text-lg font-semibold tabular-nums">{s.tradingDays ? Math.round((s.greenDays / s.tradingDays) * 100) : 0} %</div></div>
                  <div><div className="opacity-55">Obchodů / den</div><div className="text-lg font-semibold tabular-nums">{s.tradingDays ? (s.count / s.tradingDays).toFixed(1).replace('.', ',') : '0'}</div></div>
                </div>
              </Card>

              <div className="grid grid-cols-2 gap-4 sm:gap-5 lg:col-span-12 lg:grid-cols-4">
                <Metric label="Profit factor" value={Number.isFinite(s.profitFactor) ? s.profitFactor.toFixed(2).replace('.', ',') : '∞'} hint="zisky / ztráty" tone={s.profitFactor >= 1 ? 'up' : 'down'} />
                <Metric label="Průměrné R" value={s.avgR == null ? '—' : `${s.avgR >= 0 ? '+' : '−'}${Math.abs(s.avgR).toFixed(2).replace('.', ',')} R`} hint="na obchod s rizikem" tone={s.avgR == null ? undefined : s.avgR >= 0 ? 'up' : 'down'} />
                <Metric label="Max. propad" value={usd(s.maxDd)} hint="od vrcholu" tone={s.maxDd > 0 ? 'down' : undefined} />
                <Metric label="Obchody" value={String(s.count)} hint={`${s.long.count} long · ${s.short.count} short`} />
              </div>

              <div className="lg:col-span-5"><MonthCalendar byDay={s.byDay} /></div>
              <div className="flex flex-col gap-4 sm:gap-5 lg:col-span-7">
                <Weekdays values={s.weekday} />
                <Sides long={s.long} short={s.short} />
              </div>
              <div className="lg:col-span-12"><RecentTrades trades={s.recent} onOpen={setOpen} /></div>
            </div>
          )}
        </div>
      </div>

      {/* Dock dole: navigace, výběr putuje jako skleněná čočka. */}
      <nav className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 pb-[max(18px,env(safe-area-inset-bottom))]">
        <GlassCard tint={0.8} blur={14} className="pointer-events-auto max-w-full !rounded-full !p-1 shadow-[0_18px_50px_rgba(0,0,0,0.35)]">
          <GlassTabs aria-label="Navigace" size="lg" value={tab} onValueChange={v => setTab(v as Tab)}
            className="!bg-transparent !p-0 [&_button]:!h-[58px] [&_button]:!px-3 sm:[&_button]:!px-4"
            options={(Object.keys(TAB_LABEL) as Tab[]).map(t => ({
              value: t,
              'aria-label': TAB_LABEL[t],
              label: <span className="flex flex-col items-center gap-1 text-[10px] font-semibold leading-none [&_svg]:!size-[22px]">{ICONS[t]}<span className="hidden min-[400px]:block">{TAB_LABEL[t]}</span></span>,
            }))} />
        </GlassCard>
      </nav>

      <GlassDialog open={open != null} onOpenChange={o => { if (!o) setOpen(null); }}>
        <GlassDialogContent>
          {open && <>
            <GlassDialogTitle>{open.instrument || open.symbol || 'Obchod'} · {open.direction}</GlassDialogTitle>
            <GlassDialogDescription>{new Date(tradeTime(open)).toLocaleString('cs-CZ')}</GlassDialogDescription>
            <div className="grid grid-cols-2 gap-4 py-2 text-sm">
              <div><div className="opacity-55">Výsledek</div><div className={`text-2xl font-semibold tabular-nums ${open.pnl >= 0 ? 'text-emerald-500 dark:text-emerald-300' : 'text-rose-500 dark:text-rose-300'}`}>{signed(open.pnl)}</div></div>
              <div><div className="opacity-55">Riziko</div><div className="text-2xl font-semibold tabular-nums">{open.riskAmount ? usd(open.riskAmount) : '—'}</div></div>
              <div><div className="opacity-55">Setup</div><div className="font-semibold">{open.signal || '—'}</div></div>
              <div><div className="opacity-55">Délka</div><div className="font-semibold">{open.duration || '—'}</div></div>
            </div>
            {open.notes && <p className="line-clamp-4 text-sm opacity-75">{open.notes}</p>}
            <GlassDialogFooter>
              <GlassDialogClose variant="solid">Zavřít</GlassDialogClose>
            </GlassDialogFooter>
          </>}
        </GlassDialogContent>
      </GlassDialog>
    </div>
  );
}
