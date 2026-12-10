import { useSyncExternalStore } from 'react';
import type { DailyPrep, SessionConfig } from '../types';
import { prepWithAnalyses, recordsFromPreps, type AnalysisRecords } from './sessionAnalysisPrep';
import { DEFAULT_AUTO_HIDE_MINUTES, analysisId, analysisTagOf, emptyAnalysis, isAnalysisShown, sessionWindow, type SessionAnalysisRecord } from './sessionAnalysis';
import type { StoredDrawingLike } from '../services/chartAnnotationMigration';
import {
  drawingLayerLiveRows, refreshDrawingLayerVisibility, restyleLayerDrawings, setDrawingLayerHiddenPredicate, subscribeDrawingLayer,
} from '../services/chartDrawingLayer';

/**
 * Úložiště pre-session analýz. Analýza je součást ranní přípravy dne
 * (`daily_preps`, pole `sessionAnalyses` + karta session v deníku), takže
 * graf a deník jsou jedna data a vidí ji všechna zařízení (rozhodnutí 8. 12.
 * 2026). App sem propisuje načtené přípravy a dává funkci na uložení.
 * Kresby jsou běžné kresby grafu ve sdílené vrstvě.
 *
 * Analýza se nikdy nemaže — úložiště nemá žádnou funkci na smazání.
 * Zápis z grafu se ukáže hned (lokální vrstva) a uloží se s krátkým
 * zpožděním, aby psaní neposílalo přípravu po každém písmenu.
 */

/** Dřívější náhled držel analýzy jen v localStorage — jednou se převedou do přípravy. */
const LEGACY_RECORDS_KEY = 'alphatrade:session-analysis:preview-v1';
const AUTO_HIDE_KEY = 'alphatrade:session-analysis:auto-hide-minutes';
const CHANGE_EVENT = 'alphatrade:session-analysis-change';
const SAVE_DELAY_MS = 700;

type Records = AnalysisRecords;
type PrepSaver = (prep: DailyPrep) => Promise<void>;
type PrepLoader = (day: string) => Promise<DailyPrep | null>;

let preps: readonly DailyPrep[] = [];
let prepsReady = false;
let saver: PrepSaver | null = null;
let loader: PrepLoader | null = null;
let ownerId: string | null = null;
/** Zápisy z grafu, které ještě nejsou v propsaných přípravách. */
const pending = new Map<string, SessionAnalysisRecord>();
const dirtyDays = new Set<string>();
let saveTimer: number | null = null;

let cache: Records | null = null;
const snapshot = (): Records => {
  if (cache) return cache;
  const next = recordsFromPreps(preps);
  for (const record of pending.values()) next[record.id] = record;
  cache = next;
  return next;
};

const emit = () => { cache = null; window.dispatchEvent(new Event(CHANGE_EVENT)); };

const flush = () => {
  saveTimer = null;
  if (!saver || !prepsReady) return;
  for (const day of [...dirtyDays]) {
    dirtyDays.delete(day);
    void saveDay(day);
  }
};

/**
 * Uloží analýzy dne do přípravy. Základ je čerstvá příprava ze serveru (ranní
 * příprava mohla vzniknout na jiném zařízení), při výpadku sítě ta načtená.
 */
const saveDay = async (day: string) => {
  const save = saver;
  const owner = ownerId;
  if (!save) return;
  let base = preps.find(item => item.date === day);
  if (loader) {
    try {
      const fresh = await loader(day);
      if (fresh) base = fresh;
    } catch { /* offline: použije se načtená verze */ }
  }
  if (owner !== ownerId) return;
  const records = [...pending.values()].filter(record => record.day === day);
  if (records.length === 0) return;
  const prep = prepWithAnalyses(base, day, records, tradingSessions, Math.floor(Date.now() / 1000));
  try {
    await save(prep);
  } catch (err) {
    console.warn('[SessionAnalysis] uložení přípravy selhalo, zkusím znovu při další změně', err);
    dirtyDays.add(day);
  }
};
const scheduleSave = () => {
  if (saveTimer != null) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(flush, SAVE_DELAY_MS);
};

export function upsertSessionAnalysis(record: SessionAnalysisRecord): void {
  pending.set(record.id, record);
  dirtyDays.add(record.day);
  emit();
  scheduleSave();
}

