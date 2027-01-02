import { supabase } from './supabase';
import type { MentorFacts } from './mentorFacts';
import type { MentorStep } from './mentorJournal';
import type { MemorySource } from './mentorMemory';
import type { MentorLine, MentorRecord, MentorSource } from './mentorTraining';

/**
 * Archiv mentora v účtu (`mentor_archive`). Jen se do něj přidává a nezávisí na backtestu,
 * takže přežije jeho smazání, přetočení i strop deníku v prohlížeči.
 *
 * Zdrojem zápisu je deník a stav session, které už uložené jsou. Když se zápis nepovede,
 * nic se neztratí: při dalším otevření se porovná s archivem a chybějící se doplní.
 */
export interface ArchiveRow { run_id: string; run_name: string; id: string; rev: string; kind: string; market_at: string; recorded_at: string; body: string; data: unknown }
export type ArchivedRow = Pick<ArchiveRow, 'run_id' | 'run_name' | 'id' | 'kind' | 'market_at' | 'recorded_at' | 'body'> & { seq: number; data?: unknown; scene?: MentorScene | null };
type Trade = NonNullable<MentorSource['closedTrades']>[number] & { exitTime?: number };
export interface ArchiveInput { id: string; name?: string; steps: readonly MentorStep[]; records: readonly MentorRecord[]; trades: readonly Trade[]; positions: readonly { positionId?: string }[] }
/** Výsledek celé pozice. Po přetočení může tatáž pozice skončit jinak, proto se nesčítá po obchodech. */
export interface ArchivedResult { positionId: string; pnl: number; riskAmount?: number; entryTime: number; exitTime: number }

/** Stejný obsah má stejnou verzi, i když databáze přerovnala klíče. */
const canonical = (value: unknown): string => (Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
  : value && typeof value === 'object' ? `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}` : JSON.stringify(value) ?? 'null');
export const hash = (text: string): string => {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
};
/** Kroky se po vzniku nemění, tak se nepočítají při každém ukládání znovu. */
const revs = new WeakMap<object, string>();
const revOf = (data: object): string => {
  const rev = revs.get(data) ?? hash(canonical(data));
  revs.set(data, rev);
  return rev;
};
const iso = (ms: number) => new Date(ms).toISOString();
const bodyOf = (value: object): string => ('text' in value && typeof value.text === 'string' ? value.text : 'note' in value && value.note && typeof value.note === 'object' ? ['title', 'lead', 'question'].map(key => (value.note as Record<string, unknown>)[key]).filter(Boolean).join(' ') : '').slice(0, 20_000);

/** Všechno, co se v session stalo. Rozhovor se bere z deníku, protože ten zná i kresby k odpovědím. */
export function archiveRows({ id: run, name, steps, records, trades, positions }: ArchiveInput): ArchiveRow[] {
  const row = (id: string, kind: string, time: number, at: number, data: object): ArchiveRow => ({
    run_id: run, run_name: name ?? '', id, rev: revOf(data), kind, market_at: iso(time * 1000), recorded_at: iso(at), body: bodyOf(data), data,
  });
  const open = new Set(positions.map(position => position.positionId)), closed = new Map<string, ArchivedResult>();
  for (const trade of trades) {
    if (!trade.positionId || trade.exitTime === undefined || open.has(trade.positionId)) continue;
    const old = closed.get(trade.positionId);
    closed.set(trade.positionId, {
      positionId: trade.positionId, pnl: (old?.pnl ?? 0) + trade.pnl, entryTime: Math.min(old?.entryTime ?? Infinity, trade.entryTime), exitTime: Math.max(old?.exitTime ?? 0, trade.exitTime),
      // Jedna část bez rizika znamená neznámé riziko celku.
      riskAmount: trade.riskAmount && (!old || old.riskAmount) ? (old?.riskAmount ?? 0) + trade.riskAmount : undefined,
    });
  }
  // Prohlížeč bez deníku (jiný počítač, vymazaná data) zná rozhovor jen ze stavu session.
  const known = new Set(steps.map(step => step.id));
  const lines = records.flatMap(record => (record.kind === 'chat' ? record.talk : [])).filter(line => !known.has(line.id));
  return [
    ...lines.map(line => row(`step:${line.id}`, line.me ? 'step:said' : 'step:astra', line.time, line.at, line)),
    ...steps.map(step => row(`step:${step.id}`, `step:${step.kind}`, step.time, step.at, step)),
    ...records.filter(record => record.kind !== 'chat' && record.kind !== 'noted').map(record => row(`record:${record.id}`, `record:${record.kind}`, record.time, record.at, record)),
    ...[...closed.values()].map(result => row(`result:${result.positionId}`, 'result', result.exitTime, result.exitTime * 1000, result)),
  ];
}
export const archiveKey = (row: Pick<ArchiveRow, 'id' | 'rev'>) => `${row.id}|${row.rev}`;

