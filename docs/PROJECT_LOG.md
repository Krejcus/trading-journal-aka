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
- Zápisy z 23.–30. 11. 2026 jsou v `docs/archive/PROJECT_LOG_do_2026-11-30.md`.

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

### 2. 1. 2027 — Mentor neodmítne vstup, který sám poradil (Claude) — NENASAZENO

- Filip: v 9:53 mentor poradil long po 1m close nad levelem, v 10:24 ho odmítl,
  protože v plánu zůstal short. Jeho rada se modelu připomínala jen 30 minut
  a uplynulo 31. Dotaz navíc přímo říkal „řekni, že je vstup proti plánu“.
- Rada teď platí 3 hodiny. Když zazněla až po Filipově zprávě o opačném směru,
  má přednost před plánem a mentor pošle nový. Odmítnout smí jen kvůli
  nesplněné podmínce nebo něčemu novému v grafu. Brzda a třetí pokus zůstávají.
- Měřeno (`TRIAL=rada`, vymyšlený den): u vstupu s chybným SL se na plán
  odvolaly 3 z 8 starých odpovědí a 0 z 8 nových. Bezchybný vstup vzaly obě 8 z 8.

### 2. 1. 2027 — Astra v backtestu připojená natrvalo (Claude) — WEB NENASAZEN

- Filip: nechce mentora pokaždé připojovat a držet otevřené okno Astry.
- Povolení v okně Astry teď vydá klíč. Web si ho uloží v prohlížeči a Astru na
  `127.0.0.1:4721/web/replay-mentor` volá přímo, okno se zavře. Spojení se
  obnovuje po otevření stránky i po restartu Astry (`hooks/useMacResume.ts`).
- **Vědomá změna pravidla:** dřív místní server žádný přístup přes CORS
  nedával. Teď ho má jen produkční web s platným klíčem a jen pro dotazy na
  agenta s Claudem. Klíč vydá jen kliknutí v okně Astry, na Macu leží otisk
  (`karty.json`), „Odpojit“ ho zruší. ChatGPT jede dál jen přes okno.
- Chrome se jednou zeptá na přístup k aplikacím v zařízení. Po odmítnutí
  funguje původní spojení přes okno.
- `Spoustet-samo.command` zapne Astru při přihlášení do Macu (launchd).

### 2. 1. 2027 — Rychlost mentora: co pomohlo a co ne (Claude) — NENASAZENO

- Rada od Codexu (jen čtení kódu): neposílat obrázek grafu s každou zprávou,
  ranní rozbor chystat předem a plán i kresby poslat v jednom kroku.
- Měřeno se skutečným Claudem, stará proti nové, 12 odpovědí na verzi
  (`TRIAL=rychlost`). Ranní rozbor medián 9,8 → 5,7 s, první slovo 3,9 → 1,5 s.
- **Vynechání obrázku běžné zprávy nezrychlilo** (3,4 proti 4,7 s, šum je větší
  než rozdíl), proto zůstává jako dřív. Nejdelší jsou odpovědi s kreslením.
- Rozbor se chystá 5 minut před oknem potichu (`early`) a na začátku se ukáže,
  jen když mezitím nevznikl zlom, nesebral se level a cena neutekla.

### 2. 1. 2027 — Mentor se učí z neshod s Filipem (Claude) — NENASAZENO

- Filip: diskreční styl jde natrénovat jen tak, že mentor řekne svůj názor
  první, Filip napíše, proč to vidí jinak, a mentor si z toho vezme poučení.
- Případ (`services/mentorCases.ts`) = situace, názor a tip mentora, rozhodnutí
  Filipa, důvod, výsledek. Podobné případy jdou modelu před novým názorem.
  Ceny ze dnů za hranicí replaye se skrývají.
- Ráno dá rozbor první mentor (bez Filipových kreseb). „Beru“ zastaví graf
  a zeptá se; počet zastavení v okně klesá ze 3 na 0 podle toho, jak často
  mentor trefuje Filipovo rozhodnutí. Po okně projití nejvýš 5 míst v grafu.
- Ztrátový zvyk se hlásí až od 20 obchodů a jen když průměr i s rozptylem
  leží pod nulou. Dřívější práh 8 obchodů na skutečné historii nic
  nepředpověděl, označené situace dopadly dál lépe než ostatní.
- Kresby se přichytávají na skutečný swing, FVG a level (`mentorSnap.ts`).
- Malé zkoušky se skutečným Claudem (vymyšlená data): po braných případech
  změnil tip na „vezme“ 4 ze 4, bez nich 0 ze 4. „Beru“ řekl po úpravě zadání
  1 ze 2, takže ozývání není stálé a trvá asi 6 s. Opačné učení z odmítnutých
  situací zkouška neprokázala. Ztrátový zvyk po poslední úpravě zadání nezkoušen.

### 1. 1. 2027 — Mentor přemýšlí o vstupu předem a hlídá, co už řekl (Claude) — NENASAZENO

- Filip: nejdřív vylepšit, co máme. Změřeno z archivu: celá odpověď medián
  9,1 s, verdikt ke vstupu 3 s. Proto se na rozkreslený vstup (Objednávka
  nebo position tool, 1,2 s bez pohybu) ptá Clauda předem (`draft`) a názor
  ukáže, až když Filip příkaz zadá. Logika je v `services/mentorAhead.ts`.
- Připravený názor platí jen pro stejný vstup: limit dvě minuty trhu, tržní
  jen na téže svíčce. Stejný nápad se znovu neposílá dřív než za pět minut
  trhu, kvůli limitu Clauda. Do záznamů jde až se zadáním.
- Plán už neodmítá v kódu, když Filip po jeho uložení napsal něco o opačném
  směru (1. 1. mu mentor odmítl long čtyři minuty po tom, co ho napsal).
  Rozhodne model a plán přepíše. Brzda a třetí pokus v kódu zůstávají.
- Odpovědi: Filip 22:53 „generické, zbytečně dlouhé, nic mi nedávají“.
  Průměr byl přes 400 znaků, příprava směla mít 7 vět a rozbor 6. Nově jedna
  věta do 110 znaků, co udělat nebo co přehlédl, nejvýš jedna cena; pravidla
  v `ANSWER_STYLE`. Přesah se schová za „Víc“. Ke vstupu se s připojeným
  mentorem neukazuje šablona kódu, odporovala verdiktu. `TRIAL=style`.
- Agent na Macu si před 40. dotazem potichu připraví nástupce. Tahle část
  začne platit až po výměně Astry na Macu.
- Měřeno jednou na Macu (`TRIAL=ahead`, vymyšlená data): verdikt předem
  3,8 a 5,0 s. Claude posílal změnu plánu bez levelu a appka ji zahazovala,
  teď stačí směr (`readPlanOffer`). Nově se ukládá u každé odpovědi (`took`).

### 1. 1. 2027 — Služba si výchozí účet vybere sama (Claude) — NENASAZENO

- Filip účty točí: spálí a koupí nový. Když výchozí účet z přihlášení zmizí,
  služba vezme první, co jde: účet vybraný v appce, leader skupiny kopírky,
  jediný účet přihlášení, poslední obchodovaný účet. Jinak se appka zeptá
  (`RithmicDefaultAccountPrompt`). Z víc neobchodovaných účtů nikdy nevybírá
  sama (rozhodnutí z 1. 12. platí).
- Mění se jen účet, na kterém se otevře graf. Kopírka, její skupiny ani riziko
  se nemění. Přechod = restart služby v úplném klidu, jako dřív u leadera.
- Přihlášení bez jediného účtu za běhu službu nezastaví, zkouší ho jednou za
  hodinu. Start procesu bez účtů pořád po pár pokusech čeká na ruční spuštění.

### 1. 1. 2027 — Služba Rithmic přežije víkendovou odstávku (Claude) — nasazeno 1. 1.

