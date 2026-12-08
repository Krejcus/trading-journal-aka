import React, { useEffect, useMemo, useState } from 'react';
import { Timer, X } from 'lucide-react';
import type { Account } from '../types';
import { calculatePositionMetrics, normalizePositionSettings, type PositionDrawing } from '../services/chartPositionDrawing';
import { evaluateMissedTrade, missedTradeRecord, MISSED_TRADE_REASONS, type MissedTradeCandle } from '../lib/missedTrade';

const ACCOUNT_KEY = 'at:missed-trade:account';
const SETUPS_KEY = 'at:missed-trade:setups';

const readLocal = (key: string): string | null => { try { return window.localStorage.getItem(key); } catch { return null; } };
const writeLocal = (key: string, value: string) => { try { window.localStorage.setItem(key, value); } catch { /* jen pohodlí */ } };
const recentSetups = (): string[] => {
  try { const list = JSON.parse(readLocal(SETUPS_KEY) ?? '[]'); return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string').slice(0, 6) : []; }
  catch { return []; }
};

const fmtR = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(1)}R`;
const fmtUsd = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}$${Math.abs(Math.round(value)).toLocaleString('cs-CZ')}`;
const fmtTime = (unixSeconds: number) => new Date(unixSeconds * 1000).toLocaleString('cs-CZ', { timeZone: 'Europe/Prague', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtPrice = (value: number) => value.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Nevzatý obchod z position boxu: appka ze svíček dopočítá SL/TP, Filip doplní popis a obchod se uloží do deníku
 * jako `Missed` (oddělený od skutečných výsledků). Snímek grafu s boxem se uloží sám. Nic se neodesílá brokerovi.
 */
export default function MissedTradeDialog({ drawing, instrument, candles, isDark, capture, onClose, onSaved }: {
  drawing: PositionDrawing;
  instrument: string;
  candles: readonly MissedTradeCandle[];
  isDark: boolean;
  /** Snímek grafu (PNG data URL); chyba snímku uložení nezastaví. */
  capture: () => Promise<string>;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const settings = normalizePositionSettings(drawing.style.position);
  const metrics = calculatePositionMetrics(drawing);
  const setup = useMemo(() => ({
    direction: drawing.tool === 'ShortPosition' ? 'Short' as const : 'Long' as const,
    entry: drawing.points[0]?.price ?? NaN,
    target: drawing.points[1]?.price ?? NaN,
    stop: drawing.points[2]?.price ?? NaN,
    entryTime: drawing.points[0]?.time ?? NaN,
  }), [drawing]);
  const evaluation = useMemo(() => evaluateMissedTrade(setup, candles), [setup, candles]);
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [accountId, setAccountId] = useState<string>(() => readLocal(ACCOUNT_KEY) ?? '');
  const [quantity, setQuantity] = useState(() => Math.max(1, Math.round(metrics?.quantity ?? 1)));
  const [signal, setSignal] = useState('');
  const [setups] = useState(recentSetups);
  const [reason, setReason] = useState<string>(MISSED_TRADE_REASONS[0]);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [shot, setShot] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void import('../services/storageService').then(({ storageService }) => storageService.getAccounts()).then(list => {
      if (!alive) return;
      const active = list.filter(account => account.status !== 'Archived');
      setAccounts(active);
      setAccountId(current => (active.some(account => account.id === current) ? current : active[0]?.id ?? ''));
    }).catch(() => { if (alive) setAccounts([]); });
    // Snímek hned (box je vidět tak, jak ho Filip nakreslil); dialog na něm není.
    capture().then(url => { if (alive) setShot(url); }, () => { /* bez snímku */ });
    return () => { alive = false; };
  }, [capture]);

  const usdPerPoint = quantity * settings.pointValue;
  const done = evaluation.kind === 'tp' || evaluation.kind === 'sl' ? evaluation : null;
  const blocker = evaluation.kind === 'invalid' ? evaluation.reason
    : evaluation.kind === 'unfilled' ? 'Cena na vstup za boxem nedošla — nevzatý obchod nevznikl.'
      : evaluation.kind === 'open' ? 'Cena zatím nedošla na SL ani TP. Ulož ho, až dojde.'
        : !accountId ? 'Vyber účet.' : null;

  const save = async () => {
    if (!done || blocker || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const { storageService } = await import('../services/storageService');
      const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const screenshot = shot ? await storageService.uploadScreenshot(shot, `${id}_missed`).catch(() => undefined) : undefined;
      const trade = missedTradeRecord({
        id, accountId, instrument, setup, result: done, quantity, pointValue: settings.pointValue,
        signal: signal.trim(), reason, notes: notes.trim(), screenshot,
      });
      const saved = await storageService.saveTrades([trade], { insertOnly: true });
      if (!saved.length) throw new Error('Obchod se neuložil.');
      writeLocal(ACCOUNT_KEY, accountId);
      if (signal.trim()) writeLocal(SETUPS_KEY, JSON.stringify([signal.trim(), ...setups.filter(item => item !== signal.trim())].slice(0, 6)));
      onSaved(`Nevzatý obchod uložen · ${fmtR(done.r)} · ${fmtUsd(done.points * usdPerPoint)} (kdyby)`);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Uložení se nepovedlo.');
      setBusy(false);
    }
  };

  const panel = isDark ? 'bg-[#0f1420] text-slate-100 border-white/10' : 'bg-white text-slate-900 border-slate-200';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const tile = isDark ? 'bg-white/5' : 'bg-slate-100';
  const chip = (on: boolean) => `min-h-8 rounded-full border px-3 text-[12.5px] font-semibold transition-colors ${on
    ? 'border-blue-500 bg-blue-500/15 text-blue-500'
    : isDark ? 'border-white/10 text-slate-300 hover:bg-white/5' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`;
  const input = `w-full rounded-lg border px-2.5 py-2 text-[14px] outline-none focus:border-blue-500 ${isDark ? 'border-white/10 bg-white/5' : 'border-slate-200 bg-slate-50'}`;
  const resultClass = done?.kind === 'tp' ? 'text-emerald-500' : done?.kind === 'sl' ? 'text-rose-500' : 'text-blue-500';

  return (
    <div data-snapshot-hide data-chart-overlay-menu className="absolute inset-0 z-[720] flex items-start justify-center overflow-y-auto bg-black/30 p-3 sm:items-center"
      onPointerDown={event => { event.stopPropagation(); if (event.target === event.currentTarget) onClose(); }}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}
      onWheel={event => event.stopPropagation()}>
      <section role="dialog" aria-label="Nevzatý obchod" className={`w-[400px] max-w-full rounded-2xl border p-4 shadow-2xl ${panel}`}>
        <header className="flex items-center gap-2">
          <Timer size={16} className="text-blue-500" />
          <h2 className="text-[15px] font-bold">Nevzatý obchod</h2>
          <button type="button" onClick={onClose} className={`ml-auto flex h-8 w-8 items-center justify-center rounded-lg ${isDark ? 'hover:bg-white/10' : 'hover:bg-slate-100'}`} aria-label="Zavřít"><X size={16} /></button>
        </header>
        <p className={`mt-0.5 text-[12.5px] ${muted}`}>
          {setup.direction} {instrument} · vstup {fmtPrice(setup.entry)} · SL {fmtPrice(setup.stop)} · TP {fmtPrice(setup.target)}
        </p>

        {done ? (
          <div className="mt-3 grid grid-cols-2 gap-2 text-[12px]">
            <div className={`rounded-lg p-2 ${tile}`}><div className={muted}>Výsledek (spočítaný)</div><div className={`text-[15px] font-bold tabular-nums ${resultClass}`}>{fmtR(done.r)} · {fmtUsd(done.points * usdPerPoint)}</div></div>
            <div className={`rounded-lg p-2 ${tile}`}><div className={muted}>{done.kind === 'tp' ? 'Došlo do TP' : 'Došlo do SL'}</div><div className="text-[15px] font-bold tabular-nums">{fmtTime(done.exitAt)}</div></div>
            <div className={`rounded-lg p-2 ${tile}`}><div className={muted}>Nejvíc v plusu</div><div className="text-[15px] font-bold tabular-nums text-emerald-500">{fmtR(done.mfePoints / Math.abs(setup.entry - setup.stop))}</div></div>
            <div className={`rounded-lg p-2 ${tile}`}><div className={muted}>Nejvíc v minusu</div><div className="text-[15px] font-bold tabular-nums text-rose-500">{fmtR(done.maePoints / Math.abs(setup.entry - setup.stop))}</div></div>
            {done.ambiguous && <p className="col-span-2 text-[11.5px] text-amber-500">SL i TP mohly padnout v jedné svíčce — počítám opatrně.</p>}
          </div>
        ) : <p className="mt-3 rounded-lg bg-blue-500/10 p-2.5 text-[12.5px] text-blue-500">{blocker}</p>}

        <label className={`mt-3 block text-[12px] font-semibold ${muted}`}>Setup
          <input className={`${input} mt-1`} value={signal} onChange={event => setSignal(event.target.value)} placeholder="např. ORB, pullback…" maxLength={80} />
        </label>
        {setups.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1.5">{setups.map(item => <button key={item} type="button" className={chip(signal === item)} onClick={() => setSignal(item)}>{item}</button>)}</div>}

        <div className={`mt-3 text-[12px] font-semibold ${muted}`}>Proč jsi ho nevzal</div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">{MISSED_TRADE_REASONS.map(item => <button key={item} type="button" className={chip(reason === item)} onClick={() => setReason(item)}>{item}</button>)}</div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <label className={`block text-[12px] font-semibold ${muted}`}>Kontrakty
            <input className={`${input} mt-1 tabular-nums`} type="number" min={1} max={100} value={quantity}
              onChange={event => setQuantity(Math.max(1, Math.min(100, Math.round(Number(event.target.value) || 1))))} />
          </label>
          <label className={`block text-[12px] font-semibold ${muted}`}>Účet
            <select className={`${input} mt-1`} value={accountId} onChange={event => setAccountId(event.target.value)} disabled={!accounts}>
              {!accounts && <option value="">Načítám…</option>}
              {accounts?.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
            </select>
          </label>
        </div>

        <label className={`mt-3 block text-[12px] font-semibold ${muted}`}>Poznámka
          <textarea className={`${input} mt-1 min-h-[60px] resize-y`} value={notes} onChange={event => setNotes(event.target.value)} maxLength={4000} />
        </label>

        {shot && <img src={shot} alt="Snímek grafu s boxem" className={`mt-3 w-full rounded-lg border ${isDark ? 'border-white/10' : 'border-slate-200'}`} />}
        <p className={`mt-2 text-[11.5px] ${muted}`}>Do skutečného P&amp;L, kalendáře ani limitů se nepočítá. Výsledek je bez poplatků.</p>
        {problem && <p className="mt-2 text-[12px] text-rose-500">{problem}</p>}
        <button type="button" onClick={() => { void save(); }} disabled={Boolean(blocker) || busy}
          className="mt-3 h-10 w-full rounded-xl bg-blue-600 text-[14px] font-bold text-white disabled:cursor-not-allowed disabled:opacity-40">
          {busy ? 'Ukládám…' : 'Uložit nevzatý obchod'}
        </button>
      </section>
    </div>
  );
}
