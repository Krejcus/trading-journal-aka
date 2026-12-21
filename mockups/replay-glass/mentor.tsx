/**
 * Náhled „Astra 2“: mentor, který sedí vedle tebe u replaye.
 * Vidí graf, kresby, kurzor i obchody, sám se ozve ve chvílích, na kterých záleží, a v grafu ukazuje
 * (kurzor, zvýraznění svíček a zón, přepnutí rámce, přiblížení). Odpovědi jsou v náhledu předpřipravené
 * nad skutečnými daty dne a vidí jen svíčky do kurzoru replaye. V hotové verzi je skládá model.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Brain, Crosshair, Eye, EyeOff, Mic, PauseCircle, Send, Sparkles, X } from 'lucide-react';
import type { DrawingEngine, Drawing } from '@getcandlekit/charts';
import { GlassButton } from '../../components/liquid-glass/glass-button';
import { Switch } from '../../components/liquid-glass/controls/Switch';
import { toast } from '../../components/liquid-glass/glass-toast';
import { clock, fmtPrice, minuteOfDay, type Bar, type Day } from './data';
import type { Replay, Trade } from './engine';
import type { ChartHandle, Hover } from './Chart';

// ── Co Astra „vidí“ v datech (jen do kurzoru) ──────────────────────────────
type Zone = { a: number; b: number; c: number; top: number; bottom: number; bull: boolean };
type Leg = {
  side: 'long' | 'short'; level: number; levelName: string;
  sweep?: { idx: number; time: number }; extreme?: { idx: number; time: number; price: number; depth: number };
  back?: { idx: number; time: number }; mss?: { idx: number; time: number; level: number }; fvg?: Zone;
};
type Know = { asia: { hi: number; lo: number }; pdh: number; pdl: number; london?: { hi: number; lo: number }; L: Leg; N?: Leg };

const inDay = (day: Day, i: number) => i >= day.dayStart;
const mod = (b: Bar) => minuteOfDay(b.time);

function rangeOf(day: Day, cut: number, from: number, to: number) {
  let hi = -Infinity, lo = Infinity;
  for (let i = day.dayStart; i <= cut && i < day.bars.length; i++) {
    const m = mod(day.bars[i]);
    if (m >= from && m < to) { hi = Math.max(hi, day.bars[i].high); lo = Math.min(lo, day.bars[i].low); }
  }
  return Number.isFinite(hi) ? { hi, lo } : undefined;
}

/** 5m svíčky jen z uzavřených pětiminutovek do kurzoru. */
function fiveMin(day: Day, from: number, cut: number) {
  const out: Bar[] = [];
  for (let i = from; i <= cut; i++) {
    const b = day.bars[i];
    const t = Math.floor(b.time / 300) * 300;
    const last = out[out.length - 1];
    if (last && last.time === t) { last.high = Math.max(last.high, b.high); last.low = Math.min(last.low, b.low); last.close = b.close; }
    else out.push({ ...b, time: t });
  }
  const lastBar = day.bars[cut];
  if (out.length && Math.floor(lastBar.time / 300) * 300 === out[out.length - 1].time && (lastBar.time + 60) % 300 !== 0) out.pop();
  return out;
}

function leg(day: Day, cut: number, side: 'long' | 'short', level: number, levelName: string, startMin: number, endMin: number): Leg {
  const L: Leg = { side, level, levelName };
  const bars = day.bars;
  const long = side === 'long';
  let s = -1;
  for (let i = day.dayStart; i <= cut; i++) {
    const m = mod(bars[i]);
    if (m < startMin || m >= endMin) continue;
    if (long ? bars[i].low < level : bars[i].high > level) { s = i; break; }
  }
  if (s < 0) return L;
  L.sweep = { idx: s, time: bars[s].time };
  let e = s;
  let b = -1;
  for (let i = s; i <= cut; i++) {
    if (long ? bars[i].low < bars[e].low : bars[i].high > bars[e].high) e = i;
    if (i > s && (long ? bars[i].close > level : bars[i].close < level)) { b = i; break; }
  }
  const ext = long ? bars[e].low : bars[e].high;
  L.extreme = { idx: e, time: bars[e].time, price: ext, depth: Math.abs(level - ext) };
  if (b < 0) return L;
  L.back = { idx: b, time: bars[b].time };
  // Změna struktury na 1m: close přes poslední swing před extrémem.
  const w = bars.slice(Math.max(day.dayStart, e - 8), e);
  const swing = long ? Math.max(...w.map(x => x.high)) : Math.min(...w.map(x => x.low));
  for (let i = e + 1; i <= cut; i++) if (long ? bars[i].close > swing : bars[i].close < swing) { L.mss = { idx: i, time: bars[i].time, level: swing }; break; }
  // FVG na 5m vzniklá po deviaci.
  const f = fiveMin(day, Math.max(day.dayStart, s - 10), cut);
  for (let i = 2; i < f.length; i++) {
    const A = f[i - 2], B = f[i - 1], C = f[i];
    if (B.time < bars[s].time - 300) continue;
    if (long && C.low - A.high >= 1.5) { L.fvg = { a: A.time, b: B.time, c: C.time, top: C.low, bottom: A.high, bull: true }; break; }
    if (!long && A.low - C.high >= 1.5) { L.fvg = { a: A.time, b: B.time, c: C.time, top: A.low, bottom: C.high, bull: false }; break; }
  }
  return L;
}

export function know(day: Day, cut: number): Know {
  const asia = rangeOf(day, cut, 60, 9 * 60) ?? { hi: NaN, lo: NaN };
  let pdh = -Infinity, pdl = Infinity;
  for (let i = 0; i < day.dayStart; i++) { pdh = Math.max(pdh, day.bars[i].high); pdl = Math.min(pdl, day.bars[i].low); }
  const london = mod(day.bars[cut]) >= 15 * 60 + 30 && inDay(day, cut) ? rangeOf(day, cut, 9 * 60, 15 * 60 + 30) : undefined;
  return {
    asia, pdh, pdl, london,
    L: leg(day, cut, 'long', asia.lo, 'Asie low', 9 * 60, 11 * 60),
    N: london ? leg(day, cut, 'short', london.hi, 'high Londýna', 15 * 60 + 30, 17 * 60) : undefined,
  };
}

// ── Typy chatu a značek ─────────────────────────────────────────────────────
export type Mark = { id: string; kind: 'zone' | 'candle' | 'line' | 'path'; from: number; to: number; top: number; bottom: number; label?: string; pts?: { time: number; price: number; label?: string }[] };
/** Bublina přímo v grafu u vstupu nebo u levelu. Filip do ní může odpovědět. */
export type Note = { id: string; time: number; price: number; tag: string; body: ReactNode; question?: ReactNode; topic: string; reply?: string; answer?: ReactNode };
type Chip = { label: string; q: string };
type Msg = { id: string; who: 'astra' | 'me'; text: ReactNode; at: number; chips?: Chip[]; tag?: string; attach?: string; card?: { plan: boolean; good: string; next: string; r: number } };
type MemItem = { text: string; src: string; fresh?: boolean };

const MEMORY: { title: string; items: MemItem[] }[] = [
  { title: 'Tvůj setup', items: [
    { text: 'Deviace za extrémem předchozí session, návrat do FVG 5m/15m, spouštěč změna struktury na 1m.', src: 'od tebe 15. 12.' },
    { text: 'Okna: Londýn 9–11 a NY 15:30–17 (Praha). Mimo okna neobchoduješ.', src: 'od tebe 15. 12.' },
  ] },
  { title: 'Co ti jde', items: [
    { text: 'Londýn: +1,14 R na obchod ze 176 obchodů a drží se v čase.', src: 'backtest, 324 obchodů' },
  ] },
  { title: 'Na co si dát pozor', items: [
    { text: 'NY jen +0,23 R a zhoršuje se. Mezi 15 a 16 h win rate 33 %.', src: 'backtest, 324 obchodů' },
    { text: 'Nejdelší série 15 ztrát, max. drawdown 15,9 R. Série 7 ztrát je u tebe normální.', src: 'backtest + simulace' },
    { text: 'Revenge trading: hlídám vstupy do 3 minut po ztrátě.', src: 'tvoje přání 15. 12.' },
  ] },
  { title: 'Na čem teď pracujeme', items: [
    { text: 'Vstup až po návratu nad level a do FVG. Ne na první svíčce deviace.', src: 'návrh Astry' },
  ] },
];

const uid = () => Math.random().toString(36).slice(2, 9);
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const pts = (n: number) => { const v = Math.round(n * 4) / 4; const t = v.toFixed(v % 1 ? 2 : 0).replace('.', ','); return `${t} ${v % 1 ? 'bodu' : v === 1 ? 'bod' : v < 5 ? 'body' : 'bodů'}`; };