- Služba stála od soboty 26. 12. 08:11 UTC: Rithmic při obnově spojení odmítl
  přihlášení („13 permission denied“). Stejně to bylo v sobotu 12. 12. (00:29
  a 08:11 UTC) a v pondělí přihlášení zase prošlo. Služba to brala jako
  trvalé odmítnutí a čekala na ruční instalaci.
- Kód 13 o víkendu (pá 16:00 – ne 16:30 Chicago) teď službu nezastaví: příkazy,
  ceny i historie počkají a zkusí to jednou 30 min před nedělním otevřením.
  Mezitím se nepřihlašuje ani po otevření appky (časté pokusy můžou účet
  zamknout). Odmítnutí jindy nebo i po této chvíli zastaví službu jako dřív.
- Svátky v týdnu a odmítnutí hned při startu procesu se neřeší.

### 2026-12-30 — Claude · Widgety po návratu na dashboard létaly sem a tam
- `ResponsiveGridLayout` drží kopii rozložení vedle té vnitřní. Když se dashboard vrátil ze skrytí (`React.Activity`) a zároveň se změnilo rozložení, kopie si je donekonečna přehazovaly, dokud člověk widget nechytil.
- Dashboard teď používá přímo `GridLayout`, šířkový režim i sloupce si počítá sám. `ResponsiveGridLayout` nevracet.

### 30. 12. 2026 — Lišta vybrané kresby v novém vzhledu replaye (Claude)

- Po kliknutí na kresbu „nic nevyskočilo“: lišta (barvy, blesk, nastavení, koš)
  se otevřela 4 px od horní hrany a celou ji zakryla plovoucí horní lišta nového
  vzhledu. Teď je pod ní i pod oblíbenými nástroji a nahoru ji nejde zatáhnout.
- Tažení mají všechny tři lišty společné (`hooks/useFloatingToolbarDrag.ts`), mez
  nahoře určuje `--drawing-toolbar-min-top`. Mimo nový vzhled se poloha nemění.
- Poučení: co je v grafu přichycené k horní hraně, se v novém vzhledu musí
  odsadit zvlášť, graf tam začíná až u okraje okna.

### 30. 12. 2026 — Zprávy z chatu s mentorem v poznámce obchodu (Claude)

- Filip si důvody píše do chatu a nechce je psát podruhé do deníku. Zprávy
  kolem obchodu se proto samy připíšou do jeho poznámky pod nadpis
  „Z chatu s mentorem:“ jako před vstupem, v obchodu nebo po zavření.
- Přiřazení počítá `services/mentorTradeNotes.ts` z času replaye, při stejné
  minutě z reálného času. Mimo obchod rozhoduje nejbližší do 15 minut.
  Zrušený příkaz si svoje zprávy nechá a k dalšímu obchodu nejdou.
- Ručně psaný text se nikdy nepřepisuje. Když Filip připsaný blok upraví nebo
  smaže, appka ho nevrací (záznam `noted` drží otisk toho, co zapsala). Nedotčený
  blok se přepočítá, když zprávu převezme nový bližší obchod.
- Zapisuje se jen při otevřeném backtestu a po zavření obchodu, funguje
  i zpětně. Otevřené hodnocení obchodu zápis odloží, jinak by se uložení srazila.

### 2026-12-30 — Mentor: seznam „Vzal bych / nevzal bych“ a poznámky podle backtestu (Claude)

- V Paměti je seznam označených míst s filtrem. Klepnutí ukáže místo v grafu.
  Místa za kurzorem se skrývají. Seznam bere jen aktuální backtest.
- **Obsidian: každý backtest má vlastní složku** (`<název>/Dny`, `Přehled`,
  `Vysvětlení`, `Vzal bych a nevzal bych`). Klíčem je `run_id`; název složky je
  první název backtestu, aby přejmenování nezaložilo druhou. `Pravidla` jsou
  společná. Důvod: Filip jede stejné dny ve více backtestech.
- Kořenové `Dny/<den>` a `Vysvětlení` jsou už jen rozcestníky. Nic se nemaže,
  Filipův text pod čarou zůstává.
- Shrnutí dne vzniká pro dvojici backtest a den. Staré společné platí dál, když
  sedí jeho otisk, takže se nemusí psát znovu.

### 2026-12-30 — Mentor: strategie na backtest, „Projít zpětně“ a vyšší rámce (Claude)

- **Strategie patří k backtestu** (`strategy` v `runtimeState.mentor`). Pravidla,
  výsledky a verdikty sdílejí jen backtesty se stejným názvem strategie; ty bez
  názvu tvoří dohromady původní. Volba „platí i původní pravidla“ je přidá.
  Důvod: Filip jede vedle sebe jinou strategii a pravidla dosud platila všude.
- **„Projít zpětně“**: po session označí místo šipkou, čárou, obdélníkem nebo
  Long/Short pozicí a řekne vzal / nevzal a proč. Záznam `hindsight` jde mimo
  obchody i statistiky, protože výsledek už zná. Jeho `time` je konec session,
  ne čas místa, jinak by po přetočení prozradil budoucnost. Model dostane stav
  těsně před svíčkou (`tehdy`) zvlášť od toho, co přišlo (`potom`).
- **Vyšší rámce** (`services/mentorHtf.ts`): směr 15m/1H/4H, otevřené FVG
  a high/low týdne, jen z uzavřených svíček. Hodinová historie 45 dní zpět se
  dotahuje zvlášť. Mentor je má brát, jen když s nimi strategie počítá
  (Filip HTF 24. 12. pro původní strategii vyřadil).
- Volba „platí i původní pravidla“ přenáší jen pravidla a vysvětlení. Obchody,
  přípravy a verdikty zůstávají strategii, ve které vznikly (`learningSources`,
  nález Codexu).
- Astra na Macu se nemění. Zpětný názor jde do její paměti jako druh `answer`,
  protože jiný druh by odmítla.
- **Zkouška se skutečným Claudem** (`scripts/mentor-agent/hindsight.ts`, 9 situací
  nad vymyšleným dnem): posuzoval podle chvíle před vstupem a výsledek nebral
  jako důkaz. Opraveno: po kresbě opakoval celou odpověď, teď se text po kresbě
  zahodí, pokud mezitím nic nepočítal (`addAgentEvent`). Pravidlo, které už
  říká strategie, nenabízí.

### 2026-12-28 — Mentor oponuje a jinak mlčí (Claude)

- Filip po dvou týdnech: mentor v ničem neoponuje, po ztrátě se omlouvá, skáče
  do chatu při každém posunu kresby a kreslí opačné vstupy, když je v obchodě.
- **Lístek dne** (`services/mentorDay.ts`): plán, dnešní obchody s výsledkem,
  kolikátý pokus ze stejného místa. Skládá se z uložených záznamů, nové úložiště
  nemá. Jde s každou zprávou modelu.
- **Tvrdé ne je v kódu, ne v zadání**: potřetí stejným směrem ze stejného místa,
  po dvou plných stopech za den, nebo proti plánu session. Model takový vstup umí
  rozumně obhájit, proto o něm nerozhoduje. Příkaz se tím neblokuje.
- Plán řečený v rozhovoru se zapíše sám. Dřív platil až po klepnutí, a proto
  týden žádný plán nebyl uložený.
- Změna struktury se do chatu ani do grafu nedostane, dokud by ten vstup model
  sám nevzal („Beru.“). V otevřené pozici smí říct jen „Drž.“, „Ven.“ nebo
  „Otočit.“. Kresba scénáře u každého levelu je pryč.
- Box u pozice je bez statistik a miniatur: „podobný“ znamenalo jen směr a okno.
- **Budoucnost:** agent dostával vstupy starší než dva dny za kurzorem. Teď jen
  to, co je před ním. Výsledky známých dnů vidí (`knownR`), do součtů nejdou.

### 2026-12-27 — Mentor: jasné beru / neberu a jeden názor (Claude)

- Podnět: rozbor prvního týdne v replayi. Mentor většinu ztrát předem
  odsouhlasil, vestavěný hlídač mu protiřečil a odpovědi se prodlužovaly.
