// Lišta účtu LIVE pro Rithmic (1. 12. 2026, §26/§27): účty přihlášení a skupiny kopírky ze služby. Výběr účtu přepne
// účet POHLEDU grafu (služba pošle jeho stav); výběr skupiny = pohled na jejího leadera. Nic odtud nejde k brokerovi —
// příkaz nese účet výslovně a služba ho ověří znovu (INV-UI-*). Starší služba (bez pohledů) = jeden účet jako dřív.
import React, { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { rithmicAccountBarData, rithmicAccountsBarData, type LiveAccountBarData } from './LiveAccountBar';
import type { RithmicServiceAccountInfo } from '../hooks/useRithmicLocalTrading';
import { rithmicRmsBudgetLabel, type RithmicRmsBudget } from '../lib/rithmicRmsBudget';
import type { CopierStatus } from '../services/rithmic/copier/rithmicCopier';

interface TradingForBar {
  accountName?: string | null;
  system: string | null;
  accountClosedPnl: number | null | undefined;
  /** Poplatky dne účtu pohledu z tepu; undefined = služba je neposílá. Jen zobrazení. */
  accountClosedFees?: number | null | undefined;
  silent: boolean;
  serviceAccounts: RithmicServiceAccountInfo[];
  accountViews: boolean;
  selectAccount: (account: string) => boolean;
  refreshAccounts: () => Promise<{ ok: boolean; changed?: boolean; error?: string }>;
  copier: { status: CopierStatus; at: number } | null;
  /** Kontrakt grafu, poslední cena a hodnota bodu — otevřený P&L ostatních účtů z jejich pozic (jen zobrazení). */
  symbol?: string | null;
  price?: number | null;
  pointValue?: number | null;
  localAdmin: boolean;
  /** Týdenní rozpočet dotazů RMS (jen zobrazení); null = služba ho neposílá. */
  rmsBudget?: RithmicRmsBudget | null;
}

/** Ukazatel rozpočtu dotazů RMS pod seznamem účtů — jen zobrazení, nic neautorizuje (INV-UI-01). */
function RmsBudgetLine({ budget }: { budget: RithmicRmsBudget }) {
  const label = rithmicRmsBudgetLabel(budget, Date.now());
  const share = budget.count === null ? 1 : Math.min(1, budget.count / budget.cap);
  const color = label.tone === 'red' ? 'bg-rose-500' : label.tone === 'warn' ? 'bg-amber-400' : 'bg-emerald-500';
  const text = label.tone === 'red' ? 'text-rose-400' : label.tone === 'warn' ? 'text-amber-400' : 'text-slate-400';
  return (
    <div data-live-bar-rms-budget={budget.level} title={label.detail} className="px-2.5 pb-1 pt-0.5">
      <div className={`flex items-center justify-between text-[10.5px] font-bold ${text}`}><span>{label.text}</span><span className="font-semibold text-slate-500">týden</span></div>
      <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-500/20"><div className={`h-full ${color}`} style={{ width: `${Math.round(share * 100)}%` }} /></div>
      {label.tone === 'red' && <div className="pt-1 text-[10.5px] leading-snug text-rose-300/90">{label.detail.split('. ')[0]}.</div>}
    </div>
  );
}

function RefreshAccountsButton({ refresh }: { refresh: TradingForBar['refreshAccounts'] }) {
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="px-1.5 pb-0.5">
      <button type="button" disabled={busy} data-live-bar-refresh-accounts
        onClick={() => { setBusy(true); setNote(null); void refresh().then((out) => { setBusy(false); setNote(out.ok ? (out.changed ? 'Nový seznam účtů — služba se přihlašuje znovu' : 'Žádný nový účet') : out.error ?? 'Nepovedlo se'); }); }}
        className="flex h-7 w-full items-center justify-center gap-1.5 rounded-lg text-[11.5px] font-bold text-indigo-400 hover:bg-indigo-500/10 disabled:opacity-50">
        <RefreshCw size={12} className={busy ? 'animate-spin' : ''} />Načíst účty
      </button>
      {note && <div className="px-1 pt-1 text-center text-[10.5px] text-slate-400">{note}</div>}
    </div>
  );
}

