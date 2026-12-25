export type Rgb = readonly number[];
export const mix = (color: Rgb, to: Rgb, amount: number) => color.map((c, i) => Math.round(c + (to[i] - c) * amount));
export const rgba = (color: Rgb, alpha = 1) => `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
const WHITE = [255, 255, 255], BLACK = [0, 0, 0];
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const easeOut = (t: number) => 1 - Math.pow(1 - clamp(t), 3);

/** Vše, co linka potřebuje k jednomu snímku. */
export interface Frame {
  ctx: CanvasRenderingContext2D;
  /** Malé plátno pro měkký stín; zvětšením se samo rozmaže. */
  soft: CanvasRenderingContext2D;
  w: number; h: number; left: number; width: number;
  xs: number[]; ys: number[]; /** 0 = roste, 1 = klesá, vždy pro úsek končící v bodě */ fall: number[];
  dark: boolean; up: Rgb; down: Rgb;
  /** Čas od začátku pohybu; `first` = první vytvarování, jinak přelití z předchozího tvaru. */
  time: number; first: boolean;
  /** Kde je myš, −1 až 1 od středu. */
  mouse: { x: number; y: number };
  fallAt: (x: number) => number;
}

const SOFT = 0.25;
/** Měkká vrstva: široké tahy na malém plátně, vložené zvětšené. `filter: blur` Safari na plátně neumí. */
const blurred = (f: Frame, alpha: number, paint: (ctx: CanvasRenderingContext2D) => void) => {
  const { soft, ctx, w, h } = f, sw = Math.ceil(w * SOFT), sh = Math.ceil(h * SOFT);
  if (soft.canvas.width !== sw || soft.canvas.height !== sh) { soft.canvas.width = sw; soft.canvas.height = sh; }
  soft.setTransform(SOFT, 0, 0, SOFT, 0, 0); soft.clearRect(0, 0, w + 4, h + 4); soft.lineJoin = 'round'; soft.lineCap = 'round';
  soft.save(); paint(soft); soft.restore();
  ctx.save(); ctx.globalAlpha = alpha; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(soft.canvas, 0, 0, sw / SOFT, sh / SOFT); ctx.restore();
};

/** Barva podél křivky podle směru; `spread` rozmaže přechody (pro stíny a světla). */
const along = (f: Frame, paint: (color: Rgb) => string, spread = 0) => {
  const { ctx, left, width, fall, xs, up, down, fallAt } = f, n = xs.length, g = ctx.createLinearGradient(left, 0, left + width, 0);
  if (spread) {
    const spots = Math.max(2, Math.ceil(width / spread));
    for (let k = 0; k <= spots; k++) { const x = left + (k / spots) * width; g.addColorStop(k / spots, paint(mix(up, down, (fallAt(x - spread * 0.6) + fallAt(x) + fallAt(x + spread * 0.6)) / 3))); }
    return g;
  }
  const blend = Math.min(2, (width / Math.max(1, n - 1)) * 0.3) / width;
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
const put = (ctx: CanvasRenderingContext2D, path: Path2D, style: string | CanvasGradient, size: number, dx = 0, dy = 0) => { ctx.save(); ctx.translate(dx, dy); ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.strokeStyle = style; ctx.lineWidth = size; ctx.stroke(path); ctx.restore(); };

/** Nejdelší pohyb; potom se nekreslí nic. */
export const MOTION_MS = 2300;

/**
 * Ostrá linka, která má skutečnou tloušťku do hloubky: přední hrana leží přesně na hodnotách, za ní ubíhá bok,
 * každý úsek jinak nasvícený, a na kartu padá měkký stín. Myš naklání směr hloubky, stín i světlo.
 */
export const drawEquityLine = (f: Frame): void => {
  const { ctx, dark, left, width, xs, ys, fall, up, down, time, first, mouse } = f, path = crisp(f), n = xs.length;
  // Hloubka se vysune, až linka dostane tvar; při přelití se na chvíli zploští.
  const out = first ? easeOut((time - 550) / 1100) : 1 - 0.75 * Math.sin(Math.PI * clamp(time / 1500));
  const deep = Math.max(6, Math.min(11, 5 + (width / Math.max(1, n - 1)) * 0.2)) * out, dy = (1 - mouse.y * 0.35) * deep, tilt = -mouse.x * 1.1 * deep;
  /** Hloubka ubíhá ke středu widgetu jako při pohledu zepředu; myš ji nakloní do strany. */
  const back = (x: number) => (0.5 - (x - left) / width) * 1.9 * deep + tilt;

  blurred(f, (dark ? 0.6 : 0.42) * (0.35 + 0.65 * out), c => {
    const cast = along(f, color => rgba(dark ? mix(color, BLACK, 0.45) : mix(color, [30, 41, 59], 0.65), 0.16), 18);
    for (const size of [5, 10, 16, 23, 31]) put(c, path, cast, size, tilt * 2.4, dy * 2.4 + 4);
  });

  if (deep > 0.5) {
    ctx.lineJoin = 'round';
    for (let i = 1; i < n; i++) {
      // Světlo jde zleva shora: úsek k němu natočený je světlejší.
      const run = xs[i] - xs[i - 1], rise = ys[i] - ys[i - 1], turn = rise / Math.hypot(run, rise), dx = (back(xs[i]) + back(xs[i - 1])) / 2, tone = mix(up, down, fall[i]);
      const near = mix(tone, BLACK, (dark ? 0.34 : 0.2) + 0.16 * turn), far = mix(tone, BLACK, (dark ? 0.72 : 0.46) + 0.1 * turn);
      // Barevný přechod musí běžet kolmo na úsek, jinak by se na strmých místech rozjel.
      const nx = -rise, ny = run, long = nx * nx + ny * ny, reach = (dx * nx + dy * ny) / long;
      const face = ctx.createLinearGradient(xs[i], ys[i], xs[i] + nx * reach, ys[i] + ny * reach); face.addColorStop(0, rgba(near)); face.addColorStop(1, rgba(far));
      ctx.fillStyle = Math.abs(reach) > 1e-3 ? face : rgba(near); ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 0.6;
      ctx.beginPath(); ctx.moveTo(xs[i - 1], ys[i - 1]); ctx.lineTo(xs[i], ys[i]); ctx.lineTo(xs[i] + back(xs[i]), ys[i] + dy); ctx.lineTo(xs[i - 1] + back(xs[i - 1]), ys[i - 1] + dy); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
  }

  put(ctx, path, along(f, color => rgba(mix(color, dark ? WHITE : BLACK, dark ? 0.12 : 0.02))), 2.4);
  // Odlesk na hraně jde za myší, po dokreslení jednou přejede celou linku.
  const pass = (time - 1100) / 1100, sweeping = pass > 0 && pass < 1, at = left + width * (sweeping ? pass * 1.3 - 0.15 : 0.5 + mouse.x * 0.5), reach = sweeping ? 90 : width * 0.4, peak = sweeping ? 1 : 0.75;
  const light = ctx.createLinearGradient(at - reach, 0, at + reach, 0); light.addColorStop(0, 'rgba(255,255,255,0)'); light.addColorStop(0.5, `rgba(255,255,255,${peak})`); light.addColorStop(1, 'rgba(255,255,255,0)');
  put(ctx, path, light, 1.1, 0, -0.5);
};
