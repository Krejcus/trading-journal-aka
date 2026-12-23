/**
 * Replay a simulovaný účet nad daty z data.ts. Čistá logika bez Reactu: posun po krocích uvnitř
 * svíčky, plnění příkazů, SL/TP, statistiky a strážce proti obchodu ze msty.
 *
 * Pravidla plnění jsou stejná jako v backtestu Filipova setupu:
 * - Market se vyplní za aktuální cenu replaye (replay nemá bid/ask).
 * - Limit se vyplní, až cena projde o 1 tick (dotyk nestačí). Stop se vyplní dotykem.
 * - SL a TP se hlídají po krocích uvnitř svíčky, takže pořadí je známé (žádné „obojí v jedné svíčce“).
 */
import { FEE_PER_SIDE, POINT_VALUE, SUB, TICK, type Bar, type Day } from './data';

export type Side = 'long' | 'short';
export type OrderType = 'market' | 'limit' | 'stop';

export type Pending = { id: number; side: Side; type: Exclude<OrderType, 'market'>; price: number; qty: number; slPts: number; tpPts: number };
export type Position = {
  side: Side; qty: number; entry: number; sl: number; tp: number | null;
  riskUsd: number; openTime: number; openIdx: number;
  mfe: number; mae: number; // body ve prospěch / proti
  exitQty: number; exitValue: number; // částečné výstupy
  revenge: boolean;
};
export type Trade = {
  id: number; side: Side; qty: number; entry: number; exit: number; pnl: number; r: number;
  reason: 'TP' | 'SL' | 'BE' | 'Ručně'; openTime: number; closeTime: number; minutes: number;
  mfeR: number; maeR: number; revenge: boolean;
  setup?: string; emotion?: string; plan?: boolean;
};
/** Nevzatý obchod z position boxu: jen se sleduje, jak by dopadl. */
export type Missed = { id: number; side: Side; entry: number; sl: number; tp: number; idx: number; sub: number };
export type MissedResult = { status: 'wait' | 'open' | 'tp' | 'sl'; r: number };
export type ReplayEvent = { tone: 'info' | 'success' | 'error' | 'warning'; title: string; description?: string };

export const START_BALANCE = 50_000;
export const DAILY_STOP_R = -3;
const REVENGE_MINUTES = 3;

const dir = (s: Side) => (s === 'long' ? 1 : -1);
const snap = (p: number) => Math.round(p / TICK) * TICK;

export class Replay {
  readonly day: Day;
  idx: number;
  sub: number;
  pending: Pending[] = [];
  position: Position | null = null;
  trades: Trade[] = [];
  locked = false;
  missed: Missed[] = [];
  /** Výběr startu: graf ukazuje celý den, replay stojí. */
  reveal = false;
  private nextId = 1;
  private lastLossTime = -Infinity;
  private listeners = new Set<() => void>();
  private eventSinks = new Set<(e: ReplayEvent) => void>();
  version = 0;

  constructor(day: Day) {
    this.day = day;
    this.idx = day.replayStart - 1;
    this.sub = SUB - 1;
  }

  // ── Odběr změn (useSyncExternalStore) ──────────────────────────────────────
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getVersion = () => this.version;
  onEvent(fn: (e: ReplayEvent) => void) { this.eventSinks.add(fn); return () => { this.eventSinks.delete(fn); }; }
  private emit(e: ReplayEvent) { for (const f of this.eventSinks) f(e); }
  private changed() { this.version++; for (const f of this.listeners) f(); }

  // ── Stav trhu ─────────────────────────────────────────────────────────────
  get price() { return this.day.path[this.idx * SUB + this.sub]; }
  get time() { return this.day.bars[this.idx].time; }
  get atEnd() { return this.idx >= this.day.bars.length - 1 && this.sub === SUB - 1; }
  get canRewind() { return !this.position && this.pending.length === 0 && this.idx > this.day.replayStart - 1; }

  /** Rozpracovaná 1m svíčka (do aktuálního kroku). */
  liveBar(): Bar {
    const b = this.day.bars[this.idx];
    if (this.sub === SUB - 1) return b;
    let hi = b.open, lo = b.open;
    for (let s = 0; s <= this.sub; s++) { const p = this.day.path[this.idx * SUB + s]; hi = Math.max(hi, p); lo = Math.min(lo, p); }
    return { time: b.time, open: b.open, high: hi, low: lo, close: this.price, volume: Math.round(b.volume * (this.sub + 1) / SUB) };
  }

