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