// ── Hlavní hook: mozek náhledu ─────────────────────────────────────────────
export function useMentor({ replay, day, drawEngine, chart, tf, setTf, setPlaying, hoverRef, light }: {
  replay: Replay; day: Day; drawEngine: DrawingEngine; chart: React.RefObject<ChartHandle | null>;
  tf: string; setTf: (t: string) => void; setPlaying: (p: boolean) => void; hoverRef: React.RefObject<Hover>; light: boolean;
}) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [cursor, setCursor] = useState<{ time: number; price: number; say?: string; key: string } | null>(null);
  const [thinking, setThinking] = useState(false);
  const [memory, setMemory] = useState(MEMORY);
  const [memOpen, setMemOpen] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const [mayPause, setMayPause] = useState(true);
  const [unread, setUnread] = useState(0);
  const flags = useRef(new Set<string>());
  const seen = useRef(new Set<string>());
  const watches = useRef<{ id: string; kind: 'box' | 'trend'; d: Drawing; label: string; armed?: boolean }[]>([]);
  const pendingTeach = useRef<string | null>(null);
  const tfRef = useRef(tf); tfRef.current = tf;
  const mayPauseRef = useRef(mayPause); mayPauseRef.current = mayPause;
  const lastLoss = useRef(-Infinity);

  const cut = () => replay.idx;
  const K = () => know(day, cut());

  const push = useCallback((m: Omit<Msg, 'id' | 'at'>) => {
    setMsgs(list => [...list, { ...m, id: uid(), at: replay.time }]);
    if (m.who === 'astra') setUnread(n => n + 1);
  }, [replay]);

  /** Astra „mluví“: chvilku přemýšlí, pak zpráva. */
  const say = useCallback((m: Omit<Msg, 'id' | 'at' | 'who'>, delay = 700) => {
    const at = replay.time;
    setThinking(true);
    setTimeout(() => {
      setThinking(false);
      setMsgs(list => [...list, { ...m, who: 'astra', id: uid(), at }]);
      setUnread(n => n + 1);
    }, delay);
  }, [replay]);

  /** Ukázat v grafu: rámec, přiblížení, značky a kurzor. */
  const hold = useRef(0); // vysvětlení vstupu má v grafu přednost před dalšími značkami
  const show = useCallback((o: { tf?: string; from: number; to: number; marks: Mark[]; point?: { time: number; price: number }; bubble?: string; force?: boolean }) => {
    if (!o.force && Date.now() < hold.current) return;
    const go = () => {
      if (!o.force && Date.now() < hold.current) return;
      chart.current?.zoom(o.from, o.to);
      setMarks(o.marks);
      if (o.point) setCursor({ ...o.point, say: o.bubble, key: uid() });
    };
    if (o.tf && o.tf !== tfRef.current) { setTf(o.tf); setTimeout(go, 220); } else go();
  }, [chart, setTf]);

  const pause = (why: string) => { if (mayPauseRef.current) { setPlaying(false); toast(`Astra pozastavila replay`, { description: why }); } };

  // ── Předpřipravené „dovednosti“ ──────────────────────────────────────────
  const showSweep = useCallback((leg?: Leg, bubble?: string) => {
    if (!leg?.sweep || !leg.extreme) return false;
    const e = leg.extreme;
    show({
      tf: '1', from: leg.sweep.time - 25 * 60, to: (leg.back?.time ?? e.time) + 12 * 60,
      marks: [
        { id: 'lvl', kind: 'line', from: leg.sweep.time - 40 * 60, to: (leg.back?.time ?? e.time) + 20 * 60, top: leg.level, bottom: leg.level, label: leg.levelName },
        { id: 'sw', kind: 'candle', from: e.time, to: e.time, top: day.bars[e.idx].high, bottom: day.bars[e.idx].low, label: `deviace ${pts(e.depth)}` },
      ],
      point: { time: e.time, price: e.price }, bubble,
    });
    return true;
  }, [show, day]);

  const showFvg = useCallback((leg?: Leg, bubble?: string) => {
    const z = leg?.fvg;
    if (!z) return false;
    show({
      tf: '5', from: z.a - 60 * 60, to: z.c + 45 * 60,
      marks: [
        { id: 'fvg', kind: 'zone', from: z.b, to: z.c + 40 * 60, top: z.top, bottom: z.bottom, label: `FVG 5m ${fmtPrice(z.bottom)}–${fmtPrice(z.top)}` },
        { id: 'c1', kind: 'candle', from: z.a, to: z.c, top: Math.max(z.top, z.bottom) + 0.01, bottom: Math.min(z.top, z.bottom) - 0.01 },
      ],
      point: { time: z.b, price: (z.top + z.bottom) / 2 }, bubble,
    });
    return true;
  }, [show]);

  const activeLeg = (k: Know) => (k.N?.sweep ? k.N : k.L);

  const checklist = useCallback((k: Know) => {
    const leg = activeLeg(k);
    const m = mod(day.bars[cut()]);
    const inWin = (m >= 540 && m < 660) || (m >= 930 && m < 1020);
    // Návrat do FVG = kterákoli svíčka po uzavření FVG na ni sáhla (ne jen „cena je ve FVG právě teď“).
    let inFvg = false;
    if (leg.fvg) {
      const hi = Math.max(leg.fvg.top, leg.fvg.bottom), lo = Math.min(leg.fvg.top, leg.fvg.bottom);
      for (let i = cut(); i >= day.dayStart && day.bars[i].time >= leg.fvg.c + 300; i--) {
        const bar = day.bars[i];
        if (bar.low <= hi + 1 && bar.high >= lo - 1) { inFvg = true; break; }
      }
    }
    const rows: [boolean, string][] = [
      [inWin, inWin ? 'Jsi v obchodním okně.' : 'Jsi mimo okno Londýn/NY.'],
      [!!leg.sweep, leg.sweep ? `Deviace ${leg.levelName} v ${clock(leg.sweep.time)}.` : `Deviace ${leg.levelName} zatím nebyla.`],
      [!!leg.back, leg.back ? `Návrat zpět přes level v ${clock(leg.back.time)}.` : 'Cena se ještě nevrátila zpět přes level.'],
      [!!leg.fvg, leg.fvg ? `5m FVG ${fmtPrice(leg.fvg.bottom)}–${fmtPrice(leg.fvg.top)}.` : 'FVG po deviaci zatím nevznikla.'],
      [inFvg, inFvg ? 'Cena se do FVG vrátila.' : 'Cena se do FVG ještě nevrátila.'],
      [!!leg.mss, leg.mss ? `Změna struktury na 1m v ${clock(leg.mss.time)}.` : 'Změna struktury na 1m zatím chybí.'],
    ];
    return { rows, ok: rows.every(r => r[0]), leg };
  }, [day, replay]);

  const checklistText = (rows: [boolean, string][]) => (
    <ul className="mt-1.5 space-y-1">{rows.map(([ok, t]) => <li key={t} className="flex gap-2"><span className={ok ? 'text-emerald-400' : 'text-rose-400'}>{ok ? '✓' : '✗'}</span><span>{t}</span></li>)}</ul>
  );

  /** Pojmenované úrovně do kurzoru (tvoje názvy: dHigh/dLow = dnešní extrémy). */
  const levelsOf = (k: Know) => {
    let dh = -Infinity, dl = Infinity;
    for (let i = day.dayStart; i <= cut(); i++) { dh = Math.max(dh, day.bars[i].high); dl = Math.min(dl, day.bars[i].low); }
    const raw: [string, number][] = [['Asie high', k.asia.hi], ['Asie low', k.asia.lo], ['PDH', k.pdh], ['PDL', k.pdl]];
    if (k.london) raw.push(['high Londýna', k.london.hi], ['low Londýna', k.london.lo]);
    raw.push(['dHigh', dh], ['dLow', dl]);
    const out: [string, number][] = [];
    for (const r of raw) if (Number.isFinite(r[1]) && !out.some(o => Math.abs(o[1] - r[1]) < 1)) out.push(r);
    return out;
  };

  /** Bublina u vstupu: proč je obchod (ne)validní, co se mi nezdá a otázka. Vizuálně kroky v grafu. */
  const pendSeen = useRef(new Map<number, 'long' | 'short'>());
  const explainEntry = (o: { side: 'long' | 'short'; type: string; entry: number; sl: number; tp: number | null }) => {
    const k = K();
    const c = checklist(k);
    const leg = c.leg;
    const long = o.side === 'long';
    const dirOk = leg.side === o.side;
    const typ = o.type === 'limit' ? 'limit' : o.type === 'stop' ? 'stop příkaz' : 'vstup za market';
    const now = day.bars[cut()].time;
    const lv = levelsOf(k);
    const ctx = leg.sweep && leg.extreme && dirOk
      ? <>Vidím, že jsi dal {typ} {o.side} poté, co se odrážíme z první deviace <b>{leg.levelName}</b> ({pts(leg.extreme.depth)} {long ? 'pod' : 'nad'} levelem).</>
      : leg.sweep ? <>Dáváš {typ} {o.side}, ale deviace {leg.levelName} ukazuje spíš na {leg.side}. Jdeš proti ní.</>
      : <>Dáváš {typ} {o.side}, ale deviace {leg.levelName} ještě nebyla.</>;
    const struct = leg.mss && dirOk
      ? <> Změnili jsme strukturu (close přes {fmtPrice(leg.mss.level)} v {clock(leg.mss.time)}), takže je to <b className="text-emerald-400">validní obchod</b>.</>
      : leg.back && dirOk ? <> Cena je zpět přes level, ale změna struktury na 1m ještě chybí. Zatím je to <b className="text-amber-400">předčasné</b>.</>
      : <> Podle tvého setupu to <b className="text-rose-400">validní obchod není</b>.</>;
    const nm = mod(day.bars[cut()]);
    const outWin = !((nm >= 540 && nm < 660) || (nm >= 930 && nm < 1020));
    const slBad = leg.extreme && dirOk && (long ? o.sl >= leg.extreme.price : o.sl <= leg.extreme.price);
    const ahead = lv.filter(([, v]) => (long ? v > o.entry + 2 : v < o.entry - 2)).sort((a, b) => (long ? a[1] - b[1] : b[1] - a[1]));
    const nearest = ahead[0];
    const tpName = o.tp !== null ? lv.find(([, v]) => Math.abs(v - o.tp!) <= 3) : undefined;
    const tpLabel = o.tp === null ? '' : tpName ? tpName[0] : fmtPrice(o.tp);
    let question: ReactNode | undefined, topic = 'entry', tpOk: ReactNode = null;
    if (o.tp === null) { question = <>Nemáš TP. Kde bys bral zisk a proč?</>; topic = 'tp-none'; }
    else if (nearest && (long ? o.tp > nearest[1] + 3 : o.tp < nearest[1] - 3)) { question = <>Jenom proč dáváš TP na <b>{tpLabel}</b> a ne jen na nejbližší úroveň <b>{nearest[0]}</b> ({fmtPrice(nearest[1])})?</>; topic = 'tp-far'; }
    else if (nearest && Math.abs(o.tp - nearest[1]) <= 3) tpOk = <> TP na {nearest[0]}, nejbližší likvidita. Sedí.</>;
    else if (nearest) { question = <>TP máš ještě před nejbližší úrovní {nearest[0]} ({fmtPrice(nearest[1])}). Bereš jistotu dřív, nebo tam vidíš odpor?</>; topic = 'tp-early'; }
    else { question = <>{long ? 'Nad' : 'Pod'} tebou nemám žádný level. Na co tvůj TP míří?</>; topic = 'tp-open'; }
    if (!question && slBad) { question = <>SL máš před extrémem deviace ({fmtPrice(leg.extreme!.price)}). Proč ne za něj?</>; topic = 'sl'; }
    const marks: Mark[] = [];
    const candle = (t: number, label: string, id: string) => { const b = day.bars.find(x => x.time === t)!; marks.push({ id, kind: 'candle', from: t, to: t, top: b.high, bottom: b.low, label }); };
    if (dirOk && leg.extreme) candle(leg.extreme.time, '1 deviace', 'e1');
    if (dirOk && leg.back) candle(leg.back.time, '2 návrat', 'e2');
    if (dirOk && leg.mss) candle(leg.mss.time, '3 změna struktury', 'e3');
    if (o.tp !== null) marks.push({ id: 'tp', kind: 'line', from: now - 40 * 60, to: now + 50 * 60, top: o.tp, bottom: o.tp, label: `TP · ${tpLabel}` });
    if (nearest && topic.startsWith('tp')) marks.push({ id: 'near', kind: 'line', from: now - 40 * 60, to: now + 50 * 60, top: nearest[1], bottom: nearest[1], label: `nejbližší · ${nearest[0]}` });
    hold.current = Date.now() + 10000;
    show({ force: true, tf: '1', from: Math.min(now - 30 * 60, (dirOk && leg.extreme ? leg.extreme.time : now) - 15 * 60), to: now + 25 * 60, marks, point: { time: now, price: o.entry } });
    setNotes(list => [...list.filter(x => x.topic === 'done'), {
      id: uid(), time: now, price: o.entry, tag: o.type === 'limit' ? 'Tvůj limit' : 'Tvůj vstup', topic,
      body: <>{ctx}{struct}{outWin ? <> Jen pozor, jsi <b className="text-amber-400">mimo svoje okno</b> (Londýn 9–11, NY 15:30–17).</> : null}{slBad && topic !== 'sl' ? <> SL je ale před extrémem deviace, může tě vyhodit knot.</> : null}{tpOk}</>, question,
    }]);
    push({ who: 'astra', tag: o.type === 'limit' ? 'Tvůj limit' : 'Vstup', text: <>{ctx}{struct}{question ? <> {question}</> : tpOk}</> });
    if (question) pause('Otázka k tvému vstupu');
  };

  const replyNote = useCallback((id: string, text: string) => {
    if (!text.trim()) return;
    const n = notes.find(x => x.id === id);
    setNotes(list => list.map(x => (x.id === id ? { ...x, reply: text } : x)));
    push({ who: 'me', text });
    const lesson: Record<string, string> = {
      'tp-far': 'TP za nejbližší úroveň', 'tp-early': 'TP před nejbližší úrovní', 'tp-none': 'Vstup bez TP', 'tp-open': 'TP bez levelu', sl: 'SL před extrémem deviace', scenario: 'Vstup u levelu', entry: 'Vstup',
    };
    const what = lesson[n?.topic ?? 'entry'] ?? 'Vstup';
    setMemory(mem => {
      const title = 'Struktura trhu (učím se od tebe)';
      const item = { text: `${what}: „${text.trim()}“`, src: `replay 12. 11. · ${clock(n?.time ?? replay.time)}`, fresh: true };
      return mem.some(s => s.title === title) ? mem.map(s => (s.title === title ? { ...s, items: [...s.items, item] } : s)) : [...mem, { title, items: [item] }];
    });
    setTimeout(() => {
      const vs = n?.topic === 'tp-far' ? 'TP na nejbližší úrovni' : n?.topic === 'scenario' ? 'vstup podle šipky' : n?.topic === 'sl' ? 'SL za extrémem' : 'tvoje základní pravidlo';
      const answer = <>Rozumím. Zapisuju si to jako tvoje pravidlo pro <b>{what.toLowerCase()}</b> a připínám k tomuhle místu v grafu. Příště ho v podobné situaci použiju sama. Po pár takových obchodech ti ukážu, jestli ti vychází líp než {vs}.</>;
      setNotes(list => list.map(x => (x.id === id ? { ...x, answer } : x)));
      push({ who: 'astra', tag: 'Uloženo do paměti', text: answer });
    }, 900);
  }, [notes, push, replay]);
  const closeNote = (id: string) => (hold.current = 0, setNotes(list => list.filter(x => x.id !== id)));

  // ── Otázky v chatu ───────────────────────────────────────────────────────
  const answer = useCallback((q: string, attach?: Bar) => {
    const w = norm(q);
    const k = K();
    const leg = activeLeg(k);
    if (pendingTeach.current && !/^(ano|ne)\b/.test(w)) {
      const what = pendingTeach.current;
      pendingTeach.current = null;
      setMemory(mem => mem.map(s => s.title === 'Na čem teď pracujeme' ? s : s.title === 'Tvůj setup' ? { ...s, items: [...s.items, { text: `${what}: „${q}“`, src: 'dnes, replay 12. 11.', fresh: true }] } : s));
      say({ text: <>Rozumím, zapamatovala jsem si to. Až to příště nakreslíš, budu vědět proč a připomenu ti, co z toho obvykle bývá.</>, tag: 'Uloženo do paměti' });
      return;
    }
    if (attach) {
      const b = attach;
      const facts: string[] = [];
      if (leg.extreme && b.time === leg.extreme.time) facts.push(`Tohle je extrém deviace. Sebrala ${leg.levelName} o ${pts(leg.extreme.depth)}.`);
      if (leg.sweep && b.time === leg.sweep.time && b.time !== leg.extreme?.time) facts.push(`Tahle svíčka jako první prorazila ${leg.levelName}.`);
      if (leg.back && b.time === leg.back.time) facts.push(`Tady se cena closem vrátila zpět přes ${leg.levelName}. Deviace je potvrzená.`);
      if (leg.mss && b.time === leg.mss.time) facts.push(`Close přes swing ${fmtPrice(leg.mss.level)} = tvoje změna struktury na 1m. Spouštěč.`);
      const body = Math.abs(b.close - b.open), range = b.high - b.low || 0.25;
      const wick = b.close >= b.open ? b.open - b.low : b.close - b.low;
      const top = b.close >= b.open ? b.high - b.close : b.high - b.open;
      if (!facts.length) {
        facts.push(`Svíčka ${clock(b.time)}: tělo ${Math.round((body / range) * 100)} % rozsahu, ${wick > top ? 'delší spodní knot (odmítnutí dole)' : top > wick ? 'delší horní knot (odmítnutí nahoře)' : 'knoty vyrovnané'}.`);
        const near = [['Asie high', k.asia.hi], ['Asie low', k.asia.lo], ['PDH', k.pdh], ['PDL', k.pdl]].find(([, v]) => Math.abs((v as number) - b.low) < 4 || Math.abs((v as number) - b.high) < 4);
        facts.push(near ? `Sahá na ${near[0]} (${fmtPrice(near[1] as number)}).` : 'Žádný z tvých levelů poblíž není, takže sama o sobě nic neznamená.');
      }
      show({ from: b.time - 20 * 60 * Number(tfRef.current), to: b.time + 12 * 60 * Number(tfRef.current), marks: [{ id: 'c', kind: 'candle', from: b.time, to: b.time, top: b.high, bottom: b.low, label: clock(b.time) }], point: { time: b.time, price: (b.high + b.low) / 2 } });
      say({ text: <>{facts.join(' ')} <span className="opacity-80">Co jsi na ní viděl ty?</span></> });
      return;
    }
    if (/fvg|gap|imbalanc/.test(w)) {
      if (showFvg(leg, 'Tady')) say({ text: <>Přepnula jsem na 5m. FVG vznikla mezi svíčkami {clock(leg.fvg!.a)} a {clock(leg.fvg!.c)}: zóna <b>{fmtPrice(leg.fvg!.bottom)}–{fmtPrice(leg.fvg!.top)}</b>. Prostřední svíčka je ta silná po návratu. Tvůj vstup bývá při dotyku zóny a změně struktury na 1m. Kde bys dal SL?</>, chips: [{ label: 'Kde dát SL?', q: 'Kde dát SL?' }] });
      else say({ text: <>Po deviaci zatím žádná 5m FVG nevznikla. Než vznikne, nemáš podle svého setupu důvod vstupovat. Pustíme replay dál?</> });
      return;
    }
    if (/devia|sweep|likvid|sber|sebral/.test(w)) {
      if (showSweep(leg, 'Deviace')) say({ text: <>Tady cena sebrala <b>{leg.levelName}</b> ({fmtPrice(leg.level)}) o {pts(leg.extreme!.depth)} a {leg.back ? <>v {clock(leg.back.time)} se closem vrátila zpět.</> : <>zatím se nevrátila zpět.</>} Proč je to pro tebe důležité: pod levelem byly stopky a ty chceš jít s cenou, až se vrátí.</>, chips: leg.fvg ? [{ label: 'Ukaž FVG', q: 'Ukaž mi FVG' }] : undefined });
      else say({ text: <>{leg.levelName} ({fmtPrice(leg.level)}) zatím nikdo nesebral. Čekáme. Pokud se to stane v okně, ozvu se sama.</> });
      return;
    }
    if (/\bsl\b|stop/.test(w)) {
      if (!leg.extreme) { say({ text: <>Bez deviace nemám pod čím SL schovat. Tvoje pravidlo je SL za extrém deviace.</> }); return; }
      const sl = leg.side === 'long' ? leg.extreme.price - 2 : leg.extreme.price + 2;
      const dist = Math.abs(replay.price - sl);
      show({ from: leg.extreme.time - 20 * 60, to: day.bars[cut()].time + 10 * 60, tf: '1', marks: [{ id: 'sl', kind: 'line', from: leg.extreme.time, to: day.bars[cut()].time + 20 * 60, top: sl, bottom: sl, label: `SL ${fmtPrice(sl)}` }], point: { time: leg.extreme.time, price: sl } });
      say({ text: <>Za extrém deviace, 2 body pod knotem: <b>{fmtPrice(sl)}</b>. Od aktuální ceny je to {pts(dist)}. {dist > 30 ? 'To je víc než tvých obvyklých 20 bodů, zvaž menší pozici nebo počkej na lepší cenu ve FVG.' : 'To sedí do tvého obvyklého rizika.'}</> });
      return;
    }
    if (/vstup|vstoupit|beru|brat|\blong\b|\bshort\b|koupit|prodat|mam jit/.test(w)) {
      const c = checklist(k);
      say({ text: <>{c.ok ? 'Projela jsem tvůj checklist, všechno je splněné:' : `Projela jsem tvůj checklist. Chybí ${c.rows.filter(r => !r[0]).length} z ${c.rows.length}:`}{checklistText(c.rows)}<div className="mt-1.5">{c.ok ? 'Všechno sedí. Rozhodnutí je tvoje. Kde dáš SL?' : 'Podle tvých pravidel bych ještě čekala. Co tě láká vstoupit právě teď?'}</div></> }, 900);
      return;
    }
    if (/asi|level|range/.test(w)) {
      const first = day.bars.findIndex((b, i) => i >= day.dayStart && mod(b) >= 60);
      show({ tf: '15', from: day.bars[first].time - 3600, to: day.bars[cut()].time + 1800, marks: [{ id: 'asia', kind: 'zone', from: day.bars[first].time, to: day.bars[first].time + 8 * 3600, top: k.asia.hi, bottom: k.asia.lo, label: `Asie ${fmtPrice(k.asia.lo)}–${fmtPrice(k.asia.hi)}` }], point: { time: day.bars[first].time + 4 * 3600, price: k.asia.hi } });
      say({ text: <>Asie: high <b>{fmtPrice(k.asia.hi)}</b>, low <b>{fmtPrice(k.asia.lo)}</b>, rozsah {pts(k.asia.hi - k.asia.lo)}. V Londýně čekáš, kterou stranu cena sebere jako první.</> });
      return;
    }
    if (/pamet|vis o me|o mne|pamatuj/.test(w)) { setMemOpen(true); say({ text: <>Otevřela jsem, co o tobě vím. Můžeš to upravit nebo smazat.</> }, 400); return; }
    if (/co ted|co vidis|co delam|nevim|kde jsme|shrn/.test(w)) {
      const c = checklist(k);
      say({ text: <>Je {clock(replay.time)}. {c.leg.sweep ? <>{c.leg.levelName} je sebraný.</> : <>{c.leg.levelName} ({fmtPrice(c.leg.level)}) je zatím netknutý.</>} {c.leg.fvg ? 'FVG po deviaci už máme.' : ''} {drawEngine.getDrawings().length ? `V grafu máš ${drawEngine.getDrawings().length} kreseb.` : ''} {c.ok ? 'Setup je kompletní.' : 'Setup ještě není kompletní.'}{checklistText(c.rows)}</> });
      return;
    }
    if (/proc|tady|tahle|tato|tohle/.test(w)) { say({ text: <>Ukaž mi, na co se ptáš: klikni na ikonu zaměřovače vedle pole pro zprávu a pak na svíčku v grafu.</> }, 400); return; }
    say({ text: <>Tohle v náhledu ještě neumím, odpovědi jsou předpřipravené. V hotové verzi na to odpoví model, který vidí totéž co já. Zkus třeba:</>, chips: [{ label: 'Ukaž deviaci', q: 'Ukaž mi deviaci' }, { label: 'Kde je FVG?', q: 'Kde je FVG?' }, { label: 'Mám vstoupit?', q: 'Mám teď vstoupit?' }, { label: 'Co teď vidíš?', q: 'Co teď vidíš?' }] }, 500);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show, showFvg, showSweep, checklist, say, day, drawEngine, replay]);

  const ask = useCallback((q: string, attach?: Bar) => {
    if (!q.trim() && !attach) return;
    push({ who: 'me', text: q || 'Co je tohle za svíčku?', attach: attach ? `svíčka ${clock(attach.time)}` : undefined });
    answer(q || 'proc tahle', attach);
  }, [push, answer]);

  // ── Proaktivita: sleduje replay ─────────────────────────────────────────
  useEffect(() => {
    if (flags.current.has('hello')) return;
    flags.current.add('hello');
    push({ who: 'astra', tag: 'Před replayem', text: <>Ahoj Filipe. Dnes je středa 12. 11., MNQ. Z tvých 324 obchodů víme, že <b>Londýn je tvoje silná session</b> (+1,14 R na obchod) a v NY mezi 15 a 16 h ti to nejde. Na dnešek mám jednu věc: <b>vstup až po návratu nad level a do FVG</b>, ne na první svíčce deviace. Budu potichu a ozvu se, až se začne dít tvůj setup.</>, chips: [{ label: 'Ukaž Asii', q: 'Ukaž mi Asii' }, { label: 'Co o mně víš?', q: 'Co o mně víš?' }] });
  }, [push]);

  useEffect(() => replay.subscribe(() => {
    const i = replay.idx;
    if (seen.current.has('idx:' + i)) return;
    seen.current.add('idx:' + i);
    const k = K();
    // Po skoku dopředu staré události jen potichu odškrtne, nemluví o nich zpětně.
    const once = (key: string, f: () => void, when?: number) => {
      if (flags.current.has(key)) return;
      flags.current.add(key);
      if (when === undefined || replay.time - when <= 3 * 60) f();
    };
    const m = mod(day.bars[i]);
    if (inDay(day, i) && m >= 540) once('lon', () => push({ who: 'astra', tag: 'Londýn otevřel', text: <>Londýn je otevřený. Hlídám {fmtPrice(k.asia.lo)} (Asie low) a {fmtPrice(k.asia.hi)} (Asie high).</> }), day.bars[i].time - (m - 540) * 60);
    for (const leg of [k.L, k.N]) {
      if (!leg) continue;
      const p = leg.side;
      // Blížíme se k levelu: šipkou nakreslím, co musí cena udělat, aby byl vstup podle tebe validní.
      const inWin = leg.side === 'long' ? m >= 540 && m < 660 : m >= 930 && m < 1020;
      const ref = day.bars[i - 1]?.close ?? replay.price;
      const dist = leg.side === 'long' ? ref - leg.level : leg.level - ref;
      if (!leg.sweep && inWin && dist >= 0 && dist <= 30) once('near' + p, () => {
        const t0 = day.bars[i].time, sgn = leg.side === 'long' ? -1 : 1, L0 = leg.level;
        pause('Blížíme se k levelu');
        setMarks([
          { id: 'lvl', kind: 'line', from: t0 - 30 * 60, to: t0 + 30 * 60, top: L0, bottom: L0, label: leg.levelName },
          { id: 'path', kind: 'path', from: t0, to: t0 + 24 * 60, top: L0, bottom: L0, pts: [
            { time: t0, price: replay.price },
            { time: t0 + 5 * 60, price: L0 + sgn * 7, label: `1 sebrat ${leg.levelName}` },
            { time: t0 + 9 * 60, price: L0 - sgn * 3, label: `2 close zpět ${leg.side === 'long' ? 'nad' : 'pod'}` },
            { time: t0 + 15 * 60, price: L0 - sgn * 14, label: '3 FVG + změna struktury' },
            { time: t0 + 24 * 60, price: L0 - sgn * 32, label: `vstup ${leg.side}` },
          ] },
        ]);
        setCursor({ time: t0 + 5 * 60, price: L0 + sgn * 7, key: uid() });
        const body = <>Cena je {pts(dist)} od <b>{leg.levelName}</b> ({fmtPrice(L0)}). Aby byl {leg.side} podle tebe validní, potřebuju vidět: <b>1</b> sebrat level aspoň o pár bodů, <b>2</b> close zpět {leg.side === 'long' ? 'nad' : 'pod'} něj, <b>3</b> 5m FVG a změnu struktury na 1m. Teprve pak vstup. Nakreslila jsem ti to šipkou.</>;
        setNotes(list => [...list.filter(x => x.topic === 'done'), { id: uid(), time: t0, price: L0, tag: 'Blížíme se k levelu', topic: 'scenario', body, question: <>Souhlasíš, nebo bys tady vstupoval jinak?</> }]);
        push({ who: 'astra', tag: 'Blížíme se k levelu', text: body });
      }, day.bars[i].time);
      if (leg.sweep && flags.current.has('near' + p) && !flags.current.has('nearDone' + p)) { flags.current.add('nearDone' + p); setNotes(list => list.filter(x => x.topic !== 'scenario')); }
      if (leg.extreme && leg.sweep) once('sweep' + p, () => {
        pause('Deviace');
        showSweep(leg, 'Deviace');
        say({ tag: 'Ozvala jsem se sama', text: <>Pozor, cena právě sebrala <b>{leg.levelName}</b> o {pts(leg.extreme!.depth)}. Tohle je začátek tvé deviace. Teď <b>nevstupuj</b>, počkej na návrat zpět přes level a FVG. Co čekáš, že se stane dál?</>, chips: [{ label: 'Proč nevstupovat?', q: 'Mám teď vstoupit?' }] }, 300);
      }, leg.sweep.time);
      if (leg.back) once('back' + p, () => say({ text: <>Close zpět přes {leg.levelName} v {clock(leg.back!.time)}. Deviace je potvrzená. Teď hledáme FVG.</> }, 200), leg.back.time);
      if (leg.fvg) once('fvg' + p, () => {
        pause('Vznikla FVG');
        showFvg(leg, 'Tvoje FVG');
        say({ tag: 'Ozvala jsem se sama', text: <>Na 5m vznikla FVG <b>{fmtPrice(leg.fvg!.bottom)}–{fmtPrice(leg.fvg!.top)}</b>. Přesně tohle hledáš. Až se do ní cena vrátí, chci od tebe vidět změnu struktury na 1m. Nakresli si, kde ji čekáš.</>, chips: [{ label: 'Kde dát SL?', q: 'Kde dát SL?' }, { label: 'Mám vstoupit?', q: 'Mám teď vstoupit?' }] }, 300);
      }, leg.fvg.c + 300);
      // Spouštěč hlásí až po FVG, ať jde v pořadí tvého setupu.
      if (leg.mss && leg.fvg) once('mss' + p, () => say({ tag: 'Spouštěč', text: leg.mss!.time < leg.fvg!.c
        ? <>Pozor na pořadí: změna struktury na 1m (close přes {fmtPrice(leg.mss!.level)} v {clock(leg.mss!.time)}) přišla dřív, než se FVG uzavřela. Vstup teď by byl honění ceny. Počkej na návrat do FVG.</>
        : <>Změna struktury na 1m v {clock(leg.mss!.time)}: close přes {fmtPrice(leg.mss!.level)}. Tvůj spouštěč je tady. Rozhodnutí je tvoje.</> }, 900), Math.max(leg.mss.time, leg.fvg.c + 300));
    }
    // Hlídání kreseb, které Filip svěřil.
    const b = day.bars[i];
    watches.current = watches.current.filter(w => {
      const [p0, p1] = w.d.points;
      if (w.kind === 'box') {
        const hi = Math.max(p0.price, p1.price), lo = Math.min(p0.price, p1.price);
        const touch = b.low <= hi && b.high >= lo;
        if (!touch) { w.armed = true; return true; }
        if (w.armed && b.time > Math.min(p0.time as number, p1.time as number)) {
          pause('Dotyk tvého boxu');
          setCursor({ time: b.time, price: (hi + lo) / 2, say: 'Dotyk', key: uid() });
          say({ tag: 'Hlídala jsem', text: <>Cena se dotkla tvého boxu {w.label}. Tvůj plán: počkat na změnu struktury na 1m. Já ji hlídám taky.</> }, 200);
          return false;
        }
      } else {
        const t0 = p0.time as number, t1 = p1.time as number;
        if (t1 === t0 || b.time <= Math.max(t0, t1)) return true;
        const at = p0.price + ((p1.price - p0.price) * (b.time - t0)) / (t1 - t0);
        const prev = day.bars[i - 1];
        const crossUp = prev.close <= at && b.close > at, crossDown = prev.close >= at && b.close < at;
        if (crossUp || crossDown) {
          setCursor({ time: b.time, price: at, say: 'Průraz', key: uid() });
          say({ tag: 'Hlídala jsem', text: <>Close {crossUp ? 'nad' : 'pod'} tvojí trendovkou v {clock(b.time)}. Pokud tím značíš strukturu, tohle je ta změna.</> }, 200);
          return false;
        }
      }
      return true;
    });
  }), [replay, day]); // eslint-disable-line react-hooks/exhaustive-deps

  // Obchody: kontroluje se při každé změně, i když replay stojí (vstup v pauze).
  useEffect(() => replay.subscribe(() => {
    // Obchody: vstup, revenge, uzavření.
    for (const pd of replay.pending) {
      if (flags.current.has('pd' + pd.id)) continue;
      flags.current.add('pd' + pd.id);
      pendSeen.current.set(pd.id, pd.side);
      const d = pd.side === 'long' ? 1 : -1;
      explainEntry({ side: pd.side, type: pd.type, entry: pd.price, sl: pd.price - d * pd.slPts, tp: pd.tpPts ? pd.price + d * pd.tpPts : null });
    }
    const pos = replay.position;
    if (pos && !flags.current.has('pos' + pos.openTime)) {
      flags.current.add('pos' + pos.openTime);
      const revenge = replay.time - lastLoss.current < 3 * 60;
      // Vyplněný limit/stop: příkaz, který jsme už vysvětlili a teď zmizel z čekajících.
      const live = new Set(replay.pending.map(p => p.id));
      const filled = [...pendSeen.current.entries()].find(([id, p]) => !live.has(id) && p === pos.side);
      if (filled) pendSeen.current.delete(filled[0]);
      const fromPending = !!filled;
      if (revenge) say({ tag: 'Revenge?', text: <>Vstoupil jsi necelé 3 minuty po ztrátě. V tvých datech jsou takové vstupy výrazně horší. Je to tvůj setup, nebo chceš ztrátu hned vrátit? Klidně si dej minutu, pozici hlídám.</>, chips: [{ label: 'Je to setup', q: 'Mám teď vstoupit?' }] }, 400);
      else if (fromPending) say({ tag: 'Vyplněno', text: <>Tvůj limit se vyplnil za {fmtPrice(pos.entry)}. Pozici hlídám.</> }, 300);
      else explainEntry({ side: pos.side, type: 'market', entry: pos.entry, sl: pos.sl, tp: pos.tp });
    }
    const n = replay.trades.length;
    if (n && !flags.current.has('tr' + n)) {
      flags.current.add('tr' + n);
      const t = replay.trades[n - 1] as Trade;
      if (t.pnl < 0) lastLoss.current = t.closeTime;
      const c = checklist(know(day, Math.max(day.dayStart, day.bars.findIndex(x => x.time >= t.openTime))));
      say({ tag: 'Po obchodu', text: <>Obchod #{t.id} je uzavřený.</>, card: {
        plan: c.ok && !t.revenge, r: t.r,
        good: t.r > 0 ? (t.mfeR > 1.5 ? `Držel jsi pozici a vzal ${t.r.toFixed(1).replace('.', ',')} R.` : 'Zisk vybraný včas.') : t.maeR < 1 ? 'Ztráta zůstala v plánovaném riziku.' : 'SL jsi neposouval.',
        next: !c.ok ? `Příště počkej na: ${c.rows.find(r => !r[0])?.[1].replace(/\.$/, '').toLowerCase()}.` : t.mfeR >= 2 && t.r < 1 ? `Cena šla ${t.mfeR.toFixed(1).replace('.', ',')} R tvým směrem. Zkus posun SL na BE po 1 R.` : 'Stejně dál. Tohle je tvůj obchod.',
      } }, 500);
    }
  }), [replay, day]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Kresby: Astra ví, co kreslíš ───────────────────────────────────────
  useEffect(() => drawEngine.onChange(() => {
    if (drawEngine.getActiveTool() && drawEngine.getDraft()) return;
    for (const d of drawEngine.getDrawings()) {
      if (seen.current.has('d:' + d.id) || d.id.startsWith('demo')) continue;
      seen.current.add('d:' + d.id);
      setTimeout(() => interpret(d), 450);
    }
  }), [drawEngine]); // eslint-disable-line react-hooks/exhaustive-deps

  const interpret = (d: Drawing) => {
    const k = K();
    const leg = activeLeg(k);
    const [p0, p1] = d.points;
    const levels: [string, number][] = [['Asie high', k.asia.hi], ['Asie low', k.asia.lo], ['PDH', k.pdh], ['PDL', k.pdl], ...(k.london ? [['high Londýna', k.london.hi], ['low Londýna', k.london.lo]] as [string, number][] : [])];
    if (d.tool === 'Rectangle' && p1) {
      const hi = Math.max(p0.price, p1.price), lo = Math.min(p0.price, p1.price);
      const z = leg.fvg;
      const overlap = z ? Math.max(0, Math.min(hi, Math.max(z.top, z.bottom)) - Math.max(lo, Math.min(z.top, z.bottom))) / Math.max(0.25, Math.abs(z.top - z.bottom)) : 0;
      const q = (x: number) => fmtPrice(Math.round(x * 4) / 4);
      const label = `${q(lo)}–${q(hi)}`;
      if (z && overlap > 0.4) {
        say({ tag: 'Vidím tvou kresbu', text: <>Box {label} sedí na 5m FVG po deviaci {leg.levelName}. Čekáš tu návrat a pak změnu struktury na 1m, je to tak? Mám hlídat dotyk a ozvat se?</>, chips: [{ label: 'Ano, hlídej', q: '__watch:' + d.id }, { label: 'Ne, je to něco jiného', q: '__teach:box' }] });
      } else if (leg.extreme && lo <= leg.extreme.price && hi >= leg.extreme.price) {
        say({ tag: 'Vidím tvou kresbu', text: <>Box {label} obepíná extrém deviace ({fmtPrice(leg.extreme.price)}). Značíš si oblast, kde byly stopky? Pod ní bude tvůj SL.</>, chips: [{ label: 'Ano', q: 'Kde dát SL?' }, { label: 'Ne, je to něco jiného', q: '__teach:box' }] });
      } else {
        say({ tag: 'Vidím tvou kresbu', text: <>Box {label}. V mých datech tu není FVG ani tvůj level. Co v něm vidíš?</>, chips: [{ label: 'Order block', q: '__teachas:Order block' }, { label: 'Konsolidace', q: '__teachas:Konsolidace' }, { label: 'Jiné', q: '__teach:box' }] });
      }
      watches.current = watches.current.filter(w => w.id !== d.id);
      pendingBox.current.set(d.id, { d, label });
      return;
    }
    if ((d.tool === 'HorizontalLine' || d.tool === 'HorizontalRay') && p0) {
      const near = levels.filter(([, v]) => Number.isFinite(v)).sort((a, b) => Math.abs(a[1] - p0.price) - Math.abs(b[1] - p0.price))[0];
      const lp = Math.round(p0.price * 4) / 4;
      if (near && Math.abs(near[1] - p0.price) <= 3) say({ tag: 'Vidím tvou kresbu', text: <>Linka {fmtPrice(lp)} je {near[0]} ({fmtPrice(near[1])}). To je tvůj level pro deviaci. Až ji cena sebere a vrátí se, ozvu se.</> });
      else say({ tag: 'Vidím tvou kresbu', text: <>Linka {fmtPrice(lp)}. Nejbližší tvůj level je {near?.[0]} o {pts(Math.abs((near?.[1] ?? 0) - p0.price))} dál. Proč zrovna tady?</>, chips: [{ label: 'Swing high/low', q: '__teachas:Swing' }, { label: 'Kulaté číslo', q: '__teachas:Kulaté číslo' }, { label: 'Jiné', q: '__teach:linka' }] });
      return;
    }
    if (d.tool === 'TrendLine' && p1) {
      const down = (p1.price - p0.price) * ((p1.time as number) - (p0.time as number)) < 0;
      watches.current.push({ id: d.id, kind: 'trend', d, label: '' });
      say({ tag: 'Vidím tvou kresbu', text: <>Trendovka {down ? 'dolů' : 'nahoru'}. Beru to jako strukturu na 1m. Až ji cena prorazí closem {down ? 'nahoru' : 'dolů'}, ozvu se. To bude tvoje změna struktury.</>, chips: [{ label: 'Ne, je to jinak', q: '__teach:trendovka' }] });
      return;
    }
    if (d.tool === 'FibRetracement' && p1) {
      const a = p0.price, b = p1.price;
      const lvl = (f: number) => b - (b - a) * f;
      const z = leg.fvg;
      const mid = lvl(0.5), oteA = lvl(0.62), oteB = lvl(0.79);
      const inside = z && Math.min(oteA, oteB) <= Math.max(z.top, z.bottom) && Math.max(oteA, oteB) >= Math.min(z.top, z.bottom);
      say({ tag: 'Vidím tvou kresbu', text: <>Fib od {fmtPrice(a)} do {fmtPrice(b)}. 50 % je na {fmtPrice(mid)}, OTE 62–79 % je {fmtPrice(Math.min(oteA, oteB))}–{fmtPrice(Math.max(oteA, oteB))}. {inside ? 'A překrývá se s tvojí 5m FVG. To je silné místo pro vstup.' : 'S FVG se nepřekrývá.'}</> });
      return;
    }
    say({ tag: 'Vidím tvou kresbu', text: <>Novou kresbu ({d.tool}) vidím. K čemu ti je?</>, chips: [{ label: 'Vysvětlím', q: '__teach:kresba' }] });
  };
  const pendingBox = useRef(new Map<string, { d: Drawing; label: string }>());

  const chip = useCallback((q: string, label: string) => {
    if (q.startsWith('__watch:')) {
      const id = q.slice(8);
      const pb = pendingBox.current.get(id);
      if (pb) watches.current.push({ id, kind: 'box', d: pb.d, label: pb.label });
      push({ who: 'me', text: label });
      say({ text: <>Hlídám. Pusť replay, ozvu se při prvním dotyku a zastavím ho.</> }, 350);
      return;
    }
    if (q.startsWith('__teachas:')) {
      const what = q.slice(10);
      push({ who: 'me', text: label });
      setMemory(mem => mem.map(s => s.title === 'Tvůj setup' ? { ...s, items: [...s.items, { text: `Takové kresby si značíš jako „${what}“.`, src: 'dnes, replay 12. 11.', fresh: true }] } : s));
      say({ tag: 'Uloženo do paměti', text: <>Rozumím, {what.toLowerCase()}. Zapamatovala jsem si to. Příště to poznám sama a podívám se, jak ti takové místo fungovalo v minulých obchodech.</> }, 450);
      return;
    }
    if (q.startsWith('__teach:')) {
      pendingTeach.current = 'Tvoje ' + q.slice(8);
      push({ who: 'me', text: label });
      say({ text: <>Napiš mi, co to je a proč to kreslíš. Zapamatuju si to.</> }, 350);
      return;
    }
    ask(q);
  }, [ask, push, say]);

  // ── „Kouká se“: když se zastavíš kurzorem na důležité svíčce ────────────
  useEffect(() => {
    let last = 0, since = 0;
    const t = setInterval(() => {
      const h = hoverRef.current;
      if (!h) { last = 0; return; }
      const time = h.bar.time;
      if (time !== last) { last = time; since = Date.now(); return; }
      if (Date.now() - since < 1800 || seen.current.has('hover:' + time)) return;
      const k = K();
      const leg = activeLeg(k);
      const step = Number(tfRef.current) * 60;
      const hit = (x?: number) => x !== undefined && Math.floor(x / step) * step === time;
      let s: string | undefined;
      if (hit(leg.extreme?.time)) s = `Knot deviace: ${leg.levelName} −${pts(leg.extreme!.depth)}`;
      else if (hit(leg.back?.time)) s = 'Návrat přes level';
      else if (hit(leg.mss?.time)) s = 'Změna struktury 1m';
      else if (leg.fvg && Number(tfRef.current) === 5 && time === leg.fvg.b) s = 'Svíčka, která udělala FVG';
      if (!s) return;
      seen.current.add('hover:' + time);
      setCursor({ time, price: h.bar.high, say: s, key: uid() });
    }, 300);
    return () => clearInterval(t);
  }, [hoverRef]); // eslint-disable-line react-hooks/exhaustive-deps

  const clearMarks = () => { setMarks([]); setCursor(null); setNotes([]); };
  return { msgs, marks, cursor, thinking, memory, setMemory, memOpen, setMemOpen, mayPause, setMayPause, ask, chip, clearMarks, unread, setUnread, light, notes, replyNote, closeNote };
}
export type MentorApi = ReturnType<typeof useMentor>;

