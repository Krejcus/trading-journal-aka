// Náhled (13. 12.): záložka Risk vedle Kopírky a zobrazení limitů v LIVE grafu, ve stylu Liquid Glass UI.
// Jen ukázka se smyšlenými daty: nic se neukládá ani neposílá, žádný příkaz (INV-UI-01).
// Pravidla skla: sklo jen na ovládání (záložky, přepínače, tlačítka, panely), nad grafem nic, datové plochy matné.
import '../../index.css';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { GlassCard } from '../../components/liquid-glass/glass-card';
import { GlassTabs } from '../../components/liquid-glass/glass-tabs';
import { GlassCounter } from '../../components/liquid-glass/glass-counter';
import { GlassSlideToConfirm } from '../../components/liquid-glass/glass-slide-to-confirm';
import { GlassActionButton } from '../../components/liquid-glass/glass-action-button';
import { GlassSelect } from '../../components/liquid-glass/glass-select';
import { GlassDateReel } from '../../components/liquid-glass/glass-date-reel';
import { GlassAccordion, GlassAccordionItem, GlassAccordionTrigger, GlassAccordionContent } from '../../components/liquid-glass/glass-accordion';
import { GlassToaster, toast } from '../../components/liquid-glass/glass-toast';
import { Switch } from '../../components/liquid-glass/controls/Switch';
import { Checkbox } from '../../components/liquid-glass/controls/Checkbox';
import { RangeSlider } from '../../components/liquid-glass/controls/RangeSlider';

const light = new URLSearchParams(location.search).get('theme') === 'light';
if (light) { document.documentElement.classList.remove('dark'); document.documentElement.classList.add('light-theme'); document.body.style.background = '#eef0f6'; }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const usd = (v: number) => (v < 0 ? '−' : '') + '$' + Math.abs(Math.round(v)).toLocaleString('cs-CZ');
const px = (v: number) => v.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* ---------- smyšlená data ---------- */
type Scn = 'free' | 'cool' | 'pause' | 'near' | 'lock';
const SCN: Array<{ value: Scn; label: string }> = [
  { value: 'free', label: 'Volno' }, { value: 'cool', label: 'Cooldown' }, { value: 'pause', label: 'Pauza' },
  { value: 'near', label: 'Blízko limitu' }, { value: 'lock', label: 'Zámek' },
];
interface Day { pnl: number; trades: number; streak: number; mllLeft: number; status: 'ok' | 'cool' | 'pause' | 'lock'; until?: string; note: string; bars: number; pos?: boolean; ghost?: boolean }
const DAY: Record<Scn, Day> = {
  free: { pnl: -120, trades: 2, streak: 1, mllLeft: 1640, status: 'ok', note: 'Long 4 MNQ otevřený. Čáry ukazují, kde by tě cena zastavila.', bars: 30, pos: true },
  cool: { pnl: -205, trades: 3, streak: 1, mllLeft: 1555, status: 'cool', note: 'Obchod se zavřel ve ztrátě. Další vstup jde až po cooldownu, SL a TP fungují dál.', bars: 33 },
  pause: { pnl: -330, trades: 4, streak: 2, mllLeft: 1430, status: 'pause', until: '16:48', note: 'Druhá ztráta v řadě spustila pauzu 20 minut. Po ní se obchod povolí sám.', bars: 36 },
  near: { pnl: -450, trades: 5, streak: 1, mllLeft: 1310, status: 'ok', note: 'Do denního limitu zbývá $150. Vstup se SL za $224 appka nepustí, menší ano.', bars: 40, ghost: true },
  lock: { pnl: -615, trades: 6, streak: 3, mllLeft: 1145, status: 'lock', until: 'konce session', note: 'Denní ztráta přešla $600. Den je zamčený do konce session, odemknout nejde.', bars: 44 },
};
const LIMIT = 600, MAXT = 6, START = '15:30';
let seed = 21;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const CANDLES: Array<{ o: number; h: number; l: number; c: number }> = [];
{ let p = 21430; const drift = [1,1,-1,0,2,1,-1,-2,-1,0,1,2,2,1,-1,-2,-2,-1,0,1,-1,-2,-1,0,1,1,0,-1,-2,-1,0,1,0,-1,-1,-2,0,1,1,0,-1,-1,0,-2,-1,0];
  for (let i = 0; i < 46; i++) { const o = p, c = o + drift[i] * 3 + (rnd() - 0.5) * 5; CANDLES.push({ o, c, h: Math.max(o, c) + rnd() * 4 + 0.5, l: Math.min(o, c) - rnd() * 4 - 0.5 }); p = c; } }
