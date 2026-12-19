import { changeLabel, compareClose, ruleLabel, rulePrice } from './replayCloseRule';
import {
  BACKTEST_BIAS_LABELS,
  BACKTEST_ENTRY_REACTION_LABELS,
  BACKTEST_MOVE_REASON_LABELS,
  type BacktestNote,
  type BacktestPlanNote,
} from './backtestSessionNotes';
import type { BacktestOrderEvent } from './backtestTypes';
import type { MentorBar, Thesis, Turn } from './replayMentor';

type Version = {
  id?: string;
  time: number;
  written: number;
  plan: Thesis;
  source: 'deník' | 'chat';
  bias?: BacktestPlanNote['bias'];
  replayed?: boolean;
};
type Decision = Exclude<BacktestNote, BacktestPlanNote>;
const fields = { watch: 'Scénář', why: 'Důvod', invalid: 'Zneplatnění' } as const;

export function planVersions(notes: readonly BacktestNote[], turns: readonly Turn[]): Version[] {
  const versions: Version[] = [];
  for (const n of notes) {
    if (n.kind !== 'plan') continue;
    versions.push({
      id: n.id,
      time: Math.max(n.marketTime, n.notedAtCursor ?? n.marketTime),
      written: n.recordedAt,
      source: 'deník',
      bias: n.bias,
      replayed: n.replayed,
      plan: {
        bias: n.bias,
        watch: n.expectation || BACKTEST_BIAS_LABELS[n.bias],
        why: n.rationale || n.changeReason || '',
        changeReason: n.changeReason,
        rule: n.rule,
        invalid: n.invalidation,
      },
    });
  }
  for (const t of turns) {
    if (t.plan)
      versions.push({
        id: t.id,
        time: t.time,
        written: t.created,
        plan: t.plan,
        bias: t.plan.bias,
        source: 'chat',
        replayed: t.revisits,
      });
  }
  return versions.sort((a, b) => a.time - b.time || a.written - b.written);
}

// The app switches from London to NY at 08:00 NY. Keep that scope intact.
// This is a fixed preparation cutoff, not an exchange calendar. Within the
// NY session the DST transition is already behind us, even on switch days.
const nyClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function nyCutoff(time: number) {
  const [hour, minute] = nyClock.format(time * 1000).split(':').map(Number);
  if (hour < 8) return;
  return (Math.floor(time / 60) + 570 - hour * 60 - minute) * 60;
}

export function preparation(versions: Version[], cutoff: number) {
  const prior = versions.filter((v) => !v.replayed && v.time < cutoff);
  const last = prior.at(-1);
  if (!last) return { status: 'missing' as const };
  if (last.time === prior.at(-2)?.time && last.written === prior.at(-2)?.written)
    return { status: 'ambiguous' as const };
  return { status: 'known' as const, version: last };
}

export function preparationText(snapshot: ReturnType<typeof preparation>, pending: boolean) {
  if (snapshot.status === 'ambiguous') return 'Dvě přípravy mají shodný čas. Poslední verzi nelze určit.';
  if (snapshot.status === 'missing')
    return pending ? 'Do 9.30 NY můžeš ještě připravit plán.' : 'Před 9.30 NY nemám doložený plán.';
  const { plan, bias } = snapshot.version;
  return [
    (pending ? 'Průběžná příprava' : 'Poslední plán před 9.30 NY') + ' · ' + plan.watch,
    bias && 'Směr · ' + BACKTEST_BIAS_LABELS[bias],
    plan.why && 'Důvod · ' + plan.why,
    plan.invalid && 'Zneplatnění · ' + plan.invalid,
    plan.rule && 'Potvrzení · ' + ruleLabel(plan.rule),
  ].filter(Boolean).join('\n');
}

export function planDifferences(before: Version, active: Version) {
  const differences = versionDifferences(before, active);
  const a = before.plan.rule, b = active.plan.rule;
  if (a?.minutes !== b?.minutes || a?.relation !== b?.relation ||
      (a && b && rulePrice(a.price) !== rulePrice(b.price))) {
    differences.push('Potvrzení · ' + (a ? ruleLabel(a) : 'bez podmínky') + ' → ' +
      (b ? ruleLabel(b) : 'bez podmínky'));
  }
  return differences;
}

