/** Okno „Co je nového“: statický seznam novinek a jednorázová značka „viděno“ (jen localStorage, nic se neodesílá). */

export const WHATS_NEW_VERSION = '2026-12-11';
export const WHATS_NEW_SEEN_KEY = 'alphatrade:whats-new:seen';

export interface WhatsNewItem { title: string; text: string }
export interface WhatsNewGroup { id: string; title: string; where: string; items: WhatsNewItem[] }

export const WHATS_NEW: WhatsNewGroup[] = [
  {
    id: 'dashboard',
    title: 'Dashboard: 20 nových widgetů',
    where: 'Dashboard → banner „Nové widgety“ nebo Upravit → Přidat widget',
    items: [
      { title: 'Dnešní briefing', text: 'Karta na začátek dne: tvoje pravidla, jak dopadl včerejšek a na co si dnes dát pozor.' },
      { title: 'Pravidla z dat', text: 'Kdy skončit, čemu se vyhnout a na co se soustředit, spočítané z tvého deníku i s důkazem.' },
      { title: 'Automatické postřehy', text: 'Najde revenge, tilt a overtrading a ukáže, kolik tě to stálo.' },
      { title: 'K rozboru', text: 'Obchody, ze kterých se nejvíc naučíš, ať rozbor nezačínáš náhodně.' },
      { title: 'Týdenní review', text: 'Rekap týdne proti předchozím 4 týdnům a body na příští týden.' },
      { title: 'Cena chyb', text: 'Kolik stály chyby a obchody mimo plán, aby bylo jasné, co opravit první.' },
      { title: 'Playbook', text: 'Verdikt po setupech (držet / sledovat / vyřadit) podle expectancy a vzorku.' },
      { title: 'Srovnání účtů', text: 'Kopie na více prop účtech vedle sebe a kde se výsledky rozcházejí.' },
    ],
  },
  {
    id: 'history',
    title: 'Historie a detail obchodu',
    where: 'Historie obchodů',
    items: [
      { title: 'Filtr Rizikové chování', text: 'Jedním klikem jen obchody s revenge, tiltem nebo overtradingem.' },
      { title: 'Podobné obchody', text: 'V detailu uvidíš, jak dopadly obchody se stejným setupem a podmínkami.' },
      { title: 'Postřehy u obchodu', text: 'Detail upozorní, když obchod spadá do rizikového vzorce.' },
    ],
  },
  {
    id: 'journal',
    title: 'Deník',
    where: 'Deník → den',
    items: [{ title: 'Kontrola dne proti pravidlům z dat', text: 'Den se porovná s tvými pravidly, takže hned vidíš, co jsi dodržel a co ne.' }],
  },
  {
    id: 'calendar',
    title: 'Kalendář',
    where: 'Dashboard → Kalendář',
    items: [{ title: 'Rizikové dny', text: 'Dny s rizikovým chováním jsou označené, ať je při zpětném pohledu nepřehlédneš.' }],
  },
  {
    id: 'palette',
    title: 'Paleta ⌘K',
    where: '⌘K / Ctrl+K kdekoli v appce',
    items: [{ title: 'Rychlé hledání', text: 'Stránky, akce i konkrétní obchod (MNQ, FVG, datum) bez klikání v menu.' }],
  },
  {
    id: 'speed',
    title: 'Rychlost',
    where: 'Všude',
    items: [{ title: 'Rychlejší načítání', text: 'Analytika se počítá jen když je potřeba, dashboard i historie reagují svižněji.' }],
  },
];

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;
const defaultStorage = (): Storage | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };

/** Byla aktuální verze už viděna? Bez úložiště (soukromý režim) se tváříme jako viděno, ať štítek neotravuje. */
export function isWhatsNewSeen(storage: Storage | null = defaultStorage(), version = WHATS_NEW_VERSION): boolean {
  if (!storage) return true;
  try { return storage.getItem(WHATS_NEW_SEEN_KEY) === version; } catch { return true; }
}

export function markWhatsNewSeen(storage: Storage | null = defaultStorage(), version = WHATS_NEW_VERSION): void {
  try { storage?.setItem(WHATS_NEW_SEEN_KEY, version); } catch { /* soukromý režim */ }
}

export const whatsNewItemCount = (groups: WhatsNewGroup[] = WHATS_NEW) => groups.reduce((n, g) => n + g.items.length, 0);
