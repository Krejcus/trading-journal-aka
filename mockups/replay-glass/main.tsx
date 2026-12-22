/**
 * Náhled: replay backtestu v Liquid Glass, „připravený k obchodování“. Samostatná stránka nad
 * vzorovými daty MNQ, bez přihlášení a bez zápisů, do appky nezapojená. Kreslení a indikátory jsou
 * stejné ovladače @getcandlekit/charts jako graf v appce.
 * Pravidlo skla z appky: oblé a skleněné = ovládání, hranaté a matné = data.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowDownRight, ArrowUpRight, Camera, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ClipboardList, Eye, EyeOff, Flag, FunctionSquare, Keyboard, Layers, Lock, LockOpen, Maximize2, Moon, Pause, Play, Search, Settings2, ShieldAlert, SkipForward, Sun, Target, Trash2, X, Rewind } from 'lucide-react';
import { DrawingEngine, type DrawingToolId } from '@getcandlekit/charts';
import { GlassButton } from '../../components/liquid-glass/glass-button';
import { GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassButtonGroupText } from '../../components/liquid-glass/glass-button-group';
import { GlassCard } from '../../components/liquid-glass/glass-card';
import { GlassCounter } from '../../components/liquid-glass/glass-counter';
import { GlassDialog, GlassDialogClose, GlassDialogContent, GlassDialogDescription, GlassDialogFooter, GlassDialogTitle } from '../../components/liquid-glass/glass-dialog';
import {
  GlassMenu, GlassMenuCheckboxItem, GlassMenuContent, GlassMenuGroup, GlassMenuItem, GlassMenuLabel, GlassMenuRadioGroup, GlassMenuRadioItem,
  GlassMenuSeparator, GlassMenuShortcut, GlassMenuTrigger,
} from '../../components/liquid-glass/glass-menu';
import { GlassPopover, GlassPopoverContent, GlassPopoverTitle, GlassPopoverTrigger } from '../../components/liquid-glass/glass-popover';
import { GlassSelect } from '../../components/liquid-glass/glass-select';
import { GlassSlideToConfirm } from '../../components/liquid-glass/glass-slide-to-confirm';
import { GlassTabs } from '../../components/liquid-glass/glass-tabs';
import { GlassToaster, toast } from '../../components/liquid-glass/glass-toast';
import { Switch } from '../../components/liquid-glass/controls/Switch';
import { Checkbox } from '../../components/liquid-glass/controls/Checkbox';
import { turnTheme } from '../../components/at-glass/themeTurn';
import { clock, fmtPrice, fmtR, fmtUsd, generateDay, POINT_VALUE, SUB, type Bar } from './data';
import { DAILY_STOP_R, Replay, START_BALANCE, type OrderType, type Side, type Trade } from './engine';
import { INDICATOR_DEFS, ReplayChart, type ActiveInd, type ChartHandle, type Hover, type LegendRow, type Overlays } from './Chart';
import * as Icons from './toolIcons';
import { MentorPanel, useMentor } from './mentor';
import { MentorLayer } from './ink';
import '../../index.css';
import './replay-glass.css';

type Theme = 'dark' | 'light';
const SPEEDS = ['1', '2', '5', '10', '25', '50'] as const;
const TFS = ['1', '3', '5', '15', '30', '60'] as const;
const tfLabel = (t: string) => (t === '60' ? '1h' : `${t}m`);
const SETUPS = [
  { value: 'dev-fvg5', label: 'Deviace → FVG 5m' },
  { value: 'fvg15', label: 'Návrat do FVG 15m' },
  { value: 'ifvg', label: 'Inverze FVG' },
  { value: 'absorpce', label: 'Absorpce' },
  { value: 'mimo', label: 'Mimo setup' },
];
const EMOTIONS = [{ value: 'klid', label: 'Klid' }, { value: 'nuda', label: 'Nuda' }, { value: 'fomo', label: 'FOMO' }, { value: 'msta', label: 'Msta' }] as const;
const RULES = ['Cena je u levelu (Asie, PDH/PDL)', 'Deviace: sběr likvidity za extrémem', 'Návrat do FVG 5m / 15m', 'Změna struktury na 1m', 'Jsem v okně Londýn / NY'];
const TEMPLATES: { id: string; label: string; ind: ActiveInd[]; ov: Partial<Overlays> }[] = [
  { id: 'setup', label: 'Můj setup', ind: [{ name: 'EMA', params: { length: 20 } }, { name: 'VWAP', params: {} }], ov: { sessions: true, asia: true, pdhl: true, fvg: true, volume: true } },
  { id: 'momentum', label: 'Momentum', ind: [{ name: 'EMA', params: { length: 20 } }, { name: 'RSI', params: { length: 14 } }, { name: 'MACD', params: { fast: 12, slow: 26, signal: 9 } }], ov: { sessions: true, fvg: false, volume: true } },
  { id: 'clean', label: 'Čistý graf', ind: [], ov: { sessions: false, asia: false, pdhl: false, fvg: false, volume: false } },
];
type ToolGroup = { id: string; label: string; tools: { id: DrawingToolId; title: string; icon: React.FC<{ size?: number; className?: string }>; key?: string }[] };
const TOOL_GROUPS: ToolGroup[] = [
  { id: 'lines', label: 'Čáry', tools: [
    { id: 'TrendLine', title: 'Trendová čára', icon: Icons.TrendLineToolIcon, key: 'Alt+T' }, { id: 'Ray', title: 'Paprsek', icon: Icons.RayToolIcon },
    { id: 'ExtendedLine', title: 'Prodloužená čára', icon: Icons.ExtendedLineToolIcon }, { id: 'HorizontalLine', title: 'Horizontální čára', icon: Icons.HorizontalLineToolIcon, key: 'Alt+H' },
    { id: 'HorizontalRay', title: 'Horizontální paprsek', icon: Icons.HorizontalRayToolIcon, key: 'Alt+J' }, { id: 'VerticalLine', title: 'Vertikální čára', icon: Icons.VerticalLineToolIcon, key: 'Alt+V' },
    { id: 'CrossLine', title: 'Křížová čára', icon: Icons.CrossLineToolIcon }, { id: 'ParallelChannel', title: 'Paralelní kanál', icon: Icons.ParallelChannelToolIcon },
  ] },
  { id: 'fib', label: 'Fibonacci', tools: [{ id: 'FibRetracement', title: 'Fibonacci retracement', icon: Icons.FibToolIcon, key: 'Alt+F' }, { id: 'FibExtension', title: 'Fibonacci extension', icon: Icons.FibExtensionToolIcon }] },
  { id: 'shapes', label: 'Tvary', tools: [
    { id: 'Rectangle', title: 'Obdélník', icon: Icons.RectangleToolIcon, key: 'Alt+R' }, { id: 'Circle', title: 'Elipsa', icon: Icons.CircleToolIcon },
    { id: 'Triangle', title: 'Trojúhelník', icon: Icons.TriangleToolIcon }, { id: 'Path', title: 'Cesta', icon: Icons.PathToolIcon },
  ] },
  { id: 'pos', label: 'Pozice', tools: [{ id: 'LongPosition', title: 'Long position', icon: Icons.LongPositionToolIcon }, { id: 'ShortPosition', title: 'Short position', icon: Icons.ShortPositionToolIcon }] },
  { id: 'measure', label: 'Měření', tools: [{ id: 'PriceRange', title: 'Cenové rozpětí', icon: Icons.PriceRangeToolIcon }, { id: 'DateRange', title: 'Časové rozpětí', icon: Icons.DateRangeToolIcon }] },
  { id: 'text', label: 'Text a šipky', tools: [{ id: 'Text', title: 'Text', icon: Icons.TextToolIcon }, { id: 'Arrow', title: 'Šipka', icon: Icons.ArrowToolIcon }] },
];

const params = new URLSearchParams(location.search);
// Motiv musí být na <html> dřív, než sklo poprvé vyfotí stránku.
document.documentElement.classList.toggle('light-theme', params.get('theme') === 'light');

function useReplay(replay: Replay) {
  useSyncExternalStore(replay.subscribe, replay.getVersion);
  return replay;
}
function useWide(px: number) {
  const [wide, setWide] = useState(() => innerWidth >= px);
  useEffect(() => { const f = () => setWide(innerWidth >= px); addEventListener('resize', f); return () => removeEventListener('resize', f); }, [px]);
  return wide;
}

// ── Hlavní stránka ──────────────────────────────────────────────────────────
function App() {
  const day = useMemo(() => generateDay(), []);
  const replay = useMemo(() => new Replay(day), [day]);
  const drawEngine = useMemo(() => new DrawingEngine(), []);
  useReplay(replay);
  const wide = useWide(1024);
  const [theme, setTheme] = useState<Theme>(params.get('theme') === 'light' ? 'light' : 'dark');
  const light = theme === 'light';
  const [tf, setTf] = useState<string>(params.get('tf') || '5');
  const [speed, setSpeed] = useState<string>('5');
  const [playing, setPlaying] = useState(false);
  const [lens, setLens] = useState(false);
  const [pauseOnFill, setPauseOnFill] = useState(true);
  const [overlays, setOverlays] = useState<Overlays>({ volume: true, sessions: true, asia: true, pdhl: true, fvg: true });
  const [indicators, setIndicators] = useState<ActiveInd[]>(TEMPLATES[0].ind);
  const [legend, setLegend] = useState<{ rows: LegendRow[]; tops: number[] }>({ rows: [], tops: [0] });
  const [hover, setHover] = useState<Hover>(null);
  const [ticket, setTicket] = useState({ side: 'long' as Side, type: 'market' as OrderType, qty: 2, slPts: 20, tpR: '2', price: 0 });
  const [checks, setChecks] = useState<boolean[]>(RULES.map(() => false));
  const [notes, setNotes] = useState('Londýn: čekám na sběr Asie low, pak návrat do 5m FVG.\nNY: jen když je jasná deviace nad high Londýna.');
  const [coolUntil, setCoolUntil] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [endOpen, setEndOpen] = useState(false);
  const [indOpen, setIndOpen] = useState(false);
  const [tab, setTab] = useState<'astra' | 'trade' | 'session' | 'trades' | 'notes'>((params.get('tab') as never) || 'astra');
  const hoverRef = useRef<Hover>(null);
  const [picking, setPicking] = useState(false);
  const [attach, setAttach] = useState<Bar | null>(null);
  // Výchozí je graf přes celou obrazovku; chat s Astrou se vysouvá tlačítkem v liště grafu.
  const [panel, setPanel] = useState(false);
  const [tool, setTool] = useState<DrawingToolId | null>(null);
  const [locked, setLocked] = useState(false);
  const chartRef = useRef<ChartHandle | null>(null);
  const themeBtn = useRef<HTMLSpanElement>(null);
  const mentor = useMentor({ replay, day, drawEngine, chart: chartRef, tf, setTf, setPlaying: p => setPlaying(p), hoverRef, light });

  useEffect(() => { document.documentElement.classList.toggle('light-theme', light); }, [light]);
  useEffect(() => { if (coolUntil <= Date.now()) return; const t = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(t); }, [coolUntil]);
  useEffect(() => drawEngine.onChange(() => setTool(drawEngine.getActiveTool())), [drawEngine]);

  // Události replaye → skleněné toasty (a pauza při vyplnění/SL/TP, je-li zapnutá).
  const pauseRef = useRef(pauseOnFill);
  pauseRef.current = pauseOnFill;
  useEffect(() => replay.onEvent(e => {
    const opts = { description: e.description };
    if (e.tone === 'success') toast.success(e.title, opts);
    else if (e.tone === 'error') toast.error(e.title, opts);
    else if (e.tone === 'warning') toast.warning(e.title, opts);
    else toast(e.title, opts);
    if (pauseRef.current && /vyplněn|Take|Stop loss|Na nule|Denní/.test(e.title)) setPlaying(false);
  }), [replay]);

  // Přehrávání: 1× = jedna 1m svíčka za sekundu, svíčka dorůstá po 12 krocích.
  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now(), acc = 0;
    const loop = (t: number) => {
      acc += ((t - last) / 1000) * Number(speed) * SUB;
      last = t;
      const n = Math.floor(acc);
      if (n > 0) { acc -= n; if (!replay.advance(n)) { setPlaying(false); return; } }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, replay]);

  const tfNum = Number(tf);
  const cooling = coolUntil > now;
  const submit = useCallback((side?: Side, type?: OrderType) => {
    const t = { ...ticket, side: side ?? ticket.side, type: type ?? ticket.type };
    if (cooling) { toast.warning('Pauza strážce ještě běží'); return; }
    if (replay.locked) { toast.error('Denní stop: ticket je zamčený'); return; }
    if (replay.position) { toast('Už máš otevřenou pozici'); return; }
    const price = t.type === 'market' ? replay.price : t.price || replay.price;
    if (replay.submit({ side: t.side, type: t.type, qty: t.qty, price, slPts: t.slPts, tpPts: t.slPts * Number(t.tpR) })) setChecks(RULES.map(() => false));
  }, [ticket, replay, cooling]);

  const pickTool = (id: DrawingToolId | null) => {
    if (id === null || drawEngine.getActiveTool() === id) { drawEngine.stopTool(); chartRef.current?.drawing.setPointerMode('cross'); }
    else { drawEngine.startTool(id); }
    setTool(drawEngine.getActiveTool());
  };

  // Klávesy jako v appce.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, [role="slider"], [role="listbox"], [role="menu"], [role="dialog"]')) return;
      const k = e.key.toLowerCase();
      if (e.altKey) {
        const map: Record<string, DrawingToolId> = { t: 'TrendLine', h: 'HorizontalLine', j: 'HorizontalRay', v: 'VerticalLine', f: 'FibRetracement', r: 'Rectangle' };
        const code = e.code.replace('Key', '').toLowerCase();
        if (map[code]) { e.preventDefault(); pickTool(map[code]); }
        return;
      }
      if (e.metaKey || e.ctrlKey) return;
      if (e.key === ' ') { e.preventDefault(); setPlaying(p => !p); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); replay.stepBar(tfNum); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); replay.back(tfNum); }
      else if (k === 'b') submit('long', 'market');
      else if (k === 's') submit('short', 'market');
      else if (k === 'x') replay.flatten();
      else if (k === 'l') setLens(v => !v);
      else if (k === 'i') setIndOpen(true);
      else if (e.key === 'Escape') pickTool(null);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  // Rovnou na scénu mentora: ?scene=level (blízko Asie low) nebo ?scene=entry (vstup po změně struktury).
  useEffect(() => {
    const scene = params.get('scene');
    if (!scene) return;
    const t = setTimeout(() => {
      const at = (hh: number, mm: number) => day.bars.findIndex((b, k) => k >= day.dayStart && b.time % 86400 === hh * 3600 + mm * 60);
      if (scene === 'level') { for (let m = 3; m < 7; m++) replay.seek(at(9, m)); return; }
      replay.seek(at(9, 29));
      submit('long', 'market');
    }, 900);
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Ukázkový stav pro screenshoty: ?demo=1 nebo 2.
  useEffect(() => {
    if (!params.get('demo')) return;
    const at = (hh: number, mm: number) => day.bars.findIndex((b, k) => k >= day.dayStart && b.time % 86400 === hh * 3600 + mm * 60);
    replay.seek(at(9, 16));
    replay.submit({ side: 'long', type: 'market', qty: 2, slPts: 22, tpPts: 66 });
    const two = Number(params.get('demo')) === 2;
    replay.seek(two ? at(11, 40) : at(9, 31));
    if (two) {
      replay.rate(1, { setup: 'dev-fvg5', emotion: 'klid', plan: true });
      replay.submit({ side: 'short', type: 'market', qty: 2, slPts: 18, tpPts: 36 });
      replay.seek(at(13, 30));
      replay.rate(2, { setup: 'mimo', emotion: 'nuda', plan: false });
      replay.submit({ side: 'long', type: 'market', qty: 2, slPts: 16, tpPts: 32 });
      replay.seek(at(15, 41));
      replay.submit({ side: 'short', type: 'market', qty: 2, slPts: 24, tpPts: 72 });
      replay.seek(at(15, 52));
      setIndicators([{ name: 'EMA', params: { length: 20 } }, { name: 'VWAP', params: {} }, { name: 'RSI', params: { length: 14 } }]);
      drawEngine.commit({ id: 'demo-fib', tool: 'FibRetracement', points: [{ time: day.bars[at(15, 0)].time, price: 24_958 }, { time: day.bars[at(15, 40)].time, price: 25_052 }], style: { ...drawEngine.getDefaultStyle(), color: '#a78bfa' } });
    }
    replay.sub = Math.min(replay.sub, 7);
    if (params.get('tab')) setTab(params.get('tab') as never);
  }, [day, replay, drawEngine]);

  const stats = replay.stats();
  const open = replay.openPnl();
  const unrated = [...replay.trades].reverse().find(t => !t.setup);
  const bar: Bar = hover?.bar ?? replay.lastBarFor(tfNum);
  const prevBar = hover?.prev ?? null;

  const changeTheme = () => {
    const next: Theme = light ? 'dark' : 'light';
    if (themeBtn.current) turnTheme(next, themeBtn.current, t => setTheme(t as Theme));
    else setTheme(next);
  };
  const applyTemplate = (id: string) => {
    const t = TEMPLATES.find(x => x.id === id)!;
    setIndicators(t.ind);
    setOverlays(o => ({ ...o, ...t.ov }));
    toast(`Šablona: ${t.label}`);
  };
  const toggleInd = (name: string) => setIndicators(list => {
    const def = INDICATOR_DEFS.find(d => d.name === name)!;
    return list.some(i => i.name === name) ? list.filter(i => i.name !== name) : [...list, { name, params: { ...def.defaultInputs } }];
  });

  const guard = replay.locked ? 'locked' : cooling ? 'cool' : stats.lossStreak >= 2 ? 'streak' : null;
  const panelOpen = panel || !wide;
  const muted = light ? 'text-slate-500' : 'text-slate-400';

  return (
    <div className={`replay-root aurora relative flex min-h-dvh flex-col lg:h-dvh lg:overflow-hidden ${light ? 'text-slate-900' : 'text-slate-100'}`}>
      <GlassToaster title="Události replaye" side={wide ? "bottom" : "top"} align="end" offset={wide ? (panel ? 190 : 70) : 64} />

      {/* ── Horní lišta: session a účet ─────────────────────────────── */}
      <header className="relative z-30 px-3 pt-2.5 lg:px-4">
        <GlassCard tint={light ? 0.62 : 0.5} blur={14} className="!rounded-full px-1.5 py-1">
          <div className="flex items-center gap-1.5 lg:gap-3">
            <GlassButton aria-label="Zpět na session" size="sm" className="!h-8 !w-8 !px-0" icon={<ChevronLeft />} onClick={() => toast('Jen náhled: Session se otevře v appce')} />
            <div className="flex items-center gap-2">
              <span className="brand-mark grid size-7 place-items-center rounded-full text-[12px] font-black text-white">α</span>
              <div className="leading-tight">
                <div className="text-[13px] font-bold">Londýn + NY · MNQ</div>
                <div className={`hidden text-[11px] sm:block ${muted}`}>Backtest · St 12. 11. 2025 · účet 50k</div>
              </div>
            </div>
            <div className="mx-auto hidden items-center gap-5 xl:flex">
              <Stat label="Zůstatek" value={fmtUsd(stats.balance + open.usd, false)} />
              <Stat label="Dnes" value={<span className={stats.totalR >= 0 ? 'text-emerald-400' : 'text-rose-400'}>{fmtR(stats.totalR)}</span>} sub={fmtUsd(stats.net)} />
              <Stat label="Otevřené" value={<span className={open.usd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>{replay.position ? fmtUsd(open.usd) : '—'}</span>} />
              <Stat label="Obchody" value={`${stats.count} · ${Math.round(stats.winRate * 100)} %`} />
              <div className="w-36">
                <div className={`flex justify-between text-[10px] font-bold uppercase tracking-wider ${muted}`}><span>Denní stop</span><span>{fmtR(Math.min(0, stats.totalR)).replace(' R', '')} / {DAILY_STOP_R} R</span></div>
                <div className={`mt-1 h-1.5 overflow-hidden rounded-full ${light ? 'bg-slate-900/10' : 'bg-white/10'}`}>
                  <div className="h-full rounded-full bg-gradient-to-r from-amber-400 to-rose-500 transition-[width] duration-500" style={{ width: `${Math.min(100, (Math.max(0, -stats.totalR) / -DAILY_STOP_R) * 100)}%` }} />
                </div>
              </div>
            </div>
            <div className="ml-auto flex items-center gap-1.5 xl:ml-0">
              <span className="hidden md:inline-flex"><GlassPopover>
                <GlassPopoverTrigger className="!h-8 !px-3" aria-label="Klávesové zkratky"><Keyboard className="size-4" /></GlassPopoverTrigger>
                <GlassPopoverContent side="bottom" align="end" className="w-80">
                  <GlassPopoverTitle>Zkratky</GlassPopoverTitle>
                  <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
                    {[['Mezerník', 'Přehrát / pauza'], ['→ / ←', 'Svíčka dopředu / zpět'], ['B / S', 'Long / short za market'], ['X', 'Zavřít pozici'], ['I', 'Indikátory'], ['L', 'Lupa'], ['⌥T ⌥H ⌥J', 'Trend, horizontála, paprsek'], ['⌥F ⌥R', 'Fibonacci, obdélník'], ['Esc', 'Zrušit nástroj'], ['⌫', 'Smazat vybranou kresbu']].map(([k, v]) => (
                      <div key={k} className="contents"><dt><kbd className="kbd">{k}</kbd></dt><dd className="opacity-80">{v}</dd></div>
                    ))}
                  </dl>
                </GlassPopoverContent>
              </GlassPopover></span>
              <span ref={themeBtn} className="inline-flex">
                <GlassButton aria-label="Přepnout motiv" className="!h-8 !w-8 !px-0" onClick={changeTheme} icon={light ? <Moon /> : <Sun />} />
              </span>
              <GlassButton key={theme} material={light ? 'tinted' : 'clear'} aria-label="Ukončit session" className={`!h-8 max-sm:!w-8 max-sm:!px-0 ${light ? 'bg-slate-900 text-white' : ''}`} icon={<Flag />} onClick={() => { setPlaying(false); setEndOpen(true); }}>
                <span className="hidden sm:inline">Ukončit</span>
              </GlassButton>
            </div>
          </div>
        </GlassCard>
      </header>

      <main className="relative z-10 flex min-h-0 flex-1 flex-col gap-3 px-1.5 pb-1.5 pt-1.5 lg:flex-row lg:gap-1.5 lg:px-1.5 lg:pb-1.5">
        {/* ── Kreslicí lišta ─────────────────────────────────────────── */}
        {wide && (
          <DrawRail tool={tool} onTool={pickTool} light={light} locked={locked}
            onLock={() => { drawEngine.setLocked(!locked); setLocked(!locked); toast(locked ? 'Kresby odemčené' : 'Kresby zamčené') }}
            onClear={() => { const n = drawEngine.getDrawings().length; drawEngine.removeAll(); toast(n ? `Smazáno ${n} kreseb` : 'Žádné kresby') }}
            onEraser={() => { drawEngine.stopTool(); chartRef.current?.drawing.setPointerMode('eraser'); setTool('__eraser' as never); toast('Guma: klikni na kresbu') }} />
        )}

        {/* ── Graf ────────────────────────────────────────────────────── */}
        <section className={`chart-card relative flex h-[68dvh] min-w-0 flex-none lg:flex-1 flex-col overflow-hidden lg:h-auto ${light ? 'chart-card-light' : ''}`}>
          <ChartToolbar light={light} tf={tf} setTf={setTf} indCount={indicators.length} onIndicators={() => setIndOpen(true)} onTemplate={applyTemplate}
            overlays={overlays} setOverlays={setOverlays} lens={lens} setLens={setLens} onFit={() => chartRef.current?.fit()}
            onSnap={() => { chartRef.current?.snapshot(); toast.success('Snímek grafu uložen k obchodu', { description: 'Jen náhled: nic se nezapsalo.' }); }}
            panel={panel} setPanel={setPanel} wide={wide} unread={mentor.unread} />
          <div className={`relative min-h-0 flex-1 ${picking ? 'astra-picking' : ''}`}
            onClickCapture={e => { if (!picking) return; const h = hoverRef.current; if (h) { e.stopPropagation(); setAttach(h.bar); setPicking(false); setTab('astra'); setPanel(true); } }}>
            <ReplayChart replay={replay} tf={tfNum} overlays={overlays} indicators={indicators} light={light} lens={lens} drawEngine={drawEngine}
              onReady={h => { chartRef.current = h; }} onLegend={(rows, tops) => setLegend({ rows, tops })}
              pickPrice={ticket.type !== 'market'} onPick={p => setTicket(t => ({ ...t, price: Math.round(p * 4) / 4 }))} onHover={h => { hoverRef.current = h; setHover(h); }}>
              <Legend bar={bar} prev={prevBar} tf={tfLabel(tf)} rows={legend.rows} light={light} overlays={overlays} setOverlays={setOverlays}
                onToggle={name => setIndicators(l => l.map(i => (i.name === name ? { ...i, hidden: !i.hidden } : i)))}
                onRemove={name => setIndicators(l => l.filter(i => i.name !== name))}
                onParams={(name, p) => setIndicators(l => l.map(i => (i.name === name ? { ...i, params: { ...i.params, ...p } } : i)))}
                indicators={indicators}>
                <QuickTrade price={replay.price} qty={ticket.qty} setQty={q => setTicket(t => ({ ...t, qty: q }))} onBuy={() => submit('long', 'market')} onSell={() => submit('short', 'market')} disabled={!!replay.position || replay.locked || cooling} />
              </Legend>
              {ticket.type !== 'market' && !replay.position && (
                <div className="pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2">
                  <div className="pick-hint rounded-full px-3 py-1.5 text-[12px] font-semibold">Klikni do grafu: cena {ticket.type === 'limit' ? 'limitu' : 'stopu'}</div>
                </div>
              )}
              <MentorLayer api={mentor} chart={chartRef} />
              {picking && <div className="pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2"><div className="pick-hint rounded-full px-3 py-1.5 text-[12px] font-semibold">Klikni na svíčku, na kterou se chceš Astry zeptat</div></div>}
            </ReplayChart>
          </div>
          <ReplayBar replay={replay} light={light} playing={playing} setPlaying={setPlaying} speed={speed} setSpeed={setSpeed} tf={tfNum}
              pauseOnFill={pauseOnFill} setPauseOnFill={setPauseOnFill} />
        </section>

        {/* ── Pravý panel ─────────────────────────────────────────────── */}
        <AnimatePresence initial={false}>
          {panelOpen && (
            <motion.aside key="panel" initial={{ opacity: 0, x: 30, width: 0 }} animate={{ opacity: 1, x: 0, width: wide ? 392 : 'auto' }} exit={{ opacity: 0, x: 30, width: 0 }}
              transition={{ type: 'spring', stiffness: 300, damping: 34 }} className="rail flex min-h-0 shrink-0 flex-col gap-3 lg:overflow-hidden">
              <GlassTabs aria-label="Panel" size="sm" value={tab} onValueChange={v => setTab(v)} className="w-full shrink-0 [&>*]:flex-1"
                options={[
                  { value: 'astra', label: <span className="inline-flex items-center gap-1">Astra{tab !== 'astra' && mentor.unread > 0 && <span className="astra-badge">{mentor.unread}</span>}</span> },
                  { value: 'trade', label: 'Obchod' },
                  { value: 'session', label: 'Session' },
                  { value: 'trades', label: <>Obchody{replay.trades.length ? <span className="ml-1 opacity-60">{replay.trades.length}</span> : null}</> },
                  { value: 'notes', label: <>Plán<span className={`ml-1 ${checks.every(Boolean) ? 'text-emerald-400' : 'opacity-60'}`}>{checks.filter(Boolean).length}/{RULES.length}</span></> },
                ]} />
              <div className={`rail-scroll flex min-h-0 flex-1 flex-col gap-3 lg:pb-2 lg:pr-0.5 ${tab === 'astra' ? '' : 'lg:overflow-y-auto'}`}>
                <AnimatePresence initial={false}>
                  {guard && (
                    <motion.div key="guard" layout initial={{ opacity: 0, y: -12, scale: .97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -12, scale: .97 }}>
                      <Guard kind={guard} light={light} left={Math.max(0, Math.ceil((coolUntil - now) / 1000))} streak={stats.lossStreak} totalR={stats.totalR}
                        onPause={() => { setPlaying(false); setCoolUntil(Date.now() + 60_000); setNow(Date.now()); }} onUnlock={() => replay.unlock()} />
                    </motion.div>
                  )}
                </AnimatePresence>
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.div key={tab} initial={{ opacity: 0, y: 10, filter: 'blur(6px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -10, filter: 'blur(6px)' }}
                    transition={{ duration: .22 }} className={`flex flex-col gap-3 ${tab === 'astra' ? 'min-h-0 flex-1' : ''}`}>
                    {tab === 'astra' && <MentorPanel api={mentor} light={light} tf={tf} time={replay.time} hovering={hover ? clock(hover.bar.time) : null}
                      drawings={drawEngine.getDrawings().length} position={replay.position ? `${replay.position.side} ${replay.position.qty}×` : 'bez pozice'}
                      picking={picking} setPicking={setPicking} attach={attach} setAttach={setAttach} />}
                    {tab === 'trade' && (<>
                      <AnimatePresence mode="popLayout" initial={false}>
                        {replay.position ? (
                          <motion.div key="pos" layout initial={{ opacity: 0, y: 16, filter: 'blur(6px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -16, filter: 'blur(6px)' }} transition={{ type: 'spring', stiffness: 320, damping: 30 }}>
                            <PositionCard replay={replay} light={light} open={open} />
                          </motion.div>
                        ) : (
                          <motion.div key="ticket" layout initial={{ opacity: 0, y: 16, filter: 'blur(6px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -16, filter: 'blur(6px)' }} transition={{ type: 'spring', stiffness: 320, damping: 30 }}>
                            <Ticket ticket={ticket} setTicket={setTicket} price={replay.price} light={light} disabled={replay.locked || cooling} onSubmit={() => submit()}
                              pending={replay.pending.length} checks={checks.filter(Boolean).length} rules={RULES.length} onChecklist={() => setTab('notes')} />
                          </motion.div>
                        )}
                      </AnimatePresence>
                      <AnimatePresence initial={false}>
                        {unrated && (
                          <motion.div key={`rate-${unrated.id}`} layout initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24, height: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 28 }}>
                            <RateCard trade={unrated} light={light} onSave={patch => { replay.rate(unrated.id, patch); toast.success(`Obchod #${unrated.id} ohodnocen`, { description: SETUPS.find(s => s.value === patch.setup)?.label }); }} />
                          </motion.div>
                        )}
                      </AnimatePresence>
                      <MiniStats stats={stats} light={light} onOpen={() => setTab('session')} />
                    </>)}
                    {tab === 'session' && <StatsCard stats={stats} light={light} trades={replay.trades} />}
                    {tab === 'trades' && <TradesCard trades={replay.trades} light={light} />}
                    {tab === 'notes' && <PlanCard light={light} checks={checks} setChecks={setChecks} notes={notes} setNotes={setNotes} />}
                  </motion.div>
                </AnimatePresence>
              </div>
            </motion.aside>
          )}
        </AnimatePresence>
      </main>

      {/* Dock appky (stejná komponenta jako ve skleněném vzhledu appky, backtest režim). */}

      <IndicatorDialog open={indOpen} onOpenChange={setIndOpen} indicators={indicators} onToggle={toggleInd} overlays={overlays} setOverlays={setOverlays} onTemplate={id => { applyTemplate(id); setIndOpen(false); }} light={light} />
      <EndDialog open={endOpen} onOpenChange={setEndOpen} stats={stats} trades={replay.trades} />
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="leading-tight">
      <div className="text-[10px] font-bold uppercase tracking-wider opacity-50">{label}</div>
      <div className="font-mono text-[13px] font-bold tabular-nums">{value}{sub && <span className="ml-1.5 text-[11px] font-semibold opacity-60">{sub}</span>}</div>
    </div>
  );
}

// ── Kreslicí lišta (vlevo, sklo) ────────────────────────────────────────────
function DrawRail({ tool, onTool, light, locked, onLock, onClear, onEraser }: {
  tool: DrawingToolId | null; onTool: (id: DrawingToolId | null) => void; light: boolean; locked: boolean; onLock: () => void; onClear: () => void; onEraser: () => void;
}) {
  const [last, setLast] = useState<Record<string, DrawingToolId>>({});
  const on = light ? 'bg-violet-500/15 text-violet-600' : 'bg-violet-400/20 text-violet-200';
  const btn = 'relative grid size-9 place-items-center rounded-full transition-colors hover:bg-current/10';
  return (
    <GlassCard tint={light ? 0.6 : 0.5} blur={14} className="!rounded-[24px] shrink-0 self-start px-1 py-1.5">
      <div className="flex flex-col items-center gap-0.5">
        <button type="button" title="Kurzor (Esc)" aria-label="Kurzor" onClick={() => onTool(null)} className={`${btn} ${tool === null ? on : ''}`}><Icons.CursorToolIcon size={19} /></button>
        <button type="button" title="Guma" aria-label="Guma" onClick={onEraser} className={`${btn} ${tool === ('__eraser' as never) ? on : ''}`}><Icons.EraserCursorIcon size={19} /></button>
        <div className="my-1 h-px w-6 bg-current opacity-15" />
        {TOOL_GROUPS.map(g => {
          const current = g.tools.find(t => t.id === tool) ?? g.tools.find(t => t.id === last[g.id]) ?? g.tools[0];
          const active = g.tools.some(t => t.id === tool);
          const Ico = current.icon;
          return (
            <div key={g.id} className="group relative">
              <button type="button" title={current.title} aria-label={current.title} onClick={() => { onTool(current.id); setLast(l => ({ ...l, [g.id]: current.id })); }} className={`${btn} ${active ? on : ''}`}><Ico size={19} /></button>
              {g.tools.length > 1 && (
                <GlassMenu>
                  <GlassMenuTrigger aria-label={`${g.label}: další nástroje`} className="!absolute -right-1 bottom-0 !h-3.5 !w-3.5 !min-w-0 !px-0 opacity-50 group-hover:opacity-100 [&_svg]:!size-2.5"><ChevronRight /></GlassMenuTrigger>
                  <GlassMenuContent side="right" align="start" className="min-w-56">
                    <GlassMenuGroup>
                      <GlassMenuLabel>{g.label}</GlassMenuLabel>
                      {g.tools.map(t => (
                        <GlassMenuItem key={t.id} onSelect={() => { onTool(t.id); setLast(l => ({ ...l, [g.id]: t.id })); }}>
                          <t.icon size={18} />{t.title}{t.key && <GlassMenuShortcut>{t.key.replace('Alt+', '⌥')}</GlassMenuShortcut>}
                        </GlassMenuItem>
                      ))}
                    </GlassMenuGroup>
                  </GlassMenuContent>
                </GlassMenu>
              )}
            </div>
          );
        })}
        <div className="my-1 h-px w-6 bg-current opacity-15" />
        <button type="button" title={locked ? 'Odemknout kresby' : 'Zamknout kresby'} aria-label="Zámek kreseb" onClick={onLock} className={`${btn} ${locked ? on : ''}`}>{locked ? <Lock className="size-[17px]" /> : <LockOpen className="size-[17px]" />}</button>
        <button type="button" title="Smazat všechny kresby" aria-label="Smazat kresby" onClick={onClear} className={btn}><Trash2 className="size-[17px]" /></button>
      </div>
    </GlassCard>
  );
}

// ── Lišta nad grafem ────────────────────────────────────────────────────────
function ChartToolbar({ light, tf, setTf, indCount, onIndicators, onTemplate, overlays, setOverlays, lens, setLens, onFit, onSnap, panel, setPanel, wide, unread }: {
  light: boolean; tf: string; setTf: (t: string) => void; indCount: number; onIndicators: () => void; onTemplate: (id: string) => void;
  overlays: Overlays; setOverlays: (f: (o: Overlays) => Overlays) => void; lens: boolean; setLens: (f: (v: boolean) => boolean) => void;
  onFit: () => void; onSnap: () => void; panel: boolean; setPanel: (f: (v: boolean) => boolean) => void; wide: boolean; unread: number;
}) {
  const quick = ['1', '5', '15'];
  const sep = <div className="mx-0.5 h-5 w-px shrink-0 bg-current opacity-15" />;
  return (
    <div className={`chart-toolbar relative z-20 flex h-12 shrink-0 items-center gap-1.5 overflow-x-auto px-2 ${light ? 'chart-toolbar-light' : ''}`}>
      <GlassMenu>
        <GlassMenuTrigger aria-label="Instrument" className="!h-8 !px-3 text-[13px] font-bold">MNQ<ChevronDown className="size-3.5 opacity-60" /></GlassMenuTrigger>
        <GlassMenuContent align="start" className="min-w-64">
          <GlassMenuGroup>
            <GlassMenuLabel>Futures v datech</GlassMenuLabel>
            <GlassMenuRadioGroup value="MNQ">
              <GlassMenuRadioItem value="MNQ">MNQ · Micro Nasdaq 100</GlassMenuRadioItem>
              <GlassMenuRadioItem value="NQ" disabled>NQ · E-mini Nasdaq 100</GlassMenuRadioItem>
              <GlassMenuRadioItem value="MES" disabled>MES · Micro S&amp;P 500</GlassMenuRadioItem>
            </GlassMenuRadioGroup>
          </GlassMenuGroup>
        </GlassMenuContent>
      </GlassMenu>
      {sep}
      <GlassTabs aria-label="Časový rámec" size="sm" value={quick.includes(tf) ? tf : null} onValueChange={setTf} options={quick.map(t => ({ value: t, label: tfLabel(t) }))} />
      <GlassMenu>
        <GlassMenuTrigger aria-label="Další rámce" className={`!h-8 !px-2.5 text-[12px] ${quick.includes(tf) ? '' : 'font-bold'}`}>{quick.includes(tf) ? '' : tfLabel(tf)}<ChevronDown className="size-3.5 opacity-60" /></GlassMenuTrigger>
        <GlassMenuContent align="start" className="min-w-40">
          <GlassMenuRadioGroup value={tf} onValueChange={v => setTf(v as string)}>
            {TFS.map(t => <GlassMenuRadioItem key={t} value={t}>{tfLabel(t)}</GlassMenuRadioItem>)}
          </GlassMenuRadioGroup>
        </GlassMenuContent>
      </GlassMenu>
      {sep}
      <GlassButton size="sm" className="!h-8 !px-3 text-[12px]" icon={<FunctionSquare />} onClick={onIndicators}>Indikátory{indCount ? <span className="ml-0.5 rounded-full bg-violet-500 px-1.5 text-[10px] font-bold text-white">{indCount}</span> : null}</GlassButton>
      <GlassMenu>
        <GlassMenuTrigger aria-label="Šablony a vrstvy" className="!h-8 !px-3 text-[12px]"><Layers className="size-4" /><span className="hidden xl:inline">Šablony</span></GlassMenuTrigger>
        <GlassMenuContent align="start" className="min-w-60">
          <GlassMenuGroup>
            <GlassMenuLabel>Šablony indikátorů</GlassMenuLabel>
            {TEMPLATES.map(t => <GlassMenuItem key={t.id} onSelect={() => onTemplate(t.id)}>{t.label}</GlassMenuItem>)}
          </GlassMenuGroup>
          <GlassMenuSeparator />
          <GlassMenuGroup>
            <GlassMenuLabel>Vrstvy setupu</GlassMenuLabel>
            {([['sessions', 'Okna Londýn a NY'], ['asia', 'Asie high / low'], ['pdhl', 'PDH / PDL'], ['fvg', 'FVG zóny'], ['volume', 'Objem']] as const).map(([k, l]) => (
              <GlassMenuCheckboxItem key={k} value={k} checked={overlays[k]} onCheckedChange={v => setOverlays(o => ({ ...o, [k]: !!v }))}>{l}</GlassMenuCheckboxItem>
            ))}
          </GlassMenuGroup>
        </GlassMenuContent>
      </GlassMenu>
      <div className="ml-auto" />
      <GlassButtonGroup aria-label="Nástroje grafu" size="sm" material="clear">
        <GlassButtonGroupItem aria-label="Lupa (L)" reveal="Lupa" onClick={() => setLens(v => !v)} className={lens ? '!text-violet-400' : ''}><Search /></GlassButtonGroupItem>
        <GlassButtonGroupItem aria-label="Na poslední svíčku" reveal="Na konec" onClick={onFit}><Maximize2 /></GlassButtonGroupItem>
        <GlassButtonGroupItem aria-label="Snímek grafu" reveal="Snímek" onClick={onSnap}><Camera /></GlassButtonGroupItem>
        {wide && <GlassButtonGroupSeparator />}
        {wide && <GlassButtonGroupItem aria-label={panel ? 'Skrýt panel' : 'Ukázat Astru a obchodní panel'} onClick={() => setPanel(v => !v)}>
          {panel ? <ChevronsLeft className="rotate-180" /> : <span className="inline-flex items-center gap-1 text-[12px] font-semibold"><ChevronsLeft />Astra{unread > 0 && <span className="astra-badge">{unread}</span>}</span>}
        </GlassButtonGroupItem>}
      </GlassButtonGroup>
    </div>
  );
}

// ── Hlavička grafu: stejná jako v appce (CandleKitTradeChart) ───────────────
function Legend({ bar, prev, tf, rows, light, indicators, overlays, setOverlays, onToggle, onRemove, onParams, children }: {
  bar: Bar; prev: Bar | null; tf: string; rows: LegendRow[]; light: boolean; indicators: ActiveInd[];
  overlays: Overlays; setOverlays: (f: (o: Overlays) => Overlays) => void;
  onToggle: (n: string) => void; onRemove: (n: string) => void; onParams: (n: string, p: Record<string, unknown>) => void; children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Klik mimo seznam ho zavře (nastavení v popoveru se počítá dovnitř).
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!box.current?.contains(t) && !t.closest('[role="dialog"]')) setOpen(false);
    };
    window.addEventListener('pointerdown', down);
    return () => window.removeEventListener('pointerdown', down);
  }, [open]);
  const chg = bar.close - (prev?.close ?? bar.open);
  const sign = chg > 0 ? '+' : chg < 0 ? '−' : '';
  const num = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const muted = light ? 'text-slate-500' : 'text-slate-400';
  const surface = light ? 'bg-white text-slate-800' : 'bg-[#111821] text-slate-200';
  const layers = [
    overlays.fvg && { id: 'fvg', title: 'AlphaTrade FVG INSTANT (CZ)', off: () => setOverlays(o => ({ ...o, fvg: false })) },
    (overlays.asia || overlays.pdhl) && { id: 'levels', title: 'Liquidity Levels CZ – Advanced', off: () => setOverlays(o => ({ ...o, asia: false, pdhl: false })) },
  ].filter(Boolean) as { id: string; title: string; off: () => void }[];
  const row = (key: string, title: ReactNode, hidden: boolean, actions: ReactNode) => (
    <div key={key} className={`group flex h-7 items-center rounded px-1.5 pr-0.5 shadow-sm ${surface} ${hidden ? 'opacity-55' : ''}`}>
      <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
      <div className="ml-2 flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 max-sm:opacity-100">{actions}</div>
    </div>
  );
  const act = 'grid size-[22px] place-items-center rounded hover:bg-slate-500/15 [&_svg]:size-3.5';
  return (
    <>
      <div className={`pointer-events-none absolute left-2 top-1.5 z-20 flex max-w-[calc(100%-110px)] items-start gap-3 whitespace-nowrap text-[10px] ${light ? 'text-slate-700' : 'text-slate-300'}`}>
        <div>
          <div className="flex h-4 items-center gap-1.5" aria-label="Instrument a timeframe grafu">
            <span className="grid size-4 shrink-0 place-items-center rounded-full bg-cyan-500 text-[9px] font-bold text-white">M</span>
            <span className={`font-semibold ${muted}`}>MNQ</span>
            <span className="truncate font-semibold max-sm:hidden">Micro E-mini Nasdaq-100 Index Futures</span>
            <span className={`font-semibold ${muted}`}>· {tf.replace('m', '')}</span>
            <span className="grid size-4 shrink-0 place-items-center rounded-full bg-[#2962ff] text-white" title="Bar Replay"><Rewind size={9} fill="currentColor" /></span>
          </div>
          <div className="flex h-4 items-center gap-2 font-medium tabular-nums" aria-label="OHLC označené svíčky">
            <span className="whitespace-pre max-sm:hidden">O {num(bar.open)}  H {num(bar.high)}  L {num(bar.low)}  C {num(bar.close)}</span>
            <span className={chg > 0 ? 'text-emerald-500' : chg < 0 ? 'text-rose-500' : muted}>{sign}{num(Math.abs(chg))} ({sign}{Math.abs((chg / (prev?.close ?? bar.open)) * 100).toFixed(2)}%)</span>
          </div>
        </div>
        <span className="contents max-sm:hidden">{children}</span>
      </div>
      <div ref={box} className="absolute left-2 top-11 z-30 text-[9px]">
        <button type="button" onClick={() => setOpen(v => !v)} aria-label="Zobrazit aktivní indikátory" aria-expanded={open}
          className={`flex h-5 items-center gap-0.5 rounded border px-1 ${light ? 'border-slate-200' : 'border-white/10'} ${surface}`}>
          <ChevronDown size={10} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
          <span className="font-semibold tabular-nums">{rows.length + layers.length}</span>
        </button>
        {open && (
          <div className="mt-1 min-w-[280px] max-w-[380px] space-y-0.5">
            {layers.map(l => row(l.id, l.title, false, <button type="button" aria-label={`Odebrat ${l.title}`} className={act} onClick={l.off}><Trash2 /></button>))}
            {rows.map(r => {
              const def = INDICATOR_DEFS.find(d => d.name === r.name)!;
              const ind = indicators.find(i => i.name === r.name);
              return row(r.name, <>{def.title} <span className="font-normal opacity-70">{r.label.replace(def.shortTitle, '').trim()}</span>{r.values.map((v, i) => <span key={i} className="ml-1.5 font-semibold tabular-nums" style={{ color: v.color }}>{v.text}</span>)}</>, !!r.hidden, <>
                <button type="button" aria-label={r.hidden ? 'Ukázat' : 'Skrýt'} className={act} onClick={() => onToggle(r.name)}>{r.hidden ? <EyeOff /> : <Eye />}</button>
                <GlassPopover>
                  <GlassPopoverTrigger aria-label="Nastavení indikátoru" className="!h-[22px] !w-[22px] !min-w-0 !px-0 !bg-transparent [&_svg]:!size-3.5"><Settings2 /></GlassPopoverTrigger>
                  <GlassPopoverContent side="bottom" align="start" className="w-64">
                    <GlassPopoverTitle>{def.title}</GlassPopoverTitle>
                    <div className="mt-3 grid gap-2.5">
                      {def.inputConfig.filter(c => c.type === 'int' || c.type === 'float' || typeof def.defaultInputs[c.name] === 'number').map(c => {
                        const v = Number(ind?.params[c.name] ?? def.defaultInputs[c.name]);
                        const step = c.type === 'float' ? 0.5 : 1;
                        return (
                          <div key={c.name} className="flex items-center justify-between gap-3 text-[13px]">
                            <span className="opacity-80">{c.title ?? c.name}</span>
                            <GlassButtonGroup aria-label={c.title ?? c.name} size="sm" material="clear">
                              <GlassButtonGroupItem aria-label="Méně" onClick={() => onParams(r.name, { [c.name]: Math.max(step, v - step) })}>−</GlassButtonGroupItem>
                              <GlassButtonGroupText className="w-10 justify-center font-mono font-bold">{v}</GlassButtonGroupText>
                              <GlassButtonGroupItem aria-label="Víc" onClick={() => onParams(r.name, { [c.name]: v + step })}>+</GlassButtonGroupItem>
                            </GlassButtonGroup>
                          </div>
                        );
                      })}
                      {def.inputConfig.length === 0 && <p className="text-[13px] opacity-70">Bez nastavení.</p>}
                    </div>
                  </GlassPopoverContent>
                </GlassPopover>
                <button type="button" aria-label="Odebrat" className={act} onClick={() => onRemove(r.name)}><Trash2 /></button>
              </>);
            })}
          </div>
        )}
      </div>
    </>
  );
}

