/**
 * Rukopis mentora v grafu. Všechno, co kreslí mentor, je „inkoust“: ručně vedené kroužky, šipky a popisky
 * v jedné barvě, aby se nikdy nepletly s daty, indikátory ani s tvými kresbami.
 * Kreslí postupně (krok za krokem) a kurzor mentora jde s tahem.
 */
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowUp, ChevronDown, RotateCcw, X } from 'lucide-react';
import { fmtPrice } from './data';
import type { ChartHandle } from './Chart';
import type { Mark, MentorApi, Note } from './mentor';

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
/** Kroužek, který se na konci kousek překryje, jako když ho nakreslí ruka. */
const loop = (c: P, rx: number, ry: number, seed: string) => {
  const r = rnd(seed), out: P[] = [], a0 = -1.1 - r() * 0.5;
  for (let i = 0; i <= 17; i++) {
    const a = a0 + (i / 15) * Math.PI * 2, k = 0.96 + r() * 0.08 + (i / 17) * 0.07;
    out.push({ x: c.x + Math.cos(a) * rx * k, y: c.y + Math.sin(a) * ry * k });
  }
  return smooth(out);
};
const line = (a: P, b: P, seed: string) => {
  const r = rnd(seed), j = () => (r() - 0.5) * 3.4;
  return `M${f(a.x)} ${f(a.y)}C${f(a.x + (b.x - a.x) * 0.3 + j())} ${f(a.y + (b.y - a.y) * 0.3 + j())} ${f(a.x + (b.x - a.x) * 0.7 + j())} ${f(a.y + (b.y - a.y) * 0.7 + j())} ${f(b.x)} ${f(b.y)}`;
};
const head = (at: P, angle: number, s = 10) =>
  [-0.5, 0.5].map(o => `M${f(at.x)} ${f(at.y)}L${f(at.x - Math.cos(angle + o) * s)} ${f(at.y - Math.sin(angle + o) * s)}`).join('');

type Box = { x: number; y: number; w: number; h: number };
const hits = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const textW = (s: string) => s.length * 8.6 + 6;

function Stroke({ d, delay = 0, w = 2.2, dur = 0.55, dim = false }: { d: string; delay?: number; w?: number; dur?: number; dim?: boolean }) {
  const still = useReducedMotion();
  return (
    <motion.path d={d} fill="none" stroke="var(--ink)" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round"
      initial={still ? false : { pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity: dim ? 0.22 : 1 }}
      transition={{ pathLength: { duration: dur, delay, ease: [0.4, 0, 0.2, 1] }, opacity: { duration: 0.15, delay: dim ? 0 : delay } }} />
  );
}
function Word({ x, y, anchor = 'start', children, delay = 0, dim = false }: { x: number; y: number; anchor?: 'start' | 'middle' | 'end'; children: string; delay?: number; dim?: boolean }) {
  return <motion.text x={x} y={y} textAnchor={anchor} className="ink-word" initial={{ opacity: 0 }} animate={{ opacity: dim ? 0.25 : 1 }} transition={{ duration: 0.25, delay: dim ? 0 : delay }}>{children}</motion.text>;
}

const CARD_W = 344;

