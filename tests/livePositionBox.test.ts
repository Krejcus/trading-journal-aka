import { describe, expect, it, vi } from 'vitest';
import { createLivePositionBoxFollower, endedBoxPoints, LIVE_BOX_MAX_AGE_SECONDS, pickLivePositionBox, stretchedBoxPoints, type LiveBoxLink } from '../lib/livePositionBox';
import { ChartWorkspaceHistory, withoutChartHistory } from '../services/chartWorkspaceHistory';
import { createLiveExitAlertDetector } from '../lib/liveExitAlerts';
import { parseLiveChartAutomation } from '../services/liveChartAutomation';

const NOW = 1_800_000_000;
const box = (id: string, tool: string, entry: number, target: number, stop: number, time = NOW - 600, style: Record<string, unknown> = {}) => ({
  id,
  tool,
  style,
  points: [{ time, price: entry }, { time: time + 360, price: target }, { time: time + 360, price: stop }],
}) as never;

describe('pickLivePositionBox', () => {
  const long = { side: 'long' as const, entry: 100 };
  it('bere box stejného směru se vstupem mezi SL a TP', () => {
    const picked = pickLivePositionBox([box('short', 'ShortPosition', 100, 90, 110), box('long', 'LongPosition', 99, 120, 90)], long, NOW);
    expect((picked as unknown as { id: string }).id).toBe('long');
  });
  it('vstup mimo box, ukončený, automatický a starý box se nepoužijí', () => {
    expect(pickLivePositionBox([box('a', 'LongPosition', 150, 170, 140)], long, NOW)).toBeNull();
    expect(pickLivePositionBox([box('a', 'LongPosition', 99, 120, 90, NOW - 600, { liveEndedAt: NOW - 300 })], long, NOW)).toBeNull();
    expect(pickLivePositionBox([box('auto-1', 'LongPosition', 99, 120, 90)], long, NOW)).toBeNull();
    expect(pickLivePositionBox([box('a', 'LongPosition', 99, 120, 90, NOW - LIVE_BOX_MAX_AGE_SECONDS - 1)], long, NOW)).toBeNull();
  });
  it('z více boxů vyhraje nejbližší vstup, při shodě novější', () => {
    const near = box('near', 'LongPosition', 100, 120, 90);
    const far = box('far', 'LongPosition', 95, 120, 90);
    expect((pickLivePositionBox([far, near], long, NOW) as unknown as { id: string }).id).toBe('near');
    const newer = box('newer', 'LongPosition', 100, 120, 90, NOW - 60);
    expect((pickLivePositionBox([near, newer], long, NOW) as unknown as { id: string }).id).toBe('newer');
  });
});

describe('okraj boxu', () => {
  const points = [{ time: 1000, price: 100 }, { time: 1360, price: 120 }, { time: 1360, price: 90 }] as never[];
  it('roste s pozicí, plánovanou šířku nezkrátí a ceny nemění', () => {
    expect(stretchedBoxPoints(points, 1300)).toBeNull();
    const next = stretchedBoxPoints(points, 1500)! as { time: number; price: number }[];
    expect(next.map(point => point.time)).toEqual([1000, 1500, 1500]);
    expect(next.map(point => point.price)).toEqual([100, 120, 90]);
  });
  it('zavření okraj nastaví přesně, i kratší než plán, ale nikdy před vstup', () => {
    expect((endedBoxPoints(points, 1200)! as { time: number }[]).map(point => point.time)).toEqual([1000, 1200, 1200]);
    expect(endedBoxPoints(points, 900)).toBeNull();
    expect(endedBoxPoints(points, 1360)).toBeNull();
  });
});

