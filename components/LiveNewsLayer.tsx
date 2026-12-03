// Značky ekonomických zpráv v LIVE grafu — JEN ZOBRAZENÍ (svislé čáry, štítky, odpočet). Nic tu neautorizuje příkaz.
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Megaphone, Newspaper } from 'lucide-react';
import type { ChartViewApi } from '@getcandlekit/charts/react';
import { getLiveChartAutomation, subscribeLiveChartAutomation } from '../services/liveChartAutomation';
import { filterNews, groupNews, impactLabel, newsSimulationRequested, nextNewsWarning, simulatedNews, type NewsEvent, type NewsGroup, type NewsImpact, type NewsWarning } from '../lib/liveNews';

const COLOR: Record<NewsImpact, string> = { high: '#f43f5e', medium: '#f59e0b', low: '#64748b' };
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });

/** Zprávy pro graf. Zatím jen simulace (`?zpravy=sim`); bez ní prázdno. */
export function useLiveNews(): { groups: NewsGroup[]; warning: NewsWarning | null } {
  const [events] = useState<NewsEvent[]>(() => (newsSimulationRequested() ? simulatedNews(Date.now()) : []));
  const level = useSyncExternalStore(subscribeLiveChartAutomation, getLiveChartAutomation, getLiveChartAutomation).newsImpact;
  const groups = useMemo(() => groupNews(filterNews(events, level)), [events, level]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (groups.length === 0) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, [groups.length]);
  const warning = useMemo(() => nextNewsWarning(groups, now), [groups, now]);
  return { groups, warning };
}

/** Souřadnice času na ose — i v budoucnosti za poslední svíčkou (dopočet podle kroku svíček). */
function timeX(api: ChartViewApi, atMs: number): number | null {
  const bars = api.controller.getBars();
  if (bars.length < 2) return null;
  const timeScale = api.controller.getChart().timeScale();
  const last = bars[bars.length - 1]!;
  const lastIndex = timeScale.timeToIndex((last.ts / 1_000) as never, true);
  if (lastIndex === null) return null;
  let logical: number;
  if (atMs >= last.ts) {
    let step = Infinity;
    for (let i = bars.length - 1; i > 0 && i > bars.length - 12; i -= 1) step = Math.min(step, bars[i]!.ts - bars[i - 1]!.ts);
    if (!Number.isFinite(step) || step <= 0) return null;
    logical = lastIndex + (atMs - last.ts) / step;
  } else {
    if (atMs < bars[0]!.ts) return null;
    let lo = 0;
    let hi = bars.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (bars[mid]!.ts <= atMs) lo = mid; else hi = mid - 1;
    }
    logical = lastIndex - (bars.length - 1 - lo);
  }
  const x = timeScale.logicalToCoordinate(logical as never);
  return x == null ? null : Math.round(x * 2) / 2;
}

