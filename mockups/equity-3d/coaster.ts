import * as THREE from 'three';
import { at, big, count, MONTHS, signed, START, trades } from './data';
import { DOWN, GOLD, ground, label, motes, NIGHT, noise, plate, sky, smooth, UP, type Pose, type World } from './kit';

const STEP = 6, LENGTH = (count - 1) * STEP, FINE = 8, SCALE = 0.0054, FLOOR = 18;
const sway = (i: number) => 30 * Math.sin(i * 0.062) + 10 * Math.sin(i * 0.143 + 1);
const height = (equity: number) => FLOOR + (equity - START) * SCALE;

/** Trať: body, směr a naklopení předpočítané po malých krocích. */
class Track {
  total = (count - 1) * FINE + 1; points: THREE.Vector3[] = []; ahead: THREE.Vector3[] = []; right: THREE.Vector3[] = []; up: THREE.Vector3[] = [];
  constructor(values: number[], side: number) {
    const curve = new THREE.CatmullRomCurve3(values.map((v, i) => new THREE.Vector3(i * STEP, height(v), sway(i) + side)), false, 'catmullrom', 0.42);
    for (let j = 0; j < this.total; j++) this.points.push(curve.getPoint(j / (this.total - 1)));
    for (let j = 0; j < this.total; j++) this.ahead.push(this.points[Math.min(j + 1, this.total - 1)].clone().sub(this.points[Math.max(j - 1, 0)]).normalize());
    for (let j = 0; j < this.total; j++) {
      const a = this.ahead[Math.max(0, j - 14)], b = this.ahead[Math.min(this.total - 1, j + 14)], turn = Math.atan2(b.z, b.x) - Math.atan2(a.z, a.x);
      const right = new THREE.Vector3().crossVectors(this.ahead[j], new THREE.Vector3(0, 1, 0)).normalize().applyAxisAngle(this.ahead[j], Math.max(-0.75, Math.min(0.75, turn * 1.7)));
      this.right.push(right); this.up.push(new THREE.Vector3().crossVectors(right, this.ahead[j]).normalize());
    }
  }
  read(list: THREE.Vector3[], p: number, out: THREE.Vector3) { const j = Math.max(0, Math.min(this.total - 1.001, p * FINE)), i = Math.floor(j); return out.lerpVectors(list[i], list[i + 1], j - i); }
  /** Trubka podél trati, posunutá do strany a dolů. */
  tube(aside: number, lift: number, radius: number, tint: (j: number, out: THREE.Color) => void, sides = 6) {
    const spots: number[] = [], normals: number[] = [], colors: number[] = [], index: number[] = [], color = new THREE.Color(), v = new THREE.Vector3(), normal = new THREE.Vector3();
    for (let j = 0; j < this.total; j++) {
      tint(j, color);
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2; normal.copy(this.right[j]).multiplyScalar(Math.cos(a)).addScaledVector(this.up[j], Math.sin(a));
        v.copy(this.points[j]).addScaledVector(this.right[j], aside).addScaledVector(this.up[j], lift).addScaledVector(normal, radius);
        spots.push(v.x, v.y, v.z); normals.push(normal.x, normal.y, normal.z); colors.push(color.r, color.g, color.b);
        if (j < this.total - 1) { const m = j * sides + k, q = j * sides + ((k + 1) % sides); index.push(m, q, m + sides, q, q + sides, m + sides); }
      }
    }
    const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3)); geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3)); geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3)); geometry.setIndex(index);
    return geometry;
  }
}

const lay = (scene: THREE.Scene, track: Track, tint: (j: number, out: THREE.Color) => void, faint = false) => {
  const glow = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: faint, opacity: faint ? 0.75 : 1 }), steel = new THREE.MeshStandardMaterial({ color: faint ? '#4d3f22' : '#4a6480', roughness: 0.5, metalness: 0 });
  for (const aside of [-0.62, 0.62]) scene.add(new THREE.Mesh(track.tube(aside, 0, faint ? 0.05 : 0.085, tint), glow));
  if (faint) return;
  scene.add(new THREE.Mesh(track.tube(0, -0.55, 0.2, (_, out) => out.set('#ffffff'), 8), steel));
  const ties = Math.floor(track.total / 3), tie = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 0.09, 1.34), steel, ties), legs = Math.floor(count / 2), leg = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.13, 0.2, 1, 6), steel, legs * 2);
  const matrix = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1), turn = new THREE.Quaternion(), spot = new THREE.Vector3(), back = new THREE.Vector3();
  for (let k = 0; k < ties; k++) { const j = k * 3; back.copy(track.right[j]); matrix.makeBasis(track.ahead[j], track.up[j], back); matrix.setPosition(spot.copy(track.points[j]).addScaledVector(track.up[j], -0.14)); tie.setMatrixAt(k, matrix); }
  for (let k = 0; k < legs; k++) for (const side of [0, 1]) {
    const top = track.points[k * 2 * FINE], from = new THREE.Vector3(top.x, top.y - 0.7, top.z), to = new THREE.Vector3(top.x, 0, top.z + (side ? 1 : -1) * (1.2 + top.y * 0.07)), axis = from.clone().sub(to), long = axis.length();
    turn.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.divideScalar(long)); matrix.compose(from.add(to).multiplyScalar(0.5), turn, one.set(1, long, 1)); leg.setMatrixAt(k * 2 + side, matrix);
  }
  scene.add(tie, leg);
};

