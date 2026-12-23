// Jedna scéna pro celý dashboard: každý obchod je kostka a každé zobrazení je jen jiné rozestavení
// těch samých kostek. Kreslí se jen při pohybu; v klidu scéna nestojí žádný výkon.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { SETUPS, SLOTS, TRADES, clock, fmt, val, type Trade, type Unit } from './data';

export type View = 'curve' | 'calendar' | 'hours' | 'setups' | 'r';
export type SceneState = {
  view: View; unit: Unit; shown: Trade[]; removed: Set<number>; lit: Set<number> | null; month: number;
  selected: number | null; light: boolean; padRight: number;
};
type Label = { x: number; y: number; z: number; html: string; cls: string };
type Tile = { x: number; z: number; w: number; d: number; sum: number | null; key: string };
type Layout = { put: Map<number, number[]>; labels: Label[]; lines: number[]; tiles: Tile[]; yaw: number; pitch: number; floor: number; min: THREE.Vector3; max: THREE.Vector3 };

const N = TRADES.length, S = 9; // x, y, z, šířka, výška, hloubka, ztlumení, zvýraznění, sloup pod kostkou
const SHORT = ['led', 'úno', 'bře', 'dub', 'kvě', 'čvn', 'čvc', 'srp', 'zář', 'říj', 'lis', 'pro'];
const REDUCED = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const COLORS = {
  dark: { win: '#1f9e76', loss: '#c43f58', be: '#666b74', dim: '#1d2025', pillar: '#30353d', bg: '#0f1114', line: '#ffffff', lineA: 0.07, tile: '#060708', tileWin: '#06130f', tileLoss: '#15090d', shadow: 0.5, key: 2.3, fill: 0.6, env: 0.5 },
  light: { win: '#199a70', loss: '#cf4660', be: '#9aa1ab', dim: '#c3c8cf', pillar: '#c3c9d1', bg: '#ffffff', line: '#11151a', lineA: 0.09, tile: '#d3d6db', tileWin: '#b4d6c9', tileLoss: '#e6bfc7', shadow: 0.1, key: 1.8, fill: 0.9, env: 0.5 },
};

export class CubeScene {
  onHover: (t: Trade | null, x: number, y: number) => void = () => {};
  onPick: (t: Trade) => void = () => {};
  onDay: (key: string) => void = () => {};
  frames = 0;
  private r: THREE.WebGLRenderer; private scene = new THREE.Scene(); private cam = new THREE.PerspectiveCamera(9, 1, 1, 600);
  private mesh: THREE.InstancedMesh; private size: THREE.InstancedBufferAttribute; private pillars: THREE.InstancedMesh; private pillarSize: THREE.InstancedBufferAttribute; private tiles: THREE.InstancedMesh; private tileSize: THREE.InstancedBufferAttribute;
  private lines: THREE.LineSegments; private floor: THREE.Mesh; private key = new THREE.DirectionalLight('#fff', 2); private hemi = new THREE.HemisphereLight('#fff', '#667', 1);
  private from = new Float32Array(N * S); private cur = new Float32Array(N * S); private to = new Float32Array(N * S); private delay = new Float32Array(N);
  private t0 = 0; private dur = 1; private bump = 0; private moving = false; private raf = 0; private st: SceneState | null = null; private lay: Layout | null = null;
  private camFrom = [0, 0, 0, 0, 0, 40]; private camCur = [0, 0, 0, 0, 0, 40]; private camTo = [0, 0, 0, 0, 0, 40];
  private tilt = [0, 0]; private tiltTo = [0, 0]; private hover: number | null = null; private hoverDay: string | null = null; private labelEls: HTMLElement[] = [];
  private bg = { value: new THREE.Color() }; private W = 1; private H = 1; private ro: ResizeObserver; private first = true; private down: { x: number; y: number } | null = null;