const migrateLegacy = () => {
  let legacy: Records;
  try {
    const raw = window.localStorage.getItem(LEGACY_RECORDS_KEY);
    legacy = raw ? JSON.parse(raw) as Records : {};
  } catch { legacy = {}; }
  const current = recordsFromPreps(preps);
  let moved = 0;
  for (const record of Object.values(legacy ?? {})) {
    if (!record?.id || !record.day || !record.sessionId) continue;
    const existing = current[record.id];
    if (existing && (existing.updatedAt ?? 0) >= (record.updatedAt ?? 0)) continue;
    // Plán, který už je v deníku, má přednost před poznámkou z náhledu.
    const journalNote = existing?.note?.trim() ? existing.note : null;
    pending.set(record.id, journalNote ? { ...record, note: journalNote } : record);
    dirtyDays.add(record.day);
    moved += 1;
  }
  try { window.localStorage.removeItem(LEGACY_RECORDS_KEY); } catch { /* nic */ }
  if (moved > 0) { emit(); scheduleSave(); }
};

/**
 * App propisuje přípravy a funkci na uložení. `ready` = data uživatele jsou
 * načtená (dřív se nic neukládá, aby se nepřepsala příprava ze serveru).
 */
export function publishDailyPreps(next: readonly DailyPrep[], ready: boolean, save: PrepSaver | null, load: PrepLoader | null = null, userId: string | null = null): void {
  // Jiný účet v tomtéž okně: neuložené analýzy předchozího účtu se zahodí,
  // aby se nezapsaly do přípravy nového účtu.
  if (userId !== ownerId) {
    ownerId = userId;
    pending.clear();
    dirtyDays.clear();
    if (saveTimer != null) { window.clearTimeout(saveTimer); saveTimer = null; }
    prepsReady = false;
  }
  preps = next;
  saver = save;
  loader = load;
  // Zápis z grafu je hotový, jakmile ho přípravy obsahují v té verzi.
  for (const [id, record] of pending) {
    const prep = next.find(item => item.date === record.day);
    const stored = prep?.sessionAnalyses?.[record.sessionId];
    if (stored && (stored.updatedAt ?? 0) >= record.updatedAt && !dirtyDays.has(record.day)) pending.delete(id);
  }
  const becameReady = ready && !prepsReady;
  prepsReady = ready;
  emit();
  if (becameReady) {
    migrateLegacy();
    if (dirtyDays.size > 0) scheduleSave();
  }
}

const subscribe = (listener: () => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key === AUTO_HIDE_KEY) { autoHideCache = null; listener(); }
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

/** Má analýza obsah (plán, bias, poznámky nebo kresby)? */
export function analysisHasContent(record: SessionAnalysisRecord | undefined, drawingCount = 0): boolean {
  if (drawingCount > 0) return true;
  if (!record) return false;
  return record.bias != null || record.note.trim() !== '' || record.noTrade.trim() !== '' || (record.addenda?.length ?? 0) > 0 || record.biasChanges.length > 0;
}

/**
 * Přesune analýzu dne do jiné session (napsaná omylem jinam). Plán, bias,
 * poznámky i kresby se přenesou; původní session zůstane prázdná. Do
 * session, která už analýzu má, nic nepřesune (nic se tím nepřepíše).
 */
export function moveSessionAnalysis(day: string, fromSessionId: string, toSessionId: string): boolean {
  if (fromSessionId === toSessionId) return false;
  const fromId = analysisId(day, fromSessionId);
  const toId = analysisId(day, toSessionId);
  const records = snapshot();
  const drawings = drawingsSnapshot();
  if (analysisHasContent(records[toId], drawings.get(toId)?.length ?? 0)) return false;
  const from = records[fromId];
  const nowMs = Date.now();
  const nowSeconds = Math.floor(nowMs / 1000);
  const target = tradingSessions.find(item => item.id === toSessionId);
  const started = target ? sessionWindow(day, target).start <= nowSeconds : false;
  if (from) {
    upsertSessionAnalysis({ ...from, id: toId, sessionId: toSessionId, savedAt: started ? (from.savedAt ?? nowSeconds) : from.savedAt, updatedAt: nowMs });
    upsertSessionAnalysis({ ...emptyAnalysis(day, fromSessionId, nowSeconds), updatedAt: nowMs });
  }
  restyleLayerDrawings(
    drawing => analysisTagOf(drawing)?.id === fromId,
    drawing => {
      const style = (drawing.style ?? {}) as Record<string, unknown>;
      const tag = analysisTagOf(drawing);
      return { ...drawing, style: { ...style, analysis: { ...tag, id: toId } } } as StoredDrawingLike;
    },
  );
  drawingsCache = null;
  setAnalysisEditor({ day, sessionId: toSessionId });
  return true;
}
