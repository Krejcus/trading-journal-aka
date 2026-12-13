import { supabase } from './supabase';
import { get as idbGet, getMany as idbGetMany, setMany as idbSetMany } from 'idb-keyval';

import type { MarketCandle, MarketCandleResponse, MarketDataSchema } from './marketDataCalculations';
import { priceDistanceFromCandle, quarterlyContractsAround, resolveMarketSymbol } from './marketDataCalculations';
import { requestCandleStore } from './candleStoreClient';
export * from './marketDataCalculations';

const requestCache = new Map<string, Promise<MarketCandleResponse>>();
const MARKET_CACHE_VERSION = 'databento-glbx-ohlcv-v2';
const MARKET_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface StoredMarketResponse {
  expiresAt: number;
  value: MarketCandleResponse;
}

/**
 * Svíčky se skladují po UTC dnech, ne po oknech požadavků.
 *
 * Původní cache měla klíč `schema|symbol|start|end` — přesné hranice okna.
 * Hranice segmentů se ale odvíjejí od pozice kurzoru při otevření session,
 * takže otevření jindy znamenalo jiné hranice, cache miss a nový PLACENÝ
 * Databento request na data, která už na disku ležela pod jiným klíčem.
 * Denní kbelík je deterministický: požadavek se poskládá z hotových dnů
 * a od Databenta se dotáhnou jen ty chybějící.
 */
const DAY_BUCKET_VERSION = 'databento-glbx-day-v1';
const DAY_MS = 24 * 60 * 60 * 1000;
/** Margin od „teď": den se cachuje, až když je bezpečně uzavřený u poskytovatele. */
const HISTORICAL_DELAY_MS = 24 * 60 * 60 * 1000;
const DAY_COMPLETE_MARGIN_MS = HISTORICAL_DELAY_MS + 60 * 60 * 1000;
/** 1m po 14 dnech (limit Databento okna ~16 dní); 1h po měsících, viz `splitAtUtcMonths`. */
const FETCH_CHUNK_DAYS = 14;

interface StoredDayBucket {
  expiresAt: number;
  coveredThroughMs?: number;
  /** Prázdné pole je platný obsah — soboty a svátky se jinak stahovaly pořád dokola. */
  candles: MarketCandle[];
}

const dayBucketKey = (schema: MarketDataSchema, symbol: string, dayStartMs: number): string =>
  `${DAY_BUCKET_VERSION}|${schema}|${symbol}|${new Date(dayStartMs).toISOString().slice(0, 10)}`;

/** UTC dny (začátky v ms) pokrývající [startMs, endMs). */
const dayStartsIn = (startMs: number, endMs: number): number[] => {
  const days: number[] = [];
  for (let day = Math.floor(startMs / DAY_MS) * DAY_MS; day < endMs; day += DAY_MS) days.push(day);
  return days;
};

/** Souvislé běhy chybějících dnů → co nejméně requestů. */
const contiguousRanges = (dayStarts: number[]): Array<{ startMs: number; endMs: number }> => {
  const ranges: Array<{ startMs: number; endMs: number }> = [];
  for (const day of dayStarts) {
    const last = ranges[ranges.length - 1];
    if (last && last.endMs === day) last.endMs = day + DAY_MS;
    else ranges.push({ startMs: day, endMs: day + DAY_MS });
  }
  return ranges;
};

const splitRange = (range: { startMs: number; endMs: number }, chunkMs: number): Array<{ startMs: number; endMs: number }> => {
  const chunks: Array<{ startMs: number; endMs: number }> = [];
  for (let start = range.startMs; start < range.endMs; start += chunkMs) {
    chunks.push({ startMs: start, endMs: Math.min(range.endMs, start + chunkMs) });
  }
  return chunks;
};

/**
 * 1h po kalendářních měsících UTC — stejné hranice jako období skladu
 * svíček, takže každý request zabere jedno období a souběžné requesty si
 * nečekají na cizí stahování. Databento vrací 1h pro kontinuální symbol
 * pomalu (~1 s na 3 dny, změřeno 26. 10. 2026): dřívějších 300 dní trvalo
 * ~100 s, sklad stahování po 65 s utnul a starší HTF historie se nikdy
 * nenačetla. Měsíc trvá ~10 s a měsíce běží souběžně.
 */
