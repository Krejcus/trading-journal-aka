import React, { useEffect, useRef, useState } from 'react';
import type { MentorPose } from '../services/mentorPose';
import { CLIPS, FRAME, PER_ROW, mentorPlayer, type MentorFrame, type MentorPicture } from '../services/mentorPlayer';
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

const FILES: Record<MentorPose, string> = { calm, talk, think, point, remind, warn, doubt, praise, comfort };
const sheets = new Map<MentorPose, Promise<HTMLImageElement>>(), ready = new Map<MentorPose, HTMLImageElement>();
/** List snímků se stáhne jednou a zůstane pro celou stránku. Po chybě se příště zkusí znovu. */
function sheet(pose: MentorPose) {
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

/** Postavička mentora stojí přímo na grafu. Nejdřív se stáhne klid, ostatní situace hned po něm; než jsou, zůstane v klidu. */
export function MentorFace({ size, pose }: { size: number; pose: MentorPose }) {
  const canvas = useRef<HTMLCanvasElement>(null), now = useRef(pose), wake = useRef<() => void>(() => {});
  const [plain, setPlain] = useState(false);
  now.current = pose;
  useEffect(() => {
    const box = canvas.current, ink = box?.getContext('2d');
    if (!box || !ink) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches, player = mentorPlayer(), unit = box.width / FRAME;
    let frame = 0, last = 0, seen = true, gone = false, drawn = '';
    const put = ({ pose: name, index }: MentorFrame, alpha: number, dx = 0, dy = 0) => {
      const image = ready.get(name);
      if (!image) return;
      // Okraj snímku se vynechá, jinak by prosvítal soused v listu.
      const edge = box.width - 2 * unit;
      ink.globalAlpha = alpha;
      ink.drawImage(image, (index % PER_ROW) * FRAME + 1, Math.floor(index / PER_ROW) * FRAME + 1, FRAME - 2, FRAME - 2, unit + dx * unit, unit + dy * unit, edge, edge);
      ink.globalAlpha = 1;
    };
    const paint = ({ from, fade, ...to }: MentorPicture) => {
      const key = `${to.pose}${to.index}${from ? fade : ''}`;
      if (key === drawn) return;
      drawn = key; ink.imageSmoothingQuality = 'high'; ink.clearRect(0, 0, box.width, box.height);
      if (!from) { put(to, 1); return; }
      const a = CLIPS[from.pose].at[from.index], b = CLIPS[to.pose].at[to.index], move = fade * fade * (3 - 2 * fade), dx = b[0] - a[0], dy = b[1] - a[1];
      put(from, 1, dx * move, dy * move); put(to, Math.min(1, fade * 1.6), dx * (move - 1), dy * (move - 1));
    };
    const target = () => (ready.has(now.current) ? now.current : 'calm');
    const draw = (stamp: number) => {
      frame = 0;
      if (gone || !seen) return;
      if (still) { const name = target(); paint({ pose: name, index: CLIPS[name].still, from: null, fade: 1 }); return; }
      const step = last ? Math.min(0.1, (stamp - last) / 1000) : 0;
      last = stamp; player.go(target()); paint(player.step(step));
      frame = requestAnimationFrame(draw);
    };
    const run = () => { if (!frame && !gone && ready.has('calm')) { last = 0; frame = requestAnimationFrame(draw); } };
    const watch = new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; if (seen) run(); });
    watch.observe(box);
    wake.current = run;
    sheet('calm').then(() => {
      if (gone) return;
      setPlain(false); run();
      for (const name of Object.keys(FILES) as MentorPose[]) sheet(name).then(run, () => {});
    }, () => { if (!gone) setPlain(true); });
    return () => { gone = true; wake.current = () => {}; cancelAnimationFrame(frame); watch.disconnect(); };
  }, [size]);
  // S omezeným pohybem se nekreslí průběžně, jen při změně situace.
  useEffect(() => wake.current(), [pose]);
  const dots = Math.round(size * Math.min(2, window.devicePixelRatio || 1));
  return <div className="mentor-face" data-pose={pose} style={{ width: size, height: size }} aria-hidden>
    <canvas ref={canvas} width={dots} height={dots} hidden={plain} />{plain && <MentorMark size={Math.round(size * 0.5)} />}
  </div>;
}
