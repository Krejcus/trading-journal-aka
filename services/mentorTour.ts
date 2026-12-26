import { calculateMarketStructure } from './marketDataCalculations';
import type { MarketCandle } from './marketData';
import { AFTER_BREAK, gapsSince, indexFrom, levelSide, readBands, BANDS, trendReady, type MentorBar, type MentorFacts } from './mentorFacts';
import type { OrderOffer } from './mentorOrder';
import { mentorPoints, mentorPrice, trendStory, type InkMark, type InkStory, type MentorClock, type MentorEvent } from './mentorTalk';

/**
 * Viditelná analýza: mentor si graf oddálí od rána a projde ho před Filipovýma očima. Tři kurzory
 * pracují najednou (struktura, levely, deviace s FVG) a ke každému kroku je v rozhovoru jedna věta.
 * Všechno je spočítané ze svíček do kurzoru, model k tomu přidá až svůj názor.
 */
export type TourLane = 'structure' | 'levels' | 'bands';
export const TOUR_LANES: Record<TourLane, string> = { structure: 'Struktura', levels: 'Levely', bands: 'Deviace a FVG' };
export interface TourPoint { time: number; price: number }
export type TourDraw =
  | { kind: 'path'; points: TourPoint[] }
  | { kind: 'breaks'; lines: { from: number; to: number; price: number; label: string }[] }
  /** Bez `taken` level pořád čeká. */
  | { kind: 'level'; price: number; name: string; from: number; taken?: number }
  | { kind: 'band'; points: TourPoint[]; name: string }
  | { kind: 'gap'; from: number; top: number; bottom: number };
export interface TourStep { id: string; lane: TourLane; /** Začátek a délka v sekundách prohlídky. */ at: number; lasts: number; title: string; text: string; draw: TourDraw }
export interface TourEnd { text: string; story?: InkStory; order?: OrderOffer; weigh?: MentorEvent['weigh'] }
export interface MentorTour { time: number; from: number; steps: TourStep[]; /** Délka kreslení v sekundách. */ lasts: number; end: TourEnd }

const HOUR = 3600;
/** Přejezd kurzoru k dalšímu kroku. */
export const TOUR_HOP = 0.42;
/** Kolik swingů šipka nejvýš spojí. Víc zatáček už nejde sledovat. */
const TURNS = 9;

/** Hlavní swingy dne. Práh roste, dokud šipka nemá rozumný počet zatáček. */
export function tourSwings(bars: readonly MentorBar[], pace: number): TourPoint[] {
  if (bars.length < 2) return [];
  const range = Math.max(...bars.map(bar => bar.high)) - Math.min(...bars.map(bar => bar.low));
  for (let step = Math.max(pace * 3, range * 0.16); ; step *= 1.3) {
    const points: TourPoint[] = [];
    let high = bars[0], low = bars[0], way = 0;
    for (const bar of bars) {
      if (way >= 0 && bar.high >= high.high) high = bar;
      if (way <= 0 && bar.low <= low.low) low = bar;
      if (way >= 0 && high.high - bar.low >= step && bar.time > high.time) { points.push({ time: high.time, price: high.high }); way = -1; low = bar; }
      else if (way <= 0 && bar.high - low.low >= step && bar.time > low.time) { points.push({ time: low.time, price: low.low }); way = 1; high = bar; }
    }
    // Rozdělaný pohyb končí tam, kde je cena teď.
    const last = bars.at(-1)!, far = way > 0 ? { time: high.time, price: high.high } : way < 0 ? { time: low.time, price: low.low } : null;
    if (far && far.time < last.time) points.push(far);
    points.push({ time: last.time, price: last.close });
    if (points[0].time > bars[0].time) points.unshift({ time: bars[0].time, price: bars[0].open });
    if (points.length <= TURNS || step > range) return points;
  }
}

const structureText = (points: readonly TourPoint[], clock: MentorClock) => {
  const inner = points.slice(0, -1), top = inner.reduce((a, b) => (b.price > a.price ? b : a)), bottom = inner.reduce((a, b) => (b.price < a.price ? b : a)), now = points.at(-1)!;
  const last = top.time > bottom.time ? top : bottom, first = last === top ? bottom : top, move = now.price - last.price;
  const start = `Od rána ${first === top ? 'high' : 'low'} v ${clock(first.time)}, pak ${last === top ? 'high' : 'low'} v ${clock(last.time)}.`;
  return Math.abs(move) < 1 ? start : `${start} Teď je cena ${mentorPoints(Math.abs(move))} ${move > 0 ? 'nad ním' : 'pod ním'}.`;
};

