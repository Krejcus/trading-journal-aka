import { createStore, get, getMany, promisifyRequest, update } from 'idb-keyval';
import type { BacktestRun } from './backtestTypes';
import type { MarketCandle, loadMarketCandles } from './marketData';
import type { BacktestRunChanges } from './backtestRunService';
import { shotKey } from './replayPersonal';
import { playbookKey, validPlaybook, type PlaybookData } from './replayPlaybook';
import { noInk } from './replayInkMemory';
import { mentorMemoryKey } from './replayMentor';

// No cloud session, broker account, or journal rows are created for a private
// copy. Only known v27 keys are mapped. Never import arbitrary IndexedDB keys.
const prefix = 'alphatrade:backtest-run:preview:';
const index = 'alphatrade:backtest-runs:preview:index:v2';
const log = 'at:replay-mentor:v1:';
const book = 'at:replay-playbook:v1:';
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9._-]{1,160}$/.test(v);
const ownerOK = (owner: string) => id(owner) && owner !== 'preview';
const market = (v: unknown) => v === 'MNQ' || v === 'NQ';
const localKey = (owner: string, kind: string, ref = '') =>
  'at:replay-import:v1:' + JSON.stringify([owner, kind, ref]);
const invalid = (): never => {
  throw Error('Záloha Replaye není úplná nebo nepatří místnímu Mentorovi. Původní data se nezměnila.');
};
export type ArchiveTape = { id: string; market: string; contract: string; bars: MarketCandle[] };
type Copy = BacktestRun & {
  persistence: { userId: string; cloudRevision: null; personal: true };
  config: { archiveId?: string };
};
type Entry = { key: string; value: unknown; kind: 'run' | 'tape' | 'memory' | 'book' | 'shot' };
type Input = { version: number; rows: [string, any][]; tapes: ArchiveTape[] };

