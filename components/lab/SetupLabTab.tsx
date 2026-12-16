// Lab → Setupy: karta setupu z automatických konfluencí backtestu. Uživatel poskládá „recept“
// (kombinaci faktorů, např. Odraz od levelu + V 15m FVG + 1m CHoCH ve směru) a vidí, jak takové
// obchody dopadly v R: win rate s intervalem, expectancy, nejdelší sérii ztrát a co je normální.
// Čísla počítá services/setupLab.ts. Jen zobrazení, nic se nikam neposílá.
import React, { useMemo, useState } from 'react';
import { Target, RotateCcw, Info } from 'lucide-react';
import type { Trade } from '../../types';
import {
  breakdown, buildSetupLabDataset, factorHolds, matchRecipe, rankFactors, setupOutlook, setupStats,
  SETUP_GROUP_LABEL, type SetupFactorGroup, type SetupLabTrade, type SetupStats,
} from '../../services/setupLab';
import { useGlassActive } from '../at-glass/glassMode';
import { GlassButton } from '../at-glass/glassUi';

const RECIPE_KEY = 'alphatrade.setupLab.recipe.v1';
const MIN_SAMPLE = 30;

const readRecipe = (): string[] => {
  try { const value = JSON.parse(localStorage.getItem(RECIPE_KEY) || '[]'); return Array.isArray(value) ? value.map(String) : []; } catch { return []; }
};

const fmtR = (value: number | null, digits = 2) => value === null ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(digits)}R`;
const fmtPct = (value: number | null) => value === null ? '—' : `${Math.round(value * 100)} %`;

function EquityR({ all, picked, isDark }: { all: readonly SetupLabTrade[]; picked: readonly SetupLabTrade[]; isDark: boolean }) {
  const W = 640, H = 150, P = 8;
  const series = (list: readonly SetupLabTrade[]) => { let c = 0; return [0, ...list.map(t => (c += t.r))]; };
  const a = series(all), b = series(picked);
  const max = Math.max(1, ...a, ...b), min = Math.min(0, ...a, ...b);
  const y = (v: number) => P + (H - 2 * P) * (1 - (v - min) / (max - min || 1));
  const path = (values: number[]) => values.map((v, i) => `${i ? 'L' : 'M'}${(P + (W - 2 * P) * (i / Math.max(1, values.length - 1))).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="w-full h-[150px]" role="img" aria-label="Křivka výsledku v R">
        <line x1={P} x2={W - P} y1={y(0)} y2={y(0)} stroke={isDark ? 'rgba(255,255,255,.12)' : 'rgba(15,23,42,.12)'} strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
        <path d={path(a)} fill="none" stroke={isDark ? 'rgba(148,163,184,.45)' : 'rgba(100,116,139,.5)'} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        {picked.length !== all.length && <path d={path(b)} fill="none" stroke="#22d3ee" strokeWidth={2.2} vectorEffect="non-scaling-stroke" />}
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-x-4 px-2 text-[10px] text-slate-500">
        <span><i className="mr-1.5 inline-block h-0.5 w-3 align-middle bg-slate-400/60" />všechny obchody</span>
        {picked.length !== all.length && <span><i className="mr-1.5 inline-block h-0.5 w-3 align-middle bg-cyan-400" />recept</span>}
        <span>součet R v pořadí obchodů</span>
      </figcaption>
    </figure>
  );
}

function StatTile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'good' | 'bad' | 'warn' }) {
  const color = tone === 'good' ? 'text-emerald-500' : tone === 'bad' ? 'text-rose-500' : tone === 'warn' ? 'text-amber-500' : '';
  return (
    <div className="min-w-0 p-4">
      <p className="text-[11px] font-semibold text-slate-500">{label}</p>
      <p className={`mt-1.5 font-mono text-[22px] font-black tracking-tighter tabular-nums ${color}`}>{value}</p>
      {sub && <p className="mt-1 text-[10px] text-slate-500">{sub}</p>}
    </div>
  );
}

