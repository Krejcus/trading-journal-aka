import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, ArrowUpRight, Check, Download, ShieldCheck, Sparkles } from 'lucide-react';
import { receiveChart, chartOrigin } from './services/replayMac';
import { runMacSession } from './services/replayMacHost';
import { cloudError, mentorStatus, planAction } from './services/replayCloud';
import { verifyAstraDrawings } from './services/replayDrawingCheck';
import { ReplayAstraChart } from './components/ReplayAstraChart';
import { inkTape } from './services/replayAstraInk';
import { collect, vaultRows } from './backup';
import { localDays, findDay, load } from './tape';
import './index.css';
import './lobby.css';
import './components/replayAstraDesk.css';
import './desktop.css';

const mode = location.hash === '#prenos' ? 'archive' : location.hash === '#pripojit' ? 'mentor' : null;
const owner = 'preview';

async function transfer() {
  // A transfer is a one-off copy from this profile. Include previous vault keys,
  // but prefer the current browser's data; never update the source from the web.
  await localDays();
  const local = await collect();
  const saved = await vaultRows();
  const rows = [...new Map([...saved, ...local])];
  const tapes = new Map();
  for (const [k, run] of rows) {
    if (!k.startsWith('alphatrade:backtest-run:preview:')) continue;
    const day = findDay(run);
    if (!day) throw Error('Chybí archiv jednoho z uložených replayů. Otevři na Macu původní profil.');
    if (!tapes.has(day.id))
      tapes.set(day.id, { id: day.id, market: day.market, contract: day.contract, bars: await load(day) });
  }
  return {
    version: 28,
    rows: rows.filter(([k]) => !k.startsWith('replay25:csv:')),
    tapes: [...tapes.values()],
  };
}