const splitAtUtcMonths = (range: { startMs: number; endMs: number }): Array<{ startMs: number; endMs: number }> => {
  const chunks: Array<{ startMs: number; endMs: number }> = [];
  for (let start = range.startMs; start < range.endMs;) {
    const date = new Date(start);
    const nextMonth = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    const end = Math.min(range.endMs, nextMonth);
    chunks.push({ startMs: start, endMs: end });
    start = end;
  }
  return chunks;
};

export const splitCandleFetchRange = (
  schema: MarketDataSchema,
  range: { startMs: number; endMs: number },
): Array<{ startMs: number; endMs: number }> =>
  schema === 'ohlcv-1h' ? splitAtUtcMonths(range) : splitRange(range, FETCH_CHUNK_DAYS * DAY_MS);

export class MarketDataError extends Error {
  constructor(message: string, public readonly code = 'market-data-error', public readonly httpStatus?: number) {
    super(message);
    this.name = 'MarketDataError';
  }
}

const finiteNumber = (value: unknown): number | null => {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const parseFunctionError = async (error: any): Promise<MarketDataError> => {
  try {
    const response = error?.context;
    if (response instanceof Response) {
      const payload = await response.clone().json();
      if (payload?.error) return new MarketDataError(String(payload.message || payload.error), String(payload.error), response.status);
    }
  } catch {
    // Supabase can return a non-JSON gateway response. The generic message below is clearer.
  }
  const message = String(error?.message || '');
  if (/failed to send.*edge function|failed to fetch/i.test(message)) {
    return new MarketDataError('Datová funkce ještě není nasazená nebo není z lokálního prostředí dostupná.', 'endpoint-unavailable');
  }
  return new MarketDataError(message || 'Historická tržní data se nepodařilo načíst.');
};

const parseCandleRows = (rows: unknown): MarketCandle[] => {
  if (!Array.isArray(rows)) return [];
  return rows.map((row: any) => ({
    time: finiteNumber(row.time),
    open: finiteNumber(row.open),
    high: finiteNumber(row.high),
    low: finiteNumber(row.low),
    close: finiteNumber(row.close),
    volume: finiteNumber(row.volume) || 0,
  })).filter((row: any): row is MarketCandle =>
    row.time !== null && row.open !== null && row.high !== null && row.low !== null && row.close !== null,
  );
};

/** Jeden síťový request. `no-data` je tady legitimní odpověď (víkend, svátek). */
const fetchLegacyCandleRange = async (
  symbol: string,
  schema: MarketDataSchema,
  startMs: number,
  endMs: number,
): Promise<{ candles: MarketCandle[]; estimatedCostUsd: number; sourceSymbol?: string; coveredThroughMs: number }> => {
  const { data, error } = await supabase.functions.invoke('market-candles', {
    body: { symbol, start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString(), schema },
  });
  if (error) throw await parseFunctionError(error);
  if (data?.error) {
    if (String(data.error) === 'no-data') return { candles: [], estimatedCostUsd: 0, coveredThroughMs: Math.min(endMs, Date.now() - HISTORICAL_DELAY_MS) };
    throw new MarketDataError(String(data.message || data.error), String(data.error));
  }
  const candles = parseCandleRows(data?.candles);
  candles.sort((a, b) => a.time - b.time);
  return {
    candles,
    coveredThroughMs: Math.min(endMs, typeof data?.end === 'string' && Number.isFinite(Date.parse(data.end)) ? Date.parse(data.end) : Date.now() - HISTORICAL_DELAY_MS),
    estimatedCostUsd: finiteNumber(data?.estimatedCostUsd) ?? 0,
    sourceSymbol: typeof data?.sourceSymbol === 'string' ? data.sourceSymbol : undefined,
  };
};

// Soukromý sklad svíček (docs/CANDLE_STORE_SERVER_HANDOFF.md). Když nepatří
// tomuto uživateli, do konce relace se už nezkouší; když není dosažitelný
// (i nenasazená funkce = CORS chyba), pár minut ne.
let candleStoreDisabledUntil = 0;
const STORE_RETRY_AFTER_UNREACHABLE_MS = 5 * 60_000;
const candleStoreBypassed = () => {
  try { return window.localStorage.getItem('at:dev:candle-store') === 'off'; } catch { return false; }
};

/** Sklad svíček, při jeho nedostupnosti dosavadní `market-candles`. */
const fetchCandleRange = async (
  symbol: string,
  schema: MarketDataSchema,
  startMs: number,
  endMs: number,
): Promise<{ candles: MarketCandle[]; estimatedCostUsd: number; sourceSymbol?: string; coveredThroughMs: number }> => {
  if (Date.now() < candleStoreDisabledUntil || candleStoreBypassed()) return fetchLegacyCandleRange(symbol, schema, startMs, endMs);
  const outcome = await requestCandleStore(
    body => supabase.functions.invoke('market-candle-store', { body }),
    { symbol, schema, start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() },
  );
  if (outcome.kind === 'fallback') {
    if (outcome.disable === 'session') candleStoreDisabledUntil = Infinity;
    else if (outcome.disable === 'temporary') candleStoreDisabledUntil = Date.now() + STORE_RETRY_AFTER_UNREACHABLE_MS;
    return fetchLegacyCandleRange(symbol, schema, startMs, endMs);
  }
  if (outcome.kind === 'no-data') return { candles: [], estimatedCostUsd: 0, coveredThroughMs: Math.min(endMs, Date.now() - HISTORICAL_DELAY_MS) };
  if (outcome.kind === 'error') throw new MarketDataError(outcome.message, outcome.code);
  const data = outcome.data;
  const candles = parseCandleRows(data.candles);
  candles.sort((a, b) => a.time - b.time);
  return {
    candles,
    coveredThroughMs: Math.min(endMs, typeof data.end === 'string' && Number.isFinite(Date.parse(data.end)) ? Date.parse(data.end) : Date.now() - HISTORICAL_DELAY_MS),
    estimatedCostUsd: finiteNumber(data.estimatedCostUsd) ?? 0,
    sourceSymbol: typeof data.sourceSymbol === 'string' ? data.sourceSymbol : undefined,
  };
};

/** Rozřeže stažené svíčky do denních kbelíků; neuzavřené dny se necachují. */
const storeDayBuckets = async (
  schema: MarketDataSchema,
  symbol: string,
  candles: MarketCandle[],
  coveredStartMs: number,
  coveredEndMs: number,
): Promise<void> => {
  const now = Date.now();
  const entries: Array<[string, StoredDayBucket]> = [];
  for (const day of dayStartsIn(coveredStartMs, coveredEndMs)) {
    if (day < coveredStartMs || day + DAY_MS > coveredEndMs) continue;
    if (day + DAY_MS > now - DAY_COMPLETE_MARGIN_MS) continue;
    const startSec = day / 1000;
    const endSec = (day + DAY_MS) / 1000;
    entries.push([
      dayBucketKey(schema, symbol, day),
      { expiresAt: now + MARKET_CACHE_TTL_MS, coveredThroughMs: coveredEndMs, candles: candles.filter(c => c.time >= startSec && c.time < endSec) },
    ]);
  }
  if (!entries.length) return;
  try {
    await idbSetMany(entries);
  } catch {
    // A full/blocked browser cache must never make the chart itself fail.
  }
};

export async function loadMarketCandles(params: {
  symbol: string;
  start: Date;
  end: Date;
  schema?: MarketDataSchema;
}): Promise<MarketCandleResponse> {
  const schema = params.schema ?? 'ohlcv-1m';
  const startMs = params.start.getTime();
  const endMs = params.end.getTime();
  const startIso = params.start.toISOString();
  const endIso = params.end.toISOString();
  const cacheKey = `${schema}|${params.symbol}|${startIso}|${endIso}`;
  const cached = requestCache.get(cacheKey);
  if (cached) return cached;

  const request = (async (): Promise<MarketCandleResponse> => {
    // Starší okenní cache poslouží jako bezplatná migrace: přesná shoda okna se
    // vrátí rovnou a po cestě se rozřeže do denních kbelíků, ať příště poslouží
    // i požadavkům s jinými hranicemi.
    try {
      const legacy = await idbGet<StoredMarketResponse>(`${MARKET_CACHE_VERSION}|${cacheKey}`);
      if (legacy?.expiresAt > Date.now() && legacy.expiresAt - MARKET_CACHE_TTL_MS >= endMs + DAY_COMPLETE_MARGIN_MS
        && Array.isArray(legacy.value?.candles) && legacy.value.candles.length > 0) {
        void storeDayBuckets(schema, params.symbol, legacy.value.candles, startMs, endMs);
        return legacy.value;
      }
    } catch {
      // IndexedDB can be unavailable in private mode. Network loading still works.
    }

    const days = dayStartsIn(startMs, endMs);
    const buckets = new Map<number, MarketCandle[]>();
    try {
      const stored = await idbGetMany<StoredDayBucket>(days.map(day => dayBucketKey(schema, params.symbol, day)));
      stored.forEach((bucket, index) => {
        const coveredThrough = bucket?.coveredThroughMs ?? (bucket?.expiresAt - MARKET_CACHE_TTL_MS - DAY_COMPLETE_MARGIN_MS);
        // Long-lived reuse only for fully published, nonempty named contracts.
        // Continuous symbols can roll and legacy buckets may lack coverage.
        const archived = bucket?.coveredThroughMs != null && /^(?:MNQ|NQ)[HMUZ]\d{1,2}$/.test(params.symbol)
          && Array.isArray(bucket.candles) && bucket.candles.length > 0
          && bucket.expiresAt + 335 * DAY_MS > Date.now();
        if (bucket && (bucket.expiresAt > Date.now() || archived) && coveredThrough >= days[index] + DAY_MS && Array.isArray(bucket.candles)) {
          buckets.set(days[index], bucket.candles);
        }
      });
    } catch {
      // Bez IndexedDB prostě stáhneme všechno ze sítě.
    }

    let estimatedCostUsd = 0;
    let coveredThroughMs = endMs;
    let sourceSymbol: string | undefined;
    const missing = days.filter(day => !buckets.has(day));
    if (missing.length) {
      const chunks = contiguousRanges(missing)
        // Full old UTC days remain reusable buckets. At the publication edge,
        // rounding a partial day up to midnight would ask the store for future
        // data (409) and force a large, partially resolved legacy query.
        .map(range => ({ ...range, endMs: range.endMs > Date.now() - DAY_COMPLETE_MARGIN_MS ? Math.min(range.endMs, endMs) : range.endMs }))
        .flatMap(range => splitCandleFetchRange(schema, range));
      const results = await Promise.allSettled(chunks.map(chunk =>
        fetchCandleRange(params.symbol, schema, chunk.startMs, chunk.endMs)));
      const now = Date.now();
      const toStore: Array<[string, StoredDayBucket]> = [];
      results.forEach((outcome, index) => {
        if (outcome.status !== 'fulfilled') return;
        const result = outcome.value;
        estimatedCostUsd += result.estimatedCostUsd;
        sourceSymbol ??= result.sourceSymbol;
        const chunk = chunks[index];
        if (result.coveredThroughMs < chunk.endMs) coveredThroughMs = Math.min(coveredThroughMs, result.coveredThroughMs);
        // Each UTC day is assigned once, including empty sessions.
        const grouped = new Map<number, MarketCandle[]>();
        for (const candle of result.candles) {
          const key = Math.floor(candle.time / 86400) * DAY_MS;
          const rows = grouped.get(key);
          if (rows) rows.push(candle);
          else grouped.set(key, [candle]);
        }
        for (let day = chunk.startMs; day < chunk.endMs; day += DAY_MS) {
          const dayCandles = grouped.get(day) ?? [];
          buckets.set(day, dayCandles);
          if (day + DAY_MS <= now - DAY_COMPLETE_MARGIN_MS && day + DAY_MS <= result.coveredThroughMs) {
            toStore.push([
              dayBucketKey(schema, params.symbol, day),
              { expiresAt: now + MARKET_CACHE_TTL_MS, coveredThroughMs: result.coveredThroughMs, candles: dayCandles },
            ]);
          }
        }
      });
      try {
        if (toStore.length) await idbSetMany(toStore);
      } catch {
        // A full/blocked browser cache must never make the chart itself fail.
      }
      // Preserve independently completed days even when another chunk failed.
      // Still reject this whole requested window: a failed chunk must never be
      // represented as an empty day or as verified complete coverage.
      const failed = results.find(result => result.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
    }

    const startSec = Math.floor(startMs / 1000);
    const endSec = Math.floor(endMs / 1000);
    const candles = days
      .flatMap(day => buckets.get(day) ?? [])
      .filter(candle => candle.time >= startSec && candle.time < endSec)
      .sort((a, b) => a.time - b.time);
    if (candles.length === 0) throw new MarketDataError('Pro zvolené okno nejsou dostupné žádné MNQ svíčky.', 'no-data');
    return {
      provider: 'databento',
      dataset: 'GLBX.MDP3',
      schema,
      symbol: params.symbol,
      sourceSymbol,
      start: startIso,
      end: new Date(coveredThroughMs).toISOString(),
      estimatedCostUsd: estimatedCostUsd > 0 ? estimatedCostUsd : undefined,
      candles,
    };
  })();

  requestCache.set(cacheKey, request);
  try {
    const response = await request;
    // A window near the publication boundary can become fuller on retry.
    if ((endMs > Date.now() - DAY_COMPLETE_MARGIN_MS || Date.parse(response.end) < endMs)
      && requestCache.get(cacheKey) === request) requestCache.delete(cacheKey);
    return response;
  } catch (error) {
    requestCache.delete(cacheKey);
    throw error;
  }
}

/** Cena vstupu, která je od svíčky dál než tohle, patří jinému kontraktu. */
const CONTRACT_MISMATCH_POINTS = 10;

/**
 * Svíčky pro graf obchodu. Obchod bez uloženého kontraktu jde na kontinuální
 * `.v.0` (objemový lídr). V týdnu rolloveru ale obchod mohl proběhnout na
 * druhém kontraktu — pak by box, šipky i čáry ležely stovky bodů mimo graf.
 * Když cena vstupu do svíčky nesedí, zkusí se aktuální a příští čtvrtletní
 * kontrakt a vezme se ten, kterému cena odpovídá.
 */
/**
 * Kontrakt pro víc obchodů najednou (review týdne přes rollover): kontinuální
 * řada platí pro obchody, jejichž vstup sedí na svíčku; ostatní dostanou
 * nejbližší kvartální kontrakt. Každý kontrakt se stáhne jen jednou.
 */
export async function resolveContractsForEntries(params: {
  entries: ReadonlyArray<{ key: string; at: number; price: number }>;
  primary: MarketCandleResponse;
  candidates: (atMs: number) => string[];
  load: (symbol: string) => Promise<MarketCandleResponse>;
}): Promise<Map<string, MarketCandleResponse>> {
  const result = new Map<string, MarketCandleResponse>();
  const loads = new Map<string, Promise<MarketCandleResponse | null>>();
  const loadOnce = (symbol: string) => {
    if (!loads.has(symbol)) loads.set(symbol, params.load(symbol).catch(() => null));
    return loads.get(symbol)!;
  };
  for (const entry of params.entries) {
    const distance = Number.isFinite(entry.price) ? priceDistanceFromCandle(params.primary.candles, entry.at, entry.price) : null;
    if (distance == null || distance <= CONTRACT_MISMATCH_POINTS) { result.set(entry.key, params.primary); continue; }
    let best = { response: params.primary, distance };
    for (const contract of params.candidates(entry.at)) {
      const response = await loadOnce(contract);
      if (!response) continue;
      const candidate = priceDistanceFromCandle(response.candles, entry.at, entry.price);
      if (candidate != null && candidate < best.distance) best = { response, distance: candidate };
      if (candidate === 0) break;
    }
    result.set(entry.key, best.response);
  }
  return result;
}

export async function loadMarketCandlesForEntries(params: {
  root: 'MNQ' | 'NQ';
  start: Date;
  end: Date;
  entries: ReadonlyArray<{ key: string; at: number; price: number }>;
}): Promise<Map<string, MarketCandleResponse>> {
  const primary = await loadMarketCandles({ symbol: resolveMarketSymbol(params.root), start: params.start, end: params.end });
  return resolveContractsForEntries({
    entries: params.entries,
    primary,
    candidates: atMs => quarterlyContractsAround(params.root, atMs),
    load: symbol => loadMarketCandles({ symbol, start: params.start, end: params.end }),
  });
}

export async function loadTradeMarketCandles(params: {
  root: 'MNQ' | 'NQ';
  tradeSymbol?: string;
  start: Date;
  end: Date;
  entryMs: number;
  entryPrice?: number | null;
}): Promise<MarketCandleResponse> {
  const symbol = resolveMarketSymbol(params.root, params.tradeSymbol);
  const primary = await loadMarketCandles({ symbol, start: params.start, end: params.end });
  const price = Number(params.entryPrice);
  if (!symbol.endsWith('.v.0') || !Number.isFinite(price)) return primary;
  const distance = priceDistanceFromCandle(primary.candles, params.entryMs, price);
  if (distance == null || distance <= CONTRACT_MISMATCH_POINTS) return primary;
  let best: { response: MarketCandleResponse; distance: number } = { response: primary, distance };
  for (const contract of quarterlyContractsAround(params.root, params.entryMs)) {
    try {
      const response = await loadMarketCandles({ symbol: contract, start: params.start, end: params.end });
      const candidate = priceDistanceFromCandle(response.candles, params.entryMs, price);
      if (candidate != null && candidate < best.distance) best = { response, distance: candidate };
      if (candidate === 0) break;
    } catch { /* kontrakt bez dat: zůstane kontinuální řada */ }
  }
  return best.response;
}
