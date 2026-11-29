# Služba Rithmicu bez terminálu (návrh v2, 28. 11. 2026)

Stav: **fáze 1 postavena 28. 11. (zjednodušená, viz níže); fáze 2 BLOKOVANÁ druhým kolem oponentury** (SIGTERM od launchd
se dnes bere jako čisté ukončení i s pozicí; trvalý stav služby leží vedle skriptu → připnuté vydání by mělo jiný
souhlas/záznam ochrany než lucid.sh). Fáze 2 vyžaduje nejdřív přesun trvalého stavu na pevnou cestu a ukončení
v obchodě bez flat = incident. Původně: **návrh v2** po oponentuře (copier-design-critic, 28. 11.: v1 BLOKUJE — přepínání režimu restartem s otevřenou
pozicí). Filip 28. 11.: „pusť se komplet“; rozhodnutí: **jen Touch ID** (bez opisování věty), **čtení běží vždy**.

## Dnes (krátce)

`lucid.sh` v terminálu: `obchod` (souhlas `grantLiveTrading.ts` + opsání věty při startu), `obnovit` (Touch ID +
předání běžící obchodní služby, jen bez pozice), `cteni`, `zavirani` (opsání `ZAVIRAT`). Souhlas = soubor, platnost
≤ 24 h, strop kusů, povinný SL, kontrola každých 10 s. Jedna instance (zámek před přihlášením). SIGTERM → `stop()`
nečeká na běžící příkaz (devTradeServer.ts:1067).

## Model hrozeb (poctivě)

Chráníme se proti **nechtěnému nebo automatickému zapnutí obchodu** (skript, agent, chybný restart, starý soubor),
ne proti škodlivému programu s právy Filipova účtu — ten umí přepsat kód služby i klíč, stejně jako dnes umí psát do
terminálu. Úroveň „obchod zapíná jen člověk u Macu“ zůstává; podpis ze Secure Enclave ji dokládá lépe než opsání
věty (to projde i skript s pseudoterminálem). Cesta přes terminál (`lucid.sh`) zůstává jako záloha se stejným
pravidlem jako dnes.

## Dotčená pravidla

INV-DEFAULT-01/03, INV-RECON-01/02, INV-OUTBOX-01, INV-UI-01/02, INV-RISK-01/04, INV-WORKER-02/04, INV-TRAD-05/09,
INV-ARM-03 a pravidla služby (obchod spouští člověk; zavírání dnes chce TTY + `ZAVIRAT`).

## Základní pravidla v2

1. **Obchodní služba se nikdy nerestartuje zvenku.** Nikdo (launchd, lišta, sync) nepošle SIGTERM procesu v režimu
   obchod nebo zavírání. Přechody **obchod → zavírání** jdou **uvnitř procesu** (odvolání souhlasu; dnes už blokuje
   nové vstupy, devTradeServer.ts:759–766). **Zavírání/obchod → čtení** jen předáním, které si služba udělá sama:
   rozšíření stávající cesty `maintenance` (kontrola flat, žádné čekající příkazy, žádný nejistý zápis, `canRestart`)
   o cíl „čtení“; pak služba skončí kódem „předáno“ a naběhne čtení.
2. **Žádný supervizor nad službou.** Služba je přímo launchd job `com.alphatrade.rithmic-service`
   (`KeepAlive` s brzdou, `AbandonProcessGroup`), takže pád pomocných částí ji nezabije. Režim při startu určuje
   služba sama z trvalých souborů v Application Support:
   - čerstvý **podepsaný požadavek na obchod** (viz níže) → obchod;
   - jinak, když předchozí běh skončil **pádem v obchodě/zavírání** (trvalý záznam běhu) → **zavírání** + trvalý
     incident; druhý pád v řadě → **čtení** + poplach (zavírání pak jde z `lucid.sh zavirani` jako dnes);
   - jinak **čtení**. `mode`/požadavek na obchod nikdy nepřežije restart (INV-DEFAULT-01, INV-RECON-01).
3. **Připnuté vydání.** launchd spouští kopii kódu v `~/Library/Application Support/AlphaTrade/rithmic-service/<commit>`
   (instalační skript, jako noční záloha), ne živý checkout — upravený kód sám nenaběhne.
4. **Lidský krok = podpis ze Secure Enclave.** Při instalaci se vytvoří klíč P-256 s `.userPresence` (ověřeno 28. 11.:
   jde i z programu přeloženého `swiftc`). Lišta vytvoří požadavek {systém, uživatel, účet, strop, SL, platnost,
   `grantedAt`, jednorázový `nonce`}, text systémového dialogu Touch ID obsahuje celé shrnutí, podpis až po Touch ID.
   Služba:
   - před přihlášením ověří podpis, stáří ≤ 2 min a že `nonce` není v **trvalém seznamu spotřebovaných** — a nonce
     tam zapíše dřív, než se přihlásí;
   - při každé kontrole (10 s) ověřuje podpis a **plnou shodu** se souhlasem ze startu; platnost počítá ze startu;
   - podepsaný požadavek nikdy neplatí pro restart (jen pro jeden start).
5. **Incident přežije restart.** Pád, odmítnutý start, vyčerpaný rozpočet → trvalý záznam, ukazuje lišta i appka,
   dokud ho Filip nepotvrdí (INV-DEFAULT-03). Automatické kontroly ho nemažou.
6. **Rozpočet Rithmicu.** Čtení si nesmí vzít rezervu obchodu: přihlášení čtení jen při ≤ 12 z 20 přihlášení za hodinu
   a mimo posledních 25 % týdenního stropu dotazů; brzda KeepAlive podle trvalého okna přihlášení.
7. **Zavírání automaticky** (jen po pádu): totéž, co dnes `lucid.sh zavirani` — rušení vlastních čekajících vstupů
   z flat je výslovně zapnuté (aby po pádu nezůstal čekat vstup bez dohledu), přikoupení zrušená (:640).
8. **Ovládání:** místní unix socket 0600 (ne mobilní port ani Tailscale) pro lištu a `lucid.sh`. Odvolání jde vždy
   i bez lišty: `grantLiveTrading.ts --revoke` / smazání souhlasu. Lišta bez odpovědi služby = „stav neznámý“.
9. **Stahování historie (orderflow-sync):** jen když služba běží **ve čtení**, v denní přestávce CME počítané
   z America/Chicago (16:00–17:00 CT) nebo o víkendu; tvrdý konec pauzy 16:55 CT (resp. neděle 16:55 CT), pak
   čtení vždy zpět. V obchodě/zavírání nikdy.
10. **`lucid.sh` dál funguje:** požádá službu ve čtení o uvolnění (socket), po skončení se čtení vrátí; při obchodě
    přes lištu `lucid.sh` jen ohlásí, že služba běží.

## Pořadí

| Fáze | Obsah | Hotovo, když |
|---|---|---|
| 1 | Čtení jako launchd job z připnutého vydání; trvalý záznam běhu a incidentů; rozpočet čtení; socket + `lucid.sh`; pauza pro sync z CT | po přihlášení běží čtení; `lucid.sh obchod` projde; sync stáhne jen v přestávce; testy rozpočtu a okna |
| 2a | Podpis ze Secure Enclave, požadavek s nonce, ověření ve službě (start + každých 10 s) | testy: nepodepsaný, starý, znovu použitý, změněný souhlas obchod nezapne |
| 2b | Předání obchod/zavírání → čtení uvnitř služby; start podle záznamu běhu (pád → zavírání → čtení) | testy: přepnutí během příkazu, pád v obchodě, `mode` při startu |
| 2c | Lišta (Swift) | přepnutí na Rithmic Test / DEMO; na Lucidu jen Filip |

Každá fáze: testy, critic na diff, Codex u fází 2a–2b (jádro služby).

## Fáze 1 — jak je postavená (28. 11.)

