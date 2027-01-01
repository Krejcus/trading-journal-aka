import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import type { MentorApi } from '../hooks/useMentor';
import { inChat, type MentorStep } from '../services/mentorJournal';
import { setChatEdge, readCallSpot, setMentorCall, useCallSpot, type CallSpot, useMentorDrawing } from '../services/mentorLook';
import { RECALL_OTHER } from '../services/mentorTalk';
import { poseOf, type MentorPose } from '../services/mentorPose';
import { toEmoji } from '../services/smileys';
import { CALL_W } from './MentorInk';
import { MentorFace } from './MentorFace';
import { checkLine } from '../services/mentorCheck';
import { MentorPanel } from './MentorPanel';
import { MentorSheet, dragBy, type SheetDrag } from './MentorSheet';
import { QuickReplies } from './MentorNote';
import { AskCase, MinePrep } from './MentorLearn';
import { MentorOrder } from './MentorOrder';
import { TypedText } from './TypedText';

/** Co z deníku je připomínka. */
const callText = (step: MentorStep): string | null =>
  step.kind === 'astra' || step.kind === 'market' ? toEmoji(step.text) : step.kind === 'review' ? step.next : step.kind === 'note' ? `${step.note.title}. ${step.note.question}` : null;
/** Bublina zůstane tak dlouho, aby šla v klidu přečíst. */
const readMs = (text: string) => Math.min(20_000, 6_000 + text.length * 60);

/**
 * Mentor sedí vpravo dole v grafu. Klik na něj rozbalí rozhovor, graf jinak zůstává přes celou šířku.
 * Výraz a gesto má podle toho, co zrovna dělá a píše. Při zavřeném rozhovoru se zpráva odlije vedle něj,
 * a když mluví o místě v grafu, vyletí k němu jiskra a zpráva se ukáže tam.
 */
