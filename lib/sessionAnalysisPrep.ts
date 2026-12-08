import type { DailyPrep, SessionAnalysis, SessionConfig } from '../types';
import { analysisId, biasAt, emptyAnalysis, type AnalysisBias, type SessionAnalysisRecord } from './sessionAnalysis';

/**
 * Analýza session v grafu a karta session v ranní přípravě deníku jsou jedna
 * data (rozhodnutí Filipa 8. 12. 2026). Záznam analýzy žije v
 * `DailyPrep.sessionAnalyses[sessionId]`, text poznámky je `plan` karty
 * session a bias karty je aktuální bias analýzy. Tady jen čisté převody.
 */

export type AnalysisRecords = Record<string, SessionAnalysisRecord>;

const CARD_BIAS: Record<AnalysisBias, NonNullable<SessionAnalysis['bias']>> = { L: 'Bullish', N: 'Neutral', S: 'Bearish' };
const BIAS_FROM_CARD: Record<NonNullable<SessionAnalysis['bias']>, AnalysisBias> = { Bullish: 'L', Neutral: 'N', Bearish: 'S' };

export const cardBiasOf = (bias: AnalysisBias | null): SessionAnalysis['bias'] => (bias ? CARD_BIAS[bias] : undefined);

/** Záznam analýzy podle přípravy dne: poznámka a (dokud plán není uložený) bias z karty deníku. */
export function recordFromPrep(prep: DailyPrep, sessionId: string): SessionAnalysisRecord | null {
  const stored = prep.sessionAnalyses?.[sessionId];
  const card = prep.scenarios?.sessions?.find(item => item.id === sessionId);
  if (!stored) return null;
  let record: SessionAnalysisRecord = { ...stored, id: analysisId(prep.date, sessionId), day: prep.date, sessionId };
  if (card && typeof card.plan === 'string' && card.plan !== record.note) record = { ...record, note: card.plan };
  const cardBias = card?.bias ? BIAS_FROM_CARD[card.bias] : null;
  // Bias změněný v deníku platí, dokud plán není uložený (pak by to byla
  // neviditelná změna původního plánu).
  if (cardBias && record.savedAt == null && record.biasChanges.length === 0 && cardBias !== record.bias) record = { ...record, bias: cardBias };
  return record;
}

/**
 * Karta session z deníku bez záznamu analýzy (plán psaný jen v deníku) —
 * graf ji ukáže jako analýzu, aby první úprava v grafu plán nesmazala.
 */
export function recordFromCard(prep: DailyPrep, card: SessionAnalysis): SessionAnalysisRecord | null {
  const note = typeof card.plan === 'string' ? card.plan : '';
  const bias = card.bias ? BIAS_FROM_CARD[card.bias] : null;
  if (!note.trim() && !bias) return null;
  return { ...emptyAnalysis(prep.date, card.id, 0), note, bias };
}

export function recordsFromPreps(preps: readonly DailyPrep[]): AnalysisRecords {
  const out: AnalysisRecords = {};
  for (const prep of preps) {
    for (const sessionId of Object.keys(prep.sessionAnalyses ?? {})) {
      const record = recordFromPrep(prep, sessionId);
      if (record) out[record.id] = record;
    }
    for (const card of prep.scenarios?.sessions ?? []) {
      if (prep.sessionAnalyses?.[card.id]) continue;
      const record = recordFromCard(prep, card);
      if (record) out[record.id] = record;
    }
  }
  return out;
}

export function emptyPrep(day: string): DailyPrep {
  return {
    id: `prep_${day}`,
    date: day,
    bias: 'Neutral',
    scenarios: { bullish: '', bearish: '', scenarioImages: [], sessions: [] },
    goals: [],
    checklist: { sleptWell: false, planReady: false, disciplineCommitted: false, newsChecked: false },
    mindsetState: '',
    confidence: 50,
  };
}

/** Příprava dne s propsanými analýzami (záznam + karta session v deníku). */
export function prepWithAnalyses(
  prep: DailyPrep | undefined,
  day: string,
  records: readonly SessionAnalysisRecord[],
  sessions: readonly SessionConfig[],
  nowSeconds: number,
): DailyPrep {
  const base = prep ?? emptyPrep(day);
  const analyses = { ...(base.sessionAnalyses ?? {}) };
  let cards = [...(base.scenarios?.sessions ?? [])];
  for (const record of records) {
    if (record.day !== day) continue;
    const config = sessions.find(item => item.id === record.sessionId);
    const current = biasAt(record, nowSeconds);
    const index = cards.findIndex(item => item.id === record.sessionId);
    const existing: SessionAnalysis = index >= 0
      ? cards[index]
      : { id: record.sessionId, label: config?.name ?? record.sessionId, plan: '', image: '', ...(config?.color ? { color: config.color } : {}) };
    // Plán psaný jen v deníku (karta bez záznamu) nesmí přepsat prázdná poznámka z grafu.
    const keepJournalPlan = !base.sessionAnalyses?.[record.sessionId] && !record.note.trim() && !!existing.plan?.trim();
    const nextRecord = keepJournalPlan ? { ...record, note: existing.plan } : record;
    analyses[record.sessionId] = nextRecord;
    const nextCard: SessionAnalysis = { ...existing, plan: nextRecord.note, ...(current ? { bias: cardBiasOf(current) } : {}) };
    cards = index >= 0 ? cards.map((item, i) => (i === index ? nextCard : item)) : [...cards, nextCard];
  }
  return { ...base, scenarios: { ...(base.scenarios ?? { bullish: '', bearish: '' }), sessions: cards }, sessionAnalyses: analyses };
}

/**
 * Sloučí analýzy dvou verzí přípravy (novější záznam podle `updatedAt` vyhrává).
 * Chrání analýzu z grafu před uložením starší verze přípravy z deníku.
 */
export function mergeAnalysisMaps(
  previous: DailyPrep['sessionAnalyses'],
  incoming: DailyPrep['sessionAnalyses'],
): DailyPrep['sessionAnalyses'] {
  if (!previous) return incoming;
  if (!incoming) return previous;
  const out = { ...previous };
  for (const [key, record] of Object.entries(incoming)) {
    const old = out[key];
    if (!old || (record.updatedAt ?? 0) >= (old.updatedAt ?? 0)) out[key] = record;
  }
  return out;
}
