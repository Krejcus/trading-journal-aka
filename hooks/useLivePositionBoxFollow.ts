import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { ChartViewApi } from '@getcandlekit/charts/react';
import type { LiveChartPosition } from '../lib/liveChartPosition';
import { createLivePositionBoxFollower, type LiveBoxEngine, type LiveBoxInstrument, type LiveBoxLink } from '../lib/livePositionBox';
import { withoutChartHistory } from '../services/chartWorkspaceHistory';
import { getLiveChartAutomation, subscribeLiveChartAutomation } from '../services/liveChartAutomation';

const LINK_KEY = 'at:live:position-box-link';
const TICK_MS = 5_000;

const parseLink = (raw: string | null): LiveBoxLink | null => {
  try {
    const value = JSON.parse(raw ?? 'null') as LiveBoxLink | null;
    return value?.id && value.target && value.side ? value : null;
  } catch {
    return null;
  }
};
const localStore = (): Storage | null => { try { return window.localStorage; } catch { return null; } };
const keyOf = (target: string) => `${LINK_KEY}:${target}`;
/**
 * Vazba boxu se drží zvlášť pro každý cíl (skupina / účet). Dřív byla jedna společná: když pozice skončila
 * při pohledu na jiný cíl, vazba zůstala viset s cizím cílem a protahování se zastavilo natrvalo (8. 12. 2026).
 * Stará společná vazba se převezme jen pro svůj vlastní cíl.
 */
export const readLiveBoxLink = (storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, target: string): LiveBoxLink | null => {
  try {
    const own = parseLink(storage.getItem(keyOf(target)));
    if (own) return own.target === target ? own : null;
    const legacy = parseLink(storage.getItem(LINK_KEY));
    if (legacy && legacy.target === target) {
      storage.setItem(keyOf(target), JSON.stringify(legacy));
      storage.removeItem(LINK_KEY);
      return legacy;
    }
  } catch { /* bez úložiště */ }
  return null;
};
export const writeLiveBoxLink = (storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, target: string, link: LiveBoxLink | null) => {
  try {
    if (link) storage.setItem(keyOf(target), JSON.stringify(link));
    else storage.removeItem(keyOf(target));
  } catch { /* vazba platí jen do zavření */ }
};

/**
 * Drží position box s otevřenou pozicí a ukončí ho s ní (logika v
 * `lib/livePositionBox.ts`). Jen zobrazení. Vrací stabilní `register` pro okna grafu.
 */
export function useLivePositionBoxFollow(options: {
  position: LiveChartPosition | null | undefined;
  target: string;
  events: readonly { kind: string; at: number }[] | null | undefined;
  /** Nástroj obchodu: bez něj se automatický box (pozice bez nakresleného boxu) nezakládá. */
  instrument?: LiveBoxInstrument;
}): (api: ChartViewApi) => () => void {
  const enabled = useSyncExternalStore(subscribeLiveChartAutomation, () => getLiveChartAutomation().boxFollow, () => false);
  const latest = useRef(options);
  latest.current = options;
  const apis = useRef(new Map<ChartViewApi, number>());
  const follower = useRef<ReturnType<typeof createLivePositionBoxFollower> | null>(null);
  follower.current ??= createLivePositionBoxFollower({
    readLink: () => { const storage = localStore(); return storage ? readLiveBoxLink(storage, latest.current.target) : null; },
    writeLink: (link) => { const storage = localStore(); if (storage) writeLiveBoxLink(storage, latest.current.target, link); },
    silently: withoutChartHistory,
  });

  const run = useCallback(() => {
    const panes = [...apis.current.entries()].flatMap(([api, since]) => {
      const engine = api.drawing?.engine as unknown as LiveBoxEngine | null | undefined;
      const bars = () => api.controller.getBars().map(bar => ({ time: bar.ts / 1000, high: bar.high, low: bar.low }));
      return engine ? [{ engine, since, bars }] : [];
    });
    follower.current!.step({ ...latest.current, now: Date.now(), panes });
  }, []);

  const positionKey = options.position?.key ?? null;
  useEffect(() => {
    if (!enabled) return undefined;
    run();
    const timer = window.setInterval(run, TICK_MS);
    return () => window.clearInterval(timer);
  }, [enabled, positionKey, options.target, run]);

  return useCallback((api: ChartViewApi) => {
    apis.current.set(api, Date.now());
    return () => { apis.current.delete(api); };
  }, []);
}
