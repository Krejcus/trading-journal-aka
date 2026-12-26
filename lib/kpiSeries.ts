/** Data pro malé grafy v KPI kartách. Čistě zobrazení: velká čísla v kartách se tu nepočítají. */
export interface DatedValue { date: string; value: number }
export interface Column { label: string; value: number }
export interface Dip { date: string; depth: number }

const MONTHS = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];
const DAY = 86_400_000, MAX_COLUMNS = 14;
const dayOf = (date: string) => (date || '').slice(0, 10);
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const shortDate = (date: string): string => { const [, month, day] = dayOf(date).split('-').map(Number); return month && day ? `${day}. ${month}.` : ''; };

/** Výsledek po dnech, od nejstaršího. */
export const dayTotals = (rows: DatedValue[]): DatedValue[] => {
  const sums = new Map<string, number>();
  for (const { date, value } of rows) { const day = dayOf(date); if (Number.isFinite(utc(day))) sums.set(day, (sums.get(day) ?? 0) + value); }
  return [...sums].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, value]) => ({ date, value }));
};

/** Sloupce po dnech, týdnech, měsících nebo rocích, podle délky období. Prázdné úseky uvnitř zůstávají jako nula. */
export const periodColumns = (rows: DatedValue[]): { unit: string; columns: Column[] } => {
  const days = dayTotals(rows);
  if (!days.length) return { unit: 'po dnech', columns: [] };
  const first = utc(days[0].date), last = utc(days[days.length - 1].date), months = (time: number) => { const d = new Date(time); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
  const monday = (time: number) => Math.floor((time / DAY + 3) / 7);
  if (days.length <= MAX_COLUMNS) return { unit: 'po dnech', columns: days.map(d => ({ label: shortDate(d.date), value: d.value })) };
  const pick = months(last) - months(first) < 3
    ? { unit: 'po týdnech', key: monday, name: (k: number) => `od ${shortDate(new Date((k * 7 - 3) * DAY).toISOString())}` }
    : months(last) - months(first) < MAX_COLUMNS
      ? { unit: 'po měsících', key: months, name: (k: number) => (Math.floor(months(first) / 12) === Math.floor(months(last) / 12) ? MONTHS[k % 12] : `${(k % 12) + 1}/${Math.floor(k / 12)}`) }
      : { unit: 'po letech', key: (time: number) => new Date(time).getUTCFullYear(), name: (k: number) => String(k) };
  const from = pick.key(first), columns = Array.from({ length: pick.key(last) - from + 1 }, (_, i) => ({ label: pick.name(from + i), value: 0 }));
  for (const d of days) columns[pick.key(utc(d.date)) - from].value += d.value;
  return { unit: pick.unit, columns };
};

/** Propad pod dosavadním vrcholem, zhuštěný na nejvýš `limit` bodů. Nejhlubší místo se nikdy neztratí. */
export const drawdownDips = (points: Dip[], limit = 56): Dip[] => {
  if (points.length <= limit) return points;
  return Array.from({ length: limit }, (_, i) => points.slice(Math.floor((i * points.length) / limit), Math.floor(((i + 1) * points.length) / limit)).reduce((deep, p) => (p.depth > deep.depth ? p : deep)));
};
/** Propad počítaný z jednotlivých výsledků (režim R). */
export const dipsOf = (rows: DatedValue[]): Dip[] => { let sum = 0, top = 0; return rows.map(({ date, value }) => { sum += value; top = Math.max(top, sum); return { date, depth: top - sum }; }); };

/** Kolik obchodů skončilo v kterém pásmu násobku risku. */
export const rHistogram = (results: number[]): { label: string; value: number; tone: 'win' | 'loss' | 'even'; hint: string }[] => {
  const bins = [
    { label: 'horší než −1R', tone: 'loss', test: (r: number) => r < -1.05 }, { label: 'kolem −1R', tone: 'loss', test: (r: number) => r >= -1.05 && r <= -0.95 },
    { label: '−1 až 0R', tone: 'loss', test: (r: number) => r > -0.95 && r < -0.05 }, { label: 'na nule', tone: 'even', test: (r: number) => Math.abs(r) <= 0.05 },
    { label: '0 až 1R', tone: 'win', test: (r: number) => r > 0.05 && r < 1 }, { label: '1 až 2R', tone: 'win', test: (r: number) => r >= 1 && r < 2 },
    { label: '2 až 3R', tone: 'win', test: (r: number) => r >= 2 && r < 3 }, { label: '3R a víc', tone: 'win', test: (r: number) => r >= 3 },
  ] as const;
  return bins.map(({ label, tone, test }) => { const value = results.filter(test).length; return { label, value, tone, hint: `${label}: ${value}×` }; });
};
