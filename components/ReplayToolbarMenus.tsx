import { ReplayContents } from './ReplayFold';
import { GlassMenu, GlassMenuTrigger, GlassMenuContent, GlassMenuLabel, GlassMenuItem, GlassMenuRadioGroup, GlassMenuRadioItem, OVER_EDGE } from './at-glass/glassUi';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CalendarDays, Check, ChevronDown, ChevronUp, Flag, MousePointerClick, Shuffle, Star } from 'lucide-react';
import type { ReplayStartPreset } from '../services/chartReplay';
import { wallClockToUnix, zonedClockParts } from '../services/replayGoTo';
import { chartGlassMenu, chartGlassRow, chartGlassSelected } from '../services/chartGlass';

/**
 * Rozbalovací menu Bar Replay panelu ve stylu TradingView: výběr startu
 * (svíčka / datum / první dostupná / náhodná) a volby s popiskem (rychlost,
 * interval kroku). Panel jde přetáhnout kamkoli, proto se menu otevírá nahoru
 * jen tehdy, když se nad panel vejde — u panelu nahoře padá dolů.
 */

// Menu jsou skleněná jako panel přehrávání, nad kterým se otevírají.
const menuSurface = chartGlassMenu;
const rowHover = chartGlassRow;

/** Zavření kliknutím mimo a Esc; vrací, jestli se menu vejde nad tlačítko. */
const useReplayMenu = (open: boolean, setOpen: (open: boolean) => void) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [openUp, setOpenUp] = useState(true);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Esc zavře jen menu. Fullscreen graf má vlastní posluchač v capture
      // fázi; ten otevřené menu pozná podle `data-chart-overlay-menu`.
      event.stopPropagation();
      setOpen(false);
    };
    window.addEventListener('pointerdown', closeOutside);
    window.addEventListener('keydown', closeOnEscape, true);
    return () => {
      window.removeEventListener('pointerdown', closeOutside);
      window.removeEventListener('keydown', closeOnEscape, true);
    };
  }, [open, setOpen]);

  useLayoutEffect(() => {
    if (!open) return;
    const root = rootRef.current?.getBoundingClientRect();
    const menuHeight = menuRef.current?.offsetHeight ?? 0;
    if (root) setOpenUp(root.top - menuHeight - 8 >= 0);
  }, [open]);

  return { rootRef, menuRef, openUp };
};

const menuPosition = (openUp: boolean) => openUp ? 'bottom-10' : 'top-10';

export interface ReplayChoiceOption<T extends string | number> {
  value: T;
  label: string;
  description?: string;
}

const readChoiceFavorites = (key?: string): string[] => {
  if (!key) return [];
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(key) || '[]');
    return Array.isArray(stored) ? stored.filter((item): item is string => typeof item === 'string') : [];
  } catch { return []; }
};

