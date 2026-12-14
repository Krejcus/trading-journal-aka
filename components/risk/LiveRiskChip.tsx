// Čip pravidel dne v hlavičce LIVE (telefon i PC) a panel, který z něj vyroste liquid glass animací (GlassPopover,
// opening 'morph'). JEN zobrazení a příkazy pravidlům (uložit, zamknout den) — o vstupech rozhoduje služba (INV-UI-03).
// Zámek dne posílá službě `risk-lock-day`; odemknout nejde.
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { GlassPopover, GlassPopoverContent, GlassPopoverTrigger } from '../liquid-glass/glass-popover';
import { GlassSlideToConfirm } from '../liquid-glass/glass-slide-to-confirm';
import type { RiskStatus } from '../../services/rithmic/riskRules';
import { RISK_TONE_COLOR, minutesOf, mmss, pragueTime, riskChipView, usd, windowColor, type RiskChipView } from './riskView';
import RiskRulesSheet from './RiskRulesSheet';

type Risk = { status: RiskStatus; at: number } | null;
type SendRisk = (command: { op: 'risk-status' | 'risk-set' | 'risk-lock-day' } & Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;

export function useClock(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), ms); return () => window.clearInterval(timer); }, [ms]);
  return now;
}

/** Kroužek s podílem (vyčerpaná ztráta, obchody…). */
export function RiskRing({ pct, color, size = 40, stroke = 4.5 }: { pct: number; color: string; size?: number; stroke?: number }) {
  const r = (size - stroke) / 2 - 0.5, c = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pct));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0 -rotate-90" aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeOpacity=".14" strokeWidth={stroke} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${(c * p) / 100} ${c}`} style={{ transition: 'stroke-dasharray .6s cubic-bezier(.2,.8,.2,1)' }} />
    </svg>
  );
}

/** Okna dne na časové ose 7–23 h se značkou „teď“ (pražský čas služby). */
export function RiskWindowsTimeline({ status, nowMinutes, onSelect, selected }: { status: RiskStatus; nowMinutes: number; onSelect?: (id: string) => void; selected?: string }) {
  const list = status.rules.windows.list;
  const from = 7 * 60, to = 23 * 60;
  const pct = (m: number) => ((Math.min(to, Math.max(from, m)) - from) / (to - from)) * 100;
  const hours: number[] = []; for (let h = 8; h <= 22; h += 2) hours.push(h);
  return (
    <div className="select-none">
      <div className="relative h-[30px] overflow-hidden rounded-xl bg-black/[.06] dark:bg-white/[.07]">
        {list.map((w) => {
          const a = minutesOf(w.from), b = minutesOf(w.to), col = windowColor(list, w.id), past = b <= nowMinutes;
          return (
            <button type="button" key={w.id} disabled={!onSelect} onClick={() => onSelect?.(w.id)} title={`${w.name} ${w.from}–${w.to}`}
              className="absolute inset-y-[3px] flex items-center overflow-hidden rounded-[9px] px-2 text-left text-[11px] font-bold text-white"
              style={{ left: `${pct(a)}%`, width: `${pct(b) - pct(a)}%`, opacity: w.on && status.rules.windows.on ? (past ? 0.5 : 1) : 0.35,
                background: `linear-gradient(180deg, ${col}, ${col}cc)`, boxShadow: selected === w.id ? '0 0 0 2px currentColor' : undefined }}>
              <span className="truncate">{w.name}</span>
            </button>
          );
        })}
        <div className="pointer-events-none absolute inset-y-0 w-[2px] rounded-full bg-neutral-900 dark:bg-white" style={{ left: `calc(${pct(nowMinutes)}% - 1px)` }} />
      </div>
      <div className="relative mt-1 h-4 text-[10.5px] tabular-nums opacity-55">
        {hours.map((h) => <span key={h} className="absolute -translate-x-1/2" style={{ left: `${pct(h * 60)}%` }}>{h}:00</span>)}
      </div>
    </div>
  );
}