const tm = (i: number) => { const m = 30 + i * 2; return `${15 + Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };

/* ---------- pozadí (stojí, sklo láme jeho světla) ---------- */
function Backdrop() {
  return <div aria-hidden className="pointer-events-none fixed inset-0 -z-10" style={{ background: light
    ? 'radial-gradient(60% 50% at 12% 8%, #c7d2fe 0, transparent 60%), radial-gradient(50% 45% at 92% 18%, #fbcfe8 0, transparent 60%), radial-gradient(60% 50% at 70% 100%, #bae6fd 0, transparent 60%), #eef0f6'
    : 'radial-gradient(60% 50% at 10% 5%, #312e81 0, transparent 60%), radial-gradient(45% 40% at 95% 12%, #831843 0, transparent 62%), radial-gradient(60% 55% at 75% 105%, #0e7490 0, transparent 60%), #07080f' }} />;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null); const [w, setW] = useState(0);
  useLayoutEffect(() => { const el = ref.current; if (!el) return; const ro = new ResizeObserver(() => setW(el.clientWidth)); ro.observe(el); setW(el.clientWidth); return () => ro.disconnect(); }, []);
  return [ref, w] as const;
}

/* ---------- LIVE graf: matný, žádné sklo nad grafem ---------- */
function Chart({ scn, cool }: { scn: Scn; cool: number }) {
  const d = DAY[scn];
  const [ref, W] = useWidth<HTMLDivElement>();
  const H = W < 560 ? 340 : 440, padR = 74, padT = 14, padB = 26;
  const vis = CANDLES.slice(0, d.bars), n = 46;
  const hi = 21460, lo = 21338;
  const y = (v: number) => padT + (hi - v) / (hi - lo) * (H - padT - padB);
  const cw = Math.max(1, (W - padR - 8) / n), x = (i: number) => 8 + i * cw + cw / 2;
  const lastC = vis[vis.length - 1]?.c ?? 21400;
  const entry = 21412, sl = 21398, ppt = 8; // 4 MNQ × $2
  const lines: Array<{ v: number; label: string; color: string; dash?: string }> = [];
  if (d.pos) {
    lines.push({ v: entry, label: `Vstup ${px(entry)}`, color: '#60a5fa' });
    lines.push({ v: sl, label: `SL ${px(sl)} · ${usd(-(entry - sl) * ppt)}`, color: '#fb7185' });
    const lim = entry - (LIMIT + d.pnl) / ppt;
    lines.push({ v: lim, label: `Denní limit ${px(lim)}`, color: '#f59e0b', dash: '6 5' });
  }
  if (d.ghost) {
    lines.push({ v: lastC + 1, label: 'Nový vstup (náhled)', color: '#60a5fa', dash: '3 4' });
    lines.push({ v: lastC + 1 - 28, label: `SL by riskoval $224`, color: '#fb7185', dash: '3 4' });
    lines.push({ v: lastC + 1 - (LIMIT + d.pnl) / ppt, label: 'Kam až smí SL ($150)', color: '#f59e0b', dash: '6 5' });
  }
  const blocked = d.status !== 'ok' || d.ghost;
  const why = d.status === 'cool' ? `Cooldown ${Math.floor(cool / 60)}:${String(cool % 60).padStart(2, '0')}` : d.status === 'pause' ? `Pauza do ${d.until}` : d.status === 'lock' ? 'Den zamčený' : d.ghost ? 'SL nad zbytkem limitu' : '';
  const tone = d.status === 'lock' ? 'rose' : d.status === 'ok' ? 'emerald' : 'amber';
  const pillText = d.status === 'ok' ? 'Obchod povolen' : d.status === 'cool' ? `Cooldown ${why.slice(9)}` : d.status === 'pause' ? `Pauza do ${d.until}` : 'Den zamčený';
  const lockX = x(d.bars - 1) + cw / 2 + 2;
  const pauseFrom = 34, pauseTo = d.bars;
  return (
    <div ref={ref} className="relative overflow-hidden rounded-[22px] border border-white/10 bg-[#0b0d18] text-white" style={{ height: H }}>
      {W > 0 && <svg width={W} height={H} className="absolute inset-0" role="img" aria-label="Graf MNQ s limity">
        {[21340, 21360, 21380, 21400, 21420, 21440].map(v => <g key={v}><line x1={0} x2={W - padR} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,.05)" /><text x={W - padR + 8} y={y(v) + 4} fill="#7c88a3" fontSize="11">{v.toLocaleString('cs-CZ')}</text></g>)}
        {Array.from({ length: n }, (_, i) => i).filter(i => i % (W < 560 ? 12 : 6) === 0).map(i => <text key={i} x={x(i)} y={H - 8} fill="#7c88a3" fontSize="11" textAnchor="middle">{tm(i)}</text>)}
        {(scn === 'pause') && <g><rect x={x(pauseFrom) - cw / 2} y={padT} width={(pauseTo - pauseFrom) * cw} height={H - padT - padB} fill="#f59e0b" opacity=".1" /><text x={x(pauseFrom) - cw / 2 + 6} y={padT + 16} fill="#fbbf24" fontSize="11.5" fontWeight="700">Pauza 16:28–16:48</text></g>}
        {(scn === 'cool') && <rect x={x(d.bars - 1) + cw / 2} y={padT} width={cw * 2.5} height={H - padT - padB} fill="#818cf8" opacity=".1" />}
        {vis.map((c, i) => { const up = c.c >= c.o, col = up ? '#34d399' : '#fb7185'; return <g key={i}><line x1={x(i)} x2={x(i)} y1={y(c.h)} y2={y(c.l)} stroke={col} /><rect x={x(i) - cw * 0.32} y={y(Math.max(c.o, c.c))} width={cw * 0.64} height={Math.max(1, Math.abs(y(c.o) - y(c.c)))} fill={col} rx={1} /></g>; })}
        {lines.map(l => <g key={l.label}><line x1={0} x2={W - padR} y1={y(l.v)} y2={y(l.v)} stroke={l.color} strokeWidth={1.4} strokeDasharray={l.dash} /><rect x={W - padR + 2} y={y(l.v) - 9} width={padR - 4} height={18} rx={5} fill={l.color} /><text x={W - padR + 6} y={y(l.v) + 4} fill="#0b0d18" fontSize="10.5" fontWeight="800">{px(l.v).slice(0, 9)}</text><text x={W - padR - 8} y={y(l.v) - 6} fill={l.color} fontSize="11" fontWeight="700" textAnchor="end" style={{ paintOrder: 'stroke', stroke: '#0b0d18', strokeWidth: 4 }}>{l.label}</text></g>)}
        {d.pos && <text x={10} y={H - padB - 8} fill="#7c88a3" fontSize="11">MLL je {usd(d.mllLeft)} pod tebou, v grafu se nevejde (↓ {px(entry - d.mllLeft / ppt)})</text>}
        {scn === 'lock' && <g><line x1={lockX} x2={lockX} y1={padT} y2={H - padB} stroke="#fb7185" strokeWidth={2} strokeDasharray="5 4" /><rect x={lockX} y={padT} width={Math.max(0, W - padR - lockX)} height={H - padT - padB} fill="#fb7185" opacity=".08" /></g>}
      </svg>}
      <div className={`absolute left-3 top-3 flex items-center gap-2 rounded-full px-3 py-1.5 text-[12.5px] font-bold ${tone === 'emerald' ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30' : tone === 'amber' ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-400/35' : 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-400/40'}`}>
        <span className="size-2 rounded-full bg-current" />{pillText}
      </div>
      <div className="absolute bottom-9 right-[84px] flex flex-col items-end gap-1.5">
        {blocked && <div className="max-w-[260px] rounded-lg bg-[#12152a]/95 px-2.5 py-1.5 text-right text-[12px] font-semibold text-slate-300 ring-1 ring-white/10">{d.ghost ? 'Zmenši SL nebo kontrakty: s 2 MNQ by to prošlo.' : d.status === 'lock' ? 'Zavřít pozici jde, nový vstup ne.' : 'SL, TP a zavření fungují dál.'}</div>}
        <div className="flex gap-1.5">
          <button type="button" disabled={blocked} className="h-9 min-w-[78px] rounded-lg bg-blue-600 px-3 text-[13px] font-extrabold text-white disabled:opacity-30">Buy</button>
          <button type="button" disabled={blocked} className="h-9 min-w-[78px] rounded-lg bg-rose-600 px-3 text-[13px] font-extrabold text-white disabled:opacity-30">Sell</button>
        </div>
      </div>
    </div>
  );
}

