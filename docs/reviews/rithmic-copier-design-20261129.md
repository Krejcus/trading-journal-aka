# Kopírka pro Rithmic — návrh jádra (29. 11. 2026, Claude)

Zadání Filipa (29. 11.): víc účtů pod Lucidem, později Tradeify a další propky; u každého followera
klasický násobek; má fungovat všechno, co u kopírky fungovat má (vstupy, SL/TP, posuny, přikupování,
částečné zavření, zavření). Přihlášení další propky podle karty „1 · Připojení“ v
`mockups/rithmic-nahled-claude.html`.

Rozhodnutí 23. 11. (PROJECT_LOG): kopírka se **nestaví na Tradovate architektuře** (DB fronta, relay,
REST čtení, rozpočty dotazů). Přebírá se `docs/COPIER_INVARIANTS.md` jako zadání, scénáře testů a malé
čisté funkce z archivu `archive/tradovate-final-20261123`.

## 1. Princip: kopírka PŘÍKAZŮ, ne událostí

Tradovate kopírka reagovala na události brokera (fill leadera → domyslet, co udělat u followerů). To byl
zdroj většiny incidentů (domýšlení záměru z Order/Fill, pořadí událostí, OSO okna, závody s modify).

Rithmic služba na Macu už **sama provádí každý příkaz Filipa** (`LocalExec`: vstup se SL/TP, posun,
výměna, přikoupení, částečné zavření, zavření) a všechny účty jednoho přihlášení vidí v jednom adaptéru
(`broker.accountIds()`). Kopírka proto:

1. dostane **příkaz** z appky (PC/telefon) stejnou cestou jako dnes (`serveClient` → dřív `exec.execute`);
2. provede ho na **leaderovi** (jeho `LocalExec`);
3. po výsledku leadera ho **přeloží** pro každého zapojeného followera (množství × násobek, čísla
   příkazů leadera → čísla příkazů followera) a pošle souběžně přes **followerův vlastní `LocalExec`**
   na tomtéž přihlášení;
4. nezávisle **hlídá** pozice a příkazy všech účtů skupiny (hlídač níže) — nic se nedorovnává obchodem.

Výhody: žádné domýšlení záměru, followeři dostanou stejné ověřené operace se stejnými pojistkami
`LocalExec` (strop, RMS limity, souhlas, ochrana noh, žádné opakování zápisu), latence = jedna odpověď
leadera (desítky ms) místo cesty událost → plán → zápis.

Cena: **kopíruje se jen to, co odešlo z AlphaTrade**. Příkaz leadera odjinud (R|Trader, propka,
likvidace RMS) kopírka nekopíruje — pozná ho hlídač a skupinu zastaví (incident, DISARM), viz 6.

## 2. Rozsah

**Fáze A (tato větev):** jedno přihlášení k Rithmicu (systém propky, např. Lucid) s víc účty; jedna
nebo víc skupin (účet smí být jen v jedné); leader + N followerů; jeden kontrakt služby (`CONTRACT`).

**Fáze B (připraveno v jádře, zapojení zvlášť):** víc přihlášení (Lucid + Tradeify + …). Jádro pracuje
s „cestou účtu“ `{ exec, broker }` a o systému nic nepředpokládá; služba ale dnes drží jedno přihlášení
(`SYSTEM`, rozpočet RMS, souhlas, zařízení). Druhé přihlášení = druhý adaptér, vlastní rozpočet dotazů,
vlastní souhlas; kopírování **mezi propkami** se nezapne bez písemného OK propky (Tradeify §6.6).

**Mimo rozsah v1 (vědomě):** kopírování obchodů zadaných mimo AlphaTrade; automatické pokračování po
výpadku (INV-RECON-04) — po výpadku zůstává OFF; dorovnání čehokoli obchodem (nikdy).

## 3. Stav a trvalé úložiště

- Start služby = **DISARMED** vždy (INV-DEFAULT-01). `armed` žije jen v paměti.
- Trvalý soubor `copier-<systém>.json` (atomicky tmp+rename, jediný proces zaručuje `.flock` služby):
  - `groups`: `{ id, name, leader, followers: [{ account, multiplier, maxContracts|null, enabled }] }`
    — účty jako text Rithmicu (`accountId` z přihlášení), ne čísla z registru (ten je v paměti);
  - `incident`: `{ id, kind, message, at }` | null — přežije restart, smaže jen ruční potvrzení na Macu
    (INV-DEFAULT-03);
  - `dayLockUntil`: čas | null (konec session 17:00 Chicago, DST přes sdílenou funkci, INV-RISK-04);
  - `ledger`: záznamy rozeslání `{ opId, account, op, state: planned|sent|ok|refused|unknown, at }`
    zapsané **před** odesláním (INV-OUTBOX-01). Po restartu `sent`/`planned` bez výsledku → `unknown`
    → incident, ARM blokován, dokud ho člověk nepotvrdí (INV-OUTBOX-02).
  - `episode`: otevřená kopie `{ symbol, accounts: [...], openedAt }` — kdo drží pozici z kopírky.

## 4. Zapnutí (ARM) — všechny brány najednou (INV-ARM-01)

ARM projde, jen když platí současně:
1. služba běží v obchodním režimu (ne read-only, ne close-only), souhlas se skutečným účtem platí
   pro **všechny** účty skupiny (souhlas je vázaný na seznam účtů přihlášení);
2. adaptér připojený, nezastavený (`isHalted`), čerstvý heartbeat; žádný blokující incident
   v `LocalExec` žádného účtu skupiny; žádný incident kopírky; žádný `unknown` v ledgeru;
3. kill switch není aktivní; není `dayLockUntil`; čas je před koncem session;
4. **všechny účty skupiny jsou flat a bez pracujících příkazů** podle knihy adaptéru po posledním
   snímku (pozice `executionNet` známá — `null` = neověřitelné = odmítnout), bez rozpracovaných
   zápisů (`hasPendingWrites`);
5. leader a aspoň jeden zapnutý follower jsou způsobilí (`active`); follower bez čitelného stavu
   = `unverifiable` → ARM ho vynechá a řekne to (INV-ELIG-01);
6. konfigurace skupiny je platná (násobek > 0, účty existují v přihlášení, účet jen v jedné skupině).

ARM má platnost do konce session (17:00 Chicago); expirace = DISARM (INV-BRAKE-05, viz 7).
Reconnect, restart, změna konfigurace, kill nebo DISARM ARM zruší; nic ho neobnoví samo (INV-RECON-01).

## 5. Rozeslání příkazu (fan-out)

| Příkaz appky | Leader | Followeři | Překlad |
|---|---|---|---|
| `entry` (Market/Limit/Stop, ±SL/TP, reduceOnly) | první | po úspěchu leadera souběžně | `quantity = floor(q × násobek)`, strop `maxContracts`; 0 = follower obchod vynechá; ceny stejné; `clientId` stejné |
| `replace-entry` | první | po úspěchu | `orderId` → followerův příkaz se stejnou značkou |
| `protect`, `protect-pair` | první | po úspěchu | ceny stejné |
| `move`, `move-legs` | první | po úspěchu | noha leadera → noha followera stejné role u vstupu se stejnou značkou; `expect` přepočítané z knihy followera |
| `reduce` (částečné zavření) | první | po úspěchu | `expectedEntryId` přes značku; follower bez odpovídající části vynechá |
| `cancel` | souběžně | souběžně | přes značku/roli |
| `flatten` | souběžně | souběžně | symbol; brzda, bez limitu příkazů |
| `ack` | jen účet, kterého se týká | — | potvrzení incidentu je ruční a jen na Macu |