function validBar(b: MarketCandle, i: number, all: MarketCandle[]) {
  return (
    b &&
    Number.isSafeInteger(b.time) &&
    b.time > 0 &&
    (!i || all[i - 1].time < b.time) &&
    [b.low, b.high, b.open, b.close].every(Number.isFinite) &&
    b.low <= Math.min(b.open, b.close) &&
    b.high >= Math.max(b.open, b.close) &&
    (b.volume == null || (Number.isFinite(b.volume) && b.volume >= 0))
  );
}
function scope(key: string, start: string, length: number) {
  const values = JSON.parse(key.slice(start.length));
  if (
    !Array.isArray(values) ||
    values.length !== length ||
    values[0] !== 'preview' ||
    values[1] !== 'sim' ||
    !values.every((v) => typeof v === 'string' && v.length <= 240)
  )
    invalid();
  return values as string[];
}
export function planReplayTransfer(owner: string, payload: unknown) {
  const bundle = payload as Input;
  if (
    !ownerOK(owner) ||
    bundle?.version !== 28 ||
    !Array.isArray(bundle.rows) ||
    !Array.isArray(bundle.tapes) ||
    bundle.rows.length > 30000 ||
    bundle.tapes.length > 2000
  )
    invalid();
  const tapes = new Map<string, ArchiveTape>();
  const entries: Entry[] = [];
  for (const tape of bundle.tapes) {
    if (
      !tape ||
      !id(tape.id) ||
      tapes.has(tape.id) ||
      !market(tape.market) ||
      typeof tape.contract !== 'string' ||
      tape.contract.length > 100 ||
      !Array.isArray(tape.bars) ||
      !tape.bars.length ||
      !tape.bars.every(validBar)
    )
      invalid();
    tapes.set(tape.id, tape);
    entries.push({ kind: 'tape', key: localKey(owner, 'tape', tape.id), value: tape });
  }
  const runs = new Set<string>(),
    keys = new Set<string>();
  for (const row of bundle.rows) {
    if (!Array.isArray(row) || row.length !== 2) invalid();
    const [key, r] = row;
    if (typeof key !== 'string' || key.length > 1000 || keys.has(key) || !r) invalid();
    keys.add(key);
    if (!key.startsWith(prefix)) continue;
    const tape = tapes.get(r.config?.archiveId ?? 'july'),
      rt = r.runtimeState;
    if (
      !id(r.id) ||
      key !== prefix + r.id + ':v2' ||
      r.persistence?.userId !== 'preview' ||
      r.accountId !== 'sim' ||
      !tape ||
      tape.market !== r.executionSymbol ||
      r.config?.executionInstrument !== r.executionSymbol ||
      !Array.isArray(r.config.instruments) ||
      r.config.instruments.length !== 1 ||
      r.config.instruments[0] !== r.executionSymbol ||
      typeof r.name !== 'string' ||
      (r.config.strategy != null && typeof r.config.strategy !== 'string') ||
      r.config.researchBinding ||
      !Number.isSafeInteger(r.revision) ||
      r.revision < 0 ||
      !Number.isSafeInteger(r.startAt) ||
      !Number.isSafeInteger(r.endAt) ||
      r.startAt >= r.endAt ||
      !rt?.replay ||
      ![rt.orders, rt.fills, rt.closedTrades, rt.notes ?? [], rt.orderEvents ?? []].every(Array.isArray) ||
      !r.workspaceState ||
      typeof r.workspaceState !== 'object' ||
      (rt.replay.cursorTime != null &&
        (!tape.bars.some((b) => b.time === rt.replay.cursorTime) ||
          rt.replay.cursorTime * 1000 < r.startAt ||
          rt.replay.cursorTime * 1000 >= r.endAt))
    )
      invalid();
    const value: Copy = {
      ...r,
      persistence: { userId: owner, cloudRevision: null, personal: true },
      runtimeState: { ...rt, replay: { ...rt.replay, playing: false } },
    };
    runs.add(value.id);
    entries.push({ kind: 'run', key: localKey(owner, 'run', value.id), value });
  }
  if (!runs.size) invalid();
  for (const [key, value] of bundle.rows) {
    if (key === index) {
      if (!Array.isArray(value) || !value.every((v) => runs.has(v))) invalid();
    } else if (key.startsWith(log)) {
      const suffix = key.endsWith(':study-v1') ? ':study-v1' : '';
      const [, , run] = scope(key.slice(0, key.length - suffix.length), log, 3);
      if (!runs.has(run) || !Array.isArray(value) || value.some((v) => !v || typeof v.id !== 'string'))
        invalid();
      entries.push({ kind: 'memory', key: mentorMemoryKey(owner, 'sim', run)! + suffix, value });
    } else if (key.startsWith(book)) {
      const [, , symbol, strategy] = scope(key, book, 4);
      if (!market(symbol) || !validPlaybook(value)) invalid();
      entries.push({ kind: 'book', key: playbookKey(owner, 'sim', symbol, strategy)!, value });
    } else if (key.startsWith('replay25:shot:')) {
      if (
        !runs.has(value.run) ||
        !id(value.id) ||
        key !== 'replay25:shot:' + value.run + ':' + value.id ||
        (value.image !== undefined &&
          (typeof value.image !== 'string' || !/^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(value.image)))
      )
        invalid();
      entries.push({ kind: 'shot', key: shotKey(owner, value.run, value.id), value });
    } else if (!key.startsWith(prefix)) invalid();
  }
  if (new Set(entries.map((e) => e.key)).size !== entries.length) invalid();
  return { runs: [...runs], entries };
}

function union<T>(fresh: T[], fromMac: T[], key: (v: T) => string) {
  const seen = new Set(fresh.map(key));
  return fresh.concat(fromMac.filter((v) => !seen.has(key(v))));
}
export function mergeBooks(fresh: PlaybookData, fromMac: PlaybookData): PlaybookData {
  if (!validPlaybook(fresh) || !validPlaybook(fromMac)) invalid();
  const a = fresh.drawings ?? noInk,
    b = fromMac.drawings ?? noInk;
  const merged: PlaybookData = {
    ...fresh,
    method: fresh.method ?? fromMac.method,
    samples: union(fresh.samples, fromMac.samples, (v) => v.source),
    rules: union(fresh.rules, fromMac.rules, (v) => v.pattern),
    drawings:
      !fresh.drawings && !fromMac.drawings
        ? undefined
        : {
            records: union(a.records, b.records, (v) => v.key),
            rules: { ...b.rules, ...a.rules },
          },
  };
  if (!validPlaybook(merged)) invalid();
  return merged;
}

