/**
 * Pravidla dne (záložka Risk, 14. 12. 2026): denní ztráta, max obchodů, ztráty v řadě, cooldown, obchodní okna,
 * denní cíl, vlastní limity účtů a ruční zámek dne. Hlídá je VÝHRADNĚ služba na Macu (appka jen zobrazuje, INV-UI-03).
 *
 * Co pravidla dělají (INV-RISK-02): blokují jen NOVÉ riziko — vstup a přikoupení z grafu (cesta `solo`) a vstup
 * leadera kopírky (cesta `leader`). Zavření, SL, TP, posuny a rušení nikdy. Kopie followerů se nefiltrují: vynechat
 * kopii by založilo záměrnou divergenci (INV-RISK-03) — když pravidlo zastaví leadera, není co kopírovat.
 *
 * Neznámé ≠ bezpečné (INV-RISK-01, INV-DEFAULT-02): když pravidlo potřebuje údaj (ztráta dne, MLL) a ten chybí nebo
 * je starý, vstup neprojde. Ztráta dne = min(součet vlastních zavřených obchodů, čisté realized P&L brokera).
 * Den končí v 17:00 America/Chicago (INV-RISK-04, sdílený výpočet). Obchodní okna jsou v čase Europe/Prague.
 *
 * Jen zpřísnit: jakmile dnes proběhl obchod nebo je kopírka zapnutá, změna pravidel smí pravidla jen zpřísnit
 * (`weakerChanges`). Zámek dne odemknout nejde vůbec, platí do konce session.
 */
import { tradovateSessionEndAt } from '../copierArmSession';
import type { LocalExecClose } from './localExec';

export type RiskAction = { kind: 'pause'; minutes: number } | { kind: 'lock' };

export interface RiskWindow { id: string; name: string; from: string; to: string; on: boolean }

export interface RiskAccountRule {
  /** Vlastní max ztráta dne účtu v USD (0 = vypnuto). Přísnější než DLL propky. */
  ownLossUsd: number;
  /** Nové vstupy stojí, když do MLL zbývá méně než tolik USD (0 = vypnuto). */
  mllBufferUsd: number;
  /** Max kontraktů na jeden vstup na tomto účtu (0 = bez vlastního stropu). */
  maxContracts: number;
}

export interface RiskRules {
  version: 1;
  /** Hlavní vypínač. Vypnuto = nic se nehlídá (kromě ručního zámku dne). */
  enabled: boolean;
  dailyLossUsd: number;
  dailyLossAction: RiskAction;
  /** Zamknout den po dosažení zisku (0 = vypnuto). */
  dailyProfitUsd: number;
  maxTrades: number;
  /** Max obchodů se počítá zvlášť v každém okně. */
  maxTradesPerWindow: boolean;
  losingStreak: number;
  losingStreakAction: RiskAction;
  cooldown: { on: boolean; when: 'all' | 'loss'; minutes: number; doubleAfterSecondLoss: boolean };
  windows: { on: boolean; list: RiskWindow[]; lockAfterLast: boolean };
  /** Vstup, jehož SL by riskoval víc, než zbývá do denního limitu, neprojde (vyžaduje SL u vstupu). */
  stopWithinLimit: boolean;
  accounts: Record<string, RiskAccountRule>;
}

export const DEFAULT_RISK_RULES: RiskRules = {
  version: 1,
  enabled: false,
  dailyLossUsd: 600,
  dailyLossAction: { kind: 'lock' },
  dailyProfitUsd: 0,
  maxTrades: 6,
  maxTradesPerWindow: false,
  losingStreak: 2,
  losingStreakAction: { kind: 'pause', minutes: 20 },
  cooldown: { on: true, when: 'loss', minutes: 3, doubleAfterSecondLoss: true },
  windows: {
    on: false,
    list: [
      { id: 'w1', name: 'Londýn', from: '09:00', to: '11:30', on: true },
      { id: 'w2', name: 'New York', from: '15:30', to: '18:00', on: true },
    ],
    lockAfterLast: true,
  },
  stopWithinLimit: true,
  accounts: {},
};

const MAX_WINDOWS = 4;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const num = (value: unknown, min: number, max: number, integer = false): number | null => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) return null;
  if (integer && !Number.isInteger(value)) return null;
  return value;
};
const minutesOf = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

function action(value: unknown): RiskAction | null {
  if (typeof value !== 'object' || value === null) return null;
  const kind = (value as { kind?: unknown }).kind;
  if (kind === 'lock') return { kind: 'lock' };
  if (kind === 'pause') { const minutes = num((value as { minutes?: unknown }).minutes, 1, 720, true); return minutes === null ? null : { kind: 'pause', minutes }; }
  return null;
}

