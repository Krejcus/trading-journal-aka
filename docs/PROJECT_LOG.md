# PROJECT_LOG — sdílená paměť AI asistentů

Tento soubor čtou VŠICHNI AI asistenti (Claude, Codex/GPT, …) na začátku
každé session a doplňují ho na konci. Je to jediné místo, kde si předáváme
kontext — soukromá paměť jednotlivých nástrojů se sem nedostane.

## Pravidla

1. Na začátku session si přečti celý tento soubor (je záměrně krátký).
2. Po významné práci PŘIDEJ datovaný zápis nahoru do Deníku. Nepřepisuj
   cizí zápisy; oprav jen fakta, která prokazatelně přestala platit.
3. Zapisuj rozhodnutí a PROČ, ne výpis commitů — ty jsou v gitu.
4. Otevřené otázky udržuj v sekci níže: přidávej, a vyřešené škrtej
   s odkazem na zápis, který je vyřešil.
5. V repu pracuje vždy jen jeden asistent naráz. Necommitnutá rozpracovaná
   práce druhého se nezahazuje — zeptej se uživatele.
6. Když Deník přeroste zhruba 1 500 řádků, přesuň starší zápisy beze změny
   do `docs/archive/` (vzor `PROJECT_LOG_do_2026-11-22.md`) a vyřešené
   otevřené body s nimi. Nic nemaž bez archivace.

## Stav projektu (průběžně aktualizovat)

- **Broker: jen Rithmic** (od 23. 11. 2026, rozhodnutí Filipa; starší svíčky
  z Databenta zůstávají). Tradovate, TradingView a IBKR jsou z appky
  odstraněné: kód v tagu `archive/tradovate-final-20261123`, postup a stav
  v `docs/reviews/tradovate-removal-plan-20261123.md`. Obchody v deníku
  z Tradovate jsou zmrazené a zůstávají.
- **Stálá služba Rithmic na Macu** (launchd, `~/alphatrade-worktrees/rithmic`):
  živá data, order flow s archivem v Supabase, příkazy z grafu po účtech
  a kopírka mezi účty jednoho přihlášení. Kopírku (ARM) nikdy nezapíná AI,
  jen Filip.
- **Bezpečnostní model kopírky** platí dál i pro Rithmic: DISARMED default,
  fail-closed, žádný blind retry, divergence se nikdy neopravuje obchodem,
  kill switch je jednosměrná západka. Zadání v `docs/COPIER_INVARIANTS.md`
  (pravidla psaná nad Tradovate kódem z archivu, živá jsou `INV-UI-*`).
- **Starší historie** (deník do 22. 11. 2026, Tradovate stav, rozhodnutí
  a uzavřené i zastaralé otevřené body) je v
  `docs/archive/PROJECT_LOG_do_2026-11-22.md`. Staré Tradovate dokumenty
  jsou v `docs/archive/tradovate/`.

## Klíčová rozhodnutí (a proč)

- **Jen Rithmic** (Filip 23. 11. 2026) — appka jde čistě na Rithmic; Tradovate,
  TradingView a IBKR se do kódu nevrací. Rozhodnutí specifická pro Tradovate
  (idempotence `clOrdId`, relay přes `tradovate_copier_commands`, VPS worker,
  menu-bar companion) jsou v archivu logu.
- **Cooldown blokuje ARM, ne jednotlivé objednávky** — selektivní
  vynechání entry by založilo záměrnou divergenci, kterou by reconciler
  správně zabil. Obě strany flat → žádný rozdíl.
- **Data TradingView jen pro obrazovku** (Filip 26. 10. 2026) — svíčky
  a P&L zobrazené člověku smí stát na ceně z TradingView; risk brány, day
  lock, limity ztráty, kopírka ani jiná automatika nikdy (licence TV je pro
  zobrazení). Rizikové rozhodování dál jen z brokera. TradingView je od
  23. 11. z appky pryč, princip „riziko jen z brokera“ platí dál.

## Otevřené otázky

- [ ] **Backtest audit a roadmapa 5. 9.** — lokální opravy B01–B15 a označení neznámých legacy metrik ověřené; zbývá aktivace RPC, skutečné cloudové ověření a rozvoj 48 bodů. Podrobnosti v implementačním zápisu a `docs/reviews/backtest-second-review-20260905/IMPLEMENTATION.md`.

- [ ] **Rotace diagnosticky zobrazených Vercel secretů** — při preflightu se
      hodnoty některých environment secrets objevily v interním výstupu nástroje.
      Hodnoty sem nezapisovat; naplánovat cílenou rotaci. Samostatně odstranit a
      rotovat `VITE_GROQ_API_KEY`, protože každá `VITE_*` hodnota je součástí
      klientského bundle.
      STAV 5. 12.: `VITE_GROQ_API_KEY` už ve Vercelu ani v kódu není (Groq jde
      přes server od 13. 10.). Zbývá jen Filipova ruční rotace — viz zápis 5. 12.
      „Klíče: pojistka v buildu a plán rotace“.
- [ ] **Delta sync — další kroky**: lehčí tvar základu (dnes ~7 MB s kreslením
      a analytikou), `journal-import` do `arn1` po sledování zátěže DB, kontrola
      `pg_stat_statements` po odebrání `trades` z Realtime.
- [ ] **Vlna 3 odstranění Tradovate** — v kódu zůstávají moduly s Tradovate
      v názvu (`lib/tradovate*` aj.), které sdílený LIVE kód importuje kvůli
      typům. Plán v `docs/reviews/tradovate-removal-plan-20261123.md`; mazat přes tsc.
- Rozpracované a nenasazené věci z posledních dní: hledej v Deníku níže
  „NENASAZENO“ a ověř stav v gitu, než na nich začneš.

Zastaralé body kolem Tradovate kopírky, IBKR a Mac companionu (incidenty
srpen–říjen, ST*/N*/V8, cross-firm copy, leader model, venue risk limity)
a vyřešené body jsou v archivu. Pro budoucí Rithmic kopírku jsou to poučení,
ne úkoly.

## Deník

### 2026-12-22 — Náhled grafu replaye: všechny funkce grafu z appky (Claude)

- Jen náhled `mockups/replay-glass/`, appky se netýká. Přidány layouty až čtyř grafů se synchronizací,
  workspace, zpět a dopředu, nastavení grafu, úprava kreseb, pravé tlačítko, výběr startu a nevzaté obchody.
- Okna nastavení, lišty kreseb a spodní řádek jsou komponenty z appky, jen přebarvené v CSS náhledu,
  aby se při napojení nepřepisovaly dvě verze. Celé rozložení je jeden objekt (`workspace.ts`), takže
  uložení, export i historie berou stejná data.
- Společné kresby panelů: jeden `DrawingEngine` a přes něj pohled panelu (`engineView`), protože position
  box a Fibonacci si v kresbě nesou timeframe a zavření panelu by jinak kresby zničilo.
- Účet, Plán, Nevzal, Deník a Stav session jsou v jednom řádku s rozsahy grafu (`AccountRow.tsx`), ne nahoře.
  Horní lišta se skládá podle změřeného místa (`data-fold`), ne podle šířky okna: šířku mění i oblíbené.
- Sekání náhledu: `live` u skla překresluje v každém snímku i v klidu. Desky lišt se proto obnovují jen při pohybu
  grafu (`glassRefresh.ts`). V `components/liquid-glass/engine.ts` přibyl `CURSOR.follows` (výchozí null = beze změny)
  a oprava: mezerník bez zaměřeného prvku rozsvítil všechna skleněná tlačítka na stránce.
- V okně nastavení zatím nic nedělají: zámek poměru ceny, tlačítko plus, navigační a panelová tlačítka,
  utlumení a začátek čekajícího boxu, ticky z dávky a čára jen od svíčky.

### 2026-12-22 — Náhled mentora v replayi: vlastní rukopis (Claude)

- Jen náhled v `mockups/replay-glass/` (appky se netýká, mozek se zatím nestaví).
- Mentor má v grafu jednu „inkoustovou“ barvu a ručně kreslené tahy (`ink.tsx`),
  protože fialové štítky se pletly s indikátory a daty. Scénář u levelu kreslí
  obrysovými svíčkami, aby bylo jasné, že to nejsou data ani předpověď.
- Vysvětlení vstupu je karta (verdikt, kroky setupu, pravítko SL–vstup–TP, otázka);
  chat ho neopakuje, jen na něj odkazuje.

### 2026-12-15 — Claude: opravy skleněného vzhledu po kontrole od Codexu

- Všech pět nálezů kontroly PR 106 v kódu sedělo. **Sklo se stahuje až zapnuté:** appka bere prvky
  z `components/at-glass/glassUi.ts`, skutečný kód je v `kit.ts` a načítá ho jen `glassMode.ts`. Nikdy neimportuj
  `components/liquid-glass` přímo ze stránek (hlídá `tests/glassFixes.test.ts`); výjimka je panel Risk na LIVE.
  Vstupní balík po gzipu 475 → 284 kB (před sklem 281), LIVE i se sdílenými částmi zhruba jako před sklem.
- LIVE si engine skla stahuje dál kvůli panelu Risk, i s vypnutým vzhledem. Tak to bylo už před PR 106.
- `useGlassMode`/`useGlassActive` jsou true až po stažení balíku. Při startu se zapnutým sklem appka čeká za úvodním
  logem (`BootTransition waitFor`), ať neproblikne běžný vzhled; nejvýš 3 s, pak naběhne běžný a sklo se doplní.
  Start na LIVE na sklo nečeká. Nastavení má
  jeden zdroj a jeden posluchač `storage`; přepínač v Nastavení čte `useGlassWanted`.
- `refreshGlass()` už neposílá `resize`, ale mění `data-theme` na skrytém prvku (engine ho v `<body>` sleduje).
- Rychlé hledání nabízí účty podle `accountsForDashboardMode` (stejná funkce jako dashboard) a stránky podle `canAccess`.
- Dock: první kliknutí přepíná hned, další do 600 ms čekají 240 ms. Kratší hodnoty (350/140) sérii kliků zhoršily.

### 2026-12-15 — Claude: služba Rithmic sama přechází na další kontrakt (rolování)

- **Problém:** Filip viděl v LIVE grafu jiné svíčky než na TradingView. Ověřeno na 139 minutách
  (Yahoo): appka přesně sedí s **MNQZ6**, TradingView ukazoval březnový MNQH7 (~275 bodů výš).
  Rithmic na dotaz „front month“ vrací kontrakt až do expirace (14. 12. ještě Z6), CME roluje
  8 dní před expirací (10. 12.). Služba si kontrakt připíná jen při startu.
- **Rozhodnutí (Filip):** přechod musí být do budoucna automatický. Řešení v
  `services/rithmic/contractRoll.ts` + `devTradeServer.ts`:
  - start bere po dni rolování další čtvrtletí (jen bezprostředně následující a jen když ho
    Rithmic zná); po nečistém konci minulého běhu zůstává na kontraktu minulého běhu
    (soubor `contract-<instanceKey>-<ROOT>.json` ve stateDir), jinak by pozici na něm neviděl;
  - běžící služba se po dni rolování sama restartuje (kód 1 → launchd), jen v úplném klidu
    (všechny účty flat bez příkazů, kopírka vypnutá, rezerva přihlášení), mimo US hlavní
    seanci (13:00–21:15 UTC), klid se ověří znovu těsně před restartem, pokus nejvýš 1× za 6 h;
  - Zavřít na kontraktu služby už nehlásí „flat“, když účet drží pozici/příkaz na jiném
    kontraktu (kopírka `refused`, odpověď služby chyba „zavři u brokera“).
- copier-design-critic 4 kola; poslední verdikt OK s výhradami. Navazující: zobrazit
  `warning` z odpovědi Zavřít v UI; integrační testy smyčky rolování ve službě.

### 2026-12-15 — Claude: cooldown, pauza, zámek a pásma rizika v LIVE grafu

- Doplněný zbytek schválené ukázky (Filip 15. 12.): `components/risk/RiskStateLayer.tsx` kreslí cooldown s odpočtem,
  pauzu, zamčený den, pásma vstup–SL / vstup–TP / SL–denní limit a šipku, když je denní limit mimo graf. Buy/Sell
  zešednou, když pravidla vstup nepustí a účet je bez pozice; klepnutí dál funguje a řekne důvod. Vše jen zobrazení
  (INV-UI-01/03), přepínače v nastavení automatiky. Stav po 20 s bez zpráv služby z grafu zmizí.
- Z ukázky záměrně chybí náhled „kam až smí SL“ před vstupem (služba vstup odmítne a napíše, kolik kusů projde).

### 2026-12-15 — Claude: skleněný vzhled (Liquid Glass UI) za přepínačem

- Rozhodnutí Filipa: skleněný vzhled podle návodu knihovny Liquid Glass UI, v Nastavení →
  Vzhled, **výchozí Vypnuto**. Přepínač i nastavení docku jsou v localStorage (pro každé
  zařízení zvlášť). Vypnuto = appka beze změny, na LIVE sklo není nikdy (`useGlassActive`).
- Co obsahuje (`components/at-glass/`): spodní dock s čočkou (výběr a pořadí stránek,
  volitelné schovávání) místo bočního menu, lišta jako pilulka ve stylu docku, Filtry jako
  GlassPopover, rychlé hledání ⌘K, toasty, skleněná tlačítka ve widgetech, Historii a Účtech,
  matné karty (datové plochy podle návodu nejsou sklo), přepnutí motivu vlnou.
- Nativní iPhone appka má dole dál systémovou lištu Applu, skleněný dock ani jeho nastavení
  v ní nejsou.
- Vlna motivu (`themeTurn.ts`): motiv se musí nastavit synchronně uvnitř `change` a po dobu
  vlny nesmí přijít `resize`, jinak ji knihovna ukončí a motiv přeskočí najednou. Sklo se
  proto obnovuje přes `refreshGlass()`.
- Knihovna `components/liquid-glass` je aktualizovaná na aktuální upstream, beze změn; jen
  v `glass-dialog.tsx` zůstává typová úprava z PR 103 (projekt nemá `strict`). Návod pro AI
  je v `.claude/skills/liquid-glass`.
- Neověřeno: přihlášená appka a výkon na skutečném iPhonu (měřeno v prohlížečích na Macu se
  vzorovými daty). Skleněný vzhled Labu, Nastavení a Deníku zatím není hotový.

### 2026-12-13 — Claude: rychlejší přepínání Dashboard ↔ Historie a Filtry v Live

- Problém (Filip): rychlé přepínání Dashboard ↔ Historie se seká (Účty ↔ Lab ne) a Filtry
  se sekají v Live, v Backtestu ne.
- Měření (WebKit na M2, skutečné komponenty se vzorovými daty, 10 střídavých přepnutí,
  záseky = snímky nad 33 ms): Dashboard ↔ Historie na PC 3–14 záseků podle počtu obchodů,
  nejdelší snímek až 103 ms. Filtry v Live při 5000 obchodech a 20 účtech 11 záseků
  (p95 35 ms), v Backtestu 0.
- Příčina: obě stránky se při každém návratu skládaly od nuly. Ve Filtrech se v Live při
  každé změně počítal znovu drawdown každého prop účtu přes všechny obchody a Live má
  mnohem víc obchodů (kopie na účtech).
- Oprava: Dashboard a Historie zůstávají po první návštěvě připojené a skrývají se přes
  React Activity (bez efektů a animací ve skrytu; LIVE se nezahrnuje). Výpočty dashboardu
  a Historie berou filtry přes `useDeferredValue` (panel reaguje hned, přepočet na pozadí).
  Drawdown se počítá jednou pro všechny aktivní účty (`lib/dashboardDrawdowns.ts`), výběr
  účtů z něj jen vybírá; samotný výpočet beze změny, shodu hlídá
  `tests/dashboardDrawdowns.test.ts`. Drawdown používá jen zobrazení (widget DD prostor,
  equity křivka, stránka Účty); kopírka ani rizikové brány ne.
- Výsledek: Dashboard ↔ Historie na PC 0 záseků při 1000 i 5000 obchodech (nejdelší snímek
  18 ms), na rozměru iPhonu zhruba polovina. Filtry Live 5000/20 účtů 11 → 8 záseků
  (p95 35 → 27 ms). Zbytek ve Filtrech je jeden velký přepočet statistik; další krok by byl
  Web Worker.
- LIVE, kopírka, exekuce, příkazy a služba Rithmic beze změny.
### 2026-12-15 — Claude: obchodní okna vidět v LIVE grafu

- Zapnutá okna z pravidel dne se v grafu ukazují: dnešek mimo okna šrafovaně (pražský čas) + značka začátku okna,
  PC i telefon (`components/risk/RiskWindowsLayer.tsx`, `lib/liveRiskWindows.ts`). Jen dnešek: dnešní pravidla na
  minulé dny neplatila. Svíčky 4h a delší bez šrafy. Vypnout jde v nastavení automatiky grafu. Jen web, bez služby.
- V PR 103 tahle část z ukázky chyběla a při předání to nezaznělo; našel to Filip.

### 2026-12-14 — Claude: pravidla dne (Risk a okna) ve službě a v LIVE

- **Co:** služba na Macu hlídá pravidla dne (`services/rithmic/riskRules.ts`): denní ztráta (vždy zámek), max obchodů
  (za den / v okně), ztráty v řadě (pauza / zámek), cooldown po (ztrátovém) obchodu, víc obchodních oken v pražském
  čase, denní cíl, vlastní limity účtů (ztráta, rezerva nad MLL, max kontraktů), „SL se musí vejít do zbytku limitu“
  (i s rizikem otevřené pozice) a ruční zámek dne. Blokují jen nový vstup a přikoupení na cestě `solo` a `leader`
  (writeGate + kontrola při přijetí, i `replace-entry`), nikdy výstupy, SL/TP, posuny ani kopie followerů
  (INV-RISK-03: vynechaná kopie = divergence). Kopie followerů zapnuté skupiny se do obchodů nepočítají.
- **Proč takhle:** ztráta dne = min(ledger, closedPnl brokera z téže session), bez dat brokera vstup stojí
  (ledger smí nahradit broker jen když služba hlídá od začátku session). Poškozený soubor `results/risk-*.json` =
  zámek dne + výchozí zapnutá pravidla, ne pád služby (výstupy musí jít). Od prvního prošlého vstupu dne nebo se
  zapnutou kopírkou jdou pravidla jen zpřísnit (`weakerChanges`). Zámek dne zruší vlastní čekající vstupy.
  Oponentura `copier-design-critic` 2 kola (obě „OPRAVIT PŘED COMMITEM“, vše opravené): zámek ruší čekající vstupy
  opakovaně každých 5 s v klidu (i po restartu, nejistý výsledek → uncertainAccounts), `risk-lock-day` ne z rozsahu
  read, poškozený soubor se odloží jako `.corrupt-*` a upozornění drží do uložení pravidel. Bez testu na úrovni služby
  zůstává `cancelPendingEntriesForLock` (ověřeno jen v kódu).
- **Appka:** čip pravidel v hlavičce LIVE (PC portálem do lišty, telefon plave vpravo nahoře nad grafem), panel
  z něj vyroste liquid glass animací (GlassPopover morph), pravidla jako celý list. Knihovna `components/liquid-glass`
  přenesená z větve skleněného dashboardu (nezměněná) + `@ui-sdk/*` 0.1.0-beta.13. Zámek dne: posuvník a záloha
  „podrž 1,5 s“ (posuvník v iOS uvnitř jiné aplikace nemusí jít tahem). Čára „Limit dne“ v grafu.
- **Otevřené:** limity účtů nevyřazují followery z kopírky (u nich hlídá DLL/MLL broker); konec okna neruší čekající
  vstupy ani nezavírá pozici; nasazení služby jen flat + kopírka vypnutá, s Filipovým OK.

### 2026-12-13 — Codex: LIVE graf a historie

- Panel po přepnutí intervalu ověřuje cílovou řadu. Načítání starších dat se hlásí jen v příslušném panelu. Pro přepočty se opětovně používají ověřené bloky svíček.
- Místní služba obsahuje archiv minut a kontrolu OHLCV v klidu. Záznam ticků je výchozím nastavením vypnutý. Podrobnosti a omezení měření jsou v LIVE_CHART_20261212.md.
- Před vydáním webu byla služba na Macu zastavená po odmítnutí přihlášení k historii (13 permission denied). Webový deploy sám o sobě službu neaktualizuje. Ověřit příjem dat při otevřeném trhu.

### 2026-12-13 — Claude: zrychlení dashboardu při změně účtu / filtru

- Měření (Filip + Codex na iPhonu a M2, pak ověřeno zde): záseky 80–90 ms při
  přepnutí filtru a karet dělá sám dashboard, ne sklo. Sklo proto počká.
- Viníci podle měření po widgetech: Monte Carlo (simulace běžela v renderu
  a každý sloupec se řadil 5×) a equity graf (recharts kreslil každý obchod).
- Oprava: sloupce Monte Carla se řadí jednou (stejný výsledek), simulace jde
  přes `useDeferredValue` až po překreslení ostatních widgetů; equity graf
  kreslí nejvýš ~600 bodů (`lib/equityDownsample.ts`: první, poslední, min
  a max každého úseku, všechny výplaty/incidenty). Osa Y a statistiky dál
  ze všech bodů.
- Čísla (Chromium, produkční build, medián synchronního překreslení):
  150 obchodů 44 → 22 ms, 1 000: 61 → 30, 5 000: 108 → 34, 10 000: 181 → 56.
- Měřicí stránka: `mockups/perf/` (návod v `vite.config.mjs`). Další kandidáti:
  disciplína a kalendář (~12 a ~17 ms při 10 000), memo widgetů, cache statistik.

### 2026-12-12 — Claude: tlačítko BE = BE+2, SL smí až k trhu (NENASAZENO, PR 100)

- **Filip 12. 12. (karta „Jak má fungovat automatický break-even?“ → „Jen tlačítko BE+2“):** žádná automatika; tlačítko
  BE na čáře pozice (a Shift+E) posune SL na průměrný vstup + 2 ticky do zisku (`BE_PLUS_TICKS`); když je trh už za
  touto cenou (do 8 ticků), služba posun odmítne a appka pozici zavře (zápis 11. 12. níže). SL už v zisku za BE+2 = blok.
- **Pojistka utažení SL (`tightenBlockReason`):** dřív odstup ≥ 8 ticků od trhu („kopírka by followerům nestihla“) —
  to právě bránilo BE „hned“. Teď blokuje jen bez ceny trhu nebo víc než 8 ticků ZA trhem; followery s neprošlým
  posunem zavře kopírka po výstupu leadera. TP pojistka beze změny. Kritik: OK s výhradami (častější vypnutí kopírky
  při SL těsně u trhu — vědomé; restart mezi odmítnutím a výstupem leadera neověřen, `restored` zavření odmítá).

### 2026-12-11 — Claude: SL posunutý za trh = zavřít pozici (appka, NENASAZENO, PR 100)

- **Filip 11. 12. (projektový chat, „Asi ano“ na návrh):** když posune SL (typicky na BE) a cena je už za ním, má se
  pozice zavřít marketem místo chyby, jako u profi platforem. Platí pro lídra i followery.
- **Řešení v appce (`hooks/useRithmicLocalTrading.ts`):** po uživatelově posunu SL `stopMoveExitReason` pozná „za trhem“
  (služba odmítla stranu trhu / přímo na trhu, broker NOT_MODIFIED = `brokerRejected`, nebo část noh se při posunu
  vyplnila a zbytek ne). Pak appka pošle stejný `flatten` jako tlačítko Zavřít; služba ho u lídra vede přes kopírku,
  takže se zavřou i followeři. Pojistky (copier-design-critic, 3 kola): nový SL na straně „za trhem“ nejvýš 8 ticků
  (`STOP_THROUGH_CLOSE_TICKS`, dál = omyl tahu → jen chyba), posouvané nohy kryjí celou pozici před posunem, pohled je
  po odpovědi pořád na stejném účtu a kontraktu, nejistý výsledek nic nezavírá.
- Auto break-even (posun SL po X ticích zisku na vstup + odstup) čeká na Filipovu volbu parametrů.

### 2026-12-11 — Claude: posun noh doloženě odmítnutý brokerem (NOT_MODIFIED) není nejistota (NENASAZENO, PR 100)

- **Druhý případ 16:34Z:** Short 11, SL na break-even přímo na trh 2 s po vstupu. Leader vyletěl, u followerů posun
  prošel místní kontrolou, ale Rithmic odpověděl `NOT_MODIFIED … stop price must be above trade price`. `move-legs`
  čekal na potvrzení stavem → `unknown` → `follower-unknown`, vypnutí a `closeAfterLeader` odmítl zavřít („zápis
  s neznámým výsledkem“). Followery zavřel Filip ručně.
- **Oprava:** adaptér posílá odmítnutí změny (NOT_MODIFIED / MODIFICATION_FAILED) s účtem, text skládá
  `orderRefusalText` a `LocalExec` ho přes `parseModifyRefusal` zapíše jen pro vlastní účet. V potvrzovací smyčce
  `move-legs` (a posunu jedné z víc noh) platí odmítnutí za jisté (`sent:false`, `brokerRejected`) jen když: přišlo po
  začátku zápisu nohy, noha dál pracuje na staré ceně, uplynulo 500 ms bez nové ceny (opožděné odmítnutí staršího
  zápisu — bez korelace požadavku u Rithmicu) a ještě se neposunula žádná jiná noha. Jinak `unknown` jako dřív.
- Kritik: 1. kolo OPRAVIT (účet, korelace, značka), 2. kolo OK s výhradami (zbytkové teoretické falešné odmítnutí při
  ACK pozdějším než 500 ms — bez cesty k nechtěnému obchodu: kopírka se vypne, nic neopakuje). Jednonohý `move` vrací
  ok hned po zápisu (beze změny).

### 2026-12-11 — Claude: kopírka — zmeškaný výstup followera už není „cizí aktivita“ (NENASAZENO)

- **Incident 11. 12. 16:08 Praha (skupina TEST016 → TEST015, TEST013, Long 5):** Filip posunul SL leadera na
  break-even prakticky na trh. Noha leadera (3 ks) se hned vyplnila, druhou (2 ks) Rithmic odmítl. Posun SL followerům
  odmítl LocalExec („nová cena ochrany je na špatné straně trhu“) → `follower-mismatch` → vypnutí. Kontrola velikosti
  pak followerům zapsala `foreign` („pozice 5 je větší než poměr k leaderovi (2 × 1 = 2)“), takže po úplném výstupu
  leadera `closeAfterLeader` odmítl followery zavřít (`copy-origin-unproven`) a Filip je zavíral ručně.