export function MentorDock({ mentor, dark, open, onOpen, prompt, sheet = false, busy = false }: {
  mentor: MentorApi; dark: boolean; open: boolean; onOpen: (open: boolean) => void;
  /** Začalo okno a mentor čeká na přípravu. */
  prompt: { id: string; text: string } | null;
  /** Telefon: rozhovor leží dole a jde za prstem. */
  sheet?: boolean;
  /** Přes graf je otevřená Objednávka, kontrola vstupu je v ní. */
  busy?: boolean;
}) {
  const drag = useRef<SheetDrag>(null);
  const [used, setUsed] = useState(open);
  if (open && !used) setUsed(true);
  const chat = useRef<HTMLDivElement>(null), orb = useRef<HTMLButtonElement>(null);
  const [typing, setTyping] = useState(false);

  // Nepřečtené: co přibylo, zatímco byl rozhovor zavřený.
  const readTo = useRef(Date.now()), born = useRef(Date.now());
  const calls = mentor.steps.filter(step => step.at > readTo.current && inChat(step) && callText(step) !== null && !(step.kind === 'note' && (mentor.verdictOf(step.note) || (mentor.linked && step.note.orderId))));
  if (open) readTo.current = Date.now();
  const unread = open ? 0 : calls.length;
  const newest = open ? undefined : calls.reduce<MentorStep | undefined>((best, step) => (!best || step.at >= best.at ? step : best), undefined);
  const [bubble, setBubble] = useState<{ id: string; text: string; /** Patří k místu v grafu. Když z něj místo odjede, zpráva zmizí a zůstane nepřečtená. */ pinned: boolean } | null>(null);
  const [wave, setWave] = useState(0);
  const shown = useRef('');
  /** Filip v bublině píše důvod. Nová zpráva počká nepřečtená. */
  const [writing, setWriting] = useState(false), held = useRef(false);
  held.current = writing;
  const call = useCallback((id: string, text: string) => {
    shown.current = '';
    setBubble(text ? { id, text, pinned: readCallSpot()?.id === id } : null); setTyping(!!text); setWave(count => count + 1);
  }, []);
  useEffect(() => {
    if (!newest || held.current) return;
    const text = callText(newest) ?? '', marks = 'story' in newest ? newest.story?.marks : undefined;
    if (!text || !marks?.length) { setMentorCall(null); call(newest.id, text); return; }
    // Graf napřed najde místo, teprve potom se ví, kde se zpráva ukáže.
    setMentorCall({ id: newest.id, marks });
    const timer = window.setTimeout(() => call(newest.id, text), 120);
    return () => window.clearTimeout(timer);
  }, [newest?.id, call]);
  useEffect(() => { if (prompt && !open) { setMentorCall(null); call(prompt.id, prompt.text); } }, [prompt?.id, call]);
  useEffect(() => { if (!bubble) setMentorCall(null); }, [bubble]);
  useEffect(() => () => setMentorCall(null), []);
  const spot = useCallSpot(), place = bubble?.pinned && spot?.id === bubble.id ? spot : null;
  useEffect(() => { if (open) { setBubble(null); setTyping(false); } }, [open]);
  // Otázka má v bublině i připravené odpovědi, na ně se nemusí rozhovor otevírat.
  const asked = mentor.steps.find(step => step.id === bubble?.id), question = asked?.kind === 'note' ? asked.note : null, asks = asked?.kind === 'astra' && asked.ask && mentor.caseOf(asked.ask)?.take === undefined ? asked.ask : null, mine = asked?.kind === 'astra' && asked.mine ? asked.mine : null, order = asked && 'order' in asked && !mentor.refused(asked.id) ? asked.order : undefined;
  useEffect(() => {
    if (!bubble || writing) return;
    const timer = window.setTimeout(() => setBubble(null), readMs(bubble.text) + (question || order || asks || mine ? 15_000 : 0));
    return () => window.clearTimeout(timer);
  }, [bubble, writing]);

  // Graf potřebuje vědět, odkud ho rozhovor zakrývá, aby uhnul poslední svíčkou.
  useLayoutEffect(() => {
    if (!open || !chat.current) { setChatEdge(null); return; }
    const box = chat.current, host = box.parentElement!;
    const tell = () => setChatEdge(Math.round(host.getBoundingClientRect().left - parseFloat(getComputedStyle(box).right) - box.offsetWidth));
    const watch = new ResizeObserver(tell);
    watch.observe(document.documentElement);
    // Boční panel zužuje jen graf, ne okno.
    const chartArea = box.closest('.mentor-dock-host')?.previousElementSibling;
    if (chartArea) watch.observe(chartArea);
    tell();
    const settled = window.setTimeout(tell, 400);
    return () => { watch.disconnect(); window.clearTimeout(settled); setChatEdge(null); };
  }, [open]);

  // Na telefonu by se s otevřením vysunula klávesnice přes graf.
  useEffect(() => { if (open && !sheet) chat.current?.querySelector<HTMLTextAreaElement>('[data-say]')?.focus({ preventScroll: true }); }, [open, sheet]);
  const close = () => { onOpen(false); orb.current?.blur(); (document.activeElement as HTMLElement | null)?.blur?.(); };
  // Výraz k poslední zprávě chvíli zůstane i po dopsání, potom se mentor vrátí ke sledování grafu.
  const latest = mentor.steps.reduce<MentorStep | undefined>((best, step) => (step.at > born.current && poseOf(step) && (!best || step.at >= best.at) ? step : best), undefined);
  const said = latest ? poseOf(latest) : null;
  const [face, setFace] = useState<MentorPose | null>(null);
  useEffect(() => {
    if (!latest || !said) return;
    setFace(said);
    const timer = window.setTimeout(() => setFace(null), 8_000);
    return () => window.clearTimeout(timer);
  }, [latest?.id, said]);
  useEffect(() => {
    if (!prompt) return;
    setFace('remind');
    const timer = window.setTimeout(() => setFace(null), 8_000);
    return () => window.clearTimeout(timer);
  }, [prompt?.id]);
  const thinking = !!mentor.thinking && mentor.thinking !== 'market';
  const talking = typing || !!mentor.partial && !mentor.counting;
  // Tužku si vezme s tebou a po dokreslení ji ještě chvilku drží, aby mezi dvěma tahy neposkakoval.
  const drawing = useMentorDrawing(), [pencil, setPencil] = useState(false);
  useEffect(() => {
    if (drawing) { setPencil(true); return; }
    const timer = window.setTimeout(() => setPencil(false), 1_200);
    return () => window.clearTimeout(timer);
  }, [drawing]);
  const pose: MentorPose = mentor.tour ? 'draw' : thinking && !talking ? 'think' : pencil && !talking ? 'draw' : face ?? (talking ? 'talk' : 'calm');
  return (
    <div className="mentor-ink mentor-dock" data-dark={dark || undefined} data-open={open || undefined} data-sheet={sheet || undefined}>
      {sheet ? <MentorSheet open={open} onOpen={next => (next ? onOpen(true) : close())} orb={orb} drag={drag}><MentorPanel mentor={mentor} dark={dark} open={open} check /></MentorSheet> : <div ref={chat} className="mentor-window" inert={!open} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}>
        {used && <MentorPanel mentor={mentor} dark={dark} open={open} />}
      </div>}
      <AnimatePresence>
        {bubble && !open && (place || !bubble.pinned) && <Call key={bubble.id} spot={place} plain={sheet} onOpen={() => onOpen(true)} onClose={() => { setBubble(null); setTyping(false); }}
          replies={question && <QuickReplies mentor={mentor} note={question} onSent={text => { if (text === RECALL_OTHER) onOpen(true); else setBubble(null); }} /> || asks && <AskCase mentor={mentor} id={asks} onWrite={setWriting} onDone={() => setBubble(null)} /> || mine && <MinePrep mentor={mentor} id={mine} onWrite={setWriting} onDone={() => setBubble(null)} /> || order && <MentorOrder brief mentor={mentor} order={order} time={asked!.time} onDone={() => setBubble(null)} />}>
          <TypedText reserve text={bubble.text} shown={shown} onDone={() => setTyping(false)} />
        </Call>}
        {sheet && !bubble && !open && !busy && mentor.checked && <Call key="check" plain spot={null} onOpen={() => onOpen(true)} onClose={mentor.closeCheck}><p>{checkLine(mentor.checked)}</p></Call>}
      </AnimatePresence>
      <button ref={orb} type="button" className="mentor-orb" aria-expanded={open} aria-label={open ? 'Zavřít rozhovor s Astrou' : unread ? `Otevřít rozhovor s Astrou, nové zprávy: ${unread}` : 'Otevřít rozhovor s Astrou'} title={open ? 'Zavřít' : 'Astra'} {...(sheet && dragBy({ take: y => drag.current?.take(y), move: y => drag.current?.move(y), drop: () => drag.current?.drop() }))} onClick={() => { if (drag.current?.moved()) return; if (open) close(); else onOpen(true); }}>
        <span key={`hop${open ? 0 : wave}`} className={wave > 0 && !open ? 'mentor-hop' : undefined}><MentorFace size={84} pose={pose} /></span>
        {unread > 0 && <b className="mentor-unread">{unread > 9 ? '9+' : unread}</b>}
      </button>
    </div>
  );
}

