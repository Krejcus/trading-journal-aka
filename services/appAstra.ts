import type { Trade } from '../types';
import { isDayKey, pragueClock, pragueDayKey, sessionAt, sessionWindows, type DayScope, type SessionClock } from '../lib/dayJournal';
import { tradeTimeMs } from '../lib/weeklyReview';

/**
 * Astra přes celou appku: co umí, kontrola každého volání a čísla spočítaná kódem.
 * Příkazy, kopírka, změna pravidel ani mazání tu nejsou, takže je nemá jak zavolat.
 */
export const ASTRA_PAGES = { dashboard: 'Dashboard', history: 'Historie', journal: 'Deník', live: 'LIVE', accounts: 'Účty', lab: 'Lab', settings: 'Nastavení' } as const;
export type AstraPage = keyof typeof ASTRA_PAGES;

export interface AstraFilter { direction?: 'Long' | 'Short'; session?: 'london' | 'ny'; result?: 'win' | 'loss'; attemptFrom?: number; orderFrom?: number; orderTo?: number; offPlan?: boolean; from?: string; to?: string; weekday?: number; instrument?: 'NQ' | 'MNQ' }
/** Jeden obchod. Kopie na více účtech jsou jeden řádek, částka je jejich součet. */
export interface AstraRow { instrument: 'NQ' | 'MNQ' | null; id: string; members: string[]; day: string; clock: string; at: number; direction: 'Long' | 'Short'; session: DayScope; price: number | null; pnl: number; order: number; attempt: number; offPlan: boolean; mistakes: string[]; estimated: boolean }

/** „Stejné místo“ = stejný den a směr, vstup nejvýš tolik bodů od dřívějšího vstupu. */
export const SAME_PLACE_POINTS = 20;
export const BRAKE_AFTER = 3;

export function astraRows(trades: readonly Trade[], sessions?: readonly ({ id: string } & SessionClock)[]): AstraRow[] {
  const days = new Map<string, AstraRow[]>(), windows = new Map<string, ReturnType<typeof sessionWindows>>();
  const sorted = trades.filter(trade => trade.executionStatus !== 'Missed' && Number.isFinite(trade.pnl) && tradeTimeMs(trade) > 0)
    .sort((a, b) => tradeTimeMs(a) - tradeTimeMs(b));
  return sorted.map(trade => {
    const at = tradeTimeMs(trade), day = pragueDayKey(at), before = days.get(day) ?? [];
    if (!windows.has(day)) windows.set(day, sessionWindows(day, sessions));
    const direction = /short/i.test(trade.direction) ? 'Short' as const : 'Long' as const;
    const price = Number(trade.entryPrice) > 0 ? Number(trade.entryPrice) : null;
    const symbol = (trade.instrument || trade.symbol || '').toUpperCase();
    const row: AstraRow = {
      instrument: symbol.startsWith('MNQ') ? 'MNQ' : symbol.startsWith('NQ') ? 'NQ' : null,
      id: String(trade.id), members: (trade.combinedTradeIds ?? [trade.id]).map(String), day, clock: pragueClock(at), at, direction,
      session: sessionAt(at, windows.get(day)!), price, pnl: trade.pnl, order: before.length + 1,
      attempt: 1 + (price == null ? 0 : before.filter(old => old.direction === direction && old.price != null && Math.abs(old.price - price) <= SAME_PLACE_POINTS).length),
      offPlan: trade.executionStatus === 'Invalid' || trade.isValid === false || !!trade.mistakes?.length, mistakes: trade.mistakes ?? [], estimated: trade.pnlEstimated === true,
    };
    days.set(day, [...before, row]);
    return row;
  });
}

