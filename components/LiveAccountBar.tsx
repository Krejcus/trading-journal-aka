// Horní lišta LIVE grafu: výběr účtu nebo kopírovací skupiny a P&L dne (účet + skupina).
// Bez `onSelect` JEN ZOBRAZENÍ (výběr mění, čí čísla lišta ukazuje). S `onSelect` (Rithmic, 1. 12. 2026, §26) výběr
// přepne účet pohledu grafu — příkaz pak nese tento účet výslovně a služba ho ověří znovu; výběr sám nic neautorizuje
// a nic odtud k brokerovi neodchází (INV-UI-*).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Check, ChevronDown, Layers, Pencil, Search, Wallet, X } from 'lucide-react';
import FirmMark from './FirmMark';
import { firmsInText } from '../lib/businessFirms';
import {
  displayLiveAccountName,
  LIVE_ACCOUNT_ALIAS_MAX_LEN,
  readLiveAccountAliases,
  setLiveAccountAlias,
  subscribeLiveAccountAliases,
} from '../lib/liveAccountAliases';
import { rithmicAccountBlown, rithmicMoneyOf } from '../lib/rithmicAccountMoney';

export type LiveBarAccountStatus = 'active' | 'dll-locked' | 'breached' | 'unverifiable';

export interface LiveBarAccount {
  id: string;
  name: string;
  firm: string;
  /** Realizovaný P&L dne v USD (z vyplnění); null = služba ho neposlala (lišta ukáže „—“, nikdy nulu). */
  realizedToday: number | null;
  status?: LiveBarAccountStatus;
  /** Denní limit ztráty propky v USD (DLL); chybí = účet ho nemá nebo není znám. */
  dailyLossLimit?: number;
  /** Rezerva do max loss (trailing DD) v USD BEZ otevřené pozice; chybí = neznámá. */
  maxLossLeft?: number;
  /** Poplatky dne v USD, už odečtené v `realizedToday` (Rithmic 3. 12.); chybí = neznámé nebo neodečtené. */
  feesToday?: number;
  /** Stav účtu u RMS Rithmicu, když není „active“ (např. po spálení) — jen text k zobrazení; chybí = neznámý nebo active. */
  brokerStatus?: string;
  /** Otevřený P&L vlastní pozice účtu v USD (ostatní účty než obchodovaný); chybí = neznámý. Jen zobrazení. */
  openPnl?: number;
}

export interface LiveBarGroupFollower {
  accountId: string;
  /** Poměr k leaderovi (×0,5 …). */
  ratio: number;
  /** Follower dostává kopie (zapnutý a způsobilý). */
  copying: boolean;
}

export type LiveBarGroupState = 'ARMED' | 'DISARMED' | 'HALTED' | 'KILL';

export interface LiveBarGroup {
  id: string;
  name: string;
  leaderId: string;
  followers: readonly LiveBarGroupFollower[];
  state: LiveBarGroupState;
}

export interface LiveAccountBarData {
  accounts: readonly LiveBarAccount[];
  groups: readonly LiveBarGroup[];
  /** Účet, na který graf skutečně obchoduje (jeho otevřený P&L známe z pozice). */
  tradedAccountId: string;
  /** Řízený výběr (Rithmic §27): výběr přepne účet pohledu grafu. Bez něj lišta jen zobrazuje. */
  selection?: LiveBarSelection;
  onSelect?: (selection: LiveBarSelection) => void;
  /** Pod seznamem účtů (např. „Načíst účty“ na Macu). */
  footer?: React.ReactNode;
}

export type LiveBarSelection = { kind: 'account'; id: string } | { kind: 'group'; id: string };

/**
 * Otevřený P&L účtu: obchodovaný účet má P&L z pozice; follower skupiny, kterou ten účet vede a která
 * je ARMED, nese stejný obchod v poměru. Ostatní účty nemají v tomto grafu známou pozici (0).
 */
export function liveBarOpenPnl(data: LiveAccountBarData, accountId: string, tradedOpenPnl: number | null): number {
  const open = tradedOpenPnl ?? 0;
  if (accountId === data.tradedAccountId) return open;
  // Účet s vlastní známou pozicí (stav kopírky) — platí i po vypnutí kopírky, kdy kopie dál běží.
  const own = data.accounts.find(item => item.id === accountId)?.openPnl;
  if (typeof own === 'number' && Number.isFinite(own)) return own;
  const group = data.groups.find(item => item.leaderId === data.tradedAccountId && item.state === 'ARMED');
  const follower = group?.followers.find(item => item.accountId === accountId);
  return follower?.copying ? open * follower.ratio : 0;
}

/** P&L dne účtu = realizovaný + otevřený; null, když realizovaný není znám. */
export function liveBarAccountDay(data: LiveAccountBarData, accountId: string, tradedOpenPnl: number | null): number | null {
  const account = data.accounts.find(item => item.id === accountId);
  if (!account || account.realizedToday === null) return null;
  return account.realizedToday + liveBarOpenPnl(data, accountId, tradedOpenPnl);
}

