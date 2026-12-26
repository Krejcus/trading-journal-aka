import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { boardCamera, insidePolygon, smooth, zoomAt, type ScreenPoint } from '../lib/calendarBoard';
import { easeOutCubic } from '../lib/countUp';
import { mixRgba, readSheet, roundedPath, toRgba, type CellSkin, type Rgba, type SkinText } from '../lib/calendarSkin';
import { readView, saveView } from '../services/widgets3dLook';
import ViewReset from './ViewReset';

export interface LandscapeDay {
  key: string;
  dayNum: number;
  /** Den bez obchodů nemá částku ani výšku. */
  amount: string | null;
  /** Hodnota částky, ze které a do které číslo při změně dojede. */
  value: number | null;
  /** −1 až 1 podle velikosti výsledku: zisk vystupuje, ztráta je jáma, nula zůstává v rovině. */
  level: number;
  /** Den ze sousedního měsíce, jen tlumené číslo. */
  dim?: boolean;
  onOpen?: () => void;
}
export interface LandscapeWeek { days: Array<LandscapeDay | null>; label: string; amount: string; value: number | null; format: (value: number) => string; tone: number; onOpen?: () => void }

interface Cell { x0: number; x1: number; z0: number; z1: number; order: number; day?: LandscapeDay; week?: LandscapeWeek; lift: number; level: number; change: Change; skin?: CellSkin }
/** Co den právě ukazuje a z čeho se mění: výška, číslo dne i částka. */
interface Change { from: number; to: number; num: string; amount: string; oldNum: string; oldAmount: string; tone: number; oldTone: number; value: number | null; oldValue: number | null; format: (value: number) => string; at: number; slide: number }
type Color = readonly [number, number, number];
type Vec = readonly [number, number, number];

const LOOK = {
  dark: { board: [15, 22, 39], edge: [7, 11, 22], tile: [9, 14, 27], line: 'rgba(148,163,184,.16)', label: '#94a3b8', faint: 'rgba(148,163,184,.5)', up: [18, 170, 120], down: [205, 48, 84], onUp: '#ecfdf5', onDown: '#ffe4e6', upText: '#34d399', downText: '#fb7185', shade: 0.075 },
  light: { board: [236, 241, 247], edge: [190, 201, 215], tile: [248, 250, 252], line: 'rgba(100,116,139,.24)', label: '#64748b', faint: 'rgba(100,116,139,.55)', up: [74, 201, 156], down: [240, 128, 150], onUp: '#04382a', onDown: '#5c0a1e', upText: '#047857', downText: '#be123c', shade: 0.026 },
} as const;
const HOME = { yaw: 0, pitch: 54, zoom: 1, panX: 0, panY: 0 };
type View = typeof HOME;
const AXES = ['yaw', 'pitch', 'zoom', 'panX', 'panY'] as const;
const GAP = 0.1, HEAD = 0.56, SLAB = 0.16, RISE = 0.58, SINK = 0.34, GROW_MS = 1000, CHANGE_MS = 560, COUNT_MS = 900, OPEN_MS = 850, CLOSE_MS = 650;
const LABELS = ['Po', 'Út', 'St', 'Čt', 'Pá', 'Týden'];

const shade = (color: readonly number[], light: number, alpha = 1) => {
  const to = light >= 0 ? 255 : 0, amount = Math.abs(light);
  return `rgba(${color.map(c => Math.round(c + (to - c) * amount)).join(',')},${alpha})`;
};

/**
 * Měsíc jako deska viděná zepředu: ziskové dny z ní rostou jako bloky, ztrátové jsou jámy, výška a hloubka podle výsledku.
 * Tažením se natočí, kolečkem přiblíží a tak zůstane.
 * Při zapnutí i vypnutí se dny plynule přesunou z plochého kalendáře (`flat`) do desky a zpět. Stejná čísla i kliknutí jako plochý kalendář.
 * Obyčejné 2D plátno bez WebGL; v klidu se nic nekreslí.
 */
interface CalendarLandscapeProps { weeks: LandscapeWeek[]; light: boolean; month: number; open: boolean; flat: RefObject<HTMLDivElement | null>; onClosed: () => void }

