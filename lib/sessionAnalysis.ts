import { wallClockToUnix } from '../services/replayGoTo';
import type { SessionConfig } from '../types';
import type { StoredDrawingLike } from '../services/chartAnnotationMigration';

/**
 * Pre-session analýza v grafu (rozhodnutí Filipa 8. 12. 2026):
 *
 * - Analýza patří jednomu dni a jedné session (Asie, Londýn, NY podle
 *   nastavení sessions). Kresby, bias, „kdy nevstupovat“ a poznámka tvoří
 *   jeden celek.
 * - Před session se upravuje volně. Během session jde dál kreslit i měnit
 *   bias, ale viditelně: kresba dostane čas přidání, změna biasu čas a důvod.
 *   Původní plán zůstává (statistiky umí původní i upravený).
 * - Po konci session je analýza zamčená a čeká na vyhodnocení.
 * - Analýza se nikdy nemaže, jen schová (ručně nebo X minut po konci session).
 *
 * Kreslí se běžnými nástroji grafu. Kresba, která vznikne při otevřeném
 * panelu analýzy, dostane do stylu značku `analysis` (den:session, případně
 * čas přidání během session) a žije ve sdílené vrstvě kreseb jako každá jiná —
 * proto je vidět ve všech grafech a na všech zařízeních.
 *
 * Tady je jen čistá logika (časy, viditelnost, bias v čase, fakta ze svíček).
 */

export type AnalysisBias = 'L' | 'N' | 'S';
export type AnalysisVisibility = 'auto' | 'shown' | 'hidden';
export type AnalysisPhase = 'pre' | 'during' | 'after';

/** Značka ve stylu kresby: kresba patří analýze `id` (den:session). */
export interface AnalysisTag {
  id: string;
  /** Unix sekundy — jen u kresby přidané během session. */
  addedAt?: number;
}

/** Úroveň plánu odvozená z kresby (vodorovná čára = level, obdélník = zóna). */
export interface AnalysisLevel {
  id: string;
  kind: 'level' | 'zone';
  p1: number;
  p2?: number;
  text?: string;
  addedAt?: number;
}

export interface BiasChange { at: number; bias: AnalysisBias; why: string }

/** Doplnění poznámky během session (s časem); původní text zůstává. */
export interface AnalysisAddendum { at: number; field: 'noTrade' | 'note'; text: string }

export interface AnalysisEvaluation {
  plan?: 'yes' | 'partial' | 'no';
  rule?: 'kept' | 'broken';
  waited?: 'kept' | 'broken';
  text?: string;
}

export interface SessionAnalysisRecord {
  id: string;
  day: string;
  sessionId: string;
  bias: AnalysisBias | null;
  noTrade: string;
  note: string;
  biasChanges: BiasChange[];
  addenda?: AnalysisAddendum[];
  createdAt: number;
  /** Uložení původního plánu (ručně, nebo samo při startu session). */
  savedAt: number | null;
  savedAutomatically?: boolean;
  visibility: AnalysisVisibility;
  evaluation?: AnalysisEvaluation;
  updatedAt: number;
}

export interface SessionWindow { start: number; end: number }

export const BIAS_LABEL: Record<AnalysisBias, string> = { L: 'Long', N: 'Neutrál', S: 'Short' };
export const AUTO_HIDE_OPTIONS = [-1, 0, 5, 15, 30, 60] as const;
export const DEFAULT_AUTO_HIDE_MINUTES = 15;
const PRAGUE = 'Europe/Prague';

export const analysisId = (day: string, sessionId: string): string => `${day}:${sessionId}`;

const parseClock = (value: string): [number, number] => {
  const [hour, minute] = value.split(':').map(Number);
  return [Number.isFinite(hour) ? hour : 0, Number.isFinite(minute) ? minute : 0];
};

/** Okno session v daný pražský den (unix sekundy). Konec před začátkem = přes půlnoc. */
export function sessionWindow(day: string, session: Pick<SessionConfig, 'startTime' | 'endTime'>): SessionWindow {
  const [year, month, date] = day.split('-').map(Number);
  const [sh, sm] = parseClock(session.startTime);
  const [eh, em] = parseClock(session.endTime);
  const start = wallClockToUnix(year, month, date, sh, sm, PRAGUE);
  let end = wallClockToUnix(year, month, date, eh, em, PRAGUE);
  if (end <= start) end += 86_400;
  return { start, end };
}

export const phaseAt = (window: SessionWindow, now: number): AnalysisPhase => (now < window.start ? 'pre' : now < window.end ? 'during' : 'after');

/** Bias platný v čase `at` (původní, pak poslední změna do toho času). */
export function biasAt(record: Pick<SessionAnalysisRecord, 'bias' | 'biasChanges'>, at: number): AnalysisBias | null {
  let bias = record.bias;
  for (const change of [...record.biasChanges].sort((a, b) => a.at - b.at)) if (change.at <= at) bias = change.bias;
  return bias;
}