  /** Svíčky časového rámce `tf` minut od začátku dat po aktuální krok. */
  barsFor(tf: number): Bar[] {
    const out: Bar[] = [];
    const span = tf * 60;
    const until = this.reveal ? this.day.bars.length - 1 : this.idx;
    for (let i = 0; i <= until; i++) {
      const b = i === this.idx && !this.reveal ? this.liveBar() : this.day.bars[i];
      const bucket = Math.floor(b.time / span) * span;
      const last = out[out.length - 1];
      if (last && last.time === bucket) {
        last.high = Math.max(last.high, b.high); last.low = Math.min(last.low, b.low);
        last.close = b.close; last.volume += b.volume;
      } else out.push({ ...b, time: bucket });
    }
    return out;
  }

  /** Jen poslední (rozpracovaná) svíčka rámce `tf`. */
  lastBarFor(tf: number): Bar {
    const span = tf * 60;
    const bucket = Math.floor(this.time / span) * span;
    let i = this.idx;
    while (i > 0 && this.day.bars[i - 1].time >= bucket) i--;
    let bar: Bar | null = null;
    for (; i <= this.idx; i++) {
      const b = i === this.idx ? this.liveBar() : this.day.bars[i];
      if (!bar) bar = { ...b, time: bucket };
      else { bar.high = Math.max(bar.high, b.high); bar.low = Math.min(bar.low, b.low); bar.close = b.close; bar.volume += b.volume; }
    }
    return bar!;
  }

  // ── Posun ────────────────────────────────────────────────────────────────
  /** Posune replay o `n` kroků uvnitř svíček. Vrací false na konci dat. */
  advance(n = 1) {
    let moved = false;
    for (let k = 0; k < n; k++) {
      if (this.atEnd) break;
      const before = this.price;
      if (this.sub === SUB - 1) { this.idx++; this.sub = 0; } else this.sub++;
      this.process(before, this.price);
      moved = true;
    }
    if (moved) this.changed();
    return moved;
  }

  /** Dokončí aktuální svíčku rámce `tf` (a začne další, pokud je ta stávající hotová). */
  stepBar(tf: number) {
    const span = tf * 60;
    const done = () => this.sub === SUB - 1 && (this.idx + 1 >= this.day.bars.length || Math.floor(this.day.bars[this.idx + 1].time / span) !== Math.floor(this.time / span));
    if (done()) this.advance(1);
    let guard = 0;
    while (!done() && !this.atEnd && guard++ < SUB * tf + 2) this.advanceQuiet();
    this.changed();
  }

  private advanceQuiet() {
    const before = this.price;
    if (this.sub === SUB - 1) { this.idx++; this.sub = 0; } else this.sub++;
    this.process(before, this.price);
  }

  /** Zpět o svíčku rámce `tf` (jen bez pozice a čekajících příkazů). */
  back(tf: number) {
    if (!this.canRewind) return;
    const span = tf * 60;
    const bucket = Math.floor(this.time / span) * span;
    let i = this.idx;
    // Na konec předchozí svíčky rámce (rozpracovaná i hotová svíčka tím zmizí).
    while (i > 0 && this.day.bars[i].time >= bucket) i--;
    this.idx = Math.max(this.day.replayStart - 1, i);
    this.sub = SUB - 1;
    this.changed();
  }

  /** Skok na svíčku (index). Dopředu se cestou plní příkazy, zpět jen bez pozice. */
  seek(index: number) {
    index = Math.max(this.day.replayStart - 1, Math.min(this.day.bars.length - 1, Math.round(index)));
    if (index < this.idx) { if (!this.canRewind) return; this.idx = index; this.sub = SUB - 1; this.changed(); return; }
    while ((this.idx < index || this.sub < SUB - 1) && !this.atEnd) this.advanceQuiet();
    this.changed();
  }

  setReveal(on: boolean) { if (this.reveal !== on) { this.reveal = on; this.changed(); } }
  /** Nový začátek replaye: skočí tam bez plnění příkazů. Jen bez pozice a čekajících příkazů. */
  startAt(index: number) {
    if (this.position || this.pending.length) return false;
    this.idx = Math.max(this.day.replayStart - 1, Math.min(this.day.bars.length - 2, Math.round(index)));
    this.sub = SUB - 1;
    this.reveal = false;
    this.changed();
    return true;
  }