Zjednodušení proti v2 podle 2. kola oponentury: bez supervizoru, bez připnutého vydání (stejná složka `results` jako
lucid.sh), bez pauzy uvnitř procesu — uvolnění = odpojení launchd úlohy (KeepAlive ji pak nespouští).
- `install-rithmic-read.sh`: launchd `com.alphatrade.rithmic-read` (RunAtLoad, KeepAlive, ThrottleInterval 30) spouští
  `node --import tsx/loader devTradeServer.ts … --read-only --order-flow` přímo (žádný npx potomek). Odmítne instalaci,
  když běží jiná služba nebo checkout nezná rezervu rozpočtu.
- Služba ve čtení: limity účtu nečte vůbec; týdenní strop dotazů 300 ze 400, přihlášení 12 z 20 za hodinu
  (`RMS_READ_ONLY_*`); zbytek zůstává obchodu a zavírání (INV-TRAD-09).
- `lucid.sh`: před startem zapíše značku se svým PID a úlohu čtení odpojí; po skončení (i Ctrl+C) ji vrátí jen když
  značka pořád patří jemu. `exec` odstraněn, aby trap doběhl.
- orderflow-sync: pozastaví (bootout) jen úlohu čtení, jejíž PID drží zámek služby, jen v přestávce CME podle
  America/Chicago (`services/rithmic/cmeBreak.ts`, rezerva 10 min před otevřením), stahovač má tvrdý `--until`
  (−2 min), čtení vrací ve `finally`; jinak úlohu čtení obnoví jen když neběží nic jiného a neplatí značka lucid.sh.

## Fáze 2-0 — příprava (návrh 28. 11., před oponenturou)

Cíl: odstranit dva blokery z 2. kola oponentury, **bez** změny toho, kdo a jak obchod spouští (dál jen `lucid.sh`
v terminálu). Nic z toho nepřidává cestu k zápisu u brokera.

Dotčená pravidla: INV-DEFAULT-01 (režim ani souhlas nepřežije restart jako „pokračuj“), INV-DEFAULT-03 (incident
přežije restart, smaže ho jen ruční potvrzení), INV-RECON-02 (automatické kontroly incident nemažou),
INV-TRAD-09 (rozpočet beze změny), INV-UI-01 (neznámé ≠ flat), pravidla služby (obchod spouští člověk).

### A. Trvalý bezpečnostní stav na pevné cestě

Dnes leží vedle skriptu (`<checkout>/scripts/rithmic/results/`): souhlas `live-trading-consent.json`, záznam ochrany
`dev-protection*.json`, značka výměny ochrany `protect-replace-*.json`, uložené výsledky `closes-*.json`, přístupový
klíč `dev-token`. Každý checkout má vlastní → služba z jiného checkoutu by měla jiný záznam ochrany a jiný souhlas.

Návrh: všechno pět do `~/Library/Application Support/AlphaTrade/rithmic/` (tam už jsou zámek, rozpočet, okno
přihlášení, zařízení, upozornění). Cesty z jednoho modulu `services/rithmic/serviceStatePaths.ts` (čistá funkce).
Přesun = **jednorázová migrace pod zámkem služby, před přihlášením**, pro každý soubor zvlášť:
- nová cesta chybí, stará existuje → kopie (tmp + fsync + rename) na novou, stará se přejmenuje na
  `<jméno>.moved-<čas>` (záloha, už se nečte);
- obě existují a mají stejný obsah → starou přejmenovat;
- obě existují a **liší se** → služba se **nespustí** (výpis obou cest; nikdy nevybírat sama). Výjimka: souhlas —
  viz níže;
- nečitelná stará (jiná chyba než ENOENT) → nespustit.
Souhlas: `grantLiveTrading.ts` píše jen na novou cestu a starou (v checkoutu, odkud běží) přejmenuje — nový souhlas
starý vždy nahrazuje. `--revoke` maže novou **i** starou cestu (odvolání musí fungovat i proti službě ze starého
checkoutu). Skripty, které čtou `dev-token` (pairDevice, nightSuite, measure*), jdou přes stejný modul.
Zůstává v `results`: `lucid.env` (konfigurace), deníky příkazů a order flow (jen diagnostika/zobrazení, čte je archiv).

### B. Trvalý záznam běhu + incident po nebezpečném konci

Soubor `run-<instanceKey>.json` vedle zámku: `{ lastRun: { runId, pid, mode: read|trade|close, startedAt,
state: running|ended-clean|ended-exposed, endedAt?, detail? }, openIncident: { at, message } | null }`.
- **Start** (po zámku, před přihlášením): když `lastRun.mode ∈ {trade, close}` a `state = running` (náš zámek
  máme, takže předchozí proces nezapsal konec = pád / SIGKILL / zavřený terminál) nebo `ended-exposed` →
  `openIncident` (pokud už není). Pak zapsat nový `lastRun` se `state: running`. Selhání zápisu → obchodní režim se
  nespustí; zavírání a čtení jen ohlásí (nepřidávají riziko).
- **Za běhu**: `openIncident` → `exec.onIncident({ kind: 'previous-run-unsafe' })`, druh je BLOKUJÍCÍ (nové vstupy
  stojí, zavírání a správa SL/TP jdou). Platí ve všech režimech, i ve čtení (tam se jen ukazuje).
- **Potvrzení**: jen úspěšný `ack` z Macu (už dnes jen `access.local`) v režimu obchod/zavírání smaže `openIncident`
  na disku (zápis před odpovědí; selhání = `ack` neprojde). Čtení ani automatické kontroly ho nesmažou (INV-RECON-02).
- **Konec** (`stop()` na SIGINT, SIGTERM a nově **SIGHUP** = zavřený terminál): v režimu obchod/zavírání
  `exposed = !exec.canRestart(CONTRACT) || activeCommands > 0 || uncertainWrite || !připojeno`. Čistý →
  `ended-clean`; jinak `ended-exposed` + `openIncident` (detail: pozice / čekající příkazy / nejistý zápis). Předání
  (`maintenance`) už dnes vyžaduje `canRestart` → `ended-clean`. Neznámý stav (bez spojení) = vystavený (INV-UI-01).
  Ctrl+C člověkem s otevřenou pozicí je taky `ended-exposed` — příští start chce jedno potvrzení na Macu.
- Čtení zapisuje `lastRun` taky (mode read), ale nikdy nevytváří ani nemaže `openIncident`.

Co tím fáze 2 získá: launchd může jednou spouštět obchodní službu a start pozná pád v obchodě (záznam `running`
s cizím runId) bez supervizoru. Samotné rozhodnutí „po pádu → zavírání“ je až fáze 2b.

### Oponentura 2-0 (28. 11.) a rozdělení

Návrh výše: **OPRAVIT PŘED STAVBOU**. Hlavní nálezy:
- **P1-1:** migrace by vzkřísila odvolaný souhlas z jiného checkoutu.
- **P1-2:** o kanonickém stavu by rozhodl checkout, který první spustí nový kód. Chybějící záznam ochrany = „první spuštění“.
- **P1-3:** „liší se → nespustit“ by zablokovalo `zavirani`.
- **P2-1:** ack bez id a bez vazby na zobrazený incident.
- **P2-2:** přerušený start = falešný incident.
- **P2-3:** zámek není výlučný (TOCTOU, PID reuse po restartu Macu).
- **P2-4:** jeden globální `dev-token`.
- **P2-5:** čtení spotřebuje `flatten-interrupted`.
- **P2-6:** migrace sahá na soubory cizích instancí.
- **P2-7:** riziko se počítá až po odpojení.

Rozdělení: **krok 1** (postaven 28. 11.) = záznam běhu, zámek, ukončení a potvrzení, **bez** přesunu souborů; **krok 2** = přesun stavu.

