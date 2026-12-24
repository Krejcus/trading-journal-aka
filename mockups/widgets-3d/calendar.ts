// Kalendář: stejná mřížka Po–Pá a Týden jako dnes, jen s výškou. Tři podoby v jedné scéně, dny se mezi nimi přelévají.
import * as THREE from 'three';
import type { Trade } from '../dash-3d/data';
import { usd } from './equity';
import { Boxes, PALETTE, REDUCED, Stage, ease, type Label } from './stage';

export type CalendarView = 'relief' | 'wells' | 'cubes';
export type Day = { d: number; key: string; ts: Trade[]; sum: number };
export type Week = { days: (Day | null)[]; sum: number; n: number };
export function monthWeeks(all: Trade[], m: number): Week[] {
  const lead = (new Date(Date.UTC(2026, m, 1)).getUTCDay() + 6) % 7, n = new Date(Date.UTC(2026, m + 1, 0)).getUTCDate(), out: Week[] = []; let days: (Day | null)[] = lead < 5 ? Array(lead).fill(null) : [];
  const close = () => { while (days.length < 5) days.push(null); out.push({ days, sum: days.reduce((s, x) => s + (x?.sum ?? 0), 0), n: days.reduce((s, x) => s + (x?.ts.length ?? 0), 0) }); days = []; };
  for (let d = 1; d <= n; d++) { if ((lead + d - 1) % 7 > 4) continue; const ts = all.filter(t => t.m === m && t.d === d); days.push({ d, key: `${m}-${d}`, ts, sum: ts.reduce((s, t) => s + t.usd, 0) }); if (days.length === 5) close(); }
  if (days.length) close(); return out;
}
export const short = (v: number) => (Math.abs(v) >= 1000 ? `${v < 0 ? '-' : '+'}$${(Math.abs(v) / 1000).toFixed(1)}k` : usd(v));
const ROWS = 5, CELLS = ROWS * 6, CUBES = 48;