/**
 * Ceny, kde by otevřená pozice narazila na DLL a MLL (jen zobrazení, čáry v grafu). Rezerva se bere BEZ
 * otevřené pozice: MLL = rezerva do max loss; DLL = denní limit + realizované dne, nikdy víc než MLL.
 * Čára se posouvá s počtem kusů a průměrnou cenou — po přikoupení je blíž.
 */
export function liveLimitLinePrices(input: {
  side: 'long' | 'short'; quantity: number; averagePrice: number; pointValue: number; tickSize: number;
  realizedToday: number | null; dailyLossLimit?: number; maxLossLeft?: number;
}): { dll: { price: number; amount: number } | null; mll: { price: number; amount: number } | null } {
  const perPoint = input.quantity * input.pointValue;
  if (!(perPoint > 0) || !Number.isFinite(input.averagePrice)) return { dll: null, mll: null };
  const mllAmount = input.maxLossLeft == null ? null : Math.max(0, input.maxLossLeft);
  // Bez známého realizovaného výsledku dne nejde DLL spočítat — čára se radši nekreslí.
  const dllRaw = input.dailyLossLimit == null || input.realizedToday === null ? null : Math.max(0, input.dailyLossLimit + input.realizedToday);
  const dllAmount = dllRaw == null ? null : mllAmount == null ? dllRaw : Math.min(dllRaw, mllAmount);
  // Zaokrouhlení na tick směrem k vstupu (čára nikdy neslibuje víc prostoru, než je).
  const at = (amount: number) => {
    const raw = input.side === 'long' ? input.averagePrice - amount / perPoint : input.averagePrice + amount / perPoint;
    const ticks = raw / input.tickSize;
    return (input.side === 'long' ? Math.ceil(ticks - 1e-9) : Math.floor(ticks + 1e-9)) * input.tickSize;
  };
  return {
    dll: dllAmount == null ? null : { price: at(dllAmount), amount: dllAmount },
    mll: mllAmount == null ? null : { price: at(mllAmount), amount: mllAmount },
  };
}

/** P&L dne skupiny = leader + všichni followeři (i vypnutí, jejich dnešní výsledek k ní patří). */
export function liveBarGroupDay(data: LiveAccountBarData, group: LiveBarGroup, tradedOpenPnl: number | null): number | null {
  let sum = 0;
  for (const id of [group.leaderId, ...group.followers.map(item => item.accountId)]) {
    const day = liveBarAccountDay(data, id, tradedOpenPnl);
    if (day === null) return null;
    sum += day;
  }
  return sum;
}

/**
 * Skutečný účet Rithmicu pro lištu (21. 11.): jeden účet, na který graf obchoduje, bez skupin. Realizovaný
 * výsledek dne posílá služba z PnL streamu Rithmicu (jen zobrazení); starší služba ho neposílá → „—“.
 * DLL / MLL Rithmic v použitelném tvaru neposílá, takže čáry limitů tu nejsou.
 */
export function rithmicAccountBarData(input: { accountName: string | null | undefined; system: string | null | undefined; closedPnl: number | null | undefined }): LiveAccountBarData | null {
  const name = input.accountName?.trim();
  if (!name) return null;
  return {
    tradedAccountId: name,
    groups: [],
    accounts: [{ id: name, name, firm: input.system?.trim() || 'Rithmic', realizedToday: typeof input.closedPnl === 'number' && Number.isFinite(input.closedPnl) ? input.closedPnl : null }],
  };
}

/** Text lišty, když služba žádný účet pohledu neuvádí (§27). */
export const RITHMIC_PICK_ACCOUNT = 'Vyber účet';
/** Účet přihlášení Rithmicu, jak ho posílá služba (§26). */
export interface RithmicServiceAccount {
  name: string; closedPnl: number | null; problem: string | null;
  /** Peníze účtu z Rithmicu (3. 12. 2026) — jen zobrazení: poplatky dne, hotovost bez pozice, hranice MLL, DLL. */
  fees?: number | null; cash?: number | null; minBalance?: number | null; lossLimit?: number | null;
  /** Stav účtu u RMS (řádek 304, malými písmeny) z posledního čtení limitů; chybí = služba ho nečetla. Jen zobrazení. */
  rmsStatus?: string | null;
}

/** Peníze účtu Rithmicu pro lištu (výpočet sdílený s kopírkou) — jen zobrazení. */
export function rithmicAccountMoney(item: RithmicServiceAccount): Pick<LiveBarAccount, 'realizedToday' | 'dailyLossLimit' | 'maxLossLeft' | 'feesToday'> {
  const money = rithmicMoneyOf(item);
  return {
    realizedToday: money.realizedToday,
    ...(money.feesToday !== null ? { feesToday: money.feesToday } : {}),
    ...(money.dailyLossLimit !== null ? { dailyLossLimit: money.dailyLossLimit } : {}),
    ...(money.maxLossLeft !== null ? { maxLossLeft: money.maxLossLeft } : {}),
  };
}

