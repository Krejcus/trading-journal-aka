/** New York wall clock and trading periods for the 18:00 equity-index session. */
type SessionHour = Readonly<{ hour: number; day: string; week: string }>;

const newYork = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', hourCycle: 'h23',
});

// New York offsets and DST changes fall on whole UTC hours in modern futures
// history. Keep two bounded generations so long replays can also seek backwards.
const MAX_HOURS = 16_384;
let current = new Map<number, SessionHour>();
let previous = new Map<number, SessionHour>();

export function newYorkSessionHour(unixSeconds: number): SessionHour {
  const utcHour = Math.floor(unixSeconds / 3600);
  const known = current.get(utcHour) ?? previous.get(utcHour);
  if (known) return known;
  const parts = Object.fromEntries(newYork.formatToParts(unixSeconds * 1000).map(p => [p.type, p.value]));
  const hour = Number(parts.hour);
  const local = new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day + (hour >= 18 ? 1 : 0)));
  const day = local.toISOString().slice(0, 10);
  local.setUTCDate(local.getUTCDate() + 1 - (local.getUTCDay() || 7));
  const result = Object.freeze({ hour, day, week: local.toISOString().slice(0, 10) });
  if (utcHour >= 0) {
    if (current.size >= MAX_HOURS) { previous = current; current = new Map(); }
    current.set(utcHour, result);
  }
  return result;
}

export const tradingDayKey = (unixSeconds: number) => newYorkSessionHour(unixSeconds).day;