/* lišta limitů nad grafem (matná, data) */
function Meter({ label, value, pct, color }: { label: string; value: string; pct: number; color: string }) {
  return <div className="min-w-0">
    <div className="flex items-baseline justify-between gap-2 text-[12px] font-semibold text-slate-400"><span className="truncate">{label}</span><b className="whitespace-nowrap text-[13px] text-white">{value}</b></div>
    <div className="mt-1.5 h-[5px] overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.min(100, pct)}%`, background: color }} /></div>
  </div>;
}
function RiskStrip({ scn, cool }: { scn: Scn; cool: number }) {
  const d = DAY[scn], loss = Math.max(0, -d.pnl), lp = loss / LIMIT * 100;
  const c = (p: number) => p >= 100 ? '#fb7185' : p >= 75 ? '#f59e0b' : '#818cf8';
  return <div className="grid grid-cols-2 gap-x-5 gap-y-3 rounded-[18px] border border-white/10 bg-[#0b0d18]/90 px-4 py-3 text-white sm:grid-cols-5">
    <Meter label="Ztráta dne" value={`${usd(-loss)} / $${LIMIT}`} pct={lp} color={c(lp)} />
    <Meter label="Do MLL" value={usd(d.mllLeft)} pct={(2000 - d.mllLeft) / 2000 * 100} color={c((2000 - d.mllLeft) / 2000 * 100)} />
    <Meter label="Obchody" value={`${d.trades} / ${MAXT}`} pct={d.trades / MAXT * 100} color={c(d.trades / MAXT * 100)} />
    <Meter label="Ztráty v řadě" value={`${d.streak} / 3`} pct={d.streak / 3 * 100} color={c(d.streak / 3 * 100)} />
    <Meter label="Cooldown" value={d.status === 'cool' ? `${Math.floor(cool / 60)}:${String(cool % 60).padStart(2, '0')}` : 'volno'} pct={d.status === 'cool' ? cool / 180 * 100 : 0} color="#818cf8" />
  </div>;
}