#### Krok 1 — jak je postavený (po třech kolech Codexu a oponentuře, 28. 11.)
- **Zámek** (`services/rithmic/serviceLock.ts`): kernelový `O_EXLOCK | O_NONBLOCK` na vedlejším souboru `*.flock`, otevřeném po celý proces a NIKDY nemazaném (smazání zamčeného souboru by dovolilo dva držitele).
  - Smrt držitele (pád, SIGKILL, vypnutí Macu) ho uvolní sama; nedědí se do podřízených procesů (O_CLOEXEC, ověřeno).
  - Původní `*.lock` s „PID\nboot“ je jen informace pro čtenáře (instalátor, sync, předání v lucid.sh) a pro starší verzi; řádný konec ho smaže (jen svůj).
  - Přechod: jednořádkový obsah (verze bez kernelového zámku) se živým PID = nespouštět. Dvouřádkový obsah při volném zámku = mrtvý držitel.
  - Používá ho služba i stahování historie. Instalátory odmítnou checkout bez kernelového zámku (služba i zabalený stahovač).
- **Záznam běhu** (`services/rithmic/serviceState.ts`, `run-<instanceKey>.json`, zápis s fsync souboru i složky):
  - stavy `starting → running → ended-clean | ended-exposed | ended-start-failed`; zavírání se zapisuje rovnou jako `running` (jeden zápis);
  - `running` těsně před automatikou a příjmem příkazů; před povolením zápisů se záznam uloží znovu, když předchozí zápis selhal;
  - nepovedený start (`startFailed`) jen když služba nepřijímala příkazy A na drátě neodešel žádný zápisový rámec; výslovná expozice má přednost;
  - nečitelný záznam, rozbité časy nebo `ended-exposed` bez incidentu = `invalid` → incident;
  - konec přepíše jen vlastní záznam (nebo ten, který start přečetl); nečitelný jen rizikovým koncem;
  - režim `test` a čtení trvalý incident nezakládají.
- **Ukončení:** signály od začátku běhu; `stop()` jako první a synchronně posoudí riziko (ještě se spojením). Riziko =
  - `canRestart` bez blokace vlastním incidentem z minula;
  - příkaz právě odchází, nejistý zápis, chybí spojení;
  - zápisový rámec odešel na drát < 5 s (měřeno obalem `socket.send` podle šablony);
  - kontrakt účtu, kde pozice není prokazatelně nulová (`unsettledPositions`: bez množství, nenulová živá, nenulový řádek snímku (i neúplného), nenulový/neznámý dopočet z exekucí, vyplněný příkaz bez doručené exekuce, dohledávaný příkaz, nenulové množství za celý účet ze zprávy 451 — i mimo obchodovaný kontrakt).
  - Zámek, záznam běhu a rozpočty se odvozují z domova systémového účtu (`os.userInfo()`), stejně jako kontrola kanonického checkoutu — přepsaný `$HOME` je nerozdělí.
- **Předání** (`lucid.sh obnovit`) navíc vyžaduje totéž: žádný nevyrovnaný kontrakt a ≥ 5 s od zápisu.
- **Incident `previous-run-unsafe`:** BLOKUJÍCÍ, drží ho LocalExec jako lepivou blokaci (obecné potvrzení ji ve stejném kroku vrátí). Značka `[běh id]` na začátku textu.
- **Potvrzení na skutečném účtu** (obchod i zavírání): každé `ack` nese `shownBlockedId` (identita výskytu blokace z vykreslení, na kterém se kliklo: náhodná identita procesu + pořadí). Bez ní nebo s jinou = odmítnuto dřív, než se cokoli uvolní. Trvalý incident navíc: spojení → zápis na disk → `holdBlock(null)` → obecné potvrzení. Potvrzení nesmaže značku výměny ochrany, když v tomto běhu běží výměna nebo dělení.
- **Čtení** nemění záznam ochrany ani značku výměny ochrany.

#### Krok 1 — zbytková rizika (vědomě)
- fsync na macOS není F_FULLFSYNC (Node ho nenabízí): při výpadku proudu můžou data zůstat v cache disku.
- Zavírání při trvalé poruše disku: když oba pokusy o zápis záznamu selžou, služba jen varuje (zavírání má přednost) — pád pak příští start nepozná.
- Ve čtení se trvalý incident schovaný za jinou blokací neukáže (ve čtení nejde nic potvrdit; ukáže se při obchodním startu).
- Neznámé množství kontraktu, který Rithmic už nepošle (nebo živé `null` bez další živé zprávy), drží běh „nevyrovnaný“ do restartu: každý konec pak založí incident a předání nejde (správná strana, jen obtíž). Skutečná pozice na jiném kontraktu (ruční NQ jinde) má stejný následek — věcně správně.
- Smíšené verze spuštěné NAJEDNOU se o zámek nedomluví (stará maže/zakládá `*.lock`, nová drží `*.flock`) — proto postup nasazení níže.

#### Krok 1 — postup nasazení (smíšené verze se o zámek nedomluví)
1. **Nejdřív web** (Vercel + lokální :3000): nová služba na skutečném účtu bez `shownBlockedId` nepotvrdí žádný incident. Stará služba pole ignoruje → pořadí web → služba je bezpečné.
2. Zastavit VŠE staré: `install-rithmic-read.sh --uninstall`, `install-orderflow-sync.sh --uninstall`, žádný běžící `lucid.sh`; ověřit, že `pgrep -fl 'devTradeServer|orderFlowBackfill|backfill.mjs|orderflow-sync.mjs'` nic nevypíše.
3. Posunout checkout služby (`~/alphatrade-worktrees/rithmic`) na novou verzi a z NĚJ spustit NEJDŘÍV `install-rithmic-read.sh`, ověřit, že zámek drží proces čtení, a teprve pak `install-orderflow-sync.sh` (ten má RunAtLoad a mohl by zámek sebrat dřív; oba odmítnou checkout bez kernelového zámku).
4. Návrat na starší verzi: stejně — vše zastavit a ověřit `pgrep` výše; informační `*.lock` po řádném konci nové verze neexistuje, po pádu (dvouřádkový obsah) ho stará verze nepřečte → smazat ho, až když `pgrep` nic neukazuje. `*.flock` stará verze ignoruje.

#### Krok 1 — mimo rozsah (nálezy Codexu ke staršímu kódu, k rozhodnutí později)
- Předání (`lucid.sh obnovit`) nevyjednává verzi protokolu se starou službou (řeší postup nasazení výše).
- `replace-entry` nekontroluje blokaci — pod `previous-run-unsafe` jde posunout čekající vstup z minulého běhu (cenou, ne množstvím).
- Úklid dočasných souborů `run-*.json.tmp-<pid>` po selhání zápisu jen v rámci jednoho volání.
- ~~Nejistota nad SL/TP bez blokace~~ — OPRAVENO (aeae5b77 + 6. kolo): nepotvrzený pár SL+TP a nevyplněné částečné zavření zakládají kartu (`protect-pair-uncertain`, `reduce-uncertain`); za jinou nepotvrzenou blokací se zařadí (fronta), nepřepíší ji, a kontrakt zůstává v `legsUncertain`, dokud se nepotvrdí i ona.
- Pozdní „duch“ páru SL+TP: broker zápis přijal, kniha pár do lhůty neukázala, obsluha potvrdí a zadá druhý pár → po pozdním doručení prvního jsou na pozici dva SL. Zachytí to až `watchProtective`. Možná oprava: držet značky nejistého páru po potvrzení ještě `splitUnknownMs` (nepostaveno).
- `watchPendingResize` maže položku dřív, než se uloží dokončení dělení; po selhání uložení značku chrání jen disk.
- Živé `null` pozice zůstává v `livePositions` i po ověřeném nulovém snímku (konzervativní).

#### Krok 2 — přesun stavu na pevnou cestu (návrh 28. 11., před oponenturou)

**Cíl:** služba spuštěná z kteréhokoli checkoutu (a ve fázi 2b z připnutého vydání pod launchd) vidí TENTÝŽ
trvalý bezpečnostní stav. Dnes leží v `scripts/rithmic/results/` checkoutu, ze kterého běží: služba z jiného
checkoutu by neviděla záznam ochrany (bracket) ani rozdělaná zavírání předchozího běhu.

**Pevná složka:** `~/Library/Application Support/AlphaTrade/rithmic/state/` (0700). Klíč instance = `instanceKey`
(systém + uživatel, stejný jako u zámku a záznamu běhu).

