import type { CopierCopyEvent } from './liveCopierTypes';

/**
 * Notifikace obchodů v LIVE grafu (karta B, vlevo dole). Jen zobrazení
 * událostí kopírky ze statusu workeru. Událost vzniká ze změny leadera,
 * NE z potvrzené kopie: `followers` je počet zapnutých followerů skupiny.
 * Tečky proto nikdy netvrdí „zkopírováno“ — zelené jen za zapnuté kopírky
 * („kopírka je zrcadlí“), jinak šedé.
 */

export const TRADE_TOAST_MS = 2_000;
export const TRADE_TOAST_MAX = 3;

export type TradeToastTone = 'blue' | 'violet' | 'red' | 'teal' | 'green' | 'amber' | 'muted';

export interface TradeToast {
  id: string;
  at: number;
  tone: TradeToastTone;
  badge: string;
  title: string;
  /** Druhý řádek: čísla. */
  line: string;
  pnl: number | null;
  /** Leader + zapnutí followeři skupiny (tečky; ne důkaz kopie). */
  accounts: number;
  /** Problém: nezmizí sám. */
  sticky: boolean;
  /** Jak dlouho karta vydrží (ms); jinak TRADE_TOAST_MS. Upozornění na cenu 8 s. */
  ms?: number;
  /** Upozornění na cenu: karta v barvě alertu, rozhoupaný zvoneček a ubíhající čas. */
  alertColor?: string;
  /** Telefon: karta s číselníkem ceny a majákem s obíhajícím světlem. */
  alertBeacon?: { price: number };
  /** Druhý řádek se smí zalomit (chybová hláška, kterou je potřeba přečíst celou). */
  wrapLine?: boolean;
}

const price = (value: number | undefined) => (value == null ? '—' : value.toFixed(2));

export function copyEventToast(event: CopierCopyEvent): TradeToast | null {
  const base = { id: event.id, at: event.at, accounts: 1 + Math.max(0, event.followers), sticky: false };
  const pos = `${event.side === 'Long' ? 'LONG' : 'SHORT'} ${event.quantity} ${event.symbol}`;
  switch (event.kind) {
    case 'order-placed': {
      const action = `${event.side === 'Long' ? 'BUY' : 'SELL'} ${event.quantity} @ ${price(event.price)}`;
      const levels = [event.stopPrice != null ? `SL ${price(event.stopPrice)}` : null, event.targetPrice != null ? `TP ${price(event.targetPrice)}` : null].filter(Boolean).join(' · ');
      return { ...base, tone: 'blue', badge: 'Zadáno', title: 'Příkaz zadán', line: levels ? `${action} · ${levels}` : action, pnl: null };
    }
    case 'bracket-placed':
      return { ...base, tone: 'teal', badge: 'SL/TP', title: 'SL a TP nastaveny', line: `SL ${price(event.stopPrice)} · TP ${price(event.targetPrice)}`, pnl: null };
    case 'entry':
      return { ...base, tone: 'violet', badge: 'Vyplněno', title: 'Vstup vyplněn', line: pos, pnl: null };
    case 'scale-in':
      return { ...base, tone: 'violet', badge: 'Přidáno', title: 'Přidáno do pozice', line: pos, pnl: null };
    case 'scale-out':
      return { ...base, tone: 'teal', badge: 'Část', title: 'Částečný výstup', line: pos, pnl: event.pnlUsd ?? null };
    case 'flip':
      return { ...base, tone: 'amber', badge: 'Otočeno', title: 'Pozice otočena', line: pos, pnl: null };
    case 'sl-moved': {
      const breakEven = event.levelPnlUsd != null && Math.abs(event.levelPnlUsd) < 0.005;
      return breakEven
        ? { ...base, tone: 'amber', badge: 'BE', title: 'SL na break-even', line: `SL → ${price(event.price)}`, pnl: null }
        : { ...base, tone: 'red', badge: 'SL', title: 'SL posunut', line: `SL → ${price(event.price)}`, pnl: event.levelPnlUsd ?? null };
    }
    case 'tp-moved':
      return { ...base, tone: 'teal', badge: 'TP', title: 'TP posunut', line: `TP → ${price(event.price)}`, pnl: event.levelPnlUsd ?? null };
    case 'exit':
      return event.exitReason === 'tp'
        ? { ...base, tone: 'green', badge: 'TP', title: 'TP zasažen', line: pos, pnl: event.pnlUsd ?? null }
        : event.exitReason === 'sl'
          ? { ...base, tone: 'red', badge: 'SL', title: 'SL zasažen', line: pos, pnl: event.pnlUsd ?? null }
          : { ...base, tone: 'muted', badge: 'Výstup', title: 'Pozice zavřena', line: pos, pnl: event.pnlUsd ?? null };
    case 'order-canceled':
      return { ...base, tone: 'muted', badge: 'Zrušeno', title: 'Příkaz zrušen', line: `${event.side === 'Long' ? 'BUY' : 'SELL'} ${event.quantity} ${event.symbol}`, pnl: null };
    case 'order-moved':
      return { ...base, tone: 'blue', badge: 'Posun', title: 'Příkaz posunut', line: `${event.symbol} → ${price(event.price)}`, pnl: null };
    case 'follower-cut':
      return { ...base, tone: 'amber', badge: 'Pozor', title: 'Follower odpojen (denní limit)', line: event.accountId != null ? `účet …${String(event.accountId).slice(-3)}` : event.symbol, pnl: event.realizedPnlUsd ?? null, sticky: true, accounts: 0 };
    default:
      return null;
  }
}