- `services/mentorVerdict.ts`: odpověď na vstup začíná „Beru.“ / „Neberu.“
  a hlavním důvodem proti. Slovo je v textu, ne v novém nástroji, takže stačí
  dosavadní Astra na Macu a verdikt zůstane i v archivu rozhovoru.
- Verdikt se uloží jako záznam `verdict` hned, před výsledkem. Skóre počítá
  i známé dny (mentor budoucnost nezná); do 0,3R je „kolem nuly“ a do pravdy
  se nepočítá. Skóre dostává i model, aby poznal, že moc přikyvuje.
- Jeden názor: s připojeným mentorem hlásí kód jen fakta (`fact` u událostí),
  karta vstupu mlčí a box u pozice říká „Sedí na tvůj model“ místo „Dobrý
  obchod“. Když model neodpoví, karta od kódu se vrátí. Bez Macu beze změny.
- „Setup je kompletní“ se nehlásí, když cena mezitím utekla zpátky za level.
- `scripts/mentor-agent/verdicts.ts` měří přísnost na uložených vstupech.
  Skutečné obchody do repozitáře nepatří, skript je čte ze souboru.

### 27. 12. 2026 (noc) — Mentor na telefonu (Claude)

- Nový mentor jde i pod 1024 px (dřív tam zůstávala původní Astra). Rozhovor leží dole, jde za prstem (úchyt, hlava, tah v rozhovoru od horního kraje)
  a sbalí se do hlavy jako kapka tekutého skla. Výpočty `services/mentorSheet.ts`, tah `components/MentorSheet.tsx`, kreslení `components/mentorGlass.ts`.
- Sklo je vlastní efekt mimo knihovnu liquid-glass, čte plátna grafu a kreslí jen během pohybu. Bez WebGL2 se hýbe plná karta, s omezeným pohybem skočí rovnou.
- Otevřený rozhovor posune svíčky i kresby nad sebe (spodní okraj cenové osy) a přehrávač vyjede nad něj; po sbalení se vše vrátí.
- Box u pozice je na telefonu v rozhovoru, v Objednávce a v bublině je jeho věta. Objednávka a rozhovor se vzájemně zavírají.
- Opravy podle kontroly kódu: miniatura starého obchodu neukazuje svíčky za kurzorem, hladina má `since` (od kdy platí), prohlídka skončí při posunu kurzoru,
  pozice nad jiným trhem se neposuzuje, nabídka příkazu nevyprší kvůli ještě neukázané části minuty, Esc zavře rozhovor i z psacího pole.
- iPhone appka: okno replaye má nahoře odsazení na hodiny, ale plovoucí lišta nového vzhledu ho ignorovala a zajela pod ně. Teď ho drží `--rf-safe-top`. „Nový mentor“ je v menu i ve starém vzhledu a zapne si nový vzhled sám.
- Volba „Nový mentor“ platí pro každé zařízení zvlášť. Na telefonu se zapíná v menu Workspace (šipka v horní liště, ikona složky).
- Ověřeno v emulaci iPhonu 13 (dotyk, tmavý, světlý, omezený pohyb). Na skutečném iPhonu a s jeho klávesnicí zatím ne.

### 26. 12. 2026 (noc) — Mentor: viditelná analýza se třemi kurzory (Claude)

- „Jak to vidíš od rána?“ nebo „Co vidíš ty?“ spustí prohlídku (`services/mentorTour.ts`, `components/MentorTour.tsx`): graf se oddálí, tři kurzory
  kreslí najednou strukturu, levely a deviace s FVG, ke každému kroku přibude věta. Kresby i věty počítá kód jen ze svíček do kurzoru.
- Model se ptá hned na začátku, jeho názor se ale ukáže až po prohlídce a závěr nepřekreslí. Bez připojeného Macu funguje prohlídka i závěr stejně.
- FVG do 15 minut po zlomu bere prohlídka stejně jako hlídání, jinak by si obě části protiřečily.

### 26. 12. 2026 (noc) — Mentor: hlídání na větu a kontrola vstupu (Claude)

- Filip kartou schválil noční stavbu mentora s nasazením na live. Vše je jen v replayi, LIVE a kopírky se to netýká.
- **Hlídání na větu** (`services/mentorHunt.ts`): běžnou větu přečte kód bez modelu, model až když jí kód nerozumí. Stav se vždy
  počítá znovu ze svíček od zadání (dotyk → zlom na 1m → 1m FVG), takže po přetočení sedí a budoucnost nečte. Pásmo VWAP se bere
  v hodnotě té minuty. Ozve se až při 1m FVG, na dřívější kroky jen odškrtne kartu.
- **Připravený příkaz** jen vyplní Objednávku v replayi. Nikdy ho sám nezadá, ani když ho navrhne model.
- **Kontrola vstupu** (`services/mentorCheck.ts`): verdikt znamená „sedí na Filipův model“, ne že obchod vyjde. Podobné obchody se berou
  ze všech backtestů, ale ne ze dnů těsně před kurzorem (prozradily by trh). Pod 20 obchodů píše „malý vzorek“.

### 2026-12-26 — Claude · Přikoupení v replayi je samostatný vstup
- Dřív engine držel na instrumentu jednu pozici a SL/TP přikoupení přepsal ty první. 6. 1. 2026 tak SL na 44 kontraktech zavřel i prvních 16.
- `services/backtestEngine.ts`: `runtime.positions` může mít na jednom instrumentu víc vstupů, vždy na stejné straně. Každý má `positionId` = id svého příkazu, vlastní SL, TP, riziko a uzavřený obchod. Hledat pozici jen podle instrumentu je proto chyba, klíč je `backtestPositionKey`.
- Přikoupení bez vlastního SL nebo TP převezme úroveň posledního vstupu. Příkaz proti pozici zavírá od nejstaršího vstupu, každému s vlastním plněním; `closePositionId` zavře jen jeden (SL/TP, × v grafu).
- Příkaz tak může mít víc plnění a graf čáry pro každý vstup zvlášť. Karta pozice ukazuje součet.
- Staré uložené obchody a rozjeté sloučené pozice se nepřepočítávají. Kopírka a LIVE beze změny.

### 2026-12-26 — Claude · Nová postavička mentora (náhled, ne na live)

- Pokus s Codexem Filip nechal být. Mentor je nově vlastní 3D kluk z Blenderu
  s rukama; vzhled s krátkými vlasy Filip schválil a nechce ho v kolečku.
- `components/MentorFace.tsx` přehrává listy snímků z `assets/mentor/` (4,6 MB,
  stahují se až s mentorem, service worker je předem nestahuje). Shader je smazaný.
- Zdroj modelu a postup vykreslení: `docs/mentor-avatar/README.md`.
- Zprávy v chatu jsou bubliny jako ve Zprávách v iPhonu: ocásek, vyskočení,
  tři tečky při přemýšlení, samotní smajlíci velcí bez bubliny.
- V klidu se dívá za kurzorem (25 × 13 pohledů, sousední se prolínají, s mrkáním), při kreslení do
  grafu drží tužku. Při zavřeném chatu je menší.
- Kresby mentora se překreslují ve stejném snímku jako svíčky (`paneViews` +
  `flushSync` v `MentorInk.tsx`), dřív byly při posouvání opožděné.
- Okno chatu i bubliny jsou neprůhledné. Reset grafu a tlačítko na poslední svíčku
  ji nechají vedle otevřeného chatu (`onChartHome` v `services/chartContextMenu.ts`).
- Plovoucí karta u vstupu a levelu („Asie high je blízko“) je pryč z grafu. Otázka
  s odpověďmi je v bublině u mentora, rozbor vstupu v chatu (`MentorNote.tsx`).
  Napsaná zpráva je odpověď na otevřenou otázku, dokud ji křížek u pole nezruší.
- Kresby mentora ležely nad chatem a prosvítaly přes něj. Pořadí vrstev: čáry
  příkazů 115, kresby 131, chat 140, okna přes obrazovku od 400, lišty grafu 650.