- **Oprava (`rithmicCopier.ts`, watchEpisode):** „víc než poměr k leaderovi“ (kusy z kopie, stejná strana) dál zakládá
  incident `follower-size` a vypíná, ale nezapisuje `foreign`. Zavření po výstupu leadera rozhodne `originProblem`
  (úplný záznam, všechna vyplnění z příkazů kopírky). „Větší než kopie“ a „proti leaderovi“ zůstávají cizí; vlastní
  klíč incidentu `over-ratio:`, aby zhoršení na cizí aktivitu založilo nový incident.
- **Zamítnuto po copier-design-critic:** okamžitý flatten followera při odmítnutém posunu SL přes trh (předpovídá
  výstup leadera místo pozorovaného, a v incidentu leader vystoupil jen z části — INV-DIVERGENCE-01). Odmítnutý posun
  dál = incident a vypnutí; follower drží starý SL, dokud leader nevystoupí úplně.
- Kritik k diffu: OK s výhradami (Zavřít z grafu přes `allowPartial` zavře followera nad poměrem i bez záznamu — výslovná
  brzda, přijato). Nasadit = restart služby jen flat, s vypnutou kopírkou a s Filipovým ok.

### 2026-12-10 — Claude: tažení SL/TP živě ve všech grafech layoutu

- **Příznak (Filip):** posun SL/TP se ukazoval jen v grafu pod myší; druhý graf skočil až po puštění a potvrzení brokera.
- **Oprava:** `lib/orderLineDragShare.ts` (sběrnice v rámci stránky) — `BacktestOrderLinesOverlay` při tahu posílá cenu,
  ostatní overlaye téže čáry ji kreslí (čára, zóna ke vstupu, ghost nového SL/TP z čipu) a po puštění drží novou cenu
  stejně jako zdroj (`held`). Jen zobrazení (INV-UI-01): příjemce nic neodesílá, příkaz posílá jen graf, kde tah proběhl,
  jednou při puštění. Ověřeno harness stránkou v Playwrightu (před opravou druhý graf stál, po ní jde s myší).

### 2026-12-08 — Claude: USD při prvním natažení SL/TP z pozice

- Holá pozice (Market bez SL/TP): tah nové nohy z čáry pozice ukazoval jen „SL 28980.50“ bez USD; až čára
  připravené / skutečné nohy měla `labelAt`. Čára pozice v `livePositionChartLines` teď nese `bracketLabelAt`
  se stejným štítkem jako SL/TP (kusy, USD, body). Jen text (INV-UI). Telefon má vlastní tah, beze změny.

### 2026-12-08 — Claude: automatický position box k pozici (Market, limit, přetažený SL/TP)

- **Proč protahování nefungovalo:** box, ze kterého šla objednávka (⚡), appka po přijetí smaže
  (`removePositionBoxAfterOrder`, výchozí zapnuto), takže protahování nemělo co najít. Market bez boxu box neměl nikdy.
- **Nově (Filip 8. 12.):** pozice bez nakresleného boxu dostane box sama (`createAutoBox` v `lib/livePositionBox.ts`),
  jakmile má SL nebo TP. Začíná vstupem (čas poslední události `entry`/`flip`, jinak teď), protahuje se a SL/TP
  jde za čarami pozice (jen box `style.liveAuto`; nakreslený box se cenově nemění). Rozhodnutí Filipa (karta):
  bez TP zelená = nejlepší cena od vstupu (jen svíčky celé po vstupu + cena trhu), bez SL červená = nejhorší.
  SL v zisku (BE+) box neumí → drží dřívější SL. Neověřené příkazy / víc cen = drží dřívější cenu, nikdy „bez SL“.
  Id `livebox-<směr>-<minuta vstupu>-<vstup v tickách>` je stejné na PC i telefonu (sdílená vrstva kreseb).
  Smazaný automatický box se pro stejnou pozici znovu nezaloží (`dismissed` ve vazbě). Jen kresba, nic neodesílá
  a z neověřeného stavu se nezakládá (INV-UI-01). Neověřeno na živé pozici v grafu.

### 2026-12-08 — Claude: TP k pozici, jejíž SL ze vstupu se vyplnil po částech

- Živě (TEST014→TEST013, kopírka zapnutá): Long 4 MNQ se SL-only bracketem se vyplnil 1 + 3 → dva SL @ 26607
  k jednomu vstupu. Přidání TP (výměna nohy vstupu za svázaný pár SL+TP) chtělo právě jednu nohu → odmítnuto
  (v appce i ve službě). Teď: všechny pracující příkazy kontraktu = nohy jediného vstupu, stejné role a ceny,
  součet = pozice → `releaseBracketLeg` je zruší po jedné (sestru, kterou Rithmic zrušil sám, přeskočí; pozdní
  CANCELLATION_FAILED u takové nohy není chyba), pak jeden pár na celou pozici. Volající předává ověřenou sadu ID.
  Různé ceny noh = odmítnutí. Chování Rithmicu při rušení noh různých částí jednoho vstupu NEOVĚŘENO naostro
  (fake modeluje kaskádu i bez kaskády, i pozdní kaskádu).
- Dotčená pravidla: INV-OUTBOX-01, INV-OUTBOX-03, INV-TRAD-02, INV-DEFAULT-02/03, INV-DIVERGENCE-01,
  INV-BRAKE-01/02, INV-RECON-01, INV-FRESH-01, INV-UI-01/02. `copier-design-critic`: OPRAVIT PŘED COMMITEM →
  opraveno (P1 pozdní kaskáda, P2 souběžné `canceledUnfilled`, sada ID pro adaptér, testy: 3 nohy, pozdní
  kaskáda, vyplnění druhé nohy během uvolňování). Zbývá: hlídač `releasing` (tolerance 10 s) u ≥ 6 noh hlásí
  planý incident; follower s jinými cenami noh = `follower-mismatch`.

### 2026-12-08 — Claude: šipky vstupu a výstupu v PC LIVE grafu i z deníku

- **Hlavní příčina (zjištěno z Filipova PC při otevřeném LONG):** šipka se kreslila, ale ujetá doprava mimo
  graf. Primitiva deníku umisťuje šipky podle pořadí svíčky (logical index) a `CandleKitTradeChart` drží
  v sérii jen výřez dlouhé řady (`renderedCandleWindow`); `useLiveFillArrows` dostával celou řadu, takže
  šipka ujela o začátek výřezu. Na simulaci (krátká řada = celý výřez) se to neprojevilo. Oprava:
  `useLiveFillArrows` bere svíčky přímo ze série (`seriesCandles`) a překreslí se při změně výřezu.
- Filip: „na PC nevidím šipky vstupu a výstupu“. PC LIVE graf (RithmicLiveChart → LiveTradingScreen →
  AlphaTradeChartWorkspace) kreslil šipky JEN z paměti služby (`state.marks`). Ta se po restartu služby
  ztratí a při výpadku spojení s otevřenou pozicí se otevřený obchod zahodí. Telefon (LivePhoneChart)
  kreslí navíc obchody z deníku, PC ne.
- Oprava: `useJournalLiveFills` načte zavřené Rithmic obchody z deníku za posledních ~20 h (historie plnění
  jedním dotazem) a `withJournalFills` je přidá k šipkám služby jako dřívější obchody. Obchod, který služba
  ještě drží (stejné id plnění), kreslí služba. Jen zobrazení (INV-UI-01/03), žádný příkaz.
- Známé omezení: deník nenese měsíc kontraktu, v týdnu rollu se obchod ze starého kontraktu nakreslí
  nad novým (stejně jako na telefonu).

### 2026-12-08 — Claude: vlastní zvuk upozornění na cenu v iPhonu (push)

- Příčina: u vlastního zvuku (`custom:<id>`) posílal server do APNs `sound: 'default'`; iOS umí přehrát jen
  zvuk z balíčku appky nebo z `Library/Sounds` (WAV/CAF/AIFF s PCM, < 30 s). Totéž platí s otevřenou appkou
  (`presentationOptions` obsahuje `sound`, hraje zvuk z push zprávy).
- Oprava: appka po synchronizaci vlastních zvuků převede každý na 16bit mono WAV 22,05 kHz a zapíše do
  `Library/Sounds/custom_<id>.wav` (`services/nativeAlertSoundFiles.ts`, @capacitor/filesystem už v buildu je);
  server posílá `custom_<id>.wav`. Chybí-li soubor, iOS zahraje výchozí zvuk — horší to být nemůže.
- Potřebuje nový iPhone build (JS je v balíčku appky). Kopírky se netýká.

### 2026-12-08 — Claude: „Vstup vyplněn“ po každém návratu do appky

- Po připojení služba ohlásí výchozí účet (u Filipa vyřazený flat TEST012) a appka hned přepne na uložený účet
  pohledu. Při změně účtu se resetoval stav, ale ne `seen` pro události obchodu, takže rozdíl flat → pozice
  vypadal jako nové vyplnění. Teď první stav nového účtu je výchozí. Jen zobrazení (INV-UI).

### 2026-12-08 — Claude: přikoupení do pozice vyplněné po částech + protahování position boxu

- **Přikoupení:** živý short 5 MNQ (TEST013→TEST014, kopírka zapnutá) se vyplnil po částech 4 + 1; Rithmic
  (`TARGET_AND_STOP_STATIC`) k jednomu vstupu založil dvě sady SL/TP (o tick vedle sebe). `scaleInProblem`
  čekal jednu sadu na vstup a přikoupení odmítl. Teď počítá sady noh po vstupech: každá sada musí mít
  pracující SL i TP na straně výstupu se stejným zbývajícím množstvím a součet noh musí sedět. Strop částí
  v appce se počítá podle vstupů (`entryId`), ne podle noh. Fake `fillSplit` v `tests/_fakeRithmicServer.ts`.
  Dotčená pravidla: INV-RISK-01, INV-OUTBOX-03, INV-DIVERGENCE-01, INV-UI-01. `copier-design-critic`:
  **OK S VÝHRADAMI** (zbývá: zavádějící text `reduce` u pozice po částech, strop částí počítá vstupy, ne
  počet zápisů `move-legs`, cena followera po částech). Nasadí se s nejbližším restartem služby (jen flat).
- **Position box:** protahování boxu s pozicí (jen kresba) se zastavilo natrvalo, když v `localStorage`
  zůstala vazba s jiným cílem (skupina / účet) — krok skončil hned a vazbu nikdy nesmazal. Vazba je teď
  uložená zvlášť pro každý cíl; stará společná se převezme jen pro svůj cíl. Nic neodesílá (INV-UI).
- **Karty po návratu do LIVE:** po přepnutí na Kopírku a zpět znovu vyskočily dávno ukázané karty stavu
  (např. „Části pozice mají ochranu na různých cenách“), protože se komponenta karet založila znovu.
  `createExtraToastMemory` (modul) pamatuje ukázané a zavřené karty; znovu se ukáže jen nezavřená trvalá.
- **Karta „Části pozice mají ochranu na různých cenách“:** nohy jednoho vstupu vyplněného po částech se počítají
  jako jedna cena (`rithmicLegView`), a id karty nenese ceny, takže posun SL ji znovu nevyvolá.
### 2026-12-08 — Claude: nevzaté obchody („co by kdyby“) a přejmenování „Zmeškaný“ → „Nevzatý“

- Filip chce zaznamenávat obchody, které neudělal: v grafu natáhne position box, klikne „Nevzatý“ a popíše ho
  jako normální obchod. Zakládá je vždy až po zásahu SL/TP, takže stav „otevřený“ se neukládá (okno ho odmítne).
- Vyhodnocení `lib/missedTrade.ts` čistě ze svíček grafu: vstup = první svíčka od času boxu, která projde cenou
  vstupu; pak první zásah SL/TP. SL i TP v jedné svíčce = konzervativně SL a příznak `outcomeAmbiguous`.
- Ukládá se jako běžný obchod s `executionStatus: 'Missed'` (hodnota v datech zůstává, staré záznamy platí),
  P&L bez poplatků, `missedReason` v `data` JSON (žádná migrace). Skutečné statistiky je dál vynechávají (výchozí
  filtr); widget „Co by kdyby“ dostává zvláštní seznam včetně nevzatých.
- V UI všude „Nevzatý“ místo „Zmeškaný/Missed“; kalendář ukazuje u nevzatých skutečný výsledek s „kdyby“.
### 2026-12-08 — Claude: pre-session analýza v LIVE grafu (PC i telefon, diktování, uložení do daily_preps)

- Filip chce analýzu před session přímo v grafu místo jen v deníku. Rozhodnutí (8. 12.): analýza = jeden celek
  pro den a session (kresby, bias, kdy nevstupovat, poznámka); nikdy se nemaže, jen schová (ručně nebo X min po
  konci session); vidět na všech grafech; během session jde dál upravovat, ale viditelně (kresba s časem, změna
  biasu s časem a důvodem, původní plán zůstává); po session zamčeno + vyhodnocení (fakta ze svíček předvyplněná).
  Graf a ranní příprava v deníku mají být JEDNA data.
- Náhled (větev `claude/project-thread-6fhc41`): `lib/sessionAnalysis.ts` (čistá logika + testy), vrstva
  panel `SessionAnalysisPanel.tsx`, tlačítko Analýza jen v LIVE → Graf. Kreslí se BĚŽNÝMI nástroji grafu (Filip
  nechtěl vlastní mini nástroje): kresba vzniklá při otevřeném panelu dostane do stylu `analysis: {id: den:session,
  addedAt?}` (`SessionAnalysisLayer.tsx` přes `engine.onChange`, kresby z vrstvy/zrcadlení se neznačkují) a žije ve
  sdílené vrstvě `chart_drawings` jako každá jiná. Schování = `setDrawingLayerHiddenPredicate` v
  `chartDrawingLayer.ts`: schovaná kresba se grafu nedá do okna, takže ji graf nevidí ani nemůže smazat (diff maže
  jen kresby, které graf měl). Nic nesahá na příkazy ani kopírku.
- Uložení (Filip „komplet postav a dej na live“): záznam je v `DailyPrep.sessionAnalyses[sessionId]` (jsonb `data`,
  bez migrace DB), poznámka = `scenarios.sessions[].plan` karty v deníku, bias karty = aktuální bias analýzy
  (`lib/sessionAnalysisPrep.ts`). Bias z deníku platí, dokud plán není uložený. Store (`sessionAnalysisStore.ts`)
  zápis ukáže hned a uloží po 700 ms přes `handleSavePrep`, základem je čerstvá příprava dne ze serveru
  (`storageService.getDailyPrepForDate`), ukládá až po načtení dat uživatele. `handleSavePrep` slučuje
  `sessionAnalyses` podle `updatedAt`, aby starší verze z deníku nepřepsala novější analýzu. Staré záznamy
  z localStorage náhledu se jednou převedou. Diktování (useDictation) u poznámek, důvodu biasu a vyhodnocení.
  Nastavení „schovat po konci session“ zůstává na zařízení (localStorage).

### 2026-12-07 — Claude: přikoupení do pozice se samostatným SL (`stopAdd`) — NENASAZENO (větev `claude/project-thread-t2vx12`)

- **Proč:** Filip v živém obchodu nemohl přikoupit. SL přidal k pozici zvlášť (`uiprot-`) a služba pak schválně
  odmítala každý další vstup („pozice má samostatný SL/TP“), appka přikoupení ani nenabídla. Logy služby: žádný
  příkaz nedorazil, RMS ani Rithmic nic neodmítly.
- **Rozhodnutí Filipa (karta 7. 12.):** holý Market do pozice a služba pak samostatný SL zvětší na celou pozici; krátké
  okno, kdy jsou přikoupené kusy bez ochrany, přijímá. Varianta „přikoupení nese vlastní SL“ zamítnuta.
- **Služba** (`localExec.ts` `stopAddAdmission` + `runStopAdd`): jen holý Market na stranu pozice, kterou kryje PRÁVĚ
  jeden vlastní samostatný Stop na celé množství a nic jiného na kontraktu; trh ≥ 4 ticky od SL; výsledné množství SL
  pod stropem příkazu (služba i RMS `limits.order`); odstup od posledního zápisu do ochrany. Tok: durable značka
  `grow` → Market → vyplnění potvrzené stavem (kniha = vyplnění = původní + vyplněno) → kontrola SL (pracuje, beze
  změny ceny/množství, nic vyplněno) → Modify množství (cena beze změny) → potvrzení stavem. Zvětšení SL snižuje
  riziko, takže ho nehlídá souhlas, zastavení ani blokace (jen Zavřít). Nic se neopakuje; každý nejasný konec =
  incident `stop-add-*`, blokace a `legsUncertain`; značka zůstává (ack ji za běhu nesmaže, start po pádu hlásí
  přerušené přikoupení). Zavřít během toku: SL se nezvětšuje, na potvrzenou nulu se čeká, bez incidentu.
- **Kopírka:** pod rozesíláním (zapnuto nebo otevřená epizoda) odmítne každý vstup do kontraktu s `uiprot-` — zvětšení
  SL followerům nezrcadlí. Follower (`route: 'copy'`) nikdy.
- **Konfigurace:** nová funkce `stopAdd` (výchozí vypnuto, s povinným SL se vypne, instalátor ji bere jako změnu
  rizika). Rithmic Test ji má zapnutou sám. Pořadí nasazení: nejdřív služba, pak konfigurace (stará služba neznámý klíč
  odmítne celou konfiguraci — fail-closed).
- **Appka:** lístek nabídne holý Market s textem „SL se pak sám zvětší na celou pozici“ (`growStop`), jen zobrazení.
- **Oponentura:** návrh OPRAVIT (13 nálezů) → zapracováno 1–9, 11, 12; diff OK S VÝHRADAMI → doplněny testy (dvojklik,
  ack během toku, zrušený SL, restart se značkou, Zavřít bez incidentu, kopírka, instalátor), čekání na nulu po Zavřít,
  výměna ochrany / dělení vstupu neodstartuje během toku. Nezapracováno: ruční „SL na celou pozici“ jako cesta ven po
  incidentu (nález 10), test částečného vyplnění Marketu a výpadku spojení uprostřed toku.
- **NEOVĚŘENO proti brokerovi:** jak Rithmic bere `quantity` při Modify Stopu (celek × zbytek, zachová basket?).
  Před zapnutím na skutečném účtu změřit na Rithmic Test. 6 padajících testů celé sady padá i na `main` (prostředí).

### 2026-12-08 — Claude: spálené účty v liště LIVE sbalené pod „Spálené (n)“

- Filip: spálený účet je u Lucidu prakticky deaktivovaný, v liště nemá smysl; obchody z něj mají zůstat. Lišta
  spálené účty (mimo právě vybraný a mimo hledání) schová do sbalené řádky „Spálené (n)“ dole; rozkliknutím jdou
  ukázat (kdyby bylo co zavřít). Jen zobrazení — nic se nemaže, obchody v deníku zůstávají. Ze seznamu služby účet
  zmizí, až ho Rithmic přestane posílat (nové přihlášení služby nebo „Načíst účty“).

### 2026-12-08 — Claude: automatické snímky obchodu z LIVE grafu (vstup a výstup)

- Filip chce zpět automatické screenshoty (30. 9. je odložil, s Tradovate 23. 11. zmizela i kamera kopírky).
  Rozhodnutí z karet: fotí otevřená appka (ne skrytý prohlížeč na Macu) a fotí LIVE graf tak, jak ho vidí,
  vycentrovaný na obchod. Graf z deníku nejde: svíčky z Databenta jsou až ~24 h po trhu.
- `services/liveAutoSnapshots.ts`: LIVE pracoviště (`AlphaTradeChartWorkspace` prop `liveSnapshotRoot`, jen
  `LiveTradingScreen`) se zaregistruje jako fotoaparát. Vstup = přechod pozice z nuly (`RithmicLiveChart`,
  ne simulace), snímek 1,2 s po něm, drží se v paměti. Výstup = služba předá obchod do deníku
  (`rithmicTradeJournalSync` `onSaved` i pro `exists` — druhé zařízení) a zavření je mladší než 3 min.
  Ke Snímkům obchodu: výstup první, vstup (±90 s od prvního vstupu), dřívější zůstanou. Soubor má v názvu
  `_auto-` → obchod, který ho už má, se nefotí znovu (dvě zařízení, opakování). Jedno zavření na víc účtech =
  jeden obrázek. Vypínač „Automatický snímek obchodu“ v Automatice LIVE grafu (výchozí zapnuto).
- Záběr: na chvíli `setVisibleLogicalRange` na střed vstupu / celého obchodu (`logicalRangeForSnapshot`),
  `captureChartWorkspaceSnapshotDataUrl`, pak zpět — jen pokud se záběrem mezitím nikdo nehnul. Nikdy během
  stisku myši (čeká až 15 s): tažení čáry příkazu se záběrem pod rukou nesmí pohnout. Cenová osa se nemění.
  Jen zobrazení a deník (INV-UI-01/03), žádný příkaz; chyby se spolknou.
- Změřeno na zkušební stránce simulace (cloud, Chromium): snímek 390–450 ms, nejdelší blok hlavního vlákna
  126–141 ms (jednou při vstupu a jednou po zavření). Na Linuxu klon kreslí posuvníky tabu FlexLayoutu
  (na Macu skryté). NEOVĚŘENO na skutečném obchodu — první obchod po nasazení zkontrolovat.

### 2026-12-08 — Claude: spálený účet Rithmicu se v liště LIVE a v Kopírce ukáže jako spálený

- Filip: „mám spálený účet, ale v appce mi pořád svítí“. Příčina: služba posílala u účtů jen peníze a problém
  služby; stav účtu (spálený) appka u Rithmicu nikdy neodvozovala — `rithmicAccountsBarData` znal jen `unverifiable`.
  Stav RMS (řádek 304) služba jen logovala a čte ho jen u účtů, jejichž limity čte.
- Oprava (JEN ZOBRAZENÍ, INV-UI-01/03): `rithmicAccountBlown` = rezerva do MLL bez pozice ≤ 0 (zůstatek na hranici
  likvidace nebo pod ní); neznámá rezerva = nespálený. Lišta ukáže „spálený“, účet ztlumí a dá na konec firmy;
  Kopírka ho ukáže jako breached. Spálený účet jde v liště dál VYBRAT (dřív by byl `disabled`) — zbytek pozice
  nebo příkaz musí jít zavřít. Služba navíc posílá `rmsStatus` z posledního čtení limitů (bez čtení navíc);
  lišta ukáže „Rithmic: <stav>“, když není `active`. Nic z toho nevstupuje do bran ani do kopírky ve službě.
- Neověřeno na živých datech: jestli Lucid po spálení drží `min_account_balance` (pak to funguje) — když ne,
  pomůže `rmsStatus`, až služba limity toho účtu přečte. Účet v deníku (Účty) se dál archivuje ručně.

### 2026-12-07 — Claude: obchody z Rithmicu se ukládají do historie obchodů (plnění, posuny SL/TP, poplatky) — PR 57, databáze nasazena 7. 12., služba na Macu čeká na restart bez pozice

- **Proč:** Filip: „obchody se neukládají… do historie obchodů, aby tam fungovalo to zkontrolovat, posuny SL/TP, kompletně
  jako v Tradovate“. Od 23. 11. (konec importu z Tradovate) se z Rithmicu do `trades` nezapsalo nic.
- **Jak (dvě půlky):**
  - **Služba** (`services/rithmic/tradeRecorder.ts`, zapojení v `devTradeServer.ts`): pasivní posluchač brokera skládá
    pro každý účet a kontrakt obchod od nuly po nulu — plnění (i přikoupení, dílčí výstupy, obrat), změny cen SL/TP,
    čekající vstupy, poplatky (sazba RMS × kusy), důvod zavření, vazba kopie na obchod leadera
    (`copier.episodeLeaderOf`, čisté čtení). Hotový obchod jde do `results/trade-journal-<systém>-records.jsonl`
    (jen se připisuje), rozdělaný stav do `trade-journal-<systém>.json` (přežije restart). Na Rithmic Test jen
    s `--trade-journal`.
  - **Appka** (`services/rithmicTradeJournalSync.ts`, hook `useRithmicLocalTrading`): na zprávu `trade-journal`
    (při připojení a po každém zavření) si záznamy vyzvedne (`op: 'trade-journal'`, mimo příkazy) a uloží funkcí
    `save_rithmic_trade` (migrace `20261207125557_rithmic_trade_journal.sql`): obchod `journal:rithmic:…`
    s `needsReview`, soukromá historie do `trade_execution_history`, journal účet se založí sám
    (`meta.oauth.provider = 'rithmic'`, název = jméno účtu u Rithmicu, počáteční zůstatek = ranní hotovost).
    Idempotence přes tabulku `rithmic_journal_records` (dvě zařízení ani smazaný obchod nic nezdvojí).
    Zobrazení (detail, čáry SL/TP, hodnocení, kombinované karty kopírky) je stávající — stejný tvar jako Tradovate.
- **Rozhodnutí:** ukládá appka, ne služba — služba nemá a nedostane klíč k databázi a nic nevolá po síti. Obchod,
  který není doložený celý, se NEUKLÁDÁ (žádný odhad): začátek služba neviděla, počet plnění nesedí s pozicí
  brokera, po výpadku je jiná pozice, broker hlásí neúplný výchozí stav, nebo se v mezeře změnil sledovaný příkaz.
  Obchod přes výpadek, kde vše sedí, se uloží s mezerou (`connection-gap`, čáry SL/TP se v ní přeruší). SL/TP
  příkazu zadaného jinde je jen odhad (`inferred`) — kreslí se, ale neurčuje původní SL/TP ani důvod zavření.
- **INV:** INV-UI-01/03/04 (záznam nic neautorizuje), INV-BRAKE-03 (čtení má vlastní strop, před rozpočtem příkazů),
  INV-OUTBOX-01 (žádný zápis brokerovi), INV-DEFAULT-02, INV-FRESH-02. **Critic:** 1. kolo OPRAVIT (neúplný resync,
  synchronní zápisy v `emit`, smazání záznamů při nečitelném stavu, vstup na víc exekucí, odhad SL/TP) → opraveno;
  2. kolo OPRAVIT (obchod přes mezeru se stejnou pozicí, ale jiným průběhem) → opraveno podle návrhu + drobné
  výhrady V2–V6; 3. kolo neběželo. Obchodní bezpečnost podle obou kol drží.
