import type { BacktestNote, BacktestSkipNote, BacktestSkipOutcome } from './backtestSessionNotes';

export function visibleReach(note: BacktestSkipNote, cursor: number | null, pending?: BacktestSkipOutcome) {
  if (cursor === null || note.marketTime > cursor) return;
  return [note.outcome, pending].find(item => item && item.horizonTime >= note.marketTime && item.horizonTime <= cursor);
}

const normalize = (value: string) => value.toLocaleLowerCase('cs').normalize('NFD').replace(/\p{M}/gu, '').trim();

export function reviewDecisions(notes: readonly BacktestNote[], cursor: number | null,
  pending: Readonly<Record<string, BacktestSkipOutcome>>, reason: string, query: string) {
  const skips = notes.filter((n): n is BacktestSkipNote => n.kind === 'skip' && cursor !== null && n.marketTime <= cursor && (n.notedAtCursor ?? n.marketTime) <= cursor);
  const reasons = Array.from(new Set(skips.flatMap(n => n.reasons)));
  const term = normalize(query);
  const cases = skips.filter(n => (!reason || n.reasons.includes(reason))
    && normalize([n.text, ...n.reasons].join(' ')).includes(term))
    .sort((a,b) => b.marketTime - a.marketTime || b.recordedAt - a.recordedAt)
    .map(note => {
      const reach = visibleReach(note, cursor, pending[note.id]);
      const risk = (note.price - Number(note.stopLoss)) * (note.side === 'buy' ? 1 : -1);
      const valid = Number.isFinite(note.stopLoss) && Number.isFinite(note.price) && Number.isFinite(risk) && risk > 0;
      // Starší záznamy mají jen zaokrouhlené R. Na hranici cíle z nich zásah nelze určit.
      const distance = reach?.favorablePoints;
      const exact = Number.isFinite(distance) && valid ? distance! / risk : undefined;
      const r = exact ?? reach?.mfeR;
      const settled = valid && !note.late && !note.replayed && reach?.complete && r != null && Number.isFinite(r);
      const status = note.late ? 'Zpětný zápis' : note.replayed ? 'Opakování mimo statistiku' : !valid ? 'Chybí platný SL' : !settled ? 'Čeká na data' : 'Uzavřeno';
      return { note, status, r: valid ? r : undefined, reached(target: number) {
        if (!settled || r == null) return null;
        if (r > target || (exact !== undefined && r === target)) return true;
        if (r === target || reach?.ambiguous !== false) return null;
        return false;
      }};
    });
  const targets = [1,2,3].map(target => {
    const results = cases.map(item => item.reached(target));
    return { target, hits: results.filter(value => value === true).length,
      known: results.filter(value => value !== null).length };
  });
  return { cases, reasons, targets };
}