/* ---------- záložka Risk: sklo na ovládání ---------- */
function Panel({ title, hint, children, className = '' }: { title: string; hint?: string; children: React.ReactNode; className?: string }) {
  return <GlassCard className={`rounded-[28px] p-5 sm:p-6 ${className}`}>
    <h3 className="text-[17px] font-semibold tracking-tight">{title}</h3>
    {hint && <p className="mt-1 text-[13.5px] opacity-60">{hint}</p>}
    <div className="mt-4 flex flex-col gap-4">{children}</div>
  </GlassCard>;
}
function Row({ children }: { children: React.ReactNode }) { return <div className="flex flex-wrap items-center justify-between gap-3">{children}</div>; }
const ACTION = [{ value: 'pause', label: 'Pauza' }, { value: 'lock', label: 'Zámek' }];

interface Acc { id: string; name: string; firm: string; mllLeft: number; dll: number | null; own: number; buffer: number; on: string; max: number }
const ACCS: Acc[] = [
  { id: 'a1', name: 'Lucid Flex 50K •001', firm: 'Vedoucí účet', mllLeft: 1640, dll: 1000, own: 600, buffer: 300, on: 'cut', max: 4 },
  { id: 'a2', name: 'Lucid Flex 50K •002', firm: 'Kopie', mllLeft: 1715, dll: 1000, own: 450, buffer: 300, on: 'cut', max: 4 },
  { id: 'a3', name: 'Lucid Flex 50K •003', firm: 'Kopie', mllLeft: 610, dll: 1000, own: 200, buffer: 250, on: 'close', max: 2 },
  { id: 'a4', name: 'Apex 50K •117', firm: 'Kopie', mllLeft: 1150, dll: null, own: 400, buffer: 300, on: 'cut', max: 3 },
];