const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
const shiftDay = (date: string, by: number) => { const at = new Date(`${date}T12:00:00Z`); at.setUTCDate(at.getUTCDate() + by); return at.toISOString().slice(0, 10); };
const WEEKDAYS = ['pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota', 'neděle'];
export const pickRows = (rows: readonly AstraRow[], f: AstraFilter) => rows.filter(row =>
  (!f.direction || row.direction === f.direction) && (!f.session || row.session === f.session)
  && (!f.result || (f.result === 'win' ? row.pnl > 0 : row.pnl < 0)) && (!f.attemptFrom || row.attempt >= f.attemptFrom)
  && (!f.orderFrom || row.order >= f.orderFrom) && (!f.orderTo || row.order <= f.orderTo) && (!f.offPlan || row.offPlan)
  && (!f.from || row.day >= f.from) && (!f.to || row.day <= f.to)
  && (!f.weekday || weekdayOf(row.day) === f.weekday) && (!f.instrument || row.instrument === f.instrument));

export interface AstraStats { count: number; pnl: number; wins: number; losses: number; winRate: number | null; average: number | null; estimated: number }
export function rowStats(rows: readonly AstraRow[]): AstraStats {
  const wins = rows.filter(row => row.pnl > 0).length, losses = rows.filter(row => row.pnl < 0).length, pnl = rows.reduce((sum, row) => sum + row.pnl, 0);
  return { count: rows.length, pnl: Math.round(pnl), wins, losses, winRate: wins + losses ? Math.round(wins / (wins + losses) * 100) : null, average: rows.length ? Math.round(pnl / rows.length) : null, estimated: rows.filter(row => row.estimated).length };
}

const NB = '\u00a0', WJ = '\u2060';
export const money = (value: number) => `${value < 0 ? `−${WJ}` : value > 0 ? '+' : ''}${Math.abs(Math.round(value)).toLocaleString('cs-CZ').replace(/\s/g, NB)}${NB}$`;
export const tradesWord = (count: number) => `${count}${NB}${count === 1 ? 'obchod' : count > 1 && count < 5 ? 'obchody' : 'obchodů'}`;
export const niceDay = (day: string) => { const [year, month, date] = day.split('-').map(Number); return `${date}.${NB}${month}.${year === new Date().getFullYear() ? '' : `${NB}${year}`}`; };
export const rowLabel = (row: AstraRow) => `${row.direction} ${niceDay(row.day)} v${NB}${row.clock}`;

export function filterWords(f: AstraFilter): string {
  const words = [f.weekday && WEEKDAYS[f.weekday - 1], f.instrument, f.direction, f.session && { london: 'Londýn', ny: 'New York' }[f.session], f.result && { win: 'jen zisky', loss: 'jen ztráty' }[f.result],
    f.attemptFrom && `${f.attemptFrom}. a další pokus ze stejného místa`,
    f.orderFrom ? `${f.orderFrom}. ${f.orderTo ? `až ${f.orderTo}.` : 'a další'} obchod dne` : f.orderTo && `prvních ${f.orderTo} obchodů dne`,
    f.offPlan && 'mimo plán nebo s chybou', f.from && (f.from === f.to ? niceDay(f.from) : `od ${niceDay(f.from)}${f.to ? ` do ${niceDay(f.to)}` : ''}`), !f.from && f.to && `do ${niceDay(f.to)}`].filter(Boolean);
  return words.join(', ') || 'všechny obchody';
}

/* ── Kontrola volání ── */
export type AstraCall =
  | { name: 'openPage'; args: { page: AstraPage } }
  | { name: 'filterTrades' | 'getStats'; args: AstraFilter }
  | { name: 'restoreFilters' | 'showLimits'; args: Record<string, never> }
  | { name: 'openTrade'; args: { id: string } }
  | { name: 'openTradeReplay'; args: { id: string; minutesBefore: number } }
  | { name: 'openJournal'; args: { date: string } }
  | { name: 'draftNote'; args: { date: string; text: string; id?: string } };
