import { gapsSince, type MentorBar, type MentorFacts } from './mentorFacts';
import type { InkMark } from './mentorTalk';

/**
 * Přesné kreslení: mentor vybere, co chce ukázat, a kde to přesně leží, najde kód ve svíčkách.
 * Zlom začíná na skutečném swingu a končí první svíčkou, která za ním zavřela. FVG má hrany skutečné
 * mezery. Co ve svíčkách není, to se nenakreslí: vymyšlené FVG je horší než žádné.
 */
const MINUTE = 60;
const GAP = /fvg|mezer/i;

interface Swing { i: number; price: number; up: boolean }
/** Třísvíčkové extrémy mezi dvěma indexy. */
const swings = (bars: readonly MentorBar[], from: number, to: number): Swing[] => {
  const found: Swing[] = [];
  for (let i = Math.max(1, from); i <= Math.min(bars.length - 2, to); i += 1) {
    if (bars[i].high >= bars[i - 1].high && bars[i].high >= bars[i + 1].high) found.push({ i, price: bars[i].high, up: true });
    if (bars[i].low <= bars[i - 1].low && bars[i].low <= bars[i + 1].low) found.push({ i, price: bars[i].low, up: false });
  }
  return found;
};

function snapBreak(mark: InkMark, bars: readonly MentorBar[], index: (time: number) => number, pace: number): InkMark | null {
  const at = index(mark.from);
  const near = swings(bars, at - 6, at + 6).filter(swing => Math.abs(swing.price - mark.top) <= pace * 1.5)
    .sort((a, b) => Math.abs(a.price - mark.top) + Math.abs(a.i - at) * pace * 0.1 - Math.abs(b.price - mark.top) - Math.abs(b.i - at) * pace * 0.1);
  for (const swing of near) {
    const end = bars.findIndex((bar, i) => i > swing.i && (swing.up ? bar.close > swing.price : bar.close < swing.price));
    // Zlom musí přijít tam, kde ho mentor ukazuje, ne o hodinu jinde.
    if (end > 0 && Math.abs(bars[end].time - mark.to) <= 10 * MINUTE) return { ...mark, from: bars[swing.i].time, to: bars[end].time, top: swing.price, bottom: swing.price };
  }
  return null;
}

function snapGap(mark: InkMark, bars: readonly MentorBar[], index: (time: number) => number, pace: number): InkMark | null {
  const a = index(mark.from), b = index(mark.to), found: { top: number; bottom: number; from: number }[] = [];
  // I už zaplněnou FVG má smysl ukázat, proto se 1m hledají přímo.
  for (let i = Math.max(2, a - 5); i <= Math.min(bars.length - 1, b + 5); i += 1) {
    const first = bars[i - 2], third = bars[i];
    if (third.time - first.time !== 2 * MINUTE) continue;
    if (third.low - first.high >= 1) found.push({ top: third.low, bottom: first.high, from: first.time });
    if (first.low - third.high >= 1) found.push({ top: first.low, bottom: third.high, from: first.time });
  }
  for (const long of [true, false]) for (const { gap } of gapsSince(bars, mark.from - 45 * MINUTE, bars.length, long, [5, 15])) if (!gap.forming) found.push({ top: gap.top, bottom: gap.bottom, from: gap.from });
  const middle = (mark.top + mark.bottom) / 2, off = (gap: { top: number; bottom: number }) => Math.abs(gap.top - mark.top) + Math.abs(gap.bottom - mark.bottom);
  const best = found.filter(gap => gap.bottom <= mark.top && gap.top >= mark.bottom && Math.abs((gap.top + gap.bottom) / 2 - middle) <= pace).sort((x, y) => off(x) - off(y))[0];
  return best ? { ...mark, from: best.from, to: Math.max(mark.to, best.from + 2 * MINUTE), top: best.top, bottom: best.bottom } : null;
}

function snapLine(mark: InkMark, bars: readonly MentorBar[], index: (time: number) => number, facts: MentorFacts): InkMark {
  const name = mark.label?.trim().toLowerCase(), known = [...facts.levels, ...facts.bands], exact = known.find(level => level.name.toLowerCase() === name);
  if (exact && Math.abs(exact.price - mark.top) <= facts.pace * 2) return { ...mark, top: exact.price, bottom: exact.price };
  const close = (price: number) => Math.abs(price - mark.top), level = known.filter(item => close(item.price) <= facts.pace * 0.25).sort((a, b) => close(a.price) - close(b.price))[0];
  if (level) return { ...mark, top: level.price, bottom: level.price };
  const at = index(mark.from), wick = swings(bars, at - 3, at + 3).filter(swing => close(swing.price) <= facts.pace * 0.5).sort((a, b) => close(a.price) - close(b.price))[0];
  return wick ? { ...mark, top: wick.price, bottom: wick.price } : mark;
}

/** Srovná značky modelu na skutečné svíčky. Zlom a FVG, které v nich nejsou, zahodí. */
export function snapMarks(marks: readonly InkMark[], bars: readonly MentorBar[], facts: MentorFacts): InkMark[] {
  const index = (time: number) => { const i = bars.findIndex(bar => bar.time >= time); return i < 0 ? bars.length - 1 : i; };
  const kept = marks.flatMap((mark): InkMark[] => {
    const next = mark.kind === 'break' ? snapBreak(mark, bars, index, facts.pace) : mark.kind === 'zone' && GAP.test(mark.label ?? '') ? snapGap(mark, bars, index, facts.pace) : mark.kind === 'line' ? snapLine(mark, bars, index, facts) : mark;
    return next ? [next] : [];
  });
  // Dvě značky, které se srovnaly na totéž místo, by se přes sebe nedaly přečíst.
  return kept.filter((mark, i) => !kept.slice(0, i).some(old => old.kind === mark.kind && old.top === mark.top && old.bottom === mark.bottom && old.from === mark.from)).map((mark, i) => ({ ...mark, step: i + 1 }));
}
