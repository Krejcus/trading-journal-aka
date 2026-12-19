import { ReplayContents } from './ReplayFold';
import React, { useLayoutEffect, useRef } from 'react';
import { ChevronRight } from 'lucide-react';
import { GlassLayer, GlassMenu, GlassMenuContent, GlassMenuGroup, GlassMenuLabel, GlassMenuTrigger } from './at-glass/glassUi';
import './replayGlassSurfaces.css';
import './replayLook.css';

export { ReplayPrism } from './ReplayPrism';
import { ReplayPrism } from './ReplayPrism';

// The fixed top and bottom strips retain their existing glass material.
const webkit = typeof CSS !== 'undefined' && CSS.supports('-webkit-touch-callout', 'none');

// Keep the lens behind the controls. A menu can extend beyond the bar and
// retains its original anchor, stacking context and keyboard behaviour.
export function ReplayStrip({ dark, height }: { dark: boolean; height: number }) {
  return (
    <div aria-hidden="true" data-glass-host="" data-glass-skip="" className="replay-glass replay-strip-lens">
      {!webkit && <GlassLayer key={dark ? 'dark' : 'light'} material="clear" tint={0.6} blur={0}
        swell={false} pull={false} restHeight={height}
        optics={{ tintColor: dark ? '#000000' : '#ffffff', shadowOffset: 1, shadowSoftness: 1 }} />}
    </div>
  );
}

type DrawingGroupProps = {
  enabled: boolean;
  dark: boolean;
  selection?: string | null;
  children: React.ReactNode;
};

export function DrawingGlassGroup({ enabled, selection, children }: DrawingGroupProps) {
  const panel = useRef<HTMLDivElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const root = panel.current;
    const lens = marker.current;
    if (!root || !lens) return;
    const position = () => {
      const current = root.querySelector<HTMLElement>('.alphatrade-chart-tool-group:has(> .is-active)');
      lens.hidden = !current;
      if (current) lens.style.transform = `translateY(${current.offsetTop}px)`;
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(root);
    return () => observer.disconnect();
  }, [enabled, selection]);
  if (!enabled) return <>{children}</>;
  return (
    <div data-glass-host="" className="replay-glass replay-drawing-lens">
      <ReplayPrism />
      <div ref={panel} className="replay-drawing-items">
        <span ref={marker} className="replay-marker" aria-hidden="true" />
        {children}
      </div>
    </div>
  );
}

type DrawingFlyoutProps = {
  label: string;
  heading: string;
  icon: React.ReactNode;
  active?: boolean;
  disabled?: boolean;
  collapsed: boolean;
  quickAction?: React.ReactNode;
  children: React.ReactNode | ((dismiss: () => void) => React.ReactNode);
};

// Keep the trigger and the menu mounted together for the entire return trip.
// Non-modal menus leave the other drawing tools available for a direct switch.
export function DrawingFlyout({ label, heading, icon, active, collapsed, disabled, quickAction, children }: DrawingFlyoutProps) {
  const [open, setOpen] = React.useState(false);
  useLayoutEffect(() => {
    if (collapsed || disabled) setOpen(false);
  }, [collapsed, disabled]);
  return (
    <div className={`alphatrade-chart-tool-group replay-flyout ${quickAction ? 'replay-split' : ''}`}>
      <GlassMenu modal={false} tempo="default" open={open} onOpenChange={setOpen}>
        <GlassMenuTrigger className={`alphatrade-chart-tool replay-flyout-button ${active ? 'is-active' : ''}`}
          aria-label={label} title={label} disabled={disabled}>
          {icon}
          <ChevronRight className="replay-flyout-chevron" size={9} strokeWidth={2} aria-hidden />
        </GlassMenuTrigger>
        <GlassMenuContent side="right" align="start" sideOffset={14} data-chart-overlay-menu=""
          aria-label={heading} className="replay-options replay-drawing-menu !z-[805]">
          <GlassMenuGroup>
            <GlassMenuLabel className="!px-3 !text-xs">{heading}</GlassMenuLabel>
            {typeof children === 'function' ? children(() => setOpen(false)) : children}
          </GlassMenuGroup>
          <ReplayContents />
        </GlassMenuContent>
      </GlassMenu>
      {quickAction}
    </div>
  );
}