function Gauge({ label, value, sub, pct, color }: { label: string; value: string; sub: string; pct: number; color: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-2xl bg-black/[.05] p-2.5 dark:bg-white/[.06]">
      <RiskRing pct={pct} color={color} />
      <div className="min-w-0 leading-tight">
        <div className="truncate text-[11px] font-semibold opacity-60">{label}</div>
        <div className="truncate text-[16px] font-bold tabular-nums">{value}</div>
        <div className="truncate text-[11px] opacity-55">{sub}</div>
      </div>
    </div>
  );
}

const meterColor = (p: number) => (p >= 100 ? '#fb7185' : p >= 75 ? '#f59e0b' : '#818cf8');

function RiskPanel({ view, risk, now, onLock, onRules }: { view: RiskChipView; risk: Risk; now: number; onLock: () => Promise<void>; onRules: () => void }) {
  const s = risk?.status ?? null;
  const at = s ? s.now + (now - risk!.at) : now;
  const acc = view.account;
  const r = s?.rules;
  return (
    <div className="flex w-[min(380px,calc(100vw-56px))] flex-col gap-3">
      <div className="flex items-start gap-3">
        <span className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ background: RISK_TONE_COLOR[view.tone], boxShadow: `0 0 12px ${RISK_TONE_COLOR[view.tone]}` }} />
        <div className="min-w-0 flex-1">
          <div className="text-[17px] font-bold tracking-tight">{view.title}</div>
          <div className="mt-0.5 text-[13.5px] leading-snug opacity-70">{view.reason}</div>
        </div>
      </div>
      {s?.notice && <div className="rounded-2xl bg-amber-500/12 px-3.5 py-2.5 text-[13px] font-medium text-amber-700 ring-1 ring-amber-500/30 dark:text-amber-200">{s.notice}</div>}
      {acc?.cooldownUntil && acc.cooldownUntil > at && r && (
        <div className="h-1.5 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
          <div className="h-full rounded-full bg-indigo-400 transition-[width] duration-1000 ease-linear" style={{ width: `${Math.min(100, ((acc.cooldownUntil - at) / (r.cooldown.minutes * 2 * 60_000)) * 100)}%` }} />
        </div>
      )}
      {s && r && acc && (
        <div className="grid grid-cols-2 gap-2">
          <Gauge label="Ztráta dne" value={acc.lossUsd === null ? '?' : usd(-acc.lossUsd)} sub={r.dailyLossUsd > 0 ? `limit ${usd(r.dailyLossUsd)}` : 'limit vypnutý'} pct={view.pct} color={meterColor(view.pct)} />
          <Gauge label="Obchody" value={r.maxTrades > 0 ? `${acc.trades} / ${r.maxTrades}` : String(acc.trades)} sub={r.maxTradesPerWindow ? 'v okně' : 'za den'} pct={r.maxTrades > 0 ? (acc.trades / r.maxTrades) * 100 : 0} color={meterColor(r.maxTrades > 0 ? (acc.trades / r.maxTrades) * 100 : 0)} />
          <Gauge label="Ztráty v řadě" value={r.losingStreak > 0 ? `${acc.streak} / ${r.losingStreak}` : String(acc.streak)} sub={r.losingStreak > 0 ? (r.losingStreakAction.kind === 'pause' ? `pak pauza ${r.losingStreakAction.minutes} min` : 'pak zámek dne') : 'vypnuto'} pct={r.losingStreak > 0 ? (acc.streak / r.losingStreak) * 100 : 0} color={meterColor(r.losingStreak > 0 ? (acc.streak / r.losingStreak) * 100 : 0)} />
          <Gauge label="Cooldown" value={acc.cooldownUntil && acc.cooldownUntil > at ? mmss(acc.cooldownUntil - at) : 'volno'} sub={r.cooldown.on ? `${r.cooldown.minutes} min ${r.cooldown.when === 'loss' ? 'po ztrátě' : 'po obchodu'}` : 'vypnutý'} pct={acc.cooldownUntil && acc.cooldownUntil > at ? 100 : 0} color="#818cf8" />
        </div>
      )}
      {s && r?.windows.on && (
        <div>
          <div className="mb-1.5 flex items-baseline justify-between text-[13px]"><span className="font-semibold opacity-70">Okna dnes</span>
            <span className="tabular-nums opacity-60">{s.window.current ? `${s.window.current.name} do ${s.window.current.to}` : s.window.next ? `další ${s.window.next.name} ${s.window.next.from}` : 'konec'}</span></div>
          <RiskWindowsTimeline status={s} nowMinutes={s.window.minutes} />
        </div>
      )}
      {s && s.accounts.length > 1 && (
        <div className="flex flex-col gap-1.5">
          <div className="text-[13px] font-semibold opacity-70">Účty · do MLL</div>
          {s.accounts.map((item) => {
            const left = item.mllLeftUsd, own = r?.accounts[item.account];
            const warn = left !== null && own && own.mllBufferUsd > 0 && left < own.mllBufferUsd * 1.5;
            return (
              <div key={item.account} className="flex items-center gap-3 text-[13px]">
                <span className="w-[120px] shrink-0 truncate font-semibold" title={item.account}>{item.account}</span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-black/10 dark:bg-white/10"><span className="block h-full rounded-full" style={{ width: `${left === null ? 0 : Math.min(100, (left / 2500) * 100)}%`, background: warn ? '#f59e0b' : '#c084fc' }} /></span>
                <span className={`w-[64px] shrink-0 text-right font-bold tabular-nums ${warn ? 'text-amber-500 dark:text-amber-300' : ''}`}>{left === null ? '?' : usd(left)}</span>
              </div>
            );
          })}
          {s.accounts.some((item) => !item.counts) && <div className="text-[11.5px] opacity-50">Kopie followerů se do obchodů dne nepočítají.</div>}
        </div>
      )}
      {s && (s.locked
        ? <div className="rounded-2xl bg-rose-500/12 px-4 py-3 text-center text-[13.5px] font-semibold text-rose-600 ring-1 ring-rose-500/30 dark:text-rose-300">Den je zamčený do konce session ({pragueTime(s.sessionEnd)})</div>
        : <>
          <GlassSlideToConfirm pendingLabel="Zamykám den" successLabel="Den zamčený" errorLabel="Nezamčeno" onConfirm={onLock}>Posuň a zamkni den</GlassSlideToConfirm>
          <HoldToLock onLock={onLock} />
        </>)}
      <button type="button" onClick={onRules} className="mx-auto h-10 rounded-full bg-black/[.06] px-5 text-[14px] font-semibold active:scale-[.98] dark:bg-white/10">Upravit pravidla a okna</button>
    </div>
  );
}