function RiskTab() {
  const [dayOn, setDayOn] = useState(true);
  const [limit, setLimit] = useState(600);
  const [limAct, setLimAct] = useState('lock');
  const [goalOn, setGoalOn] = useState(false);
  const [goal, setGoal] = useState(900);
  const [maxT, setMaxT] = useState(6);
  const [streak, setStreak] = useState(2);
  const [streakAct, setStreakAct] = useState('pause');
  const [pauseMin, setPauseMin] = useState(20);
  const [coolOn, setCoolOn] = useState(true);
  const [coolWhen, setCoolWhen] = useState('loss');
  const [coolMin, setCoolMin] = useState(3);
  const [coolDouble, setCoolDouble] = useState(true);
  const [from, setFrom] = useState<string | null>('15:30');
  const [to, setTo] = useState<string | null>('18:00');
  const [lockEnd, setLockEnd] = useState(true);
  const [news, setNews] = useState(true);
  const [manual, setManual] = useState(true);
  const [accs, setAccs] = useState(ACCS);
  const setAcc = (id: string, p: Partial<Acc>) => setAccs(a => a.map(x => x.id === id ? { ...x, ...p } : x));

  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
      <Panel className="lg:col-span-5" title="Dnes" hint="Co zbývá, než tě appka zastaví.">
        <div className="flex items-end justify-between gap-3">
          <div><div className="text-[13px] opacity-60">Do denního limitu zbývá</div>
            <div className="text-[40px] font-semibold leading-none tracking-tight tabular-nums">$<GlassCounter value={limit - 120} locales="cs-CZ" /></div></div>
          <span className="flex items-center gap-2 rounded-full bg-emerald-500/15 px-3 py-1.5 text-[13px] font-bold text-emerald-600 ring-1 ring-emerald-400/30 dark:text-emerald-300"><span className="size-2 rounded-full bg-current" />Obchod povolen</span>
        </div>
        <div className="grid grid-cols-2 gap-3 text-[13.5px]">
          <div className="rounded-2xl bg-black/5 p-3 dark:bg-white/5"><div className="opacity-60">Obchody</div><b className="text-[18px] tabular-nums">2 / {maxT}</b></div>
          <div className="rounded-2xl bg-black/5 p-3 dark:bg-white/5"><div className="opacity-60">Ztráty v řadě</div><b className="text-[18px] tabular-nums">1 / {streak + 1}</b></div>
          <div className="rounded-2xl bg-black/5 p-3 dark:bg-white/5"><div className="opacity-60">Nejblíž MLL</div><b className="text-[18px] tabular-nums">•003 · $610</b></div>
          <div className="rounded-2xl bg-black/5 p-3 dark:bg-white/5"><div className="opacity-60">Okno</div><b className="text-[18px] tabular-nums">{(from ?? '').slice(-5)}–{(to ?? '').slice(-5)}</b></div>
        </div>
      </Panel>

      <Panel className="lg:col-span-7" title="Denní limity" hint="Platí pro vstupy z grafu i pro kopírku. Výstupy, SL a TP nikdy neblokují.">
        <Row><Switch label="Hlídat limity dne" checked={dayOn} onChange={setDayOn} color="#22c55e" /><span className="text-[13px] opacity-60">od zapnutí kopírky jdou jen zpřísnit</span></Row>
        <RangeSlider label={`Max ztráta dne: $${limit}`} value={limit} onChange={setLimit} min={100} max={1000} step={25} color="#f43f5e" />
        <Row><span className="text-[14px] font-medium">Při dosažení</span><GlassTabs aria-label="Akce při denní ztrátě" size="sm" value={limAct} onValueChange={setLimAct} options={ACTION} /></Row>
        <RangeSlider label={`Ztrátové obchody v řadě: ${streak}`} value={streak} onChange={setStreak} min={1} max={5} step={1} color="#f59e0b" />
        <Row><span className="text-[14px] font-medium">Pak</span><GlassTabs aria-label="Akce po ztrátách v řadě" size="sm" value={streakAct} onValueChange={setStreakAct} options={ACTION} /></Row>
        <Row>{streakAct === 'pause' && <div className="w-full max-w-[220px]"><GlassSelect label="Na jak dlouho" value={String(pauseMin)} onValueChange={v => setPauseMin(Number(v))} options={[10, 15, 20, 30, 45, 60].map(m => ({ value: String(m), label: `${m} min` }))} /></div>}</Row>
        <RangeSlider label={`Max obchodů za den: ${maxT}`} value={maxT} onChange={setMaxT} min={1} max={15} step={1} color="#818cf8" />
        <Row><Switch label="Zamknout den po dosažení zisku" checked={goalOn} onChange={setGoalOn} color="#22c55e" /></Row>
        {goalOn && <RangeSlider label={`Denní cíl: $${goal}`} value={goal} onChange={setGoal} min={200} max={3000} step={50} color="#22c55e" />}
      </Panel>

      <Panel className="lg:col-span-6" title="Cooldown po obchodu" hint="Krátká vynucená přestávka mezi obchody proti revenge vstupům.">
        <Switch label="Cooldown zapnutý" checked={coolOn} onChange={setCoolOn} color="#818cf8" />
        <Row><span className="text-[14px] font-medium">Kdy</span><GlassTabs aria-label="Kdy cooldown" size="sm" value={coolWhen} onValueChange={setCoolWhen} options={[{ value: 'all', label: 'Po každém' }, { value: 'loss', label: 'Jen po ztrátě' }]} /></Row>
        <RangeSlider label={`Délka: ${coolMin} min`} value={coolMin} onChange={setCoolMin} min={1} max={15} step={1} color="#818cf8" />
        <Checkbox label="Po druhé ztrátě dvojnásobný" description={`Tedy ${coolMin * 2} min`} checked={coolDouble} onChange={setCoolDouble} color="#818cf8" />
      </Panel>

      <Panel className="lg:col-span-6" title="Obchodní okno" hint="Mimo okno nové vstupy nejdou.">
        <div className="grid grid-cols-2 gap-4">
          <div><div className="mb-2 text-[13px] opacity-60">Od</div><GlassDateReel mode="time" aria-label="Začátek okna" value={from} onValueChange={v => setFrom(v as string | null)} minuteStep={5} hourCycle={24} locale="cs-CZ" /></div>
          <div><div className="mb-2 text-[13px] opacity-60">Do</div><GlassDateReel mode="time" aria-label="Konec okna" value={to} onValueChange={v => setTo(v as string | null)} minuteStep={5} hourCycle={24} locale="cs-CZ" /></div>
        </div>
        <Checkbox label="Po konci okna zamknout den" checked={lockEnd} onChange={setLockEnd} color="#f43f5e" />
        <Checkbox label="Bez vstupů 2 min před a po zprávách" description="Podle vrstvy zpráv v grafu (CPI, FOMC, NFP…)" checked={news} onChange={setNews} color="#f59e0b" />
      </Panel>

      <Panel className="lg:col-span-12" title="Účty: MLL, DLL a tvůj vlastní limit" hint="Limity propky čte appka z Rithmicu. Tvůj limit musí být přísnější. Účet, který ho dosáhne, vypadne z kopírování a ostatní jedou dál.">
        <GlassAccordion variant="tiles" defaultValue={['a3']}>
          {accs.map(a => (
            <GlassAccordionItem key={a.id} value={a.id}>
              <GlassAccordionTrigger>
                <span className="flex w-full flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="font-semibold">{a.name}</span><span className="text-[13px] opacity-55">{a.firm}</span>
                  <span className="ml-auto flex gap-4 text-[13px] tabular-nums"><span><span className="opacity-55">Do MLL </span><b className={a.mllLeft < 800 ? 'text-amber-500 dark:text-amber-300' : ''}>{usd(a.mllLeft)}</b></span><span><span className="opacity-55">DLL </span><b>{a.dll ? usd(a.dll) : 'nemá'}</b></span><span><span className="opacity-55">Tvůj </span><b>{usd(a.own)}</b></span></span>
                </span>
              </GlassAccordionTrigger>
              <GlassAccordionContent>
                <div className="grid grid-cols-1 gap-4 py-2 md:grid-cols-2">
                  <RangeSlider label={`Vlastní max ztráta dne: $${a.own}`} value={a.own} onChange={v => setAcc(a.id, { own: v })} min={50} max={a.dll ?? 1000} step={25} color="#f43f5e" />
                  <RangeSlider label={`Rezerva nad MLL: $${a.buffer}`} value={a.buffer} onChange={v => setAcc(a.id, { buffer: v })} min={0} max={1000} step={50} color="#f59e0b" />
                  <div className="w-full max-w-xs"><GlassSelect label="Při dosažení" value={a.on} onValueChange={v => setAcc(a.id, { on: v })} options={[{ value: 'cut', label: 'Vyřadit z kopírky' }, { value: 'close', label: 'Zavřít kopii a vyřadit' }]} /></div>
                  <RangeSlider label={`Max kontraktů: ${a.max}`} value={a.max} onChange={v => setAcc(a.id, { max: v })} min={1} max={10} step={1} color="#818cf8" />
                </div>
                <p className="text-[13px] opacity-60">Rezerva nad MLL: když do MLL zbývá méně než ${a.buffer}, nové vstupy na tomhle účtu stojí. Vstup, jehož SL by šel přes zbytek limitu, appka nepustí.</p>
              </GlassAccordionContent>
            </GlassAccordionItem>
          ))}
        </GlassAccordion>
      </Panel>

      <Panel className="lg:col-span-6" title="Zámek dne" hint="Když cítíš tilt, zamkni den sám. Odemknout nejde až do konce session.">
        <GlassSlideToConfirm pendingLabel="Zamykám den" successLabel="Den zamčený" onConfirm={async () => { await wait(1200); toast('Den zamčený do konce session', { description: 'V ukázce se nic neposlalo' }); }}>Posuň a zamkni den</GlassSlideToConfirm>
      </Panel>

      <Panel className="lg:col-span-6" title="Uložit" hint="Pravidla hlídá služba na Macu, ne obrazovka. Platí od dalšího vstupu.">
        <Checkbox label="Pravidla platí i pro obchod z grafu bez kopírky" checked={manual} onChange={setManual} color="#22c55e" />
        <div><GlassActionButton material="tinted" className="bg-emerald-500 text-white" pendingLabel="Ukládám" successLabel="Uloženo"
          onAction={async () => { await wait(1100); toast.success('Pravidla uložená', { description: `Max ztráta $${limit}, ${maxT} obchodů, cooldown ${coolOn ? coolMin + ' min' : 'vypnutý'}` }); }}>Uložit pravidla</GlassActionButton></div>
      </Panel>
    </div>
  );
}