// Single read/write transaction, shared with idb-keyval. An interrupted or
// rejected transfer cannot publish a half imported session. Importing the same
// file again cannot replace local edits or reset the user's sharing settings.
export async function importReplayCopy(owner: string, payload: unknown) {
  const plan = planReplayTransfer(owner, payload);
  const privateStore = createStore('keyval-store', 'keyval');
  const indexKey = localKey(owner, 'ids');
  let added = 0,
    merged = 0;
  await privateStore('readwrite', async (store) => {
    const complete = promisifyRequest(store.transaction);
    try {
      const reads = [
        indexKey,
        ...plan.entries.map((e) => e.key),
        ...plan.runs.map((r) => 'alphatrade:backtest-run:' + owner + ':' + r + ':v2'),
      ];
      const [ids, ...values] = await Promise.all(reads.map((k) => promisifyRequest(store.get(k))));
      if (values.slice(plan.entries.length).some(Boolean))
        throw Error('Shodné ID patří jiné webové session. Import jsem zastavila.');
      plan.entries.forEach((entry, i) => {
        const previous = values[i];
        if (previous === undefined) {
          store.add(entry.value, entry.key);
          if (entry.kind === 'run') added++;
        } else if (entry.kind === 'book') {
          const next = mergeBooks(previous, entry.value as PlaybookData);
          if (JSON.stringify(previous) !== JSON.stringify(next)) {
            store.put(next, entry.key);
            merged++;
          }
        } else if (entry.kind === 'memory') {
          const next = union<any>(previous, entry.value as any[], (v) => v.id);
          if (next.length !== previous.length) {
            store.put(next, entry.key);
            merged++;
          }
        } else if (entry.kind === 'tape' && JSON.stringify(previous) !== JSON.stringify(entry.value)) {
          throw Error('Archiv se stejným označením obsahuje jiné svíčky. Původní kopie zůstala zachovaná.');
        }
      });
      store.put([...new Set([...(ids ?? []), ...plan.runs])], indexKey);
    } catch (error) {
      try {
        store.transaction.abort();
      } catch {}
      await complete.catch(() => {});
      throw error;
    }
    await complete;
  });
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel('at-replay-playbook-refresh-v1');
    channel.postMessage(null);
    channel.close();
  }
  return {
    added,
    merged,
    total: plan.runs.length,
    books: plan.entries.filter((e) => e.kind === 'book').length,
  };
}
export async function macCopies(owner: string) {
  if (!ownerOK(owner)) return [];
  const ids = (await get<string[]>(localKey(owner, 'ids'))) ?? [];
  const items = await getMany<Copy>(ids.map((run) => localKey(owner, 'run', run)));
  return items
    .filter((r): r is Copy => r?.persistence?.userId === owner && r.accountId === 'sim')
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function saveCopy(owner: string, run: BacktestRun, changes: BacktestRunChanges) {
  if (!ownerOK(owner) || (run as Copy).persistence?.userId !== owner || run.accountId !== 'sim') invalid();
  const next = {
    ...run,
    ...changes,
    persistence: { userId: owner, cloudRevision: null, personal: true },
    revision: run.revision + 1,
    updatedAt: Date.now(),
  } as Copy;
  await update<Copy>(localKey(owner, 'run', run.id), (current) => {
    if (current?.persistence?.userId !== owner || current?.revision !== run.revision)
      throw Error('Tento replay byl změněn v jiné kartě. Uložení jsem zastavila.');
    return next;
  });
  return next;
}
export async function readCopyTape(owner: string, run: BacktestRun) {
  const copy = run as Copy;
  if (!ownerOK(owner) || copy.persistence?.userId !== owner || copy.accountId !== 'sim') invalid();
  const tape = await get<ArchiveTape>(localKey(owner, 'tape', copy.config.archiveId ?? 'july'));
  if (!tape || tape.market !== copy.executionSymbol) invalid();
  return tape;
}
export function copyLoader(tape: ArchiveTape, startAt: number): typeof loadMarketCandles {
  return async ({ symbol, start, end, schema = 'ohlcv-1m' }) => {
    if (!symbol.startsWith(tape.market)) invalid();
    let candles = tape.bars.filter((b) => b.time * 1000 >= +start && b.time * 1000 < +end);
    if (schema === 'ohlcv-1h') {
      const hourly = new Map<number, MarketCandle>();
      for (const b of candles) {
        const time = Math.floor(b.time / 3600) * 3600;
        if (time * 1000 < +start || (time + 3600) * 1000 > Math.min(+end, startAt)) continue;
        const h = hourly.get(time);
        if (!h) hourly.set(time, { ...b, time });
        else {
          h.high = Math.max(h.high, b.high);
          h.low = Math.min(h.low, b.low);
          h.close = b.close;
          if (h.volume != null && b.volume != null) h.volume += b.volume;
          else delete h.volume;
        }
      }
      candles = [...hourly.values()];
    }
    return {
      provider: 'archive',
      dataset: 'archive',
      schema,
      symbol,
      sourceSymbol: tape.contract,
      start: start.toISOString(),
      end: end.toISOString(),
      candles,
    };
  };
}
