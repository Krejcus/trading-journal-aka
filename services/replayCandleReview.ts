import { candleEvidence, type MinuteSources } from './replayCandleEvidence';
import { closeFrames, ruleLabel, rulePrice } from './replayCloseRule';
import type { MentorBar, Turn } from './replayMentor';
import type { planVersions } from './replayPlanReview';

const sameBar = (a: MentorBar, b: MentorBar) =>
  a.time === b.time && a.open === b.open && a.high === b.high && a.low === b.low && a.close === b.close;

// A decision may reference an already closed candle or an incomplete one.
// Re-read exactly the prefix at the mark, independently of the current cursor.
export function verifiedMark(note: Turn, cursor: number, sources: MinuteSources) {
  const { anchor, evidence: saved } = note;
  if (!anchor || !saved || !('bar' in saved) || note.revisits || note.time > cursor ||
      !Number.isFinite(cursor) || !Number.isFinite(note.created) || note.reference !== anchor.time ||
      note.plan || note.sketch || note.aboutSketch || note.aboutDecision) return;
  const then = candleEvidence(anchor, note.time, sources);
  if (then?.status !== saved.status || !saved.bar || !sameBar(then.bar, saved.bar) ||
      (saved.previous && (!then.previous || !sameBar(then.previous, saved.previous))) ||
      then.through !== saved.through || then.seen !== saved.seen || then.minutes !== saved.minutes) return;
  return { anchor, then };
}

// Verify both clocks and the original minutes before joining an annotation
// with its later close. Never infer the snapshot from a completed candle.
export function candleReview(
  note: Turn, cursor: number, sources: MinuteSources, versions: ReturnType<typeof planVersions>,
) {
  const verified = verifiedMark(note, cursor, sources);
  if (!verified || verified.then.status !== 'forming') return;
  const { anchor, then } = verified;
  const base = {
    id: note.id, anchor, time: note.time, text: note.text, initial: then.bar.close,
    progress: then.seen + ' z ' + then.minutes + ' min',
  };
  const last = anchor.time + (then.minutes - 1) * 60;
  if (cursor < last) return { ...base, status: 'pending' as const, result: 'Svíčka ještě není uzavřená.' };
  const end = candleEvidence(anchor, last, sources);
  if (end?.status !== 'closed') return {
    ...base, status: 'missing' as const, result: 'Chybí souvislá minutová data. Close nelze ověřit.',
  };
  const close = end.bar.close;
  const delta = close - then.bar.close;
  const result = 'Konečný close ' + close + ' · ' + (delta > 0 ? '+' : '') + delta + ' b.';
  const prior = note.priorPlan;
  const rule = prior?.rule;
  const eligible = versions.filter(v => !v.replayed && v.time < anchor.time && v.written <= note.created);
  const plan = eligible.at(-1);
  const previous = eligible.at(-2);
  let verdict: string | undefined;
  let planTime: number | undefined;
  // A rule added during the candle, on another chart, or retroactively
  // cannot be used to judge this mark.
  if (anchor.symbol === note.symbol && rule && prior && plan && plan.written < note.created &&
      plan.time === prior.time && plan.plan.watch === prior.watch &&
      !(previous && previous.time === plan.time && previous.written === plan.written) &&
      plan.plan.rule?.minutes === rule.minutes && plan.plan.rule.relation === rule.relation &&
      plan.plan.rule.price === rule.price && closeFrames.includes(rule.minutes) &&
      ['above','below'].includes(rule.relation)) {
    const price = rulePrice(rule.price);
    if (price != null && then.minutes === rule.minutes) {
      planTime = plan.time;
      const beyond = (value: number) => rule.relation === 'above' ? value > price : value < price;
      const was = beyond(then.bar.close);
      const now = beyond(close);
      verdict = ruleLabel(rule) + ' · ' + (now
        ? was ? 'Close potvrdil průběžnou cenu za hranicí.' : 'Při zápisu ještě ne, při uzavření splněno.'
        : close === price ? 'Close přesně na hranici nestačí.'
        : was ? 'Při zápisu byla cena za hranicí, close ji nepotvrdil.' : 'Podmínka při uzavření nesplněna.');
    } else if (price != null) verdict = 'Plán vyžadoval jiný interval · ' + ruleLabel(rule) + '.';
  }
  return { ...base, status: 'closed' as const, close, delta, result, verdict, planTime };
}

export type CandleReview = NonNullable<ReturnType<typeof candleReview>>;

export function candleReviewAnswer(rows: CandleReview[], words: string, symbol: string) {
  if (/vynech|nevza|vstup|kresb/.test(words) || !/svic/.test(words) || !/oznac|rozprac|prubezn|poznamk/.test(words) ||
      !/zavre|uzav|close|dopadl|potvr|porov|zmeni/.test(words)) return;
  const asset = words.match(/\b(mnq|nq)\b/)?.[1].toUpperCase() ?? symbol;
  const frame = words.match(/\b(\d+)\s*(m|min|minut\w*|h|hodin\w*)\b/);
  const matches = rows.filter(r => r.anchor.symbol === asset &&
    (!frame || r.anchor.frame === frame[1] + frame[2][0]));
  const row = matches.at(-1);
  if (!row) return { reply: 'Pro ' + asset + ' nemám ověřený zápis z průběhu této svíčky. Uzavřené svíčky najdeš v záložce Svíčky.' };
  return {
    reference: row.anchor.time,
    reply: ['Poslední značka během tvorby svíčky · ' + asset + ' · ' + row.anchor.frame,
      'Při zápisu ' + row.initial + ' (' + row.progress + ').', row.result, row.status === 'closed' && row.verdict,
    ].filter(Boolean).join('\n'),
  };
}
