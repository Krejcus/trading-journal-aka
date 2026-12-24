// Equity křivka: čtyři podoby stejných dat. Osa, výchozí zůstatek i popisky zůstávají jako dnes.
import * as THREE from 'three';
import type { Trade } from '../dash-3d/data';
import { Boxes, PALETTE, REDUCED, Stage, ease, type Label } from './stage';

export type EquityView = 'blocks' | 'ribbon' | 'paths' | 'holo';
export const START = 50000;
const SHORT = ['led', 'úno', 'bře', 'dub', 'kvě', 'čvn', 'čvc', 'srp', 'zář', 'říj', 'lis', 'pro'];
export const usd = (v: number, sign = true) => `${v < 0 ? '-' : sign && Math.round(v) !== 0 ? '+' : ''}$${Math.round(Math.abs(v)).toLocaleString('en-US')}`;

export class EquityStage extends Stage {
  onHover: (i: number | null, x: number, y: number) => void = () => {}; onPick: (i: number) => void = () => {};
  private ts: Trade[] = []; private kind: EquityView = 'ribbon'; private g = new THREE.Group(); private anim: ((k: number) => void)[] = []; private t0 = 0; private playing = false;
  private X: number[] = []; private Y: number[] = []; private D = 1; private hover: number | null = null; private boxes: Boxes | null = null; private pillars: Boxes | null = null;
  private marker = new THREE.Group(); private dot: THREE.Mesh; private stem: THREE.Mesh; private free: (() => void)[] = [];
  constructor(host: HTMLElement, canvas: HTMLCanvasElement, labels: HTMLElement) {
    super(host, canvas, labels); this.cam.fov = 11;
    this.dot = new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 14), new THREE.MeshBasicMaterial({ depthTest: false })); this.stem = new THREE.Mesh(new THREE.BoxGeometry(0.018, 1, 0.018), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, depthTest: false }));
    this.dot.renderOrder = this.stem.renderOrder = 9; this.marker.add(this.dot, this.stem); this.marker.visible = false; this.scene.add(this.g, this.marker);
  }
  set(ts: Trade[], kind: EquityView, light: boolean) { const same = this.ts === ts && this.kind === kind; this.ts = ts; this.kind = kind; this.light = light; this.rebuild(same); }

  private mesh(pos: number[], col: number[], mat: THREE.Material, parts: number, order = 0) {
    const g = new THREE.BufferGeometry(), size = col.length / (pos.length / 3); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, size)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.renderOrder = order; m.frustumCulled = false; this.g.add(m); this.free.push(() => { g.dispose(); mat.dispose(); });
    const n = pos.length / 3, per = n / parts; this.anim.push(k => g.setDrawRange(0, Math.ceil(parts * k) * per)); return m;
  }
  /** Pás křivky do hloubky, pod ním závěs, který se dolů rozplývá. */
  private ribbon(y: number[], z: number, depth: number, color: (i: number) => THREE.Color, veil: number) {
    const top: number[] = [], tc: number[] = [], edge: number[] = [], ec: number[] = [], cur: number[] = [], cc: number[] = [], th = 0.055, f = z + depth / 2, b = z - depth / 2;
    for (let i = 0; i < y.length - 1; i++) {
      const x0 = this.X[i], x1 = this.X[i + 1], a = y[i], c = y[i + 1], q = color(i);
      top.push(x0, a, f, x1, c, f, x1, c, b, x0, a, f, x1, c, b, x0, a, b); edge.push(x0, a - th, f, x1, c - th, f, x1, c + th * 0.3, f, x0, a - th, f, x1, c + th * 0.3, f, x0, a + th * 0.3, f);
      cur.push(x0, 0, f, x1, 0, f, x1, c - th, f, x0, 0, f, x1, c - th, f, x0, a - th, f);
      for (let j = 0; j < 6; j++) { tc.push(q.r, q.g, q.b); ec.push(q.r, q.g, q.b); } for (const [h, m] of [[0, 0], [0, 0], [c, 1], [0, 0], [c, 1], [a, 1]]) cc.push(q.r, q.g, q.b, m * (0.35 + 0.65 * Math.min(1, h / 8)) * veil);
    }
    const n = y.length - 1; const t = this.mesh(top, tc, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.34, metalness: 0.15 }), n, 2); t.castShadow = false;
    this.mesh(cur, cc, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false }), n, 3); this.mesh(edge, ec, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), n, 4);
  }
  private lines(p: number[], color: string, opacity: number, order = 0) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity }), l = new THREE.LineSegments(g, m); l.renderOrder = order; this.g.add(l); this.free.push(() => { g.dispose(); m.dispose(); }); }

  protected rebuild(instant: boolean) {
    if (!this.ts.length) return;
    const P = PALETTE[this.light ? 'light' : 'dark'], ts = this.ts, n = ts.length, V3 = THREE.Vector3, W = 8.4 * Math.max(0.95, Math.min(2.4, (this.W - 60) / (this.H - 40))), step = W / n, kind = this.kind;
    this.free.forEach(f => f()); this.free = []; this.anim = []; this.g.clear(); this.boxes?.dispose(); this.pillars?.dispose(); this.boxes = this.pillars = null;
    const eq = [START], plan = [START]; for (const t of ts) { eq.push(eq[eq.length - 1] + t.usd); plan.push(plan[plan.length - 1] + (t.off ? 0 : t.usd)); }
    const all = kind === 'paths' ? [...eq, ...plan] : eq, span = Math.max(...all) - Math.min(...all), lo = Math.min(...all) - span * 0.07, hi = Math.max(...all), k = 8 / (hi - lo), y = (v: number) => (v - lo) * k;
    this.X = eq.map((_, i) => -W / 2 + i * step); this.Y = eq.map(y); const D = this.D = kind === 'blocks' ? 1.3 : kind === 'ribbon' ? 1.7 : kind === 'paths' ? 0.9 : 2.6, back = kind === 'paths' ? -2.4 : -D / 2;
    const up = new THREE.Color(P.up), down = new THREE.Color(P.down), amber = new THREE.Color(P.amber), at = (i: number) => (eq[i] + eq[i + 1] < START * 2 ? down : up), labels: Label[] = [], X = W / 2, F = D / 2;
    // osa
    const raw = (hi - lo) / 4.5, p = Math.pow(10, Math.floor(Math.log10(raw))), nice = [1, 2, 2.5, 5, 10].map(q => q * p).find(q => q >= raw)!, grid: number[] = [];
    for (let g = Math.ceil(lo / nice) * nice; g <= hi; g += nice) { if (g !== START) grid.push(-X, y(g), back, X, y(g), back); labels.push({ at: [-X, y(g), F], html: `$${(g / 1000).toLocaleString('en-US')}k`, cls: 'axis' }); }
    this.lines(grid, P.line, this.light ? 0.28 : 0.16); const dash: number[] = []; for (let x = -X; x < X; x += 0.24) dash.push(x, y(START), back, Math.min(X, x + 0.12), y(START), back); this.lines(dash, P.line, 0.6);
    let last = -1, lx = -99; ts.forEach((t, i) => { if (t.m !== last) { last = t.m; if (this.X[i] - lx > W / (this.W / 46)) { labels.push({ at: [this.X[i], 0, F], html: SHORT[t.m], cls: 'below' }); lx = this.X[i]; } } });

    if (kind === 'blocks') {
      const b = this.boxes = new Boxes(n, 0.03), q = this.pillars = new Boxes(n, 0.001, 0.8, true); q.bg.value.setStyle(P.card, THREE.LinearSRGBColorSpace); this.g.add(b.mesh, q.mesh);
      ts.forEach((t, i) => { b.color(i, t.r > 0 ? P.up : t.r < 0 ? P.down : P.flat); q.color(i, this.light ? '#c3cedb' : '#26324d'); });
      this.anim.push(k => ts.forEach((_, i) => {
        const e = ease((k - (i / n) * 0.55) / 0.45), a = this.Y[i], c = this.Y[i + 1], h = Math.max(Math.abs(c - a), 0.06) * e, m = ((a + c) / 2) * (0.35 + 0.65 * e), x = this.X[i] + step / 2, low = m - h / 2; const s = e > 0 ? 1 : 0;
        b.put(i, x, m, 0, step * 0.9 * s, h, D * s); q.put(i, x, low / 2, 0, step * s, low, D * s);
      }));
    }
    if (kind === 'ribbon') this.ribbon(this.Y, 0, D, at, this.light ? 0.3 : 0.36);
    if (kind === 'paths') {
      const py = plan.map(y); this.ribbon(py, -1.95, 0.5, () => amber, 0.05); this.ribbon(this.Y, 0, D, at, 0.3);
      // jantarová plocha mezi cestami: co stály obchody mimo plán
      const gap: number[] = [], gc: number[] = []; for (let i = 0; i < n; i++) { const a = [this.X[i], this.Y[i], -0.45], b = [this.X[i + 1], this.Y[i + 1], -0.45], c = [this.X[i + 1], py[i + 1], -1.7], d = [this.X[i], py[i], -1.7]; gap.push(...a, ...b, ...c, ...a, ...c, ...d); for (const v of [0.04, 0.04, 0.42, 0.04, 0.42, 0.42]) gc.push(amber.r, amber.g, amber.b, v); }
      this.mesh(gap, gc, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false }), n, 1);
      labels.push({ at: [X, py[n], -1.95], html: `podle plánu <b class="amber">$${(plan[n] / 1000).toFixed(1)}k</b>`, cls: 'end high' }, { at: [X, this.Y[n], F], html: `skutečnost <b class="up">$${(eq[n] / 1000).toFixed(1)}k</b>`, cls: 'end low' });
    }
    if (kind === 'holo') {
      const add = this.light ? THREE.NormalBlending : THREE.AdditiveBlending, floor: number[] = []; for (let i = 0; i <= 24; i++) floor.push(-X + (W * i) / 24, 0, -F, -X + (W * i) / 24, 0, F); for (let i = 0; i <= 4; i++) floor.push(-X, 0, -F + (D * i) / 4, X, 0, -F + (D * i) / 4); this.lines(floor, this.light ? P.line : '#3b82f6', this.light ? 0.3 : 0.32);
      const beam: number[] = [], bc: number[] = [], pts: number[] = [], pc: number[] = [], w = step * 0.3;
      for (let i = 0; i < n; i++) { const t = ts[i], q = t.r > 0 ? up : t.r < 0 ? down : new THREE.Color(P.flat), x = this.X[i + 1], h = this.Y[i + 1]; beam.push(x - w, 0, 0, x + w, 0, 0, x + w, h, 0, x - w, 0, 0, x + w, h, 0, x - w, h, 0); for (const a of [0, 0, 0.8, 0, 0.8, 0.8]) bc.push(q.r, q.g, q.b, a); pts.push(x, h, 0); pc.push(q.r, q.g, q.b); }
      this.mesh(beam, bc, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: add, side: THREE.DoubleSide }), n, 2); this.ribbon(this.Y, 0, 0.05, at, 0.1);
      const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d')!, gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, '#fff'); gr.addColorStop(0.22, 'rgba(255,255,255,.95)'); gr.addColorStop(0.34, 'rgba(255,255,255,.28)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
      const g = new THREE.BufferGeometry(), tex = new THREE.CanvasTexture(c), pm = new THREE.PointsMaterial({ map: tex, size: Math.min(0.34, step * 4.5) / Math.tan((this.cam.fov * Math.PI) / 360), vertexColors: true, transparent: true, depthWrite: false, blending: add }); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(pc, 3)); const o = new THREE.Points(g, pm); o.renderOrder = 5; this.g.add(o); this.anim.push(k => g.setDrawRange(0, Math.ceil(n * k))); this.free.push(() => { g.dispose(); pm.dispose(); tex.dispose(); });
    }
    const min = new V3(-X, 0, kind === 'paths' ? -2.2 : -F), max = new V3(X, 8, F), v = { blocks: [-0.2, 0.22], ribbon: [-0.2, 0.2], paths: [-0.26, 0.24], holo: [-0.24, 0.17] }[kind];
    this.lamp(min, max); this.aim(v[0], v[1], min, max, { l: 46, r: kind === 'paths' ? 26 : 14, t: kind === 'paths' ? 30 : 14, b: 32 }, instant); this.write(labels, !instant);
    (this.dot.material as THREE.MeshBasicMaterial).color.set(this.light ? '#0f172a' : '#ffffff'); (this.stem.material as THREE.MeshBasicMaterial).color.set(this.light ? '#0f172a' : '#ffffff'); this.out();
    this.t0 = instant || REDUCED ? -1e9 : performance.now(); this.playing = true; if (instant) this.draw(performance.now()); this.wake();
  }
  protected step(now: number) { if (!this.playing) return false; const k = Math.min(1, Math.max(0, now - this.t0) / 1500), e = this.kind === 'blocks' ? k : 1 - Math.pow(1 - k, 2.2); this.anim.forEach(f => f(e)); if (k >= 1) this.playing = false; return this.playing; }
  protected over(ray: THREE.Raycaster) {
    const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -this.D / 2), new THREE.Vector3()); if (!p || p.x < this.X[0] - 0.4 || p.x > this.X[this.X.length - 1] + 0.4) { this.out(); return false; }
    const step = this.X[1] - this.X[0], i = Math.max(0, Math.min(this.ts.length - 1, Math.round((p.x - this.X[0]) / step - 0.5))), x = this.X[i + 1], y = this.Y[i + 1];
    this.hover = i; this.marker.visible = true; this.dot.position.set(x, y, this.kind === 'holo' ? 0 : this.D / 2); this.stem.position.set(x, y / 2, this.dot.position.z); this.stem.scale.y = y; const s = this.screen(x, y, this.dot.position.z); this.onHover(i, s.x, s.y); return true;
  }
  protected out() { this.hover = null; this.marker.visible = false; this.onHover(null, 0, 0); }
  protected pick() { if (this.hover !== null) this.onPick(this.hover); }
}
