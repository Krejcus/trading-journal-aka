import React, { useEffect, useRef, useState } from 'react';
import type { MentorPose } from '../services/mentorPose';
import { CLIPS, FRAME, PER_ROW, gazeTo, mentorPlayer, type MentorClip, type MentorFrame, type MentorPicture } from '../services/mentorPlayer';
import { MentorMark } from './MentorInk';
import calm from '../assets/mentor/calm.webp';
import talk from '../assets/mentor/talk.webp';
import think from '../assets/mentor/think.webp';
import point from '../assets/mentor/point.webp';
import remind from '../assets/mentor/remind.webp';
import warn from '../assets/mentor/warn.webp';
import doubt from '../assets/mentor/doubt.webp';
import praise from '../assets/mentor/praise.webp';
import comfort from '../assets/mentor/comfort.webp';
import draw from '../assets/mentor/draw.webp';
import look from '../assets/mentor/look.webp';
import blink from '../assets/mentor/blink.webp';

const FILES: Record<MentorClip, string> = { calm, look, blink, talk, think, point, remind, warn, doubt, praise, comfort, draw };
/** Jak dlouho po posledním pohybu myši se mentor ještě dívá za kurzorem. */
const WATCH_MS = 6_000;
const sheets = new Map<MentorClip, Promise<HTMLImageElement>>(), ready = new Map<MentorClip, HTMLImageElement>();
/** List snímků se stáhne jednou a zůstane pro celou stránku. Po chybě se příště zkusí znovu. */
function sheet(pose: MentorClip) {
  let job = sheets.get(pose);
  if (!job) {
    const image = new Image();
    image.src = FILES[pose];
    job = image.decode().then(() => { ready.set(pose, image); return image; });
    job.catch(() => sheets.delete(pose));
    sheets.set(pose, job);
  }
  return job;
}

/** Postavička mentora stojí přímo na grafu. Nejdřív se stáhne klid, ostatní situace hned po něm; než jsou, zůstane v klidu.
    V klidu se dívá za kurzorem. */
export function MentorFace({ size, pose }: { size: number; pose: MentorPose }) {
  const canvas = useRef<HTMLCanvasElement>(null), now = useRef(pose), wake = useRef<() => void>(() => {});
  const [plain, setPlain] = useState(false);
  now.current = pose;
  useEffect(() => {
    const box = canvas.current, ink = box?.getContext('2d');
    if (!box || !ink) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches, player = mentorPlayer(), unit = box.width / FRAME;
    let frame = 0, last = 0, seen = true, gone = false, drawn = '', spot: DOMRect | null = null, spotAt = 0, mouse: { x: number; y: number; at: number } | null = null;
    // Pohled mezi snímky se nejdřív smíchá stranou, sčítáním podílů, aby hlava při otáčení neprosvítala.
    const blend = document.createElement('canvas'), mixer = blend.getContext('2d')!;
    blend.width = blend.height = box.width;
    mixer.globalCompositeOperation = 'lighter'; mixer.imageSmoothingQuality = 'high';
    const put = ({ pose: name, index, mix }: MentorFrame, alpha: number, dx = 0, dy = 0) => {
      const image = ready.get(name);
      if (!image) return;
      // Okraj snímku se vynechá, jinak by prosvítal soused v listu.
      const edge = box.width - 2 * unit;
      const copy = (on: CanvasRenderingContext2D, i: number, x: number, y: number) => on.drawImage(image, (i % PER_ROW) * FRAME + 1, Math.floor(i / PER_ROW) * FRAME + 1, FRAME - 2, FRAME - 2, x, y, edge, edge);
      if (mix) {
        mixer.clearRect(0, 0, box.width, box.height);
        for (const [i, share] of mix) { mixer.globalAlpha = share; copy(mixer, i, unit, unit); }
      }
      ink.globalAlpha = alpha;
      if (mix) ink.drawImage(blend, dx * unit, dy * unit); else copy(ink, index, unit + dx * unit, unit + dy * unit);
      ink.globalAlpha = 1;
    };
    const paint = ({ from, fade, ...to }: MentorPicture) => {
      const key = `${to.pose}${to.index}${to.mix?.map(([i, share]) => `${i}:${share.toFixed(2)}`) ?? ''}${from ? fade : ''}`;
      if (key === drawn) return;
      drawn = key; ink.imageSmoothingQuality = 'high'; ink.clearRect(0, 0, box.width, box.height);
      if (!from) { put(to, 1); return; }
      const a = CLIPS[from.pose].at[from.index], b = CLIPS[to.pose].at[to.index], move = fade * fade * (3 - 2 * fade), dx = b[0] - a[0], dy = b[1] - a[1];
      put(from, 1, dx * move, dy * move); put(to, Math.min(1, fade * 1.6), dx * (move - 1), dy * (move - 1));
    };
    const target = () => (ready.has(now.current) ? now.current : 'calm');
    const follow = (event: PointerEvent) => { if (event.pointerType === 'mouse') mouse = { x: event.clientX, y: event.clientY, at: performance.now() }; };
    const draw = (stamp: number) => {
      frame = 0;
      if (gone || !seen) return;
      if (still) { const name = target(); paint({ pose: name, index: CLIPS[name].still, from: null, fade: 1 }); return; }
      const step = last ? Math.min(0.1, (stamp - last) / 1000) : 0;
      last = stamp;
      const name = target(), watching = name === 'calm' && mouse && stamp - mouse.at < WATCH_MS && ready.has('look') && ready.has('blink');
      if (watching) {
        // Poloha obličeje se mění jen s oknem a rozbalením rozhovoru, měřit ji v každém snímku by brzdilo graf.
        if (!spot || stamp - spotAt > 400) { spot = box.getBoundingClientRect(); spotAt = stamp; }
        player.look(gazeTo(mouse!.x - spot.left - spot.width / 2, mouse!.y - spot.top - spot.height * 0.42));
      }
      player.go(watching ? 'look' : name); paint(player.step(step));
      frame = requestAnimationFrame(draw);
    };
    const run = () => { if (!frame && !gone && ready.has('calm')) { last = 0; frame = requestAnimationFrame(draw); } };
    const watch = new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; if (seen) run(); });
    watch.observe(box);
    wake.current = run;
    if (!still) window.addEventListener('pointermove', follow, { passive: true, capture: true });
    sheet('calm').then(() => {
      if (gone) return;
      setPlain(false); run();
      for (const name of Object.keys(FILES) as MentorClip[]) sheet(name).then(run, () => {});
    }, () => { if (!gone) setPlain(true); });
    return () => { gone = true; wake.current = () => {}; window.removeEventListener('pointermove', follow, { capture: true }); cancelAnimationFrame(frame); watch.disconnect(); };
  }, [size]);
  // S omezeným pohybem se nekreslí průběžně, jen při změně situace.
  useEffect(() => wake.current(), [pose]);
  const dots = Math.round(size * Math.min(2, window.devicePixelRatio || 1));
  return <div className="mentor-face" data-pose={pose} style={{ width: size, height: size }} aria-hidden>
    <canvas ref={canvas} width={dots} height={dots} hidden={plain} />{plain && <MentorMark size={Math.round(size * 0.5)} />}
  </div>;
}