  constructor(private host: HTMLElement, private canvas: HTMLCanvasElement, private labels: HTMLElement) {
    this.r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.r.shadowMap.enabled = true; this.r.shadowMap.type = THREE.PCFSoftShadowMap; this.r.toneMapping = THREE.NoToneMapping;
    const pm = new THREE.PMREMGenerator(this.r); this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; pm.dispose();
    const box = (n: number, rough: number, radius: number): [THREE.InstancedMesh, THREE.InstancedBufferAttribute] => {
      const g = new RoundedBoxGeometry(1, 1, 1, 2, 0.25), a = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
      a.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aSize', a);
      const mat = new THREE.MeshStandardMaterial({ roughness: rough, metalness: 0.12 }), depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      // Hrana má pořád stejné zaoblení, ať je kostka jakkoli vysoká (měřítko matice by ji protáhlo).
      for (const m of [mat, depth]) m.onBeforeCompile = s => {
        s.vertexShader = 'attribute vec3 aSize;\n' + s.vertexShader.replace('#include <begin_vertex>', `float rr = min(${radius.toFixed(3)}, .5 * min(aSize.x, min(aSize.y, aSize.z)));\nvec3 transformed = sign(position) * (aSize * .5 - vec3(rr)) + normalize(position - sign(position) * .25) * rr;`);
      };
      const mesh = new THREE.InstancedMesh(g, mat, n); mesh.customDepthMaterial = depth; mesh.frustumCulled = false;
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
      mesh.instanceColor.array.fill(1); return [mesh, a];
    };
    [this.mesh, this.size] = box(N, 0.36, 0.035); this.mesh.castShadow = this.mesh.receiveShadow = true;
    [this.pillars, this.pillarSize] = box(N, 0.85, 0.001); this.pillars.receiveShadow = true;
    // Sloup se směrem k podlaze rozplývá do barvy karty, jako výplň pod křivkou.
    const pm2 = this.pillars.material as THREE.MeshStandardMaterial, base = pm2.onBeforeCompile;
    pm2.onBeforeCompile = (sh, rd) => {
      base.call(pm2, sh, rd); sh.uniforms.uBg = this.bg;
      sh.vertexShader = 'varying float vUp;\n' + sh.vertexShader.replace('* rr;', '* rr;\nvUp = transformed.y / max(aSize.y, .001) + .5;');
      sh.fragmentShader = 'varying float vUp;\nuniform vec3 uBg;\n' + sh.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.rgb = mix(uBg, gl_FragColor.rgb, pow(clamp(vUp, 0., 1.), 1.5));');
    };
    [this.tiles, this.tileSize] = box(31, 0.9, 0.06); this.tiles.receiveShadow = true; this.tiles.count = 0; (this.tiles.material as THREE.MeshStandardMaterial).envMapIntensity = 0.25;
    this.lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ transparent: true }));
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.ShadowMaterial({ transparent: true })); this.floor.rotation.x = -Math.PI / 2; this.floor.receiveShadow = true;
    this.key.castShadow = true; this.key.shadow.mapSize.set(2048, 2048); this.key.shadow.radius = 5; this.key.shadow.bias = -0.0004; this.key.shadow.normalBias = 0.03;
    this.scene.add(this.mesh, this.pillars, this.tiles, this.lines, this.floor, this.key, this.key.target, this.hemi);
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(host);
    host.addEventListener('pointermove', this.move); host.addEventListener('pointerleave', this.leave);
    host.addEventListener('pointerdown', this.press); host.addEventListener('pointerup', this.release);
    const r = host.getBoundingClientRect(); this.W = Math.max(1, r.width); this.H = Math.max(1, r.height); this.fit();
  }
  dispose() {
    cancelAnimationFrame(this.raf); this.ro.disconnect(); this.r.dispose();
    this.host.removeEventListener('pointermove', this.move); this.host.removeEventListener('pointerleave', this.leave);
    this.host.removeEventListener('pointerdown', this.press); this.host.removeEventListener('pointerup', this.release);
    this.labels.replaceChildren();
  }

  private fit() { this.r.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); this.r.setSize(this.W, this.H, false); this.cam.aspect = this.W / this.H; this.cam.updateProjectionMatrix(); }
  private resize() {
    const r = this.host.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || (Math.abs(r.width - this.W) < 1 && Math.abs(r.height - this.H) < 1)) return;
    this.W = r.width; this.H = r.height; this.fit(); if (this.st) this.set(this.st, true);
  }

  /** Nový stav: spočítá cílové rozestavení a kostky se do něj z aktuálního místa rozletí. */
  set(s: SceneState, instant = false) {
    const old = this.st; this.st = s; const lay = this.lay = this.layout(s), c = COLORS[s.light ? 'light' : 'dark'];
    const flew = !old || old.view !== s.view, big = flew || old!.shown !== s.shown || old!.removed !== s.removed || old!.month !== s.month || old!.unit !== s.unit, refit = !!old && old.padRight !== s.padRight;
    TRADES.forEach((t, i) => {
      const p = lay.put.get(t.id), o = i * S, gone = s.removed.has(t.id);
      this.to[o + 8] = 0;
      if (p) this.to.set(p, o);
      else if (gone && old && !old.removed.has(t.id)) { this.to[o] = this.cur[o]; this.to[o + 1] = lay.floor - 3; this.to[o + 2] = this.cur[o + 2] + 5; this.to[o + 3] = this.to[o + 4] = this.to[o + 5] = 0; }
      else { this.to[o + 3] = this.to[o + 4] = this.to[o + 5] = 0; if (!old) { this.to[o + 1] = lay.floor; } }
      this.to[o + 6] = (s.lit && !s.lit.has(t.id)) || (s.selected !== null && s.selected !== t.id && s.view !== 'calendar') ? (s.lit ? 1 : 0.4) : 0;
      this.to[o + 7] = s.selected === t.id ? 1 : 0;
      if (s.selected === t.id && p) this.to[o + 2] += s.view === 'calendar' ? 0 : 0.9;
      this.delay[i] = big ? (i / N) * (this.first ? 0.45 : 0.3) : 0;
    });
    if (this.first) { // příchod: kostky dopadnou zleva doprava na svá místa
      this.cur.set(this.to); for (let i = 0; i < N; i++) { this.cur[i * S + 1] += 9 + (i % 7) * 0.5; this.cur[i * S + 4] *= 0.2; }
    }
    this.camTo = this.frame(lay, s); if (this.first) { this.camCur = [...this.camTo]; this.camCur[0] -= 0.22; this.camCur[5] *= 1.12; }
    this.from.set(this.cur); this.camFrom = [...this.camCur]; this.t0 = performance.now(); this.bump = flew && !this.first ? 2.2 : 0;
    this.dur = instant || REDUCED ? 1 : this.first ? 1700 : big ? 1250 : refit ? 650 : 420;
    if (big || refit || instant || old!.light !== s.light) this.furnish(lay, c, big && !instant);
    this.first = false; this.moving = true; this.paint(c); this.wake();
  }
  /** Okamžité překreslení (přepnutí motivu si stránku fotí hned po změně). */
  now() { this.draw(performance.now()); }

  private furnish(lay: Layout, c: typeof COLORS.dark, fade: boolean) {
    const g = this.lines.geometry; g.setAttribute('position', new THREE.Float32BufferAttribute(lay.lines, 3)); g.computeBoundingSphere();
    this.lines.visible = lay.lines.length > 0; const lm = this.lines.material as THREE.LineBasicMaterial; lm.color.set(c.line); lm.opacity = c.lineA;
    this.floor.position.y = lay.floor - 0.02; (this.floor.material as THREE.ShadowMaterial).opacity = c.shadow;
    this.hemi.intensity = c.fill; this.key.intensity = c.key; this.scene.environmentIntensity = c.env;
    const m = new THREE.Matrix4(), col = new THREE.Color(); (this.pillars.material as THREE.MeshStandardMaterial).color.set(c.pillar); this.bg.value.setStyle(c.bg, THREE.LinearSRGBColorSpace); this.tiles.count = lay.tiles.length;
    lay.tiles.forEach((t, i) => {
      m.makeTranslation(t.x, lay.floor - 0.06, t.z); this.tiles.setMatrixAt(i, m); this.tileSize.setXYZ(i, t.w, 0.12, t.d);
      this.tiles.setColorAt(i, col.set(t.sum === null || t.sum === 0 ? c.tile : t.sum > 0 ? c.tileWin : c.tileLoss));
    });
    this.tiles.instanceMatrix.needsUpdate = this.tileSize.needsUpdate = true; if (this.tiles.instanceColor) this.tiles.instanceColor.needsUpdate = true;
    const mid = lay.min.clone().add(lay.max).multiplyScalar(0.5), rad = lay.min.distanceTo(lay.max) / 2 + 1.5, sc = this.key.shadow.camera;
    this.key.target.position.copy(mid); this.key.position.copy(mid).add(new THREE.Vector3(-0.42, 1, 0.62).multiplyScalar(rad * 2.6));
    sc.left = sc.bottom = -rad; sc.right = sc.top = rad; sc.near = 0.1; sc.far = rad * 5; sc.updateProjectionMatrix();
    this.labelEls = lay.labels.map(l => { const e = document.createElement('div'); e.className = `lab ${l.cls}`; e.innerHTML = `<span>${l.html}</span>`; return e; });
    this.labels.replaceChildren(...this.labelEls); this.labels.dataset.fade = '';
    if (fade && !REDUCED) { void this.labels.offsetWidth; this.labels.dataset.fade = 'in'; }
  }

  private paint(c: typeof COLORS.dark) {
    const a = new THREE.Color(), dim = new THREE.Color(c.dim), white = new THREE.Color('#fff');
    TRADES.forEach((t, i) => { const o = i * S; a.set(t.r > 0 ? c.win : t.r < 0 ? c.loss : c.be).lerp(dim, this.cur[o + 6] * 0.92).lerp(white, this.hover === t.id ? 0.35 : this.cur[o + 7] * 0.12); this.mesh.setColorAt(i, a); });
    this.mesh.instanceColor!.needsUpdate = true;
  }

  private wake() { if (!this.raf) this.raf = requestAnimationFrame(this.loop); }
  private loop = (now: number) => { this.raf = 0; if (this.draw(now)) this.wake(); };
  private draw(now: number): boolean {
    if (!this.st || !this.lay) return false;
    const m = new THREE.Matrix4(), T = Math.max(0, now - this.t0) / this.dur; let busy = false;
    if (this.moving) {
      for (let i = 0; i < N; i++) {
        const raw = clamp((T - this.delay[i]) / (1 - this.delay[i]), 0, 1), k = this.dur === 1 ? 1 : ease(raw), o = i * S;
        if (raw < 1) busy = true;
        for (let j = 0; j < S; j++) this.cur[o + j] = this.from[o + j] + (this.to[o + j] - this.from[o + j]) * k;
        const lift = this.bump && this.dur > 1 ? Math.sin(Math.PI * k) * this.bump * (0.6 + (i % 5) * 0.2) : 0;
        m.makeTranslation(this.cur[o], this.cur[o + 1], this.cur[o + 2] + lift); this.mesh.setMatrixAt(i, m);
        const low = this.cur[o + 1] - this.cur[o + 4] / 2, ph = Math.max(0, (low + 0.05) * this.cur[o + 8]);
        m.makeTranslation(this.cur[o], low - ph / 2, this.cur[o + 2] + lift); this.pillars.setMatrixAt(i, m);
        this.pillarSize.setXYZ(i, ph > 0.02 ? this.cur[o + 3] / (this.cur[o + 3] < 0.3 ? 0.9 : 1) : 0, ph, ph > 0.02 ? this.cur[o + 5] : 0);
        this.size.setXYZ(i, Math.max(0, this.cur[o + 3]), Math.max(0, this.cur[o + 4]), Math.max(0, this.cur[o + 5]));
      }
      const ck = this.dur === 1 ? 1 : ease(clamp(T, 0, 1)); if (T < 1) busy = true;
      this.camCur = this.camFrom.map((v, j) => v + (this.camTo[j] - v) * ck);
      this.mesh.instanceMatrix.needsUpdate = this.size.needsUpdate = this.pillars.instanceMatrix.needsUpdate = this.pillarSize.needsUpdate = true; this.paint(COLORS[this.st.light ? 'light' : 'dark']);
      this.moving = busy;
    }
    for (let j = 0; j < 2; j++) { const d = this.tiltTo[j] - this.tilt[j]; if (Math.abs(d) > 0.0004) { this.tilt[j] += d * 0.12; busy = true; } }
    this.place(this.camCur, this.tilt); this.r.render(this.scene, this.cam); this.frames++;
    const v = new THREE.Vector3();
    this.lay.labels.forEach((l, i) => { v.set(l.x, l.y, l.z).project(this.cam); const e = this.labelEls[i]; if (e) e.style.transform = `translate(${((v.x + 1) / 2) * this.W}px,${((1 - v.y) / 2) * this.H}px)`; });
    return busy;
  }
  private place(c: number[], tilt = [0, 0]) {
    const yaw = c[0] + tilt[0], pitch = clamp(c[1] + tilt[1], 0.02, 1.5);
    this.cam.position.set(c[2] + Math.sin(yaw) * Math.cos(pitch) * c[5], c[3] + Math.sin(pitch) * c[5], c[4] + Math.cos(yaw) * Math.cos(pitch) * c[5]);
    this.cam.lookAt(c[2], c[3], c[4]); this.cam.updateMatrixWorld();
  }
  /** Kamera tak, aby se rozestavení vešlo do volné části plátna i s popisky. */
  private frame(l: Layout, s: SceneState): number[] {
    const pad = { l: this.W < 600 ? 12 : 24, r: (this.W < 600 ? 12 : 24) + s.padRight, t: 24, b: this.W < 600 ? 46 : 54 };
    if (s.view === 'curve') pad.l += this.W < 600 ? 26 : 34;
    if (s.view === 'calendar') { pad.b = 16; pad.t = 20; }
    const u = { x0: -1 + (2 * pad.l) / this.W, x1: 1 - (2 * pad.r) / this.W, y0: -1 + (2 * pad.b) / this.H, y1: 1 - (2 * pad.t) / this.H };
    const c = [l.yaw, l.pitch, (l.min.x + l.max.x) / 2, (l.min.y + l.max.y) / 2, (l.min.z + l.max.z) / 2, 40], v = new THREE.Vector3(), keep = [...this.camCur];
    const right = new THREE.Vector3(), up = new THREE.Vector3(), tan = Math.tan((this.cam.fov * Math.PI) / 360);
    for (let k = 0; k < 14; k++) {
      this.place(c); let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
      for (let i = 0; i < 8; i++) { v.set(i & 1 ? l.max.x : l.min.x, i & 2 ? l.max.y : l.min.y, i & 4 ? l.max.z : l.min.z).project(this.cam); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
      const grow = Math.max((x1 - x0) / (u.x1 - u.x0), (y1 - y0) / (u.y1 - u.y0));
      right.setFromMatrixColumn(this.cam.matrixWorld, 0); up.setFromMatrixColumn(this.cam.matrixWorld, 1);
      const dx = ((x0 + x1) / 2 - ((u.x0 + u.x1) / 2) * grow) * tan * this.cam.aspect * c[5], dy = ((y0 + y1) / 2 - ((u.y0 + u.y1) / 2) * grow) * tan * c[5];
      c[2] += right.x * dx + up.x * dy; c[3] += right.y * dx + up.y * dy; c[4] += right.z * dx + up.z * dy; c[5] *= grow;
    }
    this.place(keep, this.tilt); return c;
  }

  // ── rozestavení ───────────────────────────────────────────────────────────
  private layout(s: SceneState): Layout {
    const ts = s.shown.filter(t => !s.removed.has(t.id)), put = new Map<number, number[]>(), labels: Label[] = [], lines: number[] = [], tiles: Tile[] = [];
    const aspect = Math.max(0.6, (this.W - s.padRight) / this.H), L = (yaw: number, pitch: number, floor: number, min: number[], max: number[]): Layout => ({ put, labels, lines, tiles, yaw, pitch, floor, min: new THREE.Vector3(...min), max: new THREE.Vector3(...max) });
    const tone = (v: number) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
    if (!ts.length && s.view !== 'calendar') return L(0.2, 0.25, 0, [-5, 0, -1], [5, 5, 1]);

    if (s.view === 'curve') {
      const W = 9 * clamp(aspect, 0.9, 2.6), step = Math.min(W / Math.max(1, ts.length), 1.7), x0 = (-step * ts.length) / 2, D = clamp(step * 5, 1.2, 1.7);
      let c = 0, lo = 0, hi = 0; for (const t of ts) { c += val(t, s.unit); lo = Math.min(lo, c); hi = Math.max(hi, c); }
      const k = 8 / Math.max(hi - lo, 1e-6); c = 0; let month = -1, lastX = -99; const many = ts.length > 60;
      ts.forEach((t, i) => {
        const v = val(t, s.unit), a = c, x = x0 + (i + 0.5) * step; c += v; const h = Math.max(Math.abs(v) * k, 0.07);
        put.set(t.id, [x, ((a + c) / 2 - lo) * k, 0, Math.max(step * 0.9, 0.03), h, D, 0, 0, 1]);
        const name = many ? SHORT[t.m] : `${t.d}. ${t.m + 1}.`, tag = many ? t.m : t.day;
        if (tag !== month) { month = tag; if (x - lastX > W / (this.W / (many ? 34 : 44))) { labels.push({ x, y: 0, z: D / 2, html: name, cls: 'below' }); lastX = x; } }
      });
      const raw = (hi - lo) / 4 || 1, p = Math.pow(10, Math.floor(Math.log10(raw))), nice = [1, 2, 5, 10].map(q => q * p).find(q => q >= raw)!, X = (step * ts.length) / 2 + 0.3;
      for (let g = Math.ceil(lo / nice) * nice; g <= hi + 1e-6; g += nice) { const y = (g - lo) * k; lines.push(-X, y, -D / 2, X, y, -D / 2, -X, y, -D / 2, -X, y, D / 2); labels.push({ x: -X, y, z: D / 2, html: s.unit === 'usd' && Math.abs(g) >= 1000 ? `$${(g / 1000).toLocaleString('cs-CZ')}k` : fmt(g, s.unit, false).replace(',0', ''), cls: 'axis' }); }
      return L(-0.2, 0.22, -0.05, [-X, 0, -D / 2], [X, 8, D / 2]);
    }

    if (s.view === 'calendar') {
      const first = new Date(Date.UTC(2026, s.month, 1)), lead = (first.getUTCDay() + 6) % 7, days = new Date(Date.UTC(2026, s.month + 1, 0)).getUTCDate();
      const zs = this.W / this.H < 1.4 ? 2.5 : 1.75, cell = (m: number, d: number) => { const f = (new Date(Date.UTC(2026, m, 1)).getUTCDay() + 6) % 7, n = f + d - 1, row = Math.floor(n / 7) - (f > 4 ? 1 : 0); return { x: ((n % 7) - 2) * 2.3, z: (row - 2) * zs + (m - s.month) * zs * 6.3 }; };
      const mine = ts.filter(t => t.m === s.month), day = new Map<string, Trade[]>(); for (const t of mine) day.set(t.key, [...(day.get(t.key) ?? []), t]);
      const tall = Math.max(4, ...[...day.values()].map(a => a.reduce((q, t) => q + Math.abs(t.r), 0))), k = 1.25 / tall; let zMax = 0;
      for (const t of ts) if (t.m !== s.month) { const c = cell(t.m, t.d); put.set(t.id, [c.x, 0, c.z, 0, 0, 0]); }
      for (let d = 1; d <= days; d++) {
        if ((lead + d - 1) % 7 > 4) continue;
        const c = cell(s.month, d), a = day.get(`${s.month}-${d}`), sum = a ? a.reduce((q, t) => q + val(t, s.unit), 0) : null; zMax = Math.max(zMax, c.z);
        tiles.push({ x: c.x, z: c.z, w: 2.18, d: zs - 0.12, sum, key: `${s.month}-${d}` });
        let y = 0; a?.forEach(t => { const h = Math.max(Math.abs(t.r) * k, 0.1); put.set(t.id, [c.x + 0.52, y + h / 2, c.z - (zs - 1.65) / 2, 0.8, h - 0.02, 0.8]); y += h; });
        labels.push({ x: c.x - 1.0, y: 0, z: c.z + zs / 2 - 0.15, html: `<b>${d}</b>${sum === null ? '' : `<i class="${tone(sum)}">${fmt(sum, s.unit)}</i>`}`, cls: 'day' });
      }
      ['po', 'út', 'st', 'čt', 'pá'].forEach((n, i) => labels.push({ x: (i - 2) * 2.3, y: 0, z: -2 * zs - zs / 2 - 0.38, html: n, cls: 'mid' }));
      return L(0, 1.0, 0, [-5.75, 0, -2.5 * zs - 0.55], [5.75, 0.9, Math.max(zMax, 2 * zs) + zs / 2]);
    }

    if (s.view === 'hours' || s.view === 'setups') {
      const cols = s.view === 'hours'
        ? SLOTS.map((x, i) => ({ name: clock(x), gap: i > 3 ? 0.55 : 0, ts: ts.filter(t => t.min >= x && t.min < x + 30) }))
        : SETUPS.map(n => ({ name: n, gap: 0, ts: ts.filter(t => t.setup === n) }));
      const sumR = (a: Trade[], sign: number) => a.reduce((q, t) => q + Math.max(0, sign * val(t, s.unit)), 0), extra = s.view === 'hours' ? 0.55 : 0;
      const up = Math.max(...cols.map(c => sumR(c.ts, 1)), 1e-6), down = Math.max(...cols.map(c => sumR(c.ts, -1)), 0), k = 8 / (up + down), base = down * k;
      const pitch = clamp((8.6 * aspect) / (cols.length + extra), 1.15, 3.1), w = pitch * 0.52, D = Math.min(w, 1.5), total = (cols.length + extra) * pitch;
      const short = (v: number) => (this.W < 600 && s.unit === 'usd' && Math.abs(v) >= 1000 ? `${v < 0 ? '−' : ''}$${(Math.abs(v) / 1000).toLocaleString('cs-CZ', { maximumFractionDigits: 1 })}k` : fmt(v, s.unit));
      cols.forEach((c, i) => {
        const x = -total / 2 + (i + 0.5 + c.gap) * pitch; let a = base + 0.03, b = base - 0.03;
        // Obchody mimo plán leží nejdál od základny, ať je vidět, co přidaly.
        for (const t of [...c.ts].sort((p, q) => Number(p.off) - Number(q.off))) {
          const h = Math.max(Math.abs(val(t, s.unit)) * k, 0.045), g = Math.min(0.014, h * 0.16);
          if (t.r >= 0) { put.set(t.id, [x, a + h / 2, 0, w, h - g, D]); a += h; } else { put.set(t.id, [x, b - h / 2, 0, w, h - g, D]); b -= h; }
        }
        const net = c.ts.reduce((q, t) => q + val(t, s.unit), 0);
        labels.push({ x, y: 0, z: D / 2, html: `${this.W < 600 ? c.name.replace(' FVG', '') : c.name}<i class="${tone(net)}">${c.ts.length ? short(net) : 'nic'}</i>`, cls: `below col${this.W < 900 ? ' tight' : ''}` });
      });
      lines.push(-total / 2, base, -D / 2, total / 2, base, -D / 2, -total / 2, base, D / 2, total / 2, base, D / 2, -total / 2, base, -D / 2, -total / 2, base, D / 2, total / 2, base, -D / 2, total / 2, base, D / 2);
      if (s.view === 'hours') { labels.push({ x: -total / 2 + 2 * pitch, y: 8.75, z: 0, html: 'Londýn', cls: 'mid head' }, { x: -total / 2 + (5.5 + 0.55) * pitch, y: 8.75, z: 0, html: 'New York', cls: 'mid head' }); }
      return L(0.26, 0.24, -0.05, [-total / 2, 0, -D / 2], [total / 2, s.view === 'hours' ? 8.8 : 8, D / 2]);
    }

    const BINS: [string, (r: number) => boolean][] = [['pod −1', r => r < -1], ['−1', r => r === -1], ['−1 až 0', r => r > -1 && r < 0], ['0', r => r === 0], ['do 1,5', r => r > 0 && r < 1.5], ['do 2', r => r >= 1.5 && r < 2], ['do 2,5', r => r >= 2 && r < 2.5], ['do 3', r => r >= 2.5 && r < 3], ['nad 3', r => r >= 3]];
    const groups = BINS.map(([name, f]) => ({ name, ts: ts.filter(t => f(t.r)) })), row = aspect > 1.4 ? 3 : 2, deep = 2, most = Math.max(...groups.map(g => Math.ceil(g.ts.length / (row * deep))), 1);
    const u = Math.min((8.6 * aspect) / (BINS.length * (row + 1)), 8 / most, 0.8), H = most * u, pitch = (row + 1) * u, total = BINS.length * pitch;
    groups.forEach((g, i) => {
      const x = -total / 2 + (i + 0.5) * pitch;
      g.ts.forEach((t, n) => put.set(t.id, [x + ((n % row) - (row - 1) / 2) * u, (Math.floor(n / (row * deep)) + 0.5) * u, (0.5 - (Math.floor(n / row) % deep)) * u, u * 0.93, u * 0.93, u * 0.93]));
      labels.push({ x, y: 0, z: u, html: `${g.name}<i>${g.ts.length}×</i>`, cls: 'below col' });
    });
    lines.push(-total / 2, 0, u * 1.15, total / 2, 0, u * 1.15);
    return L(0.26, 0.28, 0, [-total / 2, 0, -u], [total / 2, H, u]);
  }

  // ── ukazatel ──────────────────────────────────────────────────────────────
  private hit(e: PointerEvent): { trade: number | null; day: string | null } {
    const s = this.st!, l = this.lay!, b = this.host.getBoundingClientRect(), none = { trade: null, day: null };
    const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2), this.cam);
    const p = new THREE.Vector3();
    if (s.view === 'curve') { // úzké kostky: stačí mířit na místo na ose
      if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), p) || p.y < -0.8 || p.y > 9) return none;
      let best: number | null = null, d = 0.5; for (const [id, q] of l.put) { const x = Math.abs(q[0] - p.x) - q[3] / 2; if (x < d) { d = x; best = id; } } return { trade: best, day: null };
    }
    const box = new THREE.Box3(), lo = new THREE.Vector3(), hi = new THREE.Vector3(), g = e.pointerType === 'touch' ? 0.12 : 0.02; let best: number | null = null, d = Infinity;
    for (const [id, q] of l.put) {
      if (!q[3]) continue; lo.set(q[0] - q[3] / 2 - g, q[1] - q[4] / 2 - 0.02, q[2] - q[5] / 2 - g); hi.set(q[0] + q[3] / 2 + g, q[1] + q[4] / 2 + 0.02, q[2] + q[5] / 2 + g);
      if (ray.ray.intersectBox(box.set(lo, hi), p)) { const q2 = p.distanceTo(ray.ray.origin); if (q2 < d) { d = q2; best = id; } }
    }
    if (s.view !== 'calendar') return { trade: best, day: null };
    if (best !== null) return { trade: best, day: TRADES[best].key };
    if (ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p)) { const t = l.tiles.find(q => q.sum !== null && Math.abs(q.x - p.x) < q.w / 2 && Math.abs(q.z - p.z) < q.d / 2); if (t) return { trade: null, day: t.key }; }
    return none;
  }
  private move = (e: PointerEvent) => {
    if (!this.st || e.pointerType === 'touch') return;
    const b = this.host.getBoundingClientRect(); if (!REDUCED) this.tiltTo = [-((e.clientX - b.left) / b.width - 0.5) * 0.16, ((e.clientY - b.top) / b.height - 0.5) * 0.07];
    const h = this.hit(e); this.host.style.cursor = h.trade !== null || h.day ? 'pointer' : '';
    if (h.trade !== this.hover || h.day !== this.hoverDay) { this.hover = h.trade; this.hoverDay = h.day; this.paint(COLORS[this.st.light ? 'light' : 'dark']); }
    this.onHover(h.trade === null ? null : TRADES[h.trade], e.clientX - b.left, e.clientY - b.top); this.wake();
  };
  private leave = () => { this.tiltTo = [0, 0]; this.hover = null; if (this.st) this.paint(COLORS[this.st.light ? 'light' : 'dark']); this.onHover(null, 0, 0); this.wake(); };
  private press = (e: PointerEvent) => { this.down = { x: e.clientX, y: e.clientY }; };
  private release = (e: PointerEvent) => {
    const d = this.down; this.down = null; if (!d || !this.st || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) return;
    const h = this.hit(e); if (h.day) this.onDay(h.day); else if (h.trade !== null) this.onPick(TRADES[h.trade]);
  };
}
