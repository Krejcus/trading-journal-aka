/**
 * Náhled: replay backtestu v Liquid Glass, „připravený k obchodování“. Samostatná stránka nad
 * vzorovými daty MNQ, bez přihlášení a bez zápisů, do appky nezapojená. Kreslení a indikátory jsou
 * stejné ovladače @getcandlekit/charts jako graf v appce.
 * Pravidlo skla z appky: oblé a skleněné = ovládání, hranaté a matné = data.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowDownRight, ArrowUpRight, Camera, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ClipboardList, Eye, EyeOff, Flag, FunctionSquare, Keyboard, Layers, Lock, LockOpen, Maximize2, Moon, Pause, Play, Search, Settings2, ShieldAlert, SkipForward, Sun, GripVertical, Star, Target, Trash2, X, Rewind, Undo2, Redo2, Zap, Timer, RotateCcw, Eraser, CalendarDays, MousePointerClick, Shuffle } from 'lucide-react';
import { type DrawingToolId } from '@getcandlekit/charts';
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
import { INDICATOR_DEFS, REAL_UTC, type ActiveInd, type ChartHandle, type Hover, type LegendRow, type Overlays, type PanelApi } from './Chart';
import { ChartGrid, DrawingTools, type ContextAt } from './Panels';
import { ContextMenu, LayoutMenu, WorkspaceDialog, WorkspaceMenu, type ContextItem, type WorkspaceAction } from './menus';
import { createEngines, defaultWorkspace, keep, load, readWorkspace, useHistory, type PanelState, type Workspace } from './workspace';
import ChartSettingsDialog from '../../components/ChartSettingsDialog';
import { ChartWorkspaceStatusRow } from '../../components/ChartWorkspaceStatusRow';
import { defaultChartSettings, type ChartSettings } from '../../services/chartSettings';
import { chartClickOrderOptions, createBacktestQuickOrderDraft } from '../../services/backtestQuickOrder';
import { calculatePositionMetrics, isPositionDrawing, type PositionDrawing } from '../../services/chartPositionDrawing';
import { countManualChartDrawings, removeManualChartDrawings } from '../../services/chartContextMenu';
import { getChartWorkspaceLayout } from '../../services/chartWorkspaceLayouts';
import * as Icons from './toolIcons';
import { AccountRow, type AccountTab } from './AccountRow';
import { BACKTEST_SESSION_SHORT, backtestNoteSessionAt } from '../../services/backtestSessionNotes';
import { MentorPanel, useMentor } from './mentor';
import { MentorLayer } from './ink';
import { AlphaTradeDrawingToolbar } from '../../components/CandleKitTradeChart';
import ReplayGoToMenu from '../../components/ReplayGoToMenu'
// Skleněné Go to z appky bere prvky ze skleněného balíku, appka ho instaluje až se zapnutým vzhledem.
import * as glassKit from '../../components/at-glass/kit'
import { installKit } from '../../components/at-glass/glassUi'
installKit(glassKit);
import { defaultReplayGoToSettings, resolveReplayGoTo, REPLAY_GO_TO_FAILURE_MESSAGES, type ReplayGoToRequest, type ReplayGoToSettings } from '../../services/replayGoTo';
import { TimeframeBar } from './TimeframeBar';
import { timeframeMinutes, type MarketTimeframe } from '../../services/marketData';
import { chartCursorCss, getChartCursorMode, subscribeChartCursorMode } from '../../services/chartCursorMode';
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
type Template = { id: string; label: string; ind: ActiveInd[]; ov: Partial<Overlays> };
const TEMPLATES: Template[] = [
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
    { id: 'Rectangle', title: 'Obdélník', icon: Icons.RectangleToolIcon }, { id: 'Circle', title: 'Elipsa', icon: Icons.CircleToolIcon },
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
  useReplay(replay);
  const wide = useWide(1024);
  const [theme, setTheme] = useState<Theme>(params.get('theme') === 'light' ? 'light' : 'dark');
  const light = theme === 'light';
  // Celé rozložení (panely, layout, vzhled) v jednom objektu; ukázkové adresy startují vždy z výchozího stavu.
  const demo = ['demo', 'scene', 'tf', 'tab'].some(k => params.has(k));
  const [ws, setWs] = useState<Workspace>(() => (demo ? null : readWorkspace(load<string>('replay-preview:workspace', ''))) ?? defaultWorkspace(params.get('tf') || '5', TEMPLATES[0].ind));
  const wsRef = useRef(ws);
  wsRef.current = ws;
  const [activeRaw, setActive] = useState(0);
  const [maximized, setMaximized] = useState(false);
  // Na telefonu se vejde jen jeden graf.
  const shown = useMemo<Workspace>(() => (wide ? ws : { ...ws, layout: '1' }), [ws, wide]);
  const panelCount = getChartWorkspaceLayout(shown.layout).panelCount;
  const active = Math.min(activeRaw, panelCount - 1);
  const activeRef = useRef(active);
  activeRef.current = active;
  const apis = useRef<(PanelApi | null)[]>([]);
  const engines = useMemo(() => {
    const list = createEngines(() => wsRef.current.panels[activeRef.current].tf, () => apis.current[activeRef.current]?.visiblePrices() ?? null);
    list.forEach((e, i) => { try { e.import(wsRef.current.drawings[i]); } catch { /* poškozené kresby se vynechají */ } });
    return list;
  }, []);
  const drawEngine = engines[ws.sync.drawings ? 0 : active];
  const patchPanel = useCallback((f: (p: PanelState) => Partial<PanelState>, all = false) => setWs(w => ({ ...w, panels: w.panels.map((p, i) => (all || i === activeRef.current ? { ...p, ...f(p) } : p)) })), []);
  const { tf, ov: overlays, ind: indicators, symbol } = ws.panels[active];
  const setTf = useCallback((t: string) => patchPanel(() => ({ tf: t }), wsRef.current.sync.interval), [patchPanel]);
  const setIndicators = useCallback((f: ActiveInd[] | ((l: ActiveInd[]) => ActiveInd[])) => patchPanel(p => ({ ind: typeof f === 'function' ? f(p.ind) : f })), [patchPanel]);
  const setOverlays = useCallback((f: (o: Overlays) => Overlays) => patchPanel(p => ({ ov: f(p.ov) })), [patchPanel]);
  const snapshot = () => JSON.stringify({ ...wsRef.current, drawings: engines.map(e => e.export()) } satisfies Workspace);
  const applyWs = (w: Workspace) => {
    engines.forEach((e, i) => { e.select(null); e.import(w.drawings[i] ?? '[]'); });
    wsRef.current = w;
    setWs(w);
  };
  const history = useHistory(snapshot, applyWs, json => { if (!demo) keep('replay-preview:workspace', json); });
  const touch = history.touch;
  useEffect(() => { touch(); }, [ws, touch]);
  useEffect(() => { const offs = engines.map(e => e.onChange(touch)); return () => offs.forEach(f => f()); }, [engines, touch]);
  const undo = () => { const l = history.undo(); if (l) toast(`Zpět: ${l}`); };
  const redo = () => { const l = history.redo(); if (l) toast(`Dopředu: ${l}`); };
  const [wsAction, setWsAction] = useState<WorkspaceAction | null>(null);
  const [recover, setRecover] = useState<string | null>(null);
  const [ctx, setCtx] = useState<ContextAt | null>(null);
  const closeCtx = useCallback(() => setCtx(null), []);
  const [selecting, setSelecting] = useState(false);
  // Okno nastavení ukazuje změny hned v grafu; Zrušit vrátí stav před otevřením.
  const [lookBackup, setLookBackup] = useState<PanelState['look'] | null>(null);
  const handles = useRef<(ChartHandle | null)[]>([]);
  const [speed, setSpeed] = useState<string>('5');
  // Interval přehrávání: o kolik se posune šipka i jedna „vteřina“ přehrávání. Auto = timeframe grafu.
  const [stepTf, setStepTf] = useState<string>('auto');
  const [playing, setPlaying] = useState(false);
  const [lens, setLens] = useState(false);
  const [pauseOnFill, setPauseOnFill] = useState(true);
  const [hover, setHover] = useState<Hover>(null);
  const [ticket, setTicket] = useState({ side: 'long' as Side, type: 'market' as OrderType, qty: 2, slPts: 20, tpR: '2', price: 0, sizing: 'qty' as 'qty' | 'risk', risk: 100 });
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
  // Sbalení lišty kreslení si graf pamatuje pod stejným klíčem jako appka.
  const [railCollapsed, setRailCollapsed] = useState(() => { try { return localStorage.getItem('alphatrade:chart-drawing-rail-collapsed') === '1'; } catch { return false; } });
  const collapseRail = (v: boolean) => { setRailCollapsed(v); try { localStorage.setItem('alphatrade:chart-drawing-rail-collapsed', v ? '1' : '0'); } catch { /* jen pohodlí */ } };
  // Mentor, lupa i nástroje mluví vždy s aktivním grafem.
  const chartRef = useRef<ChartHandle | null>(null);
  chartRef.current = handles.current[active] ?? null;
  const themeBtn = useRef<HTMLSpanElement>(null);
  const mentor = useMentor({ replay, day, drawEngine, chart: chartRef, tf, setTf, setPlaying: p => setPlaying(p), hoverRef, light });

  useEffect(() => { document.documentElement.classList.toggle('light-theme', light); }, [light]);
  useEffect(() => { if (coolUntil <= Date.now()) return; const t = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(t); }, [coolUntil]);
  useEffect(() => drawEngine.onChange(() => setTool(drawEngine.getActiveTool())), [drawEngine]);
  useEffect(() => {
    const apply = (mode = getChartCursorMode()) => handles.current.forEach(h => h?.drawing.setPointerMode(mode, chartCursorCss(mode)));
    const t = setTimeout(apply, 500);
    const off = subscribeChartCursorMode(apply);
    return () => { clearTimeout(t); off(); };
  }, [ws.layout, ws.sync.drawings]);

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

  const look = ws.panels[active].look[light ? 'light' : 'dark'];
  const whole = look.replay.candleMode === 'whole';
  // Přehrávání: 1× = jedna 1m svíčka za sekundu, svíčka dorůstá po 12 krocích.
  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now(), acc = 0;
    const loop = (t: number) => {
      const step = Number(stepTf === 'auto' ? tf : stepTf);
      acc += ((t - last) / 1000) * Number(speed) * SUB * step;
      last = t;
      const n = Math.floor(acc);
      if (whole) {
        // „Celá svíčka naráz“ z nastavení grafu: čeká se na celý krok.
        if (acc >= SUB * step) { acc %= SUB * step; if (replay.atEnd) { setPlaying(false); return; } replay.stepBar(step); }
      } else if (n > 0) { acc -= n; if (!replay.advance(n)) { setPlaying(false); return; } }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, stepTf, tf, replay, whole]);

  const tfNum = Number(tf);
  const stepNum = stepTf === 'auto' ? tfNum : Number(stepTf);
  const cooling = coolUntil > now;
  const blocked = replay.locked ? 'Denní stop: ticket je zamčený' : cooling ? 'Pauza strážce ještě běží' : replay.position ? 'Už máš otevřenou pozici' : null;
  const place = useCallback((o: Parameters<Replay['submit']>[0]) => {
    if (blocked) { toast.warning(blocked); return false; }
    if (o.qty < 1) { toast.warning('Riziko nestačí ani na 1 kontrakt', { description: 'Zvyš riziko, nebo zmenši stop loss.' }); return false; }
    if (!replay.submit(o)) return false;
    setChecks(RULES.map(() => false));
    return true;
  }, [blocked, replay]);
  const submit = useCallback((side?: Side, type?: OrderType) => {
    const t = { ...ticket, side: side ?? ticket.side, type: type ?? ticket.type };
    place({ side: t.side, type: t.type, qty: ticketQty(t), price: t.type === 'market' ? replay.price : t.price || replay.price, slPts: t.slPts, tpPts: t.slPts * Number(t.tpR) });
  }, [ticket, replay, place]);
  /** Objednávka z position boxu: vstup, SL, TP a počet kontraktů z rizika boxu. */
  const quickOrder = (d: PositionDrawing) => {
    try {
      const o = createBacktestQuickOrderDraft(d, { close: replay.price } as never);
      const entry = o.price ?? replay.price;
      const ok = place({ side: o.side === 'buy' ? 'long' : 'short', type: o.type, qty: o.quantity, price: entry, slPts: Math.abs(entry - o.stopLoss), tpPts: Math.abs(o.takeProfit - entry) });
      if (ok && look.trading.removePositionBoxAfterOrder) drawEngine.remove(d.id);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Objednávku z boxu nejde vytvořit'); }
  };
  /** Nevzal: box zmizí z rozhodování, ale replay dál sleduje, jak by dopadl. */
  const skipBox = (d: PositionDrawing) => {
    const m = calculatePositionMetrics(d);
    if (!m || !m.stopTicks) { toast.error('Position box nemá kompletní vstup, TP a SL'); return; }
    replay.skip({ side: d.tool === 'LongPosition' ? 'long' : 'short', entry: m.entry, sl: m.stop, tp: m.target });
    toast('Uloženo jako nevzatý obchod', { description: 'Výsledek uvidíš v panelu Obchody.' });
  };
  const pickStart = () => {
    if (replay.position || replay.pending.length) { toast.warning('Nejdřív zavři pozici a zruš příkazy'); return; }
    setPlaying(false); pickTool(null); setSelecting(true); replay.setReveal(true);
  };
  const cancelStart = () => { setSelecting(false); replay.setReveal(false); };
  const startAt = (index: number) => {
    setSelecting(false);
    if (!replay.startAt(index)) { replay.setReveal(false); toast.warning('Nejdřív zavři pozici a zruš příkazy'); return; }
    toast(`Replay začíná v ${clock(replay.time)}`, index < day.replayStart - 1 ? { description: 'Dřív začít nejde, náhled má před tím jen historii.' } : undefined);
  };
  const startAtTime = (time: number) => { const k = day.bars.findIndex(b => b.time >= time); startAt(k < 0 ? day.bars.length - 2 : k); };
  const maximize = () => { if (panelCount > 1) setMaximized(m => !m); };
  const setLook = (next: ChartSettings, all = false) => patchPanel(p => ({ look: { ...p.look, [light ? 'light' : 'dark']: next } }), all);

  const pickTool = (id: DrawingToolId | null) => {
    if (id === null || drawEngine.getActiveTool() === id) { drawEngine.stopTool(); handles.current.forEach(h => h?.drawing.setPointerMode('cross')); }
    else { drawEngine.startTool(id); }
    setTool(drawEngine.getActiveTool());
  };

  // Klávesy jako v appce.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, [role="slider"], [role="listbox"], [role="menu"], [role="dialog"]')) return;
      const k = e.key.toLowerCase();
      if (selecting && e.key === 'Escape') { cancelStart(); return; }
      if (e.altKey && e.key === 'Enter') { e.preventDefault(); maximize(); return; }
      if (e.altKey && e.code === 'KeyR') { e.preventDefault(); apis.current[active]?.reset(); return; }
      if ((e.metaKey || e.ctrlKey) && (k === 'z' || k === 'y')) { e.preventDefault(); if (k === 'y' || e.shiftKey) redo(); else undo(); return; }
      if (selecting) return;
      if (e.altKey) {
        const map: Record<string, DrawingToolId> = { t: 'TrendLine', h: 'HorizontalLine', j: 'HorizontalRay', v: 'VerticalLine', f: 'FibRetracement' };
        const code = e.code.replace('Key', '').toLowerCase();
        if (map[code]) { e.preventDefault(); pickTool(map[code]); }
        return;
      }
      if (e.metaKey || e.ctrlKey) return;
      if (e.key === ' ') { e.preventDefault(); setPlaying(p => !p); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); replay.stepBar(stepNum); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); replay.back(stepNum); }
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

  const changeTheme = () => {
    const next: Theme = light ? 'dark' : 'light';
    if (themeBtn.current) turnTheme(next, themeBtn.current, t => setTheme(t as Theme));
    else setTheme(next);
  };
  // Vlastní a oblíbené šablony (náhled: jen v prohlížeči).
  const [ownTpl, setOwnTpl] = useState<Template[]>(() => load('replay-preview:templates', []));
  const [favTpl, setFavTpl] = useState<string[]>(() => load('replay-preview:template-favorites', []));
  const templates = [...TEMPLATES, ...ownTpl];
  const toggleFavTpl = (id: string) => { const next = favTpl.includes(id) ? favTpl.filter(x => x !== id) : [...favTpl, id]; setFavTpl(next); keep('replay-preview:template-favorites', next); };
  const saveTemplate = () => {
    const n = ownTpl.length + 1, next = [...ownTpl, { id: `own-${n}`, label: `Šablona ${n}`, ind: structuredClone(indicators), ov: { ...overlays } }];
    setOwnTpl(next); keep('replay-preview:templates', next); toast.success(`Uloženo jako Šablona ${n}`);
  };
  const applyTemplate = (id: string) => {
    const t = templates.find(x => x.id === id)!;
    setIndicators(t.ind);
    setOverlays(o => ({ ...o, ...t.ov }));
    toast(`Šablona: ${t.label}`);
  };
  const toggleInd = (name: string) => setIndicators(list => {
    const def = INDICATOR_DEFS.find(d => d.name === name)!;
    return list.some(i => i.name === name) ? list.filter(i => i.name !== name) : [...list, { name, params: { ...def.defaultInputs } }];
  });

  // Na počítači graf vyplňuje celou plochu a lišty plavou nad ním: tolik místa mu shora a zleva zakrývají.
  const barTop = wide ? 56 : 0, barLeft = wide && !railCollapsed ? 54 : 0;
  // Tlačítka v horní liště lámou graf pod sebou: když se pohne, načtou si ho po chvilce znovu.
  const headRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!wide) return;
    let id = 0;
    const later = (e?: Event) => {
      if (e?.type === 'pointermove' && !(e as PointerEvent).buttons) return;
      clearTimeout(id);
      id = window.setTimeout(() => headRef.current?.querySelectorAll('[data-glass-host]').forEach(el => el.dispatchEvent(new Event('glass-measure'))), 180);
    };
    const off = replay.subscribe(() => later());
    addEventListener('wheel', later, { passive: true }); addEventListener('pointermove', later);
    return () => { clearTimeout(id); off(); removeEventListener('wheel', later); removeEventListener('pointermove', later); };
  }, [wide, replay]);

  const cell = maximized ? { x: 0, y: 0 } : getChartWorkspaceLayout(shown.layout).cells[active];
  const insets = { left: cell.x < 0.001 ? barLeft : 0, top: cell.y < 0.001 ? barTop : 0 };
  const selected = drawEngine.getSelectedId() ? drawEngine.getById(drawEngine.getSelectedId()!) : undefined;
  const box = selected && isPositionDrawing(selected) ? selected : null;
  const drawn = countManualChartDrawings(drawEngine), ordQty = ticketQty(ticket);
  const ctxItems: ContextItem[] = !ctx ? [] : [
    ...(box ? [
      { label: 'Nevzal', icon: <Timer />, hint: box.tool === 'LongPosition' ? 'Long' : 'Short', run: () => skipBox(box) },
      ...(look.trading.quickOrderButton ? [{ label: 'Objednávka z position boxu', icon: <Zap />, disabled: blocked ?? false, run: () => quickOrder(box) }] : []), null,
    ] : []),
    ...(ctx.price === null ? [] : [
      ...chartClickOrderOptions({ price: ctx.price, marketPrice: replay.price, quantity: ordQty, tickSize: 0.25, symbol: 'MNQ' }).map((o): ContextItem => ({
        label: o.label, icon: o.side === 'buy' ? <ArrowUpRight /> : <ArrowDownRight />, tone: o.side, disabled: blocked ?? false,
        run: () => { place({ side: o.side === 'buy' ? 'long' : 'short', type: o.type, qty: o.quantity, price: o.price, slPts: ticket.slPts, tpPts: ticket.slPts * Number(ticket.tpR) }); },
      })), null,
    ]),
    { label: 'Srovnat graf', icon: <RotateCcw />, hint: '⌥R', run: () => apis.current[ctx.panel]?.reset() },
    ...(panelCount > 1 ? [{ label: maximized ? 'Zpět na všechny grafy' : 'Zvětšit graf', icon: <Maximize2 />, hint: '⌥↩', run: maximize }] : []), null,
    { label: `Odebrat indikátory (${indicators.length})`, icon: <FunctionSquare />, disabled: !indicators.length, run: () => setIndicators([]) },
    { label: `Odebrat kresby (${drawn})`, icon: <Eraser />, disabled: !drawn, run: () => { removeManualChartDrawings(drawEngine); } }, null,
    { label: 'Nastavení grafu…', icon: <Settings2 />, run: () => setLookBackup(ws.panels[active].look) },
  ];

  const guard = replay.locked ? 'locked' : cooling ? 'cool' : stats.lossStreak >= 2 ? 'streak' : null;
  const panelOpen = panel || !wide;
  const muted = light ? 'text-slate-500' : 'text-slate-400';
  // Na počítači žije lišta grafu v horní liště; na telefonu zůstává nad grafem.
  // Horní lišta se skládá podle skutečného místa: co se nevejde, schová se po stupních (popisky, zkratky, zpět, lupa).
  // Oblíbené timeframy se neschovávají nikdy, v krajním případě se v liště posouvají do strany.
  const barRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = barRef.current, bar = row?.querySelector<HTMLElement>('.chart-toolbar');
    if (!row || !bar || !wide) { if (row) delete row.dataset.fold; return; }
    const fit = () => {
      for (let level = 0; level <= 8; level++) {
        row.dataset.fold = String(level);
        // Rezerva na popisek, který se u nástrojů rozbalí pod myší.
        if (bar.getBoundingClientRect().right - [...bar.children].reduce((x, el) => x + el.getBoundingClientRect().width + 6, bar.getBoundingClientRect().left) >= (level < 6 ? 56 : 0)) break;
      }
      row.querySelectorAll('[data-glass-host]').forEach(el => el.dispatchEvent(new Event('glass-measure')));
    };
    const watch = new ResizeObserver(fit);
    [row, bar.querySelector('.tf-bar')].forEach(el => el && watch.observe(el));
    fit();
    return () => watch.disconnect();
  }, [wide, favTpl, templates, indicators.length, mentor.unread > 0]);
  const togglePanel = (t: typeof tab) => { if (panel && tab === t) setPanel(false); else { setTab(t); setPanel(true); } };
  /** Nevzal ze spodního řádku bere vybraný position box, jinak naposledy nakreslený. */
  const skipLast = () => {
    const boxes = drawEngine.getDrawings().filter(isPositionDrawing) as PositionDrawing[];
    const box = boxes.find(d => d.id === drawEngine.getSelectedId()) ?? boxes.at(-1);
    if (box) skipBox(box);
    else toast('Nejdřív nakresli position box', { description: 'Podle něj replay sleduje, jak by nevzatý obchod dopadl.' });
  };
  const planScope = backtestNoteSessionAt(replay.time + REAL_UTC);
  const toolbar = (
    <ChartToolbar inline={wide} templates={templates} favTpl={favTpl} toggleFavTpl={toggleFavTpl} onSaveTemplate={saveTemplate} light={light} tf={tf} setTf={setTf} indCount={indicators.length} onIndicators={() => setIndOpen(true)} onTemplate={applyTemplate}
            overlays={overlays} setOverlays={setOverlays} lens={lens} setLens={setLens} onFit={() => chartRef.current?.fit()}
            onSnap={() => { chartRef.current?.snapshot(); toast.success('Snímek grafu uložen k obchodu', { description: 'Jen náhled: nic se nezapsalo.' }); }}
            panel={panel ? tab : null} openPanel={togglePanel} wide={wide} unread={mentor.unread}
            symbol={symbol} setSymbol={v => patchPanel(() => ({ symbol: v }), ws.sync.symbol)} history={{ ...history, undo, redo }} onSettings={() => setLookBackup(ws.panels[active].look)}>
      <LayoutMenu id={ws.layout} sync={ws.sync} maximized={maximized} onMaximize={maximize}
        onLayout={id => { setMaximized(false); setWs(w => ({ ...w, layout: id, cuts: {} })); }}
        onSync={(key, on) => {
          // Vypnutí společných kreseb: každý graf si nechá jejich kopii a dál si vede vlastní.
          if (key === 'drawings' && !on) { const all = engines[0].export(); engines.slice(1).forEach(e => e.import(all)); }
          setWs(w => ({ ...w, sync: { ...w.sync, [key]: on }, panels: on && (key === 'symbol' || key === 'interval') ? w.panels.map(p => (key === 'symbol' ? { ...p, symbol } : { ...p, tf })) : w.panels }));
        }} />
      <WorkspaceMenu onOpen={setWsAction} onRecover={recover ? () => { const w = readWorkspace(recover); if (w) applyWs(w); setRecover(null); toast('Vráceno před načtení'); } : undefined}
        onAppLook={() => { patchPanel(() => ({ look: { dark: defaultChartSettings(true), light: defaultChartSettings(false) } }), true); toast('Grafy mají barvy z appky'); }}
        onReset={() => { setRecover(snapshot()); setMaximized(false); setWs(w => ({ ...defaultWorkspace('5', TEMPLATES[0].ind), drawings: w.drawings })); toast('Výchozí rozložení', { description: 'Kresby zůstaly.' }); }} />
    </ChartToolbar>
  );

  return (
    <div className={`replay-root aurora relative flex min-h-dvh flex-col lg:h-dvh lg:overflow-hidden ${light ? 'text-slate-900' : 'text-slate-100'}`}>
      <GlassToaster title="Události replaye" side={wide ? "bottom" : "top"} align="end" offset={wide ? (panel ? 190 : 70) : 64} />

      {/* ── Horní lišta: session a účet ─────────────────────────────── */}
      <header ref={headRef} className="relative z-30 px-3 pt-2.5 lg:absolute lg:inset-x-0 lg:top-0 lg:px-2 lg:pt-2">
        <GlassCard live tint={light ? 0.62 : 0.5} blur={14} className="!rounded-full px-1.5 py-1">
          <div ref={barRef} className="top-row flex items-center gap-1.5 lg:gap-3">
            <GlassButton aria-label="Zpět na session" size="sm" className="!h-8 !w-8 !px-0" icon={<ChevronLeft />} onClick={() => toast('Jen náhled: Session se otevře v appce')} />
            {wide ? toolbar : (
            <div className="flex items-center gap-2">
              <span className="brand-mark grid size-7 place-items-center rounded-full text-[12px] font-black text-white">α</span>
              <div className="leading-tight">
                <div className="text-[13px] font-bold">Londýn + NY · MNQ</div>
                <div className={`hidden text-[11px] sm:block ${muted}`}>Backtest · St 12. 11. 2025 · účet 50k</div>
              </div>
            </div>
            )}
            <div className="ml-auto flex shrink-0 items-center gap-1.5 lg:ml-0">
              <span className="fold-keys hidden md:inline-flex"><GlassPopover>
                <GlassPopoverTrigger className="!h-8 !px-3" aria-label="Klávesové zkratky"><Keyboard className="size-4" /></GlassPopoverTrigger>
                <GlassPopoverContent side="bottom" align="end" className="w-80">
                  <GlassPopoverTitle>Zkratky</GlassPopoverTitle>
                  <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
                    {[['Mezerník', 'Přehrát / pauza'], ['→ / ←', 'Svíčka dopředu / zpět'], ['B / S', 'Long / short za market'], ['X', 'Zavřít pozici'], ['I', 'Indikátory'], ['L', 'Lupa'], ['⌥T ⌥H ⌥J', 'Trend, horizontála, paprsek'], ['⌥F', 'Fibonacci'], ['⌥R', 'Srovnat graf'], ['⌥↩', 'Zvětšit aktivní graf'], ['⌘Z / ⇧⌘Z', 'Zpět / dopředu'], ['Esc', 'Zrušit nástroj'], ['⌫', 'Smazat vybranou kresbu']].map(([k, v]) => (
                      <div key={k} className="contents"><dt><kbd className="kbd">{k}</kbd></dt><dd className="opacity-80">{v}</dd></div>
                    ))}
                  </dl>
                </GlassPopoverContent>
              </GlassPopover></span>
              <span ref={themeBtn} className="fold-theme inline-flex">
                <GlassButton aria-label="Přepnout motiv" className="!h-8 !w-8 !px-0" onClick={changeTheme} icon={light ? <Moon /> : <Sun />} />
              </span>
              <GlassButton key={theme} material={light ? 'tinted' : 'clear'} aria-label="Ukončit session" className={`!h-8 max-sm:!w-8 max-sm:!px-0 ${light ? 'bg-slate-900 text-white' : ''}`} icon={<Flag />} onClick={() => { setPlaying(false); setEndOpen(true); }}>
                <span className="fold-end hidden sm:inline">Ukončit</span>
              </GlassButton>
            </div>
          </div>
        </GlassCard>
      </header>

      <main className="relative z-10 flex min-h-0 flex-1 flex-col gap-3 px-1.5 pb-1.5 pt-1.5 lg:flex-row lg:gap-0 lg:p-0" style={{ '--bar-top': `${barTop}px`, '--bar-left': `${barLeft}px` } as React.CSSProperties}>
        {/* ── Kreslicí lišta ─────────────────────────────────────────── */}
        {wide && (
          // Lišta i oblíbené plavou nad grafem; oblíbené se drží v ploše pod horní lištou.
          <div className="pointer-events-none absolute bottom-[34px] left-1.5 z-20 [&_.alphatrade-chart-favorites-toolbar]:pointer-events-auto" style={{ top: barTop, right: panel ? 404 : 78 }}>
          <div className={`${light ? '' : 'dark'} relative h-full transition-[width] duration-300 ${railCollapsed ? 'w-0' : 'w-[52px]'}`}>
            <AlphaTradeDrawingToolbar isDark={!light} drawingEngine={drawEngine} indicatorCount={indicators.length} onRemoveIndicators={() => setIndicators([])}
              docked liquidGlass collapsed={railCollapsed} onCollapsedChange={collapseRail} />
          </div>
          </div>
        )}

        {/* ── Graf ────────────────────────────────────────────────────── */}
        <section className={`chart-card relative flex h-[68dvh] min-w-0 flex-none lg:flex-1 flex-col overflow-hidden lg:h-auto ${light ? 'chart-card-light' : ''}`}>
          {!wide && toolbar}
          <div className={`relative min-h-0 flex-1 ${picking ? 'astra-picking' : ''}`}
            onClickCapture={e => { if (!picking) return; const h = hoverRef.current; if (h) { e.stopPropagation(); setAttach(h.bar); setPicking(false); setTab('astra'); setPanel(true); } }}>
            <ChartGrid replay={replay} ws={shown} setCuts={cuts => setWs(w => ({ ...w, cuts }))} active={active} setActive={setActive} maximized={maximized && panelCount > 1} engines={engines} light={light} lens={lens}
              barTop={barTop} barLeft={barLeft} apis={apis} onHandle={(k, h) => { handles.current[k] = h; if (k === activeRef.current) chartRef.current = h; }}
              selecting={selecting} onStart={startAtTime} onContext={setCtx}
              pickPrice={ticket.type !== 'market'} onPick={p => setTicket(t => ({ ...t, price: Math.round(p * 4) / 4 }))} onHover={h => { hoverRef.current = h; setHover(h); }}
              legend={v => (
                <Legend bar={v.bar} prev={v.prev} tf={tfLabel(v.state.tf)} symbol={v.state.symbol} line={v.state.look[light ? 'light' : 'dark'].statusLine} rows={v.rows} light={light} overlays={v.state.ov} setOverlays={setOverlays}
                  onToggle={name => setIndicators(l => l.map(i => (i.name === name ? { ...i, hidden: !i.hidden } : i)))}
                  onRemove={name => setIndicators(l => l.filter(i => i.name !== name))}
                  onParams={(name, p) => setIndicators(l => l.map(i => (i.name === name ? { ...i, params: { ...i.params, ...p } } : i)))}
                  indicators={v.state.ind} />
              )}>
              {ticket.type !== 'market' && !replay.position && (
                <div className="pointer-events-none absolute left-1/2 top-[calc(var(--bar-top,0px)+12px)] z-10 -translate-x-1/2">
                  <div className="pick-hint rounded-full px-3 py-1.5 text-[12px] font-semibold">Klikni do grafu: cena {ticket.type === 'limit' ? 'limitu' : 'stopu'}</div>
                </div>
              )}
              {!selecting && <MentorLayer key={active} api={mentor} chart={chartRef} left={insets.left} top={insets.top + (panelCount > 1 && !maximized ? 34 : 0)} />}
              {picking && <div className="pointer-events-none absolute left-1/2 top-[calc(var(--bar-top,0px)+12px)] z-10 -translate-x-1/2"><div className="pick-hint rounded-full px-3 py-1.5 text-[12px] font-semibold">Klikni na svíčku, na kterou se chceš Astry zeptat</div></div>}
            </ChartGrid>
            <div className="drawing-tools pointer-events-none absolute inset-x-0 bottom-0 z-[28]" style={{ top: barTop + 6 }}>
              <DrawingTools engine={drawEngine} light={light} quickOrder={look.trading.quickOrderButton} onQuickOrder={quickOrder} quickOrderBlocked={blocked} onSkip={skipBox} />
            </div>
            {selecting && <div className="pick-hint absolute left-1/2 z-[29] flex -translate-x-1/2 items-center gap-2 rounded-full px-3 py-1.5 text-[12px] font-semibold" style={{ top: barTop + 12 }}>Klikni na svíčku, od které má replay začít<button type="button" className="underline underline-offset-2" onClick={cancelStart}>Zrušit</button></div>}
          {!selecting && <ReplayBar replay={replay} onPickStart={pickStart} onStartAt={startAt} light={light} playing={playing} setPlaying={setPlaying} speed={speed} setSpeed={setSpeed} tf={tfNum} stepTf={stepTf} setStepTf={setStepTf}
              pauseOnFill={pauseOnFill} setPauseOnFill={setPauseOnFill} />}
          </div>
          <div className="status-row relative z-[31] shrink-0">
            {wide && <AccountRow balance={stats.balance} realized={stats.net} open={open.usd} symbol="MNQ" price={replay.price}
              position={replay.position ? `${replay.position.side === 'long' ? 'LONG' : 'SHORT'} ${replay.position.qty}` : null}
              stop={{ value: `${fmtR(Math.min(0, stats.totalR)).replace(' R', '')} / ${DAILY_STOP_R} R`, near: stats.totalR <= DAILY_STOP_R + 1 }}
              plan={{ label: `Plán ${BACKTEST_SESSION_SHORT[planScope.session]}`, done: checks.every(Boolean) }}
              trades={replay.trades.length + replay.missed.length} tab={panel && tab !== 'astra' ? tab as AccountTab : null} onTab={togglePanel} onSkip={skipLast} />}
            <ChartWorkspaceStatusRow isDark={!light} timeZone="Europe/Prague" timeZoneLabel="Praha" defaultGoToTime={() => replay.time + REAL_UTC}
            onRange={r => (ws.sync.dateRange ? apis.current.slice(0, panelCount) : [apis.current[active]]).forEach(a => a?.last(r.seconds))}
            onGoToTime={t => { const at = t - REAL_UTC; if (at > replay.time || at < day.bars[0].time) toast.warning('Tohle v grafu ještě není', { description: 'Náhled má jeden den dat a budoucnost skrývá.' }); else apis.current[active]?.center(at); }} /></div>
        </section>

        {/* ── Pravý panel ─────────────────────────────────────────────── */}
        <AnimatePresence initial={false}>
          {panelOpen && (
            <motion.aside key="panel" initial={{ opacity: 0, x: 30, width: 0 }} animate={{ opacity: 1, x: 0, width: wide ? 392 : 'auto' }} exit={{ opacity: 0, x: 30, width: 0 }}
              transition={{ type: 'spring', stiffness: 300, damping: 34 }} className="rail flex min-h-0 shrink-0 flex-col gap-3 lg:overflow-hidden lg:px-2 lg:pb-2 lg:pt-[62px]">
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
                    {tab === 'trades' && <TradesCard trades={replay.trades} light={light} replay={replay} />}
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
      <WorkspaceDialog action={wsAction} onClose={() => setWsAction(null)} current={snapshot} onLoad={(w, name) => { setRecover(snapshot()); setMaximized(false); applyWs(w); toast.success(`Načteno: ${name}`); }} />
      {ctx && <ContextMenu at={ctx} items={ctxItems} light={light} onClose={closeCtx} />}
      {lookBackup && <ChartSettingsDialog settings={look} isDark={!light} fullScreen={!wide} onPreview={n => setLook(n)}
        onCancel={() => { patchPanel(() => ({ look: lookBackup })); setLookBackup(null); }} onApply={(n, all) => { setLook(n, all); setLookBackup(null); }} />}
      <EndDialog open={endOpen} onOpenChange={setEndOpen} stats={stats} trades={replay.trades} />
    </div>
  );
}

// ── Kreslicí lišta (vlevo, sklo) ────────────────────────────────────────────
function ChartToolbar({ light, tf, setTf, indCount, onIndicators, onTemplate, overlays, setOverlays, lens, setLens, onFit, onSnap, panel, openPanel, wide, unread, inline, templates, favTpl, toggleFavTpl, onSaveTemplate, symbol, setSymbol, history, onSettings, children }: {
  symbol: 'MNQ' | 'NQ'; setSymbol: (s: 'MNQ' | 'NQ') => void; history: { undo: () => void; redo: () => void; undoLabel?: string; redoLabel?: string }; onSettings: () => void; children?: ReactNode;
  light: boolean; tf: string; setTf: (t: string) => void; indCount: number; onIndicators: () => void; onTemplate: (id: string) => void;
  overlays: Overlays; setOverlays: (f: (o: Overlays) => Overlays) => void; lens: boolean; setLens: (f: (v: boolean) => boolean) => void;
  onFit: () => void; onSnap: () => void; panel: string | null; openPanel: (tab: 'astra') => void; wide: boolean; unread: number; inline: boolean;
  templates: Template[]; favTpl: string[]; toggleFavTpl: (id: string) => void; onSaveTemplate: () => void;
}) {
  const sep = <div className="mx-0.5 h-5 w-px shrink-0 bg-current opacity-15" />;
  return (
    <div className={`chart-toolbar relative z-20 flex items-center gap-1.5 ${inline ? 'min-w-0 flex-1 !shadow-none' : `min-h-12 shrink-0 flex-wrap px-2 py-1.5 ${light ? 'chart-toolbar-light' : ''}`}`}>
      <GlassMenu>
        <GlassMenuTrigger aria-label="Instrument" className="!h-8 !px-3 text-[13px] font-bold">{symbol}<ChevronDown className="size-3.5 opacity-60" /></GlassMenuTrigger>
        <GlassMenuContent align="start" className="min-w-64">
          <GlassMenuGroup>
            <GlassMenuLabel>Futures v datech</GlassMenuLabel>
            <GlassMenuRadioGroup value={symbol} onValueChange={v => setSymbol(v as 'MNQ' | 'NQ')}>
              <GlassMenuRadioItem value="MNQ">MNQ · Micro Nasdaq 100</GlassMenuRadioItem>
              <GlassMenuRadioItem value="NQ">NQ · E-mini Nasdaq 100</GlassMenuRadioItem>
              <GlassMenuRadioItem value="MES" disabled>MES · Micro S&amp;P 500</GlassMenuRadioItem>
            </GlassMenuRadioGroup>
          </GlassMenuGroup>
          <GlassMenuSeparator />
          <GlassMenuGroup><GlassMenuLabel>Obchoduje se vždy MNQ</GlassMenuLabel></GlassMenuGroup>
        </GlassMenuContent>
      </GlassMenu>
      {sep}
      <TimeframeBar value={(tf === '60' ? '1h' : `${tf}m`) as MarketTimeframe}
        onChange={v => {
          const min = timeframeMinutes(v);
          if (min > 240) toast.warning('Náhled má jen jeden den dat', { description: 'D, W a M fungují v appce.' });
          else setTf(String(min));
        }} />
      {sep}
      <GlassButton size="sm" className="!h-8 !px-3 text-[12px]" icon={<FunctionSquare />} onClick={onIndicators} aria-label="Indikátory"><span className="fold-ind">Indikátory</span>{indCount ? <span className="ml-0.5 rounded-full bg-violet-500 px-1.5 text-[10px] font-bold text-white">{indCount}</span> : null}</GlassButton>
      <GlassMenu>
        <GlassMenuTrigger aria-label="Šablony a vrstvy" className="!h-8 !px-3 text-[12px]"><Layers className="size-4" /><span className="fold-tpl hidden lg:inline">Šablony</span></GlassMenuTrigger>
        <GlassMenuContent align="start" className="min-w-60">
          <GlassMenuGroup>
            <GlassMenuLabel>Šablony indikátorů</GlassMenuLabel>
            {templates.map(t => (
              <div key={t.id} className="flex items-center gap-1">
                <GlassMenuItem className="flex-1" onSelect={() => onTemplate(t.id)}>{t.label}</GlassMenuItem>
                <GlassMenuItem closeOnSelect={false} aria-label={`${favTpl.includes(t.id) ? 'Odebrat z horní lišty' : 'Přidat do horní lišty'}: ${t.label}`}
                  className={favTpl.includes(t.id) ? '!text-amber-400' : 'opacity-50'} onSelect={() => toggleFavTpl(t.id)}>
                  <Star className="size-3.5" fill={favTpl.includes(t.id) ? 'currentColor' : 'none'} />
                </GlassMenuItem>
              </div>
            ))}
            <GlassMenuItem closeOnSelect={false} onSelect={onSaveTemplate}>Uložit současné jako šablonu</GlassMenuItem>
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
      {templates.filter(t => favTpl.includes(t.id)).map(t => (
        <GlassButton key={t.id} size="sm" material="clear" className="!h-8 !px-2.5 text-[12px]" aria-label={`Načíst šablonu ${t.label}`} onClick={() => onTemplate(t.id)}>{t.label}</GlassButton>
      ))}
      <div className="toolbar-gap ml-auto" />
      {wide && <span className="fold-undo inline-flex"><GlassButtonGroup aria-label="Zpět a dopředu" size="sm" material="clear">
        <GlassButtonGroupItem aria-label="Zpět (⌘Z)" title={history.undoLabel ? `Zpět: ${history.undoLabel} (⌘Z)` : 'Zpět (⌘Z)'} disabled={!history.undoLabel} onClick={history.undo}><Undo2 /></GlassButtonGroupItem>
        <GlassButtonGroupItem aria-label="Dopředu (⇧⌘Z)" title={history.redoLabel ? `Dopředu: ${history.redoLabel} (⇧⌘Z)` : 'Dopředu (⇧⌘Z)'} disabled={!history.redoLabel} onClick={history.redo}><Redo2 /></GlassButtonGroupItem>
      </GlassButtonGroup></span>}
      {wide && children}
      <GlassButtonGroup aria-label="Nástroje grafu" size="sm" material="clear">
        <GlassButtonGroupItem aria-label="Lupa (L)" reveal="Lupa" onClick={() => setLens(v => !v)} className={`fold-lens ${lens ? '!text-violet-400' : ''}`}><Search /></GlassButtonGroupItem>
        <GlassButtonGroupItem aria-label="Na poslední svíčku" reveal="Na konec" className="fold-lens" onClick={onFit}><Maximize2 /></GlassButtonGroupItem>
        <GlassButtonGroupItem aria-label="Snímek grafu" reveal="Snímek" onClick={onSnap}><Camera /></GlassButtonGroupItem>
        <GlassButtonGroupItem aria-label="Nastavení grafu" reveal="Nastavení" onClick={onSettings}><Settings2 /></GlassButtonGroupItem>
        {wide && <GlassButtonGroupSeparator />}
        {wide && <GlassButtonGroupItem aria-label={panel === 'astra' ? 'Skrýt panel' : 'Ukázat Astru a obchodní panel'} aria-pressed={panel === 'astra'} className={panel === 'astra' ? 'is-open' : ''} onClick={() => openPanel('astra')}>
          <span className="inline-flex items-center gap-1 text-[12px] font-semibold">Astra{unread > 0 && <span className="astra-badge">{unread}</span>}</span>
        </GlassButtonGroupItem>}
      </GlassButtonGroup>
    </div>
  );
}

// ── Hlavička grafu: stejná jako v appce (CandleKitTradeChart) ───────────────
function Legend({ symbol, line, bar, prev, tf, rows, light, indicators, overlays, setOverlays, onToggle, onRemove, onParams }: {
  symbol: 'MNQ' | 'NQ'; line: ChartSettings['statusLine'];
  bar: Bar; prev: Bar | null; tf: string; rows: LegendRow[]; light: boolean; indicators: ActiveInd[];
  overlays: Overlays; setOverlays: (f: (o: Overlays) => Overlays) => void;
  onToggle: (n: string) => void; onRemove: (n: string) => void; onParams: (n: string, p: Record<string, unknown>) => void;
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
  const surface = `${line.indicatorBackground ? (light ? 'bg-white' : 'bg-[#111821]') : 'bg-transparent'} ${light ? 'text-slate-800' : 'text-slate-200'}`;
  const layers = [
    overlays.fvg && { id: 'fvg', title: 'AlphaTrade FVG INSTANT (CZ)', off: () => setOverlays(o => ({ ...o, fvg: false })) },
    (overlays.asia || overlays.pdhl) && { id: 'levels', title: 'Liquidity Levels CZ – Advanced', off: () => setOverlays(o => ({ ...o, asia: false, pdhl: false })) },
  ].filter(Boolean) as { id: string; title: string; off: () => void }[];
  // Jeden matný panel: barevná čárka jako klíč k čáře v grafu, název vlevo, hodnoty vpravo; ovládání je nahradí po najetí.
  const row = (key: string, color: string, title: ReactNode, value: ReactNode, hidden: boolean, actions: ReactNode) => (
    <div key={key} className={`group relative flex h-7 items-center gap-2 px-2 transition-colors ${light ? 'hover:bg-slate-900/[.04]' : 'hover:bg-white/[.05]'}`}>
      <span className={`h-3 w-[3px] shrink-0 rounded-full ${hidden ? 'opacity-30' : ''}`} style={{ background: color }} />
      <span className={`min-w-0 flex-1 truncate font-medium ${hidden ? 'line-through opacity-45' : ''}`}>{title}</span>
      <span className="ml-3 flex gap-1.5 font-mono font-semibold tabular-nums group-focus-within:invisible group-hover:invisible max-sm:hidden">{value}</span>
      <div className="absolute inset-y-0 right-1 flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 max-sm:static max-sm:opacity-100">{actions}</div>
    </div>
  );
  const act = 'grid size-[22px] place-items-center rounded-md hover:bg-slate-500/20 [&_svg]:size-3';
  return (
    <>
      <div className={`chart-legend pointer-events-none absolute left-2 top-1.5 z-20 flex max-w-[calc(100%-110px)] items-start gap-3 whitespace-nowrap text-[10px] ${light ? 'text-slate-700' : 'text-slate-300'}`}>
        <div>
          <div className="flex h-4 items-center gap-1.5" aria-label="Instrument a timeframe grafu">
            {line.symbolTitle && <><span className="grid size-4 shrink-0 place-items-center rounded-full bg-cyan-500 text-[9px] font-bold text-white">{symbol[0]}</span>
            <span className={`font-semibold ${muted}`}>{symbol}</span></>}
            {line.symbolDescription && <span className="truncate font-semibold max-sm:hidden">{symbol === 'NQ' ? 'E-mini' : 'Micro E-mini'} Nasdaq-100 Index Futures</span>}
            <span className={`font-semibold ${muted}`}>· {tf.replace('m', '')}</span>
            <span className="grid size-4 shrink-0 place-items-center rounded-full bg-[#2962ff] text-white" title="Bar Replay"><Rewind size={9} fill="currentColor" /></span>
          </div>
          <div className="flex h-4 items-center gap-2 font-medium tabular-nums" aria-label="OHLC označené svíčky">
            {line.chartValues && <span className="whitespace-pre max-sm:hidden">O {num(bar.open)}  H {num(bar.high)}  L {num(bar.low)}  C {num(bar.close)}</span>}
            {line.volume && <span className="max-sm:hidden">V {bar.volume.toLocaleString('en-US')}</span>}
            {line.barChangeValues && <span className={chg > 0 ? 'text-emerald-500' : chg < 0 ? 'text-rose-500' : muted}>{sign}{num(Math.abs(chg))} ({sign}{Math.abs((chg / (prev?.close ?? bar.open)) * 100).toFixed(2)}%)</span>}
          </div>
        </div>
      </div>
      <div ref={box} className="chart-legend absolute left-2 top-11 z-30 text-[9px]">
        <button type="button" onClick={() => setOpen(v => !v)} aria-label="Zobrazit aktivní indikátory" aria-expanded={open}
          className={`flex h-5 items-center gap-0.5 rounded border px-1 ${light ? 'border-slate-200' : 'border-white/10'} ${surface}`}>
          <ChevronDown size={10} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
          <span className="font-semibold tabular-nums">{rows.length + layers.length}</span>
        </button>
        {open && (
          <div className={`mt-1 min-w-[280px] max-w-[380px] overflow-hidden rounded-[10px] border py-0.5 shadow-lg ${light ? 'border-slate-200 divide-slate-100' : 'border-white/10 divide-white/[.06]'} divide-y ${surface}`}>
            {layers.map(l => row(l.id, l.id === 'fvg' ? '#2dd4bf' : '#fbbf24', l.title, null, false, <button type="button" aria-label={`Odebrat ${l.title}`} className={act} onClick={l.off}><Trash2 /></button>))}
            {rows.map(r => {
              const def = INDICATOR_DEFS.find(d => d.name === r.name)!;
              const ind = indicators.find(i => i.name === r.name);
              return row(r.name, r.values[0]?.color ?? '#94a3b8',
                <>{line.indicatorTitles && def.title} {line.indicatorInputs && <span className="font-normal opacity-50">{r.label.replace(def.shortTitle, '').trim()}</span>}</>,
                !line.indicatorValues ? null : r.values.map((v, i) => <span key={i} style={{ color: v.color }}>{v.text}</span>), !!r.hidden, <>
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

// ── Replay lišta (kompaktní, dole v grafu) ──────────────────────────────────
function ReplayBar({ onPickStart, onStartAt, replay, light, playing, setPlaying, speed, setSpeed, tf, stepTf, setStepTf, pauseOnFill, setPauseOnFill }: {
  onPickStart: () => void; onStartAt: (index: number) => void; replay: Replay; light: boolean; playing: boolean; setPlaying: (f: (p: boolean) => boolean) => void; speed: string; setSpeed: (s: string) => void; tf: number; stepTf: string; setStepTf: (s: string) => void;
  pauseOnFill: boolean; setPauseOnFill: (v: boolean) => void;
}) {
  const t = replay.time;
  const hh = Math.floor((t % 86400) / 3600), mm = Math.floor((t % 3600) / 60);
  const start = replay.day.replayStart - 1, end = replay.day.bars.length - 1;
  const pct = ((replay.idx - start) / (end - start)) * 100;
  const stamp = (i: number) => new Date(replay.day.bars[i].time * 1000).toISOString().slice(0, 16);
  const [dateOpen, setDateOpen] = useState(false);
  const [date, setDate] = useState(() => stamp(start));
  const goDate = () => {
    const i = replay.day.bars.findIndex(b => b.time >= Date.parse(`${date}Z`) / 1000);
    if (i < start || !date) { toast.warning('Pro tenhle čas náhled nemá data'); return; }
    setDateOpen(false); onStartAt(i);
  };
  // Go to: stejná nabídka jako v appce (oblíbené cíle hvězdičkou ve Vlastním nastavení). Data náhledu mají čas Prahy zapsaný jako UTC.
  const [goSettings, setGoSettings] = useState<ReplayGoToSettings>(() => {
    try { const raw = localStorage.getItem('replay-preview:goto'); if (raw) return JSON.parse(raw) as ReplayGoToSettings; } catch { /* výchozí */ }
    return { ...defaultReplayGoToSettings('Europe/Prague'), favorites: ['session_london', 'session_newyork', 'sb_ny_am'] };
  });
  const goTo = (request: ReplayGoToRequest) => {
    const res = resolveReplayGoTo(request, { candles: replay.day.bars as never, cursorTime: replay.time, settings: goSettings, timeZone: 'UTC' });
    if (res.kind === 'error') { toast.warning(REPLAY_GO_TO_FAILURE_MESSAGES[res.reason], { description: 'Náhled má jen jeden den dat.' }); return; }
    const i = replay.day.bars.findIndex(b => b.time >= res.value.cursorTime);
    if (i >= 0) replay.seek(i);
  };
  useEffect(() => { try { localStorage.setItem('replay-preview:goto', JSON.stringify(goSettings)); } catch { /* jen pohodlí */ } }, [goSettings]);
  const [favSpeeds, toggleFavSpeed] = useFavorites('replay-preview:fav-speeds');
  const [favSteps, toggleFavStep] = useFavorites('replay-preview:fav-steps');
  const step = stepTf === 'auto' ? tf : Number(stepTf);
  // Panel jde přetáhnout za úchyt; drží se uvnitř grafu a pozici si pamatuje.
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number }>(() => { try { return JSON.parse(localStorage.getItem('replay-preview:bar') ?? '') as { x: number; y: number }; } catch { return { x: 0, y: 0 }; } });
  const clamp = (x: number, y: number) => {
    const el = box.current, host = el?.offsetParent as HTMLElement | null;
    if (!el || !host) return { x, y };
    const mx = Math.max(0, (host.clientWidth - el.offsetWidth) / 2 - 4), up = Math.max(0, host.clientHeight - el.offsetHeight - 40);
    return { x: Math.min(mx, Math.max(-mx, x)), y: Math.min(32, Math.max(-up, y)) };
  };
  // Kapky lámou graf pod sebou: po nové svíčce, posunu grafu i přehrávače si ho musí načíst znovu.
  const remeasure = () => box.current?.querySelectorAll('[data-glass-host]').forEach(el => el.dispatchEvent(new Event('glass-measure')));
  useEffect(() => { const id = requestAnimationFrame(remeasure); return () => cancelAnimationFrame(id); }, [replay.idx, pos.x, pos.y, tf, light]);
  useEffect(() => {
    let id = 0;
    const later = (e: Event) => { if (e.type === 'pointermove' && !(e as PointerEvent).buttons) return; clearTimeout(id); id = window.setTimeout(remeasure, 60); };
    addEventListener('wheel', later, { passive: true }); addEventListener('pointermove', later);
    return () => { clearTimeout(id); removeEventListener('wheel', later); removeEventListener('pointermove', later); };
  }, []);
  const drag = (e: React.PointerEvent) => {
    e.preventDefault();
    const from = { x: e.clientX - pos.x, y: e.clientY - pos.y };
    let last = pos;
    const move = (ev: PointerEvent) => { last = clamp(ev.clientX - from.x, ev.clientY - from.y); setPos(last); remeasure(); };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); try { localStorage.setItem('replay-preview:bar', JSON.stringify(last)); } catch { /* jen pohodlí */ } };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  };
  useEffect(() => {
    const fit = () => setPos(p => clamp(p.x, p.y));
    fit(); addEventListener('resize', fit);
    return () => removeEventListener('resize', fit);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={box} className="replay-drops pointer-events-none absolute inset-x-0 bottom-9 z-20 mx-auto w-fit max-w-full" style={{ transform: `translate(${pos.x}px, ${pos.y}px)` }}>
      {/* Malé kapky skla v jedné skleněné buňce. Za čas se přehrávač chytá a posouvá. */}
      <GlassCard live tint={light ? 0.6 : 0.45} blur={6} className="replay-bar pointer-events-auto relative flex flex-wrap items-center justify-center gap-[3px] !rounded-[16px] p-[3px]">
      <GlassButtonGroup aria-label="Čas replaye" size="sm" material="clear" className="clock relative !h-6 cursor-grab touch-none !pl-1 !pr-2 font-mono text-[10.5px] tabular-nums active:cursor-grabbing" title="Přetáhni přehrávač" onPointerDown={drag}>
        <GripVertical className="mr-0.5 size-2.5 opacity-45" />
        <span className="flex items-baseline"><GlassCounter value={hh} format={{ minimumIntegerDigits: 2 }} /><span className={playing ? 'blink' : ''}>:</span><GlassCounter value={mm} format={{ minimumIntegerDigits: 2 }} /></span>
        <span aria-hidden className="absolute inset-x-3 bottom-[2px] h-px overflow-hidden rounded-full bg-current/15"><span className="block h-full rounded-full bg-current/80 transition-[width] duration-200" style={{ width: `${pct}%` }} /></span>
      </GlassButtonGroup>
      <GlassMenu>
        <GlassButtonGroup aria-label="Start replaye" size="sm" material="clear">
          <GlassMenuTrigger asChild><GlassButtonGroupItem aria-label="Vybrat start replaye" title="Vybrat start replaye" className="!px-0"><CalendarDays /></GlassButtonGroupItem></GlassMenuTrigger>
        </GlassButtonGroup>
        <GlassMenuContent side="top" align="center" className="min-w-56">
          <GlassMenuGroup>
            <GlassMenuLabel>Start replaye</GlassMenuLabel>
            <GlassMenuItem onSelect={onPickStart}><MousePointerClick className="size-4" />Vybrat svíčku v grafu</GlassMenuItem>
            <GlassMenuItem onSelect={() => setDateOpen(true)}><CalendarDays className="size-4" />Datum a čas…</GlassMenuItem>
            <GlassMenuItem onSelect={() => onStartAt(start)}><Flag className="size-4" />První dostupná svíčka</GlassMenuItem>
            <GlassMenuItem onSelect={() => onStartAt(start + Math.floor(Math.random() * (end - start - 60)))}><Shuffle className="size-4" />Náhodná svíčka</GlassMenuItem>
          </GlassMenuGroup>
        </GlassMenuContent>
      </GlassMenu>
      <GlassDialog open={dateOpen} onOpenChange={setDateOpen}>
        <GlassDialogContent className="w-[min(94vw,360px)]">
          <GlassDialogTitle>Start replaye</GlassDialogTitle>
          <GlassDialogDescription>Náhled má data od {stamp(start).replace('T', ' ')} do {stamp(end).slice(11)} (Praha).</GlassDialogDescription>
          <form className="px-6 pt-3" onSubmit={e => { e.preventDefault(); goDate(); }}><input type="datetime-local" aria-label="Datum a čas startu" className="ws-field w-full rounded-xl px-3 py-2 text-[14px] outline-none" value={date} min={stamp(start)} max={stamp(end)} onChange={e => setDate(e.target.value)} /></form>
          <GlassDialogFooter><GlassDialogClose>Zrušit</GlassDialogClose><GlassButton onClick={goDate}>Spustit</GlassButton></GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>
      <div className="replay-goto"><ReplayGoToMenu liquidGlass isDark={!light} settings={goSettings} onSettingsChange={setGoSettings} onGoTo={goTo} disabled={false}
        cursorTime={replay.time} timeZone="UTC" timeZoneLabel="Praha" buttonClassName="replay-command" /></div>
      <GlassButtonGroup aria-label="Přehrávání" size="sm" material="clear">
        <GlassButtonGroupItem aria-label="Svíčka zpět (←)" className="!px-0" disabled={!replay.canRewind} onClick={() => replay.back(step)}><ChevronLeft /></GlassButtonGroupItem>
        <GlassButtonGroupItem aria-label={playing ? 'Pauza (mezerník)' : 'Přehrát (mezerník)'} className="!px-1.5" onClick={() => setPlaying(p => !p)}>
          <span className="play-icon" data-playing={playing ? '' : undefined}>{playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}</span>
        </GlassButtonGroupItem>
        <GlassButtonGroupItem aria-label="Svíčka dopředu (→)" className="!px-0" onClick={() => replay.stepBar(step)}><ChevronRight /></GlassButtonGroupItem>
      </GlassButtonGroup>
      <GlassMenu>
        <GlassButtonGroup aria-label="Rychlost a oblíbené" size="sm" material="clear">
          {SPEEDS.filter(v => favSpeeds.includes(v)).map(v => (
            <GlassButtonGroupItem key={v} aria-label={`Rychlost ${v}×`} className={`replay-fav ${speed === v ? 'is-on' : ''}`} onClick={() => setSpeed(v)}>{`${v}×`}</GlassButtonGroupItem>
          ))}
          <GlassMenuTrigger asChild>
            <GlassButtonGroupItem aria-label="Rychlost" className="replay-fav is-now">{favSpeeds.includes(speed) ? <ChevronDown /> : `${speed}×`}</GlassButtonGroupItem>
          </GlassMenuTrigger>
        </GlassButtonGroup>
        <GlassMenuContent side="top" align="center" className="min-w-52">
          <GlassMenuGroup>
            <GlassMenuLabel>Rychlost (1× = 1m svíčka za sekundu)</GlassMenuLabel>
            <GlassMenuRadioGroup value={speed} onValueChange={v => setSpeed(v as string)}>
              {SPEEDS.map(v => (
                <div key={v} className="flex items-center gap-1">
                  <GlassMenuRadioItem value={v} className="flex-1">{v}×</GlassMenuRadioItem>
                  <FavStar on={favSpeeds.includes(v)} label={`${v}×`} onToggle={() => toggleFavSpeed(v)} />
                </div>
              ))}
            </GlassMenuRadioGroup>
          </GlassMenuGroup>
          <GlassMenuSeparator />
          <GlassMenuCheckboxItem value="pause" checked={pauseOnFill} onCheckedChange={v => setPauseOnFill(!!v)}>Pauza při vyplnění a SL/TP</GlassMenuCheckboxItem>
        </GlassMenuContent>
      </GlassMenu>
      <GlassMenu>
        <GlassButtonGroup aria-label="Interval a oblíbené" size="sm" material="clear">
          {TFS.filter(t => favSteps.includes(t)).map(t => (
            <GlassButtonGroupItem key={t} aria-label={`Interval ${tfLabel(t)}`} className={`replay-fav ${stepTf === t ? 'is-on' : ''}`} onClick={() => setStepTf(stepTf === t ? 'auto' : t)}>{tfLabel(t)}</GlassButtonGroupItem>
          ))}
          <GlassMenuTrigger asChild>
            <GlassButtonGroupItem aria-label="Interval přehrávání" className="replay-fav is-now">{favSteps.includes(stepTf) ? <ChevronDown /> : tfLabel(String(step))}</GlassButtonGroupItem>
          </GlassMenuTrigger>
        </GlassButtonGroup>
        <GlassMenuContent side="top" align="center" className="min-w-48">
          <GlassMenuGroup>
            <GlassMenuLabel>Interval přehrávání</GlassMenuLabel>
            <GlassMenuRadioGroup value={stepTf} onValueChange={v => setStepTf(v as string)}>
              <GlassMenuRadioItem value="auto">Jako graf</GlassMenuRadioItem>
              {TFS.map(t => (
                <div key={t} className="flex items-center gap-1">
                  <GlassMenuRadioItem value={t} className="flex-1">{tfLabel(t)}</GlassMenuRadioItem>
                  <FavStar on={favSteps.includes(t)} label={tfLabel(t)} onToggle={() => toggleFavStep(t)} />
                </div>
              ))}
            </GlassMenuRadioGroup>
          </GlassMenuGroup>
        </GlassMenuContent>
      </GlassMenu>
      </GlassCard>
    </div>
  );
}

function useFavorites(key: string): [string[], (v: string) => void] {
  const [list, setList] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(key) ?? '[]') as string[]; } catch { return []; } });
  return [list, v => {
    const next = list.includes(v) ? list.filter(x => x !== v) : [...list, v];
    setList(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* jen pohodlí */ }
  }];
}

function FavStar({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  return (
    <GlassMenuItem closeOnSelect={false} aria-label={`${on ? 'Odebrat z oblíbených' : 'Přidat do oblíbených'}: ${label}`} className={on ? '!text-amber-400' : 'opacity-45'} onSelect={onToggle}>
      <Star className="size-3.5" fill={on ? 'currentColor' : 'none'} />
    </GlassMenuItem>
  );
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
type TicketState = { side: Side; type: OrderType; qty: number; slPts: number; tpR: string; price: number; sizing: 'qty' | 'risk'; risk: number };
/** Kontrakty objednávky; u rizika v dolarech se zaokrouhluje dolů, ať se riziko nikdy nepřekročí. */
const ticketQty = (t: Pick<TicketState, 'sizing' | 'qty' | 'risk' | 'slPts'>) => (t.sizing === 'qty' ? t.qty : Math.floor(t.risk / (t.slPts * POINT_VALUE)));
function Ticket({ ticket, setTicket, price, light, disabled, onSubmit, pending, checks, rules, onChecklist }: {
  ticket: TicketState; setTicket: (f: (t: TicketState) => TicketState) => void; price: number; light: boolean; disabled: boolean; onSubmit: () => void; pending: number;
  checks: number; rules: number; onChecklist: () => void;
}) {
  const long = ticket.side === 'long';
  const qty = ticketQty(ticket);
  const risk = qty * ticket.slPts * POINT_VALUE;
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
        <div className="flex items-center justify-between gap-2">
          <span className={`text-[12px] font-semibold ${muted}`}>Velikost podle</span>
          <GlassTabs aria-label="Velikost podle" size="sm" value={ticket.sizing} onValueChange={v => set({ sizing: v, ...(v === 'qty' ? { qty: Math.max(1, Math.min(10, qty)) } : {}) })} options={[{ value: 'qty', label: 'Kontraktů' }, { value: 'risk', label: 'Rizika v $' }]} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          {ticket.sizing === 'risk' ? <Stepper label="Riziko" value={`${ticket.risk} $`} hint={`${qty}×`} onMinus={() => set({ risk: Math.max(25, ticket.risk - 25) })} onPlus={() => set({ risk: Math.min(2000, ticket.risk + 25) })} light={light} />
            : <Stepper label="Kontrakty" value={`${ticket.qty}×`} onMinus={() => set({ qty: Math.max(1, ticket.qty - 1) })} onPlus={() => set({ qty: Math.min(10, ticket.qty + 1) })} light={light} />}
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
        <GlassButton material="tinted" size="lg" disabled={disabled || qty < 1} onClick={onSubmit}
          className={`w-full ${long ? 'bg-emerald-500' : 'bg-rose-500'} text-white`}>
          {qty < 1 ? 'Riziko nestačí na 1 kontrakt' : <>{long ? 'Koupit' : 'Prodat'} {qty}× {ticket.type === 'market' ? 'za market' : ticket.type === 'limit' ? 'limit' : 'stop'} · {fmtPrice(entry)}</>}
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

function TradesCard({ trades, light, replay }: { trades: Trade[]; light: boolean; replay: Replay }) {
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
      {replay.missed.length > 0 && (<>
        <h3 className="mt-4 text-[13px] font-bold">Nevzaté obchody</h3>
        <p className="text-[11px] opacity-60">Jak by dopadly. Do statistik se nepočítají.</p>
        <ul className="mt-2 grid gap-1.5">
          {[...replay.missed].reverse().map(m => {
            const r = replay.missedResult(m);
            return (
              <li key={m.id} className={`trade-row grid grid-cols-[1fr_auto_auto] items-center gap-3 rounded-xl px-3 py-2 ${light ? 'trade-row-light' : ''}`}>
                <div className="min-w-0 leading-tight">
                  <div className="truncate text-[12px] font-semibold">{m.side === 'long' ? 'Long' : 'Short'} · {clock(replay.day.bars[m.idx].time)}</div>
                  <div className="truncate text-[11px] opacity-55">vstup {fmtPrice(m.entry)} · {{ wait: 'cena na vstup nedošla', open: 'zatím běží', tp: 'došlo na TP', sl: 'došlo na SL' }[r.status]}</div>
                </div>
                <span className={`font-mono text-[12px] font-bold tabular-nums ${r.status === 'wait' ? 'opacity-50' : r.r >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{r.status === 'wait' ? '—' : fmtR(r.r)}</span>
                <button type="button" aria-label="Odebrat nevzatý obchod" className="grid size-7 place-items-center opacity-50 hover:opacity-100" onClick={() => replay.removeMissed(m.id)}><Trash2 size={13} /></button>
              </li>
            );
          })}
        </ul>
      </>)}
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