/** Kolik zbývá do DLL a MLL včetně otevřené pozice (jen zobrazení); null = neznámé. */
export function liveBarRiskLeft(data: LiveAccountBarData, accountId: string, tradedOpenPnl: number | null): { dll: number | null; mll: number | null } {
  const account = data.accounts.find(item => item.id === accountId);
  if (!account) return { dll: null, mll: null };
  const open = liveBarOpenPnl(data, accountId, tradedOpenPnl);
  const mll = account.maxLossLeft == null ? null : account.maxLossLeft + open;
  const dayLeft = account.dailyLossLimit == null || account.realizedToday === null ? null : account.dailyLossLimit + account.realizedToday + open;
  // Denní limit nikdy nedovolí víc, než zbývá do MLL (likvidace účtu přijde dřív) — stejně jako čára DLL v grafu a kopírka.
  const dll = dayLeft === null ? null : mll === null ? dayLeft : Math.min(dayLeft, mll);
  return { dll, mll };
}
/** Skupina kopírky, jak ji posílá služba (jen to, co lišta potřebuje). */
export interface RithmicServiceGroup { id: string; name: string; leader: string; followers: ReadonlyArray<{ account: string; multiplier: number; enabled: boolean }> }

/**
 * Všechny účty přihlášení a skupiny kopírky (1. 12. 2026, §26). `viewAccount` = účet, na který graf teď obchoduje.
 * Skupina je ARMED jen podle stavu služby (`armedGroupId`); kill = KILL. Účet s problémem služby (mimo relaci, rozpor)
 * je `unverifiable` — vybrat ho jde (ukáže důvod), obchod na něj služba odmítne.
 */
export function rithmicAccountsBarData(input: {
  accounts: readonly RithmicServiceAccount[]; system: string | null | undefined; viewAccount: string | null | undefined;
  groups?: readonly RithmicServiceGroup[]; armedGroupId?: string | null; killed?: boolean;
}): LiveAccountBarData | null {
  // Bez účtu pohledu (výchozí účet služba nevidí): lišta se ukáže s výzvou k výběru, aby šel zvolit jiný účet a na něm
  // zavřít (critic 2. kolo, P2-3). Výzva není účet — nic se na ni neodesílá.
  const view = input.viewAccount?.trim() || RITHMIC_PICK_ACCOUNT;
  if (input.accounts.length === 0) return null;
  const firm = input.system?.trim() || 'Rithmic';
  const known = new Set(input.accounts.map(item => item.name));
  return {
    tradedAccountId: view,
    accounts: input.accounts.map(item => {
      const money = rithmicAccountMoney(item);
      const rms = item.rmsStatus?.trim();
      // Spálený = zůstatek na hranici likvidace (MLL) nebo pod ní (8. 12. 2026). Problém služby má přednost (neověřitelný).
      const blown = rithmicAccountBlown({ maxLossLeft: money.maxLossLeft ?? null });
      return {
        id: item.name, name: item.name, firm,
        ...money,
        ...(item.problem ? { status: 'unverifiable' as const } : blown ? { status: 'breached' as const } : {}),
        ...(rms && rms !== 'active' ? { brokerStatus: rms } : {}),
      };
    }),
    groups: (input.groups ?? []).filter(group => known.has(group.leader)).map(group => ({
      id: group.id, name: group.name, leaderId: group.leader,
      state: input.killed ? 'KILL' as const : input.armedGroupId === group.id ? 'ARMED' as const : 'DISARMED' as const,
      followers: group.followers.map(follower => ({ accountId: follower.account, ratio: follower.multiplier, copying: follower.enabled && input.armedGroupId === group.id })),
    })),
  };
}

/** Klíč prop firmy pro `FirmMark` (např. „LucidTrading“ → „LUCID“); neznámá spadne na text firmy pro monogram. */
export function liveBarFirmKey(firm?: string | null, name?: string | null): string {
  const matched = firmsInText(`${firm ?? ''} ${name ?? ''}`)[0];
  return matched ?? (firm?.trim() || 'Rithmic');
}

/** Skupina, do které účet patří (jako leader nebo follower). */
export function liveBarGroupOf(data: LiveAccountBarData, accountId: string): LiveBarGroup | null {
  return data.groups.find(item => item.leaderId === accountId || item.followers.some(f => f.accountId === accountId)) ?? null;
}

/** Rezerva do limitu: „759“ bez znaménka; pod nulou „0“ (limit je pryč). */
const left = (value: number | null) => (value === null ? '—' : Math.max(0, Math.round(value)).toLocaleString('cs-CZ'));
/** Rezerva pod čtvrtinu limitu = žlutě, pod desetinu = červeně; jen barva, nic se tím nerozhoduje. */
const leftTone = (value: number | null, limit: number | null | undefined) => {
  if (value === null) return '';
  const base = limit && limit > 0 ? limit : null;
  if (value <= 0 || (base !== null && value < base * 0.1)) return 'text-rose-500';
  if (base !== null && value < base * 0.25) return 'text-amber-500';
  return '';
};
const usd = (value: number | null) => (value === null ? '— USD' : `${value >= 0 ? '+' : '−'}${Math.abs(Math.round(value)).toLocaleString('cs-CZ')} USD`);
const tone = (value: number | null) => (value === null ? 'text-slate-500' : value >= 0 ? 'text-emerald-500' : 'text-rose-500');
const STATE_DOT: Record<LiveBarGroupState, string> = { ARMED: 'bg-emerald-500', DISARMED: 'bg-amber-500', HALTED: 'bg-rose-500', KILL: 'bg-rose-500' };
const STATUS_TEXT: Partial<Record<LiveBarAccountStatus, string>> = { 'dll-locked': 'limit dne', breached: 'spálený', unverifiable: 'neověřitelný' };

