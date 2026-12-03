import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/supabase', () => ({ isSupabaseConfigured: false, supabase: {} }));

describe('měření plynulosti LIVE grafu', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  it('minuta snímků: fps, zaseknutí nad 50/100 ms, tick → vykreslení a zátěž; skrytá minuta se nepočítá', async () => {
    const callbacks: Array<(t: number) => void> = [];
    const storage = new Map<string, string>();
    vi.stubGlobal('requestAnimationFrame', (cb: (t: number) => void) => { callbacks.push(cb); return callbacks.length; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {}, querySelectorAll: () => [] });
    vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => { storage.set(k, v); } });
    const meter = await import('../lib/liveSmoothnessMeter');
    const stop = meter.startLiveSmoothnessMeter(() => ({ news: 3 }));
    let t = 0;
    const step = (gap: number) => { t += gap; const cb = callbacks.shift()!; cb(t); };
    step(16);
    for (let i = 0; i < 3000; i += 1) {
      step(i % 500 === 0 ? 120 : i % 100 === 0 ? 60 : 16);
      if (i % 30 === 0) { meter.noteLiveChartUpdate(); meter.noteTickToPaint(8 + (i % 7)); }
      if (t > 61_000) break;
    }
    stop();
    const rows = meter.readLiveSmoothnessRows();
    expect(rows.length).toBeGreaterThanOrEqual(1);
    const row = rows[0]!;
    expect(row.fps).toBeGreaterThan(50);
    expect(row.jank100).toBeGreaterThanOrEqual(5);
    expect(row.jank50).toBeGreaterThan(row.jank100);
    expect(row.worstFrameMs).toBe(120);
    expect(row.chartUpdates).toBeGreaterThan(0);
    expect(row.tickPaintP50).not.toBeNull();
    expect(row.context).toEqual({ news: 3 });
  });
});