  // ── Nevzaté obchody ──────────────────────────────────────────────────────
  skip(o: Pick<Missed, 'side' | 'entry' | 'sl' | 'tp'>) {
    this.missed = [...this.missed, { ...o, id: this.nextId++, idx: this.idx, sub: this.sub }];
    this.changed();
  }
  removeMissed(id: number) { this.missed = this.missed.filter(m => m.id !== id); this.changed(); }
  /** Co by kdyby: od chvíle rozhodnutí po aktuální krok, stejná cesta ceny jako u obchodů. */
  missedResult(m: Missed): MissedResult {
    const d = dir(m.side), risk = Math.abs(m.entry - m.sl);
    const from = m.idx * SUB + m.sub, to = this.idx * SUB + this.sub, path = this.day.path;
    const side = Math.sign(path[from] - m.entry);
    let open = side === 0;
    for (let k = from + 1; k <= to; k++) {
      const p = path[k];
      if (!open) { if ((p - m.entry) * side <= 0) open = true; else continue; }
      if ((p - m.sl) * d <= 0) return { status: 'sl', r: -1 };
      if ((p - m.tp) * d >= 0) return { status: 'tp', r: Math.abs(m.tp - m.entry) / risk };
    }
    return open ? { status: 'open', r: ((path[Math.max(from, to)] - m.entry) * d) / risk } : { status: 'wait', r: 0 };
  }

  // ── Plnění ───────────────────────────────────────────────────────────────
  private process(from: number, to: number) {
    const hi = Math.max(from, to), lo = Math.min(from, to);
    for (const o of [...this.pending]) {
      const long = o.side === 'long';
      const hit = o.type === 'limit'
        ? (long ? lo <= o.price - TICK : hi >= o.price + TICK)
        : (long ? hi >= o.price : lo <= o.price);
      if (!hit || this.position) continue;
      this.pending = this.pending.filter(p => p !== o);
      this.open(o.side, o.qty, o.price, o.slPts, o.tpPts, `${o.type === 'limit' ? 'Limit' : 'Stop'} vyplněn`);
    }
    const p = this.position;
    if (!p) return;
    const d = dir(p.side);
    p.mfe = Math.max(p.mfe, (d > 0 ? hi : -lo) - d * p.entry);
    p.mae = Math.max(p.mae, d * p.entry - (d > 0 ? lo : -hi));
    const slHit = d > 0 ? lo <= p.sl : hi >= p.sl;
    const tpHit = p.tp !== null && (d > 0 ? hi >= p.tp : lo <= p.tp);
    if (slHit) this.closeAll(p.sl, Math.abs(p.sl - p.entry) < TICK / 2 ? 'BE' : 'SL');
    else if (tpHit) this.closeAll(p.tp!, 'TP');
  }

  private open(side: Side, qty: number, price: number, slPts: number, tpPts: number, title: string) {
    const d = dir(side);
    const revenge = this.time - this.lastLossTime <= REVENGE_MINUTES * 60;
    this.position = {
      side, qty, entry: price, sl: snap(price - d * slPts), tp: tpPts > 0 ? snap(price + d * tpPts) : null,
      riskUsd: slPts * qty * POINT_VALUE, openTime: this.time, openIdx: this.idx, mfe: 0, mae: 0, exitQty: 0, exitValue: 0, revenge,
    };
    this.emit({ tone: 'info', title: `${title}: ${side === 'long' ? 'Long' : 'Short'} ${qty}× MNQ`, description: `@ ${price.toFixed(2).replace('.', ',')} · riziko ${Math.round(this.position.riskUsd)} $` });
    if (revenge) this.emit({ tone: 'warning', title: 'Vstup hned po ztrátě', description: `Méně než ${REVENGE_MINUTES} min od posledního SL. Obchod se označí jako možná msta.` });
  }

  private closeAll(price: number, reason: Trade['reason']) {
    const p = this.position!;
    const d = dir(p.side);
    const qtyTotal = p.exitQty + p.qty;
    const exitAvg = (p.exitValue + price * p.qty) / qtyTotal;
    const gross = (exitAvg - p.entry) * d * qtyTotal * POINT_VALUE;
    const pnl = gross - qtyTotal * FEE_PER_SIDE * 2;
    const r = pnl / p.riskUsd;
    const perR = p.riskUsd / (qtyTotal * POINT_VALUE);
    const trade: Trade = {
      id: this.nextId++, side: p.side, qty: qtyTotal, entry: p.entry, exit: exitAvg, pnl, r, reason,
      openTime: p.openTime, closeTime: this.time, minutes: Math.max(1, Math.round((this.time - p.openTime) / 60) + 1),
      mfeR: p.mfe / perR, maeR: p.mae / perR, revenge: p.revenge,
    };
    this.trades = [...this.trades, trade];
    this.position = null;
    if (pnl < 0) this.lastLossTime = this.time;
    const tone = reason === 'TP' ? 'success' : reason === 'SL' ? 'error' : 'info';
    const label = reason === 'TP' ? 'Take profit' : reason === 'SL' ? 'Stop loss' : reason === 'BE' ? 'Na nule' : 'Pozice zavřena';
    this.emit({ tone, title: `${label} · ${r >= 0 ? '+' : '−'}${Math.abs(r).toFixed(2).replace('.', ',')} R`, description: `${pnl >= 0 ? '+' : '−'}${Math.abs(Math.round(pnl))} $ · ${trade.minutes} min v obchodě` });
    const s = this.stats();
    if (!this.locked && s.totalR <= DAILY_STOP_R) {
      this.locked = true;
      this.emit({ tone: 'error', title: 'Denní stop −3 R', description: 'Ticket je zamčený. Dnešní session tímhle končí.' });
    } else if (s.lossStreak === 2 && pnl < 0) {
      this.emit({ tone: 'warning', title: 'Dvě ztráty v řadě', description: 'Strážce doporučuje pauzu. Projdi oba obchody, než vstoupíš znovu.' });
    }
  }