function QuickTrade({ price, qty, setQty, onBuy, onSell, disabled }: { price: number; qty: number; setQty: (q: number) => void; onBuy: () => void; onSell: () => void; disabled: boolean }) {
  return (
    <div className="pointer-events-auto flex items-center gap-1">
      <GlassButton material="tinted" size="sm" disabled={disabled} onClick={onSell} className="!h-8 !px-3 bg-rose-500 text-white">
        <span className="flex flex-col items-start leading-none"><span className="text-[9px] font-bold uppercase opacity-80">Sell</span><span className="font-mono text-[12px] font-bold">{fmtPrice(price)}</span></span>
      </GlassButton>
      <GlassButtonGroup aria-label="Kontrakty" size="sm" material="clear">
        <GlassButtonGroupItem aria-label="Méně kontraktů" onClick={() => setQty(Math.max(1, qty - 1))} className="!px-2">−</GlassButtonGroupItem>
        <GlassButtonGroupText className="w-6 justify-center font-mono font-bold">{qty}</GlassButtonGroupText>
        <GlassButtonGroupItem aria-label="Víc kontraktů" onClick={() => setQty(Math.min(10, qty + 1))} className="!px-2">+</GlassButtonGroupItem>
      </GlassButtonGroup>
      <GlassButton material="tinted" size="sm" disabled={disabled} onClick={onBuy} className="!h-8 !px-3 bg-emerald-500 text-white">
        <span className="flex flex-col items-start leading-none"><span className="text-[9px] font-bold uppercase opacity-80">Buy</span><span className="font-mono text-[12px] font-bold">{fmtPrice(price)}</span></span>
      </GlassButton>
    </div>
  );
}

