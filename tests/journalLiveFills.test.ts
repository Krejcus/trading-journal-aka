import { describe, expect, it } from 'vitest';
import { journalLiveFillTrades, withJournalFills, type LiveFillMarker } from '../lib/liveFillMarkers';

const NOW = Date.UTC(2026, 11, 8, 9, 0);
const fill = (id: string, role: 'entry' | 'exit', at: number, price = 25_000): LiveFillMarker => ({ id, orderId: `o${id}`, at, price, side: role === 'entry' ? 'Buy' : 'Sell', role, quantity: 1 });
const trade = (fills: LiveFillMarker[], extra: { instrument?: string; status?: string } = {}) => ({
  instrument: extra.instrument ?? 'MNQ',
  executionHistory: { fills, position: { status: extra.status ?? 'closed' } },
});

describe('šipky z deníku v PC LIVE grafu', () => {
  it('bere zavřené obchody trhu za posledních 20 h, nejnovější první', () => {
    const older = trade([fill('a1', 'entry', NOW - 5 * 3_600_000), fill('a2', 'exit', NOW - 4 * 3_600_000)]);
    const newer = trade([fill('b1', 'entry', NOW - 3_600_000), fill('b2', 'exit', NOW - 1_800_000)]);
    expect(journalLiveFillTrades([older, newer], { root: 'MNQ', now: NOW }).map(t => t[0].id)).toEqual(['b1', 'a1']);
  });

  it('vynechá starý, jiný trh, otevřený a neúplný obchod i zdvojený záznam', () => {
    const ok = trade([fill('c1', 'entry', NOW - 60_000), fill('c2', 'exit', NOW - 30_000)]);
    const out = journalLiveFillTrades([
      trade([fill('x1', 'entry', NOW - 30 * 3_600_000), fill('x2', 'exit', NOW - 21 * 3_600_000)]),
      trade([fill('y1', 'entry', NOW - 60_000), fill('y2', 'exit', NOW - 30_000)], { instrument: 'NQ' }),
      trade([fill('z1', 'entry', NOW - 60_000)], { status: 'open' }),
      trade([fill('w1', 'entry', NOW - 60_000)]),
      ok, ok,
    ], { root: 'MNQ', now: NOW });
    expect(out).toHaveLength(1);
    expect(out[0].map(f => f.id)).toEqual(['c1', 'c2']);
  });

  it('obchod, který drží služba, se z deníku nezdvojí', () => {
    const service = { fills: [fill('s1', 'entry', NOW - 1000)], open: true, symbol: 'MNQZ6', past: [[fill('p1', 'entry', NOW - 9000), fill('p2', 'exit', NOW - 8000)]] };
    const journal = [[fill('p1', 'entry', NOW - 9000), fill('p2', 'exit', NOW - 8000)], [fill('j1', 'entry', NOW - 7000), fill('j2', 'exit', NOW - 6000)]];
    const merged = withJournalFills(service, journal, 'MNQZ6')!;
    expect(merged.fills).toBe(service.fills);
    expect(merged.open).toBe(true);
    expect(merged.past!.map(t => t[0].id)).toEqual(['p1', 'j1']);
  });

  it('bez šipek služby (po restartu) zůstanou obchody z deníku jako zavřené', () => {
    const journal = [[fill('j1', 'entry', NOW - 7000), fill('j2', 'exit', NOW - 6000)]];
    expect(withJournalFills(null, journal, 'MNQZ6')).toEqual({ fills: [], open: false, symbol: 'MNQZ6', past: journal });
    expect(withJournalFills(null, [], 'MNQZ6')).toBeNull();
  });
});

import { seriesCandles } from '../components/day/useLiveFillArrows';

describe('šipky podle výřezu série grafu', () => {
  const full = Array.from({ length: 5 }, (_, i) => ({ time: 1_000 + i * 60, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }));
  it('bere svíčky, které série opravdu vykresluje (výřez dlouhé historie)', () => {
    const shown = seriesCandles(full.slice(3).map(({ volume: _v, ...bar }) => bar), full);
    expect(shown.map(bar => bar.time)).toEqual([1_180, 1_240]);
  });
  it('bez dat série nebo s prázdnými body zůstane předaná řada', () => {
    expect(seriesCandles([], full)).toBe(full);
    expect(seriesCandles([{ time: 1_000 }], full)).toBe(full);
  });
});
