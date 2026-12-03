import { describe, expect, it } from 'vitest';
import { EXACT_CROSSHAIR_SYNC_EVENT, type ExactCrosshairSyncDetail } from '../services/chartCrosshairPrecision';
import {
  exitTouchCrosshair,
  installTouchCancelRepair,
  readCrosshairPrice,
  tapEndsTouchCrosshair,
} from '../services/chartTouchCrosshair';

type Seen = { type: string; touches: number; changed: number[] };

/** Plátno grafu: zapisuje dotykové události tak, jak je čte knihovna. */
const fakeCanvas = () => {
  const target = new EventTarget();
  const seen: Seen[] = [];
  const record = (event: Event) => {
    const touch = event as Event & { touches: unknown[]; changedTouches: Array<{ identifier: number }> };
    seen.push({ type: event.type, touches: touch.touches.length, changed: touch.changedTouches.map(item => item.identifier) });
  };
  target.addEventListener('touchstart', record);
  target.addEventListener('touchend', record);
  return Object.assign(target, { seen, getBoundingClientRect: () => ({ left: 10, top: 20, width: 300, height: 400 }) });
};

describe('chartTouchCrosshair', () => {
  it('ukončení kříže pošle klepnutí jen hornímu plátnu, smaže kříž a schová vlastní vrstvu i štítky', () => {
    const baseCanvas = fakeCanvas();
    const topCanvas = fakeCanvas();
    let cleared = 0;
    const syncDetails: ExactCrosshairSyncDetail[] = [];
    const overlayEls = [{ style: { opacity: '1' } }, { style: { opacity: '1' } }];
    const parentElement = { querySelectorAll: () => overlayEls };
    const chartElement = Object.assign(new EventTarget(), {
      querySelector: () => ({ querySelectorAll: () => [baseCanvas, topCanvas] }),
      parentElement,
    }) as unknown as HTMLElement;
    chartElement.addEventListener(EXACT_CROSSHAIR_SYNC_EVENT, event => {
      syncDetails.push((event as CustomEvent<ExactCrosshairSyncDetail>).detail);
    });
    exitTouchCrosshair({ chartElement: () => chartElement, clearCrosshairPosition: () => { cleared += 1; } });
    expect(baseCanvas.seen).toEqual([]);
    expect(topCanvas.seen.map(item => item.type)).toEqual(['touchstart', 'touchend']);
    // Stejný prst začal i skončil; po konci už žádný dotyk nezbývá.
    expect(topCanvas.seen[0].changed).toEqual(topCanvas.seen[1].changed);
    expect(topCanvas.seen[0].touches).toBe(1);
    expect(topCanvas.seen[1].touches).toBe(0);
    expect(cleared).toBe(1);
    expect(syncDetails).toEqual([{ time: null, price: undefined }]);
    expect(overlayEls.map(el => el.style.opacity)).toEqual(['0', '0']);
  });

  it('graf, který se právě přestavuje, ukončení kříže neshodí', () => {
    expect(() => exitTouchCrosshair({
      chartElement: () => { throw new Error('disposed'); },
      clearCrosshairPosition: () => { throw new Error('disposed'); },
    })).not.toThrow();
  });

  it('přerušený dotyk se knihovně dořekne jako ukončený (jinak zahodí další klepnutí)', () => {
    const canvas = fakeCanvas();
    const remove = installTouchCancelRepair(canvas as unknown as HTMLElement);
    const cancel = new Event('touchcancel');
    Object.defineProperty(cancel, 'touches', { value: [] });
    Object.defineProperty(cancel, 'changedTouches', { value: [{ identifier: 4 }] });
    canvas.dispatchEvent(cancel);
    expect(canvas.seen).toEqual([{ type: 'touchend', touches: 0, changed: [4] }]);
    remove();
    canvas.dispatchEvent(cancel);
    expect(canvas.seen).toHaveLength(1);
  });

  it('kříž ukončí klepnutí mimo graf i na cenovou/časovou osu, ne klepnutí do plochy svíček ani na plus u kříže', () => {
    const insidePane = { closest: () => null };
    const priceAxis = { closest: () => null };
    const timeAxis = { closest: () => null };
    const plus = { closest: (selector: string) => (selector === '[data-crosshair-keep]' ? {} : null) };
    const toolbar = { closest: () => null };
    const paneCell = { contains: (node: unknown) => node === insidePane };
    const chartElement = {
      querySelector: () => paneCell,
      contains: (node: unknown) => node === insidePane || node === priceAxis || node === timeAxis,
    } as unknown as HTMLElement;
    expect(tapEndsTouchCrosshair(insidePane as unknown as EventTarget, chartElement)).toBe(false);
    expect(tapEndsTouchCrosshair(priceAxis as unknown as EventTarget, chartElement)).toBe(true);
    expect(tapEndsTouchCrosshair(timeAxis as unknown as EventTarget, chartElement)).toBe(true);
    expect(tapEndsTouchCrosshair(plus as unknown as EventTarget, chartElement)).toBe(false);
    expect(tapEndsTouchCrosshair(toolbar as unknown as EventTarget, chartElement)).toBe(true);
    expect(tapEndsTouchCrosshair(null, chartElement)).toBe(false);
  });

  it('přesná cena kříže se čte z grafu; bez kříže žádná není', () => {
    expect(readCrosshairPrice({ dataset: { atCrosshairPrice: '24993.75' } } as unknown as HTMLElement)).toBe(24993.75);
    expect(readCrosshairPrice({ dataset: {} } as unknown as HTMLElement)).toBeNull();
    expect(readCrosshairPrice({ dataset: { atCrosshairPrice: 'x' } } as unknown as HTMLElement)).toBeNull();
  });
});

describe('myší dozvuk klepnutí prstem', () => {
  it('krátce po dotyku se myší události ke grafu nepustí, později a po skutečné myši ano', async () => {
    const { installCompatMouseGuard, COMPAT_MOUSE_WINDOW_MS } = await import('../services/chartTouchCrosshair');
    const chart = new EventTarget();
    const doc = new EventTarget();
    let clock = 1_000_000;
    const remove = installCompatMouseGuard(chart as never, doc as never, () => clock);
    const seen: string[] = [];
    chart.addEventListener('mousemove', () => seen.push('move'));
    chart.addEventListener('mouseleave', () => seen.push('leave'));
    const pointer = (type: string, pointerType: string) => Object.assign(new Event(type), { pointerType });

    chart.dispatchEvent(new Event('mousemove'));
    expect(seen).toEqual(['move']);

    doc.dispatchEvent(pointer('pointerdown', 'mouse'));
    chart.dispatchEvent(new Event('mousemove'));
    expect(seen).toEqual(['move', 'move']);

    doc.dispatchEvent(pointer('pointerup', 'touch'));
    clock += 300;
    chart.dispatchEvent(new Event('mousemove'));
    chart.dispatchEvent(new Event('mouseleave'));
    expect(seen).toEqual(['move', 'move', 'leave']);

    clock += COMPAT_MOUSE_WINDOW_MS + 1;
    chart.dispatchEvent(new Event('mousemove'));
    expect(seen).toEqual(['move', 'move', 'leave', 'move']);

    doc.dispatchEvent(new Event('touchend'));
    remove();
    chart.dispatchEvent(new Event('mousemove'));
    expect(seen.at(-1)).toBe('move');
    expect(seen).toHaveLength(5);
  });
});