/** Přijme pravidla z appky, nebo řekne proč ne. Nic se nedoplňuje odhadem: neplatné pole = odmítnutí celé změny. */
export function parseRiskRules(raw: unknown): { ok: true; rules: RiskRules } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error: `pravidla: ${error}` });
  if (typeof raw !== 'object' || raw === null) return fail('chybí');
  const r = raw as Record<string, unknown>;
  if (r.version !== 1) return fail('neznámá verze');
  if (typeof r.enabled !== 'boolean') return fail('enabled');
  const dailyLossUsd = num(r.dailyLossUsd, 0, 100_000); if (dailyLossUsd === null) return fail('denní ztráta');
  const dailyLossAction = action(r.dailyLossAction); if (!dailyLossAction) return fail('akce denní ztráty');
  const dailyProfitUsd = num(r.dailyProfitUsd, 0, 1_000_000); if (dailyProfitUsd === null) return fail('denní cíl');
  const maxTrades = num(r.maxTrades, 0, 100, true); if (maxTrades === null) return fail('max obchodů');
  if (typeof r.maxTradesPerWindow !== 'boolean') return fail('max obchodů po oknech');
  const losingStreak = num(r.losingStreak, 0, 20, true); if (losingStreak === null) return fail('ztráty v řadě');
  const losingStreakAction = action(r.losingStreakAction); if (!losingStreakAction) return fail('akce ztrát v řadě');
  const c = r.cooldown as Record<string, unknown> | undefined;
  if (!c || typeof c.on !== 'boolean' || (c.when !== 'all' && c.when !== 'loss') || typeof c.doubleAfterSecondLoss !== 'boolean') return fail('cooldown');
  const coolMinutes = num(c.minutes, 1, 120, true); if (coolMinutes === null) return fail('délka cooldownu');
  const w = r.windows as Record<string, unknown> | undefined;
  if (!w || typeof w.on !== 'boolean' || typeof w.lockAfterLast !== 'boolean' || !Array.isArray(w.list)) return fail('okna');
  if (w.list.length > MAX_WINDOWS) return fail(`nejvýš ${MAX_WINDOWS} okna`);
  const list: RiskWindow[] = [];
  for (const item of w.list as unknown[]) {
    const x = item as Record<string, unknown>;
    if (typeof x !== 'object' || x === null || typeof x.id !== 'string' || !/^[A-Za-z0-9_-]{1,24}$/.test(x.id)) return fail('okno: id');
    if (typeof x.name !== 'string' || x.name.trim().length === 0 || x.name.length > 24) return fail('okno: název');
    if (typeof x.from !== 'string' || typeof x.to !== 'string' || !HHMM.test(x.from) || !HHMM.test(x.to)) return fail(`okno ${x.name}: čas HH:MM`);
    if (minutesOf(x.to) <= minutesOf(x.from)) return fail(`okno ${x.name}: konec musí být po začátku (přes půlnoc nejde)`);
    if (typeof x.on !== 'boolean') return fail('okno: zapnuto');
    if (list.some((other) => other.id === x.id)) return fail('okno: dvě stejná id');
    list.push({ id: x.id, name: x.name.trim(), from: x.from, to: x.to, on: x.on });
  }
  if (w.on && !list.some((item) => item.on)) return fail('okna jsou zapnutá, ale žádné okno není zapnuté');
  if (typeof r.stopWithinLimit !== 'boolean') return fail('SL v limitu');
  const accounts: Record<string, RiskAccountRule> = {};
  if (typeof r.accounts !== 'object' || r.accounts === null || Array.isArray(r.accounts)) return fail('účty');
  for (const [name, value] of Object.entries(r.accounts as Record<string, unknown>)) {
    if (name.length === 0 || name.length > 80) return fail('účet: název');
    const a = value as Record<string, unknown>;
    const ownLossUsd = num(a?.ownLossUsd, 0, 100_000); const mllBufferUsd = num(a?.mllBufferUsd, 0, 100_000); const maxContracts = num(a?.maxContracts, 0, 50, true);
    if (ownLossUsd === null || mllBufferUsd === null || maxContracts === null) return fail(`účet ${name}`);
    accounts[name] = { ownLossUsd, mllBufferUsd, maxContracts };
  }
  return { ok: true, rules: {
    version: 1, enabled: r.enabled, dailyLossUsd, dailyLossAction, dailyProfitUsd, maxTrades, maxTradesPerWindow: r.maxTradesPerWindow,
    losingStreak, losingStreakAction,
    cooldown: { on: c.on, when: c.when, minutes: coolMinutes, doubleAfterSecondLoss: c.doubleAfterSecondLoss },
    windows: { on: w.on, list, lockAfterLast: w.lockAfterLast }, stopWithinLimit: r.stopWithinLimit, accounts,
  } };
}

