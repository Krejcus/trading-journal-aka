/**
 * Dotykový kříž v grafu (telefon).
 *
 * Lightweight Charts po dlouhém podržení přejde do „režimu sledování“: kříž
 * zůstane i po zvednutí prstu a tah prstem ho posouvá místo grafu. Knihovna
 * režim ukončí jen klepnutím přímo do plochy grafu a nemá pro to veřejné API.
 * Kříž proto zůstával viset, kdykoli další dotyk skončil jinde (lišta, tlačítko,
 * list přes graf) — a taky po přerušeném dotyku (`touchcancel`: systémové gesto,
 * oznámení, list pod prstem): knihovna si přerušený dotyk dál vede jako
 * aktivní, další klepnutí proto zahodí a kříž nezmizí.
 *
 * Knihovna čte z dotykových událostí jen `touches`, `changedTouches` a
 * souřadnice, takže jí stačí obyčejná událost s těmito poli — není potřeba
 * konstruktor `Touch`, který nemusí být všude dostupný.
 */
import { dispatchExactCrosshairSync, hideExactCrosshairOverlays } from './chartCrosshairPrecision';

interface TouchLike {
  identifier: number;
  target: EventTarget | null;
  clientX: number;
  clientY: number;
  pageX: number;
  pageY: number;
  screenX: number;
  screenY: number;
}

interface TouchChart {
  chartElement: () => HTMLElement;
  clearCrosshairPosition: () => void;
}

/** Identifikátor, který skutečný prst nikdy nedostane. */
const SYNTHETIC_TOUCH_ID = -7411;

const dispatchTouch = (target: EventTarget, type: 'touchstart' | 'touchend', touches: TouchLike[], changed: TouchLike[]): void => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', { value: touches });
  Object.defineProperty(event, 'targetTouches', { value: touches });
  Object.defineProperty(event, 'changedTouches', { value: changed });
  target.dispatchEvent(event);
};

const paneCell = (chartElement: HTMLElement): Element | null => (
  typeof chartElement.querySelector === 'function' ? chartElement.querySelector('table tr:first-child td:nth-child(2)') : null
);

/** Plátna plochy grafu (bez cenové a časové osy); dotyky poslouchá to horní. */
const paneCanvases = (chartElement: HTMLElement): HTMLCanvasElement[] => {
  const cell = paneCell(chartElement);
  return cell ? [...cell.querySelectorAll('canvas')] : [];
};

/**
 * Ukončí režim sledování a schová kříž: pošle ploše grafu klepnutí bez pohybu
 * (stejné, jakým režim ukončuje uživatel) a kříž pro jistotu smaže i přímo.
 * Klepnutí míří do rohu plochy, ať netrefí žádnou kresbu.
 */
export const exitTouchCrosshair = (chart: TouchChart): void => {
  let element: HTMLElement | null = null;
  try {
    element = chart.chartElement();
    const top = paneCanvases(element).at(-1);
    if (top) {
      const rect = top.getBoundingClientRect();
      const x = rect.left + 1;
      const y = rect.top + 1;
      const touch: TouchLike = { identifier: SYNTHETIC_TOUCH_ID, target: top, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y };
      dispatchTouch(top, 'touchstart', [touch], [touch]);
      dispatchTouch(top, 'touchend', [], [touch]);
    }
  } catch { /* graf se právě přestavuje */ }
  try { chart.clearCrosshairPosition(); } catch { /* graf už zanikl */ }
  try {
    if (element && typeof element.dispatchEvent === 'function') dispatchExactCrosshairSync(element, null);
    if (element?.parentElement) hideExactCrosshairOverlays(element.parentElement);
  } catch { /* graf už zanikl */ }
};

const touchListOf = (list: ArrayLike<TouchLike> | undefined): TouchLike[] => (list ? Array.from(list) : []);

/**
 * Přerušený dotyk dořekne knihovně jako ukončený, aby si ho nevedla dál jako
 * aktivní a nezahodila kvůli němu další klepnutí. Vrací funkci pro odpojení.
 */
