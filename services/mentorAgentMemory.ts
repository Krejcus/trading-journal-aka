import type { MentorMemory, VisibleMemory } from './mentorMemory';

/** Co se změnilo ve vzpomínkách od poslední zásilky na Mac. */
export interface MemoryParcel { /** Začátek rozhovoru: co Mac držel, zahodí. */ fresh?: true; put: VisibleMemory[]; gone: string[] }
/** Zásilka smí mít 700 000 znaků, ale háčky a uvozovky se cestou prodlouží. */
const PARCEL_CHARS = 300_000;

/**
 * Celá paměť jde na Mac jen na začátku rozhovoru, potom už jen nové a změněné vzpomínky.
 * `sent` je, co Mac pro tenhle rozhovor drží, a tahle funkce ho rovnou posune.
 */
export function memoryParcels(sent: Map<string, string>, visible: readonly VisibleMemory[]): MemoryParcel[] {
  const now = new Set(visible.map(memory => memory.id)), gone = [...sent.keys()].filter(id => !now.has(id));
  const parcels: MemoryParcel[] = [{ ...(sent.size ? {} : { fresh: true as const }), put: [], gone }];
  let size = 0;
  for (const memory of visible) {
    const text = JSON.stringify(memory);
    if (sent.get(memory.id) === text) continue;
    if (size && size + text.length > PARCEL_CHARS) { parcels.push({ put: [], gone: [] }); size = 0; }
    parcels.at(-1)!.put.push(memory); size += text.length;
    sent.set(memory.id, text);
  }
  gone.forEach(id => sent.delete(id));
  return parcels.filter(parcel => parcel.fresh || parcel.put.length || parcel.gone.length);
}

const KINDS = ['said', 'mentor', 'answer', 'rule', 'refused', 'prep', 'entry', 'result', 'level'];
/** Zásilku z prohlížeče Mac ověří, než ji uloží. */
export function readParcel(text: string): { fresh: boolean; put: MentorMemory[]; gone: string[] } | null {
  try {
    const { fresh, put, gone } = JSON.parse(text) as { fresh?: boolean; put: MentorMemory[]; gone: string[] };
    const ok = Array.isArray(put) && Array.isArray(gone) && gone.every(id => typeof id === 'string') && put.every(m =>
      [m.id, m.text, m.run].every(value => typeof value === 'string') && KINDS.includes(m.kind) && [m.time, m.at, m.known].every(Number.isFinite));
    return ok ? { fresh: fresh === true, put, gone } : null;
  } catch { return null; }
}

/** Čas replaye jako místní „RRRR-MM-DD HH:MM“. */
export function localStamp(zone: string): (time: number) => string {
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  return time => format.format(time * 1000);
}
/** Začátek místního dne „RRRR-MM-DD“ v unixových sekundách. */
export function localDay(day: unknown, zone: string): number | undefined {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const utc = Date.parse(`${day}T00:00:00Z`) / 1000;
  if (!Number.isFinite(utc)) return undefined;
  return utc - (Date.parse(`${localStamp(zone)(utc).replace(' ', 'T')}:00Z`) / 1000 - utc);
}
