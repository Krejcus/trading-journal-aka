import React, { useEffect, useRef, useState } from 'react';
import type { MentorPose } from '../services/mentorPose';
import { MentorMark } from './MentorInk';
import { FACE } from './mentorFace.glsl';

type Four = [number, number, number, number];
/** Výraz: `e` a `f` viz mentorFace.glsl, `hand` je ruka (-1 žádná), `look` pevný pohled místo sledování myši. */
const POSES: Record<MentorPose, { e: Four; f: Four; hand: number; look?: [number, number] }> = {
  calm: { e: [.45, .25, 0, 1], f: [0, 0, 0, 0], hand: -1 },
  talk: { e: [.55, .1, .25, 1], f: [0, 0, 0, 0], hand: -1 },
  think: { e: [.05, .35, .2, .85], f: [0, .75, 0, 0], hand: 1, look: [-.35, .8] },
  point: { e: [.6, 0, .5, 1.1], f: [0, 0, 0, 0], hand: 3, look: [-.8, .25] },
  remind: { e: [1, 0, .6, 1.15], f: [.03, 0, 0, 0], hand: 0 },
  warn: { e: [-.75, 1, -.25, .95], f: [0, 0, 0, 0], hand: 4, look: [0, 0] },
  doubt: { e: [-.35, .45, .35, .85], f: [0, 1, 0, .55], hand: -1, look: [0, 0] },
  praise: { e: [1.15, -.1, .5, 1], f: [.06, 0, .85, 0], hand: 2 },
  comfort: { e: [.3, -.8, .35, .9], f: [0, .15, .2, 0], hand: -1 },
};
const VERTEX = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';

function start(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const program = gl.createProgram()!;
  for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FACE]] as const) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const point = gl.getAttribLocation(program, 'p');
  gl.enableVertexAttribArray(point); gl.vertexAttribPointer(point, 2, gl.FLOAT, false, 0, 0);
  const at = (name: string) => gl.getUniformLocation(program, name);
  return { gl, R: at('R'), L: at('L'), T: at('T'), V: at('V'), W: at('W'), D: at('D'), E: at('E'), F: at('F') };
}

/** Mentor ve 3D: mrká, dívá se za myší, výraz a ruka podle situace. `talking` = zrovna se píše jeho text. Bez WebGL zůstane značka. */
export function MentorFace({ size, pose, talking, dark }: { size: number; pose: MentorPose; talking: boolean; dark: boolean }) {
  const box = useRef<HTMLDivElement>(null), now = useRef({ pose, talking }), wake = useRef<() => void>(() => {});
  const [plain, setPlain] = useState(false);
  now.current = { pose, talking };
  useEffect(() => {
    const canvas = document.createElement('canvas'), scale = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = canvas.height = Math.round(size * scale);
    canvas.style.cssText = `display:block;width:${size}px;height:${size}px`;
    const gpu = start(canvas);
    if (!gpu) { setPlain(true); return; }
    box.current!.append(canvas);
    const { gl } = gpu, still = matchMedia('(prefers-reduced-motion: reduce)').matches, mouse = { x: 0, y: 0, at: -1e9 };
    const look = [0, 0], e = [...POSES.calm.e], f = [...POSES.calm.f];
    let frame = 0, last = 0, time = 0, hand = 0, shown = 0, seen = true;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(gpu.R, canvas.width, canvas.height); gl.uniform1f(gpu.D, dark ? 1 : 0);
    const draw = (stamp: number) => {
      frame = still || !seen ? 0 : requestAnimationFrame(draw);
      const { pose: name, talking: says } = now.current, to = POSES[name];
      // V klidu stačí 15 snímků za vteřinu, při pohybu 30. Výkon zůstane grafu.
      const busy = says || name !== 'calm' || shown > .02 || stamp - mouse.at < 600;
      if (!still && last && stamp - last < (busy ? 30 : 62)) return;
      const step = Math.min(.1, (stamp - last) / 1000); last = stamp; time += step;
      const ease = still ? 1 : 1 - Math.exp(-step * 7);
      const target = to.look ?? (stamp - mouse.at < 4000 ? [mouse.x, mouse.y] : [-.45, .25]);
      for (let i = 0; i < 2; i += 1) look[i] += (target[i] - look[i]) * ease;
      for (let i = 0; i < 4; i += 1) e[i] += (to.e[i] - e[i]) * ease;
      for (let i = 1; i < 4; i += 1) f[i] += (to.f[i] - f[i]) * ease;
      const mouth = says && !still ? .03 + .085 * Math.abs(Math.sin(time * 9.5) * Math.sin(time * 5.3 + 1)) : to.f[0];
      f[0] += (mouth - f[0]) * (still ? 1 : 1 - Math.exp(-step * 26));
      // Ruka se nejdřív schová, teprve potom se vymění za jinou.
      if (hand !== to.hand && shown < .06 && to.hand >= 0) hand = to.hand;
      shown += ((to.hand >= 0 && hand === to.hand ? 1 : 0) - shown) * (still ? 1 : 1 - Math.exp(-step * 9));
      gl.uniform1f(gpu.T, time); gl.uniform1f(gpu.V, shown); gl.uniform1f(gpu.W, hand); gl.uniform2f(gpu.L, look[0], look[1]);
      gl.uniform4f(gpu.E, e[0], e[1], e[2], e[3]); gl.uniform4f(gpu.F, f[0], f[1], f[2], f[3]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const move = (event: PointerEvent) => {
      const r = canvas.getBoundingClientRect(), x = event.clientX - r.left - r.width / 2, y = r.top + r.height / 2 - event.clientY, far = Math.hypot(x, y) + 160;
      mouse.x = x / far; mouse.y = y / far; mouse.at = performance.now();
    };
    const watch = new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; if (seen && !frame) frame = requestAnimationFrame(draw); });
    watch.observe(canvas);
    window.addEventListener('pointermove', move, { passive: true });
    wake.current = () => { if (still) requestAnimationFrame(draw); };
    frame = requestAnimationFrame(draw);
    return () => { wake.current = () => {}; cancelAnimationFrame(frame); watch.disconnect(); window.removeEventListener('pointermove', move); gl.getExtension('WEBGL_lose_context')?.loseContext(); canvas.remove(); };
  }, [size, dark]);
  // S omezeným pohybem se nekreslí průběžně, jen při změně výrazu.
  useEffect(() => wake.current(), [pose]);
  return <div ref={box} className="mentor-face" data-pose={pose} style={{ width: size, height: size }} aria-hidden>{plain && <MentorMark size={size} />}</div>;
}
