// Obchodní okna z pravidel dne pro vrstvu v LIVE grafu — JEN ZOBRAZENÍ (INV-UI-03). Co projde, rozhoduje služba.
// Sdílená schránka místo propů: graf na PC i telefonu je memoizovaný a kvůli oknům se překreslovat nemá.
import type { RiskStatus, RiskWindow } from '../services/rithmic/riskRules';

export type ChartRiskWindow = Pick<RiskWindow, 'id' | 'name' | 'from' | 'to'>;
const NONE: readonly ChartRiskWindow[] = [];
let current = NONE;
let key = '[]';
const listeners = new Set<() => void>();

export const getChartRiskWindows = () => current;
export function subscribeChartRiskWindows(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Zapnutá okna zapnutých pravidel; jinak nic (bez oken platí celý den, není co šrafovat). */
export function publishChartRiskWindows(status: RiskStatus | null): void {
  const rules = status?.rules;
  const next = rules?.enabled && rules.windows.on
    ? rules.windows.list.filter(w => w.on).map(({ id, name, from, to }) => ({ id, name, from, to })) : NONE;
  const nextKey = JSON.stringify(next);
  if (nextKey === key) return;
  key = nextKey;
  current = next;
  [...listeners].forEach(listener => listener());
}

const pragueParts = (at: number) => {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at));
  const get = (type: string) => Number(parts.find(part => part.type === type)?.value ?? 0);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute') };
};

/** Pražský čas (minuty od půlnoci) v pražském dni, do kterého patří `now`, jako epoch ms. Správně i v den změny času. */
export function pragueTimeOnDay(now: number, minutes: number): number {
  const day = pragueParts(now);
  const wall = Date.UTC(day.year, day.month - 1, day.day, 0, minutes);
  let at = wall;
  for (let i = 0; i < 2; i += 1) {
    const p = pragueParts(at);
    at += wall - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  }
  return at;
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export interface RiskChartDay {
  /** Úseky dneška mimo okna (překryvy a navazující okna spojené). */
  closed: Array<{ key: string; from: number; to: number }>;
  starts: Array<{ key: string; at: number; label: string }>;
}

export function riskChartDay(windows: readonly ChartRiskWindow[], now: number): RiskChartDay {
  if (!windows.length) return { closed: [], starts: [] };
  const sorted = [...windows].sort((a, b) => minutesOf(a.from) - minutesOf(b.from));
  const closed: RiskChartDay['closed'] = [];
  const add = (from: number, to: number) => { if (to > from) closed.push({ key: `${from}-${to}`, from: pragueTimeOnDay(now, from), to: pragueTimeOnDay(now, to) }); };
  let cursor = 0;
  for (const w of sorted) { add(cursor, minutesOf(w.from)); cursor = Math.max(cursor, minutesOf(w.to)); }
  add(cursor, 24 * 60);
  return { closed, starts: sorted.map(w => ({ key: w.id, at: pragueTimeOnDay(now, minutesOf(w.from)), label: `${w.name} ${w.from}` })) };
}
