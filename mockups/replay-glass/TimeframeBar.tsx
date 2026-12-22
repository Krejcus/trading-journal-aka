// Timeframy v horní liště: oblíbené přepíná čočka tekutého skla, zbytek je ve stejné skleněné
// nabídce s hvězdičkami jako v přehrávači. Oblíbené i vlastní TF sdílí úložiště s appkou.
import { useEffect, useState } from 'react';
import { ChevronDown, Plus, Star, X } from 'lucide-react';
import { GlassMenu, GlassMenuContent, GlassMenuGroup, GlassMenuItem, GlassMenuLabel, GlassMenuRadioGroup, GlassMenuRadioItem, GlassMenuSeparator, GlassMenuTrigger } from '../../components/liquid-glass/glass-menu';
import { GlassTabs } from '../../components/liquid-glass/glass-tabs';
import {
  MARKET_TIMEFRAME_OPTIONS, TIMEFRAME_FAVORITES_EVENT, addCustomTimeframe, customTimeframeFromDraft, customTimeframeOption,
  deleteCustomTimeframe, readCustomTimeframes, readTimeframeFavorites, saveTimeframeFavorites,
} from '../../components/ChartTimeframePicker';
import type { MarketTimeframe } from '../../services/marketData';

const label = (v: MarketTimeframe) => MARKET_TIMEFRAME_OPTIONS.find(o => o.value === v)?.label ?? v;

export function TimeframeBar({ value, onChange }: { value: MarketTimeframe; onChange: (v: MarketTimeframe) => void }) {
  const [favs, setFavs] = useState(readTimeframeFavorites);
  const [customs, setCustoms] = useState(readCustomTimeframes);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [unit, setUnit] = useState<'m' | 'h'>('m');
  useEffect(() => {
    const sync = () => { setFavs(readTimeframeFavorites()); setCustoms(readCustomTimeframes()); };
    addEventListener(TIMEFRAME_FAVORITES_EVENT, sync); addEventListener('storage', sync);
    return () => { removeEventListener(TIMEFRAME_FAVORITES_EVENT, sync); removeEventListener('storage', sync); };
  }, []);
  const inFavs = favs.includes(value);
  const options = [...MARKET_TIMEFRAME_OPTIONS, ...customs.flatMap(c => customTimeframeOption(c) ?? [])];
  const next = customTimeframeFromDraft(draft, unit);
  const add = () => { if (!next) return; addCustomTimeframe(next); setDraft(''); setOpen(false); onChange(next); };
  return (
    <div className="tf-bar flex shrink-0 items-center gap-[3px]">
      {favs.length > 0 && (
        <GlassTabs aria-label="Oblíbené timeframy" size="sm" highlightClassName="bg-white dark:bg-[#3b4157]" value={inFavs ? value : null} onValueChange={onChange}
          options={favs.map(v => ({ value: v, label: label(v), 'aria-label': options.find(o => o.value === v)?.title ?? v }))} />
      )}
      <GlassMenu open={open} onOpenChange={setOpen}>
        <GlassMenuTrigger aria-label="Vybrat timeframe" className="tf-more !h-6 !px-1.5">{inFavs ? <ChevronDown /> : label(value)}</GlassMenuTrigger>
        <GlassMenuContent side="bottom" align="center" className="min-w-56">
          <GlassMenuGroup>
            <GlassMenuLabel>Timeframe</GlassMenuLabel>
            <GlassMenuRadioGroup value={value} onValueChange={v => onChange(v as MarketTimeframe)}>
              {options.map(o => {
                const on = favs.includes(o.value);
                return (
                  <div key={o.value} className="flex items-center gap-1">
                    <GlassMenuRadioItem value={o.value} className="!h-8 flex-1"><span className="w-8">{o.label}</span><span className="opacity-55">{o.title}</span></GlassMenuRadioItem>
                    {o.group === 'Vlastní' && (
                      <GlassMenuItem closeOnSelect={false} className="!h-8 !px-2 opacity-45" aria-label={`Smazat vlastní timeframe ${o.title}`} onSelect={() => deleteCustomTimeframe(o.value)}><X className="!size-3.5" /></GlassMenuItem>
                    )}
                    <GlassMenuItem closeOnSelect={false} className={`!h-8 !px-2.5 ${on ? '!text-amber-400' : 'opacity-45'}`} aria-label={`${on ? 'Odebrat z oblíbených' : 'Přidat do oblíbených'}: ${o.label}`}
                      onSelect={() => saveTimeframeFavorites(on ? favs.filter(f => f !== o.value) : [...favs, o.value])}><Star className="!size-3.5" fill={on ? 'currentColor' : 'none'} /></GlassMenuItem>
                  </div>
                );
              })}
            </GlassMenuRadioGroup>
          </GlassMenuGroup>
          <GlassMenuSeparator />
          {/* Psaní nesmí spustit hledání v nabídce ani zkratky grafu. */}
          <form className="flex items-center gap-1.5 px-2 pb-1 pt-0.5 text-[12px]" onKeyDown={e => { if (e.key !== 'Escape') e.stopPropagation(); }} onSubmit={e => { e.preventDefault(); add(); }}>
            <input value={draft} onChange={e => setDraft(e.target.value.replace(/\D/g, ''))} inputMode="numeric" maxLength={3} placeholder="Vlastní" aria-label="Počet minut nebo hodin"
              className="h-7 w-20 rounded-full bg-current/10 px-3 font-semibold outline-none placeholder:text-current placeholder:opacity-50 focus:ring-1 focus:ring-current/40" />
            <button type="button" aria-label="Jednotka" onClick={() => setUnit(u => (u === 'm' ? 'h' : 'm'))} className="h-7 rounded-full bg-current/10 px-3 font-semibold hover:bg-current/20">{unit === 'm' ? 'min' : 'hod'}</button>
            <button type="submit" disabled={!next} aria-label="Přidat vlastní timeframe" className="ml-auto grid size-7 place-items-center rounded-full bg-current/10 hover:bg-current/20 disabled:opacity-30"><Plus className="size-3.5" /></button>
          </form>
        </GlassMenuContent>
      </GlassMenu>
    </div>
  );
}