- **Ověření:** tsc 0; vitest 4 760+ zelených, 6 selhání stejných jako na main (zsh/root a `marketCandlesHandler`);
  build OK; funkce databáze vyzkoušená na místním Postgresu 16 s náhradními tabulkami.
- **Nasazení (7. 12., Filip schválil kartou „Nasadit vše, restart až bez pozice“):** migrace na produkci použita
  (verze 20261207125557; advisoři: jen záměrné RLS bez politik a SECURITY DEFINER pro přihlášené), web sloučením
  PR 57. Služba na Macu se aktualizuje instalátorem, až Filip nebude v pozici — dokud neběží nová služba, nic se
  neukládá. Nález Codexu (příkazy výchozího stavu chodí před zprávou o spojení) opraven v 05d0928.
- **NEOVĚŘENO:** proti skutečnému brokerovi (pořadí zpráv, role noh) — první skutečný obchod po restartu služby
  zkontrolovat v historii. Známá omezení: záznam, který server odmítne
  (22023) nebo má neznámý kontrakt, se přeskočí jen s varováním v konzoli; ručně založený účet stejného jména se
  nespáruje; po nejednoznačné exekuci se na kontraktu do dalšího přihlášení nic neuloží (vidět v logu `[deník]`).

### 2026-12-07 — Claude: motiv appky jeden pro celou appku a hned na všech zařízeních (větev `claude/project-thread-0wgsrk`)

- **Proč:** Filip si na PC v liště LIVE grafu dal světlý motiv a v telefonu měl tmavý. Motiv LIVE byl jen v prohlížeči (`alphatrade:live-screen-theme`) a motiv appky šel jen v blobu preferences (uložení po 2 s, druhé zařízení ho vzalo až po návratu do appky po 30 s).
- **Co:** samostatný motiv LIVE zrušen (`services/liveScreenTheme.ts` pryč, starý klíč se při startu maže); přepínač v liště grafu teď mění motiv celé appky (Tmavý / Světlý / OLED). Volba jde hned do tabulky `app_theme_settings` (jeden řádek na uživatele, `changed_at` v ms, trigger nepustí starší zápis) a ostatní zařízení ji dostanou přes Realtime (`services/appThemeSync.ts`). Rozhodování „novější vyhrává“ je dál `incomingThemeToApply`; blob preferences nese motiv dál jako záloha.
- **Migrace `20261207090000_app_theme_sync.sql` APLIKOVÁNA 7. 12.** (SQL přes Supabase konektor z Macu + zápis do `schema_migrations`; `apply_migration` z cloudového vlákna se ruší sám). Bez tabulky by appka fungovala jako dřív, jen bez okamžité synchronizace. iPhone potřebuje nový build, aby měl odběr Realtime.

### 2026-12-07 — Claude: VWAP hned i po rychlém posunu (větev `claude/project-thread-d67i5e`)

- **Filip:** po posunu daleko doleva a rychle doprava je chvíli graf bez čar VWAP, pak se dočtou.
- Příčina: levely (vč. VWAP) se počítají z okna kolem záběru, které končí jeho pravým okrajem;
  nové okno až 100 ms po posunu + přepočet. Levely „aktuálního dne“ se tím záměrně řídí záběrem.
- Oprava: VWAP a pásma mimo přehrávání přes všechna načtená data (`updateSessionVwap`, navazuje:
  přepočet jen posledního obchodního dne, starší bary se ověřují bar po baru, jinak plný výpočet).
  Hodnoty bod po bodu stejné jako dřív (test). Cena: nová svíčka ~2,8 ms na 30 000 barů (node),
  plný výpočet ~8,6 ms. Vodorovné levely beze změny (dál podle záběru).
- PR 51 nasazen 6. 12.; měřič `klid-20261206` má zatím jen 5 minut z PC (7. 12.), na závěr málo.

### 2026-12-06 — Claude: výpadky spojení přes víkend už nepálí týdenní rozpočet dotazů RMS — NENASAZENO (větev `claude/project-thread-sjvx6n`)

- **Příčina:** v noci z 5. na 6. 12. (víkendová údržba Rithmicu + uspávání Macu) padalo spojení k příkazům; každá automatická obnova = přihlášení = 1 dotaz. Strop služby 400 došel 6. 12. v 7:41 → adaptér se zastavil s incidentem `state-undetermined`, služba skončila a launchd ji každých 30 s pouští znovu. Smyčka nic nespotřebovává: `accountLoginPrecheck` vyhodí chybu ještě před připojením (ani ticker se nepřihlásí). Strop se obnoví v pondělí 00:00 UTC.
- **Oprava:** broker má volitelný `reconnectHold` (před každou automatickou obnovou; číslo = čekat, krok max 5 min; null/výjimka = hned) a `wake()`. Služba (jen stálá, skutečný systém) odkládá obnovu JEN za zavřeného trhu (`historyPauseDeadline(now, 30)`, tj. nejpozději 30 min před otevřením) a jen v klidu: snímek klidu se bere za spojení každých 5 s (za výpadku je `canRestart` vždy false), za výpadku navíc příkazy, nejisté zápisy, zápis < 60 s, kopírka `restartProblem`, nevypořádané pozice v knize. Připojení klienta appky odklad ukončí (ne při vyčerpaném stropu). Za otevřeného trhu se chová jako dřív (i zastavení s incidentem při vyčerpaném stropu).
- **Omezení:** s otevřenou appkou o víkendu obnova za údržby dál pálí (hodinové okno 12/h). Odklad se v appce zvlášť nezobrazuje (jen log + ukazatel rozpočtu).
- **Critic:** 1. kolo OPRAVIT (snímek klidu za výpadku vždy false; `holding` přežil halt; neomezený odklad za otevřeného trhu), 2. kolo OPRAVIT (tichý odklad při vyčerpaném stropu za otevřeného trhu; zbytky knihy; snímek po haltu), 3. kolo OK S VÝHRADAMI (chybí test chování `quietNow` ve službě).
- INV: INV-DEFAULT-02/03, INV-RECON-01, INV-BRAKE-03, INV-OUTBOX-01, INV-TRAD-05, INV-UI-*.
- **Instalátor (dodatek téhož dne):** úloha ve smyčce restartů má v `launchctl print` stav `spawn scheduled` bez PID → instalátor to dřív odmítl a ruční `launchctl bootout` blokuje auto mode na Macu. Teď se `spawn scheduled` bere jako neběžící, ale jen když `--user` v argumentech úlohy = `LUCID_USER` (jinak konec). Souběh s novým spuštěním jistí značka instalace (proces skončí kódem 0) a zámek účtu. Critic: OK S VÝHRADAMI (chybí test chování `job_query` na vzorových výstupech).

### 2026-12-06 — Claude: FVG = posledních N od aktuální svíčky (větev `claude/project-thread-d67i5e`)

- **Filip:** FVG „poslední N, ať jsem kde jsem“ (karta: „Jen FVG“; levely a VWAP beze změny).
- `deriveRenderedFvgs` už nefiltruje podle záběru grafu: posledních 2× Max (běžné i HTF) od aktuální
  svíčky; v detailu obchodu mimo přehrávání k výstupu +30 min (stejně jako BOS/CHoCH), v přehrávání
  data končí kurzorem. Posun grafu FVG nepřepočítává, jen překreslí vrstvu.
- Zisk na výkonu je malý (přepočet při posunu ~0,05 ms na událost, 12 000 barů, 1 560 FVG, node);
  hlavně stálé zobrazení. Při posunu do historie starší FVG nejsou vidět (záměr).
- Test `tests/fvgLastNFromCurrentBar.test.ts`; opraven typ v `tests/indicatorTickThrottle.test.ts`.
- **Cuknutí ~230 ms jednou za minutu** (live_perf_samples od buildu `plynulost-20261204`, i o víkendu bez
  trhu; medián nejhoršího snímku 64 → 230 ms). Příčina neprokázaná profilem. Dva minutové časovače budily
  UI naprázdno: (1) obnova upozornění na cenu (`priceAlertStoreHook`, 60 s) dávala vždy nový stav →
  překreslení celé `LiveTradingScreen`; teď se stejný stav neoznamuje. (2) minutové čtení vrstvy kreseb
  oznamovalo vždy → srovnání celého okna v každém panelu; teď jen při změně nebo prvním čtení.
  Měřič má nový štítek `klid-20261206` → porovnat `worstFrameMs` po nasazení.
- PR 50 (indikátory) nasazen na web 6. 12. ráno; iPhone build z bd0635a9 čeká na instalaci Filipem.

### 2026-12-05 — Claude: indikátory v LIVE grafu bez zbytečné zátěže — NENASAZENO (větev `claude/indicators-perf`)

- **Filip:** „není tam něco, co by graf zbytečně zatěžovalo?“ (po opravě tažení kreseb, PR 48 sloučen).
- **Nález 1 (hlavní):** CandleKit `IndicatorController.onBar` při každé živé svíčce (až 60×/s a
  panel) přepočítá každý knihovní indikátor nad VŠEMI bary. Měřeno (node): 12 000 barů — MACD
  3,4 ms, Bollinger 3,2, Stochastic 2,7, RSI 1,8, SMA 1,3 ms na indikátor a panel a tik.
  Oprava `lib/indicatorTickThrottle.ts`: poslední bod nejvýš 10×/s, nová svíčka hned, doběh vždy
  (hodnoty stejné, jen konec čáry se posouvá po 100 ms). Plný přepočet při nových datech beze změny.
- **Nález 2:** FVG a BOS/CHoCH s tvořící se svíčkou kopírovaly v každém ticku celou historii
  (`[...input.slice(0,-1), …]`). Teď znovupoužitelné pole s obnoveným koncem (`candlesWithTail`);
  12 000 barů: 0,19 → 0,01 ms na tik. Výsledky ověřené proti plnému výpočtu (test).
- **Neověřeno** ve skutečném prohlížeči; počet barů a zapnuté indikátory u Filipa neznám.

### 2026-12-05 — Claude: rychlé tažení kresby se sekalo a uskakovalo (ozvěna mezi panely) — NENASAZENO

- **Příznak (Filip):** při rychlém přesouvání boxu (position tool) se kresba po chvíli zasekla,
  uskočila a jela dál, opakovaně.
- **Příčina:** od PR 41 jdou body tažené kresby do ostatních panelů dvěma cestami (přímé
  zrcadlení + vrstva). Změnu, kterou do panelu zapsala vrstva, bralo zrcadlení jako úpravu
  uživatele a poslalo ji zpět do taženého panelu — se starší polohou. Totéž přes `kv.set`
  ostatních panelů do vrstvy. Navíc dvě úpravy v jedné ms měly stejný `editedAt`.
- **Oprava:** `lib/drawingApplyGuard.ts` označí zápisy zrcadlení/vrstvy; ty se nezapisují do
  vrstvy ani nezrcadlí dál. Graf, ve kterém uživatel táhne/kreslí (`controller.drag`,
  `getDraft`), změny z vrstvy odloží na po puštění. `editedAt` vždy roste.
- **Druhé kolo (Filip: „pořád se trochu sekne“):** během tahu běžely dlouhé úlohy hlavního
  vlákna. (1) Zápis celé cache do localStorage každých 400 ms → teď až v klidu (0,8 s po
  poslední úpravě, nejdéle 5 s; při skrytí stránky hned). (2) Každé potvrzení odeslání
  (co 0,6 s) srovnávalo celé okno ve všech panelech → teď jen skutečně změněné kresby.
  (3) Export při každém pohybu myši normalizoval celé okno → otisky se pamatují; 400
  kreseb: 6,7 → 1,5 ms na pohyb (node). (4) Zrcadlení mezi panely přepočítávalo otisky
  všech kreseb všech panelů v každém snímku → jen změněné.
- **Neověřeno** ve skutečném prohlížeči.

### 2026-12-05 — Claude: rozpočet dotazů RMS — méně čtení + ukazatel v appce; peníze účtu ověřené z logu — služba NENASAZENA (čeká na restart po schválení)

- **Kam rozpočet mizel (log Macu 30. 11.–5. 12., stav 314/400):** 15 startů služby (každý přihlášení + čtení limitů),
  150 oznámení 358 „změna účtu“ — 63 z nich spustilo nové čtení výchozího účtu (nejvíc 1. 12. večer, ukončený TEST001).
  Druhy 358 z drátu: `enter_bracket_order` a `update_exit_position_status` (každý vstup/výstup na každém účtu),
  noční `om_process_set_acct_code_rms_settings` a `set_fcm_multiple_liquidation_criteria` (~23:05 UTC). Pojistné čtení
  po 6 h běželo i o víkendu. Rozpad starších dnů přesně nejde (diagnostika 304 až od 3. 12.).
- **Změny:**
  - 358: `update_type` (id 154288, oficiální `UserAccountUpdate`) doplněn do schématu; přesně tyto dva typy o příkazech
    limity nečtou, ostatní ano; rozestup čtení po oznámení 1 → 10 min (`RMS_LIMITS_SIGNAL_MIN_MS`). Vědomý kompromis:
    skutečná změna limitu se do appky dostane až za 10 min, broker RMS ji vynutí hned (kopie by skončila incidentem).
  - Zavřený trh (víc než 30 min před otevřením, čas Chicaga): žádné pojistné ani po přihlášení čtení, jen účet, který si
    o limity řekl (vstup, zapnutí, pohled). Ruční režim teď limity při vstupu taky žádá. Rithmic Test bez omezení.
  - `--close-only` limity nečte (vstupy tam nejdou, ochrana je nepotřebuje).
  - Brána zapnutí kopírky: limity s < 1 h platnosti (stáří ≥ 6 h) = počká na nové čtení (jen přísnější).
  - Ukazatel (jen zobrazení): služba posílá `rmsBudget` / `rms-budget` (stav, strop, nový týden, rozpad přihlášení /
    limity / účty, minulý týden, hranice 340 pro followery); v liště LIVE pod seznamem účtů pruh „Dotazy RMS x/400“.
    Historie po týdnech v `rms-query-budget-…-history.json` (jen zobrazení; rozpočet zůstává jediný zdroj pravdy).
    Služba jen pro čtení ukazatel neposílá.
- **Peníze účtu (ověřeno z `[rithmic-diag] pnl`, 3.→4. 12., 4 účty):** `rms_account_commission` Lucid POSÍLÁ průběžně
  (jen v prvním snímku po startu chybí); 92 kusů × 0,50 = 46,00 = naše sazba z 306. Ranní `cash_on_hand` dalšího dne =
  hotovost + uzavřený − poplatky (přes noc ~22:45 UTC), takže výpočet v `lib/rithmicAccountMoney.ts` platí celý den beze
  změny. Ve 23:05 UTC posune Lucid `min_account_balance` (trailing MLL = zůstatek − 2000, jen nahoru).
- **Invarianty:** INV-ARM-01 (přísnější), INV-RISK-01, INV-TRAD-05, INV-TRAD-09, INV-DEFAULT-02, INV-UI-01/03.
  `copier-design-critic`: 1. kolo OPRAVIT PŘED COMMITEM (filtr 358 nečetl pole, moc široký, ruční režim, ukazatel v
  jen-čtení, posluchač mimo try) → opraveno; 2. kolo OK S VÝHRADAMI (doporučené testy zapojení doplněny).
- **Ověření:** tsc 0, vitest 4689 zelených (3 selhání jen prostředím: zsh/root, padají i na main), build OK.
  Proti brokerovi neověřeno — projeví se až po restartu služby.

### 2026-12-05 — Claude: Klíče: pojistka v buildu a plán rotace (PR do main)
- **Zjištění:** Groq už volá jen server (`server/voiceTranscription.ts`, `GROQ_API_KEY`
  Sensitive), `VITE_GROQ_API_KEY` ve Vercelu ani v kódu není. Ve Vercelu je jen
  `VITE_SUPABASE_URL` a `VITE_SUPABASE_ANON_KEY` s prefixem VITE_ (obojí veřejné).
  Vercel hlásí `readable-secret` (typ Encrypted, ne Sensitive) u `SUPABASE_SERVICE_ROLE_KEY`,
  `CRON_SECRET`, `VAPID_PRIVATE_KEY`, `GEMINI_API_KEY`, `DISCORD_BOT_TOKEN`. Discord proměnné
  kód nepoužívá. Repo `trading-journal-aka` je **veřejné** — tajné hodnoty nikdy do gitu ani logu.
  Hodnoty jsem nedešifroval.
- **Kód:** `scripts/check-client-secrets.mjs` běží po `vite build` i `build:native` a zastaví
  build, když v `dist*` najde Groq/Gemini/Anthropic/OpenAI/Supabase secret/Stripe klíč,
  PEM nebo JWT s jinou rolí než anon (hodnotu nevypisuje). Plný build: 136 souborů čistých.
  `send-alerts` už neloguje začátek hlavičky Authorization (byla to část CRON_SECRET).
  Odebrán mrtvý typ `VITE_GEMINI_API_KEY`.
- **Rotace (ruční, Filip):** starý klientský Groq klíč zneplatnit v Groq konzoli; Gemini klíč
  (dřív v bundle přes define) vyměnit v AI Studiu → Supabase secrets + Vercel jako Sensitive;
  `CRON_SECRET` nová náhodná hodnota zároveň ve Vercelu (Sensitive) a v Supabase secrets
  (`weekly-report`), pak redeploy; service role přes Supabase API keys (nový secret key),
  pozor, používají ho i Supabase funkce a lokální skripty; Discord proměnné smazat.
  `VAPID_PRIVATE_KEY` rotovat jen s novým VAPID párem (odhlásí stávající web push odběry).

### 2026-12-05 — Claude: úklid PROJECT_LOG a starých Tradovate úkolů
- **Proč:** log měl ~17 500 řádků, většinou historii a otevřené body Tradovate kopírky,
  která je od 23. 11. z appky pryč. Každá session ho musí číst celý.
- **Co:** zápisy Deníku do 22. 11. 2026, původní „Stav projektu“, rozhodnutí specifická
  pro Tradovate a vyřešené i zastaralé otevřené body přesunuty beze změny textu do
  `docs/archive/PROJECT_LOG_do_2026-11-22.md` (kontrola: žádný řádek se neztratil).
  Stav projektu přepsán na Rithmic; nové pravidlo 6 o archivaci. 19 starých Tradovate
  dokumentů (`TRADOVATE_*`, review a runbooky kopírky, menu-bar companion) přesunuto
  do `docs/archive/tradovate/`, odkazy v ostatních dokumentech přepsány.

### 2026-12-03 16:00 — Claude: sekání grafu při LIVE obchodování — zprávy v grafu žraly CPU (PR, čeká na nasazení)
- Příčina: `LiveNewsLines` (zprávy z 3. 12. ráno) měla nekonečnou `requestAnimationFrame` smyčku a v každém snímku i při každém kreslení grafu (tick) zapisovala styl a hned četla `offsetWidth` štítků → vynucený přepočet rozložení celé stránky × počet zpráv × 60+ za sekundu. Záložka AlphaTrade trvale 105–125 % CPU na 8 GB Macu (k tomu swap a Antigravity ~80 % CPU).
- Oprava: smyčka zrušena; poloha jen při kreslení grafu, změně rozsahu a ResizeObserveru; velikost a šířky štítků se měří jednou po renderu Reactu (useLayoutEffect), v kreslení grafu se rozložení nečte; styl se zapisuje jen při změně.
- Ověřeno: syntaxe, izolovaný typecheck souboru, `tests/liveNews.test.ts` 9/9. **Neověřeno** v prohlížeči (Filip obchodoval, nechtěl jsem zatěžovat Mac dalším dev serverem).
- 22:30 doplněno do stejného PR (jen kreslení, data beze změny): poznámky v grafu (`ChartNotesLayer`, `DayNotesLayer`) už v kreslení grafu neměří rozložení stránky (poloha a velikost bublin se měří po renderu a při změně velikosti, SVG čar se přepisuje jen při změně); cenové alerty (`LivePhoneAlerts`) bez nekonečné smyčky snímků (přepočet jen při kreslení grafu a změně velikosti); order flow: kroužek pulzu nových bublin kreslí samostatné plátno nad grafem (dřív pulz překresloval celý graf 60×/s), bublina se kreslí hned v plné velikosti (zrušen 220ms nárůst), nová data order flow překreslí graf nejvýš ~15×/s.
- Měření před/po: `lib/liveSmoothnessMeter.ts` (PR „perf/live-meter“) zapisuje po minutách fps, zaseknutí 50/100 ms, dlouhé úlohy, tick → vykreslení a počet živých aktualizací do `live_perf_samples`; build „baseline-20261203“ vs. „plynulost-20261204“.
### 2026-12-04 — Claude: kresby mezi grafy layoutu, záložkami a zařízeními okamžitě — NENASAZENO (větev `claude/project-thread-d67i5e`)

- **Proč:** Filip chce kresby „synchronní instantně“. V deníku/LIVE (zapnutá vrstva
  `chart_drawings`) šly panely layoutu jen přes vrstvu: oznámení s pevným zpožděním 60 ms
  a v každém panelu srovnání + import celého okna; rozkreslená kresba se v ostatních
  panelech neukázala vůbec (až po dokončení). Jiná záložka/okno téhož zařízení čekala na
  cestu přes server; odeslání na server čekalo 0,3 s po poslední úpravě a při dlouhém
  tahu vůbec.
- **Co:** (1) `installWorkspaceDrawingSync(..., { structural: false })` při zapnuté vrstvě
  zrcadlí mezi panely jen náhled rozkreslené kresby a tah bodů (do panelů, které kresbu
  mají); přidání/mazání/styl dál jen vrstva — plný import by se s ní tloukl. (2) Vrstva
  oznamuje změny v nejbližším snímku (rAF + 32ms pojistka) a s výčtem změněných id;
  `applyLayerChangesInPlace` v grafu posune body na místě, jinak plné srovnání po staru.
  (3) BroadcastChannel mezi záložkami (příjemce řádek neodesílá; `peer` řádek starší
  verze ze serveru nepřepíše). (4) Odeslání 150 ms, při tahu nejpozději po 600 ms.
- **Kvalita dat beze změny:** vrstva zůstává jediný zdroj pravdy, pravidlo „novější
  `editedAt` vyhrává“ platí i pro záložky, náhledy jsou `auto-` a do vrstvy nejdou.
- **Neověřeno:** ve skutečném prohlížeči se dvěma panely / dvěma záložkami / telefonem.

### 2026-12-03 — Claude: vlastní zvuky a volba tónů stejné na PC i v telefonu — NASAZENO 3. 12. (migrace 20261203130208, web + iPhone a7d9ef94)

- **Proč:** Filip chce zvuky „synchronní“. Dosud ležely vlastní soubory jen v IndexedDB zařízení a volba tónů
  (vyplnění / SL / TP) v localStorage; čistá reinstalace iPhonu je mazala (3. 12. dvakrát).
- **Jak:** soukromý bucket `alert-sounds` (složka = uživatel) + tabulka `alert_sound_files` (seznam) +
  `live_sound_settings` (volba tří tónů). Migrace `20261203130208_live_sound_sync.sql`, RLS jen vlastní řádky.
  IndexedDB zůstává místní kopií (hraje hned a bez sítě). `lib/alertSoundSyncPlan.ts` rozhoduje, co stáhnout,
  nahrát a smazat; smazání si zařízení pamatuje („náhrobek“), dokud ho server nepotvrdí.
- **Pravidla:** zvuk z doby před synchronizací se nahraje (nic se nemaže); zvuk smazaný jinde zmizí i tady; alert
  s vlastním tónem z jiného zařízení si soubor dotáhne (přehrání nečeká déle než 2,5 s, jinak záložní tón).
  Hlasitost a zapnutí zvuku zůstávají na zařízení. Tón alertu byl synchronní už dřív (je v datech alertu).
- **Telefon:** list alertu nově nabízí vlastní zvuky a tlačítko + pro nahrání.
- **Limit iOS beze změny:** v oznámení při zavřené appce hraje výchozí zvuk (vlastní soubor nejde přibalit).
- **Změna pravidla:** test dřív hlídal, že `priceAlertSounds` nesahá na síť; teď smí jen do tohoto bucketu a tabulky.
- **Neověřeno:** skutečný přenos mezi zařízeními — po nasazení jsou tabulky i bucket prázdné, první zvuky se
  nahrají, až Filip otevře LIVE na PC. Migrace šla přes Supabase konektor (CLI uvízlo na systémovém okně macOS).

### 2026-12-03 — Claude: telefon — kříž po klepnutí na alert už nezmizel — NASAZENO 3. 12. (web + iPhone a7d9ef94)

- **Příznak (Filip):** klepnutí na alert nebo na jeho úpravu rozsvítí v telefonním grafu kříž, který už nezmizí.
- **Příčina (mechanismus reprodukován v telefonní simulaci, ne na zařízení):** po klepnutí prstem prohlížeč dodatečně
  pošle „myší“ události prvku pod prstem. Dotyk přímo do grafu si knihovna ohlídá, ale klepnutí na vrstvu NAD grafem
  (zvonek/čára alertu, tlačítko listu, který se mezitím zavřel) skončí těmito událostmi na plátně → knihovna to vezme
  jako najetí myší a rozsvítí kříž. Na telefonu ho pak nic nezhasne: myš „neodjede“ a klepnutí do grafu ho nezruší
  (v simulaci: myší událost → kříž svítí i po klepnutí do grafu a po 3 s).
- **Oprava:** `installCompatMouseGuard` (services/chartTouchCrosshair.ts) — 1,5 s po dotyku se myší události ke grafu
  nepustí; skutečná myš (iPad s trackpadem) projde. Jen telefonní rozvržení grafu.
- **Alerty — kontrola 3. 12.:** služba hlídá a hlásí, APNs odchází do ~0,5 s od spuštění (dnes 3 spuštění, vše `sent`).
  Kanál `web` končí `web-push-removed` (web push je zrušený, jen šum v outboxu). Po čisté reinstalaci zůstávají staré
  tokeny zařízení aktivní, dokud je Apple neoznačí `Unregistered` — každé spuštění se posílá na 3 tokeny.
- **Vlastní zvuky na telefonu:** u vyplnění / SL / TP jdou nahrát (⋯ → nastavení grafu, tlačítko +). U alertů telefonní
  list nabízí jen vestavěné tóny; nahrání je jen v dialogu na PC. Vlastní zvuk nikdy nezahraje v oznámení při zavřené
  appce (iOS umí jen zvuky přibalené v appce → `default`). Čistá reinstalace vlastní zvuky v telefonu maže.

