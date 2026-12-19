# Replay Mentor v26

## Rychlý začátek

Na tomto Macu otevři [Replay](http://127.0.0.1:4721/) ve stejném profilu prohlížeče. Pokud server neběží, dvojklikem otevři `Spustit-Replay-Mentora.command` vedle složky `mentor-lab-v26`. Vyžaduje Node.js s node:sqlite, ověřeno s Node.js 24. Server běží jen na tomto počítači. O objednávkách rozhoduje simulátor. LIVE ani broker se nepřipojuje.

1. Vyber MNQ nebo NQ, den a začátek podle času New Yorku. Úplná hlavní seance má 390 minut. Pro začátek před otevřením zvol například 09:15, pokud ji archiv obsahuje. První zobrazená minutová svíčka už má známý závěr.
2. Pro jednu strategii používej stejný název a trh. Prázdný název používá společný „Volný replay“. Před prvním vstupem ulož plán včetně očekávání a případně podmínky zavření svíčky.
3. Po zadání příkazu vyplň „Proč vstupuju?“. Zvol průraz nebo odraz, úroveň a co rozhodlo. Ponech **Playbook** pro přenos mezi pokusy. V deníku jsou přepínače otázek a pozastavení replaye. Při posunu SL či TP přidej důvod.
4. U vynechaného obchodu vytvoř ručně Long position nebo Short position. Klikni pravým do barevné plochy, vyber **Nevzal**, zkontroluj ceny, doplň důvod a ulož. Volbu pro přidání důvodu do Playbooku uvidíš při pozastaveném replayi u hotové svíčky prvního průchodu. N funguje i bez boxu.
5. Zavři graf křížkem vpravo nahoře. Zobrazí se automatický místní rozbor, galerie a karta znalostí. **Strategie** spojí stejnojmenné pokusy na stejném trhu. Výběrem **Pokračovat** se vrátíš do grafu. Z hlavní nabídky se do rozboru dostaneš i u starších pokusů.

## Jak Astra pochopila vstup

V Playbooku povol **Použít Playbook s Astrou** a **Rozbor po každém obchodu**. Volba zůstane pro stejný účet, trh a název strategie. Přihlas se přes ChatGPT a hlas. Po zavření celé pozice Astra shrne první vstup. Automatický dotaz čerpá limit ChatGPT. Při otevřeném panelu Mentora jej sbal, abys viděl kartu. Šipka odloží rozbor mezi **Vstupy k ověření**. U starých pokusů otevři tuto nabídku ručně.

Při vstupu ponech důvod v Playbooku. Astra dostane původní ceny, až 20 minutových svíček do rozhodnutí, dostupné značky k uloženému příkladu a výběr z paměti. Výsledek, pozdější snímek grafu a soukromé poznámky se pro tento rozbor neposílají. **Sedí · uložit** potvrdí výklad. **Opravit** umožňuje přepsat vysvětlení a uložit ho. Bez připojení lze důvod dopsat ručně. Zůstává jeden příklad s původním zápisem v deníku. Potvrzený výklad se v dalších pokusech používá od času potvrzení v replayi. Na starším tržním datu se budoucí příklady skryjí.

## Nevzal

Rozhoduje uložená cena vstupu, SL a TP. Změna kresby uložené ceny nepřepíše. Při shodě vstupu s aktuálním závěrem je vstup okamžitý. Jinak se čeká na první následující minutovou svíčku s dotykem vstupu. Sleduje se první zásah SL nebo TP po vstupu bez ohledu na šířku boxu, nejdéle do dostupného konce replaye. Pravý okraj boxu neurčuje expiraci. Částka v R je poměr cenových vzdáleností bez poplatků a skluzu. Nezapočítává se do P/L. Při chybějících minutách nebo nejasném pořadí nezapočítáváme výhru ani prohru. Vrácení kurzoru nesmí ukázat budoucí výsledek.

U boxu začínajícího vlevo můžeš vybrat **Zpětně od levého okraje**. Výsledek vychází jen z odkrytých minut, zápis je označený jako pozdější a vyřazený z učení. Standardní varianta vždy začíná potvrzením. Když se pokusíš stejný box zapsat znovu, otevře se deník.

## Paměť a Astra

Na grafu zvol kuličku Mentora, **ChatGPT a hlas** a **Pokračovat s ChatGPT**. Potom zvol **Zapnout ChatGPT**. Pokud záhlaví uvádí Pravidla, odpovídá místní logika. V Playbooku otevři **Moje strategie → Z čeho Astra vychází**. Návrh porovnává textové důvody a pravidla. Ulož ho až po vlastní kontrole. Pozorování bez určeného vzoru se automaticky nepoužije jako vstupní signál. Při návratu na starší tržní datum se pozdější příklady skryjí. Po restartu serveru vyžaduje připojení nové potvrzení. Pro použití paměti v běžném chatu zapni v Playbooku **Použít Playbook s Astrou** a **Používat Playbook v chatu**. Běžný chat může dostat strategii, výběr relevantních příkladů a souhrn úspěšnosti z dřívějších dnů. Rozbory historických okamžiků chrání časové hranice. Galerie zůstává místní. Sdílení aktuálního obrázku s modelem je samostatná volba. Samotné zálohování a souhrny nevyvolávají placené dotazy. Realtime hlas není součástí tohoto přihlášení.

Procento úspěšnosti vyjadřuje podíl kladných výsledků po komisích mezi zahrnutými uzavřenými pozicemi. Částečné výstupy se spojí. Souhrn slučuje pokusy se stejným trhem a názvem, deduplikuje stejný čas, směr a cenu vstupu. Řádky se mohou překrývat. Zadané podmínky a rozpoznané signály u uložených příkladů jsou popisná statistika. Výsledky při malém počtu obchodů neber jako ověřenou strategii. U snímku se během rychlého přehrávání může stát, že už není dostupný správný okamžik. Galerie pak ukáže upozornění. Snímky ze starých verzí se zpětně nevytvářejí.

## Data

Výchozí MNQ.v.0 pochází z privátního úložiště AlphaTrade. K 19. 12. 2026 obsahuje 394 obchodních dní od 2. 1. 2025 do 16. 12. 2026, z toho 377 úplných hlavních seancí. Některé dny mají jen noční data. Chybí mimo jiné leden až květen 2026. Hodinová historie od května 2019 slouží pouze jako kontext. Kontrakty, kontinuální řady a původní archiv vybírej zvlášť. Započteno je 395 jedinečných dní MNQ a 322 NQ. Replay přehrává vždy jeden zvolený obchodní den.

Aktualizace na vývojovém Macu se spouští přes `Aktualizovat-historii-Replaye.command` vedle spouštěče po zavření replaye. Potřebuje propojený projekt AlphaTrade a přihlášené Supabase CLI. Čte pouze seznam hotových období a chybějící ověřené soubory. Nevolá placené získávání dat. Vlastní replaye ani poznámky se nesynchronizují do produkce. Přenosný balíček obsahuje stav při sestavení a je pouze pro soukromé použití.

Původní archiv v25 obsahuje 17 záznamů MNQ z 11 různých dat včetně původního 9. července 2026 a prosincových kontraktů MNQZ6 a MNQH7. Dále 322 dní NQ od září 2025 do listopadu 2026 z místního archivu FX Replay a Rithmic. Záznamy se stejným datem a jiným kontraktem mají vlastní ceny. Část historie NQ nemá objem. U těchto dat nelze spolehlivě vyhodnotit VWAP. Další minuty lze importovat z CSV pro právě vybraný trh. Zvol správný instrument a soubor s jedním kontraktem. Použij sloupce time,open,high,low,close,volume. Objem je nepovinný. Čas musí být vzestupně po minutách jako Unix sekundy či milisekundy, případně ISO s pásmem. Import nabízí dny s alespoň jednou minutou v hlavní seanci NY.

## Zálohy

Primární úložiště je IndexedDB tohoto prohlížeče na původní adrese. Aplikace průběžně kontroluje změny každých 15 sekund, při snímku a zavření grafu. Místní server ukládá komprimovaná data do `~/.config/alphatrade-replay/backup-4721/replay.sqlite`. Zahrnuje relace, kresby v uloženém workspace, poznámky, historii Mentora, Playbook, nové snímky a CSV. Přihlašovací údaje nejsou součástí zálohy. Před ukončením otevři rozbor a zkontroluj potvrzení zálohy v záhlaví. Neprovozuj současně více serverů na stejném portu ani stejnou relaci ve dvou oknech.

Obnovit z Macu doplňuje chybějící záznamy. Pro případ ztráty zařízení použij **Exportovat zálohu** a soukromý soubor ulož na jiné bezpečné místo. **Načíst soubor** doplní chybějící záznamy. Automatická kopie na stejném disku nechrání před ztrátou celého Macu. Záloha není zašifrovaná aplikací. Používej vlastní důvěryhodné soubory. Balíček s archivem je určen pro vlastní použití.

## Vývoj

Vývojová kopie je v replay-mentor-combined. V ní spusť `node replay26/refresh.mjs`, `bash replay26/build.sh` a `node replay26/verify.mjs`. Build používá místní adaptéry z mentor-lab-v24-playbook, archiv mentor-lab-v25 a kompiluje aktuální AlphaTrade BacktestWorkspace a službu backtestCandleStore. Privátní soubory svíček, přihlašovací údaje a zálohy nejsou součástí patche.