export function preparationChanges(versions: Version[], snapshot: ReturnType<typeof preparation>) {
  const first = versions[0];
  if (!first || !snapshot.version || first === snapshot.version) return;
  if (first.time === versions[1]?.time && first.written === versions[1]?.written)
    return 'Pořadí prvních verzí nelze určit.';
  const changes = planDifferences(first, snapshot.version);
  return changes.length
    ? 'Od první verze do přípravy před 9.30 NY\n' + changes.join('\n')
    : 'Poslední příprava se shoduje s první verzí.';
}

function preparationAtClick(
  known: Version[], active: Version, cutoff: number, decision: Decision, bars: readonly MentorBar[],
) {
  const snapshot = preparation(known, cutoff);
  if (snapshot.status !== 'known') return;
  const before = snapshot.version;
  const differences = planDifferences(before, active);
  const a = before.plan.rule;
  const aligned = decision.kind !== 'move' && (decision.side === 'buy' || decision.side === 'sell') &&
    (before.bias === 'long' || before.bias === 'short')
    ? (before.bias === 'long') === (decision.side === 'buy') : undefined;
  const b = active.plan.rule;
  const confirmation = decision.kind !== 'move' && (a || b)
    ? compareClose(a, b, bars, decision.marketTime, active.time) : undefined;
  // Equal thresholds share the very same candle. A missing preparation rule
  // must never inherit a later rule, even when both refer to the same minute.
  const close = a ? confirmation?.original ?? confirmation?.current : undefined;
  const changedRule = confirmation?.change;
  const current = changedRule ? confirmation?.current : undefined;
  const visible = a && close?.time != null && close.time + (a.minutes - 1) * 60 <= before.time;
  return {
    time: before.time,
    aligned,
    close,
    confirmation,
    changed: differences.length > 0,
    text: [
      'Příprava před 9.30 NY · ' + before.plan.watch,
      aligned == null ? undefined : aligned ? 'Směr odpovídal přípravě.' : 'Směr byl proti přípravě.',
      ...differences,
      !differences.length && 'Při rozhodnutí se plán shodoval s přípravou.',
      changedRule && (changedRule === 'lost' ? 'Potvrzení jen podle přípravy.' : changeLabel[changedRule]),
      close && 'Podmínka z přípravy při rozhodnutí · ' + close.text,
      current && 'Podmínka při rozhodnutí · ' + current.text,
      changedRule === 'added' && confirmation?.alreadyVisible && 'Tento close byl známý už při přidání podmínky.',
      visible && 'Tento close byl známý už při zápisu přípravy.',
    ].filter(Boolean).join('\n'),
  };
}

function describe(n: Decision) {
  if (n.kind === 'move') {
    const prices = n.from != null && n.to != null ? ' ' + n.from + ' → ' + n.to : '';
    return {
      action: 'Posun ' + (n.field === 'stop' ? 'SL' : 'TP') + prices,
      reason: [n.reason && BACKTEST_MOVE_REASON_LABELS[n.reason], n.text].filter(Boolean).join(' · '),
    };
  }
  return {
    action:
      (n.kind === 'entry' ? 'Zadaný' : 'Nevzatý') +
      (n.side === 'buy' ? ' long' : ' short') +
      (n.price == null ? '' : ' · ' + n.price),
    reason: (n.kind === 'skip'
      ? [...n.reasons, n.text]
      : [n.reaction && BACKTEST_ENTRY_REACTION_LABELS[n.reaction], n.level, n.text]
    )
      .filter(Boolean)
      .join(' · '),
  };
}

