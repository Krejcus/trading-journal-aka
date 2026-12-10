import { useEffect, useRef } from 'react';
import { noteLiveChartUpdate, noteLivePanel, noteTickToPaint } from '../lib/liveSmoothnessMeter';
import type { Bar } from '@getcandlekit/charts';
import type { ChartViewApi } from '@getcandlekit/charts/react';
import { LIVE_CANDLE_MAX_GAP_SEC, planLiveCandleUpdate, type LiveCandleFeed } from '../lib/liveCandleFeed';
import { followLiveEdge, type LiveFollowMemory } from '../lib/liveChartFollow';
import { timeframeMinutes, type MarketCandle, type MarketTimeframe } from '../services/marketData';
import { perfDuration } from '../lib/perfTrace';
import { notifyLiveLegend } from '../lib/liveLegend';
import { subscribeAppForeground } from '../lib/appForeground';

/**
 * Napojí živou svíčku na grafy: při každé změně zdroje (nejvýš 1× za snímek)
 * přepíše jejich poslední bar přímo v grafu — mimo React, bez překreslení
 * stránky. Jen zobrazení: data grafu (`rawCandles`) ani nic uloženého se
 * nemění; další obnova dat svíčku přepíše a hook ji hned vrátí. Když živá
 * cena zmizí (stojí, kanál vypnut), graf po krátké výdrži vrátí přesně svá data —
 * stará „živá“ svíčka nesmí zůstat nakreslená jako skutečná (INV-UI-01).
 */

/**
 * Výdrž živé svíčky bez ceny (INV-UI-01, stabilizace zobrazení; jen graf, nic neautorizuje).
 * Soubor workeru je až o minutu starší: okamžitý návrat na něj při návratu appky z pozadí
 * nebo při krátkém výpadku kanálu svíčku viditelně přehodil a pak znovu vrátil.
 */
export const LIVE_CANDLE_REVERT_GRACE_MS = 30_000;

export interface LiveCandleTarget {
  api: ChartViewApi | null;
  root: string;
  timeframe: MarketTimeframe;
  /** 1m svíčky, ze kterých graf skládá svůj timeframe. */
  rawCandles: readonly MarketCandle[];
}

type ChartController = ChartViewApi['controller'];

/** Co živá svíčka v grafu změnila — aby šlo vrátit přesně data grafu. */
export interface LiveCandleDrawn {
  appended: Set<number>;
  originals: Map<number, Bar>;
  last: string | null;
  /** Naposled nakreslené živé bary podle času — pro přenos přes výměnu dat. */
  bars: Map<number, Bar>;
  /** Kdy naposled přišla živá cena (nebo se appka vrátila z pozadí); odtud běží výdrž. */
  lastLiveAt: number;
  /** Trh nakreslených barů: výdrž se nikdy nepřenese na jiný symbol. */
  root?: string;
}

const emptyDrawn = (now = Date.now()): LiveCandleDrawn => ({ appended: new Set(), originals: new Map(), last: null, bars: new Map(), lastLiveAt: now });

/** Návrat appky z pozadí: výdrž běží od teď, čas v pozadí se nepočítá. */
export function restartLiveCandleGrace(drawnByController: Map<ChartController, LiveCandleDrawn>, now = Date.now()): void {
  drawnByController.forEach(drawn => { drawn.lastLiveAt = now; });
}

/** Vrátí graf na jeho data (odebere připsané bary, obnoví přepsané). */
export function revertLiveCandle(controller: ChartController, drawn: LiveCandleDrawn): void {
  try {
    const bars = controller.getBars()
      .filter(bar => !drawn.appended.has(bar.ts))
      .map(bar => drawn.originals.get(bar.ts) ?? bar);
    // Záběr nechat přesně, jak je — knihovna by při setData držela pravý okraj.
    const timeScale = controller.getChart().timeScale();
    const range = timeScale.getVisibleLogicalRange();
    controller.setData(bars);
    notifyLiveLegend(controller);
    if (range) timeScale.setVisibleLogicalRange({ from: range.from, to: range.to });
  } catch {
    // Graf už neexistuje.
  }
}

