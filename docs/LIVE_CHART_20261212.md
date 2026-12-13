# AlphaTrade LIVE | 12. 12. 2026

Výchozí revize 7b2f28d2, větev perf/live-dec12. Lokální ověření, bez nasazení a bez odeslání obchodních příkazů.

## Proč se mohl zaseknout pravý graf

Při přepínání intervalu mohl panel dostat poslední svíčku předchozího intervalu. Nová vazba ověřuje připravenost řady, odděluje stav panelů a při konfliktu časů obnovuje dotčený panel. Opravena i zůstávající cena v legendě. Pomalá agregace velké historie navíc mohla zdržet celou stránku. Bez záznamu konkrétního zamrznutí nelze určit, která příčina tehdy rozhodla.

Rithmic poskytuje živé obchody pro minutové svíčky. Otevření a zavření v rámci minuty respektuje čas obchodu i při změně pořadí doručení. Starší minuty kontroluje historie. Při obnově má potvrzená hraniční svíčka přednost před původními lokálními ticky. Služba při splnění podmínek klidu, dostupnosti historie, připojených klientů a rozpočtu požadavků kontroluje uzavřené minuty po zhruba pěti minutách odstupu, nejvýše jednou za 15 minut. Vyžaduje aktivní větev order flow. Po nasazení tak může přibýt provoz vůči Rithmicu.

## Výpočet 15minutových svíček v Node 24

| Minutové řádky | První běh před / po (ms) | Medián dalších šesti před / po (ms) | Maximum dalších šesti před / po (ms) |
|---:|---:|---:|---:|
| 7 855 | 37,95 / 9,77 | 1,60 / 0,275 | 2,37 / 0,65 |
| 23 565 | 59,71 / 6,23 | 5,26 / 0,17 | 5,53 / 0,26 |
| 35 500 | 121,19 / 7,11 | 287,375 / 0,40 | 339,38 / 0,89 |
| 78 550 | 1 338,08 / 15,02 | 1 233,58 / 0,795 | 1 417,69 / 1,42 |

Stejný vstup v obou revizích. Opakované hodnoty OHLCV z místní historie MNQZ6 s uměle pravidelnými minutami. Každý průchod kopíruje pole, zachovává identitu starších řádků a mění objem poslední minuty. SHA-256 výsledků souhlasí u všech čtyř velikostí. První běh je první pro danou velikost ve společném procesu. Výsledek závisí na opětovném použití objektů. Při stažení celé nové sady je vhodnější sledovat první běh. Měření nezahrnuje síť, kreslení ani FPS.

Původní převod času New Yorku narážel u dlouhých řad na hranici 32 768 položek. Nově využívá posun po hodinách. Agregace používá bloky 1 024 minut, kontroluje hodnoty i při změně objektu na místě a spojuje hranice bloků. V době nečinnosti lze předpočítat 2m, 5m a 15m z posledních až 8 000 minut.

## Historie a chování panelů

- Rezerva před levým okrajem se mění podle šířky pohledu, v rozsahu 160 až 1 600 svíček. Indikátor se v LIVE zobrazí až po 300 ms u příslušného panelu. Po sekundě přibude text. Chybějící data mohou stále vyžadovat Databento.
- Pokryté neprázdné dny konkrétního kontraktu lze uchovat až 365 dní, průběžné symboly 30 dní. Nevzniká automaticky roční historie.
- Lokální SQLite archiv podle systému a kontraktu vrací při navazujícím časovém překryvu až 30 000 řádků včetně překryvu. Načítá se asynchronně. Při prvním připojení ještě nemusí být připravený. V testu čtení 30 000 umělých svíček trvalo jednorázově 45,23 ms.
- Vzorem byly oddělené odběry a doplňování požadovaného počtu svíček v [TradingView](https://www.tradingview.com/charting-library-docs/latest/connecting_data/Datafeed-Issues/) a práce s místní historií a obnovou v [Sierra Chart](https://www.sierrachart.com/index.php?page=doc/HistoricalIntradayData.html). Jejich rychlost jsme přímo neměřili.

## Kontroly

- Pět úseků 7.–11. 12. 2026, vždy 15.30–17.00 Praha. 450 skutečných minut MNQZ6 převedeno na čtyři simulované obchody za minutu, minimum doručeno po závěrečné ceně. Čtyři testovací panely 1m, 2m, 5m a 15m. Z 7 200 volání aktualizace nevynecháno žádné. 1 800 kontrol času a OHLCV na konci minut bez rozdílu. Původní tickové pořadí ze svíčky nelze rekonstruovat.
- V prohlížeči na simulovaném přísunu souhlasily poslední ceny všech čtyř panelů po 10 z 10 změn intervalu vpravo nahoře. S vypnutou synchronizací času se posunul do historie jen vybraný panel. Ověřen návrat na aktuální čas.
- Archiv uložil a vrátil 10 000 testovacích obchodů beze změny. Záznam skutečných ticků je kvůli objemu a oprávněním standardně vypnutý. Volba ALPHATRADE_RECORD_TICKS=1 zapíná sedmidenní uchování s průběžným úklidem. Při pádu či přetížení může dávka chybět. Přehrávač je offline nástroj s výstupem JSON po řádcích.
- Vitest 4 914 úspěšných testů, jeden TODO, jeden přeskočený soubor. Po doplnění ochrany potvrzené hraniční minuty opakováno 15 cílených testů, všechny prošly. Kontrola typů zahrnula zvlášť i skripty lokální služby.

## Opakování měření

V obou revizích použít stejný soubor historie s polem bars a stejný skript benchLiveHistory.ts z nové větve. Pro test pěti seancí vyžaduje proměnná HIST cestu k souboru, který obsahuje stejné dny. Bez zadání souboru používají testy generovaná data.

```sh
node --import tsx scripts/benchLiveHistory.ts "$HIST"
AT_REPLAY_HISTORY="$HIST" node_modules/.bin/vitest run tests/liveSessionParity.test.ts
node scripts/rithmic/checkChartArchive.mjs
node --import tsx scripts/rithmic/replayChartArchive.ts "$DB" MNQZ6 2026-12-11T14:30:00Z 2026-12-11T16:00:00Z
```

## Co ověřit na trhu

Nasadit společně klienta i místní službu. Při otevření trhu odděleně sledovat stáří zprávy, frontu služby, přenos, zápis do grafu, výpadky sekvencí a počet oprav OHLCV. Rozdíl hodin zdroje a Macu zkresluje odhad latence. Zápis do grafu nezaručuje okamžité zobrazení na monitoru. Interval odesílání přibližně 8 nebo 16 ms se mění podle vytížení. Chybějící minuty mohou být svátek či doba bez obchodů. Pro srovnání je třeba měřit stejné panely a období, včetně rychlého posunu historie a návratu na živou cenu. V sobotu nebylo možné ověřit nový kód za živého otevření trhu, reálné FPS, výskyt zamrznutí ani pokles počtu externích požadavků.
