import React, { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { useReducedMotion } from 'framer-motion';
import { setSheetCover } from '../services/mentorLook';
import { HEAD_R, clamp, mix, pulled, settle, sheetShape, smooth, staysOpen, type SheetFrame } from '../services/mentorSheet';
import { createMentorGlass, type MentorGlass } from './mentorGlass';

/** Prst na hlavě mentora táhne rozhovor stejně jako prst na jeho horní hraně. */
export interface SheetDrag { take: (y: number) => void; move: (y: number) => void; drop: () => void; /** Byl to tah, ne klepnutí? */ moved: () => boolean }
interface Scene { frame: SheetFrame; width: number; height: number; layers: { canvas: HTMLCanvasElement; x: number; y: number; w: number; h: number }[]; card: number[]; ground: number[]; player: { element: HTMLElement; shift: number } | null }

const rgb = (color: string): number[] => {
  const c = document.createElement('canvas'); c.width = c.height = 1;
  const pen = c.getContext('2d', { willReadFrequently: true })!;
  pen.fillStyle = color; pen.fillRect(0, 0, 1, 1);
  return [...pen.getImageData(0, 0, 1, 1).data.slice(0, 3)].map(value => value / 255);
};

/**
 * Rozhovor na telefonu. Leží dole, jde za prstem a cestou k hlavě se mění ve skleněnou kapku.
 * V klidu je plný a nic se nepřekresluje.
 */
export function MentorSheet({ open, onOpen, orb, drag, children }: {
  open: boolean; onOpen: (open: boolean) => void; orb: React.RefObject<HTMLButtonElement | null>; drag: React.Ref<SheetDrag>; children: React.ReactNode;
}) {
  const still = useReducedMotion();
  const box = useRef<HTMLDivElement>(null), layer = useRef<HTMLCanvasElement>(null);
  const motion = useRef({ open: open ? 1 : 0, push: 0 }), goal = useRef(open), pull = useRef<{ y: number; from: number; last: number; at: number; v: number; going: boolean } | null>(null);
  const moved = useRef(false), task = useRef(0), was = useRef(0), scene = useRef<Scene | null>(null), glass = useRef<MentorGlass | null | undefined>(undefined), copy = useRef<HTMLCanvasElement | null>(null);

  /** Rozměry se čtou jednou na začátku pohybu, ne v každém snímku. */
  const measure = useCallback((): Scene | null => {
    const sheet = box.current, dock = sheet?.offsetParent as HTMLElement | null, head = orb.current;
    if (!sheet || !dock || !head) return null;
    const base = dock.getBoundingClientRect(), room = sheet.closest<HTMLElement>('[data-bt-workspace]');
    const left = sheet.offsetLeft, top = sheet.offsetTop;
    const layers = [...room?.querySelectorAll<HTMLCanvasElement>('.tv-lightweight-charts canvas') ?? []].filter(canvas => canvas.width && canvas.height)
      .map(canvas => { const r = canvas.getBoundingClientRect(); return { canvas, x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height, z: Number(canvas.style.zIndex) || 0 }; }).sort((a, b) => a.z - b.z);
    const element = room?.querySelector<HTMLElement>('.replay-transport') ?? null;
    let player: Scene['player'] = null;
    if (element) {
      const r = element.getBoundingClientRect(), now = parseFloat(element.style.translate.split(' ')[1] ?? '') || 0, bottom = r.bottom - now - base.top;
      // Přehrávač, který by rozhovor zakryl, vyjede nad něj.
      if (bottom > top - 6 && r.right - base.left > left) player = { element, shift: bottom - top + 8 };
    }
    return { frame: { left, top, right: left + sheet.offsetWidth, bottom: top + sheet.offsetHeight, headX: head.offsetLeft + head.offsetWidth / 2, headY: head.offsetTop + head.offsetHeight / 2 },
      width: dock.clientWidth, height: dock.clientHeight, layers, player,
      card: rgb(getComputedStyle(dock).getPropertyValue('--card')), ground: rgb(room ? getComputedStyle(room).backgroundColor : '#000') };
  }, [orb]);

  const paint = useCallback((resting: boolean) => {
    const sheet = box.current, now = scene.current, canvas = layer.current, q = motion.current.open;
    if (!sheet || !now || !canvas) return;
    const { frame } = now, high = frame.bottom - frame.top;
    if (orb.current) orb.current.style.translate = `0 ${clamp(q) * (now.height - 36 - frame.headY)}px`;
    if (now.player) now.player.element.style.translate = q > 0 ? `0 ${-now.player.shift * clamp(q)}px` : '';
    setSheetCover(clamp(q) * high, resting);
    sheet.offsetParent?.toggleAttribute('data-moving', !resting);
    sheet.style.visibility = resting && q === 0 ? 'hidden' : 'visible';
    canvas.style.visibility = resting || !glass.current ? 'hidden' : 'visible';
    if (resting) { sheet.style.transform = sheet.style.clipPath = ''; sheet.style.setProperty('--solid', '100%'); sheet.style.setProperty('--ink-in', '1'); return; }
    const shape = sheetShape(q, frame), solid = glass.current ? smooth(0.9, 1, q) : 1;
    sheet.style.transform = `translateY(${shape.y - frame.top}px)`;
    sheet.style.clipPath = `inset(0 ${frame.right - shape.x - shape.w}px ${high - shape.h}px ${shape.x - frame.left}px round ${shape.r}px)`;
    sheet.style.setProperty('--solid', `${solid * 100}%`); sheet.style.setProperty('--ink-in', String(smooth(0.5, 0.88, q)));
    if (!glass.current) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1), chart = copy.current ??= document.createElement('canvas'), w = Math.round(now.width * dpr), h = Math.round(now.height * dpr);
    if (chart.width !== w || chart.height !== h) { chart.width = w; chart.height = h; }
    const pen = chart.getContext('2d')!;
    pen.setTransform(dpr, 0, 0, dpr, 0, 0); pen.clearRect(0, 0, now.width, now.height);
    for (const part of now.layers) if (part.canvas.width && part.canvas.height) pen.drawImage(part.canvas, part.x, part.y, part.w, part.h);
    const light = now.ground[0] > 0.5;
    glass.current.draw(chart, shape, { fill: mix(0.16, 0.62, smooth(0.3, 0.9, q)) + 0.38 * smooth(0.9, 1, q), show: smooth(0, 0.09, q), light, card: now.card, ground: now.ground,
      head: { x: frame.headX, y: frame.headY + clamp(q) * (now.height - 36 - frame.headY), r: HEAD_R * smooth(0, 0.16, q) } }, now.width, now.height, dpr);
  }, [orb]);

  const run = useCallback(() => {
    if (task.current) return;
    scene.current = measure();
    if (glass.current === undefined && layer.current) glass.current = createMentorGlass(layer.current);
    was.current = performance.now();
    const tick = (time: number) => {
      const dt = clamp((time - was.current) / 1000, 0.001, 0.05); was.current = time;
      const resting = !pull.current?.going && settle(motion.current, goal.current ? 1 : 0, dt);
      paint(resting);
      task.current = resting ? 0 : window.requestAnimationFrame(tick);
    };
    task.current = window.requestAnimationFrame(tick);
  }, [measure, paint]);

  useLayoutEffect(() => {
    goal.current = open;
    if (!still) { run(); return; }
    motion.current = { open: open ? 1 : 0, push: 0 }; scene.current = measure(); paint(true);
  }, [open, still, run, measure, paint]);
  // Po otočení telefonu nebo vysunutí klávesnice se klidová poloha spočítá znovu.
  useEffect(() => {
    const again = new ResizeObserver(() => { if (task.current) { scene.current = measure(); return; } scene.current = measure(); paint(true); });
    if (box.current?.offsetParent) again.observe(box.current.offsetParent);
    if (box.current) again.observe(box.current);
    return () => again.disconnect();
  }, [measure, paint]);
  // Klávesnice na iPhonu stránku nezmenší, jen ji překryje. Rozhovor si nad ni vyjede sám.
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const fit = () => { const under = window.innerHeight - (box.current?.closest('.mentor-dock-host')?.getBoundingClientRect().bottom ?? window.innerHeight), keys = window.innerHeight - view.height - view.offsetTop - under; box.current?.style.setProperty('--keys', `${open && keys > 80 ? Math.round(keys) : 0}px`); };
    fit();
    view.addEventListener('resize', fit); view.addEventListener('scroll', fit);
    return () => { view.removeEventListener('resize', fit); view.removeEventListener('scroll', fit); };
  }, [open]);
  useEffect(() => () => {
    window.cancelAnimationFrame(task.current); task.current = 0;
    if (scene.current?.player) scene.current.player.element.style.translate = '';
    setSheetCover(0, true); glass.current?.free(); glass.current = undefined;
  }, []);

  const take = useCallback((y: number) => { moved.current = false; pull.current = { y, from: motion.current.open, last: y, at: performance.now(), v: 0, going: false }; }, []);
  const move = useCallback((y: number) => {
    const held = pull.current;
    if (!held) return;
    if (!held.going) { if (Math.abs(y - held.y) < 6) return; held.going = moved.current = true; held.y = y; run(); }
    const frame = scene.current?.frame;
    if (!frame) return;
    const path = frame.headY - HEAD_R - frame.top, time = performance.now(), dt = Math.max(1, time - held.at) / 1000;
    held.v = mix(held.v, -(y - held.last) / Math.max(1, path) / dt, 0.5); held.last = y; held.at = time;
    motion.current.open = pulled(held.from, y - held.y, path);
  }, [run]);
  const drop = useCallback(() => {
    const held = pull.current; pull.current = null;
    if (!held?.going) return;
    motion.current.push = performance.now() - held.at > 90 ? 0 : clamp(held.v, -7, 7);
    const next = staysOpen(motion.current.open, motion.current.push);
    goal.current = next; run();
    if (next !== open) onOpen(next);
    window.setTimeout(() => { moved.current = false; }, 60);
  }, [open, onOpen, run]);
  useImperativeHandle(drag, () => ({ take, move, drop, moved: () => moved.current }), [take, move, drop]);

  // Rozhovor se posouvá normálně, a když je nahoře, tah dolů ho sbalí.
  const act = useRef({ take, move, drop }); act.current = { take, move, drop };
  useEffect(() => {
    const sheet = box.current;
    if (!sheet) return;
    let from = 0, on = false, log: Element | null = null, free = false;
    const start = (event: TouchEvent) => { const target = event.target as Element; from = event.touches[0].clientY; on = false; log = target.closest('.mentor-log'); free = event.touches.length === 1 && !target.closest('textarea, .sheet-grip'); };
    const go = (event: TouchEvent) => {
      const y = event.touches[0].clientY;
      if (!on && free && y - from > 4 && (!log || log.scrollTop <= 0)) { on = true; act.current.take(from); }
      else if (!on && from - y > 4) free = false;
      if (on) { event.preventDefault(); act.current.move(y); }
    };
    const end = () => { if (on) act.current.drop(); on = false; };
    sheet.addEventListener('touchstart', start, { passive: true }); sheet.addEventListener('touchmove', go, { passive: false });
    sheet.addEventListener('touchend', end); sheet.addEventListener('touchcancel', end);
    return () => { sheet.removeEventListener('touchstart', start); sheet.removeEventListener('touchmove', go); sheet.removeEventListener('touchend', end); sheet.removeEventListener('touchcancel', end); };
  }, []);

  return <>
    <canvas ref={layer} className="sheet-glass" aria-hidden />
    <div ref={box} className="mentor-sheet" inert={!open} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onOpen(false); } }}>
      <button type="button" className="sheet-grip" aria-label="Sbalit rozhovor" {...dragBy({ take, move, drop })} onClick={() => { if (!moved.current) onOpen(false); }} />
      {children}
    </div>
  </>;
}

/** Tah prstem i myší za jeden prvek. */
export const dragBy = (drag: Pick<SheetDrag, 'take' | 'move' | 'drop'>) => ({
  onPointerDown: (event: React.PointerEvent<HTMLElement>) => { drag.take(event.clientY); event.currentTarget.setPointerCapture(event.pointerId); },
  onPointerMove: (event: React.PointerEvent<HTMLElement>) => drag.move(event.clientY),
  onPointerUp: () => drag.drop(), onPointerCancel: () => drag.drop(),
});