- Nahrávka ani obrázky Memoji do gitu nepatří (veřejný repozitář, Apple).

### 2026-12-26 — Claude · Vzhled rozhovoru s mentorem (rozpracováno, ne na live)
- Filip ladí panel v náhledu. Tmavý panel je v barvě ostatních karet, přepínače jsou pod ikonou nastavení, odpověď se dopisuje po písmenech (`TypedText`) a samostatné smajlíky se mění na emoji (`services/smileys.ts`).
- Filip vybral 3D a chtěl víc místa pro graf: Astra je kapka vpravo dole na grafu (`MentorDock`, `AstraOrb` = malý vlastní shader) a rozhovor se z ní rozbalí jako úzké okno 320 px. Záložka Astra v pravém panelu s novým mentorem není, objednávka a rozhovor můžou být otevřené spolu. Vzhledy Klid a Sklo jsou smazané.
- Na začátku okna se rozhovor sám neotevře. Zavřená kapka při nové zprávě poskočí, rozsvítí kruhy a ukáže bublinu; počet nepřečtených zůstane, dokud se rozhovor neotevře.
- Podoba připomínky (Filipův výběr 1 a 10 z deseti): běžná zpráva se z Astry odlije jako kapka. Zpráva s kresbou (`story`) letí jako jiskra k místu v grafu a ukáže se u něj; místo a volnou plochu hledá `MentorInk` (`useMentorCall`, `setCallSpot`), bez volna zůstane kapka. Podobu samotné Astry teprve vybírá.
- Když by otevřený rozhovor zakryl poslední svíčky, graf uhne doleva a po zavření se vrátí (`useChatEdge` → `MentorInk`).
- Okno nemá `backdrop-filter` ani `live` sklo, nad přehrávaným grafem to stálo snímky.
- Náhled: `/tests/qa/mentor.html?ai=1&agent=1&trained=1&at=9:40&talk=1`.

### 2026-12-26 — Claude · Shrnutí dne od mentora
- 10 minut po poslední zprávě mentor na Macu shrne den replaye: co se řešilo, co si Filip odnesl, co zůstalo otevřené. Běží přes `askAside`, vedle rozhovoru. Přibude-li k dni rozhovor, napíše se nová verze a stará v archivu zůstane.
- `services/mentorDigest.ts`: každý bod musí ukázat na čísla řádků přepisu, bod bez skutečného zdroje kód zahodí. Uloženo v `mentor_archive` jako `digest`, v Obsidianu nahoře v souboru dne s odkazy na zprávy.
- Shrnutí se schválně nečte zpátky do vzpomínek mentora, aby se jeho slova nevydávala za Filipova.
- Potřebuje Astru, která hlásí `aside`. Se starší se nic neděje a dny se dopíšou později.

### 2026-12-26 — Claude · Vedlejší úkoly pro Clauda a pomlčka v odpovědích
- `askAside` (`services/replayCloud.ts`, `agent.aside` na Macu) pustí jednorázový úkol, třeba shrnutí dne, ve vlastním procesu bez nástrojů. `askAgent` se na to nehodí: jiná `session` nebo `system` ukončí proces, ve kterém běží Filipův rozhovor. Úkoly jdou po jednom.
- Starší Astra ho neumí, proto ho volat jen při `mentorStatus().aside`. Na Macu je potřeba nová Astra.
- První skutečná session s Claudem proběhla dnes ráno, odpovědi chodily za 2 až 9 s. Agent někdy přidá pomlčku na vlastní řádek i za odpověď, `agentSay` ji teď zahodí.

### 2026-12-25 — 3D widgety na dashboardu za vypínačem (Claude)

- Filip vybral kalendář „Vznášení“. U equity zkusil přes dvacet 3D a efektových podob a žádná neprošla; 25. 12.
  rozhodl vrátit normální křivku, jen s prémiovější linkou. 3D křivku znovu nenavrhovat, stín ani záři kolem linky nechce.
- Křivka teď: tenká hladká linka, zelená nad výchozí hodnotou, červená pod ní, jemná výplň jen mezi ní a výchozí
  hodnotou. Při změně období se přelije z předchozího tvaru, to se mu líbí. Prochází každým obchodem (`slopes`).
- Tlačítko „3D“ v kalendáři (`components/CalendarLandscape.tsx`) je přepsané: deska zepředu, zisk je
  blok, ztráta jáma, částky na ploše, týdenní součty. Platí i bez vypínače.
- Přepnutí na 3D a zpět plynule přesune dny z plochého kalendáře; změří se jejich skutečné místo a body se
  mezi oběma pohledy prolínají. První snímek plátna kopíruje i vzhled plochých dnů (rohy, barvy, stín, písmo;
  `lib/calendarSkin.ts`) a ten se do 3D promění, jinak přepnutí problikne.
- Tažením myší se deska natočí a tak zůstane, i po novém otevření (`readView`/`saveView`), kolečko
  desku přiblíží. Kolečko platí, jen když posun začal nad deskou, aby se na ní nezasekla stránka.
- Nastavení → Vzhled → 3D widgety, výchozí vypnuto, uloženo na zařízení
  (`services/widgets3dLook.ts`). Data, tooltip, kliknutí i osa jsou stejné jako dnes.
- Křivka je 2D plátno (`components/EquityDepthChart.tsx`), ne WebGL ani three.js. V klidu se nekreslí.
- Kalendář je jen CSS (`.cal-float` v `index.css`). Pozor: zapadlé dny leží za rovinou řádku,
  bez `pointer-events: none` na řádku na ně nešlo kliknout.
- Filip nechce pohled z boku ani vyhlazenou křivku po týdnech; každý obchod má zůstat vidět.
- Náhled s vymyšlenými daty: `mockups/widgets-3d-app`. Plynulost na M2 a iPhonu zatím neměřena.
- Večer: Filip chtěl náhled čtyř celoobrazovkových 3D světů z equity (Horská dráha, Závod
  s duchem, Město, Pohoří), které by se otevíraly tlačítkem 3D u normální křivky. Samostatná
  ukázka mimo repo (složka projektu `mockups-3d/equity-3d`, potřebuje `three`), vymyšlené obchody. Filip žádný nechtěl,
  další 3D equity jen podle předlohy, kterou sám pošle.
- KPI karty mají se zapnutými 3D widgety vlastní prostorové grafy (`components/KpiArt.tsx`, data
  `lib/kpiSeries.ts`): sloupce P&L po dnech/týdnech/měsících, oblouk Trade win a Execution, trámy
  Profit Factor, kostky dnů, propad v čase a dva bloky průměrného zisku a ztráty. Velká čísla
  počítá dál původní kód, najetí nebo klepnutí vysvětlí díl grafu v řádku pod ním.
- 26. 12.: stejný styl mají i všechny ostatní widgety (série, disciplína, challenge, DD prostor, hodiny, dny,
  výhry a prohry, sessions, měsíce, rituály, Dnes hlídat, co by kdyby, leak a widgety backtestu). Společný základ
  je `components/spatialKit.ts`, velké tvary `components/SpatialWidgets.tsx`. Větev je vždy uvnitř původního
  widgetu, takže čísla počítá původní kód a bez vypínače se nic nemění. Rozkliknutí hodiny a dne zůstalo.
  „Součet“ v měsíční výkonnosti v původním widgetu nic nedělá, v prostorovém sčítá od začátku roku.
  V Aktuální sérii jsou rekordy kostky s číslem; po najetí nebo klepnutí se zvětší a popíšou (`SpatialTip`).
  Hodiny, dny, výhry a prohry a sessions mají tlustší tvary (`thick`) a tooltip u každého dílu.
- 26. 12.: animace kalendáře (jen se zapnutými 3D widgety). Při listování jede starý a nový měsíc jako jeden pás
  (`.cal-leave` = odjíždějící měsíc, jen na dobu animace), částky dojedou na novou hodnotu jako KPI (`CalendarAmount`), barva a výška dne se
  přelévá přes `@property --cal-a/--cal-b/--cal-z`. 3D deska při změně dat i měsíce přelije bloky ze starých hodnot
  do nových místo růstu od nuly (`Change` v `CalendarLandscape`). Stíny dnů teď platí i ve stylu Aurora.
