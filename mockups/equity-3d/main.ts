import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { city } from './city';
import { coaster, gapAt } from './coaster';
import { at, count, day, money, signed, START, trades } from './data';
import { freeScene, pose, smooth, type Pose, type World } from './kit';
import { peaks } from './peaks';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const query = new URLSearchParams(location.search), still = query.has('still');
const LOOKS: { name: string; make: () => World; end: string }[] = [
  { name: 'Horská dráha', make: () => coaster(false), end: 'Celý rok na jedné trati' },
  { name: 'Závod s duchem', make: () => coaster(true), end: 'Zlatá trať = jen obchody podle plánu' },
  { name: 'Město', make: city, end: 'Každý obchod je budova nebo kráter' },
  { name: 'Pohoří', make: peaks, end: 'Rok jako jeden hřeben' },
];
const stage = $<HTMLCanvasElement>('stage'), renderer = new THREE.WebGLRenderer({ canvas: stage, antialias: false, powerPreference: 'high-performance' });
renderer.toneMappingExposure = 0.92;
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 6000), target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }), composer = new EffectComposer(renderer, target);
const pass = new RenderPass(new THREE.Scene(), camera), bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.4, 0.55, 0.82); composer.addPass(pass); composer.addPass(bloom); composer.addPass(new OutputPass());
let ratio = Math.min(devicePixelRatio, 2), width = 1, height = 1;
const fit = () => { width = innerWidth; height = innerHeight; renderer.setPixelRatio(ratio); renderer.setSize(width, height, false); composer.setPixelRatio(ratio); composer.setSize(width, height); bloom.resolution.set(width / 2, height / 2); camera.aspect = width / height; };
addEventListener('resize', () => { fit(); if (ready) composer.render(); }); fit();

type Mode = 'front' | 'ride' | 'around';
let look = -1, world: World, mode: Mode = 'front', place = 0, playing = true, speed = 1, since = 0, now = 0, angle = 0.5, blend = 1, shown = -1, picked = -1, yaw = 0, pitch = 0, held = false, ready = false;
const from = pose(), to = pose(), view = pose(), spot = new THREE.Vector3(), rig = new THREE.Matrix4();
const copy = (a: Pose, b: Pose) => { a.eye.copy(b.eye); a.look.copy(b.look); a.up.copy(b.up); a.fov = b.fov; a.fog = b.fog; };
const go = (next: Mode) => { copy(from, view); mode = next; blend = 0; since = 0; document.body.dataset.mode = next; if (next === 'around') angle = width < height ? 0.95 : 0.35; $('hint').textContent = next === 'around' ? LOOKS[look].end : ''; };
const buttons = LOOKS.map((item, i) => { const b = document.createElement('button'); b.textContent = item.name; b.onclick = () => open(i); $('looks').append(b); return b; });

const open = (next: number) => {
  if (next === look) { restart(); return; }
  $('veil').classList.add('on'); buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === next)));
  setTimeout(() => {
    if (world) freeScene(world.scene);
    look = next; world = LOOKS[next].make(); pass.scene = world.scene; renderer.toneMapping = world.film ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping; bloom.strength = world.bloom; bloom.threshold = 0.82;
    document.body.dataset.look = String(next); shown = -1; begin(); renderer.compile(world.scene, camera); composer.render(); $('veil').classList.remove('on'); ready = true;
  }, world ? 260 : 30);
};
const begin = () => { place = 0; playing = true; yaw = pitch = 0; close(); mode = 'front'; since = 0; blend = 1; document.body.dataset.mode = 'front'; $('hint').textContent = 'Tvoje křivka'; paintPlay(); world.front(view, camera.aspect); };
const restart = () => { place = 0; playing = true; close(); go('ride'); paintPlay(); };
const paintPlay = () => { const run = playing && mode !== 'around'; $('play').innerHTML = run ? '<svg viewBox="0 0 24 24"><path d="M7 5h3.5v14H7zM13.500 5H17v14h-3.500z"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>'; $('play').setAttribute('aria-label', run ? 'Zastavit' : 'Přehrát'); };
const toggle = () => { if (mode === 'around') restart(); else { playing = !playing; close(); paintPlay(); } };

const card = $('card');
const close = () => { picked = -1; card.classList.remove('on'); };
const show = (i: number) => {
  const t = trades[i]; picked = i; playing = false; paintPlay();
  card.innerHTML = `<b class="${t.pnl < 0 ? 'down' : t.pnl > 0 ? 'up' : ''}">${signed(t.pnl)}</b><span>${day(t.date)} · ${t.side} MNQ · ${(t.r < 0 ? '−' : '') + Math.abs(t.r).toFixed(1).replace('.', ',')} R</span><span>${t.setup} · ${t.plan ? 'podle plánu' : 'mimo plán'}</span>`; card.classList.add('on');
};
const track = $<HTMLInputElement>('track'); track.max = String(count - 1);
track.oninput = () => { place = +track.value; if (mode !== 'ride') go('ride'); playing = false; close(); paintPlay(); };
$('play').onclick = toggle; $('all').onclick = () => { close(); if (mode === 'around') { playing = true; go('ride'); } else go('around'); paintPlay(); };
$('speed').onclick = () => { speed = speed === 1 ? 2 : speed === 2 ? 4 : 1; $('speed').textContent = `${speed}×`; };
addEventListener('keydown', e => { if (e.code === 'Space') { e.preventDefault(); toggle(); } if (e.key >= '1' && e.key <= '4') open(+e.key - 1); });

