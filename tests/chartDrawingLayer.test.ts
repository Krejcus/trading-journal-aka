import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const USER = '6fd09385-2400-4643-b6dc-9ab3b4a827cd';

/** Simulovaný server tabulky chart_drawings (trigger: starší úprava nepřepíše novější). */
const server = vi.hoisted(() => ({
  rows: new Map<string, Record<string, unknown>>(),
  upserts: [] as Record<string, unknown>[][],
  authCallback: null as null | ((event: string, session: { user: { id: string } } | null) => void),
  clock: 0,
  /** Všechny řádky jedné dávky mají stejný updated_at (now() transakce). */
  rejectIds: new Set<string>(),
  /** Odběr Realtime: poslední kanál vrstvy. */
  realtime: null as null | { name: string; filter: Record<string, unknown>; emit: (row: unknown) => void; status: (value: string) => void; closed: boolean },
}));

vi.mock('../services/supabase', () => {
  const stamp = () => { server.clock += 1; return new Date(Date.UTC(2026, 9, 17, 8, 0, server.clock)).toISOString(); };
  const query = () => {
    let since: string | null = null;
    let range: [number, number] | null = null;
    let limit: number | null = null;
    let after: { updatedAt: string; id: string } | null = null;
    let pendingUpsert: Record<string, unknown>[] | null = null;
    const run = () => {
      if (pendingUpsert) {
        if (pendingUpsert.some(row => server.rejectIds.has(String(row.id)))) {
          return { data: null, error: { code: '23514', message: 'check violation' } };
        }
        server.upserts.push(pendingUpsert);
        const updatedAt = stamp();
        const result = pendingUpsert.map(row => {
          const existing = server.rows.get(String(row.id));
          if (existing && String(row.edited_at) < String(existing.edited_at)) return existing;
          const next = { ...row, updated_at: updatedAt };
          server.rows.set(String(row.id), next);
          return next;
        });
        return { data: result, error: null };
      }
      let rows = [...server.rows.values()]
        .filter(row => since === null || String(row.updated_at) >= since)
        .sort((a, b) => String(a.updated_at).localeCompare(String(b.updated_at)) || String(a.id).localeCompare(String(b.id)));
      if (after) rows = rows.filter(row => String(row.updated_at) > after!.updatedAt || (String(row.updated_at) === after!.updatedAt && String(row.id) > after!.id));
      if (range) rows = rows.slice(range[0], range[1] + 1);
      if (limit !== null) rows = rows.slice(0, limit);
      return { data: rows, error: null };
    };
    const builder = {
      select: () => builder,
      order: () => builder,
      range: (from: number, to: number) => { range = [from, to]; return builder; },
      limit: (value: number) => { limit = value; return builder; },
      or: (filter: string) => {
        const match = /^updated_at\.gt\."([^"]+)",and\(updated_at\.eq\."([^"]+)",id\.gt\."([^"]+)"\)$/.exec(filter);
        if (!match) throw new Error(`neočekávaný filtr ${filter}`);
        after = { updatedAt: match[1], id: match[3] };
        return builder;
      },
      gte: (_column: string, value: string) => { since = value; return builder; },
      upsert: (rows: Record<string, unknown>[]) => { pendingUpsert = rows; return builder; },
      then: (resolve: (value: unknown) => void) => resolve(run()),
    };
    return builder;
  };
  return {
    supabase: {
      auth: {
        onAuthStateChange: (callback: typeof server.authCallback) => {
          server.authCallback = callback;
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
      },
      from: () => query(),
      channel: (name: string) => {
        const state = { name, filter: {} as Record<string, unknown>, emit: (_row: unknown) => {}, status: (_value: string) => {}, closed: false };
        const channel = {
          on: (_type: string, filter: Record<string, unknown>, callback: (payload: { new?: unknown }) => void) => {
            state.filter = filter;
            state.emit = row => callback({ new: row });
            return channel;
          },
          subscribe: (callback?: (status: string) => void) => {
            state.status = value => callback?.(value);
            server.realtime = state;
            return { unsubscribe: () => { state.closed = true; } };
          },
        };
        return channel;
      },
    },
  };
});