/**
 * Záloha posuvníku: podržet 1,5 s. Posuvník tahem nemusí jít všude (aplikace s vlastním gestem přes stránku,
 * zpráva Filipa 14. 12.); podržení je jen klepnutí, které nic nezachytí. Pustit dřív = nic.
 */
function HoldToLock({ onLock }: { onLock: () => Promise<void> }) {
  const [progress, setProgress] = useState(0);
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const timer = React.useRef<number | null>(null);
  const start = React.useRef(0);
  const stop = () => { if (timer.current !== null) cancelAnimationFrame(timer.current); timer.current = null; if (state === 'idle') setProgress(0); };
  const tick = () => {
    const p = Math.min(1, (performance.now() - start.current) / 1500);
    setProgress(p);
    if (p >= 1) { timer.current = null; setState('busy'); onLock().catch(() => setState('error')); return; }
    timer.current = requestAnimationFrame(tick);
  };
  return (
    <button type="button" disabled={state === 'busy'}
      onPointerDown={(e) => { e.preventDefault(); if (state === 'busy') return; setState('idle'); start.current = performance.now(); timer.current = requestAnimationFrame(tick); }}
      onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onContextMenu={(e) => e.preventDefault()}
      className="relative -mt-1 h-9 select-none overflow-hidden rounded-full text-[12.5px] font-semibold opacity-80 [-webkit-touch-callout:none] [-webkit-user-select:none]" style={{ touchAction: 'none' }}>
      <span className="absolute inset-y-0 left-0 bg-rose-500/25" style={{ width: `${progress * 100}%` }} />
      <span className="relative">{state === 'busy' ? 'Zamykám den…' : state === 'error' ? 'Nezamčeno — zkus znovu' : 'nebo podrž tady 1,5 s'}</span>
    </button>
  );
}

