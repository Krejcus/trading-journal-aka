// Zobrazení stavu pravidel dne (čip v hlavičce LIVE a panel). JEN zobrazení (INV-UI-03): co smí projít, rozhoduje
// služba těsně před zápisem; appka nic nepovoluje ani neblokuje podle tohoto výpočtu.
import type { RiskStatus, RiskWindow } from '../../services/rithmic/riskRules';

export type RiskTone = 'ok' | 'warn' | 'danger' | 'info' | 'muted';
export const RISK_TONE_COLOR: Record<RiskTone, string> = { ok: '#34d399', warn: '#fbbf24', danger: '#fb7185', info: '#38bdf8', muted: '#94a3b8' };
/** Stav starší než tohle se ukazuje jako neznámý. */
export const RISK_FRESH_MS = 15_000;

export interface RiskChipView {
  tone: RiskTone;
  /** Krátký text v čipu („$480“, „2:41“, „Pauza 16:28“, „Okno 15:30“, „Zamčeno“). */
  short: string;
  title: string;
  reason: string;
  blocked: boolean;
  /** Podíl vyčerpané denní ztráty 0–100 (kroužek). */
  pct: number;
  /** Účet, ke kterému se čísla vztahují. */
  account: RiskStatus['accounts'][number] | null;
}

export const pragueTime = (at: number) => new Intl.DateTimeFormat('cs-CZ', { timeZone: 'Europe/Prague', hour: '2-digit', minute: '2-digit' }).format(new Date(at));
export const usd = (value: number) => `${value < 0 ? '−' : ''}$${Math.abs(Math.round(value)).toLocaleString('cs-CZ')}`;
export const mmss = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Pohled čipu pro účet grafu. `now` = hodiny appky (odpočet cooldownu mezi zprávami služby). */
export function riskChipView(risk: { status: RiskStatus; at: number } | null, account: string | null, now: number): RiskChipView {
  if (!risk || now - risk.at > RISK_FRESH_MS) {
    return { tone: 'muted', short: 'Risk ?', title: 'Stav pravidel není známý', reason: 'Služba na Macu teď neposílá stav pravidel. Vstupy hlídá služba i tak; nic se tu nepovoluje.', blocked: false, pct: 0, account: null };
  }
  const s = risk.status;
  // Hodiny služby: odpočty počítáme od jejího času posunutého o to, kolik uběhlo od přijetí.
  const at = s.now + (now - risk.at);
  const acc = s.accounts.find((item) => item.account === account) ?? s.accounts.find((item) => item.counts) ?? s.accounts[0] ?? null;
  const limit = s.rules.dailyLossUsd;
  const loss = acc?.lossUsd ?? null;
  const pct = s.rules.enabled && limit > 0 && loss !== null ? Math.min(100, (loss / limit) * 100) : 0;
  if (s.locked) return { tone: 'danger', short: 'Zamčeno', title: 'Den zamčený', reason: `${s.locked.reason}. Platí do konce session, zavřít a posouvat SL/TP jde.`, blocked: true, pct: 100, account: acc };
  if (!s.rules.enabled) return { tone: 'muted', short: 'Risk vyp.', title: 'Pravidla dne jsou vypnutá', reason: 'Hlídá se jen ruční zámek dne. Zapni je v Pravidlech.', blocked: false, pct: 0, account: acc };
  if (s.pause && s.pause.until > at) return { tone: 'warn', short: `Pauza ${pragueTime(s.pause.until)}`, title: `Pauza do ${pragueTime(s.pause.until)}`, reason: `${s.pause.reason}. Po pauze se obchod povolí sám.`, blocked: true, pct, account: acc };
  if (acc?.cooldownUntil && acc.cooldownUntil > at) return { tone: 'warn', short: mmss(acc.cooldownUntil - at), title: 'Cooldown', reason: `Další vstup za ${mmss(acc.cooldownUntil - at)}. SL, TP a zavření fungují.`, blocked: true, pct, account: acc };
  const problem = acc?.problem ?? null;
  if (problem) {
    const out = s.rules.windows.on && !s.window.current;
    return { tone: out ? 'info' : 'danger', short: out ? (s.window.next ? `Okno ${s.window.next.from}` : 'Konec') : 'Stop', title: out ? 'Mimo obchodní okno' : 'Nové vstupy stojí', reason: problem, blocked: true, pct, account: acc };
  }
  const left = limit > 0 && loss !== null ? limit - loss : null;
  const near = left !== null && left <= limit * 0.25;
  return {
    tone: near ? 'warn' : 'ok', short: left !== null ? usd(left) : 'OK', title: near ? 'Blízko denního limitu' : 'Obchod povolen',
    reason: `${s.window.current ? `${s.window.current.name} do ${s.window.current.to}. ` : ''}${left !== null ? `Do denního limitu zbývá ${usd(left)}.` : 'Denní limit ztráty je vypnutý.'}`,
    blocked: false, pct, account: acc,
  };
}

export const windowColor = (list: RiskWindow[], id: string) => ['#818cf8', '#22d3ee', '#f472b6', '#a3e635'][Math.max(0, list.findIndex((w) => w.id === id)) % 4];

/** Zbytek vlastního denního limitu účtu (pro čáru v grafu); null = limit vypnutý, neznámý nebo starý stav. */
export function riskLimitLeft(risk: { status: RiskStatus; at: number } | null, account: string | null, now: number): number | null {
  if (!risk || now - risk.at > RISK_FRESH_MS) return null;
  const s = risk.status;
  if (!s.rules.enabled || s.rules.dailyLossUsd <= 0) return null;
  const acc = s.accounts.find((item) => item.account === account);
  if (!acc || acc.lossUsd === null) return null;
  return Math.max(0, Math.round(s.rules.dailyLossUsd - acc.lossUsd));
}
