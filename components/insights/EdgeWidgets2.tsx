/**
 * Další edge widgety: „Kdy přestat“ (výsledek podle pořadí obchodu a stavu dne),
 * „Rok v obchodech“ (heatmapa dnů) a kalkulačka velikosti pozice.
 * Čistě zobrazovací; kalkulačka jen počítá, nic neodesílá.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { OctagonX, CalendarRange, Calculator, Lightbulb, Crosshair, ArrowLeftRight, ListChecks, Ban, Target, Eye } from 'lucide-react';
import { ResponsiveContainer, ScatterChart, Scatter, XAxis, YAxis, Tooltip, ReferenceLine, Cell } from 'recharts';
import type { Trade } from '../../types';
import { DATA_RULE_MIN_TRADES, EXCURSION_MIN_SAMPLE, excursionAnalysis, periodComparison, personalRules, type DataRuleTone, type PeriodStats, stopRuleAnalysis, yearGrid, type ExcursionPoint, type StopRuleRow } from '../../lib/edgeInsights';
import { pointValueUsd } from '../../services/futuresContractSpecs';
import { Shell, fmtMoney } from './EdgeWidgets';
import { nTrades, plural } from '../../lib/czPlural';
import { usePersistentChoice } from './usePersistentChoice';

type Theme = 'dark' | 'light' | 'oled';

/** Přepínač (segmented control) ve stylu ostatních edge widgetů. */
const Segmented = <T extends string | number>({ value, options, onChange }: { value: T; options: readonly (readonly [T, string, string?])[]; onChange: (v: T) => void }) => (
  <div className="flex rounded-xl border border-[var(--border-subtle)] p-0.5 text-[11px] font-semibold">
    {options.map(([id, label, hint]) => (
      <button type="button" key={String(id)} onClick={() => onChange(id)} aria-pressed={value === id} title={hint}
        className={`px-2 py-0.5 rounded-lg whitespace-nowrap transition-colors ${value === id ? 'bg-slate-500/20 text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-slate-500/10'}`}>{label}</button>
    ))}
  </div>
);

// ── Kdy přestat ──────────────────────────────────────────────────────────────

