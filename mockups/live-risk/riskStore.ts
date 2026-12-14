// Ukázka (14. 12.): stav pravidel dne a limitů pro náhled LIVE. Jen v prohlížeči, smyšlená data, nic se neposílá.
// Ve skutečné appce bude tohle hodnotit služba na Macu (risk brána před vstupem); obrazovka jen zobrazuje.

export type Win = { id: number; name: string; from: string; to: string };
export interface RiskSettings {
  limit: number; limitAction: 'pause' | 'lock';
  streak: number; streakAction: 'pause' | 'lock'; pauseMin: number;
  maxTrades: number;
  coolOn: boolean; coolWhen: 'all' | 'loss'; coolMin: number; coolDouble: boolean;
  wins: Win[]; lockAfterLast: boolean; news: boolean;
  manual: boolean;
}
export interface RiskDay { pnl: number; trades: number; streak: number; mllLeft: number; coolUntil: number | null; pauseUntil: number | null; locked: string | null; lastLossAt: number | null }
export type RiskMode = 'ok' | 'cool' | 'pause' | 'lock' | 'window';
export interface RiskView { mode: RiskMode; title: string; sub: string; reason: string | null; left: number; settings: RiskSettings; day: RiskDay; now: number; current: Win | null; next: Win | null }

const pad = (n: number) => String(n).padStart(2, '0');
const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const mins = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const round5 = (m: number) => Math.round(m / 5) * 5;
const at = (m: number) => { const d = new Date(); d.setHours(Math.floor(m / 60) % 24, m % 60, 0, 0); return hm(d); };

// Ukázková okna kolem „teď", ať jde náhled vyzkoušet kdykoli (u Filipa reálně 15:30–17:00 a 19:30–21:00).
const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
const w1from = Math.max(0, round5(nowMin - 70)), w1to = Math.min(23 * 60 + 55, round5(nowMin + 80));
const w2from = Math.min(23 * 60, w1to + 150), w2to = Math.min(23 * 60 + 55, w2from + 90);

let settings: RiskSettings = {
  limit: 600, limitAction: 'lock', streak: 2, streakAction: 'pause', pauseMin: 20, maxTrades: 6,
  coolOn: true, coolWhen: 'loss', coolMin: 3, coolDouble: true,
  wins: [{ id: 1, name: 'Ranní', from: at(w1from), to: at(w1to) }, { id: 2, name: 'Odpolední', from: at(w2from), to: at(w2to) }],
  lockAfterLast: true, news: true, manual: true,
};
let day: RiskDay = { pnl: -120, trades: 2, streak: 1, mllLeft: 1640, coolUntil: null, pauseUntil: null, locked: null, lastLossAt: null };

const listeners = new Set<() => void>();
let view: RiskView = compute();
function compute(): RiskView {
  const now = Date.now(), m = new Date().getHours() * 60 + new Date().getMinutes();
  const sorted = [...settings.wins].sort((a, b) => mins(a.from) - mins(b.from));
  const current = sorted.find(w => m >= mins(w.from) && m < mins(w.to)) ?? null;
  const next = sorted.find(w => mins(w.from) > m) ?? null;
  const left = Math.max(0, settings.limit + day.pnl);
  const mmss = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };
  let mode: RiskMode = 'ok', title = 'Obchod povolen', sub = current ? `${current.name} okno do ${current.to}` : '', reason: string | null = null;
  if (day.locked) { mode = 'lock'; title = 'Den zamčený'; sub = 'do konce session'; reason = `den je zamčený do konce session (${day.locked})`; }
  else if (!current) { mode = 'window'; title = 'Mimo obchodní okno'; sub = next ? `${next.name} od ${next.from}` : 'dnes už žádné okno'; reason = next ? `mimo obchodní okno, další ${next.name.toLowerCase()} od ${next.from}` : 'dnešní obchodní okna skončila'; }
  else if (day.pauseUntil && day.pauseUntil > now) { mode = 'pause'; title = `Pauza do ${hm(new Date(day.pauseUntil))}`; sub = `${settings.streak} ztráty v řadě · ještě ${mmss(day.pauseUntil - now)}`; reason = `pauza po ${settings.streak} ztrátách v řadě do ${hm(new Date(day.pauseUntil))}`; }
  else if (day.coolUntil && day.coolUntil > now) { mode = 'cool'; title = `Cooldown ${mmss(day.coolUntil - now)}`; sub = 'po ztrátovém obchodu'; reason = `cooldown po ztrátě, ještě ${mmss(day.coolUntil - now)}`; }
  else if (day.trades >= settings.maxTrades) { mode = 'pause'; title = 'Max obchodů dnes'; sub = `${day.trades} z ${settings.maxTrades}`; reason = `dnes už ${day.trades} obchodů z ${settings.maxTrades}`; }
  else if (left <= settings.limit * 0.25) { sub = `zbývá jen $${Math.round(left)} do denního limitu`; }
  return { mode, title, sub, reason, left, settings, day, now, current, next };
}
function emit() { view = compute(); for (const l of [...listeners]) l(); }
setInterval(emit, 1000);