### 2026-12-03 — Claude: Kopírka — leader v tabulce, MLL zbývá, poplatky, vlastní názvy, čipy v telefonu; oprava MLL z Rithmicu — NASAZENO 3. 12. (web + iPhone)

- Ověřeno z `[rithmic-diag] pnl` (Lucid, 3. 12.): `cash_on_hand` = RANNÍ hotovost (během dne se nemění),
  `account_balance` = ranní hotovost + uzavřený − poplatky + otevřený, `day_pnl` = uzavřený − poplatky + otevřený,
  `min_account_balance` během dne stojí. Proto MLL v liště/kopírce stál (Filip). Teď: zůstatek bez pozice = ranní
  hotovost + realizované po poplatcích, rezerva MLL = zůstatek − hranice (`lib/rithmicAccountMoney.ts`, bez
  `RITHMIC_CASH_INCLUDES_FEES`); bez známých poplatků se zůstatek/MLL neukazují (nikdy optimisticky).
- DLL zbývá = limit + P&L dne (zisk rezervu zvětší), ale NIKDY víc než MLL zbývá (lišta i kopírka; Filip).
- Kopírka: leader první řádek tabulky (bez přepínače, čip „leader“), sloupec „MLL zbývá“ (dřív „Rezerva DD“),
  v pruhu skupiny „MLL“ hned za DLL (nastavení v2 ho jednou doplní), nápověda „po poplatcích“ u denního P&L,
  vlastní názvy účtů z lišty LIVE. Jen zobrazení (INV-UI-01/03).
- Telefon: řádky účtů s čipy (`CopierPhoneAccountRow`) — leader první s korunkou, velký denní P&L po poplatcích,
  čipy pozice / DLL / MLL (žlutě pod 25 %, červeně pod 10 % limitu), proužek vlevo = stav; dlaždice jen u skupin
  nad 4 followery. Náhled `docs/reviews/img/kopirka-telefon-cipy-20261203.jpg` (v Documents, neverzováno).

### 2026-12-03 — Claude: čáry příkazů, alerty a poznámky „plavaly“ za grafem — NASAZENO 3. 12. (web + iPhone 3bfe97e1)

- **Příznak (Filip):** při posunu grafu nejsou pozice, čekající limit, alerty a další značky přilepené, jen graf dohánějí.
- **Příčina:** DOM vrstvy nad grafem se polohovaly přes stav Reactu nebo až v dalším `requestAnimationFrame`. Čáry
  příkazů měly přímé polohování jen na změnu rozsahu ČASU; svislý posun, tah cenové osy a automatické měřítko šly
  přes `pointermove` → rAF → setState, tedy o snímek až dva později. Alerty (`usePaneTracking`) jen přes stav.
- **Oprava:** `lib/chartPaintSync.ts` — primitiv série, který knihovna volá při každé změně i při kreslení plátna;
  v něm se poloha zapíše rovnou do stylu. Napojeno: čáry příkazů (pozice, limit, SL/TP), alerty, zprávy, poznámky
  v grafu deníku i dne. Stav Reactu dál jen dorovnává stejné hodnoty. Jen zobrazení, žádná změna příkazů.
- **Měření (lokální simulace, tah cenové osy ve 12 krocích, čára návrhu příkazu):** před opravou poloha zaostala
  v 5 krocích z 5 se změnou polohy, po opravě v 0 z 12 (poloha platí už v téže úloze jako událost).
- **Nativně kreslené věci** (position box, šipky plnění, čáry DLL/MLL, order flow) byly v pořádku — kreslí je graf sám.
- **Neověřeno:** alerty a poznámky okem (v simulaci nejsou), skutečný účet, iPhone.

### 2026-12-03 — Claude: hláška „Starší historie není dostupná“ svítila v LIVE trvale — NASAZENO 3. 12. (web c001a2e2; iPhone z 3bfe97e1)

- **Příznak:** žlutá hláška „Zdroj nepotvrdil celé požadované období historie“ v LIVE grafu, která nezmizela.
- **Příčina (doloženo logy):** graf se při otevření ptal na starší historii, dokud držel jen čerstvé svíčky a týden ze
  služby Rithmic teprve šel (stage „historie“). Konec dotazu byl mladší než 24 h → sklad svíček odpověděl 409
  `data-not-yet-historical` (všech 9 dotazů za 24 h), záložní `market-candles` vrátil období oříznuté na „teď − 24 h“
  → `validateHistoryPage` to správně odmítl. Chyba ale zůstala viset i poté, co služba týden dodala — mazala se jen
  dalším dotažením, tedy až na levém okraji o 7 dní zpět. Stejně se to chová, když služba načte jen část historie
  (2. 12. „načteno jen 1380 svíček“).
- **Oprava (jen zobrazení):** dotaz, jehož konec zdroj ještě nevydal (`historyNotYetPublished`), se neposílá; když se
  řada grafu prodlouží do minulosti, dřívější chyba se smaže (`clearError` + `historyError` ve workspace).
- **Neověřeno:** na skutečném účtu (závod jde vidět jen tam); testy pokrývají hranici 24 h a mazání chyby.

### 2026-12-03 — Claude: skutečné peníze účtu z Rithmicu (P&L po poplatcích, MLL/DLL) + účet 01 ukončen — služba 371b9105 NASAZENA, peníze NENASAZENO

- Diagnostika `[rithmic-diag]` (fc2a91cb, jen log) + oprava rozpočtu RMS z jiné session (ce882994, strop služby 400)
  nasazeny jednou instalací 3. 12. ~10:05 jako `release/20261203-service` (371b9105). Předání stará služba
  odmítala → `--uninstall` + instalace načisto (Filip potvrdil flat).
- Zjištěno z Rithmicu (Lucid): poplatky `rms_account_commission` NEPOSÍLÁ; sazba je v RMS 306 po produktu
  `commission_fill_rate` (MNQ/MES 0,50, NQ/ES 1,75 USD za vyplněný kus); 450 nese vyplněné kusy dne po
  instrumentu. MLL = `min_account_balance` (451/304; TEST012 48 000 při hotovosti 48 759), DLL = `loss_limit`
  1200 (302/304), auto-likvidace zapnutá. Ukončený účet RMS hlásí dál „active“ — Lucid ho ODEBERE ze seznamu
  účtů přihlášení (302). Účet 01 `LFE025-7UG73SJ2-TEST001` zmizel 3. 12. → služba pro něj nainstalovaná stála
  („nové vstupy STOJÍ“, ani zavření z appky) → `LUCID_ACCOUNT` v lucid.env = `LFE050-3PB7Y34E-TEST012`, reinstall.
- Peníze v liště (větev `feat/rithmic-account-money-20261203`, NENASAZENO): služba posílá v seznamu účtů
  `fees` (Σ kusy × sazba, null když chybí sazba — netipuje nulu), `cash`, `minBalance`, `lossLimit`; tep účtu
  pohledu nese `fees`. Appka: „Dnes“ = uzavřený P&L PO poplatcích + otevřený; v řádcích účtů „MLL x · DLL y“
  (zbývá vč. otevřené pozice); čáry DLL/MLL v grafu dostanou data. MLL = hotovost − hranice − poplatky
  (`RITHMIC_CASH_INCLUDES_FEES = false`, neověřeno, zda Lucid poplatky do `cash_on_hand` promítá průběžně —
  ověřit z `[rithmic-diag] pnl` po obchodu a případně přepnout). Vše jen zobrazení (INV-UI-01/03), nic
  nevstupuje do bran vstupu, kopírky ani day locku; `listAccountRiskSnapshots` beze změny.

### 2026-12-03 — Claude: kopírka Rithmic nešla zapnout — vyčerpaný rozpočet dotazů RMS; strop stálé služby 300 → 400 — PŘIPRAVENO ve větvi `fix/rithmic-service-budget-20261203`, NENASAZENO

- **Problém:** 3. 12. ráno ARM obou skupin odmítnut hláškou „limity RMS účtu ještě nejsou načtené — zkus zapnout za chvíli“, v logu služby nic. Týdenní rozpočet dotazů (`rms-query-budget-….json`) stál na 278. Stálá služba měla strop čtení 300 a čtení limitů jiného než výchozího účtu nechává rezervu 60 → ostatní účty četly jen do 240. Limity (platnost 7 h, jen pro aktuální přihlášení) účtů skupin TEST012–017 se tedy nenačetly a brána `accountBusy` blokovala až do pondělního resetu.
- **Proč rozpočet došel:** strop 300 vznikl pro jeden účet; od 1. 12. služba čte 7 účtů (po 6 h a po každém přihlášení), za 4 dny 11 startů služby a ukončený výchozí účet TEST001 čte na každé oznámení změny účtu. Přesný rozpad z logu nejde doložit (starší řádky bez času).
- **Oprava (rychlá, dnešní):**
  - stropy: čtení 300 (beze změny), **stálá služba 400** (`RMS_SERVICE_WEEKLY_CAP`), **ruční režim 450** (`RMS_QUERY_WEEKLY_CAP`, dřív 400) — rozdíl 50 je rezerva pro nouzové `lucid.sh zavirani` po zastavení služby; hodinové stropy přihlášení beze změny;
  - čtení limitů výchozího účtu nechává 20 pro přihlášení (`RMS_DEFAULT_ACCOUNT_RESERVE`), ostatní účty dál 60;
  - předání nástupci počítá proti stropu služby podle `ALWAYS`, ne podle stropu běžícího procesu;
  - brána zapnutí říká pravý důvod (vyčerpaný rozpočet se stavem a hranicí / nečitelný záznam / záznam z budoucího týdne) — jen text, blokuje stejně; nahlédnutí neutrácí;
  - log: vyčerpaná rezerva čtení, selhání zápisu rozpočtu, každé odmítnuté zapnutí s důvody, zapnutí s vyčerpaným rozpočtem.
- **Invarianty:** INV-ARM-01 (soubor bran beze změny), INV-DEFAULT-02, INV-RISK-01 (limity dál ≤ 7 h a per přihlášení), INV-BRAKE-01/03 a INV-TRAD-09 (rezerva ručního zavírání zůstává), INV-UI-01/03. `copier-design-critic`: návrh — varianta bez ruční rezervy OPRAVIT PŘED COMMITEM, s rezervou OK S VÝHRADAMI; hotový diff OK S VÝHRADAMI (výhrady zapracovány).
- **Známé / odloženo do plného řešení:** méně dotazů (číst po přihlášení a na oznámení, ne po 6 h; dotaz 304 jednou pro všechny účty; nečíst ukončený výchozí účet), ukazatel rozpočtu v appce, historie týdnů (čas nulování čítače u Rithmicu je NEOVĚŘENÝ — 450 týdně stojí na předpokladu týdenního nulování), `--close-only` čte limity z nouzové rezervy, brána ARM nehlídá zbývající platnost limitů. Do pondělí zbývá ostatním účtům ~58 čtení sdílených s TEST001 — vyhnout se opakovaným restartům.
- **Ověření:** tsc 0, 4656 testů zelených. Proti brokerovi neověřeno; nasazení = přeinstalace služby (Filip, bez pozice), nejlépe jednou instalací s větví diagnostiky účtů `feat/rithmic-account-diag-20261203`.

### 2026-12-03 — Claude: ekonomické zprávy v LIVE grafu (PC) — NASAZENO 3. 12. (web)

- **Proč:** Filip chce vidět plánované zprávy přímo v grafu, aby nešel do obchodu těsně před NFP apod.
- **Zdroj:** týdenní soubor Forex Factory (`nfs.faireconomy.media/ff_calendar_thisweek.json`) — zdarma, neoficiální,
  jen aktuální týden (soubor na příští týden vrací 404), bez skutečných hodnot po vydání. Čte ho `api/news-calendar.ts`
  (jen USD, hodinová cache na CDN → pár desítek dotazů na zdroj denně, žádný cron, žádná tabulka). Appka si poslední
  známý týden drží v zařízení (`at:live:news-calendar`), výpadek zdroje značky nesmaže.
- **Co je vidět:** svislé čárkované čáry v čase zprávy (i v budoucnu za poslední svíčkou), značka u osy (štítek s časem /
  jen název / ikonka se sloupky dopadu / tečka), karta po najetí (odhad / minule), odpočet v liště 30 min předem,
  pruh nad objednávkou 15 min předem. Nastavení v „Automatika grafu“: čáry zap/vyp, filtr důležitosti, vzhled značky.
- **Jen zobrazení (INV-UI):** nic z toho příkaz neblokuje ani nepovoluje; jádro kopírky se nedotklo.
- **Pasti:** poloha značky se zapisuje přímo do stylu při změně rozsahu grafu (přes stav Reactu byla o snímek pozadu).
  Budoucí část osy grafu běží spojitě po kroku svíček a přestávku burzy nepřeskakuje — značka se řídí stejným
  výpočtem, aby seděla pod časem na ose; po přestávce se srovná podle nových svíček. Krok svíček = nejčastější
  rozestup (živá svíčka ho jinak zkreslí).
- **Náhled:** `live-news-sim` (port 4204); `?zpravy=sim` jen ve vývojovém serveru dá smyšlený rozvrh kolem „teď“,
  bez něj zkušební server čte skutečný týden.
- **Ověření:** celá sada 4649 testů, typy a build před pushem; produkční `/api/news-calendar` vrací tento týden
  (23 událostí USD). V přihlášené produkční appce okem neověřeno. iPhone to nemá (telefonní graf vrstvu nekreslí).
- **Telefon (3. 12. odpoledne):** značky i v telefonním grafu (`LivePhoneChart`), podle Filipa BEZ štítku u pravého
  okraje a bez odpočtu — zprávy jen tam, kde v grafu opravdu jsou; značky nahoře (dole je kryje lišta Prodat/Koupit),
  karta na klepnutí. iPhone nainstalován z místního commitu 18a3a9b2 (čistá reinstalace). Web s touto částí čeká na push.
- **Oprava polohy:** `logicalToCoordinate` umí jen celé indexy (pro necelý vrací 0) → zpráva uvnitř svíčky (14:30 na
  1h grafu) skákala na levý okraj; teď se dopočítává mezi sousedními svíčkami. Chyba je v produkci do pushe 18a3a9b2.
- **Štítek u pravého okraje** (nejbližší zpráva mimo záběr) Filip nechce ani na PC — odebrán úplně (3. 12.).
- **Chybí:** cinknutí před zprávou, jiné měny než USD, živé headlines (zdarma spolehlivě nejsou).

### 2026-12-03 — Claude: kříž v LIVE na PC ujížděl při nové svíčce — NASAZENO 3. 12. (web)

- Příčina: LIVE graf při nové svíčce dojíždí k odstupu 10 svíček plynulým
  posunem (`lib/liveChartFollow.ts`, 240 ms). Kříž na PC stojí na pixelu
  myši a přichytává se ke svíčce pod ní, takže během posunu ujížděl a
  přeskakoval (v simulaci LIVE 470–476 px, čas 08:05 → 08:08 při stojící
  myši). Oprava kříže od Gemini (a1b77525, přepočet při ticích) tohle
  nepokrývala; Backtest posun nemá, proto tam chyba nebyla vidět.
- Oprava: `mouseOverChart` — myš (hover: hover, pointer: fine) nad grafem
  nebo jeho kořenem `[data-total-bars]` → posun naráz o celé svíčky jako
  TradingView, kříž zůstane stát a změní se jen čas na ose. Telefon a myš
  mimo graf posouvají dál plynule.
- Dva grafy (Filip 3. 12., levý 1m blbnul, pravý 5m ne): synchronizace kříže
  dělala ozvěnu — tick v levém poslal čas do pravého (`setCrosshairPosition`),
  pravý ho zaokrouhlil na začátek pětiminutovky a jeho událost (už mimo
  `crosshairSyncing` mikroúlohu) ho vrátila do levého přes myš → kříž s
  každým tickem přeskakoval o svíčku. Oprava: `mouseOverChart` (přesunuto do
  `services/chartCrosshairPrecision.ts`) — `chartWorkspaceSync` graf s myší
  nepřepisuje a `handleExactCrosshairSync` ho ignoruje. Simulace: 20 s bez
  přeskoku (dřív každý tick).
- Neověřeno na ostrém LIVE grafu; pokud kříž skáče i mezi novými svíčkami
  (při běžných ticích), je to jiná příčina. Pozorováno v simulaci: při nové
  svíčce popisek času projde např. 08:36 → 08:37 → 08:43 → 08:37 během
  ~60 ms; všechny zápisy z `crosshairMove` knihovny, tj. časová osa grafu
  je na 1–2 snímky jinde (nejspíš krátký návrat výchozího pravého okraje
  6 svíček nebo osa budoucnosti `futureAxisTimes`, která se posune až s
  React daty). Existovalo i před touto změnou — nevyšetřeno do konce.

### 2026-12-02 — Claude: kopírka Rithmic — falešný „cizí příkaz“ u dílčího vyplnění (noha bez vazby) — NASAZENO 2. 12. (služba 386c0a19; web + iPhone 59574ca4)

- **Problém:** 2. 12. 15:59:05Z se leader TEST015 (Sell 4 se serverovým bracketem) vyplnil ve 4 dílčích plněních. Rithmic po každém založil pár SL+TP a nová noha přišla nejdřív jako `ORDER_RCVD_FROM_CLNT` bez `originalBasketId` (typ `BRACKET:TARGET_AND_STOP_STATIC`, bez značky). Vazba dorazila až další zprávou, 0–28 ms později (80 noh v žurnálech 26. 11.–2. 12.). Kopírka v té mezeře vyhlásila `leader-foreign-order` a vypnula se. Follower by v tom případě dostal `follower-foreign` a už by se sám nezavřel.
- **Oprava:** LocalExec značí `bracketLegUnlinked` u zpráv s typem `BRACKET:*_STATIC`, bez značky a bez vazby. Kopírka (`legCandidate`) dá takové noze 1 s na spárování, ale jen s kontextem:
  - čerstvé (±10 s) vyplnění vlastního vstupu s ochranou na opačné straně (v žurnálech platí pro všech 80 noh);
  - nohy bez vazby nepřesahují 2× vyplněné kusy;
  - z nohy se nic nevyplnilo.
  Jinak, i po lhůtě, jde o cizí příkaz jako dřív.
- **`resolveLegCandidates`** běží při každém vyhodnocení, i za vypnuté kopírky: spárovaná noha = vlastní; zmizelá nebo vyplněná bez vazby = cizí (žádná tichá ztráta).
- **Během lhůty** se follower sám nezavírá a posun SL/TP followera s nespárovanou nohou je rozpor (ne minutí nohy).
- **Oponentura copier-design-critic:** návrh nejdřív BLOKUJE (filtr podle Limit/Stop by nohu nechytil — v první zprávě je `Unsupported`); hotový diff OK S VÝHRADAMI.
- **Známé výhrady:**
  - cizí vstup s bracketem `*_STATIC` z R|Traderu do 10 s po vlastním vyplnění může dostat lhůtu ≤ 1,25 s (pak incident s textem o noze);
  - `fill.at` je čas brány, `now` hodiny Macu (okno ±10 s);
  - konec dne při kandidátovi dořeší až `closeAfterLeader`;
  - `cancel` nohy leadera při rozdělených nohách followera = skip (starší mezera).

### 2026-12-02 — Claude: ceny MNQ bez BBO + cena pro příkazy podle účelu (Rithmic) — NASAZENO 2. 12. (služba 94cd8fc4; web + iPhone 59574ca4)

- **Problém:** při otevření US (15:30) se svíčka na desítky sekund zastavovala. Měření ve `service.log`: cena burza → Mac p50 10–15 s, max 33 s (stejně i v jiný den). Mac to nebyl: fronta TCP 0, CPU ~16 %, Wi-Fi −30 dBm, ping na bránu 20–30 ms. Spojení cen (rprotocol-de) přeneslo jen ~0,5–0,9 MB/s a ~96 % zpráv MNQ bylo BBO (obchodů ~276/s z ~6 700 zpráv/s).
- **Oprava (kostra od kolegy, dokončil Claude):** MNQ se odebírá jen s obchody (`subscribeMarketData(..., 1)`, NQ už tak bylo). Do `service.log` přibyl čas (UTC), nejdelší mezera mezi obchody a zpoždění smyčky Node.
- **Pojistka zpoždění:** poslední obchod dorazil o > 5 s později, než vznikl na burze → cena pro příkazy se nebere. Chybějící čas burzy i brány = zpoždění neznámé = stejné jako velké.
- **Cena podle účelu** (`ServerPriceUse` v `localExec.ts`, oponentura copier-design-critic 2. 12.). Stáří se měří časem burzy:
  - vstup a posun čekajícího vstupu ≤ 5 s;
  - ochrana ≤ 30 s, odebrání z pozice (`reduceOnly`) také — riziko snižuje (2. kolo oponentury, N1);
  - začátek vícekrokové ochrany (výměna nohy za pár, posun víc noh) ≤ 15 s, aby cena nezestárla uprostřed;
  - kontrola uprostřed rozjeté ochrany ≤ 120 s BEZ pojistky zpoždění — pokryje i nejhorší výměnu u víc kusů (zrušení ≤ 10 s, potvrzení 1,5 s, čtení příkazů ve frontě ≤ 10 s; 2. kolo, N2). Výpadek spojení cen uprostřed dál končí incidentem (graf se při výpadku nuluje), jako před touto změnou.
- **Proč dvě kontroly:** kontrola uprostřed dřív mohla po zrušení SL vrátit null a nechat pozici bez SL. Ochrana na špatné straně trhu = okamžitý výstup, ne nové riziko. Zavření pozice a zrušení příkazu cenu nepotřebují (INV-BRAKE-03).
- **Částečné zavření:** jen z čerstvého obchodu (≤ 3 s) + 8 ticků skrz trh. Žádná odvozená nabídka/poptávka z agresorů; `serverQuote` služba nezapojuje.
- **Známé:**
  - příznak `feed` = cena pro ochranu, takže při zpoždění > 5 s bliká v deníku rozpracovaná svíčka (LIVE graf ne);
  - na klidném trhu (> 30 s bez obchodu) služba hlásí stojící ceny, dřív to drželo BBO;
  - followeři čtou cenu až po leaderovi a znovu se svými limity: na klidném trhu může leader projít a follower čistě odmítnout → `follower-mismatch` (bez dorovnávacího obchodu) — očekávané chování;
  - mimo tuto změnu: posun holého vlastního Limitu nemá kontrolu ceny (přes trh = okamžité plnění); na skutečném účtu ho brzdí povinný SL;
  - zbytkové zpoždění při open s bits=1 je NEOVĚŘENÉ — první open po nasazení změří nová diagnostika.
- Nasazení = přeinstalace služby (spouští Filip, bez pozice).

### 2026-12-02 — Claude: kopírka Rithmic — posun SL/TP u followera vyplněného po částech — NASAZENO 2. 12. (služba 7923c29d)

- Naostro 2. 12. (skupina LFE025 → LFE050 ×2): leader se vyplnil naráz (1 pár SL/TP), follower po částech 6+1+1 →
  Rithmic (`TARGET_AND_STOP_STATIC`) založil pár ke KAŽDÉ části. Posun TP/SL leadera = `follower-mismatch` incident +
  vypnutí (kopie hledala právě jednu nohu). Riziko žádné (follower měl SL celou dobu), ale každé dílčí vyplnění
  followera rozbilo správu kopie.
- Oprava (`copierTranslate.ts`): posun jediné nohy leadera → u followera `move-legs subset` přes VŠECHNY nohy role
  spárovaného vstupu (s cenami v `expect`). Jen když vstup followera už nepracuje a jeho bracket je `protected`;
  jinak dnešní rozpor (incident). Noha leadera se páruje vždy přes vstup, ne přes přímou vazbu z dřívějšího posunu.
  Jediná noha u vstupu, který se ještě plní, je nově taky rozpor (dřív tichý posun, další část by měla starý SL).
- Invarianty: INV-DIVERGENCE-01, INV-OUTBOX-01, INV-DEFAULT-02, INV-BRAKE-01/02. `copier-design-critic` 2 kola:
  1. kolo OPRAVIT PŘED COMMITEM (P2-1 subset neuvidí budoucí nohu, P2-2 přímá vazba) → opraveno; 2. kolo OK S
  VÝHRADAMI (jediná noha s pracujícím vstupem) → opraveno.
- Mimo rozsah / provozní poznámky: `move-legs` kontroluje stranu trhu a vzdálenost (jednoduchý `move` ne) → může dát
  planý incident u SL na 1 tick; leaderův `move-legs subset` (jen s `multiEntry`, v live vypnuto) followera nemapuje
  přes vstupy — vyřešit před zapnutím víc vstupů; zrušení jediné nohy leadera u followera s víc nohami = skip.
  Že je ochrana po dílčích vyplněních naostro `protected` (podmínka opravy), ověří až první skutečný obchod.
- Testy 4613 zelené (13 nových, 9 bez opravy padá), tsc 0. Falešný server dílčí vyplnění neumí (dluh).

### 2026-12-01 — Claude: měření času příkazů (služba + appka) — NASAZENO 1. 12. (d4f30533)
- **Proč:** Filip v 15:40 z telefonu: posun SL a vstup „trvá hrozně dlouho“. Z deníku notifikací: Rithmic vyřídí
  příkaz za 1–10 ms, telefon ↔ Mac ~55 ms, ale potvrzení brána Rithmicu → Mac po otevření US trhu 0,5–0,7 s
  (jindy ~60 ms) a cena p95 až 1,5 s. Čas ťuknutí → služba se nikde nezaznamenával.
- **Co (be29b5ae, sloučeno nad 09190e4e):** služba 3 s po odpovědi vypíše `[příkaz] <zařízení> <op>: … · ve službě N ms ·
  potvrzení Rithmic → Mac p50/p95/max` (notifikace mimo snímek od příjmu příkazu; i cizí plnění). Appka (hook)
  pošle `commandMetric` → `[měření] příkaz …: odpověď / ve službě / čára` (měří od volání `measure()`, tedy po
  bránách UI; „čára“ = příchod stavu, ne vykreslení; síť telefon ↔ služba = odpověď − ve službě). Odvolané zařízení
  nic, strop 30/min na spojení. Nové měření i u move-legs z čipu, replace-entry a reduce.
