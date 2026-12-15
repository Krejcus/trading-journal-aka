/** Skleněné prvky přečtou barvy a pozadí znovu (knihovna to dělá na událost resize). Když zrovna
 *  přes obrazovku jede vlna přepnutí motivu (data-sweep na <html>), počká na její konec: resize
 *  uprostřed ji ukončí a motiv by se přepnul najednou. */
export function refreshGlass(before?: () => void) {
  const root = document.documentElement;
  const refresh = () => requestAnimationFrame(() => { before?.(); window.dispatchEvent(new Event('resize')); });
  if (!root.hasAttribute('data-sweep')) { refresh(); return; }
  const mo = new MutationObserver(() => {
    if (root.hasAttribute('data-sweep')) return;
    mo.disconnect();
    refresh();
  });
  mo.observe(root, { attributes: true, attributeFilter: ['data-sweep'] });
}