const sled = (color: THREE.Color): THREE.Group => {
  const group = new THREE.Group(), shell = new THREE.MeshStandardMaterial({ color: '#22384c', roughness: 0.32, metalness: 0 }), light = new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(1.6) });
  const nose = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 1.2, 6, 16), shell); nose.rotation.z = Math.PI / 2; nose.scale.set(0.62, 1, 1.15); nose.position.set(0, 0.34, 0); group.add(nose);
  for (const z of [-0.5, 0.5]) { const strip = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.045, 0.045), light); strip.position.set(0, 0.36, z); group.add(strip); }
  return group;
};

export const coaster = (race: boolean): World => {
  const scene = new THREE.Scene(), haze = new THREE.FogExp2('#071519', 0.004); scene.fog = haze;
  const values = trades.map(t => t.equity), ghosts = trades.map(t => t.ghost), mine = new Track(values, 0), ghost = race ? new Track(ghosts, -9) : null;
  const dome = sky(NIGHT), land = ground(12); scene.add(dome, land, new THREE.HemisphereLight('#9fd8dc', '#0a1420', 1.5));
  const sun = new THREE.DirectionalLight('#d9f4ff', 2.2); sun.position.set(-0.6, 1, 0.8); scene.add(sun);
  lay(scene, mine, (j, out) => { const i = Math.min(count - 1, Math.ceil(j / FINE)); out.copy(trades[i].pnl < 0 ? DOWN : UP).multiplyScalar(1.1); });
  if (ghost) lay(scene, ghost, (_, out) => out.copy(GOLD).multiplyScalar(0.95), true);

  // z dálky je trať moc tenká, proto ji doplní silnější linka; při jízdě zmizí
  const bold = [mine, ghost].flatMap((track, k) => { if (!track) return []; const line = new THREE.Mesh(track.tube(0, 0, 1.5, (j, out) => { if (k) out.copy(GOLD); else out.copy(trades[Math.min(count - 1, Math.ceil(j / FINE))].pnl < 0 ? DOWN : UP); }), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, fog: false })); scene.add(line); return [line]; });

  // brány u největších obchodů
  const gates: { i: number; ring: THREE.Mesh; tag: THREE.Sprite }[] = [];
  for (const i of race ? trades.filter(t => !t.plan && t.pnl <= -480).map(t => t.i) : big) {
    const { pnl } = trades[i], tone = pnl < 0 ? DOWN : UP, j = i * FINE, ring = new THREE.Mesh(new THREE.TorusGeometry(race ? 1.7 : 3.3, race ? 0.05 : 0.09, 8, 48), new THREE.MeshBasicMaterial({ color: tone.clone().multiplyScalar(1.5), transparent: true }));
    ring.position.copy(mine.points[j]).addScaledVector(mine.up[j], race ? 0.4 : 1.2); ring.lookAt(ring.position.clone().add(mine.ahead[j]));
    const tag = label(race ? `mimo plán ${signed(pnl)}` : signed(pnl), pnl < 0 ? '#ff8da2' : '#7df5cb', race ? 1.5 : 1.9); tag.position.copy(ring.position).add(new THREE.Vector3(0, race ? 2.9 : 5.6, 0)); scene.add(ring, tag); gates.push({ i, ring, tag });
  }
  trades.forEach((t, i) => { if (i && trades[i - 1].month === t.month) return; const name = plate(MONTHS[t.month].toUpperCase(), '#79aeb0', 5); name.position.set(i * STEP + 14, 0.05, sway(i) + 15); name.rotation.set(-Math.PI / 2, 0, 0); (name.material as THREE.MeshBasicMaterial).opacity = 0.7; scene.add(name); });
  const dust = motes(2200, (i, out) => { const p = noise(i, 1) * (count - 1); mine.read(mine.points, p, out); out.add(new THREE.Vector3(0, (noise(i, 2) - 0.45) * 40, (noise(i, 3) - 0.5) * 70)); out.y = Math.max(0.5, out.y); }, '#8fe3d2', 0.13); scene.add(dust);

  const cart = sled(UP), rival = ghost ? sled(GOLD) : null; cart.scale.setScalar(race ? 1.7 : 0.8); rival?.scale.setScalar(1.7); scene.add(cart); if (rival) scene.add(rival);
  const beam = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: GOLD, transparent: true, opacity: 0.6 })); beam.frustumCulled = false; if (ghost) scene.add(beam);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), basis = new THREE.Matrix4(), low = Math.min(...values, ...ghosts), top = Math.max(...values, ...(race ? ghosts : [])), middle = (height(low) + height(top)) / 2;
  const seat = (group: THREE.Group, track: Track, p: number) => { track.read(track.ahead, p, a).normalize(); track.read(track.up, p, b).normalize(); c.crossVectors(a, b).normalize(); basis.makeBasis(a, b, c); group.quaternion.setFromRotationMatrix(basis); track.read(track.points, p, group.position); };
  return {
    scene, bloom: 0.42,
    front(out, aspect) { out.fov = 24; const far = Math.max(LENGTH / 2 / aspect, (height(top) - height(low)) * 0.75) * 1.16 / Math.tan((12 * Math.PI) / 180); out.eye.set(LENGTH / 2, middle, far); out.look.set(LENGTH / 2, middle, 0); out.up.set(0, 1, 0); out.fog = 0; },
    ride(out, p, aspect, now) {
      const tall = aspect < 0.8;
      if (race && ghost) {
        // vedle obou vozíků, ať je pořád vidět, o kolik je duch výš
        mine.read(mine.points, p, a); ghost.read(ghost.points, p, b); const gap = Math.abs(b.y - a.y), back = 19 + gap * (tall ? 1.5 : 1.25);
        out.look.lerpVectors(a, b, 0.5).add(new THREE.Vector3(9, 0, 0)); out.eye.set(a.x - back * 0.72, (a.y + b.y) / 2 + 6 + gap * 0.22, a.z + back * 0.9); out.up.set(0, 1, 0); out.fov = tall ? 66 : 54; out.fog = 0.0019; return;
      }
      mine.read(mine.points, p, a); mine.read(mine.up, p, b); mine.read(mine.ahead, p, c); const dive = Math.max(0, -c.y);
      out.eye.copy(a).addScaledVector(b, 2.15).addScaledVector(c, -3.4); mine.read(mine.points, p + 2.4, out.look).addScaledVector(b, 1.3); out.up.copy(b).lerp(new THREE.Vector3(0, 1, 0), 0.25).normalize();
      out.eye.y += Math.sin(now * 19) * 0.012 * (1 + dive * 3); out.fov = (tall ? 84 : 70) + dive * 14; out.fog = 0.0031;
    },
    around(out, angle, aspect) { const reach = (LENGTH * 0.93) / Math.min(1.25, Math.max(0.8, aspect * 0.8)); out.eye.set(LENGTH / 2 + Math.sin(angle) * reach, middle + reach * 0.26, Math.cos(angle) * reach); out.look.set(LENGTH / 2, middle * 0.75, 0); out.up.set(0, 1, 0); out.fov = 46; out.fog = 0.0004; },
    pace(p) { if (race) return 1; mine.read(mine.ahead, p, a); return 1 + Math.max(0, -a.y) * 1.5 - Math.max(0, a.y) * 0.45; },
    update(p, _now, fog, riding) {
      const near = smooth(0.0005, 0.0013, fog); dust.visible = riding && near > 0; (dust.material as THREE.PointsMaterial).opacity = near * 0.55; for (const line of bold) { line.visible = near < 1; line.material.opacity = 1 - near; }
      haze.density = fog; (land.material as THREE.ShaderMaterial).uniforms.uFog.value = fog;
      seat(cart, mine, p); if (rival && ghost) { seat(rival, ghost, p); const line = beam.geometry.attributes.position as THREE.BufferAttribute; line.setXYZ(0, cart.position.x, cart.position.y + 0.3, cart.position.z); line.setXYZ(1, rival.position.x, rival.position.y + 0.3, rival.position.z); line.needsUpdate = true; }
      for (const gate of gates) { const near = Math.exp(-Math.pow((p - gate.i) / 0.7, 2)), passed = smooth(gate.i + 0.4, gate.i + 1.6, p); gate.ring.scale.setScalar(1 + near * 0.35); (gate.ring.material as THREE.MeshBasicMaterial).opacity = 1 - passed * 0.55; }
    },
    spot: (i, out) => out.copy(mine.points[i * FINE]),
  };
};
export const gapAt = (p: number) => at(trades.map(t => t.ghost - t.equity), p);
