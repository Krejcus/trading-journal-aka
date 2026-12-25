import * as THREE from 'three';
import { at, big, count, MONTHS, signed, START, trades } from './data';
import { DOWN, label, noise, sky, smooth, UP, type World } from './kit';

const STEP = 3.6, LENGTH = (count - 1) * STEP, BASE = 24, SCALE = 0.0034, SIDE = 190, PAD = 170;
const values = trades.map(t => t.equity), height = (v: number) => BASE + (v - START) * SCALE;
const SUN = new THREE.Vector3(1, 0.17, -0.5).normalize();
const value2 = (x: number, y: number) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v), h = (m: number, n: number) => noise(m * 1.31 + n * 57.7, 7); return (h(i, j) * (1 - a) + h(i + 1, j) * a) * (1 - b) + (h(i, j + 1) * (1 - a) + h(i + 1, j + 1) * a) * b; };
/** Hřebeny: ostré vrcholy, měkká údolí. */
const ridges = (x: number, y: number) => { let sum = 0, amp = 0.55, f = 1; for (let k = 0; k < 5; k++) { const v = 1 - Math.abs(value2(x * f, y * f) * 2 - 1); sum += v * v * amp; amp *= 0.47; f *= 2.07; } return sum; };
const wander = (x: number) => 15 * Math.sin(x * 0.021) + 6 * Math.sin(x * 0.057 + 2);
const terrain = (x: number, z: number) => {
  const p = x / STEP, along = height(at(values, p)) * (p < 0 ? smooth(-60, 0, p) : 1 - smooth(count - 1, count + 30, p)), off = Math.abs(z - wander(x)), fall = Math.exp(-off / 34), rough = smooth(0, 26, off);
  const rim = 1 - smooth(SIDE * 0.72, SIDE, Math.abs(z)), brink = smooth(-PAD, -PAD + 60, x) * (1 - smooth(LENGTH + PAD - 60, LENGTH + PAD, x));
  return (along * (fall * (1 - rough * 0.25) + rough * 0.3 * ridges(x * 0.021 + 3, z * 0.021)) + rough * ridges(x * 0.045, z * 0.045 + 9) * 15 * Math.exp(-off / 120) + smooth(70, 150, off) * ridges(x * 0.012 + 20, z * 0.012) * (z > 0 ? 17 : 44)) * rim * brink - 7 * (2 - rim * brink);
};