// A candle orders market facts. The journal clock orders clicks within it.
// The later submission of a note must never move the decision itself.
export function comparePlans(
  versions: Version[],
  notes: readonly BacktestNote[],
  events: readonly BacktestOrderEvent[],
  symbol: string,
  cursor: number,
  bars: readonly MentorBar[] = [],
  legacyKeys?: Map<string, string>,
) {
  const cutoff = nyCutoff(cursor);
  const clicks = new Map<string, BacktestOrderEvent | null>();
  for (const e of events) {
    if (e.instrument !== symbol || !Number.isFinite(e.marketTime) || e.marketTime > cursor) continue;
    const key =
      e.kind === 'created' ? 'entry:' + e.orderId : e.kind.endsWith('-moved') ? 'move:' + e.id : null;
    if (key) clicks.set(key, clicks.has(key) ? null : e);
  }
  const seen = new Set<string>();
  const repeated = new Set<string>();
  function keyOf(n: Decision) {
    return n.kind === 'entry'
      ? 'entry:' + n.orderId
      : n.kind === 'move'
        ? 'move:' + n.eventId
        : 'skip:' + n.id;
  }
  const timed = notes
    .filter((n): n is Decision => n.kind !== 'plan')
    .map((n) => {
      const key = keyOf(n);
      if (!n.replayed) {
        if (seen.has(key)) repeated.add(key);
        seen.add(key);
      }
      const event = clicks.get(key);
      const invalid =
        n.kind !== 'skip' &&
        (event === null ||
          (event &&
            (event.marketTime !== n.marketTime ||
              event.orderId !== n.orderId ||
              (n.kind === 'entry' && event.side != null && event.side !== n.side) ||
              (n.kind === 'move' && !event.kind.endsWith(n.field + '-moved')) ||
              (event.recordedAt != null &&
                (!Number.isFinite(event.recordedAt) || event.recordedAt > n.recordedAt)))));
      const click = n.kind === 'skip' ? n.recordedAt : event?.recordedAt;
      return { n, key, invalid, click: Number.isFinite(click) ? click : undefined };
    });
  return timed
    .sort(
      (a, b) => b.n.marketTime - a.n.marketTime || (b.click ?? b.n.recordedAt) - (a.click ?? a.n.recordedAt),
    )
    .map(({ n, key, invalid, click }) => {
      const earlier = versions.filter((v) => !v.replayed && v.time <= n.marketTime);
      const ambiguous = earlier.some((v) => v.written === click);
      const known = earlier.filter((v) => click != null && v.written < click);
      const initial = known[0],
        active = known.at(-1);
      // Two decisions can share the same candle. Never bind a reply by time
      // alone, or by mutable outcome fields recalculated during playback.
      const event = clicks.get(key);
      const identity = [symbol, key, n.id, n.marketTime, n.recordedAt, click];
      const decisionKey = !n.replayed && !invalid && !repeated.has(key) && n.id && click != null
        ? JSON.stringify([...identity, n.kind === 'entry' ? [n.side, 'created', event?.id]
          : n.kind === 'move' ? [n.orderId, n.field, n.from, n.to] : [n.side, n.price]])
        : undefined;
      // The note can reflect a later fill or drag. Only use its price to
      // resolve exact v23 links in memory. Never send that key to the model.
      if (n.kind === 'entry' && decisionKey)
        legacyKeys?.set(JSON.stringify([...identity, [n.side, n.price]]), decisionKey);
      const submittedPrice = n.kind === 'entry' && decisionKey && n.orderId &&
        event?.id && event.side === n.side && (n.side === 'buy' || n.side === 'sell') &&
        event.price != null && event.price > 0 && Number.isSafeInteger(event.price * 4) &&
        (symbol === 'MNQ' || symbol === 'NQ') ? event.price : undefined;
      const description = describe(n.kind === 'entry' ? { ...n, price: submittedPrice } : n);
      const base = {
        decisionKey,
        submittedPrice,
        clickAt: decisionKey ? click : undefined,
        availableAt: Math.max(n.marketTime, n.notedAtCursor ?? n.marketTime),
        written: n.recordedAt,
        kind: n.kind,
        replayed: !!n.replayed,
        preparation: undefined,
        biasQuestion: undefined,
        alignment: undefined,
        confirmation: undefined,
        planTime: undefined,
        originalTime: undefined,
        id: n.id,
        time: n.marketTime,
        clickAction: description.action,
        ...description,
      };
      if (n.replayed)
        return { ...base, summary: 'Opakovaný průchod po odkrytí dalších svíček. Hodnotím ho zvlášť.' };
      if (invalid || repeated.has(key))
        return { ...base, summary: 'Záznamy rozhodnutí si odporují nebo se opakují. Směr nehodnotím.' };
      if (click == null)
        return { ...base, summary: 'Chybí čas kliknutí. Tehdejší plán nelze spolehlivě určit.' };
      if (ambiguous) return { ...base, summary: 'Pořadí plánu a rozhodnutí nelze spolehlivě určit.' };
      if (!active || !initial) return { ...base, summary: 'Před rozhodnutím nemám doložený plán.' };
      if (known.some((v, i) => i > 0 && v.time === known[i - 1].time && v.written === known[i - 1].written))
        return { ...base, summary: 'Dvě verze mají shodný čas. Jejich pořadí nedokážu určit.' };
      // Check identity only within this decision's horizon. A conflicting
      // save on the next candle cannot invalidate a previously sound click.
      const ids = new Set<string>();
      for (const [i, version] of known.entries()) {
        if (i && version.written < known[i - 1].written)
          return { ...base, summary: 'Pořadí zápisů si odporuje s časem Replaye. Plán nehodnotím.' };
        if (!version.id) continue;
        const id = version.source + ':' + version.id;
        if (ids.has(id))
          return { ...base, summary: 'Dvě verze plánu mají stejný identifikátor. Plán nehodnotím.' };
        ids.add(id);
      }
      const differences = versionDifferences(initial, active);
      // Compare only explicit directions and only if both clocks establish the decision.
      const match = (v: Version) =>
        n.kind !== 'move' &&
        click != null &&
        (v.bias === 'short' || v.bias === 'long') &&
        (n.side === 'buy' || n.side === 'sell')
          ? (n.side === 'buy') === (v.bias === 'long')
          : undefined;
      const original = match(initial),
        aligned = match(active);
      const alignment = original != null && aligned != null ? { original, active: aligned } : undefined;
      const direction =
        aligned == null
          ? ''
          : (n.kind === 'skip' ? 'Vynechaný obchod' : 'Příkaz') +
            (aligned ? ' byl ve směru plánu' : ' šel proti plánu') +
            ' (' +
            BACKTEST_BIAS_LABELS[active.bias!] +
            ').';
      const contrast =
        alignment && original !== aligned
          ? original
            ? 'Původnímu směru odpovídal. Po změně už ne.'
            : 'Původnímu směru neodpovídal. Shoda nastala až po změně.'
          : '';
      const confirmation =
        n.kind !== 'move' && (initial.plan.rule || active.plan.rule)
          ? compareClose(initial.plan.rule, active.plan.rule, bars, n.marketTime, active.time)
          : undefined;
      const prep = cutoff != null && n.marketTime >= cutoff
        ? preparationAtClick(known, active, cutoff, n, bars) : undefined;
      // Only a selected journal tag is evidence. Never classify free text.
      const biasQuestion = n.kind === 'skip' && n.reasons.includes('Proti biasu') && aligned
        ? prep?.aligned === false && original !== false
          ? '„Proti biasu“ odpovídá přípravě před 9.30 NY. Při vynechání už směr odpovídal novému plánu. Řídil ses ještě přípravou?'
          : (original === false
            ? '„Proti biasu“ sedí na původní plán. Při vynechání už směr odpovídal upravenému plánu. Který plán jsi měl na mysli?'
            : 'Zvolil jsi „Proti biasu“, ale směr odpovídal tehdejšímu plánu. Řídil ses jiným časovým rámcem?')
        : undefined;
      const summary = [
        biasQuestion,
        confirmation?.text,
        direction,
        contrast,
        n.kind !== 'move' && click != null && !alignment && 'Pro oba plány nemám jednoznačný směr.',

        initial.plan.watch === active.plan.watch && 'Scénář při rozhodnutí — „' + active.plan.watch + '“.',
        ...differences,
        initial.plan.invalid === active.plan.invalid &&
          active.plan.invalid &&
          'Zneplatnění — „' + active.plan.invalid + '“.',
      ]
        .filter(Boolean)
        .join('\n');
      return {
        ...base, biasQuestion, alignment, confirmation, summary, planTime: active.time, originalTime: initial.time,
        preparation: prep,
      };
    });
}

