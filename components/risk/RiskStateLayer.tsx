// Cooldown, pauza a zámek dne v LIVE grafu + pásma rizika otevřené pozice a šipka k dennímu limitu — JEN ZOBRAZENÍ.
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ChartViewApi } from '@getcandlekit/charts/react';
import { barStep, timeX } from '../LiveNewsLayer';
import { getRiskChartState, riskShadeLabel, subscribeRiskChartState } from '../../lib/liveRiskChartState';
import { getLiveChartAutomation, subscribeLiveChartAutomation } from '../../services/liveChartAutomation';
import { useChartOverlayPlacement, writeStyle } from './useChartOverlayPlacement';

const SHADE = { cooldown: '129,140,248', pause: '245,158,11', lock: '251,113,133' } as const;
const price = (value: number) => value.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function RiskStateLayer({ api, isDark, phone = false }: { api: ChartViewApi | null; isDark: boolean; phone?: boolean }) {
  const state = useSyncExternalStore(subscribeRiskChartState, getRiskChartState, getRiskChartState);
  const settings = useSyncExternalStore(subscribeLiveChartAutomation, getLiveChartAutomation, getLiveChartAutomation);
  const shade = settings.riskState ? state.shade : null;
  const zones = settings.riskZones ? state.zones : null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!shade) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [shade]);
  const label = shade ? riskShadeLabel(shade, now + state.clockOffset) : null;
  const active = label !== null || zones !== null;

  const root = useRef<HTMLDivElement>(null);
  const band = useRef<HTMLDivElement>(null), tag = useRef<HTMLDivElement>(null), arrow = useRef<HTMLDivElement>(null);
  const risk = useRef<HTMLDivElement>(null), profit = useRef<HTMLDivElement>(null), room = useRef<HTMLDivElement>(null);
  const tagWidth = useRef(0);
  const place = (box: { width: number; height: number }) => {
    if (!api) return;
    const bars = api.controller.getBars();
    if (shade && label) {
      const usable = bars.length > 1 && barStep(bars) !== null;
      const a = !usable ? null : shade.from < bars[0]!.ts ? 0 : timeX(api, shade.from);
      const b = !usable ? null : timeX(api, shade.to);
      const from = a === null ? null : Math.max(0, a), to = a === null || b === null ? null : Math.min(box.width, Math.max(b, a + 3));
      const seen = from !== null && to !== null && to > from;
      writeStyle(band.current, seen ? { transform: `translate3d(${from}px,0,0)`, width: `${to - from}px` } : null);
      // Štítek zůstává v okně grafu, i když je samotný úsek odsunutý mimo obrazovku.
      const x = Math.max(6, Math.min(box.width - tagWidth.current - 6, (a ?? box.width) + 6));
      writeStyle(tag.current, { transform: `translate3d(${x}px,0,0)` });
    }
    if (zones) {
      const series = api.controller.getSeries();
      const y = (value: number | null | undefined) => (value == null ? null : series.priceToCoordinate(value));
      const fill = (node: HTMLElement | null, one: number | null, two: number | null) => {
        const top = one === null || two === null ? 0 : Math.max(0, Math.min(one, two));
        const bottom = one === null || two === null ? 0 : Math.min(box.height, Math.max(one, two));
        writeStyle(node, bottom > top ? { transform: `translate3d(0,${top}px,0)`, height: `${bottom - top}px` } : null);
      };
      const entry = y(zones.entry), stop = y(zones.stop), limit = y(zones.limit?.price);
      fill(risk.current, entry, stop);
      fill(profit.current, entry, y(zones.target));
      // Zbytek do limitu jen když je SL blíž než limit (jinak SL limit přesahuje a pásmo by lhalo).
      const inside = zones.stop !== null && zones.limit !== null && (zones.entry - zones.limit.price) * (zones.stop - zones.limit.price) > 0;
      fill(room.current, inside ? stop : null, limit);
      // Na telefonu leží dole lišta Prodat / Koupit — šipka je nad ní.
      const below = limit !== null && limit > box.height, above = limit !== null && limit < 0;
      if (arrow.current) arrow.current.dataset.side = above ? 'up' : 'down';
      writeStyle(arrow.current, below || above ? { transform: `translate3d(0,${below ? box.height - (phone ? 72 : 30) : 118}px,0)` } : null);
    }
  };
  const replace = useChartOverlayPlacement(api, active, root, place);
  useLayoutEffect(() => { tagWidth.current = tag.current?.offsetWidth ?? 0; replace.current(); }, [label, shade, zones, replace]);

  if (!api || !active) return null;
  const color = shade ? SHADE[shade.kind] : SHADE.cooldown;
  const glass: React.CSSProperties = { whiteSpace: 'nowrap', borderRadius: 10, padding: '3px 9px', fontSize: 11.5, fontWeight: 800, fontVariantNumeric: 'tabular-nums', background: isDark ? 'rgba(15,22,34,.92)' : 'rgba(255,255,255,.95)' };
  const zone = (ref: React.RefObject<HTMLDivElement | null>, name: string, background: string) => <div ref={ref} data-risk-zone={name} style={{ position: 'absolute', left: 0, top: 0, width: '100%', visibility: 'hidden', background }} />;
  return (
    <div ref={root} data-live-risk-state={shade?.kind ?? 'position'} style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none', overflow: 'hidden', zIndex: 3 }}>
      {zones && <>
        {zone(risk, 'sl', 'linear-gradient(90deg, rgba(251,113,133,.03), rgba(251,113,133,.16))')}
        {zone(profit, 'tp', 'linear-gradient(90deg, rgba(52,211,153,.02), rgba(52,211,153,.11))')}
        {zone(room, 'limit', 'repeating-linear-gradient(45deg, rgba(251,146,60,.13) 0 1.5px, transparent 1.5px 8px)')}
        {zones.limit && <div ref={arrow} data-risk-arrow className="[&[data-side=up]>i:last-child]:hidden [&[data-side=down]>i:first-child]:hidden"
          style={{ ...glass, position: 'absolute', right: 6, top: 0, visibility: 'hidden', color: '#fb923c', border: '1px solid rgba(251,146,60,.5)' }}>
          <i className="not-italic">↑ </i><i className="not-italic">↓ </i>Limit dne {price(zones.limit.price)} · −${Math.round(zones.limit.amount).toLocaleString('cs-CZ')}
        </div>}
      </>}
      {shade && label && <>
        <div ref={band} data-risk-band={shade.kind} style={{ position: 'absolute', left: 0, top: 0, height: '100%', visibility: 'hidden', borderLeft: `2px solid rgba(${color},.9)`,
          background: shade.kind === 'lock' ? `repeating-linear-gradient(135deg, rgba(${color},.16) 0 2px, rgba(${color},.05) 2px 9px)` : `rgba(${color},.14)` }} />
        <div ref={tag} data-risk-tag role="status" style={{ ...glass, position: 'absolute', left: 0, top: 118, visibility: 'hidden', color: `rgb(${color})`, border: `1px solid rgba(${color},.55)` }}>{label}</div>
      </>}
    </div>
  );
}
