import { useSyncExternalStore } from 'react';
import type { SessionConfig } from '../types';
import { DEFAULT_AUTO_HIDE_MINUTES, type SessionAnalysisRecord } from './sessionAnalysis';

/**
 * Úložiště pre-session analýz — NÁHLED: zatím jen localStorage tohoto
 * prohlížeče (nic se neposílá do Supabase). Po schválení Filipem se analýzy
 * přesunou k ranní přípravě dne (`daily_preps`), aby graf a deník byly jedna
 * data (rozhodnutí 8. 12. 2026).
 *
 * Analýza se nikdy nemaže — úložiště nemá žádnou funkci na smazání.
 * Všechny panely grafu i záložky prohlížeče vidí stejná data (událost
 * v okně + `storage` mezi záložkami).
 */

const RECORDS_KEY = 'alphatrade:session-analysis:preview-v1';
const AUTO_HIDE_KEY = 'alphatrade:session-analysis:auto-hide-minutes';
const CHANGE_EVENT = 'alphatrade:session-analysis-change';

type Records = Record<string, SessionAnalysisRecord>;

const read = (): Records => {
  try {
    const raw = window.localStorage.getItem(RECORDS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed as Records : {};
  } catch { return {}; }
};

let cache: Records | null = null;
const snapshot = (): Records => (cache ??= read());

const emit = () => window.dispatchEvent(new Event(CHANGE_EVENT));

export function upsertSessionAnalysis(record: SessionAnalysisRecord): void {
  const next = { ...snapshot(), [record.id]: record };
  cache = next;
  try { window.localStorage.setItem(RECORDS_KEY, JSON.stringify(next)); } catch { /* plné úložiště: zůstane v paměti */ }
  emit();
}

const subscribe = (listener: () => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key === RECORDS_KEY || event.key === AUTO_HIDE_KEY) { cache = null; autoHideCache = null; listener(); }
  };
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => { window.removeEventListener(CHANGE_EVENT, listener); window.removeEventListener('storage', onStorage); };
};

export const useSessionAnalyses = (): Records => useSyncExternalStore(subscribe, snapshot, snapshot);

let autoHideCache: number | null = null;
const autoHideSnapshot = (): number => {
  if (autoHideCache != null) return autoHideCache;
  try {
    const value = Number(window.localStorage.getItem(AUTO_HIDE_KEY));
    autoHideCache = window.localStorage.getItem(AUTO_HIDE_KEY) != null && Number.isFinite(value) ? value : DEFAULT_AUTO_HIDE_MINUTES;
  } catch { autoHideCache = DEFAULT_AUTO_HIDE_MINUTES; }
  return autoHideCache;
};
export const useAnalysisAutoHide = (): number => useSyncExternalStore(subscribe, autoHideSnapshot, autoHideSnapshot);
export function setAnalysisAutoHide(minutes: number): void {
  autoHideCache = minutes;
  try { window.localStorage.setItem(AUTO_HIDE_KEY, String(minutes)); } catch { /* jen v paměti */ }
  emit();
}

// ── Obchodní sessions z nastavení (App je sem propisuje) ───────────────────
const SESSIONS_EVENT = 'alphatrade:trading-sessions-change';
const FALLBACK_SESSIONS: SessionConfig[] = [
  { id: 'asia', name: 'Asia', startTime: '02:00', endTime: '08:00', color: '#64748b' },
  { id: 'london', name: 'London', startTime: '09:00', endTime: '16:00', color: '#3b82f6' },
  { id: 'ny', name: 'New York', startTime: '15:30', endTime: '22:00', color: '#f97316' },
];
let tradingSessions: SessionConfig[] = FALLBACK_SESSIONS;
export function publishTradingSessions(sessions: readonly SessionConfig[]): void {
  const next = sessions.length > 0 ? [...sessions] : FALLBACK_SESSIONS;
  if (JSON.stringify(next) === JSON.stringify(tradingSessions)) return;
  tradingSessions = next;
  window.dispatchEvent(new Event(SESSIONS_EVENT));
}
const subscribeSessions = (listener: () => void) => {
  window.addEventListener(SESSIONS_EVENT, listener);
  return () => window.removeEventListener(SESSIONS_EVENT, listener);
};
export const useTradingSessions = (): SessionConfig[] => useSyncExternalStore(subscribeSessions, () => tradingSessions, () => tradingSessions);

// ── Stav editoru (sdílený panelem analýzy a vrstvami v grafech) ────────────
export interface AnalysisEditorState {
  open: boolean;
  sessionId: string | null;
  /** Aktivní kreslicí nástroj; null = kreslení vypnuté. */
  tool: 'level' | 'zone' | 'line' | 'text' | null;
}
const EDITOR_EVENT = 'alphatrade:session-analysis-editor';
let editor: AnalysisEditorState = { open: false, sessionId: null, tool: null };
export function setAnalysisEditor(patch: Partial<AnalysisEditorState>): void {
  editor = { ...editor, ...patch };
  window.dispatchEvent(new Event(EDITOR_EVENT));
}
const subscribeEditor = (listener: () => void) => {
  window.addEventListener(EDITOR_EVENT, listener);
  return () => window.removeEventListener(EDITOR_EVENT, listener);
};
export const useAnalysisEditor = (): AnalysisEditorState => useSyncExternalStore(subscribeEditor, () => editor, () => editor);
