import type { Trade } from '../types';
import { collapseCopies, isLossTrade, isOffPlan, isWinTrade } from './edgeInsights';
import { tradeRMultiple } from '../utils/tradeRisk';

/**
 * Cena chyb — kolik stály označené chyby a obchody mimo plán a které emoce
 * předcházejí ztrátám. Čistě zobrazovací analytika deníku: vstupem jsou jen
 * obchody, nic nečte brokera ani neřídí obchodování.
 *
 * - Nevzaté obchody (`executionStatus: 'Missed'`) se vynechají.
 * - Kopie téhož obchodu na víc účtech se sloučí přes `collapseCopies`
 *   (jedno rozhodnutí = jeden obchod, P&L sečtené).
 * - Chyby obchodu = `mistakes` ∪ `invalidReasons`; obchod mimo plán
 *   (sdílené `isOffPlan` z edgeInsights: plán ne/částečně, nevalidní) bez udané chyby
 *   dostane štítek {@link OFF_PLAN_TAG}. Jeden obchod může mít víc chyb,
 *   souhrn „bez chyb“ ale každý obchod počítá jen jednou.
 */

export const OFF_PLAN_TAG = 'Mimo plán';

export interface TagCostRow {
  tag: string;
  trades: number;
  wins: number;
  losses: number;
  /** Součet P&L obchodů s tímto štítkem. */
  net: number;
  /** Průměrné R tam, kde je známé riziko; null když R chybí. */
  avgR: number | null;
  /** Win rate bez BE, 0–100; null bez rozhodnutých obchodů. */
  winRate: number | null;
  tradeIds: Array<string | number>;
}

export interface MistakeCostSummary {
  /** Vzaté obchody po sloučení kopií. */
  totalTrades: number;
  /** Skutečný výsledek všech vzatých obchodů. */
  actualNet: number;
  /** Obchody s aspoň jednou chybou (každý jednou). */
  mistakeTrades: number;
  /** Součet P&L obchodů s chybou (každý jednou). */
  mistakeNet: number;
  /** Výsledek bez obchodů s chybou = actualNet − mistakeNet. */
  cleanNet: number;
  /** Win rate obchodů bez chyby / s chybou (0–100, null bez dat). */
  cleanWinRate: number | null;
  mistakeWinRate: number | null;
  /** Chyby seřazené od nejdražší (nejnižší součet P&L). */
  mistakes: TagCostRow[];
  /** Emoce seřazené od nejdražší. */
  emotions: TagCostRow[];
  /** Obchody s aspoň jednou emocí. */
  emotionTrades: number;
  /** Win rate všech vzatých obchodů — srovnávací čára pro emoce. */
  overallWinRate: number | null;
}

const clean = (list: readonly string[] | undefined) =>
  [...new Set((list ?? []).map(s => (typeof s === 'string' ? s.trim() : '')).filter(Boolean))];

/** Obchod mimo plán podle sdílené definice `isOffPlan` (nehodnocený = ne). */
export const isOffPlanTrade = (t: Trade) => isOffPlan(t) === true;

/** Štítky chyb obchodu (bez duplicit). */
export function tradeMistakeTags(t: Trade): string[] {
  const tags = clean([...(t.mistakes ?? []), ...(t.invalidReasons ?? [])]);
  if (!tags.length && isOffPlanTrade(t)) tags.push(OFF_PLAN_TAG);
  return tags;
}

const winRateOf = (list: readonly Trade[]) => {
  const w = list.filter(isWinTrade).length;
  const l = list.filter(isLossTrade).length;
  return w + l ? (w / (w + l)) * 100 : null;
};

function rowOf(tag: string, list: readonly Trade[]): TagCostRow {
  const rs = list.map(t => tradeRMultiple(t)).filter((v): v is number => v !== null);
  const wins = list.filter(isWinTrade).length;
  const losses = list.filter(isLossTrade).length;
  return {
    tag,
    trades: list.length,
    wins,
    losses,
    net: list.reduce((s, t) => s + (t.pnl || 0), 0),
    avgR: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null,
    winRate: wins + losses ? (wins / (wins + losses)) * 100 : null,
    tradeIds: list.map(t => t.id),
  };
}

function groupBy(trades: readonly Trade[], tagsOf: (t: Trade) => string[]): TagCostRow[] {
  const groups = new Map<string, Trade[]>();
  for (const t of trades) {
    for (const tag of tagsOf(t)) {
      const g = groups.get(tag);
      if (g) g.push(t); else groups.set(tag, [t]);
    }
  }
  return [...groups.entries()]
    .map(([tag, list]) => rowOf(tag, list))
    .sort((a, b) => a.net - b.net || b.trades - a.trades || a.tag.localeCompare(b.tag));
}

export function mistakeCost(trades: readonly Trade[]): MistakeCostSummary {
  const list = collapseCopies(trades);
  // Štítky a emoce každého obchodu se spočítají jednou (dřív 3× / 2× na obchod).
  const tagsById = new Map<Trade, string[]>(list.map(t => [t, tradeMistakeTags(t)]));
  const emotionsById = new Map<Trade, string[]>(list.map(t => [t, clean(t.emotions)]));
  const withMistake = list.filter(t => tagsById.get(t)!.length > 0);
  const withoutMistake = list.filter(t => tagsById.get(t)!.length === 0);
  const actualNet = list.reduce((s, t) => s + (t.pnl || 0), 0);
  const mistakeNet = withMistake.reduce((s, t) => s + (t.pnl || 0), 0);
  const emotionsOf = (t: Trade) => emotionsById.get(t)!;
  return {
    totalTrades: list.length,
    actualNet,
    mistakeTrades: withMistake.length,
    mistakeNet,
    cleanNet: actualNet - mistakeNet,
    cleanWinRate: winRateOf(withoutMistake),
    mistakeWinRate: winRateOf(withMistake),
    mistakes: groupBy(list, t => tagsById.get(t)!),
    emotions: groupBy(list, emotionsOf),
    emotionTrades: list.filter(t => emotionsOf(t).length > 0).length,
    overallWinRate: winRateOf(list),
  };
}