- **Oponentura:** `copier-design-critic` OK S VÝHRADAMI (nic neblokuje); výhrady 1–2 opraveny. Mimo diff k lístku:
  když `execute` vyhodí, služba nastaví `uncertainWrite`, ale klient dostane `sent: false` (možná falešná jistota).
- **Nasazení:** iPhone potřebuje nový build (bundl), web pushem, služba flat + reinstalace.

### 2026-12-01 — Claude: každý účet přihlášení samostatně + nové účty automaticky (Rithmic) — NASAZENO 1. 12. (09190e4e)

- **Proč:** Filip chce v liště LIVE vybírat mezi všemi Lucid účty (jedno přihlášení) a obchodovat na každém zvlášť;
  nově koupený účet se má objevit sám. Do teď služba obchodovala jen nainstalovaný účet, další jen jako follower kopírky.
- **Co:** instalace `LUCID_ACCOUNTS=all` (konfigurace `allAccounts`) = každý účet přihlášení obchodovatelný se stejným
  stropem/SL; instance vzniká před přihlášením (tabulka čísel) nebo v háčku brokera `onAccounts` před výchozím stavem;
  appka si volí účet pohledu (`{view}`), příkaz nese `account` a služba ho ověří proti pohledu; leader skupiny kopírky
  libovolný účet; účet s kopií řídí kopírka (zavření přes ni), jinak samostatně s bránou `soloProblem`; limity RMS po
  účtech s rezervou rozpočtu; „Načíst účty“ (jen Mac, v klidu) = seznam 302 a nové přihlášení jen při změně.
- **Oponentura:** copier-design-critic 5× (návrh BLOKUJE→§27, diff 3 kola OPRAVIT, finál OK S VÝHRADAMI — opraveno);
  detail docs/reviews/rithmic-copier-design-20261129.md §26–30. Codex ne (nemá předplatné).
- **Bez `LUCID_ACCOUNTS=all`** služba směruje jako e954fefc. Stav účtu u RMS se jen loguje (hodnota u Lucidu neměřená).
- **Neověřeno:** proti brokerovi; zapojení služby jen kontroly textu zdrojáku.

### 2026-12-01 — Claude: kopírka Rithmic spojená do stálé služby (fáze 2) — NENASAZENO
- **Proč:** Filip koupil druhý Lucid účet (`LFE050-…-TEST012`) pod STEJNÝM přihlášením. Nasazená služba (8013d32b) by
  po příštím přihlášení / obnově spojení viděla 2 účty a zablokovala z appky i zavírání (`accountWriteProblem` chtěl
  přesně jeden účet relace) — do nasazení: při problému zavírat v R|Traderu / Tradesea.
- **Co:** větev `claude/rithmic-copier-int-20261201` z origin/main = kopírka (d68cafbd..0ba489c5) + integrace:
  konfigurace stálé služby má `followers` (instalátor je píše z `LUCID_FOLLOWERS` v lucid.env, změna = potvrzení
  a jen při klidné kopírce); zápis po účtech podle jména (další účet relace nic neblokuje); nainstalovaný účet dostává
  číslo jako první (`preferAccount` — starý záznam ochrany zůstane u něj); neověřená identita = zástupné jméno, nikdy
  „první účet“; nouzové zastavení vypne kopírku (generace při zapnutí); jediný vlastník rušení kopií (zastavení =
  kopírka, pád = instance followera); konec běhu a předání přes leadera + followery + kopírku.
- **Oponentura:** jen `copier-design-critic` (Codex Filip nemá) — návrh OPRAVIT PŘED COMMITEM (8 nálezů, vše
  opraveno, `docs/reviews/rithmic-copier-design-20261129.md` §22–23). tsc čistý, 4569 testů zelených.
- **Neověřeno proti brokerovi** (Rithmic Test uživatele odmítá od 27. 11., `13 permission denied` → psát podpoře);
  první ostrý běh na Lucidu = 1 MNQ, násobek ×1. Nasazení: flat leader → kanonický checkout ff na commit →
  `LUCID_FOLLOWERS` → instalátor (Filip, TTY) → web push (Filipův souhlas).

### 2026-12-01 — Antigravity: LIVE horní lišta, účty a tlačítko zastavení (web NASAZEN)
- **Tlačítko zastavení (`Zastavit obchod`):** přesunuto jako kompaktní `34×34` ikona `Ban` nativně dovnitř levé nástrojové lišty pod hvězdičku (`CandleKitTradeChart.tsx` slot + `RithmicLiveChart.tsx`), takže se zasouvá s lištou. Při čekání nebo pádu grafu zůstává záložní portál na `document.body` (`INV-UI-02`), stav „Obchod zastavený“ + „Povolit obchod…“ sedí odděleně vpravo dole (`INV-UI-01`, `critic P2-1`, `P2-4`).
- **Štítky účtu:** odstraněn štítek `SKUTEČNÝ ÚČET` (PC) i `ŽIVÝ ÚČET` (mobil — živý účet se dál nikdy netváří jako simulace/test); chybové a omezující stavy (`odpojeno`, `jen čtení`, `jen zavírání`, …) zůstávají.
- **Výběr účtu (`LiveAccountBar.tsx`):** loga propfirem přes `FirmMark`, chytré zkracování broker ID (`LFE025 · TEST001`) a vlastní přezdívky sdílené mezi zařízeními přes `user_chart_profiles.accountAliases` (`lib/liveAccountAliases.ts`, `chartProfile.ts`, `chartProfileSync.ts`, bez DB migrace; skutečné ID zůstává v tooltipu i v podtitulku řádku).
- **Vzhled B1 (Minimal + Spring Pop):** užší popover (`336 px`), pružinové otevírání/zavírání a plynulý přepínač `Účty / Skupiny` přes `framer-motion`; odstraněna spodní věta i texty „samostatný účet · obchoduje graf“.
- **Ověření:** `npm run typecheck` čistý, `npm test` (437 passed / 1 skipped souborů, 4475 passed / 1 todo testů), `npm run build` čistý, vizuálně ověřeno na localhostu.

### 2026-12-01 — Claude: služba doplňuje mezery v order flow z historie (NASAZENO 8013d32b)
- **Proč:** Mac spal 30. 11. 16:37 – 1. 12. 06:47 → bubliny chyběly. Noční archiv při stálé službě historii nestahuje
  (druhé přihlášení), takže mezeru dotáhne služba SVÝM spojením k historii (206 tick replay + 202 minutové svíčky).
- **Bezpečnost (critic 3 kola, OK):** jen bez pozice, příkazů a bracketů, bez nejistého zápisu, 30 s po zápisu, ne při
  jiném čtení historie; podmínky znovu po odpovědi. Vloží se jen minuty, jejichž objem sedí se svíčkou ±1 % (prázdná
  minuta bez svíčky jen v zavřeném trhu); rp 7 = platné prázdné okno; utnutá odpověď se nevkládá. Trvalý strop
  800 žádostí/den (`orderflow-gapfill-<instance>.json`) + 240/h, odmítnutí typu permission/limit = stop a vyčerpaný den
  na disku, chyby = odstup 2→60 min, vadné minuty 3 pokusy (reset po 6 h). Jen zobrazení (INV-UI-*).
- Minuty z historie mají v jsonl `h:1` → archiv je bere jako pokryté, ale bubliny jako PŘIBLIŽNÉ (ne exactBubbles).
- Známé (P3, vědomě): LIVE graf přibližné bubliny neodliší od přesných; okrajové minuty (xx:59, 14:30) se svíčkou
  často nesedí → zůstanou díra; souběh s `recentHistory` spuštěným během už běžícího okna.
- Ověřeno naživo po přeinstalaci: noc se doplňuje ~90 min/min, okna 10/10 ověřena.

### 2026-11-30 — Claude: první ostrý den stálé služby — opravy z provozu (NENASAZENO do odsouhlasení)
- **Planý incident u dílčího vyplnění:** Limit 4 MNQ vyplněný 1+1+1+1 (a 3+2+1) → Rithmic založí pár SL+TP ke každé
  části; `bracketState` chtěl přesně 1 nohu na roli → `bracket-legs-missing`, blokace vstupů (2× potvrzeno ručně, pozice
  byla krytá). Oprava: ochrana po PÁRECH (`linked_basket_ids`) + součet proti expozici; osiřelá noha, noha na straně
  vstupu nebo neznámé role = incident dál.
- **Telefon na 5G:** mrtvé spojení po přepnutí sítě se zahazovalo až po 30 s → teď 8 s (místní čas přijetí), po
  návratu do appky zkušební lhůta 1,5 s; karta „Telefon je odpojený od Macu“ ≠ „Rithmic je odpojený“.
- **Ráno přeinstalováno** se `--max-quantity rms --sl nepovinny --features bareAdd` (rychlá lišta posílá Market bez SL).
- **Ochrana po párech přísně:** noha bez dohledatelné sestry = „pár nejde ověřit“ (žádné párování podle zbytků). Naostro
  mělo všech 14 noh 30. 11. vazbu i typ; kdyby řádky snímku po restartu vazbu nenesly (NEOVĚŘENO), pozice o víc párech
  po restartu služby skončí planým incidentem (fail-closed). Telefon: dva hraniční případy časování (jediný starý tep
  v popředí; čekající příkaz během návratu) prodlouží mrtvé spojení až o 8 s — výsledek příkazu pak „neznámý“.
- **Známé otevřené (už před opravou, Codex 30. 11.):** Flatten během dílčího plnění může minout pár pozdější části;
  obrácení pozice cizím příkazem (směr pozice vs. bracket); částečné zavření/přikoupení u vstupu s víc páry služba
  odmítne (fail-closed), telefon ho přesto nabízí; nejistý příkaz s nezapsaným deníkem po přepojení zmizí.

### 2026-11-29 — Claude: fáze 2 v3.1 — stále připravený obchod bez terminálu (NAINSTALOVÁNO 21:08, 544ca1df)
- **21:08 Filip nainstaloval** `com.alphatrade.rithmic-service` na 544ca1df: služba drží zámek účtu, běh `running`,
  „obchod připravený · strop 3 ks · SL povinný“, zastavení vypnuto, služba čtení odinstalovaná. Kanonický checkout
  NEPOSOUVAT bez nové instalace (služba by zastavila nové vstupy). První ostrý obchod na Lucidu zatím neproběhl.
- **Rozhodnutí Filipa 29. 11.:** žádný souhlas, věta ani Touch ID — účet je pořád připravený, příkaz odejde jen
  kliknutím v appce. Souhlas nahrazuje konfigurace od instalátoru (`trading-<instance>.json`: účet, strop výchozí 3,
  povinný SL, neověřené funkce vypnuté, nainstalovaný commit) a nouzové zastavení (`haltTrading.ts on|off`).
- Služba `com.alphatrade.rithmic-service` (launchd, `--always-trading`) nahrazuje službu čtení. Instalace JEN člověk
  v terminálu: `scripts/rithmic/install-rithmic-service.sh` z kanonického checkoutu (TTY, změna rizika chce „ano“,
  běžící služba jen přes řízené předání mimo pozici, úspěch až po ověření nástupce).
- Větev `claude/tick-history-probe-20261127` (worktree orderflow-design), commity 246b2a90…ee7d528f. Oponentura:
  critic OK (po 6 kolech), Codex 6 kol (P1 postupně 7→5→6→4, čím dál užší) — 7. kolo běží. Návrh a celý seznam
  oprav: docs/reviews/rithmic-service-no-terminal-design-20261128.md („Fáze 2 v3.1“ a navazující odstavce).
- **Pro agenty:** stálý režim na Rithmic Test záměrně nejde → první ostré ověření je až na Lucidu. Instalátor nespouštěj
  (TTY, rozhoduje Filip). Při nainstalované službě `lucid.sh` jde jen `zavirani` a jen když služba neběží.
- **Tlačítko zastavení v appce (PC):** „Zastavit obchod“ na pevném místě vlevo dole, „Povolit obchod…“ jinde
  s dialogem a potvrzenou generací (jen Mac); karty stavu na PC i telefonu (telefon bez tlačítka — rozhodne Filip).
- **Otevřené (chce změnu služby = novou instalaci):** služba nerozesílá změnu zastavení ze souboru (terminál) ani
  dopsání čekajícího zastavení; `closeBlocked` jen v hello. UI tím selže bezpečně (starý stav do přepojení).
- Zbývá dál: rotace tokenu skutečného účtu, provoz (část I), ověření zrušení zbytku částečně vyplněného vstupu.

### 2026-11-28 — Claude: skutečný účet jen z jednoho checkoutu (krok 2 jinak) + smyčka přihlášení čtení
- **Krok 2 fáze 2-0:** přesun trvalého stavu na pevnou cestu Codex zablokoval (na maketě: se zachovaným záznamem ochrany
  opakovaný Flatten nic neodešle, s prázdným odešle nové zavření — ztráta stavu mění nouzové zavření). Filip zvolil
  jednodušší cestu: skutečný účet (obchod i zavírání) jen z `~/alphatrade-worktrees/rithmic/scripts/rithmic`
  (`services/rithmic/serviceCheckout.ts`, kontrola v `devTradeServer.ts` před zámkem i přihlášením, `lucid.sh`,
  `grantLiveTrading.ts`: vydat jen odtud, odvolat odkudkoli). Na main 6b8d3fd8, critic OK s výhradami (opraveno).
  Stav nikde jinde neležel (ověřeno). **Pro agenty: odvolání souhlasu je teď globální, ne jen pro vlastní checkout.**
- **Smyčka přihlášení:** 28. 11. večer Rithmic nepotvrzoval kontrakt MNQ, čtecí služba skončila chybou a launchd ji
  každých 30 s spouštěl znovu (každý start nová přihlášení), až Rithmic přihlášení odmítl (`13 permission denied`).
  Přihlášení cen a historie mají teď vlastní trvalé okno 24/h (298efa6f). Služba čtení stojí; 29. 11. 15:00 ji spustí
  naplánovaná úloha (jeden pokus, při chybě `launchctl bootout`).
- **Krok 1** (záznam běhu, kernelový zámek, potvrzení se shownBlockedId) je přenesený na aktuální main, jen lokálně.

### 2026-11-28 — Claude: krok 1 fáze 2-0 po pěti kolech Codexu (gpt-6.2-astra) a oponentuře — opravy
- Codex 1. kolo BLOKUJE (13 bodů), 2.–5. kolo BLOKUJE s užšími nálezy; copier-design-critic po každém kole, poslední verdikt **OK** (5. kolo jen delta).
- **Zámek** je teď kernelový: `O_EXLOCK|O_NONBLOCK` (0x20) na stabilním `service-*.flock`, který se nikdy nemaže; `service-*.lock` (PID+boot) jen informační, zapsaný atomicky po získání zámku, smazaný při konci (jen svůj). Přechod: jednořádkový obsah starší verze s živým PID = nespouštět. Převzetí přejmenováním a kontrola každých 5 s odstraněny.
- **Potvrzení na skutečném účtu** nese `shownBlockedId` (randomUUID procesu + pořadí výskytu blokace z vykreslení, na kterém se kliklo); bez něj / s jiným = odmítnuto před jakýmkoli uvolněním. Incident z minula drží LocalExec jako lepivou blokaci (`holdBlock`); trvalé potvrzení: spojení → disk → `holdBlock(null)` → obecné ack. Ack nesmaže značku výměny, když v tomto běhu běží výměna/dělení.
- **Posouzení konce i předání** (`lucid.sh obnovit`): broker `unsettledPositions` na VŠECH kontraktech účtu (neznámé množství, nenulová živá, nenulový řádek snímku, dopočet ≠ 0/neznámý, vyplněno bez exekuce, dohledávaný příkaz) + 5 s od posledního zápisového rámce na drátě (`performance.now()`).
- **Záznam běhu**: fsync souboru i složky, úplné zápisy; zavírání rovnou `running`; před povolením zápisů nový zápis po chybě; konec přepíše jen vlastní záznam; rozbité časy / `ended-exposed` bez incidentu = `invalid`; výslovná expozice má přednost. Čtení nemění ani značku výměny ochrany.
- Instalátory (`install-rithmic-read.sh`, `install-orderflow-sync.sh`) odmítnou checkout bez O_EXLOCK; boot v instalátoru jen při dvou známých hodnotách.
- **Nasazení**: web dřív než služba (bez `shownBlockedId` nová služba na skutečném účtu nic nepotvrdí); vše staré zastavit (`pgrep -fl 'devTradeServer|orderFlowBackfill|backfill.mjs|orderflow-sync.mjs'` = nic), pak čtení, ověřit zámek, pak sync. Postup, zbytková rizika (F_FULLFSYNC, porucha disku při zavírání) a nálezy mimo rozsah (legsUncertain bez karty, replace-entry, pendingResize, verze předání) v docs/reviews/rithmic-service-no-terminal-design-20261128.md.
- Typecheck 0 chyb, celá sada 4357 prošla. Proti Rithmic Test ani Lucidu NEOVĚŘENO. Jen lokální commit ve worktree orderflow-design, nic pushnuto ani nasazeno; Codexův verdikt k posledním opravám (5. kolo) zatím BLOKUJE na stav před nimi.

### 2026-11-28 — Claude: příprava fáze 2 služby bez terminálu — záznam běhu, zámek, ukončení (krok 1 z 2-0)

- Proč: launchd má jednou spouštět i obchodní službu; dnes start nepoznal pád v obchodě a SIGTERM/zavřený terminál
  se bral jako čistý konec. Návrh + 3 kola oponentury (copier-design-critic: návrh OPRAVIT PŘED STAVBOU → diff
  OPRAVIT PŘED COMMITEM → po opravách OK) v `docs/reviews/rithmic-service-no-terminal-design-20261128.md`.
- Postaveno (`services/rithmic/serviceLock.ts`, `serviceState.ts`, zapojení v `devTradeServer.ts`):
  - zámek „PID + boot Macu“ s výlučným převzetím (dřív dva starty nad mrtvým zámkem prošly oba; PID po restartu Macu blokoval start);
  - trvalý záznam běhu `run-<instanceKey>.json`: pád obchodu/zavírání v běhu nebo konec s rizikem = BLOKUJÍCÍ
    incident `previous-run-unsafe`, který přežije restart a smaže ho jen potvrzení na Macu, když karta ukazovala
    právě jeho, se spojením (INV-DEFAULT-03);
  - neúspěšný start (překlep věty, Ctrl+C na výzvě) incident nezakládá;
  - SIGHUP se obsluhuje;
  - riziko se posuzuje před odpojením;
  - čtení záznam ochrany neukládá.
- Přesun stavu na pevnou cestu = krok 2 (migrace s manifestem, souhlas se nemigruje, token pro každou instanci) — nezačato.
- Testy 4344+ zelené, typecheck čistý. Na Rithmic Test ani Lucidu NEOVĚŘENO; commit jen lokálně, nenasazeno.
  Nasazení: nový `devTradeServer` vždy spolu s `install-orderflow-sync.sh` (starý zabalený stahovač nový zámek nepřečte, selže bezpečně).

### 2026-11-29 — Claude: kopírka pro Rithmic (fáze A: víc účtů jednoho přihlášení) — postavena, NENASAZENA

Zadání Filipa: víc účtů pod Lucidem, pak Tradeify a další propky; násobek u každého followera; kopírovat vše
(vstupy, SL/TP, posuny, přikupování, zavření). Návrh `docs/reviews/rithmic-copier-design-20261129.md`
(princip, brány, hlídač, INV-* a sekce 13 s odpověďmi na oponenturu). Větev `claude/rithmic-copier-20261129`
ve `~/alphatrade-worktrees/rithmic-copier`, nepushnuto.

- **Princip:** kopíruje se PŘÍKAZ z appky, ne události brokera. Leader (účet grafu) první přes svůj `LocalExec`,
  pak followeři souběžně přes VLASTNÍ `LocalExec` na stejném přihlášení (množství `floor(q × násobek)`, strop).
  Párování přes čísla příkazů z výsledků rozeslání; follower má vlastní `clientId`/značky. Brzdy (`flatten`,
  `cancel`) najednou a mimo frontu; ostatní jednou frontou skupiny. Proč: Tradovate kopírka domýšlela záměr
  z událostí — zdroj většiny incidentů; `LocalExec` už má všechny pojistky na příkaz.
- **Jádro** `services/rithmic/copier/`: start VYPNUTO, ARM jen v paměti přes všechny brány (flat bez příkazů
  z knihy adaptéru, souhlas každého účtu, bez incidentu/neznámého zápisu, bez zámku dne), trvalá kniha zápisů
  před odesláním, incident přežije restart (potvrzení jen na Macu), generace + `writeGate` těsně před zápisem
  nového vstupu followera, hlídač (leader venku → zavřít kopie followerů bez cizí aktivity; cizí příkaz / pozice
  nad poměrem / opačná strana → incident + vypnutí; follower venku → mimo obchod), vypnutí/kill ruší čekající
  kopie, konec ARM 5 min před pauzou CME (zavře kopie followerů, leadera ne), restart = epizoda z disku jen hlídaná.
- **Adaptér/služba:** `LocalExec.accountName` (čte jen svůj účet — dřív by na přihlášení s víc účty míchal knihy),
  incidenty s `accountId`, adaptér odmítne značku jiného účtu, souhlas **verze 3** (`grantLiveTrading --followers`,
  věta se všemi účty), značka výměny ochrany zvlášť pro followera, příkazy `copier-*` (stav, zapnout, vypnout,
  kill, zámek dne, zavřít skupinu/účet, skupiny, follower, potvrzení jen z Macu). Na Rithmic Test `--followers "A,B"`.
- **UI:** záložka Kopírka čte stav ze služby (`copier` zprávy, řazení `startedAt`+`seq`, čerstvost 15 s) a posílá
  příkazy; bez kopírky ve službě jako dřív.
- **Vědomě mimo v1:** obchody zadané mimo AlphaTrade se nekopírují (cizí příkaz na leaderovi = vypnutí);
  automatická denní pravidla (jen ruční zámek dne); částečné zavření jedné části s násobkem ≠ 1 (odmítne se);
  víc přihlášení naráz (Tradeify = fáze B, + písemné OK propky); automatické pokračování po výpadku.
- **Ověřeno:** `tests/rithmicCopier.test.ts` (jádro), `tests/rithmicCopierIntegration.test.ts` (skutečný `LocalExec`
  + adaptér proti falešnému Rithmicu se 2 účty), simulace v prohlížeči `RITHMIC_SIM_COPIER=1` (launch
  `rithmic-copier-sim`, PC i telefon: zapnutí, vstup ×2/×1, posun SL na všech, zavření všech, vypnutí).
  **NEOVĚŘENO proti brokerovi** (ani Rithmic Test) — první běh pouští Filip.
- **Oponentura:** `copier-design-critic` 6 kol (návrh BLOKUJE → … → poslední diff **OK s výhradami**, U1 opraven),
  Codex `gpt-6.2-astra` 4 kola (vždy BLOKUJE s užšími okrajovými případy; všechny konkrétní body opraveny, přehled
  v návrhu sekce 13–20; po posledních opravách Codex znovu neběžel). Klíčové pojistky přidané oponenturou: vlastní
  značky followerů + adaptér odmítne značku jiného účtu, `writeGate` těsně před zápisem, důkaz původu pozice z úplného
  záznamu vyplnění (`marks[].whole`) před samočinným zavřením, fronta incidentů (každý nejistý zápis vlastní), rušení
  kopií jednou a sledované do konce, rezervace neviděných kopií, epocha cesty u zapnutí, konec dne v epizodě,
  trvalý registr čísel účtů. Testy: kopírka 82, celá sada 4414 zelená.
- **Rozhodnutí Filipa 29. 11.:** S1 ANO (Zavřít z grafu zavře i followery s kopií bez úplného záznamu, cizí účty nikdy);
  nasadit až po prvním běhu na Rithmic Test; fáze B (víc loginů, Tradeify) až po ověření fáze A.
- **Další krok (Filip):** první běh na Rithmic Test s `--followers` a `--account` při otevřeném trhu; pro Lucid
  `LUCID_FOLLOWERS` + nový souhlas (věta se všemi účty). Nic není pushnuto ani nasazeno.

### 2026-11-28 — Claude: LIVE graf i bez trhu (svíčky z disku, opakování historie) + bubliny z archivu před startem služby
- **Příčina prázdného grafu (sobota):** po restartu čtecí služby Rithmic odmítl historii svíček („unknown request“, pak „permission denied“), služba neměla ani jednu svíčku a trh byl zavřený → „Čekám na první cenu“. Po selhání se navíc historie nezkusila znovu: čas pokusu posunutý do budoucna blokoval načtení po obnově spojení.
- **Služba (devTradeServer, jen zobrazení):** poslední úspěšně načtené svíčky se ukládají do `~/Library/Application Support/AlphaTrade/rithmic/history-<systém>-<kontrakt>.json` (nejvýš 10 dní, stejný kontrakt) a po startu se pošlou hned. Po selhání další pokus SÁM za 5, 10, 20, pak 30 min (`services/rithmic/historyCache.ts`); výslovné odmítnutí spojení pro historii nezavírá (nové přihlášení by nepomohlo); obnova spojení lhůtu nenuluje (žádná smyčka přihlášení).
- **Bubliny v LIVE jen od 16:00 včerejška:** hranice mezi archivem a živými daty byla „začátek okna snímku“ (teď mínus N dní), ne skutečný začátek dat služby — dopoledne pátku tak nebralo ani archiv. Nově `OrderFlowStore.firstCovered()` (první pokrytý úsek / živý tok) a archiv do něj (`lib/orderFlowArchive.ts`, `useOrderFlowLayer`).
- Testy: `tests/rithmicHistoryCache.test.ts`, nový případ v `tests/orderFlowArchiveClient.test.ts`; typecheck 0, celá sada prošla. V prohlížeči ani proti Rithmicu před nasazením neověřeno.

### 2026-11-28 — Claude: služba Rithmicu „jen čtení“ bez terminálu (launchd, fáze 1) + přepínač order flow v backtestu

- Filip nechce službu pořád zapínat v terminálu. Fáze 1 návrhu `docs/reviews/rithmic-service-no-terminal-design-20261128.md`:
  launchd `com.alphatrade.rithmic-read` (`scripts/rithmic/install-rithmic-read.sh`, KeepAlive jen po chybě) spouští
  `devTradeServer.ts --read-only --order-flow` z checkoutu `~/alphatrade-worktrees/rithmic` (1fdcc1ac). NAINSTALOVÁNO
  28. 11. ~10:40, běží, telefon se připojil.