export const risk = {
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  get: () => view,
  setSettings(patch: Partial<RiskSettings>) { settings = { ...settings, ...patch }; emit(); },
  /** Brána před vstupem (ve skutečnosti ve službě): vrací důvod zamítnutí, nebo null. */
  gate(entry: { price: number; stopPrice?: number; quantity: number; pointValue: number }): string | null {
    const v = compute();
    if (v.reason) return `Risk: ${v.reason}.`;
    if (entry.stopPrice !== undefined) {
      const lossAtStop = Math.abs(entry.price - entry.stopPrice) * entry.quantity * entry.pointValue;
      if (lossAtStop > v.left) return `Risk: SL by stál $${Math.round(lossAtStop)}, do denního limitu zbývá $${Math.round(v.left)}. Zmenši SL nebo počet kontraktů.`;
    }
    return null;
  },
  /** Uzavřený obchod → počty, cooldown, pauza, zámek (jako by to spočítala služba). */
  closed(pnl: number) {
    const now = Date.now();
    day = { ...day, pnl: day.pnl + pnl, trades: day.trades + 1, mllLeft: day.mllLeft + Math.min(0, pnl) };
    if (pnl < 0) {
      const streak = day.streak + 1;
      day = { ...day, streak, lastLossAt: now };
      if (settings.coolOn) day.coolUntil = now + settings.coolMin * 60_000 * (settings.coolDouble && streak >= 2 ? 2 : 1);
      if (streak >= settings.streak + 1 || (settings.streakAction === 'lock' && streak >= settings.streak)) day.locked = `${streak} ztráty v řadě`;
      else if (streak >= settings.streak) day.pauseUntil = now + settings.pauseMin * 60_000;
    } else {
      day = { ...day, streak: 0 };
      if (settings.coolOn && settings.coolWhen === 'all') day.coolUntil = now + settings.coolMin * 60_000;
    }
    if (day.pnl <= -settings.limit) day.locked = `denní ztráta ${Math.round(day.pnl)} USD`;
    emit();
  },
  lockNow() { day = { ...day, locked: 'zamkl sis den sám' }; emit(); },
  demo(kind: 'reset' | 'cool' | 'pause' | 'near' | 'lock') {
    const now = Date.now();
    const base: RiskDay = { pnl: -120, trades: 2, streak: 1, mllLeft: 1640, coolUntil: null, pauseUntil: null, locked: null, lastLossAt: null };
    day = kind === 'reset' ? base
      : kind === 'cool' ? { ...base, pnl: -205, trades: 3, coolUntil: now + 164_000 }
      : kind === 'pause' ? { ...base, pnl: -330, trades: 4, streak: 2, pauseUntil: now + 19 * 60_000 }
      : kind === 'near' ? { ...base, pnl: -460, trades: 4, mllLeft: 1300 }
      : { ...base, pnl: -615, trades: 6, streak: 3, locked: 'denní ztráta −615 USD' };
    emit();
  },
};