Výsledek u followera:
- `ok` → zapíše se mapa značek; 
- odmítnuto **před odesláním** (`sent: false`, např. RMS limit, strop) → u vstupu follower obchod vynechá
  (`sidelined` pro tuto epizodu, žádné další vstupy/přikoupení v ní); u správy pozice, kterou follower má
  (posun SL, ochrana) → **incident + DISARM** (ochrana followera se rozešla s leaderem), nic se neopakuje;
- `sent: 'unknown'` → **incident + DISARM**, ledger `unknown` (INV-OUTBOX-01/02), nic se neopakuje.

Výsledek u leadera: odmítnuto → followerům nic; neznámý → followerům nic, incident + DISARM.

Proč leader první u zvyšování rizika: kdyby leader příkaz odmítl, followeři by měli obchod, který leader
nemá (divergence). Brzdy (`flatten`, `cancel`) jdou souběžně — snižují riziko a zdržení by škodilo.

**Za DISARMED (ruční OFF) s otevřenou kopií** jde kopírka do režimu jen správy (INV-MODE-01): followerům
se dál posílá `move`/`move-legs`/`protect*`/`reduce`/`cancel`/`flatten` pro jejich **existující** kopii,
nikdy `entry`/`replace-entry`. Po uzavření epizody se režim sám ukončí. **Kill switch** neposílá
followerům nic kromě ručního Zavřít (INV-BRAKE-02).

## 6. Hlídač skupiny (běží pořád, i za DISARMED)

Vstupem jsou události adaptéru (`order`, `position`) a stav knih `LocalExec` jednotlivých účtů.

- **Cizí příkaz na leaderovi** (značka nezačíná `ui-`, ne z kopírky) za ARM → incident + DISARM. Nic se
  nekopíruje ani nedorovnává (INV-DIVERGENCE-01).
- **Cizí příkaz nebo pozice na followerovi** (není z kopírky v této epizodě) → incident + DISARM;
  follower se nedotkne.
- **Leader flat, follower v kopii** (epizoda otevřená, leader potvrzeně 0 na symbolu): po lhůtě 1,5 s
  (followerovy vlastní nohy se obvykle vyplní samy na stejné ceně) se follower **zavře na tomto symbolu**
  (`flatten` jeho `LocalExec` = zruší příkazy na kontraktu + zavře pozici). Cíl je prokázaná kopie:
  účet byl při ARM flat a vše na symbolu za epizody vzniklo z kopírky (INV-DEFAULT-02, INV-BRAKE-01).
  Neběží pod kill switch.
- **Leader flat, follower má jen čekající kopii vstupu** → zrušit ji (`cancel`), aby se nevyplnila později.
- **Follower flat, leader v pozici** (followerův SL se vyplnil o tick dřív, vstup se nevyplnil) →
  follower se pro epizodu vyřadí (`sidelined`), žádné dorovnání; zobrazí se „mimo obchod“.
- **Follower má víc, než mu kopírka poslala** (|pozice| > součet jeho vyplněných kopií, nebo opačná
  strana) → incident + DISARM.
- **Pozice bez ochrany na followerovi, když ji leader má** → řeší `LocalExec` followera (jeho vlastní
  hlídání ochrany); kopírka jeho incident převezme jako důvod DISARM.
- Epizoda končí, když jsou leader i všichni followeři na symbolu flat bez pracujících kopií.

## 7. Brzdy (vždy dosažitelné, mimo frontu příkazů — INV-BRAKE-03, INV-UI-02)

- **DISARM**: zastaví nové vstupy; otevřenou kopii dál spravuje (5, 6). Nikdy nezavírá účty sám.
- **Kill**: jednosměrný do restartu služby; žádný zápis kopírky; ruční Zavřít jde dál.
- **Zamknout den**: do konce session; zapne se až po flat (INV-BRAKE-04); ručně se neodemyká.
- **Konec ARM v 17:00 Chicago**: DISARM; otevřené kopie followerů na symbolu se zavřou (cílený
  `flatten`, jen účty s epizodou), leader se nezavírá (INV-BRAKE-05, politika `followers`).
- Denní pravidla skupiny (volitelná): max. ztráta dne leadera v USD z uzavřených obchodů služby,
  max. počet obchodů / ztrátových obchodů → po flat zámek dne (INV-RISK-02); cooldown po ztrátě
  blokuje ARM (INV-RISK-03).

## 8. Způsobilost a risk

- `active` = účet je v přihlášení, adaptér ho vidí, RMS ho nehlásí jako zablokovaný; neznámé =
  `unverifiable` (INV-ELIG-01); externí zpřísnění jen zpřísňuje (INV-ELIG-02).
- Množství followera: `floor(q × násobek)`, nikdy nahoru; strop `maxContracts` (výchozí žádný);
  RMS limity followera hlídá jeho `LocalExec` (odmítnutí před odesláním = vynechá obchod).

## 9. Restart a výpadek

- Restart: DISARMED; ledger `planned/sent` → `unknown` → incident; otevřená epizoda z disku se
  **nepřebírá** k automatické správě — ukáže se jako incident „kopie otevřené při startu“, ARM blokován,
  dokud není skupina flat a incident potvrzený (INV-DEFAULT-01/03).
- Výpadek spojení: DISARM (důvod `transport`), hlídač pracuje až po obnově a novém snímku; ARM jen ručně
  po nové kontrole (INV-RECON-01). Žádné automatické pokračování v1.

## 10. Příkazy služby (WebSocket, stejné ověření zařízení jako dnes)

`copier-status`, `copier-arm {groupId}`, `copier-disarm`, `copier-kill`, `copier-lock-day`,
`copier-ack {incidentId}` (jen Mac), `copier-config {groups}` (jen DISARMED a skupina flat),
`copier-follower {groupId, account, enabled}` (jen flat a bez příkazů, INV-PART-01).
Brzdy (`disarm`, `kill`, `lock-day`) nejdou přes limit příkazů ani nečekají za běžícím příkazem.
Stav se posílá jako `copier` zpráva vedle `state` s `seq` (INV-FRESH-02); UI bez čerstvého stavu
(15 s) nepovolí ARM ani změnu konfigurace, brzdy ano (INV-FRESH-03, INV-UI-02).

## 11. Dotčené invarianty

INV-DEFAULT-01, -02, -03 · INV-ARM-01, -03 (příprava ON -02 se nestaví) · INV-BRAKE-01 až -05 ·
INV-RECON-01 (04 vědomě vypnuto) · INV-OUTBOX-01, -02, -03 (ochrana followera jako pár přes jeho
`LocalExec`) · INV-DIVERGENCE-01 · INV-FRESH-01 (generace kopírky před každým zápisem followera),
-02, -03 · INV-ELIG-01, -02 · INV-PART-01, -02 · INV-GROUP-01 · INV-RISK-01 až -04 · INV-MODE-01 ·
INV-WORKER-01 (jediný proces přes `.flock`) · INV-UI-01 až -03. Tradovate (INV-TRAD-*), relay
(INV-RELAY-*) a lease (INV-WORKER-02) se netýkají — nahrazuje je přímé spojení appka ↔ služba.