- Proč tak: čtení nesmí sníst rozpočet obchodu (300/400 dotazů týdně, 12/20 přihlášení za hodinu, limity účtu nečte);
  odmítnuté přihlášení = trvalá blokace `read-manual-start-required` (zruší ji jen nová instalace); spadlé spojení =
  konec a restart od launchd. `lucid.sh` čtení před startem odpojí (značka s PID) a po skončení vrátí; orderflow-sync
  čtení pozastaví jen v přestávce CME podle America/Chicago (`services/rithmic/cmeBreak.ts`).
- Fáze 2 (obchod z lišty Macu přes Touch ID) BLOKOVÁNA oponenturou: SIGTERM od launchd se dnes bere jako čisté
  ukončení i s pozicí a trvalý stav služby leží vedle skriptu. Nejdřív přesun stavu na pevnou cestu a ukončení
  v obchodě bez flat = incident, pak critic + Codex.
- Backtest: Bubliny / Volume profil jdou zapnout v menu indikátorů (mění jen `enabled` ve stylu session). Na web
  v 1fdcc1ac, iPhone zatím ne (Filip není u telefonu).

### 2026-11-28 — Claude: automatické doplňování archivu order flow (launchd) + čísla v malých bublinách

- `com.alphatrade.orderflow-sync` (launchd, každou hodinu, RunAtLoad) NAINSTALOVÁNO přes
  `scripts/rithmic/install-orderflow-sync.sh`: skripty zabalené esbuildem do
  `~/Library/Application Support/AlphaTrade/orderflow-sync` (TCC: launchd nesmí do ~/Documents), config.json
  (systém, uživatel, veřejná adresa + anon klíč Supabase, složka souborů služby), hesla v Klíčence.
- Běh (`orderFlowArchiveSync.ts`): okno 14 dní, jen dokončené dny (konec seance + 10 min); (1) chybějící
  historie z Rithmicu JEN bez běžící služby (zámek služby; jinak se odloží), (2) sestavení vč. dnů jen ze služby,
  beze změny obsahu se soubor nepřepisuje, (3) nahrání změněných. Svátek (0 obchodů i svíček) = hotový den.
  Ověřeno pod launchd: exit 0, „nahráno 0 · beze změny 59“; zabalený stahovač při běžící službě odmítl.
- Pozor: když služba běží celou dobu, kdy je Mac vzhůru, historie se dostáhne až po jejím vypnutí (víkend) —
  den do té doby jen ze služby. NQZ6 vyprší 18. 12.
- Bubliny: číslo se psalo jen od poloměru 10 px (≈ od 46 NQ při prahu 15) → teď od 6 px menším písmem.
- Po změně skriptů archivu znovu spustit instalaci (zabalené kopie se samy neaktualizují).

### 2026-11-28 — Claude: order flow z archivu v grafu (fáze 4) — deník, přehrávání, starší dny v LIVE

- `lib/orderFlowArchive.ts`: mezipaměť dnů (tabulka + bucket, gzip přes DecompressionStream, 3 souběžně,
  chyba → znovu po minutě), `OrderFlowArchiveView` (dny ve viditelné části, kurzor: minuta až celá, bublina až
  po svém konci) a `OrderFlowCombined` (LIVE: před začátkem snímku služby archiv, od něj služba; revize kódovaná
  po částech, aby živý tik nepřepočítával profily starších dnů). Kreslicí vrstvy čtou přes `OrderFlowReadable`.
- `useOrderFlowLayer` má režim `live | history`; `CandleKitTradeChart` prop `orderFlowHistory` (deník PC +
  telefon, TradeMarketChart, přehrávání). Legenda: „· historie“, „· bubliny přibližné“, „bez dat pro tento den“.
- Ověřeno v přihlášené appce (localhost:3000 z větve): deník 25. a 27. 11. ukazuje profily seancí + bubliny
  z archivu, Bar Replay ve 14:00 ukáže data jen do 13:59. Past: React StrictMode spustí úklid efektu navíc —
  pohled se napojuje na mezipaměť v efektu (`attach()`), ne v konstruktoru.
- Neověřeno: LIVE spojení služba + archiv naostro, telefon. Backtest: archiv se kreslí (s kurzorem), ale
  přepínač v nabídce se v backtestu nenabízí — zápis do stylu session po panelech je navazující úprava.

### 2026-11-28 — Claude: archiv order flow v Supabase (fáze 3) — 59 dní NQZ6 nahráno

- Migrace `20261128090000_orderflow_archive.sql` APLIKOVÁNA (db query + migration repair): soukromý bucket
  `orderflow-archive` (gzip, 3 MB) a tabulka `orderflow_archive_days`; přihlášený čte jen své (RLS), zápis
  jen servisní role (ověřeno z appky: update i upload odmítnuty).
- Edge Function `orderflow-archive` NASAZENA (`--no-verify-jwt`): `key` (JWT vlastníka → účelový klíč),
  `prepare`/`commit` podepsané klíčem (celá operace, 2 min). Pojistky po revizi (code-reviewer): gunzip po
  kouscích se stropem 16 MB, jen 2 nejbližší kontrakty k datu, úklid složky dne při prepare, kvóta 300/24 h,
  zápis jen nad přečteným stavem (souběh), zdroj musí sedět s obsahem, horší zdroj nepřepíše lepší.
- Klíč je v Klíčence Macu (`alphatrade-orderflow-archive`); nahrávač `scripts/rithmic/orderFlowArchiveUpload.ts`
  nahrál 59 dní (27,4 MB). Odvolání klíče = zvednout `ORDERFLOW_ARCHIVE_GRANT_LABEL` a znovu nasadit funkci.
- Zbývá: automatické sestavení + nahrání (launchd) a fáze 4 (zobrazení v appce). Tlačítko „Zkopírovat klíč
  pro Mac“ v nastavení Volume profilu je až po pushi na main.

### 2026-11-28 — Claude: archiv order flow po dnech (fáze 2) + uspaný Mac kazil pokrytí služby

- `services/orderFlowArchive.ts` (čistá logika, bez Node API): čtení/zápis OFR1, minuty a přibližné bubliny
  ze syrových dat (10 µs + průjezd 100 µs, práh 5, začátek i KONEC bubliny kvůli backtestu), čtení souborů
  služby (poslední záznam minuty vyhrává) a `buildOrderFlowDay`: objem z úplné historie, bubliny přesné jen
  v minutách služby, jejichž objem sedí s historií (±1 % / 3 ks), jinde přibližné. Den podle `tradingDayKey`.
- `scripts/rithmic/orderFlowArchiveBuild.ts` sestavil 59 dní NQZ6 (8. 9.–27. 11.) do
  `~/Library/Application Support/AlphaTrade/rithmic/orderflow-archive/NQZ6/<den>.json.gz`: 27,4 MB, plný den
  0,65–0,8 MB, objem všude = svíčky. 27. 11. = `merged` (98 min přesných bublin ze služby).
- **Nález:** MacBook na baterii 27. 11. opakovaně usnul (pmset: 16:50, 17:10, 17:34, 17:54, 18:05 SEČ) i se
  spuštěnou službou → ceny, upozornění i order flow stály a služba minuty spánku označila za pokryté (prázdné).
  Oprava v `orderFlowFeed.advance`: mezera hodin > 5 s přeruší pokrytí (test). Účinná až po restartu služby
  z nové verze. Samotnému uspínání služba nebrání — otevřené.

### 2026-11-28 — Claude: syrová historie NQZ6 stažena z Rithmicu; strana obráceně; Databento zamítnuto

- `scripts/rithmic/orderFlowBackfill.ts` (jen čtení, bere zámek služby, okna po 1 h, kontrola po minutách
  proti svíčkám) stáhl obchodní dny NQZ6 od 8. 9. do `~/Library/Application Support/AlphaTrade/rithmic/orderflow-raw/`
  (sloupcový gzip OFR1 + manifest.json). Objem každého dne = objem minutových svíček (rozdíl jednotky
  kontraktů z ~1 mil.; ~86 % ze sondy byla hrana okna). Den ≈ 0,5–1 mil. obchodů, 1,5–4 MB, 10–20 s, ~25 žádostí.
  Do 11. 9. je NQZ6 ještě vedlejší kontrakt (tisíce obchodů), plně od 14. 9.
- **Pozor: u Rithmicu `bid_volume` = agresivní KUPUJÍCÍ** (ověřeno proti živým bublinám 27. 11.: průjezd
  cenami nahoru je v bid_volume). Sonda 27. 11. měla stranu obráceně; stahovač ukládá správně (hlavička v: 2).
- Přibližné bubliny z historie (slučování do 10 µs + průjezd do 100 µs) proti živým podle čísla příkazu
  (27. 11., ≥ 15 NQ): 135/166 stejná velikost, 29 jiná, 2 chybí, 52 navíc (malé příkazy v téže µs se slijí).
- Databento (cena přes nově nasazenou funkci `market-data-cost`, jen dotaz na cenu, povolen jen vlastník skladu
  svíček): MBO NQ 8. 9.–27. 11. = 171,17 USD, trades 37,07 USD, MBO jeden den 5,81 USD. **Filip: drahé,
  stačí Rithmic** → bubliny přesné tam, kde běžela služba, jinde přibližné s označením v legendě.

### 2026-11-27 — Claude: sonda historie obchodů Rithmicu — order flow jde dopočítat zpětně

- Sonda `scripts/rithmic/measureTickHistory.ts` (jen čtení, history plant, tick bar po 1 obchodu, šablona 206),
  spuštěná Filipem při vypnuté službě, 30 žádostí bez odmítnutí.
- **Strana agresora u každého obchodu** (bid xor ask objem = volume, 0 nejasných) a **čas na µs**: delta,
  profil i přibližné bubliny (seskupení podle času a strany) jdou spočítat stejně jako živě.
- **Hloubka = běžící kontrakt.** NQZ6 před 2, 7, 30 i 60 dny ano; prošlé NQU6/NQM6/NQZ5 prázdné (i svíčky).
  Zpětně jde tedy doplnit zhruba od posledního přechodu kontraktu, starší jen archivem.
- **Strop 10 000 řádků na žádost**, navázání novou žádostí od posledního času funguje (~0,37 s / 10 000).
  `resume_bars: true` vrátil celé 2h okno najednou: 352 794 obchodů za 8,6 s.
- Otevřené: objem z obchodů vycházel na ~86 % objemu minutových svíček za stejné okno (nejspíš svíčka navíc
  na hraně okna, ověřit po minutách); kolik obchodů má celý den (rozpočet došel dřív); jestli history plant
  snese druhé přihlášení vedle služby. Stahování nesmí běžet v obchodní smyčce služby.

### 2026-11-27 — Claude: natažený volume profil jako vlastní nástroj v liště kreslení (web + iPhone)

- Natažený profil už není „Časové rozpětí + přepínač v nastavení“, ale samostatný nástroj
  **Kreslení → Měření → Volume profil** (`VolumeProfile`, 2 body). Candle-kit ho kreslí jako
  čárkovaný obdélník (renderer + hit-test zevnitř rámečku v `patches/@getcandlekit+charts+0.1.0.patch`,
  `.js` i `.cjs`); profil uvnitř kreslí `orderFlowPrimitive` jen s jemným podbarvením.
- Výška rámečku se 400 ms po změně **vybrané** kresby přichytí k high/low obchodovaných cen úseku
  (`orderFlowPriceRange`, ± půl ticku) — klik kamkoli do profilu ho vybere. Kresby z jiného zařízení
  se nepřepisují (různě dlouhá historie by se přetahovala). Přepínač `rangeTool` z nastavení odstraněn.
- Popisky profilů se v jednom snímku nepřekrývají (další jde o řádek níž).
- Jen zobrazení (INV-UI-04), jádra kopírky se netýká. Ověřeno v simulaci (`rithmic-simulation`):
  nakreslení, přichycení, posun, reload; na skutečných datech Rithmicu ověření čeká.

### 2026-11-27 — Claude: spárování telefonu s Macem přežije přeinstalování appky (iPhone 76789bb0)

- Proč: po čisté reinstalaci appky (kvůli pasti s Živými aktivitami se instaluje vždy čistě) chtěl telefon
  pokaždé nový párovací kód. Klíč zařízení byl v Klíčence odjakživa a reinstalaci přežil, jenže adresa
  Macu, id zařízení a rozsah byly jen v běžném úložišti appky, které reinstalace smaže.
- Oprava (`lib/rithmicDeviceLink.ts`): při spárování se kopie těchto netajných údajů uloží i do Klíčenky;
  při nativním startu (`index.tsx`) `restoreRithmicDeviceLink()` vrátí spárování do běžného úložiště, jen
  když je v Klíčence obojí platné, a ohlásí to událostí (LiveDesk, telefonní relace a panel párování si ho
  přečtou znovu). Zrušení spárování v telefonu maže i kopii. Službu ani pravidla párování to nemění:
  odvolání na Macu platí dál a odvolané zařízení služba při prvním připojení odmítne.
- Ověřeno na iPhonu: spárováno 17:12:49, pak čistá reinstalace 17:13:03–17:13:10 → telefon se k službě
  připojil sám v 17:13:11. Odvolána nepoužívaná párování iPhonu `cbce8042f1e7`, `b3a1bc0374a6`,
  `95fd7917953e` a `be53fd15cc80` (Filip); platné je jen `4fb0afb1d9c6`.
- iPhone běží z commitu 76789bb0 (obsahuje i order flow z 01b611f5).

### 2026-11-27 — Claude: order flow v LIVE grafu — Bubliny a Volume profil (web NASAZEN 71567ef0; služba a iPhone NE)

- **Nasazení:** na Filipovo „Ano, nasaď web“ push `71567ef0` na main (posun bez slučování, main se
  mezitím nezměnil); Vercel produkce READY, nasazený balíček obsahuje příjem `of-snapshot`.
  **Služba běží dál ze starého commitu bez order flow** — dokud ji Filip neposune a nespustí
  s `ORDER_FLOW=ano`, v grafu se nic nekreslí a nabídka u obou řádků píše „služba order flow
  neposílá“. iPhone build neproběhl (telefon má starý balíček).
- Větev `claude/orderflow-20261127` (worktree `~/alphatrade-worktrees/orderflow-design`).
  Filip po náhledu `mockups/orderflow-preview.html` vybral bubliny velkých obchodů
  a volume profil (i natažený); zdroj order flow je **NQ**, graf a příkazy zůstávají MNQ.
  Návrh a zdůvodnění: `docs/reviews/orderflow-profile-bubbles-design-20261127.md`.
- **Data ověřená sondou na Lucidu 27. 11.** (pustil Filip při vypnuté službě): každý obchod MNQ
  i NQ nese stranu agresora a číslo příkazu agresora; dílčí obchody jednoho příkazu chodí se
  stejným časem burzy. Bubliny se proto sčítají podle čísla příkazu (největší dílčí obchod měl
  9 ks, celý příkaz 50).
- **Služba** (`--order-flow`, v `lucid.sh` `ORDER_FLOW=ano`; výchozí VYPNUTO, bez přepínače se
  chová jako dřív): `services/rithmic/orderFlowAggregator.ts` + `orderFlowFeed.ts`. Tick jen
  zařadí do fronty; počítání, zprávy a disk běží v časovačích se stropem práce. Obchod NQ se
  odkloní PŘED filtrem kontraktu a nikdy nejde do `alertWatch` (jeho regex NQ přijímá), do
  `candles` (z nich berou cenu kontroly příkazů) ani do `tick`/`hello`. NQ se odebírá až po
  startu cen grafu a nečeká se na něj; kontrakt je „pokrytý“ až po potvrzení svého odběru.
  Data jen klientovi, který si řekne (`{orderFlow:{subscribe,source,days}}`), části snímku
  ≤ ~35 kB a jedna na otočku, aby zobrazení nestálo před odpověďmi na příkazy (telefon).
  Denní soubory `results/orderflow-<systém>-<kontrakt>-<den>.jsonl`, 7 dní.
- **Appka**: úložiště mimo React (`lib/orderFlowStore.ts`, spojka `lib/orderFlowLink.ts`), dvě
  series primitivy (`services/orderFlowPrimitive.ts`, háček `components/day/useOrderFlowLayer.ts`).
  Zapínání jako indikátory: nové sekce `bubbles` a `volumeProfile` ve stylu indikátorů (nabídka
  „ƒ Indikátory“, seznam aktivních, telefonní list ⋯ → Indikátory, dialog nastavení). Natažený
  profil = úsek nástroje Časové rozpětí, zapíná se ručně v nastavení Volume profilu
  (`rangeTool`, výchozí vypnuto, aby stávající kresby nic nezačaly odebírat).
- **Neúplná data se přiznávají** (INV-UI-01): úsek, ve kterém služba neběžela celou dobu, má
  popisek „neúplný“; po chybě vrstva odběratelům pošle `of-error` a profil zmizí.
- **Revize:** `copier-design-critic` (verdikt 1. kola „OPRAVIT PŘED COMMITEM“ — zahlcení
  telefonního spojení snímkem, pokrytí NQ po nepovedené obnově, tiché vypnutí; opraveno.
  2. kolo „OK S VÝHRADAMI“, nic neblokuje; pět zobrazovacích výhrad taky opraveno),
  `code-reviewer` (appka; opraveno) a Codex `gpt-6.2-astra` (služba; 9 nálezů, opraveno).
- **Ověřeno:** plná sada 4 271 testů, `tsc --noEmit`, lokální simulace (`tests/qa/start-rithmic.mjs
  --simulate` s umělým order flow) na PC i v telefonním zobrazení. **Neověřeno:** skutečná služba
  s přepínačem (nikdy neběžela), iPhone, zátěž v běžné seanci, vliv na latenci příkazů — Rithmic
  Test 27. 11. odmítá přihlášení, měřicí sada proto neběžela. Práh bublin (výchozí 15 NQ) je
  odhad; služba vypisuje rozdělení velikostí příkazů v řádku `[order flow]`, podle něj doladit.
- Pozor pro další změny: ticker Rithmicu dovoluje jedno přihlášení na uživatele — při běžící
  službě se na stejný systém ničím dalším nepřipojovat (sonda by jí shodila ceny).

### 2026-11-27 — Claude: kresby do vteřiny, krátké štítky a magnet NASAZENY (web + iPhone 09478dea)

- Na Filipovo „nasaď vše najednou a zapni to“: push `09478dea` na main (web na
  produkci ověřen — nasazený bundle obsahuje odběr `chart-drawings-`), migrace
  `20261126180000_chart_drawings_realtime.sql` aplikována na produkci
  (`chart_drawings` je v publikaci `supabase_realtime`, historie migrací
  doplněna přes `migration repair`), iPhone build z téhož commitu nainstalován.
- Nasazeno tím: okamžitý propis kreseb, krátké štítky příkazů v telefonním LIVE
  grafu (dc17a6bc), magnet při přesunu celé kresby, oprava zdvojených boxů po
  přepnutí TF.
- **Neověřeno:** skutečné zpoždění kresby telefon ↔ PC (testuje Filip); čára
  návrhu vstupu s čárkovaným obrysem na telefonu.
- Past: `migration repair` z Documents nenajde soubor migrace (zastaralý
  checkout) — pustit z dočasné složky s kopií `supabase/.temp` a souboru migrace.

### 2026-11-26 — Claude: kresby mezi zařízeními do vteřiny (NENASAZENO, migrace neaplikovaná)

- **Proč:** kresba z telefonu dorazila na PC za 1,5 s až ~60 s — odeslání
  čekalo 1,5 s a druhé zařízení se serveru ptalo jen jednou za minutu (a při
  návratu do appky). Filip chtěl rychlejší propis.
- **Co:** `services/chartDrawingLayer.ts` má odběr Supabase Realtime na
  `chart_drawings` (stejný vzor jako cenové alerty) a odeslání zkrácené na
  0,3 s po poslední úpravě. Oznámení je jen rychlejší doručení téhož řádku:
  slévá se jako čtení (novější neodeslaná místní úprava zůstane). Neúplné
  oznámení nebo obnovené spojení → běžné čtení. Minutové čtení zůstává jako
  pojistka.
- **Zamítnuto:** broadcast přímo mezi zařízeními (ukázal by i rozkreslenou
  kresbu) — složitější, malý přínos; častější dotazování — víc dotazů a pořád
  pomalejší.
- **Chybí:** migrace `20261126180000_chart_drawings_realtime.sql` (přidání
  tabulky do publikace `supabase_realtime`) NENÍ na produkci — bez ní se nic
  nezrychlí kromě odeslání. Aplikovat jen s Filipovým souhlasem, přes
  `db query --linked` + `migration repair` (ne `db push`). Na dvou skutečných
  zařízeních neměřeno. Větev `claude/chart-tf-duplicates-20261125` (obsahuje
  i sloučený main 218ef638).

### 2026-11-26 — Claude: druhá noha ke vstupu + jednotné SL/TP NASAZENY (web 2eef8c39, iPhone aa4ab658)

- Filip: „Nasaď“. Řetěz: sada 4175 zelená → tsc 0 → build → push `0e7538d6..2eef8c39` na main. Checkout služby
  `~/alphatrade-worktrees/rithmic` na `2eef8c39`; služba běží ze starého kódu do restartu Filipem
  (`VICE_VSTUPU=ano scripts/rithmic/lucid.sh obnovit`) — bez něj „+ TP“ k SL ze vstupu dál odmítá.
- iPhone: build ze společné větve `claude/phone-combined-20261126` (`aa4ab658` = main 2eef8c39 + větev ladění grafu
  dc17a6bc s krátkými štítky; ta větev není v main). Další iPhone buildy stavět z této větve po sloučení main,
  dokud ladění grafu nepůjde do main.
- NEOVĚŘENO: telefon, Rithmic Test, skutečný účet (zrušení jediné nohy vstupu při otevřené pozici).

### 2026-11-26 — Claude: jednotné SL/TP při přikoupení (jen appka) (nasazeno, viz výše)

- Filip: „když přidávám/odebírám, ať je jednotný SL/TP a jen se navyšuje“ (ve volném režimu měl každý další vstup
  vlastní SL/TP z šablony a v grafu přibývaly čáry).
- `LiveTicketScaleIn.unify` (jen s `free`): pozice už SL nebo TP má → návrh na její stranu je převezme
  (`liveUnifiedAddDraft`; lístek PC, jeden klik z grafu, list telefonu; lišta telefonu to dělala už dřív). Pozice
  jen se SL → přikoupení jen se SL. Pozice bez SL/TP a víc čekajících vstupů z nuly beze změny (volné).
- Jednotná čára: nohy do `UNIFIED_LINE_TICKS` = 4 ticků od hlavní čáry k ní patří (skluz Marketu — vzdálenosti nohou
  se počítají od skutečného vyplnění). Čára ukazuje ochrannější SL / bližší TP, první posun srovná všechny na jednu
  cenu (`move-legs` s výčtem noh a jejich skutečných cen). Jen zobrazení a výběr noh (INV-UI-01/02); služba beze změny.
- Ověřeno: celá sada zelená, tsc 0; simulace PC: Market se SL+TP, druhý Market → „LONG 2“, jedna čára „SL 2“ a „TP 2“.
  Telefon a skutečný účet NEOVĚŘENO.

### 2026-11-26 — Claude: druhá noha k ochraně ZE VSTUPU (vstup jen se SL → „+ TP“, a obráceně) (nasazeno, viz výše)

- Filip na skutečném účtu vstoupil jen se SL (bracket STOP_ONLY, 1 ks) a čip „+ TP“ odmítal („pozice už má pracující
  příkazy“). Nebyla to regrese: druhá noha šla jen k samostatné ochraně `uiprot-`.
- Služba (`protect`, větev `pairWith`): jediná noha jediného otevřeného, CELÉHO vyplněného vstupu na celou pozici se
  uvolní a obě nohy se zadají jako svázaný pár (stejné pojistky jako dosavadní výměna: značka výměny, potvrzení
  zrušení bez plnění, u víc kusů `multiPairSwap` + 8 ticků + `canceledUnfilled`, incidenty `protection-removed`).
- Adaptér: nový krok `releaseBracketLeg` (běžné `cancelOrder` nohu ochrany při otevřené pozici odmítá). Záznam ochrany
  má nově záměr `releasing` (uložen PŘED zrušením; 10 s se chybějící noha nehlásí) a příznak `released`.
  POZOR, nový význam: `closedAt` u záznamu s `released` NEZNAMENÁ „expozice 0“ — pozice je dál otevřená a chrání ji
  pár `uiprot-`; takový záznam se už neotevírá (`reopenBracket`). Po toleranci: noha zrušená bez plnění → hlídač
  záznam uzavře (nedokončenou výměnu hlásí incident služby a značka výměny); noha pracuje dál → záměr se smaže.
- Appka (`useRithmicLocalTrading`, jen nabídka): „přidat nohu“ pouští i k jediné noze ze vstupu opačného druhu.
- Dotčená pravidla: INV-DEFAULT-02/03, INV-OUTBOX-01/02/03, INV-DIVERGENCE-01, INV-FRESH-01, INV-MODE-02,
  INV-BRAKE-03, INV-RECON-01/03, INV-TRAD-08, INV-UI-01/02, INV-MANUAL-01. Oponent (copier-design-critic): dvě kola
  „OPRAVIT PŘED COMMITEM“ (pozdě potvrzené zrušení se nehlásilo; starý záměr mohl tiše uzavřít záznam), po opravách
  OK S VÝHRADAMI.
- Ověřeno: celá sada zelená, tsc web i služba 0; v simulaci (PC) vstup jen se SL → čip „+ TP“ → TP přidán, SL zůstal,
  TP zasažen a pozice zavřena bez výstrahy.
- NEOVĚŘENO proti Rithmicu: zrušení jediné nohy STOP_ONLY / TARGET_ONLY při otevřené pozici (čistota, pořadí a
  zpoždění zpráv nad 1,5 s, `CANCELLATION_FAILED`). Doporučeno nejdřív Rithmic Test, pak 1 kontrakt.
- Odložené testy: selhání uložení záznamu před/po zrušení; restart se záměrem na disku na úrovni služby.
- Rozpracováno vedle (stash „wip: protection in parts“): víc TP = ochrana čipy po dílech (návrh B, oponent OK
  s výhradami); návrh „zrušit pár a zadat nové“ zamítnut (1–3 s bez SL při každé úpravě).

### 2026-11-26 — Claude: rychlý Market, víc vstupů a SL zbytku NASAZENY (web + iPhone 134e2e62)

