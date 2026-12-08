import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IndicatorController, createBuiltinRegistry } from '@getcandlekit/charts';
import { throttleIndicatorTicks } from '../lib/indicatorTickThrottle';

const fakeController = () => {
  const calls: string[] = [];
  return {
    managed: new Map([['EMA', {}]]),
    onBar: vi.fn((bar: { ts: number }) => { calls.push(`bar:${bar.ts}`); }),
    onData: vi.fn(() => { calls.push('data'); }),
    destroy: vi.fn(),
    calls,
  };
};

describe('škrcení živého přepočtu indikátorů', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
  afterEach(() => { vi.useRealTimers(); });

  it('tiky jednoho baru: nejvýš 1× za 100 ms, poslední stav se vždy dopočítá', () => {
    const controller = fakeController();
    const original = controller.onBar;
    throttleIndicatorTicks(controller);
    for (let frame = 0; frame < 30; frame += 1) {
      controller.onBar({ ts: 60_000 });
      vi.advanceTimersByTime(16);
    }
    // 480 ms tiků → první hned + zhruba každých 100 ms.
    expect(original.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(original.mock.calls.length).toBeLessThanOrEqual(6);
    const before = original.mock.calls.length;
    vi.advanceTimersByTime(200);
    // Doběh po posledním tiku.
    expect(original.mock.calls.length).toBe(before + 1);
    vi.advanceTimersByTime(1_000);
    expect(original.mock.calls.length).toBe(before + 1);
  });

  it('nová svíčka se přepočítá hned', () => {
    const controller = fakeController();
    const original = controller.onBar;
    throttleIndicatorTicks(controller);
    controller.onBar({ ts: 60_000 });
    vi.advanceTimersByTime(10);
    controller.onBar({ ts: 120_000 });
    expect(original).toHaveBeenCalledTimes(2);
  });

  it('nová data zruší čekající doběh a přepočítají vše; zničení graf uklidí', () => {
    const controller = fakeController();
    const original = controller.onBar;
    throttleIndicatorTicks(controller);
    controller.onBar({ ts: 60_000 });
    controller.onBar({ ts: 60_000 });
    controller.onData();
    vi.advanceTimersByTime(500);
    expect(original).toHaveBeenCalledTimes(1);
    controller.onBar({ ts: 60_000 });
    controller.onBar({ ts: 60_000 });
    controller.destroy();
    vi.advanceTimersByTime(500);
    expect(original).toHaveBeenCalledTimes(2);
  });

  it('bez zapnutých indikátorů se nic neškrtí ani neplánuje; dvojí obalení nic nezmění', () => {
    const controller = { ...fakeController(), managed: new Map() };
    const original = controller.onBar;
    throttleIndicatorTicks(controller);
    throttleIndicatorTicks(controller);
    controller.onBar({ ts: 60_000 });
    controller.onBar({ ts: 60_000 });
    expect(original).toHaveBeenCalledTimes(2);
  });

  it('skutečný IndicatorController z CandleKitu jde obalit', () => {
    const controller = throttleIndicatorTicks(new IndicatorController(createBuiltinRegistry()));
    expect(() => (controller.onBar as unknown as (...args: unknown[]) => void)?.({ ts: 0, open: 1, high: 1, low: 1, close: 1 } as never, [] as never)).not.toThrow();
  });
});
