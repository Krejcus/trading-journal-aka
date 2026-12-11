/**
 * Cíle měsíce (inspirace: cíle v TradeZella, procesní cíle v Edgewonk).
 * P&L cíl s tempem + procesní cíle počítané z deníku. Hodnoty cílů jsou jen
 * v localStorage tohoto zařízení (klíč s verzí a scope). Čistě zobrazovací —
 * nic tady neblokuje ani neautorizuje obchod.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useDayTick } from './useDayTick';
import { Flag, Pencil, Check, X, CircleCheck, CircleAlert } from 'lucide-react';
import type { Trade } from '../../types';
import { computeMonthlyGoals, daysWord, loadMonthlyGoals, localDay, saveMonthlyGoals, GOAL_FALLBACKS, type MonthlyGoalSettings, type ProcessGoal } from '../../lib/monthlyGoals';
import { Shell, fmtMoney } from './EdgeWidgets';
import { nTrades } from '../../lib/czPlural';

type Theme = 'dark' | 'light' | 'oled';

const POS = 'text-emerald-700 dark:text-emerald-400';
const NEG = 'text-rose-600 dark:text-rose-400';
const WARN = 'text-amber-700 dark:text-amber-400';
const MONTHS = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];
const usd = (n: number) => `$${Math.round(Math.abs(n)).toLocaleString('en-US')}`;
const shortDay = (day: string) => { const [, m, d] = day.split('-').map(Number); return `${d}. ${m}.`; };

const Bar: React.FC<{ value: number; marker?: number; tone: 'pos' | 'warn' | 'neg' | 'idle'; label: string }> = ({ value, marker, tone, label }) => {
  const color = tone === 'pos' ? 'bg-emerald-500' : tone === 'warn' ? 'bg-amber-500' : tone === 'neg' ? 'bg-rose-500' : 'bg-slate-400/60';
  return (
    <div className="relative h-2 w-full rounded-full bg-slate-500/15 dark:bg-white/[0.07] overflow-visible" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
      <div className={`h-full rounded-full transition-[width] duration-500 ${color}`} style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
      {marker !== undefined && marker > 0 && marker < 1 && (
        <div className="absolute -top-1 h-4 w-0.5 rounded bg-[var(--text-primary)] opacity-60" style={{ left: `${marker * 100}%` }} title="Kde bys měl být podle uplynulých obchodních dní" />
      )}
    </div>
  );
};

const goalText = (g: ProcessGoal) => g.unit === 'dny'
  ? `${g.kept} z ${g.total} ${daysWord(g.total)}`
  : g.total ? `${Math.round(g.progress * 100)} % (${g.kept}/${g.total})` : 'bez údajů';

const goalHint = (g: ProcessGoal) => {
  if (!g.total) return g.unit === 'dny' ? 'Tento měsíc zatím žádný obchodní den.' : 'U obchodů tohoto měsíce chybí údaj „podle plánu“ (dodržení plánu / validní obchod).';
  if (g.unit === 'obchody') return `Cíl ${Math.round(g.goal * 100)} %. Mimo plán: ${nTrades(g.missed.length)}.`;
  return g.missed.length ? `Porušeno: ${g.missed.map(shortDay).join(', ')}` : 'Zatím každý obchodní den v pořádku.';
};

/** Číslo s textovým rozpracováním: pole jde vymazat a přepsat, platná hodnota (> 0) se propíše hned. */
const NumInput: React.FC<{ value: number | null; disabled: boolean; label: string; step: number; onChange: (v: number | null) => void }> = ({ value, disabled, label, step, onChange }) => {
  const [text, setText] = useState(value == null ? '' : String(value));
  useEffect(() => { setText(prev => (Number(prev) === value ? prev : value == null ? '' : String(value))); }, [value]);
  return (
    <input type="number" min={1} step={step} inputMode="numeric" disabled={disabled} value={text} aria-label={label}
      onChange={e => { setText(e.target.value); const n = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(n) && n > 0) onChange(n); }}
      onBlur={() => { const n = Number(text); if (text === '' || !Number.isFinite(n) || n <= 0) setText(value == null ? '' : String(value)); }}
      className="w-20 rounded-lg border border-[var(--border-subtle)] bg-white/[0.04] px-2 py-1 text-right tabular-nums text-[12px] text-[var(--text-primary)] outline-none hover:border-slate-400/50 focus:border-violet-500/60 focus-visible:ring-2 focus-visible:ring-violet-500/30 disabled:opacity-40 disabled:cursor-not-allowed" />
  );
};

