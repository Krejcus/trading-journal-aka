// Společný základ 3D widgetů: plátno, kamera, popisky a kreslení jen při pohybu.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const ease = (k: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, k)), 3);
export type Label = { at: [number, number, number]; html: string; cls: string };
export type Palette = { up: string; down: string; flat: string; amber: string; card: string; page: string; line: string; cell: string; cellUp: string; cellDown: string; rib: string };
export const PALETTE: Record<'dark' | 'light', Palette> = {
  dark: { up: '#10b981', down: '#f43f5e', flat: '#64748b', amber: '#f59e0b', card: '#0a0f1d', page: '#020617', line: '#64748b', cell: '#0c1326', cellUp: '#0b7354', cellDown: '#8a2340', rib: '#1c2745' },
  light: { up: '#0fa674', down: '#e8395a', flat: '#94a3b8', amber: '#d98806', card: '#ffffff', page: '#f8fafc', line: '#94a3b8', cell: '#e3e9f0', cellUp: '#8adbbd', cellDown: '#f5abb8', rib: '#b9c4d2' },
};

/** Sada kvádrů jedním vykreslením. Hrana má stejné zaoblení bez ohledu na rozměr. */
export class Boxes {
  mesh: THREE.InstancedMesh; bg = { value: new THREE.Color() };
  private size: THREE.InstancedBufferAttribute; private m = new THREE.Matrix4(); private c = new THREE.Color();
  constructor(n: number, radius: number, rough = 0.4, fade = false, matte = false) {
    const g = new RoundedBoxGeometry(1, 1, 1, 2, 0.25); this.size = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage); g.setAttribute('aSize', this.size);
    const mat = matte ? new THREE.MeshLambertMaterial() : new THREE.MeshStandardMaterial({ roughness: rough, metalness: 0.1 }), depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    for (const x of [mat, depth]) x.onBeforeCompile = s => {
      s.vertexShader = `attribute vec3 aSize;\n${fade ? 'varying float vUp;\n' : ''}` + s.vertexShader.replace('#include <begin_vertex>', `float rr = min(${radius.toFixed(3)}, .5 * min(aSize.x, min(aSize.y, aSize.z)));\nvec3 transformed = sign(position) * (aSize * .5 - vec3(rr)) + normalize(position - sign(position) * .25) * rr;${fade ? '\nvUp = transformed.y / max(aSize.y, .001) + .5;' : ''}`);
      if (fade && x === mat) { s.uniforms.uBg = this.bg; s.fragmentShader = 'varying float vUp;\nuniform vec3 uBg;\n' + s.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.rgb = mix(uBg, gl_FragColor.rgb, pow(clamp(vUp, 0., 1.), 1.5));'); }
    };
    mat.customProgramCacheKey = depth.customProgramCacheKey = () => `box-${radius}-${fade}-${matte}`;
    this.mesh = new THREE.InstancedMesh(g, mat, n); this.mesh.customDepthMaterial = depth; this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.mesh.castShadow = !fade;
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3);
  }
  put(i: number, x: number, y: number, z: number, w: number, h: number, d: number) { this.mesh.setMatrixAt(i, this.m.makeTranslation(x, y, z)); this.size.setXYZ(i, w, h, d); this.mesh.instanceMatrix.needsUpdate = this.size.needsUpdate = true; }
  color(i: number, c: string, mix?: string, k = 0) { this.c.set(c); if (mix) this.c.lerp(new THREE.Color(mix), k); this.mesh.setColorAt(i, this.c); this.mesh.instanceColor!.needsUpdate = true; }
  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); this.mesh.dispose(); }
}

