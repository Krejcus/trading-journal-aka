import { currentClues, marketEvidence, type Evidence } from './replayEvidence';
import type { MentorBar } from './replayMentor';
import type { Principle } from './replayStrategy';

const titles: Partial<Record<Principle, string>> = {
  bias5: '5m struktura',
  bias15: '15m struktura',
  bias1h: '1h struktura',
  dev1: 'reakce u 1σ',
  dev2: 'reakce u 2σ',
  sweep: 'výběr fraktálu',
  choch: 'CHoCH',
  bos: 'BOS',
  fvg: 'dotyk FVG',
  fvg5: 'dotyk 5m FVG',
};
const triggers = new Set<Principle>(['sweep', 'choch', 'bos', 'fvg', 'fvg5', 'dev1', 'dev2']);
export type CoachNudge = { time: number; facts: string; question: string; fingerprint: string };
export function compareMethod(market: Evidence, method: Principle[], side: 'buy' | 'sell') {
  const seen = currentClues(market, side);
  const matched = method.filter(
    (k) => titles[k] && seen.has(k) && !(k === 'fvg' && method.includes('fvg5') && seen.has('fvg5')),
  );
  // A missing event can mean missing data. Never present silence as a violation.
  const unverified = method.filter((k) => titles[k] && !seen.has(k));
  return { matched, unverified };
}
export function localNudge(
  market: Evidence,
  method: Principle[],
  previous?: CoachNudge,
): CoachNudge | undefined {
  const time = market.through;
  if (previous && (previous.time >= time || time - previous.time < 600)) return;
  const possibilities = (['buy', 'sell'] as const)
    .map((side) => ({ side, ...compareMethod(market, method, side) }))
    .filter((x) => x.matched.length >= 2 && x.matched.some((k) => triggers.has(k)))
    .sort((a, b) => b.matched.length - a.matched.length);
  const best = possibilities[0];
  if (!best || best.matched.length === possibilities[1]?.matched.length) return;
  const fingerprint = best.side + '|' + best.matched.join('|');
  if (previous?.fingerprint === fingerprint && time - previous.time < 1800) return;
  const facts =
    (best.side === 'buy' ? 'Long' : 'Short') + ' · ' + best.matched.map((k) => titles[k]).join(' + ');
  const question = best.unverified.includes('choch')
    ? 'Co by pro tebe potvrdilo změnu struktury?'
    : best.unverified.includes('fvg') || best.unverified.includes('fvg5')
      ? 'Čekáš ještě na návrat do FVG?'
      : best.unverified.includes('bias5')
        ? 'Jak do toho zapadá směr na 5m?'
        : 'Co rozhodne, jestli situaci vezmeš, nebo vynecháš?';
  return { time, facts, question, fingerprint };
}
export function watchMinute(
  bars: readonly MentorBar[],
  time: number,
  method: Principle[],
  previous?: CoachNudge,
) {
  if (method.length < 2 || !method.some((k) => triggers.has(k)) || (previous && time - previous.time < 600))
    return;
  const market = marketEvidence(bars, time);
  return market ? localNudge(market, method, previous) : undefined;
}
