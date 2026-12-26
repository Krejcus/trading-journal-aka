import React, { useEffect, useRef, useState } from 'react';
import { MentorMark } from './MentorInk';

export type AstraMood = 'calm' | 'think' | 'talk';

const VERTEX = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
/** Kapka skla se světlem uvnitř. Tvar je zvlněná koule, `T` čas, `K` přemýšlí, `S` mluví, `L` kam se dívá. */
const FRAGMENT = `precision highp float;uniform vec2 R,L;uniform float T,K,S;uniform vec3 C;uniform float D;
float wave(vec3 p){return sin(p.x*2.6+T*.9)*sin(p.y*2.9-T*.7)*sin(p.z*2.4+T*.6)*(.07+.05*S+.03*K)+sin(p.x*6.+T*3.1)*sin(p.y*5.4+T*2.6)*sin(p.z*5.8)*(.012+.05*S);}
float map(vec3 p){return length(p)-.72-wave(p);}
vec3 norm(vec3 p){vec2 e=vec2(.004,0.);return normalize(vec3(map(p+e.xyy)-map(p-e.xyy),map(p+e.yxy)-map(p-e.yxy),map(p+e.yyx)-map(p-e.yyx)));}
void main(){vec2 u=(gl_FragCoord.xy*2.-R)/R.y;vec3 o=vec3(u,1.4),p=o;float near=9.,d;
  for(int i=0;i<34;i++){d=map(p);near=min(near,d);if(d<.002||p.z<-1.2)break;p.z-=d*.8;}
  float px=2./R.y,a=smoothstep(px*1.6,0.,near);vec3 c=vec3(0.);
  if(a>0.){vec3 n=norm(p),v=vec3(0.,0.,1.);float nv=clamp(n.z,0.,1.),rim=pow(1.-nv,2.6);
    vec3 film=.5+.5*cos(6.2832*(nv*1.1+vec3(0.,.16,.34))+T*.3+p.y*1.4);
    vec3 r=reflect(-v,n);float sky=smoothstep(-.3,.9,r.y);
    vec3 dark=mix(vec3(.035,.04,.05),vec3(.16,.17,.19),sky)+film*C*rim*.85,light=mix(vec3(.80,.85,.96),vec3(1.),sky)-(1.-C)*rim*.55+film*.06;
    c=mix(light,dark,D);
    vec2 q=u-n.xy*.26-L*.16;float g=length(q);
    float core=exp(-g*g*(26.-12.*S))*(.85+.5*S+.25*K*sin(T*4.)),halo=exp(-g*2.9)*(.42+.2*S);
    float an=atan(q.y,q.x),ring=exp(-pow((g-.30)*22.,2.))*(.25+.75*pow(.5+.5*cos(an-T*4.2),6.)*K)*(.35+K);
    vec3 glow=mix(C,mix(C,vec3(1.),.5*core),D);c=mix(c,glow,clamp(core+halo+ring,0.,1.));
    c+=pow(max(0.,dot(r,normalize(vec3(-.45,.75,.5)))),60.)*.95+pow(max(0.,dot(r,normalize(vec3(.6,-.5,.6)))),24.)*.12;}
  gl_FragColor=vec4(c*a,a);}`;

function start(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const program = gl.createProgram()!;
  for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.bindAttribLocation(program, 0, 'p'); gl.vertexAttribPointer(gl.getAttribLocation(program, 'p'), 2, gl.FLOAT, false, 0, 0);
  const at = (name: string) => gl.getUniformLocation(program, name);
  return { gl, R: at('R'), L: at('L'), T: at('T'), K: at('K'), S: at('S'), C: at('C'), D: at('D') };
}

/** Astra ve 3D: klidně dýchá, při přemýšlení v ní krouží světlo a při psaní se vlní. Bez WebGL zůstane značka. */
export function AstraOrb({ size, mood, dark }: { size: number; mood: AstraMood; dark: boolean }) {
  const box = useRef<HTMLDivElement>(null), now = useRef(mood);
  const [plain, setPlain] = useState(false);
  now.current = mood;
  useEffect(() => {
    const canvas = document.createElement('canvas'), scale = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = canvas.height = Math.round(size * scale);
    canvas.style.cssText = `display:block;width:${size}px;height:${size}px`;
    const gpu = start(canvas);
    if (!gpu) { setPlain(true); return; }
    box.current!.append(canvas);
    const { gl } = gpu, calm = matchMedia('(prefers-reduced-motion: reduce)').matches, look = { x: 0, y: 0, tx: 0, ty: 0 };
    let frame = 0, last = 0, time = 0, think = 0, talk = 0, seen = true;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(gpu.R, canvas.width, canvas.height); gl.uniform1f(gpu.D, dark ? 1 : 0);
    if (dark) gl.uniform3f(gpu.C, 1, .87, .68); else gl.uniform3f(gpu.C, .15, .28, .72);
    const draw = (stamp: number) => {
      frame = calm || !seen ? 0 : requestAnimationFrame(draw);
      // 30 snímků za vteřinu stačí a grafu zůstane výkon.
      if (stamp - last < 30 && last) return;
      const step = Math.min(.1, (stamp - last) / 1000); last = stamp;
      const ease = 1 - Math.exp(-step * 5);
      think += ((now.current === 'think' ? 1 : 0) - think) * ease; talk += ((now.current === 'talk' ? 1 : 0) - talk) * ease;
      look.x += (look.tx - look.x) * ease; look.y += (look.ty - look.y) * ease; time += step * (1 + think * .8 + talk * .5);
      gl.uniform1f(gpu.T, time); gl.uniform1f(gpu.K, think); gl.uniform1f(gpu.S, talk); gl.uniform2f(gpu.L, look.x, look.y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const move = (event: PointerEvent) => {
      const r = canvas.getBoundingClientRect(), x = event.clientX - r.left - r.width / 2, y = r.top + r.height / 2 - event.clientY, far = Math.hypot(x, y) + 120;
      look.tx = x / far; look.ty = y / far;
    };
    const watch = new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; if (seen && !frame) frame = requestAnimationFrame(draw); });
    watch.observe(canvas);
    window.addEventListener('pointermove', move, { passive: true });
    frame = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(frame); watch.disconnect(); window.removeEventListener('pointermove', move); gl.getExtension('WEBGL_lose_context')?.loseContext(); canvas.remove(); };
  }, [size, dark]);
  return <div ref={box} className="astra-orb" style={{ width: size, height: size }} aria-hidden>{plain && <MentorMark size={size} />}</div>;
}