export abstract class Stage {
  frames = 0; W = 1; H = 1;
  protected scene = new THREE.Scene(); protected cam = new THREE.PerspectiveCamera(12, 1, 1, 500); protected r: THREE.WebGLRenderer;
  protected key = new THREE.DirectionalLight('#fff', 2.2); protected hemi = new THREE.HemisphereLight('#fff', '#667', 0.7); protected light = false;
  private raf = 0; private ro: ResizeObserver; private els: HTMLElement[] = []; private list: Label[] = [];
  private view = [0, 0, 0, 0, 0, 40]; private viewFrom = [...this.view]; private viewTo = [...this.view]; private viewT = 0; private fresh = true;
  private tilt = [0, 0]; private tiltTo = [0, 0]; private down: { x: number; y: number } | null = null; private seen = true; private io: IntersectionObserver;
  constructor(protected host: HTMLElement, canvas: HTMLCanvasElement, private labels: HTMLElement) {
    this.r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }); this.r.shadowMap.enabled = true; this.r.shadowMap.type = THREE.PCFSoftShadowMap;
    const pm = new THREE.PMREMGenerator(this.r); this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; pm.dispose();
    this.key.castShadow = true; this.key.shadow.mapSize.set(1024, 1024); this.key.shadow.radius = 4; this.key.shadow.bias = -0.0006; this.key.shadow.normalBias = 0.03;
    this.scene.add(this.key, this.key.target, this.hemi); this.measure();
    this.ro = new ResizeObserver(() => { const w = this.W, h = this.H; this.measure(); if (w !== this.W || h !== this.H) this.rebuild(true); }); this.ro.observe(host);
    this.io = new IntersectionObserver(e => { this.seen = e[e.length - 1].isIntersecting; if (this.seen) this.wake(); }); this.io.observe(host);
    host.addEventListener('pointermove', this.move); host.addEventListener('pointerleave', this.leave); host.addEventListener('pointerdown', this.press); host.addEventListener('pointerup', this.release); host.addEventListener('pointercancel', this.leave);
  }
  private measure() { const b = this.host.getBoundingClientRect(); if (b.width < 2) return; this.W = Math.round(b.width); this.H = Math.round(b.height); this.r.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); this.r.setSize(this.W, this.H, false); this.cam.aspect = this.W / this.H; this.cam.updateProjectionMatrix(); }
  dispose() { cancelAnimationFrame(this.raf); this.ro.disconnect(); this.io.disconnect(); this.r.dispose(); this.labels.replaceChildren(); const h = this.host; h.removeEventListener('pointermove', this.move); h.removeEventListener('pointerleave', this.leave); h.removeEventListener('pointerdown', this.press); h.removeEventListener('pointerup', this.release); h.removeEventListener('pointercancel', this.leave); }
  protected abstract rebuild(instant: boolean): void;
  /** Posune animaci widgetu; vrací, jestli se ještě něco hýbe. */
  protected abstract step(now: number): boolean;
  protected abstract over(ray: THREE.Raycaster, x: number, y: number): boolean;
  protected abstract out(): void;
  protected abstract pick(): void;

  protected lamp(min: THREE.Vector3, max: THREE.Vector3, dir = [-0.42, 1, 0.62]) {
    const mid = min.clone().add(max).multiplyScalar(0.5), rad = min.distanceTo(max) / 2 + 0.6, c = this.key.shadow.camera;
    this.key.target.position.copy(mid); this.key.position.copy(mid).add(new THREE.Vector3(...dir).multiplyScalar(rad * 2.4)); c.left = c.bottom = -rad; c.right = c.top = rad; c.near = 0.1; c.far = rad * 6; c.updateProjectionMatrix();
    this.key.intensity = this.light ? 2.5 : 2.2; this.hemi.intensity = this.light ? 1.5 : 0.6; this.scene.environmentIntensity = 0.5;
  }
  protected write(list: Label[], animate: boolean) {
    this.list = list; this.els = list.map(l => { const e = document.createElement('div'); e.className = `lab ${l.cls}`; e.innerHTML = `<span>${l.html}</span>`; return e; });
    this.labels.replaceChildren(...this.els); this.labels.dataset.fade = ''; if (animate && !REDUCED) { void this.labels.offsetWidth; this.labels.dataset.fade = 'in'; }
  }
  /** Kamera tak, aby se kvádr min–max vešel do plátna s okraji v pixelech. */
  protected aim(yaw: number, pitch: number, min: THREE.Vector3, max: THREE.Vector3, pad: { l: number; r: number; t: number; b: number }, instant: boolean) {
    const u = { x0: -1 + (2 * pad.l) / this.W, x1: 1 - (2 * pad.r) / this.W, y0: -1 + (2 * pad.b) / this.H, y1: 1 - (2 * pad.t) / this.H };
    const c = [yaw, pitch, (min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2, 60], v = new THREE.Vector3(), R = new THREE.Vector3(), U = new THREE.Vector3(), tan = Math.tan((this.cam.fov * Math.PI) / 360);
    for (let k = 0; k < 14; k++) {
      this.place(c, 0, 0); let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
      for (let i = 0; i < 8; i++) { v.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).project(this.cam); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
      const grow = Math.max((x1 - x0) / (u.x1 - u.x0), (y1 - y0) / (u.y1 - u.y0)); R.setFromMatrixColumn(this.cam.matrixWorld, 0); U.setFromMatrixColumn(this.cam.matrixWorld, 1);
      const dx = ((x0 + x1) / 2 - ((u.x0 + u.x1) / 2) * grow) * tan * this.cam.aspect * c[5], dy = ((y0 + y1) / 2 - ((u.y0 + u.y1) / 2) * grow) * tan * c[5];
      c[2] += R.x * dx + U.x * dy; c[3] += R.y * dx + U.y * dy; c[4] += R.z * dx + U.z * dy; c[5] *= grow;
    }
    this.viewTo = c; this.viewFrom = this.fresh || instant ? c : [...this.view]; this.viewT = performance.now(); if (this.fresh || instant) this.view = [...c]; this.fresh = false;
  }
  private place(c: number[], a: number, b: number) {
    const yaw = c[0] + a, p = Math.max(0.03, Math.min(1.54, c[1] + b)); this.cam.position.set(c[2] + Math.sin(yaw) * Math.cos(p) * c[5], c[3] + Math.sin(p) * c[5], c[4] + Math.cos(yaw) * Math.cos(p) * c[5]); this.cam.lookAt(c[2], c[3], c[4]); this.cam.updateMatrixWorld();
  }
  wake = () => { if (!this.raf && this.seen) this.raf = requestAnimationFrame(this.loop); };
  private loop = (now: number) => { this.raf = 0; if (this.draw(now)) this.wake(); };
  draw(now: number) {
    let busy = this.step(now); const k = REDUCED ? 1 : Math.min(1, Math.max(0, now - this.viewT) / 1000), e = ease(k); if (k < 1) busy = true;
    this.view = this.viewFrom.map((v, i) => v + (this.viewTo[i] - v) * e);
    for (let i = 0; i < 2; i++) { const d = this.tiltTo[i] - this.tilt[i]; if (Math.abs(d) > 0.0005) { this.tilt[i] += d * 0.12; busy = true; } }
    this.place(this.view, this.tilt[0], this.tilt[1]); this.r.render(this.scene, this.cam); this.frames++;
    const v = new THREE.Vector3(); this.list.forEach((l, i) => { v.set(...l.at).project(this.cam); this.els[i].style.transform = `translate(${(((v.x + 1) / 2) * this.W).toFixed(1)}px,${(((1 - v.y) / 2) * this.H).toFixed(1)}px)`; });
    return busy;
  }
  protected screen(x: number, y: number, z: number) { const v = new THREE.Vector3(x, y, z).project(this.cam); return { x: ((v.x + 1) / 2) * this.W, y: ((1 - v.y) / 2) * this.H }; }
  private ray(e: PointerEvent) { const b = this.host.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, r = new THREE.Raycaster(); r.setFromCamera(new THREE.Vector2((x / b.width) * 2 - 1, 1 - (y / b.height) * 2), this.cam); return this.over(r, x, y); }
  private move = (e: PointerEvent) => { const b = this.host.getBoundingClientRect(); if (!REDUCED) this.tiltTo = [-((e.clientX - b.left) / b.width - 0.5) * 0.07, ((e.clientY - b.top) / b.height - 0.5) * 0.06]; this.host.style.cursor = this.ray(e) ? 'pointer' : ''; this.wake(); };
  private leave = () => { this.tiltTo = [0, 0]; this.down = null; this.out(); this.wake(); };
  private press = (e: PointerEvent) => { this.down = { x: e.clientX, y: e.clientY }; this.ray(e); this.wake(); };
  private release = (e: PointerEvent) => { const d = this.down; this.down = null; if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 9 && this.ray(e)) this.pick(); if (e.pointerType === 'touch') this.leave(); };
}
