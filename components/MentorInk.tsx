import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import type { ChartViewApi } from '@getcandlekit/charts/react';
import type { ISeriesApi, ISeriesPrimitive, Time } from 'lightweight-charts';
import type { MentorApi } from '../hooks/useMentor';
import { timeframeBucketStart, timeframeMinutes, type MarketTimeframe } from '../services/marketDataCalculations';
import { curveAt, matchPainted, paintedShapes, type PaintedShape } from '../services/chartPaintedShapes';
import { onChartHome } from '../services/chartContextMenu';
import { watchSheetCover, setCallSpot, setMentorDrawing, useChatEdge, useMentorArrow, useMentorCall } from '../services/mentorLook';
import { mentorR, type InkMark } from '../services/mentorTalk';
import { MentorCheck } from './MentorCheck';
import { TourInk } from './MentorTour';
import './mentor.css';

/**
 * Kresby mentora v grafu. Co k nim říká, je v rozhovoru a v bublině u něj. Všechno, co kreslí mentor, má jednu barvu a rovné tahy,
 * aby se nepletlo s daty, indikátory ani s Filipovými kresbami. Je to samostatná vrstva nad grafem:
 * nezapisuje do kreseb, snímků ani do historie.
 */

// ── Tahy rukou: pevné semínko = tvar se při posunu grafu netřese ───────────
const rnd = (seed: string) => {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h >>> 0) % 1000) / 1000; };
};
const f = (n: number) => n.toFixed(1);
type P = { x: number; y: number };
const smooth = (p: P[]) => {
  let d = `M${f(p[0].x)} ${f(p[0].y)}`;
  for (let i = 1; i < p.length - 1; i++) d += `Q${f(p[i].x)} ${f(p[i].y)} ${f((p[i].x + p[i + 1].x) / 2)} ${f((p[i].y + p[i + 1].y) / 2)}`;
  const e = p[p.length - 1];
  return `${d}L${f(e.x)} ${f(e.y)}`;
};
/** Lomená čára s ostrými rohy. */
const zigzag = (p: P[]) => p.map((q, i) => `${i ? 'L' : 'M'}${f(q.x)} ${f(q.y)}`).join('');
/** Kroužek, který se na konci kousek překryje, jako když ho nakreslí ruka. */
const loop = (c: P, rx: number, ry: number, seed: string) => {
  const r = rnd(seed), out: P[] = [], a0 = -1.1 - r() * 0.5;
  for (let i = 0; i <= 17; i++) {
    const a = a0 + (i / 15) * Math.PI * 2, k = 0.96 + r() * 0.08 + (i / 17) * 0.07;
    out.push({ x: c.x + Math.cos(a) * rx * k, y: c.y + Math.sin(a) * ry * k });
  }
  return smooth(out);
};
const line = (a: P, b: P) => `M${f(a.x)} ${f(a.y)}L${f(b.x)} ${f(b.y)}`;
const head = (at: P, angle: number, s = 10) =>
  [-0.5, 0.5].map(o => `M${f(at.x)} ${f(at.y)}L${f(at.x - Math.cos(angle + o) * s)} ${f(at.y - Math.sin(angle + o) * s)}`).join('');

type Box = { x: number; y: number; w: number; h: number };
/** Čára, která v grafu už je: rozsvítí se ve své barvě a přejede po ní světlo. */
function Glow({ d, color, w, dim = false, box = false }: { d: string; color: string; w: number; dim?: boolean; box?: boolean }) {
  const still = useReducedMotion();
  const pulse = (peak: number, rest: number) => (still || dim ? { opacity: dim ? rest * 0.3 : rest } : { opacity: [0, peak, rest, peak, rest] });
  return (
    <g data-ink-glow="" fill="none" strokeLinejoin="round" strokeLinecap="round">
      <motion.path d={d} stroke={color} strokeWidth={w + 13} initial={still ? false : { opacity: 0 }} animate={pulse(0.3, 0.13)} transition={{ duration: 1.8 }} />
      <motion.path d={d} stroke={color} strokeWidth={w + 5} initial={still ? false : { opacity: 0 }} animate={pulse(0.5, 0.28)} transition={{ duration: 1.8 }} />
      <motion.path d={d} stroke={color} strokeWidth={w + 0.8} fill={box ? color : 'none'} fillOpacity={0.12} initial={still ? false : { opacity: 0 }} animate={{ opacity: dim ? 0.3 : 1 }} transition={{ duration: 0.3 }} />
      {!still && !dim && <motion.path d={d} stroke="var(--ink-shine)" strokeWidth={w + 1.6} initial={{ pathLength: 0.09, pathOffset: 0, opacity: 0 }} animate={{ pathOffset: 0.91, opacity: [0, 1, 1, 0] }} transition={{ duration: 1.3, delay: 0.15, ease: 'easeInOut' }} />}
    </g>
  );
}
const hits = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const textW = (s: string) => s.length * 7.7 + 6;

function Stroke({ d, delay = 0, w = 2.2, dur = 0.55, dim = false }: { d: string; delay?: number; w?: number; dur?: number; dim?: boolean }) {
  const still = useReducedMotion();
  return (
    <motion.path d={d} fill="none" stroke="var(--ink)" strokeWidth={w} strokeLinecap="butt" strokeLinejoin="miter"
      initial={still ? false : { pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity: dim ? 0.22 : 1 }}
      transition={{ pathLength: { duration: dur, delay, ease: [0.4, 0, 0.2, 1] }, opacity: { duration: 0.15, delay: dim ? 0 : delay } }} />
  );
}
function Word({ x, y, anchor = 'start', children, delay = 0, dim = false }: { x: number; y: number; anchor?: 'start' | 'middle' | 'end'; children: string; delay?: number; dim?: boolean }) {
  return <motion.text x={x} y={y} textAnchor={anchor} className="ink-word" initial={{ opacity: 0 }} animate={{ opacity: dim ? 0.25 : 1 }} transition={{ duration: 0.25, delay: dim ? 0 : delay }}>{children}</motion.text>;
}

/** Zpráva u svíčky: šířka a výška, se kterou se pro ni hledá místo. */
export const CALL_W = 300;
const CALL_H = 104;
type Project = (time: number, price: number) => P | null;

/** Poloha času a ceny v panelu. Budoucí časy (scénář) se počítají od poslední svíčky podle šířky baru. */
const projector = (api: ChartViewApi, frame: MarketTimeframe): Project => {
  const chart = api.controller.getChart(), series = api.controller.getSeries() as ISeriesApi<'Candlestick'>;
  const scale = chart.timeScale(), last = (api.controller.getBars().at(-1)?.ts ?? 0) / 1000;
  const lastX = last ? scale.timeToCoordinate(last as Time) : null, step = timeframeMinutes(frame) * 60, spacing = scale.options().barSpacing;
  return (time, price) => {
    const bucket = timeframeBucketStart(time, frame), y = series.priceToCoordinate(price);
    const x = bucket <= last ? scale.timeToCoordinate(bucket as Time) : lastX === null ? null : lastX + ((bucket - last) / step) * spacing;
    return x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y) ? null : { x, y };
  };
};

