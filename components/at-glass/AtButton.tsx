// Ikonové tlačítko, které ve skleněném vzhledu (B2) je GlassButton z Liquid Glass UI přesně podle návodu
// (size="sm" = 32px řádek, ikona přes `icon`, samotná ikona `w-8 !px-0`, rohy `rounded-lg` (8 px) jako karty widgetů, nepoužitelné = `disabled`).
// Mimo skleněný vzhled se vykreslí původní <button> se stejnou třídou a chováním.
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { GlassButton } from '../liquid-glass/glass-button';
import { useGlassActive } from './glassMode';

export default function AtButton({ children, className = '', disabled, onClick, title, 'aria-label': ariaLabel, 'aria-pressed': ariaPressed, type = 'button' }: {
  /** Ikona tlačítka. */
  children: ReactNode; className?: string;
} & Pick<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled' | 'onClick' | 'title' | 'aria-label' | 'aria-pressed' | 'type'>) {
  const glass = useGlassActive();
  if (!glass) return <button type={type} disabled={disabled} onClick={onClick} title={title} aria-label={ariaLabel} aria-pressed={ariaPressed} className={className}>{children}</button>;
  return <GlassButton size="sm" icon={children} className="w-8 rounded-lg !px-0" disabled={disabled} onClick={onClick as never} title={title} aria-label={ariaLabel} aria-pressed={ariaPressed} />;
}
