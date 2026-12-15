// Filtry ve skleněném vzhledu (B2) podle návodu Liquid Glass UI:
// panel z tlačítka = GlassPopover, jedna volba z několika = GlassTabs, výběr položek = Checkbox,
// rozsah hodin = RangeSlider. Stav a všechna pravidla (slicer, reset, počet aktivních) dodává
// FilterDropdown, tady se nic nepočítá jinak. Jen zobrazení.
import { useState, type ReactNode } from 'react';
import { Filter, RotateCcw, ChevronDown } from 'lucide-react';
import { GlassPopover, GlassPopoverClose, GlassPopoverContent, GlassPopoverTitle, GlassPopoverTrigger } from '../liquid-glass/glass-popover';
import { GlassTabs } from '../liquid-glass/glass-tabs';
import { GlassButton } from '../liquid-glass/glass-button';
import { Checkbox } from '../liquid-glass/controls/Checkbox';
import { RangeSlider } from '../liquid-glass/controls/RangeSlider';
import type { Account, DashboardMode, PnLDisplayMode, TradeFilters } from '../../types';

type Props = {
  filters: TradeFilters;
  setFilters: React.Dispatch<React.SetStateAction<TradeFilters>>;
  accounts: Account[];
  theme: 'dark' | 'light' | 'oled';
  isDashboardEditing?: boolean;
  setIsDashboardEditing?: (v: boolean) => void;
  isMobileEditing?: boolean;
  setIsMobileEditing?: (v: boolean) => void;
  dashboardMode?: DashboardMode;
  setDashboardMode?: (m: DashboardMode) => void;
  viewMode: 'individual' | 'combined';
  setViewMode: (m: 'individual' | 'combined') => void;
  pnlDisplayMode?: PnLDisplayMode;
  setPnlDisplayMode?: (m: PnLDisplayMode) => void;
  availableTags: { htf: string[]; ltf: string[]; mistakes: string[] };
  hourRange: [number, number];
  setHourRange: (r: [number, number]) => void;
  slicerClick: <T>(current: T[], all: T[], item: T, baseline?: T[]) => T[];
  toggleItem: <T>(list: T[], item: T) => T[];
  eqSet: <T>(a: T[], b: T[]) => boolean;
  resetFilters: () => void;
  activeFilterCount: number;
  tradingDays: string[];
  execAll: string[];
  execBaseline: string[];
};

const MODES = [
  { value: 'combined', label: 'Vše' },
  { value: 'funded', label: 'Funded' },
  { value: 'challenge', label: 'Challenge' },
  { value: 'archive', label: 'Archiv' },
] as const;
const PERIODS = [
  { value: 'all', label: 'Vše' },
  { value: 'week', label: '7D' },
  { value: 'month', label: '30D' },
  { value: 'quarter', label: '90D' },
  { value: 'year', label: 'Rok' },
] as const;

