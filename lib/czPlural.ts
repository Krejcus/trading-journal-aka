/** České skloňování s číslem: 1 obchod / 2 obchody / 5 obchodů (0 a zlomky → tvar pro 5+). */
export const plural = (n: number, one: string, few: string, many: string): string => {
  const a = Math.abs(n);
  return a === 1 ? one : Number.isInteger(a) && a >= 2 && a <= 4 ? few : many;
};

/** „1 obchod“, „3 obchody“, „12 obchodů“. */
export const nTrades = (n: number): string => `${n} ${plural(n, 'obchod', 'obchody', 'obchodů')}`;