| Soubor dnes (`results/`) | Nově (`state/`) | Migrace |
|---|---|---|
| `dev-protection[-<systém>].json` | `protection-<instanceKey>.json` | přesun (jen soubor systému migrované instance) |
| `protect-replace-<systém>.json` | `protect-replace-<instanceKey>.json` | přesun |
| `closes-<base64(systém, účet)>.json` | `closes-<base64(systém, účet)>.json` | přesun jen souborů migrovaného systému |
| `dev-token` | `token-<instanceKey>` | KOPIE hodnoty (spárované stránky a skripty dál fungují) |
| `live-trading-consent.json` | `consent-<instanceKey>.json` | **NE** — stará kopie se přejmenuje na `.ignored-<čas>`, Filip vydá nový souhlas |
| `lucid.env` | `~/Library/Application Support/AlphaTrade/rithmic/lucid.env` | kopie (konfigurace, ne bezpečnostní stav) |

**Migrace = jednorázový výslovný krok** `scripts/rithmic/migrateServiceState.ts --system <S> --user <U> --from <checkout>`
(volá ho instalátor služby; zdroj vždy výslovně, nikdy „první checkout, který se spustí“ — oponentura P1-2):
1. Vezme kernelový zámek služby dané instance (žádná služba ani stahovač neběží). Bez zámku nic.
2. Když `state/manifest-<instanceKey>.json` už existuje → nic (idempotentní).
3. Když v `state/` už je kterýkoli cílový soubor instance → STOP bez změny (nečekaný stav, rozhodne člověk).
4. Zkopíruje soubory (fsync), zapíše manifest `{version:1, instanceKey, source, migratedAt, files:{jméno: sha256|null}}`
   (null = zdroj neexistoval) — manifest jako POSLEDNÍ (trvanlivý zápis). Pak staré soubory v ZDROJOVÉM checkoutu
   přejmenuje na `.migrated-<čas>` (souhlas na `.ignored-<čas>`). Soubory jiných instancí ani jiných checkoutů nesahá (P2-6).
5. Pád uprostřed: bez manifestu se nic nezměnilo pro službu (čte dál starou cestu); opakování kroku 3 zastaví
   (cíl existuje) → ruční úklid `state/` dané instance a nový pokus. Žádné automatické slučování.

**Služba po kroku 2:**
- **Manifest instance existuje** → čte a píše JEN `state/`. Starou cestu ignoruje (ani nečte).
- **Manifest neexistuje** → chová se jako dnes (vlastní `results/`), jen to hlásí v logu. Zavírání tím nikdy nezablokuje
  (P1-3); obchodní start bez manifestu je dál dovolený (stejné riziko jako dnes) — povinným se manifest stane až ve fázi 2b
  (launchd obchod jen s manifestem).
- **Chybějící soubor, který manifest uvádí** (sha ≠ null, soubor v `state/` není) → BLOKUJÍCÍ incident `state-missing`
  (obchod nové vstupy nepustí; zavírání a SL/TP jdou), nikdy „prázdná ochrana“ (P1-2 druhá část).
- **Souhlas:** jen `state/consent-<instanceKey>.json`; `grantLiveTrading.ts` píše tam (s `--system/--user`), `--revoke`
  maže pevnou cestu i starou `results/live-trading-consent.json` ve VŠECH známých checkoutech (`~/Documents/trading-journal-aka`,
  `~/alphatrade-worktrees/*`) a vypíše, co smazal (P1-1).
- **Token:** `token-<instanceKey>`; Rithmic Test a Lucid mají různé klíče (P2-4). Skripty (`nightSuite`, `pairDevice`, `measure*`)
  čtou klíč přes společnou funkci podle `--system`.
- `lucid.sh` a instalátory čtou `lucid.env` z pevné cesty, se záložním čtením staré cesty a varováním (konfigurace).

**Mimo krok 2 (vědomě):** „`interrupted` maže až potvrzení, ne načtení“ (dnešní chování ochranného záznamu) a test obchodního
startu po období čtení — samostatný úkol; krok 2 jen mění, KDE záznam leží, ne jak se čte.

**Dotčená pravidla:** INV-DEFAULT-03 (trvalý stav přežije), INV-RECON-02 (nic na pozadí nemaže stav ochrany), INV-UI-01
(neznámé = riziko: chybějící soubor dle manifestu = incident), INV-TRAD-09 (zámek před vším), INV-WORKER-01 obdobou (jediný zapisovatel).

#### Oponentura kroku 2 (28. 11.) — OPRAVIT PŘED STAVBOU → úpravy návrhu (v2)
Nálezy: P1-A `state-missing` není trvalý a první `save` ho „vyléčí“; značka výměny se legitimně maže (falešný poplach);
P1-B ztráta manifestu / opakovaná migrace / kód z kroku 1 = znovu prázdná ochrana; P2-1 manifest se musí číst až pod zámkem;
P2-2 kopie tokenu ruší oddělení instancí; P2-3 špatné `--from` přehlédne čerstvý stav jiného checkoutu; P2-4 soubory po
systémech vs. instance; P2-5 `--revoke` neúplný; P2-6 pád uprostřed migrace; P2-7 nečitelná značka = „žádná“; P2-8 zápisy
ochrany bez fsync a 0644; P2-9 dvojí čtení `lucid.env` rozdělí identitu; P2-10 chybí postup nasazení.

**Úpravy (v2):**
1. **Obchod (i `obnovit`) už v kroku 2 jen s manifestem.** Bez manifestu: Rithmic Test a zavírání ano, ale skutečný účet
   s TRVALÝM incidentem `state-not-migrated` (zavírání nezablokuje, nové vstupy nejdou). Žádná tichá záložní cesta.
2. **Trvalý `state-missing`:** zapíše se do `run-<instanceKey>.json` jako `openIncident` (druh `state-missing`) DŘÍV, než se
   služba přihlásí a cokoli zapíše; smaže ho jen ack se `shownBlockedId` na Macu (stejně jako `previous-run-unsafe`).
   Platí: s manifestem je ENOENT nebo nečitelnost ochrany či značky výměny vždy incident; token ENOENT = nový token bez
   incidentu; `closes-*` ENOENT = žádná data (jen zobrazení).
3. **Migrace vždy založí `protection-<key>.json` i `protect-replace-<key>.json`** (prázdný platný tvar, když zdroj chybí);
   značka výměny se pak NEMAŽE, jen přepíše na `{cleared: <čas>}` → soubor existuje po celou dobu (žádný falešný poplach).
4. **Náhrobky místo přejmenování:** staré soubory ve zdrojovém checkoutu se přepíšou na `{"movedTo": "<state>", "at": …}`
   (neplatný tvar) → kód z kroku 1 i starší na nich selže bezpečně (`fileProtectionStore` vyhodí „neplatný tvar“, broker se
   bez načtené ochrany nepřipojí). Migrace odmítne pokračovat, když manifest chybí a ve zdroji jsou náhrobky (opakovaná
   migrace by „legalizovala“ prázdný stav).
5. **Důkaz migrace mimo `state/`:** záznam běhu nese `stateLayout: 2` a sha manifestu; chybí-li pak manifest → incident.
   Záznam běhu nese i `checkout` a `commit`.
6. **Vše pod zámkem:** cesty, manifest i souhlas se určí a přečtou až po kernelovém zámku; souhlas jen ze `state/`
   (čtení souhlasu před zámkem kvůli otázce v terminálu se po zámku zopakuje a musí sedět).
7. **Token:** Lucid dostane při migraci NOVÝ token (jednorázově nový odkaz `#rithmic-token` pro :3000, produkci a QA);
   starou hodnotu smí převzít nejvýš Rithmic Test. Telefon se nemění (klíče zařízení v `devices.json`).
8. **Výběr zdroje:** migrace projde `git worktree list --porcelain` + `~/Documents/trading-journal-aka` a odmítne, když jiný
   checkout než `--from` má pro instanci záznam ochrany se záznamy mladšími než 36 h nebo neprázdnou značku výměny.
