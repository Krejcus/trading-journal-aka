import { ReplayPrism } from '../ReplayPrism';
import { ReplayContents } from '../ReplayFold';
import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, ChartCandlestick, Ellipsis, MessageCircle, NotepadText, PencilRuler, ScanLine } from 'lucide-react';
import {
  GlassPopoverRoot,
  GlassPopoverContent,
  GlassPopoverTrigger,
  GlassPopupContext,
  OVER_EDGE,
  useGlassPopup,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
  GlassDropdownMenu,
  GlassDropdownMenuTrigger,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassMenu,
  GlassMenuTrigger,
  GlassMenuContent,
  GlassMenuItem,
} from './glassUi';

export type MentorMotion = 'icon' | 'bar';
type Props = {
  open: boolean;
  toggle: (value: boolean) => void;
  choose: (value: string) => void;
  planLabel: string;
  motion: MentorMotion;
  icon: React.ReactNode;
  children: React.ReactNode;
  inCall: boolean;
  drawings?: ()=>void;
};

function Launcher({
  motion,
  drawings,
  icon,
  planLabel,
  choose,
}: Pick<Props, 'motion' | 'icon' | 'planLabel' | 'choose' | 'drawings'>) {
  const [menu, setMenu] = useState(false);
  const pending = useRef<string | null>(null);
  // The glass engine releases the menu when its spring has settled back in the button.
  // Wait for that event, including quick tempo, reduced motion and a reversed close.
  const change = (next: boolean) => {
    if (next) pending.current = null;
    setMenu(next);
  };
  const complete = (expanded: boolean) => {
    const selection = pending.current;
    if (expanded || !selection) return;
    pending.current = null;
    if(selection==='astra'&&drawings) drawings(); else choose(selection);
  };
  const select = (id: string) => {
    pending.current = id;
    setMenu(false);
  };
  const items = [
    { value: 'chat', label: 'Chat s Mentorem', icon: <MessageCircle /> },
    ...(drawings?[{value:'astra',label:'Kresby Astry',icon:<PencilRuler/>}]:[]),
    { value: 'study', label: 'Rozbor vstupu', icon: <ScanLine /> },
    { value: 'playbook', label: 'Playbook', icon: <BookOpen /> },
    { value: 'plan', label: planLabel, icon: <NotepadText /> },
    { value: 'draw', label: 'Moje kresby', icon: <PencilRuler /> },
    { value: 'data', label: 'Svíčky', icon: <ChartCandlestick /> },
  ];
  if (motion === 'bar')
    return (
      <GlassDropdownMenu modal={false} open={menu} onOpenChange={change} onOpenChangeComplete={complete}>
        <GlassButtonGroup size="lg">
          <GlassButtonGroupItem onClick={() => change(!menu)}>{icon} AI Mentor</GlassButtonGroupItem>
          <GlassButtonGroupSeparator />
          <GlassDropdownMenuTrigger asChild>
            <GlassButtonGroupItem aria-label="Otevřít mentora" className="w-12 !px-0">
              <Ellipsis />
            </GlassButtonGroupItem>
          </GlassDropdownMenuTrigger>
        </GlassButtonGroup>
        <GlassDropdownMenuContent side="top" align="end" className="!z-[600] !w-64">
          {items.map((item) => (
            <GlassDropdownMenuItem key={item.value} onSelect={() => select(item.value)}>
              {item.icon}
              {item.label}
            </GlassDropdownMenuItem>
          ))}
        </GlassDropdownMenuContent>
      </GlassDropdownMenu>
    );
  // Grow one continuous surface over the circular button. The bottom-right edges coincide.
  return (
    <GlassMenu modal={false} open={menu} onOpenChange={change} onOpenChangeComplete={complete}>
      <GlassMenuTrigger className="!w-12 !px-0" aria-label="Otevřít mentora">
        {icon}<ReplayPrism />
      </GlassMenuTrigger>
      <GlassMenuContent side="top" align="end" sideOffset={0} className={OVER_EDGE + ' !z-[600] !w-48'}>
        {items.map((item) => (
          <GlassMenuItem
            key={item.value}
            className="!h-12 !px-3 !text-sm"
            onSelect={() => select(item.value)}
          >
            {item.icon}
            {item.label}
          </GlassMenuItem>
        ))}
        <ReplayContents />
      </GlassMenuContent>
    </GlassMenu>
  );
}

function Panel({
  open,
  toggle,
  icon,
  children,
  collapsed,
}: Pick<Props, 'open' | 'toggle' | 'icon' | 'children'> & { collapsed: () => void }) {
  const popup = useGlassPopup({ opening: 'grow' });
  const [ready, setReady] = useState(false);
  // Give the icon one painted frame between the two native glass transitions.
  useEffect(() => {
    let id = requestAnimationFrame(() => {
      id = requestAnimationFrame(() => setReady(true));
    });
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <GlassPopoverRoot
      open={ready && open}
      onOpenChange={toggle}
      onOpenChangeComplete={(value) => {
        if (!value && !open) collapsed();
      }}
    >
      <GlassPopupContext.Provider value={popup}>
        <GlassPopoverTrigger aria-label="Otevřít mentora" className="!w-12 !px-0">
          {icon}<ReplayPrism />
        </GlassPopoverTrigger>
        <GlassPopoverContent
          aria-label="Mentor"
          className="rm-glass !w-[min(374px,calc(100vw-24px))] !p-0 !z-[550]"
          side="top"
          align="end"
          over="edge"
        >
          <div className="rm-stage">{children}</div>
          <ReplayContents />
        </GlassPopoverContent>
      </GlassPopupContext.Provider>
    </GlassPopoverRoot>
  );
}

export function MentorPopover({ open, toggle, motion, icon, planLabel, choose, inCall, drawings, children }: Props) {
  const [present, setPresent] = useState(open);
  useEffect(() => {
    if (open) setPresent(true);
  }, [open]);
  if (!open && !present && !inCall) {
    return (
      <Launcher
        drawings={drawings}
        icon={icon}
        motion={motion}
        planLabel={planLabel}
        choose={(id) => {
          choose(id);
          toggle(true);
        }}
      />
    );
  }
  // Keep the anchor until the closing animation finishes. During a call it opens chat directly.
  return (
    <Panel open={open} toggle={toggle} icon={icon} collapsed={() => setPresent(false)}>
      {children}
    </Panel>
  );
}
