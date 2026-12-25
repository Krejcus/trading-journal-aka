import * as THREE from 'three';
import { at, big, count, MONTHS, signed, START, trades } from './data';
import { DOWN, HASH, label, NIGHT, noise, plate, sky, smooth, UP, type World } from './kit';

const BLOCK = 34, ROAD = 7;
const FOG = 'float f = 1. - exp(-pow(vD * uFog, 2.)); gl_FragColor = vec4(pow(mix(c, vec3(.030, .085, .092), f), vec3(1.55)) * 1.25, 1.);';
/** Čtvrť = měsíc, parcela = obchod; střídavě vlevo a vpravo od hlavní třídy, od středu ven. */
const plots = (() => {
  const seen = new Array(12).fill(0);
  return trades.map(t => { const k = seen[t.month]++, side = k % 2 ? 1 : -1, slot = Math.floor(k / 2), column = slot % 3, row = Math.floor(slot / 3); return new THREE.Vector3(t.month * BLOCK + 6.5 + column * 9, 0, side * (ROAD + 4 + row * 9)); });
})();
const LENGTH = 12 * BLOCK, money = trades.map(t => t.equity);

export const city = (): World => {
  const scene = new THREE.Scene(), haze = new THREE.FogExp2('#0a2226', 0.004); scene.fog = haze; scene.add(sky(NIGHT));
  const fog = { value: 0 }, clock = { value: 0 };
  const land = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), new THREE.ShaderMaterial({
    uniforms: { uFog: fog },
    vertexShader: 'varying vec3 vW; varying vec3 vV; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; vec4 v = viewMatrix * w; vV = v.xyz; gl_Position = projectionMatrix * v; }',
    fragmentShader: `varying vec3 vW; varying vec3 vV; uniform float uFog;
      float edge(float d, float w){ return 1. - smoothstep(w, w + fwidth(d) * 1.5 + .001, abs(d)); }
      void main(){ float vD = length(vV); vec3 c = vec3(.007, .013, .023); float x = mod(vW.x, ${BLOCK}.), z = abs(vW.z); float inCity = step(0., vW.x) * step(vW.x, ${LENGTH}.) * step(z, 46.);
        float road = max(step(z, ${ROAD - 1}.), step(${BLOCK - 4}., x)); c = mix(c, vec3(.045, .072, .094), (1. - road) * inCity);
        c += vec3(.75, .62, .38) * edge(z - .0, .07) * step(.5, fract(vW.x / 5.)) * .5 * inCity; c += vec3(.10, .42, .36) * edge(z - ${ROAD - 1}., .06) * inCity * step(x, ${BLOCK - 4}.);
        c += vec3(.05, .16, .15) * (edge(x - .1, .05) + edge(x - ${BLOCK - 4}., .05)) * inCity * step(${ROAD - 1}., z);
        ${FOG} }`,
  })); land.rotation.x = -Math.PI / 2; scene.add(land);

  const wins = trades.filter(t => t.pnl >= 0), losses = trades.filter(t => t.pnl < 0), tallest = Math.max(...wins.map(t => t.pnl)), deepest = Math.max(...losses.map(t => -t.pnl));
  const size = (pnl: number) => 2.5 + (pnl / tallest) * 36;
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0); box.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(wins.map(t => noise(t.i, 9))), 1)); box.setAttribute('aTall', new THREE.InstancedBufferAttribute(new Float32Array(wins.map(t => size(t.pnl))), 1));
  const towers = new THREE.InstancedMesh(box, new THREE.ShaderMaterial({
    uniforms: { uFog: fog, uTime: clock },
    vertexShader: 'attribute float aSeed; attribute float aTall; varying vec3 vP; varying vec3 vN; varying float vD; varying float vSeed; varying float vTall; varying vec2 vWide; void main(){ vec4 w = instanceMatrix * vec4(position, 1.); vP = w.xyz; vN = normal; vSeed = aSeed; vTall = aTall; vec4 v = viewMatrix * modelMatrix * w; vD = length(v.xyz); vWide = position.xz; gl_Position = projectionMatrix * v; }',
    fragmentShader: `varying vec3 vP; varying vec3 vN; varying float vD; varying float vSeed; varying float vTall; varying vec2 vWide; uniform float uFog; uniform float uTime; ${HASH}
      void main(){ float side = abs(vN.x) > .5 ? vWide.y : vWide.x; vec3 c = vec3(.045, .078, .108) * (.7 + .5 * max(0., vN.x * -.6 + vN.z * .7) + .5 * vN.y);
        if (vN.y < .5) { vec2 g = vec2((side + .5) * 7., vP.y * 1.15); vec2 id = floor(g), q = fract(g); float far = smoothstep(.9, .3, max(fwidth(g.x), fwidth(g.y)));
          float lit = step(.52, hash2(id + vSeed * 97. + vN.xz * 13.)); float flick = .75 + .25 * sin(uTime * .6 + hash2(id.yx + vSeed * 31.) * 40.);
          float pane = step(.2, q.x) * step(q.x, .8) * step(.25, q.y) * step(q.y, .78); vec3 warm = mix(vec3(1., .78, .46), vec3(.42, 1., .80), step(.45, hash2(id * 1.7 + vSeed)));
          c += warm * mix(.17, pane * lit, far) * .62 * flick; c += vec3(.05, .85, .56) * smoothstep(.45, .1, vTall - vP.y) * 1.2; c += vec3(.03, .30, .22) * smoothstep(5., 0., vP.y) * .35; }
        else { vec2 e = abs(vWide); c += vec3(.05, .85, .56) * smoothstep(.44, .49, max(e.x, e.y)) * 1.2; }
        ${FOG} }`,
  }), wins.length); towers.frustumCulled = false; scene.add(towers);

  // Ztráta = kráter: val kolem a žhnoucí dno.
  const bowl = new THREE.LatheGeometry([[0, 0.03], [0.3, 0.05], [0.52, 0.12], [0.7, 0.3], [0.8, 0.42], [0.88, 0.36], [1, 0.12], [1.25, 0.01]].map(([x, y]) => new THREE.Vector2(x, y)), 40), paint: number[] = [], where = bowl.attributes.position;
  for (let i = 0; i < where.count; i++) { const reach = Math.hypot(where.getX(i), where.getZ(i)), heat = Math.pow(Math.max(0, 1 - reach / 0.82), 1.3); paint.push(0.03 + heat * 1.7 + (reach > 0.72 && reach < 0.86 ? 0.35 : 0), 0.035 + heat * 0.24 + (reach > 0.72 && reach < 0.86 ? 0.05 : 0), 0.05 + heat * 0.3 + (reach > 0.72 && reach < 0.86 ? 0.09 : 0)); }
  bowl.setAttribute('color', new THREE.Float32BufferAttribute(paint, 3));
  const craters = new THREE.InstancedMesh(bowl, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), losses.length); craters.frustumCulled = false; scene.add(craters);
  // kouř nad většími krátery
  const embers: number[] = []; losses.forEach(t => { const strong = -t.pnl / deepest; for (let k = 0; k < Math.round(strong * 16); k++) embers.push(t.i, noise(t.i * 31 + k, 1), noise(t.i * 31 + k, 2), noise(t.i * 31 + k, 3) * strong); });
  const sparks = new Float32Array((embers.length / 4) * 3), sparkShape = new THREE.BufferGeometry(); sparkShape.setAttribute('position', new THREE.BufferAttribute(sparks, 3));
  const spark = new THREE.Points(sparkShape, new THREE.PointsMaterial({ color: '#ff6a5a', size: 0.22, transparent: true, opacity: 0.8, depthWrite: false })); spark.frustumCulled = false; scene.add(spark);

  const tags = big.map(i => { const { pnl } = trades[i], tag = label(signed(pnl), pnl < 0 ? '#ff8da2' : '#7df5cb', 2.3); tag.position.copy(plots[i]).setY(pnl < 0 ? 5 : size(pnl) + 2.6); scene.add(tag); return { i, tag }; });
  MONTHS.forEach((name, m) => { const sign = plate(name.toUpperCase(), '#8fc7c2', 3.6); sign.rotation.set(-Math.PI / 2, 0, -Math.PI / 2); sign.position.set(m * BLOCK + 8, 0.06, 0); scene.add(sign); });
  const cars = new Float32Array(150 * 3), paintCar = new Float32Array(150 * 3), carShape = new THREE.BufferGeometry(); for (let i = 0; i < 150; i++) new THREE.Color(i % 2 ? '#ffe3b0' : '#ff5b5b').toArray(paintCar, i * 3);
  carShape.setAttribute('position', new THREE.BufferAttribute(cars, 3)); carShape.setAttribute('color', new THREE.BufferAttribute(paintCar, 3)); const traffic = new THREE.Points(carShape, new THREE.PointsMaterial({ size: 0.42, vertexColors: true })); traffic.frustumCulled = false; scene.add(traffic);

  const xOf = (p: number) => { const i = Math.max(0, Math.min(count - 1.001, p)), k = Math.floor(i); return trades[k].month * BLOCK + (trades[k + 1].month - trades[k].month) * BLOCK * (i - k) + ((trades[k].date.getDate() * (1 - i + k) + trades[k + 1].date.getDate() * (i - k)) / 31) * BLOCK; };
  // plynulá dráha kamery: průměr přes okolní obchody
  const line = Array.from({ length: count }, (_, i) => { let sum = 0; for (let k = -6; k <= 6; k++) sum += xOf(i + k); return sum / 13; }), glide = (p: number) => { const i = Math.max(0, Math.min(count - 1.001, p)), k = Math.floor(i); return line[k] + (line[k + 1] - line[k]) * (i - k); };
  // equity jako světelná linka v obloze nad třídou
  const high = (v: number) => 47 + (v - START) * 0.0017, fine = (count - 1) * 4, arc = new THREE.CatmullRomCurve3(trades.map((t, i) => new THREE.Vector3(line[i], high(t.equity), 0)), false, 'catmullrom', 0.3), wire = new THREE.TubeGeometry(arc, fine, 0.34, 6, false), dye: number[] = [];
  for (let j = 0; j <= fine; j++) { const c = trades[Math.min(count - 1, Math.ceil(j / 4))].pnl < 0 ? DOWN : UP; for (let k = 0; k < 7; k++) dye.push(c.r * 1.2, c.g * 1.2, c.b * 1.2); }
  wire.setAttribute('color', new THREE.Float32BufferAttribute(dye, 3)); scene.add(new THREE.Mesh(wire, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })));
  const head = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), new THREE.MeshBasicMaterial({ color: '#eafff7', fog: false })); scene.add(head);
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), scale = new THREE.Vector3(), spot = new THREE.Vector3(); let drawn = -1, whole = 1, kept = -1, last = 0;
  const grow = (p: number) => {
    if (Math.abs(p - drawn) < 1e-4 && kept === whole) return; drawn = p; kept = whole;
    const risen = (i: number) => { return Math.max(whole, smooth(i - 13, i - 5, p)); };
    wins.forEach((t, k) => { const g = risen(t.i), wide = 4.4 + noise(t.i, 4) * 1.8; matrix.compose(spot.copy(plots[t.i]), turn, scale.set(wide, Math.max(0.001, size(t.pnl) * g), 4.4 + noise(t.i, 5) * 1.8)); towers.setMatrixAt(k, matrix); });
    losses.forEach((t, k) => { const g = risen(t.i), wide = (1.7 + (-t.pnl / deepest) * 3) * g; matrix.compose(spot.copy(plots[t.i]), turn, scale.set(Math.max(0.001, wide), Math.max(0.001, wide * 0.7), Math.max(0.001, wide))); craters.setMatrixAt(k, matrix); });
    towers.instanceMatrix.needsUpdate = craters.instanceMatrix.needsUpdate = true; for (const { i, tag } of tags) tag.material.opacity = Math.max(whole, smooth(i - 8, i - 4, p));
  };
  return {
    scene, bloom: 0.5,
    front(out, aspect) { const far = Math.max((LENGTH / 2 / aspect) * 1.14, 62) / Math.tan((12 * Math.PI) / 180); out.eye.set(LENGTH / 2, 50, far); out.look.set(LENGTH / 2, 42, 0); out.up.set(0, 1, 0); out.fov = 24; out.fog = 0; },
    ride(out, p, aspect, now) { const x = glide(p), tall = aspect < 0.8, weave = Math.sin(x * 0.021) * 4.5; out.eye.set(x - 22, 15 + Math.sin(x * 0.014) * 5 + Math.sin(now * 0.7) * 0.15, weave); out.look.set(x + 24, 13, Math.sin((x + 46) * 0.021) * 4.5); out.up.set(0, 1, -Math.cos(x * 0.021) * 0.1).normalize(); out.fov = tall ? 80 : 62; out.fog = 0.0062; },
    around(out, angle, aspect) { const reach = (LENGTH * 0.92) / Math.min(1.25, Math.max(0.8, aspect * 0.8)); out.eye.set(LENGTH / 2 + Math.sin(angle) * reach, reach * 0.36, Math.cos(angle) * reach); out.look.set(LENGTH / 2, 22, 0); out.up.set(0, 1, 0); out.fov = 46; out.fog = 0.0006; },
    pace: () => 1,
    update(p, now, density, riding) {
      haze.density = density; fog.value = density; clock.value = now; head.position.set(glide(p), high(at(money, p)), 0); whole = riding ? Math.max(0, whole - Math.min(0.1, now - last) / 1.6) : Math.min(1, whole + Math.min(0.1, now - last) / 1.6); last = now; grow(p + 6);
      for (let i = 0; i < 150; i++) { const out = i % 2, run = (noise(i, 1) * LENGTH + now * (9 + noise(i, 2) * 9)) % LENGTH; cars[i * 3] = out ? LENGTH - run : run; cars[i * 3 + 1] = 0.45; cars[i * 3 + 2] = (out ? -1 : 1) * (2 + (i % 3) * 1.2); } carShape.attributes.position.needsUpdate = true;
      for (let k = 0; k < embers.length / 4; k++) { const i = embers[k * 4], a = embers[k * 4 + 1] * 6.283, life = (embers[k * 4 + 2] + now * 0.16) % 1, strong = embers[k * 4 + 3], shown = Math.max(whole, smooth(i - 11, i - 7, p)); sparks[k * 3] = plots[i].x + Math.cos(a) * (0.8 + life); sparks[k * 3 + 1] = shown < 0.5 ? -5 : 0.3 + life * (3 + strong * 7); sparks[k * 3 + 2] = plots[i].z + Math.sin(a) * (0.8 + life); } sparkShape.attributes.position.needsUpdate = true;
    },
    spot: (i, out) => out.copy(plots[i]).setY(trades[i].pnl < 0 ? 1 : size(trades[i].pnl) * 0.6),
  };
};
