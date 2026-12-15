// Přepnutí motivu ve skleněném vzhledu stejně jako na webu knihovny Liquid Glass UI (site/theme.ts):
// stránka se nakloní k tlačítku motivu, motiv se přepne a přes obrazovku shora sjede pás barvy
// (sweepPage z glass-sweep, oficiální „turn“ knihovny, s čísly a paletami toho webu). Pás je jediný
// takový v appce (návod: „one such button in an app“). Kde přechod nejde přehrát (omezení pohybu,
// bez WebGL, už běží jiný), motiv se přepne hned.
import { flushSync } from 'react-dom';
import { refreshGlass } from './refreshGlass';

type Theme = 'dark' | 'light' | 'oled';

// Čísla přechodu z webu knihovny (site/theme.ts, TURN).
const TURN = {
  look: 'band' as const,
  gather: 620, hold: 1, strike: 1, snap: 440, release: 220, run: 2700,
  tight: 28, curve: 0.12, alpha: 1.1, brightness: 1.15, dim: 1.15, swell: 0.15, tones: 0, soft: 1.2, dusk: 0.09,
};
// Palety pásu z webu knihovny: do tmavého oranžová–červená–fialová–indigo, do světlého tyrkys–azur–modrá–indigo.
const PALETTE = {
  dark: { a: [0.6845, 0.4668, 0.5485], b: [0.3523, 0.3275, 0.4449], c: [0.5, 0.5, 0.5], d: [0.8777, 0.2144, 0.525] },
  light: { a: [0.2145, 0.5587, 0.8347], b: [0.258, 0.2285, 0.173], c: [0.5, 0.5, 0.5], d: [0.3511, 0.9302, 0.6401] },
};

const sweep = () => import('../liquid-glass/glass-sweep');
export const warmThemeTurn = () => void sweep().catch(() => {});

/** Barvy naskočí hned místo CSS přechodů, stejně jako na webu knihovny. */
const finishTransitions = () => {
  for (const a of document.getAnimations()) if (a instanceof CSSTransition) a.finish();
};

/** Motiv se musí změnit celý ještě uvnitř `change`: prohlížeč si hned potom vyfotí novou stránku
 *  a vlna ji odkrývá. Appka nastavuje třídu motivu na <html> až v efektu Reactu, tedy po `change`;
 *  nový obrázek tak byl ještě ve starém motivu a stránka se pak přepnula najednou. flushSync
 *  překreslení i efekty dokončí hned. */
function applyNow(next: Theme, apply: (t: Theme) => void) {
  flushSync(() => apply(next));
  const root = document.documentElement.classList;
  root.toggle('light-theme', next === 'light');
  root.toggle('oled-theme', next === 'oled');
  finishTransitions();
}

/** Přepne motiv z prvku `control`; `apply` je dosavadní přepnutí motivu v appce (beze změny). */
export function turnTheme(next: Theme, control: Element, apply: (t: Theme) => void) {
  const change = () => { applyNow(next, apply); refreshGlass(finishTransitions); };
  sweep().then(
    ({ sweepFrom, sweepPage }) => {
      const { at, keep, above } = sweepFrom(control, 'center');
      const played = sweepPage({
        at, keep, above, from: 'top', colors: null,
        tune: { ...TURN, palette: PALETTE[next === 'light' ? 'light' : 'dark'] } as never,
        work: Promise.resolve(), change,
      });
      if (!played) change();
    },
    () => change(),
  );
}