/** Limit „0 = vypnuto“: nová hodnota je mírnější, když je vyšší, nebo vypnutá při zapnuté staré. */
const looserLimit = (prev: number, next: number) => prev > 0 && (next === 0 || next > prev);
/** Akce: zámek → pauza je mírnější; kratší pauza je mírnější. */
const looserAction = (prev: RiskAction, next: RiskAction) => (prev.kind === 'lock' && next.kind === 'pause') || (prev.kind === 'pause' && next.kind === 'pause' && next.minutes < prev.minutes);

/** Množina minut, kdy okna dovolují vstup (vypnutá okna = celý den). */
function allowedMinutes(rules: RiskRules): Set<number> | null {
  if (!rules.enabled || !rules.windows.on) return null;
  const set = new Set<number>();
  for (const w of rules.windows.list) if (w.on) for (let m = minutesOf(w.from); m < minutesOf(w.to); m++) set.add(m);
  return set;
}

/** Co by změna pravidel zmírnila (prázdné = jen zpřísňuje nebo nic nemění). */
export function weakerChanges(prev: RiskRules, next: RiskRules): string[] {
  const out: string[] = [];
  if (prev.enabled && !next.enabled) return ['vypnutí hlídání'];
  if (!prev.enabled) return [];
  if (looserLimit(prev.dailyLossUsd, next.dailyLossUsd)) out.push('denní ztráta');
  if (prev.dailyLossUsd > 0 && looserAction(prev.dailyLossAction, next.dailyLossAction)) out.push('akce denní ztráty');
  if (looserLimit(prev.dailyProfitUsd, next.dailyProfitUsd)) out.push('denní cíl');
  if (looserLimit(prev.maxTrades, next.maxTrades)) out.push('max obchodů');
  if (prev.maxTrades > 0 && !prev.maxTradesPerWindow && next.maxTradesPerWindow) out.push('max obchodů po oknech');
  if (looserLimit(prev.losingStreak, next.losingStreak)) out.push('ztráty v řadě');
  if (prev.losingStreak > 0 && looserAction(prev.losingStreakAction, next.losingStreakAction)) out.push('akce ztrát v řadě');
  if (prev.cooldown.on && (!next.cooldown.on || next.cooldown.minutes < prev.cooldown.minutes || (prev.cooldown.when === 'all' && next.cooldown.when === 'loss') || (prev.cooldown.doubleAfterSecondLoss && !next.cooldown.doubleAfterSecondLoss))) out.push('cooldown');
  const before = allowedMinutes(prev), after = allowedMinutes(next);
  if (before && (!after || [...after].some((m) => !before.has(m)))) out.push('obchodní okna');
  if (prev.windows.on && prev.windows.lockAfterLast && (!next.windows.on || !next.windows.lockAfterLast)) out.push('zámek po posledním okně');
  if (prev.stopWithinLimit && !next.stopWithinLimit) out.push('SL v limitu');
  for (const [name, a] of Object.entries(prev.accounts)) {
    const b = next.accounts[name] ?? { ownLossUsd: 0, mllBufferUsd: 0, maxContracts: 0 };
    if (looserLimit(a.ownLossUsd, b.ownLossUsd)) out.push(`${name}: vlastní ztráta`);
    if (a.mllBufferUsd > 0 && b.mllBufferUsd < a.mllBufferUsd) out.push(`${name}: rezerva MLL`);
    if (looserLimit(a.maxContracts, b.maxContracts)) out.push(`${name}: max kontraktů`);
  }
  return out;
}

/** Minuty od půlnoci v Praze. */
export function pragueMinutes(at: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Prague', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return get('hour') * 60 + get('minute');
}
const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

export interface RiskAccountDay {
  trades: number;
  /** Obchody podle okna (id okna → počet), pro „max obchodů zvlášť v každém okně“. */
  tradesByWindow: Record<string, number>;
  streak: number;
  /** Součet zavřených obchodů v USD (hrubě); null = neznámá hodnota bodu (ledger nejde použít). */
  ledgerPnlUsd: number | null;
  lastCloseAt: number | null;
  lastCloseLoss: boolean;
  /** Ztráty v řadě v okamžiku posledního zavření (pro dvojnásobný cooldown). */
  lossesInRowAtLast: number;
}

