import { ReplayContents } from './ReplayFold';
import React, { useLayoutEffect, useRef } from 'react';
import { ChevronRight } from 'lucide-react';
import { GlassPopupAnchor, GlassPopupContext, GlassMenu, GlassMenuContent, GlassMenuGroup, GlassMenuLabel, GlassMenuTrigger } from './at-glass/glassUi';
import './replayGlassSurfaces.css';

export { ReplayPrism } from './ReplayPrism';
import { ReplayPrism } from './ReplayPrism';

// These full-width strips never move relative to the chart. Reuse the
// existing WebKit material so pointer moves do not read back the canvas.
// Interactive menus keep their own glass surfaces and spring animations.
export function ReplayStrip() {
  return <div aria-hidden="true" data-glass-host="" data-glass-skip="" className="replay-glass replay-strip-lens" />;
}

// Each drawing rail owns one expanded menu. A focus change alone is not
// sufficient to dismiss another non-modal menu (especially with a keyboard).
const DrawingMenus = React.createContext<{
  current: string | null;
  select: React.Dispatch<React.SetStateAction<string | null>>;
} | null>(null);

type DrawingGroupProps = {
  enabled: boolean;
  dark: boolean;
  selection?: string | null;
  children: React.ReactNode;
};

export function DrawingGlassGroup({ enabled, selection, children }: DrawingGroupProps) {
  const [current, select] = React.useState<string | null>(null);
  const menus = React.useMemo(() => ({ current, select }), [current]);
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
        <DrawingMenus.Provider value={menus}>{children}</DrawingMenus.Provider>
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

// The rail already draws its background. At rest the ten tool canvases
// are transparent, but the glass engine would still sample the chart for
// each one. Keep the same button and focus target throughout. Once a tool
// is used, retain its anchor for the entire menu animation and return.
function DrawingTrigger({ label, icon, active, disabled, open }:
  Pick<DrawingFlyoutProps, 'label' | 'icon' | 'active' | 'disabled'> & { open: boolean }) {
  const popup = React.useContext(GlassPopupContext);
  const [ready, setReady] = React.useState(false);
  const prepare = () => setReady(true);
  return (
    <GlassMenuTrigger asChild disabled={disabled} aria-label={label} title={label}>
      <button type="button" data-glass-host=""
        className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full select-none focus-visible:ring-2 focus-visible:ring-[#3291FF] disabled:cursor-not-allowed disabled:opacity-40 alphatrade-chart-tool replay-flyout-button ${active ? 'is-active' : ''}`}
        onPointerEnter={prepare} onPointerDownCapture={prepare} onFocus={prepare} onClickCapture={prepare}>
        {popup && (ready || open) && <GlassPopupAnchor popup={popup} />}
        <span className="inline-flex items-center gap-[inherit]">
          {icon}
          <ChevronRight className="replay-flyout-chevron" size={9} aria-hidden />
        </span>
      </button>
    </GlassMenuTrigger>
  );
}

// Keep the trigger and the menu mounted together for the entire return trip.
// Non-modal menus leave the other drawing tools available for a direct switch.
export function DrawingFlyout({ label, heading, icon, active, collapsed, disabled, quickAction, children }: DrawingFlyoutProps) {
  const id = React.useId();
  const menus = React.useContext(DrawingMenus);
  const open = menus?.current === id;
  const select = menus?.select;
  const setOpen = React.useCallback((next: boolean) => {
    // A previous surface may finish closing after its neighbour opens.
    select?.(current => next ? id : current === id ? null : current);
  }, [id, select]);
  useLayoutEffect(() => {
    if (open && (collapsed || disabled)) setOpen(false);
  }, [open, collapsed, disabled, setOpen]);
  return (
    <div className={`alphatrade-chart-tool-group replay-flyout ${quickAction ? 'replay-split' : ''}`}>
      <GlassMenu modal={false} tempo="quick" open={open} onOpenChange={setOpen}>
        <DrawingTrigger label={label} icon={icon} active={active} disabled={disabled} open={open} />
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
