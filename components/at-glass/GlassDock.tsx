// Spodní dock ve skleněném vzhledu (B2): nahrazuje boční menu na PC i spodní lištu na mobilním webu,
// když je zapnutý Skleněný vzhled. Stejné položky, zámky a chování jako Sidebar/BottomNav.
// Podle návodu Liquid Glass UI: tělo je obyčejný panel, sklo jen na ovládání
// (navigace = GlassTabs s klouzající čočkou, „…“ = GlassMenu). V nativní iPhone appce se nepoužívá.
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import {
  Bot, Briefcase, ClipboardCheck, FlaskConical, Globe, History, LayoutDashboard, Layers, Lock, Microscope, MoreHorizontal,
  NotebookPen, Radio, RadioTower, Settings, Wallet,
} from 'lucide-react';
import type { UserRole } from '../../types';
import { isLocked } from '../../utils/featureGating';
import { PHONE_DOCK_LIMIT, dockAutoHides, useDockPrefs } from './dockPrefs';
import { switchDelay } from './switchDelay';
import { useDockAutoHide } from './useDockAutoHide';
import { GlassTabs } from '../liquid-glass/glass-tabs';
import { GlassMenu, GlassMenuContent, GlassMenuItem, GlassMenuSeparator, GlassMenuTrigger } from '../liquid-glass/glass-menu';

type Item = { id: string; label: string; icon: ReactNode };

/** Položka docku pod bodem. Při tažení leží nad položkami plátno čočky, proto se hledá v celém
 *  zásobníku prvků pod bodem, ne jen v tom nejvrchnějším. */
function radioAt(x: number, y: number): HTMLElement | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const r = el.closest?.('[role="radio"]');
    if (r) return r as HTMLElement;
  }
  return null;
}