/** Je analýza v grafu vidět? Ruční volba vyhrává, jinak se schová `autoHideMinutes` po konci (−1 = nikdy). */
export function isAnalysisShown(record: Pick<SessionAnalysisRecord, 'visibility'>, window: SessionWindow, now: number, autoHideMinutes: number): boolean {
  if (record.visibility === 'shown') return true;
  if (record.visibility === 'hidden') return false;
  return !(autoHideMinutes >= 0 && now >= window.end + autoHideMinutes * 60);
}

export function analysisTagOf(drawing: Pick<StoredDrawingLike, 'style'>): AnalysisTag | null {
  const tag = (drawing.style as { analysis?: unknown } | undefined)?.analysis as Partial<AnalysisTag> | undefined;
  if (!tag || typeof tag !== 'object' || typeof tag.id !== 'string') return null;
  return { id: tag.id, ...(typeof tag.addedAt === 'number' && Number.isFinite(tag.addedAt) ? { addedAt: tag.addedAt } : {}) };
}

const LEVEL_TOOLS = new Set(['HorizontalLine', 'HorizontalRay']);
const ZONE_TOOLS = new Set(['Rectangle']);

/** Levely a zóny analýzy z jejích kreseb, od nejvyšší ceny. */
export function analysisLevels(drawings: readonly StoredDrawingLike[]): AnalysisLevel[] {
  const levels: AnalysisLevel[] = [];
  for (const drawing of drawings) {
    const tag = analysisTagOf(drawing);
    const text = typeof drawing.style?.text === 'string' && drawing.style.text.trim() ? drawing.style.text.trim() : undefined;
    const base = { id: drawing.id, ...(text ? { text } : {}), ...(tag?.addedAt !== undefined ? { addedAt: tag.addedAt } : {}) };
    if (LEVEL_TOOLS.has(drawing.tool) && drawing.points[0]) levels.push({ ...base, kind: 'level', p1: drawing.points[0].price });
    else if (ZONE_TOOLS.has(drawing.tool) && drawing.points.length >= 2) {
      const [a, b] = drawing.points;
      levels.push({ ...base, kind: 'zone', p1: Math.min(a.price, b.price), p2: Math.max(a.price, b.price) });
    }
  }
  return levels.sort((a, b) => Math.max(b.p1, b.p2 ?? b.p1) - Math.max(a.p1, a.p2 ?? a.p1));
}

/** Při startu session se rozpracovaná analýza uloží jako původní plán. */
export function autoSaveAtStart(record: SessionAnalysisRecord, window: SessionWindow, now: number, hasDrawings = false): SessionAnalysisRecord {
  if (record.savedAt != null || now < window.start) return record;
  const hasContent = hasDrawings || record.bias != null || record.noTrade.trim() !== '' || record.note.trim() !== '' || (record.addenda?.length ?? 0) > 0;
  if (!hasContent) return record;
  return { ...record, savedAt: window.start, savedAutomatically: true };
}

export const emptyAnalysis = (day: string, sessionId: string, now: number): SessionAnalysisRecord => ({
  id: analysisId(day, sessionId), day, sessionId, bias: null, noTrade: '', note: '',
  biasChanges: [], createdAt: now, savedAt: null, visibility: 'auto', updatedAt: now,
});

export interface SessionFacts {
  move: number;
  high: number;
  low: number;
  touched: AnalysisLevel[];
  originalOk: boolean | null;
  finalBias: AnalysisBias | null;
  finalOk: boolean | null;
  changed: boolean;
}

/** Neutrál „sedí“, když session nepohnula o víc než tolik bodů. */
export const NEUTRAL_RANGE_POINTS = 25;

const biasMatches = (bias: AnalysisBias | null, move: number): boolean | null => {
  if (bias == null) return null;
  if (bias === 'N') return Math.abs(move) < NEUTRAL_RANGE_POINTS;
  return bias === 'L' ? move > 0 : move < 0;
};

/** Co jde o session spočítat ze svíček (pro předvyplnění vyhodnocení). */
export function sessionFacts(
  candles: readonly { time: number; open: number; high: number; low: number; close: number }[],
  window: SessionWindow,
  record: SessionAnalysisRecord,
  levels: readonly AnalysisLevel[],
  now: number,
): SessionFacts | null {
  const until = Math.min(window.end, now);
  const inside = candles.filter(candle => candle.time >= window.start && candle.time < until);
  if (inside.length === 0) return null;
  const move = inside[inside.length - 1].close - inside[0].open;
  let high = -Infinity, low = Infinity;
  for (const candle of inside) { high = Math.max(high, candle.high); low = Math.min(low, candle.low); }
  const touched = levels.filter(drawing => {
    const top = Math.max(drawing.p1, drawing.p2 ?? drawing.p1);
    const bottom = Math.min(drawing.p1, drawing.p2 ?? drawing.p1);
    return bottom <= high && top >= low;
  });
  const finalBias = biasAt(record, until);
  return {
    move, high, low, touched,
    originalOk: biasMatches(record.bias, move),
    finalBias,
    finalOk: biasMatches(finalBias, move),
    changed: record.biasChanges.some(change => change.at <= until),
  };
}
