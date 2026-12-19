import { verifiedMark } from './replayCandleReview';
import { evidenceLabel, type MinuteSources } from './replayCandleEvidence';
import type { Anchor, Turn } from './replayMentor';
import type { comparePlans } from './replayPlanReview';
import { sketchAnchor } from './replayPointer';
import { sketchDetail, sketchLabel, sketchLinks, type Sketch } from './replaySketches';

type Decision = ReturnType<typeof comparePlans>[number];
type Mark = {
  id: string;
  time: number;
  target: Anchor;
  label: string;
  detail: string;
  notes: string[];
  created: number;
  comments?: { created: number; time: number; text: string }[];
  tool?: string;
  change?: Sketch['change'];
};

// The same person can mark an old candle again after the order. The anchor
// time alone is never evidence that a note existed before the decision.
export function decisionMarks(
  row: Decision, visible: Turn[], sources: MinuteSources, symbol: string,
) {
  const click = row.clickAt;
  if (click == null || !row.decisionKey || row.replayed) return;
  // Filter BEFORE deduplicating. A later write with a reused id must not
  // retroactively remove an earlier mark or attach a later explanation.
  const prior = visible.filter(t => t.symbol === symbol && !t.revisits &&
    t.time <= row.time && t.created < click);
  const { unique, links } = sketchLinks(prior);
  const marks: Mark[] = [];
  for (const t of prior) {
    if (!t.id || unique.get(t.id) !== t || t.aboutDecision || t.aboutSketch != null || t.plan) continue;
    const s = t.sketch;
    if (s) {
      if (t.source !== 'graf' || t.anchor || s.market !== symbol || s.action !== 'edit' ||
          !s.drawingId || !Array.isArray(s.before) || !Array.isArray(s.after) ||
          !['created', 'moved', 'removed'].includes(s.change)) continue;
      const valid = (p: Sketch['after'][number]) =>
        p && Number.isFinite(p.price) && Number.isFinite(p.time) && p.time >= 0 && p.time <= t.time;
      const seen = { ...s, before: s.before.filter(valid), after: s.after.filter(valid) };
      // Never substitute the old price for a new point projected into empty space.
      if (s.change !== 'removed' && !seen.after.length) continue;
      const target = sketchAnchor(seen, t.time);
      if (!target || !valid(target)) continue;
      const partial = seen.before.length !== s.before.length || seen.after.length !== s.after.length;
      marks.push({
        id: t.id, time: t.time, created: t.created, target, tool: s.tool, change: s.change,
        label: sketchLabel(s) + ' · ' + s.frame,
        detail: partial ? 'Viditelný bod · ' + target.price : sketchDetail(seen),
        comments: links.get(t.id)?.map(({ created, time, text }) => ({ created, time, text })),
        notes: (links.get(t.id) ?? []).map(n => n.text),
      });
    } else if (t.anchor?.symbol === symbol && t.source !== 'graf' && typeof t.text === 'string') {
      const verified = verifiedMark(t, row.time, sources);
      if (!verified) continue;
      const { anchor, then } = verified;
      marks.push({
        id: t.id, time: t.time, created: t.created, target: anchor, label: 'Svíčka · ' + anchor.frame,
        detail: evidenceLabel(then) + (then.status === 'forming' ? ' · průběžná cena ' : ' · close ') +
          then.bar.close,
        notes: t.text.trim() && t.text !== 'Co vidíš na označené svíčce?' ? [t.text] : [],
      });
    }
  }
  return marks;
}

export function markQuestion(words: string) {
  if (!/\bpred\b/.test(words) || !/vynech|nevza|vstup|vstoup|prikaz|zadanim|rozhod/.test(words) ||
      !/kresb|kresl|zon[auye]|trendov|trendlin|hladin|obdelnik|oznac|znack|poznam|poznac|psal|napsal|komentar/.test(words) ||
      /\d+\s*r\b/.test(words)) return;
  if (/plan/.test(words) && !/kres|zon[auye]|trendov|trendlin|hladin|obdelnik|svic/.test(words)) return;
  const kind = /vynech|nevza/.test(words) ? 'skip' : /vstup|vstoup|prikaz|zadanim/.test(words) ? 'entry' : undefined;
  const tool = /zon[auye]|obdelnik/.test(words) ? ['Rectangle']
    : /trendov|trendlin/.test(words) ? ['TrendLine']
    : /hladin/.test(words) ? ['HorizontalLine', 'HorizontalRay'] : undefined;
  const change = /posun|posouv|presun/.test(words) ? 'moved'
    : /smaz|odstran/.test(words) ? 'removed' : /prida|nakresl/.test(words) ? 'created' : undefined;
  const drawing = !!tool || !!change || /kresb|kresl/.test(words);
  const candle = /svic/.test(words);
  return { kind, first: /pred (?:mym )?prvni/.test(words), matches: (m: Mark) => (!tool || (m.tool && tool.includes(m.tool))) &&
    (!change || change === m.change) && (drawing === candle || (drawing ? !!m.tool : !m.tool)) };
}

export function marksText(row: Decision, marks: Mark[]) {
  const lines = marks.slice(-3).map(m => {
    const mins = (row.time - m.time) / 60;
    const when = mins === 0 ? 'Stejná svíčka před kliknutím' : mins + ' min předem';
    return [when + ' · ' + m.label, m.detail,
      m.notes.length > 2 && 'Uvádím poslední dvě poznámky.',
      ...m.notes.slice(-2).map(text => 'Zápis před rozhodnutím · „' + text + '“'),
      !m.notes.length && 'Bez poznámky před rozhodnutím.',
    ].filter(Boolean).join('\n');
  });
  return [
    row.clickAction,
    marks.length > 3 && 'Poslední 3 z ' + marks.length + ' záznamů. Ostatní najdeš v Plánu u rozhodnutí.',
    ...lines,
    !marks.length && 'Před tímto rozhodnutím nemám odpovídající ověřenou značku.',
    marks.length > 0 && 'Časová návaznost sama nedokládá důvod rozhodnutí.',
  ].filter(Boolean).join('\n');
}