// Materialise the timeline only for a displayed or requested decision.
// Do not attach the full history to every decision or model prompt.
export function planTrail(versions: Version[], row: ReturnType<typeof comparePlans>[number]) {
  const click = row.clickAt;
  if (click == null || row.planTime == null) return;
  const known = versions.filter(v => !v.replayed && v.time <= row.time && v.written < click);
  const first = known[0];
  if (!first) return;
  const steps = [first];
  const directions = [first.bias];
  for (const v of known.slice(1)) {
    if (!planDifferences(steps.at(-1)!, v).length) continue;
    steps.push(v);
    if (v.bias !== directions.at(-1)) directions.push(v.bias);
  }
  const last = steps.at(-1)!;
  const label = (bias: Version['bias']) => bias ? BACKTEST_BIAS_LABELS[bias] : 'neurčen';
  const restored = steps.length > 2 && !planDifferences(first, last).length;
  const returnedBias = directions.length > 2 && first.bias === last.bias &&
    (first.bias === 'long' || first.bias === 'short');
  const summary = [
    steps.length === 1 ? 'Před rozhodnutím se uložený plán nezměnil.'
      : 'Změny plánu před rozhodnutím · ' + (steps.length - 1),
    directions.length > 1 && 'Směr · ' + (directions.length <= 8
      ? directions.map(label).join(' → ')
      : label(first.bias) + ' → … → ' + directions.slice(-3).map(label).join(' → ')),
    restored ? 'Při rozhodnutí se celý plán vrátil k první verzi.'
      : returnedBias && 'Směr se vrátil k původnímu, ale plán se lišil.',
  ].filter(Boolean).join('\n');
  return {
    summary,
    directionChanges: directions.every(b => b === 'long' || b === 'short') ? directions.length - 1 : undefined,
    steps: steps.map((v, index) => {
      const rule = v.plan.rule;
      const price = rule && rulePrice(rule.price);
      const text = index ? planDifferences(steps[index - 1], v).join('\n') : [
        label(v.bias) + ' · ' + v.plan.watch,
        v.plan.why && 'Důvod · ' + v.plan.why,
        v.plan.invalid && 'Zneplatnění · ' + v.plan.invalid,
        rule && ruleLabel(rule),
      ].filter(Boolean).join('\n');
      return { time: v.time, source: v.source, text, price, frame: rule && rule.minutes + 'm' };
    }),
  };
}

