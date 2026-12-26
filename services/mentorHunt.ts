import { calculateMarketStructure } from './marketDataCalculations';
import type { MarketCandle } from './marketData';
import { AFTER_BREAK, gapsSince, indexFrom, readBands, BANDS, type MentorBar, type MentorFacts, type MentorGap, type MentorSide } from './mentorFacts';
import type { InkMark, InkStory } from './mentorTalk';

/**
 * Hlídání na větu: Filip napíše „když na deviaci dostaneme změnu struktury, dej vědět“ a kód to hlídá
 * na každé uzavřené minutě. Pásmo VWAP se hýbe, proto se dotyk počítá proti jeho hodnotě v tu minutu.
 * Stav se vždy spočítá znovu ze svíček od zadání, takže po přetočení zpět sedí sám od sebe.
 */
export interface MentorHunt {
  id: string; /** Čas replaye, kdy hlídání začalo a kdy samo skončí. */ since: number; until: number;
  /** `null` = podle toho, odkud cena na místo dojde. */
  side: MentorSide | null;
  /** Jméno pásma nebo levelu. `null` = kterákoli deviace. */
  place: string | null;
  /** Cena levelu. Pásmo ji nemá, to se hýbe. */
  price?: number;
}
export interface HuntState {
  side: MentorSide | null;
  touch?: { time: number; price: number; name: string };
  shift?: { time: number; level: number; from: number; type: 'CHoCH' | 'BoS' };
  gap?: MentorGap;
}

const HOUR = 3600;
/** Zlom patří k dotyku nejvýš hodinu, potom už je to jiný pohyb. */
const LINKED = HOUR;
const TICK = 0.25;

type Line = { name: string; at: (i: number) => number | null };
const linesOf = (hunt: MentorHunt, bars: readonly MentorBar[], count: number): Line[] => {
  if (hunt.price !== undefined) return [{ name: hunt.place ?? 'level', at: () => hunt.price! }];
  const bands = readBands(bars, count);
  if (!bands) return [];
  // „Na deviaci“ bez čísla: VWAP sám deviace není.
  return BANDS.filter(([, name]) => (hunt.place ? name === hunt.place : name !== 'VWAP'))
    .map(([key, name]) => ({ name, at: (i: number) => (i < bands.start ? null : bands.series[key][i - bands.start]?.value ?? null) }));
};

/** Kam hlídání došlo do uzavřené svíčky `cut`. Nic po ní nečte. */
export function readHunt(hunt: MentorHunt, bars: readonly MentorBar[], cut: number): HuntState {
  const count = indexFrom(bars, Math.min(cut, hunt.until) + 1), first = indexFrom(bars, hunt.since + 1);
  let state: HuntState = { side: hunt.side };
  if (first >= count || first === 0) return state;
  const lines = linesOf(hunt, bars, count);
  if (!lines.length) return state;
  const breaks = calculateMarketStructure(bars.slice(Math.max(0, first - 600), count) as MarketCandle[]).sort((a, b) => a.breakTime - b.breakTime);
  let extreme = 0, extremeTime = 0;
  const hit = (i: number, wanted: MentorSide | null): { side: MentorSide; name: string; price: number } | null => {
    for (const line of lines) {
      const now = line.at(i), old = line.at(i - 1);
      if (now === null || old === null) continue;
      const down = bars[i - 1].close > old && bars[i].low <= now + TICK, up = bars[i - 1].close < old && bars[i].high >= now - TICK;
      const side = wanted ?? (down ? 'long' : 'short');
      if (side === 'long' ? down : up) return { side, name: line.name, price: now };
    }
    return null;
  };
  for (let i = first; i < count; i += 1) {
    const bar = bars[i];
    if (state.touch && !state.gap) {
      const long = state.side === 'long', dir = long ? 1 : -1;
      // Nový extrém za dotykem ruší zlom, který se předtím stal: pohyb ještě neskončil.
      const edge = long ? bar.low : bar.high;
      if ((extreme - edge) * dir > 0) { 
        extreme = edge; extremeTime = bar.time;
        // Došla cena až na další deviaci, zlom už patří k ní.
        const further = hit(i, state.side);
        state = { side: state.side, touch: further ? { time: bar.time, price: further.price, name: further.name } : state.touch };
      }
      if (!state.shift) {
        const found = breaks.find(event => event.breakTime === bar.time && event.direction === (long ? 'bullish' : 'bearish') && event.breakTime > extremeTime);
        if (found) state = { ...state, shift: { time: found.breakTime, level: found.price, from: found.pivotTime, type: found.type === 'CHoCH' ? 'CHoCH' : 'BoS' } };
      }
      if (state.shift) {
        const gap = gapsSince(bars, extremeTime, i + 1, long, [1]).map(found => found.gap).filter(g => !g.forming).at(-1);
        if (gap) return { ...state, gap };
        if (bar.time - state.shift.time > AFTER_BREAK) state = { side: hunt.side };
      } else if (bar.time - state.touch.time > LINKED) state = { side: hunt.side };
      if (state.touch) continue;
    }
    const met = hit(i, hunt.side);
    if (!met) continue;
    state = { side: met.side, touch: { time: bar.time, price: met.price, name: met.name } };
    extreme = met.side === 'long' ? bar.low : bar.high; extremeTime = bar.time;
  }
  return state;
}

export const huntPhase = (state: HuntState): 0 | 1 | 2 | 3 => (state.gap ? 3 : state.shift ? 2 : state.touch ? 1 : 0);