## 12. Ověření

- Jednotkové testy jádra nad falešným adaptérem (`tests/_fakeRithmicServer.ts` / mock BrokerPort):
  každé pravidlo výše včetně selhání, neznámého výsledku, restartu, opačného pořadí událostí.
- Simulace služby (`--simulate`) se třemi účty: vstup, posun, přikoupení, částečné zavření, zavření,
  SL followera dřív než leadera, cizí příkaz.
- Proti brokerovi: **Rithmic Test** (víc účtů) spouští Filip; skutečný účet až po jeho „nasaď“.

---

## 13. Oponentura 29. 11. (copier-design-critic: BLOKUJE) a co se změnilo — verze 2

| Nález | Oprava (v kódu) |
|---|---|
| **N1** stejná značka na dvou účtech jednoho adaptéru | Follower má vlastní `clientId` → vlastní značky (`followerClientId`: otisk účtu + ID). Adaptér navíc odmítne značku, která letí/pracuje na JINÉM účtu (`otherAccountTag`, zavírání `flattenByTag` jiného účtu). Párování leader → follower jde přes **čísla příkazů** z výsledků rozeslání (`links`), ne přes značky. |
| **N2** incident adaptéru bez účtu | `RithmicIncident.accountId` u incidentů ochrany vstupu a zavírání; služba ho předá jen instanci toho účtu, incident bez účtu všem. |
| **N3** sdílená značka výměny ochrany | Soubor značky zvlášť pro každého followera (účet grafu si nechal původní). |
| **N4** příkazy appky bez fronty | Jedna fronta skupiny pro vše kromě brzd; brzdy (`flatten`, `cancel`) jdou hned a zvednou generaci. |
| **N5** generace jen před `execute` | `LocalExecConfig.writeGate`: follower se ptá kopírky TĚSNĚ před každým zápisem nového vstupu (i uvnitř výměny vstupu); povolení platí jen pro generaci rozeslání. |
| **N6** hlídač závodí | „Leader venku“ = potvrzená nula z vyplnění i pozice, nic nepracuje, nic neletí, nic se nerozesílá, a to celou lhůtu 1,5 s. Žádné rušení kopií jen proto, že leader je flat (leader s čekajícím vstupem není venku). Vyřazení followera jen po ustálení 3 s a bez zápisu na cestě. Pozdní vyplnění po zavření = incident (6 s). Čekající kopie při posunu SL leadera = výměna čekajícího vstupu followera s novým SL. |
| **N7** zavření účtu s cizí aktivitou | Účet s cizím příkazem/pozicí v epizodě dostane značku `foreign`: nikdy se sám nezavře, jen incident. Nohy ochrany (role + vstup) a vlastní značky `ui*` nejsou cizí. |
| **N8** restart zahodí hlídání | Epizoda (vazby, kusy, cizí) je trvalá. Po restartu se nerozesílá, ale hlídač dál ruší/zavírá kopie po výstupu leadera (jen bez cizí aktivity). |
| **N9** nepoměrná pozice | Ustálená pozice followera nad `floor(|leader| × násobek)` nebo nad odeslanou kopií nebo proti leaderovi = incident (3 s). Menší pozice (follower vynechal) je jen zobrazení. |
| **N10** `reduce` s násobkem ≠ 1 | Odmítne se už u leadera (nic neodejde). |
| **N11** odmítnutí u followera | Follower bez zobrazené pozice leadera; odmítnutí před odesláním = follower obchod vynechá (zobrazí se), leader jede. |
| **N12** RMS a rozpočet | Followeři limity RMS nečtou (žádné dotazy navíc); limit hlídá broker (odmítnutí = vynechání). Zapnutí stojí jen na knize adaptéru (stream), bez čtení. |
| **N13** denní ztráta ze zobrazení | Automatická denní pravidla ve v1 NEJSOU — jen ruční zámek dne a konec dne. |
| **N14** čekající kopie při vypnutí | Každé vypnutí a kill zruší čekající kopie vstupů followerů (podle vazby). Ve správě se výměna vstupu leadera mění na zrušení kopie. |
| **N15** změna příkazu leadera mimo appku | Změna ceny pracujícího příkazu leadera mimo rozeslání = incident. |
| **N16** zavírání a pozdní ARM | `copier-flatten` (skupina / účet) i pod kill; `arm()` je synchronní (žádné čekání → nemůže doběhnout po brzdě). |
| **N17** potvrzení bez flat | Potvrzení incidentu kopii nemaže; zmizí až při flat všech účtů. |
| **N18** jediný proces, fsync | Zámek služby (`service-*.lock`, `wx`) + zápis stavu s fsync souboru i složky. |
| **N19** zmizelý účet | Follower, kterého přihlášení nevidí, jde vypnout i se stopou kopírky (auditovaně). |
| **N20** řazení stavu | Stav nese `startedAt` + `seq`; appka starší zahodí. |
| **N21** konec dne | Zapnutí vyprší 5 min před denní pauzou CME (16:00 Chicago, DST): vypne a zavře kopie followerů, leadera ne. |

Ověřeno: jednotkové testy jádra (`tests/rithmicCopier.test.ts`), integrace nad skutečným `LocalExec` a adaptérem
proti falešnému Rithmicu se dvěma účty (`tests/rithmicCopierIntegration.test.ts`), simulace v prohlížeči
(`RITHMIC_SIM_COPIER=1`, PC i telefon: zapnutí, vstup, posun SL, zavření, vypnutí). Proti brokerovi NEOVĚŘENO.

## 14. Jak to spustit (spouští jen Filip)

**Rithmic Test (nejdřív tady, bez peněz):** služba s followery na stejném testovacím přihlášení:

```bash
npx tsx scripts/rithmic/devTradeServer.ts --system "Rithmic Test" --user "<uživatel>" --contract MNQ --followers "<ÚČET2>,<ÚČET3>"
```

Kopírka startuje VYPNUTÁ. V appce záložka Kopírka → nová skupina (leader = účet grafu, followeři s násobkem) →
zapnout. Výpis služby hlásí `[kopírka] …` (zapnutí, rozeslání, incidenty).

**Lucid (skutečné účty):** do `scripts/rithmic/results/lucid.env` přidat `LUCID_FOLLOWERS="ÚČET2,ÚČET3"`, pak
`scripts/rithmic/lucid.sh` — souhlas se vydá pro všechny účty (věta `OBCHODOVAT <leader> <follower…>`), služba
po přihlášení chce stejnou větu. Bez `LUCID_FOLLOWERS` vše jako dřív (jeden účet).

Pozor: přihlášení s víc účty **bez** souhlasu verze 3 obchodní ani režim jen pro zavírání nespustí (pravidlo
„jeden účet“ z 17. 11. platí dál) — jakmile Lucid přidá účty pod tentýž login, je potřeba `LUCID_FOLLOWERS`.
Režim `zavirani` s víc účty zatím nejde (otevřená otázka; zavřít lze v R|Trader).

## 15. Druhé kolo oponentury (critic: OPRAVIT PŘED COMMITEM, Codex: BLOKUJE) — co se změnilo

- **Zavření s nejistým výsledkem** (`indeterminate`) = neznámý zápis, `rejected` = odmítnutí; zavření přes rozeslání
  nastaví „zavírá se“ → hlídač nepošle druhé; účet s neznámým zápisem se sám nezavírá.