export interface RiskDurable {
  version: 1;
  rules: RiskRules;
  sessionEnd: number;
  /** Id zavřených obchodů, které už se započítaly (jeden obchod nikdy dvakrát). */
  seen: string[];
  days: Record<string, RiskAccountDay>;
  pauseUntil: number;
  pauseReason: string | null;
  lockedAt: number | null;
  lockReason: string | null;
  /** Kdy dnes proběhl první obchod (od té doby jen zpřísnit). */
  firstTradeAt: number | null;
  /** Trvalé upozornění (např. poškozený soubor pravidel) — drží, dokud se pravidla znovu neuloží. */
  notice?: string | null;
}

export interface RiskStore { load(): RiskDurable | null; save(state: RiskDurable): void; /** Odložit nečitelný soubor stranou (nepřepsat ho). */ quarantine?(): string | null }

/** Čerstvé peníze účtu od brokera: `closedPnl` čistě (s poplatky), `cash` a `minBalance` (MLL). `at` = čas čtení. */
export interface RiskMoney { closedPnl: number | null; cash: number | null; minBalance: number | null; at: number | null }

export interface RiskGuardOptions {
  store: RiskStore;
  now?: () => number;
  sessionEndAt?: (now: number) => number;
  /** USD za bod kontraktu (MNQ 2). Null = neznámé → pravidla s penězi vstup nepustí. */
  pointValue: () => number | null;
  money: (account: string) => RiskMoney | null;
  /** Počítá se účet do obchodů dne? (Kopie followerů ne — jinak by jeden obchod skupiny byl víc obchodů.) */
  counts: (account: string) => boolean;
  /** Peníze starší než tohle se neberou (INV-RISK-01). */
  maxMoneyAgeMs?: number;
  onChange?: () => void;
  /** Den se právě zamkl (ručně nebo pravidlem): služba zruší vlastní čekající vstupy (oponentura bod 2). */
  onLock?: () => void;
  log?: (line: string) => void;
}

export interface RiskStatus {
  rules: RiskRules;
  notice: string | null;
  now: number;
  sessionEnd: number;
  locked: { at: number; reason: string } | null;
  pause: { until: number; reason: string } | null;
  /** Tightening-only od tohoto okamžiku (první obchod dne), null = zatím volně. */
  tightenOnlySince: number | null;
  window: { current: RiskWindow | null; next: RiskWindow | null; done: string[]; minutes: number };
  accounts: Array<{
    account: string; counts: boolean; trades: number; streak: number; lossUsd: number | null; lossSource: 'ledger' | 'broker' | 'unknown';
    cooldownUntil: number | null; mllLeftUsd: number | null; problem: string | null;
  }>;
}

function validDurable(value: RiskDurable): boolean {
  const n = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  if (!n(value.sessionEnd) || !n(value.pauseUntil) || !Array.isArray(value.seen) || typeof value.days !== 'object' || value.days === null) return false;
  if (value.lockedAt !== null && !n(value.lockedAt)) return false;
  if (value.firstTradeAt !== null && !n(value.firstTradeAt)) return false;
  return Object.values(value.days).every((d) => d && n(d.trades) && n(d.streak) && (n(d.ledgerPnlUsd) || d.ledgerPnlUsd === null) && typeof d.tradesByWindow === 'object');
}

const emptyDay = (): RiskAccountDay => ({ trades: 0, tradesByWindow: {}, streak: 0, ledgerPnlUsd: 0, lastCloseAt: null, lastCloseLoss: false, lossesInRowAtLast: 0 });

export class RiskGuard {
  private state: RiskDurable;
  private readonly now: () => number;
  private readonly sessionEndAt: (now: number) => number;
  /** Kdy služba začala hlídat (P&L brokera z minulé session se smí nahradit ledgerem jen, když služba viděla celou session). */
  private startedAt = 0;

  constructor(private readonly options: RiskGuardOptions) {
    this.now = options.now ?? Date.now;
    this.sessionEndAt = options.sessionEndAt ?? ((at) => tradovateSessionEndAt(at));
    // Nečitelný nebo poškozený soubor: služba běží dál (výstupy musí jít), ale den je zamčený a platí výchozí
    // zapnutá pravidla — nikdy se netváří, že nic neplatí (fail-closed, oponentura 14. 12. bod 3).
    let loaded: RiskDurable | null = null;
    let broken: string | null = null;
    try { loaded = options.store.load(); } catch (error) { broken = (error as Error).message; }
    const parsed = loaded ? parseRiskRules(loaded.rules) : null;
    if (loaded && (loaded.version !== 1 || !parsed?.ok || !validDurable(loaded))) broken = parsed && parsed.ok === false ? parsed.error : 'neplatný tvar';
    if (broken !== null) {
      let kept: string | null = null;
      try { kept = options.store.quarantine?.() ?? null; } catch { kept = null; }
      const notice = `Soubor pravidel nešel přečíst (${broken})${kept ? `, odložen jako ${kept}` : ''}. Platí výchozí pravidla — zkontroluj je a ulož znovu.`;
      this.state = { ...this.fresh({ ...DEFAULT_RISK_RULES, enabled: true }), lockedAt: this.now(), lockReason: 'soubor pravidel nešel přečíst', notice };
      options.log?.(`[risk] ${notice}`);
      this.persist();
    } else if (loaded && parsed?.ok) {
      this.state = { ...loaded, rules: parsed.rules };
    } else {
      this.state = this.fresh(DEFAULT_RISK_RULES);
    }
    this.startedAt = this.now();
    this.roll();
  }

