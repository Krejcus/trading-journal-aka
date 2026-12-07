// Motiv appky (tmavý / světlý / OLED) stejný na všech zařízeních, hned po změně.
// Pravda na serveru je jeden řádek v `app_theme_settings`; změnu z jiného zařízení
// přinese Realtime. Novější volba vyhrává podle času volby (changed_at).
// Jen zobrazení — nic odsud nesahá na příkazy.
import { isAppTheme, type AppTheme } from '../lib/themeSync';
import { supabase } from './supabase';

const TABLE = 'app_theme_settings';
const REQUEST_EVENT = 'alphatrade:app-theme-request';
const CURRENT_EVENT = 'alphatrade:app-theme-current';
/** Starý samostatný motiv LIVE (do 7. 12. 2026) — nahradil ho motiv celé appky. */
const LEGACY_LIVE_THEME_KEY = 'alphatrade:live-screen-theme';

export interface AccountTheme { theme: AppTheme; at: number }

export const parseAccountTheme = (row: unknown): AccountTheme | null => {
  if (!row || typeof row !== 'object') return null;
  const { theme, changed_at: changedAt } = row as { theme?: unknown; changed_at?: unknown };
  const at = typeof changedAt === 'string' ? Number(changedAt) : changedAt;
  if (!isAppTheme(theme) || typeof at !== 'number' || !Number.isFinite(at) || at <= 0) return null;
  return { theme, at };
};

// --- Motiv appky pro komponenty mimo App (přepínač v liště LIVE grafu) ---

let currentTheme: AppTheme = 'dark';

export const getCurrentAppTheme = (): AppTheme => currentTheme;

/** App hlásí motiv, který právě platí. */
export const reportCurrentAppTheme = (theme: AppTheme): void => {
  if (theme === currentTheme) return;
  currentTheme = theme;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(CURRENT_EVENT, { detail: theme }));
};

export const subscribeCurrentAppTheme = (listener: (theme: AppTheme) => void): (() => void) => {
  if (typeof window === 'undefined') return () => undefined;
  const handler = (event: Event) => listener((event as CustomEvent<AppTheme>).detail);
  window.addEventListener(CURRENT_EVENT, handler);
  return () => window.removeEventListener(CURRENT_EVENT, handler);
};

/** Komponenta mimo App žádá změnu motivu celé appky (App ji provede a pošle dál). */
export const requestAppTheme = (theme: AppTheme): void => {
  if (typeof window === 'undefined' || !isAppTheme(theme)) return;
  window.dispatchEvent(new CustomEvent(REQUEST_EVENT, { detail: theme }));
};

export const subscribeAppThemeRequests = (listener: (theme: AppTheme) => void): (() => void) => {
  if (typeof window === 'undefined') return () => undefined;
  const handler = (event: Event) => {
    const theme = (event as CustomEvent<unknown>).detail;
    if (isAppTheme(theme)) listener(theme);
  };
  window.addEventListener(REQUEST_EVENT, handler);
  return () => window.removeEventListener(REQUEST_EVENT, handler);
};

export const clearLegacyLiveTheme = (): void => {
  try { window.localStorage.removeItem(LEGACY_LIVE_THEME_KEY); } catch { /* bez úložiště */ }
};

// --- Server ---

// Neuložená volba patří účtu, na kterém vznikla: po přepnutí účtu se nepošle pod cizí user_id.
let pending: (AccountTheme & { userId: string }) | null = null;

const sessionUserId = async (): Promise<string | null> => {
  try { return (await supabase.auth.getSession()).data.session?.user?.id ?? null; } catch { return null; }
};

const flush = async (): Promise<void> => {
  const choice = pending;
  if (!choice) return;
  if (await sessionUserId() !== choice.userId) return;
  try {
    const { error } = await supabase.from(TABLE).upsert({ user_id: choice.userId, theme: choice.theme, changed_at: choice.at });
    if (!error && pending === choice) pending = null;
  } catch { /* bez sítě: zkusí se po připojení nebo při návratu do appky */ }
};

/** Uloží volbu k účtu hned (bez čekání na uložení preferencí). */
export const pushAccountTheme = (theme: AppTheme, at: number): void => {
  if (!isAppTheme(theme) || !(at > 0)) return;
  void sessionUserId().then(userId => {
    if (!userId) return;
    if (pending && pending.userId === userId && pending.at > at) return;
    pending = { userId, theme, at };
    void flush();
  });
};

/**
 * Odběr motivu účtu: přečte řádek, poslouchá změny z jiných zařízení a dočítá
 * při návratu do appky a po obnově spojení. `onEmpty` = účet ještě motiv nemá.
 */
export function startAccountThemeSync(
  userId: string,
  handlers: { onRemote: (choice: AccountTheme) => void; onEmpty: () => void },
): () => void {
  let stopped = false;
  let pulling = false;

  const pull = async () => {
    if (stopped || pulling) return;
    pulling = true;
    try {
      await flush();
      const { data, error } = await supabase.from(TABLE).select('theme, changed_at').eq('user_id', userId).maybeSingle();
      if (stopped || error) return;
      const choice = parseAccountTheme(data);
      if (choice) handlers.onRemote(choice);
      else if (!data) handlers.onEmpty();
    } catch { /* bez sítě: zůstává místní volba */ } finally {
      pulling = false;
    }
  };

  let channel: ReturnType<typeof supabase.channel> | null = null;
  try {
    channel = supabase.channel(`app-theme-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: TABLE, filter: `user_id=eq.${userId}` }, payload => {
        if (stopped) return;
        const choice = parseAccountTheme((payload as { new?: unknown }).new);
        if (choice) handlers.onRemote(choice);
      })
      .subscribe(status => {
        if (status !== 'SUBSCRIBED' || stopped) return;
        // Dočíst po prvním přihlášení k odběru (změna mezi úvodním čtením a odběrem)
        // i po každé obnově spojení.
        void pull();
      });
  } catch {
    channel = null;
  }

  const onVisible = () => { if (document.visibilityState === 'visible') void pull(); };
  const onOnline = () => { void pull(); };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onOnline);
  void pull();

  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onOnline);
    if (channel) { try { void supabase.removeChannel(channel); } catch { /* zavřené spojení nevadí */ } }
  };
}