  // ── Příkazy ──────────────────────────────────────────────────────────────
  submit(o: { side: Side; type: OrderType; qty: number; price?: number; slPts: number; tpPts: number }) {
    if (this.locked || this.position) return false;
    if (o.type === 'market') this.open(o.side, o.qty, this.price, o.slPts, o.tpPts, 'Market vyplněn');
    else {
      this.pending = [...this.pending, { id: this.nextId++, side: o.side, type: o.type, price: snap(o.price ?? this.price), qty: o.qty, slPts: o.slPts, tpPts: o.tpPts }];
      this.emit({ tone: 'info', title: `${o.type === 'limit' ? 'Limit' : 'Stop'} ${o.side === 'long' ? 'buy' : 'sell'} čeká`, description: `@ ${snap(o.price ?? this.price).toFixed(2)}` });
    }
    this.changed();
    return true;
  }
  cancel(id: number) { this.pending = this.pending.filter(p => p.id !== id); this.changed(); }
  moveSL(price: number) { if (this.position) { this.position.sl = snap(price); this.changed(); } }
  moveTP(price: number) { if (this.position) { this.position.tp = snap(price); this.changed(); } }
  movePending(id: number, price: number) { this.pending = this.pending.map(p => (p.id === id ? { ...p, price: snap(price) } : p)); this.changed(); }
  breakeven() {
    const p = this.position;
    if (!p) return;
    p.sl = p.entry;
    this.emit({ tone: 'info', title: 'SL na nulu', description: `Stop přesunut na vstup ${p.entry.toFixed(2)}` });
    this.changed();
  }
  closeHalf() {
    const p = this.position;
    if (!p || p.qty < 2) return;
    const q = Math.floor(p.qty / 2);
    p.exitQty += q; p.exitValue += this.price * q; p.qty -= q;
    this.emit({ tone: 'info', title: `Zavřena polovina (${q}×)`, description: `@ ${this.price.toFixed(2)}` });
    this.changed();
  }
  flatten() { if (this.position) { this.closeAll(this.price, 'Ručně'); this.changed(); } }
  unlock() { this.locked = false; this.changed(); }
  rate(id: number, patch: Partial<Pick<Trade, 'setup' | 'emotion' | 'plan'>>) {
    this.trades = this.trades.map(t => (t.id === id ? { ...t, ...patch } : t));
    this.changed();
  }

  // ── Statistiky ───────────────────────────────────────────────────────────
  openPnl() {
    const p = this.position;
    if (!p) return { usd: 0, r: 0 };
    const d = dir(p.side);
    const usd = (this.price - p.entry) * d * p.qty * POINT_VALUE + (p.exitValue - p.entry * p.exitQty) * d * POINT_VALUE;
    return { usd, r: usd / p.riskUsd };
  }

  stats() {
    const t = this.trades;
    const wins = t.filter(x => x.pnl > 0);
    const losses = t.filter(x => x.pnl <= 0);
    const net = t.reduce((a, x) => a + x.pnl, 0);
    const totalR = t.reduce((a, x) => a + x.r, 0);
    let peak = 0, eq = 0, dd = 0, streak = 0;
    const curve = [0];
    for (const x of t) { eq += x.r; curve.push(eq); peak = Math.max(peak, eq); dd = Math.min(dd, eq - peak); }
    for (let i = t.length - 1; i >= 0 && t[i].pnl <= 0; i--) streak++;
    const grossWin = wins.reduce((a, x) => a + x.pnl, 0);
    const grossLoss = -losses.reduce((a, x) => a + x.pnl, 0);
    return {
      count: t.length, net, totalR, winRate: t.length ? wins.length / t.length : 0,
      avgR: t.length ? totalR / t.length : 0, maxDdR: dd, curve, lossStreak: streak,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : wins.length ? Infinity : 0,
      balance: START_BALANCE + net,
    };
  }
}
