// Skleněný podklad pro existující prvky appky (header, menu, karty widgetů).
// Vloží se jako první potomek prvku s position:relative/absolute/fixed; kreslí sklo
// za jeho obsahem (-z-10 v izolovaném kontextu, viz .glass-ui v index.css).
// Jen zobrazení, nic neovládá.
import { GlassCard } from './glass-card';
import type { GlassOptics } from './glass-layer';

// Výraznější „tekuté“ sklo než výchozí karta knihovny: méně zakalené, lom a světlo
// na okraji, barevný rozklad a odlesk. Na tmavém pozadí appky by výchozí karta
// vypadala skoro stejně jako dosavadní matné karty.
const LIQUID: GlassOptics = {
  bendMode: 'radial',
  refraction: 1.8,
  bendDepth: 1.1,
  bendCurve: 5,
  dispersion: 0.14,
  saturation: 1.7,
  light: 1,
  rim: 1.3,
  fresnel: 1,
  reflection: 1,
  caustic: 0.6,
  mirror: 1,
  cursorLight: true,
  borderAlpha: 0.35,
  borderColor: '#ffffff',
  shadow: 0,
  dark: { tint: 0.28, borderAlpha: 0.5 },
};

export function GlassUnderlay({ className = 'rounded-lg', live = false, tint, blur, liquid = false }: { className?: string; live?: boolean; tint?: number; blur?: number; liquid?: boolean }) {
  return (
    <GlassCard
      aria-hidden
      live={live}
      tint={tint ?? (liquid ? 0.45 : undefined)}
      blur={blur ?? (liquid ? 5 : undefined)}
      optics={liquid ? LIQUID : undefined}
      data-glass-underlay=""
      className={`pointer-events-none !absolute inset-0 -z-10 ${className}`}
    />
  );
}

export default GlassUnderlay;
