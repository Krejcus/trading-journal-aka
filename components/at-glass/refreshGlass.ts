/** Skleněné prvky přečtou barvy a pozadí znovu. Engine knihovny to dělá, když se kdekoli v <body>
 *  změní atribut data-theme (její vlastní cesta pro přepnutí motivu). Měníme ho na jednom skrytém
 *  prvku, takže se o tom nedozví nic jiného; dřívější událost `resize` budila i Dashboard, grafy
 *  a pozadí. Když zrovna přes obrazovku jede vlna přepnutí motivu (data-sweep na <html>), počká na konec. */
let signal: HTMLElement | null = null;
function poke() {
  if (!signal) { signal = document.createElement('i'); signal.hidden = true; signal.setAttribute('aria-hidden', 'true'); }
  if (!signal.isConnected) document.body.append(signal);
  signal.dataset.theme = signal.dataset.theme === 'a' ? 'b' : 'a';
}

export function refreshGlass(before?: () => void) {
  const root = document.documentElement;
  const refresh = () => requestAnimationFrame(() => { before?.(); poke(); });
  if (!root.hasAttribute('data-sweep')) { refresh(); return; }
  const mo = new MutationObserver(() => {
    if (root.hasAttribute('data-sweep')) return;
    mo.disconnect();
    refresh();
  });
  mo.observe(root, { attributes: true, attributeFilter: ['data-sweep'] });
}