const RowBars: React.FC<{ rows: StopRuleRow[] }> = ({ rows }) => {
  const maxAbs = Math.max(1, ...rows.map(r => Math.abs(r.metrics.avg)));
  return (
    <div className="space-y-0.5">
      <div className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1.6fr)_auto] @max-sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] gap-2 px-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
        <span className="truncate" title="Skupina · počet obchodů">Skupina · obch.</span><span className="truncate text-center">− 0 +</span><span className="w-16 text-right" title="Průměrný výsledek jednoho obchodu v USD">Ø $ / obch.</span>
      </div>
      {rows.map(r => {
        const pct = (Math.abs(r.metrics.avg) / maxAbs) * 50;
        const pos = r.metrics.avg >= 0;
        return (
          <div key={r.key} className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1.6fr)_auto] @max-sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] items-center gap-2 rounded-lg px-1.5 py-1 text-[11.5px] transition-colors hover:bg-slate-500/[0.06]" title={`${r.label}: ${nTrades(r.metrics.trades)}, průměr ${fmtMoney(r.metrics.avg)} na obchod`}>
            <span className="truncate text-[var(--text-secondary)]">{r.label} <span>· {r.metrics.trades}</span></span>
            <div className="relative h-2.5 rounded-full bg-slate-500/10">
              <div className="absolute -top-0.5 -bottom-0.5 left-1/2 w-px bg-slate-400/50" />
              <div className="absolute top-0 bottom-0 rounded-full transition-[width,left] duration-300" style={{ left: pos ? '50%' : `${50 - pct}%`, width: `${pct}%`, background: pos ? '#10b981' : '#f43f5e' }} />
            </div>
            <span className={`tabular-nums font-bold w-16 text-right ${pos ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>{fmtMoney(r.metrics.avg)}</span>
          </div>
        );
      })}
    </div>
  );
};

const STOP_VIEWS = ['number', 'streak', 'state'] as const;

const StopRulesWidgetView: React.FC<{ trades: Trade[]; theme: Theme }> = ({ trades }) => {
  const a = useMemo(() => stopRuleAnalysis(trades), [trades]);
  const [view, setView] = usePersistentChoice('stop-rules', STOP_VIEWS, 'number');
  const rows = view === 'number' ? a.byTradeNumber : view === 'streak' ? a.byLossStreak : a.byDayState;
  return (
    <Shell title="Kdy přestat obchodovat" icon={<OctagonX size={16} className="text-rose-600 dark:text-rose-400" />}
      info="Průměrný výsledek obchodu podle toho, kolikátý je v dni, kolik ztrát v řadě mu předcházelo a jestli byl den v zisku nebo ve ztrátě. Z toho vychází návrh denního pravidla. Číslo za popiskem = počet obchodů."
      right={
        <Segmented<typeof view> value={view} onChange={setView} options={[['number', 'Pořadí', 'Kolikátý obchod dne'], ['streak', 'Po ztrátách', 'Kolik ztrát v řadě obchodu předcházelo'], ['state', 'Stav dne', 'Byl den před obchodem v zisku, nebo ve ztrátě?']] as const} />
      }>
      {!rows.length ? <div className="flex-1 flex items-center justify-center text-[12px] text-[var(--text-secondary)]">Zatím žádné obchody.</div> : (
        <>
          <RowBars rows={rows} />
          <div className="mt-auto pt-3">
            {a.suggestion ? (
              <div className="flex items-start gap-2 rounded-2xl border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2 text-[11.5px] leading-snug text-[var(--text-primary)]">
                <Lightbulb size={14} className="text-amber-700 dark:text-amber-400 mt-0.5 shrink-0" /><span>{a.suggestion}</span>
              </div>
            ) : (
              <div className="text-[11px] text-[var(--text-secondary)]">Žádné pořadí ani série ztrát zatím nevychází záporně (min. 8 obchodů na skupinu).</div>
            )}
          </div>
        </>
      )}
    </Shell>
  );
};

// ── Rok v obchodech ──────────────────────────────────────────────────────────

const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const YearHeatmapWidgetView: React.FC<{ trades: Trade[]; theme: Theme; endDay?: string }> = ({ trades, endDay }) => {
  const g = useMemo(() => yearGrid(trades, endDay ?? todayKey(), 53), [trades, endDay]);
  const [hover, setHover] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // Na úzkém displeji se mřížka posouvá: začni u posledních týdnů, ne u prázdného začátku roku.
  useEffect(() => { const el = scroller.current; if (el) el.scrollLeft = el.scrollWidth; }, [g]);
  const cell = hover ? g.cells.find(c => c.day === hover) : undefined;
  const weeks = Math.max(1, ...g.cells.map(c => c.week + 1));
  // Futures se o víkendu skoro neobchodují: víkendové řádky jen když tam něco je.
  const showWeekend = g.cells.some(c => c.weekday >= 5 && c.net !== null);
  const rowsShown = showWeekend ? 7 : 5;
  const visible = showWeekend ? g.cells : g.cells.filter(c => c.weekday < 5);
  const traded = g.cells.filter(c => c.net !== null);
  const green = traded.filter(c => (c.net ?? 0) > 0).length;
  return (
    <Shell title="Rok v obchodech" icon={<CalendarRange size={16} className="text-emerald-700 dark:text-emerald-400" />}
      info="Každý čtvereček je jeden den za posledních 12 měsíců. Zelená = ziskový den, červená = ztrátový, síla barvy = velikost výsledku. Najeď myší pro detail."
      right={<span className="text-[11px] text-[var(--text-secondary)] tabular-nums whitespace-nowrap">{cell ? <>{cell.day.split('-').reverse().join('. ')} · {cell.net === null ? 'bez obchodu' : <><b className={cell.net >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>{fmtMoney(cell.net)}</b> · {cell.trades} obch.</>}</> : <>{traded.length} obchodních dní · <b className="text-emerald-700 dark:text-emerald-400">{green}</b> v zisku</>}</span>}>
      <div ref={scroller} className="flex-1 min-h-[90px] overflow-x-auto overflow-y-hidden">
        <div className="relative grid gap-[3px] pt-4 min-w-[560px] h-full max-h-[150px]" style={{ gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rowsShown}, minmax(0, 1fr))` }}>
          {g.months.map(m => <span key={`${m.week}-${m.label}`} className="absolute top-0 text-[9.5px] text-[var(--text-secondary)]" style={{ left: `${(m.week / weeks) * 100}%` }}>{m.label}</span>)}
          {visible.map(c => {
            const alpha = c.net === null || g.maxAbs === 0 ? 0 : 0.2 + 0.8 * Math.min(1, Math.abs(c.net) / g.maxAbs);
            const bg = c.net === null ? 'rgba(148,163,184,0.10)' : c.net >= 0 ? `rgba(16,185,129,${alpha})` : `rgba(244,63,94,${alpha})`;
            return <div key={c.day} onMouseEnter={() => setHover(c.day)} onMouseLeave={() => setHover(null)} className={`rounded-[3px] transition-transform duration-100 ${c.net !== null ? 'hover:scale-125' : ''} ${hover === c.day ? 'relative z-10 ring-1 ring-slate-400/80' : ''}`} style={{ background: bg, gridRow: c.weekday + 1, gridColumn: c.week + 1 }} />;
          })}
        </div>
      </div>
    </Shell>
  );
};