describe('createLiveExitAlertDetector', () => {
  const t = 1_800_000_000_000;
  const exit = (id: string, exitReason: 'sl' | 'tp' | 'manual', at = t) => ({ id, kind: 'exit', at, exitReason });
  it('první seznam mlčí, nový zásah zazní jednou', () => {
    const detector = createLiveExitAlertDetector();
    expect(detector.step({ now: t, active: true, events: [exit('old', 'sl')] })).toBeNull();
    const events = [exit('old', 'sl'), exit('new', 'tp')];
    expect(detector.step({ now: t, active: true, events })).toBe('tp');
    expect(detector.step({ now: t, active: true, events })).toBeNull();
  });
  it('událost opravená z manual na SL zazní až po opravě', () => {
    const detector = createLiveExitAlertDetector();
    detector.step({ now: t, active: true, events: [] });
    expect(detector.step({ now: t, active: true, events: [exit('a', 'manual')] })).toBeNull();
    expect(detector.step({ now: t + 800, active: true, events: [exit('a', 'sl')] })).toBe('sl');
  });
  it('ruční zavření, staré události a doba vypnutí mlčí', () => {
    const detector = createLiveExitAlertDetector();
    detector.step({ now: t, active: true, events: [] });
    expect(detector.step({ now: t, active: true, events: [exit('m', 'manual')] })).toBeNull();
    expect(detector.step({ now: t + 31_000, active: true, events: [exit('stale', 'sl', t)] })).toBeNull();
    expect(detector.step({ now: t, active: false, events: [exit('off', 'tp')] })).toBeNull();
    expect(detector.step({ now: t, active: true, events: [exit('off', 'tp')] })).toBeNull();
  });
});

describe('parseLiveChartAutomation', () => {
  it('výchozí stav a poškozená data', () => {
    expect(parseLiveChartAutomation(null)).toEqual({ boxFollow: true, fillTone: null, slTone: null, tpTone: null, limitDll: true, limitMll: true, riskWindows: true, riskState: true, riskZones: true, newsLines: true, newsImpact: 'medium', newsMarker: 'label', autoSnapshots: true });
    expect(parseLiveChartAutomation('{')).toEqual({ boxFollow: true, fillTone: null, slTone: null, tpTone: null, limitDll: true, limitMll: true, riskWindows: true, riskState: true, riskZones: true, newsLines: true, newsImpact: 'medium', newsMarker: 'label', autoSnapshots: true });
  });
  it('neznámý tón zahodí, známý a vlastní nechá', () => {
    expect(parseLiveChartAutomation(JSON.stringify({ boxFollow: false, fillTone: 'confirmation_002', slTone: 'nic', tpTone: 'confirmation_001' })))
      .toEqual({ boxFollow: false, fillTone: 'confirmation_002', slTone: null, tpTone: 'confirmation_001', limitDll: true, limitMll: true, riskWindows: true, riskState: true, riskZones: true, newsLines: true, newsImpact: 'medium', newsMarker: 'label', autoSnapshots: true });
    expect(parseLiveChartAutomation(JSON.stringify({ limitDll: false })).limitDll).toBe(false);
    expect(parseLiveChartAutomation(JSON.stringify({ slTone: 'custom:abc' })).slTone).toBe('custom:abc');
  });
});

const START = Date.UTC(2026, 10, 9, 15, 0, 30);
const minute = (ms: number) => Math.floor(ms / 60_000) * 60;
const longBox = () => {
  const time = minute(START) - 60;
  return { id: 'box', tool: 'LongPosition', style: {} as Record<string, unknown>, points: [{ time, price: 100 }, { time: time + 120, price: 120 }, { time: time + 120, price: 90 }] };
};
const OPEN = { key: 'open', summary: { kind: 'position', side: 'long', entry: 101 } } as never;
const FLAT = { key: 'none', summary: null } as never;
const UNVERIFIED = { key: 'issue:Pozice neověřené', summary: null } as never;