interface Props {
  data: LiveAccountBarData;
  /** Otevřený P&L obchodovaného účtu v USD (z pozice v grafu); null = bez pozice. */
  openPnl: number | null;
  isDark: boolean;
  /** Telefon: P&L v jednom čipu nad sebou, krátký výběr a výběr jako spodní list přes celou šířku. */
  compact?: boolean;
  /**
   * Řízený výběr (Rithmic §26): rodič drží výběr a přepíná účet pohledu grafu. Bez něj si lišta výběr drží sama
   * (jen zobrazení, jako dřív).
   */
  selection?: LiveBarSelection;
  onSelect?: (selection: LiveBarSelection) => void;
}

const LiveAccountBar: React.FC<Props> = ({ data, openPnl, isDark, compact = false, selection: controlledProp, onSelect: onSelectProp }) => {
  const controlled = controlledProp ?? data.selection;
  const onSelect = onSelectProp ?? data.onSelect;
  const [ownSelection, setOwnSelection] = useState<LiveBarSelection>({ kind: 'account', id: data.tradedAccountId });
  const selection = controlled ?? ownSelection;
  const setSelection = (next: LiveBarSelection) => { if (onSelect) onSelect(next); else setOwnSelection(next); };
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'accounts' | 'groups'>('accounts');
  const [query, setQuery] = useState('');
  const [aliases, setAliases] = useState<Record<string, string>>(() => readLiveAccountAliases());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  // Spálené účty jsou sbalené dole (8. 12. 2026, Filip); rozbalit jde, kdyby na nich bylo co zavřít.
  const [showBlown, setShowBlown] = useState(false);
  useEffect(() => subscribeLiveAccountAliases(setAliases), []);
  const box = useRef<HTMLDivElement | null>(null);
  const sheet = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) { setEditingId(null); return; }
    const close = (event: MouseEvent) => { const target = event.target as Node; if (box.current && !box.current.contains(target) && !sheet.current?.contains(target)) setOpen(false); };
    const esc = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (editingId !== null) setEditingId(null);
      else setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open, editingId]);

  const accounts = useMemo(() => new Map(data.accounts.map(item => [item.id, item])), [data.accounts]);
  const selectedGroup = selection.kind === 'group' ? data.groups.find(item => item.id === selection.id) ?? null : null;
  const shownAccountId = selectedGroup ? selectedGroup.leaderId : selection.id;
  const shownAccount = accounts.get(shownAccountId) ?? null;
  // Skupina se ukazuje jen tehdy, když je vybraná; u jednoho účtu lištu nezahlcuje (21. 11.).
  const group = selectedGroup;
  const shownOpen = liveBarOpenPnl(data, shownAccountId, openPnl);
  // Otevřené P&L jen u účtu, který tu pozici nese (obchodovaný účet nebo kopírující follower).
  const showOpen = openPnl !== null && (shownAccountId === data.tradedAccountId || shownOpen !== 0);
  const accountDay = liveBarAccountDay(data, shownAccountId, openPnl);
  const groupDay = group ? liveBarGroupDay(data, group, openPnl) : null;
  const copying = group ? group.followers.filter(item => item.copying).length : 0;

  const shownDisplay = displayLiveAccountName(shownAccountId, shownAccount?.name ?? shownAccountId, aliases);

  const q = query.trim().toLowerCase();
  const selectedAccountId = selection.kind === 'account' ? selection.id : null;
  // Spálené účty (mimo vybraný a mimo hledání) jsou sbalené pod „Spálené (n)“ — jen zobrazení, nic se nemaže.
  const blownHidden = useMemo(() => data.accounts.filter(item => item.status === 'breached' && item.id !== selectedAccountId).length, [data.accounts, selectedAccountId]);
  const firms = useMemo(() => {
    const map = new Map<string, LiveBarAccount[]>();
    for (const item of data.accounts) {
      if (q && !`${item.name} ${item.firm} ${aliases[item.id] ?? ''}`.toLowerCase().includes(q)) continue;
      if (!q && !showBlown && item.status === 'breached' && item.id !== selectedAccountId) continue;
      map.set(item.firm, [...(map.get(item.firm) ?? []), item]);
    }
    // Spálené účty až na konec své firmy (stabilní řazení, jinak pořadí ze služby).
    return [...map.entries()].map(([firm, list]) => [firm, [...list].sort((a, b) => Number(a.status === 'breached') - Number(b.status === 'breached'))] as [string, LiveBarAccount[]]);
  }, [data.accounts, q, aliases, showBlown, selectedAccountId]);

  const reducedMotion = useReducedMotion();
  const chip = `flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[11px] font-bold ${isDark ? 'border-white/10 bg-white/[0.04]' : 'border-slate-200 bg-white/70'}`;
  const panel = isDark ? 'border-slate-700/80 bg-[#0f141e] text-slate-100 shadow-2xl' : 'border-slate-200 bg-white text-slate-800 shadow-[0_16px_40px_-12px_rgba(15,23,42,0.18)]';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const rowHover = isDark ? 'rounded-lg hover:bg-white/[0.04]' : 'rounded-lg hover:bg-slate-50';
  const rowOn = isDark
    ? 'relative rounded-lg bg-white/[0.07] before:absolute before:left-0 before:top-2 before:bottom-2 before:w-[3px] before:rounded-full before:bg-indigo-400'
    : 'relative rounded-lg bg-slate-100/90 before:absolute before:left-0 before:top-2 before:bottom-2 before:w-[3px] before:rounded-full before:bg-indigo-500';

  const roleText = (id: string): string | null => {
    const g = liveBarGroupOf(data, id);
    if (!g) return null;
    return g.leaderId === id ? `leader skupiny ${g.name}` : `follower ve skupině ${g.name}`;
  };

  const showSearch = (tab === 'accounts' && data.accounts.length > 2) || (tab === 'groups' && data.groups.length > 2);
  const showFirmHeaders = firms.length > 1 || data.accounts.length > 1;
  const filteredGroups = data.groups.filter(item => !q || `${item.name} ${accounts.get(item.leaderId)?.name ?? ''}`.toLowerCase().includes(q));

  const menu = (
    <motion.div
      ref={sheet}
      key={compact ? 'live-bar-mobile-menu' : 'live-bar-desktop-menu'}
      role="dialog"
      aria-label="Výběr účtu nebo skupiny"
      data-live-bar-menu
      style={compact ? undefined : { transformOrigin: 'top right' }}
      initial={reducedMotion ? { opacity: 0 } : compact ? { y: '100%' } : { opacity: 0, y: -7, scale: 0.93 }}
      animate={reducedMotion ? { opacity: 1 } : compact ? { y: 0, transition: { type: 'spring', stiffness: 420, damping: 34 } } : { opacity: 1, y: 0, scale: 1, transition: { type: 'spring', stiffness: 460, damping: 26, mass: 0.75 } }}
      exit={reducedMotion ? { opacity: 0 } : compact ? { y: '100%', transition: { duration: 0.16, ease: [0.4, 0, 1, 1] } } : { opacity: 0, y: -6, scale: 0.94, transition: { duration: 0.14, ease: [0.4, 0, 1, 1] } }}
      className={compact
        ? `native-fixed-above-tab-bar fixed inset-x-0 bottom-0 z-[901] rounded-t-2xl border-t p-3 pb-[calc(12px+env(safe-area-inset-bottom,0px))] shadow-2xl ${panel}`
        : `absolute right-0 top-[calc(100%+8px)] z-[95] w-[336px] max-w-[calc(100vw-16px)] rounded-xl border p-1.5 ${panel}`}
    >
      {compact && <div className={`mx-auto mb-2 h-1 w-10 rounded-full ${isDark ? 'bg-white/20' : 'bg-slate-300'}`} />}
      <div className={`relative mb-2 grid grid-cols-2 rounded-xl border p-1 ${isDark ? 'border-white/8 bg-white/[0.04]' : 'border-slate-200/80 bg-slate-200/65'}`}>
        <motion.span
          aria-hidden="true"
          animate={{ x: tab === 'groups' ? '100%' : '0%' }}
          transition={reducedMotion ? { duration: 0.1 } : { type: 'spring', stiffness: 460, damping: 32, mass: 0.8 }}
          className={`pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-[9px] ${isDark ? 'bg-white/14 shadow-[0_2px_8px_rgba(0,0,0,0.45)] ring-1 ring-white/15' : 'bg-white shadow-[0_2px_8px_rgba(15,23,42,0.08)] ring-1 ring-black/[0.04]'}`}
        />
        <button type="button" onClick={() => { setTab('accounts'); setQuery(''); }}
          className={`relative z-10 flex h-7 items-center justify-center gap-1.5 px-2 text-[12px] font-bold transition-colors duration-200 ${tab === 'accounts' ? isDark ? 'text-white' : 'text-slate-900' : muted}`}>
          <Wallet size={13} className="shrink-0" />
          <span>Účty</span>
          <span className={`rounded-full px-1.5 py-px text-[10px] font-extrabold leading-tight transition-colors ${tab === 'accounts' ? isDark ? 'bg-indigo-500/30 text-indigo-200' : 'bg-indigo-500/12 text-indigo-600' : isDark ? 'bg-white/10 text-slate-400' : 'bg-slate-300/60 text-slate-500'}`}>{data.accounts.length}</span>
        </button>
        <button type="button" onClick={() => { setTab('groups'); setQuery(''); }}
          className={`relative z-10 flex h-7 items-center justify-center gap-1.5 px-2 text-[12px] font-bold transition-colors duration-200 ${tab === 'groups' ? isDark ? 'text-white' : 'text-slate-900' : muted}`}>
          <Layers size={13} className="shrink-0" />
          <span>Skupiny</span>
          <span className={`rounded-full px-1.5 py-px text-[10px] font-extrabold leading-tight transition-colors ${tab === 'groups' ? isDark ? 'bg-indigo-500/30 text-indigo-200' : 'bg-indigo-500/12 text-indigo-600' : isDark ? 'bg-white/10 text-slate-400' : 'bg-slate-300/60 text-slate-500'}`}>{data.groups.length}</span>
        </button>
      </div>
      {showSearch && (
        <label className={`mb-1.5 flex h-8 items-center gap-2 rounded-lg border px-2.5 ${isDark ? 'border-white/10 bg-white/[0.03]' : 'border-slate-200'}`}>
          <Search size={13} className={muted} />
          <input value={query} onChange={event => setQuery(event.target.value)} placeholder={tab === 'accounts' ? 'Hledat účet nebo propku…' : 'Hledat skupinu…'} className="w-full bg-transparent text-[12px] outline-none" />
        </label>
      )}
      <div className={`overflow-y-auto overflow-x-hidden pr-0.5 ${compact ? 'max-h-[60vh]' : 'max-h-[380px]'}`}>
        <motion.div
          key={tab}
          initial={reducedMotion ? false : { opacity: 0, x: tab === 'groups' ? 12 : -12 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        >
        {tab === 'accounts' ? <>{firms.map(([firm, list]) => <div key={firm}>
          {showFirmHeaders && <div className={`flex items-center px-2 pb-1 pt-1.5 text-[10px] font-extrabold uppercase tracking-[0.08em] ${muted}`}>{firm}<span className="ml-auto">{list.length}</span></div>}
          {list.map(item => {
            const day = liveBarAccountDay(data, item.id, openPnl);
            const risk = liveBarRiskLeft(data, item.id, openPnl);
            const dead = item.status === 'breached';
            const on = selection.kind === 'account' && selection.id === item.id;
            const customName = aliases[item.id];
            const role = roleText(item.id);
            const subtitleParts = [
              customName ? item.name : null,
              dead ? 'spálený · zůstatek na hranici likvidace' : role,
              item.brokerStatus ? `Rithmic: ${item.brokerStatus}` : null,
            ].filter(Boolean);
            if (editingId === item.id) {
              return <form key={item.id} onSubmit={event => {
                event.preventDefault();
                setAliases(setLiveAccountAlias(item.id, draft));
                setEditingId(null);
              }} className={`flex w-full items-center gap-2 px-2 py-1.5 ${rowOn}`} data-live-bar-rename-form={item.id}>
                <FirmMark firm={liveBarFirmKey(item.firm, item.name)} size={24} />
                <input autoFocus value={draft} maxLength={LIVE_ACCOUNT_ALIAS_MAX_LEN} onChange={event => setDraft(event.target.value)}
                  placeholder="Vlastní název (prázdné = výchozí)" aria-label="Vlastní název účtu"
                  className={`min-w-0 flex-1 rounded-md border px-2 py-1 text-[12.5px] font-semibold outline-none ${isDark ? 'border-white/15 bg-white/[0.06] text-white placeholder:text-slate-500' : 'border-slate-300 bg-white text-slate-900 placeholder:text-slate-400'}`} />
                <button type="submit" aria-label="Uložit název" title="Uložit název" data-live-bar-rename-save={item.id}
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-emerald-500/20 text-emerald-500 hover:bg-emerald-500/30"><Check size={14} /></button>
                <button type="button" onClick={() => setEditingId(null)} aria-label="Zrušit přejmenování" title="Zrušit" data-live-bar-rename-cancel={item.id}
                  className={`grid h-7 w-7 shrink-0 place-items-center rounded-md ${muted} ${rowHover}`}><X size={14} /></button>
              </form>;
            }
            return <div key={item.id} className={`group flex w-full items-center gap-1 pr-1 transition-colors ${on ? rowOn : rowHover}`}>
              {/* Spálený účet jde dál vybrat (zbytek pozice nebo příkaz musí jít zavřít); jen je ztlumený. */}
              <button type="button" onClick={() => { setSelection({ kind: 'account', id: item.id }); setOpen(false); }}
                className={`flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left ${dead ? 'opacity-50' : ''}`} data-live-bar-account={item.id} {...(dead ? { 'data-live-bar-blown': '' } : {})}>
                <FirmMark firm={liveBarFirmKey(item.firm, item.name)} size={24} />
                <span className="min-w-0 flex-1"><b className="block truncate text-[12.5px]">{customName || item.name}</b>
                  {subtitleParts.length > 0 && <span className={`block truncate text-[11px] ${muted}`}>{subtitleParts.join(' · ')}</span>}</span>
                <span className="flex flex-col items-end gap-0.5">
                  <b className={`font-mono text-[12px] ${tone(day)}`} title={item.feesToday != null ? `Po poplatcích ${usd(-item.feesToday)}` : undefined}>{usd(day)}</b>
                  {(risk.mll !== null || risk.dll !== null) && <span className={`whitespace-nowrap font-mono text-[10px] ${muted}`} data-live-bar-risk-left={item.id}
                    title="Kolik zbývá do limitů propky včetně otevřené pozice (Rithmic): MLL = max. ztráta účtu, DLL = denní limit">
                    {risk.mll !== null && <>MLL <b className={leftTone(risk.mll, null)}>{left(risk.mll)}</b></>}
                    {risk.mll !== null && risk.dll !== null && ' · '}
                    {risk.dll !== null && <>DLL <b className={leftTone(risk.dll, item.dailyLossLimit)}>{left(risk.dll)}</b></>}
                  </span>}
                  {item.status && STATUS_TEXT[item.status] && <span className={`rounded px-1.5 text-[9.5px] font-extrabold ${item.status === 'dll-locked' ? 'bg-amber-500/15 text-amber-500' : 'bg-rose-500/15 text-rose-500'}`}>{STATUS_TEXT[item.status]}</span>}
                </span>
              </button>
              <button type="button" data-live-bar-rename={item.id} aria-label="Pojmenovat účet" title="Pojmenovat účet"
                onClick={event => { event.stopPropagation(); setEditingId(item.id); setDraft(customName ?? ''); }}
                className={`grid h-7 w-7 shrink-0 place-items-center rounded-md transition-all opacity-60 group-hover:opacity-100 ${muted} ${isDark ? 'hover:bg-white/10 hover:text-slate-200' : 'hover:bg-slate-200/70 hover:text-slate-700'}`}>
                <Pencil size={12} />
              </button>
            </div>;
          })}
        </div>)}
        {!q && blownHidden > 0 && <button type="button" onClick={() => setShowBlown(value => !value)} data-live-bar-blown-toggle
          className={`mt-1 flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11px] font-bold ${muted} ${rowHover}`}>
          <ChevronDown size={12} className={`transition-transform ${showBlown ? 'rotate-180' : ''}`} />
          {showBlown ? 'Skrýt spálené' : `Spálené (${blownHidden})`}
        </button>}
        </> : filteredGroups.length > 0 ? filteredGroups.map(item => {
          const day = liveBarGroupDay(data, item, openPnl);
          const on = selection.kind === 'group' && selection.id === item.id;
          const inPos = item.followers.filter(f => f.copying).length;
          return <button key={item.id} type="button" onClick={() => { setSelection({ kind: 'group', id: item.id }); setOpen(false); }}
            className={`mb-1 block w-full rounded-lg border px-3 py-2 text-left transition-colors ${isDark ? 'border-white/10' : 'border-slate-200'} ${on ? rowOn : rowHover}`} data-live-bar-group={item.id}>
            <span className="flex items-center gap-2"><i className={`h-2 w-2 rounded-full ${STATE_DOT[item.state]}`} /><b className="text-[13px]">{item.name}</b>
              <span className={`rounded px-1.5 text-[9.5px] font-extrabold ${item.state === 'ARMED' ? 'bg-emerald-500/15 text-emerald-500' : item.state === 'DISARMED' ? 'bg-amber-500/15 text-amber-500' : 'bg-rose-500/15 text-rose-500'}`}>{item.state}</span>
              <b className={`ml-auto font-mono text-[12.5px] ${tone(day)}`}>{usd(day)}</b></span>
            <span className={`mt-1 block text-[11px] ${muted}`}>Leader {accounts.get(item.leaderId)?.name ?? item.leaderId} → {item.followers.length} účtů · {inPos} kopíruje</span>
            <span className="mt-2 flex flex-wrap gap-[3px]">
              <i className="h-2.5 w-4 rounded-[3px] bg-indigo-500" title="leader" />
              {item.followers.map(f => {
                const st = accounts.get(f.accountId)?.status;
                const color = st === 'breached' || st === 'unverifiable' ? 'bg-rose-500' : st === 'dll-locked' ? 'bg-amber-500' : f.copying ? 'bg-emerald-500' : isDark ? 'bg-white/15' : 'bg-slate-300';
                return <i key={f.accountId} className={`h-2.5 w-2.5 rounded-[3px] ${color}`} title={accounts.get(f.accountId)?.name ?? f.accountId} />;
              })}
            </span>
          </button>;
        }) : (
          <div className={`rounded-lg border border-dashed p-4 text-center ${isDark ? 'border-white/10 bg-white/[0.02]' : 'border-slate-200 bg-slate-50/70'}`}>
            <div className="text-[12px] font-bold">Zatím žádná kopírovací skupina</div>
            <div className={`mt-0.5 text-[11px] ${muted}`}>Obchoduje se samostatný účet.</div>
          </div>
        )}
        </motion.div>
      </div>
      {data.footer && <div className={`mt-1.5 border-t pt-1.5 ${isDark ? 'border-white/10' : 'border-slate-200'}`}>{data.footer}</div>}
    </motion.div>
  );

  return (
    <div ref={box} className={`relative flex items-center gap-1 ${compact ? 'min-w-0' : ''}`} data-live-account-bar>
      {compact && <span className={`flex h-8 items-stretch overflow-hidden rounded-lg border ${isDark ? 'border-white/10 bg-white/[0.04]' : 'border-slate-200 bg-white/70'}`} data-live-bar-compact-pnl>
        <span className="flex flex-col justify-center px-2 leading-none" data-live-bar-account-pnl>
          <span className={`text-[9px] font-bold uppercase tracking-wide ${muted}`}>{selectedGroup ? 'Leader' : 'Dnes'}</span>
          <b className={`mt-0.5 whitespace-nowrap font-mono text-[12px] font-extrabold ${tone(accountDay)}`}>{usd(accountDay)}</b>
        </span>
        {showOpen && <span className={`flex flex-col justify-center border-l px-2 leading-none ${isDark ? 'border-white/10' : 'border-slate-200'}`} data-live-bar-open-pnl>
          <span className={`text-[9px] font-bold uppercase tracking-wide ${muted}`}>Otevřeno</span>
          <b className={`mt-0.5 whitespace-nowrap font-mono text-[12px] font-extrabold ${tone(shownOpen)}`}>{usd(shownOpen)}</b>
        </span>}
      </span>}
      {!compact && <span className={chip} title={`P&L dne účtu ${shownAccount?.name ?? ''}: realizované${shownAccount?.feesToday != null ? ` po poplatcích (${usd(-shownAccount.feesToday)})` : ''} + otevřené`} data-live-bar-account-pnl>
        <span className={muted}>{selectedGroup ? 'Leader dnes' : 'Dnes'}</span>
        <b className={`font-mono font-extrabold ${tone(accountDay)}`}>{usd(accountDay)}</b>
      </span>}
      {!compact && showOpen && <span className={chip} title={`Otevřené P&L pozice účtu ${shownAccount?.name ?? ''}`} data-live-bar-open-pnl>
        <span className={muted}>Otevřeno</span>
        <b className={`font-mono font-extrabold ${tone(shownOpen)}`}>{usd(shownOpen)}</b>
      </span>}
      {group && groupDay !== null && compact && <button type="button" onClick={() => { setTab('groups'); setOpen(true); }}
        className={`flex h-8 shrink-0 flex-col justify-center rounded-lg border px-2 text-left leading-none ${isDark ? 'border-white/10 bg-white/[0.04]' : 'border-slate-200 bg-white/70'}`}
        title={`Skupina ${group.name} · ${group.state} · ${copying} kopíruje · P&L dne všech účtů skupiny`} data-live-bar-group-pnl>
        <span className={`flex items-center gap-1 text-[9px] font-bold uppercase tracking-wide ${muted}`}><i className={`h-[6px] w-[6px] rounded-full ${STATE_DOT[group.state]}`} />Skupina</span>
        <b className={`mt-0.5 whitespace-nowrap font-mono text-[12px] font-extrabold ${tone(groupDay)}`}>{usd(groupDay)}</b>
      </button>}
      {group && groupDay !== null && !compact && <button type="button" onClick={() => { setTab('groups'); setOpen(true); }} className={`${chip} ${isDark ? 'hover:bg-white/[0.07]' : 'hover:bg-white'}`}
        title={`Skupina ${group.name} · ${group.state} · ${copying} kopíruje · P&L dne všech účtů skupiny`} data-live-bar-group-pnl>
        <i className={`h-[7px] w-[7px] rounded-full ${STATE_DOT[group.state]}`} />
        <Layers size={12} className={muted} />{group.name}
        <b className={`font-mono font-extrabold ${tone(groupDay)}`}>{usd(groupDay)}</b>
      </button>}
      <button type="button" onClick={() => setOpen(value => !value)} aria-expanded={open} data-live-bar-picker
        title={!selectedGroup ? (shownAccount?.name ?? shownAccountId) : undefined}
        className={`flex ${compact ? 'h-8 min-w-0 px-2 text-[12px]' : 'h-[30px] px-2.5 text-[11px]'} items-center gap-1.5 whitespace-nowrap rounded-lg border border-indigo-500/50 bg-indigo-500/10 font-extrabold text-indigo-400 hover:bg-indigo-500/20`}>
        {selectedGroup ? compact ? <span className="flex min-w-0 items-center gap-1"><Layers size={12} className="shrink-0" /><span className="max-w-[72px] truncate">{selectedGroup.name}</span></span>
          : <><Layers size={12} />{selectedGroup.name}<span className="font-bold opacity-70">1 → {selectedGroup.followers.length}</span>{onSelect && selectedGroup.state !== 'ARMED' && <span className="font-bold text-amber-500" title="Kopírka je vypnutá — příkazy jdou jen na leadera">· jen leader</span>}</>
          : compact ? <><FirmMark firm={liveBarFirmKey(shownAccount?.firm, shownAccount?.name)} size={16} /><span className="max-w-[110px] truncate">{shownDisplay.label}</span></>
          : <><FirmMark firm={liveBarFirmKey(shownAccount?.firm, shownAccount?.name)} size={18} />{shownDisplay.label}</>}
        <ChevronDown size={12} className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      <AnimatePresence>
        {open && !compact && menu}
      </AnimatePresence>
      {/* Telefon: list jde do body. Skleněná hlavička (backdrop-filter) jinak dělá z fixed pozici vůči sobě
          a list se otevřel nahoru mimo obrazovku. Nad celoobrazovkovým grafem (z 880). (21. 11.) */}
      {compact && typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {open && (
            <>
              <motion.div
                key="live-bar-mobile-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="fixed inset-0 z-[900] bg-black/45"
                onClick={() => setOpen(false)}
                aria-hidden="true"
                data-live-bar-backdrop
              />
              {menu}
            </>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  );
};

export default LiveAccountBar;
