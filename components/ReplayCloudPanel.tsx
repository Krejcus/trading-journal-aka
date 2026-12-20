import { disconnectMac, hasMac, macEvent } from '../services/replayMac';
import { linkReplay } from '../services/replayProfile';
import { exampleReflection, parseReflection, reflectionPrompt } from '../services/replayReflection';
import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronLeft,
  Copy,
  Download,
  ExternalLink,
  Image,
  Maximize2,
  Minimize2,
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { exportChart, type ReplaySight, type CaptureReplay } from '../services/replaySight';
import { askChatGPT, cloudError, mentorStatus, planAction, checkChartImage } from '../services/replayCloud';
import type { VoiceUI } from '../services/replayVoiceTurns';
import type { ReplayPlaybook } from '../hooks/useReplayPlaybook';

const welcomeKey = 'at:mentor:chatgpt-plan-welcome-v1';
// Support brief emphasis in a streamed reply without interpreting model HTML,
// links, image tags or any other active markup.
export function MentorAnswer({ text }: { text: string }) {
  return (
    <>
      {text
        .split(/\*\*([^*\n]{1,180})\*\*/g)
        .map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part))}
    </>
  );
}
export function ManagePlanUsage() {
  return (
    <a
      className="rm-plan-usage"
      href="https://chatgpt.com/settings/usage"
      target="_blank"
      rel="noopener noreferrer"
    >
      Správa využití v ChatGPT <ExternalLink size={11} />
    </a>
  );
}
function PlanWelcome() {
  const [shown, dismiss] = useState(() => {
    try {
      return localStorage.getItem(welcomeKey) === '1';
    } catch {
      return false;
    }
  });
  if (shown) return null;
  return (
    <section className="rm-plan-info" role="dialog" aria-label="Využití tarifu ChatGPT">
      <strong>ChatGPT je připojený</strong>
      <p>
        Dotazy v Mentorovi čerpají tarif ChatGPT nebo dostupné kredity podle nastavení účtu. Místní Playbook
        funguje i bez odesílání dotazů.
      </p>
      <ManagePlanUsage />
      <button
        onClick={() => {
          dismiss(true);
          try {
            localStorage.setItem(welcomeKey, '1');
          } catch {
            /* In-memory dismissal is enough. */
          }
        }}
      >
        Rozumím
      </button>
    </section>
  );
}

