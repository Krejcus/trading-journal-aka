/**
 * Benchmark analytiky Edge widgetů (lib/edgeInsights.ts a spol.) na velké historii.
 *
 *   npx tsx scripts/bench-edge.ts                 # tabulka ms (medián)
 *   npx tsx scripts/bench-edge.ts --snapshot a.json   # navíc uloží výsledky funkcí (kontrola, že se nezměnily)
 *
 * Data: deterministická ukázka z mockups/night/mockJournal.ts (buildDemoTrades) poskládaná
 * za sebou do delšího období a zkopírovaná na 3 účty (účet B kopíruje vše, účet C každý druhý obchod).
 * „Studené“ měření volá funkci pokaždé s novou kopií pole (bez sdílené cache), „render Dashboardu“
 * spustí výpočty všech widgetů jednou nad stejným polem (jako jeden render s novým `stats.trades`).
 * Jen čtení, nic se neukládá ani neodesílá.
 */
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import type { Trade } from '../types';
import { buildDemoTrades } from '../mockups/night/mockJournal';
import {
  collapseCopies, detectInsights, computeTraderScore, breakdown, BREAKDOWN_DIMENSIONS, timeHeatmap, underwater, resultDistribution,
  stopRuleAnalysis, yearGrid, excursionAnalysis, periodComparison, personalRules, summarizeInsights, behaviorImpact, cleanStreak,
} from '../lib/edgeInsights';
import { weeklyRecap, tradedWeeks } from '../lib/weeklyRecap';
import { mistakeCost } from '../lib/mistakeCost';
import { buildReviewQueue } from '../lib/reviewQueue';
import { setupScorecard } from '../lib/setupScorecard';
import { holdTimeAnalysis } from '../lib/holdTime';

const END = new Date(Date.UTC(2026, 11, 10));
const NOW = Date.UTC(2026, 11, 10, 22);

/** Rozhodnutí (bez kopií) zpětně od END, dokud jich není aspoň `decisions`. */
function buildHistory(decisions: number): Trade[] {
  const chunks: Trade[][] = [];
  let count = 0;
  for (let i = 0; count < decisions; i++) {
    const end = new Date(END.getTime() - i * 121 * 86_400_000);
    const chunk = buildDemoTrades(7 + i, end).map(t => ({ ...t, id: `c${i}-${t.id}` }) as Trade);
    chunks.unshift(chunk);
    count += chunk.length;
  }
  return chunks.flat();
}

/** ~`total` obchodů na 3 účtech: A = vše, B = kopie všeho, C = kopie každého druhého. */
function buildDataset(total: number): Trade[] {
  const base = buildHistory(Math.ceil(total / 2.5));
  const out: Trade[] = [];
  base.forEach((t, i) => {
    out.push({ ...t, accountId: 'acc-A' } as Trade);
    out.push({ ...t, id: `${t.id}-B`, accountId: 'acc-B' } as Trade);
    if (i % 2 === 0) out.push({ ...t, id: `${t.id}-C`, accountId: 'acc-C' } as Trade);
  });
  return out.slice(0, total);
}

type Case = [name: string, fn: (trades: Trade[]) => unknown];

const CASES: Case[] = [
  ['collapseCopies', t => collapseCopies(t)],
  ['detectInsights', t => detectInsights(t)],
  ['computeTraderScore', t => computeTraderScore(t)],
  ['breakdown (10 dimenzí)', t => BREAKDOWN_DIMENSIONS.map(d => breakdown(t, d.id))],
  ['timeHeatmap', t => timeHeatmap(t)],
  ['underwater', t => underwater(t, 50000)],
  ['resultDistribution', t => resultDistribution(t, 'auto')],
  ['stopRuleAnalysis', t => stopRuleAnalysis(t)],
  ['yearGrid', t => yearGrid(t, '2026-12-10', 53)],
  ['excursionAnalysis', t => excursionAnalysis(t)],
  ['periodComparison (30 d)', t => periodComparison(t, 30, NOW)],
  ['personalRules', t => personalRules(t)],
  ['tradedWeeks', t => tradedWeeks(t)],
  ['weeklyRecap', t => weeklyRecap(t, '2026-12-07')],
  ['mistakeCost', t => mistakeCost(t)],
  ['buildReviewQueue (30 d)', t => buildReviewQueue(t, { period: '30d', now: NOW })],
  ['setupScorecard', t => setupScorecard(t)],
  ['holdTimeAnalysis', t => holdTimeAnalysis(t)],
];

/** Výpočty, které při jednom renderu Dashboardu udělají widgety z components/insights (useMemo s výchozím stavem). */
function dashboardPass(t: Trade[]) {
  computeTraderScore(t);
  const ins = detectInsights(t); summarizeInsights(ins); behaviorImpact(ins, t); cleanStreak(t, ins);
  breakdown(t, 'setup'); timeHeatmap(t); underwater(t, 50000); resultDistribution(t, 'auto');
  stopRuleAnalysis(t); yearGrid(t, '2026-12-10', 53); excursionAnalysis(t); periodComparison(t, 30, NOW); personalRules(t);
  const weeks = tradedWeeks(t); weeklyRecap(t, weeks[weeks.length - 1]);
  mistakeCost(t); buildReviewQueue(t, { period: 'week', now: NOW }); setupScorecard(t); holdTimeAnalysis(t);
}

function median(xs: number[]) { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; }

function measure(fn: (t: Trade[]) => unknown, data: Trade[], minRuns = 5, budgetMs = 1500): number {
  fn(data.slice()); // zahřátí JIT
  const times: number[] = [];
  const start = performance.now();
  while (times.length < minRuns || (performance.now() - start < budgetMs && times.length < 50)) {
    const copy = data.slice(); // nové pole = žádný zásah sdílené cache mezi běhy
    const t0 = performance.now();
    fn(copy);
    times.push(performance.now() - t0);
  }
  return median(times);
}

const args = process.argv.slice(2);
const snapIdx = args.indexOf('--snapshot');
const sizes = [5000, 20000];
const datasets = new Map(sizes.map(n => [n, buildDataset(n)]));
const results: Record<string, Record<number, number>> = {};
for (const [name, fn] of [...CASES, ['RENDER DASHBOARDU (všechny widgety)', dashboardPass] as Case]) {
  results[name] = {};
  for (const n of sizes) results[name][n] = measure(fn, datasets.get(n)!);
}

const fmt = (v: number) => v.toFixed(v < 10 ? 2 : 1).padStart(9);
console.log(`\n${'funkce'.padEnd(38)}${sizes.map(n => `${n} obch. [ms]`.padStart(18)).join('')}`);
for (const [name, row] of Object.entries(results)) console.log(`${name.padEnd(38)}${sizes.map(n => fmt(row[n]).padStart(18)).join('')}`);
console.log(`\nobchodů (rozhodnutí po sloučení kopií): ${sizes.map(n => `${n} (${collapseCopies(datasets.get(n)!).length})`).join(', ')}`);

if (snapIdx >= 0) {
  const file = args[snapIdx + 1] ?? 'bench-edge-snapshot.json';
  const data = datasets.get(5000)!;
  const snap: Record<string, unknown> = {};
  for (const [name, fn] of CASES) snap[name] = fn(data.slice());
  snap['reviewQueue week'] = buildReviewQueue(data, { period: 'week', now: NOW });
  writeFileSync(file, JSON.stringify(snap, (_k, v) => (v === Infinity ? 'Infinity' : v === -Infinity ? '-Infinity' : v)));
  console.log(`výsledky uloženy do ${file}`);
}
