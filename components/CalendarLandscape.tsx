import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { alongStops, boardCamera, insidePolygon, smooth, zoomAt, type ScreenPoint } from '../lib/calendarBoard';
import { readView, saveView } from '../services/widgets3dLook';
import ViewReset from './ViewReset';

export interface LandscapeDay {
  key: string;
  dayNum: number;
  /** Den bez obchodů nemá částku ani výšku. */
  amount: string | null;
  /** −1 až 1 podle velikosti výsledku: zisk vystupuje, ztráta je jáma, nula zůstává v rovině. */
  level: number;
  /** Den ze sousedního měsíce, jen tlumené číslo. */
  dim?: boolean;
  onOpen?: () => void;
}
export interface LandscapeWeek { days: Array<LandscapeDay | null>; label: string; amount: string; tone: number; onOpen?: () => void }

interface Cell { x0: number; x1: number; z0: number; z1: number; order: number; day?: LandscapeDay; week?: LandscapeWeek; lift: number }
type Color = readonly [number, number, number];
type Vec = readonly [number, number, number];

const LOOK = {
  dark: { board: [15, 22, 39], edge: [7, 11, 22], tile: [9, 14, 27], line: 'rgba(148,163,184,.16)', label: '#94a3b8', faint: 'rgba(148,163,184,.5)', up: [18, 170, 120], down: [205, 48, 84], onUp: '#ecfdf5', onDown: '#ffe4e6', upText: '#34d399', downText: '#fb7185', shade: 0.075 },
  light: { board: [236, 241, 247], edge: [190, 201, 215], tile: [248, 250, 252], line: 'rgba(100,116,139,.24)', label: '#64748b', faint: 'rgba(100,116,139,.55)', up: [74, 201, 156], down: [240, 128, 150], onUp: '#04382a', onDown: '#5c0a1e', upText: '#047857', downText: '#be123c', shade: 0.026 },
} as const;
const HOME = { yaw: 0, pitch: 54, zoom: 1, panX: 0, panY: 0 };
type View = typeof HOME;
const AXES = ['yaw', 'pitch', 'zoom', 'panX', 'panY'] as const;
const GAP = 0.1, HEAD = 0.56, SLAB = 0.16, RISE = 0.58, SINK = 0.34, GROW_MS = 1000, OPEN_MS = 850, CLOSE_MS = 650;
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
  const state = useRef({ open: 0, grow: 0, view: { ...start }, to: { ...start }, hover: null as string | null, drag: null as { x: number; y: number; yaw: number; pitch: number; moved: boolean } | null, hits: [] as { id: string; shapes: ScreenPoint[][]; open?: () => void }[] });
  /** Kam má pohled dojet. Zůstane tam, dokud ho někdo nezmění. */
  const aim = (next: Partial<View>) => {
    const to = Object.assign(state.current.to, next);
    saveView('calendar', to); setTurned(AXES.some(axis => Math.abs(to[axis] - HOME[axis]) > 0.01)); wakeRef.current();
  };
  const aimRef = useRef(aim);
  aimRef.current = aim;
  const measureRef = useRef<() => void>(() => {});
  const wakeRef = useRef<() => void>(() => {});

  useEffect(() => {
    const host = hostRef.current!, canvas = canvasRef.current!, ctx = canvas.getContext('2d'), s = state.current;
    if (!ctx) return;
    const sheet = flat.current, still = window.matchMedia('(prefers-reduced-motion: reduce)').matches, lifts = new Map<string, number>();
    let w = 0, h = 0, raf = 0, then = 0;
    /** Sloupce a řádky plochého kalendáře v pixelech; posuny z CSS transformací se nepočítají. */
    let columns: ScreenPoint[] = [], lines: ScreenPoint[] = [];
    const measure = () => {
      const place = (el: HTMLElement) => { let x = 0, y = 0, node: HTMLElement | null = el; while (node && node !== host.parentElement) { x += node.offsetLeft; y += node.offsetTop; node = node.offsetParent as HTMLElement | null; } return { x, y, w: el.offsetWidth, h: el.offsetHeight }; };
      const rowsNow = Array.from(sheet?.querySelectorAll<HTMLElement>('.cal-rows > div') ?? []);
      columns = Array.from(rowsNow[0]?.children ?? []).flatMap(cell => { const p = place(cell as HTMLElement); return [[p.x, p.x + p.w] as ScreenPoint]; });
      lines = rowsNow.map(row => { const p = place(row); return [p.y, p.y + p.h] as ScreenPoint; });
    };

    const draw = (): boolean => {
      const { weeks: rows, light: isLight } = latest.current, C = isLight ? LOOK.light : LOOK.dark, dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      if (w < 80 || h < 80 || !rows.length) return false;
      const progress = s.grow, tilt = smooth(s.open, 0, 0.8), raise = smooth(s.open, 0.2, 0.85);
      let busy = false;

      // Deska má poměr stran podle widgetu, aby ho vyplnila.
      const width = 6 + GAP * 7 + 0.12, depthUnit = Math.max(0.55, Math.min(1.25, ((h / w) * width * 1.12 - 0.35) / Math.sin((HOME.pitch * Math.PI) / 180) / (rows.length + GAP * (rows.length + 1) + HEAD)));
      const depth = depthUnit * rows.length + GAP * (rows.length + 1) + HEAD, W = width / 2, D = depth / 2, rise = RISE * depthUnit, sink = SINK * depthUnit;
      const camera = boardCamera({ ...s.view, width: w, height: h, halfWidth: W, halfDepth: D, top: rise * 0.7, bottom: -SLAB });
      const matches = columns.length === 6 && lines.length === rows.length;
      const across: ScreenPoint[] = [[-W, 0], ...columns.flatMap(([a, b], c): ScreenPoint[] => { const x = -W + GAP + c * (1 + GAP) + (c === 5 ? 0.12 : 0); return [[x, a], [x + 1, b]]; }), [W, w]];
      const down: ScreenPoint[] = [[-D, 0], ...lines.flatMap(([a, b], r): ScreenPoint[] => { const z = -D + HEAD + GAP + r * (depthUnit + GAP); return [[z, a], [z + depthUnit, b]]; }), [D, h]];
      const P = (x: number, y: number, z: number): ScreenPoint => {
        const p = camera.project(x, y, z);
        if (tilt >= 1 || !matches) return p;
        const fx = alongStops(across, x), fy = alongStops(down, z);
        return [fx + (p[0] - fx) * tilt, fy + (p[1] - fy) * tilt];
      };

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
      /** Text leží na ploše, takže se naklání s ní. */
      const write = (text: string, x: number, y: number, z: number, size: number, color: string, weight = 700, align: CanvasTextAlign = 'center', maxWidth = Infinity) => {
        const o = P(x, y, z), u = P(x + 0.1, y, z), v = P(x, y, z + 0.1);
        const even = (0.94 * Math.hypot(u[0] - o[0], u[1] - o[1])) / (Math.hypot(v[0] - o[0], v[1] - o[1]) || 1), tall = even + (upright - even) * tilt;
        ctx.save(); ctx.transform((u[0] - o[0]) * 10, (u[1] - o[1]) * 10, (v[0] - o[0]) * 10, (v[1] - o[1]) * 10, o[0], o[1]); ctx.scale(size / 100, (size / 100) * tall); ctx.scale(0.68 + 0.32 * tilt, 0.68 + 0.32 * tilt); // plochý kalendář má menší písmo
        ctx.font = `${weight} 100px Inter, system-ui, sans-serif`; ctx.textAlign = align; ctx.textBaseline = 'middle';
        const fit = Math.min(1, (maxWidth * 100) / size / (ctx.measureText(text).width || 1)); ctx.scale(fit, fit);
        ctx.fillStyle = color; ctx.fillText(text, 0, 0); ctx.restore();
      };

      // deska
      face([[-W, 0, D], [W, 0, D], [W, -SLAB, D], [-W, -SLAB, D]], between([0, 0, D], [0, -SLAB, D], shade(C.edge, isLight ? 0.2 : 0.12), shade(C.edge, 0)));
      face([[W, 0, D], [W, 0, -D], [W, -SLAB, -D], [W, -SLAB, D]], shade(C.edge, 0)); face([[-W, 0, -D], [-W, 0, D], [-W, -SLAB, D], [-W, -SLAB, -D]], shade(C.edge, 0));
      face(flat(-W, -D, W, D, 0), between([0, 0, -D], [0, 0, D], shade(C.board, isLight ? -0.05 : -0.3), shade(C.board, isLight ? 0.4 : 0.05)));
      const lip = [P(-W, 0, D), P(W, 0, D)]; ctx.strokeStyle = isLight ? '#fff' : 'rgba(255,255,255,.2)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(...lip[0]); ctx.lineTo(...lip[1]); ctx.stroke();

      const cells: Cell[] = [];
      rows.forEach((row, r) => {
        const z0 = -D + HEAD + GAP + r * (depthUnit + GAP), z1 = z0 + depthUnit;
        for (let c = 0; c < 6; c++) {
          const x0 = -W + GAP + c * (1 + GAP) + (c === 5 ? 0.12 : 0), day = c < 5 ? row.days[c] ?? undefined : undefined;
          if (c < 5 && !day) continue;
          const id = day ? day.key : `w${r}`, target = s.hover === id ? 1 : 0, was = lifts.get(id) ?? 0, lift = Math.abs(target - was) < 0.02 ? target : was + (target - was) * 0.22;
          lifts.set(id, lift); if (lift !== target) busy = true;
          cells.push({ x0, x1: x0 + 1, z0, z1, order: r + c, day, week: c === 5 ? row : undefined, lift });
        }
      });
      LABELS.forEach((label, c) => write(label, -W + GAP + c * (1 + GAP) + (c === 5 ? 0.12 : 0) + 0.5, 0, -D + 0.39 - 0.2 * tilt, 0.17, C.label, 600));

      const grown = (cell: Cell) => { const t = Math.min(1, Math.max(0, (progress - cell.order * 0.045) / 0.55)); return t >= 1 ? 1 : 1 + 1.9 * Math.pow(t - 1, 3) + 0.9 * Math.pow(t - 1, 2); };
      const heightOf = (cell: Cell) => {
        const level = cell.day?.level ?? 0;
        const full = Math.max(0.002, grown(cell) * raise);
        return level > 0 ? (0.1 + 0.9 * level) * rise * full + cell.lift * 0.07 : level < 0 ? (-0.18 + 0.82 * level) * sink * full : 0;
      };
      const caption = (cell: Cell, y: number, color: string, soft: string) => {
        const day = cell.day!, x = (cell.x0 + cell.x1) / 2, len = cell.z1 - cell.z0;
        write(String(day.dayNum), cell.x1 - 0.1, y, cell.z0 + 0.15, 0.13, soft, 600, 'right');
        if (day.amount) write(day.amount, x, y, cell.z0 + len * (day.level < 0 ? 0.45 : 0.47) + len * 0.1 * (1 - tilt), 0.215, color, 750, 'center', 0.84);
      };
      s.hits = [];
      const hit = (cell: Cell, shapes: (ScreenPoint[] | null)[]) => s.hits.push({ id: cell.day?.key ?? `w${rows.indexOf(cell.week!)}`, shapes: shapes.filter((shape): shape is ScreenPoint[] => shape !== null), open: cell.day ? cell.day.onOpen : cell.week?.onOpen });
      const outline = (shape: ScreenPoint[] | null, color: string, line = 1) => { if (!shape) return; ctx.strokeStyle = color; ctx.lineWidth = line; ctx.beginPath(); shape.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.closePath(); ctx.stroke(); };

      // dny bez výsledku a týdny leží v rovině
      for (const cell of cells) {
        if (cell.day?.level) continue;
        const shape = face(flat(cell.x0, cell.z0, cell.x1, cell.z1, 0), shade(C.tile, cell.lift * (isLight ? -0.03 : 0.05), cell.day?.dim ? 0.35 : cell.week ? 0.5 : 0.85), true);
        const x = (cell.x0 + cell.x1) / 2, mid = (cell.z0 + cell.z1) / 2;
        outline(shape, C.line); hit(cell, [shape]);
        if (cell.week) { write(cell.week.label, x, 0, mid - 0.15, 0.13, C.label, 600); write(cell.week.amount, x, 0, mid + 0.1, 0.19, cell.week.tone > 0 ? C.upText : cell.week.tone < 0 ? C.downText : C.label, 750, 'center', 0.88); }
        else caption(cell, 0, C.label, C.faint);
      }
      // stíny bloků na desce, světlo jde zleva shora
      for (const cell of cells) {
        const y = heightOf(cell); if (y <= 0) continue;
        for (let k = 1; k <= 12; k++) { const o = (y * k) / 12; face(flat(cell.x0 + o * 0.4 - 0.02, cell.z0 + o * 0.1, cell.x1 + o * 0.42 + 0.02, cell.z1 + o * 0.42, 0).map(p => [Math.min(p[0], W), 0, Math.min(p[2], D)] as Vec), `rgba(0,0,0,${C.shade})`, true); }
      }
      // jámy
      for (const cell of cells) {
        const y = heightOf(cell); if (y >= 0) continue;
        const { x0, x1, z0, z1 } = cell, red = C.down as Color, glow = cell.lift * 0.12;
        const mouth = flat(x0, z0, x1, z1, 0).map(p => P(p[0], p[1], p[2]));
        ctx.save(); ctx.beginPath(); mouth.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.closePath(); ctx.clip();
        face(flat(x0, z0, x1, z1, y), between([0, y, z0], [0, y, z1], shade(red, (isLight ? 0.05 : -0.42) + glow), shade(red, (isLight ? 0.3 : -0.2) + glow)), true);
        face([[x0, 0, z1], [x0, 0, z0], [x0, y, z0], [x0, y, z1]], shade(red, isLight ? -0.22 : -0.68)); face([[x1, 0, z0], [x1, 0, z1], [x1, y, z1], [x1, y, z0]], shade(red, isLight ? -0.02 : -0.4));
        face([[x0, 0, z0], [x1, 0, z0], [x1, y, z0], [x0, y, z0]], between([0, 0, z0], [0, y, z0], shade(red, isLight ? -0.3 : -0.76), shade(red, isLight ? -0.12 : -0.5)));
        caption(cell, y, C.onDown, isLight ? 'rgba(92,10,30,.65)' : 'rgba(255,228,230,.65)');
        ctx.restore();
        outline(mouth, shade(red, isLight ? -0.1 : -0.05, 0.55 + cell.lift * 0.45), 1); hit(cell, [mouth]);
      }
      // bloky odzadu dopředu
      const eye = camera.eye, far = (cell: Cell) => Math.hypot((cell.x0 + cell.x1) / 2 - eye[0], (cell.z0 + cell.z1) / 2 - eye[2]);
      for (const cell of cells.filter(item => heightOf(item) > 0).sort((a, b) => far(b) - far(a))) {
        const { x0, x1, z0, z1 } = cell, y = heightOf(cell), c = Math.min(0.035, y * 0.4), low = y - c, green = C.up as Color, glow = cell.lift * 0.1;
        const front = face([[x0, low, z1], [x1, low, z1], [x1, 0, z1], [x0, 0, z1]], between([0, low, z1], [0, 0, z1], shade(green, -0.24 + glow), shade(green, isLight ? -0.42 : -0.62)));
        const right = face([[x1, low, z1], [x1, low, z0], [x1, 0, z0], [x1, 0, z1]], shade(green, -0.5 + glow)), left = face([[x0, low, z0], [x0, low, z1], [x0, 0, z1], [x0, 0, z0]], shade(green, -0.12 + glow));
        face([[x1, low, z0], [x0, low, z0], [x0, 0, z0], [x1, 0, z0]], shade(green, -0.5));
        // sražené hrany chytají světlo
        const i0 = x0 + c, i1 = x1 - c, j0 = z0 + c, j1 = z1 - c;
        face([[x0, low, z0], [x1, low, z0], [i1, y, j0], [i0, y, j0]], shade(green, 0.35 + glow)); face([[i1, y, j0], [x1, low, z0], [x1, low, z1], [i1, y, j1]], shade(green, -0.12 + glow));
        face([[x0, low, z0], [i0, y, j0], [i0, y, j1], [x0, low, z1]], shade(green, 0.3 + glow)); face([[i0, y, j1], [i1, y, j1], [x1, low, z1], [x0, low, z1]], shade(green, 0.42 + glow));
        const roof = face(flat(i0, j0, i1, j1, y), between([i0, y, j0], [i1, y, j1], shade(green, (isLight ? 0.34 : 0.1) + glow), shade(green, (isLight ? 0.1 : -0.16) + glow)));
        caption(cell, y, C.onUp, isLight ? 'rgba(4,56,42,.65)' : 'rgba(236,253,245,.72)'); hit(cell, [front, right, left, roof]);
      }
      return busy;
    };

    const loop = (now: number) => {
      const dt = then ? Math.min(40, now - then) : 16, want = latest.current.open ? 1 : 0;
      raf = 0; then = now;
      s.open = still ? want : want ? Math.min(1, s.open + dt / OPEN_MS) : Math.max(0, s.open - dt / CLOSE_MS);
      // Dny vyrostou, až se deska začne naklánět; při listování měsíci jen znovu vyrostou.
      if (s.open > 0.3 || still) s.grow = still ? 1 : Math.min(1, s.grow + dt / GROW_MS);
      canvas.style.opacity = String(smooth(s.open, 0, 0.16));
      if (sheet) { sheet.style.opacity = String(1 - smooth(s.open, 0.1, 0.3)); sheet.style.visibility = s.open > 0.3 && want ? 'hidden' : ''; }
      if (!want && s.open <= 0) { latest.current.onClosed(); return; }
      let busy = draw() || s.open < 1 || s.grow < 1;
      for (const axis of AXES) {
        const gap = s.to[axis] - s.view[axis]; if (Math.abs(gap) > (axis === 'zoom' ? 0.002 : 0.04)) { s.view[axis] += gap * 0.24; busy = true; } else s.view[axis] = s.to[axis];
      }
      if (busy) wake(); else then = 0;
    };
    const wake = () => { if (!raf) raf = requestAnimationFrame(loop); };
    wakeRef.current = wake; measureRef.current = measure;
    const resize = () => { w = host.clientWidth; h = host.clientHeight; const dpr = Math.min(window.devicePixelRatio || 1, 2); canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); measure(); draw(); wake(); };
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
    return () => { cancelAnimationFrame(raf); observer.disconnect(); if (sheet) { sheet.style.opacity = ''; sheet.style.visibility = ''; } window.removeEventListener('wheel', trace, { capture: true }); host.removeEventListener('wheel', wheel); wakeRef.current = () => {}; };
  }, [flat]);
  useEffect(() => { wakeRef.current(); }, [weeks, light, open]);
  const shown = useRef(month);
  useEffect(() => { if (shown.current === month) return; shown.current = month; state.current.grow = 0; measureRef.current(); wakeRef.current(); }, [month]);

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