  private fresh(rules: RiskRules): RiskDurable {
    return { version: 1, rules, sessionEnd: this.sessionEndAt(this.now()), seen: [], days: {}, pauseUntil: 0, pauseReason: null, lockedAt: null, lockReason: null, firstTradeAt: null };
  }

  /** Nová session: počítadla, pauza i zámek končí; pravidla zůstávají. */
  private roll(): boolean {
    const now = this.now();
    if (now < this.state.sessionEnd) return false;
    this.state = { ...this.fresh(this.state.rules), notice: this.state.notice ?? null };
    this.persist();
    this.options.log?.('[risk] nová session — počítadla, pauza a zámek dne vynulované');
    return true;
  }

  private persist(): void {
    this.options.store.save(this.state);
    this.options.onChange?.();
  }

  rules(): RiskRules { return this.state.rules; }
  /** Den je zamčený (ručně, pravidlem, nebo uzavřený po posledním okně) — čekající vstupy se mají rušit. */
  entriesClosedForDay(): boolean {
    this.roll();
    if (this.state.lockedAt !== null) return true;
    const r = this.state.rules;
    if (!r.enabled || !r.windows.on || !r.windows.lockAfterLast) return false;
    const minute = pragueMinutes(this.now());
    return !r.windows.list.some((w) => w.on && minutesOf(w.to) > minute);
  }
  /**
   * Pravidelná kontrola (služba každých 5 s): denní ztráta překročená i bez zavření přes službu (např. podle P&L
   * brokera) zamkne den — jinak by jen blokovala vstupy, ale čekající vstupy by se nerušily (oponentura 2. kolo P1d).
   */
  tick(accounts: string[]): void {
    this.roll();
    const r = this.state.rules;
    if (!r.enabled || r.dailyLossUsd <= 0 || this.state.lockedAt !== null) return;
    for (const account of accounts) {
      if (!this.options.counts(account)) continue;
      const loss = this.dayLoss(account);
      if (loss.usd !== null && -loss.usd >= r.dailyLossUsd) { this.lockDay(`denní ztráta ${Math.round(-loss.usd)} USD (${account})`); return; }
    }
  }

  /** Uložit pravidla. Během dne (po prvním obchodu) nebo se zapnutou kopírkou jen zpřísnit. */
  setRules(raw: unknown, context: { copierArmed: boolean }): { ok: true } | { ok: false; error: string } {
    this.roll();
    const parsed = parseRiskRules(raw);
    if (!parsed.ok) return parsed;
    if (this.state.firstTradeAt !== null || context.copierArmed) {
      const weaker = weakerChanges(this.state.rules, parsed.rules);
      if (weaker.length) return { ok: false, error: `Pravidla jdou dnes jen zpřísnit (${this.state.firstTradeAt !== null ? 'dnes už proběhl obchod' : 'kopírka je zapnutá'}): ${weaker.join(', ')}. Mírnější platí od příští session.` };
    }
    this.state = { ...this.state, rules: parsed.rules, notice: null };
    this.persist();
    this.options.log?.('[risk] pravidla uložená');
    return { ok: true };
  }

  /** Vstup prošel bránou (těsně před zápisem): od teď dnes jen zpřísnit (oponentura bod 6). */
  noteEntry(): void {
    this.roll();
    if (this.state.firstTradeAt !== null) return;
    this.state = { ...this.state, firstTradeAt: this.now() };
    // Uvnitř brány zápisu: chyba disku nesmí shodit vstup jako „nejistý“ (stav v paměti platí, zápis zkusí příští změna).
    try { this.persist(); } catch (error) { this.options.log?.(`[risk] stav dne nejde uložit: ${(error as Error).message}`); }
  }

