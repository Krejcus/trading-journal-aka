// Vzorový den z náhledu replaye místo market-candles. Žádná síť, žádný účet.
import { generateDay } from '../../mockups/replay-glass/data';
import { supabase as base } from './supabase';

const bars = generateDay().bars.map(bar => ({ ...bar, time: bar.time - 3600 }));
/** Archiv mentora v paměti stránky (`window.archive`), se stejným klíčem jako v účtu. `window.archiveDown = true` = výpadek. */
type Row = Record<string, unknown> & { seq: number; kind: string };
const page = window as unknown as { archive: Row[]; archiveDown?: boolean };
page.archive = [];
const down = () => (page.archiveDown ? { message: 'QA: archiv je mimo provoz' } : null);
const archiveTable = () => {
  const tests: ((row: Row) => boolean)[] = [];
  const query = {
    eq: (key: string, value: unknown) => { tests.push(row => row[key] === value); return query; },
    gt: (key: string, value: number) => { tests.push(row => Number(row[key]) > value); return query; },
    in: (key: string, values: unknown[]) => { tests.push(row => values.includes(row[key])); return query; },
    not: (key: string, _like: 'like', pattern: string) => { tests.push(row => !String(row[key]).startsWith(pattern.replace('%', ''))); return query; },
    order: () => query,
    limit: async (count: number) => ({ data: down() ? null : page.archive.filter(row => tests.every(test => test(row)))
      .slice(0, count).map(row => ({ ...row, scene: (row.data as { scene?: unknown })?.scene ?? null })), error: down() }),
  };
  return {
    select: () => query,
    upsert: async (rows: Row[]) => {
      if (down()) return { error: down() };
      const key = (row: Row) => [row.user_id, row.run_id, row.id, row.rev].join('|'), known = new Set(page.archive.map(key));
      for (const row of rows) if (!known.has(key(row))) { known.add(key(row)); page.archive.push({ ...structuredClone(row), seq: page.archive.length + 1 }); }
      return { error: null };
    },
  };
};
export const supabase = {
  ...base,
  // Mentor čte přípravy z ostatních backtestů. Tady žádné nejsou.
  from: (table: string) => (table === 'mentor_archive' ? archiveTable() : { select: () => ({ eq: () => ({ neq: async () => ({ data: new URLSearchParams(location.search).has('played') ? [{ id: 'x', name: 'Starší test', closedTrades: [{ positionId: 'o', pnl: 1, riskAmount: 1, entryTime: Date.UTC(2025, 10, 12, 9) / 1000 }] }] : [], error: null }) }) }) }),
  functions: {
    async invoke(name: string, options: { body: { schema: string; start: string; end: string } }) {
      if (name !== 'market-candles') throw new Error(`QA blocks remote function ${name}`);
      const { start, end, schema } = options.body, size = schema === 'ohlcv-1h' ? 3600 : 60;
      const candles: typeof bars = [];
      // Dny dávných obchodů jsou ten samý vymyšlený den, jen posunutý.
      const from = Date.parse(start) / 1000, to = Date.parse(end) / 1000, days = to < bars[0].time ? Array.from({ length: 40 }, (_, i) => 40 - i) : [0];
      for (const bar of days.flatMap(back => bars.map(row => ({ ...row, time: row.time - back * 86_400 })).filter(row => !back || (row.time >= from && row.time < to)))) {
        const time = Math.floor(bar.time / size) * size, last = candles[candles.length - 1];
        if (time < Date.parse(start) / 1000 || time >= Date.parse(end) / 1000) continue;
        if (last && time < last.time) continue;
        if (last?.time === time) { last.high = Math.max(last.high, bar.high); last.low = Math.min(last.low, bar.low); last.close = bar.close; last.volume += bar.volume; }
        else candles.push({ ...bar, time });
      }
      return { data: { candles, estimatedCostUsd: 0, sourceSymbol: 'QA SYNTHETIC', start, end }, error: null };
    },
  },
};
export const isSupabaseConfigured = false;