const memoryStorage = () => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, String(value)); },
    removeItem: (key: string) => { data.delete(key); },
  };
};

// 15. 10. 2026 10:00 Praha.
const T = Date.UTC(2026, 9, 15, 8, 0) / 1_000;
const line = (id: string, time = T, price = 29_500, span = 600) => ({
  id, tool: 'TrendLine', points: [{ time, price }, { time: time + span, price: price + 10 }],
  style: { color: '#2962ff', width: 2, dashed: false, fill: null },
});

describe('vrstva kreseb — čisté funkce', () => {
  beforeEach(() => { vi.resetModules(); });

  it('schovaná kresba (pre-session analýza) do okna grafu nepatří, ostatní ano', async () => {
    const { rowForDrawing, rowInWindow, setDrawingLayerHiddenPredicate } = await import('../services/chartDrawingLayer');
    const tagged = rowForDrawing({ ...line('dw_a'), style: { ...line('dw_a').style, analysis: { id: '2026-10-15:ny' } } }, 1);
    const plain = rowForDrawing(line('dw_p'), 1);
    setDrawingLayerHiddenPredicate(drawing => Boolean((drawing.style as { analysis?: unknown } | undefined)?.analysis));
    expect(rowInWindow(tagged, '2026-10-15', '2026-10-15')).toBe(false);
    expect(rowInWindow(plain, '2026-10-15', '2026-10-15')).toBe(true);
    setDrawingLayerHiddenPredicate(null);
    expect(rowInWindow(tagged, '2026-10-15', '2026-10-15')).toBe(true);
  });

  it('kresba patří do okna, když se s ním časově překrývá; přenesená úroveň i dál', async () => {
    const { rowForDrawing, rowInWindow } = await import('../services/chartDrawingLayer');
    const row = rowForDrawing(line('dw_1'), 1);
    expect(row.day).toBe('2026-10-15');
    expect(rowInWindow(row, '2026-10-15', '2026-10-15')).toBe(true);
    expect(rowInWindow(row, '2026-10-16', '2026-10-16')).toBe(false);
    // Čára z 14. 10. 23:30 do 15. 10. 00:30 (Praha) patří i do grafu 15. 10.
    const overnight = rowForDrawing(line('dw_n', Date.UTC(2026, 9, 14, 21, 30) / 1_000, 29_500, 3_600), 1);
    expect(overnight.day).toBe('2026-10-14');
    expect(rowInWindow(overnight, '2026-10-15', '2026-10-15')).toBe(true);
    const carried = rowForDrawing({ ...line('dw_2'), style: { ...line('dw_2').style, carryForward: true } }, 1);
    expect(rowInWindow(carried, '2026-10-16', '2026-10-16')).toBe(true);
    expect(rowInWindow(carried, '2026-10-14', '2026-10-14')).toBe(false);
    expect(rowInWindow({ ...row, deletedAt: 5 }, '2026-10-15', '2026-10-15')).toBe(false);
  });

  it('rozdíl exportu: nové a změněné, smazané jen z toho, co graf měl', async () => {
    const { diffWindowExport, rowForDrawing } = await import('../services/chartDrawingLayer');
    const a = rowForDrawing(line('dw_a'), 1);
    const b = rowForDrawing(line('dw_b'), 1);
    const remote = rowForDrawing(line('dw_remote'), 1);
    const { upserts, deletions } = diffWindowExport(
      [a, b, remote],
      [line('dw_a'), line('dw_c'), line('auto-structure-1')],
      100,
      new Set(['dw_a', 'dw_b']),
    );
    expect(upserts.map(row => row.id)).toEqual(['dw_c']);
    expect(deletions.map(row => row.id)).toEqual(['dw_b']);
    expect(deletions[0]).toMatchObject({ deletedAt: 100, dirty: true });
  });

  it('kresba ze serveru s jinak seřazenými klíči (jsonb) není změna — žádný nekonečný upsert', async () => {
    const { diffWindowExport, fromServerRow, rowForDrawing } = await import('../services/chartDrawingLayer');
    const exported = {
      id: 'dw_pos', tool: 'ShortPosition', points: [{ time: T, price: 30_080 }, { time: T + 360, price: 30_076 }, { time: T + 360, price: 30_089 }],
      style: { color: '#f23645', width: 1, dashed: false, lineStyle: 'solid', fill: null, fib: { levels: [0, 1], show: true }, position: { qty: 1, risk: 'fixed' } },
    };
    const sent = rowForDrawing(exported, 1);
    // jsonb řadí klíče objektu podle délky a pak abecedy — tak se kresba vrátí ze serveru.
    const server = fromServerRow({
      id: 'dw_pos', day: sent.day, start_time: new Date(sent.startTime * 1_000).toISOString(), end_time: new Date(sent.endTime * 1_000).toISOString(),
      carry_forward: false, edited_at: new Date(1).toISOString(), deleted_at: null, updated_at: new Date(2).toISOString(),
      drawing: { id: 'dw_pos', tool: 'ShortPosition', style: { fib: { show: true, levels: [0, 1] }, fill: null, color: '#f23645', width: 1, dashed: false, position: { qty: 1, risk: 'fixed' }, lineStyle: 'solid' }, points: exported.points },
    })!;
    const { upserts, deletions } = diffWindowExport([server], [exported], 100, new Set(['dw_pos']));
    expect(upserts).toEqual([]);
    expect(deletions).toEqual([]);
  });

  it('zastaralý graf nevzkřísí kresbu smazanou po svém načtení; dřív smazanou (Zpět) ano', async () => {
    const { diffWindowExport, rowForDrawing } = await import('../services/chartDrawingLayer');
    const deletedLater = { ...rowForDrawing(line('dw_x'), 1), deletedAt: 500 };
    const deletedEarlier = { ...rowForDrawing(line('dw_y'), 1), deletedAt: 50 };
    const deleted = new Map([['dw_x', deletedLater], ['dw_y', deletedEarlier]]);
    const { upserts } = diffWindowExport([], [line('dw_x'), line('dw_y')], 600, new Set(), deleted, 100);
    expect(upserts.map(row => row.id)).toEqual(['dw_y']);
  });

  it('neodeslaná novější místní úprava vyhraje nad starší ze serveru', async () => {
    const { mergeServerRow, rowForDrawing } = await import('../services/chartDrawingLayer');
    const local = rowForDrawing(line('dw_a', T, 1), 200);
    const older = { ...rowForDrawing(line('dw_a', T, 2), 100), dirty: false };
    const newer = { ...rowForDrawing(line('dw_a', T, 3), 300), dirty: false };
    expect(mergeServerRow(local, older)).toBe(local);
    expect(mergeServerRow(local, newer).drawing.points[0].price).toBe(3);
  });
});