export function applyLiveCandle(
  feed: LiveCandleFeed,
  target: LiveCandleTarget,
  drawnByController: Map<ChartController, LiveCandleDrawn>,
  /** Jak dlouho držet nakreslenou svíčku bez živé ceny; 0 = hned zpět na data. */
  revertGraceMs = 0,
  now = Date.now(),
): boolean {
  const api = target.api;
  if (!api) return false;
  try {
    const controller = api.controller;
    const drawn = drawnByController.get(controller);
    const live = feed.current(target.root);
    if (!live) {
      noteLivePanel(target.timeframe, 'nolive');
      if (drawn && (drawn.root == null || drawn.root === target.root) && now - drawn.lastLiveAt < revertGraceMs) return false;
      if (drawn) {
        drawnByController.delete(controller);
        revertLiveCandle(controller, drawn);
      }
      return false;
    }
    // Data grafu končí víc než minutu před živou svíčkou: dotáhnout soubor hned, ne až v další fázi.
    // Před plánem a z 1m dat: plán umí svíčku odmítnout a `lastBar` po připsání živé díru nepozná.
    const lastDataTime = target.rawCandles.at(-1)?.time;
    if (lastDataTime != null && live.time - lastDataTime > 60) feed.requestData?.();
    const lastBar = controller.getBars().at(-1);
    const lagSec = lastBar ? live.time - lastBar.ts / 1_000 : undefined;
    const bar = planLiveCandleUpdate({
      lastBar, live, timeframe: target.timeframe, rawCandles: target.rawCandles, widenJump: feed.contractMatchesData?.() === true,
      onSkip: reason => noteLivePanel(target.timeframe, reason, lagSec),
    });
    if (!bar || !lastBar) return false;
    // Beze změny baru nic nepřekreslovat (emit storu jen s čítači, heartbeat).
    const signature = `${bar.time}:${bar.open}:${bar.high}:${bar.low}:${bar.close}:${bar.volume}`;
    const state = drawn ?? emptyDrawn(now);
    state.lastLiveAt = now;
    state.root = target.root;
    if (state.last === signature) { noteLivePanel(target.timeframe, 'same', lagSec); return false; }
    const ts = bar.time * 1_000;
    let written: Bar = { ts, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume };
    if (lastBar.ts === ts) {
      if (!state.originals.has(ts) && !state.appended.has(ts)) state.originals.set(ts, { ...lastBar });
      // Vyšší timeframe: bar dat už obsahuje dokončené minuty, které
      // `rawCandles` cíle ještě nemusí znát (cíle jdou ve workspace o
      // commit později) — rozsah z dat se nesmí ztratit. U KAŽDÉHO ticku,
      // ne jen u prvního: jinak druhý tick knot baru zkrátil a svíčka
      // poskakovala mezi daty a živou cenou (9. 12. 2026, 5m/15m).
      const original = state.originals.get(ts);
      if (original && timeframeMinutes(target.timeframe) !== 1) {
        written = { ...written, open: original.open, high: Math.max(written.high, original.high), low: Math.min(written.low, original.low) };
      }
    } else {
      state.appended.add(ts);
    }
    controller.updateBar(written);
    notifyLiveLegend(controller);
    state.bars.set(ts, written);
    state.last = signature;
    drawnByController.set(controller, state);
    noteLivePanel(target.timeframe, 'drawn', lagSec);
    return true;
  } catch (error) {
    // Graf se právě přestavuje (jiný timeframe, nová data).
    noteLivePanel(target.timeframe, 'error', undefined, error instanceof Error ? error.message : String(error));
    return false;
  }
}

/**
 * Nová data ještě nemají dokončené živé bary: na přelomu minuty server minutu
 * dodá až za desítky sekund a jeho poslední bar bývá nedokončený (naměřeno
 * 28. 10.: minuta 12:18 v datech s low o 5,75 bodu výš než skutečné, opravená
 * až další obnovou). Živé bary od posledního baru dat dál se proto vrátí —
 * jinak by v grafu chyběla svíčka nebo se zkrátil knot a FVG z nich
 * přeskakovalo. Poslední bar dat přebije živý jen na 1m (vyšší timeframe
 * skládá bar z minut dat). Jen navazující bary a jen při živé ceně; záznam
 * je vrací na data při výpadku ceny, data vyhrají, jakmile mají novější bar
 * (INV-UI-01).
 */
function carryFinishedLiveBars(
  feed: LiveCandleFeed,
  target: LiveCandleTarget,
  controller: ChartController,
  previous: LiveCandleDrawn,
  drawnByController: Map<ChartController, LiveCandleDrawn>,
  revertGraceMs = 0,
  now = Date.now(),
): void {
  try {
    // Ve výdrži (návrat z pozadí, krátký výpadek) bary zůstávají; po ní se graf vrátí na data.
    if (!feed.current(target.root) && (now - previous.lastLiveAt >= revertGraceMs || previous.root !== target.root)) return;
    const dataLast = controller.getBars().at(-1);
    if (!dataLast) return;
    const minutes = timeframeMinutes(target.timeframe);
    if (!Number.isFinite(minutes)) return;
    const replaceLast = minutes === 1;
    const carried = [...previous.bars.values()]
      .filter(bar => bar.ts > dataLast.ts || (replaceLast && bar.ts === dataLast.ts))
      .sort((a, b) => a.ts - b.ts);
    if (!carried.length) return;
    const maxStep = (minutes * 60 + LIVE_CANDLE_MAX_GAP_SEC) * 1_000;
    const state = emptyDrawn(previous.lastLiveAt);
    state.root = target.root;
    let lastTs = dataLast.ts;
    for (const bar of carried) {
      if (bar.ts === dataLast.ts) {
        const written = { ...bar, volume: dataLast.volume ?? bar.volume };
        state.originals.set(bar.ts, { ...dataLast });
        controller.updateBar(written);
        state.bars.set(bar.ts, written);
        continue;
      }
      if (bar.ts - lastTs > maxStep) break;
      controller.updateBar(bar);
      state.appended.add(bar.ts);
      state.bars.set(bar.ts, bar);
      lastTs = bar.ts;
    }
    if (state.bars.size) drawnByController.set(controller, state);
  } catch {
    // Graf se právě přestavuje.
  }
}

