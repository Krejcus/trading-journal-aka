import type { Context, Turn } from './replayMentor';
import type { planVersions } from './replayPlanReview';
import { ruleLabel } from './replayCloseRule';
import { BACKTEST_BIAS_LABELS } from './backtestSessionNotes';
import type { Drawing } from '@getcandlekit/charts';
import type { WorkspaceSnapshot } from './chartWorkspaceHistory';

export type Sketch = {
  drawingId: string;
  tool: string;
  frame: string;
  market: string;
  panel: string;
  change: 'created' | 'moved' | 'removed';
  action: 'edit' | 'undo' | 'redo';
  before: Drawing['points'];
  after: Drawing['points'];
};
export type SketchSink = (time: number, changes: Sketch[]) => void;
const manual = (rows: Drawing[]) =>
  new Map(
    rows
      .filter(
        (d) =>
          !d.id.startsWith('auto-') &&
          d.points.length &&
          d.points.every((p) => Number.isFinite(p.price) && Number.isFinite(p.time)),
      )
      .map((d) => [d.id, d]),
  );
const copy = (d: Drawing | undefined) => d?.points.map(({ time, price }) => ({ time, price })) ?? [];

// Compare stable undo checkpoints. Never treat restored panels or style-only edits as decisions.
export function sketchChanges(
  prev: WorkspaceSnapshot,
  next: WorkspaceSnapshot,
  active: string,
  panelInfo: (id: string) => { market: string; frame: string } | undefined,
  action: Sketch['action'],
): Sketch[] {
  const events: Sketch[] = [];
  const seen = new Set<string>();
  for (const panel of new Set([active, ...Object.keys(next)])) {
    const info = panelInfo(panel);
    if (!info || !prev[panel] || !next[panel]) continue;
    const a = manual(prev[panel].drawings),
      b = manual(next[panel].drawings);
    for (const id of new Set([...a.keys(), ...b.keys()])) {
      const first = a.get(id),
        last = b.get(id);
      const before = copy(first),
        after = copy(last);
      if (
        before.length === after.length &&
        before.every((p, i) => p.time === after[i].time && p.price === after[i].price)
      )
        continue;
      const tool = (last ?? first)!.tool;
      const key = JSON.stringify([info.market, id, tool, before, after]);
      if (seen.has(key)) continue;
      seen.add(key);
      events.push({
        ...info,
        panel,
        drawingId: id,
        tool,
        change: !first ? 'created' : !last ? 'removed' : 'moved',
        action,
        before,
        after,
      });
    }
  }
  return events;
}
export function sketchLabel(s: Sketch) {
  const names: Record<string, string> = {
    TrendLine: 'Trendovka',
    Rectangle: 'Zóna',
    Ray: 'Polopřímka',
    HorizontalLine: 'Hladina',
    HorizontalRay: 'Hladina',
    LongPosition: 'Long',
    ShortPosition: 'Short',
    FibRetracement: 'Fibonacci',
    Arrow: 'Šipka',
  };
  return (
    (names[s.tool] ?? s.tool) +
    ' · ' +
    { created: 'přidání', moved: 'posun', removed: 'smazání' }[s.change] +
    (s.action === 'edit' ? '' : s.action === 'undo' ? ' · Zpět' : ' · Znovu')
  );
}
export function sketchDetail(s: Sketch) {
  const prices = (points: Drawing['points']) => points.map((p) => Number(p.price.toFixed(2))).join(' / ');
  return [prices(s.before), prices(s.after)].filter(Boolean).join(' → ');
}

// Wall-clock duration matters here, regardless of playback speed. Rewind resets the sample.
export function movementQuestion() {
  let recent: { key: string; recordedAt: number; time: number }[] = [];
  let quietUntil = 0;
  let previous = -Infinity;
  return (sketch: Sketch, time: number, recordedAt: number, scope: string) => {
    if (time < previous) recent = [];
    previous = time;
    if (sketch.action !== 'edit' || sketch.change !== 'moved' || recordedAt < quietUntil) return false;
    const key = JSON.stringify([scope, sketch.market, sketch.drawingId]);
    recent = recent.filter((row) => row.recordedAt >= recordedAt - 20000 && row.recordedAt <= recordedAt);
    recent.push({ key, recordedAt, time });
    if (recent.filter((row) => row.key === key).length < 3) return false;
    recent = [];
    quietUntil = recordedAt + 60000;
    return true;
  };
}