// ── Kalkulačka velikosti pozice ──────────────────────────────────────────────

const CALC_KEY = 'alphatrade:position-calc:v1';
const SYMBOLS = ['MNQ', 'MES', 'NQ', 'ES', 'M2K', 'MGC', 'GC', 'MCL', 'CL'];

interface CalcState { symbol: string; risk: number; stop: number; rr: number }

function readCalc(): CalcState {
  try {
    const raw = JSON.parse(localStorage.getItem(CALC_KEY) ?? 'null');
    if (raw && typeof raw.symbol === 'string') return { symbol: raw.symbol, risk: Number(raw.risk) || 200, stop: Number(raw.stop) || 20, rr: Number(raw.rr) || 2 };
  } catch { /* poškozený záznam */ }
  return { symbol: 'MNQ', risk: 200, stop: 20, rr: 2 };
}

/** Kolik kontraktů pro dané riziko v $ a stop v bodech (dolů zaokrouhleno, nikdy víc než riziko). */
export function contractsForRisk(riskUsd: number, stopPoints: number, pointValue: number): number {
  if (!(riskUsd > 0) || !(stopPoints > 0) || !(pointValue > 0)) return 0;
  return Math.floor(riskUsd / (stopPoints * pointValue) + 1e-9);
}

const PositionCalcWidgetView: React.FC<{ theme: Theme }> = () => {
  const [s, setS] = useState<CalcState>(readCalc);
  useEffect(() => { try { localStorage.setItem(CALC_KEY, JSON.stringify(s)); } catch { /* soukromý režim */ } }, [s]);
  const pv = pointValueUsd(s.symbol) ?? 0;
  const qty = contractsForRisk(s.risk, s.stop, pv);
  const realRisk = qty * s.stop * pv;
  const target = realRisk * s.rr;
  const input = (label: string, value: number, onChange: (v: number) => void, step: number, suffix: string, hint?: string) => (
    <label className="flex flex-col gap-1 min-w-0" title={hint}>
      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">{label}</span>
      <div className="flex items-center rounded-xl border border-[var(--border-subtle)] bg-white/[0.03] px-2.5 transition-colors hover:border-slate-400/40 focus-within:border-violet-500/50">
        <input type="number" inputMode="decimal" min={0} step={step} value={Number.isFinite(value) ? value : ''} onChange={e => onChange(parseFloat(e.target.value))}
          className="w-full bg-transparent py-1.5 text-[13px] font-bold tabular-nums text-[var(--text-primary)] outline-none" />
        <span className="text-[11px] text-[var(--text-secondary)]">{suffix}</span>
      </div>
    </label>
  );
  return (
    <Shell title="Kalkulačka pozice" icon={<Calculator size={16} className="text-violet-600 dark:text-violet-400" />}
      info="Kolik kontraktů můžeš vzít, aby ztráta na stopu nepřesáhla zvolené riziko. Jen výpočet — nic se neodesílá a nemění se žádné nastavení obchodování.">
      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">Kontrakt</span>
          <select value={s.symbol} onChange={e => setS({ ...s, symbol: e.target.value })} className="rounded-xl border border-[var(--border-subtle)] bg-white/[0.03] px-2.5 py-1.5 text-[13px] font-bold text-[var(--text-primary)] outline-none cursor-pointer transition-colors hover:border-slate-400/40 focus:border-violet-500/50">
            {SYMBOLS.map(sym => <option key={sym} value={sym} className="bg-slate-900">{sym} · ${pointValueUsd(sym)}/bod</option>)}
          </select>
        </label>
        {input('Riziko', s.risk, v => setS({ ...s, risk: v }), 25, '$', 'Kolik jsi ochotný ztratit na stopu (USD)')}
        {input('Stop', s.stop, v => setS({ ...s, stop: v }), 0.25, 'bodů', 'Vzdálenost stopu od vstupu v bodech')}
        {input('Cíl', s.rr, v => setS({ ...s, rr: v }), 0.5, 'R', 'Cíl jako násobek rizika: 2R = zisk dvojnásobku rizika')}
      </div>
      <div className="mt-auto pt-3 grid grid-cols-3 gap-2">
        <div className="rounded-2xl bg-violet-500/10 border border-violet-500/25 px-3 py-2">
          <div className="text-[9.5px] font-bold uppercase tracking-wider text-violet-700 dark:text-violet-300/80">Kontraktů</div>
          <div className="text-2xl font-black tabular-nums text-[var(--text-primary)]" data-testid="calc-qty">{qty}</div>
        </div>
        <div className="rounded-2xl bg-white/[0.03] border border-[var(--border-subtle)] px-3 py-2">
          <div className="text-[9.5px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">Skutečné riziko</div>
          <div className="text-[15px] font-black tabular-nums text-rose-600 dark:text-rose-400">{qty ? `−$${Math.round(realRisk).toLocaleString('en-US')}` : '–'}</div>
        </div>
        <div className="rounded-2xl bg-white/[0.03] border border-[var(--border-subtle)] px-3 py-2">
          <div className="text-[9.5px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">Cíl {String(s.rr).replace('.', ',')}R</div>
          <div className="text-[15px] font-black tabular-nums text-emerald-700 dark:text-emerald-400">{qty ? `+$${Math.round(target).toLocaleString('en-US')}` : '–'}</div>
        </div>
      </div>
      {qty === 0 && pv > 0 && s.stop > 0 && s.risk > 0 && <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-400">Riziko nestačí ani na 1 kontrakt (1 ks = ${Math.round(s.stop * pv).toLocaleString('en-US')}).</p>}
    </Shell>
  );
};

// ── Výstupy a stop (MFE / MAE) ───────────────────────────────────────────────

const fmtR = (v: number | null, digits = 1) => v === null ? '–' : `${v.toFixed(digits).replace('.', ',')}R`;

const ExcursionWidgetView: React.FC<{ trades: Trade[]; theme: Theme; onOpenTrade?: (id: string | number) => void }> = ({ trades, onOpenTrade }) => {
  const a = useMemo(() => excursionAnalysis(trades), [trades]);
  // Graf kreslí nejvýš posledních 600 obchodů (SVG body); statistiky počítají se všemi.
  const plotted = useMemo(() => a.points.slice(-600), [a.points]);
  const stat = (label: string, value: string, hint: string, cls = 'text-[var(--text-primary)]') => (
    <div className="rounded-2xl bg-white/[0.02] border border-[var(--border-subtle)] px-3 py-1.5 min-w-0 cursor-help transition-colors hover:border-slate-400/40" title={hint}>
      <div className="text-[9.5px] uppercase tracking-wider text-[var(--text-secondary)] font-bold truncate">{label}</div>
      <div className={`text-[13px] font-black tabular-nums truncate ${cls}`}>{value}</div>
    </div>
  );
  const tips: string[] = [];
  if (a.captureRatio !== null && a.captureRatio < 0.5 && a.winners >= 5)
    tips.push(`Výherní obchody si berou jen ${Math.round(a.captureRatio * 100)} % pohybu. Zkus část pozice nechat běžet nebo posouvat stop za strukturu.`);
  if (a.losersUp1R.share !== null && a.losersUp1R.share >= 0.25 && a.losersUp1R.count >= 3)
    tips.push(`${a.losersUp1R.count} ${plural(a.losersUp1R.count, 'ztráta byla', 'ztráty byly', 'ztrát bylo')} předtím aspoň 1R v zisku. Pravidlo „po +1R stop na BE nebo částečný výběr“ by je zmírnilo.`);
  if (a.winnersMaeP80 !== null && a.winnersMaeP80 < 0.5 && a.winners >= 8)
    tips.push(`80 % výher nešlo proti tobě víc než ${fmtR(a.winnersMaeP80)}. Stop možná zbytečně široký; ověř na víc datech.`);
  return (
    <Shell title="Výstupy a stop (MFE/MAE)" icon={<Crosshair size={16} className="text-fuchsia-600 dark:text-fuchsia-400" />}
      info="Z grafu víme, kam až cena během obchodu došla ve tvůj prospěch (MFE) a proti tobě (MAE), v R. Bod = obchod: vodorovně jak hluboko šel proti tobě, svisle jak daleko šel do zisku. Zelená výhra, červená ztráta. Klik otevře obchod."
      right={<span className="text-[10.5px] text-[var(--text-secondary)] whitespace-nowrap">{nTrades(a.points.length)} · {Math.round(a.coverage * 100)} % s daty</span>}>
      {a.points.length < EXCURSION_MIN_SAMPLE ? <EmptyNote text={`Zatím málo obchodů s MFE/MAE z grafu (${a.points.length}/${EXCURSION_MIN_SAMPLE}). Doplní se u obchodů z AlphaBridge.`} /> : (
        <>
          <div className="grid grid-cols-2 @md:grid-cols-4 gap-1.5 shrink-0 mb-2">
            {stat('Zachyceno', a.captureRatio === null ? '–' : `${Math.round(a.captureRatio * 100)} %`, 'Medián: kolik z maximálního pohybu ve tvůj prospěch si výherní obchod odnesl.', a.captureRatio !== null && a.captureRatio < 0.5 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400')}
            {stat('Na stole (výhry)', fmtR(a.leftOnTableR), 'Průměr R, které výherní obchody nechaly ležet (MFE − výsledek).')}
            {stat('Ztráty z +1R', a.losersUp1R.share === null ? '–' : a.losersUp1R.count === 0 ? '0' : `${a.losersUp1R.count} · ${Math.round(a.losersUp1R.share * 100)} %`, 'Ztrátové obchody, které byly předtím aspoň 1R v zisku.', a.losersUp1R.count > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-[var(--text-primary)]')}
            {stat('MAE výher P80', fmtR(a.winnersMaeP80), '80 % výherních obchodů nešlo proti pozici víc než tolik R.')}
          </div>
          <div className="mb-1 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-[10.5px] text-[var(--text-secondary)]">
            <span title="Maximum Favorable Excursion: nejvíc, kolik byl obchod v zisku">↑ MFE: do zisku</span>
            <span title="Maximum Adverse Excursion: nejvíc, kolik šel obchod proti tobě">→ MAE: proti tobě</span>
            <span>čárkovaně 1R</span>
            <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" />výhra<span className="ml-1 h-2 w-2 rounded-full bg-rose-500" />ztráta</span>
          </div>
          <div className="flex-1 min-h-[110px]">
            <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
              <ScatterChart margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                <XAxis type="number" dataKey="maeR" name="MAE" tick={{ fontSize: 10, fill: 'var(--text-secondary)' }} tickFormatter={v => `${+Number(v).toFixed(1)}R`} axisLine={false} tickLine={false} domain={[0, (max: number) => Math.max(1, Math.ceil(max))]} allowDecimals={false} />
                <YAxis type="number" dataKey="mfeR" name="MFE" tick={{ fontSize: 10, fill: 'var(--text-secondary)' }} tickFormatter={v => `${+Number(v).toFixed(1)}R`} axisLine={false} tickLine={false} domain={[0, (max: number) => Math.max(1, Math.ceil(max))]} allowDecimals={false} />
                <ReferenceLine y={1} stroke="rgba(148,163,184,0.35)" strokeDasharray="4 4" />
                <ReferenceLine x={1} stroke="rgba(148,163,184,0.35)" strokeDasharray="4 4" />
                <Tooltip cursor={false} content={({ payload }) => {
                  const p = payload?.[0]?.payload as ExcursionPoint | undefined;
                  if (!p) return null;
                  return (
                    <div className="rounded-xl border border-[var(--border-subtle)] px-2.5 py-1.5 text-[11px] shadow-xl" style={{ background: 'color-mix(in srgb, var(--bg-page) 92%, transparent)' }}>
                      <div className={`font-bold ${p.win ? 'text-emerald-700 dark:text-emerald-400' : p.r < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-amber-700 dark:text-amber-400'}`}>Výsledek {fmtR(p.r, 2)}</div>
                      <div className="text-[var(--text-secondary)]">MFE {fmtR(p.mfeR, 2)} · MAE −{fmtR(p.maeR, 2)}</div>
                    </div>
                  );
                }} />
                <Scatter data={plotted} isAnimationActive={false} onClick={(d: { payload?: ExcursionPoint }) => d?.payload && onOpenTrade?.(d.payload.id)} style={{ cursor: onOpenTrade ? 'pointer' : 'default' }}>
                  {plotted.map(p => <Cell key={String(p.id)} fill={p.win ? '#10b981' : p.r < 0 ? '#f43f5e' : '#f59e0b'} fillOpacity={0.75} />)}
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>
          {tips.length > 0 && (
            <div className="mt-2 shrink-0 space-y-1">
              {tips.slice(0, 2).map(t => (
                <div key={t} className="flex items-start gap-1.5 rounded-xl border border-amber-500/25 bg-amber-500/[0.07] px-2.5 py-1.5 text-[11px] leading-snug text-[var(--text-primary)]">
                  <Lightbulb size={12} className="mt-0.5 shrink-0 text-amber-700 dark:text-amber-400" />{t}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Shell>
  );
};

const EmptyNote: React.FC<{ text: string }> = ({ text }) => (
  <div className="flex-1 flex items-center justify-center text-center text-[12px] text-[var(--text-secondary)] px-4">{text}</div>
);

// ── Srovnání období ──────────────────────────────────────────────────────────

const PERIODS = [7, 30, 90] as const;
const PERIOD_KEYS = ['7', '30', '90'] as const;
const sgn = (d: number) => d >= 0 ? '+' : '−';
const dec = (v: number, n: number) => Math.abs(v).toFixed(n).replace('.', ',');
const shortDay = (d: string) => { const [, m, day] = d.split('-'); return `${Number(day)}. ${Number(m)}.`; };

interface CompareRow {
  label: string;
  hint: string;
  pick: (p: PeriodStats) => number | null;
  fmt: (v: number) => string;
  /** Změna se znaménkem a jednotkou (p. b. u procent). */
  fmtDelta: (d: number) => string;
  /** 1 = vyšší je lepší, −1 = nižší je lepší, 0 = neutrální. */
  better: 1 | -1 | 0;
}

const COMPARE_ROWS: CompareRow[] = [
  { label: 'Čistý P&L', hint: 'Součet výsledků (kopie na více účtech jako jeden obchod).', pick: p => p.metrics.trades ? p.metrics.net : null, fmt: fmtMoney, fmtDelta: fmtMoney, better: 1 },
  { label: 'Win rate', hint: 'Podíl ziskových obchodů, bez BE obchodů. Změna v procentních bodech (p. b.).', pick: p => p.metrics.winRate, fmt: v => `${Math.round(v)} %`, fmtDelta: d => `${sgn(d)}${dec(d, 1)} p. b.`, better: 1 },
  { label: 'Profit factor', hint: 'Profit factor = hrubý zisk / hrubá ztráta. Nad 1 vydělává, nad 1,5 je solidní.', pick: p => p.metrics.profitFactor === Infinity ? null : p.metrics.profitFactor, fmt: v => v.toFixed(2).replace('.', ','), fmtDelta: d => `${sgn(d)}${dec(d, 2)}`, better: 1 },
  { label: 'Ø R na obchod', hint: 'R = výsledek jako násobek rizika (1R = ztráta na stopu). Průměr tam, kde je riziko známé.', pick: p => p.metrics.avgR, fmt: v => `${sgn(v)}${dec(v, 2)}R`, fmtDelta: d => `${sgn(d)}${dec(d, 2)}R`, better: 1 },
  { label: 'Obchodů za den', hint: 'Průměr na obchodní den.', pick: p => p.tradesPerDay, fmt: v => v.toFixed(1).replace('.', ','), fmtDelta: d => `${sgn(d)}${dec(d, 1)}`, better: 0 },
  { label: 'Rizikové vzorce / 10 obch.', hint: 'Revenge, tilt, navýšení po ztrátě, overtrading… (automatické postřehy) přepočtené na 10 obchodů, aby šla porovnat různě aktivní období.', pick: p => p.metrics.trades ? (p.riskPatterns / p.metrics.trades) * 10 : null, fmt: v => v.toFixed(1).replace('.', ','), fmtDelta: d => `${sgn(d)}${dec(d, 1)}`, better: -1 },
  { label: 'Nejhorší den', hint: 'Nejnižší denní výsledek v období.', pick: p => p.worstDay, fmt: fmtMoney, fmtDelta: fmtMoney, better: 1 },
];

const PeriodCompareWidgetView: React.FC<{ trades: Trade[]; theme: Theme }> = ({ trades }) => {
  const [daysKey, setDaysKey] = usePersistentChoice('period-compare', PERIOD_KEYS, '30');
  const days = Number(daysKey) as (typeof PERIODS)[number];
  const setDays = (d: (typeof PERIODS)[number]) => setDaysKey(String(d) as (typeof PERIOD_KEYS)[number]);
  const c = useMemo(() => periodComparison(trades, days), [trades, days]);
  return (
    <Shell title="Srovnání období" icon={<ArrowLeftRight size={16} className="text-teal-600 dark:text-teal-400" />}
      info="Posledních 7, 30 nebo 90 dní proti stejně dlouhému období před nimi. Zelená změna = zlepšení, červená = zhoršení. U počtu obchodů za den barvu neurčuji, záleží na tvém plánu."
      right={
        <Segmented<typeof days> value={days} onChange={setDays} options={PERIODS.map(p => [p, `${p} d`, `Posledních ${p} dní proti ${p} dním před nimi`] as const)} />
      }>
      {!c.current.metrics.trades && !c.previous.metrics.trades ? <EmptyNote text="V posledních obdobích nejsou žádné obchody." /> : (
        <div className="flex-1 min-h-0 overflow-y-auto">
          <table className="w-full text-[12px] @max-sm:text-[11px]">
            <thead>
              <tr className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
                <th className="py-1 text-left font-bold" />
                <th className="py-1 px-1.5 text-right font-bold whitespace-nowrap @max-md:hidden" title={`${shortDay(c.previous.from)} – ${shortDay(c.previous.to)}`}>Předtím</th>
                <th className="py-1 px-1.5 text-right font-bold whitespace-nowrap" title={`${shortDay(c.current.from)} – ${shortDay(c.current.to)}`}>Teď</th>
                <th className="py-1 pl-1.5 text-right font-bold">Změna</th>
              </tr>
            </thead>
            <tbody>
              {COMPARE_ROWS.map(row => {
                const a = row.pick(c.previous), b = row.pick(c.current);
                const delta = a !== null && b !== null ? b - a : null;
                const good = delta === null || row.better === 0 || Math.abs(delta) < 1e-9 ? null : delta * row.better > 0;
                return (
                  <tr key={row.label} className="border-t border-[var(--border-subtle)] transition-colors hover:bg-slate-500/[0.06] cursor-help" title={row.hint}>
                    <td className="py-1.5 pr-1.5 text-[var(--text-secondary)] leading-tight">{row.label}</td>
                    <td className="py-1.5 px-1.5 text-right tabular-nums whitespace-nowrap text-[var(--text-secondary)] @max-md:hidden">{a === null ? '–' : row.fmt(a)}</td>
                    <td className="py-1.5 px-1.5 text-right tabular-nums whitespace-nowrap font-bold text-[var(--text-primary)]" title={`Předtím: ${a === null ? '–' : row.fmt(a)}`}>{b === null ? '–' : row.fmt(b)}</td>
                    <td className={`py-1.5 pl-1.5 text-right tabular-nums font-bold whitespace-nowrap ${good === null ? 'text-[var(--text-secondary)]' : good ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {delta === null ? '–' : Math.abs(delta) < 1e-9 ? '=' : <><span>{row.fmtDelta(delta)} </span>{delta > 0 ? '▲' : '▼'}</>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-[10.5px] text-[var(--text-secondary)]">
            {shortDay(c.previous.from)} – {shortDay(c.previous.to)} ({c.previous.metrics.trades} obch.) proti {shortDay(c.current.from)} – {shortDay(c.current.to)} ({c.current.metrics.trades} obch.)
          </p>
        </div>
      )}
    </Shell>
  );
};

// ── Pravidla z tvých dat ─────────────────────────────────────────────────────

// Světlý motiv mění -400 na -600 (Tailwind třídy musí být v textu): text-rose-600 text-amber-600 text-emerald-600 text-sky-600
const RULE_STYLE: Record<DataRuleTone, { icon: React.ReactNode; label: string; cls: string }> = {
  stop: { icon: <OctagonX size={14} />, label: 'Kdy skončit', cls: 'text-rose-400 bg-rose-500/10 border-rose-500/25' },
  avoid: { icon: <Ban size={14} />, label: 'Vyhni se', cls: 'text-amber-400 bg-amber-500/10 border-amber-500/25' },
  focus: { icon: <Target size={14} />, label: 'Soustřeď se', cls: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25' },
  watch: { icon: <Eye size={14} />, label: 'Hlídej', cls: 'text-sky-400 bg-sky-500/10 border-sky-500/25' },
};

const DataRulesWidgetView: React.FC<{ trades: Trade[]; theme: Theme }> = ({ trades, theme }) => {
  const rules = useMemo(() => personalRules(trades), [trades]);
  return (
    <Shell title="Pravidla z tvých dat" icon={<ListChecks size={16} className="text-emerald-700 dark:text-emerald-400" />}
      info={`Návrhy osobních pravidel spočítané z deníku: kdy skončit, čemu se vyhnout, na co se soustředit a co hlídat. Každé pravidlo má důkaz (počet obchodů, průměr, PF); skupina musí mít aspoň ${DATA_RULE_MIN_TRADES} obchodů. Jen doporučení, nic se nevynucuje.`}>
      {!rules.length ? <EmptyNote text={`Zatím žádný jasný vzorec. Pravidla se objeví, až bude ve skupinách aspoň ${DATA_RULE_MIN_TRADES} obchodů.`} /> : (
        <ul className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-1.5">
          {rules.map(r => {
            const st = RULE_STYLE[r.tone];
            return (
              <li key={r.id} className="flex items-start gap-2.5 rounded-2xl border border-[var(--border-subtle)] bg-white/[0.02] px-3 py-2 transition-colors hover:border-slate-400/40 hover:bg-slate-500/[0.05]">
                <span className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border ${theme === 'light' ? st.cls.replace(/-400/g, '-600') : st.cls}`} title={st.label}>{st.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[12px] font-bold leading-snug text-[var(--text-primary)]">{r.text}</span>
                  <span className="block text-[10.5px] tabular-nums text-[var(--text-secondary)]" title="Ø = průměr na obchod v USD · PF = profit factor (hrubý zisk / hrubá ztráta)">{r.evidence}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Shell>
  );
};

// React.memo: widget se znovu nevykreslí, když se Dashboard překreslí se stejnými props (stejné `stats.trades`).
export const StopRulesWidget = React.memo(StopRulesWidgetView);
export const YearHeatmapWidget = React.memo(YearHeatmapWidgetView);
export const PositionCalcWidget = React.memo(PositionCalcWidgetView);
export const ExcursionWidget = React.memo(ExcursionWidgetView);
export const PeriodCompareWidget = React.memo(PeriodCompareWidgetView);
export const DataRulesWidget = React.memo(DataRulesWidgetView);
