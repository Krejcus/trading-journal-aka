// Vzorový den z náhledu replaye místo market-candles. Žádná síť, žádný účet.
import { generateDay } from '../../mockups/replay-glass/data';
import { supabase as base } from './supabase';

const bars = generateDay().bars.map(bar => ({ ...bar, time: bar.time - 3600 }));
export const supabase = {
  ...base,
  // Mentor čte přípravy z ostatních backtestů. Tady žádné nejsou.
  from: () => ({ select: () => ({ eq: () => ({ neq: async () => ({ data: new URLSearchParams(location.search).has('played') ? [{ id: 'x', name: 'Starší test', closedTrades: [{ positionId: 'o', pnl: 1, riskAmount: 1, entryTime: Date.UTC(2025, 10, 12, 9) / 1000 }] }] : [], error: null }) }) }) }),
  functions: {
    async invoke(name: string, options: { body: { schema: string; start: string; end: string } }) {
      if (name !== 'market-candles') throw new Error(`QA blocks remote function ${name}`);
      const { start, end, schema } = options.body, size = schema === 'ohlcv-1h' ? 3600 : 60;
      const candles: typeof bars = [];
      for (const bar of bars) {
        const time = Math.floor(bar.time / size) * size, last = candles[candles.length - 1];
        if (time < Date.parse(start) / 1000 || time >= Date.parse(end) / 1000) continue;
        if (last?.time === time) { last.high = Math.max(last.high, bar.high); last.low = Math.min(last.low, bar.low); last.close = bar.close; last.volume += bar.volume; }
        else candles.push({ ...bar, time });
      }
      return { data: { candles, estimatedCostUsd: 0, sourceSymbol: 'QA SYNTHETIC', start, end }, error: null };
    },
  },
};
export const isSupabaseConfigured = false;