// ── Replay lišta (kompaktní, dole v grafu) ──────────────────────────────────
function ReplayBar({ replay, light, playing, setPlaying, speed, setSpeed, tf, pauseOnFill, setPauseOnFill }: {
  replay: Replay; light: boolean; playing: boolean; setPlaying: (f: (p: boolean) => boolean) => void; speed: string; setSpeed: (s: string) => void; tf: number;
  pauseOnFill: boolean; setPauseOnFill: (v: boolean) => void;
}) {
  const t = replay.time;
  const hh = Math.floor((t % 86400) / 3600), mm = Math.floor((t % 3600) / 60);
  const start = replay.day.replayStart - 1, end = replay.day.bars.length - 1;
  const pct = ((replay.idx - start) / (end - start)) * 100;
  const go = (h: number, m: number) => jumpTo(replay, h, m);
  return (
    <div className={`chart-foot relative z-10 flex flex-none justify-center px-2 py-1.5 ${light ? 'chart-foot-light' : ''}`}>
      <GlassCard live tint={light ? 0.74 : 0.62} blur={14} className="replay-bar pointer-events-auto relative !rounded-full px-1 py-1">
        <div className="absolute inset-x-5 top-0 h-[2px] overflow-hidden rounded-full bg-current/10"><div className="h-full rounded-full bg-violet-400 transition-[width] duration-200" style={{ width: `${pct}%` }} /></div>
        <div className="flex items-center gap-1">
          <GlassMenu>
            <GlassMenuTrigger aria-label="Přejít na" className="!h-8 !px-2.5 text-[12px]"><SkipForward className="size-3.5 rotate-180" /><span className="hidden sm:inline">Přejít</span></GlassMenuTrigger>
            <GlassMenuContent side="top" align="start" className="min-w-56">
              <GlassMenuGroup>
                <GlassMenuLabel>Přejít na</GlassMenuLabel>
                <GlassMenuItem onSelect={() => go(8, 50)}>Začátek session (8:50)</GlassMenuItem>
                <GlassMenuItem onSelect={() => go(8, 58)}>Před Londýn (8:58)</GlassMenuItem>
                <GlassMenuItem onSelect={() => go(14, 28)}>Před data 14:30</GlassMenuItem>
                <GlassMenuItem onSelect={() => go(15, 28)}>Před NY (15:28)</GlassMenuItem>
              </GlassMenuGroup>
            </GlassMenuContent>
          </GlassMenu>
          <GlassButtonGroup aria-label="Přehrávání" size="sm" material="clear">
            <GlassButtonGroupItem aria-label="Svíčka zpět (←)" disabled={!replay.canRewind} onClick={() => replay.back(tf)}><ChevronLeft /></GlassButtonGroupItem>
            <GlassButtonGroupItem aria-label={playing ? 'Pauza (mezerník)' : 'Přehrát (mezerník)'} onClick={() => setPlaying(p => !p)} className="!px-3.5">
              <span className="play-icon" data-playing={playing ? '' : undefined}>{playing ? <Pause /> : <Play />}</span>
            </GlassButtonGroupItem>
            <GlassButtonGroupItem aria-label="Svíčka dopředu (→)" onClick={() => replay.stepBar(tf)}><ChevronRight /></GlassButtonGroupItem>
          </GlassButtonGroup>
          <GlassMenu>
            <GlassMenuTrigger aria-label="Rychlost" className="!h-8 !px-2.5 font-mono text-[12px] font-bold">{speed}×</GlassMenuTrigger>
            <GlassMenuContent side="top" align="center" className="min-w-52">
              <GlassMenuGroup>
                <GlassMenuLabel>Rychlost (1× = 1m svíčka za sekundu)</GlassMenuLabel>
                <GlassMenuRadioGroup value={speed} onValueChange={v => setSpeed(v as string)}>
                  {SPEEDS.map(s => <GlassMenuRadioItem key={s} value={s}>{s}×</GlassMenuRadioItem>)}
                </GlassMenuRadioGroup>
              </GlassMenuGroup>
              <GlassMenuSeparator />
              <GlassMenuCheckboxItem value="pause" checked={pauseOnFill} onCheckedChange={v => setPauseOnFill(!!v)}>Pauza při vyplnění a SL/TP</GlassMenuCheckboxItem>
            </GlassMenuContent>
          </GlassMenu>
          <div className="clock flex items-baseline gap-1.5 pl-1 pr-3 font-mono text-[14px] font-bold tabular-nums" aria-label="Čas replaye">
            <span className="hidden text-[11px] font-semibold opacity-55 sm:inline">St 12. 11.</span>
            <span className="flex items-baseline"><GlassCounter value={hh} format={{ minimumIntegerDigits: 2 }} /><span className={playing ? 'blink' : ''}>:</span><GlassCounter value={mm} format={{ minimumIntegerDigits: 2 }} /></span>
          </div>
        </div>
      </GlassCard>
    </div>
  );
}