let downX = 0, downY = 0, lastX = 0, lastY = 0;
stage.onpointerdown = e => { held = true; downX = lastX = e.clientX; downY = lastY = e.clientY; stage.setPointerCapture(e.pointerId); };
stage.onpointermove = e => { if (!held) return; const x = e.clientX - lastX, y = e.clientY - lastY; lastX = e.clientX; lastY = e.clientY; if (mode === 'around') angle -= x * 0.005; else { yaw = Math.max(-1.6, Math.min(1.6, yaw + x * 0.004)); pitch = Math.max(-0.7, Math.min(0.7, pitch + y * 0.003)); } };
stage.onpointercancel = () => { held = false; };
stage.onpointerup = e => {
  held = false; if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6 || mode === 'front') return;
  let best = -1, near = 46;
  for (let i = 0; i < count; i++) { if (mode === 'ride' && Math.abs(i - place) > 22) continue; world.spot(i, spot).project(camera); if (spot.z > 1) continue; const far = Math.hypot((spot.x + 1) * width / 2 - e.clientX, (1 - spot.y) * height / 2 - e.clientY); if (far < near) { near = far; best = i; } }
  if (best >= 0) show(best); else if (picked >= 0) close();
};

const values = trades.map(t => t.equity);
const words = () => {
  const p = mode === 'ride' ? place : count - 1, i = Math.min(count - 1, Math.floor(p + 0.001));
  $('money').textContent = money(at(values, p));
  if (i === shown) { if (look === 1) $('gap').textContent = signed(gapAt(p)); return; }
  shown = i; const t = trades[i]; $('date').textContent = mode === 'ride' ? `${day(t.date)} 2026` : 'Rok 2026';
  const change = mode === 'ride' ? t.pnl : t.equity - START, last = $('last'); last.textContent = signed(change); last.className = change < 0 ? 'down' : 'up'; if (look === 1) $('gap').textContent = signed(gapAt(p));
};
const RATE = count / 52;
let slow = 0, frames = 0, spent = 0;
const step = (dt: number) => {
  now += dt; since += dt; if (blend < 1) blend = Math.min(1, blend + dt / (mode === 'around' ? 3.2 : 2.4));
  if (mode === 'front' && since > 1.3) go('ride');
  if (mode === 'ride' && playing && blend > 0.55) { place += dt * RATE * speed * world.pace(place) * smooth(0.55, 1, blend) * (0.35 + 0.65 * smooth(0, 4, place)); if (place >= count - 1) { place = count - 1; go('around'); paintPlay(); } }
  if (mode === 'around' && !held && picked < 0) angle += dt * 0.09;
  if (!held && mode === 'ride' && playing) { yaw *= Math.exp(-dt * 2.2); pitch *= Math.exp(-dt * 2.2); }
  if (mode === 'front') world.front(to, camera.aspect); else if (mode === 'ride') world.ride(to, place, camera.aspect, now); else world.around(to, angle, camera.aspect);
  if (blend >= 1) copy(view, to); else {
    const k = blend < 0.5 ? 4 * blend ** 3 : 1 - Math.pow(-2 * blend + 2, 3) / 2;
    view.eye.lerpVectors(from.eye, to.eye, k); view.look.lerpVectors(from.look, to.look, k); view.up.lerpVectors(from.up, to.up, k).normalize(); view.fov = from.fov + (to.fov - from.fov) * k; view.fog = from.fog + (to.fog - from.fog) * k * k;
    // z dálky by hustá mlha zakryla celý svět, proto při příletu houstne až zblízka
    view.fog = Math.min(view.fog, 0.45 / view.eye.distanceTo(view.look));
  }
  camera.position.copy(view.eye); camera.up.copy(view.up); rig.lookAt(view.eye, view.look, view.up); camera.quaternion.setFromRotationMatrix(rig);
  if (mode === 'ride') { camera.rotateY(yaw); camera.rotateX(pitch); }
  camera.fov = view.fov; camera.near = Math.max(0.1, view.eye.distanceTo(view.look) * 0.004); camera.updateProjectionMatrix();
  world.update(mode === 'ride' ? place : mode === 'front' ? 0 : count - 1, now, view.fog, mode === 'ride');
  if (mode === 'ride') track.value = String(place); words(); composer.render();
};
let before = 0;
const loop = (time: number) => {
  requestAnimationFrame(loop); if (!ready || still) { before = time; return; }
  const gone = (time - before) / 1000; before = time; if (gone > 0.4) return; step(Math.min(0.05, gone));
  // když zařízení nestíhá, ubere se rozlišení, ne plynulost
  spent += gone; frames++; if (spent > 1) { const fps = frames / spent; slow = fps < 50 ? slow + 1 : 0; if (query.has('fps')) $('fps').textContent = `${Math.round(fps)} fps · ${ratio.toFixed(2)}`; spent = frames = 0; if (slow >= 2 && ratio > 0.8) { ratio = Math.max(0.8, ratio * 0.8); slow = 0; fit(); composer.render(); } }
};
requestAnimationFrame(loop);
/** Pro kontrolu z testu: přesný okamžik bez čekání. */
(window as never as { shot: unknown }).shot = (next: Mode, p: number) => { mode = next; place = p; blend = 1; since = 0; angle = width < height ? 0.95 : 0.35; playing = false; document.body.dataset.mode = next; now = 3; for (let i = 0; i < 2; i++) step(0.0001); return renderer.info.render; };
(window as never as { isReady: () => boolean }).isReady = () => ready;
open(Math.max(0, Math.min(3, +(query.get('look') ?? 1) - 1)));