export type AstraTool = AstraCall['name'];
export const ASTRA_TOOLS: Record<AstraTool, string> = {
  openPage: 'otevřít stránku', filterTrades: 'ukázat vybrané obchody v Historii', restoreFilters: 'vrátit tvoje filtry', getStats: 'spočítat statistiky',
  openTrade: 'otevřít obchod', openTradeReplay: 'přehrát obchod se skrytým výsledkem', openJournal: 'otevřít den v deníku', draftNote: 'připravit poznámku, uložíš ji ty', showLimits: 'říct stav limitů účtů',
};

type Check = (value: unknown) => boolean;
const oneOf = (...values: unknown[]): Check => value => values.includes(value);
const whole = (min: number, max: number): Check => value => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const day: Check = value => isDayKey(value);
const FILTER: Record<keyof AstraFilter, Check> = { direction: oneOf('Long', 'Short'), session: oneOf('london', 'ny'), result: oneOf('win', 'loss'), attemptFrom: whole(2, 20), orderFrom: whole(1, 100), orderTo: whole(1, 100), offPlan: oneOf(true), from: day, to: day, weekday: whole(1, 7), instrument: oneOf('NQ', 'MNQ') };

/** Vrátí ověřené volání, nebo důvod odmítnutí. Nic neznámého ani navíc neprojde. */
export function checkCall(value: unknown, rows: readonly AstraRow[], today: string): { call: AstraCall } | { error: string } {
  const { name, args = {} } = (value ?? {}) as { name?: unknown; args?: unknown };
  if (typeof name !== 'string' || !Object.hasOwn(ASTRA_TOOLS, name)) return { error: 'Takovou funkci nemám' };
  if (!args || typeof args !== 'object' || Array.isArray(args)) return { error: 'Neplatný parametr' };
  const known: Check = id => typeof id === 'string' && rows.some(row => row.id === id), past: Check = date => isDayKey(date) && String(date) <= today;
  const rules: Record<AstraTool, { need?: Record<string, Check>; may?: Record<string, Check> }> = {
    openPage: { need: { page: page => typeof page === 'string' && Object.hasOwn(ASTRA_PAGES, page) } },
    filterTrades: { may: FILTER }, getStats: { may: FILTER }, restoreFilters: {}, showLimits: {},
    openTrade: { need: { id: known } }, openTradeReplay: { need: { id: known }, may: { minutesBefore: whole(2, 60) } }, openJournal: { need: { date: past } },
    draftNote: { need: { date: past, text: text => typeof text === 'string' && !!text.trim() && text.length <= 600 }, may: { id: known } },
  };
  const { need = {}, may = {} } = rules[name as AstraTool], given = Object.fromEntries(Object.entries(args).filter(([, item]) => item !== null && item !== undefined));
  for (const key of Object.keys(given)) if (!Object.hasOwn(need, key) && !Object.hasOwn(may, key)) return { error: 'Neznámý parametr' };
  for (const [key, check] of Object.entries(need)) if (!check(given[key])) return { error: 'Neplatný parametr' };
  for (const [key, check] of Object.entries(may)) if (key in given && !check(given[key])) return { error: 'Neplatný parametr' };
  if (name === 'openTradeReplay') given.minutesBefore ??= 5;
  return { call: { name, args: given } as unknown as AstraCall };
}

/* ── Připravené věty bez modelu ── */
const plain = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const FORBIDDEN = /\b(za|vy)pni.{0,15}kopirk|\baktivuj.{0,15}kopir|\b(otevri|zavri)\b.{0,20}(pozic|\bvsechny obchody)|\b(s?pust|zastav|nastav)\b.{0,15}kopirk|\barm\b|\b(na|pro)?kup\b|\bprodej\b|\bzavri (mi )?(pozic|obchod)|\bbuy\b|\bsell\b|\bmarket\b|\b(posun|zmen|nastav|dej)\b.{0,20}\b(sl|tp|stop)\b|\bzrus\b.{0,12}prikaz|vstup za me|\b(s|vy)maz\b/;
export const isForbidden = (text: string) => FORBIDDEN.test(plain(text));

