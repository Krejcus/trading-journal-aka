// Lišta účtu LIVE pro Rithmic (1. 12. 2026, §26/§27): účty přihlášení a skupiny kopírky ze služby. Výběr účtu přepne
// účet POHLEDU grafu (služba pošle jeho stav); výběr skupiny = pohled na jejího leadera. Nic odtud nejde k brokerovi —
// příkaz nese účet výslovně a služba ho ověří znovu (INV-UI-*). Starší služba (bez pohledů) = jeden účet jako dřív.
import React, { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { rithmicAccountBarData, rithmicAccountsBarData, type LiveAccountBarData } from './LiveAccountBar';
import type { RithmicServiceAccountInfo } from '../hooks/useRithmicLocalTrading';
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
  localAdmin: boolean;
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
  const { accountName, system, accountClosedPnl, accountClosedFees, silent, serviceAccounts, accountViews, selectAccount, refreshAccounts, localAdmin } = trading;
  const copier = trading.copier?.status ?? null;
  return useMemo(() => {
    const closed = silent ? null : accountClosedPnl;
    if (!accountViews) return rithmicAccountBarData({ accountName, system, closedPnl: closed });
    // P&L dne účtu pohledu z tepu (čerstvější), ostatní ze seznamu účtů.
    const accounts = serviceAccounts.map((item) => (item.name === accountName
      ? { ...item, closedPnl: typeof closed === 'number' ? closed : item.closedPnl, ...(typeof closed === 'number' && accountClosedFees !== undefined ? { fees: silent ? null : accountClosedFees } : {}) }
      : item));
    const base = rithmicAccountsBarData({ accounts, system, viewAccount: accountName, groups: copier?.groups ?? [], armedGroupId: copier?.armedGroupId ?? null, killed: copier?.mode === 'kill' });
    if (!base) return null;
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
      ...(localAdmin ? { footer: <RefreshAccountsButton refresh={refreshAccounts} /> } : {}),
    } satisfies LiveAccountBarData;
  }, [accountName, system, accountClosedPnl, accountClosedFees, silent, serviceAccounts, accountViews, selectAccount, refreshAccounts, copier, localAdmin, groupId]);
}