- Filip: „nasaď a povol, ať můžu otestovat na live účtu“. Řetěz: celá sada 4154 zelená → tsc 0 → build → push
  `a827c169..134e2e62` na main. iPhone build z `134e2e62` nainstalován přes stávající appku. Checkout služby
  `~/alphatrade-worktrees/rithmic` posunut na `134e2e62`.
- Služba běží ze starého kódu, dokud ji Filip nerestartuje. Víc čekajících vstupů na skutečném účtu jen s
  `VICE_VSTUPU=ano scripts/rithmic/lucid.sh obnovit` (rychlý Market z lišty a odebrání z pozice jdou i bez toho).
- Proti Rithmic Test ani skutečnému účtu NEOVĚŘENO; první zkoušky s 1 kontraktem. Omezení v1 viz dva zápisy níže.

### 2026-11-26 — Claude: SL pro nekrytou část pozice, lišta proti pozici se SL/TP, testy před skutečným účtem (nasazeno, viz výše)
Navazuje na zápis níže (commit e2e52d13); Filip: „zatím pokračuj“ (nenasazovat).
- **SL nekrytého zbytku** (`services/rithmic/localExec.ts`, `case 'protect'`, jen `manageMulti()`): k pozici složené
  z části s ochranou a části bez ní jde přidat JEDEN samostatný Stop (`uiprot-`) jen na kusy, které nekryje žádný
  vstup s ochranou (`bracketExposure`). Jen SL (TP zbytku ne). Část jen s TP se počítá jako krytá. Hlídač dovolí
  samostatný SL menší než zbytek, nikdy větší; součet expozic ho přičítá. Další vstup vedle něj dál nejde, částečné
  zavření také ne. Appka: čip „+ SL“ zůstává i u částečně kryté pozice (`restStop`), SL zbytku se kreslí a posouvá
  vždy zvlášť (mezi nohy vstupů se nepočítá).
- **Lišta telefonu proti pozici se SL/TP:** počet ≥ zobrazená pozice → Zavřít celou (hlásí „Zavírám CELOU pozici (N ks)
  a ruším čekající příkazy“), menší počet → stávající částečné zavření, pokud služba nabízí část přesně o tolik kusů.
  Riziko (oponent): při zastaralém zobrazení „Prodat 1“ zavře celou skutečnou pozici — směr bezpečný, ale překvapení.
- **Testy před skutečným účtem** (describe `multiEntry`): tři vstupy v jednom okamžiku × strop, rušení N přikoupení po
  zavření vč. selhání, výpadek s N čekajícími a vyplněním v mezeře, výstraha po resyncu právě jednou, restart
  s nepotvrzeným záměrem, Zavřít s nezrušitelnými příkazy (jeden zavírací příkaz, ohlášeno, vstupy stojí), SL zbytku
  (šťastná cesta, plné krytí, zásah zvenčí, posun/zrušení, vstup vyplněný potom, čerstvé vyplnění).
- Oponentura přírůstku: OK S VÝHRADAMI → zapracováno: SL zbytku se v appce kreslí a posouvá zvlášť i bez režimu víc
  vstupů, hláška lišty, zpřísněný test Zavřít, další testy SL zbytku. Nezapracováno: holý vstup vyplněný po SL zbytku
  nejde doochránit (SL zbytku zrušit a zadat znovu); čip se nabídne i u části jen s TP (služba odmítne); po zrušení
  noh vstupu zvenčí hlídač zablokuje vstupy; restart s pracujícím SL zbytku bez testu.
- **Ověření:** celá sada 4154, typy webu i služby 0, build OK. Simulace: Prodat na telefonu u longu se SL i TP pozici
  zavřel; pozice ze tří částí kreslí „SL 1/3“ a další části zvlášť. **Neověřeno rukou:** čip „+ SL“ zbytku v grafu
  (vedle existující čáry SL), tažení dalších čar; Rithmic Test ani skutečný účet.

### 2026-11-26 — Claude: rychlý Market z lišty s odebráním z pozice + víc čekajících vstupů (nasazeno, viz výše)
Zadání Filipa: (1) klepnutí na Koupit/Prodat v liště má odejít hned a Prodat v longu má z pozice odebrat;
(2) víc Limitů najednou, bez podmínek na SL/TP („aby fungovalo vše“).
- **Proč lišta čekala** (tři brzdy): zámek telefonu do odpovědi, deník appky (`beforeSend` odmítl druhý vstup, dokud
  první neměl odpověď) a služba (zobrazená pozice ≠ stav, kniha pozic za vyplněním).
- **Rychlý Market** (`services/rithmic/localExec.ts` `quickMarketProblem`, jen `bareAdd` a jen když na kontraktu nejsou
  jiné než vlastní tržní příkazy): počítá se podepsaně a ze dvou zdrojů pozice (vyplnění × kniha), příkaz musí vyjít
  pro oba. `reduceOnly` = odebrání z pozice bez SL/TP (značka `ui-cut-`, adaptér ji bere jako výstup): nikdy přes nulu,
  příkazy na cestě na opačné straně se do kapacity nepočítají. Otočení jedním příkazem ani dvojklepem nejde.
  Zavřít vedle odebrání s neznámým výsledkem počká / odmítne s časem (jinak obrat). Telefon: souběžné odesílání,
  dvojdotek téže strany do 180 ms = jeden příkaz.
- **Víc vstupů** (`config.multiEntry`; spouštěč: Rithmic Test vždy, skutečný účet JEN na výslovné zapnutí
  `VICE_VSTUPU=ano scripts/rithmic/lucid.sh` → `--multi-entry`, výchozí vypnuto — proti brokerovi neověřeno):
  víc čekajících vlastních vstupů, Market/Limit/Stop s jakoukoli kombinací
  SL/TP i do pozice. Pravidla: vše na JEDNÉ straně (vstupy na obě strany ne), nepotvrzený záměr vstupu s ochranou
  zastaví každý další vstup, stropy se počítají znovu těsně před zápisem, vazba přikoupení (`ui-add-`, samo se zruší
  po zavření pozice) se při výměně vstupu dědí, posun jedné nohy má kontroly a potvrzení stavem, hlídač ochran počítá
  součet expozic vstupů, po zavření pozice s dál čekajícími vstupy z nuly vyjde výstraha.
- **Graf** (PC i telefon): každý další čekající vstup a každá noha s jinou cenou má vlastní čáru (`lib/liveExtraOrderLines.ts`),
  tažení a × míří na id příkazu (`lib/liveExtraManage.ts`), hlavní čára SL/TP ukazuje krytí („SL 1/3“). Lístek a list
  ve „volném“ režimu (`scaleIn.free`) nevnucují SL/TP pozice.
- **Známá omezení v1:** vstupy na obě strany (průraz) ne; pozice se samostatně přidaným SL/TP (`uiprot-`) další vstup
  nepustí; ve smíšené pozici (část s ochranou + část bez) nejde nekryté části SL dodatečně přidat, částečně zavřít
  ani odebrat lištou — jen Zavřít; lišta v pozici se SL/TP proti pozici neodebírá; posun čekajícího vstupu zůstává výměnou.
- **Zbytková rizika (oponent):** po `ack` nebo po 12 s se zapomene odebrání s neznámým výsledkem (pozdní doručení by
  pozici otočilo); brzda je při neznámém odebrání až 12 s odmítaná; „čerstvá vlastní aktivita“ platí pro celou službu,
  ne pro zařízení; RMS propky může čekající vstupy počítat jinak.
- **Ověření:** celá sada 4142, typy webu i služby 0; simulace (skutečný LocalExec, falešný broker) na PC i telefonu:
  3× Koupit → long 3, 2× Prodat → long 1, dvojdotek = 1, z nuly short, Koupit v shortu zavře; tři Limity (bez nohou,
  jen SL, SL+TP), vyplnění prvního, × jen prostředního. **Neověřeno:** Rithmic Test, skutečný účet, tažení dalších
  čar rukou, Stop do pozice proti brokerovi. Simulace s funkcemi: `rithmic-sim-features` v `.claude/launch.json`.
- **Správa částí zvlášť** (`config.multiManage`, zapnuto na testu i ve všech režimech skutečného účtu včetně
  „zavirani“): posun jedné nohy, posun jen noh na ceně hlavní čáry, vlastní vstup bez ochrany jako známý příkaz.
  Appka se řídí `state.multiEntry` / `state.multiManage` — bez nich platí dosavadní přísné přikoupení a „všechny nohy“.
- Oponentura (copier-design-critic): návrh rychlého Marketu OPRAVIT → zapracováno; diff OK S VÝHRADAMI → zapracovány
  nálezy 1–4 a 8; návrh více vstupů OPRAVIT → zapracovány nálezy 1, 3–6; konečný diff OPRAVIT PŘED COMMITEM →
  opraveny nálezy 1–6 (oddělený přepínač správy, `reduce` vedle čekajícího vstupu, nejistý vstup blokuje další,
  částečné krytí = nechráněná pozice, `legsOf` bez „Unsupported“, výstraha po resyncu); nezapracováno: 7–9.
  Druhé kolo k opravám: OK S VÝHRADAMI → zapracováno: tah SL/BE dělí nohy podle ceny jen v režimu víc vstupů
  (výchozí režim hýbe celou pozicí jako dřív), nejistý vstup nastaví blokaci `entry-uncertain` (jde potvrdit z appky),
  resync uvolní rezervace příkazů, které snímek zná.
  Chybí testy „před skutečným účtem“: restart s nepotvrzeným záměrem, tři vstupy v jednom tiku, `watchPendingAdds`
  s N příkazy, brzda s vyplněním vstupu během rušení, výpadek s N čekajícími, dílčí vyplnění jednoho z N.

### 2026-11-26 — Claude: šipky všech obchodů a spojnice NASAZENY (web + iPhone a827c169)
- Push na main a827c169 na Filipovo „Nasaď“ (testy 4109, tsc 0, build OK). iPhone build z téhož commitu, instalace
  přes stávající appku (bez odinstalace). Checkout služby `~/alphatrade-worktrees/rithmic` posunut na a827c169;
  běžící služba jede dál ze starého kódu, dokud ji Filip nerestartuje (`lucid.sh obnovit`) — do té doby
  posílá jen šipky posledního obchodu.
- Při prvním běhu řetězu spadl `tests/rithmicProtection.test.ts` („stará nula nezavře vstup…“), samostatně 3× prošel
  a druhý celý běh byl zelený — test stojí na skutečných časovačích (250 ms), pod zátěží je nestabilní.
- Neověřeno: telefon a skutečný účet.

### 2026-11-26 — Claude: spojnice vstupu a výstupu v LIVE grafu (nasazeno, viz výše)
- Zavřený obchod má mezi šipkami čárkovanou spojnici (průměrný vstup → průměrný výstup, zelená/červená podle
  výsledku), stejně jako backtest. Najetí myší nebo klepnutí na ni ukáže „Vstup → Výstup · body · USD“
  (hrubý odhad z plnění × hodnota bodu kontraktu, bez poplatků). Otevřený obchod spojnici nemá.
- Kreslí ji primitiva deníku za novou volbou `tradeLine` (deník ji nezapíná). PC se řídí stávajícím nastavením
  grafu „Zobrazit spojnici vstupu a výstupu“; telefon nastavení grafu nemá, spojnice je tam vždy.
- Jen zobrazení, služba beze změny. Testy `tests/journalTradeLine.test.ts`; ověřeno v simulaci na PC grafu.
  Neověřeno: telefon, skutečný účet, vypnutí v dialogu nastavení (jen typy a zapojení).

### 2026-11-25 — Claude: šipky všech obchodů v LIVE grafu, ne jen posledního (nasazeno 26. 11., a827c169)

- Hlášení Filipa: šipky vstupu/výstupu jsou vidět jen u posledního obchodu, další obchod je přepíše. Příčina: služba (`services/rithmic/localExec.ts`) při novém obchodu z nuly šipky kontraktu schválně smazala.
- Nově služba zavřený obchod odloží mezi dřívější (`pastMarks`, nejvýš 40 na kontrakt, 20 hodin, jen paměť — restart služby je smaže). `state().marks` = nejdřív poslední/otevřený obchod, pak dřívější zavřené; starší appka bere první záznam a kreslí jako dřív.
- Klient: `LiveChartFills.past`, `useLiveFillArrows` kreslí každý obchod vlastní primitivou (PC i telefon). Zvuk při vyplnění dál jen z posledního obchodu; pojistka „šipky jen se známým stavem obchodu“ zůstala. Jen zobrazení (INV-UI-01, INV-UI-03).
- Critic: OPRAVIT PŘED COMMITEM → opraveno: odkládá se jen obchod, který začal z potvrzené nuly a nic z něj nevypadlo (po výpadku spojení nebo restartu s otevřenou pozicí by se půlka obchodu tvářila jako celá — test s výpadkem), změna účtu dřívější šipky maže. Druhé kolo critica neproběhlo.
- Ověřeno: celá sada (4104), `tsc` web i služba, lokální simulace (dva obchody po sobě, šipky obou v grafu). Neověřeno: skutečný účet, telefon, reverz jedním vyplněním (kreslí se jako jeden obchod, původní chování).
- Nasazení má tři části: web (push), restart služby Filipem (`lucid.sh obnovit`), iPhone build.

### 2026-11-25 — Claude: větev služby Rithmic v main (4c18fd86, web NASAZEN)

- Na výslovný pokyn Filipa pushnuta `claude/rithmic-service-20261125` do main (`f10453a8..4c18fd86`). Main teď obsahuje i kód, ze kterého služba běží: Touch ID převzetí souhlasu, teplá historie a sdílená telefonní session, deník příkazů, zavření pozice × z telefonu, Rithmic graf na produkčním webu (jen PC prohlížeč).
- Před pushem: celá sada (4099 testů; `backupNightlyGate` jednou vypršel na čas v plné sadě, samostatně prošel), `tsc` bez chyb vč. služby (dočasný `tsconfig.service-check.json`), `npm run build` OK. Critic k merge větve: OK s výhradami (viz zápis o spojení větve s main).
- Služba se nerestartovala (běží z `bdb8aeac`, rozdíl proti main je jen dokumentace). iPhone zůstává na buildu z `09d28b73` — změny telefonu z této větve v něm nejsou, dokud se nepřestaví.
- Alerty: Filip potvrdil, že okamžitá karta cinká hned a rychlost (~0,5 s do přijetí Applem) stačí; přímé odesílání APNs z Macu se nestaví.
### 2026-11-26 — Claude: krátké štítky příkazů v telefonním LIVE grafu (NENASAZENO, větev `claude/chart-tf-duplicates-20261125`)

- **Zadání (Filip):** štítky čar jsou zbytečně dlouhé. Cenu vstupu zvýraznit v cenové ose, „čeká na vyplnění“ pryč, u SL/TP pryč body i ikonka ✎ (posouvá se tahem). Čipy `+ SL` / `+ TP` zůstávají.
- **Změna:** `BacktestOrderLinesOverlay` má nový přepínač `compact` (zapnutý jen v `LivePhoneOrderLines`; PC a backtest beze změny). V krátkém režimu štítek neukazuje cenu, body ani poznámky „návrh“ / „čeká na vyplnění“ („mění se“ zůstává) a cenovku v ose dostává i vstup. Návrh odliší čárkovaný obrys štítku a dutá čárkovaná cenovka (`isDraftLabel`). Čekající vstup má na telefonu barvu strany (modrá/červená) místo šedé, aby byla cenovka vidět; neověřené čáry zůstávají šedé.
- **✎ na SL/TP** už se na čáru nepřidává; list správy SL/TP dál otevírá tlačítko „Správa SL a TP“ v liště pozice. Jen zobrazení (INV-UI): žádná cesta příkazu se nezměnila.
- **Ověření:** místní simulace telefonu (`rithmic-phone-simulation`): čekající limit `BUY 1 LIMIT ×` + modrá cenovka, pozice `LONG 1 +$ BE ×` + cenovka, SL/TP `SL 1 −$18.00 ×`. Celá sada testů a `tsc --noEmit` prošly. Čára návrhu vstupu na telefonu v simulaci nevyvolána (jen přes kód), skutečný iPhone neověřen.

### 2026-11-26 — Claude: magnet při přesunu celé kresby (NENASAZENO, větev `claude/chart-tf-duplicates-20261125`)
- **Příčina:** magnet chytal jen při tahu za úchyt. Při přesunu celé kresby (tělo position boxu, čára, obdélník) se nepřichytávalo vůbec — schválně, aby se kresba nezdeformovala. Vodorovná čára tažená mimo svůj bod navíc se silným magnetem uvízla: CandleKit posouvá kresbu po krocích (aktuální body + posun), takže přichycený bod se v dalším kroku přichytil zpět.
- **Oprava (`services/chartDrawingMagnet.ts`, 4. parametr `installDrawingMagnet`):** při tahu za tělo (pozná se z `controller.drag`) se pamatuje nepřichycená poloha a přichycení se počítá z ní; všechny body se posunou stejně, tvar zůstává. Position box a vodorovná čára se chytají cenou na úroveň přes viditelné svíčky, kresby s více body přichytí bod, který je ke své svíčce nejblíž. Platí pro telefon i PC (stejný řadič).
- **Ověřeno:** telefonní QA simulace syntetickými dotyky (silný magnet): čára, obdélník, position box a vodorovná čára se chytají a tvar drží; 4 nové testy, celá sada 4118 prošla, tsc čistý. **Neověřeno:** PC myší v prohlížeči, skutečný iPhone (build v telefonu je starší, ef3c1d3c).
- **iPhone:** build z `50f28ccb` nainstalován přes stávající appku a spuštěn na LIVE (26. 11.); Filipem zatím neověřeno. Web dál nenasazen.
- Zkoušené „zaostření“ na vybranou kresbu (ztmavení okolí) Filip zamítl — commit fc76b0f5 vrácen (0ffd2a52), nestavět.

### 2026-11-25 — Claude: iPhone build z větve `claude/chart-tf-duplicates-20261125` (ef3c1d3c) nainstalován; web NENASAZEN

- Na Filipovo „dej do telefonu“: `ios:sync` + `xcodebuild` z worktree `~/alphatrade-worktrees/chart-tf-dup` (vlastní `node_modules`, `.env.local` symlinkem), instalace přes stávající appku bez odinstalace (přihlášení a spárování zůstává), spuštěno na `alphatrade-native://live`. Větev obsahuje celý `origin/main` (4c18fd86) + opravy grafu z dnešních zápisů níže.
- Web (push na main) čeká na Filipovo „nasaď“ — telefon je teď napřed před webem. Volné místo na disku po buildu 6,4 GB.

### 2026-11-25 — Claude: telefon — magnet a vodicí čára při úpravě position boxu (NENASAZENO, stejná větev)

- Zjištění: magnet při tahu úchytu SL/TP hledal jen u svíčky pod ukazatelem ±1. Na PC si myš k cílové svíčce dojede, prst na telefonu ale drží úchyt u levého okraje boxu → chytit šly jen tři svíčky u vstupu, což vypadá jako „magnet nefunguje“.
- Nově `createPriceLevelMagnet` (`services/chartDrawingMagnet.ts`): cena úchytu se chytá na nejbližší OHLC ze všech VIDITELNÝCH svíček, jen podle výšky (slabý do 14 px, silný vždy). `installDrawingMagnet` má třetí parametr; graf ho dává jen při `phoneLayout`, jinak vrací `null` a platí původní chování. Týká se úchytů TP, SL a vstupu (cena); šířka boxu a tah celým boxem beze změny.
- `DayTouchDrawLayer`: při tahu úchytu ceny position boxu vodorovná čárkovaná čára přes graf se štítkem ceny na ose (`data-drag-guide`), i s vypnutým magnetem. Po tahu se maže kříž — běžný magnet ho při tahu zobrazuje přes `setCrosshairPosition` a po zvednutí prstu zůstával viset (další příčina „kříž zůstává, když nemá“).
- Ověřeno simulovanými dotyky v náhledu: TP 25008,50 → 25012,25 (úroveň svíčky mimo okolí vstupu), čára během tahu, po tahu bez čáry i kříže. iPhone neověřen.

### 2026-11-25 — Claude: telefonní graf — kříž, který nezůstává viset, magnet na kříži, nové plus (NENASAZENO, stejná větev)

- Kříž: Lightweight Charts po dlouhém podržení drží „režim sledování“ až do klepnutí PŘÍMO do plochy grafu a nemá API na ukončení. Klepnutí jinam (lišta, tlačítko, list) kříž nechalo. Nově `services/chartTouchCrosshair.ts`: `exitTouchCrosshair` pošle ploše grafu umělé klepnutí bez pohybu (obyčejná `Event` s poli `touches`/`changedTouches` — knihovna nic jiného nečte) + `clearCrosshairPosition`. Volá se při dotyku mimo graf (kromě prvků s `data-crosshair-keep` = plus), při odchodu z appky a při otevření listu z plusu. Jen `phoneLayout`, jen ne-myš.
- `touchcancel`: knihovna ho neřeší (jen zruší časovač dlouhého podržení) a přerušený dotyk si dál vede jako aktivní → další `touchstart` zahodí. `installTouchCancelRepair` jí ho dořekne jako `touchend`. Je to preventivní oprava podle čtení kódu knihovny; že přesně tohle byl Filipův případ, není doložené.
- Magnet: na telefonu chytá i samotný kříž (bez kreslicího nástroje) — podmínka v `handleCrosshairMove` rozšířena o `phoneLayout`. Přesná cena kříže jde do `dataset.atCrosshairPrice` na prvku grafu a plus ji čte (z pixelu by se po přichycení nemusela trefit na tick). PC beze změny (magnet jen při kreslení).
- Plus u kříže: hranatější skleněná pilulka 30×24 těsně u osy, barvy `--dj-plus-*` pro tmavý i světlý motiv. Štítky kříže (cena, datum a čas) se při otevření listu schovají (`hideExactCrosshairOverlays`).
- QA: telefonní stránka má přepínač Světlý/Tmavý. Dotyky jdou v náhledu simulovat stejnou umělou událostí na horním plátně plochy grafu (`table tr:first-child td:nth-child(2) canvas`, poslední); dlouhé podržení = `touchstart`, 400 ms, `touchend`.
- Ověřeno jen v náhledu prohlížeče se simulovanými dotyky; skutečný iPhone (WKWebView) neověřen.

### 2026-11-25 — Claude: zdvojené FVG a pozice po přepnutí timeframu — oprava (NENASAZENO, větev `claude/chart-tf-duplicates-20261125`)

- Příznak (Filip, PC i telefon): po přepnutí 1m → jiný → 1m jsou FVG sytější a pozice v grafu dvakrát, „přichycené“.
- Příčina: `CandleKitTradeChart.handleReadyLatest` bral nový objekt `api` jako nový graf a evidenci vrstev jen vynuloval. ChartView ale vydá nové `api` i nad STEJNÝM grafem, kdykoli se změní objekt nastavení kreslení — tj. při sdílené vrstvě kreseb pokaždé, když se změní okno dnů (`layer:od:do`) nebo se vrstva zapne: v LIVE na PC při přepnutí timeframu (jeden graf přes všechny intervaly), na telefonu a v deníku když se dočte starší historie / přejde půlnoc / vrstva naběhne po startu. Staré vrstvy (FVG, levely, popisky struktury, průběh pozic, značky) zůstaly na sérii a kreslily se znovu; stará vrstva průběhu pozic navíc držela starý kreslicí engine.
- Oprava: `services/chartOverlayArtifacts.ts` — před každou přestavbou se vše z evidence odpojí od grafu, ke kterému to bylo připojeno (zaniklý graf = chyba se spolkne). Značky vstup/výstup (`createSeriesMarkers`) se nově evidují taky; dřív přibývaly při každé přestavbě i bez změny api. Test `tests/chartOverlayArtifacts.test.ts`.
- Ověřeno v náhledu (simulace Rithmic, `?vrstva=1`): PC 4× přepnutí 1m↔5m — dřív 10 → 16 → 22 → 28 vrstev na sérii a neprůhledné FVG, teď 10 → 13; telefon 6 změn vrstvy — dřív 11 → 31, teď stále 11. Backtest s jedním grafem chybu neměl (nový graf na každý timeframe, kresby tam jsou per timeframe).
- Zbývá (neviditelné): `IndicatorController` v CandleKitu při odpojení zahodí svůj prázdný plugin značek bez `detach()` → +1 prázdná vrstva na každou výměnu kreslicího ovladače. Chce úpravu patche knihovny.
- QA: `tests/qa/start.mjs` bere `QA_PORT` a `QA_CACHE_DIR` (víc worktree vedle sebe); syntetické svíčky backtestu mají každých 45 min skok 5 b → vznikají FVG; `rithmic-simulation.html` a `rithmic-phone-simulation.html` s `?vrstva=1` zapnou sdílenou vrstvu kreseb se smyšleným uživatelem (tabulky zůstávají zavřené). Počítání vrstev: obalit `attachPrimitive`/`detachPrimitive` na prototypu série; na telefonní stránce se api hledá přes React fiber (není tam `__atPanels`).

### 2026-11-25 — Claude: zrychlení cesty alertu do iPhonu — předem navázané spojení k Applu, předehřátí ze služby (NENASAZENO)

- Oprava předchozího zápisu: arn1 POMOHLO. Měření z logu funkce (7 spuštění 16:08–16:20): obchod → server 230–440 ms, RPC 35–200 ms, čtení před odesláním 110–280 ms, volání APNs 350–500 ms → obchod → Apple přijal ≈ 0,9–1,1 s (před arn1 ~2–2,5 s). Vzorek 15:32 (2,5 s) byl studený start po nasazení; sandbox APNs není pomalý. Poučení: nesoudit z jednoho vzorku.
- Okamžitá karta (09d28b73) NASAZENA web + iPhone, služba restartována 16:18 z c20f23ef. Naostro nepotvrzeno Filipem.
- Nově (lokálně): `prewarmApns()` — spojení k Applu se začne navazovat hned po ověření podpisu spuštění, běží souběžně s RPC a čtením, na konci TÉHOŽ požadavku se zavře (`release`, počítadlo držitelů). Mezi požadavky se nic nedrží (uspaná funkce = mrtvé spojení = čekání na timeout). Jen pro `keepSession` (upozornění na cenu); cron a ostatní odesílání beze změny.
- Služba: `warmIfNear` — cena do 0,1 % od hlídané úrovně → nejvýš jednou za 25 s podepsané `warm` (probudí funkci, drží spojení služba → server; k Applu se nepřipojuje, DB nečte). `post` hlídače přes `node:https` s keep-alive; chyba (ne timeout) na znovupoužitém spojení = jedno okamžité opakování na novém.
- Critic: OK S VÝHRADAMI k první verzi (držení spojení mezi požadavky: mrtvé spojení stojí celý timeout; `warm` vracel dřív, než se spojení navázalo; selhání jedné žádosti nechalo sourozence viset; timeout se opakoval). Vyřešeno změnou návrhu (spojení jen v rámci požadavku), `request.on('close')`, bez opakování po timeoutu; druhé kolo kritiky neproběhlo. Nové testy chování `tests/apnsHeldSession.test.ts` (falešné HTTP/2). 4088 testů, tsc čisté, služba typově zkontrolována zvlášť.
- NASAZENO 25. 11. ~16:40 (web f10453a8, služba restartována Filipem z bdb8aeac). Měření 6 spuštění 17:01–17:05: obchod → Apple přijal **416–664 ms** (střed ~530 ms; před tím ~0,9–1,1 s, ráno 2–2,5 s). Obchod → zápis 100–250 ms, volání APNs 115–270 ms.
- Cena: `warm` až ~144 volání funkce za hodinu, když cena stojí u úrovně (krátká, bez DB) — sledovat proti rozpočtu Vercelu.