  /** Ruční zámek dne (posuvník). Odemknout nejde, platí do konce session. */
  lockDay(reason: string): void {
    this.roll();
    if (this.state.lockedAt !== null) return;
    this.state = { ...this.state, lockedAt: this.now(), lockReason: reason };
    this.persist();
    this.options.log?.(`[risk] den zamčený: ${reason}`);
    this.options.onLock?.();
  }

  /** Zavřený obchod účtu (z LocalExec). Jeden obchod se započítá jednou; kopie followerů se nepočítají. */
  onClose(account: string, close: LocalExecClose): void {
    this.roll();
    if (this.state.seen.includes(`${account}|${close.id}`)) return;
    if (close.at > this.state.sessionEnd || this.sessionEndAt(close.at) !== this.state.sessionEnd) return; // včerejší obchod
    const seen = [...this.state.seen, `${account}|${close.id}`].slice(-400);
    if (!this.options.counts(account)) { this.state = { ...this.state, seen }; this.persist(); return; }
    const pv = this.options.pointValue();
    const usd = pv === null ? null : close.pointsTotal * pv;
    const day = { ...(this.state.days[account] ?? emptyDay()) };
    const loss = close.pointsTotal < 0;
    const minute = pragueMinutes(close.at);
    const win = this.state.rules.windows.on ? this.windowAt(minute) : null;
    day.trades += 1;
    if (win) day.tradesByWindow = { ...day.tradesByWindow, [win.id]: (day.tradesByWindow[win.id] ?? 0) + 1 };
    day.streak = loss ? day.streak + 1 : close.pointsTotal > 0 ? 0 : day.streak;
    // Neznámá hodnota bodu: ledger se nedá převést na USD → ztráta dne se bere jen od brokera (a bez něj vstup stojí).
    day.ledgerPnlUsd = usd === null || day.ledgerPnlUsd === null ? null : day.ledgerPnlUsd + usd;
    day.lastCloseAt = close.at;
    day.lastCloseLoss = loss;
    day.lossesInRowAtLast = day.streak;
    this.state = { ...this.state, seen, days: { ...this.state.days, [account]: day }, firstTradeAt: this.state.firstTradeAt ?? close.at };
    this.applyAfterClose(account, day);
    this.persist();
  }

  /** Spouštěče po zavření: ztráty v řadě, denní ztráta, denní cíl (akce pauza/zámek). */
  private applyAfterClose(account: string, day: RiskAccountDay): void {
    const r = this.state.rules;
    if (!r.enabled) return;
    const now = this.now();
    let locked = false;
    const act = (a: RiskAction, reason: string) => {
      if (a.kind === 'lock') { if (this.state.lockedAt === null) { this.state = { ...this.state, lockedAt: now, lockReason: reason }; this.options.log?.(`[risk] den zamčený: ${reason}`); locked = true; } return; }
      const until = Math.min(this.state.sessionEnd, now + a.minutes * 60_000);
      if (until > this.state.pauseUntil) { this.state = { ...this.state, pauseUntil: until, pauseReason: reason }; this.options.log?.(`[risk] pauza do ${new Date(until).toISOString()}: ${reason}`); }
    };
    if (r.losingStreak > 0 && day.streak >= r.losingStreak) act(r.losingStreakAction, `${day.streak} ztráty v řadě (${account})`);
    const loss = this.dayLoss(account);
    // Denní ztráta = vždy zámek: po vyčerpání limitu vstup stejně neprojde (pauza by nic neznamenala, oponentura bod 5).
    if (r.dailyLossUsd > 0 && loss.usd !== null && -loss.usd >= r.dailyLossUsd) act({ kind: 'lock' }, `denní ztráta ${Math.round(-loss.usd)} USD (${account})`);
    if (r.dailyProfitUsd > 0 && loss.usd !== null && day.ledgerPnlUsd !== null && Math.min(day.ledgerPnlUsd, loss.brokerUsd ?? Infinity) >= r.dailyProfitUsd) act({ kind: 'lock' }, `denní cíl ${Math.round(r.dailyProfitUsd)} USD splněn (${account})`);
    if (locked) queueMicrotask(() => this.options.onLock?.());
  }

