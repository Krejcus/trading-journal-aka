/** Index bodu nejblíž pozici kurzoru; `null` mimo graf. */
export const pointAt = (x: number, left: number, width: number, count: number): number | null => {
  if (count < 2 || width <= 0 || x < left - 12 || x > left + width + 12) return null;
  return Math.max(0, Math.min(count - 1, Math.round(((x - left) / width) * (count - 1))));
};

/** Hodnota lomené čáry v místě `at`; za okrajem platí krajní bod. */
export const valueAt = (xs: number[], ys: number[], at: number): number => {
  let lo = 0, hi = xs.length - 1;
  if (at <= xs[lo]) return ys[lo];
  if (at >= xs[hi]) return ys[hi];
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= at) lo = mid; else hi = mid; }
  return ys[lo] + ((at - xs[lo]) / (xs[hi] - xs[lo])) * (ys[hi] - ys[lo]);
};

/** Sklony hladké křivky, která projde každým bodem a nikde ho nepřestřelí: na vrcholu a dně je sklon nulový. */
export const slopes = (xs: number[], ys: number[]): number[] => {
  const rise = xs.slice(1).map((x, i) => (ys[i + 1] - ys[i]) / (x - xs[i]));
  return xs.map((_, i) => {
    const before = rise[i - 1], after = rise[i];
    if (before === undefined || after === undefined) return before ?? after ?? 0;
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
};

/** Směr úseků podle větších pohybů: 1 = klesá, 0 = roste. Obrat menší než `turn` směr nemění; index i patří úseku končícímu v bodě i. */
export const swings = (values: number[], turn: number): number[] => {
  const falls = values.map(() => 0); let hi = 0, lo = 0, from = 0, falling: boolean | null = null;
  const close = (at: number, was: boolean) => { for (let i = from + 1; i <= at; i++) falls[i] = Number(was); from = at; };
  for (let i = 1; i < values.length; i++) {
    if (values[i] >= values[hi]) hi = i;
    if (values[i] <= values[lo]) lo = i;
    if (falling !== true && values[hi] - values[i] > turn) { close(hi, false); falling = true; lo = i; }
    else if (falling !== false && values[i] - values[lo] > turn) { close(lo, true); falling = false; hi = i; }
  }
  close(values.length - 1, falling ?? values[values.length - 1] < values[0]);
  falls[0] = falls[1] ?? 0;
  return falls;
};
