import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Search, CornerDownLeft, FileText, Zap, LayoutDashboard } from 'lucide-react';
import type { Trade } from '../types';
import { rankCommands, tradeCommands, type PaletteCommand } from '../lib/commandPalette';

export interface PalettePage { id: string; label: string; keywords?: string }
export interface PaletteAction { id: string; label: string; keywords?: string; shortcut?: string; run: () => void }

/** Je to zkratka palety? ⌘K na Macu, Ctrl+K jinde. */
export const isPaletteShortcut = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k';

const GROUP_ICON: Record<PaletteCommand['group'], React.ReactNode> = {
  'Stránky': <LayoutDashboard size={15} />,
  'Akce': <Zap size={15} />,
  'Obchody': <FileText size={15} />,
};

const CommandPalette: React.FC<{
  open: boolean;
  onClose: () => void;
  pages: PalettePage[];
  actions: PaletteAction[];
  trades: Trade[];
  onNavigate: (page: string) => void;
  onOpenTrade: (trade: Trade) => void;
}> = ({ open, onClose, pages, actions, trades, onNavigate, onOpenTrade }) => {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const tradeById = useMemo(() => new Map(trades.map(t => [String(t.id), t])), [trades]);
  const commands = useMemo<Array<PaletteCommand & { run: () => void }>>(() => [
    ...pages.map(p => ({ id: `page:${p.id}`, group: 'Stránky' as const, title: p.label, keywords: p.keywords, run: () => onNavigate(p.id) })),
    ...actions.map(a => ({ id: `action:${a.id}`, group: 'Akce' as const, title: a.label, keywords: a.keywords, shortcut: a.shortcut, run: a.run })),
    ...tradeCommands(trades).map(c => ({ ...c, run: () => { const t = tradeById.get(String(c.tradeId)); if (t) onOpenTrade(t); } })),
  ], [pages, actions, trades, tradeById, onNavigate, onOpenTrade]);

  const results = useMemo(() => rankCommands(commands, query, 60), [commands, query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);
  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const run = (index: number) => {
    const command = results[index];
    if (!command) return;
    onClose();
    command.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(results.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(0, i - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(active); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };

  let lastGroup: string | null = null;
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[9999] flex items-start justify-center pt-[12vh] px-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}>
          <div className="absolute inset-0 bg-black/55 backdrop-blur-sm" onClick={onClose} />
          <motion.div role="dialog" aria-label="Paleta příkazů" onKeyDown={onKeyDown}
            initial={{ y: -12, scale: 0.98, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} exit={{ y: -8, scale: 0.98, opacity: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className="relative w-full max-w-xl rounded-3xl border border-white/10 bg-[#0b1018]/95 shadow-[0_30px_80px_rgba(0,0,0,0.6)] overflow-hidden text-slate-200">
            <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/[0.06]">
              <Search size={17} className="text-slate-500 shrink-0" />
              <input ref={inputRef} value={query} onChange={e => setQuery(e.target.value)} placeholder="Hledej stránku, akci nebo obchod (MNQ, FVG, 3. 12.)…"
                className="flex-1 bg-transparent outline-none text-[14px] placeholder:text-slate-500" aria-label="Hledat" />
              <kbd className="text-[10px] font-bold text-slate-500 border border-white/10 rounded-md px-1.5 py-0.5">ESC</kbd>
            </div>
            <div ref={listRef} className="max-h-[52vh] overflow-y-auto py-2">
              {!results.length && <div className="px-5 py-8 text-center text-[13px] text-slate-500">Nic nenalezeno.</div>}
              {results.map((c, index) => {
                const header = c.group !== lastGroup ? c.group : null;
                lastGroup = c.group;
                return (
                  <React.Fragment key={c.id}>
                    {header && <div className="px-5 pt-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">{header}</div>}
                    <button data-index={index} onMouseMove={() => setActive(index)} onClick={() => run(index)}
                      className={`w-[calc(100%-16px)] mx-2 flex items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors ${index === active ? 'bg-white/[0.07]' : ''}`}>
                      <span className={`grid h-7 w-7 place-items-center rounded-lg shrink-0 ${index === active ? 'bg-violet-500/20 text-violet-300' : 'bg-white/[0.04] text-slate-400'}`}>{GROUP_ICON[c.group]}</span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[13px] font-semibold truncate">{c.title}</span>
                        {c.subtitle && <span className="block text-[11px] text-slate-500 truncate">{c.subtitle}</span>}
                      </span>
                      {c.shortcut && <kbd className="text-[10px] font-bold text-slate-500 border border-white/10 rounded-md px-1.5 py-0.5">{c.shortcut}</kbd>}
                      {index === active && <CornerDownLeft size={13} className="text-slate-500" />}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
            <div className="flex items-center gap-4 px-4 py-2 border-t border-white/[0.06] text-[10.5px] text-slate-500">
              <span><kbd className="font-bold">↑↓</kbd> výběr</span><span><kbd className="font-bold">↵</kbd> otevřít</span><span className="ml-auto"><kbd className="font-bold">⌘K</kbd> kdykoli</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default CommandPalette;