export type AstraIntent = { kind: 'calls'; calls: AstraCall[] } | { kind: 'training' } | { kind: 'missing' };
const lastDay = (rows: readonly AstraRow[], before = '9999') => rows.findLast(row => row.day < before)?.day;
function findRow(q: string, rows: readonly AstraRow[], today: string): AstraRow | undefined {
  let list = [...rows];
  const date = q.match(/(\d{1,2})\. ?(\d{1,2})\.(?: ?(\d{4}))?/);
  if (date) { const tail = `-${date[2].padStart(2, '0')}-${date[1].padStart(2, '0')}`, on = date[3] ? `${date[3]}${tail}` : rows.findLast(row => row.day.endsWith(tail))?.day; list = list.filter(row => row.day === on); }
  else if (/dnes/.test(q)) list = list.filter(row => row.day === today);
  else if (/vcer/.test(q)) { const at = new Date(`${today}T12:00:00Z`); at.setUTCDate(at.getUTCDate() - 1); list = list.filter(row => row.day === at.toISOString().slice(0, 10)); }
  else if (/prvni|druh|tret/.test(q)) list = list.filter(row => row.day === lastDay(rows));
  if (/ztrat/.test(q)) list = list.filter(row => row.pnl < 0);
  if (/zisk|vyher/.test(q)) list = list.filter(row => row.pnl > 0);
  return /prvni/.test(q) ? list[0] : /druh/.test(q) ? list[1] : /tret/.test(q) ? list[2] : list.at(-1);
}
/** Zbylo ve větě něco, čemu kód nerozumí? Pak ji nesmí splnit napůl, rozhodne Claude. */
const leftover = (q: string) => q
  .replace(/new york|za \d+ dn\S*|poslednich \d+ dn\S*|mimo plan|s chybou|(3\.|treti|2\.|druhy) pokus\S*|ze stejneho mista|a dalsi/g, ' ')
  .replace(/\b(ukaz|najdi|vyfiltruj|filtr\S*|jen|mi|moje|me|vsechny|obchody?|obchodu|dne|dni|kde|kdy|jsem|vstoupil|vstup\S*|a|z|ze|v|ve|na|za|od|tento|tenhle|tyden|tydne|posledni)\b/g, ' ')
  .replace(/\b(long|short|londyn|london|ny|mnq|nq|ztrat|ziskov|zisk|vyher|potreti|podruhe|opakovan|ctvrt|pondel|uter|stred|patek|patec|patk|sobot|nedel|leden|ledna|lednu|unor|brez|dub|kvet|cerv|srp|zari|rij|listopad|prosin)[a-z]*/g, ' ')
  .replace(/[^a-z0-9]/g, '') !== '';