// ── Vrstva v grafu: kurzor Astry, zvýraznění, bublina ──────────────────────
export function MentorLayer({ api, chart, light }: { api: MentorApi; chart: React.RefObject<ChartHandle | null>; light: boolean }) {
  const [, force] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!api.marks.length && !api.cursor && !api.notes.length) return;
    let raf = 0;
    const loop = () => { force(n => n + 1); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [api.marks, api.cursor, api.notes]);
  const h = chart.current;
  const [bubble, setBubble] = useState<string | undefined>();
  useEffect(() => {
    if (!api.cursor?.say) return;
    setBubble(api.cursor.say);
    const t = setTimeout(() => setBubble(undefined), 4200);
    return () => clearTimeout(t);
  }, [api.cursor]);
  if (!h) return null;
  const stroke = light ? '#c026d3' : '#f0abfc';
  const W = box.current?.clientWidth ?? 9999;
  const cur = api.cursor && h.toXY(api.cursor.time, api.cursor.price);
  return (
    <div ref={box} className="pointer-events-none absolute inset-0 z-[6] overflow-hidden">
      {api.marks.some(m => m.kind === 'path') && (
        <svg className="absolute inset-0 h-full w-full overflow-visible">
          <defs><marker id="astra-arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill={stroke} /></marker></defs>
          {api.marks.filter(m => m.kind === 'path' && m.pts).map(m => {
            const xy = m.pts!.map(p => ({ ...p, ...(h.toXY(p.time, p.price) ?? { x: NaN, y: NaN }) })).filter(p => Number.isFinite(p.x));
            if (xy.length < 2) return null;
            const d = xy.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
            return (
              <g key={m.id}>
                <motion.path d={d} fill="none" stroke={stroke} strokeWidth={2.2} strokeDasharray="7 5" strokeLinecap="round" strokeLinejoin="round" markerEnd="url(#astra-arrow)"
                  initial={{ pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity: 1 }} transition={{ duration: 1.6, ease: 'easeInOut' }} className="astra-path" />
                {xy.map((p, i) => <motion.circle key={i} cx={p.x} cy={p.y} r={i === xy.length - 1 ? 0 : 3.5} fill={stroke} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: .3 + i * .3 }} />)}
              </g>
            );
          })}
        </svg>
      )}
      {api.marks.filter(m => m.kind === 'path' && m.pts).flatMap(m => m.pts!.map((p, i) => {
        const q = h.toXY(p.time, p.price);
        if (!q || !p.label) return null;
        const left = q.x + 150 > W;
        return (
          <motion.span key={m.id + i} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: .3 + i * .3 }}
            className="astra-step" style={{ left: left ? undefined : q.x + 8, right: left ? W - q.x + 8 : undefined, top: q.y - 22, ['--astra' as never]: stroke }}>{p.label}</motion.span>
        );
      }))}
      {api.marks.filter(m => m.kind !== 'path').map(m => {
        const a = h.toXY(m.from, m.top), b = h.toXY(m.to, m.bottom);
        if (!a || !b) return null;
        const pad = m.kind === 'candle' ? 7 : 0;
        const x = Math.min(a.x, b.x) - pad, w = Math.abs(b.x - a.x) + pad * 2;
        const y = Math.min(a.y, b.y) - (m.kind === 'line' ? 0 : 4), hgt = m.kind === 'line' ? 0 : Math.abs(b.y - a.y) + 8;
        return (
          <motion.div key={m.id} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: .35 }}
            className={`astra-mark astra-${m.kind}`} style={{ left: x, top: y, width: Math.max(w, 10), height: hgt, ['--astra' as never]: stroke }}>
            {m.label && <span className="astra-mark-label" style={x + 170 > W ? { left: 'auto', right: 0 } : undefined}>{m.label}</span>}
          </motion.div>
        );
      })}
      <AnimatePresence>
        {api.notes.map(n => {
          const q = h.toXY(n.time, n.price);
          if (!q) return null;
          const Hh = box.current?.clientHeight ?? 600;
          const w = Math.min(330, W - 24);
          const x = api.marks.some(m => m.kind === 'candle') ? 12 : Math.max(12, Math.min(q.x - w - 26 < 12 ? q.x + 26 : q.x - w - 26, W - w - 12));
          // Ve spodní půlce roste bublina nahoru, ať nezakryje přehrávač ani nevyleze z grafu.
          // Bublina jde do té půlky grafu, kde nejsou značky příběhu (svíčky deviace, návratu…).
          const ys = api.marks.filter(m => m.kind === 'candle').map(m => h.toXY(m.from, (m.top + m.bottom) / 2)?.y).filter((v): v is number => v !== undefined);
          const low = ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length < Hh / 2 : q.y > Hh / 2;
          const story = ys.length > 0;
          const y = low ? Math.max(96, Hh - q.y + 18) : story ? 96 : Math.max(12, q.y - 40);
          return <NoteBubble key={n.id} n={n} x={x} y={y} low={low} w={w} anchor={q} light={light} api={api} />;
        })}
      </AnimatePresence>
      {cur && (
        <motion.div className="absolute left-0 top-0" initial={false} animate={{ x: cur.x - 3, y: cur.y - 2 }} transition={{ type: 'spring', stiffness: 120, damping: 18, mass: 0.9 }}>
          <svg width="22" height="22" viewBox="0 0 24 24" className="astra-pointer drop-shadow-lg"><path d="M3 2l7.5 19 2.6-7.9L21 10.5z" fill="url(#ag)" stroke="white" strokeWidth="1.4" strokeLinejoin="round" /><defs><linearGradient id="ag" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#38bdf8" /><stop offset="1" stopColor="#d946ef" /></linearGradient></defs></svg>
          <div className="astra-tag">Astra</div>
          <AnimatePresence>
            {bubble && (
              <motion.div key={bubble} initial={{ opacity: 0, y: 6, scale: .9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4, scale: .95 }} className="astra-bubble">{bubble}</motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </div>
  );
}

function NoteBubble({ n, x, y, low, w, anchor, light, api }: { n: Note; x: number; y: number; low: boolean; w: number; anchor: { x: number; y: number }; light: boolean; api: MentorApi }) {
  const [draft, setDraft] = useState('');
  const [min, setMin] = useState(false);
  const send = () => { if (!draft.trim()) return; api.replyNote(n.id, draft.trim()); setDraft(''); };
  const ax = anchor.x < x ? x : x + w;
  const el = useRef<HTMLDivElement>(null);
  const [hgt, setHgt] = useState(200);
  useEffect(() => { if (el.current) setHgt(el.current.offsetHeight); });
  const Hh = (el.current?.parentElement?.clientHeight ?? 600);
  const ly = low ? Hh - y - Math.min(hgt, 60) / 2 : y + 22;
  return (
    <>
      <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"><line x1={anchor.x} y1={anchor.y} x2={ax} y2={ly} stroke={light ? '#c026d3' : '#f0abfc'} strokeWidth={1.4} strokeDasharray="3 4" /><circle cx={anchor.x} cy={anchor.y} r={4} fill={light ? '#c026d3' : '#f0abfc'} /></svg>
      <motion.div initial={{ opacity: 0, scale: .92, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: .95 }} transition={{ type: 'spring', stiffness: 260, damping: 24 }}
        className={`astra-note pointer-events-auto absolute ${light ? 'astra-note-light' : ''}`} ref={el} style={low ? { left: x, bottom: y, width: w } : { left: x, top: y, width: w }} onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <div className="astra-orb grid size-6 shrink-0 place-items-center rounded-full"><Sparkles className="size-3 text-white" /></div>
          <span className="astra-note-tag">{n.tag}</span>
          <span className="flex-1" />
          <button aria-label={min ? 'Rozbalit' : 'Sbalit'} onClick={() => setMin(!min)} className="opacity-60 hover:opacity-100 text-[11px] font-bold">{min ? '▾' : '▴'}</button>
          <button aria-label="Zavřít" onClick={() => api.closeNote(n.id)} className="opacity-60 hover:opacity-100"><X className="size-3.5" /></button>
        </div>
        {!min && (
          <>
            <div className="mt-1.5 text-[12.5px] leading-snug">{n.body}</div>
            {n.question && <div className="astra-note-q mt-2 text-[12.5px] font-semibold leading-snug">{n.question}</div>}
            {n.reply && <div className="astra-note-me mt-2 text-[12px]">{n.reply}</div>}
            {n.answer && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-2 text-[12px] leading-snug">{n.answer}</motion.div>}
            {n.reply && !n.answer && <div className="mt-2 flex gap-1"><span className="astra-dot" /><span className="astra-dot" /><span className="astra-dot" /></div>}
            {n.question && !n.reply && (
              <div className="mt-2 flex items-end gap-1.5">
                <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={2} placeholder="Vysvětli mu to… (učí se z toho)"
                  onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
                  className="astra-note-input min-w-0 flex-1 resize-none" />
                <button onClick={send} disabled={!draft.trim()} className="astra-note-send" aria-label="Odeslat">↑</button>
              </div>
            )}
          </>
        )}
      </motion.div>
    </>
  );
}

// ── Panel s chatem ──────────────────────────────────────────────────────────
export function MentorPanel({ api, light, tf, time, hovering, drawings, position, picking, setPicking, attach, setAttach }: {
  api: MentorApi; light: boolean; tf: string; time: number; hovering: string | null; drawings: number; position: string;
  picking: boolean; setPicking: (b: boolean) => void; attach: Bar | null; setAttach: (b: Bar | null) => void;
}) {
  const [draft, setDraft] = useState('');
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' }); }, [api.msgs.length, api.thinking]);
  useEffect(() => { api.setUnread(0); }); // panel je otevřený → přečteno
  const muted = light ? 'text-slate-500' : 'text-slate-400';
  const send = () => { api.ask(draft, attach ?? undefined); setDraft(''); setAttach(null); };
  const sees = useMemo(() => [`${tf === '60' ? '1h' : tf + 'm'} graf`, clock(time), hovering ? `kurzor ${hovering}` : null, drawings ? `${drawings} ${drawings === 1 ? 'kresba' : drawings < 5 ? 'kresby' : 'kreseb'}` : 'bez kreseb', position].filter(Boolean) as string[], [tf, time, hovering, drawings, position]);
  return (
    <div className={`astra-panel ${light ? 'data-card-light' : 'data-card'} relative flex min-h-[420px] flex-1 flex-col overflow-hidden rounded-[20px]`}>
      <div className="flex items-center gap-2.5 px-3.5 pb-2 pt-3">
        <div className="astra-orb grid size-9 shrink-0 place-items-center rounded-full"><Sparkles className="size-4 text-white" /></div>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="flex items-center gap-1.5 text-[14px] font-bold">Astra <span className="astra-live" aria-hidden /></div>
          <div className={`truncate text-[11px] ${muted}`}>Claude · tvoje předplatné · přes Mac</div>
        </div>
        <GlassButton size="sm" className="!h-8 !px-2.5" icon={<Brain />} aria-label="Co o tobě Astra ví" onClick={() => api.setMemOpen(!api.memOpen)}><span className="text-[12px]">Paměť</span></GlassButton>
      </div>
      <div className={`mx-3.5 flex flex-wrap items-center gap-1 rounded-xl px-2 py-1.5 text-[10.5px] ${light ? 'bg-slate-900/5' : 'bg-white/5'}`}>
        <Eye className="mr-0.5 size-3 text-fuchsia-400" /><span className={`mr-1 font-bold uppercase tracking-wider ${muted}`}>Vidí</span>
        {sees.map(s => <span key={s} className={`rounded-full px-1.5 py-0.5 font-medium ${light ? 'bg-white' : 'bg-white/10'}`}>{s}</span>)}
      </div>

      <AnimatePresence>
        {api.memOpen && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className={`mx-3.5 mt-2 max-h-72 overflow-y-auto rounded-xl p-3 text-[12px] ${light ? 'bg-white' : 'bg-black/25'}`}>
              <div className="mb-1 flex items-center justify-between"><span className="text-[13px] font-bold">Co o tobě vím</span><button onClick={() => api.setMemOpen(false)} aria-label="Zavřít paměť" className="opacity-60 hover:opacity-100"><X className="size-4" /></button></div>
              <p className={`mb-2 ${muted}`}>Pamatuju si všechny obchody, replaye, poznámky a naše rozhovory. Tohle je jejich výtah. Cokoliv můžeš smazat.</p>
              {api.memory.map(sec => (
                <div key={sec.title} className="mb-2">
                  <div className={`mb-1 text-[10px] font-bold uppercase tracking-wider ${muted}`}>{sec.title}</div>
                  {sec.items.map(it => (
                    <div key={it.text} className={`group mb-1 flex items-start gap-2 rounded-lg px-2 py-1.5 ${it.fresh ? 'astra-fresh' : light ? 'bg-slate-900/[.04]' : 'bg-white/[.04]'}`}>
                      <span className="flex-1">{it.text}<span className={`ml-1 text-[10px] ${muted}`}>· {it.src}</span></span>
                      <button aria-label="Smazat z paměti" className="opacity-0 transition group-hover:opacity-60" onClick={() => api.setMemory(m => m.map(s => ({ ...s, items: s.items.filter(x => x !== it) })))}><X className="size-3.5" /></button>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div ref={log} className="rail-scroll flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-3.5 py-3" role="log" aria-label="Rozhovor s Astrou">
        {api.msgs.map(m => (
          <motion.div key={m.id} initial={{ opacity: 0, y: 10, filter: 'blur(4px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} transition={{ duration: .25 }}
            className={m.who === 'me' ? 'ml-8 self-end' : 'mr-3'}>
            {m.tag && <div className="astra-tagline mb-1 text-[10px] font-bold uppercase tracking-wider">{m.tag} · {clock(m.at)}</div>}
            <div className={`rounded-2xl px-3 py-2 text-[13px] leading-snug ${m.who === 'me' ? 'astra-me rounded-br-md text-white' : light ? 'rounded-bl-md bg-slate-900/[.05]' : 'rounded-bl-md bg-white/[.06]'}`}>
              {m.attach && <div className="mb-1 inline-flex items-center gap-1 rounded-full bg-white/20 px-2 py-0.5 text-[10.5px] font-semibold"><Crosshair className="size-3" />{m.attach}</div>}
              <div>{m.text}</div>
              {m.card && (
                <div className={`mt-2 grid gap-1.5 rounded-xl p-2.5 text-[12px] ${light ? 'bg-white' : 'bg-black/25'}`}>
                  <div className="flex items-center justify-between"><span className={`font-bold ${m.card.plan ? 'text-emerald-400' : 'text-amber-400'}`}>{m.card.plan ? '✓ Podle plánu' : '⚠ Mimo plán'}</span><span className={`font-mono font-bold ${m.card.r >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{m.card.r >= 0 ? '+' : '−'}{Math.abs(m.card.r).toFixed(2).replace('.', ',')} R</span></div>
                  <div><span className={muted}>Dobře: </span>{m.card.good}</div>
                  <div><span className={muted}>Příště: </span>{m.card.next}</div>
                </div>
              )}
            </div>
            {m.chips && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {m.chips.map(c => <button key={c.label} onClick={() => api.chip(c.q, c.label)} className="astra-chip rounded-full px-2.5 py-1 text-[11.5px] font-semibold">{c.label}</button>)}
              </div>
            )}
          </motion.div>
        ))}
        {api.thinking && (
          <div className={`flex items-center gap-1.5 self-start rounded-2xl rounded-bl-md px-3 py-2.5 ${light ? 'bg-slate-900/[.05]' : 'bg-white/[.06]'}`} aria-label="Astra přemýšlí">
            <span className="astra-dot" /><span className="astra-dot" style={{ animationDelay: '.15s' }} /><span className="astra-dot" style={{ animationDelay: '.3s' }} />
          </div>
        )}
      </div>

      <div className="px-3 pb-3">
        <div className="mb-1.5 flex items-center justify-between gap-2 px-1 text-[11px]">
          <div className={`flex items-center gap-1.5 ${muted}`}><PauseCircle className="size-3.5" />Smí zastavit replay<Switch checked={api.mayPause} onChange={api.setMayPause} size="sm" theme={light ? "light" : "dark"} color="#d946ef" label="" /></div>
          {(api.marks.length > 0 || api.cursor) && <button onClick={api.clearMarks} className={`flex items-center gap-1 ${muted} hover:opacity-100`}><EyeOff className="size-3.5" />Skrýt značky</button>}
        </div>
        {attach && <div className="astra-chip mb-1.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-semibold"><Crosshair className="size-3" />Svíčka {clock(attach.time)}<button aria-label="Odebrat" onClick={() => setAttach(null)}><X className="size-3" /></button></div>}
        <div className={`flex items-end gap-1.5 rounded-2xl p-1.5 ${light ? 'bg-white shadow-sm ring-1 ring-slate-900/10' : 'bg-black/30 ring-1 ring-white/10'}`}>
          <button aria-label="Ukázat svíčku v grafu" title="Ukázat svíčku v grafu" onClick={() => setPicking(!picking)}
            className={`grid size-8 shrink-0 place-items-center rounded-xl transition ${picking ? 'astra-me text-white' : 'opacity-70 hover:opacity-100'}`}><Crosshair className="size-4" /></button>
          <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={1} placeholder={picking ? 'Klikni na svíčku v grafu…' : 'Zeptej se, nebo mi vysvětli svůj vstup…'}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
            className="max-h-28 min-h-8 flex-1 resize-none bg-transparent px-1 py-1.5 text-[13px] outline-none placeholder:opacity-50" />
          <button aria-label="Mluvit" title="Mluvit" onClick={() => toast('V hotové verzi: hlas', { description: 'Mluvíš a Astra odpovídá hlasem, graf vidí dál.' })} className="grid size-8 shrink-0 place-items-center rounded-xl opacity-70 hover:opacity-100"><Mic className="size-4" /></button>
          <button aria-label="Odeslat" onClick={send} disabled={!draft.trim() && !attach} className="astra-me grid size-8 shrink-0 place-items-center rounded-xl text-white disabled:opacity-40"><Send className="size-4" /></button>
        </div>
        <div className={`mt-1.5 px-1 text-[10px] ${muted}`}>Náhled: odpovědi jsou předpřipravené nad daty dne. Astra vidí jen svíčky do kurzoru.</div>
      </div>
    </div>
  );
}