const NumField: React.FC<{ label: string; prefix?: string; suffix?: string; value: number | null; fallback: number; onChange: (v: number | null) => void; step?: number }> = ({ label, prefix, suffix, value, fallback, onChange, step = 1 }) => (
  <label className="flex items-center gap-2 text-[11.5px] text-[var(--text-primary)] min-w-0">
    <input type="checkbox" checked={value !== null} onChange={e => onChange(e.target.checked ? fallback : null)} className="h-3.5 w-3.5 accent-violet-600 shrink-0 cursor-pointer" aria-label={`Zapnout: ${label}`} />
    <span className="flex-1 min-w-0 truncate">{label}</span>
    <span className="flex items-center gap-1 shrink-0">
      {/* Pevné sloty pro $ a % drží všechna pole v jednom sloupci. */}
      <span aria-hidden className="w-2 text-right text-[var(--text-secondary)]">{prefix}</span>
      <NumInput step={step} disabled={value === null} value={value} label={label} onChange={onChange} />
      <span aria-hidden className="w-3 text-[var(--text-secondary)]">{suffix}</span>
    </span>
  </label>
);

const MonthlyGoalsWidgetView: React.FC<{ trades: Trade[]; theme: Theme; scope?: string }> = ({ trades, scope = 'live' }) => {
  const [settings, setSettings] = useState<MonthlyGoalSettings>(() => loadMonthlyGoals(scope));
  const [draft, setDraft] = useState<MonthlyGoalSettings | null>(null);
  useEffect(() => { setSettings(loadMonthlyGoals(scope)); setDraft(null); }, [scope]);

  const tick = useDayTick(); // tempo „za obchodní den“ se má po půlnoci přepočítat
  const now = new Date();
  const month = localDay(now).slice(0, 7);
  const r = useMemo(() => computeMonthlyGoals(trades, settings, month), [trades, settings, month, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const monthLabel = MONTHS[now.getMonth()];

  const save = () => { if (!draft) return; saveMonthlyGoals(scope, draft); setSettings(draft); setDraft(null); };
  const edit = (patch: Partial<MonthlyGoalSettings>) => setDraft(d => ({ ...(d ?? settings), ...patch }));

  const right = draft ? (
    <div className="flex items-center gap-1">
      <button type="button" onClick={save} aria-label="Uložit cíle" title="Uložit cíle" className="grid h-7 w-7 place-items-center rounded-lg bg-violet-600 text-white hover:bg-violet-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/50"><Check size={14} aria-hidden /></button>
      <button type="button" onClick={() => setDraft(null)} aria-label="Zrušit úpravy" title="Zrušit úpravy" className="grid h-7 w-7 place-items-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-slate-500/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/50"><X size={14} aria-hidden /></button>
    </div>
  ) : (
    <div className="flex items-center gap-2">
      <span className="text-[11px] font-bold text-[var(--text-secondary)] capitalize">{monthLabel}</span>
      <button type="button" onClick={() => setDraft(settings)} aria-label="Upravit cíle" title="Upravit cíle" className="grid h-7 w-7 place-items-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-slate-500/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/50"><Pencil size={13} aria-hidden /></button>
    </div>
  );

  const p = r.pnl;
  const pnlTone = !p ? 'idle' : p.reached || p.onPace ? 'pos' : p.net < 0 ? 'neg' : 'warn';

  return (
    <Shell title="Cíle měsíce" icon={<Flag size={16} className="text-violet-600 dark:text-violet-400" />} right={right}
      info="P&L cíl měsíce s tempem a procesní cíle (denní ztráta, rizikové vzorce, počet obchodů, obchody podle plánu) spočítané z tvého deníku. Obchodní dny = po–pá. Kopie obchodu na víc účtech = jeden obchod, nevzaté obchody se nepočítají. Hodnoty cílů se ukládají jen v tomto prohlížeči. Jen přehled — nic neblokuje.">
      <div className="flex-1 min-h-0 overflow-y-auto pr-1">
        {draft ? (
          <div className="flex flex-col gap-2">
            <div className="text-[10px] uppercase tracking-wider font-bold text-[var(--text-secondary)]">Nastav cíle (zaškrtnutím zapneš / vypneš)</div>
            <NumField label="P&L cíl měsíce" prefix="$" value={draft.pnlTarget} fallback={GOAL_FALLBACKS.pnlTarget} step={100} onChange={v => edit({ pnlTarget: v })} />
            <NumField label="Max. denní ztráta" prefix="$" value={draft.dailyLossLimit} fallback={GOAL_FALLBACKS.dailyLossLimit} step={50} onChange={v => edit({ dailyLossLimit: v })} />
            <NumField label="Nejvýš obchodů za den" value={draft.maxTradesPerDay} fallback={GOAL_FALLBACKS.maxTradesPerDay} onChange={v => edit({ maxTradesPerDay: v === null ? null : Math.max(1, Math.round(v)) })} />
            <NumField label="Obchody podle plánu" suffix="%" value={draft.planPct} fallback={GOAL_FALLBACKS.planPct} step={5} onChange={v => edit({ planPct: v === null ? null : Math.min(100, v) })} />
            <label className="flex items-center gap-2 text-[11.5px] text-[var(--text-primary)] cursor-pointer">
              <input type="checkbox" checked={draft.cleanDays} onChange={e => edit({ cleanDays: e.target.checked })} className="h-3.5 w-3.5 accent-violet-600 shrink-0 cursor-pointer" />
              Dny bez rizikového vzorce (revenge, tilt, overtrading)
            </label>
            <div className="flex gap-2 pt-1">
              <button type="button" onClick={save} className="rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-[12px] font-bold px-3 py-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/50">Uložit</button>
              <button type="button" onClick={() => setDraft(null)} className="rounded-xl border border-[var(--border-subtle)] hover:bg-slate-500/10 text-[12px] font-semibold text-[var(--text-primary)] px-3 py-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/50">Zrušit</button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {p ? (
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-white/[0.02] px-3 py-2.5">
                <div className="flex items-baseline justify-between gap-2 flex-wrap">
                  <div className="text-[9.5px] uppercase tracking-wider font-bold text-[var(--text-secondary)]">P&L cíl</div>
                  <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">{Math.round(p.progress * 100)} % z {usd(p.target)}</div>
                </div>
                <div className={`text-[22px] font-black tabular-nums leading-tight ${p.net >= 0 ? POS : NEG}`}>{fmtMoney(p.net)}</div>
                <div className="mt-1.5"><Bar value={p.progress} marker={p.expected / p.target} tone={pnlTone} label="Plnění P&L cíle" /></div>
                <div className={`mt-1.5 text-[11.5px] font-semibold ${p.reached ? POS : p.onPace ? POS : WARN}`}>
                  {p.reached ? 'Cíl splněný — chraň zisk, zbytek měsíce není povinný.'
                    : p.remainingDays === 0 ? `Měsíc končí, chybí ${usd(p.target - p.net)}.`
                    : `${p.onPace ? 'Na tempu' : 'Pod tempem'}: potřebuješ ~${usd(p.neededPerDay)} za obchodní den (zbývá ${p.remainingDays} ${daysWord(p.remainingDays)}).`}
                </div>
              </div>
            ) : (
              <div className="text-[11.5px] text-[var(--text-secondary)]">
                P&L cíl zatím nemáš — nastav ho tužkou vpravo nahoře. Měsíc zatím <span className={`font-bold tabular-nums ${r.net >= 0 ? POS : NEG}`}>{fmtMoney(r.net)}</span>.
              </div>
            )}

            {r.process.length > 0 && (
              <div className="grid grid-cols-1 @md:grid-cols-2 gap-1.5">
                {r.process.map(g => {
                  const empty = g.total === 0;
                  const tone = empty ? 'idle' : g.met ? 'pos' : g.unit === 'obchody' && g.progress >= g.goal * 0.85 ? 'warn' : g.progress >= 0.7 ? 'warn' : 'neg';
                  return (
                    <div key={g.id} className="rounded-2xl border border-[var(--border-subtle)] bg-white/[0.02] px-2.5 py-2 min-w-0 transition-colors hover:border-slate-400/40" title={goalHint(g)}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[11.5px] font-bold text-[var(--text-primary)] truncate">{g.label}</div>
                        {!empty && (g.met ? <CircleCheck size={14} className={`shrink-0 ${POS}`} aria-label="Plní se" /> : <CircleAlert size={14} className={`shrink-0 ${tone === 'warn' ? WARN : NEG}`} aria-label="Neplní se" />)}
                      </div>
                      <div className="flex items-baseline justify-between gap-2 text-[10.5px]">
                        <span className="text-[var(--text-secondary)] truncate">{g.rule}</span>
                        <span className="font-bold tabular-nums text-[var(--text-primary)] shrink-0">{goalText(g)}</span>
                      </div>
                      <div className="mt-1.5"><Bar value={g.progress} marker={g.unit === 'obchody' ? g.goal : undefined} tone={tone} label={g.label} /></div>
                    </div>
                  );
                })}
              </div>
            )}
            {!p && !r.process.length && <div className="text-[12px] text-[var(--text-secondary)]">Žádný cíl není zapnutý — nastav ho tužkou vpravo nahoře.</div>}
            {r.trades === 0 && (p || r.process.length > 0) && <div className="text-[11px] text-[var(--text-secondary)]">Tento měsíc zatím bez obchodů.</div>}
          </div>
        )}
      </div>
    </Shell>
  );
};

export const MonthlyGoalsWidget = React.memo(MonthlyGoalsWidgetView);
export default MonthlyGoalsWidget;
