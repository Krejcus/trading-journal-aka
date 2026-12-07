import React, { useEffect, useRef, useState } from 'react';
import { Check, Moon, Sun, Zap } from 'lucide-react';
import type { AppTheme } from '../lib/themeSync';
import { getCurrentAppTheme, requestAppTheme, subscribeCurrentAppTheme } from '../services/appThemeSync';

const OPTIONS: readonly { id: AppTheme; title: string }[] = [
  { id: 'dark', title: 'Tmavý' },
  { id: 'light', title: 'Světlý' },
  { id: 'oled', title: 'OLED' },
];

/** Přepínač motivu v horní liště grafu: mění motiv celé appky na všech zařízeních. */
const LiveThemeToggle: React.FC<{ isDark: boolean }> = ({ isDark }) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<AppTheme>(getCurrentAppTheme);
  useEffect(() => {
    setTheme(getCurrentAppTheme());
    return subscribeCurrentAppTheme(setTheme);
  }, []);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', escape);
    };
  }, [open]);

  const Icon = theme === 'light' ? Sun : theme === 'oled' ? Zap : Moon;
  const title = `Motiv appky: ${OPTIONS.find(option => option.id === theme)?.title ?? 'Tmavý'}`;
  return <div ref={rootRef} className="relative z-[80] shrink-0">
    <button
      type="button"
      onClick={() => setOpen(value => !value)}
      title={title}
      aria-label={title}
      aria-haspopup="menu"
      aria-expanded={open}
      className={`relative grid h-8 w-8 place-items-center rounded-md ${isDark ? 'text-slate-300 hover:bg-white/5 hover:text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'}`}
    >
      <Icon size={15} />
    </button>
    {open && <div
      role="menu"
      aria-label="Motiv appky"
      className={`absolute right-0 top-9 w-[200px] overflow-hidden rounded-xl border py-1 shadow-2xl ${isDark ? 'bg-[#111821] border-white/10' : 'bg-white border-slate-200'}`}
    >
      <div className={`px-3 pb-1 pt-1.5 text-[9px] font-black uppercase tracking-wider ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>Motiv appky</div>
      {OPTIONS.map(option => <button
        key={option.id}
        type="button"
        role="menuitemradio"
        aria-checked={theme === option.id}
        onClick={() => { requestAppTheme(option.id); setOpen(false); }}
        className={`flex w-full items-center justify-between px-3 py-2 text-left text-[11px] font-bold ${isDark ? 'text-slate-200 hover:bg-white/5' : 'text-slate-700 hover:bg-slate-50'}`}
      >
        {option.title}
        {theme === option.id && <Check size={13} className="text-blue-500" />}
      </button>)}
      <div className={`border-t px-3 py-2 text-[9.5px] font-semibold leading-snug ${isDark ? 'border-white/10 text-slate-500' : 'border-slate-100 text-slate-400'}`}>
        Platí pro celou appku na všech zařízeních.
      </div>
    </div>}
  </div>;
};

export default LiveThemeToggle;