9. **Instance vs. systém:** migrace odmítne, když stav ukazuje jiného uživatele stejného systému (dnes nenastává).
10. **Pád uprostřed:** kopie do `state/.staging-<pid>` → fsync → přesun do `state/` → manifest (poslední, trvanlivě) → náhrobky.
    Opakování s manifestem, jehož `source == --from` a sha sedí, jen dokončí náhrobky. Souhlas a token v `state/` vzniklé
    před migrací nejsou „cílový soubor“.
11. **`--revoke`** bez argumentů smaže NEJDŘÍV všechny `state/consent-*.json` (fsync složky), pak staré cesty ve všech
    checkoutech z `git worktree list` (vč. `.claude/worktrees`, `.codex-worktrees`); nenulový kód a výpis při jakémkoli selhání.
12. **Trvanlivé zápisy** (`writeFileDurable`, 0600) pro ochranu, značku i `closes-*` v `state/`; nečitelná značka (EACCES,
    poškozený JSON) = incident `protect-replace-interrupted`, ne „žádná“.
13. **`lucid.env` z kroku 2 VEN** (určuje identitu instance; dvojí čtení by rozdělilo zámek a rozpočet). Zůstává v checkoutu
    služby; přesune se až s připnutým vydáním ve fázi 2b.
14. **Nasazení:** instalátory a `lucid.sh` vyžadují značku kroku 2 v checkoutu služby (ne jen O_EXLOCK); postup: vše zastavit
    (`pgrep`), migrovat jen z checkoutu služby, nový odkaz s tokenem, nový souhlas.
15. **Staré pomocné funkce** `migrateStateFile` / `stateFilesToMigrate` smazat (jiná sémantika).
16. **Testy navíc** (povinné): pád po každém kroku migrace + opakování; start souběžně s migrací; trvalý `state-missing` přežije
    zápis i restart, smaže ho jen ack; zrušená značka bez falešného poplachu; smazaný `state/` při `stateLayout 2`; náhrobek
    shodí kód z kroku 1 bezpečně; `--revoke` (jiný zápis uživatele, worktree v `.claude/worktrees`, EPERM); tokeny instancí
    se liší; dva uživatelé na systému; nečitelná značka; čerstvý stav v jiném worktree.
**NEOVĚŘENO:** víc uživatelů na jednom systému; citlivost jmen Rithmicu na velikost písmen; zavírání s prázdným záznamem
ochrany proti bracketům u brokera.

#### Krok 2 — stav po oponentuře v2 (28. 11. večer)
- **Critic (v2):** OPRAVIT PŘED STAVBOU, jen text: náhrobek nesmí zablokovat zavírání bez manifestu (nový kód ho musí
  poznat), `{cleared}` čtečka → null + hlídat tvar, nečitelná značka musí projít i přes `localExec.ts:461`, souběh kontrola
  ↔ `protection.load()`, jeden `openIncident` pro více důvodů, náhrobky i v ostatních worktree; P3: verze záznamu běhu 2,
  token bez náhrobku, staging se stejným sha = hotovo.
- **Codex (v2): BLOKUJE.** Ověřil na maketě: se zachovaným záznamem ochrany opakovaný Flatten nic neodešle (`indeterminate`),
  s prázdným odešle nové zavření → ztráta stavu mění chování nouzového zavření. Žádá: nouzový režim pro každý poškozený soubor
  zvlášť (zachovat čitelné, poškozený originál uchovat, nové zavření jen na čerstvý pokyn), oddělit závadu úložiště od incidentu
  běhu (`state-missing` uzavřít až po obnově dat nebo výslovném novém výchozím stavu po kontrole účtu), migrace s neměnným
  záznamem a atomickým zveřejněním generace, svázat zdroj s identitou účtu (ochrana nese jen interní číslo účtu), jeden provozní
  příkaz pro odvolání souhlasu svázaný s generací; P2: validace jednotlivých záznamů ochrany (`{"tag":"synthetic"}` dnes projde
  a zahodí se), výjimka „čtení před zámkem“ pro `obnovit`.
- **Závěr:** plný přesun stavu je velký zásah do jádra (úložiště ochrany, ack, migrace). **Jednodušší alternativa k rozhodnutí:**
  stav NEpřesouvat; místo toho jediný kanonický checkout služby (`~/alphatrade-worktrees/rithmic`) — služba na skutečném účtu
  odmítne start z jiné cesty (realpath skriptu ≠ kanonická cesta), `lucid.sh` a instalátory totéž. `results/` toho checkoutu
  zůstává jediným stavem, žádná migrace, žádné náhrobky. Fáze 2b (launchd obchod) pak běží z téhož checkoutu.

#### Krok 2 — rozhodnutí a stav (28. 11. večer)
- **Filip zvolil jednodušší cestu: jeden kanonický checkout.** Stav se NEpřesouvá. Skutečný účet (obchod i zavírání) se smí
  spustit jen ze složky `~/alphatrade-worktrees/rithmic/scripts/rithmic` (vedle ní je `results/` se stavem). Rithmic Test a
  režim jen pro čtení odkudkoli. Na main **6b8d3fd8** (nasazeno do checkoutu služby; critic OK s výhradami, opraveno):
  - `services/rithmic/serviceCheckout.ts` — porovnává složku skriptu (ne kořen repa), domov z `os.userInfo()` (ne `$HOME`),
    kanonická cesta nesmí být symlink; hláška radí zavřít v platformě brokera;
  - `devTradeServer.ts` kontroluje hned na začátku `main()` — dřív než zámek, záznam běhu, přihlášení a souhlas;
  - `lucid.sh` totéž (domov přes `dscl`); `grantLiveTrading.ts` vydá souhlas jen z kanonického checkoutu, odvolá ho
    odkudkoli s ověřením (nenulový kód, když kanonický checkout chybí nebo soubor nejde smazat);
  - ověřeno naostro: `--close-only` z jiného checkoutu skončí hláškou bez přihlášení a bez zápisu.
- Původní plán přesunu stavu (výše) je odložený; vrátit se k němu má smysl jen pro připnuté vydání mimo git ve fázi 2b.

## Fáze 2 v3 — účty pořád připravené k obchodu (rozhodnutí Filipa 29. 11.)

Filip: „nechci nic furt potvrzovat… když jednou zapnu, ať to funguje stále… žádný přepínač ani existovat nemusí, účty
půjdou obchodovat (přepínače jen u kopírky).“ → **Žádný souhlas, žádné Touch ID, žádná věta.** Funguje jako běžná
platforma: účet je připravený a příkaz odejde jen kliknutím v appce (výběr účtu v liště grafu). Fáze 2a (Touch ID) a 2c
(lišta) se ruší.

**Změna výchozího stavu (vědomě, INV-DEFAULT-01 obdobou):** dřív „obchod vypnutý, zapíná člověk opsáním věty na ≤ 24 h“;
nově „obchod připravený pořád“. Hranicí zůstává lidské kliknutí na příkaz v appce. Pojistky, které zůstávají:
- trvalý incident po nebezpečném konci běhu (krok 1): nové vstupy stojí do jednoho potvrzení na Macu; zavřít a SL/TP jdou;
- blokující incidenty LocalExec (nejistý zápis, nesoulad ochrany…), strop kusů a limity RMS propky, pravidla vstupu (SL);
- **nouzové zastavení** (nové): soubor `trading-halt.json` v `results/` kanonického checkoutu; dokud existuje, nové vstupy
  stojí (stejná cesta jako dnešní odvolaný souhlas — kontrola před každým vstupem a každých 10 s). Zapne/vypne ho
  `scripts/rithmic/haltTrading.ts on|off` odkudkoli; zavírání a SL/TP jdou vždy;
- jeden účet na přihlášení (víc účtů = nové vstupy stojí, dokud nebude obsluha více účtů — samostatná práce).