// A reply identifies a particular saved edit, not a mutable chart object.
// Call only with rows already scoped by session, instrument and replay cursor.
export function sketchLinks(visible: Turn[]) {
  const unique = new Map<string, Turn | null>();
  for (const t of visible) unique.set(t.id, unique.has(t.id) ? null : t);
  const links = new Map<string, Turn[]>();
  const accepted = new Set<Turn>();
  for (const t of visible) {
    if (t.aboutSketch == null || t.revisits) continue;
    const edit = unique.get(t.aboutSketch);
    if (!t.aboutSketch || !t.id || unique.get(t.id) !== t || !edit?.sketch || edit.revisits ||
        edit.aboutSketch != null || edit.source !== 'graf' || edit.time > t.time ||
        edit.created >= t.created || t.reference !== edit.time || t.anchor || t.plan ||
        t.aboutDecision || t.sketch || typeof t.text !== 'string' || !t.text.trim()) continue;
    const notes = links.get(edit.id) ?? [];
    notes.push(t);
    links.set(edit.id, notes);
    accepted.add(t);
  }
  return { links, accepted, unique };
}

export function sketchPlan(edit: Turn, versions: ReturnType<typeof planVersions>) {
  const prior = versions.filter(v => !v.replayed && v.time <= edit.time && v.written <= edit.created);
  const last = prior.at(-1);
  if (!last) return { text: 'Před změnou nemám uložený plán.' };
  if (prior.some((v,i) => v.written === edit.created ||
      (i > 0 && v.time === prior[i-1].time && v.written === prior[i-1].written)))
    return { text: 'Pořadí plánu a kresby nelze určit.' };
  const initial = prior[0];
  const label = (v: typeof initial) => v.bias ? BACKTEST_BIAS_LABELS[v.bias] : 'neurčen';
  const bias = initial.bias === last.bias ? label(last) : label(initial) + ' → ' + label(last);
  return {
    time: last.time,
    text: ['Plán při změně · ' + bias + ' · „' + last.plan.watch + '“',
      last.plan.rule && ruleLabel(last.plan.rule)].filter(Boolean).join(' · '),
  };
}

export function sketchAnswer(ctx: Context, words: string) {
  if (!/kresb|kresl|trendov|trendlin|\bzon[ayue]|hladin|obdelnik/.test(words) ||
      !/proc|duvod|poznamk|komentar|vysvetl|psal|napsal|plan.*pri|jaky.*plan/.test(words)) return;
  const tool = /trendov|trendlin/.test(words) ? ['TrendLine']
    : /\bzon[ayue]|obdelnik/.test(words) ? ['Rectangle']
    : /hladin/.test(words) ? ['HorizontalLine', 'HorizontalRay'] : undefined;
  const change = /posun|posouv|presun/.test(words) ? 'moved'
    : /smaz|odstran/.test(words) ? 'removed' : /prida|nakresl/.test(words) ? 'created' : undefined;
  const matches = ctx.sketches.filter(t => t.sketch?.action === 'edit' &&
    (!tool || tool.includes(t.sketch.tool)) && (!change || change === t.sketch.change));
  const edit = matches.at(-1);
  if (!edit?.sketch) return { reply: 'V prvním průchodu nemám odpovídající ruční změnu kresby.' };
  if (matches.at(-2)?.time === edit.time && matches.at(-2)?.created === edit.created)
    return { reply: 'Více kreseb se změnilo současně. Vyber konkrétní změnu v záložce Kresby.' };
  const notes = ctx.sketchNotes.get(edit.id) ?? [];
  return {
    reference: edit.time,
    reply: [sketchLabel(edit.sketch) + ' · ' + edit.sketch.market + ' · ' + edit.sketch.frame,
      sketchPlan(edit, ctx.versions).text,
      ...notes.map(n => (n.time === edit.time ? 'Dopsáno na stejné svíčce' : 'Dopsáno později') + ' · „' + n.text + '“'),
      !notes.length && 'Důvod nemám zaznamenaný. V záložce Kresby ho můžeš doplnit.',
    ].filter(Boolean).join('\n'),
  };
}
