import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { MentorApi } from '../hooks/useMentor';
import type { MentorStep } from '../services/mentorJournal';
import { setChatEdge } from '../services/mentorLook';
import { toEmoji } from '../services/smileys';
import { AstraOrb } from './AstraOrb';
import { MentorPanel } from './MentorPanel';
import { TypedText } from './TypedText';

/** Co z deníku je připomínka. Karta u vstupu už v grafu svítí, u ní se kapka jen ozve. */
const callText = (step: MentorStep): string | null =>
  step.kind === 'astra' || step.kind === 'market' ? toEmoji(step.text) : step.kind === 'review' ? step.next : step.kind === 'note' ? '' : null;
/** Bublina zůstane tak dlouho, aby šla v klidu přečíst. */
const readMs = (text: string) => Math.min(20_000, 6_000 + text.length * 60);

/**
 * Astra jako kapka vpravo dole v grafu. Klik z ní rozbalí rozhovor, graf jinak zůstává přes celou šířku.
 * Zavřená se při připomínce rozvlní a zpráva vyskočí jako bublina.
 */
export function MentorDock({ mentor, dark, open, onOpen, prompt }: {
  mentor: MentorApi; dark: boolean; open: boolean; onOpen: (open: boolean) => void;
  /** Začalo okno a mentor čeká na přípravu. */
  prompt: { id: string; text: string } | null;
}) {
  const [used, setUsed] = useState(open);
  if (open && !used) setUsed(true);
  const chat = useRef<HTMLDivElement>(null), orb = useRef<HTMLButtonElement>(null);
  const [typing, setTyping] = useState(false);

  // Nepřečtené: co přibylo, zatímco byl rozhovor zavřený.
  const readTo = useRef(Date.now());
  const calls = mentor.steps.filter(step => step.at > readTo.current && callText(step) !== null);
  if (open) readTo.current = Date.now();
  const unread = open ? 0 : calls.length;
  const newest = open ? undefined : calls.reduce<MentorStep | undefined>((best, step) => (!best || step.at >= best.at ? step : best), undefined);
  const [bubble, setBubble] = useState<{ id: string; text: string } | null>(null);
  const [wave, setWave] = useState(0);
  const shown = useRef('');
  const call = useCallback((id: string, text: string) => {
    shown.current = '';
    setBubble(text ? { id, text } : null); setTyping(!!text); setWave(count => count + 1);
  }, []);
  useEffect(() => { if (newest) call(newest.id, callText(newest) ?? ''); }, [newest?.id, call]);
  useEffect(() => { if (prompt && !open) call(prompt.id, prompt.text); }, [prompt?.id, call]);
  useEffect(() => { if (open) { setBubble(null); setTyping(false); } }, [open]);
  useEffect(() => {
    if (!bubble) return;
    const timer = window.setTimeout(() => setBubble(null), readMs(bubble.text));
    return () => window.clearTimeout(timer);
  }, [bubble]);

  // Graf potřebuje vědět, odkud ho rozhovor zakrývá, aby uhnul poslední svíčkou.
  useLayoutEffect(() => {
    if (!open || !chat.current) { setChatEdge(null); return; }
    const box = chat.current, host = box.parentElement!;
    const tell = () => setChatEdge(Math.round(host.getBoundingClientRect().left - parseFloat(getComputedStyle(box).right) - box.offsetWidth));
    const watch = new ResizeObserver(tell);
    watch.observe(document.documentElement);
    tell();
    const settled = window.setTimeout(tell, 400);
    return () => { watch.disconnect(); window.clearTimeout(settled); setChatEdge(null); };
  }, [open]);

  useEffect(() => { if (open) chat.current?.querySelector<HTMLTextAreaElement>('[data-say]')?.focus({ preventScroll: true }); }, [open]);
  const close = () => { onOpen(false); orb.current?.blur(); (document.activeElement as HTMLElement | null)?.blur?.(); };
  const thinking = !!mentor.thinking && mentor.thinking !== 'market';
  const mood = typing || mentor.partial && !mentor.counting ? 'talk' : thinking ? 'think' : 'calm';
  return (
    <div className="mentor-ink mentor-dock" data-dark={dark || undefined} data-open={open || undefined}>
      <div ref={chat} className="mentor-window" inert={!open} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}>
        {used && <MentorPanel mentor={mentor} dark={dark} open={open} />}
      </div>
      {bubble && !open && <div key={bubble.id} className="mentor-bubble" role="status">
        <button type="button" className="mentor-bubble-text" onClick={() => onOpen(true)}><TypedText text={bubble.text} shown={shown} onDone={() => setTyping(false)} /></button>
        <button type="button" className="note-icon" aria-label="Zavřít zprávu" title="Zavřít" onClick={() => { setBubble(null); setTyping(false); }}><X className="size-3.5" /></button>
      </div>}
      <button ref={orb} type="button" className="mentor-orb" aria-expanded={open} aria-label={open ? 'Zavřít rozhovor s Astrou' : unread ? `Otevřít rozhovor s Astrou, nové zprávy: ${unread}` : 'Otevřít rozhovor s Astrou'} title={open ? 'Zavřít' : 'Astra'} onClick={() => (open ? close() : onOpen(true))}>
        {wave > 0 && !open && <span key={wave} className="mentor-rings"><i /><i /><i /></span>}
        <span key={`hop${open ? 0 : wave}`} className={wave > 0 && !open ? 'mentor-hop' : undefined}><AstraOrb size={56} dark={dark} mood={mood} /></span>
        {unread > 0 && <b className="mentor-unread">{unread > 9 ? '9+' : unread}</b>}
      </button>
    </div>
  );
}
