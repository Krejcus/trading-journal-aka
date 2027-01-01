// Dotaz na výchozí účet služby Rithmic (1. 1. 2027, rozhodnutí Filipa): dosavadní účet z přihlášení zmizel (spálený)
// a služba z víc účtů sama nevybere, protože na žádném z nich se ještě neobchodovalo. Volba určuje jen účet, na kterém
// se otevře graf — nic neposílá k brokerovi, kopírku ani riziko nemění.
import React, { useState } from 'react';
import { createPortal } from 'react-dom';

interface Props {
  choices: readonly string[];
  isDark: boolean;
  onChoose: (account: string) => Promise<{ ok: boolean; error?: string }>;
}

const RithmicDefaultAccountPrompt: React.FC<Props> = ({ choices, isDark, onChoose }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState<string | null>(null);
  const key = choices.join('|');
  if (choices.length === 0 || hidden === key) return null;
  const choose = (account: string): void => {
    setBusy(true);
    setError(null);
    void onChoose(account).then((out) => { setBusy(false); if (!out.ok) setError(out.error ?? 'Nepovedlo se'); });
  };
  return createPortal(
    <div role="dialog" aria-label="Výběr výchozího účtu" data-rithmic-default-account
      style={{ top: 'calc(env(safe-area-inset-top, 0px) + 96px)' }}
      className={`fixed left-1/2 z-[310] w-[min(340px,calc(100vw-24px))] -translate-x-1/2 rounded-2xl border p-4 shadow-2xl ${isDark ? 'border-white/10 bg-slate-900 text-slate-100' : 'border-slate-200 bg-white text-slate-900'}`}>
      <div className="text-[14px] font-extrabold">Vyber výchozí účet</div>
      <div className={`mt-1 text-[12px] leading-snug ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>Dosavadní účet už v přihlášení není. Na vybraném účtu se bude otevírat graf, obchodovat můžeš na všech.</div>
      <div className="mt-3 grid gap-1.5">
        {choices.map((account) => (
          <button key={account} type="button" disabled={busy} onClick={() => choose(account)}
            className="min-h-[40px] rounded-xl bg-indigo-500/15 px-3 text-[12.5px] font-bold text-indigo-500 hover:bg-indigo-500/25 disabled:opacity-50">{account}</button>
        ))}
      </div>
      {error && <div className="mt-2 text-[12px] text-rose-500">{error}</div>}
      <button type="button" disabled={busy} onClick={() => setHidden(key)} className={`mt-2 min-h-[32px] w-full text-[12px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>Teď ne</button>
    </div>, document.body);
};

export default RithmicDefaultAccountPrompt;