/**
 * Výsledek příkazu z grafu nebo lístku jako karta (stejný vzhled jako karty obchodů).
 * `ok` = potvrzení, `bad` = prokazatelně neodesláno, `warn` = výsledek je potřeba zkontrolovat.
 */
export function manageNoticeToast(notice: { tone: 'ok' | 'bad' | 'warn'; text: string; at: number }): TradeToast {
  const base = { id: `notice:${notice.at}:${notice.tone}`, at: notice.at, pnl: null, accounts: 0, sticky: false };
  if (notice.tone === 'ok') return { ...base, tone: 'green', badge: 'Hotovo', title: notice.text, line: '' };
  if (notice.tone === 'bad') {
    return { ...base, tone: 'red', badge: 'Neodesláno', title: 'Příkaz neodešel', line: notice.text.replace(/^Neodesláno:\s*/, ''), wrapLine: true, ms: 7_000 };
  }
  return { ...base, tone: 'amber', badge: 'Pozor', title: 'Zkontroluj stav', line: notice.text, wrapLine: true, ms: 7_000 };
}

/** Nové události od posledního zobrazení (první načtení si komponenta jen zapamatuje). */
export function newCopyEvents(events: readonly CopierCopyEvent[] | undefined, seen: ReadonlySet<string>): CopierCopyEvent[] {
  return (events ?? []).filter(event => !seen.has(event.id));
}

/** Nejvýš tolik karet mimo kopírku (upozornění), ať nevytlačí kartu plnění nebo rizika. */
export const EXTRA_TOAST_MAX = 2;

/** Ze seznamu nechá jen posledních `EXTRA_TOAST_MAX` karet mimo kopírku, ostatních se nedotkne. */
export function capExtraToasts<T extends { id: string }>(all: readonly T[], isExtra: (toast: T) => boolean): T[] {
  const extras = all.filter(isExtra);
  const drop = new Set(extras.slice(0, Math.max(0, extras.length - EXTRA_TOAST_MAX)));
  return all.filter(toast => !drop.has(toast));
}

/**
 * Nejvýš TRADE_TOAST_MAX karet; problém (sticky, např. odpojený follower) nikdy
 * nevytlačí běžná karta ani lokální karta (upozornění na cenu).
 */
export function keepStickyToasts<T extends { sticky: boolean }>(all: readonly T[]): T[] {
  const sticky = all.filter(toast => toast.sticky);
  const room = Math.max(0, TRADE_TOAST_MAX - sticky.length);
  const normal = room ? all.filter(toast => !toast.sticky).slice(-room) : [];
  return all.filter(toast => toast.sticky || normal.includes(toast));
}

/**
 * Paměť doplňkových karet (stav služby, upozornění) přes odchod a návrat do LIVE (Filip 8. 12. 2026: po
 * přepnutí na Kopírku a zpět znovu vyskočily dávno ukázané karty). Komponenta karet se při návratu zakládá
 * znovu, takže si to pamatuje modul. Znovu se ukáže jen trvalá karta, kterou obsluha nezavřela (pořád
 * platí a byla vidět i při odchodu); krátké karty a zavřené karty se nevracejí. Jen zobrazení (INV-UI).
 */
export function createExtraToastMemory(limit = 500) {
  const shown = new Set<string>();
  const dismissed = new Set<string>();
  const trim = (set: Set<string>) => { while (set.size > limit) set.delete(set.values().next().value as string); };
  return {
    /** Karty k ukázání teď; zbytek už byl vidět. */
    admit(toasts: readonly TradeToast[]): TradeToast[] {
      const out = toasts.filter(toast => !shown.has(toast.id) || (toast.sticky === true && !dismissed.has(toast.id)));
      for (const toast of toasts) shown.add(toast.id);
      trim(shown);
      return out;
    },
    dismiss(id: string) { dismissed.add(id); trim(dismissed); },
    /**
     * Karta, která ze seznamu zmizela (stav pominul), se zapomene: když se stejný stav vrátí, je to nový
     * výskyt a ukáže se znovu, i po dřívějším zavření (Codex P2 k PR 66).
     */
    keepOnly(currentIds: ReadonlySet<string>) {
      for (const id of [...shown]) if (!currentIds.has(id)) shown.delete(id);
      for (const id of [...dismissed]) if (!currentIds.has(id)) dismissed.delete(id);
    },
  };
}
