// SL posunutý za trh → zavřít pozici (11. 12. 2026): kdy se posun bere jako „ven teď“.
import { describe, expect, it } from 'vitest';
import { STOP_THROUGH_CLOSE_TICKS, stopMoveExitReason, type Reply } from '../hooks/useRithmicLocalTrading';

const base = { lastPrice: 100, tickSize: 0.25 };
const refused = (error: string, extra: Partial<Reply> = {}): Reply => ({ ok: false, sent: false, error, ...extra });

describe('stopMoveExitReason', () => {
  it('long: SL na trhu nebo těsně nad ním, služba odmítla stranu trhu → zavřít', () => {
    expect(stopMoveExitReason(refused('nová cena ochrany je na špatné straně trhu — spustila by se hned'), { ...base, newPrice: 100.5, net: 5 })).not.toBeNull();
    expect(stopMoveExitReason(refused('ochrana je příliš blízko trhu'), { ...base, newPrice: 100, net: 5 })).not.toBeNull();
  });
  it('short: SL pod trhem → zavřít; broker NOT_MODIFIED (brokerRejected) taky', () => {
    expect(stopMoveExitReason(refused('noha 1: broker posun odmítl (buy order stop price must be above trade price)', { brokerRejected: true }), { ...base, newPrice: 99.75, net: -11 })).not.toBeNull();
  });
  it('dál než povolený počet ticků za trhem = spíš omyl tahu → jen chyba', () => {
    const far = 100 + (STOP_THROUGH_CLOSE_TICKS + 1) * 0.25;
    expect(stopMoveExitReason(refused('nová cena ochrany je na špatné straně trhu'), { ...base, newPrice: far, net: 5 })).toBeNull();
  });
  it('jiné odmítnutí, nejistý výsledek, bez ceny nebo bez pozice → nic', () => {
    expect(stopMoveExitReason(refused('jiný posun SL/TP právě běží'), { ...base, newPrice: 100.5, net: 5 })).toBeNull();
    expect(stopMoveExitReason({ ok: false, sent: 'unknown', error: 'nová cena ochrany je na špatné straně trhu' }, { ...base, newPrice: 100.5, net: 5 })).toBeNull();
    expect(stopMoveExitReason(refused('nová cena ochrany je na špatné straně trhu'), { ...base, lastPrice: null, newPrice: 100.5, net: 5 })).toBeNull();
    expect(stopMoveExitReason(refused('nová cena ochrany je na špatné straně trhu'), { ...base, newPrice: 100.5, net: 0 })).toBeNull();
    // Long se SL pod trhem: s průchodem trhem to nesouvisí.
    expect(stopMoveExitReason(refused('nová cena ochrany je na špatné straně trhu'), { ...base, newPrice: 99, net: 5 })).toBeNull();
  });
  it('povolení SL (tah od trhu), při kterém se noha náhodou spustila, pozici nezavře', () => {
    expect(stopMoveExitReason({ ok: true, result: { moved: [], triggered: ['a'], notMoved: ['b'] } }, { ...base, newPrice: 96, net: 2 })).toBeNull();
  });
  it('část noh se při posunu vyplnila a zbytek zůstal → zavřít zbytek; vše posunuté nebo vše vyplněné → nic', () => {
    expect(stopMoveExitReason({ ok: true, result: { moved: [], triggered: ['a'], notMoved: ['b'] } }, { ...base, newPrice: 100, net: 2 })).not.toBeNull();
    expect(stopMoveExitReason({ ok: true, result: { moved: ['a', 'b'], unchanged: 0 } }, { ...base, newPrice: 100, net: 2 })).toBeNull();
    expect(stopMoveExitReason({ ok: true, result: { moved: [], triggered: ['a', 'b'], notMoved: [] } }, { ...base, newPrice: 100, net: 2 })).toBeNull();
  });
});