export function useRithmicAccountBar(trading: TradingForBar): LiveAccountBarData | null {
  const [groupId, setGroupId] = useState<string | null>(null);
  const { accountName, system, accountClosedPnl, accountClosedFees, silent, serviceAccounts, accountViews, selectAccount, refreshAccounts, localAdmin, rmsBudget = null } = trading;
  const copier = trading.copier?.status ?? null;
  const { symbol = null, price = null, pointValue = null } = trading;
  return useMemo(() => {
    const closed = silent ? null : accountClosedPnl;
    if (!accountViews) return rithmicAccountBarData({ accountName, system, closedPnl: closed });
    // P&L dne účtu pohledu z tepu (čerstvější), ostatní ze seznamu účtů.
    const accounts = serviceAccounts.map((item) => (item.name === accountName
      ? { ...item, closedPnl: typeof closed === 'number' ? closed : item.closedPnl, ...(typeof closed === 'number' && accountClosedFees !== undefined ? { fees: silent ? null : accountClosedFees } : {}) }
      : item));
    const built = rithmicAccountsBarData({ accounts, system, viewAccount: accountName, groups: copier?.groups ?? [], armedGroupId: copier?.armedGroupId ?? null, killed: copier?.mode === 'kill' });
    if (!built) return null;
    // Otevřený P&L ostatních účtů z jejich VLASTNÍ pozice (stav kopírky): dřív se bral jen u followerů zapnuté skupiny,
    // takže po vypnutí kopírky (správa kopie) ukazovali followeři s otevřenou pozicí jen realizované (10. 12. 2026).
    const base = { ...built, accounts: built.accounts.map((item) => {
      if (item.id === accountName) return item;
      const held = copier?.accounts.find((row) => row.account === item.id)?.position.find((position) => position.symbol === symbol);
      const open = rithmicPositionOpenPnl(held, price, pointValue);
      return open === null ? item : { ...item, openPnl: open };
    }) };
    const group = groupId ? base.groups.find((item) => item.id === groupId && item.leaderId === accountName) ?? null : null;
    return {
      ...base,
      selection: group ? { kind: 'group', id: group.id } : { kind: 'account', id: base.tradedAccountId },
      onSelect: (next) => {
        if (next.kind === 'group') {
          const chosen = base.groups.find((item) => item.id === next.id);
          if (!chosen) return;
          setGroupId(chosen.id);
          selectAccount(chosen.leaderId);
        } else {
          setGroupId(null);
          selectAccount(next.id);
        }
      },
      ...(localAdmin || rmsBudget ? { footer: <>{rmsBudget && <RmsBudgetLine budget={rmsBudget} />}{localAdmin && <RefreshAccountsButton refresh={refreshAccounts} />}</> } : {}),
    } satisfies LiveAccountBarData;
  }, [accountName, system, accountClosedPnl, accountClosedFees, silent, serviceAccounts, accountViews, selectAccount, refreshAccounts, copier, localAdmin, groupId, rmsBudget, symbol, price, pointValue]);
}

/** Otevřený P&L pozice v USD z čisté pozice a průměru; null = nejde poctivě spočítat (chybí cena, průměr nebo hodnota bodu). */
export function rithmicPositionOpenPnl(position: { netQuantity: number; averagePrice?: number } | undefined, price: number | null, pointValue: number | null): number | null {
  if (!position || position.netQuantity === 0) return position ? 0 : null;
  if (typeof position.averagePrice !== 'number' || !Number.isFinite(position.averagePrice) || price === null || !Number.isFinite(price) || pointValue === null || !(pointValue > 0)) return null;
  return Math.round((price - position.averagePrice) * position.netQuantity * pointValue * 100) / 100;
}
