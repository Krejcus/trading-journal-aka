import { ReplayPractice } from './components/ReplayPractice';
import { practiceReport } from './services/replayPractice';
import { methodText } from './services/replayStrategy';
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ChevronsLeft,
  ArrowUpRight,
  CalendarDays,
  BookOpen,
  ChevronRight,
  ShieldCheck,
  Sun,
  Moon,
  ChartCandlestick,
  Camera,
  ArrowLeft,
} from 'lucide-react';
import Workspace from './components/BacktestWorkspace';
import { createBacktestRun, sessions, saveBacktestRunLocal } from './services/backtestRunService';
import { days, activate, load, findDay, importCSV, localDays } from './tape';
import { recap, sameStrategy } from './services/replayRecap';
import { boxText, boxResult } from './services/replayBox';
import { get } from 'idb-keyval';
import { playbookKey, playbookView, emptyPlaybook, strategyName } from './services/replayPlaybook';
import { sync, saveShot, download, restore, shots } from './backup';
import './index.css';
import './lobby.css';
const root = createRoot(document.getElementById('root'));
const clocks = new Map();
function clock(zone) {
  if (!clocks.has(zone))
    clocks.set(
      zone,
      new Intl.DateTimeFormat('cs-CZ', { timeZone: zone, hour: '2-digit', minute: '2-digit' }),
    );
  return clocks.get(zone);
}
const fmt = (t, zone = 'Europe/Prague') => clock(zone).format(t * 1000);
const date = (d) => d.split('-').reverse().join('. ');
const money = (v) => v.toLocaleString('cs-CZ', { maximumFractionDigits: 2 }) + ' $';
const label = (run) => strategyName(run.config.strategy) || 'Volný replay';
const byNewest = (a, b) => b.updatedAt - a.updatedAt;
let status = 'Lokální úložiště',
  reportStatus;
