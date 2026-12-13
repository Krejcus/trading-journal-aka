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
import { GlassButton } from '../../components/liquid-glass/glass-button';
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
type Win = { id: number; from: string; to: string };
const DEFAULT_WINS: Win[] = [{ id: 1, from: '15:30', to: '17:00' }, { id: 2, from: '19:30', to: '21:00' }];
const toIdx = (t: string) => { const [h, m] = t.split(':').map(Number); return (h * 60 + m - (15 * 60 + 30)) / 2; };
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const LockIcon = ({ size = 14 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><rect x="5" y="11" width="14" height="10" rx="2.5" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>;

function Ring({ pct, color, size = 64, children }: { pct: number; color: string; size?: number; children?: React.ReactNode }) {
  const r = size / 2 - 5, c = 2 * Math.PI * r;
  return <div className="relative shrink-0" style={{ width: size, height: size }}>
    <svg width={size} height={size} className="-rotate-90"><circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,.1)" strokeWidth="6" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round" strokeDasharray={`${c * Math.min(1, pct)} ${c}`} style={{ transition: 'stroke-dasharray .7s cubic-bezier(.2,.8,.2,1)' }} /></svg>
    <div className="absolute inset-0 grid place-items-center text-center leading-none">{children}</div>
  </div>;
}
function Dots({ n, of, color }: { n: number; of: number; color: string }) {
  return <span className="flex gap-1">{Array.from({ length: of }, (_, i) => <span key={i} className="size-[9px] rounded-full" style={{ background: i < n ? color : 'rgba(255,255,255,.14)' }} />)}</span>;
}
const tone = (p: number) => p >= 1 ? '#fb7185' : p >= 0.75 ? '#fbbf24' : '#a5b4fc';

/* panel limitů v rohu grafu (matný, ne sklo) */
function RiskHud({ scn, cool, inline }: { scn: Scn; cool: number; inline?: boolean }) {
  const d = DAY[scn], loss = Math.max(0, -d.pnl), p = loss / LIMIT;
  return <div className={`${inline ? '' : 'absolute right-[84px] top-3'} flex items-center gap-4 rounded-[20px] bg-[#10132a]/90 px-4 py-3 text-white shadow-[0_18px_40px_-20px_rgba(0,0,0,.8)] ring-1 ring-white/10`}>
    <Ring pct={p} color={tone(p)}><div><div className="text-[13px] font-bold tabular-nums">{usd(-loss)}</div><div className="mt-0.5 text-[10px] text-slate-400">z ${LIMIT}</div></div></Ring>
    <div className="grid gap-y-1.5 text-[12px]" style={{ gridTemplateColumns: 'auto auto', columnGap: 14 }}>
      <span className="text-slate-400">Do MLL</span><b className="tabular-nums">{usd(d.mllLeft)}</b>
      <span className="text-slate-400">Obchody</span><span className="flex items-center gap-2"><Dots n={d.trades} of={MAXT} color={tone(d.trades / MAXT)} /></span>
      <span className="text-slate-400">Ztráty v řadě</span><span className="flex items-center gap-2"><Dots n={d.streak} of={3} color={tone(d.streak / 3)} /></span>
      <span className="text-slate-400">Cooldown</span><b className={`tabular-nums ${d.status === 'cool' ? 'text-indigo-300' : 'text-slate-300'}`}>{d.status === 'cool' ? mmss(cool) : 'volno'}</b>
    </div>
  </div>;
}

function Chart({ scn, cool, wins }: { scn: Scn; cool: number; wins: Win[] }) {
  const d = DAY[scn];
  const [ref, W] = useWidth<HTMLDivElement>();
  const narrow = W < 640;
  const H = narrow ? 360 : 480, padR = 76, padT = narrow ? 50 : 132, padB = 28;
  const vis = CANDLES.slice(0, d.bars), n = 60;
  const hi = 21452, lo = 21336;
  const y = (v: number) => padT + (hi - v) / (hi - lo) * (H - padT - padB);
  const cw = Math.max(1, (W - padR - 8) / n), x = (i: number) => 8 + i * cw + cw / 2, xl = (i: number) => 8 + i * cw;
  const lastC = vis[vis.length - 1]?.c ?? 21400;
  const entry = 21412, sl = 21398, ppt = 8;
  type L = { v: number; tag: string; label: string; color: string; dash?: string; zone?: boolean };
  const lines: L[] = [];
  if (d.pos) {
    const lim = entry - (LIMIT + d.pnl) / ppt;
    lines.push({ v: entry, tag: 'VSTUP', label: 'Long 4 MNQ', color: '#60a5fa' });
    lines.push({ v: sl, tag: 'SL', label: usd(-(entry - sl) * ppt), color: '#fb7185' });
    lines.push({ v: lim, tag: 'LIMIT', label: `Denní limit · zbývá ${usd(LIMIT + d.pnl)}`, color: '#fbbf24', dash: '7 5', zone: true });
  }
  if (d.ghost) {
    const e = lastC + 1, lim = e - (LIMIT + d.pnl) / ppt;
    lines.push({ v: e, tag: 'NÁHLED', label: 'Nový vstup 4 MNQ', color: '#60a5fa', dash: '3 4' });
    lines.push({ v: lim, tag: 'LIMIT', label: 'SL nejníž sem ($150)', color: '#fbbf24', dash: '7 5', zone: true });
    lines.push({ v: e - 28, tag: 'SL', label: '$224 · přes limit', color: '#fb7185', dash: '3 4' });
  }
  const blocked = d.status !== 'ok' || !!d.ghost;
  const st = d.status === 'ok' ? (d.ghost ? { c: 'amber', t: 'Blízko denního limitu', s: `zbývá ${usd(LIMIT + d.pnl)}` } : { c: 'emerald', t: 'Obchod povolen', s: `okno do ${wins[0]?.to ?? ''}` })
    : d.status === 'cool' ? { c: 'indigo', t: 'Cooldown po ztrátě', s: `ještě ${mmss(cool)}` }
    : d.status === 'pause' ? { c: 'amber', t: `Pauza do ${d.until}`, s: '2 ztráty v řadě' } : { c: 'rose', t: 'Den zamčený', s: 'do konce session' };
  const pill = { emerald: 'from-emerald-400/25 to-emerald-500/5 text-emerald-200 ring-emerald-300/30', amber: 'from-amber-400/25 to-amber-500/5 text-amber-100 ring-amber-300/35', indigo: 'from-indigo-400/30 to-indigo-500/5 text-indigo-100 ring-indigo-300/35', rose: 'from-rose-500/30 to-rose-600/5 text-rose-100 ring-rose-300/40' }[st.c];
  const lockX = x(d.bars - 1) + cw / 2 + 2;
  const btnSub = d.status === 'cool' ? mmss(cool) : d.status === 'pause' ? `do ${d.until}` : d.status === 'lock' ? 'zamčeno' : d.ghost ? 'SL přes limit' : '';
  const off: Array<[number, number, string]> = [];
  const sorted = [...wins].sort((a, b) => toIdx(a.from) - toIdx(b.from));
  let cur = 0;
  for (const w of sorted) { const f = toIdx(w.from); if (f > cur + 0.01) off.push([cur, f, `Mimo okno · další od ${w.from}`]); cur = Math.max(cur, toIdx(w.to)); }
  if (cur < n) off.push([cur, n, 'Mimo okno · konec dne']);
  return (
    <div>
      <div ref={ref} className="relative overflow-hidden rounded-[24px] text-white ring-1 ring-white/10" style={{ height: H, background: 'linear-gradient(180deg,#0d1022 0%,#090b16 100%)' }}>
        {W > 0 && <svg width={W} height={H} className="absolute inset-0" role="img" aria-label="Graf MNQ s limity">
          <defs>
            <pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke="rgba(255,255,255,.1)" strokeWidth="2" /></pattern>
            <pattern id="hatchR" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="rgba(251,113,133,.16)" strokeWidth="2.5" /></pattern>
            <linearGradient id="zone" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fb7185" stopOpacity=".22" /><stop offset="1" stopColor="#fb7185" stopOpacity="0" /></linearGradient>
            <linearGradient id="pz" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#fbbf24" stopOpacity=".16" /><stop offset="1" stopColor="#fbbf24" stopOpacity=".04" /></linearGradient>
          </defs>
          {[21340, 21360, 21380, 21400, 21420, 21440].map(v => <g key={v}><line x1={0} x2={W - padR} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,.045)" /><text x={W - padR + 10} y={y(v) + 4} fill="#64708c" fontSize="11">{v.toLocaleString('cs-CZ')}</text></g>)}
          {Array.from({ length: n }, (_, i) => i).filter(i => i % (narrow ? 15 : 5) === 0).map(i => <text key={i} x={x(i)} y={H - 9} fill="#64708c" fontSize="11" textAnchor="middle">{tm(i)}</text>)}
          {off.map(([a, b2, t], k) => { const x0 = xl(Math.max(0, a)), x1 = xl(Math.min(n, b2)); if (x1 - x0 < 2) return null; return <g key={k}><rect x={x0} y={0} width={x1 - x0} height={H - padB} fill="url(#hatch)" /><rect x={x0} y={0} width={x1 - x0} height={H - padB} fill="rgba(0,0,0,.18)" />{x1 - x0 > 60 && <text x={(x0 + x1) / 2} y={narrow ? padT + 8 : padT + 22} fill="#8b95ad" fontSize="11" fontWeight="600" textAnchor="middle">{t}</text>}</g>; })}
          {scn === 'pause' && <g><rect x={xl(34)} y={0} width={(d.bars - 34) * cw} height={H - padB} fill="url(#pz)" /><line x1={xl(34)} x2={xl(34)} y1={0} y2={H - padB} stroke="#fbbf24" strokeOpacity=".5" strokeDasharray="3 4" /></g>}
          {scn === 'cool' && <rect x={xl(d.bars)} y={0} width={cw * 3} height={H - padB} fill="#818cf8" opacity=".12" rx={4} />}
          {lines.filter(l => l.zone).map(l => <rect key={'z' + l.tag} x={0} y={y(l.v)} width={W - padR} height={Math.max(0, H - padB - y(l.v))} fill="url(#zone)" />)}
          {vis.map((c, i) => { const up = c.c >= c.o, col = up ? '#2dd4bf' : '#fb7185'; return <g key={i}><line x1={x(i)} x2={x(i)} y1={y(c.h)} y2={y(c.l)} stroke={col} strokeOpacity=".9" /><rect x={x(i) - cw * 0.3} y={y(Math.max(c.o, c.c))} width={cw * 0.6} height={Math.max(1.5, Math.abs(y(c.o) - y(c.c)))} fill={col} rx={1.5} /></g>; })}
          {lines.map(l => { const yy = y(l.v), lw = l.tag.length * 7 + 16; return <g key={l.tag + l.v}>
            <line x1={0} x2={W - padR} y1={yy} y2={yy} stroke={l.color} strokeWidth={1.5} strokeDasharray={l.dash} strokeOpacity=".95" />
            <g transform={`translate(12,${yy - 11})`}><rect width={lw} height={22} rx={11} fill={l.color} /><text x={lw / 2} y={15} fill="#0b0d18" fontSize="10" fontWeight="800" textAnchor="middle" letterSpacing=".04em">{l.tag}</text>
              <text x={lw + 8} y={15} fill={l.color} fontSize="12" fontWeight="700" style={{ paintOrder: 'stroke', stroke: '#0b0d18', strokeWidth: 4 }}>{l.label}</text></g>
            <rect x={W - padR + 4} y={yy - 11} width={padR - 8} height={22} rx={8} fill={l.color} /><text x={W - padR / 2} y={yy + 4} fill="#0b0d18" fontSize="11" fontWeight="800" textAnchor="middle">{px(l.v).replace(/,\d+$/, m => m)}</text>
          </g>; })}
          {d.pos && <text x={14} y={H - padB - 10} fill="#8b95ad" fontSize="11.5">↓ MLL {px(entry - d.mllLeft / ppt)} · {usd(d.mllLeft)} pod tebou</text>}
          {scn === 'lock' && <g><rect x={lockX} y={0} width={Math.max(0, W - padR - lockX)} height={H - padB} fill="url(#hatchR)" /><line x1={lockX} x2={lockX} y1={0} y2={H - padB} stroke="#fb7185" strokeWidth={2} /></g>}
        </svg>}
        <div className={`absolute left-3 top-3 flex items-center gap-2.5 rounded-2xl bg-gradient-to-br px-3 py-2 ring-1 ${pill}`}>
          {d.status === 'cool' ? <Ring pct={cool / 180} color="#a5b4fc" size={30} /> : d.status === 'lock' ? <LockIcon size={16} /> : <span className="relative flex size-2.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-40" /><span className="relative inline-flex size-2.5 rounded-full bg-current" /></span>}
          <div className="leading-tight"><div className="text-[13.5px] font-bold">{st.t}</div><div className="text-[11.5px] opacity-75">{st.s}</div></div>
        </div>
        {!narrow && <RiskHud scn={scn} cool={cool} />}
        {scn === 'lock' && <div className="absolute left-1/2 top-[70%] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-[#1a0d16]/90 px-5 py-3 text-center text-rose-100 ring-1 ring-rose-300/30"><div className="flex items-center justify-center gap-2 text-[15px] font-bold"><LockIcon /> Den zamčený</div><div className="mt-1 text-[12.5px] opacity-75">Ztráta dne {usd(d.pnl)} přešla limit ${LIMIT}. Zavřít pozici jde.</div></div>}
        <div className="absolute bottom-10 right-[86px] flex gap-2">
          {(['Buy', 'Sell'] as const).map(b => <button key={b} type="button" disabled={blocked} className={`flex h-11 min-w-[92px] flex-col items-center justify-center rounded-xl px-3 text-white shadow-[0_10px_24px_-12px_rgba(0,0,0,.9)] ${b === 'Buy' ? 'bg-gradient-to-b from-blue-500 to-blue-700' : 'bg-gradient-to-b from-rose-500 to-rose-700'} disabled:from-slate-700 disabled:to-slate-800 disabled:text-slate-300`}>
            <span className="flex items-center gap-1.5 text-[13.5px] font-extrabold">{blocked && <LockIcon size={12} />}{b}</span>{blocked && <span className="text-[10.5px] font-semibold opacity-80">{btnSub}</span>}</button>)}
        </div>
      </div>
      {narrow && <div className="mt-3"><RiskHud scn={scn} cool={cool} inline /></div>}
    </div>
  );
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

function RiskTab({ wins, setWins }: { wins: Win[]; setWins: React.Dispatch<React.SetStateAction<Win[]>> }) {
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
          <div className="rounded-2xl bg-black/5 p-3 dark:bg-white/5"><div className="opacity-60">Obchodní okna</div><b className="text-[15px] leading-snug tabular-nums">{wins.map(w => `${w.from}–${w.to}`).join(', ')}</b></div>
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

      <Panel className="lg:col-span-6" title="Obchodní okna" hint="Vstupy jdou jen uvnitř oken. Oken může být víc.">
        {wins.map((w, k) => (
          <div key={w.id} className="rounded-[22px] bg-black/5 p-3 dark:bg-white/5">
            <div className="mb-2 flex items-center justify-between"><b className="text-[14px]">Okno {k + 1} <span className="font-medium opacity-55">{w.from}–{w.to}</span></b>
              {wins.length > 1 && <GlassButton size="sm" onClick={() => setWins(ws => ws.filter(x => x.id !== w.id))}>Odebrat</GlassButton>}</div>
            <div className="grid grid-cols-2 gap-3">
              <div><div className="mb-1 text-[12.5px] opacity-60">Od</div><GlassDateReel mode="time" aria-label={`Okno ${k + 1} od`} value={w.from} onValueChange={v => v && setWins(ws => ws.map(x => x.id === w.id ? { ...x, from: String(v).slice(-5) } : x))} minuteStep={5} hourCycle={24} locale="cs-CZ" /></div>
              <div><div className="mb-1 text-[12.5px] opacity-60">Do</div><GlassDateReel mode="time" aria-label={`Okno ${k + 1} do`} value={w.to} onValueChange={v => v && setWins(ws => ws.map(x => x.id === w.id ? { ...x, to: String(v).slice(-5) } : x))} minuteStep={5} hourCycle={24} locale="cs-CZ" /></div>
            </div>
          </div>
        ))}
        {wins.length < 4 && <div><GlassButton size="sm" onClick={() => setWins(ws => [...ws, { id: Date.now(), from: '20:00', to: '21:00' }])}>+ Přidat okno</GlassButton></div>}
        <Checkbox label="Po konci posledního okna zamknout den" checked={lockEnd} onChange={setLockEnd} color="#f43f5e" />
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
  const [wins, setWins] = useState<Win[]>(DEFAULT_WINS);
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

        {tab === 'risk' && <RiskTab wins={wins} setWins={setWins} />}

        {tab === 'chart' && <div className="flex flex-col gap-4">
          <div className="-mx-4 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
            <GlassTabs aria-label="Situace" size="sm" value={scn} onValueChange={v => setScn(v as Scn)} options={SCN} />
          </div>
          <p className="text-[14.5px] opacity-75">{DAY[scn].note}</p>
          <Chart scn={scn} cool={cool} wins={wins} />
          <p className="text-[13px] opacity-55">Šrafované pruhy jsou mimo obchodní okna (nastavíš je v záložce Risk). Nad grafem není sklo, kvůli plynulosti zůstává matný.</p>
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
