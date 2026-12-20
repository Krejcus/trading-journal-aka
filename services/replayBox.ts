import type { BacktestSkipNote } from './backtestSessionNotes';
import type { MentorBar } from './replayMentor';
import type { PositionDrawing } from './chartPositionDrawing';

export type BoxDraft = {
  boxId: string;
  price: number;
  side: 'buy' | 'sell';
  stopLoss: number;
  takeProfit: number;
  start: number;
};
export function boxDraft(box: PositionDrawing): BoxDraft | undefined {
  const [entry, target, stop] = box.points;
  if (!stop || box.style.executionState) return;
  const side = box.tool === 'LongPosition' ? 'buy' : 'sell';
  const snap = (n: number) => Math.round(n * 4) / 4;
  const draft = {
    boxId: box.id,
    price: snap(entry.price),
    side,
    stopLoss: snap(stop.price),
    takeProfit: snap(target.price),
    start: entry.time,
  } as BoxDraft;
  return validBox(side, draft.price, draft.stopLoss, draft.takeProfit) ? draft : undefined;
}
export function validBox(side: string, entry: number, sl?: number, tp?: number) {
  const sign = side === 'buy' ? 1 : -1;
  return (
    [entry, sl, tp].every((x) => x != null && x > 0 && Number.isSafeInteger(x * 4)) &&
    (entry - sl!) * sign > 0 &&
    (tp! - entry) * sign > 0
  );
}
export const resultNames = {
  waiting: 'Čeká na vstup',
  open: 'Vstup zasažen',
  tp: 'TP',
  sl: 'SL',
  ambiguous: 'Nejasné pořadí',
  gap: 'Mezera v datech',
  invalid: 'Neplatný box',
};
export type BoxResult = { status: keyof typeof resultNames; at?: number; entered?: number; r?: number };
// Evaluate the frozen levels, never the editable drawing or the aggregated chart bar.
export function boxResult(note: BacktestSkipNote, bars: readonly MentorBar[], cursor: number): BoxResult {
  const { price, stopLoss: sl, takeProfit: tp, side, marketTime } = note;
  if (!validBox(side, price, sl, tp)) return { status: 'invalid' };
  if (marketTime > cursor) return { status: 'waiting' };
  const start = note.late && note.boxStart != null ? Math.min(marketTime, note.boxStart) : marketTime;
  let entered: number | undefined;
  let previous = start - 60;
  const long = side === 'buy';
  for (const b of bars) {
    if (b.time < start) continue;
    if (b.time > cursor) break;
    if (b.time !== previous + 60) return { status: 'gap', at: b.time, entered };
    previous = b.time;
    if (b.time === marketTime && !note.late) {
      if (b.close === price) entered = b.time;
      continue;
    }
    if (!entered) {
      if (b.high < price || b.low > price) continue;
      entered = b.time;
    }
    const loss = long ? b.low <= sl! : b.high >= sl!;
    const win = long ? b.high >= tp! : b.low <= tp!;
    if (!loss && !win) continue;
    const hitAtOpen = long
      ? b.open <= sl!
        ? 'sl'
        : b.open >= tp!
          ? 'tp'
          : null
      : b.open >= sl!
        ? 'sl'
        : b.open <= tp!
          ? 'tp'
          : null;
    if (entered === b.time && b.open !== price) {
      // A crossing from the far side is only certain if the close proves it.
      const certain =
        win && !loss
          ? long
            ? b.open < price || b.close >= tp!
            : b.open > price || b.close <= tp!
          : loss && !win
            ? long
              ? b.open > price || b.close <= sl!
              : b.open < price || b.close >= sl!
            : false;
      if (!certain) return { status: 'ambiguous', entered, at: b.time };
    }
    if (win && loss && !hitAtOpen) return { status: 'ambiguous', entered, at: b.time };
    const status = win && loss ? hitAtOpen! : win ? 'tp' : 'sl';
    return { status, entered, at: b.time, r: status === 'tp' ? Math.abs((tp! - price) / (price - sl!)) : -1 };
  }
  if (previous < cursor && start <= cursor) return { status: 'gap', entered };
  return { status: entered ? 'open' : 'waiting', entered };
}
export function boxText(res: BoxResult) {
  return (
    resultNames[res.status] + (res.r != null ? ' · ' + (res.r > 0 ? '+' : '') + res.r.toFixed(2) + ' R' : '')
  );
}