function jumpTo(replay: Replay, hh: number, mm: number) {
  const i = replay.day.bars.findIndex((b, k) => k >= replay.day.dayStart && b.time % 86400 === hh * 3600 + mm * 60);
  if (i < 0) return;
  if (i < replay.idx && !replay.canRewind) { toast.warning('Zpět jen bez otevřené pozice'); return; }
  replay.seek(i);
}

// ── Indikátory (dialog jako v appce) ────────────────────────────────────────
function IndicatorDialog({ open, onOpenChange, indicators, onToggle, overlays, setOverlays, onTemplate, light }: {
  open: boolean; onOpenChange: (o: boolean) => void; indicators: ActiveInd[]; onToggle: (n: string) => void;
  overlays: Overlays; setOverlays: (f: (o: Overlays) => Overlays) => void; onTemplate: (id: string) => void; light: boolean;
}) {
  const [q, setQ] = useState('');
  const match = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase());
  const groups = [
    { label: 'Překryvné', items: INDICATOR_DEFS.filter(d => d.category === 'overlay') },
    { label: 'Oscilátory (vlastní panel)', items: INDICATOR_DEFS.filter(d => d.category === 'oscillator') },
  ];
  const layers = ([['sessions', 'Okna Londýn a NY', 'Pásy 9–11 a 15:30–17 Praha'], ['asia', 'Asie high / low', 'Rozsah 1:00–9:00'], ['pdhl', 'PDH / PDL', 'High a low předchozího dne'], ['fvg', 'FVG zóny', 'Mezery 3 svíček, končí vyplněním'], ['volume', 'Objem', 'Histogram pod svíčkami']] as const).filter(([, l, d]) => match(l) || match(d));
  const item = (on: boolean, title: string, sub: string, click: () => void, key: string) => (
    <button key={key} type="button" onClick={click} className={`ind-item flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-left ${on ? 'is-on' : ''} ${light ? 'ind-item-light' : ''}`}>
      <span className={`grid size-5 shrink-0 place-items-center rounded-full text-[11px] ${on ? 'bg-violet-500 text-white' : 'ring-1 ring-current/25'}`}>{on ? '✓' : ''}</span>
      <span className="min-w-0 flex-1"><span className="block text-[13px] font-semibold">{title}</span><span className="block truncate text-[11px] opacity-60">{sub}</span></span>
    </button>
  );
  return (
    <GlassDialog open={open} onOpenChange={onOpenChange}>
      <GlassDialogContent className="w-[min(94vw,560px)]">
        <GlassDialogTitle>Indikátory a vrstvy</GlassDialogTitle>
        <GlassDialogDescription>Stejná sada jako graf v appce. Klikni pro zapnutí, nastavení je v legendě grafu.</GlassDialogDescription>
        <div className="px-6 pt-3">
          <div className="flex flex-wrap gap-1.5">
            {TEMPLATES.map(t => <GlassButton key={t.id} size="sm" className="!h-8 text-[12px]" onClick={() => onTemplate(t.id)}>{t.label}</GlassButton>)}
          </div>
          <label className={`search-field mt-3 flex h-10 items-center gap-2 rounded-full px-3.5 ${light ? 'search-field-light' : ''}`}>
            <Search className="size-4 opacity-60" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Hledat (EMA, RSI, FVG…)" className="w-full bg-transparent text-[14px] outline-none placeholder:opacity-50" />
          </label>
          <div className="mt-3 grid max-h-[46vh] gap-3 overflow-y-auto pb-1 pr-1">
            {groups.map(g => {
              const items = g.items.filter(d => match(d.title) || match(d.shortTitle));
              if (!items.length) return null;
              return (
                <div key={g.label}>
                  <div className="mb-1 px-1 text-[11px] font-bold uppercase tracking-wider opacity-50">{g.label}</div>
                  <div className="grid gap-1 sm:grid-cols-2">{items.map(d => item(indicators.some(i => i.name === d.name), d.title, `${d.shortTitle} · ${Object.entries(d.defaultInputs).map(([k, v]) => `${k} ${v}`).join(', ') || 'bez parametrů'}`, () => onToggle(d.name), d.name))}</div>
                </div>
              );
            })}
            {layers.length > 0 && (
              <div>
                <div className="mb-1 px-1 text-[11px] font-bold uppercase tracking-wider opacity-50">Tvůj setup</div>
                <div className="grid gap-1 sm:grid-cols-2">{layers.map(([k, l, d]) => item(overlays[k], l, d, () => setOverlays(o => ({ ...o, [k]: !o[k] })), k))}</div>
              </div>
            )}
          </div>
        </div>
        <GlassDialogFooter>
          <GlassDialogClose variant="solid">Hotovo</GlassDialogClose>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}

