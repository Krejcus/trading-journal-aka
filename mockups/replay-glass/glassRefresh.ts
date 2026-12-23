// Sklo nad grafem si obraz pod sebou načítá jen, když se graf hýbe, a nejvýš pětkrát za sekundu.
// Režim `live` ho překreslí v každém snímku, i když graf stojí, a to při přehrávání seká.
import { CURSOR, MIRROR } from '../../components/liquid-glass/engine';

const EVERY = 200;

// Odlesk skla sleduje myš jen nad lištami. Nad grafem by každý pohyb kurzoru překreslil všechna tlačítka.
// Prolínání odrazu na hraně by po každé obnově překreslovalo sklo dalších pár set ms.
MIRROR.fade = 0;
CURSOR.follows = e => !(e.target instanceof Element && e.target.closest('.chart-card') && !e.target.closest('[data-glass-host]'));

// Stačí vnější skla (desky lišt). Tlačítka leží na jejich matné ploše, takže nový obraz grafu nepotřebují.
export const remeasureGlass = (root: Element | null) =>
  root?.querySelectorAll('[data-glass-host]').forEach(el => { if (!el.parentElement?.closest('[data-glass-host]')) el.dispatchEvent(new Event('glass-measure')); });

/** Vrací funkci „něco se pohnulo“: první obnova hned po klidu nebo po EVERY ms, poslední vždy až po dojetí. */
export function glassRefresher(root: () => Element | null) {
  let id = 0, last = 0;
  const run = () => { id = 0; last = performance.now(); remeasureGlass(root()); };
  const moved = () => { if (!id) id = window.setTimeout(run, Math.max(60, EVERY - (performance.now() - last))); };
  /** Posun a zoom grafu: kolečko, nebo tažení se stisknutým tlačítkem. */
  const onInput = (e: Event) => { if (e.type !== 'pointermove' || (e as PointerEvent).buttons) moved(); };
  addEventListener('wheel', onInput, { passive: true });
  addEventListener('pointermove', onInput);
  addEventListener('pointerup', moved);
  return { moved, stop: () => { clearTimeout(id); removeEventListener('wheel', onInput); removeEventListener('pointermove', onInput); removeEventListener('pointerup', moved); } };
}
