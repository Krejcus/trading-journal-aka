import { describe, expect, it } from 'vitest';
import { RithmicCandleBuilder } from '../services/rithmic/rithmicCandleBuilder';
import type { RithmicTick } from '../services/rithmic/rithmicClient';

const T0 = Date.UTC(2026, 10, 16, 14, 30, 0);

function trade(offsetMs: number, price: number, size = 1, extra: Partial<RithmicTick> = {}): RithmicTick {
  return {
    kind: 'trade', symbol: 'MNQZ6', exchange: 'CME', isSnapshot: false, tradePrice: price, tradeSize: size,
    bidPrice: null, askPrice: null, gatewayAt: T0 + offsetMs, exchangeAt: T0 + offsetMs, receivedAt: T0 + offsetMs + 120, ...extra,
  };
}

describe('RithmicCandleBuilder', () => {
  it('skládá minutovou svíčku z obchodů a uzavře ji na přelomu minuty', () => {
    const b = new RithmicCandleBuilder();
    b.onTick(trade(1_000, 25000, 2));
    b.onTick(trade(20_000, 25010, 1));
    b.onTick(trade(40_000, 24990, 3));
    b.onTick(trade(59_999, 25005, 1));
    expect(b.current('MNQZ6', T0 + 59_999)).toEqual({ time: T0 / 1000, open: 25000, high: 25010, low: 24990, close: 25005, volume: 7 });
    b.onTick(trade(60_000, 25006, 4));
    expect(b.finished('MNQZ6')).toHaveLength(1);
    expect(b.current('MNQZ6', T0 + 61_000)).toEqual({ time: T0 / 1000 + 60, open: 25006, high: 25006, low: 25006, close: 25006, volume: 4 });
  });

  it('čas minuty bere z burzy, ne z příjmu', () => {
    const b = new RithmicCandleBuilder();
    // obchod z 14:30:59.9 doručený až ve 14:31:00.1 patří do minuty 14:30
    b.onTick(trade(59_900, 25000, 1, { receivedAt: T0 + 60_100 }));
    expect(b.current('MNQZ6', T0 + 59_950)?.time).toBe(T0 / 1000);
    expect(b.current('MNQZ6', T0 + 60_100)).toBeNull();
  });

  it('snímek nastaví jen poslední cenu, do svíčky ani objemu se nepočítá', () => {
    const b = new RithmicCandleBuilder();
    expect(b.onTick(trade(-30_000, 24950, 9, { isSnapshot: true }))).toBe(true);
    expect(b.current('MNQZ6', T0)).toBeNull();
    expect(b.lastPrice('MNQZ6', T0, 60_000)).toBe(24950);
    b.onTick(trade(1_000, 25000, 1));
    expect(b.current('MNQZ6', T0 + 1_000)?.volume).toBe(1);
  });

  it('starou cenu nevydává jako čerstvou a stojící svíčku nevrací', () => {
    const b = new RithmicCandleBuilder();
    b.onTick(trade(1_000, 25000));
    expect(b.lastPrice('MNQZ6', T0 + 4_000, 5_000)).toBe(25000);
    expect(b.lastPrice('MNQZ6', T0 + 7_000, 5_000)).toBeNull();
    expect(b.current('MNQZ6', T0 + 125_000)).toBeNull();
  });

  it('každá strana kotace má vlastní stáří i při stejné ceně', () => {
    const b = new RithmicCandleBuilder();
    b.onTick({ ...trade(0, 0), kind: 'bbo', bidPrice: 100, askPrice: 101 });
    b.onTick({ ...trade(4_000, 0), kind: 'bbo', bidPrice: 100 });
    expect(b.quote('MNQZ6', T0 + 5_000, 2_000)).toEqual({ bid: 100, ask: null });
    b.onTick({ ...trade(5_000, 0), kind: 'bbo', askPrice: 99 });
    expect(b.quote('MNQZ6', T0 + 5_000, 2_000)).toBeNull();
  });

  it('opožděný obchod ze starší minuty svíčku nepřepíše', () => {
    const b = new RithmicCandleBuilder();
    b.onTick(trade(61_000, 25010));
    expect(b.onTick(trade(30_000, 24000))).toBe(false);
    expect(b.current('MNQZ6', T0 + 61_500)).toMatchObject({ low: 25010 });
    expect(b.lastPrice('MNQZ6', T0 + 61_500, 5_000)).toBe(25010);
    expect(b.finished('MNQZ6')).toEqual([]);
  });

  it('ignoruje neplatnou cenu, drží kotaci a symboly odděleně; reset vše zahodí', () => {
    const b = new RithmicCandleBuilder({ keepFinished: 2 });
    expect(b.onTick(trade(0, 0))).toBe(false);
    expect(b.onTick(trade(0, Number.NaN))).toBe(false);
    b.onTick({ ...trade(500, 0), kind: 'bbo', tradePrice: null, bidPrice: 24999.75, askPrice: 25000 });
    expect(b.quote('MNQZ6', T0 + 700, 2_000)).toEqual({ bid: 24999.75, ask: 25000 });
    expect(b.quote('MNQZ6', T0 + 10_000, 2_000)).toBeNull();
    b.onTick(trade(0, 7000, 1, { symbol: 'ESZ6' }));
    expect(b.current('MNQZ6', T0)).toBeNull();
    for (let m = 0; m < 5; m += 1) b.onTick(trade(m * 60_000, 25000 + m));
    expect(b.finished('MNQZ6').map((c) => c.open)).toEqual([25002, 25003]);
    b.reset();
    expect(b.lastPrice('ESZ6', T0, 60_000)).toBeNull();
  });
});