window.addEventListener('replay25:status', (e) => {
  status = e.detail;
  reportStatus?.(status);
});
setInterval(() => void sync(), 15000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) void sync();
});
async function fresh(day, strategy, time) {
  const candles = await activate(day);
  const point = candles.find(
    (b) =>
      b.time >= day.first &&
      (day.at || b.time >= day.start - 15 * 3600) &&
      fmt(b.time, 'America/New_York') === time,
  );
  if (!point) throw Error('Pro vybranou minutu nejsou data. Zkus jiný začátek.');
  const run = await createBacktestRun({
    accountId: 'sim',
    name: day.market + ' · ' + day.date + ' · ' + day.contract,
    initialCapital: 50000,
    startAt: day.first * 1000,
    endAt: (day.last + 60) * 1000,
    config: {
      archiveId: day.id,
      instruments: [day.market],
      executionInstrument: day.market,
      strategy: strategy.trim() || undefined,
    },
  });
  const t = point.time;
  run.runtimeState.replay = {
    ...run.runtimeState.replay,
    phase: 'active',
    cursorTime: t,
    startTime: t,
    playing: false,
    speed: 1,
    stepMinutes: 1,
  };
  return saveBacktestRunLocal(run, { runtimeState: run.runtimeState, cursorAt: t * 1000 });
}
async function compareRuns(run, attempts, samples, until, alive = () => true) {
  const report = practiceReport(run, until, samples);
  let previous, tape;
  for (const other of attempts) {
    if (!alive()) return;
    if ((other.runtimeState.replay.cursorTime ?? Infinity) > until) continue;
    const day = findDay(other);
    try {
      if (!tape || !day || previous !== day.id) {
        tape = await load(day);
        previous = day.id;
      }
    } catch {
      tape = undefined;
    }
    report.add(other, tape);
  }
  return report.summary();
}
async function play(run, all) {
  const before = (await activate(findDay(run))).filter((b) => b.time * 1000 < run.startAt);
  run.runtimeState.replay.playing = false;
  const earlier = all
    .filter((o) => o.id !== run.id && sameStrategy(o, run) && o.endAt <= run.startAt)
    .sort((a, b) => a.createdAt - b.createdAt);
  const until = Math.floor(run.startAt / 1000) - 1;
  const prev = recap(earlier, until);
  let analytics;
  if (earlier.length)
    void compareRuns(run, earlier, [], until)
      .then((report) => {
        if (report)
          analytics = {
            attempts: report.count,
            rows: report.rows.slice(0, 7),
            interpretation:
              'Seskupeno podle seance a směru. TP a SL u Nevzal jsou simulace. wouldTp a wouldSl sledují vývoj po ručním výstupu, vždy jen do odkryté minuty. MFE a MAE jsou průměry v R jen u jednoduchých pozic s ověřeným rizikem.',
          };
      })
      .catch(() => {});

  const priorStats = (at) =>
    run.startAt <= at * 1000 && earlier.length
      ? {
          scope: 'Starší dny stejné strategie. Pouze simulace, skupiny se překrývají.',
          sessions: earlier.length,
          groups: prev.rows.map(({ label, wins, losses, n }) => ({ label, wins, losses, n })),
          missing: prev.gaps,
          practice: analytics,
        }
      : undefined;
  root.render(
    <Workspace
      key={run.id}
      run={run}
      priorStats={priorStats}
      mentorHistory={before}
      onShot={saveShot}
      isDark
      onTradesDiscarded={async () => {}}
      onClose={async (closed) => {
        await sync();
        await menu(closed.id);
      }}
    />,
  );
}
function Table({ data }) {
  return (
    <>
      {!!data.rows.length && (
        <div className="vtable">
          <table>
            <thead>
              <tr>
                <th>Podmínka</th>
                <th>Pozice</th>
                <th>Výhry</th>
                <th>Úspěšnost</th>
                <th>Po komisích</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((g) => (
                <tr key={g.label}>
                  <td>{g.label}</td>
                  <td>{g.n}</td>
                  <td>{g.wins}</td>
                  <td>{g.rate} %</td>
                  <td className={g.pnl > 0 ? 'plus' : g.pnl < 0 ? 'minus' : ''}>{money(g.pnl)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.gaps.map((g) => (
        <p className="tip" key={g}>
          {g}
        </p>
      ))}
      <small>
        Počítám uzavřené pozice. Řádky se překrývají. Stejný směr, čas a cena se počítají jednou. Vynecháno
        kvůli opakování, zpětnému popisu, otevřené pozici nebo nejasnému výsledku · {data.excluded}.
      </small>
    </>
  );
}
function Review({ run, all, back, resume }) {
  const [multi, toggle] = useState(false),
    [assets, show] = useState(null),
    [zoom, setZoom] = useState(null);
  const at = run.runtimeState.replay.cursorTime ?? 0;
  const [history, showHistory] = useState();
  const relevant = all
    .filter((o) => sameStrategy(o, run) && (o.runtimeState.replay.cursorTime ?? Infinity) <= at)
    .sort((a, b) => a.createdAt - b.createdAt);
  const rows = recap(multi ? relevant : [run], at, assets?.samples),
    s = run.runtimeState,
    day = findDay(run);
  useEffect(() => {
    let mounted = true;
    Promise.all([
      shots(run.id),
      get(playbookKey('preview', 'sim', run.executionSymbol, run.config.strategy)),
      load(day),
    ])
      .then(([images, book, bars]) => {
        const raw = book ?? emptyPlaybook(),
          view = playbookView(raw, at, Date.now(), 'summary', []);
        const saved = new Set(
          (s.orderEvents ?? [])
            .map((e) => e.id)
            .concat(
              s.closedTrades.map((t) => t.id),
              (s.notes ?? []).map((n) => n.id),
            ),
        );
        if (mounted)
          show({
            samples: raw.samples,
            practice: (() => {
              const p = practiceReport(run, at, raw.samples);
              p.add(run, bars);
              return p.summary();
            })(),
            images: images
              .filter((x) => x && saved.has(x.id) && x.time <= s.replay.cursorTime)
              .sort((a, b) => a.time - b.time),
            view,
            bars,
            shared: raw.useWithAstra && raw.useInChat,
          });
      })
      .catch(() => mounted && show({ error: true }));
    return () => {
      mounted = false;
    };
  }, [run]);
  useEffect(() => {
    if (!multi || !assets?.samples || history) return;
    let live = true;
    void compareRuns(run, relevant, assets.samples, at, () => live)
      .then((x) => {
        if (live) showHistory(x);
      })
      .catch(() => {
        if (live) showHistory({ error: true });
      });
    return () => {
      live = false;
    };
  }, [run, multi, assets, at, history]);
  const groups = assets?.view?.groups ?? [];
  const net = s.closedTrades.reduce((a, t) => a + t.pnl, 0);
  const boxes = (s.notes ?? []).filter(
    (n) => n.kind === 'skip' && n.boxId && n.marketTime <= s.replay.cursorTime,
  );
  const valid = assets?.bars
    ? boxes.filter((n) => !n.late && !n.replayed).map((n) => boxResult(n, assets.bars, s.replay.cursorTime))
    : [];
  const tp = valid.filter((r) => r.status === 'tp').length,
    sl = valid.filter((r) => r.status === 'sl').length;
  return (
    <>
      <nav>
        <button onClick={back}>
          <ArrowLeft />
          Všechny pokusy
        </button>
        <button className="primary" onClick={() => resume(run)}>
          Pokračovat <ChevronRight />
        </button>
      </nav>
      <div className="hero">
        <small>
          {run.executionSymbol}　/　{date(day.date)}　/　{label(run)}
        </small>
        <h1>Rozbor replaye</h1>
      </div>
      <div className="metrics">
        {[
          ['Uzavřené P/L', money(net)],
          ['Vynechané situace', recap([run]).skips],
          ['Zápisy v Playbooku', assets?.view?.total ?? '–'],
          ['Snímky', assets?.images?.filter((x) => x.image).length ?? '–'],
        ].map(([k, v]) => (
          <section key={k}>
            <small>{k}</small>
            <b>{v}</b>
          </section>
        ))}
      </div>
      <div className="pair">
        <section>
          <h2>
            <ChartCandlestick />
            Výsledky podle podmínek
          </h2>
          <div className="tabs">
            <button aria-pressed={!multi} onClick={() => toggle(false)}>
              Tento pokus
            </button>
            <button aria-pressed={multi} onClick={() => toggle(true)}>
              Strategie · {relevant.length}
            </button>
          </div>
          <Table data={rows} />
          <small>
            Srovnání zahrnuje jen pokusy do {fmt(at)} v den tohoto replaye nebo starší. Každý pokus končí u
            svého kurzoru.
          </small>
          {!assets?.error &&
            (multi && history?.error ? (
              <p>Porovnání se nepodařilo načíst.</p>
            ) : (
              <ReplayPractice report={multi ? history : assets?.practice} />
            ))}
          {!!boxes.length && assets?.bars && (
            <>
              <h3>Nevzal v tomto pokusu · simulace mimo P/L</h3>
              <p>
                TP {tp} · SL {sl} · Bez jistého výsledku {valid.length - tp - sl}
              </p>
              {boxes.map((n) => (
                <div className="line" key={n.id}>
                  <div>
                    {n.late ? 'Zpětně · ' : n.replayed ? 'Opakování · ' : ''}
                    {fmt(n.marketTime)} · {n.side === 'buy' ? 'Long' : 'Short'} {n.price}
                    <small>
                      SL {n.stopLoss}　TP {n.takeProfit}　{[...n.reasons, n.text].join(' ')}
                    </small>
                  </div>
                  <strong>{boxText(boxResult(n, assets.bars, s.replay.cursorTime))}</strong>
                </div>
              ))}
            </>
          )}
        </section>
        <section>
          <h2>
            <BookOpen />
            Co si Astra pamatuje
          </h2>
          {assets?.error && <p>Podklady se nepodařilo načíst.</p>}
          {methodText(assets?.view?.method)?.map((text) => (
            <p key={text}>✓ {text}</p>
          ))}
          <p>{assets?.view?.general?.text || 'V Playbooku zatím chybí vlastní popis strategie.'}</p>
          <small>
            {assets?.shared
              ? 'Sdílení v chatu je povolené.'
              : 'Pro využití v chatu zapni v Playbooku „Používat Playbook v chatu“.'}{' '}
            Potvrzené principy platí pro všechna data. Ostatní zápisy se ukazují jen do času replaye.
          </small>
          {groups.map((g) => (
            <details key={g.key}>
              <summary>
                {g.title} · {g.unique}×
              </summary>
              <p>{g.rule?.text || 'Pravidlo čeká na tvoje potvrzení.'}</p>
              {g.variants.map((x) => (
                <p key={x}>{x}</p>
              ))}
            </details>
          ))}
          <h3>Co ještě upřesnit</h3>
          {!groups.length && <p>Ulož první důvod vstupu nebo vynechání do Playbooku.</p>}
          {groups
            .filter((g) => !g.rule)
            .map((g) => (
              <p key={g.key}>
                {g.title} ·{' '}
                {g.variants.length > 1
                  ? 'Co odlišuje tvoje různá vysvětlení?'
                  : 'Platí tento důvod i příště?'}
              </p>
            ))}
          {!!groups.length && groups.every((g) => g.rule) && (
            <p>Všechny uložené situace mají potvrzené pravidlo.</p>
          )}
        </section>
      </div>
      <section>
        <h2>
          <Camera />
          Průběh rozhodnutí
        </h2>
        <div className="shots">
          {assets?.images?.map((x) => (
            <button key={x.id} disabled={!x.image} onClick={() => setZoom(x)}>
              {x.image ? <img src={x.image} alt={x.kind} /> : x.reason}
              <small>
                {fmt(x.time)} · {x.kind}
              </small>
            </button>
          ))}
        </div>
        {!assets?.images?.length && <p>U nových událostí se sem uloží snímek aktivního grafu.</p>}
      </section>
      {zoom && (
        <button
          className="zoom"
          autoFocus
          onKeyDown={(e) => e.key === 'Escape' && setZoom(null)}
          onClick={() => setZoom(null)}
        >
          <img alt={zoom.kind} src={zoom.image} />
          {fmt(zoom.time)} · {zoom.kind}　×
        </button>
      )}
    </>
  );
}
const alpha = days.some((d) => d.at);
const preferred = (market) =>
  days
    .filter((d) => d.market === market && d.count === 390)
    .sort((a, b) => Number(!!b.at) - Number(!!a.at) || b.date.localeCompare(a.date))[0];
function Lobby({ all, selected }) {
  const [review, setReview] = useState(selected),
    [theme, setTheme] = useState(localStorage.getItem('v25:theme') || 'dark'),
    [saved, setSaved] = useState(status);
  const [day, pick] = useState(() => preferred('MNQ') ?? days[0]),
    [time, start] = useState('09:30'),
    [message, say] = useState(''),
    [busy, wait] = useState(false);
  const [strategy, name] = useState(all[0]?.config.strategy ?? '');
  useEffect(() => {
    reportStatus = setSaved;
    return () => {
      reportStatus = undefined;
    };
  }, []);
  function choose(d) {
    pick(d);
    start(fmt(d.start, 'America/New_York'));
  }
  const run = all.find((o) => o.id === review);
  const marketDays = days.filter((d) => d.market === day.market).sort((a, b) => b.date.localeCompare(a.date));
  const series = (d) => (d.at ? d.contract : d.csv ? 'CSV' : 'Archiv v25');
  const sources = [...new Set(marketDays.map(series))];
  const options = alpha ? marketDays.filter((d) => series(d) === series(day)) : marketDays;
  const month = (d) => d.date.slice(0, 7);
  const months = [...new Set(options.map(month))];
  function chooseBest(list) {
    choose(list.find((d) => d.count === 390) ?? list[0]);
  }
  async function job(f) {
    if (busy) return;
    wait(true);
    say('');
    try {
      await f();
    } catch (e) {
      say(e.message);
    } finally {
      wait(false);
    }
  }
  const resume = (r) => job(() => play(r, all));
  return (
    <main className={'lobby ' + theme}>
      <article>
        <header>
          <strong>
            <span>AT</span> Replay Mentor <em>{alpha ? 'v26' : 'v25'}</em>
          </strong>
          <div>
            <small>
              <ShieldCheck />
              {saved}
            </small>
            <button
              aria-label="Změnit motiv"
              onClick={() => {
                const s = theme === 'dark' ? 'light' : 'dark';
                setTheme(s);
                localStorage.setItem('v25:theme', s);
              }}
            >
              {theme === 'dark' ? <Sun /> : <Moon />}
            </button>
          </div>
        </header>
        {message && (
          <p role="status" className="tip">
            {message}
          </p>
        )}
        {run ? (
          <Review run={run} all={all} back={() => setReview(null)} resume={resume} />
        ) : (
          <>
            <div className="hero">
              <small>HISTORIE TRHU　 /　 NEW YORK</small>
              <h1>Bar Replay</h1>
              <p>Vyber obchodní den, nebo pokračuj v uloženém pokusu.</p>
            </div>
            <div className="pair">
              <section>
                <h2>
                  <CalendarDays />
                  Nový replay
                </h2>
                <div className="tabs">
                  {['MNQ', 'NQ'].map((m) => (
                    <button key={m} aria-pressed={m === day.market} onClick={() => choose(preferred(m))}>
                      {m} · {new Set(days.filter((d) => d.market === m).map((d) => d.date)).size} dní
                    </button>
                  ))}
                </div>
                <label>
                  {alpha && (
                    <>
                      Zdroj historie
                      <select
                        value={series(day)}
                        onChange={(e) => chooseBest(marketDays.filter((d) => series(d) === e.target.value))}
                      >
                        {sources.map((k) => (
                          <option key={k} value={k}>
                            {k}
                            {marketDays.find((d) => series(d) === k)?.at ? ' · AlphaTrade' : ''}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                </label>
                {alpha && (
                  <>
                    <small>
                      {new Set(options.map((d) => d.date)).size} dní · {date(options.at(-1).date)} –{' '}
                      {date(options[0].date)} ·{' '}
                      {day.at ? 'Pouze uložené dny. Chybějící data se nedokupují.' : 'Místní data'}
                    </small>
                    <label>
                      Měsíc
                      <select
                        value={month(day)}
                        onChange={(e) => chooseBest(options.filter((d) => month(d) === e.target.value))}
                      >
                        {months.map((m) => (
                          <option key={m} value={m}>
                            {m.slice(5)} / {m.slice(0, 4)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
                <label>
                  Den a kontrakt
                  <select value={day.id} onChange={(e) => choose(days.find((x) => x.id === e.target.value))}>
                    {options
                      .filter((d) => !alpha || month(d) === month(day))
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {date(d.date)} · {d.contract}
                          {d.count < 390 ? ' · ' + d.count + '/390' : ''}
                        </option>
                      ))}
                  </select>
                </label>
                <small>
                  {day.count === 0 ? 'Jen mimo hlavní seanci' : day.count + '/390 minut NY'} ·{' '}
                  {day.volume ? 'S objemem' : 'Bez objemu · VWAP nelze ověřit'} ·{' '}
                  {day.market === 'NQ' ? '20' : '2'} $ / bod
                </small>
                <label>
                  Začátek v New Yorku
                  <input type="time" value={time} onChange={(e) => start(e.target.value)} />
                </label>
                <label>
                  Strategie / Playbook
                  <input
                    value={strategy}
                    onChange={(e) => name(e.target.value)}
                    placeholder="Volný replay"
                    maxLength={100}
                    list="strategies"
                  />
                </label>
                <datalist id="strategies">
                  {[...new Set(all.map((r) => r.config.strategy).filter(Boolean))].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </datalist>
                <small>Stejný trh a název sdílejí paměť. Bez názvu použiješ Volný replay.</small>
                <button
                  className="primary wide"
                  disabled={busy || !time}
                  onClick={() => job(async () => play(await fresh(day, strategy, time), all))}
                >
                  Spustit replay <ArrowUpRight />
                </button>
                <details>
                  <summary>Import minutového CSV · {day.market}</summary>
                  <p>
                    Vyber soubor pro {day.market}. Sloupce time, open, high, low, close a volitelně volume.
                    Čas v Unixu nebo ISO s pásmem. Vzestupně po minutách.
                  </p>
                  <input
                    type="file"
                    accept=".csv"
                    onChange={(e) => {
                      const file = e.target.files[0];
                      if (file)
                        job(async () => {
                          choose(await importCSV(file, day.market));
                          await sync();
                          say('Import dokončen.');
                        });
                    }}
                  />
                </details>
              </section>
              <section>
                <h2>
                  <BookOpen />
                  Uložené pokusy <em>{all.length}</em>
                </h2>
                <div className="runs">
                  {!all.length && <p>První pokus se objeví po spuštění replaye.</p>}
                  {all.map((r) => (
                    <div className="run" key={r.id}>
                      <strong>{label(r)}</strong>
                      <small>
                        {findDay(r)?.contract} · {date(findDay(r)?.date ?? '')} ·{' '}
                        {fmt((r.cursorAt ?? r.startAt) / 1000)} Praha
                      </small>
                      <div>
                        <button disabled={busy} onClick={() => resume(r)}>
                          Pokračovat <ChevronRight />
                        </button>
                        <button onClick={() => setReview(r.id)}>Rozbor</button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>
            <section>
              <h2>
                <ShieldCheck />
                Paměť a zálohy
              </h2>
              <p>
                Automatická kopie na tomto Macu zahrnuje replaye, deník, Playbook, chat, snímky a importy.
                Export obsahuje soukromá data. Obnova pouze přidá chybějící záznamy.
              </p>
              <div className="actions">
                <button onClick={() => job(download)}>Exportovat zálohu</button>
                <button
                  onClick={() =>
                    job(async () => {
                      const n = await restore();
                      await menu(null, 'Obnoveno · ' + n);
                    })
                  }
                >
                  Obnovit z Macu
                </button>
                <label>
                  Načíst soubor
                  <input
                    hidden
                    type="file"
                    accept=".json"
                    onChange={(e) => {
                      const f = e.target.files[0];
                      if (f)
                        job(async () => {
                          const n = await restore(f);
                          await menu(null, 'Obnoveno · ' + n);
                        });
                    }}
                  />
                </label>
              </div>
            </section>
          </>
        )}
      </article>
    </main>
  );
}
async function menu(id = null, msg = '') {
  await localDays();
  const all = (await sessions()).sort(byNewest);
  root.render(<Lobby key={crypto.randomUUID()} all={all} selected={id} />);
  if (msg) setTimeout(() => window.dispatchEvent(new CustomEvent('replay25:status', { detail: msg })), 100);
  void sync();
}
menu().catch((e) => root.render(<p>{e.message}</p>));