- **Fronta incidentů**: každý problém má vlastní incident; neznámý zápis je navázaný na svůj incident; potvrzení
  vyřeší jen ten incident a jeho zápisy (stav `resolved`), další čekají.
- **Důkaz původu před samočinným zavřením**: follower se po výstupu leadera zavře, jen když každé vyplnění otevřeného
  obchodu ve směru pozice pochází z příkazu, který založila kopírka (vstupy z rozeslání + nohy spárovaných vstupů),
  účet nemá cizí aktivitu ani neznámý zápis a nejde o kopii z doby před restartem. Jinak jen incident. Totéž konec dne.
- **Okno zavíracího Marketu**: jen PROTI pozici, ne větší než ona, na stejném kontraktu, dokud účet není flat, 15 s.
- **Zapnutí vázané na epochu cesty** každého účtu (výpadek + obnova = vypnout); synchronní kontroly (spojení, souhlas,
  režim služby, konec dne) běží při každém příkazu a tiku a nikdy se nepřeskočí; zápisy hlídače se nečekají.
- **Kopie doletělá po brzdě** (pozdní ACK) a **čekající kopie při vypnutí**: trvalý požadavek na zrušení, provede se,
  jakmile kniha followera příkaz ukáže (do 60 s).
- **Generace zachycená při PŘIJETÍ příkazu**; leader provede příkaz hned (ochrana nečeká na followery), místo ve frontě
  rozeslání se zabere už při přijetí (pořadí followerů = pořadí příkazů); zapnutí neprojde, dokud se rozesílá.
- **Výměna čekající kopie**: jedinečné `clientId`; odmítnutá výměna = zrušení kopie. Ve správě se čekající vstup
  followera neposouvá (zruší se).
- **Překlad**: mimo obchod blokuje jen nové riziko (správa dál); odebrání při větší pozici followera = rozpor (žádné
  dorovnání); strop followera počítá i čekající vstupy; nový obchod z flat čeká na uzavření staré kopie.
- **Zavření skupiny/účtu** nese `groupId` až do služby a ověří členství; přeskočí jen prokazatelně flat účet.
- **Zapnutí** ověří, že stará kopie (i vypnutého/neviditelného účtu) je flat a že dva porty nemíří na stejný účet.
- **Služba**: trvalý registr čísel účtů (`account-registry-<systém>.json`), na Rithmic Test s followery povinné
  `--account`, údržbový restart jen při `restartProblem() === null` a flat všech účtů, příkazy kopírky se počítají
  mezi běžící; adaptér kontroluje značku jiného účtu PŘED uložením záměru (nesmaže cizí záměr).
- **Hlídač změn leadera**: očekávaná cena z příkazu (kniha smí 5 s ukazovat starou); noha, kterou adaptér vede jako
  vlastní, není cizí.

## 16. Třetí kolo (critic: OPRAVIT PŘED COMMITEM — R1, R2; Codex kolo 2: BLOKUJE) — co se změnilo

- **Rušení kopie jen jednou** (`cancelTried`): neznámý výsledek / odmítnutí = incident a konec; úspěšné zrušení se drží,
  dokud kopie z knihy nezmizí; nikdy neviděná kopie po 60 s = incident. (Test odhalil i smyčku incident → vypnutí →
  nové zrušení — opraveno.)
- **Důkaz původu** jen z ÚPLNÉHO záznamu (`LocalExecState.marks[].whole`, nově vystavené): každé vyplnění z příkazu
  kopírky (vstupy, nohy, nohy podle adaptéru), vstupy ve směru pozice, vstupy − výstupy = pozice. Platí i pro Zavřít
  z grafu (follower bez důkazu se nezavře, jen incident; „Zavřít skupinu / účet“ zůstává ruční pojistka bez podmínky).
  Integrační test proti skutečnému `LocalExec` a adaptéru to uzamyká.
- **Neviděné kopie** (ACK bez zprávy v knize): počítají se do stropu followera, zavření z grafu followera zavře i tak,
  stará kopie s nimi není „vypořádaná“ (zapnutí, nový obchod, konec epizody čekají); po 10 s neviděné = incident.
- **Správa staré kopie** (SL/TP, posun, odebrání) se followerům nepošle, když se mezi přijetím a rozesláním zavíral
  kontrakt nebo se změnila epizoda.
- **Výměna vstupu leadera**, která starý vstup zrušila a nový neodeslala → kopie followerů se zruší.
- **Konec dne** drží požadavek na zavření kopií až do konce epizody (i kopie vyplněná o okamžik později).
- **Incidenty**: každý nejistý zápis má vlastní incident; zavření leadera `indeterminate`/`rejected` = incident;
  restart služby i s nepotvrzeným incidentem nejde; přetečení fronty se loguje.
- **Konfigurace s revizí** (`configRevision`): změna ze zastaralé kopie v appce se odmítne; starší stav v appce
  neprodlouží čerstvost.
- **Služba**: seznam účtů z AKTUÁLNÍHO přihlášení; pevně daný účet grafu, který přihlášení nevidí = neznámý (nikdy
  jiný účet pod jeho jménem); registr čísel pro systém + uživatele; přechod ze staré verze s víc účty a existujícím
  záznamem ochrany = služba se nespustí (ověřit ručně); neplatný účet v „zavřít účet“ se odmítne.
- **Adaptér**: úklid záměru ochrany jen pro daný účet; značka záměru jiného (i neviditelného) účtu se odmítne.
- **UI**: první skupina jde založit z prázdného stavu; potvrzení incidentu kopírky i followera (jen na Macu);
  riziko konzervativně (nejvzdálenější SL, nekrytý zbytek = bez SL).
- **Vědomě**: nový obchod leadera z flat počká, dokud stará kopie není vypořádaná (zaseknutý follower → vypnout ho
  ve skupině nebo zavřít ručně). Fronta followerů zdržuje odpověď appce na výsledek rozeslání (leader už proběhl).

## 17. Čtvrté kolo (critic: OK S VÝHRADAMI)

- **S1 — k potvrzení Filipem:** Zavřít z grafu (výslovná brzda) zavře i followery skupiny na kontraktu, kromě účtů
  s cizí aktivitou (ty jen incident). Důkaz původu platí jen pro SAMOČINNÉ zavírání (hlídač po výstupu leadera,
  konec dne). Varianta „Zavřít z grafu zavře jen leadera“ by v nejrizikovějším okamžiku (po výpadku spojení)
  nechala followery otevřené.
- S2: přijaté zrušení kopie, která po 10 s dál pracuje = incident (znovu se neposílá).
- S3: zrušení TP/SL leadera už nezneplatní rozesílání nového vstupu (jen zrušení vstupu a zavření).
- S4: neviditelný účet grafu nečte limity RMS (žádný dotaz z rozpočtu).
- S5 (správa po nepovedeném zavření) ponecháno — doprovází ji vždy incident.

## 18. Codex kolo 3 (BLOKUJE) — co se změnilo

- Zavřít z grafu: zavře followery s kopií v epizodě i bez úplného záznamu; NEzavře účet bez kopie ani účet s doloženým
  cizím vyplněním (incident). Vědomé zavření celého účtu = „Zavřít skupinu / účet“ (nese potvrzené složení skupiny,
  jiné složení = nic se nezavře).