/** Plynule posune graf o daný počet svíček. Vrací zastavení, které řekne, o kolik už se posunul. */
const glide = (scale: ReturnType<ReturnType<ChartViewApi['controller']['getChart']>['timeScale']>, bars: number, still: boolean) => {
  let frame = 0, done = 0, first = 0;
  const step = (now: number) => {
    first ||= now;
    const part = still ? 1 : Math.min(1, (now - first) / 450), next = bars * (1 - (1 - part) ** 3);
    try {
      const range = scale.getVisibleLogicalRange();
      if (range) scale.setVisibleLogicalRange({ from: range.from + next - done, to: range.to + next - done });
    } catch { return; /* panel už neexistuje */ }
    done = next;
    if (part < 1) frame = window.requestAnimationFrame(step);
  };
  frame = window.requestAnimationFrame(step);
  return () => { window.cancelAnimationFrame(frame); return done; };
};

/** Plynule přejde na jiný výřez grafu. Vrací zastavení. */
const zoom = (scale: ReturnType<ReturnType<ChartViewApi['controller']['getChart']>['timeScale']>, to: { from: number; to: number }, still: boolean) => {
  let frame = 0, first = 0;
  const from = scale.getVisibleLogicalRange();
  const step = (now: number) => {
    first ||= now;
    const part = still || !from ? 1 : Math.min(1, (now - first) / 700), k = part < 0.5 ? 4 * part ** 3 : 1 - (-2 * part + 2) ** 3 / 2;
    try { scale.setVisibleLogicalRange({ from: (from?.from ?? to.from) * (1 - k) + to.from * k, to: (from?.to ?? to.to) * (1 - k) + to.to * k }); } catch { return; /* panel už neexistuje */ }
    if (part < 1) frame = window.requestAnimationFrame(step);
  };
  frame = window.requestAnimationFrame(step);
  return () => window.cancelAnimationFrame(frame);
};
/** Prohlídka, ze které si Filip ukazuje jednu větu. */
const focused = (mentor: MentorApi) => { const step = mentor.steps.find(item => item.id === mentor.tourFocus?.id); return step?.kind === 'tour' ? { id: step.id, tour: step.tour } : null; };