- **Úpravy dashboardu (26. 12., platí i s vypnutým vzhledem 3D):** uložený widget menší než dnešní
  minimum se v úpravách roztahoval přes souseda, minimum se proto bere nejvýš jako jeho velikost.
  Šířkový režim se počítá přímo ze šířky (`getBreakpointFromWidth`); v okně od 1920 px se dřív úpravy
  ukládaly do rozložení pro notebook. ⌘Z vrací i posun a změnu velikosti. „Dnes hlídat“ po načtení
  mizel, chyběl v `lib/dashboardConstraints.ts` (hlídá test). Modrý rámeček ukazuje skutečné místo dopadu,
  nad horní polovinou velkého widgetu se tažený zařadí před něj, u okraje se stránka posouvá
  (`lib/dragEdgeScroll.ts`). Telefon: seznam drží stejné dvojice jako plocha (`pairPhoneRows`).

### 2026-12-25 — Claude · Poznámky mentora pro Obsidian
- V panelu mentora (Paměť → Poznámky pro Obsidian) Filip jednou vybere složku a appka do ní píše Markdown z archivu: soubor na každý den replaye, Pravidla, Vysvětlení, Přehled. Jde to jen v Chromu nebo Edgi na počítači (`showDirectoryPicker`), bez programu na Macu a bez dalšího přihlášení.
- `services/mentorVault.ts` skládá obsah, `mentorVaultFolder.ts` zapisuje jen změněné soubory a nic nemaže. Pod značkou `%% AlphaTrade … %%` jsou Filipovy vlastní poznámky, ty se nepřepisují. Zásah do horní části se přesune pod ni.
- Ukazuje i dny za kurzorem, je to pohled pro Filipa. Do modelu se z těchto souborů nic nečte.
- Archiv teď uloží i zprávy, které jsou jen ve stavu backtestu a v deníku prohlížeče chybí.

### 2026-12-25 — Claude · Archiv mentora v účtu (`mentor_archive`)
- Filip chce mít uložené všechno, co si s mentorem řekne, i s datem a místem v replayi. Tabulka je v ostré databázi (migrace `20261225184137`), appka smí jen číst a přidávat, ne měnit ani mazat. Schválně nemá vazbu na backtest, takže smazání backtestu přežije.
- `services/mentorArchive.ts`: každý krok deníku, záznam session a výsledek pozice je řádek s `market_at` (čas v replayi) a `recorded_at` (skutečný čas). Zprávy nesou i `scene` (cena, levely, pásma). Změněný záznam je nový řádek s jiným `rev`, starý zůstává.
- Nic se neposílá naslepo: při otevření se porovná s archivem a chybějící se doplní. Tak se převede i dosavadní rozhovor, až Filip backtest otevře. Výpadek hlásí panel a zkouší se znovu po minutě.
- Pravidla a odpovědi ze smazaných backtestů platí dál (`lessonsOfDeleted`). Rozhovory z archivu má `useMentor` v `live.current.archive`, posílá je jen agent s Claudem (`ask`).

### 2026-12-25 — Claude · Mentor jako agent s Claudem

- Filip zvolil „Agent s Claudem“: mentor má přemýšlet a umět si dodělat, co mu chybí. Na Macu běží nepozměněný Claude Code (`claude -p`, stream-json) přihlášený jeho předplatným. Klíče API se z prostředí mažou, takže se nic neúčtuje přes API. Bez přihlášeného Claudea jede dál původní cesta přes ChatGPT.
- `server/mentorAgent.ts` drží jeden proces na jeden replay, proto odpovídá bez opakovaného startu a pamatuje si rozhovor. Po přetočení zpět začne nový proces, starý by znal budoucnost.
- Vestavěné nástroje (příkazy, soubory, web) jsou vypnuté. Zůstává jen vlastní MCP server `server/mentorAgentTools.ts`: `spocitej` (JS v QuickJS bez přístupu k počítači, 5 s), `uloz_nastroj` (mentor si uloží vlastní výpočet), `nakresli`, `navrhni_pravidlo`, `navrhni_plan`. Bash sandbox Claude Code podle jeho dokumentace není bezpečnostní hranice, proto QuickJS.
- Budoucnost: data se řežou na kurzoru při uložení i při výpočtu, vstupy do 2 dnů za kurzorem se neposílají.
- Paměť: na začátku rozhovoru výběr z `pickMemories`, zbytek najde nástroj `hledej_v_pameti`. Na Mac jdou vlastní zásilkou jen `visibleMemories`, poprvé celé a pak změny (`services/mentorAgentMemory.ts`). Data i vzpomínky patří ke kartě a zapíšou se, až na její dotaz přijde řada.
- Kresby a návrhy procházejí stejnou kontrolou jako dřív (`readChatReply`), pravidlo platí až po Filipově klepnutí. Text se zobrazuje průběžně, názor má jít první.
- Každý další uživatel by potřeboval vlastní Claude Code a vlastní přihlášení. Nabízet přihlášení claude.ai v appce podmínky nedovolují.
- Model je Opus 5.6 s nízkou námahou. Na Filipově Macu (`scripts/mentor-agent/bench.mjs`) má navazující odpověď celou asi za 3 s, Sonnet za 2–3 s, Haiku je na výpočtech nejpomalejší. První odpověď trvá 13–20 s, proto se podklady posílají hned po otevření replaye a po přetočení zpět (spoušť `warm`). Celý agent se skutečným Claudem prošel na Macu nad vymyšleným dnem (`scripts/mentor-agent/trial.ts`): výpočet, paměť, kresba, ukázka svíček i návrh pravidla. V panelu appky se skutečným modelem zatím nejel.

### 2026-12-25 — Claude · Rozhovor s mentorem se neořezává po 200 zprávách
- Filip měl po třech obchodních dnech v účtu 193 z 200 zpráv, takže nejstarší
  vysvětlení by z účtu začala mizet. Strop je 2 000. Je to jen rezerva: rozhovor,
  pravidla i odpovědi dál leží v `runtimeState.mentor` jednoho backtestu a jeho
  smazáním se ztratí. Vlastní uložení paměti a výběr vzpomínek pro model se navrhuje.
- `services/mentorMemory.ts`: vzpomínky v jednom tvaru, hledání a výběr k situaci.
  Volá ho jen agent s Claudem, cesta přes ChatGPT ne. `visibleMemories` je jediná brána: co vzniklo nad
  dobou za kurzorem (i po přetočení), mentor nedostane, jinak by prozradil trh. Projdou
  jen pravidla a Filipova vysvětlení z období víc než 30 dní po kurzoru, bez cen a data.

### 2026-12-25 — Claude · Mentor se učí z Filipových vstupů
- Každý vstup se ukládá v číslech (`EntryMeasure` v záznamu `entry`: zlomy, odraz, FVG, SL za swingem, TP, čas, námitka hlídače). Starší vstupy běžícího backtestu se dopočítají při otevření.
- Pravidlo smí nést `check` (`services/mentorLearning.ts`): `when`, `must`, `quiet`. Model ho jen navrhne, shodu a výsledky počítá kód. Po potvrzení ho používá i `entryNote`: porušené pravidlo zruší „validní“, `quiet` vypne zbytečnou námitku. SL, vstup po ztrátě a plán session vypnout nejde.
- Po konci okna (a tlačítkem „Projdi moje obchody“) jde spoušť `review`. Vlastní návrh mentora projde jen od 5 vstupů, při shodě aspoň 60 % a když vstupy mimo něj nevycházejí líp. Odmítnutý návrh se pamatuje (`refuse`).
- Známé dny ukazují zvyky, výsledek v R ale nemají. Upozornění na trh (`marketEvents`) se pravidly zatím neřídí, jen posouzení vstupu.
- Se skutečným ChatGPT nevyzkoušeno, jen s předepsanými odpověďmi.
- Oprava podle Filipova screenshotu: volba „Scénář šipkou“ měnila v šipku i modelové svíčky z rozhovoru (`sim`). Ty jsou teď vždy svíčkami, level v ukázce se nepopisuje dvakrát.