export function LiveNewsLines({ api, groups, isDark }: { api: ChartViewApi | null; groups: readonly NewsGroup[]; isDark: boolean }) {
  const [layout, setLayout] = useState<{ xs: (number | null)[]; width: number; height: number }>({ xs: [], width: 0, height: 0 });
  const [hover, setHover] = useState<string | null>(null);
  const settings = useSyncExternalStore(subscribeLiveChartAutomation, getLiveChartAutomation, getLiveChartAutomation);
  const marker = settings.newsMarker;
  const [now, setNow] = useState(() => Date.now());
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const any = groups.length > 0;
  useEffect(() => {
    if (!api || !any) return undefined;
    let frame = 0;
    let last = '';
    const tick = () => {
      frame = window.requestAnimationFrame(tick);
      try {
        const chart = api.controller.getChart();
        const element = chart.chartElement();
        const width = element.clientWidth - chart.priceScale('right').width();
        const height = element.clientHeight - chart.timeScale().height();
        const xs = groupsRef.current.map(group => timeX(api, group.at));
        const key = `${width}|${height}|${xs.join(',')}`;
        if (key !== last) { last = key; setLayout({ xs, width, height }); setNow(Date.now()); }
      } catch { /* graf se přepíná */ }
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [any, api]);
  if (!api || !any || layout.width <= 0) return null;
  // Nejbližší budoucí zpráva mimo záběr vpravo: štítek u pravého okraje, ať o ní graf nemlčí.
  const aheadIndex = groups.findIndex((group, index) => group.at >= now - 60_000 && group.impact !== 'low' && (layout.xs[index] ?? Infinity) > layout.width);
  const ahead = aheadIndex >= 0 && !groups.some((group, index) => index < aheadIndex && group.at >= now - 60_000 && group.impact !== 'low') ? groups[aheadIndex]! : null;
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width: layout.width, height: layout.height, pointerEvents: 'none', overflow: 'hidden', zIndex: 12 }} data-live-news>
      {ahead && (
        <div data-live-news-ahead style={{ position: 'absolute', right: 6, bottom: 6, background: COLOR[ahead.impact] }}
          className="whitespace-nowrap rounded-md px-1.5 py-0.5 font-mono text-[10.5px] font-extrabold leading-4 text-white shadow-sm">
          {hhmm(ahead.at)} {ahead.short}{ahead.events.length > 1 ? ` +${ahead.events.length - 1}` : ''} ›
        </div>
      )}
      {groups.map((group, index) => {
        const x = layout.xs[index];
        if (x == null || x < 0 || x > layout.width) return null;
        const past = group.at < now - 60_000;
        const color = past ? '#64748b' : COLOR[group.impact];
        const open = hover === group.key;
        const labelLeft = Math.max(4, Math.min(layout.width - 4, x));
        const cardLeft = Math.max(8, Math.min(layout.width - 268, x - 130));
        return (
          <React.Fragment key={group.key}>
            {settings.newsLines && !past && group.impact === 'high' && <div style={{ position: 'absolute', left: x - 10, top: 0, width: 20, height: layout.height, background: color, opacity: 0.07 }} />}
            {settings.newsLines && <div style={{ position: 'absolute', left: x, top: 0, height: layout.height, borderLeft: `1px dashed ${color}`, opacity: past ? 0.45 : 0.85 }} data-live-news-line={group.key} />}
            <div
              data-live-news-label={group.key}
              onMouseEnter={() => setHover(group.key)}
              onMouseLeave={() => setHover(current => (current === group.key ? null : current))}
              style={{ position: 'absolute', left: labelLeft, bottom: marker === 'dot' ? 3 : 6, transform: 'translateX(-50%)', pointerEvents: 'auto', background: color, opacity: past ? 0.7 : 1 }}
              className={marker === 'dot' ? 'h-[9px] w-[9px] cursor-default rounded-full shadow-sm ring-2 ring-black/30'
                : marker === 'icon' ? 'grid h-[20px] w-[20px] cursor-default place-items-center rounded-full text-white shadow-sm'
                : 'cursor-default whitespace-nowrap rounded-md px-1.5 py-0.5 font-mono text-[10.5px] font-extrabold leading-4 text-white shadow-sm'}
            >
              {marker === 'dot' ? null : marker === 'icon' ? <Megaphone size={11} strokeWidth={2.6} />
                : marker === 'short' ? group.short
                : <>{hhmm(group.at)} {group.short}{group.events.length > 1 ? ` +${group.events.length - 1}` : ''}</>}
            </div>
            {open && (
              <div
                style={{ position: 'absolute', left: cardLeft, bottom: 34, width: 260 }}
                className={`rounded-lg border px-3 py-2 text-[11.5px] shadow-xl ${isDark ? 'border-white/15 bg-[#131a26] text-slate-200' : 'border-slate-200 bg-white text-slate-700'}`}
              >
                <div className="mb-1 flex items-center gap-1.5 font-extrabold">
                  <i className="h-2 w-2 rounded-full" style={{ background: COLOR[group.impact] }} />
                  {hhmm(group.at)} · {group.events[0]!.currency} · {impactLabel(group.impact)}
                </div>
                {group.events.map(event => (
                  <div key={event.id} className="flex justify-between gap-3 py-px">
                    <span className="truncate">{event.title}</span>
                    <span className={`shrink-0 font-mono ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{event.forecast || '—'} / {event.previous || '—'}</span>
                  </div>
                ))}
                <div className={`mt-1 text-[10px] ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>odhad / minule</div>
              </div>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

/** Odpočet v řádku grafu — ukáže se jen pár desítek minut před zprávou. */
export function LiveNewsChip({ warning }: { warning: NewsWarning | null }) {
  if (!warning) return null;
  const high = warning.group.impact === 'high';
  return (
    <span
      data-live-news-chip
      title={warning.group.events.map(event => `${event.title} (${event.forecast || '—'} / ${event.previous || '—'})`).join('\n')}
      className={`flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[11px] font-extrabold ${high ? 'border-rose-500/60 bg-rose-500/15 text-rose-400' : 'border-amber-500/50 bg-amber-500/10 text-amber-500'}`}
    >
      <Newspaper size={13} />{warning.label}
    </span>
  );
}

/** Pruh nad objednávkou. Jen upozorňuje — odeslání neblokuje. */
export function LiveNewsTicketNote({ warning, isDark }: { warning: NewsWarning | null; isDark: boolean }) {
  if (!warning || warning.minutes > 15) return null;
  const high = warning.group.impact === 'high';
  const tone = high
    ? (isDark ? 'border-rose-500/50 bg-rose-500/15 text-rose-300' : 'border-rose-300 bg-rose-50 text-rose-700')
    : (isDark ? 'border-amber-500/50 bg-amber-500/10 text-amber-300' : 'border-amber-300 bg-amber-50 text-amber-700');
  return (
    <div data-live-news-ticket className={`mx-2 mt-2 shrink-0 rounded-lg border px-2.5 py-2 text-[11.5px] font-bold leading-snug ${tone}`}>
      {warning.minutes === 0 ? 'Právě vychází' : `Za ${warning.minutes} min vychází`} {warning.group.events.map(event => event.short).join(', ')} ({warning.group.events[0]!.currency}, {impactLabel(warning.group.impact)}).
    </div>
  );
}