export default function SetupLabTab({ trades, isDark, cardCls }: { trades: Trade[]; isDark: boolean; cardCls: string }) {
  const glass = useGlassActive();
  const dataset = useMemo(() => buildSetupLabDataset(trades), [trades]);
  const [recipe, setRecipeState] = useState<string[]>(readRecipe);
  const setRecipe = (next: string[]) => { setRecipeState(next); try { localStorage.setItem(RECIPE_KEY, JSON.stringify(next)); } catch { /* soukromý režim */ } };
  const known = useMemo(() => new Set(dataset.factors.map(f => f.id)), [dataset]);
  const activeRecipe = recipe.filter(id => known.has(id));
  const picked = useMemo(() => matchRecipe(dataset.trades, activeRecipe), [dataset, activeRecipe.join('|')]);
  const stats = useMemo(() => setupStats(picked), [picked]);
  const outlook = useMemo(() => picked.length >= 10 ? setupOutlook(picked.map(t => t.r), 100) : null, [picked]);
  const allStats = useMemo(() => setupStats(dataset.trades), [dataset]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    picked.forEach(t => t.factors.forEach(id => m.set(id, (m.get(id) ?? 0) + 1)));
    return m;
  }, [picked]);
  const ranking = useMemo(() => rankFactors(dataset, dataset.trades, 10), [dataset]);
  const bySession = useMemo(() => breakdown(picked, 'session'), [picked]);
  const byHour = useMemo(() => breakdown(picked, 'hour'), [picked]);
  const byMonth = useMemo(() => breakdown(picked, 'month'), [picked]);
  const toggle = (id: string) => setRecipe(activeRecipe.includes(id) ? activeRecipe.filter(x => x !== id) : [...activeRecipe, id]);

  if (!dataset.trades.length) {
    return <div className={`p-10 rounded-3xl border text-center ${cardCls}`}>
      <Target className="mx-auto mb-3 text-slate-500" />
      <p className="text-sm font-semibold">Zatím žádné obchody s rizikem (1R).</p>
      <p className="mt-1 text-xs text-slate-500">Karta setupu počítá v R. Obchody z replaye mají risk ze SL automaticky.</p>
    </div>;
  }

  const small = stats.n < MIN_SAMPLE;
  const groups = (Object.keys(SETUP_GROUP_LABEL) as SetupFactorGroup[])
    .map(group => ({ group, factors: dataset.factors.filter(f => f.group === group) }))
    .filter(g => g.factors.length);
  const chip = (active: boolean, disabled: boolean) => `inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition-colors ${
    active ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-400' : disabled ? 'opacity-35 border-transparent' : isDark ? 'border-white/10 text-slate-300 hover:border-white/25' : 'border-slate-200 text-slate-600 hover:border-slate-300'}`;

  return (
    <div className="space-y-4">
      {/* Recept */}
      <div className={`p-5 rounded-2xl border ${cardCls}`}>
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold flex items-center gap-2"><Target size={15} className="text-cyan-400" />Recept setupu</p>
            <p className="mt-0.5 text-[11px] text-slate-500">Vyber, co musí obchod mít. Faktory jsou z automatických konfluencí replaye, struktura je vztažená ke směru obchodu. Číslo u faktoru = kolik obchodů receptu ho má (recept se tím zužuje).</p>
          </div>
          {activeRecipe.length > 0 && (glass
            ? <GlassButton size="sm" icon={<RotateCcw />} onClick={() => setRecipe([])}>Vymazat recept</GlassButton>
            : <button onClick={() => setRecipe([])} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold text-slate-400 hover:text-slate-200"><RotateCcw size={12} />Vymazat recept</button>)}
        </div>
        <div className="mt-4 space-y-3">
          {groups.map(({ group, factors }) => (
            <div key={group} className="flex flex-wrap items-center gap-1.5">
              <span className="w-28 shrink-0 text-[10px] font-semibold uppercase tracking-wide text-slate-500">{SETUP_GROUP_LABEL[group]}</span>
              {factors.map(f => {
                const active = activeRecipe.includes(f.id);
                const n = counts.get(f.id) ?? 0;
                return <button key={f.id} aria-pressed={active} disabled={!active && n === 0} onClick={() => toggle(f.id)} className={chip(active, !active && n === 0)}>
                  {f.label}<span className="tabular-nums opacity-60">{n}</span>
                </button>;
              })}
            </div>
          ))}
        </div>
        {dataset.skippedWithoutRisk > 0 && <p className="mt-3 text-[10px] text-slate-500">{dataset.skippedWithoutRisk} obchodů bez 1R (chybí SL) se do karty nepočítá.</p>}
      </div>

      {/* Karta setupu */}
      <div className={`rounded-2xl border overflow-hidden ${cardCls}`}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-5 pt-5">
          <p className="text-sm font-bold">Karta setupu</p>
          <p className="text-[11px] text-slate-500">{stats.n} z {dataset.trades.length} obchodů{activeRecipe.length ? '' : ' (bez receptu = všechny)'}</p>
          {small && <p className="text-[11px] font-semibold text-amber-500">Malý vzorek: pod {MIN_SAMPLE} obchodů jsou čísla jen orientační.</p>}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4">
          <StatTile label="Win rate" value={fmtPct(stats.winRate)} sub={stats.winRateLow !== null ? `95 % interval ${fmtPct(stats.winRateLow)}–${fmtPct(stats.winRateHigh)}` : undefined} />
          <StatTile label="Expectancy" value={fmtR(stats.expectancyR)} tone={(stats.expectancyR ?? 0) > 0 ? 'good' : 'bad'} sub={`vše ${fmtR(allStats.expectancyR)} na obchod`} />
          <StatTile label="Průměrná výhra / ztráta" value={`${fmtR(stats.avgWinR, 1)} / ${fmtR(stats.avgLossR, 1)}`} sub={`PF ${stats.profitFactorR === null ? '—' : stats.profitFactorR.toFixed(2)} · součet ${fmtR(stats.sumR, 1)}`} />
          <StatTile label="Nejdelší série ztrát" value={`${stats.maxLossStreak}×`} tone="warn"
            sub={stats.typicalLossStreak100 !== null ? `při tomto win rate je normální ~${stats.typicalLossStreak100} ve 100 obchodech` : undefined} />
          <StatTile label="Max. propad" value={fmtR(-stats.maxDrawdownR, 1)} tone="bad" sub="od vrcholu, v pořadí obchodů" />
          <StatTile label="Medián MFE" value={fmtR(stats.medianMfeR, 1)} sub="kam cena typicky došla v zisku" />
          <StatTile label="Medián MAE" value={fmtR(stats.medianMaeR === null ? null : -Math.abs(stats.medianMaeR), 1)} sub="jak hluboko typicky šla proti" />
          <StatTile label="Výhry / ztráty" value={`${stats.wins} / ${stats.losses}`} sub={`${stats.n - stats.wins - stats.losses} BE`} />
        </div>
        <div className="px-3 pb-3"><EquityR all={dataset.trades} picked={picked} isDark={isDark} /></div>
        {outlook && (
          <div className="mx-5 mb-4 rounded-xl border border-white/5 bg-white/[0.02] px-4 py-3" data-setup-outlook>
            <p className="text-[12px] font-bold">Co čekat v dalších {outlook.horizon} obchodech</p>
            <p className="mt-0.5 text-[10px] text-slate-500">{outlook.runs.toLocaleString('cs-CZ')}× náhodně zamíchané tvoje výsledky. Platí, jen pokud budeš brát stejné obchody jako dosud.</p>
            <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-4">
              <div><p className="text-[10px] text-slate-500">Propad, se kterým počítat</p><p className="font-mono text-[16px] font-black tabular-nums text-rose-400">{fmtR(-outlook.drawdownP50, 1)}</p><p className="text-[10px] text-slate-500">ve 5 % běhů i {fmtR(-outlook.drawdownP95, 1)}</p></div>
              <div><p className="text-[10px] text-slate-500">Nejdelší série ztrát</p><p className="font-mono text-[16px] font-black tabular-nums text-amber-400">{outlook.streakP50}×</p><p className="text-[10px] text-slate-500">ve 5 % běhů i {outlook.streakP95}×</p></div>
              <div><p className="text-[10px] text-slate-500">Součet po {outlook.horizon} obchodech</p><p className="font-mono text-[16px] font-black tabular-nums">{fmtR(outlook.sumP50, 0)}</p><p className="text-[10px] text-slate-500">90 % běhů {fmtR(outlook.sumP5, 0)} až {fmtR(outlook.sumP95, 0)}</p></div>
              <div><p className="text-[10px] text-slate-500">Šance skončit v mínusu</p><p className="font-mono text-[16px] font-black tabular-nums">{outlook.probNegative > 0 && outlook.probNegative < 0.01 ? "<1" : Math.round(outlook.probNegative * 100)} %</p><p className="text-[10px] text-slate-500">po {outlook.horizon} obchodech</p></div>
            </div>
          </div>
        )}
        {stats.typicalLossStreak100 !== null && stats.n > 0 && (
          <p className="mx-5 mb-5 flex items-start gap-2 rounded-xl bg-amber-500/10 px-3 py-2.5 text-[12px] leading-relaxed text-amber-200/90">
            <Info size={14} className="mt-0.5 shrink-0 text-amber-400" />
            <span>Tenhle setup vychází zhruba v {fmtPct(stats.winRate)} případů. {stats.maxLossStreak} ztrát v řadě se v tvém backtestu už stalo a série kolem {stats.typicalLossStreak100} je při tomto win rate normální. Další ztráta po sérii není důvod přidávat ani obchodovat mimo setup.</span>
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <BreakdownCard title="Podle session" rows={bySession} cardCls={cardCls} />
        <BreakdownCard title="Podle hodiny vstupu (Praha)" rows={byHour} cardCls={cardCls} />
        <div className="lg:col-span-2"><BreakdownCard title="Podle měsíce trhu (je výsledek stálý, nebo ho dělá jedno období?)" rows={byMonth} cardCls={cardCls} /></div>
      </div>

      {/* Žebříček faktorů */}
      <div className={`p-5 rounded-2xl border ${cardCls}`}>
        <p className="text-sm font-bold">Co pomáhá a co škodí</p>
        <p className="mt-0.5 text-[11px] text-slate-500">Každý faktor zvlášť přes všechny obchody (min. 10). „Rozdíl“ = expectancy s faktorem minus bez něj. „1. / 2. polovina“ = drží faktor i v novějších obchodech? Zelená drží, červená se otočila. Klepnutím ho přidáš do receptu.</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-[12px] tabular-nums">
            <thead><tr className="text-left text-[10px] uppercase tracking-wide text-slate-500">
              <th className="py-2 pr-3 font-semibold">Faktor</th><th className="py-2 pr-3 font-semibold text-right">Obchody</th><th className="py-2 pr-3 font-semibold text-right">Win rate</th>
              <th className="py-2 pr-3 font-semibold text-right">Expectancy</th><th className="py-2 pr-3 font-semibold text-right">Rozdíl</th><th className="py-2 pr-3 font-semibold text-right" title="Expectancy v první a druhé polovině obchodů (časově)">1. / 2. polovina</th><th className="py-2 font-semibold text-right">Série ztrát</th>
            </tr></thead>
            <tbody>
              {ranking.map(row => (
                <tr key={row.factor.id} className={`border-t ${isDark ? 'border-white/5' : 'border-slate-100'} ${row.stats.n < MIN_SAMPLE ? 'opacity-60' : ''}`}>
                  <td className="py-2 pr-3"><button onClick={() => toggle(row.factor.id)} className={`text-left font-semibold hover:text-cyan-400 ${activeRecipe.includes(row.factor.id) ? 'text-cyan-400' : ''}`}>{row.factor.label}</button></td>
                  <td className="py-2 pr-3 text-right">{row.stats.n}</td>
                  <td className="py-2 pr-3 text-right">{fmtPct(row.stats.winRate)}</td>
                  <td className={`py-2 pr-3 text-right font-semibold ${(row.stats.expectancyR ?? 0) >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>{fmtR(row.stats.expectancyR)}</td>
                  <td className={`py-2 pr-3 text-right ${(row.edgeR ?? 0) >= 0 ? 'text-emerald-500/80' : 'text-rose-500/80'}`}>{fmtR(row.edgeR)}</td>
                  <td className="py-2 pr-3 text-right whitespace-nowrap">{(() => { const holds = factorHolds(row); return <span className={holds === 'ano' ? 'text-emerald-500/90' : holds === 'ne' ? 'text-rose-500/90' : 'text-slate-500'} title={holds === 'ano' ? 'Drží v obou polovinách' : holds === 'ne' ? 'V druhé polovině se otočil — spíš náhoda' : 'Nejisté'}>{fmtR(row.halves[0], 1)} / {fmtR(row.halves[1], 1)}</span>; })()}</td>
                  <td className="py-2 text-right">{row.stats.maxLossStreak}×</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[10px] text-slate-500">Backtest není záruka: pár velkých výher umí expectancy hodně zvednout (viz záložka Odolnost) a faktor s nejlepším číslem může být náhoda. Rozhodují faktory s velkým vzorkem a úzkým intervalem.</p>
      </div>
    </div>
  );
}

function BreakdownCard({ title, rows, cardCls }: { title: string; rows: Array<{ key: string; stats: SetupStats }>; cardCls: string }) {
  const maxAbs = Math.max(0.5, ...rows.map(r => Math.abs(r.stats.expectancyR ?? 0)));
  return (
    <div className={`p-5 rounded-2xl border ${cardCls}`}>
      <p className="text-[11px] font-semibold text-slate-500">{title}</p>
      <div className="mt-3 space-y-2">
        {rows.length === 0 && <p className="text-xs text-slate-500">Žádné obchody.</p>}
        {rows.map(row => {
          const e = row.stats.expectancyR ?? 0;
          return (
            <div key={row.key} className="grid grid-cols-[88px_1fr_70px_74px] items-center gap-3 text-[12px] tabular-nums">
              <span className="truncate font-semibold">{row.key}</span>
              <div className="relative h-2 rounded-full bg-slate-500/15">
                <div className={`absolute top-0 h-2 rounded-full ${e >= 0 ? 'left-1/2 bg-emerald-500/80' : 'right-1/2 bg-rose-500/80'}`} style={{ width: `${(Math.abs(e) / maxAbs) * 50}%` }} />
              </div>
              <span className={`text-right font-semibold ${e >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>{fmtR(row.stats.expectancyR)}</span>
              <span className="text-right text-[10px] text-slate-500">{row.stats.n} · {fmtPct(row.stats.winRate)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
