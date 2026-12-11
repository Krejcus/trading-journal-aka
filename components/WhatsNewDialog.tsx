import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Sparkles, X, LayoutDashboard, History, BookOpen, CalendarDays, Command, Gauge } from 'lucide-react';
import { WHATS_NEW, WHATS_NEW_VERSION, markWhatsNewSeen } from '../lib/whatsNew';

const GROUP_ICON: Record<string, React.ReactNode> = {
  dashboard: <LayoutDashboard size={16} />,
  history: <History size={16} />,
  journal: <BookOpen size={16} />,
  calendar: <CalendarDays size={16} />,
  palette: <Command size={16} />,
  speed: <Gauge size={16} />,
};

/** „Co je nového“: desktop = modal uprostřed, mobil = bottom sheet. Otevírá se jen ručně (paleta ⌘K). */
const WhatsNewDialog: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const panelRef = useRef<HTMLDivElement>(null);
  // onClose z rodiče bývá inline funkce: přes ref, aby se efekt (fokus, posluchač) nespouštěl při každém renderu.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    markWhatsNewSeen();
    const previous = document.activeElement as HTMLElement | null;
    const id = requestAnimationFrame(() => panelRef.current?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); closeRef.current(); return; }
      if (e.key !== 'Tab' || !panelRef.current) return;
      const f = panelRef.current.querySelectorAll<HTMLElement>('button:not([disabled])');
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(id);
      document.removeEventListener('keydown', onKey);
      if (previous && document.contains(previous) && previous !== document.body) previous.focus?.();
    };
  }, [open]);

  if (!open) return null;
  const [y, m, d] = WHATS_NEW_VERSION.split('-').map(Number);
  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-end md:items-center justify-center bg-slate-950/50 backdrop-blur-[2px]" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="whats-new-title" tabIndex={-1} data-testid="whats-new"
        className="glass-panel bg-[var(--bg-card)] w-full md:max-w-[620px] max-h-[88vh] md:max-h-[82vh] flex flex-col rounded-t-[24px] md:rounded-[24px] outline-none text-[var(--text-primary)]">
        <div className="relative shrink-0 overflow-hidden flex items-start gap-3 px-5 pt-4 pb-3 border-b border-[var(--border-subtle)]">
          <div aria-hidden className="absolute -right-10 -top-12 h-36 w-36 rounded-full bg-violet-500/20 blur-3xl pointer-events-none" />
          <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-violet-500/20 text-violet-700 dark:text-violet-300"><Sparkles size={18} /></span>
          <div className="flex-1 min-w-0">
            <h2 id="whats-new-title" className="text-[15px] font-bold">Co je nového</h2>
            <p className="text-[12px] leading-snug text-[var(--text-secondary)]">Vydání {d}. {m}. {y} · co přibylo a kde to najdeš</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Zavřít" className="relative grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-slate-500/10"><X size={16} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-3 space-y-4">
          {WHATS_NEW.map(g => (
            <section key={g.id} aria-labelledby={`whats-new-${g.id}`}>
              <div className="flex items-center gap-2 mb-1.5">
                <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-violet-500/15 text-violet-700 dark:text-violet-300">{GROUP_ICON[g.id] ?? <Sparkles size={16} />}</span>
                <div className="min-w-0">
                  <h3 id={`whats-new-${g.id}`} className="text-[13px] font-bold leading-tight">{g.title}</h3>
                  <div className="text-[11px] text-[var(--text-secondary)] leading-tight">{g.where}</div>
                </div>
              </div>
              <ul className="ml-9 space-y-1">
                {g.items.map(it => (
                  <li key={it.title} className="text-[12.5px] leading-snug">
                    <span className="font-semibold">{it.title}</span>
                    <span className="text-[var(--text-secondary)]"> — {it.text}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="shrink-0 flex items-center justify-between gap-2 px-5 py-3 border-t border-[var(--border-subtle)] pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <span className="text-[11px] text-[var(--text-secondary)]">Znovu otevřeš přes ⌘K → „Co je nového“.</span>
          <button type="button" onClick={onClose} className="rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-[12px] font-bold px-4 py-2 shadow-lg shadow-violet-500/20">Rozumím</button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default WhatsNewDialog;