// ── Plán a checklist před vstupem ───────────────────────────────────────────
function PlanCard({ light, checks, setChecks, notes, setNotes }: { light: boolean; checks: boolean[]; setChecks: (f: (c: boolean[]) => boolean[]) => void; notes: string; setNotes: (s: string) => void }) {
  const n = checks.filter(Boolean).length;
  return (<>
    <GlassCard tint={light ? 0.68 : 0.52} blur={16} className="p-4">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-[15px] font-bold"><ClipboardList className="size-4" />Checklist před vstupem</h2>
        <span className={`font-mono text-[13px] font-bold ${n === RULES.length ? 'text-emerald-400' : 'opacity-60'}`}>{n}/{RULES.length}</span>
      </div>
      <div className="mt-3 grid gap-2.5">
        {RULES.map((r, i) => (
          <Checkbox key={r} checked={checks[i]} onChange={v => setChecks(c => c.map((x, k) => (k === i ? v : x)))} label={r} size="sm" theme={light ? 'light' : 'dark'} color="#8b5cf6" />
        ))}
      </div>
      <p className="mt-3 text-[11px] opacity-55">Po vstupu se checklist vynuluje. Obchod bez všech bodů jde do hodnocení jako „mimo plán“.</p>
    </GlassCard>
    <section className={`data-card rounded-[22px] p-4 ${light ? 'data-card-light' : ''}`}>
      <h2 className="text-[15px] font-bold">Plán session</h2>
      <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={6}
        className={`mt-2 w-full resize-none rounded-xl p-3 text-[13px] leading-relaxed outline-none ${light ? 'bg-slate-900/5' : 'bg-black/25'}`} />
    </section>
  </>);
}

