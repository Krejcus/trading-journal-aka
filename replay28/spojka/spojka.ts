// Malá místní stránka jen pro stav modelu (Claude, nebo přihlášení k ChatGPT) a povolení webové karty.
// Na rozdíl od build-personal.sh nepotřebuje soukromý archiv z mentor-lab-v27
// a ničeho z jeho dat v prohlížeči se nedotýká.
import { chartOrigin, receiveChart } from '../../services/replayMac';
import { runMacSession } from '../../services/replayMacHost';

type Status = { configured?: boolean; agent?: boolean; waiting?: boolean; model?: string; reason?: string };
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const login = el<HTMLButtonElement>('login'), allow = el<HTMLButtonElement>('allow'), leave = el<HTMLButtonElement>('leave');
const pairing = location.hash === '#pripojit';
let state: Status | undefined, offer: MessagePort | undefined, stop: (() => void) | undefined, ended = false, checking = false, forever = false;

async function call(mode: 'status' | 'login' | 'logout') {
  const response = await fetch('/api/ai/replay-mentor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode }), cache: 'no-store', redirect: 'error' });
  if (!response.ok) throw Error('server');
  return response.json();
}
const note = (text: string) => { el('note').textContent = text; };

const reasons: Record<string, string> = {
  permission: 'ChatGPT nepovolil použití tarifu.',
  catalog: 'ChatGPT nevrátil dostupný model.',
  renewal: 'Připojení se obnovuje. Počkej chvíli.',
};
function draw() {
  const ready = !!state?.configured;
  el('status').textContent = forever ? 'Připojeno natrvalo. Toto okno můžeš zavřít.'
    : ended ? 'Karta je odpojená. Toto okno můžeš zavřít.'
    : stop ? 'Propojeno s Replayem.'
    : !state ? 'Ověřuji připojení…'
    : state.agent ? 'Mentor běží na Claudovi z tvého předplatného.'
    : ready ? `Připojeno přes tarif ChatGPT · ${state.model ?? ''}`
    : state.waiting ? 'Čekám na dokončení přihlášení v ChatGPT.'
    : state.reason ? reasons[state.reason] ?? 'Přihlášení se nepodařilo dokončit. Zkus to znovu.'
    : 'Claude není přihlášený. Pro mentora s Claudem zavři okno Terminálu a spusť Astru znovu, nebo pokračuj s ChatGPT.';
  login.hidden = ended || !state || ready;
  login.textContent = state?.waiting ? 'Zkusit přihlášení znovu' : 'Pokračovat s ChatGPT';
  allow.hidden = !pairing || ended || !!stop || !ready;
  allow.disabled = !offer;
  leave.hidden = pairing || !ready || !!state?.agent;
  el('hint').textContent = ended || forever ? ''
    : stop ? 'Vrať se k AlphaTrade. Když se prohlížeč zeptá na přístup k aplikacím na tomto zařízení, povol ho a okno se samo zavře. Jinak ho nech otevřené.'
    : pairing ? 'AlphaTrade v tomhle prohlížeči bude moct posílat dotazy mentora přes tvůj tarif, i příště bez ptaní. Přihlašovací údaje nedostane. Zrušíš to tlačítkem Odpojit v AlphaTrade.'
    : ready ? 'Teď v AlphaTrade otevři backtest a v panelu Astra klikni na Připojit.'
    : 'Přihlášení platí, dokud běží okno Terminálu.';
}
async function refresh() {
  if (checking) return;
  checking = true;
  try {
    state = await call('status');
    if (stop && !state?.configured) stop();
  } catch { note('Místní server neodpovídá. Zkontroluj, že běží okno Terminálu.'); }
  finally { checking = false; draw(); }
}

login.onclick = async () => {
  // Okno se musí otevřít hned při kliknutí, jinak ho prohlížeč zablokuje.
  const popup = window.open('about:blank', '_blank');
  if (!popup) return note('Povol přihlašovací okno a zkus to znovu.');
  popup.opener = null;
  note('');
  try {
    const url = new URL((await call('login')).url);
    if (url.origin !== 'https://auth.openai.com') throw Error('login');
    popup.location.replace(url.href);
  } catch { popup.close(); note('Přihlášení nejde spustit. Zkus to znovu.'); }
  void refresh();
};
leave.onclick = async () => { await call('logout').catch(() => note('Odpojení se nepovedlo. Zkus to znovu.')); void refresh(); };
/** Klíč pro trvalé připojení. Bez Clauda ho server nevydá a karta pojede přes tohle okno jako dřív. */
const permanentKey = () => fetch('/web/povolit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', cache: 'no-store', redirect: 'error' })
  .then(async response => (response.ok ? (await response.json()).key as string : undefined), () => undefined);
allow.onclick = async () => {
  const port = offer;
  if (!port || allow.disabled) return;
  allow.disabled = true;
  const key = state?.agent ? await permanentKey() : undefined;
  if (ended || stop) return;
  stop = runMacSession(port, () => { stop = undefined; ended = true; draw(); }, note, key, () => { forever = true; draw(); window.close(); });
  draw();
};
if (pairing) {
  const waiting = receiveChart('mentor', (port, label) => {
    offer = port;
    port.onmessage = ({ data }) => { if (data?.type === 'close') { ended = true; draw(); } };
    addEventListener('pagehide', () => { port.postMessage({ type: 'close' }); port.close(); }, { once: true });
    el('card').textContent = `Webová karta ${new URL(chartOrigin).hostname} · ${label}`;
    el('card').hidden = false;
    draw();
  });
  if (!waiting) note('Spojení začni v AlphaTrade: panel Astra → Připojit.');
}
addEventListener('hashchange', () => location.reload());
addEventListener('focus', () => void refresh());
setInterval(() => void refresh(), 2500);
void refresh();