export const ReplayChoiceMenu = <T extends string | number>({
  value,
  options,
  heading,
  onChange,
  isDark,
  buttonClassName,
  ariaLabel,
  liquidGlass = false,
  title,
  favoritesKey,
}: {
  value: T;
  options: readonly ReplayChoiceOption<T>[];
  heading: string;
  onChange: (value: T) => void;
  isDark: boolean;
  buttonClassName: string;
  ariaLabel: string;
  liquidGlass?: boolean;
  title: string;
  /** Nový vzhled replaye: hvězdička u voleb a oblíbené přímo v liště (klíč úložiště). */
  favoritesKey?: string;
}) => {
  const [open, setOpen] = useState(false);
  const { rootRef, menuRef, openUp } = useReplayMenu(open, setOpen);
  const current = options.find(option => option.value === value);
  const [favorites, setFavorites] = useState(() => readChoiceFavorites(favoritesKey));
  useEffect(() => setFavorites(readChoiceFavorites(favoritesKey)), [favoritesKey]);
  const toggleFavorite = (key: string) => {
    if (!favoritesKey) return;
    const next = favorites.includes(key) ? favorites.filter(item => item !== key) : [...favorites, key];
    setFavorites(next);
    try { window.localStorage.setItem(favoritesKey, JSON.stringify(next)); } catch { /* jen do zavření stránky */ }
  };
  const favoriteOptions = options.filter(option => favorites.includes(String(option.value)));

  if (liquidGlass) return (
    <>
    {favoriteOptions.map(option => (
      <button key={String(option.value)} type="button" className="replay-key replay-favorite-choice"
        aria-label={`${ariaLabel}: ${option.label}`} aria-pressed={option.value === value}
        onClick={() => onChange(option.value)}>{option.label}</button>
    ))}
    <GlassMenu modal={false} tempo="default">
      <GlassMenuTrigger className="replay-choice" aria-label={ariaLabel} title={title}>
        {favorites.includes(String(value)) ? <ChevronDown size={12} /> : current?.label ?? String(value)}
      </GlassMenuTrigger>
      <GlassMenuContent
        data-chart-overlay-menu=""
        side="top"
        align="center"
        sideOffset={0}
        aria-label={heading}
        className={OVER_EDGE + ' replay-options !z-[800]'}
      >
        <GlassMenuRadioGroup
          value={String(value)}
          onValueChange={key => {
            const option = options.find(item => String(item.value) === key);
            if (option) onChange(option.value);
          }}
        >
          <GlassMenuLabel className="!px-3 !text-xs">{heading}</GlassMenuLabel>
          {options.map(option => {
            const key = String(option.value);
            const favorite = favorites.includes(key);
            const item = (
              <GlassMenuRadioItem key={key} value={key} closeOnSelect className={`!h-9 !px-3 !text-xs ${favoritesKey ? 'flex-1' : ''}`}>
                <span className="min-w-8 font-bold tabular-nums">{option.label}</span>
                {option.description && <span className="text-[11px] opacity-75">{option.description}</span>}
              </GlassMenuRadioItem>
            );
            return favoritesKey ? (
              <div key={key} className="flex items-center gap-1">
                {item}
                <GlassMenuItem closeOnSelect={false} className={`!h-9 !px-2.5 ${favorite ? '!text-amber-400' : 'opacity-45'}`}
                  aria-label={`${favorite ? 'Odebrat z oblíbených' : 'Přidat do oblíbených'}: ${option.label}`}
                  onSelect={() => toggleFavorite(key)}><Star className="!size-3.5" fill={favorite ? 'currentColor' : 'none'} /></GlassMenuItem>
              </div>
            ) : item;
          })}
        </GlassMenuRadioGroup>
        <ReplayContents />
      </GlassMenuContent>
    </GlassMenu>
    </>
  );

  return (
    <div ref={rootRef} className="relative flex shrink-0 items-center">
      <button
        type="button"
        className={`${buttonClassName} px-2 ${open ? chartGlassSelected(isDark) : ''}`}
        onClick={() => setOpen(!open)}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        title={title}
      >
        <span className="text-[10px] font-bold tabular-nums">{current?.label ?? String(value)}</span>
      </button>
      {open && (
        <div
          ref={menuRef}
          data-chart-overlay-menu
          role="menu"
          aria-label={heading}
          className={`absolute ${menuPosition(openUp)} left-1/2 z-[700] w-[200px] -translate-x-1/2 overflow-hidden rounded-xl py-1 ${menuSurface(isDark)}`}
        >
          <div className="px-3 pb-1 pt-1.5 text-[9px] font-black uppercase tracking-[0.13em] text-slate-500">{heading}</div>
          {options.map(option => {
            const selected = option.value === value;
            return (
              <button
                key={String(option.value)}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => { onChange(option.value); setOpen(false); }}
                className={`flex h-8 w-full items-center gap-2 px-3 text-left text-[11px] font-bold ${selected ? chartGlassSelected(isDark) : rowHover(isDark)}`}
              >
                <span className="w-3 shrink-0">{selected && <Check size={12} />}</span>
                <span className="tabular-nums">{option.label}</span>
                {option.description && (
                  <span className="ml-auto text-[10px] font-medium text-slate-500">{option.description}</span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

/** `datetime-local` hodnota pro čas v pásmu grafu (ne v pásmu prohlížeče). */
const zonedDateTimeLocalValue = (unixSeconds: number, timeZone: string): string => {
  const parts = zonedClockParts(unixSeconds, timeZone);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
};

const parseZonedDateTimeLocal = (value: string, timeZone: string): number | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute] = match.map(Number);
  const unix = wallClockToUnix(year, month, day, hour, minute, timeZone);
  return Number.isFinite(unix) ? unix : null;
};

export const ReplayStartMenu: React.FC<{
  /** Zpět do výběru svíčky nůžkami. */
  onSelectBar: () => void;
  onSelectDate: (unixSeconds: number) => void;
  onSelectPreset: (preset: ReplayStartPreset) => void;
  /** Backtest hlídá zpracované obchody — tam jde start vybrat jen svíčkou. */
  allowJumps: boolean;
  liquidGlass?: boolean;
  /** V režimu výběru svítí tlačítko jako aktivní, stejně jako v TradingView. */
  selecting: boolean;
  /** Předvyplněný čas pole „Datum…“ — musí ležet v načtených datech grafu. */
  defaultDateTime: () => number | null;
  timeZone: string;
  timeZoneLabel: string;
  isDark: boolean;
  buttonClassName: string;
}> = ({ liquidGlass = false, onSelectBar, onSelectDate, onSelectPreset, allowJumps, selecting, defaultDateTime, timeZone, timeZoneLabel, isDark, buttonClassName }) => {
  const [open, setOpen] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const [dateValue, setDateValue] = useState('');
  const { rootRef, menuRef, openUp } = useReplayMenu(open, setOpen);
  const parsedDate = parseZonedDateTimeLocal(dateValue, timeZone);

  const close = () => { setOpen(false); setDateOpen(false); };
  const openDate = () => {
    const seed = defaultDateTime() ?? Math.floor(Date.now() / 1_000);
    setDateValue(zonedDateTimeLocalValue(seed, timeZone));
    setDateOpen(true);
  };
  const submitDate = () => {
    if (parsedDate === null) return;
    onSelectDate(parsedDate);
    close();
  };
  const row = `flex h-9 w-full items-center gap-2.5 px-3 text-left text-[11px] font-bold disabled:opacity-40 ${rowHover(isDark)}`;
  if (liquidGlass && !allowJumps) {
    return (
      <GlassMenu modal={false} tempo="default">
        <GlassMenuTrigger
          className="replay-command"
          aria-label="Vybrat start replaye"
          title="Vybrat start replaye"
          data-selecting={selecting || undefined}
        >
          <CalendarDays size={14} />
          <span className="hidden sm:inline">Start</span>
          <ChevronDown size={12} />
        </GlassMenuTrigger>
        <GlassMenuContent data-chart-overlay-menu="" side="top" align="start" sideOffset={0}
          className={OVER_EDGE + ' replay-options !z-[800]'}>
          <GlassMenuItem onSelect={onSelectBar} className="!px-3 !text-xs">
            <MousePointerClick size={15} /> Vybrat svíčku v grafu
          </GlassMenuItem>
          <ReplayContents />
        </GlassMenuContent>
      </GlassMenu>
    );
  }
  const inputStyle = isDark ? 'bg-white/5 border-white/10 text-slate-100' : 'bg-white border-slate-200 text-slate-900';

  return (
    <div ref={rootRef} className="relative flex shrink-0 items-center">
      <button
        type="button"
        className={`${buttonClassName} gap-1 px-2 ${selecting || open ? chartGlassSelected(isDark) : ''}`}
        onClick={() => (open ? close() : setOpen(true))}
        aria-label="Vybrat start replaye"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Vybrat start replaye — svíčka, datum, první dostupná nebo náhodná"
      >
        <CalendarDays size={14} />
        <span className="hidden whitespace-nowrap text-[10px] font-bold sm:inline">Start</span>
        {open && !openUp ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
      </button>
      {open && (
        <div
          ref={menuRef}
          data-chart-overlay-menu
          role="menu"
          aria-label="Start replaye"
          className={`absolute ${menuPosition(openUp)} left-0 z-[700] w-[240px] overflow-hidden rounded-xl py-1 ${menuSurface(isDark)}`}
        >
          <button type="button" role="menuitem" className={row} onClick={() => { close(); onSelectBar(); }}>
            <MousePointerClick size={14} /> Vybrat svíčku v grafu
          </button>
          {allowJumps && (
            <>
              <button type="button" role="menuitem" className={row} onClick={openDate} aria-expanded={dateOpen}>
                <CalendarDays size={14} /> Datum…
              </button>
              {dateOpen && (
                <form
                  className="flex flex-col gap-2 px-3 pb-2 pt-1"
                  onSubmit={event => { event.preventDefault(); submitDate(); }}
                >
                  <input
                    type="datetime-local"
                    value={dateValue}
                    onChange={event => setDateValue(event.target.value)}
                    className={`h-8 rounded-md border px-2 text-[11px] font-semibold outline-none ${inputStyle}`}
                    aria-label={`Datum a čas startu (${timeZoneLabel})`}
                    autoFocus
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[9px] font-medium text-slate-500">Pásmo grafu: {timeZoneLabel}</span>
                    <button
                      type="submit"
                      disabled={parsedDate === null}
                      className="h-7 rounded-md bg-[#2962ff] px-3 text-[10px] font-bold text-white disabled:opacity-40"
                    >Spustit</button>
                  </div>
                </form>
              )}
              <button type="button" role="menuitem" className={row} onClick={() => { close(); onSelectPreset('first'); }}>
                <Flag size={14} /> První dostupná svíčka
              </button>
              <button type="button" role="menuitem" className={row} onClick={() => { close(); onSelectPreset('random'); }}>
                <Shuffle size={14} /> Náhodná svíčka
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