/** FVG smí vzniknout i chvíli po zlomu, stejně jako u hlídání na větu. Jinak by prohlídka tvrdila, že chybí. */
export function withLateGap(facts: MentorFacts, bars: readonly MentorBar[]): MentorFacts {
  const { trend } = facts, last = trend?.breaks.at(-1);
  if (!trend || trend.gap || !last) return facts;
  const found = gapsSince(bars, last.from, indexFrom(bars, facts.time + 1), trend.side === 'long', [1]).filter(({ gap }) => !gap.forming && gap.middle <= last.time + AFTER_BREAK).at(-1);
  return found ? { ...facts, trend: { ...trend, gap: found.gap, ...(found.touch ? { touch: found.touch } : {}) } } : facts;
}

/** Prohlídka grafu do uzavřené svíčky `facts.time`. `end` se dodává zvlášť, protože potřebuje i Filipovu historii. */
export function mentorTour(facts: MentorFacts, bars: readonly MentorBar[], clock: MentorClock, end: TourEnd): MentorTour | null {
  const count = indexFrom(bars, facts.time + 1), bands = readBands(bars, count);
  // Od osmi ráno, před Londýnem aspoň dvě hodiny zpátky. V New Yorku nejvýš osm hodin.
  const opened = facts.windowStart ?? facts.session?.start ?? facts.time, from = Math.max(Math.min(facts.time - 2 * HOUR, opened - HOUR), facts.time - 8 * HOUR);
  const first = indexFrom(bars, from), seen = bars.slice(first, count);
  if (seen.length < 30) return null;
  const lanes: Record<TourLane, Omit<TourStep, 'at' | 'lane'>[]> = { structure: [], levels: [], bands: [] };

  const points = tourSwings(seen, facts.pace);
  if (points.length > 2) lanes.structure.push({ id: 'path', lasts: 3.1, title: 'Struktura', text: structureText(points, clock), draw: { kind: 'path', points } });
  const events = calculateMarketStructure(bars.slice(Math.max(0, first - 200), count) as MarketCandle[]).filter(event => event.breakTime >= seen[0].time).sort((a, b) => a.breakTime - b.breakTime)
    .filter((event, i, all) => event.breakTime !== all[i - 1]?.breakTime).slice(-3);
  const latest = events.at(-1);
  if (latest) {
    const same = facts.trend?.breaks.length ?? 1, way = latest.direction === 'bullish' ? 'nahoru' : 'dolů';
    lanes.structure.push({
      id: 'breaks', lasts: 1.8, title: 'Zlomy', text: `Poslední je ${latest.type} ${way} v ${clock(latest.breakTime)}${same > 1 ? `, už ${same}. stejným směrem` : ''}.`,
      draw: { kind: 'breaks', lines: events.map(event => ({ from: event.pivotTime, to: event.breakTime, price: event.price, label: event.type })) },
    });
  }

  const day = bands ? bands.start : Math.max(0, first - 600);
  const levels = facts.levels.filter(level => !level.key.startsWith('day-')).map(level => {
    const low = levelSide(level) === 'long';
    let taken: number | undefined;
    // Pozdější session: co se stalo před jejím koncem, ji sebrat nemohlo.
    for (let i = Math.max(day, level.since === undefined ? 0 : indexFrom(bars, level.since)); i < count && taken === undefined; i += 1) if (low ? bars[i].low < level.price : bars[i].high > level.price) taken = bars[i].time;
    return { level, taken };
  });
  const near = (a: { level: { price: number } }, b: { level: { price: number } }) => Math.abs(a.level.price - facts.price) - Math.abs(b.level.price - facts.price);
  const gone = levels.filter(item => item.taken !== undefined).sort((a, b) => b.taken! - a.taken!).slice(0, 2), waits = levels.filter(item => item.taken === undefined).sort(near).slice(0, 2);
  for (const { level, taken } of [...gone, ...waits]) lanes.levels.push({
    id: level.key, lasts: 1, title: level.name, text: taken === undefined ? `Čeká na ${mentorPrice(level.price)}, ${mentorPoints(Math.abs(level.price - facts.price))} od ceny.` : `Vybrané v ${clock(taken)}.`,
    draw: { kind: 'level', price: level.price, name: level.name, from: seen[0].time, ...(taken === undefined ? {} : { taken }) },
  });

  if (bands) {
    // Pásmo, u kterého cena právě je.
    const [name, key] = BANDS.map(([key, name]) => [name, key, Math.abs((bands.series[key].at(-1)?.value ?? Infinity) - facts.price)] as const).sort((a, b) => a[2] - b[2])[0];
    const line = bands.series[key].flatMap((point, i) => (point.value !== null && bars[bands.start + i].time >= seen[0].time ? [{ time: bars[bands.start + i].time, price: point.value }] : []));
    const now = line.at(-1), hour = line.findLast(point => point.time <= facts.time - HOUR / 2);
    if (now && line.length > 10) {
      const drift = hour ? now.price - hour.price : 0;
      lanes.bands.push({ id: 'band', lasts: 2.4, title: name, text: `Teď ${mentorPrice(Math.round(now.price * 4) / 4)}${Math.abs(drift) < 1 ? ', skoro se nehýbe' : drift > 0 ? ' a roste' : ' a klesá'}.`, draw: { kind: 'band', name, points: line } });
    }
  }
  const gap = facts.trend?.gap;
  if (gap) lanes.bands.push({ id: 'gap', lasts: 1.2, title: '1m FVG', text: facts.trend!.touch ? `Cena už v ní byla v ${clock(facts.trend!.touch.time)}.` : `Čeká na ${mentorPrice(gap.bottom)} až ${mentorPrice(gap.top)}.`, draw: { kind: 'gap', from: gap.middle, top: gap.top, bottom: gap.bottom } });

  const steps = (Object.keys(lanes) as TourLane[]).flatMap(lane => {
    let at = 0;
    return lanes[lane].map((step): TourStep => { const start = at; at += step.lasts + TOUR_HOP; return { ...step, lane, at: start }; });
  }).sort((a, b) => a.at + a.lasts - b.at - b.lasts);
  return steps.length ? { time: facts.time, from: seen[0].time, steps, lasts: Math.max(...steps.map(step => step.at + step.lasts)), end } : null;
}