**Služba:** nový režim `--always-trading` (jen skutečný systém, jen z kanonického checkoutu): bez TTY, bez souhlasu, bez věty.
Nastavení, které dřív neslo souhlas, jde z konfigurace spouštěče (`lucid.env` / plist): strop kusů (`rms` nebo číslo),
povinný SL (výchozí ano), `--multi-entry`. Záznam běhu = režim `trade` (pád v něm = trvalý incident, krok 1).

**launchd:** `com.alphatrade.rithmic-service` nahradí `com.alphatrade.rithmic-read` (tatáž služba dodává ceny, alerty,
order flow i telefon). KeepAlive jen po chybě (ThrottleInterval 30), trvalá okna přihlášení (účet 20/h, ceny a historie
24/h), odmítnuté přihlášení = blokace do ruční instalace (jako dnes u čtení). Instalátor `install-rithmic-service.sh`.

**Restart bez incidentu (nasazení nové verze):** instalátor službu NEZABIJE. Požádá ji přes místní spojení o řízené
předání (existující `maintenanceRestart` → `maintenanceReady` → `maintenanceCommit`, tj. flat, žádné čekající příkazy, žádný
nejistý zápis, žádný nevyrovnaný kontrakt, 5 s od zápisu); služba pak sama skončí čistě a instalátor spustí novou. Když
účet flat není → instalátor odmítne a řekne proč (zkusit, až nebude pozice). Vynucené `--force` jen ručně (pak incident).

**Stahování historie (orderflow-sync):** obchodní službu NIKDY nezastavuje. Historie se stahuje jen, když žádná služba
neběží; order flow za dobu běhu služby nahrává služba sama (archiv se z něj staví).

**`lucid.sh`:** zůstává jako záloha (Rithmic Test, ruční běh, když launchd úloha neběží); s běžící launchd službou jen ohlásí,
že služba běží.

**Vědomé riziko:** bez souhlasu může příkaz na skutečný účet poslat cokoli, co zná místní klíč (`dev-token`) — i agent
nebo skript. Opatření: pravidlo v AGENTS.md (agenti nikdy neposílají příkazy na port 3311 / skutečný účet), skripty
(`nightSuite`, `measure*`) jen na port Rithmic Test, nouzové zastavení jedním příkazem.

**Dotčená pravidla:** INV-DEFAULT-01 (změna výchozího stavu — rozhodnutí Filipa), INV-DEFAULT-03 (incident přežije restart),
INV-RECON-02, INV-OUTBOX-01, INV-UI-01/02, INV-BRAKE-02/03 (zavřít vždy), INV-TRAD-09 (okna přihlášení), INV-WORKER-01 (zámek).

### Fáze 2 v3.1 — po oponentuře a Codexu (29. 11.)
Critic: OPRAVIT PŘED STAVBOU (4× P1, 10× P2). Codex: BLOKUJE (7× P1). Rozhodnutí Filipa (bez souhlasu, služba stále) oba
respektují; doplňuje se, co souhlas dělal navíc a kdo teď může poslat příkaz. **Stavba po částech A–I, každá s testy chování
(ne jen regexy nad zdrojákem), critic + Codex na diff.**

**A. Konfigurace obchodu místo souhlasu** (`services/rithmic/tradingConfig.ts`, soubor `trading-<instanceKey>.json` v Application
Support, zapisuje JEN instalátor; argv se pro skutečný účet ignoruje):
`{version, system, user, account, maxQuantity: číslo | "rms" (jen výslovně), requireStop (výchozí true), features: {pendingAdd,
multiPairSwap, entrySplit, multiEntry, bareAdd} (výchozí vše false), installedCommit}`. Chybí/neplatná → obchod se nespustí,
služba drží blokaci (ne pád a restart). `problem()` = nouzové zastavení ∪ jiný než 1 účet ∪ účet ≠ `account` (po startu i po
každém obnovení spojení) ∪ neplatná konfigurace. Číselný strop omezuje příkaz i výslednou pozici včetně rezervací; RMS musí
být čerstvé pro účet a produkt. `multiManage` zůstává (správa existujících částí).

**B. Nouzové zastavení** (`trading-halt-<instanceKey>.json` v Application Support, ne v checkoutu): jen ENOENT = obchod;
nečitelný/prázdný/poškozený soubor, EACCES, EIO, chybějící složka = ZASTAVENO. Zápis atomicky a trvanlivě s generací;
rozpracovaný vstup ze starší generace neodejde (kontrola při přijetí i těsně před odesláním). Zapnout jde z appky (PC i
telefon, každý rozsah), z CLI `haltTrading.ts on`; vypnout jen na Macu. CLI čeká na potvrzení služby (stav `tradingHalt`
v hello/state), jinak nenulový kód. Zastavení blokuje nové vstupy, přikoupení, posun čekajícího vstupu a výměnu vstupu;
NEblokuje zavření, `reduceOnly`, rušení vlastních příkazů a správu ochrany. Čekající vlastní vstupy: jeden pokus o zrušení,
při selhání incident. Pojmenování `tradingHalt` (ne `halted` — to je zastavený adaptér). `grantLiveTrading --revoke` zapne halt.

**C. Blokace pokrývá všechny cesty ke zvýšení rizika** (`localExec.ts`): incident (`blocked`), halt i `problem()` se ověřují při
přijetí i v pozdní kontrole těsně před zápisem u: nový vstup, přikoupení, **posun čekajícího vstupu** (`move` vstupu ≠ posun
nohy), `replace-entry` a nové části výměny. Po pádu (incident z minula) vlastní čekající vstupy z minulého běhu: jeden pokus
o zrušení, při selhání incident.

**D. Kdo může poslat příkaz** (vědomé riziko + levná opatření): QA stránky (`tests/qa/rithmic-*`) jen na port Rithmic Test
a ovládání až po `hello.system === 'Rithmic Test'`; služba na skutečném systému přijímá zápisové příkazy jen z původu produkce
a `:3000` (4185/5273 jen čtení); token zvlášť pro každý systém; `pairDevice` výchozí Rithmic Test a rozsah `read`, plný rozsah
na skutečném systému jen z TTY; neznámý rozsah při párování odmítnout. Telefon s rozsahem `full` obchoduje stále — vědomě,
seznam zařízení vypsat při instalaci. Agentní pravidlo v AGENTS.md.

**E. Jen nainstalovaná verze**: instalátor zapíše `installedCommit`; služba na skutečném účtu ověří `git rev-parse HEAD ==
installedCommit` a čistý `git status --porcelain` (vč. lockfile). Jinak obchod nespustí (blokace + incident „kód se změnil bez
instalace“), bez restartu ve smyčce.

**F. launchd a obnova**: `com.alphatrade.rithmic-service` nahradí `rithmic-read`. Jednotná politika startu i obnovy: odmítnuté
přihlášení a vynucené odhlášení → trvalá blokace přihlašování instance do ruční instalace; síť a vyčerpané okno → čekat podle
trvalého rozpočtu; N chyb startu po přihlášení za sebou (trvalé počítadlo) → hold. Automatika smí čerpat nejvýš ~300/400
týdenních dotazů a 12/20 přihlášení za hodinu; zbytek je rezerva pro ručně spuštěné zavírání. Víc účtů = vstupy stojí, proces
nekončí. `starting → running` před první automatikou (krok 1). Appka a telefon ukážou „služba neběží“ (neznámo, ne flat).

**G. Řízené předání v2**: verzované, vázané na `runId`, PID a spojení instalátoru (ne na souhlas); čerstvý snímek pozic
a příkazů, nevyrovnané kontrakty, neznámý zápis, 5 s od rámce, rozpočet přihlášení (účet i ceny); druhá kontrola při Commit;
příkaz z telefonu mezi Ready a Commit předání zruší. Instalátor ověří čistý konec běhu (záznam běhu `ended-clean` daného
`runId`) a že nový proces drží zámek; ticho/stará verze = žádný automatický `bootout`. Ruční `--force` zapíše incident PŘED signálem.

**H. Staré cesty**: sync nikdy nestahuje historii, když je obchodní plist nainstalovaný (bez `readJob` a `restoreRead`);
instalace přeinstaluje zabalený sync. `lucid.sh` bez obnovy čtení; `obnovit` (Touch ID) a `obchod` (souhlas) se pro skutečný
účet vyřadí (hláška „služba běží pod launchd“). Starý souhlas instalátor přejmenuje.