function MiniStats({ stats, light, onOpen }: { stats: ReturnType<Replay['stats']>; light: boolean; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className={`data-card grid grid-cols-4 gap-2 rounded-[22px] px-4 py-3 text-left ${light ? 'data-card-light' : ''}`}>
      <Metric label="Session" value={fmtR(stats.totalR).replace(' R', 'R')} tone={stats.totalR >= 0 ? 'text-emerald-400' : 'text-rose-400'} />
      <Metric label="Obchody" value={stats.count} />
      <Metric label="Win rate" value={`${Math.round(stats.winRate * 100)} %`} />
      <Metric label="Max DD" value={fmtR(stats.maxDdR).replace(' R', 'R')} tone={stats.maxDdR < 0 ? 'text-rose-400' : ''} />
    </button>
  );
}

// ── Ticket ──────────────────────────────────────────────────────────────────
type TicketState = { side: Side; type: OrderType; qty: number; slPts: number; tpR: string; price: number };
function Ticket({ ticket, setTicket, price, light, disabled, onSubmit, pending, checks, rules, onChecklist }: {
  ticket: TicketState; setTicket: (f: (t: TicketState) => TicketState) => void; price: number; light: boolean; disabled: boolean; onSubmit: () => void; pending: number;
  checks: number; rules: number; onChecklist: () => void;
}) {
  const long = ticket.side === 'long';
  const risk = ticket.qty * ticket.slPts * POINT_VALUE;
  const entry = ticket.type === 'market' ? price : ticket.price || price;
  const set = (patch: Partial<TicketState>) => setTicket(t => ({ ...t, ...patch }));
  const muted = light ? 'text-slate-500' : 'text-slate-400';
  return (
    <GlassCard tint={light ? 0.7 : 0.55} blur={16} className="p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-[15px] font-bold">Nový obchod</h2>
        <button type="button" onClick={onChecklist} className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${checks === rules ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-400'}`}>Checklist {checks}/{rules}</button>
      </div>
      <div className="mt-3 grid gap-3">
        <GlassTabs aria-label="Směr" size="lg" value={ticket.side} onValueChange={v => set({ side: v })} className="w-full [&>*]:flex-1"
          highlightClassName={long ? 'bg-emerald-500 shadow-[0_6px_20px_rgba(16,185,129,.45)]' : 'bg-rose-500 shadow-[0_6px_20px_rgba(244,63,94,.45)]'}
          options={[
            { value: 'long', label: <span className={long ? 'text-white' : ''}>Long</span>, icon: <ArrowUpRight className={long ? 'text-white' : ''} /> },
            { value: 'short', label: <span className={!long ? 'text-white' : ''}>Short</span>, icon: <ArrowDownRight className={!long ? 'text-white' : ''} /> },
          ]} />
        <GlassTabs aria-label="Typ příkazu" size="sm" value={ticket.type} onValueChange={v => set({ type: v, price: v === 'market' ? 0 : ticket.price || Math.round(price * 4) / 4 })} className="w-full [&>*]:flex-1"
          options={[{ value: 'market', label: 'Market' }, { value: 'limit', label: 'Limit' }, { value: 'stop', label: 'Stop' }]} />
        <AnimatePresence initial={false}>
          {ticket.type !== 'market' && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
              <Stepper label="Cena" value={fmtPrice(ticket.price || price)} onMinus={() => set({ price: (ticket.price || price) - 0.25 })} onPlus={() => set({ price: (ticket.price || price) + 0.25 })} hint="nebo klikni do grafu" light={light} />
            </motion.div>
          )}
        </AnimatePresence>
        <div className="grid grid-cols-2 gap-2">
          <Stepper label="Kontrakty" value={`${ticket.qty}×`} onMinus={() => set({ qty: Math.max(1, ticket.qty - 1) })} onPlus={() => set({ qty: Math.min(10, ticket.qty + 1) })} light={light} />
          <Stepper label="Stop loss" value={`${ticket.slPts} b`} onMinus={() => set({ slPts: Math.max(4, ticket.slPts - 2) })} onPlus={() => set({ slPts: Math.min(80, ticket.slPts + 2) })} light={light} />
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className={`text-[12px] font-semibold ${muted}`}>Cíl</span>
          <GlassTabs aria-label="Take profit v R" size="sm" value={ticket.tpR} onValueChange={v => set({ tpR: v })}
            options={['1', '1.5', '2', '3'].map(v => ({ value: v, label: `${v.replace('.', ',')}R` }))} />
        </div>
        <div className={`data-tile grid grid-cols-3 gap-2 rounded-xl px-3 py-2 text-center ${light ? 'data-tile-light' : ''}`}>
          <Metric label="Riziko" value={fmtUsd(-risk, true)} tone="text-rose-400" />
          <Metric label="Zisk v cíli" value={fmtUsd(risk * Number(ticket.tpR))} tone="text-emerald-400" />
          <Metric label="Účtu" value={`${((risk / START_BALANCE) * 100).toFixed(2).replace('.', ',')} %`} />
        </div>
        <GlassButton material="tinted" size="lg" disabled={disabled} onClick={onSubmit}
          className={`w-full ${long ? 'bg-emerald-500' : 'bg-rose-500'} text-white`}>
          {long ? 'Koupit' : 'Prodat'} {ticket.qty}× {ticket.type === 'market' ? 'za market' : ticket.type === 'limit' ? 'limit' : 'stop'} · {fmtPrice(entry)}
        </GlassButton>
        {pending > 0 && <p className={`text-center text-[11px] ${muted}`}>Čekající příkaz je v grafu: táhni štítkem, × ho zruší.</p>}
      </div>
    </GlassCard>
  );
}