/* ---------- appka ---------- */
function App() {
  const [tab, setTab] = useState('risk');
  const [scn, setScn] = useState<Scn>('free');
  const [cool, setCool] = useState(164);
  useEffect(() => { if (scn !== 'cool') return; setCool(164); const t = setInterval(() => setCool(c => (c > 1 ? c - 1 : 180)), 1000); return () => clearInterval(t); }, [scn]);
  return (
    <div className="relative min-h-screen font-sans text-neutral-900 dark:text-white" style={{ colorScheme: light ? 'light' : 'dark' }}>
      <Backdrop />
      <div className="mx-auto w-full max-w-[1180px] px-4 pb-24 pt-[max(18px,env(safe-area-inset-top))] sm:px-8">
        <header className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3">
          <div className="mr-auto min-w-0"><div className="text-[13px] font-medium opacity-55">LIVE · ukázka se smyšlenými daty</div>
            <h1 className="text-[28px] font-semibold tracking-tight sm:text-[34px]">Risk a limity</h1></div>
          <GlassCard tint={0.8} blur={14} className="!rounded-full !p-1">
            <GlassTabs aria-label="LIVE" size="md" value={tab} onValueChange={setTab} className="!bg-transparent !p-0"
              options={[{ value: 'chart', label: 'Graf' }, { value: 'copier', label: 'Kopírka' }, { value: 'risk', label: 'Risk' }]} />
          </GlassCard>
        </header>

        {tab === 'risk' && <RiskTab />}

        {tab === 'chart' && <div className="flex flex-col gap-4">
          <div className="-mx-4 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
            <GlassTabs aria-label="Situace" size="sm" value={scn} onValueChange={v => setScn(v as Scn)} options={SCN} />
          </div>
          <p className="text-[14.5px] opacity-75">{DAY[scn].note}</p>
          <RiskStrip scn={scn} cool={cool} />
          <Chart scn={scn} cool={cool} />
          <p className="text-[13px] opacity-55">Nad grafem není sklo: graf a lišta limitů zůstávají matné kvůli plynulosti. Stav vlevo nahoře je vidět i v telefonu, tlačítka se zamknou s důvodem.</p>
        </div>}

        {tab === 'copier' && <GlassCard className="rounded-[28px] p-6">
          <h3 className="text-[17px] font-semibold">Kopírka</h3>
          <p className="mt-2 max-w-[62ch] text-[14px] opacity-70">Tahle záložka zůstává, jak je. Nově u každého účtu přibude štítek stavu z Risku: „Kopíruje“, „Jen výstupy“ při pauze, „Vyřazen do konce session“ po jeho limitu a „Zamčeno“ při zámku dne. Nastavení limitů je jen v záložce Risk.</p>
        </GlassCard>}
      </div>
      <GlassToaster />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
