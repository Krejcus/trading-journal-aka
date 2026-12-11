import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Search, CornerDownLeft, FileText, Zap, LayoutDashboard } from 'lucide-react';
import type { Trade } from '../types';
import { rankCommands, tradeCommands, type PaletteCommand } from '../lib/commandPalette';

export interface PalettePage { id: string; label: string; keywords?: string }
export interface PaletteAction { id: string; label: string; keywords?: string; shortcut?: string; badge?: string; run: () => void }

/** Je to zkratka palety? ⌘K na Macu, Ctrl+K jinde. */
export const isPaletteShortcut = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k';

/** Psaní do pole (poznámka, formulář) zkratku nepřebírá — kromě vlastního pole palety. */
export const isEditableTarget = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  if (!el || el.closest?.('[data-command-palette]')) return false;
  return el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
};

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

  // Počítá se jen při otevřené paletě (zavřená nic neřadí ani nekopíruje).
  const commands = useMemo<Array<PaletteCommand & { run: () => void; badge?: string }>>(() => {
    if (!open) return [];
    const tradeById = new Map(trades.map(t => [String(t.id), t]));
    return [
      ...pages.map(p => ({ id: `page:${p.id}`, group: 'Stránky' as const, title: p.label, keywords: p.keywords, run: () => onNavigate(p.id) })),
      ...actions.map(a => ({ id: `action:${a.id}`, group: 'Akce' as const, title: a.label, keywords: a.keywords, shortcut: a.shortcut, badge: a.badge, run: a.run })),
      ...tradeCommands(trades).map(c => ({ ...c, run: () => { const t = tradeById.get(String(c.tradeId)); if (t) onOpenTrade(t); } })),
    ];
  }, [open, pages, actions, trades, onNavigate, onOpenTrade]);

  const results = useMemo(() => rankCommands(commands, query, 60), [commands, query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    const previous = document.activeElement as HTMLElement | null;
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      cancelAnimationFrame(id);
      // Po zavření vrať fokus tam, kde byl (pokud prvek pořád existuje) — ale jen když ho mezitím
      // nepřevzalo nic jiného: akce z palety mohla otevřít jiný dialog nebo přesunout fokus.
      if (previous && document.contains(previous)) requestAnimationFrame(() => {
        if (!document.contains(previous)) return;
        const now = document.activeElement as HTMLElement | null;
        const focusFree = !now || now === document.body || !!now.closest?.('[data-command-palette]');
        const otherDialog = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"]'))
          .some(el => !el.closest('[data-command-palette]') && el.getClientRects().length > 0);
        if (focusFree && !otherDialog) previous.focus?.();
      });
    };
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
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.max(0, Math.min(results.length - 1, i + 1))); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(0, i - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(active); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
    else if (e.key === 'Tab') { e.preventDefault(); inputRef.current?.focus(); } // focus trap: fokus zůstává v poli, výběr šipkami
  };

  let lastGroup: string | null = null;
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[9999] flex items-start justify-center pt-[12vh] px-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}>
          <div className="absolute inset-0 bg-black/55 backdrop-blur-sm" onClick={onClose} aria-hidden />
          <motion.div role="dialog" aria-modal="true" aria-label="Paleta příkazů" data-command-palette onKeyDown={onKeyDown}
            initial={{ y: -12, scale: 0.98, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} exit={{ y: -8, scale: 0.98, opacity: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className="relative w-full max-w-xl rounded-3xl border border-[var(--border-subtle)] shadow-[0_30px_80px_rgba(0,0,0,0.45)] overflow-hidden text-[var(--text-primary)] backdrop-blur-xl"
            style={{ background: 'color-mix(in srgb, var(--bg-page, #0b1018) 94%, transparent)' }}>
            <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[var(--border-subtle)]">
              <Search size={17} aria-hidden className="text-[var(--text-secondary)] shrink-0" />
              <input ref={inputRef} value={query} onChange={e => setQuery(e.target.value)} placeholder="Hledej stránku, akci nebo obchod (MNQ, FVG, 3. 12.)…"
                className="flex-1 bg-transparent outline-none text-[14px] placeholder:text-[var(--text-secondary)]" aria-label="Hledat"
                role="combobox" aria-expanded={results.length > 0} aria-controls="command-palette-list" aria-autocomplete="list"
                aria-activedescendant={results[active] ? `command-palette-opt-${active}` : undefined} />
              <kbd className="text-[10px] font-bold text-[var(--text-secondary)] border border-[var(--border-subtle)] rounded-md px-1.5 py-0.5" aria-hidden>ESC</kbd>
            </div>
            <div ref={listRef} id="command-palette-list" role="listbox" aria-label="Výsledky" className="max-h-[52vh] overflow-y-auto py-2">
              {!results.length && <div className="px-5 py-8 text-center text-[13px] text-[var(--text-secondary)]">Nic nenalezeno.</div>}
              {results.map((c, index) => {
                const header = c.group !== lastGroup ? c.group : null;
                lastGroup = c.group;
                return (
                  <React.Fragment key={c.id}>
                    {header && <div role="presentation" className="px-5 pt-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">{header}</div>}
                    <button type="button" id={`command-palette-opt-${index}`} role="option" aria-selected={index === active} tabIndex={-1}
                      data-index={index} onMouseMove={() => setActive(index)} onClick={() => run(index)}
                      className={`w-[calc(100%-16px)] mx-2 flex items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors ${index === active ? 'bg-slate-500/15 ring-1 ring-inset ring-violet-500/50' : ''}`}>
                      <span aria-hidden className={`grid h-7 w-7 place-items-center rounded-lg shrink-0 ${index === active ? 'bg-violet-500/20 text-violet-500' : 'bg-slate-500/10 text-[var(--text-secondary)]'}`}>{GROUP_ICON[c.group]}</span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[13px] font-semibold truncate">{c.title}</span>
                        {c.subtitle && <span className="block text-[11px] text-[var(--text-secondary)] truncate">{c.subtitle}</span>}
                      </span>
                      {c.badge && <span className="text-[10px] font-bold uppercase tracking-wide rounded-full px-2 py-0.5 bg-violet-500/15 text-violet-700 dark:text-violet-300">{c.badge}</span>}
                      {c.shortcut && <kbd className="text-[10px] font-bold text-[var(--text-secondary)] border border-[var(--border-subtle)] rounded-md px-1.5 py-0.5">{c.shortcut}</kbd>}
                      {index === active && <CornerDownLeft size={13} aria-hidden className="text-[var(--text-secondary)]" />}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
            <div aria-hidden className="flex items-center gap-4 px-4 py-2 border-t border-[var(--border-subtle)] text-[10.5px] text-[var(--text-secondary)]">
              <span><kbd className="font-bold">↑↓</kbd> výběr</span><span><kbd className="font-bold">↵</kbd> otevřít</span><span className="ml-auto"><kbd className="font-bold">⌘K</kbd> kdykoli</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default CommandPalette;
