/**
 * Zmenší počet bodů equity křivky pro vykreslení. Statistiky i osa Y dál počítají
 * se všemi body; tady jde jen o to, aby graf nekreslil tisíce bodů do pár set pixelů.
 *
 * Zachová: první a poslední bod, v každém úseku minimum a maximum equity (tedy všechny
 * vrcholy a propady viditelné v daném rozlišení) a každý bod s událostí (výplata, incident).
 * Pořadí bodů se nemění a vrací se původní objekty.
 */
export const downsampleEquityPoints = <T extends { equity: number; event?: unknown }>(
  points: readonly T[],
  maxPoints = 600,
): T[] => {
  const n = points.length;
  if (n <= maxPoints || maxPoints < 4) return points as T[];
  const buckets = Math.floor((maxPoints - 2) / 2);
  const middle = n - 2;
  const out: T[] = [points[0]];
  for (let b = 0; b < buckets; b++) {
    const from = 1 + Math.floor((b * middle) / buckets);
    const to = 1 + Math.floor(((b + 1) * middle) / buckets);
    if (to <= from) continue;
    let lo = from, hi = from;
    for (let i = from; i < to; i++) {
      const eq = points[i].equity;
      if (eq < points[lo].equity) lo = i;
      if (eq > points[hi].equity) hi = i;
    }
    for (let i = from; i < to; i++) {
      if (i === lo || i === hi || points[i].event) out.push(points[i]);
    }
  }
  out.push(points[n - 1]);
  return out;
};