export default function GlassDock({ activePage, onNavigate, onLiveIntent, onReview, reviewCount = 0, theme, userRole, onLockedFeature, dashboardMode, onToggleBacktest }: {
  activePage: string; onNavigate: (page: string) => void; onLiveIntent?: () => void; onReview: () => void; reviewCount?: number;
  theme: 'dark' | 'light' | 'oled'; userRole?: UserRole; onLockedFeature?: (id: string) => void; dashboardMode?: string; onToggleBacktest?: () => void;
}) {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.innerWidth >= 1024);
  useEffect(() => { const f = () => setWide(window.innerWidth >= 1024); addEventListener('resize', f); return () => removeEventListener('resize', f); }, []);
  const isBacktest = dashboardMode === 'backtesting';
  const all: Item[] = isBacktest
    ? [
      { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard /> },
      { id: 'history', label: 'Historie', icon: <History /> },
      { id: 'journal', label: 'Deník', icon: <NotebookPen /> },
      { id: 'lab', label: 'Lab', icon: <Microscope /> },
      { id: 'ai', label: 'AI Coach', icon: <Bot /> },
      { id: 'accounts', label: 'Session', icon: <Layers /> },
      { id: 'settings', label: 'Nastavení', icon: <Settings /> },
    ]
    : [
      { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard /> },
      { id: 'history', label: 'Historie', icon: <History /> },
      { id: 'journal', label: 'Deník', icon: <NotebookPen /> },
      { id: 'live', label: 'LIVE', icon: <RadioTower /> },
      { id: 'accounts', label: 'Účty', icon: <Wallet /> },
      { id: 'lab', label: 'Lab', icon: <Microscope /> },
      { id: 'ai', label: 'AI Coach', icon: <Bot /> },
      { id: 'business', label: 'Byznys', icon: <Briefcase /> },
      { id: 'network', label: 'Síť', icon: <Globe /> },
      { id: 'settings', label: 'Nastavení', icon: <Settings /> },
    ];
  // Výběr z Nastavení (backtest má vlastní krátký seznam, tam se nevybírá). Ostatní jsou v menu „…“.
  const prefs = useDockPrefs();
  if (!isBacktest) all.sort((a, b) => prefs.order.indexOf(a.id) - prefs.order.indexOf(b.id));
  const chosen = isBacktest ? all : all.filter(i => !prefs.hidden.includes(i.id));
  const main = wide ? chosen : chosen.slice(0, PHONE_DOCK_LIMIT);
  const more = all.filter(i => !main.includes(i));
  // Čočka se posune hned (vlastní stav `pending`). Jedno kliknutí přepne stránku v příštím snímku;
  // při rychlém překlikávání se čeká, až klikání na chvíli ustane, ať se vykreslí jen poslední cíl.
  // Přepnutí je přerušitelný přechod, těžké vykreslení stránky tak neblokuje animaci čočky.
  const [pending, setPending] = useState<string | null>(null);
  const [switching, startSwitch] = useTransition();
  const timer = useRef<number | undefined>(undefined);
  const lastClick = useRef(-Infinity);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // Hotovo (nebo přepnutí appka odmítla): čočka patří zase skutečné stránce. Dokud čeká další klik, zůstává na něm.
  useEffect(() => { if (!switching && timer.current === undefined) setPending(null); }, [activePage, switching]);
  const go = (id: string) => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    if (isLocked(id, userRole)) { setPending(null); onLockedFeature?.(id); return; }
    if (id === activePage && !switching) { setPending(null); return; }
    setPending(id);
    const now = performance.now();
    const delay = switchDelay(now - lastClick.current);
    lastClick.current = now;
    timer.current = window.setTimeout(() => { timer.current = undefined; startSwitch(() => onNavigate(id)); }, delay);
  };
  const shownPage = pending ?? activePage;
  const value = main.some(i => i.id === shownPage) ? shownPage : null;
  // Dock C (Filipova volba): jen ikony, aktivní stránka s popiskem, najetí myší položku plynule
  // rozbalí, při tažení čočky se rozbalí jen buňka pod čočkou. Aktivní položka v klidu jemné sklo.
  // Sklo dělá knihovna (GlassTabs + čočka, GlassMenu); tady jen obal, className a highlightClassName.
  const [pointed, setPointed] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  // Buňka pod čočkou s hysterezí (na hraně nekmitá): přepne se, až je ukazatel 8 px uvnitř.
  const pointDrag = (x: number, y: number) => {
    const at = (dx: number) => radioAt(x + dx, y)?.getAttribute('aria-label') ?? null;
    const c = at(0);
    if (c && c === at(-8) && c === at(8)) setPointed(c);
  };
  useEffect(() => {
    const end = () => { setPointed(null); setDragging(false); };
    addEventListener('pointerup', end); addEventListener('pointercancel', end);
    return () => { removeEventListener('pointerup', end); removeEventListener('pointercancel', end); };
  }, []);
  // Během tažení sleduj ukazatel na celém dokumentu (knihovna si ukazatel zachytí na položku,
  // kde stisk začal, a události pohybu pak nemusí chodit přes náš obal).
  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => pointDrag(e.clientX, e.clientY);
    document.addEventListener('pointermove', move, true);
    return () => document.removeEventListener('pointermove', move, true);
  });
  // Kliknutí jedním plynulým pohybem: cílová buňka má popisek otevřený hned při kliknutí (myší
  // je obvykle už rozbalená najetím; dotykem se otevře bez přechodu, ať ji čočka změří i s popiskem
  // a doletí přesně). Popisek dosavadní stránky zůstane, dokud čočka nedoletí a nezmizí (knihovna má
  // na kořeni záložek data-glass-moving), a teprve pak se plynule sbalí. Dřív se oba popisky měnily
  // pevně 650 ms po kliknutí, uprostřed dojezdu čočky: čočka dosedla na buňku bez popisku a pak
  // „skočila“ na roztaženou, to vypadalo jako zaseknutí.
  const tabsRef = useRef<HTMLSpanElement>(null);
  const [prevActive, setPrevActive] = useState<string | null>(null);
  const [snap, setSnap] = useState<string | null>(null);
  const lastValue = useRef(value);
  const pointedRef = useRef(pointed);
  pointedRef.current = pointed;
  if (lastValue.current !== value) {
    const target = main.find(i => i.id === value)?.label ?? null;
    setPrevActive(lastValue.current);
    setSnap(target && pointedRef.current !== target ? value : null);
    lastValue.current = value;
  }
  useEffect(() => {
    if (prevActive === null) return;
    const root = tabsRef.current?.querySelector('[data-glass-host]');
    const moving = () => !!root && root.hasAttribute('data-glass-moving');
    let done = false; let started = moving();
    const settle = () => { if (!done) { done = true; setPrevActive(null); setSnap(null); } };
    let frames = 0; let raf = 0;
    const watch = () => { if (moving()) { started = true; return; } if (++frames > 3) settle(); else raf = requestAnimationFrame(watch); };
    raf = requestAnimationFrame(watch);
    const mo = root ? new MutationObserver(() => { if (moving()) started = true; else if (started) settle(); }) : null;
    mo?.observe(root!, { attributes: true, attributeFilter: ['data-glass-moving'] });
    const fallback = window.setTimeout(settle, 1600);
    return () => { cancelAnimationFrame(raf); mo?.disconnect(); window.clearTimeout(fallback); };
  }, [prevActive, value]);
  const labelFor = (i: Item): ReactNode => {
    const open = dragging ? pointed === i.label : (i.id === value || i.id === prevActive || pointed === i.label);
    return <span className="at-dock-label" data-open={open ? '' : undefined} data-snap={snap === i.id ? '' : undefined}>{i.label}</span>;
  };
  // Automatické schovávání (jako dock na Macu): viz useDockAutoHide.
  const navRef = useRef<HTMLElement>(null);
  const autoHide = dockAutoHides(prefs, activePage);
  const { hidden, reveal } = useDockAutoHide(autoHide, navRef, activePage);
  const light = theme === 'light';
  // Se schováváním leží dock přímo nad obsahem stránky: skoro plná barva, ať text pod ním neprosvítá.
  const track = light
    ? `${autoHide ? '!bg-white/95' : '!bg-white/85'} border border-black/10 shadow-[0_10px_30px_rgba(15,23,42,.15)]`
    : `${theme === 'oled' ? (autoHide ? '!bg-black/95' : '!bg-black/85') : autoHide ? '!bg-[#0d1220]/95' : '!bg-[#0d1220]/80'} border border-white/12 shadow-[inset_0_1px_0_rgba(255,255,255,.12),0_10px_30px_rgba(0,0,0,.4)]`;
  // Klidové sklo aktivní položky (čočka knihovny je WebGL jen v pohybu): světlá horní hrana, spodní
  // odraz, svislý lesk a hloubka. Plná základní barva, protože z ní čočka bere svou barvu.
  const highlight = light
    ? 'bg-white bg-[linear-gradient(180deg,#fff,rgba(255,255,255,.75))] ring-1 ring-inset ring-black/10 shadow-[inset_0_1px_0_#fff,inset_0_-1px_2px_rgba(15,23,42,.08),0_3px_10px_rgba(15,23,42,.16)]'
    : 'bg-[#283041] bg-[linear-gradient(180deg,rgba(255,255,255,.18),rgba(255,255,255,.04))] ring-1 ring-inset ring-white/25 shadow-[inset_0_1px_0_rgba(255,255,255,.45),inset_0_-1px_2px_rgba(255,255,255,.08),0_4px_14px_rgba(0,0,0,.4)]';
  const icon = (i: Item) => <span className="relative inline-flex">{i.icon}{isLocked(i.id, userRole) && <Lock className="absolute -right-1.5 -top-1 !size-2.5 text-amber-400" />}</span>;
  return (
    <>
    {autoHide && (
      // Tenká linka u spodního okraje: ukazuje, kde dock je; klepnutím (telefon) nebo klávesnicí ho vysune.
      <button type="button" aria-label="Zobrazit dock" aria-hidden={!hidden} tabIndex={hidden ? 0 : -1} onClick={reveal}
        onFocus={e => {
          if (!e.currentTarget.matches(':focus-visible')) return;
          reveal(); // klávesnice: vysune dock a fokus přejde rovnou na aktivní stránku
          window.setTimeout(() => (navRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ?? navRef.current?.querySelector<HTMLElement>('[role="radio"]'))?.focus(), 60);
        }}
        className={`fixed left-1/2 z-[59] flex h-6 w-40 -translate-x-1/2 items-end justify-center pb-1.5 transition-opacity duration-300 ${hidden ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        style={{ bottom: 'env(safe-area-inset-bottom, 0px)' }}>
        <span className={`h-1 w-28 rounded-full ${light ? 'bg-slate-900/30' : 'bg-white/35'}`} />
      </button>
    )}
    <nav ref={navRef} aria-label="Hlavní navigace" inert={hidden} className="at-dock pointer-events-none fixed inset-x-0 z-[60] flex justify-center px-2" data-hidden={hidden ? '' : undefined} style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 0.75rem)' }}>
      <div className="pointer-events-auto flex items-center gap-2"
        onPointerMove={e => {
          if (e.buttons === 0) { if (!dragging) setPointed(radioAt(e.clientX, e.clientY)?.getAttribute('aria-label') ?? null); return; }
          if (!dragging) setDragging(true);
          pointDrag(e.clientX, e.clientY);
        }}
        onPointerLeave={e => { if (e.buttons === 0) setPointed(null); }}
        onPointerOver={e => { if ((e.target as Element).closest?.('[aria-label="LIVE"]') && activePage !== 'live') onLiveIntent?.(); }}>
        {/* Čočka bere barvu „pod sebou“ z nejbližšího rodiče s neprůhledným pozadím; barva pilulky je
            proto na obalu těsně kolem GlassTabs (stejný tvar, žádný rám navíc), GlassTabs průhledné. */}
        <span ref={tabsRef} className={`inline-flex rounded-full ${track}`}>
          <GlassTabs aria-label="Navigace" size="lg" value={value} onValueChange={go} className="!bg-transparent" highlightClassName={highlight}
            options={main.map(i => ({ value: i.id, 'aria-label': i.label, icon: icon(i), label: labelFor(i) }))} />
        </span>
        <span className="relative inline-flex">
          <GlassMenu>
            <GlassMenuTrigger aria-label="Další" className={`w-12 !px-0 ${track}`}>
              <MoreHorizontal />
            </GlassMenuTrigger>
            <GlassMenuContent side="top" align="end" className="min-w-56">
              <GlassMenuItem onSelect={onReview}><ClipboardCheck />Hodnotit{reviewCount > 0 ? ` (${reviewCount})` : ''}</GlassMenuItem>
              {onToggleBacktest && (
                <GlassMenuItem onSelect={onToggleBacktest}>{isBacktest ? <Radio /> : <FlaskConical />}{isBacktest ? 'Zpět na Live' : 'Backtest'}</GlassMenuItem>
              )}
              {more.length > 0 && <GlassMenuSeparator />}
              {more.map(i => (
                <GlassMenuItem key={i.id} onSelect={() => go(i.id)}
                  onPointerEnter={i.id === 'live' && activePage !== 'live' ? onLiveIntent : undefined}>
                  {i.icon}{i.label}{isLocked(i.id, userRole) && <Lock className="ml-auto text-amber-400" />}
                </GlassMenuItem>
              ))}
            </GlassMenuContent>
          </GlassMenu>
          {reviewCount > 0 && <span aria-hidden className="pointer-events-none absolute -right-1 -top-1 z-10 grid size-[18px] place-items-center rounded-full bg-emerald-500 text-[9px] font-black text-white">{reviewCount}</span>}
        </span>
      </div>
    </nav>
    </>
  );
}
