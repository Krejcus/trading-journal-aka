# AlphaTrade · Replay Mentor v28

## Kde začít

1. Na Macu spusť `Spustit-Replay-Mentora.command` a nech okno Terminálu otevřené. Potřebuješ Node.js 22.13 nebo novější s `node:sqlite`. Opakované spuštění už běžící v28 jen otevře.
2. V původním prohlížeči otevři [osobní Replay](http://127.0.0.1:4721/). Uvidíš svoje replaye ze v27. Zůstává stejná adresa, archiv, zápisy i Playbook. Místní záloha na Macu doplňuje chybějící relace.
3. Na [webu AlphaTrade](https://alphatrade-mentor-15.vercel.app/) vyber **Backtest → Session → Astra na Macu**. Vlož data přes **Přenést replaye a paměť** a zkontroluj profil v malém okně. Po potvrzení najdeš kopie s označením **Z Macu**. K přenosu nepotřebuješ ChatGPT.
4. Jestli prohlížeč brání přenosu mezi okny, [na Macu](http://127.0.0.1:4721/#astra) rozbal **Přenos replayů bez propojení oken**. Získaný soukromý soubor použij na webu přes **Načíst soubor v28**. Soubor obsahuje i tvé poznámky, snímky a použité svíčky. Uchovávej jej v soukromí.

## Kresby Astry

V otevřeném replayi zvol **Mentor → Kresby Astry**. U vyplněného i vynechaného obchodu zvol okamžik rozhodnutí. Bez obchodu vyber směr aktuálního grafu. Vrstva pracuje s odkrytými svíčkami po okamžik zadání. Z přehrání po uzavření obchodu se do návrhu nepropíše výsledek.

- **Vstup** ukazuje dostupné souvislosti jako reakci na VWAP, změnu struktury a FVG. **SL a TP** ukazuje původně zadané úrovně, pokud jsou doložené. Varianta pro test je hypotéza. Značka dotyku sama o sobě nedokazuje plnění.
- Potvrď návrh, nebo vyber **Opravit**. Mezi doloženými kandidáty přepneš kliknutím na A či B nebo tažením k druhé možnosti. Můžeš změnit i význam, třeba z hrany FVG na polovinu.
- **Jen tento obchod** uloží opravu pouze k rozhodnutí. **Do strategie** uloží význam pro stejný profil, trh a strategii. U dalšího i staršího dne se ceny a časy odvodí z jeho vlastního grafu. Zvol stejné jméno strategie, případně ho v obou případech ponech prázdné. Výzkumné session mají vlastní rozsah.
- **Paměť** ukáže schválená pravidla a umožní je odebrat. **Připnout do grafu** vrátí značky do odpovídajících grafů. Zpět před okamžik připnutí se vrstva skryje. Připnutí je dočasné, uložené opravy zůstanou v Playbooku.
- Vynechaný obchod zaznamenej přes pravé tlačítko na position boxu a **Nevzal**. Kresby nikdy samy nezadávají objednávku.

## Volitelný výběr přes ChatGPT

1. V [Astře na Macu](http://127.0.0.1:4721/#astra) pokračuj přes ChatGPT. Přihlášení je vázané na prohlížeč a běžící místní server. Po jeho restartu se přihlas znovu podle nabídky. Přístup k modelu závisí na účtu.
2. **Ověřit kreslení** odešle jeden dotaz s fiktivním rozhodnutím a 12 svíčkami. Zkouška ověřuje skutečnou odpověď, povolené identifikátory a jejich vykreslení. Nezmění tvoji strategii.
3. Na hlavním webu ve stejném prohlížeči zvol **Astra na Macu → Připojit ChatGPT** nebo **Připojit ChatGPT na Macu** přímo v rozboru. V místním okně ověř doménu a profil, zvol **Povolit pro tuto kartu** a nech okno otevřené. Po obnovení webové karty ji případně propoj znovu.
4. V Playbooku povol použití Astrou. V rozboru klikni **Vybrat přes ChatGPT**. Vlastní konverzaci zapínáš zvlášť v **ChatGPT a hlas**. Každý dotaz může čerpat tarif nebo kredity podle [nastavení ChatGPT](https://chatgpt.com/settings/usage).

Model při výběru dostane až tři skupiny možností, nejvýš 60 minut do rozhodnutí, známé úrovně, původní důvod, potvrzené významy a případné doložené souřadnice kreseb ze zadání. Do důvodu proto nepiš pozdější výsledek. Aplikace nepřikládá výsledek, snímek ani identifikátory obchodu. Přijme pouze identifikátory existujících bodů. Tvoje potvrzená pravidla mají přednost. Při chybě nebo nedostatku dat zůstane místní návrh, případně tě Astra požádá o upřesnění.

## Uložení a soukromí

Přenos je jednorázová kopie do aktuálního profilu prohlížeče na hlavní webové adrese. Opakování doplní chybějící záznamy a zachová místní úpravy. Rozpracovanou kopii pokračuj používat v témž prohlížeči. Mezi zařízeními ani zpět na Mac se změny průběžně nesynchronizují. Vymazáním dat webu bys přišel o místní úpravy, paměť a importy. Původní v27 zůstává na Macu. Pro nově založené běžné webové replaye platí dosavadní ukládání AlphaTrade. Jejich paměť Astry a snímky jsou v tomtéž místním profilu.

Kopie z Macu používá přenesený výřez dat. Žádné svíčky kvůli ní nedokupuje. Běžné webové replaye dál využívají obvyklý zdroj historie AlphaTrade. Osobní archiv, soukromé zálohy a přihlášení k ChatGPT zůstávají mimo repozitář a nasazení.