function follow(box: ReturnType<typeof longBox>) {
  let link: LiveBoxLink | null = null;
  const follower = createLivePositionBoxFollower({
    readLink: () => link,
    writeLink: value => { link = value; },
    silently: change => change(),
  });
  const engine = {
    getDrawings: () => [box],
    setPoints: (_id: string, points: unknown) => { box.points = points as typeof box.points; },
    setStyle: (_id: string, patch: never) => { box.style = { ...box.style, ...(patch as object) }; },
  };
  const panes = [{ engine, since: START }];
  return {
    link: () => link,
    step: (position: never, at: number, target = 'group', events?: { kind: string; at: number }[]) => follower.step({ now: at, position, target, events, panes }),
  };
}

describe('createLivePositionBoxFollower', () => {
  it('roste s pozicí a skončí s jejím zavřením', () => {
    const box = longBox();
    const run = follow(box);
    const during = START + 5 * 60_000;
    run.step(OPEN, during);
    expect(box.points[1].time).toBe(minute(during));
    expect(box.points[2].time).toBe(minute(during));
    const closed = during + 2 * 60_000;
    run.step(FLAT, closed);
    expect(box.points[1].time).toBe(minute(closed));
    expect(box.style.liveEndedAt).toBe(minute(closed));
    expect(run.link()).toBeNull();
    run.step(FLAT, closed + 5 * 60_000);
    expect(box.points[1].time).toBe(minute(closed));
  });

  it('neověřený stav box neukončí a po ověření roste dál', () => {
    const box = longBox();
    const run = follow(box);
    run.step(OPEN, START + 60_000);
    run.step(UNVERIFIED, START + 3 * 60_000);
    expect(box.style.liveEndedAt).toBeUndefined();
    run.step(OPEN, START + 4 * 60_000);
    expect(box.points[1].time).toBe(minute(START + 4 * 60_000));
  });

  it('přepnutí pohledu na účet bez pozice není zavření', () => {
    const box = longBox();
    const run = follow(box);
    run.step(OPEN, START + 60_000);
    run.step(FLAT, START + 2 * 60_000, '123');
    expect(box.style.liveEndedAt).toBeUndefined();
    run.step(FLAT, START + 3 * 60_000);
    expect(box.style.liveEndedAt).toBeDefined();
  });

  it('čas zavření z události jen čerstvé, stará událost je z minulého obchodu', () => {
    const fresh = longBox();
    const runFresh = follow(fresh);
    const at = START + 10 * 60_000;
    runFresh.step(OPEN, at);
    runFresh.step(FLAT, at + 60_000, 'group', [{ kind: 'exit', at: at - 30_000 }]);
    expect(fresh.points[1].time).toBe(minute(at - 30_000));
    const stale = longBox();
    const runStale = follow(stale);
    runStale.step(OPEN, at);
    runStale.step(FLAT, at + 60_000, 'group', [{ kind: 'exit', at: at - 600_000 }]);
    expect(stale.points[1].time).toBe(minute(at + 60_000));
  });

  it('otočení pozice ukončí starý box a nový long box se nepoužije pro short', () => {
    const box = longBox();
    const run = follow(box);
    run.step(OPEN, START + 60_000);
    run.step({ key: 'flip', summary: { kind: 'position', side: 'short', entry: 101 } } as never, START + 2 * 60_000);
    expect(box.style.liveEndedAt).toBeDefined();
    expect(run.link()).toBeNull();
  });

  it('čekající příkaz bez vazby na box nic nedělá', () => {
    const box = longBox();
    const run = follow(box);
    const edge = box.points[1].time;
    run.step({ key: 'p', summary: { kind: 'pending', side: 'long', entry: 101 } } as never, START + 10 * 60_000);
    expect(box.points[1].time).toBe(edge);
    expect(box.style.liveEndedAt).toBeUndefined();
  });
});

