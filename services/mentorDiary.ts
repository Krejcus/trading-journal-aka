import { archiveSources, type ArchivedRow, type MentorScene } from './mentorArchive';
import { readMemories, type MemoryKind } from './mentorMemory';

/** Archiv mentora poskládaný po dnech replaye. Čte ho zápis pro Obsidian i shrnutí. */
const ZONE = 'Europe/Prague';
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const clockFormat = new Intl.DateTimeFormat('cs-CZ', { timeZone: ZONE, hour: '2-digit', minute: '2-digit' });
export const dayOf = (seconds: number) => dayFormat.format(seconds * 1000);
export const clockOf = (seconds: number) => clockFormat.format(seconds * 1000);

export const DIARY_LABEL: Record<MemoryKind | 'note' | 'order' | 'drawing', string> = {
  said: 'Ty', mentor: 'Mentor', answer: 'Tvoje vysvětlení', rule: 'Nové pravidlo', refused: 'Odmítnuté pravidlo', prep: 'Příprava', entry: 'Vstup', result: 'Výsledek', level: 'Level',
  note: 'Mentor se ptá', order: 'Úprava obchodu', drawing: 'Kresba',
};
export interface DiaryItem { id: string; kind: keyof typeof DIARY_LABEL; time: number; at: number; run: string; text: string; r?: number; scene?: MentorScene | null }

/** Vzpomínky platné v celém účtu. Zapomenout jde i z jiného backtestu, než kde vznikly. */
export const aliveMemories = (rows: readonly ArchivedRow[]): Set<string> => new Set(readMemories(archiveSources(rows)).map(memory => memory.id));

/** `alive` předej, když `rows` jsou jen z jednoho backtestu. */
export function diaryDays(rows: readonly ArchivedRow[], alive?: ReadonlySet<string>): Map<string, DiaryItem[]> {
  const scenes = new Map<string, MentorScene>(), items = new Map<string, DiaryItem>();
  for (const row of rows) if (row.scene) scenes.set(row.id.slice('step:'.length), row.scene);
  for (const { id, kind, time, at, run, text, r } of readMemories(archiveSources(rows))) if (!alive || alive.has(id)) items.set(id, { id, kind, time, at, run, text, r, scene: scenes.get(id) });
  for (const row of rows) {
    const kind = row.kind.slice('step:'.length);
    if (!row.kind.startsWith('step:') || (kind !== 'note' && kind !== 'order' && kind !== 'drawing') || !row.body.trim() || items.has(row.id)) continue;
    items.set(row.id, { id: row.id, kind, time: Date.parse(row.market_at) / 1000, at: Date.parse(row.recorded_at), run: row.run_name || row.run_id, text: row.body });
  }
  const days = new Map<string, DiaryItem[]>();
  for (const item of [...items.values()].sort((a, b) => a.time - b.time || a.at - b.at)) days.set(dayOf(item.time), [...(days.get(dayOf(item.time)) ?? []), item]);
  return days;
}