- Ruční zavření účtu nepřeskočí účet s kopií na cestě nebo neviděnou kopií.
- Rušení kopií sdílené mezi grafem, výměnou, vypnutím a hlídačem (`cancelTried`); zrušení vstupu leadera, jehož kopie
  ještě není v knize, se zapíše a provede později; rušení běží i bez dostupného leadera; nedohledaná kopie = incident,
  sledování zůstává do potvrzení.
- Výměna vstupu rezervuje kusy pod stropem followera až do zprávy v knize.
- Neviděná kopie zůstává stopou epizody do potvrzení incidentu (epizoda nekončí časem).
- Konec dne se vyhodnotí PŘED kontrolou spojení (výpadek v tu chvíli povinnost nezruší).
- Každý nejistý zápis má vlastní incident i v jednom rozeslání; potvrzení incidentu followera nese text incidentu,
  který obsluha viděla.
- Zavření kontraktu se eviduje po účtech (zavření F1 nezastaví správu F2).
- Registr čísel účtů pro systém (stejně jako záznam ochrany); při přechodu ze staré verze se čísla zapíšou na disk až
  po ověření jediného účtu.
- UI: krytí SL ze zbývajícího množství noh; stav se stejným `seq` jen s novějším časem služby.

## 19. Závěrečná kontrola (critic: OK S VÝHRADAMI) — opraveno

- T1: rezervace kusů u výměny vstupu bere původní příkaz PŘED odesláním.
- T2: zrušení z rozeslání (i posun ve správě převedený na zrušení) se sleduje jako ostatní — kopie, která po 10 s
  dál pracuje = incident; odmítnuté zrušení = incident.
- T3: zavření followera, které prokazatelně neodešlo (`refused`), smí jít znovu (konec dne po výpadku); nejisté ne.
- T4: Zavřít z grafu blokuje jen doložené cizí VSTUPNÍ vyplnění bez ohledu na úplnost záznamu.
- S1 čeká na rozhodnutí Filipa.

## 20. Codex kolo 4 (BLOKUJE) — opraveno

- Samočinné zavření odmítnuté BROKEREM se neopakuje; prokazatelně neodeslané nejdřív za 30 s (žádná smyčka).
- Zapnutí i zavření celé skupiny nesou revizi / potvrzený seznam členů (zastaralý stav = nic se nestane).
- Vypnutí ruší jen pracující vstupy z knihy a neviděné kopie (vyplněný vstup ne → žádný falešný incident).
- Rezervace kusů trvá, dokud zpráva o pozici nedohoní vyplnění.
- Zrušení vstupu leadera se pamatuje v epizodě — kopie, jejíž vazba vznikne až později, se zruší.
- Konec dne je uložený v epizodě (`closeBy`) a přežije vypnutí i výpadek těsně před ním.
- Potvrzení „neviděné kopie“ vyřeší jen svůj účet a příkaz; po restartu má každý přerušený zápis vlastní incident.
- Duplicitní zrušení téže kopie se neposílá; ručně zavřený follower dostane zrušení všech svých kopií a nové riziko
  v epizodě už ne.
- Zavřít z grafu blokuje i cizí vyplnění, které pozici obrací (strana pozice), ne jen cizí vstup.
- UI: krytí SL jen nohami na zavírací straně; stav se stejným `seq` jen se striktně novějším časem služby.
- Vědomě ponecháno: přechod registru s jediným účtem bere staré číslo za tentýž účet; `LocalExec.ack` uvolňuje
  rezervace účtu najednou (existující chování služby).

## 21. Rozhodnutí Filipa (29. 11. 2026)

- **S1: ANO** — Zavřít z grafu zavře i followery s kopií bez úplného záznamu vyplnění (účty s doloženou cizí
  aktivitou nikdy). Tak je to postavené.
- **Nasazení: zatím ne** — nejdřív první běh na Rithmic Test (s otevřeným trhem), pak nasadit.
- **Fáze B (víc přihlášení, Tradeify): až po ověření fáze A** (+ písemné OK propky ke kopírování mezi firmami).

## 22. Integrace do stále připravené služby (fáze 2, launchd) — 1. 12. 2026

**Proč teď:** Filip koupil druhý Lucid účet `LFE050-…-TEST012` pod STEJNÝM přihlášením (`LT-8LMN…`). Nasazená služba
(fáze 2, 8013d32b) při příštím přihlášení (i obnově spojení) uvidí 2 účty a `accountWriteProblem` zablokuje VŠECHNY
zápisy z appky, i zavření. Fáze A kopírky (víc účtů jednoho přihlášení) je přesně tenhle případ. Codex už není
k dispozici (Filip nemá předplatné) — oponentura jen `copier-design-critic`.

**Dotčené invarianty:** INV-DEFAULT-01/02 (DISARMED start, neznámo = stop), INV-ARM-01/03, INV-BRAKE-01/02 (nouzové
zastavení = brzda i kopírky), INV-RECON-01, INV-OUTBOX-01, INV-ELIG-01 (identita účtů), INV-PART-01, INV-UI-01..03.

**Návrh:**
1. **Konfigurace v1 + volitelné `followers: string[]`** (≤ 20, různé, ≠ `account`, platné texty). Chybí = bez kopírky
   (stav dnes). Zapisuje jen instalátor (`--followers "A,B"`, `none` = vyprázdnit, bez volby = převzít předchozí); změna
   followerů = `riskChanged` (potvrzení člověkem). Neplatné pole = celá konfigurace neplatná (nové vstupy stojí).
2. **Identita účtů nezávisle na platnosti konfigurace** (stejný princip jako `installedAccountOf`): followeři z pole
   konfigurace a z `LUCID_FOLLOWERS` v lucid.env; jsou-li oba zdroje a liší se (jako množiny) = problém identity →
   žádný zápis na žádný účet. Jen jeden zdroj = platí ten.
3. **Zápis po účtech místo „přesně jeden účet relace“:** `accountWriteProblem(installed, session, target)` — zápis na
   účet X jen když identita platí, X ∈ {leader} ∪ followeři a X je v relaci (podle jména) právě jednou. Účet relace,
   který v instalaci není (nově koupený), zápisy NEBLOKUJE — každá instance `LocalExec` je pevně vázaná jménem
   (`accountName`, `own()`), takže nejistota „který účet je první“, kvůli níž pravidlo vzniklo, zmizela. Na takový účet
   se nikdy nic nezapíše; status ho ukáže. `tradingProblem` stejně: leader musí být v relaci, další účty nevadí.
   **Pozor (k posouzení):** tohle je uvolnění dnešního pravidla i pro službu bez followerů — záměrně, jinak koupě účtu
   zastaví i zavírání.
4. **Stálá služba:** účet grafu (leader) = nainstalovaný účet; followeři = nainstalovaní followeři (jen při platné
   identitě). Každý follower `LocalExec` má stejné `liveTrading` (zastavení ∪ konfigurace ∪ kód ∪ identita), vlastní
   `accountProblem` pro svůj účet, `cancelPendingOnStop`, `writeGate` → kopírka. Kopírka `consentProblem(account)` =
   týž snímek pro daný účet; `tradingProblem()` = zastavení / restart / close-only.
5. **Nouzové zastavení vypne i kopírku** (`copier.disarm`) — po „Povolit obchod“ se kopírování samo neobnoví (ARM jen
   ručně, INV-ARM-03). Zastavení dál ruší čekající vstupy na každém účtu (`cancelPendingOnStop` je per instance).