/** Místo v grafu, na které hlídání čeká. U pásma jeho dnešní cena. */
export function huntPlace(hunt: MentorHunt, facts: Pick<MentorFacts, 'bands' | 'price'>): { name: string; price: number } | null {
  if (hunt.price !== undefined) return { name: hunt.place ?? 'level', price: hunt.price };
  const near = facts.bands.filter(band => (hunt.place ? band.name === hunt.place : band.name !== 'VWAP') && (hunt.place || !hunt.side || (hunt.side === 'long' ? band.price <= facts.price : band.price >= facts.price)));
  return near.sort((a, b) => Math.abs(a.price - facts.price) - Math.abs(b.price - facts.price))[0] ?? null;
}

export function huntStory(state: HuntState, now: number, target?: { name: string; price: number }): InkStory {
  const marks: InkMark[] = [];
  if (state.touch) marks.push({ id: 'touch', kind: 'candle', from: state.touch.time, to: state.touch.time, top: state.touch.price, bottom: state.touch.price, label: `1 ${state.touch.name}`, step: 1 });
  if (state.shift) marks.push({ id: 'b0', kind: 'break', from: state.shift.from, to: state.shift.time, top: state.shift.level, bottom: state.shift.level, label: `2 ${state.shift.type}`, step: 2 });
  if (state.gap) marks.push({ id: 'gap', kind: 'zone', from: state.gap.middle, to: Math.max(now, state.gap.closedAt) + 180, top: state.gap.top, bottom: state.gap.bottom, label: '3 1m FVG', step: 3 });
  if (target) marks.push({ id: 'target', kind: 'line', from: now - 720, to: now + 480, top: target.price, bottom: target.price, label: `4 ${target.name}`, step: 4 });
  return { from: Math.min(now - 1800, ...marks.map(m => m.from - 300)), to: now + 480, marks };
}

/** Kdy hlídání samo skončí: s koncem běžícího nebo nejbližšího okna, jinak za tři hodiny. */
export const huntEnd = (facts: Pick<MentorFacts, 'time' | 'windowEnd' | 'session'>): number => facts.windowEnd ?? facts.session?.end ?? facts.time + 3 * HOUR;

const plain = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/−|–/g, '-').replace(/\s+/g, ' ');
const ASK = /\b(po)?hlidej|\bdej\b.{0,14}\bvedet|\bupozorni|\bozvi se|\brekni mi,? (az|kdyz|jak)|\bzahlas/;
const WHAT = /deviac|struktur|choch|zlom|fvg|vwap/;
/**
 * Přečte větu bez modelu, aby se hlídání rozjelo hned a fungovalo i bez připojeného Macu.
 * Čemu nerozumí jistě, to nechá na modelu.
 */
export function huntFromText(text: string, facts: MentorFacts): Omit<MentorHunt, 'id'> | null {
  const said = plain(text);
  if (said.length > 400 || said.includes('?') || !ASK.test(said) || !WHAT.test(said) || /\bne(hlidej|upozornuj|ozyvej)|prestan|uz to nehlid/.test(said)) return null;
  const long = /\blong/.test(said) && !/\bshort/.test(said), short = /\bshort/.test(said) && !/\blong/.test(said);
  const named = [...facts.levels].sort((a, b) => b.name.length - a.name.length).find(level => said.includes(plain(level.name)));
  const number = /([+-]|\bplus|\bminus|\bhorni|\bspodni|\bdolni)?\s*(1|2|prvni|druh[aeyou]+|jedna|dva)\.?\s*deviac/.exec(said) ?? /deviac\w*\s*([+-]|plus|minus)\s*(1|2|jedna|dva)/.exec(said);
  const sign = /[+]|plus|horni/.test(number?.[1] ?? '') || /(horni|vrchni) deviac/.test(said) ? '+' : /-|minus|spodni|dolni/.test(number?.[1] ?? '') || /(spodni|dolni) deviac/.test(said) ? '−' : null;
  const size = number ? (/2|dru|dva/.test(number[2]) ? 2 : 1) : null;
  const wanted: MentorSide | null = long ? 'long' : short ? 'short' : sign === '−' ? 'long' : sign === '+' ? 'short' : null;
  const base = { since: facts.time, until: huntEnd(facts), side: wanted };
  if (named) return { ...base, place: named.name, price: named.price, side: wanted ?? (named.price < facts.price ? 'long' : 'short') };
  if (size) {
    const way = sign ?? (wanted === 'long' ? '−' : wanted === 'short' ? '+' : null);
    return way ? { ...base, place: `${way}${size}. deviace` } : null;
  }
  if (/deviac/.test(said)) return { ...base, place: null };
  if (/vwap/.test(said)) return { ...base, place: 'VWAP' };
  return null;
}

/** Hlídání od modelu. Místo musí být z dnešních dat, jinak se nehlídá nic. */
export function readHuntOffer(raw: unknown, facts: MentorFacts): Omit<MentorHunt, 'id'> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { side, place } = raw as Record<string, unknown>;
  if (side != null && side !== 'long' && side !== 'short') return undefined;
  const base = { since: facts.time, until: huntEnd(facts), side: (side ?? null) as MentorSide | null };
  if (place == null || place === 'deviace') return { ...base, place: null };
  const name = String(place).replace('-', '−'), level = facts.levels.find(l => l.name === place);
  if (BANDS.some(([, band]) => band === name)) return { ...base, place: name };
  return level ? { ...base, place: level.name, price: level.price, side: base.side ?? (level.price < facts.price ? 'long' : 'short') } : undefined;
}

export const HUNT_TASK = 'Když chci, ať něco hlídáš nebo mi dáš vědět, přidej klíč hunt: {"side":"long|short|null","place":přesné jméno z bands nebo levels, nebo null pro kteroukoli deviaci}. Appka sama čeká na dotyk místa, zlom struktury na 1m a 1m FVG a potom se ozve. Jiné podmínky neumí, to mi řekni.';