function Stepper({ label, value, onMinus, onPlus, hint, light }: { label: string; value: string; onMinus: () => void; onPlus: () => void; hint?: string; light: boolean }) {
  return (
    <div>
      <div className={`mb-1 flex justify-between px-1 text-[11px] font-semibold ${light ? 'text-slate-500' : 'text-slate-400'}`}><span>{label}</span>{hint && <span className="font-normal opacity-80">{hint}</span>}</div>
      <GlassButtonGroup aria-label={label} size="sm" material="clear" className="w-full">
        <GlassButtonGroupItem aria-label={`${label} méně`} onClick={onMinus}>−</GlassButtonGroupItem>
        <GlassButtonGroupText className="flex-1 justify-center font-mono font-bold tabular-nums">{value}</GlassButtonGroupText>
        <GlassButtonGroupItem aria-label={`${label} víc`} onClick={onPlus}>+</GlassButtonGroupItem>
      </GlassButtonGroup>
    </div>
  );
}

function Metric({ label, value, tone = '' }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-[10px] font-bold uppercase tracking-wider opacity-50">{label}</div>
      <div className={`truncate font-mono text-[13px] font-bold tabular-nums ${tone}`}>{value}</div>
    </div>
  );
}

// ── Otevřená pozice ─────────────────────────────────────────────────────────
function PositionCard({ replay, light, open }: { replay: Replay; light: boolean; open: { usd: number; r: number } }) {
  const p = replay.position!;
  const long = p.side === 'long';
  const lo = Math.min(p.sl, p.tp ?? p.entry), hi = Math.max(p.sl, p.tp ?? p.entry + Math.abs(p.entry - p.sl) * 2);
  const pct = Math.max(0, Math.min(1, (replay.price - lo) / (hi - lo)));
  const entryPct = (p.entry - lo) / (hi - lo);
  const win = open.usd >= 0;
  const perR = p.riskUsd / (p.qty * POINT_VALUE);
  return (
    <GlassCard tint={light ? 0.66 : 0.5} blur={16} className={`position-card p-4 ${win ? 'is-win' : 'is-loss'}`}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className={`grid size-7 place-items-center rounded-full text-white ${long ? 'bg-emerald-500' : 'bg-rose-500'}`}>{long ? <ArrowUpRight className="size-4" /> : <ArrowDownRight className="size-4" />}</span>
          <div className="leading-tight">
            <div className="text-[14px] font-bold">{long ? 'Long' : 'Short'} {p.qty}× MNQ</div>
            <div className="text-[11px] opacity-60">od {clock(p.openTime)} · vstup {fmtPrice(p.entry)}</div>
          </div>
        </div>
        {p.revenge && <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-400">msta?</span>}
      </div>
      <div className="mt-3 flex items-end justify-between">
        <div className={`pnl text-[34px] font-black leading-none tracking-tight tabular-nums ${win ? 'text-emerald-400' : 'text-rose-400'}`}>
          <span>{win ? '+' : '−'}</span><GlassCounter value={Math.abs(Math.round(open.usd))} follow /><span className="ml-1 text-[20px]">$</span>
        </div>
        <div className={`font-mono text-[18px] font-bold tabular-nums ${win ? 'text-emerald-400' : 'text-rose-400'}`}>{fmtR(open.r)}</div>
      </div>
      {/* Kde je cena mezi SL a TP */}
      <div className="mt-4">
        <div className={`relative h-2.5 rounded-full ${light ? 'bg-slate-900/10' : 'bg-white/10'}`}>
          <div className="absolute inset-y-0 left-0 rounded-l-full bg-gradient-to-r from-rose-500/70 to-rose-500/20" style={{ width: `${(long ? entryPct : 1 - entryPct) * 100}%`, left: long ? 0 : undefined, right: long ? undefined : 0 }} />
          <div className="absolute inset-y-0 rounded-r-full bg-gradient-to-r from-emerald-500/20 to-emerald-500/70" style={long ? { left: `${entryPct * 100}%`, right: 0 } : { left: 0, right: `${(1 - entryPct) * 100}%` }} />
          <div className="price-dot absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: `${pct * 100}%` }} />
        </div>
        <div className="mt-1.5 flex justify-between font-mono text-[10px] opacity-60">
          <span>{long ? 'SL' : 'TP'} {fmtPrice(lo)}</span><span>{long ? 'TP' : 'SL'} {fmtPrice(hi)}</span>
        </div>
      </div>
      <div className={`data-tile mt-3 grid grid-cols-3 gap-2 rounded-xl px-3 py-2 text-center ${light ? 'data-tile-light' : ''}`}>
        <Metric label="MFE" value={fmtR(p.mfe / perR)} tone="text-emerald-400" />
        <Metric label="MAE" value={fmtR(-p.mae / perR)} tone="text-rose-400" />
        <Metric label="Čas" value={`${Math.max(1, Math.round((replay.time - p.openTime) / 60) + 1)} min`} />
      </div>
      <div className="mt-3 flex gap-2">
        <GlassButton size="sm" className="!h-10 flex-1 text-[12px]" icon={<Target />} onClick={() => replay.breakeven()}>Na nulu</GlassButton>
        <GlassButton size="sm" className="!h-10 flex-1 text-[12px]" disabled={p.qty < 2} onClick={() => replay.closeHalf()}>Zavřít ½</GlassButton>
        <GlassButton material="tinted" className="!h-10 flex-1 bg-rose-500 text-[12px] text-white" icon={<X />} onClick={() => replay.flatten()}>Zavřít</GlassButton>
      </div>
    </GlassCard>
  );
}

// ── Hodnocení obchodu ───────────────────────────────────────────────────────
function RateCard({ trade, light, onSave }: { trade: Trade; light: boolean; onSave: (p: { setup: string; emotion: string; plan: boolean }) => void }) {
  const [setup, setSetup] = useState<string | undefined>(trade.revenge ? 'mimo' : undefined);
  const [emotion, setEmotion] = useState<string>(trade.revenge ? 'msta' : 'klid');
  const [plan, setPlan] = useState(!trade.revenge);
  const win = trade.pnl >= 0;
  return (
    <GlassCard tint={light ? 0.68 : 0.52} blur={16} className="p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-[15px] font-bold">Ohodnoť obchod #{trade.id}</h2>
        <span className={`font-mono text-[13px] font-bold ${win ? 'text-emerald-400' : 'text-rose-400'}`}>{fmtR(trade.r)}</span>
      </div>
      <p className="mt-0.5 text-[12px] opacity-60">{trade.side === 'long' ? 'Long' : 'Short'} {clock(trade.openTime)}–{clock(trade.closeTime)} · {trade.reason} · MFE {fmtR(trade.mfeR)}</p>
      <div className="mt-3 grid gap-3">
        <GlassSelect label="Setup" placeholder="Vyber setup" options={SETUPS} value={setup} onValueChange={v => setSetup(v as string)} className="w-full" />
        <GlassTabs aria-label="Emoce" size="sm" value={emotion} onValueChange={setEmotion} className="w-full [&>*]:flex-1" options={EMOTIONS as never} />
        <Switch checked={plan} onChange={setPlan} label="Podle plánu" size="sm" theme={light ? 'light' : 'dark'} color="#10b981" />
        <GlassButton material="tinted" className="w-full bg-violet-500 text-white" disabled={!setup} onClick={() => setup && onSave({ setup, emotion, plan })}>Uložit hodnocení</GlassButton>
      </div>
    </GlassCard>
  );
}

// ── Strážce (proti obchodování ze msty) ─────────────────────────────────────
function Guard({ kind, light, left, streak, totalR, onPause, onUnlock }: { kind: 'locked' | 'cool' | 'streak'; light: boolean; left: number; streak: number; totalR: number; onPause: () => void; onUnlock: () => void }) {
  const title = kind === 'locked' ? `Denní stop ${DAILY_STOP_R} R` : kind === 'cool' ? 'Pauza' : `${streak} ztráty v řadě`;
  const text = kind === 'locked' ? `Session je na ${fmtR(totalR)}. Ticket je zamčený, stejně jako v LIVE.` : kind === 'cool' ? 'Ticket se odemkne po odpočtu. Zatím projdi poslední obchody.' : 'Tady se v datech rodí série 7+ ztrát. Dej si minutu, než vstoupíš znovu.';
  return (
    <GlassCard tint={light ? 0.6 : 0.45} blur={16} optics={{ tintColor: light ? '#fff7ed' : '#2a1a08' }} className="guard p-4">
      <div className="flex items-start gap-3">
        <span className="guard-ring grid size-10 shrink-0 place-items-center rounded-full text-amber-400">
          {kind === 'cool' ? <span className="font-mono text-[13px] font-black">{left}</span> : <ShieldAlert className="size-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-bold text-amber-400">{title}</div>
          <p className="mt-0.5 text-[12px] opacity-75">{text}</p>
          {kind === 'streak' && <GlassButton size="sm" className="mt-2" onClick={onPause}>Pauza 60 s</GlassButton>}
          {kind === 'locked' && <GlassButton size="sm" className="mt-2" onClick={onUnlock}>Odemknout (jen backtest)</GlassButton>}
        </div>
      </div>
    </GlassCard>
  );
}

// ── Statistiky session (matná data) ─────────────────────────────────────────
function StatsCard({ stats, light, trades }: { stats: ReturnType<Replay['stats']>; light: boolean; trades: Trade[] }) {
  const w = 300, h = 74;
  const min = Math.min(0, ...stats.curve), max = Math.max(1, ...stats.curve);
  const pts = stats.curve.map((v, i) => [stats.curve.length === 1 ? 0 : (i / (stats.curve.length - 1)) * w, h - 6 - ((v - min) / (max - min)) * (h - 12)]);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const zeroY = h - 6 - ((0 - min) / (max - min)) * (h - 12);
  const bySetup = SETUPS.map(s => { const t = trades.filter(x => x.setup === s.value); return { ...s, n: t.length, r: t.reduce((a, x) => a + x.r, 0) }; }).filter(s => s.n > 0);
  return (
    <section className={`data-card rounded-[22px] p-4 ${light ? 'data-card-light' : ''}`}>
      <div className="flex items-center justify-between">
        <h2 className="text-[15px] font-bold">Session</h2>
        <span className="font-mono text-[12px] opacity-60">{fmtUsd(stats.balance, false)}</span>
      </div>
      <div className="mt-2 flex items-baseline gap-3">
        <div className={`text-[28px] font-black tabular-nums tracking-tight ${stats.totalR >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{fmtR(stats.totalR)}</div>
        <div className={`font-mono text-[13px] font-semibold ${stats.net >= 0 ? 'text-emerald-400/80' : 'text-rose-400/80'}`}>{fmtUsd(stats.net)}</div>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="mt-1 h-[74px] w-full overflow-visible" preserveAspectRatio="none">
        <defs>
          <linearGradient id="eq" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#8b5cf6" stopOpacity=".45" /><stop offset="1" stopColor="#8b5cf6" stopOpacity="0" /></linearGradient>
        </defs>
        <line x1="0" x2={w} y1={zeroY} y2={zeroY} stroke={light ? 'rgba(15,23,42,.15)' : 'rgba(255,255,255,.12)'} strokeDasharray="3 4" />
        {stats.curve.length > 1 && <path d={`${d} L${w},${h} L0,${h} Z`} fill="url(#eq)" className="eq-fill" />}
        <path d={stats.curve.length > 1 ? d : `M0,${zeroY} L${w},${zeroY}`} fill="none" stroke="#a78bfa" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" className="eq-line" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="mt-2 grid grid-cols-4 gap-2">
        <Metric label="Obchody" value={stats.count} />
        <Metric label="Win rate" value={`${Math.round(stats.winRate * 100)} %`} />
        <Metric label="Ø R" value={fmtR(stats.avgR).replace(' R', '')} />
        <Metric label="Max DD" value={fmtR(stats.maxDdR).replace(' R', '')} tone={stats.maxDdR < 0 ? 'text-rose-400' : ''} />
      </div>
      {bySetup.length > 0 && (
        <div className="mt-3 grid gap-1.5 border-t border-current/10 pt-3">
          {bySetup.map(s => (
            <div key={s.value} className="flex items-center justify-between text-[12px]">
              <span className="opacity-75">{s.label} <span className="opacity-50">· {s.n}</span></span>
              <span className={`font-mono font-bold ${s.r >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{fmtR(s.r)}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function TradesCard({ trades, light }: { trades: Trade[]; light: boolean }) {
  return (
    <section className={`data-card rounded-[22px] p-4 ${light ? 'data-card-light' : ''}`}>
      <h2 className="text-[15px] font-bold">Obchody</h2>
      {trades.length === 0 && <p className="mt-2 text-[12px] opacity-60">Zatím nic. Mezerník spustí replay, B a S otevřou obchod.</p>}
      <ul className="mt-2 grid gap-1.5">
        <AnimatePresence initial={false}>
          {[...trades].reverse().map(t => (
            <motion.li key={t.id} layout initial={{ opacity: 0, y: -10, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 380, damping: 30 }}
              className={`trade-row grid grid-cols-[auto_1fr_auto] items-center gap-3 rounded-xl px-3 py-2 ${light ? 'trade-row-light' : ''}`}>
              <span className={`grid size-6 place-items-center rounded-full text-[10px] font-black text-white ${t.side === 'long' ? 'bg-emerald-500' : 'bg-rose-500'}`}>{t.id}</span>
              <div className="min-w-0 leading-tight">
                <div className="truncate text-[12px] font-semibold">{t.side === 'long' ? 'Long' : 'Short'} {t.qty}× · {clock(t.openTime)} → {clock(t.closeTime)}</div>
                <div className="truncate text-[11px] opacity-55">{t.reason} · {SETUPS.find(s => s.value === t.setup)?.label ?? 'bez setupu'}{t.revenge ? ' · msta?' : ''}</div>
              </div>
              <div className={`text-right font-mono text-[12px] font-bold tabular-nums ${t.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{fmtR(t.r)}<div className="text-[10px] font-semibold opacity-70">{fmtUsd(t.pnl)}</div></div>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </section>
  );
}

// ── Konec session ───────────────────────────────────────────────────────────
function EndDialog({ open, onOpenChange, stats, trades }: { open: boolean; onOpenChange: (o: boolean) => void; stats: ReturnType<Replay['stats']>; trades: Trade[]; light?: boolean }) {
  const unrated = trades.filter(t => !t.setup).length;
  return (
    <GlassDialog open={open} onOpenChange={onOpenChange}>
      <GlassDialogContent className="w-[min(92vw,420px)]">
        <GlassDialogTitle>Ukončit session?</GlassDialogTitle>
        <GlassDialogDescription>
          {stats.count} obchodů · {fmtR(stats.totalR)} · win rate {Math.round(stats.winRate * 100)} %.
          {unrated > 0 ? ` ${unrated} ještě nemá setup, do statistik setupu se nezapočítá.` : ' Všechny obchody mají setup.'}
        </GlassDialogDescription>
        <div className="px-6 pb-2 pt-3">
          <GlassSlideToConfirm pendingLabel="Ukládám" successLabel="Uloženo" resetAfter={1600} fillClassName="bg-violet-500 text-white"
            onConfirm={() => new Promise<void>(r => setTimeout(() => { r(); toast.success('Session uložena', { description: 'Jen náhled: nic se nezapsalo.' }); setTimeout(() => onOpenChange(false), 900); }, 900))}>
            Přejeď pro uložení session
          </GlassSlideToConfirm>
        </div>
        <GlassDialogFooter>
          <GlassDialogClose>Pokračovat v replayi</GlassDialogClose>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}


createRoot(document.getElementById('root')!).render(<App />);