it('uses a newer valid two-sided quote for orders and retains the last trade on the candle', () => {
  const b = new RithmicCandleBuilder();
  b.onTick(trade(1000, 100));
  b.onTick({ ...trade(2000, 0), kind: 'bbo', bidPrice: 104, askPrice: 106 });
  expect(b.marketPrice('MNQZ6', T0 + 2500, 2000)).toBe(105);
  expect(b.current('MNQZ6', T0 + 2500)?.close).toBe(100);
  b.onTick(trade(3000, 104));
  expect(b.marketPrice('MNQZ6', T0 + 3500, 2000)).toBe(104);
  expect(b.marketPrice('MNQZ6', T0 + 6000, 2000)).toBeNull();
});

it('blokuje cenu při velkém zpoždění proudu (receivedAt − exchangeAt > maxLagMs) a po srovnání ji vrátí', () => {
  const b = new RithmicCandleBuilder();
  // Tichý trh s nízkým zpožděním: cena je v limitu stáří platná.
  b.onTick(trade(1_000, 25000, 1, { receivedAt: T0 + 1_050 }));
  expect(b.streamLagMs('MNQZ6')).toBe(50);
  expect(b.lastPrice('MNQZ6', T0 + 10_000, 15_000, 5_000)).toBe(25000);
  expect(b.marketPrice('MNQZ6', T0 + 10_000, 15_000, 5_000)).toBe(25000);
  // Ucpané spojení při open: zpráva z burzy dorazila o 8 s pozdě → cena nesmí projít do kontrol příkazů.
  b.onTick(trade(2_000, 25010, 1, { receivedAt: T0 + 10_000 }));
  expect(b.streamLagMs('MNQZ6')).toBe(8_000);
  expect(b.lastPrice('MNQZ6', T0 + 10_100, 15_000, 5_000)).toBeNull();
  expect(b.marketPrice('MNQZ6', T0 + 10_100, 15_000, 5_000)).toBeNull();
  // Jakmile dorazí čerstvý obchod bez lagu, cena se zase vrátí.
  b.onTick(trade(11_000, 25012, 1, { receivedAt: T0 + 11_040 }));
  expect(b.streamLagMs('MNQZ6')).toBe(40);
  expect(b.marketPrice('MNQZ6', T0 + 11_100, 15_000, 5_000)).toBe(25012);
});

describe('pojistka zpoždění proudu — hrany (oponentura 2. 12. 2026)', () => {
  it('obchod bez času burzy i brány = zpoždění neznámé → kontroly příkazů cenu nedostanou, graf ano', () => {
    const b = new RithmicCandleBuilder();
    b.onTick(trade(1_000, 25000, 1, { exchangeAt: null, gatewayAt: null, receivedAt: T0 + 1_000 }));
    expect(b.streamLagMs('MNQZ6')).toBe(Number.POSITIVE_INFINITY);
    expect(b.lastPrice('MNQZ6', T0 + 1_100, 30_000)).toBe(25000);
    expect(b.lastPrice('MNQZ6', T0 + 1_100, 30_000, 5_000)).toBeNull();
    expect(b.marketPrice('MNQZ6', T0 + 1_100, 30_000, 5_000)).toBeNull();
  });

  it('čerstvá kotace nepřebije zpožděný obchod: pojistka platí pro celou cenu pro příkazy', () => {
    const b = new RithmicCandleBuilder();
    b.onTick(trade(1_000, 25000, 1, { receivedAt: T0 + 9_000 }));
    b.onTick({ ...trade(8_900, 0), kind: 'bbo', bidPrice: 25001, askPrice: 25002, receivedAt: T0 + 8_950 });
    expect(b.marketPrice('MNQZ6', T0 + 9_100, 30_000, 5_000)).toBeNull();
    expect(b.marketPrice('MNQZ6', T0 + 9_100, 30_000)).toBe(25001.5);
  });

  it('stáří se měří časem burzy: hranice přesně na limitu projde, o 1 ms víc ne', () => {
    const b = new RithmicCandleBuilder();
    b.onTick(trade(1_000, 25000, 1, { receivedAt: T0 + 1_050 }));
    expect(b.lastPrice('MNQZ6', T0 + 16_000, 15_000, 5_000)).toBe(25000);
    expect(b.lastPrice('MNQZ6', T0 + 16_001, 15_000, 5_000)).toBeNull();
  });

  it('cena jen ze snímku (před prvním živým obchodem) má zpoždění nezměřené a řídí se jen stářím', () => {
    const b = new RithmicCandleBuilder();
    b.onTick(trade(1_000, 25000, 1, { isSnapshot: true, receivedAt: T0 + 1_200 }));
    expect(b.streamLagMs('MNQZ6')).toBeNull();
    expect(b.lastPrice('MNQZ6', T0 + 2_000, 5_000, 5_000)).toBe(25000);
    expect(b.lastPrice('MNQZ6', T0 + 7_000, 5_000, 5_000)).toBeNull();
  });
});

it('orders the open and close by source timestamp, with arrival order for ties', () => {
  const b = new RithmicCandleBuilder();
  for (const [t,p] of [[100,27000],[300,27001],[200,26999],[50,26998],[300,27002]]) {
    b.onTick(trade(t,p,1,{receivedAt:T0+500}));
  }
  expect(b.current('MNQZ6',T0+500)).toMatchObject({open:26998,close:27002,high:27002,low:26998,volume:5});
  expect(b.lastPrice('MNQZ6',T0+500,1000)).toBe(27002);
});