6. **Restart / předání / konec běhu:** `canRestart` všech instancí + `copier.restartProblem()`; posouzení expozice při
   konci běhu přes všechny instance (pozice už dnes přes všechny účty relace).
7. Kopírka startuje VYPNUTÁ (beze změny); skupiny a násobky zůstávají v appce (durable soubor kopírky).

## 23. Oponentura návrhu §22 (critic 1. 12.: OPRAVIT PŘED COMMITEM) — co se změnilo

1. **Vázání jménem povinné (P1):** na skutečném účtu se instance NIKDY nevrací na „první účet přihlášení“. Neověřená
   identita = zástupné jméno (`UNVERIFIED_ACCOUNT`), které žádný účet nemá → `own()` = žádný účet, `canRestart` ne,
   předání ne, konec běhu = riziko. Limity RMS, P&L, `hello.account` a výpis jdou přes `chartId()` (účet grafu).
2. **Restart s followery (P1):** incident z minulého běhu (`holdBlock`) dostávají i followeři; potvrzení na Macu ho
   smaže všem. Čekající kopie po pádu ruší instance followera sama (`cancelPendingOnStop: 'previous-run'`).
3. **Zastavení × kopírka (P1):** (a) kopírka při zapnutí zachytí generaci zastavení; jakákoli změna (i zapnutí a hned
   vypnutí) ji vypne a `writeProblem` kopii nepustí; chyba čtení = fail-closed. Zastavení je i v `tradingProblem`
   kopírky (nejde zapnout). (b) Obsluha zastavení volá `checkConsent` u všech instancí a hned `copier.evaluate()`.
   (c) **Jediný vlastník rušení:** zastavení/vypnutí → ruší kopie jen kopírka; po pádu → jen instance followera
   (kopírka obnovenou epizodu neruší). Částečně vyplněná kopie se samočinně neruší — incident (stejné pravidlo jako C12).
4. **Followeři (P2):** stálá služba bere followery JEN z konfigurace (instalátor je píše z `LUCID_FOLLOWERS`);
   lucid.env je smí jen potvrdit. Rozpor/neplatný seznam = žádní followeři a kopírka neběží (`followersProblem`), leader
   dál zavírá a spravuje SL/TP. Režim se souhlasem (lucid.sh) bere followery z lucid.env.
5. **Konec běhu a předání (P2):** posuzuje se leader + followeři (`canRestart` všech) + `copier.exposureProblem()`
   (rozpracovaná kopie, zápis na cestě, nejistý zápis); pozice jen na obsluhovaných účtech — ruční pozice na
   nainstalovaném-neobsluhovaném účtu restart neblokuje. Předání navíc chce `copier.restartProblem()` (i vypnutou kopírku).
6. **Přechod tabulky čísel účtů (P2):** `preferAccount` — nainstalovaný účet dostává číslo jako první, takže starý
   záznam ochrany (čísla jen v paměti, jediný účet = 9000000000001) zůstane u něj i s dalším účtem v relaci; přechod se
   uzná jen když první číslo patří nainstalovanému účtu (`provenOwner`), jinak služba jako dřív nespustí. Test v
   integraci. **Přechod z nasazené verze dělat při flat leaderovi** (nasazená verze po obnově spojení se dvěma účty
   posuzuje předání podle prvního účtu).
7. **Instalátor (P2):** změna followerů (i první zapnutí) jen při klidné kopírce — bez rozpracované kopie, nejistého
   zápisu a nepotvrzeného incidentu (`copierInstallProblem`); změna followerů = změna rizika (potvrzení).
8. **Drobnosti (P3):** `lucid.sh zavirani` se dvěma účty startuje (stačí identita nainstalovaného účtu). Zůstává:
   incident adaptéru bez čísla účtu z cizího účtu jde všem instancím (jen dostupnost); epocha spojení při údržbě se
   porovnává jen u leadera. Služba pod launchd se kvůli kopírce nikdy neukončí (chybějící účet grafu = kopírka neběží).

## 24. Druhé kolo na hotový diff (critic: OPRAVIT PŘED COMMITEM — 3 nové nálezy) — opraveno

Opravy §23 body 1–7 critic potvrdil. Nové:
1. **Potvrzení incidentu z minula na Macu uvolní i followery** (`LocalExec.releaseHold()` — zmizí zobrazená karta téže
   trvalé blokace, ukáže se další čekající; jinou blokaci nemění).
2. **Kopírka nikdy neshodí službu:** konstrukce kopírky (načtení souboru, obnova epizody) je v `try`; při chybě kopírka
   neběží (followeři bez nového rizika, leader zavírá a spravuje SL/TP), log říká, který soubor opravit.
3. **Trvalý stav kopírky, když kopírka neběží:** `copierFileProblem()` (stejná funkce jako instalátor,
   `copierInstallProblem`) jde do posouzení konce běhu i předání. Obnovená kopie bez incidentu z minula: čekající kopie
   ruší kopírka (`ownRestoredCancels`) — rušení má vždy právě jednoho vlastníka.
4. **Vědomě ponechané (P3):** režim se souhlasem (`lucid.sh obchod`) se souhlasem v1/v2 a dvěma účty nestartuje (jde
   stálá služba nebo souhlas v3); v režimu se souhlasem rozpor `LUCID_FOLLOWERS` × souhlas v3 vede jen na vynechání
   a incidenty (žádné riziko); kopírka, která nevznikla při startu (účet grafu chyběl), nevznikne ani po obnově
   spojení — restart služby.

## 25. Třetí kolo (critic: OK S VÝHRADAMI) — výhrady A–D opraveny

- **A:** uložený seznam rušení (`cancelWanted`) obnovené kopie kopírka neposílá, když ruší instance followera (jediný
  vlastník i pro seznam z minulého běhu). Test.
- **B:** vlastník rušení po pádu podle režimu: instance followera jen ve stálé službě s incidentem z minula, jinak
  kopírka (`ownRestoredCancels`) — i v režimu se souhlasem.
- **C:** potvrzení incidentu na Macu nejdřív spustí u followerů pokus o zrušení (`checkConsent`), pak uvolní blokaci.
- **D:** konec běhu bez běžící kopírky počítá jen riziko účtů (rozpracovaná kopie, nejistý zápis, nečitelný soubor),
  ne samotný nepotvrzený incident; předání a instalátor dál chtějí i potvrzené incidenty.
- Zůstává netestované chování zapojení ve službě (poškozený soubor kopírky → služba běží, konec = riziko) — jen
  kontroly textu zdrojáku; ověří se při prvním běhu.

## 26. Každý účet přihlášení samostatně + automaticky nové účty (návrh, 1. 12. 2026)

**Proč:** Filip chce v liště LIVE vybírat mezi všemi účty přihlášení (a skupinami kopírky) a na každém obchodovat
samostatně; nově koupený účet pod stejným přihlášením se má objevit sám, bez `lucid.env` a instalátoru. Dnes služba
obchoduje jen účet grafu (`chartAccountName`), followeři jen přes kopírku (`writeGate` = povolení z rozeslání).