### 2026-11-25 — Claude: alerty rovnou ze služby do otevřené appky (NENASAZENO); arn1 nasazeno, cesta do iPhonu se nezrychlila

- arn1 NASAZENO (47992465, hlavička `fra1::arn1`). První spuštění po nasazení (15:32): obchod → zápis 334 ms, zápis → odeslání do APNs 2,4–2,7 s — tedy BEZ zlepšení. Dotazy do DB to nebyly. Podezření: registrované zařízení má `environment = development` (build z Xcode) → server posílá přes `api.sandbox.push.apple.com`, který bývá o řád pomalejší než produkční. Neprokázáno — přidáno měření do logu funkce (`[price-alerts] apns <prostředí> <stav> <ms>`, `zápis/doručení ms`).
- Přímé spuštění: služba při křížení rozešle připojeným appkám `{type:'alert-fired', alertId, version, triggerId, user}` (`alertWatch.onFired` → `broadcast`); appka (`useRithmicLocalTrading.onAlertFired` → `useRithmicAlertWatch` → `store.fired`) vloží místní událost s `id = triggerId`. `priceAlertEventFromRow` bere jako klíč události `trigger_id`, takže událost ze serveru místní jen nahradí a karta nezazní dvakrát. Jen zobrazení (INV-UI-01); „jednou“, odstup a strop dál rozhoduje server.
- Brány `fired()`: stejný uživatel (otisk), skutečný trh, upozornění aktivní, stejná verze, žádná čekající úprava. Jinak kartu ukáže až server.
- Critic: OK S VÝHRADAMI; N1 (karta se špatnou úrovní po posunu čáry — zpráva nenesla verzi) opraveno před commitem. Vědomě zůstává: karta za křížení, které server vzápětí odmítne (zastaralý stav, výpadek serveru); místní událost zmizí dalším čtením. Jednorázově po nasazení může událost mladší 30 s zaznít znovu (změna klíče v cache).
- Dorovnáno do main: `tick.tradePrice` (dosud jen ve větvi služby); obnoven `tests/priceAlertServerStore.test.ts` z archivu. 4077 testů, tsc čisté, služba typově zkontrolována zvlášť.

### 2026-11-25 — Claude: zpoždění alertů změřeno; funkce spuštění do arn1 (NENASAZENO)

- Měření z `price_alert_events`/`price_alert_outbox` (5 spuštění 14:53–14:55, ostrý trh, služba Rithmic `cteni`): obchod na burze → zápis události v DB **340–600 ms**; zápis → odeslání do APNs **1,3–1,9 s**. Karta v otevřené appce jde přes Realtime hned po zápisu (~0,5 s + Realtime), oznámení v iPhonu ~2–2,5 s + doručení Applem (neměřeno).
- Příčina: `api/price-alerts/watch.ts` běžel v `iad1` (hlavička `fra1::iad1`), databáze je ve Stockholmu → Mac→Washington a pak ~6 dotazů za sebou přes Atlantik (RPC, výběr fronty, převzetí řádku, událost, upozornění, zařízení), teprve potom APNs.
- Oprava: `vercel.json` `functions` → `api/price-alerts/watch.ts` v `arn1` (vedle DB, ~30 ms z Prahy); v `drainPriceAlertOutbox` se událost a zařízení čtou souběžně. Test hlídá region. 4053 testů, tsc čisté.
- Vedlejší nález: ke každému spuštění vznikají 2 APNs řádky (dvě registrovaná zařízení — pravděpodobně starý token po čisté reinstalaci) a 2 webové řádky (staré webové odběry, uzavírají se jako expired).
### 2026-11-25 — Claude: alerty a oprava svíček NASAZENY (web + iPhone 537c0d47); větev služby spojena s main

- Web: push main 537c0d47, Vercel READY, `/api/price-alerts/watch` bez tokenu vrací 401. iPhone: build z 537c0d47 nainstalován přes stávající appku (bez odinstalace, přihlášení i spárování zůstává).
- Zjištění: služba nad Lucidem běží z větve `claude/rithmic-night-20261117` (6a2ad307), která má 8 commitů mimo main (Touch ID převzetí běhu, zahřátí historie a sdílená telefonní session, `hasPendingWrites`, deník příkazů, zavření × z telefonu bez SL). Pouhý přechod služby na main by je ztratil.
- Řešení: větev `claude/rithmic-service-20261125` = main + merge té větve (worktree `~/alphatrade-worktrees/rithmic-service`). Konflikty: `rithmicBroker.ts` (obě metody), `devTradeServer.ts` (alerty + oprava svíček vedle převzetí běhu), `rithmicCandleSeed.ts`, `RithmicPhoneChart.tsx` (sdílená session + alerty + lišta účtu). tsc čisté, 4064 testů zelených.
- Critic (`copier-design-critic`): OPRAVIT PŘED COMMITEM kvůli nenastageovanému testu (opraveno), jinak OK S VÝHRADAMI. Ověřil, že obchodní cesta služby se proti 6a2ad307 nezměnila (`localExec`, `orderJournal`, `lucidHandoff`, ochrana beze změny; v `devTradeServer.ts` přibyly jen alerty, oprava svíček a `pnl`). Výhrady (jen zobrazení/oznámení): rozpracované čtení historie může přepsat opravenou svíčku v cache; změna alertů těsně před převzetím se nemusí uložit (appka ji pošle znovu); alerty smí poslat i zařízení s rozsahem jen pro čtení; chybí testy chování pořadí zpráv a souběhu opravy s historií.
- Po prvním restartu (Filip, režim `cteni`, souhlas z 19. 11. vypršel → `obnovit` nejde) služba měla klíč i 6 upozornění, ale `feed:false`: `devTradeServer.ts` předával hlídači `tick.price`, které neexistuje (správně `tick.tradePrice`). `scripts/` je mimo tsc, proto to prošlo. Opraveno v 70af2a41 jen ve větvi služby (main chybu má, ale web ten soubor nepoužívá), hlídací test přidán; služba typově zkontrolována samostatným tsconfigem. Chce další restart.
- NENASAZENO / NEOVĚŘENO: spojená větev není v main (klientské části 8 commitů — sdílená telefonní session, rychlejší reconnect — tedy nejsou na webu ani v iPhonu). Služba se z ní spustí až restartem, který dělá jen Filip (`scripts/rithmic/lucid.sh obnovit`). Naživo neověřeno: převzetí běhu ze 6a2ad307, alerty na Lucidu, oprava svíček po skutečném výpadku.

### 2026-11-25 — Claude: upozornění na cenu hlídá služba Rithmic; oprava svíček po výpadku cen (NENASAZENO)

- Lokální commity ve větvi `claude/remove-tradovate-20261123` nad main: f7cf3266 (svíčky) + commit upozornění. Nic není pushnuto; služba nad skutečným účtem běží dál ve staré verzi z `~/alphatrade-worktrees/rithmic` (6a2ad307) — restart dělá jen Filip a ten checkout je před tím potřeba aktualizovat.
- **Svíčky po výpadku cen:** minuta, ve které se ceny obnovily, se skládala jen z ticků po obnově (24. 11. 8:12 mělo PC otevření 26 898,25 místo 26 903,25; telefon připojený později ji měl z historie správně). Služba teď po skončení té minuty přečte dotčené minuty z historie (jeden malý dotaz, čekající opravy se slučují, nejvýš 2 pokusy) a pošle zprávu `bars` s hranicí `through`; graf, telefon i deník přepíšou jen dokončené minuty (`services/rithmic/barRepair.ts`, `patchSeedCandles`). Critic: OK s výhradami, zapracováno.
- **Upozornění na cenu:** po odstranění Tradovate workeru je nehlídal nikdo (PC je v Rithmic grafu ani nekreslilo, telefon je kreslil a nikdy nespustil). Nově: `services/rithmic/alertWatch.ts` ve službě vyhodnocuje každý obchod z burzy obnoveným čistým jádrem (`services/priceAlertWatchCore.ts`, `lib/priceAlertCross.ts` z archivu), křížení podepsané hlásí `api/price-alerts/watch.ts` → `trigger_price_alert` (o „jednou“, odstupu a stropu rozhoduje DB) → událost přes Realtime + APNs (`server/priceAlertOutbox.ts`, jen iPhone; webový push zmizel).
  - Klíč hlídače: `grant` vydá přihlášenému uživateli klíč = HMAC(serverový klíč DB, štítek:userId); appka ho službě předá místním spojením (`alerts-key`) spolu se seznamem (`alerts-set`). Umí jen ohlásit křížení existujícího upozornění téhož uživatele. Odvolání všech = zvednout `GRANT_LABEL`. Žádná nová proměnná na Vercelu, žádná migrace.
  - Zprávy o upozorněních nejsou příkaz: vyřizují se před rozpočtem obchodních příkazů (vlastní strop 12/10 s), v appce nejdou do deníku příkazů ani mezi nejisté (`UNTRACKED_OPS`). Stav `alerts` nese otisk seznamu a uživatele — „Hlídá služba Rithmic“ se ukáže jen při přesné shodě (INV-UI-03). Zkušební systém a jiný trh než NQ/MNQ se nehlídají. Po výpadku cen se bere jen nová výchozí cena (nic se nedohání).
  - Critic: OPRAVIT PŘED COMMITEM → opraveno (rozpočet příkazů, shoda podle počtu, klíč jiného uživatele, CORS pro iPhone, zaseknuté čekání, ES kontrakt, záložní jméno SUPABASE_URL, dohnání fronty doručení).
  - Neověřeno naostro: celý řetěz běží až s novou službou + nasazeným webem/API + novým buildem iPhonu. Známé meze: nedoručené oznámení dožene až další spuštění (cron není); posun hodin Macu > 60 s = zahozený klíč; telefon na zkušebním systému upozornění dál kreslí.
- Náhled návrhů vzhledu upozornění: `mockups/alerts-preview.html` (4 podoby čáry, 3 oznámení, formulář, seznam) — jen návrh, UI se zatím neměnilo.
- Zjištěno: obchodní spojení služby stojí od 22. 11. 7:58 (Rithmic od 21. 11. odmítal přihlášení k účtu, služba se zastavila kvůli rozpočtu přihlášení); ceny běží.

### 2026-11-24 — Claude: obrazovka Kopírka (Rithmic) — čáry, skupiny, průvodce, ukázka; úklid textů

- Web b1b521c3 (+ f91693af) NASAZEN, iPhone přeinstalován ze stejného commitu.
- Texty: zbylé „Tradovate“ v deníku, Labu, účtech, hodnocení obchodu a formuláři pryč (neutrálně „import od brokera“); mrtvý „Test snapshotu TradingView“ z Nastavení i `sendNativeSnapshotTestPush` smazány. LIVE texty ve skupinových větvích zůstaly (zmizí s tím kódem).
- Kopírka (jen zobrazení, `components/copier/*`): čáry leader → followeři podle náhledu 22. 11. (do 3 followerů karty s čarou, jinak mřížka se sběrnicí; teče jen u zapnuté skupiny, červená u problému), na telefonu „kmen“ s odbočkami k řadám; záložky skupin s animací, průvodce novou skupinou (4 kroky, účet jen v jedné skupině, strop kontraktů výchozí VYPNUTÝ → `maxContracts: number | null`), přejmenování a smazání skupiny z ⋯ (smazat jen vypnutou bez pozic); karta dne přes „Skupina dnes ›“.
- Ukázková data (`CopierDemo.tsx`, scénáře před / v obchodu / po / problém, 3 skupiny + volné účty): lišta „Ukázka“ jen ve vývojové appce a v appce v iPhonu (Filip chtěl vidět v telefonu); webový build ji neobsahuje (ověřeno grepem buildu). Akce mění jen stav v paměti; skutečná záložka dál nemá napojené žádné akce (INV-UI-01). Critic se nespouštěl — jádro kopírky se neměnilo.
- Past: nová třída `.cp-sw` přebila přepínače v tabulce followerů → přejmenováno na `.cp-capsw`.

### 2026-11-23 — Claude: odstranění Tradovate, TradingView a IBKR z appky — fáze 0 a 1 (worker odinstalován)

Rozhodnutí Filipa: přechod čistě na Rithmic (+ starší Databento). Tradovate (kopírka, OAuth, import deníku,
LIVE), zdroje ceny/svíček z TradingView a IBKR a ruční Tradovate CSV import jdou z appky pryč. Zůstávají
obchody v deníku včetně screenshotů z kopírky a Pine indikátory ve složce `tradingview/`. Přes Tradovate už
Filipovi nic neběží. Budoucí Rithmic kopírka se nestaví na Tradovate architektuře (DB fronta, relay,
REST čtení, rozpočty dotazů = zdroj latence); přebírá se jen `docs/COPIER_INVARIANTS.md`, scénáře testů
a případně malé čisté funkce z archivu.

- **Archiv kódu:** tag `archive/tradovate-final-20261123` (= 422a65e4, pushnut) a ověřený bundle všech
  372 refů `~/AlphaTrade-backups/code/alphatrade-tradovate-final-20261123.bundle` (66 MB).
- **Záloha DB (cílená):** `~/AlphaTrade-backups/supabase/manual-tradovate-20261123/tradovate-tables.dump`
  (325 MB, 42 tabulek: tradovate_*, copier_*, copy_groups, tradecopia_*, tv_*, mac_companion_*, trades,
  accounts, importy, soukromé poznámky; BEZ dat `tradovate_oauth_connections`). Noční úplná záloha
  padá 21.–23. 11. (server zavírá spojení během pg_dump), poslední úplná 20. 11. — před DROP tabulek
  je podmínkou čerstvá úplná záloha.
- **Worker odinstalován 08:34** po verdiktu `copier-design-critic` (OPRAVIT PŘED PROVEDENÍM → opraveno):
  tvrdá brána (armed=false, retiredGroup, nic rozpracovaného), `launchctl bootout` + `disable`, čistý
  STOP v logu, plist i celý adresář stavu přesunuty do `~/AlphaTrade-backups/copier-final-20261123/`
  (soubor NESPOUSTET.txt). Worker od 19. 11. běžel bez skupiny a účty 72663786/88/85 neviděl, takže
  jeho „flat“ nic nedokazoval. Otevřený incident manualRecovery bb9faaa4 (18. 11., follower 72663788
  pozice 10 MNQZ6, deník později 0) zůstává v archivu neuklizený.
- **Zbývá na Filipovi:** ruční kontrola všech Tradovate loginů (Lucid, Tradeify, FundedNext; účty
  72663784–88, 61038658) na pozice a working/Suspended příkazy PŘED zrušením OAuth; odvolat zařízení
  „AlphaTrade Mac · FundedNext“ (c8b90c47) v LIVE → Připojení; pak zrušit OAuth na všech loginech.
  Brzdy OFF/Kill v UI teď nic nebrzdí — jediná brzda je přímo v Tradovate.
- **Doplněno týž den (souhlas Filipa):** Filip ověřil, že na žádném loginu není pozice ani příkaz.
  Fronta `tradovate_copier_commands` bez pending (jen 2 staré `claimed` z 13. 9.). Jednou transakcí
  zrcadlící `revokeTradovateCopierDevice` / `disconnectTradovateConnection` odvolána všechna 4 zařízení
  (c8b90c47 + 3 stará z MacBooku) a odpojena 2 připojení (Lucid 33ae034f, 7cce8c5b): tokeny smazány,
  `disconnected`/`user`. Grant na straně Tradovate formálně trvá, ale tokeny nikdo nedrží (ani záloha).
  Cron `journal-import` od teď nemá co číst.
- **Zmrazení obchodů (návrh, nic nezapsáno):** 5 455 obchodů, z toho 1 550 potvrzených z Tradovate
  importu (`copierTradeId` `journal:*`, jediný uživatel). Všech 18 povolených polí faktů je v `trades.data`
  už identických s `tradovate_journal_positions.facts` (P&L −35 024,60 USD na cent) → čísla netřeba
  přepisovat. Přenést: historii fillů (1,8 MB, Filip: do soukromé tabulky) a 2 042 vazeb screenshotů
  (1 016 obchodů). Deník jim čísla bere za běhu z `tradovate_journal_positions` a bez
  záznamu je SCHOVÁ (`mergeJournalTradeFacts`); graf obchodu bere `executionHistory`, screenshoty jdou
  přes view `journal_trade_snapshots` (bucket `copier-snapshots`). Před DROP se musí fakta,
  historie a cesty screenshotů zapsat k obchodům.
- Mazání kódu běží ve worktree `~/alphatrade-worktrees/remove-tradovate`, větev
  `claude/remove-tradovate-20261123`; nic se nepushne, dokud nebude zmrazení hotové a ověřené
  (push na main = produkce).

- **Zmrazení provedeno a vlny 1–2 nasazeny (Filip „můžeš nasadit hned“):** migrace
  `20261123100000_freeze_tradovate_journal` aplikována (1 550 historií v `trade_execution_history`,
  1 016 obchodům vazby screenshotů v `trades.data.copierSnapshots`); deník čte jen `trades` + tuto tabulku.
  Kód: ~836 souborů / ~200 500 řádků pryč (Tradovate API, worker, relay, OAuth, import deníku, nevzaté
  obchody, `extension/`, `macos/AlphaTradeStatus`, Tradovate LIVE desk a UI kopírky). LIVE = nový
  `components/LiveDesk.tsx` jen pro Rithmic (Graf + Kopírka), sdílené komponenty dostávají prázdný stav
  kopírky `lib/liveNoCopier.ts`. `copier-design-critic`: OK s výhradami (INV-UI-01/02/03, INV-FRESH-03,
  INV-DEFAULT-02); opravena mrtvá navigace „přehled“ → Kopírka. Výhrada: po pádu Rithmic grafu není
  v appce brzda (platilo i dřív). tsc, 4 309+ testů, build zelené. Obchod z nového desku naostro NEOVĚŘEN.
  Zbývá vlna 3 (~85 souborů s Tradovate/kopírka v názvu kvůli typům, AccountsManager OAuth, iOS widgety),
  vlna 4 (DROP tabulek po čerstvé úplné záloze), úklid worktree.
- **Účet za Vercel (rozbor 1. 8.–22. 11.):** ~179 USD vypočtené ceny, z toho ~105 USD spotřeba nad
  poplatek Pro. Největší položky: paměť a CPU funkcí (~52 USD — hlídač kopírky v minutovém cronu
  `send-alerts` a `journal-import`, který od 14. 10. běžel každou minutu s rozpočtem až 300 s), buildy
  (~29 USD — každý push buildil dva projekty a k tomu náhledy větví), volání a přenosy relaye (~20 USD).
  Cíl Filipa: vejít se do 20 USD měsíčně. Opatření: Tradovate serverová část pryč (vlna 1), nově
  `ignoreCommand` ve `vercel.json` → `scripts/vercel-ignore-build.sh` (builduje se jen `main` a jen když
  se změní web nebo API; dokumentace, testy, iOS, Pine, skripty a migrace build nespouští), projekt
  `oauth-data-probe` (kopie appky z 15. 8. kvůli Tradovate OAuth) určen ke smazání. Zbylý minutový
  cron `send-alerts` je levný (1.–14. 8. stál ~0,01 USD denně), frekvence se neměnila kvůli oknu ±1 min
  u připomínek. Za týden ověřit vyúčtování.
- **Vlna 3, první část (nasazeno 8cecffe7):** pryč klient iOS widgetů a Live Activity (při odhlášení se
  jen uklidí zbytky), TradingView alerty v Nastavení, Mac párovací deep link (`lib/appDeepLink.ts`
  drží jen `?page=`), Tradovate onboarding a stav OAuth ve správě účtů (kokpit jede ze snapshotů
  a pravidel firmy, obecný typ `lib/propAccountProfile.ts`), živá Tradovate pozice v grafu deníku,
  čtení stavu workeru, IBKR klient, skripty TradeCopia. Otevřené: odkud má graf deníku brát dnešní
  živé svíčky (soubor z workeru už nikdo nezapisuje) — čeká na Filipa; na tom visí smazání kanálu
  ceny TradingView/IBKR a zbytku typů kopírky.
- **Vlna 3, druhá část — dnešní svíčky deníku z Rithmicu (Filip: „Z Rithmic služby“):** graf dne bral
  posledních ~25 h ze souboru, který psal odinstalovaný worker (TradingView/IBKR). Nově
  `lib/rithmicDayCandleSource.ts` + `hooks/useRithmicDayCandles.ts`: pasivní druhé spojení na místní službu
  (jen poslouchá `hello`, ticky a tep; neposílá nic, ani měření — `measure: false` v `RithmicLocalConnection`).
  Rithmic Test, cizí kontrakt a zpráva bez systému se odmítnou; bez služby stav „nedostupné“ po 5 s
  a další pokus jednou za 20 s. Bez nákladů na Vercelu (spojení jde z prohlížeče přímo na Mac).
  Smazán kanál ceny TradingView/IBKR, živý překryv P&L, předběžné svíčky z TV v detailu obchodu
  (čerstvý obchod má graf až z Databenta) a Tradovate OAuth klient. Telefonní LIVE graf bere cenu,
  kotaci i kontrakt jen ze slotu služby; bez něj kotace není a nic se neodešle (přísnější než dřív).
  `copier-design-critic`: OK s výhradami (INV-UI-01/03/04, INV-FRESH-03, INV-DEFAULT-02), výhrady
  opraveny (backoff, lhůta, žádné měření, kontrakt, díry ve skriptu pro Vercel: prázdná větev a redeploy
  téhož commitu se buildí). NEOVĚŘENO: graf deníku s běžící službou v přihlášené appce a na iPhonu.
  Zbývá z vlny 3: typy Tradovate kopírky ve sdíleném LIVE kódu (`copierRuntimeController` aj. — jen typy).
- **Vlna 3, třetí část — jádro Tradovate kopírky smazáno:** ~31 700 řádků (`copierRuntimeController`,
  `copierRunner`, `copierManualActions`, `copierStore`, korelátory a outboxy závorek/OSO/cancel,
  `localCopierAgentProtocol`, `copierRiskConfig`…) drželo v kódu jen šest typů, které čte sdílený LIVE kód.
  Ty jsou i se svým uzávěrem (21 deklarací, beze změny pole či volitelnosti) v `lib/liveCopierTypes.ts` —
  jen typy, hlídá to test. `copierLeaderEventSource` zůstal jako referenční příjemce událostí v
  `tests/helpers/` (testy Rithmic brokera). Přejmenováno: `ChartColorPicker`, `lib/liveTab.ts`
  (`LiveTabId`), `lib/cmeDisplayDay.ts`. `docs/COPIER_INVARIANTS.md` má hlavičku: pravidla jsou zadání
  pro budoucí Rithmic kopírku, dnes je žádný kód nevynucuje. `copier-design-critic`: OK s výhradami
  (INV-UI-01/03, INV-FRESH-03, INV-DEFAULT-01), výhrady k testům opraveny. LIVE graf PC i telefon ověřen
  v lokální simulaci (falešný broker). **Nasazeno 23. 11. večer** po Filipově „Ano, nasadit“: web eee0e3fd
  (Vercel už builduje jen jeden projekt, `oauth-data-probe` Filip smazal), iPhone čistá instalace téhož
  commitu. NEOVĚŘENO: graf deníku s běžící službou v přihlášené appce a na iPhonu.
  Co ve sdíleném LIVE kódu zbývá (další kolo, zásah do obrazovky s penězi): větve pro skupinu
  a kopírku v `LiveTradingScreen`, `useLiveChartData`, `tradecopiaLiveService`, `tradovateLiveView`,
  `copierEngine` + outboxy přes `groupLimitLifecycle` a `manualEntryPreview` (~41 souborů s Tradovate
  nebo kopírkou v názvu). Dál vlna 4: DROP tabulek po čerstvé úplné záloze.
- **Noční záloha opravena (23. 11. večer):** nepadala kvůli serveru. Běžela napevno ve 3:30 a spoléhala,
  že Mac drží vzhůru worker kopírky; ten od 19. 11. běžel bez skupiny a 23. 11. zmizel, MacBook v noci na
  baterii spal a budil se na 2 s (DarkWake, `pmset -g log`), takže `pg_dump` i `psql` ztrácely spojení
  (FAIL 19., 21.; 22. a 23. mylně zapsáno jako PARTIAL „Storage neúplný“). Nově launchd kontroluje každou
  hodinu v :30 a `scripts/backup/nightly.sh` rozhoduje: jedna záloha denně, nejraději 3:00–7:00; jen když
  je Mac plně vzhůru (`pmset -g systemstate` s „Graphics“); zmeškanou noc dožene po 26 h, v obchodní
  době až po 44 h; běh drží Mac vzhůru přes `caffeinate -i`; spadlé spojení = FAIL; upozornění nejvýš
  jednou za 12 h. Test `tests/backupNightlyGate.test.ts` (falešná záloha, pmset a čas). Ověřeno naostro
  přes launchd: záloha `20261123T204206Z` OK (378 MB, 147 tabulek, 5 087 314 řádků, Storage 2452/2452).
  Tím je splněná podmínka čerstvé úplné zálohy pro DROP Tradovate tabulek (vlna 4). Zkušební obnova
  této zálohy neproběhla. Volno na disku 12 GB — záloha odmítne pod 11 GB.