export function comparisonText(row: ReturnType<typeof comparePlans>[number]) {
  return row.action + (row.reason ? ' · ' + row.reason : ' · bez zapsaného důvodu') + '\n' + row.summary;
}

// Count the same decisions on both sides, before truncating the UI list.
export function directionReview(rows: ReturnType<typeof comparePlans>) {
  const count = (kind: 'entry' | 'skip') => {
    const group = rows.filter((r) => r.kind === kind);
    const pairs = group.flatMap((r) => (r.alignment ? [r.alignment] : []));
    return {
      total: group.length,
      known: pairs.length,
      original: pairs.filter((p) => p.original).length,
      active: pairs.filter((p) => p.active).length,
      gained: pairs.filter((p) => !p.original && p.active).length,
      lost: pairs.filter((p) => p.original && !p.active).length,
    };
  };
  return { entries: count('entry'), skips: count('skip') };
}

export function directionText(review: ReturnType<typeof directionReview>, against = false) {
  const line = (label: string, r: typeof review.entries) => {
    if (!r.total) return '';
    const counts = !r.known
      ? 'Směr nelze porovnat.'
      : against
        ? `Proti původnímu směru ${r.known - r.original} z ${r.known}, proti směru při rozhodnutí ${r.known - r.active} z ${r.known}.`
        : `Původně ${r.original}/${r.known} ve směru plánu, při rozhodnutí ${r.active}/${r.known}.`;
    return [
      label + ' · ' + counts,
      r.gained > 0 && 'Shoda až po změně ' + r.gained + '×.',
      r.lost > 0 && 'Po změně proti směru ' + r.lost + '×.',
      r.total > r.known && 'Bez srovnání ' + (r.total - r.known) + '×.',
    ]
      .filter(Boolean)
      .join(' ');
  };
  return [
    against && !review.entries.total && review.skips.total > 0
      ? 'Nemám žádný popsaný příkaz.'
      : line('Zadané příkazy', review.entries),
    line('Vynechané obchody', review.skips),
    review.entries.total + review.skips.total
      ? 'Porovnávám jen směr. Z něj nelze posoudit splnění podmínek vstupu.'
      : 'Zatím nemám popsaný příkaz ani vynechaný obchod.',
  ]
    .filter(Boolean)
    .join('\n');
}

