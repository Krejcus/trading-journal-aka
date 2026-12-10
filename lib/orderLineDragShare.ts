/**
 * Tažení čáry příkazu (SL/TP/vstup) živě do ostatních grafů téže stránky (Filip 10. 12. 2026: posun SL/TP
 * se ukazoval jen v grafu pod myší, druhý graf se pohnul až po puštění a potvrzení).
 *
 * Jen zobrazení: příjemce kreslí čáru na sdílené ceně, ale nic neodesílá. Příkaz posílá výhradně graf,
 * ve kterém tah proběhl (jeho `onChange` / `onAddBracket`), jednou při puštění — jako dřív (INV-UI-*).
 */
import type { BacktestChartOrderLineKind } from '../services/backtestOrderLines';

export type OrderLineDragShareEvent =
  | {
    type: 'drag';
    source: string;
    /** Tažená čára; u tahu nového SL/TP z čipu je to čára vstupu (kotva). */
    lineId: string;
    price: number;
    /** Tah nového SL/TP z čipu vstupu. */
    bracketKind?: Exclude<BacktestChartOrderLineKind, 'entry'>;
  }
  | {
    type: 'end';
    source: string;
    lineId: string;
    /** Puštěný posun čekající na potvrzení — příjemce drží čáru na nové ceně stejně jako zdroj. */
    held?: { price: number; from: number; until: number };
    /** Puštěný nový SL/TP z čipu: ghost drží místo do příchodu skutečné nohy, jako ve zdroji. */
    landing?: { kind: Exclude<BacktestChartOrderLineKind, 'entry'>; price: number; label: string; color: string; until: number };
  };

type Listener = (event: OrderLineDragShareEvent) => void;

const listeners = new Set<Listener>();

export function publishOrderLineDrag(event: OrderLineDragShareEvent): void {
  listeners.forEach(listener => {
    try { listener(event); } catch { /* chyba jednoho grafu nesmí zastavit ostatní ani zdroj tahu */ }
  });
}

/** Odběr tahů z ostatních grafů; vlastní události (`source`) si příjemce filtruje sám. */
export function subscribeOrderLineDrag(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

let sourceSeq = 0;
export function nextOrderLineDragSource(): string {
  sourceSeq += 1;
  return `order-lines-${sourceSeq}`;
}