/** `left`, `top`: kolik px z okraje grafu zakrývají plovoucí lišty (karta se posune, kresby ne). */
export function MentorInk({ api, frame, mentor, dark, left, top }: {
  api: ChartViewApi; frame: MarketTimeframe; mentor: MentorApi; dark: boolean; left: number; top: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ W: 0, H: 0, x: 0, y: 0, key: '' });
  const still = useReducedMotion();
  const { shown, note } = mentor;
  const arrow = useMentorArrow();
  const marks = shown?.marks ?? NONE;
  const latest = useRef({ marks, shown, top });
  /** Nad rozhovorem na telefonu je málo výšky, okraje měřítka tam musí být menší. */
  const squeezed = useRef(false);
  latest.current = { marks, shown, top };
  const refresh = useRef<() => void>(() => {}), rescale = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    const chart = api.controller.getChart(), series = api.controller.getSeries() as ISeriesApi<'Candlestick'>;
    let task = 0, gone = false, seen = '';
    let bounds: DOMRect | null = null, host: DOMRect | null = null;
    const measure = (now = false, painting = false) => {
      window.cancelAnimationFrame(task); task = 0;
      if (gone || !box.current) return;
      try {
        // Při kreslení grafu (i při každém pohybu myši) se prvky stránky neměří, brzdilo by to. Jejich posun hlídá ResizeObserver.
        if (!painting || !bounds || !host) { bounds = chart.chartElement().getBoundingClientRect(); host = box.current.getBoundingClientRect(); }
        const project = projector(api, frame), at = latest.current.shown?.time ?? (api.controller.getBars().at(-1)?.ts ?? 0) / 1000;
        const price = series.coordinateToPrice(0) ?? 0, a = project(at, price), low = series.coordinateToPrice(100) ?? 0;
        const W = Math.round(chart.timeScale().width()), H = Math.round(chart.panes()[0]?.getHeight() ?? bounds.height);
        const key = [a?.x.toFixed(1), chart.timeScale().options().barSpacing.toFixed(3), price, low, api.controller.getBars().length].join('|');
        const next = { W, H, x: Math.round(bounds.left - host.left), y: Math.round(bounds.top - host.top), key };
        const known = `${W}|${H}|${next.x}|${next.y}|${key}`;
        if (known === seen) return;
        seen = known;
        if (now) flushSync(() => setView(next)); else setView(next);
      } catch { /* panel se právě přestavuje */ }
    };
    const schedule = () => { if (!gone && !task) task = window.requestAnimationFrame(() => measure(true)); };
    // Graf si o vykreslení řekne ve chvíli, kdy sám kreslí svíčky. Kresby se posunou ve stejném snímku, takže se neopožďují.
    const views = [{ renderer: () => ({ draw: () => measure(true, true) }) }];
    const listener: ISeriesPrimitive<Time> = {
      attached: ({ requestUpdate }) => { rescale.current = requestUpdate; },
      updateAllViews: schedule,
      paneViews: () => views,
      // Scénář a vzdálený TP musí být v obraze. Platí jen při automatickém měřítku.
      autoscaleInfo: () => {
        const wide = latest.current.marks.filter(m => m.kind === 'ghost' || m.kind === 'gap' || m.kind === 'trade' || (m.kind === 'line' && m.id.startsWith('ai')));
        return wide.length ? { priceRange: { minValue: Math.min(...wide.map(m => m.bottom)), maxValue: Math.max(...wide.map(m => m.top)) }, margins: squeezed.current ? { above: 24, below: 12 } : { above: latest.current.top + 50, below: 30 } } : null;
      },
    };
    series.attachPrimitive(listener);
    const resize = new ResizeObserver(schedule);
    resize.observe(chart.chartElement());
    refresh.current = schedule;
    schedule();
    return () => {
      gone = true;
      resize.disconnect();
      window.cancelAnimationFrame(task);
      refresh.current = () => {};
      rescale.current = () => {};
      try { series.detachPrimitive(listener); } catch { /* panel už neexistuje */ }
    };
  }, [api, frame]);

  useEffect(() => {
    const engine = api.drawing?.engine;
    if (!engine) return;
    const sync = () => setMentorDrawing(!!engine.getActiveTool());
    sync();
    const stop = engine.onChange(sync);
    return () => { stop(); setMentorDrawing(false); };
  }, [api]);

  // Rozhovor na telefonu zakryje spodek grafu. Svíčky se zároveň s ním vejdou nad něj a kresby taky.
  const [under, setUnder] = useState(0);
  squeezed.current = under > 0;
  useEffect(() => {
    const chart = api.controller.getChart();
    let base: { top: number; bottom: number } | null = null, low = 0, high = 0;
    const fit = (cover: number, resting: boolean) => {
      try {
        const scale = chart.priceScale('right');
        if (!cover) { if (base) scale.applyOptions({ scaleMargins: base }); base = null; if (resting) setUnder(0); return; }
        if (!base) {
          base = { ...scale.options().scaleMargins };
          high = chart.panes()[0]?.getHeight() ?? 0;
          const room = chart.chartElement().closest('[data-bt-workspace]')?.getBoundingClientRect();
          low = (room?.bottom ?? window.innerHeight) - chart.chartElement().getBoundingClientRect().top - high;
        }
        const part = high ? Math.max(0, Math.min(0.62, (cover - low) / high)) : 0;
        scale.applyOptions({ scaleMargins: { top: base.top, bottom: Math.min(0.9 - base.top, part + base.bottom * (1 - part)) } });
        if (resting) setUnder(Math.round(part * high));
      } catch { /* panel se právě přestavuje */ }
    };
    const stop = watchSheetCover(fit);
    return () => { stop(); fit(0, false); };
  }, [api]);
  const { W } = view, H = Math.max(0, view.H - under);
  const compact = W < 620;
  const wide = W > 0;
  // Rozhovor leží přes pravý kraj grafu. Když by zakryl poslední svíčky, graf plynule uhne a po zavření se vrátí.
  const edge = useChatEdge();
  const covered = useRef(0);
  useLayoutEffect(() => {
    const right = edge === null || !box.current ? 0 : box.current.getBoundingClientRect().left + view.x + W - edge;
    covered.current = right > 0 && right < W * 0.7 ? right + 16 : 0;
  }, [edge, W, view.x]);
  useEffect(() => {
    if (edge === null) return;
    const chart = api.controller.getChart(), scale = chart.timeScale();
    const lastX = () => scale.timeToCoordinate(((api.controller.getBars().at(-1)?.ts ?? 0) / 1000) as Time);
    // Vlevo od rozhovoru má být poslední svíčka i nakreslený scénář za ní.
    const ghosts = marks.find(m => m.ghosts), start = ghosts && projector(api, frame)(ghosts.from, ghosts.top);
    const drawnTo = start ? start.x + (ghosts.ghosts!.length + 4) * scale.options().barSpacing : 0;
    // O kolik svíček graf uhnul: `extra` je část, o kterou byl posunutý už předtím, `stop` zastaví pohyb a řekne zbytek.
    let extra = 0, stop = () => 0, task = 0;
    const x = lastX();
    if (covered.current && x !== null && x <= scale.width() && Math.max(x, drawnTo) > scale.width() - covered.current) {
      stop = glide(scale, (Math.max(x, Math.min(drawnTo, scale.width())) - scale.width() + covered.current) / scale.options().barSpacing, !!still);
    }
    // Reset grafu i tlačítko na poslední svíčku ji nechají vedle rozhovoru, ne pod ním.
    const home = () => {
      const start = scale.scrollPosition(), margin = scale.options().rightOffset;
      stop(); extra = start - margin;
      stop = glide(scale, margin + covered.current / scale.options().barSpacing - start, !!still);
    };
    const afterReset = () => { window.cancelAnimationFrame(task); task = window.requestAnimationFrame(home); };
    const forget = onChartHome(chart, kind => {
      if (!covered.current) return false;
      if (kind === 'reset') afterReset(); else home();
      return true;
    });
    // Dvojklik na časovou osu je reset přímo v knihovně grafu.
    const element = chart.chartElement();
    const axis = (event: MouseEvent) => { if (covered.current && event.clientY > element.getBoundingClientRect().bottom - scale.height()) afterReset(); };
    element.addEventListener('dblclick', axis);
    return () => {
      forget(); window.cancelAnimationFrame(task); element.removeEventListener('dblclick', axis);
      const moved = stop() + extra, end = lastX();
      // Když si graf mezitím odsunul do historie, zůstane, kde je.
      if (moved && end !== null && end <= scale.width()) glide(scale, -moved, !!still);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- jen při otevření a zavření rozhovoru
  }, [api, edge === null]);
  // Prohlídka: graf se oddálí na celé ráno a po ní se vrátí, kde byl. Když Filip grafem pohne sám, má přednost.
  const landing = useRef(false);
  const toured = mentor.tour ?? (mentor.tourFocus && focused(mentor)), running = mentor.tour;
  useEffect(() => {
    if (!running || !wide) return;
    const chart = api.controller.getChart(), scale = chart.timeScale(), element = chart.chartElement(), bars = api.controller.getBars(), before = scale.getVisibleLogicalRange();
    if (!before) return;
    const first = Math.max(0, bars.findIndex(bar => bar.ts / 1000 >= running.tour.from)), last = bars.length - 1, room = 1 - covered.current / Math.max(1, scale.width()), span = (last - first + 6) / Math.max(0.3, room);
    let stop = zoom(scale, { from: first - 3, to: first - 3 + span }, !!still), mine = true;
    const taken = () => { mine = false; stop(); };
    element.addEventListener('wheel', taken, { passive: true });
    element.addEventListener('pointerdown', taken);
    return () => {
      element.removeEventListener('wheel', taken); element.removeEventListener('pointerdown', taken);
      stop();
      if (!mine) return;
      // Závěr má vlastní kresbu: graf se přiblíží rovnou k ní, vedle rozhovoru, ne pod něj.
      const story = running.tour.end.story, end = api.controller.getBars().length - 1;
      if (!story) { zoom(scale, before, !!still); return; }
      const start = Math.min(end - 45, api.controller.getBars().findIndex(bar => bar.ts / 1000 >= story.from) - 4);
      landing.current = true;
      zoom(scale, { from: start, to: start + (end - start + 20) / Math.max(0.3, room) }, !!still);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- jen na začátku a na konci prohlídky
  }, [api, running?.start, wide]);
  // Nový příběh: když některá kresba není vidět, graf se na ni posune.
  useEffect(() => {
    const landed = landing.current;
    landing.current = false;
    if (!shown || !shown.marks.length || !wide || landed) return;
    const chart = api.controller.getChart(), bars = api.controller.getBars(), scale = chart.timeScale(), width = scale.width() - covered.current;
    const project = projector(api, frame);
    const seen = shown.marks.filter(m => m.kind !== 'line').flatMap(m => [project(m.from, m.top), project(m.to, m.bottom)]);
    const spacing = scale.options().barSpacing, ghosts = shown.marks.find(m => m.ghosts), ghost0 = ghosts && project(ghosts.from, ghosts.top);
    const fits = !ghosts || (!!ghost0 && ghost0.x + (ghosts.ghosts!.length + 3) * spacing < width - 20);
    if (fits && seen.every(p => p && p.x > 0 && p.x < width - 20)) { refresh.current(); return; }
    const lastTime = (bars.at(-1)?.ts ?? 0) / 1000, step = timeframeMinutes(frame) * 60;
    const index = (time: number) => {
      const bucket = timeframeBucketStart(time, frame);
      if (bucket >= lastTime) return bars.length - 1 + (bucket - lastTime) / step;
      const found = bars.findIndex(bar => bar.ts / 1000 >= bucket);
      return found < 0 ? bars.length - 1 : found;
    };
    const after = ghosts ? index(ghosts.from) + ghosts.ghosts!.length + 5 : 0;
    const from = index(shown.from), to = Math.max(index(shown.to), from + 24, after);
    scale.setVisibleLogicalRange({ from, to: to + ((to - from) * covered.current) / width });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- jen při novém příběhu, ne při každém pohybu grafu
  }, [api, frame, shown?.key, wide]);
  // Měřítko cen se samo přepočítá jen při pohybu grafu, nová kresba o něj musí požádat.
  useEffect(() => { rescale.current(); refresh.current(); }, [marks, note]);

  // Připomínka zavřené Astry: najde v grafu místo, o kterém mluví, a volnou plochu vedle svíček.
  const call = useMentorCall();
  useLayoutEffect(() => {
    if (!call || !W || !box.current) { setCallSpot(null); return; }
    const project = projector(api, frame), bars = api.controller.getBars(), last = (bars.at(-1)?.ts ?? 0) / 1000;
    const mark = call.marks.findLast(m => m.kind === 'zone') ?? call.marks.findLast(m => m.kind === 'candle' || m.kind === 'break') ?? call.marks.findLast(m => m.kind === 'line');
    const a = mark && project(Math.min(mark.to, last), mark.top), b = mark && project(Math.min(mark.to, last), mark.bottom);
    if (!a || !b || a.x < left + 20 || a.x > W || Math.min(a.y, b.y) < top + 20 || Math.max(a.y, b.y) > H - 20) { setCallSpot(null); return; }
    const at = Math.max(left + 12, Math.min(W - CALL_W - 8, a.x - CALL_W * 0.7));
    let high = Math.min(a.y, b.y), low = Math.max(a.y, b.y);
    for (let i = bars.length - 1; i >= 0; i -= 1) {
      const up = project(bars[i].ts / 1000, bars[i].high), down = project(bars[i].ts / 1000, bars[i].low);
      if (!up || !down || up.x < at - 8) break;
      if (up.x <= at + CALL_W + 8) { high = Math.min(high, up.y); low = Math.max(low, down.y); }
    }
    // Dole nechává volno kapce a přehrávači, nahoře plovoucí liště. Mezera je pro popisky kresby.
    const under = low + 40 + CALL_H < H - 70, over = high - 40 - CALL_H > top + 34;
    const host = box.current.getBoundingClientRect(), x0 = host.left + view.x, y0 = host.top + view.y;
    setCallSpot(under || over ? { id: call.id, x: Math.round(x0 + a.x), y: Math.round(y0 + (under ? Math.max(a.y, b.y) : Math.min(a.y, b.y))), left: Math.round(x0 + at), edge: Math.round(y0 + (under ? low + 40 : high - 40)), up: !under } : null);
  }, [api, call, frame, H, W, left, top, view]);
  useEffect(() => () => setCallSpot(null), []);

  // Kontrola vstupu sedí vedle pozice tam, kde nezakryje svíčky ani čáry příkazu. Místo drží, dokud se nápad nezmění.
  const checked = mentor.checked, [checkAt, setCheckAt] = useState<P | null>(null), checkBox = useRef<HTMLDivElement>(null);
  const checkKey = checked && !compact && W ? `${checked.key}|${Math.round(W)}|${Math.round(H)}|${edge === null}` : '';
  useLayoutEffect(() => {
    if (!checkKey || !checked || !checkBox.current) { setCheckAt(null); return; }
    const project = projector(api, frame), bars = api.controller.getBars(), w = CHECK_W, h = checkBox.current.offsetHeight, right = W - covered.current - 12;
    const spots = bars.slice(-160).flatMap(bar => { const a = project(bar.ts / 1000, bar.high), b = project(bar.ts / 1000, bar.low); return a && b ? [{ x: a.x - 4, y: a.y, w: 8, h: Math.max(3, b.y - a.y) }] : []; });
    const last = (bars.at(-1)?.ts ?? 0) / 1000, lines = [checked.probe.entry, checked.probe.stop, checked.probe.target].flatMap(price => { const p = price === undefined ? null : project(last, price); return p ? [p] : []; });
    const labels = lines.map(p => ({ x: W - 218, y: p.y - 14, w: 218, h: 28 })), end = project(last, checked.probe.entry), y = lines[0]?.y ?? H / 2;
    let best: P = { x: Math.max(left + 12, right - w), y: top + 40 }, score = Infinity;
    for (const x of [(end?.x ?? 0) + 36, right - w, right - w - 218, (end?.x ?? 0) - w - 60, (end?.x ?? 0) - w - 220, left + 12]) for (const at of [y - h / 2, y + 24, y - h - 24, top + 40, H - h - 40]) {
      if (x < left + 8 || x + w > right || at < top + 34 || at + h > H - 28) continue;
      const area = { x, y: at, w, h }, dock = edge === null && x + w > W - 130 && at + h > H - 130 ? 25 : 0;
      const cost = spots.filter(s => hits(s, area)).length + labels.filter(s => hits(s, area)).length * 14 + dock + Math.abs(at + h / 2 - y) / 90 + Math.abs(x - (end?.x ?? 0)) / 160;
      if (cost < score) { score = cost; best = { x, y: at }; }
    }
    setCheckAt(best);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- box nemá za svíčkami poskakovat
  }, [checkKey]);

  // Prohlídka: kroky přibývají jeden po druhém a tužka mentora jde s nimi.
  const count = Math.max(0, ...marks.map(m => m.step ?? 0));
  const [at, setAt] = useState(99), pen = useRef<P | null>(null);
  useEffect(() => {
    if (!count || still) { setAt(99); return; }
    setAt(1);
    const timers = Array.from({ length: count }, (_, i) => window.setTimeout(() => setAt(i + 2), (i + 1) * 850));
    return () => timers.forEach(window.clearTimeout);
  }, [shown?.key, count, still]);

  const drawing = marks.length && W ? draw({ project: projector(api, frame), api, mentor, marks, at, count, W, H, left, top, compact, frame, still: !!still, arrow, room: W - covered.current }) : null;
  return (
    <>
      <div className="mentor-veil-box" data-snapshot-hide="" data-dark={dark || undefined} aria-hidden>
        <AnimatePresence>
          {drawing && drawing.veil > 0 && <motion.div key="veil" className="ink-veil" style={{ width: drawing.veil + 70 }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.5 }} />}
        </AnimatePresence>
      </div>
      <div ref={box} className="mentor-ink mentor-ink-box" data-snapshot-hide="" data-dark={dark || undefined}>
        <div className="absolute overflow-hidden" style={{ left: view.x, top: view.y, width: W, height: H }}>
          {drawing && <svg className="absolute inset-0 h-full w-full" aria-hidden>{drawing.nodes}</svg>}
          {drawing?.pen && (
            <Pen key={`${shown?.key}|${at}`} at={drawing.pen} last={pen} still={!!still}>
              <svg width="22" height="24" viewBox="0 0 22 24" className="block"><path d="M2 1.5l4.6 19 4-6.8 7.9-.9z" fill="var(--ink)" stroke="var(--ink-edge)" strokeWidth="1.6" strokeLinejoin="round" /></svg>
              {at <= count && <div className="ink-name">Astra</div>}
            </Pen>
          )}
          {toured && W > 0 && <TourInk key={`${toured.id}|${mentor.tour?.start ?? ''}`} tour={toured.tour} start={mentor.tour?.start ?? null} only={mentor.tour ? null : mentor.tourFocus?.step ?? null} project={projector(api, frame)} W={W} H={H} left={left} room={W - covered.current} still={!!still} />}
          {checked && !compact && W > 0 && <div ref={checkBox} className="absolute" style={{ left: checkAt?.x ?? 0, top: checkAt?.y ?? 0, visibility: checkAt ? undefined : 'hidden' }}><MentorCheck mentor={mentor} /></div>}
          <AnimatePresence>
            {mentor.why && !note && (
              <motion.div key={mentor.why} className="ink-why" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} role="status">Zastavil jsem to: {mentor.why}</motion.div>
            )}
          </AnimatePresence>
          {mentor.seenUntil !== null && !mentor.why && !note && <div className="ink-why ink-seen" role="status">Přetočeno: tohle už znáš do {mentor.clock(mentor.seenUntil)}, obchody nepočítám</div>}
        </div>
      </div>
    </>
  );
}
/** Tužka mentora drží na svém místě v grafu. Plynule přejíždí jen ke kresbě dalšího kroku, ne při posouvání grafu. */
function Pen({ at, last, still, children }: { at: P; last: React.RefObject<P | null>; still: boolean; children: React.ReactNode }) {
  const [from] = useState(() => (still || !last.current ? null : { x: last.current.x - at.x, y: last.current.y - at.y }));
  useLayoutEffect(() => { last.current = at; });
  return <div className="absolute left-0 top-0" style={{ transform: `translate(${f(at.x)}px, ${f(at.y)}px)` }}>
    <motion.div initial={from ?? false} animate={{ x: 0, y: 0 }} transition={{ type: 'spring', stiffness: 130, damping: 20, mass: 0.8 }}>{children}</motion.div>
  </div>;
}
const NONE: InkMark[] = [];
const CHECK_W = 308;