/** `left`, `top`: kolik px z okraje grafu zakrývají plovoucí lišty (karta se posune, kresby ne). */
export function MentorLayer({ api, chart, left = 0, top = 0 }: { api: MentorApi; chart: React.RefObject<ChartHandle | null>; left?: number; top?: number }) {
  const [, force] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();
  const active = api.marks.length > 0 || !!api.cursor || api.notes.length > 0;
  // Překreslit jen tehdy, když se výřez grafu opravdu pohnul.
  useEffect(() => {
    if (!active) return;
    let raf = 0, last = '';
    const t = api.marks[0]?.from ?? api.cursor?.time ?? api.notes[0]?.time ?? 0;
    const p = api.marks[0]?.top ?? api.cursor?.price ?? api.notes[0]?.price ?? 0;
    const tick = () => {
      const h = chart.current, a = h?.toXY(t, p), b = h?.toXY(t + 3600, p + 20);
      const key = `${a?.x}|${a?.y}|${b?.x}|${b?.y}|${box.current?.clientWidth}|${box.current?.clientHeight}`;
      if (key !== last) { last = key; force(n => n + 1); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, api.marks, api.cursor, api.notes, chart]);

  // Prohlídka: kroky přibývají jeden po druhém a kurzor mentora jde s nimi.
  const steps = Math.max(0, ...api.marks.map(m => m.n ?? 0));
  const [at, setAt] = useState(99);
  useEffect(() => {
    if (!steps || still) { setAt(99); return; }
    setAt(1);
    const ts = Array.from({ length: steps }, (_, i) => setTimeout(() => setAt(i + 2), (i + 1) * 850));
    return () => ts.forEach(clearTimeout);
  }, [api.storyKey, steps, still]);

  const [bubble, setBubble] = useState<string | undefined>();
  useEffect(() => {
    if (!api.cursor?.say) { setBubble(undefined); return; }
    setBubble(api.cursor.say);
    const t = setTimeout(() => setBubble(undefined), 4200);
    return () => clearTimeout(t);
  }, [api.cursor]);

  const h = chart.current;
  const W = box.current?.clientWidth ?? 0, H = box.current?.clientHeight ?? 0;
  const compact = W < 620;
  const note = api.notes[api.notes.length - 1];
  const dimOf = (m: Mark) => api.focus !== null && m.n !== undefined && m.n !== api.focus;

  // Popisky hledají volné místo: skórují se překryvy se svíčkami, štítky příkazů, kartou i mezi sebou.
  const CH = Math.min(H * 0.8, 500);
  const taken: Box[] = note && !compact ? [{ x: 0, y: top + 90, w: left + CARD_W + 18, h: CH }] : note ? [{ x: 0, y: 40, w: W, h: 215 }] : [];
  if (h && W && api.marks.length) {
    const from = Math.min(...api.marks.map(m => m.from));
    for (let i = api.replay.idx, k = 0; i >= 0 && k < 70 && api.replay.day.bars[i].time >= from; i--, k++) {
      const g = api.replay.day.bars[i], t = h.toXY(g.time, g.high), l = h.toXY(g.time, g.low);
      if (t && l) taken.push({ x: t.x - 6, y: t.y, w: 12, h: Math.max(4, l.y - t.y) });
    }
    const pos = api.replay.position;
    if (pos) for (const p of [pos.entry, pos.sl, pos.tp]) { const q = p === null ? null : h.toXY(from, p); if (q) taken.push({ x: W - 218, y: q.y - 15, w: 140, h: 30 }); }
  }
  type Spot = { x: number; y: number; anchor: 'start' | 'middle' | 'end' };
  const spot = (s: string, opts: Spot[]): Spot => {
    const w = textW(s);
    const boxOf = (o: Spot) => ({ x: o.anchor === 'middle' ? o.x - w / 2 : o.anchor === 'end' ? o.x - w : o.x, y: o.y - 16, w, h: 22 });
    let best = opts[0], score = Infinity;
    opts.forEach((o, i) => {
      const b = boxOf(o);
      const out = b.x < 4 || b.x + w > W - 74 || b.y < 40 || b.y + 22 > H - 92;
      const v = taken.reduce((n, t) => n + (hits(t, b) ? (t.w > 20 ? 4 : 1) : 0), 0) + (out ? 12 : 0) + i * 0.15;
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

  // Málo místa: do grafu jen čísla kroků, slova jsou v kartě.
  const tight = compact || (!!note && W - left - CARD_W < 520);
  const shown = api.marks.filter(m => (m.n ?? 0) <= at).map(m => (tight && m.label && /^\d /.test(m.label) ? { ...m, label: m.label[0] } : tight && m.id === 'sl' ? { ...m, label: 'SL' } : tight && m.kind === 'gap' ? { ...m, label: undefined } : m));
  let pen: P | null = null; // kde má mentor zrovna tužku
  const drawn: React.ReactNode[] = [];
  if (h && W) {
    const candles = api.marks.filter(m => m.kind === 'candle').flatMap(m => { const a = h.toXY(m.from, m.top), b = h.toXY(m.from, m.bottom); return a && b ? [{ x: a.x - 18, y: Math.min(a.y, b.y) - 12, w: 36, h: Math.abs(b.y - a.y) + 24 }] : []; });
    taken.push(...candles);
    for (const m of shown) {
      const a = h.toXY(m.from, m.top), b = h.toXY(m.to, m.bottom);
      if (!a || !b) continue;
      const dim = dimOf(m), key = `${api.storyKey}-${m.id}`;
      if (m.kind === 'candle') {
        const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, rx = Math.max(15, Math.abs(b.x - a.x) / 2 + 13), ry = Math.abs(b.y - a.y) / 2 + 13;
        const p = m.label ? spot(m.label, around(c, rx, ry)) : null;
        drawn.push(<g key={key}><Stroke d={loop(c, rx, ry, m.id)} dim={dim} />{p && <Word {...p} delay={0.35} dim={dim}>{m.label!}</Word>}</g>);
        if (m.n === Math.min(at, steps) || !m.n) pen = { x: c.x + rx * 0.75, y: c.y + ry * 0.75 };
      } else if (m.kind === 'zone') {
        const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.max(14, Math.abs(b.x - a.x)), hh = Math.max(4, Math.abs(b.y - a.y));
        const hatch: string[] = [];
        for (let k = 10; k < w + hh; k += 13) hatch.push(`M${f(x + Math.min(k, w))} ${f(y + Math.max(0, k - w))}L${f(x + Math.max(0, k - hh))} ${f(y + Math.min(k, hh))}`);
        const p = m.label ? spot(m.label, [{ x: x + w - 6, y: y + hh - 9, anchor: 'end' }, { x: x + w - 6, y: y + hh + 19, anchor: 'end' }, { x: x + 6, y: y + 20, anchor: 'start' }, { x: x + 6, y: y - 8, anchor: 'start' }, { x: x + 6, y: y + hh + 19, anchor: 'start' }]) : null;
        drawn.push(
          <g key={key}>
            <motion.path d={hatch.join('')} stroke="var(--ink)" strokeWidth={1} initial={{ opacity: 0 }} animate={{ opacity: dim ? 0.06 : 0.26 }} transition={{ delay: 0.3 }} />
            <Stroke d={`${line({ x, y }, { x: x + w, y }, m.id + 't')}${line({ x, y: y + hh }, { x: x + w, y: y + hh }, m.id + 'b')}`} dim={dim} w={1.8} />
            {p && <Word {...p} delay={0.35} dim={dim}>{m.label!}</Word>}
          </g>);
        if (m.n === Math.min(at, steps) || !m.n) pen = { x: x + w, y: y + hh };
      } else if (m.kind === 'line') {
        const x1 = Math.max(note && !compact ? left + CARD_W + 26 : left + 8, Math.min(a.x, b.x)), x2 = Math.min(W - 84, Math.max(a.x, b.x));
        if (x2 - x1 < 20) continue;
        const p = m.label ? spot(m.label, [{ x: x1 + 2, y: a.y - 8, anchor: 'start' }, { x: x1 + 2, y: a.y + 20, anchor: 'start' }, { x: x2 - 2, y: a.y + 20, anchor: 'end' }, { x: x2 - 2, y: a.y - 8, anchor: 'end' }]) : null;
        drawn.push(<g key={key}><Stroke d={line({ x: x1, y: a.y }, { x: x2, y: a.y }, m.id)} dim={dim} w={1.8} />{p && <Word {...p} delay={0.3} dim={dim}>{m.label!}</Word>}</g>);
      } else if (m.kind === 'gap') {
        // Oboustranná šipka mezi dvěma cenami (třeba nejbližší úroveň a TP).
        const up = { x: a.x, y: Math.min(a.y, b.y) + 3 }, dn = { x: a.x, y: Math.max(a.y, b.y) - 3 };
        if (dn.y - up.y < 8) continue;
        drawn.push(<g key={key}><Stroke d={line(dn, up, m.id)} /><Stroke d={head(up, -Math.PI / 2, 8) + head(dn, Math.PI / 2, 8)} delay={0.4} dur={0.2} />{m.label && <Word x={a.x - 12} y={(up.y + dn.y) / 2 + 6} anchor="end" delay={0.45}>{m.label}</Word>}</g>);
        pen = { x: up.x + 4, y: up.y + 6 };
      } else if (m.kind === 'ghost' && m.bars) {
        // Svíčky, které mentor potřebuje vidět. Obrysem, ať je jasné, že to nejsou data.
        const cw = Math.max(5, Math.abs((h.toXY(m.from + 60, m.top)?.x ?? 0) - a.x) * 0.62);
        const pts = m.bars.flatMap((g, i) => {
          const o = h.toXY(g.t, g.o), c = h.toXY(g.t, g.c), hi = h.toXY(g.t, g.hi), lo = h.toXY(g.t, g.lo);
          return o && c && hi && lo ? [{ g, i, x: o.x, top: Math.min(o.y, c.y), bot: Math.max(o.y, c.y), hi: hi.y, lo: lo.y }] : [];
        });
        pts.forEach(q => taken.push({ x: q.x - cw / 2, y: q.hi, w: cw, h: q.lo - q.hi }));
        const e = pts[pts.length - 1], sg = m.up ? -1 : 1;
        const y0 = e ? (m.up ? e.hi - 4 : e.lo + 4) : 0, end = e ? { x: e.x + 26, y: y0 + sg * 52 } : null;
        if (end) taken.push({ x: e.x, y: Math.min(y0, end.y), w: 30, h: 52 });
        const words = pts.filter(q => q.g.label).map(q => ({ q, p: spot(q.g.label!, q === e && end
          ? [{ x: end.x - 4, y: end.y + (m.up ? -10 : 22), anchor: 'middle' }, { x: end.x + 8, y: end.y + (m.up ? -10 : 22), anchor: 'end' }]
          : q.g.below ? [...(q.i < 5 ? [{ x: q.x + 6, y: q.lo + 21, anchor: 'end' as const }] : [{ x: q.x - 8, y: q.lo + 21, anchor: 'start' as const }]), { x: q.x + 10, y: q.lo + 12, anchor: 'start' }, { x: q.x + 2, y: q.lo + 42, anchor: 'middle' }, { x: q.x - 12, y: q.lo + 8, anchor: 'end' }]
          : [{ x: q.x, y: q.hi - 11, anchor: 'middle' }, { x: q.x - 10, y: q.top + 6, anchor: 'end' }, { x: q.x - 4, y: q.hi - 8, anchor: 'end' }]) }));
        drawn.push(
          <g key={key}>
            {pts.map(({ g, i, x, top, bot, hi, lo }) => (
              <motion.g key={i} initial={still ? false : { opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25 + i * 0.13, duration: 0.2 }}>
                <path d={`M${f(x)} ${f(hi)}V${f(top)}M${f(x)} ${f(bot)}V${f(lo)}`} stroke="var(--ink)" strokeWidth={1.4} strokeLinecap="round" />
                <rect x={x - cw / 2} y={top} width={cw} height={Math.max(2, bot - top)} rx={1.5} fill={g.c >= g.o ? 'var(--ink-wash)' : 'transparent'} stroke="var(--ink)" strokeWidth={1.4} strokeDasharray="4 2.5" />
              </motion.g>
            ))}
            {words.map(({ q, p }) => <Word key={q.g.label} {...p} delay={0.35 + q.i * 0.13}>{q.g.label!}</Word>)}
            {end && (<><Stroke d={`M${f(e.x + 4)} ${f(y0)}Q${f(e.x + 8)} ${f(y0 + sg * 34)} ${f(end.x)} ${f(end.y)}`} delay={0.35 + pts.length * 0.13} w={2.8} /><Stroke d={head(end, Math.atan2(sg * 18, 18), 12)} delay={0.75 + pts.length * 0.13} dur={0.2} w={2.8} /></>)}
          </g>);
        if (pts.length) pen = { x: pts[0].x, y: pts[0].top };
      }
    }
  }
  const cur = h && api.cursor ? h.toXY(api.cursor.time, api.cursor.price) : null;
  const ghost = api.marks.some(m => m.kind === 'ghost');
  const tip = steps ? pen : ghost ? null : cur;
  // Starší historie ztmavne, aby příběh vystoupil (a karta měla klid pod sebou).
  const first = h && note ? Math.min(...api.marks.filter(m => m.n || m.kind === 'ghost').map(m => h.toXY(m.from, m.top)?.x ?? Infinity)) : Infinity;
  const veil = Number.isFinite(first) ? Math.max(0, first - (ghost ? 190 : 46)) : 0;

  return (
    <>
    <div className="pointer-events-none absolute inset-0 z-[5] overflow-hidden" aria-hidden>
      <AnimatePresence>
        {veil > 0 && <motion.div key="veil" className="ink-veil" style={{ width: veil + 70 }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.5 }} />}
      </AnimatePresence>
    </div>
    <div ref={box} className="mentor-ink pointer-events-none absolute inset-0 z-[11] overflow-hidden">
      <svg className="absolute inset-0 h-full w-full" aria-hidden>{drawn}</svg>
      {tip && (
        <motion.div className="absolute left-0 top-0" initial={false} animate={{ x: tip.x, y: tip.y }} transition={still ? { duration: 0 } : { type: 'spring', stiffness: 130, damping: 20, mass: 0.8 }}>
          <svg width="22" height="24" viewBox="0 0 22 24" className="block"><path d="M2 1.5l4.6 19 4-6.8 7.9-.9z" fill="var(--ink)" stroke="var(--ink-edge)" strokeWidth="1.6" strokeLinejoin="round" /></svg>
          {(bubble || !steps || at <= steps) && <div className="ink-name">{bubble ?? 'Astra'}</div>}
        </motion.div>
      )}
      <AnimatePresence>
        {note && W > 0 && <NoteCard key={note.id} n={note} api={api} compact={compact} H={H} left={compact ? 0 : left} inset={compact ? 0 : top} />}
      </AnimatePresence>
      <AnimatePresence>
        {api.why && !note && (
          <motion.div key={api.why} className="ink-why" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} role="status">Zastavila jsem to: {api.why}</motion.div>
        )}
      </AnimatePresence>
    </div>
    </>
  );
}

/** Podpis mentora: kroužek a zaškrtnutí jedním tahem. */
export function MentorMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden className="shrink-0">
      <path d="M22.5 5.2C15.5 1.8 6 5 3.9 12.6 1.7 20.8 8 28.6 16.2 28.4c8-.2 13.4-7 12.2-14.2C27.6 9.4 24.3 6 20 4.7" stroke="var(--ink)" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M10 16.800l4.3 4.500c2-5.2 4.7-8.8 8.7-12" stroke="var(--ink)" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function NoteCard({ n, api, compact, H: full, left, inset }: { n: Note; api: MentorApi; compact: boolean; H: number; left: number; inset: number }) {
  const H = full - inset;
  const [draft, setDraft] = useState('');
  const [open, setOpen] = useState<boolean | null>(null);
  // Když pustíš replay dál, karta se sama složí na jeden řádek, ať nepřekáží.
  const moved = api.replay.idx - n.idx >= 2;
  const short = H < 580;
  const min = !(open ?? !(moved || compact));
  const send = (t = draft) => { if (!t.trim()) return; api.replyNote(n.id, t.trim()); setDraft(''); };
  return (
    <motion.section aria-label={n.title} className={`note ${compact ? 'note-compact' : ''} pointer-events-auto`} style={{ width: compact ? undefined : CARD_W, left: compact ? undefined : left + 12, top: compact ? undefined : inset + (short ? 44 : 96), maxHeight: compact ? H * 0.62 : short ? H - 130 : H - 176 }}
      initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -10 }} transition={{ type: 'spring', stiffness: 260, damping: 28 }}
      onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
      <header>
        <button className="note-title" aria-expanded={!min} onClick={() => setOpen(min)}>
          <h3>{n.title}</h3><ChevronDown className={`size-4 shrink-0 transition-transform ${min ? '' : 'rotate-180'}`} />
        </button>
        {!!api.marks.length && <button className="note-icon" title="Přehrát znovu" aria-label="Přehrát vysvětlení znovu" onClick={() => api.replayStory()}><RotateCcw className="size-[15px]" /></button>}
        <button className="note-icon" title="Zavřít" aria-label="Zavřít" onClick={() => api.closeNote(n.id)}><X className="size-4" /></button>
      </header>
      {!min && (
        <div className="note-body">
          {(compact || !short) && <p>{n.lead}</p>}
          {n.steps && (
            <ol onMouseLeave={() => api.setFocus(null)}>
              {n.steps.map(s => (
                <li key={s.label} className={s.ok ? 'ok' : 'miss'} onMouseEnter={() => api.setFocus(s.n ?? null)}>
                  <span className="tick">{s.ok ? <svg viewBox="0 0 14 14"><path d="M2 7.500l3.3 3.500C6.7 7.3 8.8 4.5 12 2.5" /></svg> : null}</span>
                  <span>{s.label}</span><time>{s.ok ? s.at : 'chybí'}</time>
                </li>
              ))}
            </ol>
          )}
          {n.ladder && <Ladder {...n.ladder} />}
        </div>
      )}
      {(n.question || n.reply) && (!min || !moved) && (
        <footer>
          {n.question && <p className="note-q">{n.question}</p>}
          {n.reply && <p className="note-me">{n.reply}</p>}
          {n.reply && !n.answer && <p className="note-wait" aria-label="Astra zapisuje"><i /><i /><i /></p>}
          {n.answer && <p className="note-answer">{n.answer}</p>}
          {n.question && !n.reply && (<>
            {n.quick && <div className="note-quick">{n.quick.map(q => <button key={q} onClick={() => send(q)}>{q}</button>)}</div>}
            <div className="note-input">
              <textarea id={`odpoved-${n.id}`} aria-label="Tvoje odpověď" value={draft} onChange={e => setDraft(e.target.value)} rows={1} placeholder="Nebo mi to vysvětli po svém"
                onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
              <button onClick={() => send()} disabled={!draft.trim()} aria-label="Odeslat"><ArrowUp className="size-4" /></button>
            </div>
          </>)}
        </footer>
      )}
    </motion.section>
  );
}