### 2026-12-25 — Claude · Mentor rozsvítí čáru, která v grafu už je

- Filip nechce druhou rovnou čáru přes deviaci. Graf nabízí nakreslené tvary (`services/chartPaintedShapes.ts`: levely, VWAP a pásma, FVG, zlomy, Filipovy vodorovné čáry), `MentorInk` značku spáruje (pásmo podle jména, ostatní podle ceny a času) a rozsvítí ji v její barvě.
- Když taková čára v grafu není (vypnutý indikátor, vybraný level), kreslí mentor vlastní jako dřív. Jen zobrazení, z tvarů se nic nepočítá.

### 2026-12-25 — Claude · Mentorova ukázka vstupu s boxem

- `sim.trade` od modelu (strana, vstup, SL, TP, swing a svíčka zlomu). FVG, zlom a svíčku, která limit vezme, ověří `simTrade` z nakreslených svíček. Co v nich není, se nenakreslí, nevzatý limit nemá box.
- Vstup po průrazu (velké tělo za level, návrat bez close zpět, zlom, limit na hraně 1m FVG, SL za swingem, TP další pásmo) Filip potvrdil, model ho má jako výchozí, potvrzená pravidla mají přednost.
- Nová kresba si řekne o přepočet cenového měřítka, dřív mohla skončit mimo obraz.
- Skutečný ChatGPT s `trade` nevyzkoušen, jen předepsané odpovědi. Hlídač (`mentorFacts`) se neměnil.

### 2026-12-24 — Claude · Hlídač zná Filipův skutečný vstup, mentor kreslí modelové svíčky

- Podklad: 125 Filipových limitů přehraných nad 1m svíčkami. U 64 byl při zadání jen jeden zlom struktury, 101 mělo SL do 1,5 bodu za 1m swingem, 106 mířilo na 1m FVG. Kód čekal dva zlomy a SL za celým extrémem, proto dobré vstupy hlásil jako „bez setupu“.
- `mentorFacts`: po odrazu od pásma nebo levelu stačí první zlom (`trendReady`), bez odrazu dva. FVG a vstupy jen na 1m. SL se měří proti nejbližšímu swingu za vstupem a za FVG (`swingBehind`).
- Kontrola na stejných 125 limitech: za Filipův vstup uzná 75 místo 28. Zbytek nejsou chyby samy o sobě, mentor se u nich ptá.
- Otázka na pomstu po ztrátě se neklade, když vstup sedí na model. Vstup se spojí s hlídaným pásmem (`watch`, `level`).
- Mentor umí ukázku vlastních svíček: odpověď `sim` → `InkMark` `sim`. Zadání je v podkladech (`simulace`), protože otázka má strop 3 000 znaků. Poslední ukázka jde zpět jako `lastSim` a uloží se k pravidlu.
- Rozhovor je v účtu jako jeden záznam `chat` v `runtimeState.mentor` (posledních 200 zpráv). Starší se doplní při otevření v prohlížeči, kde vznikl. Bez migrace.
- Falešné „Přetočil jsi zpět“ po zastavení: stav session byl ještě pozadu a hlásil přehrávání. Opraveno v `useMentor`. Jedna svíčka zpět se za přetočení nepočítá, víc kroků za sebou ano.

### 2026-12-24 — Claude · Začátek okna jako rozhovor nad šipkami

- `visibleDrawings` ořezává body kreseb za kurzorem, takže mentor neviděl šipky do budoucna. `services/mentorPlan.ts` je čte zvlášť: jsou to Filipova očekávání, ne data trhu. Svíčky se dál řežou v `chatContext`.
- S připojeným ChatGPT nahradil přípravný formulář rozhovor (`trigger: 'plan'`). Mentor si kresby přečte sám po 4 s klidu, popíše plán, zeptá se a navrhne, co hlídat. Platí až po „Ano, hlídej to“. Formulář zůstal pod „Vyplnit ručně“ a bez připojení.
- Filipův model: dotyk pásma VWAP nestačí, vstup je až po změně struktury (krátká vodorovná čárka u šipky). Víc šipek jsou varianty podle toho, kam cena půjde dřív. Hlídané pásmo (`MentorWatch.band`) hlásí dotyk a potom zlom.
- Tvar plánu bez cen se ukládá k přípravě (`plans`) a posílá se u dalších příprav. Bez migrace.

### 2026-12-24 — Claude · Připojení Astry i přes zablokované okno

- Filipův prohlížeč `window.open` zablokoval i po povolení. `openMac` má volitelný `blocked(url)`: místo chyby panel ukáže odkaz `rel="opener"` a okno se ohlásí samo. Původ (4721), protokol i potvrzení v místním okně zůstávají stejné.

### 2026-12-23 — Claude · Malá místní Astra bez soukromého archivu

- Na Filipově Macu chybí `mentor-runtime-v28` i `mentor-lab-v27`, takže `Spustit-Replay-Mentora.command` nešel spustit. `bash replay28/spojka/build.sh` sestaví do `~/AlphaTrade-Astra` stejný místní server (port 4721) a malou stránku jen pro přihlášení k ChatGPT a povolení karty. Stačí Node 22.13+.
- Neumí přenos starých replayů ani zálohu (`--vault`). Data původní v27/v28 v prohlížeči na portu 4721 nechává být. Web se nemění.
- Ověřeno v Chromiu se zástupnou webovou kartou a odpovědí. Skutečné přihlášení ke ChatGPT neověřeno.

### 2026-12-23 — Claude: s novým mentorem jde mluvit přímo v replayi

- Podnět: Filip nechce mentora učit přes vývojové vlákno, chce mu věci vysvětlovat rovnou v replayi.
- Model jde přes stávající Astru na Macu (v28, port 4721, ChatGPT z předplatného) a `askChatGPT` v režimu `chat`. Na Macu se nic
  neinstaluje. Bez připojení mentor funguje jako dřív a zprávy si jen zapíše. Claude zatím napojený není.
- `services/mentorChat.ts`: podklady (svíčky 1m/5m/15m, fakta, pásma VWAP, příkazy, kresby, příprava, posledních 16 replik, pravidla),
  vše znovu uříznuté na `facts.time`, a čtení odpovědi. Značka mimo odkryté svíčky se zahodí.
- Pravidlo z rozhovoru je návrh. Platí až po potvrzení, záznam `rule` v `runtimeState.mentor` (účet, všechny backtesty).
- K pravidlu se ukládá příklad (Filipovy kresby a trh ve chvíli vysvětlení) a u 12 nejnovějších jde i modelu. „Co vidíš ty?“ nechá
  mentora nakreslit vlastní pohled, verdikt sedí/nesedí se počítá (záznam `view`). Samotný rozhovor je jen v prohlížeči.
- Mentor se modelu ptá po zprávě, po odpovědi na kartu a u každého vstupu. U událostí trhu jen s aspoň jedním pravidlem
  a nejvýš jednou za 20 s. Model nic neovládá, neumí zadat příkaz ani hýbat replayem.
- QA: `/tests/qa/mentor.html?ai=1` má předepsané odpovědi. Se skutečným modelem to v cloudu vyzkoušet nešlo.

### 2026-12-23 — Claude: mentor zná model po trendu a deviace VWAP

- Podnět: první Filipova session. Mentor označil jeho platný long za obchod „proti deviaci Asie high“. „Deviace“ jsou pro
  Filipa pásma VWAP (±1σ, ±2σ), ne vybrání levelu. V textech mentora se proto vybrání levelu jmenuje „sebrání“.
- `mentorFacts`: `bands` (stejný výpočet jako čáry v grafu, od 18:00 NY, bez objemu nebo začátku dne prázdné), `trend`
  (zlomy struktury stejným směrem za sebou, 1m FVG posledního zlomu, odraz od pásma) a `broken` u setupu.
