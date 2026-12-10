import { describe, expect, it } from 'vitest';
import { nextOrderLineDragSource, publishOrderLineDrag, subscribeOrderLineDrag, type OrderLineDragShareEvent } from '../lib/orderLineDragShare';

describe('orderLineDragShare (tah SL/TP živě do ostatních grafů, jen zobrazení)', () => {
  it('doručí tah všem grafům a po odhlášení už ne', () => {
    const seen: OrderLineDragShareEvent[] = [];
    const stop = subscribeOrderLineDrag(event => seen.push(event));
    publishOrderLineDrag({ type: 'drag', source: 'a', lineId: 'sl', price: 101.25 });
    publishOrderLineDrag({ type: 'end', source: 'a', lineId: 'sl', held: { price: 101.25, from: 100, until: 1 } });
    stop();
    publishOrderLineDrag({ type: 'drag', source: 'a', lineId: 'sl', price: 102 });
    expect(seen.map(event => event.type)).toEqual(['drag', 'end']);
  });

  it('chyba jednoho grafu nezastaví ostatní', () => {
    const seen: string[] = [];
    const stopBad = subscribeOrderLineDrag(() => { throw new Error('graf se přepíná'); });
    const stopGood = subscribeOrderLineDrag(event => seen.push(event.lineId));
    expect(() => publishOrderLineDrag({ type: 'drag', source: 'a', lineId: 'tp', price: 1 })).not.toThrow();
    stopBad(); stopGood();
    expect(seen).toEqual(['tp']);
  });

  it('každý graf má vlastní zdroj (svoje tahy si nepřehrává)', () => {
    expect(nextOrderLineDragSource()).not.toBe(nextOrderLineDragSource());
  });
});
