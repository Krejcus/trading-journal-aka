/**
 * Doplnění mezer v order flow z historie obchodů Rithmicu (Filip 1. 12. 2026: Mac usnul se zavřeným víkem,
 * bubliny 14 h chyběly). Stálá služba drží přihlášení k účtu, takže noční archiv historii při ní nestahuje
 * (druhé přihlášení by jedno z nich odpojilo) — mezeru si proto dotáhne služba sama SVÝM spojením k historii.
 *
 * JEN ZOBRAZENÍ (INV-UI-04): nic odsud nesmí do cen pro příkazy. Čistá logika bez sítě a disku.
 * Objem po minutách a cenách je z historie úplný; bubliny jen PŘIBLIŽNÉ (historie nemá číslo agresivního
 * příkazu — slučují se dílčí obchody téže strany v těsném sledu, stejně jako archiv `orderFlowFromRaw`).
 */
import { orderFlowFromRaw, type OrderFlowRaw } from '../orderFlowArchive';
import type { OrderFlowCells, OrderFlowTradeRow } from './orderFlowAggregator';

/** Řádek historie obchodů (`RithmicClient.tickBarReplay`). `bidVolume` = agresivní KUPUJÍCÍ (ověřeno 28. 11.). */
export interface HistoryTradeRow { sec: number; usecs: number; price: number; volume: number; bidVolume: number; askVolume: number }

/** Souvislé okno nepokrytých minut od nejstarší, nejvýš `maxMinutes` dlouhé: [od, do) v sekundách, nebo null. */
export function nextGapWindow(uncovered: readonly number[], maxMinutes: number): [number, number] | null {
  if (uncovered.length === 0) return null;
  const sorted = [...uncovered].sort((a, b) => a - b);
  const from = sorted[0];
  let to = from + 60;
  for (let i = 1; i < sorted.length && (to - from) / 60 < maxMinutes; i += 1) {
    if (sorted[i] !== to) break;
    to += 60;
  }
  return [from, to];
}

/**
 * Řádky historie z okna [fromSec, toSec) → minuty (VŠECHNY minuty okna, i bez obchodu = prázdné buňky; zavřený
 * trh je „pokryto, nic se neobchodovalo“) a přibližné velké obchody ve formátu živé služby.
 */
export function historyToOrderFlow(rows: readonly HistoryTradeRow[], options: { tickSize: number; floor: number; fromSec: number; toSec: number }): {
  minutes: Array<{ minute: number; cells: OrderFlowCells }>;
  trades: OrderFlowTradeRow[];
} {
  const n = rows.length;
  const raw: OrderFlowRaw = {
    header: { v: 2, contract: '', tradeDate: '', tickSize: options.tickSize, session: { start: options.fromSec, end: options.toSec }, complete: true, count: n, startSec: options.fromSec },
    dsec: new Int32Array(n), usecs: new Int32Array(n), priceTicks: new Int32Array(n), size: new Int32Array(n), side: new Int32Array(n),
  };
  for (let i = 0; i < n; i += 1) {
    const row = rows[i];
    raw.dsec[i] = row.sec - options.fromSec;
    raw.usecs[i] = row.usecs;
    raw.priceTicks[i] = Math.round(row.price / options.tickSize);
    raw.size[i] = row.volume;
    // Stejné přísné pravidlo jako archiv (orderFlowBackfill): obě strany zároveň = bez strany (critic 1. 12., P3-1).
    raw.side[i] = row.bidVolume > 0 && row.askVolume === 0 ? 1 : row.askVolume > 0 && row.bidVolume === 0 ? -1 : 0;
  }
  const built = orderFlowFromRaw(raw, { floor: options.floor });
  const minutes: Array<{ minute: number; cells: OrderFlowCells }> = [];
  for (let minute = options.fromSec; minute < options.toSec; minute += 60) minutes.push({ minute, cells: built.minutes.get(minute) ?? [] });
  const trades: OrderFlowTradeRow[] = built.trades.map(([id, start, , side, size, fills, lo, hi, avg]) => [id, start, side, size, fills, lo, hi, avg]);
  return { minutes, trades };
}

const cellsVolume = (cells: OrderFlowCells): number => { let sum = 0; for (let i = 0; i < cells.length; i += 4) sum += cells[i + 1] + cells[i + 2] + cells[i + 3]; return sum; };

/**
 * Jen minuty, jejichž objem z obchodů sedí s minutovou svíčkou historie (±1 %, aspoň 1 ks) — zkrácená odpověď,
 * vyřazené řádky ani zpožděná historie se tak neuloží jako „úplné“ (critic 1. 12., P2-1). Minuta bez svíčky a bez
 * obchodu platí jen v ZAVŘENÉM trhu (`closed`); v otevřeném trhu zůstane nepokrytá a zkusí se později.
 */
export function verifiedMinutes(
  minutes: ReadonlyArray<{ minute: number; cells: OrderFlowCells }>,
  bars: ReadonlyArray<{ time: number; volume: number }>,
  closed: (minute: number) => boolean,
): Array<{ minute: number; cells: OrderFlowCells }> {
  const candle = new Map(bars.map((bar) => [bar.time, bar.volume]));
  return minutes.filter(({ minute, cells }) => {
    const flow = cellsVolume(cells);
    const volume = candle.get(minute);
    if (volume === undefined) return flow === 0 && closed(minute);
    return Math.abs(flow - volume) <= Math.max(1, volume * 0.01);
  });
}
