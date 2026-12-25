import { RotateCcw } from 'lucide-react';

/** Návrat natočeného 3D pohledu dopředu; ukazuje se, jen když je natočený. */
export default function ViewReset({ onReset, className = 'right-3 top-2' }: { onReset: () => void; className?: string }) {
  return (
    <button
      type="button" aria-label="Vrátit pohled dopředu" title="Vrátit pohled dopředu" onClick={onReset}
      onPointerDown={event => event.stopPropagation()} onPointerUp={event => event.stopPropagation()}
      className={`absolute ${className} z-10 w-8 h-8 grid place-items-center rounded-lg border bg-[var(--bg-page)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors`}
    ><RotateCcw size={14} /></button>
  );
}
