// Polohování DOM vrstev nad grafem ve STEJNÉM snímku, ve kterém graf kreslí.
// Knihovna grafu volá primitiv série při každé změně (posun, zoom, tah cenové osy, automatické měřítko, nová svíčka)
// a znovu při samotném kreslení plátna — tehdy už platí nové souřadnice. Vrstva, která polohu počítá až přes stav
// Reactu nebo v dalším `requestAnimationFrame`, je o snímek až dva pozadu a při rychlém tahu za grafem „plave“.
// Jen zobrazení: zpětné volání smí pouze číst souřadnice a psát styl.
import type { ChartViewApi } from '@getcandlekit/charts/react';
import type { ISeriesPrimitive, Time } from 'lightweight-charts';

export function paintSyncPrimitive(onPaint: () => void): ISeriesPrimitive<Time> {
  const run = () => { try { onPaint(); } catch { /* graf se přepíná */ } };
  const view = { renderer: () => ({ draw: run }) };
  return { attached: run, updateAllViews: run, paneViews: () => [view] } as unknown as ISeriesPrimitive<Time>;
}

/** Zavolá `onPaint` při každém překreslení hlavní série grafu. Vrací odhlášení. */
export function subscribeChartPaint(api: ChartViewApi, onPaint: () => void): () => void {
  const primitive = paintSyncPrimitive(onPaint);
  let series: ReturnType<ChartViewApi['controller']['getSeries']> | null = null;
  try {
    series = api.controller.getSeries();
    series.attachPrimitive(primitive);
  } catch { series = null; }
  return () => { try { series?.detachPrimitive(primitive); } catch { /* graf už není */ } };
}