function versionDifferences(initial: Version, active: Version) {
  const differences = (Object.keys(fields) as (keyof typeof fields)[])
    .filter((k) => initial.plan[k] !== active.plan[k])
    .map(
      (k) =>
        fields[k] + ' „' + (initial.plan[k] || 'neuvedeno') + '“ → „' + (active.plan[k] || 'neuvedeno') + '“',
    );
  if (active.plan.changeReason && active.plan.changeReason !== active.plan.why && initial !== active)
    differences.push('Důvod změny směru · ' + active.plan.changeReason);
  if (initial.bias !== active.bias)
    differences.push(
      'Směr ' +
        (initial.bias ? BACKTEST_BIAS_LABELS[initial.bias] : 'neurčen') +
        ' → ' +
        (active.bias ? BACKTEST_BIAS_LABELS[active.bias] : 'neurčen'),
    );

  return differences;
}

// Compare a retrospective plan only to the baseline already available when it
// was written. A later plan on the same candle is not evidence of earlier intent.
export function versionContrast(versions: Version[], revision: Version) {
  const prior = versions.filter(
    (v) => !v.replayed && v.time <= revision.time && v.written <= revision.written,
  );
  if (!prior.length) return 'V tu chvíli nemám z prvního průchodu žádný plán.';
  const last = prior.at(-1)!;
  if (
    last.written === revision.written ||
    (last.time === prior.at(-2)?.time && last.written === prior.at(-2)?.written)
  )
    return 'Pořadí zápisů nelze určit.';
  const changes = versionDifferences(last, revision);
  const label = (v: Version) => (v.plan.rule ? ruleLabel(v.plan.rule) : 'bez podmínky');
  if (label(last) !== label(revision)) changes.push('Potvrzení ' + label(last) + ' → ' + label(revision));
  return changes.length ? changes.join('\n') : 'Beze změny oproti prvnímu průchodu.';
}

export function originalPlanText(versions: Version[]) {
  const first = versions[0];
  if (!first) return { reply: 'V prvním průchodu zatím nemám žádný plán.' };
  if (first.time === versions[1]?.time && first.written === versions[1]?.written)
    return { reply: 'První dva plány mají shodný čas zápisu. Původní verzi nelze určit.' };
  return {
    reference: first.time,
    reply: [
      'První doložený plán · ' + first.plan.watch,
      first.bias && 'Směr · ' + BACKTEST_BIAS_LABELS[first.bias],
      first.plan.why && 'Důvod · ' + first.plan.why,
      first.plan.invalid && 'Zneplatnění · ' + first.plan.invalid,
      first.plan.rule && 'Potvrzení · ' + ruleLabel(first.plan.rule),
    ]
      .filter(Boolean)
      .join('\n'),
  };
}
