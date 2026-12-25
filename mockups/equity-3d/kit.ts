import * as THREE from 'three';

export interface Pose { eye: THREE.Vector3; look: THREE.Vector3; up: THREE.Vector3; fov: number; fog: number }
export const pose = (): Pose => ({ eye: new THREE.Vector3(), look: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), fov: 60, fog: 0 });
/** Jeden 3D svět. `p` = pořadí obchodu, i neceločíselné. */
export interface World {
  scene: THREE.Scene;
  /** Pohled čistě zepředu: stejný tvar jako graf ve widgetu. */
  front(out: Pose, aspect: number): void;
  ride(out: Pose, p: number, aspect: number, now: number): void;
  around(out: Pose, angle: number, aspect: number): void;
  /** Rychlost průjezdu v místě `p`, 1 = běžná. */
  pace(p: number): number;
  update(p: number, now: number, fog: number, riding: boolean): void;
  /** Místo obchodu v prostoru, pro klepnutí. */
  spot(i: number, out: THREE.Vector3): THREE.Vector3;
  bloom: number;
  /** Filmové barvy (západ slunce), jinak čisté. */
  film?: boolean;
}

export const UP = new THREE.Color('#19d493'), DOWN = new THREE.Color('#ff3f63'), GOLD = new THREE.Color('#ffc24a');
export const noise = (i: number, salt = 0) => { const v = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453; return v - Math.floor(v); };
export const smooth = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Nápis jako plocha, která se vždy natočí ke kameře. */
export const label = (text: string, color: string, height: number, weight = 700): THREE.Sprite => {
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d')!, font = `${weight} 88px Inter, system-ui, -apple-system, sans-serif`;
  ctx.font = font; canvas.width = Math.ceil(ctx.measureText(text).width) + 24; canvas.height = 112;
  ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 9; ctx.font = font; ctx.fillStyle = color; ctx.textBaseline = 'middle'; ctx.lineWidth = 7; ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(6,10,16,.5)'; ctx.strokeText(text, 12, 58); ctx.fillText(text, 12, 58);
  const map = new THREE.CanvasTexture(canvas); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false }));
  sprite.scale.set((height * canvas.width) / canvas.height, height, 1); return sprite;
};
/** Totéž, ale napevno v prostoru (nápisy na zemi). */
export const plate = (text: string, color: string, height: number): THREE.Mesh => {
  const { material, scale } = label(text, color, height), mesh = new THREE.Mesh(new THREE.PlaneGeometry(scale.x, scale.y), new THREE.MeshBasicMaterial({ map: material.map, transparent: true, depthWrite: false }));
  return mesh;
};

const SKY_VERT = 'varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }';
export const sky = (frag: string, uniforms: Record<string, THREE.IUniform> = {}): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 24), new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: `varying vec3 vDir;\nuniform float uTime;\n${frag}`, uniforms: { uTime: { value: 0 }, ...uniforms }, side: THREE.BackSide, depthWrite: false }));
  mesh.frustumCulled = false; mesh.renderOrder = -10; return mesh;
};
export const HASH = 'float hash(vec3 p){ p = fract(p * vec3(443.897, 441.423, 437.195)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }\nfloat hash2(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }';
export const NIGHT = `${HASH}
float stars(vec3 d, float n){ vec3 g = floor(d * n); vec3 f = fract(d * n) - .5; float h = hash(g); return step(.994, h) * smoothstep(.42, .0, length(f)) * (.4 + .6 * hash(g + 3.)); }
void main(){ vec3 d = normalize(vDir); float h = max(d.y, 0.);
  vec3 c = mix(vec3(.030, .062, .088), vec3(.004, .008, .020), pow(h, .42));
  c += vec3(.02, .115, .10) * exp(-h * 13.) * (.55 + .45 * sin(d.x * 3. + 1.)); c += vec3(.8, .9, 1.) * stars(d, 170.) * smoothstep(.02, .3, d.y);
  if (d.y < 0.) c = mix(vec3(.030, .10, .105) * .6, vec3(.004, .008, .016), min(1., -d.y * 6.));
  gl_FragColor = vec4(pow(c, vec3(1.55)) * 1.25, 1.); }`;

/** Tmavá zem s jemnou sítí, do dálky mizí. */
export const ground = (cell: number): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), new THREE.ShaderMaterial({
    uniforms: { uFog: { value: 0 }, uCell: { value: cell } },
    vertexShader: 'varying vec3 vW; varying vec3 vV; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; vec4 v = viewMatrix * w; vV = v.xyz; gl_Position = projectionMatrix * v; }',
    fragmentShader: `varying vec3 vW; varying vec3 vV; uniform float uFog; uniform float uCell;
      float net(vec2 p, float w){ vec2 g = abs(fract(p - .5) - .5) / max(fwidth(p), vec2(1e-5)); return (1. - min(min(g.x, g.y) / w, 1.)) * (1. - smoothstep(.15, .5, max(fwidth(p).x, fwidth(p).y))); }
      void main(){ float vD = length(vV); vec3 c = vec3(.006, .012, .022) + vec3(.03, .085, .10) * net(vW.xz / uCell, 1.2) * 1.5 + vec3(.05, .13, .145) * net(vW.xz / (uCell * 5.), 1.4) * 1.9;
        float f = 1. - exp(-pow(vD * max(uFog, .00035), 2.)); gl_FragColor = vec4(pow(mix(c, vec3(.030, .085, .092), f), vec3(1.55)) * 1.25, 1.); }`,
  }));
  mesh.rotation.x = -Math.PI / 2; return mesh;
};

/** Poletující prach kolem dráhy: dává pocit rychlosti. */
export const motes = (amount: number, place: (i: number, out: THREE.Vector3) => void, color: string, size: number): THREE.Points => {
  const spots = new Float32Array(amount * 3), v = new THREE.Vector3();
  for (let i = 0; i < amount; i++) { place(i, v); v.toArray(spots, i * 3); }
  const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.BufferAttribute(spots, 3));
  return new THREE.Points(geometry, new THREE.PointsMaterial({ color, size, transparent: true, opacity: 0.55, depthWrite: false, sizeAttenuation: true }));
};
export const freeScene = (scene: THREE.Scene) => scene.traverse(item => {
  const mesh = item as THREE.Mesh; mesh.geometry?.dispose?.();
  for (const material of [mesh.material].flat()) if (material) { (material as THREE.MeshBasicMaterial).map?.dispose?.(); material.dispose(); }
});
