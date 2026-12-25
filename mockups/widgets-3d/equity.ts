// Equity křivka po týdnech: čtyři podoby stejných dat. Body jsou skutečné zůstatky na konci týdne, mezi nimi je křivka jen vyhlazená.
import * as THREE from 'three';
import type { Trade } from '../dash-3d/data';
import { Boxes, PALETTE, REDUCED, Stage, ease, type Label } from './stage';

export type EquityView = 'blocks' | 'ribbon' | 'tube' | 'hills';
export type EqWeek = { ts: Trade[]; label: string; sum: number; end: number };
export const START = 50000;
const SHORT = ['led', 'úno', 'bře', 'dub', 'kvě', 'čvn', 'čvc', 'srp', 'zář', 'říj', 'lis', 'pro'];
export const usd = (v: number, sign = true) => `${v < 0 ? '-' : sign && Math.round(v) !== 0 ? '+' : ''}$${Math.round(Math.abs(v)).toLocaleString('en-US')}`;
export function equityWeeks(ts: Trade[]): EqWeek[] {
  const by = new Map<number, Trade[]>(), DAY = 864e5; for (const t of ts) { const a = Date.UTC(2026, t.m, t.d), mon = a - ((new Date(a).getUTCDay() + 6) % 7) * DAY; by.set(mon, [...(by.get(mon) ?? []), t]); }
  let end = START; const f = (n: number) => { const d = new Date(n); return [d.getUTCDate(), d.getUTCMonth() + 1]; };
  return [...by].sort((a, b) => a[0] - b[0]).map(([mon, list]) => { const sum = list.reduce((s, t) => s + t.usd, 0), [d, m] = f(mon), [e, n] = f(mon + 4 * DAY); end += sum; return { ts: list, sum, end, label: m === n ? `${d}.–${e}. ${m}.` : `${d}. ${m}. – ${e}. ${n}.` }; });
}
/** Monotónní kubické vyhlazení: prochází všemi body a nikde nepřestřelí nad skutečné hodnoty. */
function smooth(x: number[], y: number[], per: number) {
  const n = x.length, d: number[] = [], m: number[] = [], X: number[] = [], Y: number[] = []; for (let i = 0; i < n - 1; i++) d.push((y[i + 1] - y[i]) / (x[i + 1] - x[i]));
  for (let i = 0; i < n; i++) { const a = d[i - 1] ?? d[0], b = d[i] ?? d[n - 2]; m.push(a * b <= 0 ? 0 : (2 * a * b) / (a + b)); }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < per; j++) { const t = j / per, h = x[i + 1] - x[i], q = t * t, c = q * t; X.push(x[i] + h * t); Y.push((2 * c - 3 * q + 1) * y[i] + (c - 2 * q + t) * h * m[i] + (3 * q - 2 * c) * y[i + 1] + (c - q) * h * m[i + 1]); }
  X.push(x[n - 1]); Y.push(y[n - 1]); return { X, Y };
}
type P2 = [number, number];
/** Průřez se zaoblenými hranami: v = tloušťka, z = hloubka. */
const profile = (v: number, z: number, r: number, k = 5) => {
  const out: P2[] = []; for (let c = 0; c < 4; c++) for (let i = 0; i <= k; i++) { const t = (c + i / k) * (Math.PI / 2), sv = c === 0 || c === 3 ? 1 : -1, sz = c < 2 ? 1 : -1; out.push([sv * (v - r) + r * Math.cos(t), sz * (z - r) + r * Math.sin(t)]); }
  return out;
};