/** Poskládá z archivu zdroje pro `readMemories`. U víc verzí platí poslední, u zpráv je text vždy stejný. */
export function archiveSources(rows: readonly ArchivedRow[]): (MemorySource & { mentor: MentorRecord[]; closedTrades: ArchivedResult[] })[] {
  const runs = new Map<string, { name: string; talk: Map<string, MentorLine>; records: Map<string, MentorRecord>; results: Map<string, ArchivedResult> }>();
  for (const row of [...rows].sort((a, b) => a.seq - b.seq)) {
    // Shrnutí napsal mentor sám. Nesmí se vydávat za to, co řekl Filip.
    if (row.kind === 'digest') continue;
    const run = runs.get(row.run_id) ?? { name: '', talk: new Map(), records: new Map(), results: new Map() };
    runs.set(row.run_id, run);
    run.name = row.run_name || run.name;
    if (row.kind === 'step:said' || row.kind === 'step:astra') {
      const id = row.id.slice('step:'.length);
      run.talk.set(id, { id, time: Date.parse(row.market_at) / 1000, at: Date.parse(row.recorded_at), me: row.kind === 'step:said', text: row.body });
    } else if (row.kind.startsWith('record:') && row.data) run.records.set(row.id, row.data as MentorRecord);
    else if (row.kind === 'result' && row.data) run.results.set(row.id, row.data as ArchivedResult);
  }
  return [...runs].map(([id, { name, talk, records, results }]) => {
    const lines = [...talk.values()].sort((a, b) => a.at - b.at);
    return { id, name, mentor: [...records.values(), ...(lines.length ? [{ id: 'chat', kind: 'chat' as const, time: lines[0].time, at: lines[0].at, talk: lines }] : [])], closedTrades: [...results.values()] };
  });
}
const LASTING = new Set<MentorRecord['kind']>(['rule', 'refuse', 'forget', 'answer', 'strategy', 'hindsight', 'case', 'myprep', 'again']);
/** Co Filip vysvětlil, platí i po smazání backtestu. Jeho obchody se do statistik nevracejí, smazal je. */
export const lessonsOfDeleted = (sources: ReturnType<typeof archiveSources>, existing: ReadonlySet<string>): MentorSource[] =>
  sources.filter(source => !existing.has(source.id)).flatMap(source => {
    const mentor = source.mentor.filter(record => LASTING.has(record.kind));
    return mentor.length ? [{ id: source.id, name: source.name, mentor }] : [];
  });

export interface MentorScene { price: number; window: MentorFacts['window']; levels: [string, number][]; bands: [string, number][]; trend?: { side: string; breaks: number } }
/** Co bylo na trhu, když zpráva vznikla. Jen k téže minutě, jinak by popisovala jinou chvíli. */
export const sceneOf = (facts: MentorFacts | null, time: number): MentorScene | undefined => (facts && Math.abs(facts.time - time) <= 60 ? {
  price: facts.price, window: facts.window, levels: facts.levels.map(level => [level.name, level.price]), bands: facts.bands.map(band => [band.name, band.price]),
  ...(facts.trend ? { trend: { side: facts.trend.side, breaks: facts.trend.breaks.length } } : {}),
} : undefined);

const PAGE = 1_000, BATCH = 200;
async function pages<T extends { seq: number }>(load: (after: number) => PromiseLike<{ data: unknown; error: unknown }>, start = 0): Promise<T[]> {
  const all: T[] = [];
  for (;;) {
    const { data, error } = await load(all.at(-1)?.seq ?? start);
    if (error) throw error;
    const page = (data ?? []) as T[];
    all.push(...page);
    if (page.length < PAGE) return all;
  }
}
/** Co už archiv z téhle session má. */
export const loadArchivedKeys = async (owner: string, run: string): Promise<Set<string>> => new Set((await pages<ArchivedRow & { rev: string }>(after => supabase.from('mentor_archive')
  .select('seq, id, rev').eq('user_id', owner).eq('run_id', run).gt('seq', after).order('seq').limit(PAGE))).map(archiveKey));
const TALK = ['step:said', 'step:astra'];
/** Kroky, které dávají smysl číst zpětně. Upozornění hlídače na trh jsou jen v archivu. */
export const DIARY = [...TALK, 'step:note', 'step:order', 'step:drawing'];
/** Všechno, z čeho se skládají vzpomínky, ze všech session. S `have` jen to, co přibylo. Kresby k odpovědím zůstávají v databázi. */
export async function loadArchive(owner: string, kinds: readonly string[] = TALK, have: readonly ArchivedRow[] = []): Promise<ArchivedRow[]> {
  // Dva dotazy nevidí stejný okamžik. Společná hranice by přeskočila krok uložený mezi nimi.
  const after = (steps: boolean) => have.reduce((max, row) => (row.kind.startsWith('step:') === steps ? Math.max(max, row.seq) : max), 0);
  const columns = 'seq, run_id, run_name, id, kind, market_at, recorded_at, body';
  const [steps, rest] = await Promise.all([
    pages<ArchivedRow>(from => supabase.from('mentor_archive').select(`${columns}, scene:data->scene`).eq('user_id', owner).in('kind', [...kinds]).gt('seq', from).order('seq').limit(PAGE), after(true)),
    pages<ArchivedRow>(from => supabase.from('mentor_archive').select(`${columns}, data`).eq('user_id', owner).not('kind', 'like', 'step:%').gt('seq', from).order('seq').limit(PAGE), after(false)),
  ]);
  return [...steps, ...rest];
}
/** Přidá řádky. Už uložené přeskočí, nikdy nic nepřepíše. */
export async function saveArchive(owner: string, rows: readonly ArchiveRow[], saved: (keys: string[]) => void): Promise<void> {
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    const { error } = await supabase.from('mentor_archive').upsert(batch.map(row => ({ ...row, user_id: owner })), { onConflict: 'user_id,run_id,id,rev', ignoreDuplicates: true });
    if (error) throw error;
    saved(batch.map(archiveKey));
  }
}