export const peaks = (): World => {
  const scene = new THREE.Scene(), haze = new THREE.FogExp2('#c98a72', 0.003); scene.fog = haze; const fog = { value: 0 };
  scene.add(sky(`uniform vec3 uSun; void main(){ vec3 d = normalize(vDir); float h = d.y, s = max(dot(d, uSun), 0.);
    vec3 c = mix(vec3(.92, .43, .22), vec3(.36, .22, .30), smoothstep(-.02, .22, h)); c = mix(c, vec3(.055, .085, .17), smoothstep(.12, .62, h)); c = mix(vec3(.22, .16, .21), c, smoothstep(-.25, .02, h));
    c += vec3(1., .55, .25) * pow(s, 9.) * .55 + vec3(1., .8, .5) * pow(s, 90.) * .7 + vec3(1.6, 1.3, .9) * smoothstep(.9991, .9995, s);
    float band = sin(h * 46. + d.x * 3. + sin(d.z * 5.) * 1.5) * .5 + .5; c += vec3(.5, .2, .12) * band * smoothstep(.02, .10, h) * smoothstep(.30, .14, h) * .16; gl_FragColor = vec4(c, 1.); }`, { uSun: { value: SUN } }));

  const wide = Math.ceil((LENGTH + PAD * 2) / 1.45), deep = 190, shape = new THREE.PlaneGeometry(LENGTH + PAD * 2, SIDE * 2, wide, deep), spots = shape.attributes.position;
  // hustší síť u hřebene
  for (let i = 0; i < spots.count; i++) { const x = spots.getX(i) + LENGTH / 2, raw = spots.getY(i) / SIDE, z = Math.sign(raw) * Math.pow(Math.abs(raw), 1.75) * SIDE + wander(x) * (1 - Math.abs(raw)); spots.setXYZ(i, x, terrain(x, z), z); }
  shape.computeVertexNormals();
  const land = new THREE.Mesh(shape, new THREE.ShaderMaterial({
    uniforms: { uFog: fog, uSun: { value: SUN }, uTop: { value: height(Math.max(...values)) } }, side: THREE.DoubleSide,
    vertexShader: 'varying vec3 vW; varying vec3 vN; varying float vD; void main(){ vW = position; vN = normal; vec4 v = modelViewMatrix * vec4(position, 1.); vD = length(v.xyz); gl_Position = projectionMatrix * v; }',
    fragmentShader: `varying vec3 vW; varying vec3 vN; varying float vD; uniform float uFog; uniform vec3 uSun; uniform float uTop;
      float h2(vec2 p){ return fract(sin(dot(p, vec2(12.98, 78.23))) * 43758.5); } float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f *= f * (3. - 2. * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + 1.), f.x), f.y); }
      void main(){ vec3 n = normalize(vN); if (n.y < 0.) n = -n; float g = n2(vW.xz * .9) * .6 + n2(vW.xz * 2.7) * .4; n = normalize(n + (vec3(n2(vW.xz * 1.6), .5, n2(vW.zx * 1.6 + 7.)) - .5) * .5);
        vec3 rock = mix(vec3(.050, .052, .068), vec3(.125, .098, .100), g), moss = vec3(.030, .050, .052), snow = vec3(.66, .70, .80);
        vec3 c = mix(moss, rock, smoothstep(4., 22., vW.y + g * 9.)); float white = smoothstep(.48, .74, n.y + g * .16) * smoothstep(20., 44., vW.y + g * 13.); c = mix(c, snow, white);
        float sun = max(dot(n, uSun), 0.), shade = .5 + .5 * n.y; vec3 light = vec3(1.9, .98, .55) * sun * 1.5 + vec3(.20, .24, .40) * shade; c *= light;
        float f = 1. - exp(-pow(vD * uFog, 2.)); f = clamp(f + exp(-max(vW.y, 0.) * .16) * .35 * smoothstep(20., 160., vD) * step(.0004, uFog), 0., 1.); gl_FragColor = vec4(mix(c, vec3(.52, .27, .22), f), 1.); }`,
  })); land.frustumCulled = false; scene.add(land);
  const lake = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), new THREE.MeshBasicMaterial({ color: '#7a4a48' })); lake.rotation.x = -Math.PI / 2; lake.position.y = -0.4; scene.add(lake);

  // samotná equity: svítící stezka po hřebeni
  const fine = (count - 1) * 5, colors: number[] = [], path: THREE.Vector3[] = Array.from({ length: fine + 1 }, (_, j) => { const x = (j / 5) * STEP; return new THREE.Vector3(x, terrain(x, wander(x)) + 0.75, wander(x)); });
  const rope = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(path), fine, 0.2, 6, false), tone = new THREE.Color();
  for (let j = 0; j <= fine; j++) { tone.copy(trades[Math.min(count - 1, Math.ceil(j / 5))].pnl < 0 ? DOWN : UP).multiplyScalar(1.5); for (let k = 0; k < 7; k++) colors.push(tone.r, tone.g, tone.b); }
  rope.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3)); scene.add(new THREE.Mesh(rope, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })));
  const pick = (p: number, out: THREE.Vector3) => { const j = Math.max(0, Math.min(fine - 0.001, p * 5)), i = Math.floor(j); return out.lerpVectors(path[i], path[i + 1], j - i); };

  const halo = document.createElement('canvas'); halo.width = halo.height = 128; { const c = halo.getContext('2d')!, g = c.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.4, 'rgba(255,255,255,.35)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, 128, 128); }
  const puff = new THREE.CanvasTexture(halo), mist: THREE.Sprite[] = [];
  for (let i = 0; i < 46; i++) { const cloud = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff, color: '#e8a283', transparent: true, opacity: 0.1 + noise(i, 3) * 0.1, depthWrite: false, fog: false })), side = i % 2 ? 1 : -1; cloud.position.set(noise(i, 1) * (LENGTH + 160) - 80, 5 + noise(i, 2) * 13, side * (42 + noise(i, 4) * 80)); cloud.scale.set(70 + noise(i, 5) * 60, 13 + noise(i, 6) * 12, 1); mist.push(cloud); scene.add(cloud); }
  const beacon = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff, color: '#fff3d6', transparent: true, depthWrite: false, fog: false })); beacon.scale.setScalar(4.5); scene.add(beacon);
  const v = new THREE.Vector3();
  big.forEach(i => { const { pnl } = trades[i], tag = label(signed(pnl), pnl < 0 ? '#ffc2cc' : '#d9ffef', 2.3); tag.position.copy(pick(i, v)).add(new THREE.Vector3(0, 4.4, 0)); scene.add(tag); });
  trades.forEach((t, i) => { if (i && trades[i - 1].month === t.month) return; const name = label(MONTHS[t.month], '#ffe9d8', 2.6, 600); name.position.copy(pick(i, v)).add(new THREE.Vector3(0, 9.5, 0)); name.material.opacity = 0.75; scene.add(name); });
  // vyhlazená výška kamery, aby neposkakovala po obchodech
  const calm = values.map((_, i) => { let sum = 0; for (let k = -9; k <= 9; k++) sum += height(at(values, i + k)); return sum / 19; }), top = height(Math.max(...values));
  return {
    scene, bloom: 0.22, film: true,
    front(out, aspect) { const far = Math.max((LENGTH / 2 / aspect) * 1.14, 60) / Math.tan((12 * Math.PI) / 180); out.eye.set(LENGTH / 2, top * 0.6 + far * 0.03, far); out.look.set(LENGTH / 2, top * 0.5, 0); out.up.set(0, 1, 0); out.fov = 24; out.fog = 0.00035; },
    ride(out, p, aspect, now) { const x = p * STEP, y = at(calm, p), tall = aspect < 0.8; out.eye.set(x - 30, y + 14 + Math.sin(now * 0.3) * 0.6, wander(x - 30) + 21); pick(Math.min(count - 1, p + 6), out.look); out.look.y = at(calm, p + 6) + 1; if (p + 6 > count - 1) out.look.x = (p + 6) * STEP; out.look.z = wander(out.look.x); out.up.set(0, 1, 0); out.fov = tall ? 72 : 54; out.fog = 0.0034; },
    around(out, angle, aspect) { const reach = (LENGTH * 0.86) / Math.min(1.25, Math.max(0.8, aspect * 0.8)); out.eye.set(LENGTH / 2 + Math.sin(angle) * reach, top + reach * 0.24, Math.cos(angle) * reach); out.look.set(LENGTH / 2, top * 0.4, 0); out.up.set(0, 1, 0); out.fov = 46; out.fog = 0.0009; },
    pace: () => 0.8,
    update(p, now, density) { haze.density = density; fog.value = density; pick(p, beacon.position); beacon.position.y += 0.4; beacon.scale.setScalar(4.2 + Math.sin(now * 3) * 0.4); mist.forEach((cloud, i) => { cloud.position.x += Math.sin(now * 0.05 + i) * 0.006; }); },
    spot: (i, out) => pick(i, out),
  };
};
