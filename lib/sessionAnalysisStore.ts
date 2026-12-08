import { useSyncExternalStore } from 'react';
import type { SessionConfig } from '../types';
import { DEFAULT_AUTO_HIDE_MINUTES, analysisTagOf, isAnalysisShown, sessionWindow, type SessionAnalysisRecord } from './sessionAnalysis';
import type { StoredDrawingLike } from '../services/chartAnnotationMigration';
import {
  drawingLayerLiveRows, refreshDrawingLayerVisibility, setDrawingLayerHiddenPredicate, subscribeDrawingLayer,
} from '../services/chartDrawingLayer';

/**
 * Úložiště pre-session analýz — NÁHLED: plán (bias, kdy nevstupovat,
 * poznámka, změny, vyhodnocení) je zatím jen v localStorage tohoto
 * prohlížeče. Kresby jsou běžné kresby grafu ve sdílené vrstvě. Po schválení Filipem se analýzy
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
  /** Den (YYYY-MM-DD) a session, do které se kreslí. */
  day: string | null;
  sessionId: string | null;
}
const EDITOR_EVENT = 'alphatrade:session-analysis-editor';
let editor: AnalysisEditorState = { open: false, day: null, sessionId: null };
export function setAnalysisEditor(patch: Partial<AnalysisEditorState>): void {
  editor = { ...editor, ...patch };
  window.dispatchEvent(new Event(EDITOR_EVENT));
}
const subscribeEditor = (listener: () => void) => {
  window.addEventListener(EDITOR_EVENT, listener);
  return () => window.removeEventListener(EDITOR_EVENT, listener);
};
export const useAnalysisEditor = (): AnalysisEditorState => useSyncExternalStore(subscribeEditor, () => editor, () => editor);

// ── Kresby analýzy ve sdílené vrstvě kreseb ────────────────────────────────
// Kresby analýzy jsou běžné kresby grafu se značkou `style.analysis`. Schovaná
// analýza se grafům do okna nedává (vrstva je nemaže, jen je graf nevidí).

/** Je analýza `analysisId` (den:session) teď v grafech vidět? */
export function analysisVisibleNow(id: string, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  const [day, sessionId] = [id.slice(0, 10), id.slice(11)];
  const record = snapshot()[id];
  // Ručně schovaná zůstane schovaná i při otevřeném panelu; jinak se kresby
  // session, do které se právě kreslí, ukazují (i po automatickém schování).
  if (record?.visibility === 'hidden') return false;
  if (editor.open && editor.sessionId === sessionId && editor.day === day) return true;
  const session = tradingSessions.find(item => item.id === sessionId);
  if (!session) return true;
  return isAnalysisShown(record ?? { visibility: 'auto' }, sessionWindow(day, session), nowSeconds, autoHideSnapshot());
}

let visibilitySignature = '';
const hiddenIdsSignature = (): string => {
  const now = Math.floor(Date.now() / 1000);
  const ids = new Set<string>();
  for (const row of drawingLayerLiveRows()) {
    const tag = analysisTagOf(row.drawing);
    if (tag) ids.add(tag.id);
  }
  return [...ids].filter(id => !analysisVisibleNow(id, now)).sort().join('|');
};
const recheckVisibility = () => {
  const next = hiddenIdsSignature();
  if (next === visibilitySignature) return;
  visibilitySignature = next;
  refreshDrawingLayerVisibility();
};

let watching = false;
/** Zapne schovávání kreseb analýz v grafech (volá App jednou po startu). */
export function startAnalysisVisibilityWatch(): () => void {
  if (watching) return () => undefined;
  watching = true;
  setDrawingLayerHiddenPredicate(drawing => {
    const tag = analysisTagOf(drawing);
    return tag ? !analysisVisibleNow(tag.id) : false;
  });
  visibilitySignature = hiddenIdsSignature();
  // Automatické schování po konci session: stačí kontrola jednou za 20 s.
  const timer = window.setInterval(recheckVisibility, 20_000);
  window.addEventListener(CHANGE_EVENT, recheckVisibility);
  window.addEventListener(EDITOR_EVENT, recheckVisibility);
  window.addEventListener(SESSIONS_EVENT, recheckVisibility);
  return () => {
    watching = false;
    window.clearInterval(timer);
    window.removeEventListener(CHANGE_EVENT, recheckVisibility);
    window.removeEventListener(EDITOR_EVENT, recheckVisibility);
    window.removeEventListener(SESSIONS_EVENT, recheckVisibility);
    setDrawingLayerHiddenPredicate(null);
  };
}

/** Kresby analýz (i schovaných) podle `analysisId`, živě z vrstvy. */
let drawingsCache: Map<string, StoredDrawingLike[]> | null = null;
const drawingsSnapshot = (): Map<string, StoredDrawingLike[]> => {
  if (drawingsCache) return drawingsCache;
  const map = new Map<string, StoredDrawingLike[]>();
  for (const row of drawingLayerLiveRows()) {
    const tag = analysisTagOf(row.drawing);
    if (!tag) continue;
    const list = map.get(tag.id) ?? [];
    list.push(row.drawing);
    map.set(tag.id, list);
  }
  drawingsCache = map;
  return map;
};
const subscribeDrawings = (listener: () => void) => subscribeDrawingLayer(() => { drawingsCache = null; listener(); });
export const useAnalysisDrawings = (): Map<string, StoredDrawingLike[]> => useSyncExternalStore(subscribeDrawings, drawingsSnapshot, drawingsSnapshot);