  /**
   * P&L dne účtu: min(ledger, broker) — nikdy volnější (INV-RISK-02). `usd` null = neznámé → vstup stojí.
   * Broker = closedPnl z PnL streamu Rithmicu, přečtený v této session. Starší (z minulé session) se smí nahradit
   * ledgerem jen, když služba hlídá od začátku session (viděla každé vyplnění účtu). Jinak neznámé (INV-RISK-01).
   */
  private dayLoss(account: string): { usd: number | null; brokerUsd: number | null; source: 'ledger' | 'broker' | 'unknown' } {
    const day = this.state.days[account];
    const ledger = day ? day.ledgerPnlUsd : 0;
    const money = this.options.money(account);
    const thisSession = money && money.closedPnl !== null && money.at !== null && this.sessionEndAt(money.at) === this.state.sessionEnd;
    const broker = thisSession ? money!.closedPnl : null;
    const sawWholeSession = this.startedAt > 0 && this.sessionEndAt(this.startedAt) !== this.state.sessionEnd && money !== null;
    if (broker === null) {
      if (ledger === null || !sawWholeSession) return { usd: null, brokerUsd: null, source: 'unknown' };
      return { usd: ledger, brokerUsd: null, source: 'ledger' };
    }
    if (ledger === null) return { usd: broker, brokerUsd: broker, source: 'broker' };
    return broker <= ledger ? { usd: broker, brokerUsd: broker, source: 'broker' } : { usd: ledger, brokerUsd: broker, source: 'ledger' };
  }

  private windowAt(minute: number): RiskWindow | null {
    const r = this.state.rules;
    return r.windows.list.find((w) => w.on && minute >= minutesOf(w.from) && minute < minutesOf(w.to)) ?? null;
  }

  private cooldownUntil(day: RiskAccountDay | undefined): number | null {
    const c = this.state.rules.cooldown;
    if (!this.state.rules.enabled || !c.on || !day || day.lastCloseAt === null) return null;
    if (c.when === 'loss' && !day.lastCloseLoss) return null;
    const minutes = c.doubleAfterSecondLoss && day.lastCloseLoss && day.lossesInRowAtLast >= 2 ? c.minutes * 2 : c.minutes;
    const until = day.lastCloseAt + minutes * 60_000;
    return until > this.now() ? until : null;
  }