**I. Provoz**: odolnost procesu (order flow, alerty, historie ve stejném procesu — limity, izolace chyb), upozornění před
koncem seance s otevřenou pozicí (pravidla Lucidu NEOVĚŘENO), po restartu s pozicí ve starém kontraktu: cesta přes R|Trader.

**Pořadí stavby:** A+B+C (brány jádra) → D → E → F+G+H (launchd, předání, staré cesty) → I. Nasazení až celé A–H.

#### Části A–H — stav po recenzi A–E (29. 11.)
Critic A–E: OPRAVIT (1× P1, 5× P2). Codex A–E: BLOKUJE (8× P1). Opraveno:
- jedna brzda pro oba režimy (zastavení platí i pro `lucid.sh obchod`); ovládání zastavení na každém skutečném účtu; `on` jen přesné boolean;
- `local` (potvrzení, zařízení, vypnutí zastavení, předání) jen pro původy appky; předání v1 ve stálé službě zakázané (do části G);
- jiný než nainstalovaný účet (aktuální relace, ne kumulativní registr) = žádný zápis, ani zavření, ani automatika;
- výměna vstupu nese generaci zastavení celou cestou; posun čekajícího vstupu se ověřuje těsně před zápisem;
- stálá služba: při zastavení a po pádu jeden pokus o zrušení vlastních čekajících vstupů, selhání = blokující incident;
- zastavení: `lstat` (odkaz ani nečitelná složka nejsou „jede“), zápisy pod kernelovým zámkem, generace max(předchozí+1, čas), smazaný soubor po zápisu = zastaveno (paměť generace v procesu); CLI potvrzuje jen u služby téže instance;
- víc vstupů nesmí obejít vypnuté přikoupení bez SL/TP; odvolaný telefon se ověřuje i v poslední kontrole před zápisem;
- hlídač osiřelých přikoupení na skutečném účtu vždy; párování jen s výslovným rozsahem (server);
- E: plný commit a přesná shoda, kontrola i nesledovaných souborů; konfigurace odmítá pole a zděděná jména funkcí;
- `grantLiveTrading --revoke` zapne i zastavení stálého obchodu a ověří ho;
- QA stránka ovládá až po kladném hello Rithmic Test.
- **Vědomě:** odebrání z pozice (`reduceOnly`) při zastavení/souhlasu jde jako dřív (odmítnuto) — riziko jde snížit Zavřít a SL/TP.
- **Zbývá:** G (předání v2), I (provoz), zobrazení zastavení a tlačítko v appce (web), rotace sdíleného tokenu skutečného účtu.

#### Části A–H — stav po posledním kole (critic + Codex 3. kolo, 29. 11.)
Critic: OPRAVIT (0× P1, 5× P2). Codex 3. kolo: BLOKUJE (7× P1, 8× P2). Opraveno:
- **Účet nezávisle na konfiguraci** (Codex P1-1): identita nainstalovaného účtu z pole `account` konfigurace a `LUCID_ACCOUNT` z lucid.env; žádný zdroj nebo rozpor = žádný zápis k brokerovi (ani zavření, ani automatika). Poškozená konfigurace už kontrolu účtu nevypne.
- **Zrušení po zastavení jen podle konečného stavu** (P1-2): výsledek adaptéru (při vypršení `undefined`, `filled` jako konečný) se nebere; potvrzené zrušení = informace, cokoli jiného = blokující incident. Částečně vyplněný vstup se samočinně NEruší (zachování SL/TP vyplněné části po zrušení zbytku u Rithmicu neověřené, jako C12) → blokující incident „zbytek zruš ručně“. Evidence pokusů je společná s hlídačem přikoupení. Nový incident nepřepíše jiný nepotvrzený (fronta karet).
- **Stav a generace z jednoho čtení** (P1-3): `liveTrading.snapshot()`; přijetí i pozdní kontrola u vstupu, výměny i obou větví posunu čekajícího vstupu (holý Limit dřív bez kontroly).
- **Vypnutí zastavení jen viděné generace** (P1-4): `changeTradingHalt` pod zámkem odmítne `off` s jinou generací (CLI i appka posílá generaci, kterou ukazuje). Instalátor zakládá záznam → u nainstalované služby je chybějící záznam zastaveno i po restartu. Složka stavu se ověřuje vždy (odkaz místo složky s platným `off` = zastaveno). Zámek bez čekání naslepo (O_NONBLOCK + limit); zapnutí z appky při selhání zápisu platí aspoň v paměti do restartu.
- **Rezerva nástupce = stropy nástupce** (P1-5, critic P2-3): 300/týden (dva dotazy: seznam účtů + první limity), 12/h přihlášení, 2 přihlášení cen a historie ve 24/h.
- **Odmítnuté přihlášení na všech spojeních** (P1-6): ceny a historie po odmítnutí (šablona 10) se samy znovu nepřihlašují; odmítnutí historie při startu = konec startu (pod launchd blokace); vynucené odhlášení cen/historie ve stálé službě = trvalá blokace; adaptér účtu při odmítnutí obnovy zastaví hned (ne po 5 pokusech).
- **Politika obnovy s časem** (critic P2-1/P2-2, Codex P2): počítají se jen drahé neúspěchy — pád procesu (záznam běhu bez konce, zjištěno při dalším startu) a start, který už spotřeboval přihlášení k účtu; blokace při 3 za hodinu nebo 5 za den, úspěšný start nic nenuluje. Síť a plné okno se nepočítají (launchd zkouší dál, strop drží okna). Zastavený adaptér kvůli oknu přihlášení = konec kódem 1 (ne blokace). Blokace se zapisuje trvanlivě; nečitelná blokace = blokace.
- **Instalátor** (P1-7, critic P2-4/P2-5, Codex P2): jen člověk v terminálu (TTY); jedna instalace najednou; cílová konfigurace z ověřené předchozí + výslovné volby, ověřená PŘED dotykem služby; změna rizika chce „ano“; značka „probíhá instalace“ zabrání restartující se úloze přihlásit se; čtení a doplňování archivu odstaví a při neúspěchu vrátí; zámek účtu musí držet právě launchd služba (jinak nic), po odpojení musí být volný; úspěch až po ověření nástupce (PID z launchd, nový běh `running`, drží zámek); vypíše spárovaná zařízení. Čistota stromu stejně jako služba (i nesledované soubory).
- **Předání** (critic P2-4, Codex P2): před ukončením ověří PID z launchd, otisk instance a záznam běhu na disku; po odeslání potvrzení je ztracená odpověď nejistý výsledek (kód 4 — instalátor netvrdí, že služba běží, a nainstaluje novou verzi).
- **Staré cesty** (Codex P2): stahovač po získání zámku a před přihlášením znovu ověří, že stálá služba není nainstalovaná. `lucid.sh zavirani` jde, když stálá služba prokazatelně neběží (nouzová cesta k zavírání z appky; výlučnost hlídá zámek).
- **Drobnosti**: důvod blokace (`tradingBlocked`) v hello a změnou stavu i na prázdném účtu; otisk instance v hello místo jména uživatele; odkaz na QA stránku jen na Rithmic Test; text QA až po hello; text incidentu bez „souhlasu“.
- **Testy chování** (ne jen regexy): politika obnovy (3/h, 5/den, nečitelné, budoucí značky), rezerva nástupce na hranicích 298/299 a 11/12, plán instalace, identita účtu, souběh `on`/`off`, chybějící záznam, odkaz místo složky, držený zámek, nepotvrzené a potvrzené zrušení po zastavení, změna generace během ukládání záměru.

