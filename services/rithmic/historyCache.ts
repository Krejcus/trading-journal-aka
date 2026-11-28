/**
 * Historie svíček místní služby Rithmicu — JEN ZOBRAZENÍ (graf). Nic odsud nerozhoduje o příkazech (INV-UI-01).
 *
 * Proč (28. 11. 2026): po restartu služby v sobotu Rithmic historii odmítl („unknown request“, pak „permission
 * denied“), služba neměla ani jednu svíčku a trh byl zavřený → graf visel na „Čekám na první cenu“. Navíc se po
 * selhání historie nezkusila znovu, dokud stránku někdo neotevřel po 5 minutách.
 * - Poslední úspěšně načtené svíčky se ukládají na disk; po restartu je služba pošle hned (graf je vidět i bez trhu).
 * - Po selhání se historie zkusí znovu SAMA s rostoucím odstupem (5, 10, 20, pak 30 min) — žádné dotazy ve smyčce.
 */

export type HistoryBar = { time: number; open: number; high: number; low: number; close: number; volume: number };

/** Odstup dalšího pokusu po `failures` selháních v řadě: 5 min, 10, 20, pak nejvýš 30 min. */
export function historyRetryDelayMs(failures: number): number {
  const base = 5 * 60_000;
  return Math.min(base * 2 ** Math.max(0, failures - 1), 30 * 60_000);
}

/** Uložené svíčky starší než tohle se nepoužijí (kontrakt mohl dávno odrolovat, graf by ukazoval starý trh). */
export const HISTORY_FILE_MAX_AGE_MS = 10 * 24 * 3_600_000;

export interface HistoryFile { version: 1; contract: string; savedAt: number; bars: HistoryBar[] }

const validBar = (bar: unknown): bar is HistoryBar => {
  if (!bar || typeof bar !== 'object') return false;
  const b = bar as Record<string, unknown>;
  return [b.time, b.open, b.high, b.low, b.close, b.volume].every((value) => typeof value === 'number' && Number.isFinite(value));
};

/** Svíčky z disku pro tento kontrakt, nebo [] (jiný kontrakt, staré, poškozené). Seřazené, bez duplicit. */
export function parseHistoryFile(raw: unknown, contract: string, now: number): HistoryBar[] {
  if (!raw || typeof raw !== 'object') return [];
  const file = raw as Partial<HistoryFile>;
  if (file.version !== 1 || file.contract !== contract || typeof file.savedAt !== 'number' || !Array.isArray(file.bars)) return [];
  if (now - file.savedAt > HISTORY_FILE_MAX_AGE_MS || file.savedAt > now + 60_000) return [];
  const byTime = new Map<number, HistoryBar>();
  for (const bar of file.bars) if (validBar(bar)) byTime.set(bar.time, { time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume });
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

export function historyFileContent(contract: string, bars: HistoryBar[], now: number): string {
  const file: HistoryFile = { version: 1, contract, savedAt: now, bars };
  return JSON.stringify(file);
}
