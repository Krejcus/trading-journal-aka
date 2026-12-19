# Data pro lokální Replay Mentor

Skutečné svíčky v repu záměrně nejsou. Tento soubor popisuje tvar dat, aby šla vyrobit vymyšlená.

## Rozložení složek

`replay25/build.sh` čeká vedle kořene repa (o úroveň výš) tyto složky:

- `../mentor-lab-v24-playbook/`: zkopíruj sem obsah `replay-mentor-local/mentor-lab-v24-playbook/` a doplň vlastní `tape.js` (viz níže).
- `../mentor-lab-v26/`: výstup. Před buildem v něm musí být `days.json`, `hours.json` a `public/assets/*.gz`.

S vymyšlenými daty nespouštěj `replay26/build.sh`: volá `replay26/history.py`, který čte soukromý archiv
(`../mentor-check/store26/manifest.json`). Místo toho z kořene repa, s nainstalovanými `node_modules`:

    REPLAY_VERSION=26 bash replay25/build.sh
    node ../mentor-lab-v26/server.mjs ../mentor-lab-v26/dist 4721 --plan --vault

Služba `backtestCandleStore.ts` se při verzi 26 vytváří z verze v repu. Ostatní tři lokální služby se berou z v24.
`server.mjs` vzniká ze `scripts/replay-mentor-local.ts`.

## Soubory se svíčkami: `mentor-lab-v26/public/assets/<id>.gz`

Gzip JSON, pole řádků, čas vzestupně:

    [[time, open, high, low, close, volume], ...]

- `time`: Unix v sekundách, začátek svíčky. Minutové soubory násobky 60, hodinové násobky 3600.
- Ceny jsou čísla, `low <= min(open, close)` a `high >= max(open, close)`. Tick NQ/MNQ je 0,25.
- `volume`: celé číslo >= 0, nebo `null`.
- Obchodní den začíná v 18:00 New York předchozího dne. Plný den má asi 1380 minut.
- Stránka čte `/assets/<id>.gz` a rozbaluje přes `DecompressionStream`. Server proto nesmí poslat
  `Content-Encoding: gzip`, jinak prohlížeč data rozbalí dvakrát a načtení selže.

## `mentor-lab-v26/days.json`: pole dnů (minutová data)

    {"id":"MNQZ6-2026-12-01","date":"2026-12-01","market":"MNQ","contract":"MNQZ6",
     "at":true,"volume":true,"count":390,"first":0,"last":0,"start":0,"prev":[]}

- `id`: název souboru bez `.gz`, jen znaky `A-Z a-z 0-9 _ . -`. V archivu `at-<contract>-<date>-<16 hex>` nebo `<contract>-<date>`.
- `market`: `MNQ` nebo `NQ`.
- `at`: volitelné, den z archivu AlphaTrade. Jen s ním se používají hodinová data z `hours.json`.
- `volume`: zda mají všechny řádky objem.
- `count`: počet minut v 9:30-16:00 New York (plný den 390).
- `first`, `last`: čas prvního a posledního řádku. `start`: první minuta od 9:30 (bez ní první řádek).
- `prev`: `id` až tří předchozích dnů stejného kontraktu, od nejstaršího. Načítají se před vybraným dnem.
- `retired`: volitelné, den se nenabízí, ale uložené replaye ho najdou.

## `mentor-lab-v26/hours.json`: pole měsíců (hodinová data)

    {"contract":"MNQZ6","first":0,"last":0,"id":"htf-MNQZ6-2026-11"}

`contract` musí odpovídat dni v `days.json`. Soubor smí být `[]`; hodiny se pak složí z minut.

## `mentor-lab-v24-playbook/tape.js`

Build ho kopíruje jako `july.js` a stránka z něj bere jen `history`:

    export const history = [{"time":1783555200,"open":1,"high":1,"low":1,"close":1,"volume":1}]

Tady jsou řádky objekty, ne pole. Pole nesmí být prázdné. Den má v kódu pevné datum 2026-07-09
a `start` 13:30 UTC, data by proto měla tento čas pokrývat. Přesné `count` 390 je také napevno.