describe('withoutChartHistory', () => {
  it('programová změna kresby nezabere krok Zpět, uživatelská ano', () => {
    vi.useFakeTimers();
    const listeners = new Set<() => void>();
    const drawings = [longBox()];
    const engine = {
      getDrawings: () => drawings,
      onChange: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    };
    const history = new ChartWorkspaceHistory();
    history.updatePanels(new Map([['day', { drawingEngine: engine, chartApi: null }]]) as never);
    withoutChartHistory(() => {
      drawings[0] = { ...drawings[0], points: drawings[0].points.map(point => ({ ...point, time: point.time + 60 })) };
      listeners.forEach(listener => listener());
    });
    vi.advanceTimersByTime(5_000);
    expect(history.getState().canUndo).toBe(false);
    drawings[0] = { ...drawings[0], points: drawings[0].points.map(point => ({ ...point, price: point.price + 1 })) };
    listeners.forEach(listener => listener());
    vi.advanceTimersByTime(5_000);
    expect(history.getState().canUndo).toBe(true);
    vi.useRealTimers();
  });
});

describe('vazba boxu podle cíle (8. 12. 2026)', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
  };
  it('stará vazba jiného cíle neblokuje protahování v pohledu na skupinu', async () => {
    const { readLiveBoxLink, writeLiveBoxLink } = await import('../hooks/useLivePositionBoxFollow');
    const storage = memory();
    storage.setItem('at:live:position-box-link', JSON.stringify({ id: 'old', target: 'ACC-1', side: 'long' }));
    expect(readLiveBoxLink(storage, 'group')).toBeNull();
    writeLiveBoxLink(storage, 'group', { id: 'new', target: 'group', side: 'short' });
    expect(readLiveBoxLink(storage, 'group')).toEqual({ id: 'new', target: 'group', side: 'short' });
    // Původní cíl si svou vazbu převezme (box pak ukončí sám).
    expect(readLiveBoxLink(storage, 'ACC-1')).toEqual({ id: 'old', target: 'ACC-1', side: 'long' });
    expect(storage.data.has('at:live:position-box-link')).toBe(false);
    writeLiveBoxLink(storage, 'group', null);
    expect(readLiveBoxLink(storage, 'group')).toBeNull();
    expect(readLiveBoxLink(storage, 'ACC-1')?.id).toBe('old');
  });
});

