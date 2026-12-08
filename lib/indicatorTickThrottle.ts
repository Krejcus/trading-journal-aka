/**
 * Škrcení živého přepočtu knihovních indikátorů (SMA, EMA, RSI, MACD,
 * Bollinger…) v grafu.
 *
 * CandleKit při každé živé svíčce (až 60× za sekundu a panel) přepočítá každý
 * zapnutý indikátor nad VŠEMI bary grafu, jen aby posunul poslední bod čáry.
 * Při 12 000 barech to je u MACD nebo Bollingera ~3 ms na indikátor a panel —
 * s pár indikátory na čtyřech panelech víc, než je celý snímek (16 ms).
 *
 * Tady se poslední bod přepočítá nejvýš jednou za `intervalMs` (a vždy hned,
 * když začne nová svíčka); poslední stav se po intervalu vždy dopočítá, takže
 * hodnoty jsou stejné jako dřív — jen konec čáry se posune až 10× za sekundu
 * místo v každém snímku. Plný přepočet při nových datech (`onData`) beze změny.
 * Jen zobrazení: indikátory knihovny nic nerozhodují ani neukládají.
 */
export const INDICATOR_TICK_INTERVAL_MS = 100;

interface TickController {
  onBar?: (...args: unknown[]) => void;
  onData?: (...args: unknown[]) => void;
  destroy?: (...args: unknown[]) => void;
  managed?: { size: number };
}

const throttled = new WeakSet<object>();

export function throttleIndicatorTicks<T extends object>(
  controller: T,
  intervalMs = INDICATOR_TICK_INTERVAL_MS,
  now: () => number = () => Date.now(),
): T {
  const target = controller as T & TickController;
  if (throttled.has(target) || typeof target.onBar !== 'function') return controller;
  throttled.add(target);
  const originalBar = target.onBar.bind(target);
  const originalData = target.onData?.bind(target);
  const originalDestroy = target.destroy?.bind(target);
  let lastRunAt = Number.NEGATIVE_INFINITY;
  let lastBarTs: unknown = undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const run = (args: unknown[]) => {
    cancel();
    lastRunAt = now();
    originalBar(...args);
  };
  target.onBar = (...args: unknown[]) => {
    // Bez zapnutých indikátorů CandleKit stejně nic nedělá.
    if (target.managed && target.managed.size === 0) { originalBar(...args); return; }
    const bar = args[0] as { ts?: unknown } | undefined;
    const ts = bar?.ts;
    // Nová svíčka hned: čára se nesmí na začátku baru opožďovat.
    if (ts !== lastBarTs || now() - lastRunAt >= intervalMs) {
      lastBarTs = ts;
      run(args);
      return;
    }
    if (timer !== null) return;
    // Doběh: po intervalu se vždy spočítá poslední stav (čte aktuální bary).
    timer = setTimeout(() => { timer = null; run(args); }, Math.max(0, lastRunAt + intervalMs - now()));
  };
  if (originalData) {
    target.onData = (...args: unknown[]) => {
      cancel();
      lastBarTs = undefined;
      originalData(...args);
    };
  }
  if (originalDestroy) {
    target.destroy = (...args: unknown[]) => {
      cancel();
      originalDestroy(...args);
    };
  }
  return controller;
}