/** Pravítko obchodu: SL, vstup, nejbližší úroveň a TP ve skutečných poměrech. */
function Ladder({ entry, sl, tp, near }: NonNullable<Note['ladder']>) {
  const risk = Math.abs(entry - sl) || 1, dir = entry > sl ? 1 : -1;
  const R = (p: number) => ((p - entry) * dir) / risk;
  const max = Math.max(R(tp ?? entry), near ? R(near[1]) : 0, 0.5);
  const pos = (r: number) => ((r + 1) / (max + 1)) * 100;
  const r1 = (r: number) => `${r.toFixed(1).replace('.', ',')} R`;
  const nr = near ? R(near[1]) : null, tr = tp === null ? null : R(tp);
  return (
    <div className="ladder" role="img" aria-label={`SL ${fmtPrice(sl)}, vstup ${fmtPrice(entry)}${near ? `, ${near[0]} ${fmtPrice(near[1])}` : ''}${tp !== null ? `, TP ${fmtPrice(tp)}` : ''}`}>
      <div className="ladder-top"><span style={{ left: 0 }}>SL</span><span style={{ left: `${pos(0)}%` }} className="mid">vstup</span>{tr !== null && <span style={{ right: `${100 - pos(tr)}%` }}>TP {r1(tr)}</span>}</div>
      <div className="ladder-bar">
        <b className="loss" style={{ left: 0, width: `${pos(0)}%` }} />
        {tr !== null && <b className="gain" style={{ left: `${pos(0)}%`, width: `${pos(tr) - pos(0)}%` }} />}
        <u style={{ left: `${pos(0)}%` }} />
        {nr !== null && <em style={{ left: `${pos(nr)}%` }} />}
      </div>
      {near && nr !== null && <div className="ladder-near"><span style={pos(nr) > 60 ? { right: `${100 - pos(nr)}%`, transform: 'translateX(min(40px, 50%))' } : { left: `${pos(nr)}%`, transform: 'translateX(-50%)' }}>{near[0]} {r1(nr)}</span></div>}
    </div>
  );
}
