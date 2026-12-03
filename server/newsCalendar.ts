// Ekonomický kalendář pro LIVE graf: týdenní přehled Forex Factory (neoficiální veřejný soubor, jen aktuální týden,
// bez skutečných hodnot po vydání). Jen zobrazení — nic podle něj neobchoduje.

export type CalendarImpact = 'high' | 'medium' | 'low';

export interface CalendarEvent {
  id: string;
  /** Čas vydání, ms od epochy. */
  at: number;
  currency: string;
  impact: CalendarImpact;
  title: string;
  /** Krátké jméno do štítku a odpočtu. */
  short: string;
  forecast: string;
  previous: string;
}

export const NEWS_CALENDAR_SOURCE = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';

const SHORT: [RegExp, string][] = [
  [/^ADP Non-Farm/i, 'ADP'],
  [/Non-Farm Employment Change/i, 'NFP'],
  [/Unemployment Rate/i, 'Nezaměstnanost'],
  [/Average Hourly Earnings/i, 'Mzdy'],
  [/Unemployment Claims/i, 'Žádosti'],
  [/JOLTS/i, 'JOLTS'],
  [/Core CPI/i, 'Core CPI'],
  [/\bCPI\b/i, 'CPI'],
  [/Core PPI/i, 'Core PPI'],
  [/\bPPI\b/i, 'PPI'],
  [/Core PCE/i, 'Core PCE'],
  [/\bPCE\b/i, 'PCE'],
  [/Federal Funds Rate/i, 'Sazby Fed'],
  [/FOMC Statement/i, 'FOMC'],
  [/FOMC Press Conference/i, 'Fed tiskovka'],
  [/FOMC Meeting Minutes/i, 'FOMC zápis'],
  [/FOMC Economic Projections/i, 'FOMC výhled'],
  [/ISM Manufacturing PMI/i, 'ISM výroba'],
  [/ISM Services PMI/i, 'ISM služby'],
  [/Manufacturing PMI/i, 'PMI výroba'],
  [/Services PMI/i, 'PMI služby'],
  [/Core Retail Sales/i, 'Core maloobchod'],
  [/Retail Sales/i, 'Maloobchod'],
  [/\bGDP\b/i, 'HDP'],
  [/UoM Consumer Sentiment/i, 'UoM'],
  [/UoM Inflation Expectations/i, 'UoM inflace'],
  [/CB Consumer Confidence/i, 'CB důvěra'],
  [/Crude Oil Inventories/i, 'Ropa'],
  [/Natural Gas Storage/i, 'Plyn'],
  [/Empire State/i, 'Empire'],
  [/Philly Fed/i, 'Philly Fed'],
  [/Durable Goods/i, 'Zboží dl. spotřeby'],
  [/Trade Balance/i, 'Obch. bilance'],
  [/Bank Holiday/i, 'Svátek'],
];

export function shortNewsName(title: string): string {
  const speaker = /^(?:Fed Chair|FOMC Member|Treasury Sec|President)\s+(\S+)\s+(?:Speaks|Testifies)/i.exec(title);
  if (speaker) return speaker[1]!;
  for (const [pattern, short] of SHORT) if (pattern.test(title)) return short;
  const plain = title.replace(/\s+[mqy]\/[mqy]$/i, '').replace(/^(?:Prelim|Final|Advance|Flash|Revised)\s+/i, '').trim();
  return plain.length > 18 ? `${plain.slice(0, 17).trimEnd()}…` : plain;
}

const IMPACT: Record<string, CalendarImpact> = { high: 'high', medium: 'medium', low: 'low', holiday: 'low' };

/** Vybere z odpovědi zdroje události daných měn; cokoli nečitelného přeskočí. */
export function parseForexFactoryWeek(payload: unknown, currencies: readonly string[] = ['USD']): CalendarEvent[] {
  if (!Array.isArray(payload)) throw new Error('Kalendář nemá očekávaný tvar.');
  const events: CalendarEvent[] = [];
  for (const row of payload as Record<string, unknown>[]) {
    if (!row || typeof row !== 'object') continue;
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    const currency = typeof row.country === 'string' ? row.country.trim().toUpperCase() : '';
    const impact = IMPACT[typeof row.impact === 'string' ? row.impact.trim().toLowerCase() : ''];
    const at = typeof row.date === 'string' ? Date.parse(row.date) : NaN;
    if (!title || !impact || !Number.isFinite(at) || !currencies.includes(currency)) continue;
    events.push({
      id: `${at}|${currency}|${title}`,
      at,
      currency,
      impact,
      title: title.slice(0, 120),
      short: shortNewsName(title),
      forecast: typeof row.forecast === 'string' ? row.forecast.trim().slice(0, 24) : '',
      previous: typeof row.previous === 'string' ? row.previous.trim().slice(0, 24) : '',
    });
  }
  return events.sort((a, b) => a.at - b.at);
}

export async function loadNewsCalendar(fetchImpl: typeof fetch = fetch): Promise<CalendarEvent[]> {
  const response = await fetchImpl(NEWS_CALENDAR_SOURCE, { signal: AbortSignal.timeout(8_000), headers: { 'User-Agent': 'Mozilla/5.0 (calendar reader)' } });
  if (!response.ok) throw new Error(`Zdroj kalendáře vrátil ${response.status}.`);
  return parseForexFactoryWeek(await response.json());
}
