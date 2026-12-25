import { valueAt } from '../lib/equityDepth';
import type { EquityLook } from '../services/widgets3dLook';

export type Rgb = readonly number[];
export const mix = (color: Rgb, to: Rgb, amount: number) => color.map((c, i) => Math.round(c + (to[i] - c) * amount));
export const rgba = (color: Rgb, alpha = 1) => `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
const WHITE = [255, 255, 255], BLACK = [0, 0, 0];
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const easeOut = (t: number) => 1 - Math.pow(1 - clamp(t), 3);
/** Stálé „náhodné“ číslo 0–1, aby se obraz mezi snímky netřásl. */
const noise = (i: number, salt: number) => { const v = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453; return v - Math.floor(v); };

/** Vše, co podoba křivky potřebuje k jednomu snímku. */
export interface Frame {
  ctx: CanvasRenderingContext2D;
  /** Malé plátno pro měkké světlo a stíny; zvětšením se samo rozmaže. */
  soft: CanvasRenderingContext2D;
  w: number; h: number; left: number; width: number; top: number; floor: number; zero: number;
  xs: number[]; ys: number[]; fall: number[];
  dark: boolean; up: Rgb; down: Rgb; card: Rgb;
  /** Čas od začátku pohybu; `first` = první vytvarování, jinak přelití z předchozího tvaru. */
  time: number; first: boolean;
  /** Kde je myš, −1 až 1 od středu. */
  mouse: { x: number; y: number };
  yAt: (x: number) => number; fallAt: (x: number) => number;
}

const SOFT = 0.25;
/** Měkká vrstva: široké tahy na malém plátně, vložené zvětšené. `filter: blur` Safari na plátně neumí. */
const blurred = (f: Frame, alpha: number, paint: (ctx: CanvasRenderingContext2D) => void, additive = false) => {
  const { soft, ctx, w, h } = f, sw = Math.ceil(w * SOFT), sh = Math.ceil(h * SOFT);
  if (soft.canvas.width !== sw || soft.canvas.height !== sh) { soft.canvas.width = sw; soft.canvas.height = sh; }
  soft.setTransform(SOFT, 0, 0, SOFT, 0, 0); soft.globalAlpha = 1; soft.globalCompositeOperation = 'source-over'; soft.clearRect(0, 0, w + 4, h + 4); soft.lineJoin = 'round'; soft.lineCap = 'round';
  soft.save(); paint(soft); soft.restore();
  ctx.save(); ctx.globalAlpha = alpha; if (additive) ctx.globalCompositeOperation = 'lighter'; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(soft.canvas, 0, 0, sw / SOFT, sh / SOFT); ctx.restore();
};

/** Barva podél křivky podle směru; `spread` rozmaže přechody (pro stíny a světla). */
const along = (f: Frame, paint: (color: Rgb) => string, spread = 0) => {
  const { ctx, left, width, fall, xs, up, down, fallAt } = f, n = xs.length, g = ctx.createLinearGradient(left, 0, left + width, 0);
  if (spread) {
    const spots = Math.max(2, Math.ceil(width / spread));
    for (let k = 0; k <= spots; k++) { const x = left + (k / spots) * width; g.addColorStop(k / spots, paint(mix(up, down, (fallAt(x - spread * 0.6) + fallAt(x) + fallAt(x + spread * 0.6)) / 3))); }
    return g;
  }
  const blend = Math.min(6, (width / Math.max(1, n - 1)) * 0.3) / width;
  g.addColorStop(0, paint(mix(up, down, fall[1])));
  for (let i = 1; i < n - 1; i++) if (fall[i] !== fall[i + 1]) { const at = i / (n - 1); g.addColorStop(clamp(at - blend), paint(mix(up, down, fall[i]))); g.addColorStop(clamp(at + blend), paint(mix(up, down, fall[i + 1]))); }
  g.addColorStop(1, paint(mix(up, down, fall[n - 1])));
  return g;
};

/** Rovné úseky s jemně zaoblenými koleny; kolena jsou drobná, aby vrchol zůstal na skutečné hodnotě. */
const crisp = ({ xs, ys }: Frame) => {
  const path = new Path2D(), n = xs.length; path.moveTo(xs[0], ys[0]);
  for (let i = 1; i < n - 1; i++) {
    const near = (j: number) => { const dx = xs[j] - xs[i], dy = ys[j] - ys[i], long = Math.hypot(dx, dy) || 1, t = Math.min(3.2, long * 0.35) / long; return [xs[i] + dx * t, ys[i] + dy * t] as const; };
    const before = near(i - 1), after = near(i + 1); path.lineTo(before[0], before[1]); path.quadraticCurveTo(xs[i], ys[i], after[0], after[1]);
  }
  path.lineTo(xs[n - 1], ys[n - 1]); return path;
};
/** Hladká křivka po krátkých krocích. */
const smooth = ({ left, width, yAt }: Frame, pace = 2.5) => {
  const path = new Path2D(), count = Math.ceil(width / pace); path.moveTo(left, yAt(left));
  for (let i = 1; i <= count; i++) { const x = left + (i / count) * width; path.lineTo(x, yAt(x)); }
  return path;
};
const put = (ctx: CanvasRenderingContext2D, path: Path2D, style: string | CanvasGradient, size: number, dx = 0, dy = 0) => { ctx.save(); ctx.translate(dx, dy); ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.strokeStyle = style; ctx.lineWidth = size; ctx.stroke(path); ctx.restore(); };

/** 1. Rozžhavené vlákno: tenká skoro bílá linka, která barevně osvítí kartu kolem sebe. */
const filament = (f: Frame) => {
  const { ctx, dark, time, left, width } = f, path = smooth(f), wide = smooth(f, 9);
  const heat = f.first ? easeOut(time / 1500) : 1, flare = Math.exp(-Math.max(0, time - 500) / 380) * (time > 200 ? 0.8 : 0);
  blurred(f, clamp((dark ? 0.42 : 0.2) * heat + flare * 0.35), c => { const glow = along(f, color => rgba(color, 0.13), 16); for (const size of [56, 42, 30, 20, 12, 7]) put(c, wide, glow, size, 0, 3); }, dark);
  put(ctx, path, along(f, color => rgba(color, dark ? 0.95 : 1)), 3.2);
  put(ctx, path, along(f, color => rgba(mix(color, WHITE, dark ? 0.82 : 0.5), heat)), dark ? 1.5 : 1.1);
  // proud, který jednou proběhne
  const at = left + width * ((time - 700) / 1100), spark = ctx.createLinearGradient(at - 120, 0, at + 14, 0);
  if (time > 600 && time < 2000) { spark.addColorStop(0, 'rgba(255,255,255,0)'); spark.addColorStop(0.9, 'rgba(255,255,255,1)'); spark.addColorStop(1, 'rgba(255,255,255,0)'); put(ctx, path, spark, 3); }
};

/** 2. Odraz: linka nad leskle černou plochou, pod ní její rozostřený odraz. */
const mirror = (f: Frame) => {
  const { ctx, dark, floor, top, left, width, h, time } = f, path = crisp(f), ground = floor + 16, squash = (h - ground - 6) / (ground - top), shown = f.first ? easeOut((time - 500) / 1100) : 1;
  const sheen = ctx.createLinearGradient(left, 0, left + width, 0), rim = dark ? '255,255,255' : '15,23,42';
  sheen.addColorStop(0, `rgba(${rim},0)`); sheen.addColorStop(0.5, `rgba(${rim},${dark ? 0.3 : 0.2})`); sheen.addColorStop(1, `rgba(${rim},0)`);
  ctx.fillStyle = sheen; ctx.fillRect(left, ground, width, 1);
  blurred(f, (dark ? 0.75 : 0.5) * shown, c => {
    c.beginPath(); c.rect(0, ground + 1, f.w, h); c.clip();
    c.save(); c.translate(0, ground + ground * squash); c.scale(1, -squash);
    for (const [size, alpha] of [[12, 0.16], [7, 0.34], [3.5, 0.7]]) { c.strokeStyle = along(f, color => rgba(color, alpha), 14); c.lineWidth = size; c.stroke(path); }
    c.restore();
    const fade = c.createLinearGradient(0, ground, 0, h); fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(1, 'rgba(0,0,0,.85)');
    c.globalCompositeOperation = 'destination-out'; c.fillStyle = fade; c.fillRect(0, ground, f.w, h);
  });
  put(ctx, path, along(f, color => rgba(color)), 2.6); put(ctx, path, along(f, color => rgba(mix(color, WHITE, 0.7), 0.9)), 0.9, 0, -0.5);
};

/** 3. Závoj: z ostré linky padají jemné paprsky světla a ztrácejí se. */
const veil = (f: Frame) => {
  const { ctx, dark, left, width, floor, time, up, down, xs, ys, fallAt } = f, path = crisp(f), gap = 3;
  for (let i = 0, x = left + 1; x < left + width; i++, x += gap) {
    const y = valueAt(xs, ys, x), grown = f.first ? easeOut((time - 350 - ((x - left) / width) * 700) / 900) : 1, length = (46 + 120 * noise(i, 1) * noise(i, 2) + 34 * noise(i >> 3, 3)) * grown;
    if (length < 2) continue;
    const end = Math.min(floor + 24, y + length), color = mix(up, down, fallAt(x)), g = ctx.createLinearGradient(0, y, 0, y + length), strength = (dark ? 0.5 : 0.42) * (0.55 + 0.45 * noise(i, 4));
    g.addColorStop(0, rgba(color, strength)); g.addColorStop(0.35, rgba(color, strength * 0.36)); g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g; ctx.fillRect(x, y, 1, end - y);
  }
  put(ctx, path, along(f, color => rgba(mix(color, dark ? WHITE : BLACK, dark ? 0.25 : 0.05))), 2);
};

/** 4. Rytina: drážka vyfrézovaná do karty, do které nateče barva. */
const groove = (f: Frame) => {
  const { ctx, dark, left, width, h, time } = f, path = crisp(f), size = Math.max(9, Math.min(12, 7 + width / Math.max(1, f.xs.length) * 0.15));
  put(ctx, path, dark ? 'rgba(255,255,255,.34)' : '#ffffff', size, 0, 1.4); put(ctx, path, dark ? 'rgba(0,0,0,.9)' : 'rgba(15,23,42,.28)', size, 0, -1);
  put(ctx, path, dark ? '#02040a' : '#c3ccda', size - 0.6); put(ctx, path, dark ? '#141b2b' : '#dfe5ee', size - 3, 0, 1.6);
  const poured = left + (width + 20) * easeOut((time - (f.first ? 700 : 150)) / 1500);
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, poured, h); ctx.clip();
  put(ctx, path, along(f, color => rgba(mix(color, BLACK, 0.4))), 4.4, 0, 0.7); put(ctx, path, along(f, color => rgba(color)), 2.8, 0, 0.9); put(ctx, path, along(f, color => rgba(mix(color, WHITE, 0.6), 0.85)), 0.9, 0, 0.4);
  ctx.restore();
};

/** 5. Hloubka: linka visí vysoko nad kartou, světlo i stín se posouvají podle myši. */
const float = (f: Frame) => {
  const { ctx, dark, time, mouse } = f, path = smooth(f), wide = smooth(f, 6), landed = easeOut(time / 1500), high = f.first ? 2.1 - 1.1 * landed : 1 + 0.5 * Math.sin(Math.PI * clamp(time / 1400));
  const dx = (7 - mouse.x * 20) * high, dy = (24 - mouse.y * 12) * high;
  blurred(f, (dark ? 0.62 : 0.4) / high, c => { const cast = along(f, color => rgba(dark ? mix(color, BLACK, 0.3) : mix(color, [30, 41, 59], 0.65), 0.15), 18); for (const size of [4, 8, 13, 19, 26]) put(c, wide, cast, size * (0.6 + 0.4 * high), dx, dy); });
  put(ctx, path, along(f, color => rgba(mix(color, BLACK, 0.45))), 3.4, 0, 0.7); put(ctx, path, along(f, color => rgba(color)), 2.7);
  const x = f.left + f.width * (0.5 + mouse.x * 0.5), light = ctx.createLinearGradient(x - f.width * 0.45, 0, x + f.width * 0.45, 0);
  light.addColorStop(0, 'rgba(255,255,255,.12)'); light.addColorStop(0.5, 'rgba(255,255,255,.95)'); light.addColorStop(1, 'rgba(255,255,255,.12)'); put(ctx, path, light, 0.9, 0, -0.7);
};

/** 6. Prach: tisíce zrnek se slétnou do linky a část jich pod ní zůstane viset. */
const dust = (f: Frame) => {
  const { ctx, dark, left, width, top, floor, time, up, down, xs, ys, fallAt } = f, count = Math.round(width * 3.4), path = crisp(f);
  const buckets = new Map<string, Path2D>();
  for (let i = 0; i < count; i++) {
    const along = noise(i, 1), x = left + along * width, t = clamp((time - along * 450 - noise(i, 5) * 250) / 1050), apart = f.first ? Math.pow(1 - t, 3) : 0.35 * Math.sin(Math.PI * t) * (1 - t), drop = Math.pow(noise(i, 2), 2.6);
    const y = valueAt(xs, ys, x) + 2 + drop * 92, angle = noise(i, 3) * Math.PI * 2 + (1 - t) * 2.4, reach = (60 + 190 * noise(i, 4)) * apart;
    const px = x + Math.cos(angle) * reach, py = y + Math.sin(angle) * reach;
    if (py < top - 20 || py > floor + 34) continue;
    const key = `${fallAt(x) > 0.5 ? 1 : 0}${Math.round((1 - drop) * 4)}`; let bucket = buckets.get(key); if (!bucket) buckets.set(key, bucket = new Path2D());
    const size = 0.8 + noise(i, 6) * 0.8; bucket.rect(px, py, size, size);
  }
  buckets.forEach((bucket, key) => { const level = Number(key[1]) / 4; ctx.fillStyle = rgba(mix(key[0] === '1' ? down : up, dark ? WHITE : BLACK, dark ? 0.15 : 0.08), (dark ? 0.1 : 0.16) + 0.65 * level * level); ctx.fill(bucket); });
  const solid = f.first ? easeOut((time - 750) / 900) : 1; if (solid > 0) { ctx.save(); ctx.globalAlpha = solid; put(ctx, path, along(f, color => rgba(mix(color, dark ? WHITE : BLACK, dark ? 0.3 : 0.05))), 1.9); ctx.restore(); }
};

export const LOOKS: Record<EquityLook, { draw: (frame: Frame) => void; bottom: number }> = {
  filament: { draw: filament, bottom: 30 }, mirror: { draw: mirror, bottom: 118 }, veil: { draw: veil, bottom: 34 },
  groove: { draw: groove, bottom: 20 }, float: { draw: float, bottom: 46 }, dust: { draw: dust, bottom: 40 },
};
/** Nejdelší pohyb ze všech podob; potom se nekreslí nic. */
export const MOTION_MS = 2300;
