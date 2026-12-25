/** Index bodu nejblíž pozici kurzoru; `null` mimo graf. */
export const pointAt = (x: number, left: number, width: number, count: number): number | null => {
  if (count < 2 || width <= 0 || x < left - 12 || x > left + width + 12) return null;
  return Math.max(0, Math.min(count - 1, Math.round(((x - left) / width) * (count - 1))));
};

/** Vloží bod přesně tam, kde křivka protíná výchozí hodnotu, aby každý úsek ležel celý nad ní, nebo celý pod ní. */
export const splitAtBaseline = (xs: number[], ys: number[], zero: number): { x: number[]; y: number[] } => {
  const x: number[] = [], y: number[] = [];
  xs.forEach((at, i) => {
    const from = ys[i - 1], to = ys[i];
    if (i > 0 && (from - zero) * (to - zero) < 0) {
      x.push(xs[i - 1] + ((zero - from) / (to - from)) * (at - xs[i - 1]));
      y.push(zero);
    }
    x.push(at); y.push(to);
  });
  return { x, y };
};
