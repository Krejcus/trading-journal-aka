import type { SheetShape } from '../services/mentorSheet';

/** Kapka z tekutého skla mezi rozhovorem a hlavou mentora. Kreslí se jen během pohybu, v klidu nestojí nic. */
export interface GlassLook { /** Kolik barvy karty je ve skle. */ fill: number; /** Celková viditelnost. */ show: number; light: boolean; card: readonly number[]; ground: readonly number[]; head: { x: number; y: number; r: number } }
export interface MentorGlass { draw: (source: HTMLCanvasElement, shape: SheetShape, look: GlassLook, width: number, height: number, dpr: number) => void; free: () => void }

const VERTEX = `#version 300 es
void main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);gl_Position=vec4(p,0,1);}`;
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uChart; uniform vec2 uSize; uniform vec4 uBox; uniform float uRadius, uDpr, uFill, uShow, uLight; uniform vec3 uHead, uCard, uGround; out vec4 color;
float box(vec2 p){ vec2 h=uBox.zw*.5, q=abs(p-uBox.xy-h)-h+uRadius; return length(max(q,0.))+min(max(q.x,q.y),0.)-uRadius; }
// Karta a hlava se slévají do jednoho těla.
float body(vec2 p){ float a=box(p), b=length(p-uHead.xy)-uHead.z, k=34., h=clamp(.5+.5*(b-a)/k,0.,1.); return mix(b,a,h)-k*h*(1.-h); }
vec3 chart(vec2 p, float lod){ vec4 c=textureLod(uChart, vec2(p.x/uSize.x, 1.-p.y/uSize.y), lod); return c.rgb+uGround*(1.-c.a); }
void main(){
  vec2 p=vec2(gl_FragCoord.x, uSize.y*uDpr-gl_FragCoord.y)/uDpr; float e=body(p);
  float shadow=exp(-max(body(p-vec2(0,10)),0.)/15.)*mix(.34,.17,uLight)*uShow;
  if(e>1.){ color=vec4(0,0,0,shadow); return; }
  vec2 n=normalize(vec2(body(p+vec2(1,0))-body(p-vec2(1,0)), body(p+vec2(0,1))-body(p-vec2(0,1)))+1e-5);
  float inside=-e, z=clamp(1.-inside/30.,0.,1.), bend=z*z*z*46., lod=mix(2.2,.6,z); vec2 q=p-n*bend; vec3 c;
  if(z>.02){ vec2 a=n*bend*.09; c=vec3(chart(q-a,lod).r, chart(q,lod).g, chart(q+a,lod).b); }
  else c=(chart(p,lod)+chart(p+vec2(5,3),lod)+chart(p+vec2(-4,5),lod)+chart(p+vec2(3,-5),lod)+chart(p+vec2(-5,-3),lod))/5.;
  c=mix(c*1.08, uCard, uFill);
  float up=dot(n, normalize(vec2(-.45,-.9))), rim=smoothstep(2.4,.2,inside), glint=pow(abs(up),2.5);
  c+=rim*(.16+.75*glint)*mix(.55,1.,uLight); c+=smoothstep(26.,0.,inside)*max(up,0.)*.10; c-=smoothstep(20.,0.,inside)*max(-up,0.)*.06*(1.-uLight);
  float a=clamp(.5-e*uDpr*.5,0.,1.)*uShow; color=vec4(clamp(c,0.,1.)*a, a+shadow*(1.-a));
}`;
const NAMES = ['uSize', 'uBox', 'uRadius', 'uDpr', 'uFill', 'uShow', 'uLight', 'uHead', 'uCard', 'uGround'] as const;

/** `null` = prohlížeč to neumí, rozhovor se pak hýbe jako plná karta. */
export function createMentorGlass(canvas: HTMLCanvasElement): MentorGlass | null {
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [kind, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(kind);
    if (!shader) return null;
    gl.shaderSource(shader, text); gl.compileShader(shader); gl.attachShader(program, shader); gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { gl.deleteProgram(program); return null; }
  gl.useProgram(program); gl.bindVertexArray(gl.createVertexArray());
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const at = Object.fromEntries(NAMES.map(name => [name, gl.getUniformLocation(program, name)])) as Record<typeof NAMES[number], WebGLUniformLocation | null>;
  return {
    draw(source, shape, look, width, height, dpr) {
      if (gl.isContextLost()) return;
      const w = Math.round(width * dpr), h = Math.round(height * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source); gl.generateMipmap(gl.TEXTURE_2D);
      gl.uniform2f(at.uSize, width, height); gl.uniform4f(at.uBox, shape.x, shape.y, shape.w, shape.h);
      gl.uniform1f(at.uRadius, shape.r); gl.uniform1f(at.uDpr, dpr); gl.uniform1f(at.uFill, look.fill); gl.uniform1f(at.uShow, look.show); gl.uniform1f(at.uLight, look.light ? 1 : 0);
      gl.uniform3f(at.uHead, look.head.x, look.head.y, look.head.r); gl.uniform3fv(at.uCard, look.card); gl.uniform3fv(at.uGround, look.ground);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    free: () => gl.getExtension('WEBGL_lose_context')?.loseContext(),
  };
}
