import { askChatGPT, mentorStatus, MentorFailure } from './replayCloud';
import { inkGroups, inkTape, type InkDecision } from './replayAstraInk';
import { parseSelection, selectionInput, selectionPrompt } from './replayInkSession';
import { noInk, resolveMark } from './replayInkMemory';

// No access to journal, browser drawings or replay history. The same candidate
// generator, model route, parser and geometry resolver as the interactive desk.
export function drawingTestCase() {
  const start = Date.UTC(2026, 11, 15, 23) / 1000;
  const bars = [
    [115, 119],
    [111, 114],
    [106, 108],
    [104, 108],
    [110, 120],
    [105, 110],
    [101, 103],
    [102, 105],
    [101, 109],
    [98, 103],
    [95, 96],
    [95, 99],
  ].map(([low, high], i) => ({
    time: start + i * 60,
    low,
    high,
    open:
      (low + high) / 2 +
      ([3, 4, 7, 8, 11].includes(i) ? -1 : 1) * Math.max(0.25, Math.round((high - low) * 1.4) / 4),
    close: (low + high) / 2,
    volume: 100 + i,
  }));
  const d: InkDecision = {
    source: 'check',
    run: 'check',
    time: bars.at(-1)!.time,
    symbol: 'MNQ',
    side: 'sell',
    price: 98,
    stop: 119,
    target: 91,
    reason: 'Po průrazu swingu jsem čekal na poslední medvědí FVG. Zajímá mě zóna, dotyk nebyl nutný.',
  };
  const groups = inkGroups(inkTape(bars, d.time), d, 'setup');
  return { d, groups, bars };
}
export async function verifyAstraDrawings(owner: string, signal: AbortSignal) {
  const status = await mentorStatus(owner, signal);
  if (!status.plan || !status.configured || !status.astra)
    throw new MentorFailure('Připoj ChatGPT s dostupným modelem Astra.');
  const { d, groups, bars } = drawingTestCase();
  const input = selectionInput(d, groups, bars, {});
  if (!input) throw new MentorFailure('Chybí podklady zkoušky.');
  const raw = await askChatGPT(owner, selectionPrompt, input, signal, () => {});
  const ids = parseSelection(raw, groups);
  if (!ids || !Object.keys(ids).length)
    throw new MentorFailure('ChatGPT nevybral ověřitelné body. Test kreslení není potvrzený.');
  const marks = groups.map((group) => resolveMark(group, noInk, d, d.time, ids[group.kind]));
  if (marks.some((m, i) => m.mark?.id !== ids[groups[i].kind]))
    throw new MentorFailure('Značka neodpovídá volbě modelu.');
  return { model: status.model, marks, bars, d, groups };
}
