// Rychlé hledání (⌘K / Ctrl+K nebo lupa v liště) ve skleněném vzhledu: tekuté vyhledávací pole
// z Liquid Glass UI, které se rozroste do výsledků. Jen navigace a zobrazení (stránky, účty ve
// filtru, režim, motiv); nic neposílá příkazy, LIVE se jen otevře jako stránka.
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { LayoutGrid, Monitor, Palette, Wallet } from 'lucide-react';
import { GlassSearch, type GlassSearchItem, type GlassSearchLayer } from '../liquid-glass/glass-search';
import type { Account, DashboardMode, UserRole } from '../../types';
import { accountsForDashboardMode } from '../../lib/dashboardModeAccounts';
import { palettePages } from './palettePages';

export default function GlassPalette({ open, onClose, accounts, archivedAccounts, dashboardMode, userRole, onNavigate, onPickAccount, onMode, onTheme }: {
  open: boolean; onClose: () => void; accounts: Account[]; archivedAccounts: Account[];
  dashboardMode: DashboardMode; userRole?: UserRole;
  onNavigate: (page: string) => void; onPickAccount: (id: string) => void; onMode: (m: DashboardMode) => void; onTheme: (t: 'dark' | 'light' | 'oled') => void;
}) {
  const [shown, setShown] = useState(open);
  useEffect(() => { if (open) setShown(true); else { const t = setTimeout(() => setShown(false), 220); return () => clearTimeout(t); } }, [open]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', key); return () => removeEventListener('keydown', key);
  }, [open, onClose]);

  const backtest = dashboardMode === 'backtesting';
  // Účty jen z aktuálního režimu dashboardu (jiný by dal prázdný přehled), stránky jen povolené.
  const layers = useMemo<GlassSearchLayer[]>(() => [
    { value: 'pages', label: 'Stránky', icon: <LayoutGrid />, items: palettePages(userRole, dashboardMode) },
    { value: 'accounts', label: backtest ? 'Sessions' : 'Účty', icon: <Wallet />, items: accountsForDashboardMode(accounts, archivedAccounts, dashboardMode).map(a => ({ value: a.id, label: a.name, description: `Filtrovat přehled jen na tento účet · ${a.phase ?? a.type}` })) },
    // V backtestu se režim Live účtů nepřepíná, stejně jako ve Filtrech.
    ...(backtest ? [] : [{ value: 'modes', label: 'Režim', icon: <Monitor />, items: [['combined', 'Vše'], ['funded', 'Funded'], ['challenge', 'Challenge'], ['archive', 'Archiv']].map(([value, label]) => ({ value, label: `Režim: ${label}` })) }]),
    { value: 'theme', label: 'Motiv', icon: <Palette />, items: [['dark', 'Tmavý'], ['light', 'Světlý'], ['oled', 'OLED']].map(([value, label]) => ({ value, label: `Motiv: ${label}` })) },
  ], [accounts, archivedAccounts, backtest, dashboardMode, userRole]);

  const act = (item: GlassSearchItem, layer: GlassSearchLayer) => {
    if (layer.value === 'pages') onNavigate(item.value);
    else if (layer.value === 'accounts') onPickAccount(item.value);
    else if (layer.value === 'modes') onMode(item.value as DashboardMode);
    else if (layer.value === 'theme') onTheme(item.value as 'dark' | 'light' | 'oled');
    onClose();
  };

  if (!shown) return null;
  return createPortal(
    <div className={`fixed inset-0 z-[900] flex items-start justify-center px-4 pt-[14vh] transition-opacity duration-200 ${open ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative w-full max-w-xl">
        <GlassSearch arrive label="Rychlé hledání" placeholder="Hledat stránku, účet, režim…" layers={layers} onAction={act} layersAfter={600}
          empty={<span className="text-sm opacity-60">Nic nenalezeno</span>} className="w-full" />
        <div className="mt-2 text-center text-[11px] text-white/60">Enter otevře · Esc zavře · ⌘K / Ctrl+K kdykoli</div>
      </div>
    </div>,
    document.body,
  );
}