/**
 * Graf nastavil data znovu (obnova dat, `setData`) a živou svíčku tím zahodil:
 * záznam změn pro něj neplatí. Svíčka se vrátí hned v témže kroku — počkat na
 * další snímek znamenalo, že graf aspoň na snímek ukázal data bez ní a svíčka
 * i FVG z ní problikly. `active` je vypnuté, když se grafy vrací na data
 * (vypnutý feed) — návrat dat svíčku zpátky kreslit nesmí. `afterReset` běží
 * po vrácení svíčky (posun záběru za novými svíčkami).
 */
export function bindLiveCandleDataResets(
  feed: LiveCandleFeed,
  targets: () => readonly LiveCandleTarget[],
  drawnByController: Map<ChartController, LiveCandleDrawn>,
  active: () => boolean,
  afterReset?: () => void,
  revertGraceMs = 0,
): () => void {
  const offs = targets().map(target => {
    const controller = target.api?.controller;
    if (!controller) return () => undefined;
    return controller.bus.on('data', () => {
      const previous = drawnByController.get(controller);
      drawnByController.delete(controller);
      if (!active()) return;
      const current = targets().find(item => item.api?.controller === controller) ?? target;
      if (previous) carryFinishedLiveBars(feed, current, controller, previous, drawnByController, revertGraceMs);
      applyLiveCandle(feed, current, drawnByController, revertGraceMs);
      afterReset?.();
    });
  });
  return () => offs.forEach(off => off());
}

/**
 * Nové cíle (jiná data, jiný graf): přepočítat živou svíčku s nimi. Záznam
 * změn grafů, které zůstaly, platí dál — jejich data mění jen `setData`
 * (viz `bindLiveCandleDataResets`). Smazat ho by po výpadku ceny nechalo
 * živou svíčku nakreslenou jako skutečnou (INV-UI-01). Graf, který z cílů
 * vypadl, se vrátí na svá data (zrušený graf návrat tiše přeskočí).
 */
export function refreshLiveCandleTargets(targets: readonly LiveCandleTarget[], drawnByController: Map<ChartController, LiveCandleDrawn>): void {
  const controllers = new Set(targets.map(target => target.api?.controller).filter(Boolean));
  drawnByController.forEach((drawn, controller) => {
    if (controllers.has(controller)) {
      drawn.last = null;
      return;
    }
    drawnByController.delete(controller);
    revertLiveCandle(controller, drawn);
  });
}

// Identita grafu a jeho dat: nová data (i se stejnou délkou) graf nastaví znovu.
const objectIds = new WeakMap<object, number>();
let nextObjectId = 1;
const objectId = (value: object | null) => {
  if (!value) return 0;
  let id = objectIds.get(value);
  if (!id) {
    id = nextObjectId++;
    objectIds.set(value, id);
  }
  return id;
};

/**
 * `followEdge` (LIVE → Graf): záběr jede za novými svíčkami a drží odstup od
 * pravého okraje, viz `lib/liveChartFollow`.
 */