export class EquityStage extends Stage {
  onHover: (i: number | null, x: number, y: number) => void = () => {}; onPick: (i: number) => void = () => {};
  private ws: EqWeek[] = []; private kind: EquityView = 'ribbon'; private g = new THREE.Group(); private anim: ((k: number) => void)[] = []; private t0 = 0; private playing = false;
  private X: number[] = []; private Y: number[] = []; private front = 0; private hover: number | null = null; private boxes: Boxes[] = [];
  private marker = new THREE.Group(); private dot: THREE.Mesh; private stem: THREE.Mesh; private free: (() => void)[] = [];
  constructor(host: HTMLElement, canvas: HTMLCanvasElement, labels: HTMLElement) {
    super(host, canvas, labels); this.cam.fov = 9;
    this.dot = new THREE.Mesh(new THREE.SphereGeometry(0.12, 20, 14), new THREE.MeshBasicMaterial({ depthTest: false })); this.stem = new THREE.Mesh(new THREE.BoxGeometry(0.018, 1, 0.018), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5, depthTest: false }));
    this.dot.renderOrder = this.stem.renderOrder = 9; this.marker.add(this.dot, this.stem); this.marker.visible = false; this.scene.add(this.g, this.marker);
  }
  set(ws: EqWeek[], kind: EquityView, light: boolean) { const same = this.ws === ws && this.kind === kind; this.ws = ws; this.kind = kind; this.light = light; this.rebuild(same); }

  private add(g: THREE.BufferGeometry, mat: THREE.Material, parts: number, order: number) {
    const m = new THREE.Mesh(g, mat), per = (g.index?.count ?? g.attributes.position.count) / parts; m.renderOrder = order; m.frustumCulled = false; this.g.add(m); this.free.push(() => { g.dispose(); mat.dispose(); });
    this.anim.push(k => g.setDrawRange(0, Math.ceil(parts * k) * per)); return m;
  }
  /** Těleso tažené po křivce daným průřezem. */
  private sweep(x: number[], y: number[], prof: P2[], z: number, color: (i: number) => THREE.Color, order = 4) {
    const n = x.length, k = prof.length, pos: number[] = [], col: number[] = [], idx: number[] = [];
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dx = x[b] - x[a], dy = y[b] - y[a], l = Math.hypot(dx, dy) || 1, q = color(i); for (const [v, w] of prof) { pos.push(x[i] - (dy / l) * v, y[i] + (dx / l) * v, z + w); col.push(q.r, q.g, q.b); } }
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < k; j++) { const a = i * k + j, b = i * k + ((j + 1) % k); idx.push(a, b, a + k, b, b + k, a + k); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
    return this.add(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.08, side: THREE.DoubleSide }), n - 1, order);
  }
  /** Plocha mezi dvěma křivkami s barvou a průhledností nahoře a dole. */
  private area(x: number[], lo: number[], hi: number[], z: number, top: (i: number) => [THREE.Color, number], bottom: (i: number) => [THREE.Color, number], order: number, solid = false) {
    const pos: number[] = [], col: number[] = []; for (let i = 0; i < x.length - 1; i++) for (const [j, u] of [[i, 0], [i + 1, 0], [i + 1, 1], [i, 0], [i + 1, 1], [i, 1]]) { const [c, a] = (u ? top : bottom)(j); pos.push(x[j], u ? hi[j] : lo[j], z); col.push(c.r, c.g, c.b, a); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4)); return this.add(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: !solid, depthWrite: solid, side: THREE.DoubleSide }), x.length - 1, order);
  }
  private lines(p: number[], color: string, opacity: number) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity }), l = new THREE.LineSegments(g, m); this.g.add(l); this.free.push(() => { g.dispose(); m.dispose(); }); }

  protected rebuild(instant: boolean) {
    if (!this.ws.length) return;
    const P = PALETTE[this.light ? 'light' : 'dark'], ws = this.ws, n = ws.length, V3 = THREE.Vector3, W = 8.4 * Math.max(0.95, Math.min(2.4, (this.W - 60) / (this.H - 40))), step = W / n, kind = this.kind, C = (s: string) => new THREE.Color(s);
    this.free.forEach(f => f()); this.free = []; this.anim = []; this.g.clear(); this.boxes.forEach(b => b.dispose()); this.boxes = [];
    const eq = [START, ...ws.map(w => w.end)], span = Math.max(...eq) - Math.min(...eq), lo = Math.min(...eq) - span * 0.08, hi = Math.max(...eq), k = 8 / (hi - lo), y = (v: number) => (v - lo) * k;
    this.X = eq.map((_, i) => -W / 2 + i * step); this.Y = eq.map(y);
    const X = W / 2, zero = y(START), labels: Label[] = [], up = C(P.up), down = C(P.down), card = C(P.card), F = this.front = { blocks: 0.6, ribbon: 0.85, tube: 1.3, hills: 0.5 }[kind], pitch = { blocks: 0.2, ribbon: 0.22, tube: 0.12, hills: 0.17 }[kind];
    const s = smooth(this.X, this.Y, 10), N = s.X.length, at = (i: number) => { const q = Math.max(0, Math.min(1, (s.Y[i] - zero) / 0.12 + 0.5)); return down.clone().lerp(up, q); }, flat = Array(N).fill(0) as number[], none = (c: THREE.Color): [THREE.Color, number] => [c, 0];
    // Osa. Čáry za křivkou jsou posunuté tak, aby z pohledu kamery seděly na hodnotu vpředu.
    const raw = (hi - lo) / 4.5, p = Math.pow(10, Math.floor(Math.log10(raw))), nice = [1, 2, 2.5, 5, 10].map(q => q * p).find(q => q >= raw)!, zl = kind === 'hills' ? -0.6 : F - 0.02, yl = (v: number) => y(v) - (F - zl) * Math.tan(pitch), grid: number[] = [], levels: number[] = [], months: number[] = [];
    for (let g = Math.ceil(lo / nice) * nice; g <= hi; g += nice) { levels.push(g); if (g !== START) grid.push(-X, yl(g), zl, X, yl(g), zl); labels.push({ at: [-X, y(g), F], html: `$${(g / 1000).toLocaleString('en-US')}k`, cls: 'axis' }); }
    let last = -1, lx = -99; ws.forEach((w, i) => { const m = w.ts[0].m; if (m !== last) { last = m; months.push(this.X[i]); if (this.X[i] - lx > W / (this.W / 40)) { labels.push({ at: [this.X[i], 0, F], html: SHORT[m], cls: 'below' }); lx = this.X[i]; } } });
    if (kind !== 'hills') { this.lines(grid, P.line, this.light ? 0.28 : 0.16); const dash: number[] = []; for (let x = -X; x < X; x += 0.24) dash.push(x, yl(START), zl, Math.min(X, x + 0.12), yl(START), zl); this.lines(dash, P.line, 0.6); }

    if (kind === 'blocks') {
      const b = new Boxes(n, 0.05, 0.45), q = new Boxes(n, 0.001, 0.8, true); this.boxes = [b, q]; q.bg.value.setStyle(P.card, THREE.LinearSRGBColorSpace); q.mesh.receiveShadow = false; this.g.add(b.mesh, q.mesh); const max = Math.max(...ws.map(w => Math.abs(w.sum)));
      ws.forEach((w, i) => { b.color(i, w.sum > 0 ? P.up : w.sum < 0 ? P.down : P.flat); q.color(i, w.sum >= 0 ? (this.light ? '#b9e6d6' : '#0d4a3c') : (this.light ? '#f6c9d1' : '#4a1a2c')); });
      this.anim.push(k => ws.forEach((w, i) => {
        const e = ease((k - (i / n) * 0.55) / 0.45), a = this.Y[i], c = this.Y[i + 1], h = Math.max(Math.abs(c - a), 0.2) * e, m = ((a + c) / 2) * (0.35 + 0.65 * e), x = this.X[i] + step / 2, low = Math.max(0.01, m - h / 2 - 0.05), on = e > 0 ? 1 : 0, out = 0.35 + 0.65 * (Math.abs(w.sum) / max);
        b.put(i, x, m, F - 1.2 + (0.6 + 0.6 * out), step * 0.82 * on, h, 1.2 * out * on); q.put(i, x, low / 2, F - 0.9, step * 0.82 * on, low, 0.5 * on);
      }));
    }
    if (kind === 'ribbon') { this.area(s.X, flat, s.Y, F - 0.12, i => [at(i), this.light ? 0.3 : 0.34], i => none(at(i)), 3); this.sweep(s.X, s.Y, profile(0.12, 0.85, 0.09), 0, at); }
    if (kind === 'tube') {
      // stín na kartě pod vznášející se křivkou
      const sh = (i: number): [THREE.Color, number] => [this.light ? C('#0f3d33') : at(i).multiplyScalar(0.5), this.light ? 0.26 : 0.55], off = s.Y.map(v => v - 0.5), sx = s.X.map(x => x + 0.16), w = 0.42;
      this.area(s.X, flat, s.Y, -0.05, i => [at(i), this.light ? 0.16 : 0.2], i => none(at(i)), 1); this.area(sx, off, off.map(v => v + w), 0, i => none(sh(i)[0]), sh, 2); this.area(sx, off.map(v => v - w), off, 0, sh, i => none(sh(i)[0]), 2);
      this.sweep(s.X, s.Y, profile(0.15, 0.15, 0.149, 6), F - 0.15, at); const ends = ws.map((_, i) => i).filter(i => i === n - 1 || ws[i + 1].ts[0].m !== ws[i].ts[0].m), geo = new THREE.SphereGeometry(0.25, 24, 16), mat = new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.05 }), balls = new THREE.InstancedMesh(geo, mat, ends.length), m = new THREE.Matrix4();
      ends.forEach((i, j) => balls.setColorAt(j, this.Y[i + 1] >= (j ? this.Y[ends[j - 1] + 1] : zero) ? up : down)); balls.frustumCulled = false; balls.renderOrder = 5; this.g.add(balls); this.free.push(() => { geo.dispose(); mat.dispose(); balls.dispose(); });
      this.anim.push(k => { ends.forEach((i, j) => { const e = ease((k * n - i - 1) / 4 + (k >= 1 ? 1 : 0)); balls.setMatrixAt(j, m.makeScale(e, e, e).setPosition(this.X[i + 1], this.Y[i + 1], F - 0.15)); }); balls.instanceMatrix.needsUpdate = true; });
    }
    if (kind === 'hills') {
      const r = new Boxes(40, 0.02, 1, false, true); this.boxes = [r]; this.g.add(r.mesh); r.mesh.castShadow = false; let j = 0; const base = -(F - zl) * Math.tan(pitch), H = 8.25, rib = this.light ? '#d3dbe6' : P.rib;
      for (const v of [base, ...levels.map(yl), base + H]) { r.color(j, v === yl(START) ? (this.light ? '#a9b6c8' : '#33436e') : rib); r.put(j++, 0, v, zl, W + 0.07, 0.05, 0.3); } for (const x of [...months, X]) { const i = s.X.findIndex(v => v >= x - 1e-6), from = Math.max(base, s.Y[i < 0 ? N - 1 : i] - 0.5), h = base + H - from; r.color(j, rib); r.put(j++, x, from + h / 2, zl, 0.05, h, 0.3); }
      let top = -1; const peak = s.Y.map(v => (top = Math.max(top, v))), hill = C(this.light ? '#7fd9b9' : '#0c7a59'), foot = hill.clone().lerp(card, 0.94), pit = C(this.light ? '#f08a9c' : '#b32a4c'), deep = pit.clone().lerp(C('#000'), this.light ? 0.1 : 0.45), crest = C(P.up);
      this.area(s.X, s.Y, peak.map((v, i) => Math.max(v, s.Y[i])), -0.2, () => [deep, 1], () => [pit, 1], 0, true);
      this.area(s.X, flat, s.Y, F, i => [hill, 1], () => [foot, 1], 0, true); this.sweep(s.X, s.Y.map(v => v - 0.05), profile(0.06, 0.4, 0.05, 3), F - 0.37, () => crest, 1);
      // měsíční drážky na hoře navazují na mřížku za ní
      const cut: number[] = []; for (const x of months.slice(1)) { const i = s.X.findIndex(v => v >= x - 1e-6); cut.push(x, 0, F + 0.01, x, s.Y[i] - 0.1, F + 0.01); } this.lines(cut, this.light ? '#ffffff' : P.card, this.light ? 0.6 : 0.55);
      const lip = 0.05; this.area(s.X, peak, peak.map((v, i) => v + (v - s.Y[i] > 0.04 ? lip : 0)), -0.18, () => [C(P.down), 1], () => [C(P.down), 1], 1, true);
    }
    const min = new V3(-X, 0, 0), max = new V3(X, 8.1, F);
    this.lamp(min, max, [-0.35, 1, 0.75]); this.aim(0, pitch, min, max, { l: 46, r: 16, t: 36, b: 32 }, instant); labels.push({ at: [X, this.Y[n], F], html: `<b class="${eq[n] >= START ? 'up' : 'down'}">$${(eq[n] / 1000).toFixed(1)}k</b>`, cls: 'end high' }); this.write(labels, !instant);
    for (const m of [this.dot, this.stem]) (m.material as THREE.MeshBasicMaterial).color.set(this.light ? '#0f172a' : '#ffffff'); this.out();
    this.t0 = instant || REDUCED ? -1e9 : performance.now(); this.playing = true; if (instant) this.draw(performance.now()); this.wake();
  }
  protected step(now: number) { if (!this.playing) return false; const k = Math.min(1, Math.max(0, now - this.t0) / 1500), e = this.kind === 'blocks' ? k : 1 - Math.pow(1 - k, 2.2); this.anim.forEach(f => f(e)); if (k >= 1) this.playing = false; return this.playing; }
  protected over(ray: THREE.Raycaster) {
    const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -this.front), new THREE.Vector3()); if (!p || p.x < this.X[0] - 0.4 || p.x > this.X[this.X.length - 1] + 0.4) { this.out(); return false; }
    const step = this.X[1] - this.X[0], b = this.kind === 'blocks', i = Math.max(0, Math.min(this.ws.length - 1, b ? Math.floor((p.x - this.X[0]) / step) : Math.round((p.x - this.X[0]) / step) - 1)), x = b ? this.X[i] + step / 2 : this.X[i + 1], y = this.Y[i + 1];
    this.hover = i; this.marker.visible = true; this.dot.position.set(x, y, this.front); this.stem.position.set(x, y / 2, this.front); this.stem.scale.y = Math.max(0.01, y); const s = this.screen(x, y, this.front); this.onHover(i, s.x, s.y); return true;
  }
  protected out() { this.hover = null; this.marker.visible = false; this.onHover(null, 0, 0); }
  protected pick() { if (this.hover !== null) this.onPick(this.hover); }
}
