// Skleněný podklad pro existující prvky appky (header, menu, karty widgetů).
// Vloží se jako první potomek prvku s position:relative/absolute/fixed; kreslí sklo
// za jeho obsahem (-z-10 v izolovaném kontextu, viz .glass-ui v index.css).
// Jen zobrazení, nic neovládá.
import { GlassCard } from './glass-card';

export function GlassUnderlay({ className = 'rounded-lg', live = false, tint, blur }: { className?: string; live?: boolean; tint?: number; blur?: number }) {
  return (
    <GlassCard
      aria-hidden
      live={live}
      tint={tint}
      blur={blur}
      data-glass-underlay=""
      className={`pointer-events-none !absolute inset-0 -z-10 ${className}`}
    />
  );
}

export default GlassUnderlay;