export function useLiveCandleBinding(
  feed: LiveCandleFeed | null,
  targets: readonly LiveCandleTarget[],
  options: { followEdge?: boolean } = {},
): void {
  const targetsRef = useRef(targets);
  targetsRef.current = targets;
  const followEdgeRef = useRef(Boolean(options.followEdge));
  followEdgeRef.current = Boolean(options.followEdge);
  const scheduleRef = useRef<() => void>(() => undefined);
  const scheduleFollowRef = useRef<() => void>(() => undefined);
  const drawnRef = useRef(new Map<ChartController, LiveCandleDrawn>());
  const activeFeedRef = useRef<LiveCandleFeed | null>(null);
  // Graf, který uživatel právě drží myší, se pod rukou neposouvá.
  const pressedRef = useRef<EventTarget | null>(null);
  useEffect(() => {
    if (!options.followEdge) return undefined;
    const press = (event: PointerEvent) => { pressedRef.current = event.target; };
    const release = () => { pressedRef.current = null; };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    return () => {
      pressedRef.current = null;
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
    };
  }, [options.followEdge]);
  useEffect(() => {
    if (!feed) return;
    activeFeedRef.current = feed;
    const drawnByController = drawnRef.current;
    let frame = 0;
    let followFrame = 0;
    let metricFrame = 0;
    let scheduledAt = 0;
    let lastPaintMetricAt = -Infinity;
    let followMemory: LiveFollowMemory = new WeakMap();
    const held = (element: HTMLElement) => {
      const pressed = pressedRef.current;
      return pressed instanceof Node && element.contains(pressed);
    };
    const follow = () => {
      followFrame = 0;
      if (!followEdgeRef.current || activeFeedRef.current !== feed) return;
      for (const target of targetsRef.current) followLiveEdge(target.api, target.timeframe, followMemory, held);
    };
    // Až po vykreslení grafu: knihovna změny záběru (i vrácení záběru po
    // obnově dat, `dataViewportRef` v CandleKitTradeChart) jen řadí a provede
    // je při kreslení. Snímek grafu je zaregistrovaný dřív, takže tenhle
    // doběhne po něm a čte záběr, který na obrazovce opravdu je.
    const scheduleFollow = () => {
      if (followEdgeRef.current && !followFrame) followFrame = window.requestAnimationFrame(follow);
    };
    scheduleFollowRef.current = scheduleFollow;
    const apply = () => {
      frame = 0;
      let updated = false;
      for (const target of targetsRef.current) updated = applyLiveCandle(feed, target, drawnByController, LIVE_CANDLE_REVERT_GRACE_MS) || updated;
      if (updated) noteLiveChartUpdate();
      const appliedAt = performance.now();
      if (updated && appliedAt - lastPaintMetricAt >= 500) {
        lastPaintMetricAt = appliedAt;
        const startedAt = scheduledAt;
        metricFrame = window.requestAnimationFrame(() => {
          metricFrame = 0;
          perfDuration('live:chart:tick-to-paint', performance.now() - startedAt);
          noteTickToPaint(performance.now() - startedAt);
        });
      }
      scheduleFollow();
    };
    const schedule = () => {
      if (!frame) {
        scheduledAt = performance.now();
        frame = window.requestAnimationFrame(apply);
      }
    };
    scheduleRef.current = schedule;
    const unsubscribe = feed.subscribe(schedule);
    // Konec výdrže nemusí nic ohlásit (kanál mlčí), a návrat z pozadí ji začíná znovu.
    const graceTimer = window.setInterval(schedule, 5_000);
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      restartLiveCandleGrace(drawnByController);
      schedule();
    };
    document.addEventListener('visibilitychange', onVisible);
    // WKWebView `visibilitychange` po návratu nemusí poslat (`lib/appForeground.ts`).
    const offForeground = subscribeAppForeground(foreground => {
      if (!foreground) return;
      restartLiveCandleGrace(drawnByController);
      schedule();
    });
    schedule();
    return () => {
      activeFeedRef.current = null;
      unsubscribe();
      window.clearInterval(graceTimer);
      offForeground();
      document.removeEventListener('visibilitychange', onVisible);
      if (frame) window.cancelAnimationFrame(frame);
      if (followFrame) window.cancelAnimationFrame(followFrame);
      if (metricFrame) window.cancelAnimationFrame(metricFrame);
      scheduleRef.current = () => undefined;
      scheduleFollowRef.current = () => undefined;
      followMemory = new WeakMap();
      // Feed vypnut (přehrávání, konec dne): grafy zpět na jejich data.
      drawnByController.forEach((drawn, controller) => revertLiveCandle(controller, drawn));
      drawnByController.clear();
    };
  }, [feed]);
  // Nový graf nebo nová data: překreslit živou svíčku hned, ne až s další cenou.
  const key = targets.map(target => `${objectId(target.api)}:${target.root}:${target.timeframe}:${objectId(target.rawCandles)}`).join('|');
  useEffect(() => {
    refreshLiveCandleTargets(targetsRef.current, drawnRef.current);
    scheduleRef.current();
  }, [feed, key]);
  // Odběr jen podle grafů, ne podle dat: React ruší efekty celého stromu dřív,
  // než graf (potomek) nastaví nová data — odběr navázaný na data by u
  // `setData` ve stejném commitu chyběl.
  const chartsKey = targets.map(target => objectId(target.api?.controller ?? null)).join('|');
  useEffect(() => {
    if (!feed) return undefined;
    return bindLiveCandleDataResets(
      feed,
      () => targetsRef.current,
      drawnRef.current,
      () => activeFeedRef.current === feed,
      () => scheduleFollowRef.current(),
      LIVE_CANDLE_REVERT_GRACE_MS,
    );
  }, [feed, chartsKey]);
}