export class CalendarStage extends Stage {
  onHover: (d: Day | null) => void = () => {}; onPick: (d: Day) => void = () => {};
  private weeks: Week[] = []; private kind: CalendarView = 'relief'; private t0 = 0; private playing = false; private hover: number | null = null;
  private cells = new Boxes(CELLS, 0.07, 1, false, true); private ribs = new Boxes(ROWS + 1 + 7, 0.02, 1, false, true); private cubes = new Boxes(CUBES, 0.045, 0.36);
  private from = new Float32Array(CELLS * 2); private to = new Float32Array(CELLS * 2); private cur = new Float32Array(CELLS * 2); private ribY = [0, 0, 0]; private stack: { x: number; z: number; y: number; h: number; s: number; i: number }[] = []; private cw = 1.6; private ch = 1.2; private tone: string[] = [];
  constructor(host: HTMLElement, canvas: HTMLCanvasElement, labels: HTMLElement) { super(host, canvas, labels); this.cam.fov = 10; this.scene.add(this.cells.mesh, this.ribs.mesh, this.cubes.mesh); }
  set(weeks: Week[], kind: CalendarView, light: boolean) { const same = this.weeks === weeks && this.kind === kind; this.weeks = weeks; this.kind = kind; this.light = light; this.rebuild(same); }
  private xz(i: number) { const c = i % 6, r = Math.floor(i / 6); return { x: (c - 2.5) * this.cw, z: (r - (this.weeks.length - 1) / 2) * this.ch }; }
  protected rebuild(instant: boolean) {
    if (!this.weeks.length) return;
    const P = PALETTE[this.light ? 'light' : 'dark'], rows = this.weeks.length, kind = this.kind, pitch = kind === 'cubes' ? 1.08 : kind === 'wells' ? 1.16 : 1.14, small = this.W < 480;
    // Výška řádku se dopočítá tak, aby mřížka vyplnila kartu i po naklopení.
    this.cw = 1.6; this.ch = Math.max(0.85, Math.min(3, ((6 * this.cw * (this.H - 52)) / (this.W - 16) / Math.sin(pitch) / rows) * 0.96));
    const days = this.weeks.flatMap(w => [...w.days, null]), max = Math.max(1, ...days.map(d => Math.abs(d?.sum ?? 0))), labels: Label[] = []; this.stack = []; this.tone = [];
    const tall = Math.max(1, ...days.map(d => (d ? d.ts.reduce((s, t) => s + Math.max(0.12, Math.abs(t.r)), 0) : 0)));
    for (let i = 0; i < CELLS; i++) {
      const d = days[i] ?? null, wk = i % 6 === 5 ? this.weeks[Math.floor(i / 6)] : null, { x, z } = this.xz(i), s = d && d.ts.length ? Math.sign(d.sum) : 0, rel = d ? Math.abs(d.sum) / max : 0;
      let top = 0.1; if (kind === 'relief' && d?.ts.length) top = 0.2 + 0.72 * rel; if (kind === 'wells') top = d?.ts.length ? (s > 0 ? 0.64 + 0.5 * rel : s < 0 ? 0.34 - 0.5 * rel : 0.5) : 0.5; if (wk) top = kind === 'wells' ? 0.5 : 0.1;
      this.to[i * 2] = top; this.to[i * 2 + 1] = d || wk || kind === 'wells' ? 1 : 0; const pale = kind === 'cubes' ? 0.62 : 0; this.tone[i] = s > 0 ? P.cellUp : s < 0 ? P.cellDown : P.cell; this.cells.color(i, this.tone[i], P.cell, s ? pale : 0);
      const lz = z + this.ch / 2, cls = small ? 'tiny' : '';
      if (d) {
        const v = d.ts.length ? `<b class="${s > 0 ? 'gu' : s < 0 ? 'gd' : ''}">${!d.sum ? '$0' : small ? short(d.sum) : usd(d.sum)}</b>` : '';
        labels.push({ at: [x + this.cw * 0.38, top, z - this.ch * 0.29], html: `${d.d}`, cls: `num ${cls} ${kind !== 'cubes' && s ? 'on' : ''}` }); if (v) labels.push({ at: [x, top, kind === 'cubes' ? lz - 0.24 : kind === 'wells' && s < 0 ? z - this.ch * 0.1 : z + this.ch * 0.1], html: v, cls: `pnl ${cls} ${kind !== 'cubes' ? 'on' : ''}` });
        if (kind === 'cubes') { let y = 0.1; d.ts.forEach(t => { const h = Math.max(0.12, Math.abs(t.r)) * (0.85 / tall); if (this.stack.length < CUBES) this.stack.push({ x: x - 0.12, z: z - this.ch * 0.18, y: y + h / 2, h: h - 0.015, s: t.r > 0 ? 1 : t.r < 0 ? -1 : 0, i: this.stack.length }); y += h; }); }
      }
      if (wk) labels.push({ at: [x, top, z], html: `<em>T${Math.floor(i / 6) + 1}</em><b class="${wk.sum > 0 ? 'up' : wk.sum < 0 ? 'down' : ''}">${wk.n ? short(wk.sum) : '$0'}</b>`, cls: `week ${cls}` });
    }
    this.stack.forEach((c, i) => this.cubes.color(i, c.s > 0 ? P.up : c.s < 0 ? P.down : P.flat)); for (let i = 0; i < ROWS + 8; i++) this.ribs.color(i, P.rib);
    ['Po', 'Út', 'St', 'Čt', 'Pá', 'Týden'].forEach((n, i) => labels.push({ at: [(i - 2.5) * this.cw, 0, (-rows / 2) * this.ch - 0.42], html: n, cls: `dow ${i === 5 ? 'strong' : ''}` }));
    this.from.set(this.cur); this.ribY = [this.ribY[2], kind === 'wells' ? 1 : 0, this.ribY[2]];
    const X = 3 * this.cw, Z = (rows / 2) * this.ch, min = new THREE.Vector3(-X, 0, -Z - 0.42), mx = new THREE.Vector3(X, 0.4, Z); this.lamp(new THREE.Vector3(-X, -0.5, -Z), new THREE.Vector3(X, 1.4, Z), [-0.55, 1, 0.35]);
    this.aim(0, pitch, min, mx, { l: 8, r: 8, t: 26, b: 10 }, instant); this.write(labels, !instant); this.hover = null; this.t0 = instant || REDUCED ? -1e9 : performance.now(); this.playing = true; if (instant) this.draw(performance.now()); this.wake();
  }
  protected step(now: number) {
    if (!this.playing) return false; const T = Math.max(0, now - this.t0) / 1100, rows = this.weeks.length; let busy = T < 1.05;
    for (let i = 0; i < CELLS; i++) {
      const r = Math.floor(i / 6), e = ease((T - ((i % 6) + r) * 0.035) / 0.62), o = i * 2; this.cur[o] = this.from[o] + (this.to[o] - this.from[o]) * e; this.cur[o + 1] = this.from[o + 1] + (this.to[o + 1] - this.from[o + 1]) * e;
      const { x, z } = this.xz(i), s = r < rows ? this.cur[o + 1] : 0, bottom = -0.55, h = this.cur[o] - bottom + (this.hover === i ? 0.08 : 0); this.cells.put(i, x, bottom + h / 2, z, (this.cw - 0.12) * s, h * Math.min(1, s * 4), (this.ch - 0.12) * s);
    }
    this.ribY[2] = this.ribY[0] + (this.ribY[1] - this.ribY[0]) * ease(T / 0.7); const q = this.ribY[2], X = this.cw * 6, Z = this.ch * rows, ry = 0.02;
    for (let i = 0; i <= ROWS; i++) { const on = q > 0.01 && i <= rows; this.ribs.put(i, 0, ry, (i - rows / 2) * this.ch, on ? X + 0.07 : 0, on ? 1.02 * q : 0, on ? 0.1 : 0); } for (let i = 0; i < 7; i++) this.ribs.put(ROWS + 1 + i, (i - 3) * this.cw, ry, 0, q > 0.01 ? 0.12 : 0, 1.02 * q, q > 0.01 ? Z : 0);
    for (let i = 0; i < CUBES; i++) { const c = this.stack[i], e = c ? ease((T - 0.25 - i * 0.012) / 0.45) : 0, w = Math.min(0.54, this.ch * 0.38); if (c && e > 0) this.cubes.put(i, c.x, c.y + (1 - e) * 2.4, c.z, w, c.h, w); else this.cubes.put(i, 0, -9, 0, 0, 0, 0); if (c && e < 1) busy = true; }
    this.playing = busy; return busy;
  }
  protected over(ray: THREE.Raycaster) {
    let best = -1, near = Infinity; const p = new THREE.Vector3(), b = new THREE.Box3(), days = this.weeks.flatMap(w => [...w.days, null]);
    for (let i = 0; i < days.length; i++) { if (!days[i]?.ts.length) continue; const { x, z } = this.xz(i); b.min.set(x - this.cw / 2, -0.5, z - this.ch / 2); b.max.set(x + this.cw / 2, Math.max(0, this.cur[i * 2]), z + this.ch / 2); if (ray.ray.intersectBox(b, p)) { const d = p.distanceTo(ray.ray.origin); if (d < near) { near = d; best = i; } } }
    const h = best < 0 ? null : best; if (h !== this.hover) { this.hover = h; this.playing = true; this.paintHover(); this.onHover(h === null ? null : days[h]); } return h !== null;
  }
  private paintHover() { const P = PALETTE[this.light ? 'light' : 'dark']; this.tone.forEach((c, i) => this.cells.color(i, c, i === this.hover ? '#ffffff' : P.cell, i === this.hover ? 0.18 : this.kind === 'cubes' && c !== P.cell ? 0.62 : 0)); }
  protected out() { if (this.hover !== null) { this.hover = null; this.playing = true; this.paintHover(); this.onHover(null); } }
  protected pick() { if (this.hover !== null) this.onPick(this.weeks.flatMap(w => [...w.days, null])[this.hover]!); }
}
