// Ekonomický kalendář pro LIVE graf: čte se z /api/news-calendar (hodinová cache na CDN) a poslední známý týden
// se drží v zařízení, takže výpadek zdroje značky nesmaže. Jen zobrazení.
import type { NewsEvent, NewsImpact } from '../lib/liveNews';
import { apiUrl } from '../utils/runtimeConfig';

export const LIVE_NEWS_CACHE_KEY = 'at:live:news-calendar';
const REFRESH_MS = 30 * 60_000;
const KEEP_MS = 8 * 24 * 60 * 60_000;

export interface LiveNewsFeedState {
  events: NewsEvent[];
  /** Kdy přišla poslední úspěšná odpověď; null = zatím nikdy. */
  fetchedAt: number | null;
}

const EMPTY: LiveNewsFeedState = { events: [], fetchedAt: null };
const IMPACTS: readonly NewsImpact[] = ['high', 'medium', 'low'];

export function parseNewsEvents(value: unknown): NewsEvent[] {
  if (!Array.isArray(value)) return [];
  const events: NewsEvent[] = [];
  for (const row of value as Record<string, unknown>[]) {
    if (!row || typeof row !== 'object') continue;
    const { id, at, currency, impact, title, short, forecast, previous } = row;
    if (typeof id !== 'string' || typeof at !== 'number' || !Number.isFinite(at) || typeof title !== 'string' || !IMPACTS.includes(impact as NewsImpact)) continue;
    events.push({
      id, at, title, impact: impact as NewsImpact,
      currency: typeof currency === 'string' ? currency : '',
      short: typeof short === 'string' && short ? short : title,
      forecast: typeof forecast === 'string' ? forecast : '',
      previous: typeof previous === 'string' ? previous : '',
    });
  }
  return events.sort((a, b) => a.at - b.at);
}

export function parseNewsCache(raw: string | null | undefined, now: number): LiveNewsFeedState {
  if (!raw) return EMPTY;
  try {
    const value = JSON.parse(raw) as { events?: unknown; fetchedAt?: unknown } | null;
    const fetchedAt = typeof value?.fetchedAt === 'number' && Number.isFinite(value.fetchedAt) ? value.fetchedAt : null;
    if (fetchedAt === null || now - fetchedAt > KEEP_MS) return EMPTY;
    return { events: parseNewsEvents(value?.events), fetchedAt };
  } catch {
    return EMPTY;
  }
}

let state: LiveNewsFeedState | null = null;
const listeners = new Set<() => void>();
let timer: number | null = null;
let loading = false;

const storage = () => {
  try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; }
};

export function getLiveNewsFeed(): LiveNewsFeedState {
  if (state) return state;
  let raw: string | null = null;
  try { raw = storage()?.getItem(LIVE_NEWS_CACHE_KEY) ?? null; } catch { /* soukromý režim */ }
  state = parseNewsCache(raw, Date.now());
  return state;
}

async function refresh(): Promise<void> {
  if (loading) return;
  const current = getLiveNewsFeed();
  if (current.fetchedAt !== null && Date.now() - current.fetchedAt < REFRESH_MS) return;
  loading = true;
  try {
    const response = await fetch(apiUrl('/api/news-calendar'), { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return;
    const payload = await response.json() as { events?: unknown };
    const events = parseNewsEvents(payload.events);
    // Prázdná odpověď poslední známý týden nepřepíše (zdroj se občas přegenerovává).
    if (events.length === 0 && current.events.length > 0) return;
    state = { events, fetchedAt: Date.now() };
    try { storage()?.setItem(LIVE_NEWS_CACHE_KEY, JSON.stringify(state)); } catch { /* platí aspoň do zavření */ }
    [...listeners].forEach(listener => listener());
  } catch {
    /* zdroj nedostupný — zůstává poslední známý stav */
  } finally {
    loading = false;
  }
}

const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };

/** Čte se jen s otevřeným LIVE grafem; bez posluchačů se nic nestahuje. */
export function subscribeLiveNewsFeed(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1 && typeof window !== 'undefined') {
    void refresh();
    timer = window.setInterval(() => void refresh(), 5 * 60_000);
    document.addEventListener('visibilitychange', onVisible);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== 'undefined') {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
      document.removeEventListener('visibilitychange', onVisible);
    }
  };
}