describe('vrstva kreseb — synchronizace se serverem', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-10-17T08:00:00Z'));
    server.rows.clear();
    server.upserts = [];
    server.clock = 0;
    server.rejectIds.clear();
    server.realtime = null;
    vi.stubGlobal('window', { localStorage: memoryStorage(), addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  const start = async () => {
    const layer = await import('../services/chartDrawingLayer');
    layer.startChartDrawingLayer();
    server.authCallback?.('SIGNED_IN', { user: { id: USER } });
    await vi.advanceTimersByTimeAsync(10);
    return layer;
  };

  it('vrstva se na zařízení zapne až po převodu', async () => {
    const layer = await start();
    expect(layer.drawingLayerPulled()).toBe(true);
    expect(layer.drawingLayerReady()).toBe(false);
    layer.activateDrawingLayer();
    expect(layer.drawingLayerReady()).toBe(true);
  });

  it('kresba z grafu se nahraje a smazání se propíše měkce', async () => {
    const layer = await start();
    const kv = layer.drawingLayerKV('2026-10-15', '2026-10-15');
    expect(kv.get()).toBe('[]');
    kv.set('x', JSON.stringify([line('dw_a'), line('auto-risk-1')]));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(server.rows.get('dw_a')).toMatchObject({ user_id: USER, market: 'NQ', day: '2026-10-15', deleted_at: null });
    expect(server.rows.has('auto-risk-1')).toBe(false);

    vi.setSystemTime(new Date('2026-10-17T08:05:00Z'));
    kv.set('x', JSON.stringify([]));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(server.rows.get('dw_a')?.deleted_at).not.toBeNull();
    expect(layer.windowDrawings('2026-10-15', '2026-10-15')).toEqual([]);
  });

  const serverRow = (id: string, editedAt: string, extra: Record<string, unknown> = {}) => ({
    user_id: USER, id, market: 'NQ', day: '2026-10-15',
    start_time: new Date(T * 1_000).toISOString(), end_time: new Date((T + 600) * 1_000).toISOString(),
    carry_forward: false, drawing: line(id), edited_at: editedAt, deleted_at: null, updated_at: editedAt, ...extra,
  });

  it('kresba odchází na server do 150 ms po úpravě', async () => {
    const layer = await start();
    const kv = layer.drawingLayerKV('2026-10-15', '2026-10-15');
    kv.get();
    kv.set('x', JSON.stringify([line('dw_fast')]));
    await vi.advanceTimersByTimeAsync(100);
    expect(server.rows.has('dw_fast')).toBe(false);
    await vi.advanceTimersByTimeAsync(60);
    expect(server.rows.has('dw_fast')).toBe(true);
  });

  it('dlouhé tažení se na server posílá průběžně, ne až po puštění', async () => {
    const layer = await start();
    const kv = layer.drawingLayerKV('2026-10-15', '2026-10-15');
    kv.get();
    // Tah: úprava každých 50 ms po dobu 1,5 s — debounce by nikdy nedoběhl.
    for (let step = 0; step < 30; step += 1) {
      kv.set('x', JSON.stringify([line('dw_drag', T, 29_500 + step)]));
      await vi.advanceTimersByTimeAsync(50);
    }
    const pushes = server.upserts.filter(batch => batch.some(row => row.id === 'dw_drag')).length;
    expect(pushes).toBeGreaterThanOrEqual(2);
    expect(pushes).toBeLessThanOrEqual(4);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((server.rows.get('dw_drag')?.drawing as { points: Array<{ price: number }> }).points[0].price).toBe(29_529);
  });

  it('oznámení nese id změněných kreseb; čtení ze serveru oznámí změnu všeho', async () => {
    const layer = await start();
    const heard: Array<ReadonlySet<string> | null> = [];
    layer.subscribeDrawingLayer(changed => { heard.push(changed ? new Set(changed) : null); });
    const kv = layer.drawingLayerKV('2026-10-15', '2026-10-15');
    kv.get();
    kv.set('x', JSON.stringify([line('dw_a'), line('dw_b')]));
    await vi.advanceTimersByTimeAsync(1);
    expect(heard[0]).toEqual(new Set(['dw_a', 'dw_b']));
  });

  it('úprava z jiné záložky se ukáže hned, server ji nepřepíše starší verzí a záložka ji neodesílá', async () => {
    const layer = await start();
    server.rows.set('dw_tab', serverRow('dw_tab', '2026-10-17T07:59:00.000Z'));
    const moved = { ...layer.rowForDrawing(line('dw_tab', T, 29_600), Date.parse('2026-10-17T08:00:05.000Z')), dirty: false };
    layer.applyPeerRows(USER, [moved]);
    expect(layer.windowDrawings('2026-10-15', '2026-10-15')[0].points[0].price).toBe(29_600);
    // Minutové čtení vrátí starší řádek — místní novější z vedlejší záložky zůstane.
    await vi.advanceTimersByTimeAsync(61_000);
    expect(layer.windowDrawings('2026-10-15', '2026-10-15')[0].points[0].price).toBe(29_600);
    expect(server.upserts.flat().some(row => row.id === 'dw_tab')).toBe(false);
    // Starší úprava z jiné záložky novější nepřepíše; cizí účet se ignoruje.
    layer.applyPeerRows(USER, [{ ...moved, drawing: line('dw_tab', T, 1), editedAt: moved.editedAt - 1 }]);
    layer.applyPeerRows('jiny-ucet', [{ ...moved, drawing: line('dw_tab', T, 2), editedAt: moved.editedAt + 10 }]);
    expect(layer.windowDrawings('2026-10-15', '2026-10-15')[0].points[0].price).toBe(29_600);
  });

  it('změnu zapsanou zrcadlením nebo vrstvou graf znovu nezapíše (žádná ozvěna staré polohy)', async () => {
    const layer = await start();
    const { runExternalDrawingApply } = await import('../lib/drawingApplyGuard');
    const source = layer.drawingLayerKV('2026-10-15', '2026-10-15');
    const mirror = layer.drawingLayerKV('2026-10-15', '2026-10-15');
    source.get();
    mirror.get();
    source.set('x', JSON.stringify([line('dw_box', T, 29_500)]));
    source.set('x', JSON.stringify([line('dw_box', T, 29_520)]));
    // Druhý panel dostal zrcadlením starší polohu — vrstva ji nesmí převzít.
    runExternalDrawingApply(() => mirror.set('x', JSON.stringify([line('dw_box', T, 29_500)])));
    expect(layer.windowDrawings('2026-10-15', '2026-10-15')[0].points[0].price).toBe(29_520);
  });

  it('minutové čtení beze změny grafy nebudí; změna ze serveru ano', async () => {
    const layer = await start();
    const heard: Array<ReadonlySet<string> | null> = [];
    layer.subscribeDrawingLayer(changed => { heard.push(changed); });
    await vi.advanceTimersByTimeAsync(61_000);
    expect(heard).toEqual([]);
    server.rows.set('dw_srv', serverRow('dw_srv', new Date(Date.now()).toISOString()));
    await vi.advanceTimersByTimeAsync(61_000);
    expect(heard.length).toBeGreaterThan(0);
  });

  it('potvrzení odeslání ze serveru grafy nepřestavuje (žádné srovnání celého okna během tahu)', async () => {
    const layer = await start();
    const kv = layer.drawingLayerKV('2026-10-15', '2026-10-15');
    kv.get();
    kv.set('x', JSON.stringify([line('dw_push')]));
    await vi.advanceTimersByTimeAsync(5);
    const heard: Array<ReadonlySet<string> | null> = [];
    layer.subscribeDrawingLayer(changed => { heard.push(changed); });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(server.rows.has('dw_push')).toBe(true);
    expect(heard).toEqual([]);
  });

  it('dvě úpravy v téže milisekundě mají rostoucí čas úpravy — odpověď serveru novější nepřepíše', async () => {
    const layer = await start();
    const kv = layer.drawingLayerKV('2026-10-15', '2026-10-15');
    kv.get();
    kv.set('x', JSON.stringify([line('dw_ms', T, 1)]));
    const first = layer.drawingLayerRow('dw_ms')!.editedAt;
    kv.set('x', JSON.stringify([line('dw_ms', T, 2)]));
    expect(layer.drawingLayerRow('dw_ms')!.editedAt).toBeGreaterThan(first);
  });

  it('změna jen bodů se v grafu posune na místě; nová kresba nebo jiný styl chtějí plné srovnání', async () => {
    const layer = await start();
    const kv = layer.drawingLayerKV('2026-10-15', '2026-10-15');
    kv.get();
    kv.set('x', JSON.stringify([line('dw_a', T, 29_700)]));
    const shown = new Map([['dw_a', line('dw_a', T, 29_500)]]);
    const engine = {
      getById: (id: string) => shown.get(id),
      setPoints: vi.fn((id: string, points: Array<{ time: number; price: number }>) => { shown.set(id, { ...shown.get(id)!, points }); }),
    };
    const window = { fromDay: '2026-10-15', toDay: '2026-10-15' };
    expect(layer.applyLayerChangesInPlace(engine, new Set(['dw_a']), window)).toBe('done');
    expect(engine.setPoints).toHaveBeenCalledTimes(1);
    expect(shown.get('dw_a')!.points[0].price).toBe(29_700);
    // Podruhé už není co dělat.
    expect(layer.applyLayerChangesInPlace(engine, new Set(['dw_a']), window)).toBe('done');
    expect(engine.setPoints).toHaveBeenCalledTimes(1);
    // Kresba mimo okno grafu i mimo engine: nic.
    expect(layer.applyLayerChangesInPlace(engine, new Set(['dw_nikde']), window)).toBe('done');
    // Nová kresba, kterou graf nemá → plné srovnání.
    kv.set('x', JSON.stringify([line('dw_a', T, 29_700), line('dw_new')]));
    expect(layer.applyLayerChangesInPlace(engine, new Set(['dw_new']), window)).toBe('full');
    // Jiný styl → plné srovnání.
    kv.set('x', JSON.stringify([{ ...line('dw_a', T, 29_700), style: { ...line('dw_a').style, color: '#ff0000' } }, line('dw_new')]));
    expect(layer.applyLayerChangesInPlace(engine, new Set(['dw_a']), window)).toBe('full');
    // Engine bez setPoints → plné srovnání.
    expect(layer.applyLayerChangesInPlace({}, new Set(['dw_a']), window)).toBe('full');
  });

  it('oznámení ze serveru ukáže kresbu z jiného zařízení hned, bez čekání na minutové čtení', async () => {
    const layer = await start();
    expect(server.realtime).toMatchObject({ name: `chart-drawings-${USER}`, filter: { table: 'chart_drawings', filter: `user_id=eq.${USER}` } });
    const heard = vi.fn();
    layer.subscribeDrawingLayer(heard);
    server.realtime!.emit(serverRow('dw_phone', '2026-10-17T08:00:30.000Z'));
    await vi.advanceTimersByTimeAsync(100);
    expect(heard).toHaveBeenCalled();
    expect(layer.windowDrawings('2026-10-15', '2026-10-15').map(drawing => drawing.id)).toEqual(['dw_phone']);
    // Smazání jinde = měkké smazání v oznámení.
    server.realtime!.emit(serverRow('dw_phone', '2026-10-17T08:00:40.000Z', { deleted_at: '2026-10-17T08:00:40.000Z' }));
    await vi.advanceTimersByTimeAsync(100);
    expect(layer.windowDrawings('2026-10-15', '2026-10-15')).toEqual([]);
    // Oznámení samo nic neposílá zpět na server.
    expect(server.upserts).toEqual([]);
  });

  it('oznámení nepřepíše novější neodeslanou místní úpravu a starší verzi nevrátí', async () => {
    vi.setSystemTime(new Date('2026-10-17T08:10:00Z'));
    const layer = await start();
    const kv = layer.drawingLayerKV('2026-10-15', '2026-10-15');
    kv.get();
    kv.set('x', JSON.stringify([line('dw_mine', T, 29_700)]));
    // Ještě před odesláním přijde starší verze téže kresby z jiného zařízení.
    server.realtime!.emit(serverRow('dw_mine', '2026-10-17T08:09:00.000Z'));
    await vi.advanceTimersByTimeAsync(100);
    expect(layer.windowDrawings('2026-10-15', '2026-10-15')[0].points[0].price).toBe(29_700);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((server.rows.get('dw_mine')?.drawing as { points: { price: number }[] }).points[0].price).toBe(29_700);
  });

  it('neúplné oznámení a obnovené spojení dočtou rozdíl ze serveru', async () => {
    const layer = await start();
    server.realtime!.status('SUBSCRIBED');
    server.rows.set('dw_big', serverRow('dw_big', '2026-10-17T08:00:50.000Z'));
    // Oznámení bez kresby (velký nezměněný sloupec) → běžné čtení.
    server.realtime!.emit({ id: 'dw_big', user_id: USER, edited_at: '2026-10-17T08:00:50.000Z' });
    await vi.advanceTimersByTimeAsync(100);
    expect(layer.windowDrawings('2026-10-15', '2026-10-15').map(drawing => drawing.id)).toEqual(['dw_big']);
    // Znovu navázané spojení: co mezitím uteklo, se dočte.
    server.rows.set('dw_gap', serverRow('dw_gap', '2026-10-17T08:00:55.000Z'));
    server.realtime!.status('SUBSCRIBED');
    await vi.advanceTimersByTimeAsync(100);
    expect(layer.windowDrawings('2026-10-15', '2026-10-15').map(drawing => drawing.id).sort()).toEqual(['dw_big', 'dw_gap']);
  });

  it('odhlášení odběr oznámení zavře', async () => {
    await start();
    const channel = server.realtime!;
    server.authCallback?.('SIGNED_OUT', null);
    expect(channel.closed).toBe(true);
  });

  it('opakovaný export bez změny ručních kreseb nic nezapisuje', async () => {
    const layer = await start();
    const kv = layer.drawingLayerKV('2026-10-15', '2026-10-15');
    kv.get();
    kv.set('x', JSON.stringify([line('dw_a')]));
    await vi.advanceTimersByTimeAsync(2_000);
    const pushes = server.upserts.length;
    kv.set('x', JSON.stringify([line('dw_a'), line('auto-structure-9')]));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(server.upserts.length).toBe(pushes);
  });

  it('Zpět po vlastním smazání kresbu vrátí i na server', async () => {
    const layer = await start();
    const kv = layer.drawingLayerKV('2026-10-15', '2026-10-15');
    kv.get();
    kv.set('x', JSON.stringify([line('dw_u')]));
    await vi.advanceTimersByTimeAsync(2_000);
    vi.setSystemTime(new Date('2026-10-17T08:01:00Z'));
    kv.set('x', JSON.stringify([]));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(server.rows.get('dw_u')?.deleted_at).not.toBeNull();
    vi.setSystemTime(new Date('2026-10-17T08:02:00Z'));
    kv.set('x', JSON.stringify([line('dw_u')]));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(server.rows.get('dw_u')?.deleted_at).toBeNull();
    expect(layer.windowDrawings('2026-10-15', '2026-10-15').map(drawing => drawing.id)).toEqual(['dw_u']);
  });

  it('stránkování nepřeskočí řádky se stejným updated_at', async () => {
    const stamp = '2026-10-17T07:00:00.000Z';
    for (let index = 0; index < 650; index += 1) {
      const id = `dw_${String(index).padStart(4, '0')}`;
      server.rows.set(id, {
        id, day: '2026-10-15', start_time: new Date(T * 1_000).toISOString(), end_time: new Date((T + 600) * 1_000).toISOString(),
        carry_forward: false, drawing: line(id), edited_at: stamp, deleted_at: null, updated_at: stamp,
      });
    }
    const layer = await start();
    expect(layer.windowDrawings('2026-10-15', '2026-10-15')).toHaveLength(650);
  });

  it('převod starých kreseb: server vyhraje, nové se přidají', async () => {
    server.rows.set('dw_a', {
      id: 'dw_a', day: '2026-10-15', start_time: new Date(T * 1_000).toISOString(), end_time: new Date((T + 600) * 1_000).toISOString(),
      carry_forward: false, drawing: line('dw_a', T, 31_000), edited_at: '2026-10-16T10:00:00Z', deleted_at: '2026-10-16T10:00:00Z', updated_at: '2026-10-16T10:00:00Z',
    });
    const layer = await start();
    // dw_a je ve vrstvě (smazaná jinde) — převod ji nevzkřísí; dw_b přibude.
    expect(layer.importDrawingsIntoLayer([line('dw_a'), line('dw_b')])).toBe(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(server.rows.get('dw_a')?.deleted_at).not.toBeNull();
    expect(server.rows.get('dw_b')?.deleted_at).toBeNull();
  });

  it('vadný řádek se odloží a nezablokuje ostatní', async () => {
    server.rejectIds.add('dw_bad');
    const layer = await start();
    layer.importDrawingsIntoLayer([line('dw_ok'), line('dw_bad')]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(server.rows.has('dw_ok')).toBe(true);
    expect(server.rows.has('dw_bad')).toBe(false);
    const before = server.upserts.length;
    await vi.advanceTimersByTimeAsync(120_000);
    // Odložený řádek se neposílá dokola.
    expect(server.upserts.length).toBe(before);
  });

  it('odhlášený graf do vrstvy nezapisuje', async () => {
    const layer = await start();
    server.authCallback?.('SIGNED_OUT', null);
    await vi.advanceTimersByTimeAsync(10);
    const kv = layer.drawingLayerKV('2026-10-15', '2026-10-15');
    kv.set('x', JSON.stringify([line('dw_z')]));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(server.rows.has('dw_z')).toBe(false);
  });
});