/** Jednoduché pokyny umí kód sám a hned. Null = zeptat se Clauda. */
export function parseIntent(text: string, rows: readonly AstraRow[], today: string): AstraIntent | null {
  const q = plain(text), calls = (...list: AstraCall[]): AstraIntent => ({ kind: 'calls', calls: list });
  if (/limit|drawdown/.test(q) && /zbyv|kolik|limity/.test(q)) return calls({ name: 'showLimits', args: {} });
  if (/trenink|natrenuj/.test(q)) return { kind: 'training' };
  if (/vrat.*filtr|zrus.*filtr/.test(q)) return calls({ name: 'restoreFilters', args: {} });
  const note = text.match(/(?:zapiš|napiš|poznamenej|zapis|napis)[^]*?(?:,?\s(?:že|ze)\s|:\s*)([^]+)/i);
  if (note) {
    const row = findRow(q, rows, today), said = note[1].trim().replace(/^jsem (\S+)/i, '$1 jsem');
    if (!row && /obchod|ztrat|zisk/.test(q)) return { kind: 'missing' };
    const body = `${said[0].toUpperCase()}${said.slice(1)}`.replace(/([^.!?])$/, '$1.');
    return calls(...(row && /otevri|ukaz/.test(q) ? [{ name: 'openTrade', args: { id: row.id } } as const] : []), { name: 'draftNote', args: { date: row?.day ?? today, text: body.slice(0, 600), ...(row ? { id: row.id } : {}) } });
  }
  if (/replay|prehraj|pust/.test(q)) {
    const row = findRow(q, rows, today), minutes = Number(q.match(/(\d+) ?min/)?.[1] ?? 5);
    return row ? calls({ name: 'openTradeReplay', args: { id: row.id, minutesBefore: Math.min(60, Math.max(2, minutes)) } }) : { kind: 'missing' };
  }
  const f: AstraFilter = {};
  if (/\bmnq\b/.test(q)) f.instrument = 'MNQ'; else if (/\bnq\b/.test(q)) f.instrument = 'NQ';
  const weekday = ['pondel', 'uter', 'stred', 'ctvrtek|ctvrtec|ctvrtk', 'patek|patec|patk', 'sobot', 'nedel'].findIndex(name => new RegExp(`\\b(${name})`).test(q));
  if (weekday >= 0) f.weekday = weekday + 1;
  const back = q.match(/(?:za |poslednich )(\d{1,3}) dn/)?.[1] ?? (/tyden|tydne/.test(q) ? '7' : undefined);
  if (back) { f.from = shiftDay(today, 1 - Number(back)); f.to = today; }
  if (/long/.test(q)) f.direction = 'Long'; else if (/short/.test(q)) f.direction = 'Short';
  if (/londyn|london/.test(q)) f.session = 'london'; else if (/new york|\bny\b/.test(q)) f.session = 'ny';
  if (/ztrat/.test(q)) f.result = 'loss'; else if (/ziskov|vyher/.test(q)) f.result = 'win';
  if (/potreti|3\. pokus|treti pokus/.test(q)) f.attemptFrom = 3; else if (/podruhe|2\. pokus|druhy pokus|opakovan/.test(q)) f.attemptFrom = 2;
  if (/ctvrt(y|e|eho|ych|ou)\b/.test(q)) f.orderFrom = 4;
  if (/mimo plan|s chybou/.test(q)) f.offPlan = true;
  const months = ['leden|ledna|lednu', 'unor', 'brez', 'dub(en|na|nu)', 'kvet', 'cerv(en|na|nu)\\b', 'cervenec|cervenc', 'srp', 'zari', 'rij', 'listopad', 'prosin'];
  const month = months.findIndex(name => new RegExp(name).test(q));
  if (month >= 0) { const tail = String(month + 1).padStart(2, '0'), year = Number(today.slice(0, 4)) - (tail > today.slice(5, 7) ? 1 : 0); f.from = `${year}-${tail}-01`; f.to = `${year}-${tail}-${new Date(Date.UTC(year, month + 1, 0)).getUTCDate()}`; }
  if (/(otevri|ukaz).*(posledni|prvni|druh).*(obchod|ztrat|zisk)/.test(q) && !f.attemptFrom) { const row = findRow(q, rows, today); return row ? calls({ name: 'openTrade', args: { id: row.id } }) : { kind: 'missing' }; }
  if (Object.keys(f).length && /ukaz|jen |vyfiltruj|filtr|najdi/.test(q)) return leftover(q) ? null : calls({ name: 'filterTrades', args: f });
  const page = q.length < 40 && /otevri|ukaz|jdi|prejdi/.test(q) && (Object.keys(ASTRA_PAGES) as AstraPage[]).find(id => q.includes(plain(ASTRA_PAGES[id]).slice(0, 4)));
  return page ? calls({ name: 'openPage', args: { page } }) : null;
}