/** Telefon: v čipu jen to nejnutnější (zámek = jen ikona, okno/pauza = čas, jinak zbytek limitu nebo odpočet). */
function compactShort(view: RiskChipView): string {
  if (view.tone === 'danger' && view.short === 'Zamčeno') return '';
  return view.short.replace(/^Okno /, '').replace(/^Pauza /, '').replace(/^Risk vyp\.$/, 'vyp.').replace(/^Risk \?$/, '?');
}

/** Čip + panel. `account` = účet grafu (jeho čísla). */
export default function LiveRiskChip({ risk, account, sendRisk, compact = false }: { risk: Risk; account: string | null; sendRisk: SendRisk; compact?: boolean }) {
  const now = useClock(1000);
  const view = riskChipView(risk, account, now);
  const [open, setOpen] = useState(false);
  const [rules, setRules] = useState(false);
  const [lockError, setLockError] = useState<string | null>(null);
  const col = RISK_TONE_COLOR[view.tone];
  // Panel vyrůstá z čipu; v úzké obrazovce prohlížeč při tom posouval LIVE do strany (kontejner je o pár px širší
  // než telefon). Vodorovný posun předků se během animace vrací na původní hodnotu.
  const chipRef = React.useRef<HTMLSpanElement>(null);
  useEffect(() => {
    // Jen předci s overflow hidden/clip (uživatel je posouvat nemůže, posouvá je jen prohlížeč při otevírání).
    const scrollers: Array<[HTMLElement, number]> = [];
    for (let el = chipRef.current?.parentElement ?? null; el; el = el.parentElement) {
      const x = getComputedStyle(el).overflowX;
      if (x === 'hidden' || x === 'clip') scrollers.push([el, el.scrollLeft]);
    }
    const keep = (event: Event) => { const hit = scrollers.find(([el]) => el === event.target); if (hit && hit[0].scrollLeft !== hit[1]) hit[0].scrollLeft = hit[1]; };
    for (const [el] of scrollers) el.addEventListener('scroll', keep, { passive: true });
    return () => { for (const [el] of scrollers) el.removeEventListener('scroll', keep); };
  }, []);
  const lock = async () => {
    const out = await sendRisk({ op: 'risk-lock-day' });
    if (!out.ok) { setLockError(out.error ?? 'Zámek se nepodařilo poslat.'); throw new Error(out.error); }
    setLockError(null);
  };
  return (
    <>
      <GlassPopover open={open} onOpenChange={setOpen} from="bottom">
        <GlassPopoverTrigger aria-label={`Risk: ${view.title}`} data-live-risk-chip={view.tone}
          className={`!h-8 !gap-1 !pl-1 !font-extrabold tabular-nums ${compact ? (compactShort(view) ? '!pr-2 !text-[11.5px]' : '!pr-1') : '!pr-2.5 !text-[12.5px]'}`}>
          <span ref={chipRef} className="relative grid size-6 place-items-center" style={{ color: col }}>
            <span className="absolute inset-0"><RiskRing pct={view.pct} color={col} size={24} stroke={3} /></span>
            {view.blocked
              ? <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
              : <span className="size-1.5 rounded-full bg-current" />}
          </span>
          {(() => { const text = compact ? compactShort(view) : view.short; return text ? <span className={compact ? 'max-w-[56px] truncate' : ''} style={{ color: col }}>{text}</span> : null; })()}
        </GlassPopoverTrigger>
        <GlassPopoverContent over="edge" side="bottom" align="end" className="!w-auto" initialFocus="none" finalFocus="none">
          <RiskPanel view={view} risk={risk} now={now} onLock={lock} onRules={() => { setOpen(false); setRules(true); }} />
          {lockError && <div className="rounded-xl bg-rose-500/12 px-3 py-2 text-[12.5px] font-semibold text-rose-600 dark:text-rose-300">{lockError}</div>}
        </GlassPopoverContent>
      </GlassPopover>
      {rules && risk && createPortal(<RiskRulesSheet risk={risk} sendRisk={sendRisk} onClose={() => setRules(false)} />, document.body)}
    </>
  );
}