describe('automatický box pozice bez nakresleného boxu (8. 12. 2026)', async () => {
  const { liveAutoBoxPrices, liveBoxLevel, liveBoxExtremes } = await import('../lib/livePositionBox');
  const row = (patch: Record<string, unknown> = {}) => ({ ordersVerified: true, stopCoverage: 0, targetCoverage: 0, ...patch });
  const summaryOf = (patch: Record<string, unknown> = {}) => ({
    kind: 'position', side: 'long', quantity: 2, entry: 100, mark: 101, stop: 95, target: 110,
    rows: [row({ stopCoverage: 2, targetCoverage: 2 })], ...patch,
  });

  it('úroveň: cena, ověřeně chybí, neznámá (neověřené příkazy nebo víc cen)', () => {
    expect(liveBoxLevel(summaryOf() as never, 'stop')).toEqual({ price: 95 });
    expect(liveBoxLevel(summaryOf({ target: null, rows: [row({ stopCoverage: 2 })] }) as never, 'target')).toBe('absent');
    expect(liveBoxLevel(summaryOf({ target: null, rows: [row({ targetCoverage: 2 })] }) as never, 'target')).toBe('unknown');
    expect(liveBoxLevel(summaryOf({ target: null, rows: [row({ ordersVerified: false })] }) as never, 'target')).toBe('unknown');
    expect(liveBoxLevel(summaryOf({ target: null, unverified: true, rows: [row()] }) as never, 'target')).toBe('unknown');
  });

  it('bez SL i TP se nezakládá; bez TP zelená = nejlepší cena, bez SL červená = nejhorší', () => {
    const base = { side: 'long' as const, entry: 100, high: 104, low: 98, tickSize: 0.25, previous: null };
    expect(liveAutoBoxPrices({ ...base, stop: 'absent', target: 'absent' })).toBeNull();
    expect(liveAutoBoxPrices({ ...base, stop: { price: 95 }, target: 'absent' })).toEqual({ target: 104, stop: 95 });
    expect(liveAutoBoxPrices({ ...base, stop: 'absent', target: { price: 110 } })).toEqual({ target: 110, stop: 98 });
    // Cena zatím nešla do zisku: tick od vstupu.
    expect(liveAutoBoxPrices({ ...base, high: 99, stop: { price: 95 }, target: 'absent' })).toEqual({ target: 100.25, stop: 95 });
    expect(liveAutoBoxPrices({ ...base, side: 'short', stop: { price: 105 }, target: 'absent' })).toEqual({ target: 98, stop: 105 });
  });

  it('SL v zisku (BE+) a neznámá úroveň drží dřívější cenu boxu', () => {
    const base = { side: 'long' as const, entry: 100, high: 104, low: 98, tickSize: 0.25, previous: { target: 110, stop: 95 } };
    expect(liveAutoBoxPrices({ ...base, stop: { price: 101 }, target: { price: 112 } })).toEqual({ target: 112, stop: 95 });
    expect(liveAutoBoxPrices({ ...base, stop: 'unknown', target: 'unknown' })).toEqual({ target: 110, stop: 95 });
  });

  it('nejlepší / nejhorší cena bere jen svíčky celé po vstupu a cenu trhu', () => {
    const bars = [{ time: 60, high: 200, low: 1 }, { time: 120, high: 103, low: 99 }, { time: 180, high: 104, low: 99.5 }];
    expect(liveBoxExtremes(bars, 90, 101)).toEqual({ high: 104, low: 99 });
    expect(liveBoxExtremes([], 90, null)).toEqual({ high: null, low: null });
  });

  const autoPane = () => {
    const drawings: { id: string; tool: string; points: { time: number; price: number }[]; style: Record<string, unknown> }[] = [];
    let selected: string | null = 'user-line';
    let draft: unknown = null;
    const engine = {
      getDrawings: () => drawings,
      setPoints: (id: string, points: unknown) => { drawings.find(item => item.id === id)!.points = points as never; },
      setStyle: (id: string, patch: never) => { const item = drawings.find(entry => entry.id === id)!; item.style = { ...item.style, ...(patch as object) }; },
      commit: (drawing: never) => { drawings.push(drawing); selected = (drawing as { id: string }).id; },
      getDraft: () => draft,
      getActiveTool: () => null,
      getSelectedId: () => selected,
      select: (id: string | null) => { selected = id; },
      getDefaultStyle: () => ({}),
    };
    let bars = [{ time: minute(START) + 60, high: 103, low: 99.5 }];
    return { engine, drawings, selected: () => selected, setDraft: (value: unknown) => { draft = value; }, setBars: (value: typeof bars) => { bars = value; }, bars: () => bars };
  };
  const run = (pane: ReturnType<typeof autoPane>) => {
    let link: LiveBoxLink | null = null;
    const follower = createLivePositionBoxFollower({ readLink: () => link, writeLink: value => { link = value; }, silently: change => change() });
    return {
      link: () => link,
      step: (summary: Record<string, unknown> | null, at: number, events = [{ kind: 'entry', at: START }]) => follower.step({
        now: at, target: 'group', events, instrument: { tickSize: 0.25, pointValue: 2 },
        position: (summary ? { key: `k${at}`, summary } : { key: 'none', summary: null }) as never,
        panes: [{ engine: pane.engine, since: START - 60_000, bars: pane.bars }],
      }),
    };
  };

  it('Market bez boxu: box od vstupu se SL a TP, výběr uživatele zůstane, SL/TP jdou za čarami', () => {
    const pane = autoPane();
    const follow = run(pane);
    follow.step(summaryOf({ stop: null, target: null, rows: [row()] }), START + 30_000);
    expect(pane.drawings).toHaveLength(0);
    follow.step(summaryOf(), START + 60_000);
    expect(pane.drawings).toHaveLength(1);
    const box = pane.drawings[0];
    expect(box.id).toBe(`livebox-long-${minute(START)}-400`);
    expect(box.tool).toBe('LongPosition');
    expect(box.style.liveAuto).toBe(true);
    expect(box.points.map(point => point.price)).toEqual([100, 110, 95]);
    expect(box.points[0].time).toBe(minute(START));
    expect((box.style.position as { risk: number }).risk).toBe(2 * 5 * 2);
    expect(pane.selected()).toBe('user-line');
    expect(follow.link()?.id).toBe(box.id);
    // Přetažený SL a odebraný TP: zelená ukáže nejlepší cenu od vstupu.
    follow.step(summaryOf({ stop: 97, target: null, rows: [row({ stopCoverage: 2 })] }), START + 3 * 60_000);
    expect(box.points.map(point => point.price)).toEqual([100, 103, 97]);
    expect(box.points[1].time).toBe(minute(START + 3 * 60_000));
    pane.setBars([{ time: minute(START) + 60, high: 106, low: 99.5 }]);
    follow.step(summaryOf({ stop: 97, target: null, rows: [row({ stopCoverage: 2 })] }), START + 4 * 60_000);
    expect(box.points[1].price).toBe(106);
    follow.step(null, START + 5 * 60_000, [{ kind: 'entry', at: START }, { kind: 'exit', at: START + 5 * 60_000 - 10_000 }]);
    expect(box.style.liveEndedAt).toBeDefined();
    expect(follow.link()).toBeNull();
    // Nová pozice se stejným vstupem ve stejné minutě dostane vlastní box, ukončený zůstane.
    follow.step(summaryOf(), START + 6 * 60_000);
    expect(pane.drawings.map(item => item.id)).toEqual([box.id, `${box.id}-2`]);
    expect(box.style.liveEndedAt).toBeDefined();
  });

  it('nezakládá při rozkreslené kresbě, před načtením kreseb ani z neověřeného stavu', () => {
    const pane = autoPane();
    const follow = run(pane);
    pane.setDraft({ id: 'draft' });
    follow.step(summaryOf(), START + 60_000);
    expect(pane.drawings).toHaveLength(0);
    pane.setDraft(null);
    follow.step(summaryOf({ unverified: true }), START + 60_000);
    expect(pane.drawings).toHaveLength(0);
    const early = autoPane();
    const followEarly = run(early);
    followEarly.step(summaryOf(), START - 50_000);
    expect(early.drawings).toHaveLength(0);
    follow.step(summaryOf(), START + 60_000);
    expect(pane.drawings).toHaveLength(1);
  });

  it('smazaný automatický box se pro stejnou pozici znovu nezaloží', () => {
    const pane = autoPane();
    const follow = run(pane);
    follow.step(summaryOf(), START + 60_000);
    expect(pane.drawings).toHaveLength(1);
    pane.drawings.splice(0, 1);
    follow.step(summaryOf(), START + 2 * 60_000);
    follow.step(summaryOf(), START + 3 * 60_000);
    expect(pane.drawings).toHaveLength(0);
    expect(follow.link()?.dismissed).toBe(true);
    follow.step(null, START + 4 * 60_000);
    expect(follow.link()).toBeNull();
  });

  it('nakreslený box má přednost a jeho ceny se nemění', () => {
    const pane = autoPane();
    pane.drawings.push({ id: 'mine', tool: 'LongPosition', style: {}, points: [{ time: minute(START), price: 100 }, { time: minute(START) + 120, price: 120 }, { time: minute(START) + 120, price: 90 }] });
    const follow = run(pane);
    follow.step(summaryOf({ stop: 97 }), START + 5 * 60_000);
    expect(pane.drawings).toHaveLength(1);
    expect(pane.drawings[0].points.map(point => point.price)).toEqual([100, 120, 90]);
    expect(pane.drawings[0].points[1].time).toBe(minute(START + 5 * 60_000));
  });
});
