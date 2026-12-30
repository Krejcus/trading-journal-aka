import { calculateMarketStructure, findFairValueGaps, timeframeBucketStart, type MarketCandle } from './marketDataCalculations';
import type { MentorBar, MentorSide } from './mentorFacts';
import { newYorkSessionHour } from './sessionCalendar';

/**
 * Vyšší rámce pro strategii, která se opírá o HTF: směr struktury, nejbližší FVG a týdenní levely.
 * Hodinové svíčky před začátkem načteného replaye se dotahují zvlášť, od něj dál se skládají
 * z minut. Do čísel vstupují jen svíčky zavřené nejpozději v kurzoru.
 */
export type HtfFrame = '15m' | '1H' | '4H';
export interface HtfGap { side: MentorSide; top: number; bottom: number; time: number; /** Cena už v ní byla, ale nezavřela za ní. */ touched: boolean }
export interface HtfRead {
  frame: HtfFrame; side: MentorSide | null;
  /** Poslední zlom a swing, za kterým se směr otočí. */
  last?: { type: 'CHoCH' | 'BoS'; level: number; time: number; turn: number | null };
  gaps: HtfGap[];
}
export interface MentorHtf { frames: HtfRead[]; week: { high: number; low: number; previous: { high: number; low: number } | null } | null }

const HOUR = 3_600, TICK = 0.25;
/** Kolik dní hodinové historie stačí na 4H strukturu a celý minulý týden. */
export const HTF_DAYS = 45;
const FRAMES = [['15m', '15m', 900], ['1H', '1h', HOUR], ['4H', '4h', 4 * HOUR]] as const;

type Bar = Pick<MentorBar, 'time' | 'open' | 'high' | 'low' | 'close'>;
const join = (bars: readonly Bar[], start: (time: number) => number): Bar[] => {
  const rows: Bar[] = [];
  for (const { time, open, high, low, close } of bars) {
    const at = start(time), last = rows.at(-1);
    if (last?.time === at) { last.high = Math.max(last.high, high); last.low = Math.min(last.low, low); last.close = close; }
    else rows.push({ time: at, open, high, low, close });
  }
  return rows;
};
/** Od téhle hodiny už stačí minuty. První načtená hodina může být useknutá, proto až ta další celá. */
export const htfEdge = (bars: readonly Bar[]): number | null => (bars.length ? Math.ceil(bars[0].time / HOUR) * HOUR : null);

/** @param hours Hodinové svíčky před `htfEdge(bars)`. @param cut Začátek poslední uzavřené 1m svíčky. */
export function readHtf(bars: readonly Bar[], hours: readonly Bar[], cut: number): MentorHtf {
  const now = cut + 60, edge = htfEdge(bars) ?? 0;
  const minutes = bars.filter(bar => bar.time <= cut), older = hours.filter(bar => bar.time < edge && bar.time + HOUR <= now);
  const long = [...older, ...join(minutes.filter(bar => bar.time >= edge), time => Math.floor(time / HOUR) * HOUR)];
  const price = minutes.at(-1)?.close ?? long.at(-1)?.close;
  const frames = FRAMES.map(([frame, timeframe, size]): HtfRead => {
    const source = frame === '15m' ? minutes : long, rows = join(source, time => timeframeBucketStart(time, timeframe));
    // Useknutá první svíčka by měla špatné extrémy a rozdělaná poslední se ještě změní.
    if (source.length && source[0].time !== rows[0].time) rows.shift();
    while (rows.length && rows.at(-1)!.time + size > now) rows.pop();
    const event = calculateMarketStructure(rows as MarketCandle[]).reduce<ReturnType<typeof calculateMarketStructure>[number] | null>((last, next) => (!last || next.breakTime >= last.breakTime ? next : last), null);
    const gaps = findFairValueGaps(rows as MarketCandle[]).flatMap((gap): HtfGap[] => {
      const up = gap.direction === 'bullish', third = rows.findIndex(row => row.time === gap.startTime);
      // Vyplněná je i knotem, stejně jako v grafu.
      if (gap.mitigated || third < 2 || gap.top - gap.bottom < 4 * TICK) return [];
      // Rozdělaná svíčka rámce ještě není v `rows`, dotyk i vyplnění se proto hledá i v minutách.
      const later = minutes.filter(row => row.time >= rows[third].time + size), deep = up ? Math.min(...later.map(row => row.low)) : Math.max(...later.map(row => row.high));
      if (up ? deep <= gap.bottom : deep >= gap.top) return [];
      return [{ side: up ? 'long' : 'short', top: gap.top, bottom: gap.bottom, time: rows[third - 1].time, touched: gap.touched || (up ? deep <= gap.top : deep >= gap.bottom) }];
    });
    const near = (gap: HtfGap) => Math.max(gap.bottom - (price ?? 0), (price ?? 0) - gap.top, 0);
    return {
      frame, side: event ? event.direction === 'bullish' ? 'long' : 'short' : null,
      ...(event ? { last: { type: event.type === 'CHoCH' ? 'CHoCH' : 'BoS', level: event.price, time: event.breakTime, turn: event.protectedPrice ?? null } } : {}),
      gaps: (['long', 'short'] as const).flatMap(side => gaps.filter(gap => gap.side === side).sort((a, b) => near(a) - near(b)).slice(0, 2)),
    };
  });
  return { frames, week: weekOf(long, cut) };
}

function weekOf(rows: readonly Bar[], cut: number): MentorHtf['week'] {
  const weeks: { id: string; high: number; low: number }[] = [], today = newYorkSessionHour(cut).week;
  for (const row of rows) {
    const id = newYorkSessionHour(row.time).week, last = weeks.at(-1);
    if (last?.id === id) { last.high = Math.max(last.high, row.high); last.low = Math.min(last.low, row.low); } else weeks.push({ id, high: row.high, low: row.low });
  }
  const i = weeks.findIndex(week => week.id === today);
  // První týden v datech může začínat uprostřed, jeho extrémy proto nejsou jisté.
  if (i < 1) return null;
  const before = i > 1 ? weeks[i - 1] : null;
  return { high: weeks[i].high, low: weeks[i].low, previous: before && { high: before.high, low: before.low } };
}

const SIDE = { long: 'long', short: 'short' } as const;
export const htfLine = ({ frames }: MentorHtf): string => frames.map(({ frame, side }) => `${frame} ${side ? SIDE[side] : 'bez směru'}`).join(', ');

/** Krátký zápis pro model. `stamp` dává i den, protože 4H zlom bývá několik dní starý. */
export const htfData = ({ frames, week }: MentorHtf, stamp: (time: number) => string) => ({
  ramce: frames.map(({ frame, side, last, gaps }) => ({
    ramec: frame, smer: side, zlom: last && [last.type, stamp(last.time), last.level], otoci_za: last?.turn ?? undefined,
    fvg: gaps.length ? gaps.map(gap => [gap.side, gap.bottom, gap.top, stamp(gap.time), gap.touched ? 'už testovaná' : 'nedotčená']) : undefined,
  })),
  tyden: week ? { high: week.high, low: week.low, minuly_high: week.previous?.high, minuly_low: week.previous?.low } : undefined,
});
export const HTF_TASK = 'htf jsou uzavřené svíčky 15m, 1H a 4H: směr poslední zlomené struktury, cena, za kterou se otočí, nejbližší otevřené FVG [směr, spodek, vršek, vznik, stav] a high a low týdne. Opírej se o ně, když s nimi počítá strategie nebo o nich Filip mluví. Jinak je nech být a do odpovědi je netahej.';
