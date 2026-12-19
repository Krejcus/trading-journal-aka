/**
 * Náhled: replay backtestu celý v Liquid Glass UI (knihovna appky, components/liquid-glass).
 * Samostatná stránka nad vzorovými daty MNQ, bez přihlášení a bez zápisů. Pravidlo skla z appky:
 * oblé a skleněné = ovládání, hranaté a matné = data. Tady je ho záměrně co nejvíc.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, Flag, Keyboard, Layers, Moon, Pause, Play, Search, ShieldAlert,
  SkipForward, Sun, Target, X,
} from 'lucide-react';
import { GlassButton } from '../../components/liquid-glass/glass-button';
import { GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassButtonGroupText } from '../../components/liquid-glass/glass-button-group';
import { GlassCard } from '../../components/liquid-glass/glass-card';
import { GlassCounter } from '../../components/liquid-glass/glass-counter';
import { GlassDialog, GlassDialogClose, GlassDialogContent, GlassDialogDescription, GlassDialogFooter, GlassDialogTitle } from '../../components/liquid-glass/glass-dialog';
import {
  GlassMenu, GlassMenuCheckboxItem, GlassMenuContent, GlassMenuGroup, GlassMenuItem, GlassMenuLabel, GlassMenuSeparator, GlassMenuTrigger,
} from '../../components/liquid-glass/glass-menu';
import { GlassPopover, GlassPopoverContent, GlassPopoverTitle, GlassPopoverTrigger } from '../../components/liquid-glass/glass-popover';
import { GlassSelect } from '../../components/liquid-glass/glass-select';
import { GlassSlideToConfirm } from '../../components/liquid-glass/glass-slide-to-confirm';
import { GlassTabs } from '../../components/liquid-glass/glass-tabs';
import { GlassToaster, toast } from '../../components/liquid-glass/glass-toast';
import { RangeSlider } from '../../components/liquid-glass/controls/RangeSlider';
import { Switch } from '../../components/liquid-glass/controls/Switch';
import { turnTheme } from '../../components/at-glass/themeTurn';
import { clock, fmtPrice, fmtR, fmtUsd, generateDay, POINT_VALUE, SUB, type Bar } from './data';
import { DAILY_STOP_R, Replay, START_BALANCE, type OrderType, type Side, type Trade } from './engine';
import { ReplayChart, type Hover, type Overlays } from './Chart';
import '../../index.css';
import './replay-glass.css';

type Theme = 'dark' | 'light';
const SPEEDS = ['1', '2', '5', '10', '25'] as const;
const TFS = [{ value: '1', label: '1m' }, { value: '5', label: '5m' }, { value: '15', label: '15m' }] as const;
const SETUPS = [
  { value: 'dev-fvg5', label: 'Deviace → FVG 5m' },
  { value: 'fvg15', label: 'Návrat do FVG 15m' },
  { value: 'ifvg', label: 'Inverze FVG' },
  { value: 'absorpce', label: 'Absorpce' },
  { value: 'mimo', label: 'Mimo setup' },
];
const EMOTIONS = [{ value: 'klid', label: 'Klid' }, { value: 'nuda', label: 'Nuda' }, { value: 'fomo', label: 'FOMO' }, { value: 'msta', label: 'Msta' }] as const;

const params = new URLSearchParams(location.search);
// Motiv musí být na <html> dřív, než sklo poprvé vyfotí stránku.
document.documentElement.classList.toggle('light-theme', params.get('theme') === 'light');

function useReplay(replay: Replay) {
  useSyncExternalStore(replay.subscribe, replay.getVersion);
  return replay;
}

// ── Hlavní stránka ──────────────────────────────────────────────────────────
function App() {
  const day = useMemo(() => generateDay(), []);
  const replay = useMemo(() => new Replay(day), [day]);
  useReplay(replay);
  const [theme, setTheme] = useState<Theme>(params.get('theme') === 'light' ? 'light' : 'dark');
  const light = theme === 'light';
  const [tf, setTf] = useState<'1' | '5' | '15'>((params.get('tf') as '1' | '5' | '15') || '5');
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>('5');
  const [playing, setPlaying] = useState(false);
  const [lens, setLens] = useState(false);
  const [pauseOnFill, setPauseOnFill] = useState(true);
  const [overlays, setOverlays] = useState<Overlays>({ volume: true, ema: true, vwap: true, sessions: true, asia: true, fvg: true });
  const [hover, setHover] = useState<Hover>(null);
  const [ticket, setTicket] = useState({ side: 'long' as Side, type: 'market' as OrderType, qty: 2, slPts: 20, tpR: '2', price: 0 });
  const [coolUntil, setCoolUntil] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [endOpen, setEndOpen] = useState(false);
  const themeBtn = useRef<HTMLSpanElement>(null);

  useEffect(() => { document.documentElement.classList.toggle('light-theme', light); }, [light]);
  useEffect(() => { if (coolUntil <= Date.now()) return; const t = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(t); }, [coolUntil]);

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
    if (replay.position) { toast('Už máš otevřenou pozici'); return; }
    const price = t.type === 'market' ? replay.price : t.price || replay.price;
    replay.submit({ side: t.side, type: t.type, qty: t.qty, price, slPts: t.slPts, tpPts: t.slPts * Number(t.tpR) });
  }, [ticket, replay, cooling]);

  // Klávesy jako v appce: mezerník, šipky, B/S, X, L, 1/2/3.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, [role="slider"], [role="listbox"], [role="menu"]')) return;
      if (e.key === ' ') { e.preventDefault(); setPlaying(p => !p); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); replay.stepBar(tfNum); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); replay.back(tfNum); }
      else if (e.key === 'b' || e.key === 'B') submit('long', 'market');
      else if (e.key === 's' || e.key === 'S') submit('short', 'market');
      else if (e.key === 'x' || e.key === 'X') replay.flatten();
      else if (e.key === 'l' || e.key === 'L') setLens(v => !v);
      else if (e.key === '1') setTf('1'); else if (e.key === '2') setTf('5'); else if (e.key === '3') setTf('15');
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [replay, tfNum, submit]);

  // Ukázkový stav pro screenshoty: ?demo=1 přehraje kus Londýna s jedním obchodem.
  useEffect(() => {
    if (!params.get('demo')) return;
    const at = (hh: number, mm: number) => day.bars.findIndex(b => b.time % 86400 === hh * 3600 + mm * 60 && b.time > day.bars[day.dayStart].time - 1);
    replay.seek(at(9, 16));
    replay.submit({ side: 'long', type: 'market', qty: 2, slPts: 22, tpPts: 66 });
    const stop = Number(params.get('demo')) === 2 ? at(11, 40) : at(9, 31);
    replay.seek(stop);
    if (Number(params.get('demo')) === 2) {
      replay.submit({ side: 'short', type: 'market', qty: 2, slPts: 18, tpPts: 36 });
      replay.seek(at(13, 30));
      replay.submit({ side: 'long', type: 'market', qty: 2, slPts: 16, tpPts: 32 });
      replay.seek(at(15, 41));
      replay.submit({ side: 'short', type: 'market', qty: 2, slPts: 24, tpPts: 72 });
      replay.seek(at(15, 52));
    }
    replay.sub = Math.min(replay.sub, 7);
  }, [day, replay]);

  const stats = replay.stats();
  const open = replay.openPnl();
  const unrated = [...replay.trades].reverse().find(t => !t.setup);
  const bar: Bar = hover?.bar ?? replay.lastBarFor(tfNum);
  const prevClose = hover?.prev?.close ?? null;

  const changeTheme = () => {
    const next: Theme = light ? 'dark' : 'light';
    if (themeBtn.current) turnTheme(next, themeBtn.current, t => setTheme(t as Theme));
    else setTheme(next);
  };

  const sessionStart = day.replayStart - 1;
  const sessionEnd = day.bars.length - 1;
  const guard = replay.locked ? 'locked' : cooling ? 'cool' : stats.lossStreak >= 2 ? 'streak' : null;

  return (
    <div className={`replay-root aurora relative min-h-dvh ${light ? 'text-slate-900' : 'text-slate-100'}`}>
      <GlassToaster title="Události replaye" labels={{ showLess: 'Méně', clearAll: 'Smazat vše' } as never} side="top" align="center" />

      {/* ── Horní lišta (P3: zaoblená pilulka) ───────────────────────── */}
      <header className="relative z-30 px-3 pt-3 sm:px-5 sm:pt-4">
        <GlassCard tint={light ? 0.62 : 0.5} blur={14} className="!rounded-full px-1.5 py-1.5 sm:px-3">
          <div className="flex items-center gap-1.5 sm:gap-3">
            <div className="flex items-center gap-2.5 pl-0.5 pr-1 sm:pl-2">
              <span className="brand-mark grid size-8 place-items-center rounded-full text-[13px] font-black text-white">α</span>
              <div className="hidden leading-tight sm:block">
                <div className="text-[13px] font-bold">Replay · Londýn + NY</div>
                <div className={`text-[11px] ${light ? 'text-slate-500' : 'text-slate-400'}`}>{day.label} · účet 50k</div>
              </div>
            </div>
            <span className="hidden rounded-full bg-violet-500/15 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-violet-400 ring-1 ring-inset ring-violet-400/30 md:inline-flex">Backtest</span>
            <div className="mx-auto" />
            <GlassTabs aria-label="Časový rámec" size="sm" value={tf} onValueChange={v => setTf(v)} options={TFS as never} />
            <GlassMenu>
              <GlassMenuTrigger aria-label="Vrstvy grafu" className="!h-9 !px-3 text-[13px]"><Layers className="size-4" /><span className="hidden lg:inline">Vrstvy</span></GlassMenuTrigger>
              <GlassMenuContent align="end" className="min-w-60">
                <GlassMenuGroup>
                  <GlassMenuLabel>Indikátory</GlassMenuLabel>
                  <GlassMenuCheckboxItem value="ema" checked={overlays.ema} onCheckedChange={v => setOverlays(o => ({ ...o, ema: !!v }))}>EMA 20</GlassMenuCheckboxItem>
                  <GlassMenuCheckboxItem value="vwap" checked={overlays.vwap} onCheckedChange={v => setOverlays(o => ({ ...o, vwap: !!v }))}>VWAP</GlassMenuCheckboxItem>
                  <GlassMenuCheckboxItem value="volume" checked={overlays.volume} onCheckedChange={v => setOverlays(o => ({ ...o, volume: !!v }))}>Objem</GlassMenuCheckboxItem>
                </GlassMenuGroup>
                <GlassMenuSeparator />
                <GlassMenuGroup>
                  <GlassMenuLabel>Tvůj setup</GlassMenuLabel>
                  <GlassMenuCheckboxItem value="sessions" checked={overlays.sessions} onCheckedChange={v => setOverlays(o => ({ ...o, sessions: !!v }))}>Okna Londýn a NY</GlassMenuCheckboxItem>
                  <GlassMenuCheckboxItem value="asia" checked={overlays.asia} onCheckedChange={v => setOverlays(o => ({ ...o, asia: !!v }))}>Asie high / low</GlassMenuCheckboxItem>
                  <GlassMenuCheckboxItem value="fvg" checked={overlays.fvg} onCheckedChange={v => setOverlays(o => ({ ...o, fvg: !!v }))}>FVG zóny</GlassMenuCheckboxItem>
                </GlassMenuGroup>
                <GlassMenuSeparator />
                <GlassMenuGroup>
                  <GlassMenuLabel>Přeskočit</GlassMenuLabel>
                  <GlassMenuItem onSelect={() => jumpTo(replay, 8, 58)}>Před Londýn (8:58)</GlassMenuItem>
                  <GlassMenuItem onSelect={() => jumpTo(replay, 15, 28)}>Před NY (15:28)</GlassMenuItem>
                </GlassMenuGroup>
              </GlassMenuContent>
            </GlassMenu>
            <span className="hidden md:inline-flex"><GlassPopover>
              <GlassPopoverTrigger className="!h-9 !px-3" aria-label="Klávesové zkratky"><Keyboard className="size-4" /></GlassPopoverTrigger>
              <GlassPopoverContent side="bottom" align="end" className="w-72">
                <GlassPopoverTitle>Zkratky replaye</GlassPopoverTitle>
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
                  {[['Mezerník', 'Přehrát / pauza'], ['→ / ←', 'Svíčka dopředu / zpět'], ['B / S', 'Long / short za market'], ['X', 'Zavřít pozici'], ['L', 'Lupa nad grafem'], ['1 2 3', 'Rámec 1m / 5m / 15m']].map(([k, v]) => (
                    <div key={k} className="contents"><dt><kbd className="kbd">{k}</kbd></dt><dd className="opacity-80">{v}</dd></div>
                  ))}
                </dl>
              </GlassPopoverContent>
            </GlassPopover></span>
            <span ref={themeBtn} className="inline-flex">
              <GlassButton aria-label="Přepnout motiv" className="!h-9 !w-9 !px-0" onClick={changeTheme} icon={light ? <Moon /> : <Sun />} />
            </span>
            <GlassButton material="tinted" aria-label="Ukončit session" className="!h-9 bg-slate-900 text-white max-sm:!w-9 max-sm:!px-0 dark:bg-white dark:text-slate-900" icon={<Flag />} onClick={() => { setPlaying(false); setEndOpen(true); }}>
              <span className="hidden sm:inline">Ukončit</span>
            </GlassButton>
          </div>
        </GlassCard>
      </header>

      <main className="relative z-10 grid gap-3 px-3 pb-6 pt-3 sm:px-5 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-4">
        {/* ── Graf (data = matná deska) ─────────────────────────────── */}
        <section className={`chart-card relative h-[62dvh] overflow-hidden rounded-[28px] lg:h-[calc(100dvh-104px)] ${light ? 'chart-card-light' : ''}`}>
          <ReplayChart replay={replay} tf={tfNum} overlays={overlays} light={light} lens={lens}
            pickPrice={ticket.type !== 'market'} onPick={p => setTicket(t => ({ ...t, price: Math.round(p * 4) / 4 }))} onHover={setHover}>
            {/* OHLC nad grafem */}
            <div className="pointer-events-none absolute left-3 top-3 z-10 sm:left-4 sm:top-4">
              <GlassCard live={playing} tint={light ? 0.62 : 0.58} blur={10} className="!rounded-[20px] px-3.5 py-2.5">
                <div className="flex items-baseline gap-2">
                  <span className="text-[15px] font-black tracking-tight">MNQ</span>
                  <span className="text-[11px] font-semibold opacity-60">{TFS.find(x => x.value === tf)!.label} · {clock(bar.time)}</span>
                  {hover && <span className="text-[10px] font-bold uppercase tracking-wider text-sky-400">kurzor</span>}
                </div>
                <div className="mt-1 grid grid-cols-2 gap-x-3 font-mono text-[11px] tabular-nums sm:grid-cols-4">
                  {(['open', 'high', 'low', 'close'] as const).map(k => (
                    <span key={k}><span className="opacity-50">{k[0].toUpperCase()} </span>{fmtPrice(bar[k])}</span>
                  ))}
                </div>
                {prevClose !== null && <div className={`mt-0.5 text-[11px] font-semibold ${bar.close >= prevClose ? 'text-emerald-400' : 'text-rose-400'}`}>{bar.close >= prevClose ? '▲' : '▼'} {fmtPrice(Math.abs(bar.close - prevClose))} b</div>}
              </GlassCard>
            </div>
            {ticket.type !== 'market' && (
              <div className="pointer-events-none absolute left-1/2 top-4 z-10 -translate-x-1/2">
                <div className="pick-hint rounded-full px-3 py-1.5 text-[12px] font-semibold">Klikni do grafu: cena {ticket.type === 'limit' ? 'limitu' : 'stopu'}</div>
              </div>
            )}
            {/* Ovládání přehrávání */}
            <Transport replay={replay} light={light} playing={playing} setPlaying={setPlaying} speed={speed} setSpeed={setSpeed}
              tf={tfNum} lens={lens} setLens={setLens} start={sessionStart} end={sessionEnd} />
          </ReplayChart>
        </section>

        {/* ── Pravý sloupec ───────────────────────────────────────────── */}
        <aside className="rail flex flex-col gap-3 lg:max-h-[calc(100dvh-104px)] lg:overflow-y-auto lg:pb-2 lg:pr-1">
          <AnimatePresence initial={false}>
            {guard && (
              <motion.div key="guard" layout initial={{ opacity: 0, y: -12, scale: .97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -12, scale: .97 }}>
                <Guard kind={guard} light={light} left={Math.max(0, Math.ceil((coolUntil - now) / 1000))} streak={stats.lossStreak} totalR={stats.totalR}
                  onPause={() => { setPlaying(false); setCoolUntil(Date.now() + 60_000); setNow(Date.now()); }} onUnlock={() => replay.unlock()} />
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence mode="popLayout" initial={false}>
            {replay.position ? (
              <motion.div key="pos" layout initial={{ opacity: 0, y: 16, filter: 'blur(6px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -16, filter: 'blur(6px)' }} transition={{ type: 'spring', stiffness: 320, damping: 30 }}>
                <PositionCard replay={replay} light={light} open={open} />
              </motion.div>
            ) : (
              <motion.div key="ticket" layout initial={{ opacity: 0, y: 16, filter: 'blur(6px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -16, filter: 'blur(6px)' }} transition={{ type: 'spring', stiffness: 320, damping: 30 }}>
                <Ticket ticket={ticket} setTicket={setTicket} price={replay.price} light={light} disabled={replay.locked || cooling} onSubmit={() => submit()}
                  pending={replay.pending.length} />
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

          <motion.div layout><StatsCard stats={stats} light={light} trades={replay.trades} /></motion.div>
          <motion.div layout><TradesCard trades={replay.trades} light={light} /></motion.div>
        </aside>
      </main>

      <EndDialog open={endOpen} onOpenChange={setEndOpen} stats={stats} trades={replay.trades} light={light} />
    </div>
  );
}

function jumpTo(replay: Replay, hh: number, mm: number) {
  const i = replay.day.bars.findIndex((b, k) => k >= replay.day.dayStart && b.time % 86400 === hh * 3600 + mm * 60);
  if (i < 0) return;
  if (i < replay.idx && !replay.canRewind) { toast.warning('Zpět jen bez otevřené pozice'); return; }
  replay.seek(i);
}

// ── Přehrávač (plovoucí skleněná pilulka nad grafem) ───────────────────────
function Transport({ replay, light, playing, setPlaying, speed, setSpeed, tf, lens, setLens, start, end }: {
  replay: Replay; light: boolean; playing: boolean; setPlaying: (f: (p: boolean) => boolean) => void; speed: string; setSpeed: (s: (typeof SPEEDS)[number]) => void;
  tf: number; lens: boolean; setLens: (f: (v: boolean) => boolean) => void; start: number; end: number;
}) {
  const t = replay.time;
  const hh = Math.floor((t % 86400) / 3600), mm = Math.floor((t % 3600) / 60);
  return (
    <div className="absolute inset-x-0 bottom-9 z-10 flex justify-center px-2 sm:bottom-10">
      <GlassCard live tint={light ? 0.72 : 0.6} blur={14} className="transport !rounded-full p-1.5">
        <div className="flex items-center gap-1.5 sm:gap-2">
          <GlassButtonGroup aria-label="Přehrávání" size="md" className={light ? '' : '!bg-white/10'}>
            <GlassButtonGroupItem aria-label="Svíčka zpět" disabled={!replay.canRewind} onClick={() => replay.back(tf)}><ChevronLeft /></GlassButtonGroupItem>
            <GlassButtonGroupItem aria-label={playing ? 'Pauza' : 'Přehrát'} onClick={() => setPlaying(p => !p)} className="!px-4">
              <span className="play-icon" data-playing={playing ? '' : undefined}>{playing ? <Pause /> : <Play />}</span>
            </GlassButtonGroupItem>
            <GlassButtonGroupItem aria-label="Svíčka dopředu" onClick={() => replay.stepBar(tf)}><ChevronRight /></GlassButtonGroupItem>
            <GlassButtonGroupSeparator className="max-sm:hidden" />
            <GlassButtonGroupItem aria-label="Na konec svíčky 15m" reveal="+15m" className="max-sm:hidden" onClick={() => replay.stepBar(15)}><SkipForward /></GlassButtonGroupItem>
          </GlassButtonGroup>
          <div className="clock flex items-baseline px-1 font-mono text-[17px] font-bold tabular-nums sm:px-2" aria-label="Čas replaye">
            <GlassCounter value={hh} format={{ minimumIntegerDigits: 2 }} /><span className={playing ? 'blink' : ''}>:</span><GlassCounter value={mm} format={{ minimumIntegerDigits: 2 }} />
          </div>
          <div className="hidden w-56 xl:block">
            <RangeSlider label="" showValue={false} size="sm" min={start} max={end} step={1} value={replay.idx} theme={light ? 'light' : 'dark'} color="#8b5cf6"
              onChange={v => replay.seek(v)} />
          </div>
          <div className="hidden sm:block">
            <GlassTabs aria-label="Rychlost" size="sm" value={speed} onValueChange={v => setSpeed(v as never)}
              options={SPEEDS.map(s => ({ value: s, label: `${s}×` }))} />
          </div>
          <GlassButton aria-label="Lupa" size="sm" className={`!h-9 !w-9 !px-0 ${lens ? '!bg-violet-500 !text-white' : ''}`} material={lens ? 'tinted' : 'clear'} onClick={() => setLens(v => !v)} icon={<Search />} />
        </div>
      </GlassCard>
    </div>
  );
}

// ── Ticket ──────────────────────────────────────────────────────────────────
type TicketState = { side: Side; type: OrderType; qty: number; slPts: number; tpR: string; price: number };
function Ticket({ ticket, setTicket, price, light, disabled, onSubmit, pending }: {
  ticket: TicketState; setTicket: (f: (t: TicketState) => TicketState) => void; price: number; light: boolean; disabled: boolean; onSubmit: () => void; pending: number;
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
        <span className={`font-mono text-[13px] font-semibold tabular-nums ${muted}`}>{fmtPrice(price)}</span>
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
      <GlassButtonGroup aria-label={label} size="sm" className="w-full">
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
        <GlassButtonGroup aria-label="Správa pozice" size="md" className="flex-1">
          <GlassButtonGroupItem onClick={() => replay.breakeven()} reveal="Na nulu"><Target /></GlassButtonGroupItem>
          <GlassButtonGroupItem onClick={() => replay.closeHalf()} disabled={p.qty < 2}>½</GlassButtonGroupItem>
        </GlassButtonGroup>
        <GlassButton material="tinted" className="flex-1 bg-rose-500 text-white" icon={<X />} onClick={() => replay.flatten()}>Zavřít</GlassButton>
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