- Model po trendu: aspoň 2 zlomy (CHoCH se počítá jako první), limit v 1m FVG, SL za FVG, TP na deviaci. Odraz od pásma je
  jen plus. Mentor ho sám nakreslí jednou za zlom, ale replay kvůli němu nezastaví.
- Průraz: 10 uzavřených 1m svíček za levelem bez návratu. Práh je volba Claude, Filip ho nepotvrdil.
- Den, ve kterém má Filip obchod v jiném backtestu, se bere jako známý: mentor to řekne a záznamy dostanou `replayed`.
  Den jen prohlédnutý bez obchodu takhle poznat nejde.
- Skutečné svíčky ani Filipovy obchody do testů nepatří, repozitář je veřejný. Testy mají vymyšlený den.

### 2026-12-23 — Claude: nový mentor jde zapnout i v novém vzhledu

- Přepínač „Nový mentor“ byl jen v menu původní lišty, kterou nový vzhled v širokém okně nahrazuje, takže na live nešel
  zapnout. Teď je v menu Workspace nové lišty (`ReplayTopBar`) a jako tlačítko nad původní Astrou v pravém panelu.
- QA stránka mentora otevře vypnutý stav přes `?off=1`; zapnutí vždy zkoušet odtud, ne s předem zapnutým mentorem.

### 2026-12-23 — Claude: mentor pozná přetočení replaye

- Filip si často neuvědomí, že graf přetočil zpět. Když je kurzor pod `maxRevealedTime`, graf i panel ukazují, do kdy
  úsek zná, a karta vstupu říká, že se obchod nepočítá. Výsledky levelů, důvodů i odpovědí takový obchod vynechají.
- Přetočení je záznam `rewind` v `runtimeState.mentor` (víc kroků zpět za sebou = jedno), Paměť ukazuje jejich počet
  a počet vyřazených obchodů. Session bez `maxRevealedTime` se neoznačí, tam to nejde zjistit.
- Mentor dostává krok replaye až po kontrole v `handleReplayChange`, odmítnutý návrat proto není přetočení.

### 2026-12-23 — Claude: trénink mentora (příprava session, výsledky důvodů, tip mentora)

- Filip chce mentora vytrénovat: na začátku session řekne, na co a proč kouká, časem má ukazovat a oponovat mentor.
- `components/MentorPrep.tsx`: před otevřením okna mentor zastaví replay a zeptá se na směr, levely (známé i nakreslená
  vodorovná čára) a důvod. Označené levely čte `readMentorFacts` jako ostatní; vlastní hladina platí až od svíčky po označení.
- `services/mentorTraining.ts`: záznamy jsou v `runtimeState.mentor`, takže se ukládají do účtu s backtestem **bez migrace**.
  Zkušenost z ostatních backtestů čte `services/mentorHistory.ts` (jen čtení). Návrat replaye maže rozhodnutí za cílem,
  vysvětlení nechává. Znovu přehraný den a úprava přípravy po víc než 15 minutách trhu se do učení nepočítají.
- Od 15 příprav stejného okna mentor tipuje levely. Tip vznikne při uložení a ukáže se až potom, aby Filipovu volbu
  neovlivnil a shoda šla měřit. Je to četnost voleb, ne porozumění. U vstupu oponuje, když jde proti přípravě, nebo když
  level po aspoň 10 obchodech prodělává. AI model zatím chybí.

### 2026-12-23 — Claude: mentor zná vstup limitem na hranu 1m FVG, scénář svíčkami nebo šipkou

- Filip: mentor se ptal, proč nečeká na FVG, i když dával limit na hranu FVG, kterou právě tvořila svíčka. Mentor znal
  jen uzavřené 5m/15m FVG. Všech 154 jeho replay vstupů s rozpoznaným `fvg_edge` je přitom na bližší hraně **1m** FVG.
- `entryGap` (`services/mentorFacts.ts`) páruje cenu vstupu s FVG 1m/5m/15m. Limit na hraně plní poslední krok setupu.
  FVG, jejíž třetí svíčka ještě běží, uzná jen čekajícímu limitu aspoň 1 bod od trhu; vstup za trh je dál honění ceny.
  Do faktů trhu se 1m FVG počítá jen z pohybu od extrému po zlom struktury.
- Scénář u levelu kreslí svíčky v barvách grafu za tečkovanou čárou „scénář, ne data“, nebo jen šipku
  (panel mentora → Scénář šipkou). Svíčky mají pořadí (`slot`) místo času, takže sedí i na 5m.
- Filipova volba: písmo jako appka (Inter), rovné čáry a ostré šipky. Zlom struktury je čára od swingu ke svíčce, která
  ho prorazila (CHoCH/BoS podle `calculateMarketStructure`), ve scénáři i u skutečného setupu. Svíčky scénáře mají
  průsvitné tělo s plným obrysem, aby se nepletly s daty.

### 2026-12-23 — Claude: nový mentor ve skutečném replayi (za přepínačem, výchozí vypnuto)

- **Workspace → Nový mentor** (`services/mentorLook.ts`), jen s novým vzhledem replaye a od 1024 px. Vypnutý nechává
  původní Astru beze změny. Žádný model ani síť: všechno, co mentor říká, spočítá kód. Volné otázky proto zatím neumí,
  poznámku jen zapíše.
- `services/mentorFacts.ts` = fakta trhu do kurzoru: levely (Asie 1–9 Praha, Londýn 9:00 až otevření NY, PDH/PDL od 18:00 NY),
  deviace, close zpět, změna struktury, FVG 5m/15m a návrat. Okno NY je v newyorském čase. **Struktura je tatáž
  `calculateMarketStructure`, kterou kreslí graf**, vlastní pravidlo pro swing dávalo jiné zlomy než graf. Neúplná data
  = level se neuvede. Test useká data v kurzoru a chce totožný výsledek (žádná budoucnost).
- `services/mentorTalk.ts` skládá kartu u vstupu, scénář u levelu a hlášky. `services/mentorJournal.ts` je deník kroků
  (IndexedDB, klíč uživatel + session, jen přidávání) a paměť odpovědí. Stejná otázka podruhé cituje minulou odpověď
  a výsledky obchodů s tím důvodem. Kroky za kurzorem se po návratu replaye neukazují.
- Při přehrávání mentor čte svíčky jen do `cursor - 60`, poslední se teprve kreslí. Krok bere z `handleReplayChange`,
  protože `run` se za přehrávání překresluje jen dvakrát za sekundu.
- Mentor nemění objednávky. Smí zastavit přehrávání (jde vypnout) a odpověď u vstupu uloží jako běžnou poznámku vstupu;
  původní okno s dotazem na vstup je proto s ním vypnuté. LIVE ani kopírka beze změny, kreslení se stahuje až v replayi.
- Zkouška bez účtu: `npx vite --config tests/qa/mentor.config.mjs` → `/tests/qa/mentor.html?at=8:55&theme=light`.
  Produkční build bez GPU, přehrávání 5×: původní 54, nový 51 snímků/s. 3 selhání testů Rithmic v cloudu jsou stejná
  jako na `main` (chybí zsh, root). Na Macu ani iPhonu nezkoušeno.

### 2026-12-23 — Claude: replay po delším přehrávání zpomaloval (únik paměti), Ukončit ve světlém režimu

- **Příčina:** `control.ready` v `AlphaTradeWorkspacePanel` vznikalo uvnitř komponenty, takže drželo celé její vykreslení.
  Přes kontext (`onPositionQuickOrder` → `activeControl`) drželo i předchozí ovládání panelu, a tak dál. Každý krok
  replaye tím nechal v paměti kopii svíček. Teď je `seriesReady` mimo komponentu (`services/chartReplayPaint.ts`).
  Do `registerPanel` nedávej funkci vytvořenou v panelu, která se mění s každým krokem.
