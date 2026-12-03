// Ekonomické zprávy v LIVE grafu — JEN ZOBRAZENÍ. Nic odsud nesmí povolit, zablokovat ani odeslat příkaz (INV-UI-*).
// Data: týdenní kalendář Forex Factory přes /api/news-calendar (services/liveNewsFeed.ts); `?zpravy=sim` ve vývoji dá smyšlený rozvrh.

export type NewsImpact = 'high' | 'medium' | 'low';

export interface NewsEvent {
  id: string;
  /** Čas vydání, ms od epochy. */
  at: number;
  currency: string;
  impact: NewsImpact;
  title: string;
  /** Krátké jméno do štítku a odpočtu („NFP“). */
  short: string;
  forecast: string;
  previous: string;
}

/** Události vydané ve stejnou minutu = jedna značka v grafu. */
export interface NewsGroup {
  key: string;
  at: number;
  impact: NewsImpact;
  short: string;
  events: NewsEvent[];
}

const RANK: Record<NewsImpact, number> = { high: 2, medium: 1, low: 0 };

/** Při stejném dopadu vede značku hlavní číslo vydání (NFP před mzdami, CPI před jádrovým CPI…). */
const LEAD = ['NFP', 'CPI', 'Sazby Fed', 'FOMC', 'PCE', 'HDP', 'PPI', 'Maloobchod'];
const lead = (event: NewsEvent) => { const index = LEAD.indexOf(event.short); return index < 0 ? LEAD.length : index; };

export function groupNews(events: readonly NewsEvent[]): NewsGroup[] {
  const map = new Map<number, NewsEvent[]>();
  for (const event of events) {
    const minute = Math.floor(event.at / 60_000) * 60_000;
    map.set(minute, [...(map.get(minute) ?? []), event]);
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([at, list]) => {
    const sorted = [...list].sort((a, b) => RANK[b.impact] - RANK[a.impact] || lead(a) - lead(b));
    return { key: String(at), at, impact: sorted[0]!.impact, short: sorted[0]!.short, events: sorted };
  });
}

export interface NewsWarning {
  group: NewsGroup;
  /** Celé minuty do vydání; 0 = právě teď / před chvílí. */
  minutes: number;
  label: string;
}

/** Nejbližší zpráva se středním nebo vysokým dopadem v okně `aheadMin` (a ještě `afterMin` po vydání). */
export function nextNewsWarning(groups: readonly NewsGroup[], now: number, aheadMin = 30, afterMin = 2): NewsWarning | null {
  const group = groups.find(item => item.impact !== 'low' && item.at >= now - afterMin * 60_000 && item.at <= now + aheadMin * 60_000);
  if (!group) return null;
  const minutes = Math.max(0, Math.ceil((group.at - now) / 60_000));
  return { group, minutes, label: minutes === 0 ? `${group.short} právě teď` : `${group.short} za ${minutes} min` };
}

/** Filtr podle důležitosti z nastavení. */
export function filterNews(events: readonly NewsEvent[], level: 'all' | 'medium' | 'high'): NewsEvent[] {
  const min = level === 'high' ? 2 : level === 'medium' ? 1 : 0;
  return events.filter(event => RANK[event.impact] >= min);
}

export const impactLabel = (impact: NewsImpact) => (impact === 'high' ? 'vysoký dopad' : impact === 'medium' ? 'střední dopad' : 'nízký dopad');

/** Smyšlený rozvrh kolem „teď“ — jen pro náhled vzhledu. */
export function simulatedNews(now: number): NewsEvent[] {
  const base = Math.floor(now / 60_000) * 60_000;
  const at = (minutes: number) => base + minutes * 60_000;
  const event = (id: string, minutes: number, impact: NewsImpact, short: string, title: string, forecast: string, previous: string): NewsEvent =>
    ({ id, at: at(minutes), currency: 'USD', impact, short, title, forecast, previous });
  return [
    event('sim-adp', -38, 'medium', 'ADP', 'ADP Non-Farm Employment Change', '110K', '42K'),
    event('sim-nfp', 12, 'high', 'NFP', 'Non-Farm Employment Change', '92K', '165K'),
    event('sim-unemp', 12, 'high', 'Nezaměstnanost', 'Unemployment Rate', '4.1%', '4.1%'),
    event('sim-ahe', 12, 'high', 'Mzdy', 'Average Hourly Earnings m/m', '0.3%', '0.4%'),
    event('sim-gas', 24, 'low', 'Zásoby plynu', 'Natural Gas Storage', '-12B', '-2B'),
    event('sim-uom', 42, 'medium', 'UoM', 'Prelim UoM Consumer Sentiment', '53.4', '51.0'),
  ];
}

/** Smyšlený rozvrh jen ve vývojovém serveru (zkušební stránka), nikdy v produkčním buildu. */
export function newsSimulationRequested(): boolean {
  try { return import.meta.env.DEV === true && new URLSearchParams(window.location.search).get('zpravy') === 'sim'; } catch { return false; }
}