export const installTouchCancelRepair = (chartElement: HTMLElement): (() => void) => {
  const handler = (event: Event) => {
    const source = event as Event & { touches?: ArrayLike<TouchLike>; changedTouches?: ArrayLike<TouchLike> };
    const changed = touchListOf(source.changedTouches);
    if (!changed.length || !event.target) return;
    dispatchTouch(event.target, 'touchend', touchListOf(source.touches), changed);
  };
  chartElement.addEventListener('touchcancel', handler, { capture: true, passive: true });
  return () => chartElement.removeEventListener('touchcancel', handler, { capture: true });
};

/** Jak dlouho po dotyku se „myší“ události pokládají za dozvuk téhož klepnutí. */
export const COMPAT_MOUSE_WINDOW_MS = 1_500;
const GUARDED_MOUSE_EVENTS = ['mouseenter', 'mouseover', 'mousemove', 'mousedown', 'mouseup'] as const;
const TOUCH_SIGNALS = ['touchstart', 'touchend', 'pointerdown', 'pointerup'] as const;

/**
 * Prohlížeč po klepnutí prstem dodatečně pošle „myší“ události (mousemove, mousedown…) prvku, který je v tu chvíli
 * pod prstem. Dotyk přímo do grafu si knihovna ohlídá sama, ale klepnutí na vrstvu NAD grafem (čára nebo zvonek
 * upozornění, tlačítko v listu, který se mezitím zavřel) skončí těmito událostmi na plátně grafu: knihovna je vezme
 * jako najetí myší, rozsvítí kříž — a na telefonu ho už nic nezhasne (myš nikdy „neodjede“, klepnutí do grafu ho
 * jen přesune). Proto se myší události krátce po dotyku ke grafu nepustí. Skutečná myš (iPad s trackpadem) projde.
 */
export const installCompatMouseGuard = (
  chartElement: Pick<HTMLElement, 'addEventListener' | 'removeEventListener'>,
  doc: Pick<Document, 'addEventListener' | 'removeEventListener'> = document,
  now: () => number = () => Date.now(),
): (() => void) => {
  let lastTouchAt = -Infinity;
  const onTouch = (event: Event) => {
    const pointerType = (event as PointerEvent).pointerType;
    if (event.type.startsWith('pointer') && pointerType !== 'touch' && pointerType !== 'pen') return;
    lastTouchAt = now();
  };
  const onMouse = (event: Event) => {
    if (now() - lastTouchAt > COMPAT_MOUSE_WINDOW_MS) return;
    event.stopImmediatePropagation();
  };
  TOUCH_SIGNALS.forEach(type => doc.addEventListener(type, onTouch, { capture: true, passive: true }));
  GUARDED_MOUSE_EVENTS.forEach(type => chartElement.addEventListener(type, onMouse, { capture: true }));
  return () => {
    TOUCH_SIGNALS.forEach(type => doc.removeEventListener(type, onTouch, { capture: true }));
    GUARDED_MOUSE_EVENTS.forEach(type => chartElement.removeEventListener(type, onMouse, { capture: true }));
  };
};

/** Prvek, na který se smí klepnout, aniž kříž zmizí (plus u kříže). */
export const CROSSHAIR_KEEP_ATTRIBUTE = 'data-crosshair-keep';

/** Má klepnutí na `target` kříž ukončit? (Mimo plochu grafu a mimo prvky, které s křížem pracují.) */
export const tapEndsTouchCrosshair = (target: EventTarget | null, chartElement: HTMLElement): boolean => {
  const element = target as (Element & { closest?: Element['closest'] }) | null;
  if (!element || typeof element.closest !== 'function') return false;
  if (element.closest(`[${CROSSHAIR_KEEP_ATTRIBUTE}]`) !== null) return false;
  const cell = paneCell(chartElement);
  if (cell && typeof cell.contains === 'function') return !cell.contains(element as Node);
  return !chartElement.contains(element as Node);
};

/** Cena kříže přesně (po přichycení magnetem) — pixel grafu bývá hrubší než tick. */
export const CROSSHAIR_PRICE_DATASET = 'atCrosshairPrice';
export const readCrosshairPrice = (chartElement: HTMLElement): number | null => {
  const raw = chartElement.dataset[CROSSHAIR_PRICE_DATASET];
  if (raw == null || raw === '') return null;
  const price = Number(raw);
  return Number.isFinite(price) ? price : null;
};