- Tlačítko Ukončit má ve světlém režimu stejné sklo a najetí jako ostatní tlačítka horní lišty.

### 2026-12-23 — Claude: nový vzhled replaye srovnaný s náhledem (Filip: „hodně věcí je tam jiných“)

- V širokém okně (≥ 1024 px) má replay vlastní horní lištu (`components/ReplayTopBar.tsx`) a pravý panel se záložkami
  Astra / Obchod / Session / Obchody / Plán (`components/ReplaySideDock.tsx`). Užší okno nechává původní lištu a plovoucí panely.
- Obsah panelu jsou **stejné komponenty jako dřív** přes portál (deník, plán, mentor, objednávka). Objednávka má původní pole,
  navíc jen přepínač Long/Short a cíle 1R–3R. Cíle se počítají z `ticketMetrics().entry`, ne z `draft.price`: u Marketu tam
  zůstává stará cena limitu.
- Souhrn session počítá `services/replaySessionStats.ts` (částečné výstupy jedné pozice = jeden obchod).
- Lupa kopíruje plátna grafu do 2D plátna; skleněná vrstva nad WebGL/2D plátny grafu ukazovala černo.
- Denní stop, checklist a zkratky B/S z náhledu se nepřenesly, byly jen vymyšlené pro ukázku.
- Produkční build bez GPU: 1 graf 60 posun / 57 přehrávání, 3 grafy 60 / 49 snímků/s. Hlavní balík beze změny (286,4 kB gzip).
- Po Filipově zkoušce: lišta oblíbených kreseb jde táhnout i za ikony (tažení nevybere nástroj, dřív jen 16px úchyt),
  přepnutí motivu v novém vzhledu hraje `turnTheme`. Podklady popisků levelů zůstávaly po přepnutí motivu ve starých
  barvách (i ve starém vzhledu): plátno teď čte `isDarkRef`. Graf je společný i pro LIVE, jde jen o barvu popisků.
- Obchodní engine a kopírka beze změny.
- Animace z náhledu (tlačítka, popisky, čas a P&L, karta pozice, panel, seznamy) jen pod `[data-replay-full]`.
  Za přehrávání se čas neprotáčí a dvojtečka nebliká: spolu to u 3 grafů ubíralo ~10 snímků/s. Neudělané: potvrzení
  před ukončením, odchod staré záložky, karta hodnocení po obchodu, kreslení Astry, pohyb pozadí.

### 2026-12-23 — Claude: nový vzhled ve skutečném replayi (za přepínačem, výchozí vypnuto)

- Vzhled z náhledu `mockups/replay-glass` je v replayi backtestu: **Workspace → Nový vzhled replaye**
  (`services/replayFullLook.ts`, klíč `alphatrade.replay.fullLook`). Platí jen pro `replayGlass` (backtest session
  se sklem), LIVE, deník ani kopírka ho nečtou. Styl je celý v `components/replayFullLook.css` pod `[data-replay-full]`.
- Graf jde pod horní lištu; automatické měřítko dostalo okraj navíc (`overlayTop` v `CandleKitTradeChart`, výchozí 0).
  Od 1024 px jsou rozsahy, účet a session v jednom spodním řádku, pod tím zůstávají řádky dva.
- Rychlost a interval mají v novém vzhledu hvězdičky (`alphatrade.replay.speedFavorites`, `…stepFavorites`).
- **Výkon:** brzdilo skládání skla nad plátnem grafu, ne React. Nový vzhled nepoužívá `ReplayPrism`, plátna tlačítek
  jsou v klidu skrytá a odlesk nesleduje myš nad grafem (`CURSOR.follows`). Produkční build, stroj bez GPU, starý → nový:
  1 graf posun 39 → 60, přehrávání 42 → 60; 3 grafy posun 30 → 55, přehrávání 31 → 48 snímků/s. Na Macu neměřeno.
  Dev build Reactu výsledek zkresluje, měř produkční (`tests/qa/performance.html?panels=1`).
- Změna `components/liquid-glass/engine.ts` platí i mimo replay: mezerník/Enter bez fokusu už nerozsvítí všechna tlačítka.
- Testy: 3 selhání (`rithmicAlwaysTrading`, `rithmicServiceRecovery`, `rithmicTradingConfig`) jsou stejná i na `main`
  v cloudovém kontejneru (chybí zsh, běží pod rootem). Nenasazeno, návratový bod je `main`.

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

### 2026-12-20 · Codex · Plynulost grafů Backtestu

- Oddělené webové vydání na žádost uživatele. U tří panelů při přehrávání 10× trávil WebKit čas snímáním grafu pro průhledné ovládací prvky. Pevné pásy používají stávající CSS, kreslicí menu se aktivují až při použití.
- Graf vyhledává svíčku pod kurzorem a viditelné obchody podle času. Nemá vracet hotový posun osy při dalším gestu. Časy svíček pro více intervalů sdílejí omezenou mezipaměť s testy přechodu letního času. Chybějící objem se liší od nuly.
- Měření používá lokální testovací relace. Vydání nezahrnuje databázi, konfiguraci, brokera, soukromé archivy ani zápis do deníku. Výchozí verze pro případ návratu je `fa70cd3f`.

### 2026-12-20 — Codex · Replay Mentor v28 v běžném Backtestu

- Schválený rozbor **Kresby Astry** běží ve workspace Replaye ve světlém i tmavém motivu. Pracuje nad odkrytou částí grafu k okamžiku rozhodnutí. K připnutí a opravám používá jen ověřené kandidáty. Při převinutí zpět se vrstva skryje. Objednávky, kopírka a služba Rithmic zůstávají oddělené.
- Nový webový replay dostává nový simulovaný účet. Aby zůstalo učení napříč dny, Playbook používá profil, trh a strategii. Výzkumné session zůstávají oddělené. Všeobecná oprava se vyhodnotí znovu na otevřeném grafu. Konkrétní cena, čas, důvod a výsledek se z pozdějšího dne nevracejí.
- **Session → Astra na Macu** přenese kopii v27 s využitými daty, snímky, zápisy a pamětí jednou transakcí do IndexedDB daného profilu. Původní klíče a záloha na portu 4721 zůstávají. Další změny kopie zůstanou v tomto prohlížeči. Běžné webové session dál ukládá původní služba. Webové kopie z Macu se nedostanou do jejího deníku ani do vzdálené DB.
- Volitelný ChatGPT zůstává v osobní aplikaci. Připojuje se po povolení přes MessageChannel pro konkrétní webovou kartu a profil. Přenos archivu má samostatné potvrzení. Web nedostane přihlašovací údaje k ChatGPT. Postup a omezení jsou v [replay28/START.md](../replay28/START.md).
- Kontrola zahrnovala přenos všech relací včetně chybějící položky indexu, opakování bez duplicit, opravu FVG v izolovaném profilu, její použití o den zpět i v nové session a připnutí v obou grafech. V místní Astře prošlo i skutečné přihlášení k tarifu ChatGPT a dotaz na `gpt-6.3-astra` s 12 fiktivními svíčkami. Model vybral VWAP +1σ, BOS a FVG. Všechny tři body se vykreslily. Typecheck a produkční build prošly, 5 392 testů prošlo a jeden zbývá jako TODO.
- Na hlavní doméně prošel po nasazení `749c071f` i celý dotaz přes připojenou kartu a tarif ChatGPT Pro. Vrátil VWAP +1σ, BOS a návrat do FVG. Oprava místního okna nyní rozpozná koncový řádek odpovědi i při rozdělení mezi více bloků. Dříve se po úspěšném výběru mohl zobrazovat průběh, když karta uzavřela čtení před koncem HTTP spojení.
- Pro osobní balíček spusť po `npm ci` příkazy `bash replay28/build-personal.sh` a `bash replay28/package-personal.sh`. Vyžadují soukromý archiv a lokální adaptéry z vedlejšího `mentor-lab-v27`. Pro web stačí standardní build. Osobní balíček, data a přihlašovací údaje do gitu ani do Vercelu nepatří.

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