export default function GlassFilters(p: Props) {
  const { filters, setFilters, accounts, theme, dashboardMode, slicerClick, toggleItem, eqSet } = p;
  const tone = theme === 'light' ? 'light' : 'dark';
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setOpen(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  // Sekce: obyčejné rozbalovací řádky (rozložení je naše, sklo jen na ovládání).
  const section = (id: string, label: string, badge: ReactNode, body: ReactNode) => (
    <div className="border-t border-black/[.06] first:border-t-0 dark:border-white/[.07]">
      <button type="button" onClick={() => toggle(id)} aria-expanded={open.has(id)}
        className="flex w-full items-center gap-2 py-2.5 text-left text-[13px] font-semibold">
        <span>{label}</span>
        {badge ? <span className="rounded-full bg-black/10 px-1.5 text-[11px] dark:bg-white/15">{badge}</span> : null}
        <ChevronDown size={14} className={`ml-auto opacity-60 transition-transform ${open.has(id) ? 'rotate-180' : ''}`} />
      </button>
      {open.has(id) && <div className="flex flex-col gap-3 pb-3">{body}</div>}
    </div>
  );
  const tick = (label: string, checked: boolean, onChange: () => void, key?: string) => (
    <Checkbox key={key ?? label} theme={tone} size="sm" label={label} checked={checked} onChange={() => onChange()} />
  );

  const visibleAccounts = accounts.filter(a => {
    if (dashboardMode === 'backtesting') return a.type === 'Backtest' && a.status === 'Active';
    if (a.type === 'Backtest') return false;
    if (dashboardMode === 'archive') return a.status === 'Inactive';
    if (dashboardMode === 'combined') return true;
    return a.status === 'Active';
  });
  const visibleIds = new Set(visibleAccounts.map(a => a.id));
  const selectedVisible = filters.accounts.filter(id => visibleIds.has(id));
  const allVisibleSelected = selectedVisible.length === visibleAccounts.length;
  const hiddenSelected = (list: string[]) => list.filter(id => !visibleIds.has(id));
  const rowClick = (accId: string) => setFilters(f => {
    const selVis = f.accounts.filter(id => visibleIds.has(id));
    const nextVisible = slicerClick(selVis, visibleAccounts.map(a => a.id), accId);
    return { ...f, accounts: [...hiddenSelected(f.accounts), ...nextVisible] };
  });
  const selectAllVisible = () => setFilters(f => ({ ...f, accounts: [...hiddenSelected(f.accounts), ...visibleAccounts.map(a => a.id)] }));

  const tagGroups = [
    { id: 'htf', label: 'HTF', tags: p.availableTags.htf, selected: filters.htfConfluences, key: 'htfConfluences' },
    { id: 'ltf', label: 'LTF', tags: p.availableTags.ltf, selected: filters.ltfConfluences, key: 'ltfConfluences' },
    { id: 'mistakes', label: 'Chyby', tags: p.availableTags.mistakes, selected: filters.mistakes, key: 'mistakes' },
  ].filter(g => g.tags.length > 0);
  const tagCount = tagGroups.reduce((s, g) => s + g.selected.length, 0);

  const [h0, h1] = p.hourRange;
  const setHours = (a: number, b: number) => {
    p.setHourRange([a, b]);
    setFilters(f => ({ ...f, hours: Array.from({ length: b - a + 1 }, (_, i) => a + i) }));
  };
  const daysActive = filters.days.length > 0 && filters.days.length < 5;
  const hoursActive = h0 !== 0 || h1 !== 23;

  const editing = p.setIsDashboardEditing ? { on: !!p.isDashboardEditing, set: p.setIsDashboardEditing } : null;

  return (
    <GlassPopover>
      <GlassPopoverTrigger aria-label="Filtrovat data & Nástroje" title="Filtrovat data & Nástroje" className="relative w-12 !px-0">
        <Filter />
        {p.activeFilterCount > 0 && (
          <span className="absolute -top-1 -right-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-indigo-500 px-1 text-[10px] font-bold text-white">{p.activeFilterCount}</span>
        )}
      </GlassPopoverTrigger>
      <GlassPopoverContent over="edge" side="bottom" align="end" className="w-[min(400px,calc(100vw-24px))]">
        <div className="flex items-center gap-2">
          <GlassPopoverTitle>Filtry</GlassPopoverTitle>
          <span className="ml-auto text-[12px] opacity-60">{p.activeFilterCount} aktivních</span>
          <GlassButton size="sm" aria-label="Obnovit filtry" title="Obnovit filtry" icon={<RotateCcw />} className="w-8 !px-0" onClick={p.resetFilters} />
        </div>

        <div className="mt-3 flex max-h-[min(62vh,560px)] min-h-0 flex-col gap-3 overflow-y-auto pr-1">
          {dashboardMode && p.setDashboardMode && dashboardMode !== 'backtesting' && (
            <GlassTabs aria-label="Režim" size="sm" className="w-full" value={dashboardMode as string}
              onValueChange={v => p.setDashboardMode!(v as DashboardMode)} options={MODES} />
          )}
          <div className="flex flex-wrap gap-2">
            <GlassTabs aria-label="Seskupení" size="sm" value={p.viewMode} onValueChange={v => p.setViewMode(v)}
              options={[{ value: 'individual', label: 'Jednotlivě' }, { value: 'combined', label: 'Kombinovaně' }]} />
            {p.pnlDisplayMode && p.setPnlDisplayMode && (
              <GlassTabs aria-label="Zobrazení P&L" size="sm" value={p.pnlDisplayMode} onValueChange={v => p.setPnlDisplayMode!(v as PnLDisplayMode)}
                options={[{ value: 'usd', label: '$' }, { value: 'percent', label: '%' }, { value: 'rr', label: 'R' }]} />
            )}
          </div>
          <GlassTabs aria-label="Období" size="sm" className="w-full" value={filters.period} onValueChange={v => setFilters(f => ({ ...f, period: v as TradeFilters['period'] }))} options={PERIODS} />

          <div className="flex flex-col">
            {section('exekuce', 'Exekuce', eqSet(filters.executionStatuses as string[], p.execBaseline) ? null : filters.executionStatuses.length,
              [{ id: 'Valid', label: 'Validní' }, { id: 'Invalid', label: 'Nevalidní' }, { id: 'Missed', label: 'Nevzaté' }].map(s =>
                tick(s.label, (filters.executionStatuses as string[]).includes(s.id), () => setFilters(f => ({ ...f, executionStatuses: slicerClick(f.executionStatuses as string[], p.execAll, s.id, p.execBaseline) as TradeFilters['executionStatuses'] })))))}
            {section('smer', 'Směr', filters.directions.length === 2 ? null : filters.directions.length || null,
              (['Long', 'Short'] as const).map(d => tick(d, filters.directions.includes(d), () => setFilters(f => ({ ...f, directions: slicerClick(f.directions, ['Long', 'Short'], d) })))))}
            {section('vysledek', 'Výsledek', filters.outcomes.length === 3 ? null : filters.outcomes.length || null,
              (['Win', 'Loss', 'BE'] as const).map(o => tick(o, filters.outcomes.includes(o), () => setFilters(f => ({ ...f, outcomes: slicerClick(f.outcomes, ['Win', 'Loss', 'BE'], o) })))))}
            {tagGroups.length > 0 && section('konfluence', 'Konfluence', tagCount || null, tagGroups.map(g => (
              <div key={g.id} className="flex flex-col gap-2">
                <span className="text-[11px] font-semibold opacity-60">{g.label}</span>
                {g.tags.map(tag => tick(tag, g.selected.includes(tag), () => setFilters(f => ({ ...f, [g.key]: toggleItem((f as any)[g.key] as string[], tag) })), `${g.id}-${tag}`))}
              </div>
            )))}
            {section('cas', 'Dny a hodiny', (daysActive ? 1 : 0) + (hoursActive ? 1 : 0) || null, (
              <>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {p.tradingDays.map(day => tick(day, filters.days.includes(day), () => setFilters(f => ({ ...f, days: toggleItem(f.days, day) }))))}
                </div>
                <RangeSlider theme={tone} size="sm" label="Od hodiny" min={0} max={23} step={1} value={h0} onChange={v => setHours(Math.min(v, h1 - 1), h1)} />
                <RangeSlider theme={tone} size="sm" label="Do hodiny" min={0} max={23} step={1} value={h1} onChange={v => setHours(h0, Math.max(v, h0 + 1))} />
              </>
            ))}
            {section('ucty', dashboardMode === 'backtesting' ? 'Sessions' : 'Portfolia a účty', allVisibleSelected ? null : `${selectedVisible.length}/${visibleAccounts.length}`, (
              <>
                <div className="flex justify-end">
                  <GlassButton size="sm" disabled={allVisibleSelected} onClick={selectAllVisible}>Vše ({selectedVisible.length}/{visibleAccounts.length})</GlassButton>
                </div>
                {visibleAccounts.map(acc => tick(acc.status === 'Inactive' ? `${acc.name} · spálený` : acc.name, filters.accounts.includes(acc.id), () => rowClick(acc.id), acc.id))}
              </>
            ))}
          </div>
        </div>

        <div className="mt-3 flex items-center justify-end gap-2">
          {editing && (
            <GlassPopoverClose className="hidden md:inline-flex" onClick={() => editing.set(!editing.on)}>{editing.on ? 'Uložit rozložení' : 'Upravit rozložení'}</GlassPopoverClose>
          )}
          {p.setIsMobileEditing && (
            <GlassPopoverClose className="md:hidden" onClick={() => p.setIsMobileEditing!(!p.isMobileEditing)}>{p.isMobileEditing ? 'Uložit' : 'Upravit'}</GlassPopoverClose>
          )}
          <GlassPopoverClose variant="solid">Hotovo</GlassPopoverClose>
        </div>
      </GlassPopoverContent>
    </GlassPopover>
  );
}