function DrawingResult({ result, light }) {
  const [visible, toggle] = useState(true);
  const [active, pick] = useState(result.marks[0]?.mark);
  const tools = {
    visible,
    onVisible: () => toggle((v) => !v),
    pick,
    active: active?.kind,
    marks: result.marks.map(({ mark, meaning }, i) => ({
      choice: mark,
      index: i + 1,
      meaning,
      confirmed: false,
    })),
  };
  return (
    <section className="verify-result">
      <strong>
        <Check />
        Výběr ChatGPT ověřený · {result.marks.length} z {result.groups.length}
      </strong>
      <div className={'ai28-colors desktop-chart' + (light ? ' ai28-light' : '')}>
        <ReplayAstraChart
          slice={inkTape(result.bars, result.d.time)}
          decision={result.d}
          tools={tools}
          mode="setup"
          frame="1m"
        />
      </div>
      <p>
        {active?.title} · {active?.detail}
      </p>
    </section>
  );
}
function Desktop() {
  const [state, set] = useState();
  const [offer, show] = useState();
  const [active, pair] = useState(false);
  const [ended, end] = useState(false);
  const [busy, working] = useState(false);
  const [message, tell] = useState('');
  const [result, verified] = useState();
  const stop = useRef();
  const cancel = useRef();
  useEffect(() => () => cancel.current?.abort(), []);
  const light = localStorage.getItem('v25:theme') === 'light';
  const usable = !!state?.configured && !!state?.astra;
  useEffect(() => {
    if (!mode) return;
    const dispose = receiveChart(mode, (port, label) => {
      show({ port, label });
      port.onmessage = ({ data }) => {
        if (data?.type === 'close') end(true);
      };
      window.addEventListener(
        'pagehide',
        () => {
          port.postMessage({ type: 'close' });
          port.close();
        },
        { once: true },
      );
    });
    if (!dispose)
      tell('Spojení začni v aplikaci AlphaTrade na webu. Otevři Backtest sessions a zvol Astru na Macu.');
    return dispose;
  }, []);
  useEffect(() => {
    if (mode === 'archive') return;
    let live = true,
      checking = false;
    const c = new AbortController();
    async function refresh() {
      if (!live || checking) return;
      checking = true;
      try {
        const response = await mentorStatus(owner, c.signal);
        if (live) set(response);
      } catch (e) {
        if (live) tell(cloudError(e));
      } finally {
        checking = false;
      }
    }
    refresh();
    const interval = setInterval(refresh, state?.waiting ? 1800 : 15000);
    window.addEventListener('focus', refresh);
    return () => {
      live = false;
      c.abort();
      window.removeEventListener('focus', refresh);
      clearInterval(interval);
    };
  }, [state?.waiting]);
  useEffect(() => {
    if (active && !usable) stop.current?.();
    if (usable && mode === 'mentor' && active) offer.port.postMessage({ type: 'status' });
  }, [active, usable]);
  async function job(task) {
    if (busy) return;
    working(true);
    tell('');
    const controller = new AbortController();
    cancel.current = controller;
    try {
      await task(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) tell(e instanceof Error ? e.message : cloudError(e));
    } finally {
      working(false);
    }
  }
  function login() {
    const popup = window.open('about:blank', '_blank');
    if (!popup) return tell('Povol přihlašovací okno a zkus to znovu.');
    popup.opener = null;
    job(async (signal) => {
      try {
        const url = await planAction(owner, 'login', signal);
        popup.location.replace(url);
        set(await mentorStatus(owner, signal));
      } catch (error) {
        popup.close();
        throw error;
      }
    });
  }
  const pending = state?.waiting;
  const status = !state
    ? 'Ověřuji připojení…'
    : usable
      ? 'Připojeno přes tarif ChatGPT · ' + state.model
      : pending
        ? 'Čekám na dokončení přihlášení v ChatGPT.'
        : state.configured
          ? 'Tento účet neposkytl model Astra pro kreslení.'
          : state.reason === 'permission'
            ? 'ChatGPT nepovolil použití tarifu.'
            : state.reason === 'catalog'
              ? 'ChatGPT nevrátil dostupný model.'
              : state.reason === 'renewal'
                ? 'Připojení se obnovuje. Počkej prosím chvíli.'
                : state.reason
                  ? 'Přihlášení se nepodařilo dokončit. Zkus to znovu.'
                  : 'ChatGPT zatím není připojený.';
  return (
    <main className={'lobby mac28 ' + (light ? 'light' : 'dark')}>
      <article>
        <header>
          <strong>
            <span>AT</span> AlphaTrade <em>Replay v28</em>
          </strong>
          {!mode && (
            <button onClick={() => location.replace('/')}>
              <ArrowLeft />
              Replay
            </button>
          )}
        </header>
        <h1>{mode === 'archive' ? 'Přenos replayů' : 'Astra na Macu'}</h1>
        {offer && !ended && (
          <p>
            Webová karta <strong>{new URL(chartOrigin).hostname}</strong> · {offer.label}
          </p>
        )}
        {ended ? (
          <p role="status">
            {mode === 'archive'
              ? 'Přenos do karty skončil. Zkontroluj výsledek na webu.'
              : 'Karta je odpojená.'}{' '}
            Toto okno můžeš zavřít.
          </p>
        ) : mode === 'archive' ? (
          <>
            <p>
              Do tohoto profilu v prohlížeči zkopíruješ své replaye, použité svíčky, snímky, zápisy a
              Playbook. Původní data zůstanou v Macu. Přenos nepřipojí ChatGPT.
            </p>
            <button
              className="primary"
              disabled={!offer || busy}
              onClick={() =>
                job(async () => {
                  const archive = await transfer();
                  offer.port.postMessage({ type: 'archive', archive });
                })
              }
            >
              {busy ? 'Připravuji kopii…' : 'Přenést replaye a paměť'}
              <ArrowUpRight />
            </button>
          </>
        ) : (
          <>
            <p className="mac-state" role="status">
              <ShieldCheck />
              {status}
            </p>
            {!state?.configured && (
              <button className="primary" disabled={busy || !state} onClick={login}>
                {pending ? 'Zkusit přihlášení znovu' : 'Pokračovat s ChatGPT'}
                <ArrowUpRight />
              </button>
            )}
            {mode && !active && (
              <>
                <p>
                  Po propojení může tahle karta posílat dotazy Mentora přes tarif na Macu. Odpovědi se vrátí
                  do Replaye. Karta nedostane přihlašovací údaje ani přístup k záloze.
                </p>
                <button
                  className="primary"
                  disabled={!offer || !usable || busy}
                  onClick={() => {
                    stop.current = runMacSession(
                      offer.port,
                      () => {
                        pair(false);
                        end(true);
                      },
                      tell,
                    );
                    pair(true);
                  }}
                >
                  <Check />
                  Povolit pro tuto kartu
                </button>
              </>
            )}
            {active && (
              <>
                <strong>
                  <Check />
                  Propojeno s Replayem
                </strong>
                <p>Vrať se k grafu a nech toto okno otevřené. Zavřením okna propojení skončí.</p>
                <button onClick={() => stop.current?.()}>Odpojit tuto kartu</button>
              </>
            )}
            {!mode && usable && (
              <>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    job(async (signal) => {
                      verified(undefined);
                      verified(await verifyAstraDrawings(owner, signal));
                    })
                  }
                >
                  <Sparkles />
                  {busy ? 'Ověřuji výběr…' : 'Ověřit kreslení'}
                </button>
                <p>
                  Jeden dotaz z limitu ChatGPT s fiktivním vstupem a 12 svíčkami. Tvoje obchody a paměť
                  zůstanou beze změny.
                </p>
                {result && <DrawingResult result={result} light={light} />}
              </>
            )}
            {!active && (
              <p>
                Dotazy se počítají do využití tarifu nebo kreditů podle{' '}
                <a href="https://chatgpt.com/settings/usage" target="_blank" rel="noopener noreferrer">
                  nastavení ChatGPT
                </a>
                . Přihlášení platí po dobu běhu místního serveru.
              </p>
            )}
            {!mode && state?.configured && (
              <button
                disabled={busy}
                onClick={() =>
                  job(async (signal) => {
                    await planAction(owner, 'logout', signal);
                    verified(undefined);
                    set(await mentorStatus(owner, signal));
                  })
                }
              >
                Odpojit ChatGPT
              </button>
            )}
            {!mode && (
              <details>
                <summary>Přenos replayů bez propojení oken</summary>
                <p>
                  Soubor obsahuje místní replaye, použité svíčky, snímky, zápisy a Playbook. Ulož ho do
                  soukromé složky. Na webu pak v nabídce Astra na Macu zvol Načíst soubor v28.
                </p>
                <button
                  disabled={busy}
                  onClick={() =>
                    job(async (signal) => {
                      const payload = await transfer();
                      signal.throwIfAborted();
                      if (!payload.tapes.length)
                        throw Error('V tomhle profilu nejsou žádné uložené replaye.');
                      const a = document.createElement('a');
                      a.href = URL.createObjectURL(
                        new Blob([JSON.stringify(payload)], { type: 'application/json' }),
                      );
                      a.download = 'Replay-v27-pro-v28.json';
                      a.click();
                      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
                    })
                  }
                >
                  <Download />
                  Stáhnout soukromou kopii v28
                </button>
              </details>
            )}
          </>
        )}
        {message && (
          <p role="status" className="tip">
            {message}
          </p>
        )}
      </article>
    </main>
  );
}
createRoot(document.getElementById('root')).render(<Desktop />);