**Runbook (doplněk):**
- Služba stojí v blokaci (`service-manual-start-required`): příčina v `service.log`; po kontrole `scripts/rithmic/install-rithmic-service.sh` (bez voleb = stejná konfigurace). Pozici mezitím zavřeš `scripts/rithmic/lucid.sh zavirani` nebo v R|Trader.
- `pkill`/`launchctl kill` (SIGTERM) = konec kódem 0 → launchd službu znovu nespustí. Appka ukáže „služba neběží“ (neznámo, ne flat — INV-UI-01). Spustit znovu: instalátor.
- Zastaralý lucid.env (jiný účet než relace) zastaví i `lucid.sh zavirani` — zbývá R|Trader; po opravě lucid.env instalátor.
- R|Trader se stejným uživatelem = vynucené odhlášení služby → služba skončí v blokaci. Po zavření R|Traderu: instalátor bez voleb.
- Chybějící záznam zastavení u už nainstalované služby instalátor založí jako ZAPNUTÝ (obchod povolíš výslovně `haltTrading.ts off`).
- Nouzové zastavení: `npx tsx scripts/rithmic/haltTrading.ts on` (odkudkoli i z telefonu); vypnout `… off` jen na Macu (vypíná viděnou generaci).

**Critic 4. kolo (OPRAVIT, 2× P2) — opraveno:** instalátor u už nainstalované služby se smazaným záznamem zastavení založí ZASTAVENO; stálá služba před prvním přihlášením cen a historie ověří (bez utracení), že projde přihlášení k účtu, jinak kód 1 bez přihlášení. Navíc: nejisté předání se živou starou službou = nic neodpojit; neúspěšná instalace po odpojení vrátí starou službu; instalátor vypíše stav obchodu z logu.

**Codex 4. kolo (BLOKUJE, 5× P1, 9× P2 na `3629675d`) — opraveno:**
- instalátor: volný zámek instance + živá launchd služba = jiná instance → nic neodpojit; z předání pokračují jen kódy 0 a 4 (cokoli jiného, i chyba klienta před dotazem = nic se neukončilo); uživatel pro předání ze shellu (`--user`), lucid.env se čte jako zsh `source` (i `export`); kód 4 se živou starou službou = nic neodpojit;
- paměťové zastavení (selhaný zápis `on`) má vlastní novější generaci — staré `off` ho nezruší; chybějící záznam u už nainstalované služby = ZASTAVENO (`ed7154f2`);
- vazba na účet (lucid.env) ve VŠECH režimech na skutečném účtu, i `lucid.sh zavirani` a obchod se souhlasem — po obnově spojení s jiným účtem nic nezapisovat;
- pozdní vyplnění samočinně zrušeného příkazu = blokující incident; u víc kusů navíc autoritativní čtení po zrušení;
- nejasný stav přikoupení nespotřebuje pokus o zrušení; všechny blokace jdou jednou cestou (nová karta nepřepíše nepotvrzenou);
- vynucené odhlášení během startu se zapíše jako blokace hned;
- značka instalace je oddělený soubor (blokaci služby instalátor nemaže); návrat ke staré službě až do přijetí nástupce; starý plist archivu se odloží a vrátí jen při neúspěchu;
- předání přijme otisk i starší tvar identity (c7201588); po potvrzení je nedoložený výsledek vždy kód 4;
- důvod blokace zahrnuje rozpor identity účtu (zavření pak nejde).

**Critic 5. kolo: OK** (5× P3, bez škody). **Codex 5. kolo (BLOKUJE, 6× P1, 6× P2 na `c627fe9a`) — opraveno:**
- zastavení, které nejde zapsat (zámek drží jiný proces), platí hned v paměti a služba ho každé 2 s dopisuje na disk; do té doby ho NEJDE vypnout (žádná paměťová generace, kterou by šlo spárovat se starým `off`); restart před zápisem ho ztratí (vědomě, vypsáno v logu);
- `lucid.sh zavirani` i obchod se souhlasem: účet z lucid.env musí být už při startu přesně jediný účet relace (věta potvrzuje tentýž účet, který hlídá každý zápis);
- nejistý pár SL+TP po chybě nese kontrakt (potvrzení starší karty jeho nejistotu neuvolní);
- pozdní vyplnění samočinně zrušeného příkazu se hlídá trvale — živá exekuce, změna příkazu i snímek po obnově; každý přírůstek = nová blokace;
- značka instalace i zámek instalace nesou PID a boot Macu — po výpadku proudu uprostřed instalace služba naběhne a instalace jde spustit;
- stopa předchozí instalace (konfigurace, záznam běhu nebo plist) = chybějící záznam zastavení se založí ZASTAVENÝ;
- dvojí přiřazení v lucid.env instalátor odmítne a čtečka ho bere jako chybějící;
- **chyba:** `launchctl list` nenačtené úlohy s `pipefail` ukončil instalátor potichu (první instalace by nedoběhla) — opraveno i v `lucid.sh`;
- nový plist se zapisuje atomicky (`plutil -lint`), blokace služby vzniklá během instalace instalaci zastaví (nesmaže se), vrací se jen plist archivu odložený touto instalací;
- osiřelé přikoupení po srovnání stavu dostane pokus o zrušení; blokace z vynuceného odhlášení během startu zastaví start před automatikou; okno cen pro předání se čte z disku; `closeBlocked` v hello a pravdivý výpis v logu, když nejde ani zavřít.

**Critic 6. kolo:** po opravě here-dokumentu (`plutil` a `mv` byly uvnitř — plist by se nikdy nezapsal; `6a2b0aa7` + test, který plist opravdu vyrobí) OK. **Codex 6. kolo (BLOKUJE, 4× P1) — opraveno:** stav launchd úlohy přes `launchctl print` bez subshellu — chyba dotazu ukončí instalaci, nikdy neznamená „úloha neběží“ (i ověření odpojení staré služby a archivu); dvojí přiřazení `LUCID_ACCOUNT`/`LUCID_USER` (i na jednom řádku) = dvojznačné → žádný zápis, ani když konfigurace sedí; evidence pozdního vyplnění jen z brokerova kumulativu příkazu (exekuce i změna příkazu za tentýž kus se už nesčítají; každá nová exekuce dál = karta); blokace služby se zachytí před plánem a čekáním na „ano“; značka instalace se zapisuje atomicky. Vědomě zbývá: dva souběžné instalátory nad zbytkem po výpadku proudu (P3).

**Codex 7. kolo (BLOKUJE, nově 2× P2 + P3; zbytky čtení lucid.env a odolnost instalátoru) — opraveno strukturálně:** jedna přísná čtečka lucid.env pro službu, terminál, předání i instalátor (`parseLucidEnv`: jen `JMÉNO=hodnota` z bezpečných znaků, komentáře na vlastním řádku; víc přiřazení, `&&`, `;`, `$`, zpětné uvozovky nebo opakované jméno = celý soubor neplatný → žádný zápis k brokerovi, instalátor skončí před `source`); `haltTrading.ts on` bez určitelného uživatele zastaví VŠECHNY nainstalované instance (zastavení nesmí selhat); běžící launchd úloha bez přečteného PID = konec; selhání zápisu značky instalace = konec; po neúspěšném vrácení staré služby instalátor výslovně hlásí „služba NEBĚŽÍ“. Vědomě zbývá: dva souběžné instalátory nad zbytkem po výpadku (P3); `DONE` před ověřením nástupce (selhané ověření hlásí „nová služba se neověřila“).

**Critic 7. kolo: OK. Codex 8. kolo (bez nového P1; 3× P2) — opraveno:** launchd bez PID jen při výslovném `state = not running` (jiný formát výstupu = konec instalace); koncový komentář v lucid.env povolený; `haltTrading on` bez uživatele zastaví jen instance zadaného systému, včetně ručně spuštěných (záznam běhu bez konfigurace).

**Zbývá (mimo tento verdikt):** tlačítko a stav zastavení v appce (web, telefon); rotace sdíleného tokenu skutečného účtu; část I (provoz); částečně vyplněný vstup při zastavení ověřit u Rithmicu (zrušení zbytku vs. SL/TP vyplněné části); nulový seznam účtů dál shodí start adaptéru (počítá se jako drahý neúspěch); stálý režim nejde na Rithmic Test → první ostré ověření na Lucidu.