/** Závěr prohlídky: vstup, který z ní vychází, nebo na co se čeká. */
export function tourEnd(facts: MentorFacts, clock: MentorClock, idea?: { order: OrderOffer; weigh: MentorEvent['weigh'] }): TourEnd {
  const { trend } = facts;
  if (trend?.gap && idea) {
    const { order, weigh } = idea, story = trendStory(trend, facts.time, trend.gap);
    const trade: InkMark = { id: 'trade', kind: 'trade', from: facts.time, to: facts.time + 14 * 60, top: Math.max(order.stop, order.target ?? order.entry), bottom: Math.min(order.stop, order.target ?? order.entry), trade: { entry: order.entry, stop: order.stop, target: order.target } };
    return { text: `Za mě ${order.side} limit na hraně 1m FVG ${mentorPrice(order.entry)}${order.aim ? `, cíl ${order.aim}` : ''}. Zadáš ho ty.`, story: { ...story, to: trade.to, marks: [...story.marks, trade] }, order, weigh };
  }
  const wait = facts.next ? `${facts.next.level.name} ${mentorPrice(facts.next.level.price)}` : null;
  if (trend?.gap && trend.touch) return { text: `Do 1m FVG už se cena vrátila v ${clock(trend.touch.time)}, pozdě bych do toho nešel. Čekám na další zlom${wait ? ` nebo na ${wait}` : ''}.` };
  if (trendReady(trend)) return { text: `Struktura jde ${trend.side === 'long' ? 'nahoru' : 'dolů'}, ale čerstvá 1m FVG chybí. Tady bych ještě nevstupoval.` };
  return { text: wait ? `Vstup teď nevidím. Čekám na ${wait} a zlom struktury na 1m.` : 'Vstup teď nevidím. Počkal bych na zlom struktury na 1m a na čerstvou FVG.' };
}

const plain = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
/** Filip chce celý pohled na graf. Konkrétní otázky („co vidíš na té svíčce v 9:30“) patří modelu. */
export const wantsTour = (text: string): boolean => {
  const said = plain(text);
  if (said.length > 90 || /\d|obchod|vstup|svick|proc|pravidl|vcera/.test(said)) return false;
  return /\bjak (to|tohle|ten graf|graf|trh|dnesek) (ted |teda |ty |tady |dneska )*vidis\b/.test(said)
    || /^(tak |a |hele |no )*(co (ted |tady |tam |v grafu |na grafu |na tom )*vidis)( ty| ted| tady| v grafu| na grafu| od rana)*$/.test(said)
    || /\b(analyzuj|zanalyzuj|projdi|rozeber|udelej analyzu|koukni na)\b.{0,16}\b(graf\w*|trh\w*|ran\w*|struktur\w*|den|dnesek|situac\w*)\b/.test(said)
    || /^(tak |a |hele )*(analyzuj|zanalyzuj)( to| mi to)?$/.test(said);
};
