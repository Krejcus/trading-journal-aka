// Značky ekonomických zpráv v LIVE grafu — JEN ZOBRAZENÍ (svislé čáry, štítky, odpočet). Nic tu neautorizuje příkaz.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Newspaper } from 'lucide-react';
import type { ChartViewApi } from '@getcandlekit/charts/react';
import { getLiveChartAutomation, subscribeLiveChartAutomation } from '../services/liveChartAutomation';
import { subscribeChartPaint } from '../lib/chartPaintSync';
import { getLiveNewsFeed, subscribeLiveNewsFeed } from '../services/liveNewsFeed';
import { filterNews, groupNews, impactLabel, newsSimulationRequested, nextNewsWarning, simulatedNews, type NewsEvent, type NewsGroup, type NewsImpact, type NewsWarning } from '../lib/liveNews';

const COLOR: Record<NewsImpact, string> = { high: '#f43f5e', medium: '#f59e0b', low: '#64748b' };
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });

const NO_FEED = () => () => {};
const NO_EVENTS: NewsEvent[] = [];

/** Zprávy pro graf: týdenní kalendář ze serveru; `?zpravy=sim` dá smyšlený rozvrh kolem „teď“ (jen náhled vzhledu). */
export function useLiveNews(): { groups: NewsGroup[]; warning: NewsWarning | null } {
  const [simulated] = useState<NewsEvent[] | null>(() => (newsSimulationRequested() ? simulatedNews(Date.now()) : null));
  const feed = useSyncExternalStore(simulated ? NO_FEED : subscribeLiveNewsFeed, simulated ? () => NO_EVENTS : () => getLiveNewsFeed().events);
  const events = simulated ?? feed;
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

/** Krok svíček = nejčastější rozestup posledních svíček (živá svíčka ani mezera po přestávce ho nezkreslí). */
export function barStep(bars: readonly { ts: number }[]): number | null {
  const counts = new Map<number, number>();
  let best: number | null = null;
  for (let i = bars.length - 1; i > 0 && i > bars.length - 25; i -= 1) {
    const diff = bars[i]!.ts - bars[i - 1]!.ts;
    if (diff <= 0) continue;
    const count = (counts.get(diff) ?? 0) + 1;
    counts.set(diff, count);
    if (best === null || count > counts.get(best)!) best = diff;
  }
  return best;
}

/** Souřadnice času na ose — i v budoucnosti za poslední svíčkou (dopočet podle kroku svíček). */
export function timeX(api: ChartViewApi, atMs: number): number | null {
  const bars = api.controller.getBars();
  if (bars.length < 2) return null;
  const timeScale = api.controller.getChart().timeScale();
  const last = bars[bars.length - 1]!;
  const lastIndex = timeScale.timeToIndex((last.ts / 1_000) as never, true);
  if (lastIndex === null) return null;
  let logical: number;
  if (atMs >= last.ts) {
    const step = barStep(bars);
    if (step === null) return null;
    // Budoucí část osy grafu běží spojitě po kroku svíček (přestávku burzy nepřeskakuje) — značka musí sedět
    // pod stejným časem, jaký osa ukazuje. Po přestávce se poloha srovná sama podle nových svíček.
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
  // `logicalToCoordinate` umí jen celé indexy (pro necelý vrací 0) — čas uvnitř svíčky se dopočítá mezi sousedy.
  const base = Math.floor(logical);
  const left = timeScale.logicalToCoordinate(base as never);
  if (left == null) return null;
  const fraction = logical - base;
  if (fraction === 0) return Math.round(left * 2) / 2;
  const right = timeScale.logicalToCoordinate((base + 1) as never);
  if (right == null) return null;
  const x = left + (right - left) * fraction;
  return Math.round(x * 2) / 2;
}

/** Síla dopadu jako tři sloupky (1–3 plné) ve skleněném odznaku. */
function ImpactBadge({ impact, color, isDark, time, name, more = 0 }: { impact: NewsImpact; color: string; isDark: boolean; time?: string; name?: string; more?: number }) {
  const filled = impact === 'high' ? 3 : impact === 'medium' ? 2 : 1;
  return (
    <span
      className={`flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-[7px] ${name ? 'px-1.5' : 'w-[24px] justify-center'}`}
      style={{
        background: isDark ? 'rgba(15,22,34,0.94)' : 'rgba(255,255,255,0.96)',
        border: `1px solid ${color}99`,
        boxShadow: `0 0 0 3px ${color}1f, 0 2px 6px rgba(0,0,0,${isDark ? 0.45 : 0.14}), inset 0 1px 0 rgba(255,255,255,${isDark ? 0.08 : 0.7})`,
      }}
    >
      {!name && <svg width="13" height="12" viewBox="0 0 13 12" aria-hidden="true">
        {[0, 1, 2].map(bar => (
          <rect key={bar} x={bar * 4.6} y={8 - bar * 3.5} width="3.2" height={4 + bar * 3.5} rx="1.1" fill={color} opacity={bar < filled ? 1 : 0.22} />
        ))}
      </svg>}
      {time && <span className={`font-mono text-[10.5px] font-semibold tabular-nums ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{time}</span>}
      {name && <span className={`text-[11px] font-extrabold tracking-[0.01em] ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>{name}</span>}
      {more > 0 && <span className="rounded-[4px] px-1 text-[9.5px] font-extrabold leading-[14px]" style={{ background: `${color}2e`, color }}>+{more}</span>}
    </span>
  );
}

/** Zprávy se kreslí jen tam, kde je jejich čas na ose vidět (žádný štítek u okraje). `phone`: značky nahoře a karta na klepnutí. */
export function LiveNewsLines({ api, groups, isDark, phone = false }: { api: ChartViewApi | null; groups: readonly NewsGroup[]; isDark: boolean; phone?: boolean }) {
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [hover, setHover] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const settings = useSyncExternalStore(subscribeLiveChartAutomation, getLiveChartAutomation, getLiveChartAutomation);
  const marker = settings.newsMarker;
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const nodes = useRef(new Map<string, HTMLDivElement>());
  const xs = useRef(new Map<string, number>());
  const rows = useRef(new Map<string, number>());
  const any = groups.length > 0;
  useEffect(() => {
    if (!any) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, [any]);
  // Poloha se zapisuje přímo do stylu ve stejném snímku, ve kterém se graf posune — přes stav Reactu by
  // značky byly o snímek pozadu a při rychlém tahu by za grafem „plavaly“.
  // Výkon: žádná nekonečná smyčka snímků a žádné čtení rozložení stránky v kreslení grafu. Poloha se přepočítá
  // jen při kreslení grafu (tick, posun, zoom), změně rozsahu a změně velikosti; šířky štítků se měří jednou
  // (po vykreslení Reactem) a drží se v paměti. Zápis do stylu jen při skutečné změně.
  const labelWidths = useRef(new Map<string, number>());
  const placeRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!api || !any) return undefined;
    let lastSize = '';
    let box = { width: 0, height: 0 };
    const shown = new Map<string, number | null>();
    const measureBox = () => {
      try {
        const chart = api.controller.getChart();
        const element = chart.chartElement();
        box = { width: element.clientWidth - chart.priceScale('right').width(), height: element.clientHeight - chart.timeScale().height() };
        const sizeKey = `${box.width}|${box.height}`;
        if (sizeKey !== lastSize) { lastSize = sizeKey; setSize(box); }
      } catch { /* graf se přepíná */ }
    };
    const place = () => {
      try {
        const width = box.width;
        // Štítky, které by se překryly, jdou o řádek výš (pořadí podle času).
        const rowRight: number[] = [];
        for (const group of groupsRef.current) {
          const x = timeX(api, group.at);
          const node = nodes.current.get(group.key);
          const visible = x != null && x >= 0 && x <= width;
          if (x != null) xs.current.set(group.key, x); else xs.current.delete(group.key);
          if (!node) continue;
          const nextShown = visible ? x : null;
          if (shown.get(group.key) !== nextShown || !shown.has(group.key)) {
            shown.set(group.key, nextShown);
            if (visible) { node.style.transform = `translate3d(${x}px,0,0)`; node.style.visibility = 'visible'; }
            else node.style.visibility = 'hidden';
          }
          if (!visible || x == null) continue;
          const half = (labelWidths.current.get(group.key) ?? 0) / 2;
          let row = 0;
          while (row < 3 && (rowRight[row] ?? -Infinity) + 4 > x - half) row += 1;
          rowRight[row] = x + half;
          if (rows.current.get(group.key) !== row) {
            rows.current.set(group.key, row);
            node.querySelector<HTMLElement>('[data-live-news-label]')?.style.setProperty('--news-row', String(row));
          }
        }
      } catch { /* graf se přepíná */ }
    };
    placeRef.current = () => { shown.clear(); place(); };
    measureBox();
    place();
    // Kreslení grafu (tick, posun, zoom, tah osy) — značka se přepíše ještě před vykreslením snímku.
    const stopPaintSync = subscribeChartPaint(api, place);
    let unsubscribe: (() => void) | null = null;
    let observer: ResizeObserver | null = null;
    try {
      const chart = api.controller.getChart();
      const timeScale = chart.timeScale();
      timeScale.subscribeVisibleLogicalRangeChange(place);
      unsubscribe = () => timeScale.unsubscribeVisibleLogicalRangeChange(place);
      observer = new ResizeObserver(() => { measureBox(); place(); });
      observer.observe(chart.chartElement());
    } catch { /* graf se přepíná */ }
    return () => { placeRef.current = () => {}; observer?.disconnect(); stopPaintSync(); try { unsubscribe?.(); } catch { /* graf už není */ } };
  }, [any, api]);
  // Po vykreslení Reactem (nové zprávy, jiný vzhled značky, nová velikost) se šířky štítků změří jednou
  // a značky se umístí znovu — mimo kreslení grafu, takže čtení rozložení nic nebrzdí.
  useLayoutEffect(() => {
    labelWidths.current.clear();
    for (const [key, node] of nodes.current) {
      const label = node.querySelector<HTMLElement>('[data-live-news-label]');
      if (label) labelWidths.current.set(key, label.offsetWidth);
    }
    rows.current.clear();
    placeRef.current();
  }, [groups, marker, size.width, size.height, isDark, settings.newsLines]);
  useEffect(() => {
    if (!phone || !hover) return undefined;
    const close = (event: PointerEvent) => { if (!(event.target as Element | null)?.closest?.('[data-live-news-label]')) setHover(null); };
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [phone, hover]);
  if (!api || !any || size.width <= 0) return null;
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width: size.width, height: size.height, pointerEvents: 'none', overflow: 'hidden', zIndex: 12 }} data-live-news>
      {groups.map(group => {
        const past = group.at < now - 60_000;
        const color = past ? '#64748b' : COLOR[group.impact];
        const open = hover === group.key;
        const x = xs.current.get(group.key) ?? 0;
        // Karta se drží v okně grafu i u okraje (posun se počítá v okamžiku najetí).
        const cardShift = Math.max(8 - x, Math.min(size.width - 268 - x, -130));
        return (
          <div
            key={group.key}
            ref={node => { if (node) nodes.current.set(group.key, node); else nodes.current.delete(group.key); }}
            data-live-news-group={group.key}
            style={{ position: 'absolute', left: 0, top: 0, width: 0, height: size.height, visibility: 'hidden', willChange: 'transform' }}
          >
            {settings.newsLines && <div style={{ position: 'absolute', left: 0, top: 0, height: '100%', borderLeft: `1px dashed ${color}`, opacity: past ? 0.45 : 0.85 }} data-live-news-line={group.key} />}
            <div
              data-live-news-label={group.key}
              {...(phone
                ? { onClick: () => setHover(current => (current === group.key ? null : group.key)) }
                : { onMouseEnter: () => setHover(group.key), onMouseLeave: () => setHover(current => (current === group.key ? null : current)) })}
              style={{ position: 'absolute', left: 0, ...(phone ? { top: 'calc(58px + var(--news-row, 0) * 26px)' } : { bottom: `calc(${marker === 'dot' ? 3 : 6}px + var(--news-row, 0) * 26px)` }), transform: 'translateX(-50%)', pointerEvents: 'auto', opacity: past ? 0.7 : 1, ...(marker === 'dot' ? { background: color } : {}) }}
              className={marker === 'dot' ? 'h-[9px] w-[9px] cursor-default rounded-full shadow-sm ring-2 ring-black/30'
                : 'cursor-default'}
            >
              {marker === 'dot' ? null : marker === 'icon' ? <ImpactBadge impact={group.impact} color={color} isDark={isDark} />
                : marker === 'short' ? <ImpactBadge impact={group.impact} color={color} isDark={isDark} name={group.short} />
                : <ImpactBadge impact={group.impact} color={color} isDark={isDark} time={hhmm(group.at)} name={group.short} more={group.events.length - 1} />}
            </div>
            {open && (
              <div
                style={{ position: 'absolute', left: cardShift, ...(phone ? { top: 88 + (rows.current.get(group.key) ?? 0) * 26 } : { bottom: 36 + (rows.current.get(group.key) ?? 0) * 26 }), width: 260 }}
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
          </div>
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