**Dotčené invarianty:** INV-ELIG-01/02 (způsobilost = účet v relaci přihlášení, ne seznam z instalace),
INV-DEFAULT-01/02 (DISARMED start, neznámo = stop), INV-ARM-01/03 (leader skupiny = libovolný obchodovatelný účet;
brány ARM i pro ruční zápis na členy), INV-BRAKE-01/02 (zastavení ruší čekající vstupy na KAŽDÉM účtu, jeden vlastník
rušení), INV-RECON-01 (načtení účtů = nové přihlášení → kopírka vypnutá), INV-OUTBOX-01 (beze změny, zápisy per
instance), INV-PART-01/03 (ruční obchod na followerovi zapnuté skupiny ne), INV-RISK-01 (strop a SL z instalace pro
všechny účty), INV-UI-01..03 (výběr účtu je zobrazení; příkaz nese účet výslovně a ověřuje ho služba).

**Návrh:**
1. **Konfigurace:** nové pole `allAccounts: true` (instalátor `LUCID_ACCOUNTS=all` v lucid.env → `--accounts all`;
   změna = změna rizika s potvrzením). S `allAccounts` je `followers` prázdné (oba najednou = neplatná konfigurace).
   `account` zůstává = výchozí účet (graf po startu, `hello.account`, staré klienty a iPhone bez nového bundlu).
   Bez pole = dnešní chování beze změny. Jen stálá služba (ALWAYS); režim se souhlasem (lucid.sh) se nemění.
2. **Způsobilost (INV-ELIG-01):** s `allAccounts` smí zápis na účet X jen když identita výchozího účtu platí (je
   v relaci právě jednou) a X je v relaci právě jednou (podle jména z brokera). `tradingProblem`/`accountWriteProblem`
   dostanou množinu povolených účtů = relace (jinak instalace jako dnes). Strop (`maxQuantity`), povinný SL, funkce,
   nouzové zastavení, kód a halt platí pro všechny účty stejně.
3. **Instance:** jedna `LocalExec` na každý účet relace, vytvořená při prvním výskytu (start i obnova spojení s novým
   účtem — `ensureExecs()` po připojení a v 10 s kontrole). Nová instance dostane totéž co ostatní: `attach`,
   `holdBlock` při nepotvrzeném incidentu z minula, `enableAutomation`, `checkConsent`. Instance se nikdy neruší
   (zmizelý účet = `accountProblem` „není v relaci“ → žádný zápis, zobrazí se). `servedIds` = všechny instance →
   konec běhu, předání a restart posuzují všechny účty.
4. **Směrování příkazů:** příkaz z appky nese `account` (jméno). Chybí = výchozí účet (starý klient). Služba:
   neznámý/nepovolený účet = odmítnutí; účet je leader ZAPNUTÉ skupiny → `copier.executeLeader(account, …)`
   (rozeslání); účet je follower zapnuté skupiny nebo má otevřenou/rozpracovanou kopii (epizoda, ledger sent/unknown,
   čekající rušení kopírky) → odmítnutí „účet řídí kopírka“; jinak `exec(account).execute(command, {stillAllowed,
   solo: true})`. `lookup` a `ack` (vč. `blockedId`) proti instanci daného účtu.
5. **writeGate:** zápis followera bez povolení kopírky dnes stojí. Nově: `writeGate(context)` — kopie (z kopírky) dál
   `copier.writeProblem(account)`; samostatný příkaz (`solo: true`, jen ze serveru, appka ho nastavit nemůže)
   `copier.soloProblem(account)` = kill, follower zapnuté skupiny, epizoda/ledger/rušení na účtu, ARM probíhá.
6. **ARM (INV-ARM-01):** leader skupiny = jakýkoli obchodovatelný účet (port existuje a je dostupný), ne `chartAccount`.
   Navíc brána: žádný člen skupiny nemá rozběhnutý samostatný příkaz (`busy(account)` ze serveru). Ostatní brány
   (flat, bez příkazů, bez incidentu) beze změny.
7. **Zastavení — jeden vlastník rušení (INV-BRAKE-01):** `cancelPendingOnStop` se rozhoduje za běhu podle účtu:
   kopírka vlastní čekající vstupy účtu, který je follower zapnuté skupiny nebo má epizodu/ledger/rušení kopírky
   (pak instance jen 'previous-run'); jinak instance ruší své čekající vstupy sama (`true`). Leader zapnuté skupiny =
   instance (jako dnes).
8. **Zobrazení (INV-UI-*):** spojení si volí účet pohledu (`{view: account}`; výchozí = výchozí účet). Služba posílá
   `state` (s polem `account`), `beat.pnl`, `limits`, `tradingBlocked`/`closeBlocked` pro účet pohledu; `hello` a nová
   zpráva `accounts` nesou seznam `[{name, tradable, problem, closedPnl, role}]`. Appka: lišta účtu nabízí účty
   i skupiny (skupina = pohled na jejího leadera); stav, lístek, deník nejistých položek a P&L jsou podle účtu; příkaz
   nese účet, ze kterého appka zobrazuje stav. Výběr nic neautorizuje — služba ověří účet znovu při příkazu.
9. **Limity RMS (rozpočet!):** výchozí účet jako dnes (signály i 6 h). Ostatní účty: čtení jen pro účet, na který se
   někdo dívá (pohled), nejvýš jednou za 6 h na účet a ne na signál změny účtu; bez načtených limitů platí strop
   z instalace a RMS brokera (číselný strop instalace je i tak v `LocalExec`).
10. **Nové účty automaticky:** seznam účtů čte Rithmic jen při přihlášení. Nový účet se objeví po další obnově spojení
    nebo restartu služby; navíc tlačítko „Načíst účty“ (jen Mac, jen když všechny účty `canRestart`, kopírka vypnutá,
    rozpočet přihlášení dovolí, nejvýš 1× za 10 min) → řízené nové přihlášení (`dropAndReconnect`). Kopírka je po něm
    vypnutá (INV-RECON-01), instance nového účtu vznikne podle bodu 3.

**Vědomě mimo v1:** DLL/zámek propky se jen zobrazuje (odmítnutí brokera); denní zámek kopírky se týká jen skupiny.

## 27. Oponentura §26 (critic 1. 12.: OPRAVIT PŘED COMMITEM — P1 ×3, P2 ×8) — verze 2 návrhu

Platí §26 s těmito změnami:

1. **Instance dřív než první událost (P1-1, P2-11):** instance všech účtů z trvalé tabulky čísel (`entries` tohoto
   systému) vzniknou a připojí se PŘED `broker.start()`. Účet poprvé viděný při přihlášení: broker zavolá háček
   `onAccounts(names)` v `connectOnce` hned po očíslování, PŘED výchozím stavem a incidenty — instance vznikne a připojí
   se synchronně uvnitř. Nová instance zdědí nepotvrzený incident z minula (`holdBlock`) a blokující incidenty adaptéru
   bez čísla účtu, které služba od startu viděla (seznam ve službě).
2. **Směrování podle kopírky, ne podle ARM (P1-2):** účet == `copier.fanoutLeader()` (zapnutá skupina nebo rozpracovaná
   epizoda) → `executeLeader(account, …)`. Všechna použití `chartAccount` v kopírce → `group.leader` (stav, ARM, rozeslání,
   ceny leadera). ARM: leader musí mít port a být dostupný.
3. **Strop `'rms'` (P1-3):** limity RMS se čtou pro KAŽDÝ obchodovaný účet zvlášť a instance je dostane (`quantityLimits`
   per účet). Bez limitů účtu = vstup odmítnut (stejně jako dnes u výchozího).
