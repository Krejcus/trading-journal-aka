# Zadání pro Codex: 3D avatar mentora

Stav k 26. 12. 2026. Předchozí pokusy dělal Claude, Filip s nimi není spokojený. Začni klidně od nuly.

## Co chceme

Živou 3D hlavu mentora pro replay: **kluk ve stylu iPhone Memoji**, který sedí vpravo dole na grafu a reaguje jako člověk vedle Filipa.

- Podoba podle předlohy, kterou ti Filip přiloží: tmavě hnědé vlasy nahoru, po stranách nakrátko, hnědé oči, výrazné obočí, kulatý nos, bez vyplazeného jazyka.
- Pohyby podle Filipovy nahrávky (přiloží ji taky): natočení hlavy, obočí, mrkání, směr očí, tvary pusy. Nahrávka je **předloha pohybu**, ne materiál k vystřižení.
- Skutečné 3D: hloubka, měkké světlo, hladká kůže, prameny vlasů. Žádné ploché kreslení.
- Musí být čitelný v 88 × 88 px na grafu i ve velikosti kolem 320 px, na tmavém i světlém pozadí, s průhledným okolím.

## Situace

| Klíč | Kdy | Výraz | Snímky v nahrávce (30/s) |
| --- | --- | --- | --- |
| `calm` | hlídá graf | klid, mrká | 996–1046 |
| `talk` | píše se jeho text | hýbe pusou | 256–342 |
| `think` | počítá odpověď | přemýšlí, pusa do strany | 413–458 |
| `point` | mluví o místě v grafu | otočí se doleva ke grafu | 666–691 |
| `remind` | připomínka při zavřeném chatu | nadšený, mává | 12–64 |
| `warn` | revenge, chybí SL | zamračený, ruka stop | 539–640 |
| `doubt` | nesouhlasí se vstupem | zvednuté obočí | 858–890 |
| `praise` | vstup podle modelu, TP | mrkne, palec nahoru | 822–846 |
| `comfort` | ztráta podle plánu | soucitný | 497–528 |

Přechody mezi situacemi musí být plynulé a klid nesmí působit jako smyčka. Ruce můžou být vlastní 3D, zatím je nahrazují emoji.

## Co už se zkoušelo

1. Hlava kreslená vzorcem v shaderu: „ten avatar je hroznej“, málo 3D. Je v `components/MentorFace.tsx` a `components/mentorFace.glsl.ts`, obojí je určené k nahrazení.
2. Vystřižené Memoji přímo z nahrávky: „nevěděl jsem, že jen zkopíruješ to video, to nevypadá dobře“.
3. Vlastní hlava z Blenderu s pohyby změřenými z nahrávky: „to není ono“. Víc neupřesnil. Výsledek je `soucasny-stav.jpg`. Podle Claudova odhadu nesedí hlavně delší obličej, menší oči a hrubší vlasy než v předloze.

Zdroje třetího pokusu jsou ve složce `zdroj/`, spouštějí se z ní. Znovu použít se hodí hlavně `motion.json` a `brows.npy`: změřené pohyby pro všech 1 174 snímků, takže nahrávku nemusíš měřit znovu.

- `track.py` → `motion.py` a `brows.py`: nahrávka na čísla. Snímky očekává v `snimky/f0001.png` atd., 30 za vteřinu, výřez hlavy 410 × 410 bodů. Čísla v tabulce počítají od nuly, snímek 996 je tedy `f0997.png`.
- `head.py`, `film.py`: model a vykreslení v Blenderu (balíček `bpy` pro Python). Příklad: `python film.py 320 16 .010 4 1010,310 film`.
- `sheets.py`: hotové snímky na listy webp.

## Napojení do appky

- Vyměň vnitřek `components/MentorFace.tsx`, rozhraní nech: `{ size, pose, talking, dark }`. Použití je v `components/MentorDock.tsx`.
- Situaci vybírá `services/mentorPose.ts`, tu neměň.
- Když se avatar nenačte, ukáže se `MentorMark`. Při `prefers-reduced-motion` stojí.
- Nesmí brzdit graf: nejvýš 30 snímků za vteřinu, zastavit na skryté stránce, soubory načítat až s mentorem. Nad grafem nepoužívat `backdrop-filter`.
- Mentor o sobě mluví v mužském rodě. Jméno zůstává Astra, dokud Filip neřekne jinak.

## Pravidla

- Přečti si `docs/PROJECT_LOG.md` a `AGENTS.md`.
- Vyjdi z větve `claude/project-thread-ewxzfm` a pracuj ve vlastní, třeba `codex/mentor-avatar`. Na `main` a live jen po Filipově ano.
- Repozitář je veřejný. **Nahrávku, předlohu ani obrázky Memoji nikdy necommituj**, Memoji patří Applu. Postava musí být vlastní.
- Kopírky a LIVE se tahle práce netýká.

## Postup a hotovo

1. Nejdřív jen **jeden klidový obrázek vedle předlohy**. Pokračuj, až Filip řekne, že je to on.
2. Potom krátká ukázka `calm`, `talk` a `warn` v pohybu.
3. Teprve pak všech devět situací a napojení do appky.

Hotovo je, když Filip podobu i pohyb schválí, avatar běží v náhledu (`npx vite --config tests/qa/mentor.config.mjs`), projde `npx tsc --noEmit` a testy mentora.