export default function CalendarLandscape({ weeks, light, month, open, flat, onClosed }: CalendarLandscapeProps) {
  const hostRef = useRef<HTMLDivElement>(null), canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef({ weeks, light, open, onClosed });
  latest.current = { weeks, light, open, onClosed };
  const [start] = useState(() => readView('calendar', HOME));
  const [turned, setTurned] = useState(() => AXES.some(axis => start[axis] !== HOME[axis]));
  const state = useRef({ dir: 0, open: 0, grow: 0, view: { ...start }, to: { ...start }, hover: null as string | null, drag: null as { x: number; y: number; yaw: number; pitch: number; moved: boolean } | null, hits: [] as { id: string; shapes: ScreenPoint[][]; open?: () => void }[] });
  /** Kam má pohled dojet. Zůstane tam, dokud ho někdo nezmění. */
  const aim = (next: Partial<View>) => {
    const to = Object.assign(state.current.to, next);
    saveView('calendar', to); setTurned(AXES.some(axis => Math.abs(to[axis] - HOME[axis]) > 0.01)); wakeRef.current();
  };
  const aimRef = useRef(aim);
  aimRef.current = aim;
  const wakeRef = useRef<() => void>(() => {});

  useEffect(() => {
    const host = hostRef.current!, canvas = canvasRef.current!, ctx = canvas.getContext('2d'), s = state.current;
    if (!ctx) return;
    const sheet = flat.current, still = window.matchMedia('(prefers-reduced-motion: reduce)').matches, lifts = new Map<string, number>(), changes = new Map<string, Change>();
    let clock = 0, span = 0;
    let w = 0, h = 0, raf = 0, then = 0, wanted = 1;
    let skins = readSheet(null, host);
    const measure = () => {
      // Rozběhnutý pohyb plochého kalendáře se dokončí, aby se změřil jeho klidový stav.
      for (const motion of sheet?.getAnimations({ subtree: true }) ?? []) if (motion.effect?.getComputedTiming().endTime !== Infinity) motion.finish();
      sheet?.querySelectorAll<HTMLElement>('[data-amount]').forEach(el => { el.textContent = el.dataset.amount ?? ''; });
      skins = readSheet(sheet, host);
    };

    const draw = (): boolean => {
      const { weeks: rows, light: isLight } = latest.current, C = isLight ? LOOK.light : LOOK.dark, dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      if (w < 80 || h < 80 || !rows.length) return false;
      const progress = s.grow, tilt = smooth(s.open, 0, 0.8), raise = smooth(s.open, 0.34, 0.92);
      let busy = false;
      // Měsíce mají 4 až 6 týdnů, deska se mezi nimi plynule prodlouží.
      if (!span || still || s.open < 1) span = rows.length;
      else if (Math.abs(rows.length - span) < 0.01) span = rows.length;
      else { span += (rows.length - span) * 0.16; busy = true; }
      const along = (change: Change) => smooth(clock, change.at, change.at + CHANGE_MS), counted = (change: Change) => easeOutCubic(Math.max(0, Math.min(1, (clock - change.at) / COUNT_MS))), valueOf = (change: Change) => change.value === null ? null : (change.oldValue ?? 0) + (change.value - (change.oldValue ?? 0)) * counted(change), levelOf = (change: Change) => change.from + (change.to - change.from) * along(change);

      // Deska má poměr stran podle widgetu, aby ho vyplnila.
      const width = 6 + GAP * 7 + 0.12, depthUnit = Math.max(0.55, Math.min(1.25, ((h / w) * width * 1.12 - 0.35) / Math.sin((HOME.pitch * Math.PI) / 180) / (span + GAP * (span + 1) + HEAD)));
      const depth = depthUnit * span + GAP * (span + 1) + HEAD, W = width / 2, D = depth / 2, rise = RISE * depthUnit, sink = SINK * depthUnit;
      const camera = boardCamera({ ...s.view, width: w, height: h, halfWidth: W, halfDepth: D, top: rise * 0.7, bottom: -SLAB });
      // Na začátku přechodu leží každý den přesně na svém místě v plochém kalendáři, pak se body přesunou do prostoru.
      let anchor: { skin: CellSkin; cell: Cell } | null = null;
      const P = (x: number, y: number, z: number): ScreenPoint => {
        const p = camera.project(x, y, z);
        if (tilt >= 1) return p;
        const fx = anchor ? anchor.skin.x + ((x - anchor.cell.x0) / (anchor.cell.x1 - anchor.cell.x0)) * anchor.skin.w : ((x + W) / width) * w;
        const fy = anchor ? anchor.skin.y + ((z - anchor.cell.z0) / (anchor.cell.z1 - anchor.cell.z0)) * anchor.skin.h : ((z + D) / depth) * h;
        return [fx + (p[0] - fx) * tilt, fy + (p[1] - fy) * tilt];
      };
      /** 0 = vzhled plochého kalendáře (zaoblené rohy, jeho barvy), 1 = hotové 3D. */
      const solid = smooth(s.open, 0.04, 0.45);

      const face = (points: Vec[], fill: string | CanvasGradient, always = false): ScreenPoint[] | null => {
        const screen = points.map(p => P(p[0], p[1], p[2]));
        const area = screen.reduce((sum, a, i) => { const b = screen[(i + 1) % screen.length]; return sum + a[0] * b[1] - b[0] * a[1]; }, 0);
        if (!always && area <= 0) return null;
        ctx.beginPath(); screen.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath();
        ctx.fillStyle = fill; ctx.fill(); if (typeof fill === 'string') { ctx.strokeStyle = fill; ctx.lineWidth = 0.6; ctx.stroke(); }
        return screen;
      };
      const upright = 0.92 / Math.sin((s.view.pitch * Math.PI) / 180); // písmo zkrácené náklonem se dorovná
      const between = (from: Vec, to: Vec, a: string, b: string) => {
        const p = P(from[0], from[1], from[2]), q = P(to[0], to[1], to[2]), g = ctx.createLinearGradient(p[0], p[1], q[0], q[1]);
        g.addColorStop(0, a); g.addColorStop(1, b); return g;
      };
      const flat = (x0: number, z0: number, x1: number, z1: number, y: number): Vec[] => [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]];
      /** Text leží na ploše, takže se naklání s ní. `from` = stejný text v plochém kalendáři, ze kterého vyjde. */
      const write = (text: string, x: number, y: number, z: number, size: number, color: string, from: SkinText | undefined, weight = 700, align: CanvasTextAlign = 'center', maxWidth = Infinity) => {
        const o = camera.project(x, y, z), u = camera.project(x + 0.1, y, z), v = camera.project(x, y, z + 0.1), k = size / 10, e = from ? tilt : 1;
        ctx.save(); ctx.font = from?.font ?? `${weight} 100px Inter, system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const long = (ctx.measureText(text).width * size) / 100, fit = Math.min(1, maxWidth / (long || 1)), shift = align === 'right' ? -(long * fit) / 2 : 0;
        const a = (u[0] - o[0]) * k * fit, b = (u[1] - o[1]) * k * fit, c = (v[0] - o[0]) * k * fit * upright, d = (v[1] - o[1]) * k * fit * upright;
        const cx = o[0] + (u[0] - o[0]) * 10 * shift, cy = o[1] + (u[1] - o[1]) * 10 * shift, start = (from?.size ?? 0) / 100, wide = from ? from.width / (ctx.measureText(text).width || 1) : 0, at = (p: number, q: number) => p + (q - p) * e;
        ctx.transform(at(wide, a), at(0, b), at(0, c), at(start, d), at(from?.x ?? 0, cx), at(from?.y ?? 0, cy));
        ctx.fillStyle = from ? mixRgba(from.color, toRgba(color), solid) : color; if (!from) ctx.globalAlpha *= solid;
        ctx.fillText(text, 0, 0); ctx.restore();
      };
      /** Podklad ve vzhledu plochého kalendáře; 3D se přes něj postupně zhmotní. */
      const wear = (cell: Cell, y: number) => {
        const { skin } = cell; if (!skin || solid >= 1) return;
        const shape = flat(cell.x0, cell.z0, cell.x1, cell.z1, y).map(p => P(p[0], p[1], p[2])), left = 1 - solid;
        ctx.save(); ctx.globalAlpha = skin.opacity; roundedPath(ctx, shape, skin.radius * left);
        const slant = ctx.createLinearGradient(shape[0][0] + skin.w * 0.18, shape[0][1], shape[2][0] - skin.w * 0.18, shape[2][1]); skin.fill.forEach((color, i) => slant.addColorStop(skin.fill.length > 1 ? i / (skin.fill.length - 1) : 0, mixRgba(color, color, 0)));
        if (skin.cast) { ctx.shadowColor = mixRgba(skin.cast.color, [...skin.cast.color.slice(0, 3), 0] as Rgba, solid); ctx.shadowBlur = skin.cast.blur * dpr; ctx.shadowOffsetY = skin.cast.y * dpr; }
        ctx.fillStyle = slant; ctx.fill(); ctx.shadowColor = 'transparent';
        if (skin.sunk) { ctx.globalAlpha = skin.opacity; const dim = ctx.createLinearGradient(0, shape[0][1], 0, shape[0][1] + 20); dim.addColorStop(0, isLight ? 'rgba(120,10,40,.2)' : 'rgba(0,0,0,.4)'); dim.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = dim; ctx.fill(); }
        ctx.globalAlpha = skin.opacity * left; if (skin.dashed) ctx.setLineDash([3, 3]); ctx.strokeStyle = mixRgba(skin.border, skin.border, 0); ctx.lineWidth = 1; ctx.stroke();
        for (const dot of skin.dots) { ctx.globalAlpha = left; ctx.fillStyle = mixRgba(dot.color, dot.color, 0); ctx.beginPath(); ctx.arc(dot.x, dot.y, dot.r, 0, Math.PI * 2); ctx.fill(); }
        ctx.restore();
      };

      ctx.globalAlpha = solid;
      // deska
      face([[-W, 0, D], [W, 0, D], [W, -SLAB, D], [-W, -SLAB, D]], between([0, 0, D], [0, -SLAB, D], shade(C.edge, isLight ? 0.2 : 0.12), shade(C.edge, 0)));
      face([[W, 0, D], [W, 0, -D], [W, -SLAB, -D], [W, -SLAB, D]], shade(C.edge, 0)); face([[-W, 0, -D], [-W, 0, D], [-W, -SLAB, D], [-W, -SLAB, -D]], shade(C.edge, 0));
      face(flat(-W, -D, W, D, 0), between([0, 0, -D], [0, 0, D], shade(C.board, isLight ? -0.05 : -0.3), shade(C.board, isLight ? 0.4 : 0.05)));
      const lip = [P(-W, 0, D), P(W, 0, D)]; ctx.strokeStyle = isLight ? '#fff' : 'rgba(255,255,255,.2)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(...lip[0]); ctx.lineTo(...lip[1]); ctx.stroke(); ctx.globalAlpha = 1;

      const cells: Cell[] = [];
      rows.forEach((row, r) => {
        if (r > span - 0.4) return;
        const z0 = -D + HEAD + GAP + r * (depthUnit + GAP), z1 = z0 + depthUnit;
        for (let c = 0; c < 6; c++) {
          const x0 = -W + GAP + c * (1 + GAP) + (c === 5 ? 0.12 : 0), day = c < 5 ? row.days[c] ?? undefined : undefined;
          if (c < 5 && !day) continue;
          const id = day ? day.key : `w${r}`, target = s.hover === id ? 1 : 0, was = lifts.get(id) ?? 0, lift = Math.abs(target - was) < 0.02 ? target : was + (target - was) * 0.22;
          lifts.set(id, lift); if (lift !== target) busy = true;
          const level = day?.level ?? 0, num = day ? String(day.dayNum) : row.label, amount = (day ? day.amount : row.amount) ?? '', tone = day ? 0 : row.tone, value = day ? day.value : row.value, { format } = row, spot = `${r}:${c}`;
          let change = changes.get(spot);
          if (!change || still) changes.set(spot, change = { from: change || !s.dir ? level : 0, to: level, num, amount, oldNum: num, oldAmount: amount, tone, oldTone: tone, value, oldValue: value, format, at: change || !s.dir || still ? -COUNT_MS : clock + c * 34, slide: 0 });
          else if (change.to !== level || change.num !== num || change.amount !== amount) {
            const wait = s.dir > 0 ? c * 46 + r * 16 : s.dir < 0 ? (5 - c) * 46 + r * 16 : (r + c) * 26;
            changes.set(spot, change = { from: levelOf(change), to: level, num, amount, oldNum: change.num, oldAmount: change.amount, tone, oldTone: change.tone, value, oldValue: change.format === format ? valueOf(change) : 0, format, at: clock + wait, slide: s.dir });
          }
          if (clock < change.at + COUNT_MS) busy = true;
          cells.push({ x0, x1: x0 + 1, z0, z1, order: r + c, day, week: c === 5 ? row : undefined, lift, change, level: levelOf(change), skin: skins.cells[r]?.[c] });
        }
      });
      LABELS.forEach((label, c) => write(label, -W + GAP + c * (1 + GAP) + (c === 5 ? 0.12 : 0) + 0.5, 0, -D + 0.19, 0.17, C.label, skins.labels[c], 600));

      const grown = (cell: Cell) => { const t = Math.min(1, Math.max(0, (progress - cell.order * 0.045) / 0.55)); return t >= 1 ? 1 : 1 + 1.9 * Math.pow(t - 1, 3) + 0.9 * Math.pow(t - 1, 2); };
      const heightOf = (cell: Cell) => {
        const { level } = cell, near = Math.min(1, Math.abs(level) / 0.08);
        const full = Math.max(0.002, grown(cell) * raise);
        return level > 0 ? (0.1 * near + 0.9 * level) * rise * full + cell.lift * 0.07 : level < 0 ? (-0.18 * near + 0.82 * level) * sink * full : 0;
      };
      /** Částka při změně dojede ze staré hodnoty na novou. Číslo dne se při listování vymění posunem do strany; částka, která zmizela, zhasne. */
      const roll = (cell: Cell, put: (num: string, amount: string, dx: number, tone: number) => void) => {
        const { change } = cell, t = along(change), slide = change.slide * 0.26, value = valueOf(change);
        const amount = counted(change) >= 1 || value === null ? change.amount : change.format(value), fresh = !change.oldAmount && change.amount !== '';
        if (t >= 1) { put(change.num, amount, 0, change.tone); return; }
        const sameNum = change.num === change.oldNum, out = Math.min(1, t * 2), into = Math.max(0, t * 2 - 1);
        put(sameNum ? change.num : '', fresh ? '' : amount, 0, t < 0.5 ? change.oldTone : change.tone);
        ctx.globalAlpha = 1 - out; put(sameNum ? '' : change.oldNum, change.amount ? '' : change.oldAmount, -slide * out, change.oldTone);
        ctx.globalAlpha = into; put(sameNum ? '' : change.num, fresh ? amount : '', slide * (1 - into), change.tone);
        ctx.globalAlpha = 1;
      };
      const caption = (cell: Cell, y: number, tint: string, softTint: string) => {
        // Písmo přejde do barvy bloku spolu s tím, jak blok vyrůstá.
        const near = Math.min(1, Math.abs(cell.level) / 0.08), partial = near > 0 && near < 1;
        const color = partial ? mixRgba(toRgba(C.label), toRgba(tint), near) : tint, soft = partial ? mixRgba(toRgba(C.faint), toRgba(softTint), near) : softTint;
        const day = cell.day!, x = (cell.x0 + cell.x1) / 2, len = cell.z1 - cell.z0;
        roll(cell, (num, amount, dx) => {
          if (num) write(num, cell.x1 - 0.1 + dx, y, cell.z0 + 0.15, 0.13, soft, cell.skin?.texts[0], 600, 'right');
          if (amount) write(amount, x, y, cell.z0 + len * (day.level < 0 ? 0.45 : 0.47), 0.215, color, cell.skin?.texts[1], 700, 'center', 0.84);
        });
      };
      s.hits = [];
      const hit = (cell: Cell, shapes: (ScreenPoint[] | null)[]) => s.hits.push({ id: cell.day?.key ?? `w${rows.indexOf(cell.week!)}`, shapes: shapes.filter((shape): shape is ScreenPoint[] => shape !== null), open: cell.day ? cell.day.onOpen : cell.week?.onOpen });
      const outline = (shape: ScreenPoint[] | null, color: string, line = 1) => { if (!shape) return; ctx.strokeStyle = color; ctx.lineWidth = line; ctx.beginPath(); shape.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.closePath(); ctx.stroke(); };

      // dny bez výsledku a týdny leží v rovině
      for (const cell of cells) {
        if (cell.level && Math.abs(cell.level) >= 0.08) continue;
        anchor = cell.skin ? { skin: cell.skin, cell } : null; wear(cell, 0); ctx.globalAlpha = solid;
        const shape = face(flat(cell.x0, cell.z0, cell.x1, cell.z1, 0), shade(C.tile, cell.lift * (isLight ? -0.03 : 0.05), cell.day?.dim ? 0.35 : cell.week ? 0.5 : 0.85), true);
        const x = (cell.x0 + cell.x1) / 2, mid = (cell.z0 + cell.z1) / 2;
        outline(shape, C.line); ctx.globalAlpha = 1; if (cell.level) continue; hit(cell, [shape]);
        if (cell.week) roll(cell, (num, amount, dx, tone) => { if (num) write(num, x + dx, 0, mid - 0.15, 0.13, C.label, cell.skin?.texts[0], 600); if (amount) write(amount, x, 0, mid + 0.1, 0.19, tone > 0 ? C.upText : tone < 0 ? C.downText : C.label, cell.skin?.texts[1], 700, 'center', 0.88); });
        else caption(cell, 0, C.label, C.faint);
      }
      // stíny bloků na desce, světlo jde zleva shora
      for (const cell of cells) {
        const y = heightOf(cell); if (y <= 0) continue;
        anchor = cell.skin ? { skin: cell.skin, cell } : null; ctx.globalAlpha = raise * Math.min(1, cell.level / 0.08);
        for (let k = 1; k <= 12; k++) { const o = (y * k) / 12; face(flat(cell.x0 + o * 0.4 - 0.02, cell.z0 + o * 0.1, cell.x1 + o * 0.42 + 0.02, cell.z1 + o * 0.42, 0).map(p => [Math.min(p[0], W), 0, Math.min(p[2], D)] as Vec), `rgba(0,0,0,${C.shade})`, true); }
      }
      ctx.globalAlpha = 1;
      // jámy
      for (const cell of cells) {
        const y = heightOf(cell); if (y >= 0) continue;
        anchor = cell.skin ? { skin: cell.skin, cell } : null; wear(cell, 0);
        const { x0, x1, z0, z1 } = cell, red = C.down as Color, glow = cell.lift * 0.12;
        const mouth = flat(x0, z0, x1, z1, 0).map(p => P(p[0], p[1], p[2]));
        ctx.save(); roundedPath(ctx, mouth, (cell.skin?.radius ?? 0) * (1 - solid)); ctx.clip(); ctx.globalAlpha = solid * Math.min(1, Math.abs(cell.level) / 0.08);
        face(flat(x0, z0, x1, z1, y), between([0, y, z0], [0, y, z1], shade(red, (isLight ? 0.05 : -0.42) + glow), shade(red, (isLight ? 0.3 : -0.2) + glow)), true);
        face([[x0, 0, z1], [x0, 0, z0], [x0, y, z0], [x0, y, z1]], shade(red, isLight ? -0.22 : -0.68)); face([[x1, 0, z0], [x1, 0, z1], [x1, y, z1], [x1, y, z0]], shade(red, isLight ? -0.02 : -0.4));
        face([[x0, 0, z0], [x1, 0, z0], [x1, y, z0], [x0, y, z0]], between([0, 0, z0], [0, y, z0], shade(red, isLight ? -0.3 : -0.76), shade(red, isLight ? -0.12 : -0.5)));
        ctx.globalAlpha = 1; caption(cell, y, C.onDown, isLight ? 'rgba(92,10,30,.65)' : 'rgba(255,228,230,.65)');
        ctx.restore();
        ctx.globalAlpha = solid * Math.min(1, Math.abs(cell.level) / 0.08); outline(mouth, shade(red, isLight ? -0.1 : -0.05, 0.55 + cell.lift * 0.45), 1); ctx.globalAlpha = 1; hit(cell, [mouth]);
      }
      // bloky odzadu dopředu
      const eye = camera.eye, far = (cell: Cell) => Math.hypot((cell.x0 + cell.x1) / 2 - eye[0], (cell.z0 + cell.z1) / 2 - eye[2]);
      for (const cell of cells.filter(item => heightOf(item) > 0).sort((a, b) => far(b) - far(a))) {
        const { x0, x1, z0, z1 } = cell, y = heightOf(cell), c = Math.min(0.035, y * 0.4), low = y - c, green = C.up as Color, glow = cell.lift * 0.1;
        anchor = cell.skin ? { skin: cell.skin, cell } : null; wear(cell, y); ctx.save();
        // Než rohy zhranatí, drží se blok v zaobleném obrysu.
        if (solid < 1) { roundedPath(ctx, flat(x0, z0, x1, z1, y).map(p => P(p[0], p[1], p[2])), (cell.skin?.radius ?? 0) * (1 - solid)); ctx.clip(); }
        ctx.globalAlpha = solid * Math.min(1, cell.level / 0.08);
        const front = face([[x0, low, z1], [x1, low, z1], [x1, 0, z1], [x0, 0, z1]], between([0, low, z1], [0, 0, z1], shade(green, -0.24 + glow), shade(green, isLight ? -0.42 : -0.62)));
        const right = face([[x1, low, z1], [x1, low, z0], [x1, 0, z0], [x1, 0, z1]], shade(green, -0.5 + glow)), left = face([[x0, low, z0], [x0, low, z1], [x0, 0, z1], [x0, 0, z0]], shade(green, -0.12 + glow));
        face([[x1, low, z0], [x0, low, z0], [x0, 0, z0], [x1, 0, z0]], shade(green, -0.5));
        // sražené hrany chytají světlo
        const i0 = x0 + c, i1 = x1 - c, j0 = z0 + c, j1 = z1 - c;
        face([[x0, low, z0], [x1, low, z0], [i1, y, j0], [i0, y, j0]], shade(green, 0.35 + glow)); face([[i1, y, j0], [x1, low, z0], [x1, low, z1], [i1, y, j1]], shade(green, -0.12 + glow));
        face([[x0, low, z0], [i0, y, j0], [i0, y, j1], [x0, low, z1]], shade(green, 0.3 + glow)); face([[i0, y, j1], [i1, y, j1], [x1, low, z1], [x0, low, z1]], shade(green, 0.42 + glow));
        const roof = face(flat(i0, j0, i1, j1, y), between([i0, y, j0], [i1, y, j1], shade(green, (isLight ? 0.34 : 0.1) + glow), shade(green, (isLight ? 0.1 : -0.16) + glow)));
        ctx.restore(); caption(cell, y, C.onUp, isLight ? 'rgba(4,56,42,.65)' : 'rgba(236,253,245,.72)'); hit(cell, [front, right, left, roof]);
      }
      return busy;
    };

    const loop = (now: number) => {
      const dt = then ? Math.min(40, now - then) : 16, want = latest.current.open ? 1 : 0;
      if (want !== wanted) { wanted = want; measure(); }
      raf = 0; then = now; clock += dt;
      s.open = still ? want : want ? Math.min(1, s.open + dt / OPEN_MS) : Math.max(0, s.open - dt / CLOSE_MS);
      // Dny vyrostou, až se deska začne naklánět; při listování se jen přelijí do nových výšek.
      if (s.open > 0.3 || still) s.grow = still ? 1 : Math.min(1, s.grow + dt / GROW_MS);
      if (!want && s.open <= 0) { latest.current.onClosed(); return; }
      let busy = draw() || s.open < 1 || s.grow < 1;
      for (const axis of AXES) {
        const gap = s.to[axis] - s.view[axis]; if (Math.abs(gap) > (axis === 'zoom' ? 0.002 : 0.04)) { s.view[axis] += gap * 0.24; busy = true; } else s.view[axis] = s.to[axis];
      }
      if (busy) wake(); else then = 0;
    };
    const wake = () => { if (!raf) raf = requestAnimationFrame(loop); };
    wakeRef.current = wake;
    const resize = () => { w = host.clientWidth; h = host.clientHeight; const dpr = Math.min(window.devicePixelRatio || 1, 2); canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); measure(); draw(); if (sheet) sheet.style.visibility = 'hidden'; wake(); };
    resize();
    // Kolečko přibližuje, jen když posun začal nad deskou; projíždění stránky se tu nezasekne.
    let last = 0, own = false, used = false;
    const trace = (event: WheelEvent) => { if (event.timeStamp - last > 250) { own = host.contains(event.target as Node); used = false; } last = event.timeStamp; };
    const wheel = (event: WheelEvent) => {
      if (!own && !event.ctrlKey) return;
      const box = host.getBoundingClientRect(), scale = box.width / (w || 1) || 1, delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1) * (event.ctrlKey ? 4 : 1);
      const next = zoomAt(s.to, Math.exp(-Math.max(-120, Math.min(120, delta)) * 0.0022), (event.clientX - box.left) / scale - w / 2, (event.clientY - box.top) / scale - h / 2, w, h);
      if (next.zoom === s.to.zoom && !used && !event.ctrlKey) return;
      used = true; event.preventDefault(); aimRef.current(next);
    };
    window.addEventListener('wheel', trace, { capture: true, passive: true }); host.addEventListener('wheel', wheel, { passive: false });
    const observer = new ResizeObserver(resize); observer.observe(host);
    return () => { cancelAnimationFrame(raf); observer.disconnect(); if (sheet) sheet.style.visibility = ''; window.removeEventListener('wheel', trace, { capture: true }); host.removeEventListener('wheel', wheel); wakeRef.current = () => {}; };
  }, [flat]);
  const shown = useRef(month);
  useEffect(() => { state.current.dir = Math.sign(month - shown.current); shown.current = month; wakeRef.current(); }, [weeks, light, open, month]);

  const at = (event: ReactPointerEvent) => {
    const box = hostRef.current!.getBoundingClientRect(), scale = box.width / (hostRef.current!.clientWidth || 1) || 1, x = (event.clientX - box.left) / scale, y = (event.clientY - box.top) / scale;
    return [...state.current.hits].reverse().find(item => item.shapes.some(shape => insidePolygon(x, y, shape)));
  };
  const release = () => { const s = state.current; s.drag = null; s.hover = null; wakeRef.current(); };

  return (
    <div
      ref={hostRef} className="cal-land" style={open ? undefined : { pointerEvents: 'none' }}
      onPointerDown={event => { const s = state.current; s.drag = { x: event.clientX, y: event.clientY, yaw: s.to.yaw, pitch: s.to.pitch, moved: false }; }}
      onPointerMove={event => {
        const s = state.current, drag = s.drag;
        if (drag) {
          const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
          if (!drag.moved && Math.hypot(dx, dy) < 6) return;
          if (!drag.moved) { drag.moved = true; s.hover = null; event.currentTarget.setPointerCapture(event.pointerId); event.currentTarget.style.cursor = 'grabbing'; }
          aim({ yaw: Math.max(-80, Math.min(80, drag.yaw + dx * 0.3)), pitch: Math.max(26, Math.min(86, drag.pitch + dy * 0.25)) });
        } else if (event.pointerType === 'mouse') {
          const over = at(event)?.id ?? null;
          event.currentTarget.style.cursor = over ? 'pointer' : 'grab';
          if (over !== s.hover) { s.hover = over; wakeRef.current(); }
        }
      }}
      onPointerUp={event => { const target = state.current.drag?.moved === false ? at(event) : undefined; event.currentTarget.style.cursor = ''; release(); if (event.button === 0) target?.open?.(); }}
      onPointerCancel={release} onPointerLeave={() => { if (!state.current.drag?.moved) release(); }}
    >
      {turned && open && <ViewReset onReset={() => aim(HOME)} />}
      <canvas ref={canvasRef} role="img" aria-label="Výsledky měsíce ve 3D: ziskové dny vystupují, ztrátové jsou zapuštěné" className="absolute inset-0 w-full h-full" />
    </div>
  );
}
