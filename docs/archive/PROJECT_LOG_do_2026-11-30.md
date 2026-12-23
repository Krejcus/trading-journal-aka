# PROJECT_LOG — archiv od 23. do 30. 11. 2026

Přesunuto 20. 12. 2026 z `docs/PROJECT_LOG.md`. Původní záznamy zůstávají beze změny.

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