  /**
   * Proč teď nový vstup na účtu nepustit (null = smí). Volá se těsně před zápisem (writeGate) i při přijetí příkazu.
   * `entry` (nepovinné) = množství a vzdálenost SL pro kontrolu stropu kontraktů a „SL v limitu“.
   */
  entryProblem(account: string, entry?: { quantity: number; stopDistancePoints: number | null; /** Riziko otevřené pozice ke stávajícímu SL v USD; null = pozice bez SL (riziko neznámé). */ openRiskUsd?: number | null }): string | null {
    this.roll();
    const s = this.state;
    const now = this.now();
    const time = (at: number) => new Intl.DateTimeFormat('cs-CZ', { timeZone: 'Europe/Prague', hour: '2-digit', minute: '2-digit' }).format(new Date(at));
    if (s.lockedAt !== null) return `Den je zamčený do konce session (${s.lockReason ?? 'zámek dne'}). Zavřít a posouvat SL/TP jde.`;
    const r = s.rules;
    if (!r.enabled) return null;
    if (s.pauseUntil > now) return `Pauza do ${time(s.pauseUntil)} (${s.pauseReason ?? 'pravidlo dne'}). SL, TP a zavření fungují.`;
    const minute = pragueMinutes(now);
    if (r.windows.on) {
      const win = this.windowAt(minute);
      if (!win) {
        const next = r.windows.list.filter((w) => w.on && minutesOf(w.from) > minute).sort((a, b) => minutesOf(a.from) - minutesOf(b.from))[0];
        if (!next && r.windows.lockAfterLast) return 'Poslední obchodní okno dne skončilo — den je uzavřený.';
        return next ? `Mimo obchodní okno — ${next.name} začíná v ${next.from}.` : 'Mimo obchodní okno — dnes už žádné další.';
      }
    }
    const day = s.days[account];
    const counts = this.options.counts(account);
    if (counts) {
      const cool = this.cooldownUntil(day);
      if (cool !== null) { const left = Math.ceil((cool - now) / 1000); return `Cooldown po ${day?.lastCloseLoss ? 'ztrátě' : 'obchodu'}: další vstup za ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}.`; }
      if (r.maxTrades > 0) {
        const win = r.maxTradesPerWindow && r.windows.on ? this.windowAt(minute) : null;
        const done = win ? day?.tradesByWindow[win.id] ?? 0 : day?.trades ?? 0;
        if (done >= r.maxTrades) return `Limit obchodů ${win ? `v okně ${win.name}` : 'za den'} (${r.maxTrades}) je vyčerpaný.`;
      }
    }
    const rule = r.accounts[account];
    if (rule && rule.maxContracts > 0 && entry && entry.quantity > rule.maxContracts) return `Na účtu ${account} je strop ${rule.maxContracts} kontraktů na vstup.`;
    const needsMoney = r.dailyLossUsd > 0 || (rule && (rule.ownLossUsd > 0 || rule.mllBufferUsd > 0));
    if (!needsMoney) return null;
    const loss = this.dayLoss(account);
    if (loss.usd === null) return 'Ztráta dne účtu teď nejde ověřit (chybí čerstvá data od brokera) — vstup stojí, zavřít jde.';
    const lossUsd = Math.max(0, -loss.usd);
    let remaining = Infinity;
    if (r.dailyLossUsd > 0) {
      if (lossUsd >= r.dailyLossUsd) return `Denní limit ztráty ${Math.round(r.dailyLossUsd)} USD je vyčerpaný.`;
      remaining = Math.min(remaining, r.dailyLossUsd - lossUsd);
    }
    if (rule && rule.ownLossUsd > 0) {
      if (lossUsd >= rule.ownLossUsd) return `Účet ${account} dosáhl vlastního limitu ztráty ${Math.round(rule.ownLossUsd)} USD.`;
      remaining = Math.min(remaining, rule.ownLossUsd - lossUsd);
    }
    if (rule && rule.mllBufferUsd > 0) {
      const money = this.options.money(account);
      const fresh = money && money.at !== null && now - money.at <= (this.options.maxMoneyAgeMs ?? 90_000);
      if (!fresh || money!.cash === null || money!.minBalance === null) return `MLL účtu ${account} teď nejde ověřit — vstup stojí.`;
      const left = money!.cash - money!.minBalance;
      if (left < rule.mllBufferUsd) return `Do MLL zbývá ${Math.round(left)} USD, rezerva je ${Math.round(rule.mllBufferUsd)} USD — vstup stojí.`;
      remaining = Math.min(remaining, left - rule.mllBufferUsd);
    }
    if (r.stopWithinLimit && entry && Number.isFinite(remaining)) {
      const pv = this.options.pointValue();
      if (entry.openRiskUsd === null) return 'Otevřená pozice nemá SL: riziko přikoupení nejde spočítat. Nejdřív dej SL.';
      remaining -= entry.openRiskUsd ?? 0;
      if (remaining <= 0) return `SL otevřené pozice už bere celý zbytek denního limitu — přikoupení neprojde.`;
      if (entry.stopDistancePoints === null) return `Vstup bez SL: riziko nejde spočítat, do limitu zbývá ${Math.round(remaining)} USD. Přidej SL.`;
      if (pv === null) return 'Hodnota bodu kontraktu není známá — riziko vstupu nejde spočítat.';
      const risk = entry.stopDistancePoints * entry.quantity * pv;
      if (risk > remaining) {
        const fits = Math.floor(remaining / (entry.stopDistancePoints * pv));
        return `SL by riskoval ${Math.round(risk)} USD, do limitu zbývá ${Math.round(remaining)} USD.${fits >= 1 ? ` S ${fits} kontrakty by to prošlo.` : ' Zmenši SL.'}`;
      }
    }
    return null;
  }

  status(accounts: string[]): RiskStatus {
    this.roll();
    const s = this.state, now = this.now(), minute = pragueMinutes(now);
    const wins = s.rules.windows.list.filter((w) => w.on).sort((a, b) => minutesOf(a.from) - minutesOf(b.from));
    return {
      rules: s.rules, now, sessionEnd: s.sessionEnd, notice: s.notice ?? null,
      locked: s.lockedAt !== null ? { at: s.lockedAt, reason: s.lockReason ?? 'zámek dne' } : null,
      pause: s.pauseUntil > now ? { until: s.pauseUntil, reason: s.pauseReason ?? 'pravidlo dne' } : null,
      tightenOnlySince: s.firstTradeAt,
      window: {
        current: s.rules.windows.on ? this.windowAt(minute) : null,
        next: s.rules.windows.on ? wins.find((w) => minutesOf(w.from) > minute) ?? null : null,
        done: wins.filter((w) => minutesOf(w.to) <= minute).map((w) => w.id),
        minutes: minute,
      },
      accounts: accounts.map((account) => {
        const day = s.days[account];
        const loss = this.dayLoss(account);
        const money = this.options.money(account);
        return {
          account, counts: this.options.counts(account), trades: day?.trades ?? 0, streak: day?.streak ?? 0,
          lossUsd: loss.usd === null ? null : Math.max(0, -loss.usd), lossSource: loss.source,
          cooldownUntil: this.cooldownUntil(day),
          mllLeftUsd: money && money.cash !== null && money.minBalance !== null ? money.cash - money.minBalance : null,
          problem: this.entryProblem(account),
        };
      }),
    };
  }
}

export { hhmm as riskHhmm };