4. **Způsobilost (P2-4):** bez kotvy výchozím účtem — brána = systém + uživatel konfigurace a cílový účet v relaci
   právě jednou; zavření, rušení a SL/TP jdou i bez výchozího účtu. Stav účtu u RMS (řádek 304 ze čtení limitů):
   výslovně jiný než `active` = žádný nový vstup ani ARM; prázdný/chybějící = jen zobrazení „neověřeno“ + zápis do logu
   (hodnotu u Lucidu jsme neměřili — blokovat prázdné by mohlo zastavit všechny účty; rozhodnutí po prvním měření).
5. **Brzdy na účtu kopírky (P2-5):** `flatten` na účtu, který kopírka řídí, jde přes `copier.flattenAccounts(skupina,
   symbol, účet)`; ostatní příkazy odmítnuty s odkazem na Kopírku (rušení kopií má jediného vlastníka).
6. **Kill a kopírka bez souboru (P2-6):** kill = žádné nové riziko na účtech, které jsou v nějaké skupině; nouzové
   zastavení = všechny účty. Kopírka neběží (`copier === null`): nečitelný soubor = nové vstupy jen na výchozím účtu;
   čitelný soubor s epizodou/nejistým zápisem = ty účty bez nových vstupů.
7. **Role instance (P2-7):** výchozí účet si drží svou značku výměny ochrany; každý jiný účet má vlastní soubor
   (dnes `markerFor(…, true)`). `writeGate(context)`: `solo` (jen směrovač služby) = `soloProblem(účet)`; `leader` (jen
   `executeLeader`) = bez kopírkové brány; jinak (kopie, chybějící kontext) = `copier.writeProblem(účet)` — u výchozího
   účtu chybějící kontext = dnešní chování (bez brány). Kopírka kontext z příkazu klienta nepřebírá.
8. **Hledání a pohled (P2-8):** `lookup` jde na instanci účtu z příkazu (appka ho nese z deníku podle účtu). Spojení,
   které poslalo `{view}`, musí posílat `account` u každého příkazu a ten musí být roven pohledu (jinak odmítnutí). Bez
   `{view}` (starý klient) = výchozí účet a jen jeho `state`.
9. **Konec běhu (P2-9):** posouzení přes všechny účty jako dnes u výchozího (pozice = riziko). Ruční pozice
   z R|Traderu = incident z minula — vědomě (služba ji při výpadku nespravuje). „Načíst účty“ chce flat všude.
10. **Rozpočet (P2-10):** signál změny účtu čte znovu jen účet, ze kterého přišel, a jen pokud se ten účet čte
    (výchozí, nebo má pohled). Ostatní účty: čtení při prvním pohledu/příkazu a pak nejdřív po 6 h, signál nejdřív po
    30 min; každé čtení jiného než výchozího účtu nechá v týdenním stropu rezervu 60 dotazů pro přihlášení a výchozí
    účet. „Načíst účty“: nejdřív seznam (302, 1 dotaz), nové přihlášení jen při změně; podmínky jako předání (flat,
    žádný příkaz, nejistý zápis, poslední zápis > 5 s, kopírka vypnutá), rezerva přihlášení, nejvýš 1× za 10 min.
11. **P3:** lišta u skupiny s vypnutou kopírkou píše „kopírka vypnutá — obchod jen na leaderovi“; mapa portů a seznam
    účtů kopírky jsou dynamické a kopírka ve stálé službě se všemi účty vzniká vždy; výchozí stav N účtů při přihlášení
    vědomě beze změny.

## 28. Druhé kolo na hotový diff (critic: OPRAVIT PŘED COMMITEM — P1 ×1, P2 ×5) — opraveno

1. **P1-1 dosavadní instalace (jeden účet grafu):** brána „leader = účet grafu“ zůstává bez `allAccounts` (volba kopírky
   `anyLeader`). `executeLeader` na účet, který není leader rozesílané skupiny, nový vstup odmítne, ale zavření, zrušení
   a správu vlastního obchodu pustí samostatně (`route: 'solo'`) — brzda nikdy neskončí odmítnutím.
2. **P2-1 kill:** se všemi účty `writeGate('leader')` = `copier.leaderProblem(účet)` — po kill žádné nové riziko na
   účtech skupin ani přes rozpracovanou kopii. Dosavadní instalace beze změny.
3. **P2-2 zavření účtu kopírky bez skupiny:** skupina se dohledá podle členství; bez ní jde zavření přímo na instanci.
   Odmítnutí `flattenAccounts` před zápisem není nejistý zápis.
4. **P2-3 výchozí účet zmizí:** lišta se ukáže s „Vyber účet“ a jde vybrat jiný účet.
5. **P2-4 ARM bez limitů:** se všemi účty brána ARM „limity RMS účtu ještě nejsou načtené“ (a jejich načtení vyžádá).
6. **P2-5 „Načíst účty“:** během načítání služba odmítá příkazy i zapnutí kopírky; před novým přihlášením broker znovu
   zavolá kontrolu klidu (jinak nové přihlášení odloží).
7. **P3:** `attach()` idempotentní; přepnutí účtu v appce smaže stav předchozího účtu a nepřidá umělou svíčku; nejistý
   zápis po účtech (potvrzení na B nesmaže nejistotu A); potvrzené blokace adaptéru nový účet nezdědí; starý řádek
   `LUCID_FOLLOWERS` vedle všech účtů nic neblokuje (jen log); stav účtu u RMS se zatím jen loguje (hodnota u Lucidu
   neměřená — vynucení po měření); limity se čtou jen pro členy rozesílané skupiny, výchozí účet a účty s pohledem.

## 29. Třetí kolo (critic: OPRAVIT PŘED COMMITEM — 2 nové P2) — opraveno

Předchozí P1/P2 critic potvrdil jako opravené. Nové:
1. **P2-A:** řízení kopií (`managedAccount`) rozlišuje `copy` (follower zapnuté skupiny / kopie v epizodě) a `pending`
   (jen zápis kopírky na cestě nebo nejistý zápis). Přesměrování a odmítnutí správy jen pro `copy` a jen se všemi účty;
   `pending` jde samostatně — nové riziko zastaví `soloProblem`, posun SL/TP, rušení a zavření projdou. Dosavadní
   instalace směruje jako před touto změnou.
2. **P2-B:** nepřipnutý účet grafu (Rithmic Test bez `--account`) = výchozí účet pro směrování.
3. **P3:** brzdy (zavřít, zrušit) projdou i během „Načíst účty“; zděděné blokace se mažou, až je nedrží žádný účet;
   nejistý zápis kopie se eviduje u účtu followera. §27 bod 4 (stav účtu u RMS) platí v podobě §28 bod 7 — jen log.

## 30. Čtvrté kolo (critic: OK S VÝHRADAMI) — výhrada opravena

- P2-A, P2-B a P3 z třetího kola critic potvrdil; dosavadní instalace směruje jako e954fefc.
- **Výhrada (P3):** nejistý zápis kopie se eviduje u followera jen se všemi účty (dosavadní instalace u účtu grafu jako
  dřív); `copier-ack-account` ho u followera smaže, `copier-ack` smaže followery, které kopírka už neeviduje.
- Zůstává: chování zapojení ve službě hlídají jen kontroly textu zdrojáku (služba nejde spustit v testu bez brokera);
  proti brokerovi neověřeno; hodnota stavu účtu u RMS u Lucidu neměřená (jen log).