/** Zpráva při zavřeném rozhovoru: kapka vedle mentora, nebo štítek přímo u místa v grafu. */
function Call({ spot, plain = false, onOpen, onClose, replies, children }: { spot: CallSpot | null; /** Bez odlévání od mentora, bublina je jinde. */ plain?: boolean; onOpen: () => void; onClose: () => void; replies?: React.ReactNode; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number; x: number; y: number; H: number } | null>(null);
  const [pouring, setPouring] = useState(!spot && !plain);
  useLayoutEffect(() => {
    const at = box.current!, dock = at.closest('.mentor-dock')!.getBoundingClientRect();
    setSize({ w: at.offsetWidth, h: at.offsetHeight, x: dock.left, y: dock.top, H: dock.height });
  }, [spot]);
  const inside = <>
    <button type="button" className="mentor-bubble-text" onClick={onOpen}>{children}</button>
    <button type="button" className="note-icon" aria-label="Zavřít zprávu" title="Zavřít" onClick={onClose}><X className="size-3.5" /></button>
    {replies}
  </>;
  const leave = { opacity: 0, scale: 0.92, transition: { duration: 0.16 } };
  if (!spot) return <motion.div className="mentor-drop" exit={leave} role="status">
    {pouring && size && <div className="mentor-goo" aria-hidden style={{ '--w': `${size.w}px`, '--h': `${size.h}px` } as React.CSSProperties} onAnimationEnd={event => { if (event.animationName === 'mentor-pour') setPouring(false); }}><i /><i /><i /></div>}
    <div ref={box} className="mentor-bubble" data-pouring={pouring || undefined}>{inside}</div>
    <svg width="0" height="0" className="absolute" aria-hidden><filter id="mentor-goo" colorInterpolationFilters="sRGB"><feGaussianBlur stdDeviation="8" /><feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 22 -9" /></filter></svg>
  </motion.div>;
  // Souřadnice jsou z obrazovky, rozhovor má vlastní počátek v pravém horním rohu grafu.
  const from = size ? { x: -114, y: size.H - 112 } : null, to = size ? { x: spot.x - size.x, y: spot.y - size.y } : null;
  const stem = size ? Math.abs(spot.edge - spot.y) : 0;
  return <motion.div className="mentor-drop" exit={leave} role="status">
    {from && to && <span className="mentor-spark" aria-hidden style={{ offsetPath: `path('M${from.x} ${from.y}C${from.x - 30} ${from.y - 130} ${to.x + 60} ${to.y + 60} ${to.x} ${to.y}')` }} />}
    <div ref={box} className="mentor-bubble mentor-at" data-up={spot.up || undefined} style={{ width: CALL_W, visibility: size ? undefined : 'hidden', left: spot.left - (size?.x ?? 0), [spot.up ? 'bottom' : 'top']: spot.up ? (size?.H ?? 0) - spot.edge + (size?.y ?? 0) : spot.edge - (size?.y ?? 0), '--stem': `${stem}px`, '--stem-x': `${Math.max(16, Math.min(CALL_W - 16, spot.x - spot.left))}px` } as React.CSSProperties}>{inside}</div>
  </motion.div>;
}