export function ReplayCloudPanel({
  owner,
  close,
  chat,
  setChat,
  call,
  inCall,
  share,
  setShare,
  capture,
  clock,
  onPlanAccess,
  examples,
  setExamples,
  playbook,
  backLabel,
}: {
  owner: string | null;
  close: () => void;
  chat: boolean;
  setChat: (on: boolean, stay?: boolean) => void;
  call: () => void;
  inCall: boolean;
  share: boolean;
  setShare: (on: boolean) => void;
  capture: CaptureReplay;
  clock: (s: number) => string;
  onPlanAccess: (value: 'off' | 'missing' | 'astra') => void;
  examples: boolean;
  setExamples: (value: boolean) => void;
  playbook: ReplayPlaybook;
  backLabel: string;
}) {
  const desktop = !!owner && owner !== 'preview';
  const [sight, setSight] = useState<ReplaySight>();
  const [zoom, setZoom] = useState(false);
  const [attempt, retry] = useState(0);
  const [plan, setPlan] = useState<boolean>();
  const [model, setModel] = useState('');
  const [renewable, setRenewable] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [action, setAction] = useState(false);
  const [result, setResult] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [download, setDownload] = useState(false);
  const work = React.useRef<AbortController | null>(null);
  useEffect(() => () => work.current?.abort(), []);
  const [status, setStatus] = useState<string | null>();
  useEffect(() => {
    if (!desktop) return;
    const check = () => retry((v) => v + 1);
    window.addEventListener(macEvent, check);
    return () => window.removeEventListener(macEvent, check);
  }, [desktop]);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    let active = true;
    setStatus(undefined);
    void mentorStatus(owner, controller.signal)
      .then((data) => {
        if (!active) return;
        setPlan(!!data.plan);
        setModel(data.model ?? '');
        setRenewable(data.renewable === true);
        setWaiting(!!data.waiting);
        onPlanAccess(data.plan && data.configured ? (data.astra ? 'astra' : 'missing') : 'off');
        setStatus(
          data.configured
            ? ''
            : data.reason === 'not_paired'
              ? 'Na Macu spusť Spustit-Replay-Mentora.command a připoj tuto kartu. Přihlášení k ChatGPT zůstane na Macu.'
              : data.reason === 'renewal'
                ? 'Připojení se teď nepodařilo obnovit. Zkus to za chvíli.'
                : data.reason === 'revocation'
                  ? 'Místně odpojeno. OpenAI nepotvrdilo odpojení. Přístup můžeš odebrat v nastavení ChatGPT.'
                  : data.reason === 'permission'
                    ? 'Účet nepovolil použití tarifu.'
                    : data.reason === 'catalog'
                      ? 'Nepodařilo se načíst model pro obrázky.'
                      : data.reason === 'expired'
                        ? 'Přihlášení vypršelo.'
                        : data.reason === 'login_expired'
                          ? 'Přihlašovací okno vypršelo. Otevři nové tlačítkem níže.'
                          : data.reason
                            ? 'Přihlášení se nezdařilo. Zkus to znovu.'
                            : null,
        );
      })
      .catch((err) => {
        if (active) {
          setStatus(cloudError(err));
          onPlanAccess('off');
        }
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [owner, attempt, onPlanAccess]);
  useEffect(() => {
    if (!waiting || action) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const data = await mentorStatus(owner, controller.signal);
        if (controller.signal.aborted) return;
        if (data.configured || data.reason || data.waiting === false) {
          setWaiting(false);
          retry((v) => v + 1);
        } else {
          timer = setTimeout(poll, 1600);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        setWaiting(false);
        setStatus(cloudError(error));
      }
    }
    timer = setTimeout(poll, 1600);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [waiting, owner, action]);
  async function connect(mode: 'login' | 'logout') {
    if (desktop) {
      if (mode === 'logout' || hasMac(owner)) {
        disconnectMac(owner);
        onPlanAccess('off');
        if (chat) setChat(false, true);
        return;
      }
      const controller = new AbortController();
      work.current = controller;
      setAction(true);
      setStatus('Potvrď propojení v okně Astry na Macu.');
      try {
        await linkReplay('mentor', controller.signal, owner);
        retry((v) => v + 1);
      } catch (error) {
        if (!controller.signal.aborted)
          setStatus(error instanceof Error ? error.message : 'Spojení se nepodařilo.');
      } finally {
        setAction(false);
      }
      return;
    }
    const popup = mode === 'login' ? window.open('about:blank', '_blank') : null;
    if (mode === 'login' && !popup) {
      setResult('Povol otevření přihlašovacího okna a zkus to znovu.');
      return;
    }
    if (popup) popup.opener = null;
    const controller = new AbortController();
    work.current = controller;
    setResult('');
    setAction(true);
    try {
      const url = await planAction(owner, mode, controller.signal);
      if (controller.signal.aborted) return;
      if (url && popup) {
        popup.location.replace(url);
        setWaiting(true);
      } else {
        onPlanAccess('off');
        setWaiting(false);
        retry((v) => v + 1);
        if (chat) setChat(false, true);
      }
    } catch (error) {
      popup?.close();
      setResult(cloudError(error));
    } finally {
      setAction(false);
    }
  }
  async function verifyReflection() {
    if (action || status !== '' || !plan) return;
    const controller = new AbortController();
    work.current = controller;
    setAction(true);
    setResult('Ověřuji rozbor fiktivního vstupu…');
    const timer = setTimeout(() => controller.abort('timeout'), 65000);
    try {
      const raw = await askChatGPT(owner, reflectionPrompt, exampleReflection(), controller.signal, () => {});
      if (controller.signal.aborted) return;
      const parsed = parseReflection(raw);
      setResult(
        parsed
          ? ['Ověřeno přes ChatGPT · fiktivní obchod', parsed.summary, parsed.question]
              .filter(Boolean)
              .join('\n')
          : 'ChatGPT odpověděl, ale rozbor se nepodařilo načíst. Zkus test znovu.',
      );
    } catch (error) {
      if (controller.signal.reason === 'timeout') setResult('Čas pro test vypršel.');
      else if (!controller.signal.aborted) setResult(cloudError(error));
    } finally {
      clearTimeout(timer);
      if (work.current === controller) work.current = null;
      setAction(false);
    }
  }
  async function verifyImage() {
    if (!share) return;
    const current = capture();
    setSight(current);
    setCopyStatus('');
    if (!current?.image) {
      setResult('Snímek není dostupný. Zkus obnovit náhled.');
      return;
    }
    const controller = new AbortController();
    work.current = controller;
    setAction(true);
    setResult('Ověřuji snímek…');
    try {
      const answer = await checkChartImage(owner, current, controller.signal, setResult);
      if (!controller.signal.aborted) setResult(answer);
    } catch (err) {
      if (!controller.signal.aborted) setResult(cloudError(err));
    } finally {
      setAction(false);
    }
  }
  async function shareLocally(save: boolean) {
    if (!share || action) return;
    setAction(true);
    setCopyStatus('');
    setResult('');
    try {
      const current = await exportChart(capture, save, setSight);
      if (!current) {
        setCopyStatus('Snímek není dostupný. Obnov náhled grafu.');
        return;
      }
      setCopyStatus(
        save
          ? 'Přilož uložený obrázek do hlasového chatu v ChatGPT.'
          : 'Graf z ' + clock(current.time) + ' je ve schránce. Vlož ho do chatu přes ⌘V nebo Ctrl+V.',
      );
    } catch {
      setDownload(true);
      setCopyStatus(save ? 'Obrázek se nepodařilo uložit.' : 'Schránka není dostupná. Můžeš uložit PNG.');
    } finally {
      setAction(false);
    }
  }
  // Read once on opening, explicit refresh or consent change, never on audio deltas.
  const refresh = React.useEffectEvent(() => setSight(capture()));
  useEffect(() => {
    setResult('');
    setCopyStatus('');
    refresh();
  }, [attempt, share, examples, status, playbook.shareChat, playbook.pending]);
  return (
    <div className="rm-settings rm-cloud">
      <div className="rm-section-head">
        <button aria-label={backLabel} onClick={close}>
          <ChevronLeft size={17} />
        </button>
        <strong>{plan ? 'ChatGPT · tarif' : 'ChatGPT a hlas'}</strong>
        <button disabled={action} aria-label="Obnovit náhled a připojení" onClick={() => retry((v) => v + 1)}>
          <RefreshCw size={15} />
        </button>
      </div>
      {plan && status === '' && <PlanWelcome />}
      <div className="rm-screen">
        {sight?.image && (
          <button
            className="rm-preview"
            aria-label={zoom ? 'Zmenšit snímek' : 'Zvětšit snímek'}
            aria-expanded={zoom}
            onClick={() => setZoom((v) => !v)}
          >
            <img alt="Náhled aktivního grafu pro Mentora" src={sight.image} />
            <span>{zoom ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</span>
          </button>
        )}
        <div>
          <strong>
            <Image size={14} /> {sight?.market ?? 'Data Replaye'} {sight?.frame}{' '}
            {sight && '· ' + clock(sight.time)}
          </strong>
          <small>
            {sight
              ? (sight.reason ?? 'Kresby ' + sight.drawings) + ' · Změny příkazů ' + sight.decisions
              : 'Obnov náhled po změně času.'}
          </small>
        </div>
      </div>
      <label className="rm-image-opt">
        <input
          type="checkbox"
          disabled={action}
          checked={share}
          onChange={(e) => setShare(e.target.checked)}
        />
        Přikládat snímek aktivního grafu
      </label>
      {plan && (
        <>
          <div className="rm-cloud-actions">
            <button disabled={action || !share} onClick={() => shareLocally(download)}>
              {download ? <Download size={15} /> : <Copy size={15} />}
              {download ? 'Uložit PNG' : 'Kopírovat graf'}
            </button>
            <button onClick={() => window.open('https://chatgpt.com/', '_blank', 'noopener,noreferrer')}>
              <ExternalLink size={15} /> Otevřít ChatGPT
            </button>
          </div>
          <small role="status">
            {!share
              ? 'Pro kopírování grafu zapni přikládání snímku.'
              : copyStatus ||
                (download
                  ? 'Ulož PNG a přilož ho do hlasového chatu v ChatGPT.'
                  : 'Pro hlas bez klíče vlož snímek do hlasového chatu v ChatGPT. Po změně grafu zkopíruj nový snímek.')}
          </small>
        </>
      )}
      <small>
        {plan
          ? 'Modelové dotazy využívají tarif ChatGPT nebo jeho kredity podle nastavení účtu.'
          : plan === false
            ? 'API se účtuje zvlášť.'
            : 'Náhled je místní.'}{' '}
        V běžném chatu může OpenAI dostat svíčky, kresby, plán, rozhodnutí a část chatu. Snímek zahrnuje i
        text v grafu. U rozboru označené svíčky nebo původní ceny příkazu se pozdější snímek nepřikládá.
      </small>
      {plan && (
        <details className="rm-review">
          <summary>Využití tarifu a kredity pro hlas</summary>
          <small className="rm-billing">
            Přímý hovor v Replayi vyžaduje Realtime API a klíč na serveru. Pokud máš nárok na API kredity z
            Pro, můžeš je uplatnit ve fakturaci ChatGPT. Zůstatek ověř u propojené organizace.
            <ManagePlanUsage />
            <a
              className="rm-plan-usage"
              href="https://chatgpt.com/settings/billing"
              target="_blank"
              rel="noopener noreferrer"
            >
              Fakturace ChatGPT <ExternalLink size={11} />
            </a>
            <a
              className="rm-plan-usage"
              href="https://platform.openai.com/settings/organization/billing/credit-grants"
              target="_blank"
              rel="noopener noreferrer"
            >
              Připsané API kredity <ExternalLink size={11} />
            </a>
          </small>
        </details>
      )}
      {(status !== null || waiting) && (
        <div className="rm-status" role="status" data-ready={status === ''}>
          {status === '' ? (
            <>
              <Check size={15} /> {plan ? 'Připojeno · ' + model : 'Klíč je nastavený'}
            </>
          ) : waiting ? (
            'Čekám na přihlášení v novém okně…'
          ) : (
            (status ?? 'Ověřuji nastavení serveru…')
          )}
        </div>
      )}
      {plan ? (
        <>
          {status !== '' && renewable && !waiting && status !== undefined ? (
            <div className="rm-cloud-actions">
              <button disabled={action} onClick={() => retry((v) => v + 1)}>
                Obnovit připojení
              </button>
              <button disabled={action} onClick={() => connect('logout')}>
                {desktop ? 'Odpojit tuto kartu' : 'Odpojit ChatGPT'}
              </button>
            </div>
          ) : status !== '' ? (
            <div className="rm-cloud-actions">
              <button
                className="rm-primary"
                disabled={action || status === undefined}
                onClick={() => connect('login')}
              >
                {desktop
                  ? hasMac(owner)
                    ? 'Odpojit Astru na Macu'
                    : 'Připojit Astru na Macu'
                  : waiting
                    ? 'Zkusit přihlášení znovu'
                    : 'Pokračovat s ChatGPT'}
              </button>
            </div>
          ) : (
            <>
              <label className="rm-image-opt">
                <input
                  type="checkbox"
                  checked={examples}
                  disabled={action}
                  onChange={(e) => setExamples(e.target.checked)}
                />{' '}
                Přidat příklady z tohoto replaye
              </label>
              <small>Jen pro tento pokus. Přidá až pět důvodů označených jako Tento replay.</small>
              {model === 'gpt-6.3-astra' && playbook.ready && playbook.share && (
                <>
                  <label className="rm-image-opt">
                    <input
                      type="checkbox"
                      checked={playbook.shareChat}
                      disabled={action || !!playbook.pending}
                      onChange={(e) => void playbook.setShareChat(e.target.checked)}
                    />
                    Používat Playbook v chatu
                  </label>
                  <small>
                    Uloží volbu i pro další pokusy se stejnou strategií. Do chatu s Astrou přidá popis
                    strategie a výběr až čtyř situací. V místním replayi může přidat souhrn úspěšnosti z
                    dřívějších dnů stejné strategie.
                  </small>
                </>
              )}
              {playbook.error && <small role="alert">{playbook.error}</small>}
              {model === 'gpt-6.3-astra' && (
                <>
                  <button disabled={action} onClick={verifyReflection}>
                    Ověřit rozbor nanečisto
                  </button>
                  <small>
                    Jeden dotaz z limitu ChatGPT s fiktivním obchodem. Žádné osobní zápisy, snímky ani změny
                    Playbooku.
                  </small>
                </>
              )}
              <small>
                Test snímku načte aktivní graf a odešle ho se symbolem a časem kurzoru. Seznam kreseb, plán a
                chat vynechá.
              </small>
              <div className="rm-cloud-actions">
                <button
                  className="rm-primary"
                  disabled={action || !share || !sight?.image}
                  onClick={verifyImage}
                >
                  <Image size={15} /> Ověřit snímek
                </button>
                <button disabled={action || (!chat && !sight)} onClick={() => setChat(!chat)}>
                  {chat ? 'Vypnout ChatGPT' : 'Zapnout ChatGPT'}
                </button>
              </div>
              <small>
                {renewable
                  ? 'Přihlášení se při používání obnovuje jen za běhu místního serveru.'
                  : 'Po vypršení přístupu se přihlas znovu.'}
              </small>
              <button disabled={action} onClick={() => connect('logout')}>
                {desktop ? 'Odpojit tuto kartu' : 'Odpojit ChatGPT'}
              </button>
            </>
          )}
          {result && (
            <div
              role="status"
              style={{ whiteSpace: 'pre-wrap', padding: 10, background: 'var(--wash)', borderRadius: 12 }}
            >
              <MentorAnswer text={result} />
            </div>
          )}
        </>
      ) : plan === false ? (
        <>
          {' '}
          <div className="rm-cloud-actions">
            <button disabled={!chat && (status !== '' || !sight)} onClick={() => setChat(!chat)}>
              <Sparkles size={16} /> {chat ? 'Vypnout ChatGPT' : 'Zapnout ChatGPT'}
            </button>
            <button className="rm-primary" disabled={inCall || status !== '' || !sight} onClick={call}>
              <Mic size={16} /> {inCall ? 'Probíhá hovor' : 'Zahájit hovor'}
            </button>
          </div>
          <small>
            Hovor sdílí zvuk mikrofonu. Odpovídá hlas AI. Po sbalení hovor pokračuje, graf se aktualizuje s
            každou otázkou. Přepis se ukládá do chatu.
          </small>
        </>
      ) : null}
      <details>
        <summary>Přesná data pro textový dotaz</summary>
        <pre>{sight && JSON.stringify(JSON.parse(sight.context), null, 2)}</pre>
      </details>
    </div>
  );
}

const label = {
  connecting: 'Připojuji…',
  listening: 'Poslouchám',
  user: 'Mluvíš',
  thinking: 'Přemýšlím',
  speaking: 'Mluvím',
};
export function CallBar({
  voice,
  muted,
  mute,
  hangUp,
  meter,
}: {
  voice: VoiceUI;
  muted: boolean;
  mute: () => void;
  hangUp: () => void;
  meter: React.RefObject<HTMLDivElement | null>;
}) {
  const action = muted ? 'Zapnout mikrofon' : 'Ztlumit mikrofon';
  return (
    <div ref={meter} className="rm-call" data-snapshot-hide="">
      <span className="rm-meter" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        <i />
      </span>
      <div role="status">
        <strong>{muted && voice.phase === 'listening' ? 'Ztlumeno' : label[voice.phase]}</strong>
        <small title={voice.reason}>
          {voice.image == null
            ? voice.noInputTranscript
              ? 'Bez přepisu otázek'
              : 'AI hlas'
            : voice.image
              ? 'Graf přiložen'
              : 'Jen data'}
        </small>
      </div>
      <button aria-label={action} title={action} aria-pressed={muted} onClick={mute}>
        {muted ? <MicOff size={16} /> : <Mic size={16} />}
      </button>
      <button className="rm-end" aria-label="Ukončit hovor" title="Ukončit hovor" onClick={() => hangUp()}>
        <PhoneOff size={16} />
      </button>
    </div>
  );
}