interface Scene {
  project: Project; api: ChartViewApi; mentor: MentorApi; marks: InkMark[]; at: number; count: number;
  W: number; H: number; left: number; top: number; compact: boolean; frame: MarketTimeframe; still: boolean; arrow: boolean; /** Šířka grafu, kterou nezakrývá rozhovor. */ room: number;
}
function draw({ project, api, mentor, marks, at, count, W, H, left, top, compact, frame, still, arrow: arrowOnly, room }: Scene) {
  const { note, shown: story, focus } = mentor;
  const dimOf = (m: InkMark) => focus !== null && m.step !== undefined && m.step !== focus;
  // Popisky hledají volné místo: skórují se překryvy se svíčkami, štítky příkazů i mezi sebou.
  const taken: Box[] = [];
  const since = Math.min(...marks.map(m => m.from)), bars = api.controller.getBars();
  for (let i = bars.length - 1, k = 0; i >= 0 && k < 90 && bars[i].ts / 1000 >= since - 60; i -= 1, k += 1) {
    const high = project(bars[i].ts / 1000, bars[i].high), low = project(bars[i].ts / 1000, bars[i].low);
    if (high && low) taken.push({ x: high.x - 6, y: high.y, w: 12, h: Math.max(4, low.y - high.y) });
  }
  // Vpravo u ceny sedí štítky příkazů.
  if (note?.ladder) for (const price of [note.ladder.entry, note.ladder.stop, note.ladder.target]) {
    const p = price === undefined ? null : project(since, price);
    if (p) taken.push({ x: W - 218, y: p.y - 15, w: 218, h: 30 }, { x: 0, y: p.y - 1, w: W, h: 2 });
  }
  const plan = marks.find(m => m.ghosts), planned = plan ? (project(plan.from, plan.top)?.x ?? 0) + (plan.ghosts!.length + 3) * api.controller.getChart().timeScale().options().barSpacing : 0;
  type Spot = { x: number; y: number; anchor: 'start' | 'middle' | 'end' };
  const spot = (s: string, opts: Spot[]): Spot => {
    const w = textW(s);
    const boxOf = (o: Spot) => ({ x: o.anchor === 'middle' ? o.x - w / 2 : o.anchor === 'end' ? o.x - w : o.x, y: o.y - 16, w, h: 22 });
    let best = opts[0], score = Infinity;
    opts.forEach((o, i) => {
      const b = boxOf(o);
      const out = b.x < 4 || b.x + w > room - 8 || b.y < top + 34 || b.y + 22 > H - 20;
      const v = taken.reduce((n, t) => n + (hits(t, b) ? (t.w > 20 ? 6 : 1) : 0), 0) + (out ? 12 : 0) + i * 0.15;
      if (v < score) { score = v; best = o; }
    });
    taken.push(boxOf(best));
    return best;
  };
  const around = (c: P, rx: number, ry: number): Spot[] => [
    { x: c.x, y: c.y + ry + 21, anchor: 'middle' }, { x: c.x, y: c.y - ry - 10, anchor: 'middle' },
    { x: c.x - rx - 8, y: c.y + 5, anchor: 'end' }, { x: c.x + rx + 8, y: c.y + 5, anchor: 'start' },
    { x: c.x - rx, y: c.y - ry - 6, anchor: 'end' }, { x: c.x + rx, y: c.y + ry + 16, anchor: 'start' }, { x: c.x - rx, y: c.y + ry + 16, anchor: 'end' },
    { x: c.x, y: c.y + ry + 44, anchor: 'middle' }, { x: c.x, y: c.y - ry - 34, anchor: 'middle' },
  ];

  // Málo místa: do grafu jen čísla kroků, slova jsou v rozhovoru.
  const tight = compact;
  const shown = marks.filter(m => (m.step ?? 0) <= at).map(m => (tight && m.label && /^\d /.test(m.label) ? { ...m, label: m.label[0] } : tight && m.id === 'stop' ? { ...m, label: 'SL' } : tight && m.kind === 'gap' ? { ...m, label: undefined } : m));
  const chart = api.controller.getChart(), painted = marks.some(m => m.kind === 'line' || m.kind === 'zone' || m.kind === 'break') ? paintedShapes(chart) : [];
  const barStep = timeframeMinutes(frame) * 60;
  /** Tvar čáry, která už v grafu je. Bez viditelné části null a mentor kreslí sám. */
  const glowPath = (s: PaintedShape): string | null => {
    const series = api.controller.getSeries() as ISeriesApi<'Candlestick'>, scale = chart.timeScale(), y = (price: number) => series.priceToCoordinate(price);
    // Čas mimo načtené svíčky: vlevo od nich začátek panelu, vpravo jeho konec.
    const first = (bars[0]?.ts ?? 0) / 1000, x = (time: number | null, edge: number) => (time === null ? edge : time < first ? 0 : scale.timeToCoordinate(timeframeBucketStart(time, frame) as Time) ?? edge);
    if (s.kind === 'curve') {
      const range = scale.getVisibleRange(), from = Number(range?.from ?? 0), to = Number(range?.to ?? Infinity);
      const seen = s.points.filter(p => p.time >= from && p.time <= to), every = Math.max(1, Math.floor(seen.length / Math.max(1, W / 2)));
      let d = '', open = false, count = 0;
      seen.forEach((p, i) => {
        if (i % every && i !== seen.length - 1) return;
        const px = p.value === null ? null : scale.timeToCoordinate(p.time as Time), py = p.value === null ? null : y(p.value);
        if (px === null || py === null) { open = false; return; }
        d += `${open ? 'L' : 'M'}${f(px)} ${f(py)}`; open = true; count += 1;
      });
      return count > 1 ? d : null;
    }
    const a = Math.max(0, x(s.from, 0)), b = Math.min(W, x(s.to, W));
    if (b - a < 4) return null;
    if (s.kind === 'zone') { const t = y(s.top), u = y(s.bottom); return t === null || u === null ? null : `M${f(a)} ${f(t)}H${f(b)}V${f(u)}H${f(a)}Z`; }
    const py = y(s.price);
    return py === null ? null : `M${f(a)} ${f(py)}H${f(b)}`;
  };
  /** Jména čar kreslí graf hned za poslední svíčkou, vlastní popisek se jim musí vyhnout. */
  const freeY = (options: number[]) => {
    const series = api.controller.getSeries() as ISeriesApi<'Candlestick'>;
    const busy = paintedShapes(chart).flatMap(s => { const price = s.kind === 'curve' ? s.points.findLast(p => p.value !== null)?.value : s.kind === 'zone' ? undefined : s.price, y = price === undefined || price === null ? null : series.priceToCoordinate(price); return y === null ? [] : [y]; });
    return options.find(y => busy.every(line => Math.abs(line - y + 4) > 16)) ?? options[0];
  };
  let pen: P | null = null; // kde má mentor zrovna tužku
  const drawn: React.ReactNode[] = [];
  {
    const candles = marks.filter(m => m.kind === 'candle').flatMap(m => { const a = project(m.from, m.top), b = project(m.from, m.bottom); return a && b ? [{ x: a.x - 18, y: Math.min(a.y, b.y) - 12, w: 36, h: Math.abs(b.y - a.y) + 24 }] : []; });
    taken.push(...candles);
    for (const m of shown) {
      const a = project(m.from, m.top), b = project(m.to, m.bottom);
      if (!a || !b) continue;
      const dim = dimOf(m), key = `${story?.key}-${m.id}`;
      const own = painted.length ? matchPainted(m, painted, barStep) : null, path = own && glowPath(own);
      if (own && path) {
        // Pořadí kroku a význam graf nepopisuje, samotné jméno čáry ano.
        const labelled = 'labelled' in own && own.labelled, word = m.label && (!labelled || /^\d /.test(m.label)) ? (own.kind === 'break' && own.labelled && /^\d /.test(m.label) ? m.label[0] : m.label) : null;
        const price = own.kind === 'curve' ? curveAt(own.points, m.to) ?? m.top : own.kind === 'zone' ? m.top : own.price;
        const p0 = project(own.kind === 'break' ? (m.from + m.to) / 2 : m.to, price) ?? b, at0 = Math.min(W - 12, Math.max(left + 60, p0.x));
        const p = word ? spot(word, [...(own.kind === 'break' ? [{ x: p0.x, y: p0.y + 19, anchor: 'middle' as const }] : []), { x: at0, y: p0.y - 9, anchor: 'middle' }, { x: at0, y: p0.y + 21, anchor: 'middle' }, { x: at0 - 60, y: p0.y - 9, anchor: 'end' }, { x: at0 - 60, y: p0.y + 21, anchor: 'end' }, { x: at0, y: p0.y - 32, anchor: 'middle' }]) : null;
        drawn.push(<g key={key}><Glow d={path} color={own.color} w={own.width} dim={dim} box={own.kind === 'zone'} />{word && p && <Word {...p} delay={0.35} dim={dim}>{word}</Word>}</g>);
        if (m.step === Math.min(at, count) || !m.step) pen = { x: at0 + 4, y: p0.y + 5 };
        continue;
      }
      if (m.kind === 'candle') {
        const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, rx = Math.max(15, Math.abs(b.x - a.x) / 2 + 13), ry = Math.abs(b.y - a.y) / 2 + 13;
        const p = m.label ? spot(m.label, around(c, rx, ry)) : null;
        drawn.push(<g key={key}><Stroke d={loop(c, rx, ry, m.id)} dim={dim} />{p && <Word {...p} delay={0.35} dim={dim}>{m.label!}</Word>}</g>);
        if (m.step === Math.min(at, count) || !m.step) pen = { x: c.x + rx * 0.75, y: c.y + ry * 0.75 };
      } else if (m.kind === 'zone') {
        const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.max(14, Math.abs(b.x - a.x)), hh = Math.max(4, Math.abs(b.y - a.y));
        const hatch: string[] = [];
        for (let k = 10; k < w + hh; k += 13) hatch.push(`M${f(x + Math.min(k, w))} ${f(y + Math.max(0, k - w))}L${f(x + Math.max(0, k - hh))} ${f(y + Math.min(k, hh))}`);
        const p = m.label ? spot(m.label, [{ x: x + w - 6, y: y + hh - 9, anchor: 'end' }, { x: x + w - 6, y: y + hh + 19, anchor: 'end' }, { x: x + 6, y: y + 20, anchor: 'start' }, { x: x + 6, y: y - 8, anchor: 'start' }, { x: x + 6, y: y + hh + 19, anchor: 'start' },
          { x: x + w + 8, y: y + hh + 34, anchor: 'middle' }, { x: x + w + 8, y: y + hh + 56, anchor: 'middle' }, { x: x + w + 8, y: y - 30, anchor: 'middle' }, { x: x + w + 8, y: y - 56, anchor: 'middle' }]) : null;
        drawn.push(
          <g key={key}>
            <motion.path d={hatch.join('')} stroke="var(--ink)" strokeWidth={1} initial={{ opacity: 0 }} animate={{ opacity: dim ? 0.06 : 0.26 }} transition={{ delay: 0.3 }} />
            <Stroke d={`${line({ x, y }, { x: x + w, y })}${line({ x, y: y + hh }, { x: x + w, y: y + hh })}`} dim={dim} w={1.8} />
            {p && <Word {...p} delay={0.35} dim={dim}>{m.label!}</Word>}
          </g>);
        if (m.step === Math.min(at, count) || !m.step) pen = { x: x + w, y: y + hh };
      } else if (m.kind === 'line') {
        const x1 = Math.max(left + 8, Math.min(a.x, b.x)), x2 = Math.min(W - 12, Math.max(a.x, b.x, planned));
        if (x2 - x1 < 20) continue;
        const p = m.label ? spot(m.label, [{ x: x1 + 2, y: a.y - 8, anchor: 'start' }, { x: x1 + 2, y: a.y + 20, anchor: 'start' }, { x: x2 - 2, y: a.y + 20, anchor: 'end' }, { x: x2 - 2, y: a.y - 8, anchor: 'end' }, { x: x2 - 2, y: a.y + 42, anchor: 'end' }, { x: x1 - 8, y: a.y + 5, anchor: 'end' }]) : null;
        drawn.push(<g key={key}><Stroke d={line({ x: x1, y: a.y }, { x: x2, y: a.y })} dim={dim} w={1.8} />{p && <Word {...p} delay={0.3} dim={dim}>{m.label!}</Word>}</g>);
      } else if (m.kind === 'break') {
        const p = m.label ? spot(m.label, [{ x: (a.x + b.x) / 2, y: a.y - 7, anchor: 'middle' }, { x: (a.x + b.x) / 2, y: a.y + 19, anchor: 'middle' }, { x: a.x - 8, y: a.y + 5, anchor: 'end' }, { x: a.x, y: a.y - 7, anchor: 'end' }, { x: b.x + 14, y: a.y - 9, anchor: 'start' }]) : null;
        drawn.push(<g key={key}><Stroke d={line(a, b)} dim={dim} w={1.8} />{p && <Word {...p} delay={0.35} dim={dim}>{m.label!}</Word>}</g>);
        if (m.step === Math.min(at, count) || !m.step) pen = { x: b.x + 4, y: b.y + 5 };
      } else if (m.kind === 'trade' && m.trade) {
        const y = (price: number) => project(m.from, price)?.y ?? 0, { entry, stop, target } = m.trade, x = a.x + 10, w = Math.max(70, Math.min(150, room - x - 74)), e = y(entry), s = y(stop), t = target === undefined ? null : y(target);
        const words = [...(t === null ? [] : [{ s: `TP ${mentorR(Math.abs(target! - entry) / Math.abs(entry - stop))}`, y: t }]), { s: 'vstup', y: e }, { s: 'SL', y: s }];
        drawn.push(<motion.g key={key} initial={still ? false : { opacity: 0 }} animate={{ opacity: dim ? 0.25 : 1 }} transition={{ delay: still ? 0 : 0.5, duration: 0.3 }}>
          {t !== null && <rect x={x} y={Math.min(e, t)} width={w} height={Math.abs(t - e)} fill="var(--good)" opacity={0.12} rx={3} />}
          <rect x={x} y={Math.min(e, s)} width={w} height={Math.abs(s - e)} fill="var(--bad)" opacity={0.12} rx={3} />
          {([[t, 'var(--good)'], [e, 'var(--ink)'], [s, 'var(--bad)']] as const).map(([at, color]) => at !== null && <path key={color} d={`M${f(x)} ${f(at)}H${f(x + w)}`} stroke={color} strokeWidth={1.4} strokeDasharray="5 4" />)}
          {words.map((word, i) => <text key={word.s} x={x + w + 6} y={word.y + (i && Math.abs(word.y - words[i - 1].y) < 16 ? word.y > words[i - 1].y ? 14 : -6 : 5)} className="ink-word">{word.s}</text>)}
        </motion.g>);
        taken.push({ x, y: Math.min(e, s, t ?? e), w: w + 70, h: Math.abs(s - (t ?? e)) });
      } else if (m.kind === 'gap') {
        // Oboustranná šipka mezi dvěma cenami (třeba nejbližší úroveň a TP).
        const up = { x: a.x, y: Math.min(a.y, b.y) + 3 }, dn = { x: a.x, y: Math.max(a.y, b.y) - 3 };
        if (dn.y - up.y < 8) continue;
        drawn.push(<g key={key}><Stroke d={line(dn, up)} /><Stroke d={head(up, -Math.PI / 2, 8) + head(dn, Math.PI / 2, 8)} delay={0.4} dur={0.2} />{m.label && <Word x={a.x - 12} y={(up.y + dn.y) / 2 + 6} anchor="end" delay={0.45}>{m.label}</Word>}</g>);
        pen = { x: up.x + 4, y: up.y + 6 };
      } else if (m.kind === 'ghost' && m.ghosts) {
        // Co mentor potřebuje vidět: svíčky v barvách grafu, nebo jen šipka. Za kurzorem, takže se s daty nepotkají.
        // Volba šipky platí pro scénáře hlídače. O ukázku svíček si Filip řekl, ta musí být svíčkami.
        const arrow = arrowOnly && m.id !== 'sim';
        const start = timeframeBucketStart(m.from, frame), step = timeframeMinutes(frame) * 60;
        const lastBar = (bars.at(-1)?.ts ?? 0) / 1000, slot = (n: number, price: number) => project(start + n * step, price);
        const cw = Math.max(3, Math.abs((slot(2, m.top)?.x ?? 0) - (slot(1, m.top)?.x ?? 0)) * 0.72);
        const colors = (api.controller.getSeries() as ISeriesApi<'Candlestick'>).options();
        const pts = m.ghosts.flatMap((g, i) => {
          const o = slot(g.slot, g.open), c = slot(g.slot, g.close), hi = slot(g.slot, g.high), lo = slot(g.slot, g.low);
          // Kam už došel replay, tam platí skutečná svíčka.
          return o && c && hi && lo && start + g.slot * step > lastBar ? [{ g, i, x: o.x, top: Math.min(o.y, c.y), bot: Math.max(o.y, c.y), hi: hi.y, lo: lo.y, close: c.y }] : [];
        });
        if (!pts.length) continue;
        pts.forEach(q => taken.push({ x: q.x - cw / 2, y: q.hi, w: cw, h: q.lo - q.hi }));
        const gt = m.ghostTrade, t0 = gt && start + gt.from * step > lastBar ? slot(gt.from, gt.entry) : null, t1 = gt && slot(gt.to, gt.stop), tp = gt && slot(gt.to, gt.target);
        const box = gt && t0 && t1 && tp ? { x: t0.x - cw / 2, w: t1.x - t0.x + cw, entry: t0.y, stop: t1.y, target: tp.y } : null;
        if (box) for (const l of shown) { const p = l.kind === 'line' ? project(l.from, l.top) : null; if (p) taken.push({ x: 0, y: p.y - 2, w: W, h: 4 }); }
        const boxWords = box && gt ? [
          { s: `TP ${mentorR(Math.abs(gt.target - gt.entry) / Math.abs(gt.entry - gt.stop))}`, y: box.target }, { s: 'vstup', y: box.entry }, { s: 'SL', y: box.stop },
        ].map(({ s, y }) => ({ s, p: spot(s, [{ x: box.x + box.w + 8, y: y + 5, anchor: 'start' }, { x: box.x + box.w + 8, y: y + 22, anchor: 'start' }, { x: box.x + box.w + 8, y: y - 12, anchor: 'start' }, { x: box.x + box.w - 6, y: y + 19, anchor: 'end' }, { x: box.x + box.w - 6, y: y - 7, anchor: 'end' }]) })) : [];
        const gap = m.ghostGap, g0 = gap && start + gap.slot * step > lastBar ? slot(gap.slot, gap.top) : null, g1 = gap && slot(gap.slot + 5, gap.bottom);
        if (g0 && g1) taken.push({ x: g0.x, y: g0.y, w: g1.x - g0.x, h: g1.y - g0.y });
        const gb = m.ghostBreak, b0 = gb && start + gb.to * step > lastBar ? slot(gb.from, gb.price) : null, b1 = gb && slot(gb.to, gb.price);
        const bp = gb && b0 && b1 ? spot(gb.label, [{ x: (b0.x + b1.x) / 2, y: b0.y + (m.up ? -7 : 19), anchor: 'middle' }, { x: b0.x - 6, y: b0.y + 5, anchor: 'end' }]) : null;
        const a0 = slot(0, m.top), a1 = slot(1, m.top), now = a0 && a1 && start >= lastBar ? (a0.x + a1.x) / 2 : null;
        const e = pts[pts.length - 1], sg = m.up ? -1 : 1;
        const y0 = e ? (m.up ? e.hi - 4 : e.lo + 4) : 0, end = e && (arrow || !box) ? { x: e.x + 26, y: y0 + sg * 52 } : null;
        if (end) taken.push({ x: e.x, y: Math.min(y0, end.y), w: 30, h: 52 });
        const trail = end ? [...route(pts, !!m.up), end] : [], turn = trail[trail.length - 2];
        const words = pts.filter(q => q.g.label).map(q => ({ q, p: spot(q.g.label!, q === e && end
          ? [{ x: end.x - 4, y: end.y + (m.up ? -10 : 22), anchor: 'middle' }, { x: end.x + 8, y: end.y + (m.up ? -10 : 22), anchor: 'end' }]
          : q.g.below ? [...(q.i < 8 ? [{ x: q.x + 6, y: q.lo + 21, anchor: 'end' as const }] : [{ x: q.x - 8, y: q.lo + 21, anchor: 'start' as const }]), { x: q.x + 10, y: q.lo + 12, anchor: 'start' }, { x: q.x + 2, y: q.lo + 42, anchor: 'middle' }, { x: q.x - 12, y: q.lo + 8, anchor: 'end' }]
          : [{ x: q.x - (q.i < 8 ? -6 : 8), y: q.hi - 10, anchor: q.i < 8 ? 'end' : 'start' }, { x: q.x + cw / 2 + 7, y: q.hi + 6, anchor: 'start' }, { x: q.x + cw * 1.5 + 14, y: q.hi + 6, anchor: 'start' }, { x: q.x + 2, y: q.hi - 32, anchor: 'middle' }, { x: q.x - 12, y: q.hi + 2, anchor: 'end' }]) }));
        drawn.push(
          <g key={key}>
            {box && <motion.g initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: still ? 0 : 1.6, duration: 0.3 }}>
              <rect x={box.x} y={Math.min(box.entry, box.target)} width={box.w} height={Math.abs(box.target - box.entry)} fill="var(--good)" opacity={0.12} rx={3} />
              <rect x={box.x} y={Math.min(box.entry, box.stop)} width={box.w} height={Math.abs(box.stop - box.entry)} fill="var(--bad)" opacity={0.12} rx={3} />
              {([[box.target, 'var(--good)'], [box.entry, 'var(--ink)'], [box.stop, 'var(--bad)']] as const).map(([y, color]) => <path key={color} d={`M${f(box.x)} ${f(y)}H${f(box.x + box.w)}`} stroke={color} strokeWidth={1.4} strokeDasharray="5 4" />)}
            </motion.g>}
            {g0 && g1 && <motion.rect x={g0.x} y={g0.y} width={Math.max(0, g1.x - g0.x)} height={Math.max(2, g1.y - g0.y)} fill="var(--ink-wash)" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: still ? 0 : 1.3, duration: 0.3 }} />}
            {now !== null && <path d={`M${f(now)} ${top + 40}V${H}`} stroke="var(--ink)" strokeWidth={1} strokeDasharray="2 5" opacity={0.45} />}
            {now !== null && <text x={now + 9} y={freeY(m.up ? [top + 52, top + 74, top + 96, top + 118] : [H - 56, H - 78, H - 100, H - 122])} fontSize={12} fill="var(--ink)" opacity={0.75}>scénář, ne data</text>}
            {arrow ? <Stroke d={zigzag(trail)} w={2.8} delay={0.2} dur={1.7} /> : pts.map(({ g, i, x, top, bot, hi, lo }) => {
              const up = g.close >= g.open;
              return (
                <motion.g key={i} initial={still ? false : { opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25 + i * 0.11, duration: 0.2 }}>
                  <path d={`M${f(x)} ${f(hi)}V${f(top)}M${f(x)} ${f(bot)}V${f(lo)}`} stroke={up ? colors.wickUpColor : colors.wickDownColor} strokeWidth={1} opacity={0.8} />
                  <rect x={x - cw / 2 + 0.5} y={top} width={Math.max(1, cw - 1)} height={Math.max(1, bot - top)} fill={up ? colors.upColor : colors.downColor} fillOpacity={0.32} stroke={up ? colors.borderUpColor : colors.borderDownColor} strokeWidth={1.2} />
                </motion.g>
              );
            })}
            {b0 && b1 && bp && <><Stroke d={line(b0, b1)} w={1.8} delay={1.2} /><Word {...bp} delay={1.4}>{gb!.label}</Word></>}
            {boxWords.map(({ s, p }) => <Word key={s} {...p} delay={1.8}>{s}</Word>)}
            {words.map(({ q, p }) => <Word key={q.g.label} {...p} delay={0.35 + q.i * 0.13}>{q.g.label!}</Word>)}
            {end && (<>{!arrow && <Stroke d={`M${f(e.x + 4)} ${f(y0)}L${f(end.x)} ${f(end.y)}`} delay={0.35 + pts.length * 0.13} w={2.8} />}<Stroke d={head(end, arrow ? Math.atan2(end.y - turn.y, end.x - turn.x) : Math.atan2(sg * 52, 22), 12)} delay={0.75 + pts.length * 0.13} dur={0.2} w={2.8} /></>)}
          </g>);
        pen = { x: pts[0].x, y: pts[0].top };
      }
    }
  }
  const ghost = marks.some(m => m.kind === 'ghost');
  // Starší historie ztmavne, aby příběh vystoupil (a karta měla klid pod sebou).
  const first = note ? Math.min(...marks.filter(m => m.step || m.kind === 'ghost').map(m => project(m.from, m.top)?.x ?? Infinity)) : Infinity;
  return { nodes: drawn, pen, veil: Number.isFinite(first) ? Math.max(0, first - (ghost ? 190 : 46)) : 0 };
}

/** Pořadí svíčky ve scénáři (`scenarioPath`), kde se cena otáčí: `far` = dál ve směru obchodu. */
const TURNS: Record<number, 'far' | 'near' | undefined> = { 1: 'near', 2: 'far', 5: 'near', 10: 'far', 13: 'near' };
/** Trasa šipky: začátek, swing, špička deviace, vrchol po průrazu a návrat do FVG. */
const route = (pts: { x: number; hi: number; lo: number; close: number; i: number }[], up: boolean): P[] =>
  pts.filter((q, k) => k === 0 || TURNS[q.i]).map((q, k) => ({ x: q.x, y: k === 0 && !TURNS[q.i] ? q.close : (TURNS[q.i] === 'far') === up ? q.hi : q.lo }));

/** Podpis mentora: kroužek a zaškrtnutí jedním tahem. */
export function MentorMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden className="shrink-0">
      <path d="M22.5 5.2C15.5 1.8 6 5 3.9 12.6 1.7 20.8 8 28.6 16.2 28.4c8-.2 13.4-7 12.2-14.2C27.6 9.4 24.3 6 20 4.7" stroke="var(--ink)" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M10 16.800l4.3 4.500c2-5.2 4.7-8.8 8.7-12" stroke="var(--ink)" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