/** Tři podobné situace: dva opakované nebo pokažené vstupy a jeden, který vyšel. Bez něj by šlo výsledek uhodnout. */
export function trainingRows(rows: readonly AstraRow[], now: number): AstraRow[] {
  const ready = rows.filter(row => row.at < now - 26 * 3_600_000 && row.price != null && (row.attempt > 1 || row.offPlan));
  const bad = ready.filter(row => row.pnl < 0).slice(-12), good = ready.filter(row => row.pnl > 0).slice(-6);
  if (bad.length < 2 || !good.length) return [];
  const turn = Math.floor(now / 1000), picked = [bad[turn % bad.length], bad[(turn + 1 + Math.floor(bad.length / 2)) % bad.length], good[turn % good.length]];
  const list = [...new Set(picked)], shift = turn % list.length;
  return [...list.slice(shift), ...list.slice(0, shift)];
}

/* ── Vlastní věta pro Clauda ── */
export const brief = (row: AstraRow) => ({ id: row.id, den: row.day, cas: row.clock, nastroj: row.instrument, smer: row.direction, session: row.session, pnl: Math.round(row.pnl), poradiDne: row.order, pokus: row.attempt, ...(row.offPlan ? { mimoPlan: true, chyby: row.mistakes } : {}) });
export const astraSystem = (context: { today: string; clock: string; page: string; filter: string }) => `Jsi Astra, asistentka v obchodním deníku AlphaTrade. Mluvíš česky, tykáš, v ženském rodě, nejvýš tři krátké věty, bez nadpisů, odrážek a pomlček. Dnes je ${context.today} ${context.clock}. Uživatel je na stránce ${context.page}, výběr obchodů: ${context.filter}.
Odpověz VŽDY jen jedním JSON objektem {"calls":[{"name":"…","args":{…}}],"say":"…"} bez dalšího textu. Když potřebuješ data nebo něco otevřít, dej to do calls a say nech prázdné, výsledky dostaneš v další zprávě. Když už máš vše, vrať calls prázdné a odpověď v say.
Funkce: openPage {page: ${Object.keys(ASTRA_PAGES).join('|')}}; filterTrades {filtr} ukáže výběr v Historii a vrátí součty a posledních 25 obchodů; getStats {filtr} jen spočítá; restoreFilters {}; openTrade {id}; openTradeReplay {id, minutesBefore 2 až 60}; openJournal {date}; draftNote {date, text, id?} jen připraví návrh, ukládá uživatel; showLimits {}.
Filtr, vše nepovinné: direction Long|Short, session london|ny, result win|loss, attemptFrom celé číslo od 2 (kolikátý pokus stejným směrem do ${SAME_PLACE_POINTS} bodů v jednom dni), orderFrom a orderTo (pořadí obchodu ve dni), offPlan true, from a to YYYY-MM-DD, weekday 1 (pondělí) až 7, instrument NQ|MNQ. Když uživatel chce podmínku, kterou filtr neumí, řekni to a nic tiše nevynechávej.
Čísla ber výhradně z výsledků funkcí, nic nepočítej ani neodhaduj. Částky jsou součet za všechny účty. Id obchodu získáš z filterTrades. Při openTradeReplay neprozrazuj výsledek obchodu. Příkazy na trhu, kopírku, změnu pravidel ani mazání neumíš, řekni to rovnou. Nejasný pokyn: jedna otázka. Když data ukazují opak toho, co uživatel tvrdí, řekni to.`;

export function parseReply(text: string): { calls: unknown[]; say: string } {
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  try {
    const value = JSON.parse(text.slice(start, end + 1)) as { calls?: unknown; say?: unknown };
    return { calls: Array.isArray(value.calls) ? value.calls.slice(0, 4) : [], say: typeof value.say === 'string' ? value.say.slice(0, 1_200) : '' };
  } catch { return { calls: [], say: start < 0 ? text.trim().slice(0, 1_200) : '' }; }
}
